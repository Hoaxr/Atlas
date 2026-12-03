import { useState, useEffect } from 'react';
import { Shield, Globe, Sliders, Users, ArrowRight, ShieldCheck, LayoutGrid, PanelLeft } from 'lucide-react';
import api from '../../lib/api';
import CustomSelect from '../../components/shared/CustomSelect';
import ToggleRow from '../../components/shared/ToggleRow';
import BackupTab from './BackupTab';
import TwoFactorAuthModal from '../../components/TwoFactorAuthModal';
import PosterLayoutEditor from '../../components/settings/PosterLayoutEditor';
import { SettingsSection, SettingsHeader, SettingsGroup, SettingsLabel, SettingsHelper } from '../../components/settings/layout';

const TIMEZONE_OPTIONS = [
  { value: '', label: 'No adjustment (show US air dates as-is)' },
  ...['Europe/Amsterdam', 'Europe/London', 'Europe/Berlin', 'Europe/Brussels', 'Europe/Paris', 'Europe/Madrid', 'Europe/Rome', 'Europe/Stockholm', 'Europe/Oslo', 'Europe/Copenhagen', 'Europe/Helsinki', 'Europe/Warsaw', 'Europe/Vienna', 'Europe/Zurich', 'Europe/Lisbon', 'Europe/Dublin', 'Europe/Athens', 'Europe/Istanbul'].map(tz => ({
    value: tz,
    label: tz.replace('Europe/', '').replace(/_/g, ' '),
    group: 'Europe'
  })),
  ...['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Toronto', 'America/Vancouver', 'America/Mexico_City', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires'].map(tz => ({
    value: tz,
    label: tz.replace('America/', '').replace(/_/g, ' '),
    group: 'Americas'
  })),
  ...['Asia/Tokyo', 'Asia/Seoul', 'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Singapore', 'Asia/Kolkata', 'Asia/Dubai', 'Australia/Sydney', 'Australia/Melbourne', 'Pacific/Auckland'].map(tz => ({
    value: tz,
    label: tz.split('/').slice(1).join('/').replace(/_/g, ' '),
    group: 'Asia & Oceania'
  }))
];

const LANDING_PAGE_OPTIONS = [
  { value: '/tracker', label: 'Tracker (Default)' },
  { value: '/movies', label: 'Movies' },
  { value: '/shows', label: 'TV Shows' },
  { value: '/music', label: 'Music' },
  { value: '/discover', label: 'Discover' },
  { value: '/downloads', label: 'Activity / Downloads' }
];

const TOGGLEABLE_MENU_ITEMS = [
  { path: '/tracker', label: 'Tracker', group: 'Media Hub' },
  { path: '/discover', label: 'Discover', group: 'Media Hub' },
  { path: '/movies', label: 'Movies', group: 'Media Hub' },
  { path: '/shows', label: 'Shows', group: 'Media Hub' },
  { path: '/music', label: 'Music', group: 'Media Hub' },
  { path: '/books', label: 'Books', group: 'Media Hub' },
  { path: '/calendar', label: 'Calendar', group: 'Media Hub' },
  { path: '/stats', label: 'Statistics', group: 'Media Hub' },
  { path: '/downloads', label: 'Downloads', group: 'Operations' },
  { path: '/requests', label: 'Requests', group: 'Operations' },
  { path: '/tasks', label: 'Tasks', group: 'Operations' },
  { path: '/watcher', label: 'Watchers', group: 'Operations' },
];

