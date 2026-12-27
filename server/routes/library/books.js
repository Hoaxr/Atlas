const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const db = require('../../config/database');
const bookMetadataService = require('../../services/bookMetadataService');
const bookLibraryService = require('../../services/bookLibraryService');
const bookImportService = require('../../services/bookImportService');
const indexerService = require('../../services/indexerService');
const downloadClientService = require('../../services/downloadClientService');
const eventBus = require('../../services/eventBus');
const { isPathContainedInLibrary } = require('../../utils/fileUtils');

// ── Metadata Search (Open Library) ───────────────────────────────────────────

const COVER_ORIGIN_MAP = new Map([
  ['covers.openlibrary.org', 'https://covers.openlibrary.org'],
  ['books.google.com', 'https://books.google.com'],
  ['books.googleusercontent.com', 'https://books.googleusercontent.com'],
  ['lh3.googleusercontent.com', 'https://lh3.googleusercontent.com'],
  ['archive.org', 'https://archive.org'],
]);

router.get('/cover-proxy', async (req, res) => {
  try {
    const rawUrl = req.query.url;
    if (!rawUrl || typeof rawUrl !== 'string') return res.status(400).end();
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).end();
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return res.status(400).end();

    const origin = COVER_ORIGIN_MAP.get(String(parsed.hostname || '').toLowerCase());
    if (!origin) return res.status(403).end();

    const safePath = `${parsed.pathname}${parsed.search}`;
    if (!safePath.startsWith('/') || safePath.startsWith('//') || safePath.includes('..')) {
      return res.status(400).end();
    }

    let targetUrl = `${origin}${safePath}`;
    let upstream = null;
    for (let hop = 0; hop < 3; hop++) {
      upstream = await axios.get(targetUrl, {
        responseType: 'arraybuffer',
        timeout: 8000,
        maxRedirects: 0,
        maxContentLength: 10 * 1024 * 1024,
        headers: { 'User-Agent': 'Atlas/1.0 (book cover proxy)' },
        validateStatus: (s) => s >= 200 && s < 400,
      });
      if (upstream.status >= 300 && upstream.status < 400 && upstream.headers.location) {
        const nextParsed = new URL(upstream.headers.location, targetUrl);
        const nextOrigin = COVER_ORIGIN_MAP.get(String(nextParsed.hostname || '').toLowerCase());
        if (!nextOrigin || (nextParsed.protocol !== 'https:' && nextParsed.protocol !== 'http:')) {
          return res.status(403).end();
        }
        const nextSafePath = `${nextParsed.pathname}${nextParsed.search}`;
        if (!nextSafePath.startsWith('/') || nextSafePath.startsWith('//') || nextSafePath.includes('..')) {
          return res.status(400).end();
        }
        targetUrl = `${nextOrigin}${nextSafePath}`;
        continue;
      }
      break;
    }
    if (!upstream || upstream.status >= 300) {
      return res.status(404).end();
    }

    const contentType = String(upstream.headers['content-type'] || '').toLowerCase();
    const buf = Buffer.from(upstream.data || '');
    if (!contentType.startsWith('image/') || buf.length < 100) {
      return res.status(404).end();
    }

    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'public, max-age=86400');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buf);
  } catch {
    res.status(404).end();
  }
});

router.get('/search/metadata', async (req, res, next) => {
  try {
    const q = (req.query.q || '').trim();
    const type = req.query.type || 'all'; // 'author' | 'book' | 'all'
    if (!q) return res.json({ status: 'success', data: { authors: [], books: [] } });

    const [authors, books] = await Promise.all([
      type === 'book' ? Promise.resolve([]) : bookMetadataService.searchAuthors(q, 12),
      type === 'author' ? Promise.resolve([]) : bookMetadataService.searchBooks(q, 20),
    ]);

    res.json({ status: 'success', data: { authors, books } });
  } catch (err) {
    next(err);
  }
});

router.get('/stats', (req, res, next) => {
  try {
    res.json({ status: 'success', data: bookLibraryService.getBookStats() });
  } catch (err) {
    next(err);
  }
});

// ── Authors ──────────────────────────────────────────────────────────────────

router.get('/authors', (req, res, next) => {
  try {
    res.json({ status: 'success', data: bookLibraryService.getAuthors() });
  } catch (err) {
    next(err);
  }
});

router.get('/authors/:id', (req, res, next) => {
  try {
    const author = bookLibraryService.getAuthorById(req.params.id, req.user?.id || 0);
    if (!author) return res.status(404).json({ status: 'error', message: 'Author not found' });
    res.json({ status: 'success', data: author });
  } catch (err) {
    next(err);
  }
});

