const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { safeLogValue } = require('../../utils/safeLog');
const cron = require('node-cron');
const db = require('../../config/database');
const taskRegistry = require('../taskRegistry');
const eventBus = require('../eventBus');
const { runWithConcurrency } = require('../../utils/concurrency');
const { registerJob } = require('../../utils/cronRegistry');
const { translateWithProvider } = require('../aiTranslationWorker');
const { LANG_TO_CODE } = require('../../utils/constants');
const { normalizeLanguageCode, LANGUAGE_NAMES, parseSubtitleMetadata } = require('../../utils/languages');
const { SUBTITLE_EXTENSIONS } = require('../../utils/fileUtils');
const { decodeSubtitleBuffer, validateSubtitleContent, detectSubtitleFormat, parseSubtitles, serializeSubtitles } = require('./parser');
const { syncMovieSubtitles, syncEpisodeSubtitles, autoHealMissingSubtitles } = require('./sync');
const subtitleSyncService = require('./subtitleSyncService');
const { validateSubtitleLanguage } = require('./languageCheck');
const { ensureEmbeddedSubtitlesExtracted } = require('./embedded');

const openSubtitles = require('./providers/openSubtitles');
const subdl = require('./providers/subdl');
const subsource = require('./providers/subsource');

// In-memory lock map to prevent duplicate concurrent downloads for the same media+language
const activeDownloads = new Map();

const withDownloadLock = async (key, fn) => {
  if (activeDownloads.has(key)) {
    return activeDownloads.get(key);
  }
  const promise = Promise.resolve().then(fn).finally(() => {
    activeDownloads.delete(key);
  });
  activeDownloads.set(key, promise);
  return promise;
};

const writeFileAtomic = (targetPath, content) => {
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
};

const computeSha256 = (content) =>
  crypto.createHash('sha256').update(typeof content === 'string' ? content : String(content || ''), 'utf8').digest('hex');

const recordSubtitleTrack = ({ mediaType, mediaId, filePath, langCode, format = 'srt', trackType = 'downloaded', provider = null, sourceLang = null, content = '', cueCount = 0 }) => {
  try {
    const filename = path.basename(filePath);
    const stat = fs.existsSync(filePath) ? fs.statSync(filePath) : null;
    const fileSize = stat ? stat.size : Buffer.byteLength(content || '', 'utf8');
    const fileHash = computeSha256(content);
    const meta = parseSubtitleMetadata(filename);
    const normLang = normalizeLanguageCode(langCode) || meta.langCode || 'en';
    const langName = LANGUAGE_NAMES[normLang] || meta.langName || normLang.toUpperCase();

    db.prepare(`
      INSERT INTO subtitle_tracks (
        media_type, media_id, filename, file_path, lang_code, lang_name, format,
        track_type, source_lang, provider, is_forced, is_sdh, is_hearing_impaired,
        file_size, cue_count, file_hash, error_message, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, CURRENT_TIMESTAMP)
      ON CONFLICT(media_type, media_id, filename) DO UPDATE SET
        file_path = excluded.file_path,
        lang_code = excluded.lang_code,
        lang_name = COALESCE(excluded.lang_name, subtitle_tracks.lang_name),
        format = excluded.format,
        track_type = excluded.track_type,
        source_lang = COALESCE(excluded.source_lang, subtitle_tracks.source_lang),
        provider = COALESCE(excluded.provider, subtitle_tracks.provider),
        file_size = excluded.file_size,
        cue_count = excluded.cue_count,
        file_hash = excluded.file_hash,
        sync_status = 'unknown',
        sync_offset = NULL,
        sync_drift = NULL,
        sync_confidence = NULL,
        sync_method = NULL,
        sync_details = NULL,
        error_message = NULL,
        updated_at = CURRENT_TIMESTAMP
    `).run(
      mediaType,
      mediaId,
      filename,
      filePath,
      normLang,
      langName,
      format,
      trackType,
      sourceLang,
      provider,
      meta.isForced ? 1 : 0,
      meta.isSdh ? 1 : 0,
      meta.isHearingImpaired ? 1 : 0,
      fileSize,
      cueCount,
      fileHash
    );
    // If a non-forced replacement was recorded under a new filename, clear older broken rows for the same language
    if (!meta.isForced) {
      db.prepare(`
        DELETE FROM subtitle_tracks
        WHERE media_type = ?
          AND media_id = ?
          AND lang_code = ?
          AND filename != ?
          AND (is_forced IS NULL OR is_forced = 0)
          AND sync_status IN ('desynced', 'offset_detected', 'drift_detected', 'duration_mismatch', 'invalid_timing')
      `).run(mediaType, mediaId, normLang, filename);
    }
    try { require('../../routes/library/system').invalidateStatsCache(); } catch { /* ignore */ }
    eventBus.emit({ type: 'SUBTITLE_UPDATED', mediaType, mediaId });
  } catch (err) {
    console.warn(`[SubtitleService] Failed to record subtitle_tracks entry:`, err.message);
  }
};

// Shared helpers
const computeMatchScore = (subRelease, sceneName) => {
  if (!subRelease || !sceneName) return 0;
  const normalize = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const subNorm = normalize(subRelease);
  const fileNorm = normalize(sceneName);
  if (!subNorm || !fileNorm) return 0;
  if (subNorm === fileNorm) return 100;
  if (subNorm.includes(fileNorm) || fileNorm.includes(subNorm)) return 90;
  const subWords = new Set(subNorm.split(/\s+/));
  const fileWords = new Set(fileNorm.split(/\s+/));
  if (subWords.size === 0 || fileWords.size === 0) return 0;
  let matches = 0;
  for (const word of subWords) { if (fileWords.has(word)) matches++; }
  return Math.round((matches / Math.max(subWords.size, fileWords.size)) * 100);
};

const postProcessResults = (results, sceneName) => {
  for (const provider of results) {
    for (const item of provider.items) {
      if (!item.release && sceneName) item.release = sceneName;
      const computed = computeMatchScore(item.release, sceneName);
      if (computed > 0) item.rating = computed;
      if (item.language) item.language = item.language.toUpperCase();
    }
  }
};

