const db = require('../config/database');

const BASE_URL = 'https://api.tvmaze.com';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_EPISODE_CACHE = 300;
const MIN_REQUEST_INTERVAL_MS = 200; // Polite rate limiting (~5 req/s, well under TVMaze 20 req/10s)

const episodeCache = new Map(); // tvmazeId -> { data, fetchedAt }
let lastRequestAt = 0;
let rateLimitChain = Promise.resolve();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Normalize an ISO-8601 airstamp to canonical UTC ISO string.
 * @param {string|null|undefined} airstamp
 * @returns {string|null}
 */
function normalizeAirstamp(airstamp) {
  if (!airstamp) return null;
  const ms = Date.parse(airstamp);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * Perform a polite, rate-limited GET request to TVMaze with 429 retry.
 * @param {string} pathAndQuery
 * @param {number} [attempt=0]
 * @returns {Promise<any|null>}
 */
async function fetchTvMazeJson(pathAndQuery, attempt = 0) {
  // Serialize request pacing so concurrent callers respect TVMaze rate limits
  const waitPromise = rateLimitChain.then(async () => {
    const elapsed = Date.now() - lastRequestAt;
    if (elapsed < MIN_REQUEST_INTERVAL_MS) {
      await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
    }
    lastRequestAt = Date.now();
  });
  rateLimitChain = waitPromise.catch(() => {});
  await waitPromise;

  const url = `${BASE_URL}${pathAndQuery}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });

  if (res.status === 404) {
    return null;
  }

  if (res.status === 429 && attempt < 3) {
    const retryAfter = Number(res.headers.get('retry-after')) || 0;
    const backoffMs = Math.max(retryAfter * 1000, 1000 * (attempt + 1));
    await sleep(backoffMs);
    return fetchTvMazeJson(pathAndQuery, attempt + 1);
  }

  if (!res.ok) {
    throw new Error(`TVMaze HTTP ${res.status} for ${pathAndQuery}`);
  }

  return res.json();
}

function extractYear(dateStr) {
  if (!dateStr) return null;
  const match = String(dateStr).match(/^(\d{4})/);
  return match ? Number(match[1]) : null;
}

/**
 * Resolve a TVMaze show record using IMDb, TVDB, or title/year fallback.
 * @param {{ imdb_id?: string|null, tvdb_id?: number|string|null, title?: string|null, year?: number|string|null }} meta
 * @returns {Promise<object|null>}
 */
async function resolveShow(meta = {}) {
  const { imdb_id, tvdb_id, title, year } = meta || {};

  if (imdb_id) {
    try {
      const show = await fetchTvMazeJson(`/lookup/shows?imdb=${encodeURIComponent(imdb_id)}`);
      if (show && show.id) return show;
    } catch {
      // Fall through to next identifier
    }
  }

  if (tvdb_id) {
    try {
      const show = await fetchTvMazeJson(`/lookup/shows?thetvdb=${encodeURIComponent(tvdb_id)}`);
      if (show && show.id) return show;
    } catch {
      // Fall through to title search
    }
  }

  if (!title) return null;

  const targetYear = year ? Number(year) : null;
  const normalizedTitle = String(title).trim().toLowerCase();

  try {
    const results = await fetchTvMazeJson(`/search/shows?q=${encodeURIComponent(title)}`);
    if (!Array.isArray(results) || results.length === 0) return null;

    let best = null;
    let bestScore = -1;

    for (const item of results) {
      const show = item?.show;
      if (!show || !show.id) continue;

      let score = item.score || 0;
      const showTitle = String(show.name || '').trim().toLowerCase();
      if (showTitle === normalizedTitle) score += 100;

      if (targetYear) {
        const premieredYear = extractYear(show.premiered);
        if (premieredYear === targetYear) {
          score += 50;
        } else if (premieredYear && Math.abs(premieredYear - targetYear) <= 1) {
          score += 20;
        } else if (premieredYear && Math.abs(premieredYear - targetYear) > 2) {
          score -= 50;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        best = show;
      }
    }

    return best;
  } catch {
    return null;
  }
}

/**
 * Fetch all episodes (including specials) for a TVMaze show ID with a 1-hour memory cache.
 * @param {number} tvmazeId
 * @returns {Promise<Array<object>>}
 */
async function getShowEpisodes(tvmazeId) {
  if (!tvmazeId) return [];

  const cached = episodeCache.get(tvmazeId);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const data = await fetchTvMazeJson(`/shows/${encodeURIComponent(tvmazeId)}/episodes?specials=1`);
  const episodes = Array.isArray(data) ? data : [];
  const now = Date.now();
  episodeCache.set(tvmazeId, { data: episodes, fetchedAt: now });
  if (episodeCache.size > MAX_EPISODE_CACHE) {
    for (const [k, v] of episodeCache) {
      if (now - v.fetchedAt >= CACHE_TTL_MS) episodeCache.delete(k);
    }
    while (episodeCache.size > MAX_EPISODE_CACHE) {
      const oldestKey = episodeCache.keys().next().value;
      episodeCache.delete(oldestKey);
    }
  }
  return episodes;
}

/**
 * Clear in-memory TVMaze episode cache (useful for tests or forced refreshes).
 * @param {number} [tvmazeId]
 */
function clearCache(tvmazeId) {
  if (tvmazeId !== undefined) {
    episodeCache.delete(tvmazeId);
  } else {
    episodeCache.clear();
  }
}

/**
 * Resolve (if needed) and sync episode airstamps from TVMaze into the local database.
 * @param {number} showId
 * @param {{ imdb_id?: string|null, tvdb_id?: number|string|null, title?: string|null, first_air_date?: string|null, tvmaze_id?: number|null }} [showMeta]
 * @returns {Promise<{ tvmazeId: number|null, updated: number }>}
 */
async function syncShowEpisodes(showId, showMeta = null) {
  if (!showId) return { tvmazeId: null, updated: 0 };

  const row = showMeta || db.prepare(
    'SELECT id, title, year, tvmaze_id, tmdb_id FROM shows WHERE id = ?'
  ).get(showId);

  if (!row) return { tvmazeId: null, updated: 0 };

  let tvmazeId = row.tvmaze_id || null;
  if (!tvmazeId) {
    let imdbId = row.imdb_id || null;
    let tvdbId = row.tvdb_id || null;
    if (!imdbId && !tvdbId && row.tmdb_id) {
      try {
        const tmdbService = require('./tmdbService');
        const details = await tmdbService.getShowById(row.tmdb_id);
        imdbId = details?.external_ids?.imdb_id || null;
        tvdbId = details?.external_ids?.tvdb_id || null;
      } catch {
        // Ignore TMDB external_ids lookup failure and fall back to title/year
      }
    }
    const resolved = await resolveShow({
      imdb_id: imdbId,
      tvdb_id: tvdbId,
      title: row.title,
      year: row.year || extractYear(row.first_air_date),
    });
    if (!resolved || !resolved.id) {
      return { tvmazeId: null, updated: 0 };
    }
    tvmazeId = resolved.id;
    db.prepare('UPDATE shows SET tvmaze_id = ? WHERE id = ?').run(tvmazeId, showId);
  }

  const episodes = await getShowEpisodes(tvmazeId);
  if (!episodes.length) {
    return { tvmazeId, updated: 0 };
  }

  const existingRows = db.prepare(`
    SELECT season_number, episode_number, air_date
    FROM episodes
    WHERE show_id = ?
  `).all(showId);
  const existingAirDates = new Map(
    existingRows.map(r => [`${r.season_number}|${r.episode_number}`, r.air_date])
  );

  const updateStmt = db.prepare(`
    UPDATE episodes
    SET airstamp = ?,
        air_date = COALESCE(?, air_date)
    WHERE show_id = ? AND season_number = ? AND episode_number = ?
  `);

  const MAX_AIRDATE_DRIFT_MS = 45 * 24 * 60 * 60 * 1000;
  let updated = 0;
  for (const ep of episodes) {
    if (ep.season == null || ep.number == null) continue;
    const tvmazeAirDate = (typeof ep.airdate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ep.airdate)) ? ep.airdate : null;
    const dbAirDate = existingAirDates.get(`${ep.season}|${ep.number}`);
    if (dbAirDate && tvmazeAirDate) {
      const dbMs = Date.parse(dbAirDate);
      const tvMs = Date.parse(tvmazeAirDate);
      if (!Number.isNaN(dbMs) && !Number.isNaN(tvMs) && Math.abs(tvMs - dbMs) > MAX_AIRDATE_DRIFT_MS) {
        continue;
      }
    }

    // TVMaze populates a dummy 12:00:00+00:00 airstamp for web/streaming shows with empty airtime.
    // Only trust airstamp when an explicit broadcast/release airtime is present.
    const hasExplicitTime = typeof ep.airtime === 'string' && ep.airtime.trim().length > 0;
    const normalized = hasExplicitTime ? normalizeAirstamp(ep.airstamp) : null;
    const info = updateStmt.run(normalized, tvmazeAirDate, showId, ep.season, ep.number);
    updated += info.changes || 0;
  }

  return { tvmazeId, updated };
}

/**
 * Detect when TMDB merges Netflix/broadcast "Parts" into fewer seasons than TVMaze
 * (e.g. Lupin: TMDB 3 seasons [10, 7, 8] vs TVMaze 4 seasons [5, 5, 7, 8]).
 * When TVMaze has strictly more non-special seasons with the exact same total episode
 * count, remap TMDB's flat episode metadata onto TVMaze's season/episode numbering
 * so downloaded files and indexer releases align with the actual parts.
 */
async function resolveSplitSeasonEpisodes(show, tmdbEpisodes, tmdbSeasonCount) {
  if (!show || !Array.isArray(tmdbEpisodes) || tmdbEpisodes.length === 0) {
    return { episodes: tmdbEpisodes || [], usedTvmazeStructure: false };
  }

  let tvmazeId = show.tvmaze_id || null;
  if (!tvmazeId) {
    const resolved = await resolveShow({
      imdb_id: show.imdb_id || null,
      tvdb_id: show.tvdb_id || null,
      title: show.title,
      first_air_date: show.year ? `${show.year}-01-01` : null,
    });
    if (resolved && resolved.id) {
      tvmazeId = resolved.id;
      if (show.id) {
        db.prepare('UPDATE shows SET tvmaze_id = ? WHERE id = ?').run(tvmazeId, show.id);
      }
    }
  }

  if (!tvmazeId) {
    return { episodes: tmdbEpisodes, usedTvmazeStructure: false };
  }

  const rawTvmaze = await getShowEpisodes(tvmazeId);
  const tvmazeEpisodes = rawTvmaze
    .filter(ep => ep.season > 0 && ep.number > 0)
    .sort((a, b) => (a.season - b.season) || (a.number - b.number));

  const tvmazeSeasons = new Set(tvmazeEpisodes.map(ep => ep.season));
  if (tvmazeSeasons.size <= tmdbSeasonCount || tvmazeEpisodes.length !== tmdbEpisodes.length) {
    return { episodes: tmdbEpisodes, usedTvmazeStructure: false };
  }

  const sortedTmdb = [...tmdbEpisodes].sort(
    (a, b) => (a.season_number - b.season_number) || (a.episode_number - b.episode_number)
  );

  const remapped = sortedTmdb.map((tmdbEp, idx) => {
    const tvEp = tvmazeEpisodes[idx];
    const tvAirDate = (typeof tvEp.airdate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tvEp.airdate))
      ? tvEp.airdate
      : null;
    return {
      ...tmdbEp,
      season_number: tvEp.season,
      episode_number: tvEp.number,
      name: tmdbEp.name || tvEp.name,
      air_date: tvAirDate || tmdbEp.air_date,
      runtime: tmdbEp.runtime || tvEp.runtime || null,
    };
  });

  return { episodes: remapped, usedTvmazeStructure: true };
}

module.exports = {
  resolveShow,
  getShowEpisodes,
  syncShowEpisodes,
  resolveSplitSeasonEpisodes,
  normalizeAirstamp,
  clearCache,
};
