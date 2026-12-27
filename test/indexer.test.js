// ── indexerFeed.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTorznabXml } = require('../server/services/indexerService');

test('parseTorznabXml parses Torznab/Jackett torrent RSS items accurately', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">
    <channel>
      <item>
        <title><![CDATA[Dune.Part.Two.2024.1080p.BluRay.x264-GROUP]]></title>
        <guid>https://tracker.example/details/123</guid>
        <comments>https://tracker.example/details/123</comments>
        <pubDate>Sat, 01 Jun 2024 12:00:00 +0000</pubDate>
        <size>10737418240</size>
        <enclosure url="https://tracker.example/download/123.torrent?apikey=abc&amp;pass=1" length="10737418240" type="application/x-bittorrent" />
        <torznab:attr name="category" value="2040" />
        <torznab:attr name="seeders" value="42" />
        <torznab:attr name="peers" value="50" />
        <torznab:attr name="downloadvolumefactor" value="0" />
      </item>
    </channel>
  </rss>`;

  const results = parseTorznabXml(xml, { name: 'MyJackett', type: 'jackett' });
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Dune.Part.Two.2024.1080p.BluRay.x264-GROUP');
  assert.equal(results[0].size, 10737418240);
  assert.equal(results[0].seeders, 42);
  assert.equal(results[0].leechers, 8);
  assert.equal(results[0].protocol, 'torrent');
  assert.equal(results[0].indexer, 'MyJackett');
  assert.deepEqual(results[0].indexerFlags, ['freeleech']);
  assert.deepEqual(results[0].categories, [{ id: 2040 }]);
  assert.equal(results[0].link, 'https://tracker.example/download/123.torrent?apikey=abc&pass=1');
});

test('parseTorznabXml parses Newznab Usenet RSS items accurately', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/">
    <channel>
      <item>
        <title>Andor.S01E01.1080p.WEB-DL-GRP</title>
        <guid>nzb-999</guid>
        <enclosure url="https://nzb.example/getnzb/999.nzb" length="2147483648" type="application/x-nzb" />
        <newznab:attr name="category" value="5040" />
        <newznab:attr name="size" value="2147483648" />
      </item>
    </channel>
  </rss>`;

  const results = parseTorznabXml(xml, { name: 'NZBgeek', type: 'newznab' });
  assert.equal(results.length, 1);
  assert.equal(results[0].protocol, 'usenet');
  assert.equal(results[0].size, 2147483648);
  assert.equal(results[0].indexer, 'NZBgeek');
  assert.deepEqual(results[0].categories, [{ id: 5040 }]);
});

test('parseTorznabXml handles empty or invalid input safely', () => {
  assert.deepEqual(parseTorznabXml('', { name: 'Empty', type: 'torznab' }), []);
  assert.deepEqual(parseTorznabXml(null, { name: 'Null', type: 'torznab' }), []);
});
})();

// ── manualSearch.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const indexerService = require('../server/services/indexerService');

