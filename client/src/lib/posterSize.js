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

export function getPosterCardScale(posterSize = POSTER_SIZE_DEFAULT) {
  const clamped = clampPosterSize(posterSize);
  const t = Math.min(1, Math.max(0, (clamped - POSTER_SIZE_MIN) / (POSTER_SIZE_MAX - POSTER_SIZE_MIN)));
  return {
    badgeSize: Math.round((22 + t * 14) / 2) * 2,        // 22px at 90 -> 36px at 240 (always even)
    badgeIconSize: Math.round((12 + t * 8) / 2) * 2,     // 12px at 90 -> 20px at 240 (always even)
    badgeGap: Math.round(4 + t * 4),                     // 4px at 90 -> 8px at 240
    cornerOffset: Math.round(4 + t * 6),                 // 4px at 90 -> 10px at 240
    dockBtnSize: Math.round(24 + t * 20),                // 24px at 90 -> 44px at 240
    dockIconSize: Math.round(12 + t * 8),                // 12px at 90 -> 20px at 240
    dockGap: Math.round(4 + t * 4),                      // 4px at 90 -> 8px at 240
    dockPadding: Math.round(3 + t * 3),                  // 3px at 90 -> 6px at 240
    seasonHeight: Math.round(20 + t * 8),                // 20px at 90 -> 28px at 240
    seasonIconSize: Math.round(11 + t * 5),              // 11px at 90 -> 16px at 240
    seasonFontSize: Math.round(10 + t * 3),              // 10px at 90 -> 13px at 240
    seasonPaddingX: Math.round(5 + t * 4),               // 5px at 90 -> 9px at 240
    backdropIconSize: Math.round(32 + t * 16),           // 32px at 90 -> 48px at 240
    isCompact: clamped <= 140,
  };
}
