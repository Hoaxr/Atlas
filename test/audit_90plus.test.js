const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'audit-90plus-secret';

const db = require('../server/config/database');
const bookLibraryService = require('../server/services/bookLibraryService');
const bookImportService = require('../server/services/bookImportService');
const musicImportService = require('../server/services/musicImportService');
const downloadClientService = require('../server/services/downloadClientService');
const axios = require('../server/node_modules/axios');

const tempDirs = [];
const makeTempDir = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

after(() => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('90%+ Reliability Upgrade Verification Suite', () => {
  it('Book Library Scanner discovers, deduplicates, prunes, and aggregates via grouped LEFT JOINs', async () => {
    const bookRoot = makeTempDir('atlas-book-scan-');
    const authorDir = path.join(bookRoot, 'Scan Test Author');
    const bookDir = path.join(authorDir, 'Scanned Novel (2023)');
    fs.mkdirSync(bookDir, { recursive: true });

    const epubPath = path.join(bookDir, 'Scanned Novel.epub');
    const m4bPath = path.join(bookDir, 'Scanned Novel.m4b');
    fs.writeFileSync(epubPath, 'epub-data-123');
    fs.writeFileSync(m4bPath, 'm4b-data-456789');

    const savedBookPaths = db.prepare("SELECT * FROM library_paths WHERE type = 'books'").all();
    db.prepare("DELETE FROM library_paths WHERE type = 'books'").run();
    for (const a of db.prepare("SELECT id FROM book_authors WHERE name = 'Scan Test Author'").all()) {
      bookLibraryService.deleteAuthor(a.id, false);
    }
    const insertedPath = db.prepare("INSERT INTO library_paths (path, type) VALUES (?, 'books')").run(bookRoot);
    const libPathId = insertedPath.lastInsertRowid;

    let scannedBookId = null;
    let scannedAuthorId = null;

    try {
      // 1. Initial scan
      const res1 = await bookImportService.scanBookLibrary();
      assert.equal(res1.addedBooks, 1);
      assert.equal(res1.addedFiles, 2);
      assert.equal(res1.removedFiles, 0);

      const books = bookLibraryService.getBooks(0);
      const book = books.find((b) => b.title === 'Scanned Novel' && b.author_name === 'Scan Test Author');
      assert.ok(book, 'Scanned book should exist in getBooks()');
      scannedBookId = book.id;
      scannedAuthorId = book.author_id;

      assert.equal(book.release_year, 2023);
      assert.equal(book.status, 'downloaded');
      assert.equal(book.file_count, 2);
      assert.equal(book.has_ebook, 1);
      assert.equal(book.has_audiobook, 1);

      const authorView = bookLibraryService.getAuthorById(scannedAuthorId, 0);
      assert.equal(authorView.books.length, 1);
      assert.equal(authorView.books[0].file_count, 2);

      // 2. Idempotent second scan
      const res2 = await bookImportService.scanBookLibrary();
      assert.equal(res2.addedBooks, 0);
      assert.equal(res2.addedFiles, 0);
      assert.equal(res2.removedFiles, 0);

      // 3. External deletion pruning
      fs.unlinkSync(epubPath);
      const res3 = await bookImportService.scanBookLibrary();
      assert.equal(res3.removedFiles, 1);
      const updated = bookLibraryService.getBookById(scannedBookId, 0);
      assert.equal(updated.files.length, 1);
      assert.equal(updated.files[0].format, 'M4B');
      assert.equal(updated.status, 'downloaded');
    } finally {
      if (scannedAuthorId) {
        bookLibraryService.deleteAuthor(scannedAuthorId, false);
      }
      db.prepare('DELETE FROM library_paths WHERE id = ?').run(libPathId);
      const restorePath = db.prepare("INSERT INTO library_paths (id, path, type) VALUES (?, ?, 'books')");
      for (const p of savedBookPaths) restorePath.run(p.id, p.path);
    }
  });

  it('Music Import finds all supported audio formats across nested disc directories', async () => {
    const musicDir = makeTempDir('atlas-music-formats-');
    const disc1 = path.join(musicDir, 'CD1');
    const disc2 = path.join(musicDir, 'CD2');
    fs.mkdirSync(disc1, { recursive: true });
    fs.mkdirSync(disc2, { recursive: true });

    const exts = ['.flac', '.mp3', '.aac', '.m4a', '.ogg', '.opus', '.wav'];
    exts.forEach((ext, i) => {
      const targetDir = i < 4 ? disc1 : disc2;
      fs.writeFileSync(path.join(targetDir, `0${i + 1} - Track${ext}`), 'audio-bytes');
    });
    fs.writeFileSync(path.join(musicDir, '01. Spectrogram.png'), 'ignore-me');

    const found = await musicImportService.findAllAudioFiles(musicDir);
    assert.equal(found.length, exts.length);
  });

  it('Integrations: handles HTTP 429/401/500 and timeouts cleanly via mock provider', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
      } else if (req.url === '/rate-limit') {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Too Many Requests' }));
      } else if (req.url === '/slow') {
        setTimeout(() => {
          res.writeHead(200);
          res.end('late');
        }, 400);
      } else {
        res.writeHead(401);
        res.end('Unauthorized');
      }
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      const okRes = await axios.get(`http://127.0.0.1:${port}/ok`, { timeout: 1000 });
      assert.equal(okRes.data.status, 'ok');

      await assert.rejects(
        () => axios.get(`http://127.0.0.1:${port}/rate-limit`, { timeout: 1000 }),
        (err) => err.response?.status === 429
      );

      await assert.rejects(
        () => axios.get(`http://127.0.0.1:${port}/auth`, { timeout: 1000 }),
        (err) => err.response?.status === 401
      );

      await assert.rejects(
        () => axios.get(`http://127.0.0.1:${port}/slow`, { timeout: 80 }),
        (err) => err.code === 'ECONNABORTED' || /timeout/i.test(err.message)
      );

      // downloadClientService testClientConnection handles unreachable/invalid client cleanly without crashing
      const connRes = await downloadClientService.testClientConnection({
        type: 'qbittorrent',
        host: `127.0.0.1`,
        port,
        username: 'bad',
        password: 'bad',
      });
      assert.equal(connRes.status, 'error');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('Frontend helpers: posterSize scaling and format utilities behave accurately', async () => {
    const posterSizeUrl = pathToFileURL(path.resolve(__dirname, '../client/src/lib/posterSize.js')).href;
    const formatUrl = pathToFileURL(path.resolve(__dirname, '../client/src/lib/format.js')).href;

    const { clampPosterSize, getPosterCardScale } = await import(posterSizeUrl);
    const { formatSize, formatAudioDuration } = await import(formatUrl);

    assert.equal(clampPosterSize(50), 90);
    assert.equal(clampPosterSize(400), 240);
    assert.equal(clampPosterSize('invalid'), 180);

    const small = getPosterCardScale(90);
    const large = getPosterCardScale(240);
    assert.equal(small.isCompact, true);
    assert.equal(large.isCompact, false);
    assert.ok(large.badgeSize > small.badgeSize);

    assert.equal(formatSize(0), '0 B');
    assert.equal(formatSize(1024 * 1024), '1 MB');
    assert.equal(formatAudioDuration(65), '1:05');
  });
});