const getProviderKeys = () => {
  return {
    osApiKey: db.prepare("SELECT value FROM settings WHERE key = 'osApiKey'").get()?.value,
    subdlApiKey: db.prepare("SELECT value FROM settings WHERE key = 'subdlApiKey'").get()?.value,
    subsourceApiKey: db.prepare("SELECT value FROM settings WHERE key = 'subsourceApiKey'").get()?.value
  };
};

const getProviderLangs = () => {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'providerLangs'").get();
    if (row) {
      const parsed = JSON.parse(row.value);
      return Array.isArray(parsed) ? parsed : ['en'];
    }
  } catch { /* ignore */ }
  return ['en'];
};

// Defensive: providerLangs/langCode values originate from settings — strip anything
// path-like (slashes, dots, traversal sequences) before interpolating into filesystem paths.
const sanitizeLangCode = (code) => {
  const norm = normalizeLanguageCode(code);
  if (norm) return norm;
  const clean = String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean || 'en';
};

// Check whether any valid subtitle file for langCode already exists alongside the video
const langFileExists = (dir, base, langCode) => {
  const cleanBase = String(base || '').replace(/\.+$/, '');
  const sanitized = sanitizeLangCode(langCode);
  const raw = String(langCode || '').toLowerCase();

  for (const ext of SUBTITLE_EXTENSIONS) {
    if (fs.existsSync(path.join(dir, `${cleanBase}.${sanitized}${ext}`))) return true;
    if (raw !== sanitized && /^[a-z]{2}-[a-z]{2}$/.test(raw) && fs.existsSync(path.join(dir, `${cleanBase}.${raw}${ext}`))) return true;
  }

  // Also check compound suffixes like .en.forced.srt or .en.sdh.srt
  try {
    const entries = fs.readdirSync(dir);
    const baseLower = cleanBase.toLowerCase();
    for (const entry of entries) {
      const ext = path.extname(entry).toLowerCase();
      if (!SUBTITLE_EXTENSIONS.has(ext)) continue;
      if (!entry.toLowerCase().startsWith(baseLower)) continue;
      const meta = parseSubtitleMetadata(entry);
      if (meta.langCode === sanitized && !meta.isForced) return true;
    }
  } catch { /* ignore */ }

  return false;
};

const subFilePath = (dir, base, langCode, format = 'srt') => {
  const cleanBase = String(base || '').replace(/\.+$/, '');
  const sanitized = sanitizeLangCode(langCode);
  const ext = ['ass', 'vtt', 'ttml', 'sub'].includes(format) ? format : 'srt';
  return path.join(dir, `${cleanBase}.${sanitized}.${ext}`);
};

const MIN_SYNC_REPAIR_CONFIDENCE = 0.85;
const MAX_OFFSET_REPAIR_SECONDS = 300;
const MAX_DRIFT_SLOPE = 0.15;

const normalizeSubtitleFormat = (format) => {
  const f = String(format || 'srt').toLowerCase();
  return ['srt', 'vtt', 'ass', 'ssa', 'ttml', 'sub'].includes(f) ? f : 'srt';
};

const shiftSubtitleContent = (content, offsetSeconds) => {
  const { cues, format, header } = parseSubtitles(content);
  if (!cues || cues.length === 0) return null;
  const shiftMs = Math.round(offsetSeconds * 1000);
  const shifted = cues.map((c) => {
    const startMs = Math.max(0, c.startMs - shiftMs);
    const endMs = Math.max(startMs + 100, c.endMs - shiftMs);
    return { ...c, startMs, endMs };
  });
  return { content: serializeSubtitles(shifted, format, header), cueCount: shifted.length };
};

const stretchSubtitleContent = (content, slope, interceptSeconds = 0) => {
  const { cues, format, header } = parseSubtitles(content);
  if (!cues || cues.length === 0) return null;
  const scale = 1 - slope;
  const interceptMs = Math.round((interceptSeconds || 0) * 1000);
  const adjusted = cues.map((c) => {
    const startMs = Math.max(0, Math.round(c.startMs * scale - interceptMs));
    const endMs = Math.max(startMs + 100, Math.round(c.endMs * scale - interceptMs));
    return { ...c, startMs, endMs };
  });
  return { content: serializeSubtitles(adjusted, format, header), cueCount: adjusted.length };
};

/**
 * Verifies a candidate subtitle's timing against its video before it is added
 * to the library. High-confidence constant offsets and framerate drift are
 * repaired automatically and re-verified; anything still out of sync is rejected.
 *
 * @returns {Promise<{ok: boolean, content: string, format: string, cueCount?: number, verification?: object|null, repaired?: object, reason?: string}>}
 */
