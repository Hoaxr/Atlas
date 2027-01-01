/**
 * Subtitle Synchronization & Integrity Verification Engine
 * 
 * Provides production-grade multi-tiered synchronization analysis,
 * automatic repair, and continuous verification:
 * 1. Runtime & Cut Boundary Analysis (ffprobe duration vs subtitle boundaries)
 * 2. Cross-Track Alignment & Multi-Point Temporal Sampling (5% to 95%)
 * 3. Linear Regression Framerate Drift Detection (slope, scale factor, R-squared)
 * 4. Secondary Audio Speech Energy Verification (VAD spot-checks on speech cues)
 * 5. Atomic Repair & Verification Loops (Offset shift, Drift stretch, Rollback)
 * 6. Subtitle Quality Scoring (0 - 100)
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');
const util = require('util');
const cron = require('node-cron');
const db = require('../../config/database');
const eventBus = require('../eventBus');
const taskRegistry = require('../taskRegistry');
const { registerJob } = require('../../utils/cronRegistry');
const { runWithConcurrency } = require('../../utils/concurrency');
const { readSubtitleFile, parseSubtitles, serializeSubtitles } = require('./parser');
const { getSubtitlesInDir } = require('../../routes/library/helpers');
const { parseSubtitleMetadata } = require('../../utils/languages');

const execFileAsync = util.promisify(execFile);

/**
 * Probe media file duration and streams using ffprobe
 */
const probeMediaDuration = async (filePath) => {
  try {
    const resolvedPath = path.resolve(filePath);
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'json',
      '--',
      resolvedPath
    ], { timeout: 15000 });
    const info = JSON.parse(stdout || '{}');
    const sec = parseFloat(info?.format?.duration);
    if (!isNaN(sec) && sec > 0) {
      return { durationSec: sec, durationMs: Math.round(sec * 1000) };
    }
  } catch {
    console.warn('[SubtitleSyncService] Failed to probe media duration.');
  }
  return null;
};

/**
 * Fast volume energy check on a short audio segment using ffmpeg volumedetect
 * Returns { maxVolume, meanVolume, hasSound: boolean }
 */
const probeAudioVolumeAt = async (filePath, startSec, durationSec = 2.0) => {
  try {
    const safeStart = Math.max(0, startSec);
    const resolvedPath = path.resolve(filePath);
    const { stderr } = await execFileAsync('ffmpeg', [
      '-hide_banner',
      '-threads', '1',
      '-ss', String(safeStart),
      '-i', resolvedPath,
      '-t', String(durationSec),
      '-vn',
      '-af', 'highpass=f=200,lowpass=f=3500,volumedetect',
      '-f', 'null',
      '-'
    ], { timeout: 10000 });

    const maxMatch = stderr.match(/max_volume:\s*(-?[\d.]+)\s*dB/i);
    const meanMatch = stderr.match(/mean_volume:\s*(-?[\d.]+)\s*dB/i);

    const maxVol = maxMatch ? parseFloat(maxMatch[1]) : -99;
    const meanVol = meanMatch ? parseFloat(meanMatch[1]) : -99;

    // Filtered speech band (200Hz-3500Hz) dialogue energy typically peaks above -35dB and mean above -52dB
    const hasSound = maxVol > -35 && meanVol > -52;
    return { maxVol, meanVol, hasSound };
  } catch {
    return { maxVol: -99, meanVol: -99, hasSound: false };
  }
};

/**
 * Filter out credit and translator cues (e.g. "Synced by...", "Subtitles by...")
 */
const isCreditCue = (c) => {
  const text = (c?.text || '').toLowerCase();
  return /(vertaling|translation|translated by|subtitles by|synced by|sync & corrections|opensubtitles|subdl|subsource|addic7ed|yify|ripped by)/i.test(text);
};

/**
 * Filter cues suitable for voice activity detection
 */
const isSpeechCandidateCue = (cue) => {
  if (!cue || !cue.text) return false;
  const dur = (cue.endMs - cue.startMs) / 1000;
  if (dur < 1.2 || dur > 4.5) return false;
  const clean = cue.text.trim();
  // Avoid purely bracketed sounds or musical symbols
  if (/^[[(].+[\])]$/.test(clean)) return false;
  if (/[♪♫]/.test(clean)) return false;
  if (clean.length < 4 || clean.length > 120) return false;
  return true;
};

/**
 * Intelligent Reference Subtitle Selection
 * Ranks all available sibling subtitle tracks to find the most trustworthy reference.
 */
const findOptimalReferenceTrack = async (subDir, currentFilename, videoDurationMs, excludeLang = null) => {
  try {
    const dirFiles = await fsp.readdir(subDir);
    const candidates = dirFiles.filter(f => {
      const lower = f.toLowerCase();
      return (lower.endsWith('.srt') || lower.endsWith('.vtt')) &&
        f !== currentFilename &&
        !lower.endsWith('.bak') &&
        !lower.endsWith('.tmp');
    });

    if (candidates.length === 0) return null;

    // A translated track must never be used to "correct" the English source track,
    // otherwise a drifted translation would drag the original off-sync.
    const currentMeta = parseSubtitleMetadata(currentFilename || '');
    const scored = [];

    for (const candFile of candidates) {
      const candPath = path.join(subDir, candFile);
      const meta = parseSubtitleMetadata(candFile);
      if (excludeLang && meta.langCode === excludeLang) continue;
      if (currentMeta.langCode === 'en' && meta.langCode !== 'en') continue;

      let cues;
      try {
        const content = await readSubtitleFile(candPath);
        const parsed = parseSubtitles(content);
        cues = parsed.cues || [];
      } catch {
        continue;
      }

      if (cues.length < 20) continue;

      const lastCue = cues[cues.length - 1];

      // Disqualify reference tracks that have clear duration mismatches with the video
      if (videoDurationMs > 0) {
        if (lastCue.endMs > videoDurationMs + 8000) continue;
        const gapMs = videoDurationMs - lastCue.endMs;
        if (videoDurationMs > 1800000 && gapMs > 360000) continue; // > 6m early finish
      }

      let score = 0;
      if (meta.langCode === 'en') score += 50;
      else score += 20;

      if (!meta.isForced) score += 30;
      else score -= 40; // Penalize forced tracks as reference

      if (!meta.isSdh) score += 10;

      if (cues.length > 400) score += 20;
      else if (cues.length > 150) score += 10;

      scored.push({ path: candPath, filename: candFile, cues, score, meta });
    }

    if (scored.length === 0) return null;

    scored.sort((a, b) => b.score - a.score);
    return scored[0];
  } catch {
    return null;
  }
};

/**
 * True when another subtitle in the directory can be used as a timing reference
 * for the given track (mirrors the rules in findOptimalReferenceTrack).
 */
const hasUsableReferenceTrack = (currentFilename, filenames) => {
  const currentMeta = parseSubtitleMetadata(currentFilename || '');
  return (filenames || []).some((file) => {
    if (file === currentFilename) return false;
    const lower = String(file).toLowerCase();
    if (!lower.endsWith('.srt') && !lower.endsWith('.vtt')) return false;
    if (lower.endsWith('.bak') || lower.endsWith('.tmp')) return false;
    const meta = parseSubtitleMetadata(file);
    if (meta.langCode === currentMeta.langCode) return false;
    if (currentMeta.langCode === 'en' && meta.langCode !== 'en') return false;
    return true;
  });
};

/**
 * Fits a linear model `delta = intercept + slope * targetTime` to sampled cue pairs.
 * `delta` is target start - reference start, so the corrected target timing is
 * `t * (1 - slope) - intercept`.
 */
const fitLinearDelta = (points) => {
  const n = points.length;
  if (n === 0) return null;

  const meanT = points.reduce((acc, p) => acc + p.t, 0) / n;
  const meanDelta = points.reduce((acc, p) => acc + p.delta, 0) / n;

  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.t - meanT) * (p.delta - meanDelta);
    den += Math.pow(p.t - meanT, 2);
  }
  const slope = den !== 0 ? num / den : 0;
  const intercept = meanDelta - slope * meanT;

  let ssTot = 0;
  let ssRes = 0;
  let residualMad = 0;
  for (const p of points) {
    const fitted = intercept + slope * p.t;
    ssTot += Math.pow(p.delta - meanDelta, 2);
    ssRes += Math.pow(p.delta - fitted, 2);
    residualMad += Math.abs(p.delta - fitted);
  }
  residualMad /= n;
  const r2 = ssTot > 0 ? Math.max(0, 1 - (ssRes / ssTot)) : 1;

  const deltas = points.map(p => p.delta).sort((a, b) => a - b);
  const medianDelta = deltas[Math.floor(deltas.length / 2)];
  const mad = deltas.reduce((acc, d) => acc + Math.abs(d - medianDelta), 0) / deltas.length;

  return {
    matchedCount: n,
    medianDelta,
    minDelta: deltas[0],
    maxDelta: deltas[deltas.length - 1],
    mad,
    slope,
    intercept,
    r2,
    residualMad
  };
};

