const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTorznabXml } = require('../server/services/indexerService');

test('parseTorznabXml parses Torznab/Jackett torrent RSS items accurately', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">
    <channel>
      <item>
        <title><![CDATA[Dune.Part.Two.2024.1080p.BluRay.x264-GROUP]]></title>
        <guid>https://tracker.example/details/123</guid>
        <comments>https://tracker.example/details/123</comments>
        <pubDate>Sat, 01 Jun 2024 12:00:00 +0000</pubDate>
        <size>10737418240</size>
        <enclosure url="https://tracker.example/download/123.torrent?apikey=abc&amp;pass=1" length="10737418240" type="application/x-bittorrent" />
        <torznab:attr name="category" value="2040" />
        <torznab:attr name="seeders" value="42" />
        <torznab:attr name="peers" value="50" />
        <torznab:attr name="downloadvolumefactor" value="0" />
      </item>
    </channel>
  </rss>`;

  const results = parseTorznabXml(xml, { name: 'MyJackett', type: 'jackett' });
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Dune.Part.Two.2024.1080p.BluRay.x264-GROUP');
  assert.equal(results[0].size, 10737418240);
  assert.equal(results[0].seeders, 42);
  assert.equal(results[0].leechers, 8);
  assert.equal(results[0].protocol, 'torrent');
  assert.equal(results[0].indexer, 'MyJackett');
  assert.deepEqual(results[0].indexerFlags, ['freeleech']);
  assert.deepEqual(results[0].categories, [{ id: 2040 }]);
  assert.equal(results[0].link, 'https://tracker.example/download/123.torrent?apikey=abc&pass=1');
});

test('parseTorznabXml parses Newznab Usenet RSS items accurately', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/">
    <channel>
      <item>
        <title>Andor.S01E01.1080p.WEB-DL-GRP</title>
        <guid>nzb-999</guid>
        <enclosure url="https://nzb.example/getnzb/999.nzb" length="2147483648" type="application/x-nzb" />
        <newznab:attr name="category" value="5040" />
        <newznab:attr name="size" value="2147483648" />
      </item>
    </channel>
  </rss>`;

  const results = parseTorznabXml(xml, { name: 'NZBgeek', type: 'newznab' });
  assert.equal(results.length, 1);
  assert.equal(results[0].protocol, 'usenet');
  assert.equal(results[0].size, 2147483648);
  assert.equal(results[0].indexer, 'NZBgeek');
  assert.deepEqual(results[0].categories, [{ id: 5040 }]);
});

test('parseTorznabXml handles empty or invalid input safely', () => {
  assert.deepEqual(parseTorznabXml('', { name: 'Empty', type: 'torznab' }), []);
  assert.deepEqual(parseTorznabXml(null, { name: 'Null', type: 'torznab' }), []);
});
