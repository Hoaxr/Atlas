const express = require('express');
const router = express.Router();
const { safeLogValue } = require('../../utils/safeLog');
const { deleteFolderRecursive } = require('../../utils/fileUtils');
const fsp = require('fs/promises');
const path = require('path');
const axios = require('axios');
const db = require('../../config/database');
const { getAiredCutoffSql, localizeAirDate } = require('../../utils/airDate');
const libraryService = require('../../services/libraryService');
const indexerService = require('../../services/indexerService');
const downloadClientService = require('../../services/downloadClientService');
const eventBus = require('../../services/eventBus');
const tmdbService = require('../../services/tmdbService');
const subtitleService = require('../../services/subtitles');
const { decodeSubtitleBuffer } = require('../../services/subtitles/parser');
const { getMediaMetadata, parseAudioFromFileName } = require('../../utils/videoUtils');
const { getSubtitlesInDir, extractLang, translateSrt, writeFileIfAbsent, LANG_CODE } = require('./helpers');
const simklService = require('../../services/simklService');
const imageService = require('../../services/imageService');
const { syncEpisodeSubtitles, invalidateStats } = require('../../services/subtitles/sync');

const resolveUserId = (req) => {
  if (req?.user?.id) return req.user.id;
  try {
    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    return admin?.id || null;
  } catch {
    return null;
  }
};

router.post('/shows/:id/watched', async (req, res, next) => {
  try {
    const { watched } = req.body;
    const isWatched = !!watched;
    const watchedAt = new Date().toISOString();
    const airedOrOnDisk = "AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now', 'localtime')))";
    if (isWatched) {
      db.prepare(`UPDATE episodes SET watched = 1, watched_at = ?, watch_progress = 0 WHERE show_id = ? ${airedOrOnDisk}`).run(watchedAt, req.params.id);
      const allWatched = db.prepare(`SELECT COUNT(*) as total, SUM(watched) as watched_count FROM episodes WHERE show_id = ? AND season_number > 0 ${airedOrOnDisk}`).get(req.params.id);
      db.prepare('UPDATE shows SET watched = ? WHERE id = ?').run(allWatched && allWatched.total > 0 && allWatched.total === allWatched.watched_count ? 1 : 0, req.params.id);
    } else {
      db.prepare('UPDATE shows SET watched = 0 WHERE id = ?').run(req.params.id);
      db.prepare('UPDATE episodes SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE show_id = ?').run(req.params.id);
    }
    const show = db.prepare('SELECT tmdb_id FROM shows WHERE id = ?').get(req.params.id);
    if (show?.tmdb_id) {
      if (isWatched) {
        // Insert watch_history entries only for aired or on-disk episodes so tracker stats are accurate
        const userId = resolveUserId(req);
        const episodes = db.prepare(`SELECT season_number, episode_number, runtime FROM episodes WHERE show_id = ? ${airedOrOnDisk}`).all(req.params.id);
        const insertHistory = db.prepare(`
          INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime, user_id)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(tmdb_id, type, season_number, episode_number) WHERE type = 'episode' DO UPDATE SET
            watched_at = excluded.watched_at,
            runtime = COALESCE(excluded.runtime, watch_history.runtime),
            user_id = COALESCE(excluded.user_id, watch_history.user_id)
        `);
        db.transaction(() => {
          for (const ep of episodes) {
            insertHistory.run(show.tmdb_id, 'episode', ep.season_number, ep.episode_number, watchedAt, ep.runtime || null, userId);
          }
        })();
      } else {
        db.prepare("DELETE FROM watch_history WHERE tmdb_id = ? AND (type = 'episode' OR type = 'show')").run(show.tmdb_id);
      }
      simklService.pushToSimklOnWatched(show.tmdb_id, 'show', isWatched).catch(e => console.error('[SimklSync] Direct push error:', e.message));
    }
    res.json({ status: 'success', message: isWatched ? 'Marked as watched' : 'Marked as unwatched' });
  } catch (err) {
    next(err);
  }
});


router.get('/shows', (req, res, next) => {
  try {
    const rawLimit = parseInt(req.query.limit, 10);
    const rawOffset = parseInt(req.query.offset, 10);
    const limit = (!isNaN(rawLimit) && rawLimit > 0) ? Math.min(rawLimit, 500) : 0;
    const offset = (!isNaN(rawOffset) && rawOffset > 0) ? rawOffset : 0;
    const sort = req.query.sort || 'added_desc';
    const filters = {};
    if (req.query.status) filters.status = req.query.status;
    if (req.query.qualityProfileId) filters.qualityProfileId = req.query.qualityProfileId;
    const shows = libraryService.getShows(limit, offset, sort, filters);
    res.json({ status: 'success', data: shows });
  } catch (error) {
    next(error);
  }
});

router.get('/shows/:id', async (req, res, next) => {
  try {
    const paramId = req.params.id;
    const query = `
      SELECT s.*,
        CASE
          WHEN s.status = 'downloading' OR (SELECT COUNT(*) FROM episodes WHERE show_id = s.id AND status = 'downloading') > 0 THEN 'downloading'
          WHEN (SELECT COUNT(*) FROM episodes WHERE show_id = s.id AND status = 'downloaded' AND season_number > 0) > 0 THEN
            CASE WHEN s.monitored = 1 AND (SELECT COUNT(*) FROM episodes WHERE show_id = s.id AND season_number > 0 AND monitored = 1 AND (file_path IS NULL OR file_path = '') AND status != 'downloaded' AND air_date IS NOT NULL AND air_date <= ${getAiredCutoffSql()}) > 0 THEN 'monitored' ELSE 'downloaded' END
          WHEN s.monitored = 0 THEN 'unmonitored'
          WHEN (SELECT COUNT(*) FROM episodes WHERE show_id = s.id AND season_number > 0 AND monitored = 1 AND (file_path IS NULL OR file_path = '') AND status != 'downloaded' AND air_date IS NOT NULL AND air_date <= ${getAiredCutoffSql()}) > 0 THEN 'monitored'
          ELSE s.status
        END as status,
        qp.name as quality_profile_name 
      FROM shows s 
      LEFT JOIN quality_profiles qp ON s.quality_profile_id = qp.id 
    `;
    let show = db.prepare(`${query} WHERE s.id = ?`).get(paramId);
    if (!show) {
      show = db.prepare(`${query} WHERE s.tmdb_id = ?`).get(paramId);
    }
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });
    
    // folder_size is already loaded from the database via scannerService.
    

    res.json({ status: 'success', data: show });
  } catch (err) {
    next(err);
  }
});