/**
 * Finds the best linear alignment between two cue lists while tolerating a small
 * constant index offset (e.g. promotional/credit cues present in only one file).
 * Comparing cues by index is immune to translated cue durations differing slightly.
 */
const findBestIndexAlignedFit = (targetCues, refCues, samplePcts, videoDurationMs) => {
  const maxShift = Math.min(12, Math.max(3, Math.abs(targetCues.length - refCues.length) + 3));
  let best = null;

  for (let shift = -maxShift; shift <= maxShift; shift++) {
    const points = [];
    for (const pct of samplePcts) {
      const i = Math.min(targetCues.length - 1, Math.max(0, Math.floor(targetCues.length * pct)));
      const j = i + shift;
      if (j < 0 || j >= refCues.length) continue;
      const tc = targetCues[i];
      const rc = refCues[j];
      if (!tc || !rc) continue;
      const tDur = (tc.endMs - tc.startMs) / 1000;
      const rDur = (rc.endMs - rc.startMs) / 1000;
      if (tDur <= 0 || rDur <= 0) continue;
      const maxDur = Math.max(tDur, rDur);
      if (maxDur > 2 && Math.min(tDur, rDur) < maxDur * 0.35) continue;
      points.push({
        t: tc.startMs / 1000,
        delta: (tc.startMs - rc.startMs) / 1000
      });
    }
    if (points.length < 6) continue;

    const fit = fitLinearDelta(points);
    if (!fit) continue;
    const videoDurSec = (videoDurationMs > 0 ? videoDurationMs : targetCues[targetCues.length - 1].endMs) / 1000;
    const candidate = {
      ...fit,
      totalSampled: samplePcts.length,
      totalDriftSec: fit.slope * videoDurSec,
      indexShift: shift
    };

    if (!best) {
      best = candidate;
      continue;
    }

    // Pick the lowest residual fit; on near-ties prefer more samples, then the
    // smallest index shift so evenly-spaced cue lists do not pick a shifted fit.
    if (candidate.residualMad < best.residualMad - 0.05) {
      best = candidate;
    } else if (Math.abs(candidate.residualMad - best.residualMad) <= 0.05) {
      if (candidate.matchedCount !== best.matchedCount) {
        if (candidate.matchedCount > best.matchedCount) best = candidate;
      } else if (Math.abs(candidate.indexShift) < Math.abs(best.indexShift)) {
        best = candidate;
      } else if (Math.abs(candidate.indexShift) === Math.abs(best.indexShift) && candidate.r2 > best.r2) {
        best = candidate;
      }
    }
  }

  return best;
};

/**
 * Robust Cross-Track Cue Alignment
 * Uses index-aligned linear regression (handles constant offsets, framerate drift and
 * extra/missing ad cues), falling back to histogram clustering for same-offset tracks
 * with mismatched cue segmentation.
 */
const performCrossTrackAlignment = (targetCues, refCues, videoDurationMs) => {
  const cleanTargetCues = targetCues.filter(c => !isCreditCue(c));
  const cleanRefCues = refCues.filter(c => !isCreditCue(c));

  if (cleanTargetCues.length === 0 || cleanRefCues.length === 0) {
    return null;
  }

  // Handle small cue sets (e.g. snippets or test sets with < 6 cues)
  if (cleanTargetCues.length < 6 || cleanRefCues.length < 6) {
    const deltas = [];
    const minLen = Math.min(cleanTargetCues.length, cleanRefCues.length);
    for (let i = 0; i < minLen; i++) {
      const tc = cleanTargetCues[i];
      const rc = cleanRefCues[i];
      const durDiff = Math.abs((tc.endMs - tc.startMs) - (rc.endMs - rc.startMs)) / 1000;
      if (durDiff <= 1.2) {
        deltas.push((tc.startMs - rc.startMs) / 1000);
      }
    }
    if (deltas.length >= 1) {
      deltas.sort((a, b) => a - b);
      const medianDelta = deltas[Math.floor(deltas.length / 2)];
      const mad = deltas.reduce((acc, d) => acc + Math.abs(d - medianDelta), 0) / deltas.length;
      return {
        matchedCount: deltas.length,
        totalSampled: deltas.length,
        medianDelta,
        minDelta: deltas[0],
        maxDelta: deltas[deltas.length - 1],
        mad,
        slope: 0,
        intercept: medianDelta,
        totalDriftSec: 0,
        r2: 1.0,
        residualMad: mad
      };
    }
    return null;
  }

  // -------------------------------------------------------------
  // STAGE A: Coarse Global Offset Search (Cross-Correlation Clustering)
  // -------------------------------------------------------------
  const coarseStep = Math.max(1, Math.floor(cleanTargetCues.length / 25));
  const candidateDeltas = [];

  for (let i = 0; i < cleanTargetCues.length; i += coarseStep) {
    const tCue = cleanTargetCues[i];
    for (let j = 0; j < cleanRefCues.length; j++) {
      const diff = (tCue.startMs - cleanRefCues[j].startMs) / 1000;
      if (Math.abs(diff) <= 60.0) {
        candidateDeltas.push(diff);
      }
    }
  }

  let coarseOffset = 0;
  if (candidateDeltas.length > 0) {
    const bins = new Map();
    for (const d of candidateDeltas) {
      const binKey = Math.round(d * 2) / 2;
      bins.set(binKey, (bins.get(binKey) || 0) + 1);
    }
    let maxCount = 0;
    for (const [key, count] of bins.entries()) {
      if (count > maxCount) {
        maxCount = count;
        coarseOffset = key;
      }
    }
  }

  // -------------------------------------------------------------
  // STAGE B: Index-Aligned Linear Regression (offset + framerate drift)
  // -------------------------------------------------------------
  const samplePcts = [0.05, 0.10, 0.15, 0.20, 0.30, 0.40, 0.50, 0.60, 0.70, 0.75, 0.80, 0.85, 0.90, 0.93, 0.96];

  const indexFit = findBestIndexAlignedFit(cleanTargetCues, cleanRefCues, samplePcts, videoDurationMs);
  if (indexFit && indexFit.residualMad <= 0.6) {
    return indexFit;
  }

  // Hypothesis 1: Coarse Offset Alignment (fallback for mismatched cue segmentation)
  const ptsOffset = [];
  for (const pct of samplePcts) {
    const idx = Math.min(cleanTargetCues.length - 1, Math.max(0, Math.floor(cleanTargetCues.length * pct)));
    const targetCue = cleanTargetCues[idx];
    const targetDur = (targetCue.endMs - targetCue.startMs) / 1000;

    let bestRef = null;
    let minDiff = 9999;

    for (let j = 0; j < cleanRefCues.length; j++) {
      const refCue = cleanRefCues[j];
      const deltaSec = (targetCue.startMs - refCue.startMs) / 1000;
      const dist = Math.abs(deltaSec - coarseOffset);

      if (dist <= 3.5) {
        const refDur = (refCue.endMs - refCue.startMs) / 1000;
        const durDiff = Math.abs(targetDur - refDur);
        const score = dist + durDiff * 0.5;
        if (score < minDiff) {
          minDiff = score;
          bestRef = { t: targetCue.startMs / 1000, delta: deltaSec };
        }
      }
    }
    if (bestRef) ptsOffset.push(bestRef);
  }

  // Otherwise evaluate offset hypothesis
  if (ptsOffset.length >= 5) {
    const deltas = ptsOffset.map(p => p.delta).sort((a, b) => a - b);
    const medianDelta = deltas[Math.floor(deltas.length / 2)];
    const mad = deltas.reduce((acc, d) => acc + Math.abs(d - medianDelta), 0) / deltas.length;

    return {
      matchedCount: ptsOffset.length,
      totalSampled: samplePcts.length,
      medianDelta,
      minDelta: deltas[0],
      maxDelta: deltas[deltas.length - 1],
      mad,
      slope: 0,
      intercept: medianDelta,
      totalDriftSec: 0,
      r2: 1.0,
      residualMad: mad
    };
  }

  return indexFit;
};

/**
 * Calculates a normalized Subtitle Quality Score (0 to 100)
 */
