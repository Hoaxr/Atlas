const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSubtitleFile } = require('../server/services/subtitles/parser');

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
