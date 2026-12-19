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
      assert.ok(fs.existsSync(enPath));
      assert.ok(fs.existsSync(nlPath));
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