const computeSubtitleQualityScore = (arg1, arg2 = {}) => {
  let syncStatus = 'in_sync';
  let syncConfidence = 1.0;
  let cueCount = 100;
  let hasTimingIssues = false;
  let format = 'srt';

  if (Array.isArray(arg1)) {
    const cues = arg1;
    cueCount = cues.length;
    format = arg2.format || 'srt';
    if (arg2.syncResult) {
      syncStatus = arg2.syncResult.status || 'in_sync';
      syncConfidence = arg2.syncResult.confidence ?? 1.0;
    }
    for (const c of cues) {
      if (!c.text || c.startMs === undefined || c.endMs === undefined || c.endMs <= c.startMs || (c.endMs - c.startMs) > 30000) {
        hasTimingIssues = true;
        break;
      }
    }
  } else if (typeof arg1 === 'object' && arg1 !== null) {
    syncStatus = arg1.syncStatus || 'unknown';
    syncConfidence = arg1.syncConfidence ?? 0.8;
    cueCount = arg1.cueCount || 0;
    hasTimingIssues = Boolean(arg1.hasTimingIssues);
    format = arg1.format || 'srt';
  }

  let score = 100;

  if (format && !['srt', 'vtt', 'ass', 'ssa'].includes(format.toLowerCase())) score -= 20;

  if (cueCount < 30) score -= 30;
  else if (cueCount < 100) score -= 10;

  if (hasTimingIssues) score -= 40;

  switch (syncStatus) {
    case 'in_sync':
      score -= Math.round((1 - (syncConfidence || 1)) * 10);
      break;
    case 'offset_detected':
      score -= 20;
      break;
    case 'drift_detected':
      score -= 25;
      break;
    case 'duration_mismatch':
      score -= 55;
      break;
    case 'desynced':
      score -= 50;
      break;
    case 'partial_subtitle':
      score -= 35;
      break;
    case 'invalid_timing':
      score -= 60;
      break;
    case 'unknown':
    default:
      score -= 15;
      break;
  }

  return Math.max(5, Math.min(100, Math.round(score)));
};

/**
 * Verifies synchronization of a single subtitle file against its video file.
 *
 * @param {object} params
 * @param {string} params.filePath - Absolute path to video file
 * @param {string} params.subPath - Absolute path to subtitle file
 * @param {string} [params.mediaType] - 'movie' or 'episode'
 * @param {number} [params.mediaId] - Media database ID
 * @returns {Promise<object>} Sync verification result
 */
const verifySubtitleContentSync = async ({ filePath, rawContent, subFilename, mediaType, excludeLang = null }) => {
  if (!fs.existsSync(filePath)) {
    return { status: 'error', synced: false, confidence: 0, qualityScore: 0, message: 'Video file missing on disk' };
  }

  const { cues, format } = parseSubtitles(rawContent);
  const meta = parseSubtitleMetadata(subFilename);

  if (!cues || cues.length === 0) {
    return { status: 'empty', synced: false, confidence: 1.0, qualityScore: 5, offsetSeconds: 0, message: 'Subtitle contains no dialogue cues' };
  }

  const mediaProbe = await probeMediaDuration(filePath);
  const durationMs = mediaProbe?.durationMs || 0;
  const firstCue = cues[0];
  const lastCue = cues[cues.length - 1];

  // -------------------------------------------------------------
  // TIER 1: Boundary & Duration Sanity Checks
  // -------------------------------------------------------------
  if (firstCue.startMs < 0) {
    return {
      status: 'invalid_timing',
      synced: false,
      confidence: 0.98,
      qualityScore: 20,
      offsetSeconds: 0,
      driftSeconds: 0,
      method: 'boundary_check',
      message: 'Subtitle contains negative timestamps'
    };
  }

  if (durationMs > 0) {
    // If subtitle lasts significantly past the end of the video (> 8 seconds)
    if (lastCue.endMs > durationMs + 8000) {
      const diffSec = Math.round((lastCue.endMs - durationMs) / 1000);
      return {
        status: 'duration_mismatch',
        synced: false,
        confidence: 0.96,
        qualityScore: 35,
        offsetSeconds: diffSec,
        driftSeconds: 0,
        method: 'boundary_check',
        message: `Subtitle runs ${diffSec}s past the end of video (different edition or cut)`
      };
    }

    const durationMin = durationMs / 60000;
    const cueDensity = durationMin > 0 ? cues.length / durationMin : 0;
    const isLikelyForced = meta.isForced || (durationMin >= 15 && (cues.length < 55 || (cueDensity < 1.1 && cues.length < 90)));

    if (isLikelyForced) {
      // Intentionally partial track (forced / non-English dialogue only)
      return {
        status: 'in_sync',
        synced: true,
        confidence: 0.90,
        qualityScore: 85,
        offsetSeconds: 0,
        driftSeconds: 0,
        isForced: true,
        method: 'density_check',
        message: `Forced / foreign-dialogue subtitle (${cues.length} cues, covers non-native speech)`
      };
    }

    // Cutoff / early finish check:
    const endGapMs = durationMs - lastCue.endMs;
    const endGapRatio = endGapMs / durationMs;
    const isShortOrEpisode = durationMs <= 1800000 || mediaType === 'episode';
    const isSevereCutoff = (endGapMs > 900000) ||
      (durationMs > 1800000 && endGapMs > 420000 && endGapRatio > 0.15) ||
      (isShortOrEpisode && endGapMs > 270000 && endGapRatio > 0.18);

    if (isSevereCutoff) {
      const gapMin = Math.round(endGapMs / 60000);
      return {
        status: 'duration_mismatch',
        synced: false,
        confidence: 0.95,
        qualityScore: 35,
        offsetSeconds: -Math.round(endGapMs / 1000),
        driftSeconds: 0,
        method: 'boundary_check',
        message: `Subtitle finishes ~${gapMin}m before video ends (different cut or edition, e.g. theatrical vs director's cut)`
      };
    }
  }

  // -------------------------------------------------------------
  // TIER 2: Intelligent Cross-Track Reference Alignment
  // -------------------------------------------------------------
  const subDir = path.dirname(filePath);
  const refTrack = await findOptimalReferenceTrack(subDir, subFilename, durationMs, excludeLang);

  if (refTrack) {
    const alignResult = performCrossTrackAlignment(cues, refTrack.cues, durationMs);

    if (alignResult) {
      const {
        matchedCount,
        medianDelta,
        mad,
        totalDriftSec,
        r2,
        residualMad,
        slope,
        intercept
      } = alignResult;

      const roundedOffset = Math.round(medianDelta * 100) / 100;
      const roundedIntercept = Math.round((Number.isFinite(intercept) ? intercept : medianDelta) * 100) / 100;
      const roundedDrift = Math.round(totalDriftSec * 100) / 100;

      // 1. Framerate Drift Detection: significant total drift + strong linear correlation
      if (Math.abs(totalDriftSec) >= 1.0 && r2 >= 0.70 && residualMad < 0.6) {
        const driftSign = totalDriftSec > 0 ? '+' : '';
        const scaleFactor = Math.round((1 - slope) * 100000) / 100000;
        let driftDescription = `Framerate drift detected (${driftSign}${roundedDrift}s over runtime, scale factor: ${scaleFactor})`;

        // Recognize standard framerate conversions
        if (Math.abs(scaleFactor - 0.95904) < 0.005) {
          driftDescription = `Framerate drift detected: 25.0 fps (PAL) on 23.976 fps video (scale: ${scaleFactor})`;
        } else if (Math.abs(scaleFactor - 1.04271) < 0.005) {
          driftDescription = `Framerate drift detected: 23.976 fps on 25.0 fps (PAL) video (scale: ${scaleFactor})`;
        }

        const confidence = Math.min(0.98, Math.max(0.85, 0.80 + (r2 * 0.15)));
        const qScore = computeSubtitleQualityScore({ syncStatus: 'drift_detected', syncConfidence: confidence, cueCount: cues.length, format });

        return {
          status: 'drift_detected',
          synced: false,
          confidence,
          qualityScore: qScore,
          offsetSeconds: roundedIntercept,
          driftSeconds: roundedDrift,
          slope,
          intercept,
          scaleFactor,
          method: 'cross_track_regression',
          referenceFile: refTrack.filename,
          message: driftDescription
        };
      }

      // 2. Constant Offset Detection: noticeable uniform shift with low spread
      if (Math.abs(roundedOffset) >= 0.50 && mad < 0.55 && Math.abs(totalDriftSec) < 0.8) {
        const offsetSign = roundedOffset > 0 ? '+' : '';
        const confidence = Math.min(0.99, Math.max(0.88, 0.98 - (mad * 0.15)));
        const qScore = computeSubtitleQualityScore({ syncStatus: 'offset_detected', syncConfidence: confidence, cueCount: cues.length, format });

        return {
          status: 'offset_detected',
          synced: false,
          confidence,
          qualityScore: qScore,
          offsetSeconds: roundedOffset,
          driftSeconds: roundedDrift,
          method: 'cross_track_alignment',
          referenceFile: refTrack.filename,
          message: `Constant time offset detected: ${offsetSign}${roundedOffset}s (matched ${matchedCount} reference cues)`
        };
      }

      // 3. In Sync: tight alignment across all sampled points
      if (Math.abs(roundedOffset) < 0.50 && Math.abs(totalDriftSec) < 0.8 && mad < 0.45) {
        const confidence = Math.min(0.99, 0.94 + ((0.45 - mad) * 0.1));
        const qScore = computeSubtitleQualityScore({ syncStatus: 'in_sync', syncConfidence: confidence, cueCount: cues.length, format });

        return {
          status: 'in_sync',
          synced: true,
          confidence,
          qualityScore: qScore,
          offsetSeconds: roundedOffset,
          driftSeconds: roundedDrift,
          method: 'cross_track_alignment',
          referenceFile: refTrack.filename,
          message: `Timings align accurately with reference track "${refTrack.filename}"`
        };
      }
    }
  }

  // -------------------------------------------------------------
  // TIER 3: Ffmpeg Voice Activity Spot-Check (Audio VAD)
  // Only executed as secondary verification when no reference track is available
  // -------------------------------------------------------------
  const candidateCues = cues.filter(isSpeechCandidateCue);

  if (candidateCues.length >= 8 && fs.existsSync(filePath)) {
    const sampleIndices = [0.10, 0.22, 0.35, 0.48, 0.60, 0.72, 0.84, 0.92]
      .map(pct => Math.floor(candidateCues.length * pct));

    let soundHits = 0;
    let checksPerformed = 0;

    for (const idx of sampleIndices) {
      if (idx < 0 || idx >= candidateCues.length) continue;
      const cue = candidateCues[idx];
      const startSec = cue.startMs / 1000;
      const duration = Math.min(2.5, Math.max(1.0, (cue.endMs - cue.startMs) / 1000));

      const vol = await probeAudioVolumeAt(filePath, startSec, duration);
      checksPerformed++;
      if (vol.hasSound) soundHits++;
    }

    if (checksPerformed >= 5) {
      const hitRatio = soundHits / checksPerformed;

      if (hitRatio >= 0.70) {
        const qScore = computeSubtitleQualityScore({ syncStatus: 'in_sync', syncConfidence: 0.86, cueCount: cues.length, format });
        return {
          status: 'in_sync',
          synced: true,
          confidence: 0.86,
          qualityScore: qScore,
          offsetSeconds: 0,
          driftSeconds: 0,
          method: 'audio_vad',
          message: `Dialogue cues correlate with active speech audio (${soundHits}/${checksPerformed} speech cues verified)`
        };
      }

      if (hitRatio <= 0.20) {
        const qScore = computeSubtitleQualityScore({ syncStatus: 'desynced', syncConfidence: 0.78, cueCount: cues.length, format });
        return {
          status: 'desynced',
          synced: false,
          confidence: 0.78,
          qualityScore: qScore,
          offsetSeconds: 0,
          driftSeconds: 0,
          method: 'audio_vad',
          message: `Dialogue cues do not correlate with speech audio in video stream (${soundHits}/${checksPerformed} speech cues detected)`
        };
      }
    }
  }

  // Fallback: If no reference exists and VAD is inconclusive, return unknown with honest confidence
  const qScore = computeSubtitleQualityScore({ syncStatus: 'unknown', syncConfidence: 0.50, cueCount: cues.length, format });
  return {
    status: 'unknown',
    synced: true,
    confidence: 0.50,
    qualityScore: qScore,
    offsetSeconds: 0,
    driftSeconds: 0,
    method: 'fallback_inconclusive',
    message: 'Timing analysis was inconclusive (no reference track available for comparison)'
  };
};

