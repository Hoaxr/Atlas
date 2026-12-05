const cron = require('node-cron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const db = require('../config/database');
const { getAiredCutoffSql, localizeAirDate, getAirDateShiftSql } = require('../utils/airDate');
const indexerService = require('./indexerService');
const downloadClientService = require('./downloadClientService');
const taskRegistry = require('./taskRegistry');
const tmdbService = require('./tmdbService');
const tvmazeService = require('./tvmazeService');
const imageService = require('./imageService');
const musicScannerService = require('./musicScannerService');
const eventBus = require('./eventBus');
const { runWithConcurrency } = require('../utils/concurrency');
const { registerJob } = require('../utils/cronRegistry');
const { isVideoFile, safelyDeleteMovieFiles } = require('../utils/fileUtils');
const { calculateNextSearchAt, calculatePriority } = require('./schedulerLogic');
const { parseResolution, isCutoffMet } = require('../utils/mediaParsing');

const DEFAULT_SCHEDULES = {
  search_cycle:           '*/30 * * * *',
  refresh_metadata:       '0 3 * * *',  // Daily at 3 AM
  simkl_watched_sync:     '0 */6 * * *',
  missing_files_check:    '0 * * * *',  // Hourly fast check for deleted files
  database_backup:        '0 4 * * *',  // Daily at 4 AM
  auto_delete_watched:    '0 5 * * *',  // Daily at 5 AM
  poster_cache_warmer:    '0 2 * * *',  // Daily at 2 AM
  orphaned_files:         '0 3 * * *',  // Daily at 3 AM
  deep_metadata:          '0 4 * * 0',  // Weekly on Sunday at 4 AM
  release_monitor:        '0 1 * * *',  // Daily at 1 AM
  music_search_cycle:     '0 * * * *',  // Hourly — search for missing albums
  music_metadata_refresh: '30 3 * * *', // Daily at 3:30 AM
  music_new_release_check:'0 1 * * *',  // Daily at 1 AM
  music_library_scan:     '0 */6 * * *',// Every 6 hours — scan music root folders
};

const getSchedule = (taskId) => {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(`schedule_${taskId}`);
    return row ? row.value : DEFAULT_SCHEDULES[taskId];
  } catch {
    return DEFAULT_SCHEDULES[taskId];
  }
};

const getProfile = (id) => {
  if (!id) return null;
  return db.prepare('SELECT * FROM quality_profiles WHERE id = ?').get(id);
};

// Proper path-relative containment check — unlike startsWith(), it won't match sibling
// directories like /data/movies-backup under root /data/movies.
const isInsideRoot = (root, p) => {
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return !rel.startsWith('..') && !path.isAbsolute(rel);
};

let isSearchCycleRunning = false;