const validateSubtitleSync = async ({
  videoPath,
  content,
  format = 'srt',
  langCode = 'en',
  mediaType = 'movie',
  mediaId: _mediaId = null,
  allowRepair = true
}) => {
  if (!content) {
    return { ok: true, content, format, verification: null, skipped: true };
  }

  // Reject wrong-language or partially translated subtitles before saving.
  const languageCheck = validateSubtitleLanguage(content, langCode);
  if (!languageCheck.ok) {
    console.warn('%s', safeLogValue(`[SubtitleService] Rejected subtitle with wrong/partial language for "${langCode}": ${languageCheck.reason}`).replace(/\n|\r/g, ''));
    return { ok: false, content, format, verification: null, language: languageCheck, reason: languageCheck.reason };
  }

  if (!videoPath || !fs.existsSync(videoPath)) {
    return { ok: true, content, format, verification: null, language: languageCheck, skipped: true };
  }

  const parsedVideoName = path.parse(videoPath).name;
  let baseEnd = parsedVideoName.length;
  while (baseEnd > 0 && parsedVideoName[baseEnd - 1] === '.') baseEnd--;
  const base = parsedVideoName.slice(0, baseEnd);
  const safeLang = sanitizeLangCode(langCode);
  const subFilename = `${base}.${safeLang}.${normalizeSubtitleFormat(format)}`;

  const verifyContent = (candidate) => subtitleSyncService.verifySubtitleContentSync({
    filePath: videoPath,
    rawContent: candidate,
    subFilename,
    mediaType,
    excludeLang: safeLang
  });

  try {
    const verification = await verifyContent(content);

    if (verification?.synced) {
      return { ok: true, content, format, verification };
    }

    const status = verification?.status;
    const confidence = Number(verification?.confidence) || 0;

    if (allowRepair && confidence >= MIN_SYNC_REPAIR_CONFIDENCE) {
      let repaired = null;
      let kind = null;

      if (status === 'offset_detected' && Number.isFinite(verification.offsetSeconds) && Math.abs(verification.offsetSeconds) <= MAX_OFFSET_REPAIR_SECONDS) {
        repaired = shiftSubtitleContent(content, verification.offsetSeconds);
        kind = 'offset';
      } else if (status === 'drift_detected' && Number.isFinite(verification.slope) && Math.abs(verification.slope) <= MAX_DRIFT_SLOPE) {
        repaired = stretchSubtitleContent(content, verification.slope, verification.intercept || 0);
        kind = 'drift';
      }

      if (repaired) {
        const recheck = await verifyContent(repaired.content);
        if (recheck?.synced) {
          return {
            ok: true,
            content: repaired.content,
            format,
            cueCount: repaired.cueCount,
            verification: recheck,
            repaired: { kind, originalStatus: status, originalMessage: verification.message }
          };
        }
      }
    }

    return {
      ok: false,
      content,
      format,
      verification,
      reason: verification?.message || `Subtitle is out of sync (${status || 'unknown'})`
    };
  } catch (err) {
    console.warn('%s', safeLogValue(`[SubtitleService] Sync validation could not run: ${err.message}`).replace(/\n|\r/g, ''));
    return { ok: true, content, format, verification: null, skipped: true };
  }
};

const tryDownloadFromProviders = async (providersList, decodeOptions = {}, syncOptions = null) => {
  for (const { name, fn } of providersList) {
    try {
      const rawBuf = await fn();
      if (!rawBuf) continue;
      const cleanContent = decodeSubtitleBuffer(rawBuf, decodeOptions);
      const validation = validateSubtitleContent(cleanContent);
      if (!validation.valid) {
        console.warn(`[SubtitleService] Rejected invalid subtitle from ${name}: ${validation.errors.join('; ')}`);
        continue;
      }
      const format = validation.format || detectSubtitleFormat(cleanContent);
      let content = cleanContent;
      let cueCount = validation.cueCount;

      if (syncOptions) {
        const syncCheck = await validateSubtitleSync({ ...syncOptions, content, format });
        if (!syncCheck.ok) {
          console.warn('%s', safeLogValue(`[SubtitleService] Rejected out-of-sync subtitle from ${name} (${syncOptions.langCode}): ${syncCheck.reason}`).replace(/\n|\r/g, ''));
          continue;
        }
        if (syncCheck.repaired) {
          console.warn('%s', safeLogValue(`[SubtitleService] Auto-repaired ${syncCheck.repaired.kind} sync issue on ${name} subtitle (${syncOptions.langCode}): ${syncCheck.repaired.originalMessage}`).replace(/\n|\r/g, ''));
          content = syncCheck.content;
          cueCount = syncCheck.cueCount || cueCount;
        }
      }

      return {
        content,
        provider: name,
        format,
        cueCount
      };
    } catch (e) {
      console.log(`[SubtitleService] ${name} failed: ${e.message}`);
    }
  }
  return null;
};

const tryDownloadNativeMovie = async (movie, langCode) => {
  const keys = getProviderKeys();
  const normLang = sanitizeLangCode(langCode);
  const syncOptions = movie?.file_path
    ? { videoPath: movie.file_path, langCode: normLang, mediaType: 'movie', mediaId: movie.id }
    : null;
  const providers = [];
  if (keys.osApiKey) providers.push({ name: 'OpenSubtitles', fn: () => openSubtitles.downloadForMovie(keys.osApiKey, movie, normLang) });
  if (keys.subdlApiKey) providers.push({ name: 'SubDL', fn: () => subdl.downloadForMovie(keys.subdlApiKey, movie, normLang) });
  if (keys.subsourceApiKey) providers.push({ name: 'SubSource', fn: () => subsource.downloadForMovie(keys.subsourceApiKey, movie, normLang) });
  return tryDownloadFromProviders(providers, {}, syncOptions);
};

const tryDownloadNativeEpisode = async (show, episode, langCode) => {
  const keys = getProviderKeys();
  const normLang = sanitizeLangCode(langCode);
  const syncOptions = episode?.file_path
    ? { videoPath: episode.file_path, langCode: normLang, mediaType: 'episode', mediaId: episode.id }
    : null;
  const providers = [];
  if (keys.osApiKey) providers.push({ name: 'OpenSubtitles', fn: () => openSubtitles.downloadForEpisode(keys.osApiKey, show, episode, normLang) });
  if (keys.subdlApiKey) providers.push({ name: 'SubDL', fn: () => subdl.downloadForEpisode(keys.subdlApiKey, show, episode, normLang) });
  if (keys.subsourceApiKey) providers.push({ name: 'SubSource', fn: () => subsource.downloadForEpisode(keys.subsourceApiKey, show, episode, normLang) });
  return tryDownloadFromProviders(providers, { season: episode.season_number, episode: episode.episode_number }, syncOptions);
};

