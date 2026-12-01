/**
 * LoadingState — Clean, minimal Atlas loading indicator.
 * @param {string} text — Text to display below spinner (default 'Loading data...')
 * @param {string} className — Container class overrides
 * @param {boolean} fullScreen — If true, render absolute inset overlay like Dashboard
 */
function AtlasLoaderCore({ text }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4">
      <div className="relative w-10 h-10">
        <div className="absolute inset-0 rounded-full border-2 border-cyan-500/15" />
        <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-cyan-400 border-r-sky-400/50 animate-spin drop-shadow-[0_0_8px_rgba(34,211,238,0.35)]" />
      </div>
      {text && (
        <p className="text-xs sm:text-sm font-medium text-slate-400">
          {text}
        </p>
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
