import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import {
  AlertCircle,
  ArrowLeft,
  ChevronRight,
  CheckCircle2,
  Loader2,
  Settings2,
  FolderTree,
  Network,
  Users,
  Sliders,
  Bell,
  Search,
  Download,
  Languages,
  Bot,
  ShieldAlert,
  FileText,
} from 'lucide-react';
import { customAlert, customConfirm } from '../utils/alerts';
import { invalidateSettingsCache } from '../lib/useSettings';
import StickyBar from '../components/shared/StickyBar';
import { useStickyBar } from '../lib/useStickyBar';
import LoadingState from '../components/shared/LoadingState';
import Button from '../components/shared/Button';
import { SettingsBadge } from '../components/settings/layout';
import SettingsHub from './settings/SettingsHub';
import SectionGrid from './settings/SectionGrid';

const ServicesPage = lazy(() => import('./settings/ServicesPage'));
const MediaRulesPage = lazy(() => import('./settings/MediaRulesPage'));
const GeneralTab = lazy(() => import('./settings/GeneralTab'));
const UsersTab = lazy(() => import('./settings/UsersTab'));

const SETTINGS_PAGES = [
  {
    id: 'general',
    label: 'General',
    description: 'Authentication, two-factor security, preferences, layout and backups.',
    icon: Sliders,
  },
  {
    id: 'users',
    label: 'Users & Access',
    description: 'User accounts, roles, request quotas and media server imports.',
    icon: Users,
  },
  {
    id: 'services',
    label: 'Services',
    description: 'Media servers, metadata, notifications, indexers, download clients, subtitles and AI.',
    icon: Network,
  },
  {
    id: 'media',
    label: 'Media',
    description: 'Quality profiles, release filters, media naming and library management.',
    icon: FolderTree,
  },
];

const SERVICES_SECTION_ALIASES = {
  connections: 'connections',
  indexers: 'indexers',
  clients: 'clients',
  subtitles: 'subtitles',
  ai: 'ai',
};

const MEDIA_SECTION_ALIASES = new Set(['profiles', 'release-profiles', 'naming', 'library']);

function resolveTabParam(tabParam) {
  if (!tabParam || tabParam === 'hub') return { page: 'hub' };
  if (tabParam === 'general') {
    return { page: 'general', generalSection: 'all' };
  }
  if (tabParam === 'preferences' || tabParam === 'security' || tabParam === 'backup') {
    return { page: 'general', generalSection: 'preferences' };
  }
  if (tabParam === 'notifications') {
    return { page: 'general', generalSection: 'notifications' };
  }
  if (tabParam === 'users') return { page: 'users' };
  if (tabParam === 'services') return { page: 'services' };
  if (SERVICES_SECTION_ALIASES[tabParam]) {
    return { page: 'services', serviceSection: SERVICES_SECTION_ALIASES[tabParam] };
  }
  if (tabParam === 'media') return { page: 'media', mediaSection: 'all' };
  if (MEDIA_SECTION_ALIASES.has(tabParam)) {
    return { page: 'media', mediaSection: tabParam };
  }
  return { page: 'hub' };
}