const downloadSubtitlesForMovie = async (movie, langCode, options = {}) => {
  if (!movie.file_path || !fs.existsSync(movie.file_path)) throw new Error('Movie file not found on disk');
  const normLang = sanitizeLangCode(langCode);

  return withDownloadLock(`movie:${movie.id}:${normLang}`, async () => {
    // Use embedded text subtitle tracks instead of downloading when available.
    const embedded = await ensureEmbeddedSubtitlesExtracted(movie.file_path);
    if (embedded?.extracted?.length) {
      try { await syncMovieSubtitles(movie.id, movie.file_path); } catch { /* ignore */ }
    }

    const parsedPath = path.parse(movie.file_path);

    if (!options.force && langFileExists(parsedPath.dir, parsedPath.name, normLang)) {
      return { alreadyExists: true, langCode: normLang };
    }

    const downloaded = await tryDownloadNativeMovie(movie, normLang);
    if (downloaded) {
      const subPath = subFilePath(parsedPath.dir, parsedPath.name, normLang, downloaded.format);
      writeFileAtomic(subPath, downloaded.content);
      recordSubtitleTrack({
        mediaType: 'movie',
        mediaId: movie.id,
        filePath: subPath,
        langCode: normLang,
        format: downloaded.format,
        trackType: 'downloaded',
        provider: downloaded.provider,
        content: downloaded.content,
        cueCount: downloaded.cueCount
      });
      eventBus.success(`Subtitle downloaded: ${movie.title} (${normLang.toUpperCase()})`, { title: movie.title, language: normLang, provider: downloaded.provider });

      // Handle auto-translate if enabled and English was fetched
      try {
        const autoTranslate = db.prepare("SELECT value FROM settings WHERE key = 'autoTranslate'").get();
        const isAutoTranslate = autoTranslate && autoTranslate.value === 'true';
        if (normLang === 'en' && isAutoTranslate) {
          let targetLangs = [];
          const row = db.prepare("SELECT value FROM settings WHERE key = 'targetLangs'").get();
          if (row) targetLangs = JSON.parse(row.value);
          const preferNative = db.prepare("SELECT value FROM settings WHERE key = 'preferNativeBeforeTranslate'").get();
          const isPreferNative = preferNative ? preferNative.value === 'true' : true;

          const skipTargetLangs = new Set((options.skipTargetLangs || []).map((l) => sanitizeLangCode(l)));

          for (const lang of targetLangs) {
            const tCode = LANG_TO_CODE[lang] || sanitizeLangCode(lang);
            if (!tCode || tCode === 'en' || skipTargetLangs.has(tCode)) continue;
            if (!options.force && langFileExists(parsedPath.dir, parsedPath.name, tCode)) continue;

            if (isPreferNative) {
              try {
                const nativeDl = await tryDownloadNativeMovie(movie, tCode);
                if (nativeDl) {
                  const targetSubPath = subFilePath(parsedPath.dir, parsedPath.name, tCode, nativeDl.format);
                  writeFileAtomic(targetSubPath, nativeDl.content);
                  recordSubtitleTrack({
                    mediaType: 'movie',
                    mediaId: movie.id,
                    filePath: targetSubPath,
                    langCode: tCode,
                    format: nativeDl.format,
                    trackType: 'downloaded',
                    provider: nativeDl.provider,
                    content: nativeDl.content,
                    cueCount: nativeDl.cueCount
                  });
                  eventBus.success(`Subtitle downloaded: ${movie.title} (${tCode.toUpperCase()})`, { title: movie.title, language: tCode });
                  continue;
                }
              } catch { /* ignore */ }
            }

            try {
              const translated = await translateWithProvider(downloaded.content, lang);
              const syncCheck = await validateSubtitleSync({
                videoPath: movie.file_path,
                content: translated,
                format: 'srt',
                langCode: tCode,
                mediaType: 'movie',
                mediaId: movie.id
              });
              if (!syncCheck.ok) {
                console.warn('%s', safeLogValue(`[SubtitleService] Rejected out-of-sync translation to ${lang} for ${movie.title}: ${syncCheck.reason}`).replace(/\n|\r/g, ''));
                continue;
              }
              const targetSubPath = subFilePath(parsedPath.dir, parsedPath.name, tCode, 'srt');
              writeFileAtomic(targetSubPath, syncCheck.content);
              recordSubtitleTrack({
                mediaType: 'movie',
                mediaId: movie.id,
                filePath: targetSubPath,
                langCode: tCode,
                format: 'srt',
                trackType: 'translated',
                sourceLang: 'English',
                content: syncCheck.content,
                cueCount: syncCheck.cueCount || downloaded.cueCount
              });
              eventBus.success(`Subtitle translated: ${movie.title} (${lang})`, { title: movie.title, language: lang });
            } catch (translateErr) {
              console.error(`[SubtitleService] Auto-translate to ${lang} failed for ${movie.title}:`, translateErr.message);
            }
          }
        }
      } catch { /* ignore */ }

      await syncMovieSubtitles(movie.id, movie.file_path);
      subtitleSyncService.verifyAllSubtitlesForMedia('movie', movie.id).catch(() => {});
      return { success: true, langCode: normLang, provider: downloaded.provider, filePath: subPath };
    }
    throw new Error(`No valid subtitle found for language "${normLang}" from any provider`);
  });
};

