import { CheckCircle2 } from 'lucide-react';

export const SEARCH_LANGUAGE_OPTIONS = [
  { value: 'en', label: 'English' },
  { value: 'nl', label: 'Dutch' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'es', label: 'Spanish' },
  { value: 'it', label: 'Italian' },
  { value: 'pt', label: 'Portuguese' },
];

export const TARGET_LANGUAGE_OPTIONS = [
  { value: 'Dutch', label: 'Dutch' },
  { value: 'French', label: 'French' },
  { value: 'German', label: 'German' },
  { value: 'Spanish', label: 'Spanish' },
  { value: 'Italian', label: 'Italian' },
  { value: 'Portuguese', label: 'Portuguese' },
];

export default function LanguagePills({ options = SEARCH_LANGUAGE_OPTIONS, selected = [], onChange, className = 'mt-2' }) {
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {options.map((opt) => {
        const isSelected = selected.includes(opt.value);
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => {
              const next = isSelected
                ? selected.filter((v) => v !== opt.value)
                : [...selected, opt.value];
              onChange(next);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              isSelected
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                : 'bg-[#0b111a] text-slate-400 border-[#1c2d46] hover:border-cyan-500/30'
            }`}
          >
            {isSelected && <CheckCircle2 className="w-3 h-3 inline mr-1" />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
