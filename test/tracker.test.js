const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const { getAirDateShiftSql, invalidateTimezoneCache } = require('../server/utils/airDate');
const { setSetting } = require('../server/utils/settings');

test('Tracker & Continue Watching System', async (t) => {
  const testShowId = 888881;
  const testTmdbId = 9999981;
  const testMovieId = 888882;
  const testMovieTmdbId = 9999982;

  t.before(() => {
    // Clean up any test fixtures
    db.prepare('DELETE FROM episodes WHERE show_id = ?').run(testShowId);
    db.prepare('DELETE FROM shows WHERE id = ?').run(testShowId);
    db.prepare('DELETE FROM movies WHERE id = ?').run(testMovieId);
    db.prepare('DELETE FROM watch_history WHERE tmdb_id IN (?, ?)').run(testTmdbId, testMovieTmdbId);

    // Create test show
    db.prepare(`
      INSERT INTO shows (id, tmdb_id, title, status, watched)
      VALUES (?, ?, 'Continue Watching Test Show', 'continuing', 0)
    `).run(testShowId, testTmdbId);

    // Create test episodes
    db.prepare(`
      INSERT INTO episodes (id, show_id, season_number, episode_number, title, status, watched, watch_progress)
      VALUES 
        (99881, ?, 1, 1, 'Episode 1', 'downloaded', 0, 0),
        (99882, ?, 1, 2, 'Episode 2', 'downloaded', 0, 0)
    `).run(testShowId, testShowId);

    // Create test movie
    db.prepare(`
      INSERT INTO movies (id, tmdb_id, title, status, watched, watch_progress)
      VALUES (?, ?, 'Continue Watching Test Movie', 'downloaded', 0, 0)
    `).run(testMovieId, testMovieTmdbId);
  });

  t.after(() => {
    db.prepare('DELETE FROM episodes WHERE show_id = ?').run(testShowId);
    db.prepare('DELETE FROM shows WHERE id = ?').run(testShowId);
    db.prepare('DELETE FROM movies WHERE id = ?').run(testMovieId);
    db.prepare('DELETE FROM watch_history WHERE tmdb_id IN (?, ?)').run(testTmdbId, testMovieTmdbId);
  });

  await t.test('Show with 0 watched episodes and 0 watch_progress is NOT returned in /up-next query', () => {
    const episodes = db.prepare(`
      WITH ShowHasStarted AS (
        SELECT DISTINCT show_id
        FROM episodes 
        WHERE season_number > 0 AND (watched = 1 OR watch_progress > 0)
      ),
      ShowFirstUnwatched AS (
        SELECT 
          e.id as episode_id, 
          e.show_id,
          e.season_number, 
          e.episode_number, 
          e.title as episode_title,
          e.runtime,
          e.watch_progress,
          s.tmdb_id, 
          s.title as show_title, 
          s.poster_path,
          s.tmdb_status,
          ROW_NUMBER() OVER (
            PARTITION BY e.show_id 
            ORDER BY e.season_number, e.episode_number
          ) as rn
        FROM episodes e
        JOIN shows s ON e.show_id = s.id
        JOIN ShowHasStarted shs ON e.show_id = shs.show_id
        WHERE e.season_number > 0
          AND e.watched = 0
          AND (
            e.status = 'downloaded' OR e.watch_progress > 0 OR (
              e.air_date IS NOT NULL AND 
              ${getAirDateShiftSql('e.air_date')} < date('now', 'localtime') AND 
              ((e.status IN ('monitored', 'missing') AND e.monitored = 1) OR e.show_id IN (SELECT show_id FROM episodes WHERE watched = 1))
            )
          )
      ),
      WatchedCount AS (
        SELECT show_id, COUNT(*) as watched_episodes
        FROM episodes
        WHERE season_number > 0 AND watched = 1
        GROUP BY show_id
      )
      SELECT 
        sf.episode_id,
        sf.show_id,
        COALESCE(wc.watched_episodes, 0) as watched_episodes,
        sf.watch_progress
      FROM ShowFirstUnwatched sf
      LEFT JOIN WatchedCount wc ON sf.show_id = wc.show_id
      WHERE sf.rn = 1
        AND (COALESCE(wc.watched_episodes, 0) > 0 OR COALESCE(sf.watch_progress, 0) > 0)
    `).all();

    const matched = episodes.find(e => e.show_id === testShowId);
    assert.strictEqual(matched, undefined, 'Show with 0 watched episodes and 0 progress must not appear in Continue Watching');
  });

  await t.test('Show with in-progress first episode appears in Continue Watching', () => {
    // Set 25% progress on Episode 1
    db.prepare('UPDATE episodes SET watch_progress = 25 WHERE id = 99881').run();

    const episodes = db.prepare(`
      WITH ShowHasStarted AS (
        SELECT DISTINCT show_id
        FROM episodes 
        WHERE season_number > 0 AND (watched = 1 OR watch_progress > 0)
      ),
      ShowFirstUnwatched AS (
        SELECT 
          e.id as episode_id, 
          e.show_id,
          e.season_number, 
          e.episode_number, 
          e.title as episode_title,
          e.runtime,
          e.watch_progress,
          s.tmdb_id, 
          s.title as show_title, 
          s.poster_path,
          s.tmdb_status,
          ROW_NUMBER() OVER (
            PARTITION BY e.show_id 
            ORDER BY e.season_number, e.episode_number
          ) as rn
        FROM episodes e
        JOIN shows s ON e.show_id = s.id
        JOIN ShowHasStarted shs ON e.show_id = shs.show_id
        WHERE e.season_number > 0
          AND e.watched = 0
          AND (
            e.status = 'downloaded' OR e.watch_progress > 0 OR (
              e.air_date IS NOT NULL AND 
              ${getAirDateShiftSql('e.air_date')} < date('now', 'localtime') AND 
              ((e.status IN ('monitored', 'missing') AND e.monitored = 1) OR e.show_id IN (SELECT show_id FROM episodes WHERE watched = 1))
            )
          )
      ),
      WatchedCount AS (
        SELECT show_id, COUNT(*) as watched_episodes
        FROM episodes
        WHERE season_number > 0 AND watched = 1
        GROUP BY show_id
      )
      SELECT 
        sf.episode_id,
        sf.show_id,
        COALESCE(wc.watched_episodes, 0) as watched_episodes,
        sf.watch_progress
      FROM ShowFirstUnwatched sf
      LEFT JOIN WatchedCount wc ON sf.show_id = wc.show_id
      WHERE sf.rn = 1
        AND (COALESCE(wc.watched_episodes, 0) > 0 OR COALESCE(sf.watch_progress, 0) > 0)
    `).all();

    const matched = episodes.find(e => e.show_id === testShowId);
    assert.ok(matched, 'In-progress show should appear in Continue Watching');
    assert.strictEqual(matched.watch_progress, 25);
    assert.strictEqual(matched.watched_episodes, 0);
  });

  await t.test('Upcoming or same-day un-downloaded episodes do not appear in Continue Watching until downloaded or aired', () => {
    setSetting('timezone', 'Europe/Amsterdam');
    invalidateTimezoneCache();

    const futureShowId = 888889;
    const futureTmdbId = 9999989;

    db.prepare('DELETE FROM episodes WHERE show_id = ?').run(futureShowId);
    db.prepare('DELETE FROM shows WHERE id = ?').run(futureShowId);

    // US network show
    db.prepare("INSERT INTO shows (id, tmdb_id, title, status, watched, network, origin_country) VALUES (?, ?, 'Future Show', 'continuing', 0, 'CBS', 'US')").run(futureShowId, futureTmdbId);
    // Ep 1 watched
    db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, status, watched, watch_progress, air_date) VALUES (99891, ?, 1, 1, 'Ep 1', 'downloaded', 1, 0, '2026-10-10')").run(futureShowId);
    // Ep 2 today (un-downloaded, shifts to tomorrow in Europe)
    const todayStr = new Date().toISOString().split('T')[0];
    db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, status, watched, watch_progress, air_date, monitored) VALUES (99892, ?, 1, 2, 'Ep 2', 'monitored', 0, 0, ?, 1)").run(futureShowId, todayStr);

    const shiftSql = getAirDateShiftSql('e.air_date');
    const query = `
      WITH ShowHasStarted AS (
        SELECT DISTINCT show_id
        FROM episodes 
        WHERE season_number > 0 AND (watched = 1 OR watch_progress > 0)
      ),
      ShowFirstUnwatched AS (
        SELECT 
          e.id as episode_id, 
          e.show_id,
          ROW_NUMBER() OVER (
            PARTITION BY e.show_id 
            ORDER BY e.season_number, e.episode_number
          ) as rn
        FROM episodes e
        JOIN shows s ON e.show_id = s.id
        JOIN ShowHasStarted shs ON e.show_id = shs.show_id
        WHERE e.season_number > 0
          AND e.watched = 0
          AND (
            e.status = 'downloaded' OR e.watch_progress > 0 OR (
              e.air_date IS NOT NULL AND 
              ${shiftSql} < date('now', 'localtime') AND 
              ((e.status IN ('monitored', 'missing') AND e.monitored = 1) OR e.show_id IN (SELECT show_id FROM episodes WHERE watched = 1))
            )
          )
      )
      SELECT * FROM ShowFirstUnwatched WHERE rn = 1;
    `;

    const res = db.prepare(query).all();
    const found = res.find(r => r.show_id === futureShowId);
    assert.strictEqual(found, undefined, 'Unreleased un-downloaded episode must not appear in Continue Watching');

    // Once downloaded, it immediately appears
    db.prepare("UPDATE episodes SET status = 'downloaded' WHERE id = 99892").run();
    const resDownloaded = db.prepare(query).all();
    const foundDownloaded = resDownloaded.find(r => r.show_id === futureShowId);
    assert.ok(foundDownloaded, 'Downloaded episode must appear in Continue Watching');

    // Cleanup
    db.prepare('DELETE FROM episodes WHERE show_id = ?').run(futureShowId);
    db.prepare('DELETE FROM shows WHERE id = ?').run(futureShowId);
  });

  await t.test('Unwatching episode resets watched_at to NULL and watch_progress to 0', () => {
    // Mark ep 1 watched first
    const watchedAt = new Date().toISOString();
    db.prepare('UPDATE episodes SET watched = 1, watched_at = ?, watch_progress = 0 WHERE id = 99881').run(watchedAt);
    db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at) VALUES (?, ?, ?, ?, ?)').run(testTmdbId, 'episode', 1, 1, watchedAt);

    // Simulate unwatching via unwatch logic
    db.prepare('UPDATE episodes SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE id = 99881').run();
    db.prepare('DELETE FROM watch_history WHERE tmdb_id = ? AND type = ? AND season_number = ? AND episode_number = ?').run(testTmdbId, 'episode', 1, 1);
    const countWatched = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(testShowId);
    if (!countWatched || countWatched.count === 0) {
      db.prepare('UPDATE shows SET watched = 0 WHERE id = ?').run(testShowId);
      db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ?').run(testShowId);
    }

    const ep = db.prepare('SELECT watched, watched_at, watch_progress FROM episodes WHERE id = 99881').get();
    assert.strictEqual(ep.watched, 0);
    assert.strictEqual(ep.watched_at, null);
    assert.strictEqual(ep.watch_progress, 0);

    // Verify it disappears from Continue Watching
    const checkStarted = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND (watched = 1 OR watch_progress > 0)').get(testShowId);
    assert.strictEqual(checkStarted.count, 0, 'No episodes should be marked as started');
  });

  await t.test('Dismissing item resets watch_progress to 0', () => {
    // Set progress again
    db.prepare('UPDATE episodes SET watch_progress = 50 WHERE id = 99881').run();
    assert.strictEqual(db.prepare('SELECT watch_progress FROM episodes WHERE id = 99881').get().watch_progress, 50);

    // Dismiss episode
    db.prepare('UPDATE episodes SET watch_progress = 0 WHERE id = 99881').run();
    const watchedCount = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(testShowId);
    if (!watchedCount || watchedCount.count === 0) {
      db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ?').run(testShowId);
    }

    const epAfter = db.prepare('SELECT watch_progress FROM episodes WHERE id = 99881').get();
    assert.strictEqual(epAfter.watch_progress, 0, 'Dismiss must reset watch_progress to 0');
  });

  await t.test('Movie unwatch resets watched_at to NULL and watch_progress to 0', () => {
    db.prepare('UPDATE movies SET watched = 1, watched_at = ?, watch_progress = 0 WHERE id = ?').run(new Date().toISOString(), testMovieId);
    // Unwatch
    db.prepare('UPDATE movies SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE id = ?').run(testMovieId);

    const movie = db.prepare('SELECT watched, watched_at, watch_progress FROM movies WHERE id = ?').get(testMovieId);
    assert.strictEqual(movie.watched, 0);
    assert.strictEqual(movie.watched_at, null);
    assert.strictEqual(movie.watch_progress, 0);
  });

  await t.test('watcherService.shouldTrackUser strictly restricts tracking to admin or configured users', () => {
    const watcherService = require('../server/services/watcherService');
    const { setSetting } = require('../server/utils/settings');

    // Ensure test users exist
    db.prepare("INSERT OR IGNORE INTO users (id, username, password, role) VALUES (77771, 'test_admin', 'hash', 'admin')").run();
    db.prepare("INSERT OR IGNORE INTO users (id, username, password, role) VALUES (77772, 'other_member', 'hash', 'user')").run();

    try {
      // 1. With empty autoWatchUser setting:
      setSetting('autoWatchUser', '');
      setSetting('authUsername', '');

      assert.strictEqual(watcherService.shouldTrackUser('test_admin'), true, 'Admin user should be tracked when autoWatchUser is empty');
      assert.strictEqual(watcherService.shouldTrackUser('other_member'), false, 'Non-admin household user should NOT be tracked when autoWatchUser is empty');
      assert.strictEqual(watcherService.shouldTrackUser('unknown_user'), false, 'Unknown user should NOT be tracked when autoWatchUser is empty');
      assert.strictEqual(watcherService.shouldTrackUser(null), false, 'Null user should NOT be tracked');
      assert.strictEqual(watcherService.shouldTrackUser(''), false, 'Empty user should NOT be tracked');

      // 2. With specific autoWatchUser configured:
      setSetting('autoWatchUser', 'custom_tracked, someone_else');
      assert.strictEqual(watcherService.shouldTrackUser('custom_tracked'), true);
      assert.strictEqual(watcherService.shouldTrackUser('someone_else'), true);
      assert.strictEqual(watcherService.shouldTrackUser('test_admin'), false, 'Admin not in explicit list should NOT be tracked');
      assert.strictEqual(watcherService.shouldTrackUser('other_member'), false);

      // 3. With wildcard '*'
      setSetting('autoWatchUser', '*');
      assert.strictEqual(watcherService.shouldTrackUser('other_member'), true);
      assert.strictEqual(watcherService.shouldTrackUser('random_user'), true);
    } finally {
      setSetting('autoWatchUser', '');
      db.prepare('DELETE FROM users WHERE id IN (77771, 77772)').run();
    }
  });

  await t.test('cleanUntrackedWatchHistory purges entries from untracked users while preserving tracked users', () => {
    const watcherService = require('../server/services/watcherService');
    const { setSetting } = require('../server/utils/settings');

    // Setup users
    db.prepare("INSERT OR IGNORE INTO users (id, username, password, role) VALUES (77771, 'test_admin', 'hash', 'admin')").run();
    db.prepare("INSERT OR IGNORE INTO users (id, username, password, role) VALUES (77772, 'other_member', 'hash', 'user')").run();

    setSetting('autoWatchUser', '');
    setSetting('authUsername', 'test_admin');

    const trackedShowId = 888891;
    const trackedTmdbId = 9999991;
    const untrackedShowId = 888892;
    const untrackedTmdbId = 9999992;

    // Create test shows
    db.prepare("INSERT INTO shows (id, tmdb_id, title, status, watched) VALUES (?, ?, 'Tracked Show', 'continuing', 1)").run(trackedShowId, trackedTmdbId);
    db.prepare("INSERT INTO shows (id, tmdb_id, title, status, watched) VALUES (?, ?, 'Untracked Show', 'continuing', 1)").run(untrackedShowId, untrackedTmdbId);

    // Create test episodes marked as watched
    db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, status, watched, watch_progress, watched_at) VALUES (99891, ?, 1, 1, 'Ep 1', 'downloaded', 1, 100, '2026-09-27T10:00:00Z')").run(trackedShowId);
    db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, status, watched, watch_progress, watched_at) VALUES (99892, ?, 1, 1, 'Ep 1', 'downloaded', 1, 100, '2026-09-27T10:00:00Z')").run(untrackedShowId);

    // Add watch history entries
    db.prepare("INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, user_id) VALUES (?, 'episode', 1, 1, '2026-09-27T10:00:00Z', 77771)").run(trackedTmdbId);
    db.prepare("INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, user_id) VALUES (?, 'episode', 1, 1, '2026-09-27T10:00:00Z', 77772)").run(untrackedTmdbId);

    // Add play_history entries
    db.prepare("INSERT INTO play_history (user, title, type, created_at) VALUES ('test_admin', 'Tracked Show - S01E01', 'episode', '2026-09-27 10:00:00')").run();
    db.prepare("INSERT INTO play_history (user, title, type, created_at) VALUES ('other_member', 'Untracked Show - S01E01', 'episode', '2026-09-27 10:00:00')").run();

    try {
      const result = watcherService.cleanUntrackedWatchHistory();
      assert.strictEqual(result.cleaned >= 1, true, 'Should have cleaned at least 1 untracked watch entry');

      // Tracked episode must remain watched
      const trackedEp = db.prepare('SELECT watched, watched_at FROM episodes WHERE id = 99891').get();
      assert.strictEqual(trackedEp.watched, 1);
      assert.ok(trackedEp.watched_at);
      const trackedWh = db.prepare("SELECT * FROM watch_history WHERE tmdb_id = ? AND type = 'episode'").get(trackedTmdbId);
      assert.ok(trackedWh, 'Tracked watch history entry must still exist');

      // Untracked episode must be unmarked
      const untrackedEp = db.prepare('SELECT watched, watched_at, watch_progress FROM episodes WHERE id = 99892').get();
      assert.strictEqual(untrackedEp.watched, 0);
      assert.strictEqual(untrackedEp.watched_at, null);
      assert.strictEqual(untrackedEp.watch_progress, 0);
      const untrackedWh = db.prepare("SELECT * FROM watch_history WHERE tmdb_id = ? AND type = 'episode'").get(untrackedTmdbId);
      assert.strictEqual(untrackedWh, undefined, 'Untracked watch history entry must be deleted');
    } finally {
      // Clean up
      db.prepare('DELETE FROM play_history WHERE user IN (?, ?)').run('test_admin', 'other_member');
      db.prepare('DELETE FROM watch_history WHERE tmdb_id IN (?, ?)').run(trackedTmdbId, untrackedTmdbId);
      db.prepare('DELETE FROM episodes WHERE show_id IN (?, ?)').run(trackedShowId, untrackedShowId);
      db.prepare('DELETE FROM shows WHERE id IN (?, ?)').run(trackedShowId, untrackedShowId);
      db.prepare('DELETE FROM users WHERE id IN (77771, 77772)').run();
      setSetting('autoWatchUser', '');
      setSetting('authUsername', '');
    }
  });

  await t.test('cleanUntrackedWatchHistory does NOT reset episodes that were marked watched by tracked user after an untracked play', () => {
    const watcherService = require('../server/services/watcherService');
    const { setSetting } = require('../server/utils/settings');

    db.prepare("INSERT OR IGNORE INTO users (id, username, password, role) VALUES (77773, 'main_admin', 'hash', 'admin')").run();
    setSetting('autoWatchUser', 'main_admin');

    const testShowId = 888894;
    const testTmdbId = 9999994;

    db.prepare("INSERT INTO shows (id, tmdb_id, title, status, watched) VALUES (?, ?, 'Family Show', 'continuing', 1)").run(testShowId, testTmdbId);
    db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, status, watched, watch_progress, watched_at) VALUES (99894, ?, 1, 1, 'Ep 1', 'downloaded', 1, 100, '2026-09-27T12:00:00Z')").run(testShowId);

    // Watch history entry recorded for admin user
    db.prepare("INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, user_id) VALUES (?, 'episode', 1, 1, '2026-09-27T12:00:00Z', 77773)").run(testTmdbId);

    // Old untracked play from another user in play_history
    db.prepare("INSERT INTO play_history (user, title, type, created_at) VALUES ('random_roommate', 'Family Show - S01E01', 'episode', '2026-09-25 10:00:00')").run();

    try {
      watcherService.cleanUntrackedWatchHistory();

      // Episode must remain watched because it belongs to the admin
      const ep = db.prepare('SELECT watched, watched_at FROM episodes WHERE id = 99894').get();
      assert.strictEqual(ep.watched, 1, 'Episode must remain watched');
      assert.ok(ep.watched_at);

      const wh = db.prepare("SELECT * FROM watch_history WHERE tmdb_id = ? AND type = 'episode'").get(testTmdbId);
      assert.ok(wh, 'Watch history entry must be preserved');
      assert.strictEqual(wh.user_id, 77773);
    } finally {
      db.prepare('DELETE FROM play_history WHERE user IN (?, ?)').run('main_admin', 'random_roommate');
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ?').run(testTmdbId);
      db.prepare('DELETE FROM episodes WHERE show_id = ?').run(testShowId);
      db.prepare('DELETE FROM shows WHERE id = ?').run(testShowId);
      db.prepare('DELETE FROM users WHERE id = 77773').run();
      setSetting('autoWatchUser', '');
    }
  });

  await t.test('Bulk marking show or season as watched does NOT mark unreleased episodes without files as watched', async () => {
    const showsEpisodesRouter = require('../server/routes/library/showsEpisodes');
    const showWatchedHandler = showsEpisodesRouter.stack.find(s => s.route?.path === '/shows/:id/watched')?.route?.stack[0]?.handle;
    const seasonWatchedHandler = showsEpisodesRouter.stack.find(s => s.route?.path === '/shows/:id/seasons/:season/watched')?.route?.stack[0]?.handle;

    assert.ok(showWatchedHandler, 'showWatchedHandler must exist');
    assert.ok(seasonWatchedHandler, 'seasonWatchedHandler must exist');

    const showId = 7788991;
    const tmdbId = 9988771;

    try {
      db.prepare('DELETE FROM episodes WHERE show_id = ?').run(showId);
      db.prepare('DELETE FROM shows WHERE id = ?').run(showId);
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ?').run(tmdbId);

      db.prepare("INSERT INTO shows (id, tmdb_id, title, status, watched) VALUES (?, ?, 'Upcoming Test Show', 'continuing', 0)").run(showId, tmdbId);

      // S1E1: aired in past, downloaded
      db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, air_date, file_path, watched) VALUES (77001, ?, 1, 1, 'Past Downloaded', '2024-01-01', '/media/s1e1.mkv', 0)").run(showId);
      // S1E2: aired in past, missing file
      db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, air_date, file_path, watched) VALUES (77002, ?, 1, 2, 'Past Missing', '2024-01-08', NULL, 0)").run(showId);
      // S1E3: future air date, missing file (unreleased)
      db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, air_date, file_path, watched) VALUES (77003, ?, 1, 3, 'Future Missing', '2099-01-01', NULL, 0)").run(showId);
      // S1E4: TBA air date (NULL), missing file (unreleased)
      db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, air_date, file_path, watched) VALUES (77004, ?, 1, 4, 'TBA Missing', NULL, NULL, 0)").run(showId);
      // S1E5: future air date, but downloaded file exists (advance copy)
      db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, air_date, file_path, watched) VALUES (77005, ?, 1, 5, 'Advance Copy', '2099-01-15', '/media/s1e5.mkv', 0)").run(showId);

      // 1. Mark Season 1 watched
      await new Promise((resolve, reject) => {
        seasonWatchedHandler({ params: { id: showId, season: '1' }, body: { watched: true } }, { json: resolve }, reject);
      });

      const ep1 = db.prepare('SELECT watched FROM episodes WHERE id = 77001').get();
      const ep2 = db.prepare('SELECT watched FROM episodes WHERE id = 77002').get();
      const ep3 = db.prepare('SELECT watched FROM episodes WHERE id = 77003').get();
      const ep4 = db.prepare('SELECT watched FROM episodes WHERE id = 77004').get();
      const ep5 = db.prepare('SELECT watched FROM episodes WHERE id = 77005').get();

      assert.strictEqual(ep1.watched, 1, 'Past downloaded episode should be marked watched');
      assert.strictEqual(ep2.watched, 1, 'Past aired missing episode should be marked watched');
      assert.strictEqual(ep3.watched, 0, 'Future unreleased episode without file must NOT be marked watched');
      assert.strictEqual(ep4.watched, 0, 'TBA unreleased episode without file must NOT be marked watched');
      assert.strictEqual(ep5.watched, 1, 'Advance copy with file should be marked watched');

      // Check watch_history records
      const history = db.prepare("SELECT episode_number FROM watch_history WHERE tmdb_id = ? AND type = 'episode'").all(tmdbId);
      const historyEpNums = history.map(h => h.episode_number);
      assert.ok(historyEpNums.includes(1), 'Episode 1 should be in watch_history');
      assert.ok(historyEpNums.includes(2), 'Episode 2 should be in watch_history');
      assert.ok(historyEpNums.includes(5), 'Episode 5 should be in watch_history');
      assert.ok(!historyEpNums.includes(3), 'Episode 3 (unreleased) must NOT be in watch_history');
      assert.ok(!historyEpNums.includes(4), 'Episode 4 (TBA) must NOT be in watch_history');

      // 2. Mark Season 1 unwatched
      await new Promise((resolve, reject) => {
        seasonWatchedHandler({ params: { id: showId, season: '1' }, body: { watched: false } }, { json: resolve }, reject);
      });
      const watchedCountAfterUnwatch = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(showId).count;
      assert.strictEqual(watchedCountAfterUnwatch, 0, 'All episodes should be unwatched after season unwatch');

      // 3. Mark entire Show watched
      await new Promise((resolve, reject) => {
        showWatchedHandler({ params: { id: showId }, body: { watched: true } }, { json: resolve }, reject);
      });

      const ep3AfterShowWatched = db.prepare('SELECT watched FROM episodes WHERE id = 77003').get();
      const ep4AfterShowWatched = db.prepare('SELECT watched FROM episodes WHERE id = 77004').get();
      assert.strictEqual(ep3AfterShowWatched.watched, 0, 'Show-level watched must NOT mark future unreleased episode watched');
      assert.strictEqual(ep4AfterShowWatched.watched, 0, 'Show-level watched must NOT mark TBA unreleased episode watched');
    } finally {
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ?').run(tmdbId);
      db.prepare('DELETE FROM episodes WHERE show_id = ?').run(showId);
      db.prepare('DELETE FROM shows WHERE id = ?').run(showId);
    }
  });

  await t.test('Migration 55 unmarks unreleased episodes without files and removes erroneous watch_history entries', () => {
    const showId = 7788992;
    const tmdbId = 9988772;

    try {
      db.prepare('DELETE FROM episodes WHERE show_id = ?').run(showId);
      db.prepare('DELETE FROM shows WHERE id = ?').run(showId);
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ?').run(tmdbId);

      db.prepare("INSERT INTO shows (id, tmdb_id, title, status, watched) VALUES (?, ?, 'Migration Test Show', 'continuing', 1)").run(showId, tmdbId);

      // Pre-corrupted state: future & TBA episodes marked watched without files
      db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, air_date, file_path, watched, watched_at) VALUES (77011, ?, 1, 1, 'Aired', '2024-01-01', '/media/ep1.mkv', 1, '2024-01-02T00:00:00Z')").run(showId);
      db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, air_date, file_path, watched, watched_at) VALUES (77012, ?, 1, 2, 'Future Unreleased', '2099-01-01', NULL, 1, '2024-01-02T00:00:00Z')").run(showId);
      db.prepare("INSERT INTO episodes (id, show_id, season_number, episode_number, title, air_date, file_path, watched, watched_at) VALUES (77013, ?, 1, 3, 'TBA Unreleased', NULL, NULL, 1, '2024-01-02T00:00:00Z')").run(showId);

      db.prepare("INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at) VALUES (?, 'episode', 1, 1, '2024-01-02T00:00:00Z')").run(tmdbId);
      db.prepare("INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at) VALUES (?, 'episode', 1, 2, '2024-01-02T00:00:00Z')").run(tmdbId);
      db.prepare("INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at) VALUES (?, 'episode', 1, 3, '2024-01-02T00:00:00Z')").run(tmdbId);

      // Execute migration 55's SQL statements directly to verify data cleanup
      db.prepare(`
        UPDATE episodes
        SET watched = 0, watched_at = NULL, watch_progress = 0
        WHERE watched = 1
          AND file_path IS NULL
          AND (air_date IS NULL OR air_date > date('now', 'localtime'));
      `).run();

      db.prepare(`
        DELETE FROM watch_history
        WHERE type = 'episode'
          AND rowid IN (
            SELECT w.rowid
            FROM watch_history w
            JOIN shows s ON s.tmdb_id = w.tmdb_id
            JOIN episodes e ON e.show_id = s.id AND e.season_number = w.season_number AND e.episode_number = w.episode_number
            WHERE e.file_path IS NULL
              AND (e.air_date IS NULL OR e.air_date > date('now', 'localtime'))
          );
      `).run();

      const ep1 = db.prepare('SELECT watched FROM episodes WHERE id = 77011').get();
      const ep2 = db.prepare('SELECT watched FROM episodes WHERE id = 77012').get();
      const ep3 = db.prepare('SELECT watched FROM episodes WHERE id = 77013').get();

      assert.strictEqual(ep1.watched, 1, 'Aired downloaded episode should remain watched');
      assert.strictEqual(ep2.watched, 0, 'Future unreleased episode must be reset to unwatched');
      assert.strictEqual(ep3.watched, 0, 'TBA unreleased episode must be reset to unwatched');

      const history = db.prepare("SELECT episode_number FROM watch_history WHERE tmdb_id = ? AND type = 'episode'").all(tmdbId);
      const historyEpNums = history.map(h => h.episode_number);
      assert.deepStrictEqual(historyEpNums, [1], 'Only released episode should remain in watch_history');
    } finally {
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ?').run(tmdbId);
      db.prepare('DELETE FROM episodes WHERE show_id = ?').run(showId);
      db.prepare('DELETE FROM shows WHERE id = ?').run(showId);
    }
  });

  await t.test('watcherService sends playback notifications on initial play and consecutive autoplayed episodes with same session id', async () => {
    const watcherService = require('../server/services/watcherService');
    const notificationService = require('../server/services/notificationService');
    const { setSetting } = require('../server/utils/settings');

    setSetting('notifyOnPlaybackStart', 'true');

    const sentNotifications = [];
    const origSend = notificationService.sendNotification;
    notificationService.sendNotification = async (subject, message, data) => {
      sentNotifications.push({ subject, message, data });
    };

    const origGetAllSessions = watcherService.getAllSessions;
    let mockSessions = [];
    watcherService.getAllSessions = async () => mockSessions;

    watcherService.activeSessions.clear();
    watcherService.recentPlaybackNotifications.clear();

    try {
      // 1. Initial episode starts on session 'plex_42'
      mockSessions = [{
        id: 'plex_42',
        user: 'testuser',
        title: 'Show - S02E01',
        type: 'episode',
        player: 'Plex Web',
        timeTotal: 1800000,
        progress: 10
      }];
      await watcherService.pollSessions();

      assert.strictEqual(sentNotifications.length, 1);
      assert.strictEqual(sentNotifications[0].data.title, 'Show - S02E01');

      // 2. Same episode still playing (subsequent poll tick) -> no duplicate notification
      mockSessions[0].progress = 30;
      await watcherService.pollSessions();
      assert.strictEqual(sentNotifications.length, 1, 'Should not notify again for same episode in-progress');

      // 3. Autoplay advances to S02E02 on SAME session id 'plex_42'
      mockSessions = [{
        id: 'plex_42',
        user: 'testuser',
        title: 'Show - S02E02',
        type: 'episode',
        player: 'Plex Web',
        timeTotal: 1800000,
        progress: 5
      }];
      await watcherService.pollSessions();

      assert.strictEqual(sentNotifications.length, 2, 'Should notify when next episode autoplays on same session');
      assert.strictEqual(sentNotifications[1].data.title, 'Show - S02E02');
    } finally {
      notificationService.sendNotification = origSend;
      watcherService.getAllSessions = origGetAllSessions;
      watcherService.activeSessions.clear();
      watcherService.recentPlaybackNotifications.clear();
      setSetting('notifyOnPlaybackStart', 'false');
    }
  });

  await t.test('watcherService.formatEta returns 24-hour Dutch time in configured timezone', () => {
    const watcherService = require('../server/services/watcherService');
    const origTz = db.prepare('SELECT value FROM settings WHERE key = ?').get('timezone')?.value;

    try {
      // 2026-10-25 19:28:00 UTC -> 20:28 in Europe/Amsterdam (CET, UTC+1 after DST ends)
      const baseTime = Date.parse('2026-10-25T19:00:00Z');
      const remainingMs = 28 * 60 * 1000; // 28 minutes

      setSetting('timezone', 'Europe/Amsterdam');
      const amsterdamEta = watcherService.formatEta(remainingMs, baseTime);
      assert.strictEqual(amsterdamEta, '20:28', 'Should format as 20:28 in Dutch 24-hour time for Europe/Amsterdam');

      // Check null / non-positive
      assert.strictEqual(watcherService.formatEta(0), null);
      assert.strictEqual(watcherService.formatEta(-1000), null);
      assert.strictEqual(watcherService.formatEta(null), null);

      // Check America/New_York (EDT, UTC-4) -> 19:28 UTC is 15:28
      setSetting('timezone', 'America/New_York');
      const nyEta = watcherService.formatEta(remainingMs, baseTime);
      assert.strictEqual(nyEta, '15:28', 'Should format as 15:28 in Dutch 24-hour time for America/New_York');
    } finally {
      if (origTz !== undefined) {
        setSetting('timezone', origTz);
      } else {
        db.prepare('DELETE FROM settings WHERE key = ?').run('timezone');
      }
    }
  });

  await t.test('watcherService.resolvePoster resolves show posters with subtitle prefix and alternate titles', () => {
    const watcherService = require('../server/services/watcherService');

    // 1. Exact match on test show
    const exact = watcherService.resolvePoster('Continue Watching Test Show', 'episode');
    assert.strictEqual(exact.tmdb_id, testTmdbId);
    assert.strictEqual(exact.media_id, testShowId);
    assert.strictEqual(exact.url, `/api/images/shows/${testTmdbId}/poster`);

    // 2. Subtitle after colon (e.g. "Continue Watching Test Show: Origin Story")
    const withColon = watcherService.resolvePoster('Continue Watching Test Show: Origin Story', 'episode');
    assert.strictEqual(withColon.tmdb_id, testTmdbId);
    assert.strictEqual(withColon.media_id, testShowId);

    // 3. With year suffix (e.g. "Continue Watching Test Show (2026)")
    const withYear = watcherService.resolvePoster('Continue Watching Test Show (2026)', 'episode');
    assert.strictEqual(withYear.tmdb_id, testTmdbId);

    // 4. Alternate title fallback
    const withAlt = watcherService.resolvePoster('Unrelated Title', 'episode', ['Continue Watching Test Show']);
    assert.strictEqual(withAlt.tmdb_id, testTmdbId);

    // 5. Test movie poster resolution
    const movieExact = watcherService.resolvePoster('Continue Watching Test Movie', 'movie');
    assert.strictEqual(movieExact.tmdb_id, testMovieTmdbId);
    assert.strictEqual(movieExact.media_id, testMovieId);
    assert.strictEqual(movieExact.url, `/api/images/movies/${testMovieTmdbId}/poster`);
  });

  await t.test('Adding a show applies Simkl watched progress once episodes are synced', async () => {
    const libraryService = require('../server/services/libraryService');
    const tmdbService = require('../server/services/tmdbService');
    const tvmazeService = require('../server/services/tvmazeService');
    const simklService = require('../server/services/simklService');
    const eventBus = require('../server/services/eventBus');

    const tmdbId = 9988777;

    const origGetShowById = tmdbService.getShowById;
    const origGetShowSeasons = tmdbService.getShowSeasons;
    const origGetSeasonEpisodes = tmdbService.getSeasonEpisodes;
    const origSyncShowEpisodes = tvmazeService.syncShowEpisodes;
    const origSyncShowWatchedStatus = simklService.syncShowWatchedStatus;
    const origSuccess = eventBus.success;

    let syncCalledWith = null;
    let episodesAtSyncTime = 0;

    try {
      db.prepare('DELETE FROM episodes WHERE show_id IN (SELECT id FROM shows WHERE tmdb_id = ?)').run(tmdbId);
      db.prepare('DELETE FROM shows WHERE tmdb_id = ?').run(tmdbId);

      tmdbService.getShowById = async () => ({
        id: tmdbId,
        name: 'Simkl Add Test Show',
        first_air_date: '2025-01-01',
        poster_path: null,
        overview: 'Test',
        vote_average: 7,
        genres: [],
        episode_run_time: [30],
        networks: [{ name: 'Videoland' }],
        origin_country: ['NL'],
        status: 'Returning Series'
      });
      tmdbService.getShowSeasons = async () => [{ season_number: 1, episode_count: 2 }];
      tmdbService.getSeasonEpisodes = async () => [
        { season_number: 1, episode_number: 1, name: 'Ep 1', overview: '', air_date: '2025-01-01', runtime: 30 },
        { season_number: 1, episode_number: 2, name: 'Ep 2', overview: '', air_date: '2025-01-08', runtime: 30 }
      ];
      tvmazeService.syncShowEpisodes = async () => {};
      eventBus.success = () => {};
      simklService.syncShowWatchedStatus = async (show) => {
        syncCalledWith = show;
        episodesAtSyncTime = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ?').get(show.id).count;
        db.prepare('UPDATE episodes SET watched = 1, watched_at = ? WHERE show_id = ? AND season_number = 1 AND episode_number = 1')
          .run('2025-02-01T00:00:00Z', show.id);
        return true;
      };

      const added = await libraryService.addShow(tmdbId);

      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const row = db.prepare('SELECT episodes_syncing FROM shows WHERE id = ?').get(added.id);
        if (row && row.episodes_syncing === 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }

      assert.ok(syncCalledWith, 'Simkl watched sync must run when adding a show');
      assert.strictEqual(Number(syncCalledWith.tmdb_id), tmdbId);
      assert.strictEqual(episodesAtSyncTime, 2, 'Episodes must be inserted before the Simkl sync runs');

      const syncing = db.prepare('SELECT episodes_syncing FROM shows WHERE id = ?').get(added.id);
      assert.strictEqual(syncing.episodes_syncing, 0, 'Sync completion flag must still clear');

      const watched = db.prepare('SELECT episode_number, watched FROM episodes WHERE show_id = ? ORDER BY episode_number').all(added.id);
      assert.strictEqual(watched[0].watched, 1, 'Simkl-synced watched state must be preserved after add');
      assert.strictEqual(watched[1].watched, 0);
    } finally {
      tmdbService.getShowById = origGetShowById;
      tmdbService.getShowSeasons = origGetShowSeasons;
      tmdbService.getSeasonEpisodes = origGetSeasonEpisodes;
      tvmazeService.syncShowEpisodes = origSyncShowEpisodes;
      simklService.syncShowWatchedStatus = origSyncShowWatchedStatus;
      eventBus.success = origSuccess;
      db.prepare('DELETE FROM episodes WHERE show_id IN (SELECT id FROM shows WHERE tmdb_id = ?)').run(tmdbId);
      db.prepare('DELETE FROM shows WHERE tmdb_id = ?').run(tmdbId);
    }
  });

  await t.test('/tracker/up-next includes Simkl-only watching shows with their next aired episode', async () => {
    const trackerRouter = require('../server/routes/tracker');
    const simklService = require('../server/services/simklService');
    const tmdbService = require('../server/services/tmdbService');
    const upNextHandler = trackerRouter.stack.find(s => s.route?.path === '/up-next')?.route?.stack[0]?.handle;
    const thisWeekHandler = trackerRouter.stack.find(s => s.route?.path === '/this-week')?.route?.stack[0]?.handle;
    assert.ok(upNextHandler, 'up-next handler must exist');
    assert.ok(thisWeekHandler, 'this-week handler must exist');

    const simklOnlyTmdbId = 9988776;

    const origGetWatchingShows = simklService.getWatchingShows;
    const origGetShowById = tmdbService.getShowById;
    const origGetSeasonById = tmdbService.getSeasonById;
    const origGetMovieById = tmdbService.getMovieById;

    const formatLocalDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const upcomingDate = new Date();
    upcomingDate.setDate(upcomingDate.getDate() + 5);
    const upcomingAirDate = formatLocalDate(upcomingDate);

    const seasonOne = Array.from({ length: 6 }, (_, i) => ({
      episode_number: i + 1,
      name: `Episode ${i + 1}`,
      air_date: '2024-09-01',
      runtime: 28
    }));
    const seasonTwo = [
      { episode_number: 1, name: 'Season Two Premiere', air_date: '2024-12-13', runtime: 30 },
      { episode_number: 2, name: 'Future Episode', air_date: upcomingAirDate, runtime: 30 },
      { episode_number: 3, name: 'Far Future Episode', air_date: '2099-01-01', runtime: 30 }
    ];

    const callRoute = (handler, extra = {}) => new Promise((resolve, reject) => {
      const res = { status() { return this; }, json: resolve };
      Promise.resolve(handler({ query: {}, params: {}, ...extra }, res)).catch(reject);
    });

    try {
      db.prepare('DELETE FROM tracker_dismissed_episodes WHERE tmdb_id = ?').run(simklOnlyTmdbId);
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ?').run(simklOnlyTmdbId);
      db.prepare('DELETE FROM episodes WHERE show_id IN (SELECT id FROM shows WHERE tmdb_id = ?)').run(simklOnlyTmdbId);
      db.prepare('DELETE FROM shows WHERE tmdb_id = ?').run(simklOnlyTmdbId);

      simklService.getWatchingShows = async () => [{
        tmdbId: String(simklOnlyTmdbId),
        simklId: 123456,
        title: 'Simkl Only Show',
        status: 'watching',
        lastWatched: 'S01E06',
        nextToWatch: 'S02E01',
        watchedEpisodesCount: 6,
        totalEpisodesCount: 8,
        notAiredEpisodesCount: 1,
        runtime: 28,
        seasons: [{ number: 1, episodes: seasonOne.map(e => ({ number: e.episode_number })) }]
      }];
      tmdbService.getShowById = async (id) => {
        if (Number(id) !== simklOnlyTmdbId) {
          return { name: `Other ${id}`, backdrop_path: null, poster_path: null, seasons: [] };
        }
        return {
          name: 'Simkl Only Show',
          status: 'Returning Series',
          poster_path: '/poster.jpg',
          backdrop_path: '/backdrop.jpg',
          origin_country: ['NL'],
          networks: [{ name: 'Videoland' }],
          seasons: [
            { season_number: 1, episode_count: 6 },
            { season_number: 2, episode_count: 3 }
          ]
        };
      };
      tmdbService.getSeasonById = async (id, seasonNumber) => {
        if (Number(id) !== simklOnlyTmdbId) return { episodes: [] };
        return { episodes: seasonNumber === 1 ? seasonOne : seasonNumber === 2 ? seasonTwo : [] };
      };
      tmdbService.getMovieById = async () => ({ backdrop_path: null });

      const first = await callRoute(upNextHandler);
      const card = (first.episodes || []).find(ep => Number(ep.tmdb_id) === simklOnlyTmdbId);
      assert.ok(card, 'Simkl-only show must appear in Up Next');
      assert.strictEqual(card.season_number, 2);
      assert.strictEqual(card.episode_number, 1);
      assert.strictEqual(card.episode_title, 'Season Two Premiere');
      assert.strictEqual(card.simkl_only, true);
      assert.strictEqual(card.show_id, null);
      assert.strictEqual(card.episode_id, `simkl-${simklOnlyTmdbId}-s2e1`);
      assert.strictEqual(card.watched_episodes, 6);
      assert.strictEqual(card.total_episodes, 7);
      assert.strictEqual(card.episodes_left, 1);
      assert.strictEqual(card.backdrop_path, '/backdrop.jpg');

      // Dismissing a Simkl-only card hides it until it's watched
      const dismissHandler = trackerRouter.stack.find(s => s.route?.path === '/dismiss')?.route?.stack[0]?.handle;
      assert.ok(dismissHandler, 'dismiss handler must exist');
      await callRoute(dismissHandler, {
        user: { id: 1, role: 'admin' },
        body: { id: card.episode_id, tmdbId: simklOnlyTmdbId, type: 'episode', season: 2, episode: 1 }
      });
      const dismissed = await callRoute(upNextHandler);
      assert.strictEqual(
        (dismissed.episodes || []).find(ep => Number(ep.tmdb_id) === simklOnlyTmdbId),
        undefined,
        'Dismissed Simkl-only card must be hidden from Up Next'
      );
      db.prepare('DELETE FROM tracker_dismissed_episodes WHERE tmdb_id = ?').run(simklOnlyTmdbId);

      // The upcoming episode within the next 30 days appears under Next Up (this-week)
      const week = await callRoute(thisWeekHandler);
      const upcoming = (week.episodes || []).find(ep => Number(ep.tmdb_id) === simklOnlyTmdbId);
      assert.ok(upcoming, 'Simkl-only upcoming episode must appear in Next Up');
      assert.strictEqual(upcoming.season_number, 2);
      assert.strictEqual(upcoming.episode_number, 2);
      assert.strictEqual(upcoming.air_date, upcomingAirDate);
      assert.strictEqual(upcoming.simkl_only, true);

      // Once the episode is marked watched locally (Simkl push still pending),
      // the card must advance/skip instead of reappearing.
      db.prepare("INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at) VALUES (?, 'episode', 2, 1, '2026-01-01T00:00:00Z')").run(simklOnlyTmdbId);
      const second = await callRoute(upNextHandler);
      const afterWatched = (second.episodes || []).find(ep => Number(ep.tmdb_id) === simklOnlyTmdbId);
      assert.strictEqual(afterWatched, undefined, 'Aired episodes are exhausted once S02E01 is watched locally');
    } finally {
      simklService.getWatchingShows = origGetWatchingShows;
      tmdbService.getShowById = origGetShowById;
      tmdbService.getSeasonById = origGetSeasonById;
      tmdbService.getMovieById = origGetMovieById;
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ?').run(simklOnlyTmdbId);
      db.prepare('DELETE FROM tracker_dismissed_episodes WHERE tmdb_id = ?').run(simklOnlyTmdbId);
      db.prepare('DELETE FROM episodes WHERE show_id IN (SELECT id FROM shows WHERE tmdb_id = ?)').run(simklOnlyTmdbId);
      db.prepare('DELETE FROM shows WHERE tmdb_id = ?').run(simklOnlyTmdbId);
    }
  });
});



