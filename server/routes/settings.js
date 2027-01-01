const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const axios = require('axios');
const db = require('../config/database');
const { getSetting, setSetting, isAuthEnabled, invalidateSettingsCache } = require('../utils/settings');
const { getVersionInfo } = require('../utils/version');
const downloadClientService = require('../services/downloadClientService');
const { getActiveMapping, detectMapping } = require('../services/downloadMappingService');
const { invalidateAuthCache } = require('../middleware/authMiddleware');
const requireAdmin = require('../middleware/requireAdmin');

router.get('/', (req, res, next) => {
  try {
    const tmdbApiKey = getSetting('tmdbApiKey');
    const osApiKey = getSetting('osApiKey');
    const subdlApiKey = getSetting('subdlApiKey');
    const subsourceApiKey = getSetting('subsourceApiKey');
    const geminiApiKey = getSetting('geminiApiKey');
    const deepseekApiKey = getSetting('deepseekApiKey');
    const claudeApiKey = getSetting('claudeApiKey');
    const prowlarrUrl = getSetting('prowlarrUrl');
    const prowlarrApiKey = getSetting('prowlarrApiKey');
    const translationProvider = getSetting('translationProvider') || 'gemini';
    const targetLang = getSetting('targetLang') || 'Dutch';
    let targetLangs = [];
    try { targetLangs = JSON.parse(getSetting('targetLangs') || '[]'); } catch { /* ignore */ }
    let providerLangs = ['en'];
    try { providerLangs = JSON.parse(getSetting('providerLangs') || '["en"]'); } catch { /* ignore */ }
    const autoTranslate = getSetting('autoTranslate') === 'true';
    const preferNativeBeforeTranslate = getSetting('preferNativeBeforeTranslate') === 'true';
    const simklClientId = getSetting('simklClientId');
    const simklClientSecret = getSetting('simklClientSecret');
    const simklWatchedSync = getSetting('simklWatchedSync') === 'true';
    const simklAccessToken = getSetting('simklAccessToken');
    
    // Naming config
    const renameMovies = getSetting('renameMovies') !== 'false'; // default true
    const replaceIllegalCharacters = getSetting('replaceIllegalCharacters') !== 'false'; // default true
    const colonReplacement = getSetting('colonReplacement') || 'delete';
    const standardMovieFormat = getSetting('standardMovieFormat') || '{Movie Title} ({Release Year})';
    const renameEpisodes = getSetting('renameEpisodes') !== 'false';
    const renameMusic = getSetting('renameMusic') !== 'false';
    const renameBooks = getSetting('renameBooks') !== 'false';
    const standardEpisodeFormat = getSetting('standardEpisodeFormat') || '{Show Title} - S{Season}E{Episode} - {Episode Title}';
    const seasonFolderFormat = getSetting('seasonFolderFormat') || 'Season {Season Number}';
    const seriesFolderFormat = getSetting('seriesFolderFormat') || '{Show Title}';
    
    let disabledMenuItems = [];
    try { disabledMenuItems = JSON.parse(getSetting('disabledMenuItems') || '[]'); } catch { /* ignore */ }
    if (!Array.isArray(disabledMenuItems)) disabledMenuItems = [];

    // Download Client Preferences
    const removeCompletedDownloads = getSetting('removeCompletedDownloads') === 'true'; // default false
    const deleteTorrentFiles = getSetting('deleteTorrentFiles') === 'true'; // default false
    const hideCompletedDownloads = getSetting('hideCompletedDownloads') === 'true'; // default false
    
    let downloadPathMapping = ['', ''];
    try { downloadPathMapping = JSON.parse(getSetting('downloadPathMapping') || '["", ""]'); } catch { /* ignore */ }
    
    const defaultQualityProfileId = getSetting('defaultQualityProfileId');
    
    const isAdmin = Boolean(req.user && req.user.role === 'admin');
    const mask = (val) => {
      if (!val) return '';
      if (!isAdmin) return '';
      return val;
    };
    
    const clients = isAdmin
      ? db.prepare('SELECT id, name, host, port, type, username FROM download_clients').all()
      : [];
    const indexers = isAdmin
      ? db.prepare('SELECT id, name, url, api_key, type FROM indexers').all()
      : [];
    const profiles = db.prepare('SELECT * FROM quality_profiles').all();
    const libraryPaths = isAdmin
      ? db.prepare('SELECT * FROM library_paths').all()
      : [];

    res.json({
      status: 'success',
      data: {
        tmdbApiKey: mask(tmdbApiKey),
        osApiKey: mask(osApiKey),
        subdlApiKey: mask(subdlApiKey),
        subsourceApiKey: mask(subsourceApiKey),
        geminiApiKey: mask(geminiApiKey),
        deepseekApiKey: mask(deepseekApiKey),
        claudeApiKey: mask(claudeApiKey),
        prowlarrUrl: isAdmin ? (prowlarrUrl || '') : '',
        prowlarrApiKey: mask(prowlarrApiKey),
        translationProvider,
        targetLang,
        targetLangs,
        providerLangs,
        autoTranslate,
        preferNativeBeforeTranslate,
        simklClientId: mask(simklClientId),
        simklClientSecret: mask(simklClientSecret),
        simklWatchedSync,
        simklAccessToken: mask(simklAccessToken),
        renameMovies,
        replaceIllegalCharacters,
        colonReplacement,
        standardMovieFormat,
        renameEpisodes,
        renameMusic,
        renameBooks,
        standardEpisodeFormat,
        seasonFolderFormat,
        seriesFolderFormat,
        musicArtistFolderFormat: getSetting('musicArtistFolderFormat') || '{Artist Name}',
        musicAlbumFolderFormat: getSetting('musicAlbumFolderFormat') || '{Album Title} ({Year})',
        musicTrackFileFormat: getSetting('musicTrackFileFormat') || '{TrackNumber:00} - {Track Title}',
        bookAuthorFolderFormat: getSetting('bookAuthorFolderFormat') || '{Author Name}',
        bookFolderFormat: getSetting('bookFolderFormat') || '{Book Title} ({Year})',
        bookFileFormat: getSetting('bookFileFormat') || '{Book Title}',
        writeMusicMetadata: getSetting('writeMusicMetadata') !== 'false',
        musicImportMode: getSetting('musicImportMode') || 'copy',
        musicMonitorNewReleases: getSetting('musicMonitorNewReleases') !== 'false',
        removeCompletedDownloads,
        deleteTorrentFiles,
        hideCompletedDownloads,
        downloadPathMapping: isAdmin ? downloadPathMapping : ['', ''],
        defaultQualityProfileId: defaultQualityProfileId ? parseInt(defaultQualityProfileId) : null,
        indexers,
        clients,
        profiles,
        libraryPaths,
        authEnabled: isAuthEnabled() ? 'true' : 'false',
        authUsername: isAdmin ? (getSetting('authUsername') || '') : '',
        timezone: getSetting('timezone') || '',
        plexUrl: isAdmin ? (getSetting('plexUrl') || '') : '',
        plexToken: mask(getSetting('plexToken')),
        jellyfinUrl: isAdmin ? (getSetting('jellyfinUrl') || '') : '',
        jellyfinApiKey: mask(getSetting('jellyfinApiKey')),
        embyUrl: isAdmin ? (getSetting('embyUrl') || '') : '',
        embyApiKey: mask(getSetting('embyApiKey')),
        discordWebhookUrl: mask(getSetting('discordWebhookUrl')),
        telegramBotToken: mask(getSetting('telegramBotToken')),
        telegramChatId: isAdmin ? (getSetting('telegramChatId') || '') : '',
        notifyOnGrab: getSetting('notifyOnGrab') || 'false',
        notifyOnDownload: getSetting('notifyOnDownload') || 'false',
        notifyOnPlaybackStart: getSetting('notifyOnPlaybackStart') || 'false',
        notifyOnRequest: getSetting('notifyOnRequest') || 'false',
        notifyOnPlaybackStop: getSetting('notifyOnPlaybackStop') || 'false',
        notifyOnUpgrade: getSetting('notifyOnUpgrade') || 'false',
        notifyOnDownloadFailed: getSetting('notifyOnDownloadFailed') || 'false',
        notifyOnQuarantine: getSetting('notifyOnQuarantine') || 'false',
        notifyOnRequestStatus: getSetting('notifyOnRequestStatus') || 'false',
        notifyOnRequestAvailable: getSetting('notifyOnRequestAvailable') || 'false',
        notifyOnSubtitle: getSetting('notifyOnSubtitle') || 'false',
        notifyOnLowDiskSpace: getSetting('notifyOnLowDiskSpace') || 'false',
        notifyOnBackup: getSetting('notifyOnBackup') || 'false',
        notifyOnHealthIssue: getSetting('notifyOnHealthIssue') || 'false',
        notifyOnTaskRun: getSetting('notifyOnTaskRun') || 'false',
        notifyOnFailedLogin: getSetting('notifyOnFailedLogin') || 'false',
        pushoverAppToken: mask(getSetting('pushoverAppToken')),
        pushoverUserKey: mask(getSetting('pushoverUserKey')),
        autoDeleteWatchedEnabled: getSetting('autoDeleteWatchedEnabled') === 'true',
        autoDeleteWatchedDays: getSetting('autoDeleteWatchedDays') || '',
        autoWatchUser: isAdmin ? (getSetting('autoWatchUser') || '') : '',
        autoApproveRequests: getSetting('autoApproveRequests') === 'true',
        disabledMenuItems: disabledMenuItems.filter((p) => typeof p === 'string' && p !== '/settings')
      }
    });
  } catch (e) {
    next(e);
  }
});

