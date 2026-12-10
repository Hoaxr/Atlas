const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const { syncArtistAlbums } = require('../server/services/musicLibraryService');
const { deduplicateAlbumTracks } = require('../server/services/musicScannerService');

test('Music album sync does not auto-add missing discography albums by default', async (t) => {
  const artistRes = db.prepare(
    "INSERT INTO music_artists (name, status, monitored) VALUES ('Test Sync Artist', 'monitored', 1)"
  ).run();
  const artistId = artistRes.lastInsertRowid;

  db.prepare(
    "INSERT INTO music_albums (artist_id, title, status, monitored) VALUES (?, 'Downloaded Album', 'downloaded', 1)"
  ).run(artistId);

  const releaseGroups = [
    { mbid: 'rg-existing-1', title: 'Downloaded Album', releaseDate: '2020-05-01', year: 2020, albumType: 'Album', genres: ['rock', 'pop'] },
    { mbid: 'rg-missing-1', title: 'Missing Studio Album', releaseDate: '2022-09-15', year: 2022, albumType: 'Album', genres: ['dance'] },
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
      assert.deepStrictEqual(JSON.parse(albums[0].genres), ['rock', 'pop']);
    });

    await t.test('syncArtistAlbums inserts missing Album releases only when insertMissing is true', async () => {
      await syncArtistAlbums(artistId, releaseGroups, { insertMissing: true });

      const albums = db.prepare('SELECT * FROM music_albums WHERE artist_id = ? ORDER BY year ASC').all(artistId);
      assert.strictEqual(albums.length, 2);
      assert.strictEqual(albums[1].title, 'Missing Studio Album');
      assert.strictEqual(albums[1].mbid, 'rg-missing-1');
      assert.deepStrictEqual(JSON.parse(albums[1].genres), ['dance']);
    });
  } finally {
    db.prepare('DELETE FROM music_albums WHERE artist_id = ?').run(artistId);
    db.prepare('DELETE FROM music_artists WHERE id = ?').run(artistId);
  }
});

test('deduplicateAlbumTracks keeps highest-quality format when FLAC and MP3 coexist', () => {
  const artistRes = db.prepare(
    "INSERT INTO music_artists (name, status, monitored) VALUES ('Test Dedup Artist', 'monitored', 1)"
  ).run();
  const artistId = artistRes.lastInsertRowid;

  const albumRes = db.prepare(
    "INSERT INTO music_albums (artist_id, title, status, monitored, track_count) VALUES (?, 'Test Dedup Album', 'downloaded', 1, 3)"
  ).run(artistId);
  const albumId = albumRes.lastInsertRowid;

  try {
    db.prepare(`
      INSERT INTO music_tracks (album_id, artist_id, title, track_number, disc_number, file_path, file_size, format, bitrate, status, monitored)
      VALUES
        (?, ?, 'Infinite', 2, 1, '/music/Infinite.mp3', 9150000, 'MP3', 325, 'downloaded', 1),
        (?, ?, 'Infinite', 3, 1, '/music/Infinite.flac', 26090000, 'FLAC', 928, 'downloaded', 1),
        (?, ?, 'Phantom', 4, 1, '/music/Phantom.flac', 58740000, 'FLAC', 1753, 'downloaded', 1)
    `).run(albumId, artistId, albumId, artistId, albumId, artistId);

    deduplicateAlbumTracks(db);

    const remaining = db.prepare('SELECT title, format FROM music_tracks WHERE album_id = ? ORDER BY track_number ASC').all(albumId);
    assert.strictEqual(remaining.length, 2);
    assert.deepStrictEqual(remaining.map(r => ({ title: r.title, format: r.format })), [
      { title: 'Infinite', format: 'FLAC' },
      { title: 'Phantom', format: 'FLAC' },
    ]);

    const album = db.prepare('SELECT track_count FROM music_albums WHERE id = ?').get(albumId);
    assert.strictEqual(album.track_count, 2);
  } finally {
    db.prepare('DELETE FROM music_tracks WHERE album_id = ?').run(albumId);
    db.prepare('DELETE FROM music_albums WHERE id = ?').run(albumId);
    db.prepare('DELETE FROM music_artists WHERE id = ?').run(artistId);
  }
});
