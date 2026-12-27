// ── subtitles.test.js ──
(() => {
const assert = require('assert');
const { parseSubtitles, serializeSubtitles, protectTags, restoreTags, decodeSubtitleBuffer } = require('../server/services/subtitles/parser');
const { getTranslationProvider } = require('../server/services/subtitles/translationProviders');

console.log('=== Running Subtitle System Tests ===\n');

// Test 1: Parser & Serializer
console.log('Test 1: Parser & Serializer');
const sampleSrt = `1
00:01:20,123 --> 00:01:25,456
JOHN: <i>Hello there!</i> [Dramatic music]
How are you today?

2
00:01:26,000 --> 00:01:29,999
{\\an8}♪ Under the moonlight ♪
`;

const { cues, format } = parseSubtitles(sampleSrt);
assert.strictEqual(format, 'srt');
assert.strictEqual(cues.length, 2);
assert.strictEqual(cues[0].id, 1);
assert.strictEqual(cues[0].startTime, '00:01:20,123');
assert.strictEqual(cues[0].endTime, '00:01:25,456');
assert.strictEqual(cues[1].startTime, '00:01:26,000');
assert.strictEqual(cues[1].endTime, '00:01:29,999');
console.log('✓ Parsing passed');

// Test 2: Tag & Format Protection
console.log('Test 2: Tag & Format Protection');
const textWithTags = cues[0].text;
const { protectedText, tagMap } = protectTags(textWithTags);
assert(tagMap.size >= 3, `Expected at least 3 protected tags, got ${tagMap.size}`);
assert(protectedText.includes('❲T'), 'Protected text should contain tokens');

// Simulate translation
const translatedWithTokens = protectedText
  .replace('Hello there!', 'Hallo daar!')
  .replace('How are you today?', 'Hoe gaat het met je vandaag?');

const restored = restoreTags(translatedWithTokens, tagMap);
assert(restored.includes('JOHN:'), 'Should restore speaker prefix');
assert(restored.includes('<i>'), 'Should restore HTML start tag');
assert(restored.includes('</i>'), 'Should restore HTML end tag');
assert(restored.includes('[Dramatic music]'), 'Should restore bracketed sound effect');
assert(restored.includes('Hallo daar!'), 'Should contain translated text');
console.log('✓ Tag protection & restoration passed:', restored);

// Test 3: Re-serialization
console.log('Test 3: Re-serialization');
cues[0].text = restored;
const serialized = serializeSubtitles(cues, 'srt');
assert(serialized.includes('00:01:20,123 --> 00:01:25,456'));
assert(serialized.includes('JOHN: <i>Hallo daar!</i> [Dramatic music]'));
console.log('✓ Serialization passed');

// Test 4: UTF-16 LE Encoding & Null Byte handling
console.log('Test 4: UTF-16 LE Buffer Handling');
const utf16leBuf = Buffer.from('\uFEFF1\r\n00:00:10,000 --> 00:00:15,000\r\nUTF-16 Encoded Line\r\n', 'utf16le');
const parsedUtf16 = parseSubtitles(utf16leBuf);
assert.strictEqual(parsedUtf16.cues.length, 1);
assert.strictEqual(parsedUtf16.cues[0].text, 'UTF-16 Encoded Line');
assert.strictEqual(parsedUtf16.cues[0].startTime, '00:00:10,000');
console.log('✓ UTF-16 LE decoding passed');

// Test 5: ASS / SSA Subtitle Support
console.log('Test 5: ASS / SSA Subtitle Support');
const assText = `[Script Info]
Title: Dark Matter
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:01:20.12,0:01:25.45,Default,,0,0,0,,Hello from ASS dialogue!
Dialogue: 0,0:01:26.00,0:01:29.99,Default,,0,0,0,,{\\an8}Second ASS line
`;
const parsedAss = parseSubtitles(assText);
assert.strictEqual(parsedAss.cues.length, 2);
assert.strictEqual(parsedAss.cues[0].text, 'Hello from ASS dialogue!');
console.log('✓ ASS subtitle parsing passed');

// Test 6: ZIP Archive Decoding
console.log('Test 6: ZIP Archive Subtitle Decoding');
const AdmZip = require('../server/node_modules/adm-zip');
const zip = new AdmZip();
zip.addFile('The.Gentlemen.S01E01.nl.srt', Buffer.from('1\r\n00:00:01,000 --> 00:00:04,000\r\nEpisode 1 dialog\r\n', 'utf8'));
zip.addFile('The.Gentlemen.S01E02.nl.srt', Buffer.from('1\r\n00:00:01,000 --> 00:00:04,000\r\nEpisode 2 dialog\r\n', 'utf8'));
zip.addFile('The.Gentlemen.S01E03.nl.srt', Buffer.from('1\r\n00:00:01,000 --> 00:00:04,000\r\nEpisode 3 dialog\r\n', 'utf8'));
const zipBuf = zip.toBuffer();

const ep2Decoded = decodeSubtitleBuffer(zipBuf, { season: 1, episode: 2 });
assert(ep2Decoded.includes('Episode 2 dialog'), 'Should extract Episode 2 from season pack');
const ep3Decoded = decodeSubtitleBuffer(zipBuf, { season: 1, episode: 3 });
assert(ep3Decoded.includes('Episode 3 dialog'), 'Should extract Episode 3 from season pack');
console.log('✓ ZIP subtitle buffer & season pack extraction passed');

// Test 7: Translation Provider Factory
console.log('Test 7: Translation Provider Factory');
const db = require('../server/config/database');
const { invalidateSettingsCache } = require('../server/utils/settings');
const prevProvider = db.prepare("SELECT value FROM settings WHERE key = 'translationProvider'").get()?.value ?? null;
try {
  db.prepare("DELETE FROM settings WHERE key = 'translationProvider'").run();
  invalidateSettingsCache();
  const gem = getTranslationProvider('gemini');
  assert(gem.name === 'gemini');
  const def = getTranslationProvider();
  assert(def.name === 'gemini');
} finally {
  if (prevProvider !== null) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('translationProvider', ?)").run(prevProvider);
  } else {
    db.prepare("DELETE FROM settings WHERE key = 'translationProvider'").run();
  }
  invalidateSettingsCache();
}
console.log('✓ Provider factory passed');

console.log('\n=== All Tests Passed Successfully! ===');
})();