const refreshShowData = async (id) => {
  const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(id);
  if (!show) return null;

  let totalSize = 0;
  
  if (show.folder_path) {
    const fsSync = require('fs');
    if (!fsSync.existsSync(show.folder_path)) {
      console.warn(`[Shows] refreshShowData skipped: folder_path does not exist or is unmounted: ${show.folder_path}`);
      return show;
    }

    const foundEpisodeIds = new Set();
    const calculateSize = async (dirPath) => {
      try {
        const items = await fsp.readdir(dirPath, { withFileTypes: true });
        for (const item of items) {
          const fullPath = path.join(dirPath, item.name);
          if (item.isDirectory()) {
            await calculateSize(fullPath);
          } else if (item.isFile()) {
            const ext = path.extname(item.name).toLowerCase();
            if (['.mp4', '.mkv', '.avi', '.mov', '.wmv'].includes(ext)) {
              const stats = await fsp.stat(fullPath);
              const match = item.name.match(/[sS](\d+)[eE](\d+)/) || item.name.match(/(?:^|[ .-])(\d{1,2})x(\d{2})(?:[ .-]|$)/);
              if (match) {
                const s = parseInt(match[1], 10);
                if (s === 0) continue; // Skip specials
                const firstE = parseInt(match[2], 10);
                // Extract all numbers after the season prefix for multi-episode support
                // Only match the contiguous episode block (stops at whitespace)
                const epMatch = item.name.match(/[sS]\d+[eE](\d+(?:[-][eE]?\d+)*)/i);
                let lastE = firstE;
                if (epMatch) {
                  const epBlock = epMatch[0].replace(/^[sS]\d+[eE]/i, '');
                  const allEps = [...epBlock.matchAll(/(\d+)/g)].map(m => parseInt(m[1], 10));
                  if (allEps.length > 1) {
                    lastE = allEps[allEps.length - 1];
                  }
                }
                // Extracted getMediaMetadata, parseAudioFromFileName above
                // Always detect resolution — file name first, ffprobe as fallback
                let resolution = null;
                const nameLower = item.name.toLowerCase();
                if (nameLower.includes('2160p') || nameLower.includes('4k')) resolution = '2160p';
                else if (nameLower.includes('1080p')) resolution = '1080p';
                else if (nameLower.includes('720p')) resolution = '720p';
                else if (nameLower.includes('480p')) resolution = '480p';

                let codec = null;
                if (nameLower.includes('x265') || nameLower.includes('h265') || nameLower.includes('hevc')) codec = 'x265';
                else if (nameLower.includes('x264') || nameLower.includes('h264') || nameLower.includes('avc')) codec = 'x264';

                let audio = parseAudioFromFileName(item.name);

                if (!resolution || !codec || !audio) {
                  try {
                    const meta = await getMediaMetadata(fullPath);
                    if (!resolution) resolution = meta.resolution;
                    if (!codec) codec = meta.codec;
                    if (!audio) audio = meta.audio;
                  } catch { /* ignore */ }
                }

                let accepted = false;
                const saveEpisodes = db.transaction((startEp, endEp) => {
                  for (let ep = startEp; ep <= endEp; ep++) {
                    const existingEp = db.prepare('SELECT id, file_path, scene_name, file_size FROM episodes WHERE show_id = ? AND season_number = ? AND episode_number = ?').get(show.id, s, ep);
                    if (existingEp?.id) {
                      foundEpisodeIds.add(existingEp.id);
                    }
                    if (existingEp?.file_path) {
                      const isCurrentConflict = /(_\d{6}|\(\d+\)|_copy)\b/i.test(item.name);
                      const isExistingConflict = /(_\d{6}|\(\d+\)|_copy)\b/i.test(existingEp.scene_name || existingEp.file_path);
                      if (isCurrentConflict && !isExistingConflict) {
                        continue;
                      }
                      if (!isCurrentConflict && isExistingConflict) {
                        totalSize -= (existingEp.file_size || 0);
                      }
                    }

                    db.prepare(`
                      UPDATE episodes 
                      SET status = 'downloaded', file_path = ?, file_size = ?, scene_name = ?, resolution = ?, codec = ?, audio = ?
                      WHERE show_id = ? AND season_number = ? AND episode_number = ?
                    `).run(fullPath, stats.size, item.name, resolution, codec, audio, show.id, s, ep);
                    accepted = true;
                  }
                });
                saveEpisodes(firstE, lastE);
                if (accepted) {
                  totalSize += stats.size;
                }
              }
            }
          }
        }
      } catch {
        // Ignore read errors
      }
    };

    await calculateSize(show.folder_path);

    // Only un-link episodes that were NOT found during this scan AND whose files are actually gone from disk
    const previouslyDownloaded = db.prepare("SELECT id, file_path FROM episodes WHERE show_id = ? AND status = 'downloaded'").all(show.id);
    for (const ep of previouslyDownloaded) {
      if (!foundEpisodeIds.has(ep.id)) {
        if (!ep.file_path || !fsSync.existsSync(ep.file_path)) {
          db.prepare("UPDATE episodes SET status = 'missing', file_path = NULL, file_size = NULL, scene_name = NULL WHERE id = ?").run(ep.id);
        }
      }
    }

    db.prepare(`
      UPDATE shows 
      SET folder_size = ?, 
          status = CASE 
            WHEN ? > 0 THEN 'downloaded'
            WHEN status = 'downloaded' THEN 'missing'
            ELSE status
          END 
      WHERE id = ?
    `).run(totalSize, totalSize, show.id);

    // Scan subtitles for this show's episodes
    const subExtensions = ['.srt', '.sub', '.vtt', '.ass', '.ssa', '.smi', '.idx'];
    const subEps = db.prepare(
      "SELECT id, file_path, season_number, episode_number FROM episodes WHERE show_id = ? AND file_path IS NOT NULL"
    ).all(show.id);

    const subDirMap = {};
    for (const ep of subEps) {
      const dir = path.dirname(ep.file_path);
      if (!subDirMap[dir]) subDirMap[dir] = [];
      subDirMap[dir].push(ep);
    }

    for (const [dir, episodes] of Object.entries(subDirMap)) {
      let subFiles = [];
      try {
        const items = await fsp.readdir(dir);
        subFiles = items.filter(f => subExtensions.includes(path.extname(f).toLowerCase()));
      } catch { /* skip */ }

      const updateSubs = db.transaction((episodeList) => {
        const stmt = db.prepare('UPDATE episodes SET subtitles = ? WHERE id = ?');
        for (const ep of episodeList) {
          const baseName = path.basename(ep.file_path, path.extname(ep.file_path));
          const s = ep.season_number;
          const e = ep.episode_number;
          const matchStr1 = `s${String(s).padStart(2, '0')}e${String(e).padStart(2, '0')}`;
          const matchStr2 = `${s}x${String(e).padStart(2, '0')}`;

          const matchingSubs = subFiles.filter(f =>
            f.startsWith(baseName) || f.toLowerCase().includes(matchStr1) || f.toLowerCase().includes(matchStr2)
          );

          const langs = [...new Set(
            matchingSubs.map(f => {
              const name = path.basename(f, path.extname(f));
              const m = name.match(/[._-]([a-z]{2,3})(?:\.[a-z0-9]+)?$/i);
              return m ? m[1].toLowerCase() : null;
            }).filter(Boolean)
          )];

          stmt.run(JSON.stringify(langs), ep.id);
        }
      });
      updateSubs(episodes);
    }
  }

  // Fire TMDB re-sync in background to avoid blocking the response
  (async () => {
    try {
      const data = await tmdbService.getShowById(show.tmdb_id);
      if (data) {
        const network = data.networks?.map(n => n.name).join(', ') || '';
        const originCountry = (data.origin_country || []).join(', ');
        db.prepare('UPDATE shows SET rating = ?, poster_path = ?, overview = ?, tmdb_status = ?, network = ?, origin_country = ? WHERE id = ?')
          .run(data.vote_average || 0, data.poster_path, data.overview, data.status || '', network, originCountry, show.id);
        if (data.poster_path) {
          imageService.ensurePoster('shows', show.tmdb_id, data.poster_path).catch(() => {});
        }
        if (data.backdrop_path) {
          imageService.deleteBackdrop('shows', show.tmdb_id);
          imageService.ensureBackdrop('shows', show.tmdb_id, data.backdrop_path).catch(() => {});
        }

        const isShowMonitored = show.monitored === 1;
        const initialStatus = isShowMonitored ? 'monitored' : 'unmonitored';
        const initialMonitored = isShowMonitored ? 1 : 0;

        const seasons = await tmdbService.getShowSeasons(show.tmdb_id);
        const tvmazeService = require('../../services/tvmazeService');
        const rawTmdbEpisodes = [];
        let tmdbSeasonCount = 0;
        for (const s of seasons) {
          if (s.season_number === 0) continue;
          tmdbSeasonCount++;
          const episodes = await tmdbService.getSeasonEpisodes(show.tmdb_id, s.season_number);
          rawTmdbEpisodes.push(...episodes);
        }

        const { episodes: resolvedEpisodes } = await tvmazeService
          .resolveSplitSeasonEpisodes(show, rawTmdbEpisodes, tmdbSeasonCount)
          .catch(() => ({ episodes: rawTmdbEpisodes }));

        const insertEp = db.prepare(`
          INSERT INTO episodes (show_id, season_number, episode_number, title, overview, status, air_date, monitored, runtime)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(show_id, season_number, episode_number) DO UPDATE SET
            title = excluded.title,
            overview = excluded.overview,
            air_date = excluded.air_date,
            runtime = excluded.runtime
        `);
        const tmdbEpisodeKeys = new Set();
        for (const ep of resolvedEpisodes) {
          const key = `${ep.season_number}|${ep.episode_number}`;
          tmdbEpisodeKeys.add(key);
          insertEp.run(show.id, ep.season_number, ep.episode_number, ep.name, ep.overview, initialStatus, ep.air_date, initialMonitored, ep.runtime || null);
        }

        const allDbEpisodes = db.prepare(
          'SELECT id, season_number, episode_number, status FROM episodes WHERE show_id = ?'
        ).all(show.id);
        const runStaleDeletion = db.transaction(() => {
          const deleteStale = db.prepare('DELETE FROM episodes WHERE id = ?');
          let removedCount = 0;
          for (const ep of allDbEpisodes) {
            const key = `${ep.season_number}|${ep.episode_number}`;
            if (ep.season_number === 0 || (!tmdbEpisodeKeys.has(key) && ep.status !== 'downloaded')) {
              deleteStale.run(ep.id);
              removedCount++;
            }
          }
          return removedCount;
        });
        const removedCount = runStaleDeletion();
        if (removedCount > 0) {
          console.log(`[ShowRefresh] Removed ${removedCount} stale episode(s) from "${show.title}"`);
        }

        await require('../../services/tvmazeService').syncShowEpisodes(show.id).catch((err) => {
          console.warn('[TVMaze] Show refresh sync skipped:', err.message);
        });
      }
    } catch (e) {
      console.error('TMDB refresh failed for show:', e.message);
    }
  })();

  try {
    const freshShow = db.prepare('SELECT * FROM shows WHERE id = ?').get(id);
    if (freshShow) await simklService.syncShowWatchedStatus(freshShow);
  } catch (e) {
    console.error('Simkl refresh check failed for show:', e.message);
  }

  return db.prepare('SELECT * FROM shows WHERE id = ?').get(id);
};

