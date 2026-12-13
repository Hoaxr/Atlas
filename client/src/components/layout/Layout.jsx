import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { Search, SlidersHorizontal, Film, ListTodo, Tv as TvIcon, DownloadCloud, Inbox, Calendar as CalendarIcon, BarChart3, Eye, TrendingUp, Music, BookOpen, ChevronLeft, ChevronDown, Sliders, Network, FolderTree, Bell, Download, Languages, Bot, Settings2, ShieldAlert, FileText, Loader2 } from 'lucide-react';
import bdekkerLogo from '../../assets/bdekker-logo.png';
import AtlasLogo from '../common/AtlasLogo';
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
import { useSettings } from '../../lib/useSettings';
import { Capacitor } from '@capacitor/core';
import { BUILD_VERSION } from '../../lib/version';

const navSections = [
  {
    title: 'Media Hub',
    items: [
      { name: 'Tracker', path: '/tracker', icon: TrendingUp },
      { name: 'Discover', path: '/discover', icon: Search },
      { name: 'Movies', path: '/movies', icon: Film },
      { name: 'Shows', path: '/shows', icon: TvIcon },
      { name: 'Music', path: '/music', icon: Music },
      { name: 'Books', path: '/books', icon: BookOpen },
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

const SETTINGS_SUB_ITEMS = [
  {
    id: 'general',
    name: 'General',
    path: '/settings?tab=general',
    icon: Sliders,
    tabs: ['general', 'preferences', 'security', 'backup', 'notifications'],
    children: [
      { name: 'Preferences', path: '/settings?tab=preferences', tab: 'preferences', icon: Sliders },
      { name: 'Notifications', path: '/settings?tab=notifications', tab: 'notifications', icon: Bell },
    ],
  },
  {
    id: 'services',
    name: 'Services',
    path: '/settings?tab=services',
    icon: Network,
    tabs: ['services', 'connections', 'indexers', 'clients', 'subtitles', 'ai'],
    children: [
      { name: 'Media & Metadata', path: '/settings?tab=connections', tab: 'connections', icon: Network },
      { name: 'Indexers', path: '/settings?tab=indexers', tab: 'indexers', icon: Search },
      { name: 'Download Clients', path: '/settings?tab=clients', tab: 'clients', icon: Download },
      { name: 'Subtitles', path: '/settings?tab=subtitles', tab: 'subtitles', icon: Languages },
      { name: 'AI Providers', path: '/settings?tab=ai', tab: 'ai', icon: Bot },
    ],
  },
  {
    id: 'media',
    name: 'Media',
    path: '/settings?tab=media',
    icon: FolderTree,
    tabs: ['media', 'profiles', 'release-profiles', 'naming', 'library'],
    children: [
      { name: 'Quality Profiles', path: '/settings?tab=profiles', tab: 'profiles', icon: Settings2 },
      { name: 'Release Profiles', path: '/settings?tab=release-profiles', tab: 'release-profiles', icon: ShieldAlert },
      { name: 'Media Naming', path: '/settings?tab=naming', tab: 'naming', icon: FileText },
      { name: 'Library Management', path: '/settings?tab=library', tab: 'library', icon: FolderTree },
    ],
  },
];

export default function Layout() {
  const { onEvent } = useWebSocket(); // Connect to real-time event stream
  const navigate = useNavigate();
  const location = useLocation();
  const { disabledMenuItems } = useSettings();
  const [settingsExpanded, setSettingsExpanded] = useState(() => location.pathname.startsWith('/settings'));
  const [expandedGroups, setExpandedGroups] = useState({ general: false, services: false, media: false });

  const activeSettingsTab = useMemo(() => {
    if (!location.pathname.startsWith('/settings')) return null;
    return new URLSearchParams(location.search).get('tab') || 'hub';
  }, [location.pathname, location.search]);

  useEffect(() => {
    const inSettings = location.pathname.startsWith('/settings');
    setSettingsExpanded(inSettings);
    if (!inSettings) {
      setExpandedGroups({ general: false, services: false, media: false });
    }
  }, [location.pathname]);

  useEffect(() => {
    if (!activeSettingsTab || activeSettingsTab === 'hub') {
      setExpandedGroups({ general: false, services: false, media: false });
      return;
    }
    const matched = SETTINGS_SUB_ITEMS.find((s) => s.children && s.tabs.includes(activeSettingsTab));
    setExpandedGroups({
      general: matched?.id === 'general',
      services: matched?.id === 'services',
      media: matched?.id === 'media',
    });
  }, [activeSettingsTab]);

  const visibleNavSections = useMemo(() => {
    const disabled = new Set(disabledMenuItems || []);
    return navSections
      .map((section) => ({
        ...section,
        items: section.items.filter((item) => item.path === '/settings' || !disabled.has(item.path)),
      }))
      .filter((section) => section.items.length > 0);
  }, [disabledMenuItems]);

  // Close mobile sidebar automatically on navigation
  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);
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
  const handleSimklAuthorized = useCallback(() => {
    setAlerts((prev) => {
      const next = prev.filter((alert) => !alert.message?.startsWith('Simkl authentication expired or invalid.'));
      try { sessionStorage.setItem('atlas_alerts', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
    api.get('/settings/issues')
      .then((res) => {
        if (res.data?.status === 'success') setSystemIssues(res.data.data || []);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    window.addEventListener('atlas:simkl-authorized', handleSimklAuthorized);
    return () => window.removeEventListener('atlas:simkl-authorized', handleSimklAuthorized);
  }, [handleSimklAuthorized]);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopMode, setDesktopMode] = useState(() => {
    try {
      const saved = localStorage.getItem('atlas_sidebar_mode');
      if (saved === 'expanded' || saved === 'icons' || saved === 'hidden') return saved;
      return localStorage.getItem('atlas_sidebar_collapsed') === 'true' ? 'hidden' : 'expanded';
    } catch {
      return 'expanded';
    }
  });
  const desktopCollapsed = desktopMode !== 'expanded';
  const desktopHidden = desktopMode === 'hidden';

  const toggleSidebar = useCallback(() => {
    if (window.innerWidth < 1024) {
      setSidebarOpen((prev) => !prev);
    } else {
      setDesktopMode((prev) => {
        const next = prev === 'expanded' ? 'icons' : prev === 'icons' ? 'hidden' : 'expanded';
        try {
          localStorage.setItem('atlas_sidebar_mode', next);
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
  const [busyLibraries, setBusyLibraries] = useState({});
  const [anyTaskRunning, setAnyTaskRunning] = useState(false);
  const [updateUrl, setUpdateUrl] = useState(null);
  const [updateAheadBy, setUpdateAheadBy] = useState(0);
  const [isLatest, setIsLatest] = useState(false);
  const [mobileAppUpdate, setMobileAppUpdate] = useState(null);
  const { currentTrack } = useAudioPlayer();

  useEffect(() => {
    let isMounted = true;

    const checkForUpdates = async () => {
      try {
        const versionResponse = await api.get('/settings/version');
        const currentCommit = versionResponse.data?.data?.fullCommit;
        let serverComparison = null;

        if (currentCommit) {
          const comparisonResponse = await fetch(
            `https://api.github.com/repos/Hoaxr/Atlas/compare/${currentCommit}...main`,
            { headers: { Accept: 'application/vnd.github+json' } }
          );
          if (comparisonResponse.ok) {
            serverComparison = await comparisonResponse.json();
            if (isMounted) {
              setIsLatest(serverComparison.ahead_by === 0);
              if (serverComparison.ahead_by > 0) {
                setUpdateAheadBy(serverComparison.ahead_by);
                setUpdateUrl(`https://github.com/Hoaxr/Atlas/compare/${currentCommit}...main`);
              }
            }
          }
        }

        if (Capacitor.isNativePlatform()) {
          const platform = Capacitor.getPlatform();
          const appCommit = BUILD_VERSION?.fullCommit;
          if ((platform === 'ios' || platform === 'android') && appCommit) {
            let appComparison = appCommit === currentCommit ? serverComparison : null;
            if (!appComparison) {
              const appCompRes = await fetch(
                `https://api.github.com/repos/Hoaxr/Atlas/compare/${appCommit}...main`,
                { headers: { Accept: 'application/vnd.github+json' } }
              );
              if (appCompRes.ok) {
                appComparison = await appCompRes.json();
              }
            }
            if (isMounted && appComparison?.ahead_by > 0) {
              setMobileAppUpdate({
                platform,
                aheadBy: appComparison.ahead_by,
                url: `https://github.com/Hoaxr/Atlas/actions/workflows/${platform === 'ios' ? 'ios-ipa.yml' : 'android-apk.yml'}`,
              });
            }
          }
        }
      } catch {
        // Update checks are optional and should not affect app startup.
      }
    };

    checkForUpdates();
    return () => { isMounted = false; };
  }, []);

  useEffect(() => {
    if (user && user.role !== 'admin') return undefined;
    let cancelled = false;

    const pollActivity = async () => {
      try {
        const [scanRes, tasksRes] = await Promise.all([
          api.get('/library/scan/progress').catch(() => null),
          api.get('/tasks').catch(() => null),
        ]);
        if (cancelled) return;

        const nextBusy = {};
        const scan = scanRes?.data;
        if (scan?.isScanning) {
          const mode = String(scan.mode || 'full').toLowerCase();
          if (mode === 'movies') nextBusy['/movies'] = true;
          else if (mode === 'shows') nextBusy['/shows'] = true;
          else if (mode === 'music') nextBusy['/music'] = true;
          else if (mode === 'books') nextBusy['/books'] = true;
          else {
            nextBusy['/movies'] = true;
            nextBusy['/shows'] = true;
            nextBusy['/music'] = true;
            nextBusy['/books'] = true;
          }
        }

        const taskList = Array.isArray(tasksRes?.data?.data) ? tasksRes.data.data : [];
        const runningTasks = taskList.filter((t) => t.status === 'running');
        setAnyTaskRunning(runningTasks.length > 0);

        for (const t of runningTasks) {
          const id = String(t.id || '').toLowerCase();
          if (id.includes('music')) nextBusy['/music'] = true;
          else if (id.includes('book')) nextBusy['/books'] = true;
          else if (id.includes('movie')) nextBusy['/movies'] = true;
          else if (id.includes('show') || id.includes('episode') || id.includes('tv')) nextBusy['/shows'] = true;
          else if (id.includes('library') || id.includes('subtitle') || id.includes('metadata') || id.includes('health')) {
            nextBusy['/movies'] = true;
            nextBusy['/shows'] = true;
            if (id.includes('library')) {
              nextBusy['/music'] = true;
              nextBusy['/books'] = true;
            }
          }
        }

        setBusyLibraries(nextBusy);
      } catch {
        // Ignore transient polling errors
      }
    };

    pollActivity();
    const timer = setInterval(pollActivity, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user]);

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
      .catch(() => { });

    const cleanupWebSocket = onEvent((data) => {
      if (data.type === 'WATCHERS_UPDATE') {
        setWatcherCount(data.count);
      }
      // Invalidate library cache when media is added or scan completes (new/removed items)
      if (
        data.type === 'MOVIE_ADDED' ||
        data.type === 'SHOW_ADDED' ||
        data.type === 'MOVIE_IMPORTED' ||
        data.type === 'EPISODE_IMPORTED' ||
        (data.message && data.message.toLowerCase().includes('scan complete'))
      ) {
        setCachedMovies(null);
        setCachedShows(null);
        invalidateLibraryIndex();
      }
      if (
        data.type === 'MOVIE_IMPORTED' ||
        data.type === 'EPISODE_IMPORTED' ||
        data.type === 'SUBTITLE_UPDATED'
      ) {
        window.dispatchEvent(new CustomEvent('atlas:media-updated', { detail: data }));
      }
      // Layout push from server — replaces 3s polling
      if (data.type === 'LAYOUT_UPDATE' && data.data) {
        const nextStats = { movies: data.data.movies, shows: data.data.shows, albums: data.data.music ?? data.data.albums ?? 0, books: data.data.books ?? 0 };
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
      }).catch(() => { });

      api.get('/clients/torrents').then(res => {
        if (res.data?.status === 'success' && Array.isArray(res.data?.data)) {
          const torrents = res.data.data;
          setDownloads(torrents);
          const count = torrents.length;
          setDownloadCount(count);
          try { localStorage.setItem('atlas_download_count', String(count)); } catch { /* ignore */ }
        }
      }).catch(() => { });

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
      }).catch(() => { });

      api.get('/requests/pending-count').then(res => {
        if (res.data?.status === 'success') {
          setPendingRequests(res.data.data.count || 0);
        }
      }).catch(() => { });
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
      const topPercent = (scrollTop / maxScroll) * (100 - heightPercent);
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
    <div className="flex h-screen overflow-hidden bg-slate-50 dark:bg-[#0a1320]" style={{ height: '100dvh' }}>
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

      {/* Desktop Round Sidebar Toggle positioned on the intersection of the border lines */}
      <button
        onClick={toggleSidebar}
        className={clsx(
          "hidden lg:flex items-center justify-center absolute top-16 -translate-x-1/2 -translate-y-1/2 z-50 rounded-full transition-[left,opacity,transform,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer",
          desktopHidden
            ? "left-0 opacity-0 scale-75 pointer-events-none"
            : desktopCollapsed
              ? "left-[72px] opacity-100 scale-100"
              : "left-64 opacity-100 scale-100",
          "w-6 h-6 shadow-md group hover:scale-110",
          "bg-white dark:bg-[#0c192c] hover:bg-slate-100 dark:hover:bg-[#152744]",
          "border border-slate-300 dark:border-slate-700/90 hover:border-cyan-500/70 dark:hover:border-cyan-400/70",
          "text-slate-500 dark:text-slate-400 hover:text-cyan-500 dark:hover:text-cyan-400",
          "hover:shadow-[0_0_10px_rgba(6,182,212,0.4)]"
        )}
        title={desktopCollapsed ? "Hide menu" : "Collapse to icons"}
        aria-label={desktopCollapsed ? "Hide menu" : "Collapse to icons"}
      >
        <ChevronLeft className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
      </button>

      {/* Sidebar */}
      <aside
        style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
        className={clsx(
          'flex flex-col shrink-0 fixed inset-y-0 left-0 z-50 lg:relative lg:inset-auto lg:z-30 h-full transition-[width,transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] shadow-2xl lg:shadow-none',
          'border-r border-slate-200 dark:border-slate-800/80',
          'bg-slate-50 dark:bg-[#090f1d]',
          // Mobile state
          sidebarOpen ? 'translate-x-0 w-64' : '-translate-x-full w-64',
          // Desktop state (width-only so CSS width transition animates smoothly)
          desktopHidden
            ? 'lg:translate-x-0 lg:w-0 lg:border-r-0 lg:overflow-hidden lg:pointer-events-none lg:opacity-0'
            : desktopCollapsed
              ? 'lg:translate-x-0 lg:w-[72px] lg:overflow-hidden lg:opacity-100 lg:pointer-events-auto'
              : 'lg:translate-x-0 lg:w-64 lg:overflow-hidden lg:opacity-100 lg:pointer-events-auto'
        )}
      >
        {sidebarOpen && (
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden absolute top-[calc(env(safe-area-inset-top)+2rem)] right-0 translate-x-1/2 -translate-y-1/2 z-[60] w-8 h-8 flex items-center justify-center rounded-full border border-slate-600 bg-[#0c192c] text-slate-300 shadow-lg hover:border-cyan-500/60 hover:text-white transition-colors"
            title="Close navigation menu"
            aria-label="Close navigation menu"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}

        <div className={clsx(
          "w-full h-full flex flex-col shrink-0 select-none overflow-hidden",
          (desktopCollapsed || desktopHidden) && "lg:min-w-[72px]"
        )}>
          {/* Sidebar Header */}
          <div className={clsx(
            "h-16 flex items-center shrink-0 w-full",
            desktopCollapsed ? "px-5 justify-between lg:px-0 lg:justify-center" : "px-5 justify-between"
          )}>
            <AtlasLogo
              variant="lockup"
              className={clsx("h-[34px] w-auto", desktopCollapsed && "lg:hidden")}
            />
            {desktopCollapsed && (
              <AtlasLogo
                variant="icon"
                iconClassName="w-[34px] h-[34px]"
                className="hidden lg:block"
              />
            )}
          </div>

          <div className="relative flex-1 overflow-hidden flex flex-col min-h-0">
            <nav
              ref={navRef}
              onScroll={updateScrollState}
              className={clsx(
                "flex-1 py-3 space-y-4 overflow-y-auto hide-scrollbar",
                desktopCollapsed ? "px-3 lg:px-2" : "px-3"
              )}
            >
              {visibleNavSections.map((section, sectionIdx) => (
                <div key={section.title} className="space-y-1">
                  <div className={clsx("px-3 mb-1.5", desktopCollapsed && "lg:hidden")}>
                    <h3 className="text-[11px] font-semibold text-slate-700 dark:text-white uppercase tracking-wider">
                      {section.title}
                    </h3>
                  </div>
                  {desktopCollapsed && sectionIdx > 0 && (
                    <div className="hidden lg:block mx-2 my-1 border-t border-slate-200 dark:border-slate-800/80" />
                  )}
                  <div className="space-y-0.5">
                    {section.items.map((item) => {
                      const isSettingsItem = item.path === '/settings';
                      return (
                      <div key={item.name} className="space-y-0.5">
                        <NavLink
                          to={item.path}
                          end={isSettingsItem}
                          onClick={() => {
                            setSidebarOpen(false);
                            if (isSettingsItem) {
                              setSettingsExpanded((prev) => {
                                const next = location.pathname.startsWith('/settings') ? !prev : true;
                                if (!next) setExpandedGroups({ general: false, services: false, media: false });
                                return next;
                              });
                            }
                          }}
                          title={desktopCollapsed ? item.name : undefined}
                          aria-label={item.name}
                          className={({ isActive }) => {
                            const highlight = isSettingsItem
                              ? isActive && (!activeSettingsTab || activeSettingsTab === 'hub')
                              : isActive;
                            return clsx(
                              'group relative flex items-center py-2 rounded-xl transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sky-500 text-[14px]',
                              desktopCollapsed ? 'justify-between pl-5 pr-3.5 lg:justify-center lg:px-0' : 'justify-between pl-5 pr-3.5',
                              highlight
                                ? 'font-semibold'
                                : 'font-medium text-[#839eb5] hover:text-slate-100 hover:bg-slate-800/40'
                            );
                          }}
                        >
                          {({ isActive }) => {
                            const highlight = isSettingsItem
                              ? isActive && (!activeSettingsTab || activeSettingsTab === 'hub')
                              : isActive;
                            const libraryCount =
                              item.path === '/movies' ? libStats?.movies
                                : item.path === '/shows' ? libStats?.shows
                                  : item.path === '/music' ? libStats?.albums
                                    : item.path === '/books' ? libStats?.books
                                      : null;
                            return (
                            <>
                              {highlight && (
                                <div className="absolute inset-0 bg-[#0d274a] rounded-xl border border-[#1b3d68]/60 shadow-sm animate-fade-in-fast">
                                  <div className={clsx(
                                    "absolute top-2 bottom-2 w-1 bg-white shadow-[0_0_8px_rgba(255,255,255,0.45)] rounded-full",
                                    desktopCollapsed ? "left-1.5 lg:left-1" : "left-1.5"
                                  )} />
                                </div>
                              )}
                              <div className={clsx("relative z-10 flex items-center", desktopCollapsed ? "space-x-3 lg:space-x-0" : "space-x-3")}>
                                <item.icon className={clsx(
                                  "w-[18px] h-[18px] shrink-0 transition-colors",
                                  highlight
                                    ? "text-white"
                                    : "text-[#839eb5] group-hover:text-slate-200"
                                )} />
                                <span className={clsx(
                                  "truncate transition-colors",
                                  desktopCollapsed && "lg:hidden",
                                  highlight
                                    ? "text-white"
                                    : "text-[#839eb5] group-hover:text-slate-200"
                                )}>
                                  {item.name}
                                </span>
                              </div>
                              <div className={clsx("relative z-10 flex items-center gap-1.5", desktopCollapsed && "lg:hidden")}>
                                {isSettingsItem && (
                                  <span
                                    role="button"
                                    tabIndex={-1}
                                    aria-label={settingsExpanded ? 'Collapse settings menu' : 'Expand settings menu'}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setSettingsExpanded((prev) => {
                                        const next = !prev;
                                        if (!next) setExpandedGroups({ general: false, services: false, media: false });
                                        return next;
                                      });
                                    }}
                                    className="hidden lg:inline-flex p-0.5 rounded-md text-[#839eb5] hover:text-white transition-colors"
                                  >
                                    <ChevronDown className={clsx("w-4 h-4 transition-transform duration-150", settingsExpanded && "rotate-180")} />
                                  </span>
                                )}
                                {(busyLibraries[item.path] || (item.path === '/tasks' && anyTaskRunning)) ? (
                                  <Loader2
                                    className="w-4 h-4 text-cyan-400 animate-spin shrink-0"
                                    aria-label={`${item.name} busy`}
                                  />
                                ) : libraryCount > 0 && (
                                  <span className={clsx(
                                    "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                    highlight
                                      ? "bg-sky-500/20 border-sky-400/40 text-sky-200 font-bold"
                                      : "bg-slate-800/80 border-white/10 text-slate-400 group-hover:bg-sky-500/15 group-hover:border-sky-500/30 group-hover:text-sky-300"
                                  )}>
                                    {libraryCount.toLocaleString()}
                                  </span>
                                )}
                                {item.name === 'Requests' && pendingRequests > 0 && (
                                  <span className={clsx(
                                    "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                    highlight
                                      ? "bg-amber-500/20 border-amber-400/40 text-amber-200 font-bold"
                                      : "bg-amber-500/10 border-amber-500/25 text-amber-400 group-hover:bg-amber-500/20 group-hover:border-amber-500/40 group-hover:text-amber-300"
                                  )}>
                                    {pendingRequests}
                                  </span>
                                )}
                                {item.name === 'Downloads' && downloadCount > 0 && (
                                  <span className={clsx(
                                    "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                    highlight
                                      ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-200 font-bold"
                                      : "bg-emerald-500/10 border-emerald-500/25 text-emerald-400 group-hover:bg-emerald-500/20 group-hover:border-emerald-500/40 group-hover:text-emerald-300"
                                  )}>
                                    {downloadCount}
                                  </span>
                                )}
                                {item.name === 'Watchers' && watcherCount > 0 && (
                                  <span className={clsx(
                                    "inline-flex items-center justify-center px-2 py-0.5 min-w-[26px] rounded-md text-xs font-display font-semibold tabular-nums leading-tight border transition-all",
                                    highlight
                                      ? "bg-cyan-500/20 border-cyan-400/40 text-cyan-200 font-bold"
                                      : "bg-cyan-500/10 border-cyan-500/25 text-cyan-400 group-hover:bg-cyan-500/20 group-hover:border-cyan-500/40 group-hover:text-cyan-300"
                                  )}>
                                    {watcherCount}
                                  </span>
                                )}
                              </div>
                            </>
                            );
                          }}
                        </NavLink>

                        {isSettingsItem && settingsExpanded && (
                          <div className={clsx("hidden lg:block ml-5 pl-3 border-l border-[#1c2d46] space-y-0.5 py-0.5", desktopCollapsed && "lg:hidden")}>
                            {SETTINGS_SUB_ITEMS.map((sub) => {
                              const SubIcon = sub.icon;
                              const isSubActive = Boolean(activeSettingsTab && sub.tabs.includes(activeSettingsTab));
                              const hasChildren = Boolean(sub.children?.length);
                              const isGroupOpen = hasChildren && expandedGroups[sub.id];
                              return (
                                <div key={sub.path} className="space-y-0.5">
                                  <NavLink
                                    to={sub.path}
                                    onClick={() => {
                                      setSidebarOpen(false);
                                      if (hasChildren) {
                                        setExpandedGroups((prev) => ({
                                          ...prev,
                                          [sub.id]: isSubActive ? !prev[sub.id] : true,
                                        }));
                                      }
                                    }}
                                    className={clsx(
                                      'flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors',
                                      isSubActive
                                        ? 'bg-[#0d274a]/80 text-white font-semibold border border-[#1b3d68]/60'
                                        : 'text-[#839eb5] hover:text-slate-100 hover:bg-slate-800/40 font-medium border border-transparent'
                                    )}
                                  >
                                    <span className="flex items-center gap-2.5 min-w-0">
                                      <SubIcon className={clsx('w-3.5 h-3.5 shrink-0', isSubActive ? 'text-cyan-400' : 'text-[#839eb5]')} />
                                      <span className="truncate">{sub.name}</span>
                                    </span>
                                    {hasChildren && (
                                      <span
                                        role="button"
                                        tabIndex={-1}
                                        aria-label={isGroupOpen ? `Collapse ${sub.name}` : `Expand ${sub.name}`}
                                        onClick={(e) => {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          setExpandedGroups((prev) => ({ ...prev, [sub.id]: !prev[sub.id] }));
                                        }}
                                        className="p-0.5 rounded text-[#839eb5] hover:text-white shrink-0"
                                      >
                                        <ChevronDown className={clsx('w-3.5 h-3.5 transition-transform duration-150', isGroupOpen && 'rotate-180')} />
                                      </span>
                                    )}
                                  </NavLink>

                                  {hasChildren && isGroupOpen && (
                                    <div className="ml-3.5 pl-2.5 border-l border-[#1c2d46]/80 space-y-0.5 py-0.5">
                                      {sub.children.map((child) => {
                                        const ChildIcon = child.icon;
                                        const isChildActive = activeSettingsTab === child.tab;
                                        return (
                                          <NavLink
                                            key={child.path}
                                            to={child.path}
                                            onClick={() => setSidebarOpen(false)}
                                            className={clsx(
                                              'flex items-center gap-2 rounded-md px-2 py-1 text-[12px] transition-colors',
                                              isChildActive
                                                ? 'text-white bg-white/[0.06] font-semibold'
                                                : 'text-[#839eb5] hover:text-slate-100 hover:bg-slate-800/30 font-medium'
                                            )}
                                          >
                                            <ChildIcon className={clsx('w-3 h-3 shrink-0', isChildActive ? 'text-cyan-400' : 'text-[#839eb5]')} />
                                            <span className="truncate">{child.name}</span>
                                          </NavLink>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            {/* Subtle Slate/Cyan custom scrollbar */}
            {scrollState.canScroll && (
              <div className="absolute right-1 top-2.5 bottom-2.5 w-1 bg-slate-800/20 dark:bg-white/5 rounded-full pointer-events-none z-30">
                {/* Top animated chevron indicator when more content is above */}
                {scrollState.thumbTop > 4 && (
                  <div className="absolute -top-2.5 -left-1 flex justify-center w-3 animate-bounce opacity-80">
                    <svg className="w-2.5 h-2.5 text-cyan-500/80 dark:text-cyan-400/80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="6 15 12 9 18 15" />
                    </svg>
                  </div>
                )}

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
                  <div className="absolute -bottom-2.5 -left-1 flex justify-center w-3 animate-bounce opacity-80">
                    <svg className="w-2.5 h-2.5 text-cyan-500/80 dark:text-cyan-400/80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className={clsx(
            "relative shrink-0 px-3 pb-3 pt-1",
            desktopCollapsed && "lg:px-2 lg:pb-2"
          )}>
            <div className={clsx(
              "flex items-center justify-around",
              desktopCollapsed && "lg:flex-col lg:gap-0.5"
            )}>
              <a
                href="https://bdekker.nl"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setSidebarOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg opacity-70 hover:opacity-100 hover:bg-white/5 transition-all"
                aria-label="Created by BDekker.nl"
                title="Created by BDekker.nl"
              >
                <img src={bdekkerLogo} alt="" className="h-5 w-5 object-contain" />
              </a>
              <a
                href="https://github.com/Hoaxr/Atlas"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setSidebarOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
                aria-label="Atlas on GitHub (opens in new tab)"
                title="Atlas on GitHub"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 .9a11.1 11.1 0 0 0-3.51 21.63c.56.1.76-.24.76-.54v-2.1c-3.1.67-3.76-1.32-3.76-1.32-.5-1.29-1.24-1.63-1.24-1.63-1.01-.69.08-.68.08-.68 1.12.08 1.71 1.15 1.71 1.15 1 .1.67 2.3 3.82 1.61.1-.72.39-1.21.71-1.49-2.47-.28-5.07-1.24-5.07-5.51 0-1.22.44-2.22 1.15-3-.12-.28-.5-1.42.11-2.95 0 0 .94-.3 3.05 1.15a10.6 10.6 0 0 1 5.55 0c2.11-1.45 3.05-1.15 3.05-1.15.61 1.53.23 2.67.11 2.95.71.78 1.15 1.78 1.15 3 0 4.28-2.61 5.23-5.09 5.51.4.35.76 1.02.76 2.06v3.05c0 .3.2.65.77.54A11.1 11.1 0 0 0 12 .9Z" />
                </svg>
              </a>
              <a
                href="https://hub.docker.com/r/bdekkernl/atlas"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setSidebarOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
                aria-label="Atlas on Docker Hub (opens in new tab)"
                title="Atlas on Docker Hub"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M1.5 13.5h20.2c-.3 3.8-3.2 6.5-7.4 6.5H9c-4.2 0-7.1-2.3-7.5-6.5Zm5.1-4.1h2.7v2.7H6.6V9.4Zm3.2 0h2.7v2.7H9.8V9.4Zm3.2 0h2.7v2.7H13V9.4Zm-3.2-3.2h2.7v2.7H9.8V6.2Zm3.2 0h2.7v2.7H13V6.2Zm3.2 3.2h2.7v2.7h-2.7V9.4Zm5.6 1.3c.1-.9-.3-1.7-1-2.2.7-.2 1.5-.1 2.2.3-.2.9-.6 1.5-1.2 1.9Z" />
                </svg>
              </a>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        <TopBar
          user={user}
          updateUrl={updateUrl}
          updateAheadBy={updateAheadBy}
          mobileAppUpdate={mobileAppUpdate}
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
          sidebarCollapsed={desktopHidden}
          onToggleSidebar={toggleSidebar}
        />

        <main className={clsx("flex-1 min-h-0 min-w-0 w-full overflow-y-auto overflow-x-hidden relative z-10", currentTrack && "pb-24")}>
          <div
            className="p-3 sm:p-4 md:p-6 lg:p-8 w-full max-w-full overflow-x-clip"
            style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
          >
            <Outlet context={{ updateUrl, isLatest }} />
          </div>
        </main>
      </div>

      {/* Floating Background Subtitle Job Progress Banner */}
      <SubtitleJobBanner />

      {/* Floating Audio Player for Music */}
      <MusicPlayerBar sidebarMode={desktopMode} />
    </div>
  );
}
