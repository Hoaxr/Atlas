const axios = require('axios');
const db = require('../config/database');
const { getSetting } = require('../utils/settings');
const { parseResolution: parseQuality, getResolutionRank, hasUnexpectedTrailingTvTitleWords } = require('../utils/mediaParsing');

// ─── Circuit breaker for Prowlarr ─────────────────────────────────────

const CIRCUIT_BREAKER = {
  failures: 0,
  maxFailures: 3,
  cooldownMs: 5 * 60 * 1000, // 5 minutes
  openUntil: null,
};

const isCircuitOpen = () => {
  if (CIRCUIT_BREAKER.openUntil && Date.now() < CIRCUIT_BREAKER.openUntil) {
    const remaining = Math.ceil((CIRCUIT_BREAKER.openUntil - Date.now()) / 1000);
    console.warn(`[IndexerService] Circuit breaker open — skipping search (${remaining}s remaining in cooldown)`);
    return true;
  }
  return false;
};

const recordFailure = () => {
  CIRCUIT_BREAKER.failures++;
  if (CIRCUIT_BREAKER.failures >= CIRCUIT_BREAKER.maxFailures) {
    CIRCUIT_BREAKER.openUntil = Date.now() + CIRCUIT_BREAKER.cooldownMs;
    console.error(`[IndexerService] Circuit breaker OPEN — ${CIRCUIT_BREAKER.maxFailures} consecutive failures. Pausing searches for ${CIRCUIT_BREAKER.cooldownMs / 1000}s.`);
    try {
      const eventBus = require('./eventBus');
      eventBus.error('Indexer circuit breaker tripped', {
        failures: CIRCUIT_BREAKER.failures,
        message: `Prowlarr indexer failed ${CIRCUIT_BREAKER.maxFailures} consecutive times. Circuit breaker opened for ${CIRCUIT_BREAKER.cooldownMs / 1000}s.`
      });
    } catch { /* ignore */ }
  }
};

const recordSuccess = () => {
  if (CIRCUIT_BREAKER.failures > 0 || CIRCUIT_BREAKER.openUntil) {
    console.log('[IndexerService] Circuit breaker reset — Prowlarr is reachable again.');
  }
  CIRCUIT_BREAKER.failures = 0;
  CIRCUIT_BREAKER.openUntil = null;
};

const getCircuitStatus = () => ({
  failures: CIRCUIT_BREAKER.failures,
  open: isCircuitOpen(),
  cooldownRemaining: CIRCUIT_BREAKER.openUntil ? Math.max(0, Math.ceil((CIRCUIT_BREAKER.openUntil - Date.now()) / 1000)) : 0,
});

