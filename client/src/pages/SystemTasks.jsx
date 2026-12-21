import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import api from '../lib/api';
import { motion } from 'framer-motion';
import {
  Play, Square, Clock, CheckCircle2, AlertCircle, Activity, Loader2, Timer,
  ListTodo, RefreshCw, MessageSquare, Trash2, Sparkles, ShieldCheck, Search, X, Filter
} from 'lucide-react';
import StickyBar from '../components/shared/StickyBar';
import LoadingState from '../components/shared/LoadingState';
import { FilterSelect } from '../components/shared/FilterSelect';
import { useStickyBar } from '../lib/useStickyBar';
import { customConfirm, customAlert } from '../utils/alerts';

const LEVEL_CONFIG = {
  success: {
    icon: CheckCircle2,
    badgeBg: 'bg-emerald-500/10',
    iconColor: 'text-emerald-400',
    border: 'border-emerald-500/20',
  },
  error: {
    icon: AlertCircle,
    badgeBg: 'bg-rose-500/10',
    iconColor: 'text-rose-400',
    border: 'border-rose-500/20',
  },
  warn: {
    icon: AlertCircle,
    badgeBg: 'bg-amber-500/10',
    iconColor: 'text-amber-400',
    border: 'border-amber-500/20',
  },
  info: {
    icon: Activity,
    badgeBg: 'bg-cyan-500/10',
    iconColor: 'text-cyan-400',
    border: 'border-cyan-500/20',
  },
};

const TIME_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric',
  hour: '2-digit', minute: '2-digit',
});

const getTaskIcon = (id, name) => {
  const lower = ((id || '') + ' ' + (name || '')).toLowerCase();
  if (lower.includes('subtitle')) return MessageSquare;
  if (lower.includes('sync') || lower.includes('simkl') || lower.includes('refresh')) return RefreshCw;
  if (lower.includes('clean') || lower.includes('retention') || lower.includes('delete')) return Trash2;
  if (lower.includes('ai') || lower.includes('translat')) return Sparkles;
  if (lower.includes('health')) return ShieldCheck;
  return ListTodo;
};

const TASK_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'automation', label: 'Downloads & Search' },
  { id: 'subtitles', label: 'Subtitles & AI' },
  { id: 'library', label: 'Library & Sync' },
  { id: 'music', label: 'Music' },
  { id: 'books', label: 'Books' },
  { id: 'system', label: 'System & Maintenance' },
];

const getTaskCategory = (id) => {
  const s = (id || '').toLowerCase();
  if (s.startsWith('music_')) return 'music';
  if (s.startsWith('book_')) return 'books';
  if (s.includes('subtitle') || s.includes('ai_translator')) return 'subtitles';
  if (s === 'search_cycle' || s === 'media_mover') return 'automation';
  if (s.includes('metadata') || s.includes('simkl') || s.includes('poster') || s.includes('missing_files') || s.includes('orphaned') || s.includes('disk_audit')) return 'library';
  return 'system';
};

