const db = require('../config/database');
const { getAiredCutoffSql } = require('../utils/airDate');
const tmdbService = require('./tmdbService');
const tvmazeService = require('./tvmazeService');
const fs = require('fs');
const path = require('path');
const { getNamingConfig, sanitizeTitle, formatSeriesFolder } = require('./mediaManagementService');
const { isWatchedSyncEnabled } = require('../utils/settings');
const eventBus = require('./eventBus');
const imageService = require('./imageService');
const { findLargestVideoFile, findMatchingMovieFolders } = require('../utils/fileUtils');
const { safeLogValue } = require('../utils/safeLog');
const { parseResolution, parseCodec } = require('../utils/mediaParsing');
const { parseAudioFromFileName } = require('../utils/videoUtils');
const { scanSubtitleLangs } = require('./scanner/fileScanner');


const addMovie = async (tmdbId, rootFolderPath = null) => {
  // Check if it already exists
  const existing = db.prepare('SELECT id FROM movies WHERE tmdb_id = ?').get(tmdbId);
  if (existing) {
    throw new Error('Movie already in library');
  }

  // Fetch from TMDB to get the details
  const movieDetails = await tmdbService.getMovieById(tmdbId);
  if (!movieDetails) {
    throw new Error('Movie not found on TMDB');
  }

  const year = movieDetails.release_date ? parseInt(movieDetails.release_date.split('-')[0]) : null;
  const genres = movieDetails.genres ? movieDetails.genres.map(g => g.name).join(', ') : '';

  // Get the actual digital/physical release date
  // Falls back to theatrical + 90 days if TMDB has no digital/physical date yet
  let releaseDate = await tmdbService.getMovieReleaseDates(tmdbId);
  if (!releaseDate && movieDetails.release_date) {
    // No digital date yet — estimate 90 days after theatrical
    const theatrical = new Date(movieDetails.release_date);
    theatrical.setDate(theatrical.getDate() + 90);
    releaseDate = theatrical.toISOString().split('T')[0];
  }

  // Default to the first configured quality profile
  const defaultProfile = db.prepare('SELECT id FROM quality_profiles ORDER BY id ASC LIMIT 1').get();
  const defaultProfileId = defaultProfile?.id || null;

  const insert = db.prepare(`
    INSERT INTO movies (tmdb_id, title, year, poster_path, overview, status, rating, genres, quality_profile_id, release_date, runtime)
    VALUES (?, ?, ?, ?, ?, 'monitored', ?, ?, ?, ?, ?)
  `);
  
  const result = insert.run(
    movieDetails.id,
    movieDetails.title,
    year,
    movieDetails.poster_path,
    movieDetails.overview,
    movieDetails.vote_average || 0,
    genres,
    defaultProfileId,
    releaseDate || null,
    movieDetails.runtime || null
  );

  // Pre-create the movie folder
  try {
    const paths = db.prepare('SELECT path, type FROM library_paths').all();
    const configuredRoots = paths.map((p) => path.resolve(p.path));
    const isWithinConfiguredLibrary = (candidate) => {
      const resolvedCandidate = path.resolve(candidate);
      return configuredRoots.some(
        (root) => resolvedCandidate === root || resolvedCandidate.startsWith(root + path.sep)
      );
    };

    // A caller may request a specific root, but only configured library roots are allowed.
    // Use the stored root string (not the request value) when building output paths.
    const requestedRoot = rootFolderPath ? path.resolve(rootFolderPath) : null;
    const configuredRequestedRoot = requestedRoot
      ? paths.find(p => path.resolve(p.path) === requestedRoot)
      : null;
    let libraryRoot = configuredRequestedRoot?.path || null;
    if (!libraryRoot) {
      if (paths.length > 0) {
        libraryRoot = paths.find(p => p.type === 'movies')?.path
          || paths.find(p => p.path.toLowerCase().includes('movie'))?.path
          || paths[0].path;
      }
    }

    const resolvedLibraryRoot = libraryRoot ? path.resolve(libraryRoot) : null;

    if (resolvedLibraryRoot && isWithinConfiguredLibrary(resolvedLibraryRoot)) {
      const isDedicatedPath = paths.some(p => p.type === 'movies' && path.resolve(p.path) === resolvedLibraryRoot) 
        || resolvedLibraryRoot.toLowerCase().includes('movie');
      const config = getNamingConfig();
      
      let folderName = `${movieDetails.title} (${year})`;
      if (config.renameMovies) {
        let format = config.standardMovieFormat;
        format = format.replace('{Movie Title}', sanitizeTitle(movieDetails.title, config));
        format = format.replace('{Release Year}', year || '');
        folderName = format;
      } else {
        folderName = sanitizeTitle(folderName, config);
      }

      let safeFolderName = path.basename(folderName);
      while (safeFolderName.endsWith('.')) {
        safeFolderName = safeFolderName.slice(0, -1);
      }
      if (!safeFolderName) safeFolderName = 'movie';

      const destFolder = isDedicatedPath 
        ? path.resolve(resolvedLibraryRoot, safeFolderName) 
        : path.resolve(resolvedLibraryRoot, 'Movies', safeFolderName);

      const safeTitle = sanitizeTitle(movieDetails.title, config);
      const unformattedFolder = path.resolve(resolvedLibraryRoot, `${safeTitle} (${year})`);

      let targetFolder = null;
      for (const candidate of [destFolder, unformattedFolder]) {
        if (!isWithinConfiguredLibrary(candidate)) continue;
        if (!fs.existsSync(candidate)) continue;
        targetFolder = candidate;
        break;
      }

      if (!targetFolder) {
        // Existing downloads may use different punctuation than the current
        // naming settings (e.g. "Title - Subtitle (Year)" vs "Title Subtitle (Year)").
        const searchRoots = paths.filter(p => p.type === 'movies').map(p => path.resolve(p.path));
        const candidates = searchRoots.length > 0
          ? await findMatchingMovieFolders(searchRoots, movieDetails.title, year)
          : [];
        for (const candidate of candidates) {
          if (!isWithinConfiguredLibrary(candidate)) continue;
          if (!fs.existsSync(candidate)) continue;
          targetFolder = path.resolve(candidate);
          break;
        }
      }

      if (!targetFolder) {
        console.warn('[LibraryService] Skipping movie folder setup: resolved path is outside configured library paths.');
      } else {
        db.prepare('UPDATE movies SET folder_path = ? WHERE id = ?').run(targetFolder, result.lastInsertRowid);

        // If the movie directory already exists on disk and contains a video file, immediately link it
        const probeExistingMovieFolder = async (folderPath) => {
          if (!isWithinConfiguredLibrary(folderPath)) return null;
          if (!fs.existsSync(folderPath)) return null;
          const videoMatch = await findLargestVideoFile(folderPath);
          if (!videoMatch || !videoMatch.path) return null;
          if (!isWithinConfiguredLibrary(videoMatch.path)) return null;
          return videoMatch;
        };

        try {
          const videoMatch = await probeExistingMovieFolder(targetFolder);
          if (videoMatch) {
            const resolution = parseResolution(videoMatch.name);
            const codec = parseCodec(videoMatch.name);
            const audio = parseAudioFromFileName(videoMatch.name);
            const subLangs = await scanSubtitleLangs(videoMatch.path).catch(() => []);
            db.prepare(`
              UPDATE movies 
              SET file_path = ?, status = 'downloaded', file_size = ?, resolution = ?, codec = ?, audio = ?, subtitles = ?
              WHERE id = ?
            `).run(
              videoMatch.path,
              videoMatch.size,
              resolution !== 'Unknown' ? resolution : null,
              codec,
              audio,
              JSON.stringify(subLangs),
              result.lastInsertRowid
            );
          }
        } catch {
          console.error('[LibraryService] Failed to probe existing video file.');
        }
      }
    }
  } catch (err) {
    console.error(`[LibraryService] Failed to determine movie folder:`, err.message);
  }

  // Auto-approve any pending request for this movie
  db.prepare("UPDATE requests SET status = 'approved' WHERE tmdb_id = ? AND type = 'movie' AND status = 'pending'").run(movieDetails.id);

  // If this movie was already marked as watched (Simkl sync), apply it
  if (isWatchedSyncEnabled()) {
    const watchedEntry = db.prepare('SELECT 1 FROM watched_tmdb WHERE tmdb_id = ? AND type = ?').get(tmdbId, 'movie');
    if (watchedEntry) {
      db.prepare('UPDATE movies SET watched = 1 WHERE id = ?').run(result.lastInsertRowid);
    }
  }

  // Pre-cache poster in background
  if (movieDetails.poster_path) {
    imageService.ensurePoster('movies', movieDetails.id, movieDetails.poster_path)
      .catch(err => console.error(`[LibraryService] Failed to cache poster for movie ${movieDetails.title}:`, err.message));
  }

  return { id: result.lastInsertRowid, tmdb_id: movieDetails.id, title: movieDetails.title };
};