// ─── Setting schema ──────────────────────────────────────────────────────
// type: 'string' | 'boolean' | 'json' | 'apiKey' (masked, only saved if not ***) | 'url'
const SETTING_SCHEMA = {
  tmdbApiKey:               { type: 'apiKey' },
  osApiKey:                 { type: 'apiKey' },
  subdlApiKey:              { type: 'apiKey' },
  subsourceApiKey:          { type: 'apiKey' },
  geminiApiKey:             { type: 'apiKey' },
  deepseekApiKey:           { type: 'apiKey' },
  claudeApiKey:             { type: 'apiKey' },
  prowlarrUrl:              { type: 'url' },
  prowlarrApiKey:           { type: 'apiKey' },
  translationProvider:      { type: 'string', allowed: ['googleTranslate', 'gemini', 'deepseek', 'claude'] },
  targetLang:               { type: 'string' },
  targetLangs:              { type: 'json' },
  providerLangs:            { type: 'json' },
  autoTranslate:            { type: 'boolean' },
  preferNativeBeforeTranslate: { type: 'boolean' },
  simklClientId:            { type: 'apiKey' },
  simklClientSecret:        { type: 'apiKey' },
  simklWatchedSync:         { type: 'boolean' },
  simklAccessToken:         { type: 'apiKey' },
  renameMovies:             { type: 'boolean' },
  replaceIllegalCharacters: { type: 'boolean' },
  colonReplacement:         { type: 'string' },
  standardMovieFormat:      { type: 'string' },
  renameEpisodes:           { type: 'boolean' },
  renameMusic:              { type: 'boolean' },
  renameBooks:              { type: 'boolean' },
  standardEpisodeFormat:    { type: 'string' },
  seasonFolderFormat:       { type: 'string' },
  seriesFolderFormat:       { type: 'string' },
  musicArtistFolderFormat:  { type: 'string' },
  musicAlbumFolderFormat:   { type: 'string' },
  musicTrackFileFormat:     { type: 'string' },
  bookAuthorFolderFormat:   { type: 'string' },
  bookFolderFormat:         { type: 'string' },
  bookFileFormat:           { type: 'string' },
  writeMusicMetadata:       { type: 'boolean' },
  musicImportMode:          { type: 'string' },
  musicMonitorNewReleases:  { type: 'boolean' },
  removeCompletedDownloads: { type: 'boolean' },
  deleteTorrentFiles:       { type: 'boolean' },
  hideCompletedDownloads:   { type: 'boolean' },
  downloadPathMapping:      { type: 'json' },
  authEnabled:              { type: 'boolean' },
  authUsername:             { type: 'string' },
  plexUrl:                  { type: 'url' },
  plexToken:                { type: 'apiKey' },
  jellyfinUrl:              { type: 'url' },
  jellyfinApiKey:           { type: 'apiKey' },
  embyUrl:                  { type: 'url' },
  embyApiKey:               { type: 'apiKey' },
  discordWebhookUrl:        { type: 'webhookUrl' },
  telegramBotToken:         { type: 'apiKey' },
  telegramChatId:           { type: 'string' },
  notifyOnGrab:             { type: 'string' },
  notifyOnDownload:         { type: 'string' },
  notifyOnPlaybackStart:    { type: 'string' },
  notifyOnRequest:          { type: 'string' },
  notifyOnPlaybackStop:     { type: 'string' },
  notifyOnUpgrade:          { type: 'string' },
  notifyOnDownloadFailed:   { type: 'string' },
  notifyOnQuarantine:       { type: 'string' },
  notifyOnRequestStatus:    { type: 'string' },
  notifyOnRequestAvailable: { type: 'string' },
  notifyOnSubtitle:         { type: 'string' },
  notifyOnLowDiskSpace:     { type: 'string' },
  notifyOnBackup:           { type: 'string' },
  notifyOnHealthIssue:      { type: 'string' },
  notifyOnTaskRun:          { type: 'string' },
  notifyOnFailedLogin:      { type: 'string' },
  pushoverAppToken:         { type: 'apiKey' },
  pushoverUserKey:          { type: 'apiKey' },
  autoDeleteWatchedEnabled: { type: 'boolean' },
  autoDeleteWatchedDays:    { type: 'string' },
  autoWatchUser:            { type: 'string' },
  timezone:                 { type: 'string' },
  blockPrivateTorrentHosts: { type: 'boolean' },
  autoApproveRequests:      { type: 'boolean' },
  disabledMenuItems:        { type: 'json' },
};

const isMasked = (val) => typeof val === 'string' && (/^\*+$/.test(val) || val.startsWith('***'));

const isValidUrl = (val) => {
  if (!val || typeof val !== 'string') return false;
  return /^https?:\/\/.+/.test(val);
};

const validateAndTransform = (key, value) => {
  const schema = SETTING_SCHEMA[key];
  if (!schema) return { valid: false, reason: `Unknown setting: ${key}` };

  if (schema.type === 'apiKey') {
    if (isMasked(value)) return { valid: false, skip: true };
    if (typeof value !== 'string') return { valid: false, reason: `${key}: invalid API key format` };
    if (value === '') return { valid: false, skip: true }; // Don't overwrite an existing key with empty
    if (value.length > 500) return { valid: false, reason: `${key}: API key too long` };
    return { valid: true, transformed: value };
  }

  if (schema.type === 'url') {
    if (!value || value === '') return { valid: true, transformed: '' };
    if (!isValidUrl(value)) return { valid: false, reason: `${key}: must be a valid URL` };
    return { valid: true, transformed: value };
  }

  if (schema.type === 'webhookUrl') {
    // Secret-bearing value: never let a masked placeholder overwrite the real URL
    if (isMasked(value)) return { valid: false, skip: true };
    if (!value || value === '') return { valid: true, transformed: '' };
    if (key === 'discordWebhookUrl') {
      const { isValidDiscordWebhookUrl } = require('../services/notificationService');
      if (!isValidDiscordWebhookUrl(value)) {
        return { valid: false, reason: `${key}: must be a valid https://discord.com/api/webhooks/ URL` };
      }
      return { valid: true, transformed: value };
    }
    if (!isValidUrl(value)) return { valid: false, reason: `${key}: must be a valid URL` };
    return { valid: true, transformed: value };
  }

  if (schema.type === 'boolean') {
    return { valid: true, transformed: (value === true || value === 'true') ? 'true' : 'false' };
  }

  if (schema.type === 'json') {
    try {
      JSON.parse(JSON.stringify(value)); // validate by re-serializing
      return { valid: true, transformed: JSON.stringify(value) };
    } catch {
      return { valid: false, reason: `${key}: invalid JSON` };
    }
  }

  if (schema.type === 'string') {
    const strVal = String(value ?? '');
    if (schema.allowed && !schema.allowed.includes(strVal)) {
      return { valid: false, reason: `${key}: must be one of: ${schema.allowed.join(', ')}` };
    }
    return { valid: true, transformed: strVal };
  }

  return { valid: true, transformed: String(value ?? '') };
};

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const body = req.body;
    const errors = [];

    // Process all settings from the schema — collect valid writes first, then commit atomically
    const settingsToWrite = [];
    for (const [key] of Object.entries(SETTING_SCHEMA)) {
      if (body[key] === undefined) continue;

      if (key === 'authPassword') continue; // handled separately below

      const result = validateAndTransform(key, body[key]);
      if (result.skip) continue;
      if (!result.valid) {
        errors.push(result.reason);
        continue;
      }
      settingsToWrite.push([key, result.transformed]);
    }

    // Commit all validated settings in one transaction (#15) — nothing is persisted if validation failed
    if (errors.length === 0 && settingsToWrite.length > 0) {
      const upsertSetting = db.prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      );
      db.transaction(() => {
        for (const [key, val] of settingsToWrite) upsertSetting.run(key, String(val ?? ''));
      })();
      // Sync to the in-memory settings cache
      const { setSetting: setSettingFn } = require('../utils/settings');
      for (const [key, val] of settingsToWrite) setSettingFn(key, String(val ?? ''));
    }

    if (errors.length === 0 && body.timezone !== undefined) {
      require('../utils/airDate').invalidateTimezoneCache();
    }


    // Special: default quality profile
    if (errors.length === 0 && body.defaultQualityProfileId !== undefined) {
      setSetting('defaultQualityProfileId', body.defaultQualityProfileId);
      if (body.defaultQualityProfileId !== null) {
        db.prepare('UPDATE movies SET quality_profile_id = ? WHERE quality_profile_id IS NULL').run(body.defaultQualityProfileId);
        db.prepare('UPDATE shows SET quality_profile_id = ? WHERE quality_profile_id IS NULL').run(body.defaultQualityProfileId);
      }
    }

    // Special: auth password (needs bcrypt) — require current password and never store plaintext
    if (body.authPassword !== undefined) {
      if (typeof body.authPassword !== 'string' || body.authPassword.length < 8) {
        errors.push('New password must be a string of at least 8 characters');
      } else if (body.currentPassword === undefined || typeof body.currentPassword !== 'string') {
        errors.push('currentPassword is required to change authentication settings');
      } else {
        const targetAdmin = req.user?.id
          ? db.prepare('SELECT id, password FROM users WHERE id = ?').get(req.user.id)
          : db.prepare("SELECT id, password FROM users WHERE role = 'admin' LIMIT 1").get();
        if (targetAdmin && targetAdmin.password) {
          const valid = await bcrypt.compare(body.currentPassword, targetAdmin.password);
          if (!valid) errors.push('Current password is incorrect');
        }
      }

      if (errors.length === 0) {
        const targetAdmin = req.user?.id
          ? db.prepare('SELECT id FROM users WHERE id = ?').get(req.user.id)
          : db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
        const hashed = await bcrypt.hash(body.authPassword, 12);
        db.prepare("DELETE FROM settings WHERE key = 'authPassword'").run();
        if (targetAdmin) {
          const username = body.authUsername !== undefined ? body.authUsername : getSetting('authUsername');
          db.prepare('UPDATE users SET password = ?, username = ?, jwt_version = jwt_version + 1 WHERE id = ?').run(hashed, username, targetAdmin.id);
        } else {
          const username = body.authUsername !== undefined ? body.authUsername : 'admin';
          db.prepare("INSERT INTO users (username, password, role) VALUES (?, ?, 'admin')").run(username, hashed);
        }
      }
    }

    // Invalidate auth middleware caches after any auth-related settings change
    if (body.authEnabled !== undefined || body.authUsername !== undefined || body.authPassword !== undefined) {
      invalidateAuthCache();
    }
    if (errors.length > 0) {
      return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
    }

    res.json({ status: 'success', message: 'Settings saved successfully' });
  } catch (e) {
    next(e);
  }
});

