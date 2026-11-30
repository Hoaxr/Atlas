import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useParams, useNavigate, Link } from 'react-router-dom';
import api from '../lib/api';
import { formatSize, parseResolution, parseCodec, parseAudio, getReleaseTitleFromPath, LANG_NAME } from '../lib/format';
import { useSettings } from '../lib/useSettings';
import { useTMDBDetails } from '../lib/useTMDBDetails';
import { cachedMovies } from '../lib/libraryCache';
import {
  ArrowLeft, Search, Download, Film, PlayCircle, Bookmark, BookmarkMinus,
  Star, X, RefreshCw, Loader2, ChevronDown, ChevronRight, ChevronLeft,
  Folder, Zap, Trash2, HardDrive, Globe, Eye, Volume2
} from 'lucide-react';
import { customAlert, customConfirm } from '../utils/alerts';
import { useOutsideClick } from '../lib/useOutsideClick';
import { posterUrl, backdropUrl } from '../lib/posterUrl';

import TrailerModal from '../components/TrailerModal';
import ManualSearchModal from '../components/ManualSearchModal';
import RemapModal from '../components/RemapModal';
import ModalShell from '../components/shared/ModalShell';
import InlineError from '../components/shared/InlineError';
import { ProviderLabel } from '../utils/providerColors';
import FolderBrowserModal from '../components/FolderBrowserModal';
import SubtitleLanguageBadge from '../components/shared/SubtitleLanguageBadge';
import SubtitleManagerModal from '../components/subtitles/SubtitleManagerModal';
import CustomSelect from '../components/shared/CustomSelect';

