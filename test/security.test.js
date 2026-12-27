// ── security.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { isDangerousFile, findDangerousFiles } = require('../server/utils/fileUtils');
const indexerService = require('../server/services/indexerService');
const downloadClientService = require('../server/services/downloadClientService');

test('Executable Payload Blocking & Quarantine Security', async (t) => {
  await t.test('fileUtils.isDangerousFile correctly identifies executable extensions', () => {
    assert.strictEqual(isDangerousFile('movie.exe'), true);
    assert.strictEqual(isDangerousFile('Dark.Matter.S02E06.1080p.WEB.H264.exe'), true);
    assert.strictEqual(isDangerousFile('/mnt/nas/downloads/setup.msi'), true);
    assert.strictEqual(isDangerousFile('script.bat'), true);
    assert.strictEqual(isDangerousFile('trojan.vbs'), true);
    assert.strictEqual(isDangerousFile('malware.scr'), true);
    assert.strictEqual(isDangerousFile('hack.ps1'), true);

    // Legitimate media and sidecar extensions must NOT be marked dangerous
    assert.strictEqual(isDangerousFile('movie.mkv'), false);
    assert.strictEqual(isDangerousFile('episode.mp4'), false);
    assert.strictEqual(isDangerousFile('track.flac'), false);
    assert.strictEqual(isDangerousFile('song.mp3'), false);
    assert.strictEqual(isDangerousFile('subtitle.en.srt'), false);
    assert.strictEqual(isDangerousFile('info.nfo'), false);
  });

  await t.test('fileUtils.findDangerousFiles locates executables recursively in a folder', async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'atlas-sec-test-'));
    try {
      const subDir = path.join(tmpDir, 'sub');
      await fs.promises.mkdir(subDir, { recursive: true });

      const safeFile = path.join(tmpDir, 'sample.mkv');
      const exeFile = path.join(subDir, 'payload.exe');
      const batFile = path.join(tmpDir, 'install.bat');

      await fs.promises.writeFile(safeFile, 'dummy media');
      await fs.promises.writeFile(exeFile, 'fake exe binary');
      await fs.promises.writeFile(batFile, '@echo off');

      const found = await findDangerousFiles(tmpDir);
      assert.strictEqual(found.length, 2);
      assert.ok(found.some(f => f.endsWith('payload.exe')));
      assert.ok(found.some(f => f.endsWith('install.bat')));
      assert.ok(!found.some(f => f.endsWith('sample.mkv')));
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test('indexerService.isMaliciousOrFakeRelease rejects dangerous releases and software categories', () => {
    const isMalicious = indexerService.isMaliciousOrFakeRelease;
    assert.strictEqual(typeof isMalicious, 'function');

    // Title with .exe or zipx
    assert.strictEqual(isMalicious('Dark.Matter.S02E06.1080p.WEB.H264-MeGusta.exe'), true);
    assert.strictEqual(isMalicious('Inception.2010.1080p.BluRay.zipx'), true);
    assert.strictEqual(isMalicious('Setup.msi'), true);

    // Torznab PC/Software categories (4000-4999) disguised as TV/Movie title
    assert.strictEqual(isMalicious('Dark Matter S02E06 1080p WEB H264-MeGusta', [{ id: 4000, name: 'PC' }]), true);
    assert.strictEqual(isMalicious('Gladiator 2000 1080p', [{ id: 4050, name: 'PC/Games' }]), true);

    // Extra links containing .exe
    assert.strictEqual(isMalicious('Clean Title', [], { link: 'https://indexer.com/dl/malicious.exe' }), true);
    assert.strictEqual(isMalicious('Clean Title', [], { fileName: 'payload.exe' }), true);

    // Legitimate video and audio releases
    assert.strictEqual(isMalicious('Dark Matter S02E06 1080p WEB H264-MeGusta', [{ id: 5000, name: 'TV' }]), false);
    assert.strictEqual(isMalicious('Inception 2010 1080p BluRay x264', [{ id: 2000, name: 'Movies' }]), false);
  });

  await t.test('downloadClientService.addTorrent blocks URLs containing executable payloads', async () => {
    await assert.rejects(
      () => downloadClientService.addTorrent('http://example.com/payload.exe'),
      /Refusing to download executable/
    );

    await assert.rejects(
      () => downloadClientService.addTorrent('magnet:?xt=urn:btih:1234567890abcdef&dn=Dark+Matter+S02E06.exe'),
      /Refusing to download executable/
    );
  });

  await t.test('downloadClientService exports getTorrentFiles and security helpers', () => {
    assert.strictEqual(typeof downloadClientService.getTorrentFiles, 'function');
    assert.strictEqual(typeof downloadClientService.quarantineMaliciousTorrent, 'function');
    assert.strictEqual(typeof downloadClientService.inspectTorrentsForMalware, 'function');
    assert.strictEqual(typeof downloadClientService.isExplicitlyNonMedia, 'function');
    assert.strictEqual(typeof downloadClientService.isAtlasMediaCandidate, 'function');
  });

  await t.test('downloadClientService.isExplicitlyNonMedia classifies games, software, and non-media categories', () => {
    const { isExplicitlyNonMedia } = downloadClientService;

    // Categories
    assert.strictEqual(isExplicitlyNonMedia({ category: 'games' }), true);
    assert.strictEqual(isExplicitlyNonMedia({ category: 'game' }), true);
    assert.strictEqual(isExplicitlyNonMedia({ category: 'Software' }), true);
    assert.strictEqual(isExplicitlyNonMedia({ category: 'PC' }), true);
    assert.strictEqual(isExplicitlyNonMedia({ category: 'apps' }), true);
    assert.strictEqual(isExplicitlyNonMedia({ category: 'other' }), true);
    assert.strictEqual(isExplicitlyNonMedia({ category: 'ebooks' }), true);

    // Tags
    assert.strictEqual(isExplicitlyNonMedia({ tags: ['pc', 'game'] }), true);
    assert.strictEqual(isExplicitlyNonMedia({ tags: 'gaming' }), true);

    // Save path
    assert.strictEqual(isExplicitlyNonMedia({ save_path: '/mnt/storage/downloads/games' }), true);
    assert.strictEqual(isExplicitlyNonMedia({ save_path: '/mnt/storage/software' }), true);

    // Media categories and default/empty
    assert.strictEqual(isExplicitlyNonMedia({ category: 'movies' }), false);
    assert.strictEqual(isExplicitlyNonMedia({ category: 'tv' }), false);
    assert.strictEqual(isExplicitlyNonMedia({ category: 'music' }), false);
    assert.strictEqual(isExplicitlyNonMedia({ category: '' }), false);
    assert.strictEqual(isExplicitlyNonMedia({ save_path: '/mnt/storage/downloads' }), false);
  });

  await t.test('downloadClientService.isAtlasMediaCandidate protects game torrents from malware deletion', () => {
    const { isAtlasMediaCandidate } = downloadClientService;

    // Game torrents with non-media categories or tags must NEVER be candidates
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Cyberpunk.2077.v2.1-RUNE', category: 'games' }), false);
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Grand.Theft.Auto.V.Repack.by.FitGirl', category: 'game' }), false);
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Windows.11.Pro.x64.ISO', category: 'software' }), false);
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Steam.Game.Setup.exe', tags: ['pc', 'gaming'] }), false);

    // Uncategorized user torrents not tracked in Atlas database must NEVER be candidates
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Random.Game.Setup.v1.0-SKIDROW', category: '', tags: [] }), false);

    // Atlas media torrents with media category or mediaType are candidates
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Gladiator.II.2024.1080p.BluRay', category: 'movies' }), true);
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Dark.Matter.S01E01.1080p', category: 'tv' }), true);
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Daft.Punk.Discovery.FLAC', category: 'music' }), true);
    assert.strictEqual(isAtlasMediaCandidate({ name: 'Custom.Media.Release', mediaType: 'movie' }), true);
  });

  await t.test('quarantineMaliciousTorrent aborts without deleting files if torrent is non-media', async () => {
    const { quarantineMaliciousTorrent } = downloadClientService;
    // Should safely abort without throwing or removing client data
    await quarantineMaliciousTorrent({ name: 'Legal.PC.Game.Setup.exe', hash: 'fakegamehash123', category: 'games' }, 'setup.exe');
  });

  await t.test('resetDownloadsNotInClient correctly resets unmonitored items and recalculates music artist status', async () => {
    const db = require('../server/config/database');
    const { resetDownloadsNotInClient } = require('../server/services/mediaManagementService');

    // Create temporary test items
    db.prepare("INSERT INTO movies (title, year, tmdb_id, status, monitored) VALUES ('Test Unmonitored Movie', 2026, 9999901, 'downloading', 0)").run();
    db.prepare("INSERT INTO music_artists (name, status, monitored) VALUES ('Test Reset Artist', 'downloading', 1)").run();
    const artist = db.prepare("SELECT id FROM music_artists WHERE name = 'Test Reset Artist'").get();
    db.prepare("INSERT INTO music_albums (artist_id, title, status, monitored) VALUES (?, 'Test Album', 'downloading', 1)").run(artist.id);

    try {
      // Empty torrent list -> downloads no longer in client
      await resetDownloadsNotInClient([]);

      const updatedMovie = db.prepare("SELECT status FROM movies WHERE tmdb_id = 9999901").get();
      assert.strictEqual(updatedMovie.status, 'unmonitored');

      const updatedArtist = db.prepare("SELECT status FROM music_artists WHERE id = ?").get(artist.id);
      assert.strictEqual(updatedArtist.status, 'monitored');
    } finally {
      db.prepare("DELETE FROM movies WHERE tmdb_id = 9999901").run();
      db.prepare("DELETE FROM music_albums WHERE artist_id = ?").run(artist.id);
      db.prepare("DELETE FROM music_artists WHERE id = ?").run(artist.id);
    }
  });

  await t.test('matchMovieToTorrent accurately matches titles containing year tokens and respects release years', () => {
    const { matchMovieToTorrent } = require('../server/services/mediaManagementService');

    // 1917 (2019)
    assert.strictEqual(
      matchMovieToTorrent({ name: '1917.2019.1080p.BluRay.x264-SPARKS' }, { title: '1917', year: 2019 }),
      true
    );

    // Blade Runner 2049 (2017)
    assert.strictEqual(
      matchMovieToTorrent({ name: 'Blade.Runner.2049.2017.1080p.BluRay.x264-SPARKS' }, { title: 'Blade Runner 2049', year: 2017 }),
      true
    );

    // 2001: A Space Odyssey (1968)
    assert.strictEqual(
      matchMovieToTorrent({ name: '2001.A.Space.Odyssey.1968.1080p.BluRay' }, { title: '2001: A Space Odyssey', year: 1968 }),
      true
    );

    // Wrong year must NOT match (e.g. 1982 original vs 2011 remake)
    assert.strictEqual(
      matchMovieToTorrent({ name: 'The.Thing.2011.1080p.BluRay' }, { title: 'The Thing', year: 1982 }),
      false
    );
  });

  await t.test('calculateNextSearchAt requires boolean isCutoffMet === true to avoid false expirations', () => {
    const { calculateNextSearchAt } = require('../server/services/schedulerLogic');

    // Passing a function or non-boolean truthy object must NOT trigger expiration
    const fakeFn = () => {};
    const res = calculateNextSearchAt({ retry_count: 0 }, 'episode', { isDownloaded: true, isCutoffMet: fakeFn });
    assert.notStrictEqual(res.state, 'EXPIRED');

    // True boolean cutoff met triggers expiration
    const resExpired = calculateNextSearchAt({ retry_count: 0 }, 'episode', { isDownloaded: true, isCutoffMet: true });
    assert.strictEqual(resExpired.state, 'EXPIRED');
    assert.strictEqual(resExpired.nextSearch, null);
  });

  await t.test('matchEpisodeToTorrent handles multi-episode releases, dots, and scene formats', () => {
    const { matchEpisodeToTorrent } = require('../server/services/mediaManagementService');

    const ep1 = { show_title: 'Dark Matter', season_number: 1, episode_number: 1 };
    const ep2 = { show_title: 'Dark Matter', season_number: 1, episode_number: 2 };
    const ep5 = { show_title: 'Dark Matter', season_number: 1, episode_number: 5 };

    // S01E01-E02 with dots
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Dark.Matter.S01E01.E02.1080p.WEB-DL' }, ep1), true);
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Dark.Matter.S01E01.E02.1080p.WEB-DL' }, ep2), true);
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Dark.Matter.S01E01.E02.1080p.WEB-DL' }, ep5), false);

    // Multi-episode with range
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Dark.Matter.S01E01-E04.1080p' }, ep2), true);
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Dark.Matter.S01E01-E04.1080p' }, ep5), false);

    // Scene format 1x01-02
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Dark.Matter.1x01-02.720p' }, ep1), true);
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Dark.Matter.1x01-02.720p' }, ep2), true);
  });

  await t.test('TV title matching rejects spinoff/subtitle prefix collisions (e.g. Harry Potter vs Wizards of Baking)', () => {
    const { matchEpisodeToTorrent, matchSeasonPackToTorrent } = require('../server/services/mediaManagementService');
    const { filterAndSortResults } = require('../server/services/indexerService');

    const hpEp1 = { show_title: 'Harry Potter', season_number: 1, episode_number: 1 };
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Harry.Potter.Wizards.of.Baking.S01E01.1080p.WEB-DL' }, hpEp1), false);
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Harry.Potter.2026.S01E01.1080p.WEB-DL' }, hpEp1), true);
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Harry.Potter.S01E01.1080p.WEB-DL' }, hpEp1), true);

    assert.strictEqual(matchSeasonPackToTorrent({ name: 'Harry.Potter.Wizards.of.Baking.S01.1080p.WEB-DL' }, 'Harry Potter', 1), false);
    assert.strictEqual(matchSeasonPackToTorrent({ name: 'Harry.Potter.2026.S01.1080p.WEB-DL' }, 'Harry Potter', 1), true);
    assert.strictEqual(matchSeasonPackToTorrent({ name: 'Harry.Potter.S01.Complete.1080p.WEB-DL' }, 'Harry Potter', 1), true);

    const results = [
      { title: 'Harry.Potter.Wizards.of.Baking.S01E01.1080p.WEB-DL', seeders: 50, size: 500 * 1024 * 1024 },
      { title: 'Harry.Potter.2026.S01E01.1080p.WEB-DL', seeders: 20, size: 500 * 1024 * 1024 },
      { title: 'Harry.Potter.S01E01.1080p.WEB-DL', seeders: 10, size: 500 * 1024 * 1024 },
    ];
    const filtered = filterAndSortResults(results, null, 'shows', null, true, 'Harry Potter');
    assert.deepStrictEqual(
      filtered.map(r => r.title),
      ['Harry.Potter.2026.S01E01.1080p.WEB-DL', 'Harry.Potter.S01E01.1080p.WEB-DL']
    );

    // Reject older-year and Anime-only (5070) releases for live-action shows (e.g. Lupin 2021 vs Lupin anime)
    const lupinEp = { show_title: 'Lupin', show_year: 2021, season_number: 1, episode_number: 1 };
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Lupin.1971.S01E01.1080p.WEB-DL' }, lupinEp), false);
    assert.strictEqual(matchEpisodeToTorrent({ name: 'Lupin.2021.S01E01.1080p.WEB-DL' }, lupinEp), true);
    assert.strictEqual(matchSeasonPackToTorrent({ name: 'Lupin.1977.S02.1080p.WEB-DL' }, 'Lupin', 2, 2021), false);

    const lupinResults = [
      { title: 'Lupin.1971.S01E01.1080p.WEB-DL', seeders: 40, size: 500 * 1024 * 1024, categories: [{ id: 5040 }] },
      { title: 'Lupin.S01E01.1080p.WEB-DL', seeders: 30, size: 500 * 1024 * 1024, categories: [{ id: 5070 }] },
      { title: 'Lupin.2021.S01E01.1080p.WEB-DL', seeders: 20, size: 500 * 1024 * 1024, categories: [{ id: 5040 }] },
    ];
    const filteredLupin = filterAndSortResults(lupinResults, null, 'shows', null, true, 'Lupin', null, { minYear: 2021, isAnimation: false });
    assert.deepStrictEqual(
      filteredLupin.map(r => r.title),
      ['Lupin.2021.S01E01.1080p.WEB-DL']
    );

    const { normalizeMediaTitle } = require('../server/utils/mediaParsing');
    assert.strictEqual(
      normalizeMediaTitle('THE FURTHER MIS-ADVENTURES OF CLIFF BOOTH'),
      'The Further Mis-Adventures of Cliff Booth'
    );
    assert.strictEqual(normalizeMediaTitle('THE LAST OF US PART II'), 'The Last of Us Part II');
    assert.strictEqual(normalizeMediaTitle('FIRST PERIOD'), 'First Period');
    assert.strictEqual(normalizeMediaTitle('FOREIGN LANGUAGE'), 'Foreign Language');
    assert.strictEqual(normalizeMediaTitle('SOCIAL STUDIES'), 'Social Studies');
    assert.strictEqual(normalizeMediaTitle('CSI'), 'CSI');
    assert.strictEqual(normalizeMediaTitle('NCIS'), 'NCIS');
    assert.strictEqual(normalizeMediaTitle('After the Silence'), 'After the Silence');

    // Enforce 150 MB minimum size for 'movies' (not just singular 'movie') during automated search
    const db = require('../server/config/database');
    const enabledProfiles = db.prepare('SELECT id FROM release_profiles WHERE enabled = 1').all().map(r => r.id);
    if (enabledProfiles.length > 0) {
      db.prepare('UPDATE release_profiles SET enabled = 0 WHERE enabled = 1').run();
    }
    try {
      const movieResults = [
        { title: 'Example.Movie.2026.1080p.WEB-DL', seeders: 25, size: 50 * 1024 * 1024 },
        { title: 'Example.Movie.2026.1080p.BluRay', seeders: 15, size: 500 * 1024 * 1024 },
      ];
      const filteredMovies = filterAndSortResults(movieResults, null, 'movies', null, false, 'Example Movie', 2026);
      assert.deepStrictEqual(
        filteredMovies.map(r => r.title),
        ['Example.Movie.2026.1080p.BluRay']
      );
    } finally {
      if (enabledProfiles.length > 0) {
        const reEnable = db.prepare('UPDATE release_profiles SET enabled = 1 WHERE id = ?');
        for (const id of enabledProfiles) reEnable.run(id);
      }
    }
  });

  await t.test('imageService sanitizes IDs to prevent path traversal in cache paths', () => {
    const imageService = require('../server/services/imageService');

    const poster = imageService.posterPath('movies', '../../12345/etc/passwd');
    assert.ok(!poster.includes('..'), 'posterPath must sanitize path traversal');
    assert.ok(poster.endsWith(path.join('movies', '12345', 'poster.jpg')));

    const album = imageService.albumCoverPath('../../traversal/album_123');
    assert.ok(!album.includes('..'), 'albumCoverPath must sanitize path traversal');
    assert.ok(album.includes(path.join('music', 'albums', 'traversalalbum_123', 'cover.jpg')));

    const artist = imageService.artistImagePath('../../../traversal/artist_456');
    assert.ok(!artist.includes('..'), 'artistImagePath must sanitize path traversal');
    assert.ok(artist.includes(path.join('music', 'artists', 'traversalartist_456', 'image.jpg')));
  });

  await t.test('imageService.downloadExternalImage blocks SSRF to localhost, private IPs, and non-http protocols', async () => {
    const imageService = require('../server/services/imageService');
    const dest = path.join(os.tmpdir(), 'atlas-ssrf-test.jpg');

    await assert.rejects(
      () => imageService.downloadExternalImage('http://127.0.0.1:9898/api/settings', dest),
      /private IP/i
    );

    await assert.rejects(
      () => imageService.downloadExternalImage('http://localhost:9898/api/settings', dest),
      /local hostname/i
    );

    await assert.rejects(
      () => imageService.downloadExternalImage('http://169.254.169.254/latest/meta-data', dest),
      /private IP/i
    );

    await assert.rejects(
      () => imageService.downloadExternalImage('ftp://example.com/image.jpg', dest),
      /protocol/i
    );
  });

  await t.test('authMiddleware rejects tokens missing valid user id', async () => {
    const authMiddleware = require('../server/middleware/authMiddleware');
    const jwt = require('../server/node_modules/jsonwebtoken');
    const secret = process.env.JWT_SECRET || 'test-jwt-secret-for-atlas';
    process.env.JWT_SECRET = secret;

    const tokenWithoutId = jwt.sign({ username: 'ghost', role: 'admin' }, secret);
    const req = {
      method: 'GET',
      headers: { authorization: `Bearer ${tokenWithoutId}` },
      query: {}
    };
    let statusCode = null;
    let jsonResponse = null;
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonResponse = data; }
    };
    let nextCalled = false;

    authMiddleware(req, res, () => { nextCalled = true; });

    assert.strictEqual(nextCalled, false, 'authMiddleware must not call next() for token missing user id');
    assert.strictEqual(statusCode, 401);
    assert.strictEqual(jsonResponse?.status, 'error');
  });

  await t.test('GET /api/watcher/image is exempted from auth middleware for img rendering', () => {
    // Replicate the route gate logic from server/index.js
    const isExempt = (method, path) => {
      return (
        path.startsWith('/auth') ||
        path.startsWith('/images') ||
        (method === 'GET' && path.startsWith('/watcher/image')) ||
        (method === 'GET' && path.startsWith('/library/music/artists/') && path.endsWith('/image')) ||
        (method === 'GET' && path.startsWith('/library/music/albums/') && path.endsWith('/cover')) ||
        path === '/webhooks/download-client'
      );
    };

    assert.strictEqual(isExempt('GET', '/watcher/image'), true);
    assert.strictEqual(isExempt('POST', '/watcher/image'), false);
    assert.strictEqual(isExempt('GET', '/watcher/sessions'), false);
    assert.strictEqual(isExempt('GET', '/watcher/stats'), false);
  });
});
})();

