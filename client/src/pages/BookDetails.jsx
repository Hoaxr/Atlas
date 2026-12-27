import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, BookOpen, Search, Bookmark, BookmarkMinus, Trash2, Download, Headphones, Play, Pause, ExternalLink, RotateCcw, ChevronLeft, ChevronRight, Folder, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import DeleteMediaModal from '../components/shared/DeleteMediaModal';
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
const BookReaderModal = lazy(() => import('../components/books/BookReaderModal'));

export default function BookDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [book, setBook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [readerFile, setReaderFile] = useState(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingBook, setDeletingBook] = useState(false);
  const [deleteFileTarget, setDeleteFileTarget] = useState(null);
  const [deletingFile, setDeletingFile] = useState(false);
  const [isOverviewExpanded, setIsOverviewExpanded] = useState(false);
  const [siblingIds, setSiblingIds] = useState([]);
  const { playTrack, currentTrack, isPlaying, togglePlay } = useAudioPlayer();

  useEffect(() => {
    api.get('/library/books')
      .then((res) => {
        if (res.data?.status === 'success' && Array.isArray(res.data.data)) {
          setSiblingIds(res.data.data.map((b) => b.id));
        }
      })
      .catch(() => {});
  }, []);

  const currentBookIdx = siblingIds.indexOf(Number(id));
  const prevBookId = currentBookIdx > 0 ? siblingIds[currentBookIdx - 1] : null;
  const nextBookId = currentBookIdx >= 0 && currentBookIdx < siblingIds.length - 1 ? siblingIds[currentBookIdx + 1] : null;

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

  const handleDelete = async (deleteFiles) => {
    if (!book || deletingBook) return;
    setDeletingBook(true);
    try {
      await api.delete(`/library/books/${book.id}?deleteFiles=${deleteFiles}`);
      toast.success('Book removed');
      navigate('/books');
    } catch {
      toast.error('Failed to remove book');
    } finally {
      setDeletingBook(false);
      setDeleteModalOpen(false);
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!deleteFileTarget || deletingFile) return;
    setDeletingFile(true);
    try {
      const res = await api.delete(`/library/books/files/${deleteFileTarget.id}`);
      if (res.data?.status === 'success') {
        setBook(res.data.data);
        toast.success('File deleted');
      }
    } catch {
      toast.error('Failed to delete file');
    } finally {
      setDeletingFile(false);
      setDeleteFileTarget(null);
    }
  };

  const handleToggleFinished = async () => {
    if (!book) return;
    const prevVal = book.finished;
    const nextVal = prevVal ? 0 : 1;
    setBook((prev) => (prev ? { ...prev, finished: nextVal } : prev));
    try {
      await api.post(`/library/books/${book.id}/finished`, { finished: nextVal });
      toast.success(nextVal ? 'Marked as finished' : 'Marked as unfinished');
    } catch {
      setBook((prev) => (prev ? { ...prev, finished: prevVal } : prev));
      toast.error('Failed to update finished status');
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

  const totalBookSize = (book.files || []).reduce((sum, f) => sum + (Number(f.file_size) || 0), 0);
  const coverSrc = bookCoverUrl(book);
  const isAudioActive = firstAudio && currentTrack?.book_id === book.id;
  const ebookPct = Math.round(ebookProgress?.progress_percent || 0);
  const audioPct = Math.round(audiobookProgress?.overall_percent ?? audiobookProgress?.progress_percent ?? 0);
  const fileFormats = [...new Set((book.files || []).map((f) => (f.format || '').toUpperCase()).filter(Boolean))];
  const primaryFormatLabel =
    fileFormats.length > 0
      ? fileFormats.join(' / ')
      : (book.book_type || 'eBook').toUpperCase();
  const bookTypeLabel =
    readableFiles.length > 0 && audioFiles.length > 0
      ? 'EBOOK & AUDIO'
      : audioFiles.length > 0 && readableFiles.length === 0
        ? 'AUDIOBOOK'
        : (book.book_type || 'ebook');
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

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Mobile Delete Button */}
            <button
              onClick={() => setDeleteModalOpen(true)}
              className="md:hidden p-2 bg-rose-500/10 hover:bg-rose-500/20 rounded-lg transition-colors text-rose-400 border border-rose-500/20 cursor-pointer"
              title="Remove book"
            >
              <Trash2 className="w-4 h-4" />
            </button>

            <button
              onClick={() => prevBookId && navigate(`/books/${prevBookId}`)}
              disabled={!prevBookId}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Previous book"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => nextBookId && navigate(`/books/${nextBookId}`)}
              disabled={!nextBookId}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Next book"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ── Main Card ── */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl shadow-xl shadow-black/50 p-4 sm:p-6 lg:p-7">
          <div className="flex flex-col md:flex-row gap-6 lg:gap-8 items-stretch">

            {/* ─── Left: Cover Art ─── */}
            <div className="w-full max-w-[230px] mx-auto md:max-w-none md:w-[210px] lg:w-[230px] shrink-0">
              <div className="relative group rounded-xl overflow-hidden shadow-lg border border-slate-800 aspect-[2/3] bg-slate-950">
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
                {Boolean(book.finished) && (
                  <div className="absolute bottom-3 left-3 z-20 inline-flex items-center gap-1 bg-emerald-500/90 backdrop-blur-sm border border-emerald-300/60 px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider text-slate-950 shadow-lg">
                    <CheckCircle2 className="w-3 h-3 stroke-[2.5]" />
                    <span>Finished</span>
                  </div>
                )}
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
            </div>

            {/* ─── Right: Content Column ─── */}
            <div className="flex-1 min-w-0 w-full flex flex-col justify-between gap-4">
              <div className="space-y-3">
                {/* Title Row */}
                <div className="flex items-start justify-between gap-3 w-full">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2.5 sm:gap-3">
                      <button
                        onClick={handleToggleMonitor}
                        className="inline-flex items-center justify-center shrink-0 hover:scale-110 transition-transform cursor-pointer"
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

                    {/* Meta Details Line: Author, Year, Type */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-xs sm:text-sm text-slate-400">
                      {book.author_name && (
                        <button
                          onClick={() => navigate(`/books/authors/${book.author_id}`)}
                          className="font-semibold text-cyan-400 hover:text-cyan-300 transition-colors cursor-pointer"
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
                      <span className="text-slate-600 font-bold">•</span>
                      <span className="px-2 py-0.5 border border-white/10 bg-slate-800/80 rounded text-[10px] sm:text-xs font-bold text-slate-200 uppercase">
                        {bookTypeLabel}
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
                      onClick={() => setDeleteModalOpen(true)}
                      className="p-2.5 bg-rose-500/10 hover:bg-rose-500/20 rounded-xl transition-colors text-rose-400 border border-rose-500/20 hover:border-rose-500/30 cursor-pointer"
                      title="Remove book"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Overview */}
                {book.overview && (
                  <div>
                    <div className={`space-y-2 text-slate-300 text-sm leading-relaxed ${!isOverviewExpanded ? 'line-clamp-3' : ''}`}>
                      {formatBookOverview(book.overview).map((para, idx) => (
                        <p key={idx} className="!mb-0">{para}</p>
                      ))}
                    </div>
                    {book.overview.length > 160 && (
                      <button
                        onClick={() => setIsOverviewExpanded(!isOverviewExpanded)}
                        className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 mt-1 inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {isOverviewExpanded ? 'Show less' : 'Show more'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Compact Stats Strip & Progress */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Status</div>
                    <div className={`mt-0.5 text-xs sm:text-sm font-bold ${statusColorClass}`}>
                      {statusLabel}
                    </div>
                  </div>
                  <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Format</div>
                    <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-100 uppercase truncate">
                      {primaryFormatLabel}
                    </div>
                  </div>
                  <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Size</div>
                    <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-100 tabular-nums">
                      {totalBookSize > 0 ? formatSize(totalBookSize) : '—'}
                    </div>
                  </div>
                  <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {book.page_count ? 'Pages' : 'Files'}
                    </div>
                    <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-100 tabular-nums">
                      {book.page_count ? book.page_count : (book.files || []).length}
                    </div>
                  </div>
                </div>

                {/* Reading & Listening Progress Bars */}
                {(primaryReadableFile || firstAudio || ebookProgress || audiobookProgress) && (
                  <div className="space-y-2.5 p-3 rounded-xl bg-slate-950/55 border border-white/10">
                    {(primaryReadableFile || ebookProgress) && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
                            <BookOpen className="w-3.5 h-3.5" />
                            eBook Progress
                            {ebookProgress?.total_chapters > 0 && (
                              <span className="text-slate-400 font-normal">
                                · Ch. {ebookProgress.chapter_index + 1}/{ebookProgress.total_chapters}
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-200 tabular-nums">{ebookPct}%</span>
                            {ebookProgress && ebookPct > 0 && (
                              <button
                                type="button"
                                onClick={() => handleResetProgress('ebook')}
                                title="Reset reading progress"
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-colors cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Reset</span>
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-300"
                            style={{ width: `${Math.min(100, Math.max(0, ebookProgress?.progress_percent || 0))}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {(firstAudio || audiobookProgress) && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-indigo-300 flex items-center gap-1.5">
                            <Headphones className="w-3.5 h-3.5" />
                            Audiobook Progress
                            {audiobookProgress?.total_parts > 1 && (
                              <span className="text-slate-400 font-normal">
                                · Part {audiobookProgress.part_index}/{audiobookProgress.total_parts}
                              </span>
                            )}
                            {audiobookProgress?.position_seconds > 0 && (
                              <span className="text-slate-400 font-normal tabular-nums hidden sm:inline">
                                · {formatAudioTime(audiobookProgress.position_seconds)}
                                {audiobookProgress.duration_seconds > 0 ? ` / ${formatAudioTime(audiobookProgress.duration_seconds)}` : ''}
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-200 tabular-nums">{audioPct}%</span>
                            {audiobookProgress && (audioPct > 0 || (audiobookProgress.position_seconds || 0) > 0) && (
                              <button
                                type="button"
                                onClick={() => handleResetProgress('audiobook')}
                                title="Reset listening progress"
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-colors cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Reset</span>
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-300"
                            style={{ width: `${Math.min(100, Math.max(0, audiobookProgress?.overall_percent ?? audiobookProgress?.progress_percent ?? 0))}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Unified Action Row */}
              <div className="flex flex-wrap items-center gap-2.5">
                {primaryReadableFile && (
                  <button
                    onClick={() => setReaderFile(primaryReadableFile)}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition-all active:scale-[0.98] cursor-pointer"
                  >
                    <BookOpen className="w-4 h-4" />
                    <span>Read</span>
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
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-lg shadow-cyan-500/20 transition-all active:scale-[0.98] cursor-pointer"
                  >
                    {isAudioActive && isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    <span>{isAudioActive && isPlaying ? 'Pause' : 'Listen'}</span>
                  </button>
                )}
                <button
                  onClick={() => setSearchOpen(true)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-white/10 hover:border-cyan-500/40 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                >
                  <Search className="w-4 h-4 text-cyan-400" />
                  <span>Search Releases</span>
                </button>
                <button
                  onClick={handleToggleFinished}
                  className={`px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer ${
                    book.finished
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/40'
                      : 'bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 border-white/10 hover:border-emerald-500/40'
                  }`}
                  title={book.finished ? 'Mark as unfinished' : 'Mark as finished'}
                >
                  <CheckCircle2 className={`w-4 h-4 ${book.finished ? 'text-emerald-400' : 'text-slate-400'}`} />
                  <span>{book.finished ? 'Finished' : 'Mark Finished'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* ── Files Card (Matches AlbumDetails Tracklist) ── */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden shadow-xl shadow-black/50">
          <div className="px-4 sm:px-6 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
              <Folder className="w-4 h-4 text-cyan-400" />
              Files ({(book.files || []).length})
            </h2>
            {totalBookSize > 0 && (
              <span className="text-xs text-slate-400 tabular-nums">{formatSize(totalBookSize)} total</span>
            )}
          </div>
          {(book.files || []).length === 0 ? (
            <p className="text-sm text-slate-500 p-6 text-center">No files imported yet. Use Search Releases to grab an eBook or audiobook.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-950/35">
                    <th className="py-2.5 pl-4 sm:pl-6 pr-2 w-10">Type</th>
                    <th className="py-2.5 px-3">File</th>
                    <th className="hidden sm:table-cell py-2.5 px-3">Format</th>
                    <th className="hidden md:table-cell py-2.5 px-3">Pages / Duration</th>
                    <th className="py-2.5 px-3 text-right">Size</th>
                    <th className="py-2.5 pl-3 pr-4 sm:pr-6 text-right w-24">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {book.files.map((f) => {
                    const fileProg = progressByFileId[f.id];
                    const filePct = Math.round(fileProg?.progress_percent || 0);
                    const hasFileStarted = filePct > 0 || (fileProg?.position_seconds || 0) > 0;
                    const fileName = f.file_path?.split('/').pop() || 'File';
                    const isAudio = f.media_kind === 'audiobook';
                    return (
                      <tr key={f.id} className="hover:bg-white/[0.03] transition-colors group">
                        <td className="py-3 pl-4 sm:pl-6 pr-2">
                          <div
                            className="w-8 h-8 rounded-lg bg-slate-950/60 border border-white/10 flex items-center justify-center text-cyan-400"
                            title={isAudio ? 'Audiobook' : 'eBook'}
                          >
                            {isAudio ? <Headphones className="w-4 h-4" /> : <BookOpen className="w-4 h-4" />}
                          </div>
                        </td>
                        <td className="py-3 px-3 min-w-0 max-w-[200px] sm:max-w-md">
                          <div className="text-sm font-medium text-slate-200 truncate" title={fileName}>
                            {fileName}
                          </div>
                          <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 sm:hidden">
                            <span className="font-mono uppercase">{f.format}</span>
                            {f.bitrate ? <span>· {f.bitrate} kbps</span> : null}
                          </div>
                          {hasFileStarted && (
                            <div className="text-[11px] text-cyan-400 font-semibold mt-0.5 tabular-nums">
                              {filePct}%
                              {isAudio && fileProg?.position_seconds > 0
                                ? ` · ${formatAudioTime(fileProg.position_seconds)}`
                                : !isAudio && fileProg?.total_chapters > 0
                                  ? ` · Ch. ${fileProg.chapter_index + 1}/${fileProg.total_chapters}`
                                  : ''}
                            </div>
                          )}
                        </td>
                        <td className="hidden sm:table-cell py-3 px-3">
                          <span className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/20 text-[11px] font-bold font-mono uppercase">
                            {f.format || '—'}
                          </span>
                        </td>
                        <td className="hidden md:table-cell py-3 px-3 text-xs text-slate-400 tabular-nums">
                          {isAudio
                            ? (f.bitrate && f.duration
                                ? `${formatAudioTime(f.duration)} · ${f.bitrate} kbps`
                                : f.duration
                                  ? formatAudioTime(f.duration)
                                  : f.bitrate
                                    ? `${f.bitrate} kbps`
                                    : '—')
                            : (f.page_count || book.page_count
                                ? `${f.page_count || book.page_count} pages`
                                : fileProg?.total_chapters > 0
                                  ? `${fileProg.total_chapters} chapters`
                                  : '—')}
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-300 font-medium text-right tabular-nums whitespace-nowrap">
                          {formatSize(f.file_size)}
                        </td>
                        <td className="py-3 pl-3 pr-4 sm:pr-6">
                          <div className="flex items-center justify-end gap-1.5">
                            <a
                              href={bookFileStreamUrl(f.id, true)}
                              className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-cyan-400 border border-white/10 inline-flex items-center justify-center transition-colors"
                              title="Download file"
                            >
                              <Download className="w-4 h-4" />
                            </a>
                            <button
                              type="button"
                              onClick={() => setDeleteFileTarget({ id: f.id, name: fileName })}
                              className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="Delete file"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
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

      <DeleteMediaModal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        onConfirm={handleDelete}
        title={`Delete ${book.title}`}
        itemName={book.title}
        description="This will remove this book and its reading progress from your library."
        deleteFilesLabel="Also delete all book files from disk"
        confirmLabel="Delete Book"
        deleting={deletingBook}
      />

      <DeleteMediaModal
        open={Boolean(deleteFileTarget)}
        onClose={() => setDeleteFileTarget(null)}
        onConfirm={handleConfirmDeleteFile}
        title="Delete File"
        itemName={deleteFileTarget?.name || ''}
        description="This will permanently delete the file from disk and remove it from your library."
        showDeleteFiles={false}
        confirmLabel="Delete File"
        deleting={deletingFile}
      />
      {readerFile && (
        <Suspense fallback={null}>
          <BookReaderModal
            open={!!readerFile}
            onClose={() => setReaderFile(null)}
            book={book}
            file={readerFile}
            initialProgress={progressByFileId[readerFile.id] || null}
            onProgressSaved={(prog) => setBook((prev) => (prev ? { ...prev, progress: prog } : prev))}
          />
        </Suspense>
      )}
    </div>
  );
}
