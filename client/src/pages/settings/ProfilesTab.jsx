import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import api from '../../lib/api';
import {
  Save,
  Plus,
  Trash2,
  Settings2,
  CheckCircle2,
  Star,
  Film,
  Music2,
  BookOpen,
  Edit,
} from 'lucide-react';
import { customAlert } from '../../utils/alerts';
import CustomSelect from '../../components/shared/CustomSelect';
import Button from '../../components/shared/Button';
import ModalShell from '../../components/shared/ModalShell';
import ToggleRow from '../../components/shared/ToggleRow';
import {
  SettingsSection,
  SettingsBadge,
  SettingsEmptyState,
  SettingsLabel,
  SettingsHelper,
  INPUT_CLASS,
} from '../../components/settings/layout';

const AUDIO_FORMAT_OPTIONS = ['FLAC', 'MP3', 'AAC', 'Opus', 'ALAC', 'OGG'];
const BOOK_FORMAT_OPTIONS = ['EPUB', 'AZW3', 'MOBI', 'PDF', 'CBZ', 'CBR', 'M4B', 'MP3', 'FLAC'];
const VIDEO_QUALITY_OPTIONS = ['SD', '720p', '1080p', '2160p', 'Unknown'];

const CHIP_BASE =
  'px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors inline-flex items-center gap-1.5 cursor-pointer';
const CHIP_ON = 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40';
const CHIP_OFF =
  'bg-[#0b111a] border-[#1c2d46] text-slate-400 hover:text-slate-200 hover:border-[#274063]';
const TAG_CLASS =
  'text-[11px] font-medium bg-[#0b111a] border border-[#1c2d46] px-2 py-0.5 rounded-md text-slate-300';

