import { useEffect, useState } from 'react';
import api from '../../lib/api';
import { Plus, Trash2, FolderSearch, CheckCircle2, AlertCircle, FolderTree, ChevronDown, Disc, Film, Tv, Music, BookOpen, Download, EyeOff, Loader2 } from 'lucide-react';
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
  const [ignoredPaths, setIgnoredPaths] = useState([]);
  const modeMenuRef = useOutsideClick(() => setModeMenuOpen(false), modeMenuOpen);

  useEffect(() => {
    api.get('/library/scan/ignore')
      .then((res) => {
        if (Array.isArray(res.data?.data)) setIgnoredPaths(res.data.data);
      })
      .catch(() => {});
  }, []);

  const handleIgnorePath = async (filePath) => {
    if (!filePath) return;
    try {
      const res = await api.post('/library/scan/ignore', { path: filePath });
      if (Array.isArray(res.data?.data)) setIgnoredPaths(res.data.data);
      if (scanResults) {
        setScanResults({
          ...scanResults,
          failedMovies: (scanResults.failedMovies || []).filter((m) => m.path !== filePath),
          failedShows: (scanResults.failedShows || []).filter((s) => s.path !== filePath),
          skippedFiles: (scanResults.skippedFiles || []).filter((sf) => sf.path !== filePath),
        });
      }
      customAlert('File ignored. Future scans will skip it.', 'success');
    } catch {
      customAlert('Failed to ignore file', 'error');
    }
  };

  const handleUnignorePath = async (filePath) => {
    try {
      const res = await api.delete('/library/scan/ignore', { data: { path: filePath } });
      if (Array.isArray(res.data?.data)) setIgnoredPaths(res.data.data);
    } catch {
      customAlert('Failed to remove ignored file', 'error');
    }
  };

  const onScanClick = (mode) => {
    if (!settings?.tmdbApiKey && !['music', 'books', 'subtitles'].includes(mode)) {
      customAlert('TMDB API Key is required to scan movies and TV shows. Please configure it in Media & Metadata.', 'error');
      return;
    }
    handleScan(mode);
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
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
              Configure in Media & Metadata
            </button>
          )}
          {ignoredPaths.length > 0 && (
            <div className="p-3 bg-[#111927] border border-[#1c2d46] rounded-xl space-y-1.5">
              <details>
                <summary className="text-xs font-semibold text-slate-300 cursor-pointer hover:text-slate-100 transition-colors flex items-center gap-1.5">
                  <EyeOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{ignoredPaths.length} ignored file(s) skipped during scans</span>
                </summary>
                <div className="mt-2 space-y-1.5 max-h-32 overflow-y-auto pl-2 border-l border-[#1c2d46]">
                  {ignoredPaths.map((p) => (
                    <div key={p} className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="font-mono truncate" title={p}>{p}</span>
                      <button
                        type="button"
                        onClick={() => handleUnignorePath(p)}
                        className="text-rose-400 hover:text-rose-300 text-[10px] font-semibold shrink-0"
                      >
                        Unignore
                      </button>
                    </div>
                  ))}
                </div>
              </details>
            </div>
          )}
        </div>
      )}

      <SettingsSection>
        <SettingsHeader
          title="Library & Root Folders"
          icon={FolderTree}
          description="Configure the folders where Atlas moves your completed downloads. Atlas will scan these folders to build your library."
          fullWidthActions
        >
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex flex-1 sm:flex-initial" ref={modeMenuRef}>
              <button 
                onClick={() => onScanClick(scanMode)}
                disabled={isScanning}
                className="flex-1 sm:flex-initial justify-center bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold py-2 px-4 rounded-l-xl flex items-center gap-2 transition-colors disabled:opacity-50 text-sm whitespace-nowrap"
              >
                {isScanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderSearch className="w-4 h-4" />}
                {isScanning ? 'Scanning...' : 'Scan Now'}
              </button>
              <button
                onClick={() => setModeMenuOpen(!modeMenuOpen)}
                disabled={isScanning}
                className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold py-2 px-2.5 sm:px-2 rounded-r-xl flex items-center justify-center transition-colors disabled:opacity-50 border-l border-slate-950/20 shrink-0"
                title="Scan mode"
              >
                <ChevronDown className={`w-4 h-4 transition-transform ${modeMenuOpen ? 'rotate-180' : ''}`} />
              </button>
              {modeMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-64 bg-[#0d1829] border border-[#1c2d46] rounded-xl shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#1c2d46] text-xs font-bold text-slate-400 uppercase tracking-wider">Scan Mode</div>
                  {SCAN_MODES.map(m => (
                    <button
                      key={m.value}
                      onClick={() => { setScanMode(m.value); setModeMenuOpen(false); }}
                      className={`w-full text-left px-4 py-2.5 hover:bg-white/5 transition-colors flex flex-col ${scanMode === m.value ? 'bg-cyan-500/10' : ''}`}
                    >
                      <span className={`text-sm font-medium ${scanMode === m.value ? 'text-cyan-400' : 'text-slate-200'}`}>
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
        <div className="rounded-xl border border-[#1c2d46] bg-[#0b111a] p-4 space-y-3 mb-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {!scanResults && scanProgress?.isScanning && (
                  <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />
                )}
                <h3 className="text-sm font-semibold text-slate-100">
                  {scanResults
                    ? (isStaleResults ? 'Previous Scan Results' : 'Scan Results')
                    : `Scanning Library — ${SCAN_MODES.find(m => m.value === (scanProgress?.mode || scanMode))?.label || 'Full Scan'}`}
                </h3>
              </div>
              <p className="text-xs text-slate-400 truncate max-w-xl mt-0.5">
                {scanResults ? (isStaleResults ? 'Data from last scan — run a new scan to refresh' : 'Scan completed') : (scanProgress?.currentPhase || scanProgress?.currentFile)}
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              {!scanResults && scanProgress && (
                <div className="flex items-center gap-2">
                  {scanProgress.totalStages > 0 && (
                    <span className="px-2 py-0.5 rounded-full border border-[#1c2d46] bg-[#111927] text-[10px] font-semibold text-slate-300">
                      Stage {scanProgress.currentStage}/{scanProgress.totalStages}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 text-[10px] font-bold text-cyan-300 tabular-nums">
                    {scanProgress.totalFiles > 0 ? `${Math.round((scanProgress.processedFiles / scanProgress.totalFiles) * 100)}%` : 'Starting...'}
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {scanProgress.processedFiles} / {scanProgress.totalFiles}
                  </span>
                </div>
              )}
              {scanResults && (
                <button
                  type="button"
                  onClick={() => { setScanResults(null); setIsStaleResults(false); sessionStorage.removeItem('lastScanResults'); }}
                  className="text-slate-500 hover:text-slate-200 transition-colors p-1 rounded-lg hover:bg-white/5 text-xs"
                  title="Dismiss"
                  aria-label="Dismiss scan results"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
          {!scanResults && scanProgress && (
            <div className="w-full bg-[#111927] rounded-full h-2 overflow-hidden border border-[#1c2d46]">
              <div
                className="bg-cyan-500 h-2 rounded-full transition-all duration-300 ease-out"
                style={{ width: scanProgress.totalFiles > 0 ? `${(scanProgress.processedFiles / scanProgress.totalFiles) * 100}%` : '0%' }}
              />
            </div>
          )}

          {/* Items found */}
          {(data?.addedMoviesCount + data?.addedShowsCount > 0) && (
            <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 space-y-1.5">
              <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {data.addedMoviesCount > 0 && `${data.addedMoviesCount} new movie${data.addedMoviesCount !== 1 ? 's' : ''}`}
                  {data.addedMoviesCount > 0 && data.addedShowsCount > 0 && ' & '}
                  {data.addedShowsCount > 0 && `${data.addedShowsCount} TV show${data.addedShowsCount !== 1 ? 's' : ''} (${data.addedEpisodesCount || 0} episode${data.addedEpisodesCount !== 1 ? 's' : ''})`}
                  {' found'}
                </span>
              </p>
              {(data.addedMovies?.length > 0 || data.addedShows?.length > 0) && (
                <details>
                  <summary className="text-[11px] text-emerald-300/80 cursor-pointer hover:text-emerald-200 transition-colors">
                    View items
                  </summary>
                  <div className="mt-1.5 space-y-1 max-h-28 overflow-y-auto pl-2 border-l border-emerald-500/25">
                    {data.addedMovies?.map((m, i) => (
                      <p key={`lib-${i}`} className="text-[11px] text-emerald-200/90 font-mono">Movie: {m.title}{m.year ? ` (${m.year})` : ''}</p>
                    ))}
                    {data.addedShows?.map((s, i) => (
                      <p key={`lib-${i}`} className="text-[11px] text-emerald-200/90 font-mono">Show: {s.title}</p>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {/* Music Items found */}
          {(data?.musicScanCompleted || data?.addedTracksCount > 0 || data?.addedMusicAlbumsCount > 0) && (
            <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 space-y-1.5">
              <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {[
                    data.addedTracksCount > 0
                      ? `${data.addedTracksCount} new music track${data.addedTracksCount !== 1 ? 's' : ''}`
                      : 'No new music tracks',
                    data.addedMusicAlbumsCount > 0
                      ? `${data.addedMusicAlbumsCount} album${data.addedMusicAlbumsCount !== 1 ? 's' : ''}`
                      : data.addedTracksCount > 0 ? null : 'no albums',
                  ].filter(Boolean).join(' & ')}
                  {' found'}
                </span>
              </p>
              {data.addedTracks?.length > 0 && (
                <details>
                  <summary className="text-[11px] text-emerald-300/80 cursor-pointer hover:text-emerald-200 transition-colors">
                    View tracks
                  </summary>
                  <div className="mt-1.5 space-y-1 max-h-28 overflow-y-auto pl-2 border-l border-emerald-500/25">
                    {data.addedTracks.map((t, i) => (
                      <p key={`lib-track-${i}`} className="text-[11px] text-emerald-200/90 font-mono">{t.artist} — {t.title}{t.album ? ` (${t.album})` : ''}</p>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {/* Book Items found */}
          {(data?.booksScanCompleted || data?.addedBooksCount > 0 || data?.addedBookFilesCount > 0) && (
            <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10">
              <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {[
                    data.addedBooksCount > 0
                      ? `${data.addedBooksCount} new book${data.addedBooksCount !== 1 ? 's' : ''}`
                      : 'No new books',
                    data.addedBookFilesCount > 0
                      ? `${data.addedBookFilesCount} file${data.addedBookFilesCount !== 1 ? 's' : ''}`
                      : data.addedBooksCount > 0 ? null : 'no files',
                  ].filter(Boolean).join(' & ')}
                  {' found'}
                </span>
              </p>
            </div>
          )}

          {/* Failed items */}
          {(data?.failedMovies?.length > 0 || data?.failedShows?.length > 0) && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/25 rounded-xl space-y-1.5">
              <p className="text-xs font-semibold text-rose-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" /> Could not import
              </p>
              {data.failedMovies?.length > 0 && (
                <details>
                  <summary className="text-[11px] text-rose-300/80 cursor-pointer hover:text-rose-200 transition-colors">
                    {data.failedMovies.length} movie(s) failed
                  </summary>
                  <div className="mt-1.5 space-y-2 max-h-36 overflow-y-auto pl-2 border-l border-rose-500/25">
                    {data.failedMovies.map((m, i) => (
                      <div key={`lib-${i}`} className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] text-rose-200 font-mono">{m.title}{m.year ? ` (${m.year})` : ''}</p>
                          <p className="text-[11px] text-rose-300/70">{m.reason}</p>
                          {m.path && <p className="text-[10px] text-slate-400 font-mono truncate" title={m.path}>{m.path}</p>}
                        </div>
                        {m.path && (
                          <button
                            type="button"
                            onClick={() => handleIgnorePath(m.path)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold border border-rose-500/30 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 transition-colors shrink-0"
                            title="Ignore this file in future scans"
                          >
                            <EyeOff className="w-3 h-3" /> Ignore
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {data.failedShows?.length > 0 && (
                <details>
                  <summary className="text-[11px] text-rose-300/80 cursor-pointer hover:text-rose-200 transition-colors">
                    {data.failedShows.length} show(s) failed
                  </summary>
                  <div className="mt-1.5 space-y-2 max-h-36 overflow-y-auto pl-2 border-l border-rose-500/25">
                    {data.failedShows.map((s, i) => (
                      <div key={`lib-${i}`} className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] text-rose-200 font-mono">{s.title}</p>
                          <p className="text-[11px] text-rose-300/70">{s.reason}</p>
                          {s.path && <p className="text-[10px] text-slate-400 font-mono truncate" title={s.path}>{s.path}</p>}
                        </div>
                        {s.path && (
                          <button
                            type="button"
                            onClick={() => handleIgnorePath(s.path)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold border border-rose-500/30 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 transition-colors shrink-0"
                            title="Ignore this file in future scans"
                          >
                            <EyeOff className="w-3 h-3" /> Ignore
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {/* Unreachable paths */}
          {data?.unreachablePaths?.length > 0 && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/25 rounded-xl space-y-2">
              <p className="text-xs font-semibold text-rose-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" /> {data.unreachablePaths.length} path(s) unreachable
              </p>
              <div className="space-y-1">
                {data.unreachablePaths.map((up, i) => (
                  <div key={`lib-${i}`}>
                    <p className="text-[11px] text-rose-200/80 font-mono truncate">{up.path}</p>
                    {up.error && <p className="text-[11px] text-rose-300/70 mt-0.5">{up.error}</p>}
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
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
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 transition-colors border border-rose-500/30"
                >
                  Retry Unreachable Paths
                </button>
              </div>
              <p className="text-[11px] text-rose-300/70">Check that your mounts are connected and accessible on the server.</p>
            </div>
          )}

          {/* Skipped files */}
          {data?.skippedFiles?.length > 0 && (
            <div className="p-3 bg-[#111927] border border-[#1c2d46] rounded-xl space-y-1.5">
              <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" /> {data.skippedFiles.length} file(s) skipped
              </p>
              <details>
                <summary className="text-[11px] text-slate-400 cursor-pointer hover:text-slate-200 transition-colors">
                  View skipped files
                </summary>
                <div className="mt-1.5 space-y-1.5 max-h-32 overflow-y-auto pl-2 border-l border-[#1c2d46]">
                  {data.skippedFiles.map((sf, i) => (
                    <div key={`lib-${i}`} className="text-[11px] text-slate-300">
                      <span className="font-mono">{sf.name}</span>
                      {sf.reason && <span className="text-slate-400 ml-2">— {sf.reason}</span>}
                      {sf.path && <p className="text-[10px] text-slate-500 font-mono truncate" title={sf.path}>{sf.path}</p>}
                    </div>
                  ))}
                </div>
              </details>
            </div>
          )}

          {/* Empty paths */}
          {data?.emptyPaths?.length > 0 && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-xl space-y-1">
              <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" /> {data.emptyPaths.length} path(s) returned no files
              </p>
              {data.emptyPaths.map((ep, i) => (
                <p key={`lib-${i}`} className="text-[11px] text-amber-200/80 font-mono truncate">{ep.path} — {ep.error}</p>
              ))}
              <p className="text-[11px] text-amber-300/70">The mount might be empty or disconnected.</p>
            </div>
          )}
          {ignoredPaths.length > 0 && (
            <div className="p-3 bg-[#111927] border border-[#1c2d46] rounded-xl space-y-1.5">
              <details>
                <summary className="text-xs font-semibold text-slate-300 cursor-pointer hover:text-slate-100 transition-colors flex items-center gap-1.5">
                  <EyeOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{ignoredPaths.length} ignored file(s) skipped during scans</span>
                </summary>
                <div className="mt-2 space-y-1.5 max-h-32 overflow-y-auto pl-2 border-l border-[#1c2d46]">
                  {ignoredPaths.map((p) => (
                    <div key={p} className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="font-mono truncate" title={p}>{p}</span>
                      <button
                        type="button"
                        onClick={() => handleUnignorePath(p)}
                        className="text-rose-400 hover:text-rose-300 text-[10px] font-semibold shrink-0"
                      >
                        Unignore
                      </button>
                    </div>
                  ))}
                </div>
              </details>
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
              movies: { label: 'Movies', icon: Film },
              tv: { label: 'TV', icon: Tv },
              music: { label: 'Music', icon: Music },
              books: { label: 'Books', icon: BookOpen },
              downloads: { label: 'Downloads', icon: Download },
            }[p.type] || { label: p.type, icon: FolderTree };
            const TypeIcon = typeMeta.icon;
            return (
              <div
                key={p.id}
                className="group bg-[#0d1829]/80 hover:bg-[#101e31] px-3.5 py-2.5 rounded-xl border border-[#1c2d46] hover:border-cyan-500/30 flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border shrink-0 bg-cyan-500/10 text-cyan-300 border-cyan-500/25">
                    <TypeIcon className="w-3.5 h-3.5 text-cyan-400" />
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

          </div>
        </SettingsSection>
      )}

      <DuplicateSection />
    </div>
  );
}