const runSearchCycle = async () => {
  if (isSearchCycleRunning) {
    console.warn('[Automation] Search cycle already running — skipping this tick.');
    return;
  }
  isSearchCycleRunning = true;
  try {
    // Bail out early if no indexer is configured — avoids marking every monitored
    // item as failed and emitting a misleading "completed with errors" warning.
    const { getSetting } = require('../utils/settings');
    const prowlarrUrl = getSetting('prowlarrUrl');
    const prowlarrApiKey = getSetting('prowlarrApiKey');
    if (!prowlarrUrl || !prowlarrApiKey) {
      console.log('[Automation] Search cycle skipped: Prowlarr not configured.');
      return;
    }
    // Fetch active torrents to prevent double-downloading
    const activeTorrents = await downloadClientService.getTorrents().catch(() => []);
    const activeTitles = new Set(activeTorrents.map(t => t.name?.toLowerCase().trim()).filter(Boolean));

    let monitoredMovies = db.prepare(`
      SELECT m.* FROM movies m
      LEFT JOIN quality_profiles qp ON m.quality_profile_id = qp.id
      WHERE (m.status IN ('monitored', 'missing') OR (m.status = 'downloaded' AND qp.upgrade_allowed = 1))
        AND m.monitored = 1
        AND (m.next_search_at IS NULL OR m.next_search_at <= datetime('now'))
        AND (m.release_date IS NULL OR date(m.release_date) <= date('now', 'localtime') OR (m.year IS NOT NULL AND m.year <= CAST(strftime('%Y', 'now') AS INTEGER)))
    `).all();
    
    // Sort by priority, highest first
    monitoredMovies.forEach(m => m.priority = calculatePriority(m, 'movie'));
    monitoredMovies.sort((a, b) => b.priority - a.priority);
    // Limit to top 20
    monitoredMovies = monitoredMovies.slice(0, 20);

    let movieFailures = 0;
    const failureDetails = [];
    const recordFailureDetail = (type, title, error) => {
      if (failureDetails.length >= 8) return;
      const detail = error.response?.data?.message || error.message || 'Unknown error';
      failureDetails.push({
        type,
        title,
        error: String(detail)
          .replace(/([?&](?:api[_-]?key|apikey|token|client_secret)=)[^&\s]+/gi, '$1[redacted]')
          .slice(0, 240),
      });
    };

    const processMovie = async (movie) => {
      if (movie.scene_name && activeTitles.has(movie.scene_name.toLowerCase().trim())) return;
      
      try {
        const profile = getProfile(movie.quality_profile_id);
        if (!profile) return;

        let hasFile = false;
        if (movie.folder_path && fs.existsSync(movie.folder_path)) {
          const files = await fsp.readdir(movie.folder_path);
          if (files.some(isVideoFile)) hasFile = true;
        }

        // Prevent premature searches on newly added movies
        if (!movie.next_search_at) {
          const next = calculateNextSearchAt(movie, 'movie', { isDownloaded: (movie.status === 'downloaded' || hasFile), isCutoffMet: false });
          if (next.state === 'PENDING') {
            db.prepare("UPDATE movies SET next_search_at = ?, search_state = 'PENDING' WHERE id = ?")
              .run(next.nextSearch ? next.nextSearch.toISOString() : null, movie.id);
            return;
          }
        }

        let currentQuality = null;

        if (movie.status === 'downloaded' || hasFile) {
          if (!profile.upgrade_allowed) {
            const next = calculateNextSearchAt(movie, 'movie', { isDownloaded: true, isCutoffMet: true });
            db.prepare("UPDATE movies SET last_searched_at = datetime('now'), search_state = ?, next_search_at = ? WHERE id = ?").run(next.state, next.nextSearch ? next.nextSearch.toISOString() : null, movie.id);
            return;
          }
          
          currentQuality = movie.resolution;
          if (!currentQuality || currentQuality === 'Unknown') {
            currentQuality = parseResolution(movie.scene_name || '');
          }
          if (!currentQuality || currentQuality === 'Unknown') {
            currentQuality = parseResolution(movie.file_path || '');
          }

          let qualities = [];
          try { qualities = JSON.parse(profile.qualities); } catch { qualities = []; }

          if (isCutoffMet(currentQuality, profile.cutoff, qualities)) {
            const next = calculateNextSearchAt(movie, 'movie', { isDownloaded: true, isCutoffMet: true });
            db.prepare("UPDATE movies SET last_searched_at = datetime('now'), search_state = ?, next_search_at = ? WHERE id = ?").run(next.state, next.nextSearch ? next.nextSearch.toISOString() : null, movie.id);
            return;
          }
        }

        const results = await indexerService.searchMovie(movie.title, movie.year, profile, currentQuality, false, movie.tmdb_id);
        
        if (results.length > 0) {
          const bestRelease = results[0]; 
          await downloadClientService.addTorrent(bestRelease.link, 'movie');
          db.prepare("UPDATE movies SET status = 'downloading', scene_name = COALESCE(NULLIF(scene_name, ''), ?), search_state = 'COMPLETED', retry_count = 0, last_success_at = datetime('now'), next_search_at = NULL WHERE id = ?").run(bestRelease.title, movie.id);
          eventBus.info('Download started', { title: movie.title, type: 'movie', release: bestRelease.title });
          return;
        } else {
          // No results found: calculate next backoff search time
          movie.retry_count = (movie.retry_count || 0) + 1;
          const next = calculateNextSearchAt(movie, 'movie', { isDownloaded: (movie.status === 'downloaded' || hasFile), isCutoffMet: false });
          db.prepare("UPDATE movies SET last_searched_at = datetime('now'), search_state = ?, next_search_at = ?, retry_count = ? WHERE id = ?")
            .run(next.state, next.nextSearch ? next.nextSearch.toISOString() : null, movie.retry_count, movie.id);
        }
      } catch (err) {
        // Transient error (indexer outage, network failure): don't burn a retry — only
        // empty result sets increment retry_count. Leave scheduling untouched so the
        // next search cycle retries naturally.
        // Configuration errors (no indexer) are not transient — skip silently.
        if (err.statusCode === 400 && err.message.includes('No indexers')) return;
        movieFailures++;
        recordFailureDetail('Movie', movie.title, err);
        console.error(`[Automation] Failed to process ${movie.title}:`, err.message);
        db.prepare("UPDATE movies SET last_provider_response = ?, last_failure_at = datetime('now') WHERE id = ?")
          .run(err.message, movie.id);
      }
    };
    
    await runWithConcurrency(monitoredMovies, 3, processMovie);

    let monitoredEpisodes = db.prepare(`
      SELECT e.*, s.title as show_title, s.quality_profile_id, s.tmdb_id as show_tmdb_id
      FROM episodes e 
      JOIN shows s ON e.show_id = s.id
      LEFT JOIN quality_profiles qp ON s.quality_profile_id = qp.id
      WHERE (e.status IN ('monitored', 'missing') OR (e.status = 'downloaded' AND qp.upgrade_allowed = 1))
        AND e.monitored = 1
        AND s.monitored = 1
        AND (e.next_search_at IS NULL OR e.next_search_at <= datetime('now'))
        AND (
          (e.airstamp IS NOT NULL AND datetime(e.airstamp, '+30 minutes') <= datetime('now'))
          OR (e.airstamp IS NULL AND s.tvmaze_id IS NOT NULL AND e.air_date IS NOT NULL AND date(e.air_date) <= ${getAiredCutoffSql()})
          OR (e.airstamp IS NULL AND s.tvmaze_id IS NULL AND e.air_date IS NOT NULL AND date(${getAirDateShiftSql('e.air_date')}) <= ${getAiredCutoffSql()})
        )
    `).all();

    monitoredEpisodes.forEach(e => {
      e.priority = calculatePriority(e, 'episode');
      // Boost recently aired episodes (air date within last 7 days or today) to guarantee top queue placement
      if (e.air_date) {
        // Parse plain YYYY-MM-DD as local noon to avoid UTC midnight shifting the boundary into
        // the next local day on servers east of UTC (same fix as schedulerLogic.js)
        let airDate;
        if (e.air_date.includes('T') || e.air_date.includes(' ')) {
          airDate = new Date(e.air_date);
        } else {
          const [y, m, d] = e.air_date.split('-').map(Number);
          airDate = new Date(y, m - 1, d, 12, 0, 0);
        }
        const airDiffDays = (Date.now() - airDate.getTime()) / (86400 * 1000);
        if (airDiffDays >= -1 && airDiffDays <= 7) {
          e.priority += 500;
        }
      }
    });
    monitoredEpisodes.sort((a, b) => b.priority - a.priority);
    monitoredEpisodes = monitoredEpisodes.slice(0, 50);

    let episodeFailures = 0;
    const processEpisode = async (ep) => {
      const epLabel = `${ep.show_title} S${String(ep.season_number).padStart(2,'0')}E${String(ep.episode_number).padStart(2,'0')}`;
      if (ep.scene_name && activeTitles.has(ep.scene_name.toLowerCase().trim())) return;

      try {
        const showRow = db.prepare("SELECT folder_path, network, origin_country, tvmaze_id FROM shows WHERE id = ?").get(ep.show_id);
        const profile = getProfile(ep.quality_profile_id);
        if (!profile) return;

        let hasFile = false;
        if (showRow && showRow.folder_path && fs.existsSync(showRow.folder_path)) {
          const directRegex = new RegExp(`\\bS0?${ep.season_number}[._\\s-]*E0?${ep.episode_number}\\b`, 'i');
          const sceneRegex = new RegExp(`\\b0?${ep.season_number}x0?${ep.episode_number}\\b`, 'i');
          
          const isFileForEpisode = (filename) => {
            if (directRegex.test(filename) || sceneRegex.test(filename)) return true;
            const multiMatch = filename.match(/\bS(\d{1,2})[._\s-]*E(\d{1,3})(?:[-_.\s]*(?:S\d{1,2})?(?:E|EP)?(\d{1,3}))+\b/i);
            if (multiMatch) {
              const sNum = parseInt(multiMatch[1], 10);
              const eStart = parseInt(multiMatch[2], 10);
              const rest = multiMatch[0].replace(/^S\d{1,2}[._\s-]*(?:E|EP)\d{1,3}/i, '');
              const extraParts = [...rest.matchAll(/(?:[-_.\s]*(?:S\d{1,2})?(?:E|EP)|[-_]+)(\d{1,3})/gi)].map(m => parseInt(m[1], 10));
              const eEnd = extraParts.length > 0 ? extraParts[extraParts.length - 1] : eStart;
              if (sNum === ep.season_number && ep.episode_number >= eStart && ep.episode_number <= eEnd) {
                return true;
              }
            }
            const sceneMulti = filename.match(/\b(\d{1,2})x(\d{1,3})[-_]+(\d{1,3})\b/i);
            if (sceneMulti) {
              const sNum = parseInt(sceneMulti[1], 10);
              const eStart = parseInt(sceneMulti[2], 10);
              const eEnd = parseInt(sceneMulti[3], 10);
              if (sNum === ep.season_number && ep.episode_number >= eStart && ep.episode_number <= eEnd) {
                return true;
              }
            }
            return false;
          };

          const checkDir = async (dir) => {
            if (hasFile) return;
            const entries = await fsp.readdir(dir, { withFileTypes: true });
            for (const entry of entries) {
              const fullPath = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                await checkDir(fullPath);
              } else if (isVideoFile(entry.name) && isFileForEpisode(entry.name)) {
                hasFile = true;
                break;
              }
            }
          };
          await checkDir(showRow.folder_path);
        }

        // Prevent premature searches on unreleased / unaired episodes
        if (ep.airstamp) {
          const readyAt = Date.parse(ep.airstamp) + 30 * 60 * 1000;
          if (!Number.isNaN(readyAt) && readyAt > Date.now()) {
            return;
          }
        } else if (ep.air_date) {
          const epDateOnly = showRow?.tvmaze_id
            ? String(ep.air_date).split('T')[0]
            : localizeAirDate(ep.air_date, showRow?.network, showRow?.origin_country).split('T')[0];
          const todayDateOnly = new Intl.DateTimeFormat('en-CA').format(new Date());
          if (epDateOnly > todayDateOnly) {
            const next = calculateNextSearchAt(ep, 'episode', { isDownloaded: (ep.status === 'downloaded' || hasFile), isCutoffMet: false });
            db.prepare("UPDATE episodes SET next_search_at = ?, search_state = 'PENDING' WHERE id = ?")
              .run(next.nextSearch ? next.nextSearch.toISOString() : null, ep.id);
            return;
          }
        }

        // Prevent premature searches on newly added episodes
        if (!ep.next_search_at) {
          const next = calculateNextSearchAt(ep, 'episode', { isDownloaded: (ep.status === 'downloaded' || hasFile), isCutoffMet: false });
          if (next.state === 'PENDING') {
            db.prepare("UPDATE episodes SET next_search_at = ?, search_state = 'PENDING' WHERE id = ?")
              .run(next.nextSearch ? next.nextSearch.toISOString() : null, ep.id);
            return;
          }
        }

        let currentQuality = null;

        if (ep.status === 'downloaded' || hasFile) {
          if (!profile.upgrade_allowed) {
            const next = calculateNextSearchAt(ep, 'episode', { isDownloaded: true, isCutoffMet: true });
            db.prepare("UPDATE episodes SET last_searched_at = datetime('now'), search_state = ?, next_search_at = ? WHERE id = ?").run(next.state, next.nextSearch ? next.nextSearch.toISOString() : null, ep.id);
            return;
          }
          
          currentQuality = ep.resolution;
          if (!currentQuality || currentQuality === 'Unknown') {
            currentQuality = parseResolution(ep.scene_name || '');
          }
          if (!currentQuality || currentQuality === 'Unknown') {
            currentQuality = parseResolution(ep.file_path || '');
          }

          let qualities = [];
          try { qualities = JSON.parse(profile.qualities); } catch { qualities = []; }

          if (isCutoffMet(currentQuality, profile.cutoff, qualities)) {
            const next = calculateNextSearchAt(ep, 'episode', { isDownloaded: true, isCutoffMet: true });
            db.prepare("UPDATE episodes SET last_searched_at = datetime('now'), search_state = ?, next_search_at = ? WHERE id = ?").run(next.state, next.nextSearch ? next.nextSearch.toISOString() : null, ep.id);
            return;
          }
        }

        const results = await indexerService.searchEpisode(ep.show_title, ep.season_number, ep.episode_number, profile, currentQuality, false, ep.show_tmdb_id);
        
        if (results.length > 0) {
          const bestRelease = results[0];
          await downloadClientService.addTorrent(bestRelease.link, 'tv');
          db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(scene_name, ''), ?), search_state = 'COMPLETED', retry_count = 0, last_success_at = datetime('now'), next_search_at = NULL WHERE id = ?").run(bestRelease.title, ep.id);
          eventBus.info('Download started', { title: epLabel, type: 'episode', release: bestRelease.title });
        } else {
          // Fallback: If no individual episode release was found, check if a season pack is available
          let seasonPackDownloaded = false;
          try {
            const seasonPacks = await indexerService.searchSeasonPack(ep.show_title, ep.season_number, profile, currentQuality, false, ep.show_tmdb_id);
            if (seasonPacks && seasonPacks.length > 0) {
              const bestPack = seasonPacks[0];
              await downloadClientService.addTorrent(bestPack.link, 'tv');
              // Mark all monitored missing episodes in this season as downloading
              db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(scene_name, ''), ?), search_state = 'COMPLETED', retry_count = 0, last_success_at = datetime('now'), next_search_at = NULL WHERE show_id = ? AND season_number = ? AND status IN ('monitored', 'missing')")
                .run(bestPack.title, ep.show_id, ep.season_number);
              eventBus.info('Season pack download started', { title: `${ep.show_title} S${String(ep.season_number).padStart(2, '0')}`, type: 'episode', release: bestPack.title });
              seasonPackDownloaded = true;
            }
          } catch (spErr) {
            console.warn(`[Automation] Season pack fallback search failed for ${epLabel}:`, spErr.message);
          }

          if (!seasonPackDownloaded) {
            ep.retry_count = (ep.retry_count || 0) + 1;
            const next = calculateNextSearchAt(ep, 'episode', { isDownloaded: (ep.status === 'downloaded' || hasFile), isCutoffMet: false });
            db.prepare("UPDATE episodes SET last_searched_at = datetime('now'), search_state = ?, next_search_at = ?, retry_count = ?, last_failure_at = datetime('now') WHERE id = ?")
              .run(next.state, next.nextSearch ? next.nextSearch.toISOString() : null, ep.retry_count, ep.id);
          }
        }
      } catch (err) {
        // Same as movies: transient errors leave retry_count untouched for next-cycle retry.
        // Configuration errors (no indexer) are not transient — skip silently.
        if (err.statusCode === 400 && err.message.includes('No indexers')) return;
        episodeFailures++;
        recordFailureDetail('Episode', epLabel, err);
        console.error(`[Automation] Failed to process ${epLabel}:`, err.message);
        db.prepare("UPDATE episodes SET last_provider_response = ?, last_failure_at = datetime('now') WHERE id = ?")
          .run(err.message, ep.id);
      }
    };
    
    await runWithConcurrency(monitoredEpisodes, 3, processEpisode);

    if (movieFailures > 0 || episodeFailures > 0) {
      eventBus.warn('Search cycle completed with errors', { 
        movieFailures, 
        episodeFailures,
        totalMovies: monitoredMovies.length,
        totalEpisodes: monitoredEpisodes.length,
        failureDetails,
        omittedFailureDetails: movieFailures + episodeFailures - failureDetails.length,
      });
    }
  } finally {
    isSearchCycleRunning = false;
  }
};

