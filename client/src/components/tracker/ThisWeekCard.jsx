
import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Tv, Film, Calendar } from 'lucide-react';
import { tmdbImgUrl, posterUrl, backdropUrl } from '../../lib/posterUrl';
import { formatRuntime } from '../../lib/format';

const formatDate = (dateStr) => {
  if (!dateStr) return '';
  const cleanDate = typeof dateStr === 'string' ? dateStr.split('T')[0] : '';
  const parts = cleanDate.split('-').map(Number);
  if (parts.length === 3 && !parts.some(isNaN)) {
    const [y, m, d] = parts;
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime())
    ? dateStr
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

export function ThisWeekCard({ item, type }) {
  const navigate = useNavigate();
  const isEpisode = type === 'episode';
  const mediaType = isEpisode ? 'shows' : 'movies';
  const tmdbId = item.tmdb_id;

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

  const handleClick = () => {
    if (isEpisode && item.show_id) {
      navigate(`/shows/${item.show_id}`);
    } else if (!isEpisode && item.id) {
      navigate(`/movies/${item.id}`);
    } else if (item.tmdb_id) {
      navigate(`/${isEpisode ? 'shows' : 'movies'}/${item.tmdb_id}`);
    }
  };

  const title = isEpisode ? item.show_title : item.title;
  const subtitle = isEpisode
    ? `S${String(item.season_number).padStart(2, '0')} E${String(item.episode_number).padStart(2, '0')}${item.episode_title ? ` — ${item.episode_title}` : ''}`
    : formatDate(item.release_date);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`View ${title}`}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleClick();
        }
      }}
      className="w-44 sm:w-56 md:w-64 shrink-0 snap-start bg-[#111927] border border-[#1c2d46] rounded-xl overflow-hidden transition-all duration-300 flex flex-col group cursor-pointer hover:border-cyan-500/40 shadow-lg shadow-black/20 focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
    >
      {/* Poster */}
      <div className="relative h-24 sm:h-28 md:h-32 bg-slate-900 overflow-hidden rounded-t-xl">
        {imgSrc && !imgError ? (
          <img
            src={imgSrc}
            alt={title}
            loading="lazy"
            decoding="async"
            onError={handleImageError}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-out"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 bg-slate-950 p-2 text-center select-none">
            {isEpisode ? <Tv className="w-8 h-8 sm:w-10 sm:h-10 text-slate-600 mb-1" /> : <Film className="w-8 h-8 sm:w-10 sm:h-10 text-slate-600 mb-1" />}
            <span className="text-[11px] text-slate-400 font-medium line-clamp-1 px-2">
              {title}
            </span>
          </div>
        )}

        {/* Gradient overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-950/55 to-slate-950/25" />

        {/* Center title overlay */}
        {imgSrc && !imgError && (
          <div className="absolute inset-0 z-10 flex items-center justify-center px-3 pointer-events-none">
            <h3 className="text-center font-bold text-white text-xs sm:text-sm md:text-base line-clamp-2 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] group-hover:text-cyan-300 transition-colors">
              {title}
            </h3>
          </div>
        )}

        {/* Day badge — top-left */}
        <div className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold backdrop-blur-md border shadow-lg flex items-center gap-1 ${
          item.isToday
            ? 'bg-emerald-500/30 text-emerald-200 border-emerald-400/50'
            : item.isTomorrow
            ? 'bg-cyan-500/30 text-cyan-200 border-cyan-400/50'
            : 'bg-slate-900/80 text-slate-200 border-slate-600/50'
        }`}>
          <Calendar className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
          {item.isToday ? 'Today' : item.isTomorrow ? 'Tomorrow' : item.dayName}
        </div>

        {/* Runtime pill — bottom-left of poster */}
        {item.runtime && (
          <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md text-[9px] sm:text-[10px] font-semibold bg-black/70 text-white backdrop-blur-sm z-10">
            {formatRuntime(item.runtime)}
          </span>
        )}

        {/* Type badge — top-right */}
        <span className="absolute top-2 right-2 text-[9px] sm:text-[10px] uppercase font-extrabold tracking-wide px-2 py-0.5 rounded-full backdrop-blur-md shadow-lg bg-slate-900/80 text-white border border-slate-700/60">
          {isEpisode ? 'TV' : 'Movie'}
        </span>
      </div>

      {/* Card body */}
      <div className="px-2.5 py-2 flex items-center justify-center">
        <p className="text-[11px] text-slate-300 font-medium truncate text-center">
          {subtitle}
        </p>
      </div>
    </div>
  );
}