const downloadSubtitlesForEpisode = async (episode, show, langCode, options = {}) => {
  if (!episode.file_path || !fs.existsSync(episode.file_path)) throw new Error('Episode file not found on disk');
  const normLang = sanitizeLangCode(langCode);

  return withDownloadLock(`episode:${episode.id}:${normLang}`, async () => {
    // Use embedded text subtitle tracks instead of downloading when available.
    const embedded = await ensureEmbeddedSubtitlesExtracted(episode.file_path);
    if (embedded?.extracted?.length) {
      try { await syncEpisodeSubtitles(episode.id, episode.file_path); } catch { /* ignore */ }
    }

    const parsedPath = path.parse(episode.file_path);

    if (!options.force && langFileExists(parsedPath.dir, parsedPath.name, normLang)) {
      return { alreadyExists: true, langCode: normLang };
    }

    const downloaded = await tryDownloadNativeEpisode(show, episode, normLang);
    if (downloaded) {
      const subPath = subFilePath(parsedPath.dir, parsedPath.name, normLang, downloaded.format);
      writeFileAtomic(subPath, downloaded.content);
      recordSubtitleTrack({
        mediaType: 'episode',
        mediaId: episode.id,
        filePath: subPath,
        langCode: normLang,
        format: downloaded.format,
        trackType: 'downloaded',
        provider: downloaded.provider,
        content: downloaded.content,
        cueCount: downloaded.cueCount
      });
      const label = `${show?.title || episode.show_title || 'Episode'} S${String(episode.season_number).padStart(2, '0')}E${String(episode.episode_number).padStart(2, '0')}`;
      eventBus.success(`Subtitle downloaded: ${label} (${normLang.toUpperCase()})`, { title: label, language: normLang, provider: downloaded.provider });

      // Handle auto-translate if enabled and English was fetched
      try {
        const autoTranslate = db.prepare("SELECT value FROM settings WHERE key = 'autoTranslate'").get();
        const isAutoTranslate = autoTranslate && autoTranslate.value === 'true';
        if (normLang === 'en' && isAutoTranslate) {
          let targetLangs = [];
          const row = db.prepare("SELECT value FROM settings WHERE key = 'targetLangs'").get();
          if (row) targetLangs = JSON.parse(row.value);
          const preferNative = db.prepare("SELECT value FROM settings WHERE key = 'preferNativeBeforeTranslate'").get();
          const isPreferNative = preferNative ? preferNative.value === 'true' : true;

          const skipTargetLangs = new Set((options.skipTargetLangs || []).map((l) => sanitizeLangCode(l)));

          for (const lang of targetLangs) {
            const tCode = LANG_TO_CODE[lang] || sanitizeLangCode(lang);
            if (!tCode || tCode === 'en' || skipTargetLangs.has(tCode)) continue;
            if (!options.force && langFileExists(parsedPath.dir, parsedPath.name, tCode)) continue;

            if (isPreferNative) {
              try {
                const nativeDl = await tryDownloadNativeEpisode(show, episode, tCode);
                if (nativeDl) {
                  const targetSubPath = subFilePath(parsedPath.dir, parsedPath.name, tCode, nativeDl.format);
                  writeFileAtomic(targetSubPath, nativeDl.content);
                  recordSubtitleTrack({
                    mediaType: 'episode',
                    mediaId: episode.id,
                    filePath: targetSubPath,
                    langCode: tCode,
                    format: nativeDl.format,
                    trackType: 'downloaded',
                    provider: nativeDl.provider,
                    content: nativeDl.content,
                    cueCount: nativeDl.cueCount
                  });
                  eventBus.success(`Subtitle downloaded: ${label} (${tCode.toUpperCase()})`, { title: label, language: tCode });
                  continue;
                }
              } catch { /* ignore */ }
            }

            try {
              const translated = await translateWithProvider(downloaded.content, lang);
              const syncCheck = await validateSubtitleSync({
                videoPath: episode.file_path,
                content: translated,
                format: 'srt',
                langCode: tCode,
                mediaType: 'episode',
                mediaId: episode.id
              });
              if (!syncCheck.ok) {
                console.warn('%s', safeLogValue(`[SubtitleService] Rejected out-of-sync translation to ${lang} for ${label}: ${syncCheck.reason}`).replace(/\n|\r/g, ''));
                continue;
              }
              const targetSubPath = subFilePath(parsedPath.dir, parsedPath.name, tCode, 'srt');
              writeFileAtomic(targetSubPath, syncCheck.content);
              recordSubtitleTrack({
                mediaType: 'episode',
                mediaId: episode.id,
                filePath: targetSubPath,
                langCode: tCode,
                format: 'srt',
                trackType: 'translated',
                sourceLang: 'English',
                content: syncCheck.content,
                cueCount: syncCheck.cueCount || downloaded.cueCount
              });
              eventBus.success(`Subtitle translated: ${label} (${lang})`, { title: label, language: lang });
            } catch (translateErr) {
              console.error(`[SubtitleService] Auto-translate to ${lang} failed for ${label}:`, translateErr.message);
            }
          }
        }
      } catch { /* ignore */ }

      await syncEpisodeSubtitles(episode.id, episode.file_path);
      subtitleSyncService.verifyAllSubtitlesForMedia('episode', episode.id).catch(() => {});
      return { success: true, langCode: normLang, provider: downloaded.provider, filePath: subPath };
    }
    throw new Error(`No valid subtitle found for language "${normLang}" from any provider`);
  });
};

const downloadSubtitlesForMovies = async ({ signal = null } = {}) => {
  const providerLangs = getProviderLangs();
  const keys = getProviderKeys();
  if (!keys.osApiKey && !keys.subdlApiKey && !keys.subsourceApiKey) return;

  const movies = db.prepare("SELECT * FROM movies WHERE status = 'downloaded' AND file_path IS NOT NULL").all();

  const processMovie = async (movie) => {
    if (signal?.aborted) return;
    try {
      if (!await fsp.access(movie.file_path).then(() => true, () => false)) return;
      const parsedPath = path.parse(movie.file_path);
      let missingLangs = providerLangs.filter(langCode => !langFileExists(parsedPath.dir, parsedPath.name, langCode));
      if (missingLangs.length === 0) return;

      const embedded = await ensureEmbeddedSubtitlesExtracted(movie.file_path, { wantedLangs: new Set(missingLangs) });
      if (embedded?.extracted?.length) {
        try { await syncMovieSubtitles(movie.id, movie.file_path); } catch { /* ignore */ }
        missingLangs = providerLangs.filter(langCode => !langFileExists(parsedPath.dir, parsedPath.name, langCode));
        if (missingLangs.length === 0) return;
      }

      console.log(`[SubtitleService] Checking subtitles for: ${movie.title}`);
      for (const langCode of missingLangs) {
        if (signal?.aborted) return;
        try {
          await downloadSubtitlesForMovie(movie, langCode);
        } catch (e) {
          console.log('%s', safeLogValue(`[SubtitleService] ${movie.title} (${langCode}): ${e.message}`).replace(/\n|\r/g, ''));
        }
      }
      await new Promise(r => setTimeout(r, 150));
    } catch (err) {
      console.error('%s', safeLogValue(`[SubtitleService] Failed for ${movie.title}: ${err.message}`).replace(/\n|\r/g, ''));
    }
  };

  await runWithConcurrency(movies, 1, processMovie);
};

