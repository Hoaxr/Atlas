import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  User, Lock, Mail, ArrowRight, ArrowLeft, ShieldCheck, Check,
  FolderOpen, Film, Tv, Music, BookOpen, DownloadCloud, HardDrive,
  Search, Sparkles, CheckCircle2, Plus, Trash2, Folder, ChevronUp, Loader2, SkipForward, Link
} from 'lucide-react';
import api from '../lib/api';
import { customAlert } from '../utils/alerts';
import PasswordInput from '../components/shared/PasswordInput';
import CustomSelect from '../components/shared/CustomSelect';
import Button from '../components/shared/Button';
import ToggleRow from '../components/shared/ToggleRow';
import AtlasLogo from '../components/common/AtlasLogo';
import { invalidateSettingsCache } from '../lib/useSettings';
import { LIBRARY_MENU_ITEMS } from '../utils/menuItems';
import TIMEZONE_OPTIONS from '../utils/timezoneOptions';
import LanguagePills, { SEARCH_LANGUAGE_OPTIONS } from '../components/settings/LanguagePills';
import IntegrationsStep from './setup/IntegrationsStep';

const WIZARD_STEPS = [
  { id: 'account',   label: 'Account',   icon: ShieldCheck, required: true },
  { id: 'libraries', label: 'Libraries', icon: FolderOpen,  required: false },
  { id: 'client',    label: 'Downloads', icon: DownloadCloud, required: false },
  { id: 'indexer',   label: 'Indexer',   icon: Search,      required: false },
  { id: 'essentials',label: 'Essentials',icon: Sparkles,    required: true },
  { id: 'integrations', label: 'Integrations', icon: Link,   required: false },
  { id: 'done',      label: 'Ready',     icon: CheckCircle2,required: false },
];

const LIBRARY_TYPES = [
  { type: 'movies',    label: 'Movies',    icon: Film,          placeholder: '/data/movies' },
  { type: 'tv',        label: 'TV Shows',  icon: Tv,            placeholder: '/data/tvshows' },
  { type: 'music',     label: 'Music',     icon: Music,         placeholder: '/data/music' },
  { type: 'books',     label: 'Books',     icon: BookOpen,      placeholder: '/data/books' },
  { type: 'downloads', label: 'Downloads', icon: HardDrive,     placeholder: '/data/downloads' },
];

const LIBRARY_TYPE_MENU_PATH = {
  movies: '/movies',
  tv: '/shows',
  music: '/music',
  books: '/books',
};

const CLIENT_TYPES = [
  { value: 'qbittorrent',  label: 'qBittorrent',  defaultPort: 8080 },
  { value: 'transmission', label: 'Transmission', defaultPort: 9091 },
  { value: 'deluge',       label: 'Deluge',       defaultPort: 8112 },
  { value: 'rtorrent',     label: 'rTorrent',     defaultPort: 8080 },
  { value: 'nzbget',       label: 'NZBGet',       defaultPort: 6789 },
  { value: 'sabnzbd',      label: 'SABnzbd',      defaultPort: 8080 },
];

const LANDING_OPTIONS = [
  { value: '/tracker', label: 'Tracker (Default)' },
  { value: '/movies',  label: 'Movies' },
  { value: '/shows',   label: 'TV Shows' },
  { value: '/music',   label: 'Music' },
  { value: '/books',   label: 'Books' },
  { value: '/discover',label: 'Discover' },
];

const SETUP_STEP_KEY = 'atlas_setup_step';

