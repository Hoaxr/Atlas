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
