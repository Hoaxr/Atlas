const express = require('express');
const router = express.Router();
const db = require('../config/database');
const { localizeAirDate, getAirDateShiftSql } = require('../utils/airDate');
const tmdbService = require('../services/tmdbService');
const watcherService = require('../services/watcherService');
const { runWithConcurrency } = require('../utils/concurrency');

// Helper to fallback to average runtimes if null
const MOVIE_AVG = 100;
const EPISODE_AVG = 45;

// ── Stats cache — avoids ~10 DB queries (+ possible TMDB fetch) per request ──
let _statsCache = null; // { full, stats }
let _statsCacheTimestamp = 0;
const STATS_CACHE_TTL = 60_000; // 60 seconds

const invalidateStatsCache = () => { _statsCache = null; _statsCacheTimestamp = 0; };

const invalidateSimklWatchingCache = () => {
  try {
    require('../services/simklService').invalidateWatchingShowsCache();
  } catch {
    // ignore
  }
};

const parseEpisodeCode = (value) => {
  const m = String(value || '').toUpperCase().match(/S(\d{1,2})E(\d{1,4})/);
  return m ? { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) } : null;
};

const _simklSeasonCache = new Map();
const SIMKL_SEASON_CACHE_TTL = 30 * 60_000;
const MAX_SIMKL_SEASON_CACHE = 300;

const getSeasonEpisodesCached = async (tmdbId, seasonNumber) => {
  const key = `${tmdbId}:${seasonNumber}`;
  const cached = _simklSeasonCache.get(key);
  if (cached && Date.now() - cached.timestamp < SIMKL_SEASON_CACHE_TTL) return cached.episodes;
  const season = await tmdbService.getSeasonById(tmdbId, seasonNumber);
  const episodes = Array.isArray(season?.episodes) ? season.episodes : [];
  if (episodes.length > 0) {
    const now = Date.now();
    _simklSeasonCache.set(key, { episodes, timestamp: now });
    if (_simklSeasonCache.size > MAX_SIMKL_SEASON_CACHE) {
      for (const [k, v] of _simklSeasonCache) {
        if (now - v.timestamp >= SIMKL_SEASON_CACHE_TTL) _simklSeasonCache.delete(k);
      }
      while (_simklSeasonCache.size > MAX_SIMKL_SEASON_CACHE) {
        _simklSeasonCache.delete(_simklSeasonCache.keys().next().value);
      }
    }
  }
  return episodes;
};

const getLocalWatchedEpisodeMap = () => {
  const rows = db.prepare(`
    SELECT DISTINCT tmdb_id, season_number, episode_number
    FROM watch_history
    WHERE type = 'episode' AND season_number IS NOT NULL AND episode_number IS NOT NULL
  `).all();
  const map = new Map();
  for (const row of rows) {
    const key = String(row.tmdb_id);
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(`${row.season_number}:${row.episode_number}`);
  }
  return map;
};

const getDismissedEpisodeKeys = () => {
  const rows = db.prepare('SELECT tmdb_id, season_number, episode_number FROM tracker_dismissed_episodes').all();
  return new Set(rows.map((r) => `${r.tmdb_id}:${r.season_number}:${r.episode_number}`));
};

const dismissSimklEpisode = (tmdbId, seasonNumber, episodeNumber) => {
  db.prepare(`
    INSERT INTO tracker_dismissed_episodes (tmdb_id, season_number, episode_number, dismissed_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(tmdb_id, season_number, episode_number) DO UPDATE SET dismissed_at = CURRENT_TIMESTAMP
  `).run(tmdbId, seasonNumber, episodeNumber);
};

const undismissEpisode = (tmdbId, seasonNumber, episodeNumber) => {
  db.prepare('DELETE FROM tracker_dismissed_episodes WHERE tmdb_id = ? AND season_number = ? AND episode_number = ?')
    .run(tmdbId, seasonNumber, episodeNumber);
};

const getSimklWatchedCount = (item, localWatched) =>
  Math.max(item.watchedEpisodesCount || 0, localWatched ? localWatched.size : 0);

const getSimklWatchedSet = (item, localWatched) => {
  const watchedSet = new Set(localWatched || []);
  for (const season of item.seasons || []) {
    for (const ep of season.episodes || []) {
      watchedSet.add(`${season.number}:${ep.number}`);
    }
  }
  return watchedSet;
};

const resolveSimklNextStart = (item, watchedSet) => {
  const next = parseEpisodeCode(item.nextToWatch);
  if (next) return next;
  const last = parseEpisodeCode(item.lastWatched);
  if (last) return { season: last.season, episode: last.episode + 1 };
  let maxSeason = 1;
  let maxEpisode = 0;
  for (const key of watchedSet) {
    const [s, e] = key.split(':').map(Number);
    if (s > maxSeason || (s === maxSeason && e > maxEpisode)) {
      maxSeason = s;
      maxEpisode = e;
    }
  }
  return { season: maxSeason, episode: maxEpisode + 1 };
};

const getShowSeasonEntries = (show) =>
  (show.seasons || [])
    .filter((s) => s.season_number > 0)
    .sort((a, b) => a.season_number - b.season_number);

const getSimklWatchingCandidates = async (localEpisodes, localWatchedByTmdb, predicate) => {
  let simklService;
  try {
    simklService = require('../services/simklService');
  } catch {
    return [];
  }
  const watching = await simklService.getWatchingShows();
  if (!watching.length) return [];
  const represented = new Set(localEpisodes.map((ep) => String(ep.tmdb_id)));
  return watching.filter((item) => {
    const tmdbId = String(item.tmdbId || '');
    if (!item.tmdbId || represented.has(tmdbId)) return false;
    const localWatched = localWatchedByTmdb.get(tmdbId);
    const watchedCount = getSimklWatchedCount(item, localWatched);
    if (watchedCount <= 0) return false;
    return predicate(item, watchedCount);
  });
};

