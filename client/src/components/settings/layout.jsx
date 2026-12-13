import { Children, cloneElement, isValidElement, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown } from 'lucide-react';

/* ─────────────────────────  design tokens  ───────────────────────── */

export const SETTINGS_TOKENS = {
  card: 'rounded-2xl border border-[#1c2d46] bg-[#111927] shadow-sm shadow-black/20',
  subCard: 'rounded-xl border border-[#1c2d46] bg-[#0b111a]',
  divider: 'divide-y divide-[#1c2d46]/70',
  headerBorder: 'border-b border-[#1c2d46]',
  input:
    'w-full h-9 bg-[#0b111a] border border-[#1c2d46] rounded-xl px-3.5 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60 focus:ring-2 focus:ring-cyan-500/20 transition-colors disabled:opacity-50',
  select:
    'w-full h-9 bg-[#0b111a] border border-[#1c2d46] rounded-xl px-3.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500/60 focus:ring-2 focus:ring-cyan-500/20 transition-colors disabled:opacity-50',
};

export const INPUT_CLASS = SETTINGS_TOKENS.input;

export const BADGE_TONES = {
  success: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  danger: 'text-rose-400 bg-rose-500/10 border-rose-500/30',
  warning: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
  info: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/30',
  neutral: 'text-slate-400 bg-slate-800/60 border-slate-700',
};

export const SettingsBadge = ({ tone = 'neutral', className = '', children }) => (
  <span
    className={clsx(
      'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[10px] font-bold uppercase tracking-wider whitespace-nowrap',
      BADGE_TONES[tone] || BADGE_TONES.neutral,
      className
    )}
  >
    {children}
  </span>
);

/* ─────────────────────────  sections  ───────────────────────── */

/**
 * Unified section card used across every Settings page.
 * Supports either `title`/`description`/`icon`/`actions` props or a <SettingsHeader> child.
 */
