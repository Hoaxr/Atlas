import { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { CheckCircle2, Check, Tv, Film, X } from 'lucide-react';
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
    // If backdrop failed, try TMDB CDN backdrop first, then local or TMDB poster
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

  // Reset animation state when episode_id or item.id changes
  useEffect(() => {
    setAnimState('idle');
  }, [item.episode_id, item.id]);

  const handleTitleClick = (e) => {
    e.stopPropagation();
    if (isEpisode && item.show_id) {
      navigate(`/shows/${item.show_id}`);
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

    // Fire the watch request BEFORE the exit animation so the animation
    // reflects a request that is actually in flight. On failure skip the
    // celebration entirely and surface an error toast.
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
      className={`w-44 sm:w-56 md:w-64 shrink-0 snap-start bg-[#111927] border rounded-xl overflow-hidden transition-all duration-300 flex flex-col group relative ${isCompleted
        ? 'border-cyan-500/40 ring-1 ring-cyan-500/20 shadow-lg shadow-cyan-500/10'
        : 'border-[#1c2d46] shadow-lg shadow-black/20 hover:border-cyan-500/40'
        }`}
    >
      {/* CARD AMBIENT GLOW ON SUCCESS */}
      <AnimatePresence>
        {isCompleted && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.25 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5 }}
            className="absolute inset-0 bg-cyan-500/20 blur-xl pointer-events-none z-0"
          />
        )}
      </AnimatePresence>

      {/* THUMBNAIL CONTAINER */}
      <div
        role="button"
        tabIndex={0}
        aria-label={`View ${isEpisode ? item.show_title : item.title}`}
        onClick={handleTitleClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleTitleClick();
          }
        }}
        className="relative h-24 sm:h-28 md:h-32 bg-slate-900 overflow-hidden z-10 cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
      >
        {imgSrc && !imgError ? (
          <img
            src={imgSrc}
            alt=""
            loading="lazy"
            decoding="async"
            onError={handleImageError}
            className={`w-full h-full object-cover group-hover:scale-105 transition-all duration-500 ease-out ${isCompleted ? 'brightness-110' : ''
              }`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 bg-slate-950 p-2 text-center select-none">
            {isEpisode ? <Tv className="w-8 h-8 sm:w-10 sm:h-10 text-slate-600 mb-1" /> : <Film className="w-8 h-8 sm:w-10 sm:h-10 text-slate-600 mb-1" />}
            <span className="text-[11px] text-slate-400 font-medium line-clamp-1 px-2">
              {isEpisode ? item.show_title : item.title}
            </span>
          </div>
        )}

        <motion.div
          animate={{ opacity: isCompleted ? 0.2 : 0.6 }}
          transition={{ duration: 0.5 }}
          className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/40 to-transparent"
        />

        {/* SEASON / EPISODE OR MOVIE BADGE */}
        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-cyan-600/80 text-white backdrop-blur-md shadow">
          {isEpisode ? `S${item.season_number} E${item.episode_number}` : 'Movie'}
        </span>

        {/* DISMISS / REMOVE BUTTON */}
        {onDismiss && !isCompleted && (
          <motion.button
            onClick={handleDismiss}
            whileHover={{ scale: 1.1 }}
            whileTap={{ scale: 0.9 }}
            className="absolute top-2 right-2 z-20 p-1 rounded-full bg-slate-900/80 hover:bg-rose-500 text-slate-300 hover:text-white border border-white/10 backdrop-blur-md transition-all duration-200 shadow-md opacity-80 sm:opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
            title="Remove from Continue Watching"
            aria-label="Remove from Continue Watching"
          >
            <X className="w-3 h-3 stroke-[2.5]" />
          </motion.button>
        )}

        {/* BOTTOM-LEFT POSTER PILLS (episodes/progress + runtime) */}
        <div className="absolute bottom-2 left-2 z-20 flex items-center gap-1 flex-wrap max-w-[calc(100%-3rem)]">
          {!isCompleted && (
            <span className="px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-semibold text-white bg-cyan-600/85 backdrop-blur-md shadow whitespace-nowrap">
              {isEpisode
                ? `${item.episodes_left || 1} left${item.total_time_left ? ` · ${formatRuntime(item.total_time_left)}` : ''}`
                : item.watch_progress !== null && item.watch_progress !== undefined ? `${item.watch_progress}%` : 'In Progress'}
            </span>
          )}
          {item.runtime && (
            <span className="px-1.5 py-0.5 rounded-full text-[9px] sm:text-[10px] font-semibold bg-black/70 text-white backdrop-blur-sm whitespace-nowrap">
              {formatRuntime(item.runtime)}
            </span>
          )}
        </div>

        {/* POSTER PROGRESS BAR — thin bar at very bottom of poster image */}
        <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/20 z-20">
          <motion.div
            className="h-full bg-cyan-400"
            initial={false}
            animate={{ width: isCompleted ? '100%' : `${item.watch_progress || 0}%` }}
            transition={{ duration: 0.5, ease: 'easeOut' }}
          />
        </div>

        {/* ── SATISFYING CHECKMARK BUTTON & CELEBRATION EFFECTS ── */}
        <div className="absolute bottom-2 right-2 z-20 flex items-center justify-center">

          {/* RIPPLE EFFECT */}
          <AnimatePresence>
            {isCompleted && (
              <motion.div
                initial={{ scale: 0.8, opacity: 0.9 }}
                animate={{ scale: 2.4, opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.45, ease: 'easeOut' }}
                className="absolute inset-0 rounded-xl bg-emerald-400/60 pointer-events-none"
              />
            )}
          </AnimatePresence>

          {/* CELEBRATION PARTICLES */}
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

          {/* BUTTON INTERACTION */}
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
            className={`p-1.5 rounded-lg backdrop-blur-md transition-colors duration-300 shadow-lg cursor-pointer flex items-center gap-1.5 ${isCompleted
              ? 'bg-emerald-500 text-white border-emerald-400'
              : 'bg-slate-900/80 text-slate-300 hover:bg-emerald-500 hover:text-white border border-white/10 hover:border-emerald-400'
              }`}
            title="Mark Watched"
          >
            {isCompleted ? (
              <motion.div
                initial={{ scale: 0, rotate: -45 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 500, damping: 20 }}
              >
                <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" />
              </motion.div>
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            )}
          </motion.button>
        </div>
      </div>

      {/* CARD CONTENT */}
      <div className="p-3 flex-1 flex flex-col justify-between gap-2.5 z-10">
        <div className="min-w-0">
          <h3
            onClick={handleTitleClick}
            className="font-semibold text-slate-100 text-xs sm:text-sm truncate group-hover:text-cyan-400 transition-colors cursor-pointer"
          >
            {isEpisode ? item.show_title : item.title}
          </h3>
          <p className="text-[11px] text-slate-400 truncate mt-0.5">
            {isEpisode
              ? item.episode_title || `Episode ${item.episode_number}`
              : item.runtime
                ? `${item.runtime} mins`
                : 'Movie'}
          </p>
        </div>

        {/* PROGRESS */}
        {(() => {
          const watchedCount = isEpisode && item.total_episodes > 0
            ? (item.watched_episodes ?? Math.max(0, item.total_episodes - (item.episodes_left || 0)))
            : 0;
          const progressPct = isCompleted
            ? 100
            : isEpisode && item.total_episodes > 0
              ? Math.round((watchedCount / item.total_episodes) * 100)
              : (item.watch_progress || 0);

          return (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[10px] font-medium">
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
                    <span className="text-slate-400 truncate">
                      {watchedCount} / {item.total_episodes} episodes
                    </span>
                  ) : (
                    <span className="text-slate-400">Progress</span>
                  )}
                </AnimatePresence>
                <span className={`font-mono shrink-0 ${isCompleted ? 'text-emerald-400' : 'text-slate-400'}`}>
                  {progressPct}%
                </span>
              </div>
              <div className="w-full h-1.5 bg-[#0b111a] rounded-full overflow-hidden">
                <motion.div
                  className={`h-full rounded-full ${isCompleted ? 'bg-emerald-400' : 'bg-cyan-400'}`}
                  initial={false}
                  animate={{ width: `${progressPct}%` }}
                  transition={{ duration: 0.5, ease: 'easeOut' }}
                />
              </div>
            </div>
          );
        })()}
      </div>
    </motion.div>
  );
}