const cleanTitle = (title) =>
  (title || '')
    .replace(/&/g, ' and ')
    .replace(/'/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const tokenizeTitle = (str) =>
  (str || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['"]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const findTokenSequenceMatch = (resultWords, expectedWords) => {
  if (expectedWords.length === 0 || resultWords.length < expectedWords.length) return -1;
  for (let i = 0; i <= resultWords.length - expectedWords.length; i++) {
    let isMatch = true;
    for (let j = 0; j < expectedWords.length; j++) {
      if (resultWords[i + j] !== expectedWords[j]) {
        isMatch = false;
        break;
      }
    }
    if (isMatch) return i;
  }
  return -1;
};

// Stricter artist match: the artist token sequence must appear at a word
// boundary — i.e. the token immediately before the match (if any) must NOT be
// a plain word token. This prevents "Burial" matching inside "After the Burial".
// We consider the sequence to be boundary-safe when it starts at position 0,
// or is preceded by a separator word like "the", "a", "an", or any token that
// is a known prefix word. In practice, for single-word artists the simplest
// sufficient rule is: the match must start at the very beginning of the token
// array, OR the preceding token must be a non-artist separator. To avoid
// over-fitting we simply check that the token RIGHT before the match is not
// an alphabetic word (i.e. the artist appears at the start of the token stream
// or right after punctuation/year/format tokens).
const artistTokensMatch = (resultWords, artistWords) => {
  const idx = findTokenSequenceMatch(resultWords, artistWords);
  if (idx === -1) return false;
  if (idx === 0) return true; // starts at beginning — clean match
  // The token before the matched sequence must be a non-alpha separator
  // token (e.g. a year like "2024", or a format tag) not a plain word,
  // otherwise we'd be matching inside a longer artist name.
  const preceding = resultWords[idx - 1];
  return !/^[a-z]+$/.test(preceding); // only letters → it's a word → reject
};

// Extract a 4-digit release year (1900-2099) from a release title
const extractReleaseYear = (title) => {
  const match = title.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? parseInt(match[1], 10) : null;
};

// A release is an individual episode (rather than a full season pack) when its
// title carries an SxxExx or xxXxx episode marker.
const isEpisodeRelease = (title) => {
  const t = (title || '').toLowerCase();
  return /\bs\d{1,2}[._ -]?e\d{1,2}\b/.test(t) || /\b\d{1,2}x\d{1,2}\b/.test(t) || /\bep?\d{1,3}\b/.test(t) && /s\d{1,2}/.test(t);
};

// Dangerous file extensions and fake/spam honeypot terms (.exe, .zipx, fake MeGusta zipx bot releases, etc.)
const DANGEROUS_EXTS = /\.(exe|bat|cmd|com|msi|scr|pif|vbs|ps1|jar|lnk|url|app|dmg|sh|bin|reg|hta|jse|wsf|wsh|msc|cpl|apk)\b/i;
const FAKE_RELEASE_TERMS = /\b(zipx)\b/i;

const isMaliciousOrFakeRelease = (title, categories = [], extra = {}) => {
  if (!title) return false;
  if (DANGEROUS_EXTS.test(title) || FAKE_RELEASE_TERMS.test(title)) return true;

  if (extra?.fileName && DANGEROUS_EXTS.test(extra.fileName)) return true;
  if (extra?.link && DANGEROUS_EXTS.test(decodeURIComponent(extra.link))) return true;

  // Software / PC categories (4000-4999 in Torznab/Newznab) must never be accepted for media
  if (Array.isArray(categories) && categories.length > 0) {
    const isSoftwareCat = categories.some(c => {
      const catId = typeof c === 'object' ? c?.id : Number(c);
      return catId >= 4000 && catId < 5000;
    });
    if (isSoftwareCat) {
      const hasMediaCat = categories.some(c => {
        const catId = typeof c === 'object' ? c?.id : Number(c);
        return (catId >= 2000 && catId < 3000) || (catId >= 5000 && catId < 6000) || (catId >= 3000 && catId < 4000) || (catId >= 7000 && catId < 8000);
      });
      if (!hasMediaCat) return true;
    }
  }

  return false;
};

// Video release detection for music searches — concerts, music videos, DVD/Blu-ray discs, and video files
const VIDEO_MUSIC_TERMS = /\b(dvd[59]?|dvdrip|dvdr|mdvdr|bluray|blu-ray|bdrip|brrip|bd25|bd50|vob|m2ts|iso|video[._ -]?ts)\b/i;
const VIDEO_MUSIC_CODECS = /\b(2160p|1080[pi]|720p|576[pi]|480[pi]|x264|x265|h264|h265|hevc|avc|xvid|divx|ntsc|pal)\b/i;
const VIDEO_MUSIC_KEYWORDS = /\b(music\s*videos?|the\s*videos|video\s*collection|concert\s*film|live\s*concert\s*video|live\s*at\s*.*(?:dvd|bluray))\b/i;
const VIDEO_EXTENSIONS = /\.(iso|vob|mkv|mp4|avi|mov|wmv|m4v|mpg|mpeg)$/i;

const isVideoMusicRelease = (title, categories = []) => {
  if (!title) return false;

  // Category check: Prowlarr/Torznab 3030 is Audio/Video (concerts/music videos), 1000-2999 are Movies/TV
  if (Array.isArray(categories)) {
    const hasOnlyVideoCat = categories.some(c => {
      const catId = typeof c === 'object' ? c?.id : Number(c);
      return catId === 3030 || (catId >= 1000 && catId < 3000);
    });
    const hasAudioCat = categories.some(c => {
      const catId = typeof c === 'object' ? c?.id : Number(c);
      return catId === 3000 || catId === 3010 || catId === 3020 || catId === 3040 || catId === 3050;
    });
    if (hasOnlyVideoCat && !hasAudioCat) return true;
  }

  const t = title.toLowerCase();

  if (VIDEO_MUSIC_TERMS.test(t)) return true;
  if (VIDEO_MUSIC_KEYWORDS.test(t)) return true;
  if (VIDEO_EXTENSIONS.test(title.trim())) return true;

  // If title has video codecs/resolutions and no explicit audio file extension
  if (VIDEO_MUSIC_CODECS.test(t) && !/\.(flac|mp3|m4a|aac|ogg|opus|wav|alac|ape|wv)$/i.test(title.trim())) {
    return true;
  }

  return false;
};

// ─── Prowlarr JSON Search ─────────────────────────────────────────────

// ─── Direct Torznab / Newznab / Jackett RSS Parser ─────────────────────────────

const XML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
};

const decodeXmlEntities = (str) =>
  String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(amp|lt|gt|quot|#39|apos);/g, (m) => XML_ENTITIES[m] || m)
    .trim();

const extractTag = (block, tagName) => {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
};

const parseTorznabXml = (xml, indexer = {}) => {
  if (!xml || typeof xml !== 'string') return [];
  const items = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;

  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTag(block, 'title');
    if (!title) continue;

    const guid = extractTag(block, 'guid');
    const linkTag = extractTag(block, 'link');
    const comments = extractTag(block, 'comments');
    const pubDate = extractTag(block, 'pubDate');
    const rawSize = extractTag(block, 'size');

    let enclosureUrl = '';
    let enclosureLength = 0;
    let enclosureType = '';
    const encMatch = block.match(/<enclosure\b([^>]*)\/?>(?:<\/enclosure>)?/i);
    if (encMatch) {
      const attrs = encMatch[1];
      const urlM = attrs.match(/\burl=["']([^"']+)["']/i);
      const lenM = attrs.match(/\blength=["']([^"']+)["']/i);
      const typeM = attrs.match(/\btype=["']([^"']+)["']/i);
      if (urlM) enclosureUrl = decodeXmlEntities(urlM[1]);
      if (lenM) enclosureLength = parseInt(lenM[1], 10) || 0;
      if (typeM) enclosureType = typeM[1].toLowerCase();
    }

    const attrsMap = {};
    const categories = [];
    const attrRe = /<(?:torznab|newznab):attr\b([^>]*)\/?>(?:<\/(?:torznab|newznab):attr>)?/gi;
    let attrM;
    while ((attrM = attrRe.exec(block)) !== null) {
      const a = attrM[1];
      const nameM = a.match(/\bname=["']([^"']+)["']/i);
      const valM = a.match(/\bvalue=["']([^"']+)["']/i);
      if (nameM && valM) {
        const key = nameM[1].toLowerCase();
        const val = decodeXmlEntities(valM[1]);
        if (key === 'category') {
          const catId = parseInt(val, 10);
          if (!Number.isNaN(catId)) categories.push({ id: catId });
        } else {
          attrsMap[key] = val;
        }
      }
    }

    const size = parseInt(attrsMap.size || rawSize, 10) || enclosureLength || 0;
    const seeders = parseInt(attrsMap.seeders, 10) || 0;
    const peers = parseInt(attrsMap.peers, 10) || 0;
    const leechers = parseInt(attrsMap.leechers, 10) || Math.max(0, peers - seeders);
    const link = attrsMap.magneturl || enclosureUrl || linkTag || comments || null;

    const typeLower = (indexer.type || '').toLowerCase();
    let protocol = typeLower === 'newznab' ? 'usenet' : 'torrent';
    if (enclosureType.includes('nzb') || (link && link.toLowerCase().includes('.nzb'))) {
      protocol = 'usenet';
    } else if (link && link.startsWith('magnet:')) {
      protocol = 'torrent';
    }

    const flags = [];
    if (attrsMap.downloadvolumefactor === '0') flags.push('freeleech');

    items.push({
      guid: guid || comments || link || `${title}-${size}`,
      title,
      size,
      seeders,
      leechers,
      publishDate: pubDate || null,
      age: null,
      ageHours: null,
      protocol,
      indexerFlags: flags,
      infoUrl: comments || (linkTag && !linkTag.startsWith('magnet:') ? linkTag : null),
      link,
      indexer: indexer.name || 'Direct Indexer',
      categories,
    });
  }

  return items;
};

const searchDirectIndexer = async (indexer, query, type = 'search') => {
  const startMs = Date.now();
  const baseUrl = String(indexer.url || '').trim().replace(/\/+$/, '');
  const sep = baseUrl.includes('?') ? '&' : '?';
  const params = new URLSearchParams({ t: 'search', q: query });
  if (indexer.api_key) params.set('apikey', indexer.api_key);
  const url = `${baseUrl}${sep}${params.toString()}`;

  try {
    const res = await axios.get(url, {
      timeout: 30000,
      headers: { 'User-Agent': 'Atlas/1.0' },
      responseType: 'text',
    });
    const elapsed = Date.now() - startMs;
    const parsed = parseTorznabXml(res.data, indexer);

    setImmediate(() => {
      try {
        db.prepare(
          'INSERT INTO indexer_stats (indexer_name, media_type, response_time_ms, success, results_count) VALUES (?, ?, ?, ?, ?)'
        ).run(indexer.name || indexer.type || 'Direct Indexer', type, elapsed, 1, parsed.length);
      } catch { /* ignore stats error */ }
    });

    return parsed;
  } catch (err) {
    const elapsed = Date.now() - startMs;
    try {
      db.prepare(
        'INSERT INTO indexer_stats (indexer_name, media_type, response_time_ms, success, results_count, error_message) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(indexer.name || indexer.type || 'Direct Indexer', type, elapsed, 0, 0, err.message);
    } catch { /* ignore stats error */ }
    throw err;
  }
};

const fetchProwlarrResults = async (query, type = 'search') => {
  if (isCircuitOpen()) {
    const err = new Error('Prowlarr is temporarily unavailable (circuit breaker open). Please try again shortly.');
    err.statusCode = 503;
    throw err;
  }

  const prowlarrUrl = getSetting('prowlarrUrl');
  const prowlarrApiKey = getSetting('prowlarrApiKey');
  if (!prowlarrUrl || !prowlarrApiKey) return [];

  const startMs = Date.now();
  try {
    const baseUrl = prowlarrUrl.replace(/\/$/, '');
    const params = new URLSearchParams({
      query,
      type
    });

    const url = `${baseUrl}/api/v1/search?${params}`;
    const res = await axios.get(url, {
      timeout: 45000,
      headers: {
        'X-Api-Key': prowlarrApiKey,
        'User-Agent': 'Atlas/1.0'
      },
    });
    const elapsed = Date.now() - startMs;

    recordSuccess();

    if (!Array.isArray(res.data)) return [];

    const indexerCounts = {};
    const parsed = res.data.map(item => {
      if (item.indexer) {
        indexerCounts[item.indexer] = (indexerCounts[item.indexer] || 0) + 1;
      }
      let link = item.magnetUrl;
      if (!link && item.downloadUrl) {
        link = item.downloadUrl;
        // Only attach the Prowlarr API key when downloadUrl shares Prowlarr's origin
        try {
          if (new URL(link).origin === new URL(prowlarrUrl).origin) {
            link += `${link.includes('?') ? '&' : '?'}apikey=${encodeURIComponent(prowlarrApiKey)}`;
          }
        } catch { /* leave link unchanged if malformed */ }
      }
      if (!link) link = item.infoUrl;

      let protocol = (item.protocol || '').toLowerCase();
      if (!protocol) {
        if (link && link.startsWith('magnet:')) protocol = 'torrent';
        else if (item.downloadUrl && item.downloadUrl.toLowerCase().includes('.nzb')) protocol = 'usenet';
        else protocol = 'torrent';
      }

      const flags = Array.isArray(item.indexerFlags)
        ? item.indexerFlags.map(f => String(f).toLowerCase())
        : [];
      if (item.indexerFlags && typeof item.indexerFlags === 'number') {
        if ((item.indexerFlags & 1) !== 0) flags.push('freeleech');
      }

      return {
        guid: item.guid || item.infoUrl || item.downloadUrl || `${item.title}-${item.size}`,
        title: item.title,
        size: item.size || 0,
        seeders: typeof item.seeders === 'number' ? item.seeders : 0,
        leechers: typeof item.leechers === 'number' ? item.leechers : 0,
        publishDate: item.publishDate || null,
        age: typeof item.age === 'number' ? item.age : null,
        ageHours: typeof item.ageHours === 'number' ? item.ageHours : null,
        protocol,
        indexerFlags: flags,
        infoUrl: item.infoUrl || item.commentUrl || null,
        link,
        indexer: item.indexer,
        categories: item.categories || [],
      };
    });

    // Log stats asynchronously
    setImmediate(() => {
      try {
        const stmt = db.prepare('INSERT INTO indexer_stats (indexer_name, media_type, response_time_ms, success, results_count) VALUES (?, ?, ?, ?, ?)');
        db.transaction(() => {
          stmt.run('Prowlarr (Aggregated)', type, elapsed, 1, parsed.length);
          for (const [idxName, count] of Object.entries(indexerCounts)) {
            stmt.run(idxName, type, elapsed, 1, count);
          }
        })();
      } catch (err) {
        console.error('[IndexerService] Failed to log indexer_stats:', err.message);
      }
    });

    return parsed;
  } catch (err) {
    const elapsed = Date.now() - startMs;
    recordFailure();
    try {
      db.prepare('INSERT INTO indexer_stats (indexer_name, media_type, response_time_ms, success, results_count, error_message) VALUES (?, ?, ?, ?, ?, ?)')
        .run('Prowlarr (Aggregated)', type, elapsed, 0, 0, err.message);
    } catch {
      // ignore db error
    }
    console.error(`[IndexerService] Prowlarr search failed:`, err.message);

    let message = `Prowlarr search failed: ${err.message}`;
    let statusCode = 502;

    if (err.code === 'ECONNABORTED' || (err.message && err.message.toLowerCase().includes('timeout'))) {
      message = 'Prowlarr search timed out. One or more indexers took too long to respond.';
      statusCode = 504;
    } else if (err.response?.status) {
      statusCode = (err.response.status === 401 || err.response.status === 403) ? 502 : err.response.status;
      message = `Prowlarr returned HTTP ${err.response.status}: ${err.response.statusText || err.message}`;
    }

    const customErr = new Error(message, { cause: err });
    customErr.statusCode = statusCode;
    throw customErr;
  }
};

const searchProwlarr = async (query, type = 'search') => {
  const prowlarrUrl = getSetting('prowlarrUrl');
  const prowlarrApiKey = getSetting('prowlarrApiKey');
  const hasProwlarr = Boolean(prowlarrUrl && prowlarrApiKey);

  let directIndexers;
  try {
    directIndexers = db.prepare('SELECT id, name, url, api_key, type FROM indexers').all();
  } catch {
    directIndexers = [];
  }

  if (!hasProwlarr && directIndexers.length === 0) {
    const err = new Error('No indexers are configured. Please configure Prowlarr or add a Torznab/Newznab/Jackett indexer in Settings.');
    err.statusCode = 400;
    throw err;
  }

  const tasks = [];
  if (hasProwlarr) tasks.push(fetchProwlarrResults(query, type));
  for (const idx of directIndexers) {
    tasks.push(searchDirectIndexer(idx, query, type));
  }

  const settled = await Promise.allSettled(tasks);
  const results = [];
  let anySuccess = false;
  let firstError = null;

  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      anySuccess = true;
      results.push(...outcome.value);
    } else if (!firstError) {
      firstError = outcome.reason;
    }
  }

  if (!anySuccess && firstError) {
    throw firstError;
  }

  return results;
};

