const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const db = require('../server/config/database');
const bookMetadataService = require('../server/services/bookMetadataService');
const bookLibraryService = require('../server/services/bookLibraryService');
const bookImportService = require('../server/services/bookImportService');
const indexerService = require('../server/services/indexerService');

test('Books Library & Metadata Suite', async (t) => {
  await t.test('Migration 61 creates book_authors, books, and book_files tables with cascade delete', () => {
    const tables = db.prepare(`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('book_authors', 'books', 'book_files')
    `).all().map((r) => r.name);

    assert.ok(tables.includes('book_authors'));
    assert.ok(tables.includes('books'));
    assert.ok(tables.includes('book_files'));

    const authorRes = db.prepare("INSERT INTO book_authors (olid, name) VALUES ('OL_TEST_A1', 'Test Author')").run();
    const bookRes = db.prepare("INSERT INTO books (author_id, olid, title) VALUES (?, 'OL_TEST_W1', 'Test Book')").run(authorRes.lastInsertRowid);
    db.prepare("INSERT INTO book_files (book_id, author_id, file_path, format, media_kind) VALUES (?, ?, '/tmp/test.epub', 'EPUB', 'ebook')").run(bookRes.lastInsertRowid, authorRes.lastInsertRowid);

    db.prepare('DELETE FROM book_authors WHERE id = ?').run(authorRes.lastInsertRowid);
    const remainingBook = db.prepare('SELECT id FROM books WHERE id = ?').get(bookRes.lastInsertRowid);
    const remainingFiles = db.prepare('SELECT id FROM book_files WHERE book_id = ?').all(bookRes.lastInsertRowid);
    assert.strictEqual(remainingBook, undefined);
    assert.strictEqual(remainingFiles.length, 0);
  });

  await t.test('bookMetadataService normalizes OLIDs and builds Open Library cover URLs', () => {
    assert.strictEqual(bookMetadataService.normalizeOlid('/authors/OL23919A'), 'OL23919A');
    assert.strictEqual(bookMetadataService.normalizeOlid('/works/OL45804W'), 'OL45804W');
    assert.strictEqual(bookMetadataService.coverFromId(12345, 'L'), 'https://covers.openlibrary.org/b/id/12345-L.jpg');
    assert.strictEqual(bookMetadataService.authorImageFromId('/authors/OL23919A', 'L'), 'https://covers.openlibrary.org/a/olid/OL23919A-L.jpg');
  });

  await t.test('bookLibraryService resolves and persists an exact author image match', async () => {
    const authorName = `Atlas Image Test ${Date.now()}`;
    const imageUrl = 'https://covers.openlibrary.org/a/olid/OL_TEST_IMAGE_A1-L.jpg';
    const authorId = db.prepare('INSERT INTO book_authors (name) VALUES (?)').run(authorName).lastInsertRowid;
    const originalSearchAuthors = bookMetadataService.searchAuthors;

    try {
      bookMetadataService.searchAuthors = async () => [
        { name: `${authorName} Other`, image_url: 'https://example.test/wrong.jpg' },
        { name: authorName, image_url: imageUrl },
      ];
      const resolvedUrl = await bookLibraryService.resolveAuthorImageUrl({
        id: authorId,
        name: authorName,
        olid: null,
        image_url: null,
      });

      assert.strictEqual(resolvedUrl, imageUrl);
      assert.strictEqual(db.prepare('SELECT image_url FROM book_authors WHERE id = ?').get(authorId).image_url, imageUrl);
    } finally {
      bookMetadataService.searchAuthors = originalSearchAuthors;
      db.prepare('DELETE FROM book_authors WHERE id = ?').run(authorId);
    }
  });

  await t.test('bookImportService classifies eBook and Audiobook extensions accurately', () => {
    assert.strictEqual(bookImportService.classifyBookFile('/books/Dune.epub'), 'ebook');
    assert.strictEqual(bookImportService.classifyBookFile('/books/Dune.pdf'), 'ebook');
    assert.strictEqual(bookImportService.classifyBookFile('/books/Dune.m4b'), 'audiobook');
    assert.strictEqual(bookImportService.classifyBookFile('/books/Part1.mp3'), 'audiobook');
    assert.strictEqual(bookImportService.classifyBookFile('/movies/Dune.mkv'), null);
    assert.strictEqual(bookImportService.isBookFile('/books/Dune.azw3'), true);
    assert.strictEqual(bookImportService.isBookFile('/downloads/setup.exe'), false);
  });

  await t.test('bookImportService rejects imports with too many supported files', (t) => {
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-book-import-limit-'));
    t.after(() => fs.rmSync(sourceDir, { recursive: true, force: true }));
    for (const name of ['one.epub', 'two.epub', 'three.epub']) {
      fs.writeFileSync(path.join(sourceDir, name), 'book');
    }

    assert.throws(
      () => bookImportService.collectBookFiles(sourceDir, 2),
      /more than 2 supported files/
    );
    assert.equal(bookImportService.collectBookFiles(sourceDir, 3).length, 3);
  });

  await t.test('bookLibraryService rejects recycle-bin path segments', () => {
    assert.equal(
      bookLibraryService.isUsableBookPath('/books/@Recycle.Bin/Novel', ['/books']),
      false
    );
    assert.equal(
      bookLibraryService.isUsableBookPath('/books/.trash-123/Novel', ['/books']),
      false
    );
    assert.equal(
      bookLibraryService.isUsableBookPath('/books/Novel', ['/books']),
      true
    );
  });

  await t.test('indexerService allows book categories (7000-7999) while blocking software-only (4000)', () => {
    assert.strictEqual(indexerService.isMaliciousOrFakeRelease('Dune EPUB', [{ id: 7020 }]), false);
    assert.strictEqual(indexerService.isMaliciousOrFakeRelease('Some App', [{ id: 4000 }]), true);
  });
});
