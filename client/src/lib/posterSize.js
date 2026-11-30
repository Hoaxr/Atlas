import { useState, useEffect, useCallback } from 'react';

export const GLOBAL_POSTER_SIZE_KEY = 'atlas_global_poster_size';
const SIZE_CHANGE_EVENT = 'atlas:poster-size-changed';

export const POSTER_SIZE_MIN = 90;
export const POSTER_SIZE_MAX = 240;
export const POSTER_SIZE_DEFAULT = 180;

export function clampPosterSize(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return POSTER_SIZE_DEFAULT;
  return Math.min(POSTER_SIZE_MAX, Math.max(POSTER_SIZE_MIN, Math.round(num)));
}

export function getGlobalPosterSize() {
  try {
    const raw =
      localStorage.getItem(GLOBAL_POSTER_SIZE_KEY) ||
      localStorage.getItem('dashboardPosterSize') ||
      localStorage.getItem('discoverPosterSize') ||
      localStorage.getItem('atlas_music_poster_size');
    return raw ? clampPosterSize(raw) : POSTER_SIZE_DEFAULT;
  } catch {
    return POSTER_SIZE_DEFAULT;
  }
}

export function saveGlobalPosterSize(val) {
  const clamped = clampPosterSize(val);
  try {
    const str = String(clamped);
    localStorage.setItem(GLOBAL_POSTER_SIZE_KEY, str);
    localStorage.setItem('dashboardPosterSize', str);
    localStorage.setItem('discoverPosterSize', str);
    localStorage.setItem('atlas_music_poster_size', str);
    window.dispatchEvent(new CustomEvent(SIZE_CHANGE_EVENT, { detail: clamped }));
  } catch {
    // ignore storage errors
  }
  return clamped;
}

export function useGlobalPosterSize() {
  const [posterSize, setPosterSizeState] = useState(() => getGlobalPosterSize());

  useEffect(() => {
    const handleSync = () => setPosterSizeState(getGlobalPosterSize());
    window.addEventListener('storage', handleSync);
    window.addEventListener(SIZE_CHANGE_EVENT, handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener(SIZE_CHANGE_EVENT, handleSync);
    };
  }, []);

  const setPosterSize = useCallback((valOrUpdater) => {
    setPosterSizeState((prev) => {
      const next = typeof valOrUpdater === 'function' ? valOrUpdater(prev) : valOrUpdater;
      return saveGlobalPosterSize(next);
    });
  }, []);

  return [posterSize, setPosterSize];
}
