require('dotenv').config();

// ── Kill any orphaned ffprobe processes from previous runs ──
try {
  require('child_process').execSync('killall ffprobe 2>/dev/null || true', { timeout: 2000 });
} catch { /* ignore */ }

// ── Fail fast if JWT_SECRET is missing — must happen before any module load ──
if (!process.env.JWT_SECRET) {
  console.error('[FATAL] JWT_SECRET environment variable is not set. Refusing to start.');
  process.exit(1);
}

const express = require('express');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');
const compression = require('compression');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const { rateLimit } = require('express-rate-limit');
const db = require('./config/database');
const apiRoutes = require('./routes/api');
const settingsRoutes = require('./routes/settings');
const tmdbRoutes = require('./routes/tmdb');
const simklRoutes = require('./routes/simkl');
const simklService = require('./services/simklService');
const libraryRoutes = require('./routes/library/index');
const tasksRoutes = require('./routes/tasks');
const clientsRoutes = require('./routes/clients');
const authRoutes = require('./routes/auth');
const trailerRoutes = require('./routes/trailer');
const releaseProfilesRoutes = require('./routes/releaseProfiles');
const usersRoutes = require('./routes/users');
const requestsRoutes = require('./routes/requests');
const webhooksRoutes = require('./routes/webhooks');
const watcherRoutes = require('./routes/watcher');
const watcherService = require('./services/watcherService');
const { stopAll: stopAllCronJobs } = require('./utils/cronRegistry');
const { LAYOUT_PUSH_INTERVAL, TORRENTS_PUSH_INTERVAL } = require('./utils/constants');
const downloadClientService = require('./services/downloadClientService');

const errorHandler = require('./middleware/errorHandler');
const eventBus = require('./services/eventBus');
const presenceTracker = require('./services/presenceTracker');
const { isAuthEnabled } = require('./utils/settings');
const fs = require('fs');
const authMiddleware = require('./middleware/authMiddleware');
const requireAdmin = require('./middleware/requireAdmin');
const { stopScan } = require('./services/scanner');

// Services
const automationService = require('./services/automationService');
const mediaManagementService = require('./services/mediaManagementService');
const subtitleService = require('./services/subtitles');
const aiTranslationWorker = require('./services/aiTranslationWorker');
const notificationService = require('./services/notificationService');
const telegramBotService = require('./services/telegramBotService');
const imageService = require('./services/imageService');
const tmdbService = require('./services/tmdbService');
const healthService = require('./services/healthService');
const retentionService = require('./services/retentionService');
const cleanupWorker = require('./services/cleanupWorker');



const app = express();

// Trust one proxy hop so express-rate-limit sees real client IPs behind reverse proxies/docker.
// Must match the number of proxy hops in front of this server.
app.set('trust proxy', 1);
app.set('query parser', 'extended');

const requestRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3000,
  skip: () => process.env.NODE_ENV === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', message: 'Too many requests. Please try again later.' }
});

const server = http.createServer(app);
// Enable Keep-Alive with sensible timeouts to accelerate high-volume concurrent asset requests (posters)
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
const PORT = process.env.PORT || 9898;

// WebSocket server
const wss = new WebSocketServer({ server, path: '/ws' });

function wsHeartbeat() {
  this.isAlive = true;
}

function isAllowedWsOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients (native apps, scripts)
  try {
    const originUrl = new URL(origin);
    const host = req.headers.host;
    if (host && (originUrl.host === host || originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1')) {
      return true;
    }
    const configuredOrigin = process.env.CORS_ORIGIN;
    if (configuredOrigin) {
      const allowed = configuredOrigin.split(',').map(s => s.trim().toLowerCase());
      if (allowed.includes(origin.toLowerCase()) || allowed.includes('*')) return true;
    }
  } catch {
    return false;
  }
  return false;
}

