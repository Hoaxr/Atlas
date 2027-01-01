/**
 * bookImportService.js
 * Handles scanning and importing downloaded eBooks and Audiobooks into the library.
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const db = require('../config/database');
const bookLibraryService = require('./bookLibraryService');
const eventBus = require('./eventBus');

const EBOOK_EXTS = new Set(['.epub', '.pdf', '.mobi', '.azw3', '.cbz', '.cbr']);
const AUDIOBOOK_EXTS = new Set(['.m4b', '.mp3', '.flac', '.m4a', '.ogg', '.opus', '.aac', '.wav']);
const MAX_BOOK_IMPORT_FILES = 1000;

const classifyBookFile = (filePath) => {
  const ext = path.extname(filePath || '').toLowerCase();
  if (EBOOK_EXTS.has(ext)) return 'ebook';
  if (AUDIOBOOK_EXTS.has(ext)) return 'audiobook';
  return null;
};

const isBookFile = (filePath) => classifyBookFile(filePath) !== null;

const probeAudioFile = (filePath) => new Promise((resolve) => {
  execFile(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '--', filePath],
    { timeout: 10000 },
    (err, stdout) => {
      if (err || !stdout) return resolve({ duration: null, bitrate: null });
      try {
        const parsed = JSON.parse(stdout);
        const fmt = parsed.format || {};
        resolve({
          duration: fmt.duration ? Math.round(parseFloat(fmt.duration)) : null,
          bitrate: fmt.bit_rate ? Math.round(parseInt(fmt.bit_rate, 10) / 1000) : null,
        });
      } catch {
        resolve({ duration: null, bitrate: null });
      }
    }
  );
});

const collectBookFiles = (targetPath, maxFiles = Infinity) => {
  const results = [];
  if (!targetPath || !fs.existsSync(targetPath)) return results;

  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    if (isBookFile(targetPath)) results.push(targetPath);
    return results;
  }

  const addBookFile = (filePath) => {
    results.push(filePath);
    if (results.length > maxFiles) {
      throw new Error(`Book download contains more than ${maxFiles} supported files`);
    }
  };

  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !entry.name.startsWith('#')) walk(full);
      } else if (entry.isFile() && isBookFile(full)) {
        addBookFile(full);
      }
    }
  };

  walk(targetPath);
  results.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return results;
};

const moveOrCopyFile = (src, dest, allowedDestRoot = null) => {
  const safeSrc = path.resolve(src);
  const safeDest = path.resolve(dest);
  if (!isAllowedBookImportSource(safeSrc)) {
    throw new Error('Refusing to move book file from unconfigured source path');
  }
  if (allowedDestRoot) {
    const safeRoot = path.resolve(allowedDestRoot);
    if (!safeDest.startsWith(safeRoot + path.sep)) {
      throw new Error('Refusing to write book file outside target directory');
    }
  } else if (!isAllowedBookImportSource(path.dirname(safeDest))) {
    throw new Error('Refusing to write book file outside configured books library');
  }

  try {
    fs.renameSync(safeSrc, safeDest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      const partial = `${safeDest}.partial.${process.pid}.${Date.now()}`;
      try {
        fs.copyFileSync(safeSrc, partial);
        fs.renameSync(partial, safeDest);
      } catch (copyErr) {
        try { if (fs.existsSync(partial)) fs.unlinkSync(partial); } catch { /* ignore */ }
        throw copyErr;
      }
      try { fs.unlinkSync(safeSrc); } catch { /* ignore */ }
    } else {
      throw err;
    }
  }
};

/**
 * Import downloaded eBook / Audiobook files into a book's library folder.
 */
const normalizeBookMatch = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * When a download pack contains multiple books (e.g. an author collection),
 * keep only the files whose filename or subfolder matches the target book title.
 * If no file explicitly mentions the title (e.g. "01.mp3" inside a titled root folder),
 * keep all files so multi-part audiobooks still import intact.
 */
const filterMatchingBookFiles = (files, bookTitle, sourcePath) => {
  if (!Array.isArray(files) || files.length <= 1 || !bookTitle) return files;
  const normTitle = normalizeBookMatch(bookTitle);
  if (normTitle.length < 3) return files;

  const baseSource = sourcePath ? path.resolve(sourcePath) : '';
  const matching = files.filter((f) => {
    const fileName = normalizeBookMatch(path.basename(f, path.extname(f)));
    if (fileName.includes(normTitle)) return true;

    const relDir = baseSource ? path.relative(baseSource, path.dirname(path.resolve(f))) : '';
    if (relDir && !relDir.startsWith('..')) {
      const normRelDir = normalizeBookMatch(relDir);
      if (normRelDir.includes(normTitle)) return true;
    }
    return false;
  });

  return matching.length > 0 ? matching : files;
};

