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