wss.on('connection', (ws, req) => {
  if (!isAllowedWsOrigin(req)) {
    console.warn(`[WS] Rejected connection from unauthorized origin: ${req.headers.origin}`);
    ws.close(1008, 'Origin not allowed');
    return;
  }

  ws.isAlive = true;
  ws.on('pong', wsHeartbeat);
  console.log('[WS] Client connected');
  let authenticated = false;
  let onEvent = null;
  let authTimer = null;

  const setupAuth = () => {
    if (authTimer) {
      clearTimeout(authTimer);
      authTimer = null;
    }
    authenticated = true;
    // For anonymous setups when auth is disabled, do not attach to the admin user
    if (!ws._userId) {
      ws._userId = 'anonymous';
      ws._username = 'anonymous';
      ws._role = 'anonymous';
    }
    console.log(`[WS] User ${ws._username || ws._userId} authenticated`);

    onEvent = (data) => {
      try {
        if (ws.readyState === 1) {
          // Sensitive watcher updates (stream sessions, user play history) are only delivered to admins
          if (data?.type === 'WATCHERS_UPDATE' && ws._role !== 'admin') {
            return;
          }
          ws.send(JSON.stringify(data));
        }
      } catch { /* ignore */ }
    };
    eventBus.on('event', onEvent);
    setTimeout(() => {
      broadcastLayoutUpdate(false, ws);
      if (ws._role === 'admin') {
        broadcastTorrentsUpdate(ws);
      }
    }, 50);
  };

  try {
    const authEnabled = isAuthEnabled();
    if (!authEnabled) {
      setupAuth();
    } else {
      authTimer = setTimeout(() => {
        if (!authenticated) {
          console.warn('[WS] Closing unauthenticated connection after timeout');
          ws.close(4001, 'Authentication timeout');
        }
      }, 10000);
    }
  } catch (err) {
    console.error('[WS] Error checking auth enabled status:', err.message);
  }

  // Handle incoming messages (for auth)
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'auth' && !authenticated) {
        authenticated = presenceTracker.handleAuthMessage(ws, msg);
        if (authenticated) {
          setupAuth();
        }
      }
    } catch { /* ignore */ }
  });

  ws.on('close', () => {
    if (authTimer) {
      clearTimeout(authTimer);
      authTimer = null;
    }
    if (ws._userId) {
      presenceTracker.removeConnection(ws._userId, ws);
      console.log(`[WS] User ${ws._username || ws._userId} disconnected`);
    }
    if (onEvent) eventBus.off('event', onEvent);
  });

  ws.on('error', () => {
    if (authTimer) {
      clearTimeout(authTimer);
      authTimer = null;
    }
    if (ws._userId) {
      presenceTracker.removeConnection(ws._userId, ws);
    }
    if (onEvent) eventBus.off('event', onEvent);
  });
});

const wsPingInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      try { ws.terminate(); } catch { /* ignore */ }
      return;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* ignore */ }
  });
}, 25000);

wss.on('close', () => {
  clearInterval(wsPingInterval);
});

// Init background jobs
automationService.init();
mediaManagementService.init();
healthService.init();
retentionService.init();
subtitleService.init();
aiTranslationWorker.init();
telegramBotService.init();
simklService.init();
// Notification and Media Server services auto-init in constructor

if (process.env.NODE_ENV !== 'test') {
  const backfillTimer = setTimeout(async () => {
    try {
      const tmdbService = require('./services/tmdbService');
      const { runWithConcurrency } = require('./utils/concurrency');
      const missingShows = db.prepare("SELECT id, tmdb_id FROM shows WHERE (network IS NULL OR origin_country IS NULL) AND tmdb_id IS NOT NULL").all();
      if (missingShows && missingShows.length > 0) {
        const updateStmt = db.prepare("UPDATE shows SET network = ?, origin_country = ? WHERE id = ?");
        await runWithConcurrency(missingShows, 3, async (s) => {
          try {
            const details = await tmdbService.getShowById(s.tmdb_id);
            if (details) {
              const network = details.networks?.map(n => n.name).join(', ') || '';
              const originCountry = (details.origin_country || []).join(', ');
              updateStmt.run(network, originCountry, s.id);
            }
          } catch { /* ignore individual fetch errors */ }
        });
      }

      const tvmazeService = require('./services/tvmazeService');
      const tvmazeBackfillShows = db.prepare(`
        SELECT DISTINCT s.id, s.title, s.year, s.tvmaze_id
        FROM shows s
        WHERE s.tvmaze_id IS NULL
           OR EXISTS (
             SELECT 1 FROM episodes e
             WHERE e.show_id = s.id AND e.air_date IS NOT NULL
               AND (e.airstamp IS NULL OR e.airstamp LIKE '%T12:00:00.000Z' OR e.air_date >= date('now', '-7 days'))
           )
      `).all();
      for (const s of tvmazeBackfillShows) {
        try {
          await tvmazeService.syncShowEpisodes(s.id, s);
        } catch { /* ignore individual TVMaze fetch errors */ }
      }
    } catch { /* ignore */ }
  }, 4000);
  backfillTimer.unref?.();
}

