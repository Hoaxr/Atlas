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
