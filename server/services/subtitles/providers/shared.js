const path = require('path');

/**
 * Retries an async provider request on transient failures (429, 5xx, network timeouts).
 */
async function withRetry(fn, { retries = 2, baseDelayMs = 800, label = 'SubtitleProvider' } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = err?.response?.status;
      const code = err?.code;
      const isTransient =
        status === 429 ||
        (status >= 500 && status < 600) ||
        code === 'ECONNABORTED' ||
        code === 'ETIMEDOUT' ||
        code === 'ECONNRESET' ||
        code === 'EAI_AGAIN';

      if (!isTransient || attempt >= retries) {
        throw err;
      }

      const retryAfterSec = parseInt(err?.response?.headers?.['retry-after'], 10);
      const delayMs = !isNaN(retryAfterSec) && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, 5000)
        : baseDelayMs * Math.pow(2, attempt);

      console.warn(`[${label}] Transient error (${status || code || err.message}), retrying in ${delayMs}ms (attempt ${attempt + 1}/${retries})`);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

const extractReleaseGroup = (name) => {
  if (!name) return null;
  const clean = String(name).replace(/\.(mkv|mp4|avi|srt|vtt|ass|ssa|sub)$/i, '').trim();
  const match = clean.match(/-([a-z0-9]{2,15})(?:\[.*?\])?$/i);
  if (!match) return null;
  const g = match[1].toLowerCase();
  if (['x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'aac', 'ac3', 'dts', '1080p', '720p', '2160p', '4k', 'web', 'dl', 'rip', 'bluray'].includes(g)) {
    return null;
  }
  return g;
};

const extractSignals = (text) => {
  const t = String(text || '').toLowerCase();
  let resolution = null;
  if (/\b(2160p|4k|uhd)\b/.test(t)) resolution = '2160p';
  else if (/\b1080p\b/.test(t)) resolution = '1080p';
  else if (/\b720p\b/.test(t)) resolution = '720p';

  let source = null;
  if (/\b(bluray|blu-ray|bdrip|brrip|remux)\b/.test(t)) source = 'bluray';
  else if (/\b(web-?dl|webdl)\b/.test(t)) source = 'webdl';
  else if (/\b(web-?rip|webrip)\b/.test(t)) source = 'webrip';
  else if (/\b(hdtv|pdtv)\b/.test(t)) source = 'hdtv';

  let codec = null;
  if (/\b(x265|h\.?265|hevc)\b/.test(t)) codec = 'x265';
  else if (/\b(x264|h\.?264|avc)\b/.test(t)) codec = 'x264';

  const isExtended = /\b(extended|director'?s\.?cut|unrated|imax|theatrical)\b/.test(t);
  const group = extractReleaseGroup(text);

  return { resolution, source, codec, isExtended, group };
};

/**
 * Computes a multi-signal confidence/quality score for a subtitle candidate against media metadata.
 *
 * @param {object} candidate - { release, downloads, fromTrusted, aiTranslated, machineTranslated, hearingImpaired }
 * @param {object} media - { scene_name, file_path, resolution, codec }
 * @returns {number}
 */
function scoreSubtitleCandidate(candidate, media = {}) {
  const relName = candidate?.release || candidate?.release_name || candidate?.name || '';
  const targetRef = (media.scene_name && !String(media.scene_name).startsWith('Unknown '))
    ? media.scene_name
    : (media.file_path ? path.basename(media.file_path, path.extname(media.file_path)) : '');

  let score = 0;

  if (relName && targetRef) {
    const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const rNorm = norm(relName);
    const tNorm = norm(targetRef);

    if (rNorm && tNorm) {
      if (rNorm === tNorm) {
        score += 100;
      } else if (rNorm.includes(tNorm) || tNorm.includes(rNorm)) {
        score += 85;
      } else {
        const rWords = new Set(rNorm.split(/\s+/));
        const tWords = new Set(tNorm.split(/\s+/));
        let overlap = 0;
        for (const w of rWords) {
          if (w.length > 1 && tWords.has(w)) overlap++;
        }
        const union = Math.max(rWords.size, tWords.size);
        if (union > 0) {
          score += Math.round((overlap / union) * 75);
        }
      }
    }

    const rSig = extractSignals(relName);
    const tSig = extractSignals(targetRef);

    if (rSig.group && tSig.group && rSig.group === tSig.group) score += 25;
    if (rSig.source && tSig.source) {
      score += rSig.source === tSig.source ? 15 : -5;
    }
    const targetRes = media.resolution || tSig.resolution;
    if (rSig.resolution && targetRes && rSig.resolution === String(targetRes).toLowerCase()) score += 10;
    const targetCodec = media.codec || tSig.codec;
    if (rSig.codec && targetCodec && rSig.codec === String(targetCodec).toLowerCase()) score += 5;
    if (rSig.isExtended !== tSig.isExtended && (rSig.isExtended || tSig.isExtended)) score -= 15;
  }

  if (candidate.fromTrusted) score += 12;
  if (candidate.aiTranslated || candidate.machineTranslated) score -= 35;
  if (candidate.hearingImpaired && !media.preferSdh) score -= 4;
  if (candidate.downloads > 0) score += Math.min(12, Math.log10(candidate.downloads + 1) * 3);

  return score;
}

module.exports = {
  withRetry,
  scoreSubtitleCandidate,
  extractSignals,
  extractReleaseGroup
};
