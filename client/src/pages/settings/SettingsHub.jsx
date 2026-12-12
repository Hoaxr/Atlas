import { Sliders, Users, Network, FolderTree } from 'lucide-react';
import { SettingsBadge } from '../../components/settings/layout';
import SectionGrid from './SectionGrid';

export default function SettingsHub({
  settings,
  clients = [],
  profiles = [],
  paths = [],
  onSelectPage,
}) {
  const connectedCount = [
    Boolean(settings.tmdbApiKey),
    Boolean(settings.simklAccessToken || (settings.simklClientId && settings.simklClientSecret)),
    Boolean(settings.plexUrl && settings.plexToken),
    Boolean(settings.jellyfinUrl && settings.jellyfinApiKey),
    Boolean(settings.embyUrl && settings.embyApiKey),
    Boolean(settings.discordWebhookUrl),
    Boolean(settings.telegramBotToken && settings.telegramChatId),
    Boolean(settings.pushoverAppToken && settings.pushoverUserKey),
    Boolean(settings.prowlarrUrl && settings.prowlarrApiKey),
    Boolean(settings.osApiKey),
    Boolean(settings.subdlApiKey),
    Boolean(settings.subsourceApiKey),
    Boolean(settings.geminiApiKey || settings.deepseekApiKey || settings.claudeApiKey),
  ].filter(Boolean).length + clients.length;

  const items = [
    {
      id: 'general',
      title: 'Account & General',
      description: 'Authentication, two-factor security, timezone, menu visibility, poster layout and backups.',
      icon: Sliders,
      badge: (
        <SettingsBadge tone={settings.authEnabled ? 'success' : 'neutral'}>
          {settings.authEnabled ? 'Auth enabled' : 'Auth off'}
        </SettingsBadge>
      ),
    },
    {
      id: 'users',
      title: 'Users & Access',
      description: 'User accounts, admin roles, request quotas and media server user imports.',
      icon: Users,
      badge: <SettingsBadge tone="info">Access control</SettingsBadge>,
    },
    {
      id: 'services',
      title: 'Services & Connections',
      description: 'Media servers, metadata, indexers, download clients, subtitles and AI.',
      icon: Network,
      badge: (
        <SettingsBadge tone={connectedCount > 0 ? 'success' : 'neutral'}>
          {connectedCount} connected
        </SettingsBadge>
      ),
    },
    {
      id: 'media',
      title: 'Media Rules',
      description: 'Quality profiles, release filters, file naming templates and library folders.',
      icon: FolderTree,
      badge: (
        <SettingsBadge tone="neutral">
          {profiles.length} {profiles.length === 1 ? 'profile' : 'profiles'} · {paths.length}{' '}
          {paths.length === 1 ? 'folder' : 'folders'}
        </SettingsBadge>
      ),
    },
  ];

  return <SectionGrid items={items} onSelect={onSelectPage} />;
}
