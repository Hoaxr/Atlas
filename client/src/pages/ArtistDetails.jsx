import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft, Mic2, Disc, RefreshCw, Search, Plus, Trash2, Bookmark, BookmarkMinus,
  CheckCircle2, AlertCircle, Loader2, ExternalLink, FileAudio,
  Play, Pause, ChevronLeft, ChevronRight, Zap
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { formatSize, formatAudioDuration as formatDuration } from '../lib/format';
import { albumCoverUrl, artistImageUrl } from '../lib/posterUrl';
import { withServerUrl } from '../lib/serverUrl';
import { useAudioPlayer } from '../context/AudioPlayerContext';
import ModalShell from '../components/shared/ModalShell';
import ManualSearchModal from '../components/ManualSearchModal';
import AddArtistModal from '../components/music/AddArtistModal';
import AlbumCard from '../components/music/AlbumCard';

export default function ArtistDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { playTrack, playAlbum, playArtist, currentTrack, isPlaying, togglePlay } = useAudioPlayer();

  const [artist, setArtist] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [imageBust, setImageBust] = useState(0);
  const [searchingMissing, setSearchingMissing] = useState(false);
  const [searchingAlbum, setSearchingAlbum] = useState(false);

  // Tab: 'albums' | 'singles' | 'all'
  const [activeTab, setActiveTab] = useState('albums');
  const [selectedAlbumId, setSelectedAlbumId] = useState(null);
  const [tracklist, setTracklist] = useState([]);
  const [tracklistLoading, setTracklistLoading] = useState(false);
  const tracklistCache = useRef({});
  const scrollRef = useRef(null);

  // Modals
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [manualSearchAlbum, setManualSearchAlbum] = useState(null);
  const [addAlbumOpen, setAddAlbumOpen] = useState(false);
  const [missingModalOpen, setMissingModalOpen] = useState(false);
  const [addingAlbumMbid, setAddingAlbumMbid] = useState(null);
  const [isBioExpanded, setIsBioExpanded] = useState(false);
  const [siblingIds, setSiblingIds] = useState([]);

  useEffect(() => {
    api.get('/library/music/artists')
      .then((res) => {
        if (res.data?.status === 'success' && Array.isArray(res.data.data)) {
          setSiblingIds(res.data.data.map((a) => a.id));
        }
      })
      .catch(() => {});
  }, []);

  const currentArtistIdx = siblingIds.indexOf(Number(id));
  const prevArtistId = currentArtistIdx > 0 ? siblingIds[currentArtistIdx - 1] : null;
  const nextArtistId = currentArtistIdx >= 0 && currentArtistIdx < siblingIds.length - 1 ? siblingIds[currentArtistIdx + 1] : null;

  const fetchArtist = useCallback(async () => {
    try {
      const res = await api.get(`/library/music/artists/${id}`);
      if (res.data.status === 'success') {
        setArtist(res.data.data);
      }
    } catch (err) {
      console.error('Failed to load artist:', err);
      toast.error('Failed to load artist details');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setArtist(null);
    setLoading(true);
    setActiveTab('albums');
    setSelectedAlbumId(null);
    setDeleteModalOpen(false);
    setDeleteFiles(false);
    setManualSearchAlbum(null);
    fetchArtist();
  }, [fetchArtist]);

  const handleToggleMonitor = async () => {
    if (!artist) return;
    try {
      const newMonitored = artist.monitored ? 0 : 1;
      await api.put(`/library/music/artists/${id}`, { monitored: newMonitored });
      setArtist((prev) => ({ ...prev, monitored: newMonitored }));
      toast.success(newMonitored ? 'Artist monitored' : 'Artist unmonitored', { id: `artist-monitor-${id}` });
    } catch {
      toast.error('Failed to update monitoring status', { id: `artist-monitor-${id}` });
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await api.post(`/library/music/artists/${id}/refresh`);
      if (res.data.status === 'success') {
        toast.success('Artist refreshed with latest MusicBrainz data');
        setImageBust(Date.now());
        await fetchArtist();
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Refresh failed');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSearchMissing = async () => {
    setSearchingMissing(true);
    try {
      const res = await api.post(`/library/music/artists/${id}/search`);
      if (res.data.status === 'success') {
        toast.success(res.data.message || 'Searching releases for missing albums', { id: `artist-search-${id}`, duration: 2500 });
      }
    } catch {
      toast.error('Failed to trigger search', { id: `artist-search-${id}` });
    } finally {
      setSearchingMissing(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/library/music/artists/${id}?deleteFiles=${deleteFiles}`);
      toast.success(`Removed ${artist.name} from library`);
      navigate('/music?tab=artists');
    } catch {
      toast.error('Failed to delete artist');
    } finally {
      setDeleting(false);
    }
  };

  const hasSinglesOrEPs = useMemo(() => {
    return (artist?.albums || []).some((a) => {
      const type = (a.album_type || '').toLowerCase();
      return type === 'single' || type === 'ep';
    });
  }, [artist]);

  const filteredAlbums = useMemo(() => {
    if (!artist || !artist.albums) return [];
    if (!hasSinglesOrEPs || activeTab === 'albums') {
      return artist.albums.filter((a) => (a.album_type || '').toLowerCase() === 'album');
    }
    if (activeTab === 'singles') {
      return artist.albums.filter((a) => {
        const type = (a.album_type || '').toLowerCase();
        return type === 'single' || type === 'ep';
      });
    }
    return artist.albums;
  }, [artist, activeTab, hasSinglesOrEPs]);

  // Set default selected album if none selected or current is not in filtered list
  useEffect(() => {
    if (!filteredAlbums.length) {
      setSelectedAlbumId(null);
      return;
    }

    const currentExists = filteredAlbums.some((a) => a.id === selectedAlbumId);
    if (!currentExists) {
      const preferred =
        filteredAlbums.find((a) => a.status === 'downloaded' || Number(a.downloaded_tracks) > 0) ||
        filteredAlbums[0];
      setSelectedAlbumId(preferred?.id || null);
    }
  }, [filteredAlbums, selectedAlbumId]);

  const selectedAlbum = useMemo(() => {
    if (!selectedAlbumId) return filteredAlbums[0] || null;
    return filteredAlbums.find((a) => a.id === selectedAlbumId) || filteredAlbums[0] || null;
  }, [filteredAlbums, selectedAlbumId]);

  // Fetch tracklist for selected album
  useEffect(() => {
    if (!selectedAlbum?.id) {
      setTracklist([]);
      return;
    }

    const albumId = selectedAlbum.id;
    if (tracklistCache.current[albumId]) {
      setTracklist(tracklistCache.current[albumId]);
      return;
    }

    let isMounted = true;
    setTracklistLoading(true);

    api
      .get(`/library/music/albums/${albumId}/tracklist`)
      .then((res) => {
        if (!isMounted) return;
        if (res.data.status === 'success') {
          const raw = res.data.data || [];
          const list = raw.map((t) => ({
            ...t,
            artist_name: t.artist_name || artist?.name,
            artist_id: t.artist_id || artist?.id,
            album_title: t.album_title || selectedAlbum?.title,
            album_id: t.album_id || selectedAlbum?.id,
            album_mbid: t.album_mbid || selectedAlbum?.mbid,
          }));
          tracklistCache.current[albumId] = list;
          setTracklist(list);
        }
      })
      .catch((err) => {
        console.warn('Failed to load tracklist for album:', albumId, err);
      })
      .finally(() => {
        if (isMounted) setTracklistLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedAlbum?.id, selectedAlbum?.title, selectedAlbum?.mbid, artist?.id, artist?.name]);

  const handleScroll = (direction) => {
    if (!scrollRef.current) return;
    const scrollAmount = direction === 'left' ? -380 : 380;
    scrollRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
  };

  const handleAutoSearchAlbum = async () => {
    if (!selectedAlbum) return;
    setSearchingAlbum(true);
    try {
      const res = await api.post(`/library/music/albums/${selectedAlbum.id}/search`);
      if (res.data.status === 'success') {
        toast.success(res.data.message || `Search triggered for ${selectedAlbum.title}`);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Search failed');
    } finally {
      setSearchingAlbum(false);
    }
  };

  // Group tracks by disc number if multi-disc
  const discGroups = useMemo(() => {
    const source = tracklist || [];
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
  }, [tracklist]);

  if (loading) {
    return null;
  }

  if (!artist) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-400">
        <AlertCircle className="w-12 h-12 text-rose-400 mb-3" />
        <h2 className="text-xl font-bold text-slate-100">Artist Not Found</h2>
        <p className="text-sm text-slate-400 mt-1 mb-4">This artist might have been removed.</p>
        <button
          onClick={() => navigate('/music?tab=artists')}
          className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm rounded-xl font-semibold transition-colors"
        >
          Back to Music
        </button>
      </div>
    );
  }

  const baseArtistImg = withServerUrl(artist.image_url || artistImageUrl(artist));
  const artistImg = baseArtistImg
    ? `${baseArtistImg}${imageBust ? `${baseArtistImg.includes('?') ? '&' : '?'}t=${imageBust}` : ''}`
    : null;
  const totalAlbumsCount = artist.albums?.length || 0;
  const downloadedAlbumsCount = (artist.albums || []).filter((a) => {
    const d = Number(a.downloaded_tracks || 0);
    const tot = Math.max(a.expected_track_count || 0, a.track_count || 0, d);
    return (a.status === 'downloaded' || (tot > 0 && d >= tot)) && (tot === 0 ? d > 0 : d >= tot);
  }).length;
  const partialAlbumsCount = (artist.albums || []).filter((a) => {
    const d = Number(a.downloaded_tracks || 0);
    const tot = Math.max(a.expected_track_count || 0, a.track_count || 0, d);
    const isComp = (a.status === 'downloaded' || (tot > 0 && d >= tot)) && (tot === 0 ? d > 0 : d >= tot);
    return d > 0 && !isComp;
  }).length;
  const unaddedAlbums = [...(artist?.unadded_albums || [])].sort((a, b) => {
    if (a.year && b.year) return b.year - a.year;
    if (a.year) return -1;
    if (b.year) return 1;
    return (a.title || '').localeCompare(b.title || '');
  });
  const unaddedAlbumsCount = unaddedAlbums.length;
  const addedMissingAlbums = (artist.albums || []).filter((a) => {
    const d = Number(a.downloaded_tracks || 0);
    const tot = Math.max(a.expected_track_count || 0, a.track_count || 0, d);
    const isComp = (a.status === 'downloaded' || (tot > 0 && d >= tot)) && (tot === 0 ? d > 0 : d >= tot);
    return !isComp && d === 0;
  });
  const addedMissingCount = Math.max(0, totalAlbumsCount - downloadedAlbumsCount - partialAlbumsCount);
  const missingAlbumsCount = addedMissingCount + unaddedAlbumsCount;
  const totalDiscographyCount = totalAlbumsCount + unaddedAlbumsCount;

  const handleAddMissingAlbum = async (alb) => {
    if (!alb?.mbid || addingAlbumMbid) return;
    setAddingAlbumMbid(alb.mbid);
    try {
      await api.post('/library/music/albums', {
        mbid: alb.mbid,
        artistMbid: artist.mbid,
      });
      toast.success(`Added "${alb.title}" to library`);
      await fetchArtist();
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to add "${alb.title}"`);
    } finally {
      setAddingAlbumMbid(null);
    }
  };

  const isCurrentArtistPlaying =
    isPlaying &&
    currentTrack?.artist_name &&
    artist?.name &&
    currentTrack.artist_name.toLowerCase() === artist.name.toLowerCase();

  const isSelectedAlbumPlaying =
    isPlaying &&
    selectedAlbum &&
    ((currentTrack?.album_mbid && currentTrack.album_mbid === selectedAlbum.mbid) ||
      currentTrack?.album_id === selectedAlbum.id);

  const handlePlaySelectedAlbum = () => {
    if (!selectedAlbum) return;
    if (isSelectedAlbumPlaying) {
      togglePlay();
    } else {
      const readyTracks = (tracklist || [])
        .filter((t) => !t.missing)
        .map((t) => ({
          ...t,
          artist_name: t.artist_name || artist?.name,
          artist_id: t.artist_id || artist?.id,
          album_title: t.album_title || selectedAlbum.title,
          album_id: t.album_id || selectedAlbum.id,
          album_mbid: t.album_mbid || selectedAlbum.mbid,
        }));
      playAlbum(selectedAlbum, readyTracks.length > 0 ? readyTracks : undefined);
    }
  };

  const selectedAlbumCover = selectedAlbum ? withServerUrl(selectedAlbum.cover_url || albumCoverUrl(selectedAlbum)) : null;
  const downloadedTracksCount = (tracklist || []).filter(
    (t) => !t.missing && (t.status === 'downloaded' || t.file_path)
  ).length;
  const totalTracksCount = tracklist.length > 0
    ? tracklist.length
    : Math.max(selectedAlbum?.expected_track_count || 0, selectedAlbum?.track_count || 0);

  const backdropImg = artistImg || selectedAlbumCover;

  return (
    <div className="relative min-h-screen pb-24 sm:pb-12">
      {/* Atmospheric Backdrop (matches MovieDetails) */}
      {backdropImg ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.2 }}
          className="fixed inset-0 z-0 pointer-events-none"
        >
          <img
            src={backdropImg}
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
        {/* ── Top Navigation ── */}
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => navigate('/music?tab=albums')}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-200 rounded-lg border border-slate-800 hover:border-slate-700 transition-colors text-sm font-medium shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Back
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Mobile Refresh & Delete Icons */}
            <div className="flex items-center gap-1.5 md:hidden">
              <button
                onClick={handleRefresh}
                disabled={refreshing}
                className="p-2 bg-slate-900/80 hover:bg-slate-800 rounded-lg transition-colors text-slate-300 hover:text-cyan-400 disabled:opacity-40 border border-slate-800"
                title="Refresh metadata from MusicBrainz"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
              <button
                onClick={() => setDeleteModalOpen(true)}
                className="p-2 bg-rose-500/10 hover:bg-rose-500/20 rounded-lg transition-colors text-rose-400 border border-rose-500/20"
                title="Delete Artist"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <button
              onClick={() => prevArtistId && navigate(`/music/artists/${prevArtistId}`)}
              disabled={!prevArtistId}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Previous artist"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => nextArtistId && navigate(`/music/artists/${nextArtistId}`)}
              disabled={!nextArtistId}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="Next artist"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ── Main Artist Card ── */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl shadow-xl shadow-black/50 p-4 sm:p-6 lg:p-7">
          <div className="flex flex-col md:flex-row gap-6 lg:gap-8 items-stretch">

            {/* ─── Left: Square Artist Artwork ─── */}
            <div className="w-full max-w-[240px] mx-auto md:max-w-none md:w-[220px] lg:w-[240px] shrink-0">
              <div className="relative group rounded-xl overflow-hidden shadow-lg border border-slate-800 aspect-square bg-slate-950">
                <div className="artist-fallback absolute inset-0 flex flex-col items-center justify-center p-3 text-center text-slate-500">
                  <Mic2 className="w-12 h-12 text-slate-600 mb-2" />
                  <span className="text-xs text-slate-400 font-medium line-clamp-2">{artist.name}</span>
                </div>
                {artistImg && (
                  <img
                    src={artistImg}
                    alt={artist.name}
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    className="relative z-10 w-full h-full object-cover"
                  />
                )}
                <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-slate-950/90 to-transparent pointer-events-none z-10" />
                {artist.mbid && (
                  <a
                    href={`https://musicbrainz.org/artist/${artist.mbid}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="absolute bottom-3 right-3 z-20 flex items-center gap-1 bg-slate-900/85 hover:bg-slate-900 backdrop-blur-sm border border-white/15 hover:border-cyan-400/50 px-2 py-1 rounded-lg transition-all text-[10px] font-bold text-slate-200 hover:text-cyan-300"
                    title="View on MusicBrainz"
                  >
                    <ExternalLink className="w-3 h-3 text-cyan-400" />
                    <span>MusicBrainz</span>
                  </a>
                )}
              </div>
            </div>

            {/* ─── Right: Content Column ─── */}
            <div className="flex-1 min-w-0 w-full flex flex-col justify-between gap-4">
              <div className="space-y-3">
                {/* Title Row */}
                <div className="flex items-start justify-between gap-3 w-full">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2.5 sm:gap-3">
                      <button
                        onClick={handleToggleMonitor}
                        className="inline-flex items-center justify-center shrink-0 hover:scale-110 transition-transform cursor-pointer"
                        title={artist.monitored ? 'Monitored' : 'Unmonitored'}
                      >
                        {artist.monitored ? (
                          <Bookmark className="w-6 h-6 sm:w-7 sm:h-7 text-cyan-400 fill-cyan-400" />
                        ) : (
                          <BookmarkMinus className="w-6 h-6 sm:w-7 sm:h-7 text-slate-500" />
                        )}
                      </button>
                      <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold text-white tracking-tight leading-tight break-words min-w-0 flex-1 !mb-0">
                        {artist.name}
                      </h1>
                    </div>

                    {/* Meta Details Line */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-xs sm:text-sm text-slate-400">
                      <span className="font-semibold text-cyan-400">Artist</span>
                      {artist.disambiguation && (
                        <>
                          <span className="text-slate-600 font-bold">•</span>
                          <span className="text-slate-300">{artist.disambiguation}</span>
                        </>
                      )}
                      {partialAlbumsCount > 0 && (
                        <>
                          <span className="text-slate-600 font-bold">•</span>
                          <span className="text-amber-400 font-medium tabular-nums">{partialAlbumsCount} Partial</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Action Icons (Desktop) */}
                  <div className="hidden md:flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={handleRefresh}
                      disabled={refreshing}
                      className="p-2.5 bg-white/5 hover:bg-white/10 rounded-xl transition-colors text-slate-400 hover:text-cyan-400 disabled:opacity-40 border border-white/5 hover:border-white/10 cursor-pointer"
                      title="Refresh metadata from MusicBrainz"
                    >
                      <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      onClick={() => setDeleteModalOpen(true)}
                      className="p-2.5 bg-red-500/10 hover:bg-red-500/20 rounded-xl transition-colors text-red-400 border border-red-500/20 hover:border-red-500/30 cursor-pointer"
                      title="Delete Artist"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {(artist.overview || artist.bio) && (
                  <div className="max-w-2xl">
                    <p className={`text-slate-300 text-sm leading-relaxed ${!isBioExpanded ? 'line-clamp-2' : ''}`}>
                      {artist.overview || artist.bio}
                    </p>
                    {(artist.overview || artist.bio).length > 180 && (
                      <button
                        onClick={() => setIsBioExpanded(!isBioExpanded)}
                        className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 mt-1 inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {isBioExpanded ? 'Show less' : 'Show more'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Compact Stats Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Status</div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className={`text-xs sm:text-sm font-bold ${
                      missingAlbumsCount === 0 && partialAlbumsCount === 0 && totalAlbumsCount > 0
                        ? 'text-emerald-400'
                        : downloadedAlbumsCount > 0 || partialAlbumsCount > 0
                          ? 'text-amber-400'
                          : 'text-slate-400'
                    }`}>
                      {missingAlbumsCount === 0 && partialAlbumsCount === 0 && totalAlbumsCount > 0
                        ? 'Complete'
                        : downloadedAlbumsCount > 0 || partialAlbumsCount > 0
                          ? 'Partial'
                          : 'Missing'}
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      ({downloadedAlbumsCount}/{totalDiscographyCount})
                    </span>
                  </div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Albums</div>
                  <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-100 tabular-nums">
                    {totalAlbumsCount}
                  </div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Complete</div>
                  <div className="mt-0.5 text-xs sm:text-sm font-bold text-emerald-400 tabular-nums">
                    {downloadedAlbumsCount}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => missingAlbumsCount > 0 && setMissingModalOpen(true)}
                  disabled={missingAlbumsCount === 0}
                  className={`text-left px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10 transition-all ${
                    missingAlbumsCount > 0
                      ? 'hover:border-amber-500/40 hover:bg-slate-900/80 cursor-pointer group'
                      : 'cursor-default'
                  }`}
                  title={missingAlbumsCount > 0 ? 'Click to view missing albums' : undefined}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Missing</span>
                    {missingAlbumsCount > 0 && (
                      <span className="text-[10px] font-semibold text-amber-400/80 group-hover:text-amber-300 transition-colors">
                        View
                      </span>
                    )}
                  </div>
                  <div className={`mt-0.5 text-xs sm:text-sm font-bold tabular-nums ${missingAlbumsCount > 0 ? 'text-amber-400' : 'text-slate-100'}`}>
                    {missingAlbumsCount}
                  </div>
                </button>
              </div>

              {/* Unified Action Row */}
              <div className="flex flex-wrap items-center gap-2.5">
                {downloadedAlbumsCount > 0 && (
                  <button
                    onClick={() => {
                      if (isCurrentArtistPlaying) {
                        togglePlay();
                      } else {
                        playArtist(artist);
                      }
                    }}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-lg shadow-cyan-500/20 transition-all active:scale-[0.98] cursor-pointer"
                  >
                    {isCurrentArtistPlaying ? (
                      <Pause className="w-4 h-4 fill-white" />
                    ) : (
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    )}
                    {isCurrentArtistPlaying ? 'Pause Artist' : 'Play Artist'}
                  </button>
                )}
                <button
                  onClick={handleSearchMissing}
                  disabled={searchingMissing}
                  className="px-4 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-white/10 hover:border-cyan-500/40 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                  title="Search releases for missing albums"
                >
                  {searchingMissing ? <Loader2 className="w-4 h-4 animate-spin text-cyan-400" /> : <Zap className="w-4 h-4 text-cyan-400" />}
                  <span>Auto Search</span>
                </button>
                <button
                  onClick={() => selectedAlbum && setManualSearchAlbum(selectedAlbum)}
                  disabled={!selectedAlbum}
                  className="px-4 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 hover:text-white border border-white/10 hover:border-white/20 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-40 cursor-pointer"
                  title="Interactive release search for selected album"
                >
                  <Search className="w-4 h-4 text-slate-400" />
                  <span>Manual</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* ── Scrollable Albums Card ───────────────────────────────────────── */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl shadow-xl shadow-black/50 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 sm:mb-4">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-2">
              <Disc className="w-5 h-5 text-cyan-400" />
              <h2 className="text-sm sm:text-base font-bold text-white tracking-wide uppercase">
                Albums ({filteredAlbums.length})
              </h2>
            </div>

            {hasSinglesOrEPs && (
              <div className="flex items-center p-0.5 rounded-xl bg-slate-900 border border-white/5">
                <button
                  onClick={() => setActiveTab('albums')}
                  className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    activeTab === 'albums'
                      ? 'bg-cyan-500 text-slate-950 font-bold shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Albums
                </button>
                <button
                  onClick={() => setActiveTab('singles')}
                  className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    activeTab === 'singles'
                      ? 'bg-cyan-500 text-slate-950 font-bold shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Singles & EPs
                </button>
                <button
                  onClick={() => setActiveTab('all')}
                  className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    activeTab === 'all'
                      ? 'bg-cyan-500 text-slate-950 font-bold shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setMissingModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-all shadow-lg shadow-cyan-500/20 active:scale-[0.98] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              Add Album
            </button>

            {/* Carousel Scroll Navigation Arrows */}
            {filteredAlbums.length > 0 && (
              <div className="hidden sm:flex items-center gap-2">
                <button
                  onClick={() => handleScroll('left')}
                  className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-white/10 transition-colors cursor-pointer"
                  title="Scroll left"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handleScroll('right')}
                  className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-white/10 transition-colors cursor-pointer"
                  title="Scroll right"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Horizontally Scrollable Row */}
        {filteredAlbums.length === 0 ? (
          <div className="text-center py-10 text-slate-500 bg-slate-900/30 border border-white/5 rounded-2xl space-y-2">
            <Disc className="w-8 h-8 mx-auto opacity-30 text-cyan-400" />
            <p className="text-sm font-semibold text-slate-400">No albums added yet</p>
          </div>
        ) : (
          <div
            ref={scrollRef}
            className="flex items-stretch gap-4 overflow-x-auto py-3 px-3 scroll-px-3 scroll-smooth snap-x scrollbar-none custom-scrollbar"
            style={{ scrollbarWidth: 'thin' }}
          >
            {filteredAlbums.map((album) => {
              const isSelected = selectedAlbum?.id === album.id;
              return (
                <div key={album.id} className="w-36 sm:w-48 shrink-0 snap-start">
                  <AlbumCard
                    album={album}
                    subtitleMode="type"
                    isSelected={isSelected}
                    onClick={() => setSelectedAlbumId(album.id)}
                    onManualSearch={setManualSearchAlbum}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Tracklist Card (Full Width Below Albums) ────────────────────── */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl shadow-xl shadow-black/50 p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4 pb-3 border-b border-white/5">
          <div className="flex items-center gap-3.5 min-w-0">
            {selectedAlbumCover ? (
              <img
                src={selectedAlbumCover}
                alt={selectedAlbum?.title}
                className="w-12 h-12 rounded-xl object-cover border border-white/10 shrink-0 shadow-md"
              />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-slate-900 border border-white/10 flex items-center justify-center shrink-0 text-cyan-400">
                <Disc className="w-6 h-6" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white truncate">
                  {selectedAlbum?.title || 'Tracklist'}
                </h2>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                {selectedAlbum?.year && <span>{selectedAlbum.year}</span>}
                {selectedAlbum?.year && <span>•</span>}
                <span>{totalTracksCount} tracks</span>
                <span>•</span>
                <span className="text-emerald-400 font-medium">{downloadedTracksCount} downloaded</span>
              </div>
            </div>
          </div>

          {/* Selected Album Quick Actions */}
          {selectedAlbum && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {downloadedTracksCount > 0 && (
                <button
                  onClick={handlePlaySelectedAlbum}
                  className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-lg shadow-cyan-500/20 transition-all active:scale-[0.98] cursor-pointer"
                >
                  {isSelectedAlbumPlaying ? (
                    <Pause className="w-3.5 h-3.5 fill-white" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                  )}
                  {isSelectedAlbumPlaying ? 'Pause' : 'Play Album'}
                </button>
              )}

              <button
                onClick={handleAutoSearchAlbum}
                disabled={searchingAlbum}
                className="px-3.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-white/10 hover:border-cyan-500/40 text-xs font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                title="Auto search releases for this album"
              >
                {searchingAlbum ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                ) : (
                  <Zap className="w-3.5 h-3.5 text-cyan-400" />
                )}
                <span>Auto Search</span>
              </button>

              <button
                onClick={() => setManualSearchAlbum(selectedAlbum)}
                className="px-3.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 hover:text-white border border-white/10 hover:border-white/20 text-xs font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                title="Interactive release search"
              >
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <span>Manual</span>
              </button>

              <button
                onClick={() => navigate(`/music/albums/${selectedAlbum.id}`)}
                className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-slate-400 hover:text-cyan-400 border border-white/10 hover:border-white/20 transition-all active:scale-[0.98] cursor-pointer"
                title="Open full album page"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Tracks List Table */}
        <div className="space-y-6">
          {tracklistLoading ? (
            <div className="flex items-center justify-center py-16 bg-slate-900/40 border border-white/5 rounded-2xl">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
            </div>
          ) : Object.keys(discGroups).length === 0 ? (
            <div className="text-center py-14 bg-slate-900/30 border border-white/5 rounded-2xl text-slate-500">
              <FileAudio className="w-10 h-10 mx-auto mb-2 opacity-30 text-cyan-400" />
              <p className="text-base font-semibold text-slate-300">No track listing available</p>
              <p className="text-sm text-slate-500 mt-1">Tracks will be populated during download or manual search.</p>
            </div>
          ) : (
            Object.keys(discGroups).map((discNum) => (
              <div key={discNum} className="space-y-2">
                {Object.keys(discGroups).length > 1 && (
                  <div className="flex items-center gap-2.5 px-1 pt-1">
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-xs font-bold uppercase tracking-wider shadow-sm">
                      <Disc className="w-4 h-4" />
                      <span>Disc {discNum}</span>
                    </div>
                    <span className="text-xs text-slate-400 font-medium">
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
                        const isTrackDownloaded =
                          !isMissing && (track.status === 'downloaded' || track.file_path);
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
                                      const readyQueue = (tracklist || [])
                                        .filter((t) => !t.missing)
                                        .map((t) => ({
                                          ...t,
                                          artist_name: t.artist_name || artist.name,
                                          artist_id: t.artist_id || artist.id,
                                          album_title: t.album_title || selectedAlbum?.title,
                                          album_id: t.album_id || selectedAlbum?.id,
                                          album_mbid: t.album_mbid || selectedAlbum?.mbid,
                                        }));
                                      const currentPlayable = {
                                        ...track,
                                        artist_name: track.artist_name || artist.name,
                                        artist_id: track.artist_id || artist.id,
                                        album_title: track.album_title || selectedAlbum?.title,
                                        album_id: track.album_id || selectedAlbum?.id,
                                        album_mbid: track.album_mbid || selectedAlbum?.mbid,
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

                            <td
                              className={`py-2.5 px-2.5 sm:py-3.5 sm:px-4 font-semibold text-sm sm:text-base ${
                                isMissing ? 'text-slate-400 italic' : 'text-slate-100 hover:text-cyan-300 transition-colors'
                              }`}
                            >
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
      </motion.div>

      {/* ── Delete Confirmation Modal ───────────────────────────────────────── */}
      <ModalShell
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        size="md"
        title={`Delete ${artist.name}`}
        icon={<Trash2 className="w-5 h-5 text-rose-400" />}
      >
        <div className="space-y-4 text-sm text-slate-300">
          <p>
            Are you sure you want to remove <strong className="text-white">{artist.name}</strong> from your library?
          </p>
          <p className="text-xs text-slate-400">
            This will remove all tracked albums and release metadata for this artist.
          </p>

          <label className="flex items-center gap-2.5 pt-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={deleteFiles}
              onChange={(e) => setDeleteFiles(e.target.checked)}
              className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-rose-500 focus:ring-rose-500/30"
            />
            <span className="text-xs text-rose-300 font-medium">
              Also delete all audio files from disk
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
              {deleting ? 'Deleting...' : 'Delete Artist'}
            </button>
          </div>
        </div>
      </ModalShell>

      {/* ── Manual Search Modal ─────────────────────────────────────────────── */}
      {manualSearchAlbum && (
        <ManualSearchModal
          mediaId={manualSearchAlbum.id}
          mediaType="album"
          title={`${artist.name} - ${manualSearchAlbum.title}`}
          onClose={() => setManualSearchAlbum(null)}
          onGrabbed={() => {
            setManualSearchAlbum(null);
            fetchArtist();
          }}
        />
      )}

      <AddArtistModal
        open={addAlbumOpen}
        onClose={() => setAddAlbumOpen(false)}
        initialSearchType="album"
        initialQuery={artist?.name || ''}
        onAdded={() => {
          setAddAlbumOpen(false);
          fetchArtist();
        }}
      />

      {/* ── Missing Albums Modal ─────────────────────────────────────────────── */}
      <ModalShell
        open={missingModalOpen}
        onClose={() => setMissingModalOpen(false)}
        size="lg"
        title={`Missing Albums — ${artist.name}`}
        icon={<AlertCircle className="w-5 h-5 text-amber-400" />}
      >
        <div className="space-y-5 max-h-[65vh] overflow-y-auto pr-1">
          {unaddedAlbums.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Not in Library ({unaddedAlbums.length})
                </h4>
                <span className="text-[11px] text-slate-500">Add to monitor & search</span>
              </div>
              <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-slate-950/50 overflow-hidden">
                {unaddedAlbums.map((alb) => {
                  const isAdding = addingAlbumMbid === alb.mbid;
                  return (
                    <div
                      key={alb.mbid}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-white/[0.03] transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-semibold text-slate-100 truncate">{alb.title}</span>
                          {alb.mbid && (
                            <a
                              href={`https://musicbrainz.org/release-group/${alb.mbid}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-slate-500 hover:text-cyan-400 shrink-0 transition-colors"
                              title="View on MusicBrainz"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 flex items-center gap-1.5 mt-0.5">
                          {alb.year && <span className="tabular-nums">{alb.year}</span>}
                          {alb.year && alb.albumType && <span>•</span>}
                          {alb.albumType && <span>{alb.albumType}</span>}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddMissingAlbum(alb)}
                        disabled={Boolean(addingAlbumMbid)}
                        className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {isAdding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                        <span>{isAdding ? 'Adding...' : 'Add'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {addedMissingAlbums.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                In Library — Not Downloaded ({addedMissingAlbums.length})
              </h4>
              <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-slate-950/50 overflow-hidden">
                {addedMissingAlbums.map((alb) => (
                  <div
                    key={alb.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-white/[0.03] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMissingModalOpen(false);
                          navigate(`/music/albums/${alb.id}`);
                        }}
                        className="text-sm font-semibold text-slate-100 hover:text-cyan-400 truncate block text-left transition-colors cursor-pointer"
                      >
                        {alb.title}
                      </button>
                      <div className="text-xs text-slate-400 flex items-center gap-1.5 mt-0.5">
                        {alb.year && <span className="tabular-nums">{alb.year}</span>}
                        {alb.year && <span>•</span>}
                        <span className="capitalize">{alb.monitored ? 'Monitored' : 'Unmonitored'}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMissingModalOpen(false);
                        setManualSearchAlbum(alb);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 border border-white/10 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                    >
                      <Search className="w-3.5 h-3.5 text-slate-400" />
                      <span>Manual</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {unaddedAlbums.length === 0 && addedMissingAlbums.length === 0 && (
            <p className="text-sm text-slate-400 text-center py-6">No missing albums found for this artist.</p>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-white/10">
            <span className="text-xs text-slate-500">Looking for an EP, single, or special release?</span>
            <button
              type="button"
              onClick={() => {
                setMissingModalOpen(false);
                setAddAlbumOpen(true);
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 border border-white/10 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-cyan-400" />
              <span>Search MusicBrainz</span>
            </button>
          </div>
        </div>
      </ModalShell>
    </div>
  );
}
