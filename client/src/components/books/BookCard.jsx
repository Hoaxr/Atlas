import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Search, AlertCircle, CheckCircle2, CheckSquare, Square, Headphones, Play, Check } from 'lucide-react';
import { bookCoverUrl } from '../../lib/posterUrl';
import { getPosterCardScale } from '../../lib/posterSize';
import LoadingImage from '../shared/LoadingImage';

export default function BookCard({
  book,
  subtitleMode = 'author',
  selectMode = false,
  isSelected = false,
  onToggleSelect,
  onManualSearch,
  cardScale: cardScaleProp,
}) {
  const navigate = useNavigate();
  const [imgFailed, setImgFailed] = useState(false);
  if (!book) return null;

  const cardScale = cardScaleProp || getPosterCardScale();
  const isDownloaded = book.status === 'downloaded';
  const isDownloading = book.status === 'downloading';
  const coverUrl = bookCoverUrl(book);
  const formatLabel = (book.file_formats || book.file_format || '').toUpperCase();
  const hasEbook = Boolean(book.has_ebook);
  const hasAudiobook = Boolean(book.has_audiobook);
  const isAudiobook = hasAudiobook || (!hasEbook && (book.book_type === 'audiobook' || book.downloaded_kind === 'audiobook'));

  const handleClick = () => {
    if (selectMode && onToggleSelect) {
      onToggleSelect(book.id);
    } else {
      navigate(`/books/${book.id}`);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`View book ${book.title || ''}`}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleClick();
        }
      }}
      className={`group relative flex flex-col glass-panel interactive-glow-card rounded-xl overflow-hidden cursor-pointer select-none transition-[transform,box-shadow,border-color] duration-300 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 hover:z-10 ${
        isSelected
          ? 'ring-2 ring-cyan-400 border-cyan-500/60 shadow-[0_0_25px_-5px_rgba(6,182,212,0.35)]'
          : 'hover:shadow-[0_0_30px_-5px_rgba(6,182,212,0.25)] hover:border-cyan-500/40'
      }`}
    >
      <div className="relative aspect-[2/3] w-full bg-slate-800 flex-shrink-0 overflow-hidden">
        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 text-center p-2 pointer-events-none">
          {isAudiobook ? <Headphones className="w-8 h-8 text-slate-600 mb-1" /> : <BookOpen className="w-8 h-8 text-slate-600 mb-1" />}
          <span className="text-[11px] text-slate-400 font-medium line-clamp-2 px-1">{book.title}</span>
        </div>

        {!imgFailed && coverUrl && (
          <LoadingImage
            src={coverUrl}
            alt={book.title || 'Book cover'}
            onError={() => setImgFailed(true)}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover z-10 transition-transform duration-500 ease-out group-hover:scale-105"
          />
        )}

        <div
          style={{ top: `${cardScale.cornerOffset}px`, left: `${cardScale.cornerOffset}px` }}
          className="absolute z-20"
        >
          {selectMode ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect && onToggleSelect(book.id);
              }}
              style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
              className="rounded-lg bg-slate-900/90 backdrop-blur border border-white/20 shadow-lg flex items-center justify-center hover:border-cyan-400/60 transition-colors"
              aria-label={isSelected ? `Deselect ${book.title}` : `Select ${book.title}`}
            >
              {isSelected ? (
                <CheckSquare style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-cyan-400" />
              ) : (
                <Square style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-slate-300" />
              )}
            </button>
          ) : isDownloaded ? (
            <div
              title="Downloaded"
              style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
              className="rounded-full bg-slate-900/80 backdrop-blur border border-emerald-500/30 flex items-center justify-center shadow-lg"
            >
              <CheckCircle2 style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className="text-emerald-400 fill-emerald-400/20" />
            </div>
          ) : (
            <div
              title={isDownloading ? 'Downloading' : 'Missing'}
              style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
              className={`rounded-full bg-slate-900/80 backdrop-blur border flex items-center justify-center shadow-lg ${
                isDownloading ? 'border-cyan-500/40' : 'border-amber-500/30'
              }`}
            >
              <AlertCircle style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} className={isDownloading ? 'text-cyan-400' : 'text-amber-400'} />
            </div>
          )}
        </div>

        {(hasEbook || hasAudiobook || formatLabel) && (
          <div
            style={{ top: `${cardScale.cornerOffset}px`, right: `${cardScale.cornerOffset}px` }}
            className="absolute z-20 pointer-events-none flex items-center gap-1"
          >
            {hasEbook && (
              <span
                title={formatLabel ? `eBook (${formatLabel})` : 'eBook available'}
                style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
                className="inline-flex items-center justify-center rounded-full bg-slate-900/85 backdrop-blur text-emerald-400 border border-emerald-500/30 shadow-lg"
              >
                <BookOpen style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} />
              </span>
            )}
            {hasAudiobook && (
              <span
                title={formatLabel ? `Audiobook (${formatLabel})` : 'Audiobook available'}
                style={{ width: `${cardScale.badgeSize}px`, height: `${cardScale.badgeSize}px` }}
                className="inline-flex items-center justify-center rounded-full bg-slate-900/85 backdrop-blur text-indigo-400 border border-indigo-500/30 shadow-lg"
              >
                <Headphones style={{ width: `${cardScale.badgeIconSize}px`, height: `${cardScale.badgeIconSize}px` }} />
              </span>
            )}
            {!hasEbook && !hasAudiobook && formatLabel && (
              <span
                style={{
                  height: `${cardScale.seasonHeight}px`,
                  paddingLeft: `${cardScale.seasonPaddingX}px`,
                  paddingRight: `${cardScale.seasonPaddingX}px`,
                  fontSize: `${Math.max(9, Math.round(cardScale.seasonFontSize * 0.85))}px`,
                }}
                className="inline-flex items-center rounded-lg font-bold uppercase tracking-wider bg-slate-900/80 backdrop-blur text-slate-200 border border-white/15 shadow-lg leading-none"
              >
                {formatLabel}
              </span>
            )}
          </div>
        )}

        {(hasEbook || hasAudiobook || (onManualSearch && !(hasEbook && hasAudiobook))) && (
          <div className="hidden [@media(hover:hover)]:flex absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] opacity-0 group-hover:opacity-100 transition-opacity duration-200 items-center justify-center z-30 pointer-events-none">
            <div className="flex items-center gap-1.5 p-1.5 rounded-full bg-slate-950/85 backdrop-blur-md border border-white/15 shadow-2xl pointer-events-none group-hover:pointer-events-auto">
              {hasEbook && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/books/${book.id}?action=read`);
                  }}
                  style={{ width: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px`, height: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px` }}
                  className="rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center shadow-md transition-all duration-150 hover:scale-105 active:scale-95"
                  title={`Read ${book.title}`}
                >
                  <BookOpen style={{ width: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px`, height: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px` }} />
                </button>
              )}
              {hasAudiobook && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/books/${book.id}?action=play`);
                  }}
                  style={{ width: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px`, height: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px` }}
                  className="rounded-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center shadow-md transition-all duration-150 hover:scale-105 active:scale-95"
                  title={`Listen to ${book.title}`}
                >
                  <Play style={{ width: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px`, height: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px` }} className="fill-slate-950 ml-0.5" />
                </button>
              )}
              {onManualSearch && !(hasEbook && hasAudiobook) && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onManualSearch(book);
                  }}
                  style={{ width: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px`, height: `${Math.max(28, Math.round(cardScale.dockBtnSize * 0.8))}px` }}
                  className="rounded-full bg-white/10 hover:bg-white/20 text-slate-100 hover:text-white flex items-center justify-center transition-all duration-150 hover:scale-105 active:scale-95"
                  title={
                    hasEbook && !hasAudiobook
                      ? 'Search missing audiobook'
                      : !hasEbook && hasAudiobook
                        ? 'Search missing eBook'
                        : 'Search releases'
                  }
                >
                  <Search style={{ width: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px`, height: `${Math.max(12, Math.round(cardScale.dockIconSize * 0.85))}px` }} />
                </button>
              )}
            </div>
          </div>
        )}

        {Boolean(book.finished) && (
          <div
            title="Finished"
            style={{
              bottom: `${cardScale.cornerOffset + (Number(book.progress_percent) > 0 ? 6 : 0)}px`,
              left: `${cardScale.cornerOffset}px`,
              height: `${cardScale.seasonHeight}px`,
              paddingLeft: `${cardScale.seasonPaddingX}px`,
              paddingRight: `${cardScale.seasonPaddingX}px`,
              fontSize: `${Math.max(9, Math.round(cardScale.seasonFontSize * 0.85))}px`,
            }}
            className="absolute z-20 pointer-events-none inline-flex items-center gap-1 rounded-lg font-bold uppercase tracking-wider bg-emerald-500/90 backdrop-blur text-slate-950 border border-emerald-300/60 shadow-lg leading-none"
          >
            <Check className="w-3 h-3 stroke-[3]" />
            <span>Finished</span>
          </div>
        )}

        {Number(book.progress_percent) > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-slate-950/85 z-20 pointer-events-none">
            <div
              className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, Number(book.progress_percent)))}%` }}
            />
          </div>
        )}
      </div>

      <div className="px-2.5 py-2 sm:px-3 sm:py-2.5 w-full flex-1 flex flex-col justify-between relative z-20 bg-gradient-to-b from-slate-800/95 to-slate-900/95 border-t border-white/10 group-hover:border-cyan-500/30 transition-colors">
        <div>
          <h3 title={book.title} className="font-semibold text-xs sm:text-sm text-slate-100 group-hover:text-cyan-400 transition-colors truncate tracking-wide">
            {book.title}
          </h3>
          {subtitleMode === 'author' && (
            <p
              onClick={(e) => {
                e.stopPropagation();
                if (book.author_id) navigate(`/books/authors/${book.author_id}`);
              }}
              className="text-[11px] sm:text-xs text-slate-400 hover:text-cyan-300 transition-colors truncate mt-0.5 cursor-pointer"
            >
              {book.author_name || 'Unknown Author'}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 mt-1.5 text-[11px] text-slate-400 font-medium">
          <span className="tabular-nums">{book.release_year || ''}</span>
          {Boolean(book.finished) && (
          <div
            title="Finished"
            style={{
              bottom: `${cardScale.cornerOffset + (Number(book.progress_percent) > 0 ? 6 : 0)}px`,
              left: `${cardScale.cornerOffset}px`,
              height: `${cardScale.seasonHeight}px`,
              paddingLeft: `${cardScale.seasonPaddingX}px`,
              paddingRight: `${cardScale.seasonPaddingX}px`,
              fontSize: `${Math.max(9, Math.round(cardScale.seasonFontSize * 0.85))}px`,
            }}
            className="absolute z-20 pointer-events-none inline-flex items-center gap-1 rounded-lg font-bold uppercase tracking-wider bg-emerald-500/90 backdrop-blur text-slate-950 border border-emerald-300/60 shadow-lg leading-none"
          >
            <Check className="w-3 h-3 stroke-[3]" />
            <span>Finished</span>
          </div>
        )}

        {Number(book.progress_percent) > 0 && (
            <span className="text-[10px] font-bold text-cyan-400 tabular-nums">
              {Math.round(Number(book.progress_percent))}%
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
