const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const axios = require('../server/node_modules/axios');
const db = require('../server/config/database');
const { syncArtistAlbums, refreshArtist } = require('../server/services/musicLibraryService');
const { deduplicateAlbumTracks } = require('../server/services/musicScannerService');
const musicMetadataService = require('../server/services/musicMetadataService');

const makeWavBuffer = (sampleRate = 8000, sampleCount = 800) => {
  const dataSize = sampleCount * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
};

test('refreshArtist scans the artist folder and links downloaded tracks to albums', async (t) => {
  if (spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status !== 0) {
    return t.skip('ffprobe not available');
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-music-refresh-'));
  const artistDir = path.join(tmpRoot, 'Test Refresh Artist');
  const albumDir = path.join(artistDir, 'Test Album (2020)');
  fs.mkdirSync(albumDir, { recursive: true });
  fs.writeFileSync(path.join(albumDir, '01 - Test Song.wav'), makeWavBuffer());

  const libraryPathRow = db.prepare("INSERT INTO library_paths (type, path) VALUES ('music', ?)").run(tmpRoot);
  const originalGetArtistById = musicMetadataService.getArtistById;
  const originalGetArtistImageUrl = musicMetadataService.getArtistImageUrl;
  let artistId = null;

  try {
    artistId = db.prepare(
      "INSERT INTO music_artists (mbid, name, status, monitored, folder_path) VALUES ('test-refresh-artist-mbid', 'Test Refresh Artist', 'monitored', 1, ?)"
    ).run(artistDir).lastInsertRowid;
    const albumId = db.prepare(
      "INSERT INTO music_albums (artist_id, title, year, status, monitored) VALUES (?, 'Test Album', 2020, 'monitored', 1)"
    ).run(artistId).lastInsertRowid;

    musicMetadataService.getArtistById = async () => ({
      mbid: 'test-refresh-artist-mbid',
      name: 'Test Refresh Artist',
      overview: '',
      genres: [],
      rating: 0,
      releaseGroups: [
        {
          mbid: 'test-refresh-rg',
          title: 'Test Album',
          releaseDate: '2020-01-01',
          year: 2020,
          albumType: 'Album',
          genres: [],
        },
        {
          mbid: 'test-refresh-missing-rg',
          title: 'Missing Studio Album',
          releaseDate: '2022-01-01',
          year: 2022,
          albumType: 'Album',
          genres: [],
        },
      ],
    });
    musicMetadataService.getArtistImageUrl = async () => null;

    await refreshArtist(artistId);

    const tracks = db.prepare('SELECT * FROM music_tracks WHERE album_id = ?').all(albumId);
    assert.strictEqual(tracks.length, 1);
    assert.strictEqual(tracks[0].file_path, path.join(albumDir, '01 - Test Song.wav'));
    assert.strictEqual(tracks[0].status, 'downloaded');

    const album = db.prepare('SELECT status, folder_path, track_count FROM music_albums WHERE id = ?').get(albumId);
    assert.strictEqual(album.status, 'downloaded');
    assert.strictEqual(album.folder_path, albumDir);
    assert.strictEqual(album.track_count, 1);

    const albums = db.prepare('SELECT title FROM music_albums WHERE artist_id = ?').all(artistId);
    assert.deepStrictEqual(albums.map(a => a.title), ['Test Album'], 'refresh must not auto-add missing discography albums');
  } finally {
    musicMetadataService.getArtistById = originalGetArtistById;
    musicMetadataService.getArtistImageUrl = originalGetArtistImageUrl;
    if (artistId) {
      db.prepare('DELETE FROM music_tracks WHERE artist_id = ?').run(artistId);
      db.prepare('DELETE FROM music_albums WHERE artist_id = ?').run(artistId);
      db.prepare('DELETE FROM music_artists WHERE id = ?').run(artistId);
    }
    db.prepare('DELETE FROM library_paths WHERE id = ?').run(libraryPathRow.lastInsertRowid);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('getAlbumCoverUrl does not cache transient Cover Art Archive failures', async () => {
  const originalGet = axios.get;
  const mbid = '11111111-2222-3333-4444-555555555555';
  let calls = 0;
  axios.get = async () => {
    calls++;
    if (calls === 1) {
      const err = new Error('server error');
      err.response = { status: 500 };
      throw err;
    }
    return { data: { images: [{ front: true, thumbnails: { '500': 'https://example.com/cover.jpg' } }] } };
  };
  try {
    const first = await musicMetadataService.getAlbumCoverUrl(mbid);
    assert.strictEqual(first, null);
    const second = await musicMetadataService.getAlbumCoverUrl(mbid);
    assert.strictEqual(second, 'https://example.com/cover.jpg');
    assert.strictEqual(calls, 2);
  } finally {
    axios.get = originalGet;
    musicMetadataService.clearCache(mbid);
  }
});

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