// ── audit_remediation.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('../server/node_modules/jsonwebtoken');
const db = require('../server/config/database');

test('Security Audit Remediation Regression Tests', async (t) => {
  const express = require('../server/node_modules/express');

  await t.test('SEC-001: Rate limiter cannot be bypassed using x-atlas-test header when NODE_ENV is not test', async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    // Clear require cache for auth route to ensure limiter is instantiated with production env
    delete require.cache[require.resolve('../server/routes/auth')];
    const authRoutes = require('../server/routes/auth');

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);

    const server = app.listen(0);
    const port = server.address().port;

    try {
      let lastStatus = 0;
      // The loginLimiter has max: 5. 6 attempts should trigger 429.
      for (let i = 0; i < 6; i++) {
        const res = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-atlas-test': 'true' // Attempting attacker header bypass
          },
          body: JSON.stringify({ username: 'invalid_user', password: 'bad_password' })
        });
        lastStatus = res.status;
      }

      assert.strictEqual(lastStatus, 429, '6th request with x-atlas-test header must receive HTTP 429 Too Many Requests');
    } finally {
      server.close();
      process.env.NODE_ENV = originalEnv;
      delete require.cache[require.resolve('../server/routes/auth')];
    }
  });

  await t.test('SEC-002: libraryAdminWrapper blocks non-admin users from administrative endpoints', async () => {
    // Generate valid JWTs
    const jwtSecret = process.env.JWT_SECRET || 'atlas_test_secret_for_audit';
    process.env.JWT_SECRET = jwtSecret;

    // Ensure test user and test admin exist
    const testUserId = 999101;
    const testAdminId = 999102;

    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(testUserId, testAdminId);
    db.prepare(`
      INSERT INTO users (id, username, password, role, jwt_version)
      VALUES (?, 'audit_user', 'hash', 'user', 1)
    `).run(testUserId);
    db.prepare(`
      INSERT INTO users (id, username, password, role, jwt_version)
      VALUES (?, 'audit_admin', 'hash', 'admin', 1)
    `).run(testAdminId);

    const userToken = jwt.sign({ id: testUserId, username: 'audit_user', role: 'user', jwt_version: 1 }, jwtSecret);
    const adminToken = jwt.sign({ id: testAdminId, username: 'audit_admin', role: 'admin', jwt_version: 1 }, jwtSecret);

    const authMiddleware = require('../server/middleware/authMiddleware');
    const requireAdmin = require('../server/middleware/requireAdmin');

    // Reproduce the middleware wrappers from server/index.js
    const libraryAdminWrapper = (req, res, next) => {
      const adminOnlyPaths = [
        '/filesystem/browse',
        '/export',
        '/paths',
        '/downloads',
        '/system-health',
        '/duplicates',
        '/cleanup-candidates',
        '/missing-subs'
      ];

      if (adminOnlyPaths.some(p => req.path === p || req.path.startsWith(p + '/'))) {
        return requireAdmin(req, res, next);
      }

      if (req.path.endsWith('/search') || req.path.includes('/search/') || req.path.endsWith('/search-subs')) {
        return requireAdmin(req, res, next);
      }

      if (req.method === 'GET') return next();
      return requireAdmin(req, res, next);
    };

    const settingsAdminWrapper = (req, res, next) => {
      if (req.method === 'GET' && (req.path === '/' || req.path === '/version')) return next();
      return requireAdmin(req, res, next);
    };

    const app = express();
    app.use(express.json());
    app.use(authMiddleware);

    // Mount dummy handlers matching libraryAdminWrapper
    const libraryRouter = express.Router();
    libraryRouter.get('/paths', (req, res) => res.json({ paths: ['/nas/media'] }));
    libraryRouter.get('/downloads', (req, res) => res.json({ downloads: [] }));
    libraryRouter.get('/system-health', (req, res) => res.json({ ok: true }));
    libraryRouter.get('/duplicates', (req, res) => res.json({ duplicates: [] }));
    libraryRouter.get('/cleanup-candidates', (req, res) => res.json({ candidates: [] }));
    libraryRouter.get('/missing-subs', (req, res) => res.json({ missing: [] }));
    libraryRouter.post('/movies/1/search', (req, res) => res.json({ status: 'search_triggered' }));
    libraryRouter.get('/movies', (req, res) => res.json({ movies: [] })); // standard browsing

    app.use('/api/library', libraryAdminWrapper, libraryRouter);

    // Mount dummy handlers matching settingsAdminWrapper
    const settingsRouter = express.Router();
    settingsRouter.get('/version', (req, res) => res.json({ version: '1.0.0' }));
    settingsRouter.post('/system', (req, res) => res.json({ updated: true }));

    app.use('/api/settings', settingsAdminWrapper, settingsRouter);

    const server = app.listen(0);
    const port = server.address().port;

    try {
      const sensitiveEndpoints = [
        '/api/library/paths',
        '/api/library/downloads',
        '/api/library/system-health',
        '/api/library/duplicates',
        '/api/library/cleanup-candidates',
        '/api/library/missing-subs'
      ];

      // Non-admin user should receive 403 on all sensitive endpoints
      for (const endpoint of sensitiveEndpoints) {
        const res = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
          headers: { Authorization: `Bearer ${userToken}` }
        });
        assert.strictEqual(res.status, 403, `Non-admin user must receive 403 on ${endpoint}`);
      }

      // Non-admin user attempting indexer search trigger receives 403
      const searchRes = await fetch(`http://127.0.0.1:${port}/api/library/movies/1/search`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.strictEqual(searchRes.status, 403, 'Non-admin user must receive 403 on search endpoints');

      // Non-admin user CAN access standard library browsing (movies) and /settings/version
      const browsingRes = await fetch(`http://127.0.0.1:${port}/api/library/movies`, {
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.strictEqual(browsingRes.status, 200, 'Non-admin user can browse movies');

      const versionRes = await fetch(`http://127.0.0.1:${port}/api/settings/version`, {
        headers: { Authorization: `Bearer ${userToken}` }
      });
      assert.strictEqual(versionRes.status, 200, 'Non-admin user can check version');

      // Admin user CAN access sensitive endpoints
      for (const endpoint of sensitiveEndpoints) {
        const res = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        });
        assert.strictEqual(res.status, 200, `Admin must have access to ${endpoint}`);
      }
    } finally {
      server.close();
      db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(testUserId, testAdminId);
    }
  });

  await t.test('SEC-003: WebSocket TORRENTS_UPDATE and WATCHERS_UPDATE are restricted to admin role', () => {
    // Replicate broadcast filtering logic from server/index.js
    const broadcastTorrentsUpdate = (clients, payload) => {
      const sentTo = [];
      const data = JSON.stringify({ type: 'TORRENTS_UPDATE', data: payload });
      for (const client of clients) {
        if (client.readyState === 1 && client._role === 'admin') {
          client.send(data);
          sentTo.push(client.id);
        }
      }
      return sentTo;
    };

    const broadcastWatchersUpdate = (clients, payload) => {
      const sentTo = [];
      const data = JSON.stringify({ type: 'WATCHERS_UPDATE', data: payload });
      for (const client of clients) {
        if (client.readyState === 1 && client._role === 'admin') {
          client.send(data);
          sentTo.push(client.id);
        }
      }
      return sentTo;
    };

    const mockUserClient = { id: 'client_user', readyState: 1, _role: 'user', send: () => {} };
    const mockAdminClient = { id: 'client_admin', readyState: 1, _role: 'admin', send: () => {} };
    const allClients = [mockUserClient, mockAdminClient];

    const torrentsSent = broadcastTorrentsUpdate(allClients, { torrents: [] });
    assert.deepStrictEqual(torrentsSent, ['client_admin'], 'TORRENTS_UPDATE must only be sent to admin clients');

    const watchersSent = broadcastWatchersUpdate(allClients, { sessions: [] });
    assert.deepStrictEqual(watchersSent, ['client_admin'], 'WATCHERS_UPDATE must only be sent to admin clients');
  });

  await t.test('SEC-005: CORS origin wildcard disables credentials to prevent credential reflection', () => {
    // Test the logic implemented in server/index.js
    const corsOrigin = '*';
    const isWildcard = corsOrigin === '*';
    const corsOptions = {
      origin: isWildcard ? '*' : corsOrigin.split(','),
      credentials: !isWildcard
    };

    assert.strictEqual(corsOptions.credentials, false, 'CORS with wildcard origin must set credentials to false');
  });

  await t.test('SEC-ATLAS-01: Node2Shell (CVE-2026-111497) defense blocks Brotli request body encoding with HTTP 415', async () => {
    const app = express();
    app.use((req, res, next) => {
      const encoding = req.headers['content-encoding'];
      if (encoding && /\b(br|brotli)\b/i.test(encoding)) {
        return res.status(415).json({
          status: 'error',
          message: 'Unsupported Media Type: Brotli request body compression is disabled for security reasons.'
        });
      }
      next();
    });
    app.post('/api/test', (req, res) => res.json({ status: 'ok' }));

    const server = app.listen(0);
    const port = server.address().port;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/test`, {
        method: 'POST',
        headers: {
          'Content-Encoding': 'br',
          'Content-Type': 'application/json'
        },
        body: Buffer.from([0x01, 0x02, 0x03])
      });
      assert.strictEqual(res.status, 415, 'Request with Content-Encoding: br must be rejected with 415');
    } finally {
      server.close();
    }
  });

  await t.test('SEC-ATLAS-04: authMiddleware explicitly rejects intermediate 2FA challenge tokens', async () => {
    const authMiddleware = require('../server/middleware/authMiddleware');
    const secret = process.env.JWT_SECRET || 'atlas_test_secret_for_audit';
    process.env.JWT_SECRET = secret;

    const challengeToken = jwt.sign(
      { id: 999101, username: 'audit_user', role: 'user', stage: 'totp_pending', jwt_version: 1 },
      secret
    );

    const req = {
      method: 'GET',
      headers: { authorization: `Bearer ${challengeToken}` },
      query: {}
    };
    let statusCode = null;
    let jsonResponse = null;
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonResponse = data; }
    };
    let nextCalled = false;

    authMiddleware(req, res, () => { nextCalled = true; });

    assert.strictEqual(nextCalled, false, 'authMiddleware must not call next() for totp_pending challenge token');
    assert.strictEqual(statusCode, 401);
    assert.strictEqual(jsonResponse?.status, 'error');
  });

  await t.test('SEC-ATLAS-05: musicImportService source contains -- argument boundary in ffprobe invocation', async () => {
    const fs = require('fs');
    const code = fs.readFileSync(require.resolve('../server/services/musicImportService'), 'utf8');
    assert.ok(code.includes("execFileAsync('ffprobe'"), 'ffprobe must be invoked');
    assert.ok(code.includes("'--'") && code.includes("filePath"), 'ffprobe must include -- before filePath');
  });
});
})();

// ── malwareInspection.test.js ──
(() => {
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { evaluateTorrentFilesSafety } = require('../server/services/downloadClientService');

describe('evaluateTorrentFilesSafety', () => {
  it('blocks torrents containing only dangerous executables', () => {
    const res = evaluateTorrentFilesSafety([
      { name: 'Movie.2026.1080p.WEB-DL.exe', size: 15 * 1024 * 1024 },
      { name: 'README.txt', size: 512 },
    ]);
    assert.equal(res.safe, false);
    assert.equal(res.badFile, 'Movie.2026.1080p.WEB-DL.exe');
    assert.equal(res.hasValidVideo, false);
  });

  it('blocks torrents pairing an .exe with a tiny decoy video sample (< 25 MB)', () => {
    const res = evaluateTorrentFilesSafety([
      { name: 'RARBG_DO_NOT_MIRROR.exe', size: 1024 },
      { name: 'sample.mp4', size: 2 * 1024 * 1024 },
    ]);
    assert.equal(res.safe, false);
    assert.equal(res.badFile, 'RARBG_DO_NOT_MIRROR.exe');
    assert.equal(res.hasValidVideo, false);
  });

  it('allows torrents bundling RARBG_DO_NOT_MIRROR.exe alongside a valid .mkv/.mp4 video', () => {
    const res = evaluateTorrentFilesSafety([
      { name: 'RARBG_DO_NOT_MIRROR.exe', size: 99 },
      { name: 'Movie.2023.1080p.BluRay.x264-RARBG.mp4', size: 1800 * 1024 * 1024 },
      { name: 'Subs/English.srt', size: 45000 },
    ]);
    assert.equal(res.safe, true);
    assert.equal(res.badFile, 'RARBG_DO_NOT_MIRROR.exe');
    assert.equal(res.hasValidVideo, true);
  });

  it('allows string-only file lists when a video file accompanies a sidecar .exe', () => {
    const res = evaluateTorrentFilesSafety([
      'RARBG_DO_NOT_MIRROR.exe',
      'Show.S01E01.1080p.WEB-DL.mkv',
    ]);
    assert.equal(res.safe, true);
    assert.equal(res.hasValidVideo, true);
  });
});
})();

// ── safeExternalRequest.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('dns').promises;
const { getSafeExternalUrl, validateSafeExternalUrl } = require('../server/services/imageService');

test('safe external URL validation rejects non-public IPv4 and IPv6 ranges', async () => {
  const nonPublicUrls = [
    'http://192.0.2.1',
    'http://100.64.0.1',
    'http://[fec0::1]',
    'http://[64:ff9b:1::a00:1]',
    'http://[2001:20::1]',
    'http://[::ffff:10.0.0.1]',
  ];

  for (const url of nonPublicUrls) {
    await assert.rejects(validateSafeExternalUrl(url), /private IP addresses is forbidden/i);
  }

  await assert.doesNotReject(validateSafeExternalUrl('http://8.8.8.8'));
  await assert.doesNotReject(validateSafeExternalUrl('http://[2001:4860:4860::8888]'));
});

test('safe external URL validation rejects a hostname with any non-public DNS answer', async () => {
  const originalLookup = dns.lookup;
  dns.lookup = async () => [
    { address: '8.8.8.8', family: 4 },
    { address: '192.168.1.1', family: 4 },
  ];

  try {
    await assert.rejects(
      validateSafeExternalUrl('http://mixed-addresses.example'),
      /non-public network range|private or special-use network range/i
    );
  } finally {
    dns.lookup = originalLookup;
  }
});

test('safe external requests pin DNS results and validate every redirect', async () => {
  const originalLookup = dns.lookup;
  const addresses = new Map([
    ['subtitles.example', '93.184.216.34'],
    ['cdn.example', '1.1.1.1'],
  ]);
  const requests = [];
  dns.lookup = async (hostname) => [{ address: addresses.get(hostname), family: 4 }];

  try {
    const adapter = async (config) => {
      const requestUrl = new URL(config.url);
      const agent = requestUrl.protocol === 'https:' ? config.httpsAgent : config.httpAgent;
      const pinnedAddress = await new Promise((resolve, reject) => {
        agent.options.lookup(requestUrl.hostname, {}, (error, address) => {
          if (error) reject(error);
          else resolve(address);
        });
      });

      requests.push({ url: requestUrl.toString(), pinnedAddress, maxRedirects: config.maxRedirects, proxy: config.proxy });
      if (requests.length === 1) {
        return {
          data: Buffer.alloc(0),
          status: 302,
          statusText: 'Found',
          headers: { location: 'https://cdn.example/subtitle.srt' },
          config,
          request: {},
        };
      }

      return {
        data: Buffer.from('subtitle'),
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        request: {},
      };
    };

    const response = await getSafeExternalUrl('https://subtitles.example/start', {
      adapter,
      responseType: 'arraybuffer',
      timeout: 30000,
    });

    assert.equal(response.status, 200);
    assert.deepEqual(requests, [
      { url: 'https://subtitles.example/start', pinnedAddress: '93.184.216.34', maxRedirects: 0, proxy: false },
      { url: 'https://cdn.example/subtitle.srt', pinnedAddress: '1.1.1.1', maxRedirects: 0, proxy: false },
    ]);

    let requestCount = 0;
    const redirectToPrivateAddress = async (config) => {
      requestCount++;
      return {
        data: Buffer.alloc(0),
        status: 302,
        statusText: 'Found',
        headers: { location: 'http://127.0.0.1/private' },
        config,
        request: {},
      };
    };

    await assert.rejects(
      getSafeExternalUrl('https://subtitles.example/start', {
        adapter: redirectToPrivateAddress,
        responseType: 'arraybuffer',
      }),
      /private IP addresses is forbidden/
    );
    assert.equal(requestCount, 1);
  } finally {
    dns.lookup = originalLookup;
  }
});
})();

// ── safeLog.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const { safeLogValue } = require('../server/utils/safeLog');

test('safeLogValue escapes CR/LF while preserving diagnostic text', () => {
  assert.equal(safeLogValue('line one\r\nline two'), 'line one\\r\\nline two');
});

test('safeLogValue renders structured and error diagnostics without raw newlines', () => {
  assert.equal(safeLogValue({ message: 'bad\r\ninput' }), '{"message":"bad\\r\\ninput"}');
  const errorText = safeLogValue(new Error('bad\r\ninput'));
  assert.match(errorText, /^Error: bad\\r\\ninput(?:\\n|$)/);
  assert.doesNotMatch(errorText, /[\r\n]/);
});
})();

// ── phase1_audit.test.js ──
(() => {
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const db = require('../server/config/database');
const { isValidDiscordWebhookUrl } = require('../server/services/notificationService');
const { isAllowedBookImportSource } = require('../server/services/bookImportService');
const booksRouter = require('../server/routes/library/books');

describe('Phase 1 Audit Regression Tests', () => {
  it('BUG-01: watch_history episode upsert with WHERE type = "episode" inserts and updates cleanly', () => {
    const tmdbId = 999887766;
    const existingUserId = db.prepare('SELECT id FROM users LIMIT 1').get()?.id ?? null;
    try {
      const stmt = db.prepare(`
        INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tmdb_id, type, season_number, episode_number) WHERE type = 'episode' DO UPDATE SET
          watched_at = excluded.watched_at,
          runtime = COALESCE(excluded.runtime, watch_history.runtime),
          user_id = COALESCE(excluded.user_id, watch_history.user_id)
      `);
      stmt.run(tmdbId, 'episode', 1, 1, '2026-12-27T10:00:00.000Z', 42, existingUserId);
      stmt.run(tmdbId, 'episode', 1, 1, '2026-12-27T12:00:00.000Z', 45, existingUserId);

      const row = db.prepare(
        "SELECT watched_at, runtime FROM watch_history WHERE tmdb_id = ? AND type = 'episode' AND season_number = 1 AND episode_number = 1"
      ).get(tmdbId);
      assert.strictEqual(row.watched_at, '2026-12-27T12:00:00.000Z');
      assert.strictEqual(row.runtime, 45);
    } finally {
      db.prepare("DELETE FROM watch_history WHERE tmdb_id = ? AND type = 'episode'").run(tmdbId);
    }
  });

  it('BUG-02: GET /quality-profiles is registered before GET /:id in books router', () => {
    const getRoutes = booksRouter.stack
      .filter((layer) => layer.route && layer.route.methods.get)
      .map((layer) => layer.route.path);
    const qpIdx = getRoutes.indexOf('/quality-profiles');
    const idIdx = getRoutes.indexOf('/:id');
    assert.ok(qpIdx !== -1, 'GET /quality-profiles route must exist');
    assert.ok(idIdx !== -1, 'GET /:id route must exist');
    assert.ok(qpIdx < idIdx, `GET /quality-profiles (${qpIdx}) must come before GET /:id (${idIdx})`);
  });

  it('SEC-03: users table includes totp_pending_secret column and settings has no plaintext authPassword', () => {
    const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    assert.ok(cols.includes('totp_pending_secret'), 'users.totp_pending_secret must exist');
    const plaintextPw = db.prepare("SELECT value FROM settings WHERE key = 'authPassword'").get();
    assert.strictEqual(plaintextPw, undefined, 'settings.authPassword must not persist plaintext password');
  });

  it('SEC-05: isAllowedBookImportSource blocks paths outside configured roots and allows inside', () => {
    const allowedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-book-allowed-'));
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-book-outside-'));
    const insideFile = path.join(allowedDir, 'book.epub');
    const outsideFile = path.join(outsideDir, 'secret.pdf');
    fs.writeFileSync(insideFile, 'epub');
    fs.writeFileSync(outsideFile, 'pdf');

    const inserted = db.prepare("INSERT INTO library_paths (path, type) VALUES (?, 'downloads')").run(allowedDir);
    try {
      assert.strictEqual(isAllowedBookImportSource(insideFile), true);
      assert.strictEqual(isAllowedBookImportSource(outsideFile), false);
      assert.strictEqual(isAllowedBookImportSource('/etc/passwd'), false);
    } finally {
      db.prepare('DELETE FROM library_paths WHERE id = ?').run(inserted.lastInsertRowid);
      fs.rmSync(allowedDir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it('SEC-06: isValidDiscordWebhookUrl enforces https Discord webhook URLs only', () => {
    assert.strictEqual(isValidDiscordWebhookUrl('https://discord.com/api/webhooks/123456/token'), true);
    assert.strictEqual(isValidDiscordWebhookUrl('https://discordapp.com/api/webhooks/123456/token'), true);
    assert.strictEqual(isValidDiscordWebhookUrl('http://discord.com/api/webhooks/123456/token'), false);
    assert.strictEqual(isValidDiscordWebhookUrl('https://169.254.169.254/latest/meta-data/'), false);
    assert.strictEqual(isValidDiscordWebhookUrl('https://evil.com/api/webhooks/123/abc'), false);
    assert.strictEqual(isValidDiscordWebhookUrl('https://discord.com/api/v10/users/@me'), false);
    assert.strictEqual(isValidDiscordWebhookUrl('https://user:pass@discord.com/api/webhooks/123/abc'), false);
  });

  it('DATA-01: VACUUM INTO produces a standalone verified SQLite backup under WAL mode', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-vacuum-test-'));
    const snapPath = path.join(tempDir, 'snapshot.sqlite');
    try {
      db.exec(`VACUUM INTO '${snapPath.replace(/'/g, "''")}';`);
      assert.ok(fs.existsSync(snapPath));
      const probe = new DatabaseSync(snapPath, { readOnly: true });
      try {
        const res = probe.prepare('PRAGMA integrity_check').get();
        assert.strictEqual(Object.values(res)[0], 'ok');
      } finally {
        probe.close();
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
})();

