const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const { safeLogValue } = require('../utils/safeLog');
const db = require('../config/database');
const downloadClientService = require('./downloadClientService');
const taskRegistry = require('./taskRegistry');
const { registerJob } = require('../utils/cronRegistry');
const eventBus = require('./eventBus');
const tmdbService = require('./tmdbService');
const imageService = require('./imageService');

const { getSetting } = require('../utils/settings');
const { resolveDownloadPath } = require('../utils/downloadPaths');
const { isVideoFile, isSubtitleFile, findLargestVideoFile, isDangerousFile, findDangerousFiles } = require('../utils/fileUtils');
const { getMediaMetadata, parseAudioFromFileName } = require('../utils/videoUtils');
const subtitleService = require('./subtitles');
const subtitleSyncService = require('./subtitles/subtitleSyncService');
const { syncMovieSubtitles, syncEpisodeSubtitles, invalidateStats } = require('./subtitles/sync');
const { validateSubtitleLanguage } = require('./subtitles/languageCheck');
const { ensureEmbeddedSubtitlesExtracted } = require('./subtitles/embedded');
const { parseSubtitleMetadata, LANGUAGE_NAMES } = require('../utils/languages');


const hasValidSubtitleAt = async (destSubPath, langCode) => {
  if (!destSubPath || !fs.existsSync(destSubPath)) return false;
  try {
    const existing = await fs.promises.readFile(destSubPath, 'utf8');
    return validateSubtitleLanguage(existing, langCode).ok;
  } catch {
    return false;
  }
};

const regenerateCompanionSubtitleFromEnglish = async ({ enContent, langCode, destSubPath, videoPath, mediaType, mediaId, title }) => {
  try {
    // A valid subtitle may already have been produced from an embedded track
    // while this background regeneration was queued — never overwrite it.
    if (await hasValidSubtitleAt(destSubPath, langCode)) return;

    const { translateWithProvider } = require('./aiTranslationWorker');
    const targetLang = LANGUAGE_NAMES[langCode] || langCode;
    const translated = await translateWithProvider(enContent, targetLang);
    const syncCheck = await subtitleService.validateSubtitleSync({
      videoPath,
      content: translated,
      format: 'srt',
      langCode,
      mediaType,
      mediaId
    });
    if (!syncCheck.ok) {
      console.warn('%s', safeLogValue(`[MediaManagement] Auto-translated ${langCode} subtitle for "${title}" failed validation: ${syncCheck.reason || 'sync issue'}`).replace(/\n|\r/g, ''));
      return;
    }
    if (await hasValidSubtitleAt(destSubPath, langCode)) return;
    subtitleService.writeFileAtomic(destSubPath, syncCheck.content);
    subtitleService.recordSubtitleTrack({
      mediaType,
      mediaId,
      filePath: destSubPath,
      langCode,
      format: 'srt',
      trackType: 'translated',
      sourceLang: 'English',
      content: syncCheck.content
    });
    try {
      if (mediaType === 'movie') await syncMovieSubtitles(mediaId, videoPath);
      else await syncEpisodeSubtitles(mediaId, videoPath);
    } catch { /* ignore */ }
    console.log('%s', safeLogValue(`[MediaManagement] Replaced invalid companion ${langCode} subtitle with translation: ${destSubPath}`).replace(/\n|\r/g, ''));
  } catch (err) {
    console.warn('%s', safeLogValue(`[MediaManagement] Failed to regenerate ${langCode} subtitle for "${title}": ${err.message}`).replace(/\n|\r/g, ''));
  }
};

/**
 * Imports a companion subtitle file only when its content matches the language
 * in its filename. Wrong-language / partially translated files are rejected and
 * replaced by translating the English companion when available.
 */
const importCompanionSubtitle = async ({
  srcSubPath,
  srcFilename,
  destSubPath,
  videoPath,
  mediaType,
  mediaId,
  title,
  sourceDir,
  sourceEntries
}) => {
  let content = null;
  try {
    content = await fs.promises.readFile(srcSubPath, 'utf8');
  } catch { /* unreadable — let the link step fail naturally */ }

  const meta = parseSubtitleMetadata(srcFilename);
  const langCode = meta.langCode;

  if (content && langCode && langCode !== 'und') {
    const langCheck = validateSubtitleLanguage(content, langCode);
    if (!langCheck.ok) {
      console.warn('%s', safeLogValue(`[MediaManagement] Rejected companion subtitle ${srcFilename} for "${title}": ${langCheck.reason}`).replace(/\n|\r/g, ''));
      if (langCode !== 'en') {
        const enEntry = (sourceEntries || []).find((entry) => {
          if (!isSubtitleFile(entry)) return false;
          const enMeta = parseSubtitleMetadata(entry);
          return enMeta.langCode === 'en' && !enMeta.isForced;
        });
        if (enEntry) {
          try {
            const enContent = await fs.promises.readFile(path.join(sourceDir, enEntry), 'utf8');
            // Run translation in the background so the import is not blocked.
            setImmediate(() => {
              regenerateCompanionSubtitleFromEnglish({
                enContent,
                langCode,
                destSubPath,
                videoPath,
                mediaType,
                mediaId,
                title
              });
            });
          } catch (err) {
            console.warn('%s', safeLogValue(`[MediaManagement] Could not read English companion for "${title}": ${err.message}`).replace(/\n|\r/g, ''));
          }
        }
      }
      return false;
    }
  }

  try {
    await fs.promises.link(srcSubPath, destSubPath).catch(async () => {
      await fs.promises.copyFile(srcSubPath, destSubPath);
    });
    console.log('%s', safeLogValue(`[MediaManagement] Imported companion subtitle: ${destSubPath}`).replace(/\n|\r/g, ''));
    return true;
  } catch (subErr) {
    console.warn('%s', safeLogValue(`[MediaManagement] Could not import companion subtitle ${srcFilename}: ${subErr.message}`).replace(/\n|\r/g, ''));
    return false;
  }
};

const getNamingConfig = () => {
  return {
    renameMovies: getSetting('renameMovies') !== 'false',
    replaceIllegalCharacters: getSetting('replaceIllegalCharacters') !== 'false',
    colonReplacement: getSetting('colonReplacement') || 'delete',
    standardMovieFormat: getSetting('standardMovieFormat') || '{Movie Title} ({Release Year})',
    renameEpisodes: getSetting('renameEpisodes') !== 'false',
    standardEpisodeFormat: getSetting('standardEpisodeFormat') || '{Show Title} - S{Season}E{Episode} - {Episode Title}',
    seasonFolderFormat: getSetting('seasonFolderFormat') || 'Season {Season Number}',
    seriesFolderFormat: getSetting('seriesFolderFormat') || '{Show Title}'
  };
};

