/**
 * bookLibraryService.js
 * Core CRUD and status management for Books (authors, books, book_files).
 */

const path = require('path');
const fs = require('fs');
const db = require('../config/database');
const bookMetadataService = require('./bookMetadataService');
const imageService = require('./imageService');
const eventBus = require('./eventBus');
const { getSetting } = require('../utils/settings');

const RECYCLE_PATH_NAMES = new Set([
  '#recycle',
  '@recycle',
  '@recycle.bin',
  '$recycle.bin',
  '.recycle',
  '.trash',
  '.trashes',
  '@eadir',
]);

const isRecyclePath = (filePath) => String(filePath).replaceAll('\\', '/').split('/').some((part) => {
  const name = part.toLowerCase();
  if (RECYCLE_PATH_NAMES.has(name)) return true;
  if (!name.startsWith('.trash-')) return false;
  const suffix = name.slice('.trash-'.length);
  return suffix.length > 0 && [...suffix].every((char) => char >= '0' && char <= '9');
});

const sanitizeName = (name) => {
  if (!name) return '';
  const invalidCharacters = new Set(['<', '>', ':', '"', '/', '\\', '|', '?', '*']);
  let sanitized = '';
  let previousWasSpace = false;
  for (const character of String(name)) {
    if (invalidCharacters.has(character)) continue;
    if (character.trim() === '') {
      if (!previousWasSpace) sanitized += ' ';
      previousWasSpace = true;
    } else {
      sanitized += character;
      previousWasSpace = false;
    }
  }

  sanitized = sanitized.trim();
  while (sanitized.endsWith('.') || sanitized.endsWith(' ')) {
    sanitized = sanitized.slice(0, -1);
  }
  return sanitized;
};

const getBookNamingConfig = () => ({
  renameBooks: getSetting('renameBooks') !== 'false',
  authorFolder: getSetting('bookAuthorFolderFormat') || '{Author Name}',
  bookFolder: getSetting('bookFolderFormat') || '{Book Title} ({Year})',
  bookFile: getSetting('bookFileFormat') || '{Book Title}',
});

/**
 * Formats a clean destination filename for an imported eBook or audiobook file.
 */
const formatBookFileName = (book, author, ext, partNumber = null, totalPartsOfExt = 1) => {
  const cfg = getBookNamingConfig();
  const base = sanitizeName(
    cfg.bookFile
      .replace(/{Author Name}/gi, author?.name || 'Unknown Author')
      .replace(/{Book Title}/gi, book?.title || 'Unknown Book')
      .replace(/{Year}/gi, book?.release_year || 'Unknown')
  ) || sanitizeName(book?.title) || `book-${book?.id || 'file'}`;

  const suffix = totalPartsOfExt > 1 && partNumber
    ? ` - Part ${String(partNumber).padStart(2, '0')}`
    : '';
  return `${base}${suffix}${ext}`;
};

const getBookRoots = () =>
  db.prepare("SELECT path FROM library_paths WHERE type = 'books'").all().map((r) => r.path);

const isUsableBookPath = (p, roots) => {
  if (!p) return false;
  if (isRecyclePath(p)) return false;
  const list = roots || getBookRoots();
  if (list.length === 0) return true;
  return list.some((root) => path.resolve(p).startsWith(path.resolve(root) + path.sep));
};

const ensureAuthorFolder = (author) => {
  if (!author) return null;
  const roots = getBookRoots();
  const folderPath = isUsableBookPath(author.folder_path, roots)
    ? author.folder_path
    : (roots[0] ? path.join(roots[0], sanitizeName(getBookNamingConfig().authorFolder.replace('{Author Name}', author.name))) : null);

  if (!folderPath) return null;
  if (!fs.existsSync(folderPath)) fs.mkdirSync(folderPath, { recursive: true });
  if (author.folder_path !== folderPath) {
    db.prepare('UPDATE book_authors SET folder_path = ? WHERE id = ?').run(folderPath, author.id);
  }
  return folderPath;
};

