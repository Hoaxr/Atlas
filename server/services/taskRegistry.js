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
    startedAt: null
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

  try {
    updateTaskStatus(id, 'running', 'Task started');
    const result = await task.executeFn();
    
    if (result === 'skipped') {
      updateTaskStatus(id, 'idle', 'Task skipped (no active downloads)');
    } else {
      updateTaskStatus(id, 'idle', 'Task completed successfully');
      // database_backup already emits "Database backup completed" which is handled by notifyOnBackup
      if (id !== 'database_backup') {
        const durationMs = tasks[id]?.lastRunDuration;
        const durationSec = durationMs ? (durationMs / 1000).toFixed(1) : null;
        const summary = typeof result === 'string'
          ? result
          : (result && typeof result === 'object' && typeof result.message === 'string' ? result.message : undefined);
        eventBus.info('Scheduled task completed', {
          taskId: id,
          taskName: task.name,
          duration: durationSec ? `${durationSec}s` : undefined,
          message: summary
        });
      }
    }
  } catch (err) {
    updateTaskStatus(id, 'error', `Failed: ${err.message}`);
    eventBus.error(`Task failed: ${task.name} — ${err.message}`, {
      taskId: id,
      taskName: task.name,
      error: err.message
    });
    // Reset to idle after a while so it can run again
    setTimeout(() => updateTaskStatus(id, 'idle', 'Reset after error'), 10000);
  }
};

const getAllTasks = () => {
  return Object.values(tasks);
};

module.exports = {
  registerTask,
  updateTaskStatus,
  executeTask,
  getAllTasks
};