const BLOCKED_META_HOSTS = new Set(['metadata.google.internal', 'metadata.goog']);
const BLOCKED_IP_RANGES = new Set(['linkLocal', 'unspecified', 'multicast', 'reserved', 'carrierGradeNat']);

const isBlockedIp = (ip) => {
  try {
    let addr = ipaddr.parse(ip);
    if (addr.kind() === 'ipv6' && addr.isIPv4MappedAddress()) {
      addr = addr.toIPv4Address();
    }
    return BLOCKED_IP_RANGES.has(addr.range());
  } catch {
    return true;
  }
};

const ipaddr = require('ipaddr.js');
const dnsPromises = require('dns').promises;

const assertSafeServiceUrl = async (rawUrl) => {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, message: 'Invalid URL format' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { ok: false, message: 'Only http and https protocols are allowed' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: 'Embedded URL credentials are not allowed' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_META_HOSTS.has(host)) {
    return { ok: false, message: 'Access to cloud metadata or link-local addresses is prohibited' };
  }
  if (ipaddr.isValid(host)) {
    if (isBlockedIp(host)) {
      return { ok: false, message: 'Access to cloud metadata or link-local addresses is prohibited' };
    }
  } else {
    try {
      const addrs = await dnsPromises.lookup(host, { all: true });
      if (addrs.some((a) => isBlockedIp(a.address))) {
        return { ok: false, message: 'Access to cloud metadata or link-local addresses is prohibited' };
      }
    } catch {
      // Allow DNS failure to fail naturally during connection test
    }
  }
  return { ok: true, parsed, host };
};

