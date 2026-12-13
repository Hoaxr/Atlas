const path = require('path');
const db = require('../config/database');
const { getSetting, setSetting } = require('../utils/settings');

const pickTop = (counts) => {
  let best = null;
  let bestCount = 0;
  for (const [key, count] of Object.entries(counts)) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
};

const inferMovieFormat = (rows) => {
  if (!rows.length) return null;
  const counts = {};
  for (const row of rows) {
    const base = path.basename(row.file_path, path.extname(row.file_path));
    const yearStr = row.year ? String(row.year) : null;
    let fmt = '{Movie Title}';

    if (yearStr && base.includes(yearStr)) {
      if (new RegExp(`\\(${yearStr}\\)`).test(base)) {
        fmt = '{Movie Title} ({Release Year})';
      } else if (new RegExp(`\\s-\\s${yearStr}\\b`).test(base)) {
        fmt = '{Movie Title} - {Release Year}';
      } else if (new RegExp(`\\.${yearStr}(?:\\.|$)`).test(base)) {
        fmt = '{Movie Title}.{Release Year}';
      } else {
        fmt = '{Movie Title} {Release Year}';
      }

      if (/\[(?:2160p|1080p|720p|480p|4K|UHD)[^\]]*\]/i.test(base)) {
        fmt += ' [{Quality Title}]';
      } else if (/\((?:2160p|1080p|720p|480p|4K|UHD)[^)]*\)/i.test(base)) {
        fmt += ' ({Quality Title})';
      }
    }
    counts[fmt] = (counts[fmt] || 0) + 1;
  }
  return pickTop(counts);
};

const inferTvFormats = (rows) => {
  if (!rows.length) return { seriesFolderFormat: null, standardEpisodeFormat: null };

  const folderCounts = {};
  const epCounts = {};
  const seenShows = new Set();

  for (const row of rows) {
    const showKey = row.show_id || row.folder_path || row.show_title;
    if (!seenShows.has(showKey)) {
      seenShows.add(showKey);
      const folderName = row.folder_path
        ? path.basename(row.folder_path)
        : path.basename(path.dirname(path.dirname(row.file_path)));
      if (folderName) {
        const yearStr = row.show_year ? String(row.show_year) : null;
        const folderFmt = yearStr && new RegExp(`\\(${yearStr}\\)`).test(folderName)
          ? '{Show Title} ({Release Year})'
          : '{Show Title}';
        folderCounts[folderFmt] = (folderCounts[folderFmt] || 0) + 1;
      }
    }

    const base = path.basename(row.file_path, path.extname(row.file_path));
    const seMatch = base.match(/(?:^|[\s._-])(S\d{1,2}\.?E\d{1,3}|\d{1,2}x\d{1,3})(?:$|[\s._-])/i);
    if (!seMatch) continue;

    const tokenRaw = seMatch[1];
    let tokenFmt = 'S{Season}E{Episode}';
    if (/^\d+x\d+$/i.test(tokenRaw)) tokenFmt = '{Season}x{Episode}';
    else if (/^S\d+\.E\d+$/i.test(tokenRaw)) tokenFmt = 'S{Season}.E{Episode}';

    const idx = base.indexOf(tokenRaw);
    const before = base.slice(0, idx);
    const after = base.slice(idx + tokenRaw.length);

    const hasShow = before.replace(/[\s._-]+$/g, '').length > 0;
    const hasTitle = after.replace(/^[\s._-]+/g, '').length > 0;
    const usesDots = /\./.test(before) || (after.startsWith('.') && !/\s-\s/.test(base));
    const sep = usesDots ? '.' : (/\s-\s/.test(base) ? ' - ' : ' ');

    const parts = [];
    if (hasShow) parts.push('{Show Title}');
    parts.push(tokenFmt);
    if (hasTitle) parts.push('{Episode Title}');
    const epFmt = parts.join(sep);

    epCounts[epFmt] = (epCounts[epFmt] || 0) + 1;
  }

  return {
    seriesFolderFormat: pickTop(folderCounts),
    standardEpisodeFormat: pickTop(epCounts),
  };
};

