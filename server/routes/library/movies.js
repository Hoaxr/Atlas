const express = require('express');
const router = express.Router();
const { safeLogValue } = require('../../utils/safeLog');
const fsp = require('fs/promises');
const path = require('path');
const axios = require('axios');
const db = require('../../config/database');
const libraryService = require('../../services/libraryService');
const cleanupWorker = require('../../services/cleanupWorker');
const indexerService = require('../../services/indexerService');
const downloadClientService = require('../../services/downloadClientService');
const eventBus = require('../../services/eventBus');
const tmdbService = require('../../services/tmdbService');
const subtitleService = require('../../services/subtitles');
const { decodeSubtitleBuffer } = require('../../services/subtitles/parser');
const { getMediaMetadata, parseAudioFromFileName } = require('../../utils/videoUtils');
const { parseResolution, isCutoffMet } = require('../../utils/mediaParsing');
const { extractLang, translateSrt, writeFileIfAbsent, LANG_CODE } = require('./helpers');
const { findLargestVideoFile, findMatchingMovieFolders, isRootLibraryPath, safelyDeleteMovieFiles } = require('../../utils/fileUtils');
const { scanSubtitleLangs } = require('../../services/scanner/fileScanner');
const requireAdmin = require('../../middleware/requireAdmin');
const imageService = require('../../services/imageService');
const { syncMovieSubtitles, invalidateStats } = require('../../services/subtitles/sync');
const simklService = require('../../services/simklService');

// In-memory cache for network mount directory scans — movies are on a CIFS/SMB
// mount with actimeo=1, so every fresh request hits the NAS. Cache avoids that.
const dirCache = new Map();
const DIR_CACHE_TTL = 60_000; // 60 seconds
const MAX_DIR_CACHE = 200; // LRU eviction limit

const clearDirCache = (dirPath) => {
  if (dirPath) {
    dirCache.delete(dirPath);
  } else {
    dirCache.clear();
  }
};
router.clearDirCache = clearDirCache;

const scanDirectory = async (dirPath) => {
  const cached = dirCache.get(dirPath);
  if (cached && Date.now() - cached.timestamp < DIR_CACHE_TTL) {
    // Move to end to record access (true LRU)
    dirCache.delete(dirPath);
    dirCache.set(dirPath, cached);
    return cached.data;
  }
  const items = await Promise.race([
    fsp.readdir(dirPath),
    new Promise((_, reject) => setTimeout(() => reject(new Error('readdir timeout')), 3000))
  ]);
  const result = [];
  for (const item of items) {
    const fullPath = path.join(dirPath, item);
    try {
      const stats = await Promise.race([
        fsp.stat(fullPath),
        new Promise((_, reject) => setTimeout(() => reject(new Error('stat timeout')), 2000))
      ]);
      if (stats.isFile()) result.push({ name: item, size: stats.size });
    } catch { /* skip unstatable files */ }
  }
  // LRU eviction — delete the least-recently-used (first in Map insertion order after access updates)
  if (dirCache.size >= MAX_DIR_CACHE) {
    const oldest = dirCache.keys().next().value;
    dirCache.delete(oldest);
  }
  dirCache.set(dirPath, { data: result, timestamp: Date.now() });
  return result;
};


