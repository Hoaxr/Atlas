import { useEffect, useRef, useState } from 'react';
import {
  Network,
  Bell,
  Search,
  Download,
  Languages,
  Bot,
  Plus,
  Edit,
  Trash2,
  Zap,
  Loader2,
  ExternalLink,
  Wand2,
  FolderSync,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import api from '../../lib/api';
import { customAlert, customConfirm } from '../../utils/alerts';
import { invalidateSettingsCache } from '../../lib/useSettings';
import PasswordInput from '../../components/shared/PasswordInput';
import Button from '../../components/shared/Button';
import ModalShell from '../../components/shared/ModalShell';
import ToggleRow from '../../components/shared/ToggleRow';
import ProviderLogo from '../../components/settings/ProviderLogo';
import ServicePickerModal from '../../components/settings/ServicePickerModal';
import LanguagePills, { SEARCH_LANGUAGE_OPTIONS, TARGET_LANGUAGE_OPTIONS } from '../../components/settings/LanguagePills';
import {
  SettingsSection,
  SettingRow,
  SettingsBadge,
  SettingsEmptyState,
  SettingsLabel,
  SettingsHelper,
  AdvancedSection,
  INPUT_CLASS,
} from '../../components/settings/layout';

const CLIENT_TYPES = [
  { id: 'qbittorrent', name: 'qBittorrent', port: 8080, description: 'Popular open-source BitTorrent client.' },
  { id: 'deluge', name: 'Deluge', port: 8112, description: 'Lightweight, plugin-friendly BitTorrent client.' },
  { id: 'transmission', name: 'Transmission', port: 9091, description: 'Fast, minimal BitTorrent client.' },
  { id: 'nzbget', name: 'NZBGet', port: 6789, description: 'Efficient C++ Usenet downloader.' },
  { id: 'sabnzbd', name: 'SABnzbd', port: 8080, description: 'Automated Usenet binary newsreader.' },
];
const CLIENT_MAP = Object.fromEntries(CLIENT_TYPES.map((c) => [c.id, c]));

const MEDIA_OPTIONS = [
  { id: 'tmdb', name: 'TMDB', description: 'Movies & TV metadata, posters, and release dates.' },
  { id: 'simkl', name: 'Simkl', description: 'Two-way watch history and progress sync.' },
  { id: 'plex', name: 'Plex', description: 'Media server playback tracking and user import.' },
  { id: 'jellyfin', name: 'Jellyfin', description: 'Open-source media server playback tracking.' },
  { id: 'emby', name: 'Emby', description: 'Media server playback tracking and user import.' },
];

const NOTIFICATION_OPTIONS = [
  { id: 'discord', name: 'Discord', description: 'Send alerts to a Discord channel via webhook.' },
  { id: 'telegram', name: 'Telegram', description: 'Send alerts through a Telegram bot.' },
  { id: 'pushover', name: 'Pushover', description: 'Mobile push notifications via Pushover.' },
];

const INDEXER_OPTIONS = [
  { id: 'prowlarr', name: 'Prowlarr', description: 'Aggregate search across all Prowlarr indexers.' },
  { id: 'jackett', name: 'Jackett', description: 'Torznab proxy feed from Jackett.' },
  { id: 'torznab', name: 'Torznab', description: 'Direct torrent indexer feed.' },
  { id: 'newznab', name: 'Newznab', description: 'Direct Usenet indexer feed.' },
];
const INDEXER_MAP = Object.fromEntries(INDEXER_OPTIONS.map((i) => [i.id, i]));

const SUBTITLE_OPTIONS = [
  {
    id: 'opensubtitles',
    name: 'OpenSubtitles',
    description: 'Free: 20 downloads/day (VIP: 1,000/day).',
    keyField: 'osApiKey',
    link: 'https://opensubtitles.com',
  },
  {
    id: 'subdl',
    name: 'SubDL',
    description: 'Free: 2,000 requests/day.',
    keyField: 'subdlApiKey',
    link: 'https://subdl.com/panel/login',
  },
  {
    id: 'subsource',
    name: 'SubSource',
    description: 'Free: 7,200 requests/day.',
    keyField: 'subsourceApiKey',
    link: 'https://subsource.net/dashboard/profile',
  },
];
const SUBTITLE_MAP = Object.fromEntries(SUBTITLE_OPTIONS.map((p) => [p.id, p]));

const AI_OPTIONS = [
  {
    id: 'gemini',
    name: 'Gemini AI',
    description: 'Google Gemini API for fast subtitle translation.',
    keyField: 'geminiApiKey',
    link: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    description: 'Cost-effective AI subtitle translation.',
    keyField: 'deepseekApiKey',
    link: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'claude',
    name: 'Claude',
    description: 'Anthropic Claude API for natural subtitle translation.',
    keyField: 'claudeApiKey',
    link: 'https://console.anthropic.com/settings/keys',
  },
];
const AI_MAP = Object.fromEntries(AI_OPTIONS.map((p) => [p.id, p]));

const CORE_TRIGGERS = [
  { key: 'notifyOnGrab', title: 'Notify on Grab', description: 'When a release is sent to a download client' },
  { key: 'notifyOnDownload', title: 'Notify on Download Complete', description: 'When a download finishes and is imported' },
  { key: 'notifyOnUpgrade', title: 'Notify on Media Upgrade', description: 'When existing media is replaced with higher quality' },
  { key: 'notifyOnDownloadFailed', title: 'Notify on Download Failure', description: 'When a download or import encounters an error' },
  { key: 'notifyOnRequest', title: 'Notify on New Request', description: 'When a user submits a new media request' },
  { key: 'notifyOnRequestAvailable', title: 'Notify on Request Available', description: 'When a requested title becomes available' },
];

const ADVANCED_TRIGGERS = [
  { key: 'notifyOnPlaybackStart', title: 'Notify on Playback Start', description: 'When media starts playing on a server' },
  { key: 'notifyOnPlaybackStop', title: 'Notify on Playback Finished', description: 'When a viewer finishes or stops playing a title' },
  { key: 'notifyOnRequestStatus', title: 'Notify on Request Status Change', description: 'When a request is approved or declined' },
  { key: 'notifyOnQuarantine', title: 'Notify on Malware Quarantine', description: 'When a suspicious download is blocked' },
  { key: 'notifyOnSubtitle', title: 'Notify on Subtitle Download', description: 'When subtitles are downloaded or translated' },
  { key: 'notifyOnLowDiskSpace', title: 'Notify on Low Disk Space', description: 'When storage drops below threshold' },
  { key: 'notifyOnBackup', title: 'Notify on Backup', description: 'When an automated backup completes' },
  { key: 'notifyOnHealthIssue', title: 'Notify on Health Issue', description: 'When a system health check reports an error' },
  { key: 'notifyOnTaskRun', title: 'Notify on Scheduled Task', description: 'When background automation tasks finish' },
  { key: 'notifyOnFailedLogin', title: 'Notify on Failed Login', description: 'When an invalid login attempt is detected' },
];

const parseEndpoint = (raw, fallbackPort) => {
  const value = String(raw || '').trim();
  if (!value) return { host: '', port: fallbackPort };
  const withScheme = /^https?:\/\//i.test(value) ? value : `http://${value}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return { host: '', port: fallbackPort };
    const port = Number.parseInt(url.port, 10);
    return {
      host: `${url.protocol}//${url.hostname}`,
      port: Number.isInteger(port) && port > 0 ? port : fallbackPort,
    };
  } catch {
    return { host: '', port: fallbackPort };
  }
};

