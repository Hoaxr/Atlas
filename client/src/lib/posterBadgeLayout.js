import { useState, useEffect, useCallback } from 'react';

export const POSTER_BADGE_STORAGE_KEY = 'atlas_poster_badge_layout';
const LAYOUT_CHANGE_EVENT = 'atlas:poster-badge-layout-changed';

export const POSTER_BADGE_META = {
  monitored: {
    id: 'monitored',
    label: 'Monitored',
    description: 'Bookmark status (monitored / unmonitored)',
  },
  status: {
    id: 'status',
    label: 'Library Status',
    description: 'Available, missing, or downloading',
  },
  watched: {
    id: 'watched',
    label: 'Watched',
    description: 'Watched / not watched eye icon',
  },
  rating: {
    id: 'rating',
    label: 'Rating',
    description: 'TMDB star rating pill',
  },
  release: {
    id: 'release',
    label: 'Release / Availability',
    description: 'Upcoming download date or Available pill',
  },
};

export const CORNER_PRESETS = {
  'top-left': { x: 12, y: 8 },
  'top-right': { x: 88, y: 8 },
  'bottom-left': { x: 12, y: 92 },
  'bottom-right': { x: 84, y: 92 },
};

export const DEFAULT_POSTER_BADGE_LAYOUT = {
  monitored: { x: 12, y: 8, enabled: true },
  status: { x: 88, y: 8, enabled: true },
  watched: { x: 12, y: 92, enabled: true },
  rating: { x: 84, y: 92, enabled: true },
  release: { x: 26, y: 79, enabled: true },
};

const VALID_BADGES = Object.keys(POSTER_BADGE_META);

export function clampCoord(val, min = 8, max = 92) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 50;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function normalizePosterBadgeLayout(raw) {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_POSTER_BADGE_LAYOUT);
  }

  // Migrate legacy corner-keyed format: { 'top-left': 'monitored', ... }
  if (raw['top-left'] || raw['top-right'] || raw['bottom-left'] || raw['bottom-right']) {
    const migrated = structuredClone(DEFAULT_POSTER_BADGE_LAYOUT);
    for (const [corner, preset] of Object.entries(CORNER_PRESETS)) {
      const badgeId = raw[corner];
      if (badgeId && POSTER_BADGE_META[badgeId]) {
        migrated[badgeId] = { ...preset };
      }
    }
    return migrated;
  }

  const result = {};
  for (const badgeId of VALID_BADGES) {
    const entry = raw[badgeId];
    if (entry && typeof entry === 'object' && entry.x !== undefined && entry.y !== undefined) {
      const minX = badgeId === 'release' ? 22 : badgeId === 'rating' ? 14 : 8;
      const maxX = badgeId === 'release' ? 78 : badgeId === 'rating' ? 86 : 92;
      result[badgeId] = {
        x: clampCoord(entry.x, minX, maxX),
        y: clampCoord(entry.y, 6, 94),
        enabled: entry.enabled !== false,
      };
    } else {
      result[badgeId] = { ...DEFAULT_POSTER_BADGE_LAYOUT[badgeId] };
    }
  }
  return result;
}

export function getPosterBadgeLayout() {
  try {
    const stored = localStorage.getItem(POSTER_BADGE_STORAGE_KEY);
    if (!stored) return structuredClone(DEFAULT_POSTER_BADGE_LAYOUT);
    return normalizePosterBadgeLayout(JSON.parse(stored));
  } catch {
    return structuredClone(DEFAULT_POSTER_BADGE_LAYOUT);
  }
}

export function savePosterBadgeLayout(layout) {
  const normalized = normalizePosterBadgeLayout(layout);
  try {
    localStorage.setItem(POSTER_BADGE_STORAGE_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent(LAYOUT_CHANGE_EVENT, { detail: normalized }));
  } catch {
    // ignore storage errors
  }
  return normalized;
}

export function usePosterBadgeLayout() {
  const [layout, setLayout] = useState(() => getPosterBadgeLayout());

  useEffect(() => {
    const handleSync = () => setLayout(getPosterBadgeLayout());
    window.addEventListener('storage', handleSync);
    window.addEventListener(LAYOUT_CHANGE_EVENT, handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener(LAYOUT_CHANGE_EVENT, handleSync);
    };
  }, []);

  const updateLayout = useCallback((nextLayoutOrUpdater) => {
    setLayout((prev) => {
      const next = typeof nextLayoutOrUpdater === 'function' ? nextLayoutOrUpdater(prev) : nextLayoutOrUpdater;
      return savePosterBadgeLayout(next);
    });
  }, []);

  return [layout, updateLayout];
}

export function isBadgeEnabled(layout, badgeId) {
  return layout?.[badgeId]?.enabled !== false;
}

export function getBadgePositionStyle(layout, badgeId) {
  const pos = layout?.[badgeId] || DEFAULT_POSTER_BADGE_LAYOUT[badgeId] || { x: 50, y: 50 };
  return {
    left: `${pos.x}%`,
    top: `${pos.y}%`,
    transform: 'translate(-50%, -50%)',
  };
}
