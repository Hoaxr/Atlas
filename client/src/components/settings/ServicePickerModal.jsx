import ModalShell from '../shared/ModalShell';
import ProviderLogo from './ProviderLogo';
import { SettingsBadge } from './layout';
import clsx from 'clsx';

/**
 * Centered official-logo tile picker popup for adding/selecting services.
 */
export default function ServicePickerModal({
  open,
  onClose,
  title = 'Add Service',
  subtitle,
  icon,
  options = [],
  onSelect,
}) {
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="lg"
      title={title}
      icon={icon}
    >
      <div className="space-y-4">
        {subtitle && (
          <p className="text-xs sm:text-sm text-slate-400">{subtitle}</p>
        )}

        <div className="grid grid-cols-1 gap-2.5">
          {options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelect(opt.id)}
              className={clsx(
                'group relative flex flex-row items-center text-left gap-3.5 px-4 py-3.5 rounded-2xl border transition-all cursor-pointer',
                opt.connected
                  ? 'border-emerald-500/35 bg-emerald-500/[0.04] hover:border-emerald-400/60 hover:bg-emerald-500/[0.08]'
                  : 'border-[#1c2d46] bg-[#0b111a]/90 hover:border-cyan-500/50 hover:bg-[#101e31]'
              )}
            >
              <div className="shrink-0 transition-transform duration-150 group-hover:scale-105">
                <ProviderLogo id={opt.logoId || opt.id} size="md" />
              </div>

              <div className="min-w-0 flex-1">
                <span className="block text-sm font-bold font-display text-slate-100 group-hover:text-cyan-300 transition-colors">
                  {opt.name}
                </span>

                {opt.description && (
                  <p className="mt-0.5 text-xs text-slate-400 leading-snug">
                    {opt.description}
                  </p>
                )}
              </div>

              {opt.connected && (
                <span className="shrink-0">
                  <SettingsBadge tone="success">Connected</SettingsBadge>
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </ModalShell>
  );
}