export default function MovieDetails() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [movie, setMovie] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [isTrailerOpen, setIsTrailerOpen] = useState(false);
  const { providerLangs, profiles } = useSettings();

  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [remapModalOpen, setRemapModalOpen] = useState(false);
  const [remapQuery, setRemapQuery] = useState('');
  const [remapSearching, setRemapSearching] = useState(false);
  const [remapResults, setRemapResults] = useState([]);
  const [remapHasSearched, setRemapHasSearched] = useState(false);
  const [remapping, setRemapping] = useState(false);
  const [downloadingSubs, setDownloadingSubs] = useState({});
  const [openLangMenu, setOpenLangMenu] = useState(null);
  const [updatingQuality, setUpdatingQuality] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [filesExpanded, setFilesExpanded] = useState(false);
  const [movieFiles, setMovieFiles] = useState([]);

  const { tmdbDetails, trailerKey, refetch: refetchTMDB } = useTMDBDetails('movie', movie?.tmdb_id);

  const [subSearchModal, setSubSearchModal] = useState({ open: false, code: '', label: '' });
  const [subSearchResults, setSubSearchResults] = useState([]);
  const [subSearching, setSubSearching] = useState(false);
  const [subSearched, setSubSearched] = useState(false);
  const [subManagerOpen, setSubManagerOpen] = useState(false);

  const [folderBrowserOpen, setFolderBrowserOpen] = useState(false);
  const [deleteMenuOpen, setDeleteMenuOpen] = useState(false);
  const deleteMenuRef = useOutsideClick(() => setDeleteMenuOpen(false), deleteMenuOpen);
  const [mobileDeleteMenuOpen, setMobileDeleteMenuOpen] = useState(false);
  const mobileDeleteMenuRef = useOutsideClick(() => setMobileDeleteMenuOpen(false), mobileDeleteMenuOpen);

  // Prev/next navigation
  const [siblingIds, setSiblingIds] = useState([]);
  const fetchRequestIdRef = useRef(0);
  const [autoSearching, setAutoSearching] = useState(false);
  const [isOverviewExpanded, setIsOverviewExpanded] = useState(false);

  // Use cached library data for sibling navigation — avoids a full re-fetch on every detail page visit.
  // Falls back to a lightweight fetch (no badge/subtitle computation) only when cache is cold.
  useEffect(() => {
    if (cachedMovies && cachedMovies.length > 0) {
      setSiblingIds(cachedMovies.map(m => m.id));
      return;
    }
    api.get('/library/movies?badges=false').then(res => {
      if (res.data?.data) {
        setSiblingIds(res.data.data.map(m => m.id));
      }
    }).catch(() => {});
  }, []);

  const currentIndex = siblingIds.indexOf(Number(id));
  const prevId = currentIndex > 0 ? siblingIds[currentIndex - 1] : null;
  const nextId = currentIndex >= 0 && currentIndex < siblingIds.length - 1 ? siblingIds[currentIndex + 1] : null;

  useEffect(() => {
    if (!openLangMenu) return;
    const handler = (e) => {
      if (e.target.closest('[data-lang-badge]') || e.target.closest('[data-lang-menu]')) return;
      setOpenLangMenu(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [openLangMenu]);

  const fetchMovieData = useCallback(async (silent = true) => {
    const reqId = ++fetchRequestIdRef.current;
    try {
      const res = await api.get(`/library/movies/${id}`);
      if (reqId !== fetchRequestIdRef.current) return;
      if (res.data.status === 'success') {
        setLoadError(false);
        const data = res.data.data;
        setMovie(data);
        if (data.files) setMovieFiles(data.files);
      }
    } catch (e) {
      if (reqId !== fetchRequestIdRef.current) return;
      if (e.response?.status === 404) {
        navigate('/');
        return;
      }
      console.error(e);
      if (!silent) setLoadError(true);
    }
  }, [id, navigate]);

  const toggleFiles = () => setFilesExpanded(prev => !prev);

  useEffect(() => {
    fetchMovieData(false);
  }, [fetchMovieData]);

  const refreshAll = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await api.post(`/library/movies/${id}/refresh`);
      await fetchMovieData(true);
      await refetchTMDB();
      customAlert('Movie refreshed!');
    } catch (e) {
      console.error('Failed to rescan folder', e);
      customAlert('Failed to refresh movie', 'error');
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchMovieData, refetchTMDB, id]);

  const handleQualityChange = async (profileId) => {
    setUpdatingQuality(true);
    try {
      const res = await api.put(`/library/movies/${movie.id}/quality`, { profileId: profileId || null });
      if (res.data.status === 'success') {
        setMovie(prev => ({ ...prev, quality_profile_id: profileId || null, quality_profile_name: profiles.find(p => p.id === profileId)?.name || null }));
      }
    } catch (err) {
      console.error('Failed to update quality profile', err);
      customAlert('Failed to update quality profile', 'error');
    } finally {
      setUpdatingQuality(false);
    }
  };

  const handleSubSearch = async () => {
    setSubSearching(true);
    setSubSearchResults([]);
    setSubSearched(false);
    try {
      const res = await api.get(`/library/movies/${movie.id}/search-subs`, {
        params: { lang: subSearchModal.code }
      });
      if (res.data.status === 'success') {
        setSubSearchResults(res.data.data);
      }
    } catch {
      customAlert('Search failed', 'error');
    } finally {
      setSubSearching(false);
      setSubSearched(true);
    }
  };

  const handleRemapSearch = async () => {
    if (!remapQuery.trim()) return;
    setRemapSearching(true);
    setRemapResults([]);
    setRemapHasSearched(false);
    try {
      const res = await api.get(`/tmdb/search/movie`, {
        params: { query: remapQuery.trim() }
      });
      if (res.data.status === 'success') {
        setRemapResults(res.data.data);
      }
    } catch {
      customAlert('Search failed', 'error');
    } finally {
      setRemapSearching(false);
      setRemapHasSearched(true);
    }
  };

  const handleRemapConfirm = async (newMovie) => {
    if (!await customConfirm(`Remap "${movie.title}" to "${newMovie.title}"?\n\nThis will update the poster, overview, rating and all metadata from the new TMDB entry.`)) return;

    setRemapping(true);
    try {
      const res = await api.put(`/library/movies/${movie.id}/remap`, {
        tmdbId: newMovie.id,
        title: newMovie.title,
        year: newMovie.release_date ? newMovie.release_date.split('-')[0] : null,
        poster_path: newMovie.poster_path,
        overview: newMovie.overview,
        vote_average: newMovie.vote_average || 0
      });
      if (res.data.status === 'success') {
        customAlert(`Remapped to "${newMovie.title}" successfully!`);
        setRemapModalOpen(false);
        refreshAll();
      }
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to remap movie';
      customAlert(msg, 'error');
    } finally {
      setRemapping(false);
    }
  };

  if (loadError && !movie) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 relative z-10">
        <InlineError
          message="Failed to load movie details. Please check your connection and try again."
          onRetry={() => { setLoadError(false); fetchMovieData(false); }}
        />
      </div>
    );
  }

  if (!movie) return null;

  /* ─── Derived data ─── */

  const resolution = movie.resolution || parseResolution(movie.scene_name || movie.file_path);
  const codec = movie.codec || parseCodec(movie.scene_name || movie.file_path);
  const audio = movie.audio || parseAudio(movie.scene_name || movie.file_path);
  const genres = tmdbDetails?.genres || [];
  const castList = tmdbDetails?.credits?.cast?.slice(0, 5) || [];
  const addedDate = (movie.added_at || movie.created_at) ? new Date(movie.added_at || movie.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;

  // US content rating from release_dates
  let certification = '';
  if (tmdbDetails?.release_dates?.results) {
    const usRelease = tmdbDetails.release_dates.results.find(r => r.iso_3166_1 === 'US');
    if (usRelease) {
      const certEntry = usRelease.release_dates.find(d => d.certification);
      if (certEntry) certification = certEntry.certification;
    }
  }

  // Runtime
  let runtime = '';
  if (tmdbDetails?.runtime) {
    const h = Math.floor(tmdbDetails.runtime / 60);
    const m = tmdbDetails.runtime % 60;
    runtime = h > 0 ? `${h}h ${m}m` : `${m}m`;
  }

  // Status label & color
  const isNotReleased = movie.release_date && new Date(movie.release_date) > new Date();
  const statusLabel = (movie.status === 'monitored' && isNotReleased) ? 'Not Released' : movie.status;
  const statusColorClass =
    statusLabel === 'downloaded' ? 'text-emerald-400' :
    statusLabel === 'downloading' ? 'text-blue-400' :
    statusLabel === 'monitored' ? 'text-emerald-400' :
    statusLabel === 'Not Released' ? 'text-blue-400' :
    'text-rose-400';

  return (
    <div className="relative min-h-screen pb-12">
      {/* Backdrop */}
      {tmdbDetails?.backdrop_path ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.2 }}
          className="fixed inset-0 z-0"
        >
          <img
            src={backdropUrl('movies', movie.tmdb_id, tmdbDetails.backdrop_path, 'original')}
            alt=""
            onError={(e) => {
              const target = e.currentTarget;
              if (tmdbDetails.backdrop_path && !target.dataset.fallback) {
                target.dataset.fallback = 'true';
                target.src = `https://image.tmdb.org/t/p/original${tmdbDetails.backdrop_path}`;
              } else {
                target.style.display = 'none';
              }
            }}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-slate-950/85 via-slate-950/75 to-slate-950/98" />
        </motion.div>
      ) : (
        <div className="fixed inset-0 z-0 bg-slate-950" />
      )}

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 max-w-6xl mx-auto w-full space-y-4"
      >
        {/* ── Top Navigation ── */}
        <div className="flex items-center justify-between">
          <button
            onClick={() => navigate('/movies')}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-200 rounded-lg border border-slate-800 hover:border-slate-700 transition-colors text-sm font-medium shrink-0"
          >
            <ArrowLeft className="w-4 h-4" /> Back
          </button>

          {/* Center action buttons on mobile */}
          <div className="flex items-center gap-1.5 md:hidden">
            <button
              onClick={refreshAll}
              disabled={isRefreshing}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 rounded-lg transition-colors text-slate-300 hover:text-cyan-400 disabled:opacity-40 border border-slate-800"
              title="Refresh metadata"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
            <div ref={mobileDeleteMenuRef} className="relative">
              <button
                onClick={() => setMobileDeleteMenuOpen(!mobileDeleteMenuOpen)}
                className="p-2 bg-rose-500/10 hover:bg-rose-500/20 rounded-lg transition-colors text-rose-400 border border-rose-500/20"
                title="Delete movie"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              {mobileDeleteMenuOpen && (
                <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2 w-60 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl shadow-black/60 z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800">
                    <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Remove from Library</p>
                  </div>
                  <button
                    onClick={async () => {
                      setMobileDeleteMenuOpen(false);
                      if (!await customConfirm(`Delete "${movie.title}" and permanently delete its files from disk?\n\nThis cannot be undone.`, { title: 'Delete Movie + Files', type: 'warning', confirmText: 'Delete Files' })) return;
                      try {
                        await api.delete(`/library/movies/${movie.id}?deleteFiles=true`);
                        customAlert('Movie and files removed.', 'success');
                        navigate('/movies');
                      } catch (err) {
                        customAlert(err.response?.data?.message || 'Failed to remove movie.', 'error');
                      }
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-rose-400 hover:bg-rose-500/10 transition-colors text-left"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <div>
                      <p className="font-semibold text-xs">Delete + Files</p>
                      <p className="text-[11px] text-slate-500">Remove from library and delete files</p>
                    </div>
                  </button>
                  <div className="border-t border-slate-800" />
                  <button
                    onClick={async () => {
                      setMobileDeleteMenuOpen(false);
                      if (!await customConfirm(`Remove "${movie.title}" from your library? Files on disk will be kept.`)) return;
                      try {
                        await api.delete(`/library/movies/${movie.id}?deleteFiles=false`);
                        customAlert('Movie removed from library.', 'success');
                        navigate('/movies');
                      } catch (err) {
                        customAlert(err.response?.data?.message || 'Failed to remove movie.', 'error');
                      }
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-800/60 transition-colors text-left"
                  >
                    <X className="w-4 h-4 shrink-0" />
                    <div>
                      <p className="font-semibold text-xs">Remove Only</p>
                      <p className="text-[11px] text-slate-500">Remove from library, keep files</p>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => prevId && navigate(`/movies/${prevId}`)}
              disabled={!prevId}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
              title="Previous movie"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => nextId && navigate(`/movies/${nextId}`)}
              disabled={!nextId}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 hover:border-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
              title="Next movie"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ── Main Card ── */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl shadow-xl shadow-black/50 p-4 sm:p-6 lg:p-7">
          <div className="flex flex-col md:flex-row gap-6 lg:gap-8 items-start">

            {/* ─── Left: Poster Column ─── */}
            <div className="w-full max-w-[280px] mx-auto md:max-w-none md:w-[260px] lg:w-[280px] shrink-0 flex flex-col gap-3">
              {/* Poster */}
              <div className="relative group rounded-lg overflow-hidden shadow-lg border border-slate-800 aspect-[2/3] bg-slate-950">
                <div className="absolute inset-0 flex flex-col items-center justify-center p-3 text-center text-slate-500">
                  <Film className="w-10 h-10 text-slate-600 mb-2" />
                  <span className="text-xs text-slate-400 font-medium line-clamp-2">{movie.title}</span>
                </div>
                <img
                  src={posterUrl('movies', movie.tmdb_id, movie.poster_path)}
                  alt={movie.title}
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (movie.poster_path && !target.dataset.fallback) {
                      target.dataset.fallback = 'true';
                      target.src = `https://image.tmdb.org/t/p/w500${movie.poster_path}`;
                    } else {
                      target.style.display = 'none';
                    }
                  }}
                  className="relative z-10 w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-slate-900 to-transparent pointer-events-none z-10" />
                <button
                  type="button"
                  onClick={() => {
                    if (trailerKey) {
                      setIsTrailerOpen(true);
                    } else {
                      window.open(
                        `https://www.youtube.com/results?search_query=${encodeURIComponent(`${movie.title} ${movie.year || ''} trailer`)}`,
                        '_blank',
                        'noopener,noreferrer'
                      );
                    }
                  }}
                  className="absolute inset-0 z-20 flex items-center justify-center bg-black/0 group-hover:bg-black/50 transition-all duration-300 cursor-pointer"
                  title={trailerKey ? "Play trailer" : "Search trailer on YouTube"}
                  aria-label="Play trailer"
                >
                  <PlayCircle className="w-14 h-14 text-white/0 group-hover:text-white drop-shadow-2xl group-hover:scale-110 transition-all duration-300" />
                </button>
                {/* TMDB link badge */}
                {movie.tmdb_id && (
                  <a
                    href={`https://www.themoviedb.org/movie/${movie.tmdb_id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="absolute bottom-3 right-3 z-30 flex items-center gap-1.5 bg-[#0d253f]/80 hover:bg-[#0d253f] backdrop-blur-sm border border-[#01b4e4]/30 hover:border-[#01b4e4]/60 px-2 py-1 rounded-lg transition-all duration-200 group/tmdb"
                    title="View on TMDB"
                    onClick={e => e.stopPropagation()}
                  >
                    <svg viewBox="0 0 185.04 133.4" className="h-3.5 w-auto" aria-label="TMDB">
                      <defs>
                        <linearGradient id="tmdb-grad" x1="0.5" x2="0.5" y2="1" gradientUnits="objectBoundingBox">
                          <stop offset="0" stopColor="#90cea1"/>
                          <stop offset="1" stopColor="#01b4e4"/>
                        </linearGradient>
                      </defs>
                      <path d="M159.75 0H25.29A25.29 25.29 0 000 25.29v82.82a25.29 25.29 0 0025.29 25.29h134.46a25.29 25.29 0 0025.29-25.29V25.29A25.29 25.29 0 00159.75 0z" fill="url(#tmdb-grad)"/>
                      <path d="M40.38 76.64V56.5h7.96l4.64 12.81 4.64-12.81h7.96v20.14h-5.06V63.19l-5.34 13.45h-4.4L45.44 63.19v13.45zm28.06 0V56.5h5.58v20.14zm8.58 0V56.5h5.58v15.43h9.67v4.71zm18.53 0V56.5h5.58v15.43h9.67v4.71zm26.64.34a10.26 10.26 0 01-7.47-2.97 10.56 10.56 0 010-14.9 10.26 10.26 0 017.47-2.97 10.26 10.26 0 017.47 2.97 10.56 10.56 0 010 14.9 10.26 10.26 0 01-7.47 2.97zm0-5a5.07 5.07 0 003.67-1.45 5.58 5.58 0 000-7.55 5.07 5.07 0 00-3.67-1.45 5.07 5.07 0 00-3.67 1.45 5.58 5.58 0 000 7.55 5.07 5.07 0 003.67 1.45z" fill="#fff"/>
                    </svg>
                    <span className="text-[10px] font-bold text-[#01b4e4] group-hover/tmdb:text-white transition-colors tracking-wide">TMDB</span>
                  </a>
                )}
                {/* Remap button – bottom left */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setRemapModalOpen(true);
                    setRemapQuery('');
                    setRemapResults([]);
                    setRemapHasSearched(false);
                  }}
                  className="absolute bottom-3 left-3 flex items-center gap-1.5 bg-amber-500/10 hover:bg-amber-500/20 backdrop-blur-sm border border-amber-500/20 hover:border-amber-500/40 px-2 py-1 rounded-lg transition-all duration-200"
                  title="Remap movie"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                  <span className="text-[10px] font-bold text-amber-400 tracking-wide">Remap</span>
                </button>
              </div>

              {/* Rating, Status & Search Actions */}
              <div className="bg-slate-900/45 border border-white/10 rounded-2xl p-2.5 space-y-2.5">
                <div className="grid grid-cols-2 divide-x divide-white/10 py-1">
                  <div className="flex flex-col items-center justify-center px-2">
                    <div className="flex items-center justify-center gap-1 h-5">
                      <Star className={`w-3.5 h-3.5 ${movie.rating > 0 ? 'text-amber-400 fill-amber-400' : 'text-slate-500'}`} />
                      <span className="text-sm font-bold text-white leading-none">{movie.rating > 0 ? Number(movie.rating).toFixed(1) : 'N/A'}</span>
                      {movie.rating > 0 && <span className="text-[11px] text-slate-500 leading-none">/10</span>}
                    </div>
                    <p className="text-[9px] text-slate-500 uppercase tracking-wider font-semibold mt-1">TMDB Rating</p>
                  </div>
                  <div className="flex flex-col items-center justify-center px-2">
                    <div className="flex items-center justify-center h-5">
                      <span className={`text-xs font-bold capitalize leading-none ${statusColorClass}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <p className="text-[9px] text-slate-500 uppercase tracking-wider font-semibold mt-1">Status</p>
                  </div>
                </div>

                {/* Action buttons */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={async () => {
                      if (autoSearching) return;
                      if (await customConfirm(`Auto-search releases for "${movie.title}"?`)) {
                        setAutoSearching(true);
                        try {
                          const res = await api.post(`/library/movies/${movie.id}/auto-search`);
                          if (res.data.status === 'success') {
                            customAlert(`Found and grabbed: ${res.data.data?.title || res.data.message || 'Search started'}`);
                          } else {
                            customAlert(res.data.message || 'No suitable release found', 'error');
                          }
                          fetchMovieData();
                        } catch {
                          customAlert('Search failed.', 'error');
                        } finally {
                          setAutoSearching(false);
                        }
                      }
                    }}
                    disabled={autoSearching}
                    className="flex items-center justify-center gap-1.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold py-2 px-3 rounded-xl shadow-lg shadow-cyan-500/20 active:scale-[0.98] transition-all text-xs group disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {autoSearching ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Zap className="w-3.5 h-3.5 fill-current group-hover:scale-110 transition-transform" />
                    )}
                    <span>{autoSearching ? 'Searching...' : 'Auto Search'}</span>
                  </button>
                  <button
                    onClick={() => setSearchModalOpen(true)}
                    className="flex items-center justify-center gap-1.5 bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 hover:text-white border border-white/10 hover:border-white/20 font-semibold py-2 px-3 rounded-xl active:scale-[0.98] transition-all text-xs group shadow-sm"
                  >
                    <Search className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
                    <span>Manual</span>
                  </button>
                </div>
              </div>
            </div>

            {/* ─── Right: Content Column ─── */}
            <div className="flex-1 min-w-0 w-full flex flex-col">

              {/* Title Row */}
              <div className="flex items-start justify-between gap-3 mb-2 w-full">
                <div className="flex-1 min-w-0">
                  <div className="flex items-start gap-2.5 sm:gap-3">
                    <button 
                      onClick={async () => {
                        try {
                          const res = await api.post(`/library/movies/${movie.id}/toggle-monitor`);
                          if (res.data.status === 'success') {
                            fetchMovieData();
                            customAlert(res.data.data.monitored ? 'Movie is now monitored' : 'Movie is now unmonitored', 'success');
                          }
                        } catch {
                          customAlert('Failed to toggle monitor status', 'error');
                        }
                      }}
                      className="shrink-0 mt-0.5 hover:scale-110 transition-transform"
                      title={movie.monitored ? "Monitored" : "Unmonitored"}
                    >
                      {movie.monitored ? (
                        <Bookmark className="w-6 h-6 sm:w-7 sm:h-7 text-cyan-400 fill-cyan-400" />
                      ) : (
                        <BookmarkMinus className="w-6 h-6 sm:w-7 sm:h-7 text-slate-500" />
                      )}
                    </button>
                    <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold text-white tracking-tight leading-tight break-words min-w-0 flex-1">
                      {movie.title}
                    </h1>
                  </div>
                  {/* Meta Details Line: Year, Runtime, Certification */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-xs sm:text-sm text-slate-400">
                    <span className="font-semibold text-slate-300">{movie.year}</span>
                    {runtime && (
                      <>
                        <span className="text-slate-600 font-bold">•</span>
                        <span>{runtime}</span>
                      </>
                    )}
                    {certification && (
                      <>
                        <span className="text-slate-600 font-bold">•</span>
                        <span className="px-1.5 py-0.5 border border-slate-600/70 bg-slate-800/40 rounded text-[10px] sm:text-xs font-bold text-slate-300">
                          {certification}
                        </span>
                      </>
                    )}
                  </div>

                  {/* Genres text */}
                  {genres.length > 0 && (
                    <p className="text-xs text-slate-400/80 mt-1 font-medium tracking-wide">
                      {genres.map(g => g.name).join(' · ')}
                    </p>
                  )}
                </div>

                {/* Action Icons (Desktop) */}
                <div className="hidden md:flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={refreshAll}
                    disabled={isRefreshing}
                    className="p-2.5 bg-white/5 hover:bg-white/10 rounded-xl transition-colors text-slate-400 hover:text-cyan-400 disabled:opacity-40 border border-white/5 hover:border-white/10"
                    title="Refresh metadata"
                  >
                    <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                  </button>
                  <div ref={deleteMenuRef} className="relative">
                    <button
                      onClick={() => setDeleteMenuOpen(!deleteMenuOpen)}
                      className="p-2.5 bg-red-500/10 hover:bg-red-500/20 rounded-xl transition-colors text-red-400 border border-red-500/20 hover:border-red-500/30"
                      title="Delete movie"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    {deleteMenuOpen && (
                      <div className="absolute right-0 top-full mt-2 w-60 bg-slate-800 border border-white/10 rounded-2xl shadow-2xl z-50 overflow-hidden backdrop-blur-xl">
                        <div className="px-4 py-3 border-b border-white/5">
                          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Remove from Library</p>
                        </div>
                        <button
                          onClick={async () => {
                            setDeleteMenuOpen(false);
                            if (!await customConfirm(`Delete "${movie.title}" and permanently delete its files from disk?\n\nThis cannot be undone.`, { title: 'Delete Movie + Files', type: 'warning', confirmText: 'Delete Files' })) return;
                            try {
                              await api.delete(`/library/movies/${movie.id}?deleteFiles=true`);
                              customAlert('Movie and files removed.', 'success');
                              navigate('/movies');
                            } catch (err) {
                              customAlert(err.response?.data?.message || 'Failed to remove movie.', 'error');
                            }
                          }}
                          className="w-full flex items-center gap-3 px-4 py-3 text-sm text-red-400 hover:bg-red-500/10 transition-colors text-left"
                        >
                          <Trash2 className="w-4 h-4 shrink-0" />
                          <div>
                            <p className="font-semibold">Delete + Files</p>
                            <p className="text-xs text-slate-500">Remove from library and delete files</p>
                          </div>
                        </button>
                        <div className="border-t border-white/5" />
                        <button
                          onClick={async () => {
                            setDeleteMenuOpen(false);
                            if (!await customConfirm(`Remove "${movie.title}" from your library? Files on disk will be kept.`)) return;
                            try {
                              await api.delete(`/library/movies/${movie.id}?deleteFiles=false`);
                              customAlert('Movie removed from library.', 'success');
                              navigate('/movies');
                            } catch (err) {
                              customAlert(err.response?.data?.message || 'Failed to remove movie.', 'error');
                            }
                          }}
                          className="w-full flex items-center gap-3 px-4 py-3 text-sm text-slate-300 hover:bg-white/5 transition-colors text-left"
                        >
                          <X className="w-4 h-4 shrink-0" />
                          <div>
                            <p className="font-semibold">Remove Only</p>
                            <p className="text-xs text-slate-500">Remove from library, keep files</p>
                          </div>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Tagline & Overview */}
              {tmdbDetails?.tagline && (
                <p className="text-sm font-medium italic text-cyan-400/90 mb-2 max-w-2xl tracking-wide">
                  &ldquo;{tmdbDetails.tagline}&rdquo;
                </p>
              )}
              {movie.overview ? (
                <div className="mb-5 max-w-2xl">
                  <p className={`text-slate-300 text-sm leading-relaxed ${!isOverviewExpanded ? 'line-clamp-3 sm:line-clamp-none' : ''}`}>
                    {movie.overview}
                  </p>
                  {movie.overview.length > 160 && (
                    <button
                      onClick={() => setIsOverviewExpanded(!isOverviewExpanded)}
                      className="sm:hidden text-xs font-semibold text-cyan-400 hover:text-cyan-300 mt-1 inline-flex items-center gap-1 transition-colors"
                    >
                      {isOverviewExpanded ? 'Show less' : 'Show more'}
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-slate-500 italic text-sm leading-relaxed mb-5">
                  No overview available.
                </p>
              )}

              {/* ── Metadata Section ── */}
              <div className="space-y-3">

                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2 sm:gap-3 w-full">
                  <div className="flex items-center gap-2 sm:gap-2.5 bg-slate-800/30 dark:bg-slate-900/35 border border-slate-700/30 dark:border-white/5 rounded-xl p-2 sm:p-2.5 lg:p-3 min-w-0">
                    <Film className="w-4 h-4 text-cyan-400 shrink-0" />
                    <div className="min-w-0 flex-1 overflow-hidden">
                      <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-500 block truncate">Resolution</span>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-nowrap whitespace-nowrap">
                        <span className="text-xs sm:text-sm font-semibold text-slate-200 shrink-0 whitespace-nowrap">
                          {resolution !== 'Unknown' ? resolution : '-'}
                        </span>
                        {resolution !== 'Unknown' && codec !== 'Unknown' && (
                          <span className="text-[9px] sm:text-[10px] font-bold text-slate-300 uppercase bg-slate-800/80 px-1.5 py-0.5 rounded border border-white/10 shrink-0 whitespace-nowrap">
                            {codec}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 sm:gap-3 bg-slate-800/30 dark:bg-slate-900/35 border border-slate-700/30 dark:border-white/5 rounded-xl p-2.5 sm:p-3">
                    <HardDrive className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-500 block truncate">Size</span>
                      <span className="text-xs sm:text-sm font-semibold text-slate-200 block truncate">{formatSize(movie.size || movie.file_size)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 sm:gap-3 bg-slate-800/30 dark:bg-slate-900/35 border border-slate-700/30 dark:border-white/5 rounded-xl p-2.5 sm:p-3">
                    <Volume2 className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-500 block truncate">Audio</span>
                      <span className="text-xs sm:text-sm font-semibold text-slate-200 block truncate">{audio !== 'Unknown' ? audio : '-'}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 sm:gap-3 bg-slate-800/30 dark:bg-slate-900/35 border border-slate-700/30 dark:border-white/5 rounded-xl p-2.5 sm:p-3">
                    <Globe className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-500 block truncate">Language</span>
                      <span className="text-xs sm:text-sm font-semibold text-slate-200 block truncate">{(tmdbDetails?.original_language || movie.language || 'EN').toUpperCase()}</span>
                    </div>
                  </div>

                  <div 
                    onClick={() => {
                      const originalWatched = movie.watched;
                      const newWatched = movie.watched ? 0 : 1;
                      setMovie(prev => ({ ...prev, watched: newWatched }));
                      api.post(`/library/movies/${movie.id}/watched`, { watched: newWatched })
                        .then(() => {
                          sessionStorage.setItem('tracker-stale', 'true');
                        })
                        .catch(() => {
                          setMovie(prev => ({ ...prev, watched: originalWatched }));
                          customAlert('Failed to toggle watched status', 'error');
                        });
                    }}
                    className="flex items-center gap-2.5 sm:gap-3 bg-slate-800/30 dark:bg-slate-900/35 border border-slate-700/30 dark:border-white/5 rounded-xl p-2.5 sm:p-3 cursor-pointer hover:border-emerald-500/30 transition-colors group/watched"
                  >
                    <Eye className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400 shrink-0 group-hover/watched:text-emerald-400 transition-colors" />
                    <div className="min-w-0 flex-1">
                      <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-slate-500 block truncate">Watched</span>
                      <span className={`text-xs sm:text-sm font-semibold block truncate transition-colors ${movie.watched ? 'text-emerald-400' : 'text-slate-500 group-hover/watched:text-emerald-400'}`}>
                        {movie.watched ? 'Yes' : 'No'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* FILE, RELEASE & DETAILS PANEL */}
                <div className="bg-slate-900/40 border border-white/10 rounded-2xl p-4 space-y-4">
                  {/* PATH */}
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <Folder className="w-3.5 h-3.5 text-slate-500" />
                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Path</span>
                      <button
                        onClick={() => setFolderBrowserOpen(true)}
                        className="ml-auto flex items-center gap-1.5 text-[10px] font-bold text-amber-400 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20 px-2.5 py-1 rounded-lg transition-colors"
                      >
                        <Folder className="w-3 h-3" /> Import
                      </button>
                    </div>
                    <p className="text-xs font-mono text-slate-300 break-all select-all">
                      {movie.file_path || <span className="text-slate-600 italic">Not downloaded</span>}
                    </p>
                  </div>

                  {/* GRABBED RELEASE | QUALITY PROFILE */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 pt-3 border-t border-white/5 gap-3 sm:gap-4">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block mb-1">Grabbed Release</span>
                      {(movie.scene_name || movie.file_path) ? (
                        <p className="text-xs font-mono text-slate-300 break-all select-all">
                          {movie.scene_name || getReleaseTitleFromPath(movie.file_path)}
                        </p>
                      ) : (
                        <p className="text-slate-600 italic text-xs">No release grabbed</p>
                      )}
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block mb-1">Quality Profile</span>
                      {updatingQuality ? (
                        <div className="flex items-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                          <span className="text-xs text-slate-400">Updating...</span>
                        </div>
                      ) : (
                        <div>
                          <CustomSelect
                            theme="cyan"
                            value={movie.quality_profile_id || ''}
                            onChange={(e) => handleQualityChange(e.target.value ? parseInt(e.target.value) : null)}
                            options={[
                              { label: 'Unassigned', value: '' },
                              ...profiles.filter(p => !p.media_type || p.media_type === 'both' || p.media_type === 'movies').map(p => ({
                                label: p.name,
                                value: p.id
                              }))
                            ]}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* SUBTITLES | STUDIO | ADDED */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 pt-3 border-t border-white/5 gap-3 sm:gap-4">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block">Subtitles</span>
                        {movie.file_path && (
                          <button
                            onClick={() => setSubManagerOpen(true)}
                            className="text-[10px] font-semibold text-pink-400 hover:text-pink-300 transition-colors uppercase tracking-wider flex items-center gap-1"
                          >
                            Manage
                          </button>
                        )}
                      </div>
                      {!movie.file_path ? (
                        <p className="text-slate-600 italic text-xs">No file on disk</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {(() => {
                            const subsData = (() => {
                              const raw = movie.subtitles;
                              if (!raw) return [];
                              if (Array.isArray(raw)) return raw;
                              try { return JSON.parse(raw); } catch { return []; }
                            })();
                            const existingCodes = subsData.map(s => typeof s === 'string' ? s : s.lang).filter(Boolean);
                            const hasExistingSub = subsData.length > 0;
                            return providerLangs.map(code => (
                              <SubtitleLanguageBadge
                                key={code}
                                code={code}
                                exists={existingCodes.includes(code)}
                                hasExistingSub={hasExistingSub}
                                isOpen={openLangMenu === `${movie.id}-${code}`}
                                downloading={downloadingSubs[code]}
                                onOpenMenu={() => setOpenLangMenu(openLangMenu === `${movie.id}-${code}` ? null : `${movie.id}-${code}`)}
                                onAutoSearch={async () => {
                                  setOpenLangMenu(null);
                                  setDownloadingSubs(prev => ({ ...prev, [code]: true }));
                                  try {
                                    const res = await api.post(`/library/movies/${movie.id}/download-subs`, { langCode: code });
                                    customAlert(res.data.message);
                                    fetchMovieData();
                                  } catch (err) {
                                    customAlert(err.response?.data?.message || 'Auto search failed', 'error');
                                  } finally {
                                    setDownloadingSubs(prev => ({ ...prev, [code]: false }));
                                  }
                                }}
                                onManualSearch={() => {
                                  setOpenLangMenu(null);
                                  setSubSearchModal({ open: true, code, label: LANG_NAME[code] || code });
                                  setSubSearchResults([]);
                                  setSubSearched(false);
                                }}
                                onAutoTranslate={async () => {
                                  setOpenLangMenu(null);
                                  try {
                                    const res = await api.post('/library/subtitles/translate', {
                                      mediaType: 'movie',
                                      mediaId: movie.id,
                                      targetLangs: [LANG_NAME[code] || 'Dutch']
                                    });
                                    if (res.data.status === 'success') {
                                      customAlert(`Started translating ${LANG_NAME[code] || code} in background`, 'success');
                                    }
                                  } catch (err) {
                                    customAlert(err.response?.data?.message || 'Translation failed', 'error');
                                  }
                                }}
                              />
                            ));
                          })()}
                        </div>
                      )}
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block mb-1">Studio</span>
                      <p className="text-sm font-semibold text-slate-200 truncate">
                        {tmdbDetails?.production_companies?.[0]?.name || <span className="text-slate-600 italic">Unknown</span>}
                      </p>
                    </div>
                    {addedDate && (
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block mb-1">Added</span>
                        <p className="text-sm font-semibold text-slate-200">{addedDate}</p>
                      </div>
                    )}
                  </div>
                </div>

                {/* CAST */}
                {castList.length > 0 && (
                  <div className="pt-2">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block mb-2.5">Cast</span>
                    <div className="flex gap-6 overflow-x-auto p-1 -m-1 pb-2">
                      {castList.map((person) => (
                        <Link
                          key={person.credit_id}
                          to={`/person/${person.id}`}
                          className="shrink-0 flex flex-col items-center gap-2 group"
                        >
                          <div className="relative w-24 h-24 rounded-full overflow-hidden bg-slate-700 ring-2 ring-white/10 group-hover:ring-cyan-400/70 transition-all shadow-md flex items-center justify-center text-slate-500">
                            <svg className="w-10 h-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
                            {person.profile_path && (
                              <img
                                src={`https://image.tmdb.org/t/p/w185${person.profile_path}`}
                                alt={person.name}
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                className="absolute inset-0 w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
                                loading="lazy"
                              />
                            )}
                          </div>
                          <p className="text-xs font-semibold text-slate-300 group-hover:text-cyan-400 text-center leading-tight whitespace-nowrap transition-colors">{person.name}</p>
                          {person.character && (
                            <p className="text-[11px] text-slate-500 text-center leading-tight truncate max-w-[96px]">{person.character}</p>
                          )}
                        </Link>
                      ))}
                    </div>
                  </div>
                )}

              </div>
            </div>
          </div>
        </div>


        {/* ── Movie Files Section ── */}
        <div className="bg-slate-900/50 backdrop-blur-2xl rounded-2xl border border-white/10 shadow-xl shadow-black/30 overflow-hidden">
          <button
            onClick={toggleFiles}
            className="w-full flex items-center justify-between p-5 hover:bg-white/[0.02] transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center">
                <Folder className="w-4 h-4 text-amber-400" />
              </div>
              <span className="text-sm font-bold text-slate-200">Movie Files</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium bg-white/5 text-slate-400 px-3 py-1.5 rounded-full border border-white/5">
                {movieFiles.length} Files
              </span>
              {filesExpanded ? (
                <ChevronDown className="w-5 h-5 text-slate-400" />
              ) : (
                <ChevronRight className="w-5 h-5 text-slate-400" />
              )}
            </div>
          </button>
          <AnimatePresence>
            {filesExpanded && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.25 }}
                className="overflow-hidden"
              >
                {movieFiles.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 text-sm">No files found in directory.</div>
                ) : (
                  <div className="divide-y divide-white/5 border-t border-white/5">
                    {movieFiles.map((file) => (
                      <div key={file.name} className="flex items-center justify-between px-5 py-3.5 hover:bg-white/[0.02] transition-colors">
                        <div className="flex items-center gap-3 min-w-0">
                          <Film className="w-4 h-4 text-slate-500 shrink-0" />
                          <span className="text-sm text-slate-300 truncate">{file.name}</span>
                          <span className="text-xs text-slate-500 shrink-0 bg-white/5 px-2 py-0.5 rounded-lg">{formatSize(file.size)}</span>
                        </div>
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (await customConfirm(`Delete file "${file.name}"? This cannot be undone.`)) {
                              try {
                                const res = await api.delete(`/library/movies/${movie.id}/files/${encodeURIComponent(file.name)}`);
                                if (res.data.status === 'success') {
                                  customAlert('File deleted', 'success');
                                  setMovieFiles(movieFiles.filter(f => f.name !== file.name));
                                  fetchMovieData();
                                }
                              } catch {
                                customAlert('Failed to delete file', 'error');
                              }
                            }
                          }}
                          className="p-2 hover:bg-red-500/15 text-slate-500 hover:text-red-400 rounded-lg transition-colors ml-3 shrink-0"
                          title="Delete file"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="h-4" />
      </motion.div>

      {/* ── Modals ── */}
      {searchModalOpen && (
        <ManualSearchModal
          mediaId={movie.id}
          mediaType="movie"
          title={movie.title}
          onClose={() => setSearchModalOpen(false)}
          onGrabbed={fetchMovieData}
        />
      )}

      <RemapModal
        type="movie"
        title={movie?.title}
        currentTmdbId={movie?.tmdb_id}
        open={remapModalOpen}
        onClose={() => setRemapModalOpen(false)}
        query={remapQuery}
        setQuery={setRemapQuery}
        searching={remapSearching}
        hasSearched={remapHasSearched}
        results={remapResults}
        remapping={remapping}
        onSearch={handleRemapSearch}
        onConfirm={handleRemapConfirm}
      />

      {isTrailerOpen && trailerKey && (
        <TrailerModal trailerKey={trailerKey} onClose={() => setIsTrailerOpen(false)} />
      )}

      {subSearchModal.open && (
        <ModalShell
          open
          onClose={() => setSubSearchModal({ open: false, code: '', label: '' })}
          size="2xl"
          noHeader
          noFloatingClose
          noPadding
        >
          <div className="p-5 border-b border-white/5 flex items-center justify-between shrink-0">
            <div>
              <h3 className="text-lg font-bold text-slate-200 flex items-center gap-2">
                <Search className="w-5 h-5 text-cyan-400" />
                Search Subtitles — {subSearchModal.label}
              </h3>
            </div>
            <button onClick={() => setSubSearchModal({ open: false, code: '', label: '' })} className="text-slate-400 hover:text-white p-1 rounded-lg transition-colors">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="p-5 overflow-y-auto flex-1 min-h-0">
            {!subSearched ? (
              <div className="flex flex-col items-center justify-center py-16 text-slate-400">
                <p className="text-sm">Click <strong>Search Providers</strong> to find "{subSearchModal.label}" subtitles.</p>
              </div>
            ) : subSearchResults.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-slate-400">
                <p className="text-sm">No subtitles found from any provider.</p>
              </div>
            ) : (
              <div className="space-y-5">
                {subSearchResults.map((provider) => (
                  <div key={provider.provider}>
                    <div className="flex items-center gap-2 mb-3">
                      <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">{provider.provider}</span>
                      <span className="text-[10px] text-slate-600 bg-slate-800 px-2 py-0.5 rounded-full">{provider.items.length} result{provider.items.length > 1 ? 's' : ''}</span>
                    </div>
                    <div className="hidden md:flex items-center gap-3 px-3 py-1.5 text-[10px] text-slate-500 uppercase tracking-wider font-bold mb-1">
                      <span className="w-14 text-center">Score</span>
                      <span className="w-10 text-center">Lang</span>
                      <span className="w-20">Provider</span>
                      <span className="flex-1">Release / Uploader</span>
                      <span className="w-16 text-center hidden lg:block">Date</span>
                      <span className="w-10 text-center">Get</span>
                    </div>
                    <div className="space-y-1">
                      {provider.items.map((item, ii) => (
                        <div
                          key={ii}
                          className="w-full bg-slate-800/30 hover:bg-slate-700/50 rounded-lg border border-white/5 hover:border-cyan-500/30 transition-all group"
                        >
                          <div className="md:hidden p-3 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className={`shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded ${
                                  item.rating >= 100 ? 'bg-emerald-500/20 text-emerald-400' :
                                  item.rating >= 80 ? 'bg-emerald-500/20 text-emerald-400' :
                                  item.rating >= 60 ? 'bg-yellow-500/20 text-yellow-400' :
                                  item.rating > 0 ? 'bg-slate-700 text-slate-400' : 'bg-slate-800 text-slate-600'
                                }`}>
                                  {item.rating > 0 ? `${Math.round(item.rating)}%` : '—'}
                                </span>
                                <span className="shrink-0 text-[10px] uppercase font-bold bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded relative">
                                  {item.language || subSearchModal.label}
                                  {item.hearingImpaired && <span className="absolute -top-1 -right-1 w-2 h-2 bg-yellow-400 rounded-full" />}
                                </span>
                                <a href={item.url || '#'} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="text-[10px] text-slate-500 font-medium truncate hover:underline">
                                  <ProviderLabel provider={provider.provider} />
                                </a>
                              </div>
                              <button
                                onClick={async () => {
                                  setDownloadingSubs(prev => ({ ...prev, [subSearchModal.code]: true }));
                                  try {
                                    const res = await api.post(`/library/movies/${movie.id}/download-subs`, {
                                      langCode: subSearchModal.code,
                                      url: provider.provider === 'SubDL' ? (item.url || null) : null,
                                      fileId: item.fileId || null,
                                      subId: item.subId || null,
                                      provider: provider.provider
                                    });
                                    customAlert(res.data.message);
                                    setSubSearchModal({ open: false, code: '', label: '' });
                                    fetchMovieData();
                                  } catch (err) {
                                    customAlert(err.response?.data?.message || 'Download failed', 'error');
                                  } finally {
                                    setDownloadingSubs(prev => ({ ...prev, [subSearchModal.code]: false }));
                                  }
                                }}
                                className="shrink-0 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-400 border border-cyan-500/30 px-3 py-2 rounded-lg text-xs font-bold transition-colors"
                              >
                                <Download className="w-4 h-4" />
                              </button>
                            </div>
                            <p className="text-xs text-slate-300 leading-snug line-clamp-2" title={item.release || item.name}>
                              {item.release || item.name}
                            </p>
                            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5">
                              {item.uploader && <span className="text-[10px] text-slate-500 truncate max-w-[100px]">{item.uploader}</span>}
                              {item.fromTrusted && <span className="text-[10px] text-emerald-400/80 font-medium">✓ Trusted</span>}
                              {item.aiTranslated && <span className="text-[10px] text-amber-400/80">AI</span>}
                              {item.downloads > 0 && <span className="text-[10px] text-slate-500">{item.downloads} DL</span>}
                              {item.format && <span className="text-[10px] text-slate-600 uppercase">{item.format}</span>}
                              {item.uploadDate && <span className="text-[10px] text-slate-500 ml-auto">{item.uploadDate}</span>}
                            </div>
                          </div>
                          <div className="hidden md:flex items-center gap-3 px-3 py-2.5">
                            <span className={`w-14 text-center text-xs font-bold shrink-0 ${
                              item.rating >= 100 ? 'text-emerald-400' :
                              item.rating >= 80 ? 'text-emerald-400' :
                              item.rating >= 60 ? 'text-yellow-400' :
                              item.rating > 0 ? 'text-slate-400' : 'text-slate-600'
                            }`}>
                              {item.rating > 0 ? `${Math.round(item.rating)}%` : '—'}
                            </span>
                            <span className="w-10 text-center text-[10px] uppercase font-bold shrink-0 relative">
                              <span className="bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded">
                                {item.language || subSearchModal.label}
                              </span>
                              {item.hearingImpaired && <span className="absolute -top-1 -right-1 w-2 h-2 bg-yellow-400 rounded-full" />}
                            </span>
                            <a href={item.url || '#'} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="w-20 text-[10px] truncate shrink-0 font-medium hover:underline">
                              <ProviderLabel provider={provider.provider} />
                            </a>
                            <span className="flex-1 min-w-0">
                              <span className="text-xs text-slate-300 group-hover:text-white truncate block" title={item.release || item.name}>
                                {item.release || item.name}
                              </span>
                              <div className="flex items-center gap-2 mt-0.5">
                                {item.uploader && <span className="text-[10px] text-slate-500 truncate max-w-[120px]">{item.uploader}</span>}
                                {item.fromTrusted && <span className="text-[10px] text-emerald-400/80 font-medium">✓ Trusted</span>}
                                {item.aiTranslated && <span className="text-[10px] text-amber-400/80">AI</span>}
                                {item.downloads > 0 && <span className="text-[10px] text-slate-500">{item.downloads} DL</span>}
                                {item.format && <span className="text-[10px] text-slate-600 uppercase">{item.format}</span>}
                              </div>
                            </span>
                            <span className="text-[10px] text-slate-500 text-right shrink-0 max-w-[80px] truncate hidden lg:block">{item.uploadDate || ''}</span>
                            <button
                              onClick={async () => {
                                setDownloadingSubs(prev => ({ ...prev, [subSearchModal.code]: true }));
                                try {
                                  const res = await api.post(`/library/movies/${movie.id}/download-subs`, {
                                    langCode: subSearchModal.code,
                                    url: provider.provider === 'SubDL' ? (item.url || null) : null,
                                    fileId: item.fileId || null,
                                    subId: item.subId || null,
                                    provider: provider.provider
                                  });
                                  customAlert(res.data.message);
                                  setSubSearchModal({ open: false, code: '', label: '' });
                                  fetchMovieData();
                                } catch (err) {
                                  customAlert(err.response?.data?.message || 'Download failed', 'error');
                                } finally {
                                  setDownloadingSubs(prev => ({ ...prev, [subSearchModal.code]: false }));
                                }
                              }}
                              className="shrink-0 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-400 border border-cyan-500/30 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="p-4 border-t border-white/5 flex justify-end gap-2 shrink-0">
            <button onClick={() => setSubSearchModal({ open: false, code: '', label: '' })} className="px-4 py-2 text-sm font-medium text-slate-400 hover:text-white transition-colors">
              Cancel
            </button>
            <button
              onClick={handleSubSearch}
              disabled={subSearching}
              className="px-5 py-2 text-sm font-bold bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded-lg hover:bg-cyan-500/30 transition-colors disabled:opacity-50 flex items-center gap-2"
            >
              {subSearching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              Search Providers
            </button>
          </div>
        </ModalShell>
      )}

      {/* Folder Browser Modal */}
      <FolderBrowserModal
        open={folderBrowserOpen}
        onClose={() => setFolderBrowserOpen(false)}
        onSelect={(folderPath, message) => {
          customAlert(message);
          fetchMovieData();
        }}
        itemId={movie?.id}
        itemType="movies"
      />

      {/* Subtitle Manager Modal */}
      <SubtitleManagerModal
        open={subManagerOpen}
        onClose={() => setSubManagerOpen(false)}
        mediaType="movie"
        mediaId={movie?.id}
        title={movie?.title}
        onRefresh={fetchMovieData}
        onOpenSubSearch={() => {
          setSubSearchModal({ open: true, code: 'en', label: 'English' });
        }}
      />
    </div>
  );
}