const downloadSubtitlesForEpisodes = async ({ signal = null } = {}) => {
  const providerLangs = getProviderLangs();
  const keys = getProviderKeys();
  if (!keys.osApiKey && !keys.subdlApiKey && !keys.subsourceApiKey) return;

  const episodes = db.prepare(`
    SELECT e.*, s.title as show_title, s.tmdb_id, s.year
    FROM episodes e
    JOIN shows s ON e.show_id = s.id
    WHERE e.status = 'downloaded' AND e.file_path IS NOT NULL
  `).all();

  const processEpisode = async (ep) => {
    if (signal?.aborted) return;
    try {
      if (!await fsp.access(ep.file_path).then(() => true, () => false)) return;
      const parsedPath = path.parse(ep.file_path);
      const label = `${ep.show_title} S${String(ep.season_number).padStart(2, '0')}E${String(ep.episode_number).padStart(2, '0')}`;
      let missingLangs = providerLangs.filter(langCode => !langFileExists(parsedPath.dir, parsedPath.name, langCode));
      if (missingLangs.length === 0) return;

      const embedded = await ensureEmbeddedSubtitlesExtracted(ep.file_path, { wantedLangs: new Set(missingLangs) });
      if (embedded?.extracted?.length) {
        try { await syncEpisodeSubtitles(ep.id, ep.file_path); } catch { /* ignore */ }
        missingLangs = providerLangs.filter(langCode => !langFileExists(parsedPath.dir, parsedPath.name, langCode));
        if (missingLangs.length === 0) return;
      }

      console.log(`[SubtitleService] Checking subtitles for: ${label}`);
      const show = { tmdb_id: ep.tmdb_id, title: ep.show_title, year: ep.year };
      for (const langCode of missingLangs) {
        if (signal?.aborted) return;
        try {
          await downloadSubtitlesForEpisode(ep, show, langCode);
        } catch (e) {
          console.log('%s', safeLogValue(`[SubtitleService] ${label} (${langCode}): ${e.message}`).replace(/\n|\r/g, ''));
        }
      }
      await new Promise(r => setTimeout(r, 150));
    } catch (err) {
      console.error('%s', safeLogValue(`[SubtitleService] Failed for episode ${ep.show_title}: ${err.message}`).replace(/\n|\r/g, ''));
    }
  };

  await runWithConcurrency(episodes, 1, processEpisode);
};

const searchSubtitlesForMovie = async (movie, langCode) => {
  const keys = getProviderKeys();
  const normLang = sanitizeLangCode(langCode);
  const sceneName = movie.scene_name || (movie.file_path ? path.basename(movie.file_path, path.extname(movie.file_path)) : '');
  const results = [];

  if (keys.osApiKey) {
    try {
      const items = await openSubtitles.searchForMovie(keys.osApiKey, movie, normLang);
      if (items.length > 0) results.push({ provider: 'OpenSubtitles', items });
    } catch (e) { console.log(`[SubtitleService] OpenSubtitles search failed: ${e.message}`); }
  }
  if (keys.subdlApiKey) {
    try {
      const items = await subdl.searchForMovie(keys.subdlApiKey, movie, normLang);
      if (items.length > 0) results.push({ provider: 'SubDL', items });
    } catch (e) { console.log(`[SubtitleService] SubDL search failed: ${e.message}`); }
  }
  if (keys.subsourceApiKey) {
    try {
      const items = await subsource.searchForMovie(keys.subsourceApiKey, movie, normLang);
      if (items.length > 0) results.push({ provider: 'SubSource', items });
    } catch (e) { console.log(`[SubtitleService] SubSource search failed: ${e.message}`); }
  }

  postProcessResults(results, sceneName);
  return results;
};

const searchSubtitlesForEpisode = async (episode, show, langCode) => {
  const keys = getProviderKeys();
  const normLang = sanitizeLangCode(langCode);
  const sceneName = (episode.scene_name && !episode.scene_name.startsWith('Unknown ')) ? episode.scene_name : (episode.file_path ? path.basename(episode.file_path, path.extname(episode.file_path)) : '');
  const results = [];

  if (keys.osApiKey) {
    try {
      const items = await openSubtitles.searchForEpisode(keys.osApiKey, show, episode, normLang);
      if (items.length > 0) results.push({ provider: 'OpenSubtitles', items });
    } catch (e) { console.log(`[SubtitleService] OpenSubtitles episode search failed: ${e.message}`); }
  }
  if (keys.subdlApiKey) {
    try {
      const items = await subdl.searchForEpisode(keys.subdlApiKey, show, episode, normLang);
      if (items.length > 0) results.push({ provider: 'SubDL', items });
    } catch (e) { console.log(`[SubtitleService] SubDL episode search failed: ${e.message}`); }
  }
  if (keys.subsourceApiKey) {
    try {
      const items = await subsource.searchForEpisode(keys.subsourceApiKey, show, episode, normLang);
      if (items.length > 0) results.push({ provider: 'SubSource', items });
    } catch (e) { console.log(`[SubtitleService] SubSource episode search failed: ${e.message}`); }
  }

  postProcessResults(results, sceneName);
  return results;
};