router.get('/', async (req, res, next) => {
  try {
    const rawLimit = parseInt(req.query.limit, 10);
    const rawOffset = parseInt(req.query.offset, 10);
    const limit = (!isNaN(rawLimit) && rawLimit > 0) ? Math.min(rawLimit, 500) : 0;
    const offset = (!isNaN(rawOffset) && rawOffset > 0) ? rawOffset : 0;
    const sort = req.query.sort || 'added_desc';
    const filters = {};
    if (req.query.status) filters.status = req.query.status;
    if (req.query.qualityProfileId) filters.qualityProfileId = req.query.qualityProfileId;
    const movies = libraryService.getMovies(limit, offset, sort, filters);

    // Skip expensive subtitle scanning when paginating
    if (limit > 0) {
      return res.json({ status: 'success', data: movies });
    }

    // Skip expensive subtitle scanning when only badge data is needed
    if (req.query.badges === 'true') {
      return res.json({ status: 'success', data: movies });
    }

    res.json({ status: 'success', data: movies });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const paramId = req.params.id;
    // Try internal ID first, then tmdb_id as fallback
    let movie = db.prepare('SELECT m.*, qp.name as quality_profile_name FROM movies m LEFT JOIN quality_profiles qp ON m.quality_profile_id = qp.id WHERE m.id = ?').get(paramId);
    if (!movie) {
      movie = db.prepare('SELECT m.*, qp.name as quality_profile_name FROM movies m LEFT JOIN quality_profiles qp ON m.quality_profile_id = qp.id WHERE m.tmdb_id = ?').get(paramId);
    }
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });
    
    let subtitles = [];
    if (movie.file_path) {
      const dir = path.dirname(movie.file_path);
      
      // Single cached directory scan — avoids multiple network round-trips to NAS
      const [scanResult, statResult] = await Promise.allSettled([
        scanDirectory(dir),
        // File stat — skip if file_size is already known
        (async () => {
          if (movie.file_size) return null;
          const stats = await Promise.race([
            fsp.stat(movie.file_path),
            new Promise((_, reject) => setTimeout(() => reject(new Error('stat timeout')), 3000))
          ]);
          movie.size = stats.size;
          db.prepare('UPDATE movies SET file_size = ? WHERE id = ?').run(movie.size, movie.id);
          return null;
        })(),
      ]);
      
      if (scanResult.status === 'fulfilled') {
        const files = scanResult.value;
        subtitles = files
          .filter(f => ['.srt', '.sub', '.vtt', '.ass', '.ssa', '.smi', '.idx'].includes(path.extname(f.name).toLowerCase()))
          .map(f => ({ file: f.name, lang: extractLang(f.name, path) }));
        movie.files = files; // same data the /files endpoint returns
        // Persist subtitle languages for stats
        const subLangs = [...new Set(subtitles.map(s => s.lang).filter(Boolean))];
        db.prepare('UPDATE movies SET subtitles = ? WHERE id = ?').run(JSON.stringify(subLangs), movie.id);
        invalidateStats();
      }
      if (statResult.status === 'rejected' && statResult.reason?.code === 'ENOENT') {
        db.prepare("UPDATE movies SET file_path = NULL, file_size = NULL, status = 'monitored' WHERE id = ?").run(movie.id);
        movie.file_path = null;
        movie.status = 'monitored';
      }
    }
    movie.subtitles = subtitles;

    res.json({ status: 'success', data: movie });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/files', async (req, res, next) => {
  try {
    const movie = db.prepare('SELECT file_path FROM movies WHERE id = ?').get(req.params.id);
    const dir = movie?.file_path ? path.dirname(movie.file_path) : null;
    if (!dir) return res.json({ status: 'success', data: [] });

    try {
      const files = await scanDirectory(dir);
      res.json({ status: 'success', data: files });
    } catch {
      res.json({ status: 'success', data: [] });
    }
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/files/:filename', async (req, res, next) => {
  try {
    const movie = db.prepare('SELECT file_path, folder_path FROM movies WHERE id = ?').get(req.params.id);

    const dir = movie?.folder_path || (movie?.file_path ? path.dirname(movie.file_path) : null);
    if (!dir) return res.status(404).json({ status: 'error', message: 'Movie folder not found' });

    // Prevent path traversal
    const safeFilename = path.basename(req.params.filename);
    const targetPath = path.join(dir, safeFilename);
    dirCache.delete(dir);

    try {
      try {
        await fsp.unlink(targetPath);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      // Update database — clear the file reference only if the deleted file is the primary movie file
      if (movie.file_path && path.basename(movie.file_path) === safeFilename) {
        db.prepare("UPDATE movies SET file_path = NULL, file_size = 0, subtitles = '[]', status = 'monitored' WHERE id = ?").run(req.params.id);
        invalidateStats();
      } else if (movie.file_path) {
        try {
          const langs = await scanSubtitleLangs(movie.file_path);
          db.prepare('UPDATE movies SET subtitles = ? WHERE id = ?').run(JSON.stringify(langs), req.params.id);
        } catch (e) {
          console.warn('[MoviesRoute] Failed to rescan subtitles on file delete:', e.message);
        }
      }
      res.json({ status: 'success' });
    } catch (e) {
      next(e);
    }
  } catch (err) {
    next(err);
  }
});

const refreshMovieData = async (id) => {
  const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(id);
  if (!movie) return null;

  // Collect candidate directories to scan
  const scanPaths = new Set();
  if (movie.file_path) {
    try { scanPaths.add(path.dirname(movie.file_path)); } catch { /* ignore */ }
  } else if (movie.folder_path) {
    scanPaths.add(movie.folder_path);
  }

  let bestFile = null;
  const scannedPaths = new Set();
  const scanDir = async (dirPath) => {
    if (!dirPath || scannedPaths.has(dirPath)) return;
    scannedPaths.add(dirPath);
    dirCache.delete(dirPath);
    const result = await findLargestVideoFile(dirPath);
    if (result && (!bestFile || result.size > bestFile.size)) bestFile = result;
  };

  for (const dirPath of scanPaths) {
    await scanDir(dirPath);
  }

  // Fallback: when no video was found at the stored path (missing folder or
  // stale path from different naming), search all configured library paths for
  // a folder whose name contains the movie title (and year).
  if (!bestFile) {
    const libraryPaths = db.prepare('SELECT path FROM library_paths').all().map((p) => p.path);
    const matchingFolders = await findMatchingMovieFolders(libraryPaths, movie.title, movie.year);
    for (const folder of matchingFolders) {
      await scanDir(folder);
    }
  }

  if (bestFile) {
    // Preserve existing scene_name unless it's empty/missing/auto-generated
    let resName = movie.scene_name;
    
    // Always detect and update resolution
    let resolution = null;
    // First try to extract from filename
    const nameLower = bestFile.name.toLowerCase();
    if (nameLower.includes('2160p') || nameLower.includes('4k')) resolution = '2160p';
    else if (nameLower.includes('1080p')) resolution = '1080p';
    else if (nameLower.includes('720p')) resolution = '720p';
    else if (nameLower.includes('480p')) resolution = '480p';

    // Detect and update codec
    let codec = null;
    if (nameLower.includes('x265') || nameLower.includes('h265') || nameLower.includes('hevc')) codec = 'x265';
    else if (nameLower.includes('x264') || nameLower.includes('h264') || nameLower.includes('avc')) codec = 'x264';

    let audio = parseAudioFromFileName(bestFile.name);

    if (!resolution || !codec || !audio) {
      try {
        const meta = await getMediaMetadata(bestFile.path);
        if (!resolution) resolution = meta.resolution;
        if (!codec) codec = meta.codec;
        if (!audio) audio = meta.audio;
      } catch { /* ignore */ }
    }

    if (!resName || resName === '' || resName.startsWith('Unknown ')) {
      resName = bestFile.name;
      const t = resName.toLowerCase();
      const hasRes = t.includes('2160p') || t.includes('4k') || t.includes('1080p') || t.includes('720p') || t.includes('480p') || t.includes('sd');
      if (!hasRes) {
        if (resolution) resName = `Unknown ${resolution}`;
      }
    }

    const resolvedFolder = bestFile.dir || (bestFile.path ? path.dirname(bestFile.path) : null);
    const folderPath = resolvedFolder && !isRootLibraryPath(resolvedFolder) ? resolvedFolder : (movie.folder_path || null);
    db.prepare('UPDATE movies SET file_path = ?, folder_path = ?, file_size = ?, scene_name = ?, status = ?, resolution = ?, codec = ?, audio = ? WHERE id = ?')
      .run(bestFile.path, folderPath, bestFile.size, resName, 'downloaded', resolution, codec, audio, movie.id);
  } else if (scanPaths.size > 0) {
    // Paths were found but contained no video — genuinely missing
    db.prepare(`UPDATE movies SET status = CASE WHEN status = 'downloaded' THEN 'missing' ELSE status END, file_path = NULL, file_size = 0, scene_name = NULL WHERE id = ?`).run(movie.id);
  }

  try {
    const data = await tmdbService.getMovieById(movie.tmdb_id);
    if (data) {
      let releaseDate = await tmdbService.getMovieReleaseDates(movie.tmdb_id);
      if (!releaseDate && data.release_date) {
        const theatrical = new Date(data.release_date);
        theatrical.setDate(theatrical.getDate() + 90);
        releaseDate = theatrical.toISOString().split('T')[0];
      }
      if (!releaseDate) releaseDate = data.release_date || null;
      db.prepare('UPDATE movies SET title = COALESCE(?, title), rating = ?, poster_path = ?, overview = ?, release_date = ?, runtime = ? WHERE id = ?')
        .run(data.title || null, data.vote_average || 0, data.poster_path, data.overview, releaseDate, data.runtime || null, movie.id);
      if (data.poster_path) {
        imageService.ensurePoster('movies', movie.tmdb_id, data.poster_path).catch(() => {});
      }
      if (data.backdrop_path) {
        imageService.deleteBackdrop('movies', movie.tmdb_id);
        imageService.ensureBackdrop('movies', movie.tmdb_id, data.backdrop_path).catch(() => {});
      }
    }
  } catch (e) { console.error('TMDB refresh failed for movie:', e.message); }

  await syncMovieSubtitles(id);
  subtitleService.verifyAllSubtitlesForMedia('movie', id).catch(() => {});
  try {
    const freshMovie = db.prepare('SELECT * FROM movies WHERE id = ?').get(id);
    if (freshMovie) await simklService.syncMovieWatchedStatus(freshMovie);
  } catch (e) { console.error('Simkl refresh check failed for movie:', e.message); }
  invalidateStats();
  return db.prepare('SELECT * FROM movies WHERE id = ?').get(id);
};

router.post('/:id/refresh', async (req, res, next) => {
  try {
    const movie = await refreshMovieData(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });
    res.json({ status: 'success', message: 'Movie refreshed' });
  } catch (e) {
    next(e);
  }
});

