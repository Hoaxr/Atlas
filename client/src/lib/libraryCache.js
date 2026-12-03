import { sortItems } from './sortItems';
import { posterUrl } from './posterUrl';

// Module-level cache — survives component unmount/remount across the SPA
// Shared between Layout (prefetch) and Dashboard (display)
let cachedMovies = null;
let cachedShows = null;
const cachedDiscover = { movies: null, shows: null };
let cachedTracker = null;
let cachedMusic = null;
let cachedBooks = null;
let cachedCalendar = null;
const warmedPosterUrls = new Set();

export { cachedMovies, cachedShows, cachedDiscover, cachedTracker, cachedMusic, cachedBooks, cachedCalendar };

export const setCachedMovies = (data) => { cachedMovies = data; };
export const setCachedShows = (data) => { cachedShows = data; };
export const setCachedDiscover = (mode, data) => { cachedDiscover[mode] = data; };
export const setCachedTracker = (data) => { cachedTracker = data; };
export const setCachedMusic = (data) => { cachedMusic = data; };
export const setCachedBooks = (data) => { cachedBooks = data; };
export const setCachedCalendar = (data) => { cachedCalendar = data; };

export const warmTopPosters = (mode, data, limit = 24) => {
  if (!Array.isArray(data) || data.length === 0 || typeof window === 'undefined') return;
  try {
    const currentSort = localStorage.getItem(`atlas_${mode}_Sort`) || 'added_desc';
    const sorted = sortItems([...data], currentSort);
    for (const item of sorted.slice(0, limit)) {
      if (!item.poster_path || !item.tmdb_id) continue;
      const src = posterUrl(mode, item.tmdb_id, item.poster_path);
      if (src && !warmedPosterUrls.has(src)) {
        warmedPosterUrls.add(src);
        const img = new window.Image();
        img.src = src;
      }
    }
  } catch {
    // Non-critical background warmup
  }
};
