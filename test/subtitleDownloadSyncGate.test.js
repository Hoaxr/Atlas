const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateSubtitleSync } = require('../server/services/subtitles');

const buildSrt = (startOffsetSec = 0, count = 30) => {
  const fmt = (ms) => {
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    const milli = ms % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(milli).padStart(3, '0')}`;
  };
  const lines = [];
  for (let i = 0; i < count; i++) {
    const startMs = Math.round((10 + i * 5 + startOffsetSec) * 1000);
    const endMs = startMs + 2000;
    lines.push(`${i + 1}\n${fmt(startMs)} --> ${fmt(endMs)}\nDialogue line number ${i + 1}\n`);
  }
  return lines.join('\n');
};

test('Subtitle download sync gate validates timing before adding subtitles', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-sync-gate-'));
  const videoPath = path.join(tempDir, 'Gate Test (2026).mkv');
  const refPath = path.join(tempDir, 'Gate Test (2026).en.srt');
  fs.writeFileSync(videoPath, '');
  fs.writeFileSync(refPath, buildSrt(0));

  t.after(() => {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  await t.test('accepts an in-sync subtitle unchanged', async () => {
    const content = buildSrt(0);
    const result = await validateSubtitleSync({
      videoPath,
      content,
      format: 'srt',
      langCode: 'nl',
      mediaType: 'movie',
      mediaId: 999001
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.content, content);
    assert.strictEqual(result.verification?.status, 'in_sync');
    assert.strictEqual(result.repaired, undefined);
  });

  await t.test('auto-repairs a constant offset subtitle and returns corrected timings', async () => {
    const content = buildSrt(4);
    const result = await validateSubtitleSync({
      videoPath,
      content,
      format: 'srt',
      langCode: 'nl',
      mediaType: 'movie',
      mediaId: 999001
    });
    assert.strictEqual(result.ok, true);
    assert.ok(result.repaired, 'Expected the subtitle to be auto-repaired');
    assert.strictEqual(result.repaired.kind, 'offset');
    assert.strictEqual(result.repaired.originalStatus, 'offset_detected');
    assert.strictEqual(result.verification?.status, 'in_sync');
    assert.notStrictEqual(result.content, content);
    assert.ok(result.content.includes('00:00:10,000 --> 00:00:12,000'), 'First cue should be shifted back to the reference timing');
  });

  await t.test('rejects a subtitle that does not match the video timing', async () => {
    const content = buildSrt(1000);
    const result = await validateSubtitleSync({
      videoPath,
      content,
      format: 'srt',
      langCode: 'nl',
      mediaType: 'movie',
      mediaId: 999001
    });
    assert.strictEqual(result.ok, false);
    assert.ok(result.reason, 'Rejection should include a reason');
    assert.notStrictEqual(result.verification?.status, 'in_sync');
  });

  await t.test('cleans up temporary validation files afterwards', () => {
    const leftovers = fs.readdirSync(tempDir).filter((f) => f.includes('sync-check'));
    assert.deepStrictEqual(leftovers, []);
  });
});