const autoTranslateExisting = async ({ signal = null } = {}) => {
  const autoTranslate = db.prepare("SELECT value FROM settings WHERE key = 'autoTranslate'").get();
  if (!autoTranslate || autoTranslate.value !== 'true') return;

  const preferNative = db.prepare("SELECT value FROM settings WHERE key = 'preferNativeBeforeTranslate'").get();
  const isPreferNative = preferNative && preferNative.value === 'true';

  let targetLangs = [];
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'targetLangs'").get();
    if (row) targetLangs = JSON.parse(row.value);
  } catch { /* ignore */ }
  if (targetLangs.length === 0) return;

  const translateOrNativeMovie = async (fileBase, movie, lang, enSrtContent) => {
    const tCode = LANG_TO_CODE[lang] || sanitizeLangCode(lang);
    if (!tCode || tCode === 'en') return;
    if (langFileExists(fileBase.dir, fileBase.name, tCode)) return;

    if (isPreferNative) {
      const nativeDl = await tryDownloadNativeMovie(movie, tCode);
      if (nativeDl) {
        const targetSubPath = subFilePath(fileBase.dir, fileBase.name, tCode, nativeDl.format);
        writeFileAtomic(targetSubPath, nativeDl.content);
        recordSubtitleTrack({
          mediaType: 'movie',
          mediaId: movie.id,
          filePath: targetSubPath,
          langCode: tCode,
          format: nativeDl.format,
          trackType: 'downloaded',
          provider: nativeDl.provider,
          content: nativeDl.content,
          cueCount: nativeDl.cueCount
        });
        eventBus.success('Subtitle downloaded', { title: movie.title, language: tCode });
        return;
      }
    }
    try {
      const translated = await translateWithProvider(enSrtContent, lang);
      const syncCheck = await validateSubtitleSync({
        videoPath: movie.file_path,
        content: translated,
        format: 'srt',
        langCode: tCode,
        mediaType: 'movie',
        mediaId: movie.id
      });
      if (!syncCheck.ok) {
        console.warn('%s', safeLogValue(`[SubtitleService] Rejected out-of-sync translation to ${lang} for ${movie.title}: ${syncCheck.reason}`).replace(/\n|\r/g, ''));
        return;
      }
      const targetSubPath = subFilePath(fileBase.dir, fileBase.name, tCode, 'srt');
      writeFileAtomic(targetSubPath, syncCheck.content);
      recordSubtitleTrack({
        mediaType: 'movie',
        mediaId: movie.id,
        filePath: targetSubPath,
        langCode: tCode,
        format: 'srt',
        trackType: 'translated',
        sourceLang: 'English',
        content: syncCheck.content,
        cueCount: syncCheck.cueCount
      });
      eventBus.success('Subtitle translated', { title: movie.title, language: lang });
    } catch (e) { console.error(`[SubtitleService] Auto-translate failed for ${movie.title}:`, e.message); }
  };

  const translateOrNativeEpisode = async (fileBase, show, ep, lang, enSrtContent) => {
    const tCode = LANG_TO_CODE[lang] || sanitizeLangCode(lang);
    if (!tCode || tCode === 'en') return;
    if (langFileExists(fileBase.dir, fileBase.name, tCode)) return;

    const label = `${show?.title || ep.show_title || 'Episode'} S${String(ep.season_number).padStart(2, '0')}E${String(ep.episode_number).padStart(2, '0')}`;

    if (isPreferNative) {
      const nativeDl = await tryDownloadNativeEpisode(show, ep, tCode);
      if (nativeDl) {
        const targetSubPath = subFilePath(fileBase.dir, fileBase.name, tCode, nativeDl.format);
        writeFileAtomic(targetSubPath, nativeDl.content);
        recordSubtitleTrack({
          mediaType: 'episode',
          mediaId: ep.id,
          filePath: targetSubPath,
          langCode: tCode,
          format: nativeDl.format,
          trackType: 'downloaded',
          provider: nativeDl.provider,
          content: nativeDl.content,
          cueCount: nativeDl.cueCount
        });
        eventBus.success('Subtitle downloaded', { title: label, language: tCode });
        return;
      }
    }
    try {
      const translated = await translateWithProvider(enSrtContent, lang);
      const syncCheck = await validateSubtitleSync({
        videoPath: ep.file_path,
        content: translated,
        format: 'srt',
        langCode: tCode,
        mediaType: 'episode',
        mediaId: ep.id
      });
      if (!syncCheck.ok) {
        console.warn('%s', safeLogValue(`[SubtitleService] Rejected out-of-sync translation to ${lang} for ${label}: ${syncCheck.reason}`).replace(/\n|\r/g, ''));
        return;
      }
      const targetSubPath = subFilePath(fileBase.dir, fileBase.name, tCode, 'srt');
      writeFileAtomic(targetSubPath, syncCheck.content);
      recordSubtitleTrack({
        mediaType: 'episode',
        mediaId: ep.id,
        filePath: targetSubPath,
        langCode: tCode,
        format: 'srt',
        trackType: 'translated',
        sourceLang: 'English',
        content: syncCheck.content,
        cueCount: syncCheck.cueCount
      });
      eventBus.success('Subtitle translated', { title: label, language: lang });
    } catch (e) { console.error(`[SubtitleService] Auto-translate failed for ${label}:`, e.message); }
  };

  const movies = db.prepare("SELECT * FROM movies WHERE status = 'downloaded' AND file_path IS NOT NULL").all();
  await runWithConcurrency(movies, 1, async (movie) => {
    if (signal?.aborted) return;
    try {
      if (!await fsp.access(movie.file_path).then(() => true, () => false)) return;
      const parsedPath = path.parse(movie.file_path);
      const missingTargets = targetLangs.filter(lang => {
        const tCode = LANG_TO_CODE[lang] || sanitizeLangCode(lang);
        return tCode && tCode !== 'en' && !langFileExists(parsedPath.dir, parsedPath.name, tCode);
      });
      if (missingTargets.length === 0) return;

      const enSubPath = path.join(parsedPath.dir, `${parsedPath.name}.en.srt`);
      let enSrtContent;
      try {
        enSrtContent = await fsp.readFile(enSubPath, 'utf-8');
      } catch {
        const embedded = await ensureEmbeddedSubtitlesExtracted(movie.file_path);
        if (embedded?.extracted?.length) {
          try { await syncMovieSubtitles(movie.id, movie.file_path); } catch { /* ignore */ }
        }
        enSrtContent = await fsp.readFile(enSubPath, 'utf-8');
      }
      for (const lang of missingTargets) {
        if (signal?.aborted) return;
        await translateOrNativeMovie(parsedPath, movie, lang, enSrtContent);
      }
      await syncMovieSubtitles(movie.id, movie.file_path);
    } catch { /* ignore */ }
  });

  if (signal?.aborted) return;

  const episodes = db.prepare(`
    SELECT e.*, s.title as show_title, s.tmdb_id, s.year
    FROM episodes e
    JOIN shows s ON e.show_id = s.id
    WHERE e.status = 'downloaded' AND e.file_path IS NOT NULL
  `).all();
  await runWithConcurrency(episodes, 1, async (ep) => {
    if (signal?.aborted) return;
    try {
      if (!await fsp.access(ep.file_path).then(() => true, () => false)) return;
      const parsedPath = path.parse(ep.file_path);
      const missingTargets = targetLangs.filter(lang => {
        const tCode = LANG_TO_CODE[lang] || sanitizeLangCode(lang);
        return tCode && tCode !== 'en' && !langFileExists(parsedPath.dir, parsedPath.name, tCode);
      });
      if (missingTargets.length === 0) return;

      const enSubPath = path.join(parsedPath.dir, `${parsedPath.name}.en.srt`);
      let enSrtContent;
      try {
        enSrtContent = await fsp.readFile(enSubPath, 'utf-8');
      } catch {
        const embedded = await ensureEmbeddedSubtitlesExtracted(ep.file_path);
        if (embedded?.extracted?.length) {
          try { await syncEpisodeSubtitles(ep.id, ep.file_path); } catch { /* ignore */ }
        }
        enSrtContent = await fsp.readFile(enSubPath, 'utf-8');
      }

      const show = { tmdb_id: ep.tmdb_id, title: ep.show_title, year: ep.year };
      for (const lang of missingTargets) {
        if (signal?.aborted) return;
        await translateOrNativeEpisode(parsedPath, show, ep, lang, enSrtContent);
      }
      await syncEpisodeSubtitles(ep.id, ep.file_path);
    } catch { /* ignore */ }
  });
};