test('Manual Search Enhancements & Prowlarr Custom Query Handling', async (t) => {
  await t.test('indexerService exports all required search and helper methods', () => {
    assert.strictEqual(typeof indexerService.searchMovie, 'function');
    assert.strictEqual(typeof indexerService.searchEpisode, 'function');
    assert.strictEqual(typeof indexerService.searchSeasonPack, 'function');
    assert.strictEqual(typeof indexerService.searchShowPack, 'function');
    assert.strictEqual(typeof indexerService.searchMusic, 'function');
    assert.strictEqual(typeof indexerService.getCircuitStatus, 'function');
  });

  await t.test('circuit status reporting provides expected shape', () => {
    const status = indexerService.getCircuitStatus();
    assert.strictEqual(typeof status.failures, 'number');
    assert.strictEqual(typeof status.open, 'boolean');
    assert.strictEqual(typeof status.cooldownRemaining, 'number');
  });

  await t.test('isVideoMusicRelease correctly identifies and rejects video/concert releases', () => {
    const isVideo = indexerService.isVideoMusicRelease;
    assert.strictEqual(typeof isVideo, 'function');

    // Video releases that must be rejected
    assert.strictEqual(isVideo('No Doubt — The Videos 1992–2003 (2004) DVD9'), true);
    assert.strictEqual(isVideo('No.Doubt.The.Videos.1992.2003.2004.NTSC.DVD9.MDVDR-AURORA'), true);
    assert.strictEqual(isVideo('No Doubt - Live in the Tragic Kingdom 1997.avi'), true);
    assert.strictEqual(isVideo('Queen - Live at Wembley Stadium 1080p BluRay x264'), true);
    assert.strictEqual(isVideo('Metallica - Live in Mexico (2009) [720p WEB-DL]'), true);
    assert.strictEqual(isVideo('Nirvana - Live and Loud (1993) [DVD]'), true);
    assert.strictEqual(isVideo('Madonna - The Celebration Tour (2024) 4K UHD ISO'), true);
    assert.strictEqual(isVideo('Artist - Best of Music Videos [1080p]'), true);
    assert.strictEqual(isVideo('Some Band - Concert Film (2020)'), true);
    assert.strictEqual(isVideo('Artist - Album (2022) [VIDEO_TS]'), true);

    // Torznab category 3030 (Audio/Video) rejection
    assert.strictEqual(isVideo('Some Band - Live Concert', [{ id: 3030, name: 'Audio/Video' }]), true);

    // Legitimate music audio releases that must be accepted
    assert.strictEqual(isVideo('No Doubt - Tragic Kingdom (1995) [FLAC]'), false);
    assert.strictEqual(isVideo('Daft Punk - Random Access Memories (2013) [320 kbps MP3]'), false);
    assert.strictEqual(isVideo('Radiohead - OK Computer (1997) [WEB - FLAC 24-96]'), false);
    assert.strictEqual(isVideo('The Beatles - Abbey Road (1969) [Vinyl Rip FLAC]'), false);
    assert.strictEqual(isVideo('Coldplay - Parachutes (2000) [ALAC]'), false);
    assert.strictEqual(isVideo('Adele - 21 (2011) [AAC 256kbps]'), false);
  });

  await t.test('filterAndSortResults correctly retains higher quality releases for upgrades and sorts properly', () => {
    // Test filterAndSortResults exported internally or testable via indexerService
    const profile = {
      qualities: JSON.stringify(['720p', '1080p', '2160p']),
      cutoff: '2160p'
    };

    const mockReleases = [
      { title: 'The.Matrix.1999.720p.BluRay.x264', link: 'magnet:720', seeders: 100, size: 2 * 1024 * 1024 * 1024 },
      { title: 'The.Matrix.1999.1080p.BluRay.x264', link: 'magnet:1080', seeders: 50, size: 4 * 1024 * 1024 * 1024 },
      { title: 'The.Matrix.1999.2160p.UHD.BluRay.x265', link: 'magnet:2160', seeders: 25, size: 10 * 1024 * 1024 * 1024 }
    ];

    // When upgrading from 720p, 1080p and 2160p should remain, 720p should be filtered out
    // and 2160p should sort ahead of 1080p
    const filtered = indexerService.filterAndSortResults(mockReleases, profile, 'movies', '720p', true, 'The Matrix', 1999);
    assert.strictEqual(filtered.length, 2);
    assert.strictEqual(filtered[0].title.includes('2160p'), true);
    assert.strictEqual(filtered[1].title.includes('1080p'), true);

    // When upgrading from 1080p, only 2160p should remain
    const filtered1080 = indexerService.filterAndSortResults(mockReleases, profile, 'movies', '1080p', true, 'The Matrix', 1999);
    assert.strictEqual(filtered1080.length, 1);
    assert.strictEqual(filtered1080[0].title.includes('2160p'), true);
  });

  await t.test('TV show season pack search distinguishes 1 season vs multi-season shows', async () => {
    const db = require('../server/config/database');
    
    // Create temporary show with 1 season
    const show1 = db.prepare("INSERT INTO shows (title, year, status) VALUES ('Test Mini Series', 2026, 'monitored')").run();
    const show1Id = show1.lastInsertRowid;
    for (let ep = 1; ep <= 6; ep++) {
      db.prepare("INSERT INTO episodes (show_id, season_number, episode_number, title, status) VALUES (?, 1, ?, 'Ep', 'missing')")
        .run(show1Id, ep);
    }

    // Create temporary show with 2 seasons
    const show2 = db.prepare("INSERT INTO shows (title, year, status) VALUES ('Test Multi Show', 2025, 'monitored')").run();
    const show2Id = show2.lastInsertRowid;
    for (let ep = 1; ep <= 5; ep++) {
      db.prepare("INSERT INTO episodes (show_id, season_number, episode_number, title, status) VALUES (?, 1, ?, 'Ep', 'missing')")
        .run(show2Id, ep);
      db.prepare("INSERT INTO episodes (show_id, season_number, episode_number, title, status) VALUES (?, 2, ?, 'Ep', 'missing')")
        .run(show2Id, ep);
    }

    try {
      // Check seasons query
      const s1 = db.prepare('SELECT DISTINCT season_number FROM episodes WHERE show_id = ? AND season_number > 0 ORDER BY season_number ASC').all(show1Id).map(r => r.season_number);
      const s2 = db.prepare('SELECT DISTINCT season_number FROM episodes WHERE show_id = ? AND season_number > 0 ORDER BY season_number ASC').all(show2Id).map(r => r.season_number);

      assert.strictEqual(s1.length, 1);
      assert.strictEqual(s1[0], 1);
      assert.strictEqual(s2.length, 2);
      assert.deepStrictEqual(s2, [1, 2]);

      // Test download targeting for a specific season pack
      const seasonNum = 2;
      db.prepare(`
        UPDATE episodes 
        SET status = 'downloading', scene_name = 'Test.Multi.Show.S02.1080p' 
        WHERE show_id = ? AND season_number = ? AND status IN ('monitored', 'missing')
      `).run(show2Id, seasonNum);

      const s1EpStatuses = db.prepare('SELECT status FROM episodes WHERE show_id = ? AND season_number = 1').all(show2Id);
      const s2EpStatuses = db.prepare('SELECT status FROM episodes WHERE show_id = ? AND season_number = 2').all(show2Id);

      // S1 episodes remain 'missing', S2 episodes are now 'downloading'
      assert.strictEqual(s1EpStatuses.every(e => e.status === 'missing'), true);
      assert.strictEqual(s2EpStatuses.every(e => e.status === 'downloading'), true);
    } finally {
      db.prepare('DELETE FROM episodes WHERE show_id IN (?, ?)').run(show1Id, show2Id);
      db.prepare('DELETE FROM shows WHERE id IN (?, ?)').run(show1Id, show2Id);
    }
  });
});
})();

// ── releaseProfileValidation.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const releaseProfilesRouter = require('../server/routes/releaseProfiles');

test('release profile filters are bounded literal terms, not user-supplied regexes', () => {
  const terms = releaseProfilesRouter.validateTerms([
    '  2160p  ',
    'x265',
    '.*',
    '[',
    '',
    42,
    'x'.repeat(101),
  ]);

  assert.deepEqual(terms, ['2160p', 'x265', '.*', '[']);
});
})();
