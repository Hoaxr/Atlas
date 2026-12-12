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
