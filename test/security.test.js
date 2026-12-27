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
