import { useState, useEffect, useMemo, useCallback, forwardRef } from 'react';
import { motion } from 'framer-motion';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { VirtuosoGrid } from 'react-virtuoso';
import {
  BookOpen, Headphones, Search, Plus, LayoutGrid, Grid3x3, List, User, FileText,
  CheckCircle2, AlertCircle, ChevronRight, X, Filter, RotateCcw,
  CheckSquare, Square, Trash2, Eye, EyeOff, Bookmark, Download, ArrowUpDown
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { cachedBooks, setCachedBooks } from '../lib/libraryCache';
import { formatSize } from '../lib/format';
import { bookAuthorImageUrl, bookFileStreamUrl } from '../lib/posterUrl';
import { useGlobalPosterSize, getPosterCardScale } from '../lib/posterSize';
import useWebSocket from '../lib/useWebSocket';
import AddBookModal from '../components/books/AddBookModal';
import ManualSearchModal from '../components/ManualSearchModal';
import BookCard from '../components/books/BookCard';
import EmptyState from '../components/shared/EmptyState';
import { FilterSelect } from '../components/shared/FilterSelect';

export default function Books() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = searchParams.get('tab') || 'books';
  const [activeTab, setActiveTab] = useState(
    ['authors', 'books', 'files'].includes(initialTab) ? initialTab : 'books'
  );
  const [layoutMode, setLayoutMode] = useState(() => localStorage.getItem('atlas_books_layout') || 'grid');
  const [posterSize, setPosterSize] = useGlobalPosterSize();

  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [sortKey, setSortKey] = useState('added_desc');

  const [selectMode, setSelectMode] = useState(false);
  const [selectedBookIds, setSelectedBookIds] = useState(new Set());
  const [batchProcessing, setBatchProcessing] = useState(false);

  const [authors, setAuthors] = useState(() => cachedBooks?.authors || []);
  const [books, setBooks] = useState(() => cachedBooks?.books || []);
  const [files, setFiles] = useState(() => cachedBooks?.files || []);
  const [bookPaths, setBookPaths] = useState(() => cachedBooks?.bookPaths || []);
  const [loading, setLoading] = useState(() => !cachedBooks);

  const [addOpen, setAddOpen] = useState(false);
  const [manualSearchBook, setManualSearchBook] = useState(null);
  const { onEvent } = useWebSocket();

  const [scrollElement, setScrollElement] = useState(null);
  useEffect(() => {
    setScrollElement(document.querySelector('main'));
  }, []);

  const gridComponents = useMemo(() => ({
    List: forwardRef(({ style, children, ...props }, ref) => (
      <div
        ref={ref}
        {...props}
        style={style}
        className="dashboard-poster-grid gap-3 sm:gap-4 pb-6"
      >
        {children}
      </div>
    )),
    Item: ({ children, ...props }) => (
      <div {...props} className="min-w-0">
        {children}
      </div>
    ),
  }), []);

  const fetchData = useCallback(async (silent = false) => {
    if (!silent && !cachedBooks) setLoading(true);
    try {
      const [authorsRes, booksRes, filesRes, pathsRes] = await Promise.all([
        api.get('/library/books/authors'),
        api.get('/library/books'),
        api.get('/library/books/files'),
        api.get('/library/paths'),
      ]);
      const nextAuthors = authorsRes.data?.data || [];
      const nextBooks = booksRes.data?.data || [];
      const nextFiles = filesRes.data?.data || [];
      const nextPaths = (pathsRes.data?.data || []).filter((p) => p.type === 'books');

      setAuthors(nextAuthors);
      setBooks(nextBooks);
      setFiles(nextFiles);
      setBookPaths(nextPaths);
      setCachedBooks({ authors: nextAuthors, books: nextBooks, files: nextFiles, bookPaths: nextPaths });
    } catch {
      if (!silent) toast.error('Failed to load Books library');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(Boolean(cachedBooks));
  }, [fetchData]);

  useEffect(() => {
    return onEvent((data) => {
      if (['BOOK_ADDED', 'BOOK_DELETED', 'BOOK_AUTHOR_ADDED', 'BOOK_AUTHOR_DELETED', 'BOOK_IMPORTED'].includes(data?.type)) {
        fetchData(true);
      }
    });
  }, [onEvent, fetchData]);

  const setTab = (tab) => {
    setActiveTab(tab);
    setSearchParams({ tab }, { replace: true });
    setSelectMode(false);
    setSelectedBookIds(new Set());
  };

  const setLayout = (mode) => {
    setLayoutMode(mode);
    localStorage.setItem('atlas_books_layout', mode);
  };

  const toggleSelectBook = (id) => {
    setSelectedBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchAction = async (action) => {
    if (selectedBookIds.size === 0) return;
    setBatchProcessing(true);
    try {
      const bookIds = Array.from(selectedBookIds);
      const res = await api.post('/library/books/bulk', { action, bookIds });
      if (res.data?.status === 'success') {
        toast.success(res.data.message);
        setSelectedBookIds(new Set());
        setSelectMode(false);
        fetchData(true);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to ${action}`);
    } finally {
      setBatchProcessing(false);
    }
  };

  const handleAuthorMonitorToggle = async (author) => {
    try {
      const next = author.monitored ? 0 : 1;
      await api.put(`/library/books/authors/${author.id}`, { monitored: next });
      setAuthors((prev) => prev.map((a) => (a.id === author.id ? { ...a, monitored: next } : a)));
      toast.success(next ? 'Author monitored' : 'Author unmonitored');
    } catch {
      toast.error('Failed to update author');
    }
  };

  const filteredBooks = useMemo(() => {
    return books
      .filter((b) => {
        if (statusFilter === 'downloaded' && b.status !== 'downloaded') return false;
        if (statusFilter === 'missing' && b.status === 'downloaded') return false;
        if (statusFilter === 'monitored' && !b.monitored) return false;
        if (typeFilter === 'ebook' && !(b.has_ebook || b.book_type === 'ebook')) return false;
        if (typeFilter === 'audiobook' && !(b.has_audiobook || b.book_type === 'audiobook')) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortKey === 'title_asc') return (a.title || '').localeCompare(b.title || '');
        if (sortKey === 'author_asc') return (a.author_name || '').localeCompare(b.author_name || '');
        if (sortKey === 'year_desc') return (b.release_year || 0) - (a.release_year || 0);
        if (sortKey === 'year_asc') return (a.release_year || 0) - (b.release_year || 0);
        return new Date(b.added_at || 0) - new Date(a.added_at || 0);
      });
  }, [books, statusFilter, typeFilter, sortKey]);

  const filteredAuthors = useMemo(() => {
    return authors
      .filter((a) => {
        if (statusFilter === 'monitored' && !a.monitored) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortKey === 'name_asc') return (a.name || '').localeCompare(b.name || '');
        if (sortKey === 'name_desc') return (b.name || '').localeCompare(a.name || '');
        if (sortKey === 'books_desc') return (b.book_count || 0) - (a.book_count || 0);
        return new Date(b.added_at || 0) - new Date(a.added_at || 0);
      });
  }, [authors, statusFilter, sortKey]);

  const filteredFiles = useMemo(() => {
    return files.filter((f) => {
      if (typeFilter !== 'all' && f.media_kind !== typeFilter) return false;
      return true;
    });
  }, [files, typeFilter]);

  const activeFilterCount = (statusFilter !== 'all' ? 1 : 0) + (typeFilter !== 'all' ? 1 : 0);
  const activeCount = activeTab === 'authors' ? filteredAuthors.length : activeTab === 'books' ? filteredBooks.length : filteredFiles.length;
  const activeCountLabel = activeTab === 'authors'
    ? `${activeCount} ${activeCount === 1 ? 'author' : 'authors'}`
    : activeTab === 'books'
      ? `${activeCount} ${activeCount === 1 ? 'book' : 'books'}`
      : `${activeCount} ${activeCount === 1 ? 'file' : 'files'}`;

  const sliderPercent = Math.min(100, Math.max(0, ((posterSize - 90) / (240 - 90)) * 100));
  const cardScale = useMemo(() => getPosterCardScale(posterSize), [posterSize]);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2 sm:gap-3 !mb-0">
              <BookOpen className="w-6 h-6 sm:w-8 sm:h-8 text-cyan-400 shrink-0" />
              <span className="truncate">Books</span>
            </h1>
            <p className="text-xs sm:text-base text-slate-400 mt-0.5 sm:mt-1 hidden sm:block !mb-0">
              Your tracked eBooks, audiobooks, and authors.
            </p>
          </div>

          <button
            onClick={() => setAddOpen(true)}
            className="flex items-center gap-1.5 px-5 h-10 bg-gradient-to-b from-[#38a7f4] to-[#2291ea] hover:from-[#47b2fc] hover:to-[#2e9ef4] text-slate-950 rounded-2xl text-sm font-semibold transition-all shadow-sm active:scale-95 shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" /> <span>Add Book</span>
          </button>
        </div>
      </div>

      {!loading && bookPaths.length === 0 && (
        <div className="rounded-xl p-3.5 bg-amber-500/10 border border-amber-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-amber-500/15 text-amber-400 shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold text-amber-300">No Books Mount Configured</p>
              <p className="text-[11px] text-slate-400">
                Configure a Books root folder under Settings &rarr; Library Management so Atlas knows where to store eBooks and audiobooks.
              </p>
            </div>
          </div>
          <button
            onClick={() => navigate('/settings?tab=library')}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors shrink-0 shadow-sm"
          >
            Configure in Settings
          </button>
        </div>
      )}

      {selectMode && selectedBookIds.size > 0 && (
        <div className="fixed bottom-24 sm:bottom-6 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-30 bg-slate-900 border border-slate-800 px-3 sm:px-4 py-2 rounded-xl shadow-2xl shadow-black/60 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          <span className="text-xs font-bold text-cyan-400">{selectedBookIds.size} selected</span>
          <div className="h-4 w-px bg-slate-800" />
          <button onClick={() => handleBatchAction('monitor')} disabled={batchProcessing} className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 flex items-center gap-1">
            <Eye className="w-3.5 h-3.5 text-cyan-400" /> Monitor
          </button>
          <button onClick={() => handleBatchAction('unmonitor')} disabled={batchProcessing} className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 flex items-center gap-1">
            <EyeOff className="w-3.5 h-3.5 text-slate-400" /> Unmonitor
          </button>
          <button
            onClick={() => {
              if (window.confirm(`Remove ${selectedBookIds.size} books from library?`)) handleBatchAction('delete');
            }}
            disabled={batchProcessing}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-500/10 text-rose-400 border border-rose-500/20 flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete
          </button>
          <button onClick={() => setSelectedBookIds(new Set())} className="p-1 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 lg:gap-3">
          <div className="relative flex items-center self-start bg-[#101e31] p-1 rounded-xl border border-[#1c2d46] shadow-inner select-none shrink-0 max-w-full overflow-x-auto scrollbar-none">
            {[
              { key: 'books', label: 'Books', icon: BookOpen, count: books.length },
              { key: 'authors', label: 'Authors', icon: User, count: authors.length },
              { key: 'files', label: 'Files', icon: FileText, count: files.length },
            ].map(({ key, label, icon: Icon, count }) => {
              const isActive = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`relative h-8 px-2.5 sm:px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors duration-150 shrink-0 ${isActive ? 'text-slate-950 font-bold' : 'text-slate-200 hover:text-white'}`}
                >
                  {isActive && (
                    <motion.div
                      layoutId="books-tab-slider"
                      className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                      transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                    />
                  )}
                  <Icon className={`relative z-10 w-3.5 h-3.5 ${isActive ? 'text-slate-950' : 'text-slate-300'}`} />
                  <span className="relative z-10">{label}</span>
                  <span className={`relative z-10 text-[10px] font-mono ${isActive ? 'text-slate-900/80 font-bold' : 'text-slate-400'}`}>
                    ({count})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 sm:gap-3 flex-1 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">

            {activeTab !== 'files' && (
              <FilterSelect
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value)}
                label="Sort: Recently Added"
                icon={ArrowUpDown}
                mobileIconOnly
                title="Sort"
                hideAll
                className="shrink-0"
              >
                {activeTab === 'books' ? (
                  <>
                    <option value="added_desc">Recently Added</option>
                    <option value="title_asc">Title (A-Z)</option>
                    <option value="author_asc">Author (A-Z)</option>
                    <option value="year_desc">Year (Newest)</option>
                    <option value="year_asc">Year (Oldest)</option>
                  </>
                ) : (
                  <>
                    <option value="added_desc">Recently Added</option>
                    <option value="name_asc">Name (A-Z)</option>
                    <option value="name_desc">Name (Z-A)</option>
                    <option value="books_desc">Most Books</option>
                  </>
                )}
              </FilterSelect>
            )}

            <button
              onClick={() => setShowFilters(!showFilters)}
              className={`relative w-9 h-9 sm:w-auto sm:h-auto p-0 sm:px-3.5 sm:py-2 flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium rounded-xl border transition-colors shrink-0 ${showFilters || activeFilterCount > 0 ? 'bg-[#0d2b51] text-[#e7ecf6] border-[#1b4273]' : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-slate-600 hover:text-white'}`}
              title="Filters"
            >
              <Filter className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${showFilters || activeFilterCount > 0 ? 'text-cyan-400' : 'text-slate-400'}`} />
              <span className="hidden sm:inline">Filters</span>
              {activeFilterCount > 0 && (
                <span className="bg-cyan-500 text-slate-950 rounded-full px-1.5 text-[10px] font-bold">{activeFilterCount}</span>
              )}
            </button>

            {activeTab === 'books' && (
              <button
                onClick={() => {
                  if (selectMode) setSelectedBookIds(new Set());
                  setSelectMode(!selectMode);
                }}
                className={`w-9 h-9 sm:w-auto sm:h-auto p-0 sm:px-3.5 sm:py-2 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors shrink-0 ${selectMode ? 'bg-[#0d2b51] text-[#e7ecf6] border-[#1b4273]' : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-slate-600 hover:text-white'}`}
                title="Select"
              >
                {selectMode ? <CheckSquare className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-cyan-400" /> : <Square className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-400" />}
                <span className="hidden md:inline">Select</span>
              </button>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 sm:gap-4 shrink-0 ml-auto">
            <span className="text-xs text-slate-400 font-medium hidden sm:inline truncate">{activeCountLabel}</span>

            {activeTab !== 'files' && (
              <div className="relative flex items-center bg-[#101e31] p-1 rounded-xl border border-[#1c2d46] shadow-inner select-none shrink-0">
                <button
                  type="button"
                  onClick={() => setLayout('grid')}
                  className={`relative h-8 px-3.5 flex items-center justify-center rounded-lg ${layoutMode === 'grid' ? 'text-slate-950' : 'text-slate-100'}`}
                  title="Grid View"
                >
                  {layoutMode === 'grid' && (
                    <motion.div layoutId="books-view-slider" className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm" transition={{ type: 'spring', stiffness: 500, damping: 35 }} />
                  )}
                  <LayoutGrid className="relative z-10 w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setLayout('list')}
                  className={`relative h-8 px-3.5 flex items-center justify-center rounded-lg ${layoutMode === 'list' ? 'text-slate-950' : 'text-slate-100'}`}
                  title="List View"
                >
                  {layoutMode === 'list' && (
                    <motion.div layoutId="books-view-slider" className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm" transition={{ type: 'spring', stiffness: 500, damping: 35 }} />
                  )}
                  <List className="relative z-10 w-4 h-4" />
                </button>
              </div>
            )}

            {layoutMode === 'grid' && activeTab !== 'files' && (
              <div className="hidden sm:flex items-center gap-2 bg-[#101e31] px-2.5 py-1.5 rounded-xl border border-[#1c2d46] shadow-inner select-none shrink-0">
                <button type="button" onClick={() => setPosterSize(Math.max(90, posterSize - 15))} className="p-0.5 text-slate-400 hover:text-white" aria-label="Smaller cards">
                  <Grid3x3 className="w-3.5 h-3.5" />
                </button>
                <input
                  type="range"
                  min="90"
                  max="240"
                  step="5"
                  value={posterSize}
                  onChange={(e) => setPosterSize(Number(e.target.value))}
                  onDoubleClick={() => setPosterSize(180)}
                  style={{ background: `linear-gradient(to right, #38a7f4 0%, #38a7f4 ${sliderPercent}%, #101e31 ${sliderPercent}%, #101e31 100%)` }}
                  className="w-20 md:w-28 h-1.5 rounded-full appearance-none cursor-pointer border border-[#1c2d46] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#42a8f8]"
                />
                <button type="button" onClick={() => setPosterSize(Math.min(240, posterSize + 15))} className="p-0.5 text-slate-400 hover:text-white" aria-label="Larger cards">
                  <LayoutGrid className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
          </div>
        </div>

        {/* Mobile-only item count + poster size slider */}
        <div className="flex sm:hidden items-center justify-between gap-3 px-0.5 pt-0.5">
          <span className="text-xs text-slate-400 font-medium truncate">
            {activeCountLabel}
          </span>
          {layoutMode === 'grid' && activeTab !== 'files' && (
            <div className="flex items-center gap-2 shrink-0 bg-[#101e31] px-2.5 py-1 rounded-xl border border-[#1c2d46] shadow-inner select-none">
              <button type="button" onClick={() => setPosterSize(Math.max(90, posterSize - 15))} className="p-1 text-slate-400 hover:text-white transition-colors" aria-label="Smaller cards">
                <Grid3x3 className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min="90"
                max="240"
                step="5"
                value={posterSize}
                onChange={(e) => setPosterSize(Number(e.target.value))}
                onDoubleClick={() => setPosterSize(180)}
                style={{ background: `linear-gradient(to right, #38a7f4 0%, #38a7f4 ${sliderPercent}%, #101e31 ${sliderPercent}%, #101e31 100%)` }}
                className="w-24 xs:w-28 h-1.5 rounded-full appearance-none cursor-pointer border border-[#1c2d46] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#42a8f8] [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:cursor-pointer"
              />
              <button type="button" onClick={() => setPosterSize(Math.min(240, posterSize + 15))} className="p-1 text-slate-400 hover:text-white transition-colors" aria-label="Larger cards">
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {showFilters && (
          <div className="p-3 sm:p-4 rounded-xl bg-slate-900/60 border border-slate-800/80 mt-1 flex flex-wrap items-center gap-2">
            {activeTab !== 'files' && (
              <FilterSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} label="All Statuses">
                <option value="monitored">Monitored</option>
                <option value="downloaded">Downloaded</option>
                <option value="missing">Missing</option>
              </FilterSelect>
            )}
            {activeTab !== 'authors' && (
              <FilterSelect value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} label="All Formats">
                <option value="ebook">eBooks</option>
                <option value="audiobook">Audiobooks</option>
              </FilterSelect>
            )}
            {activeFilterCount > 0 && (
              <button
                onClick={() => { setStatusFilter('all'); setTypeFilter('all'); }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-rose-400 bg-slate-800/60 px-2.5 py-1.5 rounded-xl border border-white/5"
              >
                <RotateCcw className="w-3 h-3" /> Clear filters
              </button>
            )}
          </div>
        )}
      </div>

      <div className="relative min-h-[calc(100vh-200px)] pt-2 pb-24 sm:pb-6">
        {loading ? null : (
          <>
            {activeTab === 'books' && (
              filteredBooks.length === 0 ? (
                <EmptyState
                  icon="album"
                  title="No books found"
                  description={books.length === 0 ? 'Click "+ Add Book" above to track books or authors.' : 'Try adjusting your search or filters.'}
                />
              ) : layoutMode === 'grid' ? (
                <div className="relative z-20" style={{ '--poster-size': `${posterSize}px` }}>
                  <VirtuosoGrid
                    customScrollParent={scrollElement}
                    overscan={2000}
                    initialItemCount={Math.min(40, filteredBooks.length)}
                    data={filteredBooks}
                    components={gridComponents}
                    itemContent={(_index, book) => (
                      <BookCard
                        key={book.id}
                        book={book}
                        selectMode={selectMode}
                        isSelected={selectedBookIds.has(book.id)}
                        onToggleSelect={toggleSelectBook}
                        onManualSearch={setManualSearchBook}
                        cardScale={cardScale}
                      />
                    )}
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/5 text-slate-400 text-sm">
                        <th className="py-3 px-2 font-medium w-8">
                          <button
                            onClick={() => {
                              if (selectedBookIds.size === filteredBooks.length && filteredBooks.length > 0) {
                                setSelectedBookIds(new Set());
                              } else {
                                setSelectedBookIds(new Set(filteredBooks.map((b) => b.id)));
                                setSelectMode(true);
                              }
                            }}
                            className="p-2 -m-2 rounded hover:bg-slate-700 transition-colors"
                            title="Select All"
                            aria-label={selectedBookIds.size === filteredBooks.length && filteredBooks.length > 0 ? 'Deselect all' : 'Select all'}
                          >
                            {selectedBookIds.size === filteredBooks.length && filteredBooks.length > 0 ? (
                              <CheckSquare className="w-4 h-4 text-cyan-400" />
                            ) : selectedBookIds.size > 0 ? (
                              <div className="w-4 h-4 rounded border-2 border-cyan-400/50 bg-cyan-400/20" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-600 hover:text-slate-400 transition-colors" />
                            )}
                          </button>
                        </th>
                        <th className="py-3 px-3 sm:px-4 font-medium">Title</th>
                        <th className="hidden sm:table-cell py-3 px-4 font-medium">Author</th>
                        <th className="hidden md:table-cell py-3 px-4 font-medium">Year</th>
                        <th className="hidden md:table-cell py-3 px-4 font-medium">Type</th>
                        <th className="hidden lg:table-cell py-3 px-4 font-medium">Format</th>
                        <th className="hidden lg:table-cell py-3 px-4 font-medium">Size</th>
                        <th className="hidden sm:table-cell py-3 px-4 font-medium">Progress</th>
                        <th className="py-3 px-3 sm:px-4 font-medium">Status</th>
                        <th className="py-3 px-3 sm:px-4 font-medium w-20 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredBooks.map((book) => {
                        const isSelected = selectedBookIds.has(book.id);
                        const pct = Math.round(Number(book.progress_percent) || 0);
                        const statusColor = book.status === 'downloaded'
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          : book.status === 'downloading'
                            ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                            : 'bg-amber-500/20 text-amber-400 border border-amber-500/30';
                        const statusText = book.status === 'downloaded'
                          ? 'DOWNLOADED'
                          : book.status === 'downloading'
                            ? 'DOWNLOADING'
                            : 'MISSING';
                        return (
                          <tr
                            key={book.id}
                            onClick={() => selectMode ? toggleSelectBook(book.id) : navigate(`/books/${book.id}`)}
                            className={`hover:bg-slate-800/50 cursor-pointer transition-colors group ${isSelected ? 'bg-cyan-500/5 ring-1 ring-cyan-500/20' : ''}`}
                          >
                            <td className="py-2.5 px-2" onClick={(e) => e.stopPropagation()}>
                              <button
                                onClick={() => {
                                  if (!selectMode) setSelectMode(true);
                                  toggleSelectBook(book.id);
                                }}
                                className="p-0.5 rounded hover:bg-slate-700 transition-colors"
                                aria-label={isSelected ? `Deselect ${book.title}` : `Select ${book.title}`}
                              >
                                {isSelected ? (
                                  <CheckSquare className="w-4 h-4 text-cyan-400" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-600 group-hover:text-slate-400" />
                                )}
                              </button>
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-slate-200 font-medium group-hover:text-cyan-400 transition-colors">
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    try {
                                      const next = book.monitored ? 0 : 1;
                                      await api.put(`/library/books/${book.id}`, { monitored: next });
                                      setBooks((prev) => prev.map((b) => (b.id === book.id ? { ...b, monitored: next } : b)));
                                      toast.success(next ? 'Now monitored' : 'Now unmonitored');
                                    } catch {
                                      toast.error('Failed to toggle monitor status');
                                    }
                                  }}
                                  className="hover:bg-slate-800 transition-colors p-1 rounded-md group/btn shrink-0"
                                  title={book.monitored ? 'Monitored (click to unmonitor)' : 'Unmonitored (click to monitor)'}
                                >
                                  {book.monitored ? (
                                    <Bookmark className="w-4 h-4 text-emerald-500 fill-emerald-500 group-hover/btn:text-rose-400 group-hover/btn:fill-transparent" />
                                  ) : (
                                    <Bookmark className="w-4 h-4 text-rose-400 group-hover/btn:text-emerald-400" />
                                  )}
                                </button>
                                <div className="min-w-0">
                                  <div className="truncate max-w-[150px] sm:max-w-none">{book.title}</div>
                                  <div className="sm:hidden text-xs text-slate-400 truncate max-w-[150px]">{book.author_name}</div>
                                </div>
                              </div>
                            </td>
                            <td
                              className="hidden sm:table-cell py-2.5 px-4 text-sm text-slate-400 hover:text-cyan-300 transition-colors"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/books/authors/${book.author_id}`);
                              }}
                            >
                              {book.author_name}
                            </td>
                            <td className="hidden md:table-cell py-2.5 px-4 text-sm text-slate-300 tabular-nums">
                              {book.release_year || '—'}
                            </td>
                            <td className="hidden md:table-cell py-2.5 px-4">
                              <div className="flex items-center gap-1.5">
                                {(book.has_ebook || (!book.has_audiobook && (book.book_type || 'ebook') === 'ebook')) && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                                    <BookOpen className="w-3 h-3" />
                                    eBook
                                  </span>
                                )}
                                {(book.has_audiobook || (!book.has_ebook && book.book_type === 'audiobook')) && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
                                    <Headphones className="w-3 h-3" />
                                    Audio
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="hidden lg:table-cell py-2.5 px-4">
                              {(book.file_formats || book.file_format) ? (
                                <div className="flex items-center gap-1 flex-wrap">
                                  {String(book.file_formats || book.file_format)
                                    .split(/[,/+]+/)
                                    .map((f) => f.trim())
                                    .filter(Boolean)
                                    .map((fmt) => (
                                      <span key={fmt} className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
                                        {fmt}
                                      </span>
                                    ))}
                                </div>
                              ) : (
                                <span className="text-slate-600 text-xs">—</span>
                              )}
                            </td>
                            <td className="hidden lg:table-cell py-2.5 px-4 text-sm text-slate-300 tabular-nums">
                              {book.total_size > 0 ? formatSize(book.total_size) : '0 B'}
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-4">
                              {pct > 0 ? (
                                <div className="flex items-center gap-2 min-w-[72px]">
                                  <div className="w-12 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                                    <div className="h-full bg-cyan-400 rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
                                  </div>
                                  <span className="text-xs font-semibold text-cyan-400 tabular-nums">{pct}%</span>
                                </div>
                              ) : (
                                <span className="text-slate-600 text-xs">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 sm:px-4">
                              <span className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap ${statusColor}`}>
                                {statusText}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-right" onClick={(e) => e.stopPropagation()}>
                              <button
                                onClick={() => setManualSearchBook(book)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-slate-800 transition-colors"
                                title="Search releases"
                              >
                                <Search className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {activeTab === 'authors' && (
              filteredAuthors.length === 0 ? (
                <EmptyState icon="artist" title="No authors found" description='Click "+ Add Book" above to track authors from Open Library.' />
              ) : layoutMode === 'grid' ? (
                <div className="relative z-20" style={{ '--poster-size': `${posterSize}px` }}>
                  <VirtuosoGrid
                    customScrollParent={scrollElement}
                    overscan={2000}
                    initialItemCount={Math.min(40, filteredAuthors.length)}
                    data={filteredAuthors}
                    components={gridComponents}
                    itemContent={(_index, author) => {
                      const imgUrl = bookAuthorImageUrl(author);
                      const downloaded = author.downloaded_books || 0;
                      const total = author.book_count || 0;
                      const isComplete = total > 0 && downloaded >= total;
                      return (
                        <div
                          key={author.id}
                          onClick={() => navigate(`/books/authors/${author.id}`)}
                          className="group relative glass-panel interactive-glow-card rounded-xl overflow-hidden cursor-pointer flex flex-col hover:z-10 hover:shadow-[0_0_30px_-5px_rgba(6,182,212,0.25)] hover:border-cyan-500/40"
                        >
                          <div className="w-full aspect-square relative bg-slate-800 flex-shrink-0 overflow-hidden">
                            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 text-center p-2 pointer-events-none">
                              <User className="w-8 h-8 text-slate-600 mb-1" />
                              <span className="text-[11px] text-slate-400 font-medium line-clamp-1 px-1">{author.name}</span>
                            </div>
                            <div style={{ top: `${cardScale.cornerOffset}px`, left: `${cardScale.cornerOffset}px` }} className="absolute z-20">
                              <button
                                onClick={(e) => { e.stopPropagation(); handleAuthorMonitorToggle(author); }}
                                style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
                                className={`rounded-full bg-slate-900/80 backdrop-blur border flex items-center justify-center shadow-lg ${author.monitored ? 'border-emerald-500/30' : 'border-rose-500/30'}`}
                              >
                                <Bookmark style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className={author.monitored ? 'text-emerald-500 fill-emerald-500' : 'text-rose-400'} />
                              </button>
                            </div>
                            <div
                              style={{ top: `${cardScale.cornerOffset}px`, right: `${cardScale.cornerOffset}px`, width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
                              className={`absolute z-20 rounded-full bg-slate-900/80 backdrop-blur border flex items-center justify-center shadow-lg ${isComplete ? 'border-emerald-500/30' : 'border-amber-500/30'}`}
                            >
                              {isComplete ? (
                                <CheckCircle2 style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-emerald-400 fill-emerald-400/20" />
                              ) : (
                                <AlertCircle style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-amber-400" />
                              )}
                            </div>
                            {imgUrl && (
                              <img src={imgUrl} alt={author.name} loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} className="w-full h-full object-cover relative z-10 group-hover:scale-105 transition-transform duration-500" />
                            )}
                          </div>
                          <div className="px-2.5 py-2 sm:px-3 sm:py-2.5 w-full flex-1 flex flex-col justify-center bg-gradient-to-b from-slate-800/95 to-slate-900/95 border-t border-white/10">
                            <h3 className="font-semibold text-xs sm:text-sm text-slate-100 group-hover:text-cyan-400 truncate">{author.name}</h3>
                            <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
                              <span>Author</span>
                              <span className="tabular-nums font-semibold">{downloaded}/{total} books</span>
                            </div>
                          </div>
                        </div>
                      );
                    }}
                  />
                </div>
              ) : (
                <div className="bg-slate-900/50 border border-white/10 rounded-xl overflow-hidden shadow-xl">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/10 bg-slate-950/60 text-slate-400 text-xs uppercase tracking-wider">
                          <th className="py-3 px-4 font-medium">Author</th>
                          <th className="py-3 px-4 font-medium">Books</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">View</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 text-sm">
                        {filteredAuthors.map((author) => (
                          <tr key={author.id} onClick={() => navigate(`/books/authors/${author.id}`)} className="hover:bg-slate-800/50 cursor-pointer transition-colors group">
                            <td className="py-2.5 px-4 font-medium text-slate-200 group-hover:text-cyan-400">{author.name}</td>
                            <td className="py-2.5 px-4 text-slate-300 tabular-nums">{author.downloaded_books || 0}/{author.book_count || 0}</td>
                            <td className="py-2.5 px-4">
                              <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border ${author.monitored ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-slate-700/40 text-slate-400 border-slate-600/30'}`}>
                                {author.monitored ? 'Monitored' : 'Unmonitored'}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-400"><ChevronRight className="w-4 h-4 ml-auto" /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )
            )}

            {activeTab === 'files' && (
              filteredFiles.length === 0 ? (
                <EmptyState icon="tracks" title="No book files found" description="Files appear once eBooks or audiobooks are imported." />
              ) : (
                <div className="bg-slate-900/50 border border-white/10 rounded-xl overflow-hidden shadow-xl">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/10 bg-slate-950/60 text-slate-400 text-xs uppercase tracking-wider">
                          <th className="py-3 px-2.5 sm:px-4 font-medium">Book</th>
                          <th className="hidden sm:table-cell py-3 px-4 font-medium">Author</th>
                          <th className="hidden md:table-cell py-3 px-4 font-medium">Kind</th>
                          <th className="py-3 px-2.5 sm:px-4 font-medium">Format</th>
                          <th className="hidden sm:table-cell py-3 px-4 font-medium">Size</th>
                          <th className="py-3 px-2.5 sm:px-4 font-medium text-right">Download</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 text-sm">
                        {filteredFiles.map((f) => (
                          <tr key={f.id} className="hover:bg-slate-800/50 transition-colors">
                            <td className="py-2.5 px-2.5 sm:px-4 font-medium text-slate-200 cursor-pointer hover:text-cyan-400" onClick={() => navigate(`/books/${f.book_id}`)}>
                              <div className="truncate max-w-[160px] sm:max-w-none">{f.book_title}</div>
                              <div className="sm:hidden text-xs text-slate-400 truncate max-w-[160px]">{f.author_name}</div>
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-4 text-slate-400">{f.author_name}</td>
                            <td className="hidden md:table-cell py-2.5 px-4 capitalize text-slate-300">{f.media_kind}</td>
                            <td className="py-2.5 px-2.5 sm:px-4">
                              <span className="px-2 py-0.5 rounded text-xs font-medium bg-slate-800 text-slate-300 border border-slate-700 uppercase">{f.format || '—'}</span>
                            </td>
                            <td className="hidden sm:table-cell py-2.5 px-4 text-slate-400 tabular-nums">{formatSize(f.file_size)}</td>
                            <td className="py-2.5 px-2.5 sm:px-4 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <a
                                  href={bookFileStreamUrl(f.id, true)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 text-xs font-semibold"
                                >
                                  <Download className="w-3.5 h-3.5" /> File
                                </a>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const fileName = f.file_path?.split('/').pop() || f.book_title || 'this file';
                                    if (!window.confirm(`Delete "${fileName}" from disk and library?`)) return;
                                    try {
                                      await api.delete(`/library/books/files/${f.id}`);
                                      setFiles((prev) => prev.filter((item) => item.id !== f.id));
                                      toast.success('File deleted');
                                      fetchData(true);
                                    } catch {
                                      toast.error('Failed to delete file');
                                    }
                                  }}
                                  className="inline-flex items-center justify-center p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors"
                                  title="Delete file"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )
            )}
          </>
        )}
      </div>

      <AddBookModal open={addOpen} onClose={() => setAddOpen(false)} onAdded={() => fetchData()} />

      {manualSearchBook && (
        <ManualSearchModal
          mediaId={manualSearchBook.id}
          mediaType="book"
          title={`${manualSearchBook.author_name || ''} - ${manualSearchBook.title}`}
          onClose={() => setManualSearchBook(null)}
          onGrabbed={() => {
            setManualSearchBook(null);
            fetchData(true);
          }}
        />
      )}
    </div>
  );
}