router.post('/shows/:id/refresh', async (req, res, next) => {
  try {
    const show = await refreshShowData(req.params.id);
    res.json({ status: 'success', message: 'Show refreshed', folder_size: show.folder_size });
  } catch (e) {
    next(e);
  }
});

router.get('/shows/:id/episodes', async (req, res, next) => {
  try {
    const show = db.prepare('SELECT network, origin_country FROM shows WHERE id = ?').get(req.params.id);
    const episodes = db.prepare('SELECT * FROM episodes WHERE show_id = ? AND season_number > 0 ORDER BY season_number ASC, episode_number ASC').all(req.params.id);

    // Group episodes by directory to avoid scanning the same directory multiple times
    const dirMap = {};
    for (const ep of episodes) {
      if (ep.file_path) {
        const dir = path.dirname(ep.file_path);
        if (!dirMap[dir]) dirMap[dir] = [];
        dirMap[dir].push(ep);
      }
    }

    // Read directories asynchronously and concurrently
    await Promise.all(Object.keys(dirMap).map(async (dir) => {
      let subFiles = [];
      try {
        subFiles = await getSubtitlesInDir(dir, fsp, path);
      } catch {
        // Directory might not exist, ignore
      }
      
      for (const ep of dirMap[dir]) {
        const subs = [];
        const baseName = path.basename(ep.file_path, path.extname(ep.file_path));
        const s = ep.season_number;
        const e = ep.episode_number;
        const matchStr1 = `s${s.toString().padStart(2, '0')}e${e.toString().padStart(2, '0')}`;
        const matchStr2 = `${s}x${e.toString().padStart(2, '0')}`;
        
        const epSubs = subFiles.filter(f => {
          if (f.startsWith(baseName)) return true;
          const fLower = f.toLowerCase();
          return fLower.includes(matchStr1) || fLower.includes(matchStr2);
        });
        
        epSubs.forEach(f => {
          subs.push({
            file: f,
            lang: extractLang(f, path),
            path: path.join(dir, f)
          });
        });
        ep.subtitles = subs;
      }
    }));
    
    // Episodes that don't have a file_path still need empty subtitles array
    const episodesWithSubtitles = episodes.map(ep => ({
      ...ep,
      air_date: localizeAirDate(ep.air_date, show?.network, show?.origin_country),
      watched: ep.watched || 0,
      subtitles: ep.subtitles || []
    }));

    res.json({ status: 'success', data: episodesWithSubtitles });
  } catch (err) {
    next(err);
  }
});

router.post('/episodes/:id/translate-subs', async (req, res, _next) => {
  try {
    const targetLangRow = db.prepare("SELECT value FROM settings WHERE key = 'targetLang'").get();
    const targetLang = req.body.targetLang || (targetLangRow && targetLangRow.value ? targetLangRow.value : 'Dutch');
    const langCode = LANG_CODE[targetLang] || (typeof targetLang === 'string' && targetLang.length === 2 ? targetLang.toLowerCase() : 'nl');

    const episode = db.prepare(`
      SELECT e.*, s.title as show_title
      FROM episodes e
      LEFT JOIN shows s ON e.show_id = s.id
      WHERE e.id = ?
    `).get(req.params.id);
    if (!episode) return res.status(404).json({ status: 'error', message: 'Episode not found' });
    if (!episode.file_path) return res.status(400).json({ status: 'error', message: 'Episode has no file path' });
    if (!await fsp.access(episode.file_path).then(() => true, () => false)) return res.status(400).json({ status: 'error', message: 'Episode file not found on disk' });

    const parsedPath = path.parse(episode.file_path);
    const cleanBaseName = parsedPath.name.replace(/\.+$/, '');
    const safeLangCode = (String(langCode).trim().toLowerCase().replace(/[^a-z0-9]/g, '')) || 'en';
    const enSubPath = path.join(parsedPath.dir, `${cleanBaseName}.en.srt`);
    const targetSubPath = path.join(parsedPath.dir, `${cleanBaseName}.${safeLangCode}.srt`);

    if (await fsp.access(targetSubPath).then(() => true, () => false)) {
      return res.status(400).json({ status: 'error', message: 'Translated subtitle already exists.' });
    }

    let enSrtContent;
    try {
      enSrtContent = await fsp.readFile(enSubPath, 'utf8');
    } catch (readErr) {
      if (readErr?.code === 'ENOENT') {
        return res.status(400).json({ status: 'error', message: 'No English subtitle found to translate. Download English subs first.' });
      }
      throw readErr;
    }
    console.log('%s', safeLogValue(`[translate-subs] Translating episode ${req.params.id} — ${enSrtContent.length} chars, ${enSrtContent.split(/\n\n/).length} blocks, lang=${targetLang}`).replace(/\n|\r/g, ''));
    const translatedText = await translateSrt(enSrtContent, targetLang);
    const syncCheck = await subtitleService.validateSubtitleSync({ videoPath: episode.file_path, content: translatedText, format: 'srt', langCode: safeLangCode, mediaType: 'episode', mediaId: episode.id });
    if (!syncCheck.ok) {
      return res.status(422).json({ status: 'error', message: `Translated subtitle is out of sync: ${syncCheck.reason}` });
    }
    if (!await writeFileIfAbsent(targetSubPath, syncCheck.content)) {
      return res.status(400).json({ status: 'error', message: 'Translated subtitle already exists.' });
    }
    await syncEpisodeSubtitles(episode.id, episode.file_path);

    const epTitle = episode.title || (episode.show_title ? `${episode.show_title} S${String(episode.season_number).padStart(2, '0')}E${String(episode.episode_number).padStart(2, '0')}` : 'Episode');
    eventBus.success(`Subtitle translated: ${epTitle} (${targetLang})`, { title: epTitle, type: 'episode', language: targetLang });

    res.json({ status: 'success', message: `Translated to ${targetLang}`, data: { file: `${parsedPath.name}.${langCode}.srt` } });
  } catch (err) {
    console.error('%s', safeLogValue(`[translate-subs] Episode ${req.params.id} failed: ${err?.message} ${err?.cause?.message || ''}`).replace(/\n|\r/g, ''));
    res.status(500).json({ status: 'error', message: err?.message || 'Translation failed' });
  }
});