const { isInsideRoot } = require('../utils/fileUtils');

const isAllowedBookImportSource = (sourcePath) => {
  if (!sourcePath || typeof sourcePath !== 'string') return false;
  let realSource;
  try {
    realSource = fs.realpathSync(sourcePath);
  } catch {
    return false;
  }
  const rows = db.prepare("SELECT path FROM library_paths WHERE type IN ('downloads', 'books')").all();
  const allowedRoots = rows.map(r => r.path).filter(Boolean);
  try {
    const mapRow = db.prepare("SELECT value FROM settings WHERE key = 'downloadPathMapping'").get();
    if (mapRow?.value) {
      const [, mappedTo] = JSON.parse(mapRow.value);
      if (mappedTo) allowedRoots.push(mappedTo);
    }
  } catch { /* ignore invalid mapping */ }

  return allowedRoots.some((root) => {
    try {
      return isInsideRoot(fs.realpathSync(root), realSource);
    } catch {
      return isInsideRoot(root, realSource);
    }
  });
};

const importBookDownload = async (bookId, sourcePath) => {
  if (!isAllowedBookImportSource(sourcePath)) {
    throw new Error('sourcePath must reside inside a configured downloads or books library folder');
  }
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  if (!book) throw new Error(`Book ${bookId} not found`);
  const author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(book.author_id);
  if (!author) throw new Error(`Author ${book.author_id} not found`);

  const allFiles = collectBookFiles(sourcePath, MAX_BOOK_IMPORT_FILES);
  if (allFiles.length === 0) {
    throw new Error(`No supported book/audiobook files found in ${sourcePath}`);
  }
  const files = filterMatchingBookFiles(allFiles, book.title, sourcePath);

  const destDir = bookLibraryService.ensureBookFolder(book, author);
  if (!destDir) {
    throw new Error('No Books library root folder configured in Settings -> Library Management');
  }

  const extTotals = new Map();
  for (const f of files) {
    const e = path.extname(f).toLowerCase();
    extTotals.set(e, (extTotals.get(e) || 0) + 1);
  }
  const extSeen = new Map();

  const imported = [];
  for (let i = 0; i < MAX_BOOK_IMPORT_FILES; i++) {
    if (i >= files.length) break;
    const src = files[i];
    const ext = path.extname(src).toLowerCase();
    const mediaKind = classifyBookFile(src);
    const totalOfExt = extTotals.get(ext) || 1;
    const partOfExt = (extSeen.get(ext) || 0) + 1;
    extSeen.set(ext, partOfExt);

    const destName = bookLibraryService.getBookNamingConfig().renameBooks
      ? bookLibraryService.formatBookFileName(book, author, ext, partOfExt, totalOfExt)
      : path.basename(src);
    const destPath = path.join(destDir, destName);

    if (path.resolve(src) !== path.resolve(destPath)) {
      moveOrCopyFile(src, destPath, destDir);
    }

    const stat = fs.statSync(destPath);
    const audioMeta = mediaKind === 'audiobook' ? await probeAudioFile(destPath) : { duration: null, bitrate: null };

    const existing = db.prepare('SELECT id FROM book_files WHERE book_id = ? AND file_path = ?').get(book.id, destPath);
    if (existing) {
      db.prepare(`
        UPDATE book_files SET file_size = ?, format = ?, media_kind = ?, part_number = ?, duration = ?, bitrate = ?, status = 'downloaded'
        WHERE id = ?
      `).run(stat.size, ext.slice(1).toUpperCase(), mediaKind, i + 1, audioMeta.duration, audioMeta.bitrate, existing.id);
      imported.push(existing.id);
    } else {
      const info = db.prepare(`
        INSERT INTO book_files (book_id, author_id, file_path, file_size, format, media_kind, part_number, duration, bitrate, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'downloaded')
      `).run(book.id, author.id, destPath, stat.size, ext.slice(1).toUpperCase(), mediaKind, i + 1, audioMeta.duration, audioMeta.bitrate);
      imported.push(info.lastInsertRowid);
    }
  }

  bookLibraryService.recomputeBookStatus(book.id);
  bookLibraryService.recomputeAuthorStatus(author.id);
  eventBus.emit('event', { type: 'BOOK_IMPORTED', id: book.id, count: imported.length });
  if (imported.length > 0) {
    eventBus.success('Download complete', {
      title: `${author.name} - ${book.title}`,
      type: book.book_type === 'audiobook' ? 'audiobook' : 'book',
      destinationPath: destDir,
    });
  }
  return { importedCount: imported.length, destDir };
};

