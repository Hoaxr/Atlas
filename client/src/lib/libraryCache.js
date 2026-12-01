import { sortItems } from './sortItems';
import { posterUrl } from './posterUrl';

// Module-level cache — survives component unmount/remount across the SPA
// Shared between Layout (prefetch) and Dashboard (display)
let cachedMovies = null;
let cachedShows = null;
const cachedDiscover = { movies: null, shows: null };
const warmedPosterUrls = new Set();

export { cachedMovies, cachedShows, cachedDiscover };

export const setCachedMovies = (data) => { cachedMovies = data; };
export const setCachedShows = (data) => { cachedShows = data; };
export const setCachedDiscover = (mode, data) => { cachedDiscover[mode] = data; };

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