// ─── Filter & Sort ────────────────────────────────────────────────────────────

const getEnabledReleaseProfiles = () => {
  try {
    return db.prepare(`
      SELECT rp.*, i.name as indexer_name 
      FROM release_profiles rp 
      LEFT JOIN indexers i ON rp.indexer_id = i.id 
      WHERE rp.enabled = 1
    `).all().map(p => ({
      ...p,
      must_contain: JSON.parse(p.must_contain || '[]').map(t => t.toLowerCase()),
      must_contain_any: JSON.parse(p.must_contain_any || '[]').map(t => t.toLowerCase()),
      must_not_contain: JSON.parse(p.must_not_contain || '[]').map(t => t.toLowerCase()),
    }));
  } catch {
    return [];
  }
};

const matchesReleaseProfiles = (titleLower, indexerName, type, releaseProfiles) => {
  for (const rp of releaseProfiles) {
    if (rp.apply_to && rp.apply_to !== 'all' && rp.apply_to !== type) continue;
    if (rp.indexer_name && rp.indexer_name !== indexerName) continue;
    if (rp.must_not_contain.length > 0 && rp.must_not_contain.some(t => titleLower.includes(t))) return false;
    if (rp.must_contain.length > 0 && !rp.must_contain.every(t => (t.includes('|') ? t.split('|').some(alt => alt.trim() && titleLower.includes(alt.trim())) : titleLower.includes(t)))) return false;
    if (rp.must_contain_any?.length > 0 && !rp.must_contain_any.some(t => titleLower.includes(t))) return false;
  }
  return true;
};

