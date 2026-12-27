const path = require('path');
const fsp = require('fs/promises');

/**
 * Unified set of recognised video file extensions.
 * Covers common containers including broadcast/transport formats.
 */
const VIDEO_EXTENSIONS = new Set([
  '.mkv', '.mp4', '.avi', '.mov', '.wmv', '.webm', '.ts', '.m2ts', '.mpg', '.mpeg',
]);

/**
 * Unified set of recognised audio file extensions.
 */
const AUDIO_EXTENSIONS = new Set([
  '.flac', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.ape', '.wv', '.alac',
]);


/**
 * Unified set of recognised subtitle file extensions.
 */
const SUBTITLE_EXTENSIONS = new Set([
  '.srt', '.sub', '.vtt', '.ass', '.ssa', '.smi', '.idx', '.sup', '.ttml', '.dfxp', '.xml',
]);

const BITMAP_SUBTITLE_EXTENSIONS = new Set(['.sup', '.idx']);

const isBitmapSubtitleExt = (filename) =>
  BITMAP_SUBTITLE_EXTENSIONS.has(path.extname(filename || '').toLowerCase());

/**
 * Dangerous executable file extensions (.exe, .bat, scripts, binaries) that must never be treated as media.
 */
const DANGEROUS_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.scr', '.pif',
  '.vbs', '.vbe', '.ps1', '.ps1xml', '.ps2', '.ps2xml', '.psc1', '.psc2',
  '.jar', '.jse', '.wsf', '.wsh', '.msc', '.cpl', '.apk', '.reg', '.hta'
]);

/**
 * Returns true when `filename` has a recognised video extension.
 * @param {string} filename  Basename or full path.
 */
const isVideoFile = (filename) =>
  VIDEO_EXTENSIONS.has(path.extname(filename).toLowerCase());

/**
 * Returns true when `filename` has a recognised audio extension.
 * @param {string} filename  Basename or full path.
 */
const isAudioFile = (filename) =>
  AUDIO_EXTENSIONS.has(path.extname(filename).toLowerCase());

/**
 * Returns true when `filename` has a recognised subtitle extension.
 * @param {string} filename  Basename or full path.
 */
const isSubtitleFile = (filename) =>
  SUBTITLE_EXTENSIONS.has(path.extname(filename).toLowerCase());

/**
 * Returns true when `filename` is a dangerous executable or script.
 * @param {string} filename Basename or full path.
 */
const isDangerousFile = (filename) => {
  if (!filename) return false;
  return DANGEROUS_EXTENSIONS.has(path.extname(filename).toLowerCase());
};

/**
 * Recursively scans a file or directory for any dangerous executable files.
 * @param {string} dirOrPath
 * @returns {Promise<string[]>}
 */
const findDangerousFiles = async (dirOrPath) => {
  if (!dirOrPath) return [];
  let stat;
  try {
    stat = await fsp.stat(dirOrPath);
  } catch {
    return [];
  }

  if (stat.isFile()) {
    return isDangerousFile(dirOrPath) ? [dirOrPath] : [];
  }

  const results = [];
  try {
    const items = await fsp.readdir(dirOrPath);
    for (const item of items) {
      const fullPath = path.join(dirOrPath, item);
      try {
        const s = await fsp.stat(fullPath);
        if (s.isDirectory()) {
          const sub = await findDangerousFiles(fullPath);
          results.push(...sub);
        } else if (isDangerousFile(item)) {
          results.push(fullPath);
        }
      } catch { /* ignore unstatable */ }
    }
  } catch { /* ignore */ }
  return results;
};

/**
 * Checks if a target path is strictly contained within any configured library root path.
 */
const isPathContainedInLibrary = (targetPath) => {
  try {
    const fs = require('fs');
    const db = require('../config/database');
    const paths = db.prepare('SELECT path FROM library_paths').all();
    let resolvedTarget = path.resolve(targetPath);
    try {
      resolvedTarget = fs.realpathSync(resolvedTarget);
    } catch { /* target may not exist yet */ }

    return paths.some(p => {
      let resolvedRoot = path.resolve(p.path);
      try {
        resolvedRoot = fs.realpathSync(resolvedRoot);
      } catch { /* root may not exist */ }
      const rel = path.relative(resolvedRoot, resolvedTarget);
      // Contained if relative path exists, does not start with '..' and is not absolute
      return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
    });
  } catch {
    return false;
  }
};

