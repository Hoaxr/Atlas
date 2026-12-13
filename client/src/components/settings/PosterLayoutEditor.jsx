import { useState, useRef, useEffect } from 'react';
import { Bookmark, CheckCircle2, Eye, Star, RotateCcw, Grid3x3, LayoutGrid, Move, Calendar } from 'lucide-react';
import {
  POSTER_BADGE_META,
  CORNER_PRESETS,
  DEFAULT_POSTER_BADGE_LAYOUT,
  usePosterBadgeLayout,
  getBadgePositionStyle,
  isBadgeEnabled,
  clampCoord,
} from '../../lib/posterBadgeLayout';
import {
  useGlobalPosterSize,
  POSTER_SIZE_MIN,
  POSTER_SIZE_MAX,
  POSTER_SIZE_DEFAULT,
} from '../../lib/posterSize';

function renderBadgeVisual(badgeId, compact = false) {
  switch (badgeId) {
    case 'monitored':
      return (
        <div className={`${compact ? 'w-7 h-7' : 'w-8 h-8'} rounded-full bg-slate-900/85 backdrop-blur border border-emerald-500/30 shadow-lg flex items-center justify-center`}>
          <Bookmark className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-emerald-500 fill-emerald-500`} />
        </div>
      );
    case 'status':
      return (
        <div className={`${compact ? 'w-7 h-7' : 'w-8 h-8'} rounded-full bg-slate-900/85 backdrop-blur border border-emerald-500/30 shadow-lg flex items-center justify-center`}>
          <CheckCircle2 className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-emerald-400 fill-emerald-400/20`} />
        </div>
      );
    case 'watched':
      return (
        <div className={`${compact ? 'w-7 h-7' : 'w-8 h-8'} rounded-full bg-slate-900/85 backdrop-blur border border-emerald-500/30 text-emerald-400 shadow-lg flex items-center justify-center`}>
          <Eye className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'}`} />
        </div>
      );
    case 'rating':
      return (
        <div
          className={`${compact ? 'h-7 px-2' : 'h-8 px-2.5'} flex items-center justify-center gap-1 rounded-lg bg-slate-900/85 backdrop-blur border border-amber-500/30 text-amber-300 shadow-lg`}
        >
          <Star className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-amber-400 fill-amber-400 shrink-0`} />
          <span className="text-[11px] font-bold tabular-nums leading-none">8.4</span>
        </div>
      );
    case 'release':
      return (
        <div
          className={`${compact ? 'h-7 px-2' : 'h-8 px-2.5'} flex items-center justify-center gap-1 rounded-lg bg-slate-900/90 backdrop-blur border border-cyan-500/35 text-cyan-200 shadow-lg whitespace-nowrap`}
        >
          <Calendar className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-cyan-400 shrink-0`} />
          <span className="text-[11px] font-semibold tracking-tight leading-none">~Jan 30</span>
        </div>
      );
    default:
      return null;
  }
}

const SNAP_CORNERS = [
  { id: 'top-left', label: '↖', title: 'Top Left' },
  { id: 'top-right', label: '↗', title: 'Top Right' },
  { id: 'bottom-left', label: '↙', title: 'Bottom Left' },
  { id: 'bottom-right', label: '↘', title: 'Bottom Right' },
];

