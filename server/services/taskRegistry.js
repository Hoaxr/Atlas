const cronParser = require('cron-parser');
const eventBus = require('./eventBus');

const tasks = {};

const registerTask = (id, name, description, cronExpression, executeFn) => {
  tasks[id] = {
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
  };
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
  if (tasks[id]) {
    tasks[id].cronExpression = cronExpression;
    tasks[id].nextRun = getNextRun(cronExpression);
  }
};

const updateTaskStatus = (id, status, message = '') => {
  if (tasks[id]) {
    const now = new Date();
    tasks[id].status = status;
    tasks[id].lastMessage = message;
    if (status === 'running') {
      tasks[id].startedAt = now;
    }
    if (status === 'idle' || status === 'error') {
      if (tasks[id].startedAt) {
        tasks[id].lastRunDuration = now - tasks[id].startedAt;
        tasks[id].startedAt = null;
      }
      tasks[id].lastRun = now;
      tasks[id].nextRun = getNextRun(tasks[id].cronExpression);
  
    }
  }
};

const executeTask = async (id) => {
  const task = tasks[id];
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
      // database_backup already emits "Database backup completed" which is handled by notifyOnBackup
      if (id !== 'database_backup') {
        const durationMs = tasks[id]?.lastRunDuration;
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
  const task = tasks[id];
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
  return Object.values(tasks).map(({ abortController: _ac, runToken: _rt, ...rest }) => rest);
};

module.exports = {
  registerTask,
  updateTaskSchedule,
  updateTaskStatus,
  executeTask,
  stopTask,
  getAllTasks
};
