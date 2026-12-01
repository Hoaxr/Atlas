import { motion } from 'framer-motion';
import { AtlasSymbol } from '../common/AtlasLogo';

/**
 * LoadingState — Signature Atlas orbital emblem loading indicator.
 * @param {string} text — Text to display below spinner (default 'Loading data...')
 * @param {string} className — Container class overrides
 * @param {boolean} fullScreen — If true, render absolute inset overlay like Dashboard
 */
function AtlasLoaderCore({ text }) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 px-4">
      <div className="relative flex items-center justify-center w-20 h-20">
        <div className="absolute inset-1 rounded-full bg-gradient-to-tr from-cyan-500/25 to-blue-600/20 blur-xl animate-pulse" />
        <svg
          viewBox="0 0 80 80"
          className="w-20 h-20 animate-spin"
          style={{ animationDuration: '1.15s' }}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="atlasOrbitalGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="55%" stopColor="#06b6d4" />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
            </linearGradient>
          </defs>
          <circle
            cx="40"
            cy="40"
            r="34"
            fill="none"
            stroke="rgba(56, 189, 248, 0.12)"
            strokeWidth="2.5"
          />
          <circle
            cx="40"
            cy="40"
            r="34"
            fill="none"
            stroke="url(#atlasOrbitalGrad)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="145 70"
          />
        </svg>
        <div
          className="absolute w-12 h-12 rounded-full border border-sky-400/20 border-t-sky-300/60 animate-spin"
          style={{ animationDirection: 'reverse', animationDuration: '1.8s' }}
        />
        <motion.div
          animate={{ scale: [0.96, 1.04, 0.96] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute flex items-center justify-center"
        >
          <AtlasSymbol className="w-7 h-7 drop-shadow-[0_0_10px_rgba(56,189,248,0.45)]" />
        </motion.div>
      </div>
      {text && (
        <div className="flex flex-col items-center gap-1.5">
          <p className="text-xs sm:text-sm font-semibold tracking-wide text-slate-700 dark:text-slate-200">
            {text}
          </p>
          <div className="w-24 h-0.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: '200%' }}
              transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}
              className="w-1/2 h-full rounded-full bg-gradient-to-r from-transparent via-cyan-400 to-transparent"
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default function LoadingState({
  text = 'Loading data...',
  className = 'py-20 min-h-[40vh]',
  fullScreen = false,
}) {
  if (fullScreen) {
    return (
      <div className="absolute inset-0 z-30 bg-slate-50 dark:bg-[#0a1320] text-slate-400">
        <div className="sticky top-[38vh]">
          <AtlasLoaderCore text={text} />
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-center justify-center text-slate-400 ${className}`}>
      <AtlasLoaderCore text={text} />
    </div>
  );
}