router.post('/episodes/:id/download-subs', async (req, res, _next) => {
  try {
    const { langCode, url, fileId, provider } = req.body;

    if (!langCode) return res.status(400).json({ status: 'error', message: 'langCode is required' });

    const episode = db.prepare('SELECT * FROM episodes WHERE id = ?').get(req.params.id);
    if (!episode) return res.status(404).json({ status: 'error', message: 'Episode not found' });

    if (!episode.file_path || !await fsp.access(episode.file_path).then(() => true, () => false)) {
      return res.status(400).json({ status: 'error', message: 'Episode file not found on disk' });
    }

    const parsedPath = path.parse(episode.file_path);
    const cleanBaseName = parsedPath.name.replace(/\.+$/, '');
    const safeLangCode = (String(langCode).trim().toLowerCase().replace(/[^a-z0-9]/g, '')) || 'en';

    // If a direct URL is provided, download from there (used by SubDL unpack files)
    if (url) {
      const { getSafeExternalUrl } = require('../../services/imageService');
      const { validateSubtitleContent } = require('../../services/subtitles/parser');
      const srtRes = await getSafeExternalUrl(url, { responseType: 'arraybuffer', timeout: 30000 });
      const cleanContent = decodeSubtitleBuffer(Buffer.from(srtRes.data), { season: episode.season_number, episode: episode.episode_number });
      const validation = validateSubtitleContent(cleanContent);
      if (!validation.valid) {
        return res.status(422).json({ status: 'error', message: `Downloaded subtitle is invalid: ${validation.errors.join('; ')}` });
      }
      const syncCheck = await subtitleService.validateSubtitleSync({ videoPath: episode.file_path, content: cleanContent, format: validation.format, langCode: safeLangCode, mediaType: 'episode', mediaId: episode.id });
      if (!syncCheck.ok) {
        return res.status(422).json({ status: 'error', message: `Downloaded subtitle is out of sync: ${syncCheck.reason}` });
      }
      const finalPath = subtitleService.subFilePath(parsedPath.dir, cleanBaseName, safeLangCode, syncCheck.format || validation.format);
      subtitleService.writeFileAtomic(finalPath, syncCheck.content);
      subtitleService.recordSubtitleTrack({ mediaType: 'episode', mediaId: episode.id, filePath: finalPath, langCode: safeLangCode, format: syncCheck.format || validation.format, trackType: 'downloaded', provider: provider || 'SubDL', content: syncCheck.content, cueCount: syncCheck.cueCount || validation.cueCount });
      await syncEpisodeSubtitles(episode.id, episode.file_path);
      subtitleService.verifyAllSubtitlesForMedia('episode', episode.id).catch(() => {});
      return res.json({ status: 'success', message: `Downloaded "${langCode}" subtitle` });
    }

    // If a fileId is provided (OpenSubtitles), download by file ID
    if (fileId && provider === 'OpenSubtitles') {
      const osApiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'osApiKey'").get();
      if (!osApiKeyRow?.value) {
        return res.status(400).json({ status: 'error', message: 'OpenSubtitles API key not set' });
      }
      try {
        const downloadRes = await axios.post('https://api.opensubtitles.com/api/v1/download',
          { file_id: fileId },
          { headers: { 'Api-Key': osApiKeyRow.value, 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': 'Atlas/1.0' }, timeout: 30000 }
        );
        if (!downloadRes.data?.link) {
          return res.status(422).json({ status: 'error', message: 'OpenSubtitles did not return a valid download link' });
        }
        const srtRes = await axios.get(downloadRes.data.link, { responseType: 'arraybuffer', headers: { 'User-Agent': 'Atlas/1.0' }, timeout: 30000 });
        const { validateSubtitleContent } = require('../../services/subtitles/parser');
        const cleanContent = decodeSubtitleBuffer(Buffer.from(srtRes.data), { season: episode.season_number, episode: episode.episode_number });
        const validation = validateSubtitleContent(cleanContent);
        if (!validation.valid) {
          return res.status(422).json({ status: 'error', message: `Downloaded subtitle is invalid: ${validation.errors.join('; ')}` });
        }
        const syncCheck = await subtitleService.validateSubtitleSync({ videoPath: episode.file_path, content: cleanContent, format: validation.format, langCode: safeLangCode, mediaType: 'episode', mediaId: episode.id });
        if (!syncCheck.ok) {
          return res.status(422).json({ status: 'error', message: `Downloaded subtitle is out of sync: ${syncCheck.reason}` });
        }
        const finalPath = subtitleService.subFilePath(parsedPath.dir, cleanBaseName, safeLangCode, syncCheck.format || validation.format);
        subtitleService.writeFileAtomic(finalPath, syncCheck.content);
        subtitleService.recordSubtitleTrack({ mediaType: 'episode', mediaId: episode.id, filePath: finalPath, langCode: safeLangCode, format: syncCheck.format || validation.format, trackType: 'downloaded', provider: 'OpenSubtitles', content: syncCheck.content, cueCount: syncCheck.cueCount || validation.cueCount });
        await syncEpisodeSubtitles(episode.id, episode.file_path);
        subtitleService.verifyAllSubtitlesForMedia('episode', episode.id).catch(() => {});
        return res.json({ status: 'success', message: `Downloaded "${langCode}" subtitle` });
      } catch (osErr) {
        const osMsg = osErr.response?.data?.message || osErr.message || 'OpenSubtitles download failed';
        const statusCode = osErr.response?.status === 406 || osErr.response?.status === 429 ? 429 : 400;
        return res.status(statusCode).json({ status: 'error', message: `OpenSubtitles: ${osMsg}` });
      }
    }

    // If a SubSource subId is provided, download from the SubSource API
    if (provider === 'SubSource' && req.body.subId) {
      const subsourceApiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'subsourceApiKey'").get();
      if (!subsourceApiKeyRow?.value) {
        return res.status(400).json({ status: 'error', message: 'SubSource API key not set' });
      }
      if (!/^\d+$/.test(String(req.body.subId))) {
        return res.status(400).json({ status: 'error', message: 'Invalid subtitle ID' });
      }
      const dlRes = await axios.get(`https://api.subsource.net/api/v1/subtitles/${encodeURIComponent(req.body.subId)}/download`,
        { params: { api_key: subsourceApiKeyRow.value }, responseType: 'arraybuffer', validateStatus: () => true, timeout: 30000 });
      if (dlRes.status !== 200) {
        return res.status(dlRes.status || 502).json({ status: 'error', message: `SubSource download failed (HTTP ${dlRes.status})` });
      }
      const { validateSubtitleContent } = require('../../services/subtitles/parser');
      const cleanContent = decodeSubtitleBuffer(Buffer.from(dlRes.data), { season: episode.season_number, episode: episode.episode_number });
      const validation = validateSubtitleContent(cleanContent);
      if (!validation.valid) {
        return res.status(422).json({ status: 'error', message: `Downloaded subtitle is invalid: ${validation.errors.join('; ')}` });
      }
      const syncCheck = await subtitleService.validateSubtitleSync({ videoPath: episode.file_path, content: cleanContent, format: validation.format, langCode: safeLangCode, mediaType: 'episode', mediaId: episode.id });
      if (!syncCheck.ok) {
        return res.status(422).json({ status: 'error', message: `Downloaded subtitle is out of sync: ${syncCheck.reason}` });
      }
      const finalPath = subtitleService.subFilePath(parsedPath.dir, cleanBaseName, safeLangCode, syncCheck.format || validation.format);
      subtitleService.writeFileAtomic(finalPath, syncCheck.content);
      subtitleService.recordSubtitleTrack({ mediaType: 'episode', mediaId: episode.id, filePath: finalPath, langCode: safeLangCode, format: syncCheck.format || validation.format, trackType: 'downloaded', provider: 'SubSource', content: syncCheck.content, cueCount: syncCheck.cueCount || validation.cueCount });
      await syncEpisodeSubtitles(episode.id, episode.file_path);
      subtitleService.verifyAllSubtitlesForMedia('episode', episode.id).catch(() => {});
      return res.json({ status: 'success', message: `Downloaded "${langCode}" subtitle` });
    }

    const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(episode.show_id);
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });

    try {
      const result = await subtitleService.downloadSubtitlesForEpisode(episode, show, langCode);
      await syncEpisodeSubtitles(episode.id, episode.file_path);
      if (result.alreadyExists) {
        return res.json({ status: 'success', message: `Subtitle already exists for "${langCode}"` });
      }
      return res.json({ status: 'success', message: `Downloaded "${langCode}" subtitle` });
    } catch (subErr) {
      return res.status(404).json({ status: 'error', message: subErr.message || `No subtitle found for "${langCode}"` });
    }
  } catch (err) {
    console.error('%s', safeLogValue(`[download-subs] Episode ${req.params.id} error: ${err?.message}`).replace(/\n|\r/g, ''));
    res.status(500).json({ status: 'error', message: err?.message || 'Download failed' });
  }
});

router.delete('/episodes/:id/subs/:code', async (req, res, next) => {
  try {
    const episode = db.prepare('SELECT * FROM episodes WHERE id = ?').get(req.params.id);
    if (!episode) return res.status(404).json({ status: 'error', message: 'Episode not found' });
    if (!episode.file_path || !await fsp.access(episode.file_path).then(() => true, () => false)) {
      return res.status(400).json({ status: 'error', message: 'Episode file not found on disk' });
    }

    const langCode = String(req.params.code || '').toLowerCase();
    if (!/^[a-z]{2,3}(-[a-z0-9]+)?$/i.test(langCode)) {
      return res.status(400).json({ status: 'error', message: 'Invalid language code' });
    }

    // Subtitle files live next to the video (e.g. <name>.<lang>.srt, <name>.<lang>.forced.srt, .ass, .vtt, .sup, etc.)
    const { SUBTITLE_EXTENSIONS } = require('../../utils/fileUtils');
    const { parseSubtitleMetadata, normalizeLanguageCode } = require('../../utils/languages');
    const targetLang = normalizeLanguageCode(langCode) || langCode;
    const parsedPath = path.parse(episode.file_path);
    const dirEntries = await fsp.readdir(parsedPath.dir).catch(() => []);
    const sPad = String(episode.season_number).padStart(2, '0');
    const ePad = String(episode.episode_number).padStart(2, '0');
    const epPattern1 = `s${sPad}e${ePad}`.toLowerCase();
    const epPattern2 = `${episode.season_number}x${ePad}`.toLowerCase();

    let deleted = 0;
    for (const entry of dirEntries) {
      const ext = path.extname(entry).toLowerCase();
      if (!SUBTITLE_EXTENSIONS.has(ext)) continue;
      const lower = entry.toLowerCase();
      const belongsToEp = lower.startsWith(parsedPath.name.toLowerCase()) || lower.includes(epPattern1) || lower.includes(epPattern2);
      if (!belongsToEp) continue;
      const meta = parseSubtitleMetadata(entry);
      if (meta.langCode === targetLang || lower.includes(`.${langCode}.`)) {
        const candidate = path.join(parsedPath.dir, entry);
        try {
          await fsp.unlink(candidate);
          await fsp.unlink(`${candidate}.bak`).catch(() => {});
          db.prepare('DELETE FROM subtitle_tracks WHERE media_type = ? AND media_id = ? AND filename = ?')
            .run('episode', episode.id, entry);
          deleted++;
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
      }
    }
    if (deleted === 0) {
      return res.status(404).json({ status: 'error', message: `No "${req.params.code}" subtitle found for this episode` });
    }

    await syncEpisodeSubtitles(episode.id, episode.file_path);
    invalidateStats();

    res.json({ status: 'success', message: `Deleted "${req.params.code}" subtitle` });
  } catch (err) {
    next(err);
  }
});


router.get('/episodes/:id/search-subs', async (req, res, next) => {
  try {
    const { lang } = req.query;
    if (!lang) return res.status(400).json({ status: 'error', message: 'lang query param is required' });

    const episode = db.prepare('SELECT * FROM episodes WHERE id = ?').get(req.params.id);
    if (!episode) return res.status(404).json({ status: 'error', message: 'Episode not found' });

    const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(episode.show_id);
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });

    const results = await subtitleService.searchSubtitlesForEpisode(episode, show, lang);
    res.json({ status: 'success', data: results });
  } catch (err) {
    next(err);
  }
});

