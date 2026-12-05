import { useState } from 'react';
import { Save, Plus, Trash2, ShieldAlert, X, Edit, ListFilter } from 'lucide-react';
import CustomSelect from '../../components/shared/CustomSelect';
import Button from '../../components/shared/Button';
import ToggleRow from '../../components/shared/ToggleRow';
import { SettingsSection, SettingsHeader, SettingsLabel, SettingsHelper } from '../../components/settings/layout';

// Visual tokens shared with the other settings tabs — keep in sync
const INPUT_CLASS = 'w-full bg-[#0c1624] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 transition-colors placeholder:text-slate-600';
const INCLUDE_TAG = 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
const EXCLUDE_TAG = 'bg-rose-500/15 text-rose-300 border-rose-500/30';
const BADGE_BASE = 'text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-md border whitespace-nowrap';
const LIST_TAG = 'text-[11px] font-medium px-2 py-0.5 rounded-md border inline-flex items-center gap-1';

const TagInput = ({ tags, setTags, placeholder, colorClass }) => {
  const [input, setInput] = useState('');

  const addTerms = (raw) => {
    const terms = raw
      .split(',')
      .map(t => t.trim())
      .filter(Boolean);
    if (terms.length === 0) {
      setInput('');
      return;
    }
    const next = [...tags];
    for (const term of terms) {
      if (!next.includes(term)) next.push(term);
    }
    setTags(next);
    setInput('');
  };

  const handleKeyDown = (e) => {
    if ((e.key === 'Enter' || e.key === ',') && input.trim()) {
      e.preventDefault();
      addTerms(input);
    } else if (e.key === 'Backspace' && !input && tags.length > 0) {
      setTags(tags.slice(0, -1));
    }
  };

  const handleBlur = () => {
    if (input.trim()) {
      addTerms(input);
    }
  };

  const removeTag = (indexToRemove) => {
    setTags(tags.filter((_, index) => index !== indexToRemove));
  };

  return (
    <div className="w-full space-y-2">
      <div className="flex gap-2">
        <input
          type="text"
          className={`${INPUT_CLASS} flex-1`}
          placeholder={placeholder}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
        />
        <button
          type="button"
          onClick={() => input.trim() && addTerms(input)}
          disabled={!input.trim()}
          className="px-3.5 py-2.5 rounded-xl bg-[#101e31] hover:bg-[#162740] disabled:opacity-40 disabled:pointer-events-none border border-[#1c2d46] text-slate-200 text-xs font-semibold transition-colors shrink-0"
        >
          Add
        </button>
      </div>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag, index) => (
            <span key={tag || index} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border ${colorClass}`}>
              <span>{tag}</span>
              <button
                type="button"
                onClick={() => removeTag(index)}
                className="hover:opacity-75 focus:outline-none"
                title="Remove"
                aria-label={`Remove ${tag}`}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

export default function ReleaseProfilesTab({ releaseProfiles, _indexers, newProfile, setNewProfile, editingProfile, setEditingProfile, handleAddProfile, handleUpdateProfile, handleDeleteProfile }) {
  const activeObj = editingProfile || newProfile;
  const updateObj = (updates) => {
    if (editingProfile) setEditingProfile({ ...editingProfile, ...updates });
    else setNewProfile({ ...newProfile, ...updates });
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <div>
        <h2 className="text-lg sm:text-xl font-bold font-display text-slate-100 flex items-center gap-2.5 mb-1.5">
          <ShieldAlert className="w-5 h-5 text-cyan-400 shrink-0" /> Release Profiles
        </h2>
        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
          Accept or reject releases by name — require terms, block unwanted ones, or scope a profile to movies or TV.
        </p>
      </div>

      <SettingsSection>
        <SettingsHeader
          title={editingProfile ? 'Edit Profile' : 'Add New Profile'}
          icon={ShieldAlert}
          description="Release profiles globally accept or reject releases based on their names."
        >
          {editingProfile && (
            <Button variant="secondary" size="sm" onClick={() => setEditingProfile(null)}>
              Cancel Edit
            </Button>
          )}
        </SettingsHeader>

        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <SettingsLabel title="Profile Name" />
              <input
                type="text"
                placeholder="e.g. Block CAM/TS"
                className={INPUT_CLASS}
                value={activeObj.name || ''}
                onChange={e => updateObj({ name: e.target.value })}
              />
            </div>

            <div>
              <SettingsLabel title="Apply To" />
              <CustomSelect
                options={[
                  { label: 'All Media', value: 'all' },
                  { label: 'Movies Only', value: 'movies' },
                  { label: 'TV Shows Only', value: 'shows' },
                  { label: 'Music Only', value: 'music' },
                  { label: 'Books Only', value: 'books' }
                ]}
                value={activeObj.apply_to || 'all'}
                onChange={e => updateObj({ apply_to: e.target.value })}
              />
            </div>
          </div>

          <ToggleRow
            checked={!!activeObj.enabled}
            onChange={() => updateObj({ enabled: !activeObj.enabled })}
            title="Enable this release profile"
            description="Disabled profiles are saved but not applied to searches."
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#0d1829]/60 border border-[#1c2d46]">
              <SettingsLabel title="Must Contain" />
              <TagInput
                tags={activeObj.must_contain || []}
                setTags={(tags) => updateObj({ must_contain: tags })}
                placeholder="e.g. 2160p, x265 (Enter or comma)"
                colorClass={INCLUDE_TAG}
              />
              <SettingsHelper text="Release must contain ALL of these terms (case-insensitive)." />
            </div>

            <div className="p-4 rounded-xl bg-[#0d1829]/60 border border-[#1c2d46]">
              <SettingsLabel title="Must Not Contain" />
              <TagInput
                tags={activeObj.must_not_contain || []}
                setTags={(tags) => updateObj({ must_not_contain: tags })}
                placeholder="e.g. CAM, TS, HC (Enter or comma)"
                colorClass={EXCLUDE_TAG}
              />
              <SettingsHelper text="Release is rejected if it contains ANY of these terms." />
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <Button
              variant="primary"
              icon={editingProfile ? Save : Plus}
              disabled={!activeObj.name?.trim()}
              onClick={() => {
                if (editingProfile) {
                  handleUpdateProfile(editingProfile);
                } else {
                  handleAddProfile(newProfile);
                }
              }}
            >
              {editingProfile ? 'Save Changes' : 'Add Profile'}
            </Button>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection>
        <SettingsHeader
          title="Configured Profiles"
          icon={ListFilter}
          description={releaseProfiles?.length ? `${releaseProfiles.length} active or saved rule${releaseProfiles.length === 1 ? '' : 's'}.` : 'No release profiles configured yet.'}
        />

        {(!releaseProfiles || releaseProfiles.length === 0) ? (
          <div className="py-10 px-4 text-center rounded-xl border border-dashed border-[#1c2d46] bg-[#0c1624]/50 text-xs sm:text-sm text-slate-400">
            No release profiles configured yet. Add one above to filter search results automatically.
          </div>
        ) : (
          <div className="rounded-xl border border-[#1c2d46] bg-[#0c1626]/90 overflow-hidden divide-y divide-[#1c2d46]/70">
            {releaseProfiles.map(p => {
              const isEditing = editingProfile?.id === p.id;
              return (
                <div
                  key={p.id}
                  className={`flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 transition-colors ${
                    isEditing ? 'bg-cyan-500/5' : 'hover:bg-[#101e31]/60'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100 truncate">{p.name}</span>
                      {p.enabled ? (
                        <span className={`${BADGE_BASE} bg-emerald-500/10 text-emerald-400 border-emerald-500/20`}>Enabled</span>
                      ) : (
                        <span className={`${BADGE_BASE} bg-slate-500/10 text-slate-400 border-slate-500/20`}>Disabled</span>
                      )}
                      <span className={`${BADGE_BASE} ${
                        p.apply_to === 'movies'
                          ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20'
                          : p.apply_to === 'shows'
                            ? 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20'
                            : p.apply_to === 'music'
                              ? 'bg-purple-500/10 text-purple-400 border-purple-500/20'
                              : p.apply_to === 'books'
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                : 'bg-slate-500/10 text-slate-300 border-slate-500/20'
                      }`}>
                        {p.apply_to === 'movies' ? 'Movies' : p.apply_to === 'shows' ? 'TV Shows' : p.apply_to === 'music' ? 'Music' : p.apply_to === 'books' ? 'Books' : 'All'}
                      </span>
                    </div>

                    {(p.must_contain?.length > 0 || p.must_not_contain?.length > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        {p.must_contain?.map(t => (
                          <span key={t} className={`${LIST_TAG} ${INCLUDE_TAG}`}>
                            <span className="font-bold">+</span> {t}
                          </span>
                        ))}
                        {p.must_not_contain?.map(t => (
                          <span key={t} className={`${LIST_TAG} ${EXCLUDE_TAG}`}>
                            <span className="font-bold">-</span> {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 ml-auto">
                    <Button size="sm" variant="secondary" icon={Edit} onClick={() => setEditingProfile(p)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="danger" icon={Trash2} onClick={() => handleDeleteProfile(p.id)}>
                      Delete
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SettingsSection>
    </div>
  );
}