/**
 * Recursively deletes a folder and all its contents.
 * Used by movie/show delete and bulk delete endpoints.
 * Includes strict path containment validation against library paths.
 * @param {string} folderPath — absolute path to delete
 */
const deleteFolderRecursive = async (folderPath) => {
  if (!folderPath) return;
  if (isRootLibraryPath(folderPath)) {
    throw new Error(`Cannot delete root library path: ${folderPath}`);
  }
  if (!isPathContainedInLibrary(folderPath)) {
    throw new Error(`Deletion target is outside configured media library paths: ${folderPath}`);
  }

  await fsp.rm(folderPath, { recursive: true, force: true }).catch(() => {});
};

/**
 * Checks if a given path is an exact match to a configured library root path.
 */
const isRootLibraryPath = (folderPath) => {
  try {
    const db = require('../config/database');
    const paths = db.prepare('SELECT path FROM library_paths').all();
    return paths.some(p => path.resolve(p.path) === path.resolve(folderPath));
  } catch {
    return false;
  }
};

/**
 * Finds existing movie folders under the given library roots whose name matches
 * the movie title and (when known) year, ignoring punctuation and formatting
 * differences (e.g. "Title - Subtitle (Year)" vs "Title Subtitle (Year)").
 * Scans each root and one level below (e.g. /library/Movies/<folder>).
 * @param {string[]} roots — library root paths to search
 * @param {string} title — movie title
 * @param {number|string|null} year — release year
 * @returns {Promise<string[]>} matching directory paths
 */