router.get('/shows/:id/search', async (req, res, next) => {
  try {
    const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(req.params.id);
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });

    const query = req.query.query || req.query.q || null;
    const requestedSeason = req.query.season ? parseInt(req.query.season, 10) : null;

    // Check what seasons this show actually has in the database
    const seasons = db.prepare(`
      SELECT DISTINCT season_number 
      FROM episodes 
      WHERE show_id = ? AND season_number > 0 
      ORDER BY season_number ASC
    `).all(show.id).map(r => r.season_number);

    // 1. Explicit custom search query (e.g. user entered custom keywords)
    if (query && query.trim()) {
      const results = await indexerService.searchShowPack(show.title, null, null, true, show.tmdb_id, query);
      return res.json({ status: 'success', data: results, seasons: seasons.length > 0 ? seasons : [1] });
    }

    // 2. Explicit single season requested via query param
    if (requestedSeason && !isNaN(requestedSeason)) {
      const results = await indexerService.searchSeasonPack(show.title, requestedSeason, null, null, true, show.tmdb_id);
      (results || []).forEach(r => { if (!r.season) r.season = requestedSeason; });
      return res.json({ status: 'success', data: results || [], seasons: seasons.length > 0 ? seasons : [1] });
    }

    // 3. Default search on TV show card:
    // Case A: Show has 1 season -> find the season pack!
    if (seasons.length <= 1) {
      const singleSeason = seasons[0] || 1;
      const [seasonPackRes, showPackRes] = await Promise.allSettled([
        indexerService.searchSeasonPack(show.title, singleSeason, null, null, true, show.tmdb_id),
        indexerService.searchShowPack(show.title, null, null, true, show.tmdb_id),
      ]);

      const packResults = seasonPackRes.status === 'fulfilled' && Array.isArray(seasonPackRes.value) ? seasonPackRes.value : [];
      const showResults = showPackRes.status === 'fulfilled' && Array.isArray(showPackRes.value) ? showPackRes.value : [];

      packResults.forEach(r => { if (!r.season) r.season = singleSeason; });

      const combined = [...packResults, ...showResults];
      const seen = new Set();
      const deduped = [];
      for (const r of combined) {
        const key = r.guid || r.link || r.title?.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (key && !seen.has(key)) {
          seen.add(key);
          deduped.push(r);
        }
      }
      deduped.sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0));
      return res.json({ status: 'success', data: deduped, seasons: seasons.length > 0 ? seasons : [1] });
    }

    // Case B: Show has multiple seasons -> find multiple season packs!
    const targetSeasons = seasons.slice(0, 10);
    const searchPromises = targetSeasons.map(s =>
      indexerService.searchSeasonPack(show.title, s, null, null, true, show.tmdb_id)
        .then(resList => {
          (resList || []).forEach(r => { if (!r.season) r.season = s; });
          return resList || [];
        })
        .catch(err => {
          console.warn(`[ShowSearch] Season ${s} pack search failed:`, err.message);
          return [];
        })
    );

    // Also include complete show pack search (for multi-season complete releases)
    searchPromises.push(
      indexerService.searchShowPack(show.title, null, null, true, show.tmdb_id)
        .then(resList => {
          (resList || []).forEach(r => { if (!r.season) r.season = 'Complete'; });
          return resList || [];
        })
        .catch(err => {
          console.warn(`[ShowSearch] Full show pack search failed:`, err.message);
          return [];
        })
    );

    const resultsNested = await Promise.all(searchPromises);
    const combined = resultsNested.flat();
    const seen = new Set();
    const deduped = [];
    for (const r of combined) {
      const key = r.guid || r.link || r.title?.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        deduped.push(r);
      }
    }
    deduped.sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0));
    return res.json({ status: 'success', data: deduped, seasons });
  } catch (err) {
    next(err);
  }
});

router.post('/shows/:id/auto-search', async (req, res, next) => {
  try {
    await refreshShowData(req.params.id);
    const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(req.params.id);
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });

    // Find all monitored episodes that are missing and have aired
    const episodes = db.prepare(`
      SELECT * FROM episodes 
      WHERE show_id = ? AND (status IN ('monitored', 'missing')) AND monitored = 1 
        AND (air_date IS NULL OR date(air_date) <= ${getAiredCutoffSql()})
    `).all(req.params.id);

    if (episodes.length === 0) {
      return res.json({ status: 'success', message: 'No missing monitored episodes to search for.' });
    }

    // Group missing episodes by season number
    const seasonGroups = {};
    for (const ep of episodes) {
      if (!seasonGroups[ep.season_number]) seasonGroups[ep.season_number] = [];
      seasonGroups[ep.season_number].push(ep);
    }
    
    // Run the search asynchronously in the background so the UI doesn't freeze
    (async () => {
      let sentCount = 0;
      const searchOptions = { minYear: show.year || null, isAnimation: /\b(animation|anime)\b/i.test(show.genres || '') };

      // For each season that has missing episodes, search for a season pack first!
      for (const [seasonStr, epList] of Object.entries(seasonGroups)) {
        const seasonNum = parseInt(seasonStr, 10);
        let seasonPackGrabbed = false;

        try {
          const seasonPacks = await indexerService.searchSeasonPack(show.title, seasonNum, null, null, false, show.tmdb_id, null, searchOptions);
          if (seasonPacks && seasonPacks.length > 0) {
            const bestPack = seasonPacks.sort((a, b) => (b.seeders || 0) - (a.seeders || 0))[0];
            await downloadClientService.addTorrent(bestPack.link, 'tv');
            db.prepare(`
              UPDATE episodes 
              SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) 
              WHERE show_id = ? AND season_number = ? AND (status IN ('monitored', 'missing')) AND monitored = 1
            `).run(bestPack.title, req.params.id, seasonNum);
            sentCount++;
            seasonPackGrabbed = true;
          }
        } catch (spErr) {
          console.warn(`[AutoSearch] Season ${seasonNum} pack search failed:`, spErr.message);
        }

        // If no season pack was available, fall back to episode-by-episode search
        if (!seasonPackGrabbed) {
          for (const ep of epList) {
            try {
              const results = await indexerService.searchEpisode(show.title, ep.season_number, ep.episode_number, null, null, false, show.tmdb_id, null, searchOptions);
              if (results && results.length > 0) {
                const bestResult = results.sort((a, b) => (b.seeders || 0) - (a.seeders || 0))[0];
                await downloadClientService.addTorrent(bestResult.link, 'tv');
                db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE id = ?").run(bestResult.title, ep.id);
                sentCount++;
              }
            } catch (e) {
              console.error(`Auto-search failed for ${show.title} S${ep.season_number}E${ep.episode_number}:`, e.message);
            }
          }
        }
      }
      
      if (sentCount > 0) {
        db.prepare("UPDATE shows SET status = 'downloading' WHERE id = ?").run(req.params.id);
        eventBus.info('Auto-search download started', { title: show.title, type: 'show', count: sentCount });
      } else {
        eventBus.warn('Auto-search: no results found', { title: show.title, type: 'show' });
      }
    })().catch(err => {
      console.error('[auto-search] Background search failed:', err.message);
      eventBus.error('Auto-search failed', { title: show.title, type: 'show', error: err.message });
    });
    
    res.json({ status: 'success', message: `Search started in the background for ${episodes.length} episodes across ${Object.keys(seasonGroups).length} season(s).` });
  } catch (err) {
    next(err);
  }
});

router.post('/shows/:id/download', async (req, res, next) => {
  try {
    const torrentUrl = req.body.link || req.body.torrentUrl;
    if (!torrentUrl || typeof torrentUrl !== 'string' || !/^(https?:\/\/|magnet:)/.test(torrentUrl)) {
      return res.status(400).json({ status: 'error', message: 'Valid torrent URL or magnet link is required' });
    }
    
    await downloadClientService.addTorrent(torrentUrl, 'tv');
    db.prepare("UPDATE shows SET status = 'downloading' WHERE id = ?").run(req.params.id);

    // If season is specified or extracted from the release title, mark only that season's missing episodes as downloading
    let seasonNumber = req.body.season ? parseInt(req.body.season, 10) : null;
    if ((!seasonNumber || isNaN(seasonNumber)) && req.body.title) {
      const match = req.body.title.match(/\bS(\d{1,2})\b/i) || req.body.title.match(/\bSeason\s*(\d{1,2})\b/i);
      if (match) seasonNumber = parseInt(match[1], 10);
    }

    if (seasonNumber && !isNaN(seasonNumber)) {
      db.prepare(`
        UPDATE episodes 
        SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) 
        WHERE show_id = ? AND season_number = ? AND (status IN ('monitored', 'missing')) AND monitored = 1
      `).run(req.body.title || null, req.params.id, seasonNumber);
    } else {
      db.prepare(`
        UPDATE episodes 
        SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) 
        WHERE show_id = ? AND (status IN ('monitored', 'missing')) AND monitored = 1
      `).run(req.body.title || null, req.params.id);
    }
    
    res.json({ status: 'success', message: 'Season pack sent to download client' });
  } catch (err) {
    next(err);
  }
});