function ModalActionCard({ ready, readyTitle, pendingTitle, readyDesc, pendingDesc, children }) {
  return (
    <div className="rounded-xl border border-white/10 bg-[#0b111a]/75 p-3 space-y-2.5">
      <div className="flex items-start gap-2">
        <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${ready ? 'bg-emerald-400' : 'bg-amber-400'}`} />
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-200">{ready ? readyTitle : pendingTitle}</div>
          <p className="text-[11px] text-slate-400 mt-0.5">{ready ? readyDesc : pendingDesc}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export default function ServicesPage({
  settings,
  setSettings,
  clients = [],
  indexers = [],
  clientStatuses = {},
  handleAddEntity,
  handleDeleteEntity,
  fetchSettings,
  keyStatuses = {},
  simklDeviceCode,
  simklUserCode,
  simklVerificationUrl,
  simklPolling,
  connectSimkl,
  initialSection,
  onPersisted,
}) {
  const mountedRef = useRef(true);
  const plexPollRef = useRef(0);
  const plexWindowRef = useRef(null);

  const [picker, setPicker] = useState(null); // 'media' | 'notifications' | 'clients' | 'subtitles' | 'ai' | null
  const [activeModal, setActiveModal] = useState(null); // { kind, id } | null
  const [draft, setDraft] = useState({});
  const [modalSaving, setModalSaving] = useState(false);

  const [testing, setTesting] = useState({});
  const [testResults, setTestResults] = useState({});
  const [simklPulling, setSimklPulling] = useState(false);
  const [plexOAuth, setPlexOAuth] = useState({ loading: false, polling: false, code: null });

  const [downloadsRoot, setDownloadsRoot] = useState(null);
  const [activeMapping, setActiveMapping] = useState(null);
  const [detectingMapping, setDetectingMapping] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      plexPollRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!initialSection || Array.isArray(initialSection)) return;
    const el = document.getElementById(`section-${initialSection}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [initialSection]);

  useEffect(() => {
    let cancelled = false;
    api.get('/settings/clients/mapping-status')
      .then((res) => {
        if (cancelled) return;
        setDownloadsRoot(res.data?.data?.downloadsRoot || null);
        setActiveMapping(res.data?.data?.mapping || null);
      })
      .catch(() => { });
    return () => { cancelled = true; };
  }, []);

  const setTestState = (id, isBusy, result) => {
    setTesting((prev) => ({ ...prev, [id]: isBusy }));
    if (result !== undefined) {
      setTestResults((prev) => ({ ...prev, [id]: result }));
    }
  };

  const persistFields = async (patch, successMessage = 'Saved!') => {
    setModalSaving(true);
    try {
      await api.post('/settings', patch);
      setSettings((prev) => ({ ...prev, ...patch }));
      onPersisted?.(patch);
      invalidateSettingsCache();
      customAlert(successMessage, 'success');
      return true;
    } catch (err) {
      customAlert(err.response?.data?.message || 'Failed to save settings.', 'error');
      return false;
    } finally {
      setModalSaving(false);
    }
  };

  const getDisconnectPatch = (kind, id) => {
    if (kind === 'subtitle' && SUBTITLE_MAP[id]) return { [SUBTITLE_MAP[id].keyField]: '' };
    if (kind === 'ai' && AI_MAP[id]) return { [AI_MAP[id].keyField]: '' };
    const map = {
      tmdb: { tmdbApiKey: '' },
      simkl: { simklClientId: '', simklClientSecret: '', simklAccessToken: '', simklWatchedSync: false },
      plex: { plexUrl: '', plexToken: '' },
      jellyfin: { jellyfinUrl: '', jellyfinApiKey: '' },
      emby: { embyUrl: '', embyApiKey: '' },
      discord: { discordWebhookUrl: '' },
      telegram: { telegramBotToken: '', telegramChatId: '' },
      pushover: { pushoverAppToken: '', pushoverUserKey: '' },
      prowlarr: { prowlarrUrl: '', prowlarrApiKey: '' },
    };
    const base = map[id] || {};
    if (kind === 'notifications' && connectedNotifications.filter((n) => n.id !== id).length === 0) {
      const resetTriggers = Object.fromEntries([...CORE_TRIGGERS, ...ADVANCED_TRIGGERS].map((t) => [t.key, false]));
      return { ...base, ...resetTriggers };
    }
    return base;
  };

  const disconnectService = async (kind, id, label) => {
    if (!(await customConfirm(`Remove ${label}?`))) return false;
    return persistFields(getDisconnectPatch(kind, id), `${label} removed.`);
  };

  /* ── Openers ── */
  const openServiceModal = (kind, id) => {
    setPicker(null);
    if (kind === 'media') {
      if (id === 'tmdb') setDraft({ tmdbApiKey: settings.tmdbApiKey || '' });
      if (id === 'simkl') {
        setDraft({
          simklClientId: settings.simklClientId || '',
          simklClientSecret: settings.simklClientSecret || '',
          simklWatchedSync: Boolean(settings.simklWatchedSync),
        });
      }
      if (id === 'plex') setDraft({ plexUrl: settings.plexUrl || '', plexToken: settings.plexToken || '' });
      if (id === 'jellyfin') setDraft({ jellyfinUrl: settings.jellyfinUrl || '', jellyfinApiKey: settings.jellyfinApiKey || '' });
      if (id === 'emby') setDraft({ embyUrl: settings.embyUrl || '', embyApiKey: settings.embyApiKey || '' });
    } else if (kind === 'notifications') {
      if (id === 'discord') setDraft({ discordWebhookUrl: settings.discordWebhookUrl || '' });
      if (id === 'telegram') setDraft({ telegramBotToken: settings.telegramBotToken || '', telegramChatId: settings.telegramChatId || '' });
      if (id === 'pushover') setDraft({ pushoverAppToken: settings.pushoverAppToken || '', pushoverUserKey: settings.pushoverUserKey || '' });
    } else if (kind === 'prowlarr') {
      setDraft({ prowlarrUrl: settings.prowlarrUrl || '', prowlarrApiKey: settings.prowlarrApiKey || '' });
    } else if (kind === 'indexer') {
      if (typeof id === 'object' && id !== null) {
        setDraft({ id: id.id, type: id.type, name: id.name, url: id.url, apiKey: id.api_key || '' });
        setActiveModal({ kind: 'indexer', id: id.type });
        return;
      }
      const def = INDEXER_MAP[id] || INDEXER_OPTIONS[1];
      setDraft({ type: def.id, name: def.name, url: '', apiKey: '' });
    } else if (kind === 'client') {
      if (typeof id === 'object' && id !== null) {
        const endpoint = id.port && !String(id.host || '').includes(`:${id.port}`)
          ? `${id.host}:${id.port}`
          : (id.host || '');
        setDraft({
          id: id.id,
          type: id.type,
          name: id.name || '',
          endpoint,
          username: id.username || '',
          password: '',
        });
        setActiveModal({ kind: 'client', id: id.type });
        return;
      }
      const def = CLIENT_MAP[id] || CLIENT_TYPES[0];
      setDraft({ type: def.id, name: def.name, endpoint: '', username: '', password: '' });
    } else if (kind === 'subtitle') {
      const p = SUBTITLE_MAP[id];
      setDraft({ apiKey: settings[p.keyField] || '' });
    } else if (kind === 'ai') {
      const p = AI_MAP[id];
      setDraft({
        apiKey: settings[p.keyField] || '',
        makeActive: (settings.translationProvider || 'gemini') === id || !settings.translationProvider,
      });
    }
    setActiveModal({ kind, id });
  };

  /* ── Tests ── */
  const testServiceKey = async (serviceId, apiKey) => {
    setTestState(serviceId, true);
    try {
      const res = await api.post('/settings/service/test', { service: serviceId, apiKey });
      const ok = res.data?.status === 'success';
      const warning = res.data?.status === 'warning';
      setTestState(serviceId, false, {
        tone: warning ? 'warning' : ok ? 'success' : 'danger',
        label: warning ? 'Quota' : 'Connected',
        message: res.data?.message,
      });
      customAlert(res.data?.message || `${serviceId} connected!`, 'success');
    } catch (err) {
      const msg = err.response?.data?.message || 'Connection test failed';
      setTestState(serviceId, false, { tone: 'danger', label: 'Error', message: msg });
      customAlert(msg, 'error');
    }
  };

  const testMediaServer = async (type, url, apiKey) => {
    setTestState(type, true);
    try {
      const res = await api.post('/settings/media-server/test', { type, url, apiKey });
      setTestState(type, false, { tone: 'success', label: 'Connected', message: res.data?.message });
      customAlert(res.data?.message || `${type} connected!`, 'success');
    } catch (err) {
      const msg = err.response?.data?.message || `Failed to connect to ${type}`;
      setTestState(type, false, { tone: 'danger', label: 'Error', message: msg });
      customAlert(msg, 'error');
    }
  };

  const testNotification = async (channel, payload) => {
    setTestState(channel, true);
    try {
      const res = await api.post(`/settings/notifications/${channel}/test`, payload);
      setTestState(channel, false, { tone: 'success', label: 'Connected', message: res.data?.message });
      customAlert(res.data?.message || 'Test alert sent!', 'success');
    } catch (err) {
      const msg = err.response?.data?.message || 'Notification test failed';
      setTestState(channel, false, { tone: 'danger', label: 'Error', message: msg });
      customAlert(msg, 'error');
    }
  };

  const testProwlarr = async (url, apiKey) => {
    if (!url || !apiKey) {
      customAlert('Prowlarr URL and API Key are required.', 'error');
      return;
    }
    setTestState('prowlarr', true);
    try {
      const res = await api.post('/settings/prowlarr/test', { url, apiKey });
      setTestState('prowlarr', false, { tone: 'success', label: 'Connected', message: res.data?.message });
      customAlert(res.data?.message || 'Prowlarr connected!', 'success');
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to connect to Prowlarr';
      setTestState('prowlarr', false, { tone: 'danger', label: 'Error', message: msg });
      customAlert(msg, 'error');
    }
  };

  const testDownloadClient = async (testKey, { id, host, port, username, password, type }) => {
    if (!host) {
      customAlert('Host & Port are required.', 'error');
      return;
    }
    setTestState(testKey, true);
    try {
      const res = await api.post('/settings/clients/test', { id, host, port, username, password, type });
      const ok = res.data?.status === 'success';
      setTestState(testKey, false, {
        tone: ok ? 'success' : 'danger',
        label: ok ? 'Online' : 'Offline',
        message: res.data?.message,
      });
      customAlert(res.data?.message || (ok ? 'Client connected!' : 'Connection test failed'), ok ? 'success' : 'error');
    } catch (err) {
      const msg = err.response?.data?.message || 'Connection test failed';
      setTestState(testKey, false, { tone: 'danger', label: 'Offline', message: msg });
      customAlert(msg, 'error');
    }
  };

  const testDirectIndexer = async (key, payload) => {
    if (!payload?.url) {
      customAlert('Indexer URL is required.', 'error');
      return;
    }
    setTestState(key, true);
    try {
      const res = await api.post('/settings/indexers/test', payload);
      setTestState(key, false, { tone: 'success', label: 'Connected', message: res.data?.message });
      customAlert(res.data?.message || 'Connected to indexer!', 'success');
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to connect to indexer';
      setTestState(key, false, { tone: 'danger', label: 'Error', message: msg });
      customAlert(msg, 'error');
    }
  };

  const startPlexOAuth = async () => {
    setPlexOAuth({ loading: true, polling: false, code: null });
    try {
      const res = await api.post('/settings/plex/pin');
      const { pinId, code, authUrl } = res.data?.data || {};
      if (!pinId || !authUrl) throw new Error('Invalid Plex PIN response');
      plexWindowRef.current = window.open(authUrl, 'plexAuth', 'width=600,height=700');
      setPlexOAuth({ loading: false, polling: true, code });
      const runId = ++plexPollRef.current;
      let attempts = 0;

      const poll = async () => {
        if (!mountedRef.current || plexPollRef.current !== runId) return;
        attempts++;
        try {
          const check = await api.get(`/settings/plex/pin/${pinId}`);
          if (check.data?.data?.authorized && check.data?.data?.authToken) {
            const { authToken, plexUrl } = check.data.data;
            setDraft((prev) => ({
              ...prev,
              plexToken: authToken,
              ...(plexUrl && !prev.plexUrl ? { plexUrl } : {}),
            }));
            setPlexOAuth({ loading: false, polling: false, code: null });
            try { plexWindowRef.current?.close(); } catch { /* ignore */ }
            customAlert('Plex token received! Click Save to apply.', 'success');
            return;
          }
        } catch { /* retry */ }
        if (attempts < 60 && mountedRef.current && plexPollRef.current === runId) {
          setTimeout(poll, 2000);
        } else if (mountedRef.current && plexPollRef.current === runId) {
          setPlexOAuth({ loading: false, polling: false, code: null });
        }
      };
      setTimeout(poll, 2000);
    } catch (err) {
      setPlexOAuth({ loading: false, polling: false, code: null });
      customAlert(err.response?.data?.message || 'Failed to start Plex sign-in', 'error');
    }
  };

  /* ── Connected lists ── */
  const connectedMedia = [
    settings.tmdbApiKey && {
      id: 'tmdb',
      name: 'TMDB',
      summary: 'API key configured',
      badge: testResults.tmdb || (keyStatuses.tmdb?.status === 'error' ? { tone: 'danger', label: 'Error' } : { tone: 'success', label: 'Connected' }),
      onTest: () => testServiceKey('tmdb', settings.tmdbApiKey),
    },
    (settings.simklAccessToken || (settings.simklClientId && settings.simklClientSecret)) && {
      id: 'simkl',
      name: 'Simkl',
      summary: settings.simklAccessToken ? 'Account linked' : 'Client credentials set (needs authorization)',
      badge: testResults.simkl || (settings.simklAccessToken ? { tone: 'success', label: 'Connected' } : { tone: 'warning', label: 'Needs Auth' }),
      onTest: () => testServiceKey('simkl', settings.simklClientId),
    },
    settings.plexUrl && settings.plexToken && {
      id: 'plex',
      name: 'Plex',
      summary: 'Token configured',
      badge: testResults.plex || { tone: 'success', label: 'Configured' },
      onTest: () => testMediaServer('plex', settings.plexUrl, settings.plexToken),
    },
    settings.jellyfinUrl && settings.jellyfinApiKey && {
      id: 'jellyfin',
      name: 'Jellyfin',
      summary: 'API key configured',
      badge: testResults.jellyfin || { tone: 'success', label: 'Configured' },
      onTest: () => testMediaServer('jellyfin', settings.jellyfinUrl, settings.jellyfinApiKey),
    },
    settings.embyUrl && settings.embyApiKey && {
      id: 'emby',
      name: 'Emby',
      summary: 'API key configured',
      badge: testResults.emby || { tone: 'success', label: 'Configured' },
      onTest: () => testMediaServer('emby', settings.embyUrl, settings.embyApiKey),
    },
  ].filter(Boolean);

  const connectedNotifications = [
    settings.discordWebhookUrl && {
      id: 'discord',
      name: 'Discord',
      summary: 'Webhook configured',
      badge: testResults.discord || { tone: 'success', label: 'Configured' },
      onTest: () => testNotification('discord', { webhookUrl: settings.discordWebhookUrl }),
    },
    settings.telegramBotToken && settings.telegramChatId && {
      id: 'telegram',
      name: 'Telegram',
      summary: `Chat ID ${settings.telegramChatId}`,
      badge: testResults.telegram || { tone: 'success', label: 'Configured' },
      onTest: () => testNotification('telegram', { botToken: settings.telegramBotToken, chatId: settings.telegramChatId }),
    },
    settings.pushoverAppToken && settings.pushoverUserKey && {
      id: 'pushover',
      name: 'Pushover',
      summary: 'App token & user key set',
      badge: testResults.pushover || { tone: 'success', label: 'Configured' },
      onTest: () => testNotification('pushover', { appToken: settings.pushoverAppToken, userKey: settings.pushoverUserKey }),
    },
  ].filter(Boolean);

  const prowlarrConfigured = Boolean(settings.prowlarrUrl && settings.prowlarrApiKey);

  const connectedSubtitles = SUBTITLE_OPTIONS.filter((p) => Boolean(settings[p.keyField]));
  const connectedAi = AI_OPTIONS.filter((p) => Boolean(settings[p.keyField]));
  const mappingConfigured = Boolean(settings.downloadPathMapping?.[0] && settings.downloadPathMapping?.[1]);
  const showSection = (id) => (
    Array.isArray(initialSection)
      ? initialSection.includes(id)
      : initialSection
        ? initialSection === id
        : id !== 'notifications'
  );

  const handleToggle = (key) => {
    setSettings((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  /* ── Render ── */
  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 1. Media & Metadata */}
      {showSection('connections') && (
        <div id="section-connections">
          <SettingsSection
            title="Media & Metadata"
            icon={Network}
            description="Metadata providers, watch-history trackers, and media servers."
            actions={
              <Button variant="primary" size="sm" icon={Plus} onClick={() => setPicker('media')}>
                Add Service
              </Button>
            }
            divided
          >
            {connectedMedia.length === 0 ? (
              <div className="py-1">
                <SettingsEmptyState
                  icon={Network}
                  title="No media or metadata services connected"
                  description="Add TMDB for metadata, Simkl for watch sync, or Plex/Jellyfin/Emby for playback tracking."
                  action={
                    <Button variant="secondary" size="sm" icon={Plus} onClick={() => setPicker('media')}>
                      Add Service
                    </Button>
                  }
                />
              </div>
            ) : (
            connectedMedia.map((item) => (
            <div key={item.id}>
              <SettingRow
                title={item.name}
                description={item.summary}
                leading={<ProviderLogo id={item.id} size="sm" />}
                badge={<SettingsBadge tone={item.badge.tone}>{item.badge.label}</SettingsBadge>}
                compactActions
              >
                <Button
                  variant="secondary"
                  size="sm"
                  icon={testing[item.id] ? Loader2 : Zap}
                  loading={testing[item.id]}
                  aria-label={`Test ${item.name}`}
                  onClick={item.onTest}
                >
                  <span className="hidden sm:inline">Test</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Edit}
                  aria-label={`Edit ${item.name}`}
                  onClick={() => openServiceModal('media', item.id)}
                >
                  <span className="hidden sm:inline">Edit</span>
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  icon={Trash2}
                  aria-label={`Remove ${item.name}`}
                  onClick={() => disconnectService('media', item.id, item.name)}
                >
                  <span className="hidden sm:inline">Remove</span>
                </Button>
              </SettingRow>
              {item.id === 'simkl' && (
                <div className="relative pl-7 sm:pl-10 pb-2">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 sm:left-4 -top-1 h-[calc(50%+4px)] w-3.5 sm:w-6 border-l-2 border-b-2 border-[#1c2d46] rounded-bl-md"
                  />
                  <div className="px-3 py-2 rounded-lg bg-[#0b111a]/75 border border-white/10 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-200">Sync Watched History</div>
                      <div className="text-[11px] text-slate-400 truncate">Periodically pull watched movies and episodes from Simkl.</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(settings.simklWatchedSync)}
                      aria-label="Sync Watched History"
                      onClick={() => {
                        const next = !settings.simklWatchedSync;
                        persistFields(
                          { simklWatchedSync: next },
                          next ? 'Simkl watched sync enabled' : 'Simkl watched sync disabled'
                        );
                      }}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors duration-200 ${
                        settings.simklWatchedSync
                          ? 'bg-cyan-500/30 border-cyan-500/50'
                          : 'bg-[#101e31] border-[#1c2d46]'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full shadow transform transition-transform duration-200 mt-[2px] ${
                          settings.simklWatchedSync ? 'translate-x-4 bg-cyan-400' : 'translate-x-0.5 bg-slate-500'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}
            </div>
            ))
          )}
          </SettingsSection>
        </div>
      )}

      {/* 2. Notification Channels */}
      {showSection('notifications') && (
        <div id="section-notifications">
          <SettingsSection
            title="Notification Channels"
            icon={Bell}
            description="Alert channels and event triggers for grabs, imports, and system health."
            actions={
              <Button variant="primary" size="sm" icon={Plus} onClick={() => setPicker('notifications')}>
                Add Channel
              </Button>
            }
            divided
          >
            {connectedNotifications.length === 0 ? (
              <div className="py-1">
                <SettingsEmptyState
                  icon={Bell}
                  title="No notification channels connected"
                  description="Connect Discord, Telegram, or Pushover to receive Atlas alerts."
                />
              </div>
            ) : (
              connectedNotifications.map((item) => (
                <SettingRow
                  key={item.id}
                  title={item.name}
                  description={item.summary}
                  leading={<ProviderLogo id={item.id} size="sm" />}
                  badge={<SettingsBadge tone={item.badge.tone}>{item.badge.label}</SettingsBadge>}
                  compactActions
                >
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={testing[item.id] ? Loader2 : Zap}
                    loading={testing[item.id]}
                    aria-label={`Test ${item.name}`}
                    onClick={item.onTest}
                  >
                    <span className="hidden sm:inline">Test</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={Edit}
                    aria-label={`Edit ${item.name}`}
                    onClick={() => openServiceModal('notifications', item.id)}
                  >
                    <span className="hidden sm:inline">Edit</span>
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    icon={Trash2}
                    aria-label={`Remove ${item.name}`}
                    onClick={() => disconnectService('notifications', item.id, item.name)}
                  >
                    <span className="hidden sm:inline">Remove</span>
                  </Button>
                </SettingRow>
              ))
            )}

            <div className="pt-4 space-y-4">
              {connectedNotifications.length === 0 && (
                <div className="flex items-center gap-2.5 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-300">
                  <AlertCircle className="w-5 h-5 text-amber-400 shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-amber-200">No notification channel set</p>
                    <p className="text-xs text-amber-300/80">
                      Connect Discord, Telegram, or Pushover to enable triggers.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {CORE_TRIGGERS.map((t) => (
                  <ToggleRow
                    key={t.key}
                    variant="checkbox"
                    disabled={connectedNotifications.length === 0 && !settings[t.key]}
                    checked={Boolean(settings[t.key])}
                    onChange={() => handleToggle(t.key)}
                    title={t.title}
                    description={t.description}
                  />
                ))}
              </div>

              <AdvancedSection
                title="Advanced Notification Triggers"
                description="Playback, subtitle, disk space, backup, health, and security alerts."
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {ADVANCED_TRIGGERS.map((t) => (
                    <ToggleRow
                      key={t.key}
                      variant="checkbox"
                      disabled={connectedNotifications.length === 0 && !settings[t.key]}
                      checked={Boolean(settings[t.key])}
                      onChange={() => handleToggle(t.key)}
                      title={t.title}
                      description={t.description}
                    />
                  ))}
                </div>
              </AdvancedSection>
            </div>
          </SettingsSection>
        </div>
      )}

      {/* 3. Indexers */}
      {showSection('indexers') && (
        <div id="section-indexers">
          <SettingsSection
            title="Indexers"
            icon={Search}
            description="Prowlarr aggregate search, Jackett, Torznab, and Newznab feeds."
            actions={
              <Button variant="primary" size="sm" icon={Plus} onClick={() => setPicker('indexers')}>
                Add Indexer
              </Button>
            }
            divided
          >
            {!prowlarrConfigured && indexers.length === 0 ? (
              <div className="py-1">
                <SettingsEmptyState
                  icon={Search}
                  title="No indexers connected"
                  description="Connect Prowlarr or add a Jackett, Torznab, or Newznab feed."
                  action={
                    <Button variant="secondary" size="sm" icon={Plus} onClick={() => setPicker('indexers')}>
                      Add Indexer
                    </Button>
                  }
                />
              </div>
            ) : (
              <>
                {prowlarrConfigured && (
                  <SettingRow
                    title="Prowlarr"
                    description={settings.prowlarrUrl}
                    leading={<ProviderLogo id="prowlarr" size="sm" />}
                    badge={
                      <SettingsBadge tone={testResults.prowlarr?.tone || 'success'}>
                        {testResults.prowlarr?.label || 'Configured'}
                      </SettingsBadge>
                    }
                    compactActions
                  >
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={testing.prowlarr ? Loader2 : Zap}
                      loading={testing.prowlarr}
                      aria-label="Test Prowlarr"
                      onClick={() => testProwlarr(settings.prowlarrUrl, settings.prowlarrApiKey)}
                    >
                      <span className="hidden sm:inline">Test</span>
                    </Button>
                    <Button variant="secondary" size="sm" icon={Edit} aria-label="Edit Prowlarr" onClick={() => openServiceModal('prowlarr', 'prowlarr')}>
                      <span className="hidden sm:inline">Edit</span>
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      icon={Trash2}
                      aria-label="Remove Prowlarr"
                      onClick={async () => {
                        if (!(await customConfirm('Remove Prowlarr connection?'))) return;
                        await persistFields({ prowlarrUrl: '', prowlarrApiKey: '' }, 'Prowlarr removed.');
                      }}
                    >
                      <span className="hidden sm:inline">Remove</span>
                    </Button>
                  </SettingRow>
                )}

                {indexers.map((idx) => {
                  const testKey = `indexer-${idx.id}`;
                  const typeLabel = INDEXER_MAP[idx.type]?.name || idx.type;
                  return (
                    <SettingRow
                      key={idx.id}
                      title={idx.name}
                      description={`${typeLabel} · ${idx.url}`}
                      leading={<ProviderLogo id={idx.type} size="sm" />}
                      badge={
                        <SettingsBadge tone={testResults[testKey]?.tone || 'success'}>
                          {testResults[testKey]?.label || 'Configured'}
                        </SettingsBadge>
                      }
                      compactActions
                    >
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={testing[testKey] ? Loader2 : Zap}
                        loading={testing[testKey]}
                        aria-label={`Test ${idx.name}`}
                        onClick={() => testDirectIndexer(testKey, { id: idx.id, url: idx.url, apiKey: idx.api_key })}
                      >
                        <span className="hidden sm:inline">Test</span>
                      </Button>
                      <Button variant="secondary" size="sm" icon={Edit} aria-label={`Edit ${idx.name}`} onClick={() => openServiceModal('indexer', idx)}>
                        <span className="hidden sm:inline">Edit</span>
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        icon={Trash2}
                        aria-label={`Remove ${idx.name}`}
                        onClick={() => handleDeleteEntity?.('indexers', idx.id)}
                      >
                        <span className="hidden sm:inline">Remove</span>
                      </Button>
                    </SettingRow>
                  );
                })}
              </>
            )}
          </SettingsSection>
        </div>
      )}

      {/* 4. Download Clients */}
      {showSection('clients') && (
        <div id="section-clients">
          <SettingsSection
            title="Download Clients"
            icon={Download}
            description="Torrent and Usenet clients used for automated grabs and imports."
            actions={
              <Button variant="primary" size="sm" icon={Plus} onClick={() => setPicker('clients')}>
                Add Client
              </Button>
            }
            divided
          >
            {clients.length === 0 ? (
              <div className="py-1">
                <SettingsEmptyState
                  icon={Download}
                  title="No download clients connected"
                  description="Add qBittorrent, Transmission, Deluge, SABnzbd, or NZBGet."
                  action={
                    <Button variant="secondary" size="sm" icon={Plus} onClick={() => setPicker('clients')}>
                      Add Client
                    </Button>
                  }
                />
              </div>
            ) : (
              clients.map((c) => {
                const testKey = `client-${c.id}`;
                const status = clientStatuses?.[c.id];
                const live = status === 'live' || status === 'connected' || Boolean(status?.connected);
                const offline = status && !live;
                const badge = testResults[testKey] || {
                  tone: live ? 'success' : offline ? 'danger' : 'neutral',
                  label: live ? 'Online' : offline ? 'Offline' : 'Checking',
                };
                return (
                  <SettingRow
                    key={c.id}
                    title={c.name}
                    description={`${CLIENT_MAP[c.type]?.name || c.type} · ${c.host}:${c.port}`}
                    leading={<ProviderLogo id={c.type} size="sm" />}
                    badge={
                      <SettingsBadge tone={badge.tone}>
                        {badge.label}
                      </SettingsBadge>
                    }
                    compactActions
                  >
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={testing[testKey] ? Loader2 : Zap}
                      loading={testing[testKey]}
                      aria-label={`Test ${c.name}`}
                      onClick={() => testDownloadClient(testKey, {
                        id: c.id,
                        host: c.host,
                        port: c.port,
                        username: c.username,
                        type: c.type,
                      })}
                    >
                      <span className="hidden sm:inline">Test</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={Edit}
                      aria-label={`Edit ${c.name}`}
                      onClick={() => openServiceModal('client', c)}
                    >
                      <span className="hidden sm:inline">Edit</span>
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      icon={Trash2}
                      aria-label={`Remove ${c.name}`}
                      onClick={() => handleDeleteEntity?.('clients', c.id)}
                    >
                      <span className="hidden sm:inline">Remove</span>
                    </Button>
                  </SettingRow>
                );
              })
            )}

            <ToggleRow
              checked={Boolean(settings.removeCompletedDownloads)}
              onChange={() => handleToggle('removeCompletedDownloads')}
              title="Remove Completed Downloads"
              description="Automatically remove finished downloads from the client after import."
            />
            {settings.removeCompletedDownloads && (
              <ToggleRow
                checked={Boolean(settings.deleteTorrentFiles)}
                onChange={() => handleToggle('deleteTorrentFiles')}
                title="Delete Source Files on Removal"
                description="Also delete downloaded source files when removing from the client."
              />
            )}
            <ToggleRow
              checked={Boolean(settings.hideCompletedDownloads)}
              onChange={() => handleToggle('hideCompletedDownloads')}
              title="Hide Completed Downloads"
              description="Hide completed items from the Downloads activity view."
            />

            <div className="pt-3">
              <AdvancedSection
                title="Advanced Settings — Download Path Mapping"
                description="Translate remote container/client paths into local Atlas filesystem paths."
                defaultOpen={mappingConfigured}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    {activeMapping?.remote && activeMapping?.local
                      ? `Active: ${activeMapping.remote} → ${activeMapping.local}`
                      : downloadsRoot
                        ? `Detected downloads root: ${downloadsRoot}`
                        : 'No automatic mapping detected.'}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={Wand2}
                    loading={detectingMapping}
                    onClick={async () => {
                      setDetectingMapping(true);
                      try {
                        const res = await api.get('/settings/clients/detect-mapping');
                        if (res.data?.status === 'success' && res.data.data) {
                          const { remotePath, localPath } = res.data.data;
                          setSettings((prev) => ({ ...prev, downloadPathMapping: [remotePath, localPath] }));
                          customAlert('Path mapping detected!', 'success');
                        } else {
                          customAlert('Could not auto-detect a path mapping.', 'error');
                        }
                      } catch {
                        customAlert('Auto-detection failed.', 'error');
                      } finally {
                        setDetectingMapping(false);
                      }
                    }}
                  >
                    Auto-Detect
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <SettingsLabel title="Remote Path (Client)" icon={FolderSync} />
                    <input
                      type="text"
                      className={`${INPUT_CLASS} font-mono`}
                      placeholder="/downloads"
                      value={settings.downloadPathMapping?.[0] || ''}
                      onChange={(e) =>
                        setSettings((prev) => ({
                          ...prev,
                          downloadPathMapping: [e.target.value, prev.downloadPathMapping?.[1] || ''],
                        }))
                      }
                    />
                  </div>
                  <div>
                    <SettingsLabel title="Local Path (Atlas)" icon={FolderSync} />
                    <input
                      type="text"
                      className={`${INPUT_CLASS} font-mono`}
                      placeholder="/mnt/downloads"
                      value={settings.downloadPathMapping?.[1] || ''}
                      onChange={(e) =>
                        setSettings((prev) => ({
                          ...prev,
                          downloadPathMapping: [prev.downloadPathMapping?.[0] || '', e.target.value],
                        }))
                      }
                    />
                  </div>
                </div>
              </AdvancedSection>
            </div>
          </SettingsSection>
        </div>
      )}

      {/* 5. Subtitle Providers */}
      {showSection('subtitles') && (
        <div id="section-subtitles">
          <SettingsSection
            title="Subtitle Providers"
            icon={Languages}
            description="External subtitle databases and preferred search languages."
            actions={
              <Button variant="primary" size="sm" icon={Plus} onClick={() => setPicker('subtitles')}>
                Add Provider
              </Button>
            }
            divided
          >
            {connectedSubtitles.length === 0 ? (
              <div className="py-1">
                <SettingsEmptyState
                  icon={Languages}
                  title="No subtitle providers connected"
                  description="Add OpenSubtitles, SubDL, or SubSource to fetch subtitles automatically."
                  action={
                    <Button variant="secondary" size="sm" icon={Plus} onClick={() => setPicker('subtitles')}>
                      Add Provider
                    </Button>
                  }
                />
              </div>
            ) : (
              connectedSubtitles.map((p) => {
                const badge = testResults[p.id] || (
                  keyStatuses[p.id]?.status === 'connected'
                    ? { tone: 'success', label: 'Connected' }
                    : keyStatuses[p.id]?.status === 'warning'
                      ? { tone: 'warning', label: 'Quota' }
                      : keyStatuses[p.id]?.status === 'error'
                        ? { tone: 'danger', label: 'Error' }
                        : { tone: 'success', label: 'Configured' }
                );
                return (
                  <SettingRow
                    key={p.id}
                    title={p.name}
                    description={p.description}
                    leading={<ProviderLogo id={p.id} size="sm" />}
                    badge={<SettingsBadge tone={badge.tone}>{badge.label}</SettingsBadge>}
                    compactActions
                  >
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={testing[p.id] ? Loader2 : Zap}
                      loading={testing[p.id]}
                      aria-label={`Test ${p.name}`}
                      onClick={() => testServiceKey(p.id, settings[p.keyField])}
                    >
                      <span className="hidden sm:inline">Test</span>
                    </Button>
                    <Button variant="secondary" size="sm" icon={Edit} aria-label={`Edit ${p.name}`} onClick={() => openServiceModal('subtitle', p.id)}>
                      <span className="hidden sm:inline">Edit</span>
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      icon={Trash2}
                      aria-label={`Remove ${p.name}`}
                      onClick={() => disconnectService('subtitle', p.id, p.name)}
                    >
                      <span className="hidden sm:inline">Remove</span>
                    </Button>
                  </SettingRow>
                );
              })
            )}

            <div className="py-4">
              <SettingsLabel title="Search Languages" />
              <SettingsHelper text="Languages Atlas searches for when downloading subtitles." className="mt-0 mb-1" />
              <LanguagePills
                options={SEARCH_LANGUAGE_OPTIONS}
                selected={settings.providerLangs || ['en']}
                onChange={(langs) => setSettings((prev) => ({ ...prev, providerLangs: langs.length ? langs : ['en'] }))}
              />
            </div>
          </SettingsSection>
        </div>
      )}

      {/* 6. AI Providers */}
      {showSection('ai') && (
        <div id="section-ai">
          <SettingsSection
            title="AI Providers"
            icon={Bot}
            description="Subtitle translation engines — includes free Google Translate or your own AI API key."
            actions={
              <Button variant="primary" size="sm" icon={Plus} onClick={() => setPicker('ai')}>
                Add AI Provider
              </Button>
            }
            divided
          >
            <SettingRow
              title="Google Translate (Free)"
              description="Built-in free translation with no API key required."
              leading={<ProviderLogo id="googleTranslate" size="sm" />}
              badge={
                <div className="flex items-center gap-1.5">
                  <SettingsBadge tone="success">Built-in · Free</SettingsBadge>
                  {(settings.translationProvider || 'googleTranslate') === 'googleTranslate' && (
                    <SettingsBadge tone="info">Active</SettingsBadge>
                  )}
                </div>
              }
            >
              {(settings.translationProvider || 'googleTranslate') !== 'googleTranslate' && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => persistFields({ translationProvider: 'googleTranslate' }, 'Switched to Google Translate (Free).')}
                >
                  Set Active
                </Button>
              )}
            </SettingRow>

            {connectedAi.map((p) => {
              const isActive = (settings.translationProvider || 'googleTranslate') === p.id;
              const badge = testResults[p.id] || (
                keyStatuses[p.id]?.status === 'connected'
                  ? { tone: 'success', label: 'Connected' }
                  : keyStatuses[p.id]?.status === 'error'
                    ? { tone: 'danger', label: 'Error' }
                    : { tone: 'success', label: 'Configured' }
              );
              return (
                <SettingRow
                  key={p.id}
                  title={p.name}
                  description={p.description}
                  leading={<ProviderLogo id={p.id} size="sm" />}
                  badge={
                    <div className="flex items-center gap-1.5">
                      <SettingsBadge tone={badge.tone}>{badge.label}</SettingsBadge>
                      {isActive && <SettingsBadge tone="info">Active</SettingsBadge>}
                    </div>
                  }
                  compactActions
                >
                  {!isActive && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => persistFields({ translationProvider: p.id }, `Switched to ${p.name}.`)}
                    >
                      Set Active
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={testing[p.id] ? Loader2 : Zap}
                    loading={testing[p.id]}
                    aria-label={`Test ${p.name}`}
                    onClick={() => testServiceKey(p.id, settings[p.keyField])}
                  >
                    <span className="hidden sm:inline">Test</span>
                  </Button>
                  <Button variant="secondary" size="sm" icon={Edit} aria-label={`Edit ${p.name}`} onClick={() => openServiceModal('ai', p.id)}>
                    <span className="hidden sm:inline">Edit</span>
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    icon={Trash2}
                    aria-label={`Remove ${p.name}`}
                    onClick={() => disconnectService('ai', p.id, p.name)}
                  >
                    <span className="hidden sm:inline">Remove</span>
                  </Button>
                </SettingRow>
              );
            })}

            <div className="py-4">
              <SettingsLabel title="Target Translation Languages" />
              <LanguagePills
                options={TARGET_LANGUAGE_OPTIONS}
                selected={settings.targetLangs || []}
                onChange={(langs) => setSettings((prev) => ({ ...prev, targetLangs: langs }))}
              />
            </div>

            <ToggleRow
              checked={Boolean(settings.autoTranslate)}
              onChange={() => handleToggle('autoTranslate')}
              title="Auto-Translate After Subtitle Download"
              description="Automatically translate downloaded English subtitles into your target languages."
            />

            {settings.autoTranslate && (
              <ToggleRow
                checked={Boolean(settings.preferNativeBeforeTranslate)}
                onChange={() => handleToggle('preferNativeBeforeTranslate')}
                title="Prefer Native Subtitles Before Translating"
                description="Only auto-translate when no native subtitle is found in your target languages."
              />
            )}
          </SettingsSection>
        </div>
      )}

      {/* ── Official-Logo Picker Popups ── */}
      <ServicePickerModal
        open={picker === 'media'}
        onClose={() => setPicker(null)}
        title="Add Media & Metadata Service"
        subtitle="Select a service to connect or update its credentials."
        icon={<Network className="w-4 h-4" />}
        options={MEDIA_OPTIONS.map((o) => ({
          ...o,
          connected: connectedMedia.some((c) => c.id === o.id),
        }))}
        onSelect={(id) => openServiceModal('media', id)}
      />

      <ServicePickerModal
        open={picker === 'notifications'}
        onClose={() => setPicker(null)}
        title="Add Notification Channel"
        subtitle="Choose where Atlas should deliver alerts."
        icon={<Bell className="w-4 h-4" />}
        options={NOTIFICATION_OPTIONS.map((o) => ({
          ...o,
          connected: connectedNotifications.some((c) => c.id === o.id),
        }))}
        onSelect={(id) => openServiceModal('notifications', id)}
      />

      <ServicePickerModal
        open={picker === 'indexers'}
        onClose={() => setPicker(null)}
        title="Add Indexer"
        subtitle="Connect Prowlarr, Jackett, or a direct Torznab/Newznab feed."
        icon={<Search className="w-4 h-4" />}
        options={INDEXER_OPTIONS.map((o) => ({
          ...o,
          connected: o.id === 'prowlarr' ? prowlarrConfigured : indexers.some((idx) => idx.type === o.id),
        }))}
        onSelect={(id) => openServiceModal(id === 'prowlarr' ? 'prowlarr' : 'indexer', id)}
      />

      <ServicePickerModal
        open={picker === 'clients'}
        onClose={() => setPicker(null)}
        title="Add Download Client"
        subtitle="Select your torrent or Usenet client."
        icon={<Download className="w-4 h-4" />}
        options={CLIENT_TYPES}
        onSelect={(id) => openServiceModal('client', id)}
      />

      <ServicePickerModal
        open={picker === 'subtitles'}
        onClose={() => setPicker(null)}
        title="Add Subtitle Provider"
        subtitle="Select a subtitle provider to configure."
        icon={<Languages className="w-4 h-4" />}
        options={SUBTITLE_OPTIONS.map((o) => ({
          ...o,
          connected: Boolean(settings[o.keyField]),
        }))}
        onSelect={(id) => openServiceModal('subtitle', id)}
      />

      <ServicePickerModal
        open={picker === 'ai'}
        onClose={() => setPicker(null)}
        title="Add AI Provider"
        subtitle="Select an AI provider for subtitle translation."
        icon={<Bot className="w-4 h-4" />}
        options={AI_OPTIONS.map((o) => ({
          ...o,
          connected: Boolean(settings[o.keyField]),
        }))}
        onSelect={(id) => openServiceModal('ai', id)}
      />

      {/* ── Dedicated Provider Configuration Modals ── */}
      {activeModal && (
        <ModalShell
          open={Boolean(activeModal)}
          onClose={() => setActiveModal(null)}
          size="md"
          title={
            activeModal.kind === 'prowlarr'
              ? 'Prowlarr'
              : activeModal.kind === 'indexer'
                ? `${draft.id ? 'Edit' : 'Add'} ${INDEXER_MAP[activeModal.id]?.name || 'Indexer'}`
                : activeModal.kind === 'client'
                  ? `Add ${CLIENT_MAP[activeModal.id]?.name || 'Client'}`
                  : activeModal.kind === 'subtitle'
                    ? SUBTITLE_MAP[activeModal.id]?.name
                    : activeModal.kind === 'ai'
                      ? AI_MAP[activeModal.id]?.name
                      : [...MEDIA_OPTIONS, ...NOTIFICATION_OPTIONS].find((o) => o.id === activeModal.id)?.name || 'Configure'
          }
          icon={<ProviderLogo id={activeModal.id} size="sm" />}
          footer={
            <div className="flex w-full items-center justify-between gap-2">
              <div>
                {activeModal.kind !== 'client' && activeModal.kind !== 'indexer' && (
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={modalSaving}
                    onClick={async () => {
                      if (!(await customConfirm('Disconnect and clear credentials for this service?'))) return;
                      const patch = getDisconnectPatch(activeModal.kind, activeModal.id);
                      if (await persistFields(patch, 'Disconnected.')) setActiveModal(null);
                    }}
                  >
                    Disconnect
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setActiveModal(null)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={modalSaving}
                  onClick={async () => {
                    if (activeModal.kind === 'indexer') {
                      if (!draft.name?.trim() || !draft.url?.trim()) {
                        customAlert('Name and API URL are required.', 'error');
                        return;
                      }
                      setModalSaving(true);
                      try {
                        if (draft.id) {
                          await api.put(`/settings/indexers/${draft.id}`, {
                            name: draft.name.trim(),
                            url: draft.url.trim(),
                            apiKey: draft.apiKey || '',
                            type: draft.type,
                          });
                          fetchSettings?.();
                          customAlert('Indexer updated!', 'success');
                        } else {
                          await handleAddEntity?.('indexers', {
                            name: draft.name.trim(),
                            url: draft.url.trim(),
                            apiKey: draft.apiKey || '',
                            type: draft.type,
                          });
                        }
                        setActiveModal(null);
                      } catch (err) {
                        customAlert(err.response?.data?.message || 'Failed to save indexer', 'error');
                      } finally {
                        setModalSaving(false);
                      }
                      return;
                    }

                    if (activeModal.kind === 'client') {
                      const def = CLIENT_MAP[activeModal.id];
                      const { host, port } = parseEndpoint(draft.endpoint, def.port);
                      if (!draft.name?.trim() || !host) {
                        customAlert('Name and host URL are required.', 'error');
                        return;
                      }
                      setModalSaving(true);
                      try {
                        if (draft.id) {
                          await api.put(`/settings/clients/${draft.id}`, {
                            name: draft.name.trim(),
                            host,
                            port,
                            username: draft.username || '',
                            password: draft.password || '',
                            type: def.id,
                          });
                          fetchSettings?.();
                          customAlert('Download client updated!', 'success');
                        } else {
                          await handleAddEntity?.('clients', {
                            name: draft.name.trim(),
                            host,
                            port,
                            username: draft.username || '',
                            password: draft.password || '',
                            type: def.id,
                          });
                        }
                        setActiveModal(null);
                      } catch (err) {
                        customAlert(err.response?.data?.message || 'Failed to save download client', 'error');
                      } finally {
                        setModalSaving(false);
                      }
                      return;
                    }

                    let patch = {};
                    if (activeModal.id === 'tmdb') patch = { tmdbApiKey: draft.tmdbApiKey || '' };
                    if (activeModal.id === 'simkl') {
                      patch = {
                        simklClientId: draft.simklClientId || '',
                        simklClientSecret: draft.simklClientSecret || '',
                      };
                    }
                    if (activeModal.id === 'plex') patch = { plexUrl: draft.plexUrl || '', plexToken: draft.plexToken || '' };
                    if (activeModal.id === 'jellyfin') patch = { jellyfinUrl: draft.jellyfinUrl || '', jellyfinApiKey: draft.jellyfinApiKey || '' };
                    if (activeModal.id === 'emby') patch = { embyUrl: draft.embyUrl || '', embyApiKey: draft.embyApiKey || '' };
                    if (activeModal.id === 'discord') patch = { discordWebhookUrl: draft.discordWebhookUrl || '' };
                    if (activeModal.id === 'telegram') patch = { telegramBotToken: draft.telegramBotToken || '', telegramChatId: draft.telegramChatId || '' };
                    if (activeModal.id === 'pushover') patch = { pushoverAppToken: draft.pushoverAppToken || '', pushoverUserKey: draft.pushoverUserKey || '' };
                    if (activeModal.id === 'prowlarr') patch = { prowlarrUrl: draft.prowlarrUrl || '', prowlarrApiKey: draft.prowlarrApiKey || '' };
                    if (activeModal.kind === 'subtitle') patch = { [SUBTITLE_MAP[activeModal.id].keyField]: draft.apiKey || '' };
                    if (activeModal.kind === 'ai') {
                      patch = {
                        [AI_MAP[activeModal.id].keyField]: draft.apiKey || '',
                        ...(draft.makeActive ? { translationProvider: activeModal.id } : {}),
                      };
                    }
                    if (await persistFields(patch)) setActiveModal(null);
                  }}
                >
                  Save
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-4">
            {activeModal.id === 'tmdb' && (
              <>
                <div>
                  <SettingsLabel title="TMDB API Key" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="TMDB v3 API Key"
                    value={draft.tmdbApiKey || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, tmdbApiKey: e.target.value }))}
                  />
                </div>
                <ModalActionCard
                  ready={Boolean(draft.tmdbApiKey)}
                  readyTitle="API Key Entered"
                  pendingTitle="API Key Required"
                  readyDesc="Test your TMDB API key before saving."
                  pendingDesc="Enter your TMDB v3 API key and test the connection."
                >
                  <Button variant="secondary" size="sm" icon={Zap} loading={testing.tmdb} onClick={() => testServiceKey('tmdb', draft.tmdbApiKey)}>
                    Test Connection
                  </Button>
                </ModalActionCard>
              </>
            )}

            {activeModal.id === 'simkl' && (
              <>
                <div>
                  <SettingsLabel title="Simkl Client ID" required />
                  <input
                    type="text"
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.simklClientId || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, simklClientId: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="Simkl Client Secret" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.simklClientSecret || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, simklClientSecret: e.target.value }))}
                  />
                </div>
                {simklDeviceCode && simklPolling && (
                  <div className="rounded-xl border border-cyan-500/30 bg-[#0b111a] p-3.5 text-center space-y-1.5">
                    <p className="text-xs text-slate-300">Enter this PIN on Simkl:</p>
                    <p className="text-xl font-black font-mono tracking-widest text-cyan-300">{simklUserCode}</p>
                    <a href={simklVerificationUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-cyan-400 underline">
                      Open {simklVerificationUrl}
                    </a>
                  </div>
                )}
                <div className="rounded-xl border border-white/10 bg-[#0b111a]/75 p-3 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <span
                      className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                        settings.simklAccessToken ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-200">
                        {settings.simklAccessToken ? 'Simkl Account Linked' : 'Authorization Required'}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {settings.simklAccessToken
                          ? 'Re-authorize if your token expired, or pull your Simkl watch history now.'
                          : 'Click Authorize Simkl to generate a PIN and link your Simkl account.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={settings.simklAccessToken ? 'secondary' : 'primary'}
                      size="sm"
                      icon={ExternalLink}
                      loading={simklPolling}
                      onClick={async () => {
                        await persistFields({
                          simklClientId: draft.simklClientId || '',
                          simklClientSecret: draft.simklClientSecret || '',
                        });
                        connectSimkl?.();
                      }}
                    >
                      {settings.simklAccessToken ? 'Re-authorize Simkl' : 'Authorize Simkl'}
                    </Button>
                    {settings.simklAccessToken && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={RefreshCw}
                        loading={simklPulling}
                        onClick={async () => {
                          setSimklPulling(true);
                          try {
                            await api.post('/tasks/simkl_watched_sync/run');
                            customAlert('Simkl sync started!', 'success');
                            fetchSettings?.();
                          } catch {
                            customAlert('Failed to start Simkl sync', 'error');
                          } finally {
                            setSimklPulling(false);
                          }
                        }}
                      >
                        Pull Watched Now
                      </Button>
                    )}
                  </div>
                </div>
              </>
            )}

            {activeModal.id === 'plex' && (
              <>
                <div>
                  <SettingsLabel title="Plex Server URL" required />
                  <input
                    type="text"
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="http://192.168.1.10:32400"
                    value={draft.plexUrl || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, plexUrl: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="Plex Token" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.plexToken || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, plexToken: e.target.value }))}
                  />
                </div>
                <div className="rounded-xl border border-white/10 bg-[#0b111a]/75 p-3 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <span
                      className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                        settings.plexToken ? 'bg-emerald-400' : draft.plexToken ? 'bg-cyan-400' : 'bg-amber-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-200">
                        {settings.plexToken
                          ? 'Plex Token Configured'
                          : draft.plexToken
                            ? 'Ready to Test & Save'
                            : 'Sign-In Required'}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {settings.plexToken
                          ? 'Test your server connection, or sign in again to refresh your Plex token.'
                          : draft.plexToken
                            ? 'Click Test Connection to verify your Plex server, then click Save.'
                            : 'Sign in with your Plex account to fetch a token automatically, or paste a token above.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={draft.plexToken || settings.plexToken ? 'secondary' : 'primary'}
                      size="sm"
                      icon={ExternalLink}
                      loading={plexOAuth.loading || plexOAuth.polling}
                      onClick={startPlexOAuth}
                    >
                      {plexOAuth.polling ? 'Waiting for Plex...' : settings.plexToken ? 'Re-authenticate Plex' : 'Sign in with Plex'}
                    </Button>
                    <Button
                      variant={draft.plexToken && !settings.plexToken ? 'primary' : 'secondary'}
                      size="sm"
                      icon={Zap}
                      loading={testing.plex}
                      onClick={() => testMediaServer('plex', draft.plexUrl, draft.plexToken)}
                    >
                      Test Connection
                    </Button>
                  </div>
                </div>
              </>
            )}

            {activeModal.id === 'jellyfin' && (
              <>
                <div>
                  <SettingsLabel title="Jellyfin URL" required />
                  <input
                    type="text"
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="http://192.168.1.10:8096"
                    value={draft.jellyfinUrl || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, jellyfinUrl: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="API Key" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.jellyfinApiKey || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, jellyfinApiKey: e.target.value }))}
                  />
                </div>
                <ModalActionCard
                  ready={Boolean(draft.jellyfinUrl && draft.jellyfinApiKey)}
                  readyTitle="Credentials Entered"
                  pendingTitle="Configuration Required"
                  readyDesc="Test your Jellyfin server connection before saving."
                  pendingDesc="Enter your Jellyfin server URL and API key, then test the connection."
                >
                  <Button variant="secondary" size="sm" icon={Zap} loading={testing.jellyfin} onClick={() => testMediaServer('jellyfin', draft.jellyfinUrl, draft.jellyfinApiKey)}>
                    Test Connection
                  </Button>
                </ModalActionCard>
              </>
            )}

            {activeModal.id === 'emby' && (
              <>
                <div>
                  <SettingsLabel title="Emby URL" required />
                  <input
                    type="text"
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="http://192.168.1.10:8096"
                    value={draft.embyUrl || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, embyUrl: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="API Key" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.embyApiKey || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, embyApiKey: e.target.value }))}
                  />
                </div>
                <ModalActionCard
                  ready={Boolean(draft.embyUrl && draft.embyApiKey)}
                  readyTitle="Credentials Entered"
                  pendingTitle="Configuration Required"
                  readyDesc="Test your Emby server connection before saving."
                  pendingDesc="Enter your Emby server URL and API key, then test the connection."
                >
                  <Button variant="secondary" size="sm" icon={Zap} loading={testing.emby} onClick={() => testMediaServer('emby', draft.embyUrl, draft.embyApiKey)}>
                    Test Connection
                  </Button>
                </ModalActionCard>
              </>
            )}

            {activeModal.id === 'discord' && (
              <>
                <div>
                  <SettingsLabel title="Discord Webhook URL" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="https://discord.com/api/webhooks/..."
                    value={draft.discordWebhookUrl || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, discordWebhookUrl: e.target.value }))}
                  />
                </div>
                <ModalActionCard
                  ready={Boolean(draft.discordWebhookUrl)}
                  readyTitle="Webhook Ready"
                  pendingTitle="Webhook Required"
                  readyDesc="Send a test alert to verify your Discord channel receives notifications."
                  pendingDesc="Paste your Discord webhook URL, then send a test alert."
                >
                  <Button variant="secondary" size="sm" icon={Zap} loading={testing.discord} onClick={() => testNotification('discord', { webhookUrl: draft.discordWebhookUrl })}>
                    Send Test Alert
                  </Button>
                </ModalActionCard>
              </>
            )}

            {activeModal.id === 'telegram' && (
              <>
                <div>
                  <SettingsLabel title="Bot Token" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.telegramBotToken || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, telegramBotToken: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="Chat ID" required />
                  <input
                    type="text"
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.telegramChatId || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, telegramChatId: e.target.value }))}
                  />
                </div>
                <ModalActionCard
                  ready={Boolean(draft.telegramBotToken && draft.telegramChatId)}
                  readyTitle="Bot Configured"
                  pendingTitle="Configuration Required"
                  readyDesc="Send a test alert to verify your Telegram bot can message this chat."
                  pendingDesc="Enter your Telegram Bot Token and Chat ID, then send a test alert."
                >
                  <Button variant="secondary" size="sm" icon={Zap} loading={testing.telegram} onClick={() => testNotification('telegram', { botToken: draft.telegramBotToken, chatId: draft.telegramChatId })}>
                    Send Test Alert
                  </Button>
                </ModalActionCard>
              </>
            )}

            {activeModal.id === 'pushover' && (
              <>
                <div>
                  <SettingsLabel title="Application Token" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.pushoverAppToken || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, pushoverAppToken: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="User Key" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.pushoverUserKey || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, pushoverUserKey: e.target.value }))}
                  />
                </div>
                <ModalActionCard
                  ready={Boolean(draft.pushoverAppToken && draft.pushoverUserKey)}
                  readyTitle="Pushover Ready"
                  pendingTitle="Configuration Required"
                  readyDesc="Send a test alert to verify your Pushover device receives notifications."
                  pendingDesc="Enter your Pushover Application Token and User Key, then send a test alert."
                >
                  <Button variant="secondary" size="sm" icon={Zap} loading={testing.pushover} onClick={() => testNotification('pushover', { appToken: draft.pushoverAppToken, userKey: draft.pushoverUserKey })}>
                    Send Test Alert
                  </Button>
                </ModalActionCard>
              </>
            )}

            {activeModal.kind === 'prowlarr' && (
              <>
                <div>
                  <SettingsLabel title="Prowlarr Base URL" required />
                  <input
                    type="text"
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="http://192.168.1.100:9696"
                    value={draft.prowlarrUrl || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, prowlarrUrl: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="Prowlarr API Key" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.prowlarrApiKey || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, prowlarrApiKey: e.target.value }))}
                  />
                </div>
                <ModalActionCard
                  ready={Boolean(draft.prowlarrUrl && draft.prowlarrApiKey)}
                  readyTitle="Credentials Entered"
                  pendingTitle="Configuration Required"
                  readyDesc="Test your Prowlarr connection before saving."
                  pendingDesc="Enter your Prowlarr URL and API key, then test the connection."
                >
                  <Button variant="secondary" size="sm" icon={Zap} loading={testing.prowlarr} onClick={() => testProwlarr(draft.prowlarrUrl, draft.prowlarrApiKey)}>
                    Test Connection
                  </Button>
                </ModalActionCard>
              </>
            )}

            {activeModal.kind === 'indexer' && (
              <>
                <div>
                  <SettingsLabel title="Indexer Name" required />
                  <input
                    type="text"
                    className={INPUT_CLASS}
                    placeholder={`e.g. ${INDEXER_MAP[activeModal.id]?.name || 'My Indexer'}`}
                    value={draft.name || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="API / Feed URL" required />
                  <input
                    type="text"
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder={
                      activeModal.id === 'jackett'
                        ? 'http://192.168.1.10:9117/api/v2.0/indexers/all/results/torznab/'
                        : 'https://indexer.example.com/api'
                    }
                    value={draft.url || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, url: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="API Key" />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="Optional if feed requires no key"
                    value={draft.apiKey || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, apiKey: e.target.value }))}
                  />
                </div>
                <ModalActionCard
                  ready={Boolean(draft.name && draft.url)}
                  readyTitle="Feed Configured"
                  pendingTitle="Configuration Required"
                  readyDesc="Test the indexer feed to verify Atlas can query releases."
                  pendingDesc="Enter an indexer name and feed URL, then test the connection."
                >
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={Zap}
                    loading={testing['indexer-draft']}
                    onClick={() =>
                      testDirectIndexer('indexer-draft', {
                        id: draft.id,
                        url: draft.url,
                        apiKey: draft.apiKey,
                      })
                    }
                  >
                    Test Connection
                  </Button>
                </ModalActionCard>
              </>
            )}

            {activeModal.kind === 'client' && (
              <>
                <div>
                  <SettingsLabel title="Display Name" required />
                  <input
                    type="text"
                    className={INPUT_CLASS}
                    value={draft.name || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                  />
                </div>
                <div>
                  <SettingsLabel title="Host & Port" required />
                  <input
                    type="text"
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder={`http://192.168.1.10:${CLIENT_MAP[activeModal.id]?.port || 8080}`}
                    value={draft.endpoint || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, endpoint: e.target.value }))}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <SettingsLabel title="Username" />
                    <input
                      type="text"
                      className={INPUT_CLASS}
                      value={draft.username || ''}
                      onChange={(e) => setDraft((p) => ({ ...p, username: e.target.value }))}
                    />
                  </div>
                  <div>
                    <SettingsLabel title="Password / API Key" />
                    <PasswordInput
                      disableAutofill
                      className={INPUT_CLASS}
                      placeholder={draft.id ? 'Leave blank to keep existing' : ''}
                      value={draft.password || ''}
                      onChange={(e) => setDraft((p) => ({ ...p, password: e.target.value }))}
                    />
                  </div>
                </div>
                <ModalActionCard
                  ready={Boolean(draft.name && draft.endpoint)}
                  readyTitle="Endpoint Configured"
                  pendingTitle="Configuration Required"
                  readyDesc="Test the download client connection before saving."
                  pendingDesc="Enter a display name and host/port, then test the connection."
                >
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={Zap}
                    loading={testing[draft.id ? `client-${draft.id}` : 'client-draft']}
                    onClick={() => {
                      const def = CLIENT_MAP[activeModal.id];
                      const { host, port } = parseEndpoint(draft.endpoint, def.port);
                      testDownloadClient(draft.id ? `client-${draft.id}` : 'client-draft', {
                        id: draft.id,
                        host,
                        port,
                        username: draft.username || '',
                        password: draft.password || '',
                        type: def.id,
                      });
                    }}
                  >
                    Test Connection
                  </Button>
                </ModalActionCard>
              </>
            )}

            {(activeModal.kind === 'subtitle' || activeModal.kind === 'ai') && (
              <>
                <div>
                  <SettingsLabel title="API Key" required />
                  <PasswordInput
                    disableAutofill
                    className={`${INPUT_CLASS} font-mono`}
                    value={draft.apiKey || ''}
                    onChange={(e) => setDraft((p) => ({ ...p, apiKey: e.target.value }))}
                  />
                </div>
                {activeModal.kind === 'ai' && (
                  <ToggleRow
                    checked={Boolean(draft.makeActive)}
                    onChange={() => setDraft((p) => ({ ...p, makeActive: !p.makeActive }))}
                    title="Use as Active AI Provider"
                    description="Use this model for automatic subtitle translation."
                  />
                )}
                <ModalActionCard
                  ready={Boolean(draft.apiKey)}
                  readyTitle="API Key Entered"
                  pendingTitle="API Key Required"
                  readyDesc="Test your API key to verify it works before saving."
                  pendingDesc="Paste your API key or open the provider site to generate one."
                >
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={Zap}
                    loading={testing[activeModal.id]}
                    onClick={() => testServiceKey(activeModal.id, draft.apiKey)}
                  >
                    Test Connection
                  </Button>
                  <a
                    href={(activeModal.kind === 'subtitle' ? SUBTITLE_MAP : AI_MAP)[activeModal.id]?.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:underline px-2 py-1"
                  >
                    Get API Key <ExternalLink className="w-3 h-3" />
                  </a>
                </ModalActionCard>
              </>
            )}
          </div>
        </ModalShell>
      )}
    </div>
  );
}
