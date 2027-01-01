const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const dbDir = path.join(__dirname, '../data');
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new DatabaseSync(path.join(dbDir, 'database.sqlite'));

let transactionDepth = 0;

db.transaction = function (fn) {
  return function (...args) {
    const isOuter = transactionDepth === 0;
    const savepointName = `sp_${transactionDepth}`;

    if (isOuter) {
      db.exec('BEGIN TRANSACTION;');
    } else {
      db.exec(`SAVEPOINT ${savepointName};`);
    }

    transactionDepth++;
    try {
      const result = fn.apply(this, args);
      if (result instanceof Promise) {
        throw new Error('Async transactions are not supported by the synchronous wrapper. Transaction rolled back immediately.');
      }

      transactionDepth--;
      if (isOuter) {
        db.exec('COMMIT;');
      } else {
        db.exec(`RELEASE SAVEPOINT ${savepointName};`);
      }
      return result;
    } catch (err) {
      transactionDepth--;
      if (isOuter) {
        try { db.exec('ROLLBACK;'); } catch { /* ignore */ }
      } else {
        try { db.exec(`ROLLBACK TO SAVEPOINT ${savepointName};`); } catch { /* ignore */ }
      }
      throw err;
    }
  };
};

db.exec('PRAGMA busy_timeout=30000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
// Performance tuning — safe with WAL mode, dramatically reduces I/O
db.exec(`
  PRAGMA synchronous = NORMAL;
  PRAGMA cache_size = -64000;
  PRAGMA temp_store = MEMORY;
  PRAGMA mmap_size = 268435456;
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, 
    message TEXT, 
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    password TEXT,
    email TEXT,
    role TEXT DEFAULT 'user',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_login DATETIME,
    jwt_version INTEGER DEFAULT 1,
    request_limit INTEGER DEFAULT NULL,
    permissions TEXT DEFAULT '{}',
    totp_secret TEXT DEFAULT NULL,
    totp_enabled INTEGER DEFAULT 0,
    totp_backup_codes TEXT DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    tmdb_id INTEGER,
    type TEXT,
    title TEXT,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );


  CREATE TABLE IF NOT EXISTS movies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tmdb_id INTEGER UNIQUE,
    title TEXT,
    year INTEGER,
    poster_path TEXT,
    overview TEXT,
    status TEXT DEFAULT 'monitored',
    folder_path TEXT,
    file_path TEXT,
    scene_name TEXT,
    quality_profile_id INTEGER,
    release_date TEXT,
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ignore_cleanup INTEGER DEFAULT 0,
    runtime INTEGER
  );

  CREATE TABLE IF NOT EXISTS library_paths (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT UNIQUE,
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS indexers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    url TEXT,
    api_key TEXT,
    type TEXT
  );

  CREATE TABLE IF NOT EXISTS shows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tmdb_id INTEGER UNIQUE,
    title TEXT,
    year INTEGER,
    poster_path TEXT,
    overview TEXT,
    status TEXT DEFAULT 'monitored',
    folder_path TEXT,
    quality_profile_id INTEGER,
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    runtime INTEGER,
    network TEXT,
    origin_country TEXT
  );

  CREATE TABLE IF NOT EXISTS episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    show_id INTEGER,
    season_number INTEGER,
    episode_number INTEGER,
    title TEXT,
    overview TEXT,
    status TEXT DEFAULT 'monitored',
    file_path TEXT,
    scene_name TEXT,
    air_date TEXT,
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    runtime INTEGER,
    UNIQUE(show_id, season_number, episode_number)
  );

  CREATE TABLE IF NOT EXISTS download_clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    host TEXT,
    port INTEGER,
    username TEXT,
    password TEXT,
    type TEXT
  );

  CREATE TABLE IF NOT EXISTS quality_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    preferred_resolution TEXT,
    qualities TEXT,
    cutoff TEXT,
    upgrade_allowed INTEGER DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT DEFAULT '#06b6d4',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS movie_collections (
    movie_id INTEGER NOT NULL,
    collection_id INTEGER NOT NULL,
    PRIMARY KEY (movie_id, collection_id),
    FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE,
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS release_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    enabled INTEGER DEFAULT 1,
    must_contain TEXT DEFAULT '[]',
    must_contain_any TEXT DEFAULT '[]',
    must_not_contain TEXT DEFAULT '[]',
    indexer_id INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_movies_tmdb_id ON movies(tmdb_id);
  CREATE INDEX IF NOT EXISTS idx_movies_status ON movies(status);
  CREATE INDEX IF NOT EXISTS idx_shows_tmdb_id ON shows(tmdb_id);
  CREATE INDEX IF NOT EXISTS idx_shows_status ON shows(status);
  CREATE INDEX IF NOT EXISTS idx_episodes_show_id ON episodes(show_id);
  CREATE INDEX IF NOT EXISTS idx_episodes_status ON episodes(status);
  CREATE INDEX IF NOT EXISTS idx_episodes_show_season ON episodes(show_id, season_number);
  CREATE INDEX IF NOT EXISTS idx_episodes_show_season_ep ON episodes(show_id, season_number, episode_number);
  CREATE INDEX IF NOT EXISTS idx_movie_collections_coll ON movie_collections(collection_id);

  CREATE TABLE IF NOT EXISTS play_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT,
    user TEXT,
    title TEXT,
    type TEXT,
    server TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_play_history_type ON play_history(type);
  CREATE INDEX IF NOT EXISTS idx_play_history_type_title ON play_history(type, title);
  CREATE INDEX IF NOT EXISTS idx_play_history_user ON play_history(user);
  CREATE INDEX IF NOT EXISTS idx_play_history_created ON play_history(created_at);
  CREATE INDEX IF NOT EXISTS idx_movies_file_path ON movies(file_path);
  CREATE INDEX IF NOT EXISTS idx_episodes_file_path ON episodes(file_path);
  CREATE INDEX IF NOT EXISTS idx_episodes_air_date ON episodes(air_date);
  CREATE INDEX IF NOT EXISTS idx_movies_release_date ON movies(release_date);
  CREATE INDEX IF NOT EXISTS idx_requests_tmdb_id ON requests(tmdb_id);

  CREATE TABLE IF NOT EXISTS watch_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    tmdb_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    season_number INTEGER,
    episode_number INTEGER,
    watched_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    runtime INTEGER,
    UNIQUE(tmdb_id, type, season_number, episode_number)
  );
  CREATE INDEX IF NOT EXISTS idx_watch_history_tmdb_id ON watch_history(tmdb_id);
  CREATE INDEX IF NOT EXISTS idx_watch_history_type ON watch_history(type);

  CREATE TABLE IF NOT EXISTS subtitle_jobs (
    id TEXT PRIMARY KEY,
    media_type TEXT NOT NULL,
    media_id INTEGER NOT NULL,
    title TEXT,
    source_lang TEXT NOT NULL,
    target_lang TEXT NOT NULL,
    source_file TEXT,
    target_file TEXT,
    provider TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    progress INTEGER DEFAULT 0,
    current_step TEXT,
    total_cues INTEGER DEFAULT 0,
    processed_cues INTEGER DEFAULT 0,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME
  );
  CREATE INDEX IF NOT EXISTS idx_subtitle_jobs_media ON subtitle_jobs(media_type, media_id);
  CREATE INDEX IF NOT EXISTS idx_subtitle_jobs_status ON subtitle_jobs(status);

  CREATE TABLE IF NOT EXISTS subtitle_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_type TEXT NOT NULL,
    media_id INTEGER NOT NULL,
    filename TEXT NOT NULL,
    file_path TEXT NOT NULL,
    lang_code TEXT NOT NULL,
    lang_name TEXT,
    format TEXT DEFAULT 'srt',
    track_type TEXT DEFAULT 'original', -- 'original', 'downloaded', 'translated', 'edited'
    source_lang TEXT,
    provider TEXT,
    manually_edited INTEGER DEFAULT 0,
    file_size INTEGER DEFAULT 0,
    cue_count INTEGER DEFAULT 0,
    sync_status TEXT DEFAULT 'unknown',
    sync_offset REAL DEFAULT 0,
    sync_details TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(media_type, media_id, filename)
  );
  CREATE INDEX IF NOT EXISTS idx_subtitle_tracks_media ON subtitle_tracks(media_type, media_id);
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

const hasColumn = (table, column) => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  return cols.includes(column);
};

const pruneNonDownloadedMusicAlbums = (database) => {
  database.exec(`
    DELETE FROM music_albums
    WHERE status NOT IN ('downloaded', 'downloading', 'partial')
      AND (folder_path IS NULL OR folder_path = '')
      AND NOT EXISTS (
        SELECT 1 FROM music_tracks mt
        WHERE mt.album_id = music_albums.id
          AND (mt.status = 'downloaded' OR (mt.file_path IS NOT NULL AND mt.file_path != ''))
      );
  `);
};

const MIGRATIONS = [
  {
    id: 1,
    name: 'initial_alterations',
    run: (db) => {
      const alters = [
        ['movies', 'file_path', 'TEXT'],
        ['play_history', 'player', 'TEXT'],
        ['movies', 'quality_profile_id', 'INTEGER'],
        ['movies', 'scene_name', 'TEXT'],
        ['episodes', 'scene_name', 'TEXT'],
        ['shows', 'quality_profile_id', 'INTEGER'],
        ['quality_profiles', 'qualities', 'TEXT'],
        ['quality_profiles', 'cutoff', 'TEXT'],
        ['quality_profiles', 'upgrade_allowed', 'INTEGER DEFAULT 1'],
        ['quality_profiles', 'media_type', "TEXT DEFAULT 'both'"],
        ['release_profiles', 'apply_to', "TEXT DEFAULT 'all'"],
        ['release_profiles', 'must_contain_any', "TEXT DEFAULT '[]'"],
        ['users', 'origin', "TEXT DEFAULT 'atlas'"],
        ['movies', 'rating', 'REAL DEFAULT 0'],
        ['shows', 'rating', 'REAL DEFAULT 0'],
        ['movies', 'file_size', 'INTEGER DEFAULT 0'],
        ['shows', 'folder_size', 'INTEGER DEFAULT 0'],
        ['episodes', 'file_size', 'INTEGER DEFAULT 0'],
        ['movies', 'watched', 'INTEGER DEFAULT 0'],
        ['shows', 'watched', 'INTEGER DEFAULT 0'],
        ['episodes', 'watched', 'INTEGER DEFAULT 0'],
        ['movies', 'subtitles', "TEXT DEFAULT '[]'"],
        ['episodes', 'subtitles', "TEXT DEFAULT '[]'"],
        ['library_paths', 'type', "TEXT DEFAULT 'movies'"],
        ['movies', 'genres', "TEXT DEFAULT ''"],
        ['shows', 'genres', "TEXT DEFAULT ''"],
        ['movies', 'monitored', 'INTEGER DEFAULT 1'],
        ['movies', 'resolution', 'TEXT'],
        ['episodes', 'resolution', 'TEXT'],
        ['movies', 'codec', 'TEXT'],
        ['episodes', 'codec', 'TEXT'],
        ['movies', 'audio', 'TEXT'],
        ['episodes', 'audio', 'TEXT'],
        ['shows', 'monitored', 'INTEGER DEFAULT 1'],
        ['episodes', 'monitored', 'INTEGER DEFAULT 1'],
        ['episodes', 'air_date', 'TEXT'],
        ['movies', 'release_date', 'TEXT'],
        ['shows', 'tmdb_status', "TEXT DEFAULT ''"],
        ['requests', 'release_date', 'TEXT'],
        ['requests', 'poster_path', 'TEXT'],
        ['users', 'last_login', 'DATETIME'],
        ['users', 'jwt_version', 'INTEGER DEFAULT 1']
      ];
      
      for (const [table, col, def] of alters) {
        if (!hasColumn(table, col)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
        }
      }
    }
  },
  {
    id: 2,
    name: 'populate_codecs',
    run: (db) => {
      db.exec(`
        UPDATE movies SET codec = CASE
          WHEN scene_name LIKE '%x265%' OR scene_name LIKE '%h265%' OR scene_name LIKE '%hevc%' OR file_path LIKE '%x265%' OR file_path LIKE '%h265%' OR file_path LIKE '%hevc%' THEN 'x265'
          WHEN scene_name LIKE '%x264%' OR scene_name LIKE '%h264%' OR scene_name LIKE '%avc%' OR file_path LIKE '%x264%' OR file_path LIKE '%h264%' OR file_path LIKE '%avc%' THEN 'x264'
          ELSE NULL
        END
        WHERE codec IS NULL
      `);
      db.exec(`
        UPDATE episodes SET codec = CASE
          WHEN scene_name LIKE '%x265%' OR scene_name LIKE '%h265%' OR scene_name LIKE '%hevc%' OR file_path LIKE '%x265%' OR file_path LIKE '%h265%' OR file_path LIKE '%hevc%' THEN 'x265'
          WHEN scene_name LIKE '%x264%' OR scene_name LIKE '%h264%' OR scene_name LIKE '%avc%' OR file_path LIKE '%x264%' OR file_path LIKE '%h264%' OR file_path LIKE '%avc%' THEN 'x264'
          ELSE NULL
        END
        WHERE codec IS NULL
      `);
    }
  },
  {
    id: 3,
    name: 'populate_audio',
    run: (db) => {
      db.exec(`
        UPDATE movies SET audio = CASE
          WHEN scene_name LIKE '%atmos%' OR file_path LIKE '%atmos%' THEN 'Atmos'
          WHEN scene_name LIKE '%truehd%' OR file_path LIKE '%truehd%' THEN 'TrueHD'
          WHEN scene_name LIKE '%dts-hd%' OR scene_name LIKE '%dtshd%' OR file_path LIKE '%dts-hd%' OR file_path LIKE '%dtshd%' THEN 'DTS-HD'
          WHEN scene_name LIKE '%dts%' OR file_path LIKE '%dts%' THEN 'DTS'
          WHEN scene_name LIKE '%ddp7.1%' OR scene_name LIKE '%dd+7.1%' OR file_path LIKE '%ddp7.1%' OR file_path LIKE '%dd+7.1%' THEN 'DDP 7.1'
          WHEN scene_name LIKE '%ddp5.1%' OR scene_name LIKE '%dd+5.1%' OR scene_name LIKE '%ddp%' OR scene_name LIKE '%dd+%' OR file_path LIKE '%ddp5.1%' OR file_path LIKE '%dd+5.1%' OR file_path LIKE '%ddp%' OR file_path LIKE '%dd+%' THEN 'DDP 5.1'
          WHEN scene_name LIKE '%dd5.1%' OR scene_name LIKE '%ac3 5.1%' OR file_path LIKE '%dd5.1%' OR file_path LIKE '%ac3 5.1%' THEN 'DD 5.1'
          WHEN scene_name LIKE '%dd2.0%' OR scene_name LIKE '%ac3 2.0%' OR file_path LIKE '%dd2.0%' OR file_path LIKE '%ac3 2.0%' THEN 'DD Stereo'
          WHEN scene_name LIKE '%aac 5.1%' OR file_path LIKE '%aac 5.1%' THEN 'AAC 5.1'
          WHEN scene_name LIKE '%aac 2.0%' OR scene_name LIKE '%aac%' OR file_path LIKE '%aac 2.0%' OR file_path LIKE '%aac%' THEN 'AAC Stereo'
          WHEN scene_name LIKE '%ac3%' OR scene_name LIKE '%ac-3%' OR file_path LIKE '%ac3%' OR file_path LIKE '%ac-3%' THEN 'AC3'
          WHEN scene_name LIKE '%7.1%' OR file_path LIKE '%7.1%' THEN '7.1'
          WHEN scene_name LIKE '%5.1%' OR file_path LIKE '%5.1%' THEN '5.1'
          WHEN scene_name LIKE '%2.0%' OR scene_name LIKE '%stereo%' OR file_path LIKE '%2.0%' OR file_path LIKE '%stereo%' THEN 'Stereo'
          WHEN scene_name LIKE '%flac%' OR file_path LIKE '%flac%' THEN 'FLAC'
          WHEN scene_name LIKE '%opus%' OR file_path LIKE '%opus%' THEN 'Opus'
          WHEN scene_name LIKE '%mp3%' OR file_path LIKE '%mp3%' THEN 'MP3'
          ELSE NULL
        END
        WHERE audio IS NULL
      `);
      db.exec(`
        UPDATE episodes SET audio = CASE
          WHEN scene_name LIKE '%atmos%' OR file_path LIKE '%atmos%' THEN 'Atmos'
          WHEN scene_name LIKE '%truehd%' OR file_path LIKE '%truehd%' THEN 'TrueHD'
          WHEN scene_name LIKE '%dts-hd%' OR scene_name LIKE '%dtshd%' OR file_path LIKE '%dts-hd%' OR file_path LIKE '%dtshd%' THEN 'DTS-HD'
          WHEN scene_name LIKE '%dts%' OR file_path LIKE '%dts%' THEN 'DTS'
          WHEN scene_name LIKE '%ddp7.1%' OR scene_name LIKE '%dd+7.1%' OR file_path LIKE '%ddp7.1%' OR file_path LIKE '%dd+7.1%' THEN 'DDP 7.1'
          WHEN scene_name LIKE '%ddp5.1%' OR scene_name LIKE '%dd+5.1%' OR scene_name LIKE '%ddp%' OR scene_name LIKE '%dd+%' OR file_path LIKE '%ddp5.1%' OR file_path LIKE '%dd+5.1%' OR file_path LIKE '%ddp%' OR file_path LIKE '%dd+%' THEN 'DDP 5.1'
          WHEN scene_name LIKE '%dd5.1%' OR scene_name LIKE '%ac3 5.1%' OR file_path LIKE '%dd5.1%' OR file_path LIKE '%ac3 5.1%' THEN 'DD 5.1'
          WHEN scene_name LIKE '%dd2.0%' OR scene_name LIKE '%ac3 2.0%' OR file_path LIKE '%dd2.0%' OR file_path LIKE '%ac3 2.0%' THEN 'DD Stereo'
          WHEN scene_name LIKE '%aac 5.1%' OR file_path LIKE '%aac 5.1%' THEN 'AAC 5.1'
          WHEN scene_name LIKE '%aac 2.0%' OR scene_name LIKE '%aac%' OR file_path LIKE '%aac 2.0%' OR file_path LIKE '%aac%' THEN 'AAC Stereo'
          WHEN scene_name LIKE '%ac3%' OR scene_name LIKE '%ac-3%' OR file_path LIKE '%ac3%' OR file_path LIKE '%ac-3%' THEN 'AC3'
          WHEN scene_name LIKE '%7.1%' OR file_path LIKE '%7.1%' THEN '7.1'
          WHEN scene_name LIKE '%5.1%' OR file_path LIKE '%5.1%' THEN '5.1'
          WHEN scene_name LIKE '%2.0%' OR scene_name LIKE '%stereo%' OR file_path LIKE '%2.0%' OR file_path LIKE '%stereo%' THEN 'Stereo'
          WHEN scene_name LIKE '%flac%' OR file_path LIKE '%flac%' THEN 'FLAC'
          WHEN scene_name LIKE '%opus%' OR file_path LIKE '%opus%' THEN 'Opus'
          WHEN scene_name LIKE '%mp3%' OR file_path LIKE '%mp3%' THEN 'MP3'
          ELSE NULL
        END
        WHERE audio IS NULL
      `);
    }
  },
  {
    id: 4,
    name: 'populate_resolution',
    run: (db) => {
      db.exec(`
        UPDATE movies SET resolution = CASE
          WHEN scene_name LIKE '%2160p%' OR scene_name LIKE '%4K%' OR scene_name LIKE '%4k%' THEN '2160p'
          WHEN scene_name LIKE '%1080p%' THEN '1080p'
          WHEN scene_name LIKE '%720p%' THEN '720p'
          WHEN scene_name LIKE '%480p%' THEN '480p'
          WHEN scene_name LIKE '%SD%' OR scene_name LIKE '%sd%' THEN 'SD'
          ELSE NULL
        END
        WHERE resolution IS NULL AND scene_name IS NOT NULL
      `);
      db.exec(`
        UPDATE episodes SET resolution = CASE
          WHEN scene_name LIKE '%2160p%' OR scene_name LIKE '%4K%' OR scene_name LIKE '%4k%' THEN '2160p'
          WHEN scene_name LIKE '%1080p%' THEN '1080p'
          WHEN scene_name LIKE '%720p%' THEN '720p'
          WHEN scene_name LIKE '%480p%' THEN '480p'
          WHEN scene_name LIKE '%SD%' OR scene_name LIKE '%sd%' THEN 'SD'
          ELSE NULL
        END
        WHERE resolution IS NULL AND scene_name IS NOT NULL
      `);
    }
  },
  {
    id: 5,
    name: 'fix_downloaded_status_and_watched_tmdb',
    run: (db) => {
      db.exec("UPDATE movies SET status = 'downloaded' WHERE file_path IS NOT NULL AND file_path != '' AND status != 'downloading'");
      db.exec("UPDATE shows SET status = 'downloaded' WHERE folder_path IS NOT NULL AND folder_path != '' AND status != 'downloading'");
      db.exec("UPDATE episodes SET status = 'downloaded' WHERE file_path IS NOT NULL AND file_path != '' AND status != 'downloading'");
      db.exec("CREATE TABLE IF NOT EXISTS watched_tmdb (tmdb_id INTEGER PRIMARY KEY, type TEXT NOT NULL);");
    }
  },
  {
    id: 6,
    name: 'seed_quality_profiles_and_admin',
    run: (db) => {
      const existingProfile = db.prepare('SELECT id FROM quality_profiles LIMIT 1').get();
      if (!existingProfile) {
        const defaultQualities = JSON.stringify(['720p', '1080p', '2160p']);
        db.prepare('INSERT INTO quality_profiles (name, preferred_resolution, qualities, cutoff, upgrade_allowed) VALUES (?, ?, ?, ?, ?)').run('Any (1080p+)', '1080p', defaultQualities, '1080p', 1);
      } else {
        db.prepare(`UPDATE quality_profiles SET qualities = ?, cutoff = ?, upgrade_allowed = ? WHERE qualities IS NULL`).run(JSON.stringify(['1080p']), '1080p', 1);
      }

      const existingAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
      if (!existingAdmin) {
        const authUsernameRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('authUsername');
        const authPasswordRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('authPassword');
        
        if (authUsernameRow && authUsernameRow.value) {
          const bcrypt = require('bcrypt');
          const password = authPasswordRow ? authPasswordRow.value : '';
          const hashedPassword = bcrypt.hashSync(password, 12);
          db.prepare("INSERT INTO users (username, password, role) VALUES (?, ?, 'admin')").run(
            authUsernameRow.value,
            hashedPassword
          );
        }
      }
    }
  },
  {
    id: 7,
    name: 'add_last_searched_at',
    run: (db) => {
      if (!hasColumn('movies', 'last_searched_at')) {
        db.exec("ALTER TABLE movies ADD COLUMN last_searched_at DATETIME;");
      }
      if (!hasColumn('episodes', 'last_searched_at')) {
        db.exec("ALTER TABLE episodes ADD COLUMN last_searched_at DATETIME;");
      }
    }
  },
  {
    id: 8,
    name: 'add_watched_at',
    run: (db) => {
      if (!hasColumn('movies', 'watched_at')) {
        db.exec("ALTER TABLE movies ADD COLUMN watched_at DATETIME;");
      }
      if (!hasColumn('episodes', 'watched_at')) {
        db.exec("ALTER TABLE episodes ADD COLUMN watched_at DATETIME;");
      }
      if (!hasColumn('shows', 'watched_at')) {
        db.exec("ALTER TABLE shows ADD COLUMN watched_at DATETIME;");
      }
    }
  },
  {
    id: 9,
    name: 'add_last_refreshed_at',
    run: (db) => {
      if (!hasColumn('movies', 'last_refreshed_at')) {
        db.exec("ALTER TABLE movies ADD COLUMN last_refreshed_at DATETIME;");
      }
      if (!hasColumn('shows', 'last_refreshed_at')) {
        db.exec("ALTER TABLE shows ADD COLUMN last_refreshed_at DATETIME;");
      }
    }
  },
  {
    id: 10,
    name: 'add_performance_indexes',
    run: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_movies_last_searched ON movies(last_searched_at);
        CREATE INDEX IF NOT EXISTS idx_episodes_last_searched ON episodes(last_searched_at);
        CREATE INDEX IF NOT EXISTS idx_movies_watched_at ON movies(watched_at);
        CREATE INDEX IF NOT EXISTS idx_episodes_watched_at ON episodes(watched_at);
        CREATE INDEX IF NOT EXISTS idx_movies_monitored ON movies(monitored);
        CREATE INDEX IF NOT EXISTS idx_episodes_monitored ON episodes(monitored);
      `);
    }
  },
  {
    id: 11,
    name: 'add_missing_performance_indexes',
    run: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_movies_release_date ON movies(release_date);
        CREATE INDEX IF NOT EXISTS idx_episodes_air_date ON episodes(air_date);
        CREATE INDEX IF NOT EXISTS idx_shows_quality_profile ON shows(quality_profile_id);
        CREATE INDEX IF NOT EXISTS idx_movies_quality_profile ON movies(quality_profile_id);
        CREATE INDEX IF NOT EXISTS idx_movies_watched ON movies(watched);
        CREATE INDEX IF NOT EXISTS idx_shows_watched ON shows(watched);
        CREATE INDEX IF NOT EXISTS idx_movies_genres ON movies(genres);
        CREATE INDEX IF NOT EXISTS idx_shows_genres ON shows(genres);
        CREATE INDEX IF NOT EXISTS idx_episodes_subtitles ON episodes(subtitles);
        CREATE INDEX IF NOT EXISTS idx_movies_added_at ON movies(added_at);
        CREATE INDEX IF NOT EXISTS idx_shows_added_at ON shows(added_at);
        CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
        CREATE INDEX IF NOT EXISTS idx_requests_user_id ON requests(user_id);
      `);
    }
  },
  {
    id: 12,
    name: 'add_episodes_syncing_column',
    run: (db) => {
      if (!hasColumn('shows', 'episodes_syncing')) {
        db.exec('ALTER TABLE shows ADD COLUMN episodes_syncing INTEGER NOT NULL DEFAULT 0;');
      }
    }
  },
  // NOTE: IDs 13 and 19–21 were intentionally removed during development.
  {
    id: 14,
    name: 'Add indexer_stats table',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS indexer_stats (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          indexer_name TEXT,
          media_type TEXT,
          response_time_ms INTEGER,
          success BOOLEAN,
          results_count INTEGER,
          error_message TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_indexer_stats_name ON indexer_stats(indexer_name);
        CREATE INDEX IF NOT EXISTS idx_indexer_stats_date ON indexer_stats(created_at);
      `);
    }
  },
  {
    id: 15,
    name: 'Add jwt_version column',
    run: (db) => {
      if (!hasColumn('users', 'jwt_version')) {
        db.exec('ALTER TABLE users ADD COLUMN jwt_version INTEGER DEFAULT 1;');
      }
    }
  },
  {
    id: 16,
    name: 'Add ignore_cleanup column',
    run: (db) => {
      if (!hasColumn('movies', 'ignore_cleanup')) {
        db.exec('ALTER TABLE movies ADD COLUMN ignore_cleanup INTEGER DEFAULT 0;');
      }
    }
  },
  {
    id: 17,
    name: 'Add unmanaged_files table',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS unmanaged_files (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          file_path TEXT UNIQUE,
          library_path TEXT,
          size INTEGER,
          detected_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
      `);
    }
  },
  {
    id: 18,
    name: 'smart_scheduler_tracking',
    run: (db) => {
      const alters = [
        ['movies', 'next_search_at', 'DATETIME'],
        ['movies', 'search_state', "TEXT DEFAULT 'PENDING'"],
        ['movies', 'retry_count', 'INTEGER DEFAULT 0'],
        ['movies', 'priority', 'INTEGER DEFAULT 0'],
        ['movies', 'last_provider_response', 'TEXT'],
        ['movies', 'first_seen_at', 'DATETIME'],
        ['movies', 'last_success_at', 'DATETIME'],
        ['movies', 'last_failure_at', 'DATETIME'],

        ['episodes', 'next_search_at', 'DATETIME'],
        ['episodes', 'search_state', "TEXT DEFAULT 'PENDING'"],
        ['episodes', 'retry_count', 'INTEGER DEFAULT 0'],
        ['episodes', 'priority', 'INTEGER DEFAULT 0'],
        ['episodes', 'last_provider_response', 'TEXT'],
        ['episodes', 'first_seen_at', 'DATETIME'],
        ['episodes', 'last_success_at', 'DATETIME'],
        ['episodes', 'last_failure_at', 'DATETIME']
      ];

      for (const [table, col, def] of alters) {
        if (!hasColumn(table, col)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
        }
      }

      // Initialize next_search_at and first_seen_at for existing monitored items
      db.exec(`
        UPDATE movies
        SET next_search_at = datetime('now'),
            first_seen_at = added_at,
            search_state = 'PENDING'
        WHERE next_search_at IS NULL AND status = 'monitored';

        UPDATE episodes
        SET next_search_at = datetime('now'),
            first_seen_at = added_at,
            search_state = 'PENDING'
        WHERE next_search_at IS NULL AND status = 'monitored';
      `);

      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_movies_next_search ON movies(next_search_at);
        CREATE INDEX IF NOT EXISTS idx_episodes_next_search ON episodes(next_search_at);
      `);
    }
  },
  {
    id: 22,
    name: 'Add episodes watched column and index',
    run: (db) => {
      if (!hasColumn('episodes', 'watched')) {
        db.exec('ALTER TABLE episodes ADD COLUMN watched INTEGER DEFAULT 0;');
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_episodes_watched ON episodes(watched);');
    }
  },
  {
    id: 23,
    name: 'Create watch_history table',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS watch_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tmdb_id INTEGER NOT NULL,
          type TEXT NOT NULL,
          season_number INTEGER,
          episode_number INTEGER,
          watched_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(tmdb_id, type, season_number, episode_number)
        );
        CREATE INDEX IF NOT EXISTS idx_watch_history_tmdb_id ON watch_history(tmdb_id);
        CREATE INDEX IF NOT EXISTS idx_watch_history_type ON watch_history(type);

        -- Migrate existing watched movies
        INSERT OR IGNORE INTO watch_history (tmdb_id, type, watched_at)
        SELECT tmdb_id, 'movie', COALESCE(watched_at, CURRENT_TIMESTAMP)
        FROM movies
        WHERE watched = 1 AND tmdb_id IS NOT NULL;

        -- Migrate existing watched episodes
        INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at)
        SELECT s.tmdb_id, 'episode', e.season_number, e.episode_number, COALESCE(e.watched_at, CURRENT_TIMESTAMP)
        FROM episodes e
        JOIN shows s ON e.show_id = s.id
        WHERE e.watched = 1 AND s.tmdb_id IS NOT NULL;
      `);
    }
  },
  {
    id: 24,
    name: 'Add runtime column',
    run: (db) => {
      if (!hasColumn('movies', 'runtime')) {
        db.exec('ALTER TABLE movies ADD COLUMN runtime INTEGER;');
      }
      if (!hasColumn('shows', 'runtime')) {
        db.exec('ALTER TABLE shows ADD COLUMN runtime INTEGER;');
      }
      if (!hasColumn('episodes', 'runtime')) {
        db.exec('ALTER TABLE episodes ADD COLUMN runtime INTEGER;');
      }
      if (!hasColumn('watch_history', 'runtime')) {
        db.exec('ALTER TABLE watch_history ADD COLUMN runtime INTEGER;');
      }
    }
  },
  {
    id: 25,
    name: 'Add watch_progress column',
    run: (db) => {
      if (!hasColumn('movies', 'watch_progress')) {
        db.exec('ALTER TABLE movies ADD COLUMN watch_progress INTEGER DEFAULT 0;');
      }
      if (!hasColumn('episodes', 'watch_progress')) {
        db.exec('ALTER TABLE episodes ADD COLUMN watch_progress INTEGER DEFAULT 0;');
      }
    }
  },
  {
    id: 26,
    name: 'Deduplicate watch_history and fix constraints',
    run: (db) => {
      db.exec(`
        -- Create a temporary table to hold the deduplicated data
        CREATE TABLE watch_history_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tmdb_id INTEGER NOT NULL,
          type TEXT NOT NULL,
          season_number INTEGER,
          episode_number INTEGER,
          watched_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          runtime INTEGER
        );

        -- Insert deduplicated data into the new table
        -- We group by the unique identifiers and keep the most recent watched_at date
        INSERT INTO watch_history_new (id, tmdb_id, type, season_number, episode_number, watched_at, runtime)
        SELECT MIN(id), tmdb_id, type, season_number, episode_number, MAX(watched_at), MAX(runtime) as runtime
        FROM watch_history
        GROUP BY tmdb_id, type, IFNULL(season_number, -1), IFNULL(episode_number, -1);

        -- Drop the old table and rename the new one
        DROP TABLE watch_history;
        ALTER TABLE watch_history_new RENAME TO watch_history;

        -- Create partial unique indexes to enforce uniqueness properly with NULLs
        CREATE UNIQUE INDEX idx_watch_history_movies ON watch_history(tmdb_id, type) WHERE type = 'movie';
        CREATE UNIQUE INDEX idx_watch_history_shows ON watch_history(tmdb_id, type) WHERE type = 'show';
        CREATE UNIQUE INDEX idx_watch_history_episodes ON watch_history(tmdb_id, type, season_number, episode_number) WHERE type = 'episode';

        -- Recreate regular indexes
        CREATE INDEX idx_watch_history_tmdb_id ON watch_history(tmdb_id);
        CREATE INDEX idx_watch_history_type ON watch_history(type);
      `);
    }
  },
  {
    id: 27,
    name: 'Clean up invalid subtitle languages from database',
    run: (db) => {
      const { VALID_LANGUAGES } = require('../utils/languages');
      
      const cleanSubtitles = (tableName) => {
        let updated = 0;
        const rows = db.prepare(`SELECT id, subtitles FROM ${tableName} WHERE subtitles IS NOT NULL AND subtitles != '[]'`).all();
        
        const updateStmt = db.prepare(`UPDATE ${tableName} SET subtitles = ? WHERE id = ?`);
        
        for (const row of rows) {
          try {
            const subs = JSON.parse(row.subtitles);
            if (!Array.isArray(subs)) continue;
            
            const cleanSubs = subs.filter(s => VALID_LANGUAGES.has(s.toLowerCase()));
            
            if (cleanSubs.length !== subs.length) {
              updateStmt.run(JSON.stringify(cleanSubs), row.id);
              updated++;
            }
          } catch {
            /* ignore malformed json entry */
          }
        }
        console.log(`[DB] Cleaned ${updated} rows in ${tableName} subtitle languages`);
      };

      cleanSubtitles('movies');
      cleanSubtitles('episodes');
    }
  },
  {
    id: 28,
    name: 'Backfill watch_history runtimes',
    run: (db) => {
      try {
        db.exec(`
          UPDATE watch_history
          SET runtime = (SELECT runtime FROM movies WHERE movies.tmdb_id = watch_history.tmdb_id LIMIT 1)
          WHERE type = 'movie' AND (runtime IS NULL OR runtime = 0);
        `);
      } catch (e) { console.error('[DB Migration 28] Step 1 non-fatal error:', e.message); }

      try {
        db.exec(`
          UPDATE watch_history
          SET runtime = (
            SELECT e.runtime 
            FROM episodes e 
            JOIN shows s ON e.show_id = s.id 
            WHERE s.tmdb_id = watch_history.tmdb_id 
              AND e.season_number = watch_history.season_number 
              AND e.episode_number = watch_history.episode_number
              AND e.runtime > 0
            LIMIT 1
          )
          WHERE type = 'episode' AND (runtime IS NULL OR runtime = 0);
        `);
      } catch (e) { console.error('[DB Migration 28] Step 2 non-fatal error:', e.message); }

      try {
        db.exec(`
          UPDATE watch_history
          SET runtime = (SELECT runtime FROM shows WHERE shows.tmdb_id = watch_history.tmdb_id AND shows.runtime > 0 LIMIT 1)
          WHERE type = 'episode' AND (runtime IS NULL OR runtime = 0);
        `);
      } catch (e) { console.error('[DB Migration 28] Step 3 non-fatal error:', e.message); }
    }
  },
  {
    id: 29,
    name: 'Backfill watch_history runtimes (post-scan)',
    run: (db) => {
      console.log('[DB Migration 29] Backfilling watch_history runtimes from movies/episodes...');

      const movieResult = db.prepare(`
        UPDATE watch_history
        SET runtime = (SELECT runtime FROM movies WHERE movies.tmdb_id = watch_history.tmdb_id AND movies.runtime > 0 LIMIT 1)
        WHERE type = 'movie' AND runtime IS NULL
      `).run();
      console.log(`[DB Migration 29] Movies backfilled: ${movieResult.changes}`);

      const epResult = db.prepare(`
        UPDATE watch_history
        SET runtime = (
          SELECT e.runtime 
          FROM episodes e 
          JOIN shows s ON e.show_id = s.id 
          WHERE s.tmdb_id = watch_history.tmdb_id 
            AND e.season_number = watch_history.season_number 
            AND e.episode_number = watch_history.episode_number
            AND e.runtime > 0
          LIMIT 1
        )
        WHERE type = 'episode' AND runtime IS NULL
      `).run();
      console.log(`[DB Migration 29] Episodes backfilled: ${epResult.changes}`);

      const remainingNull = db.prepare(`
        SELECT COUNT(*) as count FROM watch_history WHERE runtime IS NULL
      `).get();
      console.log(`[DB Migration 29] Remaining NULL runtimes: ${remainingNull.count}`);
    }
  },
  {
    id: 30,
    name: 'add_calendar_day_offset_to_shows',
    run: (db) => {
      if (!hasColumn('shows', 'calendar_day_offset')) {
        db.exec('ALTER TABLE shows ADD COLUMN calendar_day_offset INTEGER DEFAULT 0;');
      }
    }
  },
  {
    id: 31,
    name: 'sync_episodes_watched_from_watch_history',
    run: (db) => {
      // 1. Sync episode watched state from episode-level watch_history
      db.prepare(`
        UPDATE episodes
        SET watched = 1,
            watched_at = COALESCE(episodes.watched_at, (
              SELECT w.watched_at 
              FROM watch_history w 
              JOIN shows s ON s.tmdb_id = w.tmdb_id
              WHERE s.id = episodes.show_id 
                AND w.type = 'episode' 
                AND w.season_number = episodes.season_number 
                AND w.episode_number = episodes.episode_number
              LIMIT 1
            ))
        WHERE watched = 0 AND EXISTS (
          SELECT 1 
          FROM watch_history w 
          JOIN shows s ON s.tmdb_id = w.tmdb_id
          WHERE s.id = episodes.show_id 
            AND w.type = 'episode' 
            AND w.season_number = episodes.season_number 
            AND w.episode_number = episodes.episode_number
        )
      `).run();

      // 2. Sync episode watched state from show-level watch_history (completed shows)
      db.prepare(`
        UPDATE episodes
        SET watched = 1,
            watched_at = COALESCE(episodes.watched_at, (
              SELECT w.watched_at 
              FROM watch_history w 
              JOIN shows s ON s.tmdb_id = w.tmdb_id
              WHERE s.id = episodes.show_id 
                AND w.type = 'show'
              LIMIT 1
            ))
        WHERE watched = 0 AND EXISTS (
          SELECT 1 
          FROM watch_history w 
          JOIN shows s ON s.tmdb_id = w.tmdb_id
          WHERE s.id = episodes.show_id 
            AND w.type = 'show'
        )
      `).run();

      // 3. Backfill individual episode watch_history rows for show-level completed shows
      const showsWithShowLevel = db.prepare(`
        SELECT s.id, s.tmdb_id, w.watched_at 
        FROM shows s
        JOIN watch_history w ON s.tmdb_id = w.tmdb_id AND w.type = 'show'
      `).all();

      const insertHistory = db.prepare('INSERT OR IGNORE INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime) VALUES (?, ?, ?, ?, ?, ?)');
      for (const s of showsWithShowLevel) {
        const eps = db.prepare('SELECT season_number, episode_number, runtime FROM episodes WHERE show_id = ?').all(s.id);
        for (const ep of eps) {
          insertHistory.run(s.tmdb_id, 'episode', ep.season_number, ep.episode_number, s.watched_at, ep.runtime || null);
        }
      }

      // 4. Mark shows as watched where all episodes are watched
      db.prepare(`
        UPDATE shows
        SET watched = 1
        WHERE watched = 0 
          AND id IN (
            SELECT show_id FROM episodes GROUP BY show_id HAVING COUNT(*) > 0 AND MIN(watched) = 1
          )
      `).run();

      // 5. Sync movie watched state from watch_history
      db.prepare(`
        UPDATE movies
        SET watched = 1,
            watched_at = COALESCE(movies.watched_at, (
              SELECT w.watched_at FROM watch_history w WHERE w.tmdb_id = movies.tmdb_id AND w.type = 'movie' LIMIT 1
            ))
        WHERE watched = 0 AND EXISTS (
          SELECT 1 FROM watch_history w WHERE w.tmdb_id = movies.tmdb_id AND w.type = 'movie'
        )
      `).run();
    }
  },
  {
    id: 32,
    name: 'remove_calendar_day_offset_from_shows',
    run: (db) => {
      if (hasColumn('shows', 'calendar_day_offset')) {
        db.exec('ALTER TABLE shows DROP COLUMN calendar_day_offset;');
      }
    }
  },
  {
    id: 33,
    name: 'unique_requests_per_media',
    run: (db) => {
      // Remove duplicate requests first (keep the oldest), then enforce uniqueness
      db.exec(`
        DELETE FROM requests WHERE id NOT IN (
          SELECT MIN(id) FROM requests GROUP BY tmdb_id, type
        );
      `);
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_requests_tmdb_type ON requests(tmdb_id, type);');
    }
  },
  {
    id: 34,
    name: 'perf_indexes',
    run: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_logs_created_at ON logs(created_at);
        CREATE INDEX IF NOT EXISTS idx_watch_history_watched_at ON watch_history(watched_at);
        CREATE INDEX IF NOT EXISTS idx_movies_title_nocase ON movies(title COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_shows_title_nocase ON shows(title COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_play_history_created_at ON play_history(created_at);
        CREATE INDEX IF NOT EXISTS idx_indexer_stats_created_at ON indexer_stats(created_at);
      `);
    }
  },
  {
    id: 35,
    name: 'episode_season_lookup_indexes',
    run: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_episodes_show_season ON episodes(show_id, season_number);
        CREATE INDEX IF NOT EXISTS idx_episodes_show_season_ep ON episodes(show_id, season_number, episode_number);
      `);
    }
  },
  {
    id: 36,
    name: 'cleanup_corrupt_sub_lang_codes',
    run: (db) => {
      const validCodes = new Set([
        'ab','aa','af','ak','sq','am','ar','an','hy','as','av','ae','ay','az','bm','ba','eu','be','bn','bh','bi','bs','br','bg','my','ca','ch','ce','ny','zh','cv','kw','co','cr','hr','cs','da','dv','nl','dz','en','eo','et','ee','fo','fj','fi','fr','ff','gl','ka','de','el','gn','gu','ht','ha','he','hz','hi','ho','hu','ia','id','ie','ga','ig','ik','io','is','it','iu','ja','jv','kl','kn','kr','ks','kk','km','ki','rw','ky','kv','kg','ko','ku','kj','la','lb','lg','li','ln','lo','lt','lu','lv','gv','mk','mg','ms','ml','mt','mi','mr','mh','mn','na','nv','nd','ne','ng','nb','nn','no','ii','nr','oc','oj','cu','om','or','os','pa','pi','fa','pl','ps','pt','qu','rm','rn','ro','ru','sa','sc','sd','se','sm','sg','sr','gd','sn','si','sk','sl','so','st','es','su','sw','ss','sv','ta','te','tg','th','ti','bo','tk','tl','tn','to','tr','ts','tt','tw','ty','ug','uk','ur','uz','ve','vi','vo','wa','cy','wo','fy','xh','yi','yo','za','zu',
        'eng', 'fre', 'fra', 'ger', 'deu', 'dut', 'nld', 'spa', 'ita', 'por'
      ]);
      const invalid = ['man', 'day', 'out', 'die', 'war', 'boy', 'one', 'all'];
      const movieRows = db.prepare("SELECT id, subtitles FROM movies WHERE subtitles IS NOT NULL AND subtitles != '[]'").all();
      for (const row of movieRows) {
        try {
          const parsed = JSON.parse(row.subtitles);
          const filtered = parsed.filter(l => validCodes.has(l) && !invalid.includes(l));
          if (filtered.length !== parsed.length) {
            db.prepare('UPDATE movies SET subtitles = ? WHERE id = ?').run(JSON.stringify(filtered), row.id);
          }
        } catch { /* ignore */ }
      }
      const epRows = db.prepare("SELECT id, subtitles FROM episodes WHERE subtitles IS NOT NULL AND subtitles != '[]'").all();
      for (const row of epRows) {
        try {
          const parsed = JSON.parse(row.subtitles);
          const filtered = parsed.filter(l => validCodes.has(l) && !invalid.includes(l));
          if (filtered.length !== parsed.length) {
            db.prepare('UPDATE episodes SET subtitles = ? WHERE id = ?').run(JSON.stringify(filtered), row.id);
          }
        } catch { /* ignore */ }
      }
    }
  },
  {
    id: 37,
    name: 'add_subtitle_sync_columns',
    run: (db) => {
      try {
        db.exec("ALTER TABLE subtitle_tracks ADD COLUMN sync_status TEXT DEFAULT 'unknown';");
      } catch { /* column might exist */ }
      try {
        db.exec("ALTER TABLE subtitle_tracks ADD COLUMN sync_offset REAL DEFAULT 0;");
      } catch { /* column might exist */ }
      try {
        db.exec("ALTER TABLE subtitle_tracks ADD COLUMN sync_details TEXT;");
      } catch { /* column might exist */ }
    }
  },
  {
    id: 38,
    name: 'add_music_tables',
    run: (db) => {
      db.exec(`
        -- Music artists
        CREATE TABLE IF NOT EXISTS music_artists (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          mbid TEXT UNIQUE,
          name TEXT NOT NULL,
          sort_name TEXT,
          overview TEXT,
          genres TEXT DEFAULT '[]',
          image_path TEXT,
          status TEXT DEFAULT 'monitored',
          monitored INTEGER DEFAULT 1,
          added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_refreshed_at DATETIME,
          folder_path TEXT,
          quality_profile_id INTEGER,
          rating REAL DEFAULT 0,
          disambiguation TEXT
        );

        -- Music albums (release groups)
        CREATE TABLE IF NOT EXISTS music_albums (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          mbid TEXT UNIQUE,
          artist_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          release_date TEXT,
          year INTEGER,
          album_type TEXT DEFAULT 'album',
          cover_path TEXT,
          overview TEXT,
          genres TEXT DEFAULT '[]',
          label TEXT,
          status TEXT DEFAULT 'monitored',
          monitored INTEGER DEFAULT 1,
          added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_refreshed_at DATETIME,
          folder_path TEXT,
          quality_profile_id INTEGER,
          track_count INTEGER DEFAULT 0,
          file_format TEXT,
          file_bitdepth INTEGER,
          file_samplerate INTEGER,
          file_size INTEGER DEFAULT 0,
          FOREIGN KEY (artist_id) REFERENCES music_artists(id) ON DELETE CASCADE
        );

        -- Music tracks
        CREATE TABLE IF NOT EXISTS music_tracks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          mbid TEXT,
          album_id INTEGER NOT NULL,
          artist_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          track_number INTEGER,
          disc_number INTEGER DEFAULT 1,
          duration INTEGER,
          file_path TEXT,
          file_size INTEGER DEFAULT 0,
          format TEXT,
          bitrate INTEGER,
          bitdepth INTEGER,
          samplerate INTEGER,
          status TEXT DEFAULT 'monitored',
          monitored INTEGER DEFAULT 1,
          isrc TEXT,
          added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(album_id, disc_number, track_number),
          FOREIGN KEY (album_id) REFERENCES music_albums(id) ON DELETE CASCADE,
          FOREIGN KEY (artist_id) REFERENCES music_artists(id) ON DELETE CASCADE
        );

        -- Music quality profiles (separate from video profiles)
        CREATE TABLE IF NOT EXISTS music_quality_profiles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          preferred_format TEXT DEFAULT 'FLAC',
          accepted_formats TEXT DEFAULT '["FLAC","MP3"]',
          min_bitrate INTEGER DEFAULT 0,
          cutoff_format TEXT DEFAULT 'FLAC',
          upgrade_allowed INTEGER DEFAULT 1
        );

        -- Music requests (separate to avoid UNIQUE constraint on existing requests table)
        CREATE TABLE IF NOT EXISTS music_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          mbid TEXT,
          type TEXT NOT NULL,
          title TEXT,
          artist_name TEXT,
          cover_path TEXT,
          status TEXT DEFAULT 'pending',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        -- Indexes
        CREATE INDEX IF NOT EXISTS idx_music_artists_mbid ON music_artists(mbid);
        CREATE INDEX IF NOT EXISTS idx_music_artists_name ON music_artists(name COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_music_artists_monitored ON music_artists(monitored);
        CREATE INDEX IF NOT EXISTS idx_music_artists_status ON music_artists(status);

        CREATE INDEX IF NOT EXISTS idx_music_albums_mbid ON music_albums(mbid);
        CREATE INDEX IF NOT EXISTS idx_music_albums_artist ON music_albums(artist_id);
        CREATE INDEX IF NOT EXISTS idx_music_albums_monitored ON music_albums(monitored);
        CREATE INDEX IF NOT EXISTS idx_music_albums_status ON music_albums(status);
        CREATE INDEX IF NOT EXISTS idx_music_albums_year ON music_albums(year);
        CREATE INDEX IF NOT EXISTS idx_music_albums_added ON music_albums(added_at);

        CREATE INDEX IF NOT EXISTS idx_music_tracks_album ON music_tracks(album_id);
        CREATE INDEX IF NOT EXISTS idx_music_tracks_artist ON music_tracks(artist_id);
        CREATE INDEX IF NOT EXISTS idx_music_tracks_file ON music_tracks(file_path);

        CREATE INDEX IF NOT EXISTS idx_music_requests_user ON music_requests(user_id);
        CREATE INDEX IF NOT EXISTS idx_music_requests_status ON music_requests(status);
      `);

      // Seed a default music quality profile
      const existing = db.prepare('SELECT id FROM music_quality_profiles LIMIT 1').get();
      if (!existing) {
        db.prepare(`
          INSERT INTO music_quality_profiles (name, preferred_format, accepted_formats, cutoff_format, upgrade_allowed)
          VALUES (?, ?, ?, ?, ?)
        `).run('Lossless (FLAC)', 'FLAC', JSON.stringify(['FLAC', 'MP3', 'AAC']), 'FLAC', 1);
        db.prepare(`
          INSERT INTO music_quality_profiles (name, preferred_format, accepted_formats, min_bitrate, cutoff_format, upgrade_allowed)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run('Lossy (MP3 320)', 'MP3', JSON.stringify(['MP3', 'AAC']), 320, 'MP3', 0);
      }
    }
  },
  {
    id: 39,
    name: 'add_album_expected_track_count',
    run: (db) => {
      if (!hasColumn('music_albums', 'expected_track_count')) {
        db.exec("ALTER TABLE music_albums ADD COLUMN expected_track_count INTEGER DEFAULT 0;");
      }
    }
  },
  {
    id: 40,
    name: 'remove_all_season_0_specials',
    run: (db) => {
      const res = db.prepare('DELETE FROM episodes WHERE season_number = 0').run();
      console.log(`[DB Migration 40] Removed ${res.changes} season 0 special episodes`);
    }
  },
  {
    id: 41,
    name: 'remove_undownloaded_non_album_releases',
    run: (db) => {
      const res = db.prepare(`
        DELETE FROM music_albums
        WHERE LOWER(album_type) != 'album'
          AND status != 'downloaded'
          AND id NOT IN (SELECT DISTINCT album_id FROM music_tracks WHERE file_path IS NOT NULL)
      `).run();
      console.log(`[DB Migration 41] Removed ${res.changes} undownloaded non-album releases (singles/EPs)`);
    }
  },
  {
    id: 42,
    name: 'update_partial_album_statuses',
    run: (db) => {
      const res = db.prepare(`
        UPDATE music_albums
        SET status = 'partial'
        WHERE expected_track_count > 0
          AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = music_albums.id AND file_path IS NOT NULL) < expected_track_count
          AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = music_albums.id AND file_path IS NOT NULL) > 0
      `).run();
      console.log(`[DB Migration 42] Updated ${res.changes} partially downloaded albums to status 'partial'`);
    }
  },
  {
    id: 43,
    name: 'consolidate_duplicate_featuring_artists',
    run: (db) => {
      const mergeDuplicateArtist = (primary, dup) => {
        console.log(`[DB Migration 43] Merging duplicate artist "${dup.name}" (id: ${dup.id}) into "${primary.name}" (id: ${primary.id})`);
        const dupAlbums = db.prepare('SELECT * FROM music_albums WHERE artist_id = ?').all(dup.id);
        for (const da of dupAlbums) {
          let targetAlbum = null;
          if (da.folder_path) {
            targetAlbum = db.prepare('SELECT id, title, expected_track_count FROM music_albums WHERE artist_id = ? AND folder_path = ? LIMIT 1').get(primary.id, da.folder_path);
          }
          if (!targetAlbum) {
            targetAlbum = db.prepare('SELECT id, title, expected_track_count FROM music_albums WHERE artist_id = ? AND title LIKE ? COLLATE NOCASE LIMIT 1').get(primary.id, da.title);
          }
          if (!targetAlbum) {
            const cleanNorm = da.title.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
            const pAlbums = db.prepare('SELECT id, title, expected_track_count FROM music_albums WHERE artist_id = ?').all(primary.id);
            targetAlbum = pAlbums.find(pa => pa.title.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() === cleanNorm) || null;
          }

          if (targetAlbum) {
            const tracks = db.prepare('SELECT * FROM music_tracks WHERE album_id = ?').all(da.id);
            for (const trk of tracks) {
              const existing = db.prepare('SELECT id, file_path FROM music_tracks WHERE album_id = ? AND disc_number = ? AND track_number = ?').get(targetAlbum.id, trk.disc_number, trk.track_number);
              if (existing) {
                if (existing.file_path && existing.file_path !== trk.file_path) {
                  const maxTrk = db.prepare('SELECT COALESCE(MAX(track_number), 0) as m FROM music_tracks WHERE album_id = ? AND disc_number = ?').get(targetAlbum.id, trk.disc_number)?.m || 0;
                  db.prepare('UPDATE music_tracks SET artist_id = ?, album_id = ?, track_number = ? WHERE id = ?').run(primary.id, targetAlbum.id, maxTrk + 1, trk.id);
                } else {
                  db.prepare(`UPDATE music_tracks SET file_path = ?, file_size = ?, format = ?, bitrate = ?, bitdepth = ?, samplerate = ?, duration = ?, status = 'downloaded' WHERE id = ?`)
                    .run(trk.file_path, trk.file_size, trk.format, trk.bitrate, trk.bitdepth, trk.samplerate, trk.duration, existing.id);
                  db.prepare('DELETE FROM music_tracks WHERE id = ?').run(trk.id);
                }
              } else {
                db.prepare('UPDATE music_tracks SET artist_id = ?, album_id = ? WHERE id = ?').run(primary.id, targetAlbum.id, trk.id);
              }
            }
            db.prepare('DELETE FROM music_albums WHERE id = ?').run(da.id);
            db.prepare(`
              UPDATE music_albums SET
                status = CASE
                  WHEN expected_track_count > 0 AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) >= expected_track_count THEN 'downloaded'
                  WHEN expected_track_count > 0 AND (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) > 0 THEN 'partial'
                  WHEN (SELECT COUNT(*) FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL) > 0 THEN 'downloaded'
                  ELSE 'monitored'
                END,
                track_count = (SELECT COUNT(*) FROM music_tracks WHERE album_id = ?),
                file_size = (SELECT COALESCE(SUM(file_size), 0) FROM music_tracks WHERE album_id = ?)
              WHERE id = ?
            `).run(targetAlbum.id, targetAlbum.id, targetAlbum.id, targetAlbum.id, targetAlbum.id, targetAlbum.id);
          } else {
            db.prepare('UPDATE music_albums SET artist_id = ? WHERE id = ?').run(primary.id, da.id);
            db.prepare('UPDATE music_tracks SET artist_id = ? WHERE album_id = ?').run(primary.id, da.id);
          }
        }
        db.prepare('DELETE FROM music_artists WHERE id = ?').run(dup.id);
      };

      // 1. Merge duplicate artists sharing folder_path
      const allArtists = db.prepare('SELECT id, name, folder_path FROM music_artists WHERE folder_path IS NOT NULL').all();
      const byFolder = new Map();
      for (const a of allArtists) {
        const norm = path.resolve(a.folder_path);
        if (!byFolder.has(norm)) byFolder.set(norm, []);
        byFolder.get(norm).push(a);
      }

      for (const [folder, artists] of byFolder.entries()) {
        if (artists.length <= 1) continue;
        const folderBase = path.basename(folder).toLowerCase();
        let primary = artists.find(a => a.name.toLowerCase() === folderBase);
        if (!primary) {
          primary = artists.find(a => !a.name.includes(',') && !a.name.toLowerCase().includes('feat') && !a.name.toLowerCase().includes('ft.'));
        }
        if (!primary) {
          primary = [...artists].sort((a, b) => a.name.length - b.name.length || a.id - b.id)[0];
        }
        const duplicates = artists.filter(a => a.id !== primary.id);
        for (const dup of duplicates) {
          mergeDuplicateArtist(primary, dup);
        }
      }

      // 2. Merge foreign artists whose tracks are inside another primary artist folder
      const primaryArtists = db.prepare('SELECT id, name, folder_path FROM music_artists WHERE folder_path IS NOT NULL').all();
      for (const pa of primaryArtists) {
        const foreignArtistRows = db.prepare(`
          SELECT DISTINCT a.id, a.name, a.folder_path 
          FROM music_tracks t
          JOIN music_artists a ON t.artist_id = a.id
          WHERE t.file_path LIKE ? AND t.artist_id != ?
        `).all(pa.folder_path + '/%', pa.id);

        for (const dup of foreignArtistRows) {
          mergeDuplicateArtist(pa, dup);
        }
      }
    }
  },
  {
    id: 44,
    name: 'fix_mismatched_artist_mbids',
    run: (db) => {
      // Fix known mismatched MBID for Jay Z (Jeremy Jackson -> Shawn Carter)
      db.prepare(`
        UPDATE music_artists
        SET mbid = 'f82bcf78-5b69-4622-a5ef-73800768d9ac',
            sort_name = 'Jay‐Z',
            disambiguation = 'US rapper',
            last_refreshed_at = NULL
        WHERE (name LIKE 'Jay Z' OR name LIKE 'Jay-Z' OR name LIKE 'JAŸ-Z')
          AND (mbid = 'e1a54a6f-608f-461f-875e-3f55eb1d1144' OR mbid IS NULL);
      `).run();

      // Reset last_refreshed_at for any monitored artist with 0 albums so that
      // on-demand loading or library scan pulls their complete discography from MusicBrainz
      db.prepare(`
        UPDATE music_artists
        SET last_refreshed_at = NULL
        WHERE monitored = 1
          AND (SELECT COUNT(*) FROM music_albums WHERE artist_id = music_artists.id) = 0;
      `).run();
    }
  },
  {
    id: 45,
    name: 'add_user_id_to_watch_history_and_indexes',
    run: (db) => {
      if (!hasColumn('watch_history', 'user_id')) {
        db.exec('ALTER TABLE watch_history ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;');
        db.exec('CREATE INDEX IF NOT EXISTS idx_watch_history_user_id ON watch_history(user_id);');
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_requests_user_id ON requests(user_id);');
    }
  },
  {
    id: 46,
    name: 'add_user_quotas_and_permissions',
    run: (db) => {
      if (!hasColumn('users', 'request_limit')) {
        db.exec('ALTER TABLE users ADD COLUMN request_limit INTEGER DEFAULT NULL;');
      }
      if (!hasColumn('users', 'permissions')) {
        db.exec("ALTER TABLE users ADD COLUMN permissions TEXT DEFAULT '{}';");
      }
    }
  },
  {
    id: 47,
    name: 'unmonitor_albums_of_unmonitored_artists',
    run: (db) => {
      db.prepare(`
        UPDATE music_albums
        SET monitored = 0,
            status = CASE WHEN status = 'monitored' THEN 'unmonitored' ELSE status END
        WHERE artist_id IN (SELECT id FROM music_artists WHERE monitored = 0);
      `).run();
      db.prepare(`
        UPDATE music_tracks
        SET monitored = 0,
            status = CASE WHEN status = 'monitored' THEN 'unmonitored' ELSE status END
        WHERE album_id IN (
          SELECT al.id FROM music_albums al
          JOIN music_artists a ON al.artist_id = a.id
          WHERE a.monitored = 0
        );
      `).run();
    }
  },
  {
    id: 48,
    name: 'cleanup_orphan_watch_progress_and_unwatched_timestamps',
    run: (db) => {
      db.prepare("UPDATE episodes SET watched_at = NULL WHERE watched = 0 AND watched_at IS NOT NULL;").run();
      db.prepare("UPDATE movies SET watched_at = NULL WHERE watched = 0 AND watched_at IS NOT NULL;").run();
      db.prepare(`
        UPDATE episodes
        SET watch_progress = 0
        WHERE show_id IN (
          SELECT show_id FROM episodes GROUP BY show_id HAVING SUM(watched) = 0
        )
        AND show_id NOT IN (
          SELECT s.id FROM shows s JOIN watch_history w ON s.tmdb_id = w.tmdb_id
        );
      `).run();
    }
  },
  {
    id: 49,
    name: 'purge_untracked_users_watch_history',
    run: (db) => {
      const settingRow = db.prepare("SELECT value FROM settings WHERE key = 'autoWatchUser'").get();
      const authUserRow = db.prepare("SELECT value FROM settings WHERE key = 'authUsername'").get();
      const adminUsers = db.prepare("SELECT username FROM users WHERE role = 'admin'").all().map(u => (u.username || '').toLowerCase());

      let allowedUsers = [];
      if (settingRow?.value && settingRow.value.trim() !== '') {
        if (settingRow.value.trim() === '*') return;
        allowedUsers = settingRow.value.split(',').map(u => u.trim().toLowerCase()).filter(Boolean);
      } else {
        if (authUserRow?.value) allowedUsers.push(authUserRow.value.trim().toLowerCase());
        allowedUsers.push(...adminUsers);
      }

      if (allowedUsers.length === 0) return;

      const allPlays = db.prepare("SELECT * FROM play_history WHERE user IS NOT NULL").all();
      const untrackedPlays = allPlays.filter(p => !allowedUsers.includes((p.user || '').trim().toLowerCase()));

      const cleanTitle = (raw) => (raw || '').replace(/\s*\(\d{4}\)\s*$/, '').trim();

      for (const play of untrackedPlays) {
        if (!play.title) continue;

        const alsoTracked = allPlays.some(p => p.title === play.title && allowedUsers.includes((p.user || '').trim().toLowerCase()));
        if (alsoTracked) continue;

        if (play.type === 'movie') {
          const cleaned = cleanTitle(play.title);
          const movie = db.prepare('SELECT id, tmdb_id FROM movies WHERE title = ? COLLATE NOCASE OR title = ? COLLATE NOCASE').get(play.title, cleaned);
          if (movie?.tmdb_id) {
            db.prepare("DELETE FROM watch_history WHERE tmdb_id = ? AND type = 'movie'").run(movie.tmdb_id);
            db.prepare("UPDATE movies SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE id = ?").run(movie.id);
          }
        } else if (play.type === 'episode') {
          const match = play.title.match(/^(.*) - S(\d+)E(\d+)$/i);
          if (match) {
            const [, rawShowTitle, seasonStr, epStr] = match;
            const sNum = parseInt(seasonStr, 10);
            const eNum = parseInt(epStr, 10);
            const cleanedShowTitle = cleanTitle(rawShowTitle);
            const show = db.prepare('SELECT id, tmdb_id FROM shows WHERE title = ? COLLATE NOCASE OR title = ? COLLATE NOCASE').get(rawShowTitle, cleanedShowTitle);
            if (show?.tmdb_id) {
              db.prepare("DELETE FROM watch_history WHERE tmdb_id = ? AND type = 'episode' AND season_number = ? AND episode_number = ?").run(show.tmdb_id, sNum, eNum);
              db.prepare("UPDATE episodes SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE show_id = ? AND season_number = ? AND episode_number = ?").run(show.id, sNum, eNum);
            }
          }
        }
      }

      db.prepare(`
        UPDATE shows
        SET watched = 0
        WHERE id NOT IN (SELECT DISTINCT show_id FROM episodes WHERE watched = 1);
      `).run();

      db.prepare(`
        UPDATE episodes
        SET watch_progress = 0
        WHERE show_id NOT IN (SELECT DISTINCT show_id FROM episodes WHERE watched = 1);
      `).run();
    }
  },
  {
    id: 50,
    name: 'add_network_and_origin_country_to_shows',
    run: (db) => {
      if (!hasColumn('shows', 'network')) {
        db.exec('ALTER TABLE shows ADD COLUMN network TEXT;');
      }
      if (!hasColumn('shows', 'origin_country')) {
        db.exec('ALTER TABLE shows ADD COLUMN origin_country TEXT;');
      }
    }
  },
  {
    id: 51,
    name: 'purge_untracked_play_history_and_restore_admin_watch_state',
    run: (db) => {
      const settingRow = db.prepare("SELECT value FROM settings WHERE key = 'autoWatchUser'").get();
      const authUserRow = db.prepare("SELECT value FROM settings WHERE key = 'authUsername'").get();
      const adminUsers = db.prepare("SELECT username FROM users WHERE role = 'admin'").all().map(u => (u.username || '').toLowerCase());

      let allowedUsers = [];
      if (settingRow?.value && settingRow.value.trim() !== '') {
        if (settingRow.value.trim() === '*') return;
        allowedUsers = settingRow.value.split(',').map(u => u.trim().toLowerCase()).filter(Boolean);
      } else {
        if (authUserRow?.value) allowedUsers.push(authUserRow.value.trim().toLowerCase());
        allowedUsers.push(...adminUsers);
      }

      if (allowedUsers.length > 0) {
        // Purge untracked plays from play_history so they don't linger
        const placeholders = allowedUsers.map(() => '?').join(',');
        db.prepare(`DELETE FROM play_history WHERE user IS NOT NULL AND LOWER(TRIM(user)) NOT IN (${placeholders})`).run(...allowedUsers);
      }

      // Re-link watch_history entries with missing user_id to admin user if an admin exists
      const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
      if (admin) {
        db.prepare("UPDATE watch_history SET user_id = ? WHERE user_id IS NULL").run(admin.id);
      }
    }
  },
  {
    id: 52,
    name: 'protect_franchises_from_cleanup',
    run: (db) => {
      // Protect franchise titles specifically requested by user
      db.prepare(`
        UPDATE movies
        SET ignore_cleanup = 1
        WHERE LOWER(title) LIKE '%matrix%'
           OR LOWER(title) LIKE '%hacker%'
           OR LOWER(title) LIKE '%takedown%'
           OR LOWER(title) LIKE '%takeover%';
      `).run();
    }
  },
  {
    id: 53,
    name: 'normalize_subtitles_language_codes',
    run: (db) => {
      const { normalizeLanguageCode } = require('../utils/languages');
      for (const table of ['movies', 'episodes']) {
        const rows = db.prepare(`SELECT id, subtitles FROM ${table} WHERE subtitles IS NOT NULL AND subtitles != '' AND subtitles != '[]'`).all();
        const updateStmt = db.prepare(`UPDATE ${table} SET subtitles = ? WHERE id = ?`);
        for (const row of rows) {
          try {
            const raw = JSON.parse(row.subtitles);
            if (Array.isArray(raw)) {
              const normalized = [...new Set(raw.map(normalizeLanguageCode).filter(Boolean))];
              const newJson = JSON.stringify(normalized);
              if (newJson !== row.subtitles) {
                updateStmt.run(newJson, row.id);
              }
            }
          } catch { /* skip */ }
        }
      }
    }
  },
  {
    id: 54,
    name: 'sync_external_subtitles_only',
    run: (db) => {
      const fs = require('fs');
      const path = require('path');
      const { normalizeLanguageCode } = require('../utils/languages');
      const SUBTITLE_EXTS = ['.srt', '.sub', '.vtt', '.ass', '.ssa'];

      const getDiskSubtitles = (filePath) => {
        try {
          if (!filePath) return [];
          const dir = path.dirname(filePath);
          if (!fs.existsSync(dir)) return [];
          const items = fs.readdirSync(dir);
          const langs = [];
          for (const item of items) {
            const ext = path.extname(item).toLowerCase();
            if (!SUBTITLE_EXTS.includes(ext)) continue;
            let name = path.basename(item, ext);
            name = name.replace(/[._-](?:forced|sdh|hi|cc|\d+)$/i, '');
            const match = name.match(/(?:^|[._-])([a-z]{2,3}|english|dutch|french|german|spanish|italian|portuguese)$/i);
            if (match) {
              const norm = normalizeLanguageCode(match[1]);
              if (norm) langs.push(norm);
            }
          }
          return [...new Set(langs)];
        } catch {
          return [];
        }
      };

      for (const table of ['movies', 'episodes']) {
        const rows = db.prepare(`SELECT id, file_path FROM ${table} WHERE file_path IS NOT NULL AND file_path != ''`).all();
        const updateStmt = db.prepare(`UPDATE ${table} SET subtitles = ? WHERE id = ?`);
        for (const row of rows) {
          try {
            const diskSubs = getDiskSubtitles(row.file_path);
            updateStmt.run(JSON.stringify(diskSubs), row.id);
          } catch { /* skip */ }
        }
      }
    }
  },
  {
    id: 55,
    name: 'unmark_unreleased_episodes_watched',
    run: (db) => {
      // 1. Reset watched state on episodes that have not aired yet and are not downloaded on disk
      db.prepare(`
        UPDATE episodes
        SET watched = 0, watched_at = NULL, watch_progress = 0
        WHERE watched = 1
          AND file_path IS NULL
          AND (air_date IS NULL OR air_date > date('now', 'localtime'));
      `).run();

      // 2. Remove erroneous episode-level watch_history rows for unreleased episodes
      db.prepare(`
        DELETE FROM watch_history
        WHERE type = 'episode'
          AND rowid IN (
            SELECT w.rowid
            FROM watch_history w
            JOIN shows s ON s.tmdb_id = w.tmdb_id
            JOIN episodes e ON e.show_id = s.id AND e.season_number = w.season_number AND e.episode_number = w.episode_number
            WHERE e.file_path IS NULL
              AND (e.air_date IS NULL OR e.air_date > date('now', 'localtime'))
          );
      `).run();

      // 3. Recompute shows.watched:
      // A show should NOT be marked watched if it has aired/downloaded episodes that are unwatched
      db.prepare(`
        UPDATE shows
        SET watched = 0
        WHERE watched = 1
          AND EXISTS (
            SELECT 1 FROM episodes e
            WHERE e.show_id = shows.id
              AND e.season_number > 0
              AND (e.file_path IS NOT NULL OR (e.air_date IS NOT NULL AND e.air_date <= date('now', 'localtime')))
              AND e.watched = 0
          );
      `).run();

      // Or if it has no watched aired/downloaded episodes at all
      db.prepare(`
        UPDATE shows
        SET watched = 0
        WHERE watched = 1
          AND NOT EXISTS (
            SELECT 1 FROM episodes e
            WHERE e.show_id = shows.id
              AND e.season_number > 0
              AND (e.file_path IS NOT NULL OR (e.air_date IS NOT NULL AND e.air_date <= date('now', 'localtime')))
              AND e.watched = 1
          );
      `).run();
    }
  },
  {
    id: 56,
    name: 'cleanup_invalid_subtitle_lang_codes',
    run: (db) => {
      const { VALID_LANGUAGES, ISO_639_2_TO_1 } = require('../utils/languages');
      for (const table of ['movies', 'episodes']) {
        const rows = db.prepare(`SELECT id, subtitles FROM ${table} WHERE subtitles IS NOT NULL AND subtitles != '[]'`).all();
        const updateStmt = db.prepare(`UPDATE ${table} SET subtitles = ? WHERE id = ?`);
        for (const row of rows) {
          try {
            const parsed = JSON.parse(row.subtitles);
            if (!Array.isArray(parsed)) continue;
            const filtered = parsed.filter(code => {
              if (!code) return false;
              const c = String(code).toLowerCase().trim().split(/[-_]/)[0];
              return VALID_LANGUAGES.has(c) || Boolean(ISO_639_2_TO_1[c]);
            });
            if (filtered.length !== parsed.length) {
              updateStmt.run(JSON.stringify(filtered), row.id);
            }
          } catch { /* ignore */ }
        }
      }
    }
  },
  {
    id: 57,
    name: 'add_subtitle_tracks_metadata_columns',
    run: (db) => {
      const cols = [
        ['is_forced', 'INTEGER DEFAULT 0'],
        ['is_sdh', 'INTEGER DEFAULT 0'],
        ['is_hearing_impaired', 'INTEGER DEFAULT 0'],
        ['sync_confidence', 'REAL DEFAULT 0'],
        ['sync_drift', 'REAL DEFAULT 0'],
        ['sync_method', 'TEXT DEFAULT NULL'],
        ['quality_score', 'INTEGER DEFAULT NULL'],
      ];
      for (const [col, colType] of cols) {
        if (!hasColumn('subtitle_tracks', col)) {
          try {
            db.exec(`ALTER TABLE subtitle_tracks ADD COLUMN ${col} ${colType};`);
          } catch { /* ignore */ }
        }
      }
    }
  },
  {
    id: 58,
    name: 'add_totp_2fa_columns_to_users',
    run: (db) => {
      const cols = [
        ['totp_secret', 'TEXT DEFAULT NULL'],
        ['totp_enabled', 'INTEGER DEFAULT 0'],
        ['totp_backup_codes', 'TEXT DEFAULT NULL']
      ];
      for (const [col, colType] of cols) {
        if (!hasColumn('users', col)) {
          try {
            db.exec(`ALTER TABLE users ADD COLUMN ${col} ${colType};`);
          } catch { /* ignore */ }
        }
      }
    }
  },
  {
    id: 59,
    name: 'reclassify_low_cue_subtitles_as_forced',
    run: (db) => {
      try {
        db.exec(`
          UPDATE subtitle_tracks
          SET is_forced = 1,
              sync_status = 'in_sync',
              sync_confidence = 0.90,
              quality_score = 85,
              sync_method = 'density_check',
              sync_details = 'Auto-reclassified: low cue count (' || cue_count || ' cues) indicates forced / foreign-dialogue track',
              updated_at = CURRENT_TIMESTAMP
          WHERE sync_status = 'duration_mismatch'
            AND cue_count > 0
            AND cue_count < 65;
        `);
      } catch (err) {
        console.warn('[DB] Migration 59 warning:', err.message);
      }
    }
  },
  {
    id: 60,
    name: 'add_subtitle_tracks_hash_and_error_columns',
    run: (db) => {
      const cols = [
        ['file_hash', 'TEXT DEFAULT NULL'],
        ['error_message', 'TEXT DEFAULT NULL'],
      ];
      for (const [col, colType] of cols) {
        if (!hasColumn('subtitle_tracks', col)) {
          try {
            db.exec(`ALTER TABLE subtitle_tracks ADD COLUMN ${col} ${colType};`);
          } catch { /* ignore */ }
        }
      }
    }
  },
  {
    id: 61,
    name: 'create_books_library_tables',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_authors (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          olid TEXT UNIQUE,
          name TEXT NOT NULL,
          sort_name TEXT DEFAULT NULL,
          bio TEXT DEFAULT NULL,
          image_url TEXT DEFAULT NULL,
          folder_path TEXT DEFAULT NULL,
          monitored INTEGER DEFAULT 1,
          status TEXT DEFAULT 'monitored',
          added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS books (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          author_id INTEGER NOT NULL,
          olid TEXT UNIQUE,
          isbn_10 TEXT DEFAULT NULL,
          isbn_13 TEXT DEFAULT NULL,
          title TEXT NOT NULL,
          series_name TEXT DEFAULT NULL,
          series_position TEXT DEFAULT NULL,
          release_year INTEGER DEFAULT NULL,
          overview TEXT DEFAULT NULL,
          genres TEXT DEFAULT '[]',
          cover_url TEXT DEFAULT NULL,
          page_count INTEGER DEFAULT NULL,
          book_type TEXT DEFAULT 'ebook',
          quality_profile_id INTEGER DEFAULT NULL,
          folder_path TEXT DEFAULT NULL,
          monitored INTEGER DEFAULT 1,
          finished INTEGER DEFAULT 0,
          status TEXT DEFAULT 'missing',
          file_format TEXT DEFAULT NULL,
          added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (author_id) REFERENCES book_authors(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS book_files (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          book_id INTEGER NOT NULL,
          author_id INTEGER NOT NULL,
          file_path TEXT DEFAULT NULL,
          file_size INTEGER DEFAULT 0,
          format TEXT DEFAULT NULL,
          media_kind TEXT DEFAULT 'ebook',
          part_number INTEGER DEFAULT 1,
          duration INTEGER DEFAULT NULL,
          bitrate INTEGER DEFAULT NULL,
          status TEXT DEFAULT 'downloaded',
          added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
          FOREIGN KEY (author_id) REFERENCES book_authors(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_book_authors_olid ON book_authors(olid);
        CREATE INDEX IF NOT EXISTS idx_book_authors_name ON book_authors(name COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_books_author_id ON books(author_id);
        CREATE INDEX IF NOT EXISTS idx_books_olid ON books(olid);
        CREATE INDEX IF NOT EXISTS idx_books_status ON books(status);
        CREATE INDEX IF NOT EXISTS idx_book_files_book_id ON book_files(book_id);
        CREATE INDEX IF NOT EXISTS idx_book_files_author_id ON book_files(author_id);
      `);
    }
  },
  {
    id: 62,
    name: 'add_tvmaze_id_and_episode_airstamp',
    run: (db) => {
      if (!hasColumn('shows', 'tvmaze_id')) {
        try { db.exec('ALTER TABLE shows ADD COLUMN tvmaze_id INTEGER DEFAULT NULL;'); } catch { /* ignore */ }
      }
      if (!hasColumn('episodes', 'airstamp')) {
        try { db.exec('ALTER TABLE episodes ADD COLUMN airstamp TEXT DEFAULT NULL;'); } catch { /* ignore */ }
      }
      try { db.exec('CREATE INDEX IF NOT EXISTS idx_shows_tvmaze_id ON shows(tvmaze_id);'); } catch { /* ignore */ }
    }
  },
  {
    id: 63,
    name: 'add_book_quality_profiles',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_quality_profiles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          preferred_format TEXT DEFAULT 'EPUB',
          accepted_formats TEXT DEFAULT '["EPUB","AZW3","MOBI","PDF"]',
          cutoff_format TEXT DEFAULT 'EPUB',
          upgrade_allowed INTEGER DEFAULT 1
        );
      `);
      const existing = db.prepare('SELECT id FROM book_quality_profiles LIMIT 1').get();
      if (!existing) {
        db.prepare(`
          INSERT INTO book_quality_profiles (name, preferred_format, accepted_formats, cutoff_format, upgrade_allowed)
          VALUES (?, ?, ?, ?, ?)
        `).run('eBook (EPUB Preferred)', 'EPUB', JSON.stringify(['EPUB', 'AZW3', 'MOBI', 'PDF']), 'EPUB', 1);
        db.prepare(`
          INSERT INTO book_quality_profiles (name, preferred_format, accepted_formats, cutoff_format, upgrade_allowed)
          VALUES (?, ?, ?, ?, ?)
        `).run('Audiobook (M4B Preferred)', 'M4B', JSON.stringify(['M4B', 'MP3', 'FLAC']), 'M4B', 1);
      }
    }
  },
  {
    id: 64,
    name: 'add_book_progress',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS book_progress (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL DEFAULT 0,
          book_id INTEGER NOT NULL,
          file_id INTEGER NOT NULL,
          media_kind TEXT NOT NULL DEFAULT 'ebook',
          chapter_index INTEGER DEFAULT 0,
          total_chapters INTEGER DEFAULT 0,
          scroll_percent REAL DEFAULT 0,
          position_seconds REAL DEFAULT 0,
          duration_seconds REAL DEFAULT 0,
          progress_percent REAL DEFAULT 0,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(user_id, book_id, file_id),
          FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
          FOREIGN KEY (file_id) REFERENCES book_files(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_book_progress_user_book ON book_progress(user_id, book_id);
      `);
    }
  },
  {
    id: 65,
    name: 'prune_non_downloaded_music_albums',
    run: (db) => pruneNonDownloadedMusicAlbums(db)
  },
  {
    id: 66,
    name: 'prune_readded_non_downloaded_music_albums',
    run: (db) => pruneNonDownloadedMusicAlbums(db)
  },
  {
    id: 67,
    name: 'deduplicate_music_tracks_by_quality',
    run: (db) => {
      const lossless = new Set(['FLAC', 'ALAC', 'WAV', 'APE', 'AIFF', 'DSD', 'WV']);
      const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const score = (t) => {
        const tier = lossless.has(String(t.format || '').toUpperCase()) ? 1e12 : 0;
        return tier + ((Number(t.bitdepth) || 0) * 1e8) + ((Number(t.samplerate) || 0) * 1e3) + ((Number(t.bitrate) || 0) * 10) + Math.min(Number(t.file_size) || 0, 1e9) / 1e9;
      };
      const albumIds = db.prepare('SELECT DISTINCT album_id FROM music_tracks WHERE file_path IS NOT NULL').all();
      const del = db.prepare('DELETE FROM music_tracks WHERE id = ?');
      const upd = db.prepare(`
        UPDATE music_albums SET
          track_count = (SELECT COUNT(*) FROM music_tracks WHERE album_id = ?),
          file_size = (SELECT COALESCE(SUM(file_size), 0) FROM music_tracks WHERE album_id = ?)
        WHERE id = ?
      `);
      for (const { album_id } of albumIds) {
        const rows = db.prepare('SELECT id, disc_number, title, format, bitdepth, samplerate, bitrate, file_size FROM music_tracks WHERE album_id = ? AND file_path IS NOT NULL').all(album_id);
        const groups = new Map();
        for (const r of rows) {
          const n = norm(r.title);
          if (!n) continue;
          const k = `${r.disc_number || 1}:${n}`;
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(r);
        }
        let changed = false;
        for (const g of groups.values()) {
          if (g.length <= 1) continue;
          g.sort((a, b) => score(b) - score(a));
          for (let i = 1; i < g.length; i++) {
            del.run(g[i].id);
            changed = true;
          }
        }
        if (changed) upd.run(album_id, album_id, album_id);
      }
    }
  },
  {
    id: 68,
    name: 'add_release_profiles_must_contain_any',
    run: (db) => {
      if (!hasColumn('release_profiles', 'must_contain_any')) {
        db.exec("ALTER TABLE release_profiles ADD COLUMN must_contain_any TEXT DEFAULT '[]';");
      }
    }
  },
  {
    id: 69,
    name: 'add_books_finished',
    run: (db) => {
      if (!hasColumn('books', 'finished')) {
        db.exec('ALTER TABLE books ADD COLUMN finished INTEGER DEFAULT 0;');
      }
    }
  },
  {
    id: 70,
    name: 'create_tracker_dismissed_episodes',
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS tracker_dismissed_episodes (
          tmdb_id INTEGER NOT NULL,
          season_number INTEGER NOT NULL,
          episode_number INTEGER NOT NULL,
          dismissed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (tmdb_id, season_number, episode_number)
        );
      `);
    }
  },
  {
    id: 71,
    name: 'normalize_all_caps_media_titles',
    run: (db) => {
      const { normalizeMediaTitle } = require('../utils/mediaParsing');
      const updateMovie = db.prepare('UPDATE movies SET title = ? WHERE id = ?');
      for (const row of db.prepare('SELECT id, title FROM movies WHERE title IS NOT NULL').all()) {
        const normalized = normalizeMediaTitle(row.title);
        if (normalized && normalized !== row.title) updateMovie.run(normalized, row.id);
      }
      const updateShow = db.prepare('UPDATE shows SET title = ? WHERE id = ?');
      for (const row of db.prepare('SELECT id, title FROM shows WHERE title IS NOT NULL').all()) {
        const normalized = normalizeMediaTitle(row.title);
        if (normalized && normalized !== row.title) updateShow.run(normalized, row.id);
      }
    }
  },
  {
    id: 72,
    name: 'add_totp_pending_secret_and_drop_plaintext_auth_password',
    run: (db) => {
      if (!hasColumn('users', 'totp_pending_secret')) {
        db.exec('ALTER TABLE users ADD COLUMN totp_pending_secret TEXT;');
      }
      db.prepare("DELETE FROM settings WHERE key = 'authPassword'").run();
    }
  },
  {
    id: 73,
    name: 'optimize_indexes',
    run: (db) => {
      // Missing indexes for hot queries
      const createStatements = [
        'CREATE INDEX IF NOT EXISTS idx_subtitle_tracks_sync_status ON subtitle_tracks(sync_status);',
        'CREATE INDEX IF NOT EXISTS idx_book_files_book_status ON book_files(book_id, status);',
        'CREATE INDEX IF NOT EXISTS idx_book_files_file_path ON book_files(file_path);',
        'CREATE INDEX IF NOT EXISTS idx_requests_user_created ON requests(user_id, created_at);',
        'CREATE INDEX IF NOT EXISTS idx_music_tracks_album_downloaded ON music_tracks(album_id, file_path) WHERE file_path IS NOT NULL;',
      ];
      for (const sql of createStatements) {
        try { db.exec(sql); } catch { /* table may not exist in partial test DB */ }
      }
      // Drop exact duplicates, UNIQUE-autoindex duplicates, and strict left-prefix indexes
      const dropIndexes = [
        'idx_play_history_created',
        'idx_indexer_stats_date',
        'idx_episodes_subtitles',
        'idx_movies_tmdb_id',
        'idx_shows_tmdb_id',
        'idx_music_artists_mbid',
        'idx_music_albums_mbid',
        'idx_book_authors_olid',
        'idx_books_olid',
        'idx_episodes_show_season_ep',
        'idx_episodes_show_id',
        'idx_episodes_show_season',
        'idx_book_progress_user_book',
        'idx_play_history_type',
      ];
      for (const idx of dropIndexes) {
        db.exec(`DROP INDEX IF EXISTS ${idx};`);
      }
    }
  },
  {
    id: 74,
    name: 'normalize_all_caps_episode_titles',
    run: (db) => {
      const { normalizeMediaTitle } = require('../utils/mediaParsing');
      const updateEpisode = db.prepare('UPDATE episodes SET title = ? WHERE id = ?');
      for (const row of db.prepare('SELECT id, title FROM episodes WHERE title IS NOT NULL').all()) {
        const normalized = normalizeMediaTitle(row.title);
        if (normalized && normalized !== row.title) updateEpisode.run(normalized, row.id);
      }
    }
  },
  {
    id: 75,
    name: 'add_totp_last_used_step',
    run: (db) => {
      if (!hasColumn('users', 'totp_last_used_step')) {
        db.exec('ALTER TABLE users ADD COLUMN totp_last_used_step INTEGER;');
      }
    }
  },
  {
    id: 76,
    name: 'add_subtitle_last_repair_attempt_at',
    run: (db) => {
      if (!hasColumn('subtitle_tracks', 'last_repair_attempt_at')) {
        db.exec('ALTER TABLE subtitle_tracks ADD COLUMN last_repair_attempt_at DATETIME;');
      }
    }
  }
];

try {
  db.exec('BEGIN TRANSACTION;');
  for (const migration of MIGRATIONS) {
    const applied = db.prepare("SELECT 1 FROM schema_migrations WHERE id = ?").get(migration.id);
    if (!applied) {
      console.log(`[DB] Running migration: ${migration.name}`);
      try {
        migration.run(db);
        db.prepare("INSERT INTO schema_migrations (id, name) VALUES (?, ?)").run(migration.id, migration.name);
      } catch (err) {
        console.error(`[DB] Migration ${migration.name} failed:`, err);
        throw err;
      }
    }
  }
  db.exec('COMMIT;');
} catch (err) {
  db.exec('ROLLBACK;');
  console.error('[DB] Migrations failed. Halting startup:', err.message);
  process.exit(1);
}

module.exports = db;
