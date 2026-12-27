const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('node:http');
const express = require('../server/node_modules/express');
const jwt = require('../server/node_modules/jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'audit-test-secret-key';

const db = require('../server/config/database');
const bookLibraryService = require('../server/services/bookLibraryService');
const bookImportService = require('../server/services/bookImportService');
const imageService = require('../server/services/imageService');
const musicLibraryService = require('../server/services/musicLibraryService');
const { recordSubtitleTrack } = require('../server/services/subtitles/index');
const authMiddleware = require('../server/middleware/authMiddleware');
const requireAdmin = require('../server/middleware/requireAdmin');
const tasksRoutes = require('../server/routes/tasks');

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

describe('Full System Audit E2E & Regression Suite', () => {
  it('DB enforces foreign_keys=ON and WAL journal_mode', () => {
    const fk = db.prepare('PRAGMA foreign_keys').get();
    const jm = db.prepare('PRAGMA journal_mode').get();
    assert.equal(fk.foreign_keys, 1);
    assert.equal(String(jm.journal_mode).toLowerCase(), 'wal');
  });

  it('Books E2E: add -> import epub -> import audiobook side-by-side -> progress -> delete individual files', async () => {
    const libRoot = makeTempDir('atlas-audit-books-lib-');
    const dlDir = makeTempDir('atlas-audit-books-dl-');

    const savedBookPaths = db.prepare("SELECT * FROM library_paths WHERE type = 'books'").all();
    db.prepare("DELETE FROM library_paths WHERE type = 'books'").run();
    const insertedPath = db.prepare("INSERT INTO library_paths (path, type) VALUES (?, 'books')").run(libRoot);
    const libPathId = insertedPath.lastInsertRowid;
    const insertedDlPath = db.prepare("INSERT INTO library_paths (path, type) VALUES (?, 'downloads')").run(dlDir);
    const dlPathId = insertedDlPath.lastInsertRowid;

    let book;
    try {
      book = await bookLibraryService.addBook({
        title: 'Audit Side By Side Book',
        authorName: 'Audit Author',
        releaseYear: 2024,
        bookType: 'ebook',
      });
      assert.ok(book.id);
      assert.equal(book.status, 'missing');

      // 1. Import EPUB
      const epubSrc = path.join(dlDir, 'Audit Side By Side Book.epub');
      fs.writeFileSync(epubSrc, 'dummy epub bytes');
      const resEpub = await bookImportService.importBookDownload(book.id, epubSrc);
      assert.equal(resEpub.importedCount, 1);

      // 2. Import M4B audiobook for the same book — must NOT delete the EPUB
      const m4bSrc = path.join(dlDir, 'Audit Side By Side Book.m4b');
      fs.writeFileSync(m4bSrc, 'dummy m4b bytes');
      const resM4b = await bookImportService.importBookDownload(book.id, m4bSrc);
      assert.equal(resM4b.importedCount, 1);

      const fetched = bookLibraryService.getBookById(book.id, 0);
      assert.equal(fetched.status, 'downloaded');
      assert.equal(fetched.files.length, 2);
      const epubRow = fetched.files.find((f) => f.format === 'EPUB');
      const m4bRow = fetched.files.find((f) => f.format === 'M4B');
      assert.ok(epubRow && fs.existsSync(epubRow.file_path), 'EPUB file should remain on disk');
      assert.ok(m4bRow && fs.existsSync(m4bRow.file_path), 'M4B file should exist on disk');

      const allBooks = bookLibraryService.getBooks(0);
      const listEntry = allBooks.find((b) => b.id === book.id);
      assert.equal(listEntry.has_ebook, 1);
      assert.equal(listEntry.has_audiobook, 1);

      // 3. Save reading & audiobook progress
      bookLibraryService.upsertBookProgress(book.id, 0, {
        file_id: epubRow.id,
        media_kind: 'ebook',
        chapter_index: 2,
        total_chapters: 10,
        scroll_percent: 0.5,
        progress_percent: 25,
      });
      bookLibraryService.upsertBookProgress(book.id, 0, {
        file_id: m4bRow.id,
        media_kind: 'audiobook',
        position_seconds: 54,
        duration_seconds: 30000,
        progress_percent: 0.18,
      });
      const afterProg = bookLibraryService.getBookById(book.id, 0);
      assert.equal(afterProg.progress.ebook.progress_percent, 25);
      assert.equal(afterProg.progress.audiobook.position_seconds, 54);

      // 4. Delete EPUB file only — M4B and book status remain
      const afterDeleteEpub = bookLibraryService.deleteBookFile(epubRow.id, true, 0);
      assert.equal(fs.existsSync(epubRow.file_path), false);
      assert.equal(fs.existsSync(m4bRow.file_path), true);
      assert.equal(afterDeleteEpub.files.length, 1);
      assert.equal(afterDeleteEpub.status, 'downloaded');

      // 5. Delete remaining M4B file — book status reverts to missing
      const afterDeleteM4b = bookLibraryService.deleteBookFile(m4bRow.id, true, 0);
      assert.equal(afterDeleteM4b.files.length, 0);
      assert.equal(afterDeleteM4b.status, 'missing');
    } finally {
      if (book?.author_id) {
        bookLibraryService.deleteAuthor(book.author_id, true);
      }
      db.prepare('DELETE FROM library_paths WHERE id = ?').run(dlPathId);
      db.prepare('DELETE FROM library_paths WHERE id = ?').run(libPathId);
      const restorePath = db.prepare("INSERT INTO library_paths (id, path, type) VALUES (?, ?, 'books')");
      for (const p of savedBookPaths) restorePath.run(p.id, p.path);
    }
  });

  it('Music Cover Detection ignores spectrogram and track-numbered PNGs', () => {
    const albumDir = makeTempDir('atlas-audit-album-');
    fs.writeFileSync(path.join(albumDir, '01. Bring Da Ruckus.png'), 'fake spek');
    fs.writeFileSync(path.join(albumDir, 'spek.png'), 'fake spek');
    fs.writeFileSync(path.join(albumDir, 'spectrum.jpg'), 'fake spectrum');
    fs.writeFileSync(path.join(albumDir, 'aucdtect.png'), 'fake log');
    fs.writeFileSync(path.join(albumDir, 'poster_back.jpg'), 'back cover');

    assert.equal(imageService.findAlbumFolderCover(albumDir), null);

    const validCover = path.join(albumDir, 'comeback.jpg');
    fs.writeFileSync(validCover, 'valid cover');
    assert.equal(imageService.findAlbumFolderCover(albumDir), validCover);

    const realCover = path.join(albumDir, 'cover.jpg');
    fs.writeFileSync(realCover, 'real cover');
    assert.equal(imageService.findAlbumFolderCover(albumDir), realCover);
  });

  it('Music folder names normalize long whitespace runs without regular-expression backtracking', () => {
    assert.equal(musicLibraryService.sanitizeName(`Artist${'\t'.repeat(10000)} Name...`), 'Artist Name');
  });

  it('Subtitles: recordSubtitleTrack resets sync_status to unknown on replacement', () => {
    const tmpDir = makeTempDir('atlas-audit-subs-');
    const subPath = path.join(tmpDir, 'AuditMovie.en.srt');
    const subContent = '1\n00:00:01,000 --> 00:00:03,000\nHello world\n';
    fs.writeFileSync(subPath, subContent);

    const mediaId = 999888777;
    try {
      recordSubtitleTrack({
        mediaType: 'movie',
        mediaId,
        filePath: subPath,
        langCode: 'en',
        trackType: 'downloaded',
        provider: 'opensubtitles',
      });
      db.prepare(`
        UPDATE subtitle_tracks
        SET sync_status = 'desynced', sync_offset = 4.5, sync_drift = 1.02, sync_details = 'old desync'
        WHERE media_type = 'movie' AND media_id = ? AND filename = ?
      `).run(mediaId, 'AuditMovie.en.srt');

      // Re-download replacement subtitle
      fs.writeFileSync(subPath, `${subContent}\n2\n00:00:04,000 --> 00:00:06,000\nFixed line\n`);
      recordSubtitleTrack({
        mediaType: 'movie',
        mediaId,
        filePath: subPath,
        langCode: 'en',
        trackType: 'downloaded',
        provider: 'opensubtitles',
      });

      const row = db.prepare(`
        SELECT sync_status, sync_offset, sync_drift, sync_details
        FROM subtitle_tracks
        WHERE media_type = 'movie' AND media_id = ? AND filename = ?
      `).get(mediaId, 'AuditMovie.en.srt');
      assert.equal(row.sync_status, 'unknown');
      assert.equal(row.sync_offset, null);
      assert.equal(row.sync_drift, null);
      assert.equal(row.sync_details, null);
    } finally {
      db.prepare('DELETE FROM subtitle_tracks WHERE media_type = ? AND media_id = ?').run('movie', mediaId);
    }
  });

  it('Automation: datetime(next_search_at) <= datetime(now) matches same-day ISO timestamps', () => {
    const twoHoursAgoIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const row = db.prepare(`SELECT datetime(?) <= datetime('now') AS due`).get(twoHoursAgoIso);
    assert.equal(row.due, 1);

    const twoHoursAheadIso = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    const futureRow = db.prepare(`SELECT datetime(?) <= datetime('now') AS due`).get(twoHoursAheadIso);
    assert.equal(futureRow.due, 0);
  });

  it('Security & Tasks: invalidateUserCache handles string IDs and unknown tasks return 404', async () => {
    const uname = `audit_user_${Date.now()}`;
    const info = db.prepare("INSERT INTO users (username, password, role, jwt_version) VALUES (?, 'hash', 'user', 1)").run(uname);
    const uid = info.lastInsertRowid;

    try {
      const token = jwt.sign({ id: uid, role: 'user', jwt_version: 1 }, process.env.JWT_SECRET);
      const app = express();
      app.use(express.json());
      app.get('/whoami', authMiddleware, (req, res) => res.json({ id: req.user.id }));
      app.use('/api/tasks', authMiddleware, requireAdmin, tasksRoutes);

      const server = http.createServer(app);
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();

      try {
        // Populate _userCache
        const r1 = await fetch(`http://127.0.0.1:${port}/whoami`, { headers: { Authorization: `Bearer ${token}` } });
        assert.equal(r1.status, 200);

        // Bump jwt_version and invalidate using string ID (simulating req.params.id)
        db.prepare('UPDATE users SET jwt_version = 2 WHERE id = ?').run(uid);
        authMiddleware.invalidateUserCache(String(uid));

        const r2 = await fetch(`http://127.0.0.1:${port}/whoami`, { headers: { Authorization: `Bearer ${token}` } });
        assert.equal(r2.status, 401);

        // Unknown task should return 404
        const adminInfo = db.prepare("SELECT id, jwt_version FROM users WHERE role = 'admin' LIMIT 1").get();
        if (adminInfo) {
          const adminToken = jwt.sign({ id: adminInfo.id, role: 'admin', jwt_version: adminInfo.jwt_version || 1 }, process.env.JWT_SECRET);
          const rTask = await fetch(`http://127.0.0.1:${port}/api/tasks/nonexistent_task_audit/run`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${adminToken}` },
          });
          assert.equal(rTask.status, 404);
        }
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    } finally {
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
      authMiddleware.invalidateUserCache(uid);
    }
  });
});