const filterAndSortResults = (results, profile, type, currentQuality = null, isManualSearch = false, expectedTitle = null, expectedYear = null, options = null) => {
  const releaseProfiles = !isManualSearch ? getEnabledReleaseProfiles() : [];

  const camTerms = /\b(cam|ts|telesync|hdts|hdcam|hc|telecine|tc|workprint|wp|screener|scr)\b/;
  let camFiltered = 0;
  let dangerousFiltered = 0;
  let filtered = results.filter(r => {
    // Block torrents containing dangerous file extensions, software categories, or fake/spam honeypot markers
    if (isMaliciousOrFakeRelease(r.title, r.categories, { link: r.link })) { dangerousFiltered++; return false; }

    // Block suspiciously small fake torrents during automated background searches
    if (!isManualSearch && r.size && r.size > 0) {
      const minSizeBytes = (type === 'movie' || type === 'movies') ? 150 * 1024 * 1024 : 35 * 1024 * 1024;
      if (r.size < minSizeBytes) return false;
    }

    // Require at least 1 seeder for automated background downloads
    if (!isManualSearch && (!r.seeders || r.seeders < 1)) return false;
    if (expectedTitle) {
      const expectedWords = tokenizeTitle(expectedTitle);
      const cleanReleaseTitle = r.title.replace(/\[.*?\]|\(.*?\)/g, '').trim();
      const resultWords = tokenizeTitle(cleanReleaseTitle);

      let matchIdx = findTokenSequenceMatch(resultWords, expectedWords);
      let matchedResultWords = resultWords;
      let matchedExpectedLen = expectedWords.length;

      // If no direct sequence match and either title has 'and', try matching with 'and' omitted
      if (matchIdx === -1 && (expectedWords.includes('and') || resultWords.includes('and'))) {
        const expectedWithoutAnd = expectedWords.filter(w => w !== 'and');
        const resultWithoutAnd = resultWords.filter(w => w !== 'and');
        matchIdx = findTokenSequenceMatch(resultWithoutAnd, expectedWithoutAnd);
        matchedResultWords = resultWithoutAnd;
        matchedExpectedLen = expectedWithoutAnd.length;
      }

      if (matchIdx === -1) return false;

      // For single-word titles (e.g. "Silo"), allow match within the first 2 positions.
      // Torrent titles often have a year, resolution, or group prefix that survives
      // the bracket-strip above, so a strict position-0 guard causes false rejections.
      if (expectedWords.length === 1) {
        if (matchIdx > 2) return false;
      } else {
        // For multi-word titles, allow within first 3 positions
        if (matchIdx > 3) return false;
      }

      // Prevent prefix collisions on TV shows (e.g. "Harry Potter" matching "Harry Potter: Wizards of Baking")
      if (type === 'shows' && hasUnexpectedTrailingTvTitleWords(matchedResultWords.slice(matchIdx + matchedExpectedLen))) {
        return false;
      }

      // For TV shows, reject releases from an older series/anime (e.g. Lupin 1971/2015 vs Lupin 2021)
      if (type === 'shows' && options?.minYear) {
        const releaseYear = extractReleaseYear(r.title);
        if (releaseYear && releaseYear < options.minYear - 1) return false;
      }

      // Reject Anime-only (5070) releases when searching for a non-animated TV show
      if (type === 'shows' && options?.isAnimation === false && Array.isArray(r.categories) && r.categories.length > 0) {
        const catIds = r.categories.map(c => (typeof c === 'object' ? c?.id : Number(c))).filter(n => !Number.isNaN(n));
        const hasAnimeCat = catIds.includes(5070);
        const hasLiveActionTvCat = catIds.some(id => id === 5030 || id === 5040 || id === 5045 || id === 5010);
        if (hasAnimeCat && !hasLiveActionTvCat) return false;
      }

      // Validate year if expected — allow ±2 years for edge cases
      if (expectedYear) {
        const releaseYear = extractReleaseYear(r.title);
        if (releaseYear && Math.abs(releaseYear - expectedYear) > 2) return false;
      }
    }

    const titleLower = r.title.toLowerCase();
    if (camTerms.test(titleLower)) {
      if (!isManualSearch) {
        camFiltered++;
        return false;
      }
      r.isCam = true;
    }

    if (!isManualSearch && !matchesReleaseProfiles(titleLower, r.indexer, type, releaseProfiles)) {
      return false;
    }
    return true;
  });

  if (!profile || !profile.qualities) {
    filtered.sort((a, b) => b.seeders - a.seeders);
  } else {
    let qualities = ['1080p'];
    try { qualities = JSON.parse(profile.qualities); } catch { /* ignore */ }

    if (currentQuality) {
      const currentRank = getResolutionRank(currentQuality);
      const currentIdx = qualities.indexOf(currentQuality);
      filtered = filtered.filter(r => {
        const relQ = parseQuality(r.title);
        const relRank = getResolutionRank(relQ);
        const relIdx = qualities.indexOf(relQ);

        // If resolution rank is known for both, release must be strictly higher rank
        if (relRank !== -1 && currentRank !== -1) {
          return relRank > currentRank;
        }
        // Fallback to profile array ordering: if profile is ordered low-to-high vs high-to-low
        if (relIdx !== -1 && currentIdx !== -1) {
          const isLowToHigh = qualities.length > 1 && getResolutionRank(qualities[0]) < getResolutionRank(qualities[qualities.length - 1]);
          return isLowToHigh ? relIdx > currentIdx : relIdx < currentIdx;
        }
        return false;
      });
    }

    filtered.sort((a, b) => {
      const qA = parseQuality(a.title);
      const qB = parseQuality(b.title);
      const rankA = getResolutionRank(qA);
      const rankB = getResolutionRank(qB);

      // Higher resolution first
      if (rankA !== rankB) {
        return rankB - rankA;
      }
      return b.seeders - a.seeders;
    });
  }

  // Deduplicate: keep highest-seeded per normalized title stem
  // Since array is already sorted by (quality -> seeders), first one we see is the best
  const seen = new Set();
  const deduplicated = [];
  for (const r of filtered) {
    const key = r.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!seen.has(key)) {
      seen.add(key);
      deduplicated.push(r);
    }
  }

  deduplicated._camFiltered = camFiltered;
  deduplicated._dangerousFiltered = dangerousFiltered;
  return deduplicated;
};

