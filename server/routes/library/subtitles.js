/**
 * Subtitles REST API Routes
 * 
 * Endpoints for:
 * - Multi-language background translation
 * - Translation jobs management (progress, cancel, retry)
 * - Subtitle tracks inspection and metadata
 * - Live cue preview and subtitle editing
 * - Subtitle file download and safe deletion
 */

const express = require('express');
const router = express.Router();
const fs = require('fs');
const { safeLogValue } = require('../../utils/safeLog');
const fsp = require('fs').promises;
const path = require('path');
const db = require('../../config/database');
const { parseSubtitles, serializeSubtitles, readSubtitleFile, isBitmapSubtitleBuffer } = require('../../services/subtitles/parser');
const translationQueue = require('../../services/subtitles/translationQueue');
const subtitleSyncService = require('../../services/subtitles/subtitleSyncService');
const { syncMovieSubtitles, syncEpisodeSubtitles } = require('../../services/subtitles/sync');
const { CODE_TO_LANG } = require('../../utils/constants');
const { extractLang, getSubtitlesInDir } = require('./helpers');
const { parseSubtitleMetadata } = require('../../utils/languages');
const { SUBTITLE_EXTENSIONS, isBitmapSubtitleExt } = require('../../utils/fileUtils');

/**
 * Helper to resolve media file path and directory securely
 */
const resolveMedia = (mediaType, mediaId) => {
  if (mediaType === 'movie') {
    const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(mediaId);
    if (!movie) return null;
    const dir = movie.folder_path || (movie.file_path ? path.dirname(movie.file_path) : null);
    return { media: movie, dir, title: movie.title, filePath: movie.file_path };
  } else if (mediaType === 'episode') {
    const episode = db.prepare(`
      SELECT e.*, s.title as show_title, s.folder_path as show_folder_path
      FROM episodes e
      LEFT JOIN shows s ON e.show_id = s.id
      WHERE e.id = ?
    `).get(mediaId);
    if (!episode) return null;
    const dir = episode.file_path ? path.dirname(episode.file_path) : episode.show_folder_path;
    const title = `${episode.show_title || 'Show'} S${String(episode.season_number).padStart(2, '0')}E${String(episode.episode_number).padStart(2, '0')}`;
    return {
      media: episode,
      dir,
      title,
      filePath: episode.file_path,
      seasonNumber: episode.season_number,
      episodeNumber: episode.episode_number
    };
  }
  return null;
};

const listSourceSubtitleFiles = async (directory) => {
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => (
      entry.isFile() &&
      SUBTITLE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) &&
      !isBitmapSubtitleExt(entry.name)
    ))
    .map((entry) => ({
      name: entry.name,
      filePath: path.resolve(directory, entry.name),
    }));
};

/**
 * Finds the correct English source subtitle for a specific movie or episode.
 */
const findSourceSubtitle = (resolved, sourceFiles, preferredSourceFile) => {
  if (preferredSourceFile) return preferredSourceFile.filePath;

  const findByPath = (filePath) => {
    const resolvedPath = path.resolve(filePath);
    return sourceFiles.find((file) => file.filePath === resolvedPath)?.filePath || null;
  };

  if (resolved.filePath) {
    const parsed = path.parse(resolved.filePath);
    const exactEn = findByPath(path.join(parsed.dir, `${parsed.name}.en.srt`));
    if (exactEn) return exactEn;
    const exactEng = findByPath(path.join(parsed.dir, `${parsed.name}.eng.srt`));
    if (exactEng) return exactEng;
    const exactSrt = findByPath(path.join(parsed.dir, `${parsed.name}.srt`));
    if (exactSrt) return exactSrt;
  }

  if (resolved.seasonNumber !== undefined && resolved.episodeNumber !== undefined) {
    const sPad = String(resolved.seasonNumber).padStart(2, '0');
    const ePad = String(resolved.episodeNumber).padStart(2, '0');
    const pattern1 = `s${sPad}e${ePad}`.toLowerCase();
    const pattern2 = `${resolved.seasonNumber}x${ePad}`.toLowerCase();
    const matchingSrtFiles = sourceFiles.filter((file) => {
      const lower = file.name.toLowerCase();
      return (
        (lower.includes(pattern1) || lower.includes(pattern2)) &&
        lower.endsWith('.srt')
      );
    });
    const englishFile = matchingSrtFiles.find((file) => (
      file.name.toLowerCase().endsWith('.en.srt') ||
      file.name.toLowerCase().endsWith('.eng.srt')
    ));
    return englishFile?.filePath || matchingSrtFiles[0]?.filePath || null;
  }

  const englishFile = sourceFiles.find((file) => (
    file.name.toLowerCase().endsWith('.en.srt') ||
    file.name.toLowerCase().endsWith('.eng.srt')
  ));
  const anySrtFile = sourceFiles.find((file) => file.name.toLowerCase().endsWith('.srt'));
  return englishFile?.filePath || anySrtFile?.filePath || null;
};

