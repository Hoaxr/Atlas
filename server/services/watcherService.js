const axios = require('axios');
const db = require('../config/database');
const notificationService = require('./notificationService');
const eventBus = require('./eventBus');
const { getSetting } = require('../utils/settings');
const tmdbService = require('./tmdbService');
const presenceTracker = require('./presenceTracker');

// ── Poster cache — avoids DB lookup per session per poll ──
const posterCache = new Map();
const POSTER_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const MAX_POSTER_CACHE = 500;

// Look up a poster from our database by TMDB ID, title + year, or title — reliable fallback for all server types
const resolvePoster = (title, type, altTitles = [], options = {}) => {
  const targetYear = options?.year ? Number(options.year) : null;
  const targetTmdbId = options?.tmdbId ? Number(options.tmdbId) : null;
  if (!title && (!altTitles || altTitles.length === 0) && !targetTmdbId) {
    return { url: null, tmdb_id: null, media_id: null };
  }
  const altKey = Array.isArray(altTitles) ? altTitles.filter(Boolean).join('|') : String(altTitles || '');
  const key = `${type}:${title}:${altKey}:${targetYear || ''}:${targetTmdbId || ''}`;
  const cached = posterCache.get(key);
  if (cached && Date.now() - cached.t < POSTER_CACHE_TTL) return { url: cached.url, tmdb_id: cached.tmdb_id, media_id: cached.media_id };

  let url = null;
  let tmdb_id = null;
  let media_id = null;
  try {
    const rawList = [title, ...(Array.isArray(altTitles) ? altTitles : [altTitles])].filter(Boolean);
    const candidates = [];
    for (const raw of rawList) {
      if (!raw || typeof raw !== 'string') continue;
      const clean = (type === 'episode' || type === 'tv')
        ? (raw.split(/ - S\d+/i)[0] || raw.split(' - S')[0] || raw).trim()
        : raw.trim();
      if (!clean) continue;
      if (!candidates.includes(clean)) candidates.push(clean);

      // Strip year suffix e.g. "Marshals (2026)" -> "Marshals"
      const noYear = clean.replace(/\s*\(\d{4}\)$/, '').trim();
      if (noYear && !candidates.includes(noYear)) candidates.push(noYear);

      // Strip subtitle after colon, dash or en-dash e.g. "Marshals: A Yellowstone Story" -> "Marshals"
      if (clean.includes(':') || clean.includes(' - ') || clean.includes(' – ') || clean.includes(' — ')) {
        const prefix = clean.split(/[:–—]| - /)[0].trim();
        if (prefix && prefix.length >= 2 && !candidates.includes(prefix)) {
          candidates.push(prefix);
          const prefixNoYear = prefix.replace(/\s*\(\d{4}\)$/, '').trim();
          if (prefixNoYear && !candidates.includes(prefixNoYear)) candidates.push(prefixNoYear);
        }
      }
    }

    const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const findRequestPoster = (reqType, imgType) => {
      for (const cand of candidates) {
        const reqRow = db.prepare('SELECT tmdb_id, poster_path FROM requests WHERE type = ? AND title = ? COLLATE NOCASE LIMIT 1').get(reqType, cand);
        if (reqRow?.tmdb_id) {
          return {
            url: reqRow.poster_path
              ? `/api/images/${imgType}/${reqRow.tmdb_id}/poster?path=${encodeURIComponent(reqRow.poster_path)}`
              : `/api/images/${imgType}/${reqRow.tmdb_id}/poster`,
            tmdb_id: reqRow.tmdb_id
          };
        }
      }
      return null;
    };

    const findLibraryMatch = (table) => {
      if (targetTmdbId) {
        const byTmdb = db.prepare(`SELECT id, tmdb_id, title, year FROM ${table} WHERE tmdb_id = ?`).get(targetTmdbId);
        if (byTmdb?.tmdb_id) return byTmdb;
      }

      if (targetYear) {
        for (const cand of candidates) {
          const row = db.prepare(`SELECT id, tmdb_id, title, year FROM ${table} WHERE title = ? COLLATE NOCASE AND year = ?`).get(cand, targetYear);
          if (row?.tmdb_id) return row;
        }
        for (const cand of candidates) {
          if (cand.length >= 3) {
            const row = db.prepare(`SELECT id, tmdb_id, title, year FROM ${table} WHERE title LIKE ? COLLATE NOCASE AND year = ? LIMIT 1`).get(`${cand}:%`, targetYear);
            if (row?.tmdb_id) return row;
          }
        }
      }

      for (const cand of candidates) {
        const row = db.prepare(`SELECT id, tmdb_id, title, year FROM ${table} WHERE title = ? COLLATE NOCASE`).get(cand);
        if (row?.tmdb_id) return row;
      }
      for (const cand of candidates) {
        if (cand.length >= 3) {
          const row = db.prepare(`SELECT id, tmdb_id, title, year FROM ${table} WHERE title LIKE ? COLLATE NOCASE LIMIT 1`).get(`${cand}:%`);
          if (row?.tmdb_id) return row;
        }
      }

      const cNorms = candidates.map(norm).filter(Boolean);
      const allRows = db.prepare(`SELECT id, tmdb_id, title, year FROM ${table}`).all();
      if (targetYear) {
        const yearMatch = allRows.find(r => cNorms.includes(norm(r.title)) && Number(r.year) === targetYear);
        if (yearMatch?.tmdb_id) return yearMatch;
      }
      return allRows.find(r => cNorms.includes(norm(r.title))) || null;
    };

    if (type === 'episode' || type === 'tv') {
      const show = findLibraryMatch('shows');
      if (show?.tmdb_id) {
        url = `/api/images/shows/${show.tmdb_id}/poster`;
        tmdb_id = show.tmdb_id;
        media_id = show.id;
      } else if (targetTmdbId) {
        url = `/api/images/shows/${targetTmdbId}/poster`;
        tmdb_id = targetTmdbId;
      } else {
        const reqHit = findRequestPoster('show', 'shows');
        if (reqHit) { url = reqHit.url; tmdb_id = reqHit.tmdb_id; }
      }
    } else if (type === 'movie') {
      const movie = findLibraryMatch('movies');
      if (movie?.tmdb_id) {
        url = `/api/images/movies/${movie.tmdb_id}/poster`;
        tmdb_id = movie.tmdb_id;
        media_id = movie.id;
      } else if (targetTmdbId) {
        url = `/api/images/movies/${targetTmdbId}/poster`;
        tmdb_id = targetTmdbId;
      } else {
        const reqHit = findRequestPoster('movie', 'movies');
        if (reqHit) { url = reqHit.url; tmdb_id = reqHit.tmdb_id; }
      }
    }
  } catch { /* ignore */ }

  // LRU eviction
  if (posterCache.size >= MAX_POSTER_CACHE) {
    const oldest = posterCache.keys().next().value;
    posterCache.delete(oldest);
  }
  posterCache.set(key, { url, tmdb_id, media_id, t: Date.now() });
  return { url, tmdb_id, media_id };
};

