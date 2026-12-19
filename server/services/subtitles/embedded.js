const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const util = require('util');
const { safeLogValue } = require('../../utils/safeLog');
const { SUBTITLE_EXTENSIONS } = require('../../utils/fileUtils');
const { normalizeLanguageCode, parseSubtitleMetadata } = require('../../utils/languages');
const { validateSubtitleContent } = require('./parser');
const { validateSubtitleLanguage } = require('./languageCheck');

const execFileAsync = util.promisify(execFile);

// Text-based subtitle codecs that ffmpeg can convert to SRT.
const TEXT_SUBTITLE_CODECS = new Set([
  'subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'sami', 'realtext', 'microdvd'
]);

// Bitmap subtitle codecs (PGS, VobSub, DVB, ...) cannot be converted to text
// without OCR, so those tracks are skipped and normal downloading takes over.
const isTextSubtitleCodec = (codec) => TEXT_SUBTITLE_CODECS.has(String(codec || '').toLowerCase());

const probeCache = new Map();
const inflight = new Map();
const MAX_PROBE_CACHE = 500;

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
const planEmbeddedExtractions = (streams = [], sidecarExists = () => false) => {
  const plans = [];
  const skipped = [];
  const planned = new Set();

  for (const stream of streams) {
    const codec = String(stream?.codec_name || '').toLowerCase();
    const langCode = normalizeLanguageCode(stream?.tags?.language);
    const isForced = Boolean(stream?.disposition?.forced);

    if (!isTextSubtitleCodec(codec)) {
      skipped.push({ index: stream?.index, codec, langCode, isForced, reason: 'non_text_codec' });
      continue;
    }
    if (!langCode || langCode === 'und') {
      skipped.push({ index: stream?.index, codec, langCode, isForced, reason: 'unknown_language' });
      continue;
    }

    const key = `${langCode}:${isForced ? 'forced' : 'normal'}`;
    if (planned.has(key) || sidecarExists(langCode, isForced)) continue;

    planned.add(key);
    plans.push({ index: stream.index, codec, langCode, isForced });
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
const ensureEmbeddedSubtitlesExtracted = async (videoPath) => {
  const result = { extracted: [], skipped: [] };
  if (!videoPath || typeof videoPath !== 'string') return result;

  const cacheKey = path.resolve(videoPath);
  if (inflight.has(cacheKey)) return inflight.get(cacheKey);

  const task = (async () => {
    let stat;
    try { stat = await fs.promises.stat(videoPath); } catch { return result; }
    if (!stat.isFile()) return result;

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
      cacheEntry = { stamp, streams, handled: new Set() };
      probeCache.set(cacheKey, cacheEntry);
    }

    if (!streams.length) return result;

    const handled = cacheEntry.handled;

    const dir = path.dirname(videoPath);
    const base = path.parse(videoPath).name.replace(/\.+$/, '');

    const existingByKey = new Map();
    const checkSidecar = (langCode, isForced) => {
      const key = `${langCode}:${isForced ? 'forced' : 'normal'}`;
      return Boolean(existingByKey.get(key)) || handled.has(key);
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

    const { plans, skipped } = planEmbeddedExtractions(streams, checkSidecar);
    result.skipped.push(...skipped);

    for (const plan of plans) {
      const targetPath = buildTargetPath(dir, base, plan.langCode, plan.isForced);
      const tmpPath = path.join(dir, `.${base}.${plan.langCode}.embedded.${process.pid}.${Date.now()}.srt`);

      // Skip if a sidecar appeared concurrently (e.g. a parallel import).
      if (await hasSidecarForLang(dir, base, plan.langCode, plan.isForced)) continue;

      const planKey = `${plan.langCode}:${plan.isForced ? 'forced' : 'normal'}`;
      try {
        const content = await extractStreamToFile(videoPath, plan.index, tmpPath);

        const validation = validateSubtitleContent(content);
        if (!validation.valid || !validation.cueCount) {
          await cleanup(tmpPath);
          handled.add(planKey);
          result.skipped.push({ ...plan, reason: 'invalid_subtitle_content' });
          continue;
        }

        const langCheck = validateSubtitleLanguage(content, plan.langCode);
        if (!langCheck.ok) {
          await cleanup(tmpPath);
          handled.add(planKey);
          console.warn('%s', safeLogValue(`[EmbeddedSubtitles] Skipped embedded ${plan.langCode} track (${plan.codec}) in "${path.basename(videoPath)}": ${langCheck.reason}`).replace(/\n|\r/g, ''));
          result.skipped.push({ ...plan, reason: 'language_mismatch' });
          continue;
        }

        if (fs.existsSync(targetPath)) {
          await cleanup(tmpPath);
          handled.add(planKey);
          continue;
        }

        await fs.promises.rename(tmpPath, targetPath);
        handled.add(planKey);
        result.extracted.push({ ...plan, path: targetPath, cueCount: validation.cueCount });
        console.log('%s', safeLogValue(`[EmbeddedSubtitles] Extracted embedded ${plan.langCode} subtitle (${plan.codec}) from "${path.basename(videoPath)}"`).replace(/\n|\r/g, ''));
      } catch (err) {
        // Transient extraction failures are not cached so the next run retries.
        handled.delete(planKey);
        await cleanup(tmpPath);
        result.skipped.push({ ...plan, reason: 'extract_failed' });
        console.warn('%s', safeLogValue(`[EmbeddedSubtitles] Failed to extract embedded ${plan.langCode} track from "${path.basename(videoPath)}": ${err.message}`).replace(/\n|\r/g, ''));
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
  isTextSubtitleCodec,
  TEXT_SUBTITLE_CODECS,
  _clearProbeCache: () => probeCache.clear()
};
