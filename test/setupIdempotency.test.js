const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const settingsRouter = require('../server/routes/settings');
const libraryService = require('../server/services/libraryService');

test('setup saves reuse existing download client and library path records', () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const host = `http://setup-idempotency-${suffix}.example`;
  const path = `/setup-idempotency-${suffix}`;
  let pathId;

  try {
    const insertClient = db.prepare(`
      INSERT INTO download_clients (name, host, port, username, password, type)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertClient.run('Old name', host, 23451, 'setup-test', 'old-password', 'qbittorrent');
    const latestId = insertClient.run('Old name', host, 23451, 'setup-test', 'old-password', 'qbittorrent').lastInsertRowid;

    const savedClient = settingsRouter.saveDownloadClient({
      name: 'qBittorrent',
      host: `${host}////`,
      port: 23451,
      username: 'setup-test',
      password: 'new-password',
      type: 'qbittorrent',
    });

    assert.equal(savedClient.id, latestId);
    assert.equal(savedClient.alreadyConfigured, true);
    const clientRows = db.prepare('SELECT * FROM download_clients WHERE host IN (?, ?)').all(host, `${host}////`);
    assert.equal(clientRows.length, 1);
    assert.equal(clientRows[0].name, 'qBittorrent');
    assert.equal(clientRows[0].password, 'new-password');

    const firstPath = libraryService.addPath(path, 'music');
    pathId = firstPath.id;
    const repeatedPath = libraryService.addPath(path, 'books');
    assert.equal(repeatedPath.id, firstPath.id);
    assert.equal(repeatedPath.type, 'music');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM library_paths WHERE path = ?').get(path).count, 1);
  } finally {
    db.prepare('DELETE FROM download_clients WHERE host IN (?, ?)').run(host, `${host}/`);
    if (pathId) db.prepare('DELETE FROM library_paths WHERE id = ?').run(pathId);
  }
});