// ─── Public API ───────────────────────────────────────────────────────────────

const searchMovie = async (title, year, profile = null, currentQuality = null, isManualSearch = false, _tmdb_id = null, customQuery = null) => {
  if (customQuery && customQuery.trim()) {
    const rawResults = await searchProwlarr(cleanTitle(customQuery), 'movie');
    return filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch);
  }

  const cleanedTitle = cleanTitle(title);
  const rawNoAndTitle = (title || '').replace(/'/g, '').replace(/[^a-zA-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

  let allResults;

  if (year) {
    // Try the given year first
    let rawResults = await searchProwlarr(`${cleanedTitle} ${year}`, 'movie');
    let filtered = filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch, title, year);
    allResults = filtered;

    // If no good results, try the previous year (release may have been grouped differently)
    if (allResults.length === 0) {
      console.log(`[IndexerService] No matches for "${cleanedTitle} ${year}", trying year ${year - 1}`);
      rawResults = await searchProwlarr(`${cleanedTitle} ${year - 1}`, 'movie');
      filtered = filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch, title, year - 1);
      allResults = filtered;
    }

    // If still no good results, try without any year but still validate the year
    if (allResults.length === 0) {
      console.log(`[IndexerService] No matches with year, trying without: "${cleanedTitle}"`);
      rawResults = await searchProwlarr(cleanedTitle, 'movie');
      // Allow years within ±2 of the expected year for the no-year fallback
      filtered = filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch, title, year);
      // If year validation is too strict, fall back to no year check at all
      if (filtered.length === 0) {
        filtered = filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch, title);
      }
      allResults = filtered;
    }

    // If still no results and title contained '&' / 'and', try searching without 'and' (e.g. "Above Below 2015")
    if (allResults.length === 0 && rawNoAndTitle !== cleanedTitle) {
      console.log(`[IndexerService] Trying alternate search without 'and': "${rawNoAndTitle} ${year}"`);
      rawResults = await searchProwlarr(`${rawNoAndTitle} ${year}`, 'movie');
      filtered = filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch, title, year);
      if (filtered.length === 0) {
        rawResults = await searchProwlarr(rawNoAndTitle, 'movie');
        filtered = filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch, title, year);
      }
      allResults = filtered;
    }
  } else {
    let rawResults = await searchProwlarr(cleanedTitle, 'movie');
    allResults = filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch, title);
    if (allResults.length === 0 && rawNoAndTitle !== cleanedTitle) {
      rawResults = await searchProwlarr(rawNoAndTitle, 'movie');
      allResults = filterAndSortResults(rawResults, profile, 'movies', currentQuality, isManualSearch, title);
    }
  }

  return allResults;
};

