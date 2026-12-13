import clsx from 'clsx';

export function PillSwitch({ checked, onChange, disabled = false, label, className = '' }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      title={checked ? 'On' : 'Off'}
      disabled={disabled}
      onClick={() => !disabled && onChange?.({ target: { checked: !checked, type: 'checkbox' } })}
      className={clsx(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors',
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
        checked ? 'bg-cyan-500/30 border-cyan-500/60' : 'bg-[#0b111a] border-[#1c2d46]',
        className
      )}
    >
      <span
        className={clsx(
          'pointer-events-none inline-block h-4 w-4 rounded-full shadow transition-transform duration-200',
          checked ? 'translate-x-[22px] bg-cyan-400' : 'translate-x-1 bg-slate-500'
        )}
      />
    </button>
  );
}

/**
 * Standard settings toggle row: label + optional status badge + helper text on the left,
 * switch (or inline action + switch) on the right.
 * Pass `variant="checkbox"` for compact checkbox cards.
 */
export default function ToggleRow({
  checked,
  onChange,
  title,
  description,
  icon: Icon,
  className,
  disabled = false,
  action,
  variant = 'switch',
}) {
  if (variant === 'checkbox') {
    return (
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        onClick={() => !disabled && onChange?.({ target: { checked: !checked, type: 'checkbox' } })}
        onKeyDown={(e) => {
          if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onChange?.({ target: { checked: !checked, type: 'checkbox' } });
          }
        }}
        className={clsx(
          'flex items-center justify-between gap-3 rounded-xl border border-[#1c2d46] bg-[#111927] p-3.5 transition-colors select-none',
          !disabled && 'cursor-pointer hover:border-cyan-500/40 hover:bg-[#152033] group',
          disabled && 'opacity-60',
          className
        )}
      >
        <div className="min-w-0">
          <p className="text-xs sm:text-sm font-semibold text-slate-200 group-hover:text-cyan-300 transition-colors flex items-center gap-1.5">
            {Icon && <Icon className="w-3.5 h-3.5 text-cyan-400 shrink-0" />} {title}
          </p>
          {description && <p className="text-[11px] sm:text-xs text-slate-400 mt-1 leading-relaxed">{description}</p>}
        </div>
        <div onClick={(e) => e.stopPropagation()} className="shrink-0">
          <PillSwitch checked={checked} onChange={onChange} disabled={disabled} label={title} />
        </div>
      </div>
    );
  }

  return (
    <div className={clsx('py-3.5 sm:py-4', className)}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          {Icon && <Icon className="w-4 h-4 shrink-0 text-cyan-400" />}
          <p className="text-xs sm:text-sm font-semibold text-slate-200 leading-snug">{title}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {action}
          <PillSwitch checked={checked} onChange={onChange} disabled={disabled} label={title} />
        </div>
      </div>
      {description && (
        <p className="mt-1 text-[11px] sm:text-xs text-slate-400 leading-relaxed break-words sm:pr-16">
          {description}
        </p>
      )}
    </div>
  );
}
