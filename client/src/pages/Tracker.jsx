import { useState, useEffect, useRef, useMemo } from 'react';
import { AnimatedUpNextCard } from '../components/tracker/AnimatedUpNextCard';
import { ThisWeekCard } from '../components/tracker/ThisWeekCard';
import { useNavigate } from 'react-router-dom';
import api from '../lib/api';
import useWebSocket from '../lib/useWebSocket';
import { cachedTracker, setCachedTracker } from '../lib/libraryCache';
import toast from 'react-hot-toast';
import { 
  Clock, Film, Tv, Play, Pause, ChevronRight, ChevronLeft, Trash2, Undo2, 
  Calendar, CheckCircle2, TrendingUp
} from 'lucide-react';
import { tmdbImgUrl, posterUrl } from '../lib/posterUrl';
import { withServerUrl } from '../lib/serverUrl';
import { formatRuntime } from '../lib/format';
import StickyBar from '../components/shared/StickyBar';
import LoadingState from '../components/shared/LoadingState';
import { useStickyBar } from '../lib/useStickyBar';

const tmdbCardCache = new Map();

const useCarouselNav = (ref, contentKey) => {
  const [nav, setNav] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft < max - 1;
      setNav((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [ref, contentKey]);
  return nav;
};

const TimelineHistoryCard = ({ item, handleMarkUnwatched, handleDeleteHistory }) => {
  const navigate = useNavigate();
  const isMovie = item.type === 'movie';
  const resolvedTitle = isMovie ? item.movie_title : item.show_title;
  const resolvedPoster = isMovie ? item.movie_poster : item.show_poster;
  const [localTitle, setLocalTitle] = useState(resolvedTitle);
  const [localPoster, setLocalPoster] = useState(resolvedPoster);
  const [imgError, setImgError] = useState(false);

  const primaryPosterSrc = useMemo(() => {
    const p = localPoster;
    if (p && p.startsWith('/api')) return withServerUrl(p);
    const mediaType = isMovie ? 'movies' : 'shows';
    if (item.tmdb_id) return posterUrl(mediaType, item.tmdb_id, p);
    return p ? tmdbImgUrl(p, 'w200') : null;
  }, [localPoster, isMovie, item.tmdb_id]);

  const [imgSrc, setImgSrc] = useState(primaryPosterSrc);

  useEffect(() => {
    const title = isMovie ? item.movie_title : item.show_title;
    const poster = isMovie ? item.movie_poster : item.show_poster;
    setLocalTitle(title);
    setLocalPoster(poster);
    setImgError(false);
  }, [item.movie_title, item.show_title, item.movie_poster, item.show_poster, isMovie]);

  useEffect(() => {
    setImgSrc(primaryPosterSrc);
    setImgError(false);
  }, [primaryPosterSrc]);

  useEffect(() => {
    if ((!localTitle || !localPoster) && item.tmdb_id) {
      const cacheKey = `${isMovie ? 'movie' : 'show'}:${item.tmdb_id}`;
      if (tmdbCardCache.has(cacheKey)) {
        tmdbCardCache.get(cacheKey).then((data) => {
          if (data) {
            if (!localTitle && data.title) setLocalTitle(data.title);
            if (!localPoster && data.poster) setLocalPoster(data.poster);
          }
        });
        return;
      }

      const fetchPromise = api.get(`/tmdb/${isMovie ? 'movie' : 'show'}/${item.tmdb_id}`)
        .then((res) => {
          if (res.data && res.data.data) {
            return {
              title: isMovie ? res.data.data.title : res.data.data.name,
              poster: res.data.data.poster_path
            };
          }
          return null;
        })
        .catch(() => null);

      tmdbCardCache.set(cacheKey, fetchPromise);
      fetchPromise.then((data) => {
        if (data) {
          if (!localTitle && data.title) setLocalTitle(data.title);
          if (!localPoster && data.poster) setLocalPoster(data.poster);
        }
      });
    }
  }, [item.tmdb_id, isMovie, localTitle, localPoster]);

  const handlePosterError = () => {
    const fallback = localPoster && !localPoster.startsWith('/api') ? tmdbImgUrl(localPoster, 'w200') : null;
    if (fallback && imgSrc !== fallback) {
      setImgSrc(fallback);
    } else {
      setImgError(true);
    }
  };

  const handleTitleClick = (e) => {
    e.stopPropagation();
    if (isMovie && item.movie_id) {
      navigate(`/movies/${item.movie_id}`);
    } else if (!isMovie && item.show_id) {
      navigate(`/shows/${item.show_id}`);
    } else if (item.tmdb_id) {
      navigate(`/${isMovie ? 'movies' : 'shows'}/${item.tmdb_id}`);
    }
  };

  const title = localTitle || `${isMovie ? 'Movie' : 'Show'} (TMDB: ${item.tmdb_id})`;
  const runtimeMin = item.history_runtime || item.movie_runtime || item.ep_runtime;
  const quality = item.movie_quality || item.ep_quality;
  const hdr = item.movie_hdr || item.ep_hdr;

  const groupedList = item._groupedItems || [item];
  const isMultiEp = !isMovie && groupedList.length > 1;
  const epNumbers = groupedList
    .map((g) => Number(g.episode_number))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  const seasonLabel = `S${String(item.season_number || 1).padStart(2, '0')}`;
  const epRangeLabel = isMultiEp && epNumbers.length >= 2
    ? `${seasonLabel} E${String(epNumbers[0]).padStart(2, '0')} – E${String(epNumbers[epNumbers.length - 1]).padStart(2, '0')}`
    : `${seasonLabel} E${String(item.episode_number || 1).padStart(2, '0')}`;

  return (
    <div className="relative group px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl bg-[#0b1322]/85 border border-white/10 hover:border-cyan-500/30 transition-colors duration-200 flex gap-3.5 items-center overflow-hidden">
      {/* Left colored accent bar */}
      <div
        className={`w-1 self-stretch -my-3 -ml-3.5 sm:-ml-4 shrink-0 ${
          isMovie ? 'bg-cyan-500' : 'bg-indigo-500'
        }`}
        aria-hidden="true"
      />

      {/* Thumbnail */}
      <div
        onClick={handleTitleClick}
        className="relative w-12 h-12 sm:w-14 sm:h-14 bg-slate-950 rounded-xl overflow-hidden shrink-0 cursor-pointer border border-white/10 group/poster"
      >
        {imgSrc && !imgError ? (
          <img
            src={imgSrc}
            alt={title}
            loading="lazy"
            decoding="async"
            onError={handlePosterError}
            className="w-full h-full object-cover group-hover/poster:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-600">
            {isMovie ? <Film className="w-5 h-5" /> : <Tv className="w-5 h-5" />}
          </div>
        )}
      </div>

      {/* Card Body */}
      <div className="flex-1 min-w-0 space-y-0.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-md border leading-none ${
            isMovie
              ? 'text-cyan-400 bg-cyan-500/10 border-cyan-500/20'
              : 'text-indigo-300 bg-indigo-500/15 border-indigo-500/25'
          }`}>
            {isMovie ? 'Movie' : 'Episode'}
          </span>
          {quality && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-[#101e31] text-slate-300 border border-[#1c2d46] leading-none">
              {quality}
            </span>
          )}
          {hdr && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-400 border border-amber-500/20 leading-none">
              {hdr}
            </span>
          )}
        </div>

        <h3
          onClick={handleTitleClick}
          className="text-slate-100 font-bold text-sm sm:text-[15px] truncate cursor-pointer hover:text-cyan-400 transition-colors leading-snug pt-0.5"
          title={title}
        >
          {title}
        </h3>

        <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
          {!isMovie && (item.season_number !== null && item.season_number !== undefined || item.episode_number !== null && item.episode_number !== undefined) && (
            <span>{epRangeLabel}</span>
          )}
          {!isMovie && runtimeMin && <span className="text-slate-600">•</span>}
          {runtimeMin && (
            <span className="text-slate-400">
              {formatRuntime(runtimeMin)}{isMultiEp ? ' each' : ''}
            </span>
          )}
        </div>
      </div>

      {/* Right-side status & actions */}
      <div className="shrink-0 flex items-center gap-3 sm:gap-4">
        <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold text-xs" title="Watched">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Watched</span>
        </span>

        <div className="h-7 w-px bg-white/10 hidden sm:block" />

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => handleMarkUnwatched(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center bg-[#101e31] hover:bg-amber-500/15 text-slate-400 hover:text-amber-300 border border-[#1c2d46] hover:border-amber-500/30 transition-all cursor-pointer"
            title={isMultiEp ? `Mark ${groupedList.length} episodes unwatched` : 'Mark unwatched'}
            aria-label="Mark unwatched"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => handleDeleteHistory(groupedList.map((g) => g.history_id))}
            className="w-8 h-8 rounded-full flex items-center justify-center bg-[#101e31] hover:bg-rose-500/15 text-slate-400 hover:text-rose-400 border border-[#1c2d46] hover:border-rose-500/30 transition-all cursor-pointer"
            title={isMultiEp ? `Remove ${groupedList.length} entries from history` : 'Remove from history'}
            aria-label="Remove from history"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

const Tracker = () => {
  const { headerRef, stickyVisible } = useStickyBar();
  const navigate = useNavigate();
  const { onEvent } = useWebSocket();
  const [stats, setStats] = useState(() => cachedTracker?.stats || null);
  const [liveSession, setLiveSession] = useState(() => cachedTracker?.liveSession || null);
  const [history, setHistory] = useState(() => cachedTracker?.history || []);
  const [upNextEpisodes, setUpNextEpisodes] = useState(() => cachedTracker?.upNextEpisodes || []);
  const [thisWeekEpisodes, setThisWeekEpisodes] = useState(() => cachedTracker?.thisWeekEpisodes || []);
  const [loading, setLoading] = useState(() => !cachedTracker);
  const [error, setError] = useState(null);
  
  const scrollRef = useRef(null);
  const weekScrollRef = useRef(null);
  const settingsRef = useRef(null);
  const upNextNav = useCarouselNav(scrollRef, `${upNextEpisodes.length}:${loading}:${Boolean(error)}`);
  const weekNav = useCarouselNav(weekScrollRef, `${thisWeekEpisodes.length}:${loading}:${Boolean(error)}`);

  useEffect(() => {
    api.get('/settings')
      .then(res => { settingsRef.current = res.data?.data || {}; })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const cleanup = onEvent((data) => {
      if (data.type === 'WATCHERS_UPDATE' && Array.isArray(data.sessions)) {
        const autoWatchUser = settingsRef.current?.autoWatchUser || '';
        const authUsername = settingsRef.current?.authUsername || '';

        let active = null;
        if (autoWatchUser && autoWatchUser.trim() !== '') {
          if (autoWatchUser.trim() === '*') {
            active = data.sessions[0] || null;
          } else {
            const allowed = autoWatchUser.split(',').map(u => u.trim().toLowerCase());
            active = data.sessions.find(s => s.user && allowed.includes(s.user.trim().toLowerCase())) || null;
          }
        } else if (authUsername && authUsername.trim() !== '') {
          active = data.sessions.find(s => s.user && s.user.trim().toLowerCase() === authUsername.trim().toLowerCase()) || null;
        } else {
          const currentUsername = (settingsRef.current?.authUsername || settingsRef.current?.username || '').trim().toLowerCase();
          if (currentUsername) {
            active = data.sessions.find(s => s.user && s.user.trim().toLowerCase() === currentUsername) || null;
          }
        }
        setLiveSession(active);
      }
    });
    return () => cleanup();
  }, [onEvent]);

  const scrollContainer = (dir) => {
    if (scrollRef.current) {
      const cardWidth = scrollRef.current.firstElementChild?.offsetWidth || 200;
      const gap = window.innerWidth < 640 ? 12 : 16;
      const amount = cardWidth + gap;
      scrollRef.current.scrollBy({ left: dir === 'left' ? -amount : amount, behavior: 'smooth' });
    }
  };

  const scrollContainerWeek = (dir) => {
    if (weekScrollRef.current) {
      const cardWidth = weekScrollRef.current.firstElementChild?.offsetWidth || 200;
      const gap = window.innerWidth < 640 ? 12 : 16;
      const amount = cardWidth + gap;
      weekScrollRef.current.scrollBy({ left: dir === 'left' ? -amount : amount, behavior: 'smooth' });
    }
  };

  const fetchData = async (isInitial = false) => {
    try {
      if (isInitial) setLoading(true);
      const [statsRes, historyRes, upNextRes, thisWeekRes] = await Promise.all([
        api.get('/tracker/stats', { params: { _t: Date.now() } }),
        api.get('/tracker/history', { params: { limit: 40, _t: Date.now() } }),
        api.get('/tracker/up-next', { params: { _t: Date.now() } }),
        api.get('/tracker/this-week', { params: { _t: Date.now() } })
      ]);

      const nextStats = statsRes.data.stats;
      const nextLive = nextStats?.now_watching || null;
      const nextHistory = historyRes.data.history;
      const nextUpNext = [
        ...(upNextRes.data.movies || []).map(m => ({ ...m, _type: 'movie' })),
        ...(upNextRes.data.episodes || []).map(ep => ({ ...ep, _type: 'episode' }))
      ];
      const nextThisWeek = [
        ...(thisWeekRes.data.movies || []).map(m => ({ ...m, _type: 'movie', _date: m.release_date })),
        ...(thisWeekRes.data.episodes || []).map(ep => ({ ...ep, _type: 'episode', _date: ep.air_date }))
      ].sort((a, b) => (a._date || '').localeCompare(b._date || ''));

      setStats(nextStats);
      if (nextLive) setLiveSession(nextLive);
      setHistory(nextHistory);
      setUpNextEpisodes(nextUpNext);
      setThisWeekEpisodes(nextThisWeek);
      setCachedTracker({
        stats: nextStats,
        liveSession: nextLive,
        history: nextHistory,
        upNextEpisodes: nextUpNext,
        thisWeekEpisodes: nextThisWeek,
      });
      setError(null);
    } catch (err) {
      console.error('Failed to fetch tracker data', err);
      if (isInitial) setError('Failed to load tracking data.');
    } finally {
      if (isInitial) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(!cachedTracker);
  }, []);

  // Poll for stale flag set by show/movie detail pages when they toggle watched
  useEffect(() => {
    const interval = setInterval(() => {
      if (sessionStorage.getItem('tracker-stale')) {
        sessionStorage.removeItem('tracker-stale');
        fetchData();
      }
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  const handleMarkWatched = async (key, tmdbId, type, season, episode) => {
    try {
      await api.post('/tracker/mark-watched', { tmdbId, type, season, episode });
    } catch (err) {
      console.error('Failed to mark as watched', err);
      throw err;
    }
    await fetchData();
  };

  const handleDeleteHistory = async (historyIds) => {
    const ids = Array.isArray(historyIds) ? historyIds : [historyIds];
    try {
      await Promise.all(ids.map((id) => api.delete(`/tracker/history/${id}`)));
      const idSet = new Set(ids);
      setHistory(prev => prev.filter(item => !idSet.has(item.history_id)));
      toast.success('Removed from history');
      await fetchData();
    } catch (err) {
      console.error('Failed to delete history entry', err);
      toast.error('Failed to remove from history');
    }
  };

  const handleMarkUnwatched = async (item) => {
    const itemsToUnwatch = item._groupedItems || [item];
    try {
      await Promise.all(itemsToUnwatch.map((g) => api.post('/tracker/mark-unwatched', {
        tmdbId: g.tmdb_id,
        type: g.type,
        season: g.season_number,
        episode: g.episode_number
      })));
      const idSet = new Set(itemsToUnwatch.map((g) => g.history_id));
      setHistory(prev => prev.filter(h => !idSet.has(h.history_id)));
      toast.success('Marked as unwatched');
      await fetchData();
    } catch (err) {
      console.error('Failed to mark unwatched', err);
      toast.error('Failed to mark as unwatched');
    }
  };

  const handleDismissUpNext = async (itemKey, item, type) => {
    try {
      setUpNextEpisodes(prev => prev.filter(ep => {
        const key = ep._type === 'episode' ? `ep-${ep.episode_id}` : `movie-${ep.id}`;
        return key !== itemKey;
      }));
      await api.post('/tracker/dismiss', {
        id: type === 'episode' ? item.episode_id : item.id,
        tmdbId: item.tmdb_id,
        type: type,
        season: item.season_number,
        episode: item.episode_number
      });
      api.get('/tracker/stats').then(res => setStats(res.data.stats)).catch(() => {});
    } catch (err) {
      console.error('Failed to dismiss up next item', err);
      toast.error('Failed to remove from Continue Watching');
      fetchData();
    }
  };

  // Group history chronologically by day with summaries
  const groupedHistory = useMemo(() => {
    const todayStr = new Date().toLocaleDateString('en-CA');
    const yesterdayStr = new Date(Date.now() - 86400000).toLocaleDateString('en-CA');

    const groups = {};

    history.forEach(item => {
      if (!item.watched_at) return;
      const dateObj = new Date(item.watched_at);
      const dStr = dateObj.toLocaleDateString('en-CA');

      let label = dateObj.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
      if (dStr === todayStr) label = 'Today';
      else if (dStr === yesterdayStr) label = 'Yesterday';

      if (!groups[label]) {
        groups[label] = {
          dateStr: dStr,
          items: [],
          totalMinutes: 0,
          moviesCount: 0,
          episodesCount: 0
        };
      }

      groups[label].items.push(item);
      const min = item.history_runtime || item.movie_runtime || item.ep_runtime || (item.type === 'movie' ? 100 : 45);
      groups[label].totalMinutes += min;
      if (item.type === 'movie') groups[label].moviesCount++;
      else groups[label].episodesCount++;
    });

    return groups;
  }, [history]);

  // Real 7-day watch activity sparkline from history
  const sparkline = useMemo(() => {
    const days = 7;
    const buckets = new Array(days).fill(0);
    const dayKeys = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      dayKeys.push(d.toLocaleDateString('en-CA'));
    }

    (history || []).forEach((item) => {
      if (!item.watched_at) return;
      const dStr = new Date(item.watched_at).toLocaleDateString('en-CA');
      const idx = dayKeys.indexOf(dStr);
      if (idx === -1) return;
      const min = item.history_runtime || item.movie_runtime || item.ep_runtime || (item.type === 'movie' ? 100 : 45);
      buckets[idx] += min;
    });

    const maxVal = Math.max(...buckets, 1);
    const totalMinutes = buckets.reduce((a, b) => a + b, 0);
    const pts = buckets.map((val, i) => {
      const x = 2 + (i / (days - 1)) * 156;
      const y = totalMinutes === 0 ? 35 : 35 - (val / maxVal) * 30;
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    });

    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    const areaPath = `${linePath} L 158 39 L 2 39 Z`;
    return { linePath, areaPath, totalMinutes, pts };
  }, [history]);

  if (loading && !stats) {
    return <LoadingState className="w-full min-h-[50vh] py-24" />;
  }

  if (error) {
    return <div className="text-red-400 p-8 text-center bg-red-500/10 rounded-2xl border border-red-500/20 max-w-xl mx-auto my-12">{error}</div>;
  }

  const currently = stats?.currently_watching;
  const activeWatching = liveSession || stats?.now_watching;
  const thisWeekCombined = thisWeekEpisodes || [];

  return (
    <div className="w-full space-y-6 sm:space-y-8 md:space-y-10 pb-12 sm:pb-16 animate-in fade-in duration-500">
      <StickyBar visible={stickyVisible} />
      
      {/* ── HERO HEADER ── */}
      <div ref={headerRef} className="glass-panel relative rounded-2xl overflow-hidden border border-white/10 p-4 sm:p-6 shadow-xl">
        {/* Subtle top highlight */}
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/30 to-transparent pointer-events-none z-20" />

        {/* Cinematic faded backdrop from Now Watching / Latest Watch */}
        {(activeWatching?.backdrop || activeWatching?.poster || currently?.backdrop || currently?.poster) && (() => {
          const heroSource = activeWatching?.backdrop || currently?.backdrop || activeWatching?.poster || currently?.poster;
          const heroItem = activeWatching || currently;
          const heroSrc = heroSource?.startsWith('/api')
            ? withServerUrl(heroSource)
            : (heroItem?.tmdb_id
              ? posterUrl(heroItem.type === 'movie' ? 'movies' : 'shows', heroItem.tmdb_id, heroSource)
              : tmdbImgUrl(heroSource, 'w1280'));
          return (
            <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden">
              <img
                src={heroSrc}
                alt=""
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                className="w-full h-full object-cover object-center opacity-35 blur-sm scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-slate-950 via-slate-950/85 to-slate-950/35" />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-transparent to-slate-950/40" />
            </div>
          );
        })()}
        
        <div className="relative z-10 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-xl sm:text-2xl font-black text-slate-100 tracking-tight flex items-center gap-2.5">
              <Tv className="w-5 h-5 sm:w-6 sm:h-6 text-cyan-400" /> Watch Tracker
            </h1>
            <p className="text-slate-300 text-xs sm:text-sm font-medium">
              <span className="text-cyan-400 font-bold">
                {stats?.total_days || '0'} days ({stats?.total_hours || '0'} hours)
              </span>{' '}
              of content watched
            </p>
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pt-1">
              <span className="inline-flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg bg-[#0d1626]/90 border border-white/10 text-[10px] sm:text-xs font-semibold text-slate-200 shadow-sm tabular-nums min-w-0">
                <Film className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{(stats?.movies?.count || 0).toLocaleString()} Movies</span>
              </span>
              <span className="inline-flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg bg-[#0d1626]/90 border border-white/10 text-[10px] sm:text-xs font-semibold text-slate-200 shadow-sm tabular-nums min-w-0">
                <TrendingUp className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{(stats?.shows?.count || 0).toLocaleString()} Shows</span>
              </span>
              <span className="inline-flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg bg-[#0d1626]/90 border border-white/10 text-[10px] sm:text-xs font-semibold text-slate-200 shadow-sm tabular-nums min-w-0">
                <Tv className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{(stats?.episodes?.count || 0).toLocaleString()} Episodes</span>
              </span>
            </div>
          </div>

          {/* 7-Day Activity Sparkline (fills middle space on wide desktop) */}
          <div
            className="hidden xl:flex flex-1 min-w-[180px] max-w-[300px] flex-col justify-between gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#0d1626]/75 border border-white/10 backdrop-blur-md shadow-inner"
            title={`Last 7 days: ${formatRuntime(sparkline.totalMinutes) || '0m'} watched`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-400 uppercase tracking-wider">7-Day Activity</span>
              <span className="font-bold text-cyan-400">{formatRuntime(sparkline.totalMinutes) || '0m'}</span>
            </div>
            <svg className="w-full h-10 text-cyan-400" viewBox="0 0 160 40" preserveAspectRatio="none" fill="none">
              <defs>
                <linearGradient id="trackerSparkGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={sparkline.areaPath} fill="url(#trackerSparkGrad)" />
              <path d={sparkline.linePath} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>

          {/* Active Now Watching Panel or Latest Watch Panel */}
          {activeWatching ? (
            <div className="w-full lg:w-[340px] p-2.5 sm:p-3 rounded-xl bg-gradient-to-br from-slate-900/90 via-slate-950/80 to-slate-900/90 border border-slate-800/80 hover:border-slate-700/80 backdrop-blur-xl shadow-xl shadow-black/40 flex items-center gap-3 group relative overflow-hidden transition-colors duration-300">
              {/* Ambient radial glow */}
              <div 
                className={`absolute -right-10 -top-10 w-36 h-36 rounded-full blur-3xl pointer-events-none transition-opacity duration-500 opacity-40 group-hover:opacity-70 ${
                  activeWatching.state === 'paused' ? 'bg-amber-500/15' : 'bg-cyan-500/20'
                }`} 
              />
              <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent pointer-events-none" />

              <div 
                onClick={() => {
                  const isMovie = activeWatching.type === 'movie';
                  if (isMovie && activeWatching.media_id) navigate(`/movies/${activeWatching.media_id}`);
                  else if (!isMovie && activeWatching.media_id) navigate(`/shows/${activeWatching.media_id}`);
                  else if (activeWatching.tmdb_id) navigate(`/${isMovie ? 'movies' : 'shows'}/${activeWatching.tmdb_id}`);
                }}
                className="w-16 sm:w-[70px] aspect-[2/3] rounded-lg overflow-hidden bg-slate-950 shrink-0 border border-white/10 shadow-md shadow-black/70 cursor-pointer relative group/poster"
              >
                <div className="absolute inset-0 flex items-center justify-center text-cyan-400 bg-slate-900">
                  {activeWatching.type === 'movie' ? <Film className="w-5 h-5" /> : <Tv className="w-5 h-5" />}
                </div>
                {activeWatching.poster && (
                  <img 
                    src={activeWatching.poster.startsWith('/api') ? withServerUrl(activeWatching.poster) : tmdbImgUrl(activeWatching.poster, 'w200')} 
                    alt="" 
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    className="relative z-10 w-full h-full object-cover group-hover/poster:scale-105 transition-transform duration-300" 
                  />
                )}
                <div className="absolute bottom-1 right-1 p-1 rounded-md bg-black/70 backdrop-blur-xs border border-white/10 shadow-xs z-20">
                  {activeWatching.state === 'paused' ? (
                    <Pause className="w-2.5 h-2.5 text-amber-400 fill-amber-400" />
                  ) : (
                    <Play className="w-2.5 h-2.5 text-emerald-400 fill-emerald-400" />
                  )}
                </div>
              </div>

              <div className="flex-1 min-w-0 space-y-1 z-10">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`text-[9px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full flex items-center gap-1 border backdrop-blur-xs shadow-xs ${
                    activeWatching.state === 'paused'
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                  }`}>
                    {activeWatching.state === 'paused' ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    ) : (
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
                      </span>
                    )}
                    {activeWatching.state === 'paused' ? 'Paused' : 'Now Watching'}
                  </span>

                  {activeWatching.server && (
                    <span className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full border shadow-xs ${
                      activeWatching.server.toLowerCase().includes('plex')
                        ? 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                        : 'bg-white/5 text-slate-300 border-white/10'
                    }`}>
                      {activeWatching.server}
                    </span>
                  )}
                </div>

                <h3 
                  onClick={() => {
                    const isMovie = activeWatching.type === 'movie';
                    if (isMovie && activeWatching.media_id) navigate(`/movies/${activeWatching.media_id}`);
                    else if (!isMovie && activeWatching.media_id) navigate(`/shows/${activeWatching.media_id}`);
                    else if (activeWatching.tmdb_id) navigate(`/${isMovie ? 'movies' : 'shows'}/${activeWatching.tmdb_id}`);
                  }}
                  className="text-slate-100 font-bold text-xs sm:text-sm line-clamp-1 group-hover:text-cyan-300 transition-colors cursor-pointer leading-snug tracking-tight"
                  title={activeWatching.title}
                >
                  {activeWatching.title}
                </h3>

                {activeWatching.player && (
                  <div className="flex items-center gap-1.5 text-xs text-slate-400 truncate">
                    <Tv className="w-3.5 h-3.5 text-cyan-400/80 shrink-0" />
                    <span className="truncate">
                      Streaming on <span className="text-slate-200 font-medium">{activeWatching.player}</span>
                    </span>
                  </div>
                )}

                <div className="pt-1 space-y-1.5">
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-bold text-cyan-400 text-[11px] sm:text-xs">
                      {Math.round(activeWatching.progress || 0)}%
                    </span>
                    {activeWatching.eta && (
                      <span className="text-[11px] sm:text-xs text-slate-400 flex items-center gap-1 font-medium">
                        <Clock className="w-3 h-3 text-slate-500" />
                        ETA <span className="text-slate-200 font-semibold">{activeWatching.eta}</span>
                      </span>
                    )}
                  </div>
                  <div className="w-full h-1.5 sm:h-2 bg-slate-800/80 rounded-full overflow-hidden p-[0.5px] border border-white/5 shadow-inner">
                    <div 
                      className="h-full bg-gradient-to-r from-cyan-500 via-sky-400 to-emerald-400 rounded-full transition-all duration-500 shadow-[0_0_8px_rgba(6,182,212,0.4)]" 
                      style={{ width: `${Math.min(100, Math.max(0, activeWatching.progress || 0))}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : currently ? (
            <div className="w-full lg:w-[340px] p-2.5 sm:p-3 rounded-xl bg-gradient-to-br from-slate-900/90 via-slate-950/80 to-slate-900/90 border border-slate-800/80 hover:border-slate-700/80 backdrop-blur-xl shadow-xl shadow-black/40 flex items-center gap-3 group relative overflow-hidden transition-colors duration-300">
              <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent pointer-events-none" />
              <div 
                onClick={() => {
                  const isMovie = currently.type === 'movie';
                  if (isMovie && currently.movie_id) navigate(`/movies/${currently.movie_id}`);
                  else if (!isMovie && currently.show_id) navigate(`/shows/${currently.show_id}`);
                  else if (currently.tmdb_id) navigate(`/${isMovie ? 'movies' : 'shows'}/${currently.tmdb_id}`);
                }}
                className="w-16 sm:w-[70px] aspect-[2/3] rounded-lg overflow-hidden bg-slate-950 shrink-0 border border-white/10 shadow-md shadow-black/70 cursor-pointer relative group/poster"
              >
                <div className="absolute inset-0 flex items-center justify-center text-slate-600 bg-slate-900">
                  {currently.type === 'movie' ? <Film className="w-5 h-5" /> : <Tv className="w-5 h-5" />}
                </div>
                {(currently.poster || currently.tmdb_id) && (
                  <img 
                    src={currently.poster?.startsWith('/api')
                      ? withServerUrl(currently.poster)
                      : (currently.tmdb_id
                        ? posterUrl(currently.type === 'movie' ? 'movies' : 'shows', currently.tmdb_id, currently.poster)
                        : tmdbImgUrl(currently.poster, 'w200'))}
                    alt="" 
                    onError={(e) => {
                      const fallback = currently.poster && !currently.poster.startsWith('/api')
                        ? tmdbImgUrl(currently.poster, 'w200')
                        : null;
                      if (fallback && e.currentTarget.src !== fallback) {
                        e.currentTarget.src = fallback;
                      } else {
                        e.currentTarget.style.display = 'none';
                      }
                    }}
                    className="relative z-10 w-full h-full object-cover group-hover/poster:scale-105 transition-transform duration-300" 
                  />
                )}
              </div>
              <div className="flex-1 min-w-0 space-y-1">
                <span className="text-[9px] uppercase font-bold tracking-wider text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/25 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" /> Latest Watch
                </span>
                <h3 
                  onClick={() => {
                    const isMovie = currently.type === 'movie';
                    if (isMovie && currently.movie_id) navigate(`/movies/${currently.movie_id}`);
                    else if (!isMovie && currently.show_id) navigate(`/shows/${currently.show_id}`);
                    else if (currently.tmdb_id) navigate(`/${isMovie ? 'movies' : 'shows'}/${currently.tmdb_id}`);
                  }}
                  className="text-slate-100 font-bold text-xs sm:text-sm truncate group-hover:text-cyan-300 transition-colors cursor-pointer leading-snug tracking-tight"
                  title={currently.title}
                >
                  {currently.title}
                </h3>
                {currently.season && (
                  <p className="text-[11px] text-slate-400 font-medium truncate">
                    <span className="text-cyan-400 font-semibold">S{currently.season} E{currently.episode}</span>
                    {currently.episode_title ? ` · ${currently.episode_title}` : ''}
                  </p>
                )}
                <div className="pt-0.5 flex items-center gap-2">
                  <div className="flex-1 h-1.5 bg-slate-800/80 rounded-full overflow-hidden p-[0.5px] border border-white/5 shadow-inner">
                    <div 
                      className="h-full bg-gradient-to-r from-cyan-500 to-sky-400 rounded-full shadow-[0_0_8px_rgba(6,182,212,0.4)]" 
                      style={{ width: `${currently.progress ?? 100}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-slate-400 font-medium shrink-0 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-slate-500" />
                    {formatRuntime(currently.runtime) || `${currently.runtime}m`}
                  </span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* ── CONTINUE WATCHING / UP NEXT CAROUSEL ── */}
      {upNextEpisodes.length > 0 && (
        <div className="glass-panel rounded-2xl border border-white/10 p-4 sm:p-6">
          <div className="flex justify-between items-center pb-3 border-b border-white/10 mb-5">
            <div className="min-w-0 mr-2">
              <h2 className="text-lg sm:text-xl font-bold text-slate-100 flex items-center gap-2.5 tracking-tight">
                <span className="w-1.5 h-6 rounded-full bg-cyan-400 shrink-0" />
                Continue Watching
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1 hidden sm:block">Pick up right where you left off across your library</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button onClick={() => scrollContainer('left')} disabled={!upNextNav.left} className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 transition-all cursor-pointer disabled:text-slate-600 disabled:cursor-not-allowed disabled:hover:bg-slate-900/80 disabled:hover:text-slate-600 disabled:hover:border-slate-800">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button onClick={() => scrollContainer('right')} disabled={!upNextNav.right} className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 transition-all cursor-pointer disabled:text-slate-600 disabled:cursor-not-allowed disabled:hover:bg-slate-900/80 disabled:hover:text-slate-600 disabled:hover:border-slate-800">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="tracker-carousel flex gap-3 sm:gap-4 overflow-x-auto scrollbar-none pb-1 pt-1 snap-x snap-mandatory">
            {upNextEpisodes.map(ep => (
              <AnimatedUpNextCard 
                key={ep._type === 'episode' ? `up-ep-${ep.episode_id}` : `up-movie-${ep.id}`}
                item={ep}
                type={ep._type}
                onMarkWatched={handleMarkWatched}
                onDismiss={handleDismissUpNext}
              />
            ))}
          </div>
        </div>
      )}

      {/* ── NEXT 7 DAYS ── */}
      {thisWeekCombined.length > 0 && (
        <div className="glass-panel rounded-2xl border border-white/10 p-4 sm:p-6">
          <div className="flex justify-between items-center pb-3 border-b border-white/10 mb-5">
            <div className="min-w-0 mr-2">
              <h2 className="text-lg sm:text-xl font-bold text-slate-100 flex items-center gap-2.5 tracking-tight">
                <span className="w-1.5 h-6 rounded-full bg-cyan-400 shrink-0" />
                Next Up
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1 hidden sm:block">Upcoming releases in the next 30 days</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button onClick={() => scrollContainerWeek('left')} disabled={!weekNav.left} className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 transition-all cursor-pointer disabled:text-slate-600 disabled:cursor-not-allowed disabled:hover:bg-slate-900/80 disabled:hover:text-slate-600 disabled:hover:border-slate-800">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button onClick={() => scrollContainerWeek('right')} disabled={!weekNav.right} className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 transition-all cursor-pointer disabled:text-slate-600 disabled:cursor-not-allowed disabled:hover:bg-slate-900/80 disabled:hover:text-slate-600 disabled:hover:border-slate-800">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div ref={weekScrollRef} className="tracker-carousel flex gap-3 sm:gap-4 overflow-x-auto scrollbar-none pb-1 pt-1 snap-x snap-mandatory">
            {thisWeekCombined.map(item => (
              <ThisWeekCard
                key={item._type === 'episode' ? `wk-ep-${item.episode_id}` : `wk-movie-${item.id}`}
                item={item}
                type={item._type}
              />
            ))}
          </div>
        </div>
      )}

      {/* ── WATCH ACTIVITY FEED ── */}
      <div className="glass-panel rounded-2xl border border-white/10 p-4 sm:p-6">
        <div className="flex justify-between items-center pb-3 border-b border-white/10 mb-5">
          <div className="min-w-0">
            <h3 className="text-lg sm:text-xl font-bold text-slate-100 flex items-center gap-2.5 tracking-tight">
              <span className="w-1.5 h-6 rounded-full bg-cyan-400 shrink-0" />
              Watch Activity Feed
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 mt-1 hidden sm:block">Chronological activity stream of watched movies & episodes</p>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-sm">
            No watch activity recorded yet.
          </div>
        ) : (
        <div className="space-y-6">
          {Object.entries(groupedHistory).map(([groupTitle, groupData]) => {
            if (!groupData?.items || groupData.items.length === 0) return null;
            const { items, totalMinutes, moviesCount, episodesCount } = groupData;

            return (
              <div key={groupTitle} className="space-y-3">
                <div className="flex items-center gap-2 px-1">
                  <Calendar className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">{groupTitle}</span>
                  <span className="text-[11px] font-semibold text-slate-400 bg-[#101e31] border border-[#1c2d46] px-2.5 py-0.5 rounded-full tabular-nums">
                    {moviesCount > 0 && `${moviesCount} movie${moviesCount > 1 ? 's' : ''}`}
                    {moviesCount > 0 && episodesCount > 0 && ' · '}
                    {episodesCount > 0 && `${episodesCount} ep${episodesCount > 1 ? 's' : ''}`}
                    {totalMinutes > 0 && ` · ${formatRuntime(totalMinutes)}`}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {(() => {
                    const merged = [];
                    const epGroupMap = new Map();
                    for (const it of items) {
                      if (it.type !== 'movie' && it.tmdb_id && it.season_number !== null && it.season_number !== undefined) {
                        const k = `${it.tmdb_id}-s${it.season_number}`;
                        if (epGroupMap.has(k)) {
                          epGroupMap.get(k)._groupedItems.push(it);
                          continue;
                        }
                        const row = { ...it, _groupedItems: [it] };
                        epGroupMap.set(k, row);
                        merged.push(row);
                      } else {
                        merged.push(it);
                      }
                    }
                    return merged.map((item, idx) => (
                      <TimelineHistoryCard
                        key={item.history_id || idx}
                        item={item}
                        handleMarkUnwatched={handleMarkUnwatched}
                        handleDeleteHistory={handleDeleteHistory}
                      />
                    ));
                  })()}
                </div>
              </div>
            );
          })}
        </div>
        )}
      </div>

    </div>
  );
};

export default Tracker;
