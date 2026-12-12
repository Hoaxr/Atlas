const fs = require('fs/promises');
const path = require('path');
const db = require('../../config/database');
const { gatherFilesFromPaths } = require('./fileScanner');
const { processScannedFiles } = require('./metadataFetcher');
const { updateLibraryMetadata, scanLibrarySubtitles } = require('./databaseSync');


let scanProgress = {
  isScanning: false,
  cancelled: false,
  totalFiles: 0,
  processedFiles: 0,
  currentFile: '',
  currentPhase: '',
  currentStage: 0,
  totalStages: 5,
  addedCount: 0,
  addedMoviesCount: 0,
  addedShowsCount: 0,
  addedEpisodesCount: 0,
  addedMovies: [],
  addedShows: [],
  failedMovies: [],
  failedShows: [],
  skippedCount: 0,
  skippedFiles: [],
  unreachablePaths: [],
  emptyPaths: []
};

const getScanProgress = () => {
  return scanProgress;
};

const stopScan = () => {
  if (!scanProgress.isScanning) return false;
  scanProgress.cancelled = true;
  scanProgress.currentPhase = 'Cancelling scan...';
  return true;
};




const doScan = async (mode = 'full') => {
  const allPaths = db.prepare('SELECT * FROM library_paths').all();
  const musicPaths = allPaths.filter(p => p.type === 'music');
  const bookPaths = allPaths.filter(p => p.type === 'books');
  
  // Only scan movies and tv paths for video modes — skip downloads, music, and books
  let paths = allPaths.filter(p => p.type === 'movies' || p.type === 'tv');
  
  if (mode === 'movies') {
    paths = paths.filter(p => p.type === 'movies');
  } else if (mode === 'shows') {
    paths = paths.filter(p => p.type === 'tv');
  } else if (mode === 'music' || mode === 'books') {
    paths = [];
  }

  const hasVideoPaths = paths.length > 0;
  const hasMusicPaths = musicPaths.length > 0;
  const hasBookPaths = bookPaths.length > 0;

  if (mode === 'music' && !hasMusicPaths) {
    scanProgress.isScanning = false;
    scanProgress.currentFile = 'Finished';
    scanProgress.currentPhase = 'Finished';
    const eventBus = require('../eventBus');
    eventBus.info('Scan complete: no music library paths configured');
    try { require('../../routes/library/system').invalidateStatsCache(); } catch { /* ignore */ }
    return;
  }

  if (mode === 'books' && !hasBookPaths) {
    scanProgress.isScanning = false;
    scanProgress.currentFile = 'Finished';
    scanProgress.currentPhase = 'Finished';
    const eventBus = require('../eventBus');
    eventBus.info('Scan complete: no book library paths configured');
    try { require('../../routes/library/system').invalidateStatsCache(); } catch { /* ignore */ }
    return;
  }

  if (!['music', 'books'].includes(mode) && !hasVideoPaths && !hasMusicPaths && !hasBookPaths) {
    scanProgress.isScanning = false;
    scanProgress.currentFile = 'Finished';
    scanProgress.currentPhase = 'Finished';
    const eventBus = require('../eventBus');
    eventBus.info('Scan complete: no paths found for selected mode');
    try { require('../../routes/library/system').invalidateStatsCache(); } catch { /* ignore */ }
    return;
  }

  const fullStages = (hasVideoPaths ? 5 : 0) + (hasMusicPaths ? 1 : 0) + (hasBookPaths ? 1 : 0);
  const MODE_STAGES = {
    full:      Math.max(1, fullStages),
    movies:    5,
    shows:     5,
    music:     1,
    books:     1,
    new:       3,
    refresh:   1,
    rematch:   3,
    subtitles: 1,
  };
  scanProgress.totalStages = MODE_STAGES[mode] || 5;

  let stageNum = 0;
  const nextStage = (phase) => {
    stageNum++;
    scanProgress.currentStage = stageNum;
    scanProgress.currentPhase = phase;
    scanProgress.processedFiles = 0;
    scanProgress.totalFiles = 0;
  };

  try {
    const gatherFiles = ['full', 'movies', 'shows', 'new', 'rematch'].includes(mode) && hasVideoPaths;
    const processFiles = ['full', 'movies', 'shows', 'new', 'rematch'].includes(mode) && hasVideoPaths;
    const updateMetadata = ['full', 'movies', 'shows', 'new', 'rematch', 'refresh'].includes(mode) && hasVideoPaths;
    const syncWatched = ['full', 'movies', 'shows'].includes(mode) && hasVideoPaths;
    const scanSubtitles = ['full', 'movies', 'shows', 'subtitles'].includes(mode) && hasVideoPaths;

    let allFiles = []; // Scoped outside the if-blocks so processFiles can access it

    // ════════════════════════════════════════════
    // Stage: Gather files
    // ════════════════════════════════════════════
    if (gatherFiles) {
    nextStage('Gathering files...');
    allFiles = await gatherFilesFromPaths(paths, scanProgress);

    if (scanProgress.cancelled) throw new Error('Scan cancelled by user');

    scanProgress.totalFiles = allFiles.length;

    // Build a quick lookup set of all file paths on disk (for orphan detection)
    const filesOnDisk = new Set(allFiles.map(f => f.path));

    // Collect unreachable library roots so media residing on an offline drive is NEVER deleted or reset
    const unreachableRoots = new Set(
      (scanProgress.unreachablePaths || []).map(u => path.resolve(u.path))
    );

    const isUnderUnreachablePath = (targetPath) => {
      if (!targetPath) return false;
      const resolved = path.resolve(targetPath);
      for (const root of unreachableRoots) {
        if (resolved === root || resolved.startsWith(root + path.sep)) {
          return true;
        }
      }
      return false;
    };

    // Clean up orphaned items — movies/shows whose files were manually deleted
    scanProgress.currentPhase = 'Checking for removed files...';
    let removedCount = 0;

    if (mode !== 'shows') {
      const existingMovies = db.prepare("SELECT id, title, file_path FROM movies WHERE file_path IS NOT NULL").all();
      const moviesToDelete = [];
      const moviesToUpdate = [];
      for (const m of existingMovies) {
        if (scanProgress.cancelled) throw new Error('Scan cancelled by user');
        if (isUnderUnreachablePath(m.file_path)) continue;
        if (filesOnDisk.has(m.file_path)) continue;
        try { await fs.access(m.file_path); continue; } catch { /* file gone */ }
        const parentDir = path.dirname(m.file_path);
        if (isUnderUnreachablePath(parentDir)) continue;
        try { await fs.access(parentDir); } catch {
          moviesToDelete.push({ id: m.id, title: m.title, parentDir });
          removedCount++;
          continue;
        }
        moviesToUpdate.push({ id: m.id, title: m.title });
        removedCount++;
      }
      
      // Circuit breaker: do not delete or unmonitor movies en masse if drive is unreachable
      const massMovieDeletion = existingMovies.length > 0 && (
        (moviesToDelete.length > 5 && moviesToDelete.length >= existingMovies.length * 0.2) ||
        (existingMovies.length <= 5 && moviesToDelete.length === existingMovies.length)
      );
      if (massMovieDeletion) {
        console.error(`[Scanner] Circuit breaker triggered! ${moviesToDelete.length}/${existingMovies.length} movies appear missing (folder deleted). Aborting movie deletion to protect library.`);
        moviesToDelete.length = 0;
      }
      const massMovieUpdate = existingMovies.length > 0 && (
        ((moviesToDelete.length + moviesToUpdate.length) > 10 && (moviesToDelete.length + moviesToUpdate.length) >= existingMovies.length * 0.5) ||
        (existingMovies.length <= 10 && (moviesToDelete.length + moviesToUpdate.length) === existingMovies.length)
      );
      if (massMovieUpdate) {
        console.error(`[Scanner] Circuit breaker triggered! Over 50% of movies (${moviesToDelete.length + moviesToUpdate.length}/${existingMovies.length}) appear missing. Aborting movie updates/deletions to protect library.`);
        moviesToDelete.length = 0;
        moviesToUpdate.length = 0;
      }

      if (moviesToDelete.length > 0 || moviesToUpdate.length > 0) {
        db.transaction(() => {
          const delStmt = db.prepare('DELETE FROM movies WHERE id = ?');
          for (const m of moviesToDelete) {
            delStmt.run(m.id);
            console.log(`[Scanner] Removed movie (folder deleted): ${m.title} (${m.parentDir})`);
          }
          const upStmt = db.prepare("UPDATE movies SET status = 'monitored', file_path = NULL, file_size = 0, scene_name = NULL, resolution = NULL, codec = NULL WHERE id = ?");
          for (const m of moviesToUpdate) {
            upStmt.run(m.id);
            console.log(`[Scanner] Movie file missing, set to monitored: ${m.title}`);
          }
        })();
      }
    }

    if (mode !== 'movies' && mode !== 'music') {
      const existingShows = db.prepare("SELECT id, title, folder_path FROM shows WHERE folder_path IS NOT NULL").all();
      const showsToDelete = [];
      const hasDownloadedEpStmt = db.prepare("SELECT 1 FROM episodes WHERE show_id = ? AND file_path IS NOT NULL LIMIT 1");
      for (const s of existingShows) {
        if (scanProgress.cancelled) throw new Error('Scan cancelled by user');
        if (isUnderUnreachablePath(s.folder_path)) continue;
        const stillExists = allFiles.some(f => f.path.startsWith(s.folder_path + path.sep));
        if (stillExists) continue;
        try { await fs.access(s.folder_path); continue; } catch { /* gone */ }

        // Only delete show if it actually had downloaded episodes that were removed from disk.
        // A newly added show waiting for its first download does not have a folder on disk yet and must be preserved.
        const hadDownloaded = hasDownloadedEpStmt.get(s.id);
        if (!hadDownloaded) continue;

        showsToDelete.push({ id: s.id, title: s.title, folder_path: s.folder_path });
        removedCount++;
      }
      
      // Circuit breaker: do not delete shows en masse if drive is unreachable
      const massShowDeletion = existingShows.length > 0 && (
        (showsToDelete.length > 5 && showsToDelete.length >= existingShows.length * 0.2) ||
        (existingShows.length <= 5 && showsToDelete.length === existingShows.length)
      );
      if (massShowDeletion) {
        console.error(`[Scanner] Circuit breaker triggered! ${showsToDelete.length}/${existingShows.length} shows appear missing. Aborting show deletion to protect library.`);
        showsToDelete.length = 0;
      }

      if (showsToDelete.length > 0) {
        db.transaction(() => {
          const delEpStmt = db.prepare('DELETE FROM episodes WHERE show_id = ?');
          const delShowStmt = db.prepare('DELETE FROM shows WHERE id = ?');
          for (const s of showsToDelete) {
            delEpStmt.run(s.id);
            delShowStmt.run(s.id);
            console.log(`[Scanner] Removed show (folder deleted): ${s.title} (${s.folder_path})`);
          }
        })();
      }

      // Reset individually deleted episode files
      const existingEpisodes = db.prepare("SELECT id, file_path FROM episodes WHERE file_path IS NOT NULL AND file_path != ''").all();
      const orphanEpisodes = [];
      for (const ep of existingEpisodes) {
        if (scanProgress.cancelled) throw new Error('Scan cancelled by user');
        if (isUnderUnreachablePath(ep.file_path)) continue;
        if (filesOnDisk.has(ep.file_path)) continue;
        try { await fs.access(ep.file_path); continue; } catch { /* file gone */ }
        orphanEpisodes.push(ep.id);
      }

      // Circuit breaker for orphan episodes
      const massEpReset = existingEpisodes.length > 0 && (
        (orphanEpisodes.length > 20 && orphanEpisodes.length >= existingEpisodes.length * 0.5) ||
        (existingEpisodes.length <= 20 && orphanEpisodes.length === existingEpisodes.length)
      );
      if (massEpReset) {
        console.error(`[Scanner] Circuit breaker triggered! Over 50% of episodes (${orphanEpisodes.length}/${existingEpisodes.length}) appear missing. Aborting episode status resets to protect library.`);
        orphanEpisodes.length = 0;
      }

      if (orphanEpisodes.length > 0) {
        db.transaction(() => {
          const resetStmt = db.prepare("UPDATE episodes SET status = 'monitored', file_path = NULL, file_size = NULL WHERE id = ?");
          for (const epId of orphanEpisodes) {
            resetStmt.run(epId);
          }
        })();
        console.log(`[Scanner] Reset ${orphanEpisodes.length} episode(s) with missing files to monitored`);
      }
    }

    if (removedCount > 0) {
      scanProgress.addedCount = Math.max(0, (scanProgress.addedCount || 0) - removedCount);
    }
    } // end gatherFiles

    // ════════════════════════════════════════════
    // Stage: Process files (match to TMDB)
    // ════════════════════════════════════════════
    if (processFiles) {
      await processScannedFiles(allFiles, scanProgress, mode, nextStage);
    }

    if (scanProgress.cancelled) throw new Error('Scan cancelled by user');

    // ════════════════════════════════════════════
    // Stage: Update sizes & ratings (metadata refresh)
    // ════════════════════════════════════════════
    if (updateMetadata) {
      await updateLibraryMetadata(scanProgress, nextStage, mode);
    }

    // ════════════════════════════════════════════
    // Stage: Sync Simkl
    // ════════════════════════════════════════════
    if (syncWatched) {
      nextStage('Syncing Simkl watched status...');
      scanProgress.totalFiles = 1;
      scanProgress.currentFile = 'Simkl';
      try {
        const simklService = require('../simklService');
        await simklService.syncWatched();
      } catch { /* Simkl may not be configured */ }
      scanProgress.processedFiles = 1;
    }

    if (scanProgress.cancelled) throw new Error('Scan cancelled by user');

    // ════════════════════════════════════════════
    // Stage: Scan subtitles
    // ════════════════════════════════════════════
    if (scanSubtitles) {
      await scanLibrarySubtitles(scanProgress, nextStage, mode);
    }

    // ════════════════════════════════════════════
    // Stage: Scan music library
    // ════════════════════════════════════════════
    const scanMusic = ['full', 'music'].includes(mode);
    if (scanMusic) {
      if (hasMusicPaths) {
        nextStage('Scanning music library...');
        const { scanMusicLibrary } = require('../musicScannerService');
        const musicResult = await scanMusicLibrary(
          (p) => {
            if (p.currentPhase) scanProgress.currentPhase = p.currentPhase;
            if (p.currentFile) scanProgress.currentFile = p.currentFile;
            if (p.processedFiles !== undefined) scanProgress.processedFiles = p.processedFiles;
            if (p.totalFiles !== undefined) scanProgress.totalFiles = p.totalFiles;
          },
          () => scanProgress.cancelled
        );

        scanProgress.addedTracksCount = (scanProgress.addedTracksCount || 0) + (musicResult.addedTracksCount || 0);
        scanProgress.addedMusicAlbumsCount = (scanProgress.addedMusicAlbumsCount || 0) + (musicResult.addedAlbumsCount || 0);
        scanProgress.addedTracks = (scanProgress.addedTracks || []).concat(musicResult.addedTracks || []);
        scanProgress.musicScanCompleted = true;
        if (musicResult.unreachablePaths?.length) {
          scanProgress.unreachablePaths.push(...musicResult.unreachablePaths);
        }
        if (musicResult.emptyPaths?.length) {
          scanProgress.emptyPaths.push(...musicResult.emptyPaths);
        }
      } else if (mode === 'music') {
        scanProgress.emptyPaths.push({ path: 'Music', error: 'No music root folders configured' });
      }
    }

    // ════════════════════════════════════════════
    // Stage: Scan books library
    // ════════════════════════════════════════════
    const scanBooks = ['full', 'books'].includes(mode);
    if (scanBooks && !scanProgress.cancelled) {
      if (hasBookPaths) {
        nextStage('Scanning books library...');
        const { scanBookLibrary } = require('../bookImportService');
        const bookResult = await scanBookLibrary();

        scanProgress.addedBooksCount = (scanProgress.addedBooksCount || 0) + (bookResult.addedBooks || 0);
        scanProgress.addedBookFilesCount = (scanProgress.addedBookFilesCount || 0) + (bookResult.addedFiles || 0);
        scanProgress.processedFiles = bookResult.scannedFiles || 0;
        scanProgress.totalFiles = bookResult.scannedFiles || 0;
        scanProgress.booksScanCompleted = true;
      } else if (mode === 'books') {
        scanProgress.emptyPaths.push({ path: 'Books', error: 'No book root folders configured' });
      }
    }
  } catch (error) {
    const isCancelled = error?.message === 'Scan cancelled by user';
    if (isCancelled) {
      scanProgress.currentPhase = 'Scan cancelled by user';
      console.log('[Scanner] Scan cancelled by user');
    } else {
      console.error('Scan error:', error);
    }
  } finally {
    await completeScan();
  }
};

