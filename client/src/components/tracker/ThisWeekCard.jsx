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
    } else if (isEpisode && item.tmdb_id) {
      // Simkl-only shows aren't in the local library — take the user to Discover
      navigate(`/discover?mode=shows&q=${encodeURIComponent(item.show_title || '')}`);
    } else if (!isEpisode && item.id) {
      navigate(`/movies/${item.id}`);
    } else if (item.tmdb_id) {
      navigate(`/${isEpisode ? 'shows' : 'movies'}/${item.tmdb_id}`);
    }
  };

  const title = isEpisode ? item.show_title : item.title;
  const dayLabel = item.isToday ? 'TODAY' : item.isTomorrow ? 'TOMORROW' : (item.dayName || '').toUpperCase();
  const rightBadgeLabel = item.certification || (isEpisode ? 'TV' : 'MOVIE');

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
      className="w-[290px] sm:w-[340px] md:w-[380px] shrink-0 snap-start bg-[#111927] border border-[#1c2d46] rounded-2xl overflow-hidden transition-all duration-300 flex flex-col group cursor-pointer hover:border-cyan-400/50 shadow-xl shadow-black/40 focus:outline-none focus:ring-2 focus:ring-cyan-400/60 select-none"
    >
      {/* 16:9 Artwork */}
      <div className="relative aspect-video bg-slate-950 overflow-hidden">
        {imgSrc && !imgError ? (
          <img
            src={imgSrc}
            alt={title}
            loading="lazy"
            decoding="async"
            onError={handleImageError}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 ease-out"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 bg-slate-950 p-2 text-center">
            {isEpisode ? <Tv className="w-10 h-10 text-slate-600 mb-1" /> : <Film className="w-10 h-10 text-slate-600 mb-1" />}
          </div>
        )}

        {/* Smooth dark gradient for title legibility */}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/40 to-slate-950/15 pointer-events-none" />

        {/* Top-left & Top-right badges */}
        <div className="absolute top-3 left-3 right-3 z-10 flex items-center justify-between gap-2">
          <div className={`px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold uppercase tracking-wider backdrop-blur-md border shadow-md flex items-center gap-1.5 ${
            item.isToday
              ? 'bg-emerald-500/30 text-emerald-200 border-emerald-400/50'
              : item.isTomorrow
              ? 'bg-cyan-500/30 text-cyan-200 border-cyan-400/50'
              : 'bg-slate-900/75 text-slate-100 border-white/20'
          }`}>
            <Calendar className="w-3 h-3 shrink-0" />
            <span>NEW • {dayLabel}</span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-slate-900/60 text-slate-200 border border-white/10 backdrop-blur-md">
              NEXT UP
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-900/75 text-slate-100 border border-white/20 backdrop-blur-md">
              {rightBadgeLabel}
            </span>
          </div>
        </div>

        {/* Lower third uppercase title */}
        <div className="absolute inset-x-3.5 bottom-3 z-10">
          <h3 className="text-base sm:text-lg font-black uppercase tracking-tight text-white truncate drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] group-hover:text-cyan-300 transition-colors">
            {title}
          </h3>
        </div>
      </div>

      {/* Bottom metadata section */}
      <div className="px-3.5 py-2.5 bg-[#111927] border-t border-white/10 flex items-center justify-between gap-2">
        <p className="text-xs sm:text-[13px] truncate text-slate-300">
          {isEpisode ? (
            <>
              <span className="font-bold text-white">
                S{String(item.season_number).padStart(2, '0')} • E{String(item.episode_number).padStart(2, '0')}
              </span>
              {item.episode_title ? ` — ${item.episode_title}` : ''}
            </>
          ) : (
            <span className="font-medium text-slate-200">{formatDate(item.release_date)}</span>
          )}
        </p>

        {item.runtime && (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold text-slate-200 bg-slate-900/80 border border-white/15 shrink-0">
            {formatRuntime(item.runtime)}
          </span>
        )}
      </div>
    </div>
  );
}