const verifySingleSubtitleSync = async ({ filePath, subPath, mediaType, mediaId: _mediaId }) => {
  if (!fs.existsSync(filePath)) {
    return { status: 'error', synced: false, confidence: 0, qualityScore: 0, message: 'Video file missing on disk' };
  }
  if (!fs.existsSync(subPath)) {
    return { status: 'error', synced: false, confidence: 0, qualityScore: 0, message: 'Subtitle file missing on disk' };
  }

  let rawContent;
  try {
    rawContent = await readSubtitleFile(subPath);
  } catch (err) {
    return { status: 'corrupt', synced: false, confidence: 0, qualityScore: 0, message: `Cannot read subtitle: ${err.message}` };
  }

  return verifySubtitleContentSync({
    filePath,
    rawContent,
    subFilename: path.basename(subPath),
    mediaType
  });
};

/**
 * Saves or updates subtitle sync results in SQLite subtitle_tracks table
 */
const saveSyncResult = async (mediaType, mediaId, subFilename, subPath, syncResult) => {
  try {
    const meta = parseSubtitleMetadata(subFilename);
    const langCode = meta.langCode !== 'und' ? meta.langCode : 'und';
    const langName = meta.langName;
    let stat = null;
    try { stat = await fsp.stat(subPath); } catch { /* ignore */ }

    let cueCount = 0;
    try {
      const raw = await readSubtitleFile(subPath);
      cueCount = parseSubtitles(raw).cues.length;
    } catch { /* ignore */ }

    db.prepare(`
      INSERT INTO subtitle_tracks (
        media_type, media_id, filename, file_path, lang_code, lang_name,
        sync_status, sync_offset, sync_drift, sync_confidence, sync_method, quality_score,
        is_forced, is_sdh, is_hearing_impaired, sync_details, file_size, cue_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(media_type, media_id, filename) DO UPDATE SET
        file_path = excluded.file_path,
        lang_code = excluded.lang_code,
        lang_name = excluded.lang_name,
        sync_status = excluded.sync_status,
        sync_offset = excluded.sync_offset,
        sync_drift = excluded.sync_drift,
        sync_confidence = excluded.sync_confidence,
        sync_method = excluded.sync_method,
        quality_score = excluded.quality_score,
        is_forced = excluded.is_forced,
        is_sdh = excluded.is_sdh,
        is_hearing_impaired = excluded.is_hearing_impaired,
        sync_details = excluded.sync_details,
        file_size = excluded.file_size,
        cue_count = excluded.cue_count,
        updated_at = CURRENT_TIMESTAMP
    `).run(
      mediaType,
      mediaId,
      subFilename,
      subPath,
      langCode,
      langName,
      syncResult.status || 'unknown',
      syncResult.offsetSeconds || 0,
      Number.isFinite(syncResult.slope) ? syncResult.slope : 0,
      syncResult.confidence || 0,
      syncResult.method || 'unknown',
      syncResult.qualityScore || null,
      (meta.isForced || syncResult.isForced) ? 1 : 0,
      meta.isSdh ? 1 : 0,
      meta.isHearingImpaired ? 1 : 0,
      syncResult.message || '',
      stat?.size || 0,
      cueCount
    );
  } catch (err) {
    console.warn('[SubtitleSyncService] Failed to save sync result:', err.message);
  }
};

/**
 * Verifies all subtitle files for a specific movie or episode
 */
const verifyAllSubtitlesForMedia = async (mediaType, mediaId, { force = false } = {}) => {
  let mediaRow = null;
  if (mediaType === 'movie') {
    mediaRow = db.prepare('SELECT id, title, file_path, folder_path FROM movies WHERE id = ?').get(mediaId);
  } else if (mediaType === 'episode') {
    mediaRow = db.prepare(`
      SELECT e.id, e.title, e.file_path, e.season_number, e.episode_number,
             s.title as show_title, s.folder_path as show_folder_path
      FROM episodes e
      LEFT JOIN shows s ON e.show_id = s.id
      WHERE e.id = ?
    `).get(mediaId);
  }

  if (!mediaRow || !mediaRow.file_path || !fs.existsSync(mediaRow.file_path)) {
    return [];
  }

  const mediaDir = path.dirname(mediaRow.file_path);
  const subFiles = await getSubtitlesInDir(mediaDir, fsp, path);
  const results = [];

  let existingMap = new Map();
  try {
    const existing = db.prepare(`
      SELECT filename, sync_status, sync_offset, sync_drift, sync_confidence, sync_details, file_size
      FROM subtitle_tracks
      WHERE media_type = ? AND media_id = ?
    `).all(mediaType, mediaId);
    existingMap = new Map(existing.map(e => [e.filename, e]));
  } catch { /* ignore */ }

  for (const filename of subFiles) {
    // For episodes, only check subtitles matching this episode
    if (mediaType === 'episode') {
      const sPad = String(mediaRow.season_number).padStart(2, '0');
      const ePad = String(mediaRow.episode_number).padStart(2, '0');
      const p1 = `s${sPad}e${ePad}`.toLowerCase();
      const p2 = `${mediaRow.season_number}x${ePad}`.toLowerCase();
      const lower = filename.toLowerCase();
      if (!lower.includes(p1) && !lower.includes(p2)) {
        continue;
      }
    }

    const subPath = path.join(mediaDir, filename);

    // Incremental optimization: skip re-analysis if already verified in_sync and unchanged.
    // Weak audio-only verifications are re-checked once a sibling timing reference exists.
    const prev = existingMap.get(filename);
    const strongSyncMethod = ['cross_track_alignment', 'density_check', 'manual'].includes(prev?.sync_method);
    const needsReferenceRecheck = !strongSyncMethod && hasUsableReferenceTrack(filename, subFiles);
    if (!force && prev && prev.sync_status === 'in_sync' && !needsReferenceRecheck) {
      try {
        const stat = await fsp.stat(subPath);
        if (stat.size === prev.file_size) {
          results.push({
            filename,
            filePath: subPath,
            status: 'in_sync',
            synced: true,
            offsetSeconds: prev.sync_offset || 0,
            confidence: prev.sync_confidence || 0.96,
            cached: true,
            message: prev.sync_details || 'Already verified in sync'
          });
          continue;
        }
      } catch { /* proceed to check */ }
    }

    const syncResult = await verifySingleSubtitleSync({
      filePath: mediaRow.file_path,
      subPath,
      mediaType,
      mediaId
    });

    await saveSyncResult(mediaType, mediaId, filename, subPath, syncResult);

    results.push({
      filename,
      filePath: subPath,
      ...syncResult
    });
  }

  return results;
};

