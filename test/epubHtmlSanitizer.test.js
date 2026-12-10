const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('../client/node_modules/jsdom');

const dom = new JSDOM('', { url: 'https://atlas.example/reader' });
global.window = dom.window;
const sanitizerModule = import('../client/src/lib/epubHtmlSanitizer.js');

test.after(() => {
  dom.window.close();
  delete global.window;
});

test('EPUB chapter sanitizer blocks executable markup and preserves safe content', async () => {
  const { sanitizeEpubChapterHtml } = await sanitizerModule;
  const assetUrlMap = new Map([
    ['OPS/images/cover.png', 'blob:https://atlas.example/cover'],
  ]);
  const rawHtml = [
    '<p onclick="window.pwned = true" style="background:url(javascript:alert(1))">Text</p>',
    '<script>window.pwned = true</script>',
    '<a href="java&#x09;script:alert(1)">unsafe</a>',
    '<a href="https://books.example/chapter">external</a>',
    '<img src="https://attacker.example/pixel.png">',
    '<img src="images/cover.png" alt="Cover">',
  ].join('');

  const sanitized = sanitizeEpubChapterHtml(rawHtml, 'OPS', assetUrlMap);
  const document = new dom.window.DOMParser().parseFromString(sanitized, 'text/html');

  assert.equal(document.querySelector('script'), null);
  assert.equal(document.querySelector('p').hasAttribute('onclick'), false);
  assert.equal(document.querySelector('p').hasAttribute('style'), false);
  assert.equal(document.querySelector('a').hasAttribute('href'), false);
  assert.equal(document.querySelectorAll('a')[1].getAttribute('target'), '_blank');
  assert.equal(document.querySelectorAll('a')[1].getAttribute('rel'), 'noopener noreferrer');
  assert.equal(document.querySelectorAll('img')[0].hasAttribute('src'), false);
  assert.equal(document.querySelectorAll('img')[1].getAttribute('src'), 'blob:https://atlas.example/cover');
});
