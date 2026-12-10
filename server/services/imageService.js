/**
 * imageService — local poster cache
 *
 * Posters are stored at:
 *   {dataDir}/images/movies/{tmdbId}/poster.jpg
 *   {dataDir}/images/shows/{tmdbId}/poster.jpg
 *
 * The data directory is mounted as a Docker volume so images survive
 * container rebuilds. Library folders are never written to.
 */

const fs   = require('fs');
const path = require('path');
const net  = require('net');
const { safeLogValue } = require('../utils/safeLog');
const ipaddr = require('ipaddr.js');
const dns  = require('dns').promises;
const http = require('http');
const https = require('https');
const axios = require('axios');
const { promisify } = require('util');
const { execFile } = require('child_process');
const execFileAsync = promisify(execFile);

// Root of the persistent data directory (same volume as database.sqlite)
const DATA_DIR  = path.join(__dirname, '../data');
const IMAGE_DIR = path.join(DATA_DIR, 'images');

// TMDB base URLs
const TMDB_POSTER_BASE   = 'https://image.tmdb.org/t/p/w500';
const TMDB_ORIGINAL_BASE = 'https://image.tmdb.org/t/p/original';

// Refuse to cache anything larger than this (posters are ~100-300KB)
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * Absolute path for a cached poster.
 * @param {'movies'|'shows'} type
 * @param {number|string} tmdbId
 */
const posterPath = (type, tmdbId) => {
  const safeType = type === 'shows' ? 'shows' : 'movies';
  const safeId = String(tmdbId).replace(/[^0-9]/g, '');
  return path.join(IMAGE_DIR, safeType, safeId || '0', 'poster.jpg');
};

/**
 * Absolute path for a cached backdrop.
 * @param {'movies'|'shows'} type
 * @param {number|string} tmdbId
 */
const backdropPath = (type, tmdbId) => {
  const safeType = type === 'shows' ? 'shows' : 'movies';
  const safeId = String(tmdbId).replace(/[^0-9]/g, '');
  return path.join(IMAGE_DIR, safeType, safeId || '0', 'backdrop.jpg');
};

/**
 * Download an image from TMDB and save it to destPath.
 * Creates parent directories as needed.
 * @param {string} tmdbImagePath  e.g. "/abc123.jpg"
 * @param {string} destPath       Absolute local path to write
 * @param {string} [size]         TMDB size slug, default 'w500'
 */
const downloadImage = async (tmdbImagePath, destPath, size = 'w500') => {
  const base = size === 'original'
    ? TMDB_ORIGINAL_BASE
    : (size && size.startsWith('w') ? `https://image.tmdb.org/t/p/${size}` : TMDB_POSTER_BASE);
  const url  = `${base}${tmdbImagePath}`;

  const dir = path.dirname(destPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const response = await axios({ method: 'GET', url, responseType: 'stream', timeout: 15000 });

  // Enforce a size cap before touching disk
  const contentLength = parseInt(response.headers['content-length'], 10);
  if (!Number.isNaN(contentLength) && contentLength > MAX_IMAGE_BYTES) {
    response.data.destroy();
    throw new Error(`Image exceeds size limit (${contentLength} bytes)`);
  }

  // Write to a unique temp file first so a torn/partial download is never served from the final path
  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    const writer = fs.createWriteStream(tmpPath);
    response.data.pipe(writer);
    await new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
      response.data.on('error', reject);
    });
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw err;
  }
};

// Map of in-flight downloads to prevent concurrent duplicate TMDB requests
const _inFlight = new Map();

/**
 * Ensure a poster is cached locally, downloading from TMDB if needed.
 * Returns the absolute local path (whether the file existed or was just downloaded).
 * Returns null if no tmdbImagePath is provided.
 *
 * @param {'movies'|'shows'} type
 * @param {number|string} tmdbId
 * @param {string|null}   tmdbImagePath  The poster_path from TMDB, e.g. "/abc123.jpg"
 */
const ensurePoster = async (type, tmdbId, tmdbImagePath) => {
  if (!tmdbImagePath) return null;

  const dest = posterPath(type, tmdbId);
  if (fs.existsSync(dest)) return dest;

  const key = `${type}:${tmdbId}`;
  if (_inFlight.has(key)) {
    return _inFlight.get(key);
  }

  const promise = (async () => {
    try {
      await downloadImage(tmdbImagePath, dest);
      return dest;
    } catch (err) {
      console.error(`[ImageService] Failed to download poster for ${type}/${tmdbId}:`, err.message);
      return null;
    } finally {
      _inFlight.delete(key);
    }
  })();

  _inFlight.set(key, promise);
  return promise;
};

