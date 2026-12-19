/**
 * musicMetadataService.js
 * MusicBrainz REST API wrapper.
 * Free API — no API key required.
 * Rate limit: 1 request/second (enforced below).
 * Docs: https://musicbrainz.org/doc/MusicBrainz_API
 */

const axios = require('axios');
const { getSetting } = require('../utils/settings');
const { safeLogValue } = require('../utils/safeLog');

const MB_BASE = 'https://musicbrainz.org/ws/2';
const CAA_BASE = 'https://coverartarchive.org';
const USER_AGENT = 'AtlasMediaManager/1.0.0 ( contact@atlas-media.org )';

// ── In-memory cache ──────────────────────────────────────────────────────────
const cache = new Map();
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

const getCached = (key) => {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.ts < CACHE_TTL) return entry.data;
  return null;
};
const setCached = (key, data) => {
  if (cache.size >= 500) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, { data, ts: Date.now() });
};

// ── Rate limiter — MusicBrainz requires ≤1 req/s ────────────────────────────
let lastRequestAt = 0;
const MIN_GAP_MS = 1100;

const throttledGet = async (url, params = {}, maxRetries = 3) => {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const now = Date.now();
    const gap = now - lastRequestAt;
    if (gap < MIN_GAP_MS) {
      await new Promise(r => setTimeout(r, MIN_GAP_MS - gap));
    }
    lastRequestAt = Date.now();

    try {
      const res = await axios.get(url, {
        params: { ...params, fmt: 'json' },
        headers: { 'User-Agent': USER_AGENT },
        timeout: 15000,
      });
      return res.data;
    } catch (err) {
      const status = err.response?.status;
      if ((status === 503 || status === 429) && attempt < maxRetries) {
        const backoffMs = attempt * 1500;
        console.warn('%s', safeLogValue(`[MusicMetadata] MusicBrainz ${status} on ${url}, retrying in ${backoffMs}ms (attempt ${attempt}/${maxRetries})...`).replace(/\n|\r/g, ''));
        await new Promise(r => setTimeout(r, backoffMs));
        continue;
      }
      throw err;
    }
  }
};

// ── Artist Search ─────────────────────────────────────────────────────────────

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Normalizes an artist name for robust comparison by:
 * - Decomposing unicode and stripping diacritics / accents (e.g. Ÿ -> Y, é -> e, ö -> o)
 * - Lowercasing
 * - Replacing various dashes / hyphens with space
 * - Stripping non-alphanumeric characters
 * - Collapsing multiple spaces
 */
const normalizeArtistName = (str) => {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212-]/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Finds the best matching artist from a MusicBrainz search result list.
 * Prioritizes:
 * 1. Exact normalized matches on name or sortName, sorted by highest MB score.
 * 2. Partial / word boundary matches, sorted by highest MB score.
 * 3. Fallback to the top MusicBrainz search result.
 */
const findBestArtistMatch = (query, mbResults = []) => {
  if (!mbResults || mbResults.length === 0) return null;
  const qNorm = normalizeArtistName(query);
  const qCompact = qNorm.replace(/\s+/g, '');
  if (!qNorm) return mbResults[0];

  // 1. Exact normalized match on name or sortName (e.g. 'JAŸ-Z' -> 'jay z' matches 'Jay Z' -> 'jay z')
  const exactMatches = mbResults.filter(r => {
    const nameNorm = normalizeArtistName(r.name);
    const sortNorm = normalizeArtistName(r.sortName);
    return nameNorm === qNorm ||
           (qCompact && nameNorm.replace(/\s+/g, '') === qCompact) ||
           sortNorm === qNorm ||
           (qCompact && sortNorm.replace(/\s+/g, '') === qCompact);
  });

  if (exactMatches.length > 0) {
    exactMatches.sort((a, b) => (b.score || 0) - (a.score || 0));
    return exactMatches[0];
  }

  // 2. Partial match
  const partialMatches = mbResults.filter(r => {
    const nameNorm = normalizeArtistName(r.name);
    return nameNorm.startsWith(qNorm) || qNorm.startsWith(nameNorm);
  });

  if (partialMatches.length > 0) {
    partialMatches.sort((a, b) => (b.score || 0) - (a.score || 0));
    return partialMatches[0];
  }

  // 3. Fallback: top MusicBrainz result
  return mbResults[0];
};

