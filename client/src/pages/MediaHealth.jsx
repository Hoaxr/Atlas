import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../lib/api';
import { Activity, ShieldCheck, ChevronDown, ChevronUp, Search, Languages, CheckCircle2, Trash2, Loader2, Wrench, X } from 'lucide-react';
import { useStickyBar } from '../lib/useStickyBar';
import StickyBar from '../components/shared/StickyBar';
import { customAlert, customConfirm } from '../utils/alerts';

export default function MediaHealth() {
  const navigate = useNavigate();
  const { headerRef, stickyVisible } = useStickyBar();
  const [healthData, setHealthData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [autoRepairLoading, setAutoRepairLoading] = useState(false);
  const [actionLoadingFile, setActionLoadingFile] = useState(null);
  const [syncFilter, setSyncFilter] = useState('all');
  const [syncSearch, setSyncSearch] = useState('');

  // Expanded sections state
  const [expandedSection, setExpandedSection] = useState(null); // 'movies-missing', 'movies-unmet', etc.

  useEffect(() => {
    fetchHealth();
  }, []);

  const fetchHealth = async () => {
    try {
      const res = await api.get('/library/health');
      if (res.data.status === 'success') {
        setHealthData(res.data.data);
      }
    } catch (err) {
      console.error('Failed to fetch media health', err);
    } finally {
      setLoading(false);
    }
  };

  const handleAutoRepair = async () => {
    if (!await customConfirm('Automatically repair all high-confidence subtitle offsets and framerate drifts across your library? Safe .bak backups will be created.', 'Auto-Repair Subtitles')) {
      return;
    }
    setAutoRepairLoading(true);
    try {
      const res = await api.post('/library/subtitles/auto-repair');
      if (res.data?.status === 'success') {
        const { totalRepaired, offsetRepaired, driftRepaired, reclassified } = res.data.data || {};
        customAlert(`Auto-repair complete! Fixed ${totalRepaired || 0} subtitle track(s) (${offsetRepaired || 0} offsets, ${driftRepaired || 0} drifts, ${reclassified || 0} forced).`, 'success');
        fetchHealth();
      }
    } catch (e) {
      customAlert(e.response?.data?.message || 'Auto-repair encountered an error', 'error');
    } finally {
      setAutoRepairLoading(false);
    }
  };

  const handleRepairSub = async (sub) => {
    setActionLoadingFile(sub.filename);
    try {
      const isOffset = sub.sync_status === 'offset_detected';
      const endpoint = isOffset ? '/library/subtitles/repair/offset' : '/library/subtitles/repair/drift';
      const payload = isOffset
        ? { mediaType: sub.media_type, mediaId: sub.media_id, filename: sub.filename, offsetSeconds: sub.sync_offset }
        : { mediaType: sub.media_type, mediaId: sub.media_id, filename: sub.filename, slope: sub.sync_drift };
      const res = await api.post(endpoint, payload);
      if (res.data?.status === 'success') {
        customAlert(`Repaired "${sub.filename}"`, 'success');
        fetchHealth();
      }
    } catch (e) {
      customAlert(e.response?.data?.message || 'Repair failed', 'error');
    } finally {
      setActionLoadingFile(null);
    }
  };

  const toggleSection = (section) => {
    setExpandedSection(prev => prev === section ? null : section);
  };

  const handleTranslateSub = async (sub) => {
    setActionLoadingFile(sub.filename);
    try {
      const res = await api.post('/library/subtitles/translate', {
        mediaType: sub.media_type,
        mediaId: sub.media_id,
        targetLangs: [sub.lang_code || 'nl'],
        retranslate: true
      });
      if (res.data.status === 'success') {
        customAlert(`AI Translation queued for ${sub.title || sub.filename}`, 'success');
      }
    } catch (e) {
      customAlert(e.response?.data?.message || 'Translation failed or no source subtitle found', 'error');
    } finally {
      setActionLoadingFile(null);
    }
  };

  const handleDeleteSub = async (sub) => {
    const confirmed = await customConfirm(
      `Are you sure you want to delete "${sub.filename}"? Atlas can re-download a fresh copy.`,
      { title: 'Delete Subtitle', confirmText: 'Delete', type: 'warning' }
    );
    if (!confirmed) return;

    setActionLoadingFile(sub.filename);
    try {
      const res = await api.delete(`/library/subtitles/tracks/${sub.media_type}/${sub.media_id}/${encodeURIComponent(sub.filename)}`);
      if (res.data.status === 'success') {
        customAlert('Subtitle deleted successfully', 'success');
        fetchHealth();
      }
    } catch (e) {
      customAlert(e.response?.data?.message || 'Failed to delete subtitle', 'error');
    } finally {
      setActionLoadingFile(null);
    }
  };

  if (loading) {
    return null;
  }

  const { movies, episodes, subtitles } = healthData || { movies: {}, episodes: {}, subtitles: {} };
  const subtitleIssues = subtitles?.issues || [];
  
  const movieCounts = {
    missing: (movies.missing || []).length,
    cutoffUnmet: (movies.cutoffUnmet || []).length,
    cutoffMet: movies.cutoffMetCount ?? (movies.cutoffMet || []).length
  };
  const epCounts = {
    missing: (episodes.missing || []).length,
    cutoffUnmet: (episodes.cutoffUnmet || []).length,
    cutoffMet: episodes.cutoffMetCount ?? (episodes.cutoffMet || []).length
  };

  const totalMovies = movieCounts.cutoffMet + movieCounts.cutoffUnmet + movieCounts.missing;
  const totalEps = epCounts.cutoffMet + epCounts.cutoffUnmet + epCounts.missing;

  const movieHealthScore = totalMovies > 0 ? Math.round((movieCounts.cutoffMet / totalMovies) * 100) : 0;
  const epHealthScore = totalEps > 0 ? Math.round((epCounts.cutoffMet / totalEps) * 100) : 0;

  const HealthList = ({ items, emptyMessage, type, color }) => {
    if (items.length === 0) {
      return (
        <div className="p-4 text-center text-slate-500 text-sm border-t border-slate-700/50 bg-slate-900/30 rounded-b-xl">
          {emptyMessage}
        </div>
      );
    }

    const colorClasses = {
      emerald: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
      purple: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
      amber: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
      rose: 'bg-rose-500/10 text-rose-400 border-rose-500/20',
      slate: 'bg-slate-800 text-slate-300 border-slate-700'
    };

    return (
      <div className="border-t border-slate-700/50 bg-slate-900/50 rounded-b-xl overflow-hidden">
        <ul className="divide-y divide-slate-800/50 max-h-96 overflow-y-auto">
          {items.map(item => (
            <li key={item.id} className="p-3 flex items-center justify-between hover:bg-slate-800/50 transition-colors">
              <div className="min-w-0 flex-1 pr-4">
                <button 
                  onClick={() => navigate(type === 'movie' ? `/movies/${item.id}` : `/shows/${item.show_id}`)}
                  className="font-medium text-slate-200 truncate hover:text-emerald-400 hover:underline text-left block w-full transition-colors" 
                  title={item.title}
                >
                  {item.title}
                </button>
                <div className="flex items-center gap-2 mt-1 text-xs">
                  {item.currentQuality && (
                    <span className={`px-2 py-0.5 rounded border ${colorClasses.slate}`}>
                      Current: {item.currentQuality}
                    </span>
                  )}
                  {item.cutoff && (
                    <span className={`px-2 py-0.5 rounded border ${colorClasses[color]}`}>
                      Wanted: {item.cutoff}
                    </span>
                  )}
                </div>
              </div>
              <button 
                onClick={() => navigate(type === 'movie' ? `/movies/${item.id}` : `/shows/${item.show_id}`)}
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors shrink-0"
                title="View details"
              >
                <Search className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  return (
    <div className="space-y-5 sm:space-y-6 pb-12">
      <StickyBar visible={stickyVisible}>
        <div className="flex items-center gap-2">
          <Activity className="w-5 h-5 text-cyan-400" />
          <h1 className="font-semibold text-slate-200">Media Health</h1>
        </div>
      </StickyBar>

      <div ref={headerRef} className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2.5 sm:gap-3 !mb-0">
            <Activity className="w-6 h-6 sm:w-8 sm:h-8 text-cyan-400 shrink-0" />
            <span className="truncate">Media Health</span>
          </h1>
          <p className="text-xs sm:text-base text-slate-400 mt-0.5 sm:mt-1 hidden sm:block !mb-0">
            Self-healing status, quality cutoffs, and subtitle sync verification.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
        {/* Movies */}
        <div className="bg-slate-900/75 border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xl shadow-black/30">
          <div className="flex items-start justify-between gap-4 mb-5">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-100">Movies Health</h2>
              <div className="flex items-baseline gap-2.5 mt-2">
                <span className="text-3xl sm:text-4xl font-black text-emerald-400 tabular-nums">{movieHealthScore}%</span>
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {movieCounts.cutoffMet} / {totalMovies} at cutoff
                </span>
              </div>
            </div>
            <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-emerald-400" />
            </div>
          </div>

          <div className="w-full h-1.5 rounded-full bg-slate-950/80 overflow-hidden mb-5 border border-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-500"
              style={{ width: `${movieHealthScore}%` }}
            />
          </div>

          <div className="space-y-2.5">
            {/* Cutoff Met */}
            <div className="bg-slate-950/55 rounded-xl border border-white/10">
              <button
                onClick={() => toggleSection('movies-met')}
                className="w-full flex items-center justify-between p-3 hover:bg-white/[0.03] transition-colors rounded-xl cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span className="text-sm text-slate-200 font-medium flex items-center gap-2">
                    Cutoff Met
                    {movieCounts.cutoffMet > 0 && (
                      <span className="text-xs font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 px-2 py-0.5 rounded-md tabular-nums">
                        {movieCounts.cutoffMet}
                      </span>
                    )}
                  </span>
                </div>
                {expandedSection === 'movies-met' ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
              </button>
              {expandedSection === 'movies-met' && (
                <HealthList items={movies.cutoffMet || []} emptyMessage="No movies have met their cutoff profile." type="movie" color="emerald" />
              )}
            </div>

            {/* Upgradable */}
            <div className="bg-slate-950/55 rounded-xl border border-white/10">
              <button
                onClick={() => toggleSection('movies-unmet')}
                className="w-full flex items-center justify-between p-3 hover:bg-white/[0.03] transition-colors rounded-xl cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-amber-400" />
                  <span className="text-sm text-slate-200 font-medium flex items-center gap-2">
                    Upgradable (Cutoff Unmet)
                    {movieCounts.cutoffUnmet > 0 && (
                      <span className="text-xs font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/25 px-2 py-0.5 rounded-md tabular-nums">
                        {movieCounts.cutoffUnmet}
                      </span>
                    )}
                  </span>
                </div>
                {expandedSection === 'movies-unmet' ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
              </button>
              {expandedSection === 'movies-unmet' && (
                <HealthList items={movies.cutoffUnmet || []} emptyMessage="All downloaded movies meet their cutoff!" type="movie" color="amber" />
              )}
            </div>

            {/* Missing */}
            <div className="bg-slate-950/55 rounded-xl border border-white/10">
              <button
                onClick={() => toggleSection('movies-missing')}
                className="w-full flex items-center justify-between p-3 hover:bg-white/[0.03] transition-colors rounded-xl cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-rose-400" />
                  <span className="text-sm text-slate-200 font-medium flex items-center gap-2">
                    Missing Files
                    <span className={`text-xs font-semibold border px-2 py-0.5 rounded-md tabular-nums ${
                      movieCounts.missing > 0
                        ? 'bg-rose-500/15 text-rose-400 border-rose-500/25'
                        : 'bg-slate-800/80 text-slate-400 border-white/10'
                    }`}>
                      {movieCounts.missing}
                    </span>
                  </span>
                </div>
                {expandedSection === 'movies-missing' ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
              </button>
              {expandedSection === 'movies-missing' && (
                <HealthList items={movies.missing || []} emptyMessage="No movies are missing files." type="movie" color="rose" />
              )}
            </div>
          </div>
        </div>

        {/* TV Shows */}
        <div className="bg-slate-900/75 border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xl shadow-black/30">
          <div className="flex items-start justify-between gap-4 mb-5">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-100">TV Shows Health (Episodes)</h2>
              <div className="flex items-baseline gap-2.5 mt-2">
                <span className="text-3xl sm:text-4xl font-black text-cyan-400 tabular-nums">{epHealthScore}%</span>
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {epCounts.cutoffMet} / {totalEps} at cutoff
                </span>
              </div>
            </div>
            <div className="w-11 h-11 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-cyan-400" />
            </div>
          </div>

          <div className="w-full h-1.5 rounded-full bg-slate-950/80 overflow-hidden mb-5 border border-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-blue-500 transition-all duration-500"
              style={{ width: `${epHealthScore}%` }}
            />
          </div>

          <div className="space-y-2.5">
            {/* Cutoff Met */}
            <div className="bg-slate-950/55 rounded-xl border border-white/10">
              <button
                onClick={() => toggleSection('eps-met')}
                className="w-full flex items-center justify-between p-3 hover:bg-white/[0.03] transition-colors rounded-xl cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-cyan-400" />
                  <span className="text-sm text-slate-200 font-medium flex items-center gap-2">
                    Cutoff Met
                    {epCounts.cutoffMet > 0 && (
                      <span className="text-xs font-semibold bg-cyan-500/15 text-cyan-400 border border-cyan-500/25 px-2 py-0.5 rounded-md tabular-nums">
                        {epCounts.cutoffMet}
                      </span>
                    )}
                  </span>
                </div>
                {expandedSection === 'eps-met' ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
              </button>
              {expandedSection === 'eps-met' && (
                <HealthList items={episodes.cutoffMet || []} emptyMessage="No episodes have met their cutoff profile." type="episode" color="purple" />
              )}
            </div>

            {/* Upgradable */}
            <div className="bg-slate-950/55 rounded-xl border border-white/10">
              <button
                onClick={() => toggleSection('eps-unmet')}
                className="w-full flex items-center justify-between p-3 hover:bg-white/[0.03] transition-colors rounded-xl cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-amber-400" />
                  <span className="text-sm text-slate-200 font-medium flex items-center gap-2">
                    Upgradable (Cutoff Unmet)
                    {epCounts.cutoffUnmet > 0 && (
                      <span className="text-xs font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/25 px-2 py-0.5 rounded-md tabular-nums">
                        {epCounts.cutoffUnmet}
                      </span>
                    )}
                  </span>
                </div>
                {expandedSection === 'eps-unmet' ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
              </button>
              {expandedSection === 'eps-unmet' && (
                <HealthList items={episodes.cutoffUnmet || []} emptyMessage="All downloaded episodes meet their cutoff!" type="episode" color="amber" />
              )}
            </div>

            {/* Missing */}
            <div className="bg-slate-950/55 rounded-xl border border-white/10">
              <button
                onClick={() => toggleSection('eps-missing')}
                className="w-full flex items-center justify-between p-3 hover:bg-white/[0.03] transition-colors rounded-xl cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-rose-400" />
                  <span className="text-sm text-slate-200 font-medium flex items-center gap-2">
                    Missing Files
                    <span className={`text-xs font-semibold border px-2 py-0.5 rounded-md tabular-nums ${
                      epCounts.missing > 0
                        ? 'bg-rose-500/15 text-rose-400 border-rose-500/25'
                        : 'bg-slate-800/80 text-slate-400 border-white/10'
                    }`}>
                      {epCounts.missing}
                    </span>
                  </span>
                </div>
                {expandedSection === 'eps-missing' ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
              </button>
              {expandedSection === 'eps-missing' && (
                <HealthList items={episodes.missing || []} emptyMessage="No episodes are missing files." type="episode" color="rose" />
              )}
            </div>
          </div>
        </div>

        {/* Subtitle Synchronization Health */}
        {(() => {
          const fixableCount = subtitleIssues.filter(s => s.sync_status === 'offset_detected' || s.sync_status === 'drift_detected').length;
          const mismatchCount = subtitleIssues.filter(s => s.sync_status === 'duration_mismatch').length;
          const otherCount = subtitleIssues.filter(s => s.sync_status === 'desynced' || s.sync_status === 'invalid_timing').length;
          const filterTabs = [
            { id: 'all', label: 'All', count: subtitleIssues.length },
            { id: 'fixable', label: 'Fixable', count: fixableCount },
            { id: 'duration_mismatch', label: 'Cut / Runtime', count: mismatchCount },
            { id: 'other', label: 'Desync / Invalid', count: otherCount },
          ];
          const queryLower = syncSearch.trim().toLowerCase();
          const filteredIssues = subtitleIssues.filter((sub) => {
            if (syncFilter === 'fixable' && sub.sync_status !== 'offset_detected' && sub.sync_status !== 'drift_detected') return false;
            if (syncFilter === 'duration_mismatch' && sub.sync_status !== 'duration_mismatch') return false;
            if (syncFilter === 'other' && sub.sync_status !== 'desynced' && sub.sync_status !== 'invalid_timing') return false;
            if (queryLower) {
              const titleMatch = (sub.title || '').toLowerCase().includes(queryLower);
              const fileMatch = (sub.filename || '').toLowerCase().includes(queryLower);
              if (!titleMatch && !fileMatch) return false;
            }
            return true;
          });

          return (
            <div className="lg:col-span-2 bg-slate-900/75 border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xl shadow-black/30">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-cyan-400 shrink-0">
                    <Languages className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-slate-100">
                      Subtitle Synchronization Health
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Automated audio speech VAD timing & cross-track drift verification
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {subtitleIssues.length > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoRepair}
                      disabled={autoRepairLoading || fixableCount === 0}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-sm whitespace-nowrap shrink-0"
                      title="Automatically repair all fixable offsets and framerate drifts across the library"
                    >
                      {autoRepairLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Wrench className="w-3.5 h-3.5 shrink-0" />}
                      <span>Auto-Repair Fixable{fixableCount > 0 ? ` (${fixableCount})` : ''}</span>
                    </button>
                  )}
                  <span className={`px-3 py-1.5 text-xs font-semibold rounded-lg border tabular-nums ${
                    subtitleIssues.length === 0
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                  }`}>
                    {subtitleIssues.length === 0 ? 'All Subtitles Synced' : `${subtitleIssues.length} Sync Issue${subtitleIssues.length > 1 ? 's' : ''}`}
                  </span>
                </div>
              </div>

              {subtitleIssues.length === 0 ? (
                <div className="p-6 text-center text-slate-400 text-sm bg-slate-950/50 rounded-xl border border-white/10 flex items-center justify-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>No subtitle synchronization anomalies detected across library</span>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {filterTabs.map((tab) => {
                        const active = syncFilter === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setSyncFilter(tab.id)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                              active
                                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                                : 'bg-slate-950/60 text-slate-400 border-white/10 hover:text-slate-200 hover:border-white/20'
                            }`}
                          >
                            {tab.label} <span className="opacity-75">({tab.count})</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="relative md:w-52 shrink-0">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={syncSearch}
                        onChange={(e) => setSyncSearch(e.target.value)}
                        placeholder="Filter title or file..."
                        className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-950/80 border border-white/10 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500/50"
                      />
                      {syncSearch && (
                        <button
                          type="button"
                          onClick={() => setSyncSearch('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                          aria-label="Clear filter"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="bg-slate-950/55 rounded-xl border border-white/10 overflow-hidden">
                    {filteredIssues.length === 0 ? (
                      <div className="py-8 text-center text-xs text-slate-500">
                        No subtitle tracks match the current filter.
                      </div>
                    ) : (
                      <ul className="divide-y divide-white/5 max-h-[28rem] overflow-y-auto custom-scrollbar">
                        {filteredIssues.map((sub) => {
                          const detailText = (() => {
                            if (!sub.sync_details) return null;
                            if (typeof sub.sync_details === 'string') return sub.sync_details;
                            if (typeof sub.sync_details === 'object' && sub.sync_details?.message) return sub.sync_details.message;
                            return String(sub.sync_details);
                          })();
                          const canRepairRow =
                            (sub.sync_status === 'offset_detected' && sub.sync_offset !== null && sub.sync_offset !== undefined) ||
                            (sub.sync_status === 'drift_detected' && sub.sync_drift !== null && sub.sync_drift !== undefined);

                          return (
                            <li key={sub.id || sub.filename} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <button
                                    onClick={() => navigate(sub.media_type === 'movie' ? `/movies/${sub.show_or_movie_id}` : `/shows/${sub.show_or_movie_id}`)}
                                    className="text-sm font-semibold text-slate-100 truncate max-w-full hover:text-cyan-400 text-left cursor-pointer transition-colors"
                                    title={sub.title}
                                  >
                                    {sub.title}
                                  </button>
                                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-white/10 uppercase font-bold text-[10px] shrink-0">
                                    {sub.lang_code}
                                  </span>
                                  {sub.sync_status === 'offset_detected' && (
                                    <span className="px-2 py-0.5 rounded-md border bg-amber-500/10 text-amber-400 border-amber-500/20 text-[11px] font-semibold tabular-nums shrink-0">
                                      Offset: {sub.sync_offset > 0 ? `+${sub.sync_offset}s` : `${sub.sync_offset}s`}
                                    </span>
                                  )}
                                  {sub.sync_status === 'drift_detected' && (
                                    <span className="px-2 py-0.5 rounded-md border bg-amber-500/10 text-amber-400 border-amber-500/20 text-[11px] font-semibold shrink-0">
                                      Framerate Drift
                                    </span>
                                  )}
                                  {sub.sync_status === 'duration_mismatch' && (
                                    <span className="px-2 py-0.5 rounded-md border bg-rose-500/10 text-rose-400 border-rose-500/20 text-[11px] font-semibold shrink-0">
                                      Runtime / Cut Mismatch
                                    </span>
                                  )}
                                  {sub.sync_status === 'desynced' && (
                                    <span className="px-2 py-0.5 rounded-md border bg-rose-500/10 text-rose-400 border-rose-500/20 text-[11px] font-semibold shrink-0">
                                      Speech Desync
                                    </span>
                                  )}
                                  {sub.sync_status === 'invalid_timing' && (
                                    <span className="px-2 py-0.5 rounded-md border bg-rose-500/10 text-rose-400 border-rose-500/20 text-[11px] font-semibold shrink-0">
                                      Invalid Timing
                                    </span>
                                  )}
                                </div>
                                {detailText && (
                                  <p className="text-xs text-slate-400 mt-1 leading-relaxed break-words">
                                    {detailText}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center justify-end gap-1.5 shrink-0 self-end sm:self-center">
                                {canRepairRow && (
                                  <button
                                    onClick={() => handleRepairSub(sub)}
                                    disabled={actionLoadingFile === sub.filename}
                                    className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/30 transition-colors cursor-pointer disabled:opacity-50"
                                    title={sub.sync_status === 'offset_detected' ? `Shift timestamps by ${sub.sync_offset > 0 ? '+' : ''}${sub.sync_offset}s` : 'Repair framerate drift'}
                                  >
                                    {actionLoadingFile === sub.filename ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
                                  </button>
                                )}
                                {sub.lang_code !== 'en' && (
                                  <button
                                    onClick={() => handleTranslateSub(sub)}
                                    disabled={actionLoadingFile === sub.filename}
                                    className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-cyan-400 border border-white/10 transition-colors cursor-pointer disabled:opacity-50"
                                    title="AI translate full track from English"
                                  >
                                    {actionLoadingFile === sub.filename ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
                                  </button>
                                )}
                                <button
                                  onClick={() => handleDeleteSub(sub)}
                                  disabled={actionLoadingFile === sub.filename}
                                  className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors cursor-pointer disabled:opacity-50"
                                  title="Delete broken subtitle file"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

      </div>
    </div>
  );
}
