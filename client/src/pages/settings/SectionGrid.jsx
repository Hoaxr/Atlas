import { ChevronRight } from 'lucide-react';
import { SettingsSection } from '../../components/settings/layout';

export default function SectionGrid({ items = [], onSelect }) {
  return (
    <SettingsSection divided className="animate-fade-in" bodyClassName="!p-0">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className="group w-full px-4 sm:px-5 py-3.5 sm:py-4 text-left flex items-center justify-between gap-4 hover:bg-white/[0.03] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <div className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#1c2d46] bg-[#0b111a] text-cyan-400 group-hover:border-cyan-500/40 transition-colors">
                <Icon className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-100 group-hover:text-cyan-300 transition-colors truncate">
                    {item.title}
                  </p>
                  {item.badge && <div className="shrink-0">{item.badge}</div>}
                </div>
                {item.description && (
                  <p className="mt-0.5 text-xs text-slate-400 leading-relaxed sm:truncate">
                    {item.description}
                  </p>
                )}
              </div>
            </div>

            <ChevronRight className="h-4 w-4 shrink-0 text-slate-500 group-hover:text-cyan-400 group-hover:translate-x-0.5 transition-all" />
          </button>
        );
      })}
    </SettingsSection>
  );
}
