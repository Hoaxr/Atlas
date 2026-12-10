import { useState } from 'react';
import api from '../../lib/api';
import { Plus, Trash2, RefreshCw, CheckCircle2, AlertCircle, FolderTree, ChevronDown, Disc, Film, Tv, Music, BookOpen, Download } from 'lucide-react';
import { customAlert } from '../../utils/alerts';
import { useOutsideClick } from '../../lib/useOutsideClick';
import DuplicateSection from './DuplicateSection';
import CustomSelect from '../../components/shared/CustomSelect';
import ToggleRow from '../../components/shared/ToggleRow';
import { SettingsSection, SettingsHeader, SettingsLabel, SettingsHelper } from '../../components/settings/layout';

const SCAN_MODES = [
  { value: 'full',      label: 'Full Scan',       desc: 'Everything — movies, TV shows, music, books' },
  { value: 'movies',    label: 'Movies Only',     desc: 'Scan only the movies root folders' },
  { value: 'shows',     label: 'TV Shows Only',   desc: 'Scan only the TV shows root folders' },
  { value: 'music',     label: 'Music Only',      desc: 'Scan only the music root folders' },
  { value: 'books',     label: 'Books Only',      desc: 'Scan only the books root folders' },
  { value: 'new',       label: 'New Files Only',   desc: 'Only detect and add new media files' },
  { value: 'refresh',   label: 'Refresh Metadata', desc: 'Re-scan resolutions, codecs, ratings & sizes' },
  { value: 'rematch',   label: 'Re-match Files',   desc: 'Re-match existing files to TMDB (fix bad matches)' },
  { value: 'subtitles', label: 'Subtitles Only',   desc: 'Only re-scan external subtitle files' },
];

