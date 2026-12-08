const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const { syncArtistAlbums } = require('../server/services/musicLibraryService');

test('Music album sync does not auto-add missing discography albums by default', async (t) => {
  const artistRes = db.prepare(
    "INSERT INTO music_artists (name, status, monitored) VALUES ('Test Sync Artist', 'monitored', 1)"
  ).run();
  const artistId = artistRes.lastInsertRowid;

  db.prepare(
    "INSERT INTO music_albums (artist_id, title, status, monitored) VALUES (?, 'Downloaded Album', 'downloaded', 1)"
  ).run(artistId);

  const releaseGroups = [
    { mbid: 'rg-existing-1', title: 'Downloaded Album', releaseDate: '2020-05-01', year: 2020, albumType: 'Album' },
    { mbid: 'rg-missing-1', title: 'Missing Studio Album', releaseDate: '2022-09-15', year: 2022, albumType: 'Album' },
    { mbid: 'rg-single-1', title: 'Missing Single', releaseDate: '2023-01-10', year: 2023, albumType: 'Single' },
  ];

  try {
    await t.test('syncArtistAlbums enriches existing albums without inserting missing ones', async () => {
      await syncArtistAlbums(artistId, releaseGroups);

      const albums = db.prepare('SELECT * FROM music_albums WHERE artist_id = ?').all(artistId);
      assert.strictEqual(albums.length, 1);
      assert.strictEqual(albums[0].title, 'Downloaded Album');
      assert.strictEqual(albums[0].mbid, 'rg-existing-1');
      assert.strictEqual(albums[0].year, 2020);
    });

    await t.test('syncArtistAlbums inserts missing Album releases only when insertMissing is true', async () => {
      await syncArtistAlbums(artistId, releaseGroups, { insertMissing: true });

      const albums = db.prepare('SELECT * FROM music_albums WHERE artist_id = ? ORDER BY year ASC').all(artistId);
      assert.strictEqual(albums.length, 2);
      assert.strictEqual(albums[1].title, 'Missing Studio Album');
      assert.strictEqual(albums[1].mbid, 'rg-missing-1');
    });
  } finally {
    db.prepare('DELETE FROM music_albums WHERE artist_id = ?').run(artistId);
    db.prepare('DELETE FROM music_artists WHERE id = ?').run(artistId);
  }
});