// ─── Season Pack Search & Download ───────────────────────────────────────────

router.get('/shows/:id/seasons/:season/search', async (req, res, next) => {
  try {
    const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(req.params.id);
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });

    const seasonNumber = parseInt(req.params.season, 10);
    if (isNaN(seasonNumber)) return res.status(400).json({ status: 'error', message: 'Invalid season number' });

    const query = req.query.query || req.query.q || null;
    const results = await indexerService.searchSeasonPack(show.title, seasonNumber, null, null, true, show.tmdb_id, query);
    res.json({ status: 'success', data: results });
  } catch (err) {
    next(err);
  }
});

router.post('/shows/:id/seasons/:season/download', async (req, res, next) => {
  try {
    const torrentUrl = req.body.link || req.body.torrentUrl;
    if (!torrentUrl || typeof torrentUrl !== 'string' || !/^(https?:\/\/|magnet:)/.test(torrentUrl)) {
      return res.status(400).json({ status: 'error', message: 'Valid torrent URL or magnet link is required' });
    }

    const seasonNumber = parseInt(req.params.season, 10);
    
    await downloadClientService.addTorrent(torrentUrl, 'tv');
    // Mark every episode in the season as downloading so the whole pack is
    // tracked and imported once it finishes. Already-downloaded episodes are
    // overwritten by the new pack.
    db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE show_id = ? AND season_number = ?").run(req.body.title || null, req.params.id, seasonNumber);
    db.prepare("UPDATE shows SET status = 'downloading' WHERE id = ?").run(req.params.id);
    
    res.json({ status: 'success', message: `Season ${seasonNumber} pack sent to download client` });
  } catch (err) {
    next(err);
  }
});

router.post('/shows', async (req, res, next) => {
  try {
    const { tmdbId, qualityProfileId, autoSearch = true, rootFolderPath, monitorLevel, monitoredSeasons } = req.body;
    if (!tmdbId) {
      return res.status(400).json({ status: 'error', message: 'tmdbId is required' });
    }
    const result = await libraryService.addShow(tmdbId, rootFolderPath, monitorLevel || 'all', monitoredSeasons);
    if (qualityProfileId) {
      db.prepare('UPDATE shows SET quality_profile_id = ? WHERE id = ?').run(qualityProfileId, result.id);
    }
    eventBus.emit('event', {
      type: 'SHOW_ADDED',
      data: result,
      message: `Show added: ${result.title}`
    });
    
    // Auto-Search
    if (autoSearch) {
      // Need to wait slightly for episodes to be populated by libraryService background fetch
      setTimeout(() => {
        (async () => {
          try {
            const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(result.id);
            const episodes = db.prepare(`
              SELECT * FROM episodes 
              WHERE show_id = ? AND (status IN ('monitored', 'missing')) AND monitored = 1 
                AND watched = 0
                AND (air_date IS NULL OR date(air_date) <= ${getAiredCutoffSql()})
            `).all(result.id);
            eventBus.info('Auto-search started', { title: show.title, type: 'show', episodes: episodes.length });
            let sentCount = 0;
            let totalCamFiltered = 0;
            
            for (const ep of episodes) {
              try {
                const results = await indexerService.searchEpisode(show.title, ep.season_number, ep.episode_number, null, null, false, show.tmdb_id, null, { minYear: show.year || null, isAnimation: /\b(animation|anime)\b/i.test(show.genres || '') });
                totalCamFiltered += results._camFiltered || 0;
                if (results && results.length > 0) {
                  const bestResult = results[0];
                  await downloadClientService.addTorrent(bestResult.link, 'tv');
                  db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE id = ?").run(bestResult.title || null, ep.id);
                  sentCount++;
                } else {
                  // Fallback: Season pack if single episode search yielded no results
                  const seasonPacks = await indexerService.searchSeasonPack(show.title, ep.season_number, null, null, false, show.tmdb_id);
                  if (seasonPacks && seasonPacks.length > 0) {
                    const bestPack = seasonPacks[0];
                    await downloadClientService.addTorrent(bestPack.link, 'tv');
                    db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE show_id = ? AND season_number = ? AND status IN ('monitored', 'missing') AND watched = 0")
                      .run(bestPack.title || null, show.id, ep.season_number);
                    sentCount++;
                  }
                }
              } catch (e) {
                console.error(`[AutoSearch] Failed for ${show.title} S${ep.season_number}E${ep.episode_number}:`, e.message);
              }
            }
            if (sentCount > 0) {
              db.prepare("UPDATE shows SET status = 'downloading' WHERE id = ?").run(result.id);
              eventBus.success('Auto-search download started', { title: show.title, type: 'show', count: sentCount });
            } else if (totalCamFiltered > 0) {
              eventBus.warn(`Auto-search: only CAM/TS releases found (${totalCamFiltered} across episodes) — waiting for proper release`, { title: show.title, type: 'show' });
            } else {
              eventBus.warn('Auto-search: no results found', { title: show.title, type: 'show' });
            }
          } catch (e) {
            console.error('%s', safeLogValue(`[AutoSearch] Failed for show ${result.title}: ${e.message}`).replace(/\n|\r/g, ''));
            eventBus.error('Auto-search failed', { title: result.title, type: 'show', error: e.message });
          }
        })();
      }, 5000); // 5 second delay to let episodes populate
    }

    res.json({ status: 'success', data: result });
  } catch (error) {
    if (error.message === 'Show already in library') {
      return res.status(409).json({ status: 'error', message: error.message });
    }
    next(error);
  }
});

router.put('/shows/:id/remap', async (req, res, next) => {
  try {
    const { tmdbId, title, year: showYear, poster_path, overview, vote_average } = req.body;
    if (!tmdbId) return res.status(400).json({ status: 'error', message: 'tmdbId is required' });

    // Check if another show already has this tmdb_id
    const existing = db.prepare('SELECT id FROM shows WHERE tmdb_id = ? AND id != ?').get(tmdbId, req.params.id);
    if (existing) return res.status(409).json({ status: 'error', message: 'Another show in your library already has this TMDB ID' });

    // Use data passed from frontend (from TMDB search results) so we don't need a second API call
    const releaseYear = showYear || null;

    db.prepare(`
      UPDATE shows SET tmdb_id = ?, title = ?, year = ?, poster_path = ?, overview = ?, rating = ? WHERE id = ?
    `).run(tmdbId, title, releaseYear, poster_path, overview, vote_average || 0, req.params.id);

    res.json({ status: 'success', message: 'Show remapped successfully' });
  } catch (error) {
    next(error);
  }
});

router.put('/shows/:id/quality', (req, res, next) => {
  try {
    const { profileId } = req.body;
    db.prepare('UPDATE shows SET quality_profile_id = ? WHERE id = ?').run(profileId || null, req.params.id);
    res.json({ status: 'success', message: 'Quality profile updated' });
  } catch (err) {
    next(err);
  }
});

router.post('/shows/:id/toggle-monitor', async (req, res, next) => {
  try {
    const show = db.prepare('SELECT monitored, folder_path, status FROM shows WHERE id = ?').get(req.params.id);
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });
    
    const newMonitored = show.monitored ? 0 : 1;
    db.prepare('UPDATE shows SET monitored = ? WHERE id = ?').run(newMonitored, req.params.id);
    db.prepare('UPDATE episodes SET monitored = ? WHERE show_id = ?').run(newMonitored, req.params.id);
    
    if (newMonitored) {
      if (show.folder_path) {
        db.prepare("UPDATE shows SET status = 'downloaded' WHERE id = ?").run(req.params.id);
      }
      db.prepare("UPDATE episodes SET status = CASE WHEN (file_path IS NOT NULL AND file_path != '') THEN 'downloaded' ELSE 'monitored' END WHERE show_id = ? AND status = 'unmonitored'").run(req.params.id);
    } else {
      db.prepare("UPDATE episodes SET status = 'unmonitored' WHERE show_id = ? AND (file_path IS NULL OR file_path = '') AND status IN ('monitored', 'missing')").run(req.params.id);
    }
    
    res.json({ status: 'success', data: { monitored: newMonitored }});
  } catch (err) {
    next(err);
  }
});