const parseTitleAndYear = (rawName) => {
  const cleaned = String(rawName || '').trim();
  const yrMatch = cleaned.match(/^(.*?)\s*\((\d{4})\)\s*$/);
  if (yrMatch && yrMatch[1].trim()) {
    return { title: yrMatch[1].trim(), releaseYear: parseInt(yrMatch[2], 10) };
  }
  return { title: cleaned || 'Untitled Book', releaseYear: null };
};

/**
 * Recursively scan configured Books library roots, importing pre-existing eBooks/audiobooks
 * and pruning database records for files that were deleted from disk.
 */
const scanBookLibrary = async () => {
  const roots = bookLibraryService.getBookRoots().filter((r) => r && fs.existsSync(r));
  if (roots.length === 0) {
    return { scannedFiles: 0, addedBooks: 0, addedFiles: 0, removedFiles: 0, skipped: true, message: 'No accessible book library paths configured' };
  }

  const existingFiles = db.prepare('SELECT id, book_id, author_id, file_path FROM book_files').all();
  const knownPaths = new Set(existingFiles.map((f) => path.resolve(f.file_path)));

  let scannedFiles = 0;
  let addedBooks = 0;
  let addedFiles = 0;
  let removedFiles = 0;
  const affectedBookIds = new Set();
  const affectedAuthorIds = new Set();

  for (const root of roots) {
    const absRoot = path.resolve(root);
    const files = collectBookFiles(absRoot);
    scannedFiles += files.length;

    for (const filePath of files) {
      const resolved = path.resolve(filePath);
      if (knownPaths.has(resolved)) continue;

      const rel = path.relative(absRoot, resolved);
      const parts = rel.split(path.sep).filter(Boolean);
      const ext = path.extname(resolved).toLowerCase();
      const mediaKind = classifyBookFile(resolved);
      if (!mediaKind) continue;

      let authorName = 'Unknown Author';
      let rawBookTitle = path.basename(resolved, ext);
      let bookFolderPath = path.dirname(resolved);
      let authorFolderPath = absRoot;

      if (parts.length >= 3) {
        authorName = parts[0];
        rawBookTitle = parts[1];
        authorFolderPath = path.join(absRoot, parts[0]);
        bookFolderPath = path.join(absRoot, parts[0], parts[1]);
      } else if (parts.length === 2) {
        authorName = parts[0];
        rawBookTitle = path.basename(parts[1], ext);
        authorFolderPath = path.join(absRoot, parts[0]);
        bookFolderPath = path.join(absRoot, parts[0]);
      }

      const { title, releaseYear } = parseTitleAndYear(rawBookTitle);

      let author = db.prepare('SELECT * FROM book_authors WHERE name = ? COLLATE NOCASE').get(authorName);
      if (!author) {
        const aInfo = db.prepare(`
          INSERT INTO book_authors (name, folder_path, monitored, status)
          VALUES (?, ?, 1, 'monitored')
        `).run(authorName, authorFolderPath);
        author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(aInfo.lastInsertRowid);
      }

      let book = db.prepare('SELECT * FROM books WHERE author_id = ? AND title = ? COLLATE NOCASE').get(author.id, title);
      if (!book) {
        const bInfo = db.prepare(`
          INSERT INTO books (author_id, title, release_year, book_type, folder_path, monitored, status)
          VALUES (?, ?, ?, ?, ?, 1, 'downloaded')
        `).run(author.id, title, releaseYear, mediaKind, bookFolderPath);
        book = db.prepare('SELECT * FROM books WHERE id = ?').get(bInfo.lastInsertRowid);
        addedBooks++;
      } else if (!book.folder_path) {
        db.prepare('UPDATE books SET folder_path = ? WHERE id = ?').run(bookFolderPath, book.id);
      }

      const stat = fs.statSync(resolved);
      const audioMeta = mediaKind === 'audiobook' ? await probeAudioFile(resolved) : { duration: null, bitrate: null };
      const nextPart = (db.prepare('SELECT COALESCE(MAX(part_number), 0) as m FROM book_files WHERE book_id = ?').get(book.id)?.m || 0) + 1;

      db.prepare(`
        INSERT INTO book_files (book_id, author_id, file_path, file_size, format, media_kind, part_number, duration, bitrate, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'downloaded')
      `).run(book.id, author.id, resolved, stat.size, ext.slice(1).toUpperCase(), mediaKind, nextPart, audioMeta.duration, audioMeta.bitrate);

      knownPaths.add(resolved);
      addedFiles++;
      affectedBookIds.add(book.id);
      affectedAuthorIds.add(author.id);
    }
  }

  // Prune missing files inside accessible roots
  const normRoots = roots.map((r) => path.resolve(r) + path.sep);
  for (const row of existingFiles) {
    const resolved = path.resolve(row.file_path || '');
    if (normRoots.some((nr) => resolved.startsWith(nr)) && !fs.existsSync(resolved)) {
      db.prepare('DELETE FROM book_files WHERE id = ?').run(row.id);
      removedFiles++;
      affectedBookIds.add(row.book_id);
      affectedAuthorIds.add(row.author_id);
    }
  }

  for (const bookId of affectedBookIds) {
    bookLibraryService.recomputeBookStatus(bookId);
  }
  for (const authorId of affectedAuthorIds) {
    bookLibraryService.recomputeAuthorStatus(authorId);
  }

  if (addedFiles > 0 || removedFiles > 0) {
    eventBus.emit('event', { type: 'BOOK_LIBRARY_SCANNED', addedBooks, addedFiles, removedFiles });
  }

  try {
    require('../routes/library/system').invalidateStatsCache();
  } catch { /* ignore */ }

  // Enrich newly scanned books with covers & metadata in the background
  if (affectedBookIds.size > 0) {
    const idsToEnrich = Array.from(affectedBookIds);
    setImmediate(async () => {
      for (const bId of idsToEnrich) {
        try {
          await bookLibraryService.resolveAndCacheBookCover(bId);
        } catch { /* non-fatal */ }
      }
      if (idsToEnrich.length > 0) {
        eventBus.emit('event', { type: 'BOOK_LIBRARY_SCANNED', addedBooks: 0, addedFiles: 0, removedFiles: 0 });
      }
    });
  }

  return {
    scannedFiles,
    addedBooks,
    addedFiles,
    removedFiles,
    renamedFiles: renameBookFiles().renamed,
    message: `Book scan complete: ${scannedFiles} file(s) scanned, ${addedFiles} added, ${removedFiles} removed`,
  };
};

