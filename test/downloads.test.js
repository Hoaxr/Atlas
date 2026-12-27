// ── downloadPaths.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const db = require('../server/config/database');
const { resolveDownloadPath } = require('../server/utils/downloadPaths');
const { invalidateSettingsCache } = require('../server/utils/settings');

const makeTree = (base, relative) => {
  const target = path.join(base, relative);
  fs.mkdirSync(target, { recursive: true });
  return target;
};

test('Download path resolution', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-paths-'));
  const downloadsRoot = makeTree(tmp, 'nas/downloads');
  const libraryPaths = db.prepare('SELECT * FROM library_paths').all();
  const originalMapping = db.prepare("SELECT value FROM settings WHERE key = 'downloadPathMapping'").get();

  const setMapping = (value) => {
    db.prepare("DELETE FROM settings WHERE key = 'downloadPathMapping'").run();
    if (value) db.prepare("INSERT INTO settings (key, value) VALUES ('downloadPathMapping', ?)").run(JSON.stringify(value));
    invalidateSettingsCache();
  };

  const setDownloadsRoot = (value) => {
    db.prepare('DELETE FROM library_paths').run();
    if (value) db.prepare("INSERT INTO library_paths (path, type) VALUES (?, 'downloads')").run(value);
  };

  t.after(() => {
    db.prepare('DELETE FROM library_paths').run();
    const insert = db.prepare('INSERT INTO library_paths (id, path, type, added_at) VALUES (?, ?, ?, ?)');
    for (const row of libraryPaths) insert.run(row.id, row.path, row.type, row.added_at);

    db.prepare("DELETE FROM settings WHERE key = 'downloadPathMapping'").run();
    if (originalMapping) {
      db.prepare("INSERT INTO settings (key, value) VALUES ('downloadPathMapping', ?)").run(originalMapping.value);
    }
    invalidateSettingsCache();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  await t.test('derives the mapping from the Downloads library root when the client reports another mount', () => {
    setDownloadsRoot(downloadsRoot);
    setMapping(null);

    const release = path.join(downloadsRoot, 'Some.Release.2024.1080p');
    fs.mkdirSync(release);

    assert.equal(
      resolveDownloadPath('/downloads/Some.Release.2024.1080p', '/downloads'),
      release
    );
  });

  await t.test('explicit remote path mapping wins over the Downloads root', () => {
    const explicitTarget = makeTree(tmp, 'explicit/Some.Release.2024.1080p');
    setDownloadsRoot(downloadsRoot);
    setMapping([path.join(tmp, 'remote'), path.join(tmp, 'explicit')]);

    assert.equal(
      resolveDownloadPath(path.join(tmp, 'remote', 'Some.Release.2024.1080p'), path.join(tmp, 'remote')),
      explicitTarget
    );
  });

  await t.test('falls back to the release folder name when the reported root differs', () => {
    setDownloadsRoot(downloadsRoot);
    setMapping(null);

    const release = path.join(downloadsRoot, 'Fallback.Release.2023');
    fs.mkdirSync(release, { recursive: true });

    assert.equal(resolveDownloadPath('/mnt/other/complete/Fallback.Release.2023', '/mnt/other/complete'), release);
  });

  await t.test('returns the reported path untouched when nothing can be resolved', () => {
    setDownloadsRoot(downloadsRoot);
    setMapping(null);

    const reported = '/nonexistent/complete/Missing.Release';
    assert.equal(resolveDownloadPath(reported, '/nonexistent/complete'), reported);
  });
});
})();

// ── downloadMapping.test.js ──
(() => {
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
})();

// ── downloadTraffic.test.js ──
(() => {
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const { getSetting, invalidateSettingsCache } = require('../server/utils/settings');
const { accumulateClientTraffic } = require('../server/services/downloadClientService');

describe('Persistent Download Traffic Accumulator', () => {
  const testClientId = 'test-traffic-client-99999';
  const prevSetting = db.prepare("SELECT value FROM settings WHERE key = 'download_traffic_totals'").get()?.value ?? null;

  after(() => {
    if (prevSetting === null) {
      db.prepare("DELETE FROM settings WHERE key = 'download_traffic_totals'").run();
    } else {
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('download_traffic_totals', ?)").run(prevSetting);
    }
    invalidateSettingsCache();
  });

  it('accumulates deltas and preserves total traffic across client counter resets', () => {
    // 1. Initial sample: 1000 DL, 200 UP
    let state = accumulateClientTraffic(testClientId, { dl_info_data: 1000, up_info_data: 200 });
    assert.strictEqual(state.totalDl, 1000);
    assert.strictEqual(state.totalUp, 200);

    // 2. Normal growth in same session: +500 DL, +100 UP
    state = accumulateClientTraffic(testClientId, { dl_info_data: 1500, up_info_data: 300 });
    assert.strictEqual(state.totalDl, 1500);
    assert.strictEqual(state.totalUp, 300);

    // 3. Download client restarts (session counters drop to 400 DL, 50 UP)
    state = accumulateClientTraffic(testClientId, { dl_info_data: 400, up_info_data: 50 });
    assert.strictEqual(state.totalDl, 1900);
    assert.strictEqual(state.totalUp, 350);

    // 4. Verify persisted in SQLite settings table
    invalidateSettingsCache();
    const persisted = JSON.parse(getSetting('download_traffic_totals') || '{}');
    assert.strictEqual(persisted[testClientId].totalDl, 1900);
    assert.strictEqual(persisted[testClientId].totalUp, 350);
  });
});
})();