export default function Settings() {
  const { headerRef, stickyVisible } = useStickyBar();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRoute = resolveTabParam(searchParams.get('tab'));
  const [activePage, setActivePage] = useState(initialRoute.page);
  const [generalSection, setGeneralSection] = useState(initialRoute.generalSection || 'all');
  const [serviceSection, setServiceSection] = useState(initialRoute.serviceSection || null);
  const [mediaSection, setMediaSection] = useState(initialRoute.mediaSection || 'all');

  const navigateToTab = async (tabId) => {
    if (showSaveBar) {
      const ok = await customConfirm('You have unsaved changes. Discard them and leave this page?');
      if (!ok) return;
      if (savedSnapshot) setSettings(savedSnapshot);
    }
    if (!tabId || tabId === 'hub') {
      setActivePage('hub');
      setGeneralSection('all');
      setServiceSection(null);
      setMediaSection('all');
      setSearchParams({});
      return;
    }
    const resolved = resolveTabParam(tabId);
    setActivePage(resolved.page);
    setGeneralSection(resolved.generalSection || 'all');
    setServiceSection(resolved.serviceSection || null);
    if (resolved.mediaSection) setMediaSection(resolved.mediaSection);
    setSearchParams({ tab: tabId });
  };

  useEffect(() => {
    const resolved = resolveTabParam(searchParams.get('tab'));
    setActivePage(resolved.page);
    setGeneralSection(resolved.generalSection || 'all');
    setServiceSection(resolved.serviceSection || null);
    if (resolved.mediaSection) setMediaSection(resolved.mediaSection);
  }, [searchParams]);

  const [settings, setSettings] = useState({
    authEnabled: false,
    timezone: '',
    tmdbApiKey: '',
    osApiKey: '',
    geminiApiKey: '',
    targetLang: 'Dutch',
    translationProvider: 'gemini',
    subdlApiKey: '',
    subsourceApiKey: '',
    targetLangs: ['Dutch'],
    providerLangs: ['en'],
    autoTranslate: true,
    preferNativeBeforeTranslate: true,
    deepseekApiKey: '',
    claudeApiKey: '',
    renameMovies: true,
    replaceIllegalCharacters: true,
    colonReplacement: 'dash',
    standardMovieFormat: '{Movie Title} - {Release Year}',
    renameEpisodes: true,
    renameMusic: true,
    renameBooks: true,
    standardEpisodeFormat: '{Show Title} - S{Season}E{Episode} - {Episode Title}',
    seasonFolderFormat: 'Season {Season Number}',
    seriesFolderFormat: '{Show Title}',
    musicArtistFolderFormat: '{Artist Name}',
    musicAlbumFolderFormat: '{Album Title} ({Year})',
    musicTrackFileFormat: '{TrackNumber:00} - {Track Title}',
    bookAuthorFolderFormat: '{Author Name}',
    bookFolderFormat: '{Book Title} ({Year})',
    bookFileFormat: '{Book Title}',
    writeMusicMetadata: 'true',
    musicMonitorNewReleases: 'true',
    separatorStyle: 'space',
    removeCompletedDownloads: false,
    deleteTorrentFiles: false,
    hideCompletedDownloads: false,
    downloadPathMapping: ['', ''],
    autoDeleteWatchedDays: '',
    plexUrl: '',
    plexToken: '',
    jellyfinUrl: '',
    jellyfinApiKey: '',
    embyUrl: '',
    embyApiKey: '',
    autoWatchUser: '',
    discordWebhookUrl: '',
    telegramBotToken: '',
    telegramChatId: '',
    pushoverAppToken: '',
    pushoverUserKey: '',
    prowlarrUrl: '',
    prowlarrApiKey: '',
    simklClientId: '',
    simklClientSecret: '',
    simklWatchedSync: false,
    simklAccessToken: '',
    notifyOnGrab: false,
    notifyOnDownload: false,
    notifyOnPlaybackStart: false,
    notifyOnRequest: false,
    notifyOnPlaybackStop: false,
    notifyOnUpgrade: false,
    notifyOnDownloadFailed: false,
    notifyOnQuarantine: false,
    notifyOnRequestStatus: false,
    notifyOnRequestAvailable: false,
    notifyOnSubtitle: false,
    notifyOnLowDiskSpace: false,
    notifyOnBackup: false,
    notifyOnHealthIssue: false,
    notifyOnTaskRun: false,
    notifyOnFailedLogin: false,
    autoApproveRequests: false,
    disabledMenuItems: []
  });
  const [paths, setPaths] = useState([]);
  const [indexers, setIndexers] = useState([]);
  const [clients, setClients] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [releaseProfiles, setReleaseProfiles] = useState([]);

  const [newPath, setNewPath] = useState('');
  const [newPathType, setNewPathType] = useState('movies');
  const [newProfile, setNewProfile] = useState({ name: '', qualities: ['720p', '1080p', '2160p'], cutoff: '1080p', upgrade_allowed: true, media_type: 'both' });
  const [editingProfile, setEditingProfile] = useState(null);
  const [newReleaseProfile, setNewReleaseProfile] = useState({ name: '', enabled: true, must_contain: [], must_contain_any: [], must_not_contain: [], indexer_id: null, apply_to: 'all' });
  const [editingReleaseProfile, setEditingReleaseProfile] = useState(null);

  const [status, setStatus] = useState({ type: '', message: '' });
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(null);
  const [scanResults, setScanResults] = useState(null);
  const [clientStatuses, setClientStatuses] = useState({});
  const [keyStatuses, setKeyStatuses] = useState({});
  const [, setCheckingKeys] = useState(false);
  const [simklDeviceCode, setSimklDeviceCode] = useState(null);
  const [simklUserCode, setSimklUserCode] = useState('');
  const [simklVerificationUrl, setSimklVerificationUrl] = useState('');
  const [simklPolling, setSimklPolling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState(null);
  const simklTimerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (simklTimerRef.current) clearTimeout(simklTimerRef.current);
    };
  }, []);

  useEffect(() => {
    fetchSettings();
    fetchPaths();
    fetchReleaseProfiles();
    testClients();
    checkScanStatus();
    const interval = setInterval(testClients, 10000);
    return () => clearInterval(interval);
  }, []);

  // Restore last scan results from sessionStorage + auto-retry unreachable paths
  const [isStaleResults, setIsStaleResults] = useState(false);

  useEffect(() => {
    const saved = sessionStorage.getItem('lastScanResults');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setScanResults({ ...parsed, _cached: true });
        setIsStaleResults(true);

        if (parsed.unreachablePaths?.length > 0) {
          const pathsToCheck = parsed.unreachablePaths.map(p => p.path);
          api.post('/library/scan/retry-paths', { paths: pathsToCheck })
            .then(res => {
              if (res.data.status === 'success') {
                const stillUnreachable = res.data.data.filter(p => !p.reachable);
                const nowReachable = res.data.data.filter(p => p.reachable);
                if (nowReachable.length > 0 || stillUnreachable.length > 0) {
                  const updatedPaths = stillUnreachable.map(su => ({
                    path: su.path,
                    error: su.error || 'Still unreachable'
                  }));
                  const updatedData = { ...parsed, unreachablePaths: updatedPaths };
                  const allCleared = stillUnreachable.length === 0;
                  setScanResults({ ...updatedData, _cached: !allCleared });
                  setIsStaleResults(!allCleared);
                  sessionStorage.setItem('lastScanResults', JSON.stringify(updatedData));
                }
              }
            })
            .catch(() => { /* background fetch — ignore errors */ });
        }
      } catch { /* sessionStorage unavailable */ }
    }
  }, []);

  useEffect(() => {
    if (scanResults) {
      const { _cached, ...toStore } = scanResults;
      sessionStorage.setItem('lastScanResults', JSON.stringify(toStore));
    }
  }, [scanResults]);

  const checkScanStatus = async () => {
    try {
      const res = await api.get('/library/scan/progress');
      if (res.data && res.data.isScanning) {
        setIsScanning(true);
        setScanProgress(res.data);
      }
    } catch { /* scan not in progress */ }
  };

  useEffect(() => {
    let progressInterval;
    if (isScanning) {
      progressInterval = setInterval(async () => {
        try {
          const res = await api.get('/library/scan/progress');
          setScanProgress(res.data);
          if (!res.data.isScanning && res.data.currentFile === 'Finished') {
            setIsScanning(false);
            setScanResults(res.data);
            const unreachable = res.data.unreachablePaths || [];
            const empty = res.data.emptyPaths || [];
            const warnings = [];
            if (unreachable.length > 0) warnings.push(`${unreachable.length} path(s) unreachable`);
            if (empty.length > 0) warnings.push(`${empty.length} path(s) empty/no files`);
            const addedMovies = res.data.addedMoviesCount || 0;
            const addedShows = res.data.addedShowsCount || 0;
            const addedTracks = res.data.addedTracksCount || 0;
            const addedMusicAlbums = res.data.addedMusicAlbumsCount || 0;
            const failedMovies = res.data.failedMovies?.length || 0;
            const failedShows = res.data.failedShows?.length || 0;
            const skipped = res.data.skippedCount || 0;
            const parts = [];
            if (addedMovies > 0) parts.push(`${addedMovies} movie${addedMovies !== 1 ? 's' : ''}`);
            if (addedShows > 0) parts.push(`${addedShows} TV show${addedShows !== 1 ? 's' : ''} (${res.data.addedEpisodesCount || 0} total episode${res.data.addedEpisodesCount !== 1 ? 's' : ''})`);
            if (addedTracks > 0) parts.push(`${addedTracks} music track${addedTracks !== 1 ? 's' : ''}${addedMusicAlbums > 0 ? ` (${addedMusicAlbums} album${addedMusicAlbums !== 1 ? 's' : ''})` : ''}`);
            const addedSummary = parts.length > 0 ? parts.join(', ') : '0 items';
            const failedTotal = failedMovies + failedShows;
            if (failedTotal > 0) warnings.push(`${failedTotal} could not be imported`);
            if (skipped > 0) warnings.push(`${skipped} skipped`);
            if (warnings.length > 0) {
              setStatus({ type: 'error', message: `Scan completed. ${addedSummary} added. Warnings: ${warnings.join(', ')}. Check the scan panel for details.` });
            } else {
              setStatus({ type: 'success', message: `Scan completed. Added ${addedSummary}.` });
            }
            setTimeout(() => setStatus({ type: '', message: '' }), 10000);
          }
        } catch { /* poll error — will retry on next interval */ }
      }, 1000);
    } else {
      setScanProgress(null);
    }
    return () => clearInterval(progressInterval);
  }, [isScanning]);

  const testClients = async () => {
    try {
      const res = await api.get('/settings/clients/test');
      if (res.data.status === 'success') {
        setClientStatuses(res.data.data);
      }
    } catch { /* client test unavailable */ }
  };

  const fetchKeyStatuses = async () => {
    setCheckingKeys(true);
    try {
      const res = await api.get('/settings/status');
      if (res.data.status === 'success') {
        setKeyStatuses(res.data.data.services || {});
      }
    } catch (e) {
      console.error('Failed to check API keys', e);
    } finally {
      setCheckingKeys(false);
    }
  };

  useEffect(() => {
    if (activePage === 'services') {
      fetchKeyStatuses();
    }
  }, [activePage]);

  const fetchSettings = async () => {
    try {
      const res = await api.get('/settings');
      if (res.data.status === 'success') {
        const normalized = {
          authEnabled: res.data.data.authEnabled === 'true',
          timezone: res.data.data.timezone || '',
          tmdbApiKey: res.data.data.tmdbApiKey || '',
          osApiKey: res.data.data.osApiKey || '',
          geminiApiKey: res.data.data.geminiApiKey || '',
          targetLang: res.data.data.targetLang || 'Dutch',
          translationProvider: res.data.data.translationProvider || 'googleTranslate',
          subdlApiKey: res.data.data.subdlApiKey || '',
          subsourceApiKey: res.data.data.subsourceApiKey || '',
          targetLangs: res.data.data.targetLangs || ['Dutch'],
          providerLangs: Array.isArray(res.data.data.providerLangs)
            ? res.data.data.providerLangs
            : ['en'],
          prowlarrUrl: res.data.data.prowlarrUrl || '',
          prowlarrApiKey: res.data.data.prowlarrApiKey || '',
          autoTranslate: res.data.data.autoTranslate || false,
          preferNativeBeforeTranslate: res.data.data.preferNativeBeforeTranslate ?? false,
          autoDeleteWatchedEnabled: res.data.data.autoDeleteWatchedEnabled ?? false,
          autoDeleteWatchedDays: res.data.data.autoDeleteWatchedDays || '',
          deepseekApiKey: res.data.data.deepseekApiKey || '',
          claudeApiKey: res.data.data.claudeApiKey || '',
          simklClientId: res.data.data.simklClientId || '',
          simklClientSecret: res.data.data.simklClientSecret || '',
          simklWatchedSync: res.data.data.simklWatchedSync || false,
          simklAccessToken: res.data.data.simklAccessToken || '',
          renameMovies: res.data.data.renameMovies ?? true,
          replaceIllegalCharacters: res.data.data.replaceIllegalCharacters ?? true,
          colonReplacement: res.data.data.colonReplacement || 'dash',
          standardMovieFormat: res.data.data.standardMovieFormat || '{Movie Title} - {Release Year}',
          renameEpisodes: res.data.data.renameEpisodes ?? true,
          renameMusic: res.data.data.renameMusic ?? true,
          renameBooks: res.data.data.renameBooks ?? true,
          standardEpisodeFormat: res.data.data.standardEpisodeFormat || '{Show Title} - S{Season}E{Episode} - {Episode Title}',
          seasonFolderFormat: res.data.data.seasonFolderFormat || 'Season {Season Number}',
          seriesFolderFormat: res.data.data.seriesFolderFormat || '{Show Title}',
          musicArtistFolderFormat: res.data.data.musicArtistFolderFormat || '{Artist Name}',
          musicAlbumFolderFormat: res.data.data.musicAlbumFolderFormat || '{Album Title} ({Year})',
          musicTrackFileFormat: res.data.data.musicTrackFileFormat || '{TrackNumber:00} - {Track Title}',
          bookAuthorFolderFormat: res.data.data.bookAuthorFolderFormat || '{Author Name}',
          bookFolderFormat: res.data.data.bookFolderFormat || '{Book Title} ({Year})',
          bookFileFormat: res.data.data.bookFileFormat || '{Book Title}',
          writeMusicMetadata: String(res.data.data.writeMusicMetadata ?? true),
          musicMonitorNewReleases: String(res.data.data.musicMonitorNewReleases ?? true),
          removeCompletedDownloads: res.data.data.removeCompletedDownloads ?? false,
          deleteTorrentFiles: res.data.data.deleteTorrentFiles ?? false,
          hideCompletedDownloads: res.data.data.hideCompletedDownloads ?? false,
          downloadPathMapping: Array.isArray(res.data.data.downloadPathMapping) ? res.data.data.downloadPathMapping : ['', ''],
          defaultQualityProfileId: res.data.data.defaultQualityProfileId || null,
          disabledMenuItems: Array.isArray(res.data.data.disabledMenuItems) ? res.data.data.disabledMenuItems : [],
          plexUrl: res.data.data.plexUrl || '',
          plexToken: res.data.data.plexToken || '',
          jellyfinUrl: res.data.data.jellyfinUrl || '',
          jellyfinApiKey: res.data.data.jellyfinApiKey || '',
          embyUrl: res.data.data.embyUrl || '',
          embyApiKey: res.data.data.embyApiKey || '',
          autoWatchUser: res.data.data.autoWatchUser || '',
          discordWebhookUrl: res.data.data.discordWebhookUrl || '',
          telegramBotToken: res.data.data.telegramBotToken || '',
          telegramChatId: res.data.data.telegramChatId || '',
          pushoverAppToken: res.data.data.pushoverAppToken || '',
          pushoverUserKey: res.data.data.pushoverUserKey || '',
          notifyOnGrab: res.data.data.notifyOnGrab === 'true',
          notifyOnDownload: res.data.data.notifyOnDownload === 'true',
          notifyOnPlaybackStart: res.data.data.notifyOnPlaybackStart === 'true',
          notifyOnRequest: res.data.data.notifyOnRequest === 'true',
          notifyOnPlaybackStop: res.data.data.notifyOnPlaybackStop === 'true',
          notifyOnUpgrade: res.data.data.notifyOnUpgrade === 'true',
          notifyOnDownloadFailed: res.data.data.notifyOnDownloadFailed === 'true',
          notifyOnQuarantine: res.data.data.notifyOnQuarantine === 'true',
          notifyOnRequestStatus: res.data.data.notifyOnRequestStatus === 'true',
          notifyOnRequestAvailable: res.data.data.notifyOnRequestAvailable === 'true',
          notifyOnSubtitle: res.data.data.notifyOnSubtitle === 'true',
          notifyOnLowDiskSpace: res.data.data.notifyOnLowDiskSpace === 'true',
          notifyOnBackup: res.data.data.notifyOnBackup === 'true',
          notifyOnHealthIssue: res.data.data.notifyOnHealthIssue === 'true',
          notifyOnTaskRun: res.data.data.notifyOnTaskRun === 'true',
          notifyOnFailedLogin: res.data.data.notifyOnFailedLogin === 'true',
          autoApproveRequests: res.data.data.autoApproveRequests === true || res.data.data.autoApproveRequests === 'true'
        };
        setSettings(normalized);
        setSavedSnapshot(normalized);
        setIndexers(res.data.data.indexers || []);
        setClients(res.data.data.clients || []);
        
        const parsedProfiles = (res.data.data.profiles || []).map(p => {
          let parsedQualities = ['1080p'];
          try {
            if (p.qualities) parsedQualities = JSON.parse(p.qualities);
          } catch { /* malformed JSON — use default quality */ }
          return { ...p, qualities: parsedQualities, upgrade_allowed: p.upgrade_allowed !== 0 };
        });
        setProfiles(parsedProfiles);
      }
    } catch (err) {
      console.error('Failed to fetch settings', err);
    }
  };

  const fetchReleaseProfiles = async () => {
    try {
      const res = await api.get('/release-profiles');
      setReleaseProfiles(res.data.data);
    } catch (err) {
      console.error('Failed to fetch release profiles', err);
    }
  };

  const fetchPaths = async () => {
    try {
      const res = await api.get('/library/paths');
      if (res.data.status === 'success') setPaths(res.data.data);
    } catch { /* paths unavailable */ }
  };

  // Tab-specific saves — only send the fields that tab manages
  const saveNaming = async () => {
    try {
      await api.post('/settings', {
        renameMovies: settings.renameMovies,
        replaceIllegalCharacters: settings.replaceIllegalCharacters,
        colonReplacement: settings.colonReplacement,
        standardMovieFormat: settings.standardMovieFormat,
        renameEpisodes: settings.renameEpisodes,
        standardEpisodeFormat: settings.standardEpisodeFormat,
        seasonFolderFormat: settings.seasonFolderFormat,
        seriesFolderFormat: settings.seriesFolderFormat,
        musicArtistFolderFormat: settings.musicArtistFolderFormat,
        musicAlbumFolderFormat: settings.musicAlbumFolderFormat,
        musicTrackFileFormat: settings.musicTrackFileFormat,
        bookAuthorFolderFormat: settings.bookAuthorFolderFormat,
        bookFolderFormat: settings.bookFolderFormat,
        bookFileFormat: settings.bookFileFormat
      });
      invalidateSettingsCache();
      api.post('/library/books/rename').catch(() => {});
      customAlert('Naming settings saved!', 'success');
    } catch {
      customAlert('Failed to save naming settings.', 'error');
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const payload = { ...settings };
      if (payload.authEnabled !== undefined) {
        payload.authEnabled = payload.authEnabled.toString();
      }
      Object.keys(payload).forEach(key => {
        if (key.startsWith('notifyOn') && payload[key] !== undefined) {
          payload[key] = payload[key].toString();
        }
      });
      if (payload.autoApproveRequests !== undefined) payload.autoApproveRequests = payload.autoApproveRequests.toString();
      await api.post('/settings', payload);
      setSavedSnapshot(settings);
      invalidateSettingsCache();
      customAlert('Settings saved!', 'success');
      if (settings.simklWatchedSync && settings.simklAccessToken) {
        api.post('/tasks/simkl_watched_sync/run').catch(() => {});
      }
    } catch (err) {
      const msg = err.response?.data?.errors?.join(', ') || err.response?.data?.message || 'Failed to save settings.';
      customAlert(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddEntity = async (endpoint, payload) => {
    try {
      await api.post(`/settings/${endpoint}`, payload);
      fetchSettings();
      customAlert('Added successfully!', 'success');
    } catch {
      customAlert('Failed to add.', 'error');
    }
  };

  const handleDeleteEntity = async (endpoint, id) => {
    const label = endpoint === 'clients' ? 'download client' : endpoint === 'indexers' ? 'indexer' : 'item';
    if (!(await customConfirm(`Remove this ${label}?`))) return;
    try {
      await api.delete(`/settings/${endpoint}/${id}`);
      fetchSettings();
      customAlert('Deleted successfully!', 'success');
    } catch {
      customAlert('Failed to delete.', 'error');
    }
  };

  const handleAddPath = async () => {
    if (!newPath.trim()) return;
    try {
      await api.post('/library/paths', { path: newPath.trim(), type: newPathType });
      setNewPath('');
      fetchPaths();
      customAlert('Library path added!', 'success');
    } catch (err) {
      customAlert(err.response?.data?.message || 'Failed to add library path.', 'error');
    }
  };

  const handleScan = async (mode = 'full') => {
    setIsScanning(true);
    setScanResults(null);
    setScanProgress(null);
    setIsStaleResults(false);
    sessionStorage.removeItem('lastScanResults');
    setStatus({ type: '', message: '' });
    try {
      await api.post('/library/scan', { mode });
    } catch {
      setStatus({ type: 'error', message: 'Failed to start library scan.' });
      setIsScanning(false);
    }
  };

  const handleStopScan = async () => {
    try {
      const res = await api.post('/library/scan/stop');
      if (res.data?.message === 'No scan in progress') {
        setIsScanning(false);
        setScanProgress(null);
      } else {
        setScanProgress((prev) => (prev ? { ...prev, currentPhase: 'Cancelling scan...' } : prev));
        customAlert('Stopping library scan...', 'info');
      }
    } catch {
      customAlert('Failed to stop library scan', 'error');
    }
  };

  // Simkl helpers
  const pollSimkl = (userCode, deviceCode, interval) => {
    if (simklTimerRef.current) clearTimeout(simklTimerRef.current);
    let attempts = 0;
    const poll = async () => {
      if (!mountedRef.current) return;
      attempts++;
      try {
        const res = await api.post('/auth/simkl/device-token', { userCode, deviceCode });
        if (!mountedRef.current) return;
        if (res.data.status === 'success') {
          setSimklPolling(false);
          setSimklDeviceCode(null);
          window.dispatchEvent(new CustomEvent('atlas:simkl-authorized'));
          customAlert('Simkl account linked successfully!', 'success');
          fetchSettings();
          return;
        }
        if (res.data.status === 'pending' && attempts < 60) {
          simklTimerRef.current = setTimeout(poll, (interval || 5) * 1000);
          return;
        }
        if (res.data.status === 'error') {
          customAlert(res.data.message || 'Simkl authorization failed', 'error');
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err.response?.data?.message || err.message || 'Connection failed';
        customAlert(`Simkl error: ${msg}`, 'error');
      }
      if (mountedRef.current) {
        setSimklPolling(false);
        setSimklDeviceCode(null);
      }
    };
    simklTimerRef.current = setTimeout(poll, (interval || 5) * 1000);
  };

  const connectSimkl = async () => {
    try {
      const res = await api.post('/settings', settings);
      if (res.data.status === 'error') {
        customAlert('Failed to save settings: ' + (res.data.message || ''), 'error');
        return;
      }
      const dcRes = await api.post('/auth/simkl/device-code');
      if (dcRes.data.status !== 'success') {
        customAlert(dcRes.data.message || 'Failed to get Simkl PIN', 'error');
        return;
      }
      const { user_code, device_code, verification_url, interval } = dcRes.data.data;
      setSimklDeviceCode(user_code);
      setSimklUserCode(user_code);
      setSimklVerificationUrl(verification_url || 'https://simkl.com/pin');
      setSimklPolling(true);
      pollSimkl(user_code, device_code, interval || 5);
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Failed to start Simkl authorization';
      customAlert(msg, 'error');
    }
  };

  const handleAddReleaseProfile = async (profile) => {
    try {
      await api.post('/release-profiles', profile);
      fetchReleaseProfiles();
      customAlert('Release profile added!', 'success');
      setNewReleaseProfile({ name: '', enabled: true, must_contain: [], must_contain_any: [], must_not_contain: [], indexer_id: null });
    } catch {
      customAlert('Failed to add release profile', 'error');
    }
  };

  const handleUpdateReleaseProfile = async (profile) => {
    try {
      await api.put(`/release-profiles/${profile.id}`, profile);
      setEditingReleaseProfile(null);
      fetchReleaseProfiles();
      customAlert('Release profile updated!', 'success');
    } catch {
      customAlert('Failed to update release profile', 'error');
    }
  };

  const handleDeleteReleaseProfile = async (id) => {
    try {
      await api.delete(`/release-profiles/${id}`);
      fetchReleaseProfiles();
      customAlert('Release profile deleted!', 'success');
    } catch {
      customAlert('Failed to delete release profile', 'error');
    }
  };

  const currentPageMeta = SETTINGS_PAGES.find((p) => p.id === activePage);
  const PageIcon = currentPageMeta?.icon || Settings2;
  const isDirty = Boolean(savedSnapshot) && JSON.stringify(settings) !== JSON.stringify(savedSnapshot);
  const showSaveBar =
    isDirty &&
    ((activePage === 'general' && generalSection !== 'all') ||
      (activePage === 'services' && Boolean(serviceSection)) ||
      (activePage === 'media' && (mediaSection === 'naming' || mediaSection === 'library')));

  useEffect(() => {
    if (!showSaveBar) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [showSaveBar]);

  const mediaConnCount = [
    settings.tmdbApiKey,
    settings.simklAccessToken || (settings.simklClientId && settings.simklClientSecret),
    settings.plexUrl && settings.plexToken,
    settings.jellyfinUrl && settings.jellyfinApiKey,
    settings.embyUrl && settings.embyApiKey,
  ].filter(Boolean).length;

  const notifConnCount = [
    settings.discordWebhookUrl,
    settings.telegramBotToken && settings.telegramChatId,
    settings.pushoverAppToken && settings.pushoverUserKey,
  ].filter(Boolean).length;

  const subConnCount = [settings.osApiKey, settings.subdlApiKey, settings.subsourceApiKey].filter(Boolean).length;
  const aiConnCount = [settings.geminiApiKey, settings.deepseekApiKey, settings.claudeApiKey].filter(Boolean).length;
  const prowlarrConfigured = Boolean(settings.prowlarrUrl && settings.prowlarrApiKey);
  const totalIndexers = (prowlarrConfigured ? 1 : 0) + indexers.length;

  const backTarget =
    activePage === 'general' && generalSection !== 'all'
      ? { tab: 'general', label: 'Back to General' }
      : activePage === 'services' && serviceSection
        ? { tab: 'services', label: 'Back to Services' }
        : activePage === 'media' && mediaSection !== 'all'
          ? { tab: 'media', label: 'Back to Media' }
          : { tab: 'hub', label: 'Back to Settings' };

  const SUB_SECTION_LABELS = {
    preferences: 'Preferences',
    notifications: 'Notifications',
    connections: 'Media & Metadata',
    indexers: 'Indexers',
    clients: 'Download Clients',
    subtitles: 'Subtitles',
    ai: 'AI Providers',
    profiles: 'Quality Profiles',
    'release-profiles': 'Release Profiles',
    naming: 'Media Naming',
    library: 'Library Management',
  };

  const pageTitleParts = [{ tab: 'hub', label: 'Settings' }];
  if (activePage === 'general') {
    pageTitleParts.push({ tab: 'general', label: 'General' });
    if (generalSection !== 'all') pageTitleParts.push({ tab: generalSection, label: SUB_SECTION_LABELS[generalSection] || generalSection });
  } else if (activePage === 'users') {
    pageTitleParts.push({ tab: 'general', label: 'General' }, { tab: 'users', label: 'Users & Access' });
  } else if (activePage === 'services') {
    pageTitleParts.push({ tab: 'services', label: 'Services' });
    if (serviceSection) pageTitleParts.push({ tab: serviceSection, label: SUB_SECTION_LABELS[serviceSection] || serviceSection });
  } else if (activePage === 'media') {
    pageTitleParts.push({ tab: 'media', label: 'Media' });
    if (mediaSection !== 'all') pageTitleParts.push({ tab: mediaSection, label: SUB_SECTION_LABELS[mediaSection] || mediaSection });
  }

  const titleRef = useRef(null);
  const titleKey = pageTitleParts.map((p) => p.label).join('>');

  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return undefined;

    const fitHeading = () => {
      el.style.fontSize = '';
      if (window.innerWidth >= 640) return;

      const leaf = el.querySelector('[data-title-leaf]');
      let size = parseFloat(window.getComputedStyle(el).fontSize) || 20;
      const minSize = 13;

      while (
        size > minSize &&
        (el.scrollWidth > el.clientWidth + 1 ||
          (leaf && leaf.scrollWidth > leaf.clientWidth + 1))
      ) {
        size -= 0.5;
        el.style.fontSize = `${size}px`;
      }
    };

    fitHeading();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(fitHeading);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => observer.disconnect();
  }, [titleKey]);

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div ref={headerRef} className="flex flex-col gap-3">
        {activePage !== 'hub' && (
          <div>
            <Button
              variant="secondary"
              size="sm"
              icon={ArrowLeft}
              onClick={() => navigateToTab(backTarget.tab)}
            >
              {backTarget.label}
            </Button>
          </div>
        )}

        <div className="min-w-0">
          <h1
            ref={titleRef}
            className="text-xl sm:text-3xl font-bold tracking-tight text-slate-100 font-display flex items-center gap-1.5 sm:gap-2 whitespace-nowrap overflow-hidden !mb-0"
          >
            <PageIcon className="w-6 h-6 sm:w-7 sm:h-7 text-cyan-400 shrink-0 mr-0.5 sm:mr-1" />
            {pageTitleParts.map((part, idx) => {
              const isLast = idx === pageTitleParts.length - 1;
              return (
                <span
                  key={`${part.tab}-${idx}`}
                  className={`inline-flex items-center gap-1 sm:gap-2 ${isLast ? 'min-w-0' : 'shrink-0'}`}
                >
                  {idx > 0 && <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5 text-slate-500 shrink-0 translate-y-[2.5px] sm:translate-y-[3px]" />}
                  {isLast ? (
                    <span data-title-leaf className="truncate">{part.label}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => navigateToTab(part.tab)}
                      className="text-slate-300 hover:text-cyan-300 transition-colors cursor-pointer"
                    >
                      {part.label}
                    </button>
                  )}
                </span>
              );
            })}
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 !mb-0 font-sans">
            {currentPageMeta
              ? currentPageMeta.description
              : 'Configure your account, connected services, and media automation rules.'}
          </p>
        </div>
      </div>

      <StickyBar visible={stickyVisible} />

      <div
        className="space-y-6 pt-1 pb-24 min-h-[60vh]"
        style={{ paddingBottom: 'calc(6rem + env(safe-area-inset-bottom))' }}
      >
        {status.message && (
          <div
            className={`w-full flex items-center space-x-2 p-4 rounded-xl ${
              status.type === 'success'
                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                : 'bg-red-500/10 text-red-400 border border-red-500/20'
            }`}
          >
            {status.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : (
              <AlertCircle className="w-5 h-5" />
            )}
            <span className="font-medium">{status.message}</span>
          </div>
        )}

        {activePage === 'hub' ? (
          <SettingsHub
            settings={settings}
            clients={clients}
            profiles={profiles}
            paths={paths}
            onSelectPage={navigateToTab}
          />
        ) : (
          <Suspense fallback={<LoadingState className="py-16" />}>
            {activePage === 'general' && generalSection === 'all' && (
              <SectionGrid
                onSelect={navigateToTab}
                items={[
                  {
                    id: 'preferences',
                    title: 'Preferences',
                    description: 'Auth, 2FA, timezone & backups',
                    icon: Sliders,
                    badge: (
                      <SettingsBadge tone={settings.authEnabled ? 'success' : 'neutral'}>
                        {settings.authEnabled ? 'Auth enabled' : 'Auth off'}
                      </SettingsBadge>
                    ),
                  },
                  {
                    id: 'notifications',
                    title: 'Notifications',
                    description: 'Alert channels & triggers',
                    icon: Bell,
                    badge: (
                      <SettingsBadge tone={notifConnCount > 0 ? 'success' : 'neutral'}>
                        {notifConnCount} connected
                      </SettingsBadge>
                    ),
                  },
                  {
                    id: 'users',
                    title: 'Users & Access',
                    description: 'Accounts, roles & quotas',
                    icon: Users,
                    badge: <SettingsBadge tone="info">Access control</SettingsBadge>,
                  },
                ]}
              />
            )}

            {activePage === 'general' && generalSection === 'preferences' && (
              <GeneralTab
                settings={settings}
                setSettings={setSettings}
                onNavigateTab={navigateToTab}
                handleSave={handleSave}
              />
            )}

            {activePage === 'general' && generalSection === 'notifications' && (
              <ServicesPage
                settings={settings}
                setSettings={setSettings}
                clients={clients}
                indexers={indexers}
                clientStatuses={clientStatuses}
                handleAddEntity={handleAddEntity}
                handleDeleteEntity={handleDeleteEntity}
                fetchSettings={fetchSettings}
                keyStatuses={keyStatuses}
                simklDeviceCode={simklDeviceCode}
                simklUserCode={simklUserCode}
                simklVerificationUrl={simklVerificationUrl}
                simklPolling={simklPolling}
                connectSimkl={connectSimkl}
                initialSection="notifications"
                onPersisted={(patch) =>
                  setSavedSnapshot((prev) => (prev ? { ...prev, ...patch } : prev))
                }
              />
            )}

            {activePage === 'users' && <UsersTab />}

            {activePage === 'services' && !serviceSection && (
              <SectionGrid
                onSelect={navigateToTab}
                items={[
                  {
                    id: 'connections',
                    title: 'Media & Metadata',
                    description: 'TMDB, Simkl, Plex, Jellyfin, Emby',
                    icon: Network,
                    badge: (
                      <SettingsBadge tone={mediaConnCount > 0 ? 'success' : 'neutral'}>
                        {mediaConnCount} connected
                      </SettingsBadge>
                    ),
                  },
                  {
                    id: 'indexers',
                    title: 'Indexers',
                    description: 'Prowlarr, Jackett & Torznab',
                    icon: Search,
                    badge: (
                      <SettingsBadge tone={totalIndexers > 0 ? 'success' : 'neutral'}>
                        {totalIndexers > 0 ? `${totalIndexers} configured` : 'Not configured'}
                      </SettingsBadge>
                    ),
                  },
                  {
                    id: 'clients',
                    title: 'Download Clients',
                    description: 'Torrent & Usenet clients',
                    icon: Download,
                    badge: (
                      <SettingsBadge tone={clients.length > 0 ? 'success' : 'neutral'}>
                        {clients.length} {clients.length === 1 ? 'client' : 'clients'}
                      </SettingsBadge>
                    ),
                  },
                  {
                    id: 'subtitles',
                    title: 'Subtitle Providers',
                    description: 'Subtitle sources & languages',
                    icon: Languages,
                    badge: (
                      <SettingsBadge tone={subConnCount > 0 ? 'success' : 'neutral'}>
                        {subConnCount} connected
                      </SettingsBadge>
                    ),
                  },
                  {
                    id: 'ai',
                    title: 'AI Providers',
                    description: 'Google Translate, Gemini & Claude',
                    icon: Bot,
                    badge: (
                      <SettingsBadge tone={aiConnCount > 0 ? 'success' : 'info'}>
                        {aiConnCount > 0 ? `${aiConnCount} connected` : 'Free built-in'}
                      </SettingsBadge>
                    ),
                  },
                ]}
              />
            )}

            {activePage === 'services' && serviceSection && (
              <ServicesPage
                settings={settings}
                setSettings={setSettings}
                clients={clients}
                indexers={indexers}
                clientStatuses={clientStatuses}
                handleAddEntity={handleAddEntity}
                handleDeleteEntity={handleDeleteEntity}
                fetchSettings={fetchSettings}
                keyStatuses={keyStatuses}
                simklDeviceCode={simklDeviceCode}
                simklUserCode={simklUserCode}
                simklVerificationUrl={simklVerificationUrl}
                simklPolling={simklPolling}
                connectSimkl={connectSimkl}
                initialSection={serviceSection}
                onPersisted={(patch) =>
                  setSavedSnapshot((prev) => (prev ? { ...prev, ...patch } : prev))
                }
              />
            )}

            {activePage === 'media' && mediaSection === 'all' && (
              <SectionGrid
                onSelect={navigateToTab}
                items={[
                  {
                    id: 'profiles',
                    title: 'Quality Profiles',
                    description: 'Resolutions & quality rules',
                    icon: Settings2,
                    badge: (
                      <SettingsBadge tone={profiles.length > 0 ? 'info' : 'neutral'}>
                        {profiles.length} {profiles.length === 1 ? 'profile' : 'profiles'}
                      </SettingsBadge>
                    ),
                  },
                  {
                    id: 'release-profiles',
                    title: 'Release Profiles',
                    description: 'Preferred & blocked terms',
                    icon: ShieldAlert,
                    badge: (
                      <SettingsBadge tone={releaseProfiles.length > 0 ? 'info' : 'neutral'}>
                        {releaseProfiles.length} {releaseProfiles.length === 1 ? 'rule' : 'rules'}
                      </SettingsBadge>
                    ),
                  },
                  {
                    id: 'naming',
                    title: 'Media Naming',
                    description: 'Folder & file naming templates',
                    icon: FileText,
                    badge: <SettingsBadge tone="neutral">Templates</SettingsBadge>,
                  },
                  {
                    id: 'library',
                    title: 'Library Management',
                    description: 'Root folders & library scans',
                    icon: FolderTree,
                    badge: (
                      <SettingsBadge tone={paths.length > 0 ? 'success' : 'neutral'}>
                        {paths.length} {paths.length === 1 ? 'folder' : 'folders'}
                      </SettingsBadge>
                    ),
                  },
                ]}
              />
            )}

            {activePage === 'media' && mediaSection !== 'all' && (
              <MediaRulesPage
                initialSection={mediaSection}
                onSectionChange={(sec) => {
                  setMediaSection(sec);
                  setSearchParams({ tab: sec });
                }}
                profilesProps={{
                  profiles,
                  newProfile,
                  setNewProfile,
                  editingProfile,
                  setEditingProfile,
                  handleAddEntity,
                  handleDeleteEntity,
                  fetchSettings,
                  setStatus,
                  settings,
                  setSettings,
                  handleSave,
                }}
                releaseProfilesProps={{
                  releaseProfiles,
                  indexers,
                  newProfile: newReleaseProfile,
                  setNewProfile: setNewReleaseProfile,
                  editingProfile: editingReleaseProfile,
                  setEditingProfile: setEditingReleaseProfile,
                  handleAddProfile: handleAddReleaseProfile,
                  handleUpdateProfile: handleUpdateReleaseProfile,
                  handleDeleteProfile: handleDeleteReleaseProfile,
                }}
                namingProps={{
                  settings,
                  setSettings,
                  handleSave: saveNaming,
                }}
                libraryProps={{
                  paths,
                  newPath,
                  newPathType,
                  setNewPath,
                  setNewPathType,
                  handleAddPath,
                  fetchPaths,
                  handleScan,
                  handleStopScan,
                  isScanning,
                  scanProgress,
                  scanResults,
                  isStaleResults,
                  setScanResults,
                  setIsStaleResults,
                  settings,
                  setSettings,
                  onNavigateTab: navigateToTab,
                }}
              />
            )}
          </Suspense>
        )}
      </div>

      {showSaveBar && (
        <div
          className="sticky bottom-5 z-50 mx-auto w-full max-w-xl rounded-2xl border border-cyan-500/45 bg-[#132238]/95 backdrop-blur-md px-4 py-3 ring-1 ring-cyan-500/15 shadow-[0_14px_40px_rgba(0,0,0,0.85),0_0_24px_rgba(34,211,238,0.14)] animate-fade-in-fast"
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-300">
              <span className="h-2 w-2 rounded-full bg-amber-400 shrink-0" />
              Unsaved changes
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => savedSnapshot && setSettings(savedSnapshot)}
              >
                Reset
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                icon={saving ? Loader2 : CheckCircle2}
                loading={saving}
                onClick={handleSave}
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

