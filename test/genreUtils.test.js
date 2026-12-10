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