// ── TMDB fallback cache for deleted library items in stats ──
const tmdbFallbackCache = new Map();
const tmdbFallbackInFlight = new Map();
const TMDB_FALLBACK_TTL = 60 * 60 * 1000; // 1 hour

const resolvePosterWithFallback = async (title, type) => {
  const local = resolvePoster(title, type);
  if (local.url || !title) return local;

  const isShow = type === 'episode' || type === 'tv';
  const cleanTitle = (isShow ? (title.split(/ - S\d+/i)[0] || title.split(' - S')[0] || title) : title).trim();
  if (!cleanTitle) return local;

  const cacheKey = `${isShow ? 'tv' : 'movie'}:${cleanTitle.toLowerCase()}`;
  const cached = tmdbFallbackCache.get(cacheKey);
  if (cached && Date.now() - cached.t < TMDB_FALLBACK_TTL) {
    return { url: cached.url, tmdb_id: cached.tmdb_id, media_id: null };
  }

  if (tmdbFallbackInFlight.has(cacheKey)) {
    return tmdbFallbackInFlight.get(cacheKey);
  }

  const promise = (async () => {
    let result = { url: null, tmdb_id: null, media_id: null };
    try {
      const yearMatch = cleanTitle.match(/\((\d{4})\)$/);
      const year = yearMatch ? yearMatch[1] : null;
      const query = cleanTitle.replace(/\s*\(\d{4}\)$/, '').trim();
      const hits = isShow
        ? await tmdbService.searchShows(query)
        : await tmdbService.searchMovies(query);

      if (Array.isArray(hits) && hits.length > 0) {
        const withPoster = hits.filter(h => h?.id && h?.poster_path);
        const pool = withPoster.length > 0 ? withPoster : hits.filter(h => h?.id);
        let match = null;
        if (year) {
          match = pool.find(h => (h.release_date || h.first_air_date || '').startsWith(year));
        }
        if (!match) match = pool[0];
        if (match?.id) {
          const imgType = isShow ? 'shows' : 'movies';
          result = {
            url: match.poster_path
              ? `/api/images/${imgType}/${match.id}/poster?path=${encodeURIComponent(match.poster_path)}`
              : `/api/images/${imgType}/${match.id}/poster`,
            tmdb_id: match.id,
            media_id: null
          };
        }
      }
    } catch { /* ignore TMDB lookup errors */ }

    if (tmdbFallbackCache.size >= MAX_POSTER_CACHE) {
      const oldest = tmdbFallbackCache.keys().next().value;
      tmdbFallbackCache.delete(oldest);
    }
    tmdbFallbackCache.set(cacheKey, { ...result, t: Date.now() });
    return result;
  })();

  tmdbFallbackInFlight.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    tmdbFallbackInFlight.delete(cacheKey);
  }
};

const simklService = require('./simklService');

class WatcherService {
  constructor() {
    // Ensure player column exists (self-healing migration)
    try { db.exec("ALTER TABLE play_history ADD COLUMN player TEXT;"); } catch { /* ignore */ }
    
    this.resolvePoster = resolvePoster;
    this.activeSessions = new Map(); // Track sessionId -> currentTitle to detect new sessions and autoplay title changes
    this.autoWatchedSet = new Set(); // Track sessions already auto-marked to avoid duplicate calls
    this.recordedPlayMap = new Map(); // Cooldown map: key = `${user}:${title}`, value = timestamp
    this.recentPlaybackNotifications = new Map(); // Cooldown map: key = `${user}:${title}`, value = timestamp
    this.pollInterval = null;

    this.cleanupDuplicatePlayHistory();

    if (process.env.NODE_ENV !== 'test') {
      this.startPolling();
      const t2 = setTimeout(() => this.backfillUnsyncedHistory(), 3000);
      t2.unref?.();
    }
  }

  cleanupDuplicatePlayHistory() {
    try {
      const all = db.prepare('SELECT id, user, title, created_at FROM play_history ORDER BY id ASC').all();
      const keepIds = new Set();
      const lastSeen = new Map();
      const DUPE_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours

      for (const row of all) {
        const key = `${row.user}:::${row.title}`;
        const time = new Date(row.created_at.replace(' ', 'T') + (row.created_at.includes('Z') ? '' : 'Z')).getTime();
        const prevTime = lastSeen.get(key);
        if (!prevTime || (time - prevTime) > DUPE_WINDOW_MS) {
          keepIds.add(row.id);
          lastSeen.set(key, time);
        }
      }

      const duplicateIds = all.filter(r => !keepIds.has(r.id)).map(r => r.id);
      if (duplicateIds.length > 0) {
        db.prepare(`DELETE FROM play_history WHERE id IN (${duplicateIds.map(() => '?').join(',')})`).run(...duplicateIds);
        console.log(`[WatcherService] Cleaned up ${duplicateIds.length} duplicate play history records from pause/resume flaps`);
      }
    } catch (err) {
      console.error('[WatcherService] Failed to clean up duplicate play history:', err.message);
    }
  }