// ── subtitles_comprehensive.test.js ──
(() => {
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
})();

// ── languages.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLanguageCode, parseSubtitleMetadata, LANGUAGE_NAMES } = require('../server/utils/languages');

test('Language Normalization & ISO 639 Mapping', async (t) => {
  await t.test('normalizes 3-letter codes to standard 2-letter ISO 639-1', () => {
    assert.strictEqual(normalizeLanguageCode('eng'), 'en');
    assert.strictEqual(normalizeLanguageCode('dut'), 'nl');
    assert.strictEqual(normalizeLanguageCode('nld'), 'nl');
    assert.strictEqual(normalizeLanguageCode('fre'), 'fr');
    assert.strictEqual(normalizeLanguageCode('fra'), 'fr');
    assert.strictEqual(normalizeLanguageCode('ger'), 'de');
    assert.strictEqual(normalizeLanguageCode('deu'), 'de');
    assert.strictEqual(normalizeLanguageCode('spa'), 'es');
    assert.strictEqual(normalizeLanguageCode('ita'), 'it');
    assert.strictEqual(normalizeLanguageCode('por'), 'pt');
    assert.strictEqual(normalizeLanguageCode('swe'), 'sv');
    assert.strictEqual(normalizeLanguageCode('dan'), 'da');
    assert.strictEqual(normalizeLanguageCode('nor'), 'no');
    assert.strictEqual(normalizeLanguageCode('pol'), 'pl');
    assert.strictEqual(normalizeLanguageCode('fin'), 'fi');
  });

  await t.test('preserves valid 2-letter codes', () => {
    assert.strictEqual(normalizeLanguageCode('en'), 'en');
    assert.strictEqual(normalizeLanguageCode('nl'), 'nl');
    assert.strictEqual(normalizeLanguageCode('fr'), 'fr');
    assert.strictEqual(normalizeLanguageCode('de'), 'de');
    assert.strictEqual(normalizeLanguageCode('es'), 'es');
  });

  await t.test('handles case and regional tags', () => {
    assert.strictEqual(normalizeLanguageCode('ENG'), 'en');
    assert.strictEqual(normalizeLanguageCode('EN-US'), 'en');
    assert.strictEqual(normalizeLanguageCode('pt-BR'), 'pt');
    assert.strictEqual(normalizeLanguageCode('  NLD  '), 'nl');
  });

  await t.test('provides human-readable names for top languages', () => {
    assert.strictEqual(LANGUAGE_NAMES['en'], 'English');
    assert.strictEqual(LANGUAGE_NAMES['nl'], 'Dutch');
    assert.strictEqual(LANGUAGE_NAMES['fr'], 'French');
    assert.strictEqual(LANGUAGE_NAMES['es'], 'Spanish');
    assert.strictEqual(LANGUAGE_NAMES['de'], 'German');
    assert.strictEqual(LANGUAGE_NAMES['sv'], 'Swedish');
  });

  await t.test('rejects invalid codes and arbitrary words', () => {
    assert.strictEqual(normalizeLanguageCode('do'), null);
    assert.strictEqual(normalizeLanguageCode('boy'), null);
    assert.strictEqual(normalizeLanguageCode('old'), null);
    assert.strictEqual(normalizeLanguageCode('lot'), null);
    assert.strictEqual(normalizeLanguageCode('xyz'), null);
    assert.strictEqual(normalizeLanguageCode(''), null);
    assert.strictEqual(normalizeLanguageCode(null), null);
  });

  await t.test('parses subtitle metadata with long separator runs', () => {
    const filename = `Example${' '.repeat(10000)}- ${'0'.repeat(10000)}.en.srt`;
    assert.strictEqual(parseSubtitleMetadata(filename).langCode, 'en');
  });
});
})();

