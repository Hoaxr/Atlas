/**
 * musicLibraryService.js
 * Core CRUD operations for music entities: artists, albums, tracks.
 * Mirrors the patterns from libraryService.js for movies/shows.
 */

const path = require('path');
const fs = require('fs');
const db = require('../config/database');
const musicMetadataService = require('./musicMetadataService');
const imageService = require('./imageService');
const eventBus = require('./eventBus');
const { getSetting } = require('../utils/settings');

// ── Naming Config ────────────────────────────────────────────────────────────

const getMusicNamingConfig = () => ({
  renameMusic: getSetting('renameMusic') !== 'false',
  artistFolder: getSetting('musicArtistFolderFormat') || '{Artist Name}',
  albumFolder: getSetting('musicAlbumFolderFormat') || '{Album Title} ({Year})',
  trackFile: getSetting('musicTrackFileFormat') || '{TrackNumber:00} - {Track Title}',
});

const collapseWhitespace = (value) => {
  const result = [];
  let inWhitespace = false;
  for (const character of value) {
    if (/\s/.test(character)) {
      if (!inWhitespace) result.push(' ');
      inWhitespace = true;
    } else {
      result.push(character);
      inWhitespace = false;
    }
  }
  return result.join('');
};

const sanitizeName = (name) => {
  if (!name) return '';
  const safeName = name.replace(/[<>:"/\\|?*]/g, '');
  const normalized = collapseWhitespace(safeName).trim();
  let end = normalized.length;
  while (end > 0 && (normalized[end - 1] === '.' || /\s/.test(normalized[end - 1]))) end--;
  return normalized.slice(0, end);
};

const formatArtistFolder = (artist, config) =>
  sanitizeName(config.artistFolder.replace('{Artist Name}', artist.name));

const formatAlbumFolder = (album, config) =>
  sanitizeName(
    config.albumFolder
      .replace('{Album Title}', album.title)
      .replace('{Year}', album.year || 'Unknown')
  );

/** Recycle-bin / trash / NAS-metadata folders that must never hold library files. */
const RECYCLE_PATH_RE = /(^|[\\/])(#recycle|@recycle|@recycle\.bin|\$recycle\.bin|\.recycle|\.trash|\.trash-\d+|\.trashes|@eadir)([\\/]|$)/i;

/**
 * True when `p` is a plausible library location: not a recycle bin / trash / NAS
 * metadata folder, and (when music roots are configured) inside one of them.
 *
 * Guards against stale `folder_path` values such as Synology's
 * `/music/#recycle/<Artist>` that would otherwise capture imports.
 * @param {string|null|undefined} p
 * @param {string[]} [roots] music library roots (queried when omitted)
 */
const isUsableLibraryPath = (p, roots) => {
  if (!p) return false;
  if (RECYCLE_PATH_RE.test(p)) return false;
  const list = roots || db.prepare("SELECT path FROM library_paths WHERE type = 'music'").all().map(r => r.path);
  if (list.length === 0) return true;
  return list.some(root => path.resolve(p).startsWith(path.resolve(root) + path.sep));
};

/**
 * Ensure an artist has a folder on disk and that music_artists.folder_path points at it.
 * Creates the folder (recursively) if missing, using the stored path or the configured
 * music root + naming template. Safe to call repeatedly.
 * @param {{id:number,name:string,folder_path?:string|null}} artist
 * @returns {string|null} absolute folder path, or null when no music root is configured
 */
const ensureArtistFolder = (artist) => {
  if (!artist) return null;

  const musicRoots = db.prepare("SELECT path FROM library_paths WHERE type = 'music'").all().map(r => r.path);

  const folderPath = isUsableLibraryPath(artist.folder_path, musicRoots)
    ? artist.folder_path
    : (musicRoots[0] ? path.join(musicRoots[0], formatArtistFolder(artist, getMusicNamingConfig())) : null);

  if (!folderPath) return null;

  // Fast path: path is valid and already on disk.
  if (folderPath === artist.folder_path && fs.existsSync(folderPath)) return folderPath;

  try {
    fs.mkdirSync(folderPath, { recursive: true });
  } catch {
    if (!fs.existsSync(folderPath)) return null;
  }

  if (artist.folder_path !== folderPath) {
    try { db.prepare('UPDATE music_artists SET folder_path = ? WHERE id = ?').run(folderPath, artist.id); } catch { /* ignore */ }
  }
  return folderPath;
};

/**
 * Create any missing artist folders — covers artists added before their folder
 * existed, or whose folder was deleted / never created (e.g. no music root at the
 * time), or whose stored path is stale (e.g. pointing into a recycle bin).
 * @returns {number} number of folders created or relinked
 */
const ensureAllArtistFolders = () => {
  const artists = db.prepare('SELECT id, name, sort_name, folder_path FROM music_artists').all();
  let changed = 0;
  for (const artist of artists) {
    const hadFolder = !!artist.folder_path && fs.existsSync(artist.folder_path);
    const ensured = ensureArtistFolder(artist);
    if (ensured && (!hadFolder || ensured !== artist.folder_path)) changed++;
  }
  return changed;
};

// ── Artist CRUD ───────────────────────────────────────────────────────────────

const addArtist = async (mbid, rootFolderPath = null, qualityProfileId = null, { syncAlbums = false } = {}) => {
  const existing = db.prepare('SELECT id FROM music_artists WHERE mbid = ?').get(mbid);
  if (existing) throw new Error('Artist already in library');

  const artist = await musicMetadataService.getArtistById(mbid);
  if (!artist) throw new Error('Artist not found on MusicBrainz');

  const defaultProfile = db.prepare('SELECT id FROM music_quality_profiles ORDER BY id ASC LIMIT 1').get();
  const profileId = qualityProfileId || defaultProfile?.id || null;

  // Determine music library root
  let libraryRoot = rootFolderPath;
  if (!libraryRoot) {
    const paths = db.prepare("SELECT path FROM library_paths WHERE type = 'music'").all();
    if (paths.length > 0) libraryRoot = paths[0].path;
  }

  // Pre-create artist folder
  let folderPath = null;
  if (libraryRoot) {
    const config = getMusicNamingConfig();
    folderPath = path.join(libraryRoot, formatArtistFolder(artist, config));
    try {
      fs.mkdirSync(folderPath, { recursive: true });
    } catch { /* ignore if exists */ }
  }

  const result = db.prepare(`
    INSERT INTO music_artists (mbid, name, sort_name, overview, genres, status, monitored, folder_path, quality_profile_id, rating, disambiguation)
    VALUES (?, ?, ?, ?, ?, 'monitored', 1, ?, ?, ?, ?)
  `).run(
    artist.mbid,
    artist.name,
    artist.sortName || artist.name,
    artist.overview || '',
    JSON.stringify(artist.genres || []),
    folderPath,
    profileId,
    artist.rating || 0,
    artist.disambiguation || ''
  );

  const newArtist = db.prepare('SELECT * FROM music_artists WHERE id = ?').get(result.lastInsertRowid);

  // Only sync full discography when explicitly requested
  if (syncAlbums) {
    try {
      await syncArtistAlbums(newArtist.id, artist.releaseGroups || [], { insertMissing: true });
    } catch (err) {
      console.error(`[Music] Failed to sync albums for artist ${artist.name}:`, err.message);
    }
  }

  eventBus.emit({ type: 'MUSIC_ARTIST_ADDED', artistId: newArtist.id, name: artist.name });
  return newArtist;
};

const cleanAlbumTitle = (title) => {
  return (title || '')
    .toLowerCase()
    .replace(/\s*\(.*?(edition|version|remaster|deluxe|bonus|expanded).*?\)/gi, '')
    .replace(/\[.*?\]/g, '')
    .replace(/\s*(?:[([{-]|\b)(?:cd|disc|disk)\s*\d+(?:[)\]}]|\b|$)/gi, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
};

const findMatchingAlbum = (existingAlbums, rg) => {
  if (!rg?.title || !Array.isArray(existingAlbums)) return null;
  const byMbid = existingAlbums.find(a => a.mbid && a.mbid === rg.mbid);
  if (byMbid) return byMbid;

  const isRgRemix = rg.title.toLowerCase().includes('remix');
  const rgClean = cleanAlbumTitle(rg.title);
  const rgParts = rg.title.includes('/') ? rg.title.split('/').map(cleanAlbumTitle) : [rgClean];
  return existingAlbums.find(a => {
    if (!a.title) return false;
    const isARemix = a.title.toLowerCase().includes('remix');
    if (isRgRemix !== isARemix) return false;
    const aClean = cleanAlbumTitle(a.title);
    return aClean === rgClean || rgParts.includes(aClean);
  }) || null;
};

const EXCLUDED_SECONDARY_TYPES = new Set([
  'compilation', 'live', 'remix', 'interview', 'spokenword', 'audiobook', 'audio drama', 'dj-mix', 'demo',
]);

/**
 * Returns MusicBrainz studio albums for an artist that are not yet added to the library.
 * Does not insert or queue anything for download.
 */
const getUnaddedDiscographyAlbums = (existingAlbums, releaseGroups) => {
  if (!Array.isArray(releaseGroups)) return [];
  const seenTitles = new Set();
  const unadded = [];

  for (const rg of releaseGroups) {
    if (!rg?.title) continue;
    if ((rg.albumType || 'Album').toLowerCase() !== 'album') continue;
    const secondary = Array.isArray(rg.secondaryTypes) ? rg.secondaryTypes : [];
    if (secondary.some(t => EXCLUDED_SECONDARY_TYPES.has(String(t).toLowerCase()))) continue;
    if (findMatchingAlbum(existingAlbums, rg)) continue;

    const cleanKey = cleanAlbumTitle(rg.title);
    if (!cleanKey || seenTitles.has(cleanKey)) continue;
    seenTitles.add(cleanKey);

    unadded.push({
      mbid: rg.mbid,
      title: rg.title,
      year: rg.year || null,
      releaseDate: rg.releaseDate || null,
      albumType: rg.albumType || 'Album',
    });
  }

  return unadded;
};

const DEFAULT_EXCLUDED_SECONDARY_TYPES = new Set([
  'compilation', 'live', 'remix', 'soundtrack', 'spokenword',
  'interview', 'audiobook', 'dj-mix', 'mixtape/street', 'demo',
]);

const syncArtistAlbums = async (
  artistId,
  releaseGroups,
  { insertMissing = false, albumTypes = ['album'], excludeSecondaryTypes = DEFAULT_EXCLUDED_SECONDARY_TYPES, defaultMonitored } = {}
) => {
  const artist = db.prepare('SELECT * FROM music_artists WHERE id = ?').get(artistId);
  if (!artist || !Array.isArray(releaseGroups)) return { inserted: 0, updated: 0 };

  const allowedTypes = new Set(albumTypes.map(t => String(t).toLowerCase()));
  const excludedSecondary = excludeSecondaryTypes instanceof Set
    ? excludeSecondaryTypes
    : new Set((excludeSecondaryTypes || []).map(t => String(t).toLowerCase()));
  const existingAlbums = db.prepare('SELECT id, mbid, title, status FROM music_albums WHERE artist_id = ?').all(artistId);
  let inserted = 0;
  let updated = 0;

  for (const rg of releaseGroups) {
    if (!rg.title) continue;

    const match = findMatchingAlbum(existingAlbums, rg);

    if (match) {
      const genresJson = JSON.stringify(rg.genres || []);
      db.prepare(`
        UPDATE music_albums SET
          mbid = COALESCE(mbid, ?),
          release_date = COALESCE(NULLIF(?, ''), release_date),
          year = COALESCE(?, year),
          album_type = COALESCE(NULLIF(album_type, 'Album'), ?),
          genres = CASE WHEN genres IS NULL OR genres = '[]' THEN ? ELSE genres END
        WHERE id = ?
      `).run(rg.mbid, rg.releaseDate || null, rg.year || null, rg.albumType || 'Album', genresJson, match.id);

      match.mbid = match.mbid || rg.mbid;
      updated++;
    } else if (insertMissing) {
      // Insert new missing release from artist's discography (studio albums only by default)
      const primaryType = (rg.albumType || 'Album').toLowerCase();
      if (!allowedTypes.has(primaryType)) continue;
      const secondary = Array.isArray(rg.secondaryTypes) ? rg.secondaryTypes : [];
      if (secondary.some(st => excludedSecondary.has(String(st).toLowerCase()))) continue;

      try {
        const profileId = artist.quality_profile_id || 1;
        const shouldMonitor = defaultMonitored !== undefined ? (defaultMonitored ? 1 : 0) : (artist.monitored ? 1 : 0);
        const insertRes = db.prepare(`
          INSERT INTO music_albums (
            mbid, artist_id, title, release_date, year, album_type, status, monitored, quality_profile_id, genres
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          rg.mbid,
          artistId,
          rg.title,
          rg.releaseDate,
          rg.year,
          rg.albumType || 'Album',
          shouldMonitor ? 'monitored' : 'unmonitored',
          shouldMonitor,
          profileId,
          JSON.stringify(rg.genres || [])
        );

        existingAlbums.push({
          id: insertRes.lastInsertRowid,
          mbid: rg.mbid,
          title: rg.title,
          status: shouldMonitor ? 'monitored' : 'unmonitored'
        });
        inserted++;
      } catch {
        // Unique constraint or duplicate
      }
    }
  }

  return { inserted, updated };
};

const getArtists = (limit = 0, offset = 0, sort = 'name_asc', filters = {}) => {
  const orderMap = {
    name_asc: 'a.name COLLATE NOCASE ASC',
    name_desc: 'a.name COLLATE NOCASE DESC',
    added_desc: 'a.added_at DESC',
    added_asc: 'a.added_at ASC',
    rating_desc: 'a.rating DESC',
  };
  const orderBy = orderMap[sort] || orderMap.name_asc;

  const conditions = [];
  const params = [];

  if (filters.monitored !== undefined) {
    conditions.push('a.monitored = ?');
    params.push(filters.monitored ? 1 : 0);
  }
  if (filters.status) {
    conditions.push('a.status = ?');
    params.push(filters.status);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  let query = `
    SELECT a.*,
      COUNT(DISTINCT al.id) as album_count,
      COUNT(DISTINCT CASE WHEN al.status = 'downloaded' THEN al.id END) as downloaded_albums,
      COUNT(DISTINCT CASE WHEN al.status = 'partial' OR (dt.album_id IS NOT NULL AND al.status != 'downloaded') THEN al.id END) as partial_albums,
      COUNT(DISTINCT t.id) as track_count,
      COALESCE(SUM(t.file_size), 0) as total_size
    FROM music_artists a
    LEFT JOIN music_albums al ON al.artist_id = a.id
    LEFT JOIN music_tracks t ON t.artist_id = a.id
    LEFT JOIN (
      SELECT DISTINCT album_id FROM music_tracks WHERE file_path IS NOT NULL
    ) dt ON dt.album_id = al.id
    ${whereClause}
    GROUP BY a.id
    ORDER BY ${orderBy}
  `;

  if (limit > 0) {
    query += ` LIMIT ? OFFSET ?`;
    params.push(limit, offset);
  }

  return db.prepare(query).all(...params);
};

const getArtistById = (id) => {
  const artist = db.prepare('SELECT * FROM music_artists WHERE id = ?').get(id);
  if (!artist) return null;

  const albums = db.prepare(`
    SELECT al.*,
      qp.preferred_format as quality_profile_format,
      COUNT(CASE WHEN t.file_path IS NOT NULL THEN 1 END) as downloaded_tracks,
      COALESCE(NULLIF(al.track_count, 0), COUNT(t.id)) as track_count,
      COUNT(DISTINCT CASE WHEN t.id IS NOT NULL THEN COALESCE(t.disc_number, 1) END) as disc_count,
      COALESCE(SUM(t.file_size), 0) as total_size
    FROM music_albums al
    LEFT JOIN music_tracks t ON t.album_id = al.id
    LEFT JOIN music_quality_profiles qp ON qp.id = al.quality_profile_id
    WHERE al.artist_id = ?
    GROUP BY al.id
    ORDER BY al.year ASC, al.title COLLATE NOCASE ASC
  `).all(id);

  return { ...artist, albums };
};

const updateArtist = (id, updates) => {
  const allowed = ['monitored', 'status', 'quality_profile_id', 'overview'];
  const sets = [];
  const params = [];
  for (const [k, v] of Object.entries(updates)) {
    if (allowed.includes(k)) {
      sets.push(`${k} = ?`);
      params.push(v);
    }
  }
  if (sets.length === 0) return;
  params.push(id);
  db.prepare(`UPDATE music_artists SET ${sets.join(', ')} WHERE id = ?`).run(...params);

  // If monitored status was updated, cascade to all albums and tracks for this artist
  if (updates.monitored !== undefined) {
    const isMonitored = updates.monitored === true || updates.monitored === 1 || updates.monitored === '1' ? 1 : 0;
    db.prepare('UPDATE music_albums SET monitored = ? WHERE artist_id = ?').run(isMonitored, id);
    if (!isMonitored) {
      db.prepare("UPDATE music_albums SET status = 'unmonitored' WHERE artist_id = ? AND status = 'monitored'").run(id);
    } else {
      db.prepare("UPDATE music_albums SET status = 'monitored' WHERE artist_id = ? AND status = 'unmonitored'").run(id);
    }
    db.prepare(`
      UPDATE music_tracks 
      SET monitored = ? 
      WHERE album_id IN (SELECT id FROM music_albums WHERE artist_id = ?)
    `).run(isMonitored, id);
  }
};

const deleteArtist = async (id, deleteFiles = false) => {
  const artist = db.prepare('SELECT * FROM music_artists WHERE id = ?').get(id);
  if (!artist) throw new Error('Artist not found');

  if (deleteFiles && artist.folder_path) {
    try {
      const { deleteFolderRecursive } = require('../utils/fileUtils');
      await deleteFolderRecursive(artist.folder_path);
    } catch (err) {
      console.error(`[Music] Failed to delete artist folder:`, err.message);
    }
  }

  // Cascade delete all albums and tracks for this artist
  const artistAlbums = db.prepare('SELECT id FROM music_albums WHERE artist_id = ?').all(id);
  for (const album of artistAlbums) {
    db.prepare('DELETE FROM music_tracks WHERE album_id = ?').run(album.id);
  }
  db.prepare('DELETE FROM music_albums WHERE artist_id = ?').run(id);
  db.prepare('DELETE FROM music_artists WHERE id = ?').run(id);
  eventBus.emit({ type: 'MUSIC_ARTIST_REMOVED', artistId: id, name: artist.name });
};


// ── Album CRUD ────────────────────────────────────────────────────────────────

const getAlbums = (limit = 0, offset = 0, sort = 'added_desc', filters = {}) => {
  const orderMap = {
    added_desc: 'al.added_at DESC',
    added_asc: 'al.added_at ASC',
    title_asc: 'al.title COLLATE NOCASE ASC',
    title_desc: 'al.title COLLATE NOCASE DESC',
    year_desc: 'al.year DESC',
    year_asc: 'al.year ASC',
    artist_asc: 'a.name COLLATE NOCASE ASC',
  };
  const orderBy = orderMap[sort] || orderMap.added_desc;

  const conditions = [];
  const params = [];

  if (filters.artistId) {
    conditions.push('al.artist_id = ?');
    params.push(filters.artistId);
  }
  if (filters.monitored !== undefined) {
    conditions.push('al.monitored = ?');
    params.push(filters.monitored ? 1 : 0);
  }
  if (filters.status) {
    conditions.push('al.status = ?');
    params.push(filters.status);
  }
  if (filters.albumType) {
    conditions.push('al.album_type = ?');
    params.push(filters.albumType);
  }
  if (filters.search) {
    conditions.push('(al.title LIKE ? OR a.name LIKE ?)');
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  let query = `
    SELECT al.*,
      a.name as artist_name, a.mbid as artist_mbid,
      qp.preferred_format as quality_profile_format,
      COUNT(CASE WHEN t.file_path IS NOT NULL THEN 1 END) as downloaded_tracks,
      COUNT(t.id) as total_tracks,
      COALESCE(NULLIF(al.track_count, 0), COUNT(t.id)) as track_count,
      COUNT(DISTINCT CASE WHEN t.id IS NOT NULL THEN COALESCE(t.disc_number, 1) END) as disc_count,
      COALESCE(SUM(t.file_size), 0) as total_size
    FROM music_albums al
    JOIN music_artists a ON a.id = al.artist_id
    LEFT JOIN music_tracks t ON t.album_id = al.id
    LEFT JOIN music_quality_profiles qp ON qp.id = al.quality_profile_id
    ${whereClause}
    GROUP BY al.id
    ORDER BY ${orderBy}
  `;

  if (limit > 0) {
    query += ` LIMIT ? OFFSET ?`;
    params.push(limit, offset);
  }

  return db.prepare(query).all(...params);
};

const getAlbumById = (id) => {
  const album = db.prepare(`
    SELECT al.*, a.name as artist_name, a.mbid as artist_mbid, a.id as artist_id_fk
    FROM music_albums al
    JOIN music_artists a ON a.id = al.artist_id
    WHERE al.id = ?
  `).get(id);
  if (!album) return null;

  const tracks = db.prepare(`
    SELECT * FROM music_tracks WHERE album_id = ?
    ORDER BY disc_number ASC, track_number ASC
  `).all(id);

  const discCount = new Set(tracks.map(t => t.disc_number || 1)).size;
  const trackCount = tracks.length || album.track_count || 0;
  return { ...album, track_count: trackCount, disc_count: discCount, tracks };
};

const updateAlbum = (id, updates) => {
  const allowed = ['monitored', 'status', 'quality_profile_id', 'file_format', 'file_bitdepth', 'file_samplerate'];
  const sets = [];
  const params = [];
  for (const [k, v] of Object.entries(updates)) {
    if (allowed.includes(k)) {
      sets.push(`${k} = ?`);
      params.push(v);
    }
  }
  if (sets.length === 0) return;
  params.push(id);
  db.prepare(`UPDATE music_albums SET ${sets.join(', ')} WHERE id = ?`).run(...params);
};

const deleteAlbum = async (id, deleteFiles = false) => {
  const album = db.prepare('SELECT * FROM music_albums WHERE id = ?').get(id);
  if (!album) throw new Error('Album not found');

  if (deleteFiles && album.folder_path) {
    try {
      const { deleteFolderRecursive } = require('../utils/fileUtils');
      await deleteFolderRecursive(album.folder_path);
    } catch (err) {
      console.error(`[Music] Failed to delete album folder:`, err.message);
    }
  }

  db.prepare('DELETE FROM music_tracks WHERE album_id = ?').run(id);
  db.prepare('DELETE FROM music_albums WHERE id = ?').run(id);
};


// ── Track CRUD ────────────────────────────────────────────────────────────────

const getTracksByAlbum = (albumId) =>
  db.prepare('SELECT * FROM music_tracks WHERE album_id = ? ORDER BY disc_number ASC, track_number ASC').all(albumId);

const updateTrack = (id, updates) => {
  const allowed = ['monitored', 'status', 'file_path', 'file_size', 'format', 'bitrate', 'bitdepth', 'samplerate'];
  const sets = [];
  const params = [];
  for (const [k, v] of Object.entries(updates)) {
    if (allowed.includes(k)) {
      sets.push(`${k} = ?`);
      params.push(v);
    }
  }
  if (sets.length === 0) return;
  params.push(id);
  db.prepare(`UPDATE music_tracks SET ${sets.join(', ')} WHERE id = ?`).run(...params);
};

// ── Stats ────────────────────────────────────────────────────────────────────

const getMusicStats = () => {
  const artistCount = db.prepare('SELECT COUNT(*) as count FROM music_artists').get()?.count || 0;
  const albumCount = db.prepare('SELECT COUNT(*) as count FROM music_albums').get()?.count || 0;
  const trackCount = db.prepare('SELECT COUNT(*) as count FROM music_tracks').get()?.count || 0;
  const downloadedAlbums = db.prepare("SELECT COUNT(*) as count FROM music_albums WHERE status = 'downloaded'").get()?.count || 0;
  const missingAlbums = db.prepare(`
    SELECT COUNT(*) as count 
    FROM music_albums al 
    JOIN music_artists a ON a.id = al.artist_id 
    WHERE a.monitored = 1 AND al.monitored = 1 AND al.status = 'monitored'
  `).get()?.count || 0;
  const totalSize = db.prepare('SELECT COALESCE(SUM(file_size), 0) as total FROM music_tracks').get()?.total || 0;

  const qualityDist = db.prepare(`
    SELECT format, COUNT(*) as count FROM music_tracks
    WHERE format IS NOT NULL AND file_path IS NOT NULL
    GROUP BY format ORDER BY count DESC
  `).all();

  return {
    artists: artistCount,
    albums: albumCount,
    tracks: trackCount,
    downloadedAlbums,
    missingAlbums,
    totalSize,
    qualityDistribution: qualityDist,
  };
};

// ── Missing albums ────────────────────────────────────────────────────────────

const getMissingAlbums = () =>
  db.prepare(`
    SELECT al.*, a.name as artist_name
    FROM music_albums al
    JOIN music_artists a ON a.id = al.artist_id
    WHERE a.monitored = 1 AND al.monitored = 1 AND al.status = 'monitored'
    ORDER BY a.name COLLATE NOCASE ASC, al.year ASC
  `).all();

const refreshArtist = async (artistId, { scanFiles = true } = {}) => {
  const artist = db.prepare('SELECT * FROM music_artists WHERE id = ?').get(artistId);
  if (!artist) return null;

  if (!artist.mbid && artist.name) {
    try {
      const mbResults = await musicMetadataService.searchArtist(artist.name);
      const match = musicMetadataService.findBestArtistMatch(artist.name, mbResults);
      if (match?.mbid) {
        db.prepare('UPDATE music_artists SET mbid = ?, sort_name = COALESCE(NULLIF(?, ""), sort_name), disambiguation = ? WHERE id = ?')
          .run(match.mbid, match.sortName || match.name, match.disambiguation || '', artist.id);
        artist.mbid = match.mbid;
      }
    } catch (err) {
      console.warn(`[MusicMetadata] Could not resolve MBID for ${artist.name}:`, err.message);
    }
  }

  if (!artist.mbid) {
    throw new Error(`Could not resolve MusicBrainz ID for artist "${artist.name}"`);
  }

  musicMetadataService.clearCache(artist.mbid);
  let fresh = await musicMetadataService.getArtistById(artist.mbid);

  // If the resolved MBID returned 0 release groups, check if there is a better candidate
  // on MusicBrainz (e.g. Shawn Carter vs Jeremy Jackson for "Jay Z")
  if ((!fresh || !fresh.releaseGroups || fresh.releaseGroups.length === 0) && artist.name) {
    try {
      const mbResults = await musicMetadataService.searchArtist(artist.name);
      const betterMatch = musicMetadataService.findBestArtistMatch(artist.name, mbResults);
      if (betterMatch?.mbid && betterMatch.mbid !== artist.mbid) {
        console.log(`[MusicMetadata] Re-matching artist "${artist.name}" (previous MBID ${artist.mbid} had 0 releases) -> ${betterMatch.name} (${betterMatch.mbid})`);
        musicMetadataService.clearCache(betterMatch.mbid);
        const betterFresh = await musicMetadataService.getArtistById(betterMatch.mbid);
        if (betterFresh && (betterFresh.releaseGroups?.length > 0 || !fresh)) {
          db.prepare('UPDATE music_artists SET mbid = ?, sort_name = COALESCE(NULLIF(?, ""), sort_name), disambiguation = ? WHERE id = ?')
            .run(betterMatch.mbid, betterFresh.sortName || betterMatch.name, betterFresh.disambiguation || '', artist.id);
          artist.mbid = betterMatch.mbid;
          fresh = betterFresh;
        }
      }
    } catch (err) {
      console.warn(`[MusicMetadata] Error attempting artist rematch for ${artist.name}:`, err.message);
    }
  }

  if (!fresh) return artist;

  db.prepare(`
    UPDATE music_artists SET
      overview = COALESCE(NULLIF(overview, ''), ?),
      genres = CASE WHEN genres IS NULL OR genres = '[]' THEN ? ELSE genres END,
      rating = COALESCE(NULLIF(rating, 0), ?),
      disambiguation = COALESCE(NULLIF(disambiguation, ''), ?),
      sort_name = COALESCE(NULLIF(sort_name, ''), ?),
      last_refreshed_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    fresh.overview || '',
    JSON.stringify(fresh.genres || []),
    fresh.rating || 0,
    fresh.disambiguation || '',
    fresh.sortName || artist.name,
    artist.id
  );

  const cacheKey = artist.mbid || `artist_${artist.id}`;
  const cachedImgPath = imageService.artistImagePath(cacheKey);
  try {
    musicMetadataService.clearCache(artist.mbid);
    const imageUrl = await musicMetadataService.getArtistImageUrl(artist.mbid, artist.name);
    if (imageUrl) {
      if (fs.existsSync(cachedImgPath)) {
        try { fs.unlinkSync(cachedImgPath); } catch { /* ignore */ }
      }
      await imageService.ensureArtistImage(cacheKey, imageUrl);
      db.prepare('UPDATE music_artists SET image_path = ? WHERE id = ?').run(imageUrl, artist.id);
    }
  } catch { /* ignore */ }

  if (fresh.releaseGroups?.length > 0) {
    await syncArtistAlbums(artist.id, fresh.releaseGroups);
  }

  if (scanFiles) {
    try {
      const { scanMusicLibrary } = require('./musicScannerService');
      await scanMusicLibrary(null, null, { artistId: artist.id });
    } catch (err) {
      console.warn(`[MusicMetadata] Could not scan local files for ${artist.name}:`, err.message);
    }
  }

  eventBus.emit({ type: 'MUSIC_ARTIST_UPDATED', artistId: artist.id });
  return db.prepare('SELECT * FROM music_artists WHERE id = ?').get(artist.id);
};

module.exports = {
  getMusicNamingConfig,
  sanitizeName,
  formatArtistFolder,
  formatAlbumFolder,
  isUsableLibraryPath,
  ensureArtistFolder,
  ensureAllArtistFolders,
  addArtist,
  syncArtistAlbums,
  getUnaddedDiscographyAlbums,
  refreshArtist,
  getArtists,
  getArtistById,
  updateArtist,
  deleteArtist,
  getAlbums,
  getAlbumById,
  updateAlbum,
  deleteAlbum,
  getTracksByAlbum,
  updateTrack,
  getMusicStats,
  getMissingAlbums,
};
