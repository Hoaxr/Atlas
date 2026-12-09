const db = require('../config/database');

// Retention windows in days
const WINDOWS = [
  { table: 'logs', column: 'created_at', days: 30 },
  { table: 'play_history', column: 'created_at', days: 90 },
  { table: 'indexer_stats', column: 'created_at', days: 90 }
];

const pruneOldRows = () => {
  for (const { table, column, days } of WINDOWS) {
    try {
      const result = db.prepare(
        `DELETE FROM ${table} WHERE ${column} < datetime('now', ?)`
      ).run(`-${days} days`);
      if (result.changes > 0) {
        console.log(`[Retention] Pruned ${result.changes} row(s) older than ${days}d from ${table}`);
      }
    } catch (err) {
      console.error(`[Retention] Failed to prune ${table}:`, err.message);
    }
  }
};

// Pruning now runs right before the daily database_backup task.
const init = () => {};

module.exports = {
  init,
  pruneOldRows
};