const findMatchingMovieFolders = async (roots, title, year = null) => {
  const normalize = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const titleNorm = normalize(title);
  if (!titleNorm) return [];
  const yearStr = year ? String(year) : '';
  const matches = new Set();

  const db = require('../config/database');
  const configuredRoots = db.prepare('SELECT path FROM library_paths').all()
    .map((p) => path.resolve(p.path));
  const isAllowedPath = (candidate) => {
    const resolved = path.resolve(candidate);
    return configuredRoots.some((lp) => resolved === lp || resolved.startsWith(lp + path.sep));
  };

  const scanLevel = async (basePath) => {
    const resolvedBase = path.resolve(basePath);
    if (!isAllowedPath(resolvedBase)) return;
    let entries;
    try { entries = await fsp.readdir(resolvedBase, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const nameNorm = normalize(entry.name);
      if (!nameNorm.includes(titleNorm) || (yearStr && !entry.name.includes(yearStr))) continue;
      const child = path.resolve(resolvedBase, path.basename(entry.name));
      if (child.startsWith(resolvedBase + path.sep) && isAllowedPath(child)) {
        matches.add(child);
      }
    }
  };

  for (const root of roots || []) {
    if (!root) continue;
    const resolvedRoot = path.resolve(root);
    if (!isAllowedPath(resolvedRoot)) continue;
    await scanLevel(resolvedRoot);
    let topLevel = [];
    try { topLevel = await fsp.readdir(resolvedRoot, { withFileTypes: true }); } catch { /* ignore */ }
    for (const sub of topLevel) {
      if (!sub.isDirectory()) continue;
      const child = path.resolve(resolvedRoot, path.basename(sub.name));
      if (child.startsWith(resolvedRoot + path.sep) && isAllowedPath(child)) {
        await scanLevel(child);
      }
    }
  }
  return [...matches];
};

/**
 * Recursively finds the largest video file inside `dirPath`.
 * If `dirPath` is itself a video file, it is returned directly.
 * @param {string} dirPath — absolute path to a file or directory
 * @returns {Promise<{path: string, name: string, size: number, dir: string}|null>}
 */
const findLargestVideoFile = async (dirPath) => {
  let stat;
  try {
    stat = await fsp.stat(dirPath);
  } catch {
    return null;
  }

  // If given a file directly, return it if it's a recognised video
  if (stat.isFile()) {
    if (isVideoFile(dirPath)) {
      return { path: dirPath, name: path.basename(dirPath), size: stat.size, dir: path.dirname(dirPath) };
    }
    return null;
  }

  let best = null;
  let maxSize = -1;
  let items;
  try {
    items = await fsp.readdir(dirPath);
  } catch {
    return null;
  }
  for (const item of items) {
    const fullPath = path.join(dirPath, item);
    try {
      const s = await fsp.stat(fullPath);
      if (s.isDirectory()) {
        const sub = await findLargestVideoFile(fullPath);
        if (sub && sub.size > maxSize) {
          maxSize = sub.size;
          best = sub;
        }
      } else if (isVideoFile(item) && s.size > maxSize) {
        maxSize = s.size;
        best = { path: fullPath, name: item, size: s.size, dir: dirPath };
      }
    } catch { /* ignore unstatable entries */ }
  }
  return best;
};

/**
 * Safely deletes a movie's files from disk without destroying parent/shared directories.
 * - Deletes the movie file itself.
 * - Deletes directly matching sidecars (subtitles, .nfo).
 * - Only removes the directory if it's NOT a root library path, contains NO other video files,
 *   and is not referenced by any other movie in the database.
 */
const safelyDeleteMovieFiles = async (movie) => {
  if (!movie) return;
  const db = require('../config/database');
  const filePath = movie.file_path;
  const folderPath = movie.folder_path;
  const dir = filePath ? path.dirname(filePath) : folderPath;

  // 1. Delete the video file if present
  if (filePath) {
    try {
      await fsp.unlink(filePath);
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn(`[fileUtils] Failed to unlink movie file: ${filePath}`, e.message);
    }

    // 2. Delete sidecar files that share the exact basename (e.g. Movie.en.srt, Movie.nfo)
    if (dir) {
      try {
        const parsed = path.parse(filePath);
        const entries = await fsp.readdir(dir);
        for (const entry of entries) {
          if (entry.startsWith(parsed.name)) {
            const entryPath = path.join(dir, entry);
            const ext = path.extname(entry).toLowerCase();
            if (SUBTITLE_EXTENSIONS.has(ext) || ext === '.nfo') {
              await fsp.unlink(entryPath).catch(() => {});
            }
          }
        }
      } catch { /* ignore */ }
    }
  }

  // 3. Inspect the directory before any directory removal
  if (!dir || isRootLibraryPath(dir) || !isPathContainedInLibrary(dir)) {
    return;
  }

  try {
    // Check if any other movie in the DB references this directory or files in it
    const otherMovie = db.prepare(
      'SELECT id FROM movies WHERE (file_path LIKE ? OR folder_path = ?) AND id != ? LIMIT 1'
    ).get(`${dir}%`, dir, movie.id);

    if (otherMovie) {
      // Another movie shares this directory or is inside it — never delete dir!
      return;
    }

    // Check if any other video files remain in the directory
    const remainingEntries = await fsp.readdir(dir);
    const hasRemainingVideos = remainingEntries.some(e => isVideoFile(e));
    if (hasRemainingVideos) {
      // Other video files exist (e.g., another movie or unmonitored media) — preserve folder!
      return;
    }

    // If only non-video files or empty, safe to remove directory
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  } catch (err) {
    console.warn(`[fileUtils] Could not safely clean movie directory ${dir}:`, err.message);
  }
};

/**
 * Checks whether path `p` is contained within `root` using path.relative()
 * (unlike startsWith(), it won't match sibling directories like /data/movies-backup).
 */
const isInsideRoot = (root, p) => {
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return !rel.startsWith('..') && !path.isAbsolute(rel);
};

module.exports = {
  VIDEO_EXTENSIONS,
  AUDIO_EXTENSIONS,
  SUBTITLE_EXTENSIONS,
  BITMAP_SUBTITLE_EXTENSIONS,
  DANGEROUS_EXTENSIONS,
  isVideoFile,
  isAudioFile,
  isSubtitleFile,
  isBitmapSubtitleExt,
  isDangerousFile,
  findDangerousFiles,
  deleteFolderRecursive,
  isRootLibraryPath,
  isInsideRoot,
  isPathContainedInLibrary,
  findMatchingMovieFolders,
  findLargestVideoFile,
  safelyDeleteMovieFiles
};
