/**
 * musicScannerService.js
 * Scans configured music library root folders for audio files,
 * extracts embedded metadata (tags), inserts/updates artists, albums,
 * and tracks, and marks files missing from disk as monitored.
 */

const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const db = require('../config/database');
const eventBus = require('./eventBus');
const { parseMusicFormat } = require('../utils/mediaParsing');
const { findAllAudioFiles, readAudioTags, isIgnoredMusicDir } = require('./musicImportService');
const musicLibraryService = require('./musicLibraryService');
const musicMetadataService = require('./musicMetadataService');
const imageService = require('./imageService');
const { safeLogValue } = require('../utils/safeLog');
const { isInsideRoot } = require('../utils/fileUtils');

const MAX_CUE_CACHE = 200;
const cueFolderCache = new Map();

const setCueCache = (folderPath, val) => {
  if (cueFolderCache.has(folderPath)) {
    cueFolderCache.delete(folderPath);
  } else if (cueFolderCache.size >= MAX_CUE_CACHE) {
    const oldest = cueFolderCache.keys().next().value;
    cueFolderCache.delete(oldest);
  }
  cueFolderCache.set(folderPath, val);
};

const clearCueCache = () => {
  cueFolderCache.clear();
};

const parseCueSheetForFolder = async (folderPath) => {
  if (cueFolderCache.has(folderPath)) {
    const val = cueFolderCache.get(folderPath);
    // Refresh LRU order
    cueFolderCache.delete(folderPath);
    cueFolderCache.set(folderPath, val);
    return val;
  }

  try {
    const files = await fsp.readdir(folderPath);
    const cueFile = files.find(f => f.toLowerCase().endsWith('.cue'));
    if (!cueFile) {
      setCueCache(folderPath, null);
      return null;
    }

    const content = await fsp.readFile(path.join(folderPath, cueFile), 'utf8');
    const tracks = [];
    let currentTrack = null;
    let currentFile = null;

    for (const line of content.split(/\r?\n/)) {
      const fileMatch = line.match(/^\s*FILE\s+"([^"]+)"/i);
      if (fileMatch) currentFile = fileMatch[1].trim();

      const trackMatch = line.match(/^\s*TRACK\s+(\d+)\s+AUDIO/i);
      if (trackMatch) {
        currentTrack = { trackNumber: parseInt(trackMatch[1], 10), title: '', file: currentFile };
        tracks.push(currentTrack);
        continue;
      }
      const titleMatch = line.match(/^\s*TITLE\s+"([^"]+)"/i);
      if (titleMatch && currentTrack && !currentTrack.title) {
        currentTrack.title = titleMatch[1].trim();
      }
    }

    setCueCache(folderPath, tracks);
    return tracks;
  } catch {
    setCueCache(folderPath, null);
    return null;
  }
};

const LOSSLESS_FORMATS = new Set(['FLAC', 'ALAC', 'WAV', 'APE', 'AIFF', 'DSD', 'WV']);

