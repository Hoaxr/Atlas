const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const db = require('../server/config/database');
const { getActiveMapping, detectMapping } = require('../server/services/downloadMappingService');
const { invalidateSettingsCache } = require('../server/utils/settings');

test('Download mapping status & detection', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-mapping-'));
  const downloadsRoot = path.join(tmp, 'downloads');
  fs.mkdirSync(downloadsRoot, { recursive: true });

  const originalPaths = db.prepare('SELECT * FROM library_paths').all();
  const originalMapping = db.prepare("SELECT value FROM settings WHERE key = 'downloadPathMapping'").get();

  const setMapping = (value) => {
    db.prepare("DELETE FROM settings WHERE key = 'downloadPathMapping'").run();
    if (value) db.prepare("INSERT INTO settings (key, value) VALUES ('downloadPathMapping', ?)").run(JSON.stringify(value));
    invalidateSettingsCache();
  };

  db.prepare('DELETE FROM library_paths').run();
  db.prepare("INSERT INTO library_paths (path, type) VALUES (?, 'downloads')").run(downloadsRoot);

  t.after(() => {
    db.prepare('DELETE FROM library_paths').run();
    const insert = db.prepare('INSERT INTO library_paths (id, path, type, added_at) VALUES (?, ?, ?, ?)');
    for (const row of originalPaths) insert.run(row.id, row.path, row.type, row.added_at);

    db.prepare("DELETE FROM settings WHERE key = 'downloadPathMapping'").run();
    if (originalMapping) {
      db.prepare("INSERT INTO settings (key, value) VALUES ('downloadPathMapping', ?)").run(originalMapping.value);
    }
    invalidateSettingsCache();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  await t.test('reports the Downloads folder as the active source when no custom mapping exists', () => {
    setMapping(null);
    const active = getActiveMapping();
    assert.equal(active.source, 'downloads');
    assert.equal(active.mapping, null);
    assert.equal(active.downloadsRoot, downloadsRoot);
  });

  await t.test('reports a custom mapping as the active source', () => {
    setMapping(['/downloads', downloadsRoot]);
    const active = getActiveMapping();
    assert.equal(active.source, 'custom');
    assert.deepEqual(active.mapping, ['/downloads', downloadsRoot]);
  });

  await t.test('detects a remote → local pair when the release exists under the Downloads root', async () => {
    setMapping(null);
    fs.mkdirSync(path.join(downloadsRoot, 'Some.Release.2024'));

    const result = await detectMapping({
      fetchTorrents: async () => [{
        name: 'Some.Release.2024',
        save_path: '/downloads',
        content_path: '/downloads/Some.Release.2024',
        progress: 100,
        clientName: 'qBittorrent',
      }],
    });

    assert.deepEqual(result.detected.mapping, ['/downloads', downloadsRoot]);
    assert.equal(result.remotePath, '/downloads');
    assert.equal(result.clientName, 'qBittorrent');
  });

  await t.test('never invents a pair when the release is not readable locally', async () => {
    setMapping(null);

    const result = await detectMapping({
      fetchTorrents: async () => [{
        name: 'Missing.Release',
        save_path: '/downloads',
        content_path: '/downloads/Missing.Release',
        progress: 100,
      }],
    });

    assert.equal(result.detected, null);
    assert.equal(result.remotePath, '/downloads');
  });

  await t.test('survives an unreachable download client', async () => {
    setMapping(null);

    const result = await detectMapping({
      fetchTorrents: async () => { throw new Error('ECONNREFUSED'); },
    });

    assert.equal(result.detected, null);
    assert.equal(result.source, 'downloads');
    assert.equal(result.downloadsRoot, downloadsRoot);
  });
});