const getMovies = (limit = 0, offset = 0, sort = 'added_desc', filters = {}) => {
  const sortMap = {
    'added_desc': 'm.added_at DESC, m.id DESC',
    'added_asc': 'm.added_at ASC, m.id ASC',
    'rating_desc': 'm.rating DESC, m.added_at DESC',
    'rating_asc': 'm.rating ASC, m.added_at DESC',
    'title_asc': 'm.title ASC, m.added_at DESC',
    'title_desc': 'm.title DESC, m.added_at DESC',
    'year_desc': 'm.year DESC, m.added_at DESC',
    'year_asc': 'm.year ASC, m.added_at DESC',
    'size_desc': 'm.file_size DESC, m.added_at DESC',
    'size_asc': 'm.file_size ASC, m.added_at DESC',
  };
  let sql = `
    SELECT m.id, m.tmdb_id, m.title, m.year, m.poster_path,
           m.release_date, m.runtime, m.rating, m.genres, m.status, m.monitored, m.watched,
           m.watched_at, m.watch_progress, m.resolution, m.codec, m.audio, m.file_size,
           m.subtitles, m.quality_profile_id, m.added_at, m.last_searched_at,
           m.folder_path, m.file_path, m.scene_name, m.ignore_cleanup,
           qp.name as quality_profile_name
    FROM movies m
    LEFT JOIN quality_profiles qp ON m.quality_profile_id = qp.id
  `;

  const conditions = [];
  const params = [];

  if (filters.status) {
    if (filters.status === 'missing') {
      conditions.push("(m.status = 'missing' OR (m.status != 'downloaded' AND m.status != 'downloading' AND m.monitored = 1 AND (m.file_path IS NULL OR m.file_path = '')))");
    } else {
      conditions.push('m.status = ?');
      params.push(filters.status);
    }
  }
  if (filters.qualityProfileId) {
    conditions.push('m.quality_profile_id = ?');
    params.push(filters.qualityProfileId);
  }

  if (conditions.length > 0) {
    sql += ` WHERE ${conditions.join(' AND ')} `;
  }

  sql += ` ORDER BY ${sortMap[sort] || 'm.added_at DESC, m.id DESC'}`;

  const safeLimit = Math.max(0, parseInt(limit, 10) || 0);
  const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
  if (safeLimit > 0) {
    sql += ` LIMIT ? OFFSET ?`;
    params.push(safeLimit, safeOffset);
  }

  return db.prepare(sql).all(...params);
};

