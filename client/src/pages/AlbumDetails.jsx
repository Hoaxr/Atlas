import { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft, Disc, Search, Play, Pause, Trash2, Bookmark, BookmarkMinus,
  CheckCircle2, AlertCircle, FileAudio,
  Folder, Loader2, RefreshCw, ExternalLink, Zap, ChevronLeft, ChevronRight
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { formatSize, formatAudioDuration as formatDuration } from '../lib/format';
import { albumCoverUrl } from '../lib/posterUrl';
import { withServerUrl } from '../lib/serverUrl';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import ModalShell from '../components/shared/ModalShell';
import ManualSearchModal from '../components/ManualSearchModal';

export default function AlbumDetails() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [album, setAlbum] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [refreshingCover, setRefreshingCover] = useState(false);
  const [coverBust, setCoverBust] = useState(0);
  const [fullTracklist, setFullTracklist] = useState(null);
  const { playTrack, playAlbum, currentTrack, isPlaying, togglePlay } = useAudioPlayer();

  // Modals
  const [manualSearchOpen, setManualSearchOpen] = useState(false);
  const [siblingIds, setSiblingIds] = useState([]);

  useEffect(() => {
    api.get('/library/music/albums')
      .then((res) => {
        if (res.data?.status === 'success' && Array.isArray(res.data.data)) {
          setSiblingIds(res.data.data.map((a) => a.id));
        }
      })
      .catch(() => {});
  }, []);

  const currentAlbumIdx = siblingIds.indexOf(Number(id));
  const prevAlbumId = currentAlbumIdx > 0 ? siblingIds[currentAlbumIdx - 1] : null;
  const nextAlbumId = currentAlbumIdx >= 0 && currentAlbumIdx < siblingIds.length - 1 ? siblingIds[currentAlbumIdx + 1] : null;
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const fetchAlbum = useCallback(async () => {
    try {
      const res = await api.get(`/library/music/albums/${id}`);
      if (res.data.status === 'success') {
        setAlbum(res.data.data);
      }
    } catch (err) {
      console.error('Failed to load album:', err);
      toast.error('Failed to load album details');
    } finally {
      setLoading(false);
    }
  }, [id]);

  const fetchFullTracklist = useCallback(async () => {
    try {
      const res = await api.get(`/library/music/albums/${id}/tracklist`);
      if (res.data.status === 'success') {
        setFullTracklist(res.data.data);
      }
    } catch (err) {
      console.warn('Could not load full tracklist:', err);
    }
  }, [id]);

  useEffect(() => {
    setAlbum(null);
    setFullTracklist(null);
    setLoading(true);
    setManualSearchOpen(false);
    setDeleteModalOpen(false);
    setDeleteFiles(false);
    fetchAlbum();
    fetchFullTracklist();
  }, [fetchAlbum, fetchFullTracklist]);

  const handleToggleMonitor = async () => {
    if (!album) return;
    try {
      const newMonitored = album.monitored ? 0 : 1;
      await api.put(`/library/music/albums/${id}`, { monitored: newMonitored });
      setAlbum((prev) => ({ ...prev, monitored: newMonitored }));
      toast.success(newMonitored ? 'Album monitored' : 'Album unmonitored');
    } catch {
      toast.error('Failed to update monitor status');
    }
  };

  const handleAutoSearch = async () => {
    setSearching(true);
    try {
      const res = await api.post(`/library/music/albums/${id}/search`);
      if (res.data.status === 'success') {
        toast.success(res.data.message || 'Search triggered');
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/library/music/albums/${id}?deleteFiles=${deleteFiles}`);
      toast.success(`Removed ${album.title}`);
      if (album.artist_id) {
        navigate(`/music/artists/${album.artist_id}`);
      } else {
        navigate('/music?tab=albums');
      }
    } catch {
      toast.error('Failed to delete album');
    } finally {
      setDeleting(false);
    }
  };

  // Group tracks by disc number if multi-disc
  // Prefer fullTracklist (includes missing tracks from MusicBrainz) over local tracks only
  const discGroups = useMemo(() => {
    const source = fullTracklist || album?.tracks || [];
    if (!source.length) return {};
    const groups = {};
    for (const track of source) {
      const disc = track.disc_number || 1;
      if (!groups[disc]) groups[disc] = [];
      groups[disc].push(track);
    }
    for (const disc of Object.keys(groups)) {
      groups[disc].sort((a, b) => (a.track_number || 0) - (b.track_number || 0));
    }
    return groups;
  }, [album, fullTracklist]);

  if (loading) {
    return null;
  }

  if (!album) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-400">
        <AlertCircle className="w-12 h-12 text-rose-400 mb-3" />
        <h2 className="text-lg font-bold text-slate-100">Album Not Found</h2>
        <p className="text-xs text-slate-400 mt-1 mb-4">This album might have been removed.</p>
        <button
          onClick={() => navigate('/music?tab=albums')}
          className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-xl font-semibold transition-colors"
        >
          Back to Music
        </button>
      </div>
    );
  }

  const baseCoverUrl = withServerUrl(album.cover_url || albumCoverUrl(album));
  const coverUrl = baseCoverUrl && coverBust ? `${baseCoverUrl}${baseCoverUrl.includes('?') ? '&' : '?'}v=${coverBust}` : baseCoverUrl;
  const source = fullTracklist || album.tracks || [];
  const totalTracks = source.length || album.expected_track_count || album.track_count || 0;
  const downloadedTracks = source.filter((t) => !t.missing && (t.status === 'downloaded' || t.file_path)).length;
  const isComplete = downloadedTracks > 0 && (totalTracks === 0 || downloadedTracks >= totalTracks);
  const isPartial = downloadedTracks > 0 && !isComplete;

  const genres = Array.isArray(album.genres)
    ? album.genres
    : (() => {
        try { return JSON.parse(album.genres || '[]'); } catch { return []; }
      })();

  const isCurrentAlbumPlaying = currentTrack?.album_id === album.id && isPlaying;
  const totalSizeBytes = source.reduce((acc, t) => acc + (Number(t.file_size) || 0), 0);
  const totalDurationSeconds = source.reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
  const formattedTotalDuration = totalDurationSeconds > 0
    ? (totalDurationSeconds >= 3600
      ? `${Math.floor(totalDurationSeconds / 3600)}h ${Math.floor((totalDurationSeconds % 3600) / 60)}m`
      : `${Math.floor(totalDurationSeconds / 60)}m ${Math.floor(totalDurationSeconds % 60)}s`)
    : '—';

  return (
    <div className="relative min-h-screen pb-24 sm:pb-12">
      {/* Atmospheric Backdrop (matches ArtistDetails & MovieDetails) */}
      {coverUrl ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.2 }}
          className="fixed inset-0 z-0 pointer-events-none"
        >
          <img
            src={coverUrl}
            alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="w-full h-full object-cover blur-xl scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-slate-950/80 via-slate-950/75 to-slate-950/95" />
        </motion.div>
      ) : (
        <div className="fixed inset-0 z-0 pointer-events-none bg-slate-950" />
      )}

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 max-w-6xl mx-auto w-full space-y-4"
      >
        {/* ── Top Navigation Bar ───────────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => {
              if (album.artist_id) navigate(`/music/artists/${album.artist_id}`);
              else navigate('/music?tab=albums');
            }}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-200 rounded-lg border border-slate-800 hover:border-slate-700 transition-colors text-sm font-medium shrink-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="truncate max-w-[200px] sm:max-w-none">{album.artist_name ? `Back to ${album.artist_name}` : 'Back to Albums'}</span>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Mobile Refresh & Delete Icons */}
            <div className="flex items-center gap-1.5 md:hidden">
              <button
                onClick={async () => {
                  if (refreshingCover) return;
                  setRefreshingCover(true);
                  try {
                    await api.post(`/library/music/albums/${album.id}/refresh-cover`);
                    setCoverBust(Date.now());
                    toast.success('Album artwork refreshed');
                  } catch {
                    toast.error('Failed to refresh artwork');
                  } finally {
                    setRefreshingCover(false);
                  }
                }}
                disabled={refreshingCover}
                className="p-2 bg-slate-900/80 hover:bg-slate-800 rounded-lg transition-colors text-slate-300 hover:text-cyan-400 disabled:opacity-40 border border-slate-800"
                title="Refresh Artwork"
              >
                <RefreshCw className={`w-4 h-4 ${refreshingCover ? 'animate-spin' : ''}`} />
              </button>
              <button
                onClick={() => setDeleteModalOpen(true)}
                className="p-2 bg-rose-500/10 hover:bg-rose-500/20 rounded-lg transition-colors text-rose-400 border border-rose-500/20"
                title="Delete Album"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <button
              onClick={() => prevAlbumId && navigate(`/music/albums/${prevAlbumId}`)}
              disabled={!prevAlbumId}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Previous album"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => nextAlbumId && navigate(`/music/albums/${nextAlbumId}`)}
              disabled={!nextAlbumId}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Next album"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ── Main Album Card ──────────────────────────────────────────────── */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl shadow-xl shadow-black/50 p-4 sm:p-6 lg:p-7">
          <div className="grid grid-cols-[76px_minmax(0,1fr)] gap-x-3 gap-y-3 sm:grid-cols-[96px_minmax(0,1fr)] md:flex md:gap-6 lg:gap-8 md:items-stretch">
            {/* Left Column: Square Artwork */}
            <div className="w-[76px] sm:w-24 md:w-[220px] lg:w-[240px] shrink-0">
              <div className="relative group rounded-xl overflow-hidden shadow-2xl border border-white/10 aspect-square bg-slate-950">
                <img
                  src={coverUrl}
                  alt={album.title}
                  onError={(e) => {
                    e.target.onerror = null;
                    e.target.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24" fill="none" stroke="%2306b6d4" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>';
                  }}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-slate-950/90 to-transparent pointer-events-none" />
                {album.mbid && (
                  <a
                    href={`https://musicbrainz.org/release-group/${album.mbid}`}
                    target="_blank"
                    rel="noreferrer"
                    className="absolute bottom-1.5 right-1.5 sm:bottom-3 sm:right-3 z-20 flex items-center gap-1 bg-slate-900/85 hover:bg-slate-900 backdrop-blur-sm border border-white/15 hover:border-cyan-400/50 p-1.5 sm:px-2 sm:py-1 rounded-lg transition-all text-[10px] font-bold text-slate-200 hover:text-cyan-300"
                    title="View on MusicBrainz"
                  >
                    <ExternalLink className="w-3 h-3 text-cyan-400" />
                    <span className="hidden sm:inline">MusicBrainz</span>
                  </a>
                )}
              </div>
            </div>

            {/* Right Column: Title, Stats Strip, Actions */}
            <div className="contents md:flex-1 md:min-w-0 md:w-full md:flex md:flex-col md:justify-between md:gap-4">
              <div className="col-start-2 row-start-1 flex items-start justify-between gap-3 w-full min-w-0 md:col-auto">
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2.5 sm:gap-3">
                    <button
                      onClick={handleToggleMonitor}
                      className="inline-flex items-center justify-center shrink-0 hover:scale-110 transition-transform"
                      title={album.monitored ? 'Monitored (click to unmonitor)' : 'Unmonitored (click to monitor)'}
                    >
                      {album.monitored ? (
                        <Bookmark className="w-6 h-6 sm:w-7 sm:h-7 text-cyan-400 fill-cyan-400" />
                      ) : (
                        <BookmarkMinus className="w-6 h-6 sm:w-7 sm:h-7 text-slate-500" />
                      )}
                    </button>
                    <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold text-white tracking-tight leading-tight break-words min-w-0 flex-1 !mb-0">
                      {album.title}
                    </h1>
                  </div>

                  {/* Metadata row */}
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-slate-400">
                    {album.artist_name && (
                      <Link
                        to={`/music/artists/${album.artist_id}`}
                        className="font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
                      >
                        {album.artist_name}
                      </Link>
                    )}
                    {album.year && (
                      <>
                        <span className="text-slate-600">•</span>
                        <span className="tabular-nums">{album.year}</span>
                      </>
                    )}
                    <span className="text-slate-600">•</span>
                    <span className="uppercase text-xs font-bold px-2 py-0.5 rounded bg-slate-800/80 text-slate-200 border border-white/10">
                      {album.album_type || 'Album'}
                    </span>
                    {(album.disc_count > 1 || Object.keys(discGroups).length > 1) && (
                      <>
                        <span className="text-slate-600">•</span>
                        <span>{album.disc_count || Object.keys(discGroups).length} Discs</span>
                      </>
                    )}
                    {album.label && (
                      <>
                        <span className="text-slate-600">•</span>
                        <span>{album.label}</span>
                      </>
                    )}
                  </div>

                  {genres.length > 0 && (
                    <p className="text-xs text-slate-400/80 font-medium tracking-wide">{genres.slice(0, 5).join(' · ')}</p>
                  )}
                </div>

                <div className="hidden md:flex items-center gap-2 shrink-0">
                  <button
                    onClick={async () => {
                      if (refreshingCover) return;
                      setRefreshingCover(true);
                      try {
                        await api.post(`/library/music/albums/${album.id}/refresh-cover`);
                        setCoverBust(Date.now());
                        toast.success('Album artwork refreshed');
                      } catch {
                        toast.error('Failed to refresh artwork');
                      } finally {
                        setRefreshingCover(false);
                      }
                    }}
                    disabled={refreshingCover}
                    className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-cyan-400 border border-slate-700/80 transition-colors disabled:opacity-50"
                    title="Refresh Artwork"
                  >
                    <RefreshCw className={`w-4 h-4 ${refreshingCover ? 'animate-spin text-cyan-400' : ''}`} />
                  </button>
                  <button
                    onClick={() => setDeleteModalOpen(true)}
                    className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors"
                    title="Delete Album"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Compact Stats Strip */}
              <div className="col-span-2 space-y-2.5 md:col-auto">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Status</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className={`text-xs sm:text-sm font-bold ${
                        isComplete ? 'text-emerald-400' : isPartial ? 'text-amber-400' : 'text-rose-400'
                      }`}>
                        {isComplete ? 'Downloaded' : isPartial ? 'Partial' : 'Missing'}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        ({downloadedTracks}/{totalTracks || downloadedTracks})
                      </span>
                    </div>
                  </div>
                  <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Duration</div>
                    <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-100 tabular-nums">
                      {formattedTotalDuration}
                    </div>
                  </div>
                  <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Audio</div>
                    <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-100 font-mono truncate">
                      {(downloadedTracks > 0 || album.status === 'downloaded') && album.file_format
                        ? `${album.file_format}${album.file_bitdepth ? ` ${album.file_bitdepth}b` : ''}${album.file_samplerate ? ` · ${Math.round(album.file_samplerate / 1000)}kHz` : ''}`
                        : '—'}
                    </div>
                  </div>
                  <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Size</div>
                    <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-100 tabular-nums">
                      {totalSizeBytes > 0 ? formatSize(totalSizeBytes) : '—'}
                    </div>
                  </div>
                </div>

                {album.folder_path && (
                  <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono truncate">
                    <Folder className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{album.folder_path}</span>
                  </div>
                )}
              </div>

              {/* Action Row */}
              <div className="col-span-2 flex flex-wrap items-center gap-1.5 sm:gap-2.5 md:col-auto">
                {downloadedTracks > 0 && (
                  <button
                    onClick={() => {
                      if (isCurrentAlbumPlaying) {
                        togglePlay();
                      } else {
                        playAlbum(album, album.tracks);
                      }
                    }}
                    className="px-3 sm:px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 sm:gap-2 shadow-sm shadow-cyan-500/20 transition-all active:scale-[0.98] cursor-pointer"
                  >
                    {isCurrentAlbumPlaying ? (
                      <Pause className="w-4 h-4 fill-white" />
                    ) : (
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    )}
                    <span className="sm:hidden">{isCurrentAlbumPlaying ? 'Pause' : 'Play'}</span>
                    <span className="hidden sm:inline">{isCurrentAlbumPlaying ? 'Pause Album' : 'Play Album'}</span>
                  </button>
                )}
                <button
                  onClick={handleAutoSearch}
                  disabled={searching}
                  className="px-3 sm:px-3.5 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-slate-700/80 hover:border-cyan-500/40 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                  title="Auto-search release via indexers"
                >
                  {searching ? <Loader2 className="w-4 h-4 animate-spin text-cyan-400" /> : <Zap className="w-4 h-4 text-cyan-400" />}
                  <span>Auto Search</span>
                </button>
                <button
                  onClick={() => setManualSearchOpen(true)}
                  className="px-3 sm:px-3.5 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 hover:text-white border border-slate-700/80 hover:border-slate-600 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                  title="Interactive Search"
                >
                  <Search className="w-4 h-4 text-slate-400" />
                  <span>Manual</span>
                </button>
              </div>
            </div>
          </div>
        </div>

      {/* ── Track Listing Card ──────────────────────────────────────────────── */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden shadow-xl shadow-black/50">
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
            <Disc className="w-4 h-4 text-cyan-400" />
            Tracklist ({totalTracks} tracks)
          </h2>
        </div>

        {/* Tracks List (grouped by disc) */}
        <div className="p-3 sm:p-5 space-y-6">
          {Object.keys(discGroups).length === 0 ? (
            <div className="text-center py-12 text-slate-500">
              <FileAudio className="w-10 h-10 mx-auto mb-2 opacity-30 text-cyan-400" />
              <p className="text-sm font-semibold text-slate-400">No track listing available</p>
              <p className="text-xs mt-1">Tracks will be populated during download or manual search.</p>
            </div>
          ) : (
            Object.keys(discGroups).map((discNum) => (
              <div key={discNum} className="space-y-2">
                {Object.keys(discGroups).length > 1 && (
                  <div className="flex items-center gap-2 px-1 pt-1">
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-xs font-bold uppercase tracking-wider shadow-sm">
                      <Disc className="w-3.5 h-3.5" />
                      <span>Disc {discNum}</span>
                    </div>
                    <span className="text-xs text-slate-500 font-mono">
                      {discGroups[discNum].length} track{discGroups[discNum].length !== 1 ? 's' : ''}
                    </span>
                  </div>
                )}

                <div className="bg-slate-950/40 border border-white/5 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-900/95 text-slate-400 border-b border-white/5 uppercase tracking-wider font-bold text-xs">
                      <tr>
                        <th className="py-3 px-2.5 sm:py-3.5 sm:px-4 w-10 sm:w-12 text-center">PLAY</th>
                        <th className="py-3 px-2 sm:py-3.5 sm:px-4 w-10 sm:w-14">#</th>
                        <th className="py-3 px-2.5 sm:py-3.5 sm:px-4">TITLE</th>
                        <th className="hidden sm:table-cell py-3.5 px-4">DURATION</th>
                        <th className="hidden md:table-cell py-3.5 px-4">FORMAT</th>
                        <th className="hidden md:table-cell py-3.5 px-4">BITRATE</th>
                        <th className="hidden md:table-cell py-3.5 px-4">SIZE</th>
                        <th className="py-3 px-2.5 sm:py-3.5 sm:px-4 text-right">STATUS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-slate-200">
                      {discGroups[discNum].map((track) => {
                        const isMissing = track.missing === true;
                        const isTrackDownloaded = !isMissing && (track.status === 'downloaded' || track.file_path);
                        const isThisTrackPlaying = currentTrack?.id === track.id && isPlaying;

                        return (
                          <tr
                            key={track.id || track.mbid || `${track.disc_number}-${track.track_number}`}
                            className={`transition-colors text-sm ${
                              isMissing
                                ? 'opacity-40 hover:opacity-75'
                                : isThisTrackPlaying
                                  ? 'bg-cyan-500/15'
                                  : 'hover:bg-white/[0.03]'
                            }`}
                          >
                            <td className="py-2.5 px-2.5 sm:py-3.5 sm:px-4 text-center">
                              {isTrackDownloaded ? (
                                <button
                                  onClick={() => {
                                    if (isThisTrackPlaying) {
                                      togglePlay();
                                    } else {
                                      const readyQueue = (fullTracklist || album.tracks || [])
                                        .filter(t => !t.missing)
                                        .map(t => ({
                                          ...t,
                                          artist_name: t.artist_name || album.artist_name,
                                          artist_id: t.artist_id || album.artist_id,
                                          album_title: t.album_title || album.title,
                                          album_id: t.album_id || album.id,
                                          album_mbid: t.album_mbid || album.mbid,
                                        }));
                                      const currentPlayable = {
                                        ...track,
                                        artist_name: track.artist_name || album.artist_name,
                                        artist_id: track.artist_id || album.artist_id,
                                        album_title: track.album_title || album.title,
                                        album_id: track.album_id || album.id,
                                        album_mbid: track.album_mbid || album.mbid,
                                      };
                                      playTrack(currentPlayable, readyQueue);
                                    }
                                  }}
                                  className={`p-2 rounded-lg transition-colors ${
                                    isThisTrackPlaying
                                      ? 'text-cyan-400 bg-cyan-500/20'
                                      : 'text-slate-400 hover:text-cyan-400 hover:bg-white/10'
                                  }`}
                                  title={isThisTrackPlaying ? 'Pause' : 'Play'}
                                >
                                  {isThisTrackPlaying ? (
                                    <span className="inline-flex gap-0.5 items-end h-3.5 w-3.5 justify-center">
                                      <span className="w-0.5 h-3.5 bg-cyan-400 animate-pulse" />
                                      <span className="w-0.5 h-2.5 bg-cyan-400 animate-pulse delay-75" />
                                      <span className="w-0.5 h-3 bg-cyan-400 animate-pulse delay-150" />
                                    </span>
                                  ) : (
                                    <Play className="w-4 h-4 fill-current ml-0.5" />
                                  )}
                                </button>
                              ) : (
                                <span className="text-slate-600 text-sm">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-2 sm:py-3.5 sm:px-4 text-slate-400 tabular-nums font-semibold text-xs sm:text-sm">
                              {track.track_number ? String(track.track_number).padStart(2, '0') : '—'}
                            </td>
                            <td className={`py-2.5 px-2.5 sm:py-3.5 sm:px-4 font-semibold text-sm sm:text-base ${ isMissing ? 'text-slate-400 italic' : 'text-slate-100 hover:text-cyan-300 transition-colors' }`}>
                              {track.title}
                            </td>
                            <td className="hidden sm:table-cell py-3.5 px-4 text-slate-300 tabular-nums font-medium text-sm">
                              {formatDuration(track.duration)}
                            </td>
                            <td className="hidden md:table-cell py-3.5 px-4">
                              {track.format ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold uppercase tracking-wider bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                                  {track.format}
                                </span>
                              ) : (
                                <span className="text-slate-600">—</span>
                              )}
                            </td>
                            <td className="hidden md:table-cell py-3.5 px-4 text-slate-300 tabular-nums font-medium text-sm">
                              {track.bitrate ? `${track.bitrate} kbps` : '—'}
                            </td>
                            <td className="hidden md:table-cell py-3.5 px-4 text-slate-300 tabular-nums font-medium text-sm">
                              {track.file_size ? formatSize(track.file_size) : '—'}
                            </td>
                            <td className="py-2.5 px-2.5 sm:py-3.5 sm:px-4 text-right">
                              {isMissing ? (
                                <span className="inline-flex items-center gap-1.5 text-rose-400 font-semibold text-xs">
                                  <AlertCircle className="w-4 h-4" /> Missing
                                </span>
                              ) : isTrackDownloaded ? (
                                <span
                                  role="img"
                                  aria-label="Downloaded"
                                  title="Downloaded"
                                  className="inline-flex items-center text-emerald-400"
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-rose-400 font-semibold text-xs">
                                  <AlertCircle className="w-4 h-4" /> Missing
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
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Delete Confirmation Modal ───────────────────────────────────────── */}
      <ModalShell
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        size="md"
        title={`Delete ${album.title}`}
        icon={<Trash2 className="w-5 h-5 text-rose-400" />}
      >
        <div className="space-y-4 text-sm text-slate-300">
          <p>
            Are you sure you want to remove <strong className="text-white">{album.title}</strong> from your library?
          </p>

          <label className="flex items-center gap-2.5 pt-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={deleteFiles}
              onChange={(e) => setDeleteFiles(e.target.checked)}
              className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-rose-500 focus:ring-rose-500/30"
            />
            <span className="text-xs text-rose-300 font-medium">
              Also delete all audio files for this album from disk
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-4 border-t border-slate-800">
            <button
              onClick={() => setDeleteModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
            <button
              onClick={handleDelete}
              disabled={deleting}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-400 text-white flex items-center gap-1.5 disabled:opacity-50"
            >
              {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              {deleting ? 'Deleting...' : 'Delete Album'}
            </button>
          </div>
        </div>
      </ModalShell>

      {/* ── Manual Search Modal ─────────────────────────────────────────────── */}
      {manualSearchOpen && (
        <ManualSearchModal
          mediaId={album.id}
          mediaType="album"
          title={`${album.artist_name || ''} - ${album.title}`}
          onClose={() => setManualSearchOpen(false)}
          onGrabbed={() => {
            setManualSearchOpen(false);
            fetchAlbum();
          }}
        />
      )}
      </motion.div>
    </div>
  );
}
