import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../lib/api';
import { formatSize } from '../lib/format';
import {
  BarChart3, Film, Tv, HardDrive, Star,
  CheckCircle2, Hash, Zap, PlayCircle, Activity, Languages, Trash2, FolderOpen,
  Music2, Disc, Mic2, FileAudio, ChevronRight, Loader2, Wrench,
  BookOpen, User, FileText, Search, X
} from 'lucide-react';
import LoadingState from '../components/shared/LoadingState';
import EmptyState from '../components/shared/EmptyState';
import InlineError from '../components/shared/InlineError';
import StickyBar from '../components/shared/StickyBar';
import ModalShell from '../components/shared/ModalShell';
import { useStickyBar } from '../lib/useStickyBar';
import { customAlert, customConfirm } from '../utils/alerts';

const STATUS_CONFIG = {
  downloaded: { color: '#06b6d4', label: 'Downloaded', bg: 'bg-cyan-500' },
  downloading: { color: '#0ea5e9', label: 'Downloading', bg: 'bg-sky-500' },
  monitored:   { color: '#3b82f6', label: 'Monitored',   bg: 'bg-blue-500' },
  unmonitored: { color: '#64748b', label: 'Unmonitored', bg: 'bg-slate-500' },
};

const GENRE_COLORS = [
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
  'from-cyan-600 to-cyan-400',
];