export default function PosterLayoutEditor() {
  const [layout, setLayout] = usePosterBadgeLayout();
  const [posterSize, setPosterSize] = useGlobalPosterSize();
  const [draggingBadge, setDraggingBadge] = useState(null);
  const [activeBadge, setActiveBadge] = useState(null);
  const posterRef = useRef(null);

  useEffect(() => {
    if (!activeBadge) return;

    const handleKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
        return;
      }
      if (e.key === 'Escape') {
        setActiveBadge(null);
        return;
      }

      const step = e.shiftKey ? 5 : 1;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;

      e.preventDefault();
      const minX = activeBadge === 'release' ? 22 : activeBadge === 'rating' ? 14 : 8;
      const maxX = activeBadge === 'release' ? 78 : activeBadge === 'rating' ? 86 : 92;

      setLayout((prev) => {
        const cur = prev[activeBadge] || DEFAULT_POSTER_BADGE_LAYOUT[activeBadge];
        if (!cur || cur.enabled === false) return prev;
        return {
          ...prev,
          [activeBadge]: {
            ...cur,
            x: clampCoord((cur.x ?? 50) + dx, minX, maxX),
            y: clampCoord((cur.y ?? 50) + dy, 6, 94),
          },
        };
      });
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeBadge, setLayout]);

  const sliderPercent = Math.min(
    100,
    Math.max(0, ((posterSize - POSTER_SIZE_MIN) / (POSTER_SIZE_MAX - POSTER_SIZE_MIN)) * 100)
  );

  const isDefault = Object.keys(POSTER_BADGE_META).every((badgeId) => {
    const cur = layout[badgeId];
    const def = DEFAULT_POSTER_BADGE_LAYOUT[badgeId];
    return cur && def && cur.x === def.x && cur.y === def.y && isBadgeEnabled(layout, badgeId) === def.enabled;
  });

  const updateBadgeFromPointer = (badgeId, clientX, clientY) => {
    const el = posterRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const rawX = ((clientX - rect.left) / rect.width) * 100;
    const rawY = ((clientY - rect.top) / rect.height) * 100;
    const minX = badgeId === 'release' ? 22 : badgeId === 'rating' ? 14 : 8;
    const maxX = badgeId === 'release' ? 78 : badgeId === 'rating' ? 86 : 92;

    setLayout((prev) => ({
      ...prev,
      [badgeId]: {
        ...(prev[badgeId] || DEFAULT_POSTER_BADGE_LAYOUT[badgeId]),
        x: clampCoord(rawX, minX, maxX),
        y: clampCoord(rawY, 6, 94),
      },
    }));
  };

  const handlePointerDown = (e, badgeId) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingBadge(badgeId);
    setActiveBadge(badgeId);
  };

  const handlePointerMove = (e, badgeId) => {
    if (draggingBadge !== badgeId) return;
    updateBadgeFromPointer(badgeId, e.clientX, e.clientY);
  };

  const handlePointerUp = (e, badgeId) => {
    if (draggingBadge === badgeId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
      setDraggingBadge(null);
    }
  };

  return (
    <div className="flex flex-col md:flex-row items-center md:items-start gap-6">
      {/* Live Freeform Poster Preview */}
      <div className="shrink-0 flex flex-col items-center gap-2">
        <div className="w-48 glass-panel rounded-xl overflow-hidden border border-white/10 shadow-xl flex flex-col select-none">
          <div
            ref={posterRef}
            className="relative w-full aspect-[2/3] bg-gradient-to-br from-slate-800 via-[#0e1b2e] to-slate-950 overflow-hidden touch-none"
          >
            {/* Subtle decorative poster artwork */}
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,rgba(6,182,212,0.18),transparent_55%),radial-gradient(circle_at_75%_75%,rgba(16,185,129,0.14),transparent_55%)] pointer-events-none" />

            {/* Alignment guide grid (brighter while dragging) */}
            <div
              className={`absolute inset-0 pointer-events-none transition-opacity duration-200 ${
                draggingBadge ? 'opacity-50' : 'opacity-15'
              }`}
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(56,189,248,0.25) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.25) 1px, transparent 1px)',
                backgroundSize: '33.333% 33.333%',
              }}
            />

            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-3 text-center">
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-400/70">Preview</span>
              <span className="text-xs font-semibold text-slate-400/80 mt-1">
                Drag icons anywhere
              </span>
            </div>

            {Object.values(POSTER_BADGE_META).filter(b => isBadgeEnabled(layout, b.id)).map((badge) => {
              const isDragging = draggingBadge === badge.id;
              const isActive = activeBadge === badge.id;
              return (
                <div
                  key={badge.id}
                  onPointerDown={(e) => handlePointerDown(e, badge.id)}
                  onPointerMove={(e) => handlePointerMove(e, badge.id)}
                  onPointerUp={(e) => handlePointerUp(e, badge.id)}
                  onPointerCancel={(e) => handlePointerUp(e, badge.id)}
                  style={getBadgePositionStyle(layout, badge.id)}
                  title={`${badge.label} (${layout[badge.id]?.x ?? 50}%, ${layout[badge.id]?.y ?? 50}%) — drag to move`}
                  className={`absolute z-20 cursor-grab active:cursor-grabbing touch-none transition-transform duration-100 ${
                    isDragging
                      ? 'scale-115 z-30 ring-2 ring-cyan-400 ring-offset-2 ring-offset-slate-900 rounded-full'
                      : isActive
                        ? 'ring-2 ring-cyan-400/60 rounded-full hover:scale-105'
                        : 'hover:scale-105'
                  }`}
                >
                  {renderBadgeVisual(badge.id)}
                </div>
              );
            })}
          </div>
          <div className="p-2.5 bg-[#0a1320]/90 border-t border-white/5">
            <div className="text-xs font-bold text-slate-100 truncate">Sample Movie</div>
            <div className="text-[11px] text-slate-400">2026</div>
          </div>
        </div>
      </div>

      {/* Controls & Coordinates */}
      <div className="flex-1 w-full space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {Object.values(POSTER_BADGE_META).map((badge) => {
            const pos = layout[badge.id] || DEFAULT_POSTER_BADGE_LAYOUT[badge.id];
            const enabled = isBadgeEnabled(layout, badge.id);
            const isActive = activeBadge === badge.id && enabled;

            return (
              <div
                key={badge.id}
                onClick={() => enabled && setActiveBadge(badge.id)}
                className={`p-3 rounded-xl bg-[#0c1624] border transition-all flex flex-col gap-2.5 ${
                  !enabled
                    ? 'border-[#1c2d46]/60 opacity-60'
                    : isActive
                      ? 'border-cyan-500/60 bg-cyan-500/5 cursor-pointer'
                      : 'border-[#1c2d46] hover:border-[#2a4163] cursor-pointer'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="shrink-0">{renderBadgeVisual(badge.id, true)}</div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-200 truncate">{badge.label}</div>
                      <div className="text-[11px] text-slate-500 truncate">{badge.description}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`${enabled ? 'Disable' : 'Enable'} ${badge.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setLayout((prev) => ({
                        ...prev,
                        [badge.id]: {
                          ...(prev[badge.id] || DEFAULT_POSTER_BADGE_LAYOUT[badge.id]),
                          enabled: !enabled,
                        },
                      }));
                    }}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors duration-200 ${
                      enabled
                        ? 'bg-cyan-500/30 border-cyan-500/50'
                        : 'bg-[#101e31] border-[#1c2d46]'
                    }`}
                    title={enabled ? `Hide ${badge.label}` : `Show ${badge.label}`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full shadow transform transition-transform duration-200 mt-[2px] ${
                        enabled ? 'translate-x-4 bg-cyan-400' : 'translate-x-0.5 bg-slate-500'
                      }`}
                    />
                  </button>
                </div>

                {/* Coordinates + Quick corner snap buttons */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] font-mono text-cyan-400 bg-[#101e31] border border-[#1c2d46] px-2 py-0.5 rounded-md shrink-0 flex items-center gap-1">
                    <Move className="w-2.5 h-2.5" />
                    {enabled ? `${pos.x}%, ${pos.y}%` : 'Hidden'}
                  </span>
                  <div className="flex items-center gap-1">
                    {SNAP_CORNERS.map((snap) => (
                      <button
                        key={snap.id}
                        type="button"
                        disabled={!enabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          const preset = CORNER_PRESETS[snap.id];
                          setActiveBadge(badge.id);
                          setLayout((prev) => ({
                            ...prev,
                            [badge.id]: {
                              ...(prev[badge.id] || DEFAULT_POSTER_BADGE_LAYOUT[badge.id]),
                              ...preset,
                            },
                          }));
                        }}
                        title={`Snap to ${snap.title}`}
                        className="w-6 h-6 rounded-md bg-[#101e31] hover:bg-cyan-500/15 border border-[#1c2d46] hover:border-cyan-500/40 text-xs text-slate-300 hover:text-cyan-300 disabled:opacity-40 disabled:pointer-events-none transition-colors flex items-center justify-center cursor-pointer"
                      >
                        {snap.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Global Poster Size Slider */}
        <div className="p-3 rounded-xl bg-[#0c1624] border border-[#1c2d46] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-slate-200">Global Poster Size</div>
            <div className="text-[11px] text-slate-400">Applies across Movies, TV Shows, Discover, and Music</div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex items-center gap-2 bg-[#101e31] px-3 py-1.5 rounded-full border border-[#1c2d46]">
              <button
                type="button"
                onClick={() => setPosterSize(prev => Math.max(POSTER_SIZE_MIN, prev - 15))}
                className="text-slate-400 hover:text-cyan-400 transition-colors cursor-pointer"
                title="Smaller posters"
              >
                <Grid3x3 className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min={POSTER_SIZE_MIN}
                max={POSTER_SIZE_MAX}
                step={5}
                value={posterSize}
                onChange={(e) => setPosterSize(Number(e.target.value))}
                onDoubleClick={() => setPosterSize(POSTER_SIZE_DEFAULT)}
                style={{
                  background: `linear-gradient(to right, #38bdf8 ${sliderPercent}%, rgba(255,255,255,0.12) ${sliderPercent}%)`,
                }}
                className="w-28 sm:w-32 h-1.5 rounded-full appearance-none cursor-pointer accent-sky-400"
                title={`Poster size: ${posterSize}px (double-click to reset)`}
              />
              <button
                type="button"
                onClick={() => setPosterSize(prev => Math.min(POSTER_SIZE_MAX, prev + 15))}
                className="text-slate-400 hover:text-cyan-400 transition-colors cursor-pointer"
                title="Larger posters"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
            <span className="text-xs font-mono font-semibold text-cyan-400 bg-[#101e31] border border-[#1c2d46] px-2 py-1 rounded-lg min-w-[48px] text-center">
              {posterSize}px
            </span>
          </div>
        </div>

        <div className="flex items-center justify-start pt-1">
          <button
            type="button"
            disabled={isDefault}
            onClick={() => {
              setLayout(DEFAULT_POSTER_BADGE_LAYOUT);
              setActiveBadge(null);
            }}
            className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/20 hover:border-cyan-400/50 hover:text-cyan-200 disabled:opacity-40 disabled:pointer-events-none transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset to Default
          </button>
        </div>
      </div>
    </div>
  );
}