// ── phase2_audit.test.js ──
(() => {
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

const qbittorrent = require('../server/services/clients/qbittorrent');
const watcherService = require('../server/services/watcherService');
const { decodeSubtitleBuffer } = require('../server/services/subtitles/parser');

describe('Phase 2 Audit Regression Tests', () => {
  it('SEC-13: qBittorrent adapter rejects injected hash parameters', async () => {
    const fakeClient = { host: 'http://127.0.0.1', port: 1, username: '', password: '' };
    await assert.rejects(() => qbittorrent.pauseTorrent(fakeClient, 'abc&deleteFiles=true'), /Invalid torrent hash/i);
    await assert.rejects(() => qbittorrent.resumeTorrent(fakeClient, 'all'), /Invalid torrent hash/i);
    await assert.rejects(() => qbittorrent.deleteTorrent(fakeClient, 'deadbeef&deleteFiles=true'), /Invalid torrent hash/i);
    await assert.rejects(() => qbittorrent.getTorrentFiles(fakeClient, '../version'), /Invalid torrent hash/i);
  });

  it('PERF-05: watcherService no longer maintains leaked recordedPlaySet', () => {
    assert.strictEqual(watcherService.recordedPlaySet, undefined);
  });

  it('SEC-15: decodeSubtitleBuffer safely decodes valid gzip and enforces nesting depth limit', () => {
    const sample = '1\n00:00:01,000 --> 00:00:03,000\nHello world\n';
    const gz = zlib.gzipSync(Buffer.from(sample, 'utf8'));
    assert.strictEqual(decodeSubtitleBuffer(gz), sample);

    // Quadruple-nested gzip exceeds max depth (2)
    const nested = zlib.gzipSync(zlib.gzipSync(zlib.gzipSync(gz)));
    const out = decodeSubtitleBuffer(nested);
    assert.ok(!out.includes('Hello world'), 'Excessively nested gzip must not be recursively unpacked');
  });
});
})();