/**
 * Helper to validate safe file path inside media directory (prevent traversal)
 */
const getSafeFilePath = (dir, filename) => {
  if (!dir || !filename) return null;
  const safeName = path.basename(filename);
  const resolvedDir = path.resolve(dir);
  const resolved = path.resolve(resolvedDir, safeName);
  // Ensure path is directly within dir and not traversing out
  if (!resolved.startsWith(resolvedDir + path.sep)) return null;
  return resolved;
};

// ==========================================
// TRANSLATION ENDPOINTS
// ==========================================

/**
 * POST /api/library/subtitles/translate
 * Start translation jobs for 1 or more target languages
 */
router.post('/translate', async (req, res, _next) => {
  try {
    const { mediaType, mediaId, targetLangs, sourceLang, sourceFile, provider, retranslate, overrides } = req.body;

    if (!mediaType || !mediaId || !targetLangs) {
      return res.status(400).json({ status: 'error', message: 'Missing mediaType, mediaId, or targetLangs' });
    }

    const resolved = resolveMedia(mediaType, mediaId);
    if (!resolved) {
      return res.status(404).json({ status: 'error', message: `${mediaType} not found` });
    }
    if (!resolved.dir || !fs.existsSync(resolved.dir)) {
      return res.status(400).json({ status: 'error', message: 'Media folder does not exist on disk' });
    }

    // Determine source subtitle file
    const sourceFiles = await listSourceSubtitleFiles(resolved.dir);
    let preferredSourceFile = null;
    if (sourceFile !== undefined && sourceFile !== null && sourceFile !== '') {
      if (typeof sourceFile !== 'string' || sourceFile.includes('\0')) {
        return res.status(400).json({
          status: 'error',
          message: 'Source subtitle must be a supported subtitle file inside the media directory',
        });
      }

      const requestedPath = path.resolve(
        path.isAbsolute(sourceFile) ? sourceFile : path.join(resolved.dir, sourceFile)
      );
      preferredSourceFile = sourceFiles.find((file) => file.filePath === requestedPath);
      if (!preferredSourceFile) {
        return res.status(400).json({
          status: 'error',
          message: 'Source subtitle must be a supported subtitle file inside the media directory',
        });
      }
    }
    const chosenSourceFile = findSourceSubtitle(resolved, sourceFiles, preferredSourceFile);

    if (!chosenSourceFile || !fs.existsSync(chosenSourceFile)) {
      return res.status(400).json({
        status: 'error',
        message: `No English subtitle found for ${resolved.title}. Please download English subtitles first.`
      });
    }

    const jobs = translationQueue.createTranslationJobs({
      mediaType,
      mediaId,
      title: resolved.title,
      sourceFile: chosenSourceFile,
      sourceLang: sourceLang || 'English',
      targetLangs,
      provider,
      retranslate: Boolean(retranslate),
      overrides: overrides || {}
    });

    res.json({
      status: 'success',
      message: `Started ${jobs.length} translation job(s) in background`,
      jobs
    });
  } catch (err) {
    console.error('%s', safeLogValue(`[SubtitlesAPI] /translate error: ${err.message}`).replace(/\n|\r/g, ''));
    res.status(400).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/library/subtitles/jobs
 * Get translation jobs (optional filter by mediaType and mediaId)
 */
router.get('/jobs', (req, res) => {
  try {
    const { mediaType, mediaId, limit } = req.query;
    if (mediaType && mediaId) {
      const jobs = translationQueue.getJobsForMedia(mediaType, parseInt(mediaId, 10));
      return res.json({ status: 'success', data: jobs });
    }
    const jobs = translationQueue.getJobs(limit ? parseInt(limit, 10) : 30);
    res.json({ status: 'success', data: jobs });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * POST /api/library/subtitles/jobs/cancel
 */
router.post('/jobs/cancel', (req, res) => {
  const { jobId } = req.body || {};
  if (typeof jobId !== 'string' || !jobId || jobId.length > 128) {
    return res.status(400).json({ status: 'error', message: 'A valid jobId is required' });
  }

  try {
    const success = translationQueue.cancelJob(jobId);
    res.json({ status: 'success', cancelled: success });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * POST /api/library/subtitles/jobs/:id/cancel
 */
router.post('/jobs/:id/cancel', (req, res) => {
  try {
    const success = translationQueue.cancelJob(req.params.id);
    res.json({ status: 'success', cancelled: success });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * POST /api/library/subtitles/jobs/:id/retry
 */
router.post('/jobs/:id/retry', (req, res) => {
  try {
    const job = translationQueue.retryJob(req.params.id);
    res.json({ status: 'success', job });
  } catch (err) {
    res.status(400).json({ status: 'error', message: err.message });
  }
});

// ==========================================
// SUBTITLE TRACKS & MANAGEMENT
// ==========================================

/**
 * GET /api/library/subtitles/tracks/:mediaType/:mediaId
 * List all subtitle files on disk with rich metadata
 */
router.get('/tracks/:mediaType/:mediaId', async (req, res, next) => {
  try {
    const { mediaType, mediaId } = req.params;
    const resolved = resolveMedia(mediaType, mediaId);
    if (!resolved || !resolved.dir || !fs.existsSync(resolved.dir)) {
      return res.json({ status: 'success', data: [] });
    }

    let subFiles = await getSubtitlesInDir(resolved.dir, fsp, path);

    // Filter TV episodes to only return subtitles matching this episode
    if (mediaType === 'episode' && resolved.seasonNumber !== undefined && resolved.episodeNumber !== undefined) {
      const sPad = String(resolved.seasonNumber).padStart(2, '0');
      const ePad = String(resolved.episodeNumber).padStart(2, '0');
      const p1 = `s${sPad}e${ePad}`.toLowerCase();
      const p2 = `${resolved.seasonNumber}x${ePad}`.toLowerCase();
      subFiles = subFiles.filter(f => {
        const lower = f.toLowerCase();
        return lower.includes(p1) || lower.includes(p2);
      });
    }

    const dbTracks = db.prepare('SELECT * FROM subtitle_tracks WHERE media_type = ? AND media_id = ?').all(mediaType, mediaId);
    const dbTrackMap = new Map(dbTracks.map(t => [t.filename, t]));

    const tracks = [];

    for (const file of subFiles) {
      const filePath = path.join(resolved.dir, file);
      const ext = path.extname(file).replace('.', '').toLowerCase();
      const meta = parseSubtitleMetadata(file);
      const langCode = meta.langCode !== 'und' ? meta.langCode : extractLang(file, path);
      const langName = meta.langName || CODE_TO_LANG[langCode] || langCode;

      let stat = null;
      try { stat = await fsp.stat(filePath); } catch { /* ignore */ }

      const dbTrack = dbTrackMap.get(file);
      const bakExists = fs.existsSync(`${filePath}.bak`);

      tracks.push({
        filename: file,
        filePath,
        langCode,
        langName: dbTrack?.lang_name || langName,
        format: ext,
        isBitmap: isBitmapSubtitleExt(file),
        trackType: dbTrack?.track_type || (file.includes('.ai.') || file.includes('.trans.') ? 'translated' : 'downloaded'),
        sourceLang: dbTrack?.source_lang || null,
        provider: dbTrack?.provider || null,
        manuallyEdited: Boolean(dbTrack?.manually_edited),
        isForced: Boolean(dbTrack?.is_forced ?? meta.isForced),
        isSdh: Boolean(dbTrack?.is_sdh ?? meta.isSdh),
        isHearingImpaired: Boolean(dbTrack?.is_hearing_impaired ?? meta.isHearingImpaired),
        qualityScore: dbTrack?.quality_score ?? null,
        syncStatus: dbTrack?.sync_status || 'unknown',
        syncOffset: dbTrack?.sync_offset || 0,
        syncDrift: dbTrack?.sync_drift || 0,
        syncConfidence: dbTrack?.sync_confidence ?? 0,
        syncMethod: dbTrack?.sync_method || null,
        hasBackup: bakExists,
        syncDetails: (() => {
          try {
            return dbTrack?.sync_details ? (typeof dbTrack.sync_details === 'string' && (dbTrack.sync_details.startsWith('{') || dbTrack.sync_details.startsWith('[')) ? JSON.parse(dbTrack.sync_details) : dbTrack.sync_details) : null;
          } catch {
            return dbTrack?.sync_details || null;
          }
        })(),
        fileSize: stat?.size || dbTrack?.file_size || 0,
        cueCount: dbTrack?.cue_count || 0,
        modifiedAt: stat?.mtime || dbTrack?.updated_at || null
      });
    }

    res.json({ status: 'success', data: tracks });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/subtitles/rescan/:mediaType/:mediaId
 * Rescan disk for subtitle files and sync DB without a full library scan
 */
router.post('/rescan/:mediaType/:mediaId', async (req, res, next) => {
  try {
    const { mediaType, mediaId } = req.params;
    const id = parseInt(mediaId, 10);
    const resolved = resolveMedia(mediaType, id);
    if (!resolved) {
      return res.status(404).json({ status: 'error', message: `${mediaType} not found` });
    }
    const langs = mediaType === 'movie'
      ? await syncMovieSubtitles(id, resolved.filePath)
      : await syncEpisodeSubtitles(id, resolved.filePath);

    res.json({
      status: 'success',
      message: `Subtitle scan complete (${langs.length} language(s) found)`,
      data: { langs }
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/subtitles/verify-sync/:mediaType/:mediaId
 * Trigger on-demand subtitle synchronization check for a movie or episode
 */
router.post('/verify-sync/:mediaType/:mediaId', async (req, res, next) => {
  try {
    const { mediaType, mediaId } = req.params;
    const force = req.query.force !== 'false';
    const results = await subtitleSyncService.verifyAllSubtitlesForMedia(mediaType, parseInt(mediaId, 10), { force });
    res.json({ status: 'success', data: { results } });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/subtitles/repair/offset
 * Safely applies an offset repair with backup and immediate re-verification
 */
router.post('/repair/offset', async (req, res, next) => {
  try {
    const { mediaType, mediaId, filename, offsetSeconds } = req.body;
    if (!mediaType || !mediaId || !filename || offsetSeconds === undefined) {
      return res.status(400).json({ status: 'error', message: 'Missing required parameters' });
    }
    const result = await subtitleSyncService.applyOffsetRepair({
      mediaType,
      mediaId: parseInt(mediaId, 10),
      filename,
      offsetSeconds
    });
    res.json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/subtitles/repair/drift
 * Safely applies a framerate drift scale repair with backup and immediate re-verification
 */
router.post('/repair/drift', async (req, res, next) => {
  try {
    const { mediaType, mediaId, filename, slope, anchorMs, offsetSeconds } = req.body;
    if (!mediaType || !mediaId || !filename || slope === undefined) {
      return res.status(400).json({ status: 'error', message: 'Missing required parameters' });
    }
    const result = await subtitleSyncService.applyDriftRepair({
      mediaType,
      mediaId: parseInt(mediaId, 10),
      filename,
      slope,
      anchorMs: anchorMs || 0,
      offsetSeconds: offsetSeconds || 0
    });
    res.json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/subtitles/repair/restore
 * Restores original subtitle from .bak backup and re-verifies
 */
router.post('/repair/restore', async (req, res, next) => {
  try {
    const { mediaType, mediaId, filename } = req.body;
    if (!mediaType || !mediaId || !filename) {
      return res.status(400).json({ status: 'error', message: 'Missing required parameters' });
    }
    const result = await subtitleSyncService.restoreBackup({
      mediaType,
      mediaId: parseInt(mediaId, 10),
      filename
    });
    res.json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/library/subtitles/sync-issues
 * List all detected subtitle sync anomalies across the library
 */
router.get('/sync-issues', (req, res, next) => {
  try {
    // Automatically reclassify pending low-cue forced tracks in the background
    subtitleSyncService.reclassifyForcedSubtitles().catch(() => {});

    const statusFilter = String(req.query.status || 'all').trim();
    const searchQuery = String(req.query.q || '').trim().toLowerCase();

    const baseWhere = `
      st.sync_status IN ('duration_mismatch', 'drift_detected', 'offset_detected', 'desynced', 'invalid_timing')
      AND (st.is_forced IS NULL OR st.is_forced = 0)
      AND (st.sync_status != 'duration_mismatch' OR st.cue_count IS NULL OR st.cue_count >= 65 OR st.cue_count = 0)
    `;

    const groupedRows = db.prepare(`
      SELECT st.sync_status, COUNT(*) as count
      FROM subtitle_tracks st
      WHERE ${baseWhere}
      GROUP BY st.sync_status
    `).all();

    const countsByStatus = {
      offset_detected: 0,
      drift_detected: 0,
      duration_mismatch: 0,
      desynced: 0,
      invalid_timing: 0,
    };
    let totalCount = 0;
    for (const row of groupedRows) {
      if (row.sync_status in countsByStatus) {
        countsByStatus[row.sync_status] = row.count;
      }
      totalCount += row.count;
    }

    const extraClauses = [];
    const params = [];
    if (statusFilter === 'fixable') {
      extraClauses.push(`st.sync_status IN ('offset_detected', 'drift_detected')`);
    } else if (statusFilter === 'desynced_or_invalid') {
      extraClauses.push(`st.sync_status IN ('desynced', 'invalid_timing')`);
    } else if (statusFilter !== 'all' && statusFilter in countsByStatus) {
      extraClauses.push(`st.sync_status = ?`);
      params.push(statusFilter);
    }

    if (searchQuery) {
      extraClauses.push(`(LOWER(COALESCE(m.title, s.title, '')) LIKE ? OR LOWER(st.filename) LIKE ?)`);
      const like = `%${searchQuery}%`;
      params.push(like, like);
    }

    const whereSql = extraClauses.length > 0
      ? `${baseWhere} AND ${extraClauses.join(' AND ')}`
      : baseWhere;

    const filteredTotal = db.prepare(`
      SELECT COUNT(*) as count
      FROM subtitle_tracks st
      LEFT JOIN movies m ON st.media_type = 'movie' AND st.media_id = m.id
      LEFT JOIN episodes e ON st.media_type = 'episode' AND st.media_id = e.id
      LEFT JOIN shows s ON e.show_id = s.id
      WHERE ${whereSql}
    `).get(...params)?.count || 0;

    const issues = db.prepare(`
      SELECT st.*, 
        CASE 
          WHEN st.media_type = 'movie' THEN m.title 
          WHEN st.media_type = 'episode' THEN s.title || ' - S' || printf('%02d', e.season_number) || 'E' || printf('%02d', e.episode_number)
        END as media_title,
        CASE
          WHEN st.media_type = 'movie' THEN m.id
          WHEN st.media_type = 'episode' THEN s.id
        END as show_or_movie_id
      FROM subtitle_tracks st
      LEFT JOIN movies m ON st.media_type = 'movie' AND st.media_id = m.id
      LEFT JOIN episodes e ON st.media_type = 'episode' AND st.media_id = e.id
      LEFT JOIN shows s ON e.show_id = s.id
      WHERE ${whereSql}
      ORDER BY
        CASE st.sync_status
          WHEN 'offset_detected' THEN 0
          WHEN 'drift_detected' THEN 1
          WHEN 'desynced' THEN 2
          WHEN 'invalid_timing' THEN 3
          ELSE 4
        END,
        st.updated_at DESC
      LIMIT 100
    `).all(...params);
    res.json({ status: 'success', data: issues, totalCount, filteredTotal, countsByStatus });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/subtitles/auto-repair
 * Automatically repairs high-confidence subtitle timing offsets and framerate drifts
 */
router.post('/auto-repair', async (req, res, next) => {
  try {
    const minConfidence = req.body?.minConfidence !== undefined ? parseFloat(req.body.minConfidence) : 0.70;
    const maxRedownloads = req.body?.includeRedownloads ? 50 : 0;
    const result = await subtitleSyncService.autoRepairSubtitles({ minConfidence, maxRedownloads });
    res.json({
      status: 'success',
      data: result,
      message: `Auto-repaired ${result.totalRepaired} subtitle track(s) (${result.offsetRepaired} offsets, ${result.driftRepaired} drifts, ${result.reclassified} forced).`
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/subtitles/reclassify-forced
 * Retroactively scans duration_mismatch tracks and reclassifies low cue count tracks as forced
 */
router.post('/reclassify-forced', async (req, res, next) => {
  try {
    const result = await subtitleSyncService.reclassifyForcedSubtitles();
    res.json({
      status: 'success',
      message: `Reclassified ${result.reclassified} of ${result.totalCandidates} track(s) as forced / in sync`,
      ...result
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/library/subtitles/mark-forced/:mediaType/:mediaId/:filename
 * Manually marks a subtitle as forced / foreign-only
 */
router.post('/mark-forced/:mediaType/:mediaId/:filename', (req, res, next) => {
  try {
    const { mediaType, mediaId, filename } = req.params;
    db.prepare(`
      UPDATE subtitle_tracks
      SET is_forced = 1,
          sync_status = 'in_sync',
          sync_confidence = 0.95,
          quality_score = 90,
          sync_method = 'manual',
          sync_details = 'Manually classified as forced / partial subtitle',
          updated_at = CURRENT_TIMESTAMP
      WHERE media_type = ? AND media_id = ? AND filename = ?
    `).run(mediaType, mediaId, filename);

    res.json({ status: 'success', message: 'Subtitle marked as forced' });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/library/subtitles/content/:mediaType/:mediaId/:filename
 * Read raw subtitle content and parsed cues for editing/preview
 */
router.get('/content/:mediaType/:mediaId/:filename', async (req, res, next) => {
  try {
    const { mediaType, mediaId, filename } = req.params;
    const ext = path.extname(filename).toLowerCase();
    if (!SUBTITLE_EXTENSIONS.has(ext)) {
      return res.status(400).json({ status: 'error', message: 'Invalid subtitle file extension' });
    }
    if (isBitmapSubtitleExt(filename)) {
      return res.status(400).json({ status: 'error', message: 'Bitmap subtitle formats (.sup, .idx) cannot be edited as text.' });
    }

    const resolved = resolveMedia(mediaType, mediaId);
    if (!resolved || !resolved.dir) {
      return res.status(404).json({ status: 'error', message: `${mediaType} not found` });
    }

    const safePath = getSafeFilePath(resolved.dir, filename);
    if (!safePath || !fs.existsSync(safePath)) {
      return res.status(404).json({ status: 'error', message: 'Subtitle file not found' });
    }

    // Check buffer for binary/bitmap VobSub .sub before attempting text parse
    const headBuf = await fsp.readFile(safePath);
    if (isBitmapSubtitleBuffer(headBuf, filename)) {
      return res.status(400).json({ status: 'error', message: 'Binary VobSub/PGS subtitle files cannot be edited as text.' });
    }

    const rawContent = await readSubtitleFile(safePath);
    const { cues, format, header } = parseSubtitles(rawContent);

    res.json({
      status: 'success',
      data: {
        filename,
        format,
        header,
        cueCount: cues.length,
        cues,
        rawContent
      }
    });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/library/subtitles/content/:mediaType/:mediaId/:filename
 * Save edited subtitle cues/content to disk and mark as manually edited
 */
router.put('/content/:mediaType/:mediaId/:filename', async (req, res, next) => {
  try {
    const { mediaType, mediaId, filename } = req.params;
    const { cues, rawContent, format } = req.body;

    const resolved = resolveMedia(mediaType, mediaId);
    if (!resolved || !resolved.dir) {
      return res.status(404).json({ status: 'error', message: `${mediaType} not found` });
    }

    const ext = path.extname(filename || '').toLowerCase();
    if (!SUBTITLE_EXTENSIONS.has(ext) || isBitmapSubtitleExt(filename)) {
      return res.status(400).json({ status: 'error', message: 'Invalid subtitle file extension' });
    }

    const safePath = getSafeFilePath(resolved.dir, filename);
    if (!safePath) {
      return res.status(400).json({ status: 'error', message: 'Invalid subtitle filename' });
    }

    let finalContent = rawContent;
    if (Array.isArray(cues) && cues.length > 0) {
      finalContent = serializeSubtitles(cues, format || 'srt');
    }

    if (!finalContent || typeof finalContent !== 'string') {
      return res.status(400).json({ status: 'error', message: 'Content or cues are required' });
    }

    // Atomic write with unique temp name
    const tmpPath = `${safePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    await fsp.writeFile(tmpPath, finalContent, 'utf8');
    await fsp.rename(tmpPath, safePath);

    const stat = await fsp.stat(safePath);
    const langCode = extractLang(filename, path);
    const cueCount = Array.isArray(cues) ? cues.length : parseSubtitles(finalContent).cues.length;

    // Update DB track
    db.prepare(`
      INSERT INTO subtitle_tracks (
        media_type, media_id, filename, file_path, lang_code, format, 
        track_type, manually_edited, file_size, cue_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'edited', 1, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(media_type, media_id, filename) DO UPDATE SET
        manually_edited = 1,
        file_size = excluded.file_size,
        cue_count = excluded.cue_count,
        updated_at = CURRENT_TIMESTAMP
    `).run(mediaType, mediaId, filename, safePath, langCode, format || 'srt', stat.size, cueCount);

    res.json({
      status: 'success',
      message: 'Subtitle saved successfully',
      data: { filename, cueCount, fileSize: stat.size }
    });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/library/subtitles/tracks/:mediaType/:mediaId/:filename
 * Safely delete a subtitle file from disk and database
 */
router.delete('/tracks/:mediaType/:mediaId/:filename', async (req, res, next) => {
  try {
    const { mediaType, mediaId, filename } = req.params;
    const resolved = resolveMedia(mediaType, mediaId);
    if (!resolved || !resolved.dir) {
      return res.status(404).json({ status: 'error', message: `${mediaType} not found` });
    }

    const ext = path.extname(filename || '').toLowerCase();
    if (!SUBTITLE_EXTENSIONS.has(ext)) {
      return res.status(400).json({ status: 'error', message: 'Invalid subtitle file extension' });
    }

    const safePath = getSafeFilePath(resolved.dir, filename);
    if (safePath && fs.existsSync(safePath)) {
      await fsp.unlink(safePath);
    }
    if (safePath && fs.existsSync(`${safePath}.bak`)) {
      try { await fsp.unlink(`${safePath}.bak`); } catch { /* ignore */ }
    }

    // Clean from subtitle_tracks table
    db.prepare('DELETE FROM subtitle_tracks WHERE media_type = ? AND media_id = ? AND filename = ?')
      .run(mediaType, mediaId, filename);

    // Rescan remaining subtitle languages for media item
    try {
      let remainingFiles = await getSubtitlesInDir(resolved.dir, fsp, path);
      if (mediaType === 'episode' && resolved.seasonNumber !== undefined && resolved.episodeNumber !== undefined) {
        const sPad = String(resolved.seasonNumber).padStart(2, '0');
        const ePad = String(resolved.episodeNumber).padStart(2, '0');
        const p1 = `s${sPad}e${ePad}`.toLowerCase();
        const p2 = `${resolved.seasonNumber}x${ePad}`.toLowerCase();
        remainingFiles = remainingFiles.filter(f => {
          const lower = f.toLowerCase();
          return lower.includes(p1) || lower.includes(p2);
        });
      }
      const langs = [...new Set(remainingFiles.map(f => extractLang(f, path)).filter(Boolean))];
      const table = mediaType === 'movie' ? 'movies' : 'episodes';
      db.prepare(`UPDATE ${table} SET subtitles = ? WHERE id = ?`).run(JSON.stringify(langs), mediaId);
    } catch { /* ignore */ }

    res.json({ status: 'success', message: 'Subtitle deleted successfully' });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/library/subtitles/download/:mediaType/:mediaId/:filename
 * Download subtitle file to client browser
 */
router.get('/download/:mediaType/:mediaId/:filename', (req, res) => {
  try {
    const { mediaType, mediaId, filename } = req.params;
    const ext = path.extname(filename).toLowerCase();
    if (!SUBTITLE_EXTENSIONS.has(ext)) {
      return res.status(400).json({ status: 'error', message: 'Invalid subtitle file extension' });
    }

    const resolved = resolveMedia(mediaType, mediaId);
    if (!resolved || !resolved.dir) {
      return res.status(404).json({ status: 'error', message: `${mediaType} not found` });
    }

    const safePath = getSafeFilePath(resolved.dir, filename);
    if (!safePath || !fs.existsSync(safePath)) {
      return res.status(404).json({ status: 'error', message: 'Subtitle file not found' });
    }

    res.download(safePath, filename);
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

module.exports = router;
