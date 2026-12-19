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
  'That is not good, we have to do something.'
];

const VIETNAMESE_LINES = [
  'Tôi không biết chuyện gì đã xảy ra.',
  'Anh ấy không làm điều đó, tôi chắc chắn.',
  'Chúng ta phải đến gặp cảnh sát ngay bây giờ.',
  'Bạn có ý gì khi nói như vậy?',
  'Tôi sợ rằng anh ấy sẽ không qua khỏi.',
  'Điều đó không tốt, chúng ta phải làm gì đó.'
];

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
  const args = ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=4:size=160x90:rate=10'];
  const mapArgs = ['-map', '0:v'];
  const codecArgs = ['-c:v', 'libx264', '-preset', 'ultrafast'];
  const metaArgs = [];

  subtitleInputs.forEach((sub, i) => {
    const subPath = path.join(dir, `input-${i}.srt`);
    fs.writeFileSync(subPath, sub.content, 'utf8');
    args.push('-i', subPath);
    mapArgs.push('-map', `${i + 1}:s`);
    metaArgs.push('-metadata:s:s:' + i, `language=${sub.language}`);
  });

  codecArgs.push('-c:s', 'srt');
  const outPath = path.join(dir, outputName);
  execFileSync('ffmpeg', [...args, ...mapArgs, ...codecArgs, ...metaArgs, '-shortest', outPath], { stdio: 'pipe' });
  return outPath;
};

test('Embedded subtitle planning', async (t) => {
  await t.test('plans text tracks and skips bitmap / untagged / duplicate tracks', () => {
    const streams = [
      { index: 2, codec_name: 'subrip', tags: { language: 'eng' }, disposition: {} },
      { index: 3, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' }, disposition: {} },
      { index: 4, codec_name: 'subrip', tags: { language: 'und' }, disposition: {} },
      { index: 5, codec_name: 'ass', tags: { language: 'dut' }, disposition: { forced: 1 } },
      { index: 6, codec_name: 'subrip', tags: { language: 'eng' }, disposition: {} },
      { index: 7, codec_name: 'subrip', tags: { language: 'nld' }, disposition: {} }
    ];

    const { plans, skipped } = planEmbeddedExtractions(streams, (lang, forced) => lang === 'nl' && !forced);

    assert.deepStrictEqual(
      plans.map((p) => ({ lang: p.langCode, forced: p.isForced, index: p.index })),
      [
        { lang: 'en', forced: false, index: 2 },
        { lang: 'nl', forced: true, index: 5 }
      ]
    );

    assert.ok(skipped.some((s) => s.index === 3 && s.reason === 'non_text_codec'));
    assert.ok(skipped.some((s) => s.index === 4 && s.reason === 'unknown_language'));
  });

  await t.test('extracts embedded text tracks next to the video and reuses existing sidecars', async (t) => {
    if (!hasFfmpeg) return t.skip('ffmpeg not available');

    const dir = makeTempDir();
    try {
      const video = buildMkv(dir, 'Movie (2026).mkv', [
        { language: 'eng', content: makeSrt(ENGLISH_LINES) },
        { language: 'dut', content: makeSrt(DUTCH_LINES) }
      ]);

      const first = await ensureEmbeddedSubtitlesExtracted(video);
      assert.deepStrictEqual(first.extracted.map((e) => e.langCode).sort(), ['en', 'nl']);

      const enPath = path.join(dir, 'Movie (2026).en.srt');
      const nlPath = path.join(dir, 'Movie (2026).nl.srt');
      assert.ok(fs.existsSync(enPath));
      assert.ok(fs.existsSync(nlPath));
      assert.match(fs.readFileSync(enPath, 'utf8'), /I do not know what happened here/);
      assert.match(fs.readFileSync(nlPath, 'utf8'), /Ik weet niet wat er is gebeurd/);

      const langs = await scanSubtitleLangs(video);
      assert.deepStrictEqual([...langs].sort(), ['en', 'nl']);

      // Existing sidecar must not be overwritten on subsequent runs
      fs.writeFileSync(enPath, 'custom user subtitle', 'utf8');
      const second = await ensureEmbeddedSubtitlesExtracted(video);
      assert.deepStrictEqual(second.extracted, []);
      assert.strictEqual(fs.readFileSync(enPath, 'utf8'), 'custom user subtitle');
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

      const result = await ensureEmbeddedSubtitlesExtracted(video);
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
      const result = await ensureEmbeddedSubtitlesExtracted(video);
      assert.deepStrictEqual(result.extracted, []);
      assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.srt')), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