const searchEpisode = async (showTitle, season, episode, profile = null, currentQuality = null, isManualSearch = false, _tmdb_id = null, customQuery = null, options = null) => {
  if (customQuery && customQuery.trim()) {
    const rawResults = await searchProwlarr(cleanTitle(customQuery), 'tvsearch');
    return filterAndSortResults(rawResults, profile, 'shows', currentQuality, isManualSearch, null, null, options);
  }

  const s = season.toString().padStart(2, '0');
  const e = episode.toString().padStart(2, '0');
  const searchTerm = `${cleanTitle(showTitle)} S${s}E${e}`;

  const results = await searchProwlarr(searchTerm, 'tvsearch');
  return filterAndSortResults(results, profile, 'shows', currentQuality, isManualSearch, showTitle, null, options);
};

const searchShowPack = async (showTitle, profile = null, currentQuality = null, isManualSearch = false, _tmdb_id = null, customQuery = null, options = null) => {
  if (customQuery && customQuery.trim()) {
    const results = await searchProwlarr(cleanTitle(customQuery), 'tvsearch');
    const filtered = filterAndSortResults(results, profile, 'shows', currentQuality, isManualSearch, null, null, options);
    return filtered.filter(r => !isEpisodeRelease(r.title));
  }

  const searchTerm = cleanTitle(showTitle);
  const results = await searchProwlarr(searchTerm, 'tvsearch');
  const filtered = filterAndSortResults(results, profile, 'shows', currentQuality, isManualSearch, showTitle, null, options);
  // Exclude individual episode releases — this search is for full-show packs
  return filtered.filter(r => !isEpisodeRelease(r.title));
};

