const express = require('express');
const router = express.Router();
const { safeLogValue } = require('../utils/safeLog');
const taskRegistry = require('../services/taskRegistry');

const db = require('../config/database');

router.get('/', (req, res) => {
  try {
    let tasks = taskRegistry.getAllTasks();
    
    // Hide auto-delete watched if not enabled
    const enabledRow = db.prepare("SELECT value FROM settings WHERE key = ?").get('autoDeleteWatchedEnabled');
    if (!enabledRow || enabledRow.value !== 'true') {
      tasks = tasks.filter(t => t.id !== 'auto_delete_watched');
    }

    const getSettingVal = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
    const simklConnected = Boolean(getSettingVal('simklClientId') && getSettingVal('simklAccessToken'));
    const simklSyncEnabled = getSettingVal('simklWatchedSync') === 'true';
    const hasTmdb = Boolean(getSettingVal('tmdbApiKey'));
    const hasProwlarr = Boolean(getSettingVal('prowlarrUrl') && getSettingVal('prowlarrApiKey'));
    const enabledIndexers = db.prepare('SELECT COUNT(*) as c FROM indexers').get()?.c || 0;
    const hasIndexer = hasProwlarr || enabledIndexers > 0;
    const hasDownloadClient = (db.prepare('SELECT COUNT(*) as c FROM download_clients').get()?.c || 0) > 0;
    const hasSubtitleProvider = Boolean(getSettingVal('osApiKey') || getSettingVal('subdlApiKey') || getSettingVal('subsourceApiKey'));
    const translationProvider = getSettingVal('translationProvider') || 'googleTranslate';
    const hasTranslationProvider =
      translationProvider === 'googleTranslate' ||
      Boolean(getSettingVal('claudeApiKey') || getSettingVal('deepseekApiKey') || getSettingVal('geminiApiKey'));
    const hasMusicPath = (db.prepare("SELECT COUNT(*) as c FROM library_paths WHERE type = 'music'").get()?.c || 0) > 0;
    const hasBookPath = (db.prepare("SELECT COUNT(*) as c FROM library_paths WHERE type = 'books'").get()?.c || 0) > 0;

    const disableRules = {
      simkl_watched_sync: (!simklConnected || !simklSyncEnabled) && {
        disabledReason: !simklConnected ? 'Connect Simkl in Settings' : 'Enable Sync Watched History in Settings',
        settingsLink: '/settings?tab=connections',
      },
      refresh_metadata: !hasTmdb && {
        disabledReason: 'Configure TMDB API Key in Settings',
        settingsLink: '/settings?tab=connections',
      },
      search_cycle: !hasIndexer && {
        disabledReason: 'Configure Prowlarr or an Indexer in Settings',
        settingsLink: '/settings?tab=connections',
      },
      music_search_cycle: !hasIndexer && {
        disabledReason: 'Configure Prowlarr or an Indexer in Settings',
        settingsLink: '/settings?tab=connections',
      },
      book_search_cycle: !hasIndexer && {
        disabledReason: 'Configure Prowlarr or an Indexer in Settings',
        settingsLink: '/settings?tab=connections',
      },
      media_mover: !hasDownloadClient && {
        disabledReason: 'Configure a Download Client in Settings',
        settingsLink: '/settings?tab=connections',
      },
      subtitle_downloader: !hasSubtitleProvider && {
        disabledReason: 'Configure a Subtitle Provider in Settings',
        settingsLink: '/settings?tab=connections',
      },
      ai_translator: !hasTranslationProvider && {
        disabledReason: 'Configure an AI Translator Key in Settings',
        settingsLink: '/settings?tab=connections',
      },
      music_library_scan: !hasMusicPath && {
        disabledReason: 'Add a Music Library Path in Settings',
        settingsLink: '/settings?tab=library',
      },
      book_library_scan: !hasBookPath && {
        disabledReason: 'Add a Book Library Path in Settings',
        settingsLink: '/settings?tab=library',
      },
    };

    tasks = tasks.map((t) => {
      const rule = disableRules[t.id];
      return rule ? { ...t, disabled: true, ...rule } : t;
    });
    
    res.json({ status: 'success', data: tasks });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

router.post('/:id/run', async (req, res) => {
  try {
    const taskId = req.params.id;
    const exists = taskRegistry.getAllTasks().some((t) => t.id === taskId);
    if (!exists) {
      return res.status(404).json({ status: 'error', message: `Task "${taskId}" not found` });
    }
    // We run it asynchronously and immediately respond
    Promise.resolve(taskRegistry.executeTask(taskId)).catch(err => {
      console.error('%s', safeLogValue(`[Tasks] Unhandled error during manual task run (${taskId}): ${err.message}`).replace(/\n|\r/g, ''));
    });
    res.json({ status: 'success', message: 'Task triggered' });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

router.post('/:id/stop', (req, res) => {
  try {
    const taskId = req.params.id;
    const result = taskRegistry.stopTask(taskId);
    if (result.notFound) {
      return res.status(404).json({ status: 'error', message: `Task "${taskId}" not found` });
    }
    if (!result.stopped) {
      return res.status(400).json({ status: 'error', message: result.message || 'Task is not running' });
    }
    res.json({ status: 'success', message: 'Task stopped' });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

module.exports = router;