export default function LibraryTab({
  paths, newPath, newPathType, setNewPath, setNewPathType, handleAddPath, fetchPaths,
  handleScan, handleStopScan, isScanning, scanProgress, scanResults,
  isStaleResults, setScanResults, setIsStaleResults, settings, setSettings, onNavigateTab
}) {
  const data = scanResults || scanProgress;
  const [scanMode, setScanMode] = useState('full');
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const modeMenuRef = useOutsideClick(() => setModeMenuOpen(false), modeMenuOpen);

  const onScanClick = (mode) => {
    if (!settings?.tmdbApiKey && !['music', 'books', 'subtitles'].includes(mode)) {
      customAlert('TMDB API Key is required to scan movies and TV shows. Please configure it in Connections.', 'error');
      return;
    }
    handleScan(mode);
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <div>
        <h2 className="text-lg sm:text-xl font-bold font-display text-slate-100 flex items-center gap-2.5 mb-1.5">
          <FolderTree className="w-5 h-5 text-cyan-400 shrink-0" /> Library Management
        </h2>
        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
          Configure root folders, library scanning, and automatic media deletion preferences.
        </p>
      </div>

      {!settings?.tmdbApiKey && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-300">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertCircle className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-amber-200">TMDB API Key is required for scanning</p>
              <p className="text-xs text-amber-300/80">
                Atlas needs a free TMDB API key to identify your movies and TV shows and download metadata.
              </p>
            </div>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('connections')}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-amber-950 bg-amber-400 hover:bg-amber-300 transition-colors shrink-0 w-fit"
            >
              Configure in Connections
            </button>
          )}
        </div>
      )}

      <SettingsSection>
        <SettingsHeader
          title="Library & Root Folders"
          icon={FolderTree}
          description="Configure the folders where Atlas moves your completed downloads. Atlas will scan these folders to build your library."
        >
          <div className="flex items-center gap-2">
            <div className="relative flex" ref={modeMenuRef}>
              <button 
                onClick={() => onScanClick(scanMode)}
                disabled={isScanning}
                className="bg-blue-500 hover:bg-blue-400 text-white font-bold py-2 px-4 rounded-l-xl flex items-center gap-2 transition-colors disabled:opacity-50"
              >
                {isScanning ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div> : <RefreshCw className="w-4 h-4" />}
                {isScanning ? 'Scanning...' : 'Scan Now'}
              </button>
              <button
                onClick={() => setModeMenuOpen(!modeMenuOpen)}
                disabled={isScanning}
                className="bg-blue-600 hover:bg-blue-500 text-white font-bold py-2 px-2 rounded-r-xl flex items-center transition-colors disabled:opacity-50 border-l border-blue-400/30"
                title="Scan mode"
              >
                <ChevronDown className={`w-4 h-4 transition-transform ${modeMenuOpen ? 'rotate-180' : ''}`} />
              </button>
              {modeMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-64 bg-slate-800 border border-white/10 rounded-xl shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/10 text-xs font-bold text-slate-400 uppercase tracking-wider">Scan Mode</div>
                  {SCAN_MODES.map(m => (
                    <button
                      key={m.value}
                      onClick={() => { setScanMode(m.value); setModeMenuOpen(false); }}
                      className={`w-full text-left px-4 py-2.5 hover:bg-white/5 transition-colors flex flex-col ${scanMode === m.value ? 'bg-blue-500/10' : ''}`}
                    >
                      <span className={`text-sm font-medium ${scanMode === m.value ? 'text-blue-400' : 'text-slate-200'}`}>
                        {scanMode === m.value && '● '}{m.label}
                      </span>
                      <span className="text-xs text-slate-500 mt-0.5">{m.desc}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {isScanning && (
              <button
                onClick={handleStopScan}
                className="bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/30 font-bold py-2 px-4 rounded-xl flex items-center gap-2 transition-colors"
              >
                Stop
              </button>
            )}
          </div>
        </SettingsHeader>
      
      {(scanProgress || scanResults) && (
        <div className="glass-panel p-6 rounded-2xl border border-white/10 space-y-3 mb-6 shadow-xl relative overflow-hidden">
          <div className="flex justify-between items-start mb-2">
            <div>
              <h3 className="font-bold text-slate-200">
                {scanResults ? (isStaleResults ? 'Previous Scan Results' : 'Scan Results') : `Scanning Library — ${SCAN_MODES.find(m => m.value === scanMode)?.label || 'Full Scan'}`}
              </h3>
              <p className="text-sm text-slate-400 truncate max-w-md">
                {scanResults ? (isStaleResults ? 'Data from last scan — run a new scan to refresh' : 'Scan completed') : (scanProgress?.currentPhase || scanProgress?.currentFile)}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {!scanResults && scanProgress && (
                <div className="text-right">
                  {scanProgress.totalStages > 0 && (
                    <p className="text-[10px] text-cyan-400 font-semibold mb-1">Stage {scanProgress.currentStage}/{scanProgress.totalStages}</p>
                  )}
                  <p className="text-xs text-blue-400 font-bold mb-1">
                    {scanProgress.totalFiles > 0 ? `${Math.round((scanProgress.processedFiles / scanProgress.totalFiles) * 100)}%` : 'Starting...'}
                  </p>
                  <p className="text-xs text-slate-500">{scanProgress.processedFiles} / {scanProgress.totalFiles} items</p>
                </div>
              )}
              {scanResults && (
                <button
                  onClick={() => { setScanResults(null); setIsStaleResults(false); sessionStorage.removeItem('lastScanResults'); }}
                  className="text-slate-500 hover:text-slate-300 transition-colors p-1"
                  title="Dismiss"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
          {!scanResults && scanProgress && (
            <div className="w-full bg-slate-900 rounded-full h-2.5 overflow-hidden border border-white/5">
              <div 
                className="bg-blue-500 h-2.5 rounded-full transition-all duration-300 ease-out shadow-[0_0_10px_rgba(59,130,246,0.8)]"
                style={{ width: scanProgress.totalFiles > 0 ? `${(scanProgress.processedFiles / scanProgress.totalFiles) * 100}%` : '0%' }}
              ></div>
            </div>
          )}

          {/* Items found */}
          {(data?.addedMoviesCount + data?.addedShowsCount > 0) && (
            <div>
              <p className="text-xs text-emerald-400 mt-2 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />{' '}
                {data.addedMoviesCount > 0 && `${data.addedMoviesCount} new movie${data.addedMoviesCount !== 1 ? 's' : ''}`}
                {data.addedMoviesCount > 0 && data.addedShowsCount > 0 && ' & '}
                {data.addedShowsCount > 0 && `${data.addedShowsCount} TV show${data.addedShowsCount !== 1 ? 's' : ''} (${data.addedEpisodesCount || 0} episode${data.addedEpisodesCount !== 1 ? 's' : ''})`}
                {' found'}
              </p>
              {(data.addedMovies?.length > 0 || data.addedShows?.length > 0) && (
                <details className="mt-1.5">
                  <summary className="text-[10px] text-emerald-400/60 cursor-pointer hover:text-emerald-400 transition-colors">
                    View items
                  </summary>
                  <div className="mt-1 space-y-0.5 max-h-24 overflow-y-auto">
                    {data.addedMovies?.map((m, i) => (
                      <p key={`lib-${i}`} className="text-[10px] text-emerald-400/80 font-mono">🎬 {m.title}{m.year ? ` (${m.year})` : ''}</p>
                    ))}
                    {data.addedShows?.map((s, i) => (
                      <p key={`lib-${i}`} className="text-[10px] text-emerald-400/80 font-mono">📺 {s.title}</p>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {/* Music Items found */}
          {(data?.musicScanCompleted || data?.addedTracksCount > 0 || data?.addedMusicAlbumsCount > 0) && (
            <div>
              <p className="text-xs text-emerald-400 mt-2 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />{' '}
                {[
                  data.addedTracksCount > 0
                    ? `${data.addedTracksCount} new music track${data.addedTracksCount !== 1 ? 's' : ''}`
                    : 'No new music tracks',
                  data.addedMusicAlbumsCount > 0
                    ? `${data.addedMusicAlbumsCount} album${data.addedMusicAlbumsCount !== 1 ? 's' : ''}`
                    : data.addedTracksCount > 0 ? null : 'no albums',
                ].filter(Boolean).join(' & ')}
                {' found'}
              </p>
              {data.addedTracks?.length > 0 && (
                <details className="mt-1.5">
                  <summary className="text-[10px] text-emerald-400/60 cursor-pointer hover:text-emerald-400 transition-colors">
                    View tracks
                  </summary>
                  <div className="mt-1 space-y-0.5 max-h-24 overflow-y-auto">
                    {data.addedTracks.map((t, i) => (
                      <p key={`lib-track-${i}`} className="text-[10px] text-emerald-400/80 font-mono">🎵 {t.artist} — {t.title}{t.album ? ` (${t.album})` : ''}</p>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {/* Book Items found */}
          {(data?.booksScanCompleted || data?.addedBooksCount > 0 || data?.addedBookFilesCount > 0) && (
            <div>
              <p className="text-xs text-emerald-400 mt-2 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />{' '}
                {[
                  data.addedBooksCount > 0
                    ? `${data.addedBooksCount} new book${data.addedBooksCount !== 1 ? 's' : ''}`
                    : 'No new books',
                  data.addedBookFilesCount > 0
                    ? `${data.addedBookFilesCount} file${data.addedBookFilesCount !== 1 ? 's' : ''}`
                    : data.addedBooksCount > 0 ? null : 'no files',
                ].filter(Boolean).join(' & ')}
                {' found'}
              </p>
            </div>
          )}

          {/* Failed items */}
          {(data?.failedMovies?.length > 0 || data?.failedShows?.length > 0) && (
            <div className="mt-2 p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl">
              <p className="text-xs font-bold text-rose-400 flex items-center gap-1 mb-1">
                <AlertCircle className="w-3 h-3" /> Could not import
              </p>
              {data.failedMovies?.length > 0 && (
                <details className="mt-1">
                  <summary className="text-[10px] text-rose-400/60 cursor-pointer hover:text-rose-400 transition-colors">
                    {data.failedMovies.length} movie(s) failed
                  </summary>
                  <div className="mt-1 space-y-1 max-h-24 overflow-y-auto">
                    {data.failedMovies.map((m, i) => (
                      <div key={`lib-${i}`}>
                        <p className="text-[10px] text-rose-300/80 font-mono">🎬 {m.title}{m.year ? ` (${m.year})` : ''}</p>
                        <p className="text-[9px] text-rose-400/50 font-mono ml-4">{m.reason}</p>
                        {m.path && <p className="text-[8px] text-slate-500 font-mono ml-4 truncate" title={m.path}>{m.path}</p>}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {data.failedShows?.length > 0 && (
                <details className="mt-1">
                  <summary className="text-[10px] text-rose-400/60 cursor-pointer hover:text-rose-400 transition-colors">
                    {data.failedShows.length} show(s) failed
                  </summary>
                  <div className="mt-1 space-y-1 max-h-24 overflow-y-auto">
                    {data.failedShows.map((s, i) => (
                      <div key={`lib-${i}`}>
                        <p className="text-[10px] text-rose-300/80 font-mono">📺 {s.title}</p>
                        <p className="text-[9px] text-rose-400/50 font-mono ml-4">{s.reason}</p>
                        {s.path && <p className="text-[8px] text-slate-500 font-mono ml-4 truncate" title={s.path}>{s.path}</p>}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {/* Unreachable paths */}
          {data?.unreachablePaths?.length > 0 && (
            <div className="mt-2 p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl">
              <p className="text-xs font-bold text-rose-400 flex items-center gap-1 mb-1">
                <AlertCircle className="w-3 h-3" /> {data.unreachablePaths.length} path(s) unreachable
              </p>
              {data.unreachablePaths.map((up, i) => (
                <div key={`lib-${i}`} className="mb-1 last:mb-0">
                  <p className="text-[10px] text-rose-300/70 font-mono truncate">{up.path}</p>
                  {up.error && <p className="text-[9px] text-rose-400/50 font-mono mt-0.5">{up.error}</p>}
                </div>
              ))}
              <div className="mt-2 flex items-center gap-2">
                <button
                  onClick={async () => {
                    const pathsToCheck = data.unreachablePaths.map(p => p.path);
                    try {
                      const res = await api.post('/library/scan/retry-paths', { paths: pathsToCheck });
                      if (res.data.status === 'success') {
                        const stillUnreachable = res.data.data.filter(p => !p.reachable);
                        const nowReachable = res.data.data.filter(p => p.reachable);
                        if (nowReachable.length > 0) {
                          const updateTarget = scanResults || scanProgress;
                          const updatedPaths = updateTarget.unreachablePaths.filter(up =>
                            stillUnreachable.some(su => su.path === up.path)
                          );
                          const updatedData = { ...updateTarget, unreachablePaths: updatedPaths };
                          if (scanResults) setScanResults(updatedData);
                          customAlert(`${nowReachable.length} path(s) are now reachable!`, 'success');
                        }
                        if (stillUnreachable.length > 0) {
                          customAlert(`${stillUnreachable.length} path(s) still unreachable. Error: ${stillUnreachable[0].error}`, 'error');
                        }
                      }
                    } catch {
                      customAlert('Failed to retry paths', 'error');
                    }
                  }}
                  className="text-[10px] font-bold px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 hover:text-rose-200 transition-colors border border-rose-500/30"
                >
                  Retry Unreachable Paths
                </button>
              </div>
              <p className="text-[10px] text-rose-400/60 mt-1">Check that your mounts are connected and accessible on the server.</p>
            </div>
          )}

          {/* Skipped files */}
          {data?.skippedFiles?.length > 0 && (
            <div className="mt-2 p-3 bg-slate-500/10 border border-slate-500/30 rounded-xl">
              <p className="text-xs font-bold text-slate-400 flex items-center gap-1 mb-1">
                <AlertCircle className="w-3 h-3" /> {data.skippedFiles.length} file(s) skipped
              </p>
              <details>
                <summary className="text-[10px] text-slate-400/60 cursor-pointer hover:text-slate-400 transition-colors">
                  View skipped files
                </summary>
                <div className="mt-1 space-y-1 max-h-32 overflow-y-auto">
                  {data.skippedFiles.map((sf, i) => (
                    <div key={`lib-${i}`} className="text-[10px] text-slate-400/80">
                      <span className="font-mono">{sf.name}</span>
                      {sf.reason && <span className="text-slate-500 ml-2">— {sf.reason}</span>}
                      {sf.path && <p className="text-[8px] text-slate-500 font-mono ml-0 truncate" title={sf.path}>{sf.path}</p>}
                    </div>
                  ))}
                </div>
              </details>
            </div>
          )}

          {/* Empty paths */}
          {data?.emptyPaths?.length > 0 && (
            <div className="mt-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl">
              <p className="text-xs font-bold text-amber-400 flex items-center gap-1 mb-1">
                <AlertCircle className="w-3 h-3" /> {data.emptyPaths.length} path(s) returned no files
              </p>
              {data.emptyPaths.map((ep, i) => (
                <p key={`lib-${i}`} className="text-[10px] text-amber-300/70 font-mono truncate">{ep.path} — {ep.error}</p>
              ))}
              <p className="text-[10px] text-amber-400/60 mt-1">The mount might be empty or disconnected.</p>
            </div>
          )}
        </div>
      )}
      
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            className="flex-1 bg-[#0c1624] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-sm text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-colors"
            placeholder={{
              movies: 'e.g. /data/movies',
              tv: 'e.g. /data/tvshows',
              music: 'e.g. /data/music',
              books: 'e.g. /data/books',
              downloads: 'e.g. /data/downloads',
            }[newPathType] || 'e.g. /data/movies'}
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddPath()}
          />
          <div className="flex gap-2.5">
            <CustomSelect
              value={newPathType}
              onChange={(e) => setNewPathType(e.target.value)}
              options={[
                { label: 'Movies', value: 'movies' },
                { label: 'TV Shows', value: 'tv' },
                { label: 'Music', value: 'music' },
                { label: 'Books', value: 'books' },
                { label: 'Downloads', value: 'downloads' },
              ]}
              className="w-36 shrink-0"
            />
            <button
              type="button"
              onClick={handleAddPath}
              className={`px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-1.5 shrink-0 border transition-all ${
                newPath.trim()
                  ? 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border-cyan-500/40 shadow-sm shadow-cyan-500/10'
                  : 'bg-[#101e31] hover:bg-[#162740] text-slate-200 border-[#1c2d46] hover:border-cyan-500/30'
              }`}
            >
              <Plus className="w-4 h-4 text-cyan-400" />
              <span>Add Path</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 pt-1">
          {paths.length === 0 ? (
            <div className="lg:col-span-2 py-8 text-center rounded-xl border border-dashed border-[#1c2d46] bg-[#0c1624]/50 text-slate-500 text-sm">
              No root folders configured yet.
            </div>
          ) : paths.map((p) => {
            const typeMeta = {
              movies: { label: 'Movies', icon: Film, badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' },
              tv: { label: 'TV', icon: Tv, badge: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
              music: { label: 'Music', icon: Music, badge: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
              books: { label: 'Books', icon: BookOpen, badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
              downloads: { label: 'Downloads', icon: Download, badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
            }[p.type] || { label: p.type, icon: FolderTree, badge: 'bg-slate-500/15 text-slate-300 border-slate-500/30' };
            const TypeIcon = typeMeta.icon;
            return (
              <div
                key={p.id}
                className="group bg-[#0d1829]/80 hover:bg-[#101e31] px-3.5 py-2.5 rounded-xl border border-[#1c2d46] hover:border-cyan-500/30 flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border shrink-0 ${typeMeta.badge}`}>
                    <TypeIcon className="w-3.5 h-3.5" />
                    <span>{typeMeta.label}</span>
                  </span>
                  <span className="text-slate-200 font-mono text-sm truncate" title={p.path}>
                    {p.path}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => api.delete(`/library/paths/${p.id}`).then(fetchPaths)}
                  className="text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 p-1.5 rounded-lg transition-colors shrink-0"
                  title="Remove path"
                  aria-label={`Remove ${p.path}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </SettingsSection>

      {settings && (
        <SettingsSection>
          <SettingsHeader
            title="Media Management"
            icon={Disc}
          />
          <div className="space-y-4">
            <ToggleRow
              checked={settings?.autoDeleteWatchedEnabled || false}
              onChange={e => setSettings({...settings, autoDeleteWatchedEnabled: e.target.checked})}
              title="Auto-Delete Watched Media"
              description="Automatically delete media files from disk after they have been watched."
            />

            {settings?.autoDeleteWatchedEnabled && (
              <div className="ml-4 sm:ml-6 p-4 rounded-xl bg-cyan-900/10 border border-cyan-500/20">
                <SettingsLabel title="Delay (Days)" />
                <input
                  type="number"
                  min="0"
                  value={settings.autoDeleteWatchedDays || ''}
                  onChange={(e) => setSettings({ ...settings, autoDeleteWatchedDays: e.target.value })}
                  placeholder="e.g. 7"
                  className="w-full sm:w-64 bg-[#0c1624] border border-[#1c2d46] rounded-xl px-4 py-2.5 text-slate-200 focus:outline-none focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-colors text-sm"
                />
                <SettingsHelper text="Wait this many days after the media is watched before deleting it." />
              </div>
            )}

            {/* Music Import & Tagging Options */}
            <div className="pt-4 border-t border-white/5 space-y-3">
              <h4 className="text-sm font-bold font-display text-slate-200 flex items-center gap-2">
                <Disc className="w-4 h-4 text-cyan-400" /> Music Import & Tagging
              </h4>

              <ToggleRow
                checked={settings?.writeMusicMetadata !== 'false' && settings?.writeMusicMetadata !== false}
                onChange={e => setSettings({ ...settings, writeMusicMetadata: String(e.target.checked) })}
                title="Embed metadata tags into audio files"
                description="Write artist, album, track, year, and cover art tags directly into FLAC / MP3 files during import."
              />

              <ToggleRow
                checked={settings?.musicMonitorNewReleases !== 'false' && settings?.musicMonitorNewReleases !== false}
                onChange={e => setSettings({ ...settings, musicMonitorNewReleases: String(e.target.checked) })}
                title="Automatically monitor new releases"
                description="When MusicBrainz detects newly released albums from your tracked artists, automatically flag them for search."
              />
            </div>
          </div>
        </SettingsSection>
      )}

      <DuplicateSection />
    </div>
  );
}