// ── subtitleFileReadSafety.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSubtitleFile } = require('../server/services/subtitles/parser');
const { writeFileIfAbsent } = require('../server/routes/library/helpers');

test('readSubtitleFile reads from one open file handle and enforces the size limit', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-subtitle-read-'));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const validPath = path.join(tempDir, 'valid.srt');
  const validContent = '1\n00:00:01,000 --> 00:00:02,000\nHello\n';
  fs.writeFileSync(validPath, validContent);
  assert.equal(await readSubtitleFile(validPath), validContent.trim());

  const oversizedPath = path.join(tempDir, 'oversized.srt');
  fs.writeFileSync(oversizedPath, Buffer.alloc((5 * 1024 * 1024) + 1, 0x61));
  await assert.rejects(readSubtitleFile(oversizedPath), /exceeds 5MB size limit/);

  await assert.rejects(readSubtitleFile(path.join(tempDir, 'missing.srt')), /not found/);
});

test('writeFileIfAbsent never overwrites an existing subtitle path', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-subtitle-write-'));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const targetPath = path.join(tempDir, 'translated.srt');
  assert.equal(await writeFileIfAbsent(targetPath, 'first translation'), true);
  assert.equal(await writeFileIfAbsent(targetPath, 'replacement translation'), false);
  assert.equal(fs.readFileSync(targetPath, 'utf8'), 'first translation');
});
})();

// ── subtitleSourceFileSafety.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('../server/node_modules/express');
const db = require('../server/config/database');
const translationQueue = require('../server/services/subtitles/translationQueue');
const subtitlesRouter = require('../server/routes/library/subtitles');