router.get('/:id/search', async (req, res, next) => {
  try {
    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });

    const query = req.query.query || req.query.q || null;
    const results = await indexerService.searchMovie(movie.title, movie.year, null, null, true, movie.tmdb_id, query);
    res.json({ status: 'success', data: results });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reset', async (req, res, next) => {
  try {
    db.prepare("UPDATE movies SET status = 'monitored' WHERE id = ?").run(req.params.id);
    res.json({ status: 'success', message: 'Movie reset to monitored' });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/toggle-monitor', async (req, res, next) => {
  try {
    const movie = db.prepare('SELECT monitored, file_path, status FROM movies WHERE id = ?').get(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });
    
    const newMonitored = movie.monitored ? 0 : 1;
    db.prepare('UPDATE movies SET monitored = ? WHERE id = ?').run(newMonitored, req.params.id);
    
    if (newMonitored) {
      if (movie.file_path && movie.file_path !== '') {
        db.prepare("UPDATE movies SET status = 'downloaded' WHERE id = ?").run(req.params.id);
      } else if (movie.status === 'unmonitored') {
        db.prepare("UPDATE movies SET status = 'monitored' WHERE id = ?").run(req.params.id);
      }
    } else {
      if (!movie.file_path && (movie.status === 'monitored' || movie.status === 'missing')) {
        db.prepare("UPDATE movies SET status = 'unmonitored' WHERE id = ?").run(req.params.id);
      }
    }
    
    res.json({ status: 'success', data: { monitored: newMonitored }});
  } catch (err) {
    next(err);
  }
});