const addShow = async (tmdbId, rootFolderPath = null, monitorLevel = 'all', monitoredSeasons = null) => {
  const existing = db.prepare('SELECT id FROM shows WHERE tmdb_id = ?').get(tmdbId);
  if (existing) {
    throw new Error('Show already in library');
  }

  const showDetails = await tmdbService.getShowById(tmdbId);
  if (!showDetails) {
    throw new Error('Show not found on TMDB');
  }

  const year = showDetails.first_air_date ? parseInt(showDetails.first_air_date.split('-')[0]) : null;
  const genres = showDetails.genres ? showDetails.genres.map(g => g.name).join(', ') : '';

  // Default to the first configured quality profile
  const defaultProfile = db.prepare('SELECT id FROM quality_profiles ORDER BY id ASC LIMIT 1').get();
  const defaultProfileId = defaultProfile?.id || null;

  const runtime = showDetails.episode_run_time?.length ? Math.round(showDetails.episode_run_time.reduce((a, b) => a + b, 0) / showDetails.episode_run_time.length) : null;

  const network = showDetails.networks?.map(n => n.name).join(', ') || '';
  const originCountry = (showDetails.origin_country || []).join(', ');

  const insert = db.prepare(`
    INSERT INTO shows (tmdb_id, title, year, poster_path, overview, status, rating, genres, tmdb_status, quality_profile_id, runtime, network, origin_country)
    VALUES (?, ?, ?, ?, ?, 'monitored', ?, ?, ?, ?, ?, ?, ?)
  `);
  
  const result = insert.run(
    showDetails.id,
    showDetails.name,
    year,
    showDetails.poster_path,
    showDetails.overview,
    showDetails.vote_average || 0,
    genres,
    showDetails.status || '',
    defaultProfileId,
    runtime,
    network,
    originCountry
  );
  
  const internalShowId = result.lastInsertRowid;

  // Mark show as syncing so UI knows episodes aren't ready yet
  db.prepare("UPDATE shows SET episodes_syncing = 1 WHERE id = ?").run(internalShowId);

  // Move episode population to background to prevent unbounded TMDB API requests from blocking addShow
  setImmediate(async () => {
    try {
      const seasons = await tmdbService.getShowSeasons(tmdbId);
      const insertEpSync = db.transaction((eps) => {
        const insertEp = db.prepare(`
          INSERT INTO episodes (show_id, season_number, episode_number, title, overview, status, air_date, monitored, runtime)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(show_id, season_number, episode_number) DO NOTHING
        `);
        
        const latestSeasonNumber = eps.length > 0 ? Math.max(...eps.map(e => e.season_number)) : 0;
        const normalizedMonitoredSeasons = Array.isArray(monitoredSeasons) ? monitoredSeasons.map(Number) : null;

        for (const ep of eps) {
          let isMonitored = 1;
          const isSeasonMonitored = !normalizedMonitoredSeasons || normalizedMonitoredSeasons.includes(Number(ep.season_number));

          if (!isSeasonMonitored) {
            isMonitored = 0;
          } else if (monitorLevel === 'none') {
            isMonitored = 0;
          } else if (monitorLevel === 'first') {
            isMonitored = ep.season_number === 1 ? 1 : 0;
          } else if (monitorLevel === 'latest') {
            isMonitored = ep.season_number === latestSeasonNumber ? 1 : 0;
          } else if (monitorLevel === 'future') {
            // Parse plain YYYY-MM-DD as local noon to avoid UTC midnight shifting the
            // boundary into the next local day on servers east of UTC.
            let airDateObj = null;
            if (ep.air_date) {
              if (ep.air_date.includes('T') || ep.air_date.includes(' ')) {
                airDateObj = new Date(ep.air_date);
              } else {
                const [y, m, d] = ep.air_date.split('-').map(Number);
                airDateObj = new Date(y, m - 1, d, 12, 0, 0);
              }
            }
            const isFuture = !airDateObj || airDateObj > new Date();
            isMonitored = isFuture ? 1 : 0;
          }

          const initialStatus = isMonitored ? 'monitored' : 'missing';

          insertEp.run(internalShowId, ep.season_number, ep.episode_number, ep.name, ep.overview, initialStatus, ep.air_date, isMonitored, ep.runtime || null);
        }
      });
      
      const epsToInsert = [];
      for (const s of seasons) {
        if (s.season_number === 0) continue;
        const episodes = await tmdbService.getSeasonEpisodes(tmdbId, s.season_number);
        epsToInsert.push(...episodes);
      }
      
      if (epsToInsert.length > 0) {
        insertEpSync(epsToInsert);

        // Sync watched status from existing watch_history
        try {
          db.prepare(`
            UPDATE episodes
            SET watched = 1,
                watched_at = COALESCE(episodes.watched_at, (
                  SELECT w.watched_at 
                  FROM watch_history w 
                  WHERE w.tmdb_id = ? 
                    AND (
                      (w.type = 'episode' AND w.season_number = episodes.season_number AND w.episode_number = episodes.episode_number)
                      OR (w.type = 'show' AND (episodes.file_path IS NOT NULL OR (episodes.air_date IS NOT NULL AND episodes.air_date <= date('now', 'localtime'))))
                    )
                  LIMIT 1
                ))
            WHERE show_id = ? AND watched = 0 AND EXISTS (
              SELECT 1 
              FROM watch_history w 
              WHERE w.tmdb_id = ? 
                AND (
                  (w.type = 'episode' AND w.season_number = episodes.season_number AND w.episode_number = episodes.episode_number)
                  OR (w.type = 'show' AND (episodes.file_path IS NOT NULL OR (episodes.air_date IS NOT NULL AND episodes.air_date <= date('now', 'localtime'))))
                )
            )
          `).run(tmdbId, internalShowId, tmdbId);
        } catch { /* ignore */ }
      }

      await tvmazeService.syncShowEpisodes(internalShowId).catch((err) => {
        console.warn('[TVMaze] Show add sync skipped:', err.message);
      });

      // Apply Simkl watched progress once episodes exist so the newly added
      // show reflects watched seasons/episodes immediately.
      try {
        const simklService = require('./simklService');
        const freshShow = db.prepare('SELECT * FROM shows WHERE id = ?').get(internalShowId);
        if (freshShow) await simklService.syncShowWatchedStatus(freshShow);
      } catch (err) {
        console.warn('[SimklSync] Show add watched sync skipped:', err.message);
      }

      // Clear the syncing flag and broadcast completion so UI can refresh episode list
      db.prepare("UPDATE shows SET episodes_syncing = 0 WHERE id = ?").run(internalShowId);
      eventBus.success('Episodes synced', { showId: internalShowId, type: 'show', title: showDetails.name });
    } catch (err) {
      db.prepare("UPDATE shows SET episodes_syncing = 0 WHERE id = ?").run(internalShowId);
      console.error('Failed to fetch and save episodes in background:', err.message);
    }
  });


  // Pre-create the show folder
  try {
    const paths = db.prepare('SELECT path, type FROM library_paths').all();
    let libraryRoot = rootFolderPath;
    if (!libraryRoot) {
      if (paths.length > 0) {
        libraryRoot = paths.find(p => p.type === 'tv')?.path 
          || paths.find(p => p.path.toLowerCase().includes('tv') || p.path.toLowerCase().includes('show'))?.path 
          || paths[0].path;
      }
    }

    if (libraryRoot) {
      const isDedicatedPath = paths.some(p => p.type === 'tv' && p.path === libraryRoot) 
        || libraryRoot.toLowerCase().includes('tv') || libraryRoot.toLowerCase().includes('show');
      const config = getNamingConfig();
      
      const folderName = formatSeriesFolder(showDetails.name, year, config);

      const destFolder = isDedicatedPath 
        ? path.join(libraryRoot, folderName) 
        : path.join(libraryRoot, 'TV Shows', folderName);
      
      // Do not create empty show folder on disk yet.
      // The folder will only be created when the first download completes.
      db.prepare('UPDATE shows SET folder_path = ? WHERE id = ?').run(destFolder, internalShowId);
    }
  } catch (err) {
    console.error(`[LibraryService] Failed to determine show folder:`, err.message);
  }

  // Auto-approve any pending request for this show
  db.prepare("UPDATE requests SET status = 'approved' WHERE tmdb_id = ? AND type = 'tv' AND status = 'pending'").run(showDetails.id);

  // If this show was already marked as watched (Simkl sync), apply it
  if (isWatchedSyncEnabled()) {
    const watchedEntry = db.prepare('SELECT 1 FROM watched_tmdb WHERE tmdb_id = ? AND type = ?').get(tmdbId, 'show');
    if (watchedEntry) {
      db.prepare('UPDATE shows SET watched = 1 WHERE id = ?').run(internalShowId);
    }
  }

  // Pre-cache poster in background
  if (showDetails.poster_path) {
    imageService.ensurePoster('shows', showDetails.id, showDetails.poster_path)
      .catch(err => console.error('%s', safeLogValue(`[LibraryService] Failed to cache poster for show ${showDetails.name}: ${err.message}`).replace(/[\r\n]/g, '')));
  }

  return { id: internalShowId, tmdb_id: showDetails.id, title: showDetails.name };
};

