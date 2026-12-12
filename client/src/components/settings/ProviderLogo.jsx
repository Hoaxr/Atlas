import clsx from 'clsx';

const SIZE_CLASSES = {
  sm: 'h-8 w-8 rounded-lg p-1.5',
  md: 'h-10 w-10 rounded-xl p-2',
  lg: 'h-14 w-14 rounded-2xl p-3',
};

const PROVIDERS = {
  tmdb: {
    name: 'TMDB',
    bg: 'bg-[#032541] border-[#01b4e4]/35',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <defs>
          <linearGradient id="tmdb-g" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#90cea1" />
            <stop offset="100%" stopColor="#01b4e4" />
          </linearGradient>
        </defs>
        <rect x="2" y="4" width="20" height="5" rx="2.5" fill="url(#tmdb-g)" />
        <rect x="2" y="11" width="12" height="4" rx="2" fill="#01b4e4" />
        <rect x="16" y="11" width="6" height="4" rx="2" fill="#90cea1" />
        <rect x="2" y="17" width="16" height="3.5" rx="1.75" fill="url(#tmdb-g)" />
      </svg>
    ),
  },
  simkl: {
    name: 'Simkl',
    bg: 'bg-[#101824] border-sky-400/35',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M17.5 7.2c-1.4-1.3-3.4-2-5.6-2-3.7 0-6.4 2-6.4 4.8 0 2.7 2.2 3.9 5.9 4.5 2.4.4 3.4 1 3.4 2 0 1.2-1.4 2.1-3.3 2.1-1.9 0-3.6-.8-4.9-2.1l-2 2.4c1.6 1.6 4 2.5 6.8 2.5 4 0 6.7-2 6.7-5 0-2.8-2-4-6-4.7-2.4-.4-3.3-.9-3.3-1.9 0-1.1 1.2-1.8 3-1.8 1.6 0 3 .6 4.1 1.5l1.6-2.3Z"
          fill="#38bdf8"
        />
      </svg>
    ),
  },
  plex: {
    name: 'Plex',
    bg: 'bg-[#1c170b] border-[#e5a00d]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path d="M6.5 3h5.2L18 12l-6.3 9H6.5l6.3-9L6.5 3Z" fill="#e5a00d" />
      </svg>
    ),
  },
  jellyfin: {
    name: 'Jellyfin',
    bg: 'bg-[#18122b] border-[#aa5cc3]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <defs>
          <linearGradient id="jf-g" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#aa5cc3" />
            <stop offset="100%" stopColor="#00a4dc" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.5C9.4 2.5 2.5 14.9 3.8 17.5c1.3 2.6 15.1 2.6 16.4 0C21.5 14.9 14.6 2.5 12 2.5Zm0 6.2c1.2 0 4.2 5.4 3.6 6.6-.6 1.2-6.6 1.2-7.2 0-.6-1.2 2.4-6.6 3.6-6.6Z"
          fill="url(#jf-g)"
        />
      </svg>
    ),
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
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <circle cx="11" cy="11" r="6.5" fill="none" stroke="#ff7a1a" strokeWidth="2.5" />
        <path d="M16 16l4.5 4.5" stroke="#ff7a1a" strokeWidth="2.8" strokeLinecap="round" />
        <circle cx="11" cy="11" r="2.2" fill="#ffd166" />
      </svg>
    ),
  },
  jackett: {
    name: 'Jackett',
    bg: 'bg-[#121c29] border-[#38bdf8]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M7 4h4l1 2 1-2h4l3 4-2.5 3v9h-11v-9L4 8l3-4Z"
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M12 6v14" stroke="#7dd3fc" strokeWidth="1.6" strokeDasharray="2 2" />
      </svg>
    ),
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
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" fill="#2f80ed" opacity="0.2" stroke="#56a0ff" strokeWidth="1.5" />
        <path
          d="M9.5 9a2.8 2.8 0 1 0 0 5.6c.8 0 1.4-.3 1.9-.8V18h1.8V9.2h-1.8v.6c-.5-.5-1.1-.8-1.9-.8Zm5 0c-.8 0-1.4.3-1.9.8V6h-1.8v8.8h1.8v-.6c.5.5 1.1.8 1.9.8a2.8 2.8 0 1 0 0-5.6Z"
          fill="#7cb8ff"
        />
      </svg>
    ),
  },
  deluge: {
    name: 'Deluge',
    bg: 'bg-[#0e1a2b] border-[#4b8bbe]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M12 2.5S6 10.2 6 14.5a6 6 0 0 0 12 0C18 10.2 12 2.5 12 2.5Zm-2 13.8a3.2 3.2 0 0 1-1.2-3.6c.4.8 1.2 1.6 2.3 2 .9.3 1.7.1 2.4-.4-.4 1.5-1.9 2.5-3.5 2Z"
          fill="#5dade2"
        />
      </svg>
    ),
  },
  transmission: {
    name: 'Transmission',
    bg: 'bg-[#260e0e] border-[#d9383a]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <rect x="4" y="4" width="16" height="4" rx="1.5" fill="#ef4444" />
        <rect x="10.5" y="8" width="3" height="8" fill="#cbd5e1" />
        <path d="M6.5 14h11l-1.5 6H8l-1.5-6Z" fill="#94a3b8" />
      </svg>
    ),
  },
  rtorrent: {
    name: 'rTorrent',
    bg: 'bg-[#101f2e] border-[#38bdf8]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M7 18V6h5.5c2.7 0 4.5 1.5 4.5 3.9 0 1.8-1 3-2.6 3.5L17.5 18h-2.8l-2.7-4.2H9.5V18H7Zm2.5-6.2h2.8c1.3 0 2.1-.6 2.1-1.8 0-1.1-.8-1.8-2.1-1.8H9.5v3.6Z"
          fill="#38bdf8"
        />
      </svg>
    ),
  },
  nzbget: {
    name: 'NZBGet',
    bg: 'bg-[#0c2116] border-[#22c55e]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M12 3v11m0 0-4.5-4.5M12 14l4.5-4.5M5 18.5h14"
          stroke="#4ade80"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
    ),
  },
  sabnzbd: {
    name: 'SABnzbd',
    bg: 'bg-[#241c09] border-[#facc15]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path d="M5 17h14l-1.5-4.5h-11L5 17Z" fill="#facc15" />
        <path d="M12 3v8m0 0-3.5-3.5M12 11l3.5-3.5" stroke="#fde047" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </svg>
    ),
  },
  opensubtitles: {
    name: 'OpenSubtitles',
    bg: 'bg-[#0e1c2b] border-[#38bdf8]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="#38bdf8" strokeWidth="2" />
        <path d="M7 13h4m2 0h4M7 16h7" stroke="#bae6fd" strokeWidth="2" strokeLinecap="round" />
      </svg>
    ),
  },
  subdl: {
    name: 'SubDL',
    bg: 'bg-[#15182e] border-[#818cf8]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="#818cf8" strokeWidth="2" />
        <path d="M12 8.5v5m0 0-2.5-2.5M12 13.5l2.5-2.5M8 16.5h8" stroke="#c7d2fe" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </svg>
    ),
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
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M12.87 15.07l-2.54-2.51.03-.03A17.52 17.52 0 0014.07 6H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z"
          fill="#60a5fa"
        />
      </svg>
    ),
  },
  gemini: {
    name: 'Gemini AI',
    bg: 'bg-[#11192e] border-[#60a5fa]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <defs>
          <linearGradient id="gem-g" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#60a5fa" />
            <stop offset="100%" stopColor="#c084fc" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.5c.6 5.2 4.3 8.9 9.5 9.5-5.2.6-8.9 4.3-9.5 9.5-.6-5.2-4.3-8.9-9.5-9.5 5.2-.6 8.9-4.3 9.5-9.5Z"
          fill="url(#gem-g)"
        />
      </svg>
    ),
  },
  deepseek: {
    name: 'DeepSeek',
    bg: 'bg-[#0e182e] border-[#3b82f6]/40',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M19 13.5c0 3.6-3.1 6-7 6s-7-2.4-7-6c0-2.6 1.5-4.7 3.8-5.5-.2-1.8.8-3.6 2.6-4.2-.3 1.4.4 2.8 1.6 3.5 1.8-.3 3.5.3 4.6 1.6 1-.2 1.9.4 2.2 1.4-.9.4-1.4 1.3-1.2 2.2.3.3.4.6.4 1Z"
          fill="#60a5fa"
        />
      </svg>
    ),
  },
  claude: {
    name: 'Claude',
    bg: 'bg-[#26160e] border-[#d97757]/45',
    render: () => (
      <svg viewBox="0 0 24 24" className="w-full h-full" aria-hidden="true">
        <path
          d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"
          stroke="#e58a6b"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    ),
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
