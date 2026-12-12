import ProfilesTab from './ProfilesTab';
import ReleaseProfilesTab from './ReleaseProfilesTab';
import NamingTab from './NamingTab';
import LibraryTab from './LibraryTab';

export default function MediaRulesPage({
  initialSection = 'all',
  profilesProps,
  releaseProfilesProps,
  namingProps,
  libraryProps,
}) {
  const show = (id) => initialSection === 'all' || initialSection === id;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {show('profiles') && <ProfilesTab {...profilesProps} />}
      {show('release-profiles') && <ReleaseProfilesTab {...releaseProfilesProps} />}
      {show('naming') && <NamingTab {...namingProps} />}
      {show('library') && <LibraryTab {...libraryProps} />}
    </div>
  );
}