export default function GeneralTab({ settings, setSettings, onNavigateTab }) {
  const [landingPage, setLandingPage] = useState(() => localStorage.getItem('atlas_landing_page') || '/tracker');
  const [twoFactorModalOpen, setTwoFactorModalOpen] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);

  useEffect(() => {
    api.get('/auth/2fa/status')
      .then(res => {
        if (res.data?.status === 'success') {
          setTwoFactorEnabled(!!res.data.data?.enabled);
        }
      })
      .catch(() => {});
  }, []);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setSettings(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
  };

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* Top Header */}
      <SettingsHeader 
        title="General Settings" 
        icon={Sliders}
        description="Configure authentication, regional timing, application preferences, and database backups."
      />

      {/* Authentication */}
      <SettingsSection>
        <SettingsHeader 
          title="Authentication" 
          icon={Shield}
          description="Control whether Atlas requires authentication. Recommended if exposed to your local network or the internet."
        />

        <div className="space-y-4">
          <ToggleRow
            checked={settings.authEnabled}
            onChange={(e) => handleChange({ target: { name: 'authEnabled', type: 'checkbox', checked: e.target.checked } })}
            title="Enable Authentication"
            description="Require login to access the dashboard and API"
          />

          {settings.authEnabled && (
            <>
              {/* Two-Factor Authentication (2FA) */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 p-4 rounded-xl bg-[#0c1624] border border-[#1c2d46]">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-2.5 rounded-xl shrink-0 border ${
                    twoFactorEnabled
                      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                      : 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                  }`}>
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-slate-200">Two-Factor Authentication (2FA / TOTP)</p>
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                        twoFactorEnabled
                          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}>
                        {twoFactorEnabled ? 'Active' : 'Disabled'}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                      Protect your admin account with Google Authenticator, Authy, or emergency backup codes.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTwoFactorModalOpen(true)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors shrink-0 w-fit ${
                    twoFactorEnabled
                      ? 'text-slate-200 bg-slate-800/80 hover:bg-slate-800 border-slate-700'
                      : 'text-cyan-400 bg-cyan-500/10 hover:bg-cyan-500/20 border-cyan-500/30'
                  }`}
                >
                  {twoFactorEnabled ? 'Manage 2FA' : 'Configure 2FA'} <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* User Accounts & Roles */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 p-4 rounded-xl bg-[#0c1624] border border-[#1c2d46]">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 shrink-0">
                    <Users className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-200">User Accounts & Roles</p>
                    <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                      User credentials, admin roles, and password management are handled in the Users tab.
                    </p>
                  </div>
                </div>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('users')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-cyan-400 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 transition-colors shrink-0 w-fit"
                  >
                    Manage Users <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </SettingsSection>

      <TwoFactorAuthModal
        isOpen={twoFactorModalOpen}
        onClose={() => setTwoFactorModalOpen(false)}
        onStatusChange={setTwoFactorEnabled}
      />

      {/* Preferences */}
      <SettingsSection>
        <SettingsHeader 
          title="Preferences" 
          icon={Sliders}
          description="Customize regional timezone timing and default navigation options for your Atlas workstation."
        />

        <SettingsGroup>
          <div>
            <SettingsLabel title="Timezone" icon={Globe} />
            <CustomSelect
              name="timezone"
              value={settings.timezone}
              onChange={handleChange}
              options={TIMEZONE_OPTIONS}
              searchable={true}
              placeholder="Select timezone (e.g. Europe/Amsterdam)"
            />
            <SettingsHelper text="Timezone for system schedules and logs. Media release dates match official release days." />
          </div>

          <div>
            <SettingsLabel title="Default Landing Page" icon={Sliders} />
            <CustomSelect
              value={landingPage}
              onChange={(e) => {
                setLandingPage(e.target.value);
                localStorage.setItem('atlas_landing_page', e.target.value);
              }}
              options={LANDING_PAGE_OPTIONS}
              searchable={false}
            />
            <SettingsHelper text="The page loaded automatically when navigating to the root URL." />
          </div>
        </SettingsGroup>

        <div className="mt-5 pt-5 border-t border-[#1c2d46]">
          <ToggleRow
            checked={Boolean(settings.autoApproveRequests)}
            onChange={(e) => handleChange({ target: { name: 'autoApproveRequests', type: 'checkbox', checked: e.target.checked } })}
            title="Auto-Approve User Requests"
            description="Automatically approve media requests submitted by users and add them to your library."
          />
        </div>
      </SettingsSection>

      {/* Menu Visibility */}
      <SettingsSection>
        <SettingsHeader
          title="Menu Visibility"
          icon={PanelLeft}
          description="Show or hide navigation items in the sidebar. Settings always remains accessible."
        />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {TOGGLEABLE_MENU_ITEMS.map((item) => {
            const disabledList = Array.isArray(settings.disabledMenuItems) ? settings.disabledMenuItems : [];
            const isVisible = !disabledList.includes(item.path);
            return (
              <ToggleRow
                key={item.path}
                checked={isVisible}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setSettings((prev) => {
                    const current = Array.isArray(prev.disabledMenuItems) ? prev.disabledMenuItems : [];
                    const next = enabled
                      ? current.filter((p) => p !== item.path)
                      : Array.from(new Set([...current, item.path]));
                    return { ...prev, disabledMenuItems: next };
                  });
                }}
                title={item.label}
                description={item.group}
              />
            );
          })}
        </div>
      </SettingsSection>

      {/* Poster Icon Layout */}
      <SettingsSection>
        <SettingsHeader
          title="Poster Icon Layout"
          icon={LayoutGrid}
          description="Drag and drop or swap poster corner icons to customize where status, monitored, watched, and rating badges appear."
        />
        <PosterLayoutEditor />
      </SettingsSection>

      {/* Database: Backup, Restore, Purge */}
      <BackupTab />
    </div>
  );
}
