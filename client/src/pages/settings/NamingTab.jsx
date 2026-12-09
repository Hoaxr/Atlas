import { useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, FileText, X, Tag, Film, Tv, Music, BookOpen, ShieldCheck, FolderOutput, Copy, Check, RefreshCw } from 'lucide-react';
import api from '../../lib/api';
import CustomSelect from '../../components/shared/CustomSelect';
import Button from '../../components/shared/Button';
import { SettingsSection, SettingsHeader, SettingsGroup, SettingsLabel, SettingsHelper } from '../../components/settings/layout';
import ToggleRow from '../../components/shared/ToggleRow';
import { customAlert, customConfirm } from '../../utils/alerts';

const TagsModal = ({ title, tags, onClose }) => {
  const [copiedTag, setCopiedTag] = useState(null);

  const copyTag = (tagName) => {
    navigator.clipboard?.writeText(tagName).catch(() => {});
    setCopiedTag(tagName);
    setTimeout(() => setCopiedTag(null), 1400);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/65 backdrop-blur-sm" />

      <div
        className="relative z-10 bg-[#0d1829] border border-[#1c2d46] rounded-2xl shadow-2xl shadow-black/60 p-6 w-full max-w-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">{title}</h2>
              <p className="text-xs text-slate-400">Click any tag to copy it</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-[#162740] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="space-y-2 max-h-[60vh] overflow-y-auto pr-1 custom-scrollbar">
          {tags.map((tag) => {
            const isCopied = copiedTag === tag.name;
            return (
              <li key={tag.name}>
                <button
                  type="button"
                  onClick={() => copyTag(tag.name)}
                  className="w-full text-left flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 text-sm bg-[#101e31] hover:bg-[#162740] border border-[#1c2d46] hover:border-cyan-500/40 rounded-xl p-3 transition-colors group"
                >
                  <span className="text-cyan-400 font-mono text-xs sm:text-sm font-medium shrink-0">{tag.name}</span>
                  <div className="flex items-center justify-between gap-2 sm:ml-auto min-w-0">
                    {tag.desc && <span className="text-slate-400 text-xs truncate">{tag.desc}</span>}
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-500 group-hover:text-cyan-400 shrink-0 transition-colors" />
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body
  );
};

const FormatInput = ({ label, value, placeholder, onChange, onHelp, disabled = false }) => (
  <div>
    <SettingsLabel title={label} />
    <div className="flex">
      <input
        type="text"
        className="flex-1 bg-[#0c1624] border border-[#1c2d46] rounded-l-xl px-4 py-2.5 text-sm text-slate-200 focus:outline-none focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed placeholder:text-slate-600 font-mono"
        value={value || ''}
        placeholder={placeholder}
        onChange={onChange}
        disabled={disabled}
      />
      <button
        type="button"
        onClick={onHelp}
        title="View available format tags"
        aria-label={`View available format tags for ${label}`}
        className="bg-[#101e31] hover:bg-[#162740] text-cyan-400 hover:text-cyan-300 px-3.5 py-2.5 rounded-r-xl border border-[#1c2d46] border-l-0 transition-colors"
      >
        <HelpCircle className="w-4 h-4" />
      </button>
    </div>
  </div>
);

const LivePreview = ({ path }) => (
  <div className="px-4 py-3 rounded-xl bg-[#08101c] border border-[#1c2d46] flex items-start gap-3">
    <FolderOutput className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
    <div className="min-w-0 space-y-0.5">
      <span className="block text-[10px] uppercase tracking-wider font-bold text-slate-400">
        Live Preview
      </span>
      <p className="font-mono text-xs text-cyan-300 break-all">
        {path}
      </p>
    </div>
  </div>
);

export default function NamingTab({ settings, setSettings }) {
  const [modalType, setModalType] = useState(null);
  const [renamingType, setRenamingType] = useState(null);

  const handleRenameExisting = async (type, label) => {
    const confirmed = await customConfirm(
      `Rename all existing ${label} files on disk to match the saved naming format?\n\nMake sure you have saved any naming changes first.`
    );
    if (!confirmed) return;

    setRenamingType(type);
    try {
      const res = await api.post('/library/rename', { type });
      const renamed = res.data?.renamed ?? 0;
      if (renamed > 0) {
        customAlert(`Renamed ${renamed} ${label} file${renamed === 1 ? '' : 's'}.`, 'success');
      } else {
        customAlert(`All ${label} files already match the saved naming format.`, 'success');
      }
    } catch (err) {
      customAlert(err.response?.data?.error || `Failed to rename ${label} files.`, 'error');
    } finally {
      setRenamingType(null);
    }
  };

  const renderRenameButton = (type, label) => (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      loading={renamingType === type}
      disabled={renamingType !== null}
      onClick={() => handleRenameExisting(type, label)}
      icon={RefreshCw}
    >
      Rename Existing Files
    </Button>
  );

  const previewShow = 'Breaking Bad';

  // Fills both the server's vocabulary ({Show Title}/{Season}/{Episode}) and the newer
  // template style ({Series Title}/{season:00}/{episode:00}) so previews always render.
  const fillTvTags = (format, fallback) => (format || fallback)
    .replace(/{Show Title}/gi, previewShow)
    .replace(/{Series Title}/gi, previewShow)
    .replace(/{season:00}/gi, '01')
    .replace(/{Season}/gi, '01')
    .replace(/{Season Number}/gi, '1')
    .replace(/{episode:00}/gi, '01')
    .replace(/{Episode}/gi, '01')
    .replace(/{Episode Title}/gi, 'Pilot')
    .replace(/{Release Year}/gi, '2008');

  const previewMovieName = (settings?.standardMovieFormat || '{Movie Title} ({Release Year})')
    .replace(/{Movie Title}/gi, 'Inception')
    .replace(/{Release Year}/gi, '2010');
  const previewMoviePath = `/data/movies/${previewMovieName}/${previewMovieName}.mkv`;

  const previewSeasonFolder = fillTvTags(settings?.seasonFolderFormat, 'Season {Season Number}');
  const previewEpisodeFile = fillTvTags(settings?.standardEpisodeFormat, '{Show Title} - S{Season}E{Episode} - {Episode Title}');
  const previewSeriesFolder = fillTvTags(settings?.seriesFolderFormat, '{Show Title}');
  const previewTvPath = `/data/tvshows/${previewSeriesFolder}/${previewSeasonFolder}/${previewEpisodeFile}.mkv`;

  const previewArtist = (settings?.musicArtistFolderFormat || '{Artist Name}').replace(/{Artist Name}/gi, 'Daft Punk');
  const previewAlbum = (settings?.musicAlbumFolderFormat || '{Album Title} ({Year})')
    .replace(/{Album Title}/gi, 'Random Access Memories')
    .replace(/{Year}/gi, '2013');
  const previewTrack = (settings?.musicTrackFileFormat || '{TrackNumber:00} - {Track Title}')
    .replace(/{TrackNumber:00}/gi, '01')
    .replace(/{TrackNumber}/gi, '1')
    .replace(/{Track Title}/gi, 'Give Life Back to Music') + '.flac';

  const previewBookAuthor = (settings?.bookAuthorFolderFormat || '{Author Name}')
    .replace(/{Author Name}/gi, 'Brandon Sanderson');
  const previewBookFolder = (settings?.bookFolderFormat || '{Book Title} ({Year})')
    .replace(/{Book Title}/gi, 'The Way of Kings')
    .replace(/{Year}/gi, '2010');
  const previewBookFile = (settings?.bookFileFormat || '{Book Title}')
    .replace(/{Author Name}/gi, 'Brandon Sanderson')
    .replace(/{Book Title}/gi, 'The Way of Kings')
    .replace(/{Year}/gi, '2010') + '.epub';

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <div className="mb-6">
        <h2 className="text-lg sm:text-xl font-bold font-display text-slate-100 flex items-center gap-2.5 mb-1.5">
          <FileText className="w-5 h-5 text-cyan-400 shrink-0" /> Media Naming
        </h2>
        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
          Configure how Atlas renames and organizes your media files using custom format tags.
        </p>
      </div>

      {/* Global Character Handling Rules */}
      <SettingsSection>
        <SettingsHeader
          title="Character Handling"
          icon={ShieldCheck}
          description="Global rules applied when sanitizing file and folder names across your library."
        />

        <div className="space-y-4">
          <ToggleRow
            checked={settings.replaceIllegalCharacters}
            onChange={() => setSettings({ ...settings, replaceIllegalCharacters: !settings.replaceIllegalCharacters })}
            title="Replace Illegal Characters"
            description="Replace illegal characters instead of stripping them from filenames."
          />

          <SettingsGroup>
            <div>
              <SettingsLabel title="Colon Replacement" />
              <CustomSelect
                value={settings.colonReplacement}
                onChange={e => setSettings({ ...settings, colonReplacement: e.target.value })}
                options={[
                  { label: 'Delete', value: 'delete' },
                  { label: 'Replace with Dash', value: 'dash' },
                  { label: 'Replace with Space', value: 'space' }
                ]}
              />
              <SettingsHelper text="How colons (:) are handled in titles." />
            </div>
          </SettingsGroup>
        </div>
      </SettingsSection>

      {/* Movie Naming Section */}
      <SettingsSection>
        <SettingsHeader
          title="Movie Naming"
          icon={Film}
          description="Configure how Atlas renames your movie files using custom format tags."
        >
          {renderRenameButton('movies', 'movie')}
        </SettingsHeader>

        <div className="space-y-4">
          <ToggleRow
            checked={settings.renameMovies}
            onChange={() => setSettings({ ...settings, renameMovies: !settings.renameMovies })}
            title="Rename Movies"
            description="Atlas will use the existing file name if renaming is disabled."
          />

          <SettingsGroup>
            <FormatInput
              label="Standard Movie Format"
              value={settings.standardMovieFormat}
              placeholder="{Movie Title} ({Release Year})"
              onChange={e => setSettings({ ...settings, standardMovieFormat: e.target.value })}
              onHelp={() => setModalType('movie')}
              disabled={!settings.renameMovies}
            />
          </SettingsGroup>

          <LivePreview path={previewMoviePath} />
        </div>
      </SettingsSection>

      {/* TV Naming Section */}
      <SettingsSection>
        <SettingsHeader
          title="Episode Naming"
          icon={Tv}
          description="Configure how Atlas renames your TV episode files using custom format tags."
        >
          {renderRenameButton('shows', 'episode')}
        </SettingsHeader>

        <div className="space-y-4">
          <ToggleRow
            checked={settings.renameEpisodes}
            onChange={() => setSettings({ ...settings, renameEpisodes: !settings.renameEpisodes })}
            title="Rename Episodes"
            description="Atlas will use the existing file name if renaming is disabled."
          />

          <SettingsGroup>
            <FormatInput
              label="Standard Episode Format"
              value={settings.standardEpisodeFormat}
              placeholder="{Show Title} - S{Season}E{Episode} - {Episode Title}"
              onChange={e => setSettings({ ...settings, standardEpisodeFormat: e.target.value })}
              onHelp={() => setModalType('episode')}
              disabled={!settings.renameEpisodes}
            />

            <FormatInput
              label="Series Folder Format"
              value={settings.seriesFolderFormat}
              placeholder="{Show Title}"
              onChange={e => setSettings({ ...settings, seriesFolderFormat: e.target.value })}
              onHelp={() => setModalType('episode')}
            />
          </SettingsGroup>

          <LivePreview path={previewTvPath} />
        </div>
      </SettingsSection>

      {/* Audio Naming Section */}
      <SettingsSection>
        <SettingsHeader
          title="Audio Naming"
          icon={Music}
          description="Configure how Atlas formats and organizes your music library files."
        >
          {renderRenameButton('music', 'music track')}
        </SettingsHeader>

        <div className="space-y-4">
          <SettingsGroup>
            <FormatInput
              label="Artist Folder Format"
              value={settings.musicArtistFolderFormat}
              placeholder="{Artist Name}"
              onChange={e => setSettings({ ...settings, musicArtistFolderFormat: e.target.value })}
              onHelp={() => setModalType('audio')}
            />

            <FormatInput
              label="Album Folder Format"
              value={settings.musicAlbumFolderFormat}
              placeholder="{Album Title} ({Year})"
              onChange={e => setSettings({ ...settings, musicAlbumFolderFormat: e.target.value })}
              onHelp={() => setModalType('audio')}
            />

            <FormatInput
              label="Track Format"
              value={settings.musicTrackFileFormat}
              placeholder="{TrackNumber:00} - {Track Title}"
              onChange={e => setSettings({ ...settings, musicTrackFileFormat: e.target.value })}
              onHelp={() => setModalType('audio')}
            />
          </SettingsGroup>

          <LivePreview path={`/data/music/${previewArtist}/${previewAlbum}/${previewTrack}`} />
        </div>
      </SettingsSection>

      {/* Book Naming Section */}
      <SettingsSection>
        <SettingsHeader
          title="Book Naming"
          icon={BookOpen}
          description="Configure how Atlas organizes your eBooks and audiobooks."
        >
          {renderRenameButton('books', 'book')}
        </SettingsHeader>

        <div className="space-y-4">
          <SettingsGroup>
            <FormatInput
              label="Author Folder Format"
              value={settings.bookAuthorFolderFormat}
              placeholder="{Author Name}"
              onChange={e => setSettings({ ...settings, bookAuthorFolderFormat: e.target.value })}
              onHelp={() => setModalType('book')}
            />

            <FormatInput
              label="Book Folder Format"
              value={settings.bookFolderFormat}
              placeholder="{Book Title} ({Year})"
              onChange={e => setSettings({ ...settings, bookFolderFormat: e.target.value })}
              onHelp={() => setModalType('book')}
            />

            <FormatInput
              label="Book File Format"
              value={settings.bookFileFormat}
              placeholder="{Book Title}"
              onChange={e => setSettings({ ...settings, bookFileFormat: e.target.value })}
              onHelp={() => setModalType('book')}
            />
          </SettingsGroup>

          <LivePreview path={`/data/books/${previewBookAuthor}/${previewBookFolder}/${previewBookFile}`} />
        </div>
      </SettingsSection>

      {modalType === 'movie' && (
        <TagsModal
          title="Movie Naming Tags"
          tags={[
            { name: '{Movie Title}', desc: 'Title of the movie' },
            { name: '{Release Year}', desc: 'Release year' }
          ]}
          onClose={() => setModalType(null)}
        />
      )}

      {modalType === 'episode' && (
        <TagsModal
          title="Episode Naming Tags"
          tags={[
            { name: '{Show Title}', desc: 'Title of the show' },
            { name: '{Release Year}', desc: 'Release year of the show' },
            { name: '{Season}', desc: 'Padded (e.g. 02)' },
            { name: '{Season Number}', desc: 'Unpadded (e.g. 2)' },
            { name: '{Episode}', desc: 'Episode number' },
            { name: '{Episode Title}', desc: 'Title of the episode' }
          ]}
          onClose={() => setModalType(null)}
        />
      )}

      {modalType === 'audio' && (
        <TagsModal
          title="Audio Naming Tags"
          tags={[
            { name: '{Artist Name}', desc: 'Artist or band name' },
            { name: '{Album Title}', desc: 'Album release title' },
            { name: '{Year}', desc: 'Album release year' },
            { name: '{TrackNumber:00}', desc: 'Two-digit padded track number (e.g. 01)' },
            { name: '{TrackNumber}', desc: 'Unpadded track number (e.g. 1)' },
            { name: '{Track Title}', desc: 'Track / song title' }
          ]}
          onClose={() => setModalType(null)}
        />
      )}

      {modalType === 'book' && (
        <TagsModal
          title="Book Naming Tags"
          tags={[
            { name: '{Author Name}', desc: 'Author name' },
            { name: '{Book Title}', desc: 'Book title' },
            { name: '{Year}', desc: 'First publish year' }
          ]}
          onClose={() => setModalType(null)}
        />
      )}
    </div>
  );
}