router.put('/:id/quality', (req, res, next) => {
  try {
    const { profileId } = req.body;
    // Validate profileId exists if provided
    if (profileId) {
      const profile = db.prepare('SELECT id FROM quality_profiles WHERE id = ?').get(profileId);
      if (!profile) return res.status(400).json({ status: 'error', message: 'Quality profile not found' });
    }
    db.prepare('UPDATE movies SET quality_profile_id = ? WHERE id = ?').run(profileId || null, req.params.id);
    res.json({ status: 'success', message: 'Quality profile updated' });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/download', async (req, res, next) => {
  try {
    const torrentUrl = req.body.link || req.body.torrentUrl;
    if (!torrentUrl || typeof torrentUrl !== 'string' || !/^(https?:\/\/|magnet:)/.test(torrentUrl)) {
      return res.status(400).json({ status: 'error', message: 'Valid torrent URL or magnet link is required' });
    }
    
    await downloadClientService.addTorrent(torrentUrl, 'movie');
    db.prepare("UPDATE movies SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE id = ?").run(req.body.title || null, req.params.id);
    
    res.json({ status: 'success', message: 'Sent to download client' });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/auto-search', async (req, res, next) => {
  try {
    // Before auto-searching, ensure we check the disk just in case the file is already there
    const movie = await refreshMovieData(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });

    const profile = movie.quality_profile_id
      ? db.prepare('SELECT * FROM quality_profiles WHERE id = ?').get(movie.quality_profile_id)
      : null;

    let searchCurrentQuality = null;

    if (movie.status === 'downloaded' && movie.file_path) {
      let currentQuality = movie.resolution;
      if (!currentQuality || currentQuality === 'Unknown') {
        currentQuality = parseResolution(movie.scene_name || '');
      }
      if (!currentQuality || currentQuality === 'Unknown') {
        currentQuality = parseResolution(movie.file_path || '');
      }

      let qualities = [];
      if (profile?.qualities) {
        try { qualities = JSON.parse(profile.qualities); } catch { qualities = []; }
      }

      const releaseProfiles = indexerService.getEnabledReleaseProfiles();
      const existingTitle = (movie.scene_name || path.basename(movie.file_path) || '').toLowerCase();
      const meetsReleaseProfiles = releaseProfiles.length === 0 || indexerService.matchesReleaseProfiles(existingTitle, null, 'movies', releaseProfiles);
      const meetsQualityProfile = !profile || !profile.upgrade_allowed || isCutoffMet(currentQuality, profile.cutoff, qualities);

      if (meetsQualityProfile && meetsReleaseProfiles) {
        return res.json({ status: 'success', message: 'Movie already meets profile requirements. No download needed.' });
      }

      // Only require a strictly higher resolution if the existing file already satisfies release profiles
      searchCurrentQuality = meetsReleaseProfiles ? currentQuality : null;
    }

    const results = await indexerService.searchMovie(movie.title, movie.year, profile, searchCurrentQuality, false, movie.tmdb_id);
    if (!results || results.length === 0) {
      const msg = movie.status === 'downloaded' && movie.file_path
        ? `No matching release found for "${movie.title}" meeting profile requirements. Keeping existing file.`
        : `No torrents found for "${movie.title}"`;
      eventBus.warn(msg, { title: movie.title, type: 'movie' });
      return res.json({ status: 'error', message: msg });
    }

    const bestResult = results[0];
    await downloadClientService.addTorrent(bestResult.link, 'movie');
    db.prepare("UPDATE movies SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE id = ?").run(bestResult.title, req.params.id);
    eventBus.info('Download started', { title: movie.title, type: 'movie', release: bestResult.title });
    
    res.json({ status: 'success', message: 'Best result sent to download client', data: bestResult });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { tmdbId, qualityProfileId, rootFolderPath, autoSearch = true } = req.body;
    if (!tmdbId) {
      return res.status(400).json({ status: 'error', message: 'tmdbId is required' });
    }
    const added = await libraryService.addMovie(tmdbId, rootFolderPath);
    if (qualityProfileId) {
      db.prepare('UPDATE movies SET quality_profile_id = ? WHERE id = ?').run(qualityProfileId, added.id);
    }
    const result = (await refreshMovieData(added.id)) || added;
    eventBus.emit('event', {
      type: 'MOVIE_ADDED',
      data: result,
      message: `Movie added: ${result.title}`
    });

    if (autoSearch && result && result.id && result.status !== 'downloaded') {
      // Dispatch immediate background search for the newly added movie
      setImmediate(async () => {
        try {
          const movie = db.prepare('SELECT m.*, qp.name as quality_profile_name FROM movies m LEFT JOIN quality_profiles qp ON m.quality_profile_id = qp.id WHERE m.id = ?').get(result.id);
          if (!movie || movie.status === 'downloaded') return;

          let profile = null;
          if (movie.quality_profile_id) {
            profile = db.prepare('SELECT * FROM quality_profiles WHERE id = ?').get(movie.quality_profile_id);
          }
          const results = await indexerService.searchMovie(movie.title, movie.year, profile, null, false, movie.tmdb_id);
          if (results && results.length > 0) {
            const bestRelease = results[0];
            await downloadClientService.addTorrent(bestRelease.link, 'movie');
            db.prepare("UPDATE movies SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name), search_state = 'COMPLETED', retry_count = 0, last_success_at = datetime('now'), next_search_at = NULL WHERE id = ?").run(bestRelease.title, movie.id);
            eventBus.info('Download started', { title: movie.title, type: 'movie', release: bestRelease.title });
          }
        } catch (searchErr) {
          console.warn(`[MoviesRoute] Auto-search on add failed for "${result.title}":`, searchErr.message);
        }
      });
    }

    res.json({ status: 'success', data: result });
  } catch (error) {
    if (error.message === 'Movie already in library') {
      return res.status(409).json({ status: 'error', message: error.message });
    }
    next(error);
  }
});

router.post('/:id/translate-subs', async (req, res, _next) => {
  try {
    const targetLangRow = db.prepare("SELECT value FROM settings WHERE key = 'targetLang'").get();
    const targetLang = req.body.targetLang || (targetLangRow && targetLangRow.value ? targetLangRow.value : 'Dutch');
    const langCode = LANG_CODE[targetLang] || (typeof targetLang === 'string' && targetLang.length === 2 ? targetLang.toLowerCase() : 'nl');

    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });
    if (!movie.file_path) return res.status(400).json({ status: 'error', message: 'Movie has no file path' });
    if (!await fsp.access(movie.file_path).then(() => true, () => false)) return res.status(400).json({ status: 'error', message: 'Movie file not found on disk' });

    const parsedPath = path.parse(movie.file_path);
    const cleanBaseName = parsedPath.name.replace(/\.+$/, '');
    const safeLangCode = (String(langCode).trim().toLowerCase().replace(/[^a-z0-9]/g, '')) || 'en';
    const enSubPath = path.join(parsedPath.dir, `${cleanBaseName}.en.srt`);
    const targetSubPath = path.join(parsedPath.dir, `${cleanBaseName}.${safeLangCode}.srt`);

    if (await fsp.access(targetSubPath).then(() => true, () => false)) {
      return res.status(400).json({ status: 'error', message: 'Translated subtitle already exists.' });
    }

    let enSrtContent;
    try {
      enSrtContent = await fsp.readFile(enSubPath, 'utf8');
    } catch (readErr) {
      if (readErr?.code === 'ENOENT') {
        return res.status(400).json({ status: 'error', message: 'No English subtitle found to translate. Download English subs first.' });
      }
      throw readErr;
    }
    console.log('%s', safeLogValue(`[translate-subs] Translating movie ${req.params.id} — ${enSrtContent.length} chars, ${enSrtContent.split(/\n\n/).length} blocks, lang=${targetLang}`).replace(/\n|\r/g, ''));
    const translatedText = await translateSrt(enSrtContent, targetLang);
    const syncCheck = await subtitleService.validateSubtitleSync({ videoPath: movie.file_path, content: translatedText, format: 'srt', langCode: safeLangCode, mediaType: 'movie', mediaId: movie.id });
    if (!syncCheck.ok) {
      return res.status(422).json({ status: 'error', message: `Translated subtitle is out of sync: ${syncCheck.reason}` });
    }
    if (!await writeFileIfAbsent(targetSubPath, syncCheck.content)) {
      return res.status(400).json({ status: 'error', message: 'Translated subtitle already exists.' });
    }
    clearDirCache(parsedPath.dir);
    await syncMovieSubtitles(movie.id, movie.file_path);

    eventBus.success(`Subtitle translated: ${movie.title} (${targetLang})`, { title: movie.title, type: 'movie', language: targetLang });

    res.json({ status: 'success', message: `Translated to ${targetLang}`, data: { file: `${parsedPath.name}.${langCode}.srt` } });
  } catch (err) {
    console.error('%s', safeLogValue(`[translate-subs] Movie ${req.params.id} failed: ${err?.message} ${err?.cause?.message || ''}`).replace(/\n|\r/g, ''));
    res.status(500).json({ status: 'error', message: err?.message || 'Translation failed' });
  }
});