// ── Layout push broadcast — diff-driven with fallback heartbeat ──
// Sends counts when state changes or on event triggers; avoids no-op churn.
let _lastLayoutCounts = null;
let _lastLayoutMsg = null;

const getFreshLayoutData = () => {
  const moviesCount = db.prepare('SELECT COUNT(*) as c FROM movies').get().c;
  const showsCount = db.prepare('SELECT COUNT(*) as c FROM shows').get().c;
  let musicCount = 0;
  let booksCount = 0;
  try {
    musicCount = db.prepare('SELECT COUNT(*) as c FROM music_albums').get()?.c || 0;
  } catch { /* tables might not exist yet */ }
  try {
    booksCount = db.prepare('SELECT COUNT(*) as c FROM books').get()?.c || 0;
  } catch { /* tables might not exist yet */ }
  const pendingCount = db.prepare("SELECT COUNT(*) as c FROM requests WHERE status = 'pending'").get().c;

  return {
    movies: moviesCount,
    shows: showsCount,
    music: musicCount,
    books: booksCount,
    pendingRequests: pendingCount,
  };
};

const broadcastLayoutUpdate = (force = false, targetWs = null) => {
  if (wss.clients.size === 0 && !targetWs) return;
  try {
    const freshCounts = getFreshLayoutData();
    const countsChanged = !_lastLayoutCounts ||
      _lastLayoutCounts.movies !== freshCounts.movies ||
      _lastLayoutCounts.shows !== freshCounts.shows ||
      _lastLayoutCounts.music !== freshCounts.music ||
      _lastLayoutCounts.books !== freshCounts.books ||
      _lastLayoutCounts.pendingRequests !== freshCounts.pendingRequests;

    if (countsChanged || !_lastLayoutMsg) {
      _lastLayoutCounts = freshCounts;
      _lastLayoutMsg = JSON.stringify({
        type: 'LAYOUT_UPDATE',
        data: _lastLayoutCounts,
      });
    }

    if (targetWs) {
      if (targetWs.readyState === 1 && targetWs._userId) {
        try { targetWs.send(_lastLayoutMsg); } catch { /* ignore */ }
      }
      return;
    }

    // If counts have not changed and force was not requested, skip sending
    if (!countsChanged && !force) return;

    wss.clients.forEach((ws) => {
      if (ws.readyState === 1 && ws._userId) {
        try { ws.send(_lastLayoutMsg); } catch { /* ignore */ }
      }
    });
  } catch (err) {
    broadcastLayoutUpdate._errCount = (broadcastLayoutUpdate._errCount || 0) + 1;
    if (broadcastLayoutUpdate._errCount % 10 === 1) {
      console.warn('[Layout] broadcastLayoutUpdate error (suppressed):', err?.message);
    }
  }
};

// Broadcast torrent data + download stats (heavier — separate interval at 5s)
let _cachedTorrents = [];
let _cachedClientStats = { dl_info_speed: 0, up_info_speed: 0 };
let _clientConnected = false;

let _torrentsBroadcastInFlight = false;
let _torrentsBroadcastQueued = false;
const _pollTimers = new Set();

const hasAuthenticatedWsClient = (adminOnly = false) => {
  for (const ws of wss.clients) {
    if (ws.readyState === 1 && ws._userId && (!adminOnly || ws._role === 'admin')) {
      return true;
    }
  }
  return false;
};