const inferMusicFormats = (rows) => {
  if (!rows.length) {
    return { musicArtistFolderFormat: null, musicAlbumFolderFormat: null, musicTrackFileFormat: null };
  }

  const albumCounts = {};
  const trackCounts = {};
  const seenAlbums = new Set();

  for (const row of rows) {
    const albumKey = row.album_id || path.dirname(row.file_path);
    if (!seenAlbums.has(albumKey)) {
      seenAlbums.add(albumKey);
      const albumDir = path.basename(path.dirname(row.file_path));
      const yearStr = row.release_year ? String(row.release_year) : null;
      if (albumDir) {
        let albumFmt = '{Album Title}';
        if (yearStr && new RegExp(`\\(${yearStr}\\)`).test(albumDir)) {
          albumFmt = '{Album Title} ({Year})';
        } else if (yearStr && new RegExp(`^${yearStr}\\s*-\\s*`).test(albumDir)) {
          albumFmt = '{Year} - {Album Title}';
        }
        albumCounts[albumFmt] = (albumCounts[albumFmt] || 0) + 1;
      }
    }

    const base = path.basename(row.file_path, path.extname(row.file_path));
    let trackFmt;
    if (/^.+?\s+-\s+\d{1,3}\s+-\s+.+$/.test(base)) {
      trackFmt = '{Artist Name} - {TrackNumber:00} - {Track Title}';
    } else if (/^\d{1,3}\.\s+.+$/.test(base)) {
      trackFmt = '{TrackNumber:00}. {Track Title}';
    } else if (/^\d{1,3}\s+-\s+.+$/.test(base)) {
      trackFmt = '{TrackNumber:00} - {Track Title}';
    } else if (/^\d{1,3}\s+.+$/.test(base)) {
      trackFmt = '{TrackNumber:00} {Track Title}';
    } else {
      trackFmt = '{Track Title}';
    }
    trackCounts[trackFmt] = (trackCounts[trackFmt] || 0) + 1;
  }

  return {
    musicArtistFolderFormat: '{Artist Name}',
    musicAlbumFolderFormat: pickTop(albumCounts),
    musicTrackFileFormat: pickTop(trackCounts),
  };
};

const inferBookFormats = (rows) => {
  if (!rows.length) {
    return { bookAuthorFolderFormat: null, bookFolderFormat: null, bookFileFormat: null };
  }

  const folderCounts = {};
  const fileCounts = {};

  for (const row of rows) {
    const bookDir = path.basename(path.dirname(row.file_path));
    const yearStr = row.release_year ? String(row.release_year) : null;
    if (bookDir) {
      const folderFmt = yearStr && new RegExp(`\\(${yearStr}\\)`).test(bookDir)
        ? '{Book Title} ({Year})'
        : '{Book Title}';
      folderCounts[folderFmt] = (folderCounts[folderFmt] || 0) + 1;
    }

    const base = path.basename(row.file_path, path.extname(row.file_path));
    const authorName = (row.author_name || '').trim().toLowerCase();
    const hasAuthorPrefix = authorName && base.toLowerCase().startsWith(`${authorName} - `);
    const fileFmt = hasAuthorPrefix ? '{Author Name} - {Book Title}' : '{Book Title}';
    fileCounts[fileFmt] = (fileCounts[fileFmt] || 0) + 1;
  }

  return {
    bookAuthorFolderFormat: '{Author Name}',
    bookFolderFormat: pickTop(folderCounts),
    bookFileFormat: pickTop(fileCounts),
  };
};

