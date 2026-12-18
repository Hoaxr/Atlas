const axios = require('axios');
const db = require('../config/database');
const eventBus = require('./eventBus');
const { safeLogValue } = require('../utils/safeLog');

const getSimklClientId = () => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('simklClientId');
  return row ? row.value : null;
};

const getSimklClientSecret = () => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('simklClientSecret');
  return row ? row.value : null;
};

const getSimklAccessToken = () => {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get('simklAccessToken');
  return row ? row.value : null;
};

const simklApi = axios.create({
  baseURL: 'https://api.simkl.com',
  timeout: 30000
});

const simklRequest = async (config) => {
  const clientId = getSimklClientId();
  if (!clientId) {
    throw new Error('Simkl Client ID is not configured. Please set it in Settings.');
  }

  config.headers = config.headers || {};
  config.headers['Content-Type'] = 'application/json';
  config.headers['simkl-api-key'] = clientId;
  
  const accessToken = getSimklAccessToken();
  if (accessToken && !config.noAuth) {
    config.headers['Authorization'] = `Bearer ${accessToken}`;
  }
  
  return config;
};

simklApi.interceptors.request.use(simklRequest);

/**
 * Get device code (PIN) for user authorization
 * Supports AUTH V2 (RFC 8628 Device Flow) with fallback to AUTH V1
 */
const getDeviceCode = async () => {
  const clientId = getSimklClientId();
  if (!clientId) {
    throw new Error('Simkl Client ID is not configured.');
  }

  if (clientId.startsWith('simkl_cs_')) {
    throw new Error("You entered a Client Secret ('simkl_cs_...'). Please copy the Client ID from your Simkl App page instead.");
  }

  // 1. Try AUTH V2 first (POST /oauth2/device)
  try {
    const params = new URLSearchParams();
    params.append('client_id', clientId);
    params.append('scope', 'media:read media:write');
    const res = await axios.post('https://api.simkl.com/oauth2/device', params.toString(), {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Atlas-Media-Manager/1.0'
      },
      timeout: 15000
    });

    if (res.data?.user_code) {
      if (res.data.device_code) {
        try {
          db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('simklPendingDeviceCode', ?)").run(res.data.device_code);
          db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('simklPendingUserCode', ?)").run(res.data.user_code);
        } catch (dbErr) {
          console.warn('[Simkl] Could not store pending device code:', dbErr.message);
        }
      }
      return {
        user_code: res.data.user_code,
        device_code: res.data.device_code,
        verification_url: res.data.verification_uri_complete || res.data.verification_uri || 'https://simkl.com/pin',
        expires_in: res.data.expires_in || 900,
        interval: res.data.interval || 5,
        version: 'v2'
      };
    }
  } catch (v2Err) {
    if (v2Err.response?.data?.error === 'invalid_client') {
      throw new Error(v2Err.response?.data?.error_description || 'Unknown or invalid Simkl Client ID. Please verify your Client ID.', { cause: v2Err });
    }
  }

  // 2. Fallback to AUTH V1 (GET /oauth/pin)
  try {
    const response = await axios.get(`https://api.simkl.com/oauth/pin?client_id=${encodeURIComponent(clientId)}`, {
      headers: { 'User-Agent': 'Atlas-Media-Manager/1.0' },
      timeout: 30000
    });
    return {
      ...response.data,
      verification_url: response.data.verification_url || 'https://simkl.com/pin',
      version: 'v1'
    };
  } catch (v1Err) {
    const msg = v1Err.response?.data?.message || v1Err.message || 'Failed to get PIN from Simkl';
    throw new Error(msg, { cause: v1Err });
  }
};

/**
 * Poll for token using user_code and optional device_code
 */
const pollDeviceToken = async (userCode, deviceCode) => {
  const clientId = getSimklClientId();
  if (!clientId) {
    throw new Error('Simkl Client ID is not configured.');
  }

  // If deviceCode was not passed, retrieve stored pending deviceCode
  if (!deviceCode) {
    try {
      const stored = db.prepare("SELECT value FROM settings WHERE key = 'simklPendingDeviceCode'").get();
      if (stored?.value) {
        deviceCode = stored.value;
      }
    } catch { /* ignore */ }
  }

  // AUTH V2 polling
  if (deviceCode) {
    const clientSecret = getSimklClientSecret();
    const params = new URLSearchParams();
    params.append('grant_type', 'urn:ietf:params:oauth:grant-type:device_code');
    params.append('client_id', clientId);
    if (clientSecret) {
      params.append('client_secret', clientSecret);
    }
    params.append('device_code', deviceCode);

    try {
      const res = await axios.post('https://api.simkl.com/oauth2/token', params.toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Atlas-Media-Manager/1.0'
        },
        timeout: 15000
      });
      if (res.data?.access_token) {
        try {
          db.prepare("DELETE FROM settings WHERE key IN ('simklPendingDeviceCode', 'simklPendingUserCode')").run();
        } catch { /* ignore */ }
        return { result: 'OK', access_token: res.data.access_token };
      }
      return { status: 'pending' };
    } catch (err) {
      if (err.response?.data?.error === 'authorization_pending' || err.response?.data?.error === 'slow_down') {
        return { status: 'pending' };
      }
      if (err.response?.data?.error === 'expired_token') {
        try {
          db.prepare("DELETE FROM settings WHERE key IN ('simklPendingDeviceCode', 'simklPendingUserCode')").run();
        } catch { /* ignore */ }
        throw new Error('Device PIN expired. Please restart authorization.', { cause: err });
      }
      throw err;
    }
  }

  // AUTH V1 polling fallback
  const response = await axios.get(`https://api.simkl.com/oauth/pin/${encodeURIComponent(userCode)}?client_id=${encodeURIComponent(clientId)}`, {
    headers: { 'User-Agent': 'Atlas-Media-Manager/1.0' },
    timeout: 30000
  });
  return response.data;
};