const searchSeasonPack = async (showTitle, seasonNumber, profile = null, currentQuality = null, isManualSearch = false, _tmdb_id = null, customQuery = null, options = null) => {
  if (customQuery && customQuery.trim()) {
    const rawResults = await searchProwlarr(cleanTitle(customQuery), 'tvsearch');
    const validPacks = (rawResults || []).filter(r => !isEpisodeRelease(r.title));
    return filterAndSortResults(validPacks, profile, 'shows', currentQuality, isManualSearch, showTitle, null, options);
  }

  const s = seasonNumber.toString().padStart(2, '0');
  const searchTerm = `${cleanTitle(showTitle)} S${s}`;
  const rawResults = await searchProwlarr(searchTerm, 'tvsearch');

  const validPacks = (rawResults || []).filter(r => !isEpisodeRelease(r.title));
  return filterAndSortResults(validPacks, profile, 'shows', currentQuality, isManualSearch, showTitle, null, options);
};

const searchGeneric = async (query) => {
  const searchTerm = cleanTitle(query || '');
  const results = await searchProwlarr(searchTerm, 'search');
  return results.sort((a, b) => b.seeders - a.seeders);
};

// ─── Music Search ─────────────────────────────────────────────────────────────

const searchMusic = async (artistName, albumTitle = null, profile = null, isManualSearch = false, customQuery = null) => {
  if (customQuery && customQuery.trim()) {
    const clean = cleanTitle(customQuery);
    let rawResults;
    try {
      rawResults = await searchProwlarr(clean, 'musicsearch');
    } catch {
      rawResults = await searchProwlarr(clean, 'search');
    }
    let filtered = rawResults.filter(r => !isMaliciousOrFakeRelease(r.title, r.categories, { link: r.link }) && !isVideoMusicRelease(r.title, r.categories));
    if (!isManualSearch) {
      filtered = filtered.filter(r => r.seeders && r.seeders >= 1);
    }
    return filtered.sort((a, b) => (b.seeders || 0) - (a.seeders || 0));
  }
  const cleanArtist = cleanTitle(artistName || '');
  const cleanAlbum = albumTitle ? cleanTitle(albumTitle) : null;

  const searchTerm = cleanAlbum
    ? `${cleanArtist} ${cleanAlbum}`
    : cleanArtist;

  let rawResults;
  try {
    rawResults = await searchProwlarr(searchTerm, 'musicsearch');
  } catch {
    // Fallback to generic search if musicsearch isn't supported
    rawResults = await searchProwlarr(searchTerm, 'search');
  }

  if (!rawResults.length && cleanAlbum && isManualSearch) {
    // Only fall back to artist-only search in manual mode — in automated mode
    // an artist-only query returns too many false positives (e.g. searching
    // "Burial" returns "After the Burial" discography packs).
    try {
      rawResults = await searchProwlarr(cleanArtist, 'musicsearch');
    } catch {
      try {
        rawResults = await searchProwlarr(cleanArtist, 'search');
      } catch { /* ignore */ }
    }
  }

  // Filter out malicious releases and video releases for music searches
  let filtered = rawResults.filter(r => !isMaliciousOrFakeRelease(r.title, r.categories, { link: r.link }) && !isVideoMusicRelease(r.title, r.categories));

  // For automated searches, require seeders and apply release profiles
  if (!isManualSearch) {
    const releaseProfiles = getEnabledReleaseProfiles();
    filtered = filtered.filter(r =>
      r.seeders && r.seeders >= 1 &&
      matchesReleaseProfiles((r.title || '').toLowerCase(), r.indexer, 'music', releaseProfiles)
    );
  }

  // If we have an album title, filter to results that mention the artist or album.
  // In automated mode (not manual) BOTH must match to avoid grabbing releases
  // from similarly-named artists (e.g. "After the Burial" when searching "Burial").
  if (cleanAlbum && artistName) {
    const artistWords = tokenizeTitle(artistName);
    const albumWords = tokenizeTitle(albumTitle);
    filtered = filtered.filter(r => {
      const resultWords = tokenizeTitle(r.title);
      const hasArtist = artistTokensMatch(resultWords, artistWords);
      const hasAlbum = findTokenSequenceMatch(resultWords, albumWords) !== -1;
      // Automated: require artist AND album both present to minimise false positives.
      // Manual: relax to OR so users can still browse by just artist or just album.
      return isManualSearch ? (hasArtist || hasAlbum) : (hasArtist && hasAlbum);
    });
  }

  // Apply music quality profile filtering
  if (profile && profile.accepted_formats) {
    let acceptedFormats;
    try { acceptedFormats = JSON.parse(profile.accepted_formats); } catch { acceptedFormats = []; }
    if (acceptedFormats.length > 0) {
      const { parseMusicFormat } = require('../utils/mediaParsing');
      filtered = filtered.filter(r => {
        const fmt = parseMusicFormat(r.title);
        return fmt === 'Unknown' || acceptedFormats.includes(fmt);
      });
    }
  }

  // Sort: prefer lossless (FLAC) then by seeders
  const { parseMusicFormat, parseMusicQualityRank } = require('../utils/mediaParsing');
  filtered.sort((a, b) => {
    const rankA = parseMusicQualityRank(parseMusicFormat(a.title));
    const rankB = parseMusicQualityRank(parseMusicFormat(b.title));
    if (rankA !== rankB) return rankB - rankA;
    return b.seeders - a.seeders;
  });

  // Deduplicate
  const seen = new Set();
  const deduped = [];
  for (const r of filtered) {
    const key = r.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(r);
    }
  }

  return deduped;
};