const broadcastTorrentsUpdate = async (targetWs = null) => {
  if (!targetWs && !hasAuthenticatedWsClient(true)) return;
  try {
    if (targetWs && _cachedTorrents && _cachedTorrents.length > 0) {
      const payload = {
        type: 'TORRENTS_UPDATE',
        data: {
          torrents: _cachedTorrents,
          clientStats: {
            dl_info_speed: _cachedClientStats.dl_info_speed,
            up_info_speed: _cachedClientStats.up_info_speed,
            free_space: _cachedClientStats.free_space,
            ...(Number.isFinite(_cachedClientStats.dl_info_data) ? { dl_info_data: _cachedClientStats.dl_info_data } : {}),
            ...(Number.isFinite(_cachedClientStats.up_info_data) ? { up_info_data: _cachedClientStats.up_info_data } : {}),
          },
          clientConnected: _clientConnected,
        }
      };
      if (targetWs.readyState === 1 && targetWs._userId && targetWs._role === 'admin') {
        try { targetWs.send(JSON.stringify(payload)); } catch { /* ignore */ }
      }
      return;
    }

    if (_torrentsBroadcastInFlight) {
      _torrentsBroadcastQueued = true;
      return;
    }
    _torrentsBroadcastInFlight = true;

    const [torrents, stats] = await Promise.allSettled([
      downloadClientService.getTorrents().catch(() => []),
      downloadClientService.getTransferInfo().catch(() => null)
    ]);

    const rawTorrents = torrents.status === 'fulfilled' ? torrents.value : [];
    try {
      const hideCompleted = db.prepare('SELECT value FROM settings WHERE key = ?').get('hideCompletedDownloads');
      if (hideCompleted && hideCompleted.value === 'true') {
        _cachedTorrents = rawTorrents.filter(t => t.progress < 100 && t.state !== 'stalledUP' && t.state !== 'uploading');
      } else {
        _cachedTorrents = rawTorrents;
      }
    } catch {
      _cachedTorrents = rawTorrents;
    }
    _cachedClientStats = (stats.status === 'fulfilled' && stats.value) ? stats.value : _cachedClientStats;
    _clientConnected = stats.status === 'fulfilled' && stats.value !== null;

    const payload = {
      type: 'TORRENTS_UPDATE',
      data: {
        torrents: _cachedTorrents,
        clientStats: {
          dl_info_speed: _cachedClientStats.dl_info_speed,
          up_info_speed: _cachedClientStats.up_info_speed,
          free_space: _cachedClientStats.free_space,
          // Session totals (qBittorrent transfer/info) for the ratio card —
          // absent fields are simply omitted and the client hides the ratio.
          ...(Number.isFinite(_cachedClientStats.dl_info_data) ? { dl_info_data: _cachedClientStats.dl_info_data } : {}),
          ...(Number.isFinite(_cachedClientStats.up_info_data) ? { up_info_data: _cachedClientStats.up_info_data } : {}),
        },
        clientConnected: _clientConnected,
      }
    };

    const msg = JSON.stringify(payload);
    if (targetWs) {
      if (targetWs.readyState === 1 && targetWs._userId && targetWs._role === 'admin') {
        try { targetWs.send(msg); } catch { /* ignore */ }
      }
      return;
    }

    wss.clients.forEach((ws) => {
      if (ws.readyState === 1 && ws._userId && ws._role === 'admin') {
        try { ws.send(msg); } catch { /* ignore */ }
      }
    });
  } catch { /* ignore */ } finally {
    if (!targetWs) {
      _torrentsBroadcastInFlight = false;
      if (_torrentsBroadcastQueued) {
        _torrentsBroadcastQueued = false;
        setImmediate(() => broadcastTorrentsUpdate());
      }
    }
  }
};

// Immediate cache refresh + rebroadcast when a client mutation (pause/resume/delete) happens
eventBus.on('TORRENTS_MUTATED', () => {
  broadcastTorrentsUpdate();
});

let _pollingStopped = false;
const startPolling = (fn, interval, adminOnly = false) => {
  const poll = async () => {
    if (_pollingStopped) return;
    try {
      if (hasAuthenticatedWsClient(adminOnly)) {
        await fn();
      }
    } catch { /* ignore */ }
    if (_pollingStopped) return;
    const t = setTimeout(poll, hasAuthenticatedWsClient(adminOnly) ? interval : 10000);
    t.unref?.();
    _pollTimers.add(t);
  };
  const initial = setTimeout(poll, interval);
  initial.unref?.();
  _pollTimers.add(initial);
};