router.post('/:id/download-subs', async (req, res, _next) => {
  try {
    const { langCode, url, fileId, subId, provider } = req.body;

    if (!langCode) return res.status(400).json({ status: 'error', message: 'langCode is required' });

    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });

    if (!movie.file_path || !await fsp.access(movie.file_path).then(() => true, () => false)) {
      return res.status(400).json({ status: 'error', message: 'Movie file not found on disk' });
    }

    const parsedPath = path.parse(movie.file_path);
    const cleanBaseName = parsedPath.name.replace(/\.+$/, '');
    const safeLangCode = (String(langCode).trim().toLowerCase().replace(/[^a-z0-9]/g, '')) || 'en';

    // If an OpenSubtitles fileId is provided, download by file ID
    if ((provider === 'OpenSubtitles' || !provider) && fileId) {
      const osApiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'osApiKey'").get();
      if (!osApiKeyRow?.value) {
        return res.status(400).json({ status: 'error', message: 'OpenSubtitles API key not set' });
      }
      try {
        const downloadRes = await axios.post('https://api.opensubtitles.com/api/v1/download',
          { file_id: fileId },
          { headers: { 'Api-Key': osApiKeyRow.value, 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': 'Atlas/1.0' }, timeout: 30000 }
        );
        if (!downloadRes.data?.link) {
          return res.status(422).json({ status: 'error', message: 'OpenSubtitles did not return a valid download link' });
        }
        const srtRes = await axios.get(downloadRes.data.link, { responseType: 'arraybuffer', headers: { 'User-Agent': 'Atlas/1.0' }, timeout: 30000 });
        const { validateSubtitleContent } = require('../../services/subtitles/parser');
        const cleanContent = decodeSubtitleBuffer(Buffer.from(srtRes.data));
        const validation = validateSubtitleContent(cleanContent);
        if (!validation.valid) {
          return res.status(422).json({ status: 'error', message: `Downloaded subtitle is invalid: ${validation.errors.join('; ')}` });
        }
        const syncCheck = await subtitleService.validateSubtitleSync({ videoPath: movie.file_path, content: cleanContent, format: validation.format, langCode: safeLangCode, mediaType: 'movie', mediaId: movie.id });
        if (!syncCheck.ok) {
          return res.status(422).json({ status: 'error', message: `Downloaded subtitle is out of sync: ${syncCheck.reason}` });
        }
        const finalPath = subtitleService.subFilePath(parsedPath.dir, cleanBaseName, safeLangCode, syncCheck.format || validation.format);
        subtitleService.writeFileAtomic(finalPath, syncCheck.content);
        subtitleService.recordSubtitleTrack({ mediaType: 'movie', mediaId: movie.id, filePath: finalPath, langCode: safeLangCode, format: syncCheck.format || validation.format, trackType: 'downloaded', provider: 'OpenSubtitles', content: syncCheck.content, cueCount: syncCheck.cueCount || validation.cueCount });
        clearDirCache(parsedPath.dir);
        await syncMovieSubtitles(movie.id, movie.file_path);
        subtitleService.verifyAllSubtitlesForMedia('movie', movie.id).catch(() => {});
        return res.json({ status: 'success', message: `Downloaded "${langCode}" subtitle via OpenSubtitles` });
      } catch (osErr) {
        const osMsg = osErr.response?.data?.message || osErr.message || 'OpenSubtitles download failed';
        const statusCode = osErr.response?.status === 406 || osErr.response?.status === 429 ? 429 : 400;
        return res.status(statusCode).json({ status: 'error', message: `OpenSubtitles: ${osMsg}` });
      }
    }

    // If a SubSource subId is provided, download from the SubSource API
    if (provider === 'SubSource' && subId) {
      const subsourceApiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'subsourceApiKey'").get();
      if (!subsourceApiKeyRow?.value) {
        return res.status(400).json({ status: 'error', message: 'SubSource API key not set' });
      }
      if (!/^\d+$/.test(String(subId))) {
        return res.status(400).json({ status: 'error', message: 'Invalid subtitle ID' });
      }
      const dlRes = await axios.get(`https://api.subsource.net/api/v1/subtitles/${encodeURIComponent(subId)}/download`,
        { params: { api_key: subsourceApiKeyRow.value }, responseType: 'arraybuffer', validateStatus: () => true, timeout: 30000 });
      if (dlRes.status !== 200) {
        return res.status(dlRes.status || 502).json({ status: 'error', message: `SubSource download failed (HTTP ${dlRes.status})` });
      }
      const { validateSubtitleContent } = require('../../services/subtitles/parser');
      const cleanContent = decodeSubtitleBuffer(Buffer.from(dlRes.data));
      const validation = validateSubtitleContent(cleanContent);
      if (!validation.valid) {
        return res.status(422).json({ status: 'error', message: `Downloaded subtitle is invalid: ${validation.errors.join('; ')}` });
      }
      const syncCheck = await subtitleService.validateSubtitleSync({ videoPath: movie.file_path, content: cleanContent, format: validation.format, langCode: safeLangCode, mediaType: 'movie', mediaId: movie.id });
      if (!syncCheck.ok) {
        return res.status(422).json({ status: 'error', message: `Downloaded subtitle is out of sync: ${syncCheck.reason}` });
      }
      const finalPath = subtitleService.subFilePath(parsedPath.dir, cleanBaseName, safeLangCode, syncCheck.format || validation.format);
      subtitleService.writeFileAtomic(finalPath, syncCheck.content);
      subtitleService.recordSubtitleTrack({ mediaType: 'movie', mediaId: movie.id, filePath: finalPath, langCode: safeLangCode, format: syncCheck.format || validation.format, trackType: 'downloaded', provider: 'SubSource', content: syncCheck.content, cueCount: syncCheck.cueCount || validation.cueCount });
      clearDirCache(parsedPath.dir);
      await syncMovieSubtitles(movie.id, movie.file_path);
      subtitleService.verifyAllSubtitlesForMedia('movie', movie.id).catch(() => {});
      return res.json({ status: 'success', message: `Downloaded "${langCode}" subtitle via SubSource` });
    }

    // If a direct URL is provided, download from there
    if (url) {
      const { getSafeExternalUrl } = require('../../services/imageService');
      const { validateSubtitleContent } = require('../../services/subtitles/parser');
      const srtRes = await getSafeExternalUrl(url, { responseType: 'arraybuffer', timeout: 30000 });
      const cleanContent = decodeSubtitleBuffer(Buffer.from(srtRes.data));
      const validation = validateSubtitleContent(cleanContent);
      if (!validation.valid) {
        return res.status(422).json({ status: 'error', message: `Downloaded subtitle is invalid: ${validation.errors.join('; ')}` });
      }
      const syncCheck = await subtitleService.validateSubtitleSync({ videoPath: movie.file_path, content: cleanContent, format: validation.format, langCode: safeLangCode, mediaType: 'movie', mediaId: movie.id });
      if (!syncCheck.ok) {
        return res.status(422).json({ status: 'error', message: `Downloaded subtitle is out of sync: ${syncCheck.reason}` });
      }
      const finalPath = subtitleService.subFilePath(parsedPath.dir, cleanBaseName, safeLangCode, syncCheck.format || validation.format);
      subtitleService.writeFileAtomic(finalPath, syncCheck.content);
      subtitleService.recordSubtitleTrack({ mediaType: 'movie', mediaId: movie.id, filePath: finalPath, langCode: safeLangCode, format: syncCheck.format || validation.format, trackType: 'downloaded', provider: provider || 'SubDL', content: syncCheck.content, cueCount: syncCheck.cueCount || validation.cueCount });
      clearDirCache(parsedPath.dir);
      await syncMovieSubtitles(movie.id, movie.file_path);
      subtitleService.verifyAllSubtitlesForMedia('movie', movie.id).catch(() => {});
      return res.json({ status: 'success', message: `Downloaded "${langCode}" subtitle from URL` });
    }

    try {
      const result = await subtitleService.downloadSubtitlesForMovie(movie, langCode);
      clearDirCache(parsedPath.dir);
      await syncMovieSubtitles(movie.id, movie.file_path);
      if (result.alreadyExists) {
        return res.json({ status: 'success', message: `Subtitle already exists for "${langCode}"` });
      }
      return res.json({ status: 'success', message: `Downloaded "${langCode}" subtitle` });
    } catch (subErr) {
      return res.status(404).json({ status: 'error', message: subErr.message || `No subtitle found for "${langCode}"` });
    }
  } catch (err) {
    console.error('%s', safeLogValue(`[download-subs] Movie ${req.params.id} error: ${err?.message}`).replace(/\n|\r/g, ''));
    res.status(500).json({ status: 'error', message: err?.message || 'Download failed' });
  }
});

