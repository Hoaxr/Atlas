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

const collectBookFiles = (targetPath) => {
  const results = [];
  if (!targetPath || !fs.existsSync(targetPath)) return results;

  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    if (isBookFile(targetPath)) results.push(targetPath);
    return results;
  }

  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !entry.name.startsWith('#')) walk(full);
      } else if (entry.isFile() && isBookFile(full)) {
        results.push(full);
      }
    }
  };

  walk(targetPath);
  results.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return results;
};

const moveOrCopyFile = (src, dest) => {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      fs.copyFileSync(src, dest);
      try { fs.unlinkSync(src); } catch { /* ignore */ }
    } else {
      throw err;
    }
  }
};

/**
 * Import downloaded eBook / Audiobook files into a book's library folder.
 */
const importBookDownload = async (bookId, sourcePath) => {
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  if (!book) throw new Error(`Book ${bookId} not found`);
  const author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(book.author_id);
  if (!author) throw new Error(`Author ${book.author_id} not found`);

  const files = collectBookFiles(sourcePath);
  if (files.length === 0) {
    throw new Error(`No supported book/audiobook files found in ${sourcePath}`);
  }

  const destDir = bookLibraryService.ensureBookFolder(book, author);
  if (!destDir) {
    throw new Error('No Books library root folder configured in Settings -> Library Management');
  }

  const imported = [];
  for (let i = 0; i < files.length; i++) {
    const src = files[i];
    const ext = path.extname(src).toLowerCase();
    const mediaKind = classifyBookFile(src);
    const destName = files.length === 1
      ? `${book.title.replace(/[<>:"/\\|?*]/g, '').trim()}${ext}`
      : path.basename(src);
    const destPath = path.join(destDir, destName);

    if (path.resolve(src) !== path.resolve(destPath)) {
      moveOrCopyFile(src, destPath);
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
  return { importedCount: imported.length, destDir };
};

module.exports = {
  EBOOK_EXTS,
  AUDIOBOOK_EXTS,
  classifyBookFile,
  isBookFile,
  collectBookFiles,
  importBookDownload,
};