router.post('/prowlarr/test', requireAdmin, async (req, res) => {
  try {
    const { url, apiKey } = req.body;
    if (!url || !apiKey) return res.status(400).json({ status: 'error', message: 'Missing URL or API Key' });

    let finalApiKey = apiKey;
    const isMasked = (val) => val && /^\*+$/.test(val);
    if (isMasked(apiKey)) {
      finalApiKey = getSetting('prowlarrApiKey') || apiKey;
    }

    const safeCheck = await assertSafeServiceUrl(url);
    if (!safeCheck.ok) {
      return res.status(400).json({ status: 'error', message: safeCheck.message });
    }

    const basePath = safeCheck.parsed.pathname.replace(/\/+$/, '');
    const targetUrl = new URL(`${basePath}/api/v1/system/status`, safeCheck.parsed.origin).toString();
    const result = await axios.get(targetUrl, {
      headers: { 'X-Api-Key': finalApiKey },
      maxRedirects: 0,
      signal: AbortSignal.timeout(5000)
    });
    
    if (result.status === 200) {
      res.json({ status: 'success', message: 'Connected to Prowlarr successfully' });
    } else {
      res.status(400).json({ status: 'error', message: 'Failed to connect to Prowlarr' });
    }
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

router.post('/media-server/test', requireAdmin, async (req, res) => {
  try {
    const { type, url, apiKey } = req.body;
    if (!type || !url || !apiKey) return res.status(400).json({ status: 'error', message: 'Missing type, URL, or API Key' });

    let finalApiKey = apiKey;
    const _isMasked = (val) => val && (/^\*+$/.test(val) || val.startsWith('***'));
    if (_isMasked(apiKey)) {
      if (type === 'plex') finalApiKey = getSetting('plexToken') || '';
      else if (type === 'jellyfin') finalApiKey = getSetting('jellyfinApiKey') || '';
      else if (type === 'emby') finalApiKey = getSetting('embyApiKey') || '';
    }

    if (!finalApiKey) {
      return res.status(400).json({ status: 'error', message: `No API key stored for ${type}. Please enter and save your API key first.` });
    }

    const safeCheck = await assertSafeServiceUrl(url);
    if (!safeCheck.ok) {
      return res.status(400).json({ status: 'error', message: safeCheck.message });
    }

    const base = url.replace(/\/$/, '');
    const axiosCfg = { timeout: 5000, maxRedirects: 0, validateStatus: () => true };

    if (type === 'plex') {
      const result = await axios.get(`${base}/identity`, {
        ...axiosCfg,
        headers: { 'X-Plex-Token': finalApiKey, 'Accept': 'application/json' },
      });
      if (result.status === 200) return res.json({ status: 'success', message: 'Connected to Plex successfully' });
      return res.status(400).json({ status: 'error', message: `Plex returned HTTP ${result.status} — check your URL and token` });
    } else if (type === 'jellyfin' || type === 'emby') {
      const label = type === 'jellyfin' ? 'Jellyfin' : 'Emby';
      const result = await axios.get(`${base}/System/Info`, {
        ...axiosCfg,
        headers: {
          'Authorization': `MediaBrowser Token="${finalApiKey}"`,
          'X-Emby-Token': finalApiKey,
        },
      });
      if (result.status === 200) return res.json({ status: 'success', message: `Connected to ${label} successfully` });
      if (result.status === 401) return res.status(400).json({ status: 'error', message: `${label} rejected the API key (401 Unauthorized) — check your API key` });
      return res.status(400).json({ status: 'error', message: `${label} returned HTTP ${result.status}` });
    }

    res.status(400).json({ status: 'error', message: `Unknown media server type: ${type}` });
  } catch (err) {
    const msg = err.code === 'ECONNREFUSED' ? 'Connection refused — is the server running?'
              : err.code === 'ETIMEDOUT'    ? 'Connection timed out — check the URL and firewall'
              : err.code === 'ENOTFOUND'    ? 'Hostname not found — check the URL'
              : err.message;
    res.status(500).json({ status: 'error', message: msg });
  }
});

// Test external service/provider connection
router.post('/service/test', requireAdmin, async (req, res) => {
  try {
    const { service, apiKey } = req.body;
    if (!service) {
      return res.status(400).json({ status: 'error', message: 'Service name is required' });
    }

    const _isMasked = (val) => val && (/^\*+$/.test(val) || val.startsWith('***'));
    let key = apiKey;

    if (!key || _isMasked(key)) {
      const keyMap = {
        gemini: 'geminiApiKey',
        deepseek: 'deepseekApiKey',
        claude: 'claudeApiKey',
        opensubtitles: 'osApiKey',
        subdl: 'subdlApiKey',
        subsource: 'subsourceApiKey',
        tmdb: 'tmdbApiKey',
        simkl: 'simklClientId',
      };
      if (keyMap[service]) {
        key = getSetting(keyMap[service]) || '';
      }
    }

    if (!key) {
      return res.status(400).json({ status: 'error', message: `No API key provided or stored for ${service}.` });
    }

    if (service === 'gemini') {
      try {
        const r = await axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`, { timeout: 8000 });
        if (r.status === 200 && Array.isArray(r.data?.models)) {
          return res.json({ status: 'success', message: 'Connected to Gemini successfully' });
        }
      } catch (err) {
        if (err.response?.status === 429 || err.message?.includes('429') || err.message?.toLowerCase().includes('quota')) {
          return res.json({ status: 'warning', message: 'Quota limit reached (Connected)' });
        }
        if (err.response?.status === 400 || err.response?.status === 403) {
          return res.status(400).json({ status: 'error', message: 'Invalid Gemini API key' });
        }
        return res.status(400).json({ status: 'error', message: err.response?.data?.error?.message || err.message || 'Gemini test failed' });
      }
    } else if (service === 'deepseek') {
      try {
        const r = await axios.post('https://api.deepseek.com/v1/chat/completions', {
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: 'Reply with OK' }],
          max_tokens: 5
        }, { headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, timeout: 10000 });
        if (r.status === 200) {
          return res.json({ status: 'success', message: 'Connected to DeepSeek successfully' });
        }
      } catch (err) {
        if (err.response?.status === 401 || err.response?.status === 403) {
          return res.status(400).json({ status: 'error', message: 'Invalid DeepSeek API key' });
        }
        if (err.response?.status === 429) {
          return res.json({ status: 'warning', message: 'DeepSeek quota / rate limit reached' });
        }
        return res.status(400).json({ status: 'error', message: err.response?.data?.error?.message || err.message || 'DeepSeek test failed' });
      }
    } else if (service === 'claude') {
      try {
        const r = await axios.post('https://api.anthropic.com/v1/messages', {
          model: 'claude-3-haiku-20240307',
          max_tokens: 5,
          messages: [{ role: 'user', content: 'OK' }]
        }, {
          headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
          timeout: 10000
        });
        if (r.status === 200) {
          return res.json({ status: 'success', message: 'Connected to Claude successfully' });
        }
      } catch (err) {
        if (err.response?.status === 401 || err.response?.status === 403) {
          return res.status(400).json({ status: 'error', message: 'Invalid Claude API key' });
        }
        if (err.response?.status === 429) {
          return res.json({ status: 'warning', message: 'Claude rate limit reached' });
        }
        return res.status(400).json({ status: 'error', message: err.response?.data?.error?.message || err.message || 'Claude test failed' });
      }
    } else if (service === 'opensubtitles') {
      try {
        const r = await axios.get('https://api.opensubtitles.com/api/v1/subtitles', {
          headers: { 'Api-Key': key, 'User-Agent': 'Atlas v1.0' },
          params: { tmdb_id: 603, languages: 'en' },
          timeout: 8000
        });
        if (r.status === 200) {
          return res.json({ status: 'success', message: 'Connected to OpenSubtitles successfully' });
        }
        return res.status(400).json({ status: 'error', message: r.data?.message || 'OpenSubtitles test failed' });
      } catch (err) {
        if (err.response?.status === 401 || err.response?.status === 403) {
          return res.status(400).json({ status: 'error', message: 'Invalid OpenSubtitles API key' });
        }
        return res.status(400).json({ status: 'error', message: err.response?.data?.message || err.message || 'OpenSubtitles test failed' });
      }
    } else if (service === 'subdl') {
      try {
        const r = await axios.get('https://api.subdl.com/api/v1/me', { params: { api_key: key }, timeout: 8000 });
        if (r.data?.status) {
          return res.json({ status: 'success', message: 'Connected to SubDL successfully' });
        }
        return res.status(400).json({ status: 'error', message: r.data?.error || 'Invalid SubDL key' });
      } catch (err) {
        return res.status(400).json({ status: 'error', message: err.response?.data?.error || err.message || 'SubDL test failed' });
      }
    } else if (service === 'subsource') {
      try {
        const r = await axios.get('https://api.subsource.net/api/v1/movies/search', {
          params: { api_key: key, searchType: 'text', q: 'Inception' },
          validateStatus: () => true,
          timeout: 8000
        });
        if (r.status === 200 && r.data?.success !== false) {
          return res.json({ status: 'success', message: 'Connected to SubSource successfully' });
        }
        return res.status(400).json({ status: 'error', message: r.data?.message || `SubSource returned HTTP ${r.status}` });
      } catch (err) {
        return res.status(400).json({ status: 'error', message: err.response?.data?.message || err.message || 'SubSource test failed' });
      }
    } else if (service === 'tmdb') {
      try {
        const isJwt = key.startsWith('ey');
        const reqConfig = isJwt
          ? { headers: { Authorization: `Bearer ${key}` }, timeout: 8000 }
          : { params: { api_key: key }, timeout: 8000 };
        const r = await axios.get('https://api.themoviedb.org/3/configuration', reqConfig);
        if (r.status === 200) {
          return res.json({ status: 'success', message: 'Connected to TMDB successfully' });
        }
        return res.status(400).json({ status: 'error', message: r.data?.status_message || 'TMDB test failed' });
      } catch (err) {
        return res.status(400).json({ status: 'error', message: err.response?.data?.status_message || err.message || 'TMDB test failed' });
      }
    } else if (service === 'simkl') {
      try {
        const simklId = key;
        const simklToken = getSetting('simklAccessToken');
        if (!simklId) {
          return res.status(400).json({ status: 'error', message: 'Simkl Client ID is required' });
        }
        if (simklToken) {
          const r = await axios.get('https://api.simkl.com/users/settings', {
            headers: {
              'simkl-api-key': simklId,
              'Authorization': `Bearer ${simklToken}`
            },
            timeout: 8000
          });
          if (r.status === 200) {
            const username = r.data?.user?.name || '';
            return res.json({ status: 'success', message: `Connected to Simkl successfully${username ? ` (${username})` : ''}` });
          }
          return res.status(400).json({ status: 'error', message: 'Simkl connection test failed' });
        } else {
          const r = await axios.get(`https://api.simkl.com/oauth/pin?client_id=${simklId}`, {
            timeout: 8000
          });
          if (r.status === 200 && r.data?.user_code) {
            return res.json({ status: 'success', message: 'Simkl Client ID is valid' });
          }
          return res.status(400).json({ status: 'error', message: 'Invalid Simkl Client ID' });
        }
      } catch (err) {
        if (err.response?.status === 401) {
          return res.status(400).json({ status: 'error', message: 'Simkl authorization expired. Please reconnect.' });
        }
        return res.status(400).json({ status: 'error', message: err.response?.data?.message || err.message || 'Simkl test failed' });
      }
    } else {
      return res.status(400).json({ status: 'error', message: `Unsupported service: ${service}` });
    }

    res.json({ status: 'success', message: `Connected to ${service} successfully` });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

// Plex OAuth PIN flow

function getPlexClientId() {
  let clientId = getSetting('plexClientId');
  if (!clientId) {
    clientId = crypto.randomUUID();
    setSetting('plexClientId', clientId);
  }
  return clientId;
}

router.post('/plex/pin', requireAdmin, async (req, res, next) => {
  try {
    const clientId = getPlexClientId();

    const response = await axios.post('https://plex.tv/api/v2/pins', null, {
      headers: {
        'Accept': 'application/json',
        'X-Plex-Product': 'Atlas',
        'X-Plex-Client-Identifier': clientId
      },
      params: {
        strong: true
      },
      timeout: 10000
    });

    const { id, code } = response.data;

    // Store the pin ID temporarily so we can poll it
    res.json({
      status: 'success',
      data: {
        pinId: id,
        code: code,
        clientId: clientId,
        authUrl: `https://app.plex.tv/auth#?clientID=${encodeURIComponent(clientId)}&code=${encodeURIComponent(code)}&context%5Bdevice%5D%5Bproduct%5D=Atlas`
      }
    });
  } catch (err) {
    next(err);
  }
});

router.get('/plex/pin/:pinId', requireAdmin, async (req, res, next) => {
  try {
    const clientId = getPlexClientId();
    const { pinId } = req.params;
    if (!/^\d+$/.test(String(pinId))) {
      return res.status(400).json({ status: 'error', message: 'Invalid pin ID' });
    }

    const response = await axios.get(`https://plex.tv/api/v2/pins/${pinId}`, {
      headers: {
        'Accept': 'application/json',
        'X-Plex-Client-Identifier': clientId
      },
      timeout: 5000
    });

    const { authToken, expiresAt } = response.data;

    if (authToken) {
      // Auto-discover the Plex server URL using the token
      try {
        const resourcesRes = await axios.get('https://plex.tv/api/v2/resources?includeHttps=1', {
          headers: {
            'Accept': 'application/json',
            'X-Plex-Token': authToken,
            'X-Plex-Client-Identifier': clientId
          },
          timeout: 5000
        });

        const servers = resourcesRes.data || [];
        // Find the first owned Plex Media Server (owned can be 1, "1", or true)
        const server = servers.find(s =>
          s.provides?.includes('server') &&
          (s.owned === true || s.owned === 1 || s.owned === '1')
        );
        // Prefer local connection, fall back to first available
        const connections = server?.connections || [];
        const localConn = connections.find(c => c.local);
        const plexUrl = (localConn || connections[0])?.uri || '';

        console.log('[PlexOAuth] Discovered Plex server URL:', plexUrl || '(none found)');

        return res.json({
          status: 'success',
          data: {
            authorized: true,
            authToken,
            plexUrl
          }
        });
      } catch {
        // Still return token even if we can't discover the server URL
        return res.json({
          status: 'success',
          data: {
            authorized: true,
            authToken,
            plexUrl: ''
          }
        });
      }
    }

    res.json({
      status: 'success',
      data: {
        authorized: false,
        expiresAt
      }
    });
  } catch (err) {
    const status = err.response?.status;
    if (status === 404) {
      // PIN expired or invalid — gracefully return unauthorized
      return res.json({
        status: 'success',
        data: { authorized: false, expired: true }
      });
    }
    if (status === 429) {
      // Rate limited — tell frontend to try again later
      return res.json({
        status: 'success',
        data: { authorized: false, retryAfter: parseInt(err.response.headers['retry-after'] || '10', 10) }
      });
    }
    next(err);
  }
});

// Download Clients
const normalizeDownloadClientHost = (host) => {
  let normalized = String(host || '').trim().toLowerCase();
  while (normalized.endsWith('/')) normalized = normalized.slice(0, -1);
  return normalized.startsWith('http://') || normalized.startsWith('https://')
    ? normalized
    : `http://${normalized}`;
};

const saveDownloadClient = ({ name, host, port, username, password, type }) => {
  const normalizedHost = normalizeDownloadClientHost(host);
  const normalizedType = type || 'qbittorrent';
  const normalizedUsername = typeof username === 'string' ? username.trim() : '';
  const portNumber = Number.isFinite(parseInt(port, 10)) ? parseInt(port, 10) : null;
  const savedPassword = typeof password === 'string' ? password : null;

  return db.transaction(() => {
    const matches = db.prepare(`
      SELECT id, host, password FROM download_clients
      WHERE lower(COALESCE(type, 'qbittorrent')) = lower(?)
        AND COALESCE(port, 0) = COALESCE(?, 0)
        AND COALESCE(username, '') = ?
      ORDER BY id DESC
    `).all(normalizedType, portNumber, normalizedUsername)
      .filter((client) => normalizeDownloadClientHost(client.host) === normalizedHost);

    if (matches.length > 0) {
      const existing = matches[0];
      db.prepare(`
        UPDATE download_clients
        SET name = ?, host = ?, port = ?, username = ?, password = ?, type = ?
        WHERE id = ?
      `).run(name.trim(), host.trim(), portNumber, normalizedUsername, savedPassword ?? existing.password, normalizedType, existing.id);

      if (matches.length > 1) {
        db.prepare(`DELETE FROM download_clients WHERE id IN (${matches.slice(1).map(() => '?').join(',')})`)
          .run(...matches.slice(1).map((client) => client.id));
      }

      return { id: existing.id, alreadyConfigured: true };
    }

    const result = db.prepare(`
      INSERT INTO download_clients (name, host, port, username, password, type)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(name.trim(), host.trim(), portNumber, normalizedUsername, savedPassword || '', normalizedType);
    return { id: result.lastInsertRowid, alreadyConfigured: false };
  })();
};

router.post('/clients', requireAdmin, (req, res) => {
  const { name, host, port, username, password, type } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ status: 'error', message: 'Client name is required' });
  }
  const hostStr = typeof host === 'string' ? host.trim() : '';
  if (!hostStr || !(/^(https?:\/\/[\w.-]+(:\d+)?)(\/.*)?$/.test(hostStr) || /^[\w.-]+(:\d+)?$/.test(hostStr))) {
    return res.status(400).json({ status: 'error', message: 'Host must be a valid URL (http(s)://host) or a host[:port] address' });
  }
  const result = saveDownloadClient({ name, host: hostStr, port, username, password, type });
  res.json({ status: 'success', data: result });
});

router.put('/clients/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT id, password FROM download_clients WHERE id = ?').get(req.params.id);
  if (!existing) {
    return res.status(404).json({ status: 'error', message: 'Download client not found' });
  }
  const { name, host, port, username, password, type } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ status: 'error', message: 'Client name is required' });
  }
  const hostStr = typeof host === 'string' ? host.trim() : '';
  if (!hostStr || !(/^(https?:\/\/[\w.-]+(:\d+)?)(\/.*)?$/.test(hostStr) || /^[\w.-]+(:\d+)?$/.test(hostStr))) {
    return res.status(400).json({ status: 'error', message: 'Host must be a valid URL (http(s)://host) or a host[:port] address' });
  }
  const portNumber = Number.isFinite(parseInt(port, 10)) ? parseInt(port, 10) : null;
  const nextPassword = typeof password === 'string' && password.length > 0 ? password : existing.password;
  const normalizedType = typeof type === 'string' && type.trim() ? type.trim() : 'qbittorrent';
  const normalizedUsername = typeof username === 'string' ? username : '';

  db.prepare(`
    UPDATE download_clients
    SET name = ?, host = ?, port = ?, username = ?, password = ?, type = ?
    WHERE id = ?
  `).run(name.trim(), hostStr, portNumber, normalizedUsername, nextPassword, normalizedType, existing.id);

  res.json({ status: 'success', data: { id: existing.id } });
});

router.post('/clients/test', requireAdmin, async (req, res, next) => {
  try {
    const { id, host, port, username, password, type } = req.body;
    const hostStr = typeof host === 'string' ? host.trim() : '';
    if (!hostStr || !(/^(https?:\/\/[\w.-]+(:\d+)?)(\/.*)?$/.test(hostStr) || /^[\w.-]+(:\d+)?$/.test(hostStr))) {
      return res.status(400).json({ status: 'error', message: 'Host must be a valid URL (http(s)://host) or a host[:port] address' });
    }
    if (!['qbittorrent', 'transmission', 'deluge', 'nzbget', 'sabnzbd'].includes(type)) {
      return res.status(400).json({ status: 'error', message: 'Invalid download client type' });
    }
    const portNum = Number.parseInt(port, 10);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return res.status(400).json({ status: 'error', message: 'Port must be between 1 and 65535' });
    }

    let resolvedPassword = typeof password === 'string' ? password : '';
    if (!resolvedPassword && id) {
      const existing = db.prepare('SELECT password FROM download_clients WHERE id = ?').get(id);
      if (existing?.password) resolvedPassword = existing.password;
    }

    const result = await downloadClientService.testClientConnection({
      host: hostStr,
      port: portNum,
      username: typeof username === 'string' ? username : '',
      password: resolvedPassword,
      type,
    });
    res.json({
      status: result.status === 'connected' ? 'success' : 'error',
      message: result.message || 'Connection test failed',
    });
  } catch (error) {
    next(error);
  }
});

const ALLOWED_INDEXER_TYPES = new Set(['torznab', 'newznab', 'jackett']);

const validateIndexerUrl = (rawUrl) => {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, message: 'Invalid URL format' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { ok: false, message: 'Only http and https protocols are allowed' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: 'Embedded URL credentials are not allowed' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (
    !host ||
    BLOCKED_META_HOSTS.has(host) ||
    (ipaddr.isValid(host) && isBlockedIp(host))
  ) {
    return { ok: false, message: 'Access to cloud metadata or link-local addresses is prohibited' };
  }
  let cleanUrl = parsed.toString();
  while (cleanUrl.endsWith('/')) cleanUrl = cleanUrl.slice(0, -1);
  return { ok: true, url: cleanUrl, parsed };
};

router.post('/indexers', requireAdmin, (req, res) => {
  const { name, url, apiKey, api_key, type } = req.body;
  const cleanType = String(type || '').toLowerCase();
  if (!ALLOWED_INDEXER_TYPES.has(cleanType)) {
    return res.status(400).json({ status: 'error', message: 'Invalid indexer type (torznab, newznab, or jackett)' });
  }
  if (!String(name || '').trim()) {
    return res.status(400).json({ status: 'error', message: 'Indexer name is required' });
  }
  const check = validateIndexerUrl(url);
  if (!check.ok) {
    return res.status(400).json({ status: 'error', message: check.message });
  }
  const key = String(apiKey ?? api_key ?? '').trim();
  const result = db
    .prepare('INSERT INTO indexers (name, url, api_key, type) VALUES (?, ?, ?, ?)')
    .run(String(name).trim(), check.url, key, cleanType);
  res.json({ status: 'success', data: { id: result.lastInsertRowid } });
});

router.put('/indexers/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM indexers WHERE id = ?').get(req.params.id);
  if (!existing) {
    return res.status(404).json({ status: 'error', message: 'Indexer not found' });
  }
  const { name, url, apiKey, api_key, type } = req.body;
  const cleanType = String(type || existing.type).toLowerCase();
  if (!ALLOWED_INDEXER_TYPES.has(cleanType)) {
    return res.status(400).json({ status: 'error', message: 'Invalid indexer type' });
  }
  const cleanName = String(name ?? existing.name).trim();
  if (!cleanName) {
    return res.status(400).json({ status: 'error', message: 'Indexer name is required' });
  }
  const check = validateIndexerUrl(url ?? existing.url);
  if (!check.ok) {
    return res.status(400).json({ status: 'error', message: check.message });
  }
  const rawKey = apiKey ?? api_key;
  const finalKey = rawKey !== undefined && !/^\*+$/.test(String(rawKey)) ? String(rawKey).trim() : existing.api_key;
  db.prepare('UPDATE indexers SET name = ?, url = ?, api_key = ?, type = ? WHERE id = ?').run(
    cleanName,
    check.url,
    finalKey,
    cleanType,
    req.params.id
  );
  res.json({ status: 'success' });
});

router.delete('/indexers/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM indexers WHERE id = ?').run(req.params.id);
  res.json({ status: 'success' });
});

router.post('/indexers/test', requireAdmin, async (req, res) => {
  try {
    const { id, url, apiKey, api_key } = req.body;
    const check = validateIndexerUrl(url);
    if (!check.ok) {
      return res.status(400).json({ status: 'error', message: check.message });
    }
    const dnsSafe = await assertSafeServiceUrl(check.url);
    if (!dnsSafe.ok) {
      return res.status(400).json({ status: 'error', message: dnsSafe.message });
    }
    let testUrl = check.url;
    let finalKey = String(apiKey ?? api_key ?? '').trim();
    if (id) {
      const existing = db.prepare('SELECT url, api_key FROM indexers WHERE id = ?').get(id);
      if (existing?.url && (!url || check.url === existing.url)) {
        testUrl = existing.url;
      }
      // Only substitute a stored API key when the target origin matches the saved indexer origin
      let sameOrigin = false;
      try {
        sameOrigin = Boolean(existing?.url && new URL(testUrl).origin === new URL(existing.url).origin);
      } catch { sameOrigin = false; }
      if (sameOrigin && existing?.api_key && (!finalKey || /^\*+$/.test(finalKey))) {
        finalKey = existing.api_key;
      }
    }

    const targetUrl = new URL(testUrl);
    targetUrl.searchParams.set('t', 'caps');
    if (finalKey) targetUrl.searchParams.set('apikey', finalKey);

    const response = await axios.get(targetUrl.toString(), {
      timeout: 8000,
      maxRedirects: 0,
      headers: { 'User-Agent': 'Atlas/1.0' },
      responseType: 'text',
    });
    const body = String(response.data || '');
    if (/<error\b/i.test(body)) {
      const descM = body.match(/description=["']([^"']+)["']/i);
      return res.status(400).json({ status: 'error', message: descM ? descM[1] : 'Indexer returned an API error' });
    }
    if (!/<(caps|rss)\b/i.test(body)) {
      return res.status(400).json({ status: 'error', message: 'Endpoint did not return valid Torznab/Newznab XML' });
    }
    res.json({ status: 'success', message: 'Connected to indexer!' });
  } catch (err) {
    res.status(err.response?.status || 502).json({
      status: 'error',
      message: err.response?.status ? `Indexer returned HTTP ${err.response.status}` : err.message || 'Connection failed',
    });
  }
});

router.delete('/clients/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM download_clients WHERE id = ?').run(req.params.id);
  res.json({ status: 'success' });
});

router.get('/clients/test', requireAdmin, async (req, res) => {
  try {
    const clients = db.prepare('SELECT * FROM download_clients').all();
    const statuses = {};
    for (const c of clients) {
      try {
        const result = await downloadClientService.testClientConnection(c);
        statuses[c.id] = result.status === 'connected' ? 'live' : 'offline';
      } catch {
        statuses[c.id] = 'offline';
      }
    }
    res.json({ status: 'success', data: statuses });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

router.get('/naming/detect', requireAdmin, (req, res) => {
  try {
    const { detectNamingFromLibrary } = require('../services/namingDetectionService');
    res.json({ status: 'success', data: detectNamingFromLibrary() });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message || 'Failed to detect naming formats' });
  }
});

router.get('/clients/mapping-status', requireAdmin, (req, res) => {
  try {
    res.json({ status: 'success', data: getActiveMapping() });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

router.get('/clients/detect-mapping', requireAdmin, async (req, res) => {
  try {
    res.json({ status: 'success', data: await detectMapping() });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

// Quality Profiles
router.post('/profiles', requireAdmin, (req, res) => {
  const { name, preferred_resolution, qualities, cutoff, upgrade_allowed, media_type } = req.body;
  const qStr = qualities ? JSON.stringify(qualities) : JSON.stringify(['1080p']);
  const result = db.prepare('INSERT INTO quality_profiles (name, preferred_resolution, qualities, cutoff, upgrade_allowed, media_type) VALUES (?, ?, ?, ?, ?, ?)').run(
    name, preferred_resolution || '1080p', qStr, cutoff || '1080p', upgrade_allowed === undefined ? 1 : upgrade_allowed ? 1 : 0, media_type || 'both'
  );
  res.json({ status: 'success', data: { id: result.lastInsertRowid } });
});

router.put('/profiles/:id', requireAdmin, (req, res) => {
  const { name, preferred_resolution, qualities, cutoff, upgrade_allowed, media_type } = req.body;
  const qStr = qualities ? JSON.stringify(qualities) : JSON.stringify(['1080p']);
  db.prepare('UPDATE quality_profiles SET name = ?, preferred_resolution = ?, qualities = ?, cutoff = ?, upgrade_allowed = ?, media_type = ? WHERE id = ?').run(
    name, preferred_resolution || '1080p', qStr, cutoff || '1080p', upgrade_allowed === undefined ? 1 : upgrade_allowed ? 1 : 0, media_type || 'both', req.params.id
  );
  res.json({ status: 'success' });
});

router.delete('/profiles/:id', requireAdmin, (req, res) => {
  db.transaction(() => {
    db.prepare('DELETE FROM quality_profiles WHERE id = ?').run(req.params.id);
    db.prepare('UPDATE movies SET quality_profile_id = NULL WHERE quality_profile_id = ?').run(req.params.id);
    db.prepare('UPDATE shows SET quality_profile_id = NULL WHERE quality_profile_id = ?').run(req.params.id);
    if (getSetting('defaultQualityProfileId') && String(getSetting('defaultQualityProfileId')) === String(req.params.id)) {
      setSetting('defaultQualityProfileId', '');
    }
  })();
  res.json({ status: 'success' });
});
// Issues Endpoint
router.get('/issues', async (req, res) => {
  try {
    const issues = [];
    
    // Check TMDB
    const tmdbApiKey = getSetting('tmdbApiKey');
    if (!tmdbApiKey) {
      issues.push({
        id: 'tmdb_key_missing',
        type: 'error',
        message: 'TMDB API Key is missing. Media metadata and searches will not work.',
        actionText: 'Configure TMDB',
        actionLink: '/settings'
      });
    }

    // Check Simkl Auth
    const simklWatchedSync = getSetting('simklWatchedSync') === 'true';
    const simklToken = getSetting('simklAccessToken');
    const simklClientId = getSetting('simklClientId');
    if (simklWatchedSync && (!simklToken || !simklClientId)) {
      issues.push({
        id: 'simkl_token_missing',
        type: 'warning',
        message: 'Simkl Watched Sync is enabled but no Client ID or account is connected.',
        actionText: 'Connect Simkl',
        actionLink: '/settings'
      });
    } else if (simklWatchedSync && simklToken && simklClientId) {
      const simklService = require('../services/simklService');
      const stats = await simklService.getUserStats();
      if (stats.authError) {
        issues.push({
          id: 'simkl_token_expired',
          type: 'error',
          message: 'Simkl authentication expired or invalid. Watched sync will fail.',
          actionText: 'Reconnect Simkl',
          actionLink: '/settings?tab=connections'
        });
      } else if (stats.error) {
        issues.push({
          id: 'simkl_check_failed',
          type: 'warning',
          message: 'Could not verify Simkl right now. Your connection credentials are still configured.',
          actionText: 'View Simkl Settings',
          actionLink: '/settings'
        });
      }
    }

    // Check Indexers (Prowlarr or direct Torznab/Newznab/Jackett)
    const prowlarrUrl = getSetting('prowlarrUrl');
    const prowlarrApiKey = getSetting('prowlarrApiKey');
    const directIndexersCount = db.prepare('SELECT count(*) as count FROM indexers').get().count;
    if ((!prowlarrUrl || !prowlarrApiKey) && directIndexersCount === 0) {
      issues.push({
        id: 'no_indexers',
        type: 'warning',
        message: 'No indexers are configured. You will not be able to search for releases.',
        actionText: 'Configure Indexer',
        actionLink: '/settings?tab=indexers'
      });
    }

    // Check Clients
    const clients = db.prepare('SELECT * FROM download_clients').all();
    if (clients.length === 0) {
      issues.push({
        id: 'no_clients',
        type: 'error',
        message: 'No download client configured. Media cannot be downloaded.',
        actionText: 'Add Download Client',
        actionLink: '/settings'
      });
    } else {
      // Check Client Connectivity
      for (const c of clients) {
        try {
          const result = await downloadClientService.testClientConnection(c);
          if (result.status !== 'connected') {
            issues.push({
              id: `client_offline_${c.id}`,
              type: 'error',
              message: `Download client "${c.name}" (${c.type}) is unreachable. Please check the URL and port.`,
              actionText: 'Check Settings',
              actionLink: '/settings'
            });
          }
        } catch {
          issues.push({
            id: `client_offline_${c.id}`,
            type: 'error',
            message: `Download client "${c.name}" (${c.type}) is unreachable. Please check the URL and port.`,
            actionText: 'Check Settings',
            actionLink: '/settings'
          });
        }
      }
    }

    // Check Library Paths
    const libraryPaths = db.prepare('SELECT * FROM library_paths').all();
    
    if (libraryPaths.length > 0) {

      for (const lp of libraryPaths) {
        try {
          const stat = await fsp.stat(lp.path);
          if (!stat.isDirectory()) {
            issues.push({
              id: `mount_not_dir_${lp.id}`,
              type: 'error',
              message: `Library path "${lp.path}" is not a directory. Check your configuration.`,
              actionText: 'Fix Path',
              actionLink: '/settings'
            });
            continue;
          }

          // Downloads path is expected to be empty — skip empty check
          if (lp.type === 'downloads') continue;

          // Simple fast check: is the directory completely empty?
          // (This catches unmounted docker volumes which appear as empty folders)
          const entries = await fsp.readdir(lp.path);
          if (entries.length === 0) {
            issues.push({
              id: `mount_empty_${lp.id}`,
              type: 'warning',
              message: `Library path "${lp.path}" appears completely empty. Check that your mount is connected.`,
              actionText: 'View Paths',
              actionLink: '/settings'
            });
          }
        } catch (err) {
          issues.push({
            id: `mount_unreachable_${lp.id}`,
            type: 'error',
            message: `Library path "${lp.path}" is unreachable: ${err.message}. Make sure the mount is connected and accessible.`,
            actionText: 'Check Mounts',
            actionLink: '/settings'
          });
        }
      }
    }

    res.json({ status: 'success', data: issues });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

// Combined system status — API keys, client connections, and service health
router.get('/status', async (req, res) => {
  const services = {};
  const errors = [];

  // Helper: test a service and record result
  const test = async (name, label, testFn) => {
    try {
      const result = await testFn();
      services[name] = result;
    } catch (e) {
      const isQuota = e.response?.status === 429 ||
                      e.message?.includes('429') ||
                      e.message?.toLowerCase().includes('quota') ||
                      e.message?.toLowerCase().includes('rate limit');
      if (isQuota) {
        services[name] = { status: 'warning', message: 'Quota limit reached (Connected)' };
      } else {
        services[name] = { status: 'error', message: e.message };
        errors.push({ name: label, message: e.message });
      }
    }
  };

  // ---- API Key checks ----

  // TMDB
  const tmdbKey = getSetting('tmdbApiKey');
  if (tmdbKey) {
    await test('tmdb', 'TMDB', async () => {
      const r = await axios.get('https://api.themoviedb.org/3/configuration', {
        params: { api_key: tmdbKey }, timeout: 5000
      });
      return { status: r.status === 200 ? 'connected' : 'error' };
    });
  } else {
    services.tmdb = { status: 'unconfigured' };
  }

  // Simkl
  const simklId = getSetting('simklClientId');
  const simklToken = getSetting('simklAccessToken');
  if (simklId) {
    await test('simkl', 'Simkl', async () => {
      if (simklToken) {
        try {
          const r = await axios.get('https://api.simkl.com/users/settings', {
            headers: {
              'simkl-api-key': simklId,
              'Authorization': `Bearer ${simklToken}`
            },
            timeout: 5000
          });
          return { status: r.status === 200 ? 'connected' : 'error' };
        } catch (e) {
          if (e.response?.status === 401) {
            throw new Error('Unauthorized (Please reconnect in Settings)', { cause: e });
          }
          throw e;
        }
      } else {
        const r = await axios.get(`https://api.simkl.com/oauth/pin?client_id=${simklId}`, {
          timeout: 5000
        });
        return { status: r.status === 200 ? 'connected' : 'error' };
      }
    });
  } else {
    services.simkl = { status: 'unconfigured' };
  }

  // OpenSubtitles
  const osKey = getSetting('osApiKey');
  if (osKey) {
    await test('opensubtitles', 'OpenSubtitles', async () => {
      const r = await axios.get('https://api.opensubtitles.com/api/v1/subtitles', {
        headers: { 'Api-Key': osKey, 'User-Agent': 'Atlas/1.0' },
        params: { tmdb_id: 27205, languages: 'en', limit: 1 },
        timeout: 5000
      });
      return { status: r.status === 200 ? 'connected' : 'error' };
    });
  } else {
    services.opensubtitles = { status: 'unconfigured' };
  }

  // SubDL
  const subdlKey = getSetting('subdlApiKey');
  if (subdlKey) {
    await test('subdl', 'SubDL', async () => {
      const r = await axios.get('https://api.subdl.com/api/v1/me', { params: { api_key: subdlKey }, timeout: 5000 });
      return { status: r.data?.status ? 'connected' : 'error' };
    });
  } else {
    services.subdl = { status: 'unconfigured' };
  }

  // SubSource
  const subsourceKey = getSetting('subsourceApiKey');
  if (subsourceKey) {
    await test('subsource', 'SubSource', async () => {
      const r = await axios.get('https://api.subsource.net/api/v1/movies/search', {
        params: { api_key: subsourceKey, searchType: 'text', q: 'Inception' },
        validateStatus: () => true,
        timeout: 5000
      });
      return { status: r.status === 200 ? 'connected' : 'error' };
    });
  } else {
    services.subsource = { status: 'unconfigured' };
  }

  // Gemini
  const geminiKey = getSetting('geminiApiKey');
  if (geminiKey) {
    await test('gemini', 'Gemini', async () => {
      // Validate key using Google's models metadata endpoint.
      // This costs 0 generation quota, avoids rate limits, and directly tests API key validity.
      try {
        const r = await axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${geminiKey}`, {
          timeout: 5000
        });
        if (r.status === 200 && Array.isArray(r.data?.models)) {
          return { status: 'connected', message: 'Connected' };
        }
      } catch (err) {
        if (err.response?.status === 429 || err.message?.includes('429') || err.message?.toLowerCase().includes('quota')) {
          return { status: 'warning', message: 'Quota limit reached (Connected)' };
        }
        if (err.response?.status === 400 || err.response?.status === 403) {
          throw new Error('Invalid API key', { cause: err });
        }
        throw new Error(err.response?.data?.error?.message || err.message || 'Gemini API test failed', { cause: err });
      }
      return { status: 'connected', message: 'Connected' };
    });
  } else {
    services.gemini = { status: 'unconfigured' };
  }

  // DeepSeek
  const deepseekKey = getSetting('deepseekApiKey');
  if (deepseekKey) {
    await test('deepseek', 'DeepSeek', async () => {
      const r = await axios.post('https://api.deepseek.com/v1/chat/completions', {
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'Reply with just OK' }],
        max_tokens: 5
      }, { headers: { Authorization: `Bearer ${deepseekKey}`, 'Content-Type': 'application/json' }, timeout: 10000 });
      return { status: r.status === 200 ? 'connected' : 'error' };
    });
  } else {
    services.deepseek = { status: 'unconfigured' };
  }

  // Claude
  const claudeKey = getSetting('claudeApiKey');
  if (claudeKey) {
    await test('claude', 'Claude', async () => {
      const r = await axios.post('https://api.anthropic.com/v1/messages', {
        model: 'claude-3-haiku-20240307',
        max_tokens: 5,
        messages: [{ role: 'user', content: 'Reply: OK' }]
      }, { headers: { 'x-api-key': claudeKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' }, timeout: 10000 });
      return { status: r.status === 200 ? 'connected' : 'error' };
    });
  } else {
    services.claude = { status: 'unconfigured' };
  }

  // ---- Download Clients ----
  const clients = db.prepare('SELECT * FROM download_clients').all();
  services.downloadClients = [];
  for (const c of clients) {
    try {
      const result = await downloadClientService.testClientConnection(c);
      if (result.status === 'connected') {
        services.downloadClients.push({ name: c.name, status: 'connected' });
      } else {
        services.downloadClients.push({ name: c.name, status: 'error', message: result.message });
      }
    } catch {
      services.downloadClients.push({ name: c.name, status: 'error', message: 'Unreachable' });
    }
  }

  // ---- Indexers (Prowlarr + Direct) ----
  const prowlUrl = getSetting('prowlarrUrl');
  const prowlKey = getSetting('prowlarrApiKey');
  const directIdxCount = db.prepare('SELECT count(*) as count FROM indexers').get().count;
  const indexerConfigured = Boolean((prowlUrl && prowlKey) || directIdxCount > 0);
  services.indexers = { 
    count: (prowlUrl && prowlKey ? 1 : 0) + directIdxCount, 
    status: indexerConfigured ? 'connected' : 'unconfigured',
    isProwlarr: Boolean(prowlUrl && prowlKey)
  };

  // ---- Library ----
  const movieCount = db.prepare('SELECT count(*) as count FROM movies').get().count;
  const showCount = db.prepare('SELECT count(*) as count FROM shows').get().count;
  services.library = { movies: movieCount, shows: showCount };

  // ---- System Issues ----
  const libraryPaths = db.prepare('SELECT * FROM library_paths').all();
  const mountEntries = [];
  const mountIssues = [];

  if (libraryPaths.length > 0) {
    for (const lp of libraryPaths) {
      let status = 'healthy';
      let issue = null;
      try {
        const stat = await fsp.stat(lp.path);
        if (!stat.isDirectory()) {
          status = 'error';
          issue = 'Not a directory';
          mountIssues.push({ path: lp.path, issue });
        } else if (lp.type !== 'downloads') {
          const entries = await fsp.readdir(lp.path);
          if (entries.length === 0) {
            status = 'warning';
            issue = 'Empty or disconnected';
            mountIssues.push({ path: lp.path, issue });
          }
        }
      } catch (err) {
        status = 'error';
        issue = `Unreachable: ${err.message}`;
        mountIssues.push({ path: lp.path, issue });
      }
      mountEntries.push({ path: lp.path, type: lp.type, status, issue });
    }
  }
  services.mounts = { paths: libraryPaths.length, entries: mountEntries, issues: mountIssues };

  const version = getVersionInfo();

  res.json({ status: 'success', data: { services, errors, version } });
});

// System version endpoint
router.get('/version', (req, res) => {
  res.json({ status: 'success', data: getVersionInfo() });
});

// Database Backup - stream a consistent VACUUM INTO snapshot of the SQLite database
router.get('/backup', requireAdmin, (req, res, next) => {
  const eventBus = require('../services/eventBus');
  let snapshotPath = null;
  const cleanupSnapshot = () => {
    if (snapshotPath) {
      const target = snapshotPath;
      snapshotPath = null;
      try { if (fs.existsSync(target)) fs.unlinkSync(target); } catch { /* ignore */ }
    }
  };
  try {
    const dbPath = path.join(__dirname, '../data/database.sqlite');
    if (!fs.existsSync(dbPath)) {
      return res.status(404).json({ status: 'error', message: 'Database file not found' });
    }

    snapshotPath = path.join(path.dirname(dbPath), `backup-export-${Date.now()}-${process.pid}.sqlite`);
    db.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}';`);

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="atlas-backup-${timestamp}.sqlite"`);

    const stream = fs.createReadStream(snapshotPath);
    stream.on('error', (streamErr) => {
      cleanupSnapshot();
      if (!res.headersSent) next(streamErr);
    });
    res.on('close', cleanupSnapshot);
    res.on('finish', () => {
      cleanupSnapshot();
      eventBus.success('Database backup completed', { message: 'Database backup downloaded successfully.' });
    });
    stream.pipe(res);
  } catch (e) {
    cleanupSnapshot();
    eventBus.error('Database backup failed', { error: e.message });
    next(e);
  }
});

// Database Restore - upload a SQLite file (base64 in JSON — needs a bigger body limit than the global 500kb)
// The parser is applied by index.js so this handler can be reused there above the global limit.
const restoreHandler = async (req, res, next) => {
  let tempPath = null;
  try {
    // Simple approach: accept base64 encoded file in JSON body
    const { data } = req.body;
    if (!data) {
      return res.status(400).json({ status: 'error', message: 'No database data provided' });
    }

    const buffer = Buffer.from(data, 'base64');
    if (buffer.length < 16 || buffer.toString('utf8', 0, 15) !== 'SQLite format 3') {
      return res.status(400).json({ status: 'error', message: 'Invalid SQLite database file header' });
    }

    const dbPath = path.join(__dirname, '../data/database.sqlite');

    // Write to a temp file and integrity-check it before touching the live DB
    tempPath = path.join(path.dirname(dbPath), `restore-${Date.now()}.sqlite`);
    fs.writeFileSync(tempPath, buffer);

    const { DatabaseSync } = require('node:sqlite');
    let probe;
    try {
      probe = new DatabaseSync(tempPath, { readOnly: true });
      const check = probe.prepare('PRAGMA integrity_check').get();
      if (!check || Object.values(check)[0] !== 'ok') {
        fs.unlinkSync(tempPath);
        tempPath = null;
        return res.status(400).json({ status: 'error', message: `Uploaded file failed integrity check: ${check ? Object.values(check)[0] : 'unknown'}` });
      }
    } finally {
      if (probe) probe.close();
    }

    // Create a consistent standalone safety backup using VACUUM INTO before closing/swapping
    const backupPath = path.join(__dirname, `../data/database-backup-${Date.now()}.sqlite`);
    let backupCreated = false;
    if (fs.existsSync(dbPath)) {
      db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}';`);
      backupCreated = true;
    }

    // Stop scheduled jobs and close the live DB connection BEFORE deleting WAL sidecars and swapping files
    try {
      require('../utils/cronRegistry').stopAll();
    } catch { /* ignore */ }
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch { /* ignore */ }
    try {
      db.close();
    } catch { /* ignore */ }

    try {
      for (const suffix of ['-wal', '-shm']) {
        const sidecar = dbPath + suffix;
        if (fs.existsSync(sidecar)) {
          try { fs.unlinkSync(sidecar); } catch { /* ignore */ }
        }
      }
      fs.renameSync(tempPath, dbPath);
      tempPath = null;
    } catch (swapErr) {
      console.error('[restore] Failed during database swap:', swapErr);
      if (backupCreated && fs.existsSync(backupPath)) {
        try {
          fs.copyFileSync(backupPath, dbPath);
          console.log('[restore] Successfully restored live DB from backup after swap failure.');
        } catch (rollbackErr) {
          console.error('[restore] CRITICAL: Rollback failed:', rollbackErr);
        }
      }
      setTimeout(() => process.exit(1), 250);
      throw swapErr;
    }

    invalidateSettingsCache();

    console.log(`[restore] Database restored from upload (previous copy saved as ${path.basename(backupPath)}). Restarting server...`);
    res.json({ status: 'success', message: 'Restore complete — server is restarting', restartRequired: true });
    setTimeout(() => process.exit(0), 250); // docker restart policy brings the server back with restored data
  } catch (e) {
    next(e);
  } finally {
    if (tempPath && fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
    }
  }
};

