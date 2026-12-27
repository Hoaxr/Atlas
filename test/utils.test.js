// ── genreUtils.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');

test('genre filters handle stored arrays and case-insensitive multi-select matches', async () => {
  const {
    addArtistGenreFallback,
    collectGenreNames,
    matchesAnyGenre,
    standardizeBookGenres,
    standardizeMusicGenres,
  } = await import('../client/src/lib/genreUtils.js');

  assert.deepEqual(collectGenreNames([
    { genres: '["Rap", "Dance"]' },
    { genres: ['rap', 'Rock'] },
    { genres: 'Horror' },
  ]), ['Dance', 'Horror', 'Rap', 'Rock']);

  assert.equal(matchesAnyGenre('["Thriller", "Horror"]', new Set(['horror'])), true);
  assert.equal(matchesAnyGenre(['Rap'], new Set(['dance', 'rock'])), false);
  assert.equal(matchesAnyGenre([], new Set()), true);

  const albums = addArtistGenreFallback(
    [{ artist_id: 1, genres: '[]' }, { artist_id: 1, genres: '["Indie"]' }],
    [{ id: 1, genres: '["Rap", "Dance"]' }]
  );
  assert.deepEqual(albums.map((album) => album.genres), [['Rap', 'Dance'], ['Indie']]);

  assert.deepEqual(collectGenreNames([
    { genres: ['industrial', 'industrial metal', 'metal', 'neue deutsche härte', 'progressive metal', 'Rap', 'rock'] },
  ], standardizeMusicGenres), ['Electronic', 'Metal', 'Rap', 'Rock']);
  assert.deepEqual(standardizeBookGenres(['Thrillers (Fiction)', 'Horror fiction', 'Mystery and detective stories']), [
    'Thriller',
    'Horror',
    'Mystery',
  ]);
  assert.equal(matchesAnyGenre(['Progressive Metal'], new Set(['metal']), standardizeMusicGenres), true);
});
})();

// ── trailerEmbed.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('../server/node_modules/express');
const trailerRouter = require('../server/routes/trailer');

test('Trailer embed wrapper route', async (t) => {
  const app = express();
  app.use('/api/trailer', trailerRouter);
  const server = app.listen(0);
  const port = server.address().port;

  t.after(() => server.close());

  await t.test('rejects invalid video ids', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trailer/embed/%3Cscript%3E`);
    assert.strictEqual(res.status, 400);
  });

  await t.test('serves a YouTube embed wrapper with a valid referrer policy and framing headers', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trailer/embed/dQw4w9WgXcQ`);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    assert.strictEqual(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.strictEqual(res.headers.get('x-frame-options'), null);
    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /frame-src https:\/\/www\.youtube\.com/);
    assert.doesNotMatch(csp, /frame-ancestors/);

    const html = await res.text();
    assert.match(html, /https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?autoplay=1/);
    assert.match(html, /playsinline=1/);
  });
});
})();

// ── expressRouting.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('../server/node_modules/express');

test('Express 5 Wildcard & Splat Routing Verification', async (t) => {
  await t.test('Express 5 accepts {/*splat} syntax without path-to-regexp errors', () => {
    const app = express();

    // In Express 5 / path-to-regexp v8, wildcards use {/*splat} or {*path}
    assert.doesNotThrow(() => {
      app.get('{/*splat}', (req, res) => {
        res.status(200).send('SPA fallback');
      });
    });
  });

  await t.test('Express 5 app accurately dispatches route handlers', async () => {
    const app = express();
    app.get('/api/health', (req, res) => {
      res.json({ status: 'ok', version: 5 });
    });

    const server = app.listen(0);
    const port = server.address().port;

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.strictEqual(response.status, 200);
      const json = await response.json();
      assert.strictEqual(json.status, 'ok');
      assert.strictEqual(json.version, 5);
    } finally {
      server.close();
    }
  });
});
})();

// ── namingDetection.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  inferMovieFormat,
  inferTvFormats,
  inferMusicFormats,
  inferBookFormats,
} = require('../server/services/namingDetectionService');

test('inferMovieFormat detects dash, parentheses, and quality patterns', () => {
  assert.equal(
    inferMovieFormat([
      { title: 'Dune', year: 2021, file_path: '/movies/Dune - 2021.mkv' },
      { title: 'Arrival', year: 2016, file_path: '/movies/Arrival - 2016.mkv' },
    ]),
    '{Movie Title} - {Release Year}'
  );

  assert.equal(
    inferMovieFormat([
      { title: 'Dune', year: 2021, file_path: '/movies/Dune (2021) [1080p].mkv' },
    ]),
    '{Movie Title} ({Release Year}) [{Quality Title}]'
  );
});

test('inferTvFormats detects series folder year and episode separator style', () => {
  const result = inferTvFormats([
    {
      show_title: 'Severance',
      show_year: 2022,
      folder_path: '/tv/Severance (2022)',
      file_path: '/tv/Severance (2022)/Season 01/Severance - S01E01 - Good News About Hell.mkv',
    },
  ]);

  assert.equal(result.seriesFolderFormat, '{Show Title} ({Release Year})');
  assert.equal(result.standardEpisodeFormat, '{Show Title} - S{Season}E{Episode} - {Episode Title}');
});

test('inferMusicFormats detects album year and track numbering style', () => {
  const result = inferMusicFormats([
    {
      artist_name: 'Radiohead',
      album_title: 'In Rainbows',
      release_year: 2007,
      file_path: '/music/Radiohead/2007 - In Rainbows/01. 15 Step.flac',
    },
  ]);

  assert.equal(result.musicArtistFolderFormat, '{Artist Name}');
  assert.equal(result.musicAlbumFolderFormat, '{Year} - {Album Title}');
  assert.equal(result.musicTrackFileFormat, '{TrackNumber:00}. {Track Title}');
});

test('inferBookFormats detects book folder year and author prefix', () => {
  const result = inferBookFormats([
    {
      author_name: 'Brandon Sanderson',
      book_title: 'The Way of Kings',
      release_year: 2010,
      file_path: '/books/Brandon Sanderson/The Way of Kings (2010)/Brandon Sanderson - The Way of Kings.epub',
    },
  ]);

  assert.equal(result.bookAuthorFolderFormat, '{Author Name}');
  assert.equal(result.bookFolderFormat, '{Book Title} ({Year})');
  assert.equal(result.bookFileFormat, '{Author Name} - {Book Title}');
});
})();