const sanitizeTitle = (title, config) => {
  if (!title) return '';
  let sanitized = title;

  // Handle colons
  if (config.colonReplacement === 'dash') {
    sanitized = sanitized.replace(/:/g, ' - ');
  } else if (config.colonReplacement === 'space') {
    sanitized = sanitized.replace(/:/g, ' ');
  } else {
    // default 'delete'
    sanitized = sanitized.replace(/:/g, '');
  }

  // Handle illegal characters
  if (config.replaceIllegalCharacters) {
    sanitized = sanitized.replace(/[<>"/\\|?*]/g, '');
  }

  // Strip trailing dots and spaces to protect SMB/NFS/Windows filesystems
  return sanitized.trim().replace(/\s+/g, ' ').replace(/[.\s]+$/, '');
};

const formatSeriesFolder = (title, year, config) => {
  const format = config.seriesFolderFormat || '{Show Title}';
  const sanitizedTitle = sanitizeTitle(title, config);
  const formatted = format
    .replace(/{Show Title}/gi, sanitizedTitle)
    .replace(/{Series Title}/gi, sanitizedTitle)
    .replace(/{Release Year}/gi, year ? String(year) : '')
    .trim()
    .replace(/\(\s*\)/g, '')
    .trim();
  return formatted || sanitizedTitle;
};

/**
 * Resolves a clean, standardized destination path for companion subtitles (.srt/.vtt).
 * Normalizes language codes, prevents "..srt", and strips duplicate numbering (e.g. .en.0.srt).
 */
const resolveCompanionSubPath = (destFolder, baseFileName, entry, baseVideoName) => {
  const subExt = path.extname(entry).toLowerCase();
  const entryBase = path.basename(entry, subExt);
  if (entryBase !== baseVideoName && !entryBase.startsWith(`${baseVideoName}.`)) {
    return null;
  }

  const baseName = String(baseFileName || '');
  let baseNameEnd = baseName.length;
  while (baseNameEnd > 0 && baseName[baseNameEnd - 1] === '.') baseNameEnd--;
  const cleanBase = baseName.slice(0, baseNameEnd);
  let rawSuffix = entryBase.startsWith(`${baseVideoName}.`)
    ? entryBase.substring(baseVideoName.length)
    : '';
  rawSuffix = rawSuffix.toLowerCase();
  let suffixStart = 0;
  let suffixEnd = rawSuffix.length;
  while (suffixStart < suffixEnd && rawSuffix[suffixStart] === '.') suffixStart++;
  while (suffixEnd > suffixStart && rawSuffix[suffixEnd - 1] === '.') suffixEnd--;
  rawSuffix = rawSuffix.slice(suffixStart, suffixEnd).trim();

  // Strip duplicate numbering at the end, e.g. "en.0", "en.1", "en_0", "en-1"
  rawSuffix = rawSuffix.replace(/[._-]\d+$/, '');

  // Detect forced flag
  const isForced = rawSuffix.includes('forced');
  const withoutForced = rawSuffix.replace(/[._-]?forced[._-]?/gi, '').replace(/^\.+|\.+$/g, '');

  let lang = 'en';
  if (withoutForced) {
    if (withoutForced.includes('dutch') || withoutForced.includes('nederlands') || withoutForced === 'nld' || withoutForced === 'dut' || withoutForced === 'nl') {
      lang = 'nl';
    } else if (withoutForced.includes('english') || withoutForced === 'eng' || withoutForced === 'en') {
      lang = 'en';
    } else {
      const match = withoutForced.match(/^([a-z]{2,3})/);
      if (match) {
        const { LANG_TO_CODE, CODE_TO_LANG } = require('../utils/constants');
        const code = match[1];
        if (LANG_TO_CODE && LANG_TO_CODE[code]) lang = LANG_TO_CODE[code];
        else if (CODE_TO_LANG && CODE_TO_LANG[code]) lang = code;
        else if (code.length === 2) lang = code;
      }
    }
  }

  const finalSuffix = isForced ? `${lang}.forced` : lang;
  const subName = `${cleanBase}.${finalSuffix}${subExt}`.replace(/\.{2,}/g, '.');
  return path.join(destFolder, subName);
};

// Find ALL video files in a directory tree — used for season pack imports
const findAllVideoFiles = async (dirPath) => {
  const results = [];
  try {
    const stats = await fs.promises.stat(dirPath);
    if (stats.isFile()) {
      if (isVideoFile(dirPath)) results.push(dirPath);
      return results;
    }
    const files = await fs.promises.readdir(dirPath);
    for (const file of files) {
      const fullPath = path.join(dirPath, file);
      try {
        const fileStats = await fs.promises.stat(fullPath);
        if (fileStats.isDirectory()) {
          const nested = await findAllVideoFiles(fullPath);
          results.push(...nested);
        } else if (fileStats.isFile() && isVideoFile(fullPath)) {
          results.push(fullPath);
        }
      } catch { /* skip unreadable */ }
    }
  } catch { /* skip */ }
  return results;
};

// Parse season/episode numbers from a filename like "Show.Name.S01E02.mkv", "BILLIONS - S02 E01 - Title.mp4", or "Show.S01E01-E02.mkv"
const parseEpisodeFromFilename = (filePath) => {
  const name = path.basename(filePath);

  // 1. Multi-episode explicit: S01E01-E04, S01E01-04, S01E01E02, S01 E01 - E04, S01 E01-04
  const multiMatch = name.match(/\bS(\d{1,2})[._\s-]*(?:E|EP)(\d{1,3})(?:[-_.\s]*(?:S\d{1,2})?(?:E|EP)?(\d{1,3}))+\b/i);
  if (multiMatch) {
    const season = parseInt(multiMatch[1], 10);
    const eStart = parseInt(multiMatch[2], 10);
    const rest = multiMatch[0].replace(/^S\d{1,2}[._\s-]*(?:E|EP)\d{1,3}/i, '');
    const extraParts = [...rest.matchAll(/(?:[-_.\s]*(?:S\d{1,2})?(?:E|EP)|[-_]+)(\d{1,3})/gi)].map(m => parseInt(m[1], 10));
    if (extraParts.length > 0) {
      const eEnd = extraParts[extraParts.length - 1];
      if (eEnd >= eStart && (eEnd - eStart) <= 50) {
        const episodes = [];
        for (let ep = eStart; ep <= eEnd; ep++) episodes.push(ep);
        return { season, episode: eStart, episodes };
      }
    }
  }

  // 2. Multi-episode scene format: 01x01-04, 1x01-02
  const sceneMultiMatch = name.match(/\b(\d{1,2})x(\d{1,3})[-_]+(\d{1,3})\b/i);
  if (sceneMultiMatch) {
    const season = parseInt(sceneMultiMatch[1], 10);
    const eStart = parseInt(sceneMultiMatch[2], 10);
    const eEnd = parseInt(sceneMultiMatch[3], 10);
    if (eEnd >= eStart && (eEnd - eStart) <= 50) {
      const episodes = [];
      for (let ep = eStart; ep <= eEnd; ep++) episodes.push(ep);
      return { season, episode: eStart, episodes };
    }
  }

  // 3. Single episode standard: S01E02, S01 E02, S1E2, S1 E2, S01.E02, S01_E02, S01-E02, S01EP02, S01 EP02
  let match = name.match(/\bS(\d{1,2})[._\s-]*(?:E|EP)(\d{1,3})\b/i);
  if (match) {
    const season = parseInt(match[1], 10);
    const episode = parseInt(match[2], 10);
    return { season, episode, episodes: [episode] };
  }

  // 4. Single episode scene: 01x02, 1x02
  match = name.match(/\b(\d{1,2})x(\d{1,3})\b/i);
  if (match) {
    const season = parseInt(match[1], 10);
    const episode = parseInt(match[2], 10);
    return { season, episode, episodes: [episode] };
  }

  // 5. Full words: Season 1 Episode 2, Season 01 Episode 02, Season 1 Ep 2
  match = name.match(/\bSeason[._\s]*(\d{1,2})[._\s]*(?:Episode|Ep)[._\s]*(\d{1,3})\b/i);
  if (match) {
    const season = parseInt(match[1], 10);
    const episode = parseInt(match[2], 10);
    return { season, episode, episodes: [episode] };
  }

  return null;
};

const normalizeForMatching = (s) =>
  (s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/'/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Strip quality, audio, resolution, and release group tags to extract clean candidate title
const stripReleaseTags = (rawName) => {
  return (rawName || '')
    .replace(/\.(mp4|mkv|avi|mov|wmv|webm|ts|m2ts|mpg|mpeg)$/i, '')
    .replace(/(?:\[|\{)?\btmdb(?:id)?[-=:\s]+\d+(?:\]|\})?/gi, '')
    .replace(/(?:\[|\{)?\b(?:imdb[-=:\s]+)?tt\d{7,10}\b(?:\]|\})?/gi, '')
    .replace(/\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|bluray|bdrip|brrip|web-?dl|webrip|web|hdtv|hdrip|dvdrip|dvd|remux|proper|repack|rerip)\b.*/i, '')
    .replace(/\b(x264|x265|h\.?264|h\.?265|hevc|avc|xvid|divx|10bit|hdr(?:10(?:\+)?)?|dv|dolby\s*vision|atmos|truehd|dts(?:-hd)?|ddp?\+?(?:5\.1|7\.1)?|ac3|aac|flac|mp3)\b.*/i, '')
    .replace(/[._()[\]-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const isTvTorrentName = (rawName) => {
  if (!rawName) return false;
  if (/\bS\d{1,2}(?:[._\s-]*E\d{1,3})?\b/i.test(rawName)) return true;
  if (/\b\d{1,2}x\d{1,3}\b/i.test(rawName)) return true;
  if (/\b(?:Complete\s*)?Season\s*\d{1,2}\b/i.test(rawName)) return true;
  if (/\b(?:Complete\s*)?Series\b/i.test(rawName)) return true;
  if (/\bEpisode\s*\d+\b/i.test(rawName)) return true;
  if (/\bEP\d{1,4}\b/i.test(rawName)) return true;
  return false;
};

const matchMovieToTorrent = (torrent, movie) => {
  const rawName = torrent.name || '';
  if (!rawName) return false;

  // Never match TV releases as movies
  if (isTvTorrentName(rawName)) return false;

  const normRaw = normalizeForMatching(rawName);

  // 1. Direct scene_name match (stored when download was triggered)
  if (movie.scene_name && normalizeForMatching(movie.scene_name) === normRaw) {
    return true;
  }

  const normMovieTitle = normalizeForMatching(movie.title);
  if (!normMovieTitle) return false;

  // Extract all year tokens from movie title itself (e.g. 1917, 2049, 2001) so they are preserved
  const titleYearTokens = new Set((movie.title.match(/\b(19\d{2}|20\d{2})\b/g) || []).map(y => parseInt(y, 10)));

  // Identify release year from raw torrent name
  const yearMatches = [...rawName.matchAll(/\b(19\d{2}|20\d{2})\b/g)].map(m => parseInt(m[1], 10));
  
  // Find torrentYear: prioritize match with movie.year if available, else candidate years not part of movie title
  let torrentYear;
  if (movie.year && yearMatches.some(y => Math.abs(movie.year - y) <= 1)) {
    torrentYear = yearMatches.find(y => Math.abs(movie.year - y) <= 1);
  } else {
    const nonTitleYears = yearMatches.filter(y => !titleYearTokens.has(y));
    torrentYear = nonTitleYears.length > 0 ? nonTitleYears[nonTitleYears.length - 1] : null;
  }

  // Strip release tags to find clean title stem, removing only the release year (preserving numbers in the title)
  const strippedTitlePart = stripReleaseTags(rawName);
  let titleStemWithoutYear = strippedTitlePart;
  if (torrentYear) {
    const yRegex = new RegExp(`\\b${torrentYear}\\b`, 'g');
    titleStemWithoutYear = titleStemWithoutYear.replace(yRegex, '');
  } else {
    titleStemWithoutYear = titleStemWithoutYear.replace(/\b(19\d{2}|20\d{2})\b/g, (m) => {
      return titleYearTokens.has(parseInt(m, 10)) ? m : '';
    });
  }
  const normTitlePart = normalizeForMatching(titleStemWithoutYear);

  // Exact title stem match (e.g. "x" vs "x", "above and below" vs "above and below")
  if (normTitlePart === normMovieTitle) {
    if (movie.year && torrentYear && Math.abs(movie.year - torrentYear) > 1) {
      return false;
    }
    return true;
  }

  // Exact match with 'and' omitted (e.g. "above below" vs "above and below")
  const normMovieNoAnd = normMovieTitle.replace(/\band\b/g, '').replace(/\s+/g, ' ').trim();
  const normTitleNoAnd = normTitlePart.replace(/\band\b/g, '').replace(/\s+/g, ' ').trim();
  if (normMovieNoAnd && normMovieNoAnd === normTitleNoAnd) {
    if (movie.year && torrentYear && Math.abs(movie.year - torrentYear) > 1) {
      return false;
    }
    return true;
  }

  // Token boundary prefix match (torrent starts with full movie title)
  const movieWords = normMovieTitle.split(/\s+/).filter(Boolean);
  const torrentWords = normTitlePart.split(/\s+/).filter(Boolean);

  if (torrentWords.length >= movieWords.length) {
    const startWords = torrentWords.slice(0, movieWords.length).join(' ');
    if (startWords === normMovieTitle) {
      // Must verify year if movie has a year
      if (movie.year && torrentYear) {
        return Math.abs(movie.year - torrentYear) <= 1;
      }
      // For short titles (<= 3 chars, e.g. "X", "IT", "UP", "HER", "US", "X2", "9", "RRR"),
      // require exact title match or matching year to avoid false matches on codec words
      if (normMovieTitle.length <= 3) {
        return false;
      }
      return true;
    }
  }

  return false;
};

const matchEpisodeToTorrent = (torrent, ep) => {
  const rawName = torrent.name || '';
  if (!rawName) return false;

  const normRaw = normalizeForMatching(rawName);

  // 1. Direct scene_name match
  if (ep.scene_name && normalizeForMatching(ep.scene_name) === normRaw) {
    return true;
  }

  const normShowTitle = normalizeForMatching(ep.show_title);
  if (!normShowTitle) return false;

  // Must match show title on word boundary
  const showWords = normShowTitle.split(/\s+/).filter(Boolean);
  const rawWords = normRaw.split(/\s+/).filter(Boolean);
  
  let hasShowTitle = false;
  for (let i = 0; i <= rawWords.length - showWords.length; i++) {
    if (rawWords.slice(i, i + showWords.length).join(' ') === normShowTitle) {
      hasShowTitle = true;
      break;
    }
  }

  // Also support show titles that contain year in DB when release title omits it
  if (!hasShowTitle) {
    const normShowTitleNoYear = normShowTitle.replace(/\b(19\d{2}|20\d{2})\b/g, '').replace(/\s+/g, ' ').trim();
    const showWordsNoYear = normShowTitleNoYear ? normShowTitleNoYear.split(/\s+/).filter(Boolean) : [];
    if (showWordsNoYear.length > 0 && showWordsNoYear.length !== showWords.length) {
      for (let i = 0; i <= rawWords.length - showWordsNoYear.length; i++) {
        if (rawWords.slice(i, i + showWordsNoYear.length).join(' ') === normShowTitleNoYear) {
          hasShowTitle = true;
          break;
        }
      }
    }
  }

  if (!hasShowTitle) return false;

  // S01E02 or 01x02 or S1E2 or multi-episode ranges S01E01-E04
  const sxxExxRegex = new RegExp(`\\bS0?${ep.season_number}[._\\s-]*E0?${ep.episode_number}\\b`, 'i');
  const sceneRegex = new RegExp(`\\b0?${ep.season_number}x0?${ep.episode_number}\\b`, 'i');
  
  if (sxxExxRegex.test(rawName) || sceneRegex.test(rawName)) {
    return true;
  }

  const parsed = parseEpisodeFromFilename(rawName);
  if (parsed && parsed.season === ep.season_number && Array.isArray(parsed.episodes) && parsed.episodes.includes(ep.episode_number)) {
    return true;
  }

  return false;
};

const matchSeasonPackToTorrent = (torrent, showTitle, seasonNumber) => {
  const rawName = torrent.name || '';
  if (!rawName) return false;

  // Must NOT have individual episode IDs
  const hasEpisodeIds = /\bS\d{1,2}[._\s-]*(?:E|EP)\d{1,3}\b/i.test(rawName) || /\b\d{1,2}x\d{1,3}\b/i.test(rawName);
  if (hasEpisodeIds) return false;

  // Must match season pattern: S04, Season 4, Season 04, Complete Season 4, Seasons 1-4, Complete Series
  const s = String(seasonNumber).padStart(2, '0');
  const seasonRegex = new RegExp(`\\b(S${s}|S${seasonNumber}|Season[._\\s]*0?${seasonNumber}|Complete[._\\s]*Season[._\\s]*0?${seasonNumber})\\b`, 'i');

  let matchesSeason = seasonRegex.test(rawName);
  if (!matchesSeason) {
    const multiSeasonMatch = rawName.match(/\b(?:S|Seasons?[._\s]*)(\d{1,2})\s*[-–to]+\s*(?:S|Seasons?[._\s]*)?(\d{1,2})\b/i);
    if (multiSeasonMatch) {
      const sStart = parseInt(multiSeasonMatch[1], 10);
      const sEnd = parseInt(multiSeasonMatch[2], 10);
      if (seasonNumber >= sStart && seasonNumber <= sEnd) {
        matchesSeason = true;
      }
    } else if (/\bComplete[._\s]*(?:Series|Collection)\b/i.test(rawName)) {
      matchesSeason = true;
    }
  }

  if (!matchesSeason) return false;

  // Check show title on word boundary
  const normShowTitle = normalizeForMatching(showTitle);
  const normRaw = normalizeForMatching(rawName);
  const showWords = normShowTitle.split(/\s+/).filter(Boolean);
  const rawWords = normRaw.split(/\s+/).filter(Boolean);

  for (let i = 0; i <= rawWords.length - showWords.length; i++) {
    if (rawWords.slice(i, i + showWords.length).join(' ') === normShowTitle) {
      return true;
    }
  }

  // Also support show titles that contain year in DB when release title omits it
  const normShowTitleNoYear = normShowTitle.replace(/\b(19\d{2}|20\d{2})\b/g, '').replace(/\s+/g, ' ').trim();
  const showWordsNoYear = normShowTitleNoYear ? normShowTitleNoYear.split(/\s+/).filter(Boolean) : [];
  if (showWordsNoYear.length > 0 && showWordsNoYear.length !== showWords.length) {
    for (let i = 0; i <= rawWords.length - showWordsNoYear.length; i++) {
      if (rawWords.slice(i, i + showWordsNoYear.length).join(' ') === normShowTitleNoYear) {
        return true;
      }
    }
  }

  return false;
};

// Reset any 'downloading' movies/episodes that are no longer present in the
// download client. If the item already had a file on disk (e.g. a cancelled
// upgrade) it is restored to 'downloaded'; otherwise it goes back to
// 'monitored'. Used after a torrent is removed and by the periodic
// post-processing cycle. Also recalculates show status when a show has no more
// active downloads.
const getMappedDownloadPath = (torrent) => {
  const reportedPath = torrent.content_path || torrent.contentPath || (torrent.save_path ? path.join(torrent.save_path, torrent.name) : null);
  if (!reportedPath) return null;

  return resolveDownloadPath(reportedPath, torrent.save_path);
};

/**
 * Validates that a target path is safe to delete and does not match root,
 * the base download directory, or any configured library root.
 */
const isSafeToPurgePath = (contentPath, torrent) => {
  if (!contentPath || typeof contentPath !== 'string') return false;
  const resolved = path.resolve(contentPath);
  const root = path.parse(resolved).root;
  // Never delete the filesystem root directory (e.g. '/' or 'C:\')
  if (resolved === root) return false;

  // Never delete the base save_path of the torrent client
  if (torrent?.save_path && resolved === path.resolve(torrent.save_path)) {
    return false;
  }

  // Never delete any configured library root directory
  try {
    const libPaths = db.prepare('SELECT path FROM library_paths').all();
    for (const row of libPaths) {
      if (row.path && resolved === path.resolve(row.path)) {
        return false;
      }
    }
  } catch { /* ignore */ }

  return true;
};

// Reset any 'downloading' movies/episodes that are no longer present in the
// active downloads.
const resetDownloadsNotInClient = async (torrentList) => {
  let list = torrentList;
  if (!list) {
    const clients = downloadClientService.getAllClients();
    if (clients.length === 0) return; // No clients configured, don't reset state

    try {
      list = await downloadClientService.getTorrents(null, { throwOnAllFailed: true });
      if (!Array.isArray(list)) return;
    } catch (err) {
      console.warn('[MediaManagement] Cannot fetch torrents to reset state — aborting reset:', err.message);
      return;
    }
  }

  const downloadingMovies = db.prepare("SELECT * FROM movies WHERE status = 'downloading'").all();
  const downloadingEpisodes = db.prepare(`
    SELECT e.*, s.title as show_title, s.monitored as show_monitored 
    FROM episodes e 
    JOIN shows s ON e.show_id = s.id 
    WHERE e.status = 'downloading'
  `).all();

  const updateMovieDownloaded = db.prepare("UPDATE movies SET status = 'downloaded' WHERE id = ?");
  const updateMovieReset = db.prepare("UPDATE movies SET status = ?, file_path = NULL, file_size = 0, scene_name = NULL WHERE id = ?");
  const updateEpDownloaded = db.prepare("UPDATE episodes SET status = 'downloaded' WHERE id = ?");
  const updateEpReset = db.prepare("UPDATE episodes SET status = ?, file_path = NULL, file_size = NULL, scene_name = NULL WHERE id = ?");

  db.transaction(() => {
    for (const movie of downloadingMovies) {
      const isStillInQueue = list.some(t => matchMovieToTorrent(t, movie));
      if (!isStillInQueue) {
        if (movie.file_path && fs.existsSync(movie.file_path)) {
          console.log(`[MediaManagement] Movie ${movie.title} removed from client but its file exists. Restoring to downloaded.`);
          updateMovieDownloaded.run(movie.id);
        } else {
          const resetStatus = movie.monitored === 1 ? 'monitored' : 'unmonitored';
          console.log(`[MediaManagement] Movie ${movie.title} no longer in download client. Resetting to ${resetStatus}.`);
          updateMovieReset.run(resetStatus, movie.id);
        }
      }
    }

    for (const ep of downloadingEpisodes) {
      const isStillInQueue = list.some(t => {
        return matchEpisodeToTorrent(t, ep) || matchSeasonPackToTorrent(t, ep.show_title, ep.season_number);
      });

      if (!isStillInQueue) {
        if (ep.file_path && fs.existsSync(ep.file_path)) {
          console.log(`[MediaManagement] Episode ${ep.show_title} S${String(ep.season_number).padStart(2,'0')}E${String(ep.episode_number).padStart(2,'0')} removed from client but its file exists. Restoring to downloaded.`);
          updateEpDownloaded.run(ep.id);
        } else {
          const resetStatus = (ep.monitored === 1 && ep.show_monitored === 1) ? 'monitored' : 'unmonitored';
          console.log(`[MediaManagement] Episode ${ep.show_title} S${String(ep.season_number).padStart(2,'0')}E${String(ep.episode_number).padStart(2,'0')} no longer in download client. Resetting to ${resetStatus}.`);
          updateEpReset.run(resetStatus, ep.id);
        }
      }
    }
  })();

  // Recalculate status for shows that were marked as downloading or monitored
  const candidateShows = db.prepare("SELECT id, monitored FROM shows WHERE status IN ('downloading', 'monitored')").all();
  const getActiveEps = db.prepare("SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND status = 'downloading'");
  const getMissingMonitored = db.prepare("SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND monitored = 1 AND (file_path IS NULL OR file_path = '')");
  const updateShowStatus = db.prepare("UPDATE shows SET status = ? WHERE id = ? AND status != ?");

  db.transaction(() => {
    for (const show of candidateShows) {
      const activeEps = getActiveEps.get(show.id).count;
      if (activeEps === 0) {
        const missingCount = getMissingMonitored.get(show.id).count;
        const newStatus = missingCount > 0 ? (show.monitored === 1 ? 'monitored' : 'unmonitored') : 'downloaded';
        updateShowStatus.run(newStatus, show.id, newStatus);
      }
    }
  })();

  // Recalculate status for music albums that were marked as downloading
  const downloadingAlbums = db.prepare(`
    SELECT al.*, a.name as artist_name, a.monitored as artist_monitored 
    FROM music_albums al 
    JOIN music_artists a ON a.id = al.artist_id 
    WHERE al.status = 'downloading'
  `).all();
  const updateAlbumDownloaded = db.prepare("UPDATE music_albums SET status = 'downloaded' WHERE id = ?");
  const updateAlbumReset = db.prepare("UPDATE music_albums SET status = ? WHERE id = ?");

  db.transaction(() => {
    for (const album of downloadingAlbums) {
      const albumNorm = (album.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const artistNorm = (album.artist_name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const isStillInQueue = list.some(t => {
        const name = (t.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
        return albumNorm && artistNorm && name.includes(albumNorm) && name.includes(artistNorm);
      });
      if (!isStillInQueue) {
        if (album.folder_path && fs.existsSync(album.folder_path)) {
          updateAlbumDownloaded.run(album.id);
        } else {
          const resetStatus = (album.monitored === 1 && album.artist_monitored === 1) ? 'monitored' : 'unmonitored';
          updateAlbumReset.run(resetStatus, album.id);
        }
      }
    }
  })();

  // Reset downloading books that are no longer in the download client
  try {
    const bookLibraryService = require('./bookLibraryService');
    const downloadingBooks = db.prepare("SELECT id, author_id, title FROM books WHERE status = 'downloading'").all();
    const affectedAuthors = new Set();
    for (const bk of downloadingBooks) {
      const titleNorm = (bk.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const isStillInQueue = list.some(t => {
        const name = (t.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
        return titleNorm && name.includes(titleNorm);
      });
      if (!isStillInQueue) {
        const hasFiles = db.prepare("SELECT COUNT(*) as c FROM book_files WHERE book_id = ? AND status = 'downloaded'").get(bk.id)?.c > 0;
        db.prepare("UPDATE books SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(hasFiles ? 'downloaded' : 'missing', bk.id);
        affectedAuthors.add(bk.author_id);
      }
    }
    for (const authorId of affectedAuthors) {
      bookLibraryService.recomputeAuthorStatus(authorId);
    }
  } catch (bkErr) {
    console.warn('[MediaManagement] Failed resetting downloading books:', bkErr.message);
  }

  // Recalculate status for music artists that were marked as downloading or monitored
  const candidateArtists = db.prepare("SELECT id, monitored FROM music_artists WHERE status IN ('downloading', 'monitored')").all();
  const getActiveAlbums = db.prepare("SELECT COUNT(*) as count FROM music_albums WHERE artist_id = ? AND status = 'downloading'");
  const getMissingMonitoredAlbums = db.prepare("SELECT COUNT(*) as count FROM music_albums WHERE artist_id = ? AND monitored = 1 AND (folder_path IS NULL OR folder_path = '')");
  const updateArtistStatus = db.prepare("UPDATE music_artists SET status = ? WHERE id = ? AND status != ?");

  db.transaction(() => {
    for (const artist of candidateArtists) {
      const activeAlbums = getActiveAlbums.get(artist.id).count;
      if (activeAlbums === 0) {
        const missingCount = getMissingMonitoredAlbums.get(artist.id).count;
        const newStatus = missingCount > 0 ? (artist.monitored === 1 ? 'monitored' : 'unmonitored') : 'downloaded';
        updateArtistStatus.run(newStatus, artist.id, newStatus);
      }
    }
  })();
};

const runMediaManagement = async () => {
  const activeMovies = db.prepare("SELECT COUNT(*) as count FROM movies WHERE status = 'downloading'").get().count;
  const activeEpisodes = db.prepare("SELECT COUNT(*) as count FROM episodes WHERE status = 'downloading'").get().count;
  const activeAlbums = db.prepare("SELECT COUNT(*) as count FROM music_albums WHERE status = 'downloading'").get()?.count || 0;
  const activeBooks = db.prepare("SELECT COUNT(*) as count FROM books WHERE status = 'downloading'").get()?.count || 0;

  if (activeMovies === 0 && activeEpisodes === 0 && activeAlbums === 0 && activeBooks === 0) {
    return { skipped: true, message: 'Skipped (no active downloads)' };
  }

  console.log(`[MediaManagement] Checking: ${activeMovies} downloading movies, ${activeEpisodes} downloading episodes, ${activeAlbums} downloading albums, ${activeBooks} downloading books`);

  console.log('[MediaManagement] Starting post-processing check...');
  
  let importedAnything = false;

  try {
    let torrentList;
    try {
      torrentList = await downloadClientService.getTorrents(null, { throwOnAllFailed: true }) || [];
    } catch (clientErr) {
      console.warn('[MediaManagement] Download client unreachable — skipping this run:', clientErr.message);
      return 'skipped';
    }
    
    // Filter finished torrents (match Downloads.jsx: rounded 100% or seeding/uploading/completed state, excluding errors)
    const finishedTorrents = torrentList.filter(t => {
      const s = String(t.state || '').toLowerCase();
      if (s.includes('error') || s.includes('fail') || s.includes('missing')) return false;
      return Math.round(t.progress || 0) >= 100 || s.includes('seed') || s.includes('upload') || s.includes('complete');
    });

    const pendingMovies = db.prepare("SELECT * FROM movies WHERE status IN ('downloading', 'monitored', 'missing')").all();
    const pendingEpisodes = db.prepare(`
      SELECT e.*, s.title as show_title 
      FROM episodes e 
      JOIN shows s ON e.show_id = s.id 
      WHERE e.status IN ('downloading', 'monitored', 'missing')
    `).all();

    for (const torrent of finishedTorrents) {
      let torrentHandled = false;

      // 1. If torrent is a TV release, match episodes and season packs
      if (isTvTorrentName(torrent.name)) {
        // Individual episode match (supporting multi-episode torrents like S01E01-E02)
        const matchingEps = pendingEpisodes.filter(ep => matchEpisodeToTorrent(torrent, ep));
        if (matchingEps.length > 0) {
          for (let i = 0; i < matchingEps.length; i++) {
            const ep = matchingEps[i];
            const isLast = (i === matchingEps.length - 1);
            // If not the last episode in multi-episode release, pass fakeTorrent without hash so torrent isn't removed prematurely
            const torToImport = isLast ? torrent : { ...torrent, hash: null };
            const success = await importEpisode(torToImport, ep);
            if (success) {
              importedAnything = true;
              torrentHandled = true;
            }
          }
        }

        // Season pack match (if not matched to an individual episode)
        if (!torrentHandled) {
          const matchedShows = new Set();
          for (const ep of pendingEpisodes) {
            const key = `${ep.show_id}_${ep.season_number}`;
            if (matchedShows.has(key)) continue;
            if (matchSeasonPackToTorrent(torrent, ep.show_title, ep.season_number)) {
              matchedShows.add(key);
              const success = await importSeasonPack(torrent, { showId: ep.show_id, showTitle: ep.show_title, seasonNumber: ep.season_number });
              if (success) {
                importedAnything = true;
                break;
              }
            }
          }
        }
      } else {
        // 2. Movie match (only for non-TV releases)
        for (const movie of pendingMovies) {
          if (matchMovieToTorrent(torrent, movie)) {
            const success = await importMovie(torrent, movie);
            if (success) {
              importedAnything = true;
              torrentHandled = true;
              break; // One import per torrent
            }
          }
        }

        // 2.5 Book / Audiobook import — check downloading books or eBook files before Music catches .m4b/.mp3
        if (!torrentHandled) {
          const contentPath = getMappedDownloadPath(torrent);
          if (contentPath && fs.existsSync(contentPath)) {
            try {
              const bookImportService = require('./bookImportService');
              const bookFiles = bookImportService.collectBookFiles(
                contentPath,
                bookImportService.MAX_BOOK_IMPORT_FILES
              );
              if (bookFiles.length > 0) {
                const downloadingBooks = db.prepare(`
                  SELECT b.id, b.title, a.name as author_name
                  FROM books b
                  JOIN book_authors a ON a.id = b.author_id
                  WHERE b.status = 'downloading'
                `).all();
                const tLower = (torrent.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
                const matchedBook = downloadingBooks.find((bk) => {
                  const titleNorm = (bk.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
                  return titleNorm && tLower.includes(titleNorm);
                });
                if (matchedBook) {
                  const resBook = await bookImportService.importBookDownload(matchedBook.id, contentPath);
                  if (resBook.importedCount > 0) {
                    importedAnything = true;
                    torrentHandled = true;
                    console.log(`[MediaManagement] Book import: ${resBook.importedCount} file(s) for "${matchedBook.title}" from "${torrent.name}"`);
                    const removeSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('removeCompletedDownloads');
                    const deleteFilesSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('deleteTorrentFiles');
                    if (removeSetting && removeSetting.value === 'true' && torrent.hash) {
                      const deleteFiles = deleteFilesSetting && deleteFilesSetting.value === 'true';
                      await downloadClientService.deleteTorrent(torrent.hash, deleteFiles).catch(() => {});
                    }
                  }
                }
              }
            } catch (err) {
              console.warn(`[MediaManagement] Book import check failed for "${torrent.name}": ${err.message}`);
            }
          }
        }

        // 3. Music import — check if the completed torrent contains audio files
        // Only attempt if not already matched as a movie or TV release
        if (!torrentHandled) {
          const contentPath = getMappedDownloadPath(torrent);
          if (contentPath && fs.existsSync(contentPath)) {
            try {
              const musicImportService = require('./musicImportService');
              const { findAllAudioFiles } = musicImportService;
              const audioFiles = await findAllAudioFiles(contentPath);
              if (audioFiles.length > 0) {
                const result = await musicImportService.importMusicDownload(contentPath, torrent.name);
                if (result.imported > 0) {
                  importedAnything = true;
                  console.log(`[MediaManagement] Music import: ${result.imported} tracks from "${torrent.name}"`);

                  // Remove torrent from client if removeCompletedDownloads setting is enabled
                  const removeSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('removeCompletedDownloads');
                  const deleteFilesSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('deleteTorrentFiles');
                  if (removeSetting && removeSetting.value === 'true') {
                    const deleteFiles = deleteFilesSetting && deleteFilesSetting.value === 'true';
                    console.log(`[MediaManagement] Removing music torrent ${torrent.name} from client (deleteFiles: ${deleteFiles})`);
                    try {
                      await downloadClientService.deleteTorrent(torrent.hash, deleteFiles);
                      console.log(`[MediaManagement] Music torrent ${torrent.name} removed successfully.`);
                    } catch (delErr) {
                      console.error(`[MediaManagement] Failed to remove music torrent ${torrent.name}:`, delErr.message);
                    }
                  }
                }
              }
            } catch (err) {
              console.warn(`[MediaManagement] Music import check failed for "${torrent.name}": ${err.message}`);
            }
          }
        }
      }
    }

    // Re-fetch what's STILL downloading after imports and reset anything no
    // longer in the torrent client back to monitored (also fixes show status).
    await resetDownloadsNotInClient();

    if (importedAnything) {
      invalidateStats();
    }

  } catch (err) {
    console.error('[MediaManagement] Error during post-processing:', err.message);
  }
};


const importMovie = async (torrent, movie) => {
  console.log(`[MediaManagement] Importing movie: ${movie.title}`);
  
  try {
    const paths = db.prepare('SELECT path, type FROM library_paths').all();
    if (paths.length === 0) {
      console.warn('[MediaManagement] No library paths configured to import to!');
      return;
    }

    const contentPath = getMappedDownloadPath(torrent);
    if (!contentPath || !fs.existsSync(contentPath)) {
      console.warn(`[MediaManagement] Download content path for movie ${movie.title} not found on disk: ${contentPath}`);
      return;
    }
    
    const videoFile = await findLargestVideoFile(contentPath);
    
    if (!videoFile) {
      console.warn(`[MediaManagement] No video file found in ${contentPath}`);
      // Security check: if download contains dangerous executable files, quarantine and purge immediately!
      const dangerous = await findDangerousFiles(contentPath);
      if (dangerous.length > 0 || isDangerousFile(contentPath)) {
        console.warn(`[Security] Quarantining malicious movie download "${torrent.name}" containing executable file(s): ${dangerous.join(', ')}`);
        try {
          if (torrent.hash) {
            await downloadClientService.deleteTorrent(torrent.hash, true);
          }
        } catch (delErr) {
          console.error(`[Security] Failed to delete malicious torrent from client: ${delErr.message}`);
        }
        if (isSafeToPurgePath(contentPath, torrent)) {
          try {
            await fs.promises.rm(contentPath, { recursive: true, force: true });
          } catch (rmErr) {
            console.error(`[Security] Failed to remove malicious path from disk: ${rmErr.message}`);
          }
        } else {
          console.warn(`[Security] Aborting quarantine deletion: "${contentPath}" is a protected root or library path`);
        }
        db.prepare("UPDATE movies SET status = 'monitored', file_path = NULL, file_size = 0, scene_name = NULL WHERE id = ?").run(movie.id);
        eventBus.error('Malicious Download Removed', { title: movie.title, message: `Removed fake movie release containing executable files.` });
      }
      return;
    }

    const ext = path.extname(videoFile.path);
    const libraryRoot = paths.find(p => p.type === 'movies')?.path 
      || paths.find(p => p.path.toLowerCase().includes('movie'))?.path 
      || paths[0].path;
    const isDedicatedPath = paths.some(p => p.type === 'movies' && p.path === libraryRoot) 
      || libraryRoot.toLowerCase().includes('movie');
    const config = getNamingConfig();
    
    // Build folder and file names from the naming format
    let folderName, fileName;
    if (config.renameMovies) {
      let format = config.standardMovieFormat || '{Movie Title} ({Release Year})';
      format = format.replace('{Movie Title}', sanitizeTitle(movie.title, config));
      format = format.replace('{Release Year}', movie.year);
      folderName = format;
      fileName = format;
    } else {
      folderName = sanitizeTitle(`${movie.title} (${movie.year})`, config);
      fileName = path.basename(videoFile.path, ext);
    }
    
    const destFolder = (movie.folder_path && path.isAbsolute(movie.folder_path))
      ? movie.folder_path
      : (isDedicatedPath ? path.join(libraryRoot, folderName) : path.join(libraryRoot, 'Movies', folderName));
    
    await fs.promises.mkdir(destFolder, { recursive: true });
    const destFile = path.join(destFolder, `${fileName}${ext}`);

    // Check if this is a redownload / release upgrade replacing an existing movie file
    const isRedownload = Boolean(
      (movie.file_path && fs.existsSync(movie.file_path)) ||
      fs.existsSync(destFile)
    );

    // Clean up previous release's specific files if replacing an existing movie file
    if (movie.file_path && movie.file_path !== destFile && fs.existsSync(movie.file_path)) {
      console.log(`[MediaManagement] Removing old version file: ${movie.file_path}`);
      await fs.promises.unlink(movie.file_path).catch(() => {});

      // Clean old subtitles matching the old file's basename
      try {
        const oldParsed = path.parse(movie.file_path);
        const oldDir = oldParsed.dir;
        if (fs.existsSync(oldDir)) {
          const filesInOldDir = await fs.promises.readdir(oldDir);
          for (const f of filesInOldDir) {
            if (f.startsWith(oldParsed.name) && isSubtitleFile(f)) {
              await fs.promises.unlink(path.join(oldDir, f)).catch(() => {});
            }
          }
        }
      } catch { /* ignore sidecar cleanup errors */ }
    }

    if (fs.existsSync(destFile)) {
      console.log('[MediaManagement] Replacing existing movie file with new import.');
      await fs.promises.unlink(destFile);
    }

    try {
      console.log('[MediaManagement] Hardlinking imported movie file.');
      await fs.promises.link(videoFile.path, destFile);
      console.log('[MediaManagement] Movie hardlink complete.');
    } catch (linkErr) {
      if (linkErr.code === 'EXDEV') {
        console.log(`[MediaManagement] Cross-device link failed. Falling back to atomic copy for ${movie.title}`);
        const partialDest = `${destFile}.partial`;
        try {
          if (fs.existsSync(partialDest)) await fs.promises.unlink(partialDest).catch(() => {});
          await fs.promises.copyFile(videoFile.path, partialDest);
          await fs.promises.rename(partialDest, destFile);
        } catch (copyErr) {
          if (fs.existsSync(partialDest)) await fs.promises.unlink(partialDest).catch(() => {});
          throw copyErr;
        }
        const shouldRemoveCompleted = db.prepare('SELECT value FROM settings WHERE key = ?').get('removeCompletedDownloads')?.value === 'true';
        if (shouldRemoveCompleted) {
          console.log(`[MediaManagement] Copy complete for ${movie.title}. Deleting original download file.`);
          await fs.promises.unlink(videoFile.path).catch(e => {
            if (e.code !== 'ENOENT') throw e;
          });
        } else {
          console.log(`[MediaManagement] Copy complete for ${movie.title}. Preserving original file for seeding.`);
        }
      } else {
        throw linkErr;
      }
    }

    // Import companion subtitle files if present alongside movie video file
    try {
      const videoDir = path.dirname(videoFile.path);
      const baseVideoName = path.basename(videoFile.path, ext);
      const dirEntries = await fs.promises.readdir(videoDir).catch(() => []);
      for (const entry of dirEntries) {
        if (isSubtitleFile(entry)) {
          const destSubPath = resolveCompanionSubPath(destFolder, fileName, entry, baseVideoName);
          if (destSubPath) {
            // Avoid creating duplicate files if this language sub is already present
            if (fs.existsSync(destSubPath)) continue;
            const srcSubPath = path.join(videoDir, entry);
            await importCompanionSubtitle({
              srcSubPath,
              srcFilename: entry,
              destSubPath,
              videoPath: destFile,
              mediaType: 'movie',
              mediaId: movie.id,
              title: movie.title,
              sourceDir: videoDir,
              sourceEntries: dirEntries
            });
          }
        }
      }
    } catch (subImportErr) {
      console.warn('[MediaManagement] Companion subtitle import error:', subImportErr.message);
    }

    // Extract embedded text subtitle tracks so subtitle search/translation skips those languages
    try {
      await ensureEmbeddedSubtitlesExtracted(destFile);
    } catch { /* ignore */ }

    // Mark movie as downloaded in database first before attempting client removal
    db.prepare("UPDATE movies SET status = 'downloaded', file_path = ?, folder_path = COALESCE(NULLIF(folder_path, ''), ?), scene_name = ? WHERE id = ?").run(destFile, destFolder, torrent.name, movie.id);
    console.log(`[MediaManagement] Movie ${movie.title} marked as downloaded.`);
    eventBus.success('Download complete', { title: movie.title, type: 'movie', destinationPath: destFile });

    // Remove torrent from client (if enabled)
    const removeSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('removeCompletedDownloads');
    const deleteFilesSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('deleteTorrentFiles');
    if (removeSetting && removeSetting.value === 'true') {
      const deleteFiles = deleteFilesSetting && deleteFilesSetting.value === 'true';
      console.log(`[MediaManagement] Removing torrent ${torrent.name} from client (deleteFiles: ${deleteFiles})`);
      try {
        await downloadClientService.deleteTorrent(torrent.hash, deleteFiles);
        console.log(`[MediaManagement] Torrent ${torrent.name} removed successfully.`);
      } catch (delErr) {
        console.warn(`[MediaManagement] Warning: failed to remove torrent ${torrent.name} from client:`, delErr.message);
      }
    }

    // Immediately search for subtitles without waiting for the scheduler
    try {
      const providerLangs = (() => {
        try {
          const row = db.prepare("SELECT value FROM settings WHERE key = 'providerLangs'").get();
          return row ? JSON.parse(row.value) : ['en'];
        } catch { return ['en']; }
      })();
      const uniqueLangs = [...new Set(providerLangs.map((l) => String(l).trim().toLowerCase()).filter(Boolean))];
      const freshMovie = db.prepare('SELECT * FROM movies WHERE id = ?').get(movie.id);
      for (const langCode of uniqueLangs) {
        subtitleService.downloadSubtitlesForMovie(freshMovie, langCode, { force: isRedownload, skipTargetLangs: uniqueLangs }).catch(e =>
          console.log('%s', safeLogValue(`[MediaManagement] Subtitle fetch (${langCode}) for ${movie.title}: ${e.message}`).replace(/\n|\r/g, ''))
        );
      }
    } catch (subErr) {
      console.error('%s', safeLogValue(`[MediaManagement] Failed to trigger subtitle search for ${movie.title}: ${subErr.message}`).replace(/\n|\r/g, ''));
    }


    // Auto-refresh: detect resolution, codec & audio and update TMDB metadata
    try {
      let sceneName = torrent.name;
      let resolution = null;
      let codec = null;
      let audio = null;
      const t = sceneName.toLowerCase();
      if (t.includes('2160p') || t.includes('4k')) resolution = '2160p';
      else if (t.includes('1080p')) resolution = '1080p';
      else if (t.includes('720p')) resolution = '720p';
      else if (t.includes('480p')) resolution = '480p';
      
      if (t.includes('x265') || t.includes('h265') || t.includes('hevc')) codec = 'x265';
      else if (t.includes('x264') || t.includes('h264') || t.includes('avc')) codec = 'x264';

      audio = parseAudioFromFileName(sceneName);

      if (!resolution || !codec || !audio) {
        const meta = await getMediaMetadata(destFile);
        if (!resolution) resolution = meta.resolution;
        if (!codec) codec = meta.codec;
        if (!audio) audio = meta.audio;
      }

      if (resolution && !t.includes('2160p') && !t.includes('4k') && !t.includes('1080p') && !t.includes('720p') && !t.includes('480p') && !t.includes('sd')) {
        sceneName = `${torrent.name} ${resolution}`;
      }

      db.prepare('UPDATE movies SET scene_name = ?, file_size = ?, resolution = ?, codec = ?, audio = ? WHERE id = ?')
        .run(sceneName, fs.statSync(destFile).size, resolution, codec, audio, movie.id);
    } catch (resErr) {
      console.error(`[MediaManagement] Failed to detect metadata for ${movie.title}:`, resErr.message);
    }

    eventBus.emit({ type: 'MOVIE_IMPORTED', movieId: movie.id });

    // Refresh TMDB metadata in DB
    try {
      const tmdbData = await tmdbService.getMovieById(movie.tmdb_id);
      if (tmdbData) {
        db.prepare('UPDATE movies SET rating = ?, poster_path = ?, overview = ? WHERE id = ?')
          .run(tmdbData.vote_average || 0, tmdbData.poster_path, tmdbData.overview, movie.id);
      }
    } catch (tmdbErr) {
      console.error(`[MediaManagement] Failed to refresh TMDB metadata for ${movie.title}:`, tmdbErr.message);
    }

    // Cache poster in server/data/images (never written to library folder)
    try {
      const posterTmdbPath = movie.poster_path || (await tmdbService.getMovieById(movie.tmdb_id).catch(() => null))?.poster_path;
      if (posterTmdbPath) {
        await imageService.ensurePoster('movies', movie.tmdb_id, posterTmdbPath);
        console.log(`[MediaManagement] Poster cached for ${movie.title}`);
      }
    } catch (metaErr) {
      console.error(`[MediaManagement] Failed to cache poster for movie ${movie.title}:`, metaErr.message);
    }
    
    // Sync subtitles and invalidate stats
    try {
      await syncMovieSubtitles(movie.id, destFile);
      invalidateStats();
      // Auto-verify subtitle sync on the newly imported release
      subtitleSyncService.verifyAllSubtitlesForMedia('movie', movie.id).catch(() => {});
    } catch { /* ignore */ }

    return true;

  } catch (err) {
    console.error(`[MediaManagement] Failed to import movie ${movie.title}:`, err);
    eventBus.error('Download import failed', { title: movie.title, error: err.message });
    return false;
  }
};

const importEpisode = async (torrent, episode) => {
  console.log(`[MediaManagement] Importing episode: ${episode.show_title} S${episode.season_number}E${episode.episode_number}`);
  
  try {
    const paths = db.prepare('SELECT path, type FROM library_paths').all();
    if (paths.length === 0) {
      console.warn('[MediaManagement] No library paths configured to import to!');
      return;
    }

    const contentPath = getMappedDownloadPath(torrent);
    if (!contentPath || !fs.existsSync(contentPath)) {
      console.warn(`[MediaManagement] Download content path for episode ${episode.show_title} not found on disk: ${contentPath}`);
      return;
    }
    
    let videoFile = null;
    const contentStat = await fs.promises.stat(contentPath).catch(() => null);
    if (contentStat && contentStat.isFile()) {
      if (isVideoFile(contentPath)) {
        videoFile = { path: contentPath, name: path.basename(contentPath), size: contentStat.size, dir: path.dirname(contentPath) };
      }
    } else if (contentStat && contentStat.isDirectory()) {
      const allVideos = await findAllVideoFiles(contentPath);
      if (allVideos.length === 1) {
        const s = await fs.promises.stat(allVideos[0]).catch(() => null);
        if (s) videoFile = { path: allVideos[0], name: path.basename(allVideos[0]), size: s.size, dir: path.dirname(allVideos[0]) };
      } else if (allVideos.length > 1) {
        // Multi-file release: find the video file that specifically matches this episode
        for (const vPath of allVideos) {
          const parsed = parseEpisodeFromFilename(vPath);
          if (parsed) {
            const matchesSeason = (parsed.season === episode.season_number);
            const matchesEp = Array.isArray(parsed.episodes) && parsed.episodes.includes(episode.episode_number);
            if (matchesSeason && matchesEp) {
              const s = await fs.promises.stat(vPath).catch(() => null);
              if (s) {
                videoFile = { path: vPath, name: path.basename(vPath), size: s.size, dir: path.dirname(vPath) };
                break;
              }
            }
          }
        }
      }
    }

    if (!videoFile) {
      videoFile = await findLargestVideoFile(contentPath);
    }
    
    if (!videoFile) {
      console.warn(`[MediaManagement] No video file found for episode ${episode.show_title} S${episode.season_number}E${episode.episode_number} in ${contentPath}`);
      // Security check: if download contains dangerous executable files, quarantine and purge immediately!
      const dangerous = await findDangerousFiles(contentPath);
      if (dangerous.length > 0 || isDangerousFile(contentPath)) {
        console.warn(`[Security] Quarantining malicious episode download "${torrent.name}" containing executable file(s): ${dangerous.join(', ')}`);
        try {
          if (torrent.hash) {
            await downloadClientService.deleteTorrent(torrent.hash, true);
          }
        } catch (delErr) {
          console.error(`[Security] Failed to delete malicious torrent from client: ${delErr.message}`);
        }
        if (isSafeToPurgePath(contentPath, torrent)) {
          try {
            await fs.promises.rm(contentPath, { recursive: true, force: true });
          } catch (rmErr) {
            console.error(`[Security] Failed to remove malicious path from disk: ${rmErr.message}`);
          }
        } else {
          console.warn(`[Security] Aborting quarantine deletion: "${contentPath}" is a protected root or library path`);
        }
        db.prepare("UPDATE episodes SET status = 'monitored', file_path = NULL, file_size = NULL, scene_name = NULL WHERE id = ?").run(episode.id);
        eventBus.error('Malicious Download Removed', { title: `${episode.show_title} S${episode.season_number}E${episode.episode_number}`, message: `Removed fake episode release containing executable files.` });
      }
      return;
    }

    const ext = path.extname(videoFile.path);
    const libraryRoot = paths.find(p => p.type === 'tv')?.path 
      || paths.find(p => p.path.toLowerCase().includes('tv') || p.path.toLowerCase().includes('show'))?.path 
      || paths[0].path;
    const isDedicatedPath = paths.some(p => p.type === 'tv' && p.path === libraryRoot)
      || libraryRoot.toLowerCase().includes('tv') || libraryRoot.toLowerCase().includes('show');
    const config = getNamingConfig();
    
    const s = episode.season_number.toString().padStart(2, '0');
    const e = episode.episode_number.toString().padStart(2, '0');
    
    const showRow = db.prepare('SELECT folder_path, title, year FROM shows WHERE id = ?').get(episode.show_id);
    const showFolder = formatSeriesFolder(episode.show_title, showRow?.year, config);
    const showTitle = sanitizeTitle(episode.show_title, config);
    const releaseYear = showRow?.year ? String(showRow.year) : '';
    let fileName;
    
    if (config.renameEpisodes) {
      let format = config.standardEpisodeFormat;
      format = format.replace(/{Show Title}/gi, showTitle);
      format = format.replace(/{Series Title}/gi, showTitle);
      format = format.replace(/{Release Year}/gi, releaseYear);
      format = format.replace(/{Season}/gi, s);
      format = format.replace(/{Episode}/gi, e);
      format = format.replace(/{Episode Title}/gi, sanitizeTitle(episode.title || '', config));
      fileName = format;
    } else {
      fileName = path.basename(videoFile.path, ext);
    }

    let seasonFolder = config.seasonFolderFormat || 'Season {Season Number}';
    seasonFolder = seasonFolder.replace(/{Show Title}/gi, showTitle);
    seasonFolder = seasonFolder.replace(/{Series Title}/gi, showTitle);
    seasonFolder = seasonFolder.replace(/{Release Year}/gi, releaseYear);
    seasonFolder = seasonFolder.replace(/{Season}/gi, s);
    seasonFolder = seasonFolder.replace(/{Season Number}/gi, episode.season_number.toString());
    
    if (!seasonFolder) seasonFolder = `Season ${s}`;

    const destFolder = (showRow && showRow.folder_path && path.isAbsolute(showRow.folder_path))
      ? path.join(showRow.folder_path, seasonFolder)
      : (isDedicatedPath ? path.join(libraryRoot, showFolder, seasonFolder) : path.join(libraryRoot, 'TV Shows', showFolder, seasonFolder));
    
    await fs.promises.mkdir(destFolder, { recursive: true });
    
    const destFile = path.join(destFolder, `${fileName}${ext}`);
    
    // Check if any existing file for this episode (video or subtitle) exists on disk
    let existingFilesInDest = [];
    if (fs.existsSync(destFolder)) {
      try {
        existingFilesInDest = await fs.promises.readdir(destFolder);
      } catch { /* ignore */ }
    }

    const epMatchRegex = new RegExp(`(?:s${s}e${e}|\\b${episode.season_number}x${e}\\b)`, 'i');
    const hasExistingForEp = existingFilesInDest.some(f => epMatchRegex.test(f));

    const isRedownload = Boolean(
      (episode.file_path && fs.existsSync(episode.file_path)) ||
      fs.existsSync(destFile) ||
      hasExistingForEp
    );
    
    // 1. Delete old tracked file if different from destFile
    if (episode.file_path && episode.file_path !== destFile && fs.existsSync(episode.file_path)) {
      console.log(`[MediaManagement] Deleting old file at ${episode.file_path}.`);
      await fs.promises.unlink(episode.file_path).catch(() => {});
    }

    // 2. Clean up any obsolete video files for this exact episode in destFolder (e.g. prior episode titles like "Episode 2.mkv", conflict copies, or older releases)
    for (const existing of existingFilesInDest) {
      const fullExistingPath = path.join(destFolder, existing);
      if (fullExistingPath === destFile) continue;
      if (isVideoFile(existing) && epMatchRegex.test(existing)) {
        console.log('[MediaManagement] Removing obsolete episode video file.');
        await fs.promises.unlink(fullExistingPath).catch(() => {});
      }
    }

    if (fs.existsSync(destFile)) {
      console.log('[MediaManagement] Replacing existing episode file with new import.');
      await fs.promises.unlink(destFile);
    }

    // 3. Purge old subtitles for this episode if redownloading another release
    if (isRedownload && fs.existsSync(destFolder)) {
      try {
        const remainingFiles = await fs.promises.readdir(destFolder);
        for (const existing of remainingFiles) {
          if (isSubtitleFile(existing) && epMatchRegex.test(existing)) {
            const oldSubPath = path.join(destFolder, existing);
            console.log('[MediaManagement] Removing obsolete episode subtitle.');
            await fs.promises.unlink(oldSubPath).catch(() => {});
          }
        }
      } catch { /* ignore */ }
    }

    try {
      console.log('[MediaManagement] Hardlinking imported episode file.');
      await fs.promises.link(videoFile.path, destFile);
      console.log(`[MediaManagement] Hardlink complete for episode.`);
    } catch (linkErr) {
      if (linkErr.code === 'EXDEV') {
        console.log(`[MediaManagement] Cross-device link failed. Falling back to atomic copy for episode.`);
        const partialDest = `${destFile}.partial`;
        try {
          if (fs.existsSync(partialDest)) await fs.promises.unlink(partialDest).catch(() => {});
          await fs.promises.copyFile(videoFile.path, partialDest);
          await fs.promises.rename(partialDest, destFile);
        } catch (copyErr) {
          if (fs.existsSync(partialDest)) await fs.promises.unlink(partialDest).catch(() => {});
          throw copyErr;
        }
        const shouldRemoveCompleted = db.prepare('SELECT value FROM settings WHERE key = ?').get('removeCompletedDownloads')?.value === 'true';
        if (shouldRemoveCompleted && torrent.hash) {
          console.log(`[MediaManagement] Copy complete for episode. Deleting original download file.`);
          await fs.promises.unlink(videoFile.path).catch(e => {
            if (e.code !== 'ENOENT') throw e;
          });
        } else {
          console.log(`[MediaManagement] Copy complete for episode. Preserving original file for seeding.`);
        }
      } else {
        throw linkErr;
      }
    }

    // Import companion subtitle files if present alongside episode video file
    try {
      const videoDir = path.dirname(videoFile.path);
      const baseVideoName = path.basename(videoFile.path, ext);
      const dirEntries = await fs.promises.readdir(videoDir).catch(() => []);
      for (const entry of dirEntries) {
        if (isSubtitleFile(entry)) {
          const destSubPath = resolveCompanionSubPath(destFolder, fileName, entry, baseVideoName);
          if (destSubPath) {
            // Avoid creating duplicate files if this language sub is already present
            if (fs.existsSync(destSubPath)) continue;
            const srcSubPath = path.join(videoDir, entry);
            await importCompanionSubtitle({
              srcSubPath,
              srcFilename: entry,
              destSubPath,
              videoPath: destFile,
              mediaType: 'episode',
              mediaId: episode.id,
              title: `${episode.show_title || 'Episode'} S${String(episode.season_number).padStart(2, '0')}E${String(episode.episode_number).padStart(2, '0')}`,
              sourceDir: videoDir,
              sourceEntries: dirEntries
            });
          }
        }
      }
    } catch (subImportErr) {
      console.warn('[MediaManagement] Companion subtitle import error:', subImportErr.message);
    }

    // Extract embedded text subtitle tracks so subtitle search/translation skips those languages
    try {
      await ensureEmbeddedSubtitlesExtracted(destFile);
    } catch { /* ignore */ }

    // Remove torrent from client first (if enabled and has a hash — skip for season pack sub-imports)
    const removeSettingEp = db.prepare('SELECT value FROM settings WHERE key = ?').get('removeCompletedDownloads');
    const deleteFilesSettingEp = db.prepare('SELECT value FROM settings WHERE key = ?').get('deleteTorrentFiles');
    if (torrent.hash && removeSettingEp && removeSettingEp.value === 'true') {
      const deleteFiles = deleteFilesSettingEp && deleteFilesSettingEp.value === 'true';
      console.log(`[MediaManagement] Removing torrent ${torrent.name} from client (deleteFiles: ${deleteFiles})`);
      try {
        await downloadClientService.deleteTorrent(torrent.hash, deleteFiles);
        console.log(`[MediaManagement] Torrent ${torrent.name} removed successfully.`);
      } catch (delErr) {
        console.error(`[MediaManagement] Failed to remove torrent ${torrent.name}, will retry next cycle:`, delErr.message);
        return; // Keep status as 'downloading' so it retries next cycle
      }
    }

    db.prepare("UPDATE episodes SET status = 'downloaded', file_path = ?, scene_name = ? WHERE id = ?").run(destFile, torrent.name, episode.id);
    db.prepare("UPDATE shows SET folder_path = COALESCE(NULLIF(folder_path, ''), ?) WHERE id = ?").run(path.dirname(destFolder), episode.show_id);
    console.log(`[MediaManagement] Episode marked as downloaded.`);
    const formattedSE = `S${String(episode.season_number).padStart(2, '0')}E${String(episode.episode_number).padStart(2, '0')}`;
    eventBus.success('Download complete', { title: `${episode.show_title} ${formattedSE}`, type: 'episode', destinationPath: destFile });

    // Immediately search for subtitles without waiting for the scheduler
    try {
      const providerLangs = (() => {
        try {
          const row = db.prepare("SELECT value FROM settings WHERE key = 'providerLangs'").get();
          return row ? JSON.parse(row.value) : ['en'];
        } catch { return ['en']; }
      })();
      const uniqueLangs = [...new Set(providerLangs.map((l) => String(l).trim().toLowerCase()).filter(Boolean))];
      const freshEpisode = db.prepare('SELECT * FROM episodes WHERE id = ?').get(episode.id);
      const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(episode.show_id);
      for (const langCode of uniqueLangs) {
        subtitleService.downloadSubtitlesForEpisode(freshEpisode, show, langCode, { force: isRedownload, skipTargetLangs: uniqueLangs }).catch(e =>
          console.log('%s', safeLogValue(`[MediaManagement] Subtitle fetch (${langCode}) for ${episode.show_title} ${formattedSE}: ${e.message}`).replace(/\n|\r/g, ''))
        );
      }
    } catch (subErr) {
      console.error('%s', safeLogValue(`[MediaManagement] Failed to trigger subtitle search for ${episode.show_title}: ${subErr.message}`).replace(/\n|\r/g, ''));
    }


    // Auto-refresh: detect resolution, codec & audio and update TMDB metadata
    try {
      let sceneName = torrent.name;
      const t = sceneName.toLowerCase();
      let resolution = null;
      let codec = null;
      let audio = null;
      if (t.includes('2160p') || t.includes('4k')) resolution = '2160p';
      else if (t.includes('1080p')) resolution = '1080p';
      else if (t.includes('720p')) resolution = '720p';
      else if (t.includes('480p')) resolution = '480p';

      if (t.includes('x265') || t.includes('h265') || t.includes('hevc')) codec = 'x265';
      else if (t.includes('x264') || t.includes('h264') || t.includes('avc')) codec = 'x264';

      audio = parseAudioFromFileName(sceneName);

      if (!resolution || !codec || !audio) {
        const meta = await getMediaMetadata(destFile);
        if (!resolution) resolution = meta.resolution;
        if (!codec) codec = meta.codec;
        if (!audio) audio = meta.audio;
      }

      if (resolution && !t.includes('2160p') && !t.includes('4k') && !t.includes('1080p') && !t.includes('720p') && !t.includes('480p') && !t.includes('sd')) {
        sceneName = `${torrent.name} ${resolution}`;
      }

      db.prepare('UPDATE episodes SET scene_name = ?, file_size = ?, resolution = ?, codec = ?, audio = ? WHERE id = ?')
        .run(sceneName, fs.statSync(destFile).size, resolution, codec, audio, episode.id);
    } catch (resErr) {
      console.error(`[MediaManagement] Failed to detect metadata for episode:`, resErr.message);
    }

    eventBus.emit({ type: 'EPISODE_IMPORTED', episodeId: episode.id, showId: episode.show_id });

    // Refresh TMDB metadata in DB
    try {
      const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(episode.show_id);
      const tmdbShowData = await tmdbService.getShowById(show.tmdb_id);
      if (tmdbShowData) {
        db.prepare('UPDATE shows SET rating = ?, poster_path = ?, overview = ? WHERE id = ?')
          .run(tmdbShowData.vote_average || 0, tmdbShowData.poster_path, tmdbShowData.overview, show.id);
      }
    } catch (tmdbErr) {
      console.error(`[MediaManagement] Failed to refresh TMDB metadata for show:`, tmdbErr.message);
    }

    // Calculate folder size
    try {
      const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(episode.show_id);
      const fullShowFolder = (show && show.folder_path && path.isAbsolute(show.folder_path))
        ? show.folder_path
        : (isDedicatedPath ? path.join(libraryRoot, showFolder) : path.join(libraryRoot, 'TV Shows', showFolder));
      

      // Update the show's total folder size
      const calculateFolderSize = async (dirPath) => {
        let total = 0;
        try {
          const files = await fs.promises.readdir(dirPath);
          for (const f of files) {
            const fp = path.join(dirPath, f);
            const st = await fs.promises.stat(fp);
            if (st.isDirectory()) {
              total += await calculateFolderSize(fp);
            } else {
              total += st.size;
            }
          }
        } catch { /* ignore */ }
        return total;
      };
      const folderSize = await calculateFolderSize(fullShowFolder);
      db.prepare('UPDATE shows SET folder_size = ? WHERE id = ?').run(folderSize, show.id);
      console.log(`[MediaManagement] Updated folder size for ${show.title} to ${folderSize} bytes`);



    } catch (metaErr) {
      console.error(`[MediaManagement] Failed to calculate folder size for episode:`, metaErr.message);
    }
    
    // Sync subtitles and invalidate stats
    try {
      await syncEpisodeSubtitles(episode.id, destFile);
      invalidateStats();
      // Auto-verify subtitle sync on the newly imported release
      subtitleSyncService.verifyAllSubtitlesForMedia('episode', episode.id).catch(() => {});
    } catch { /* ignore */ }

    // Auto-download missing subtitles if enabled in settings
    try {
      const fullEp = db.prepare('SELECT * FROM episodes WHERE id = ?').get(episode.id);
      const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(episode.show_id);
      if (fullEp && show) {
        subtitleService.downloadSubtitlesForEpisode(fullEp, show, null, { force: isRedownload }).catch(() => {});
      }
    } catch { /* ignore */ }

    return true;

  } catch (err) {
    console.error(`[MediaManagement] Failed to import episode:`, err);
    eventBus.error('Download import failed', { title: episode?.show_title ? `${episode.show_title} S${episode.season_number}E${episode.episode_number}` : 'Episode', error: err.message });
    return false;
  }
};

// Import a full season pack — scans all video files in the download directory,
// parses SxxExx from filenames, and imports each matching episode
const importSeasonPack = async (torrent, { showId, showTitle, seasonNumber }) => {
  console.log(`[MediaManagement] Importing season pack: ${showTitle} S${seasonNumber.toString().padStart(2, '0')}`);

  try {
    const contentPath = getMappedDownloadPath(torrent);
    if (!contentPath || !fs.existsSync(contentPath)) {
      console.warn(`[MediaManagement] Download content path for season pack ${showTitle} not found on disk: ${contentPath}`);
      return;
    }

    const videoFiles = await findAllVideoFiles(contentPath);
    if (videoFiles.length === 0) {
      console.warn(`[MediaManagement] No video files found in season pack: ${contentPath}`);
      const dangerous = await findDangerousFiles(contentPath);
      if (dangerous.length > 0 || isDangerousFile(contentPath)) {
        console.warn(`[Security] Quarantining malicious season pack "${torrent.name}" containing executable files.`);
        try {
          if (torrent.hash) {
            await downloadClientService.deleteTorrent(torrent.hash, true);
          }
        } catch { /* ignore */ }
        if (isSafeToPurgePath(contentPath, torrent)) {
          try {
            await fs.promises.rm(contentPath, { recursive: true, force: true });
          } catch { /* ignore */ }
        } else {
          console.warn(`[Security] Aborting quarantine deletion: "${contentPath}" is a protected root or library path`);
        }
      }
      return;
    }
    console.log(`[MediaManagement] Found ${videoFiles.length} video files in season pack`);

    let importedCount = 0;
    for (const videoFile of videoFiles) {
      const parsed = parseEpisodeFromFilename(videoFile);
      if (!parsed) continue;

      const targetEpisodes = parsed.episodes || [parsed.episode];
      for (const epNum of targetEpisodes) {
        const episode = db.prepare(`
          SELECT e.*, s.title as show_title 
          FROM episodes e 
          JOIN shows s ON e.show_id = s.id 
          WHERE e.show_id = ? AND e.season_number = ? AND e.episode_number = ?
        `).get(showId, parsed.season, epNum);

        if (!episode) {
          console.log(`[MediaManagement] No episode match for ${showTitle} S${parsed.season.toString().padStart(2, '0')}E${epNum.toString().padStart(2, '0')} — skipping`);
          continue;
        }

        // Build a synthetic torrent-like object for importEpisode (no hash — prevents per-episode torrent removal)
        const fakeTorrent = {
          name: path.basename(videoFile),
          content_path: videoFile,
          save_path: path.dirname(videoFile),
        };

        try {
          await importEpisode(fakeTorrent, episode);
          importedCount++;
        } catch (epErr) {
          console.error(`[MediaManagement] Failed to import episode S${parsed.season}E${epNum}:`, epErr.message);
        }
      }
    }

    console.log(`[MediaManagement] Season pack import complete: ${importedCount}/${videoFiles.length} episodes imported`);

    // Remove torrent after all episodes are imported (if enabled)
    if (importedCount > 0) {
      const removeSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('removeCompletedDownloads');
      const deleteFilesSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('deleteTorrentFiles');
      if (removeSetting && removeSetting.value === 'true') {
        const deleteFiles = deleteFilesSetting && deleteFilesSetting.value === 'true';
        try {
          await downloadClientService.deleteTorrent(torrent.hash, deleteFiles);
          console.log(`[MediaManagement] Season pack torrent removed.`);
        } catch (delErr) {
          console.error(`[MediaManagement] Failed to remove season pack torrent:`, delErr.message);
        }
      }
    }
    
    return importedCount > 0;
  } catch (err) {
    console.error(`[MediaManagement] Failed to import season pack for ${showTitle}:`, err);
    return false;
  }
};

const init = () => {
  // Check every 5 minutes
  const cronExp = '*/5 * * * *';
  
  taskRegistry.registerTask(
    'media_mover', 
    'Media Mover', 
    'Hardlinks completed downloads from qBittorrent to the correct library path.',
    cronExp,
    runMediaManagement
  );

  const job = cron.schedule(cronExp, () => taskRegistry.executeTask('media_mover'));
  registerJob(job);
  console.log('[MediaManagement] Post-processing scheduler initialized.');
};

const renameCompanionSubtitles = (dir, oldBase, newBase, mediaType, mediaId) => {
  try {
    const entries = fs.readdirSync(dir);
    const updateSub = db.prepare(
      'UPDATE subtitle_tracks SET filename = ?, file_path = ?, updated_at = CURRENT_TIMESTAMP WHERE media_type = ? AND media_id = ? AND filename = ?'
    );
    for (const entry of entries) {
      if (!isSubtitleFile(entry)) continue;
      if (path.parse(entry).name !== oldBase && !entry.startsWith(`${oldBase}.`)) continue;
      const newSubName = `${newBase}${entry.slice(oldBase.length)}`;
      const oldSubPath = path.join(dir, entry);
      const newSubPath = path.join(dir, newSubName);
      if (path.resolve(oldSubPath) === path.resolve(newSubPath)) continue;
      if (fs.existsSync(newSubPath) || !fs.existsSync(oldSubPath)) continue;
      try {
        fs.renameSync(oldSubPath, newSubPath);
        updateSub.run(newSubName, newSubPath, mediaType, mediaId, entry);
      } catch (err) {
        console.warn(`[MediaManagement] Failed to rename subtitle "${entry}":`, err.message);
      }
    }
  } catch (err) {
    console.warn(`[MediaManagement] Failed to scan companion subtitles in "${dir}":`, err.message);
  }
};

const renameExistingMovies = () => {
  const config = getNamingConfig();
  const movies = db
    .prepare("SELECT id, title, year, file_path FROM movies WHERE file_path IS NOT NULL AND file_path != ''")
    .all();
  const updatePath = db.prepare('UPDATE movies SET file_path = ? WHERE id = ?');
  let renamed = 0;

  for (const movie of movies) {
    if (!fs.existsSync(movie.file_path)) continue;
    const parsed = path.parse(movie.file_path);
    const rawName = config.standardMovieFormat
      .replace(/{Movie Title}/gi, movie.title || 'Unknown')
      .replace(/{Release Year}/gi, movie.year || '');
    const newBase = sanitizeTitle(rawName, config).trim();
    if (!newBase) continue;

    const destPath = path.join(parsed.dir, `${newBase}${parsed.ext}`);
    if (path.resolve(movie.file_path) === path.resolve(destPath) || fs.existsSync(destPath)) continue;

    try {
      fs.renameSync(movie.file_path, destPath);
      updatePath.run(destPath, movie.id);
      renameCompanionSubtitles(parsed.dir, parsed.name, newBase, 'movie', movie.id);
      renamed++;
    } catch (err) {
      console.warn(`[MediaManagement] Failed to rename movie #${movie.id}:`, err.message);
    }
  }

  return { renamed };
};

const renameExistingEpisodes = () => {
  const config = getNamingConfig();
  const episodes = db
    .prepare(`
      SELECT e.id, e.season_number, e.episode_number, e.title AS episode_title, e.file_path,
             s.title AS show_title, s.year AS show_year
      FROM episodes e
      JOIN shows s ON e.show_id = s.id
      WHERE e.file_path IS NOT NULL AND e.file_path != ''
    `)
    .all();
  const updatePath = db.prepare('UPDATE episodes SET file_path = ? WHERE id = ?');
  let renamed = 0;

  for (const ep of episodes) {
    if (!fs.existsSync(ep.file_path)) continue;
    const parsed = path.parse(ep.file_path);
    const sNum = String(ep.season_number ?? 0).padStart(2, '0');
    const eNum = String(ep.episode_number ?? 0).padStart(2, '0');
    const rawName = config.standardEpisodeFormat
      .replace(/{Show Title}|{Series Title}/gi, ep.show_title || 'Unknown')
      .replace(/{Release Year}/gi, ep.show_year || '')
      .replace(/{Season}/gi, sNum)
      .replace(/{Episode}/gi, eNum)
      .replace(/{Episode Title}/gi, ep.episode_title || 'Episode');
    const newBase = sanitizeTitle(rawName, config).trim();
    if (!newBase) continue;

    const destPath = path.join(parsed.dir, `${newBase}${parsed.ext}`);
    if (path.resolve(ep.file_path) === path.resolve(destPath) || fs.existsSync(destPath)) continue;

    try {
      fs.renameSync(ep.file_path, destPath);
      updatePath.run(destPath, ep.id);
      renameCompanionSubtitles(parsed.dir, parsed.name, newBase, 'episode', ep.id);
      renamed++;
    } catch (err) {
      console.warn(`[MediaManagement] Failed to rename episode #${ep.id}:`, err.message);
    }
  }

  return { renamed };
};

module.exports = {
  init,
  runMediaManagement,
  getNamingConfig,
  sanitizeTitle,
  formatSeriesFolder,
  resetDownloadsNotInClient,
  matchMovieToTorrent,
  matchEpisodeToTorrent,
  matchSeasonPackToTorrent,
  renameExistingMovies,
  renameExistingEpisodes
};