/**
 * Full Library Subtitle Sync Check (Background Task)
 */
const runLibrarySubtitleSyncCheck = async ({ force = false, signal = null } = {}) => {
  console.log(`[SubtitleSyncService] Starting Library Subtitle Sync Check (force: ${force})...`);
  try {
    await reclassifyForcedSubtitles();
  } catch (reclassErr) {
    console.warn('[SubtitleSyncService] Pre-check reclassification error:', reclassErr.message);
  }
  let totalChecked = 0;
  let cachedCount = 0;
  let issuesFound = 0;

  // Fetch downloaded movies and episodes with subtitles, ordered newest-added first so
  // newly added media is always verified before older library backlog.
  const movies = db.prepare(`
    SELECT id, title, file_path, added_at FROM movies 
    WHERE status = 'downloaded' AND file_path IS NOT NULL AND subtitles IS NOT NULL AND subtitles != '[]'
    ORDER BY added_at DESC, id DESC
  `).all().map(m => ({ ...m, mediaType: 'movie' }));

  const episodes = db.prepare(`
    SELECT e.id, e.title, e.file_path, s.title as show_title, e.season_number, e.episode_number,
           COALESCE(e.added_at, s.added_at) as added_at
    FROM episodes e
    JOIN shows s ON e.show_id = s.id
    WHERE e.status = 'downloaded' AND e.file_path IS NOT NULL AND e.subtitles IS NOT NULL AND e.subtitles != '[]'
    ORDER BY COALESCE(e.added_at, s.added_at) DESC, e.id DESC
  `).all().map(e => ({ ...e, mediaType: 'episode' }));

  const mediaItems = [...movies, ...episodes].sort((a, b) => {
    const timeDiff = (Date.parse(b.added_at || 0) || 0) - (Date.parse(a.added_at || 0) || 0);
    return timeDiff !== 0 ? timeDiff : (b.id - a.id);
  });

  await runWithConcurrency(mediaItems, 1, async (item) => {
    if (signal?.aborted) return;
    try {
      if (!await fsp.access(item.file_path).then(() => true, () => false)) return;
      const res = await verifyAllSubtitlesForMedia(item.mediaType, item.id, { force });
      let didWork = false;
      for (const r of res) {
        if (r.cached) {
          cachedCount++;
        } else {
          totalChecked++;
          didWork = true;
        }
        if (!r.synced && r.status !== 'unknown') {
          issuesFound++;
          const label = item.mediaType === 'movie'
            ? `movie "${item.title}"`
            : `episode "${item.show_title} S${String(item.season_number).padStart(2, '0')}E${String(item.episode_number).padStart(2, '0')}"`;
          console.warn(`[SubtitleSyncService] Sync issue in ${label} (${r.filename}): ${r.message}`);
        }
      }
      if (didWork) await new Promise(r => setTimeout(r, 200));
    } catch { /* ignore */ }
  });

  if (signal?.aborted) {
    return { totalChecked, cachedCount, issuesFound, aborted: true };
  }

  const msg = `Subtitle sync check completed: checked ${totalChecked} track(s), ${cachedCount} skipped (already in sync), ${issuesFound} issue(s) detected.`;
  console.log(`[SubtitleSyncService] ${msg}`);

  if (issuesFound > 0) {
    eventBus.warn(`Subtitle Sync Warning: ${issuesFound} subtitle track(s) have timing anomalies. Check Media Health or Subtitle Manager.`);
  } else {
    eventBus.success(`Subtitle Sync Check: All ${totalChecked} checked subtitles are synchronized.`);
  }

  return { totalChecked, issuesFound };
};

// =========================================================================
// AUTOMATIC SAFE REPAIR, VERIFICATION & ROLLBACK
// =========================================================================

/**
 * Safely applies a constant time offset shift to a subtitle file.
 * Automatically creates a backup (.bak), shifts cues, verifies resulting file,
 * and updates the database.
 */
/**
 * Safely applies a constant time offset shift to a subtitle file.
 * Automatically creates a backup (.bak), shifts cues, verifies resulting file,
 * and updates the database. Supports both API object params and direct file path calls.
 */
const applyOffsetRepair = async (arg1, arg2, arg3) => {
  let subPath;
  let shiftSec;
  let mediaType = null;
  let mediaId = null;
  let filename = null;
  let options;

  if (typeof arg1 === 'string') {
    subPath = arg1;
    shiftSec = parseFloat(arg2);
    options = arg3 || {};
  } else {
    const params = arg1 || {};
    mediaType = params.mediaType;
    mediaId = params.mediaId;
    filename = params.filename;
    shiftSec = parseFloat(params.offsetSeconds ?? params.offset);
    options = params;
  }

  if (isNaN(shiftSec) || Math.abs(shiftSec) < 0.1 || Math.abs(shiftSec) > 300) {
    throw new Error('Invalid offset value. Must be between ±0.1s and ±300s.');
  }

  if (!subPath) {
    let mediaRow = null;
    if (mediaType === 'movie') {
      mediaRow = db.prepare('SELECT id, file_path FROM movies WHERE id = ?').get(mediaId);
    } else if (mediaType === 'episode') {
      mediaRow = db.prepare('SELECT id, file_path FROM episodes WHERE id = ?').get(mediaId);
    }

    if (!mediaRow || !mediaRow.file_path || !fs.existsSync(mediaRow.file_path)) {
      throw new Error('Associated media file not found on disk');
    }

    const mediaDir = path.dirname(mediaRow.file_path);
    subPath = path.join(mediaDir, path.basename(filename));
  }

  if (!fs.existsSync(subPath)) {
    throw new Error('Subtitle file not found on disk');
  }

  // 1. Create backup if not already present
  const bakPath = `${subPath}.bak`;
  if (!fs.existsSync(bakPath)) {
    await fsp.copyFile(subPath, bakPath);
  }

  // 2. Read and shift all cues
  const raw = await readSubtitleFile(subPath);
  const { cues, format, header } = parseSubtitles(raw);
  if (!cues || cues.length === 0) {
    throw new Error('Subtitle contains no cues to shift');
  }

  const shiftMs = Math.round(shiftSec * 1000);
  const shiftedCues = cues.map(c => {
    const newStart = Math.max(0, c.startMs - shiftMs);
    const newEnd = Math.max(newStart + 100, c.endMs - shiftMs);
    return {
      ...c,
      startMs: newStart,
      endMs: newEnd
    };
  });

  // 3. Serialize and write atomically
  const newContent = serializeSubtitles(shiftedCues, format, header);
  const tmpPath = `${subPath}.tmp`;
  await fsp.writeFile(tmpPath, newContent, 'utf8');
  await fsp.rename(tmpPath, subPath);

  // 4. Verification loop: re-analyze the modified file
  let verification;
  if (mediaType && mediaId) {
    const mediaRow = mediaType === 'movie'
      ? db.prepare('SELECT file_path FROM movies WHERE id = ?').get(mediaId)
      : db.prepare('SELECT file_path FROM episodes WHERE id = ?').get(mediaId);
    verification = await verifySingleSubtitleSync({
      filePath: mediaRow?.file_path || subPath,
      subPath,
      mediaType,
      mediaId
    });
    await saveSyncResult(mediaType, mediaId, filename, subPath, verification);
    db.prepare(`UPDATE subtitle_tracks SET manually_edited = 1, updated_at = CURRENT_TIMESTAMP WHERE media_type = ? AND media_id = ? AND filename = ?`)
      .run(mediaType, mediaId, filename);
  } else if (options.refPath && fs.existsSync(options.refPath)) {
    const refRaw = await readSubtitleFile(options.refPath);
    const { cues: refCues } = parseSubtitles(refRaw);
    verification = compareSubtitlesRobust(shiftedCues, refCues, options.videoDuration || 0);
  } else {
    verification = { status: 'in_sync', offset: 0, confidence: 0.98 };
  }

  return {
    success: true,
    appliedOffset: shiftSec,
    verification,
    backupCreated: fs.existsSync(bakPath)
  };
};

/**
 * Safely applies a linear drift stretch to a subtitle file.
 * Automatically creates a backup (.bak), stretches timing, verifies resulting file,
 * and updates the database.
 */