router.post('/:id/watched', async (req, res, next) => {
  try {
    const { watched } = req.body;
    const isWatched = !!watched;
    const watchedAt = new Date().toISOString();
    let userId = req.user?.id || null;
    if (!userId) {
      try {
        const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
        userId = admin?.id || null;
      } catch { /* ignore */ }
    }
    if (isWatched) {
      db.prepare('UPDATE movies SET watched = 1, watched_at = ?, watch_progress = 0 WHERE id = ?').run(watchedAt, req.params.id);
    } else {
      db.prepare('UPDATE movies SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE id = ?').run(req.params.id);
    }
    const movie = db.prepare('SELECT tmdb_id, runtime FROM movies WHERE id = ?').get(req.params.id);
    
    if (movie?.tmdb_id) {
      if (isWatched) {
        const existing = db.prepare('SELECT id FROM watch_history WHERE tmdb_id = ? AND type = ?').get(movie.tmdb_id, 'movie');
        if (existing) {
          db.prepare('UPDATE watch_history SET watched_at = ?, runtime = ?, user_id = COALESCE(?, user_id) WHERE id = ?').run(watchedAt, movie.runtime || null, userId, existing.id);
        } else {
          db.prepare('INSERT INTO watch_history (tmdb_id, type, watched_at, runtime, user_id) VALUES (?, ?, ?, ?, ?)').run(movie.tmdb_id, 'movie', watchedAt, movie.runtime || null, userId);
        }
      } else {
        db.prepare('DELETE FROM watch_history WHERE tmdb_id = ? AND type = ?').run(movie.tmdb_id, 'movie');
      }
    }

    if (movie?.tmdb_id) {
      simklService.pushToSimklOnWatched(movie.tmdb_id, 'movie', isWatched).catch(e => console.error('[SimklSync] Direct push error:', e.message));
    }
    res.json({ status: 'success', message: isWatched ? 'Marked as watched' : 'Marked as unwatched' });
  } catch (err) {
    next(err);
  }
});

