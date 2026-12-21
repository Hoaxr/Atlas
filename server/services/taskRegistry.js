const cronParser = require('cron-parser');
const eventBus = require('./eventBus');

const tasks = new Map();

const registerTask = (id, name, description, cronExpression, executeFn) => {
  tasks.set(id, {
    id,
    name,
    description,
    cronExpression,
    executeFn,
    status: 'idle', // idle, running, error
    lastRun: null,
    lastRunDuration: null, // in milliseconds
    nextRun: getNextRun(cronExpression),
    lastMessage: '',
    startedAt: null,
    abortController: null,
    runToken: 0
  });
};

const getNextRun = (cronExpression) => {
  try {
    const parseFn = cronParser.parseExpression || (cronParser.CronExpressionParser && cronParser.CronExpressionParser.parse);
    const interval = parseFn(cronExpression);
    return interval.next().toDate();
  } catch (err) {
    console.error('Cron parsing error:', err.message);
    return null;
  }
};

const updateTaskSchedule = (id, cronExpression) => {
  const task = tasks.get(id);
  if (task) {
    task.cronExpression = cronExpression;
    task.nextRun = getNextRun(cronExpression);
  }
};

const updateTaskStatus = (id, status, message = '') => {
  const task = tasks.get(id);
  if (task) {
    const now = new Date();
    task.status = status;
    task.lastMessage = message;
    if (status === 'running') {
      task.startedAt = now;
    }
    if (status === 'idle' || status === 'error') {
      if (task.startedAt) {
        task.lastRunDuration = now - task.startedAt;
        task.startedAt = null;
      }
      task.lastRun = now;
      task.nextRun = getNextRun(task.cronExpression);
    }
  }
};

const executeTask = async (id) => {
  const task = tasks.get(id);
  if (!task || task.status === 'running') return;

  const controller = new AbortController();
  const myToken = (task.runToken || 0) + 1;
  task.runToken = myToken;
  task.abortController = controller;

  try {
    updateTaskStatus(id, 'running', 'Task started');
    const result = await task.executeFn({
      signal: controller.signal,
      isCancelled: () => controller.signal.aborted
    });

    if (task.runToken !== myToken || controller.signal.aborted) return;

    if (result === 'skipped' || (result && typeof result === 'object' && result.skipped)) {
      const skipMsg = (result && typeof result === 'object' && typeof result.message === 'string')
        ? result.message
        : 'Skipped (nothing to process)';
      updateTaskStatus(id, 'idle', skipMsg);
    } else {
      const summary = typeof result === 'string'
        ? result
        : (result && typeof result === 'object' && typeof result.message === 'string' ? result.message : null);
      updateTaskStatus(id, 'idle', summary || 'Task completed successfully');
      // database_backup already emits "Database backup completed" and media_mover emits per-item "Download complete" events
      if (id !== 'database_backup' && id !== 'media_mover') {
        const durationMs = tasks.get(id)?.lastRunDuration;
        const durationSec = durationMs ? (durationMs / 1000).toFixed(1) : null;
        eventBus.info('Scheduled task completed', {
          taskId: id,
          taskName: task.name,
          duration: durationSec ? `${durationSec}s` : undefined,
          message: summary || undefined
        });
      }
    }
  } catch (err) {
    if (task.runToken !== myToken || controller.signal.aborted) return;
    updateTaskStatus(id, 'error', `Failed: ${err.message}`);
    eventBus.error(`Task failed: ${task.name} — ${err.message}`, {
      taskId: id,
      taskName: task.name,
      error: err.message
    });
  } finally {
    if (task.runToken === myToken) {
      task.abortController = null;
    }
  }
};

const stopTask = (id) => {
  const task = tasks.get(id);
  if (!task) return { stopped: false, notFound: true, message: 'Task not found' };
  if (task.status !== 'running') {
    return { stopped: false, message: 'Task is not running' };
  }

  task.runToken = (task.runToken || 0) + 1;
  try {
    task.abortController?.abort(new Error('Task stopped by user'));
  } catch { /* ignore */ }
  task.abortController = null;

  updateTaskStatus(id, 'idle', 'Stopped by user');
  eventBus.warn('Scheduled task stopped', {
    taskId: id,
    taskName: task.name
  });

  return { stopped: true, message: 'Task stopped' };
};

const getAllTasks = () => {
  return Array.from(tasks.values()).map(({ abortController: _ac, runToken: _rt, ...rest }) => rest);
};

module.exports = {
  registerTask,
  updateTaskSchedule,
  updateTaskStatus,
  executeTask,
  stopTask,
  getAllTasks
};
