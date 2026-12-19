const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const util = require('util');
const { safeLogValue } = require('../../utils/safeLog');
const db = require('../../config/database');
const { LANG_TO_CODE } = require('../../utils/constants');
const { SUBTITLE_EXTENSIONS } = require('../../utils/fileUtils');
const { normalizeLanguageCode, parseSubtitleMetadata } = require('../../utils/languages');
const { validateSubtitleContent } = require('./parser');
const { validateSubtitleLanguage, detectSubtitleLanguage } = require('./languageCheck');

const execFileAsync = util.promisify(execFile);

// Text-based subtitle codecs that ffmpeg can convert to SRT.
const TEXT_SUBTITLE_CODECS = new Set([
  'subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'sami', 'realtext', 'microdvd'
]);

// Bitmap subtitle codecs (PGS, VobSub, DVB, ...) cannot be converted to text
// without OCR, so those tracks are skipped and normal downloading takes over.
const isTextSubtitleCodec = (codec) => TEXT_SUBTITLE_CODECS.has(String(codec || '').toLowerCase());

// Max untagged text streams to probe per file (some releases contain dozens of
// fragmented untagged tracks; avoid running ffmpeg on every one of them).
const MAX_UNTAGGED_CANDIDATES = 3;

const probeCache = new Map();
const inflight = new Map();
const MAX_PROBE_CACHE = 500;

const resolveLanguageCode = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const cap = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  return LANG_TO_CODE[raw] || LANG_TO_CODE[cap] || normalizeLanguageCode(raw);
};

/**
 * Languages Atlas needs subtitles for: provider languages + translation targets
 * + the legacy single `targetLang` setting. Embedded tracks in other languages
 * are not extracted to avoid dumping many unused sidecar files into the library.
 */
const getWantedSubtitleLangs = () => {
  const wanted = new Set();
  try {
    const getSetting = (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
    const add = (value) => {
      const code = resolveLanguageCode(value);
      if (code) wanted.add(code);
    };

    let providerLangs = ['en'];
    try {
      const parsed = JSON.parse(getSetting('providerLangs') || '["en"]');
      if (Array.isArray(parsed)) providerLangs = parsed;
    } catch { /* ignore */ }
    providerLangs.forEach(add);

    try {
      const parsed = JSON.parse(getSetting('targetLangs') || '[]');
      if (Array.isArray(parsed)) parsed.forEach(add);
    } catch { /* ignore */ }

    add(getSetting('targetLang'));
  } catch { /* ignore */ }
  if (wanted.size === 0) wanted.add('en');
  return wanted;
};

const probeSubtitleStreams = async (videoPath) => {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-select_streams', 's',
    '-show_entries', 'stream=index,codec_name:stream_tags=language,title:stream_disposition=forced,default,hearing_impaired',
    '-of', 'json',
    '--',
    videoPath
  ], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  const info = JSON.parse(stdout || '{}');
  return Array.isArray(info.streams) ? info.streams : [];
};

/**
 * Decides which embedded subtitle streams should be extracted.
 * Pure planning step so it can be unit-tested without ffmpeg.
 *
 * @param {Array} streams - ffprobe subtitle streams
 * @param {(langCode: string, isForced: boolean) => boolean} sidecarExists
 */
const planEmbeddedExtractions = (streams = [], sidecarExists = () => false, options = {}) => {
  const allowedLangs = options.allowedLangs instanceof Set ? options.allowedLangs : null;
  const maxUntagged = options.maxUntagged ?? MAX_UNTAGGED_CANDIDATES;
  const plans = [];
  const skipped = [];
  const planned = new Set();
  let untaggedPlanned = 0;

  for (const stream of streams) {
    const codec = String(stream?.codec_name || '').toLowerCase();
    const langCode = normalizeLanguageCode(stream?.tags?.language);
    const isForced = Boolean(stream?.disposition?.forced);

    if (!isTextSubtitleCodec(codec)) {
      skipped.push({ index: stream?.index, codec, langCode, isForced, reason: 'non_text_codec' });
      continue;
    }
    if (!langCode || langCode === 'und') {
      if (untaggedPlanned >= maxUntagged) {
        skipped.push({ index: stream?.index, codec, langCode: null, isForced, reason: 'untagged_limit' });
        continue;
      }
      untaggedPlanned++;
      plans.push({ index: stream.index, codec, langCode: null, needsDetection: true, isForced });
      continue;
    }
    if (allowedLangs && !allowedLangs.has(langCode)) {
      skipped.push({ index: stream?.index, codec, langCode, isForced, reason: 'language_not_needed' });
      continue;
    }

    const key = `${langCode}:${isForced ? 'forced' : 'normal'}`;
    if (planned.has(key) || sidecarExists(langCode, isForced)) continue;

    planned.add(key);
    plans.push({ index: stream.index, codec, langCode, needsDetection: false, isForced });
  }

  return { plans, skipped };
};

