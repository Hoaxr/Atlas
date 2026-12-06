import { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft, Disc, Search, Play, Trash2, Bookmark, BookmarkMinus,
  CheckCircle2, AlertCircle, Calendar, FileAudio,
  Folder, Loader2, RefreshCw
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { formatSize, formatAudioDuration as formatDuration } from '../lib/format';
import { albumCoverUrl } from '../lib/posterUrl';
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

  const baseCoverUrl = album.cover_url || albumCoverUrl(album);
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

  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 custom-scrollbar">
      {/* ── Top Nav Bar ────────────────────────────────────────────────────── */}
      <div className="px-3 sm:px-6 py-3 sm:py-4 border-b border-slate-200/60 dark:border-white/5 flex flex-wrap items-center justify-between gap-2">
        <button
          onClick={() => {
            if (album.artist_id) navigate(`/music/artists/${album.artist_id}`);
            else navigate('/music?tab=albums');
          }}
          className="flex items-center gap-1.5 sm:gap-2 text-xs font-semibold text-slate-400 hover:text-slate-100 transition-colors min-w-0"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span className="truncate max-w-[140px] sm:max-w-none">{album.artist_name ? `Back to ${album.artist_name}` : 'Back to Albums'}</span>
        </button>

        {/* Top Action Buttons */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            onClick={handleToggleMonitor}
            className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              album.monitored
                ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/25'
                : 'bg-slate-800 text-slate-400 border border-white/5 hover:text-slate-200'
            }`}
          >
            {album.monitored ? <Bookmark className="w-3.5 h-3.5 fill-cyan-400" /> : <BookmarkMinus className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{album.monitored ? 'Monitored' : 'Unmonitored'}</span>
          </button>

          <button
            onClick={handleAutoSearch}
            disabled={searching}
            className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-white/5 flex items-center gap-1.5 transition-colors disabled:opacity-50"
            title="Auto-search release via indexers"
          >
            <Search className={`w-3.5 h-3.5 ${searching ? 'animate-spin text-cyan-400' : ''}`} />
            <span className="hidden sm:inline">Auto Search</span>
          </button>

          {downloadedTracks > 0 && (
            <button
              onClick={() => playAlbum(album, album.tracks)}
              className="px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center gap-1.5 shadow-[0_0_15px_rgba(6,182,212,0.3)] transition-all hover:scale-105 active:scale-95"
            >
              <Play className="w-3.5 h-3.5 fill-slate-950" />
              <span className="hidden sm:inline">Play Album</span>
            </button>
          )}

          <button
            onClick={() => setManualSearchOpen(true)}
            className="px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/5 flex items-center gap-1.5 transition-all font-bold"
            title="Interactive Search"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Interactive Search</span>
          </button>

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
            className="p-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-white/5 transition-colors disabled:opacity-50"
            title="Refresh Artwork"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingCover ? 'animate-spin text-cyan-400' : ''}`} />
          </button>

          <button
            onClick={() => setDeleteModalOpen(true)}
            className="p-2 rounded-xl text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors"
            title="Delete Album"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ── Album Hero Header ──────────────────────────────────────────────── */}
      <div className="relative px-4 sm:px-6 py-6 sm:py-8 border-b border-slate-200/60 dark:border-white/5 overflow-hidden bg-gradient-to-b from-cyan-950/25 via-slate-900/40 to-slate-950">
        <div className="relative z-10 flex flex-col md:flex-row items-center md:items-start gap-5 sm:gap-6 max-w-6xl">
          {/* Cover Art */}
          <div className="w-36 h-36 sm:w-48 sm:h-48 md:w-56 md:h-56 rounded-2xl overflow-hidden flex-shrink-0 bg-slate-800 border-2 border-white/10 shadow-[0_4px_30px_rgba(0,0,0,0.5)]">
            <img
              src={coverUrl}
              alt=""
              onError={(e) => {
                e.target.onerror = null;
                e.target.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24" fill="none" stroke="%2306b6d4" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>';
              }}
              className="w-full h-full object-cover"
            />
          </div>

          {/* Album Information */}
          <div className="flex-1 text-center md:text-left">
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-slate-800/80 text-cyan-300 border border-cyan-500/20">
                {album.album_type || 'Album'}
              </span>

              {isComplete ? (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Downloaded
                </span>
              ) : isPartial ? (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> Partial ({downloadedTracks}/{totalTracks})
                </span>
              ) : (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-rose-500/15 text-rose-400 border border-rose-500/30 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> Missing
                </span>
              )}

              {(album.disc_count > 1 || Object.keys(discGroups).length > 1) && (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 flex items-center gap-1.5 shadow-sm">
                  <Disc className="w-3.5 h-3.5" />
                  {album.disc_count || Object.keys(discGroups).length} Discs
                </span>
              )}

              {(downloadedTracks > 0 || album.status === 'downloaded') && album.file_format && (
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-slate-800 text-slate-200 border border-white/10">
                  {album.file_format}
                  {album.file_bitdepth ? ` ${album.file_bitdepth}-bit` : ''}
                  {album.file_samplerate ? ` ${Math.round(album.file_samplerate / 1000)}kHz` : ''}
                </span>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl md:text-4xl font-black font-display tracking-tight text-white mb-1">
              {album.title}
            </h1>

            {album.artist_name && (
              <p className="text-base text-slate-400 mb-3">
                by{' '}
                <Link
                  to={`/music/artists/${album.artist_id}`}
                  className="font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
                >
                  {album.artist_name}
                </Link>
              </p>
            )}

            {/* Metadata tags */}
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 text-xs text-slate-400 mb-4">
              {album.year && (
                <div className="flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <span>{album.year}</span>
                </div>
              )}
              {album.label && (
                <>
                  <div className="w-1 h-1 rounded-full bg-slate-700" />
                  <span>Label: {album.label}</span>
                </>
              )}
              {genres.length > 0 && (
                <>
                  <div className="w-1 h-1 rounded-full bg-slate-700" />
                  <div className="flex items-center gap-1">
                    {genres.slice(0, 3).map((g) => (
                      <span key={g} className="px-1.5 py-0.5 rounded bg-slate-800/80 text-[10px] text-slate-300">
                        {g}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Folder path */}
            {album.folder_path && (
              <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono pt-2 border-t border-white/5 truncate max-w-2xl">
                <Folder className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
                <span className="truncate">{album.folder_path}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Track Listing Section ───────────────────────────────────────────── */}
      <div className="p-3 sm:p-6 pb-24 sm:pb-8 flex-1 flex flex-col max-w-6xl w-full mx-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Disc className="w-4 h-4 text-cyan-400" />
            Tracklist ({totalTracks} tracks)
          </h2>
          <span className="text-xs text-slate-400">
            {downloadedTracks} of {totalTracks} downloaded
          </span>
        </div>

        {/* Tracks List (grouped by disc) */}
        <div className="space-y-6">
          {Object.keys(discGroups).length === 0 ? (
            <div className="text-center py-16 bg-slate-900/30 border border-white/5 rounded-2xl text-slate-500">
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

                <div className="bg-slate-900/60 border border-white/5 rounded-2xl overflow-hidden shadow-xl backdrop-blur-sm">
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
                                <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold text-xs">
                                  <CheckCircle2 className="w-4 h-4" /> Ready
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
    </div>
  );
}