// Build Up Next cards for shows in Simkl's "watching" list that the local
// library-based query does not already cover (e.g. shows not added to Atlas).
const buildSimklUpNextEpisodes = async (localEpisodes) => {
  const localWatchedByTmdb = getLocalWatchedEpisodeMap();
  const dismissedKeys = getDismissedEpisodeKeys();
  const today = new Date().toLocaleDateString('en-CA');
  const candidates = await getSimklWatchingCandidates(localEpisodes, localWatchedByTmdb, (item, watchedCount) => {
    if ((item.totalEpisodesCount || 0) <= 0) return true;
    const airedTotal = Math.max(0, item.totalEpisodesCount - (item.notAiredEpisodesCount || 0));
    return watchedCount < airedTotal || Boolean(parseEpisodeCode(item.nextToWatch));
  });

  const items = [];
  await runWithConcurrency(candidates, 4, async (item) => {
    try {
      const tmdbId = Number(item.tmdbId);
      const show = await tmdbService.getShowById(tmdbId);
      if (!show) return;

      const seasonEntries = getShowSeasonEntries(show);
      if (seasonEntries.length === 0) return;

      const watchedSet = getSimklWatchedSet(item, localWatchedByTmdb.get(String(item.tmdbId)));
      const start = resolveSimklNextStart(item, watchedSet);

      // Require an exact season match so mismatched Simkl/TMDB numbering
      // (e.g. a season Simkl has but TMDB lists as empty) doesn't resolve to a
      // different season's episode.
      const startIdx = seasonEntries.findIndex((s) => s.season_number === start.season);
      if (startIdx === -1) return;

      let foundEpisode = null;
      let foundSeasonNumber = null;
      let foundSeasonEpisodes = [];
      for (let i = startIdx; i < seasonEntries.length && !foundEpisode; i++) {
        const seasonNumber = seasonEntries[i].season_number;
        const episodes = await getSeasonEpisodesCached(tmdbId, seasonNumber);
        if (!episodes.length) {
          if (i === startIdx) return;
          continue;
        }
        const sorted = [...episodes].sort((a, b) => a.episode_number - b.episode_number);
        for (const ep of sorted) {
          if (seasonNumber === start.season && ep.episode_number < start.episode) continue;
          if (!ep.air_date || ep.air_date > today) continue;
          if (watchedSet.has(`${seasonNumber}:${ep.episode_number}`)) continue;
          foundEpisode = ep;
          foundSeasonNumber = seasonNumber;
          foundSeasonEpisodes = sorted;
          break;
        }
      }
      if (!foundEpisode) return;
      if (dismissedKeys.has(`${tmdbId}:${foundSeasonNumber}:${foundEpisode.episode_number}`)) return;

      const watchedCount = watchedSet.size;
      const hasTotal = (item.totalEpisodesCount || 0) > 0;
      const airedTotal = hasTotal ? Math.max(0, item.totalEpisodesCount - (item.notAiredEpisodesCount || 0)) : null;
      const totalEpisodes = airedTotal !== null ? Math.max(airedTotal, watchedCount + 1) : watchedCount + 1;
      const episodesLeft = Math.max(1, totalEpisodes - watchedCount);
      const runtime = foundEpisode.runtime || item.runtime || show.episode_run_time?.[0] || EPISODE_AVG;
      const maxEpisodeNumber = foundSeasonEpisodes.length > 0
        ? Math.max(...foundSeasonEpisodes.map((e) => e.episode_number))
        : foundEpisode.episode_number;
      const isFinale = foundEpisode.episode_number === maxEpisodeNumber;
      const maxSeasonNumber = Math.max(...seasonEntries.map((s) => s.season_number));
      const isSeriesFinale = isFinale
        && foundSeasonNumber === maxSeasonNumber
        && ['Ended', 'Canceled'].includes(show.status);

      items.push({
        episode_id: `simkl-${item.tmdbId}-s${foundSeasonNumber}e${foundEpisode.episode_number}`,
        show_id: null,
        season_number: foundSeasonNumber,
        episode_number: foundEpisode.episode_number,
        episode_title: foundEpisode.name || '',
        runtime,
        watch_progress: 0,
        tmdb_id: tmdbId,
        show_title: show.name || item.title,
        poster_path: show.poster_path || null,
        backdrop_path: show.backdrop_path || show.poster_path || null,
        episodes_left: episodesLeft,
        total_time_left: episodesLeft * runtime,
        watched_episodes: watchedCount,
        total_episodes: totalEpisodes,
        is_finale: isFinale ? 1 : 0,
        is_premiere: foundSeasonNumber === 1 && foundEpisode.episode_number === 1 && watchedCount === 0 ? 1 : 0,
        is_series_finale: isSeriesFinale ? 1 : 0,
        tmdb_status: show.status || '',
        simkl_only: true
      });
    } catch (err) {
      console.error(`[Tracker] Failed building Simkl up-next item for TMDB ${item.tmdbId}:`, err.message);
    }
  });

  return items;
};

// Build upcoming-episode cards (Next Up / this week) for Simkl watching shows
// that the local library query doesn't already include.
const buildSimklThisWeekEpisodes = async (localEpisodes, fromStr, toStr) => {
  const localWatchedByTmdb = getLocalWatchedEpisodeMap();
  const candidates = await getSimklWatchingCandidates(localEpisodes, localWatchedByTmdb, (item, watchedCount) => {
    if ((item.totalEpisodesCount || 0) <= 0) return true;
    return watchedCount < item.totalEpisodesCount;
  });

  const items = [];
  await runWithConcurrency(candidates, 4, async (item) => {
    try {
      const tmdbId = Number(item.tmdbId);
      const show = await tmdbService.getShowById(tmdbId);
      if (!show) return;

      const seasonEntries = getShowSeasonEntries(show);
      if (seasonEntries.length === 0) return;

      const watchedSet = getSimklWatchedSet(item, localWatchedByTmdb.get(String(item.tmdbId)));
      const start = resolveSimklNextStart(item, watchedSet);
      const startIdx = seasonEntries.findIndex((s) => s.season_number === start.season);
      if (startIdx === -1) return;

      const network = show.networks?.[0]?.name || null;
      const originCountry = Array.isArray(show.origin_country)
        ? show.origin_country.join(',')
        : (show.origin_country || null);

      let done = false;
      for (let i = startIdx; i < seasonEntries.length && !done; i++) {
        const seasonNumber = seasonEntries[i].season_number;
        const episodes = await getSeasonEpisodesCached(tmdbId, seasonNumber);
        if (!episodes.length) {
          if (i === startIdx) return;
          continue;
        }
        const sorted = [...episodes].sort((a, b) => a.episode_number - b.episode_number);
        for (const ep of sorted) {
          if (seasonNumber === start.season && ep.episode_number < start.episode) continue;
          if (!ep.air_date) continue;
          if (ep.air_date > toStr) {
            done = true;
            break;
          }
          if (ep.air_date < fromStr) continue;
          if (watchedSet.has(`${seasonNumber}:${ep.episode_number}`)) continue;
          items.push({
            episode_id: `simkl-${item.tmdbId}-s${seasonNumber}e${ep.episode_number}`,
            show_id: null,
            season_number: seasonNumber,
            episode_number: ep.episode_number,
            episode_title: ep.name || '',
            runtime: ep.runtime || item.runtime || show.episode_run_time?.[0] || EPISODE_AVG,
            air_date: ep.air_date,
            tmdb_id: tmdbId,
            show_title: show.name || item.title,
            poster_path: show.poster_path || null,
            backdrop_path: show.backdrop_path || show.poster_path || null,
            network,
            origin_country: originCountry,
            simkl_only: true
          });
        }
      }
    } catch (err) {
      console.error(`[Tracker] Failed building Simkl next-up episode for TMDB ${item.tmdbId}:`, err.message);
    }
  });

  return items;
};

const fetchNowWatching = async () => {
  try {
    const activeSessions = await watcherService.getAllSessions();
    const userSession = activeSessions.find(s => watcherService.shouldTrackUser(s.user));
    if (!userSession) return null;
    return {
      id: userSession.id,
      title: userSession.title,
      type: userSession.type,
      user: userSession.user,
      player: userSession.player || userSession.product || 'Media Player',
      platform: userSession.platform,
      server: userSession.server,
      state: userSession.state || 'playing',
      progress: Math.round(userSession.progress || 0),
      timeOffset: userSession.timeOffset,
      timeTotal: userSession.timeTotal,
      poster: userSession.poster,
      tmdb_id: userSession.tmdb_id,
      media_id: userSession.media_id,
      quality: userSession.quality,
      eta: userSession.eta
    };
  } catch (e) {
    console.error('[Tracker] Error fetching active watcher sessions:', e.message);
    return null;
  }
};