/**
 * Sync watched movies and shows from Simkl
 * GET /sync/all-items/{type}/{status}
 */
const syncWatchedMovies = async () => {
  try {
    const response = await simklApi.get('/sync/all-items/movies?extended=full');
    const moviesList = response.data.movies || [];

    const count = db.transaction((list) => {
      let localCount = 0;
      const insertWatched = db.prepare('INSERT OR REPLACE INTO watched_tmdb (tmdb_id, type) VALUES (?, ?)');
      const insertHistory = db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime) VALUES (?, ?, ?, ?, ?, ?)');
      const getMovieByTmdb = db.prepare('SELECT id, runtime FROM movies WHERE tmdb_id = ?');

      for (const item of list) {
        const tmdbId = item.ids?.tmdb || item.movie?.ids?.tmdb;
        if (!tmdbId) continue;

        const watchedAt = item.last_watched_at || item.watched_at || new Date().toISOString();
        const movie = getMovieByTmdb.get(tmdbId);
        const runtime = item.runtime || (movie ? movie.runtime : null);

        if (item.status === 'completed' || item.watched_at || item.last_watched_at) {
          insertWatched.run(tmdbId, 'movie');
          insertHistory.run(tmdbId, 'movie', null, null, watchedAt, runtime);
        }

        if (movie && (item.status === 'completed' || item.watched_at || item.last_watched_at)) {
          db.prepare('UPDATE movies SET watched = 1, watched_at = COALESCE(watched_at, ?) WHERE id = ?').run(watchedAt, movie.id);
          localCount++;
        }
      }
      return localCount;
    })(moviesList);

    console.log(`[SimklSync] Synced ${count} watched movies (${moviesList.length} items returned from Simkl)`);
    return count;
  } catch (error) {
    if (error.response?.status === 401) {
      console.log('[SimklSync] Cannot sync watched movies — OAuth token required.');
      eventBus.error('Simkl authentication expired or invalid. Please reconnect in Settings.', { module: 'SimklSync' });
      return 0;
    }
    console.error('[SimklSync] Failed to sync watched movies:', error.message);
    return 0;
  }
};