router.post('/authors', async (req, res, next) => {
  try {
    const { olid, name, monitored, bookType } = req.body;
    if (!olid && !name) {
      return res.status(400).json({ status: 'error', message: 'Author name or Open Library ID is required' });
    }
    const author = await bookLibraryService.addAuthor({ olid, name, monitored, bookType });
    res.status(201).json({ status: 'success', data: author });
  } catch (err) {
    next(err);
  }
});

router.put('/authors/:id', (req, res, next) => {
  try {
    const author = db.prepare('SELECT * FROM book_authors WHERE id = ?').get(req.params.id);
    if (!author) return res.status(404).json({ status: 'error', message: 'Author not found' });
    const monitored = req.body.monitored !== undefined ? (req.body.monitored ? 1 : 0) : author.monitored;
    db.prepare('UPDATE book_authors SET monitored = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(monitored, author.id);
    bookLibraryService.recomputeAuthorStatus(author.id);
    res.json({ status: 'success', data: bookLibraryService.getAuthorById(author.id) });
  } catch (err) {
    next(err);
  }
});

router.delete('/authors/:id', (req, res, next) => {
  try {
    const deleteFiles = req.query.deleteFiles === 'true';
    const ok = bookLibraryService.deleteAuthor(req.params.id, deleteFiles);
    if (!ok) return res.status(404).json({ status: 'error', message: 'Author not found' });
    res.json({ status: 'success', message: 'Author removed' });
  } catch (err) {
    next(err);
  }
});

router.get('/authors/:id/image', async (req, res) => {
  try {
    const author = db.prepare('SELECT id, olid, name, image_url FROM book_authors WHERE id = ?').get(req.params.id);
    if (!author) return res.status(404).end();
    const cachePath = bookLibraryService.authorImageCachePath(author.id);
    if (!fs.existsSync(cachePath)) {
      const imageUrl = await bookLibraryService.resolveAuthorImageUrl(author);
      if (imageUrl) await bookLibraryService.cacheAuthorImage(author.id, imageUrl);
    }
    if (fs.existsSync(cachePath)) {
      return res.sendFile(cachePath, { headers: { 'Cache-Control': 'public, max-age=604800, immutable' } });
    }
    res.status(404).end();
  } catch {
    res.status(404).end();
  }
});

// ── Files ────────────────────────────────────────────────────────────────────

router.get('/files', (req, res, next) => {
  try {
    res.json({ status: 'success', data: bookLibraryService.getFiles() });
  } catch (err) {
    next(err);
  }
});

router.get('/files/:id/stream', (req, res, next) => {
  try {
    const file = db.prepare('SELECT * FROM book_files WHERE id = ?').get(req.params.id);
    if (!file || !file.file_path) {
      return res.status(404).json({ status: 'error', message: 'Book file not found' });
    }
    const resolvedPath = path.resolve(file.file_path);
    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).json({ status: 'error', message: 'Book file missing on disk' });
    }
    if (!isPathContainedInLibrary(resolvedPath)) {
      return res.status(403).json({ status: 'error', message: 'Access denied: File outside library paths' });
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeTypes = {
      '.epub': 'application/epub+zip',
      '.pdf': 'application/pdf',
      '.mobi': 'application/x-mobipocket-ebook',
      '.azw3': 'application/vnd.amazon.ebook',
      '.cbz': 'application/vnd.comicbook+zip',
      '.cbr': 'application/vnd.comicbook-rar',
      '.m4b': 'audio/mp4',
      '.m4a': 'audio/mp4',
      '.mp3': 'audio/mpeg',
      '.flac': 'audio/flac',
      '.ogg': 'audio/ogg',
      '.opus': 'audio/opus',
      '.aac': 'audio/aac',
      '.wav': 'audio/wav',
    };
    const contentType = mimeTypes[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(resolvedPath)}"`);
    }
    res.sendFile(resolvedPath, {
      acceptRanges: true,
      cacheControl: true,
      maxAge: 3600000,
      lastModified: true,
      etag: true,
    }, (err) => {
      if (err && err.code !== 'ECONNABORTED' && !res.headersSent) next(err);
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/files/:id', (req, res, next) => {
  try {
    const deleteFromDisk = req.query.deleteFromDisk !== 'false';
    const updatedBook = bookLibraryService.deleteBookFile(
      Number(req.params.id),
      deleteFromDisk,
      req.user?.id || 0
    );
    if (!updatedBook) return res.status(404).json({ status: 'error', message: 'Book file not found' });
    res.json({ status: 'success', data: updatedBook });
  } catch (err) {
    next(err);
  }
});

  router.post('/scan', async (req, res, next) => {
  try {
    const result = await bookImportService.scanBookLibrary();
    try { require('./system').invalidateStatsCache(); } catch { /* ignore */ }
    res.json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
});

// ── Bulk Actions ─────────────────────────────────────────────────────────────

router.post('/bulk', (req, res, next) => {
  try {
    const { action, bookIds } = req.body;
    if (!Array.isArray(bookIds) || bookIds.length === 0) {
      return res.status(400).json({ status: 'error', message: 'bookIds array is required' });
    }
    const ids = bookIds.map(Number).filter(Number.isFinite);
    if (ids.length === 0) return res.status(400).json({ status: 'error', message: 'No valid IDs' });

    const placeholders = ids.map(() => '?').join(',');
    if (action === 'monitor') {
      db.prepare(`UPDATE books SET monitored = 1 WHERE id IN (${placeholders})`).run(...ids);
      return res.json({ status: 'success', message: `Monitored ${ids.length} books` });
    }
    if (action === 'unmonitor') {
      db.prepare(`UPDATE books SET monitored = 0 WHERE id IN (${placeholders})`).run(...ids);
      return res.json({ status: 'success', message: `Unmonitored ${ids.length} books` });
    }
    if (action === 'delete') {
      for (const id of ids) bookLibraryService.deleteBook(id, false);
      return res.json({ status: 'success', message: `Removed ${ids.length} books` });
    }
    return res.status(400).json({ status: 'error', message: `Unsupported action: ${action}` });
  } catch (err) {
    next(err);
  }
});

// ── Books CRUD & Search/Grab ─────────────────────────────────────────────────

router.get('/', (req, res, next) => {
  try {
    res.json({ status: 'success', data: bookLibraryService.getBooks(req.user?.id || 0) });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const book = await bookLibraryService.addBook(req.body);
    res.status(201).json({ status: 'success', data: book });
  } catch (err) {
    next(err);
  }
});

// ── Quality Profiles (must be registered before /:id so GET /quality-profiles is not shadowed) ──
router.get('/quality-profiles', (req, res, next) => {
  try {
    const profiles = db.prepare('SELECT * FROM book_quality_profiles ORDER BY id ASC').all();
    res.json({ status: 'success', data: profiles });
  } catch (err) { next(err); }
});

router.post('/quality-profiles', (req, res, next) => {
  try {
    const { name, preferred_format, accepted_formats, cutoff_format, upgrade_allowed } = req.body;
    if (!name) return res.status(400).json({ status: 'error', message: 'name is required' });
    const result = db.prepare(`
      INSERT INTO book_quality_profiles (name, preferred_format, accepted_formats, cutoff_format, upgrade_allowed)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      name,
      preferred_format || 'EPUB',
      JSON.stringify(accepted_formats || ['EPUB']),
      cutoff_format || preferred_format || 'EPUB',
      upgrade_allowed !== false ? 1 : 0
    );
    const profile = db.prepare('SELECT * FROM book_quality_profiles WHERE id = ?').get(result.lastInsertRowid);
    res.json({ status: 'success', data: profile });
  } catch (err) { next(err); }
});

router.put('/quality-profiles/:id', (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, preferred_format, accepted_formats, cutoff_format, upgrade_allowed } = req.body;
    db.prepare(`
      UPDATE book_quality_profiles
      SET name = ?, preferred_format = ?, accepted_formats = ?, cutoff_format = ?, upgrade_allowed = ?
      WHERE id = ?
    `).run(name, preferred_format, JSON.stringify(accepted_formats || []), cutoff_format, upgrade_allowed ? 1 : 0, id);
    const profile = db.prepare('SELECT * FROM book_quality_profiles WHERE id = ?').get(id);
    res.json({ status: 'success', data: profile });
  } catch (err) { next(err); }
});

router.delete('/quality-profiles/:id', (req, res, next) => {
  try {
    db.prepare('DELETE FROM book_quality_profiles WHERE id = ?').run(req.params.id);
    res.json({ status: 'success' });
  } catch (err) { next(err); }
});

router.get('/:id', (req, res, next) => {
  try {
    const book = bookLibraryService.getBookById(req.params.id, req.user?.id || 0);
    if (!book) return res.status(404).json({ status: 'error', message: 'Book not found' });
    res.json({ status: 'success', data: book });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/progress', (req, res, next) => {
  try {
    const progress = bookLibraryService.getBookProgress(req.params.id, req.user?.id || 0);
    res.json({ status: 'success', data: progress });
  } catch (err) {
    next(err);
  }
});

router.put('/:id/progress', (req, res, next) => {
  try {
    const progress = bookLibraryService.upsertBookProgress(Number(req.params.id), req.user?.id || 0, req.body);
    res.json({ status: 'success', data: progress });
  } catch (err) {
    if (err.message === 'file_id is required' || err.message === 'Book file not found') {
      return res.status(400).json({ status: 'error', message: err.message });
    }
    next(err);
  }
});

router.delete('/:id/progress', (req, res, next) => {
  try {
    const mediaKind = req.query.mediaKind || req.body?.media_kind || null;
    const progress = bookLibraryService.resetBookProgress(Number(req.params.id), req.user?.id || 0, mediaKind);
    res.json({ status: 'success', data: progress });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', (req, res, next) => {
  try {
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id);
    if (!book) return res.status(404).json({ status: 'error', message: 'Book not found' });
    const monitored = req.body.monitored !== undefined ? (req.body.monitored ? 1 : 0) : book.monitored;
    const bookType = req.body.book_type || book.book_type;
    db.prepare('UPDATE books SET monitored = ?, book_type = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(monitored, bookType, book.id);
    res.json({ status: 'success', data: bookLibraryService.getBookById(book.id) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/finished', (req, res, next) => {
  try {
    const book = db.prepare('SELECT id, finished FROM books WHERE id = ?').get(req.params.id);
    if (!book) return res.status(404).json({ status: 'error', message: 'Book not found' });
    const nextVal = req.body.finished !== undefined ? (req.body.finished ? 1 : 0) : (book.finished ? 0 : 1);
    db.prepare('UPDATE books SET finished = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(nextVal, book.id);
    res.json({ status: 'success', data: { finished: nextVal } });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', (req, res, next) => {
  try {
    const deleteFiles = req.query.deleteFiles === 'true';
    const ok = bookLibraryService.deleteBook(req.params.id, deleteFiles);
    if (!ok) return res.status(404).json({ status: 'error', message: 'Book not found' });
    try { require('./system').invalidateStatsCache(); } catch { /* ignore */ }
    res.json({ status: 'success', message: 'Book removed' });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/cover', async (req, res) => {
  try {
    const book = db.prepare('SELECT id, cover_url FROM books WHERE id = ?').get(req.params.id);
    if (!book) return res.status(404).end();
    let cachePath = bookLibraryService.bookCoverCachePath(book.id);
    if (!fs.existsSync(cachePath)) {
      cachePath = await bookLibraryService.resolveAndCacheBookCover(book.id);
    }
    if (cachePath && fs.existsSync(cachePath)) {
      return res.sendFile(cachePath, { headers: { 'Cache-Control': 'public, max-age=604800, immutable' } });
    }
    res.status(404).end();
  } catch {
    res.status(404).end();
  }
});

router.get('/:id/search', async (req, res, next) => {
  try {
    const book = bookLibraryService.getBookById(req.params.id);
    if (!book) return res.status(404).json({ status: 'error', message: 'Book not found' });
    const customQuery = req.query.q || null;
    const results = await indexerService.searchBooks(
      book.author_name,
      book.title,
      book.book_type || 'ebook',
      true,
      customQuery
    );
    res.json({ status: 'success', data: results });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/grab', async (req, res, next) => {
  try {
    const book = bookLibraryService.getBookById(req.params.id);
    if (!book) return res.status(404).json({ status: 'error', message: 'Book not found' });
    const { downloadUrl, magnetUrl, title, link, torrentUrl } = req.body;
    const torrentUri = link || torrentUrl || downloadUrl || magnetUrl;
    if (!torrentUri) return res.status(400).json({ status: 'error', message: 'Torrent link is required' });

    await downloadClientService.addTorrent(torrentUri, 'books');
    db.prepare("UPDATE books SET status = 'downloading', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(book.id);
    bookLibraryService.recomputeAuthorStatus(book.author_id);
    eventBus.info('Manual grab started', { title: title || book.title, type: 'books' });
    res.json({ status: 'success', message: `Grabbed "${title || book.title}"` });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/import', async (req, res, next) => {
  try {
    const { sourcePath } = req.body;
    if (!sourcePath) return res.status(400).json({ status: 'error', message: 'sourcePath is required' });
    const result = await bookImportService.importBookDownload(req.params.id, sourcePath);
    res.json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
});

router.post('/rename', (req, res, next) => {
  try {
    const result = bookImportService.renameBookFiles(req.body?.bookId ? parseInt(req.body.bookId, 10) : null);
    res.json({ status: 'success', data: result });
  } catch (err) { next(err); }
});

module.exports = router;
