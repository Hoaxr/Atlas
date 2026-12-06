import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, Shuffle,
  Repeat, Repeat1, ListMusic, Menu, X, Disc, Trash2
} from 'lucide-react';
import { useAudioPlayer, useAudioProgress } from '../../context/AudioPlayerContext';
import { albumCoverUrl } from '../../lib/posterUrl';

export default function MusicPlayerBar() {
  const navigate = useNavigate();
  const {
    currentTrack,
    queue,
    queueIndex,
    isPlaying,
    volume,
    isMuted,
    repeatMode,
    isShuffle,
    queueVisible,
    setQueueVisible,
    togglePlay,
    nextTrack,
    prevTrack,
    seekTo,
    setVolume,
    toggleMute,
    toggleRepeat,
    toggleShuffle,
    clearQueue,
    playTrackAtIndex,
    removeFromQueue
  } = useAudioPlayer();
  const { progress, duration } = useAudioProgress();

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubProgress, setScrubProgress] = useState(0);
  const scrubberRef = useRef(null);
  const isPointerDownRef = useRef(false);
  const scrubValueRef = useRef(0);

  const calcTimeFromClientX = (clientX) => {
    const el = scrubberRef.current;
    const maxDur = duration > 0 ? duration : 0;
    if (!el || maxDur <= 0) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * maxDur;
  };

  useEffect(() => {
    if (!isScrubbing) return;
    const handleGlobalPointerUp = () => {
      if (isPointerDownRef.current) {
        isPointerDownRef.current = false;
        setIsScrubbing(false);
        seekTo(scrubValueRef.current);
      }
    };
    window.addEventListener('pointerup', handleGlobalPointerUp);
    window.addEventListener('pointercancel', handleGlobalPointerUp);
    return () => {
      window.removeEventListener('pointerup', handleGlobalPointerUp);
      window.removeEventListener('pointercancel', handleGlobalPointerUp);
    };
  }, [isScrubbing, seekTo]);

  if (!currentTrack) return null;

  const formatTime = (secs) => {
    if (!secs || isNaN(secs) || !isFinite(secs)) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const activeProgress = isScrubbing ? scrubProgress : progress;
  const progressPercent = duration > 0 ? (activeProgress / duration) * 100 : 0;
  const coverUrl = currentTrack.coverUrl || albumCoverUrl(currentTrack.album_id || currentTrack.album_mbid);

  const formatLabel = (currentTrack.format || currentTrack.file_format || '').toUpperCase();

  return (
    <>
      {/* ── Up-Next Queue Drawer ────────────────────────────────────────────── */}
      {queueVisible && (
        <div className="fixed bottom-24 sm:bottom-20 left-3 right-3 sm:left-auto sm:right-6 sm:w-96 max-h-[60vh] sm:max-h-[420px] bg-slate-950/95 border border-white/10 rounded-2xl shadow-2xl backdrop-blur-2xl z-50 flex flex-col overflow-hidden animate-fade-in">
          {/* Header */}
          <div className="p-3.5 border-b border-white/5 flex items-center justify-between bg-slate-900/60">
            <div className="flex items-center gap-2">
              <ListMusic className="w-4 h-4 text-cyan-400" />
              <span className="text-sm font-bold text-slate-100">Play Queue</span>
              <span className="text-[11px] text-slate-400">({queue.length} tracks)</span>
            </div>
            <button
              onClick={() => setQueueVisible(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Track List */}
          <div className="flex-1 overflow-y-auto p-2 divide-y divide-white/5 space-y-0.5 custom-scrollbar">
            {queue.map((track, idx) => {
              const isCurrent = idx === queueIndex;
              return (
                <div
                  key={`${track.id}-${idx}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Play ${track.title}`}
                  onClick={() => playTrackAtIndex(idx)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      playTrackAtIndex(idx);
                    }
                  }}
                  className={`group px-2.5 py-2 rounded-xl flex items-center justify-between gap-3 text-sm cursor-pointer transition-colors focus:outline-none focus:ring-1 focus:ring-cyan-400 ${
                    isCurrent
                      ? 'bg-cyan-500/15 text-cyan-300 font-semibold border border-cyan-500/30'
                      : 'hover:bg-white/5 text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span className="w-5 text-center text-[11px] text-slate-500 font-mono">
                      {isCurrent && isPlaying ? (
                        <span className="inline-flex gap-0.5 items-end h-3">
                          <span className="w-0.5 h-3 bg-cyan-400 animate-pulse" />
                          <span className="w-0.5 h-2 bg-cyan-400 animate-pulse delay-75" />
                          <span className="w-0.5 h-2.5 bg-cyan-400 animate-pulse delay-150" />
                        </span>
                      ) : (
                        idx + 1
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{track.title}</p>
                      <p className="text-xs text-slate-400 truncate">{track.artist_name}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs text-slate-500 font-mono">
                      {formatTime(track.duration)}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removeFromQueue(idx);
                      }}
                      className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-400 transition-opacity"
                      title="Remove from queue"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Main Persistent Bottom Player Bar ───────────────────────────────── */}
      <div className="fixed bottom-0 left-0 lg:left-64 right-0 z-40 bg-slate-950/80 backdrop-blur-2xl border-t border-white/10 shadow-[0_-8px_30px_rgba(0,0,0,0.6)]">
        <div className="w-full px-3 sm:px-6 py-2 sm:py-2.5 grid grid-cols-[1fr_auto] sm:flex items-center sm:justify-between gap-x-2 gap-y-1.5 sm:gap-4">
          {/* Left: Track info */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 sm:w-1/3">
            <div
              role="button"
              tabIndex={0}
              aria-label={`Go to album ${currentTrack.album_title || ''}`}
              onClick={() => {
                if (currentTrack.book_id) navigate(`/books/${currentTrack.book_id}`);
                else if (currentTrack.album_id) navigate(`/music/albums/${currentTrack.album_id}`);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (currentTrack.book_id) navigate(`/books/${currentTrack.book_id}`);
                  else if (currentTrack.album_id) navigate(`/music/albums/${currentTrack.album_id}`);
                }
              }}
              className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-lg overflow-hidden bg-slate-900 shrink-0 border border-white/10 shadow-md cursor-pointer group focus:outline-none focus:ring-1 focus:ring-cyan-400"
            >
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={currentTrack.album_title || ''}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  onError={(e) => {
                    e.target.style.display = 'none';
                  }}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-slate-600">
                  <Disc className="w-6 h-6 text-cyan-400" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (currentTrack.author_id) navigate(`/books/authors/${currentTrack.author_id}`);
                    else if (currentTrack.artist_id) navigate(`/music/artists/${currentTrack.artist_id}`);
                  }}
                  className="text-sm sm:text-base font-bold text-white hover:text-cyan-400 transition-colors truncate cursor-pointer leading-tight text-left"
                  title={currentTrack.artist_name}
                >
                  {currentTrack.artist_name || 'Unknown Artist'}
                </button>
                {formatLabel && (
                  <span className="hidden sm:inline-flex shrink-0 px-2 py-0.5 rounded text-xs font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    {formatLabel}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (currentTrack.book_id) navigate(`/books/${currentTrack.book_id}`);
                  else if (currentTrack.album_id) navigate(`/music/albums/${currentTrack.album_id}`);
                }}
                className="text-xs sm:text-sm text-slate-300 hover:text-white transition-colors truncate cursor-pointer mt-0.5 text-left block w-full"
                title={currentTrack.title || currentTrack.album_title}
              >
                {currentTrack.title || currentTrack.album_title || 'Unknown Track'}
              </button>
            </div>
          </div>

          {/* Center: Controls & Scrubber */}
          <div className="contents sm:flex sm:flex-col sm:items-center sm:flex-1 sm:max-w-lg sm:min-w-0">
            {/* Control buttons */}
            <div className="flex items-center gap-2 sm:gap-6 justify-end sm:justify-center">
              <button
                onClick={toggleShuffle}
                className={`hidden sm:inline-flex p-1 transition-colors ${
                  isShuffle ? 'text-cyan-400' : 'text-slate-400/80 hover:text-white'
                }`}
                title="Shuffle"
              >
                <Shuffle className="w-4 h-4" />
              </button>

              <button
                onClick={prevTrack}
                className="p-1 text-slate-300 hover:text-white transition-colors"
                title="Previous Track"
              >
                <SkipBack className="w-4.5 h-4.5 fill-current" />
              </button>

              <button
                onClick={togglePlay}
                className="p-1.5 text-white hover:scale-110 transition-transform active:scale-95 flex items-center justify-center"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? (
                  <Pause className="w-5 h-5 fill-white text-white" />
                ) : (
                  <Play className="w-5 h-5 fill-white text-white ml-0.5" />
                )}
              </button>

              <button
                onClick={nextTrack}
                className="p-1 text-slate-300 hover:text-white transition-colors"
                title="Next Track"
              >
                <SkipForward className="w-4.5 h-4.5 fill-current" />
              </button>

              <button
                onClick={toggleRepeat}
                className={`hidden sm:inline-flex p-1 transition-colors relative ${
                  repeatMode !== 'none' ? 'text-cyan-400' : 'text-slate-400/80 hover:text-white'
                }`}
                title={`Repeat: ${repeatMode}`}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="w-4 h-4" />
                ) : (
                  <Repeat className="w-4 h-4" />
                )}
              </button>

              {/* Mobile-only Queue & Close buttons */}
              <button
                onClick={() => setQueueVisible((prev) => !prev)}
                className={`sm:hidden p-1 transition-colors ${
                  queueVisible ? 'text-cyan-400' : 'text-slate-400 hover:text-white'
                }`}
                title="Queue"
              >
                <Menu className="w-4 h-4" />
              </button>
              <button
                onClick={clearQueue}
                className="sm:hidden p-1 text-slate-500 hover:text-rose-400 transition-colors"
                title="Close player"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Scrub slider */}
            <div className="col-span-2 sm:col-span-1 w-full flex items-center gap-2 sm:gap-3 sm:mt-1">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-300 w-9 sm:w-10 text-right shrink-0 tabular-nums">
                {formatTime(activeProgress)}
              </span>

              <div
                ref={scrubberRef}
                role="slider"
                tabIndex={0}
                aria-label="Seek track progress"
                aria-valuemin={0}
                aria-valuemax={duration || 100}
                aria-valuenow={Math.round(activeProgress)}
                onPointerDown={(e) => {
                  if (!duration || duration <= 0) return;
                  e.preventDefault();
                  isPointerDownRef.current = true;
                  try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
                  const val = calcTimeFromClientX(e.clientX);
                  scrubValueRef.current = val;
                  setIsScrubbing(true);
                  setScrubProgress(val);
                }}
                onPointerMove={(e) => {
                  if (!isPointerDownRef.current) return;
                  const val = calcTimeFromClientX(e.clientX);
                  scrubValueRef.current = val;
                  setScrubProgress(val);
                }}
                onPointerUp={(e) => {
                  if (!isPointerDownRef.current) return;
                  isPointerDownRef.current = false;
                  try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
                  const val = calcTimeFromClientX(e.clientX);
                  scrubValueRef.current = val;
                  setIsScrubbing(false);
                  seekTo(val);
                }}
                onKeyDown={(e) => {
                  if (!duration || duration <= 0) return;
                  if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    seekTo(Math.min(duration, activeProgress + 5));
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    seekTo(Math.max(0, activeProgress - 5));
                  }
                }}
                className="relative flex-1 h-5 flex items-center group/scrubber cursor-pointer select-none touch-none focus:outline-none"
              >
                <div className="w-full h-1 group-hover/scrubber:h-1.5 rounded-full bg-white/20 overflow-hidden transition-all pointer-events-none">
                  <div
                    className="h-full bg-white rounded-full"
                    style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
                  />
                </div>
                <div
                  className={`absolute top-1/2 -translate-y-1/2 pointer-events-none rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)] transition-all duration-150 ${
                    isScrubbing
                      ? 'w-3.5 h-3.5 opacity-100'
                      : 'w-2 h-2 opacity-0 group-hover/scrubber:opacity-100 group-hover/scrubber:w-3.5 group-hover/scrubber:h-3.5'
                  }`}
                  style={{ left: `calc(${Math.min(100, Math.max(0, progressPercent))}% - ${isScrubbing ? 7 : 4}px)` }}
                />
              </div>

              <span className="text-xs font-semibold text-slate-300 w-10 shrink-0 tabular-nums">
                {formatTime(duration)}
              </span>
            </div>
          </div>

          {/* Right: Volume & Queue */}
          <div className="hidden sm:flex items-center gap-3 sm:gap-4 justify-end sm:w-1/3">
            {/* Volume Control */}
            <div className="flex items-center gap-2">
              <button
                onClick={toggleMute}
                className="text-slate-400 hover:text-white transition-colors"
                title={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-rose-400" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>

              <div className="relative flex items-center w-16 sm:w-20">
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={isMuted ? 0 : volume}
                  onChange={(e) => setVolume(parseFloat(e.target.value))}
                  className="w-full h-1 bg-white/20 rounded-full appearance-none cursor-pointer accent-white"
                  style={{
                    background: `linear-gradient(to right, #ffffff 0%, #ffffff ${(isMuted ? 0 : volume) * 100}%, rgba(255,255,255,0.2) ${(isMuted ? 0 : volume) * 100}%, rgba(255,255,255,0.2) 100%)`
                  }}
                />
              </div>
            </div>

            {/* Queue / Menu Toggle */}
            <button
              onClick={() => setQueueVisible((prev) => !prev)}
              className={`text-slate-400 hover:text-white transition-colors ${
                queueVisible ? 'text-cyan-400' : ''
              }`}
              title="Queue"
            >
              <Menu className="w-4 h-4" />
            </button>

            {/* Dismiss / Close Player */}
            <button
              onClick={clearQueue}
              className="text-slate-500 hover:text-rose-400 transition-colors p-1"
              title="Close player"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
