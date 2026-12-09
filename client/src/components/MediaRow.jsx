import { useRef, useEffect } from 'react';
import { ChevronRight, ChevronLeft, RefreshCw } from 'lucide-react';

export default function MediaRow({ title, items, badgeText, isTrending = false, renderMediaCard, onRefresh, isRefreshing = false }) {
  const scrollContainerRef = useRef(null);
  const firstIdRef = useRef(null);

  // Auto-scroll to start when new items are prepended
  useEffect(() => {
    if (items && items.length > 0 && items[0].id !== firstIdRef.current && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
    firstIdRef.current = items && items.length > 0 ? items[0].id : null;
  }, [items]);

  const scroll = (direction) => {
    if (scrollContainerRef.current) {
      const scrollAmount = window.innerWidth > 768 ? 800 : 300;
      scrollContainerRef.current.scrollBy({ left: direction === 'right' ? scrollAmount : -scrollAmount, behavior: 'smooth' });
    }
  };

  if (!items || items.length === 0) return null;
  return (
    <div className="mb-10 group/row relative">
      <div className="flex justify-between items-center mb-4">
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
             className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#101e31] hover:bg-[#16273f] text-slate-100 hover:text-white transition-colors border border-[#1c2d46] hover:border-slate-600 shadow-sm cursor-pointer"
             aria-label="Scroll left"
           >
             <ChevronLeft className="w-4 h-4" />
           </button>
           <button
             onClick={() => scroll('right')}
             className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#101e31] hover:bg-[#16273f] text-slate-100 hover:text-white transition-colors border border-[#1c2d46] hover:border-slate-600 shadow-sm cursor-pointer"
             aria-label="Scroll right"
           >
             <ChevronRight className="w-4 h-4" />
           </button>
        </div>
      </div>
      
      <div ref={scrollContainerRef} className="flex overflow-x-auto gap-2 sm:gap-4 snap-x snap-mandatory pt-3 pb-5 -mt-3 px-3 sm:px-4 -mx-3 sm:-mx-4 scroll-pl-3 sm:scroll-pl-4 hide-scrollbar">
        {items.map(item => renderMediaCard(item, isTrending, false))}
      </div>
    </div>
  );
}
