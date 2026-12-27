const axios = require('axios');
const FormData = require('form-data');

const http = axios.create({ timeout: 10000 });

// Cookie cache keyed by client endpoint — re-authenticated only on 401/403
const sessions = new Map();
const sessionKey = (client) => `${client.host}:${client.port}`;

const lastErrorLog = new Map();
const ERROR_LOG_COOLDOWN = 60 * 1000; // Log at most once per minute per host:port

const login = async (client) => {
  const key = sessionKey(client);
  try {
    const response = await http.post(`${client.host}:${client.port}/api/v2/auth/login`,
      `username=${encodeURIComponent(client.username)}&password=${encodeURIComponent(client.password)}`,
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    if (lastErrorLog.has(key)) {
      console.log(`[qBittorrent] Connection restored to ${client.host}:${client.port}`);
      lastErrorLog.delete(key);
    }
    return response.headers['set-cookie'] ? response.headers['set-cookie'][0] : null;
  } catch (err) {
    const now = Date.now();
    const last = lastErrorLog.get(key) || 0;
    if (now - last > ERROR_LOG_COOLDOWN) {
      console.warn(`[qBittorrent] Login/connect failed (${client.host}:${client.port}): ${err.message}`);
      lastErrorLog.set(key, now);
    }
    return null;
  }
};

const authenticate = async (client) => {
  let cookie = sessions.get(sessionKey(client));
  if (!cookie) {
    cookie = await login(client);
    if (!cookie) throw new Error('Failed to authenticate with qBittorrent');
    sessions.set(sessionKey(client), cookie);
  }
  return cookie;
};

const authedRequest = async (client, requestFn) => {
  const cookie = await authenticate(client);
  try {
    return await requestFn(cookie);
  } catch (err) {
    if ([401, 403].includes(err.response?.status)) {
      sessions.delete(sessionKey(client));
      const freshCookie = await login(client);
      if (!freshCookie) throw new Error('Failed to re-authenticate with qBittorrent', { cause: err });
      sessions.set(sessionKey(client), freshCookie);
      return await requestFn(freshCookie);
    }
    throw err;
  }
};

const VALID_TORRENT_HASH = /^[a-fA-F0-9]{32,64}(?:\|[a-fA-F0-9]{32,64})*$/;
const assertValidHash = (hash) => {
  if (typeof hash !== 'string' || !VALID_TORRENT_HASH.test(hash)) {
    throw new Error('Invalid torrent hash format');
  }
};

const redactUrl = (raw) => {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`;
  } catch {
    return raw.split('?')[0];
  }
};

const addTorrent = async (client, torrentUrl, type = 'movie') => {
  await authedRequest(client, async (cookie) => {
    const formData = new FormData();
    let finalUrl = torrentUrl;

    if (/^https?:/.test(torrentUrl)) {
      try {
        const torrentRes = await http.get(torrentUrl, {
          responseType: 'arraybuffer',
          timeout: 15000,
          maxRedirects: 0,
          maxContentLength: 20 * 1024 * 1024,
          validateStatus: (status) => status >= 200 && status < 400
        });
        if (torrentRes.status >= 300 && torrentRes.status < 400 && torrentRes.headers.location) {
          finalUrl = torrentRes.headers.location;
        } else if (torrentRes.data && torrentRes.data.length > 0) {
          formData.append('torrents', Buffer.from(torrentRes.data), 'download.torrent');
          finalUrl = null;
        }
      } catch (fetchErr) {
        console.warn(`[qBittorrent] Direct .torrent fetch failed (${fetchErr.message}) — falling back to passing URL directly to client`);
        finalUrl = torrentUrl;
      }
    }
    if (finalUrl) formData.append('urls', finalUrl);
    formData.append('savepath', '/downloads');
    const category = type === 'music' ? 'music' : type === 'tv' ? 'tv' : 'movies';
    formData.append('category', category);
    formData.append('tags', category);

    try {
      await http.post(`${client.host}:${client.port}/api/v2/torrents/add`, formData, {
        headers: { ...formData.getHeaders(), 'Cookie': cookie }
      });
    } catch (err) {
      // 409 Conflict means the torrent is already present in qBittorrent's download queue
      if (err.response?.status === 409 || err.response?.data === 'Conflict' || /already/i.test(err.response?.data || '')) {
        console.log(`[qBittorrent] Torrent is already present in download client: ${redactUrl(finalUrl || torrentUrl)}`);
        return true;
      }
      throw err;
    }
  });
  return true;
};

const getTorrents = async (client) => {
  const response = await authedRequest(client, (cookie) =>
    http.get(`${client.host}:${client.port}/api/v2/torrents/info`, {
      headers: { 'Cookie': cookie },
      params: { filter: 'all' }
    })
  );
  // Normalize progress from qBittorrent's native 0-1 scale to 0-100
  return response.data.map(t => ({ ...t, progress: Math.round(t.progress * 10000) / 100 }));
};

const getTransferInfo = async (client) => {
  const response = await authedRequest(client, (cookie) =>
    http.get(`${client.host}:${client.port}/api/v2/transfer/info`, {
      headers: { 'Cookie': cookie }
    })
  );
  return response.data;
};

const pauseTorrent = async (client, hash) => {
  assertValidHash(hash);
  const body = new URLSearchParams({ hashes: hash }).toString();
  await authedRequest(client, async (cookie) => {
    try {
      await http.post(`${client.host}:${client.port}/api/v2/torrents/pause`,
        body,
        { headers: { 'Cookie': cookie, 'Content-Type': 'application/x-www-form-urlencoded' } }
      );
    } catch (err) {
      if ([401, 403].includes(err.response?.status)) throw err;
      await http.post(`${client.host}:${client.port}/api/v2/torrents/stop`,
        body,
        { headers: { 'Cookie': cookie, 'Content-Type': 'application/x-www-form-urlencoded' } }
      );
    }
  });
  return true;
};

const resumeTorrent = async (client, hash) => {
  assertValidHash(hash);
  const body = new URLSearchParams({ hashes: hash }).toString();
  await authedRequest(client, async (cookie) => {
    try {
      await http.post(`${client.host}:${client.port}/api/v2/torrents/resume`,
        body,
        { headers: { 'Cookie': cookie, 'Content-Type': 'application/x-www-form-urlencoded' } }
      );
    } catch (err) {
      if ([401, 403].includes(err.response?.status)) throw err;
      await http.post(`${client.host}:${client.port}/api/v2/torrents/start`,
        body,
        { headers: { 'Cookie': cookie, 'Content-Type': 'application/x-www-form-urlencoded' } }
      );
    }
  });
  return true;
};

const getTorrentFiles = async (client, hash) => {
  assertValidHash(hash);
  const response = await authedRequest(client, (cookie) =>
    http.get(`${client.host}:${client.port}/api/v2/torrents/files`, {
      headers: { 'Cookie': cookie },
      params: { hash }
    })
  );
  return response.data || [];
};

const deleteTorrent = async (client, hash, deleteFiles = false) => {
  assertValidHash(hash);
  const body = new URLSearchParams({ hashes: hash, deleteFiles: String(Boolean(deleteFiles)) }).toString();
  await authedRequest(client, (cookie) =>
    http.post(`${client.host}:${client.port}/api/v2/torrents/delete`,
      body,
      { headers: { 'Cookie': cookie, 'Content-Type': 'application/x-www-form-urlencoded' } }
    )
  );
  return true;
};

const testConnection = async (client) => {
  try {
    const cookie = await login(client);
    if (!cookie) return { status: 'error', message: 'Authentication failed' };
    sessions.set(sessionKey(client), cookie);
    const info = await http.get(`${client.host}:${client.port}/api/v2/app/version`, {
      headers: { 'Cookie': cookie }, timeout: 5000
    });
    return { status: 'connected', message: `qBittorrent v${info.data}` };
  } catch (e) {
    return { status: 'error', message: e.message };
  }
};

module.exports = { login, addTorrent, getTorrents, getTransferInfo, getTorrentFiles, pauseTorrent, resumeTorrent, deleteTorrent, testConnection };
