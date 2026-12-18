const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const db = require('../server/config/database');

test('Movie library detection on add and refresh', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-movie-detect-'));
  const moviesRoot = path.join(tempRoot, 'movies');
  const onDiskFolder = path.join(moviesRoot, 'Detect Test - A Subtitle (2026)');
  fs.mkdirSync(onDiskFolder, { recursive: true });
  const videoPath = path.join(onDiskFolder, 'Detect Test - A Subtitle (2026).mkv');
  fs.writeFileSync(videoPath, 'fake-video-content');

  const originalPaths = db.prepare('SELECT * FROM library_paths').all();
  const originalSettings = {};
  for (const key of ['renameMovies', 'colonReplacement', 'replaceIllegalCharacters', 'standardMovieFormat']) {
    originalSettings[key] = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
  }

  db.prepare('DELETE FROM library_paths').run();
  db.prepare("INSERT INTO library_paths (path, type) VALUES (?, 'movies')").run(moviesRoot);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('renameMovies', 'true')").run();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('colonReplacement', 'delete')").run();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('replaceIllegalCharacters', 'true')").run();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('standardMovieFormat', '{Movie Title} ({Release Year})')").run();
  require('../server/utils/settings').invalidateSettingsCache();

  const tmdbService = require('../server/services/tmdbService');
  const simklService = require('../server/services/simklService');
  const origGetMovieById = tmdbService.getMovieById;
  const origGetMovieReleaseDates = tmdbService.getMovieReleaseDates;
  const origSyncMovieWatchedStatus = simklService.syncMovieWatchedStatus;

  const tmdbIdAdd = 9988011;
  const tmdbIdRefresh = 9988012;

  tmdbService.getMovieById = async (id) => ({
    id: Number(id),
    title: 'Detect Test: A Subtitle',
    release_date: '2026-01-15',
    poster_path: null,
    overview: 'Test',
    vote_average: 7,
    genres: [],
    runtime: 120
  });
  tmdbService.getMovieReleaseDates = async () => '2026-04-15';
  simklService.syncMovieWatchedStatus = async () => false;

  t.after(() => {
    tmdbService.getMovieById = origGetMovieById;
    tmdbService.getMovieReleaseDates = origGetMovieReleaseDates;
    simklService.syncMovieWatchedStatus = origSyncMovieWatchedStatus;

    db.prepare('DELETE FROM movies WHERE tmdb_id IN (?, ?)').run(tmdbIdAdd, tmdbIdRefresh);
    db.prepare('DELETE FROM library_paths').run();
    const insertPath = db.prepare('INSERT INTO library_paths (id, path, type, added_at) VALUES (?, ?, ?, ?)');
    for (const p of originalPaths) {
      insertPath.run(p.id, p.path, p.type, p.added_at);
    }
    for (const [key, value] of Object.entries(originalSettings)) {
      if (value !== undefined) {
        db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
      } else {
        db.prepare('DELETE FROM settings WHERE key = ?').run(key);
      }
    }
    require('../server/utils/settings').invalidateSettingsCache();
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  await t.test('addMovie links an existing on-disk folder even when punctuation differs from naming settings', async () => {
    const libraryService = require('../server/services/libraryService');
    db.prepare('DELETE FROM movies WHERE tmdb_id = ?').run(tmdbIdAdd);

    const added = await libraryService.addMovie(tmdbIdAdd);
    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(added.id);

    assert.strictEqual(movie.status, 'downloaded');
    assert.strictEqual(movie.folder_path, onDiskFolder);
    assert.strictEqual(movie.file_path, videoPath);
    assert.strictEqual(movie.file_size, fs.statSync(videoPath).size);
  });

  await t.test('refreshMovieData falls back to title/year search when stored folder_path is stale', async () => {
    const moviesRouter = require('../server/routes/library/movies');
    const refreshHandler = moviesRouter.stack.find(s => s.route?.path === '/:id/refresh')?.route?.stack[0]?.handle;
    assert.ok(refreshHandler, 'refresh handler must exist');

    db.prepare('DELETE FROM movies WHERE tmdb_id = ?').run(tmdbIdRefresh);
    const insert = db.prepare(`
      INSERT INTO movies (tmdb_id, title, year, status, folder_path, release_date, runtime)
      VALUES (?, 'Detect Test: A Subtitle', 2026, 'monitored', ?, '2026-01-15', 120)
    `);
    const movieId = insert.run(tmdbIdRefresh, path.join(moviesRoot, 'Detect Test A Subtitle (2026)')).lastInsertRowid;

    await new Promise((resolve, reject) => {
      const res = { status() { return this; }, json: resolve };
      Promise.resolve(refreshHandler({ params: { id: String(movieId) }, body: {}, query: {} }, res)).catch(reject);
    });

    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(movieId);
    assert.strictEqual(movie.status, 'downloaded');
    assert.strictEqual(movie.file_path, videoPath);
    assert.strictEqual(movie.folder_path, onDiskFolder);
  });
});