// Event-driven broadcast triggers on library/request updates
eventBus.on('event', (data) => {
  if ([
    'MOVIE_ADDED', 'MOVIE_DELETED',
    'SHOW_ADDED', 'SHOW_DELETED',
    'MEDIA_DELETED',
    'REQUEST_CREATED', 'REQUEST_UPDATED', 'REQUEST_DELETED',
    'MUSIC_ARTIST_ADDED', 'MUSIC_ARTIST_DELETED'
  ].includes(data?.type)) {
    broadcastLayoutUpdate(true);
  }
});

startPolling(broadcastLayoutUpdate, LAYOUT_PUSH_INTERVAL, false);
startPolling(broadcastTorrentsUpdate, TORRENTS_PUSH_INTERVAL, true);
const _bootTorrentTimer = setTimeout(broadcastTorrentsUpdate, 1000);
_bootTorrentTimer.unref?.();
_pollTimers.add(_bootTorrentTimer);

app.use(compression());
app.use(helmet({
  hsts: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      imgSrc: ["'self'", "data:", "blob:", "https://image.tmdb.org", "https://covers.openlibrary.org", "https://*.archive.org", "https://books.google.com", "https://*.googleusercontent.com"],
      fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
      connectSrc: ["'self'", "ws:", "wss:", "https://api.github.com"],
      manifestSrc: ["'self'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      frameSrc: ["'self'", "https://www.youtube.com", "https://youtube.com"],
      objectSrc: ["'none'"],
    },
  },
}));
app.use(morgan('dev', {
  skip: (req, res) => {
    if (res.statusCode >= 400) return false;
    if (req.method === 'GET' && res.statusCode === 304) return true;
    const path = req.path || req.originalUrl.split('?')[0];
    if (req.method === 'GET' && /\/(cover|image|poster|backdrop)$/.test(path)) return true;
    const ignoredPrefixes = [
      '/api/settings/clients/test',
      '/api/library/stats',
      '/api/clients/torrents',
      '/api/settings/issues',
      '/api/clients/stats',
      '/api/library/scan/progress',
      '/api/library/subtitles/jobs',
      '/api/requests/pending-count',
      '/api/watcher/stats',
      '/api/watcher/sessions',
    ];
    return ignoredPrefixes.some(prefix => path.startsWith(prefix));
  }
}));
const NATIVE_APP_ORIGINS = ['capacitor://localhost', 'ionic://localhost', 'http://localhost', 'https://localhost'];
const parseCorsOrigins = (raw) => {
  const configured = !raw
    ? ['http://localhost:3001']
    : raw.split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
  if (configured.includes('*')) return configured;
  return [...new Set([...configured, ...NATIVE_APP_ORIGINS])];
};
const allowedCorsOrigins = parseCorsOrigins(process.env.CORS_ORIGIN);
const allowsWildcardCors = allowedCorsOrigins.includes('*');

if (allowsWildcardCors) {
  console.warn('[CORS] WARNING: CORS_ORIGIN contains "*". Credentials disabled for security.');
}

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowsWildcardCors) {
      return callback(null, true);
    }
    const normalized = origin.replace(/\/$/, '');
    if (allowedCorsOrigins.includes(normalized)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: !allowsWildcardCors
}));
app.use('/api', requestRateLimiter);
// Defense-in-depth against Node2Shell (CVE-2026-111497):
// Reject incoming request bodies with Brotli content-encoding before they reach
// body-parser's native zlib Brotli decompressor.
app.use((req, res, next) => {
  const encoding = req.headers['content-encoding'];
  if (encoding && /\b(br|brotli)\b/i.test(encoding)) {
    return res.status(415).json({
      status: 'error',
      message: 'Unsupported Media Type: Brotli request body compression is disabled for security reasons.'
    });
  }
  next();
});

// Restore uploads are large — register above the global 500kb JSON parser with
// its own limit. Auth must be applied explicitly since this bypasses later routers.
app.post('/api/settings/restore', authMiddleware, requireAdmin, express.json({ limit: '100mb' }), settingsRoutes.restoreHandler);
app.use(express.json({ limit: '500kb' }));


