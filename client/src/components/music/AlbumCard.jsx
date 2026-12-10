import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Play, Pause, Search, AlertCircle, Disc, FileAudio,
  CheckCircle2, CheckSquare, Square
} from 'lucide-react';
import { useAudioPlayer } from '../../context/AudioPlayerContext';
import { albumCoverUrl } from '../../lib/posterUrl';
import { withServerUrl } from '../../lib/serverUrl';
import { getPosterCardScale } from '../../lib/posterSize';
import LoadingImage from '../shared/LoadingImage';

export default function AlbumCard({
  album,
  subtitleMode = 'type', // 'type' | 'artist'
  selectMode = false,
  isSelected = false,
  onToggleSelect,
  onManualSearch,
  onClick,
  cardScale: cardScaleProp
}) {
  const cardScale = cardScaleProp || getPosterCardScale();
  const navigate = useNavigate();
  const { playAlbum, currentTrack, isPlaying, togglePlay } = useAudioPlayer();
  const [imgFailed, setImgFailed] = useState(false);

  if (!album) return null;

  const downloadedTracks = Number(album.downloaded_tracks || 0);
  const totalTracks = Math.max(album.expected_track_count || 0, album.track_count || 0, downloadedTracks);
  const isComplete = (album.status === 'downloaded' || (totalTracks > 0 && downloadedTracks >= totalTracks)) && (totalTracks === 0 ? downloadedTracks > 0 : downloadedTracks >= totalTracks);
  const isPartial = downloadedTracks > 0 && !isComplete;
  const isDownloaded = isComplete;
  const isCurrentAlbumPlaying =
    isPlaying &&
    ((currentTrack?.album_mbid && currentTrack.album_mbid === album.mbid) ||
      currentTrack?.album_id === album.id);

  const coverUrl = withServerUrl(album.cover_url || albumCoverUrl(album));
  const hasFiles = isDownloaded || isPartial || downloadedTracks > 0;

  const handleCardClick = (e) => {
    if (onClick) {
      onClick(album, e);
      return;
    }
    if (selectMode && onToggleSelect) {
      onToggleSelect(album.id);
    } else {
      navigate(`/music/albums/${album.id}`);
    }
  };

  const handlePlayClick = (e) => {
    e.stopPropagation();
    if (isCurrentAlbumPlaying) {
      togglePlay();
    } else {
      playAlbum(album);
    }
  };

  const handleSearchClick = (e) => {
    e.stopPropagation();
    if (onManualSearch) {
      onManualSearch(album);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`View album ${album.title || ''}`}
      onClick={handleCardClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleCardClick(e);
        }
      }}
      className={`group relative flex flex-col glass-panel interactive-glow-card rounded-xl overflow-hidden cursor-pointer select-none transition-[transform,box-shadow,border-color] duration-300 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 hover:z-10 ${
        isSelected
          ? 'ring-2 ring-cyan-400 border-cyan-500/60 shadow-[0_0_25px_-5px_rgba(6,182,212,0.35)]'
          : 'hover:shadow-[0_0_30px_-5px_rgba(6,182,212,0.25)] hover:border-cyan-500/40'
      }`}
    >
      {/* ── Album Artwork Frame ────────────────────────────────────────────── */}
      <div className="relative aspect-square w-full bg-slate-800 flex-shrink-0 overflow-hidden">
        {/* Fallback Backdrop */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 text-center p-2 pointer-events-none">
          <Disc className="w-8 h-8 text-slate-600 mb-1" />
          <span className="text-[11px] text-slate-400 font-medium line-clamp-1 px-1">{album.title}</span>
        </div>

        {!imgFailed && coverUrl ? (
          <LoadingImage
            src={coverUrl}
            alt={album.title || 'Album artwork'}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover relative z-10 transition-transform duration-500 ease-out group-hover:scale-105"
            loading="lazy"
            decoding="async"
          />
        ) : null}

        {/* Status Indicator (Top-Left) */}
        <div
          style={{ top: `${cardScale.cornerOffset}px`, left: `${cardScale.cornerOffset}px` }}
          className="absolute z-20"
        >
          {selectMode ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect && onToggleSelect(album.id);
              }}
              style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
              className="rounded-lg bg-slate-900/90 backdrop-blur border border-white/20 shadow-lg flex items-center justify-center hover:border-cyan-400/60 transition-colors"
              aria-label={isSelected ? `Deselect ${album.title}` : `Select ${album.title}`}
            >
              {isSelected ? (
                <CheckSquare style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-cyan-400" />
              ) : (
                <Square style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-slate-300" />
              )}
            </button>
          ) : isComplete ? (
            <div
              title="Downloaded"
              style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
              className="rounded-full bg-slate-900/80 backdrop-blur border border-emerald-500/30 flex items-center justify-center shadow-lg"
            >
              <CheckCircle2 style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-emerald-400 fill-emerald-400/20" />
            </div>
          ) : (
            <div
              title={isPartial ? `Partial (${downloadedTracks}/${totalTracks} tracks)` : 'Missing'}
              style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
              className={`rounded-full bg-slate-900/80 backdrop-blur border flex items-center justify-center shadow-lg ${
                isPartial ? 'border-amber-500/30' : 'border-rose-500/30'
              }`}
            >
              <AlertCircle style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className={isPartial ? 'text-amber-400' : 'text-rose-400'} />
            </div>
          )}
        </div>

        {/* Track / Disc Count Label (Top-Right) */}
        {(album.disc_count > 1 || totalTracks > 0) && (
          <div
            style={{ top: `${cardScale.cornerOffset}px`, right: `${cardScale.cornerOffset}px` }}
            className="absolute z-20 pointer-events-none"
          >
            <span
              style={{
                height: `${cardScale.seasonHeight}px`,
                paddingLeft: `${cardScale.seasonPaddingX}px`,
                paddingRight: `${cardScale.seasonPaddingX}px`,
                gap: `${Math.max(3, Math.round(cardScale.seasonIconSize * 0.3))}px`,
                fontSize: `${Math.max(9, Math.round(cardScale.seasonFontSize * 0.85))}px`,
              }}
              className="inline-flex items-center rounded-lg font-bold bg-slate-900/80 backdrop-blur text-slate-200 border border-white/15 shadow-lg leading-none tabular-nums"
            >
              {album.disc_count > 1 ? (
                <>
                  <Disc style={{ width: `${cardScale.seasonIconSize}px`, height: `${cardScale.seasonIconSize}px` }} className="text-cyan-400 shrink-0" />
                  {album.disc_count} Discs
                </>
              ) : (
                <>
                  <FileAudio style={{ width: `${cardScale.seasonIconSize}px`, height: `${cardScale.seasonIconSize}px` }} className="text-slate-300 shrink-0" />
                  {downloadedTracks}/{totalTracks}
                </>
              )}
            </span>
          </div>
        )}

        {/* Hover Overlay with Action Dock (desktop hover devices only) */}
        <div
          className="hidden [@media(hover:hover)]:flex absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] opacity-0 group-hover:opacity-100 transition-opacity duration-200 items-center justify-center z-30 pointer-events-none"
        >
          {(hasFiles || onManualSearch) && (
            <div className="flex items-center gap-1.5 p-1.5 rounded-full bg-slate-950/85 backdrop-blur-md border border-white/15 shadow-2xl pointer-events-none group-hover:pointer-events-auto">
              {hasFiles && (
                <button
                  type="button"
                  onClick={handlePlayClick}
                  style={{ width: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px`, height: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px` }}
                  className={`rounded-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center shadow-md transition-transform duration-150 hover:scale-105 active:scale-95 ${
                    isCurrentAlbumPlaying ? 'ring-2 ring-cyan-300/70' : ''
                  }`}
                  title={isCurrentAlbumPlaying ? 'Pause Album' : `Play ${album.title}`}
                >
                  {isCurrentAlbumPlaying ? (
                    <Pause style={{ width: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px`, height: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px` }} className="fill-slate-950" />
                  ) : (
                    <Play style={{ width: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px`, height: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px` }} className="fill-slate-950 ml-0.5" />
                  )}
                </button>
              )}

              {onManualSearch && (
                <button
                  type="button"
                  onClick={handleSearchClick}
                  style={{ width: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px`, height: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px` }}
                  className="rounded-full bg-white/10 hover:bg-white/20 text-slate-100 hover:text-white flex items-center justify-center transition-transform duration-150 hover:scale-105 active:scale-95"
                  title="Search releases for this album"
                >
                  <Search style={{ width: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px`, height: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px` }} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Currently playing badge if audio is playing */}
        {isCurrentAlbumPlaying && (
          <div className="absolute bottom-2 right-2 z-20 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-950/85 backdrop-blur-md border border-cyan-400/40 text-cyan-300 text-[10px] font-semibold tracking-wide shadow-lg shadow-black/40">
            <span className="inline-flex items-end gap-[2px] h-2.5" aria-hidden="true">
              <span className="w-[2px] h-1.5 bg-cyan-400 rounded-full animate-pulse" />
              <span className="w-[2px] h-2.5 bg-cyan-300 rounded-full animate-pulse [animation-delay:150ms]" />
              <span className="w-[2px] h-1 bg-cyan-400 rounded-full animate-pulse [animation-delay:300ms]" />
            </span>
            <span>Playing</span>
          </div>
        )}
      </div>

      {/* ── Details Section (Matches Movies / Shows Card Footer) ───────────── */}
      <div className="px-2.5 py-2 sm:px-3 sm:py-2.5 w-full flex-1 flex flex-col justify-between relative z-20 bg-gradient-to-b from-slate-800/95 to-slate-900/95 border-t border-white/10 group-hover:border-cyan-500/30 transition-colors">
        <div>
          <h3
            title={album.title}
            className="font-semibold text-xs sm:text-sm text-slate-100 group-hover:text-cyan-400 transition-colors truncate tracking-wide"
          >
            {album.title}
          </h3>

          <div className="flex items-center justify-between gap-2 mt-0.5 min-w-0">
            {subtitleMode === 'artist' ? (
              <p
                onClick={(e) => {
                  e.stopPropagation();
                  if (album.artist_id) navigate(`/music/artists/${album.artist_id}`);
                }}
                title={album.artist_name}
                className="text-[11px] sm:text-xs text-slate-400 hover:text-cyan-300 transition-colors truncate cursor-pointer min-w-0"
              >
                {album.artist_name || 'Unknown Artist'}
              </p>
            ) : (
              <p className="text-[11px] sm:text-xs text-slate-400 truncate capitalize min-w-0">
                {album.album_type || 'Album'}
              </p>
            )}
            {album.year && (
              <span className="text-[11px] text-slate-400 font-medium tabular-nums shrink-0">
                {album.year}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