/**
 * Upgrades AI-translated subtitles to native human subtitles ONLY when the existing
 * track is recorded as 'translated' (never overwriting native or manually edited tracks).
 */
const upgradeTranslatedToNative = async ({ signal = null } = {}) => {
  const preferNative = db.prepare("SELECT value FROM settings WHERE key = 'preferNativeBeforeTranslate'").get();
  if (!preferNative || preferNative.value !== 'true') return;

  const keys = getProviderKeys();
  if (!keys.osApiKey && !keys.subdlApiKey && !keys.subsourceApiKey) return;

  const translatedTracks = db.prepare(`
    SELECT * FROM subtitle_tracks
    WHERE track_type = 'translated' AND (manually_edited IS NULL OR manually_edited = 0)
  `).all();

  if (translatedTracks.length === 0) return;

  await runWithConcurrency(translatedTracks, 3, async (track) => {
    if (signal?.aborted) return;
    try {
      if (!track.file_path || !fs.existsSync(track.file_path)) return;
      if (track.media_type === 'movie') {
        const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(track.media_id);
        if (!movie || !movie.file_path) return;
        const nativeDl = await tryDownloadNativeMovie(movie, track.lang_code);
        if (nativeDl) {
          writeFileAtomic(track.file_path, nativeDl.content);
          recordSubtitleTrack({
            mediaType: 'movie',
            mediaId: movie.id,
            filePath: track.file_path,
            langCode: track.lang_code,
            format: nativeDl.format,
            trackType: 'downloaded',
            provider: nativeDl.provider,
            content: nativeDl.content,
            cueCount: nativeDl.cueCount
          });
          eventBus.success('Subtitle upgraded to native', { title: movie.title, language: track.lang_code });
          await syncMovieSubtitles(movie.id, movie.file_path);
        }
      } else if (track.media_type === 'episode') {
        const ep = db.prepare(`
          SELECT e.*, s.title as show_title, s.tmdb_id, s.year
          FROM episodes e
          JOIN shows s ON e.show_id = s.id
          WHERE e.id = ?
        `).get(track.media_id);
        if (!ep || !ep.file_path) return;
        const show = { tmdb_id: ep.tmdb_id, title: ep.show_title, year: ep.year };
        const label = `${ep.show_title} S${String(ep.season_number).padStart(2, '0')}E${String(ep.episode_number).padStart(2, '0')}`;
        const nativeDl = await tryDownloadNativeEpisode(show, ep, track.lang_code);
        if (nativeDl) {
          writeFileAtomic(track.file_path, nativeDl.content);
          recordSubtitleTrack({
            mediaType: 'episode',
            mediaId: ep.id,
            filePath: track.file_path,
            langCode: track.lang_code,
            format: nativeDl.format,
            trackType: 'downloaded',
            provider: nativeDl.provider,
            content: nativeDl.content,
            cueCount: nativeDl.cueCount
          });
          eventBus.success('Subtitle upgraded to native', { title: label, language: track.lang_code });
          await syncEpisodeSubtitles(ep.id, ep.file_path);
        }
      }
    } catch { /* ignore */ }
  });
};

let isRunAllActive = false;

const init = () => {
  const cronExp = '50 */6 * * *'; // Every 6h at :50
  const runAll = async ({ signal } = {}) => {
    if (isRunAllActive) {
      console.log('[SubtitleService] Skipping subtitle_downloader run: previous run still active');
      return;
    }
    isRunAllActive = true;
    try {
      await downloadSubtitlesForMovies({ signal });
      if (signal?.aborted) return { aborted: true };
      await downloadSubtitlesForEpisodes({ signal });
      if (signal?.aborted) return { aborted: true };
      await autoTranslateExisting({ signal });
      if (signal?.aborted) return { aborted: true };
      await upgradeTranslatedToNative({ signal });
    } finally {
      isRunAllActive = false;
    }
  };
  taskRegistry.registerTask('subtitle_downloader', 'Subtitle Downloader', 'Searches and downloads subtitles.', cronExp, runAll);
  const job = cron.schedule(cronExp, () => taskRegistry.executeTask('subtitle_downloader'));
  registerJob(job);

  // Auto-heal missing subtitles from disk 3 seconds after server startup
  const bootHealTimer = setTimeout(() => {
    autoHealMissingSubtitles().catch(() => {});
  }, 3000);
  bootHealTimer.unref?.();

  // Initialize subtitle sync verification scheduler and task
  subtitleSyncService.init();
};

module.exports = {
  init,
  downloadSubtitlesForMovies,
  downloadSubtitlesForMovie,
  downloadSubtitlesForEpisode,
  searchSubtitlesForMovie,
  searchSubtitlesForEpisode,
  upgradeTranslatedToNative,
  recordSubtitleTrack,
  validateSubtitleSync,
  writeFileAtomic,
  langFileExists,
  subFilePath,
  syncMovieSubtitles,
  syncEpisodeSubtitles,
  autoHealMissingSubtitles,
  subtitleSyncService,
  verifySingleSubtitleSync: subtitleSyncService.verifySingleSubtitleSync,
  verifyAllSubtitlesForMedia: subtitleSyncService.verifyAllSubtitlesForMedia,
  runLibrarySubtitleSyncCheck: subtitleSyncService.runLibrarySubtitleSyncCheck
};