const runRefreshMetadata = async () => {
  console.log('[Automation] Running daily trickle-refresh of metadata...');
  
  // Update 50 oldest movies
  const movies = db.prepare("SELECT id, tmdb_id, title FROM movies WHERE status != 'unmonitored' ORDER BY last_refreshed_at ASC NULLS FIRST LIMIT 50").all();
  let moviesUpdated = 0;

  await runWithConcurrency(movies, 3, async (movie) => {
    try {
      const tmdbData = await tmdbService.getMovieById(movie.tmdb_id);
      if (tmdbData) {
        db.prepare("UPDATE movies SET rating = ?, poster_path = ?, overview = ?, last_refreshed_at = datetime('now') WHERE id = ?")
          .run(tmdbData.vote_average || 0, tmdbData.poster_path, tmdbData.overview, movie.id);
        if (tmdbData.poster_path) {
          imageService.ensurePoster('movies', movie.tmdb_id, tmdbData.poster_path).catch(() => {});
        }
        moviesUpdated++;
      } else {
        db.prepare("UPDATE movies SET last_refreshed_at = datetime('now') WHERE id = ?").run(movie.id);
      }
    } catch (err) {
      console.error(`[Automation] Failed to refresh metadata for movie ${movie.title}: ${err.message}`);
    }
  });

  // Update 20 oldest shows
  const shows = db.prepare("SELECT id, tmdb_id, title, monitored FROM shows WHERE status != 'unmonitored' ORDER BY last_refreshed_at ASC NULLS FIRST LIMIT 20").all();
  let showsUpdated = 0;

  await runWithConcurrency(shows, 3, async (show) => {
    try {
      const data = await tmdbService.getShowById(show.tmdb_id);
      if (data) {
        const network = data.networks?.map(n => n.name).join(', ') || '';
        const originCountry = (data.origin_country || []).join(', ');
        db.prepare("UPDATE shows SET rating = ?, poster_path = ?, overview = ?, tmdb_status = ?, network = ?, origin_country = ?, last_refreshed_at = datetime('now') WHERE id = ?")
          .run(data.vote_average || 0, data.poster_path, data.overview, data.status || '', network, originCountry, show.id);
        if (data.poster_path) {
          imageService.ensurePoster('shows', show.tmdb_id, data.poster_path).catch(() => {});
        }

        const isShowMonitored = show.monitored === 1;
        const initialStatus = isShowMonitored ? 'monitored' : 'unmonitored';
        const initialMonitored = isShowMonitored ? 1 : 0;

        const seasons = await tmdbService.getShowSeasons(show.tmdb_id);
        const insertEp = db.prepare(`
          INSERT INTO episodes (show_id, season_number, episode_number, title, overview, status, air_date, monitored, runtime)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(show_id, season_number, episode_number) DO UPDATE SET
            title = excluded.title,
            overview = excluded.overview,
            air_date = excluded.air_date,
            runtime = excluded.runtime
        `);
        
        const tmdbEpisodeKeys = new Set();
        // Empty season list or any season returning zero episodes means the fetch is
        // unreliable (TMDB outage/API failure) — pruning against it would wipe real episodes.
        let reliableFetch = seasons.length > 0;
        for (const s of seasons) {
          if (!reliableFetch) break;
          if (s.season_number === 0) continue;
          const episodes = await tmdbService.getSeasonEpisodes(show.tmdb_id, s.season_number);
          if (episodes.length === 0) {
            reliableFetch = false;
            break;
          }
          for (const ep of episodes) {
            const key = `${ep.season_number}|${ep.episode_number}`;
            tmdbEpisodeKeys.add(key);
            insertEp.run(show.id, ep.season_number, ep.episode_number, ep.name, ep.overview, initialStatus, ep.air_date, initialMonitored, ep.runtime || null);
          }
        }

        if (!reliableFetch) {
          console.warn(`[Automation] Skipping stale-episode cleanup for "${show.title}" — TMDB episode data incomplete or unavailable.`);
        } else {
          const allDbEpisodes = db.prepare(
            'SELECT id, season_number, episode_number, status FROM episodes WHERE show_id = ?'
          ).all(show.id);

          const runStaleDeletion = db.transaction(() => {
            const deleteStale = db.prepare('DELETE FROM episodes WHERE id = ?');
            let removedCount = 0;
            for (const ep of allDbEpisodes) {
              const key = `${ep.season_number}|${ep.episode_number}`;
              if (!tmdbEpisodeKeys.has(key) && ep.status !== 'downloaded') {
                deleteStale.run(ep.id);
                removedCount++;
              }
            }
            return removedCount;
          });

          runStaleDeletion();
        }
        await tvmazeService.syncShowEpisodes(show.id).catch(() => {});
        showsUpdated++;
      } else {
        db.prepare("UPDATE shows SET last_refreshed_at = datetime('now') WHERE id = ?").run(show.id);
      }
    } catch (err) {
      console.error(`[Automation] Failed to refresh metadata for show ${show.title}: ${err.message}`);
    }
  });

  console.log(`[Automation] Metadata trickle-refresh complete. Refreshed ${moviesUpdated} movies and ${showsUpdated} shows.`);
};