/**
 * Ensure a backdrop is cached locally, downloading from TMDB if needed.
 * Returns the absolute local path.
 *
 * @param {'movies'|'shows'} type
 * @param {number|string} tmdbId
 * @param {string|null}   tmdbImagePath  The backdrop_path from TMDB, e.g. "/abc123.jpg"
 */
const ensureBackdrop = async (type, tmdbId, tmdbImagePath) => {
  if (!tmdbImagePath) return null;

  const dest = backdropPath(type, tmdbId);
  if (fs.existsSync(dest)) return dest;

  const key = `backdrop:${type}:${tmdbId}`;
  if (_inFlight.has(key)) {
    return _inFlight.get(key);
  }

  const promise = (async () => {
    try {
      await downloadImage(tmdbImagePath, dest, 'w780');
      return dest;
    } catch (err) {
      console.error(`[ImageService] Failed to download backdrop for ${type}/${tmdbId}:`, err.message);
      return null;
    } finally {
      _inFlight.delete(key);
    }
  })();

  _inFlight.set(key, promise);
  return promise;
};

/**
 * Delete the cached poster for a given item (e.g. when it's removed from library).
 * @param {'movies'|'shows'} type
 * @param {number|string} tmdbId
 */
const deletePoster = (type, tmdbId) => {
  const dest = posterPath(type, tmdbId);
  if (fs.existsSync(dest)) {
    try { fs.unlinkSync(dest); } catch { /* ignore */ }
  }
  // Remove the now-empty directory
  const dir = path.dirname(dest);
  try {
    const remaining = fs.readdirSync(dir);
    if (remaining.length === 0) fs.rmdirSync(dir);
  } catch { /* ignore */ }
};

/**
 * Delete the cached backdrop for a given item.
 * @param {'movies'|'shows'} type
 * @param {number|string} tmdbId
 */
const deleteBackdrop = (type, tmdbId) => {
  const dest = backdropPath(type, tmdbId);
  if (fs.existsSync(dest)) {
    try { fs.unlinkSync(dest); } catch { /* ignore */ }
  }
  const dir = path.dirname(dest);
  try {
    const remaining = fs.readdirSync(dir);
    if (remaining.length === 0) fs.rmdirSync(dir);
  } catch { /* ignore */ }
};

// ─── Music Cover Art ──────────────────────────────────────────────────────────

/**
 * Absolute path for a cached album cover.
 * @param {string} mbid  MusicBrainz release group ID
 */
const albumCoverPath = (mbid) => {
  const safeId = String(mbid).replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(IMAGE_DIR, 'music', 'albums', safeId || 'unknown', 'cover.jpg');
};

/**
 * Absolute path for a cached artist image.
 * @param {string} mbid  MusicBrainz artist ID
 */
const artistImagePath = (mbid) => {
  const safeId = String(mbid).replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(IMAGE_DIR, 'music', 'artists', safeId || 'unknown', 'image.jpg');
};

// Common cover-art filenames used by scene/rip releases and taggers.
const COVER_BASENAMES = ['cover', 'folder', 'front', 'album', 'albumart', 'artwork'];
const COVER_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
const COVER_EXCLUDED_TOKENS = new Set([
  'back', 'rear', 'inlay', 'tray', 'spine', 'matrix', 'booklet', 'proof',
  'screenshot', 'aucdtect', 'lossless', 'cutoff', 'freq', 'eac', 'xld', 'flac'
]);

const isTrackNumberedFilename = (name) => {
  let digits = 0;
  while (digits < name.length && name[digits] >= '0' && name[digits] <= '9') digits++;
  if (digits < 1 || digits > 3) return false;
  const separator = name[digits];
  return separator === '.' || separator === '_' || separator === '-' || /\s/.test(separator);
};

const isDiscImageToken = (token) => {
  for (const prefix of ['cd', 'disc', 'disk']) {
    if (token === prefix) return true;
    if (!token.startsWith(prefix)) continue;
    const suffix = token.slice(prefix.length);
    let digitsOnly = suffix.length > 0;
    for (let i = 0; i < suffix.length; i++) {
      if (suffix[i] < '0' || suffix[i] > '9') {
        digitsOnly = false;
        break;
      }
    }
    if (digitsOnly) return true;
  }
  return false;
};

