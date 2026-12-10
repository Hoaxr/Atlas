const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const axios = require('../server/node_modules/axios');

const db = require('../server/config/database');
const {
  decodeSubtitleBuffer,
  parseSubtitles,
  validateSubtitleContent,
  isBitmapSubtitleBuffer,
  detectSubtitleFormat
} = require('../server/services/subtitles/parser');
const { scoreSubtitleCandidate } = require('../server/services/subtitles/providers/shared');
const subsource = require('../server/services/subtitles/providers/subsource');
const openSubtitles = require('../server/services/subtitles/providers/openSubtitles');
const subtitleService = require('../server/services/subtitles');
const { isSubtitleFile, isBitmapSubtitleExt } = require('../server/utils/fileUtils');
const { normalizeLanguageCode, parseSubtitleMetadata } = require('../server/utils/languages');

test('Subtitle Format Support, Encoding & Validation Suite', async (t) => {
  await t.test('recognises all text and bitmap subtitle extensions', () => {
    for (const ext of ['.srt', '.vtt', '.ass', '.ssa', '.sub', '.idx', '.sup', '.ttml', '.dfxp', '.xml', '.smi']) {
      assert.strictEqual(isSubtitleFile(`movie.en${ext}`), true, `Expected ${ext} to be recognised`);
    }
    assert.strictEqual(isBitmapSubtitleExt('movie.en.sup'), true);
    assert.strictEqual(isBitmapSubtitleExt('movie.en.idx'), true);
    assert.strictEqual(isBitmapSubtitleExt('movie.en.srt'), false);
  });

  await t.test('parses TTML / XML subtitles with millisecond and second timings', () => {
    const ttml = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml">
  <body><div>
    <p begin="00:00:05.500" end="00:00:08.750">Hello &amp; welcome!<br/>Line two.</p>
    <p begin="10.25s" dur="2.5s">Second cue</p>
    <p begin="13s" dur="2s">&lt;script&gt;alert(1)&lt;/script&gt;</p>
    <p begin="16s" dur="2s">&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;</p>
  </div></body>
</tt>`;
    const parsed = parseSubtitles(ttml);
    assert.strictEqual(parsed.format, 'ttml');
    assert.strictEqual(parsed.cues.length, 4);
    assert.strictEqual(parsed.cues[0].startMs, 5500);
    assert.strictEqual(parsed.cues[0].endMs, 8750);
    assert.strictEqual(parsed.cues[0].text, 'Hello & welcome!\nLine two.');
    assert.strictEqual(parsed.cues[1].startMs, 10250);
    assert.strictEqual(parsed.cues[1].endMs, 12750);
    assert.strictEqual(parsed.cues[2].text, 'alert(1)');
    assert.strictEqual(parsed.cues[3].text, '&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;');
  });

  await t.test('parses MicroDVD (.sub) frame-based subtitles', () => {
    const microdvd = `{1}{1}25.000
{25}{100}First line|Second line
{150}{225}{y:i}Italic line`;
    const parsed = parseSubtitles(microdvd, { fps: 25 });
    assert.strictEqual(parsed.format, 'sub');
    assert.strictEqual(parsed.cues.length, 2);
    assert.strictEqual(parsed.cues[0].startMs, 1000);
    assert.strictEqual(parsed.cues[0].endMs, 4000);
    assert.strictEqual(parsed.cues[0].text, 'First line\nSecond line');
    assert.strictEqual(parsed.cues[1].text, 'Italic line');
  });

  await t.test('distinguishes bitmap subtitles (PGS .sup and VobSub .sub) from text', () => {
    const pgsBuf = Buffer.from([0x50, 0x47, 0x00, 0x01, 0x02, 0x03]);
    assert.strictEqual(isBitmapSubtitleBuffer(pgsBuf, 'movie.sup'), true);
    assert.strictEqual(parseSubtitles(pgsBuf, { filename: 'movie.sup' }).format, 'bitmap');

    const vobsubBuf = Buffer.from([0x00, 0x00, 0x01, 0xba, 0x44, 0x00]);
    assert.strictEqual(isBitmapSubtitleBuffer(vobsubBuf, 'movie.sub'), true);
    assert.strictEqual(parseSubtitles(vobsubBuf, { filename: 'movie.sub' }).format, 'bitmap');
  });

  await t.test('decodes UTF-8 BOM, UTF-16 BE, and Latin1 special characters', () => {
    const utf8Bom = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nCafé crème & naïve\n', 'utf8')
    ]);
    assert.strictEqual(parseSubtitles(utf8Bom).cues[0].text, 'Café crème & naïve');

    const le = Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nÜber\n', 'utf16le');
    le.swap16();
    const utf16Be = Buffer.concat([Buffer.from([0xfe, 0xff]), le]);
    assert.strictEqual(parseSubtitles(utf16Be).cues[0].text, 'Über');

    const latin1 = Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nEspa\xf1ol\n', 'latin1');
    assert.strictEqual(decodeSubtitleBuffer(latin1).includes('Español'), true);
  });

  await t.test('validates subtitle content and rejects HTML/JSON/empty/corrupted payloads', () => {
    assert.strictEqual(validateSubtitleContent('').valid, false);
    assert.strictEqual(validateSubtitleContent('<!DOCTYPE html><html><body>404</body></html>').valid, false);
    assert.strictEqual(validateSubtitleContent('{"error":"rate limit exceeded"}').valid, false);
    assert.strictEqual(validateSubtitleContent('random garbage without timestamps').valid, false);

    const validSrt = `1\n00:00:01,000 --> 00:00:03,000\nValid cue\n\n2\n00:00:02,500 --> 00:00:05,000\nOverlapping cue\n`;
    const check = validateSubtitleContent(validSrt);
    assert.strictEqual(check.valid, true);
    assert.strictEqual(check.format, 'srt');
    assert.strictEqual(check.cueCount, 2);
    assert.strictEqual(check.warnings.some(w => w.includes('overlapping')), true);

    assert.strictEqual(detectSubtitleFormat('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi'), 'vtt');
  });
});

test('Subtitle Matching Engine & Provider Safeguards Suite', async (t) => {
  await t.test('scores candidates using release group, source, resolution, and AI penalty', () => {
    const movie = {
      scene_name: 'Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.H264-FLUX',
      resolution: '1080p',
      codec: 'x264'
    };
    const exactHuman = { release: 'Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.H264-FLUX', fromTrusted: true, downloads: 500 };
    const wrongGroupAi = { release: 'Dune.Part.Two.2024.720p.HDTV.x265-OTHER', aiTranslated: true, downloads: 5000 };

    assert(scoreSubtitleCandidate(exactHuman, movie) > scoreSubtitleCandidate(wrongGroupAi, movie));
  });

  await t.test('SubSource findMovieEntry prevents matching remakes from wrong year', () => {
    const searchResults = [
      { movieId: 101, type: 'movie', title: 'Dune', releaseYear: 1984, tmdbId: 841 },
      { movieId: 202, type: 'movie', title: 'Dune', releaseYear: 2021, tmdbId: 438631 }
    ];
    const match2021 = subsource.findMovieEntry(searchResults, { title: 'Dune', year: 2021 });
    assert.strictEqual(match2021.movieId, 202);

    const noRemakeMatch = subsource.findMovieEntry(
      [{ movieId: 101, type: 'movie', title: 'The Crow', releaseYear: 1994 }],
      { title: 'The Crow', year: 2024 }
    );
    assert.strictEqual(noRemakeMatch, null);
  });

  await t.test('SubSource filterSubsForEpisode rejects wrong episode numbers', () => {
    const subs = [
      { subtitleId: 1, releaseInfo: ['Show.S01E02.1080p.WEB-DL'] },
      { subtitleId: 2, releaseInfo: ['Show.S01E03.1080p.WEB-DL'] }
    ];
    const filtered = subsource.filterSubsForEpisode(subs, { season_number: 1, episode_number: 2 });
    assert.strictEqual(filtered.length, 1);
    assert.strictEqual(filtered[0].subtitleId, 1);
  });

  await t.test('OpenSubtitles searchForMovie falls back to title+year when tmdb_id yields empty (mocked)', async () => {
    const origGet = axios.get;
    const calls = [];
    axios.get = async (url, cfg) => {
      calls.push(cfg.params);
      if (cfg.params.tmdb_id) return { data: { data: [] } };
      return {
        data: {
          data: [{
            attributes: {
              language: 'en',
              release: 'Test.Movie.2024.1080p.WEB-DL',
              download_count: 42,
              feature_details: { movie_name: 'Test Movie', year: 2024 },
              files: [{ file_id: 999 }]
            }
          }]
        }
      };
    };
    try {
      const items = await openSubtitles.searchForMovie('fake-key', { tmdb_id: 12345, title: 'Test Movie', year: 2024 }, 'en');
      assert.strictEqual(items.length, 1);
      assert.strictEqual(items[0].fileId, 999);
      assert.strictEqual(calls.length, 2);
      assert.strictEqual(calls[1].query, 'Test Movie');
    } finally {
      axios.get = origGet;
    }
  });
});

test('Subtitle Lifecycle, Duplicate Prevention & Concurrency Suite', async (t) => {
  await t.test('prevents duplicate downloads when language file already exists (including compound tags)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-sub-test-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'Example Movie (2024).en.sdh.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n');
      assert.strictEqual(subtitleService.langFileExists(tmpDir, 'Example Movie (2024)', 'en'), true);
      assert.strictEqual(subtitleService.langFileExists(tmpDir, 'Example Movie (2024)', 'eng'), true);
      assert.strictEqual(subtitleService.langFileExists(tmpDir, 'Example Movie (2024)', 'nl'), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test('normalizes language codes and extracts forced/SDH metadata', () => {
    assert.strictEqual(normalizeLanguageCode('dut'), 'nl');
    assert.strictEqual(normalizeLanguageCode('pt-BR'), 'pt');
    const meta = parseSubtitleMetadata('Example.Series.S01E01.nl.forced.srt');
    assert.strictEqual(meta.langCode, 'nl');
    assert.strictEqual(meta.isForced, true);
  });

  await t.test('concurrent downloadSubtitlesForMovie calls deduplicate via lock and record subtitle_tracks', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-sub-dl-'));
    const videoPath = path.join(tmpDir, 'Mock Movie (2024).mkv');
    fs.writeFileSync(videoPath, 'fake-video');

    const movieRes = db.prepare("INSERT INTO movies (title, year, tmdb_id, file_path, status) VALUES ('Mock Movie', 2024, 9876543, ?, 'downloaded')").run(videoPath);
    const movieId = Number(movieRes.lastInsertRowid);

    const origOsKey = db.prepare("SELECT value FROM settings WHERE key = 'osApiKey'").get();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('osApiKey', 'test-os-key')").run();

    const origGet = axios.get;
    const origPost = axios.post;
    let downloadCalls = 0;

    axios.get = async (url) => {
      if (url.includes('opensubtitles.com/api/v1/subtitles')) {
        return {
          data: {
            data: [{
              attributes: {
                language: 'nl',
                release: 'Mock.Movie.2024.1080p',
                download_count: 10,
                files: [{ file_id: 777 }]
              }
            }]
          }
        };
      }
      downloadCalls++;
      await new Promise(r => setTimeout(r, 30));
      return { data: Buffer.from('1\n00:00:01,000 --> 00:00:03,000\nHallo wereld\n') };
    };
    axios.post = async () => ({ data: { link: 'https://dl.opensubtitles.com/mock.srt' } });

    try {
      const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(movieId);
      const [r1, r2] = await Promise.all([
        subtitleService.downloadSubtitlesForMovie(movie, 'nl'),
        subtitleService.downloadSubtitlesForMovie(movie, 'nl')
      ]);

      assert.strictEqual(downloadCalls, 1, 'Lock should deduplicate concurrent provider downloads');
      assert.strictEqual(r1.success, true);
      assert.strictEqual(r2.success, true);

      const expectedSub = path.join(tmpDir, 'Mock Movie (2024).nl.srt');
      assert.strictEqual(fs.existsSync(expectedSub), true);

      const track = db.prepare("SELECT * FROM subtitle_tracks WHERE media_type = 'movie' AND media_id = ? AND lang_code = 'nl'").get(movieId);
      assert.ok(track, 'subtitle_tracks record should be created');
      assert.strictEqual(track.provider, 'OpenSubtitles');
      assert.strictEqual(track.cue_count, 1);
      assert.ok(track.file_hash && track.file_hash.length === 64, 'SHA-256 file_hash should be stored');
    } finally {
      axios.get = origGet;
      axios.post = origPost;
      if (origOsKey) db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('osApiKey', ?)").run(origOsKey.value);
      else db.prepare("DELETE FROM settings WHERE key = 'osApiKey'").run();
      db.prepare("DELETE FROM subtitle_tracks WHERE media_type = 'movie' AND media_id = ?").run(movieId);
      db.prepare('DELETE FROM movies WHERE id = ?').run(movieId);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