router.put('/:id/remap', async (req, res, next) => {
  try {
    const { tmdbId, title, year: movieYear, poster_path, overview, vote_average } = req.body;
    if (!tmdbId) return res.status(400).json({ status: 'error', message: 'tmdbId is required' });

    // Check if another movie already has this tmdb_id
    const existing = db.prepare('SELECT id FROM movies WHERE tmdb_id = ? AND id != ?').get(tmdbId, req.params.id);
    if (existing) return res.status(409).json({ status: 'error', message: 'Another movie in your library already has this TMDB ID' });

    // Use data passed from frontend (from TMDB search results) so we don't need a second API call
    const releaseYear = movieYear || null;

    db.prepare(`
      UPDATE movies SET tmdb_id = ?, title = ?, year = ?, poster_path = ?, overview = ?, rating = ? WHERE id = ?
    `).run(tmdbId, title, releaseYear, poster_path, overview, vote_average || 0, req.params.id);

    res.json({ status: 'success', message: 'Movie remapped successfully' });
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const deleteFiles = req.query.deleteFiles === 'true';
    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });

    if (deleteFiles) {
      try {
        await safelyDeleteMovieFiles(movie);
      } catch (e) {
        console.warn('[movies] Could not delete movie files:', e?.message);
      }
    }

    db.prepare('DELETE FROM movies WHERE id = ?').run(req.params.id);
    cleanupWorker.removeItem(movie.id);
    res.json({ status: 'success', message: 'Movie removed from library' });
  } catch (error) {
    next(error);
  }
});


router.get('/:id/search-subs', async (req, res, next) => {
  try {
    const { lang } = req.query;
    if (!lang) return res.status(400).json({ status: 'error', message: 'lang query param is required' });

    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });

    const results = await subtitleService.searchSubtitlesForMovie(movie, lang);
    res.json({ status: 'success', data: results });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/wanted', (req, res, next) => {
  try {
    const movie = db.prepare('SELECT id FROM movies WHERE id = ?').get(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });
    db.prepare("UPDATE movies SET status = 'wanted' WHERE id = ?").run(req.params.id);
    res.json({ status: 'success', message: 'Added to watchlist' });
  } catch (err) { next(err); }
});

router.post('/:id/grab', async (req, res, next) => {
  try {
    const { link, title } = req.body;
    if (!link) return res.status(400).json({ status: 'error', message: 'link is required' });
    await downloadClientService.addTorrent(link, 'movie');
    db.prepare("UPDATE movies SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE id = ?").run(title || null, req.params.id);
    eventBus.info('Manual grab started', { title: title || 'Unknown', type: 'movie' });
    res.json({ status: 'success', message: 'Download started' });
  } catch (err) { next(err); }
});