const syncWatchedShows = async () => {
  try {
    const response = await simklApi.get('/sync/all-items/shows?extended=full&episode_watched_at=yes&include_all_episodes=yes');
    const showsList = response.data.shows || [];
    const showsNeedingDetail = [];

    const count = db.transaction((list) => {
      let localCount = 0;
      const insertWatched = db.prepare('INSERT OR REPLACE INTO watched_tmdb (tmdb_id, type) VALUES (?, ?)');
      const insertHistory = db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime) VALUES (?, ?, ?, ?, ?, ?)');
      const getShowByTmdb = db.prepare('SELECT id, runtime FROM shows WHERE tmdb_id = ?');
      const updateShowWatched = db.prepare('UPDATE shows SET watched = 1 WHERE id = ?');
      const airedOrOnDisk = "AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime')))";
      const getEpInfo = db.prepare(`SELECT runtime, (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime'))) as is_released FROM episodes WHERE show_id = ? AND season_number = ? AND episode_number = ?`);
      const updateEpWatched = db.prepare(`UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?) WHERE show_id = ? AND season_number = ? AND episode_number = ? ${airedOrOnDisk}`);

      for (const item of list) {
        const tmdbId = item.ids?.tmdb || item.show?.ids?.tmdb;
        if (!tmdbId) continue;
        
        const showWatchedAt = item.last_watched_at || item.watched_at || new Date().toISOString();

        // Only mark show as completed in watched_tmdb table if Simkl status is explicitly completed
        if (item.status === 'completed') {
          insertWatched.run(tmdbId, 'show');
        }

        const show = getShowByTmdb.get(tmdbId);
        // Only mark the show as completely watched if Simkl explicitly marks status as completed AND no un-aired/un-watched episodes exist
        if (show && item.status === 'completed') {
          const allWatched = db.prepare(`SELECT COUNT(*) as total, SUM(watched) as watched_count FROM episodes WHERE show_id = ? AND season_number > 0 ${airedOrOnDisk}`).get(show.id);
          if (allWatched && allWatched.total > 0 && allWatched.total === allWatched.watched_count) {
            updateShowWatched.run(show.id);
          }
        }
          
        if (Array.isArray(item.seasons) && item.seasons.length > 0) {
          for (const season of item.seasons) {
            const seasonNum = season.number;
            if (Array.isArray(season.episodes)) {
              for (const ep of season.episodes) {
                const epNum = ep.number;
                const epWatchedAt = ep.last_watched_at || ep.watched_at || showWatchedAt;
                let rt = ep.runtime || null;
                if (show) {
                  const localEp = getEpInfo.get(show.id, seasonNum, epNum);
                  if (localEp && !localEp.is_released) {
                    // Unaired placeholder from TMDB must stay unwatched
                    continue;
                  }
                  rt = localEp ? localEp.runtime : show.runtime;
                  updateEpWatched.run(epWatchedAt, show.id, seasonNum, epNum);
                }
                insertHistory.run(tmdbId, 'episode', seasonNum, epNum, epWatchedAt, rt);
              }
            }
          }
        }
        
        if (item.status === 'completed') {
          insertHistory.run(tmdbId, 'show', null, null, showWatchedAt, show ? show.runtime : null);
          if (show) {
            // Only mark episodes that have actually aired (or are on disk) as
            // watched — unaired placeholders from TMDB must stay unwatched.
            const airedOrOnDisk = "AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime')))";
            const allEps = db.prepare(`SELECT season_number, episode_number, runtime FROM episodes WHERE show_id = ? ${airedOrOnDisk}`).all(show.id);
            for (const ep of allEps) {
              insertHistory.run(tmdbId, 'episode', ep.season_number, ep.episode_number, showWatchedAt, ep.runtime || show.runtime || null);
            }
            db.prepare(`UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?) WHERE show_id = ? ${airedOrOnDisk}`).run(showWatchedAt, show.id);
          }
        }

        // Queue library shows without episode-level detail for the deep pass —
        // Simkl's all-items response already carries watched_episodes_count and
        // last_watched (SxxEyy); there is no working per-show sync endpoint.
        if (show && !(item.seasons || []).some(se => (se.episodes || []).length)) {
          if (Number(item.watched_episodes_count) > 0) {
            showsNeedingDetail.push({ item, tmdbId, showId: show.id });
          }
        }
        
        if (show) localCount++;
      }
      return localCount;
    })(showsList);

    console.log(`[SimklSync] Synced ${count} watched shows and episode watched states (${showsList.length} shows returned from Simkl)`);

    // ── Deep pass: sequential backfill from per-show progress ──
    // Simkl's all-items response often lacks episode lists. For library shows
    // without one, mark episodes watched sequentially up to `last_watched`
    // (SxxEyy) using the local episode ordering — Simkl is treated as the
    // leading source of truth.
    let deepSynced = 0;
    for (const entry of showsNeedingDetail) {
      try {
        const info = entry.item;
        if (!info) continue;
        const watchedCount = Number(info.watched_episodes_count) || 0;
        const lastWatched = String(info.last_watched || '').toUpperCase();
        if (watchedCount <= 0 || !/S(\d{1,2})E(\d{1,4})/.test(lastWatched)) continue;

        const m = lastWatched.match(/S(\d{1,2})E(\d{1,4})/);
        const lastSeason = parseInt(m[1], 10);
        const lastEpisode = parseInt(m[2], 10);
        const watchedAt = info.last_watched_at || new Date().toISOString();

        const eps = db.prepare("SELECT id, season_number, episode_number, runtime, watched FROM episodes WHERE show_id = ? AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime'))) ORDER BY season_number ASC, episode_number ASC").all(entry.showId);
        const cutoff = eps.findIndex(e => e.season_number === lastSeason && e.episode_number === lastEpisode);
        if (cutoff === -1) continue;

        const toMark = eps.slice(0, cutoff + 1).filter(e => !e.watched);
        if (toMark.length === 0) continue;

        const insertDeepHistory = db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime) VALUES (?, \'episode\', ?, ?, ?, ?)');
        db.transaction(() => {
          for (const ep of toMark) {
            db.prepare("UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?), watch_progress = 0 WHERE id = ?").run(watchedAt, ep.id);
            insertDeepHistory.run(entry.tmdbId, ep.season_number, ep.episode_number, watchedAt, ep.runtime);
          }
        })();

        deepSynced++;
        console.log(`[SimklSync] Deep-synced "${info.show?.title || entry.tmdbId}": marked ${toMark.length} episodes up to ${lastWatched}`);
      } catch (err) {
        console.error(`[SimklSync] Deep sync failed for TMDB ${entry.tmdbId}:`, err.message);
      }
    }
    if (showsNeedingDetail.length > 0) {
      console.log(`[SimklSync] Deep pass: ${deepSynced}/${showsNeedingDetail.length} library shows backfilled from Simkl progress`);
    }
    return count;
  } catch (error) {
    if (error.response?.status === 401) {
      console.log('[SimklSync] Cannot sync watched shows — OAuth token required.');
      eventBus.error('Simkl authentication expired or invalid. Please reconnect in Settings.', { module: 'SimklSync' });
      return 0;
    }
    console.error('[SimklSync] Failed to sync watched shows:', error.message);
    return 0;
  }
};