test('subtitle translation only accepts supported source files inside the media directory', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-subtitle-source-'));
  const mediaDir = path.join(tempDir, 'media');
  fs.mkdirSync(mediaDir);

  const outsideFile = path.join(tempDir, 'outside.srt');
  const validFile = path.join(mediaDir, 'movie.en.srt');
  const symlinkFile = path.join(mediaDir, 'linked.srt');
  const mediaFile = path.join(mediaDir, 'movie.mkv');
  fs.writeFileSync(outsideFile, '1\n00:00:00,000 --> 00:00:01,000\nText\n');
  fs.writeFileSync(validFile, '1\n00:00:00,000 --> 00:00:01,000\nText\n');
  fs.writeFileSync(mediaFile, 'video');
  fs.symlinkSync(outsideFile, symlinkFile);

  const movieResult = db.prepare(`
    INSERT INTO movies (title, folder_path, file_path, status)
    VALUES ('Subtitle Path Safety Test', ?, ?, 'downloaded')
  `).run(mediaDir, mediaFile);
  const movieId = Number(movieResult.lastInsertRowid);
  const originalCreateJobs = translationQueue.createTranslationJobs;
  let createdJobs = 0;
  translationQueue.createTranslationJobs = () => {
    createdJobs++;
    return [{ id: 'test-job' }];
  };

  const app = express();
  app.use(express.json());
  app.use('/api/library/subtitles', subtitlesRouter);
  const server = app.listen(0);
  const endpoint = `http://127.0.0.1:${server.address().port}/api/library/subtitles/translate`;

  try {
    for (const sourceFile of [outsideFile, symlinkFile, mediaFile]) {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaType: 'movie',
          mediaId: movieId,
          targetLangs: ['es'],
          sourceFile,
        }),
      });

      assert.equal(response.status, 400);
      assert.match((await response.json()).message, /inside the media directory/i);
    }

    assert.equal(createdJobs, 0);

    const validResponse = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mediaType: 'movie',
        mediaId: movieId,
        targetLangs: ['es'],
        sourceFile: validFile,
      }),
    });

    assert.equal(validResponse.status, 200);
    assert.equal(createdJobs, 1);
  } finally {
    translationQueue.createTranslationJobs = originalCreateJobs;
    await new Promise((resolve) => server.close(resolve));
    db.prepare('DELETE FROM movies WHERE id = ?').run(movieId);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
})();

// ── subtitleLanguageCheck.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSubtitleLanguage, detectSubtitleLanguage } = require('../server/services/subtitles/languageCheck');

const makeSrt = (lines) => lines.map((text, i) => {
  const start = String(i * 3 + 1).padStart(2, '0');
  return `${i + 1}\n00:00:${start},000 --> 00:00:${start},900\n${text}\n`;
}).join('\n');

const DUTCH_LINES = [
  'Ik weet niet wat er is gebeurd.',
  'Hij heeft het niet gedaan, dat weet ik zeker.',
  'We moeten naar de politie gaan, nu meteen.',
  'Wat bedoel je daarmee?',
  'Ik ben bang dat hij het niet gaat redden.',
  'Dat is niet goed, we moeten iets doen.',
  'Waar is hij nu? Ik kan hem niet vinden.',
  'Ik zie hem daar bij de deur staan.',
  'Zeg niets, hou je mond en luister.',
  'Het is al laat, we moeten gaan.',
  'Heb je het wapen gezien dat hij had?',
  'Nee, ik heb niets gezien vannacht.'
];

const ENGLISH_LINES = [
  'I do not know what happened here.',
  'He did not do it, I know that for sure.',
  'We have to go to the police right now.',
  'What do you mean by that?',
  'I am afraid he is not going to make it.',
  'That is not good, we have to do something.',
  'Where is he now? I cannot find him.',
  'I see him standing there by the door.',
  'Say nothing, keep quiet and listen to me.',
  'It is already late, we have to go.',
  'Did you see the gun that he was holding?',
  'No, I did not see anything last night.'
];

const VIETNAMESE_LINES = [
  'Tôi không biết chuyện gì đã xảy ra.',
  'Anh ấy không làm điều đó, tôi chắc chắn.',
  'Chúng ta phải đến gặp cảnh sát ngay bây giờ.',
  'Bạn có ý gì khi nói như vậy?',
  'Tôi sợ rằng anh ấy sẽ không qua khỏi.',
  'Điều đó không tốt, chúng ta phải làm gì đó.',
  'Bây giờ anh ấy đang ở đâu? Tôi không thể tìm thấy.',
  'Tôi thấy anh ấy đứng đó cạnh cửa.',
  'Đừng nói gì, hãy im lặng và lắng nghe.',
  'Đã muộn rồi, chúng ta phải đi.',
  'Bạn có thấy khẩu súng anh ấy cầm không?',
  'Không, đêm qua tôi không thấy gì cả.'
];