const parseAcceptedFormats = (val) => {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

function MediaTypeBadge({ mediaType }) {
  const tone = mediaType === 'movies' ? 'info' : mediaType === 'shows' ? 'info' : 'neutral';
  const label = mediaType === 'movies' ? 'Movies' : mediaType === 'shows' ? 'TV Shows' : 'Movies & TV';
  return <SettingsBadge tone={tone}>{label}</SettingsBadge>;
}

const DEFAULT_VIDEO = {
  name: '',
  qualities: ['720p', '1080p', '2160p'],
  cutoff: '1080p',
  upgrade_allowed: true,
  media_type: 'both',
};

const DEFAULT_AUDIO = {
  name: '',
  preferred_format: 'FLAC',
  accepted_formats: ['FLAC', 'MP3'],
  min_bitrate: 0,
  cutoff_format: 'FLAC',
  upgrade_allowed: true,
};

const DEFAULT_BOOK = {
  name: '',
  preferred_format: 'EPUB',
  accepted_formats: ['EPUB', 'AZW3', 'MOBI', 'PDF'],
  cutoff_format: 'EPUB',
  upgrade_allowed: true,
};

export default function ProfilesTab({
  profiles,
  handleAddEntity,
  handleDeleteEntity,
  fetchSettings,
  settings,
  setSettings,
}) {
  const [activeType, setActiveType] = useState(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('type') === 'audio' || params.get('media') === 'audio') return 'audio';
      if (params.get('type') === 'books' || params.get('media') === 'books') return 'books';
    }
    return 'video';
  });

  const [audioProfiles, setAudioProfiles] = useState([]);
  const [bookProfiles, setBookProfiles] = useState([]);

  // Modal state: { kind: 'video' | 'audio' | 'books', mode: 'add' | 'edit', data: object } | null
  const [modal, setModal] = useState(null);
  const [saving, setSaving] = useState(false);

  const fetchAudioProfiles = async () => {
    try {
      const res = await api.get('/library/music/quality-profiles');
      if (res.data.status === 'success') setAudioProfiles(res.data.data || []);
    } catch (err) {
      console.error('Failed to load audio profiles:', err);
    }
  };

  const fetchBookProfiles = async () => {
    try {
      const res = await api.get('/library/books/quality-profiles');
      if (res.data.status === 'success') setBookProfiles(res.data.data || []);
    } catch (err) {
      console.error('Failed to load book profiles:', err);
    }
  };

  useEffect(() => {
    fetchAudioProfiles();
    fetchBookProfiles();
  }, []);

  const openAddModal = () => {
    if (activeType === 'video') setModal({ kind: 'video', mode: 'add', data: { ...DEFAULT_VIDEO } });
    if (activeType === 'audio') setModal({ kind: 'audio', mode: 'add', data: { ...DEFAULT_AUDIO } });
    if (activeType === 'books') setModal({ kind: 'books', mode: 'add', data: { ...DEFAULT_BOOK } });
  };

  const handleSaveModal = async () => {
    if (!modal || !modal.data.name?.trim()) {
      customAlert('Profile name is required', 'error');
      return;
    }
    setSaving(true);
    try {
      if (modal.kind === 'video') {
        if (modal.mode === 'edit') {
          await api.put(`/settings/profiles/${modal.data.id}`, modal.data);
          fetchSettings?.();
          customAlert('Profile updated!', 'success');
        } else {
          await handleAddEntity?.('profiles', modal.data);
        }
      } else if (modal.kind === 'audio') {
        if (modal.mode === 'edit') {
          await api.put(`/library/music/quality-profiles/${modal.data.id}`, modal.data);
          customAlert('Audio quality profile updated!', 'success');
        } else {
          await api.post('/library/music/quality-profiles', modal.data);
          customAlert('Audio quality profile created!', 'success');
        }
        fetchAudioProfiles();
      } else if (modal.kind === 'books') {
        if (modal.mode === 'edit') {
          await api.put(`/library/books/quality-profiles/${modal.data.id}`, modal.data);
          customAlert('Book quality profile updated!', 'success');
        } else {
          await api.post('/library/books/quality-profiles', modal.data);
          customAlert('Book quality profile created!', 'success');
        }
        fetchBookProfiles();
      }
      setModal(null);
    } catch (err) {
      customAlert(err.response?.data?.message || 'Failed to save profile', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAudioProfile = async (id) => {
    try {
      await api.delete(`/library/music/quality-profiles/${id}`);
      customAlert('Audio quality profile deleted!', 'success');
      fetchAudioProfiles();
    } catch {
      customAlert('Failed to delete audio profile', 'error');
    }
  };

  const handleDeleteBookProfile = async (id) => {
    try {
      await api.delete(`/library/books/quality-profiles/${id}`);
      customAlert('Book quality profile deleted!', 'success');
      fetchBookProfiles();
    } catch {
      customAlert('Failed to delete book profile', 'error');
    }
  };

  const typeTabs = [
    { id: 'video', label: 'Video (Movies & TV)', short: 'Video', icon: Film },
    { id: 'audio', label: 'Audio (Music)', short: 'Audio', icon: Music2 },
    { id: 'books', label: 'Books', short: 'Books', icon: BookOpen },
  ];

  const activeList =
    activeType === 'video' ? profiles : activeType === 'audio' ? audioProfiles : bookProfiles;

  return (
    <div className="space-y-5 w-full animate-fade-in">
      {/* Media Type Switcher */}
      <div className="relative flex items-center bg-[#0b111a] p-1 rounded-xl border border-[#1c2d46] shadow-inner select-none w-fit max-w-full overflow-x-auto no-scrollbar">
        {typeTabs.map(({ id, label, short, icon: Icon }) => {
          const active = activeType === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveType(id)}
              className={`relative flex items-center justify-center gap-2 px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                active ? 'text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
              }`}
            >
              {active && (
                <motion.div
                  layoutId="profile-type-slider"
                  className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                />
              )}
              <Icon className={`relative z-10 w-4 h-4 shrink-0 ${active ? 'text-slate-950' : 'text-slate-400'}`} />
              <span className="relative z-10 hidden sm:inline">{label}</span>
              <span className="relative z-10 sm:hidden">{short}</span>
            </button>
          );
        })}
      </div>

      {/* Configured Profiles List */}
      <SettingsSection
        title={
          activeType === 'video'
            ? 'Video Quality Profiles'
            : activeType === 'audio'
              ? 'Audio Quality Profiles'
              : 'Book Quality Profiles'
        }
        icon={activeType === 'video' ? Settings2 : activeType === 'audio' ? Music2 : BookOpen}
        description={
          activeType === 'video'
            ? 'Resolutions grabbed for movies and TV shows.'
            : activeType === 'audio'
              ? 'Preferred audio formats for music imports.'
              : 'Preferred eBook and audiobook formats.'
        }
        actions={
          <Button variant="primary" size="sm" icon={Plus} onClick={openAddModal}>
            Add Profile
          </Button>
        }
        divided
      >
        {activeList.length === 0 ? (
          <div className="py-1">
            <SettingsEmptyState
              icon={activeType === 'video' ? Settings2 : activeType === 'audio' ? Music2 : BookOpen}
              title="No quality profiles configured"
              description="Create a quality profile to control which formats and resolutions Atlas grabs."
              action={
                <Button variant="secondary" size="sm" icon={Plus} onClick={openAddModal}>
                  Add Profile
                </Button>
              }
            />
          </div>
        ) : (
          activeList.map((p) => {
            const isVideo = activeType === 'video';
            const isDefault = isVideo && settings?.defaultQualityProfileId === p.id;
            const tags = isVideo ? p.qualities || [] : parseAcceptedFormats(p.accepted_formats);
            const cutoffLabel = isVideo ? p.cutoff : p.cutoff_format || p.preferred_format;

            return (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 sm:gap-4 py-3.5 sm:py-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-100 truncate">{p.name}</span>
                    {isDefault && (
                      <SettingsBadge tone="warning">
                        <Star className="w-2.5 h-2.5 fill-amber-400" /> Default
                      </SettingsBadge>
                    )}
                    {isVideo ? (
                      <MediaTypeBadge mediaType={p.media_type} />
                    ) : (
                      <SettingsBadge tone="info">{p.preferred_format}</SettingsBadge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    {tags.map((tag) => (
                      <span key={tag} className={TAG_CLASS}>
                        {tag}
                      </span>
                    ))}
                  </div>
                  <p className="text-xs text-slate-400 mt-1.5">
                    Cutoff: <strong className="text-slate-200">{cutoffLabel}</strong> &bull; Upgrades:{' '}
                    <strong className={p.upgrade_allowed ? 'text-emerald-400' : 'text-rose-400'}>
                      {p.upgrade_allowed ? 'Yes' : 'No'}
                    </strong>
                  </p>
                </div>

                <div className="shrink-0 flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 sm:gap-2">
                  {isVideo && (
                    <Button
                      size="sm"
                      variant={isDefault ? 'primary' : 'secondary'}
                      icon={Star}
                      title={isDefault ? 'Remove as default' : 'Make default'}
                      onClick={async () => {
                        if (!setSettings) return;
                        const newId = isDefault ? null : p.id;
                        setSettings((prev) => ({ ...prev, defaultQualityProfileId: newId }));
                        try {
                          await api.post('/settings', { ...settings, defaultQualityProfileId: newId });
                          customAlert('Default profile updated!', 'success');
                        } catch {
                          customAlert('Failed to update default profile.', 'error');
                        }
                      }}
                    >
                      {isDefault ? (
                        <span className="hidden sm:inline">Default</span>
                      ) : (
                        <span className="hidden sm:inline">Set Default</span>
                      )}
                    </Button>
                  )}

                  <Button
                    size="sm"
                    variant="secondary"
                    icon={Edit}
                    title="Edit profile"
                    onClick={() => {
                      if (isVideo) {
                        setModal({ kind: 'video', mode: 'edit', data: { ...p } });
                      } else if (activeType === 'audio') {
                        setModal({
                          kind: 'audio',
                          mode: 'edit',
                          data: {
                            id: p.id,
                            name: p.name,
                            preferred_format: p.preferred_format || 'FLAC',
                            accepted_formats: tags,
                            min_bitrate: p.min_bitrate || 0,
                            cutoff_format: p.cutoff_format || 'FLAC',
                            upgrade_allowed: !!p.upgrade_allowed,
                          },
                        });
                      } else {
                        setModal({
                          kind: 'books',
                          mode: 'edit',
                          data: {
                            id: p.id,
                            name: p.name,
                            preferred_format: p.preferred_format || 'EPUB',
                            accepted_formats: tags,
                            cutoff_format: p.cutoff_format || 'EPUB',
                            upgrade_allowed: !!p.upgrade_allowed,
                          },
                        });
                      }
                    }}
                  >
                    <span className="hidden sm:inline">Edit</span>
                  </Button>

                  <Button
                    size="sm"
                    variant="danger"
                    icon={Trash2}
                    title="Delete profile"
                    onClick={() => {
                      if (isVideo) handleDeleteEntity?.('profiles', p.id);
                      else if (activeType === 'audio') handleDeleteAudioProfile(p.id);
                      else handleDeleteBookProfile(p.id);
                    }}
                  >
                    <span className="hidden sm:inline">Delete</span>
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </SettingsSection>

      {/* Add / Edit Profile Modal */}
      {modal && (
        <ModalShell
          open={Boolean(modal)}
          onClose={() => setModal(null)}
          size="lg"
          title={`${modal.mode === 'edit' ? 'Edit' : 'Add'} ${
            modal.kind === 'video' ? 'Video' : modal.kind === 'audio' ? 'Audio' : 'Book'
          } Profile`}
          icon={
            modal.kind === 'video' ? (
              <Settings2 className="w-4 h-4" />
            ) : modal.kind === 'audio' ? (
              <Music2 className="w-4 h-4" />
            ) : (
              <BookOpen className="w-4 h-4" />
            )
          }
          footer={
            <div className="flex items-center justify-end gap-2 w-full">
              <Button variant="ghost" size="sm" onClick={() => setModal(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon={modal.mode === 'edit' ? Save : Plus}
                loading={saving}
                disabled={!modal.data.name?.trim()}
                onClick={handleSaveModal}
              >
                {modal.mode === 'edit' ? 'Save Changes' : 'Add Profile'}
              </Button>
            </div>
          }
        >
          <div className="space-y-5">
            {modal.kind === 'video' ? (
              <>
                <div className="space-y-4">
                  <div>
                    <SettingsLabel title="Profile Name" required />
                    <input
                      type="text"
                      placeholder="e.g. Strict 1080p"
                      className={INPUT_CLASS}
                      value={modal.data.name}
                      onChange={(e) => setModal((m) => ({ ...m, data: { ...m.data, name: e.target.value } }))}
                    />
                  </div>
                  <div>
                    <SettingsLabel title="Cutoff Quality" />
                    <CustomSelect
                      options={VIDEO_QUALITY_OPTIONS.map((q) => ({ label: q, value: q }))}
                      value={modal.data.cutoff}
                      onChange={(e) => setModal((m) => ({ ...m, data: { ...m.data, cutoff: e.target.value } }))}
                    />
                    <SettingsHelper text="Downloading stops once this quality is reached." />
                  </div>
                </div>

                <div>
                  <SettingsLabel title="Allowed Qualities" />
                  <div className="flex flex-wrap gap-2">
                    {VIDEO_QUALITY_OPTIONS.map((q) => {
                      const isSelected = modal.data.qualities.includes(q);
                      return (
                        <button
                          type="button"
                          key={q}
                          onClick={() => {
                            const next = isSelected
                              ? modal.data.qualities.filter((i) => i !== q)
                              : [...modal.data.qualities, q];
                            setModal((m) => ({ ...m, data: { ...m.data, qualities: next } }));
                          }}
                          className={`${CHIP_BASE} ${isSelected ? CHIP_ON : CHIP_OFF}`}
                        >
                          {isSelected && <CheckCircle2 className="w-3.5 h-3.5" />}
                          {q}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <SettingsLabel title="Applies To" />
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'movies', label: 'Movies', checked: modal.data.media_type !== 'shows' },
                      { id: 'shows', label: 'TV Shows', checked: modal.data.media_type !== 'movies' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          const cur = modal.data.media_type;
                          const nextMovies = opt.id === 'movies' ? cur === 'shows' : cur !== 'shows';
                          const nextShows = opt.id === 'shows' ? cur === 'movies' : cur !== 'movies';
                          if (!nextMovies && !nextShows) return;
                          const media_type = nextMovies && nextShows ? 'both' : nextMovies ? 'movies' : 'shows';
                          setModal((m) => ({ ...m, data: { ...m.data, media_type } }));
                        }}
                        className={`${CHIP_BASE} ${opt.checked ? CHIP_ON : CHIP_OFF}`}
                      >
                        {opt.checked && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-[#1c2d46]/70 pt-2">
                  <ToggleRow
                    checked={Boolean(modal.data.upgrade_allowed)}
                    onChange={() =>
                      setModal((m) => ({ ...m, data: { ...m.data, upgrade_allowed: !m.data.upgrade_allowed } }))
                    }
                    title="Search for Upgrades"
                    description="Grab better quality releases until cutoff is met."
                    className="!py-2"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="space-y-4">
                  <div>
                    <SettingsLabel title="Profile Name" required />
                    <input
                      type="text"
                      placeholder={modal.kind === 'audio' ? 'e.g. Lossless (FLAC)' : 'e.g. eBook (EPUB)'}
                      className={INPUT_CLASS}
                      value={modal.data.name}
                      onChange={(e) => setModal((m) => ({ ...m, data: { ...m.data, name: e.target.value } }))}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <SettingsLabel title="Preferred Format" />
                      <CustomSelect
                        options={(modal.kind === 'audio' ? AUDIO_FORMAT_OPTIONS : BOOK_FORMAT_OPTIONS).map((f) => ({
                          label: f,
                          value: f,
                        }))}
                        value={modal.data.preferred_format}
                        onChange={(e) =>
                          setModal((m) => ({ ...m, data: { ...m.data, preferred_format: e.target.value } }))
                        }
                      />
                    </div>
                    <div>
                      <SettingsLabel title="Cutoff Format" />
                      <CustomSelect
                        options={(modal.kind === 'audio' ? AUDIO_FORMAT_OPTIONS : BOOK_FORMAT_OPTIONS).map((f) => ({
                          label: f,
                          value: f,
                        }))}
                        value={modal.data.cutoff_format}
                        onChange={(e) =>
                          setModal((m) => ({ ...m, data: { ...m.data, cutoff_format: e.target.value } }))
                        }
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <SettingsLabel title="Accepted Formats" />
                  <div className="flex flex-wrap gap-2">
                    {(modal.kind === 'audio' ? AUDIO_FORMAT_OPTIONS : BOOK_FORMAT_OPTIONS).map((fmt) => {
                      const accepted = parseAcceptedFormats(modal.data.accepted_formats);
                      const isSelected = accepted.includes(fmt);
                      return (
                        <button
                          type="button"
                          key={fmt}
                          onClick={() => {
                            const next = isSelected
                              ? accepted.filter((f) => f !== fmt)
                              : [...accepted, fmt];
                            setModal((m) => ({ ...m, data: { ...m.data, accepted_formats: next } }));
                          }}
                          className={`${CHIP_BASE} ${isSelected ? CHIP_ON : CHIP_OFF}`}
                        >
                          {isSelected && <CheckCircle2 className="w-3.5 h-3.5" />}
                          {fmt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <ToggleRow
                  checked={Boolean(modal.data.upgrade_allowed)}
                  onChange={() =>
                    setModal((m) => ({ ...m, data: { ...m.data, upgrade_allowed: !m.data.upgrade_allowed } }))
                  }
                  title="Search for Upgrades"
                  description="Grab a better format when available until cutoff is met."
                  className="!py-2"
                />
              </>
            )}
          </div>
        </ModalShell>
      )}
    </div>
  );
}