  formatEta(remainingMs, fromTimestamp = Date.now()) {
    if (!remainingMs || remainingMs <= 0) return null;
    const etaTime = new Date(fromTimestamp + remainingMs);
    const timezone = getSetting('timezone') || 'Europe/Amsterdam';
    const options = {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    };
    if (timezone) {
      try {
        options.timeZone = timezone;
        return etaTime.toLocaleTimeString('nl-NL', options);
      } catch {
        // Fall back if invalid timezone
      }
    }
    return etaTime.toLocaleTimeString('nl-NL', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  cleanUntrackedWatchHistory() {
    try {
      const setting = getSetting('autoWatchUser');
      if (setting && setting.trim() === '*') {
        return { cleaned: 0 };
      }

      let allowedUsers = [];
      if (setting && setting.trim() !== '') {
        allowedUsers = setting.split(',').map(u => u.trim().toLowerCase()).filter(Boolean);
      } else {
        const authUsername = getSetting('authUsername');
        if (authUsername && authUsername.trim() !== '') {
          allowedUsers.push(authUsername.trim().toLowerCase());
        }
        const adminRows = db.prepare("SELECT username FROM users WHERE role = 'admin'").all();
        for (const a of adminRows) {
          if (a.username) allowedUsers.push(a.username.trim().toLowerCase());
        }
      }

      if (allowedUsers.length === 0) return { cleaned: 0 };

      const allUsers = db.prepare("SELECT id, username FROM users").all();
      const allowedUserIds = new Set(
        allUsers
          .filter(u => allowedUsers.includes((u.username || '').trim().toLowerCase()))
          .map(u => u.id)
      );

      const allPlays = db.prepare("SELECT * FROM play_history WHERE user IS NOT NULL").all();
      const untrackedPlays = allPlays.filter(p => !allowedUsers.includes((p.user || '').trim().toLowerCase()));

      const cleanTitle = (raw) => (raw || '').replace(/\s*\(\d{4}\)\s*$/, '').trim();
      let cleanedCount = 0;
      const purgedPlayIds = [];

      for (const play of untrackedPlays) {
        if (!play.title) continue;

        const alsoTracked = allPlays.some(p => p.title === play.title && allowedUsers.includes((p.user || '').trim().toLowerCase()));
        if (alsoTracked) {
          purgedPlayIds.push(play.id);
          continue;
        }

        if (play.type === 'movie') {
          const cleaned = cleanTitle(play.title);
          const movie = db.prepare('SELECT id, tmdb_id FROM movies WHERE title = ? COLLATE NOCASE OR title = ? COLLATE NOCASE').get(play.title, cleaned);
          if (movie?.tmdb_id) {
            const hist = db.prepare("SELECT id, user_id, watched_at FROM watch_history WHERE tmdb_id = ? AND type = 'movie'").get(movie.tmdb_id);
            // If watch_history is owned by an allowed user, preserve it
            if (hist?.user_id && allowedUserIds.has(hist.user_id)) {
              purgedPlayIds.push(play.id);
              continue;
            }
            // If watched_at was recorded AFTER this untracked play (e.g. marked watched later), preserve it
            if (hist?.watched_at && play.created_at) {
              const histTime = new Date(hist.watched_at).getTime();
              const playTime = new Date(play.created_at.includes('T') ? play.created_at : play.created_at.replace(' ', 'T') + 'Z').getTime();
              if (histTime > playTime + 60000) {
                purgedPlayIds.push(play.id);
                continue;
              }
            }
            const del = db.prepare("DELETE FROM watch_history WHERE tmdb_id = ? AND type = 'movie'").run(movie.tmdb_id);
            if (del.changes > 0) cleanedCount++;
            db.prepare("UPDATE movies SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE id = ?").run(movie.id);
            purgedPlayIds.push(play.id);
          }
        } else if (play.type === 'episode') {
          const match = play.title.match(/^(.*) - S(\d+)E(\d+)$/i);
          if (match) {
            const [, rawShowTitle, seasonStr, epStr] = match;
            const sNum = parseInt(seasonStr, 10);
            const eNum = parseInt(epStr, 10);
            const cleanedShowTitle = cleanTitle(rawShowTitle);
            const show = db.prepare('SELECT id, tmdb_id FROM shows WHERE title = ? COLLATE NOCASE OR title = ? COLLATE NOCASE').get(rawShowTitle, cleanedShowTitle);
            if (show?.tmdb_id) {
              const hist = db.prepare("SELECT id, user_id, watched_at FROM watch_history WHERE tmdb_id = ? AND type = 'episode' AND season_number = ? AND episode_number = ?").get(show.tmdb_id, sNum, eNum);
              // If watch_history is owned by an allowed user, preserve it
              if (hist?.user_id && allowedUserIds.has(hist.user_id)) {
                purgedPlayIds.push(play.id);
                continue;
              }
              // If watched_at was recorded AFTER this untracked play (e.g. user marked it watched later), preserve it
              if (hist?.watched_at && play.created_at) {
                const histTime = new Date(hist.watched_at).getTime();
                const playTime = new Date(play.created_at.includes('T') ? play.created_at : play.created_at.replace(' ', 'T') + 'Z').getTime();
                if (histTime > playTime + 60000) {
                  purgedPlayIds.push(play.id);
                  continue;
                }
              }
              const del = db.prepare("DELETE FROM watch_history WHERE tmdb_id = ? AND type = 'episode' AND season_number = ? AND episode_number = ?").run(show.tmdb_id, sNum, eNum);
              if (del.changes > 0) cleanedCount++;
              db.prepare("UPDATE episodes SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE show_id = ? AND season_number = ? AND episode_number = ?").run(show.id, sNum, eNum);
              purgedPlayIds.push(play.id);
            }
          }
        }
      }

      // Also clean any watch_history entries directly assigned to untracked users
      for (const u of allUsers) {
        if (!allowedUsers.includes((u.username || '').trim().toLowerCase())) {
          const directDel = db.prepare("DELETE FROM watch_history WHERE user_id = ?").run(u.id);
          if (directDel.changes > 0) cleanedCount += directDel.changes;
        }
      }

      // Purge the untracked play_history records so they can never repeatedly re-trigger cleanup
      if (purgedPlayIds.length > 0) {
        const placeholders = purgedPlayIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM play_history WHERE id IN (${placeholders})`).run(...purgedPlayIds);
      }

      db.prepare(`
        UPDATE shows
        SET watched = 0
        WHERE id NOT IN (SELECT DISTINCT show_id FROM episodes WHERE watched = 1);
      `).run();

      db.prepare(`
        UPDATE shows
        SET watched = 1
        WHERE id IN (
          SELECT show_id 
          FROM episodes 
          WHERE season_number > 0
          GROUP BY show_id 
          HAVING COUNT(*) > 0 AND SUM(watched) = COUNT(*)
        );
      `).run();

      db.prepare(`
        UPDATE episodes
        SET watch_progress = 0
        WHERE show_id NOT IN (SELECT DISTINCT show_id FROM episodes WHERE watched = 1);
      `).run();

      if (cleanedCount > 0) {
        console.log(`[WatcherService] Cleaned ${cleanedCount} watch_history entries from untracked users`);
      }
      return { cleaned: cleanedCount };
    } catch (err) {
      console.error('[WatcherService] Failed cleanUntrackedWatchHistory:', err.message);
      return { error: err.message };
    }
  }

  async backfillUnsyncedHistory() {
    try {
      const recentPlays = db.prepare("SELECT * FROM play_history ORDER BY id DESC LIMIT 50").all();
      const cleanTitle = (raw) => (raw || '').replace(/\s*\(\d{4}\)\s*$/, '').trim();

      for (const play of recentPlays) {
        if (!play.title || !this.shouldTrackUser(play.user)) continue;
        const watchedAt = play.created_at ? (play.created_at.includes('T') ? play.created_at : play.created_at.replace(' ', 'T') + 'Z') : new Date().toISOString();
        const userRow = play.user ? db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(play.user) : null;
        const userId = userRow?.id || null;

        if (play.type === 'movie') {
          const cleaned = cleanTitle(play.title);
          const movie = db.prepare('SELECT id, tmdb_id, runtime FROM movies WHERE title = ? COLLATE NOCASE OR title = ? COLLATE NOCASE').get(play.title, cleaned);

          let tmdbId = movie?.tmdb_id;
          const runtime = movie?.runtime || null;

          if (!tmdbId) {
            try {
              const tmdbResults = await tmdbService.searchMovies(cleaned);
              if (tmdbResults && tmdbResults.length > 0) {
                tmdbId = tmdbResults[0].id;
              }
            } catch { /* ignore */ }
          }

          if (tmdbId) {
            try {
              const existing = db.prepare('SELECT id FROM watch_history WHERE tmdb_id = ? AND type = ?').get(tmdbId, 'movie');
              if (!existing) {
                db.prepare('INSERT INTO watch_history (tmdb_id, type, watched_at, runtime, user_id) VALUES (?, ?, ?, ?, ?)').run(tmdbId, 'movie', watchedAt, runtime, userId);
                console.log(`[WatcherService] Backfilled watch_history for movie "${play.title}" (TMDB: ${tmdbId})`);
              }
              if (movie) {
                db.prepare('UPDATE movies SET watched = 1, watched_at = COALESCE(watched_at, ?), watch_progress = 0 WHERE id = ?').run(watchedAt, movie.id);
              }
            } catch { /* ignore */ }
          }
        } else if (play.type === 'episode') {
          const match = play.title.match(/^(.*) - S(\d+)E(\d+)$/i);
          if (match) {
            const [, rawShowTitle, seasonStr, epStr] = match;
            const seasonNum = parseInt(seasonStr, 10);
            const epNum = parseInt(epStr, 10);
            const cleanedShowTitle = cleanTitle(rawShowTitle);

            const show = db.prepare('SELECT id, tmdb_id FROM shows WHERE title = ? COLLATE NOCASE OR title = ? COLLATE NOCASE').get(rawShowTitle, cleanedShowTitle);
            let tmdbId = show?.tmdb_id;

            if (!tmdbId) {
              try {
                const tmdbResults = await tmdbService.searchShows(cleanedShowTitle);
                if (tmdbResults && tmdbResults.length > 0) {
                  tmdbId = tmdbResults[0].id;
                }
              } catch { /* ignore */ }
            }

            if (tmdbId) {
              try {
                const existing = db.prepare('SELECT id FROM watch_history WHERE tmdb_id = ? AND type = ? AND season_number = ? AND episode_number = ?').get(tmdbId, 'episode', seasonNum, epNum);
                if (!existing) {
                  db.prepare('INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(tmdbId, 'episode', seasonNum, epNum, watchedAt, null, userId);
                  console.log(`[WatcherService] Backfilled watch_history for episode "${play.title}" (TMDB: ${tmdbId})`);
                }
                if (show) {
                  db.prepare('UPDATE episodes SET watched = 1, watched_at = COALESCE(watched_at, ?), watch_progress = 0 WHERE show_id = ? AND season_number = ? AND episode_number = ?').run(watchedAt, show.id, seasonNum, epNum);
                }
              } catch { /* ignore */ }
            }
          }
        }
      }
    } catch (err) {
      console.error('[WatcherService] Failed backfillUnsyncedHistory:', err.message);
    }
  }

  shouldTrackUser(sessionUser) {
    if (!sessionUser) return false;

    const setting = getSetting('autoWatchUser');
    if (setting && setting.trim() !== '') {
      if (setting.trim() === '*') return true;
      const allowedUsers = setting.split(',').map(u => u.trim().toLowerCase()).filter(Boolean);
      return allowedUsers.includes(sessionUser.trim().toLowerCase());
    }

    // Default when autoWatchUser setting is empty:
    // Match ONLY the admin user(s) or authUsername so household playback from other users
    // is NOT tracked automatically.
    const authUsername = getSetting('authUsername');
    if (authUsername && authUsername.trim() !== '') {
      if (authUsername.trim().toLowerCase() === sessionUser.trim().toLowerCase()) {
        return true;
      }
    }

    try {
      const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' AND username = ? COLLATE NOCASE").get(sessionUser.trim());
      if (admin) return true;
    } catch { /* ignore */ }

    // If no users exist in DB yet, default to true
    try {
      const userCount = db.prepare("SELECT COUNT(*) as count FROM users").get()?.count || 0;
      if (userCount === 0) return true;
    } catch { /* ignore */ }

    return false;
  }

  startPolling() {
    // Poll every 10 seconds
    this.pollInterval = setInterval(() => {
      this.pollSessions();
    }, 10000);
    this.pollInterval.unref?.();
    // Initial poll
    const initialPoll = setTimeout(() => this.pollSessions(), 1000);
    initialPoll.unref?.();
  }

  stopPolling() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  async getPlexSessions(url, token) {
    try {
      const response = await axios.get(`${url}/status/sessions`, {
        headers: { 'X-Plex-Token': token, 'Accept': 'application/json' },
        timeout: 5000
      });
      const sessions = response.data?.MediaContainer?.Metadata || [];
      return sessions.map(s => {
        // Extract stream details from Media > Part > Stream
        const media = s.Media?.[0] || {};
        const part = media.Part?.[0] || {};
        const streams = part.Stream || [];

        const videoStream = streams.find(st => st.streamType === 1) || {};
        const audioStream = streams.find(st => st.streamType === 2 && st.selected) || streams.find(st => st.streamType === 2) || {};
        const subStream = streams.find(st => st.streamType === 3 && st.selected);

        // Decision labels
        const decisionLabel = (d) => {
          if (!d || d === 'directplay') return 'Direct Play';
          if (d === 'copy') return 'Direct Stream';
          return 'Transcode';
        };

        // Format bandwidth from kbps to Mbps
        const bandwidthKbps = s.Session?.bandwidth;
        const bandwidthMbps = bandwidthKbps ? (bandwidthKbps / 1000).toFixed(1) : null;

        // Format bitrate
        const bitrateKbps = media.bitrate;
        const bitrateMbps = bitrateKbps ? (bitrateKbps / 1000).toFixed(1) : null;

        // Quality label
        const quality = media.videoResolution 
          ? `${media.videoResolution}p${bitrateMbps ? ` (${bitrateMbps} Mbps)` : ''}`
          : (bitrateMbps ? `${bitrateMbps} Mbps` : null);

        // Video label
        const videoLabel = videoStream.codec 
          ? `${videoStream.codec.toUpperCase()}${media.videoResolution ? ` ${media.videoResolution}p` : ''}`
          : null;

        // Audio label
        const audioLabel = audioStream.codec 
          ? `${audioStream.displayTitle || audioStream.codec.toUpperCase()}`
          : null;

        // Subtitle label
        const subtitleLabel = subStream 
          ? `${subStream.displayTitle || subStream.codec?.toUpperCase() || 'Unknown'}`
          : null;

        // ETA calculation
        const remaining = s.duration && s.viewOffset ? s.duration - s.viewOffset : 0;
        const etaStr = this.formatEta(remaining);

        // Build poster URL: try DB lookup first (by TMDB ID / title+year), fall back to Plex thumb
        const altTitles = s.type === 'episode'
          ? [s.originalTitle, s.grandparentSlug]
          : [s.originalTitle];
        let plexTmdbId = null;
        if (Array.isArray(s.Guid)) {
          const tmdbGuid = s.Guid.find(g => typeof g?.id === 'string' && g.id.startsWith('tmdb://'));
          if (tmdbGuid) plexTmdbId = parseInt(tmdbGuid.id.replace('tmdb://', ''), 10) || null;
        }
        if (!plexTmdbId && typeof s.guid === 'string') {
          const m = s.guid.match(/themoviedb:\/\/(\d+)/i);
          if (m) plexTmdbId = parseInt(m[1], 10) || null;
        }
        const dbInfo = resolvePoster(
          s.type === 'episode' ? s.grandparentTitle : s.title,
          s.type,
          altTitles,
          { year: s.type === 'episode' ? (s.grandparentYear || s.parentYear || s.year) : s.year, tmdbId: plexTmdbId }
        );
        const plexThumb = s.type === 'episode' 
          ? (s.grandparentThumb || s.thumb) 
          : s.thumb;
        const posterUrl = dbInfo.url 
          || (plexThumb ? `/api/watcher/image?server=plex&path=${encodeURIComponent(plexThumb)}` : null);

        return {
          id: `plex_${s.sessionKey}`,
          user: s.User?.title || 'Unknown',
          title: s.type === 'episode' ? `${s.grandparentTitle} - S${String(s.parentIndex).padStart(2, '0')}E${String(s.index).padStart(2, '0')}` : s.title,
          type: s.type === 'livetv' ? 'live' : s.type,
          player: s.Player?.product || 'Plex',
          product: s.Player?.product || null,
          platform: s.Player?.platform || null,
          playerDevice: s.Player?.device || null,
          progress: s.viewOffset && s.duration ? (s.viewOffset / s.duration) * 100 : 0,
          timeOffset: s.viewOffset || 0,
          timeTotal: s.duration || 0,
          state: s.Player?.state || 'playing',
          server: 'Plex',
          poster: posterUrl,
          tmdb_id: dbInfo.tmdb_id,
          media_id: dbInfo.media_id,
          // Stream details
          quality,
          videoDecision: decisionLabel(videoStream.decision),
          audioDecision: decisionLabel(audioStream.decision),
          subtitleDecision: subStream ? decisionLabel(subStream.decision) : null,
          videoLabel,
          audioLabel,
          subtitleLabel,
          container: media.container?.toUpperCase() || null,
          location: s.Session?.location?.toUpperCase() || null,
          bandwidth: bandwidthMbps,
          eta: etaStr
        };
      });
    } catch (e) {
      console.error('[WatcherService] Failed to fetch Plex sessions:', e.message);
      return [];
    }
  }

  async getJellyfinSessions(url, apiKey) {
    return this.getEmbyCompatibleSessions(url, apiKey, 'Jellyfin');
  }

  async getEmbySessions(url, apiKey) {
    return this.getEmbyCompatibleSessions(url, apiKey, 'Emby');
  }

  async getEmbyCompatibleSessions(url, apiKey, serverLabel) {
    try {
      const response = await axios.get(`${url}/Sessions`, {
        headers: {
          'Authorization': `MediaBrowser Token="${apiKey}"`,
          'X-Emby-Token': apiKey
        },
        timeout: 5000
      });
      const sessions = response.data || [];
      return sessions.filter(s => s.NowPlayingItem).map(s => {
        let type = s.NowPlayingItem.Type.toLowerCase();
        if (type === 'tvchannel') type = 'live';

        const item = s.NowPlayingItem;
        const streams = item.MediaStreams || [];
        const videoStream = streams.find(st => st.Type === 'Video') || {};
        const audioStream = streams.find(st => st.Type === 'Audio') || {};
        const subIndex = s.PlayState?.SubtitleStreamIndex;
        const subStream = subIndex !== undefined && subIndex !== -1 ? streams.find(st => st.Index === subIndex) : null;

        const playMethod = s.PlayState?.PlayMethod || 'DirectPlay';
        const playMethodLabel = playMethod === 'Transcode' ? 'Transcode' : playMethod === 'DirectStream' ? 'Direct Stream' : 'Direct Play';

        // Quality
        const bitrate = item.MediaSources?.[0]?.Bitrate;
        const bitrateMbps = bitrate ? (bitrate / 1000000).toFixed(1) : null;
        const quality = videoStream.Height 
          ? `${videoStream.Height}p${bitrateMbps ? ` (${bitrateMbps} Mbps)` : ''}`
          : (bitrateMbps ? `${bitrateMbps} Mbps` : null);

        // Video label
        const videoLabel = videoStream.Codec 
          ? `${videoStream.Codec?.toUpperCase()}${videoStream.Height ? ` ${videoStream.Height}p` : ''}`
          : null;

        // Audio label
        const audioLabel = audioStream.Codec
          ? `${audioStream.DisplayTitle || audioStream.Codec?.toUpperCase()}`
          : null;

        // Subtitle label
        const subtitleLabel = subStream
          ? `${subStream.DisplayTitle || subStream.Codec?.toUpperCase() || 'Unknown'}`
          : null;

        // ETA
        const totalTicks = item.RunTimeTicks;
        const posTicks = s.PlayState?.PositionTicks;
        const remaining = totalTicks && posTicks ? Math.floor((totalTicks - posTicks) / 10000) : 0;
        const etaStr = this.formatEta(remaining);

        const title = item.Type === 'Episode' 
            ? `${item.SeriesName} - S${String(item.ParentIndexNumber).padStart(2, '0')}E${String(item.IndexNumber).padStart(2, '0')}` 
            : item.Name;

        const altTitles = item.Type === 'Episode'
          ? [item.OriginalTitle, item.SeriesName]
          : [item.OriginalTitle];
        const embyTmdbId = item.ProviderIds?.Tmdb || item.ProviderIds?.tmdb || null;
        const dbInfo = resolvePoster(
          item.Type === 'Episode' ? item.SeriesName : item.Name,
          item.Type === 'Episode' ? 'episode' : 'movie',
          altTitles,
          { year: item.ProductionYear || null, tmdbId: embyTmdbId }
        );
        const imageId = item.Type === 'Episode' ? (item.SeriesId || item.Id) : item.Id;
        const posterUrl = dbInfo.url 
          || (imageId ? `/api/watcher/image?server=${serverLabel.toLowerCase()}&id=${imageId}` : null);

        return {
          id: `${serverLabel.toLowerCase()}_${s.Id}`,
          user: s.UserName || 'Unknown',
          title,
          type,
          player: s.Client || serverLabel,
          product: s.Client || null,
          platform: s.DeviceName || null,
          playerDevice: s.DeviceId || null,
          progress: posTicks && totalTicks ? (posTicks / totalTicks) * 100 : 0,
          timeOffset: posTicks ? Math.floor(posTicks / 10000) : 0,
          timeTotal: totalTicks ? Math.floor(totalTicks / 10000) : 0,
          state: s.PlayState?.IsPaused ? 'paused' : 'playing',
          server: serverLabel,
          poster: posterUrl,
          tmdb_id: dbInfo.tmdb_id,
          media_id: dbInfo.media_id,
          quality,
          videoDecision: playMethodLabel,
          audioDecision: playMethodLabel,
          subtitleDecision: subStream ? playMethodLabel : null,
          videoLabel,
          audioLabel,
          subtitleLabel,
          container: item.Container?.toUpperCase() || null,
          location: null,
          bandwidth: null,
          eta: etaStr
        };
      });
    } catch (e) {
      console.error(`[WatcherService] Failed to fetch ${serverLabel} sessions:`, e.message);
      return [];
    }
  }

  async getAllSessions() {
    const plexUrl = getSetting('plexUrl');
    const plexToken = getSetting('plexToken');
    const jellyfinUrl = getSetting('jellyfinUrl');
    const jellyfinApiKey = getSetting('jellyfinApiKey');
    const embyUrl = getSetting('embyUrl');
    const embyApiKey = getSetting('embyApiKey');

    const promises = [];

    if (plexUrl && plexToken) {
      promises.push(this.getPlexSessions(plexUrl.replace(/\/$/, ''), plexToken));
    }
    if (jellyfinUrl && jellyfinApiKey) {
      promises.push(this.getJellyfinSessions(jellyfinUrl.replace(/\/$/, ''), jellyfinApiKey));
    }
    if (embyUrl && embyApiKey) {
      promises.push(this.getEmbySessions(embyUrl.replace(/\/$/, ''), embyApiKey));
    }

    const results = await Promise.all(promises);
    return results.flat();
  }

  async pollSessions() {
    if (this._isPolling) return;
    this._isPolling = true;
    try {
      await this._pollSessionsInner();
    } finally {
      this._isPolling = false;
    }
  }

  async _pollSessionsInner() {
    const sessions = await this.getAllSessions();
    const currentSessionIds = new Set(sessions.map(s => s.id));
    const notifyOnPlayback = getSetting('notifyOnPlaybackStart') === 'true';
    const notifyOnPlaybackStop = getSetting('notifyOnPlaybackStop') === 'true';

    const now = Date.now();
    const PLAYBACK_NOTIFY_COOLDOWN = 2 * 60 * 1000; // 2 minutes

    for (const session of sessions) {
      const prev = this.activeSessions.get(session.id);
      const prevTitle = typeof prev === 'string' ? prev : prev?.title;
      const isNewSession = !prev;
      const isTitleChanged = Boolean(prevTitle && prevTitle !== session.title);

      if (isNewSession || isTitleChanged) {
        // If title changed on existing session, notify playback finished for previous item
        if (isTitleChanged && notifyOnPlaybackStop && prevTitle) {
          const prevUser = prev.user || session.user;
          const prevDevice = prev.device || session.product || session.player || 'device';
          const prevProgress = prev.progress || 0;
          const stopLabel = prevProgress >= 80 ? 'finished watching' : `stopped watching at ${Math.round(prevProgress)}%`;
          notificationService.sendNotification(
            'Playback Finished',
            `${prevUser} ${stopLabel} on ${prevDevice}`,
            {
              title: prevTitle,
              type: prev.type || session.type,
              poster: prev.poster,
              player: prev.player,
              server: prev.server
            }
          ).catch(() => {});
        }

        // New session or title change on existing session (e.g. autoplay) detected
        const playbackKey = `${session.user}:${session.title}`;
        const lastNotified = this.recentPlaybackNotifications.get(playbackKey);

        if (notifyOnPlayback && (!lastNotified || (now - lastNotified) > PLAYBACK_NOTIFY_COOLDOWN)) {
          this.recentPlaybackNotifications.set(playbackKey, now);

          // Cleanup stale keys
          if (this.recentPlaybackNotifications.size > 200) {
            for (const [k, time] of this.recentPlaybackNotifications.entries()) {
              if (now - time > PLAYBACK_NOTIFY_COOLDOWN) {
                this.recentPlaybackNotifications.delete(k);
              }
            }
          }

          const typeLabel = session.type === 'movie' ? 'Movie' : session.type === 'episode' ? 'Episode' : 'Live TV';
          const device = session.product || session.player || 'Unknown device';
          const duration = session.timeTotal > 0 
            ? `${Math.floor(session.timeTotal / 3600000)}h ${Math.floor((session.timeTotal % 3600000) / 60000)}m`
            : 'Unknown';

          await notificationService.sendNotification(
            'Playback Started',
            `${session.user} is watching on ${device}`,
            {
              title: session.title,
              type: typeLabel,
              duration: duration,
              poster: session.poster,
              player: session.player,
              server: session.server
            }
          );
        }
      }

      if (session.progress >= 80) {
        const playUserKey = `${session.user}:${session.title}`;
        const now = Date.now();
        const lastRecorded = this.recordedPlayMap.get(playUserKey);
        const COOLDOWN_MS = 2 * 60 * 60 * 1000; // 2 hour cooldown for same title + user to ignore pause/resume flaps

        if (!lastRecorded || (now - lastRecorded) > COOLDOWN_MS) {
          let isDuplicate = false;
          try {
            const recentPlay = db.prepare(`
              SELECT id FROM play_history 
              WHERE user = ? AND title = ? 
                AND datetime(created_at) >= datetime('now', '-2 hours')
              LIMIT 1
            `).get(session.user, session.title);
            if (recentPlay) isDuplicate = true;
          } catch { /* ignore */ }

          this.recordedPlayMap.set(playUserKey, now);

          if (!isDuplicate) {
            try {
              const uniqueSessionId = `${session.id}_${now}`;
              db.prepare('INSERT INTO play_history (session_id, user, title, type, server, player) VALUES (?, ?, ?, ?, ?, ?)').run(
                uniqueSessionId,
                session.user,
                session.title,
                session.type,
                session.server,
                session.platform || session.player || null
              );
            } catch (err) {
              console.error('[WatcherService] Failed to record play history:', err.message);
            }
          }
        }
      }

      // Update watch_progress and auto-mark watched at 80% progress (only for tracked user)
      if (this.shouldTrackUser(session.user)) {
        try {
          const cleanTitle = (raw) => (raw || '').replace(/\s*\(\d{4}\)\s*$/, '').trim();

          if (session.type === 'movie') {
            const cleaned = cleanTitle(session.title);
            const movie = db.prepare('SELECT id, tmdb_id, runtime FROM movies WHERE title = ? COLLATE NOCASE OR title = ? COLLATE NOCASE').get(session.title, cleaned);

            if (movie) {
              db.prepare('UPDATE movies SET watch_progress = ? WHERE id = ? AND watched = 0').run(Math.round(session.progress), movie.id);
            }

            if (session.progress >= 80 && !this.autoWatchedSet.has(`${session.id}:${session.title}`)) {
              this.autoWatchedSet.add(`${session.id}:${session.title}`);
              const watchedAt = new Date().toISOString();

              if (movie) {
                db.prepare('UPDATE movies SET watched = 1, watched_at = ?, watch_progress = 0 WHERE id = ?').run(watchedAt, movie.id);
              }

              // Resolve TMDB ID if movie record wasn't found
              let tmdbId = movie?.tmdb_id || session.tmdb_id;
              const runtime = movie?.runtime || null;

              if (!tmdbId) {
                try {
                  const tmdbResults = await tmdbService.searchMovies(cleaned);
                  if (tmdbResults && tmdbResults.length > 0) {
                    tmdbId = tmdbResults[0].id;
                  }
                } catch { /* ignore TMDB lookup error */ }
              }

              if (tmdbId) {
                try {
                  const userRow = session.user ? db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(session.user) : null;
                  const userId = userRow?.id || null;
                  const existing = db.prepare('SELECT id FROM watch_history WHERE tmdb_id = ? AND type = ?').get(tmdbId, 'movie');
                  if (!existing) {
                    db.prepare('INSERT INTO watch_history (tmdb_id, type, watched_at, runtime, user_id) VALUES (?, ?, ?, ?, ?)').run(tmdbId, 'movie', watchedAt, runtime, userId);
                  } else {
                    db.prepare('UPDATE watch_history SET watched_at = ?, user_id = COALESCE(user_id, ?) WHERE id = ?').run(watchedAt, userId, existing.id);
                  }
                } catch (err) {
                  console.error('[WatcherService] Failed to write watch_history for movie:', err.message);
                }
                simklService.pushToSimklOnWatched(tmdbId, 'movie', true).catch(() => {});
              }

              console.log(`[WatcherService] Auto-marked movie "${session.title}" (TMDB: ${tmdbId || 'N/A'}) as watched at ${Math.round(session.progress)}% for ${session.user}`);
            }
          } else if (session.type === 'episode') {
            const match = session.title.match(/^(.*) - S(\d+)E(\d+)$/i);
            if (match) {
              const [, rawShowTitle, seasonStr, epStr] = match;
              const seasonNum = parseInt(seasonStr, 10);
              const epNum = parseInt(epStr, 10);
              const cleanedShowTitle = cleanTitle(rawShowTitle);

              const show = db.prepare('SELECT id, tmdb_id FROM shows WHERE title = ? COLLATE NOCASE OR title = ? COLLATE NOCASE').get(rawShowTitle, cleanedShowTitle);
              let episode = null;

              if (show) {
                episode = db.prepare('SELECT id, runtime FROM episodes WHERE show_id = ? AND season_number = ? AND episode_number = ?').get(show.id, seasonNum, epNum);
                if (episode) {
                  db.prepare('UPDATE episodes SET watch_progress = ? WHERE id = ? AND watched = 0').run(Math.round(session.progress), episode.id);
                }
              }

              if (session.progress >= 80 && !this.autoWatchedSet.has(`${session.id}:${session.title}`)) {
                this.autoWatchedSet.add(`${session.id}:${session.title}`);
                const watchedAt = new Date().toISOString();

                if (episode) {
                  db.prepare('UPDATE episodes SET watched = 1, watched_at = ?, watch_progress = 0 WHERE id = ?').run(watchedAt, episode.id);
                }

                let tmdbId = show?.tmdb_id || session.tmdb_id;
                const epRuntime = episode?.runtime || null;

                if (!tmdbId) {
                  try {
                    const tmdbResults = await tmdbService.searchShows(cleanedShowTitle);
                    if (tmdbResults && tmdbResults.length > 0) {
                      tmdbId = tmdbResults[0].id;
                    }
                  } catch { /* ignore TMDB lookup error */ }
                }

                if (tmdbId) {
                  try {
                    const userRow = session.user ? db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(session.user) : null;
                    const userId = userRow?.id || null;
                    const existing = db.prepare('SELECT id FROM watch_history WHERE tmdb_id = ? AND type = ? AND season_number = ? AND episode_number = ?').get(tmdbId, 'episode', seasonNum, epNum);
                    if (!existing) {
                      db.prepare('INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(tmdbId, 'episode', seasonNum, epNum, watchedAt, epRuntime, userId);
                    } else {
                      db.prepare('UPDATE watch_history SET watched_at = ?, user_id = COALESCE(user_id, ?) WHERE id = ?').run(watchedAt, userId, existing.id);
                    }
                  } catch (err) {
                    console.error('[WatcherService] Failed to write watch_history for episode:', err.message);
                  }
                  simklService.pushToSimklOnWatched(tmdbId, 'show', true, seasonNum, epNum).catch(() => {});
                }

                console.log(`[WatcherService] Auto-marked episode "${session.title}" (TMDB: ${tmdbId || 'N/A'}) as watched at ${Math.round(session.progress)}% for ${session.user}`);
              }
            }
          }
        } catch (err) {
          console.error('[WatcherService] Failed to auto-mark or update progress:', err.message);
        }
      }
    }

    // Clean up stale session keys from autoWatchedSet
    // Keys are composite: `${sessionId}:${title}` — strip the title suffix to get the base session id
    for (const key of this.autoWatchedSet) {
      const baseId = key.split(':').slice(0, 1).join(':'); // 'plex_1' part
      // Keep the key if ANY session with this base ID is still active
      if (!currentSessionIds.has(baseId)) {
        this.autoWatchedSet.delete(key);
      }
    }

    // Cleanup recordedPlayMap older than 2 hours
    const nowTs = Date.now();
    for (const [k, time] of this.recordedPlayMap.entries()) {
      if (nowTs - time > 2 * 60 * 60 * 1000) {
        this.recordedPlayMap.delete(k);
      }
    }

    // Check for ended sessions to trigger notifyOnPlaybackStop
    if (notifyOnPlaybackStop) {
      for (const [id, prev] of this.activeSessions.entries()) {
        const prevTitle = typeof prev === 'string' ? prev : prev?.title;
        if (!currentSessionIds.has(id) && prevTitle) {
          const prevUser = prev.user || 'Viewer';
          const prevDevice = prev.device || 'device';
          const prevProgress = prev.progress || 0;
          const stopLabel = prevProgress >= 80 ? 'finished watching' : `stopped watching at ${Math.round(prevProgress)}%`;
          notificationService.sendNotification(
            'Playback Finished',
            `${prevUser} ${stopLabel} on ${prevDevice}`,
            {
              title: prevTitle,
              type: prev.type || 'Media',
              poster: prev.poster,
              player: prev.player,
              server: prev.server
            }
          ).catch(() => {});
        }
      }
    }

    // Update active sessions (sessionId -> session details)
    this.activeSessions = new Map(sessions.map(s => [s.id, {
      title: s.title,
      user: s.user,
      device: s.product || s.player || 'Unknown device',
      player: s.player,
      server: s.server,
      type: s.type === 'movie' ? 'Movie' : s.type === 'episode' ? 'Episode' : 'Live TV',
      poster: s.poster,
      progress: s.progress || 0
    }]));

    // Skip computing stats when nobody is watching and no WS clients are connected
    if (currentSessionIds.size === 0 && presenceTracker.getOnlineUserIds().length === 0) {
      return;
    }

    // Emit event with full sessions + stats (replaces per-client HTTP polling)
    eventBus.emit('event', {
      type: 'WATCHERS_UPDATE',
      count: currentSessionIds.size,
      sessions,
      stats: await this.getStats()
    });
  }

  async getStats() {
    try {
      const topMoviesRaw = db.prepare(`SELECT title, COUNT(*) as plays FROM play_history WHERE type = 'movie' GROUP BY title ORDER BY plays DESC LIMIT 10`).all();
      const topShowsRaw = db.prepare(`SELECT CASE WHEN INSTR(title, ' - S') > 0 THEN SUBSTR(title, 1, INSTR(title, ' - S') - 1) ELSE title END as title, COUNT(*) as plays FROM play_history WHERE type IN ('episode', 'live') GROUP BY 1 ORDER BY plays DESC LIMIT 10`).all();
      const topUsers = db.prepare(`SELECT user, COUNT(*) as plays FROM play_history GROUP BY user ORDER BY plays DESC LIMIT 10`).all();

      const popularMoviesRaw = db.prepare(`SELECT title, COUNT(DISTINCT user) as users FROM play_history WHERE type = 'movie' GROUP BY title ORDER BY users DESC LIMIT 10`).all();
      const popularShowsRaw = db.prepare(`SELECT CASE WHEN INSTR(title, ' - S') > 0 THEN SUBSTR(title, 1, INSTR(title, ' - S') - 1) ELSE title END as title, COUNT(DISTINCT user) as users FROM play_history WHERE type IN ('episode', 'live') GROUP BY 1 ORDER BY users DESC LIMIT 10`).all();

      const recentRaw = db.prepare(`SELECT id, user, title, type, server, player, created_at FROM play_history ORDER BY id DESC LIMIT 10`).all();

      const [topMovies, topShows, popularMovies, popularShows, recent] = await Promise.all([
        Promise.all(topMoviesRaw.map(async m => {
          const info = await resolvePosterWithFallback(m.title, 'movie');
          return { ...m, poster: info.url, media_id: info.media_id, tmdb_id: info.tmdb_id };
        })),
        Promise.all(topShowsRaw.map(async s => {
          const info = await resolvePosterWithFallback(s.title, 'tv');
          return { ...s, poster: info.url, media_id: info.media_id, tmdb_id: info.tmdb_id };
        })),
        Promise.all(popularMoviesRaw.map(async m => {
          const info = await resolvePosterWithFallback(m.title, 'movie');
          return { ...m, poster: info.url, media_id: info.media_id, tmdb_id: info.tmdb_id };
        })),
        Promise.all(popularShowsRaw.map(async s => {
          const info = await resolvePosterWithFallback(s.title, 'tv');
          return { ...s, poster: info.url, media_id: info.media_id, tmdb_id: info.tmdb_id };
        })),
        Promise.all(recentRaw.map(async item => {
          let created = item.created_at;
          if (created && !created.includes('Z') && !created.includes('+')) {
            created = created.replace(' ', 'T') + 'Z';
          }
          const showTitle = item.type === 'episode' ? (item.title.split(' - S')[0] || item.title) : item.title;
          const info = await resolvePosterWithFallback(showTitle, item.type === 'episode' ? 'tv' : 'movie');
          return {
            ...item,
            created_at: created,
            poster: info.url,
            media_id: info.media_id,
            tmdb_id: info.tmdb_id
          };
        }))
      ]);

      // Most active platforms (by player)
      const topPlatformsRaw = db.prepare(`SELECT player, COUNT(*) as plays FROM play_history WHERE player IS NOT NULL AND player != '' GROUP BY player ORDER BY plays DESC LIMIT 10`).all();
      const totalPlatformPlays = topPlatformsRaw.reduce((acc, p) => acc + p.plays, 0);
      const topPlatforms = topPlatformsRaw.map(p => ({
        ...p,
        percentage: totalPlatformPlays ? Math.round((p.plays / totalPlatformPlays) * 100) : 0
      }));

      // Total stats overview
      const totalPlays = db.prepare(`SELECT COUNT(*) as count FROM play_history`).get()?.count || 0;
      const uniqueUsers = db.prepare(`SELECT COUNT(DISTINCT user) as count FROM play_history`).get()?.count || 0;
      const uniqueTitles = db.prepare(`SELECT COUNT(DISTINCT title) as count FROM play_history`).get()?.count || 0;

      return {
        topMovies,
        topShows,
        topUsers,
        popularMovies,
        popularShows,
        recent,
        topPlatforms,
        overview: {
          totalPlays,
          uniqueUsers,
          uniqueTitles
        }
      };
    } catch (err) {
      console.error('[WatcherService] Failed to compute stats:', err.message);
      return {
        topMovies: [],
        topShows: [],
        topUsers: [],
        popularMovies: [],
        popularShows: [],
        recent: [],
        topPlatforms: [],
        overview: { totalPlays: 0, uniqueUsers: 0, uniqueTitles: 0 }
      };
    }
  }
}

module.exports = new WatcherService();