export default function Setup() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);
  const [statusError, setStatusError] = useState(false);
  const [isPreview, setIsPreview] = useState(false);

  const [step, setStep] = useState(() => {
    const saved = Number(sessionStorage.getItem(SETUP_STEP_KEY));
    return Number.isFinite(saved) && saved >= 0 && saved < WIZARD_STEPS.length ? saved : 0;
  });

  // Track what the user configured vs skipped for the summary screen
  const [summary, setSummary] = useState({
    account: false,
    libraries: null,
    client: false,
    indexer: false,
    essentials: false,
    integrations: false,
  });

  // Step 1: Admin Account
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingStep, setSavingStep] = useState(false);

  // Step 2: Library Paths
  const [paths, setPaths] = useState([]);
  const [disabledMenuItems, setDisabledMenuItems] = useState([]);
  const [newPathType, setNewPathType] = useState('movies');
  const [newPath, setNewPath] = useState('');
  const [loadingPaths, setLoadingPaths] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [browseDir, setBrowseDir] = useState('/');
  const [browseEntries, setBrowseEntries] = useState([]);
  const [browseParent, setBrowseParent] = useState(null);

  // Step 3: Download Client
  const [clientForm, setClientForm] = useState({
    name: 'qBittorrent',
    type: 'qbittorrent',
    host: 'localhost',
    port: 8080,
    username: '',
    password: '',
  });
  const [testingClient, setTestingClient] = useState(false);
  const [clientTestResult, setClientTestResult] = useState(null);

  // Step 4: Indexer (Prowlarr)
  const [prowlarrUrl, setProwlarrUrl] = useState('');
  const [prowlarrApiKey, setProwlarrApiKey] = useState('');
  const [testingIndexer, setTestingIndexer] = useState(false);
  const [indexerTestResult, setIndexerTestResult] = useState(null);

  // Step 5: Essentials
  const [tmdbApiKey, setTmdbApiKey] = useState('');
  const [testingTmdb, setTestingTmdb] = useState(false);
  const [tmdbTestResult, setTmdbTestResult] = useState(null);
  const [timezone, setTimezone] = useState('');
  const [landingPage, setLandingPage] = useState('/tracker');
  const [subtitleLangs, setSubtitleLangs] = useState(['en']);

  // Step 7: Finish
  const [scanOnFinish, setScanOnFinish] = useState(true);

  const goToStep = useCallback((nextIdx) => {
    setStep(nextIdx);
    try {
      sessionStorage.setItem(SETUP_STEP_KEY, String(nextIdx));
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const preview = params.has('preview') || params.has('test');
    setIsPreview(preview);

    api.get('/auth/status')
      .then((res) => {
        if (!active) return;
        const needs = !!res.data?.data?.needsSetup;
        const hasSessionStep = sessionStorage.getItem(SETUP_STEP_KEY) !== null;
        const hasToken = Boolean(localStorage.getItem('atlas_token'));

        if (!needs && !preview && !(hasSessionStep && hasToken)) {
          navigate('/login', { replace: true });
          return;
        }
        // If setup was already completed in step 1 and user refreshed mid-wizard
        if (!needs && hasSessionStep && hasToken) {
          setSummary((prev) => ({ ...prev, account: true }));
        }
      })
      .catch(() => {
        if (active) setStatusError(true);
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    return () => { active = false; };
  }, [navigate]);

  useEffect(() => {
    if (checking || step !== 1 || isPreview || !localStorage.getItem('atlas_token')) return undefined;

    let active = true;
    setLoadingPaths(true);
    Promise.all([api.get('/library/paths'), api.get('/settings')])
      .then(([pathsRes, settingsRes]) => {
        if (!active) return;
        setPaths(Array.isArray(pathsRes.data?.data) ? pathsRes.data.data : []);
        setDisabledMenuItems(
          Array.isArray(settingsRes.data?.data?.disabledMenuItems)
            ? settingsRes.data.data.disabledMenuItems
            : []
        );
      })
      .catch(() => {
        if (active) customAlert('Could not load saved library and menu settings', 'error');
      })
      .finally(() => {
        if (active) setLoadingPaths(false);
      });

    return () => { active = false; };
  }, [checking, step, isPreview]);

  useEffect(() => {
    const selectedMenuPath = LIBRARY_TYPE_MENU_PATH[newPathType];
    if (!selectedMenuPath || !disabledMenuItems.includes(selectedMenuPath)) return;

    const fallbackType = LIBRARY_TYPES.find(({ type }) => {
      const menuPath = LIBRARY_TYPE_MENU_PATH[type];
      return !menuPath || !disabledMenuItems.includes(menuPath);
    });
    if (fallbackType) setNewPathType(fallbackType.type);
  }, [disabledMenuItems, newPathType]);

  const loadFolder = async (dirPath, updatePath = false) => {
    setBrowsing(true);
    try {
      const res = await api.get('/library/filesystem/browse', { params: { path: dirPath } });
      if (res.data?.status === 'success') {
        const data = res.data.data;
        const currentPath = data.currentPath || dirPath;
        setBrowseDir(currentPath);
        setBrowseParent(data.parentPath || null);
        setBrowseEntries(data.directories || []);
        if (updatePath) setNewPath(currentPath);
      }
    } catch {
      customAlert('Could not browse directory', 'error');
    } finally {
      setBrowsing(false);
    }
  };

  // Step 1 Submit
  const handleAccountSubmit = async (e) => {
    e.preventDefault();
    if (!username.trim() || username.trim().length < 3) {
      customAlert('Username must be at least 3 characters', 'error');
      return;
    }
    if (!password || password.length < 8) {
      customAlert('Password must be at least 8 characters long', 'error');
      return;
    }
    if (password !== confirmPassword) {
      customAlert('Passwords do not match', 'error');
      return;
    }

    if (isPreview) {
      setSummary((prev) => ({ ...prev, account: true }));
      goToStep(1);
      return;
    }

    setSavingStep(true);
    try {
      const res = await api.post('/auth/setup', {
        username: username.trim(),
        email: email.trim() || undefined,
        password,
      });
      if (res.data?.status === 'success') {
        if (res.data.data?.token) {
          localStorage.setItem('atlas_token', res.data.data.token);
          localStorage.setItem('atlas_user', JSON.stringify(res.data.data.user));
        }
        setSummary((prev) => ({ ...prev, account: true }));
        customAlert('Admin account created!', 'success');
        goToStep(1);
      }
    } catch (err) {
      customAlert(err.response?.data?.message || 'Setup failed', 'error');
    } finally {
      setSavingStep(false);
    }
  };

  // Step 2: Add / Remove Library Path
  const handleAddPath = async (e) => {
    e.preventDefault();
    const trimmed = newPath.trim();
    if (!trimmed) return;

    if (isPreview) {
      setPaths((prev) => prev.some((item) => item.path === trimmed)
        ? prev
        : [...prev, { id: Date.now(), path: trimmed, type: newPathType }]);
      setNewPath('');
      return;
    }

    setSavingStep(true);
    try {
      const res = await api.post('/library/paths', { path: trimmed, type: newPathType });
      const created = res.data?.data || { id: Date.now(), path: trimmed, type: newPathType };
      setPaths((prev) => prev.some((item) => item.id === created.id || item.path === created.path)
        ? prev
        : [...prev, created]);
      setNewPath('');
      customAlert('Library path added', 'success');
    } catch (err) {
      customAlert(err.response?.data?.message || 'Failed to add path', 'error');
    } finally {
      setSavingStep(false);
    }
  };

  const handleRemovePath = async (id) => {
    if (isPreview) {
      setPaths((prev) => prev.filter((p) => p.id !== id));
      return;
    }
    try {
      await api.delete(`/library/paths/${id}`);
      setPaths((prev) => prev.filter((p) => p.id !== id));
    } catch {
      customAlert('Failed to remove path', 'error');
    }
  };

  const handleContinueLibraries = async () => {
    if (!isPreview) {
      setSavingStep(true);
      try {
        await api.post('/settings', { disabledMenuItems });
        invalidateSettingsCache();
      } catch (err) {
        customAlert(err.response?.data?.message || 'Failed to save menu visibility', 'error');
        return;
      } finally {
        setSavingStep(false);
      }
    }

    setSummary((prev) => ({ ...prev, libraries: paths.length }));
    goToStep(2);
  };

  // Step 3: Save Download Client
  const handleSaveClient = async (e) => {
    e.preventDefault();
    if (!clientForm.host.trim()) {
      customAlert('Host is required', 'error');
      return;
    }
    if (isPreview) {
      setSummary((prev) => ({ ...prev, client: true }));
      goToStep(3);
      return;
    }
    setSavingStep(true);
    setClientTestResult(null);
    try {
      await api.post('/settings/clients', {
        ...clientForm,
        port: Number(clientForm.port) || 8080,
      });
      setSummary((prev) => ({ ...prev, client: true }));
      customAlert('Download client saved!', 'success');
      goToStep(3);
    } catch (err) {
      setClientTestResult({ ok: false, message: err.response?.data?.message || 'Failed to save client' });
    } finally {
      setSavingStep(false);
    }
  };

  const handleTestClient = async () => {
    if (!clientForm.host.trim()) {
      setClientTestResult({ ok: false, message: 'Host is required' });
      return;
    }
    if (isPreview) {
      setClientTestResult({ ok: false, message: 'Connection testing is unavailable in preview mode' });
      return;
    }

    setTestingClient(true);
    setClientTestResult(null);
    try {
      const res = await api.post('/settings/clients/test', {
        ...clientForm,
        port: Number(clientForm.port) || 8080,
      });
      const connected = res.data?.status === 'success';
      setClientTestResult({
        ok: connected,
        message: connected ? 'Connection successful' : res.data?.message || 'Connection test failed',
      });
    } catch (err) {
      setClientTestResult({
        ok: false,
        message: err.response?.data?.message || 'Connection test failed',
      });
    } finally {
      setTestingClient(false);
    }
  };

  // Step 4: Test & Save Indexer
  const handleTestIndexer = async () => {
    if (!prowlarrUrl.trim() || !prowlarrApiKey.trim()) {
      customAlert('Enter Prowlarr URL and API Key first', 'error');
      return;
    }
    setTestingIndexer(true);
    setIndexerTestResult(null);
    try {
      await api.post('/settings/prowlarr/test', {
        url: prowlarrUrl.trim(),
        apiKey: prowlarrApiKey.trim(),
      });
      setIndexerTestResult({ ok: true, message: 'Connection successful' });
    } catch (err) {
      setIndexerTestResult({ ok: false, message: err.response?.data?.message || 'Connection failed' });
    } finally {
      setTestingIndexer(false);
    }
  };

  const handleSaveIndexer = async (e) => {
    e.preventDefault();
    if (!prowlarrUrl.trim() || !prowlarrApiKey.trim()) {
      customAlert('Prowlarr URL and API Key are required (or click Skip)', 'error');
      return;
    }
    if (isPreview) {
      setSummary((prev) => ({ ...prev, indexer: true }));
      goToStep(4);
      return;
    }
    setSavingStep(true);
    try {
      await api.post('/settings', {
        prowlarrUrl: prowlarrUrl.trim(),
        prowlarrApiKey: prowlarrApiKey.trim(),
      });
      setSummary((prev) => ({ ...prev, indexer: true }));
      customAlert('Indexer saved!', 'success');
      goToStep(4);
    } catch (err) {
      customAlert(err.response?.data?.message || 'Failed to save indexer', 'error');
    } finally {
      setSavingStep(false);
    }
  };

  const handleTestTmdb = async () => {
    if (isPreview) {
      setTmdbTestResult({ ok: false, message: 'Connection testing is unavailable in preview mode' });
      return;
    }

    setTestingTmdb(true);
    setTmdbTestResult(null);
    try {
      const res = await api.post('/settings/service/test', {
        service: 'tmdb',
        apiKey: tmdbApiKey.trim(),
      });
      const connected = res.data?.status === 'success';
      setTmdbTestResult({
        ok: connected,
        message: connected ? 'Connection successful' : res.data?.message || 'Connection test failed',
      });
    } catch (err) {
      setTmdbTestResult({
        ok: false,
        message: err.response?.data?.message || 'Connection test failed',
      });
    } finally {
      setTestingTmdb(false);
    }
  };

  // Step 5: Save Essentials
  const handleSaveEssentials = async (e) => {
    e.preventDefault();
    if (!isPreview && !tmdbApiKey.trim()) {
      customAlert('A TMDB API key is required for movie and TV libraries.', 'error');
      return;
    }
    try { localStorage.setItem('atlas_landing_page', landingPage); } catch { /* ignore */ }

    if (isPreview) {
      setSummary((prev) => ({ ...prev, essentials: true }));
      goToStep(5);
      return;
    }
    setSavingStep(true);
    try {
      const payload = {
        providerLangs: subtitleLangs,
        tmdbApiKey: tmdbApiKey.trim(),
        timezone,
      };
      await api.post('/settings', payload);
      setSummary((prev) => ({ ...prev, essentials: true }));
      goToStep(5);
    } catch (err) {
      customAlert(err.response?.data?.message || 'Failed to save preferences', 'error');
    } finally {
      setSavingStep(false);
    }
  };

  const handleFinish = () => {
    try { sessionStorage.removeItem(SETUP_STEP_KEY); } catch { /* ignore */ }
    if (!isPreview && scanOnFinish && paths.length > 0) {
      api.post('/library/scan', { mode: 'full' }).catch(() => {});
    }
    navigate(landingPage || '/', { replace: true });
  };

  const handleSkipAll = () => {
    try { sessionStorage.removeItem(SETUP_STEP_KEY); } catch { /* ignore */ }
    navigate('/', { replace: true });
  };

  if (checking) return null;

  const currentStepObj = WIZARD_STEPS[step];
  const completedSteps = [
    summary.account,
    summary.libraries !== null,
    summary.client,
    summary.indexer,
    summary.essentials,
    summary.integrations,
  ];

  return (
    <div
      className="min-h-screen w-full bg-[#080f1a] flex flex-col items-center justify-center p-4 sm:p-6 relative overflow-x-hidden"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {/* Ambient Atlas background glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[560px] h-[360px] bg-cyan-500/10 blur-[140px] rounded-full" />
      </div>

      <div className="w-full max-w-2xl relative z-10 space-y-6 my-auto py-4">
        {/* Header & Logo */}
        <div className="flex flex-col items-center text-center">
          <AtlasLogo
            variant="lockup"
            className="h-11 sm:h-12 w-auto drop-shadow-[0_0_18px_rgba(56,189,248,0.35)] mb-3"
          />
          <p className="text-xs sm:text-sm text-slate-400">
            First-time setup · Step {step + 1} of {WIZARD_STEPS.length}
          </p>
        </div>

        {/* Stepper Bar */}
        <div className="flex flex-nowrap items-center gap-1 bg-[#0d1829]/80 border border-[#1c2d46] rounded-2xl p-1.5 sm:p-2 overflow-x-auto scrollbar-none">
          {WIZARD_STEPS.map((s, idx) => {
            const Icon = s.icon;
            const isDone = idx < step && Boolean(completedSteps[idx]);
            const isActive = idx === step;
            return (
              <div
                key={s.id}
                className={`flex min-w-0 flex-1 items-center justify-center gap-1 px-1 py-1.5 rounded-xl text-[10px] sm:text-[11px] font-semibold transition-all ${
                  isActive
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 shadow-sm'
                    : isDone
                      ? 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/20'
                      : 'text-slate-500 border border-transparent'
                }`}
              >
                {isDone ? <Check className="w-3 h-3 shrink-0" /> : <Icon className="w-3 h-3 shrink-0" />}
                <span className="whitespace-nowrap">{s.label}</span>
              </div>
            );
          })}
        </div>

        {/* Main Card */}
        <div className="bg-[#0d1829]/95 border border-[#1c2d46] rounded-2xl p-5 sm:p-8 shadow-2xl shadow-black/60 backdrop-blur-md">
          {statusError && (
            <div className="mb-5 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs">
              Backend connection unreachable. Make sure the Atlas server is running.
            </div>
          )}

          {/* ── STEP 1: Admin Account ─────────────────────────────────────── */}
          {step === 0 && (
            <form onSubmit={handleAccountSubmit} className="space-y-5">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Create Administrator Account</h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  Set up your admin login to manage Atlas, libraries, and users.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Username</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin"
                      autoCapitalize="none"
                      autoCorrect="off"
                      className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Email <span className="text-slate-500 font-normal">(optional)</span>
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@example.com"
                      className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                    <PasswordInput
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min. 8 characters"
                      className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl pl-10 pr-10 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Confirm Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                    <PasswordInput
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repeat password"
                      className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl pl-10 pr-10 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                      required
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" loading={savingStep} icon={ArrowRight}>
                  Create Account & Continue
                </Button>
              </div>
            </form>
          )}

          {/* ── STEP 2: Media Libraries ───────────────────────────────────── */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Media Libraries</h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  Add folders for the media types you want Atlas to manage. You can add more later in Settings.
                </p>
              </div>

              {/* Type selector pills */}
              <div className="flex flex-wrap gap-1.5">
                {LIBRARY_TYPES.filter((lt) => {
                  const menuPath = LIBRARY_TYPE_MENU_PATH[lt.type];
                  return !menuPath || !disabledMenuItems.includes(menuPath);
                }).map((lt) => {
                  const Icon = lt.icon;
                  const active = newPathType === lt.type;
                  const configured = paths.some((path) => path.type === lt.type);
                  return (
                    <button
                      key={lt.type}
                      type="button"
                      onClick={() => setNewPathType(lt.type)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-all ${
                        configured
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : active
                          ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                          : 'bg-[#08101c] text-slate-300 border-[#1c2d46] hover:border-slate-600'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {lt.label}
                    </button>
                  );
                })}
              </div>

              <form onSubmit={handleAddPath} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newPath}
                  onChange={(e) => setNewPath(e.target.value)}
                  placeholder={LIBRARY_TYPES.find((t) => t.type === newPathType)?.placeholder || '/data/media'}
                  className="flex-1 bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                />
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => loadFolder(newPath.trim() || '/')}
                    icon={Folder}
                  >
                    Browse
                  </Button>
                  <Button type="submit" variant="primary" loading={savingStep} icon={Plus}>
                    Add
                  </Button>
                </div>
              </form>

              {/* Inline Folder Browser */}
              {browseEntries.length > 0 || browsing ? (
                <div className="bg-[#08101c] border border-[#1c2d46] rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="font-mono truncate">{browseDir}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {browseParent && (
                        <button
                          type="button"
                          onClick={() => loadFolder(browseParent, true)}
                          className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-semibold"
                        >
                          <ChevronUp className="w-3.5 h-3.5" /> Up
                        </button>
                      )}
                    </div>
                  </div>
                  {browsing ? (
                    <div className="py-4 flex justify-center">
                      <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                    </div>
                  ) : (
                    <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1 custom-scrollbar">
                      {browseEntries.map((dir) => (
                        <button
                          key={dir.path}
                          type="button"
                          onClick={() => loadFolder(dir.path, true)}
                          className="text-left px-2.5 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-[#101e31] hover:text-white flex items-center gap-2 truncate"
                        >
                          <Folder className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          <span className="truncate font-mono">{dir.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {/* Added Paths List */}
              {loadingPaths && (
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Loading saved library and menu settings…
                </div>
              )}
              {paths.length > 0 && (
                <div className="space-y-2">
                  {paths.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#08101c] border border-[#1c2d46]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-[11px] uppercase font-bold px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shrink-0">
                          {p.type}
                        </span>
                        <span className="text-xs sm:text-sm font-mono text-slate-200 truncate">{p.path}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemovePath(p.id)}
                        className="text-slate-500 hover:text-rose-400 p-1 transition-colors shrink-0"
                        aria-label="Remove path"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-200">Library Menu Visibility</h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Choose which library sections appear in the menu. You can change these later in Settings.
                  </p>
                </div>
                <div className="space-y-2">
                  {LIBRARY_MENU_ITEMS.map((item) => (
                    <ToggleRow
                      key={item.path}
                      checked={!disabledMenuItems.includes(item.path)}
                      onChange={(e) => {
                        const visible = e.target.checked;
                        setDisabledMenuItems((current) => visible
                          ? current.filter((path) => path !== item.path)
                          : Array.from(new Set([...current, item.path]))
                        );
                      }}
                      title={`Show ${item.label} in menu`}
                      description="Toggle this library section in the navigation menu."
                    />
                  ))}
                </div>
              </div>

              <StepFooter
                onSkip={() => goToStep(2)}
                onContinue={handleContinueLibraries}
                submitLoading={savingStep || loadingPaths}
                continueLabel={paths.length > 0 ? 'Continue' : 'Continue without paths'}
              />
            </div>
          )}

          {/* ── STEP 3: Download Client ───────────────────────────────────── */}
          {step === 2 && (
            <form onSubmit={handleSaveClient} className="space-y-5">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Download Client</h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  Connect qBittorrent, Transmission, Deluge, or a Usenet client so Atlas can send downloads.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Client Type</label>
                  <CustomSelect
                    value={clientForm.type}
                    onChange={(e) => {
                      const val = e.target.value;
                      const found = CLIENT_TYPES.find((c) => c.value === val);
                      setClientForm((prev) => ({
                        ...prev,
                        type: val,
                        name: found?.label || val,
                        port: found?.defaultPort || prev.port,
                      }));
                    }}
                    options={CLIENT_TYPES.map((c) => ({ value: c.value, label: c.label }))}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Display Name</label>
                  <input
                    type="text"
                    value={clientForm.name}
                    onChange={(e) => setClientForm({ ...clientForm, name: e.target.value })}
                    placeholder="qBittorrent"
                    className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Host / IP</label>
                  <input
                    type="text"
                    value={clientForm.host}
                    onChange={(e) => setClientForm({ ...clientForm, host: e.target.value })}
                    placeholder="localhost or 192.168.1.10"
                    className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Port</label>
                  <input
                    type="number"
                    value={clientForm.port}
                    onChange={(e) => setClientForm({ ...clientForm, port: e.target.value })}
                    placeholder="8080"
                    className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Username</label>
                  <input
                    type="text"
                    value={clientForm.username}
                    onChange={(e) => setClientForm({ ...clientForm, username: e.target.value })}
                    placeholder="admin"
                    className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Password / API Key</label>
                  <PasswordInput
                    value={clientForm.password}
                    onChange={(e) => setClientForm({ ...clientForm, password: e.target.value })}
                    placeholder="Client password"
                    className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                  />
                </div>
              </div>

              <div className="flex items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={testingClient}
                  disabled={isPreview}
                  onClick={handleTestClient}
                >
                  Test Connection
                </Button>
                {clientTestResult && (
                  <span className={`text-xs ${clientTestResult.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {clientTestResult.message}
                  </span>
                )}
              </div>

              <StepFooter
                onBack={() => goToStep(1)}
                onSkip={() => goToStep(3)}
                submitLoading={savingStep}
                continueLabel="Save Client & Continue"
              />
            </form>
          )}

          {/* ── STEP 4: Indexer (Prowlarr) ────────────────────────────────── */}
          {step === 3 && (
            <form onSubmit={handleSaveIndexer} className="space-y-5">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Indexer (Prowlarr)</h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  Connect Prowlarr so Atlas can search indexers for movies, shows, music, and books.
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Prowlarr URL</label>
                  <input
                    type="url"
                    value={prowlarrUrl}
                    onChange={(e) => setProwlarrUrl(e.target.value)}
                    placeholder="http://localhost:9696"
                    className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">Prowlarr API Key</label>
                  <PasswordInput
                    value={prowlarrApiKey}
                    onChange={(e) => setProwlarrApiKey(e.target.value)}
                    placeholder="Paste your Prowlarr API key"
                    className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={testingIndexer}
                    onClick={handleTestIndexer}
                  >
                    Test Connection
                  </Button>
                  {indexerTestResult && (
                    <span className={`text-xs ${indexerTestResult.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {indexerTestResult.message}
                    </span>
                  )}
                </div>
              </div>

              <StepFooter
                onBack={() => goToStep(2)}
                onSkip={() => goToStep(4)}
                submitLoading={savingStep}
                continueLabel="Save Indexer & Continue"
              />
            </form>
          )}

          {/* ── STEP 5: Essentials & Preferences ──────────────────────────── */}
          {step === 4 && (
            <form onSubmit={handleSaveEssentials} className="space-y-5">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Essentials & Preferences</h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  A TMDB API key is required for movie and TV libraries. Choose your timezone, landing page, and preferred subtitle language.
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-1.5">
                    <label className="text-xs font-semibold text-slate-300">
                      TMDB API Key <span className="text-rose-400">*</span>
                    </label>
                    <a
                      href="https://www.themoviedb.org/settings/api?language=en-US"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-cyan-400 hover:text-cyan-300 underline underline-offset-2"
                    >
                      Get a free TMDB API key
                    </a>
                  </div>
                  <PasswordInput
                    value={tmdbApiKey}
                    onChange={(e) => setTmdbApiKey(e.target.value)}
                    placeholder="Enter your TMDB API key"
                    className="w-full bg-[#08101c] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                  />
                  <div className="flex items-center gap-3 mt-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={testingTmdb}
                      disabled={isPreview}
                      onClick={handleTestTmdb}
                    >
                      Test Connection
                    </Button>
                    {tmdbTestResult && (
                      <span className={`text-xs ${tmdbTestResult.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {tmdbTestResult.message}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">Timezone</label>
                    <CustomSelect
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      options={TIMEZONE_OPTIONS}
                      searchable
                      placeholder="Select timezone"
                    />
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      Used for local timing and release dates. Choose “No adjustment” to use US air dates as-is.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">Default Landing Page</label>
                    <CustomSelect
                      value={landingPage}
                      onChange={(e) => setLandingPage(e.target.value)}
                      options={LANDING_OPTIONS}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">Preferred Subtitle Language</label>
                    <LanguagePills
                      options={SEARCH_LANGUAGE_OPTIONS}
                      selected={subtitleLangs}
                      onChange={(languages) => setSubtitleLangs(languages.length ? languages : ['en'])}
                      className="mt-0"
                    />
                    <p className="text-[11px] text-slate-500 mt-1.5">
                      This selects the language Atlas searches for subtitles in, not the app interface language.
                    </p>
                  </div>
                </div>
              </div>

              <StepFooter
                onBack={() => goToStep(3)}
                submitLoading={savingStep}
                continueLabel="Save & Continue"
              />
            </form>
          )}

          {/* ── STEP 6: Optional Integrations ─────────────────────────────── */}
          {step === 5 && (
            <IntegrationsStep
              isPreview={isPreview}
              onBack={() => goToStep(4)}
              onSkip={() => goToStep(6)}
              onContinue={() => {
                setSummary((prev) => ({ ...prev, integrations: true }));
                goToStep(6);
              }}
            />
          )}

          {/* ── STEP 7: Ready Summary ─────────────────────────────────────── */}
          {step === 6 && (
            <div className="space-y-6 text-center py-2">
              <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-white">Atlas is Ready!</h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  You can adjust any of these settings anytime under Settings.
                </p>
              </div>

              <ul className="max-w-lg mx-auto w-full divide-y divide-[#1c2d46] text-left">
                {[
                  { label: 'Admin Account', ok: summary.account },
                  {
                    label: `Libraries (${paths.length})`,
                    ok: summary.libraries !== null,
                    detail: summary.libraries === null
                      ? 'Skipped'
                      : paths.length > 0
                        ? `${paths.length} path${paths.length === 1 ? '' : 's'} added`
                        : 'Menu preferences saved',
                  },
                  { label: 'Download Client', ok: summary.client },
                  { label: 'Indexer', ok: summary.indexer },
                  { label: 'Essentials', ok: summary.essentials },
                  {
                    label: 'Integrations',
                    ok: summary.integrations,
                    detail: summary.integrations ? 'Settings saved' : 'Skipped',
                  },
                ].map((item) => (
                  <li
                    key={item.label}
                    className="flex items-center justify-between gap-4 py-2.5 text-xs"
                  >
                    <span className="font-semibold text-slate-200">{item.label}</span>
                    <span className={item.ok ? 'text-emerald-400' : 'text-slate-500'}>
                      {item.detail || (item.ok ? 'Configured' : 'Skipped')}
                    </span>
                  </li>
                ))}
              </ul>

              {paths.length > 0 && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scanOnFinish}
                    onChange={(e) => setScanOnFinish(e.target.checked)}
                    className="rounded border-slate-600 bg-[#08101c] text-cyan-500 focus:ring-cyan-500/40"
                  />
                  Start scanning my new library folders now
                </label>
              )}

              <div className="flex justify-center gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => goToStep(5)} icon={ArrowLeft}>
                  Back
                </Button>
                <Button type="button" onClick={handleFinish} icon={ArrowRight}>
                  Launch Atlas
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom quick-skip link once Step 1 is done */}
        {step > 0 && step < WIZARD_STEPS.length - 1 && !currentStepObj.required && (
          <div className="text-center">
            <button
              type="button"
              onClick={handleSkipAll}
              className="text-xs text-slate-500 hover:text-slate-300 inline-flex items-center gap-1.5 transition-colors"
            >
              <SkipForward className="w-3.5 h-3.5" />
              Skip remaining setup and go to Atlas
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function StepFooter({ onBack, onSkip, continueLabel, submitLoading = false, onContinue }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/5">
      <div>
        {onBack && (
          <Button type="button" variant="ghost" size="sm" onClick={onBack} icon={ArrowLeft}>
            Back
          </Button>
        )}
      </div>
      <div className="flex items-center gap-2.5 ml-auto">
        {onSkip && (
          <Button type="button" variant="secondary" size="sm" onClick={onSkip}>
            Skip
          </Button>
        )}
        <Button
          type={onContinue ? 'button' : 'submit'}
          onClick={onContinue}
          loading={submitLoading}
          icon={ArrowRight}
        >
          {continueLabel}
        </Button>
      </div>
    </div>
  );
}
