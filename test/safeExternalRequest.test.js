const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('dns').promises;
const { getSafeExternalUrl, validateSafeExternalUrl } = require('../server/services/imageService');

test('safe external URL validation rejects non-public IPv4 and IPv6 ranges', async () => {
  const nonPublicUrls = [
    'http://192.0.2.1',
    'http://100.64.0.1',
    'http://[fec0::1]',
    'http://[64:ff9b:1::a00:1]',
    'http://[2001:20::1]',
    'http://[::ffff:10.0.0.1]',
  ];

  for (const url of nonPublicUrls) {
    await assert.rejects(validateSafeExternalUrl(url), /private IP addresses is forbidden/i);
  }

  await assert.doesNotReject(validateSafeExternalUrl('http://8.8.8.8'));
  await assert.doesNotReject(validateSafeExternalUrl('http://[2001:4860:4860::8888]'));
});

test('safe external URL validation rejects a hostname with any non-public DNS answer', async () => {
  const originalLookup = dns.lookup;
  dns.lookup = async () => [
    { address: '8.8.8.8', family: 4 },
    { address: '192.168.1.1', family: 4 },
  ];

  try {
    await assert.rejects(
      validateSafeExternalUrl('http://mixed-addresses.example'),
      /non-public network range|private or special-use network range/i
    );
  } finally {
    dns.lookup = originalLookup;
  }
});

test('safe external requests pin DNS results and validate every redirect', async () => {
  const originalLookup = dns.lookup;
  const addresses = new Map([
    ['subtitles.example', '93.184.216.34'],
    ['cdn.example', '1.1.1.1'],
  ]);
  const requests = [];
  dns.lookup = async (hostname) => [{ address: addresses.get(hostname), family: 4 }];

  try {
    const adapter = async (config) => {
      const requestUrl = new URL(config.url);
      const agent = requestUrl.protocol === 'https:' ? config.httpsAgent : config.httpAgent;
      const pinnedAddress = await new Promise((resolve, reject) => {
        agent.options.lookup(requestUrl.hostname, {}, (error, address) => {
          if (error) reject(error);
          else resolve(address);
        });
      });

      requests.push({ url: requestUrl.toString(), pinnedAddress, maxRedirects: config.maxRedirects, proxy: config.proxy });
      if (requests.length === 1) {
        return {
          data: Buffer.alloc(0),
          status: 302,
          statusText: 'Found',
          headers: { location: 'https://cdn.example/subtitle.srt' },
          config,
          request: {},
        };
      }

      return {
        data: Buffer.from('subtitle'),
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        request: {},
      };
    };

    const response = await getSafeExternalUrl('https://subtitles.example/start', {
      adapter,
      responseType: 'arraybuffer',
      timeout: 30000,
    });

    assert.equal(response.status, 200);
    assert.deepEqual(requests, [
      { url: 'https://subtitles.example/start', pinnedAddress: '93.184.216.34', maxRedirects: 0, proxy: false },
      { url: 'https://cdn.example/subtitle.srt', pinnedAddress: '1.1.1.1', maxRedirects: 0, proxy: false },
    ]);

    let requestCount = 0;
    const redirectToPrivateAddress = async (config) => {
      requestCount++;
      return {
        data: Buffer.alloc(0),
        status: 302,
        statusText: 'Found',
        headers: { location: 'http://127.0.0.1/private' },
        config,
        request: {},
      };
    };

    await assert.rejects(
      getSafeExternalUrl('https://subtitles.example/start', {
        adapter: redirectToPrivateAddress,
        responseType: 'arraybuffer',
      }),
      /private IP addresses is forbidden/
    );
    assert.equal(requestCount, 1);
  } finally {
    dns.lookup = originalLookup;
  }
});