const detectNamingFromLibrary = () => {
  const movieRows = db
    .prepare(
      "SELECT title, year, file_path FROM movies WHERE file_path IS NOT NULL AND file_path != '' ORDER BY RANDOM() LIMIT 200"
    )
    .all();
  const tvRows = db
    .prepare(`
      SELECT show_id, show_title, show_year, folder_path, season_number, episode_number, episode_title, file_path
      FROM (
        SELECT s.id AS show_id, s.title AS show_title, s.year AS show_year, s.folder_path,
               e.season_number, e.episode_number, e.title AS episode_title, e.file_path,
               ROW_NUMBER() OVER (PARTITION BY e.show_id ORDER BY RANDOM()) AS rn
        FROM episodes e
        JOIN shows s ON e.show_id = s.id
        WHERE e.file_path IS NOT NULL AND e.file_path != ''
      )
      WHERE rn <= 2
      ORDER BY RANDOM()
      LIMIT 200
    `)
    .all();
  const musicRows = db
    .prepare(`
      SELECT album_id, artist_name, album_title, release_year, track_number, track_title, file_path
      FROM (
        SELECT al.id AS album_id, a.name AS artist_name, al.title AS album_title, al.year AS release_year,
               t.track_number, t.title AS track_title, t.file_path,
               ROW_NUMBER() OVER (PARTITION BY al.id ORDER BY RANDOM()) AS rn
        FROM music_tracks t
        JOIN music_albums al ON t.album_id = al.id
        JOIN music_artists a ON al.artist_id = a.id
        WHERE t.file_path IS NOT NULL AND t.file_path != ''
      )
      WHERE rn <= 2
      ORDER BY RANDOM()
      LIMIT 200
    `)
    .all();
  const bookRows = db
    .prepare(`
      SELECT author_name, book_title, release_year, file_path
      FROM (
        SELECT au.name AS author_name, b.title AS book_title, b.release_year, bf.file_path,
               ROW_NUMBER() OVER (PARTITION BY b.id ORDER BY RANDOM()) AS rn
        FROM book_files bf
        JOIN books b ON bf.book_id = b.id
        JOIN book_authors au ON b.author_id = au.id
        WHERE bf.file_path IS NOT NULL AND bf.file_path != ''
      )
      WHERE rn <= 1
      ORDER BY RANDOM()
      LIMIT 200
    `)
    .all();

  const standardMovieFormat = inferMovieFormat(movieRows);
  const { seriesFolderFormat, standardEpisodeFormat } = inferTvFormats(tvRows);
  const { musicArtistFolderFormat, musicAlbumFolderFormat, musicTrackFileFormat } = inferMusicFormats(musicRows);
  const { bookAuthorFolderFormat, bookFolderFormat, bookFileFormat } = inferBookFormats(bookRows);

  const detected = {};
  if (standardMovieFormat) detected.standardMovieFormat = standardMovieFormat;
  if (seriesFolderFormat) detected.seriesFolderFormat = seriesFolderFormat;
  if (standardEpisodeFormat) detected.standardEpisodeFormat = standardEpisodeFormat;
  if (musicArtistFolderFormat) detected.musicArtistFolderFormat = musicArtistFolderFormat;
  if (musicAlbumFolderFormat) detected.musicAlbumFolderFormat = musicAlbumFolderFormat;
  if (musicTrackFileFormat) detected.musicTrackFileFormat = musicTrackFileFormat;
  if (bookAuthorFolderFormat) detected.bookAuthorFolderFormat = bookAuthorFolderFormat;
  if (bookFolderFormat) detected.bookFolderFormat = bookFolderFormat;
  if (bookFileFormat) detected.bookFileFormat = bookFileFormat;

  return {
    detected,
    sampleCounts: {
      movies: movieRows.length,
      episodes: tvRows.length,
      music: musicRows.length,
      books: bookRows.length,
    },
  };
};

/**
 * Populates unconfigured naming format settings from existing scanned files
 * without altering any files on disk or overwriting user-saved values.
 */
const applyDetectedNamingDefaults = () => {
  const { detected } = detectNamingFromLibrary();
  const applied = [];
  for (const [key, value] of Object.entries(detected)) {
    if (!value) continue;
    const existing = getSetting(key);
    if (!existing) {
      setSetting(key, value);
      applied.push(key);
    }
  }
  return applied;
};

module.exports = {
  inferMovieFormat,
  inferTvFormats,
  inferMusicFormats,
  inferBookFormats,
  detectNamingFromLibrary,
  applyDetectedNamingDefaults,
};