// Database Purge Endpoint
router.post('/database/purge', requireAdmin, async (req, res, next) => {
  try {
    const { mode = 'library' } = req.body;
    const dbPath = path.join(__dirname, '../data/database.sqlite');

    // 1. Automatically create a consistent standalone safety backup before purging
    const backupPath = path.join(__dirname, `../data/database-backup-${Date.now()}.sqlite`);
    if (fs.existsSync(dbPath)) {
      try {
        db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}';`);
        console.log(`[purge] Safety backup created at: ${path.basename(backupPath)}`);
      } catch (bErr) {
        console.warn('[purge] Safety backup warning:', bErr.message);
      }
    }

    if (mode === 'full') {
      // Full Factory Reset: purge all tables except schema_migrations
      const fullTables = [
        'movies', 'shows', 'episodes', 'collections', 'movie_collections',
        'music_artists', 'music_albums', 'music_tracks', 'music_requests',
        'book_progress', 'book_files', 'books', 'book_authors',
        'requests', 'play_history', 'watch_history', 'watched_tmdb',
        'subtitle_jobs', 'subtitle_tracks', 'unmanaged_files', 'logs',
        'indexer_stats', 'tracker_dismissed_episodes', 'library_paths',
        'download_clients', 'indexers', 'release_profiles', 'users', 'settings'
      ];

      db.transaction(() => {
        for (const tbl of fullTables) {
          try {
            db.exec(`DELETE FROM ${tbl};`);
          } catch (tblErr) {
            console.warn(`[purge] Table ${tbl} delete warning:`, tblErr.message);
          }
        }
      })();

      invalidateSettingsCache();
      try {
        const { invalidateAuthCache } = require('../middleware/authMiddleware');
        invalidateAuthCache();
      } catch { /* ignore */ }

      try {
        db.exec('VACUUM;');
      } catch (vacErr) {
        console.warn('[purge] VACUUM warning:', vacErr.message);
      }

      console.log('[purge] Full factory database purge completed.');
      return res.json({
        status: 'success',
        message: 'Database completely purged. Atlas has been reset to its initial state.',
        mode: 'full',
        safetyBackup: path.basename(backupPath)
      });
    }

    // Default mode: 'library' — purge media, history, and requests while preserving users, settings, and connections
    const libraryTables = [
      'movies', 'shows', 'episodes', 'collections', 'movie_collections',
      'music_artists', 'music_albums', 'music_tracks', 'music_requests',
      'book_progress', 'book_files', 'books', 'book_authors',
      'requests', 'play_history', 'watch_history', 'watched_tmdb',
      'subtitle_jobs', 'subtitle_tracks', 'unmanaged_files', 'logs',
      'indexer_stats', 'tracker_dismissed_episodes'
    ];

    db.transaction(() => {
      for (const tbl of libraryTables) {
        try {
          db.exec(`DELETE FROM ${tbl};`);
        } catch (tblErr) {
          console.warn(`[purge] Table ${tbl} delete warning:`, tblErr.message);
        }
      }
    })();

    try {
      db.exec('VACUUM;');
    } catch (vacErr) {
      console.warn('[purge] VACUUM warning:', vacErr.message);
    }

    console.log('[purge] Library data and history purged successfully.');
    return res.json({
      status: 'success',
      message: 'Library data, history, and logs have been purged.',
      mode: 'library',
      safetyBackup: path.basename(backupPath)
    });
  } catch (err) {
    console.error('[purge] Error during database purge:', err);
    next(err);
  }
});