/**
 * Instantly push single item watch status update to Simkl
 */
const pushToSimklOnWatched = async (tmdbId, type, watched, seasonNumber, episodeNumber) => {
  try {
    if (!getSimklClientId() || !getSimklAccessToken()) return;
    if (!tmdbId) return;

    const endpoint = watched ? '/sync/history' : '/sync/history/remove';
    let payload = {};

    if (type === 'movie') {
      payload = { movies: [{ ids: { tmdb: tmdbId } }] };
    } else if (type === 'show' || type === 'episode') {
      if (seasonNumber != null && episodeNumber != null) {
        payload = {
          shows: [{
            ids: { tmdb: tmdbId },
            seasons: [{
              number: seasonNumber,
              episodes: [{ number: episodeNumber }]
            }]
          }]
        };
      } else {
        payload = { shows: [{ ids: { tmdb: tmdbId } }] };
      }
    }

    await simklApi.post(endpoint, payload);
    invalidateWatchingShowsCache();
    if (!watched) {
      if (type === 'movie' || (type === 'show' && seasonNumber == null)) {
        db.prepare('DELETE FROM watched_tmdb WHERE tmdb_id = ? AND type = ?').run(tmdbId, type);
      }
    }
    const detail = (type === 'show' || type === 'episode') && seasonNumber != null ? `S${seasonNumber}E${episodeNumber}` : type;
    console.log('%s', safeLogValue(`[SimklSync] ${watched ? 'Pushed watched' : 'Removed watched'} for ${detail} (TMDB ${tmdbId}) to Simkl`).replace(/\n|\r/g, ''));
  } catch (error) {
    console.error('%s', safeLogValue(`[SimklSync] Failed to ${watched ? 'push watched' : 'remove watched'} to Simkl: ${error.message}`).replace(/\n|\r/g, ''));
  }
};

/**
 * Dry run of pushing local watched items from Atlas to Simkl
 */
const pushDryRun = async () => {
  const movies = db.prepare('SELECT title, year, tmdb_id FROM movies WHERE watched = 1 AND tmdb_id IS NOT NULL').all();
  const shows = db.prepare('SELECT title, year, tmdb_id FROM shows WHERE watched = 1 AND tmdb_id IS NOT NULL').all();

  console.log(`[SimklSync Dry Run] Found ${movies.length} watched movies and ${shows.length} watched shows in local DB ready for Simkl.`);
  return {
    moviesCount: movies.length,
    showsCount: shows.length,
    movies,
    shows
  };
};

/**
 * Push local watched items from Atlas to Simkl
 * POST /sync/history
 */
const pushWatchedToSimkl = async () => {
  try {
    const movies = db.prepare('SELECT tmdb_id FROM movies WHERE watched = 1 AND tmdb_id IS NOT NULL').all();
    const shows = db.prepare('SELECT tmdb_id FROM shows WHERE watched = 1 AND tmdb_id IS NOT NULL').all();
    const watchedEps = db.prepare(`
      SELECT s.tmdb_id, e.season_number, e.episode_number
      FROM episodes e
      JOIN shows s ON e.show_id = s.id
      WHERE e.watched = 1 AND s.tmdb_id IS NOT NULL AND s.watched = 0
    `).all();

    // Group episode watched items by show
    const showEpMap = {};
    for (const ep of watchedEps) {
      if (!showEpMap[ep.tmdb_id]) showEpMap[ep.tmdb_id] = {};
      if (!showEpMap[ep.tmdb_id][ep.season_number]) showEpMap[ep.tmdb_id][ep.season_number] = [];
      showEpMap[ep.tmdb_id][ep.season_number].push({ number: ep.episode_number });
    }

    const showPayloads = shows.map(s => ({ ids: { tmdb: s.tmdb_id } }));
    for (const [tmdbId, seasonsObj] of Object.entries(showEpMap)) {
      const seasons = Object.entries(seasonsObj).map(([seasonNum, eps]) => ({
        number: Number(seasonNum),
        episodes: eps
      }));
      showPayloads.push({ ids: { tmdb: Number(tmdbId) }, seasons });
    }

    const payload = {
      movies: movies.map(m => ({ ids: { tmdb: m.tmdb_id } })),
      shows: showPayloads
    };

    if (payload.movies.length === 0 && payload.shows.length === 0) {
      console.log('[SimklSync] No local watched items to push to Simkl.');
      return { moviesPushed: 0, showsPushed: 0 };
    }

    await simklApi.post('/sync/history', payload);
    console.log(`[SimklSync] Pushed ${payload.movies.length} movies and ${payload.shows.length} shows/episodes to Simkl`);
    return { moviesPushed: payload.movies.length, showsPushed: payload.shows.length };
  } catch (error) {
    console.error('[SimklSync] Failed to push watched items to Simkl:', error.message);
    throw error;
  }
};