router.post('/shows/:id/seasons/:season/toggle-monitor', async (req, res, next) => {
  try {
    const { id, season } = req.params;
    
    const monitoredCount = db.prepare('SELECT count(*) as count FROM episodes WHERE show_id = ? AND season_number = ? AND monitored = 1').get(id, season).count;
    const newMonitored = monitoredCount > 0 ? 0 : 1;
    
    db.prepare('UPDATE episodes SET monitored = ? WHERE show_id = ? AND season_number = ?').run(newMonitored, id, season);
    if (newMonitored) {
      db.prepare("UPDATE episodes SET status = CASE WHEN (file_path IS NOT NULL AND file_path != '') THEN 'downloaded' ELSE 'monitored' END WHERE show_id = ? AND season_number = ? AND status = 'unmonitored'").run(id, season);
    } else {
      db.prepare("UPDATE episodes SET status = 'unmonitored' WHERE show_id = ? AND season_number = ? AND (file_path IS NULL OR file_path = '') AND status IN ('monitored', 'missing')").run(id, season);
    }
    
    res.json({ status: 'success', data: { monitored: newMonitored }});
  } catch (err) {
    next(err);
  }
});

router.post('/episodes/:id/toggle-monitor', async (req, res, next) => {
  try {
    const episode = db.prepare('SELECT monitored, file_path, status FROM episodes WHERE id = ?').get(req.params.id);
    if (!episode) return res.status(404).json({ status: 'error', message: 'Episode not found' });
    
    const newMonitored = episode.monitored ? 0 : 1;
    db.prepare('UPDATE episodes SET monitored = ? WHERE id = ?').run(newMonitored, req.params.id);
    if (newMonitored) {
      if (episode.status === 'unmonitored') {
        const nextStatus = (episode.file_path && episode.file_path !== '') ? 'downloaded' : 'monitored';
        db.prepare('UPDATE episodes SET status = ? WHERE id = ?').run(nextStatus, req.params.id);
      }
    } else {
      if (episode.status === 'monitored' || episode.status === 'missing') {
        db.prepare("UPDATE episodes SET status = 'unmonitored' WHERE id = ?").run(req.params.id);
      }
    }
    
    res.json({ status: 'success', data: { monitored: newMonitored }});
  } catch (err) {
    next(err);
  }
});

router.delete('/shows/:id', async (req, res, next) => {
  try {
    const deleteFiles = req.query.deleteFiles === 'true';
    const show = db.prepare('SELECT * FROM shows WHERE id = ?').get(req.params.id);
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });

    if (deleteFiles && show.folder_path) {
      try {
        await deleteFolderRecursive(show.folder_path);
      } catch {
        console.warn('[shows] Could not delete files for show:', show.title);
      }
    }

    // Clean up watch_history for this show before deleting rows
    if (show.tmdb_id) {
      db.prepare("DELETE FROM watch_history WHERE tmdb_id = ? AND (type = 'episode' OR type = 'show')").run(show.tmdb_id);
    }

    db.prepare('DELETE FROM episodes WHERE show_id = ?').run(req.params.id);
    db.prepare('DELETE FROM shows WHERE id = ?').run(req.params.id);
    res.json({ status: 'success', message: 'Show removed from library' });
  } catch (error) {
    next(error);
  }
});


router.delete('/episodes/:id/file', async (req, res, next) => {
  try {
    const deleteFiles = req.query.deleteFiles === 'true';
    const episode = db.prepare('SELECT * FROM episodes WHERE id = ?').get(req.params.id);
    if (!episode) return res.status(404).json({ status: 'error', message: 'Episode not found' });

    if (deleteFiles && episode.file_path) {
      await fsp.unlink(episode.file_path).catch(() => {});
      try {
        const parsed = path.parse(episode.file_path);
        const dir = parsed.dir;
        const entries = await fsp.readdir(dir);
        const subExts = ['.srt', '.sub', '.vtt', '.ass', '.ssa', '.smi', '.idx'];
        for (const entry of entries) {
          if (entry === parsed.base) continue;
          if (entry.startsWith(parsed.name + '.') || entry.startsWith(parsed.name + '-')) {
            const ext = path.extname(entry).toLowerCase();
            if (subExts.includes(ext) || ext === '.nfo') {
              await fsp.unlink(path.join(dir, entry)).catch(() => {});
            }
          }
        }
      } catch { /* ignore */ }
    }

    db.prepare("UPDATE episodes SET file_path = NULL, scene_name = NULL, file_size = NULL, subtitles = '[]', status = ? WHERE id = ?")
      .run('missing', req.params.id);
    invalidateStats();
    res.json({ status: 'success', message: 'Episode file removed' });
  } catch (error) {
    next(error);
  }
});


router.get('/episodes/:id/search', async (req, res, next) => {
  try {
    const episode = db.prepare('SELECT e.*, s.title as show_title, s.tmdb_id as show_tmdb_id FROM episodes e JOIN shows s ON e.show_id = s.id WHERE e.id = ?').get(req.params.id);
    if (!episode) return res.status(404).json({ status: 'error', message: 'Episode not found' });

    const query = req.query.query || req.query.q || null;
    const results = await indexerService.searchEpisode(episode.show_title, episode.season_number, episode.episode_number, null, null, true, episode.show_tmdb_id, query);
    res.json({ status: 'success', data: results });
  } catch (err) {
    next(err);
  }
});

router.post('/episodes/:id/auto-search', async (req, res, next) => {
  try {
    let episode = db.prepare('SELECT e.*, s.title as show_title, s.tmdb_id as show_tmdb_id, s.year as show_year, s.genres as show_genres FROM episodes e JOIN shows s ON e.show_id = s.id WHERE e.id = ?').get(req.params.id);
    if (!episode) return res.status(404).json({ status: 'error', message: 'Episode not found' });

    await refreshShowData(episode.show_id);
    episode = db.prepare('SELECT e.*, s.title as show_title, s.tmdb_id as show_tmdb_id, s.year as show_year, s.genres as show_genres FROM episodes e JOIN shows s ON e.show_id = s.id WHERE e.id = ?').get(req.params.id);
    
    if (episode.status === 'downloaded' && episode.file_path) {
      return res.json({ status: 'success', message: 'Episode is already downloaded on disk. Skipping search.' });
    }

    if (episode.air_date) {
      const epDateOnly = localizeAirDate(episode.air_date).split('T')[0];
      const todayDateOnly = new Intl.DateTimeFormat('en-CA').format(new Date());
      if (epDateOnly > todayDateOnly && req.query.force !== 'true') {
        return res.status(400).json({ status: 'error', message: `Episode has not aired yet (air date: ${epDateOnly}). Automatic search skipped to avoid fake releases.` });
      }
    }

    const results = await indexerService.searchEpisode(episode.show_title, episode.season_number, episode.episode_number, null, null, false, episode.show_tmdb_id, null, { minYear: episode.show_year || null, isAnimation: /\b(animation|anime)\b/i.test(episode.show_genres || '') });
    
    const epLabel = `${episode.show_title} S${String(episode.season_number).padStart(2, '0')}E${String(episode.episode_number).padStart(2, '0')}`;
    if (!results || results.length === 0) {
      const msg = `No torrents found for "${epLabel}"`;
      eventBus.warn(msg, { title: epLabel, type: 'episode' });
      return res.status(404).json({ status: 'error', message: msg });
    }

    // Sort by seeders descending and pick top
    const bestResult = results.sort((a, b) => b.seeders - a.seeders)[0];
    
    await downloadClientService.addTorrent(bestResult.link, 'tv');
    db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE id = ?").run(bestResult.title, req.params.id);
    eventBus.info('Download started', { title: epLabel, type: 'episode', release: bestResult.title });
    
    res.json({ status: 'success', message: 'Best result sent to download client', data: bestResult });
  } catch (err) {
    next(err);
  }
});

router.post('/episodes/:id/reset', async (req, res, next) => {
  try {
    db.prepare("UPDATE episodes SET status = 'monitored' WHERE id = ?").run(req.params.id);
    res.json({ status: 'success', message: 'Episode reset to monitored' });
  } catch (err) {
    next(err);
  }
});

router.post('/episodes/:id/download', async (req, res, next) => {
  try {
    const torrentUrl = req.body.link || req.body.torrentUrl;
    if (!torrentUrl || typeof torrentUrl !== 'string' || !/^(https?:\/\/|magnet:)/.test(torrentUrl)) {
      return res.status(400).json({ status: 'error', message: 'Valid torrent URL or magnet link is required' });
    }

    await downloadClientService.addTorrent(torrentUrl, 'tv');
    db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE id = ?").run(req.body.title || null, req.params.id);
    eventBus.info('Manual grab started', { title: req.body.title || 'Unknown', type: 'episode' });
    const ep = db.prepare('SELECT show_id FROM episodes WHERE id = ?').get(req.params.id);
    if (ep) {
      db.prepare("UPDATE shows SET status = 'downloading' WHERE id = ?").run(ep.show_id);
    }
    
    res.json({ status: 'success', message: 'Sent to download client' });
  } catch (err) {
    next(err);
  }
});