const simklService = require('./simklService');

const runSimklWatchedSync = async () => {
  await simklService.syncWatched();
};

const runMissingFilesCheck = async () => {
  console.log('[Automation] Running missing files check...');
  
  // Get all configured library paths
  const pathsResult = db.prepare('SELECT path FROM library_paths').all();
  const validRootPaths = [];
  
  // Disconnected drive protection: only proceed for roots that exist and are not empty
  for (const row of pathsResult) {
    try {
      if (fs.existsSync(row.path)) {
        const entries = fs.readdirSync(row.path);
        if (entries.length > 0) {
          validRootPaths.push(row.path);
        } else {
          console.warn(`[Automation] Skipping missing files check for ${row.path} (root directory is empty, possible unmounted share).`);
        }
      } else {
        console.warn(`[Automation] Skipping missing files check for ${row.path} (path not accessible).`);
      }
    } catch (err) {
      console.warn(`[Automation] Skipping missing files check for ${row.path}: ${err.message}`);
    }
  }

  if (validRootPaths.length === 0) {
    console.log('[Automation] No valid library paths accessible. Aborting check.');
    return;
  }

  // Check storage volume space for low disk warning
  for (const rootPath of validRootPaths) {
    try {
      if (typeof fsp.statfs === 'function') {
        const stats = await fsp.statfs(rootPath);
        const freeBytes = stats.bavail * stats.bsize;
        const totalBytes = stats.blocks * stats.bsize;
        const freeGb = freeBytes / (1024 ** 3);
        const freePercent = totalBytes > 0 ? (freeBytes / totalBytes) * 100 : 100;
        if (freeGb < 20 || freePercent < 5) {
          eventBus.warn('Low Disk Space Warning', {
            path: rootPath,
            freeGb: freeGb.toFixed(1),
            totalGb: (totalBytes / (1024 ** 3)).toFixed(1),
            freePercent: freePercent.toFixed(1),
            message: `Storage drive "${rootPath}" is running low on disk space: ${freeGb.toFixed(1)} GB (${freePercent.toFixed(1)}%) remaining.`
          });
        }
      }
    } catch { /* ignore statfs errors */ }
  }

  // Check Movies
  const movies = db.prepare("SELECT id, title, folder_path, file_path FROM movies WHERE status = 'downloaded'").all();
  let moviesRemoved = 0;
  const moviesToDelete = [];
  const moviesToReset = [];
  for (const movie of movies) {
    if (!movie.folder_path) continue;
    
    // Ensure movie belongs to an accessible root
    const isOnAccessibleRoot = validRootPaths.some(root => isInsideRoot(root, movie.folder_path));
    if (!isOnAccessibleRoot) continue;

    if (!fs.existsSync(movie.folder_path)) {
      console.log(`[Automation] Movie folder missing, removing from DB: ${movie.title}`);
      moviesToDelete.push(movie.id);
      moviesRemoved++;
    } else if (movie.file_path && !fs.existsSync(movie.file_path)) {
      console.log(`[Automation] Movie file missing, reverting to monitored: ${movie.title}`);
      moviesToReset.push(movie.id);
    }
  }
  
  const chunkArray = (arr, size) => Array.from({ length: Math.ceil(arr.length / size) }, (v, i) => arr.slice(i * size, i * size + size));

  // Circuit breaker: prevent wiping movies if drive experienced temporary hiccup
  if (movies.length > 0 && moviesToDelete.length > 5 && moviesToDelete.length >= movies.length * 0.2) {
    console.error(`[Automation] Circuit breaker triggered! ${moviesToDelete.length}/${movies.length} movies appear missing. Aborting deletion to prevent data loss.`);
    eventBus.warn('Missing files check aborted: excessive missing movies detected (drive may be unmounted)', { missingCount: moviesToDelete.length });
    return;
  }

  if (moviesToDelete.length > 0) {
    const chunks = chunkArray(moviesToDelete, 100);
    for (const chunk of chunks) {
      db.transaction((ids) => {
        const delStmt = db.prepare('DELETE FROM movies WHERE id = ?');
        for (const id of ids) delStmt.run(id);
      })(chunk);
      await new Promise(r => setImmediate(r));
    }
  }
  if (moviesToReset.length > 0) {
    const chunks = chunkArray(moviesToReset, 100);
    for (const chunk of chunks) {
      db.transaction((ids) => {
        const resetStmt = db.prepare("UPDATE movies SET file_path = NULL, status = CASE WHEN monitored = 1 THEN 'monitored' ELSE 'unmonitored' END WHERE id = ?");
        for (const id of ids) resetStmt.run(id);
      })(chunk);
      await new Promise(r => setImmediate(r));
    }
  }

  // Check Shows
  const shows = db.prepare("SELECT id, title, folder_path FROM shows WHERE status = 'downloaded'").all();
  let showsRemoved = 0;
  const showsToDelete = [];
  for (const show of shows) {
    if (!show.folder_path) continue;
    
    // Ensure show belongs to an accessible root
    const isOnAccessibleRoot = validRootPaths.some(root => isInsideRoot(root, show.folder_path));
    if (!isOnAccessibleRoot) continue;

    if (!fs.existsSync(show.folder_path)) {
      console.log(`[Automation] Show folder missing, removing from DB: ${show.title}`);
      showsToDelete.push(show.id);
      showsRemoved++;
    }
  }
  
  // Circuit breaker: prevent wiping shows if network drive experienced temporary unmount/disconnection
  if (shows.length > 0 && showsToDelete.length > 5 && showsToDelete.length >= shows.length * 0.2) {
    console.error(`[Automation] Circuit breaker triggered! ${showsToDelete.length}/${shows.length} shows appear missing. Aborting deletion to prevent data loss.`);
    eventBus.warn('Missing files check aborted: excessive missing shows detected (drive may be unmounted)', { missingCount: showsToDelete.length });
    return;
  }

  if (showsToDelete.length > 0) {
    const chunks = chunkArray(showsToDelete, 100);
    for (const chunk of chunks) {
      db.transaction((ids) => {
        const delEpStmt = db.prepare('DELETE FROM episodes WHERE show_id = ?');
        const delShowStmt = db.prepare('DELETE FROM shows WHERE id = ?');
        for (const id of ids) {
          delEpStmt.run(id);
          delShowStmt.run(id);
        }
      })(chunk);
      await new Promise(r => setImmediate(r));
    }
  }

  // Check Episodes specifically — only for episodes whose show folder is on an accessible root
  const episodes = db.prepare("SELECT e.id, e.title, e.file_path, e.show_id, s.folder_path as show_folder FROM episodes e LEFT JOIN shows s ON s.id = e.show_id WHERE e.status = 'downloaded' AND e.file_path IS NOT NULL").all();
  const episodesToReset = [];
  for (const ep of episodes) {
    // Only verify episodes of shows that aren't being deleted entirely
    if (showsToDelete.includes(ep.show_id)) continue;

    // Only check episodes whose show folder is on an accessible root (same guard as movies/shows)
    const showFolder = ep.show_folder;
    if (showFolder) {
      const isOnAccessibleRoot = validRootPaths.some(root => isInsideRoot(root, showFolder));
      if (!isOnAccessibleRoot) continue;
    } else {
      // No show folder — fall back to checking the episode file's path against roots
      const isOnAccessibleRoot = validRootPaths.some(root => isInsideRoot(root, ep.file_path));
      if (!isOnAccessibleRoot) continue;
    }

    if (!fs.existsSync(ep.file_path)) {
      console.log(`[Automation] Episode file missing, reverting to monitored: ${ep.title}`);
      episodesToReset.push(ep.id);
    }
  }


    if (episodesToReset.length > 0) {
    const chunks = chunkArray(episodesToReset, 100);
    for (const chunk of chunks) {
      db.transaction((ids) => {
        const resetStmt = db.prepare(`
          UPDATE episodes
          SET file_path = NULL,
              status = CASE WHEN monitored = 1 AND EXISTS (SELECT 1 FROM shows s WHERE s.id = episodes.show_id AND s.monitored = 1) THEN 'monitored' ELSE 'unmonitored' END
          WHERE id = ?
        `);
        for (const id of ids) resetStmt.run(id);
      })(chunk);
      await new Promise(r => setImmediate(r));
    }
  }

  // Check Music Tracks specifically
  let tracksReset = 0;
  const tracks = db.prepare("SELECT t.id, t.title, t.file_path, t.album_id, a.folder_path as album_folder FROM music_tracks t LEFT JOIN music_albums a ON a.id = t.album_id WHERE t.file_path IS NOT NULL").all();
  const tracksToReset = [];
  const affectedAlbumIds = new Set();
  for (const tr of tracks) {
    const albumFolder = tr.album_folder;
    if (albumFolder) {
      const isOnAccessibleRoot = validRootPaths.some(root => isInsideRoot(root, albumFolder));
      if (!isOnAccessibleRoot) continue;
    } else {
      const isOnAccessibleRoot = validRootPaths.some(root => isInsideRoot(root, tr.file_path));
      if (!isOnAccessibleRoot) continue;
    }

    if (!fs.existsSync(tr.file_path)) {
      console.log(`[Automation] Music track file missing, reverting to monitored: ${tr.title}`);
      tracksToReset.push(tr.id);
      if (tr.album_id) affectedAlbumIds.add(tr.album_id);
      tracksReset++;
    }
  }

  if (tracksToReset.length > 0) {
    const chunks = chunkArray(tracksToReset, 100);
    for (const chunk of chunks) {
      db.transaction((ids) => {
        const resetStmt = db.prepare("UPDATE music_tracks SET file_path = NULL, file_size = 0, status = 'monitored' WHERE id = ?");
        for (const id of ids) resetStmt.run(id);
      })(chunk);
      await new Promise(r => setImmediate(r));
    }

    for (const albumId of affectedAlbumIds) {
      const remainingDownloaded = db.prepare(
        "SELECT COUNT(*) as cnt FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL AND status = 'downloaded'"
      ).get(albumId);
      if (!remainingDownloaded || remainingDownloaded.cnt === 0) {
        // Don't reset albums that are actively downloading — only reset fully-downloaded ones whose files went missing
        const albumRow = db.prepare("SELECT al.monitored, a.monitored as artist_monitored FROM music_albums al JOIN music_artists a ON a.id = al.artist_id WHERE al.id = ?").get(albumId);
        const resetStatus = (albumRow?.monitored === 1 && albumRow?.artist_monitored === 1) ? 'monitored' : 'unmonitored';
        db.prepare("UPDATE music_albums SET status = ? WHERE id = ? AND status NOT IN ('downloading', 'monitored')").run(resetStatus, albumId);
      }
    }
  }

  if (moviesRemoved > 0 || showsRemoved > 0 || tracksReset > 0) {
    eventBus.success('Scan complete: Removed missing files from DB', { moviesRemoved, showsRemoved, tracksReset });
  }

  console.log(`[Automation] Missing files check complete. Removed ${moviesRemoved} movies, ${showsRemoved} shows, reset ${tracksReset} music tracks.`);
};