const getShows = (limit = 0, offset = 0, sort = 'added_desc', filters = {}) => {
  const sortMap = {
    'added_desc':           's.added_at DESC, s.id DESC',
    'added_asc':            's.added_at ASC, s.id ASC',
    'rating_desc':          's.rating DESC, s.added_at DESC',
    'rating_asc':           's.rating ASC, s.added_at DESC',
    'title_asc':            's.title ASC, s.added_at DESC',
    'title_desc':           's.title DESC, s.added_at DESC',
    'year_desc':            's.year DESC, s.added_at DESC',
    'year_asc':             's.year ASC, s.added_at DESC',
    'season_count_desc':    'COALESCE(es.season_count, 0) DESC, s.added_at DESC',
    'season_count_asc':     'COALESCE(es.season_count, 0) ASC, s.added_at DESC',
    'missing_episodes_desc':'COALESCE(es.missing_episodes, 0) DESC, s.added_at DESC',
    'missing_episodes_asc': 'COALESCE(es.missing_episodes, 0) ASC, s.added_at DESC',
  };

  const conditions = [];
  const params = [];

  if (filters.status) {
    conditions.push('s.status = ?');
    params.push(filters.status);
  }
  if (filters.qualityProfileId) {
    conditions.push('s.quality_profile_id = ?');
    params.push(filters.qualityProfileId);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderClause = sortMap[sort] || 's.added_at DESC, s.id DESC';

  // Single CTE computes all per-show aggregates in one episodes table scan,
  // replacing the previous N+1 correlated subqueries.
  let sql = `
    WITH episode_stats AS (
      SELECT
        e.show_id,
        COUNT(*)                                                         AS episode_count,
        COUNT(DISTINCT e.season_number)                                  AS season_count,
        COUNT(CASE WHEN e.watched = 1 THEN 1 END)                       AS watched_episodes,
        COUNT(CASE WHEN e.status = 'downloaded' THEN 1 END)             AS downloaded_episodes,
        COUNT(CASE WHEN e.status = 'downloading' THEN 1 END)            AS downloading_episodes,
        COUNT(CASE
          WHEN e.season_number > 0
            AND e.monitored = 1
            AND (e.file_path IS NULL OR e.file_path = '')
            AND e.status != 'downloaded'
            AND e.air_date IS NOT NULL
            AND e.air_date <= ${getAiredCutoffSql()}
          THEN 1 END)                                                    AS missing_episodes,
        (SELECT COALESCE(e2.scene_name, e2.file_path)
           FROM episodes e2
          WHERE e2.show_id = e.show_id
            AND e2.status = 'downloaded'
            AND (e2.scene_name IS NOT NULL OR e2.file_path IS NOT NULL)
          LIMIT 1)                                                       AS sample_episode_path,
        (SELECT e2.resolution FROM episodes e2
          WHERE e2.show_id = e.show_id AND e2.status = 'downloaded' AND e2.resolution IS NOT NULL
          LIMIT 1)                                                       AS resolution,
        (SELECT e2.codec FROM episodes e2
          WHERE e2.show_id = e.show_id AND e2.status = 'downloaded' AND e2.codec IS NOT NULL
          LIMIT 1)                                                       AS codec,
        (SELECT e2.audio FROM episodes e2
          WHERE e2.show_id = e.show_id AND e2.status = 'downloaded' AND e2.audio IS NOT NULL
          LIMIT 1)                                                       AS audio
      FROM episodes e
      GROUP BY e.show_id
    )
    SELECT
      s.*,
      CASE
        WHEN s.status = 'downloading' OR COALESCE(es.downloading_episodes, 0) > 0 THEN 'downloading'
        WHEN COALESCE(es.downloaded_episodes, 0) > 0 THEN
          CASE WHEN s.monitored = 1 AND COALESCE(es.missing_episodes, 0) > 0 THEN 'monitored' ELSE 'downloaded' END
        WHEN s.monitored = 0 THEN 'unmonitored'
        WHEN COALESCE(es.missing_episodes, 0) > 0 THEN 'monitored'
        ELSE s.status
      END                                   AS status,
      qp.name                               AS quality_profile_name,
      COALESCE(es.episode_count, 0)         AS episode_count,
      COALESCE(es.watched_episodes, 0)      AS watched_episodes,
      COALESCE(es.downloaded_episodes, 0)   AS downloaded_episodes,
      COALESCE(es.downloading_episodes, 0)  AS downloading_episodes,
      COALESCE(es.missing_episodes, 0)      AS missing_episodes,
      COALESCE(es.season_count, 0)          AS season_count,
      es.sample_episode_path,
      es.resolution,
      es.codec,
      es.audio
    FROM shows s
    LEFT JOIN quality_profiles qp ON s.quality_profile_id = qp.id
    LEFT JOIN episode_stats   es  ON es.show_id = s.id
    ${whereClause}
    ORDER BY ${orderClause}
  `;

  const safeLimit = Math.max(0, parseInt(limit, 10) || 0);
  const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
  if (safeLimit > 0) {
    sql += ` LIMIT ? OFFSET ?`;
    params.push(safeLimit, safeOffset);
  }

  return db.prepare(sql).all(...params);
};

const getPaths = () => {
  return db.prepare('SELECT * FROM library_paths ORDER BY added_at ASC').all();
};

const addPath = (pathString, type = 'movies') => {
  try {
    const insert = db.prepare('INSERT INTO library_paths (path, type) VALUES (?, ?)');
    const result = insert.run(pathString, type);
    return { id: result.lastInsertRowid, path: pathString, type };
  } catch (e) {
    if (e.message.includes('UNIQUE constraint failed')) {
      const existing = db.prepare('SELECT id, path, type FROM library_paths WHERE path = ?').get(pathString);
      if (existing) return existing;
      throw new Error('Path already exists in library', { cause: e });
    }
    throw e;
  }
};

const removePath = (id) => {
  db.prepare('DELETE FROM library_paths WHERE id = ?').run(id);
};

module.exports = {
  addMovie,
  getMovies,
  addShow,
  getShows,
  getPaths,
  addPath,
  removePath
};