export const SettingsSection = ({
  title,
  description,
  icon: Icon,
  actions,
  children,
  className = '',
  divided = false,
  bodyClassName = '',
}) => {
  const hasHeader = Boolean(title);
  const childArray = Children.toArray(children);
  const headerChild =
    !hasHeader && isValidElement(childArray[0]) && childArray[0].type === SettingsHeader
      ? childArray[0]
      : null;
  const body = headerChild ? childArray.slice(1) : childArray;
  const hasBody = body.length > 0;

  return (
    <section className={clsx('w-full overflow-hidden', SETTINGS_TOKENS.card, className)}>
      {hasHeader && (
        <div
          className={clsx(
            'flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5',
            hasBody && SETTINGS_TOKENS.headerBorder
          )}
        >
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              {Icon &&
                (isValidElement(Icon) ? (
                  Icon
                ) : (
                  <Icon className="w-4 h-4 shrink-0 text-cyan-400" />
                ))}
              <span className="truncate">{title}</span>
            </h2>
            {description && (
              <p className="mt-1 text-[11px] sm:text-xs leading-relaxed text-slate-400">
                {description}
              </p>
            )}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {headerChild && (
        <div className={clsx('px-4 py-3.5 sm:px-5', hasBody && SETTINGS_TOKENS.headerBorder)}>
          {cloneElement(headerChild, { className: clsx(headerChild.props.className, '!mb-0') })}
        </div>
      )}
      {hasBody && (
        <div
          className={clsx(
            hasHeader || headerChild ? 'px-4 py-3.5 sm:px-5' : 'p-4 sm:p-5',
            divided && SETTINGS_TOKENS.divider,
            bodyClassName
          )}
        >
          {body}
        </div>
      )}
    </section>
  );
};

export const SettingsHeader = ({
  title,
  description,
  icon: Icon,
  children,
  className = '',
  fullWidthActions = false,
  inlineActions = false,
}) => {
  if (inlineActions) {
    return (
      <div
        className={clsx(
          'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 mb-4',
          className
        )}
      >
        <h2 className="flex items-center gap-2 text-sm sm:text-base font-semibold text-slate-100 min-w-0">
          {Icon && (isValidElement(Icon) ? Icon : <Icon className="w-4 h-4 shrink-0 text-cyan-400" />)}
          <span className="truncate">{title}</span>
        </h2>
        {children && <div className="shrink-0 sm:row-span-2 sm:self-center">{children}</div>}
        {description && (
          <p className="col-span-2 sm:col-span-1 text-[11px] sm:text-xs text-slate-400 leading-relaxed">
            {description}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className={clsx(
        'flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4',
        className
      )}
    >
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-sm sm:text-base font-semibold text-slate-100">
          {Icon && (isValidElement(Icon) ? Icon : <Icon className="w-4 h-4 shrink-0 text-cyan-400" />)}
          <span className="truncate">{title}</span>
        </h2>
        {description && (
          <p className="mt-1 text-[11px] sm:text-xs text-slate-400 leading-relaxed">{description}</p>
        )}
      </div>
      {children && (
        <div className={clsx(fullWidthActions ? 'w-full sm:w-auto' : 'self-end sm:self-auto', 'shrink-0')}>
          {children}
        </div>
      )}
    </div>
  );
};

/* ─────────────────────────  rows & fields  ───────────────────────── */

export const SettingRow = ({
  title,
  description,
  icon: Icon,
  leading,
  badge,
  children,
  className = '',
  align = 'center',
  compactActions = false,
}) => (
  <div
    className={clsx(
      'flex py-3.5 sm:flex-row sm:justify-between sm:gap-6 sm:py-4',
      compactActions ? 'flex-row items-center justify-between gap-2.5' : 'flex-col gap-3',
      align === 'start' ? 'sm:items-start' : 'sm:items-center',
      className
    )}
  >
    <div className={clsx('min-w-0', compactActions ? 'flex-1 sm:flex-none sm:w-[58%]' : 'sm:w-[58%]')}>
      <div className="flex items-center gap-2.5">
        {leading}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {Icon && <Icon className="w-4 h-4 shrink-0 text-cyan-400" />}
            <p className="text-xs sm:text-sm font-semibold text-slate-200 leading-snug">{title}</p>
            {badge}
          </div>
          {description && (
            <p className="mt-1 text-[11px] sm:text-xs text-slate-400 leading-relaxed break-words">
              {description}
            </p>
          )}
        </div>
      </div>
    </div>
    {children && (
      <div className={clsx('flex shrink-0 flex-wrap items-center sm:w-[42%] sm:justify-end', compactActions ? 'gap-1.5 sm:gap-2' : 'gap-2')}>
        {children}
      </div>
    )}
  </div>
);

export const SettingsGroup = ({ children, className = '' }) => (
  <div className={clsx('grid grid-cols-1 gap-4 md:grid-cols-2', className)}>{children}</div>
);

export const SettingsLabel = ({ title, icon: Icon, required, className = '' }) => (
  <label
    className={clsx(
      'mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300',
      className
    )}
  >
    {Icon && <Icon className="w-3.5 h-3.5 text-cyan-400" />}
    {title}
    {required && <span className="text-rose-400">*</span>}
  </label>
);

export const SettingsHelper = ({ text, className = '' }) => {
  if (!text) return null;
  return (
    <p className={clsx('mt-1.5 text-[11px] leading-relaxed text-slate-500', className)}>{text}</p>
  );
};

export const SettingsEmptyState = ({ icon: Icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[#1c2d46] bg-[#0b111a]/60 px-4 py-8 text-center">
    {Icon && (
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#1c2d46] bg-[#111927]">
        <Icon className="h-5 w-5 text-slate-500" />
      </span>
    )}
    <div className="max-w-sm">
      <p className="text-xs sm:text-sm font-semibold text-slate-300">{title}</p>
      {description && <p className="mt-1 text-[11px] sm:text-xs text-slate-500">{description}</p>}
    </div>
    {action}
  </div>
);

/**
 * Expandable container for technical or rarely used settings.
 */
export const AdvancedSection = ({
  title = 'Advanced Settings',
  description,
  defaultOpen = false,
  children,
  className = '',
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className={clsx('rounded-xl border border-[#1c2d46] bg-[#111927] overflow-hidden', className)}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03] transition-colors"
      >
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-300">{title}</p>
          {description && (
            <p className="mt-0.5 text-[11px] text-slate-500 leading-relaxed">{description}</p>
          )}
        </div>
        <ChevronDown
          className={clsx(
            'h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150',
            open && 'rotate-180'
          )}
        />
      </button>
      {open && (
        <div className="border-t border-[#1c2d46]/80 px-4 py-3.5 space-y-4">
          {children}
        </div>
      )}
    </div>
  );
};