// ─── Feature 5: Task Schedule Editor ─────────────────────────────────────────

const DEFAULT_SCHEDULES = {
  search_cycle:      '0 * * * *',     // Every hour
  update_ratings:    '0 0 * * *',     // Daily midnight
  update_air_dates:  '0 1 * * *',     // Daily 1 AM
  simkl_watched_sync:'0 */6 * * *',   // Every 6 hours
  library_scan:      '0 3 * * *',     // Daily 3 AM
};

router.get('/schedules', (req, res, next) => {
  try {
    const schedules = {};
    for (const [taskId, defaultCron] of Object.entries(DEFAULT_SCHEDULES)) {
      const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(`schedule_${taskId}`);
      schedules[taskId] = row ? row.value : defaultCron;
    }
    res.json({ status: 'success', data: schedules });
  } catch (e) { next(e); }
});

router.post('/schedules', requireAdmin, (req, res, next) => {
  try {
    const { schedules } = req.body; // { taskId: cronString, ... }
    if (!schedules || typeof schedules !== 'object') {
      return res.status(400).json({ status: 'error', message: 'schedules object required' });
    }
    const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [taskId, cron] of Object.entries(schedules)) {
      if (DEFAULT_SCHEDULES[taskId]) {
        stmt.run(`schedule_${taskId}`, cron);
      }
    }
    try {
      const automationService = require('../services/automationService');
      if (typeof automationService.rescheduleAll === 'function') {
        automationService.rescheduleAll(schedules);
      }
    } catch { /* service may not be loaded yet */ }
    res.json({ status: 'success', message: 'Schedules saved' });
  } catch (e) { next(e); }
});

