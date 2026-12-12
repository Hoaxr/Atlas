import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Loader2, ShieldCheck, SkipForward } from 'lucide-react';
import api from '../../lib/api';
import { customAlert } from '../../utils/alerts';
import { invalidateSettingsCache } from '../../lib/useSettings';
import Button from '../../components/shared/Button';
import ToggleRow from '../../components/shared/ToggleRow';
import ServicesPage from '../settings/ServicesPage';

const INTEGRATION_SETTING_KEYS = [
  'plexUrl', 'plexToken', 'jellyfinUrl', 'jellyfinApiKey', 'embyUrl', 'embyApiKey',
  'autoWatchUser', 'discordWebhookUrl', 'telegramBotToken', 'telegramChatId',
  'pushoverAppToken', 'pushoverUserKey', 'notifyOnGrab', 'notifyOnDownload',
  'notifyOnPlaybackStart', 'notifyOnRequest', 'notifyOnPlaybackStop', 'notifyOnUpgrade',
  'notifyOnDownloadFailed', 'notifyOnQuarantine', 'notifyOnRequestStatus',
  'notifyOnRequestAvailable', 'notifyOnSubtitle', 'notifyOnLowDiskSpace',
  'notifyOnBackup', 'notifyOnHealthIssue', 'notifyOnTaskRun', 'notifyOnFailedLogin',
  'simklClientId', 'simklClientSecret', 'simklWatchedSync', 'osApiKey',
  'subdlApiKey', 'subsourceApiKey', 'translationProvider', 'targetLang',
  'targetLangs', 'providerLangs', 'autoTranslate', 'preferNativeBeforeTranslate',
  'geminiApiKey', 'deepseekApiKey', 'claudeApiKey', 'autoApproveRequests',
];

const DEFAULT_SETTINGS = {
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
  simklClientId: '',
  simklClientSecret: '',
  simklAccessToken: '',
  simklWatchedSync: false,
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
  osApiKey: '',
  subdlApiKey: '',
  subsourceApiKey: '',
  geminiApiKey: '',
  deepseekApiKey: '',
  claudeApiKey: '',
  providerLangs: ['en'],
  targetLangs: [],
  translationProvider: 'gemini',
  targetLang: 'Dutch',
  autoTranslate: false,
  preferNativeBeforeTranslate: false,
  autoApproveRequests: false,
};

function getSettingsPayload(settings) {
  return Object.fromEntries(
    INTEGRATION_SETTING_KEYS
      .filter((key) => settings[key] !== undefined)
      .map((key) => [key, settings[key]])
  );
}

export default function IntegrationsStep({ isPreview, onBack, onSkip, onContinue }) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(!isPreview);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const mountedRef = useRef(false);

  const loadSettings = useCallback(async () => {
    const res = await api.get('/settings');
    if (res.data?.status !== 'success') {
      throw new Error(res.data?.message || 'Could not load integration settings');
    }
    if (mountedRef.current) {
      setSettings((prev) => ({ ...prev, ...res.data.data }));
    }
  }, []);

  const fetchSettings = useCallback(async () => {
    try {
      await loadSettings();
    } catch (err) {
      customAlert(err.response?.data?.message || err.message || 'Could not load settings', 'error');
    }
  }, [loadSettings]);

  useEffect(() => {
    mountedRef.current = true;
    if (isPreview) return () => { mountedRef.current = false; };

    loadSettings()
      .catch((err) => {
        if (mountedRef.current) {
          setLoadError(err.response?.data?.message || err.message || 'Could not load integration settings');
        }
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false);
      });

    return () => {
      mountedRef.current = false;
    };
  }, [isPreview, loadSettings]);

  const saveSettings = useCallback(async () => {
    const payload = getSettingsPayload(settings);
    for (const key of Object.keys(payload)) {
      if (key.startsWith('notifyOn')) payload[key] = String(payload[key]);
    }
    await api.post('/settings', payload);
    invalidateSettingsCache();
  }, [settings]);

  const handleContinue = async () => {
    if (isPreview) {
      onContinue();
      return;
    }
    setSaving(true);
    try {
      await saveSettings();
      onContinue();
    } catch (err) {
      const errors = err.response?.data?.errors;
      customAlert(errors?.join(', ') || err.response?.data?.message || 'Failed to save integrations', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
        Loading integration settings...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-white">Optional Integrations</h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Connect media servers, tracking, notifications, subtitles, and request preferences.
          </p>
        </div>
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          Could not load saved integration settings: {loadError}
        </div>
        <div className="flex justify-between gap-3">
          <Button type="button" variant="secondary" onClick={onBack} icon={ArrowLeft}>Back</Button>
          <Button type="button" variant="secondary" onClick={() => {
            setLoading(true);
            setLoadError('');
            loadSettings()
              .catch((err) => setLoadError(err.response?.data?.message || err.message || 'Could not load integration settings'))
              .finally(() => setLoading(false));
          }}>Retry</Button>
          <Button type="button" variant="secondary" onClick={onSkip}>Skip</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg sm:text-xl font-bold text-white">Optional Integrations</h2>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onSkip}
          icon={SkipForward}
          className="shrink-0"
        >
          Skip this step for now
        </Button>
      </div>
      <div>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Configure any services you use now, or skip this step and set them up later in Settings.
        </p>
        {isPreview && (
          <p className="text-[11px] text-slate-500 mt-2">
            Preview mode: controls are read-only; tests and saving are disabled.
          </p>
        )}
      </div>

      <fieldset
        disabled={isPreview}
        className={`min-w-0 border-0 p-0 m-0 ${isPreview ? 'opacity-75 pointer-events-none' : ''}`}
      >
        <ServicesPage
          initialSection={['connections', 'notifications', 'subtitles', 'ai']}
          settings={settings}
          setSettings={setSettings}
          keyStatuses={{}}
          fetchSettings={fetchSettings}
        />
      </fieldset>

      <div className="space-y-3">
        <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-cyan-400" />
          User Requests
        </h3>
        <ToggleRow
          checked={Boolean(settings.autoApproveRequests)}
          onChange={(e) => setSettings((prev) => ({ ...prev, autoApproveRequests: e.target.checked }))}
          disabled={isPreview}
          title="Automatically approve user requests"
          description="Requests from users will be approved without requiring admin review."
        />
      </div>

      <StepActions onBack={onBack} onSkip={onSkip} onContinue={handleContinue} saving={saving} />
    </div>
  );
}

function StepActions({ onBack, onSkip, onContinue, saving = false }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/5">
      <Button type="button" variant="secondary" onClick={onBack} icon={ArrowLeft}>Back</Button>
      <div className="flex items-center gap-2">
        <Button type="button" variant="secondary" onClick={onSkip}>Skip</Button>
        <Button type="button" onClick={onContinue} loading={saving} icon={ArrowRight}>
          Save & Continue
        </Button>
      </div>
    </div>
  );
}
