import { useState, useEffect } from 'react';
import { X, Search, Plus, Loader2, BookOpen, User, Headphones } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { withServerUrl } from '../../lib/serverUrl';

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

  if (!open) return null;

  const runSearch = async (qStr) => {
    const trimmed = (qStr ?? query).trim();
    if (!trimmed) return;
    setLoading(true);
    try {
      const res = await api.get('/library/books/search/metadata', {
        params: { q: trimmed, type: 'all' },
      });
      if (res.data?.status === 'success') {
        setResults(res.data.data || { authors: [], books: [] });
      }
    } catch {
      toast.error('Failed to search Open Library');
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = (e) => {
    e?.preventDefault();
    runSearch(query);
  };

  const switchMode = (nextMode) => {
    setSearchMode(nextMode);
    const list = nextMode === 'author' ? results.authors : results.books;
    if (query.trim() && (!list || list.length === 0) && !loading) {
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-cyan-400" />
            <h2 className="text-lg font-bold text-slate-100">Add Books or Authors</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-3.5 sm:p-5 space-y-3 sm:space-y-4 border-b border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex bg-[#101e31] p-1 rounded-xl border border-[#1c2d46]">
              <button
                type="button"
                onClick={() => switchMode('book')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${searchMode === 'book' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'}`}
              >
                <BookOpen className="w-3.5 h-3.5" /> Books
              </button>
              <button
                type="button"
                onClick={() => switchMode('author')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${searchMode === 'author' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'}`}
              >
                <User className="w-3.5 h-3.5" /> Authors
              </button>
            </div>

            <div className="flex bg-[#101e31] p-1 rounded-xl border border-[#1c2d46]">
              <button
                type="button"
                onClick={() => setBookType('ebook')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${bookType === 'ebook' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`}
              >
                <BookOpen className="w-3.5 h-3.5" /> eBook
              </button>
              <button
                type="button"
                onClick={() => setBookType('audiobook')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${bookType === 'audiobook' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`}
              >
                <Headphones className="w-3.5 h-3.5" /> Audiobook
              </button>
            </div>
          </div>

          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchMode === 'author' ? 'Search author name (e.g. Brandon Sanderson)...' : 'Search book title or ISBN...'}
                autoFocus
                className="w-full bg-[#101e31] border border-[#1c2d46] text-slate-100 text-sm rounded-xl pl-9 pr-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="px-4 py-2.5 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-bold text-sm rounded-xl transition-colors flex items-center gap-1.5"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              Search
            </button>
          </form>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {items.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-10">
              {loading ? 'Searching Open Library...' : 'Search by book title, author, or ISBN to add to your library.'}
            </p>
          ) : searchMode === 'author' ? (
            items.map((a) => (
              <div key={a.olid} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-800/50 border border-white/5 hover:border-cyan-500/30 transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  <ThumbImage
                    src={a.image_url}
                    fallback={User}
                    wrapperClass="w-11 h-11 rounded-full bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center text-slate-500"
                    iconClass="w-5 h-5"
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
                  className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  {addingId === a.olid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Add Author
                </button>
              </div>
            ))
          ) : (
            items.map((b) => (
              <div key={b.olid} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-800/50 border border-white/5 hover:border-cyan-500/30 transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  <ThumbImage
                    src={b.cover_url}
                    fallbacks={b.fallback_covers}
                    fallback={BookOpen}
                    wrapperClass="w-10 h-14 rounded-lg bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center text-slate-500"
                    iconClass="w-5 h-5"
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
                  className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  {addingId === b.olid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Add
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