// Holds references to active node-cron jobs so we can stop/restart them
const activeJobs = {};

const scheduleTask = (taskId, cronExp) => {
  if (activeJobs[taskId]) {
    activeJobs[taskId].stop();
  }
  activeJobs[taskId] = cron.schedule(cronExp, () => taskRegistry.executeTask(taskId));
  registerJob(activeJobs[taskId]);
};

const runDatabaseBackup = async () => {
  console.log('[Automation] Running database backup...');
  try {
    // __dirname = server/services — database is at server/data/database.sqlite
    const dbPath = path.join(__dirname, '../data/database.sqlite');
    const backupDir = path.join(__dirname, '../data/backups');
    
    await fsp.mkdir(backupDir, { recursive: true });
    
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `database-${timestamp}.sqlite`);
    
    // Perform atomic backup using VACUUM INTO, with WAL-flushing fallback
    try {
      db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}';`);
    } catch {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch { /* ignore */ }
      await fsp.copyFile(dbPath, backupPath);
      // Also copy WAL file if present
      const walPath = `${dbPath}-wal`;
      if (fs.existsSync(walPath)) {
        await fsp.copyFile(walPath, `${backupPath}-wal`).catch(() => {});
      }
    }
    console.log(`[Automation] Database backed up to ${backupPath}`);
    
    // Cleanup old backups (keep last 7 days)
    const files = await fsp.readdir(backupDir);
    const backups = files.filter(f => f.startsWith('database-') && f.endsWith('.sqlite'));
    if (backups.length > 7) {
      // Sort oldest first
      backups.sort();
      const toDelete = backups.slice(0, backups.length - 7);
      for (const file of toDelete) {
        await fsp.unlink(path.join(backupDir, file)).catch(() => {});
      }
      console.log(`[Automation] Deleted ${toDelete.length} old backup(s).`);
    }

    eventBus.success('Database backup completed', {
      path: backupPath,
      message: `Database backed up to ${path.basename(backupPath)}`
    });
  } catch (err) {
    console.error(`[Automation] Failed to backup database: ${err.message}`);
    eventBus.error('Database backup failed', { error: err.message });
  }
};