// Routes
// Apply auth middleware to all /api routes except /api/auth
app.use('/api', (req, res, next) => {
  if (
    req.path.startsWith('/auth') ||
    req.path.startsWith('/images') ||
    (req.method === 'GET' && req.path.startsWith('/trailer/embed/')) ||
    (req.method === 'GET' && req.path.startsWith('/watcher/image')) ||
    (req.method === 'GET' && req.path.startsWith('/library/music/artists/') && req.path.endsWith('/image')) ||
    (req.method === 'GET' && req.path.startsWith('/library/music/albums/') && req.path.endsWith('/cover')) ||
    (req.method === 'GET' && req.path === '/library/books/cover-proxy') ||
    (req.method === 'GET' && req.path.startsWith('/library/books/authors/') && req.path.endsWith('/image')) ||
    (req.method === 'GET' && req.path.startsWith('/library/books/') && req.path.endsWith('/cover')) ||
    req.path === '/webhooks/download-client'
  ) {
    return next();
  }
  return authMiddleware(req, res, next);
});

app.use('/api', apiRoutes);

// Safe routes wrapper for settings (only GET /api/settings and GET /api/settings/version are safe for non-admins)
const settingsAdminWrapper = (req, res, next) => {
  if (req.method === 'GET' && (req.path === '/' || req.path === '/version')) return next();
  return requireAdmin(req, res, next);
};

// Safe routes wrapper for library (only standard library browsing is safe for non-admin users;
// administrative data, filesystem info, torrent queues, health, and manual indexer searches require admin)
const libraryAdminWrapper = (req, res, next) => {
  const reqPath = (req.path || '/').toLowerCase().replace(/\/+$/, '') || '/';
  const adminOnlyPaths = [
    '/filesystem/browse',
    '/export',
    '/paths',
    '/downloads',
    '/health',
    '/system-health',
    '/duplicates',
    '/cleanup-candidates',
    '/missing-subs'
  ];

  if (adminOnlyPaths.some(p => reqPath === p || reqPath.startsWith(p + '/'))) {
    return requireAdmin(req, res, next);
  }

  // Manual indexer search endpoints trigger external queries and must be admin-only
  if (reqPath.endsWith('/search') || reqPath.includes('/search/') || reqPath.endsWith('/search-subs')) {
    return requireAdmin(req, res, next);
  }

  // Authenticated users can save or reset their own per-user book reading/audiobook progress
  if ((req.method === 'PUT' || req.method === 'DELETE') && /^\/books\/\d+\/progress$/.test(reqPath)) {
    return next();
  }

  if (req.method === 'GET') return next();
  return requireAdmin(req, res, next);
};

// Safe routes wrapper for watcher (only /image is safe, but it's handled above; others are admin)
// Wait, /stats and /sessions are admin only.
const watcherAdminWrapper = (req, res, next) => {
  if (req.path.startsWith('/image')) return next();
  return requireAdmin(req, res, next);
};