// ── Simple mutex — prevents concurrent scan starts ──
let _scanMutex = false;

// ── Helper: mark scan complete and release mutex ──
async function completeScan() {
  scanProgress.isScanning = false;
  scanProgress.cancelled = false;
  scanProgress.currentFile = 'Finished';
  scanProgress.currentStage = scanProgress.totalStages;
  try { require('../../utils/settings').setSetting('lastScanTime', new Date().toISOString()); } catch { /* ignore */ }
  const eventBus = require('../eventBus');
  if (scanProgress.currentPhase === 'Scan cancelled by user') {
    scanProgress.currentPhase = 'Cancelled';
    eventBus.info('Library scan cancelled');
  } else {
    scanProgress.currentPhase = 'Finished';
    const added = scanProgress.addedMoviesCount + scanProgress.addedShowsCount + (scanProgress.addedTracksCount || 0) + (scanProgress.addedBooksCount || 0);
    const failed = (scanProgress.failedMovies?.length || 0) + (scanProgress.failedShows?.length || 0);
    if (added > 0 || failed > 0) {
      const parts = [];
      if (scanProgress.addedMoviesCount > 0) parts.push(`${scanProgress.addedMoviesCount} movie${scanProgress.addedMoviesCount !== 1 ? 's' : ''}`);
      if (scanProgress.addedShowsCount > 0) parts.push(`${scanProgress.addedShowsCount} show${scanProgress.addedShowsCount !== 1 ? 's' : ''}`);
      if (scanProgress.addedTracksCount > 0) parts.push(`${scanProgress.addedTracksCount} music track${scanProgress.addedTracksCount !== 1 ? 's' : ''}`);
      if (scanProgress.addedBooksCount > 0) parts.push(`${scanProgress.addedBooksCount} book${scanProgress.addedBooksCount !== 1 ? 's' : ''}`);
      eventBus.success(`Scan complete: ${parts.join(', ')} added${failed > 0 ? `, ${failed} failed` : ''}`);
    } else {
      eventBus.info('Scan complete: no new items found');
    }
  }
  // Invalidate stats cache
  try { require('../../routes/library/system').invalidateStatsCache(); } catch { /* ignore */ }
  _scanMutex = false;
}

const scanLibrary = async (mode = 'full') => {
  if (_scanMutex) {
    return { status: 'error', message: 'Scan already in progress' };
  }
  _scanMutex = true;

  const eventBus = require('../eventBus');
  eventBus.info(`Library scan started (${mode})`);
  
  scanProgress = {
    isScanning: true,
    mode,
    totalFiles: 0,
    processedFiles: 0,
    currentFile: 'Starting...',
    addedCount: 0,
    addedMoviesCount: 0,
    addedShowsCount: 0,
    addedEpisodesCount: 0,
    addedTracksCount: 0,
    addedMusicAlbumsCount: 0,
    addedBooksCount: 0,
    addedBookFilesCount: 0,
    musicScanCompleted: false,
    booksScanCompleted: false,
    addedMovies: [],
    addedShows: [],
    addedTracks: [],
    failedMovies: [],
    failedShows: [],
    skippedCount: 0,
    skippedFiles: [],
    unreachablePaths: [],
    emptyPaths: []
  };
  
  // Start in background
  doScan(mode);
  
  return { status: 'success', message: 'Scan started' };
};

module.exports = {
  scanLibrary,
  getScanProgress,
  stopScan
};