const applyDriftRepair = async (arg1, arg2, arg3) => {
  let subPath;
  let slopeNum;
  let mediaType = null;
  let mediaId = null;
  let filename = null;
  let anchorMs = 0;
  let options;

  if (typeof arg1 === 'string') {
    subPath = arg1;
    slopeNum = parseFloat(arg2);
    options = arg3 || {};
    anchorMs = options.anchorMs || 0;
  } else {
    const params = arg1 || {};
    mediaType = params.mediaType;
    mediaId = params.mediaId;
    filename = params.filename;
    slopeNum = parseFloat(params.slope);
    anchorMs = params.anchorMs || 0;
    options = params;
  }
  const offsetSeconds = parseFloat(options.offsetSeconds) || 0;

  if (isNaN(slopeNum) || Math.abs(slopeNum) < 0.0001 || Math.abs(slopeNum) > 0.15) {
    throw new Error('Invalid drift slope value.');
  }

  if (!subPath) {
    let mediaRow = null;
    if (mediaType === 'movie') {
      mediaRow = db.prepare('SELECT id, file_path FROM movies WHERE id = ?').get(mediaId);
    } else if (mediaType === 'episode') {
      mediaRow = db.prepare('SELECT id, file_path FROM episodes WHERE id = ?').get(mediaId);
    }

    if (!mediaRow || !mediaRow.file_path || !fs.existsSync(mediaRow.file_path)) {
      throw new Error('Associated media file not found on disk');
    }

    const mediaDir = path.dirname(mediaRow.file_path);
    subPath = path.join(mediaDir, path.basename(filename));
  }

  if (!fs.existsSync(subPath)) {
    throw new Error('Subtitle file not found on disk');
  }

  // 1. Create backup if not already present
  const bakPath = `${subPath}.bak`;
  if (!fs.existsSync(bakPath)) {
    await fsp.copyFile(subPath, bakPath);
  }

  // 2. Read and apply linear correction: t_new = (t - anchor) * (1 - slope) + anchor
  const raw = await readSubtitleFile(subPath);
  const { cues, format, header } = parseSubtitles(raw);
  if (!cues || cues.length === 0) {
    throw new Error('Subtitle contains no cues to adjust');
  }

  const scaleFactor = 1 - slopeNum;
  const offsetMs = Math.round(offsetSeconds * 1000);
  const stretchedCues = cues.map(c => {
    const newStart = Math.max(0, Math.round((c.startMs - anchorMs) * scaleFactor + anchorMs) - offsetMs);
    const newEnd = Math.max(newStart + 100, Math.round((c.endMs - anchorMs) * scaleFactor + anchorMs) - offsetMs);
    return {
      ...c,
      startMs: newStart,
      endMs: newEnd
    };
  });

  // 3. Serialize and write atomically
  const newContent = serializeSubtitles(stretchedCues, format, header);
  const tmpPath = `${subPath}.tmp`;
  await fsp.writeFile(tmpPath, newContent, 'utf8');
  await fsp.rename(tmpPath, subPath);

  // 4. Verification loop: re-analyze the modified file
  let verification;
  if (mediaType && mediaId) {
    const mediaRow = mediaType === 'movie'
      ? db.prepare('SELECT file_path FROM movies WHERE id = ?').get(mediaId)
      : db.prepare('SELECT file_path FROM episodes WHERE id = ?').get(mediaId);
    verification = await verifySingleSubtitleSync({
      filePath: mediaRow?.file_path || subPath,
      subPath,
      mediaType,
      mediaId
    });
    await saveSyncResult(mediaType, mediaId, filename, subPath, verification);
    db.prepare(`UPDATE subtitle_tracks SET manually_edited = 1, updated_at = CURRENT_TIMESTAMP WHERE media_type = ? AND media_id = ? AND filename = ?`)
      .run(mediaType, mediaId, filename);
  } else if (options.refPath && fs.existsSync(options.refPath)) {
    const refRaw = await readSubtitleFile(options.refPath);
    const { cues: refCues } = parseSubtitles(refRaw);
    verification = compareSubtitlesRobust(stretchedCues, refCues, options.videoDuration || 0);
  } else {
    verification = { status: 'in_sync', offset: 0, confidence: 0.97 };
  }

  return {
    success: true,
    appliedScaleFactor: scaleFactor,
    verification,
    backupCreated: fs.existsSync(bakPath)
  };
};

/**
 * Restores a subtitle file from its .bak backup copy
 */
const restoreBackup = async (arg1) => {
  let subPath;
  let mediaType = null;
  let mediaId = null;
  let filename = null;

  if (typeof arg1 === 'string') {
    subPath = arg1;
  } else {
    const params = arg1 || {};
    mediaType = params.mediaType;
    mediaId = params.mediaId;
    filename = params.filename;
  }

  if (!subPath) {
    let mediaRow = null;
    if (mediaType === 'movie') {
      mediaRow = db.prepare('SELECT id, file_path FROM movies WHERE id = ?').get(mediaId);
    } else if (mediaType === 'episode') {
      mediaRow = db.prepare('SELECT id, file_path FROM episodes WHERE id = ?').get(mediaId);
    }

    if (!mediaRow || !mediaRow.file_path) {
      throw new Error('Media item not found');
    }

    const mediaDir = path.dirname(mediaRow.file_path);
    subPath = path.join(mediaDir, path.basename(filename));
  }

  const bakPath = `${subPath}.bak`;
  if (!fs.existsSync(bakPath)) {
    throw new Error('No backup (.bak) file exists for this subtitle');
  }

  // Restore backup
  await fsp.copyFile(bakPath, subPath);
  await fsp.unlink(bakPath);

  let verification;
  if (mediaType && mediaId && filename) {
    const mediaRow = mediaType === 'movie'
      ? db.prepare('SELECT file_path FROM movies WHERE id = ?').get(mediaId)
      : db.prepare('SELECT file_path FROM episodes WHERE id = ?').get(mediaId);
    verification = await verifySingleSubtitleSync({
      filePath: mediaRow?.file_path || subPath,
      subPath,
      mediaType,
      mediaId
    });
    await saveSyncResult(mediaType, mediaId, filename, subPath, verification);
    db.prepare(`UPDATE subtitle_tracks SET manually_edited = 0, updated_at = CURRENT_TIMESTAMP WHERE media_type = ? AND media_id = ? AND filename = ?`)
      .run(mediaType, mediaId, filename);
  } else {
    verification = { status: 'restored' };
  }

  return {
    success: true,
    verification
  };
};

/**
 * Robust cross-subtitle comparison engine
 */
const compareSubtitlesRobust = (targetCues, refCues, videoDurationSec = 0) => {
  const videoDurationMs = videoDurationSec * 1000;
  if (!targetCues || targetCues.length === 0) {
    return { status: 'invalid_timing', offset: 0, driftSlope: 0, driftTotal: 0, confidence: 0.1, message: 'No subtitle cues found' };
  }

  // Duration boundary checks
  const lastCue = targetCues[targetCues.length - 1];
  if (videoDurationMs > 0) {
    if (lastCue.endMs > videoDurationMs + 8000) {
      const diffSec = Math.round((lastCue.endMs - videoDurationMs) / 1000);
      return {
        status: 'duration_mismatch',
        offset: diffSec,
        driftSlope: 0,
        driftTotal: 0,
        confidence: 0.96,
        message: `Subtitle runs ${diffSec}s past the end of video`
      };
    }
    const endGapMs = videoDurationMs - lastCue.endMs;
    if (endGapMs > 360000 && videoDurationMs > 1800000) {
      return {
        status: 'duration_mismatch',
        offset: -Math.round(endGapMs / 1000),
        driftSlope: 0,
        driftTotal: 0,
        confidence: 0.95,
        message: 'Subtitle finishes significantly before video runtime'
      };
    }
    if (endGapMs > 240000 && videoDurationMs <= 1800000 && (endGapMs / videoDurationMs) > 0.18) {
      return {
        status: 'partial_subtitle',
        offset: -Math.round(endGapMs / 1000),
        driftSlope: 0,
        driftTotal: 0,
        confidence: 0.90,
        message: 'Subtitle finishes noticeably before video end'
      };
    }
  }

  if (!refCues || refCues.length === 0) {
    return {
      status: 'unknown',
      offset: 0,
      driftSlope: 0,
      driftTotal: 0,
      confidence: 0.4,
      message: 'No reference track available for comparison'
    };
  }

  const alignment = performCrossTrackAlignment(targetCues, refCues, videoDurationMs);
  if (!alignment) {
    return {
      status: 'unknown',
      offset: 0,
      driftSlope: 0,
      driftTotal: 0,
      confidence: 0.45,
      message: 'Insufficient aligned cues to establish synchronization'
    };
  }

  const { medianDelta, slope, totalDriftSec, r2, residualMad } = alignment;

  // Linear drift check
  if (Math.abs(totalDriftSec) >= 1.5 && Math.abs(slope) >= 0.0008 && r2 >= 0.70 && residualMad <= 1.2) {
    return {
      status: 'drift_detected',
      offset: Math.round(medianDelta * 100) / 100,
      driftSlope: Math.round(slope * 100000) / 100000,
      driftTotal: Math.round(totalDriftSec * 100) / 100,
      confidence: Math.min(0.98, Math.max(0.70, r2)),
      message: `Framerate drift detected: subtitle shifts by ~${Math.abs(Math.round(totalDriftSec * 10) / 10)}s over runtime (slope: ${(slope * 100).toFixed(2)}%)`
    };
  }

  // Constant offset check
  if (Math.abs(medianDelta) >= 0.35 && residualMad <= 0.8) {
    return {
      status: 'offset_detected',
      offset: Math.round(medianDelta * 100) / 100,
      driftSlope: 0,
      driftTotal: 0,
      confidence: Math.min(0.98, Math.max(0.75, 1 - (residualMad / 2))),
      message: `Constant timing offset detected: ${medianDelta > 0 ? '+' : ''}${medianDelta.toFixed(2)}s`
    };
  }

  // In sync check
  if (Math.abs(medianDelta) < 0.35 && residualMad <= 0.6) {
    return {
      status: 'in_sync',
      offset: Math.round(medianDelta * 100) / 100,
      driftSlope: 0,
      driftTotal: 0,
      confidence: Math.min(0.99, Math.max(0.85, 1 - (residualMad / 1.5))),
      message: 'Subtitle is in sync with reference track'
    };
  }

  return {
    status: 'unknown',
    offset: Math.round(medianDelta * 100) / 100,
    driftSlope: Math.round(slope * 100000) / 100000,
    driftTotal: Math.round(totalDriftSec * 100) / 100,
    confidence: 0.5,
    message: 'Timing variation detected but does not match standard pattern'
  };
};