router.get('/:id/collections', (req, res, next) => {
  try {
    const rows = db.prepare(
      'SELECT c.* FROM collections c JOIN movie_collections mc ON c.id = mc.collection_id WHERE mc.movie_id = ?'
    ).all(req.params.id);
    res.json({ status: 'success', data: rows });
  } catch (err) { next(err); }
});

router.post('/:id/collections', (req, res, next) => {
  try {
    const { collectionIds } = req.body; // array of collection ids
    if (!Array.isArray(collectionIds)) {
      return res.status(400).json({ status: 'error', message: 'collectionIds must be an array' });
    }
    // Replace all assignments within a transaction
    const updateCollections = db.transaction((movieId, cIds) => {
      db.prepare('DELETE FROM movie_collections WHERE movie_id = ?').run(movieId);
      const stmt = db.prepare('INSERT OR IGNORE INTO movie_collections (movie_id, collection_id) VALUES (?, ?)');
      for (const cid of cIds) stmt.run(movieId, cid);
    });
    updateCollections(req.params.id, collectionIds);
    res.json({ status: 'success', message: 'Collections updated' });
  } catch (err) { next(err); }
});

// Browse directories for manual folder import
router.get('/:id/browse', requireAdmin, async (req, res, next) => {
  try {
    const dirPath = req.query.path || null;

    if (!dirPath) {
      // Return library root paths as starting points
      const paths = db.prepare('SELECT path FROM library_paths').all();
      const roots = [];
      for (const p of paths) {
        try {
          const stat = await fsp.stat(p.path);
          if (stat.isDirectory()) roots.push({ path: p.path, name: path.basename(p.path) || p.path });
        } catch {
          console.warn('[movies] Could not stat library path:', p.path);
        }
      }
      return res.json({ status: 'success', data: roots, parent: null });
    }

    // Security: resolve and verify the path is within allowed locations
    const resolved = path.resolve(dirPath);
    // Prevent traversal outside library paths
    const libraryPaths = db.prepare('SELECT path FROM library_paths').all().map(p => path.resolve(p.path));
    const isAllowed = libraryPaths.some(lp => resolved === lp || resolved.startsWith(lp + path.sep));
    if (!isAllowed) {
      return res.status(403).json({ status: 'error', message: 'Access denied' });
    }
    try {
      await fsp.access(resolved);
    } catch {
      return res.status(404).json({ status: 'error', message: 'Directory not found' });
    }

    const entries = await fsp.readdir(resolved, { withFileTypes: true });
    const dirs = entries
      .filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .map(e => ({ path: path.join(resolved, e.name), name: e.name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const parentPath = path.dirname(resolved);
    res.json({
      status: 'success',
      data: dirs,
      parent: parentPath !== resolved ? parentPath : null,
    });
  } catch (err) {
    next(err);
  }
});

// Set folder path for a movie and trigger re-scan
router.post('/:id/set-path', requireAdmin, async (req, res, next) => {
  try {
    const { folderPath } = req.body;
    if (!folderPath) return res.status(400).json({ status: 'error', message: 'folderPath is required' });

    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
    if (!movie) return res.status(404).json({ status: 'error', message: 'Movie not found' });

    // Verify the folder exists and is within configured library paths
    const resolvedFolder = path.resolve(folderPath);
    const libraryPaths = db.prepare('SELECT path FROM library_paths').all().map(p => path.resolve(p.path));
    const isAllowed = libraryPaths.some(lp => resolvedFolder === lp || resolvedFolder.startsWith(lp + path.sep));
    if (!isAllowed) {
      return res.status(403).json({ status: 'error', message: 'Folder path must be inside a configured library path' });
    }

    try {
      await fsp.access(resolvedFolder);
    } catch {
      return res.status(400).json({ status: 'error', message: 'Folder does not exist' });
    }

    // Update folder_path
    db.prepare('UPDATE movies SET folder_path = ? WHERE id = ?').run(resolvedFolder, req.params.id);

    // Scan the folder for the largest video file
    const best = await findLargestVideoFile(resolvedFolder);
    if (best) {
      db.prepare("UPDATE movies SET file_path = ?, file_size = ?, status = 'downloaded' WHERE id = ?")
        .run(best.path, best.size, req.params.id);
      res.json({
        status: 'success',
        message: `Found "${best.name}" (${(best.size / 1e6).toFixed(1)} MB). Folder imported.`,
        data: { file_path: best.path, file_name: best.name, file_size: best.size },
      });
    } else {
      // Folder set but no video found
      db.prepare("UPDATE movies SET file_path = NULL, file_size = NULL, status = 'monitored' WHERE id = ?")
        .run(req.params.id);
      res.json({
        status: 'success',
        message: 'Folder set but no video file found inside. It will be monitored.',
      });
    }
  } catch (err) {
    next(err);
  }
});

// Lightweight sibling navigation using LAG/LEAD window functions
// (SQLite 3.25+) — avoids loading all movie IDs into JS.
router.get('/:id/siblings', (req, res, next) => {
  try {
    const row = db.prepare(`
      SELECT prevId, nextId FROM (
        SELECT
          id,
          LAG(id)  OVER (ORDER BY title ASC) AS prevId,
          LEAD(id) OVER (ORDER BY title ASC) AS nextId
        FROM movies
      ) WHERE id = ?
    `).get(Number(req.params.id));
    res.json({
      status: 'success',
      data: { prevId: row?.prevId ?? null, nextId: row?.nextId ?? null }
    });
  } catch (err) {
    next(err);
  }
});


module.exports = router;
