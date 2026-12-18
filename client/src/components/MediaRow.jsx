import { useRef, useEffect, useState } from 'react';
import { ChevronRight, ChevronLeft, RefreshCw } from 'lucide-react';

export default function MediaRow({ title, items, badgeText, isTrending = false, renderMediaCard, onRefresh, isRefreshing = false, posterSize = 180 }) {
  const scrollContainerRef = useRef(null);
  const firstIdRef = useRef(null);
  const pageStepRef = useRef(0);
  const [cardWidth, setCardWidth] = useState(null);
  const [nav, setNav] = useState({ left: false, right: false });

  const updateNav = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft < max - 1;
    setNav((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  };

  // Auto-scroll to start when new items are prepended
  useEffect(() => {
    if (items && items.length > 0 && items[0].id !== firstIdRef.current && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
    firstIdRef.current = items && items.length > 0 ? items[0].id : null;
  }, [items]);

  // Size cards so a whole number of them always fills the row: no partially
  // clipped card on the right edge, and page scrolling advances exactly one row.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const gap = parseFloat(style.columnGap) || 0;
      const available = Math.max(0, el.clientWidth - padX);
      if (available <= 0) return;
      const count = Math.max(1, Math.floor((available + gap) / (posterSize + gap)));
      const width = (available - gap * (count - 1)) / count;
      if (width > 0) {
        setCardWidth(width);
        pageStepRef.current = count * (width + gap);
      }
    };

    measure();
    updateNav();
    const observer = new ResizeObserver(() => {
      measure();
      updateNav();
    });
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [posterSize, items]);

  useEffect(() => {
    updateNav();
  }, [cardWidth]);

  const scroll = (direction) => {
    if (scrollContainerRef.current) {
      const scrollAmount = pageStepRef.current || (window.innerWidth > 768 ? 800 : 300);
      scrollContainerRef.current.scrollBy({ left: direction === 'right' ? scrollAmount : -scrollAmount, behavior: 'smooth' });
    }
  };

  if (!items || items.length === 0) return null;
  return (
    <div className="mb-6 group/row relative">
      <div className="flex justify-between items-center mb-2">
        <h2 className="text-xl font-bold text-slate-100 flex items-center space-x-3">
          <span className="w-1.5 h-5 bg-sky-400 rounded-full shrink-0" />
          <span className="text-slate-100 font-bold font-display tracking-tight text-xl">
            {title}
          </span>
          {badgeText && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 bg-slate-800/60 border border-white/10 px-2 py-0.5 rounded-md">
              {badgeText}
            </span>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="w-7 h-7 rounded-full flex items-center justify-center bg-[#101e31] hover:bg-[#16273f] text-sky-400 hover:text-sky-300 transition-colors border border-[#1c2d46] hover:border-sky-500/40 shadow-sm cursor-pointer disabled:opacity-50"
              title="Refresh"
              aria-label={`Refresh ${title}`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
        </h2>
        <div className="flex items-center gap-2">
           <button
             onClick={() => scroll('left')}
             disabled={!nav.left}
             className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#101e31] hover:bg-[#16273f] text-slate-100 hover:text-white transition-colors border border-[#1c2d46] hover:border-slate-600 shadow-sm cursor-pointer disabled:text-slate-600 disabled:cursor-not-allowed disabled:hover:bg-[#101e31] disabled:hover:text-slate-600 disabled:hover:border-[#1c2d46]"
             aria-label="Scroll left"
           >
             <ChevronLeft className="w-4 h-4" />
           </button>
           <button
             onClick={() => scroll('right')}
             disabled={!nav.right}
             className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#101e31] hover:bg-[#16273f] text-slate-100 hover:text-white transition-colors border border-[#1c2d46] hover:border-slate-600 shadow-sm cursor-pointer disabled:text-slate-600 disabled:cursor-not-allowed disabled:hover:bg-[#101e31] disabled:hover:text-slate-600 disabled:hover:border-[#1c2d46]"
             aria-label="Scroll right"
           >
             <ChevronRight className="w-4 h-4" />
           </button>
        </div>
      </div>
      
      <div
        ref={scrollContainerRef}
        onScroll={updateNav}
        style={{
          '--poster-size': `${posterSize}px`,
          ...(cardWidth ? { '--media-row-card-width': `${cardWidth}px` } : {}),
        }}
        className="media-row-track flex overflow-x-auto gap-2 sm:gap-4 snap-x snap-mandatory pt-3 pb-3 -mt-3 px-3 sm:px-4 -mx-3 sm:-mx-4 scroll-pl-3 sm:scroll-pl-4 hide-scrollbar"
      >
        {items.map(item => renderMediaCard(item, isTrending, false))}
      </div>
    </div>
  );
}