const searchArtist = async (query) => {
  if (!query || !query.trim()) return [];
  const trimmed = query.trim();

  // If the user pasted a direct MusicBrainz Artist MBID, fetch it directly
  if (UUID_REGEX.test(trimmed)) {
    try {
      const artist = await getArtistById(trimmed);
      return [{
        mbid: artist.mbid,
        name: artist.name,
        sortName: artist.sortName,
        disambiguation: artist.disambiguation || '',
        country: artist.country || '',
        type: artist.type || '',
        score: 100,
      }];
    } catch (e) {
      console.warn(`[MusicMetadata] Direct artist lookup failed for MBID ${trimmed}:`, e.message);
    }
  }

  const cacheKey = `search:artist:${trimmed}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await throttledGet(`${MB_BASE}/artist`, { query: trimmed, limit: 10 });

  const results = (data.artists || []).map(a => ({
    mbid: a.id,
    name: a.name,
    sortName: a['sort-name'],
    disambiguation: a.disambiguation || '',
    country: a.country || '',
    type: a.type || '',
    score: a.score || 0,
  }));

  setCached(cacheKey, results);
  return results;
};

const getCachedArtistById = (mbid) => (mbid ? getCached(`artist:${mbid}`) : null);

const getArtistById = async (mbid) => {
  const cacheKey = `artist:${mbid}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await throttledGet(`${MB_BASE}/artist/${mbid}`, {
    inc: 'release-groups+genres+ratings+aliases',
  });

  let overview = data.annotation || '';
  if (!overview) {
    overview = (await getArtistBio(data.id, data.name)) || '';
  }

  const result = {
    mbid: data.id,
    name: data.name,
    sortName: data['sort-name'],
    disambiguation: data.disambiguation || '',
    overview,
    country: data.country || '',
    type: data.type || '',
    genres: (data.genres || []).map(g => g.name),
    rating: data.rating ? data.rating.value : 0,
    releaseGroups: (data['release-groups'] || []).map(rg => ({
      mbid: rg.id,
      title: rg.title,
      albumType: rg['primary-type'] || 'Album',
      secondaryTypes: rg['secondary-types'] || [],
      year: rg['first-release-date'] ? parseInt(rg['first-release-date'].split('-')[0], 10) : null,
      releaseDate: rg['first-release-date'] || null,
      genres: (rg.genres || []).map(g => g.name),
    })),
  };

  setCached(cacheKey, result);
  return result;
};

// ── Album / Release Group Search ──────────────────────────────────────────────

