import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Play, Pause, Search, AlertCircle, Disc, FileAudio,
  CheckCircle2, CheckSquare, Square
} from 'lucide-react';
import { useAudioPlayer } from '../../context/AudioPlayerContext';
import { albumCoverUrl } from '../../lib/posterUrl';

export default function AlbumCard({
  album,
  subtitleMode = 'type', // 'type' | 'artist'
  selectMode = false,
  isSelected = false,
  onToggleSelect,
  onManualSearch,
  onClick
}) {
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

  const coverUrl = album.cover_url || albumCoverUrl(album);
  const hasFiles = isDownloaded || isPartial || downloadedTracks > 0;
  const formatLabel = hasFiles && album.file_format ? album.file_format.toUpperCase() : '';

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
          <img
            src={coverUrl}
            alt={album.title || 'Album artwork'}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover relative z-10 transition-transform duration-500 ease-out group-hover:scale-105"
            loading="lazy"
            decoding="async"
          />
        ) : null}

        {/* Status Indicator (Top-Left) */}
        <div className="absolute top-2 left-2 z-20">
          {selectMode ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect && onToggleSelect(album.id);
              }}
              className="w-7 h-7 rounded-lg bg-slate-900/90 backdrop-blur border border-white/20 shadow-lg flex items-center justify-center hover:border-cyan-400/60 transition-colors"
              aria-label={isSelected ? `Deselect ${album.title}` : `Select ${album.title}`}
            >
              {isSelected ? (
                <CheckSquare className="w-4 h-4 text-cyan-400" />
              ) : (
                <Square className="w-4 h-4 text-slate-300" />
              )}
            </button>
          ) : isComplete ? (
            <div
              title="Downloaded"
              className="w-7 h-7 rounded-full bg-slate-900/80 backdrop-blur border border-emerald-500/30 flex items-center justify-center shadow-lg"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 fill-emerald-400/20" />
            </div>
          ) : (
            <div
              title={isPartial ? `Partial (${downloadedTracks}/${totalTracks} tracks)` : 'Missing'}
              className={`w-7 h-7 rounded-full bg-slate-900/80 backdrop-blur border flex items-center justify-center shadow-lg ${
                isPartial ? 'border-amber-500/30' : 'border-rose-500/30'
              }`}
            >
              <AlertCircle className={`w-4 h-4 ${isPartial ? 'text-amber-400' : 'text-rose-400'}`} />
            </div>
          )}
        </div>

        {/* Format Badge (Top-Right) */}
        {formatLabel && (
          <div className="absolute top-2 right-2 z-20 pointer-events-none">
            <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider bg-slate-900/80 backdrop-blur text-slate-200 border border-white/15 shadow-lg">
              {formatLabel}
              {album.file_format && album.file_bitdepth ? ` ${album.file_bitdepth}b` : ''}
            </span>
          </div>
        )}

        {/* Hover Overlay with Action Buttons */}
        <div className="absolute inset-0 bg-slate-950/75 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-center justify-center gap-2.5 z-30">
          {isDownloaded && (
            <button
              type="button"
              onClick={handlePlayClick}
              className={`w-11 h-11 rounded-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center shadow-[0_0_25px_rgba(6,182,212,0.5)] transition-transform duration-200 hover:scale-110 active:scale-95 ${
                isCurrentAlbumPlaying ? 'ring-4 ring-cyan-300/60' : ''
              }`}
              title={isCurrentAlbumPlaying ? 'Pause Album' : `Play ${album.title}`}
            >
              {isCurrentAlbumPlaying ? (
                <Pause className="w-5 h-5 fill-slate-950" />
              ) : (
                <Play className="w-5 h-5 fill-slate-950 ml-0.5" />
              )}
            </button>
          )}

          {onManualSearch && (
            <button
              type="button"
              onClick={handleSearchClick}
              className="w-9 h-9 rounded-full bg-slate-900/90 hover:bg-white text-slate-200 hover:text-slate-950 border border-white/20 flex items-center justify-center shadow-lg transition-transform duration-200 hover:scale-110 active:scale-95"
              title="Search releases for this album"
            >
              <Search className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Currently playing badge if audio is playing */}
        {isCurrentAlbumPlaying && (
          <div className="absolute bottom-2 right-2 z-20 flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-cyan-500 text-slate-950 text-[10px] font-bold shadow-lg">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-950 animate-ping" />
            Playing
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

          {subtitleMode === 'artist' ? (
            <p
              onClick={(e) => {
                e.stopPropagation();
                if (album.artist_id) navigate(`/music/artists/${album.artist_id}`);
              }}
              title={album.artist_name}
              className="text-[11px] sm:text-xs text-slate-400 hover:text-cyan-300 transition-colors truncate mt-0.5 cursor-pointer"
            >
              {album.artist_name || 'Unknown Artist'}
            </p>
          ) : (
            <p className="text-[11px] sm:text-xs text-slate-400 truncate mt-0.5 capitalize">
              {album.album_type || 'Album'}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 mt-1.5 text-[11px] text-slate-400 font-medium">
          <span className="tabular-nums">{album.year || ''}</span>

          <div className="flex items-center gap-1.5">
            {album.disc_count > 1 ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-400/90">
                <Disc className="w-3 h-3" />
                {album.disc_count} Discs
              </span>
            ) : totalTracks > 0 ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 tabular-nums">
                <FileAudio className="w-3 h-3 text-slate-400" />
                {`${downloadedTracks}/${totalTracks}`}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
