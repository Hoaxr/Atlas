import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, BookOpen, Search, Bookmark, BookmarkMinus, Trash2, Download, Headphones, Play, Pause, ExternalLink, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { formatSize } from '../lib/format';

const formatAudioTime = (secs) => {
  const s = Math.max(0, Math.floor(Number(secs) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
};

const formatBookOverview = (raw) => {
  if (!raw || typeof raw !== 'string') return [];
  const cleaned = raw
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/^[-=*]{3,}$/gm, '')
    .trim();
  return cleaned
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').trim())
    .filter(Boolean);
};
import { bookCoverUrl, bookFileStreamUrl } from '../lib/posterUrl';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import ManualSearchModal from '../components/ManualSearchModal';
import BookReaderModal from '../components/books/BookReaderModal';

export default function BookDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [book, setBook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [readerFile, setReaderFile] = useState(null);
  const [isOverviewExpanded, setIsOverviewExpanded] = useState(false);
  const { playTrack, currentTrack, isPlaying, togglePlay } = useAudioPlayer();

  const fetchBook = useCallback(async () => {
    try {
      const res = await api.get(`/library/books/${id}`);
      if (res.data?.status === 'success') setBook(res.data.data);
    } catch {
      toast.error('Failed to load book');
      navigate('/books');
    } finally {
      setLoading(false);
    }
  }, [id, navigate]);

  useEffect(() => {
    fetchBook();
  }, [fetchBook]);

  useEffect(() => {
    const onProgressUpdated = (e) => {
      if (Number(e.detail?.bookId) === Number(id) && e.detail?.progress) {
        setBook((prev) => (prev ? { ...prev, progress: e.detail.progress } : prev));
      }
    };
    window.addEventListener('atlas:book-progress-updated', onProgressUpdated);
    return () => window.removeEventListener('atlas:book-progress-updated', onProgressUpdated);
  }, [id]);

  useEffect(() => {
    if (!book) return;
    const action = searchParams.get('action');
    if (!action) return;
    if (action === 'read') {
      const readable = (book.files || []).filter((f) => ['EPUB', 'PDF'].includes((f.format || '').toUpperCase()));
      const target = (book.progress?.ebook?.file_id && readable.find((f) => f.id === book.progress.ebook.file_id)) || readable[0];
      if (target) setReaderFile(target);
      setSearchParams({}, { replace: true });
    } else if (action === 'play') {
      const audio = (book.files || []).filter((f) => f.media_kind === 'audiobook');
      if (audio.length > 0) {
        const progById = Object.fromEntries((book.progress?.files || []).map((p) => [p.file_id, p]));
        const queue = audio.map((af) => ({
          id: `book-file-${af.id}`,
          book_file_id: af.id,
          title: audio.length > 1 ? af.file_path?.split('/').pop() : book.title,
          artist_name: book.author_name || 'Unknown Author',
          album_title: book.title,
          book_id: book.id,
          author_id: book.author_id,
          coverUrl: bookCoverUrl(book.id),
          streamUrl: bookFileStreamUrl(af.id, false),
          format: af.format,
          duration: af.duration || 0,
          startPosition: progById[af.id]?.position_seconds || 0,
        }));
        const resumeId = book.progress?.audiobook?.file_id;
        const startIdx = resumeId ? Math.max(0, queue.findIndex((t) => t.book_file_id === resumeId)) : 0;
        playTrack(queue[startIdx], queue);
      }
      setSearchParams({}, { replace: true });
    }
  }, [book, searchParams, setSearchParams, playTrack]);

  const handleToggleMonitor = async () => {
    if (!book) return;
    try {
      const next = book.monitored ? 0 : 1;
      await api.put(`/library/books/${book.id}`, { monitored: next });
      setBook((prev) => ({ ...prev, monitored: next }));
      toast.success(next ? 'Book monitored' : 'Book unmonitored');
    } catch {
      toast.error('Failed to update book');
    }
  };

  const handleDelete = async () => {
    if (!book) return;
    if (!window.confirm(`Remove "${book.title}" from your library?`)) return;
    try {
      await api.delete(`/library/books/${book.id}`);
      toast.success('Book removed');
      navigate('/books');
    } catch {
      toast.error('Failed to remove book');
    }
  };

  const handleResetProgress = async (mediaKind = null) => {
    if (!book) return;
    try {
      const url = mediaKind
        ? `/library/books/${book.id}/progress?mediaKind=${encodeURIComponent(mediaKind)}`
        : `/library/books/${book.id}/progress`;
      const res = await api.delete(url);
      if (res.data?.data) {
        setBook((prev) => (prev ? { ...prev, progress: res.data.data } : prev));
        window.dispatchEvent(new CustomEvent('atlas:book-progress-updated', {
          detail: { bookId: book.id, progress: res.data.data },
        }));
      }
      toast.success(mediaKind === 'audiobook' ? 'Listening progress reset' : 'Reading progress reset');
    } catch {
      toast.error('Failed to reset progress');
    }
  };

  if (loading || !book) return null;

  let genres;
  try {
    genres = Array.isArray(book.genres) ? book.genres : JSON.parse(book.genres || '[]');
  } catch { genres = []; }

  const isDownloaded = book.status === 'downloaded';
  const progressData = book.progress || { files: [], ebook: null, audiobook: null, overall_percent: 0 };
  const progressByFileId = Object.fromEntries((progressData.files || []).map((p) => [p.file_id, p]));
  const ebookProgress = progressData.ebook;
  const audiobookProgress = progressData.audiobook;

  const readableFiles = (book.files || []).filter((f) => ['EPUB', 'PDF'].includes((f.format || '').toUpperCase()));
  const primaryReadableFile =
    (ebookProgress?.file_id && readableFiles.find((f) => f.id === ebookProgress.file_id)) ||
    readableFiles[0] ||
    null;
  const audioFiles = (book.files || []).filter((f) => f.media_kind === 'audiobook');
  const firstAudio = audioFiles[0] || null;

  const startAudiobook = (targetFileId = null) => {
    if (audioFiles.length === 0) return;
    const queue = audioFiles.map((af) => ({
      id: `book-file-${af.id}`,
      book_file_id: af.id,
      title: audioFiles.length > 1 ? af.file_path?.split('/').pop() : book.title,
      artist_name: book.author_name || 'Unknown Author',
      album_title: book.title,
      book_id: book.id,
      author_id: book.author_id,
      coverUrl: bookCoverUrl(book.id),
      streamUrl: bookFileStreamUrl(af.id, false),
      format: af.format,
      duration: af.duration || 0,
      startPosition: progressByFileId[af.id]?.position_seconds || 0,
    }));
    const resumeId = targetFileId || audiobookProgress?.file_id;
    const startIdx = resumeId ? Math.max(0, queue.findIndex((t) => t.book_file_id === resumeId)) : 0;
    playTrack(queue[startIdx], queue);
  };

  const coverSrc = bookCoverUrl(book);
  const isAudioActive = firstAudio && currentTrack?.book_id === book.id;
  const ebookPct = Math.round(ebookProgress?.progress_percent || 0);
  const audioPct = Math.round(audiobookProgress?.overall_percent ?? audiobookProgress?.progress_percent ?? 0);
  const primaryFormatLabel =
    primaryReadableFile?.format ||
    firstAudio?.format ||
    (book.book_type || 'eBook').toUpperCase();
  const statusLabel = isDownloaded ? 'Downloaded' : book.status === 'downloading' ? 'Downloading' : 'Missing';
  const statusColorClass = isDownloaded
    ? 'text-emerald-400'
    : book.status === 'downloading'
      ? 'text-cyan-400'
      : 'text-amber-400';

  return (
    <div className="relative min-h-screen pb-24 sm:pb-12">
      {/* Atmospheric cover backdrop (matches MovieDetails) */}
      {coverSrc ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.2 }}
          className="fixed inset-0 z-0 pointer-events-none"
        >
          <img
            src={coverSrc}
            alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="w-full h-full object-cover blur-xl scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-slate-950/80 via-slate-950/70 to-slate-950/95" />
        </motion.div>
      ) : (
        <div className="fixed inset-0 z-0 pointer-events-none bg-slate-950" />
      )}

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 max-w-6xl mx-auto w-full space-y-4"
      >
        {/* ── Top Navigation ── */}
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/books'))}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-200 rounded-lg border border-slate-800 hover:border-slate-700 transition-colors text-sm font-medium shrink-0"
          >
            <ArrowLeft className="w-4 h-4" /> Back
          </button>

          {/* Mobile Delete Button */}
          <button
            onClick={handleDelete}
            className="md:hidden p-2 bg-rose-500/10 hover:bg-rose-500/20 rounded-lg transition-colors text-rose-400 border border-rose-500/20"
            title="Remove book"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        {/* ── Main Card (Matches MovieDetails) ── */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl shadow-xl shadow-black/50 p-4 sm:p-6 lg:p-7">
          <div className="flex flex-col md:flex-row gap-6 lg:gap-8 items-start">

            {/* ─── Left: Poster Column ─── */}
            <div className="w-full max-w-[260px] mx-auto md:max-w-none md:w-[240px] lg:w-[270px] shrink-0 flex flex-col gap-3">
              {/* Cover Art */}
              <div className="relative group rounded-lg overflow-hidden shadow-lg border border-slate-800 aspect-[2/3] bg-slate-950">
                <div className="absolute inset-0 flex flex-col items-center justify-center p-3 text-center text-slate-500">
                  <BookOpen className="w-10 h-10 text-slate-600 mb-2" />
                  <span className="text-xs text-slate-400 font-medium line-clamp-2">{book.title}</span>
                </div>
                <img
                  src={coverSrc}
                  alt={book.title}
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  className="relative z-10 w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-slate-950/90 to-transparent pointer-events-none z-10" />
                {book.olid && (
                  <a
                    href={`https://openlibrary.org${book.olid.startsWith('/') ? book.olid : `/works/${book.olid}`}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="absolute bottom-3 right-3 z-20 flex items-center gap-1 bg-slate-900/85 hover:bg-slate-900 backdrop-blur-sm border border-white/15 hover:border-cyan-400/50 px-2 py-1 rounded-lg transition-all text-[10px] font-bold text-slate-200 hover:text-cyan-300"
                    title="View on Open Library"
                  >
                    <ExternalLink className="w-3 h-3 text-cyan-400" />
                    <span>OpenLibrary</span>
                  </a>
                )}
              </div>

              {/* Format, Status & Primary Search/Action Card */}
              <div className="bg-slate-900/45 border border-white/10 rounded-2xl p-2.5 space-y-2.5">
                <div className="grid grid-cols-2 divide-x divide-white/10 py-1">
                  <div className="flex flex-col items-center justify-center px-2">
                    <div className="flex items-center justify-center h-5">
                      <span className="text-sm font-bold text-white leading-none uppercase">{primaryFormatLabel}</span>
                    </div>
                    <p className="text-[9px] text-slate-500 uppercase tracking-wider font-semibold mt-1">Format</p>
                  </div>
                  <div className="flex flex-col items-center justify-center px-2">
                    <div className="flex items-center justify-center h-5">
                      <span className={`text-xs font-bold leading-none ${statusColorClass}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <p className="text-[9px] text-slate-500 uppercase tracking-wider font-semibold mt-1">Status</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <button
                    onClick={() => setSearchOpen(true)}
                    className="flex items-center justify-center gap-1.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold py-2 px-3 rounded-xl shadow-lg shadow-cyan-500/20 active:scale-[0.98] transition-all text-xs"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Search Releases</span>
                  </button>
                </div>
              </div>
            </div>

            {/* ─── Right: Content Column ─── */}
            <div className="flex-1 min-w-0 w-full flex flex-col">
              {/* Title Row */}
              <div className="flex items-start justify-between gap-3 mb-2 w-full">
                <div className="flex-1 min-w-0">
                  <div className="flex items-start gap-2.5 sm:gap-3">
                    <button
                      onClick={handleToggleMonitor}
                      className="shrink-0 mt-0.5 hover:scale-110 transition-transform"
                      title={book.monitored ? 'Monitored' : 'Unmonitored'}
                    >
                      {book.monitored ? (
                        <Bookmark className="w-6 h-6 sm:w-7 sm:h-7 text-cyan-400 fill-cyan-400" />
                      ) : (
                        <BookmarkMinus className="w-6 h-6 sm:w-7 sm:h-7 text-slate-500" />
                      )}
                    </button>
                    <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold text-white tracking-tight leading-tight break-words min-w-0 flex-1 !mb-0">
                      {book.title}
                    </h1>
                  </div>

                  {/* Meta Details Line: Author, Year, Pages, Type */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-xs sm:text-sm text-slate-400">
                    {book.author_name && (
                      <button
                        onClick={() => navigate(`/books/authors/${book.author_id}`)}
                        className="font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
                      >
                        {book.author_name}
                      </button>
                    )}
                    {book.release_year && (
                      <>
                        <span className="text-slate-600 font-bold">•</span>
                        <span className="font-semibold text-slate-300 tabular-nums">{book.release_year}</span>
                      </>
                    )}
                    {book.page_count && (
                      <>
                        <span className="text-slate-600 font-bold">•</span>
                        <span className="tabular-nums">{book.page_count} pages</span>
                      </>
                    )}
                    <span className="text-slate-600 font-bold">•</span>
                    <span className="px-1.5 py-0.5 border border-slate-600/70 bg-slate-800/40 rounded text-[10px] sm:text-xs font-bold text-slate-300 uppercase">
                      {book.book_type || 'ebook'}
                    </span>
                  </div>

                  {/* Genres text */}
                  {genres.length > 0 && (
                    <p className="text-xs text-slate-400/80 mt-1.5 font-medium tracking-wide">
                      {genres.slice(0, 6).join(' · ')}
                    </p>
                  )}
                </div>

                {/* Action Icons (Desktop) */}
                <div className="hidden md:flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={handleDelete}
                    className="p-2.5 bg-red-500/10 hover:bg-red-500/20 rounded-xl transition-colors text-red-400 border border-red-500/20 hover:border-red-500/30"
                    title="Remove book"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Overview */}
              {book.overview ? (
                <div className="mt-2 mb-4">
                  <div className={`space-y-2.5 text-slate-300 text-sm sm:text-[15px] leading-relaxed ${!isOverviewExpanded ? 'line-clamp-4 sm:line-clamp-none' : ''}`}>
                    {formatBookOverview(book.overview).map((para, idx) => (
                      <p key={idx} className="!mb-0">{para}</p>
                    ))}
                  </div>
                  {book.overview.length > 160 && (
                    <button
                      onClick={() => setIsOverviewExpanded(!isOverviewExpanded)}
                      className="sm:hidden text-xs font-semibold text-cyan-400 hover:text-cyan-300 mt-1 inline-flex items-center gap-1 transition-colors"
                    >
                      {isOverviewExpanded ? 'Show less' : 'Show more'}
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-slate-500 italic text-sm leading-relaxed mt-2 mb-4">
                  No description available.
                </p>
              )}

              {/* Reading & Listening Progress Bars */}
              {(ebookProgress || audiobookProgress) && (
                <div className="space-y-2.5 p-3 sm:p-3.5 rounded-xl bg-slate-950/60 border border-white/10 mb-4">
                  {ebookProgress && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5" />
                          eBook Progress
                          {ebookProgress.total_chapters > 0 && (
                            <span className="text-slate-400 font-normal">
                              · Ch. {ebookProgress.chapter_index + 1}/{ebookProgress.total_chapters}
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-200 tabular-nums">{ebookPct}%</span>
                          <button
                            type="button"
                            onClick={() => handleResetProgress('ebook')}
                            title="Reset reading progress"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset</span>
                          </button>
                        </div>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(0, ebookProgress.progress_percent || 0))}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {audiobookProgress && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-indigo-300 flex items-center gap-1.5">
                          <Headphones className="w-3.5 h-3.5" />
                          Audiobook Progress
                          {audiobookProgress.total_parts > 1 && (
                            <span className="text-slate-400 font-normal">
                              · Part {audiobookProgress.part_index}/{audiobookProgress.total_parts}
                            </span>
                          )}
                          {audiobookProgress.position_seconds > 0 && (
                            <span className="text-slate-400 font-normal tabular-nums hidden sm:inline">
                              · {formatAudioTime(audiobookProgress.position_seconds)}
                              {audiobookProgress.duration_seconds > 0 ? ` / ${formatAudioTime(audiobookProgress.duration_seconds)}` : ''}
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-200 tabular-nums">{audioPct}%</span>
                          <button
                            type="button"
                            onClick={() => handleResetProgress('audiobook')}
                            title="Reset listening progress"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset</span>
                          </button>
                        </div>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(0, audiobookProgress.overall_percent ?? audiobookProgress.progress_percent ?? 0))}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Read / Listen Quick Actions */}
              {(primaryReadableFile || firstAudio) && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {primaryReadableFile && (
                    <button
                      onClick={() => setReaderFile(primaryReadableFile)}
                      className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-500/20 transition-all active:scale-[0.98]"
                    >
                      <BookOpen className="w-4 h-4" />
                      {ebookPct > 0 ? `Continue Reading (${ebookPct}%)` : `Read ${primaryReadableFile.format}`}
                    </button>
                  )}
                  {firstAudio && (
                    <button
                      onClick={() => {
                        if (isAudioActive) {
                          togglePlay();
                          return;
                        }
                        startAudiobook();
                      }}
                      className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-lg shadow-indigo-500/20 transition-all active:scale-[0.98]"
                    >
                      {isAudioActive && isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                      {isAudioActive && isPlaying
                        ? 'Pause Audiobook'
                        : (audioPct > 0 || (audiobookProgress?.position_seconds || 0) > 0)
                          ? `Continue Listening (${audioPct > 0 ? `${audioPct}%` : formatAudioTime(audiobookProgress.position_seconds)})`
                          : 'Listen'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ── Files Card ── */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden shadow-xl shadow-black/50">
          <div className="px-4 sm:px-6 py-3.5 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-200 uppercase tracking-wider">Files ({(book.files || []).length})</h2>
          </div>
          {(book.files || []).length === 0 ? (
            <p className="text-sm text-slate-500 p-6 text-center">No files imported yet. Use Search Releases to grab an eBook or audiobook.</p>
          ) : (
            <div className="divide-y divide-white/5">
              {book.files.map((f) => {
                const fileProg = progressByFileId[f.id];
                const filePct = Math.round(fileProg?.progress_percent || 0);
                const hasFileStarted = filePct > 0 || (fileProg?.position_seconds || 0) > 0;
                return (
                  <div key={f.id} className="px-3.5 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 hover:bg-slate-800/40">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {f.media_kind === 'audiobook' ? <Headphones className="w-4 h-4 text-cyan-400 shrink-0" /> : <BookOpen className="w-4 h-4 text-cyan-400 shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-200 truncate">{f.file_path?.split('/').pop()}</p>
                        <p className="text-xs text-slate-400">
                          {f.format} · {formatSize(f.file_size)}
                          {f.bitrate ? ` · ${f.bitrate} kbps` : ''}
                          {hasFileStarted && (
                            <span className="text-cyan-400 font-semibold">
                              {' · '}
                              {filePct}%
                              {f.media_kind === 'audiobook' && fileProg?.position_seconds > 0
                                ? ` (${formatAudioTime(fileProg.position_seconds)})`
                                : f.media_kind === 'ebook' && fileProg?.total_chapters > 0
                                  ? ` (Ch. ${fileProg.chapter_index + 1}/${fileProg.total_chapters})`
                                  : ''}
                            </span>
                          )}
                        </p>
                        {hasFileStarted && (
                          <div className="w-full max-w-xs h-1 rounded-full bg-slate-800 overflow-hidden mt-1.5">
                            <div
                              className={`h-full rounded-full ${f.media_kind === 'audiobook' ? 'bg-indigo-400' : 'bg-emerald-400'}`}
                              style={{ width: `${Math.min(100, Math.max(filePct, fileProg?.progress_percent || 0, 1))}%` }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 justify-end">
                      {['EPUB', 'PDF'].includes((f.format || '').toUpperCase()) && (
                        <button
                          type="button"
                          onClick={() => setReaderFile(f)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-semibold"
                        >
                          <BookOpen className="w-3.5 h-3.5" /> {filePct > 0 ? 'Continue' : 'Read'}
                        </button>
                      )}
                      {f.media_kind === 'audiobook' && (() => {
                        const isThisPlaying = currentTrack?.id === `book-file-${f.id}`;
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              if (isThisPlaying) {
                                togglePlay();
                                return;
                              }
                              startAudiobook(f.id);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 text-xs font-semibold"
                          >
                            {isThisPlaying && isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                            {isThisPlaying && isPlaying ? 'Pause' : hasFileStarted ? 'Continue' : 'Play'}
                          </button>
                        );
                      })()}
                      <a
                        href={bookFileStreamUrl(f.id, true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 text-xs font-semibold shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          const fileName = f.file_path?.split('/').pop() || 'this file';
                          if (!window.confirm(`Delete "${fileName}" from disk and library?`)) return;
                          try {
                            const res = await api.delete(`/library/books/files/${f.id}`);
                            if (res.data?.status === 'success') {
                              setBook(res.data.data);
                              toast.success('File deleted');
                            }
                          } catch {
                            toast.error('Failed to delete file');
                          }
                        }}
                        className="inline-flex items-center justify-center p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors shrink-0"
                        title="Delete file"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </motion.div>

      {searchOpen && (
        <ManualSearchModal
          mediaId={book.id}
          mediaType="book"
          title={`${book.author_name || ''} - ${book.title}`}
          onClose={() => setSearchOpen(false)}
          onGrabbed={() => {
            setSearchOpen(false);
            fetchBook();
          }}
        />
      )}
      <BookReaderModal
        open={!!readerFile}
        onClose={() => setReaderFile(null)}
        book={book}
        file={readerFile}
        initialProgress={readerFile ? progressByFileId[readerFile.id] : null}
        onProgressSaved={(prog) => setBook((prev) => (prev ? { ...prev, progress: prog } : prev))}
      />
    </div>
  );
}
