import { useState, useEffect, useMemo, useCallback, forwardRef } from 'react';
import { motion } from 'framer-motion';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { VirtuosoGrid } from 'react-virtuoso';
import {
  Music as MusicIcon, Search, Plus, LayoutGrid, Grid3x3, List, Disc, Mic2, FileAudio,
  CheckCircle2, AlertCircle, Loader2, X,
  Play, Sparkles, Filter, RotateCcw,
  CheckSquare, Square, Trash2, Eye, EyeOff,
  Bookmark, ArrowUpDown
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { cachedMusic, setCachedMusic } from '../lib/libraryCache';
import { formatSize, formatAudioDuration as formatDuration } from '../lib/format';
import { artistImageUrl, albumCoverUrl } from '../lib/posterUrl';
import { useGlobalPosterSize, getPosterCardScale } from '../lib/posterSize';
import useWebSocket from '../lib/useWebSocket';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import AddArtistModal from '../components/music/AddArtistModal';
import ManualSearchModal from '../components/ManualSearchModal';
import AlbumCard from '../components/music/AlbumCard';
import EmptyState from '../components/shared/EmptyState';
import { FilterSelect } from '../components/shared/FilterSelect';

export default function Music() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [scrollElement, setScrollElement] = useState(() => (typeof document !== 'undefined' ? document.querySelector('main') : null));
  useEffect(() => {
    if (!scrollElement) setScrollElement(document.querySelector('main'));
  }, [scrollElement]);

  // Audio player hook
  const { playTrack, playAlbum, currentTrack, isPlaying, togglePlay } = useAudioPlayer();

  // Tab: 'albums' | 'artists' | 'tracks'
  const activeTab = searchParams.get('tab') || 'albums';
  const setTab = (t) => setSearchParams({ tab: t });

  // Data states
  const [artists, setArtists] = useState(() => cachedMusic?.artists || []);
  const [albums, setAlbums] = useState(() => cachedMusic?.albums || []);
  const [tracks, setTracks] = useState(() => cachedMusic?.tracks || []);
  const [musicPaths, setMusicPaths] = useState(() => cachedMusic?.musicPaths || []);
  const [_stats, setStats] = useState(() => cachedMusic?.stats || null);
  const [loading, setLoading] = useState(() => !cachedMusic);

  // Filters
  const [statusFilter, setStatusFilter] = useState('all'); // all, downloaded, missing, monitored
  const [typeFilter, setTypeFilter] = useState('all'); // all, album, single_ep, compilation
  const [formatFilter, setFormatFilter] = useState('all'); // all, flac, mp3
  const [sortKey, setSortKey] = useState('added_desc');
  const [showFilters, setShowFilters] = useState(false);
  const [layoutMode, setLayoutMode] = useState(() => localStorage.getItem('atlas_music_layout') || 'grid');

  // Active filter count
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (statusFilter !== 'all') count++;
    if (activeTab === 'albums' && typeFilter !== 'all') count++;
    if (activeTab === 'albums' && formatFilter !== 'all') count++;
    return count;
  }, [statusFilter, typeFilter, formatFilter, activeTab]);

  const clearAllFilters = () => {
    setStatusFilter('all');
    setTypeFilter('all');
    setFormatFilter('all');
  };

  // Poster card sizing
  const [posterSize, setPosterSize] = useGlobalPosterSize();

  // Batch selection states
  const [selectMode, setSelectMode] = useState(false);
  const [selectedAlbumIds, setSelectedAlbumIds] = useState(new Set());
  const [batchProcessing, setBatchProcessing] = useState(false);

  // Modals
  const [addArtistOpen, setAddArtistOpen] = useState(false);
  const [manualSearchAlbum, setManualSearchAlbum] = useState(null);
  const [artistActionId, setArtistActionId] = useState(null); // artist currently running a search action

  const setLayout = (mode) => {
    setLayoutMode(mode);
    localStorage.setItem('atlas_music_layout', mode);
  };

  const updatePosterSize = (val) => {
    setPosterSize(val);
  };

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
      <div {...props} className="w-full h-full">
        {children}
      </div>
    ),
  }), []);

  // Fetch data
  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [artistsRes, albumsRes, tracksRes, statsRes, pathsRes] = await Promise.allSettled([
        api.get('/library/music/artists'),
        api.get('/library/music/albums'),
        api.get('/library/music/tracks?limit=250'),
        api.get('/library/music/stats'),
        api.get('/library/paths')
      ]);

      const nextArtists = artistsRes.status === 'fulfilled' && artistsRes.value.data.status === 'success'
        ? (artistsRes.value.data.data || []) : (cachedMusic?.artists || []);
      const nextAlbums = albumsRes.status === 'fulfilled' && albumsRes.value.data.status === 'success'
        ? (albumsRes.value.data.data || []) : (cachedMusic?.albums || []);
      const nextTracks = tracksRes.status === 'fulfilled' && tracksRes.value.data.status === 'success'
        ? (tracksRes.value.data.data || []) : (cachedMusic?.tracks || []);
      const nextStats = statsRes.status === 'fulfilled' && statsRes.value.data.status === 'success'
        ? (statsRes.value.data.data || null) : (cachedMusic?.stats || null);
      const nextPaths = pathsRes.status === 'fulfilled' && pathsRes.value.data.status === 'success'
        ? (pathsRes.value.data.data || []).filter((p) => p.type === 'music') : (cachedMusic?.musicPaths || []);

      if (artistsRes.status === 'fulfilled' && artistsRes.value.data.status === 'success') setArtists(nextArtists);
      if (albumsRes.status === 'fulfilled' && albumsRes.value.data.status === 'success') setAlbums(nextAlbums);
      if (tracksRes.status === 'fulfilled' && tracksRes.value.data.status === 'success') setTracks(nextTracks);
      if (statsRes.status === 'fulfilled' && statsRes.value.data.status === 'success') setStats(nextStats);
      if (pathsRes.status === 'fulfilled' && pathsRes.value.data.status === 'success') setMusicPaths(nextPaths);

      setCachedMusic({
        artists: nextArtists,
        albums: nextAlbums,
        tracks: nextTracks,
        stats: nextStats,
        musicPaths: nextPaths,
      });

      if (artistsRes.status === 'rejected' && albumsRes.status === 'rejected') {
        toast.error('Failed to load music library', { id: 'music-load-error' });
      }
    } catch (err) {
      console.error('Failed to load music library:', err);
      toast.error('Failed to load music library', { id: 'music-load-error' });
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(Boolean(cachedMusic));
  }, [fetchData]);

  const { onEvent } = useWebSocket();
  useEffect(() => {
    return onEvent((data) => {
      if (
        data.type === 'MUSIC_ADDED' ||
        data.type === 'ALBUM_ADDED' ||
        (data.message && data.message.toLowerCase().includes('scan complete'))
      ) {
        fetchData(true);
      }
    });
  }, [onEvent, fetchData]);

  // Batch actions
  const toggleSelectAlbum = (id) => {
    setSelectedAlbumIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchAction = async (action) => {
    if (selectedAlbumIds.size === 0) return;
    setBatchProcessing(true);
    try {
      const albumIds = Array.from(selectedAlbumIds);
      const res = await api.post('/library/music/albums/bulk', { action, albumIds });
      if (res.data.status === 'success') {
        toast.success(res.data.message);
        setSelectedAlbumIds(new Set());
        setSelectMode(false);
        fetchData(true);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to perform ${action}`);
    } finally {
      setBatchProcessing(false);
    }
  };

  // ── Artist card actions ────────────────────────────────────────────────────

  const handleArtistSearch = async (artist) => {
    setArtistActionId(artist.id);
    try {
      const res = await api.post(`/library/music/artists/${artist.id}/search`);
      if (res.data.status === 'success') toast.success(res.data.message || 'Searching missing albums');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to trigger search');
    } finally {
      setArtistActionId(null);
    }
  };

  const handleArtistMonitorToggle = async (artist) => {
    try {
      const newMonitored = artist.monitored ? 0 : 1;
      await api.put(`/library/music/artists/${artist.id}`, { monitored: newMonitored });
      setArtists((prev) => prev.map((a) => (a.id === artist.id ? { ...a, monitored: newMonitored } : a)));
      toast.success(newMonitored ? 'Artist monitored' : 'Artist unmonitored');
    } catch {
      toast.error('Failed to update monitoring status');
    }
  };

  // ── Filtering and Sorting ──────────────────────────────────────────────────

  const filteredAlbums = useMemo(() => {
    return albums
      .filter((album) => {
        if (statusFilter === 'downloaded' && album.status !== 'downloaded' && !(Number(album.downloaded_tracks) > 0)) return false;
        if (statusFilter === 'partial' && album.status !== 'partial') return false;
        if (statusFilter === 'missing' && (album.status === 'downloaded' || album.status === 'partial')) return false;
        if (statusFilter === 'monitored' && !album.monitored) return false;

        if (typeFilter !== 'all') {
          const t = (album.album_type || '').toLowerCase();
          if (typeFilter === 'album' && t !== 'album') return false;
          if (typeFilter === 'single_ep' && t !== 'single' && t !== 'ep') return false;
          if (typeFilter === 'compilation' && t !== 'compilation') return false;
        }

        if (formatFilter !== 'all') {
          const f = (album.file_format || '').toLowerCase();
          if (formatFilter === 'flac' && !f.includes('flac')) return false;
          if (formatFilter === 'mp3' && !f.includes('mp3')) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortKey === 'title_asc') return (a.title || '').localeCompare(b.title || '');
        if (sortKey === 'artist_asc') return (a.artist_name || '').localeCompare(b.artist_name || '');
        if (sortKey === 'year_desc') return (b.year || 0) - (a.year || 0);
        if (sortKey === 'year_asc') return (a.year || 0) - (b.year || 0);
        if (sortKey === 'tracks_desc') return (b.track_count || 0) - (a.track_count || 0);
        return new Date(b.added_at || 0) - new Date(a.added_at || 0);
      });
  }, [albums, statusFilter, typeFilter, formatFilter, sortKey]);

  const filteredArtists = useMemo(() => {
    return artists
      .filter((artist) => {
        if (statusFilter === 'monitored' && !artist.monitored) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortKey === 'name_desc') return (b.name || '').localeCompare(a.name || '');
        if (sortKey === 'albums_desc') return (b.album_count || 0) - (a.album_count || 0);
        if (sortKey === 'name_asc') return (a.name || '').localeCompare(b.name || '');
        return new Date(b.added_at || 0) - new Date(a.added_at || 0);
      });
  }, [artists, statusFilter, sortKey]);

  const filteredTracks = useMemo(() => {
    return tracks
      .filter((track) => {
        if (statusFilter === 'downloaded' && track.status !== 'downloaded') return false;
        if (statusFilter === 'missing' && track.status === 'downloaded') return false;
        return true;
      })
      .sort((a, b) => {
        if (sortKey === 'title_asc') return (a.title || '').localeCompare(b.title || '');
        if (sortKey === 'artist_asc') return (a.artist_name || '').localeCompare(b.artist_name || '');
        if (sortKey === 'duration_desc') return (b.duration || 0) - (a.duration || 0);
        if (sortKey === 'size_desc') return (b.file_size || 0) - (a.file_size || 0);
        return (a.track_number || 0) - (b.track_number || 0);
      });
  }, [tracks, statusFilter, sortKey]);

  const activeCount = activeTab === 'artists' ? filteredArtists.length : activeTab === 'albums' ? filteredAlbums.length : filteredTracks.length;
  const activeCountLabel = activeTab === 'artists'
    ? `${activeCount} ${activeCount === 1 ? 'artist' : 'artists'}`
    : activeTab === 'albums'
      ? `${activeCount} ${activeCount === 1 ? 'album' : 'albums'}`
      : `${activeCount} ${activeCount === 1 ? 'track' : 'tracks'}`;
  const sliderPercent = Math.min(100, Math.max(0, ((posterSize - 90) / (240 - 90)) * 100));
  const cardScale = useMemo(() => getPosterCardScale(posterSize), [posterSize]);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2 sm:gap-3 !mb-0">
              <MusicIcon className="w-6 h-6 sm:w-8 sm:h-8 text-cyan-400 shrink-0" />
              <span className="truncate">Music</span>
            </h1>
            <p className="text-xs sm:text-base text-slate-400 mt-0.5 sm:mt-1 hidden sm:block !mb-0">
              Your tracked and imported media collection.
            </p>
          </div>

          <button
            onClick={() => setAddArtistOpen(true)}
            className="flex items-center gap-1.5 px-5 h-10 bg-gradient-to-b from-[#38a7f4] to-[#2291ea] hover:from-[#47b2fc] hover:to-[#2e9ef4] text-slate-950 rounded-2xl text-sm font-semibold transition-all shadow-sm active:scale-95 shrink-0"
            title="Add Music"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" /> <span>Add Music</span>
          </button>
        </div>
      </div>

      {/* Banner if no music mounts configured */}
      {!loading && musicPaths.length === 0 && (
        <div className="rounded-xl p-3.5 bg-amber-500/10 border border-amber-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-amber-500/15 text-amber-400 shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold text-amber-300">No Music Mount Configured</p>
              <p className="text-[11px] text-slate-400">
                Configure your music root folder under Settings &rarr; Library Management so Atlas knows where your audio files live.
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

      {/* ── Floating Batch Action Bar ────────────────────────────────────────── */}
      {selectMode && selectedAlbumIds.size > 0 && (
        <div className="fixed bottom-24 sm:bottom-6 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-30 bg-slate-900 border border-slate-800 px-3 sm:px-4 py-2 rounded-xl shadow-2xl shadow-black/60 flex flex-wrap items-center justify-center gap-2 sm:gap-3 animate-fade-in">
          <span className="text-xs font-bold text-cyan-400">
            {selectedAlbumIds.size} selected
          </span>

          <div className="h-4 w-px bg-slate-800" />

          <button
            onClick={() => handleBatchAction('search')}
            disabled={batchProcessing}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center gap-1 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Search
          </button>

          <button
            onClick={() => handleBatchAction('monitor')}
            disabled={batchProcessing}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-750 text-slate-200 flex items-center gap-1 transition-colors"
          >
            <Eye className="w-3.5 h-3.5 text-cyan-400" />
            Monitor
          </button>

          <button
            onClick={() => handleBatchAction('unmonitor')}
            disabled={batchProcessing}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-750 text-slate-200 flex items-center gap-1 transition-colors"
          >
            <EyeOff className="w-3.5 h-3.5 text-slate-400" />
            Unmonitor
          </button>

          <button
            onClick={() => {
              if (window.confirm(`Are you sure you want to remove ${selectedAlbumIds.size} albums?`)) {
                handleBatchAction('delete');
              }
            }}
            disabled={batchProcessing}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 flex items-center gap-1 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>

          <button
            onClick={() => setSelectedAlbumIds(new Set())}
            className="p-1 rounded-lg text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── Controls Toolbar (Matches Movies / Shows Dashboard) ───────────── */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 lg:gap-3">
          {/* Animated Sub-tabs */}
          <div className="relative flex items-center self-start bg-[#101e31] p-1 rounded-xl border border-[#1c2d46] shadow-inner select-none shrink-0 max-w-full overflow-x-auto scrollbar-none">
            {[
              { key: 'albums', label: 'Albums', icon: Disc, count: albums.length },
              { key: 'artists', label: 'Artists', icon: Mic2, count: artists.length },
              { key: 'tracks', label: 'Tracks', icon: FileAudio, count: tracks.length },
            ].map(({ key, label, icon: Icon, count }) => {
              const isActive = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`relative h-8 px-2.5 sm:px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors duration-150 shrink-0 ${isActive ? 'text-slate-950 font-bold' : 'text-slate-200 hover:text-white'
                    }`}
                >
                  {isActive && (
                    <motion.div
                      layoutId="music-tab-slider"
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

          {/* Sort, Filters, Select + Right side controls */}
          <div className="flex items-center justify-between gap-2 sm:gap-3 flex-1 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">

            {/* Sort Select */}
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
              {activeTab === 'albums' ? (
                <>
                  <option value="added_desc">Recently Added</option>
                  <option value="title_asc">Title (A-Z)</option>
                  <option value="artist_asc">Artist (A-Z)</option>
                  <option value="year_desc">Year (Newest)</option>
                  <option value="year_asc">Year (Oldest)</option>
                  <option value="tracks_desc">Most Tracks</option>
                </>
              ) : activeTab === 'tracks' ? (
                <>
                  <option value="added_desc">Track Order</option>
                  <option value="title_asc">Title (A-Z)</option>
                  <option value="artist_asc">Artist (A-Z)</option>
                  <option value="duration_desc">Longest</option>
                  <option value="size_desc">Largest</option>
                </>
              ) : (
                <>
                  <option value="added_desc">Recently Added</option>
                  <option value="name_asc">Name (A-Z)</option>
                  <option value="name_desc">Name (Z-A)</option>
                  <option value="albums_desc">Most Albums</option>
                </>
              )}
            </FilterSelect>

            {/* Filters Toggle Button */}
            <button
              onClick={() => setShowFilters(!showFilters)}
              title="Filters"
              aria-label="Filters"
              className={`relative w-9 h-9 sm:w-auto sm:h-auto p-0 sm:px-3.5 sm:py-2 flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium rounded-xl border transition-colors shrink-0 ${showFilters || activeFilterCount > 0
                ? 'bg-[#0d2b51] text-[#e7ecf6] border-[#1b4273] shadow-sm'
                : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-slate-600 hover:text-white'
                }`}
            >
              <Filter className={`w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 ${showFilters || activeFilterCount > 0 ? 'text-cyan-400' : 'text-slate-400'}`} />
              <span className="hidden sm:inline">Filters</span>
              {activeFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 sm:static sm:top-auto sm:right-auto bg-cyan-500 text-slate-950 rounded-full min-w-[16px] h-4 sm:min-w-0 sm:h-auto sm:px-1.5 sm:py-0.2 text-[10px] font-bold flex items-center justify-center sm:ml-0.5 shadow-sm">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {activeTab === 'albums' && (
              <button
                onClick={() => {
                  if (selectMode) setSelectedAlbumIds(new Set());
                  setSelectMode(!selectMode);
                }}
                className={`w-9 h-9 sm:w-auto sm:h-auto p-0 sm:px-3.5 sm:py-2 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors shrink-0 ${selectMode
                  ? 'bg-[#0d2b51] text-[#e7ecf6] border-[#1b4273] shadow-sm'
                  : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-slate-600 hover:text-white'
                  }`}
                title="Toggle Select Mode"
              >
                {selectMode ? <CheckSquare className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-cyan-400" /> : <Square className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-400" />}
                <span className="hidden md:inline">Select</span>
              </button>
            )}
          </div>

          {/* Right side: Count + Grid/List toggle + Poster size slider */}
          <div className="flex items-center justify-end gap-3 sm:gap-4 shrink-0 ml-auto">
            <span className="text-xs text-slate-400 font-medium hidden sm:inline truncate">
              {activeCountLabel}
            </span>

            {activeTab !== 'tracks' && (
              <div className="relative flex items-center bg-[#101e31] p-1 rounded-xl border border-[#1c2d46] shadow-inner select-none shrink-0">
                <button
                  type="button"
                  onClick={() => setLayout('grid')}
                  className={`relative h-8 px-3.5 flex items-center justify-center rounded-lg text-xs font-semibold transition-colors duration-150 ${layoutMode === 'grid' ? 'text-slate-950 font-bold' : 'text-slate-100 hover:text-white'
                    }`}
                  title="Grid View"
                >
                  {layoutMode === 'grid' && (
                    <motion.div
                      layoutId="music-view-slider"
                      className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                      transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                    />
                  )}
                  <LayoutGrid className={`relative z-10 w-4 h-4 transition-colors duration-150 ${layoutMode === 'grid' ? 'text-slate-950' : 'text-slate-100'}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setLayout('list')}
                  className={`relative h-8 px-3.5 flex items-center justify-center rounded-lg text-xs font-semibold transition-colors duration-150 ${layoutMode === 'list' ? 'text-slate-950 font-bold' : 'text-slate-100 hover:text-white'
                    }`}
                  title="List View"
                >
                  {layoutMode === 'list' && (
                    <motion.div
                      layoutId="music-view-slider"
                      className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                      transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                    />
                  )}
                  <List className={`relative z-10 w-4 h-4 transition-colors duration-150 ${layoutMode === 'list' ? 'text-slate-950' : 'text-slate-100'}`} />
                </button>
              </div>
            )}

            {layoutMode === 'grid' && activeTab !== 'tracks' && (
              <div className="hidden sm:flex items-center gap-2 bg-[#101e31] px-2.5 py-1.5 rounded-xl border border-[#1c2d46] shadow-inner select-none shrink-0">
                <button
                  type="button"
                  onClick={() => updatePosterSize(Math.max(90, posterSize - 15))}
                  className="p-0.5 text-slate-400 hover:text-white transition-colors"
                  title="Smaller cards"
                  aria-label="Smaller cards"
                >
                  <Grid3x3 className="w-3.5 h-3.5" />
                </button>
                <input
                  type="range"
                  min="90"
                  max="240"
                  step="5"
                  value={posterSize}
                  onChange={(e) => updatePosterSize(Number(e.target.value))}
                  onDoubleClick={() => updatePosterSize(180)}
                  title={`Card size: ${posterSize}px (double-click to reset)`}
                  aria-label="Card size"
                  style={{
                    background: `linear-gradient(to right, #38a7f4 0%, #38a7f4 ${sliderPercent}%, #101e31 ${sliderPercent}%, #101e31 100%)`
                  }}
                  className="w-20 md:w-28 h-1.5 rounded-full appearance-none cursor-pointer border border-[#1c2d46] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#42a8f8] [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#42a8f8] [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => updatePosterSize(Math.min(240, posterSize + 15))}
                  className="p-0.5 text-slate-400 hover:text-white transition-colors"
                  title="Larger cards"
                  aria-label="Larger cards"
                >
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
          {layoutMode === 'grid' && activeTab !== 'tracks' && (
            <div className="flex items-center gap-2 shrink-0 bg-[#101e31] px-2.5 py-1 rounded-xl border border-[#1c2d46] shadow-inner select-none">
              <button
                type="button"
                onClick={() => updatePosterSize(Math.max(90, posterSize - 15))}
                className="p-1 text-slate-400 hover:text-white transition-colors"
                title="Smaller cards"
                aria-label="Smaller cards"
              >
                <Grid3x3 className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min="90"
                max="240"
                step="5"
                value={posterSize}
                onChange={(e) => updatePosterSize(Number(e.target.value))}
                onDoubleClick={() => updatePosterSize(180)}
                title={`Card size: ${posterSize}px`}
                aria-label="Card size"
                style={{
                  background: `linear-gradient(to right, #38a7f4 0%, #38a7f4 ${sliderPercent}%, #101e31 ${sliderPercent}%, #101e31 100%)`
                }}
                className="w-24 xs:w-28 h-1.5 rounded-full appearance-none cursor-pointer border border-[#1c2d46] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#42a8f8] [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#42a8f8] [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:cursor-pointer"
              />
              <button
                type="button"
                onClick={() => updatePosterSize(Math.min(240, posterSize + 15))}
                className="p-1 text-slate-400 hover:text-white transition-colors"
                title="Larger cards"
                aria-label="Larger cards"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Expandable Advanced Filters Drawer */}
        {showFilters && (
          <div className="p-3 sm:p-4 rounded-xl bg-slate-900/60 border border-slate-800/80 mt-1">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-center gap-2 mb-1">
              <FilterSelect
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                label="All Statuses"
              >
                <option value="monitored">Monitored</option>
                <option value="downloaded">Downloaded</option>
                <option value="partial">Partial</option>
                <option value="missing">Missing</option>
              </FilterSelect>

              {activeTab === 'albums' && (
                <FilterSelect
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  label="All Types"
                >
                  <option value="album">Studio Albums</option>
                  <option value="single_ep">Singles & EPs</option>
                  <option value="compilation">Compilations</option>
                </FilterSelect>
              )}

              {activeTab === 'albums' && (
                <FilterSelect
                  value={formatFilter}
                  onChange={(e) => setFormatFilter(e.target.value)}
                  label="All Formats"
                >
                  <option value="flac">FLAC / Lossless</option>
                  <option value="mp3">MP3 / Compressed</option>
                </FilterSelect>
              )}

              {activeFilterCount > 0 && (
                <button
                  onClick={clearAllFilters}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-rose-400 bg-slate-800/60 hover:bg-rose-500/10 px-2.5 py-1.5 rounded-xl border border-white/5 hover:border-rose-500/20 transition-all"
                >
                  <RotateCcw className="w-3 h-3" /> Clear filters
                </button>
              )}
            </div>
          </div>
        )}

        {/* Active Filter Pills Bar */}
        {activeFilterCount > 0 && (
          <div className="flex items-center flex-wrap gap-1.5 px-1 py-1">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mr-1">Active:</span>
            {statusFilter !== 'all' && (
              <span className="inline-flex items-center gap-1 text-xs bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-2 py-0.5 rounded-full">
                Status: {statusFilter}
                <button onClick={() => setStatusFilter('all')} className="hover:text-white transition-colors">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {activeTab === 'albums' && typeFilter !== 'all' && (
              <span className="inline-flex items-center gap-1 text-xs bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-2 py-0.5 rounded-full">
                Type: {typeFilter}
                <button onClick={() => setTypeFilter('all')} className="hover:text-white transition-colors">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {activeTab === 'albums' && formatFilter !== 'all' && (
              <span className="inline-flex items-center gap-1 text-xs bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-2 py-0.5 rounded-full">
                Format: {formatFilter}
                <button onClick={() => setFormatFilter('all')} className="hover:text-white transition-colors">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            <button
              onClick={clearAllFilters}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-rose-400 bg-slate-800/60 hover:bg-rose-500/10 px-2 py-0.5 rounded-full border border-white/5 hover:border-rose-500/20 transition-all ml-1"
            >
              <RotateCcw className="w-3 h-3" /> Clear all
            </button>
          </div>
        )}
      </div>

      {/* ── Content Area (Matches Movies / Shows Dashboard) ───────────────── */}
      <div className="relative min-h-[calc(100vh-200px)] pt-2 pb-24 sm:pb-6">
          {loading ? null : (
            <>
              {/* ── ALBUMS TAB ──────────────────────────────────────────────── */}
              {activeTab === 'albums' && (
                <>
                  {filteredAlbums.length === 0 ? (
                    <EmptyState
                      icon="album"
                      title="No albums found"
                      description={
                        albums.length === 0
                          ? 'Click "+ Add Music" above to import your favorite music.'
                          : 'Try adjusting your search or filters.'
                      }
                    />
                  ) : layoutMode === 'grid' ? (
                    <div
                      className="relative z-20"
                      style={{ '--poster-size': `${posterSize}px` }}
                    >
                      <VirtuosoGrid
                        customScrollParent={scrollElement}
                        overscan={2000}
                        initialItemCount={Math.min(40, filteredAlbums.length)}
                        data={filteredAlbums}
                        components={gridComponents}
                        itemContent={(_index, album) => (
                          <AlbumCard
                            key={album.id}
                            album={album}
                            subtitleMode="artist"
                            selectMode={selectMode}
                            isSelected={selectedAlbumIds.has(album.id)}
                            onToggleSelect={toggleSelectAlbum}
                            onManualSearch={setManualSearchAlbum}
                            cardScale={cardScale}
                          />
                        )}
                      />
                    </div>
                  ) : (
                    /* Albums List View (Matches Movies Table View) */
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/5 text-slate-400 text-sm">
                            <th className="py-3 px-2 font-medium w-8">
                              <button
                                onClick={() => {
                                  if (selectedAlbumIds.size === filteredAlbums.length && filteredAlbums.length > 0) {
                                    setSelectedAlbumIds(new Set());
                                  } else {
                                    setSelectedAlbumIds(new Set(filteredAlbums.map((a) => a.id)));
                                    setSelectMode(true);
                                  }
                                }}
                                className="p-2 -m-2 rounded hover:bg-slate-700 transition-colors"
                                title="Select All"
                                aria-label={selectedAlbumIds.size === filteredAlbums.length && filteredAlbums.length > 0 ? 'Deselect all' : 'Select all'}
                              >
                                {selectedAlbumIds.size === filteredAlbums.length && filteredAlbums.length > 0 ? (
                                  <CheckSquare className="w-4 h-4 text-cyan-400" />
                                ) : selectedAlbumIds.size > 0 ? (
                                  <div className="w-4 h-4 rounded border-2 border-cyan-400/50 bg-cyan-400/20" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-600 hover:text-slate-400 transition-colors" />
                                )}
                              </button>
                            </th>
                            <th className="py-3 px-3 sm:px-4 font-medium">Title</th>
                            <th className="hidden sm:table-cell py-3 px-4 font-medium">Artist</th>
                            <th className="hidden md:table-cell py-3 px-4 font-medium">Year</th>
                            <th className="hidden md:table-cell py-3 px-4 font-medium">Tracks</th>
                            <th className="hidden lg:table-cell py-3 px-4 font-medium">Format</th>
                            <th className="py-3 px-3 sm:px-4 font-medium">Status</th>
                            <th className="py-3 px-3 sm:px-4 font-medium w-24 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {filteredAlbums.map((album) => {
                            const isDownloaded = album.status === 'downloaded';
                            const isPartial = album.status === 'partial';
                            const isSelected = selectedAlbumIds.has(album.id);

                            return (
                              <tr
                                key={album.id}
                                className={`hover:bg-slate-800/50 cursor-pointer transition-colors group ${isSelected ? 'bg-cyan-500/5 ring-1 ring-cyan-500/20' : ''}`}
                                onClick={() => {
                                  if (selectMode) {
                                    toggleSelectAlbum(album.id);
                                  } else {
                                    navigate(`/music/albums/${album.id}`);
                                  }
                                }}
                              >
                                <td className="py-2.5 px-2" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    onClick={() => {
                                      if (!selectMode) setSelectMode(true);
                                      toggleSelectAlbum(album.id);
                                    }}
                                    className="p-0.5 rounded hover:bg-slate-700 transition-colors"
                                    aria-label={isSelected ? `Deselect ${album.title}` : `Select ${album.title}`}
                                  >
                                    {isSelected ? (
                                      <CheckSquare className="w-4 h-4 text-cyan-400" />
                                    ) : (
                                      <Square className="w-4 h-4 text-slate-600 group-hover:text-slate-400" />
                                    )}
                                  </button>
                                </td>
                                <td className="py-2.5 px-3 sm:px-4 font-medium text-slate-200 group-hover:text-cyan-400 transition-colors">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Bookmark className={`w-4 h-4 shrink-0 ${album.monitored ? 'text-emerald-500 fill-emerald-500' : 'text-slate-600'}`} />
                                    <div className="min-w-0">
                                      <div className="truncate max-w-[150px] sm:max-w-none">{album.title}</div>
                                      <div className="sm:hidden text-xs text-slate-400 truncate max-w-[150px]">{album.artist_name}</div>
                                    </div>
                                  </div>
                                </td>
                                <td
                                  className="hidden sm:table-cell py-2.5 px-4 text-sm text-slate-400 hover:text-cyan-300 transition-colors"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigate(`/music/artists/${album.artist_id}`);
                                  }}
                                >
                                  {album.artist_name}
                                </td>
                                <td className="hidden md:table-cell py-2.5 px-4 text-sm text-slate-300 tabular-nums">{album.year || '—'}</td>
                                <td className="hidden md:table-cell py-2.5 px-4 text-sm text-slate-300 tabular-nums">
                                  {Math.max(album.expected_track_count || 0, album.track_count || 0)}
                                  {album.disc_count > 1 && (
                                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 font-medium whitespace-nowrap">
                                      {album.disc_count} Discs
                                    </span>
                                  )}
                                </td>
                                <td className="hidden lg:table-cell py-2.5 px-4">
                                  {(album.status === 'downloaded' || album.downloaded_tracks > 0) && album.file_format ? (
                                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/25 whitespace-nowrap">
                                      {album.file_format}
                                    </span>
                                  ) : (
                                    <span className="text-slate-600 text-xs">—</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 sm:px-4">
                                  {isDownloaded ? (
                                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                                      DOWNLOADED
                                    </span>
                                  ) : isPartial ? (
                                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap bg-amber-500/20 text-amber-400 border border-amber-500/30">
                                      PARTIAL
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap bg-rose-500/20 text-rose-400 border border-rose-500/30">
                                      MISSING
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 sm:px-4 text-right" onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center justify-end gap-1">
                                    {(isDownloaded || isPartial || Number(album.downloaded_tracks) > 0) && (
                                      <button
                                        onClick={() => playAlbum(album)}
                                        className="p-1.5 rounded-lg text-cyan-400 hover:bg-slate-800 transition-colors"
                                        title="Play Album"
                                      >
                                        <Play className="w-4 h-4 fill-cyan-400" />
                                      </button>
                                    )}
                                    <button
                                      onClick={() => setManualSearchAlbum(album)}
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-slate-800 transition-colors"
                                      title="Search releases"
                                    >
                                      <Search className="w-4 h-4" />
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
                </>
              )}

              {/* ── ARTISTS TAB ─────────────────────────────────────────────── */}
              {activeTab === 'artists' && (
                <>
                  {filteredArtists.length === 0 ? (
                    <EmptyState
                      icon="artist"
                      title="No artists found"
                      description='Click "+ Add Music" in the top bar to track artists from MusicBrainz.'
                    />
                  ) : layoutMode === 'grid' ? (
                    <div
                      className="relative z-20"
                      style={{ '--poster-size': `${posterSize}px` }}
                    >
                      <VirtuosoGrid
                        customScrollParent={scrollElement}
                        overscan={2000}
                        initialItemCount={Math.min(40, filteredArtists.length)}
                        data={filteredArtists}
                        components={gridComponents}
                        itemContent={(_index, artist) => {
                          const imgUrl = artist.image_url || artistImageUrl(artist);
                          const downloadedAlbums = artist.downloaded_albums || 0;
                          const totalAlbums = artist.album_count || 0;
                          const partialAlbums = artist.partial_albums || 0;
                          const isComplete = totalAlbums > 0 && downloadedAlbums >= totalAlbums && partialAlbums === 0;
                          const isPartial = !isComplete && (downloadedAlbums > 0 || partialAlbums > 0);
                          const isBusy = artistActionId === artist.id;

                          return (
                            <div
                              key={artist.id}
                              role="button"
                              tabIndex={0}
                              aria-label={`View ${artist.name}`}
                              onClick={() => navigate(`/music/artists/${artist.id}`)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  navigate(`/music/artists/${artist.id}`);
                                }
                              }}
                              className="group relative glass-panel interactive-glow-card rounded-xl overflow-hidden cursor-pointer flex flex-col transition-[transform,box-shadow,border-color] duration-300 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 hover:z-10 hover:shadow-[0_0_30px_-5px_rgba(6,182,212,0.25)] hover:border-cyan-500/40"
                            >
                              {/* Artist photo (square) */}
                              <div className="w-full aspect-square relative bg-slate-800 flex-shrink-0 overflow-hidden">
                                {/* Placeholder icon shown behind the image / when it fails */}
                                <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 text-center p-2 pointer-events-none">
                                  <Mic2 className="w-8 h-8 text-slate-600 mb-1" />
                                  <span className="text-[11px] text-slate-400 font-medium line-clamp-1 px-1">{artist.name}</span>
                                </div>

                                {/* Top-left: monitor toggle */}
                                <div
                                  style={{ top: `${cardScale.cornerOffset}px`, left: `${cardScale.cornerOffset}px` }}
                                  className="absolute z-20"
                                >
                                  <button
                                    onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleArtistMonitorToggle(artist); }}
                                    style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
                                    className={`rounded-full bg-slate-900/80 backdrop-blur border hover:bg-slate-800 transition-colors shadow-lg flex items-center justify-center group/mon ${artist.monitored ? 'border-emerald-500/30' : 'border-rose-500/30'}`}
                                    title={artist.monitored ? 'Monitored (click to unmonitor)' : 'Unmonitored (click to monitor)'}
                                    aria-label={artist.monitored ? 'Unmonitor artist' : 'Monitor artist'}
                                  >
                                    {artist.monitored ? (
                                      <Bookmark style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-emerald-500 fill-emerald-500 group-hover/mon:text-rose-400 group-hover/mon:fill-transparent" />
                                    ) : (
                                      <Bookmark style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-rose-400 group-hover/mon:text-emerald-400" />
                                    )}
                                  </button>
                                </div>

                                {/* Top-right: status badge (matches Movies / Shows) */}
                                <div
                                  style={{
                                    top: `${cardScale.cornerOffset}px`,
                                    right: `${cardScale.cornerOffset}px`,
                                    width: `${cardScale.badgeSize}px`,
                                    height: `${cardScale.badgeSize}px`,
                                  }}
                                  className={`absolute z-20 rounded-full bg-slate-900/80 backdrop-blur border shadow-lg flex items-center justify-center ${
                                    isComplete ? 'border-emerald-500/30' : isPartial ? 'border-amber-500/30' : 'border-rose-500/30'
                                  }`}
                                  title={isComplete ? 'Complete' : isPartial ? 'Partial' : 'Missing'}
                                >
                                  {isComplete ? (
                                    <CheckCircle2 style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-emerald-400 fill-emerald-400/20" />
                                  ) : (
                                    <AlertCircle style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className={isPartial ? 'text-amber-400' : 'text-rose-400'} />
                                  )}
                                </div>

                                {imgUrl ? (
                                  <img
                                    src={imgUrl}
                                    alt={artist.name}
                                    loading="lazy"
                                    decoding="async"
                                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                    className="w-full h-full object-cover relative z-10 transition-transform duration-500 ease-out group-hover:scale-105"
                                  />
                                ) : null}

                                {/* Hover overlay with quick search action */}
                                <div className="absolute inset-0 bg-slate-950/75 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-center justify-center gap-2 z-30 pointer-events-none">
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleArtistSearch(artist); }}
                                    disabled={isBusy}
                                    className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 shadow-lg pointer-events-auto disabled:opacity-60 transition-colors"
                                    title="Search missing albums"
                                  >
                                    {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                                    <span>Search Missing</span>
                                  </button>
                                </div>
                              </div>

                              {/* Info bar (matches Movies / Shows) */}
                              <div className="px-2.5 py-2 sm:px-3 sm:py-2.5 w-full flex-1 flex flex-col justify-center bg-gradient-to-b from-slate-800/95 to-slate-900/95 border-t border-white/10 group-hover:border-cyan-500/30 transition-colors">
                                <h3 className="font-semibold text-xs sm:text-sm text-slate-100 group-hover:text-cyan-400 transition-colors truncate tracking-wide" title={artist.name}>
                                  {artist.name}
                                </h3>
                                <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-slate-400 font-medium">
                                  <span className="truncate">{artist.disambiguation || 'Artist'}</span>
                                  {totalAlbums > 0 && (
                                    <span className={`shrink-0 tabular-nums font-semibold ${
                                      downloadedAlbums === 0 && partialAlbums === 0
                                        ? 'text-slate-400'
                                        : isComplete
                                          ? 'text-emerald-400'
                                          : 'text-amber-400'
                                    }`}>
                                      {downloadedAlbums}/{totalAlbums} albums
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        }}
                      />
                    </div>
                  ) : (
                    /* Artists List View (Matches Movies Table View) */
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/5 text-slate-400 text-sm">
                            <th className="py-3 px-3 sm:px-4 font-medium">Artist</th>
                            <th className="hidden md:table-cell py-3 px-4 font-medium">Disambiguation</th>
                            <th className="py-3 px-3 sm:px-4 font-medium">Albums</th>
                            <th className="hidden sm:table-cell py-3 px-4 font-medium">Tracks</th>
                            <th className="hidden sm:table-cell py-3 px-4 font-medium">Status</th>
                            <th className="py-3 px-3 sm:px-4 font-medium w-20 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {filteredArtists.map((artist) => {
                            const isBusy = artistActionId === artist.id;
                            return (
                              <tr
                                key={artist.id}
                                className="hover:bg-slate-800/50 transition-colors cursor-pointer group"
                                onClick={() => navigate(`/music/artists/${artist.id}`)}
                              >
                                <td className="py-2.5 px-3 sm:px-4 font-medium text-slate-200 group-hover:text-cyan-400 transition-colors">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <button
                                      onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleArtistMonitorToggle(artist); }}
                                      className="hover:bg-slate-800 transition-colors p-1 rounded-md group/btn shrink-0"
                                      title={artist.monitored ? 'Monitored (click to unmonitor)' : 'Unmonitored (click to monitor)'}
                                    >
                                      {artist.monitored ? (
                                        <Bookmark className="w-4 h-4 text-emerald-500 fill-emerald-500 group-hover/btn:text-rose-400 group-hover/btn:fill-transparent" />
                                      ) : (
                                        <Bookmark className="w-4 h-4 text-rose-400 group-hover/btn:text-emerald-400" />
                                      )}
                                    </button>
                                    <span className="truncate max-w-[160px] sm:max-w-none">{artist.name}</span>
                                  </div>
                                </td>
                                <td className="hidden md:table-cell py-2.5 px-4 text-sm text-slate-400">{artist.disambiguation || '—'}</td>
                                <td className="py-2.5 px-3 sm:px-4 text-sm tabular-nums">
                                  <span className={
                                    (artist.downloaded_albums || 0) === 0 && (artist.partial_albums || 0) === 0
                                      ? 'text-slate-400 font-semibold'
                                      : (artist.downloaded_albums || 0) >= (artist.album_count || 0) && (artist.partial_albums || 0) === 0
                                        ? 'text-emerald-400 font-semibold'
                                        : 'text-amber-400 font-semibold'
                                  }>
                                    {artist.downloaded_albums || 0}/{artist.album_count || 0}
                                  </span>
                                </td>
                                <td className="hidden sm:table-cell py-2.5 px-4 text-sm text-slate-300 tabular-nums">{artist.track_count || 0}</td>
                                <td className="hidden sm:table-cell py-2.5 px-4">
                                  <span className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                                    artist.monitored
                                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                      : 'bg-slate-500/20 text-slate-400 border border-slate-500/30'
                                  }`}>
                                    {artist.monitored ? 'MONITORED' : 'UNMONITORED'}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 sm:px-4 text-right" onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center justify-end gap-1">
                                    <button
                                      onClick={() => handleArtistSearch(artist)}
                                      disabled={isBusy}
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-slate-800 transition-colors disabled:opacity-50"
                                      title="Search missing albums"
                                    >
                                      {isBusy ? <Loader2 className="w-4 h-4 animate-spin text-cyan-400" /> : <Search className="w-4 h-4" />}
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
                </>
              )}

              {/* ── TRACKS TAB ──────────────────────────────────────────────── */}
              {activeTab === 'tracks' && (
                filteredTracks.length === 0 ? (
                  <EmptyState
                    icon="tracks"
                    title="No tracks found"
                    description="Tracks appear once albums are imported."
                  />
                ) : (
                  <div className="bg-slate-900/50 border border-white/10 rounded-2xl overflow-hidden shadow-xl">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-950/50 border-b border-white/10 text-slate-400 text-[11px] uppercase tracking-wider">
                            <th className="py-3 px-2.5 sm:px-4 font-semibold w-10 sm:w-12 text-center">Play</th>
                            <th className="hidden sm:table-cell py-3 px-3 font-semibold w-10 text-center">#</th>
                            <th className="py-3 px-2.5 sm:px-4 font-semibold">Title</th>
                            <th className="hidden sm:table-cell py-3 px-4 font-semibold">Artist</th>
                            <th className="hidden md:table-cell py-3 px-4 font-semibold">Album</th>
                            <th className="hidden sm:table-cell py-3 px-3 font-semibold text-right whitespace-nowrap">Duration</th>
                            <th className="hidden lg:table-cell py-3 px-3 font-semibold whitespace-nowrap">Format</th>
                            <th className="hidden lg:table-cell py-3 px-3 font-semibold text-right whitespace-nowrap">Bitrate</th>
                            <th className="hidden lg:table-cell py-3 px-3 font-semibold text-right whitespace-nowrap">Size</th>
                            <th className="py-3 px-2.5 sm:px-4 font-semibold text-right whitespace-nowrap">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5 text-sm">
                          {filteredTracks.map((track) => {
                            const isDownloaded = track.status === 'downloaded' || track.file_path;
                            const isThisTrackPlaying = currentTrack?.id === track.id && isPlaying;
                            const coverUrl = track.album_id ? albumCoverUrl(track.album_id) : null;

                            return (
                              <tr
                                key={track.id}
                                className={`hover:bg-slate-800/50 transition-colors group/trackrow ${isThisTrackPlaying ? 'bg-cyan-500/10' : ''}`}
                              >
                                <td className="py-2.5 px-2.5 sm:px-4 text-center">
                                  {isDownloaded ? (
                                    <button
                                      onClick={() => {
                                        if (isThisTrackPlaying) {
                                          togglePlay();
                                        } else {
                                          playTrack(track, filteredTracks);
                                        }
                                      }}
                                      className={`p-1.5 rounded-lg transition-colors ${isThisTrackPlaying
                                        ? 'text-cyan-400 bg-cyan-500/20'
                                        : 'text-slate-400 hover:text-cyan-400 hover:bg-white/10'
                                        }`}
                                      title={isThisTrackPlaying ? 'Pause' : 'Play'}
                                    >
                                      {isThisTrackPlaying ? (
                                        <span className="inline-flex gap-0.5 items-end h-3 w-3 justify-center">
                                          <span className="w-0.5 h-3 bg-cyan-400 animate-pulse" />
                                          <span className="w-0.5 h-2 bg-cyan-400 animate-pulse delay-75" />
                                          <span className="w-0.5 h-2.5 bg-cyan-400 animate-pulse delay-150" />
                                        </span>
                                      ) : (
                                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                                      )}
                                    </button>
                                  ) : (
                                    <span className="text-slate-600">—</span>
                                  )}
                                </td>
                                <td className="hidden sm:table-cell py-2.5 px-3 text-center text-slate-500 tabular-nums text-xs">
                                  {track.track_number ? String(track.track_number).padStart(2, '0') : '—'}
                                </td>
                                <td className="py-2.5 px-2.5 sm:px-4 font-medium text-slate-200 max-w-[220px] sm:max-w-[280px] lg:max-w-[340px]">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    {coverUrl && (
                                      <img
                                        src={coverUrl}
                                        alt=""
                                        loading="lazy"
                                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                        className="w-8 h-8 rounded-md object-cover bg-slate-800 border border-white/10 shrink-0"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <div className="truncate text-slate-100">{track.title}</div>
                                      <div className="sm:hidden text-xs text-slate-400 truncate">{track.artist_name}</div>
                                    </div>
                                  </div>
                                </td>
                                <td
                                  className="hidden sm:table-cell py-2.5 px-4 text-slate-400 hover:text-cyan-300 cursor-pointer transition-colors max-w-[180px]"
                                  onClick={() => {
                                    if (track.artist_id) navigate(`/music/artists/${track.artist_id}`);
                                  }}
                                >
                                  <div className="truncate">{track.artist_name}</div>
                                </td>
                                <td
                                  className="hidden md:table-cell py-2.5 px-4 text-slate-400 hover:text-cyan-300 cursor-pointer transition-colors max-w-[200px]"
                                  onClick={() => {
                                    if (track.album_id) navigate(`/music/albums/${track.album_id}`);
                                  }}
                                >
                                  <div className="truncate">{track.album_title}</div>
                                </td>
                                <td className="hidden sm:table-cell py-2.5 px-3 text-right text-slate-300 tabular-nums text-xs whitespace-nowrap">{formatDuration(track.duration)}</td>
                                <td className="hidden lg:table-cell py-2.5 px-3 whitespace-nowrap">
                                  {track.format ? (
                                    <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-800 text-slate-300 border border-slate-700 uppercase whitespace-nowrap">
                                      {track.format}
                                    </span>
                                  ) : (
                                    <span className="text-slate-600">—</span>
                                  )}
                                </td>
                                <td className="hidden lg:table-cell py-2.5 px-3 text-right text-slate-400 tabular-nums text-xs whitespace-nowrap">{track.bitrate ? `${track.bitrate} kbps` : '—'}</td>
                                <td className="hidden lg:table-cell py-2.5 px-3 text-right text-slate-400 tabular-nums text-xs whitespace-nowrap">{formatSize(track.file_size)}</td>
                                <td className="py-2.5 px-2.5 sm:px-4 text-right whitespace-nowrap">
                                  {isDownloaded ? (
                                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                                      READY
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap bg-rose-500/20 text-rose-400 border border-rose-500/30">
                                      MISSING
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              )}
            </>
          )}
      </div>

      {/* ── Modals ─────────────────────────────────────────────────────────── */}
      <AddArtistModal
        open={addArtistOpen}
        onClose={() => setAddArtistOpen(false)}
        onAdded={() => fetchData()}
      />

      {manualSearchAlbum && (
        <ManualSearchModal
          mediaId={manualSearchAlbum.id}
          mediaType="album"
          title={`${manualSearchAlbum.artist_name || ''} - ${manualSearchAlbum.title}`}
          onClose={() => setManualSearchAlbum(null)}
          onGrabbed={() => {
            setManualSearchAlbum(null);
            fetchData();
          }}
        />
      )}
    </div>
  );
}
