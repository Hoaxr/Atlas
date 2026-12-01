import { useState, useEffect, useRef, useCallback } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, SlidersHorizontal, Film, ListTodo, Tv as TvIcon, DownloadCloud, Inbox, Calendar as CalendarIcon, BarChart3, Eye, TrendingUp, Music, ChevronLeft, X } from 'lucide-react';
import bdekkerLogo from '../../assets/bdekker-logo.png';
import AtlasLogo, { AtlasSymbol } from '../common/AtlasLogo';
import TopBar from './TopBar';
import CommandPalette from './CommandPalette';
import clsx from 'clsx';
import api from '../../lib/api';
import useWebSocket, { closeWebSocket } from '../../lib/useWebSocket';
import { setCachedMovies, setCachedShows, setCachedDiscover, setCachedTracker, setCachedMusic, setCachedCalendar, warmTopPosters } from '../../lib/libraryCache';
import { invalidateLibraryIndex } from '../../lib/libraryIndex';
import useKeyboardShortcuts from '../../lib/useKeyboardShortcuts';
import ShortcutsModal from '../shared/ShortcutsModal';
import SubtitleJobBanner from '../subtitles/SubtitleJobBanner';
import MusicPlayerBar from '../music/MusicPlayerBar';
import { useAudioPlayer } from '../../context/AudioPlayerContext';

const navSections = [
  {
    title: 'Media Hub',
    items: [
      { name: 'Tracker', path: '/tracker', icon: TrendingUp },
      { name: 'Discover', path: '/discover', icon: Search },
      { name: 'Movies', path: '/movies', icon: Film },
      { name: 'Shows', path: '/shows', icon: TvIcon },
      { name: 'Music', path: '/music', icon: Music },
      { name: 'Calendar', path: '/calendar', icon: CalendarIcon },
      { name: 'Statistics', path: '/stats', icon: BarChart3 },
    ]
  },
  {
    title: 'Operations',
    items: [
      { name: 'Downloads', path: '/downloads', icon: DownloadCloud },
      { name: 'Requests', path: '/requests', icon: Inbox },
      { name: 'Tasks', path: '/tasks', icon: ListTodo },
      { name: 'Watchers', path: '/watcher', icon: Eye },
    ]
  },
  {
    title: 'Configuration',
    items: [
      { name: 'Settings', path: '/settings', icon: SlidersHorizontal },
    ]
  }
];