const ensureBookFolder = (book, author) => {
  if (!book) return null;
  const roots = getBookRoots();
  if (isUsableBookPath(book.folder_path, roots)) {
    if (!fs.existsSync(book.folder_path)) fs.mkdirSync(book.folder_path, { recursive: true });
    return book.folder_path;
  }

  const authorDir = ensureAuthorFolder(author);
  if (!authorDir) return null;

  const cfg = getBookNamingConfig();
  const folderName = sanitizeName(
    cfg.bookFolder
      .replace('{Book Title}', book.title || 'Unknown Book')
      .replace('{Year}', book.release_year || 'Unknown')
  );
  const folderPath = path.join(authorDir, folderName || sanitizeName(book.title) || `book-${book.id}`);
  if (!fs.existsSync(folderPath)) fs.mkdirSync(folderPath, { recursive: true });
  db.prepare('UPDATE books SET folder_path = ? WHERE id = ?').run(folderPath, book.id);
  return folderPath;
};

const bookCoverCachePath = (bookId) =>
  path.join(imageService.IMAGE_DIR, 'books', String(bookId), 'cover.jpg');

const authorImageCachePath = (authorId) =>
  path.join(imageService.IMAGE_DIR, 'book_authors', String(authorId), 'image.jpg');

const cacheBookCover = async (bookId, coverUrl) => {
  if (!bookId || !coverUrl) return;
  const dest = bookCoverCachePath(bookId);
  if (fs.existsSync(dest)) return;
  try {
    await imageService.downloadExternalImage(coverUrl, dest);
  } catch { /* non-fatal */ }
};

const _bookCoverInFlight = new Map();

/**
 * Resolve and cache a book's cover from local folder artwork, stored cover_url,
 * or Open Library / Google Books search, backfilling missing book metadata.
 */
