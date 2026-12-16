import { useState } from 'react';
import { Save, Plus, Trash2, ShieldAlert, X, Edit } from 'lucide-react';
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

const INCLUDE_TAG = 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
const INCLUDE_ANY_TAG = 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
const EXCLUDE_TAG = 'bg-rose-500/15 text-rose-300 border-rose-500/30';
const LIST_TAG = 'text-[11px] font-medium px-2 py-0.5 rounded-md border inline-flex items-center gap-1';

const APPLY_TO_OPTIONS = [
  { label: 'All Media', value: 'all' },
  { label: 'Movies Only', value: 'movies' },
  { label: 'TV Shows Only', value: 'shows' },
  { label: 'Music Only', value: 'music' },
  { label: 'Books Only', value: 'books' },
];

const DEFAULT_PROFILE = {
  name: '',
  enabled: true,
  must_contain: [],
  must_contain_any: [],
  must_not_contain: [],
  indexer_id: null,
  apply_to: 'all',
};

const TagInput = ({ tags, setTags, placeholder, colorClass }) => {
  const [input, setInput] = useState('');

  const addTerms = (raw) => {
    const terms = raw
      .split(',')
      .map((t) => t.trim())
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

  const removeTag = (indexToRemove) => {
    setTags(tags.filter((_, index) => index !== indexToRemove));
  };

  return (
    <div className="w-full space-y-2">
      <div className="flex gap-2">
        <input
          type="text"
          className={`${INPUT_CLASS} flex-1 font-mono`}
          placeholder={placeholder}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (input.trim()) addTerms(input);
          }}
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!input.trim()}
          onClick={() => input.trim() && addTerms(input)}
        >
          Add
        </Button>
      </div>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag, index) => (
            <span
              key={tag || index}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border ${colorClass}`}
            >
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

export default function ReleaseProfilesTab({
  releaseProfiles,
  handleAddProfile,
  handleUpdateProfile,
  handleDeleteProfile,
}) {
  const [modal, setModal] = useState(null); // { mode: 'add' | 'edit', data: object } | null
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!modal || !modal.data.name?.trim()) return;
    setSaving(true);
    try {
      if (modal.mode === 'edit') {
        await handleUpdateProfile?.(modal.data);
      } else {
        await handleAddProfile?.(modal.data);
      }
      setModal(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <SettingsSection
        title="Release Profiles"
        icon={ShieldAlert}
        description="Require or block release name terms."
        actions={
          <Button
            variant="primary"
            size="sm"
            icon={Plus}
            onClick={() => setModal({ mode: 'add', data: { ...DEFAULT_PROFILE } })}
          >
            Add Profile
          </Button>
        }
        divided
      >
        {!releaseProfiles || releaseProfiles.length === 0 ? (
          <div className="py-1">
            <SettingsEmptyState
              icon={ShieldAlert}
              title="No release profiles configured"
              description="Add a release profile to require or block release terms automatically."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Plus}
                  onClick={() => setModal({ mode: 'add', data: { ...DEFAULT_PROFILE } })}
                >
                  Add Profile
                </Button>
              }
            />
          </div>
        ) : (
          releaseProfiles.map((p) => {
            const scopeLabel =
              p.apply_to === 'movies'
                ? 'Movies'
                : p.apply_to === 'shows'
                  ? 'TV Shows'
                  : p.apply_to === 'music'
                    ? 'Music'
                    : p.apply_to === 'books'
                      ? 'Books'
                      : 'All Media';

            return (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-4 py-3.5 sm:py-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-100 truncate">{p.name}</span>
                    <SettingsBadge tone={p.enabled ? 'success' : 'neutral'}>
                      {p.enabled ? 'Enabled' : 'Disabled'}
                    </SettingsBadge>
                    <SettingsBadge tone="info">{scopeLabel}</SettingsBadge>
                  </div>

                  {(p.must_contain?.length > 0 || p.must_contain_any?.length > 0 || p.must_not_contain?.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      {p.must_contain?.map((t) => (
                        <span key={t} className={`${LIST_TAG} ${INCLUDE_TAG}`}>
                          <span className="font-bold">+</span> {t}
                        </span>
                      ))}
                      {p.must_contain_any?.map((t) => (
                        <span key={t} className={`${LIST_TAG} ${INCLUDE_ANY_TAG}`} title="Must contain at least one (OR)">
                          <span className="font-bold">~</span> {t}
                        </span>
                      ))}
                      {p.must_not_contain?.map((t) => (
                        <span key={t} className={`${LIST_TAG} ${EXCLUDE_TAG}`}>
                          <span className="font-bold">-</span> {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="shrink-0 flex items-center gap-1.5 sm:gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={Edit}
                    title="Edit profile"
                    onClick={() => setModal({ mode: 'edit', data: { ...p } })}
                  >
                    <span className="hidden sm:inline">Edit</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    icon={Trash2}
                    title="Delete profile"
                    onClick={() => handleDeleteProfile?.(p.id)}
                  >
                    <span className="hidden sm:inline">Delete</span>
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </SettingsSection>

      {modal && (
        <ModalShell
          open={Boolean(modal)}
          onClose={() => setModal(null)}
          size="lg"
          title={modal.mode === 'edit' ? 'Edit Release Profile' : 'Add Release Profile'}
          icon={<ShieldAlert className="w-4 h-4" />}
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
                onClick={handleSave}
              >
                {modal.mode === 'edit' ? 'Save Changes' : 'Add Profile'}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <SettingsLabel title="Profile Name" required />
              <input
                type="text"
                placeholder="e.g. Block CAM/TS"
                className={INPUT_CLASS}
                value={modal.data.name || ''}
                onChange={(e) => setModal((m) => ({ ...m, data: { ...m.data, name: e.target.value } }))}
              />
            </div>

            <div>
              <SettingsLabel title="Apply To" />
              <CustomSelect
                options={APPLY_TO_OPTIONS}
                value={modal.data.apply_to || 'all'}
                onChange={(e) => setModal((m) => ({ ...m, data: { ...m.data, apply_to: e.target.value } }))}
              />
            </div>

            <div>
              <SettingsLabel title="Must Contain (All)" />
              <TagInput
                tags={modal.data.must_contain || []}
                setTags={(tags) => setModal((m) => ({ ...m, data: { ...m.data, must_contain: tags } }))}
                placeholder="e.g. 2160p, x265 (Enter or comma)"
                colorClass={INCLUDE_TAG}
              />
              <SettingsHelper text="Release must contain ALL of these terms (case-insensitive)." />
            </div>

            <div>
              <SettingsLabel title="Must Contain Any (OR)" />
              <TagInput
                tags={modal.data.must_contain_any || []}
                setTags={(tags) => setModal((m) => ({ ...m, data: { ...m.data, must_contain_any: tags } }))}
                placeholder="e.g. YTS, Neonoir (Enter or comma)"
                colorClass={INCLUDE_ANY_TAG}
              />
              <SettingsHelper text="Release must contain AT LEAST ONE of these terms (case-insensitive)." />
            </div>

            <div>
              <SettingsLabel title="Must Not Contain" />
              <TagInput
                tags={modal.data.must_not_contain || []}
                setTags={(tags) => setModal((m) => ({ ...m, data: { ...m.data, must_not_contain: tags } }))}
                placeholder="e.g. CAM, TS, HC (Enter or comma)"
                colorClass={EXCLUDE_TAG}
              />
              <SettingsHelper text="Release is rejected if it contains ANY of these terms." />
            </div>

            <div className="border-t border-[#1c2d46]/70 pt-2">
              <ToggleRow
                checked={Boolean(modal.data.enabled)}
                onChange={() =>
                  setModal((m) => ({ ...m, data: { ...m.data, enabled: !m.data.enabled } }))
                }
                title="Enable Release Profile"
                description="Disabled profiles are saved but not applied to searches."
                className="!py-2"
              />
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