export default function Layout() {
  const { onEvent } = useWebSocket(); // Connect to real-time event stream
  const navigate = useNavigate();
  const location = useLocation();
  const prevPathRef = useRef(location.pathname);
  const preloadTimerRef = useRef(null);
  const [routePreloading, setRoutePreloading] = useState(false);

  const activeRouteLabel = (() => {
    const allItems = navSections.flatMap((s) => s.items);
    const match = allItems.find((item) => location.pathname === item.path)
      || allItems.find((item) => item.path !== '/' && location.pathname.startsWith(`${item.path}/`));
    return match?.name || 'Page';
  })();

  // Close mobile sidebar and show smooth preload overlay on every route change
  useEffect(() => {
    setSidebarOpen(false);
    if (prevPathRef.current !== location.pathname) {
      prevPathRef.current = location.pathname;
      setRoutePreloading(true);
      if (preloadTimerRef.current) clearTimeout(preloadTimerRef.current);
      preloadTimerRef.current = setTimeout(() => {
        setRoutePreloading(false);
      }, 280);
    }
  }, [location.pathname]);

  useEffect(() => {
    return () => {
      if (preloadTimerRef.current) clearTimeout(preloadTimerRef.current);
    };
  }, []);
  const [libStats, setLibStats] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('atlas_lib_stats') || 'null') || { movies: 0, shows: 0, artists: 0 };
    } catch {
      return { movies: 0, shows: 0, artists: 0 };
    }
  });
  const [, setDownloads] = useState([]);
  const [downloadCount, setDownloadCount] = useState(() => {
    try {
      const saved = localStorage.getItem('atlas_download_count');
      return saved !== null ? Number(saved) : 0;
    } catch {
      return 0;
    }
  });
  const [, setClientStats] = useState({ dl_info_speed: 0, up_info_speed: 0 });
  const [, setClientConnected] = useState(null);
  const [systemIssues, setSystemIssues] = useState([]);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [alerts, setAlerts] = useState(() => {
    try {
      const raw = JSON.parse(sessionStorage.getItem('atlas_alerts') || '[]');
      if (!Array.isArray(raw)) return [];
      const map = new Map();
      for (const item of raw) {
        if (!item || !item.message) continue;
        const key = `${item.level || 'info'}:${item.message}`;
        if (map.has(key)) {
          const existing = map.get(key);
          existing.count = (existing.count || 1) + (item.count || 1);
          if (new Date(item.timestamp) > new Date(existing.timestamp)) {
            existing.timestamp = item.timestamp;
          }
        } else {
          map.set(key, { ...item, count: item.count || 1 });
        }
      }
      return Array.from(map.values()).slice(0, 10);
    } catch {
      return [];
    }
  });

  const handleClearAlerts = useCallback(() => {
    setAlerts([]);
    try { sessionStorage.removeItem('atlas_alerts'); } catch { /* ignore */ }
  }, []);

  const handleDismissAlert = useCallback((id) => {
    setAlerts((prev) => {
      const next = prev.filter((a) => a.id !== id);
      try { sessionStorage.setItem('atlas_alerts', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(() => {
    try {
      return localStorage.getItem('atlas_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebar = useCallback(() => {
    if (window.innerWidth < 1024) {
      setSidebarOpen((prev) => !prev);
    } else {
      setDesktopCollapsed((prev) => {
        const next = !prev;
        try {
          localStorage.setItem('atlas_sidebar_collapsed', String(next));
        } catch { /* ignore */ }
        return next;
      });
    }
  }, []);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [user] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('atlas_user') || 'null');
    } catch {
      return null;
    }
  });
  const [watcherCount, setWatcherCount] = useState(0);
  const [updateUrl, setUpdateUrl] = useState(null);
  const [isLatest, setIsLatest] = useState(false);
  const { currentTrack } = useAudioPlayer();

  useEffect(() => {
    let isMounted = true;

    const checkForUpdates = async () => {
      try {
        const versionResponse = await api.get('/settings/version');
        const currentCommit = versionResponse.data?.data?.fullCommit;
        if (!currentCommit) return;

        const comparisonResponse = await fetch(
          `https://api.github.com/repos/Hoaxr/Atlas/compare/${currentCommit}...main`,
          { headers: { Accept: 'application/vnd.github+json' } }
        );
        if (!comparisonResponse.ok) return;

        const comparison = await comparisonResponse.json();
        if (isMounted) {
          setIsLatest(comparison.ahead_by === 0);
          if (comparison.ahead_by > 0) {
            setUpdateUrl(`https://github.com/Hoaxr/Atlas/compare/${currentCommit}...main`);
          }
        }
      } catch {
        // Update checks are optional and should not affect app startup.
      }
    };

    checkForUpdates();
    return () => { isMounted = false; };
  }, []);

  const handleLogout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Ignore network errors on logout
    }
    localStorage.removeItem('atlas_token');
    localStorage.removeItem('atlas_user');
    setCachedMovies(null);
    setCachedShows(null);
    setCachedDiscover('movies', null);
    setCachedDiscover('shows', null);
    setCachedTracker(null);
    setCachedMusic(null);
    setCachedCalendar(null);
    invalidateLibraryIndex();
    closeWebSocket();
    navigate('/login');
  };

  // Prefetch library data into shared cache so Dashboard loads instantly
  const prefetchLibrary = async () => {
    try {
      const userStr = localStorage.getItem('atlas_user');
      if (userStr) {
        const user = JSON.parse(userStr);
        if (user && user.role === 'user') {
          navigate('/portal');
          return;
        }
      }

      // Check current route: only prefetch the other library if on dashboard, or prefetch sequentially
      const isShowsRoute = window.location.pathname.startsWith('/shows');
      const firstEndpoint = isShowsRoute ? '/library/shows' : '/library/movies';
      const secondEndpoint = isShowsRoute ? '/library/movies' : '/library/shows';

      const firstRes = await api.get(firstEndpoint).catch(() => null);
      if (firstRes?.data?.status === 'success') {
        if (isShowsRoute) setCachedShows(firstRes.data.data);
        else setCachedMovies(firstRes.data.data);
      }

      // Defer second view prefetch until after initial render has settled
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        window.requestIdleCallback(async () => {
          const secondRes = await api.get(secondEndpoint).catch(() => null);
          if (secondRes?.data?.status === 'success') {
            if (isShowsRoute) {
              setCachedMovies(secondRes.data.data);
              warmTopPosters('movies', secondRes.data.data, 24);
            } else {
              setCachedShows(secondRes.data.data);
              warmTopPosters('shows', secondRes.data.data, 24);
            }
          }
        }, { timeout: 3000 });
      } else {
        setTimeout(async () => {
          const secondRes = await api.get(secondEndpoint).catch(() => null);
          if (secondRes?.data?.status === 'success') {
            if (isShowsRoute) {
              setCachedMovies(secondRes.data.data);
              warmTopPosters('movies', secondRes.data.data, 24);
            } else {
              setCachedShows(secondRes.data.data);
              warmTopPosters('shows', secondRes.data.data, 24);
            }
          }
        }, 1500);
      }
    } catch (err) {
      console.error('Failed to prefetch library', err);
    }
  };

  useEffect(() => {
    // Initial fetch for watchers
    api.get('/watcher/sessions')
      .then(res => {
        if (res.data.status === 'success') {
          setWatcherCount(res.data.data.length);
        }
      })
      .catch(() => {});

    const cleanupWebSocket = onEvent((data) => {
      if (data.type === 'WATCHERS_UPDATE') {
        setWatcherCount(data.count);
      }
      // Invalidate library cache when media is added or scan completes (new/removed items)
      if (
        data.type === 'MOVIE_ADDED' ||
        data.type === 'SHOW_ADDED' ||
        (data.message && data.message.toLowerCase().includes('scan complete'))
      ) {
        setCachedMovies(null);
        setCachedShows(null);
        invalidateLibraryIndex();
      }
      // Layout push from server — replaces 3s polling
      if (data.type === 'LAYOUT_UPDATE' && data.data) {
        const nextStats = { movies: data.data.movies, shows: data.data.shows, artists: data.data.music ?? data.data.artists ?? 0 };
        setLibStats(nextStats);
        try { localStorage.setItem('atlas_lib_stats', JSON.stringify(nextStats)); } catch { /* ignore */ }
        setPendingRequests(data.data.pendingRequests || 0);
      }
      // Torrent push from server
      if (data.type === 'TORRENTS_UPDATE' && data.data) {
        const torrents = data.data.torrents || [];
        setDownloads(torrents);
        const count = torrents.length;
        setDownloadCount(count);
        try { localStorage.setItem('atlas_download_count', String(count)); } catch { /* ignore */ }
        setClientStats(data.data.clientStats || { dl_info_speed: 0, up_info_speed: 0 });
        setClientConnected(data.data.clientConnected);
      }
      // Accumulate warn/error events as dismissible alerts in the notification bell
      if ((data.level === 'warn' || data.level === 'error') && data.message) {
        setAlerts((prev) => {
          const existingIndex = prev.findIndex((a) => a.message === data.message && a.level === data.level);
          let next;
          if (existingIndex !== -1) {
            const existing = prev[existingIndex];
            const updated = {
              ...existing,
              count: (existing.count || 1) + 1,
              timestamp: data.timestamp || new Date().toISOString(),
            };
            next = [updated, ...prev.filter((_, idx) => idx !== existingIndex)];
          } else {
            next = [
              {
                id: Date.now() + Math.random(),
                level: data.level,
                message: data.message,
                timestamp: data.timestamp || new Date().toISOString(),
                count: 1,
              },
              ...prev,
            ];
          }
          next = next.slice(0, 10);
          try { sessionStorage.setItem('atlas_alerts', JSON.stringify(next)); } catch { /* ignore */ }
          return next;
        });
      }
    });

    // Independent initial fetches so fast endpoints aren't blocked by slower ones
    const initialFetch = () => {
      api.get('/library/stats').then(res => {
        if (res.data?.status === 'success' && res.data?.data) {
          setLibStats(res.data.data);
          try { localStorage.setItem('atlas_lib_stats', JSON.stringify(res.data.data)); } catch { /* ignore */ }
        }
      }).catch(() => {});

      api.get('/clients/torrents').then(res => {
        if (res.data?.status === 'success' && Array.isArray(res.data?.data)) {
          const torrents = res.data.data;
          setDownloads(torrents);
          const count = torrents.length;
          setDownloadCount(count);
          try { localStorage.setItem('atlas_download_count', String(count)); } catch { /* ignore */ }
        }
      }).catch(() => {});

      api.get('/clients/stats').then(res => {
        if (res.data?.status === 'success' && res.data?.data) {
          setClientStats(res.data.data);
          setClientConnected(true);
        } else {
          setClientConnected(false);
        }
      }).catch(() => setClientConnected(false));

      api.get('/settings/issues').then(res => {
        if (res.data?.status === 'success') {
          setSystemIssues(res.data.data || []);
        }
      }).catch(() => {});

      api.get('/requests/pending-count').then(res => {
        if (res.data?.status === 'success') {
          setPendingRequests(res.data.data.count || 0);
        }
      }).catch(() => {});
    };
    initialFetch();
    prefetchLibrary();

    // Pause/resume WS on visibility change (no more polling to clear)
    const onVisibility = () => {
      if (!document.hidden) {
        initialFetch(); // Refresh on return
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (cleanupWebSocket) cleanupWebSocket();
    };
    // prefetchLibrary is stable-safe here: it reads localStorage and fetches once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onEvent]);

  // Global keyboard shortcuts
  useKeyboardShortcuts({
    'g m': () => navigate('/movies'),
    'g s': () => navigate('/shows'),
    'g u': () => navigate('/music'),
    'g d': () => navigate('/discover'),
    'g c': () => navigate('/calendar'),
    'g t': () => navigate('/tasks'),
    'g k': () => navigate('/tracker'),
    'g x': () => navigate('/stats'),
    '/': () => window.dispatchEvent(new CustomEvent('atlas-focus-search')),
    '?': () => setShortcutsOpen(true),
    'escape': () => {
      setShortcutsOpen(false);
      setPaletteOpen(false);
    },
  });

  // ⌘K / Ctrl+K — toggles the global search palette. Handled separately because
  // useKeyboardShortcuts deliberately ignores modifier combinations.
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Listen for sidebar toggle from child components (e.g., sticky search bar, TopBar)
  useEffect(() => {
    const handler = () => toggleSidebar();
    window.addEventListener('atlas-toggle-sidebar', handler);
    return () => window.removeEventListener('atlas-toggle-sidebar', handler);
  }, [toggleSidebar]);

  const navRef = useRef(null);
  const scrollTimerRef = useRef(null);
  const [isScrolling, setIsScrolling] = useState(false);
  const [scrollState, setScrollState] = useState({ canScroll: false, thumbTop: 0, thumbHeight: 20 });

  const updateScrollState = () => {
    if (!navRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = navRef.current;
    if (scrollHeight > clientHeight + 5) {
      const heightPercent = Math.max(15, Math.min(80, (clientHeight / scrollHeight) * 100));
      const maxScroll = scrollHeight - clientHeight;
      const topPercent = maxScroll > 0 ? (scrollTop / maxScroll) * (100 - heightPercent) : 0;
      setScrollState({
        canScroll: true,
        thumbTop: topPercent,
        thumbHeight: heightPercent,
      });
      setIsScrolling(true);
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => setIsScrolling(false), 800);
    } else {
      setScrollState(prev => prev.canScroll ? { ...prev, canScroll: false } : prev);
    }
  };

  useEffect(() => {
    updateScrollState();
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        setSidebarOpen(false);
      }
      updateScrollState();
    };
    const timer = setTimeout(updateScrollState, 200);
    window.addEventListener('resize', handleResize);
    return () => {
      clearTimeout(timer);
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      window.removeEventListener('resize', handleResize);
    };
  }, [sidebarOpen]);

  return (
      <div className="flex h-screen overflow-hidden bg-slate-50 dark:bg-[#0a1320]" style={{ height: '100dvh', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      {/* Mobile overlay — sits above the header (z-40) but below the sidebar (z-50)
          so tapping anywhere outside the open menu, including topbar icons, closes it. */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-[45] lg:hidden backdrop-blur-sm"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Desktop Round Sidebar Toggle positioned on the intersection of the border lines (only when open) */}
      {!desktopCollapsed && (
        <button
          onClick={toggleSidebar}
          className={clsx(
            "hidden lg:flex items-center justify-center absolute top-16 left-64 -translate-x-1/2 -translate-y-1/2 z-50 rounded-full transition-all duration-200 cursor-pointer",
            "w-6 h-6 shadow-md group hover:scale-110",
            "bg-white dark:bg-[#0c192c] hover:bg-slate-100 dark:hover:bg-[#152744]",
            "border border-slate-300 dark:border-slate-700/90 hover:border-cyan-500/70 dark:hover:border-cyan-400/70",
            "text-slate-500 dark:text-slate-400 hover:text-cyan-500 dark:hover:text-cyan-400",
            "hover:shadow-[0_0_10px_rgba(6,182,212,0.4)]"
          )}
          title="Close menu to the side"
          aria-label="Close menu to the side"
        >
          <ChevronLeft className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
        </button>
      )}

      {/* Sidebar */}
      <aside
        className={clsx(
          'flex flex-col fixed inset-y-0 left-0 z-50 lg:relative lg:inset-auto lg:z-30 h-full transition-transform duration-300 ease-in-out lg:transition-none shadow-2xl lg:shadow-none',
          'border-r border-slate-200 dark:border-slate-800/80',
          'bg-slate-50 dark:bg-[#090f1d]',
          // Mobile state
          sidebarOpen ? 'translate-x-0 w-64' : '-translate-x-full w-64',
          // Desktop state
          desktopCollapsed
            ? 'lg:translate-x-0 lg:w-0 lg:min-w-0 lg:max-w-0 lg:border-r-0 lg:overflow-hidden lg:pointer-events-none lg:opacity-0'
            : 'lg:translate-x-0 lg:w-64 lg:min-w-[16rem] lg:max-w-[16rem] lg:opacity-100 lg:pointer-events-auto'
        )}
      >
        <div className="w-64 min-w-[16rem] h-full flex flex-col shrink-0 select-none">
          {/* Sidebar Header */}
          <div className="h-16 px-5 flex items-center justify-between shrink-0 w-64">
            <AtlasLogo variant="lockup" className="h-[34px] w-auto" />
            <button
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Close navigation menu"
              aria-label="Close navigation menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="relative flex-1 overflow-hidden flex flex-col min-h-0">
          <nav 
            ref={navRef}
            onScroll={updateScrollState}
            className="flex-1 px-3 py-3 space-y-4 overflow-y-auto hide-scrollbar"
          >
            {navSections.map((section) => (
              <div key={section.title} className="space-y-1">
                <div className="px-3 mb-1.5">
                  <h3 className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                    {section.title}
                  </h3>
                </div>
                <div className="space-y-0.5">
                  {section.items.map((item) => (
                    <NavLink
                      key={item.name}
                      to={item.path}
                      onClick={() => setSidebarOpen(false)}
                      className={({ isActive }) =>
                        clsx(
                          'group relative flex items-center justify-between px-3.5 py-2.5 rounded-xl transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sky-500 text-[14px]',
                          isActive
                            ? 'font-semibold'
                            : 'font-medium text-[#839eb5] hover:text-slate-100 hover:bg-slate-800/40'
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <div className="absolute inset-0 bg-[#0d274a] rounded-xl border border-[#1b3d68]/60 shadow-sm animate-fade-in-fast">
                              <div className="absolute left-0 top-1.5 bottom-1.5 w-1 bg-[#32a2f6] shadow-[0_0_8px_rgba(50,162,246,0.6)] rounded-r-full" />
                            </div>
                          )}
                          <div className="relative z-10 flex items-center space-x-3">
                            <item.icon className={clsx(
                              "w-[18px] h-[18px] shrink-0 transition-colors",
                              isActive
                                ? "text-slate-100"
                                : "text-[#839eb5] group-hover:text-slate-200"
                            )} />
                            <span className={clsx(
                              "truncate transition-colors",
                              isActive
                                ? "text-[#33bbf5]"
                                : "text-[#839eb5] group-hover:text-slate-200"
                            )}>
                              {item.name}
                            </span>
                          </div>
                          <div className="relative z-10 flex items-center">
                            {item.path === '/movies' && libStats?.movies > 0 && (
                              <span className={clsx(
                                "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                isActive
                                  ? "bg-sky-500/20 border-sky-400/40 text-sky-200 font-bold"
                                  : "bg-sky-500/10 border-sky-500/25 text-sky-400 group-hover:bg-sky-500/20 group-hover:border-sky-500/40 group-hover:text-sky-300"
                              )}>
                                {libStats.movies.toLocaleString()}
                              </span>
                            )}
                            {item.path === '/shows' && libStats?.shows > 0 && (
                              <span className={clsx(
                                "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                isActive
                                  ? "bg-sky-500/20 border-sky-400/40 text-sky-200 font-bold"
                                  : "bg-sky-500/10 border-sky-500/25 text-sky-400 group-hover:bg-sky-500/20 group-hover:border-sky-500/40 group-hover:text-sky-300"
                              )}>
                                {libStats.shows.toLocaleString()}
                              </span>
                            )}
                            {item.path === '/music' && libStats?.artists > 0 && (
                              <span className={clsx(
                                "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                isActive
                                  ? "bg-sky-500/20 border-sky-400/40 text-sky-200 font-bold"
                                  : "bg-sky-500/10 border-sky-500/25 text-sky-400 group-hover:bg-sky-500/20 group-hover:border-sky-500/40 group-hover:text-sky-300"
                              )}>
                                {libStats.artists.toLocaleString()}
                              </span>
                            )}
                            {item.name === 'Requests' && pendingRequests > 0 && (
                              <span className={clsx(
                                "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                isActive
                                  ? "bg-amber-500/20 border-amber-400/40 text-amber-200 font-bold"
                                  : "bg-amber-500/10 border-amber-500/25 text-amber-400 group-hover:bg-amber-500/20 group-hover:border-amber-500/40 group-hover:text-amber-300"
                              )}>
                                {pendingRequests}
                              </span>
                            )}
                            {item.name === 'Downloads' && downloadCount > 0 && (
                              <span className={clsx(
                                "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                isActive
                                  ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-200 font-bold"
                                  : "bg-emerald-500/10 border-emerald-500/25 text-emerald-400 group-hover:bg-emerald-500/20 group-hover:border-emerald-500/40 group-hover:text-emerald-300"
                              )}>
                                {downloadCount}
                              </span>
                            )}
                            {item.name === 'Watchers' && watcherCount > 0 && (
                              <span className={clsx(
                                "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                isActive
                                  ? "bg-cyan-500/20 border-cyan-400/40 text-cyan-200 font-bold"
                                  : "bg-cyan-500/10 border-cyan-500/25 text-cyan-400 group-hover:bg-cyan-500/20 group-hover:border-cyan-500/40 group-hover:text-cyan-300"
                              )}>
                                {watcherCount}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}
          </nav>

          {/* Subtle Slate/Cyan custom scrollbar */}
          {scrollState.canScroll && (
            <div className="absolute right-1 top-2 bottom-2 w-1 bg-slate-800/20 dark:bg-white/5 rounded-full pointer-events-none z-30">
              <div 
                className={clsx(
                  "w-full rounded-full absolute transition-colors duration-300",
                  isScrolling 
                    ? "bg-cyan-500 shadow-[0_0_6px_rgba(6,182,212,0.5)]" 
                    : "bg-slate-400/50 dark:bg-slate-600/70"
                )}
                style={{
                  top: `${scrollState.thumbTop}%`,
                  height: `${scrollState.thumbHeight}%`
                }}
              />

              {/* Bottom animated chevron indicator when more content is below */}
              {scrollState.thumbTop + scrollState.thumbHeight < 96 && (
                <div className="absolute -bottom-3 -left-1 flex justify-center w-3 animate-bounce opacity-80">
                  <svg className="w-2.5 h-2.5 text-cyan-500/80 dark:text-cyan-400/80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="relative shrink-0 flex justify-end gap-2 px-3 py-3 border-t border-slate-200 dark:border-slate-800/80">
          <a
            href="https://bdekker.nl"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setSidebarOpen(false)}
            className="absolute left-3 flex h-9 w-9 items-center justify-center rounded-lg hover:bg-slate-800/40 transition-colors"
            aria-label="Created by BDekker.nl"
            title="Created by BDekker.nl"
          >
            <img src={bdekkerLogo} alt="Created by BDekker.nl" className="h-6 w-6 object-contain" />
          </a>
          <a
            href="https://github.com/Hoaxr/Atlas"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setSidebarOpen(false)}
            className="group flex items-center justify-center p-2 rounded-lg text-white hover:bg-slate-800/40 transition-colors"
            aria-label="Atlas on GitHub (opens in new tab)"
            title="Atlas on GitHub"
          >
            <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 .9a11.1 11.1 0 0 0-3.51 21.63c.56.1.76-.24.76-.54v-2.1c-3.1.67-3.76-1.32-3.76-1.32-.5-1.29-1.24-1.63-1.24-1.63-1.01-.69.08-.68.08-.68 1.12.08 1.71 1.15 1.71 1.15 1 .1.67 2.3 3.82 1.61.1-.72.39-1.21.71-1.49-2.47-.28-5.07-1.24-5.07-5.51 0-1.22.44-2.22 1.15-3-.12-.28-.5-1.42.11-2.95 0 0 .94-.3 3.05 1.15a10.6 10.6 0 0 1 5.55 0c2.11-1.45 3.05-1.15 3.05-1.15.61 1.53.23 2.67.11 2.95.71.78 1.15 1.78 1.15 3 0 4.28-2.61 5.23-5.09 5.51.4.35.76 1.02.76 2.06v3.05c0 .3.2.65.77.54A11.1 11.1 0 0 0 12 .9Z" />
            </svg>
          </a>
          <a
            href="https://hub.docker.com/r/bdekkernl/atlas"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setSidebarOpen(false)}
            className="group flex items-center justify-center p-2 rounded-lg text-white hover:bg-slate-800/40 transition-colors"
            aria-label="Atlas on Docker Hub (opens in new tab)"
            title="Atlas on Docker Hub"
          >
            <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M1.5 13.5h20.2c-.3 3.8-3.2 6.5-7.4 6.5H9c-4.2 0-7.1-2.3-7.5-6.5Zm5.1-4.1h2.7v2.7H6.6V9.4Zm3.2 0h2.7v2.7H9.8V9.4Zm3.2 0h2.7v2.7H13V9.4Zm-3.2-3.2h2.7v2.7H9.8V6.2Zm3.2 0h2.7v2.7H13V6.2Zm3.2 3.2h2.7v2.7h-2.7V9.4Zm5.6 1.3c.1-.9-.3-1.7-1-2.2.7-.2 1.5-.1 2.2.3-.2.9-.6 1.5-1.2 1.9Z" />
            </svg>
          </a>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        <TopBar
          user={user}
          updateUrl={updateUrl}
          activity={{
            issues: systemIssues.length,
            requests: pendingRequests,
            downloads: downloadCount,
            watchers: watcherCount,
          }}
          alerts={alerts}
          onClearAlerts={handleClearAlerts}
          onDismissAlert={handleDismissAlert}
          onOpenSearch={() => setPaletteOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onLogout={handleLogout}
          sidebarCollapsed={desktopCollapsed}
          onToggleSidebar={toggleSidebar}
        />

        <main className={clsx("flex-1 min-h-0 min-w-0 w-full overflow-y-auto overflow-x-hidden relative z-10", currentTrack && "pb-24")}>
          <AnimatePresence>
            {routePreloading && (
              <motion.div
                key="route-preload-overlay"
                initial={{ opacity: 0.95 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="absolute inset-0 z-40 bg-slate-50/90 dark:bg-[#0a1320]/90 backdrop-blur-md pointer-events-none"
              >
                <div className="sticky top-[38vh] flex flex-col items-center justify-center gap-4 px-4">
                  <div className="relative flex items-center justify-center w-20 h-20">
                    {/* Ambient cyan-blue glow */}
                    <div className="absolute inset-1 rounded-full bg-gradient-to-tr from-cyan-500/25 to-blue-600/20 blur-xl animate-pulse" />
                    {/* Outer orbital gradient arc */}
                    <svg
                      viewBox="0 0 80 80"
                      className="w-20 h-20 animate-spin"
                      style={{ animationDuration: '1.15s' }}
                      aria-hidden="true"
                    >
                      <defs>
                        <linearGradient id="atlasOrbitalGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stopColor="#38bdf8" />
                          <stop offset="55%" stopColor="#06b6d4" />
                          <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      <circle
                        cx="40"
                        cy="40"
                        r="34"
                        fill="none"
                        stroke="rgba(56, 189, 248, 0.12)"
                        strokeWidth="2.5"
                      />
                      <circle
                        cx="40"
                        cy="40"
                        r="34"
                        fill="none"
                        stroke="url(#atlasOrbitalGrad)"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeDasharray="145 70"
                      />
                    </svg>
                    {/* Inner counter-rotating subtle ring */}
                    <div
                      className="absolute w-12 h-12 rounded-full border border-sky-400/20 border-t-sky-300/60 animate-spin"
                      style={{ animationDirection: 'reverse', animationDuration: '1.8s' }}
                    />
                    {/* Center Atlas monogram */}
                    <motion.div
                      animate={{ scale: [0.96, 1.04, 0.96] }}
                      transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
                      className="absolute flex items-center justify-center"
                    >
                      <AtlasSymbol className="w-7 h-7 drop-shadow-[0_0_10px_rgba(56,189,248,0.45)]" />
                    </motion.div>
                  </div>
                  <div className="flex flex-col items-center gap-1.5">
                    <p className="text-xs sm:text-sm font-semibold tracking-wide text-slate-700 dark:text-slate-200">
                      Loading {activeRouteLabel}...
                    </p>
                    <div className="w-24 h-0.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <motion.div
                        initial={{ x: '-100%' }}
                        animate={{ x: '200%' }}
                        transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}
                        className="w-1/2 h-full rounded-full bg-gradient-to-r from-transparent via-cyan-400 to-transparent"
                      />
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="p-3 sm:p-4 md:p-6 lg:p-8 w-full max-w-full overflow-x-clip">
            <Outlet context={{ updateUrl, isLatest }} />
          </div>
        </main>
      </div>

      {/* Floating Background Subtitle Job Progress Banner */}
      <SubtitleJobBanner />

      {/* Floating Audio Player for Music */}
      <MusicPlayerBar />
    </div>
  );
}