const syncWatchedAnime = async () => {
  try {
    const response = await simklApi.get('/sync/all-items/anime?extended=full&episode_watched_at=yes&include_all_episodes=yes');
    const animeList = response.data.anime || [];
    if (!animeList.length) return 0;

    const count = db.transaction((list) => {
      let localCount = 0;
      const insertWatched = db.prepare('INSERT OR REPLACE INTO watched_tmdb (tmdb_id, type) VALUES (?, ?)');
      const insertHistory = db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime) VALUES (?, ?, ?, ?, ?, ?)');
      const getShowByTmdb = db.prepare('SELECT id, runtime FROM shows WHERE tmdb_id = ?');
      const updateShowWatched = db.prepare('UPDATE shows SET watched = 1 WHERE id = ?');
      const airedOrOnDisk = "AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime')))";
      const getEpInfo = db.prepare(`SELECT runtime, (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime'))) as is_released FROM episodes WHERE show_id = ? AND season_number = ? AND episode_number = ?`);
      const updateEpWatched = db.prepare(`UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?) WHERE show_id = ? AND season_number = ? AND episode_number = ? ${airedOrOnDisk}`);

      for (const item of list) {
        const tmdbId = item.ids?.tmdb || item.anime?.ids?.tmdb || item.show?.ids?.tmdb;
        if (!tmdbId) continue;

        const showWatchedAt = item.last_watched_at || item.watched_at || new Date().toISOString();

        if (item.status === 'completed') {
          insertWatched.run(tmdbId, 'show');
        }

        const show = getShowByTmdb.get(tmdbId);
        if (show && item.status === 'completed') {
          const allWatched = db.prepare(`SELECT COUNT(*) as total, SUM(watched) as watched_count FROM episodes WHERE show_id = ? AND season_number > 0 ${airedOrOnDisk}`).get(show.id);
          if (allWatched && allWatched.total > 0 && allWatched.total === allWatched.watched_count) {
            updateShowWatched.run(show.id);
          }
        }

        if (Array.isArray(item.seasons) && item.seasons.length > 0) {
          for (const season of item.seasons) {
            const seasonNum = season.number || 1;
            if (Array.isArray(season.episodes)) {
              for (const ep of season.episodes) {
                const epNum = ep.number;
                const epWatchedAt = ep.last_watched_at || ep.watched_at || showWatchedAt;
                let rt = ep.runtime || null;
                if (show) {
                  const localEp = getEpInfo.get(show.id, seasonNum, epNum);
                  if (localEp && !localEp.is_released) {
                    continue;
                  }
                  rt = localEp ? localEp.runtime : show.runtime;
                  updateEpWatched.run(epWatchedAt, show.id, seasonNum, epNum);
                }
                insertHistory.run(tmdbId, 'episode', seasonNum, epNum, epWatchedAt, rt);
              }
            }
          }
        } else if (Array.isArray(item.episodes) && item.episodes.length > 0) {
          for (const ep of item.episodes) {
            const epNum = ep.number;
            const epWatchedAt = ep.last_watched_at || ep.watched_at || showWatchedAt;
            let rt = ep.runtime || (show ? show.runtime : null);
            if (show) {
              const localEp = getEpInfo.get(show.id, 1, epNum);
              if (localEp && !localEp.is_released) {
                continue;
              }
              rt = localEp ? localEp.runtime : rt;
              updateEpWatched.run(epWatchedAt, show.id, 1, epNum);
            }
            insertHistory.run(tmdbId, 'episode', 1, epNum, epWatchedAt, rt);
          }
        }

        if (item.status === 'completed') {
          insertHistory.run(tmdbId, 'show', null, null, showWatchedAt, show ? show.runtime : null);
          if (show) {
            const allEps = db.prepare(`SELECT season_number, episode_number, runtime FROM episodes WHERE show_id = ? ${airedOrOnDisk}`).all(show.id);
            for (const ep of allEps) {
              insertHistory.run(tmdbId, 'episode', ep.season_number, ep.episode_number, showWatchedAt, ep.runtime || show.runtime || null);
            }
            db.prepare(`UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?) WHERE show_id = ? ${airedOrOnDisk}`).run(showWatchedAt, show.id);
          }
        }

        if (show) localCount++;
      }
      return localCount;
    })(animeList);

    console.log(`[SimklSync] Synced ${count} watched anime (${animeList.length} anime items returned from Simkl)`);
    return count;
  } catch (error) {
    if (error.response?.status === 401) {
      return 0;
    }
    console.error('[SimklSync] Failed to sync watched anime:', error.message);
    return 0;
  }
};

const syncWatched = async () => {
  if (!getSimklClientId() || !getSimklAccessToken()) {
    return { skipped: true, message: 'Simkl is not connected.' };
  }
  const enabled = db.prepare("SELECT value FROM settings WHERE key = 'simklWatchedSync'").get();
  if (!enabled || enabled.value !== 'true') {
    console.log('[SimklSync] Simkl watched sync is disabled in Settings.');
    return { skipped: true, message: 'Simkl watched sync is disabled in Settings.' };
  }
  console.log('[SimklSync] Starting watched status sync...');
  // Pull from Simkl to update local database (movies, shows, anime)
  const movieCount = await syncWatchedMovies();
  const showCount = await syncWatchedShows();
  const animeCount = await syncWatchedAnime();
  const summary = `Synced ${movieCount} movies, ${showCount} shows, ${animeCount} anime from Simkl.`;
  console.log(`[SimklSync] ${summary}`);
  invalidateWatchingShowsCache();
  return summary;
};