/**
 * Renames existing downloaded book/audiobook files on disk to match current Book Naming settings.
 */
const renameBookFiles = (targetBookId = null) => {
  const roots = bookLibraryService.getBookRoots().filter((r) => r && fs.existsSync(r));
  if (roots.length === 0) return { renamed: 0 };

  const books = targetBookId
    ? db.prepare('SELECT * FROM books WHERE id = ?').all(targetBookId)
    : db.prepare('SELECT * FROM books').all();

  let renamed = 0;
  const updatePath = db.prepare('UPDATE book_files SET file_path = ? WHERE id = ?');

  for (const book of books) {
    const author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(book.author_id);
    if (!author) continue;
    const files = db.prepare('SELECT * FROM book_files WHERE book_id = ? ORDER BY part_number ASC, id ASC').all(book.id);
    if (files.length === 0) continue;

    const extTotals = new Map();
    for (const f of files) {
      const e = path.extname(f.file_path || '').toLowerCase();
      extTotals.set(e, (extTotals.get(e) || 0) + 1);
    }
    const extSeen = new Map();

    for (const f of files) {
      if (!f.file_path || !fs.existsSync(f.file_path)) continue;
      const ext = path.extname(f.file_path).toLowerCase();
      const totalOfExt = extTotals.get(ext) || 1;
      const partOfExt = (extSeen.get(ext) || 0) + 1;
      extSeen.set(ext, partOfExt);

      const destDir = path.dirname(f.file_path);
      const destName = bookLibraryService.getBookNamingConfig().renameBooks
        ? bookLibraryService.formatBookFileName(book, author, ext, partOfExt, totalOfExt)
        : path.basename(f.file_path);
      const destPath = path.join(destDir, destName);

      if (path.resolve(f.file_path) === path.resolve(destPath)) continue;
      if (fs.existsSync(destPath)) continue;

      try {
        moveOrCopyFile(f.file_path, destPath);
        updatePath.run(destPath, f.id);
        renamed++;
      } catch (err) {
        console.warn(`[BookImport] Failed to rename ${f.file_path}:`, err.message);
      }
    }
  }

  return { renamed };
};

module.exports = {
  EBOOK_EXTS,
  AUDIOBOOK_EXTS,
  MAX_BOOK_IMPORT_FILES,
  classifyBookFile,
  isBookFile,
  collectBookFiles,
  importBookDownload,
  isAllowedBookImportSource,
  scanBookLibrary,
  renameBookFiles,
};