router.post('/test-notification', requireAdmin, async (req, res) => {
  try {
    const notificationService = require('../services/notificationService');
    const { trigger = 'default', ...overrides } = req.body || {};
    await notificationService.testNotification(trigger, overrides);
    res.json({ status: 'success', message: 'Test notification sent' });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message || 'Failed to send test notification' });
  }
});

router.post('/telegram/test', requireAdmin, async (req, res) => {
  try {
    let { botToken, chatId } = req.body;
    const _isMasked = (val) => val && (/^\*+$/.test(val) || val.startsWith('***'));

    if (!botToken || _isMasked(botToken)) {
      botToken = getSetting('telegramBotToken');
    }
    if (!chatId || _isMasked(chatId)) {
      chatId = getSetting('telegramChatId');
    }

    if (!botToken || !chatId) {
      return res.status(400).json({
        status: 'error',
        message: 'Both Telegram Bot Token and Chat ID are required'
      });
    }

    const text = '🎉 *Atlas Test Notification*\n\nYour Telegram integration is configured and working perfectly!';
    const logoPath = path.resolve(__dirname, '../../assets/logo.png');
    let photoSent = false;

    if (fs.existsSync(logoPath)) {
      try {
        const logoBuffer = fs.readFileSync(logoPath);
        const boundary = `----AtlasTelegram${Date.now()}`;
        const parts = [];
        parts.push(Buffer.from(`--${boundary}\r\n`));
        parts.push(Buffer.from('Content-Disposition: form-data; name="chat_id"\r\n\r\n'));
        parts.push(Buffer.from(chatId, 'utf-8'));
        parts.push(Buffer.from(`\r\n--${boundary}\r\n`));
        parts.push(Buffer.from('Content-Disposition: form-data; name="caption"\r\n\r\n'));
        parts.push(Buffer.from(text, 'utf-8'));
        parts.push(Buffer.from(`\r\n--${boundary}\r\n`));
        parts.push(Buffer.from('Content-Disposition: form-data; name="parse_mode"\r\n\r\n'));
        parts.push(Buffer.from('Markdown', 'utf-8'));
        parts.push(Buffer.from(`\r\n--${boundary}\r\n`));
        parts.push(Buffer.from('Content-Disposition: form-data; name="photo"; filename="atlas-logo.png"\r\n'));
        parts.push(Buffer.from('Content-Type: image/png\r\n\r\n'));
        parts.push(logoBuffer);
        parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));

        const body = Buffer.concat(parts);
        const photoRes = await axios.post(`https://api.telegram.org/bot${botToken}/sendPhoto`, body, {
          headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
          timeout: 10000
        });
        if (photoRes.data?.ok) {
          photoSent = true;
          return res.json({ status: 'success', message: 'Test message sent to Telegram successfully' });
        }
      } catch {
        // Fall back to text message
      }
    }

    if (!photoSent) {
      const response = await axios.post(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        chat_id: chatId,
        text,
        parse_mode: 'Markdown'
      }, { timeout: 10000 });

      if (response.data?.ok) {
        return res.json({ status: 'success', message: 'Test message sent to Telegram successfully' });
      }

      return res.status(400).json({
        status: 'error',
        message: response.data?.description || 'Telegram API returned an unexpected response'
      });
    }
  } catch (err) {
    const errorMsg = err.response?.data?.description || err.response?.data?.error || err.message || 'Failed to send Telegram test message';
    return res.status(400).json({
      status: 'error',
      message: `Telegram error: ${errorMsg}`
    });
  }
});