const searchAlbum = async (artistName, albumTitle) => {
  let query;
  if (albumTitle && artistName) {
    const cleanAlbum = albumTitle.replace(/["+]/g, ' ').trim();
    const cleanArtist = artistName.replace(/["+]/g, ' ').trim();
    query = `releasegroup:"${cleanAlbum}" AND artist:"${cleanArtist}" AND primarytype:Album`;
  } else if (albumTitle) {
    const cleanAlbum = albumTitle.replace(/["+]/g, ' ').trim();
    query = `releasegroup:"${cleanAlbum}" AND primarytype:Album`;
  } else if (artistName) {
    const cleanArtist = artistName.replace(/["+]/g, ' ').trim();
    query = `artist:"${cleanArtist}" AND primarytype:Album`;
  } else {
    return [];
  }

  const cacheKey = `search:album:${query}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await throttledGet(`${MB_BASE}/release-group`, { query, limit: 12 });

  const results = (data['release-groups'] || [])
    .filter(rg => !rg['primary-type'] || rg['primary-type'].toLowerCase() === 'album')
    .map(rg => ({
      mbid: rg.id,
      title: rg.title,
      albumType: rg['primary-type'] || 'Album',
      year: rg['first-release-date'] ? parseInt(rg['first-release-date'].split('-')[0], 10) : null,
      releaseDate: rg['first-release-date'] || null,
      artistName: (rg['artist-credit'] || []).map(ac => ac.artist?.name || ac.name || '').join(', '),
      artistMbid: rg['artist-credit']?.[0]?.artist?.id || null,
      score: rg.score || 0,
    }));

  setCached(cacheKey, results);
  return results;
};

const getAlbumById = async (mbid) => {
  const cacheKey = `album:${mbid}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const rg = await throttledGet(`${MB_BASE}/release-group/${mbid}`, {
    inc: 'releases+genres+ratings+artist-credits',
  });

  const releases = rg.releases || [];
  const tracks = [];
  let trackCount = 0;
  let label = '';

  if (releases.length > 0) {
    try {
      const firstRelease = await throttledGet(`${MB_BASE}/release/${releases[0].id}`, {
        inc: 'recordings+labels',
      });
      trackCount = firstRelease.media
        ? firstRelease.media.reduce((sum, m) => sum + (m['track-count'] || 0), 0)
        : 0;

      let discNumber = 0;
      for (const medium of firstRelease.media || []) {
        discNumber++;
        for (const track of medium.tracks || []) {
          tracks.push({
            mbid: track.recording?.id || null,
            title: track.title || track.recording?.title || '',
            trackNumber: track.number ? parseInt(track.number, 10) : null,
            discNumber,
            duration: track.recording?.length ? Math.round(track.recording.length / 1000) : null,
            isrc: track.recording?.isrcs?.[0] || null,
          });
        }
      }

      label = (firstRelease['label-info'] || [])
        .map(li => li.label?.name || '')
        .filter(Boolean)
        .join(', ');
    } catch {
      // Track listing unavailable — not fatal
    }
  }

  const result = {
    mbid: rg.id,
    title: rg.title,
    albumType: rg['primary-type'] || 'Album',
    secondaryTypes: rg['secondary-types'] || [],
    releaseDate: rg['first-release-date'] || null,
    year: rg['first-release-date'] ? parseInt(rg['first-release-date'].split('-')[0], 10) : null,
    genres: (rg.genres || []).map(g => g.name),
    rating: rg.rating ? rg.rating.value : 0,
    label,
    trackCount: trackCount || tracks.length,
    tracks,
    artistCredit: (rg['artist-credit'] || []).map(ac => ac.artist?.name || ac.name || '').join(', '),
    artistMbid: rg['artist-credit']?.[0]?.artist?.id || null,
  };

  setCached(cacheKey, result);
  return result;
};

// ── Cover Art ────────────────────────────────────────────────────────────────

const NO_COVER = '__no_cover__';
const albumCoverLookups = new Map();

const getAlbumCoverUrl = async (mbid) => {
  const safeMbid = String(mbid || '').trim();
  if (!UUID_REGEX.test(safeMbid)) return null;
  const cacheKey = `cover:${safeMbid}`;
  const cached = getCached(cacheKey);
  if (cached !== null) return cached === NO_COVER ? null : cached;
  if (albumCoverLookups.has(cacheKey)) return albumCoverLookups.get(cacheKey);

  const lookup = (async () => {
    try {
      const coverUrl = new URL(`/release-group/${safeMbid}`, CAA_BASE);
      if (coverUrl.origin !== CAA_BASE) return null;
      const res = await axios.get(coverUrl.toString(), {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        timeout: 12000,
      });
      const data = res.data || {};
      const frontImage = (data.images || []).find(img => img.front) || data.images?.[0];
      const url = frontImage ? (frontImage.thumbnails?.['500'] || frontImage.image) : null;
      setCached(cacheKey, url || NO_COVER);
      return url;
    } catch (err) {
      // Only cache definitive "no art" responses; transient failures should retry next time.
      if (err?.response?.status === 404) setCached(cacheKey, NO_COVER);
      return null;
    } finally {
      albumCoverLookups.delete(cacheKey);
    }
  })();

  albumCoverLookups.set(cacheKey, lookup);
  return lookup;
};

// ── Artist Images ─────────────────────────────────────────────────────────────
// MusicBrainz / Cover Art Archive don't host artist photos. Resolve them from
// external providers instead:
//   1. TheAudioDB — matched by MusicBrainz artist id (accurate). Uses the public
//      test key "2" unless a `theAudioDbApiKey` setting is configured.
//   2. Deezer — keyless name search fallback.
// Misses are negatively cached so we don't hammer the providers on every render.

const THEAUDIODB_BASE = 'https://www.theaudiodb.com';
const DEEZER_BASE = 'https://api.deezer.com';
const NO_IMAGE = '__no_image__';

const normalizeName = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const getArtistImageUrl = async (mbid, artistName) => {
  const cacheKey = `artistimg:${mbid || artistName || ''}`;
  const entry = cache.get(cacheKey);
  if (entry && Date.now() - entry.ts < CACHE_TTL) {
    return entry.data === NO_IMAGE ? null : entry.data;
  }

  let url = null;

  // 1. TheAudioDB by MusicBrainz artist id
  if (mbid) {
    try {
      const apiKey = getSetting('theAudioDbApiKey') || '2';
      const res = await axios.get(`${THEAUDIODB_BASE}/api/v1/json/${apiKey}/artist-mb.php`, {
        params: { i: mbid },
        timeout: 15000,
      });
      const a = res.data?.artists?.[0];
      url = a?.strArtistThumb || a?.strArtistFanart || null;
    } catch { /* provider unavailable — fall through */ }
  }

  // 2. MusicBrainz URL relations -> direct Deezer artist link (exact by MBID, no name ambiguity)
  if (!url && mbid) {
    try {
      const mbRes = await throttledGet(`${MB_BASE}/artist/${mbid}`, { inc: 'url-rels' });
      const rels = mbRes?.relations || [];
      for (const rel of rels) {
        const resUrl = rel?.url?.resource || '';
        const deezerMatch = resUrl.match(/deezer\.com\/(?:[a-z]{2}\/)?artist\/(\d+)/i);
        if (deezerMatch) {
          const dzRes = await axios.get(`${DEEZER_BASE}/artist/${deezerMatch[1]}`, { timeout: 10000 });
          url = dzRes.data?.picture_xl || dzRes.data?.picture_big || null;
          if (url) break;
        }
      }
    } catch { /* fall through */ }
  }

  // 3. Deezer name search (keyless). Require an exact normalized name match and
  //    pick the most popular artist (highest nb_fan) so namesakes don't win.
  if (!url && artistName) {
    try {
      const res = await axios.get(`${DEEZER_BASE}/search/artist`, {
        params: { q: artistName, limit: 15 },
        timeout: 15000,
      });
      const target = normalizeName(artistName);
      const matches = (res.data?.data || [])
        .filter(a => normalizeName(a.name) === target)
        .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0));
      const match = matches[0];
      url = match?.picture_xl || match?.picture_big || null;
    } catch { /* ignore */ }
  }

  setCached(cacheKey, url || NO_IMAGE);
  return url;
};

// ── Artist Biography (TheAudioDB -> Wikipedia Summary Fallback) ───────────────
const getArtistBio = async (mbid, artistName) => {
  const cacheKey = `artistbio:${mbid || artistName || ''}`;
  const entry = cache.get(cacheKey);
  if (entry && Date.now() - entry.ts < CACHE_TTL) {
    return entry.data === NO_IMAGE ? '' : entry.data;
  }

  let bio = '';

  // 1. TheAudioDB by MusicBrainz artist id
  if (mbid) {
    try {
      const apiKey = getSetting('theAudioDbApiKey') || '2';
      const res = await axios.get(`${THEAUDIODB_BASE}/api/v1/json/${apiKey}/artist-mb.php`, {
        params: { i: mbid },
        timeout: 6000,
      });
      const a = res.data?.artists?.[0];
      if (a?.strBiographyEN && a.strBiographyEN.trim()) {
        bio = a.strBiographyEN.trim();
      }
    } catch { /* fall through */ }
  }

  // 2. Wikipedia REST summary fallback (keyless)
  if (!bio && artistName) {
    try {
      const res = await axios.get(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(artistName.trim().replace(/\s+/g, '_'))}`,
        {
          headers: { 'User-Agent': 'Atlas/1.0 (https://github.com/Hoaxr/Atlas)' },
          timeout: 5000,
        }
      );
      if (res.data?.type === 'standard' && res.data?.extract) {
        const text = res.data.extract.trim();
        const desc = (res.data.description || '').toLowerCase();
        const combined = `${desc} ${text.toLowerCase()}`;
        if (/\b(musician|rapper|singer|songwriter|band|music|album|albums|recording artist|record producer|dj|vocalist|hip hop|rock|pop|metal|jazz|composer)\b/.test(combined)) {
          bio = text;
        }
      }
    } catch { /* ignore */ }
  }

  setCached(cacheKey, bio || NO_IMAGE);
  return bio;
};

// ── Fallback External Album Cover Search (iTunes / Deezer) ───────────────────
const pickBestAlbumMatch = (results, normArtist, normTitle, getArtist, getTitle) => {
  if (!Array.isArray(results) || results.length === 0) return null;
  const artistMatches = results.filter((r) => {
    const a = normalizeName(getArtist(r));
    return a && (a.includes(normArtist) || normArtist.includes(a));
  });
  if (artistMatches.length === 0) return null;

  // Prefer an exact normalized album title match, then substring match
  const exactTitle = artistMatches.find((r) => normalizeName(getTitle(r)) === normTitle);
  if (exactTitle) return exactTitle;

  const partialTitle = artistMatches.find((r) => {
    const t = normalizeName(getTitle(r));
    return t && normTitle && (t.includes(normTitle) || normTitle.includes(t));
  });
  return partialTitle || null;
};

const externalCoverLookups = new Map();

const searchExternalAlbumCover = async (artistName, albumTitle) => {
  if (!artistName || !albumTitle) return null;
  const cleanTitle = albumTitle.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\[.*?\]/g, ' ').trim();
  const cacheKey = `extcover:${artistName}:${albumTitle}`;
  const cached = getCached(cacheKey);
  if (cached !== null) return cached === NO_IMAGE ? null : cached;
  if (externalCoverLookups.has(cacheKey)) return externalCoverLookups.get(cacheKey);

  const lookup = (async () => {
    const normArtist = normalizeName(artistName);
    const normTitle = normalizeName(cleanTitle || albumTitle);
    let anyProviderFailed = false;

    // 1. iTunes search (fast, high-quality 600x600, keyless)
    try {
      const res = await axios.get('https://itunes.apple.com/search', {
        params: {
          term: `${artistName} ${cleanTitle || albumTitle}`,
          entity: 'album',
          limit: 8,
        },
        timeout: 8000,
      });
      const match = pickBestAlbumMatch(
        res.data?.results || [],
        normArtist,
        normTitle,
        (r) => r.artistName,
        (r) => r.collectionName
      );
      if (match?.artworkUrl100) {
        const highRes = match.artworkUrl100.replace('100x100bb', '600x600bb');
        setCached(cacheKey, highRes);
        return highRes;
      }
    } catch { anyProviderFailed = true; }

    // 2. Deezer search fallback
    try {
      const res = await axios.get('https://api.deezer.com/search/album', {
        params: { q: `${artistName} ${cleanTitle || albumTitle}`, limit: 8 },
        timeout: 8000,
      });
      const match = pickBestAlbumMatch(
        res.data?.data || [],
        normArtist,
        normTitle,
        (r) => r.artist?.name || '',
        (r) => r.title || ''
      );
      if (match?.cover_xl || match?.cover_big) {
        const url = match.cover_xl || match.cover_big;
        setCached(cacheKey, url);
        return url;
      }
    } catch { anyProviderFailed = true; }

    // Don't negatively cache when a provider was unreachable — it may succeed later.
    if (!anyProviderFailed) setCached(cacheKey, NO_IMAGE);
    return null;
  })().finally(() => externalCoverLookups.delete(cacheKey));

  externalCoverLookups.set(cacheKey, lookup);
  return lookup;
};

const clearCache = (mbid) => {
  if (mbid) {
    for (const key of cache.keys()) {
      if (key.includes(mbid)) cache.delete(key);
    }
  } else {
    cache.clear();
  }
};

/**
 * Expected track list for a release group (first release), throttled + cached.
 * Lets us know how many tracks an album *should* have so cards can show
 * "downloaded / total (including missing)" without hitting MusicBrainz per request.
 * @param {string} mbid Release-group MBID
 * @returns {Promise<Array<{mbid:string|null,title:string,track_number:number,disc_number:number,duration:number|null}>>}
 */
const getReleaseGroupTracks = async (mbid) => {
  if (!mbid) return [];
  const cacheKey = `rgtracks:${mbid}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  try {
    const data = await throttledGet(`${MB_BASE}/release`, { 'release-group': mbid, inc: 'recordings' });
    const officialReleases = (data.releases || []).filter(r => (r.status || '').toLowerCase() === 'official');
    const pool = officialReleases.length > 0 ? officialReleases : (data.releases || []);

    // Pick canonical standard release:
    // Avoid releases marked with bonus tracks, deluxe, visual, remix, etc.
    // Prefer standard single-medium release over bloated multi-disc bonus bundles.
    const sorted = [...pool].sort((a, b) => {
      const aDisambig = ((a.disambiguation || '') + ' ' + (a.title || '')).toLowerCase();
      const bDisambig = ((b.disambiguation || '') + ' ' + (b.title || '')).toLowerCase();
      const isBonusA = /bonus|deluxe|expanded|remix|instrumental|visual|sample|demo/i.test(aDisambig);
      const isBonusB = /bonus|deluxe|expanded|remix|instrumental|visual|sample|demo/i.test(bDisambig);
      if (isBonusA !== isBonusB) return isBonusA ? 1 : -1;

      const aMediaCount = (a.media || []).length || 1;
      const bMediaCount = (b.media || []).length || 1;
      if (aMediaCount !== bMediaCount) return aMediaCount - bMediaCount;

      return (a.date || '').localeCompare(b.date || '');
    });

    const release = sorted[0];
    const tracks = [];
    if (release) {
      for (const media of (release.media || [])) {
        for (const t of (media.tracks || [])) {
          tracks.push({
            mbid: t.recording?.id || null,
            title: t.title || t.recording?.title || '',
            track_number: t.position,
            disc_number: media.position || 1,
            duration: t.length ? Math.round(t.length / 1000) : null,
          });
        }
      }
    }
    setCached(cacheKey, tracks);
    return tracks;
  } catch (err) {
    console.warn(`[MusicMetadata] Failed to fetch release-group tracks for ${mbid}:`, err.message);
    return [];
  }
};

module.exports = {
  normalizeArtistName,
  findBestArtistMatch,
  searchArtist,
  getArtistById,
  getCachedArtistById,
  getArtistBio,
  searchAlbum,
  getAlbumById,
  getReleaseGroupTracks,
  getAlbumCoverUrl,
  getArtistImageUrl,
  searchExternalAlbumCover,
  clearCache,
};