/**
 * Find a locally stored cover image inside an album's library folder.
 * Matches common naming conventions (cover.jpg, folder.png, front.webp, ...).
 * @param {string|null} folderPath  Absolute album folder path (music_albums.folder_path)
 * @returns {string|null} Absolute path to the image, or null if none found
 */
const findAlbumFolderCover = (folderPath) => {
  if (!folderPath) return null;
  let entries;
  try {
    if (!fs.existsSync(folderPath)) return null;
    entries = fs.readdirSync(folderPath, { withFileTypes: true });
  } catch {
    return null;
  }

  const images = entries
    .filter(e => e.isFile() && COVER_EXTENSIONS.includes(path.extname(e.name).toLowerCase()))
    .map(e => e.name);

  // Prefer an exact, case-insensitive match (cover.jpg, Folder.PNG, ...)
  for (const base of COVER_BASENAMES) {
    for (const ext of COVER_EXTENSIONS) {
      const match = images.find(n => n.toLowerCase() === `${base}${ext}`);
      if (match) return path.join(folderPath, match);
    }
  }

  // Fall back to a prefixed match (e.g. albumart1.jpg, cover_front.jpg)
  for (const base of COVER_BASENAMES) {
    const match = images.find(n => n.toLowerCase().startsWith(base));
    if (match) return path.join(folderPath, match);
  }

  // Fall back to images whose names do not identify them as non-cover artwork.
  const candidateImages = images.filter((name) => {
    const lowerName = name.toLowerCase();
    if (isTrackNumberedFilename(lowerName) || lowerName.endsWith('.log')) return false;
    const tokens = path.parse(lowerName).name.split(/[^a-z0-9]+/).filter(Boolean);
    return !tokens.some(token =>
      COVER_EXCLUDED_TOKENS.has(token) ||
      token.startsWith('spek') ||
      token.startsWith('spectr') ||
      isDiscImageToken(token)
    );
  });
  if (candidateImages.length > 0) {
    return path.join(folderPath, candidateImages[0]);
  }

  return null;
};

/**
 * Save / copy a cover image directly into the album's library folder on disk
 * as cover.jpg if not already present.
 * Also cleans up arbitrary release image filenames (e.g. 1914.jpeg) by promoting them to cover.jpg.
 * @param {string|null} folderPath  Absolute album folder path (music_albums.folder_path)
 * @param {string} sourceImagePath  Path to local cover image file
 * @returns {string|null} Absolute path to the saved cover.jpg in the folder, or null
 */
const saveCoverToAlbumFolder = (folderPath, sourceImagePath) => {
  if (!folderPath || !sourceImagePath) return null;
  try {
    if (!fs.existsSync(folderPath) || !fs.existsSync(sourceImagePath)) return null;
    const destPath = path.join(folderPath, 'cover.jpg');

    // If source is already in this folder under an arbitrary name (e.g. 1914.jpeg),
    // promote it to cover.jpg and remove the non-standard filename so there aren't duplicates
    if (path.dirname(path.resolve(sourceImagePath)) === path.resolve(folderPath)) {
      if (path.basename(sourceImagePath).toLowerCase() !== 'cover.jpg') {
        fs.copyFileSync(sourceImagePath, destPath);
        try { fs.unlinkSync(sourceImagePath); } catch { /* ignore */ }
        return destPath;
      }
    }

    if (!fs.existsSync(destPath)) {
      // Check if folder has another image (e.g. 1914.jpeg) that might be higher quality
      const existing = findAlbumFolderCover(folderPath);
      if (existing && existing !== destPath && fs.existsSync(existing)) {
        // Use the existing local image from the torrent to become cover.jpg and clean up duplicate
        fs.copyFileSync(existing, destPath);
        try { fs.unlinkSync(existing); } catch { /* ignore */ }
        return destPath;
      }

      fs.copyFileSync(sourceImagePath, destPath);
      return destPath;
    }
    return destPath;
  } catch {
    // Non-fatal if folder permissions prevent writing
    return null;
  }
};

/**
 * Extract embedded cover art from an audio file using ffmpeg.
 * @param {string} audioFilePath  Absolute path to audio file
 * @param {string} destPath       Absolute path to save extracted JPEG
 * @returns {Promise<string|null>} destPath if successful, or null
 */