const formatCronLabel = (cron) => {
  if (!cron) return 'Manual';
  const parts = String(cron).trim().split(/\s+/);
  if (parts.length !== 5) return cron;
  const [min, hour, dom, mon, dow] = parts;
  if (dom === '*' && mon === '*') {
    if (min.startsWith('*/') && hour === '*' && dow === '*') return `Every ${min.slice(2)}m`;
    if (/^\d+,\d+$/.test(min) && hour === '*' && dow === '*') {
      const [a, b] = min.split(',').map(Number);
      if (Math.abs(b - a) === 30) return 'Every 30m';
    }
    if (/^\d+$/.test(min) && hour === '*' && dow === '*') return min === '0' ? 'Hourly' : `Hourly (:${min.padStart(2, '0')})`;
    if (/^\d+$/.test(min) && hour.startsWith('*/') && dow === '*') return `Every ${hour.slice(2)}h`;
    if (/^\d+$/.test(min) && /^\d+$/.test(hour)) {
      const time = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`;
      if (dow === '*') return `Daily · ${time}`;
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      if (/^[0-6]$/.test(dow)) return `${days[Number(dow)]} · ${time}`;
    }
  }
  return cron;
};

export default function SystemTasks() {
  const { headerRef, stickyVisible } = useStickyBar();
  const [activeTab, setActiveTab] = useState(() => localStorage.getItem('atlas_tasks_tab') || 'tasks');
  const [tasks, setTasks] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [runningTaskId, setRunningTaskId] = useState(null);
  const [recentlyRan, setRecentlyRan] = useState({});
  const [taskSearch, setTaskSearch] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const prevLastRunRef = useRef({});
  const prevLogTopIdRef = useRef(null);
  const prevLogLenRef = useRef(0);
  const timersRef = useRef([]);

  useEffect(() => {
    try { localStorage.setItem('atlas_tasks_tab', activeTab); } catch { /* ignore */ }
  }, [activeTab]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
    };
  }, []);

  const fetchTasks = useCallback(async () => {
    try {
      const res = await api.get('/tasks');
      if (res.data.status === 'success') {
        const newTasks = res.data.data;
        setTasks(newTasks);

        const prev = prevLastRunRef.current;
        // On first fetch, seed the ref so we don't flash all tasks as "just ran"
        if (Object.keys(prev).length === 0) {
          for (const t of newTasks) {
            prev[t.id] = t.lastRun;
          }
        } else {
          const updated = {};
          for (const t of newTasks) {
            if (t.lastRun && t.lastRun !== prev[t.id] && t.status !== 'running') {
              updated[t.id] = true;
            }
            prev[t.id] = t.lastRun;
          }
          if (Object.keys(updated).length > 0) {
            setRecentlyRan(prev => ({ ...prev, ...updated }));
            const timer = setTimeout(() => {
              setRecentlyRan(prev => {
                const next = { ...prev };
                for (const id of Object.keys(updated)) delete next[id];
                return next;
              });
            }, 4000);
            timersRef.current.push(timer);
          }
        }
      }
    } catch (err) {
      console.error('Failed to fetch tasks', err);
    }
  }, []);

  const fetchLogs = useCallback(async () => {
    try {
      const res = await api.get('/logs', { params: { limit: 150 } });
      if (res.data.status === 'success') {
        const nextLogs = res.data.data || [];
        const topId = nextLogs[0]?.id ?? null;
        if (topId !== prevLogTopIdRef.current || nextLogs.length !== prevLogLenRef.current) {
          setLogs(nextLogs);
          prevLogTopIdRef.current = topId;
          prevLogLenRef.current = nextLogs.length;
        }
      }
    } catch (err) {
      console.error('Failed to fetch logs', err);
    }
  }, []);

  useEffect(() => {
    Promise.all([fetchTasks(), fetchLogs()]).finally(() => {
      setLoading(false);
    });
    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      fetchTasks();
      fetchLogs();
    }, 3000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchTasks();
        fetchLogs();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchTasks, fetchLogs]);

  const isRunning = useCallback((task) => task.status === 'running' || recentlyRan[task.id], [recentlyRan]);

  const categoryCounts = useMemo(() => {
    const counts = { all: tasks.length, automation: 0, subtitles: 0, library: 0, music: 0, books: 0, system: 0 };
    for (const t of tasks) {
      const cat = getTaskCategory(t.id);
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [tasks]);

  const groupedTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    const filtered = tasks.filter((t) => {
      if (selectedCategory !== 'all' && getTaskCategory(t.id) !== selectedCategory) return false;
      if (!q) return true;
      return (t.name || '').toLowerCase().includes(q)
        || (t.description || '').toLowerCase().includes(q)
        || (t.id || '').toLowerCase().includes(q);
    });

    const sortTasks = (list) => [...list].sort((a, b) => {
      const aRun = isRunning(a) ? 0 : (a.status === 'error' ? 1 : 2);
      const bRun = isRunning(b) ? 0 : (b.status === 'error' ? 1 : 2);
      if (aRun !== bRun) return aRun - bRun;
      const aNext = a.nextRun ? Date.parse(a.nextRun) : Number.MAX_SAFE_INTEGER;
      const bNext = b.nextRun ? Date.parse(b.nextRun) : Number.MAX_SAFE_INTEGER;
      return aNext - bNext;
    });

    if (selectedCategory !== 'all') {
      return [{ id: selectedCategory, label: TASK_CATEGORIES.find(c => c.id === selectedCategory)?.label || '', items: sortTasks(filtered) }];
    }

    return TASK_CATEGORIES
      .filter((c) => c.id !== 'all')
      .map((c) => ({
        id: c.id,
        label: c.label,
        items: sortTasks(filtered.filter((t) => getTaskCategory(t.id) === c.id)),
      }))
      .filter((g) => g.items.length > 0);
  }, [tasks, taskSearch, selectedCategory, isRunning]);

  const formatTime = (dateString) => {
    if (!dateString) return 'Never';
    const date = new Date(dateString);
    const diffMs = Date.now() - date.getTime();
    if (diffMs < 60000) return 'Just now';
    const mins = Math.floor(diffMs / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const formatNextRun = (dateString) => {
    if (!dateString) return '—';
    const date = new Date(dateString);
    const diffMs = date.getTime() - Date.now();
    if (diffMs <= 0) return 'Due now';
    const mins = Math.floor(diffMs / 60000);
    if (mins < 60) return `in ${mins}m`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `in ${hours}h`;
    const days = Math.floor(hours / 24);
    return `in ${days}d`;
  };

  const formatDuration = (ms) => {
    if (ms === null || ms === undefined) return null;
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    const minutes = Math.floor(ms / 60000);
    const seconds = ((ms % 60000) / 1000).toFixed(0);
    return `${minutes}m ${seconds}s`;
  };

  const handleRunTask = async (id) => {
    setRunningTaskId(id);
    try {
      await api.post(`/tasks/${id}/run`);
      // Trigger an immediate fetch so the UI updates
      fetchTasks();
    } catch (err) {
      console.error('Failed to run task', err);
      customAlert(err.response?.data?.message || 'Failed to trigger task', 'error');
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleStopTask = async (id) => {
    setRunningTaskId(id);
    try {
      await api.post(`/tasks/${id}/stop`);
      setRecentlyRan(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      fetchTasks();
    } catch (err) {
      console.error('Failed to stop task', err);
      customAlert(err.response?.data?.message || 'Failed to stop task', 'error');
    } finally {
      setRunningTaskId(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div ref={headerRef} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-3xl font-bold font-display tracking-tight text-slate-100 flex items-center gap-2.5 sm:gap-3 !mb-0">
            <ListTodo className="w-6 h-6 sm:w-8 sm:h-8 text-cyan-400 shrink-0" /> <span className="truncate">System Tasks</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 hidden sm:block !mb-0 font-sans">
            Monitor and manually trigger background automation tasks.
          </p>
        </div>
      </div>

      <StickyBar visible={stickyVisible} />

      {/* Tabs */}
      <div className="flex items-center justify-between gap-2">
        <div className="relative flex items-center bg-[#101e31] p-1 rounded-xl border border-[#1c2d46] shadow-inner select-none w-fit shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('tasks')}
            className={`relative flex items-center justify-center gap-1.5 sm:gap-2.5 px-2.5 sm:px-5 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors duration-150 ${
              activeTab === 'tasks' ? 'text-slate-950 font-bold' : 'text-slate-100 hover:text-white'
            }`}
          >
            {activeTab === 'tasks' && (
              <motion.div
                layoutId="tasks-tab-slider"
                className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                transition={{ type: 'spring', stiffness: 500, damping: 35 }}
              />
            )}
            <ListTodo className={`relative z-10 w-4 h-4 sm:w-[18px] sm:h-[18px] shrink-0 transition-colors duration-150 ${activeTab === 'tasks' ? 'text-slate-950' : 'text-slate-100'}`} />
            <span className="relative z-10">Tasks</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('activity')}
            className={`relative flex items-center justify-center gap-1.5 sm:gap-2.5 px-2.5 sm:px-5 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors duration-150 ${
              activeTab === 'activity' ? 'text-slate-950 font-bold' : 'text-slate-100 hover:text-white'
            }`}
          >
            {activeTab === 'activity' && (
              <motion.div
                layoutId="tasks-tab-slider"
                className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#38a7f4] to-[#2291ea] shadow-sm"
                transition={{ type: 'spring', stiffness: 500, damping: 35 }}
              />
            )}
            <Clock className={`relative z-10 w-4 h-4 sm:w-[18px] sm:h-[18px] shrink-0 transition-colors duration-150 ${activeTab === 'activity' ? 'text-slate-950' : 'text-slate-100'}`} />
            <span className="relative z-10">Activity Log</span>
          </button>
        </div>

        {activeTab === 'tasks' && (
          <div className="flex sm:hidden items-center gap-2 shrink-0">
            <FilterSelect
              value={selectedCategory}
              onChange={(event) => setSelectedCategory(event.target.value)}
              label={`All (${categoryCounts.all || 0})`}
              icon={Filter}
              mobileIconOnly
              title="Filter task categories"
            >
              {TASK_CATEGORIES
                .filter((c) => c.id !== 'all' && (categoryCounts[c.id] || 0) > 0)
                .map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label} ({categoryCounts[cat.id] || 0})
                  </option>
                ))}
            </FilterSelect>
            <button
              type="button"
              onClick={() => setMobileSearchOpen((open) => !open)}
              className={`relative h-9 w-9 flex items-center justify-center rounded-xl border transition-colors ${
                taskSearch
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                  : 'border-[#1c2d46] bg-[#0c1626] text-slate-400 hover:text-white'
              }`}
              title={mobileSearchOpen ? 'Close task search' : 'Search tasks'}
              aria-label={mobileSearchOpen ? 'Close task search' : 'Search tasks'}
            >
              {mobileSearchOpen ? <X className="w-4 h-4" /> : <Search className="w-4 h-4" />}
              {taskSearch && !mobileSearchOpen && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-cyan-400 ring-2 ring-[#0d1829]" />
              )}
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <LoadingState className="min-h-[40vh] py-16" />
      ) : activeTab === 'tasks' ? (
        <div className="space-y-5">
          {/* Smart Filter & Category Bar */}
          <div className={`${mobileSearchOpen ? 'flex' : 'hidden'} sm:flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>

            {/* Desktop category pills */}
            <div className="hidden sm:flex flex-wrap items-center gap-2">
              {TASK_CATEGORIES.filter((c) => c.id === 'all' || (categoryCounts[c.id] || 0) > 0).map((cat) => {
                const active = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all border ${
                      active
                        ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40 shadow-sm'
                        : 'bg-[#101e31] text-slate-300 border-[#1c2d46] hover:border-slate-600 hover:text-white'
                    }`}
                  >
                    {cat.label}
                    <span className={`ml-2 text-xs font-mono ${active ? 'text-cyan-300/90' : 'text-slate-500'}`}>
                      {categoryCounts[cat.id] || 0}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-64 shrink-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500 pointer-events-none" />
              <input
                type="text"
                value={taskSearch}
                onChange={(e) => setTaskSearch(e.target.value)}
                placeholder="Filter tasks..."
                autoFocus={mobileSearchOpen}
                className="w-full h-9 pl-8 pr-7 bg-[#0c1626] border border-[#1c2d46] rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500/50"
              />
              {taskSearch && (
                <button
                  type="button"
                  onClick={() => setTaskSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                  title="Clear task search"
                  aria-label="Clear task search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {groupedTasks.map((group) => (
            <div key={group.id} className="space-y-2.5">
              {selectedCategory === 'all' && (
                <div className="flex items-center px-1">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                    {group.label}
                  </h2>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {group.items.map((task, idx) => {
                  const Icon = getTaskIcon(task.id, task.name);
                  const running = isRunning(task);
                  const isOddLast = group.items.length % 2 === 1 && idx === group.items.length - 1;
                  return (
                    <div
                      key={task.id}
                      className={`glass-panel rounded-2xl p-3.5 sm:p-4 border transition-all flex flex-col justify-between gap-3 group relative overflow-hidden ${
                        task.disabled
                          ? 'border-white/5 opacity-60'
                          : 'border-white/10 hover:border-slate-700/80'
                      } ${isOddLast ? 'lg:col-span-2' : ''}`}
                    >
                      {/* Left accent bar */}
                      <div className={`absolute top-0 left-0 w-1 h-full transition-colors ${
                        task.disabled ? 'bg-slate-600' :
                        running ? 'bg-cyan-400 animate-pulse' :
                        task.status === 'error' ? 'bg-rose-500' :
                        'bg-emerald-500/75'
                      }`} />

                      {/* Top row */}
                      <div className="flex items-start gap-3 pl-1.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#101e31] border border-[#1c2d46] flex items-center justify-center shrink-0 group-hover:border-cyan-500/30 transition-colors">
                          <Icon className={`w-4 h-4 transition-colors ${
                            running ? 'text-cyan-400 animate-spin' :
                            task.status === 'error' ? 'text-rose-400' :
                            'text-cyan-400'
                          }`} />
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-bold font-display text-slate-100 group-hover:text-white truncate">
                              {task.name}
                            </h3>
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-300/90 bg-[#101e31] border border-[#1c2d46] px-2 py-0.5 rounded-md shrink-0"
                              title={`Cron: ${task.cronExpression}`}
                            >
                              <Clock className="w-2.5 h-2.5 text-cyan-400/80 shrink-0" />
                              {formatCronLabel(task.cronExpression)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5 line-clamp-1" title={task.description}>
                            {task.description}
                          </p>
                        </div>
                      </div>

                      {/* Bottom row: timing + status + Run */}
                      <div className="flex items-center justify-between gap-2 pl-1.5 pt-2 border-t border-white/5 text-[11px]">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-400 min-w-0">
                          <span title={task.lastRun ? new Date(task.lastRun).toLocaleString() : ''}>
                            Last: <strong className="text-slate-200 font-semibold">{formatTime(task.lastRun)}</strong>
                          </span>
                          <span title={task.nextRun ? new Date(task.nextRun).toLocaleString() : ''}>
                            Next: <strong className="text-slate-200 font-semibold">{formatNextRun(task.nextRun)}</strong>
                          </span>
                          {task.lastRunDuration !== null && task.lastRunDuration !== undefined && (
                            <span className="inline-flex items-center gap-1 text-slate-400">
                              <Timer className="w-3 h-3 text-cyan-400/80" />
                              {formatDuration(task.lastRunDuration)}
                            </span>
                          )}
                          {task.lastMessage && !running && task.lastMessage !== 'Task completed successfully' && task.lastMessage !== 'Task started' && (
                            <span
                              className={`truncate max-w-[180px] px-1.5 py-0.5 rounded ${
                                task.status === 'error' ? 'text-rose-400 bg-rose-500/10' : 'text-slate-400 bg-slate-800/60'
                              }`}
                              title={task.lastMessage}
                            >
                              {task.lastMessage}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {task.disabled && task.settingsLink && (
                            <Link
                              to={task.settingsLink}
                              className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 underline underline-offset-2 whitespace-nowrap"
                              title={task.disabledReason}
                            >
                              {task.disabledReason || 'Enable in Settings'}
                            </Link>
                          )}
                          {running ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-400 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded-full">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              {task.status === 'running' ? 'Running' : 'Done'}
                            </span>
                          ) : task.status === 'error' && !task.disabled && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/20 px-2 py-0.5 rounded-full">
                              <AlertCircle className="w-3 h-3" />
                              Error
                            </span>
                          )}
                          {task.status === 'running' ? (
                            <button
                              type="button"
                              onClick={() => handleStopTask(task.id)}
                              disabled={runningTaskId === task.id}
                              className="flex items-center gap-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 hover:text-rose-200 border border-rose-500/30 hover:border-rose-400/50 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                            >
                              {runningTaskId === task.id ? (
                                <Loader2 className="w-3 h-3 animate-spin text-rose-400" />
                              ) : (
                                <Square className="w-3 h-3 text-rose-400 fill-rose-400/30" />
                              )}
                              Stop
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleRunTask(task.id)}
                              disabled={task.disabled || running || runningTaskId === task.id}
                              className="flex items-center gap-1.5 bg-[#101e31] hover:bg-[#162740] text-slate-100 hover:text-white border border-[#1c2d46] hover:border-cyan-500/40 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                            >
                              {runningTaskId === task.id ? (
                                <Loader2 className="w-3 h-3 animate-spin text-cyan-400" />
                              ) : (
                                <Play className="w-3 h-3 text-cyan-400 fill-cyan-400/20" />
                              )}
                              Run
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {(tasks.length === 0 || groupedTasks.length === 0) && (
            <div className="glass-panel rounded-2xl p-10 text-center border border-white/10">
              <ListTodo className="w-9 h-9 mx-auto text-slate-600 mb-2" />
              <p className="text-sm text-slate-400 font-medium">
                {tasks.length === 0 ? 'No tasks registered yet.' : 'No tasks match your filter.'}
              </p>
            </div>
          )}
        </div>
      ) : (
        /* Activity Log */
        <div className="space-y-6">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm sm:text-base font-bold font-display text-slate-200 flex items-center gap-2">
              <Clock className="w-4 h-4 text-cyan-400" /> Recent Events
              {logs.length > 0 && (
                <span className="text-xs font-semibold text-slate-400 bg-[#101e31] border border-[#1c2d46] px-2 py-0.5 rounded-full">{logs.length}</span>
              )}
            </h2>

            <button
              type="button"
              onClick={async () => {
                const confirmed = await customConfirm('Are you sure you want to clear all activity logs?', {
                  title: 'Clear Logs',
                  confirmText: 'Clear',
                  type: 'error',
                });
                if (confirmed) {
                  try {
                    await api.delete('/logs');
                    setLogs([]);
                    prevLogTopIdRef.current = null;
                    prevLogLenRef.current = 0;
                    customAlert('Activity logs cleared', 'success');
                  } catch (e) {
                    console.error('Failed to clear logs', e);
                    customAlert('Failed to clear logs', 'error');
                  }
                }
              }}
              disabled={logs.length === 0}
              className="text-xs text-rose-400 hover:text-rose-300 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 transition-colors font-semibold px-3 py-1.5 rounded-xl bg-[#101e31] border border-[#1c2d46] hover:border-rose-500/30 hover:bg-rose-500/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Logs
            </button>
          </div>

          {logs.length === 0 ? (
            <div className="glass-panel rounded-2xl p-8 sm:p-12 flex flex-col items-center justify-center text-slate-500 border border-white/10 text-center">
              <Activity className="w-10 h-10 mb-3 text-slate-600" />
              <p className="text-sm font-semibold text-slate-300">No activity yet</p>
              <p className="text-xs mt-1 text-slate-500 max-w-sm">Events like downloads, subtitle fetches, and task runs will appear here as tasks execute.</p>
            </div>
          ) : (
            <div className="space-y-6">
              {(() => {
                const groups = {};
                const now = new Date();
                const today = now.toDateString();
                const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);
                const yesterdayStr = yesterday.toDateString();

                logs.forEach(log => {
                  const d = new Date(log.created_at);
                  const key = d.toDateString() === today ? 'Today' :
                              d.toDateString() === yesterdayStr ? 'Yesterday' :
                              d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
                  if (!groups[key]) groups[key] = [];
                  groups[key].push(log);
                });

                const groupKeys = Object.keys(groups);

                return groupKeys.map((groupKey) => (
                  <div key={groupKey} className="space-y-2.5">
                    <div className="flex items-center gap-2 px-1">
                      <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">{groupKey}</span>
                      <span className="text-[11px] font-semibold text-slate-400 bg-[#101e31] border border-[#1c2d46] px-2 py-0.5 rounded-full">
                        {groups[groupKey].length}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {groups[groupKey].map((log) => {
                        const cfg = LEVEL_CONFIG[log.level] || LEVEL_CONFIG.info;
                        const Icon = cfg.icon;
                        const rel = (() => {
                          const diff = Date.now() - new Date(log.created_at).getTime();
                          const mins = Math.floor(diff / 60000);
                          if (mins < 1) return 'Just now';
                          if (mins < 60) return `${mins}m ago`;
                          const hours = Math.floor(mins / 60);
                          if (hours < 24) return `${hours}h ago`;
                          return TIME_FORMAT.format(new Date(log.created_at));
                        })();

                        return (
                          <div
                            key={log.id}
                            className="glass-panel rounded-2xl p-3.5 sm:p-4 border border-white/10 hover:border-slate-700/80 transition-all flex items-start gap-3.5 group"
                          >
                            <div className={`p-2 rounded-xl shrink-0 ${cfg.badgeBg} ${cfg.iconColor} border ${cfg.border} shadow-sm`}>
                              <Icon className="w-4 h-4" />
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="flex items-start justify-between gap-3">
                                <p className="text-sm font-medium text-slate-200 group-hover:text-white transition-colors leading-snug">
                                  {log.message}
                                </p>
                                <span className="text-[11px] text-slate-500 font-mono shrink-0 whitespace-nowrap mt-0.5">
                                  {rel}
                                </span>
                              </div>

                              {(log.title || log.type || log.language || log.taskName || log.duration) && (
                                <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-slate-400">
                                  {(log.type || log.taskName) && (
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded-md shrink-0">
                                      {log.type || log.taskName}
                                    </span>
                                  )}
                                  {log.title && (
                                    <span className="truncate text-slate-300 font-medium">
                                      {log.title}
                                    </span>
                                  )}
                                  {log.language && (
                                    <span className="text-[10px] font-semibold uppercase bg-[#101e31] px-1.5 py-0.5 rounded text-slate-400 border border-[#1c2d46] shrink-0">
                                      {log.language}
                                    </span>
                                  )}
                                  {log.duration && (
                                    <span className="text-[10px] font-mono bg-[#101e31] px-1.5 py-0.5 rounded text-slate-400 border border-[#1c2d46] shrink-0">
                                      {log.duration}
                                    </span>
                                  )}
                                </div>
                              )}

                              {log.details && (
                                <p className="text-xs text-slate-500 font-mono mt-1.5 bg-slate-900/60 p-2 rounded-lg border border-white/5 break-all">
                                  {log.details}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ));
              })()}
            </div>
          )}
        </div>
      )}
  </div>
  );
}
