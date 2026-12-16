import { useState, useEffect, useRef, useCallback } from 'react';
import { Search, Plus, Loader2, BookOpen, User, Headphones, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { withServerUrl } from '../../lib/serverUrl';
import ModalShell from '../shared/ModalShell';

const toProxiedCover = (url) => {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) {
    return withServerUrl(`/api/library/books/cover-proxy?url=${encodeURIComponent(url)}`);
  }
  return withServerUrl(url);
};

const ThumbImage = ({ src, fallbacks = [], fallback: FallbackIcon, wrapperClass, iconClass }) => {
  const candidates = [src, ...fallbacks].filter(Boolean).map(toProxiedCover).filter(Boolean);
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [src]);
  const currentSrc = candidates[idx] || null;
  const advance = () => setIdx((i) => i + 1);

  return (
    <div className={wrapperClass}>
      {currentSrc ? (
        <img
          src={currentSrc}
          alt=""
          loading="lazy"
          className="w-full h-full object-cover"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth <= 1 || e.currentTarget.naturalHeight <= 1) {
              advance();
            }
          }}
          onError={advance}
        />
      ) : (
        <FallbackIcon className={iconClass} />
      )}
    </div>
  );
};

export default function AddBookModal({ open, onClose, onAdded }) {
  const [searchMode, setSearchMode] = useState('book'); // 'book' | 'author'
  const [bookType, setBookType] = useState('ebook'); // 'ebook' | 'audiobook'
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [addingId, setAddingId] = useState(null);
  const [results, setResults] = useState({ authors: [], books: [] });
  const searchTimerRef = useRef(null);
  const abortRef = useRef(null);
  const inputRef = useRef(null);

  const runSearch = useCallback(async (qStr) => {
    const trimmed = (qStr ?? '').trim();
    if (!trimmed) {
      setResults({ authors: [], books: [] });
      setLoading(false);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const res = await api.get('/library/books/search/metadata', {
        params: { q: trimmed, type: 'all' },
        signal: controller.signal,
      });
      if (res.data?.status === 'success') {
        setResults(res.data.data || { authors: [], books: [] });
      }
    } catch (err) {
      if (controller.signal.aborted || err.code === 'ERR_CANCELED') return;
      toast.error('Failed to search Open Library');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      clearTimeout(searchTimerRef.current);
      abortRef.current?.abort();
      setQuery('');
      setResults({ authors: [], books: [] });
      setLoading(false);
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!query.trim()) {
      clearTimeout(searchTimerRef.current);
      abortRef.current?.abort();
      setResults({ authors: [], books: [] });
      setLoading(false);
      return;
    }
    clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      runSearch(query);
    }, 450);
    return () => clearTimeout(searchTimerRef.current);
  }, [query, open, runSearch]);

  if (!open) return null;

  const handleSearch = (e) => {
    e?.preventDefault();
    clearTimeout(searchTimerRef.current);
    runSearch(query);
  };

  const switchMode = (nextMode) => {
    setSearchMode(nextMode);
    const list = nextMode === 'author' ? results.authors : results.books;
    if (query.trim() && (!list || list.length === 0) && !loading) {
      clearTimeout(searchTimerRef.current);
      runSearch(query);
    }
  };

  const handleAddBook = async (b) => {
    setAddingId(b.olid);
    try {
      const res = await api.post('/library/books', {
        olid: b.olid,
        title: b.title,
        authorOlid: b.author_olid,
        authorName: b.author_name,
        releaseYear: b.release_year,
        coverUrl: b.cover_url,
        isbn10: b.isbn_10,
        isbn13: b.isbn_13,
        pageCount: b.page_count,
        genres: b.genres,
        bookType,
      });
      if (res.data?.status === 'success') {
        toast.success(`Added "${b.title}"`);
        onAdded?.();
        onClose();
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to add book');
    } finally {
      setAddingId(null);
    }
  };

  const handleAddAuthor = async (a) => {
    setAddingId(a.olid);
    try {
      const res = await api.post('/library/books/authors', {
        olid: a.olid,
        name: a.name,
        bookType,
      });
      if (res.data?.status === 'success') {
        toast.success(`Added author "${a.name}"`);
        onAdded?.();
        onClose();
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to add author');
    } finally {
      setAddingId(null);
    }
  };

  const items = searchMode === 'author' ? results.authors : results.books;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="2xl"
      title={searchMode === 'author' ? 'Add Book Author' : 'Add Book'}
      icon={<BookOpen className="w-5 h-5 text-cyan-400" />}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-950/70 rounded-xl border border-white/10">
            <button
              type="button"
              onClick={() => switchMode('book')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                searchMode === 'book'
                  ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-md shadow-cyan-500/20'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> Books
            </button>
            <button
              type="button"
              onClick={() => switchMode('author')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                searchMode === 'author'
                  ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-md shadow-cyan-500/20'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <User className="w-3.5 h-3.5" /> Authors
            </button>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-950/70 rounded-xl border border-white/10">
            <button
              type="button"
              onClick={() => setBookType('ebook')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                bookType === 'ebook' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> eBook
            </button>
            <button
              type="button"
              onClick={() => setBookType('audiobook')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                bookType === 'audiobook' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Headphones className="w-3.5 h-3.5" /> Audiobook
            </button>
          </div>
        </div>

        {/* Search input bar */}
        <form onSubmit={handleSearch} className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              searchMode === 'author'
                ? 'Search authors on Open Library (e.g. Gillian Flynn, Brandon Sanderson)...'
                : 'Search books on Open Library (e.g. Gone Girl, or ISBN)...'
            }
            autoFocus
            className="w-full pl-10 pr-10 py-2.5 bg-slate-950/70 border border-white/10 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-500/15 transition-all"
          />
          {loading ? (
            <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none flex items-center">
              <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
            </div>
          ) : query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setResults({ authors: [], books: [] });
                inputRef.current?.focus();
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors cursor-pointer"
              title="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : null}
        </form>

        {/* Results list */}
        <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1 -mr-1 custom-scrollbar">
          {searchMode === 'author' ? (
            items.map((a) => (
              <div key={a.olid} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-950/50 hover:bg-slate-900/70 border border-white/10 hover:border-white/20 transition-all">
                <div className="flex items-center gap-3 min-w-0">
                  <ThumbImage
                    src={a.image_url}
                    fallback={User}
                    wrapperClass="w-10 h-10 rounded-lg bg-slate-900/80 border border-white/10 overflow-hidden shrink-0 flex items-center justify-center text-slate-400"
                    iconClass="w-4 h-4"
                  />
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-slate-100 truncate">{a.name}</p>
                    <p className="text-xs text-slate-400 truncate">
                      {a.top_work ? `Known for: ${a.top_work}` : `${a.work_count || 0} works`}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => handleAddAuthor(a)}
                  disabled={addingId === a.olid}
                  className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-semibold flex items-center gap-1 shrink-0 disabled:opacity-50 shadow-sm shadow-cyan-500/20 cursor-pointer"
                >
                  {addingId === a.olid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Add Author
                </button>
              </div>
            ))
          ) : (
            items.map((b) => (
              <div key={b.olid} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-950/50 hover:bg-slate-900/70 border border-white/10 hover:border-white/20 transition-all">
                <div className="flex items-center gap-3 min-w-0">
                  <ThumbImage
                    src={b.cover_url}
                    fallbacks={b.fallback_covers}
                    fallback={BookOpen}
                    wrapperClass="w-10 h-14 rounded-lg bg-slate-900/80 border border-white/10 overflow-hidden shrink-0 flex items-center justify-center text-slate-400"
                    iconClass="w-4 h-4"
                  />
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-slate-100 truncate">{b.title}</p>
                    <p className="text-xs text-slate-400 truncate">
                      {b.author_name}{b.release_year ? ` · ${b.release_year}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => handleAddBook(b)}
                  disabled={addingId === b.olid}
                  className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-semibold flex items-center gap-1 shrink-0 disabled:opacity-50 shadow-sm shadow-cyan-500/20 cursor-pointer"
                >
                  {addingId === b.olid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Add
                </button>
              </div>
            ))
          )}

          {!loading && query.trim() && items.length === 0 && (
            <div className="flex flex-col items-center justify-center py-8 px-4 rounded-xl border border-white/5 bg-slate-950/35 text-center">
              <Search className="w-5 h-5 text-slate-500 mb-2" />
              <p className="text-sm font-medium text-slate-300">
                No {searchMode === 'author' ? 'authors' : 'books'} found for &ldquo;{query}&rdquo;
              </p>
              <p className="text-xs text-slate-500 mt-0.5">Try a different spelling or include the author name.</p>
            </div>
          )}

          {!query.trim() && (
            <div className="flex flex-col items-center justify-center py-8 px-4 rounded-xl border border-dashed border-white/10 bg-slate-950/30 text-center">
              <div className="w-10 h-10 rounded-xl bg-slate-900/90 border border-white/10 flex items-center justify-center text-cyan-400/80 mb-2.5">
                {searchMode === 'author' ? <User className="w-5 h-5" /> : <BookOpen className="w-5 h-5" />}
              </div>
              <p className="text-sm font-medium text-slate-300">
                Search Open Library for {searchMode === 'author' ? 'an author' : 'a book'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {searchMode === 'author'
                  ? 'Results appear automatically as you type.'
                  : 'Results appear automatically as you type. Search by title, author, or ISBN.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