test('Subtitle language validation', async (t) => {
  await t.test('accepts matching-language subtitles', () => {
    const nl = validateSubtitleLanguage(makeSrt(DUTCH_LINES), 'nl');
    assert.strictEqual(nl.ok, true, nl.reason);

    const en = validateSubtitleLanguage(makeSrt(ENGLISH_LINES), 'en');
    assert.strictEqual(en.ok, true, en.reason);

    const vi = validateSubtitleLanguage(makeSrt(VIETNAMESE_LINES), 'vi');
    assert.strictEqual(vi.ok, true, vi.reason);
  });

  await t.test('rejects English content labelled as Dutch', () => {
    const res = validateSubtitleLanguage(makeSrt(ENGLISH_LINES), 'nl');
    assert.strictEqual(res.ok, false);
    assert.match(res.reason, /English|Dutch/);
  });

  await t.test('rejects a partially translated Dutch/Vietnamese subtitle', () => {
    const mixed = [
      ...DUTCH_LINES.slice(0, 4),
      ...VIETNAMESE_LINES.slice(0, 6),
      ...DUTCH_LINES.slice(4, 8)
    ];
    const res = validateSubtitleLanguage(makeSrt(mixed), 'nl');
    assert.strictEqual(res.ok, false);
    assert.match(res.reason, /Vietnamese/);
  });

  await t.test('rejects a partially translated Dutch/English subtitle', () => {
    const mixed = [
      ...DUTCH_LINES.slice(0, 4),
      ...ENGLISH_LINES.slice(0, 8),
      ...DUTCH_LINES.slice(4, 8)
    ];
    const res = validateSubtitleLanguage(makeSrt(mixed), 'nl');
    assert.strictEqual(res.ok, false);
    assert.match(res.reason, /partially translated|English/);
  });

  await t.test('rejects non-Latin script mismatches for Latin languages', () => {
    const cyrillic = Array.from({ length: 8 }, (_, i) => `Это тестовая строка номер ${i + 1} для проверки.`);
    const res = validateSubtitleLanguage(makeSrt(cyrillic), 'nl');
    assert.strictEqual(res.ok, false);
    assert.match(res.reason, /cyrillic/);
  });

  await t.test('ignores short snippets, credits and music cues', () => {
    const tiny = makeSrt(['Hallo.', 'Dag.', 'Ja.', 'Nee.', 'Oké.']);
    assert.strictEqual(validateSubtitleLanguage(tiny, 'nl').ok, true);

    const withCredits = makeSrt([
      ...DUTCH_LINES,
      'Subtitles by OpenSubtitles.com',
      '♪ onheilspellende muziek ♪'
    ]);
    assert.strictEqual(validateSubtitleLanguage(withCredits, 'nl').ok, true);
  });

  await t.test('skips unknown/undetermined language codes', () => {
    assert.strictEqual(validateSubtitleLanguage(makeSrt(ENGLISH_LINES), 'und').ok, true);
    assert.strictEqual(validateSubtitleLanguage(makeSrt(ENGLISH_LINES), '').ok, true);
  });
});