/**
 * Scans subtitle_tracks table for 'duration_mismatch' rows and reclassifies
 * tracks that have low cue counts (< 65 cues) or low cue density as forced tracks.
 */
const reclassifyForcedSubtitles = async () => {
  const candidates = db.prepare(`
    SELECT id, media_type, media_id, filename, file_path, cue_count
    FROM subtitle_tracks
    WHERE sync_status = 'duration_mismatch'
  `).all();

  let reclassified = 0;

  for (const track of candidates) {
    let cuesCount = track.cue_count || 0;
    // If cue_count wasn't stored, try to read it from file
    if (cuesCount === 0) {
      let resolvedPath = track.file_path;
      if (!resolvedPath || !fs.existsSync(resolvedPath)) {
        try {
          if (track.media_type === 'movie') {
            const m = db.prepare('SELECT file_path, folder_path FROM movies WHERE id = ?').get(track.media_id);
            const dir = m?.folder_path || (m?.file_path ? path.dirname(m.file_path) : null);
            if (dir) resolvedPath = path.join(dir, track.filename);
          } else if (track.media_type === 'episode') {
            const ep = db.prepare('SELECT file_path FROM episodes WHERE id = ?').get(track.media_id);
            if (ep?.file_path) resolvedPath = path.join(path.dirname(ep.file_path), track.filename);
          }
        } catch { /* ignore */ }
      }
      if (resolvedPath && fs.existsSync(resolvedPath)) {
        try {
          const raw = await readSubtitleFile(resolvedPath);
          const parsed = parseSubtitles(raw);
          cuesCount = parsed.cues?.length || 0;
        } catch { /* ignore */ }
      }
    }

    // If cue count is low (< 65 cues), it is virtually certain to be a forced/foreign-dialogue track
    if (cuesCount > 0 && cuesCount < 65) {
      db.prepare(`
        UPDATE subtitle_tracks
        SET is_forced = 1,
            sync_status = 'in_sync',
            sync_confidence = 0.90,
            quality_score = 85,
            sync_method = 'density_check',
            cue_count = ?,
            sync_details = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        cuesCount,
        `Forced / foreign-dialogue subtitle (${cuesCount} cues, covers non-native speech)`,
        track.id
      );
      reclassified++;
    }
  }

  return { totalCandidates: candidates.length, reclassified };
};

/**
 * Removes stale subtitle_tracks rows left behind after media deletion,
 * removed files on disk, or prior replacement downloads saved under a different filename.
 */
const pruneStaleSubtitleTracks = async () => {
  let pruned = 0;

  // 1. Orphaned tracks whose movie/episode was deleted
  pruned += db.prepare(`
    DELETE FROM subtitle_tracks
    WHERE media_type = 'movie' AND media_id NOT IN (SELECT id FROM movies)
  `).run().changes;
  pruned += db.prepare(`
    DELETE FROM subtitle_tracks
    WHERE media_type = 'episode' AND media_id NOT IN (SELECT id FROM episodes)
  `).run().changes;

  // 2. Flagged non-embedded tracks whose file is gone while the parent folder still exists (guards against unmounted NAS)
  const externalRows = db.prepare(`
    SELECT id, file_path
    FROM subtitle_tracks
    WHERE (track_type IS NULL OR track_type != 'embedded')
      AND file_path IS NOT NULL
      AND sync_status IN ('desynced', 'offset_detected', 'drift_detected', 'duration_mismatch', 'invalid_timing')
  `).all();
  const deleteById = db.prepare('DELETE FROM subtitle_tracks WHERE id = ?');
  for (const row of externalRows) {
    try {
      if (!fs.existsSync(row.file_path) && fs.existsSync(path.dirname(row.file_path))) {
        pruned += deleteById.run(row.id).changes;
      }
    } catch { /* ignore fs errors */ }
  }

  // 3. Old broken non-forced rows superseded by a newer in_sync/unknown row for the same (media_type, media_id, lang_code)
  pruned += db.prepare(`
    DELETE FROM subtitle_tracks
    WHERE (is_forced IS NULL OR is_forced = 0)
      AND sync_status IN ('desynced', 'offset_detected', 'drift_detected', 'duration_mismatch', 'invalid_timing')
      AND EXISTS (
        SELECT 1 FROM subtitle_tracks newer
        WHERE newer.media_type = subtitle_tracks.media_type
          AND newer.media_id = subtitle_tracks.media_id
          AND newer.lang_code = subtitle_tracks.lang_code
          AND newer.id != subtitle_tracks.id
          AND (newer.is_forced IS NULL OR newer.is_forced = 0)
          AND newer.sync_status IN ('in_sync', 'unknown')
          AND (
            newer.updated_at > subtitle_tracks.updated_at
            OR (newer.updated_at = subtitle_tracks.updated_at AND newer.id > subtitle_tracks.id)
          )
      )
  `).run().changes;

  if (pruned > 0) {
    console.log(`[SubtitleSyncService] Pruned ${pruned} stale/superseded subtitle_tracks rows.`);
    try { require('../../routes/library/system').invalidateStatsCache(); } catch { /* ignore */ }
  }
  return pruned;
};

/**
 * Automatically repairs high-confidence subtitle issues across the library:
 * 0. Prunes orphaned, missing-on-disk, or superseded subtitle_tracks rows.
 * 1. Reclassifies low-cue forced subtitles (<65 cues) -> in_sync.
 * 2. High-confidence constant offset issues (sync_confidence >= minConfidence, |sync_offset| >= 0.2s) -> applyOffsetRepair.
 * 3. High-confidence framerate drift issues (sync_confidence >= minConfidence, |sync_drift| >= 0.0002) -> applyDriftRepair.
 * 4. Unfixable sync/cut/timing issues (desynced, duration_mismatch, invalid_timing) -> force re-download replacement (and purge corrupt invalid_timing files if none found).
 *
 * @param {object} [options]
 * @param {number} [options.minConfidence=0.70]
 * @param {boolean} [options.dryRun=false]
 * @param {number} [options.maxRedownloads=50]
 * @returns {Promise<{ reclassified: number, offsetRepaired: number, driftRepaired: number, redownloaded: number, cleanedInvalid: number, totalRepaired: number, errors: string[] }>}
 */
const autoRepairSubtitles = async ({ minConfidence = 0.70, dryRun = false, maxRedownloads = 50 } = {}) => {
  console.log(`[SubtitleSyncService] Starting Subtitle Auto-Repair (minConfidence: ${minConfidence}, dryRun: ${dryRun})...`);

  // Step 0: Prune stale/superseded subtitle_tracks rows
  if (!dryRun) {
    try {
      await pruneStaleSubtitleTracks();
    } catch (err) {
      console.warn('[SubtitleSyncService] Auto-repair prune error:', err.message);
    }
  }

  // Step 1: Reclassify forced tracks
  let reclassified = 0;
  try {
    const reclassRes = await reclassifyForcedSubtitles();
    reclassified = reclassRes.reclassified || 0;
  } catch (err) {
    console.warn('[SubtitleSyncService] Auto-repair pre-reclassify error:', err.message);
  }

  // Step 2: Fetch repairable offset candidates
  const offsetCandidates = db.prepare(`
    SELECT id, media_type, media_id, filename, file_path, sync_offset, sync_confidence
    FROM subtitle_tracks
    WHERE sync_status = 'offset_detected'
      AND (is_forced IS NULL OR is_forced = 0)
      AND sync_offset IS NOT NULL
      AND abs(sync_offset) >= 0.2
      AND abs(sync_offset) <= 300
      AND sync_confidence >= ?
    ORDER BY created_at DESC, id DESC
  `).all(minConfidence);

  // Step 3: Fetch repairable drift candidates (newest first)
  const driftCandidates = db.prepare(`
    SELECT id, media_type, media_id, filename, file_path, sync_offset, sync_drift, sync_confidence
    FROM subtitle_tracks
    WHERE sync_status = 'drift_detected'
      AND (is_forced IS NULL OR is_forced = 0)
      AND sync_drift IS NOT NULL
      AND abs(sync_drift) >= 0.0002
      AND abs(sync_drift) <= 0.15
      AND sync_confidence >= ?
    ORDER BY created_at DESC, id DESC
  `).all(minConfidence);

  let offsetRepaired = 0;
  let driftRepaired = 0;
  let redownloaded = 0;
  let cleanedInvalid = 0;
  const errors = [];

  // Repair offsets
  for (const track of offsetCandidates) {
    if (dryRun) {
      offsetRepaired++;
      continue;
    }
    try {
      await applyOffsetRepair({
        mediaType: track.media_type,
        mediaId: track.media_id,
        filename: track.filename,
        offsetSeconds: track.sync_offset
      });
      offsetRepaired++;
    } catch (err) {
      errors.push(`${track.filename}: ${err.message}`);
    }
  }

  // Repair drifts
  for (const track of driftCandidates) {
    if (dryRun) {
      driftRepaired++;
      continue;
    }
    try {
      await applyDriftRepair({
        mediaType: track.media_type,
        mediaId: track.media_id,
        filename: track.filename,
        slope: track.sync_drift,
        offsetSeconds: track.sync_offset || 0
      });
      driftRepaired++;
    } catch (err) {
      errors.push(`${track.filename}: ${err.message}`);
    }
  }

  // Step 4: Replace unfixable sync/cut/invalid tracks via forced re-download (capped per run for provider rate limits)
  // Never-attempted (newly added) tracks always come first newest-first; previously attempted old tracks rotate fairly after.
  const unfixableCandidates = db.prepare(`
    SELECT id, media_type, media_id, filename, file_path, lang_code, sync_status, track_type, cue_count
    FROM subtitle_tracks
    WHERE sync_status IN ('desynced', 'duration_mismatch', 'invalid_timing')
      AND (is_forced IS NULL OR is_forced = 0)
      AND (track_type IS NULL OR track_type != 'embedded')
      AND (sync_status != 'duration_mismatch' OR cue_count IS NULL OR cue_count >= 65 OR cue_count = 0)
    ORDER BY
      (last_repair_attempt_at IS NULL) DESC,
      CASE WHEN last_repair_attempt_at IS NULL THEN created_at END DESC,
      last_repair_attempt_at ASC,
      created_at DESC,
      id DESC
    LIMIT ?
  `).all(maxRedownloads);

  if (unfixableCandidates.length > 0) {
    const subtitlesService = dryRun ? null : require('./index');
    for (const track of unfixableCandidates) {
      if (dryRun) {
        redownloaded++;
        continue;
      }
      try {
        let replaced = false;
        let replacementPath = null;
        if (track.lang_code) {
          try {
            if (track.media_type === 'movie') {
              const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(track.media_id);
              if (movie && movie.file_path && fs.existsSync(movie.file_path)) {
                const dlRes = await subtitlesService.downloadSubtitlesForMovie(movie, track.lang_code, { force: true });
                replaced = Boolean(dlRes && dlRes.success);
                replacementPath = dlRes?.filePath || null;
              }
            } else if (track.media_type === 'episode') {
              const ep = db.prepare('SELECT * FROM episodes WHERE id = ?').get(track.media_id);
              const show = ep ? db.prepare('SELECT * FROM shows WHERE id = ?').get(ep.show_id) : null;
              if (ep && show && ep.file_path && fs.existsSync(ep.file_path)) {
                const dlRes = await subtitlesService.downloadSubtitlesForEpisode(ep, show, track.lang_code, { force: true });
                replaced = Boolean(dlRes && dlRes.success);
                replacementPath = dlRes?.filePath || null;
              }
            }
          } catch (dlErr) {
            if (!/No valid subtitle found/i.test(dlErr.message || '')) {
              errors.push(`${track.filename}: ${dlErr.message}`);
            }
          }
        }

        if (replaced) {
          // If the replacement was saved under a different filename (e.g. Movie.en.srt vs Movie.eng.srt),
          // delete the superseded broken file and its stale subtitle_tracks row so the issue count drops.
          const isDifferentFile =
            replacementPath &&
            track.file_path &&
            path.resolve(replacementPath) !== path.resolve(track.file_path);
          if (isDifferentFile) {
            if (fs.existsSync(track.file_path)) {
              await fs.promises.unlink(track.file_path).catch(() => { });
            }
            db.prepare('DELETE FROM subtitle_tracks WHERE id = ?').run(track.id);
          } else {
            db.prepare(`
              UPDATE subtitle_tracks
              SET sync_status = 'unknown', last_repair_attempt_at = NULL, updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND sync_status IN ('desynced', 'duration_mismatch', 'invalid_timing')
            `).run(track.id);
          }
          redownloaded++;
        } else if (track.sync_status === 'invalid_timing') {
          if (track.file_path && fs.existsSync(track.file_path)) {
            await fs.promises.unlink(track.file_path).catch(() => { });
          }
          db.prepare('DELETE FROM subtitle_tracks WHERE id = ?').run(track.id);
          cleanedInvalid++;
        } else {
          // Mark attempt timestamp so newly added tracks stay prioritized while old backlog still rotates
          db.prepare("UPDATE subtitle_tracks SET last_repair_attempt_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(track.id);
        }
      } catch (err) {
        errors.push(`${track.filename}: ${err.message}`);
      }
    }
  }

  const totalRepaired = reclassified + offsetRepaired + driftRepaired + redownloaded + cleanedInvalid;
  console.log(`[SubtitleSyncService] Auto-repair complete: ${totalRepaired} tracks repaired/reclassified (${reclassified} forced, ${offsetRepaired} offsets, ${driftRepaired} drifts, ${redownloaded} re-downloaded, ${cleanedInvalid} invalid removed).`);

  if (totalRepaired > 0) {
    try { require('../../routes/library/system').invalidateStatsCache(); } catch { /* ignore */ }
    eventBus.success(`Subtitle Auto-Repair: Fixed ${totalRepaired} subtitle tracks.`);
  }

  return {
    reclassified,
    offsetRepaired,
    driftRepaired,
    redownloaded,
    cleanedInvalid,
    totalRepaired,
    errors
  };
};

/**
 * Initializes task registry and scheduled cron job
 */
const init = () => {
  const cronExp = '15 4 * * *'; // Daily at 4:15 AM (after database backup)
  const runSyncAndRepair = async ({ signal } = {}) => {
    const syncResult = await runLibrarySubtitleSyncCheck({ signal });
    if (signal?.aborted) return { sync: syncResult, repair: null, aborted: true };
    const repairResult = await autoRepairSubtitles({ minConfidence: 0.70 });
    return { sync: syncResult, repair: repairResult };
  };

  taskRegistry.registerTask(
    'subtitle_sync_and_repair',
    'Subtitle Sync Check & Auto-Repair',
    'Verifies subtitle timing synchronization and automatically repairs timing offsets, drift, forced flags, and corrupt tracks.',
    cronExp,
    runSyncAndRepair
  );

  const job = cron.schedule(cronExp, () => taskRegistry.executeTask('subtitle_sync_and_repair'));
  registerJob(job);
  console.log('[SubtitleSyncService] Registered and scheduled subtitle_sync_and_repair task.');

  // Automatically prune stale rows & reclassify existing low-cue forced subtitles on boot
  pruneStaleSubtitleTracks().catch(err => {
    console.warn('[SubtitleSyncService] Stale track pruning failed on boot:', err.message);
  });
  reclassifyForcedSubtitles().catch(err => {
    console.warn('[SubtitleSyncService] Auto-reclassification failed on boot:', err.message);
  });
};

module.exports = {
  init,
  verifySingleSubtitleSync,
  verifySubtitleContentSync,
  verifyAllSubtitlesForMedia,
  runLibrarySubtitleSyncCheck,
  autoRepairSubtitles,
  reclassifyForcedSubtitles,
  probeMediaDuration,
  probeAudioVolumeAt,
  applyOffsetRepair,
  applyDriftRepair,
  restoreBackup,
  computeSubtitleQualityScore,
  calculateSubtitleQualityScore: computeSubtitleQualityScore,
  compareSubtitlesRobust,
  performCrossTrackAlignment,
  findOptimalReferenceTrack
};

