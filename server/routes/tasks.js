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

    tasks = tasks.map((t) => {
      if (t.id === 'simkl_watched_sync' && (!simklConnected || !simklSyncEnabled)) {
        return {
          ...t,
          disabled: true,
          disabledReason: !simklConnected
            ? 'Connect Simkl in Settings'
            : 'Enable Sync Watched History in Settings',
          settingsLink: '/settings?tab=connections',
        };
      }
      return t;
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

module.exports = router;