test('Subtitle language detection', async (t) => {
  await t.test('detects English, Dutch and Vietnamese content', () => {
    const en = detectSubtitleLanguage(makeSrt(ENGLISH_LINES));
    assert.strictEqual(en.langCode, 'en', JSON.stringify(en.scores));
    assert.ok(en.confidence >= 0.4);

    const nl = detectSubtitleLanguage(makeSrt(DUTCH_LINES));
    assert.strictEqual(nl.langCode, 'nl', JSON.stringify(nl.scores));
    assert.ok(nl.confidence >= 0.4);

    const vi = detectSubtitleLanguage(makeSrt(VIETNAMESE_LINES));
    assert.strictEqual(vi.langCode, 'vi');
  });

  await t.test('detects non-Latin scripts when unambiguous', () => {
    const korean = Array.from({ length: 8 }, (_, i) => `이것은 테스트 문장 번호 ${i + 1} 입니다.`);
    assert.strictEqual(detectSubtitleLanguage(makeSrt(korean)).langCode, 'ko');
  });

  await t.test('returns null when the language is not confidently identifiable', () => {
    const unknown = Array.from({ length: 12 }, (_, i) => `Xylophone quasar zenith ${i} plinth grommet flew.`);
    assert.strictEqual(detectSubtitleLanguage(makeSrt(unknown)).langCode, null);
    assert.strictEqual(detectSubtitleLanguage(makeSrt(['Ja.', 'Nee.'])).langCode, null);
    assert.strictEqual(detectSubtitleLanguage('').langCode, null);
  });
});
})();

// ── embeddedSubtitles.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const {
  ensureEmbeddedSubtitlesExtracted,
  planEmbeddedExtractions
} = require('../server/services/subtitles/embedded');
const { scanSubtitleLangs } = require('../server/services/scanner/fileScanner');

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

const DUTCH_LINES = [
  'Ik weet niet wat er is gebeurd.',
  'Hij heeft het niet gedaan, dat weet ik zeker.',
  'We moeten naar de politie gaan, nu meteen.',
  'Wat bedoel je daarmee?',
  'Ik ben bang dat hij het niet gaat redden.',
  'Dat is niet goed, we moeten iets doen.'
];

const ENGLISH_LINES = [
  'I do not know what happened here.',
  'He did not do it, I know that for sure.',
  'We have to go to the police right now.',
  'What do you mean by that?',
  'I am afraid he is not going to make it.',
  'That is not good, we have to do something.',
  'Where are you going right now?',
  'We should not be here, we have to leave.',
  'Just tell me what you know about him.',
  'He is not going to come back tonight.',
  'They want us to wait until the morning.',
  'This is not the way it was supposed to be.'
];

const VIETNAMESE_LINES = [
  'Tôi không biết chuyện gì đã xảy ra.',
  'Anh ấy không làm điều đó, tôi chắc chắn.',
  'Chúng ta phải đến gặp cảnh sát ngay bây giờ.',
  'Bạn có ý gì khi nói như vậy?',
  'Tôi sợ rằng anh ấy sẽ không qua khỏi.',
  'Điều đó không tốt, chúng ta phải làm gì đó.'
];

const FRENCH_LINES = [
  'Je ne sais pas ce qui se passe ici.',
  'Il a dit que cela est faux.',
  'Nous devons aller a la police maintenant.',
  'Que est ce que tu veux dire ?',
  'Je pense que il ne va pas bien.',
  'Ce est pas bon, nous devons faire quelque chose.',
  'Je ne veux pas rester ici ce soir.',
  'Nous allons devoir parler au chef demain.',
  'Tu sais que ce est pas la bonne chose.',
  'Il ne faut pas faire cela maintenant.',
  'Je vais te dire ce que je pense.',
  'Mets la table et viens manger avec nous.'
];

const WANTED_EN_NL = new Set(['en', 'nl']);

const makeSrt = (lines) => lines.map((text, i) => {
  const startMs = i * 400 + 100;
  const endMs = startMs + 350;
  const fmt = (ms) => {
    const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
    const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
    const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
    const rest = String(ms % 1000).padStart(3, '0');
    return `${h}:${m}:${s},${rest}`;
  };
  return `${i + 1}\n${fmt(startMs)} --> ${fmt(endMs)}\n${text}\n`;
}).join('\n');

const makeTempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-embed-'));

