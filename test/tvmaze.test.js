const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const db = require('../server/config/database');
const tvmazeService = require('../server/services/tvmazeService');
const {
  formatAirstampToLocalDate,
  formatAirstampToLocalTime,
} = require('../server/utils/airDate');

describe('airDate airstamp localization', () => {
  it('converts US Sunday 20:00 EST airstamp to Monday 02:00 in Europe/Amsterdam', () => {
    // 2026-12-06 20:00 EST (UTC-5) = 2026-12-07T01:00:00Z
    const airstamp = '2026-12-07T01:00:00.000Z';
    assert.equal(formatAirstampToLocalDate(airstamp, 'Europe/Amsterdam'), '2026-12-07');
    assert.equal(formatAirstampToLocalTime(airstamp, 'Europe/Amsterdam'), '02:00');

    assert.equal(formatAirstampToLocalDate(airstamp, 'America/New_York'), '2026-12-06');
    assert.equal(formatAirstampToLocalTime(airstamp, 'America/New_York'), '20:00');
  });

  it('formats midnight as 00:xx rather than 24:xx', () => {
    const airstamp = '2026-12-06T23:15:00.000Z'; // 00:15 CET in Europe/Amsterdam
    assert.equal(formatAirstampToLocalDate(airstamp, 'Europe/Amsterdam'), '2026-12-07');
    assert.equal(formatAirstampToLocalTime(airstamp, 'Europe/Amsterdam'), '00:15');
  });

  it('returns null when airstamp is null or invalid', () => {
    assert.equal(formatAirstampToLocalDate(null, 'Europe/Amsterdam'), null);
    assert.equal(formatAirstampToLocalTime(null, 'Europe/Amsterdam'), null);
    assert.equal(formatAirstampToLocalDate('not-a-date', 'Europe/Amsterdam'), null);
  });
});

