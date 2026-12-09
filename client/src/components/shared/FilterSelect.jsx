import { useState, useRef, useEffect, memo, Fragment } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, Check, ChevronUp } from 'lucide-react';

const extractSelectOptions = (children, options = []) => {
  const childArray = Array.isArray(children) ? children : [children];
  childArray.forEach((child) => {
    if (!child) return;
    if (Array.isArray(child)) {
      extractSelectOptions(child, options);
    } else if (child.type === Fragment && child.props?.children) {
      extractSelectOptions(child.props.children, options);
    } else if (child.props?.value !== undefined) {
      options.push({ value: child.props.value, label: child.props.children });
    }
  });
  return options;
};

export const SortIcon = memo(function SortIcon({ field, sort }) {
  if (!sort || !sort.startsWith(field)) return null;
  return sort.endsWith('_asc')
    ? <ChevronUp className="w-3.5 h-3.5 inline ml-1" />
    : <ChevronDown className="w-3.5 h-3.5 inline ml-1" />;
});

export const FilterSelect = memo(function FilterSelect({
  value,
  onChange,
  label,
  children,
  _accentColor,
  hideAll,
  className = '',
  icon: Icon,
  mobileIconOnly = false,
  defaultValue,
  title,
  dropdownAlign
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [menuOffset, setMenuOffset] = useState(0);
  const [menuMaxHeight, setMenuMaxHeight] = useState(288);
  const ref = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setIsOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setMenuOffset(0);
      return;
    }

    const adjustPosition = () => {
      if (!ref.current || !menuRef.current) return;
      const triggerRect = ref.current.getBoundingClientRect();
      const menuRect = menuRef.current.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const margin = 8;

      let offset = 0;
      if (dropdownAlign === 'right') {
        offset = triggerRect.width - menuRect.width;
      }

      const computedLeft = triggerRect.left + offset;
      const computedRight = computedLeft + menuRect.width;

      if (computedRight > viewportWidth - margin) {
        offset -= (computedRight - (viewportWidth - margin));
      }
      if (triggerRect.left + offset < margin) {
        offset = margin - triggerRect.left;
      }

      setMenuOffset(offset);
      const availableBelow = window.innerHeight - triggerRect.bottom - 16;
      setMenuMaxHeight(Math.min(288, Math.max(160, availableBelow)));
    };

    adjustPosition();
    const frame = requestAnimationFrame(adjustPosition);
    window.addEventListener('resize', adjustPosition);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', adjustPosition);
    };
  }, [isOpen, dropdownAlign]);

  const options = [];
  if (!hideAll) {
    options.push({ value: 'all', label });
  }
  extractSelectOptions(children, options);

  const selected = options.find(o => String(o.value) === String(value)) || options[0] || { value: 'all', label };

  const isFiltered = defaultValue !== undefined
    ? String(value) !== String(defaultValue)
    : (hideAll ? (value && value !== '') : (value && value !== 'all'));
  const isActive = isOpen || isFiltered;

  return (
    <div className={`relative ${className}`} ref={ref}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        title={title || selected.label}
        aria-label={title || selected.label}
        className={`relative ${
          mobileIconOnly
            ? 'w-9 h-9 sm:w-auto sm:h-auto p-0 sm:px-3.5 sm:py-2 flex items-center justify-center sm:justify-between gap-1.5 sm:gap-3'
            : 'w-full flex items-center justify-between gap-3 sm:gap-3.5 px-3.5 py-2'
        } text-xs sm:text-sm font-medium rounded-xl border transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/40 ${
          isActive
            ? 'bg-cyan-500/10 text-cyan-200 border-cyan-500/40 shadow-sm shadow-cyan-500/10'
            : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-cyan-500/30 hover:bg-[#13233a] hover:text-white'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {Icon && (
            <Icon className={`w-4 h-4 shrink-0 transition-colors ${isActive ? 'text-cyan-400' : 'text-slate-400'}`} />
          )}
          <span className={`truncate ${mobileIconOnly ? 'hidden sm:inline' : ''}`}>
            {selected.label}
          </span>
        </div>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${
          mobileIconOnly ? 'hidden sm:block' : ''
        } ${isActive ? 'text-cyan-400' : 'text-slate-400'} ${isOpen ? 'rotate-180' : ''}`} />
        {mobileIconOnly && isFiltered && (
          <span className="sm:hidden absolute top-1 right-1 w-2 h-2 rounded-full bg-cyan-400 ring-2 ring-[#0d1829]" />
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            ref={menuRef}
            initial={{ opacity: 0, y: -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            style={{ left: `${menuOffset}px`, maxHeight: `${menuMaxHeight}px` }}
            className="absolute top-full mt-2 w-52 max-w-[calc(100vw-1rem)] bg-[#0d1829]/95 backdrop-blur-md border border-[#1c2d46] rounded-xl shadow-2xl shadow-black/60 z-[60] p-1.5 flex flex-col gap-0.5 overflow-y-auto"
          >
            {options.length === 0 ? (
              <div className="px-3 py-2.5 text-xs text-slate-400 text-center">
                No options available
              </div>
            ) : options.map(opt => {
              const isSelected = String(value) === String(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-sm flex items-center justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'bg-cyan-500/15 text-cyan-300 font-medium'
                      : 'text-slate-300 hover:bg-[#162740] hover:text-white'
                  }`}
                  onClick={() => {
                    onChange({ target: { value: opt.value } });
                    setIsOpen(false);
                  }}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="w-4 h-4 text-cyan-400 shrink-0" />}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

export const MultiFilterSelect = memo(function MultiFilterSelect({
  values,
  onChange,
  label,
  children,
  className = '',
  icon: Icon,
  mobileIconOnly = false,
  title,
  dropdownAlign
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [menuOffset, setMenuOffset] = useState(0);
  const [menuMaxHeight, setMenuMaxHeight] = useState(288);
  const ref = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setIsOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setMenuOffset(0);
      return;
    }

    const adjustPosition = () => {
      if (!ref.current || !menuRef.current) return;
      const triggerRect = ref.current.getBoundingClientRect();
      const menuRect = menuRef.current.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const margin = 8;

      let offset = 0;
      if (dropdownAlign === 'right') {
        offset = triggerRect.width - menuRect.width;
      }

      const computedLeft = triggerRect.left + offset;
      const computedRight = computedLeft + menuRect.width;

      if (computedRight > viewportWidth - margin) {
        offset -= (computedRight - (viewportWidth - margin));
      }
      if (triggerRect.left + offset < margin) {
        offset = margin - triggerRect.left;
      }

      setMenuOffset(offset);
      const availableBelow = window.innerHeight - triggerRect.bottom - 16;
      setMenuMaxHeight(Math.min(288, Math.max(160, availableBelow)));
    };

    adjustPosition();
    const frame = requestAnimationFrame(adjustPosition);
    window.addEventListener('resize', adjustPosition);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', adjustPosition);
    };
  }, [isOpen, dropdownAlign]);

  const options = extractSelectOptions(children);

  const selectedCount = values.length;
  const isMultiActive = isOpen || selectedCount > 0;
  
  return (
    <div className={`relative ${className}`} ref={ref}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        title={title || `${label}${selectedCount > 0 ? ` (${selectedCount})` : ''}`}
        aria-label={title || `${label}${selectedCount > 0 ? ` (${selectedCount})` : ''}`}
        className={`relative ${
          mobileIconOnly
            ? 'w-9 h-9 sm:w-auto sm:h-auto p-0 sm:px-3.5 sm:py-2 flex items-center justify-center sm:justify-between gap-1.5 sm:gap-3'
            : 'w-full flex items-center justify-between gap-3 sm:gap-3.5 px-3.5 py-2'
        } text-xs sm:text-sm font-medium rounded-xl border transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/40 ${
          isMultiActive
            ? 'bg-cyan-500/10 text-cyan-200 border-cyan-500/40 shadow-sm shadow-cyan-500/10'
            : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-cyan-500/30 hover:bg-[#13233a] hover:text-white'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {Icon && (
            <Icon className={`w-4 h-4 shrink-0 transition-colors ${isMultiActive ? 'text-cyan-400' : 'text-slate-400'}`} />
          )}
          <span className={`truncate ${mobileIconOnly ? 'hidden sm:inline' : ''}`}>
            {label} {selectedCount > 0 && `(${selectedCount})`}
          </span>
        </div>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${
          mobileIconOnly ? 'hidden sm:block' : ''
        } ${isMultiActive ? 'text-cyan-400' : 'text-slate-400'} ${isOpen ? 'rotate-180' : ''}`} />
        {mobileIconOnly && selectedCount > 0 && (
          <span className="sm:hidden absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-cyan-500 text-slate-950 text-[10px] font-bold flex items-center justify-center shadow-sm">
            {selectedCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            ref={menuRef}
            initial={{ opacity: 0, y: -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            style={{ left: `${menuOffset}px`, maxHeight: `${menuMaxHeight}px` }}
            className="absolute top-full mt-2 w-56 max-w-[calc(100vw-1rem)] overflow-y-auto bg-[#0d1829]/95 backdrop-blur-md border border-[#1c2d46] rounded-xl shadow-2xl shadow-black/60 z-[60] p-1.5 flex flex-col gap-0.5"
          >
            {selectedCount > 0 && (
              <div className="flex items-center justify-between px-2.5 py-1.5 mb-1 border-b border-[#1c2d46] text-[11px]">
                <span className="font-medium text-slate-400">{selectedCount} selected</span>
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="font-semibold text-cyan-400 hover:text-cyan-300 transition-colors"
                >
                  Clear
                </button>
              </div>
            )}
            {options.length === 0 ? (
              <div className="px-3 py-2.5 text-xs text-slate-400 text-center">
                No options available
              </div>
            ) : options.map(opt => {
              const optKey = String(opt.value);
              const isSelected = values.some(v => String(v) === optKey);
              return (
                <label
                  key={optKey}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-sm flex items-center justify-between transition-colors cursor-pointer ${
                    isSelected
                      ? 'text-white font-medium hover:bg-[#162740]'
                      : 'text-slate-300 hover:bg-[#162740] hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-all ${
                      isSelected
                        ? 'bg-gradient-to-b from-[#38a7f4] to-[#2291ea] border-transparent text-slate-950 shadow-sm shadow-cyan-500/20'
                        : 'bg-[#101e31] border-[#243856]'
                    }`}>
                      {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                    </div>
                    <span className="truncate">{opt.label}</span>
                  </div>
                  <input 
                    type="checkbox" 
                    className="hidden" 
                    checked={isSelected}
                    onChange={(e) => {
                      const newValues = e.target.checked 
                        ? [...values.filter(v => String(v) !== optKey), optKey] 
                        : values.filter(v => String(v) !== optKey);
                      onChange(newValues);
                    }}
                  />
                </label>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
