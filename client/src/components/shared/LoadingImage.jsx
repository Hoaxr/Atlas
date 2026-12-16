import { useState } from 'react';
import { Loader2 } from 'lucide-react';

export default function LoadingImage({ src, onLoad, onError, className = '', ...props }) {
  const [loadedSrc, setLoadedSrc] = useState(null);
  const [failedSrc, setFailedSrc] = useState(null);
  const isLoading = Boolean(src) && loadedSrc !== src && failedSrc !== src;

  return (
    <>
      <img
        {...props}
        src={src}
        className={`${className} ${isLoading ? 'opacity-0' : 'opacity-100'}`.trim()}
        onLoad={(event) => {
          setLoadedSrc(src);
          onLoad?.(event);
        }}
        onError={(event) => {
          setFailedSrc(src);
          onError?.(event);
        }}
      />
      {isLoading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-800 pointer-events-none" aria-hidden="true">
          <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
        </div>
      )}
    </>
  );
}
