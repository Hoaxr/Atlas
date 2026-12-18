import { createPortal } from 'react-dom';
import { X, ExternalLink } from 'lucide-react';
import { useEffect } from 'react';
import { isNativeApp, withServerUrl } from '../lib/serverUrl';

export default function TrailerModal({ trailerKey, onClose }) {
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  if (!trailerKey) return null;

  // Capacitor webviews run on capacitor://localhost (iOS) or http://localhost
  // (Android); YouTube rejects those origins with error 153 because no valid
  // HTTP(S) Referer can be sent. Route the embed through the Atlas server.
  const embedSrc = isNativeApp()
    ? withServerUrl(`/api/trailer/embed/${encodeURIComponent(trailerKey)}`)
    : `https://www.youtube.com/embed/${trailerKey}?autoplay=1&playsinline=1&rel=0&origin=${window.location.origin}`;
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(trailerKey)}`;

  return createPortal(
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-md" 
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="relative w-full max-w-5xl" role="dialog" aria-modal="true" aria-label="Movie trailer" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-end mb-3">
          <button 
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            className="text-slate-400 hover:text-white transition-colors bg-slate-900 border border-slate-800 p-2 rounded-lg hover:bg-slate-800 cursor-pointer"
            aria-label="Close trailer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="aspect-video bg-black rounded-xl overflow-hidden shadow-2xl border border-slate-800">
          <iframe
            src={embedSrc}
            title="YouTube video player"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
            className="w-full h-full border-0"
          ></iframe>
        </div>
        <div className="flex justify-end mt-2">
          <a
            href={watchUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Watch on YouTube
          </a>
        </div>
      </div>
    </div>,
    document.body
  );
}