router.post('/discord/test', requireAdmin, async (req, res) => {
  try {
    let { webhookUrl } = req.body;
    const _isMasked = (val) => val && (/^\*+$/.test(val) || val.startsWith('***'));

    if (!webhookUrl || _isMasked(webhookUrl)) {
      webhookUrl = getSetting('discordWebhookUrl');
    }

    if (!webhookUrl) {
      return res.status(400).json({
        status: 'error',
        message: 'Discord Webhook URL is required'
      });
    }

    const { normalizeDiscordWebhookUrl } = require('../services/notificationService');
    const safeWebhookUrl = normalizeDiscordWebhookUrl(webhookUrl);
    if (!safeWebhookUrl) {
      return res.status(400).json({ status: 'error', message: 'Must be a valid https://discord.com/api/webhooks/ URL' });
    }

    const embed = {
      title: 'Atlas Test Notification',
      description: 'Your Discord webhook integration is configured and working perfectly!',
      color: 3447003,
      timestamp: new Date().toISOString(),
      footer: { text: 'Atlas Media Manager' }
    };

    const response = await axios.post(safeWebhookUrl, { embeds: [embed] }, { timeout: 10000, maxRedirects: 0 });
    if (response.status === 200 || response.status === 204) {
      return res.json({ status: 'success', message: 'Test notification sent to Discord successfully' });
    }

    return res.status(400).json({ status: 'error', message: `Discord returned HTTP ${response.status}` });
  } catch (err) {
    const errorMsg = err.response?.data?.message || err.message || 'Failed to send Discord test message';
    return res.status(400).json({ status: 'error', message: `Discord error: ${errorMsg}` });
  }
});

router.post('/pushover/test', requireAdmin, async (req, res) => {
  try {
    let { appToken, userKey } = req.body;
    const _isMasked = (val) => val && (/^\*+$/.test(val) || val.startsWith('***'));

    if (!appToken || _isMasked(appToken)) {
      appToken = getSetting('pushoverAppToken');
    }
    if (!userKey || _isMasked(userKey)) {
      userKey = getSetting('pushoverUserKey');
    }

    if (!appToken || !userKey) {
      return res.status(400).json({
        status: 'error',
        message: 'Both Pushover App Token and User Key are required'
      });
    }

    const response = await axios.post('https://api.pushover.net/1/messages.json', null, {
      params: {
        token: appToken,
        user: userKey,
        title: 'Atlas Test Notification',
        message: 'Your Pushover integration is configured and working perfectly!'
      },
      timeout: 10000,
      validateStatus: () => true
    });

    if (response.status === 200 && response.data?.status === 1) {
      return res.json({ status: 'success', message: 'Test message sent to Pushover successfully' });
    }

    const errDetail = response.data?.errors?.join(', ') || `Pushover returned HTTP ${response.status}`;
    return res.status(400).json({ status: 'error', message: `Pushover error: ${errDetail}` });
  } catch (err) {
    const errorMsg = err.response?.data?.errors?.join(', ') || err.response?.data?.message || err.message || 'Failed to send Pushover test message';
    return res.status(400).json({ status: 'error', message: `Pushover error: ${errorMsg}` });
  }
});

module.exports = router;
module.exports.restoreHandler = restoreHandler;
module.exports.saveDownloadClient = saveDownloadClient;