app.use('/api/settings', settingsAdminWrapper, settingsRoutes);
app.use('/api/tmdb', tmdbRoutes); // TMDB search/details can be used by any user
app.use('/api/simkl', requireAdmin, simklRoutes);
app.use('/api/library', libraryAdminWrapper, libraryRoutes);
app.use('/api/tasks', requireAdmin, tasksRoutes);
app.use('/api/clients', requireAdmin, clientsRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/release-profiles', requireAdmin, releaseProfilesRoutes);
app.use('/api/users', usersRoutes); // internally protected
app.use('/api/webhooks', webhooksRoutes);
app.use('/api/requests', requestsRoutes); // internally protected
app.use('/api/watcher', watcherAdminWrapper, watcherRoutes);
app.use('/api/trailer', trailerRoutes);

// ── Image cache — served without auth (public static-like endpoint) ──────────
// GET /api/images/:type/:tmdbId/poster
// type = 'movies' | 'shows'
app.get('/api/images/:type/:tmdbId/poster', async (req, res) => {
  const { type, tmdbId } = req.params;
  if (!['movies', 'shows'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
  // Validate tmdbId is numeric to prevent path traversal via path.join (#2)
  if (!/^\d+$/.test(tmdbId)) return res.status(400).json({ error: 'Invalid tmdbId' });

  const dest = imageService.posterPath(type, tmdbId);

  // Serve from cache if it exists
  if (fs.existsSync(dest)) {
    return res.sendFile(dest, { headers: { 'Cache-Control': 'public, max-age=604800, immutable' } });
  }

  // Cache miss — check DB or query param
  try {
    const table = type === 'movies' ? 'movies' : 'shows';
    const row = db.prepare(`SELECT poster_path FROM ${table} WHERE tmdb_id = ?`).get(tmdbId);
    let tmdbPath = row?.poster_path || null;

    if (!tmdbPath && typeof req.query.path === 'string') {
      const cleanPath = req.query.path.startsWith('/') ? req.query.path : `/${req.query.path}`;
      if (/^\/[a-zA-Z0-9_.-]+$/.test(cleanPath)) {
        tmdbPath = cleanPath;
      }
    }

    if (!tmdbPath) {
      // Check requests table
      const reqRow = db.prepare('SELECT poster_path FROM requests WHERE tmdb_id = ? AND type = ?').get(tmdbId, type === 'movies' ? 'movie' : 'tv');
      tmdbPath = reqRow?.poster_path;
    }

    if (!tmdbPath) {
      // Fallback: look up directly from TMDB
      try {
        if (type === 'movies') {
          const tmdbData = await tmdbService.getMovieById(tmdbId);
          if (tmdbData?.poster_path) {
            tmdbPath = tmdbData.poster_path;
            if (row) {
              db.prepare('UPDATE movies SET poster_path = ? WHERE tmdb_id = ?').run(tmdbPath, tmdbId);
            }
          }
        } else {
          const tmdbData = await tmdbService.getShowById(tmdbId);
          if (tmdbData?.poster_path) {
            tmdbPath = tmdbData.poster_path;
            if (row) {
              db.prepare('UPDATE shows SET poster_path = ? WHERE tmdb_id = ?').run(tmdbPath, tmdbId);
            }
          }
        }
      } catch { /* ignore */ }
    }

    if (!tmdbPath) {
      return res.status(404).json({ error: 'No poster available' });
    }

    const cachedPath = await imageService.ensurePoster(type, tmdbId, tmdbPath);

    if (!cachedPath || !fs.existsSync(cachedPath)) {
      // Redirect directly to TMDB CDN if local download/disk write is slow or failed
      return res.redirect(302, `https://image.tmdb.org/t/p/w500${tmdbPath}`);
    }

    return res.sendFile(cachedPath, { headers: { 'Cache-Control': 'public, max-age=604800, immutable' } });
  } catch (err) {
    console.error('[ImageRoute] Failed to serve poster:', err.message);
    if (typeof req.query.path === 'string' && /^\/[a-zA-Z0-9_.-]+$/.test(req.query.path)) {
      return res.redirect(302, `https://image.tmdb.org/t/p/w500${req.query.path}`);
    }
    return res.status(500).json({ error: 'Failed to fetch poster' });
  }
});

// GET /api/images/:type/:tmdbId/backdrop
// type = 'movies' | 'shows'
app.get('/api/images/:type/:tmdbId/backdrop', async (req, res) => {
  const { type, tmdbId } = req.params;
  if (!['movies', 'shows'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
  if (!/^\d+$/.test(tmdbId)) return res.status(400).json({ error: 'Invalid tmdbId' });

  const dest = imageService.backdropPath(type, tmdbId);

  // Serve from cache if it exists
  if (fs.existsSync(dest)) {
    return res.sendFile(dest, { headers: { 'Cache-Control': 'public, max-age=604800, immutable' } });
  }

  try {
    let tmdbPath = null;
    if (typeof req.query.path === 'string') {
      const cleanPath = req.query.path.startsWith('/') ? req.query.path : `/${req.query.path}`;
      if (/^\/[a-zA-Z0-9_.-]+$/.test(cleanPath)) {
        tmdbPath = cleanPath;
      }
    }

    if (!tmdbPath) {
      // Fallback: look up from TMDB
      try {
        if (type === 'movies') {
          const tmdbData = await tmdbService.getMovieById(tmdbId);
          tmdbPath = tmdbData?.backdrop_path || null;
        } else {
          const tmdbData = await tmdbService.getShowById(tmdbId);
          tmdbPath = tmdbData?.backdrop_path || null;
        }
      } catch { /* ignore */ }
    }

    if (!tmdbPath) {
      // If no backdrop found, fall back to cached or local poster
      const posterDest = imageService.posterPath(type, tmdbId);
      if (fs.existsSync(posterDest)) {
        return res.sendFile(posterDest, { headers: { 'Cache-Control': 'public, max-age=604800, immutable' } });
      }
      return res.status(404).json({ error: 'No backdrop available' });
    }

    const cachedPath = await imageService.ensureBackdrop(type, tmdbId, tmdbPath);

    if (!cachedPath || !fs.existsSync(cachedPath)) {
      return res.redirect(302, `https://image.tmdb.org/t/p/w780${tmdbPath}`);
    }

    return res.sendFile(cachedPath, { headers: { 'Cache-Control': 'public, max-age=604800, immutable' } });
  } catch (err) {
    console.error('[ImageRoute] Failed to serve backdrop:', err.message);
    if (typeof req.query.path === 'string' && /^\/[a-zA-Z0-9_.-]+$/.test(req.query.path)) {
      return res.redirect(302, `https://image.tmdb.org/t/p/w780${req.query.path}`);
    }
    return res.status(500).json({ error: 'Failed to fetch backdrop' });
  }
});

// Unknown API paths must not fall through to the SPA catch-all below
app.use('/api', (_req, res) => res.status(404).json({ status: 'error', message: 'Not found' }));

// ---- Production: serve the built client ----
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '../client/dist')));
  app.get('{*splat}', requestRateLimiter, (req, res) => {
    res.sendFile(path.join(__dirname, '../client/dist', 'index.html'));
  });
}

app.use(errorHandler);

// Graceful shutdown
const shutdown = (signal) => {
  console.log(`[Backend] ${signal} received — shutting down...`);

  // Cancel any running library scan
  try {
    stopScan();
    console.log('[Backend] Library scan cancelled.');
  } catch { /* ignore */ }

  // Stop all cron jobs to prevent new task executions
  stopAllCronJobs();

  // Stop the watcher polling and WS broadcast loops
  _pollingStopped = true;
  for (const t of _pollTimers) clearTimeout(t);
  _pollTimers.clear();
  watcherService.stopPolling();
  cleanupWorker.stop();

  // Close active WebSockets and HTTP connections immediately so server.close doesn't hang
  try {
    for (const client of wss.clients) {
      client.terminate();
    }
    wss.close();
  } catch { /* ignore */ }
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }

  // Close HTTP server (stops accepting new connections)
  server.close(() => {
    console.log('[Backend] HTTP server closed.');

    // Close database connection cleanly
    try {
      const db = require('./config/database');
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch (cpErr) {
        console.warn('[Backend] WAL checkpoint on shutdown:', cpErr.message);
      }
      db.close();
      console.log('[Backend] Database checkpointed and closed.');
    } catch { /* ignore */ }

    process.exit(0);
  });

  // Force exit after 3s if graceful shutdown hangs
  setTimeout(() => {
    console.error('[Backend] Forced shutdown after timeout.');
    process.exit(1);
  }, 3000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Process-level safety nets. Node terminates the process on unhandled promise
// rejections by default, so a stray background error (e.g. an indexer search or a
// websocket callback) makes the whole app look like it "stopped working". Log
// instead of dying silently so the server stays up and the cause is visible.
process.on('unhandledRejection', (reason) => {
  const detail = reason instanceof Error ? (reason.stack || reason.message) : String(reason);
  console.error('[Backend] Unhandled promise rejection:', detail);
});
process.on('uncaughtException', (err) => {
  console.error('[Backend] Uncaught exception:', err?.stack || err);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[FATAL] Port ${PORT} is already in use. Exiting.`);
    process.exit(1);
  }
});

server.listen(PORT, () => {
  console.log(`[Backend] Server running on port ${PORT}`);
  cleanupWorker.start();
  notificationService.sendNotification('Atlas', 'Atlas Media Manager has started successfully.', { title: '' })
    .catch((err) => console.error('[Backend] Startup notification failed:', err?.message || err));
});