let _watchingShowsCache = null;
let _watchingShowsCacheTime = 0;
const WATCHING_SHOWS_CACHE_TTL = 300_000; // 5 minutes

function invalidateWatchingShowsCache() {
  _watchingShowsCache = null;
  _watchingShowsCacheTime = 0;
}

const normalizeWatchingItem = (item) => {
  const tmdbId = item.show?.ids?.tmdb || item.ids?.tmdb || null;
  return {
    tmdbId: tmdbId ? String(tmdbId) : null,
    simklId: item.show?.ids?.simkl || item.ids?.simkl || null,
    title: item.show?.title || item.title || '',
    status: item.status || null,
    lastWatched: item.last_watched || null,
    nextToWatch: item.next_to_watch || null,
    watchedEpisodesCount: Number(item.watched_episodes_count) || 0,
    totalEpisodesCount: Number(item.total_episodes_count) || 0,
    notAiredEpisodesCount: Number(item.not_aired_episodes_count) || 0,
    runtime: item.show?.runtime || null,
    poster: item.show?.poster || null,
    seasons: Array.isArray(item.seasons) ? item.seasons : []
  };
};

/**
 * Load Simkl shows/anime currently in the "watching" list, including episode
 * watched state, for the tracker's Up Next feed.
 */
const getWatchingShows = async (force = false) => {
  if (!getSimklClientId() || !getSimklAccessToken()) return [];
  if (!force && _watchingShowsCache && Date.now() - _watchingShowsCacheTime < WATCHING_SHOWS_CACHE_TTL) {
    return _watchingShowsCache;
  }
  try {
    const [showsRes, animeRes] = await Promise.all([
      simklApi.get('/sync/all-items/shows/watching?extended=full&episode_watched_at=yes&include_all_episodes=yes'),
      simklApi.get('/sync/all-items/anime/watching?extended=full&episode_watched_at=yes&include_all_episodes=yes').catch(() => ({ data: {} }))
    ]);
    const items = [
      ...(showsRes.data?.shows || []),
      ...(animeRes.data?.anime || [])
    ];
    const byTmdb = new Map();
    for (const raw of items) {
      const item = normalizeWatchingItem(raw);
      if (!item.tmdbId || item.status !== 'watching') continue;
      if (!byTmdb.has(item.tmdbId)) byTmdb.set(item.tmdbId, item);
    }
    _watchingShowsCache = [...byTmdb.values()];
    _watchingShowsCacheTime = Date.now();
    return _watchingShowsCache;
  } catch (error) {
    if (error.response?.status === 401) {
      console.log('[SimklSync] Cannot load watching shows — OAuth token required.');
    } else {
      console.error('[SimklSync] Failed to load watching shows:', error.message);
    }
    return _watchingShowsCache || [];
  }
};

/**
 * Check a single movie's watched status on Simkl and update the local DB if watched.
 * @param {object} movie - Movie row from the local database (needs id, tmdb_id, runtime)
 * @returns {Promise<boolean>} true if marked watched from Simkl
 */
const syncMovieWatchedStatus = async (movie) => {
  if (!movie?.tmdb_id) return false;
  if (!getSimklClientId() || !getSimklAccessToken()) return false;

  try {
    const response = await simklApi.get('/sync/all-items/movies?extended=full');
    const moviesList = response.data?.movies || [];
    const targetTmdb = String(movie.tmdb_id);
    const match = moviesList.find(
      (item) => String(item.ids?.tmdb || item.movie?.ids?.tmdb || '') === targetTmdb
    );
    if (!match) return false;

    const isCompleted = match.status === 'completed' || Boolean(match.watched_at || match.last_watched_at);
    if (!isCompleted) return false;

    const watchedAt = match.last_watched_at || match.watched_at || new Date().toISOString();
    const runtime = match.runtime || movie.runtime || null;

    db.transaction(() => {
      db.prepare('INSERT OR REPLACE INTO watched_tmdb (tmdb_id, type) VALUES (?, ?)').run(movie.tmdb_id, 'movie');
      db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime) VALUES (?, ?, ?, ?, ?, ?)')
        .run(movie.tmdb_id, 'movie', null, null, watchedAt, runtime);
      db.prepare('UPDATE movies SET watched = 1, watched_at = COALESCE(watched_at, ?) WHERE id = ?')
        .run(watchedAt, movie.id);
    })();

    return true;
  } catch (error) {
    if (error.response?.status === 401) {
      console.log('[SimklSync] Cannot check movie watched status — OAuth token invalid/expired.');
      return false;
    }
    console.error('[SimklSync] Failed to check movie watched status:', error.message);
    return false;
  }
};

/**
 * Check a single show's watched status (and episode progress) on Simkl and update the local DB.
 * Checks both Simkl shows and anime lists.
 * @param {object} show - Show row from the local database (needs id, tmdb_id, runtime)
 * @returns {Promise<boolean>} true if any watched state was synced
 */
