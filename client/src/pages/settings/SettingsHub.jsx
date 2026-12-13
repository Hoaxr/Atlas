import { Sliders, Users, Network, FolderTree } from 'lucide-react';
import SectionGrid from './SectionGrid';

export default function SettingsHub({ onSelectPage }) {
  const items = [
    {
      id: 'general',
      title: 'General',
      description: 'Auth, timezone, layout & backups',
      icon: Sliders,
    },
    {
      id: 'users',
      title: 'Users',
      description: 'Accounts, roles & quotas',
      icon: Users,
    },
    {
      id: 'services',
      title: 'Services',
      description: 'Media servers, indexers & clients',
      icon: Network,
    },
    {
      id: 'media',
      title: 'Media',
      description: 'Profiles, naming & folders',
      icon: FolderTree,
    },
  ];

  return <SectionGrid items={items} onSelect={onSelectPage} />;
}