const extractEmbeddedCover = async (audioFilePath, destPath) => {
  if (!audioFilePath || !fs.existsSync(audioFilePath)) return null;
  const dir = path.dirname(destPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp.jpg`;
  try {
    const resolvedInput = path.resolve(audioFilePath);
    await execFileAsync('ffmpeg', [
      '-y',
      '-i', resolvedInput,
      '-an',
      '-frames:v', '1',
      '-update', '1',
      tmpPath
    ], { timeout: 15000 });

    if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 500) {
      fs.renameSync(tmpPath, destPath);
      return destPath;
    }
  } catch {
    // No attached picture stream or extraction failed
  } finally {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
  }
  return null;
};

const isNonPublicIp = (ip) => {
  if (!ip || !net.isIP(ip)) return true;
  try {
    return ipaddr.parse(ip).range() !== 'unicast';
  } catch {
    return true;
  }
};

const resolveSafeExternalUrl = async (rawUrl) => {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Disallowed URL protocol: only http and https are permitted');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Access to local hostnames is forbidden');
  }

  let addresses;
  if (net.isIP(hostname)) {
    if (isNonPublicIp(hostname)) {
      throw new Error('Access to private IP addresses is forbidden, including other special-use ranges');
    }
    addresses = [{ address: hostname, family: net.isIP(hostname) }];
  } else {
    try {
      addresses = await dns.lookup(hostname, { all: true });
    } catch (dnsErr) {
      if (dnsErr.message.includes('forbidden')) throw dnsErr;
      throw new Error(`Hostname resolution failed: ${dnsErr.message}`, { cause: dnsErr });
    }
  }

  if (!addresses.length || addresses.some((address) => isNonPublicIp(address.address))) {
    throw new Error('Resolved IP is in a forbidden private or special-use network range');
  }
  return { parsed, addresses };
};

const validateSafeExternalUrl = async (rawUrl) => {
  await resolveSafeExternalUrl(rawUrl);
};

const createSafeExternalAgents = async (rawUrl) => {
  const { parsed, addresses } = await resolveSafeExternalUrl(rawUrl);
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const { address } = addresses[0];
  const family = net.isIP(address);
  const lookup = (requestedHostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }

    const requested = String(requestedHostname).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (requested !== hostname) {
      callback(new Error('Hostname changed during safe external request'));
      return;
    }

    if (options?.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };

  return {
    httpAgent: new http.Agent({ lookup }),
    httpsAgent: new https.Agent({ lookup }),
  };
};

const getSafeExternalUrl = async (rawUrl, options = {}) => {
  let currentUrl = rawUrl;
  const redirectStatuses = [301, 302, 303, 307, 308];

  for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
    const { httpAgent, httpsAgent } = await createSafeExternalAgents(currentUrl);
    let response;
    try {
      response = await axios({
        ...options,
        method: 'GET',
        url: currentUrl,
        httpAgent,
        httpsAgent,
        proxy: false,
        maxRedirects: 0,
        validateStatus: (status) => (status >= 200 && status < 300) || redirectStatuses.includes(status),
      });
    } finally {
      httpAgent.destroy();
      httpsAgent.destroy();
    }

    if (!redirectStatuses.includes(response.status)) return response;
    if (redirectCount === 3) throw new Error('Too many redirects while downloading external resource');

    const location = response.headers.location;
    if (!location) throw new Error('Redirect missing Location header');
    currentUrl = new URL(location, currentUrl).toString();
  }

  throw new Error('Too many redirects while downloading external resource');
};

/**
 * Download and cache an image from an arbitrary URL.
 * Used for Cover Art Archive and fanart.tv images.
 */
const downloadExternalImage = async (url, destPath) => {
  const dir = path.dirname(destPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  let currentUrl = url;
  let redirectsRemaining = 3;
  let response = null;
  let activeAgents = null;

  while (redirectsRemaining >= 0) {
    const agents = await createSafeExternalAgents(currentUrl);
    try {
      response = await axios({
        method: 'GET',
        url: currentUrl,
        responseType: 'stream',
        timeout: 20000,
        ...agents,
        proxy: false,
        maxRedirects: 0,
        validateStatus: (status) => (status >= 200 && status < 300) || [301, 302, 303, 307, 308].includes(status),
      });
    } catch (err) {
      agents.httpAgent.destroy();
      agents.httpsAgent.destroy();
      throw err;
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      try { response.data.destroy(); } catch { /* ignore */ }
      agents.httpAgent.destroy();
      agents.httpsAgent.destroy();
      if (!location) throw new Error('Redirect missing Location header');
      if (redirectsRemaining === 0) throw new Error('Too many redirects while downloading image');
      redirectsRemaining--;
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    activeAgents = agents;
    break;
  }

  if (!response || response.status < 200 || response.status >= 300) {
    activeAgents?.httpAgent.destroy();
    activeAgents?.httpsAgent.destroy();
    throw new Error(`Failed to download image: HTTP ${response?.status || 'unknown'}`);
  }

  const contentLength = parseInt(response.headers['content-length'], 10);
  if (!Number.isNaN(contentLength) && contentLength > MAX_IMAGE_BYTES) {
    response.data.destroy();
    activeAgents?.httpAgent.destroy();
    activeAgents?.httpsAgent.destroy();
    throw new Error(`Image exceeds size limit (${contentLength} bytes)`);
  }

  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    const writer = fs.createWriteStream(tmpPath);
    response.data.pipe(writer);
    await new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
      response.data.on('error', reject);
    });
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw err;
  } finally {
    activeAgents?.httpAgent.destroy();
    activeAgents?.httpsAgent.destroy();
  }
};

const _musicInFlight = new Map();

/**
 * Ensure an album cover is cached locally, downloading from coverUrl if needed.
 * Returns the absolute local path or null.
 */
const ensureAlbumCover = async (mbid, coverUrl) => {
  if (!coverUrl) return null;

  const dest = albumCoverPath(mbid);
  if (fs.existsSync(dest)) return dest;

  const key = `album:${mbid}`;
  if (_musicInFlight.has(key)) return _musicInFlight.get(key);

  const promise = (async () => {
    try {
      await downloadExternalImage(coverUrl, dest);
      return dest;
    } catch (err) {
      console.error('%s', safeLogValue(`[ImageService] Failed to cache album cover for ${mbid}: ${err.message}`).replace(/\n|\r/g, ''));
      return null;
    } finally {
      _musicInFlight.delete(key);
    }
  })();

  _musicInFlight.set(key, promise);
  return promise;
};

/**
 * Ensure an artist image is cached locally.
 * Returns the absolute local path or null.
 */
const ensureArtistImage = async (mbid, imageUrl) => {
  if (!imageUrl) return null;

  const dest = artistImagePath(mbid);
  if (fs.existsSync(dest)) return dest;

  const key = `artist:${mbid}`;
  if (_musicInFlight.has(key)) return _musicInFlight.get(key);

  const promise = (async () => {
    try {
      await downloadExternalImage(imageUrl, dest);
      return dest;
    } catch (err) {
      console.error(`[ImageService] Failed to cache artist image for ${mbid}:`, err.message);
      return null;
    } finally {
      _musicInFlight.delete(key);
    }
  })();

  _musicInFlight.set(key, promise);
  return promise;
};

/**
 * Copy a local image file into a cache destination (creating parent dirs).
 * Used to reuse an album cover as an artist image when no artist photo exists.
 * @param {string} sourcePath  Existing local image file
 * @param {string} destPath    Cache destination (e.g. artistImagePath(mbid))
 * @returns {string|null} destPath on success, else null
 */
const copyImageToCache = (sourcePath, destPath) => {
  if (!sourcePath || !destPath || !fs.existsSync(sourcePath)) return null;
  try {
    const dir = path.dirname(destPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(sourcePath, destPath);
    return destPath;
  } catch {
    return null;
  }
};

const deleteAlbumCover = (mbid) => {
  const dest = albumCoverPath(mbid);
  if (fs.existsSync(dest)) {
    try { fs.unlinkSync(dest); } catch { /* ignore */ }
  }
  const dir = path.dirname(dest);
  try {
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch { /* ignore */ }
};

module.exports = {
  ensurePoster, deletePoster, posterPath, IMAGE_DIR,
  ensureBackdrop, deleteBackdrop, backdropPath,
  albumCoverPath, artistImagePath, ensureAlbumCover, ensureArtistImage, deleteAlbumCover,
  findAlbumFolderCover, extractEmbeddedCover, saveCoverToAlbumFolder, copyImageToCache,
  downloadExternalImage, validateSafeExternalUrl, getSafeExternalUrl,
};