const syncShowWatchedStatus = async (show) => {
  if (!show?.tmdb_id) return false;
  if (!getSimklClientId() || !getSimklAccessToken()) return false;

  try {
    const targetTmdb = String(show.tmdb_id);
    let match = null;

    const showsRes = await simklApi.get('/sync/all-items/shows?extended=full&episode_watched_at=yes&include_all_episodes=yes');
    const showsList = showsRes.data?.shows || [];
    match = showsList.find((item) => String(item.ids?.tmdb || item.show?.ids?.tmdb || '') === targetTmdb);

    if (!match) {
      const animeRes = await simklApi.get('/sync/all-items/anime?extended=full&episode_watched_at=yes&include_all_episodes=yes');
      const animeList = animeRes.data?.anime || [];
      match = animeList.find((item) => String(item.ids?.tmdb || item.show?.ids?.tmdb || '') === targetTmdb);
    }

    if (!match) return false;

    const showWatchedAt = match.last_watched_at || match.watched_at || new Date().toISOString();
    const airedOrOnDisk = "AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime')))";

    let syncedAny = false;

    db.transaction(() => {
      const insertWatched = db.prepare('INSERT OR REPLACE INTO watched_tmdb (tmdb_id, type) VALUES (?, ?)');
      const insertHistory = db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime) VALUES (?, ?, ?, ?, ?, ?)');
      const getEpInfo = db.prepare(`SELECT runtime, (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime'))) as is_released FROM episodes WHERE show_id = ? AND season_number = ? AND episode_number = ?`);
      const updateEpWatched = db.prepare(`UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?) WHERE show_id = ? AND season_number = ? AND episode_number = ? ${airedOrOnDisk}`);

      if (Array.isArray(match.seasons) && match.seasons.length > 0) {
        for (const season of match.seasons) {
          const seasonNum = season.number;
          if (!Array.isArray(season.episodes)) continue;
          for (const ep of season.episodes) {
            const epNum = ep.number;
            const epWatchedAt = ep.last_watched_at || ep.watched_at || showWatchedAt;
            const localEp = getEpInfo.get(show.id, seasonNum, epNum);
            if (localEp && !localEp.is_released) continue;
            const rt = localEp ? localEp.runtime : show.runtime;
            updateEpWatched.run(epWatchedAt, show.id, seasonNum, epNum);
            insertHistory.run(show.tmdb_id, 'episode', seasonNum, epNum, epWatchedAt, rt);
            syncedAny = true;
          }
        }
      }

      if (match.status === 'completed') {
        insertWatched.run(show.tmdb_id, 'show');
        insertHistory.run(show.tmdb_id, 'show', null, null, showWatchedAt, show.runtime || null);
        const allEps = db.prepare(`SELECT season_number, episode_number, runtime FROM episodes WHERE show_id = ? ${airedOrOnDisk}`).all(show.id);
        for (const ep of allEps) {
          insertHistory.run(show.tmdb_id, 'episode', ep.season_number, ep.episode_number, showWatchedAt, ep.runtime || show.runtime || null);
        }
        db.prepare(`UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?) WHERE show_id = ? ${airedOrOnDisk}`).run(showWatchedAt, show.id);

        const allWatched = db.prepare(`SELECT COUNT(*) as total, SUM(watched) as watched_count FROM episodes WHERE show_id = ? AND season_number > 0 ${airedOrOnDisk}`).get(show.id);
        if (allWatched && allWatched.total > 0 && allWatched.total === allWatched.watched_count) {
          db.prepare('UPDATE shows SET watched = 1 WHERE id = ?').run(show.id);
        }
        syncedAny = true;
      }
    })();

    // Deep pass: if Simkl didn't include episode lists, use the match's own
    // last_watched (SxxEyy) to backfill sequentially against local episodes.
    if (!(match.seasons || []).some((se) => (se.episodes || []).length)) {
      try {
        const info = match;
        const watchedCount = Number(info.watched_episodes_count) || 0;
        const lastWatched = String(info.last_watched || '').toUpperCase();
        const m = lastWatched.match(/S(\d{1,2})E(\d{1,4})/);
        if (watchedCount > 0 && m) {
          const lastSeason = parseInt(m[1], 10);
          const lastEpisode = parseInt(m[2], 10);
          const watchedAt = info.last_watched_at || new Date().toISOString();
          const eps = db.prepare("SELECT id, season_number, episode_number, runtime, watched FROM episodes WHERE show_id = ? AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now','localtime'))) ORDER BY season_number ASC, episode_number ASC").all(show.id);
          const cutoff = eps.findIndex((e) => e.season_number === lastSeason && e.episode_number === lastEpisode);
          if (cutoff !== -1) {
            const toMark = eps.slice(0, cutoff + 1).filter((e) => !e.watched);
            if (toMark.length > 0) {
              const insertDeepHistory = db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime) VALUES (?, \'episode\', ?, ?, ?, ?)');
              db.transaction(() => {
                for (const ep of toMark) {
                  db.prepare('UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?), watch_progress = 0 WHERE id = ?').run(watchedAt, ep.id);
                  insertDeepHistory.run(show.tmdb_id, ep.season_number, ep.episode_number, watchedAt, ep.runtime);
                }
              })();
              syncedAny = true;
            }
          }
        }
      } catch (deepErr) {
        console.error(`[SimklSync] Deep show refresh check failed for TMDB ${show.tmdb_id}:`, deepErr.message);
      }
    }

    return syncedAny;
  } catch (error) {
    if (error.response?.status === 401) {
      console.log('[SimklSync] Cannot check show watched status — OAuth token invalid/expired.');
      return false;
    }
    console.error('[SimklSync] Failed to check show watched status:', error.message);
    return false;
  }
};