const buildMkv = (dir, outputName, subtitleInputs) => {
  const args = ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=6:size=160x90:rate=10'];
  const mapArgs = ['-map', '0:v'];
  const codecArgs = ['-c:v', 'libx264', '-preset', 'ultrafast'];
  const metaArgs = [];

  subtitleInputs.forEach((sub, i) => {
    const subPath = path.join(dir, `input-${i}.srt`);
    fs.writeFileSync(subPath, sub.content, 'utf8');
    args.push('-i', subPath);
    mapArgs.push('-map', `${i + 1}:s`);
    if (sub.language) {
      metaArgs.push('-metadata:s:s:' + i, `language=${sub.language}`);
    }
  });

  codecArgs.push('-c:s', 'srt');
  const outPath = path.join(dir, outputName);
  execFileSync('ffmpeg', [...args, ...mapArgs, ...codecArgs, ...metaArgs, '-shortest', outPath], { stdio: 'pipe' });
  return outPath;
};

test('Embedded subtitle planning', async (t) => {
  await t.test('plans text tracks and skips bitmap / duplicate / not-needed tracks', () => {
    const streams = [
      { index: 2, codec_name: 'subrip', tags: { language: 'eng' }, disposition: {} },
      { index: 3, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' }, disposition: {} },
      { index: 4, codec_name: 'subrip', tags: { language: 'dut' }, disposition: {} },
      { index: 5, codec_name: 'ass', tags: { language: 'dut' }, disposition: { forced: 1 } },
      { index: 6, codec_name: 'subrip', tags: { language: 'eng' }, disposition: {} },
      { index: 7, codec_name: 'subrip', tags: { language: 'fre' }, disposition: {} },
      { index: 8, codec_name: 'subrip', tags: { language: 'und' }, disposition: {} }
    ];

    const { plans, skipped } = planEmbeddedExtractions(
      streams,
      (lang, forced) => lang === 'nl' && !forced,
      { allowedLangs: WANTED_EN_NL }
    );

    assert.deepStrictEqual(
      plans.map((p) => ({ lang: p.langCode, forced: p.isForced, index: p.index, detect: Boolean(p.needsDetection) })),
      [
        { lang: 'en', forced: false, index: 2, detect: false },
        { lang: 'nl', forced: true, index: 5, detect: false },
        { lang: null, forced: false, index: 8, detect: true }
      ]
    );

    assert.ok(skipped.some((s) => s.index === 3 && s.reason === 'non_text_codec'));
    assert.ok(skipped.some((s) => s.index === 7 && s.reason === 'language_not_needed'));
  });

  await t.test('caps untagged probe candidates per call', () => {
    const streams = Array.from({ length: 5 }, (_, i) => ({
      index: i + 1,
      codec_name: 'subrip',
      tags: {},
      disposition: {}
    }));

    const { plans, skipped } = planEmbeddedExtractions(streams, () => false, { maxUntagged: 2 });
    assert.strictEqual(plans.filter((p) => p.needsDetection).length, 2);
    assert.strictEqual(skipped.filter((s) => s.reason === 'untagged_limit').length, 3);
  });

  await t.test('extracts embedded text tracks next to the video and reuses existing sidecars', async (t) => {
    if (!hasFfmpeg) return t.skip('ffmpeg not available');

    const dir = makeTempDir();
    try {
      const video = buildMkv(dir, 'Movie (2026).mkv', [
        { language: 'eng', content: makeSrt(ENGLISH_LINES) },
        { language: 'dut', content: makeSrt(DUTCH_LINES) }
      ]);

      const first = await ensureEmbeddedSubtitlesExtracted(video, { wantedLangs: WANTED_EN_NL });
      assert.deepStrictEqual(first.extracted.map((e) => e.langCode).sort(), ['en', 'nl']);

      const enPath = path.join(dir, 'Movie (2026).en.srt');
      const nlPath = path.join(dir, 'Movie (2026).nl.srt');
      assert.match(fs.readFileSync(enPath, 'utf8'), /I do not know what happened here/);
      assert.match(fs.readFileSync(nlPath, 'utf8'), /Ik weet niet wat er is gebeurd/);

      const langs = await scanSubtitleLangs(video);
      assert.deepStrictEqual([...langs].sort(), ['en', 'nl']);

      // Existing sidecar must not be overwritten on subsequent runs
      fs.writeFileSync(enPath, 'custom user subtitle', 'utf8');
      const second = await ensureEmbeddedSubtitlesExtracted(video, { wantedLangs: WANTED_EN_NL });
      assert.deepStrictEqual(second.extracted, []);
      assert.strictEqual(fs.readFileSync(enPath, 'utf8'), 'custom user subtitle');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await t.test('extracts an untagged embedded track by detecting its language', async (t) => {
    if (!hasFfmpeg) return t.skip('ffmpeg not available');

    const dir = makeTempDir();
    try {
      // Real-world releases often keep subrip tracks without language tags
      const video = buildMkv(dir, 'Untagged S01E01.mkv', [
        { content: makeSrt(ENGLISH_LINES) }
      ]);

      const result = await ensureEmbeddedSubtitlesExtracted(video, { wantedLangs: WANTED_EN_NL });
      assert.deepStrictEqual(result.extracted.map((e) => e.langCode), ['en']);
      const enPath = path.join(dir, 'Untagged S01E01.en.srt');
      assert.ok(fs.existsSync(enPath));
      assert.match(fs.readFileSync(enPath, 'utf8'), /I do not know what happened here/);

      // Detection result is cached: the second call must not re-extract
      const again = await ensureEmbeddedSubtitlesExtracted(video, { wantedLangs: WANTED_EN_NL });
      assert.deepStrictEqual(again.extracted, []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await t.test('skips embedded tracks in languages Atlas does not need', async (t) => {
    if (!hasFfmpeg) return t.skip('ffmpeg not available');

    const dir = makeTempDir();
    try {
      const tagged = buildMkv(dir, 'FrenchTagged (2026).mkv', [
        { language: 'fre', content: makeSrt(FRENCH_LINES) }
      ]);
      const taggedResult = await ensureEmbeddedSubtitlesExtracted(tagged, { wantedLangs: WANTED_EN_NL });
      assert.deepStrictEqual(taggedResult.extracted, []);
      assert.ok(taggedResult.skipped.some((s) => s.langCode === 'fr' && s.reason === 'language_not_needed'));
      assert.strictEqual(fs.existsSync(path.join(dir, 'FrenchTagged (2026).fr.srt')), false);

      const untagged = buildMkv(dir, 'FrenchUntagged (2026).mkv', [
        { content: makeSrt(FRENCH_LINES) }
      ]);
      const untaggedResult = await ensureEmbeddedSubtitlesExtracted(untagged, { wantedLangs: WANTED_EN_NL });
      assert.deepStrictEqual(untaggedResult.extracted, []);
      assert.ok(untaggedResult.skipped.some((s) => s.langCode === 'fr' && s.reason === 'language_not_needed'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await t.test('leaves a language missing when the embedded track has the wrong language', async (t) => {
    if (!hasFfmpeg) return t.skip('ffmpeg not available');

    const dir = makeTempDir();
    try {
      // A Vietnamese track mislabeled as Dutch must be rejected so downloading takes over
      const video = buildMkv(dir, 'Episode S01E01.mkv', [
        { language: 'dut', content: makeSrt(VIETNAMESE_LINES) }
      ]);

      const result = await ensureEmbeddedSubtitlesExtracted(video, { wantedLangs: WANTED_EN_NL });
      assert.deepStrictEqual(result.extracted, []);
      assert.ok(result.skipped.some((s) => s.langCode === 'nl' && s.reason === 'language_mismatch'));
      assert.strictEqual(fs.existsSync(path.join(dir, 'Episode S01E01.nl.srt')), false);
      assert.deepStrictEqual(await scanSubtitleLangs(video), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await t.test('does nothing when the video has no subtitle streams or no subtitle codecs', async (t) => {
    if (!hasFfmpeg) return t.skip('ffmpeg not available');

    const dir = makeTempDir();
    try {
      const video = buildMkv(dir, 'NoSubs (2025).mkv', []);
      const result = await ensureEmbeddedSubtitlesExtracted(video, { wantedLangs: WANTED_EN_NL });
      assert.deepStrictEqual(result.extracted, []);
      assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.srt')), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
})();