const runAutoDeleteWatched = async () => {
  try {
    const enabledRow = db.prepare("SELECT value FROM settings WHERE key = ?").get('autoDeleteWatchedEnabled');
    if (!enabledRow || enabledRow.value !== 'true') return;

    const settingRow = db.prepare("SELECT value FROM settings WHERE key = ?").get('autoDeleteWatchedDays');
    if (!settingRow || !settingRow.value) return;
    const days = parseInt(settingRow.value, 10);
    if (isNaN(days) || days <= 0) return;

    console.log(`[Automation] Running auto-delete for watched media (older than ${days} days)...`);

    // Use a computed cutoff datetime bound as a parameter — avoids SQL injection (#1)
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19);

    const moviesToDelete = db.prepare(
      `SELECT id, title, file_path, folder_path FROM movies
       WHERE watched = 1 AND file_path IS NOT NULL AND watched_at <= ?`
    ).all(cutoff);

    for (const movie of moviesToDelete) {
      try {
        await safelyDeleteMovieFiles(movie);
        console.log(`[Automation] Auto-deleted watched movie files: ${movie.title}`);
        db.prepare("UPDATE movies SET file_path = NULL, status = 'unmonitored', monitored = 0 WHERE id = ?").run(movie.id);
      } catch (err) {
        console.error(`[Automation] Failed to auto-delete movie ${movie.title}: ${err.message}`);
      }
    }

    const epsToDelete = db.prepare(
      `SELECT id, title, file_path FROM episodes
       WHERE watched = 1 AND file_path IS NOT NULL AND watched_at <= ?`
    ).all(cutoff);

    for (const ep of epsToDelete) {
      try {
        if (fs.existsSync(ep.file_path)) {
          await fsp.unlink(ep.file_path);
          console.log(`[Automation] Auto-deleted watched episode: ${ep.title}`);
        }
        // Mirror movie behavior (status='unmonitored'): search cycle requires monitored=1,
        // so this keeps deleted episodes out of searches/stats without redownload churn.
        db.prepare("UPDATE episodes SET file_path = NULL, status = 'unmonitored', monitored = 0 WHERE id = ?").run(ep.id);
      } catch (err) {
        console.error(`[Automation] Failed to auto-delete episode ${ep.title}: ${err.message}`);
      }
    }
  } catch (err) {
    console.error(`[Automation] Error running auto-delete watched: ${err.message}`);
  }
};

const runPosterCacheWarmer = async () => {
  console.log('[Automation] Running Poster Cache Warmer...');
  let downloadedCount = 0;
  
  const processItem = async (item, type) => {
    if (item.tmdb_id && item.poster_path) {
      const existing = imageService.posterPath(type, item.tmdb_id);
      if (!fs.existsSync(existing)) {
        try {
          await imageService.ensurePoster(type, item.tmdb_id, item.poster_path);
          downloadedCount++;
        } catch (err) {
          console.error(`[Automation] Poster Cache Warmer failed for ${type} ${item.tmdb_id}: ${err.message}`);
        }
      }
    }
  };

  const movies = db.prepare("SELECT tmdb_id, poster_path FROM movies WHERE tmdb_id IS NOT NULL AND poster_path IS NOT NULL").all();
  await runWithConcurrency(movies, 5, m => processItem(m, 'movies'));

  const shows = db.prepare("SELECT tmdb_id, poster_path FROM shows WHERE tmdb_id IS NOT NULL AND poster_path IS NOT NULL").all();
  await runWithConcurrency(shows, 5, s => processItem(s, 'shows'));

  console.log(`[Automation] Poster Cache Warmer complete. Downloaded ${downloadedCount} missing posters.`);
};

const runOrphanedFileDetector = async () => {
  console.log('[Automation] Running Orphaned File Detector...');
  
  const pathsResult = db.prepare('SELECT path FROM library_paths').all();
  const validRootPaths = [];
  
  for (const row of pathsResult) {
    if (fs.existsSync(row.path)) {
      validRootPaths.push(row.path);
    }
  }

  if (validRootPaths.length === 0) {
    console.log('[Automation] No valid library paths accessible. Aborting Orphaned File Detector.');
    return;
  }

  const allDiskFiles = new Set();
  
  const walkDir = async (dir) => {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walkDir(fullPath);
        } else if (isVideoFile(entry.name)) {
          allDiskFiles.add(fullPath);
        }
      }
    } catch {
      // ignore access errors
    }
  };

  for (const rootPath of validRootPaths) {
    await walkDir(rootPath);
  }

  const dbMovies = db.prepare("SELECT file_path FROM movies WHERE file_path IS NOT NULL").all();
  const dbEpisodes = db.prepare("SELECT file_path FROM episodes WHERE file_path IS NOT NULL").all();
  
  const dbFiles = new Set();
  for (const m of dbMovies) dbFiles.add(m.file_path);
  for (const e of dbEpisodes) dbFiles.add(e.file_path);
  
  // Find orphaned (on disk but not in DB)
  const orphaned = [];
  for (const diskFile of allDiskFiles) {
    if (!dbFiles.has(diskFile)) {
      orphaned.push(diskFile);
    }
  }
  
  // Get existing unmanaged files in DB
  let existingOrphanedRows = [];
  try {
    existingOrphanedRows = db.prepare("SELECT id, file_path FROM unmanaged_files").all();
  } catch {
    // Unmanaged files table might not exist yet if migration hasn't run
  }
  const existingOrphanedSet = new Set(existingOrphanedRows.map(r => r.file_path));
  
  let newOrphanCount = 0;
  let resolvedOrphanCount = 0;

  try {
    db.transaction(() => {
      const insertStmt = db.prepare("INSERT INTO unmanaged_files (file_path, library_path, size) VALUES (?, ?, ?)");
      const deleteStmt = db.prepare("DELETE FROM unmanaged_files WHERE file_path = ?");
      
      // Insert new ones
      for (const orphan of orphaned) {
        if (!existingOrphanedSet.has(orphan)) {
          try {
            const stat = fs.statSync(orphan);
            const libPath = validRootPaths.find(p => orphan.startsWith(p)) || '';
            insertStmt.run(orphan, libPath, stat.size);
            newOrphanCount++;
          } catch { /* ignore */ }
        }
      }
      
      // Delete resolved ones (no longer on disk or now tracked)
      const currentOrphanedSet = new Set(orphaned);
      for (const existingRow of existingOrphanedRows) {
        if (!currentOrphanedSet.has(existingRow.file_path)) {
          deleteStmt.run(existingRow.file_path);
          resolvedOrphanCount++;
        }
      }
    })();
  } catch (err) {
    console.error('[Automation] Orphaned File Detector DB transaction failed:', err.message);
  }
  
  console.log(`[Automation] Orphaned File Detector complete. Found ${newOrphanCount} new orphans, resolved ${resolvedOrphanCount}.`);
};