/**
 * Search indexers for eBooks and Audiobooks via Prowlarr/Torznab.
 */
const searchBooks = async (authorName, bookTitle = null, bookType = 'ebook', isManualSearch = false, customQuery = null) => {
  let rawResults;
  if (customQuery && customQuery.trim()) {
    const clean = customQuery.trim();
    rawResults = await searchProwlarr(clean, 'booksearch');
    if (rawResults.length === 0) {
      rawResults = await searchProwlarr(clean, 'search');
    }
  } else {
    const cleanAuthor = cleanTitle(authorName || '');
    const cleanBook = bookTitle ? cleanTitle(bookTitle) : null;
    const searchTerm = cleanBook ? `${cleanAuthor} ${cleanBook}`.trim() : cleanAuthor;
    if (!searchTerm) return [];

    rawResults = await searchProwlarr(searchTerm, 'booksearch');
    if (rawResults.length === 0) {
      rawResults = await searchProwlarr(searchTerm, 'search');
    }
    if (rawResults.length === 0 && isManualSearch && cleanBook) {
      rawResults = await searchProwlarr(cleanBook, 'search');
    }
  }

  const releaseProfiles = !isManualSearch ? getEnabledReleaseProfiles() : [];
  let filtered = rawResults.filter((r) => {
    if (isMaliciousOrFakeRelease(r.title, r.categories, r)) return false;
    if (!isManualSearch && !matchesReleaseProfiles((r.title || '').toLowerCase(), r.indexer, 'books', releaseProfiles)) return false;
    if (Array.isArray(r.categories) && r.categories.length > 0) {
      const hasBookOrAudioCat = r.categories.some((c) => {
        const catId = typeof c === 'object' ? c?.id : Number(c);
        return (catId >= 7000 && catId < 8000) || catId === 3030 || catId === 3000 || catId === 8000;
      });
      const hasVideoCat = r.categories.some((c) => {
        const catId = typeof c === 'object' ? c?.id : Number(c);
        return (catId >= 2000 && catId < 3000) || (catId >= 5000 && catId < 6000);
      });
      if (hasVideoCat && !hasBookOrAudioCat) return false;
    }
    if (bookType === 'audiobook' && !isManualSearch) {
      const t = (r.title || '').toLowerCase();
      const looksAudio = /\b(m4b|mp3|audiobook|audio\s*book|flac|unabridged)\b/i.test(t) ||
        (Array.isArray(r.categories) && r.categories.some((c) => (typeof c === 'object' ? c?.id : Number(c)) === 3030));
      if (!looksAudio) return false;
    }
    return true;
  });

  if (bookTitle && !(customQuery && customQuery.trim())) {
    const authorWords = tokenizeTitle(authorName || '');
    const bookWords = tokenizeTitle(bookTitle);
    filtered = filtered.filter((r) => {
      const resultWords = tokenizeTitle(r.title);
      const hasAuthor = authorWords.length > 0 && findTokenSequenceMatch(resultWords, authorWords) !== -1;
      const hasBook = bookWords.length > 0 && findTokenSequenceMatch(resultWords, bookWords) !== -1;
      return isManualSearch ? (hasAuthor || hasBook) : (hasAuthor && hasBook);
    });
  }

  filtered.sort((a, b) => (b.seeders || 0) - (a.seeders || 0));

  const seen = new Set();
  const deduped = [];
  for (const r of filtered) {
    const key = (r.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(r);
    }
  }
  return deduped;
};

module.exports = {
  searchMovie,
  searchEpisode,
  searchShowPack,
  searchSeasonPack,
  searchGeneric,
  searchMusic,
  searchBooks,
  isVideoMusicRelease,
  isMaliciousOrFakeRelease,
  parseQuality,
  getCircuitStatus,
  filterAndSortResults,
  parseTorznabXml,
  getEnabledReleaseProfiles,
  matchesReleaseProfiles,
};

