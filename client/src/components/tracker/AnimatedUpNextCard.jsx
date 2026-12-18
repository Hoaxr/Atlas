import { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { Check, Tv, Film, X } from 'lucide-react';
import { tmdbImgUrl, posterUrl, backdropUrl } from '../../lib/posterUrl';
import { formatRuntime } from '../../lib/format';

// 8-12 burst particles for celebration
const PARTICLE_ANGLES = Array.from({ length: 10 }, (_, i) => (i * 36 * Math.PI) / 180);

export function AnimatedUpNextCard({ item, type, onMarkWatched, onDismiss }) {
  const navigate = useNavigate();
  const [animState, setAnimState] = useState('idle'); // 'idle' | 'animating' | 'exiting'
  const exitTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, []);

  const isEpisode = type === 'episode';
  const itemKey = isEpisode ? `ep-${item.episode_id}` : `movie-${item.id}`;
  const tmdbId = item.tmdb_id;
  const mediaType = isEpisode ? 'shows' : 'movies';

  // Primary image source (backdrop preferred, fallback to poster)
  const initialImageSrc = useMemo(() => {
    if (item.backdrop_path) {
      return backdropUrl(mediaType, tmdbId, item.backdrop_path, 'w780');
    }
    if (item.poster_path) {
      return posterUrl(mediaType, tmdbId, item.poster_path);
    }
    return null;
  }, [mediaType, tmdbId, item.backdrop_path, item.poster_path]);

  const [imgSrc, setImgSrc] = useState(initialImageSrc);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgSrc(initialImageSrc);
    setImgError(false);
  }, [initialImageSrc]);

  const handleImageError = () => {
    const tmdbBackdrop = item.backdrop_path ? tmdbImgUrl(item.backdrop_path, 'w780') : null;
    const localPoster = tmdbId ? posterUrl(mediaType, tmdbId, item.poster_path) : null;
    const tmdbPoster = item.poster_path ? tmdbImgUrl(item.poster_path, 'w500') : null;

    if (tmdbBackdrop && imgSrc !== tmdbBackdrop) {
      setImgSrc(tmdbBackdrop);
    } else if (localPoster && imgSrc !== localPoster) {
      setImgSrc(localPoster);
    } else if (tmdbPoster && imgSrc !== tmdbPoster) {
      setImgSrc(tmdbPoster);
    } else {
      setImgError(true);
    }
  };

  useEffect(() => {
    setAnimState('idle');
  }, [item.episode_id, item.id]);

  const handleCardClick = (e) => {
    e.stopPropagation();
    if (isEpisode && item.show_id) {
      navigate(`/shows/${item.show_id}`);
    } else if (isEpisode && tmdbId) {
      // Simkl-only shows aren't in the local library — take the user to Discover
      navigate(`/discover?mode=shows&q=${encodeURIComponent(item.show_title || '')}`);
    } else if (!isEpisode && item.id) {
      navigate(`/movies/${item.id}`);
    } else if (tmdbId) {
      navigate(`/${isEpisode ? 'shows' : 'movies'}/${tmdbId}`);
    }
  };

  const handleDismiss = (e) => {
    e.stopPropagation();
    if (animState !== 'idle') return;
    setAnimState('exiting');
    if (onDismiss) {
      onDismiss(itemKey, item, type);
    }
  };

  const handleTriggerWatched = (e) => {
    e.stopPropagation();
    if (animState !== 'idle') return;

    let requestPromise;
    try {
      requestPromise = Promise.resolve(onMarkWatched(
        itemKey,
        tmdbId,
        type,
        isEpisode ? item.season_number : undefined,
        isEpisode ? item.episode_number : undefined
      ));
    } catch (err) {
      console.error('Failed to mark as watched', err);
      toast.error('Failed to mark as watched');
      return;
    }

    setAnimState('animating');

    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitTimerRef.current = setTimeout(() => setAnimState('exiting'), 600);

    requestPromise.catch(err => {
      if (exitTimerRef.current) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      console.error('Failed to mark as watched', err);
      toast.error('Failed to mark as watched');
      setAnimState('idle');
    });
  };

  const isCompleted = animState === 'animating' || animState === 'exiting';
  const title = isEpisode ? item.show_title : item.title;

  const watchedCount = isEpisode && item.total_episodes > 0
    ? (item.watched_episodes ?? Math.max(0, item.total_episodes - (item.episodes_left || 0)))
    : 0;
  const progressPct = isCompleted
    ? 100
    : isEpisode && item.total_episodes > 0
      ? Math.round((watchedCount / item.total_episodes) * 100)
      : (item.watch_progress || 0);

  const subtitle = isEpisode
    ? `S${item.season_number} • E${item.episode_number}${item.episode_title ? ` — ${item.episode_title}` : ''}`
    : (item.year ? `${item.year}` : 'Movie');

  const metaParts = [];
  if (item.runtime) metaParts.push(formatRuntime(item.runtime));
  if (isEpisode) {
    const leftCount = item.episodes_left || 1;
    metaParts.push(`${leftCount} ${leftCount === 1 ? 'episode' : 'episodes'} left`);
    if (item.total_time_left) metaParts.push(`${formatRuntime(item.total_time_left)} remaining`);
  } else if (item.watch_progress > 0) {
    metaParts.push(`${Math.round(item.watch_progress)}% watched`);
  }
  const metaLine = metaParts.join(' • ');

  const statusPillLabel = item.watch_progress > 0 ? 'RESUME' : 'NEXT UP';
  const rightBadgeLabel = item.certification || (isEpisode ? 'TV' : 'MOVIE');

  return (
    <motion.div
      initial={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }}
      animate={
        animState === 'exiting'
          ? { opacity: 0, scale: 0.9, y: -16, filter: 'blur(4px)' }
          : animState === 'animating'
            ? { opacity: 1, scale: 1.01, y: 0, filter: 'blur(0px)' }
            : { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }
      }
      transition={{ duration: 0.35, ease: [0.4, 0, 0.2, 1] }}
      role="button"
      tabIndex={0}
      aria-label={`View ${title}`}
      onClick={handleCardClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleCardClick(e);
        }
      }}
      className={`relative w-[290px] sm:w-[340px] md:w-[380px] aspect-video shrink-0 snap-start rounded-2xl overflow-hidden border transition-all duration-300 group cursor-pointer select-none focus:outline-none focus:ring-2 focus:ring-cyan-400/60 bg-[#0b111a] ${
        isCompleted
          ? 'border-emerald-400/50 ring-1 ring-emerald-400/30 shadow-xl shadow-emerald-500/10'
          : 'border-[#1c2d46] hover:border-cyan-400/50 shadow-xl shadow-black/40'
      }`}
    >
      {/* BACKGROUND ARTWORK */}
      {imgSrc && !imgError ? (
        <img
          src={imgSrc}
          alt={title}
          loading="lazy"
          decoding="async"
          onError={handleImageError}
          className={`absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 ease-out ${
            isCompleted ? 'brightness-110' : ''
          }`}
        />
      ) : (
        <div className="absolute inset-0 w-full h-full flex flex-col items-center justify-center text-slate-500 bg-slate-950">
          {isEpisode ? <Tv className="w-10 h-10 text-slate-600 mb-1" /> : <Film className="w-10 h-10 text-slate-600 mb-1" />}
        </div>
      )}

      {/* CINEMATIC VIGNETTE */}
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/65 to-slate-950/20 pointer-events-none" />
      <div className="absolute inset-0 bg-gradient-to-r from-slate-950/60 via-transparent to-transparent pointer-events-none" />

      {/* TOP BAR BADGES */}
      <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wide bg-[#00B4D8] text-slate-950 shadow-md shrink-0">
            {isEpisode ? `S${item.season_number} • E${item.episode_number}` : 'Movie'}
          </span>
          {!isCompleted && (
            <span className="px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold uppercase tracking-wider bg-slate-900/75 text-slate-100 border border-white/15 backdrop-blur-md shadow-md flex items-center gap-1.5 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#00B4D8] shadow-[0_0_6px_#00B4D8]" />
              {statusPillLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-slate-900/75 text-slate-200 border border-white/15 backdrop-blur-md">
            {rightBadgeLabel}
          </span>
          {onDismiss && !isCompleted && (
            <motion.button
              onClick={handleDismiss}
              whileHover={{ scale: 1.1 }}
              whileTap={{ scale: 0.9 }}
              className="p-1 rounded-full bg-slate-900/80 hover:bg-rose-500 text-slate-300 hover:text-white border border-white/15 backdrop-blur-md transition-all duration-200 shadow-md opacity-90 hover:opacity-100 focus:opacity-100 cursor-pointer"
              title="Remove from Continue Watching"
              aria-label="Remove from Continue Watching"
            >
              <X className="w-3 h-3 stroke-[2.5]" />
            </motion.button>
          )}
        </div>
      </div>

      {/* BOTTOM OVERLAY: TYPOGRAPHY, ACTION BUTTON & PROGRESS BAR */}
      <div className="absolute inset-x-0 bottom-0 z-20 p-3 sm:p-4 flex flex-col gap-2">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <h3 className="text-base sm:text-lg font-black uppercase tracking-tight text-white truncate drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] group-hover:text-cyan-300 transition-colors">
              {title}
            </h3>
            <p className="text-xs sm:text-[13px] font-medium text-slate-100 truncate drop-shadow-sm">
              {subtitle}
            </p>
            {metaLine && (
              <p className="text-[10px] sm:text-[11px] text-slate-300/90 truncate">
                {metaLine}
              </p>
            )}
          </div>

          {/* CHECKMARK ACTION BUTTON */}
          <div className="relative shrink-0 flex items-center justify-center">
            <AnimatePresence>
              {isCompleted && (
                <motion.div
                  initial={{ scale: 0.8, opacity: 0.9 }}
                  animate={{ scale: 2.4, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.45, ease: 'easeOut' }}
                  className="absolute inset-0 rounded-full bg-emerald-400/60 pointer-events-none"
                />
              )}
            </AnimatePresence>

            {isCompleted &&
              PARTICLE_ANGLES.map((angle, i) => {
                const distance = 28 + (i % 3) * 6;
                const dx = Math.cos(angle) * distance;
                const dy = Math.sin(angle) * distance;
                return (
                  <motion.span
                    key={i}
                    initial={{ x: 0, y: 0, scale: 1, opacity: 1 }}
                    animate={{ x: dx, y: dy, scale: 0.2, opacity: 0 }}
                    transition={{ duration: 0.6, ease: [0, 0, 0.2, 1] }}
                    className="absolute w-1.5 h-1.5 rounded-full bg-cyan-300 shadow-sm pointer-events-none"
                  />
                );
              })}

            <motion.button
              onClick={handleTriggerWatched}
              disabled={isCompleted}
              whileHover={!isCompleted ? { scale: 1.08 } : {}}
              whileTap={!isCompleted ? { scale: 0.92 } : {}}
              animate={
                isCompleted
                  ? { scale: [0.92, 1.15, 1], backgroundColor: '#10b981', color: '#ffffff' }
                  : {}
              }
              transition={{ type: 'spring', stiffness: 400, damping: 17 }}
              className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full backdrop-blur-md transition-colors duration-300 shadow-lg cursor-pointer flex items-center justify-center border ${
                isCompleted
                  ? 'bg-emerald-500 text-white border-emerald-400'
                  : 'bg-slate-900/75 text-white hover:bg-emerald-500 border-white/30 hover:border-emerald-400'
              }`}
              title="Mark Watched"
              aria-label="Mark Watched"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
            </motion.button>
          </div>
        </div>

        {/* GLOWING CYAN PROGRESS BAR & SERIES STATUS */}
        <div className="space-y-1">
          <div className="w-full h-1.5 bg-white/15 rounded-full overflow-hidden">
            <motion.div
              className={`h-full rounded-full ${
                isCompleted
                  ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]'
                  : 'bg-[#00B4D8] shadow-[0_0_10px_rgba(0,180,216,0.85)]'
              }`}
              initial={false}
              animate={{ width: `${progressPct}%` }}
              transition={{ duration: 0.5, ease: 'easeOut' }}
            />
          </div>

          <div className="text-[10px] sm:text-[11px] font-medium text-slate-300 truncate">
            <AnimatePresence mode="wait">
              {isCompleted ? (
                <motion.span
                  key="watched"
                  initial={{ opacity: 0, y: 2 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -2 }}
                  transition={{ duration: 0.2 }}
                  className="text-emerald-400 font-semibold"
                >
                  Watched ✓
                </motion.span>
              ) : isEpisode && item.total_episodes > 0 ? (
                <span>
                  {watchedCount} of {item.total_episodes} episodes watched ({progressPct}%)
                </span>
              ) : (
                <span>{progressPct}% watched</span>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