const runDeepMetadataRefresh = async () => {
  console.log('[Automation] Running Stale Metadata Refresh...');
  
  const cutoffDate = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 19);
  
  const movies = db.prepare(`
    SELECT id, tmdb_id, title 
    FROM movies 
    WHERE status != 'unmonitored' AND added_at <= ? 
      AND (last_refreshed_at IS NULL OR last_refreshed_at <= ?)
  `).all(cutoffDate, cutoffDate);
  
  let moviesUpdated = 0;

  await runWithConcurrency(movies, 3, async (movie) => {
    try {
      const tmdbData = await tmdbService.getMovieById(movie.tmdb_id);
      if (tmdbData) {
        db.prepare("UPDATE movies SET rating = ?, poster_path = ?, overview = ?, last_refreshed_at = datetime('now') WHERE id = ?")
          .run(tmdbData.vote_average || 0, tmdbData.poster_path, tmdbData.overview, movie.id);
        if (tmdbData.poster_path) {
          imageService.ensurePoster('movies', movie.tmdb_id, tmdbData.poster_path).catch(() => {});
        }
        moviesUpdated++;
      } else {
        db.prepare("UPDATE movies SET last_refreshed_at = datetime('now') WHERE id = ?").run(movie.id);
      }
    } catch (err) {
      console.error(`[Automation] Failed to deep refresh metadata for movie ${movie.title}: ${err.message}`);
    }
  });

  const shows = db.prepare(`
    SELECT id, tmdb_id, title, monitored 
    FROM shows 
    WHERE status != 'unmonitored' AND added_at <= ? 
      AND (last_refreshed_at IS NULL OR last_refreshed_at <= ?)
  `).all(cutoffDate, cutoffDate);
  
  let showsUpdated = 0;

  await runWithConcurrency(shows, 3, async (show) => {
    try {
      const data = await tmdbService.getShowById(show.tmdb_id);
      if (data) {
        const network = data.networks?.map(n => n.name).join(', ') || '';
        const originCountry = (data.origin_country || []).join(', ');
        db.prepare("UPDATE shows SET rating = ?, poster_path = ?, overview = ?, tmdb_status = ?, network = ?, origin_country = ?, last_refreshed_at = datetime('now') WHERE id = ?")
          .run(data.vote_average || 0, data.poster_path, data.overview, data.status || '', network, originCountry, show.id);
        if (data.poster_path) {
          imageService.ensurePoster('shows', show.tmdb_id, data.poster_path).catch(() => {});
        }

        const isShowMonitored = show.monitored === 1;
        const initialStatus = isShowMonitored ? 'monitored' : 'unmonitored';
        const initialMonitored = isShowMonitored ? 1 : 0;

        const seasons = await tmdbService.getShowSeasons(show.tmdb_id);
        const insertEp = db.prepare(`
          INSERT INTO episodes (show_id, season_number, episode_number, title, overview, status, air_date, monitored, runtime)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(show_id, season_number, episode_number) DO UPDATE SET
            title = excluded.title,
            overview = excluded.overview,
            air_date = excluded.air_date,
            runtime = excluded.runtime
        `);

        const tmdbEpisodeKeys = new Set();
        // Same reliability guard as runRefreshMetadata: never prune against a failed TMDB fetch.
        let reliableFetch = seasons.length > 0;
        for (const s of seasons) {
          if (!reliableFetch) break;
          if (s.season_number === 0) continue;
          const episodes = await tmdbService.getSeasonEpisodes(show.tmdb_id, s.season_number);
          if (episodes.length === 0) {
            reliableFetch = false;
            break;
          }
          for (const ep of episodes) {
            const key = `${ep.season_number}|${ep.episode_number}`;
            tmdbEpisodeKeys.add(key);
            insertEp.run(show.id, ep.season_number, ep.episode_number, ep.name, ep.overview, initialStatus, ep.air_date, initialMonitored, ep.runtime || null);
          }
        }

        if (!reliableFetch) {
          console.warn(`[Automation] Skipping stale-episode cleanup for "${show.title}" — TMDB episode data incomplete or unavailable.`);
        } else {
          const allDbEpisodes = db.prepare(
            'SELECT id, season_number, episode_number, status FROM episodes WHERE show_id = ?'
          ).all(show.id);

          db.transaction(() => {
            const deleteStale = db.prepare('DELETE FROM episodes WHERE id = ?');
            for (const ep of allDbEpisodes) {
              const key = `${ep.season_number}|${ep.episode_number}`;
              if (!tmdbEpisodeKeys.has(key) && ep.status !== 'downloaded') {
                deleteStale.run(ep.id);
              }
            }
          })();
        }
        await tvmazeService.syncShowEpisodes(show.id).catch(() => {});

        showsUpdated++;
      } else {
        db.prepare("UPDATE shows SET last_refreshed_at = datetime('now') WHERE id = ?").run(show.id);
      }
    } catch (err) {
      console.error(`[Automation] Failed to deep refresh metadata for show ${show.title}: ${err.message}`);
    }
  });

  console.log(`[Automation] Stale Metadata Refresh complete. Refreshed ${moviesUpdated} movies and ${showsUpdated} shows.`);
};

const runReleaseMonitoring = async () => {
  console.log('[Automation] Running Release Monitoring...');
  
  const moviesRes = db.prepare(`
    UPDATE movies 
    SET next_search_at = datetime('now'), search_state = 'PENDING'
    WHERE (status IN ('monitored', 'missing'))
      AND monitored = 1
      AND release_date IS NOT NULL 
      AND release_date <= date('now', 'localtime')
      AND (last_searched_at IS NULL OR last_searched_at < datetime(release_date))
  `).run();

  const episodesRes = db.prepare(`
    UPDATE episodes 
    SET next_search_at = datetime('now'), search_state = 'PENDING'
    WHERE (status IN ('monitored', 'missing'))
      AND monitored = 1
      AND EXISTS (SELECT 1 FROM shows s WHERE s.id = episodes.show_id AND s.monitored = 1)
      AND (
        (airstamp IS NOT NULL AND datetime(airstamp, '+30 minutes') <= datetime('now'))
        OR (airstamp IS NULL AND air_date IS NOT NULL AND air_date <= ${getAiredCutoffSql()})
      )
      AND (last_searched_at IS NULL OR last_searched_at < COALESCE(datetime(airstamp), datetime(air_date)))
  `).run();

  console.log(`[Automation] Release Monitoring complete. Scheduled search for ${moviesRes.changes} movies and ${episodesRes.changes} episodes.`);
};

// ── Music: Search Cycle ───────────────────────────────────────────────────────

