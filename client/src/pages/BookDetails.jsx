import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, BookOpen, Search, Bookmark, Trash2, Download, CheckCircle2, AlertCircle, Headphones, Play, Pause } from 'lucide-react';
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
import { bookCoverUrl, bookFileStreamUrl } from '../lib/posterUrl';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import ManualSearchModal from '../components/ManualSearchModal';
import BookReaderModal from '../components/books/BookReaderModal';

export default function BookDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [book, setBook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [readerFile, setReaderFile] = useState(null);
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

  return (
    <div className="space-y-5 sm:space-y-6 pb-24 sm:pb-6">
      <button onClick={() => navigate('/books')} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-cyan-400 transition-colors">
        <ArrowLeft className="w-4 h-4" /> Back to Books
      </button>

      <div className="glass-panel rounded-2xl border border-white/10 p-4 sm:p-6 flex flex-col sm:flex-row gap-5 sm:gap-6">
        <div className="w-36 sm:w-44 aspect-[2/3] rounded-xl bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center border border-white/10 relative mx-auto sm:mx-0">
          <BookOpen className="w-10 h-10 text-slate-600" />
          <img
            src={bookCoverUrl(book)}
            alt={book.title}
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="absolute inset-0 w-full h-full object-cover"
          />
        </div>

        <div className="flex-1 min-w-0 space-y-4 text-center sm:text-left">
          <div>
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mb-1">
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                isDownloaded ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
              }`}>
                {isDownloaded ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {isDownloaded ? 'Downloaded' : 'Missing'}
              </span>
              <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-700 uppercase">
                {book.book_type || 'ebook'}
              </span>
              {book.release_year && <span className="text-xs text-slate-400 tabular-nums">{book.release_year}</span>}
              {book.page_count && <span className="text-xs text-slate-400 tabular-nums">{book.page_count} pages</span>}
            </div>

            <h1 className="text-2xl sm:text-3xl font-black text-slate-100 !mb-1">{book.title}</h1>
            <button
              onClick={() => navigate(`/books/authors/${book.author_id}`)}
              className="text-sm font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              {book.author_name}
            </button>
          </div>

          {book.overview && <p className="text-sm text-slate-300 leading-relaxed text-left">{book.overview}</p>}

          {genres.length > 0 && (
            <div className="flex flex-wrap justify-center sm:justify-start gap-1.5">
              {genres.slice(0, 8).map((g) => (
                <span key={g} className="px-2.5 py-0.5 rounded-full text-xs bg-slate-800/80 text-slate-300 border border-white/10">
                  {g}
                </span>
              ))}
            </div>
          )}

          {(ebookProgress || audiobookProgress) && (
            <div className="space-y-2.5 p-3 sm:p-3.5 rounded-xl bg-slate-900/70 border border-white/10 text-left">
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
                    <span className="font-bold text-slate-200 tabular-nums">{Math.round(ebookProgress.progress_percent || 0)}%</span>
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
                    <span className="font-bold text-slate-200 tabular-nums">
                      {Math.round(audiobookProgress.overall_percent ?? audiobookProgress.progress_percent ?? 0)}%
                    </span>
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

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 sm:gap-2.5 pt-2">
            {(() => {
              const isAudioActive = firstAudio && currentTrack?.book_id === book.id;
              const ebookPct = Math.round(ebookProgress?.progress_percent || 0);
              const audioPct = Math.round(audiobookProgress?.overall_percent ?? audiobookProgress?.progress_percent ?? 0);
              return (
                <>
                  {primaryReadableFile && (
                    <button
                      onClick={() => setReaderFile(primaryReadableFile)}
                      className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-sm"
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
                      className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-sm"
                    >
                      {isAudioActive && isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                      {isAudioActive && isPlaying
                        ? 'Pause Audiobook'
                        : audioPct > 0
                          ? `Continue Listening (${audioPct}%)`
                          : 'Listen'}
                    </button>
                  )}
                </>
              );
            })()}
            <button
              onClick={() => setSearchOpen(true)}
              className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-sm"
            >
              <Search className="w-4 h-4" /> Search Releases
            </button>
            <button
              onClick={handleToggleMonitor}
              className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold border flex items-center gap-1.5 ${
                book.monitored ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              <Bookmark className={`w-4 h-4 ${book.monitored ? 'fill-emerald-400' : ''}`} />
              {book.monitored ? 'Monitored' : 'Unmonitored'}
            </button>
            <button
              onClick={handleDelete}
              className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 flex items-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" /> Remove
            </button>
          </div>
        </div>
      </div>

      <div className="bg-slate-900/50 border border-white/10 rounded-xl overflow-hidden shadow-xl">
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-200 uppercase tracking-wider">Files ({(book.files || []).length})</h2>
        </div>
        {(book.files || []).length === 0 ? (
          <p className="text-sm text-slate-500 p-6 text-center">No files imported yet. Use Search Releases to grab an eBook or audiobook.</p>
        ) : (
          <div className="divide-y divide-white/5">
            {book.files.map((f) => {
              const fileProg = progressByFileId[f.id];
              const filePct = Math.round(fileProg?.progress_percent || 0);
              return (
              <div key={f.id} className="px-3.5 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 hover:bg-slate-800/40">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {f.media_kind === 'audiobook' ? <Headphones className="w-4 h-4 text-cyan-400 shrink-0" /> : <BookOpen className="w-4 h-4 text-cyan-400 shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-200 truncate">{f.file_path?.split('/').pop()}</p>
                    <p className="text-xs text-slate-400">
                      {f.format} · {formatSize(f.file_size)}
                      {f.bitrate ? ` · ${f.bitrate} kbps` : ''}
                      {filePct > 0 && (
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
                    {filePct > 0 && (
                      <div className="w-full max-w-xs h-1 rounded-full bg-slate-800 overflow-hidden mt-1.5">
                        <div
                          className={`h-full rounded-full ${f.media_kind === 'audiobook' ? 'bg-indigo-400' : 'bg-emerald-400'}`}
                          style={{ width: `${Math.min(100, filePct)}%` }}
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
                        {isThisPlaying && isPlaying ? 'Pause' : filePct > 0 ? 'Continue' : 'Play'}
                      </button>
                    );
                  })()}
                  <a
                    href={bookFileStreamUrl(f.id, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 text-xs font-semibold shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" /> Download
                  </a>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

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