const hasSidecarForLang = async (dir, base, langCode, isForced) => {
  const baseLower = base.toLowerCase();
  try {
    const entries = await fs.promises.readdir(dir);
    for (const entry of entries) {
      if (!SUBTITLE_EXTENSIONS.has(path.extname(entry).toLowerCase())) continue;
      if (!entry.toLowerCase().startsWith(baseLower)) continue;
      const meta = parseSubtitleMetadata(entry);
      if (meta.langCode === langCode && Boolean(meta.isForced) === Boolean(isForced)) return true;
    }
  } catch { /* ignore */ }
  return false;
};

const buildTargetPath = (dir, base, langCode, isForced) =>
  path.join(dir, `${base}.${langCode}${isForced ? '.forced' : ''}.srt`);

const cleanup = (filePath) =>
  fs.promises.unlink(filePath).catch(() => {});

const extractStreamToFile = async (videoPath, streamIndex, tmpPath) => {
  await execFileAsync('ffmpeg', [
    '-y', '-v', 'error',
    '-i', videoPath,
    '-map', `0:${streamIndex}`,
    '-c:s', 'srt',
    tmpPath
  ], { timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  return fs.promises.readFile(tmpPath, 'utf8');
};

/**
 * Extracts text-based embedded subtitle tracks from a video container into
 * sidecar `.lang.srt` files next to the video so they are used like any other
 * subtitle (and downloads/translations are skipped for those languages).
 *
 * Bitmap tracks (PGS/VobSub/DVB) or track extracts that fail language/content
 * validation are skipped without writing a sidecar, leaving the language
 * missing so the normal download flow takes over.
 */
const ensureEmbeddedSubtitlesExtracted = async (videoPath, options = {}) => {
  const result = { extracted: [], skipped: [] };
  if (!videoPath || typeof videoPath !== 'string') return result;

  const cacheKey = path.resolve(videoPath);
  if (inflight.has(cacheKey)) return inflight.get(cacheKey);

  const task = (async () => {
    let stat;
    try { stat = await fs.promises.stat(videoPath); } catch { return result; }
    if (!stat.isFile()) return result;

    const wantedLangs = options.wantedLangs instanceof Set ? options.wantedLangs : getWantedSubtitleLangs();

    const stamp = `${stat.mtimeMs}:${stat.size}`;
    let cacheEntry = probeCache.get(cacheKey);
    let streams;
    if (cacheEntry && cacheEntry.stamp === stamp) {
      streams = cacheEntry.streams;
    } else {
      try {
        streams = await probeSubtitleStreams(videoPath);
      } catch {
        streams = [];
      }
      if (probeCache.size >= MAX_PROBE_CACHE) {
        probeCache.delete(probeCache.keys().next().value);
      }
      cacheEntry = { stamp, streams, detected: new Map(), rejected: new Set(), untaggedTried: 0 };
      probeCache.set(cacheKey, cacheEntry);
    }

    if (!streams.length) return result;

    const { detected, rejected } = cacheEntry;

    // Apply cached content-based language detections to untagged streams.
    const prepared = [];
    for (const stream of streams) {
      const known = normalizeLanguageCode(stream?.tags?.language);
      if (known && known !== 'und') {
        prepared.push(stream);
        continue;
      }
      if (detected.has(stream?.index)) {
        const detectedLang = detected.get(stream.index);
        if (detectedLang === 'und') {
          result.skipped.push({
            index: stream?.index,
            codec: stream?.codec_name,
            langCode: null,
            isForced: Boolean(stream?.disposition?.forced),
            reason: 'language_undetected'
          });
          continue;
        }
        prepared.push({ ...stream, tags: { ...(stream.tags || {}), language: detectedLang } });
        continue;
      }
      prepared.push(stream);
    }

    const dir = path.dirname(videoPath);
    const base = path.parse(videoPath).name.replace(/\.+$/, '');

    const existingByKey = new Map();
    const checkSidecar = (langCode, isForced) => {
      const key = `${langCode}:${isForced ? 'forced' : 'normal'}`;
      return Boolean(existingByKey.get(key)) || rejected.has(key);
    };

    // Resolve existing sidecars once asynchronously, then keep a sync lookup
    // for the pure planning step.
    const entries = await fs.promises.readdir(dir).catch(() => []);
    const baseLower = base.toLowerCase();
    for (const entry of entries) {
      if (!SUBTITLE_EXTENSIONS.has(path.extname(entry).toLowerCase())) continue;
      if (!entry.toLowerCase().startsWith(baseLower)) continue;
      const meta = parseSubtitleMetadata(entry);
      const key = `${meta.langCode}:${meta.isForced ? 'forced' : 'normal'}`;
      existingByKey.set(key, true);
    }

    const maxUntagged = Math.max(0, MAX_UNTAGGED_CANDIDATES - cacheEntry.untaggedTried);
    const { plans, skipped } = planEmbeddedExtractions(prepared, checkSidecar, { allowedLangs: wantedLangs, maxUntagged });
    result.skipped.push(...skipped);

    for (const plan of plans) {
      if (plan.needsDetection) cacheEntry.untaggedTried++;

      const tmpPath = path.join(
        dir,
        `.${base}.${plan.needsDetection ? 'und' : plan.langCode}${plan.isForced ? '.forced' : ''}.embedded.${process.pid}.${Date.now()}.srt`
      );

      try {
        const content = await extractStreamToFile(videoPath, plan.index, tmpPath);

        const validation = validateSubtitleContent(content);
        if (!validation.valid || !validation.cueCount) {
          await cleanup(tmpPath);
          if (!plan.langCode) detected.set(plan.index, 'und');
          else rejected.add(`${plan.langCode}:${plan.isForced ? 'forced' : 'normal'}`);
          result.skipped.push({ ...plan, reason: 'invalid_subtitle_content' });
          continue;
        }

        let langCode = plan.langCode;
        if (!langCode) {
          const detection = detectSubtitleLanguage(content);
          if (!detection.langCode) {
            await cleanup(tmpPath);
            detected.set(plan.index, 'und');
            result.skipped.push({ ...plan, reason: 'language_undetected' });
            continue;
          }
          langCode = detection.langCode;
          detected.set(plan.index, langCode);
        }

        if (!wantedLangs.has(langCode)) {
          await cleanup(tmpPath);
          result.skipped.push({ ...plan, langCode, reason: 'language_not_needed' });
          continue;
        }

        const langCheck = validateSubtitleLanguage(content, langCode);
        if (!langCheck.ok) {
          await cleanup(tmpPath);
          rejected.add(`${langCode}:${plan.isForced ? 'forced' : 'normal'}`);
          console.warn('%s', safeLogValue(`[EmbeddedSubtitles] Skipped embedded ${langCode} track (${plan.codec}) in "${path.basename(videoPath)}": ${langCheck.reason}`).replace(/\n|\r/g, ''));
          result.skipped.push({ ...plan, langCode, reason: 'language_mismatch' });
          continue;
        }

        const targetPath = buildTargetPath(dir, base, langCode, plan.isForced);
        // Skip if a sidecar appeared concurrently (e.g. a parallel import).
        if (fs.existsSync(targetPath) || await hasSidecarForLang(dir, base, langCode, plan.isForced)) {
          await cleanup(tmpPath);
          continue;
        }

        await fs.promises.rename(tmpPath, targetPath);
        existingByKey.set(`${langCode}:${plan.isForced ? 'forced' : 'normal'}`, true);
        result.extracted.push({ ...plan, langCode, path: targetPath, cueCount: validation.cueCount });
        console.log('%s', safeLogValue(`[EmbeddedSubtitles] Extracted embedded ${langCode} subtitle (${plan.codec}) from "${path.basename(videoPath)}"`).replace(/\n|\r/g, ''));
      } catch (err) {
        // Transient extraction failures are not cached so the next run retries.
        await cleanup(tmpPath);
        result.skipped.push({ ...plan, reason: 'extract_failed' });
        console.warn('%s', safeLogValue(`[EmbeddedSubtitles] Failed to extract embedded ${plan.langCode || 'und'} track from "${path.basename(videoPath)}": ${err.message}`).replace(/\n|\r/g, ''));
      }
    }

    return result;
  })().finally(() => {
    inflight.delete(cacheKey);
  });

  inflight.set(cacheKey, task);
  return task;
};

module.exports = {
  ensureEmbeddedSubtitlesExtracted,
  planEmbeddedExtractions,
  getWantedSubtitleLangs,
  isTextSubtitleCodec,
  TEXT_SUBTITLE_CODECS,
  _clearProbeCache: () => probeCache.clear()
};