describe('tvmazeService', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    tvmazeService.clearCache();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    tvmazeService.clearCache();
  });

  it('normalizes ISO airstamps with timezone offsets to UTC ISO strings', () => {
    assert.equal(
      tvmazeService.normalizeAirstamp('2026-12-06T20:00:00-05:00'),
      '2026-12-07T01:00:00.000Z'
    );
    assert.equal(tvmazeService.normalizeAirstamp(null), null);
    assert.equal(tvmazeService.normalizeAirstamp('invalid'), null);
  });

  it('resolves a show via IMDb lookup first', async () => {
    const requestedUrls = [];
    global.fetch = async (url) => {
      requestedUrls.push(String(url));
      return new Response(JSON.stringify({ id: 9876, name: 'Nocturne' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const show = await tvmazeService.resolveShow({ imdb_id: 'tt1234567', title: 'Nocturne', year: 2026 });
    assert.equal(show.id, 9876);
    assert.match(requestedUrls[0], /\/lookup\/shows\?imdb=tt1234567/);
  });

  it('falls back to title and year search when external IDs are absent', async () => {
    global.fetch = async () =>
      new Response(
        JSON.stringify([
          { score: 0.9, show: { id: 101, name: 'Dragon Ball Super', premiered: '2015-07-05' } },
          { score: 0.8, show: { id: 202, name: 'Dragon Ball Super', premiered: '2026-10-04' } },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const show = await tvmazeService.resolveShow({ title: 'Dragon Ball Super', year: 2026 });
    assert.equal(show.id, 202);
  });

  it('caches episode lists in memory for 1 hour', async () => {
    let fetchCalls = 0;
    global.fetch = async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify([{ id: 1, season: 1, number: 1, airstamp: '2026-12-06T20:00:00-05:00' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const first = await tvmazeService.getShowEpisodes(555);
    const second = await tvmazeService.getShowEpisodes(555);
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.equal(fetchCalls, 1);
  });

  it('syncs tvmaze_id and episode airstamps into SQLite', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('/search/shows')) {
        return new Response(
          JSON.stringify([{ score: 1.0, show: { id: 4242, name: 'TVMaze Sync Test', premiered: '2026-01-01' } }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).includes('/shows/4242/episodes')) {
        return new Response(
          JSON.stringify([
            { id: 10, season: 1, number: 1, airdate: '2026-12-06', airtime: '20:00', airstamp: '2026-12-06T20:00:00-05:00' },
            { id: 11, season: 1, number: 2, airdate: '2026-12-04', airtime: '', airstamp: '2026-12-04T12:00:00+00:00' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const showInsert = db.prepare(`
      INSERT INTO shows (tmdb_id, title, year, status)
      VALUES (?, ?, ?, 'monitored')
    `).run(9999991, 'TVMaze Sync Test', 2026);
    const showId = Number(showInsert.lastInsertRowid);

    try {
      db.prepare(`
        INSERT INTO episodes (show_id, season_number, episode_number, title, status, air_date, airstamp, monitored)
        VALUES (?, 1, 1, 'Ep 1', 'monitored', '2026-12-06', NULL, 1),
               (?, 1, 2, 'Ep 2', 'monitored', '2026-12-13', '2026-12-13T12:00:00.000Z', 1)
      `).run(showId, showId);

      const res = await tvmazeService.syncShowEpisodes(showId);
      assert.equal(res.tvmazeId, 4242);
      assert.equal(res.updated, 2);

      const showRow = db.prepare('SELECT tvmaze_id FROM shows WHERE id = ?').get(showId);
      assert.equal(showRow.tvmaze_id, 4242);

      const ep1 = db.prepare('SELECT airstamp FROM episodes WHERE show_id = ? AND season_number = 1 AND episode_number = 1').get(showId);
      const ep2 = db.prepare('SELECT airstamp, air_date FROM episodes WHERE show_id = ? AND season_number = 1 AND episode_number = 2').get(showId);
      assert.equal(ep1.airstamp, '2026-12-07T01:00:00.000Z');
      assert.equal(ep2.airstamp, null);
      assert.equal(ep2.air_date, '2026-12-04');
    } finally {
      db.prepare('DELETE FROM episodes WHERE show_id = ?').run(showId);
      db.prepare('DELETE FROM shows WHERE id = ?').run(showId);
    }
  });

  it('skips overwriting air_date/airstamp when TVMaze season numbering diverges by >45 days (e.g. Lupin)', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('/shows/7777/episodes')) {
        return {
          ok: true,
          status: 200,
          json: async () => ([
            { season: 2, number: 1, airdate: '2021-06-11', airtime: '', airstamp: '2021-06-11T12:00:00+00:00' },
            { season: 2, number: 2, airdate: '2023-10-06', airtime: '08:00', airstamp: '2023-10-06T08:00:00+00:00' },
          ]),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const showInsert = db.prepare(`
      INSERT INTO shows (tmdb_id, tvmaze_id, title, year, status)
      VALUES (?, ?, ?, ?, 'monitored')
    `).run(9999992, 7777, 'TVMaze Split Season Test', 2021);
    const showId = Number(showInsert.lastInsertRowid);

    try {
      db.prepare(`
        INSERT INTO episodes (show_id, season_number, episode_number, title, status, air_date, airstamp, monitored)
        VALUES (?, 2, 1, 'Ep 1', 'monitored', '2023-10-05', NULL, 1),
               (?, 2, 2, 'Ep 2', 'monitored', '2023-10-05', NULL, 1)
      `).run(showId, showId);

      const res = await tvmazeService.syncShowEpisodes(showId);
      assert.equal(res.updated, 1);

      const ep1 = db.prepare('SELECT air_date, airstamp FROM episodes WHERE show_id = ? AND season_number = 2 AND episode_number = 1').get(showId);
      const ep2 = db.prepare('SELECT air_date, airstamp FROM episodes WHERE show_id = ? AND season_number = 2 AND episode_number = 2').get(showId);
      assert.equal(ep1.air_date, '2023-10-05');
      assert.equal(ep1.airstamp, null);
      assert.equal(ep2.air_date, '2023-10-06');
      assert.equal(ep2.airstamp, '2023-10-06T08:00:00.000Z');
    } finally {
      db.prepare('DELETE FROM episodes WHERE show_id = ?').run(showId);
      db.prepare('DELETE FROM shows WHERE id = ?').run(showId);
    }
  });

  it('resolveSplitSeasonEpisodes remaps TMDB merged seasons onto TVMaze split seasons (e.g. Lupin)', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('/shows/50701/episodes')) {
        return {
          ok: true,
          status: 200,
          json: async () => ([
            { season: 1, number: 1, name: 'Ch 1', airdate: '2021-01-08', airtime: '', runtime: 47 },
            { season: 1, number: 2, name: 'Ch 2', airdate: '2021-01-08', airtime: '', runtime: 47 },
            { season: 2, number: 1, name: 'Ch 3', airdate: '2021-06-11', airtime: '', runtime: 45 },
            { season: 3, number: 1, name: 'Ch 4', airdate: '2023-10-05', airtime: '', runtime: 46 },
          ]),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const tmdbEpisodes = [
      { season_number: 1, episode_number: 1, name: 'Chapter 1', overview: 'O1', air_date: '2021-01-08', runtime: 47 },
      { season_number: 1, episode_number: 2, name: 'Chapter 2', overview: 'O2', air_date: '2021-01-08', runtime: 47 },
      { season_number: 1, episode_number: 3, name: 'Chapter 3', overview: 'O3', air_date: '2021-06-11', runtime: 45 },
      { season_number: 2, episode_number: 1, name: 'Chapter 4', overview: 'O4', air_date: '2023-10-05', runtime: 46 },
    ];

    const res = await tvmazeService.resolveSplitSeasonEpisodes(
      { title: 'Lupin', tvmaze_id: 50701 },
      tmdbEpisodes,
      2
    );

    assert.equal(res.usedTvmazeStructure, true);
    assert.deepStrictEqual(
      res.episodes.map(e => ({ s: e.season_number, e: e.episode_number, name: e.name, overview: e.overview })),
      [
        { s: 1, e: 1, name: 'Chapter 1', overview: 'O1' },
        { s: 1, e: 2, name: 'Chapter 2', overview: 'O2' },
        { s: 2, e: 1, name: 'Chapter 3', overview: 'O3' },
        { s: 3, e: 1, name: 'Chapter 4', overview: 'O4' },
      ]
    );
  });
});