const RATING_CONFIG = [
  { range: '1', color: '#164e63' },
  { range: '2', color: '#164e63' },
  { range: '3', color: '#155e75' },
  { range: '4', color: '#155e75' },
  { range: '5', color: '#0e7490' },
  { range: '6', color: '#0e7490' },
  { range: '7', color: '#0891b2' },
  { range: '8', color: '#0891b2' },
  { range: '9', color: '#06b6d4' },
  { range: '10', color: '#22d3ee' },
];
export default function Statistics() {
  const navigate = useNavigate();
  const { headerRef, stickyVisible } = useStickyBar();
  const [stats, setStats] = useState(null);
  const [musicStats, setMusicStats] = useState(null);
  const [bookStats, setBookStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [missingSubsModal, setMissingSubsModal] = useState(false);
  const [missingSubsData, setMissingSubsData] = useState(null);
  const [missingSubsLoading, setMissingSubsLoading] = useState(false);
  const [syncIssuesModal, setSyncIssuesModal] = useState(false);
  const [syncIssuesData, setSyncIssuesData] = useState(null);
  const [syncIssuesTotal, setSyncIssuesTotal] = useState(0);
  const [syncIssuesFilteredTotal, setSyncIssuesFilteredTotal] = useState(0);
  const [syncIssuesCounts, setSyncIssuesCounts] = useState(null);
  const [syncStatusFilter, setSyncStatusFilter] = useState('all');
  const [syncSearchQuery, setSyncSearchQuery] = useState('');
  const [syncIssuesLoading, setSyncIssuesLoading] = useState(false);
  const [autoRepairLoading, setAutoRepairLoading] = useState(false);
  const [actionLoadingFile, setActionLoadingFile] = useState(null);

  const handleAutoRepair = async () => {
    if (!await customConfirm('Automatically repair all high-confidence subtitle offsets and framerate drifts across your library? Safe .bak backups will be created.', { title: 'Auto-Repair Subtitles' })) {
      return;
    }
    setAutoRepairLoading(true);
    try {
      const res = await api.post('/library/subtitles/auto-repair');
      if (res.data?.status === 'success') {
        const { totalRepaired, offsetRepaired, driftRepaired, reclassified } = res.data.data || {};
        customAlert(`Auto-repair complete! Fixed ${totalRepaired || 0} subtitle track(s) (${offsetRepaired || 0} offsets, ${driftRepaired || 0} drifts, ${reclassified || 0} forced).`, 'success');
        fetchSyncIssues();
        fetchStats();
      }
    } catch (e) {
      customAlert(e.response?.data?.message || 'Auto-repair encountered an error', 'error');
    } finally {
      setAutoRepairLoading(false);
    }
  };

  const openMissingSubs = async () => {
    setMissingSubsModal(true);
    setMissingSubsLoading(true);
    try {
      const res = await api.get('/library/missing-subs');
      if (res.data.status === 'success') {
        setMissingSubsData(res.data.data);
        fetchStats();
      }
    } catch (e) {
      console.error('Failed to fetch missing subs', e);
    } finally {
      setMissingSubsLoading(false);
    }
  };

  const fetchSyncIssues = async (status = syncStatusFilter, q = syncSearchQuery) => {
    setSyncIssuesLoading(true);
    try {
      const res = await api.get('/library/subtitles/sync-issues', {
        params: { status, q: q.trim() || undefined }
      });
      if (res.data.status === 'success') {
        setSyncIssuesData(res.data.data || []);
        setSyncIssuesTotal(res.data.totalCount || 0);
        setSyncIssuesFilteredTotal(res.data.filteredTotal ?? res.data.data?.length ?? 0);
        setSyncIssuesCounts(res.data.countsByStatus || null);
      }
    } catch (e) {
      console.error('Failed to fetch subtitle sync issues', e);
    } finally {
      setSyncIssuesLoading(false);
    }
  };

  const openSyncIssues = async () => {
    setSyncIssuesModal(true);
    setSyncStatusFilter('all');
    setSyncSearchQuery('');
    await fetchSyncIssues('all', '');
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
        await fetchSyncIssues();
        fetchStats();
      }
    } catch (e) {
      customAlert(e.response?.data?.message || 'Repair failed', 'error');
    } finally {
      setActionLoadingFile(null);
    }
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
        customAlert(`AI Translation queued for ${sub.media_title || sub.filename}`, 'success');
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
      { title: 'Delete Subtitle' }
    );
    if (!confirmed) return;

    setActionLoadingFile(sub.filename);
    try {
      const res = await api.delete(`/library/subtitles/tracks/${sub.media_type}/${sub.media_id}/${encodeURIComponent(sub.filename)}`);
      if (res.data.status === 'success') {
        customAlert('Subtitle deleted successfully', 'success');
        setSyncIssuesData(prev => prev.filter(item => item.filename !== sub.filename));
        setSyncIssuesTotal(prev => Math.max(0, prev - 1));
        fetchStats();
      }
    } catch (e) {
      customAlert(e.response?.data?.message || 'Failed to delete subtitle', 'error');
    } finally {
      setActionLoadingFile(null);
    }
  };

  useEffect(() => {
    fetchStats();
  }, []);

  const fetchStats = async () => {
    setError('');
    try {
      const [libRes, musicRes, bookRes] = await Promise.all([
        api.get('/library/stats'),
        api.get('/library/music/stats').catch(() => ({ data: {} })),
        api.get('/library/books/stats').catch(() => ({ data: {} })),
      ]);

      if (libRes.data.status === 'success') {
        setStats(libRes.data.data);
      }
      if (musicRes.data?.status === 'success') {
        setMusicStats(musicRes.data.data);
      }
      if (bookRes.data?.status === 'success') {
        setBookStats(bookRes.data.data);
      }

    } catch (err) {
      console.error('Failed to fetch stats', err);
      setError('Failed to load statistics. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  if (loading) return (
    <div className="space-y-3">
      <PageHeader headerRef={headerRef} stickyVisible={stickyVisible} />
      <LoadingState className="min-h-[40vh] py-16" />
    </div>
  );

  if (error && !stats) return (
    <div className="space-y-3">
      <PageHeader headerRef={headerRef} stickyVisible={stickyVisible} />
      <InlineError message={error} onRetry={fetchStats} />
    </div>
  );

  const hasVideo = Boolean(stats && (stats.totalMovies > 0 || stats.totalShows > 0));
  const hasMusic = Boolean(musicStats && (musicStats.artists > 0 || musicStats.albums > 0));
  const hasBooks = Boolean(bookStats && (bookStats.authors > 0 || bookStats.books > 0));

  if (!hasVideo && !hasMusic && !hasBooks) return (
    <div className="space-y-3">
      <PageHeader headerRef={headerRef} stickyVisible={stickyVisible} />
      <EmptyState icon="stats" title="No data yet" description="Add movies, shows, music, or books to your library to see statistics." />
    </div>
  );

  const maxGenre  = Math.max(...(stats?.topGenres || []).map(([, c]) => c), 1);
  const maxRating = Math.max(...Object.values(stats?.ratingBuckets || {}), 1);

  const movieDonut = Object.entries(stats?.movieStatuses || {}).map(([status, value]) => ({
    value, color: STATUS_CONFIG[status]?.color || '#64748b', label: STATUS_CONFIG[status]?.label || status,
  }));
  const showDonut = Object.entries(stats?.showStatuses || {}).map(([status, value]) => ({
    value, color: STATUS_CONFIG[status]?.color || '#64748b', label: STATUS_CONFIG[status]?.label || status,
  }));

  const totalFiles = (stats?.moviesWithFiles ?? 0) + (stats?.episodesWithFiles ?? 0);
  const totalWithSubs = (stats?.moviesWithSubtitles ?? 0) + (stats?.episodesWithSubtitles ?? 0);
  const totalMissingSubs = (stats?.moviesMissingSubtitles ?? 0) + (stats?.episodesMissingSubtitles ?? 0);

  return (
    <>
      <div className="space-y-3">
        <PageHeader headerRef={headerRef} stickyVisible={stickyVisible} />

      {hasVideo && (
        <>
      {/* ── Hero stat cards ── */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <HeroCard icon={Film}         label="Movies"    value={stats.totalMovies} />
        <HeroCard icon={Tv}           label="TV Shows"  value={stats.totalShows} />
        <HeroCard icon={Hash}         label="Episodes"  value={stats.totalEpisodes.toLocaleString()} />
        <HeroCard icon={CheckCircle2} label="Downloaded" value={`${stats.downloadPct}%`} />
        <HeroCard icon={HardDrive}    label="Storage"   value={formatSize(stats.totalFileSize)} />
        <HeroCard icon={Star}         label="Avg Rating" value={stats.averageRating} />
      </div>



      {/* ── Status donuts + Genres ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

        {/* Status distribution */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 sm:p-6 backdrop-blur-sm">
          <h3 className="text-base font-bold text-slate-200 mb-5 flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-400" /> Library Status
          </h3>

          {/* Summary bar */}
          <div className="flex items-center gap-x-2 sm:gap-4 mb-6 p-2.5 sm:p-3 bg-slate-800/40 rounded-xl border border-white/5 overflow-x-auto hide-scrollbar">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Film className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-cyan-400 shrink-0" />
              <span className="text-xs sm:text-sm font-bold text-slate-200">{stats.totalMovies}</span>
              <span className="text-[10px] text-slate-500 hidden sm:inline">movies</span>
            </div>
            <div className="w-px h-4 sm:h-6 bg-slate-700 shrink-0" />
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Tv className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-cyan-400 shrink-0" />
              <span className="text-xs sm:text-sm font-bold text-slate-200">{stats.totalShows}</span>
              <span className="text-[10px] text-slate-500 hidden sm:inline">shows</span>
            </div>
            <div className="w-px h-4 sm:h-6 bg-slate-700 shrink-0" />
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Hash className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-cyan-400 shrink-0" />
              <span className="text-xs sm:text-sm font-bold text-slate-200">{stats.totalEpisodes?.toLocaleString() ?? 0}</span>
              <span className="text-[10px] text-slate-500 hidden sm:inline">episodes</span>
            </div>
            <div className="w-px h-4 sm:h-6 bg-slate-700 shrink-0" />
            <div className="flex items-center gap-1.5 sm:gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-cyan-400 shrink-0" />
              <span className="text-xs sm:text-sm font-bold text-cyan-400">{stats.downloadPct}%</span>
              <span className="text-[10px] text-slate-500 hidden sm:inline">downloaded</span>
            </div>
          </div>

          {/* Donuts + Legends */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Movies */}
            <div className="bg-slate-800/20 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-1.5 rounded-lg bg-cyan-500/15">
                  <Film className="w-4 h-4 text-cyan-400" />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-200">Movies</p>
                </div>
              </div>
              <div className="flex flex-col md:flex-row items-center gap-4 md:gap-6">
                <div className="relative shrink-0">
                  <DonutChart data={movieDonut} size={130} thickness={14} />
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-xl font-black text-slate-100">{stats.totalMovies}</span>
                    <span className="text-[8px] text-slate-500 uppercase tracking-wide">total</span>
                  </div>
                </div>
                <div className="flex-1 space-y-2 min-w-0 w-full">
                  {Object.entries(stats.movieStatuses).sort((a, b) => b[1] - a[1]).map(([status, count]) => {
                    const cfg = STATUS_CONFIG[status] || { color: '#64748b', label: status };
                    const pct = stats.totalMovies > 0 ? ((count / stats.totalMovies) * 100).toFixed(0) : 0;
                    return (
                      <div key={status} className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cfg.color }} />
                        <span className="text-xs text-slate-400 flex-1 truncate">{cfg.label}</span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-300">{count}</span>
                          <span className="text-[10px] text-slate-600 tabular-nums w-8 text-right">{pct}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Shows */}
            <div className="bg-slate-800/20 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-1.5 rounded-lg bg-cyan-500/15">
                  <Tv className="w-4 h-4 text-cyan-400" />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-200">TV Shows</p>
                </div>
              </div>
              <div className="flex flex-col md:flex-row items-center gap-4 md:gap-6">
                <div className="relative shrink-0">
                  <DonutChart data={showDonut} size={130} thickness={14} />
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-xl font-black text-slate-100">{stats.totalShows}</span>
                    <span className="text-[8px] text-slate-500 uppercase tracking-wide">total</span>
                  </div>
                </div>
                <div className="flex-1 space-y-2 min-w-0 w-full">
                  {Object.entries(stats.showStatuses).sort((a, b) => b[1] - a[1]).map(([status, count]) => {
                    const cfg = STATUS_CONFIG[status] || { color: '#64748b', label: status };
                    const pct = stats.totalShows > 0 ? ((count / stats.totalShows) * 100).toFixed(0) : 0;
                    return (
                      <div key={status} className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cfg.color }} />
                        <span className="text-xs text-slate-400 flex-1 truncate">{cfg.label}</span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-300">{count}</span>
                          <span className="text-[10px] text-slate-600 tabular-nums w-8 text-right">{pct}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Subtitle overview */}
          <div className="border-t border-white/5 mt-4 pt-5">
            <div className="flex items-center gap-2 mb-4">
              <div className="p-1.5 rounded-lg bg-cyan-500/15">
                <Languages className="w-4 h-4 text-cyan-400" />
              </div>
              <h4 className="text-sm font-bold text-slate-200">Subtitles</h4>
            </div>

            {/* Coverage bar */}
            <div className="mb-4">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs text-slate-400">Coverage</span>
                <span className="text-xs font-bold text-cyan-400">
                  {totalWithSubs}/{totalFiles}
                  {totalFiles > 0 && (
                    <span className="text-slate-500 font-normal ml-1">
                      {`(${((totalWithSubs / totalFiles) * 100).toFixed(0)}%)`}
                    </span>
                  )}
                </span>
              </div>
              <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-600 to-cyan-400 rounded-full transition-all duration-700"
                  style={{ width: `${totalFiles > 0 ? (totalWithSubs / totalFiles) * 100 : 0}%` }}
                />
              </div>
            </div>

            {/* Stats cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
              <div className="bg-cyan-500/10 rounded-xl p-3 border border-cyan-500/20">
                <p className="text-lg font-black text-cyan-400">{totalWithSubs}</p>
                <p className="text-[10px] text-cyan-300/70">With subtitles</p>
              </div>
              <div className="bg-cyan-500/10 rounded-xl p-3 border border-cyan-500/20">
                <p className="text-lg font-black text-cyan-400">{totalFiles}</p>
                <p className="text-[10px] text-cyan-300/70">Total files</p>
              </div>
              <button
                onClick={openMissingSubs}
                className="rounded-xl p-3 border text-left w-full transition-colors hover:brightness-125 bg-cyan-500/10 border-cyan-500/20 cursor-pointer"
              >
                <p className="text-lg font-black text-cyan-400">{totalMissingSubs}</p>
                <p className="text-[10px] text-slate-500">Missing subs</p>
              </button>
              <button
                onClick={openSyncIssues}
                className={`rounded-xl p-3 border text-left w-full transition-colors hover:brightness-125 cursor-pointer ${
                  (stats.subtitleSyncIssuesCount || 0) > 0
                    ? 'bg-amber-500/10 border-amber-500/30'
                    : 'bg-cyan-500/10 border-cyan-500/20'
                }`}
                title="Subtitles with runtime cutoff, framerate drift, or audio desync"
              >
                <p className={`text-lg font-black ${(stats.subtitleSyncIssuesCount || 0) > 0 ? 'text-amber-400' : 'text-cyan-400'}`}>
                  {stats.subtitleSyncIssuesCount || 0}
                </p>
                <p className="text-[10px] text-slate-500">
                  {(stats.subtitleSyncIssuesCount || 0) > 0 ? 'Sync / cut issues' : 'Sync issues'}
                </p>
              </button>
            </div>

            {/* Language breakdown */}
            {stats.topSubLanguages?.length > 0 && (
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Top Languages</p>
                <div className="space-y-1.5">
                  {(() => {
                    const maxLangCount = Math.max(...stats.topSubLanguages.map(l => l.count), 1);
                    return stats.topSubLanguages.map(({ lang, name, count }) => (
                      <div key={lang} className="flex items-center gap-2" title={name ? `${name} (${count})` : undefined}>
                        <span className="text-xs font-bold text-slate-300 w-8 uppercase">{lang}</span>
                        <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-cyan-600 to-cyan-400 rounded-full transition-all duration-500"
                            style={{ width: `${(count / maxLangCount) * 100}%` }}
                          />
                        </div>
                        <span className="text-xs font-bold text-slate-400 tabular-nums w-8 text-right">{count}</span>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Top Genres */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 sm:p-6 backdrop-blur-sm">
          <h3 className="text-base font-bold text-slate-200 mb-5 flex items-center gap-2">
            <Zap className="w-4 h-4 text-cyan-400" /> Top 10 Genres
          </h3>
          {stats.topGenres.length > 0 ? (
            <div className="space-y-2.5">
              {stats.topGenres.slice(0, 10).map(([genre, count], i) => (
                <div
                  key={genre}
                  className="flex items-center gap-3 cursor-pointer group"
                  onClick={() => navigate(`/movies?genre=${encodeURIComponent(genre)}`)}
                  title={`View ${genre} content`}
                >
                  <span className="text-xs font-semibold text-slate-500 w-4 text-right">{i + 1}</span>
                  <span className="text-sm font-medium text-slate-300 w-28 truncate group-hover:text-white transition-colors">{genre}</span>
                  <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full bg-gradient-to-r ${GENRE_COLORS[i % GENRE_COLORS.length]} rounded-full transition-all duration-700`}
                      style={{ width: `${(count / maxGenre) * 100}%` }}
                    />
                  </div>
                  <span className="text-xs font-bold text-slate-500 w-7 text-right group-hover:text-slate-300 transition-colors">{count}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-slate-500 text-sm italic py-4 text-center">No genre data available</p>
          )}

          {/* Ratings divider */}
          <hr className="border-white/5 my-6" />

          {/* Ratings — vertical bar chart */}
          <h3 className="text-base font-bold text-slate-200 mb-6 flex items-center gap-2">
            <Star className="w-4 h-4 text-cyan-400" /> Rating Distribution
          </h3>
          <div className="flex items-end gap-3 h-40 mb-3">
            {RATING_CONFIG.map(({ range, color }) => {
              const count = stats.ratingBuckets[range] || 0;
              const pct = maxRating > 0 ? (count / maxRating) * 100 : 0;
              return (
                <div
                  key={range}
                  className="flex-1 flex flex-col items-center gap-1 h-full justify-end cursor-pointer group"
                  onClick={() => navigate(`/movies?rating=${range}`)}
                  title={`Rating ${range}: ${count} item(s)`}
                >
                  <span className="text-[10px] font-bold text-slate-500 group-hover:text-slate-300 transition-colors">{count || ''}</span>
                  <div
                    className="w-full rounded-t-md transition-all duration-700 group-hover:opacity-90"
                    style={{
                      height: pct > 0 ? `${Math.max(pct, 8)}%` : '4%',
                      backgroundColor: color,
                      opacity: pct > 0 ? 0.8 : 0.15,
                      minHeight: pct > 0 ? '8px' : '6px',
                    }}
                  />
                </div>
              );
            })}
          </div>
          <div className="flex items-center gap-3">
            {RATING_CONFIG.map(({ range, color }) => (
              <div key={range} className="flex-1 text-center">
                <span className="text-[9px] font-semibold text-slate-500" style={{ color }}>{range}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Recently Added ── */}
      {stats.recentItems.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 sm:p-6 backdrop-blur-sm">
          <h3 className="text-base font-bold text-slate-200 mb-5 flex items-center gap-2">
            <PlayCircle className="w-4 h-4 text-cyan-400" /> Recently Added
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {stats.recentItems.map(item => (
              <RecentCard key={`${item.mediaType}-${item.id}`} item={item} onClick={() =>
                navigate(item.mediaType === 'movie' ? `/movies/${item.id}` : `/shows/${item.id}`)
              } />
            ))}
          </div>
        </div>
      )}
        </>
      )}

      {/* ── Music Collection Statistics ── */}
      {musicStats && (musicStats.artists > 0 || musicStats.albums > 0) && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 sm:p-6 backdrop-blur-sm">
          <div className="flex items-center justify-between mb-5">
            <h3 className="text-base font-bold text-slate-200 flex items-center gap-2">
              <Music2 className="w-4 h-4 text-emerald-400" /> Music Collection
            </h3>
            <button
              onClick={() => navigate('/music')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-semibold flex items-center gap-1 transition-colors"
            >
              View Music Library <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-slate-800/40 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-2 text-cyan-400 mb-1">
                <Mic2 className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-400">Artists</span>
              </div>
              <p className="text-2xl font-black text-slate-100">{musicStats.artists || 0}</p>
            </div>

            <div className="bg-slate-800/40 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-2 text-sky-400 mb-1">
                <Disc className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-400">Albums</span>
              </div>
              <p className="text-2xl font-black text-slate-100">{musicStats.albums || 0}</p>
              <p className="text-[10px] text-emerald-400 mt-0.5">{musicStats.downloadedAlbums || 0} downloaded</p>
            </div>

            <div className="bg-slate-800/40 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-2 text-indigo-400 mb-1">
                <FileAudio className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-400">Tracks</span>
              </div>
              <p className="text-2xl font-black text-slate-100">{musicStats.tracks || 0}</p>
            </div>

            <div className="bg-slate-800/40 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-2 text-emerald-400 mb-1">
                <HardDrive className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-400">Storage</span>
              </div>
              <p className="text-2xl font-black text-slate-100">{formatSize(musicStats.totalSize || 0)}</p>
            </div>
          </div>
        </div>
      )}

      {/* ── Book Collection Statistics ── */}
      {bookStats && (bookStats.authors > 0 || bookStats.books > 0) && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 sm:p-6 backdrop-blur-sm">
          <div className="flex items-center justify-between mb-5">
            <h3 className="text-base font-bold text-slate-200 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-cyan-400" /> Book Collection
            </h3>
            <button
              onClick={() => navigate('/books')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-semibold flex items-center gap-1 transition-colors"
            >
              View Book Library <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-slate-800/40 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-2 text-cyan-400 mb-1">
                <User className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-400">Authors</span>
              </div>
              <p className="text-2xl font-black text-slate-100">{bookStats.authors || 0}</p>
            </div>

            <div className="bg-slate-800/40 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-2 text-sky-400 mb-1">
                <BookOpen className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-400">Books</span>
              </div>
              <p className="text-2xl font-black text-slate-100">{bookStats.books || 0}</p>
              <p className="text-[10px] text-emerald-400 mt-0.5">{bookStats.downloadedBooks || 0} downloaded</p>
            </div>

            <div className="bg-slate-800/40 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-2 text-indigo-400 mb-1">
                <FileText className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-400">Files</span>
              </div>
              <p className="text-2xl font-black text-slate-100">{bookStats.files || 0}</p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                {bookStats.ebooks || 0} eBooks · {bookStats.audiobooks || 0} audiobooks
              </p>
            </div>

            <div className="bg-slate-800/40 rounded-xl p-4 border border-white/5">
              <div className="flex items-center gap-2 text-emerald-400 mb-1">
                <HardDrive className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-400">Storage</span>
              </div>
              <p className="text-2xl font-black text-slate-100">{formatSize(bookStats.totalSize || 0)}</p>
            </div>
          </div>
        </div>
      )}

      {/* ── Advanced Actions ── */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 sm:p-6 backdrop-blur-sm">
        <h3 className="text-base font-bold text-slate-200 mb-5 flex items-center gap-2">
          <FolderOpen className="w-4 h-4 text-cyan-400" /> Library Management
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <button
            onClick={() => navigate('/stats/health')}
            className="flex items-center gap-4 p-4 rounded-xl bg-slate-800/30 border border-white/5 hover:bg-slate-800/60 hover:border-cyan-500/30 transition-all group text-left"
          >
            <div className="p-3 rounded-lg bg-cyan-500/10 text-cyan-400 group-hover:scale-110 transition-transform">
              <Activity className="w-6 h-6" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-200">Media Health Dashboard</h4>
              <p className="text-xs text-slate-400 mt-1">Check missing episodes, files, and upgradeable content.</p>
            </div>
          </button>
          
          <button
            onClick={() => navigate('/stats/cleanup')}
            className="flex items-center gap-4 p-4 rounded-xl bg-slate-800/30 border border-white/5 hover:bg-slate-800/60 hover:border-cyan-500/30 transition-all group text-left"
          >
            <div className="p-3 rounded-lg bg-cyan-500/10 text-cyan-400 group-hover:scale-110 transition-transform">
              <Trash2 className="w-6 h-6" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-200">Cleanup Candidates</h4>
              <p className="text-xs text-slate-400 mt-1">Find safe-to-delete movies to free up drive space.</p>
            </div>
          </button>
        </div>
        </div>
      </div>

      <ModalShell open={missingSubsModal} onClose={() => setMissingSubsModal(false)} title="Missing Subtitles" size="2xl">
        {missingSubsLoading ? (
          <LoadingState className="py-12" />
        ) : !missingSubsData ? (
          <div className="py-12 text-center text-slate-500">Failed to load data.</div>
        ) : (
          <div className="space-y-6 text-sm">
            {missingSubsData.movies?.length > 0 && (
              <div>
                <h3 className="font-bold text-slate-300 mb-3 text-lg flex items-center gap-2">
                  <Film className="w-5 h-5 text-cyan-400" />
                  Movies without Subtitles
                </h3>
                <div className="bg-slate-900/50 rounded-xl border border-white/5 overflow-hidden divide-y divide-slate-800/50">
                  {missingSubsData.movies.map(m => (
                    <div key={`m-${m.id}`} className="p-3 hover:bg-slate-800/30 transition-colors flex items-center justify-between group">
                      <span className="font-medium text-slate-300 group-hover:text-cyan-400 transition-colors cursor-pointer" onClick={() => { setMissingSubsModal(false); navigate(`/movies/${m.id}`); }}>{m.title} {m.year ? `(${m.year})` : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            
            {missingSubsData.shows?.length > 0 && (
              <div>
                <h3 className="font-bold text-slate-300 mb-3 text-lg flex items-center gap-2">
                  <Tv className="w-5 h-5 text-cyan-400" />
                  Shows with Missing Subtitles
                </h3>
                <div className="bg-slate-900/50 rounded-xl border border-white/5 overflow-hidden divide-y divide-slate-800/50">
                  {missingSubsData.shows.map(s => (
                    <div key={`s-${s.id}`} className="p-3 hover:bg-slate-800/30 transition-colors flex items-center justify-between group">
                      <span className="font-medium text-slate-300 group-hover:text-cyan-400 transition-colors cursor-pointer" onClick={() => { setMissingSubsModal(false); navigate(`/shows/${s.id}`); }}>{s.title}</span>
                      <span className="text-xs bg-slate-800 text-slate-400 px-2 py-1 rounded border border-white/5 shrink-0">
                        {s.missing_episode_count} {s.missing_episode_count === 1 ? 'ep' : 'eps'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {missingSubsData.movies?.length === 0 && missingSubsData.shows?.length === 0 && (
              <div className="py-8 text-center text-slate-500">
                All downloaded files have subtitles!
              </div>
            )}
          </div>
        )}
      </ModalShell>

      <ModalShell open={syncIssuesModal} onClose={() => setSyncIssuesModal(false)} title="Subtitle Synchronization & Integrity" size="4xl">
        {syncIssuesLoading && !syncIssuesData ? (
          <LoadingState className="py-12" />
        ) : !syncIssuesData ? (
          <div className="py-12 text-center text-slate-500">Failed to load sync data.</div>
        ) : syncIssuesTotal === 0 ? (
          <div className="py-10 text-center space-y-3">
            <div className="inline-flex p-3 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <p className="text-slate-200 font-medium text-base">All checked subtitles are in sync!</p>
            <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              No runtime mismatches (cut off subtitles), framerate timing drift, or audio speech desync anomalies have been detected.
            </p>
            <div className="pt-2">
              <button
                onClick={() => { setSyncIssuesModal(false); navigate('/stats/health'); }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-cyan-400 border border-white/5 transition-colors cursor-pointer"
              >
                View Full Health in Media Health &rarr;
              </button>
            </div>
          </div>
        ) : (() => {
          const fixableCount = (syncIssuesCounts?.offset_detected || 0) + (syncIssuesCounts?.drift_detected || 0);
          const mismatchCount = syncIssuesCounts?.duration_mismatch || 0;
          const otherCount = (syncIssuesCounts?.desynced || 0) + (syncIssuesCounts?.invalid_timing || 0);
          const filterTabs = [
            { id: 'all', label: 'All', count: syncIssuesTotal },
            { id: 'fixable', label: 'Fixable', count: fixableCount },
            { id: 'duration_mismatch', label: 'Cut / Runtime', count: mismatchCount },
            { id: 'desynced_or_invalid', label: 'Desync / Invalid', count: otherCount },
          ];
          return (
          <div className="space-y-3.5 text-sm">
            {/* Top summary & actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <p className="text-xs text-slate-400 min-w-0">
                Found <span className="font-semibold text-amber-400 tabular-nums">{syncIssuesTotal.toLocaleString()}</span> subtitle track{syncIssuesTotal === 1 ? '' : 's'} with anomalies
                {syncIssuesFilteredTotal > syncIssuesData.length ? ` (showing top ${syncIssuesData.length})` : ''}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={handleAutoRepair}
                  disabled={autoRepairLoading || fixableCount === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-sm whitespace-nowrap shrink-0"
                  title="Automatically repair all fixable offsets and framerate drifts across the library"
                >
                  {autoRepairLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Wrench className="w-3.5 h-3.5 shrink-0" />}
                  <span>Auto-Repair Fixable{fixableCount > 0 ? ` (${fixableCount})` : ''}</span>
                </button>
                <button
                  onClick={() => { setSyncIssuesModal(false); navigate('/stats/health'); }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-cyan-300 hover:text-cyan-200 border border-white/10 hover:border-cyan-500/40 text-xs font-semibold transition-all cursor-pointer shadow-sm whitespace-nowrap shrink-0"
                >
                  <Activity className="w-3.5 h-3.5 shrink-0" />
                  <span>Media Health &rarr;</span>
                </button>
              </div>
            </div>

            {/* Filter pills + search */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {filterTabs.map((tab) => {
                  const active = syncStatusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setSyncStatusFilter(tab.id);
                        fetchSyncIssues(tab.id, syncSearchQuery);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                        active
                          ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                          : 'bg-slate-900/70 text-slate-400 border-white/10 hover:text-slate-200 hover:border-white/20'
                      }`}
                    >
                      {tab.label} <span className="opacity-75">({tab.count.toLocaleString()})</span>
                    </button>
                  );
                })}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  fetchSyncIssues(syncStatusFilter, syncSearchQuery);
                }}
                className="relative md:w-48 shrink-0"
              >
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={syncSearchQuery}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSyncSearchQuery(val);
                    if (!val) fetchSyncIssues(syncStatusFilter, '');
                  }}
                  placeholder="Filter title or file..."
                  className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-900/80 border border-white/10 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500/50"
                />
                {syncSearchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSyncSearchQuery('');
                      fetchSyncIssues(syncStatusFilter, '');
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                    aria-label="Clear filter"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </form>
            </div>

            {/* Issue rows */}
            <div className="bg-slate-950/55 rounded-xl border border-white/10 overflow-hidden divide-y divide-white/5 max-h-[28rem] overflow-y-auto custom-scrollbar">
              {syncIssuesLoading ? (
                <LoadingState className="py-10" />
              ) : syncIssuesData.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No subtitle tracks match the current filter.
                </div>
              ) : syncIssuesData.map((sub) => {
                const detailText = (() => {
                  if (!sub.sync_details) return null;
                  try {
                    if (typeof sub.sync_details === 'string' && sub.sync_details.startsWith('{')) {
                      const parsed = JSON.parse(sub.sync_details);
                      return parsed.message || sub.sync_details;
                    }
                    if (typeof sub.sync_details === 'object' && sub.sync_details?.message) {
                      return sub.sync_details.message;
                    }
                    return String(sub.sync_details);
                  } catch {
                    return String(sub.sync_details);
                  }
                })();
                const canRepairRow =
                  (sub.sync_status === 'offset_detected' && sub.sync_offset !== null && sub.sync_offset !== undefined) ||
                  (sub.sync_status === 'drift_detected' && sub.sync_drift !== null && sub.sync_drift !== undefined);

                return (
                <div key={sub.id || sub.filename} className="px-4 py-3 hover:bg-white/[0.03] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <button
                        onClick={() => {
                          setSyncIssuesModal(false);
                          if (sub.show_or_movie_id) {
                            navigate(sub.media_type === 'movie' ? `/movies/${sub.show_or_movie_id}` : `/shows/${sub.show_or_movie_id}`);
                          }
                        }}
                        className="text-sm font-semibold text-slate-100 hover:text-cyan-400 transition-colors text-left truncate max-w-full cursor-pointer"
                        title={sub.media_title || sub.title || sub.filename}
                      >
                        {sub.media_title || sub.title || sub.filename}
                      </button>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-white/10 uppercase font-bold text-[10px] shrink-0">
                        {sub.lang_code}
                      </span>
                      {sub.sync_status === 'duration_mismatch' && (
                        <span className="px-2 py-0.5 rounded-md border bg-rose-500/10 text-rose-400 border-rose-500/20 text-[11px] font-semibold shrink-0">
                          Runtime / Cut Mismatch
                        </span>
                      )}
                      {sub.sync_status === 'drift_detected' && (
                        <span className="px-2 py-0.5 rounded-md border bg-amber-500/10 text-amber-400 border-amber-500/20 text-[11px] font-semibold shrink-0">
                          Framerate Drift
                        </span>
                      )}
                      {sub.sync_status === 'desynced' && (
                        <span className="px-2 py-0.5 rounded-md border bg-rose-500/10 text-rose-400 border-rose-500/20 text-[11px] font-semibold shrink-0">
                          Audio Desync
                        </span>
                      )}
                      {sub.sync_status === 'offset_detected' && (
                        <span className="px-2 py-0.5 rounded-md border bg-amber-500/10 text-amber-400 border-amber-500/20 text-[11px] font-semibold tabular-nums shrink-0">
                          Offset: {sub.sync_offset > 0 ? `+${sub.sync_offset}s` : `${sub.sync_offset}s`}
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
                </div>
                );
              })}
            </div>
          </div>
          );
        })()}
      </ModalShell>
    </>
  );
}

// ─────────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────────

function PageHeader({ headerRef, stickyVisible }) {
  return (
    <>
      <div ref={headerRef}>
        <h1 className="text-xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2.5 sm:gap-3 !mb-0">
          <BarChart3 className="w-6 h-6 sm:w-8 sm:h-8 text-cyan-400 shrink-0" /> <span className="truncate">Statistics</span>
        </h1>
        <p className="text-xs sm:text-base text-slate-400 mt-0.5 sm:mt-1 hidden sm:block">Library analytics and insights.</p>
      </div>
      <StickyBar visible={stickyVisible} />
    </>
  );
}

function HeroCard({ icon: Icon, label, value }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 transition-colors hover:border-slate-700">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        <div className="p-1.5 rounded-lg bg-slate-800/80 border border-slate-700/60 text-cyan-400">
          <Icon className="w-3.5 h-3.5" />
        </div>
      </div>
      <p className="text-2xl font-black text-slate-100 tracking-tight">{value}</p>
    </div>
  );
}

function RecentCard({ item, onClick }) {
  const isMovie = item.mediaType === 'movie';
  const borderColor = isMovie ? '#06b6d4' : '#0ea5e9';
  const StatusDot = ({ status }) => {
    const cfg = STATUS_CONFIG[status];
    if (!cfg) return null;
    return <span className="w-1.5 h-1.5 rounded-full shrink-0 mt-0.5" style={{ backgroundColor: cfg.color }} />;
  };

  return (
    <div
      className="flex items-start gap-3 p-4 rounded-xl bg-slate-800/40 hover:bg-slate-800/70 border border-slate-700/50 cursor-pointer transition-all duration-200 hover:border-slate-600/60 group"
      style={{ borderLeft: `3px solid ${borderColor}` }}
      onClick={onClick}
    >
      <div
        className="p-2 rounded-lg shrink-0 mt-0.5"
        style={{ backgroundColor: `${borderColor}18` }}
      >
        {isMovie ? <Film className="w-3.5 h-3.5" style={{ color: borderColor }} /> : <Tv className="w-3.5 h-3.5" style={{ color: borderColor }} />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-1.5">
          <p className="text-sm font-semibold text-slate-200 truncate group-hover:text-white transition-colors leading-tight">{item.title}</p>
          <StatusDot status={item.status} />
        </div>
        <div className="flex items-center gap-2 mt-1">
          {item.year && <span className="text-xs text-slate-500">{item.year}</span>}
          <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded-full" style={{ backgroundColor: `${borderColor}20`, color: borderColor }}>
            {isMovie ? 'Movie' : 'Show'}
          </span>
        </div>
        <p className="text-[10px] text-slate-600 mt-1">
          Added {new Date(item.added_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
        </p>
      </div>
    </div>
  );
}

function DonutChart({ data, size = 120, thickness = 14 }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) return (
    <div style={{ width: size, height: size }} className="flex items-center justify-center">
      <div className="rounded-full bg-slate-800 border-2 border-slate-700" style={{ width: size - thickness, height: size - thickness }} />
    </div>
  );

  const r = (size - thickness) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * r;
  const gap = 3;

  let offset = 0;
  const segments = data.map((d) => {
    const fraction = d.value / total;
    const dash = Math.max(fraction * circumference - gap, 0);
    const seg = { ...d, dash, offset, fraction };
    offset += fraction * circumference;
    return seg;
  });

  return (
    <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#1e293b" strokeWidth={thickness} />
      {segments.map((s, i) => (
        <circle
          key={`row-${i}`}
          cx={cx} cy={cy} r={r}
          fill="none"
          stroke={s.color}
          strokeWidth={thickness}
          strokeDasharray={`${s.dash} ${circumference - s.dash}`}
          strokeDashoffset={-s.offset}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
