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
  const colsClass =
    options.length === 2 || options.length === 4
      ? 'grid-cols-1 sm:grid-cols-2'
      : 'grid-cols-2 sm:grid-cols-3';

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="xl"
      title={title}
      icon={icon}
    >
      <div className="space-y-5">
        {subtitle && (
          <p className="text-xs sm:text-sm text-slate-400">{subtitle}</p>
        )}

        <div className={clsx('grid gap-3.5', colsClass)}>
          {options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelect(opt.id)}
              className={clsx(
                'group relative flex flex-col items-center text-center rounded-2xl border px-5 pt-7 pb-5 transition-all cursor-pointer',
                opt.connected
                  ? 'border-emerald-500/35 bg-emerald-500/[0.04] hover:border-emerald-400/60 hover:bg-emerald-500/[0.08]'
                  : 'border-[#1c2d46] bg-[#0b111a]/90 hover:border-cyan-500/50 hover:bg-[#101e31] hover:-translate-y-0.5 hover:shadow-lg hover:shadow-cyan-500/10'
              )}
            >
              {opt.connected && (
                <span className="absolute top-3 right-3">
                  <SettingsBadge tone="success">Connected</SettingsBadge>
                </span>
              )}

              <div className="mb-3 transition-transform duration-150 group-hover:scale-105">
                <ProviderLogo id={opt.logoId || opt.id} size="lg" />
              </div>

              <span className="text-sm font-bold font-display text-slate-100 group-hover:text-cyan-300 transition-colors">
                {opt.name}
              </span>

              {opt.description && (
                <p className="mt-1 text-[11px] text-slate-400 leading-snug">
                  {opt.description}
                </p>
              )}
            </button>
          ))}
        </div>
      </div>
    </ModalShell>
  );
}
