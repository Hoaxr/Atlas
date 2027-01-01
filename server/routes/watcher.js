const express = require('express');
const router = express.Router();
const axios = require('axios');
const watcherService = require('../services/watcherService');
const db = require('../config/database');
const { getSetting } = require('../utils/settings');

router.get('/sessions', async (req, res, next) => {
  try {
    const sessions = await watcherService.getAllSessions();
    res.json({
      status: 'success',
      data: sessions
    });
  } catch (err) {
    next(err);
  }
});

router.get('/stats', async (req, res, next) => {
  try {
    const stats = await watcherService.getStats();
    res.json({
      status: 'success',
      data: stats
    });
  } catch (err) {
    next(err);
  }
});

// Reset watcher stats
router.delete('/stats', (req, res, next) => {
  try {
    db.prepare('DELETE FROM play_history').run();
    watcherService.recordedPlayMap?.clear();
    watcherService.recordedPlaySet?.clear();
    res.json({ status: 'success', message: 'Watcher stats have been reset' });
  } catch (err) {
    next(err);
  }
});

router.get('/image', async (req, res) => {
  try {
    const { server, id } = req.query;
    let url = '';
    const headers = {};

    const buildSafeTargetUrl = (baseUrlStr, relativePath) => {
      const baseParsed = new URL(baseUrlStr);
      if (baseParsed.protocol !== 'http:' && baseParsed.protocol !== 'https:') {
        throw new Error('Invalid media server protocol');
      }
      const basePath = baseParsed.pathname.replace(/\/+$/, '');
      const targetParsed = new URL(`${basePath}${relativePath}`, baseParsed.origin);
      if (targetParsed.origin !== baseParsed.origin) {
        throw new Error('Origin mismatch');
      }
      return targetParsed.toString();
    };

    if (server === 'plex') {
      const rawPath = req.query.path;
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(rawPath || '');
      } catch {
        return res.status(400).send('Invalid path');
      }
      if (
        !decodedPath ||
        typeof decodedPath !== 'string' ||
        !decodedPath.startsWith('/') ||
        decodedPath.startsWith('//') ||
        decodedPath.includes('..') ||
        decodedPath.includes('\\') ||
        decodedPath.includes('@') ||
        decodedPath.includes('?') || // disallow query string injection
        (!decodedPath.startsWith('/photo/:/transcode') && !/^\/library\/metadata\/\d+\/(thumb|art|poster|banner)/.test(decodedPath))
      ) {
        return res.status(400).send('Invalid path');
      }
      const plexUrl = getSetting('plexUrl');
      const plexToken = getSetting('plexToken');
      if (!plexUrl || !plexToken) return res.status(404).send('Not configured');
      url = buildSafeTargetUrl(plexUrl, decodedPath);
      headers['X-Plex-Token'] = plexToken;
    } else if (server === 'jellyfin') {
      if (!id || typeof id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(id)) {
        return res.status(400).send('Invalid ID');
      }
      const jfUrl = getSetting('jellyfinUrl');
      const jfToken = getSetting('jellyfinApiKey');
      if (!jfUrl || !jfToken) return res.status(404).send('Not configured');
      url = buildSafeTargetUrl(jfUrl, `/Items/${encodeURIComponent(id)}/Images/Primary`);
      headers['Authorization'] = `MediaBrowser Token="${jfToken}"`;
      headers['X-Emby-Token'] = jfToken;
    } else if (server === 'emby') {
      if (!id || typeof id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(id)) {
        return res.status(400).send('Invalid ID');
      }
      const embyUrl = getSetting('embyUrl');
      const embyToken = getSetting('embyApiKey');
      if (!embyUrl || !embyToken) return res.status(404).send('Not configured');
      url = buildSafeTargetUrl(embyUrl, `/Items/${encodeURIComponent(id)}/Images/Primary`);
      headers['X-Emby-Token'] = embyToken;
    } else {
      return res.status(400).send('Invalid server');
    }

    const response = await axios.get(url, { headers, responseType: 'stream', timeout: 10000, maxRedirects: 0 });
    const ct = response.headers['content-type'];
    if (ct && /^image\//i.test(ct)) {
      res.setHeader('Content-Type', ct);
    } else if (ct) {
      response.data.destroy();
      return res.status(404).send('Not an image');
    }
    if (response.headers['content-length']) {
      res.setHeader('Content-Length', response.headers['content-length']);
    }
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.on('close', () => {
      if (response.data && !response.data.destroyed) response.data.destroy();
    });
    response.data.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    response.data.pipe(res);
  } catch {
    res.status(404).send('Image not found');
  }
});

module.exports = router;