const runMusicSearchCycle = async () => {
  // Fetch active torrents to prevent double-downloading
  const activeTorrents = await downloadClientService.getTorrents().catch(() => []);
  const activeTitles = new Set(activeTorrents.map(t => t.name?.toLowerCase().trim()).filter(Boolean));

  const missingAlbums = db.prepare(`
    SELECT al.*, a.name as artist_name
    FROM music_albums al
    JOIN music_artists a ON a.id = al.artist_id
    WHERE a.monitored = 1 AND al.monitored = 1 AND al.status = 'monitored'
    LIMIT 10
  `).all();

  if (missingAlbums.length === 0) return 'skipped';

  console.log(`[MusicSearch] Searching for ${missingAlbums.length} missing albums...`);
  const indexerService = require('./indexerService');
  let grabbed = 0;

  for (const album of missingAlbums) {
    try {
      // Skip if already active in the download client
      const albumKey = `${album.artist_name} ${album.title}`.toLowerCase().trim();
      const alreadyActive = [...activeTitles].some(t => t.includes(albumKey) || t.includes(album.title.toLowerCase().trim()));
      if (alreadyActive) {
        console.log(`[MusicSearch] Already in download client, skipping: ${album.artist_name} - ${album.title}`);
        db.prepare("UPDATE music_albums SET status = 'downloading' WHERE id = ?").run(album.id);
        continue;
      }

      const profile = db.prepare('SELECT * FROM music_quality_profiles WHERE id = ?').get(album.quality_profile_id);
      const results = await indexerService.searchMusic(album.artist_name, album.title, profile, false);
      const best = results && results[0];
      if (best && best.link) {
        await downloadClientService.addTorrent(best.link, 'music');
        db.prepare("UPDATE music_albums SET status = 'downloading' WHERE id = ?").run(album.id);
        grabbed++;
        console.log(`[MusicSearch] Grabbed: ${album.artist_name} - ${album.title} (${best.title})`);
      } else {
        console.log(`[MusicSearch] No release found: ${album.artist_name} - ${album.title}`);
      }
    } catch (err) {
      console.warn(`[MusicSearch] Failed for album ${album.title}: ${err.message}`);
    }
  }

  console.log(`[MusicSearch] Done — grabbed ${grabbed}/${missingAlbums.length} albums.`);
};

// ── Music: Metadata Refresh ───────────────────────────────────────────────────

const runMusicMetadataRefresh = async () => {
  const staleArtists = db.prepare(`
    SELECT * FROM music_artists
    WHERE last_refreshed_at IS NULL
       OR last_refreshed_at < datetime('now', '-7 days')
    ORDER BY last_refreshed_at ASC
    LIMIT 5
  `).all();

  if (staleArtists.length === 0) return 'skipped';

  const musicMetadataService = require('./musicMetadataService');
  const musicLibraryService = require('./musicLibraryService');

  console.log(`[MusicMetadata] Refreshing ${staleArtists.length} artists...`);

  for (const artist of staleArtists) {
    try {
      const fresh = await musicMetadataService.getArtistById(artist.mbid);
      if (!fresh) continue;

      db.prepare(`
        UPDATE music_artists SET
          overview = ?, genres = ?, rating = ?,
          last_refreshed_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(fresh.overview || '', JSON.stringify(fresh.genres || []), fresh.rating || 0, artist.id);

      // Sync any new release groups
      await musicLibraryService.syncArtistAlbums(artist.id, fresh.releaseGroups || []);
      console.log(`[MusicMetadata] Refreshed: ${artist.name}`);
    } catch (err) {
      console.warn(`[MusicMetadata] Failed for ${artist.name}: ${err.message}`);
    }
  }
};

// ── Music: New Release Check ──────────────────────────────────────────────────

const runMusicNewReleaseCheck = async () => {
  // Find monitored artists who have unmonitored albums released in the last 30 days
  const recentNewAlbums = db.prepare(`
    SELECT al.id, al.title, al.year, al.release_date, a.name as artist_name
    FROM music_albums al
    JOIN music_artists a ON a.id = al.artist_id
    WHERE a.monitored = 1
      AND al.monitored = 1
      AND al.status = 'monitored'
      AND al.release_date >= date('now', '-30 days')
      AND al.release_date <= date('now')
  `).all();

  if (recentNewAlbums.length === 0) return 'skipped';

  console.log(`[MusicRelease] Found ${recentNewAlbums.length} newly released monitored albums — scheduling search.`);
  // These will be picked up by the next music_search_cycle run
};

// ── Music: Library Scan ───────────────────────────────────────────────────────

const runMusicLibraryScan = async () => {
  console.log('[Automation] Running music library scan...');
  return await musicScannerService.scanMusicLibrary();
};

const init = () => {
  const tasks = [
    { id: 'search_cycle',           name: 'Torrent Search Cycle',           desc: 'Searches for missing monitored movies and episodes and sends them to the download client.', fn: runSearchCycle },
    { id: 'refresh_metadata',       name: 'Refresh Metadata',               desc: 'Nightly trickle-refresh of metadata to keep posters, overviews, ratings and seasons up to date.', fn: runRefreshMetadata },
    { id: 'simkl_watched_sync',     name: 'Simkl Watched Sync',             desc: 'Syncs watched status from your Simkl account to your local library.',                     fn: runSimklWatchedSync },
    { id: 'missing_files_check',    name: 'Missing Files Check',            desc: 'Quickly checks library folders and removes items that have been deleted from disk.',       fn: runMissingFilesCheck },
    { id: 'database_backup',        name: 'Database Backup',                desc: 'Creates a compressed backup of the SQLite database to prevent data loss.',                 fn: runDatabaseBackup },
    { id: 'auto_delete_watched',    name: 'Auto-Delete Watched',            desc: 'Automatically deletes media a configured number of days after watching.',                  fn: runAutoDeleteWatched },
    { id: 'poster_cache_warmer',    name: 'Poster Cache Warmer',            desc: 'Proactively downloads missing poster images for all media.',                                fn: runPosterCacheWarmer },
    { id: 'orphaned_files',         name: 'Orphaned File Detector',         desc: 'Scans library folders for unmanaged video files not tracked in the database.',              fn: runOrphanedFileDetector },
    { id: 'deep_metadata',          name: 'Stale Metadata Refresh',         desc: 'Periodically checks and updates TMDB metadata for items added more than 30 days ago.',      fn: runDeepMetadataRefresh },
    { id: 'release_monitor',        name: 'Release Monitoring',             desc: 'Triggers an immediate search for monitored media that has just passed its release date.',   fn: runReleaseMonitoring },
    { id: 'music_search_cycle',     name: 'Music Search Cycle',             desc: 'Searches for missing monitored albums and sends them to the download client.',              fn: runMusicSearchCycle },
    { id: 'music_metadata_refresh', name: 'Music Metadata Refresh',         desc: 'Refreshes artist and album metadata from MusicBrainz.',                                     fn: runMusicMetadataRefresh },
    { id: 'music_new_release_check',name: 'Music New Release Check',        desc: 'Checks for new album releases from monitored artists.',                                      fn: runMusicNewReleaseCheck },
    { id: 'music_library_scan',     name: 'Music Library Scan',             desc: 'Scans configured music library folders, imports new audio tracks, and updates tags.',       fn: runMusicLibraryScan },
  ];

  for (const task of tasks) {
    const cronExp = getSchedule(task.id);
    taskRegistry.registerTask(task.id, task.name, task.desc, cronExp, task.fn);
    scheduleTask(task.id, cronExp);
  }

  try {
    musicScannerService.consolidateMultiDiscAlbums(db);
  } catch { /* ignore */ }

  console.log('[Automation] Background tasks initialized.');
};

// Called by settings API to hot-reload schedules without restart
const rescheduleAll = (newSchedules) => {
  for (const [taskId, cronExp] of Object.entries(newSchedules)) {
    if (activeJobs[taskId]) {
      scheduleTask(taskId, cronExp);
      console.log(`[Automation] Rescheduled ${taskId} → ${cronExp}`);
    }
  }
};

module.exports = {
  init,
  runSearchCycle,
  runMissingFilesCheck,
  runMusicLibraryScan,
  rescheduleAll,
};