const resolveAndCacheBookCover = async (bookId) => {
  const id = Number(bookId);
  if (!Number.isFinite(id) || id <= 0) return null;

  const dest = bookCoverCachePath(id);
  if (fs.existsSync(dest)) return dest;

  if (_bookCoverInFlight.has(id)) return _bookCoverInFlight.get(id);

  const promise = (async () => {
    try {
      const book = db.prepare(`
        SELECT b.*, a.name as author_name
        FROM books b
        LEFT JOIN book_authors a ON a.id = b.author_id
        WHERE b.id = ?
      `).get(id);
      if (!book) return null;

      // 1. Check local folder cover image (cover.jpg, folder.jpg, etc.)
      if (book.folder_path) {
        const localCover = imageService.findAlbumFolderCover(book.folder_path);
        if (localCover && imageService.copyImageToCache(localCover, dest)) {
          return dest;
        }
      }

      // 2. Try existing cover_url
      if (book.cover_url) {
        await cacheBookCover(id, book.cover_url);
        if (fs.existsSync(dest)) return dest;
      }

      // 3. Search Open Library / Google Books by author + title
      const query = `${book.author_name && book.author_name !== 'Unknown Author' ? `${book.author_name} ` : ''}${book.title}`.trim();
      if (!query) return null;

      const results = await bookMetadataService.searchBooks(query, 6);
      if (!Array.isArray(results) || results.length === 0) return null;

      const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const targetTitle = norm(book.title);
      const targetAuthor = book.author_name && book.author_name !== 'Unknown Author' ? norm(book.author_name) : '';

      const match =
        results.find((r) => {
          const rt = norm(r.title);
          const ra = norm(r.author_name);
          const titleMatch = rt && targetTitle && (rt === targetTitle || rt.includes(targetTitle) || targetTitle.includes(rt));
          const authorMatch = !targetAuthor || !ra || ra.includes(targetAuthor) || targetAuthor.includes(ra);
          return titleMatch && authorMatch && (r.cover_url || (r.fallback_covers && r.fallback_covers.length > 0));
        }) ||
        results.find((r) => r.cover_url || (r.fallback_covers && r.fallback_covers.length > 0));

      if (!match) return null;

      const candidates = [match.cover_url, ...(match.fallback_covers || [])].filter(Boolean);
      let cachedUrl = null;
      for (const url of candidates) {
        await cacheBookCover(id, url);
        if (fs.existsSync(dest)) {
          cachedUrl = url;
          break;
        }
      }

      // Backfill missing metadata onto the scanned book row
      const safeOlid = match.olid && !db.prepare('SELECT 1 FROM books WHERE olid = ? AND id != ?').get(match.olid, id)
        ? match.olid
        : null;
      const genresJson = Array.isArray(match.genres) && match.genres.length > 0 ? JSON.stringify(match.genres) : null;

      db.prepare(`
        UPDATE books SET
          cover_url = COALESCE(NULLIF(cover_url, ''), ?),
          olid = COALESCE(NULLIF(olid, ''), ?),
          release_year = COALESCE(release_year, ?),
          page_count = COALESCE(page_count, ?),
          isbn_13 = COALESCE(NULLIF(isbn_13, ''), ?),
          isbn_10 = COALESCE(NULLIF(isbn_10, ''), ?),
          genres = CASE WHEN genres IS NULL OR genres = '[]' THEN COALESCE(?, genres) ELSE genres END,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        cachedUrl || match.cover_url || null,
        safeOlid,
        match.release_year || null,
        match.page_count || null,
        match.isbn_13 || null,
        match.isbn_10 || null,
        genresJson,
        id
      );

      return fs.existsSync(dest) ? dest : null;
    } catch {
      return null;
    } finally {
      _bookCoverInFlight.delete(id);
    }
  })();

  _bookCoverInFlight.set(id, promise);
  return promise;
};

const cacheAuthorImage = async (authorId, imageUrl) => {
  if (!authorId || !imageUrl) return;
  const dest = authorImageCachePath(authorId);
  if (fs.existsSync(dest)) return;
  try {
    await imageService.downloadExternalImage(imageUrl, dest);
  } catch { /* non-fatal */ }
};

const resolveAuthorImageUrl = async (author) => {
  if (!author) return null;

  let imageUrl = author.image_url || (author.olid && bookMetadataService.authorImageFromId(author.olid));
  if (!imageUrl && author.name) {
    const normalizeName = (name) => String(name || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    const normalizedName = normalizeName(author.name);
    const matches = await bookMetadataService.searchAuthors(author.name, 12);
    const exactMatch = matches.find((candidate) => normalizeName(candidate.name) === normalizedName);
    imageUrl = exactMatch?.image_url || null;
  }

  if (imageUrl && !author.image_url) {
    db.prepare("UPDATE book_authors SET image_url = ? WHERE id = ? AND (image_url IS NULL OR image_url = '')")
      .run(imageUrl, author.id);
  }

  return imageUrl;
};

const recomputeBookStatus = (bookId) => {
  const files = db.prepare("SELECT format, media_kind FROM book_files WHERE book_id = ? AND status = 'downloaded'").all(bookId);
  const book = db.prepare('SELECT id, author_id, status FROM books WHERE id = ?').get(bookId);
  if (!book) return null;

  const nextStatus = files.length > 0 ? 'downloaded' : (book.status === 'downloading' ? 'downloading' : 'missing');
  const distinctFormats = [...new Set(files.map((f) => f.format).filter(Boolean))];
  const format = distinctFormats.length > 0 ? distinctFormats.join(' / ') : null;
  db.prepare('UPDATE books SET status = ?, file_format = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(nextStatus, format, bookId);
  return nextStatus;
};

const recomputeAuthorStatus = (authorId) => {
  const author = db.prepare('SELECT id, monitored FROM book_authors WHERE id = ?').get(authorId);
  if (!author) return null;
  const counts = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'downloaded' THEN 1 ELSE 0 END) as downloaded,
      SUM(CASE WHEN status = 'downloading' THEN 1 ELSE 0 END) as downloading
    FROM books WHERE author_id = ?
  `).get(authorId);

  let status = author.monitored ? 'monitored' : 'unmonitored';
  if ((counts?.downloading || 0) > 0) status = 'downloading';
  else if ((counts?.total || 0) > 0 && (counts?.downloaded || 0) >= counts.total) status = 'downloaded';
  else if ((counts?.downloaded || 0) > 0) status = 'partial';

  db.prepare('UPDATE book_authors SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, authorId);
  return status;
};

const getAuthors = () => {
  return db.prepare(`
    SELECT
      a.*,
      COUNT(b.id) as book_count,
      SUM(CASE WHEN b.status = 'downloaded' THEN 1 ELSE 0 END) as downloaded_books,
      SUM(CASE WHEN b.status = 'partial' THEN 1 ELSE 0 END) as partial_books,
      (SELECT COALESCE(SUM(bf.file_size), 0) FROM book_files bf WHERE bf.author_id = a.id) as total_size
    FROM book_authors a
    LEFT JOIN books b ON b.author_id = a.id
    GROUP BY a.id
    ORDER BY a.added_at DESC
  `).all();
};

const getAuthorById = (id, userId = 0) => {
  const uid = Number(userId) || 0;
  const author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(id);
  if (!author) return null;
  const books = db.prepare(`
    SELECT
      b.*,
      a.name as author_name,
      COALESCE(bf_agg.file_count, 0) as file_count,
      COALESCE(bf_agg.total_size, 0) as total_size,
      COALESCE(bf_agg.has_ebook, 0) as has_ebook,
      COALESCE(bf_agg.has_audiobook, 0) as has_audiobook,
      bf_agg.file_formats,
      COALESCE(bp_agg.progress_percent, 0) as progress_percent
    FROM books b
    JOIN book_authors a ON a.id = b.author_id
    LEFT JOIN (
      SELECT
        book_id,
        COUNT(*) as file_count,
        COALESCE(SUM(file_size), 0) as total_size,
        MAX(CASE WHEN media_kind = 'ebook' THEN 1 ELSE 0 END) as has_ebook,
        MAX(CASE WHEN media_kind = 'audiobook' THEN 1 ELSE 0 END) as has_audiobook,
        GROUP_CONCAT(DISTINCT format) as file_formats
      FROM book_files
      WHERE status = 'downloaded'
      GROUP BY book_id
    ) bf_agg ON bf_agg.book_id = b.id
    LEFT JOIN (
      SELECT book_id, MAX(progress_percent) as progress_percent
      FROM book_progress
      WHERE user_id = ?
      GROUP BY book_id
    ) bp_agg ON bp_agg.book_id = b.id
    WHERE b.author_id = ?
    ORDER BY b.release_year DESC, b.title ASC
  `).all(uid, id);
  return {
    ...author,
    books: books.map((b) => (b.progress_percent ? { ...b, progress_percent: getBookProgress(b.id, uid).overall_percent } : b)),
  };
};

const getBookProgress = (bookId, userId = 0) => {
  const uid = Number(userId) || 0;
  const rows = db.prepare(`
    SELECT * FROM book_progress
    WHERE book_id = ? AND user_id = ?
    ORDER BY updated_at DESC
  `).all(bookId, uid);

  const files = db.prepare('SELECT id, media_kind, part_number, duration FROM book_files WHERE book_id = ? ORDER BY part_number ASC, id ASC').all(bookId);
  const progressByFileId = new Map(rows.map((r) => [r.file_id, r]));

  const latestEbook = rows.find((r) => r.media_kind === 'ebook') || null;
  const audiobookFiles = files.filter((f) => f.media_kind === 'audiobook');
  const latestAudio = rows.find((r) => r.media_kind === 'audiobook') || null;

  let audiobookSummary = null;
  if (latestAudio && audiobookFiles.length > 0) {
    const activeIdx = Math.max(0, audiobookFiles.findIndex((f) => f.id === latestAudio.file_id));
    let totalDuration = 0;
    let completedDuration = 0;
    let allHaveDuration = true;

    for (let i = 0; i < audiobookFiles.length; i++) {
      const af = audiobookFiles[i];
      const prog = progressByFileId.get(af.id);
      const dur = Number(prog?.duration_seconds || af.duration || 0);
      if (dur <= 0) {
        allHaveDuration = false;
      }
      totalDuration += dur;
      if (prog) {
        completedDuration += Math.min(dur > 0 ? dur : prog.position_seconds, prog.position_seconds || 0);
      } else if (i < activeIdx && dur > 0) {
        completedDuration += dur;
      }
    }

    let overallAudioPercent = Number(latestAudio.progress_percent || 0);
    if (audiobookFiles.length > 1) {
      if (allHaveDuration && totalDuration > 0) {
        overallAudioPercent = Math.min(100, Math.round((completedDuration / totalDuration) * 1000) / 10);
      } else {
        const currentFileFrac = Math.min(1, Math.max(0, (latestAudio.progress_percent || 0) / 100));
        overallAudioPercent = Math.min(100, Math.round(((activeIdx + currentFileFrac) / audiobookFiles.length) * 1000) / 10);
      }
    }

    audiobookSummary = {
      ...latestAudio,
      part_index: activeIdx + 1,
      total_parts: audiobookFiles.length,
      total_duration_seconds: totalDuration > 0 ? totalDuration : latestAudio.duration_seconds,
      completed_duration_seconds: completedDuration,
      overall_percent: overallAudioPercent,
    };
  }

  const ebookPercent = latestEbook ? Number(latestEbook.progress_percent || 0) : 0;
  const audioPercent = audiobookSummary ? Number(audiobookSummary.overall_percent || 0) : 0;
  const overallPercent = Math.max(ebookPercent, audioPercent);

  return {
    files: rows,
    ebook: latestEbook,
    audiobook: audiobookSummary,
    overall_percent: overallPercent,
  };
};

const upsertBookProgress = (bookId, userId = 0, payload = {}) => {
  const uid = Number(userId) || 0;
  const fileId = Number(payload.file_id);
  if (!fileId) throw new Error('file_id is required');

  const file = db.prepare('SELECT id, media_kind, duration FROM book_files WHERE id = ? AND book_id = ?').get(fileId, bookId);
  if (!file) throw new Error('Book file not found');

  const mediaKind = payload.media_kind || file.media_kind || 'ebook';
  const chapterIndex = Math.max(0, Number(payload.chapter_index) || 0);
  const totalChapters = Math.max(0, Number(payload.total_chapters) || 0);
  const scrollPercent = Math.min(1, Math.max(0, Number(payload.scroll_percent) || 0));
  const positionSeconds = Math.max(0, Number(payload.position_seconds) || 0);
  const durationSeconds = Math.max(0, Number(payload.duration_seconds) || 0);
  const progressPercent = Math.min(100, Math.max(0, Number(payload.progress_percent) || 0));

  db.prepare(`
    INSERT INTO book_progress (
      user_id, book_id, file_id, media_kind,
      chapter_index, total_chapters, scroll_percent,
      position_seconds, duration_seconds, progress_percent, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, book_id, file_id) DO UPDATE SET
      media_kind = excluded.media_kind,
      chapter_index = excluded.chapter_index,
      total_chapters = excluded.total_chapters,
      scroll_percent = excluded.scroll_percent,
      position_seconds = excluded.position_seconds,
      duration_seconds = CASE WHEN excluded.duration_seconds > 0 THEN excluded.duration_seconds ELSE book_progress.duration_seconds END,
      progress_percent = excluded.progress_percent,
      updated_at = CURRENT_TIMESTAMP
  `).run(uid, bookId, fileId, mediaKind, chapterIndex, totalChapters, scrollPercent, positionSeconds, durationSeconds, progressPercent);

  if (mediaKind === 'audiobook' && durationSeconds > 0 && (!file.duration || file.duration <= 0)) {
    db.prepare('UPDATE book_files SET duration = ? WHERE id = ?').run(Math.round(durationSeconds), fileId);
  }

  return getBookProgress(bookId, uid);
};

const resetBookProgress = (bookId, userId = 0, mediaKind = null) => {
  const uid = Number(userId) || 0;
  const id = Number(bookId);
  if (mediaKind === 'ebook' || mediaKind === 'audiobook') {
    db.prepare('DELETE FROM book_progress WHERE book_id = ? AND user_id = ? AND media_kind = ?')
      .run(id, uid, mediaKind);
  } else {
    db.prepare('DELETE FROM book_progress WHERE book_id = ? AND user_id = ?')
      .run(id, uid);
  }
  return getBookProgress(id, uid);
};

const getBooks = (userId = 0) => {
  const uid = Number(userId) || 0;
  const rows = db.prepare(`
    SELECT
      b.*,
      a.name as author_name,
      a.olid as author_olid,
      COALESCE(bf_agg.file_count, 0) as file_count,
      COALESCE(bf_agg.total_size, 0) as total_size,
      bf_agg.downloaded_kind,
      COALESCE(bf_agg.has_ebook, 0) as has_ebook,
      COALESCE(bf_agg.has_audiobook, 0) as has_audiobook,
      bf_agg.file_formats,
      COALESCE(bp_agg.progress_percent, 0) as progress_percent
    FROM books b
    JOIN book_authors a ON a.id = b.author_id
    LEFT JOIN (
      SELECT
        book_id,
        COUNT(*) as file_count,
        COALESCE(SUM(file_size), 0) as total_size,
        MIN(media_kind) as downloaded_kind,
        MAX(CASE WHEN media_kind = 'ebook' THEN 1 ELSE 0 END) as has_ebook,
        MAX(CASE WHEN media_kind = 'audiobook' THEN 1 ELSE 0 END) as has_audiobook,
        GROUP_CONCAT(DISTINCT format) as file_formats
      FROM book_files
      WHERE status = 'downloaded'
      GROUP BY book_id
    ) bf_agg ON bf_agg.book_id = b.id
    LEFT JOIN (
      SELECT book_id, MAX(progress_percent) as progress_percent
      FROM book_progress
      WHERE user_id = ?
      GROUP BY book_id
    ) bp_agg ON bp_agg.book_id = b.id
    ORDER BY b.added_at DESC
  `).all(uid);
  return rows.map((b) => (b.progress_percent ? { ...b, progress_percent: getBookProgress(b.id, uid).overall_percent } : b));
};

const getBookById = (id, userId = 0) => {
  const book = db.prepare(`
    SELECT b.*, a.name as author_name, a.olid as author_olid
    FROM books b
    JOIN book_authors a ON a.id = b.author_id
    WHERE b.id = ?
  `).get(id);
  if (!book) return null;
  const files = db.prepare('SELECT * FROM book_files WHERE book_id = ? ORDER BY part_number ASC, id ASC').all(id);
  const progress = getBookProgress(id, userId);
  return { ...book, files, progress };
};

const getFiles = () => {
  return db.prepare(`
    SELECT
      bf.*,
      b.title as book_title,
      b.cover_url as book_cover_url,
      a.name as author_name
    FROM book_files bf
    JOIN books b ON b.id = bf.book_id
    JOIN book_authors a ON a.id = bf.author_id
    ORDER BY bf.added_at DESC
  `).all();
};

const addAuthor = async ({ olid, name, monitored = 1, bookType = 'ebook' }) => {
  const cleanOlid = bookMetadataService.normalizeOlid(olid);
  let existing = cleanOlid
    ? db.prepare('SELECT * FROM book_authors WHERE olid = ?').get(cleanOlid)
    : null;

  if (!existing && name) {
    existing = db.prepare('SELECT * FROM book_authors WHERE name = ? COLLATE NOCASE').get(name.trim());
  }

  const meta = cleanOlid ? await bookMetadataService.getAuthor(cleanOlid) : null;
  const authorName = meta?.name || name || 'Unknown Author';
  const authorImg = meta?.image_url || (cleanOlid ? bookMetadataService.authorImageFromId(cleanOlid) : null);

  let authorId;
  if (existing) {
    authorId = existing.id;
  } else {
    const info = db.prepare(`
      INSERT INTO book_authors (olid, name, bio, image_url, monitored, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(cleanOlid || null, authorName, meta?.bio || null, authorImg, monitored ? 1 : 0, monitored ? 'monitored' : 'unmonitored');
    authorId = info.lastInsertRowid;
  }

  const author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(authorId);
  ensureAuthorFolder(author);
  if (authorImg) cacheAuthorImage(authorId, authorImg).catch(() => {});

  if (cleanOlid) {
    const works = await bookMetadataService.getAuthorWorks(cleanOlid, 30);
    const insertBook = db.prepare(`
      INSERT OR IGNORE INTO books (author_id, olid, title, release_year, overview, genres, cover_url, book_type, monitored, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'missing')
    `);
    for (const w of works) {
      const res = insertBook.run(
        authorId,
        w.olid,
        w.title,
        w.release_year || null,
        w.overview || null,
        JSON.stringify(w.genres || []),
        w.cover_url || null,
        bookType || 'ebook',
        monitored ? 1 : 0
      );
      if (res.lastInsertRowid && w.cover_url) {
        cacheBookCover(res.lastInsertRowid, w.cover_url).catch(() => {});
      }
    }
  }

  recomputeAuthorStatus(authorId);
  eventBus.emit('event', { type: 'BOOK_AUTHOR_ADDED', id: authorId });
  return getAuthorById(authorId);
};

const addBook = async ({
  olid,
  title,
  authorOlid,
  authorName,
  releaseYear,
  coverUrl,
  isbn10,
  isbn13,
  pageCount,
  genres,
  overview,
  bookType = 'ebook',
  monitored = 1,
}) => {
  const cleanOlid = bookMetadataService.normalizeOlid(olid);
  if (cleanOlid) {
    const existingBook = db.prepare('SELECT * FROM books WHERE olid = ?').get(cleanOlid);
    if (existingBook) return getBookById(existingBook.id);
  }

  let workMeta = null;
  if (cleanOlid && (!overview || !coverUrl)) {
    workMeta = await bookMetadataService.getWork(cleanOlid);
  }

  const resolvedAuthorOlid = bookMetadataService.normalizeOlid(authorOlid || workMeta?.author_olid);
  let author = resolvedAuthorOlid
    ? db.prepare('SELECT * FROM book_authors WHERE olid = ?').get(resolvedAuthorOlid)
    : null;
  if (!author && authorName) {
    author = db.prepare('SELECT * FROM book_authors WHERE name = ? COLLATE NOCASE').get(authorName.trim());
  }

  if (!author) {
    const authorMeta = resolvedAuthorOlid ? await bookMetadataService.getAuthor(resolvedAuthorOlid) : null;
    const finalAuthorName = authorMeta?.name || authorName || 'Unknown Author';
    const finalAuthorImg = authorMeta?.image_url || (resolvedAuthorOlid ? bookMetadataService.authorImageFromId(resolvedAuthorOlid) : null);
    const info = db.prepare(`
      INSERT INTO book_authors (olid, name, bio, image_url, monitored, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(resolvedAuthorOlid || null, finalAuthorName, authorMeta?.bio || null, finalAuthorImg, monitored ? 1 : 0, monitored ? 'monitored' : 'unmonitored');
    author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(info.lastInsertRowid);
    ensureAuthorFolder(author);
    if (finalAuthorImg) cacheAuthorImage(author.id, finalAuthorImg).catch(() => {});
  }

  const finalTitle = title || workMeta?.title || 'Untitled Book';
  const finalCover = coverUrl || workMeta?.cover_url || null;
  const finalOverview = overview || workMeta?.overview || null;
  const finalYear = releaseYear || workMeta?.release_year || null;
  const finalGenres = Array.isArray(genres) ? genres : (workMeta?.genres || []);

  const info = db.prepare(`
    INSERT INTO books (author_id, olid, isbn_10, isbn_13, title, release_year, overview, genres, cover_url, page_count, book_type, monitored, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'missing')
  `).run(
    author.id,
    cleanOlid || null,
    isbn10 || null,
    isbn13 || null,
    finalTitle,
    finalYear,
    finalOverview,
    JSON.stringify(finalGenres),
    finalCover,
    pageCount || null,
    bookType || 'ebook',
    monitored ? 1 : 0
  );

  const bookId = info.lastInsertRowid;
  if (finalCover) cacheBookCover(bookId, finalCover).catch(() => {});
  recomputeAuthorStatus(author.id);
  eventBus.emit('event', { type: 'BOOK_ADDED', id: bookId });
  return getBookById(bookId);
};

const deleteBookFile = (fileId, deleteFromDisk = true, userId = 0) => {
  const file = db.prepare('SELECT * FROM book_files WHERE id = ?').get(fileId);
  if (!file) return null;
  if (deleteFromDisk && file.file_path) {
    const resolved = path.resolve(file.file_path);
    const { isPathContainedInLibrary } = require('../utils/fileUtils');
    if (isPathContainedInLibrary(resolved) && fs.existsSync(resolved)) {
      try { fs.unlinkSync(resolved); } catch { /* ignore */ }
    }
  }
  db.prepare('DELETE FROM book_files WHERE id = ?').run(fileId);
  recomputeBookStatus(file.book_id);
  recomputeAuthorStatus(file.author_id);
  eventBus.emit('event', { type: 'BOOK_FILE_DELETED', id: fileId, bookId: file.book_id });
  return getBookById(file.book_id, userId);
};

const deleteBook = (id, deleteFiles = false) => {
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
  if (!book) return false;
  if (deleteFiles && book.folder_path && fs.existsSync(book.folder_path)) {
    try { fs.rmSync(book.folder_path, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  db.prepare('DELETE FROM books WHERE id = ?').run(id);
  recomputeAuthorStatus(book.author_id);
  eventBus.emit('event', { type: 'BOOK_DELETED', id });
  return true;
};

const deleteAuthor = (id, deleteFiles = false) => {
  const author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(id);
  if (!author) return false;
  if (deleteFiles && author.folder_path && fs.existsSync(author.folder_path)) {
    try { fs.rmSync(author.folder_path, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  db.prepare('DELETE FROM book_authors WHERE id = ?').run(id);
  eventBus.emit('event', { type: 'BOOK_AUTHOR_DELETED', id });
  return true;
};

const getBookStats = () => {
  const authors = db.prepare('SELECT COUNT(*) as count FROM book_authors').get()?.count || 0;
  const books = db.prepare('SELECT COUNT(*) as count FROM books').get()?.count || 0;
  const downloadedBooks = db.prepare("SELECT COUNT(*) as count FROM books WHERE status = 'downloaded'").get()?.count || 0;
  const files = db.prepare("SELECT COUNT(*) as count FROM book_files WHERE status = 'downloaded'").get()?.count || 0;
  const ebooks = db.prepare("SELECT COUNT(DISTINCT book_id) as count FROM book_files WHERE status = 'downloaded' AND media_kind = 'ebook'").get()?.count || 0;
  const audiobooks = db.prepare("SELECT COUNT(DISTINCT book_id) as count FROM book_files WHERE status = 'downloaded' AND media_kind = 'audiobook'").get()?.count || 0;
  const totalSize = db.prepare("SELECT COALESCE(SUM(file_size), 0) as total FROM book_files WHERE status = 'downloaded'").get()?.total || 0;

  return {
    authors,
    books,
    downloadedBooks,
    files,
    ebooks,
    audiobooks,
    totalSize,
  };
};

module.exports = {
  getBookRoots,
  isUsableBookPath,
  ensureAuthorFolder,
  ensureBookFolder,
  bookCoverCachePath,
  authorImageCachePath,
  cacheBookCover,
  resolveAuthorImageUrl,
  resolveAndCacheBookCover,
  cacheAuthorImage,
  recomputeBookStatus,
  recomputeAuthorStatus,
  getAuthors,
  getAuthorById,
  getBooks,
  getBookById,
  getBookProgress,
  upsertBookProgress,
  resetBookProgress,
  getBookNamingConfig,
  formatBookFileName,
  getFiles,
  getBookStats,
  addAuthor,
  addBook,
  deleteBookFile,
  deleteBook,
  deleteAuthor,
};
