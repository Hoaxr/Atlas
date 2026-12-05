import { useState, useEffect, useMemo, useRef, forwardRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { VirtuosoGrid } from 'react-virtuoso';
import api from '../../lib/api';
import { Activity, Film, Tv, Search, CheckCircle2, AlertCircle, Bookmark, LayoutGrid, List, Star, Zap, Eye, EyeOff, X, RotateCcw, Filter as FilterIcon, CheckSquare, Square, Columns, Plus, ArrowUpDown, Tag, Layers, CircleDot, Grid3x3, Calendar, Monitor, FileVideo } from 'lucide-react';
import { customAlert, customConfirm } from '../../utils/alerts';
import { cachedMovies, cachedShows, setCachedMovies, setCachedShows, warmTopPosters } from '../../lib/libraryCache';
import { parseResolution, parseCodec } from '../../lib/format';
import { sortItems } from '../../lib/sortItems';
import { renderColumnCell } from '../../components/dashboard/TableCellRenderers';
import { useSettings } from '../../lib/useSettings';
import useWebSocket from '../../lib/useWebSocket';
import { useOutsideClick } from '../../lib/useOutsideClick';
import { posterUrl } from '../../lib/posterUrl';
import {
  usePosterBadgeLayout,
  getBadgePositionStyle,
  isBadgeEnabled,
} from '../../lib/posterBadgeLayout';
import { useGlobalPosterSize } from '../../lib/posterSize';

import { SortIcon, FilterSelect, MultiFilterSelect } from '../../components/shared/FilterSelect';
import BulkActions from '../../components/dashboard/BulkActions';
import ManualSearchModal from '../../components/ManualSearchModal';


export default function Dashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  const [movies, setMovies] = useState(cachedMovies || []);
  const [shows, setShows] = useState(cachedShows || []);
  const [posterBadgeLayout] = usePosterBadgeLayout();
  const [loading, setLoading] = useState(() => {
    const initialMode = location.pathname.includes('shows') ? 'shows' : 'movies';
    const cached = initialMode === 'shows' ? cachedShows : cachedMovies;
    return !(cached && cached.length > 0);
  });
  const [error, setError] = useState(null);
  const [isReordering, setIsReordering] = useState(false);
  const reorderTimerRef = useRef(null);
  const initialRender = useRef(true);

  const [scrollElement, setScrollElement] = useState(() => (typeof document !== 'undefined' ? document.querySelector('main') : null));
  useEffect(() => {
    if (!scrollElement) setScrollElement(document.querySelector('main'));
  }, [scrollElement]);

  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [searchMediaId, setSearchMediaId] = useState(null);
  const [searchMediaType, setSearchMediaType] = useState(null);
  const [searchMediaTitle, setSearchMediaTitle] = useState('');
  const [searchMediaSeasonCount, setSearchMediaSeasonCount] = useState(null);

  // Bulk selection
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const viewMode = location.pathname.includes('shows') ? 'shows' : 'movies';
  const scopeKey = (key) => `atlas_${viewMode}_${key}`;
  const activeViewModeRef = useRef(viewMode);
  useEffect(() => {
    activeViewModeRef.current = viewMode;
  }, [viewMode]);

  const DEFAULT_TABLE_COLUMNS = { year: true, rating: true, resolution: true, codec: true, audio: true, size: true, subtitles: true, status: true, seasons: true, episodes: true };
  const DEFAULT_COLUMN_ORDER = ['year', 'rating', 'resolution', 'codec', 'audio', 'size', 'subtitles', 'seasons', 'episodes', 'status'];

  const [tableColumns, setTableColumns] = useState(() => {
    try {
      const stored = localStorage.getItem(scopeKey('TableColumns'));
      if (stored) return { ...DEFAULT_TABLE_COLUMNS, ...JSON.parse(stored) };
    } catch { /* ignore */ }
    return { ...DEFAULT_TABLE_COLUMNS };
  });
  const [columnOrder, setColumnOrder] = useState(() => {
    try {
      const stored = localStorage.getItem(scopeKey('ColumnOrder'));
      if (stored) {
        const parsed = JSON.parse(stored);
        // Merge in any new columns that aren't in the saved order
        const merged = [...parsed];
        for (const col of DEFAULT_COLUMN_ORDER) {
          if (!merged.includes(col)) merged.push(col);
        }
        return merged;
      }
    } catch { /* ignore */ }
    return [...DEFAULT_COLUMN_ORDER];
  });
  const [dragColumn, setDragColumn] = useState(null);
  const [dragOverColumn, setDragOverColumn] = useState(null);
  const [columnsMenuOpen, setColumnsMenuOpen] = useState(false);
  const columnsMenuRef = useOutsideClick(() => setColumnsMenuOpen(false), columnsMenuOpen);

  useEffect(() => {
    localStorage.setItem(scopeKey('TableColumns'), JSON.stringify(tableColumns));
    localStorage.setItem(scopeKey('ColumnOrder'), JSON.stringify(columnOrder));
    // scopeKey is derived from viewMode, which is already a dependency
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableColumns, columnOrder, viewMode]);

  const [searchParams] = useSearchParams();

  const [statusFilter, setStatusFilter] = useState(() => localStorage.getItem(scopeKey('StatusFilter')) || 'all');
  const [watchedFilter, setWatchedFilter] = useState(() => localStorage.getItem(scopeKey('WatchedFilter')) || 'all');
  const [genreFilter, setGenreFilter] = useState(() => {
    try {
      const stored = localStorage.getItem(scopeKey('GenreFilter'));
      if (stored && stored !== 'all') return JSON.parse(stored);
    } catch {
      /* ignore parse error */
    }
    return [];
  });
  const [qualityFilter, setQualityFilter] = useState(() => localStorage.getItem(scopeKey('QualityFilter')) || 'all');
  const [resolutionFilter, setResolutionFilter] = useState(() => localStorage.getItem(scopeKey('ResolutionFilter')) || 'all');
  const [codecFilter, setCodecFilter] = useState(() => localStorage.getItem(scopeKey('CodecFilter')) || 'all');
  const [yearFilter, setYearFilter] = useState(() => localStorage.getItem(scopeKey('YearFilter')) || 'all');
  const [tmdbStatusFilter, setTmdbStatusFilter] = useState(() => localStorage.getItem(scopeKey('TmdbStatusFilter')) || 'all');
  const [ratingFilter, setRatingFilter] = useState('all');
  const [sort, setSort] = useState(() => localStorage.getItem(scopeKey('Sort')) || 'added_desc');
  const [viewStyle, setViewStyle] = useState(() => localStorage.getItem('dashboardViewStyle') || 'grid');
  const [posterSize, setPosterSize] = useGlobalPosterSize();

  const [searchQuery, setSearchQuery] = useState('');
  const [alphaFilter, setAlphaFilter] = useState(null);

  const REORDER_FLASH_MS = 150;

  useEffect(() => {
    return () => {
      if (reorderTimerRef.current) clearTimeout(reorderTimerRef.current);
    };
  }, []);

  const triggerReorderFlash = () => {
    setIsReordering(true);
    if (reorderTimerRef.current) clearTimeout(reorderTimerRef.current);
    reorderTimerRef.current = setTimeout(() => setIsReordering(false), REORDER_FLASH_MS);
  };

  const handleSortClick = (field) => {
    triggerReorderFlash();
    const defaultDesc = ['rating', 'size', 'year', 'season_count', 'missing_episodes'].includes(field);
    if (sort.startsWith(field)) {
      setSort(sort === `${field}_asc` ? `${field}_desc` : `${field}_asc`);
    } else {
      setSort(defaultDesc ? `${field}_desc` : `${field}_asc`);
    }
  };

  // Drag-and-drop column reordering
  const handleDragStart = (e, colKey) => {
    setDragColumn(colKey);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', colKey);
  };
  const handleDragOver = (e, colKey) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragColumn && dragColumn !== colKey) {
      setDragOverColumn(colKey);
    }
  };
  const handleDragLeave = () => setDragOverColumn(null);
  const handleDrop = (e, targetCol) => {
    e.preventDefault();
    setDragOverColumn(null);
    setDragColumn(null);
    if (!dragColumn || dragColumn === targetCol) return;
    const newOrder = [...columnOrder];
    const fromIdx = newOrder.indexOf(dragColumn);
    const toIdx = newOrder.indexOf(targetCol);
    newOrder.splice(fromIdx, 1);
    newOrder.splice(toIdx, 0, dragColumn);
    setColumnOrder(newOrder);
  };

  // Column definitions for dynamic table rendering
  const COLUMN_DEFS = {
    year: { label: 'Year', sortField: 'year', w: 'w-24' },
    rating: { label: 'Rating', sortField: 'rating', w: 'w-32' },
    resolution: { label: 'Resolution', sortField: 'resolution', w: 'w-24 whitespace-nowrap' },
    codec: { label: 'Codec', sortField: 'codec', w: 'w-20 whitespace-nowrap' },
    audio: { label: 'Audio', sortField: 'audio', w: 'w-24 whitespace-nowrap' },
    size: { label: 'Size', sortField: 'size', w: 'w-28' },
    seasons: { label: 'Seasons', sortField: 'season_count', w: 'w-24 whitespace-nowrap', showsOnly: true },
    episodes: { label: 'Episodes', sortField: 'missing_episodes', w: 'w-24 whitespace-nowrap', showsOnly: true },
    subtitles: { label: 'Subtitles', sortField: null, w: 'w-32', moviesOnly: true },
    status: { label: 'Status', sortField: 'status', w: 'w-32' },
  };

  const visibleOrderedColumns = columnOrder.filter(col => {
    if (!tableColumns[col]) return false;
    const def = COLUMN_DEFS[col];
    if (!def) return false;
    if (def.showsOnly && viewMode !== 'shows') return false;
    if (def.moviesOnly && viewMode !== 'movies') return false;
    return true;
  });

  const { profiles: qualityProfiles, providerLangs } = useSettings();

  const renderCell = (colKey, item) => renderColumnCell(colKey, item, providerLangs);

  // Apply URL params on mount (from Statistics page clicks)
  useEffect(() => {
    const yearParam = searchParams.get('year');
    const ratingParam = searchParams.get('rating');
    const genreParam = searchParams.get('genre');
    if (yearParam) {
      setYearFilter(yearParam);
      localStorage.setItem(scopeKey('YearFilter'), yearParam);
    }
    if (ratingParam) {
      setRatingFilter(ratingParam);
    }
    if (genreParam) {
      setGenreFilter([genreParam]);
      localStorage.setItem(scopeKey('GenreFilter'), JSON.stringify([genreParam]));
    }
    // Intentionally mount-only; scopeKey/searchParams are stable for this purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only on mount
  useEffect(() => {
    localStorage.setItem('dashboardViewStyle', viewStyle);
    localStorage.setItem(scopeKey('StatusFilter'), statusFilter);
    localStorage.setItem(scopeKey('WatchedFilter'), watchedFilter);
    localStorage.setItem(scopeKey('GenreFilter'), JSON.stringify(genreFilter));
    localStorage.setItem(scopeKey('QualityFilter'), qualityFilter);
    localStorage.setItem(scopeKey('ResolutionFilter'), resolutionFilter);
    localStorage.setItem(scopeKey('CodecFilter'), codecFilter);
    localStorage.setItem(scopeKey('YearFilter'), yearFilter);
    localStorage.setItem(scopeKey('Sort'), sort);
    // scopeKey is derived from viewMode; persistence should not re-run per render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewStyle, statusFilter, watchedFilter, genreFilter, qualityFilter, resolutionFilter, codecFilter, yearFilter, sort]);

  // Reset filters when switching between movies and shows
  const [page, setPage] = useState(1);
  const itemsPerPage = 50;

  useEffect(() => {
    setStatusFilter(() => localStorage.getItem(scopeKey('StatusFilter')) || 'all');
    setWatchedFilter(() => localStorage.getItem(scopeKey('WatchedFilter')) || 'all');
    try {
      const stored = localStorage.getItem(scopeKey('GenreFilter'));
      setGenreFilter(stored && stored !== 'all' ? JSON.parse(stored) : []);
    } catch { setGenreFilter([]); }
    setQualityFilter(localStorage.getItem(scopeKey('QualityFilter')) || 'all');
    setResolutionFilter(localStorage.getItem(scopeKey('ResolutionFilter')) || 'all');
    setCodecFilter(localStorage.getItem(scopeKey('CodecFilter')) || 'all');
    setYearFilter(localStorage.getItem(scopeKey('YearFilter')) || 'all');
    setSort(localStorage.getItem(scopeKey('Sort')) || 'added_desc');
    setTmdbStatusFilter('all');
    setRatingFilter('all');
    setPage(1);

    // Fetch data for the current view (avoid flashing loading spinner if already cached)
    const cachedList = viewMode === 'movies'
      ? (movies.length > 0 ? movies : cachedMovies)
      : (shows.length > 0 ? shows : cachedShows);
    const hasCached = Boolean(cachedList && cachedList.length > 0);
    if (hasCached) {
      if (viewMode === 'movies' && movies.length === 0) setMovies(cachedList);
      if (viewMode === 'shows' && shows.length === 0) setShows(cachedList);
    }
    setLoading(!hasCached);
    fetchViewData(viewMode, hasCached);
    // scopeKey is derived from viewMode, which is already a dependency
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode]);

  // Reset pagination when filters/sort change and flash the reorder indicator
  useEffect(() => {
    setPage(1);
    if (initialRender.current) {
      initialRender.current = false;
    } else if (!loading) {
      triggerReorderFlash();
    }
    // Only flash when user changes filters/sort while loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, statusFilter, watchedFilter, genreFilter, qualityFilter, resolutionFilter, codecFilter, yearFilter, tmdbStatusFilter, alphaFilter]);

  const initialViewModeRef = useRef(viewMode);
  if (initialViewModeRef.current === null) initialViewModeRef.current = viewMode;

  useEffect(() => {
    const otherMode = initialViewModeRef.current === 'movies' ? 'shows' : 'movies';
    // Defer other view fetch so initial page view loads with priority
    const timer = setTimeout(() => {
      fetchViewData(otherMode, true);
    }, 2500);
    return () => clearTimeout(timer);
  }, []);

  // Listen for scan completion or new media added to refresh library
  const { onEvent } = useWebSocket();
  useEffect(() => {
    return onEvent((data) => {
      if (
        data.type === 'MOVIE_ADDED' ||
        data.type === 'SHOW_ADDED' ||
        (data.message && data.message.toLowerCase().includes('scan complete'))
      ) {
        fetchViewData('movies', true);
        fetchViewData('shows', true);
      }
    });
  }, [onEvent]);

  const fetchViewData = async (mode, isBackground) => {
    try {
      const endpoint = mode === 'movies' ? '/library/movies' : '/library/shows';
      const res = await api.get(endpoint);
      if (res.data.status === 'success') {
        const data = res.data.data;
        if (mode === 'movies') {
          setCachedMovies(data);
          setMovies(prev => (isBackground && prev.length === data.length && JSON.stringify(prev) === JSON.stringify(data) ? prev : data));
        } else {
          setCachedShows(data);
          setShows(prev => (isBackground && prev.length === data.length && JSON.stringify(prev) === JSON.stringify(data) ? prev : data));
        }
        if (!isBackground && activeViewModeRef.current === mode) setError(null);

        if (!isBackground) {
          warmTopPosters(mode, data, 24);
        } else {
          setTimeout(() => warmTopPosters(mode, data, 24), 200);
        }
      }
    } catch (err) {
      console.error(`Failed to fetch ${mode}`, err);
      if (!isBackground && activeViewModeRef.current === mode) {
        setError('Failed to load library. Check your connection and try again.');
      }
    } finally {
      if (!isBackground && activeViewModeRef.current === mode) setLoading(false);
    }
  };

  const refreshLibrary = () => {
    fetchViewData(viewMode, true);
  };

  const handleToggleWatched = async (e, item) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      const newWatched = !item.watched;
      const endpoint = viewMode === 'movies'
        ? `/library/movies/${item.id}/watched`
        : `/library/shows/${item.id}/watched`;
      const res = await api.patch(endpoint, { watched: newWatched });
      if (res.data.status === 'success') {
        const updateList = list => list.map(m => (m.id === item.id ? { ...m, watched: newWatched } : m));
        if (viewMode === 'movies') setMovies(updateList);
        else setShows(updateList);
        refreshLibrary();
        customAlert(newWatched ? 'Marked as watched' : 'Marked as unwatched');
      }
    } catch {
      customAlert('Failed to update watch status', 'error');
    }
  };

  // --- Compute derived data for filters ---
  const sourceData = viewMode === 'movies' ? movies : shows;

  // Unique years from ALL items (stable regardless of filters)
  const allYears = useMemo(() =>
    [...new Set(sourceData.map(item => item.year).filter(Boolean))].sort((a, b) => b - a),
    [sourceData]);

  // Unique genres from ALL items (stored as comma-separated)
  const allGenres = useMemo(() => {
    const genreSet = new Set();
    sourceData.forEach(item => {
      if (item.genres) {
        if (!item._parsedGenres) item._parsedGenres = item.genres.split(',').map(g => g.trim()).filter(Boolean);
        item._parsedGenres.forEach(g => genreSet.add(g));
      }
    });
    return [...genreSet].sort();
  }, [sourceData]);

  // Unique quality profiles from ALL items
  const allQualities = useMemo(() => [...new Set(
    sourceData.map(item => item.quality_profile_name).filter(Boolean)
  )].sort(), [sourceData]);

  // Unique resolutions from ALL items
  const allResolutions = useMemo(() => [...new Set(
    sourceData.map(item => item.resolution || parseResolution(item.scene_name || item.sample_episode_path || item.file_path)).filter(r => r !== 'Unknown')
  )].sort((a, b) => {
    const order = { '2160p': 4, '1080p': 3, '720p': 2, 'SD': 1, 'Unknown': 0 };
    return (order[b] || 0) - (order[a] || 0);
  }), [sourceData]);

  // Unique codecs from ALL items
  const allCodecs = useMemo(() => [...new Set(
    sourceData.map(item => item.codec || parseCodec(item.scene_name || item.sample_episode_path || item.file_path)).filter(c => c !== 'Unknown')
  )].sort(), [sourceData]);

  // --- Apply filters (memoized) ---
  const displayItems = useMemo(() => {
    const sourceItems = viewMode === 'movies' ? movies : shows;
    let items = [...sourceItems];

    // Text search
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      items = items.filter(item =>
        (item.title || '').toLowerCase().includes(q) ||
        (item.year && item.year.toString().includes(q))
      );
    }

    // Status filter
    if (statusFilter === 'monitored') {
      items = items.filter(item => item.monitored);
    } else if (statusFilter === 'unmonitored') {
      items = items.filter(item => !item.monitored);
    } else if (statusFilter === 'downloaded') {
      items = items.filter(item => item.status === 'downloaded');
    } else if (statusFilter === 'downloading') {
      items = items.filter(item => item.status === 'downloading');
    } else if (statusFilter === 'missing') {
      items = items.filter(item => {
        if (item.missing_episodes !== undefined) {
          return item.missing_episodes > 0;
        }
        return (item.status === 'monitored' || item.status === 'missing') && !item.file_path;
      });
    }

    // TMDB status filter (shows only)
    if (tmdbStatusFilter !== 'all') {
      items = items.filter(item => item.tmdb_status === tmdbStatusFilter);
    }

    // Watched filter
    if (watchedFilter === 'watched') {
      items = items.filter(item => item.watched);
    } else if (watchedFilter === 'unwatched') {
      items = items.filter(item => !item.watched);
    }

    // Year filter
    if (yearFilter !== 'all') {
      items = items.filter(item => String(item.year) === String(yearFilter));
    }

    // Genre filter
    if (genreFilter.length > 0) {
      items = items.filter(item => {
        if (!item.genres) return false;
        if (!item._parsedGenres) item._parsedGenres = item.genres.split(',').map(g => g.trim());
        return genreFilter.some(g => item._parsedGenres.includes(g));
      });
    }

    // Quality profile filter
    if (qualityFilter !== 'all') {
      items = items.filter(item => item.quality_profile_name === qualityFilter);
    }

    // Resolution filter
    if (resolutionFilter !== 'all') {
      items = items.filter(item => (item.resolution || parseResolution(item.scene_name || item.sample_episode_path || item.file_path)) === resolutionFilter);
    }

    // Codec filter
    if (codecFilter !== 'all') {
      items = items.filter(item => (item.codec || parseCodec(item.scene_name || item.sample_episode_path || item.file_path)) === codecFilter);
    }

    // Rating filter (from statistics page)
    if (ratingFilter !== 'all') {
      if (ratingFilter.includes('–')) {
        // Range format: "6–8"
        const [minR, maxR] = ratingFilter.split('–').map(Number);
        items = items.filter(item => {
          const r = item.rating || 0;
          return r >= minR && r < maxR;
        });
      } else {
        // Individual score: "7"
        const score = Number(ratingFilter);
        items = items.filter(item => {
          const r = item.rating || 0;
          return Math.floor(r) === score;
        });
      }
    }

    // Alphabet filter
    if (alphaFilter) {
      items = items.filter(item => {
        const firstChar = (item.title || '').charAt(0).toUpperCase();
        if (/^[A-Z]$/.test(firstChar)) return firstChar === alphaFilter;
        return alphaFilter === '#';
      });
    }

    // Sort (delegated to shared utility)
    items = sortItems(items, sort);

    return items;
  }, [movies, shows, searchQuery, statusFilter, watchedFilter, yearFilter, genreFilter, qualityFilter, resolutionFilter, codecFilter, ratingFilter, tmdbStatusFilter, alphaFilter, sort, viewMode]);

  // --- Active filter chips ---
  const activeFilters = [];
  if (searchQuery.trim()) activeFilters.push({ key: 'search', label: `"${searchQuery}"` });
  if (yearFilter !== 'all') activeFilters.push({ key: 'year', label: `Year: ${yearFilter}` });
  if (statusFilter !== 'all') {
    const statusLabels = { monitored: 'Monitored', unmonitored: 'Unmonitored', downloaded: 'Downloaded', downloading: 'Downloading', missing: 'Missing' };
    activeFilters.push({ key: 'status', label: statusLabels[statusFilter] || statusFilter });
  }
  if (watchedFilter !== 'all') {
    activeFilters.push({ key: 'watched', label: watchedFilter === 'watched' ? 'Watched' : 'Unwatched' });
  }
  if (genreFilter.length > 0) activeFilters.push({ key: 'genre', label: `Genres: ${genreFilter.join(', ')}` });
  if (qualityFilter !== 'all') activeFilters.push({ key: 'quality', label: qualityFilter });
  if (resolutionFilter !== 'all') activeFilters.push({ key: 'resolution', label: resolutionFilter });
  if (codecFilter !== 'all') activeFilters.push({ key: 'codec', label: codecFilter });
  if (ratingFilter !== 'all') activeFilters.push({ key: 'rating', label: `Rating: ${ratingFilter}` });
  if (tmdbStatusFilter !== 'all') activeFilters.push({ key: 'tmdbStatus', label: `Show: ${tmdbStatusFilter}` });
  if (alphaFilter) activeFilters.push({ key: 'alpha', label: alphaFilter });

  const clearFilter = (key) => {
    if (key === 'search') setSearchQuery('');
    if (key === 'year') setYearFilter('all');
    if (key === 'status') setStatusFilter('all');
    if (key === 'watched') setWatchedFilter('all');
    if (key === 'genre') setGenreFilter([]);
    if (key === 'quality') setQualityFilter('all');
    if (key === 'resolution') setResolutionFilter('all');
    if (key === 'codec') setCodecFilter('all');
    if (key === 'rating') setRatingFilter('all');
    if (key === 'tmdbStatus') setTmdbStatusFilter('all');
    if (key === 'alpha') setAlphaFilter(null);
  };

  const clearAllFilters = () => {
    setSearchQuery('');
    setYearFilter('all');
    setStatusFilter('all');
    setWatchedFilter('all');
    setGenreFilter([]);
    setQualityFilter('all');
    setResolutionFilter('all');
    setCodecFilter('all');
    setRatingFilter('all');
    setTmdbStatusFilter('all');
    setAlphaFilter(null);
  };

  const activeFilterCount = activeFilters.length;

  // Bulk action handlers
  const toggleSelect = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === displayItems.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(displayItems.map(i => i.id)));
    }
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleBulkAction = async (action, value) => {
    const type = viewMode === 'shows' ? 'shows' : 'movies';
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    setBulkLoading(true);
    try {
      if (action === 'status') {
        await api.post('/library/bulk/status', { ids, status: value, type });
        customAlert(`Updated ${ids.length} item(s)`);
      } else if (action === 'quality') {
        await api.post('/library/bulk/quality', { ids, profileId: value, type });
        customAlert(`Updated ${ids.length} item(s)`);
      } else if (action === 'delete') {
        const confirmed = await customConfirm(`Delete ${ids.length} selected item(s)? This cannot be undone.`);
        if (!confirmed) return;
        await api.post('/library/bulk/delete', { ids, type, deleteFiles: value?.deleteFiles });
        customAlert(`Deleted ${ids.length} item(s)`);
      }
      setSelectedIds(new Set());
      refreshLibrary();
    } catch (err) {
      console.error('Bulk action failed', err);
      customAlert('Failed to perform bulk action', 'error');
    } finally {
      setBulkLoading(false);
    }
  };

  // Reset selection when switching views
  useEffect(() => {
    setSelectedIds(new Set());
  }, [viewMode]);

  const paginatedItems = displayItems.slice(0, page * itemsPerPage);

  const loadMoreRef = useRef(null);
  useEffect(() => {
    if (!loadMoreRef.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && paginatedItems.length < displayItems.length) {
        setPage(p => p + 1);
      }
    }, { rootMargin: '400px' });

    observer.observe(loadMoreRef.current);
    return () => observer.disconnect();
  }, [paginatedItems.length, displayItems.length]);

  // Proactive background prefetch for upcoming posters
  useEffect(() => {
    if (!displayItems || displayItems.length === 0) return;

    let cancelled = false;
    // Prefetch next ~100 items into the browser cache
    const urls = displayItems
      .slice(0, 100)
      .map(item => posterUrl(viewMode, item.tmdb_id, item.poster_path))
      .filter(Boolean);

    const scheduleChunk = (startIdx) => {
      if (cancelled || startIdx >= urls.length) return;
      const chunk = urls.slice(startIdx, startIdx + 3);
      chunk.forEach(url => {
        if (typeof window !== 'undefined') {
          const img = new window.Image();
          img.src = url;
        }
      });
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        window.requestIdleCallback(() => scheduleChunk(startIdx + 3), { timeout: 1500 });
      } else {
        setTimeout(() => scheduleChunk(startIdx + 3), 300);
      }
    };

    const timer = setTimeout(() => scheduleChunk(0), 1000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [displayItems, viewMode]);

  const gridComponents = useMemo(() => ({
    List: forwardRef(({ style, children, ...props }, ref) => (
      <div
        ref={ref}
        {...props}
        style={{
          ...style,
          '--poster-size': `${posterSize}px`,
        }}
        className="dashboard-poster-grid gap-2 sm:gap-4 relative"
      >
        {children}
      </div>
    )),
    Item: ({ children, ...props }) => (
      <div {...props} className="w-full h-full flex flex-col min-w-0">
        {children}
      </div>
    ),
  }), [posterSize]);

  const sliderPercent = Math.min(100, Math.max(0, ((posterSize - 90) / (240 - 90)) * 100));

  const cardScale = useMemo(() => {
    const t = Math.min(1, Math.max(0, (posterSize - 90) / (240 - 90)));
    return {
      badgeSize: Math.round((22 + t * 14) / 2) * 2,        // 22px at 90 -> 36px at 240 (always even)
      badgeIconSize: Math.round((12 + t * 8) / 2) * 2,     // 12px at 90 -> 20px at 240 (always even)
      badgeGap: Math.round(4 + t * 4),           // 4px at 90 -> 8px at 240
      cornerOffset: Math.round(4 + t * 6),       // 4px at 90 -> 10px at 240
      dockBtnSize: Math.round(24 + t * 20),      // 24px at 90 -> 44px at 240
      dockIconSize: Math.round(12 + t * 8),      // 12px at 90 -> 20px at 240
      dockGap: Math.round(4 + t * 4),            // 4px at 90 -> 8px at 240
      dockPadding: Math.round(3 + t * 3),        // 3px at 90 -> 6px at 240
      seasonHeight: Math.round(20 + t * 8),      // 20px at 90 -> 28px at 240
      seasonIconSize: Math.round(11 + t * 5),    // 11px at 90 -> 16px at 240
      seasonFontSize: Math.round(10 + t * 3),    // 10px at 90 -> 13px at 240
      seasonPaddingX: Math.round(5 + t * 4),     // 5px at 90 -> 9px at 240
      backdropIconSize: Math.round(32 + t * 16), // 32px at 90 -> 48px at 240
      isCompact: posterSize <= 140,
    };
  }, [posterSize]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2 sm:gap-3 !mb-0">
            {viewMode === 'movies' ? (
              <Film className="w-6 h-6 sm:w-8 sm:h-8 text-cyan-400 shrink-0" />
            ) : (
              <Tv className="w-6 h-6 sm:w-8 sm:h-8 text-cyan-400 shrink-0" />
            )}
            <span className="truncate">{viewMode === 'movies' ? 'Movies' : 'TV Shows'}</span>
          </h1>
          <p className="text-xs sm:text-base text-slate-400 mt-0.5 sm:mt-1 hidden sm:block !mb-0">
            Your tracked and imported media collection.
          </p>
        </div>

        <button
          onClick={() => navigate(viewMode === 'movies' ? '/discover?mode=movies' : '/discover?mode=shows')}
          className="flex items-center gap-1.5 px-5 h-10 bg-gradient-to-b from-[#38a7f4] to-[#2291ea] hover:from-[#47b2fc] hover:to-[#2e9ef4] text-slate-950 rounded-2xl text-sm font-semibold transition-all shadow-sm active:scale-95 shrink-0"
          title={viewMode === 'movies' ? 'Add Movie' : 'Add Show'}
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>{viewMode === 'movies' ? 'Add Movie' : 'Add Show'}</span>
        </button>
      </div>

      {/* Main Controls & Filters Row */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 sm:gap-3">
          {/* Filters: Icon buttons on mobile, full text pills on desktop */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <FilterSelect
              value={sort}
              onChange={e => setSort(e.target.value)}
              label="Recently Added"
              hideAll
              defaultValue="added_desc"
              icon={ArrowUpDown}
              mobileIconOnly
              title="Sort"
              className="shrink-0"
            >
              <option value="added_desc">Recently Added</option>
              <option value="rating_desc">Highest Rating</option>
              <option value="rating_asc">Lowest Rating</option>
              <option value="size_desc">Largest Size</option>
              <option value="size_asc">Smallest Size</option>
              <option value="title_asc">Title (A-Z)</option>
              <option value="title_desc">Title (Z-A)</option>
            </FilterSelect>

            {allGenres.length > 0 && (
              <MultiFilterSelect
                values={genreFilter}
                onChange={setGenreFilter}
                label="All Genres"
                icon={Tag}
                mobileIconOnly
                title="Genres"
                className="shrink-0"
              >
                {allGenres.map(g => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </MultiFilterSelect>
            )}

            {allQualities.length > 0 && (
              <FilterSelect
                value={qualityFilter}
                onChange={e => setQualityFilter(e.target.value)}
                label="All Quality"
                icon={Layers}
                mobileIconOnly
                title="Quality"
                className="shrink-0"
              >
                {allQualities.map(q => (
                  <option key={q} value={q}>{q}</option>
                ))}
              </FilterSelect>
            )}

            <FilterSelect
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              label="All Status"
              icon={CircleDot}
              mobileIconOnly
              title="Status"
              className="shrink-0"
            >
              <option value="monitored">Monitored</option>
              <option value="unmonitored">Unmonitored</option>
              <option value="downloaded">Downloaded</option>
              <option value="downloading">Downloading</option>
              <option value="missing">Missing</option>
            </FilterSelect>

            <button
              type="button"
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              title="Filters"
              aria-label="Filters"
              className={`relative w-9 h-9 sm:w-auto sm:h-auto p-0 sm:px-3.5 sm:py-2 flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium rounded-xl border transition-all shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/40 ${showAdvancedFilters || activeFilterCount > 0
                ? 'bg-cyan-500/10 text-cyan-200 border-cyan-500/40 shadow-sm shadow-cyan-500/10'
                : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-cyan-500/30 hover:bg-[#13233a] hover:text-white'
                }`}
            >
              <FilterIcon className={`w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 ${showAdvancedFilters || activeFilterCount > 0 ? 'text-cyan-400' : 'text-slate-400'}`} />
              <span className="hidden sm:inline">Filters</span>
              {activeFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 sm:static sm:top-auto sm:right-auto bg-cyan-500 text-slate-950 rounded-full min-w-[16px] h-4 sm:min-w-0 sm:h-auto sm:px-1.5 sm:py-0.2 text-[10px] font-bold flex items-center justify-center sm:ml-0.5 shadow-sm">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          {/* Right side: View controls + desktop count */}
          <div className="flex items-center justify-end gap-3 sm:gap-5 shrink-0 ml-auto">
            {/* Desktop-only item count */}
            <span className="text-xs text-slate-400 font-medium hidden sm:inline truncate">
              {displayItems.length} {displayItems.length === 1 ? (viewMode === 'movies' ? 'movie' : 'show') : (viewMode === 'movies' ? 'movies' : 'shows')}
            </span>

            <div className="flex items-center gap-4 sm:gap-5 shrink-0 ml-auto sm:ml-0">
              {/* Grid / List toggle + column picker */}
              <div className="relative flex items-center bg-[#101e31] p-1 rounded-xl border border-[#1c2d46] shadow-inner select-none shrink-0">
                <button
                  type="button"
                  onClick={() => setViewStyle('grid')}
                  className={`relative h-8 px-3.5 flex items-center justify-center rounded-lg text-xs font-semibold transition-colors duration-150 ${viewStyle === 'grid' ? 'text-slate-950 font-bold' : 'text-slate-100 hover:text-white'
                    }`}
                  title="Grid View"
                >
                  {viewStyle === 'grid' && (
                    <motion.div
                      layoutId="dashboard-view-slider"
                      className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                      transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                    />
                  )}
                  <LayoutGrid className={`relative z-10 w-4 h-4 transition-colors duration-150 ${viewStyle === 'grid' ? 'text-slate-950' : 'text-slate-100'}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewStyle('list')}
                  className={`relative h-8 px-3.5 flex items-center justify-center rounded-lg text-xs font-semibold transition-colors duration-150 ${viewStyle === 'list' ? 'text-slate-950 font-bold' : 'text-slate-100 hover:text-white'
                    }`}
                  title="List View"
                >
                  {viewStyle === 'list' && (
                    <motion.div
                      layoutId="dashboard-view-slider"
                      className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                      transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                    />
                  )}
                  <List className={`relative z-10 w-4 h-4 transition-colors duration-150 ${viewStyle === 'list' ? 'text-slate-950' : 'text-slate-100'}`} />
                </button>

                {viewStyle === 'list' && (
                  <div ref={columnsMenuRef} className="relative ml-0.5 flex items-center pr-0.5">
                    <div className="w-px h-4 bg-[#1c2d46] mx-1" />
                    <button
                      type="button"
                      onClick={() => setColumnsMenuOpen(!columnsMenuOpen)}
                      className={`p-1.5 rounded-lg transition-colors ${columnsMenuOpen ? 'bg-[#16273f] text-cyan-400 shadow-sm' : 'text-slate-300 hover:text-white hover:bg-[#16273f]/60'
                        }`}
                      title="Table Columns"
                      aria-label="Table Columns"
                      aria-expanded={columnsMenuOpen}
                    >
                      <Columns className="w-4 h-4" />
                    </button>
                    <AnimatePresence>
                      {columnsMenuOpen && (() => {
                        const availableCols = columnOrder.filter(col => {
                          const def = COLUMN_DEFS[col];
                          if (!def) return false;
                          if (col === 'seasons' && viewMode !== 'shows') return false;
                          if (col === 'episodes' && viewMode !== 'shows') return false;
                          if (col === 'subtitles' && viewMode !== 'movies') return false;
                          return true;
                        });
                        const enabledCount = availableCols.filter(col => !!tableColumns[col]).length;
                        const isCustomized = enabledCount < availableCols.length || columnOrder.some((c, i) => DEFAULT_COLUMN_ORDER[i] !== c);
                        return (
                          <motion.div
                            initial={{ opacity: 0, y: -4, scale: 0.97 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -4, scale: 0.97 }}
                            transition={{ duration: 0.14 }}
                            className="absolute right-0 top-full mt-2 w-56 bg-[#0d1829]/95 backdrop-blur-md border border-[#1c2d46] rounded-xl shadow-2xl shadow-black/60 z-[60] overflow-hidden"
                          >
                            <div className="px-3 py-2.5 border-b border-[#1c2d46] bg-[#101e31]/80 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <Columns className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                                <span className="text-xs font-semibold text-slate-100 tracking-wide">Columns</span>
                                <span className="text-[11px] font-medium text-slate-400 tabular-nums">
                                  {enabledCount}/{availableCols.length}
                                </span>
                              </div>
                              {isCustomized && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTableColumns({ ...DEFAULT_TABLE_COLUMNS });
                                    setColumnOrder([...DEFAULT_COLUMN_ORDER]);
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-400 hover:text-cyan-300 transition-colors shrink-0"
                                  title="Reset columns to default"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Reset</span>
                                </button>
                              )}
                            </div>
                            <div className="p-1.5 flex flex-col gap-0.5 max-h-[70vh] overflow-y-auto">
                              {availableCols.map(col => {
                                const def = COLUMN_DEFS[col];
                                const isSelected = !!tableColumns[col];
                                return (
                                  <button
                                    key={col}
                                    type="button"
                                    role="switch"
                                    aria-checked={isSelected}
                                    onClick={() => setTableColumns(prev => ({ ...prev, [col]: !prev[col] }))}
                                    className={`w-full px-2.5 py-1.5 rounded-lg text-sm flex items-center justify-between gap-3 transition-colors ${isSelected
                                      ? 'text-slate-100 hover:bg-[#162740]'
                                      : 'text-slate-400 hover:bg-[#162740]/60 hover:text-slate-200'
                                      }`}
                                  >
                                    <span className="truncate font-medium">{def.label}</span>
                                    <span
                                      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors duration-150 ${isSelected
                                        ? 'bg-gradient-to-r from-[#38a7f4] to-[#2291ea] shadow-sm shadow-cyan-500/20'
                                        : 'bg-[#162740] border border-[#243856]'
                                        }`}
                                    >
                                      <span
                                        className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition-transform duration-150 ${isSelected ? 'translate-x-3.5' : 'translate-x-0.5'
                                          }`}
                                      />
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </motion.div>
                        );
                      })()}
                    </AnimatePresence>
                  </div>
                )}
              </div>

              {/* Poster Size Slider Control (Grid View only, hidden on mobile) */}
              {viewStyle === 'grid' && (
                <div className="hidden sm:flex items-center gap-2.5 shrink-0 bg-[#101e31] px-3 py-1.5 rounded-xl border border-[#1c2d46] shadow-inner select-none">
                  <button
                    type="button"
                    onClick={() => setPosterSize(prev => Math.max(90, prev - 15))}
                    className="text-slate-400 hover:text-white transition-colors"
                    title="Smaller posters"
                    aria-label="Smaller posters"
                  >
                    <Grid3x3 className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="range"
                    min="90"
                    max="240"
                    step="5"
                    value={posterSize}
                    onChange={e => setPosterSize(Number(e.target.value))}
                    onDoubleClick={() => setPosterSize(180)}
                    title={`Poster size: ${posterSize}px (double-click to reset)`}
                    aria-label="Poster size"
                    style={{
                      background: `linear-gradient(to right, #38a7f4 0%, #38a7f4 ${sliderPercent}%, #101e31 ${sliderPercent}%, #101e31 100%)`
                    }}
                    className="w-20 sm:w-28 md:w-32 h-1.5 rounded-full appearance-none cursor-pointer border border-[#1c2d46] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#42a8f8] [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#42a8f8] [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => setPosterSize(prev => Math.min(240, prev + 15))}
                    className="text-slate-400 hover:text-white transition-colors"
                    title="Larger posters"
                    aria-label="Larger posters"
                  >
                    <LayoutGrid className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobile secondary bar: item count & poster resize slider */}
        <div className="flex sm:hidden items-center justify-between gap-3 px-0.5 pt-0.5">
          <span className="text-xs text-slate-400 font-medium truncate">
            {displayItems.length} {displayItems.length === 1 ? (viewMode === 'movies' ? 'movie' : 'show') : (viewMode === 'movies' ? 'movies' : 'shows')}
          </span>

          {viewStyle === 'grid' && (
            <div className="flex items-center gap-2 shrink-0 bg-[#101e31] px-2.5 py-1 rounded-xl border border-[#1c2d46] shadow-inner select-none">
              <button
                type="button"
                onClick={() => setPosterSize(prev => Math.max(90, prev - 15))}
                className="p-1 text-slate-400 hover:text-white transition-colors"
                title="Smaller posters"
                aria-label="Smaller posters"
              >
                <Grid3x3 className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min="90"
                max="240"
                step="5"
                value={posterSize}
                onChange={e => setPosterSize(Number(e.target.value))}
                onDoubleClick={() => setPosterSize(180)}
                title={`Poster size: ${posterSize}px`}
                aria-label="Poster size"
                style={{
                  background: `linear-gradient(to right, #38a7f4 0%, #38a7f4 ${sliderPercent}%, #101e31 ${sliderPercent}%, #101e31 100%)`
                }}
                className="w-24 xs:w-28 h-1.5 rounded-full appearance-none cursor-pointer border border-[#1c2d46] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#42a8f8] [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#42a8f8] [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:cursor-pointer"
              />
              <button
                type="button"
                onClick={() => setPosterSize(prev => Math.min(240, prev + 15))}
                className="p-1 text-slate-400 hover:text-white transition-colors"
                title="Larger posters"
                aria-label="Larger posters"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <AnimatePresence>
          {showAdvancedFilters && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
              className="p-3 sm:p-3.5 rounded-xl bg-[#0d1829]/90 border border-[#1c2d46] shadow-lg shadow-black/30 mt-1"
            >
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-center gap-2">
                <FilterSelect
                  value={yearFilter}
                  onChange={e => setYearFilter(e.target.value)}
                  label="All Years"
                  icon={Calendar}
                >
                  {allYears.map(year => (
                    <option key={year} value={year}>{year}</option>
                  ))}
                </FilterSelect>

                {viewMode === 'shows' && (
                  <FilterSelect
                    value={tmdbStatusFilter}
                    onChange={e => setTmdbStatusFilter(e.target.value)}
                    label="Show: All"
                    icon={Tv}
                  >
                    <option value="Returning Series">Returning Series</option>
                    <option value="Ended">Ended</option>
                    <option value="Canceled">Canceled</option>
                    <option value="In Production">In Production</option>
                  </FilterSelect>
                )}

                <FilterSelect
                  value={watchedFilter}
                  onChange={e => setWatchedFilter(e.target.value)}
                  label="Watched: All"
                  icon={Eye}
                >
                  <option value="watched">Watched</option>
                  <option value="unwatched">Unwatched</option>
                </FilterSelect>

                {allResolutions.length > 0 && (
                  <FilterSelect
                    value={resolutionFilter}
                    onChange={e => setResolutionFilter(e.target.value)}
                    label="All Resolutions"
                    icon={Monitor}
                  >
                    {allResolutions.map(r => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </FilterSelect>
                )}

                {allCodecs.length > 0 && (
                  <FilterSelect
                    value={codecFilter}
                    onChange={e => setCodecFilter(e.target.value)}
                    label="All Codecs"
                    icon={FileVideo}
                  >
                    {allCodecs.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </FilterSelect>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Active Filter Chips */}
        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {activeFilters.map(f => (
              <span
                key={f.key}
                className="inline-flex items-center gap-1 text-xs font-medium bg-cyan-500/10 text-cyan-300 border border-cyan-500/20 px-2 py-0.5 rounded-full"
              >
                {f.label}
                <button onClick={() => clearFilter(f.key)} className="hover:text-white transition-colors">
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            {activeFilterCount > 1 && (
              <button
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-rose-400 bg-slate-800/60 hover:bg-rose-500/10 px-2 py-0.5 rounded-full border border-white/5 hover:border-rose-500/20 transition-all ml-1"
              >
                <RotateCcw className="w-3 h-3" /> Clear all
              </button>
            )}
            <span className="text-xs text-slate-500 ml-auto">
              {displayItems.length} item{displayItems.length !== 1 ? 's' : ''}
            </span>
          </div>
        )}
      </div>

      <div className="relative min-h-[calc(100vh-200px)] pt-2">

        <BulkActions
          selectedIds={selectedIds}
          bulkLoading={bulkLoading}
          qualityProfiles={qualityProfiles}
          onClear={clearSelection}
          onAction={handleBulkAction}
        />

        {displayItems.length > 0 ? (
          <div
            className="relative z-20"
            style={{
              opacity: isReordering ? 0.5 : 1,
              transition: 'opacity 0.2s ease',
              '--poster-size': `${posterSize}px`,
            }}
          >

            {viewStyle === 'grid' ? (
              scrollElement ? (
                <VirtuosoGrid
                  customScrollParent={scrollElement}
                  overscan={4000}
                  initialItemCount={Math.min(40, displayItems.length)}
                  data={displayItems}
                  components={gridComponents}
                  itemContent={(index, item) => {
                    if (!item) return <div key={`empty-${index}`} />;
                    const isCompact = cardScale.isCompact;
                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`View details for ${item.title}`}
                        onClick={() => {
                          if (viewMode === 'shows') navigate(`/shows/${item.id}`);
                          else navigate(`/movies/${item.id}`);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (viewMode === 'shows') navigate(`/shows/${item.id}`);
                            else navigate(`/movies/${item.id}`);
                          }
                        }}
                        className={`w-full h-full min-w-0 cursor-pointer glass-panel interactive-glow-card rounded-xl overflow-hidden group transition-[transform,box-shadow,border-color] duration-300 relative flex flex-col focus:outline-none focus:ring-2 focus:ring-cyan-500/50 hover:shadow-[0_0_30px_-5px_rgba(6,182,212,0.25)] hover:border-cyan-500/40`}
                      >
                        <div className="w-full aspect-[2/3] relative bg-slate-800 flex-shrink-0 overflow-hidden">
                          {isBadgeEnabled(posterBadgeLayout, 'monitored') && (
                            <div
                              style={getBadgePositionStyle(posterBadgeLayout, 'monitored')}
                              className="absolute z-20"
                            >
                              <button
                                onClick={async (e) => {
                                  e.stopPropagation(); e.preventDefault();
                                  try {
                                    const endpoint = viewMode === 'movies' ? `/library/movies/${item.id}/toggle-monitor` : `/library/shows/${item.id}/toggle-monitor`;
                                    const res = await api.post(endpoint);
                                    if (res.data.status === 'success') {
                                      const nextMonitored = res.data.data?.monitored;
                                      if (nextMonitored !== undefined) {
                                        const updateList = list => list.map(m => (m.id === item.id ? { ...m, monitored: nextMonitored } : m));
                                        if (viewMode === 'movies') setMovies(updateList);
                                        else setShows(updateList);
                                      }
                                      refreshLibrary();
                                      customAlert(nextMonitored ? 'Now monitored' : 'Now unmonitored');
                                    }
                                  } catch {
                                    customAlert('Failed to toggle monitor status', 'error');
                                  }
                                }}
                                style={{
                                  width: `${cardScale.badgeSize}px`,
                                  height: `${cardScale.badgeSize}px`,
                                }}
                                className={`rounded-full bg-slate-900/80 backdrop-blur border hover:bg-slate-800 transition-colors shadow-lg flex items-center justify-center group/btn ${item.monitored ? 'border-emerald-500/30' : 'border-rose-500/30'}`}
                                title={item.monitored ? 'Monitored (click to unmonitor)' : 'Unmonitored (click to monitor)'}
                              >
                                {item.monitored ? (
                                  <Bookmark
                                    style={{
                                      width: `${cardScale.badgeIconSize}px`,
                                      height: `${cardScale.badgeIconSize}px`,
                                    }}
                                    className="text-emerald-500 fill-emerald-500 group-hover/btn:text-rose-400 group-hover/btn:fill-transparent"
                                  />
                                ) : (
                                  <Bookmark
                                    style={{
                                      width: `${cardScale.badgeIconSize}px`,
                                      height: `${cardScale.badgeIconSize}px`,
                                    }}
                                    className="text-rose-400 group-hover/btn:text-emerald-400"
                                  />
                                )}
                              </button>
                            </div>
                          )}

                          {isBadgeEnabled(posterBadgeLayout, 'status') && (
                            <div
                              style={{
                                ...getBadgePositionStyle(posterBadgeLayout, 'status'),
                                gap: `${cardScale.badgeGap}px`,
                              }}
                              className="absolute z-20 flex"
                            >
                              {(item.status === 'downloading' || (viewMode === 'shows' && item.downloading_episodes > 0)) && (
                                <div
                                  style={{
                                    width: `${cardScale.badgeSize}px`,
                                    height: `${cardScale.badgeSize}px`,
                                  }}
                                  className="rounded-full bg-slate-900/80 backdrop-blur border border-blue-500/30 flex items-center justify-center shadow-lg"
                                  title="Downloading"
                                >
                                  <Activity
                                    style={{
                                      width: `${cardScale.badgeIconSize}px`,
                                      height: `${cardScale.badgeIconSize}px`,
                                    }}
                                    className="text-blue-400 animate-pulse"
                                  />
                                </div>
                              )}
                              {viewMode === 'shows' && item.status !== 'downloading' && !item.downloading_episodes && (
                                item.missing_episodes > 0 ? (
                                  <div
                                    style={{
                                      width: `${cardScale.badgeSize}px`,
                                      height: `${cardScale.badgeSize}px`,
                                    }}
                                    className="rounded-full bg-slate-900/80 backdrop-blur border border-amber-500/30 flex items-center justify-center shadow-lg"
                                    title={`${item.missing_episodes} Missing Episode${item.missing_episodes > 1 ? 's' : ''}`}
                                  >
                                    <AlertCircle
                                      style={{
                                        width: `${cardScale.badgeIconSize}px`,
                                        height: `${cardScale.badgeIconSize}px`,
                                      }}
                                      className="text-amber-500"
                                    />
                                  </div>
                                ) : (item.downloaded_episodes > 0 || item.status === 'downloaded') ? (
                                  <div
                                    style={{
                                      width: `${cardScale.badgeSize}px`,
                                      height: `${cardScale.badgeSize}px`,
                                    }}
                                    className="rounded-full bg-slate-900/80 backdrop-blur border border-emerald-500/30 flex items-center justify-center shadow-lg"
                                    title="Available"
                                  >
                                    <CheckCircle2
                                      style={{
                                        width: `${cardScale.badgeIconSize}px`,
                                        height: `${cardScale.badgeIconSize}px`,
                                      }}
                                      className="text-emerald-400 fill-emerald-400/20"
                                    />
                                  </div>
                                ) : null
                              )}
                              {viewMode === 'movies' && item.status !== 'downloading' && (
                                <>
                                  {item.status === 'downloaded' && (
                                    <div
                                      style={{
                                        width: `${cardScale.badgeSize}px`,
                                        height: `${cardScale.badgeSize}px`,
                                      }}
                                      className="rounded-full bg-slate-900/80 backdrop-blur border border-emerald-500/30 flex items-center justify-center shadow-lg"
                                      title="Available"
                                    >
                                      <CheckCircle2
                                        style={{
                                          width: `${cardScale.badgeIconSize}px`,
                                          height: `${cardScale.badgeIconSize}px`,
                                        }}
                                        className="text-emerald-400 fill-emerald-400/20"
                                      />
                                    </div>
                                  )}
                                  {item.status === 'monitored' && (
                                    <div
                                      style={{
                                        width: `${cardScale.badgeSize}px`,
                                        height: `${cardScale.badgeSize}px`,
                                      }}
                                      className="rounded-full bg-slate-900/80 backdrop-blur border border-amber-500/30 flex items-center justify-center shadow-lg"
                                      title={
                                        item.release_date && new Date(item.release_date) > new Date()
                                          ? 'Missing / Not Released Yet'
                                          : 'Missing'
                                      }
                                    >
                                      <AlertCircle
                                        style={{
                                          width: `${cardScale.badgeIconSize}px`,
                                          height: `${cardScale.badgeIconSize}px`,
                                        }}
                                        className={item.release_date && new Date(item.release_date) > new Date() ? 'text-amber-400' : 'text-amber-500'}
                                      />
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )}

                          {/* Placeholder backdrop icon */}
                          <div className="absolute inset-0 flex items-center justify-center text-slate-700/60 pointer-events-none">
                            {viewMode === 'shows' ? (
                              <Tv
                                style={{
                                  width: `${cardScale.backdropIconSize}px`,
                                  height: `${cardScale.backdropIconSize}px`,
                                }}
                                className="stroke-[1.5]"
                              />
                            ) : (
                              <Film
                                style={{
                                  width: `${cardScale.backdropIconSize}px`,
                                  height: `${cardScale.backdropIconSize}px`,
                                }}
                                className="stroke-[1.5]"
                              />
                            )}
                          </div>

                          {isBadgeEnabled(posterBadgeLayout, 'watched') && (
                            <button
                              type="button"
                              onClick={(e) => handleToggleWatched(e, item)}
                              style={{
                                ...getBadgePositionStyle(posterBadgeLayout, 'watched'),
                                width: `${cardScale.badgeSize}px`,
                                height: `${cardScale.badgeSize}px`,
                              }}
                              className={`absolute z-20 flex items-center justify-center rounded-full bg-slate-900/80 backdrop-blur border shadow-lg transition-transform hover:scale-110 ${item.watched
                                ? 'border-emerald-500/30 text-emerald-400 hover:bg-slate-900'
                                : 'border-white/15 text-slate-400 hover:text-white hover:border-white/30 hover:bg-slate-900'
                                }`}
                              title={item.watched ? 'Watched (click to mark unwatched)' : 'Not watched (click to mark watched)'}
                            >
                              {item.watched ? (
                                <Eye
                                  style={{
                                    width: `${cardScale.badgeIconSize}px`,
                                    height: `${cardScale.badgeIconSize}px`,
                                  }}
                                />
                              ) : (
                                <EyeOff
                                  style={{
                                    width: `${cardScale.badgeIconSize}px`,
                                    height: `${cardScale.badgeIconSize}px`,
                                  }}
                                />
                              )}
                            </button>
                          )}
                          {isBadgeEnabled(posterBadgeLayout, 'rating') && (() => {
                            const hasRating = item.rating > 0;
                            return (
                              <div
                                style={{
                                  ...getBadgePositionStyle(posterBadgeLayout, 'rating'),
                                  height: `${cardScale.badgeSize}px`,
                                  paddingLeft: `${Math.max(5, Math.round(cardScale.badgeSize * 0.24))}px`,
                                  paddingRight: `${Math.max(5, Math.round(cardScale.badgeSize * 0.24))}px`,
                                  gap: `${Math.max(2, Math.round(cardScale.seasonIconSize * 0.25))}px`,
                                }}
                                className={`absolute z-20 flex items-center justify-center rounded-lg border bg-slate-900/80 backdrop-blur shadow-lg pointer-events-none ${hasRating
                                  ? 'border-amber-500/30 text-amber-300'
                                  : 'border-white/15 text-slate-400'
                                  }`}
                              >
                                <Star
                                  style={{
                                    width: `${cardScale.seasonIconSize}px`,
                                    height: `${cardScale.seasonIconSize}px`,
                                  }}
                                  className={hasRating ? 'text-amber-400 fill-amber-400 shrink-0' : 'text-slate-400 shrink-0'}
                                />
                                <span
                                  style={{
                                    fontSize: `${Math.max(9, Math.round(cardScale.seasonFontSize * 0.92))}px`,
                                  }}
                                  className={`tabular-nums leading-none ${hasRating ? 'font-bold' : 'font-semibold'}`}
                                >
                                  {hasRating ? Number(item.rating).toFixed(1) : 'N/A'}
                                </span>
                              </div>
                            );
                          })()}

                          <img
                            src={posterUrl(viewMode, item.tmdb_id, item.poster_path)}
                            alt={item.title}
                            width="500"
                            height="750"
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              const target = e.currentTarget;
                              const attempts = parseInt(target.dataset.retryCount || '0', 10);
                              if (attempts < 2) {
                                // Transient network/socket abort: retry the local cached poster endpoint once with slight delay
                                target.dataset.retryCount = String(attempts + 1);
                                setTimeout(() => {
                                  const base = posterUrl(viewMode, item.tmdb_id, item.poster_path);
                                  if (base) {
                                    target.src = base.includes('?') ? `${base}&r=${Date.now()}` : `${base}?r=${Date.now()}`;
                                  }
                                }, 500);
                              } else if (item.poster_path && !target.dataset.fallback) {
                                // Fallback directly to TMDB CDN if local server fails repeatedly
                                target.dataset.fallback = 'true';
                                target.src = `https://image.tmdb.org/t/p/w500${item.poster_path}`;
                              } else if (item.poster_path && !target.dataset.fallbackSmall) {
                                target.dataset.fallbackSmall = 'true';
                                target.src = `https://image.tmdb.org/t/p/w342${item.poster_path}`;
                              } else {
                                target.style.display = 'none';
                              }
                            }}
                            className="w-full h-full object-cover relative z-10 md:group-hover:scale-105 transition-transform duration-300"
                          />
                          <div className="absolute inset-0 bg-slate-950/80 opacity-0 md:group-hover:opacity-100 transition-opacity duration-300 hidden md:flex items-center justify-center p-2 sm:p-3 z-10 pointer-events-none">
                            {/* Center Floating Action Dock */}
                            <div
                              style={{
                                gap: `${cardScale.dockGap}px`,
                                padding: `${cardScale.dockPadding}px`,
                              }}
                              className="flex items-center rounded-full bg-slate-900/90 backdrop-blur-md border border-white/10 shadow-2xl pointer-events-auto"
                            >
                              <button
                                onClick={async (e) => {
                                  e.stopPropagation(); e.preventDefault();
                                  customAlert(`Starting auto-search for ${item.title}...`);
                                  try {
                                    const endpoint = viewMode === 'movies' ? `/library/movies/${item.id}/auto-search` : `/library/shows/${item.id}/auto-search`;
                                    const res = await api.post(endpoint);
                                    if (res.data.status === 'success') {
                                      customAlert(res.data.message || `Found & downloading: ${res.data.data?.title || 'torrents'}`);
                                      refreshLibrary();
                                    }
                                  } catch (err) {
                                    console.error(err);
                                    customAlert('Auto-search failed to find any results', 'error');
                                  }
                                }}
                                style={{
                                  width: `${cardScale.dockBtnSize}px`,
                                  height: `${cardScale.dockBtnSize}px`,
                                }}
                                className="bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-full font-bold flex items-center justify-center transition-transform hover:scale-110 shadow-lg"
                                title="Auto Search"
                              >
                                <Zap
                                  style={{
                                    width: `${cardScale.dockIconSize}px`,
                                    height: `${cardScale.dockIconSize}px`,
                                  }}
                                  className="fill-current"
                                />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation(); e.preventDefault();
                                  setSearchMediaId(item.id);
                                  setSearchMediaType(viewMode === 'movies' ? 'movie' : 'show');
                                  setSearchMediaTitle(item.title);
                                  setSearchMediaSeasonCount(item.season_count || 1);
                                  setSearchModalOpen(true);
                                }}
                                style={{
                                  width: `${cardScale.dockBtnSize}px`,
                                  height: `${cardScale.dockBtnSize}px`,
                                }}
                                className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded-full font-bold flex items-center justify-center transition-transform hover:scale-110 shadow-lg"
                                title="Manual Search"
                              >
                                <Search
                                  style={{
                                    width: `${cardScale.dockIconSize}px`,
                                    height: `${cardScale.dockIconSize}px`,
                                  }}
                                />
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className={`${isCompact ? 'p-1.5 sm:p-2' : 'px-2.5 py-2 sm:px-3 sm:py-2.5'} w-full flex-1 flex flex-col justify-between relative z-20 bg-gradient-to-b from-slate-800/95 to-slate-900/95 border-t border-white/10 group-hover:border-cyan-500/30 transition-colors`}>
                          <h3
                            className={`font-semibold ${isCompact ? 'text-[11px] sm:text-xs leading-snug' : 'text-xs sm:text-sm'} text-slate-100 group-hover:text-cyan-400 transition-colors truncate tracking-wide`}
                            title={item.year ? `${item.title} (${item.year})` : item.title}
                          >
                            {item.title}
                          </h3>
                          <div className={`flex items-center gap-1.5 truncate ${isCompact ? 'mt-0.5 text-[10px]' : 'mt-1 text-[11px] sm:text-xs'} text-slate-400 font-medium tabular-nums`}>
                            {item.year && <span>{item.year}</span>}
                            {item.year && viewMode === 'shows' && item.season_count > 0 && (
                              <span className="text-slate-600">·</span>
                            )}
                            {viewMode === 'shows' && item.season_count > 0 && (
                              <span className="truncate">
                                {item.season_count} {item.season_count === 1 ? 'Season' : 'Seasons'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  }}
                />
              ) : null
            ) : viewStyle === 'list' ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-slate-400 text-sm">
                      <th className="py-3 px-2 font-medium w-8">
                        <button
                          onClick={toggleSelectAll}
                          className="p-2 -m-2 rounded hover:bg-slate-700 transition-colors"
                          title="Select All"
                          aria-label={selectedIds.size === displayItems.length && displayItems.length > 0 ? 'Deselect all' : 'Select all'}
                        >
                          {selectedIds.size === displayItems.length && displayItems.length > 0 ? (
                            <CheckSquare className="w-4 h-4 text-cyan-400" />
                          ) : selectedIds.size > 0 ? (
                            <div className="w-4 h-4 rounded border-2 border-cyan-400/50 bg-cyan-400/20" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-600 hover:text-slate-400 transition-colors" />
                          )}
                        </button>
                      </th>
                      <th className="py-3 px-4 font-medium cursor-pointer hover:text-white transition-colors select-none group" onClick={() => handleSortClick('title')}>Title<SortIcon field="title" sort={sort} /></th>
                      {visibleOrderedColumns.map(colKey => {
                        const def = COLUMN_DEFS[colKey];
                        return (
                          <th
                            key={colKey}
                            draggable
                            onDragStart={(e) => handleDragStart(e, colKey)}
                            onDragOver={(e) => handleDragOver(e, colKey)}
                            onDragLeave={handleDragLeave}
                            onDrop={(e) => handleDrop(e, colKey)}
                            onDragEnd={() => { setDragColumn(null); setDragOverColumn(null); }}
                            onClick={() => handleSortClick(def.sortField)}
                            className={`py-3 px-4 font-medium cursor-pointer hover:text-white transition-colors select-none group ${def.w} ${dragColumn === colKey ? 'opacity-50' : ''} ${dragOverColumn === colKey ? 'border-l-2 border-cyan-400' : ''}`}
                          >
                            {def.label}<SortIcon field={def.sortField} sort={sort} />
                          </th>
                        );
                      })}
                      <th className="py-3 px-4 font-medium w-24 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {paginatedItems.map(item => (
                      <tr
                        key={item.id}
                        tabIndex={0}
                        aria-label={`View details for ${item.title}`}
                        onClick={() => {
                          if (viewMode === 'shows') {
                            navigate(`/shows/${item.id}`);
                          } else {
                            navigate(`/movies/${item.id}`);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (viewMode === 'shows') navigate(`/shows/${item.id}`);
                            else navigate(`/movies/${item.id}`);
                          }
                        }}
                        className={`hover:bg-slate-800/50 cursor-pointer transition-colors group focus:outline-none focus:bg-slate-800/50 ${selectedIds.has(item.id) ? 'bg-cyan-500/5 ring-1 ring-cyan-500/20' : ''}`}
                      >
                        <td className="py-2.5 px-2" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => toggleSelect(item.id)}
                            className="p-0.5 rounded hover:bg-slate-700 transition-colors"
                            aria-label={selectedIds.has(item.id) ? `Deselect ${item.title}` : `Select ${item.title}`}
                          >
                            {selectedIds.has(item.id) ? (
                              <CheckSquare className="w-4 h-4 text-cyan-400" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-600 group-hover:text-slate-400" />
                            )}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-200 font-medium group-hover:text-cyan-500 dark:group-hover:text-cyan-400 transition-colors">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={async (e) => {
                                e.stopPropagation(); e.preventDefault();
                                try {
                                  const endpoint = viewMode === 'movies' ? `/library/movies/${item.id}/toggle-monitor` : `/library/shows/${item.id}/toggle-monitor`;
                                  const res = await api.post(endpoint);
                                  if (res.data.status === 'success') {
                                    refreshLibrary();
                                    customAlert(res.data.data.monitored ? 'Now monitored' : 'Now unmonitored');
                                  }
                                } catch {
                                  customAlert('Failed to toggle monitor status', 'error');
                                }
                              }}
                              className="hover:bg-slate-800 transition-colors p-1 rounded-md group/btn"
                              title={item.monitored ? 'Monitored (click to unmonitor)' : 'Unmonitored (click to monitor)'}
                            >
                              {item.monitored ? (
                                <Bookmark className="w-4 h-4 text-emerald-500 fill-emerald-500 group-hover/btn:text-rose-400 group-hover/btn:fill-transparent" />
                              ) : (
                                <Bookmark className="w-4 h-4 text-rose-400 group-hover/btn:text-emerald-400" />
                              )}
                            </button>
                            <span>{item.title}</span>
                          </div>
                        </td>
                        {visibleOrderedColumns.map(colKey => renderCell(colKey, item))}
                        <td className="py-2.5 px-4 text-right">
                          <div className="flex justify-end gap-2 items-center">
                            <>
                              <button
                                onClick={async (e) => {
                                  e.stopPropagation(); e.preventDefault();
                                  customAlert(`Starting auto-search for ${item.title}...`);
                                  try {
                                    const endpoint = viewMode === 'movies' ? `/library/movies/${item.id}/auto-search` : `/library/shows/${item.id}/auto-search`;
                                    const res = await api.post(endpoint);
                                    if (res.data.status === 'success') {
                                      customAlert(res.data.message || `Found & downloading: ${res.data.data?.title || 'torrents'}`);
                                      refreshLibrary();
                                    }
                                  } catch (err) {
                                    console.error(err);
                                    customAlert('Auto-search failed to find any results', 'error');
                                  }
                                }}
                                className="text-slate-400 hover:text-emerald-400 transition-colors p-1"
                                title="Auto Search & Download"
                              >
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" /></svg>
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation(); e.preventDefault();
                                  setSearchMediaId(item.id);
                                  setSearchMediaType(viewMode === 'movies' ? 'movie' : 'show');
                                  setSearchMediaTitle(item.title);
                                  setSearchMediaSeasonCount(item.season_count || 1);
                                  setSearchModalOpen(true);
                                }}
                                className="text-slate-400 hover:text-cyan-400 transition-colors p-1"
                                title="Manual Search"
                              >
                                <Search className="w-4 h-4" />
                              </button>
                            </>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400 gap-4">
            <AlertCircle className="w-12 h-12 text-rose-400 mb-2" />
            <p className="text-sm font-medium text-rose-300">{error}</p>
            <button
              onClick={() => { setError(null); fetchViewData(viewMode, false); }}
              className="mt-3 px-5 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-xl text-sm font-bold transition-all"
            >
              Retry
            </button>
          </div>
        ) : !loading ? (
          <div className="flex flex-col items-center justify-center h-[300px] text-slate-500 rounded-xl">
            {viewMode === 'movies' ? <Film className="w-12 h-12 mb-4 opacity-50" /> : <Tv className="w-12 h-12 mb-4 opacity-50" />}
            {(viewMode === 'movies' ? movies : shows).length > 0 ? (
              <>
                <p>No {viewMode === 'movies' ? 'movies' : 'TV shows'} match your current filters.</p>
                <button
                  onClick={() => {
                    setStatusFilter('all');
                    setWatchedFilter('all');
                    setGenreFilter([]);
                    setQualityFilter('all');
                    setResolutionFilter('all');
                    setCodecFilter('all');
                    setYearFilter('all');
                    setRatingFilter('all');
                    setSearchQuery('');
                  }}
                  className="mt-5 px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-sm font-medium transition-all flex items-center gap-2"
                >
                  <RotateCcw className="w-4 h-4" /> Clear Filters
                </button>
              </>
            ) : (
              <>
                <p>No {viewMode === 'movies' ? 'movies' : 'TV shows'} in your library yet.</p>
                <p className="text-sm mt-1 mb-5">Add them from the Discover page or scan your NAS in Settings.</p>
                <button
                  onClick={() => navigate('/discover')}
                  className="flex items-center gap-2 px-5 py-2.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded-xl text-sm font-bold transition-all hover:scale-105"
                >
                  <Search className="w-4 h-4" />
                  Browse Discover
                </button>
              </>
            )}
          </div>
        ) : null}

        {/* Infinite Scroll Observer Target */}
        <div ref={loadMoreRef} className="w-full h-4" />

      </div>

      {searchModalOpen && searchMediaId && (
        <ManualSearchModal
          mediaId={searchMediaId}
          mediaType={searchMediaType}
          title={searchMediaTitle}
          seasonCount={searchMediaSeasonCount}
          onClose={() => { setSearchModalOpen(false); setSearchMediaId(null); setSearchMediaSeasonCount(null); }}
          onGrabbed={refreshLibrary}
        />
      )}
    </div>
  );
}
