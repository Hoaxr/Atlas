import { useState } from 'react';
import { Grid3x3, LayoutGrid, SlidersHorizontal } from 'lucide-react';
import { useOutsideClick } from '../../lib/useOutsideClick';

export default function MobilePosterSizeControl({ posterSize, onChange }) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useOutsideClick(() => setIsOpen(false), isOpen);
  const sliderPercent = Math.min(100, Math.max(0, ((posterSize - 90) / 150) * 100));

  return (
    <div ref={ref} className="relative sm:hidden">
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        className={`w-9 h-9 flex items-center justify-center rounded-xl border transition-colors ${
          isOpen
            ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/40'
            : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-slate-600 hover:text-white'
        }`}
        title="Poster size"
        aria-label="Poster size"
        aria-expanded={isOpen}
      >
        <SlidersHorizontal className="w-4 h-4" />
      </button>
      {isOpen && (
        <div className="absolute right-0 top-full mt-2 z-[60] flex items-center gap-2.5 bg-[#101e31] px-3 py-2 rounded-xl border border-[#1c2d46] shadow-xl select-none">
          <button
            type="button"
            onClick={() => onChange(Math.max(90, posterSize - 15))}
            className="text-slate-400 hover:text-white transition-colors"
            title="Smaller posters"
            aria-label="Smaller posters"
          >
            <Grid3x3 className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min="90"
            max="240"
            step="5"
            value={posterSize}
            onChange={(event) => onChange(Number(event.target.value))}
            onDoubleClick={() => onChange(180)}
            title={`Poster size: ${posterSize}px`}
            aria-label="Poster size"
            style={{
              background: `linear-gradient(to right, #38a7f4 0%, #38a7f4 ${sliderPercent}%, #101e31 ${sliderPercent}%, #101e31 100%)`
            }}
            className="w-24 h-1.5 rounded-full appearance-none cursor-pointer border border-[#1c2d46] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#42a8f8] [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#42a8f8] [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:cursor-pointer"
          />
          <button
            type="button"
            onClick={() => onChange(Math.min(240, posterSize + 15))}
            className="text-slate-400 hover:text-white transition-colors"
            title="Larger posters"
            aria-label="Larger posters"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