router.post('/shows/:id/wanted', (req, res, next) => {
  try {
    const show = db.prepare('SELECT id FROM shows WHERE id = ?').get(req.params.id);
    if (!show) return res.status(404).json({ status: 'error', message: 'Show not found' });
    db.prepare("UPDATE shows SET status = 'wanted' WHERE id = ?").run(req.params.id);
    res.json({ status: 'success', message: 'Added to watchlist' });
  } catch (err) { next(err); }
});


router.post('/shows/:id/seasons/:season/watched', async (req, res, next) => {
  try {
    const { watched } = req.body;
    const isWatched = watched === undefined ? true : !!watched;
    const watchedAt = new Date().toISOString();
    let result;
    const airedOrOnDisk = "AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now', 'localtime')))";
    if (isWatched) {
      result = db.prepare(`UPDATE episodes SET watched = 1, watched_at = ?, watch_progress = 0 WHERE show_id = ? AND season_number = ? ${airedOrOnDisk}`).run(watchedAt, req.params.id, req.params.season);
      const allWatched = db.prepare(`SELECT COUNT(*) as total, SUM(watched) as watched_count FROM episodes WHERE show_id = ? AND season_number > 0 ${airedOrOnDisk}`).get(req.params.id);
      if (allWatched && allWatched.total > 0 && allWatched.total === allWatched.watched_count) {
        db.prepare('UPDATE shows SET watched = 1 WHERE id = ?').run(req.params.id);
      }
    } else {
      result = db.prepare('UPDATE episodes SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE show_id = ? AND season_number = ?').run(req.params.id, req.params.season);
      db.prepare('UPDATE shows SET watched = 0 WHERE id = ?').run(req.params.id);
      const remainingWatched = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(req.params.id);
      if (!remainingWatched || remainingWatched.count === 0) {
        db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ?').run(req.params.id);
      }
    }

    const show = db.prepare('SELECT tmdb_id FROM shows WHERE id = ?').get(req.params.id);
    if (show?.tmdb_id) {
      const episodes = isWatched
        ? db.prepare(`SELECT episode_number, runtime FROM episodes WHERE show_id = ? AND season_number = ? ${airedOrOnDisk}`).all(req.params.id, req.params.season)
        : db.prepare('SELECT episode_number, runtime FROM episodes WHERE show_id = ? AND season_number = ?').all(req.params.id, req.params.season);
      if (isWatched) {
        // Insert watch_history entries only for aired or on-disk episodes so tracker stats are accurate
        const userId = resolveUserId(req);
        const insertHistory = db.prepare(`
          INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime, user_id)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(tmdb_id, type, season_number, episode_number) WHERE type = 'episode' DO UPDATE SET
            watched_at = excluded.watched_at,
            runtime = COALESCE(excluded.runtime, watch_history.runtime),
            user_id = COALESCE(excluded.user_id, watch_history.user_id)
        `);
        db.transaction(() => {
          for (const ep of episodes) {
            insertHistory.run(show.tmdb_id, 'episode', Number(req.params.season), ep.episode_number, watchedAt, ep.runtime || null, userId);
          }
        })();
      } else {
        const delResult = db.prepare('DELETE FROM watch_history WHERE tmdb_id = ? AND type = ? AND season_number = ?').run(show.tmdb_id, 'episode', req.params.season);
        console.log('[Episodes] season watch_history DELETE: removed %d row(s) for tmdb=%s S%s',
          delResult.changes, safeLogValue(show.tmdb_id).replace(/\n|\r/g, ''), safeLogValue(req.params.season).replace(/\n|\r/g, ''));
      }
      for (const ep of episodes) {
        simklService.pushToSimklOnWatched(show.tmdb_id, 'show', isWatched, Number(req.params.season), ep.episode_number).catch(e => console.error('[SimklSync] Direct push error:', e.message));
      }
    }

    res.json({ status: 'success', message: `${result.changes} episodes updated`, changes: result.changes });
  } catch (err) { next(err); }
});

router.post('/episodes/:id/watched', async (req, res, next) => {
  try {
    const { watched } = req.body;
    const isWatched = watched === undefined ? true : !!watched;
    const watchedAt = new Date().toISOString();
    const ep = db.prepare('SELECT e.*, s.tmdb_id as show_tmdb_id FROM episodes e JOIN shows s ON e.show_id = s.id WHERE e.id = ?').get(req.params.id);
    if (!ep) return res.status(404).json({ status: 'error', message: 'Episode not found' });

    const airedOrOnDisk = "AND (file_path IS NOT NULL OR (air_date IS NOT NULL AND air_date <= date('now', 'localtime')))";
    if (isWatched) {
      db.prepare('UPDATE episodes SET watched = 1, watched_at = ?, watch_progress = 0 WHERE id = ?').run(watchedAt, req.params.id);
      const allWatched = db.prepare(`SELECT COUNT(*) as total, SUM(watched) as watched_count FROM episodes WHERE show_id = ? AND season_number > 0 ${airedOrOnDisk}`).get(ep.show_id);
      if (allWatched && allWatched.total > 0 && allWatched.total === allWatched.watched_count) {
        db.prepare('UPDATE shows SET watched = 1 WHERE id = ?').run(ep.show_id);
      }
    } else {
      db.prepare('UPDATE episodes SET watched = 0, watched_at = NULL, watch_progress = 0 WHERE id = ?').run(req.params.id);
      const remainingWatched = db.prepare('SELECT COUNT(*) as count FROM episodes WHERE show_id = ? AND watched = 1').get(ep.show_id);
      if (!remainingWatched || remainingWatched.count === 0) {
        db.prepare('UPDATE shows SET watched = 0 WHERE id = ?').run(ep.show_id);
        db.prepare('UPDATE episodes SET watch_progress = 0 WHERE show_id = ?').run(ep.show_id);
      } else {
        db.prepare('UPDATE shows SET watched = 0 WHERE id = ?').run(ep.show_id);
      }
    }

    if (ep.show_tmdb_id) {
      if (isWatched) {
        try {
          const userId = resolveUserId(req);
          db.prepare(`
            INSERT INTO watch_history (tmdb_id, type, season_number, episode_number, watched_at, runtime, user_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tmdb_id, type, season_number, episode_number) WHERE type = 'episode' DO UPDATE SET
              watched_at = excluded.watched_at,
              runtime = COALESCE(excluded.runtime, watch_history.runtime),
              user_id = COALESCE(excluded.user_id, watch_history.user_id)
          `).run(ep.show_tmdb_id, 'episode', ep.season_number, ep.episode_number, watchedAt, ep.runtime || null, userId);
        } catch (e) { console.error('[Episodes] watch_history INSERT failed:', e.message); }
      } else {
        try {
          const delResult = db.prepare('DELETE FROM watch_history WHERE tmdb_id = ? AND type = ? AND season_number = ? AND episode_number = ?').run(ep.show_tmdb_id, 'episode', ep.season_number, ep.episode_number);
          console.log('[Episodes] watch_history DELETE: removed %d row(s) for tmdb=%s S%02dE%02d', delResult.changes, ep.show_tmdb_id, ep.season_number, ep.episode_number);
        } catch (e) { console.error('[Episodes] watch_history DELETE failed:', e.message); }
      }

      simklService.pushToSimklOnWatched(ep.show_tmdb_id, 'show', isWatched, ep.season_number, ep.episode_number).catch(e => console.error('[SimklSync] Direct push error:', e.message));
    }

    res.json({ status: 'success', message: isWatched ? 'Marked as watched' : 'Marked as unwatched' });
  } catch (err) { next(err); }
});


router.post('/episodes/:id/grab', async (req, res, next) => {
  try {
    const { link, title } = req.body;
    if (!link) return res.status(400).json({ status: 'error', message: 'link is required' });
    await downloadClientService.addTorrent(link, 'tv');
    db.prepare("UPDATE episodes SET status = 'downloading', scene_name = COALESCE(NULLIF(?, ''), scene_name) WHERE id = ?").run(title || null, req.params.id);
    const ep = db.prepare('SELECT show_id FROM episodes WHERE id = ?').get(req.params.id);
    if (ep) {
      db.prepare("UPDATE shows SET status = 'downloading' WHERE id = ?").run(ep.show_id);
    }
    eventBus.info('Manual grab started', { title: title || 'Unknown', type: 'episode' });
    res.json({ status: 'success', message: 'Download started' });
  } catch (err) { next(err); }
});

// Lightweight sibling navigation using LAG/LEAD window functions
// (SQLite 3.25+) — avoids loading all show IDs into JS.
router.get('/shows/:id/siblings', (req, res, next) => {
  try {
    const row = db.prepare(`
      SELECT prevId, nextId FROM (
        SELECT
          id,
          LAG(id)  OVER (ORDER BY title ASC) AS prevId,
          LEAD(id) OVER (ORDER BY title ASC) AS nextId
        FROM shows
      ) WHERE id = ?
    `).get(Number(req.params.id));
    res.json({
      status: 'success',
      data: { prevId: row?.prevId ?? null, nextId: row?.nextId ?? null }
    });
  } catch (err) {
    next(err);
  }
});


module.exports = router;
