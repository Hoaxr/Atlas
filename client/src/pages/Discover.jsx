import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion } from 'framer-motion';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import {
  Search as SearchIcon, Plus, Tv, Film, Star, CheckCircle2, AlertCircle, Bookmark, Eye, EyeOff, Check, ListFilter, LayoutGrid, Grid3x3, Calendar, DownloadCloud
} from 'lucide-react';
import MediaDetailsModal from '../components/MediaDetailsModal';
import MediaRow from '../components/MediaRow';
import InlineError from '../components/shared/InlineError';
import { useOutsideClick } from '../lib/useOutsideClick';
import useWebSocket from '../lib/useWebSocket';
import { cachedMovies, cachedShows, cachedDiscover, setCachedMovies, setCachedShows, setCachedDiscover } from '../lib/libraryCache';
import { invalidateLibraryIndex } from '../lib/libraryIndex';
import { posterUrl } from '../lib/posterUrl';
import {
  usePosterBadgeLayout,
  getBadgePositionStyle,
  isBadgeEnabled,
} from '../lib/posterBadgeLayout';
import { useGlobalPosterSize } from '../lib/posterSize';



export default function Discover() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialMode = searchParams.get('mode') === 'shows' ? 'shows' : 'movies';
  const [query, setQuery] = useState(searchParams.get('q') || '');
  const [results, setResults] = useState([]);
  const [trendingResults, setTrendingResults] = useState(() => (!searchParams.get('q') && cachedDiscover[initialMode]?.trending) || []);
  const [recentResults, setRecentResults] = useState(() => (!searchParams.get('q') && cachedDiscover[initialMode]?.recent) || []);
  const [recommendedResults, setRecommendedResults] = useState(() => (!searchParams.get('q') && cachedDiscover[initialMode]?.recommended) || []);
  const [refreshingRecommended, setRefreshingRecommended] = useState(false);
  const [upcomingResults, setUpcomingResults] = useState(() => (!searchParams.get('q') && cachedDiscover[initialMode]?.upcoming) || []);
  const [loading, setLoading] = useState(() => !searchParams.get('q') && !cachedDiscover[initialMode]);
  const [isTyping, setIsTyping] = useState(false);
  const [rowsMenuOpen, setRowsMenuOpen] = useState(false);
  const rowsMenuRef = useOutsideClick(() => setRowsMenuOpen(false), rowsMenuOpen);

  const ROW_KEYS = ['recent', 'trending', 'upcoming', 'recommended'];
  const ROW_LABELS = { trending: 'Trending', recent: 'Recently Added', upcoming: 'In Cinemas', recommended: 'Recommended' };
  const [visibleRows, setVisibleRows] = useState(() => {
    try {
      const stored = localStorage.getItem('discoverVisibleRows');
      if (stored) return JSON.parse(stored);
    } catch { /* ignore */ }
    return { trending: true, recent: true, upcoming: true, recommended: true };
  });

  useEffect(() => {
    localStorage.setItem('discoverVisibleRows', JSON.stringify(visibleRows));
  }, [visibleRows]);

  const [posterSize, setPosterSize] = useGlobalPosterSize();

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

  const [posterBadgeLayout] = usePosterBadgeLayout();

  const [error, setError] = useState('');
  const [mode, setMode] = useState(initialMode); // 'movies' or 'shows'
  const [libraryItems, setLibraryItems] = useState(new Map()); // tmdb_id → library DB id
  const [watchedMap, setWatchedMap] = useState(new Map());
  const [downloadedSet, setDownloadedSet] = useState(new Set());
  const [libraryDetailsMap, setLibraryDetailsMap] = useState(new Map()); // tmdb_id -> full details

  // Modal state
  const [selectedMediaId, setSelectedMediaId] = useState(null);
  const [selectedMediaType, setSelectedMediaType] = useState('movie');
  const [modalAction, setModalAction] = useState('add'); // 'add' or 'details'

  // Cache data per mode at module level so revisiting Discover or switching tabs is instant
  const activeModeRef = useRef(mode);
  useEffect(() => {
    activeModeRef.current = mode;
  }, [mode]);

  const fetchLibrary = useCallback(async () => {
    const requestMode = mode;
    try {
      // Use ?badges=true to skip expensive subtitle scanning on movies, add cache-buster
      const endpoint = requestMode === 'movies' ? `/library/movies?badges=true&_t=${Date.now()}` : `/library/shows?_t=${Date.now()}`;
      const [libRes, watchedRes] = await Promise.all([
        api.get(endpoint),
        api.get('/library/watched-tmdb'),
      ]);
      if (activeModeRef.current !== requestMode) return;
      if (libRes.data.status === 'success') {
        const items = libRes.data.data;
        const itemMap = new Map();
        const watched = new Map();
        const downloaded = new Set();
        const detailsMap = new Map();

        for (const item of items) {
          if (item.tmdb_id !== null && item.tmdb_id !== undefined) {
            itemMap.set(item.tmdb_id, item.id);
            itemMap.set(Number(item.tmdb_id), item.id);
            itemMap.set(String(item.tmdb_id), item.id);

            const isItemDownloaded = (
              item.status === 'downloaded' ||
              (item.file_path && item.file_path.trim() !== '') ||
              (item.downloaded_episodes && item.downloaded_episodes > 0) ||
              (item.file_size && item.file_size > 0)
            );

            const details = {
              id: item.id,
              tmdb_id: item.tmdb_id,
              title: item.title,
              monitored: item.monitored !== 0 && item.monitored !== false,
              status: item.status,
              release_date: item.release_date || item.first_air_date || (item.year ? `${item.year}-01-01` : null),
              year: item.year,
              isDownloaded: isItemDownloaded,
              season_count: item.season_count || 0,
              missing_episodes: item.missing_episodes || 0,
              downloaded_episodes: item.downloaded_episodes || 0,
              downloading_episodes: item.downloading_episodes || 0,
            };

            detailsMap.set(item.tmdb_id, details);
            detailsMap.set(Number(item.tmdb_id), details);
            detailsMap.set(String(item.tmdb_id), details);

            if (item.watched) {
              watched.set(item.tmdb_id, true);
              watched.set(Number(item.tmdb_id), true);
              watched.set(String(item.tmdb_id), true);
            }

            if (isItemDownloaded) {
              downloaded.add(item.tmdb_id);
              downloaded.add(Number(item.tmdb_id));
              downloaded.add(String(item.tmdb_id));
            }
          }
        }

        // Merge persistent watched_tmdb entries (survives library deletion)
        if (watchedRes.data.status === 'success') {
          for (const entry of watchedRes.data.data) {
            if (entry.tmdb_id !== null && entry.tmdb_id !== undefined) {
              watched.set(entry.tmdb_id, true);
              watched.set(Number(entry.tmdb_id), true);
              watched.set(String(entry.tmdb_id), true);
            }
          }
        }
        setLibraryItems(itemMap);
        setWatchedMap(watched);
        setDownloadedSet(downloaded);
        setLibraryDetailsMap(detailsMap);

        // Map library format back to tmdb format for the cards
        const mappedRecent = items.slice(0, 20).map(i => ({
          ...i,
          id: i.tmdb_id,
          media_type: mode === 'movies' ? 'movie' : 'tv',
          vote_average: i.rating,
          release_date: i.year ? `${i.year}-01-01` : '',
          first_air_date: i.year ? `${i.year}-01-01` : '',
          title: i.title,
          name: i.title,
        }));

        setRecentResults(mappedRecent);

        // Update module cache
        setCachedDiscover(requestMode, {
          ...(cachedDiscover[requestMode] || {}),
          recent: mappedRecent,
          libraryIds: itemMap,
          watchedMap: watched,
          downloadedIds: downloaded,
          detailsMap: detailsMap,
        });
      }
    } catch (err) {
      console.error('Failed to fetch library', err);
    }
  }, [mode]);

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) {
      setQuery((prev) => (prev !== q ? q : prev));
    }
  }, [searchParams]);


  // Close rows menu on outside click — handled by useOutsideClick hook above

  const { onEvent } = useWebSocket();
  useEffect(() => {
    return onEvent((data) => {
      if (
        data.type === 'MOVIE_ADDED' ||
        data.type === 'SHOW_ADDED' ||
        (data.message && data.message.toLowerCase().includes('scan complete'))
      ) {
        fetchLibrary();
      }
    });
  }, [onEvent, fetchLibrary]);

  useEffect(() => {
    let interval;
    let searchTimer;

    if (!query) {
      setIsTyping(false);
      setError('');
      setResults([]);

      if (cachedDiscover[mode]) {
        // Cached data available — show immediately, no loading
        setTrendingResults(cachedDiscover[mode].trending || []);
        setRecommendedResults(cachedDiscover[mode].recommended || []);
        setUpcomingResults(cachedDiscover[mode].upcoming || []);
        setRecentResults(cachedDiscover[mode].recent || []);
        setLibraryItems(cachedDiscover[mode].libraryIds || new Map());
        setWatchedMap(cachedDiscover[mode].watchedMap || new Map());
        setDownloadedSet(cachedDiscover[mode].downloadedIds || new Set());
        setLibraryDetailsMap(cachedDiscover[mode].detailsMap || new Map());
        setLoading(false);
      }

      // Fire requests concurrently. Don't block the UI for the slowest request.
      const loadInitialData = async () => {
        const hasCache = !!cachedDiscover[mode];
        if (!hasCache) {
          // If library is already prefetched in libraryCache, show Recently Added immediately without blocking on TMDB
          const prefetchedLib = mode === 'movies' ? cachedMovies : cachedShows;
          if (Array.isArray(prefetchedLib) && prefetchedLib.length > 0) {
            setRecentResults(prefetchedLib.slice(0, 20).map(i => ({
              ...i,
              id: i.tmdb_id,
              media_type: mode === 'movies' ? 'movie' : 'tv',
              vote_average: i.rating,
              release_date: i.year ? `${i.year}-01-01` : '',
              first_air_date: i.year ? `${i.year}-01-01` : '',
              title: i.title,
              name: i.title,
            })));
            setLoading(false);
          } else {
            setLoading(true);
          }
        }

        const libraryPromise = fetchLibrary();
        const allDataPromise = fetchAllData();

        if (!hasCache) {
          // Clear loading as soon as either library or TMDB rows finish, rather than waiting on the slowest endpoint
          await Promise.race([libraryPromise, allDataPromise]);
          setLoading(false);
        }
      };

      loadInitialData();

      interval = setInterval(() => {
        fetchLibrary();
        fetchAllData(true);
      }, 60000);
    } else {
      setIsTyping(true);
      searchTimer = setTimeout(() => {
        executeSearch(query);
      }, 500);
    }

    return () => {
      if (interval) clearInterval(interval);
      if (searchTimer) clearTimeout(searchTimer);
    };
    // fetchLibrary/fetchAllData/executeSearch read only query & mode, both already deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, mode]);

  const fetchAllData = async (isBackgroundRefresh = false) => {
    const requestMode = mode;
    if (!isBackgroundRefresh) setError('');

    const trendingEnd = requestMode === 'movies' ? '/tmdb/trending/movies' : '/tmdb/trending/shows';
    const recEnd = requestMode === 'movies' ? '/tmdb/recommended/movies' : '/tmdb/recommended/shows';
    const upcomingEnd = requestMode === 'movies' ? '/tmdb/movies/upcoming' : '/tmdb/shows/upcoming';

    // Fire all requests — each updates state independently as it resolves
    const setters = [
      api.get(trendingEnd).then(res => {
        if (activeModeRef.current === requestMode && res.data?.status === 'success') setTrendingResults(res.data.data);
        return res;
      }),
      api.get(recEnd).then(res => {
        if (activeModeRef.current === requestMode && res.data?.status === 'success') setRecommendedResults(res.data.data);
        return res;
      }),
      api.get(upcomingEnd).then(res => {
        if (activeModeRef.current === requestMode && res.data?.status === 'success') setUpcomingResults(res.data.data);
        return res;
      }),
    ];

    try {
      const results = await Promise.all(setters.map(p => p.catch(() => null)));

      setCachedDiscover(requestMode, {
        trending: results[0]?.data?.status === 'success' ? results[0].data.data : (cachedDiscover[requestMode]?.trending || []),
        recommended: results[1]?.data?.status === 'success' ? results[1].data.data : (cachedDiscover[requestMode]?.recommended || []),
        upcoming: results[2]?.data?.status === 'success' ? results[2].data.data : (cachedDiscover[requestMode]?.upcoming || []),
        recent: cachedDiscover[requestMode]?.recent || [],
        libraryIds: cachedDiscover[requestMode]?.libraryIds || new Map(),
        watchedMap: cachedDiscover[requestMode]?.watchedMap || new Map(),
        downloadedIds: cachedDiscover[requestMode]?.downloadedIds || new Set(),
        detailsMap: cachedDiscover[requestMode]?.detailsMap || new Map(),
      });
    } catch (err) {
      if (!isBackgroundRefresh && activeModeRef.current === requestMode) {
        setError(err.response?.data?.message || 'Failed to load media.');
      }
    }
  };

  const handleRefreshRecommended = useCallback(async () => {
    if (refreshingRecommended) return;
    const requestMode = mode;
    setRefreshingRecommended(true);
    try {
      const recEnd = requestMode === 'movies' ? '/tmdb/recommended/movies' : '/tmdb/recommended/shows';
      const res = await api.get(recEnd);
      if (res.data?.status === 'success') {
        const next = res.data.data || [];
        if (cachedDiscover[requestMode]) {
          setCachedDiscover(requestMode, { ...cachedDiscover[requestMode], recommended: next });
        }
        if (activeModeRef.current === requestMode) {
          setRecommendedResults(next);
        }
      }
    } catch {
      // ignore refresh error
    } finally {
      setRefreshingRecommended(false);
    }
  }, [mode, refreshingRecommended]);

  const executeSearch = async (searchQuery) => {
    if (!searchQuery) return;
    const requestMode = mode;

    setIsTyping(false);
    setLoading(true);
    setError('');
    try {
      const endpoint = requestMode === 'movies' ? '/tmdb/search/movie' : '/tmdb/search/show';
      const [res] = await Promise.all([
        api.get(`${endpoint}?query=${encodeURIComponent(searchQuery)}`),
        fetchLibrary(),
      ]);
      if (activeModeRef.current === requestMode && res.data.status === 'success') {
        setResults(res.data.data);
      }
    } catch (err) {
      if (activeModeRef.current === requestMode) {
        setError(err.response?.data?.message || `Failed to search ${requestMode}. Check TMDB API key in Settings.`);
      }
    } finally {
      if (activeModeRef.current === requestMode) {
        setLoading(false);
      }
    }
  };

  const handleAddMedia = (id, type) => {
    setSelectedMediaId(id);
    setSelectedMediaType(type);
    setModalAction('add');
  };

  const getProbableDownloadInfo = (media) => {
    if (!media) return null;

    let targetDateStr = media.digital_release_date || media.estimated_download_date;
    let isConfirmed = !!media.digital_release_date;

    if (!targetDateStr) {
      if (media.release_date) {
        const parts = media.release_date.split('-').map(Number);
        if (parts.length === 3 && !parts.some(isNaN)) {
          const d = new Date(parts[0], parts[1] - 1, parts[2]);
          d.setDate(d.getDate() + 45); // standard theatrical-to-digital estimate (~45 days)
          const y = d.getFullYear();
          const mo = String(d.getMonth() + 1).padStart(2, '0');
          const da = String(d.getDate()).padStart(2, '0');
          targetDateStr = `${y}-${mo}-${da}`;
        }
      } else if (media.first_air_date) {
        targetDateStr = media.first_air_date.split('T')[0];
        isConfirmed = true;
      }
    }

    if (!targetDateStr) return null;
    const parts = targetDateStr.split('T')[0].split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;

    const targetDate = new Date(parts[0], parts[1] - 1, parts[2]);
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    if (targetDate <= now) {
      return {
        isAvailable: true,
        text: 'Available Now',
        shortText: 'Available',
        dateStr: targetDateStr,
      };
    }

    const isThisYear = targetDate.getFullYear() === now.getFullYear();
    const shortMonth = targetDate.toLocaleDateString(undefined, { month: 'short' });
    const day = targetDate.getDate();
    const year = targetDate.getFullYear();

    const formattedDate = isThisYear ? `${shortMonth} ${day}` : `${shortMonth} ${day}, ${year}`;
    const prefix = isConfirmed ? '' : '~';

    return {
      isAvailable: false,
      text: `${prefix}${formattedDate}`,
      shortText: `${prefix}${shortMonth} ${day}`,
      dateStr: targetDateStr,
    };
  };

  const ratingByTmdbId = useMemo(() => {
    const map = new Map();
    const voteCounts = new Map();
    const allItems = [...trendingResults, ...upcomingResults, ...recentResults];
    for (const m of allItems) {
      if (!m) continue;
      const tid = m.ids?.tmdb || m.id;
      const r = Number(m.vote_average || m.rating);
      if (!tid || !(r > 0)) continue;
      const key = String(tid);
      const vc = Number(m.vote_count) || 0;
      const prevVc = voteCounts.get(key) ?? -1;
      if (!map.has(key) || vc >= prevVc) {
        map.set(key, r);
        voteCounts.set(key, vc);
      }
    }
    return map;
  }, [trendingResults, upcomingResults, recentResults]);

  const renderMediaCard = (media, isTrending = false, isGrid = false, isUpcoming = false) => {
    if (!media) return null;

    const title = media.title || media.name;
    const releaseYear = (media.release_date || media.first_air_date || '')?.split('-')[0] || 'Unknown';
    const tmdbId = media.ids?.tmdb || media.id;
    const canonicalRating = tmdbId ? ratingByTmdbId.get(String(tmdbId)) : null;
    const rawRating = Number(canonicalRating || media.vote_average || media.rating);
    const rating = rawRating > 0 ? rawRating.toFixed(1) : 'N/A';
    const watchers = media.watchers;
    const keyId = tmdbId || media.title || media.name || Math.random().toString();
    const libItem = tmdbId ? (libraryDetailsMap.get(tmdbId) || libraryDetailsMap.get(Number(tmdbId)) || libraryDetailsMap.get(String(tmdbId))) : null;
    const isInLibrary = Boolean(libItem || (tmdbId && (libraryItems.has(tmdbId) || libraryItems.has(Number(tmdbId)) || libraryItems.has(String(tmdbId)))));
    const isDownloaded = Boolean(
      (libItem && libItem.isDownloaded) ||
      (tmdbId && (downloadedSet.has(tmdbId) || downloadedSet.has(Number(tmdbId)) || downloadedSet.has(String(tmdbId)))) ||
      media.status === 'downloaded' ||
      Boolean(media.file_path && media.file_path.trim() !== '') ||
      Boolean(media.downloaded_episodes && media.downloaded_episodes > 0)
    );
    const isWatched = Boolean(tmdbId && (watchedMap.get(tmdbId) || watchedMap.get(Number(tmdbId)) || watchedMap.get(String(tmdbId))));
    const downloadInfo = (isUpcoming && !isDownloaded) ? getProbableDownloadInfo(media) : null;
    const displayType = media.media_type === 'tv' ? 'show' : media.media_type === 'movie' ? 'movie' : mode === 'movies' ? 'movie' : 'show';
    const isMissing = isInLibrary && (displayType === 'show'
      ? ((libItem?.missing_episodes || 0) > 0 || !isDownloaded)
      : !isDownloaded);

    const isCompact = cardScale.isCompact;

    const cardClass = isGrid
      ? "w-full h-full min-w-0 cursor-pointer glass-panel interactive-glow-card rounded-xl overflow-hidden group hover:z-10 transition-[transform,box-shadow,border-color] duration-300 relative flex flex-col focus:outline-none focus:ring-2 focus:ring-cyan-500/50 hover:shadow-[0_0_30px_-5px_rgba(6,182,212,0.25)] hover:border-cyan-500/40"
      : "flex-none snap-start h-full min-w-0 cursor-pointer glass-panel interactive-glow-card rounded-xl overflow-hidden group hover:z-10 transition-[transform,box-shadow,border-color] duration-300 relative flex flex-col focus:outline-none focus:ring-2 focus:ring-cyan-500/50 hover:shadow-[0_0_30px_-5px_rgba(6,182,212,0.25)] hover:border-cyan-500/40";

    const handleCardClick = () => {
      if (isInLibrary) {
        const libraryId = libItem?.id || libraryItems.get(tmdbId) || libraryItems.get(Number(tmdbId)) || libraryItems.get(String(tmdbId));
        if (libraryId) {
          navigate(displayType === 'movie' ? `/movies/${libraryId}` : `/shows/${libraryId}`);
          return;
        }
      }
      setSelectedMediaId(tmdbId);
      setSelectedMediaType(displayType);
      setModalAction('details');
    };

    const poster = tmdbId
      ? (posterUrl(displayType === 'movie' ? 'movies' : 'shows', tmdbId, media.poster_path) || (media.poster_path ? (media.poster_path.startsWith('http') ? media.poster_path : `https://image.tmdb.org/t/p/w500${media.poster_path}`) : null))
      : (media.poster_path ? (media.poster_path.startsWith('http') ? media.poster_path : `https://image.tmdb.org/t/p/w500${media.poster_path}`) : null);

    return (
      <div
        key={keyId}
        role="button"
        tabIndex={0}
        aria-label={`View details for ${title}`}
        onClick={handleCardClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleCardClick();
          }
        }}
        className={cardClass}
        style={!isGrid ? { width: `${posterSize}px`, minWidth: `${posterSize}px` } : undefined}
      >
        <div className="w-full aspect-[2/3] relative bg-slate-800 flex-shrink-0 overflow-hidden">
          {isBadgeEnabled(posterBadgeLayout, 'monitored') && isInLibrary && libItem && (
            <div
              style={{
                ...getBadgePositionStyle(posterBadgeLayout, 'monitored'),
                width: `${cardScale.badgeSize}px`,
                height: `${cardScale.badgeSize}px`,
              }}
              className={`absolute z-20 bg-slate-900/80 backdrop-blur border rounded-full shadow-lg flex items-center justify-center ${libItem.monitored ? 'border-emerald-500/30' : 'border-rose-500/30'
                }`}
              title={libItem.monitored ? 'Monitored' : 'Unmonitored'}
            >
              <Bookmark
                style={{
                  width: `${cardScale.badgeIconSize}px`,
                  height: `${cardScale.badgeIconSize}px`,
                }}
                className={libItem.monitored ? 'text-emerald-500 fill-emerald-500' : 'text-rose-400'}
              />
            </div>
          )}

          {isTrending && watchers && (
            <div
              style={{
                top: `${cardScale.cornerOffset}px`,
                right: `${cardScale.cornerOffset}px`,
              }}
              className={`absolute z-20 bg-slate-950/80 backdrop-blur font-bold rounded-md text-orange-400 border border-orange-500/30 shadow-lg ${isCompact ? 'text-[9px] px-1 py-0.5' : 'text-xs px-2 py-1'}`}
            >
              🔥 {watchers} {isCompact ? '' : 'watching'}
            </div>
          )}

          {isBadgeEnabled(posterBadgeLayout, 'status') && isInLibrary && (
            isMissing ? (
              <div
                style={{
                  ...getBadgePositionStyle(posterBadgeLayout, 'status'),
                  width: `${cardScale.badgeSize}px`,
                  height: `${cardScale.badgeSize}px`,
                }}
                className="absolute z-20 bg-slate-900/80 backdrop-blur border border-amber-500/30 rounded-full shadow-lg flex items-center justify-center"
                title={displayType === 'show' && libItem?.missing_episodes > 0 ? `${libItem.missing_episodes} Missing Episode${libItem.missing_episodes > 1 ? 's' : ''}` : 'Missing'}
              >
                <AlertCircle
                  style={{
                    width: `${cardScale.badgeIconSize}px`,
                    height: `${cardScale.badgeIconSize}px`,
                  }}
                  className="text-amber-500"
                />
              </div>
            ) : (
              <div
                style={{
                  ...getBadgePositionStyle(posterBadgeLayout, 'status'),
                  width: `${cardScale.badgeSize}px`,
                  height: `${cardScale.badgeSize}px`,
                }}
                className="absolute z-20 bg-slate-900/80 backdrop-blur border border-emerald-500/30 rounded-full shadow-lg flex items-center justify-center"
                title="In Library"
              >
                <CheckCircle2
                  style={{
                    width: `${cardScale.badgeIconSize}px`,
                    height: `${cardScale.badgeIconSize}px`,
                  }}
                  className="text-emerald-400 fill-emerald-400/20"
                />
              </div>
            )
          )}

          {isBadgeEnabled(posterBadgeLayout, 'watched') && (
            <div
              style={{
                ...getBadgePositionStyle(posterBadgeLayout, 'watched'),
                width: `${cardScale.badgeSize}px`,
                height: `${cardScale.badgeSize}px`,
              }}
              className={`absolute z-20 flex items-center justify-center rounded-full bg-slate-900/80 backdrop-blur border shadow-lg ${isWatched
                ? 'border-emerald-500/30 text-emerald-400'
                : 'border-white/15 text-slate-400'
                }`}
              title={isWatched ? 'Watched' : 'Not watched'}
            >
              {isWatched ? (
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
            </div>
          )}

          {isBadgeEnabled(posterBadgeLayout, 'rating') && (() => {
            const hasRating = rating !== 'N/A' && rawRating > 0;
            return (
              <div
                style={{
                  ...getBadgePositionStyle(posterBadgeLayout, 'rating'),
                  height: `${cardScale.badgeSize}px`,
                  paddingLeft: `${Math.max(5, Math.round(cardScale.badgeSize * 0.24))}px`,
                  paddingRight: `${Math.max(5, Math.round(cardScale.badgeSize * 0.24))}px`,
                  gap: `${Math.max(2, Math.round(cardScale.seasonIconSize * 0.25))}px`,
                }}
                className={`absolute z-20 flex items-center justify-center whitespace-nowrap rounded-lg border bg-slate-900/80 backdrop-blur shadow-lg pointer-events-none ${hasRating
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
                  className={`tabular-nums leading-none whitespace-nowrap ${hasRating ? 'font-bold' : 'font-semibold'}`}
                >
                  {hasRating ? rating : 'N/A'}
                </span>
              </div>
            );
          })()}

          {isBadgeEnabled(posterBadgeLayout, 'release') && downloadInfo && !isDownloaded && (
            <div
              style={{
                ...getBadgePositionStyle(posterBadgeLayout, 'release'),
                height: `${cardScale.badgeSize}px`,
                paddingLeft: `${Math.max(5, Math.round(cardScale.badgeSize * 0.24))}px`,
                paddingRight: `${Math.max(6, Math.round(cardScale.badgeSize * 0.28))}px`,
                gap: `${Math.max(3, Math.round(cardScale.seasonIconSize * 0.25))}px`,
                maxWidth: '72%',
              }}
              className={`absolute z-20 pointer-events-none flex items-center rounded-lg border bg-slate-900/90 backdrop-blur shadow-lg ${downloadInfo.isAvailable
                ? 'border-emerald-500/40 text-emerald-300'
                : 'border-cyan-500/35 text-cyan-200'
                }`}
              title={downloadInfo.isAvailable ? "Available to download now" : `Probable download release: ${downloadInfo.dateStr || downloadInfo.text}`}
            >
              {downloadInfo.isAvailable ? (
                <DownloadCloud
                  style={{
                    width: `${cardScale.seasonIconSize}px`,
                    height: `${cardScale.seasonIconSize}px`,
                  }}
                  className="text-emerald-400 shrink-0"
                />
              ) : (
                <Calendar
                  style={{
                    width: `${cardScale.seasonIconSize}px`,
                    height: `${cardScale.seasonIconSize}px`,
                  }}
                  className="text-cyan-400 shrink-0"
                />
              )}
              <span
                style={{
                  fontSize: `${Math.max(9, Math.round(cardScale.seasonFontSize * 0.88))}px`,
                }}
                className="font-semibold tracking-tight leading-none truncate"
              >
                {downloadInfo.isAvailable ? (isCompact ? 'Ready' : 'Available') : downloadInfo.shortText}
              </span>
            </div>
          )}

          <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 text-center p-2 text-xs">
            {displayType === 'movie' ? <Film className="w-8 h-8 text-slate-600 mb-1" /> : <Tv className="w-8 h-8 text-slate-600 mb-1" />}
            <span className="text-[11px] text-slate-400 font-medium line-clamp-1 px-1">{title}</span>
          </div>

          {poster && (
            <img
              src={poster}
              alt={title}
              width="500"
              height="750"
              loading="lazy"
              decoding="async"
              onError={(e) => {
                const target = e.currentTarget;
                const attempts = parseInt(target.dataset.retryCount || '0', 10);

                // Fallback 1: If current src is our local proxy, try direct TMDB CDN
                if (!target.dataset.triedCdn && media.poster_path) {
                  target.dataset.triedCdn = 'true';
                  target.src = media.poster_path.startsWith('http')
                    ? media.poster_path
                    : `https://image.tmdb.org/t/p/w500${media.poster_path}`;
                  return;
                }

                // Fallback 2: Try smaller TMDB CDN size (w342)
                if (!target.dataset.triedSmall && media.poster_path) {
                  target.dataset.triedSmall = 'true';
                  target.src = media.poster_path.startsWith('http')
                    ? media.poster_path
                    : `https://image.tmdb.org/t/p/w342${media.poster_path}`;
                  return;
                }

                // Fallback 3: Retry local proxy with cache-buster
                if (attempts < 2 && tmdbId) {
                  target.dataset.retryCount = String(attempts + 1);
                  setTimeout(() => {
                    const base = posterUrl(displayType === 'movie' ? 'movies' : 'shows', tmdbId, media.poster_path);
                    if (base) {
                      target.src = base.includes('?') ? `${base}&r=${Date.now()}` : `${base}?r=${Date.now()}`;
                    }
                  }, 500);
                  return;
                }

                target.style.display = 'none';
              }}
              className="absolute inset-0 w-full h-full object-cover z-10"
            />
          )}

          <div className={`absolute inset-0 bg-slate-950/80 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col items-center justify-center z-10 pointer-events-none ${isCompact ? 'p-2 gap-1.5' : 'p-4 gap-3'
            }`}>
            {!isInLibrary ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleAddMedia(tmdbId, displayType);
                }}
                className={`bg-cyan-500 hover:bg-cyan-400 text-slate-950 w-full rounded-lg font-bold flex items-center justify-center shadow-lg pointer-events-auto ${isCompact ? 'py-1 px-1 text-xs gap-1' : 'py-1.5 px-2 text-sm gap-1.5'
                  }`}
              >
                <Plus className={`${isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} flex-shrink-0`} /> Add {isCompact ? '' : (displayType === 'movie' ? 'Movie' : 'Show')}
              </button>
            ) : (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const libraryId = libItem?.id || libraryItems.get(tmdbId) || libraryItems.get(Number(tmdbId)) || libraryItems.get(String(tmdbId));
                  if (libraryId) {
                    navigate(displayType === 'movie' ? `/movies/${libraryId}` : `/shows/${libraryId}`);
                  }
                }}
                className={`${isMissing
                  ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 border-amber-500/30'
                  : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 border-emerald-500/30'
                  } transition-colors border w-full rounded-lg font-bold flex items-center justify-center shadow-lg cursor-pointer pointer-events-auto ${isCompact ? 'py-1 px-1 text-xs gap-1' : 'py-1.5 px-2 text-sm gap-1.5'
                  }`}
                title={isMissing
                  ? (displayType === 'show' && libItem?.missing_episodes > 0
                    ? `In Library (${libItem.missing_episodes} Missing Episode${libItem.missing_episodes > 1 ? 's' : ''})`
                    : 'In Library (Missing)')
                  : 'In Library'}
              >
                {isMissing ? (
                  <AlertCircle className={`${isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} flex-shrink-0`} />
                ) : (
                  <CheckCircle2 className={`${isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} flex-shrink-0`} />
                )}
                <span>In Library</span>
              </button>
            )}
          </div>
        </div>
        <div className={`${isCompact ? 'p-1.5 sm:p-2' : 'px-2.5 py-2 sm:px-3 sm:py-2.5'} w-full flex-1 flex flex-col justify-between relative z-20 bg-gradient-to-b from-slate-800/95 to-slate-900/95 border-t border-white/10 group-hover:border-cyan-500/30 transition-colors`}>
          <h3
            className={`font-semibold ${isCompact ? 'text-[11px] sm:text-xs leading-snug' : 'text-xs sm:text-sm'} text-slate-100 group-hover:text-cyan-400 transition-colors truncate tracking-wide`}
            title={releaseYear && releaseYear !== 'Unknown' ? `${title} (${releaseYear})` : title}
          >
            {title}
          </h3>
          <div className={`flex items-center justify-between gap-2 ${isCompact ? 'mt-0.5' : 'mt-1'}`}>
            <span className={`${isCompact ? 'text-[10px]' : 'text-[11px] sm:text-xs'} text-slate-400 font-medium tabular-nums`}>
              {releaseYear && releaseYear !== 'Unknown' ? releaseYear : ''}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const isDiscovering = !query;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2 sm:gap-3 !mb-0">
            <SearchIcon className="w-6 h-6 sm:w-8 sm:h-8 text-cyan-400 shrink-0" />
            <span className="truncate">Discover</span>
          </h1>
          <p className="text-xs sm:text-base text-slate-400 mt-0.5 sm:mt-1 hidden sm:block !mb-0">
            Search and add new media to your library.
          </p>
        </div>

        {/* Mode Toggle, Poster Size Slider & Options */}
        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0 flex-wrap">
          {/* Poster resize slider (desktop) */}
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

          <div className="relative flex items-center bg-[#101e31] p-1 rounded-xl border border-[#1c2d46] shadow-inner select-none">
            <button
              type="button"
              onClick={() => setMode('movies')}
              className={`relative flex items-center justify-center gap-2.5 px-4 sm:px-5 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors duration-150 ${mode === 'movies' ? 'text-slate-950 font-bold' : 'text-slate-100 hover:text-white'
                }`}
            >
              {mode === 'movies' && (
                <motion.div
                  layoutId="discover-mode-slider"
                  className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                />
              )}
              <Film className={`relative z-10 w-4 h-4 sm:w-[18px] sm:h-[18px] shrink-0 transition-colors duration-150 ${mode === 'movies' ? 'text-slate-950' : 'text-slate-100'}`} />
              <span className="relative z-10 hidden sm:inline">Movies</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('shows')}
              className={`relative flex items-center justify-center gap-2.5 px-4 sm:px-5 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors duration-150 ${mode === 'shows' ? 'text-slate-950 font-bold' : 'text-slate-100 hover:text-white'
                }`}
            >
              {mode === 'shows' && (
                <motion.div
                  layoutId="discover-mode-slider"
                  className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                />
              )}
              <Tv className={`relative z-10 w-4 h-4 sm:w-[18px] sm:h-[18px] shrink-0 transition-colors duration-150 ${mode === 'shows' ? 'text-slate-950' : 'text-slate-100'}`} />
              <span className="relative z-10 hidden sm:inline">TV Shows</span>
            </button>
          </div>

          {/* Row visibility options */}
          {isDiscovering && !loading && (
            <div ref={rowsMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setRowsMenuOpen(!rowsMenuOpen)}
                className={`h-10 w-10 flex items-center justify-center rounded-xl border transition-colors shadow-sm ${rowsMenuOpen || ROW_KEYS.some(k => (k !== 'upcoming' || mode === 'movies') && visibleRows[k] === false)
                  ? 'bg-[#0d2b51] text-[#e7ecf6] border-[#1b4273]'
                  : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-slate-600 hover:text-white'
                  }`}
                title="Toggle visible rows"
                aria-label="Toggle visible rows"
              >
                <ListFilter className={`w-5 h-5 transition-colors ${rowsMenuOpen || ROW_KEYS.some(k => (k !== 'upcoming' || mode === 'movies') && visibleRows[k] === false)
                  ? 'text-cyan-400'
                  : 'text-slate-400'
                  }`} />
              </button>
              {rowsMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-52 max-w-[calc(100vw-1rem)] bg-[#0e1a2b] border border-[#1c2d46] rounded-xl shadow-xl shadow-black/50 z-[60] py-1.5 overflow-hidden">
                  <div className="px-3.5 py-1.5 border-b border-[#1c2d46] text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    Visible Rows
                  </div>
                  <div className="flex flex-col">
                    {ROW_KEYS.filter(k => k !== 'upcoming' || mode === 'movies').map(key => {
                      const isSelected = !!visibleRows[key];
                      return (
                        <label
                          key={key}
                          className={`w-full text-left px-3.5 py-2 text-sm flex items-center justify-between transition-colors cursor-pointer ${isSelected
                            ? 'bg-[#0d2b51]/60 text-white font-medium'
                            : 'text-slate-300 hover:bg-[#16273d] hover:text-white'
                            }`}
                          onClick={(e) => {
                            e.preventDefault();
                            setVisibleRows(prev => ({ ...prev, [key]: !prev[key] }));
                          }}
                        >
                          <div className="flex items-center gap-2.5">
                            <div
                              className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${isSelected
                                ? 'bg-[#0d2b51] border-[#1b4273]'
                                : 'bg-slate-900 border-slate-700/80'
                                }`}
                            >
                              {isSelected && <Check className="w-3 h-3 text-[#e7ecf6]" />}
                            </div>
                            <span className="truncate">{ROW_LABELS[key]}</span>
                          </div>
                          <input
                            type="checkbox"
                            className="hidden"
                            checked={isSelected}
                            onChange={() => { }}
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Mobile secondary bar: poster resize slider */}
      <div className="flex sm:hidden items-center justify-end gap-3 px-0.5 pt-0.5">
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
      </div>



      {error && (
        <InlineError message={error} />
      )}

      {isDiscovering && !error && (
        <div className="mt-2 relative min-h-[calc(100vh-200px)]">
          <div className="space-y-4">
            {visibleRows.recent && <MediaRow title="Recently Added" items={recentResults} badgeText="From your library" posterSize={posterSize} renderMediaCard={renderMediaCard} />}
            {visibleRows.trending && <MediaRow title="Trending Right Now" items={trendingResults} badgeText="Powered by TMDB" isTrending={true} posterSize={posterSize} renderMediaCard={renderMediaCard} />}
            {visibleRows.upcoming && (
              <MediaRow
                title={mode === 'movies' ? "In Cinemas & Upcoming" : "Upcoming Shows"}
                items={upcomingResults.filter(item => {
                  const tmdbId = item.tmdb_id || item.id;
                  const libItem = tmdbId ? (libraryDetailsMap.get(tmdbId) || libraryDetailsMap.get(Number(tmdbId)) || libraryDetailsMap.get(String(tmdbId))) : null;
                  const isItemDownloaded = Boolean(
                    (libItem && libItem.isDownloaded) ||
                    (tmdbId && (downloadedSet.has(tmdbId) || downloadedSet.has(Number(tmdbId)) || downloadedSet.has(String(tmdbId))))
                  );
                  return !isItemDownloaded;
                })}
                badgeText="Powered by TMDB"
                posterSize={posterSize}
                renderMediaCard={(item, isTrending, isGrid) => renderMediaCard(item, isTrending, isGrid, true)}
              />
            )}
            {visibleRows.recommended && (
              <MediaRow
                title="Recommended For You"
                items={recommendedResults}
                badgeText="Powered by TMDB"
                posterSize={posterSize}
                renderMediaCard={renderMediaCard}
                onRefresh={handleRefreshRecommended}
                isRefreshing={refreshingRecommended}
              />
            )}
          </div>
        </div>
      )}

      {!isDiscovering && (loading || isTyping) && (
        <div className="mt-16 flex flex-col items-center justify-center text-slate-500 min-h-[50vh]">
          <div className="w-8 h-8 border-2 border-cyan-500/50 border-t-cyan-400 rounded-full animate-spin mb-4" />
          <p className="text-sm font-medium">Searching...</p>
        </div>
      )}

      {!isDiscovering && results.length > 0 && !(loading || isTyping) && (
        <div className="mt-8 min-h-[50vh]">
          <h2 className="text-base sm:text-lg font-bold text-slate-100 mb-4">
            Search Results
          </h2>
          <div
            className="dashboard-poster-grid gap-2 sm:gap-4 relative"
            style={{ '--poster-size': `${posterSize}px` }}
          >
            {results.map((item) => renderMediaCard(item, false, true))}
          </div>
        </div>
      )}

      {!isDiscovering && results.length === 0 && !loading && !isTyping && !error && (
        <div className="mt-16 flex flex-col items-center justify-center text-slate-500 min-h-[50vh]">
          <SearchIcon className="w-16 h-16 mb-4 text-slate-600/50" />
          <p className="text-xl font-medium text-slate-400">No results found for "{query}"</p>
          <p className="text-sm mt-2 text-slate-500">Try adjusting your search terms</p>
        </div>
      )}

      <MediaDetailsModal
        isOpen={!!selectedMediaId}
        onClose={() => setSelectedMediaId(null)}
        mediaId={selectedMediaId}
        mediaType={selectedMediaType}
        isInLibrary={Boolean(selectedMediaId && (libraryItems.has(selectedMediaId) || libraryItems.has(Number(selectedMediaId)) || libraryItems.has(String(selectedMediaId))))}
        libraryId={selectedMediaId ? (libraryItems.get(selectedMediaId) || libraryItems.get(Number(selectedMediaId)) || libraryItems.get(String(selectedMediaId))) : null}
        mode={modalAction}
        onAdded={(tmdbId, details, createdItem) => {
          const numericTmdbId = Number(tmdbId || details?.id);
          const dbId = createdItem?.id || numericTmdbId;
          const itemType = (selectedMediaType === 'tv' || selectedMediaType === 'show' || details?.media_type === 'tv') ? 'show' : 'movie';
          const newDetails = {
            id: dbId,
            tmdb_id: numericTmdbId,
            title: createdItem?.title || details?.title || details?.name,
            monitored: createdItem?.monitored !== 0 && createdItem?.monitored !== false,
            status: createdItem?.status || 'monitored',
            release_date: createdItem?.release_date || (details?.release_date || details?.first_air_date),
            year: createdItem?.year || (details?.release_date || details?.first_air_date || '').split('-')[0],
            isDownloaded: createdItem?.status === 'downloaded' || Boolean(createdItem?.file_path),
            season_count: createdItem?.season_count || 0,
            missing_episodes: createdItem?.missing_episodes || (itemType === 'show' ? 1 : 0),
            downloaded_episodes: createdItem?.downloaded_episodes || 0,
            downloading_episodes: 0,
          };

          // 1. Immediately mark as in library so cards instantly switch to "In Library"
          setLibraryItems(prev => {
            const next = new Map(prev);
            next.set(numericTmdbId, dbId);
            next.set(String(numericTmdbId), dbId);
            return next;
          });

          setLibraryDetailsMap(prev => {
            const next = new Map(prev);
            next.set(numericTmdbId, newDetails);
            next.set(String(numericTmdbId), newDetails);
            return next;
          });

          if (newDetails.isDownloaded) {
            setDownloadedSet(prev => {
              const next = new Set(prev);
              next.add(numericTmdbId);
              next.add(String(numericTmdbId));
              return next;
            });
          }

          // 2. Prepend immediately to Recently Added
          if (details) {
            const newItem = {
              id: numericTmdbId,
              tmdb_id: numericTmdbId,
              media_type: itemType === 'show' ? 'tv' : 'movie',
              title: details.title || details.name,
              name: details.title || details.name,
              poster_path: details.poster_path,
              vote_average: details.vote_average || 0,
              rating: details.vote_average || 0,
              year: details.release_date ? parseInt(details.release_date.split('-')[0]) : (details.first_air_date ? parseInt(details.first_air_date.split('-')[0]) : null),
              release_date: details.release_date || '',
              first_air_date: details.first_air_date || '',
              overview: details.overview || '',
            };

            setRecentResults(prev => [
              newItem,
              ...prev.filter(x => (x.tmdb_id || x.id) !== numericTmdbId)
            ].slice(0, 20));

            // Keep the cache for this mode in sync so clearing search doesn't revert to stale data
            if (cachedDiscover[mode]) {
              cachedDiscover[mode].recent = [
                newItem,
                ...(cachedDiscover[mode].recent || []).filter(x => (x.tmdb_id || x.id) !== numericTmdbId)
              ].slice(0, 20);
              if (cachedDiscover[mode].libraryIds) {
                cachedDiscover[mode].libraryIds.set(numericTmdbId, dbId);
                cachedDiscover[mode].libraryIds.set(String(numericTmdbId), dbId);
              }
              if (cachedDiscover[mode].detailsMap) {
                cachedDiscover[mode].detailsMap.set(numericTmdbId, newDetails);
                cachedDiscover[mode].detailsMap.set(String(numericTmdbId), newDetails);
              }
              if (newDetails.isDownloaded && cachedDiscover[mode].downloadedIds) {
                cachedDiscover[mode].downloadedIds.add(numericTmdbId);
                cachedDiscover[mode].downloadedIds.add(String(numericTmdbId));
              }
            }
          }

          // 3. Invalidate global module caches
          setCachedMovies(null);
          setCachedShows(null);
          invalidateLibraryIndex();

          // 4. Background refresh
          fetchLibrary();
        }}
      />
    </div>
  );
}