router.get('/stats', async (req, res) => {
  const full = req.query.full === '1';
  const isAdmin = req.user?.role === 'admin';
  try {
    if (_statsCache && _statsCache.full === full && Date.now() - _statsCacheTimestamp < STATS_CACHE_TTL) {
      const freshNowWatching = isAdmin ? await fetchNowWatching() : null;
      return res.json({ success: true, stats: { ..._statsCache.stats, now_watching: freshNowWatching } });
    }

    // 1. Movies stats — deduplicate per tmdb_id so re-watches don't inflate the runtime sum
    const movieStats = db.prepare(`
      SELECT
        COUNT(*) as count,
        SUM(COALESCE(runtime, ?)) as total_minutes
      FROM (
        SELECT
          w.tmdb_id,
          COALESCE(MAX(w.runtime), m.runtime) as runtime
        FROM watch_history w
        LEFT JOIN movies m ON w.tmdb_id = m.tmdb_id
        WHERE w.type = 'movie'
        GROUP BY w.tmdb_id
      )
    `).get(MOVIE_AVG);

    // This month movies
    const thisMonthMovies = db.prepare(`
      SELECT COUNT(DISTINCT tmdb_id) as count
      FROM watch_history
      WHERE type = 'movie' AND strftime('%Y-%m', watched_at) = strftime('%Y-%m', 'now')
    `).get();

    // 2. Episodes stats — deduplicate watch_history rows per unique episode to avoid
    //    double-counting when the same episode has multiple history entries (e.g. Simkl
    //    sync + manual mark).
    const episodeStats = db.prepare(`
      SELECT
        COUNT(*) as count,
        COUNT(DISTINCT tmdb_id) as shows_count,
        SUM(COALESCE(runtime, ?)) as total_minutes
      FROM (
        SELECT
          w.tmdb_id, w.season_number, w.episode_number,
          COALESCE(w.runtime, e.runtime, s.runtime) as runtime
        FROM (
          SELECT tmdb_id, season_number, episode_number,
                 MAX(runtime) as runtime
          FROM watch_history
          WHERE type = 'episode'
          GROUP BY tmdb_id, season_number, episode_number
        ) w
        LEFT JOIN shows s ON w.tmdb_id = s.tmdb_id
        LEFT JOIN episodes e ON s.id = e.show_id AND w.season_number = e.season_number AND w.episode_number = e.episode_number
      )
    `).get(EPISODE_AVG);

    // This month episodes
    const thisMonthEpisodes = db.prepare(`
      SELECT COUNT(*) as count, SUM(
        COALESCE(w.runtime, e.runtime, s.runtime, ?)
      ) as minutes
      FROM watch_history w
      LEFT JOIN shows s ON w.tmdb_id = s.tmdb_id
      LEFT JOIN episodes e ON s.id = e.show_id
        AND w.season_number = e.season_number AND w.episode_number = e.episode_number
      WHERE w.type = 'episode' AND strftime('%Y-%m', w.watched_at) = strftime('%Y-%m', 'now')
    `).get(EPISODE_AVG);

    // 3. Completed Series & Finished Seasons
    const completedShows = db.prepare(`
      SELECT COUNT(*) as count FROM shows WHERE watched = 1
    `).get() || { count: 0 };

    const finishedSeasonsFromLibrary = db.prepare(`
      SELECT COUNT(*) as count FROM (
        SELECT show_id, season_number
        FROM episodes
        WHERE season_number > 0
          AND (air_date IS NULL OR date(air_date) <= date('now'))
        GROUP BY show_id, season_number
        HAVING COUNT(*) > 0 AND SUM(CASE WHEN watched = 1 THEN 1 ELSE 0 END) = COUNT(*)
      )
    `).get() || { count: 0 };

    const finishedSeasons = {
      count: finishedSeasonsFromLibrary.count
    };

    // Live Active Watching Session for Tracked User
    const nowWatching = await fetchNowWatching();

    // 4. Currently Watching Hero Item (Most recent watched or active progress)
    const currentlyRow = db.prepare(`
      SELECT 
        w.tmdb_id, w.type, w.season_number, w.episode_number, w.watched_at, w.runtime as history_runtime,
        m.id as movie_id, m.title as movie_title, m.poster_path as movie_poster, m.runtime as movie_runtime,
        s.id as show_id, s.title as show_title, s.poster_path as show_poster,
        e.title as episode_title, e.runtime as ep_runtime, e.watch_progress
      FROM watch_history w
      LEFT JOIN shows s ON (w.type = 'episode' OR w.type = 'show') AND w.tmdb_id = s.tmdb_id
      LEFT JOIN episodes e ON w.type = 'episode' AND s.id = e.show_id AND w.season_number = e.season_number AND w.episode_number = e.episode_number
      LEFT JOIN movies m ON w.type = 'movie' AND w.tmdb_id = m.tmdb_id
      ORDER BY w.watched_at DESC
      LIMIT 1
    `).get();

    let currentlyWatching = null;
    if (currentlyRow) {
      let title = currentlyRow.type === 'movie' ? currentlyRow.movie_title : currentlyRow.show_title;
      let poster = currentlyRow.type === 'movie' ? currentlyRow.movie_poster : currentlyRow.show_poster;
      let tmdbRuntime = null;

      if ((!title || !poster || (currentlyRow.type === 'movie' && !currentlyRow.movie_runtime && !currentlyRow.history_runtime)) && currentlyRow.tmdb_id) {
        try {
          const details = currentlyRow.type === 'movie' 
            ? await tmdbService.getMovieById(currentlyRow.tmdb_id) 
            : await tmdbService.getShowById(currentlyRow.tmdb_id);
          if (!title) title = details?.name || details?.title;
          if (!poster) poster = details?.poster_path;
          tmdbRuntime = details?.runtime;
        } catch (e) {
          console.error('[Tracker] Failed resolving TMDB item for currently watching:', e);
        }
      }

      const itemRuntime = currentlyRow.type === 'movie'
        ? (currentlyRow.history_runtime || currentlyRow.movie_runtime || tmdbRuntime || MOVIE_AVG)
        : (currentlyRow.history_runtime || currentlyRow.ep_runtime || EPISODE_AVG);

      currentlyWatching = {
        tmdb_id: currentlyRow.tmdb_id,
        movie_id: currentlyRow.movie_id,
        show_id: currentlyRow.show_id,
        title: title || `${currentlyRow.type === 'movie' ? 'Movie' : 'Show'} ${currentlyRow.tmdb_id}`,
        backdrop: poster,
        poster: poster,
        type: currentlyRow.type,
        season: currentlyRow.season_number,
        episode: currentlyRow.episode_number,
        episode_title: currentlyRow.episode_title,
        runtime: itemRuntime,
        progress: currentlyRow.watch_progress > 0 ? currentlyRow.watch_progress : 100
      };
    }

    // 5. Streaks (Current & Longest)
    const activeDates = db.prepare(`
      SELECT DISTINCT date(watched_at) as watch_date
      FROM watch_history
      WHERE watched_at IS NOT NULL
      ORDER BY watch_date DESC
    `).all().map(r => r.watch_date);

    let currentStreak = 0;
    let longestStreak = 0;

    if (activeDates.length > 0) {
      const today = new Date().toLocaleDateString('en-CA');
      const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA');

      let checkDate = new Date();
      if (!activeDates.includes(today) && activeDates.includes(yesterday)) {
        checkDate = new Date(Date.now() - 86400000);
      }

      let tempStreak = 0;
      const dateSet = new Set(activeDates);
      const curr = new Date(checkDate);

      while (dateSet.has(curr.toLocaleDateString('en-CA'))) {
        tempStreak++;
        curr.setDate(curr.getDate() - 1);
      }
      currentStreak = tempStreak;

      // Longest streak calculation
      let maxS = 0;
      let currS = 0;
      let prevD = null;

      const sortedDatesAsc = [...activeDates].sort();
      for (const dStr of sortedDatesAsc) {
        const d = new Date(dStr);
        if (!prevD) {
          currS = 1;
        } else {
          const diffDays = Math.round((d - prevD) / 86400000);
          if (diffDays === 1) {
            currS++;
          } else if (diffDays > 1) {
            currS = 1;
          }
        }
        if (currS > maxS) maxS = currS;
        prevD = d;
      }
      longestStreak = maxS;
    }

    // 6-11. Heavy analytics — only computed for full fetches (?full=1)
    let weeklyActivity = [];
    let genreBreakdown = [];
    let habits = { night_owl_pct: 0, weekend_pct: 0, longest_binge: null, top_genre: null };
    let records = { longest_movie: null, longest_series: null };
    let achievements = [];

    if (req.query.full === '1') {
      // Weekly Activity Graph Data (Last 7 Days)
      weeklyActivity = db.prepare(`
        SELECT
          strftime('%w', w.watched_at) as day_index,
          strftime('%Y-%m-%d', w.watched_at) as date_str,
          COUNT(*) as items_count,
          ROUND(SUM(
            COALESCE(
              w.runtime,
              CASE w.type
                WHEN 'movie' THEN m.runtime
                WHEN 'episode' THEN e.runtime
              END,
              CASE w.type WHEN 'movie' THEN ? ELSE ? END
            )
          ) / 60.0, 1) as hours
        FROM watch_history w
        LEFT JOIN movies m ON w.type = 'movie' AND w.tmdb_id = m.tmdb_id
        LEFT JOIN shows s ON w.type = 'episode' AND w.tmdb_id = s.tmdb_id
        LEFT JOIN episodes e ON w.type = 'episode' AND s.id = e.show_id
          AND w.season_number = e.season_number AND w.episode_number = e.episode_number
        WHERE w.watched_at >= date('now', '-6 days')
        GROUP BY date_str
        ORDER BY date_str ASC
      `).all(MOVIE_AVG, EPISODE_AVG);

      // Genre Breakdown
      const movieGenres = db.prepare(`SELECT genres FROM movies WHERE watched = 1 AND genres IS NOT NULL AND genres != ''`).all();
      const showGenres = db.prepare(`SELECT genres FROM shows WHERE watched = 1 AND genres IS NOT NULL AND genres != ''`).all();

      const genreCounts = {};
      let totalGenreHits = 0;
      [...movieGenres, ...showGenres].forEach(row => {
        let list;
        try {
          if (row.genres.startsWith('[')) list = JSON.parse(row.genres);
          else list = row.genres.split(',').map(g => g.trim());
        } catch {
          list = row.genres.split(',').map(g => g.trim());
        }
        list.filter(Boolean).forEach(g => {
          genreCounts[g] = (genreCounts[g] || 0) + 1;
          totalGenreHits++;
        });
      });

      genreBreakdown = Object.entries(genreCounts)
        .map(([name, count]) => ({
          name,
          count,
          percentage: totalGenreHits > 0 ? Math.round((count / totalGenreHits) * 100) : 0
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);

      // Viewing Habits (Spotify Wrapped style)
      const nightOwlRow = db.prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN CAST(strftime('%H', watched_at) AS INTEGER) >= 20 OR CAST(strftime('%H', watched_at) AS INTEGER) < 4 THEN 1 ELSE 0 END) as night_count
        FROM watch_history
      `).get();
      const nightOwlPct = nightOwlRow && nightOwlRow.total > 0 ? Math.round((nightOwlRow.night_count / nightOwlRow.total) * 100) : 0;

      const weekendRow = db.prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN strftime('%w', watched_at) IN ('0', '6') THEN 1 ELSE 0 END) as weekend_count
        FROM watch_history
      `).get();
      const weekendPct = weekendRow && weekendRow.total > 0 ? Math.round((weekendRow.weekend_count / weekendRow.total) * 100) : 0;

      const longestBingeRow = db.prepare(`
        SELECT date(w.watched_at) as d, COUNT(*) as ep_count, SUM(
          COALESCE(w.runtime, e.runtime, ?)
        ) as total_min
        FROM watch_history w
        LEFT JOIN shows s ON w.tmdb_id = s.tmdb_id
        LEFT JOIN episodes e ON s.id = e.show_id
          AND w.season_number = e.season_number AND w.episode_number = e.episode_number
        WHERE w.type = 'episode'
        GROUP BY d
        ORDER BY ep_count DESC
        LIMIT 1
      `).get(EPISODE_AVG);

      // Personal Records
      const longestMovie = db.prepare(`SELECT title, runtime FROM movies WHERE runtime IS NOT NULL ORDER BY runtime DESC LIMIT 1`).get();
      const longestShow = db.prepare(`
        SELECT s.title, COUNT(e.id) as ep_count, SUM(e.runtime) as total_runtime
        FROM shows s JOIN episodes e ON s.id = e.show_id
        GROUP BY s.id ORDER BY ep_count DESC LIMIT 1
      `).get();

      habits = {
        night_owl_pct: nightOwlPct,
        weekend_pct: weekendPct,
        longest_binge: longestBingeRow ? { episodes: longestBingeRow.ep_count, hours: (longestBingeRow.total_min / 60).toFixed(1) } : null,
        top_genre: genreBreakdown[0]?.name || null
      };

      records = {
        longest_movie: longestMovie || null,
        longest_series: longestShow || null
      };

      // Achievements
      achievements = [
        { id: 'movie_lover', title: 'Movie Lover', desc: 'Watch 100+ movies', icon: '🍿', unlocked: movieStats.count >= 100, progress: Math.min(100, Math.round((movieStats.count / 100) * 100)) },
        { id: 'series_addict', title: 'Series Addict', desc: 'Watch 1,000+ episodes', icon: '📺', unlocked: episodeStats.count >= 1000, progress: Math.min(100, Math.round((episodeStats.count / 1000) * 100)) },
        { id: 'weekend_warrior', title: 'Weekend Warrior', desc: 'High weekend viewing ratio', icon: '⚔️', unlocked: weekendPct >= 50, progress: weekendPct },
        { id: 'night_owl', title: 'Night Owl', desc: 'Watch >70% of content after 8 PM', icon: '🦉', unlocked: nightOwlPct >= 70, progress: nightOwlPct },
        { id: 'marathoner', title: 'Marathoner', desc: 'Binge 8+ episodes in a single day', icon: '🏃', unlocked: (longestBingeRow?.ep_count || 0) >= 8, progress: Math.min(100, Math.round(((longestBingeRow?.ep_count || 0) / 8) * 100)) }
      ];
    }

    // Simkl integration: if Simkl is linked, augment total watch time & counts
    let simklStats = null;
    const simklTokenRow = db.prepare("SELECT value FROM settings WHERE key = 'simklAccessToken'").get();
    const simklClientIdRow = db.prepare("SELECT value FROM settings WHERE key = 'simklClientId'").get();
    const simklConnected = !!(simklTokenRow?.value && simklClientIdRow?.value);

    if (simklConnected) {
      try {
        const simklService = require('../services/simklService');
        simklStats = await simklService.getUserStats();
        if (simklStats?.error) simklStats = null;
      } catch (e) {
        console.warn('[Tracker] Failed to fetch Simkl stats:', e.message);
      }
    }

    const localTotalMinutes = (movieStats.total_minutes || 0) + (episodeStats.total_minutes || 0);
    const simklTotalMinutes = simklStats?.totalMinutes || 0;
    const totalMinutes = Math.max(localTotalMinutes, simklTotalMinutes);
    const totalHours = Math.round(totalMinutes / 60);

    const effectiveMovieCount = Math.max(movieStats.count, simklStats?.movies?.watched || 0);
    const effectiveEpisodeCount = Math.max(episodeStats.count, simklStats?.episodes?.watched || 0);
    const effectiveShowCount = Math.max(episodeStats.shows_count || 0, simklStats?.shows?.watched || 0);

    const stats = {
      movies: {
        count: effectiveMovieCount,
        minutes: Math.max(movieStats.total_minutes || 0, simklStats?.movies?.minutes || 0),
        this_month: thisMonthMovies.count || 0
      },
      episodes: {
        count: effectiveEpisodeCount,
        minutes: Math.max(episodeStats.total_minutes || 0, simklStats?.episodes?.minutes || 0),
        this_month: thisMonthEpisodes.count || 0
      },
      shows: { count: effectiveShowCount },
      completed_shows: Math.max(completedShows.count, simklStats?.shows?.watched || 0),
      finished_seasons: finishedSeasons.count,
      total_minutes: totalMinutes,
      total_hours: totalHours,
      total_days: (totalMinutes / 60 / 24).toFixed(1),
      this_month_hours: Math.round(((thisMonthEpisodes.minutes || 0) + (thisMonthMovies.count * 100)) / 60),
      streaks: { current: currentStreak, longest: longestStreak },
      habits,
      records,
      weekly_activity: weeklyActivity,
      genre_breakdown: genreBreakdown,
      achievements,
      currently_watching: currentlyWatching,
      now_watching: nowWatching,
      simkl_connected: simklConnected,
      simkl_username: simklStats?.username || null
    };

    _statsCache = { full, stats: { ...stats, now_watching: null } };
    _statsCacheTimestamp = Date.now();

    res.json({ success: true, stats: { ...stats, now_watching: isAdmin ? nowWatching : null } });
  } catch (error) {
    console.error('[Tracker] /stats error:', error);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

router.get('/history', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 50;
    const offset = parseInt(req.query.offset, 10) || 0;
    const isAdmin = req.user?.role === 'admin';
    const whereClause = isAdmin ? '' : 'WHERE w.user_id = ?';
    const params = isAdmin ? [limit, offset] : [req.user?.id ?? -1, limit, offset];

    const history = db.prepare(`
      SELECT 
        w.id as history_id, w.tmdb_id, w.type, w.season_number, w.episode_number, w.watched_at, w.runtime as history_runtime,
        m.id as movie_id, m.title as movie_title, m.poster_path as movie_poster, m.runtime as movie_runtime,
        s.id as show_id, s.title as show_title, s.poster_path as show_poster,
        e.title as episode_title, e.runtime as ep_runtime
      FROM watch_history w
      LEFT JOIN movies m ON (w.type = 'movie') AND w.tmdb_id = m.tmdb_id
      LEFT JOIN shows s ON (w.type = 'episode' OR w.type = 'show') AND w.tmdb_id = s.tmdb_id
      LEFT JOIN episodes e ON w.type = 'episode' AND s.id = e.show_id AND w.season_number = e.season_number AND w.episode_number = e.episode_number
      ${whereClause}
      ORDER BY w.watched_at DESC
      LIMIT ? OFFSET ?
    `).all(...params);

    // Resolve missing titles/posters asynchronously for external watch history items with request-level deduplication
    const tmdbService = require('../services/tmdbService');
    const tmdbCache = new Map();
    const getCachedTmdb = (type, tmdbId) => {
      const key = `${type}:${tmdbId}`;
      if (tmdbCache.has(key)) return tmdbCache.get(key);
      const promise = (async () => {
        try {
          if (type === 'movie') {
            return await tmdbService.getMovieById(tmdbId);
          } else {
            return await tmdbService.getShowById(tmdbId);
          }
        } catch {
          return null;
        }
      })();
      tmdbCache.set(key, promise);
      return promise;
    };

    const enrichedHistory = await Promise.all(history.map(async (item) => {
      const isMovie = item.type === 'movie';
      if ((isMovie && !item.movie_title) || (!isMovie && !item.show_title)) {
        const tmdbData = await getCachedTmdb(isMovie ? 'movie' : 'show', item.tmdb_id);
        if (tmdbData) {
          if (isMovie) {
            item.movie_title = tmdbData.title;
            item.movie_poster = tmdbData.poster_path;
          } else {
            item.show_title = tmdbData.name || tmdbData.title;
            item.show_poster = tmdbData.poster_path;
          }
        }
      }
      return item;
    }));

    res.json({ success: true, history: enrichedHistory });
  } catch (error) {
    console.error('[Tracker] /history error:', error);
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});

router.get('/up-next', async (req, res) => {
  try {
    // 1. Unwatched movies in library that have been started (watch_progress > 0)
    const movies = db.prepare(`
      SELECT id, tmdb_id, title, poster_path, overview, release_date, runtime, watch_progress
      FROM movies 
      WHERE watched = 0 AND status = 'downloaded' AND watch_progress > 0
      ORDER BY added_at DESC
      LIMIT 10
    `).all();

    // 2. Next unwatched episodes for started shows in library (watched > 0 or watch_progress > 0).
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
          COALESCE(
          NULLIF(e.runtime, 0),
          NULLIF(s.runtime, 0),
          (SELECT ROUND(AVG(ep_r.runtime)) FROM episodes ep_r WHERE ep_r.show_id = s.id AND ep_r.runtime > 0)
        ) as runtime,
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
      RemainingCount AS (
        SELECT 
          sf.episode_id,
          sf.show_id,
          sf.season_number,
          COUNT(*) as episodes_left,
          SUM(COALESCE(NULLIF(e2.runtime, 0), NULLIF(s.runtime, 0), ?)) as total_time_left
        FROM ShowFirstUnwatched sf
        JOIN episodes e2 ON e2.show_id = sf.show_id 
        JOIN shows s ON e2.show_id = s.id
        WHERE (
            (e2.season_number = sf.season_number AND e2.episode_number >= sf.episode_number)
            OR (e2.season_number > sf.season_number)
          )
          AND e2.watched = 0 
          AND (
            e2.status = 'downloaded' OR e2.watch_progress > 0 OR (
              e2.air_date IS NOT NULL AND 
              ${getAirDateShiftSql('e2.air_date')} < date('now', 'localtime') AND 
              ((e2.status IN ('monitored', 'missing') AND e2.monitored = 1) OR e2.show_id IN (SELECT show_id FROM episodes WHERE watched = 1))
            )
          )
        GROUP BY sf.episode_id, sf.show_id, sf.season_number
      ),
      WatchedCount AS (
        SELECT show_id, COUNT(*) as watched_episodes
        FROM episodes
        WHERE season_number > 0 AND watched = 1
        GROUP BY show_id
      ),
      SeasonMax AS (
        SELECT show_id, season_number, MAX(episode_number) as max_ep
        FROM episodes 
        GROUP BY show_id, season_number
      ),
      ShowMax AS (
        SELECT show_id, MAX(season_number) as max_season
        FROM episodes 
        GROUP BY show_id
      ),
      TotalCount AS (
        -- Count only episodes that are actually watchable (aired or downloaded or already watched)
        -- so unaired placeholders don't create phantom progress in the bar
        SELECT e.show_id, COUNT(*) as total_episodes
        FROM episodes e
        JOIN shows s ON e.show_id = s.id
        WHERE e.season_number > 0
          AND (e.watched = 1 OR e.status = 'downloaded' OR (e.air_date IS NOT NULL AND ${getAirDateShiftSql('e.air_date')} < date('now', 'localtime')))
        GROUP BY e.show_id
      )
      SELECT 
        sf.episode_id,
        sf.show_id,
        sf.season_number,
        sf.episode_number,
        sf.episode_title,
        sf.runtime,
        sf.watch_progress,
        sf.tmdb_id,
        sf.show_title,
        sf.poster_path,
        COALESCE(rc.episodes_left, 0) as episodes_left,
        COALESCE(rc.total_time_left, 0) as total_time_left,
        COALESCE(wc.watched_episodes, 0) as watched_episodes,
        tc.total_episodes,
        CASE WHEN sm.max_ep = sf.episode_number THEN 1 ELSE 0 END as is_finale,
        CASE WHEN sf.season_number = 1 AND sf.episode_number = 1 
              AND COALESCE(wc.watched_episodes, 0) = 0 THEN 1 ELSE 0 END as is_premiere,
        CASE WHEN sm.max_ep = sf.episode_number 
              AND shm.max_season = sf.season_number 
              AND sf.tmdb_status IN ('Ended', 'Canceled') THEN 1 ELSE 0 END as is_series_finale
      FROM ShowFirstUnwatched sf
      LEFT JOIN RemainingCount rc ON sf.episode_id = rc.episode_id
      LEFT JOIN WatchedCount wc ON sf.show_id = wc.show_id
      LEFT JOIN SeasonMax sm ON sf.show_id = sm.show_id AND sf.season_number = sm.season_number
      LEFT JOIN ShowMax shm ON sf.show_id = shm.show_id
      LEFT JOIN TotalCount tc ON sf.show_id = tc.show_id
      WHERE sf.rn = 1
        AND (COALESCE(wc.watched_episodes, 0) > 0 OR COALESCE(sf.watch_progress, 0) > 0)
      ORDER BY sf.show_title
      LIMIT 20
    `).all(EPISODE_AVG);

    // Enrich items with a TMDB backdrop_path so the tracker cards can show a
    // wide (16:9) image instead of cropping portrait posters. TMDB calls are
    // memoized per tmdb_id and concurrency-limited so we don't stall the route.
    const backdropCache = new Map();
    const resolveBackdrop = (tmdbId, type) =>
      backdropCache.get(tmdbId) ||
      (() => {
        const promise = (async () => {
          try {
            const details = type === 'movie'
              ? await tmdbService.getMovieById(tmdbId)
              : await tmdbService.getShowById(tmdbId);
            return details?.backdrop_path || null;
          } catch {
            return null;
          }
        })();
        backdropCache.set(tmdbId, promise);
        return promise;
      })();

    await runWithConcurrency(movies, 5, async (m) => {
      m.backdrop_path = (await resolveBackdrop(m.tmdb_id, 'movie')) || m.poster_path || null;
    });
    await runWithConcurrency(episodes, 5, async (ep) => {
      ep.backdrop_path = (await resolveBackdrop(ep.tmdb_id, 'episode')) || ep.poster_path || null;
    });

    let simklEpisodes = [];
    try {
      simklEpisodes = await buildSimklUpNextEpisodes(episodes);
    } catch (simklErr) {
      console.error('[Tracker] Failed loading Simkl up-next items:', simklErr.message);
    }
    await runWithConcurrency(simklEpisodes, 5, async (ep) => {
      if (!ep.backdrop_path) ep.backdrop_path = (await resolveBackdrop(ep.tmdb_id, 'episode')) || ep.poster_path || null;
    });

    const combinedEpisodes = [...episodes, ...simklEpisodes]
      .sort((a, b) => String(a.show_title || '').localeCompare(String(b.show_title || ''), undefined, { sensitivity: 'base' }))
      .slice(0, 20);

    res.json({ success: true, movies, episodes: combinedEpisodes });
  } catch (error) {
    console.error('[Tracker] /up-next error:', error);
    res.status(500).json({ error: 'Failed to fetch up-next' });
  }
});

// Dismiss an item from "Continue Watching"
router.post('/dismiss', async (req, res) => {
  const { id, tmdbId, type, season, episode } = req.body;
  if (!type && !id && !tmdbId) return res.status(400).json({ error: 'Missing parameters' });

  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Admins only' });
  }
  try {
    if (type === 'movie') {
      if (id) {
        db.prepare('UPDATE movies SET watch_progress = 0 WHERE id = ?').run(id);
      }
      if (tmdbId) {
        db.prepare('UPDATE movies SET watch_progress = 0 WHERE tmdb_id = ?').run(tmdbId);
      }
    } else {
      const sNum = season !== undefined ? parseInt(season, 10) : null;
      const eNum = episode !== undefined ? parseInt(episode, 10) : null;
      let localEpisode = null;

      if (id) {
        db.prepare('UPDATE episodes SET watch_progress = 0 WHERE id = ?').run(id);
        const ep = db.prepare('SELECT show_id FROM episodes WHERE id = ?').get(id);
        if (ep) {
          localEpisode = ep;
          const watchedCount = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(ep.show_id);
          if (!watchedCount || watchedCount.count === 0) {
            db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ?').run(ep.show_id);
          }
        }
      } else if (tmdbId) {
        const show = db.prepare('SELECT id FROM shows WHERE tmdb_id = ?').get(tmdbId);
        if (show) {
          if (sNum !== null && eNum !== null) {
            db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ? AND season_number = ? AND episode_number = ?').run(show.id, sNum, eNum);
            const ep = db.prepare('SELECT show_id FROM episodes WHERE show_id = ? AND season_number = ? AND episode_number = ?').get(show.id, sNum, eNum);
            if (ep) localEpisode = ep;
          }
          const watchedCount = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(show.id);
          if (!watchedCount || watchedCount.count === 0) {
            db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ?').run(show.id);
          }
        }
      }

      // Simkl-only cards (or cards where the next-up source is Simkl) have no
      // local episode row to reset — persist a dismissal so the card stays hidden.
      if (!localEpisode && tmdbId && sNum !== null && eNum !== null) {
        dismissSimklEpisode(Number(tmdbId), sNum, eNum);
      }
    }

    invalidateStatsCache();
    res.json({ success: true });
  } catch (error) {
    console.error('[Tracker] /dismiss error:', error);
    res.status(500).json({ error: 'Failed to dismiss item' });
  }
});

// Clean watch history from untracked users
router.post('/clean-untracked', (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Admins only' });
  }
  try {
    const result = watcherService.cleanUntrackedWatchHistory();
    invalidateStatsCache();
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete a watch history entry
router.delete('/history/:id', (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id;
    const isAdmin = req.user?.role === 'admin';

    const entry = db.prepare('SELECT id, user_id, tmdb_id, type, season_number, episode_number FROM watch_history WHERE id = ?').get(id);
    if (!entry) {
      return res.status(404).json({ error: 'History entry not found' });
    }

    if (!isAdmin && entry.user_id !== userId) {
      return res.status(403).json({ error: 'Forbidden: Cannot delete other users’ history entries' });
    }

    db.transaction(() => {
      if (entry.type === 'movie') {
        db.prepare('UPDATE movies SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE tmdb_id = ?').run(entry.tmdb_id);
      } else if (entry.type === 'episode') {
        const show = db.prepare('SELECT id FROM shows WHERE tmdb_id = ?').get(entry.tmdb_id);
        if (show) {
          db.prepare('UPDATE episodes SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE show_id = ? AND season_number = ? AND episode_number = ?').run(show.id, entry.season_number, entry.episode_number);
          const remainingWatched = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(show.id);
          if (!remainingWatched || remainingWatched.count === 0) {
            db.prepare('UPDATE shows SET watched = 0 WHERE id = ?').run(show.id);
            db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ?').run(show.id);
          }
        }
      }

      db.prepare('DELETE FROM watch_history WHERE id = ?').run(id);
    })();
    invalidateStatsCache();
    invalidateSimklWatchingCache();
    res.json({ success: true });
  } catch (error) {
    console.error('[Tracker] DELETE /history/:id error:', error);
    res.status(500).json({ error: 'Failed to delete history entry' });
  }
});

// Mark an item as watched directly from the tracker (e.g., Up Next section)
router.post('/mark-watched', async (req, res) => {
  const { tmdbId, type, season, episode } = req.body;
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Admins only' });
  }
  if (!tmdbId || !type) return res.status(400).json({ error: 'Missing parameters' });

  try {
    const { getSetting } = require('../utils/settings');
    const watchedAt = new Date().toISOString();
    let userId = req.user?.id || null;
    let username = req.user?.username || null;

    if (!userId) {
      const admin = db.prepare("SELECT id, username FROM users WHERE role = 'admin' LIMIT 1").get();
      if (admin) {
        userId = admin.id;
        username = admin.username;
      }
    }
    if (!username) {
      const authUser = getSetting('authUsername');
      const trackUser = getSetting('autoWatchUser');
      if (trackUser && trackUser.trim() !== '' && trackUser.trim() !== '*') {
        username = trackUser.split(',')[0].trim();
      } else if (authUser && authUser.trim() !== '') {
        username = authUser.trim();
      }
    }

    db.transaction(() => {
      if (type === 'movie') {
        const movie = db.prepare('SELECT id, runtime, title FROM movies WHERE tmdb_id = ?').get(tmdbId);
        const existingMovie = db.prepare('SELECT id FROM watch_history WHERE tmdb_id = ? AND type = ?').get(tmdbId, 'movie');
        if (existingMovie) {
          db.prepare('UPDATE watch_history SET watched_at = ?, runtime = ?, user_id = COALESCE(?, user_id) WHERE id = ?').run(watchedAt, movie ? movie.runtime : null, userId, existingMovie.id);
        } else {
          db.prepare('INSERT INTO watch_history (tmdb_id, type, watched_at, runtime, user_id) VALUES (?, ?, ?, ?, ?)').run(tmdbId, 'movie', watchedAt, movie ? movie.runtime : null, userId);
        }
        if (movie) {
          db.prepare('UPDATE movies SET watched = 1, watched_at = ?, watch_progress = 0 WHERE id = ?').run(watchedAt, movie.id);
        }
        if (username) {
          try {
            db.prepare('INSERT INTO play_history (session_id, user, title, type, server, player) VALUES (?, ?, ?, ?, ?, ?)').run(
              `atlas_manual_${Date.now()}`,
              username,
              movie?.title || `Movie ${tmdbId}`,
              'movie',
              'Atlas',
              'Atlas Web'
            );
          } catch { /* ignore */ }
        }
      } else if (type === 'episode') {
        const show = db.prepare('SELECT id, title FROM shows WHERE tmdb_id = ?').get(tmdbId);
        let epRuntime = null;
        const sNum = parseInt(season, 10);
        const eNum = parseInt(episode, 10);

        if (show) {
          const ep = db.prepare('SELECT id, runtime FROM episodes WHERE show_id = ? AND season_number = ? AND episode_number = ?').get(show.id, sNum, eNum);
          if (ep) {
            epRuntime = ep.runtime;
            db.prepare('UPDATE episodes SET watched = 1, watched_at = ?, watch_progress = 0 WHERE id = ?').run(watchedAt, ep.id);
          }
          const allWatched = db.prepare('SELECT COUNT(*) as total, SUM(watched) as watched_count FROM episodes WHERE show_id = ? AND season_number > 0').get(show.id);
          if (allWatched && allWatched.total > 0 && allWatched.total === allWatched.watched_count) {
            db.prepare('UPDATE shows SET watched = 1 WHERE id = ?').run(show.id);
          }
        }
        const existingEp = db.prepare('SELECT id FROM watch_history WHERE tmdb_id = ? AND type = ? AND season_number = ? AND episode_number = ?').get(tmdbId, 'episode', sNum, eNum);
        if (existingEp) {
          db.prepare('UPDATE watch_history SET watched_at = ?, runtime = ?, user_id = COALESCE(?, user_id) WHERE id = ?').run(watchedAt, epRuntime, userId, existingEp.id);
        } else {
          db.prepare('INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(tmdbId, 'episode', sNum, eNum, watchedAt, epRuntime, userId);
        }
        if (Number.isFinite(sNum) && Number.isFinite(eNum)) {
          undismissEpisode(Number(tmdbId), sNum, eNum);
        }
        if (username) {
          try {
            const showTitle = show?.title || `Show ${tmdbId}`;
            db.prepare('INSERT INTO play_history (session_id, user, title, type, server, player) VALUES (?, ?, ?, ?, ?, ?)').run(
              `atlas_manual_${Date.now()}`,
              username,
              `${showTitle} - S${String(sNum).padStart(2, '0')}E${String(eNum).padStart(2, '0')}`,
              'episode',
              'Atlas',
              'Atlas Web'
            );
          } catch { /* ignore */ }
        }
      }
    })();

    // Trigger sync to Simkl in background if enabled
    try {
      const simklService = require('../services/simklService');
      simklService.pushToSimklOnWatched(tmdbId, type, true, season, episode).catch(e => console.error('[SimklSync] background push error:', e.message));
    } catch {
      // ignore
    }

    invalidateStatsCache();
    invalidateSimklWatchingCache();
    res.json({ success: true });
  } catch (error) {
    console.error('[Tracker] /mark-watched error:', error);
    res.status(500).json({ error: 'Failed to mark watched' });
  }
});

// Mark an item as unwatched — removes from history and resets watched flag
router.post('/mark-unwatched', async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Admins only' });
  }
  const { tmdbId, type, season, episode } = req.body;
  if (!tmdbId || !type) return res.status(400).json({ error: 'Missing parameters' });

  try {
    if (type === 'movie') {
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ? AND type = ?').run(tmdbId, 'movie');
      db.prepare('UPDATE movies SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE tmdb_id = ?').run(tmdbId);
    } else if (type === 'episode') {
      const sNum = parseInt(season, 10);
      const eNum = parseInt(episode, 10);
      db.prepare('DELETE FROM watch_history WHERE tmdb_id = ? AND type = ? AND season_number = ? AND episode_number = ?').run(tmdbId, 'episode', sNum, eNum);
      if (Number.isFinite(sNum) && Number.isFinite(eNum)) {
        undismissEpisode(Number(tmdbId), sNum, eNum);
      }
      const show = db.prepare('SELECT id FROM shows WHERE tmdb_id = ?').get(tmdbId);
      if (show) {
        db.prepare('UPDATE episodes SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE show_id = ? AND season_number = ? AND episode_number = ?').run(show.id, sNum, eNum);
        const watchedCount = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(show.id);
        if (!watchedCount || watchedCount.count === 0) {
          db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ?').run(show.id);
          db.prepare('UPDATE shows SET watched = 0 WHERE id = ?').run(show.id);
        }
      }
    }

    // Trigger sync to Simkl in background if enabled
    try {
      const simklService = require('../services/simklService');
      simklService.pushToSimklOnWatched(tmdbId, type, false, season, episode).catch(e => console.error('[SimklSync] background push error:', e.message));
    } catch {
      // ignore
    }

    invalidateStatsCache();
    invalidateSimklWatchingCache();
    res.json({ success: true });
  } catch (error) {
    console.error('[Tracker] /mark-unwatched error:', error);
    res.status(500).json({ error: 'Failed to mark unwatched' });
  }
});

router.get('/this-week', async (req, res) => {
  try {
    const formatLocalDate = (d) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    const now = new Date();

    // Rolling 30-day window: today through today+29
    const fromDate = new Date(now);
    const toDate = new Date(now);
    toDate.setDate(now.getDate() + 29);

    const fromStr = formatLocalDate(fromDate);
    const toStr = formatLocalDate(toDate);

    // Raw SQL window is widened so localized air dates (shifted forward by the
    // configured timezone) can be re-filtered in JS to the true window.
    const wideFromDate = new Date(fromDate);
    wideFromDate.setDate(wideFromDate.getDate() - 3);
    const wideFromStr = formatLocalDate(wideFromDate);

    // Movies releasing in the next 30 days (not yet watched)
    const movies = db.prepare(`
      SELECT id, tmdb_id, title, poster_path, overview, release_date, runtime
      FROM movies
      WHERE release_date >= ? AND release_date <= ? AND watched = 0
      ORDER BY release_date ASC
      LIMIT 30
    `).all(fromStr, toStr);

    // Episodes airing in the next 30 days (monitored shows/episodes or shows the user has started watching)
    const episodes = db.prepare(`
      SELECT 
        e.id as episode_id,
        e.show_id,
        e.season_number,
        e.episode_number,
        e.title as episode_title,
        COALESCE(
          NULLIF(e.runtime, 0),
          NULLIF(s.runtime, 0),
          (SELECT ROUND(AVG(ep_r.runtime)) FROM episodes ep_r WHERE ep_r.show_id = s.id AND ep_r.runtime > 0)
        ) as runtime,
        e.air_date,
        s.tmdb_id,
        s.title as show_title,
        s.poster_path,
        s.network,
        s.origin_country
      FROM episodes e
      JOIN shows s ON e.show_id = s.id
      WHERE e.air_date >= date(?, '-3 day') 
        AND e.air_date <= ? 
        AND e.watched = 0
        AND (
          (s.monitored = 1 AND e.monitored = 1)
          OR EXISTS (
            SELECT 1 FROM episodes ep_w 
            WHERE ep_w.show_id = s.id 
              AND (ep_w.watched = 1 OR ep_w.watch_progress > 0)
          )
          OR EXISTS (
            SELECT 1 FROM watch_history wh
            WHERE wh.tmdb_id = s.tmdb_id
          )
        )
      ORDER BY air_date ASC, s.title, e.season_number, e.episode_number
      LIMIT 50
    `).all(wideFromStr, toStr);

    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    const getDayLabel = (dateStr) => {
      if (!dateStr) return { dayName: 'Unknown', isToday: false, isTomorrow: false };
      
      const cleanDate = dateStr.split('T')[0];
      const parts = cleanDate.split('-').map(Number);
      if (parts.length !== 3 || parts.some(isNaN)) return { dayName: 'Unknown', isToday: false, isTomorrow: false };

      const [y, m, d] = parts;
      const targetDateObj = new Date(y, m - 1, d);
      const now = new Date();
      const todayDateObj = new Date(now.getFullYear(), now.getMonth(), now.getDate());

      const diffDays = Math.round((targetDateObj.getTime() - todayDateObj.getTime()) / (1000 * 3600 * 24));
      const dayLabel = diffDays <= 6
        ? dayNames[targetDateObj.getDay()]
        : targetDateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

      return {
        dayName: dayLabel,
        isToday: diffDays === 0,
        isTomorrow: diffDays === 1
      };
    };

    // Enrich items with a TMDB backdrop_path (same approach as /up-next) so the
    // Next Up cards can render wide (16:9) art instead of cropped posters.
    const backdropCache = new Map();
    const resolveBackdrop = (tmdbId, type) =>
      backdropCache.get(tmdbId) ||
      (() => {
        const promise = (async () => {
          try {
            const details = type === 'movie'
              ? await tmdbService.getMovieById(tmdbId)
              : await tmdbService.getShowById(tmdbId);
            return details?.backdrop_path || null;
          } catch {
            return null;
          }
        })();
        backdropCache.set(tmdbId, promise);
        return promise;
      })();

    await runWithConcurrency(movies, 5, async (m) => {
      m.backdrop_path = (await resolveBackdrop(m.tmdb_id, 'movie')) || m.poster_path || null;
    });
    await runWithConcurrency(episodes, 5, async (ep) => {
      ep.backdrop_path = (await resolveBackdrop(ep.tmdb_id, 'episode')) || ep.poster_path || null;
    });

    let simklEpisodes = [];
    try {
      simklEpisodes = await buildSimklThisWeekEpisodes(episodes, fromStr, toStr);
    } catch (simklErr) {
      console.error('[Tracker] Failed loading Simkl next-up episodes:', simklErr.message);
    }
    await runWithConcurrency(simklEpisodes, 5, async (ep) => {
      if (!ep.backdrop_path) ep.backdrop_path = (await resolveBackdrop(ep.tmdb_id, 'episode')) || ep.poster_path || null;
    });

    res.json({
      success: true,
      weekRange: { from: fromStr, to: toStr },
      movies: movies.map(m => ({ ...m, ...getDayLabel(m.release_date) })),
      episodes: [...episodes, ...simklEpisodes]
        .map(ep => ({ ...ep, air_date: localizeAirDate(ep.air_date, ep.network, ep.origin_country) }))
        .filter(ep => ep.air_date >= fromStr && ep.air_date <= toStr)
        .map(ep => ({ ...ep, ...getDayLabel(ep.air_date) }))
    });
  } catch (error) {
    console.error('[Tracker] /this-week error:', error);
    res.status(500).json({ error: 'Failed to fetch this week releases' });
  }
});

module.exports = router;