let _userStatsCache = null;
let _userStatsCacheTime = 0;
const USER_STATS_CACHE_TTL = 300_000; // 5 minutes

const invalidateUserStatsCache = () => {
  _userStatsCache = null;
  _userStatsCacheTime = 0;
};

/**
 * Fetch stats for user from Simkl
 * GET /users/settings -> GET /users/{user_id}/stats
 */
const getUserStats = async (force = false) => {
  if (!force && _userStatsCache && Date.now() - _userStatsCacheTime < USER_STATS_CACHE_TTL) {
    return _userStatsCache;
  }
  try {
    const settingsRes = await simklApi.get('/users/settings');
    const user = settingsRes.data?.user || {};
    const account = settingsRes.data?.account || {};
    let stats = settingsRes.data?.stats;

    // Simkl official stats endpoint: GET /users/{user_id}/stats
    const userId = account.id;
    if (userId) {
      try {
        const statsRes = await simklApi.get(`/users/${userId}/stats`);
        if (statsRes.data) {
          stats = statsRes.data;
        }
      } catch (statsErr) {
        console.warn(`[Simkl] Failed to fetch /users/${userId}/stats, fallback to settings:`, statsErr.message);
      }
    }

    let moviesWatched = 0;
    let moviesMinutes = 0;
    let showsWatched = 0;
    let episodesWatched = 0;
    let episodesMinutes = 0;
    let totalMinutes = 0;

    if (stats) {
      if (stats.total_mins !== undefined) {
        totalMinutes = stats.total_mins || 0;
        moviesWatched = stats.movies?.completed?.count || 0;
        moviesMinutes = stats.movies?.total_mins || stats.movies?.completed?.mins || 0;

        const tvCompletedShows = stats.tv?.completed?.count || 0;
        const tvWatchingShows = stats.tv?.watching?.count || 0;
        const animeCompletedShows = stats.anime?.completed?.count || 0;
        showsWatched = tvCompletedShows + tvWatchingShows + animeCompletedShows;

        const tvEps = (stats.tv?.completed?.watched_episodes_count || 0) +
                      (stats.tv?.watching?.watched_episodes_count || 0) +
                      (stats.tv?.hold?.watched_episodes_count || 0) +
                      (stats.tv?.dropped?.watched_episodes_count || 0) +
                      (stats.tv?.plantowatch?.watched_episodes_count || 0);
        const animeEps = (stats.anime?.completed?.watched_episodes_count || 0) +
                         (stats.anime?.watching?.watched_episodes_count || 0) +
                         (stats.anime?.hold?.watched_episodes_count || 0) +
                         (stats.anime?.dropped?.watched_episodes_count || 0);

        episodesWatched = tvEps + animeEps;
        episodesMinutes = (stats.tv?.total_mins || 0) + (stats.anime?.total_mins || 0);
      } else {
        moviesWatched = stats.movies?.completed || 0;
        moviesMinutes = stats.movies?.minutes || 0;
        showsWatched = stats.shows?.completed || 0;
        episodesWatched = stats.episodes?.completed || 0;
        episodesMinutes = stats.episodes?.minutes || 0;
        totalMinutes = moviesMinutes + episodesMinutes + (stats.anime?.minutes || 0);
      }
    }

    _userStatsCache = {
      username: user.name || 'Simkl User',
      movies: {
        watched: moviesWatched,
        minutes: moviesMinutes
      },
      shows: {
        watched: showsWatched
      },
      episodes: {
        watched: episodesWatched,
        minutes: episodesMinutes
      },
      totalMinutes: totalMinutes || (moviesMinutes + episodesMinutes)
    };
    _userStatsCacheTime = Date.now();
    return _userStatsCache;
  } catch (error) {
    if (error.response?.status === 401) {
      return { error: 'Simkl authentication required. Connect Simkl in Settings.', authError: true };
    }
    console.error('[Simkl] Failed to fetch user stats:', error.message);
    return { error: 'Failed to fetch Simkl stats.', authError: false };
  }
};

const init = () => {
  // Simkl watched sync is scheduled via automationService ('simkl_watched_sync').
};

module.exports = {
  init,
  getDeviceCode,
  pollDeviceToken,
  syncWatched,
  syncMovieWatchedStatus,
  syncShowWatchedStatus,
  syncWatchedMovies,
  syncWatchedShows,
  syncWatchedAnime,
  getWatchingShows,
  invalidateWatchingShowsCache,
  pushWatchedToSimkl,
  pushDryRun,
  pushToSimklOnWatched,
  getUserStats,
  invalidateUserStatsCache
};