const cleanTrackNorm = (title) => (title || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const audioQualityScore = ({ format, bitdepth, samplerate, bitrate, file_size }) => {
  const fmt = String(format || '').toUpperCase();
  const tier = LOSSLESS_FORMATS.has(fmt) ? 1e12 : 0;
  return tier + ((Number(bitdepth) || 0) * 1e8) + ((Number(samplerate) || 0) * 1e3) + ((Number(bitrate) || 0) * 10) + Math.min(Number(file_size) || 0, 1e9) / 1e9;
};

const scanMusicLibrary = async (onProgress = null, checkCancelled = null, options = {}) => {
  const musicPaths = db.prepare("SELECT * FROM library_paths WHERE type = 'music'").all();

  const results = {
    totalFiles: 0,
    processedFiles: 0,
    addedTracksCount: 0,
    addedAlbumsCount: 0,
    addedArtistsCount: 0,
    removedTracksCount: 0,
    unreachablePaths: [],
    emptyPaths: [],
    addedTracks: [],
    errors: [],
  };

  const touchedArtistIds = new Set();
  const targetArtistId = options?.artistId ? Number(options.artistId) : null;
  const targetArtist = targetArtistId
    ? db.prepare('SELECT * FROM music_artists WHERE id = ?').get(targetArtistId)
    : null;
  if (targetArtistId && !targetArtist) return results;

  if (!musicPaths || musicPaths.length === 0) {
    return results;
  }

  let targetFolder = null;
  if (targetArtist) {
    targetFolder = musicLibraryService.ensureArtistFolder(targetArtist);
  } else {
    // Make sure every tracked artist has its folder on disk, so dropped-in files are
    // picked up by this scan (and so artists added earlier get their folder created).
    try {
      const createdFolders = musicLibraryService.ensureAllArtistFolders();
      if (createdFolders > 0) console.log(`[MusicScanner] Ensured ${createdFolders} artist folder(s) (created/relinked).`);
    } catch (err) {
      console.warn('[MusicScanner] Failed to ensure artist folders:', err.message);
    }

    // Automatically merge and clean up any duplicate or featuring artists sharing a folder path
    try {
      consolidateDuplicateArtists(db);
    } catch (err) {
      console.warn('[MusicScanner] Failed to consolidate duplicate artists:', err.message);
    }
  }

  const defaultProfile = db.prepare('SELECT id FROM music_quality_profiles ORDER BY id ASC LIMIT 1').get();
  const defaultProfileId = defaultProfile?.id || null;

  const accessibleRoots = [];
  const allAudioFiles = [];

  // 1. Check reachability, discover artist folders (even if empty), and gather audio files
  for (const libPath of musicPaths) {
    if (checkCancelled && checkCancelled()) break;

    try {
      const exists = fs.existsSync(libPath.path);
      if (!exists) {
        results.unreachablePaths.push({ path: libPath.path, error: 'Path not accessible or drive disconnected' });
        continue;
      }
      accessibleRoots.push(libPath.path);

      if (onProgress) {
        onProgress({ currentPhase: `Discovering artist folders and audio files in ${path.basename(libPath.path)}...`, processedFiles: 0, totalFiles: 0 });
      }

      if (targetArtistId) {
        if (!targetFolder || !isInsideRoot(libPath.path, targetFolder)) continue;
        const files = await findAllAudioFiles(targetFolder);
        if (files.length === 0) {
          results.emptyPaths.push({ path: targetFolder, error: 'No audio files found' });
        } else {
          allAudioFiles.push(...files);
        }
        continue;
      }

      // Discover all top-level artist directories under this music root (even if completely empty)
      try {
        const dirEntries = await fsp.readdir(libPath.path, { withFileTypes: true });
        const selectArtistByFolder = db.prepare('SELECT id, name, folder_path, mbid FROM music_artists WHERE folder_path = ? LIMIT 1');
        const selectArtistByName = db.prepare(`
          SELECT id, name, folder_path, mbid FROM music_artists
          WHERE name LIKE ? COLLATE NOCASE OR sort_name LIKE ? COLLATE NOCASE
          LIMIT 1
        `);
        const updateArtistFolder = db.prepare('UPDATE music_artists SET folder_path = ? WHERE id = ?');
        const insertArtist = db.prepare(`
          INSERT INTO music_artists (name, sort_name, genres, status, monitored, folder_path, quality_profile_id)
          VALUES (?, ?, '[]', 'monitored', 1, ?, ?)
        `);

        // Batch discovery in groups of 50 inside transactions with event-loop yields
        const entriesToProcess = dirEntries.filter(entry => {
          if (!entry.isDirectory()) return false;
          const folderName = entry.name.trim();
          if (!folderName) return false;
          if (isIgnoredMusicDir(folderName)) return false;
          if (folderName.startsWith('@') || folderName.startsWith('$') || /^lost\+found$/i.test(folderName)) return false;
          return true;
        });

        const BATCH_SIZE = 50;
        for (let b = 0; b < entriesToProcess.length; b += BATCH_SIZE) {
          const batch = entriesToProcess.slice(b, b + BATCH_SIZE);
          db.transaction(() => {
            for (const entry of batch) {
              const folderName = entry.name.trim();
              const artistFolder = path.join(libPath.path, folderName);

              // Check if artist already exists in DB
              let existingArtist = selectArtistByFolder.get(artistFolder);
              if (!existingArtist) {
                existingArtist = selectArtistByName.get(folderName, folderName);
                if (existingArtist && (!existingArtist.folder_path || !fs.existsSync(existingArtist.folder_path))) {
                  try {
                    updateArtistFolder.run(artistFolder, existingArtist.id);
                    existingArtist.folder_path = artistFolder;
                  } catch { /* ignore */ }
                }
              }

              if (!existingArtist) {
                try {
                  const info = insertArtist.run(folderName, folderName, artistFolder, defaultProfileId);
                  touchedArtistIds.add(info.lastInsertRowid);
                  results.addedArtistsCount++;
                  console.log(`[MusicScanner] Discovered new artist folder (including empty): "${folderName}" (${artistFolder})`);
                } catch (err) {
                  console.warn(`[MusicScanner] Failed to insert artist folder ${folderName}:`, err.message);
                }
              }
            }
          })();

          if (b + BATCH_SIZE < entriesToProcess.length) {
            await new Promise(r => setImmediate(r));
          }
        }
      } catch (err) {
        console.warn(`[MusicScanner] Failed to read top-level directories in ${libPath.path}:`, err.message);
      }

      const files = await findAllAudioFiles(libPath.path);
      if (files.length === 0) {
        results.emptyPaths.push({ path: libPath.path, error: 'No audio files found' });
      } else {
        allAudioFiles.push(...files);
      }
    } catch (err) {
      console.error(`[MusicScanner] Error gathering from ${libPath.path}:`, err.message);
      results.unreachablePaths.push({ path: libPath.path, error: err.message });
    }
  }

  results.totalFiles = allAudioFiles.length;

  // 2. Pre-fetch known tracks for fast diffing
  const existingTracks = new Map();
  const dbTracks = db.prepare('SELECT id, file_path, file_size FROM music_tracks WHERE file_path IS NOT NULL').all();
  for (const t of dbTracks) {
    existingTracks.set(t.file_path, t);
  }

  // 3. Process each audio file
  let processed = 0;
  for (const filePath of allAudioFiles) {
    if (checkCancelled && checkCancelled()) {
      break;
    }

    processed++;
    results.processedFiles = processed;

    if (onProgress && (processed % 5 === 0 || processed === allAudioFiles.length)) {
      onProgress({
        currentPhase: `Processing audio metadata (${processed}/${allAudioFiles.length})`,
        currentFile: path.basename(filePath),
        processedFiles: processed,
        totalFiles: allAudioFiles.length,
      });
      await new Promise(r => setImmediate(r));
    }

    try {
      const stat = await fsp.stat(filePath).catch(() => null);
      if (!stat) continue;

      const existing = existingTracks.get(filePath);
      if (existing && existing.file_size === stat.size) {
        // Unchanged track — skip re-parsing
        continue;
      }

      // Read audio tags via ffprobe
      const tags = await readAudioTags(filePath);
      const artistName = (tags.albumArtist || tags.artist || 'Unknown Artist').trim();
      let albumTitle = (tags.album || path.basename(path.dirname(filePath)) || 'Unknown Album').trim();
      const discMatch = albumTitle.match(/\s*(?:[([{-]|\b)(?:cd|disc|disk)\s*(\d+)(?:[)\]}]|\b|$)/i);
      let discNumber = tags.discNumber || 1;
      if (discMatch) {
        if (!discNumber || discNumber === 1) {
          discNumber = parseInt(discMatch[1], 10);
        }
        albumTitle = albumTitle.replace(discMatch[0], '').replace(/\s{2,}/g, ' ').replace(/\s*[-–—]\s*$/, '').trim();
      }

      // Check if folder is a CD/Disc subfolder
      let albumFolder = path.dirname(filePath);
      const parentDir = path.basename(albumFolder);
      const folderDiscMatch = parentDir.match(/^(?:cd|disc|disk)\s*(\d+)$/i);
      if (folderDiscMatch) {
        if (!discMatch || discNumber === 1) {
          discNumber = parseInt(folderDiscMatch[1], 10);
        }
        albumFolder = path.dirname(albumFolder);
        if (albumTitle.toLowerCase() === parentDir.toLowerCase()) {
          albumTitle = path.basename(albumFolder).replace(/\s*\(\d{4}\)$/, '').trim();
        }
      }
      albumTitle = albumTitle.replace(/\s*\(\d{4}\)$/, '').trim();

      const trackTitle = (tags.title || path.basename(filePath, path.extname(filePath))).trim();
      let trackNumber = tags.trackNumber || null;
      const format = tags.codec || parseMusicFormat(filePath) || path.extname(filePath).replace('.', '').toUpperCase();

      // Determine top-level artist directory under the music root
      let topArtistFolder = null;
      let topFolderArtist = null;
      const containingRoot = accessibleRoots.find(r => isInsideRoot(r, filePath));
      if (containingRoot) {
        const rel = path.relative(path.resolve(containingRoot), path.resolve(filePath));
        const segs = rel.split(path.sep);
        if (segs.length >= 2) {
          topFolderArtist = segs[0].trim();
          topArtistFolder = path.join(containingRoot, segs[0]);
        }
      }
      if (!topArtistFolder) {
        topArtistFolder = path.dirname(albumFolder);
        topFolderArtist = path.basename(topArtistFolder).trim();
      }

      // Find or create artist
      let artist = null;
      // 1. Match by top-level folder path on disk (prevents compilation/remix tracks in artist folder from creating phantom artists)
      if (topArtistFolder) {
        const folderArtists = db.prepare('SELECT id, name, folder_path, mbid FROM music_artists WHERE folder_path = ?').all(topArtistFolder);
        if (folderArtists.length > 0) {
          artist = folderArtists.find(a => topFolderArtist && a.name.toLowerCase() === topFolderArtist.toLowerCase()) || folderArtists[0];
        }
      }
      // 2. Match by top-level folder name (case-insensitive)
      if (!artist && topFolderArtist) {
        artist = db.prepare(`
          SELECT id, name, folder_path, mbid FROM music_artists
          WHERE name LIKE ? COLLATE NOCASE OR sort_name LIKE ? COLLATE NOCASE
          LIMIT 1
        `).get(topFolderArtist, topFolderArtist);
        if (artist && (!artist.folder_path || !fs.existsSync(artist.folder_path))) {
          try {
            db.prepare('UPDATE music_artists SET folder_path = ? WHERE id = ?').run(topArtistFolder, artist.id);
            artist.folder_path = topArtistFolder;
          } catch { /* ignore */ }
        }
      }
      // 3. Match by MBID tag
      if (!artist && tags.mbidArtist) {
        artist = db.prepare('SELECT id, name, folder_path, mbid FROM music_artists WHERE mbid = ?').get(tags.mbidArtist);
      }
      // 4. Match by tag artist name
      if (!artist && artistName) {
        artist = db.prepare(`
          SELECT id, name, folder_path, mbid FROM music_artists
          WHERE name LIKE ? COLLATE NOCASE OR sort_name LIKE ? COLLATE NOCASE
          LIMIT 1
        `).get(artistName, artistName);
      }
      // 5. Create new artist if not found anywhere
      if (!artist) {
        const resolvedArtistName = topFolderArtist || artistName;
        const insertArtist = db.prepare(`
          INSERT INTO music_artists (mbid, name, sort_name, genres, status, monitored, folder_path, quality_profile_id)
          VALUES (?, ?, ?, ?, 'monitored', 1, ?, ?)
        `).run(
          tags.mbidArtist || null,
          resolvedArtistName,
          resolvedArtistName,
          JSON.stringify(tags.genre ? [tags.genre] : []),
          topArtistFolder,
          defaultProfileId
        );
        artist = { id: insertArtist.lastInsertRowid, name: resolvedArtistName, folder_path: topArtistFolder };
        results.addedArtistsCount++;
      }
      if (artist?.id) {
        touchedArtistIds.add(artist.id);
      }

      // Find or create album
      let album = null;
      if (tags.mbidRelease) {
        album = db.prepare('SELECT id, title, folder_path FROM music_albums WHERE mbid = ?').get(tags.mbidRelease);
      }
      // Match by albumFolder path if already set
      if (!album && albumFolder) {
        album = db.prepare(`
          SELECT id, title, folder_path FROM music_albums
          WHERE artist_id = ? AND folder_path = ?
          LIMIT 1
        `).get(artist.id, albumFolder);
      }
      // Match by tag album title
      if (!album && albumTitle) {
        album = db.prepare(`
          SELECT id, title, folder_path FROM music_albums
          WHERE artist_id = ? AND title LIKE ? COLLATE NOCASE
          LIMIT 1
        `).get(artist.id, albumTitle);

        // Fallback: match by clean alphanumeric title
        if (!album) {
          const cleanNorm = albumTitle.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
          const artistAlbums = db.prepare('SELECT id, title, folder_path FROM music_albums WHERE artist_id = ?').all(artist.id);
          album = artistAlbums.find(a => a.title.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() === cleanNorm) || null;
        }
      }
      // Match by folder name (e.g. "Back to Mine (2022)" -> "Back to Mine")
      const folderAlbumTitle = path.basename(albumFolder).replace(/\s*\(\d{4}\)$/, '').trim();
      if (!album && folderAlbumTitle) {
        album = db.prepare(`
          SELECT id, title, folder_path FROM music_albums
          WHERE artist_id = ? AND title LIKE ? COLLATE NOCASE
          LIMIT 1
        `).get(artist.id, folderAlbumTitle);

        if (!album) {
          const folderCleanNorm = folderAlbumTitle.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
          const artistAlbums = db.prepare('SELECT id, title, folder_path FROM music_albums WHERE artist_id = ?').all(artist.id);
          album = artistAlbums.find(a => a.title.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() === folderCleanNorm) || null;
        }
      }
      // If album found, link folder_path if not set
      if (album && (!album.folder_path || !fs.existsSync(album.folder_path))) {
        try {
          db.prepare('UPDATE music_albums SET folder_path = ? WHERE id = ?').run(albumFolder, album.id);
          album.folder_path = albumFolder;
        } catch { /* ignore */ }
      }
      if (!album) {
        const finalAlbumTitle = folderAlbumTitle || albumTitle;
        const insertAlbum = db.prepare(`
          INSERT INTO music_albums (
            mbid, artist_id, title, year, album_type, status, monitored,
            folder_path, file_format, file_bitdepth, file_samplerate, quality_profile_id
          ) VALUES (?, ?, ?, ?, 'Album', 'downloaded', 1, ?, ?, ?, ?, ?)
        `).run(
          tags.mbidRelease || null,
          artist.id,
          finalAlbumTitle,
          tags.year || null,
          albumFolder,
          format,
          tags.bitsPerSample || null,
          tags.sampleRate || null,
          defaultProfileId
        );
        album = { id: insertAlbum.lastInsertRowid, title: finalAlbumTitle, folder_path: albumFolder };
        results.addedAlbumsCount++;
      }

      // Resolve trackNumber accurately (handle missing tags, 00 prefixes, CUE sheets, and collisions)
      if (!trackNumber) {
        const baseName = path.basename(filePath);
        const fnMatch = baseName.match(/^(?:(?:\d{1,2})[-_.])?0*([1-9]\d{0,2})\s*[-._ ]/);
        if (fnMatch) {
          trackNumber = parseInt(fnMatch[1], 10);
        }
      }

      // Try matching from CUE sheet in album folder
      if (!trackNumber && albumFolder) {
        const cueTracks = await parseCueSheetForFolder(albumFolder);
        if (cueTracks && cueTracks.length > 0) {
          const cleanNorm = trackTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
          let matched = cueTracks.find(ct => ct.title.toLowerCase().replace(/[^a-z0-9]/g, '') === cleanNorm);
          if (!matched) {
            matched = cueTracks.find(ct => {
              const ctNorm = ct.title.toLowerCase().replace(/[^a-z0-9]/g, '');
              return ctNorm && (ctNorm.includes(cleanNorm) || cleanNorm.includes(ctNorm));
            });
          }
          if (matched) {
            trackNumber = matched.trackNumber;
          }
        }
      }

      // Try matching by title against MusicBrainz release group tracks if album has MBID
      if (!trackNumber && album?.mbid) {
        try {
          const mbTracks = await musicMetadataService.getReleaseGroupTracks(album.mbid);
          const cleanNorm = trackTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
          let matchedMb = mbTracks.find(mt => (mt.title || '').toLowerCase().replace(/[^a-z0-9]/g, '') === cleanNorm);
          if (!matchedMb) {
            matchedMb = mbTracks.find(mt => {
              const mtNorm = (mt.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
              return mtNorm && (mtNorm.includes(cleanNorm) || cleanNorm.includes(mtNorm));
            });
          }
          if (matchedMb) {
            trackNumber = matchedMb.track_number;
            if (matchedMb.disc_number) discNumber = matchedMb.disc_number;
          }
        } catch { /* ignore */ }
      }

      // Try matching by title against existing tracks in this album
      if (!trackNumber && album?.id) {
        const cleanNorm = trackTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
        const existingAlbumTracks = db.prepare('SELECT id, track_number, disc_number, title FROM music_tracks WHERE album_id = ?').all(album.id);
        let matchedEt = existingAlbumTracks.find(et => (et.title || '').toLowerCase().replace(/[^a-z0-9]/g, '') === cleanNorm);
        if (!matchedEt) {
          matchedEt = existingAlbumTracks.find(et => {
            const etNorm = (et.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
            return etNorm && (etNorm.includes(cleanNorm) || cleanNorm.includes(etNorm));
          });
        }
        if (matchedEt) {
          trackNumber = matchedEt.track_number;
          if (matchedEt.disc_number) discNumber = matchedEt.disc_number;
        }
      }

      // Detect and prevent collision: if trackNumber (or same title) is already used by a DIFFERENT file in this album,
      // prefer the higher-quality audio file instead of allocating a duplicate track number.
      let skipDuplicateTrack = false;
      if (album?.id) {
        const newTrackScore = audioQualityScore({
          format,
          bitdepth: tags.bitsPerSample,
          samplerate: tags.sampleRate,
          bitrate: tags.bitrate,
          file_size: stat.size,
        });
        const newNorm = cleanTrackNorm(trackTitle);

        let conflict = false;
        let sameTitleMatch = null;

        if (trackNumber) {
          const existingSlot = db.prepare(`
            SELECT id, title, track_number, file_path, format, bitdepth, samplerate, bitrate, file_size
            FROM music_tracks
            WHERE album_id = ? AND disc_number = ? AND track_number = ?
          `).get(album.id, discNumber, trackNumber);
          if (existingSlot && existingSlot.file_path && existingSlot.file_path !== filePath) {
            if (newNorm && cleanTrackNorm(existingSlot.title) === newNorm) {
              sameTitleMatch = existingSlot;
            } else if (!fs.existsSync(existingSlot.file_path)) {
              // Stale missing file — replace slot directly
            } else {
              conflict = true;
            }
          }
        }

        if (!sameTitleMatch && newNorm) {
          const discTracks = db.prepare(`
            SELECT id, title, track_number, file_path, format, bitdepth, samplerate, bitrate, file_size
            FROM music_tracks
            WHERE album_id = ? AND disc_number = ? AND file_path IS NOT NULL
          `).all(album.id, discNumber);
          const dup = discTracks.find(t => t.file_path !== filePath && cleanTrackNorm(t.title) === newNorm);
          if (dup) sameTitleMatch = dup;
        }

        if (sameTitleMatch) {
          const existingExists = sameTitleMatch.file_path && fs.existsSync(sameTitleMatch.file_path);
          if (existingExists && newTrackScore <= audioQualityScore(sameTitleMatch)) {
            skipDuplicateTrack = true;
          } else {
            trackNumber = sameTitleMatch.track_number;
            conflict = false;
          }
        }

        if (!skipDuplicateTrack && (!trackNumber || conflict)) {
          const maxTrack = db.prepare(`
            SELECT COALESCE(MAX(track_number), 0) as max_num
            FROM music_tracks
            WHERE album_id = ? AND disc_number = ?
          `).get(album.id, discNumber)?.max_num || 0;
          trackNumber = maxTrack + 1;
        }

        if (!skipDuplicateTrack) {
          // If this filePath was previously assigned to a different track_number in this album, clean up the stale record
          db.prepare(`
            DELETE FROM music_tracks
            WHERE album_id = ? AND file_path = ? AND (disc_number != ? OR track_number != ?)
          `).run(album.id, filePath, discNumber, trackNumber);
        }
      } else if (!trackNumber) {
        trackNumber = 1;
      }

      if (skipDuplicateTrack) {
        continue;
      }

      // Insert or update track record
      db.prepare(`
        INSERT INTO music_tracks (
          mbid, album_id, artist_id, title, track_number, disc_number,
          duration, file_path, file_size, format, bitrate, bitdepth, samplerate, status, monitored
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'downloaded', 1)
        ON CONFLICT(album_id, disc_number, track_number) DO UPDATE SET
          title = excluded.title,
          file_path = excluded.file_path,
          file_size = excluded.file_size,
          format = excluded.format,
          bitrate = excluded.bitrate,
          bitdepth = excluded.bitdepth,
          samplerate = excluded.samplerate,
          duration = excluded.duration,
          status = 'downloaded'
      `).run(
        tags.mbidRecording || null,
        album.id,
        artist.id,
        trackTitle,
        trackNumber,
        discNumber,
        tags.duration || null,
        filePath,
        stat.size,
        format,
        tags.bitrate || null,
        tags.bitsPerSample || null,
        tags.sampleRate || null
      );

      // Keep album updated
      db.prepare(`
        UPDATE music_albums SET
          status = CASE
            WHEN expected_track_count > 0 AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) >= expected_track_count THEN 'downloaded'
            WHEN expected_track_count > 0 AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) > 0 THEN 'partial'
            WHEN (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) > 0 THEN 'downloaded'
            ELSE 'monitored'
          END,
          file_format = COALESCE(file_format, ?),
          track_count = (SELECT COUNT(*) FROM music_tracks WHERE album_id = ?),
          file_size = (SELECT COALESCE(SUM(file_size), 0) FROM music_tracks WHERE album_id = ?)
        WHERE id = ?
      `).run(album.id, album.id, album.id, format, album.id, album.id, album.id);

      // Ensure album folder on disk has cover.jpg
      if (albumFolder && !imageService.findAlbumFolderCover(albumFolder)) {
        try {
          const folderCover = path.join(albumFolder, 'cover.jpg');
          const extracted = await imageService.extractEmbeddedCover(filePath, folderCover);
          if (!extracted && album.mbid) {
            const cachedCover = imageService.albumCoverPath(album.mbid);
            if (fs.existsSync(cachedCover)) {
              imageService.saveCoverToAlbumFolder(albumFolder, cachedCover);
            }
          }
        } catch { /* ignore */ }
      }

      results.addedTracksCount++;
      if (results.addedTracks.length < 50) {
        results.addedTracks.push({
          title: trackTitle,
          artist: artist.name,
          album: album.title,
          path: filePath
        });
      }
    } catch (err) {
      console.error('%s', safeLogValue(`[MusicScanner] Failed processing file ${filePath}: ${err.message}`).replace(/\n|\r/g, ''));
      results.errors.push(`Failed to scan ${path.basename(filePath)}: ${err.message}`);
    }
  }

  // 4. Verify removed / deleted files on accessible roots
  if (onProgress && !(checkCancelled && checkCancelled())) {
    onProgress({ currentPhase: 'Checking for deleted music files...', processedFiles: processed, totalFiles: allAudioFiles.length });
  }

  const existingDownloadTracks = targetArtistId
    ? db.prepare('SELECT id, album_id, file_path FROM music_tracks WHERE file_path IS NOT NULL AND artist_id = ?').all(targetArtistId)
    : db.prepare('SELECT id, album_id, file_path FROM music_tracks WHERE file_path IS NOT NULL').all();
  const affectedAlbumIds = new Set();

  for (const trk of existingDownloadTracks) {
    if (accessibleRoots.some(r => isInsideRoot(r, trk.file_path))) {
      if (!fs.existsSync(trk.file_path)) {
        db.prepare("UPDATE music_tracks SET file_path = NULL, file_size = 0, status = 'monitored' WHERE id = ?").run(trk.id);
        results.removedTracksCount++;
        affectedAlbumIds.add(trk.album_id);
      }
    }
  }

  for (const albumId of affectedAlbumIds) {
    const downloadedRemaining = db.prepare("SELECT COUNT(*) as count FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL").get(albumId)?.count || 0;
    if (downloadedRemaining === 0) {
      db.prepare("UPDATE music_albums SET status = 'monitored' WHERE id = ?").run(albumId);
    }
  }

  // 5. Consolidate any multi-disc split albums and deduplicate multi-format tracks
  consolidateMultiDiscAlbums(db);
  deduplicateAlbumTracks(db);

  // 6. Enrich touched artists with MusicBrainz metadata, release groups & missing albums
  if (touchedArtistIds.size > 0) {
    const artistList = Array.from(touchedArtistIds);
    let idx = 0;
    for (const artistId of artistList) {
      if (checkCancelled && checkCancelled()) break;
      idx++;

      const art = db.prepare('SELECT id, name, mbid, last_refreshed_at FROM music_artists WHERE id = ?').get(artistId);
      if (!art) continue;

      // If the artist already has an MBID and has been refreshed, skip re-syncing during file scan
      if (art.mbid && art.last_refreshed_at) {
        continue;
      }

      if (onProgress) {
        onProgress({
          currentPhase: `Syncing artist discography (${idx}/${artistList.length}): ${art.name}`,
          currentFile: art.name,
          processedFiles: idx,
          totalFiles: artistList.length,
        });
      }

      try {
        const preCount = db.prepare('SELECT COUNT(*) as count FROM music_albums WHERE artist_id = ?').get(artistId)?.count || 0;
        await musicLibraryService.refreshArtist(artistId, { scanFiles: false });
        const postCount = db.prepare('SELECT COUNT(*) as count FROM music_albums WHERE artist_id = ?').get(artistId)?.count || 0;
        if (postCount > preCount) {
          results.addedAlbumsCount += (postCount - preCount);
        }
      } catch (err) {
        console.warn(`[MusicScanner] Could not refresh artist ${art.name}:`, err.message);
      }
    }
  }

  if (results.addedTracksCount > 0 || results.removedTracksCount > 0 || results.addedAlbumsCount > 0) {
    eventBus.emit({
      type: 'MUSIC_LIBRARY_SCANNED',
      addedTracks: results.addedTracksCount,
      addedAlbums: results.addedAlbumsCount,
      removedTracks: results.removedTracksCount,
    });
  }

  try {
    require('../routes/library/system').invalidateStatsCache();
  } catch { /* ignore */ }

  clearCueCache();

  return results;
};

/**
 * Consolidates split multi-disc albums (e.g. "Album (CD1)" and "Album (Disc 2)") into a single
 * canonical album ("Album") with tracks assigned to their respective disc numbers.
 */
const consolidateMultiDiscAlbums = (database = db) => {
  try {
    const allAlbums = database.prepare(`
      SELECT id, artist_id, title, folder_path, cover_path, status, file_format, file_bitdepth, file_samplerate
      FROM music_albums
    `).all();

    const splitAlbums = allAlbums.filter(a => /\s*(?:[([{-]|\b)(?:cd|disc|disk)\s*(\d+)(?:[)\]}]|\b|$)/i.test(a.title));

    for (const split of splitAlbums) {
      const match = split.title.match(/\s*(?:[([{-]|\b)(?:cd|disc|disk)\s*(\d+)(?:[)\]}]|\b|$)/i);
      const splitDisc = match ? parseInt(match[1], 10) : 1;
      const cleanTitle = split.title.replace(match[0], '').replace(/\s{2,}/g, ' ').replace(/\s*[-–—]\s*$/, '').trim();
      const cleanNorm = cleanTitle.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

      // Find the canonical/target album for the same artist
      const artistAlbums = database.prepare(`
        SELECT id, title, cover_path, folder_path, status
        FROM music_albums
        WHERE artist_id = ? AND id != ?
      `).all(split.artist_id, split.id);

      const target = artistAlbums.find(a => {
        const aNorm = a.title.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        return aNorm === cleanNorm || a.title.toLowerCase() === cleanTitle.toLowerCase();
      });

      if (!target) {
        // No pre-existing canonical album found — turn this split album into the canonical album
        database.prepare(`
          UPDATE music_albums SET
            title = ?
          WHERE id = ?
        `).run(cleanTitle, split.id);

        database.prepare(`
          UPDATE music_tracks SET disc_number = ? WHERE album_id = ? AND (disc_number IS NULL OR disc_number = 1)
        `).run(splitDisc, split.id);
        continue;
      }

      console.log(`[MusicScanner] Consolidating split album "${split.title}" (id: ${split.id}, disc: ${splitDisc}) into "${target.title}" (id: ${target.id})`);

      // Fetch tracks from split album
      const splitTracks = database.prepare('SELECT * FROM music_tracks WHERE album_id = ?').all(split.id);
      for (const trk of splitTracks) {
        const targetDisc = (trk.disc_number && trk.disc_number > 1) ? trk.disc_number : splitDisc;

        // Check if placeholder track exists in target album
        const existing = database.prepare(`
          SELECT id, file_path FROM music_tracks
          WHERE album_id = ? AND disc_number = ? AND track_number = ?
        `).get(target.id, targetDisc, trk.track_number);

        if (existing) {
          if (!existing.file_path && trk.file_path) {
            database.prepare(`
              UPDATE music_tracks SET
                title = ?,
                file_path = ?,
                file_size = ?,
                format = ?,
                bitrate = ?,
                bitdepth = ?,
                samplerate = ?,
                duration = COALESCE(?, duration),
                status = 'downloaded'
              WHERE id = ?
            `).run(trk.title, trk.file_path, trk.file_size, trk.format, trk.bitrate, trk.bitdepth, trk.samplerate, trk.duration, existing.id);
          }
        } else {
          database.prepare(`
            INSERT INTO music_tracks (
              mbid, album_id, artist_id, title, track_number, disc_number,
              duration, file_path, file_size, format, bitrate, bitdepth, samplerate, status, monitored
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(album_id, disc_number, track_number) DO UPDATE SET
              file_path = excluded.file_path,
              file_size = excluded.file_size,
              status = excluded.status
          `).run(
            trk.mbid,
            target.id,
            target.artist_id || split.artist_id,
            trk.title,
            trk.track_number,
            targetDisc,
            trk.duration,
            trk.file_path,
            trk.file_size,
            trk.format,
            trk.bitrate,
            trk.bitdepth,
            trk.samplerate,
            trk.status || 'downloaded',
            1
          );
        }
      }

      // Copy cover if target doesn't have one
      if (!target.cover_path && split.cover_path) {
        database.prepare('UPDATE music_albums SET cover_path = ? WHERE id = ?').run(split.cover_path, target.id);
      }

      // Clean folder_path on target if needed
      let targetFolder = target.folder_path;
      if ((!targetFolder || targetFolder.includes('#recycle')) && split.folder_path && !split.folder_path.includes('#recycle')) {
        targetFolder = split.folder_path;
        if (/^(?:cd|disc|disk)\s*\d+$/i.test(path.basename(targetFolder))) {
          targetFolder = path.dirname(targetFolder);
        }
        database.prepare('UPDATE music_albums SET folder_path = ? WHERE id = ?').run(targetFolder, target.id);
      }

      // Delete the split album and its original track rows
      database.prepare('DELETE FROM music_tracks WHERE album_id = ?').run(split.id);
      database.prepare('DELETE FROM music_albums WHERE id = ?').run(split.id);

      // Update target album counts and status
      database.prepare(`
        UPDATE music_albums SET
          status = CASE
            WHEN expected_track_count > 0 AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) >= expected_track_count THEN 'downloaded'
            WHEN expected_track_count > 0 AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) > 0 THEN 'partial'
            WHEN (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) > 0 THEN 'downloaded'
            ELSE 'monitored'
          END,
          file_format = COALESCE(file_format, ?),
          file_bitdepth = COALESCE(file_bitdepth, ?),
          file_samplerate = COALESCE(file_samplerate, ?),
          track_count = (SELECT COUNT(*) FROM music_tracks WHERE album_id = ?),
          file_size = (SELECT COALESCE(SUM(file_size), 0) FROM music_tracks WHERE album_id = ?)
        WHERE id = ?
      `).run(target.id, target.id, target.id, split.file_format || 'flac', split.file_bitdepth, split.file_samplerate, target.id, target.id, target.id);
    }
  } catch (err) {
    console.error('[MusicScanner] consolidateMultiDiscAlbums error:', err.message);
  }
};

const consolidateDuplicateArtists = (database) => {
  try {
    const mergeDuplicateArtist = (primary, dup) => {
      console.log(`[MusicScanner] Consolidating duplicate artist "${dup.name}" (id: ${dup.id}) into "${primary.name}" (id: ${primary.id})`);
      const dupAlbums = database.prepare('SELECT * FROM music_albums WHERE artist_id = ?').all(dup.id);
      for (const da of dupAlbums) {
        let targetAlbum = null;
        if (da.folder_path) {
          targetAlbum = database.prepare('SELECT id, title, expected_track_count FROM music_albums WHERE artist_id = ? AND folder_path = ? LIMIT 1').get(primary.id, da.folder_path);
        }
        if (!targetAlbum) {
          targetAlbum = database.prepare('SELECT id, title, expected_track_count FROM music_albums WHERE artist_id = ? AND title LIKE ? COLLATE NOCASE LIMIT 1').get(primary.id, da.title);
        }
        if (!targetAlbum) {
          const cleanNorm = da.title.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
          const pAlbums = database.prepare('SELECT id, title, expected_track_count FROM music_albums WHERE artist_id = ?').all(primary.id);
          targetAlbum = pAlbums.find(pa => pa.title.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() === cleanNorm) || null;
        }

        if (targetAlbum) {
          const tracks = database.prepare('SELECT * FROM music_tracks WHERE album_id = ?').all(da.id);
          for (const trk of tracks) {
            const existing = database.prepare('SELECT id, file_path FROM music_tracks WHERE album_id = ? AND disc_number = ? AND track_number = ?').get(targetAlbum.id, trk.disc_number, trk.track_number);
            if (existing) {
              if (existing.file_path && existing.file_path !== trk.file_path) {
                const maxTrk = database.prepare('SELECT COALESCE(MAX(track_number), 0) as m FROM music_tracks WHERE album_id = ? AND disc_number = ?').get(targetAlbum.id, trk.disc_number)?.m || 0;
                database.prepare('UPDATE music_tracks SET artist_id = ?, album_id = ?, track_number = ? WHERE id = ?').run(primary.id, targetAlbum.id, maxTrk + 1, trk.id);
              } else {
                database.prepare(`UPDATE music_tracks SET file_path = ?, file_size = ?, format = ?, bitrate = ?, bitdepth = ?, samplerate = ?, duration = ?, status = 'downloaded' WHERE id = ?`)
                  .run(trk.file_path, trk.file_size, trk.format, trk.bitrate, trk.bitdepth, trk.samplerate, trk.duration, existing.id);
                database.prepare('DELETE FROM music_tracks WHERE id = ?').run(trk.id);
              }
            } else {
              database.prepare('UPDATE music_tracks SET artist_id = ?, album_id = ? WHERE id = ?').run(primary.id, targetAlbum.id, trk.id);
            }
          }
          database.prepare('DELETE FROM music_albums WHERE id = ?').run(da.id);
          database.prepare(`
            UPDATE music_albums SET
              status = CASE
                WHEN expected_track_count > 0 AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) >= expected_track_count THEN 'downloaded'
                WHEN expected_track_count > 0 AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) > 0 THEN 'partial'
                WHEN (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) > 0 THEN 'downloaded'
                ELSE 'monitored'
              END,
              track_count = (SELECT COUNT(*) FROM music_tracks WHERE album_id = ?),
              file_size = (SELECT COALESCE(SUM(file_size), 0) FROM music_tracks WHERE album_id = ?)
            WHERE id = ?
          `).run(targetAlbum.id, targetAlbum.id, targetAlbum.id, targetAlbum.id, targetAlbum.id, targetAlbum.id);
        } else {
          database.prepare('UPDATE music_albums SET artist_id = ? WHERE id = ?').run(primary.id, da.id);
          database.prepare('UPDATE music_tracks SET artist_id = ? WHERE album_id = ?').run(primary.id, da.id);
        }
      }
      database.prepare('DELETE FROM music_artists WHERE id = ?').run(dup.id);
    };

    // 1. Merge duplicate artists sharing folder_path
    const allArtists = database.prepare('SELECT id, name, folder_path FROM music_artists WHERE folder_path IS NOT NULL').all();
    const byFolder = new Map();
    for (const a of allArtists) {
      const norm = path.resolve(a.folder_path);
      if (!byFolder.has(norm)) byFolder.set(norm, []);
      byFolder.get(norm).push(a);
    }

    for (const [folder, artists] of byFolder.entries()) {
      if (artists.length <= 1) continue;
      const folderBase = path.basename(folder).toLowerCase();
      let primary = artists.find(a => a.name.toLowerCase() === folderBase);
      if (!primary) {
        primary = artists.find(a => !a.name.includes(',') && !a.name.toLowerCase().includes('feat') && !a.name.toLowerCase().includes('ft.'));
      }
      if (!primary) {
        primary = [...artists].sort((a, b) => a.name.length - b.name.length || a.id - b.id)[0];
      }
      const duplicates = artists.filter(a => a.id !== primary.id);
      for (const dup of duplicates) {
        mergeDuplicateArtist(primary, dup);
      }
    }

    // 2. Merge foreign artists whose tracks are inside another primary artist folder
    const primaryArtists = database.prepare('SELECT id, name, folder_path FROM music_artists WHERE folder_path IS NOT NULL').all();
    for (const pa of primaryArtists) {
      const foreignArtistRows = database.prepare(`
        SELECT DISTINCT a.id, a.name, a.folder_path 
        FROM music_tracks t
        JOIN music_artists a ON t.artist_id = a.id
        WHERE t.file_path LIKE ? AND t.artist_id != ?
      `).all(pa.folder_path + '/%', pa.id);

      for (const dup of foreignArtistRows) {
        mergeDuplicateArtist(pa, dup);
      }
    }
  } catch (err) {
    console.error('[MusicScanner] consolidateDuplicateArtists error:', err.message);
  }
};

/**
 * Deduplicate tracks within the same album/disc that share the same normalized title
 * (e.g. FLAC + MP3 copies in the same folder), keeping the highest-quality version.
 */
const deduplicateAlbumTracks = (database) => {
  try {
    const run = () => {
      const albumRows = database.prepare('SELECT DISTINCT album_id FROM music_tracks WHERE file_path IS NOT NULL').all();
      const deleteTrack = database.prepare('DELETE FROM music_tracks WHERE id = ?');
      const updateAlbumStats = database.prepare(`
        UPDATE music_albums SET
          track_count = (SELECT COUNT(*) FROM music_tracks WHERE album_id = ?),
          file_size = (SELECT COALESCE(SUM(file_size), 0) FROM music_tracks WHERE album_id = ?)
        WHERE id = ?
      `);

      for (const { album_id } of albumRows) {
        const tracks = database.prepare(`
          SELECT id, disc_number, track_number, title, file_path, format, bitdepth, samplerate, bitrate, file_size
          FROM music_tracks
          WHERE album_id = ? AND file_path IS NOT NULL
        `).all(album_id);

        const groups = new Map();
        for (const t of tracks) {
          const norm = cleanTrackNorm(t.title);
          if (!norm) continue;
          const key = `${t.disc_number || 1}:${norm}`;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(t);
        }

        let removed = 0;
        for (const group of groups.values()) {
          if (group.length <= 1) continue;
          group.sort((a, b) => audioQualityScore(b) - audioQualityScore(a));
          for (let i = 1; i < group.length; i++) {
            deleteTrack.run(group[i].id);
            removed++;
          }
        }

        if (removed > 0) {
          updateAlbumStats.run(album_id, album_id, album_id);
        }
      }
    };
    if (typeof database.transaction === 'function') database.transaction(run)();
    else run();
  } catch (err) {
    console.error('[MusicScanner] deduplicateAlbumTracks error:', err.message);
  }
};

module.exports = {
  scanMusicLibrary,
  consolidateMultiDiscAlbums,
  consolidateDuplicateArtists,
  deduplicateAlbumTracks,
};
