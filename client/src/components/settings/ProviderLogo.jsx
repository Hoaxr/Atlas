import clsx from 'clsx';

const SIZE_CLASSES = {
  sm: 'h-8 w-8 rounded-lg p-1',
  md: 'h-10 w-10 rounded-xl p-1',
  lg: 'h-14 w-14 rounded-2xl p-1.5',
};

const PROVIDERS = {
  tmdb: {
    name: 'TMDB',
    bg: 'bg-[#032541] border-[#01b4e4]/35',
    render: () => <img src="/icons/tmdb.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  simkl: {
    name: 'Simkl',
    bg: 'bg-[#101824] border-sky-400/35',
    render: () => <img src="/icons/simkl.svg" alt="" className="w-full h-full object-contain rounded" aria-hidden="true" />,
  },
  plex: {
    name: 'Plex',
    bg: 'bg-[#1c170b] border-[#e5a00d]/40',
    render: () => <img src="/icons/plex.svg" alt="" className="w-full h-full object-contain rounded" aria-hidden="true" />,
  },
  jellyfin: {
    name: 'Jellyfin',
    bg: 'bg-[#18122b] border-[#aa5cc3]/40',
    render: () => <img src="/icons/jellyfin.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  emby: {
    name: 'Emby',
    bg: 'bg-[#0e2114] border-[#52b54b]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M12 2 5.8 8.2l1.8 1.8L3 14.6 7.4 19l1.8-1.8L12 20l6.2-6.2-1.8-1.8L21 7.4 16.6 3l-1.8 1.8L12 2Zm-1.8 6.8L16 12l-5.8 3.2V8.8Z"
          fill="#52b54b"
        />
      </svg>
    ),
  },
  discord: {
    name: 'Discord',
    bg: 'bg-[#161836] border-[#5865F2]/45',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M19.5 5.4A15.4 15.4 0 0 0 15.7 4c-.2.3-.4.8-.5 1.1a14.3 14.3 0 0 0-4.4 0C10.7 4.8 10.5 4.3 10.3 4a15.4 15.4 0 0 0-3.8 1.4C4.1 9.1 3.4 12.7 3.7 16.2a15.6 15.6 0 0 0 4.7 2.4c.4-.5.7-1.1 1-1.7-.5-.2-1-.5-1.5-.8l.4-.3c2.9 1.3 6 1.3 8.9 0l.4.3c-.5.3-1 .6-1.5.8.3.6.6 1.2 1 1.7a15.6 15.6 0 0 0 4.7-2.4c.4-4.1-.7-7.7-2.3-10.8ZM9.6 14c-.9 0-1.6-.8-1.6-1.8s.7-1.8 1.6-1.8c.9 0 1.6.8 1.6 1.8S10.5 14 9.6 14Zm4.8 0c-.9 0-1.6-.8-1.6-1.8s.7-1.8 1.6-1.8c.9 0 1.6.8 1.6 1.8s-.7 1.8-1.6 1.8Z"
          fill="#7289da"
        />
      </svg>
    ),
  },
  telegram: {
    name: 'Telegram',
    bg: 'bg-[#0b1f2e] border-[#26A5E4]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M20.6 4.4 3.4 11c-1.2.5-1.2 1.2-.2 1.5l4.4 1.4 10.2-6.4c.5-.3.9-.1.5.2l-8.2 7.4-.3 4.5c.5 0 .7-.2 1-.5l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3-14.2c.3-1.3-.5-1.9-1.9-1.4Z"
          fill="#26A5E4"
        />
      </svg>
    ),
  },
  pushover: {
    name: 'Pushover',
    bg: 'bg-[#0d1c2e] border-[#249df1]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M12 3c-4.5 0-7.5 2.7-7.5 6.4 0 2.1.9 3.7 2.4 4.7l.7-1.9c-.8-.6-1.2-1.5-1.2-2.6 0-2.5 2.1-4.5 5.4-4.5 3.1 0 5 1.6 5 4 0 2.5-1.9 4.2-4.8 4.2h-1.2L9.2 21h2.4l1.1-5.6h.3c3.9 0 6.5-2.6 6.5-6.2C19.5 5.3 16.5 3 12 3Z"
          fill="#249df1"
        />
      </svg>
    ),
  },
  prowlarr: {
    name: 'Prowlarr',
    bg: 'bg-[#21150c] border-[#e66000]/40',
    render: () => <img src="/icons/prowlarr.svg" alt="" className="w-full h-full object-contain rounded" aria-hidden="true" />,
  },
  jackett: {
    name: 'Jackett',
    bg: 'bg-[#121c29] border-[#38bdf8]/40',
    render: () => <img src="/icons/jackett-light.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  torznab: {
    name: 'Torznab',
    bg: 'bg-[#0e211b] border-[#10b981]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <circle cx="6" cy="18" r="2" fill="#34d399" />
        <path
          d="M5 12a7 7 0 0 1 7 7M5 6a13 13 0 0 1 13 13"
          fill="none"
          stroke="#10b981"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  newznab: {
    name: 'Newznab',
    bg: 'bg-[#1f162b] border-[#a855f7]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <rect x="4" y="5" width="16" height="14" rx="3" fill="none" stroke="#c084fc" strokeWidth="2" />
        <path d="M8 10h8M8 14h5" stroke="#e9d5ff" strokeWidth="2" strokeLinecap="round" />
      </svg>
    ),
  },
  qbittorrent: {
    name: 'qBittorrent',
    bg: 'bg-[#0c1c2e] border-[#2f80ed]/40',
    render: () => <img src="/icons/qbittorrent.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  deluge: {
    name: 'Deluge',
    bg: 'bg-[#0e1a2b] border-[#4b8bbe]/40',
    render: () => <img src="/icons/deluge.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  transmission: {
    name: 'Transmission',
    bg: 'bg-[#260e0e] border-[#d9383a]/40',
    render: () => <img src="/icons/transmission.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  nzbget: {
    name: 'NZBGet',
    bg: 'bg-[#0c2116] border-[#22c55e]/40',
    render: () => <img src="/icons/nzbget.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  sabnzbd: {
    name: 'SABnzbd',
    bg: 'bg-[#241c09] border-[#facc15]/40',
    render: () => <img src="/icons/sabnzb.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  opensubtitles: {
    name: 'OpenSubtitles',
    bg: 'bg-[#0e1c2b] border-[#38bdf8]/40',
    render: () => <img src="/icons/opensubtitles.png" alt="" className="w-full h-full object-contain rounded" aria-hidden="true" />,
  },
  subdl: {
    name: 'SubDL',
    bg: 'bg-[#15182e] border-[#818cf8]/40',
    render: () => <img src="/icons/subdl.png" alt="" className="w-full h-full object-contain rounded" aria-hidden="true" />,
  },
  subsource: {
    name: 'SubSource',
    bg: 'bg-[#0d2224] border-[#2dd4bf]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="#2dd4bf" strokeWidth="2" />
        <path d="M8.5 10.5 6.5 12l2 1.5M15.5 10.5l2 1.5-2 1.5M13 9.5l-2 5" stroke="#99f6e4" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </svg>
    ),
  },
  googleTranslate: {
    name: 'Google Translate',
    bg: 'bg-[#101c33] border-[#4285f4]/40',
    render: () => <img src="/icons/google.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  gemini: {
    name: 'Gemini AI',
    bg: 'bg-[#11192e] border-[#60a5fa]/40',
    render: () => <img src="/icons/gemini.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  deepseek: {
    name: 'DeepSeek',
    bg: 'bg-[#0e182e] border-[#3b82f6]/40',
    render: () => <img src="/icons/deepseek.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
  claude: {
    name: 'Claude',
    bg: 'bg-[#26160e] border-[#d97757]/45',
    render: () => <img src="/icons/claude.svg" alt="" className="w-full h-full object-contain" aria-hidden="true" />,
  },
};

export default function ProviderLogo({ id, size = 'md', className = '' }) {
  const provider = PROVIDERS[id];
  const label = provider?.name || id || 'Service';

  return (
    <span
      title={label}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center border shadow-inner',
        SIZE_CLASSES[size] || SIZE_CLASSES.md,
        provider?.bg || 'bg-[#0b111a] border-[#1c2d46]',
        className
      )}
    >
      {provider ? (
        provider.render()
      ) : (
        <span className="text-[11px] font-bold uppercase text-cyan-300">
          {String(label).slice(0, 2)}
        </span>
      )}
    </span>
  );
}
