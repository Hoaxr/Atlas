import { useState, useEffect } from 'react';
import { Shield, Globe, Sliders, Users, ArrowRight, ShieldCheck, LayoutGrid, Eye } from 'lucide-react';
import api from '../../lib/api';
import CustomSelect from '../../components/shared/CustomSelect';
import ToggleRow from '../../components/shared/ToggleRow';
import Button from '../../components/shared/Button';
import TIMEZONE_OPTIONS from '../../utils/timezoneOptions';
import { TOGGLEABLE_MENU_ITEMS } from '../../utils/menuItems';
import BackupTab from './BackupTab';
import TwoFactorAuthModal from '../../components/TwoFactorAuthModal';
import PosterLayoutEditor from '../../components/settings/PosterLayoutEditor';
import {
  SettingsSection,
  SettingRow,
  SettingsBadge,
  AdvancedSection,
  INPUT_CLASS,
} from '../../components/settings/layout';

const LANDING_PAGE_OPTIONS = [
  { value: '/tracker', label: 'Tracker (Default)' },
  { value: '/movies', label: 'Movies' },
  { value: '/shows', label: 'TV Shows' },
  { value: '/music', label: 'Music' },
  { value: '/discover', label: 'Discover' },
  { value: '/downloads', label: 'Activity / Downloads' }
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
      .catch(() => { });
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
      {/* Authentication */}
      <SettingsSection
        title="Authentication & Security"
        icon={Shield}
        description="Control whether Atlas requires login and protect your admin account."
        divided
      >
        <ToggleRow
          checked={Boolean(settings.authEnabled)}
          onChange={(e) => handleChange({ target: { name: 'authEnabled', type: 'checkbox', checked: e.target.checked } })}
          title="Enable Authentication"
          description="Require login to access the dashboard and API"
        />

        {settings.authEnabled && (
          <>
            <SettingRow
              title="Two-Factor Authentication (2FA)"
              description="Protect your admin account with Google Authenticator, Authy, or backup codes."
              icon={ShieldCheck}
              badge={
                <SettingsBadge tone={twoFactorEnabled ? 'success' : 'neutral'}>
                  {twoFactorEnabled ? 'Active' : 'Disabled'}
                </SettingsBadge>
              }
            >
              <Button variant="secondary" size="sm" iconRight={ArrowRight} onClick={() => setTwoFactorModalOpen(true)}>
                {twoFactorEnabled ? 'Manage' : 'Configure'}
              </Button>
            </SettingRow>

            <SettingRow
              title="User Accounts & Roles"
              description="Manage user credentials, admin roles, and request quotas."
              icon={Users}
            >
              {onNavigateTab && (
                <Button variant="secondary" size="sm" iconRight={ArrowRight} onClick={() => onNavigateTab('users')}>
                  Manage Users
                </Button>
              )}
            </SettingRow>
          </>
        )}
      </SettingsSection>

      <TwoFactorAuthModal
        isOpen={twoFactorModalOpen}
        onClose={() => setTwoFactorModalOpen(false)}
        onStatusChange={setTwoFactorEnabled}
      />

      {/* Preferences */}
      <SettingsSection
        title="Preferences"
        icon={Sliders}
        description="Regional timezone, default landing page, and interface customization."
        divided
      >
        <SettingRow
          title="Timezone"
          description="Used for system schedules and logs. Media release dates match official release days."
          icon={Globe}
          align="start"
        >
          <div className="w-full sm:w-72">
            <CustomSelect
              name="timezone"
              value={settings.timezone}
              onChange={handleChange}
              options={TIMEZONE_OPTIONS}
              searchable={true}
              placeholder="Select timezone (e.g. Europe/Amsterdam)"
            />
          </div>
        </SettingRow>

        <SettingRow
          title="Default Landing Page"
          description="The page loaded automatically when navigating to the root URL."
          icon={Sliders}
          align="start"
        >
          <div className="w-full sm:w-72">
            <CustomSelect
              value={landingPage}
              onChange={(e) => {
                setLandingPage(e.target.value);
                localStorage.setItem('atlas_landing_page', e.target.value);
              }}
              options={LANDING_PAGE_OPTIONS}
              searchable={false}
            />
          </div>
        </SettingRow>

        <SettingRow
          title="Tracker User(s)"
          description='Controls which Plex, Jellyfin, or Emby username(s) appear in "Now Watching" on the Tracker page and get auto-marked as watched while streaming. Comma-separated, * for all users, or blank for your admin username.'
          icon={Eye}
          align="start"
        >
          <div className="w-full sm:w-72">
            <input
              type="text"
              name="autoWatchUser"
              value={settings.autoWatchUser || ''}
              onChange={handleChange}
              placeholder="e.g. Bart (or * for all)"
              className={INPUT_CLASS}
            />
          </div>
        </SettingRow>

        <ToggleRow
          checked={Boolean(settings.autoApproveRequests)}
          onChange={(e) => handleChange({ target: { name: 'autoApproveRequests', type: 'checkbox', checked: e.target.checked } })}
          title="Auto-Approve User Requests"
          description="Automatically approve media requests submitted by users and add them to your library."
        />

        <div className="pt-3 space-y-3">
          <AdvancedSection
            title="Sidebar Menu Visibility"
            description="Show or hide navigation items in the main sidebar. Settings always remains accessible."
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {TOGGLEABLE_MENU_ITEMS.map((item) => {
                const disabledList = Array.isArray(settings.disabledMenuItems) ? settings.disabledMenuItems : [];
                const isVisible = !disabledList.includes(item.path);
                return (
                  <ToggleRow
                    key={item.path}
                    variant="checkbox"
                    checked={isVisible}
                    className="!py-2.5"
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
                  />
                );
              })}
            </div>
          </AdvancedSection>

          <AdvancedSection
            title="Poster Icon Layout"
            description="Drag and drop or swap poster corner icons for status, monitored, watched, and rating badges."
          >
            <div className="pt-1 flex items-center gap-2 text-xs text-slate-400 mb-2">
              <LayoutGrid className="w-3.5 h-3.5 text-cyan-400" />
              <span>Customize poster corner badge positions</span>
            </div>
            <PosterLayoutEditor />
          </AdvancedSection>
        </div>
      </SettingsSection>

      {/* Database Backup & Restore */}
      <BackupTab />
    </div>
  );
}
