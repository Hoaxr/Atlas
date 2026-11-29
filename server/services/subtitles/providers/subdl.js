const axios = require('axios');
const { withRetry, scoreSubtitleCandidate } = require('./shared');
const { USER_AGENT } = require('../../../utils/constants');

const toSubdlLang = (langCode) => String(langCode || 'en').trim().toUpperCase().slice(0, 2);

const searchSubdlApi = async (params) => {
  return withRetry(async () => {
    const res = await axios.get('https://api.subdl.com/api/v1/subtitles', {
      params,
      headers: { 'User-Agent': USER_AGENT },
      timeout: 30000
    });
    if (!res.data?.status || !Array.isArray(res.data?.subtitles)) return [];
    return res.data.subtitles;
  }, { label: 'SubDL' });
};

const downloadSubdlFile = async (url) => {
  const downloadUrl = `https://dl.subdl.com${url.startsWith('/') ? url : '/' + url}`;
  return withRetry(async () => {
    const srtRes = await axios.get(downloadUrl, {
      responseType: 'arraybuffer',
      headers: { 'User-Agent': USER_AGENT },
      timeout: 30000
    });
    return Buffer.from(srtRes.data);
  }, { label: 'SubDL' });
};

const searchForMovie = async (apiKey, movie, langCode) => {
  const langUpper = toSubdlLang(langCode);
  let subtitles = [];
  if (movie.tmdb_id) {
    subtitles = await searchSubdlApi({ api_key: apiKey, tmdb_id: movie.tmdb_id, type: 'movie', languages: langUpper, unpack: '1' });
  }
  if (subtitles.length === 0 && movie.imdb_id) {
    subtitles = await searchSubdlApi({ api_key: apiKey, imdb_id: movie.imdb_id, type: 'movie', languages: langUpper, unpack: '1' });
  }
  if (subtitles.length === 0 && movie.title) {
    const params = { api_key: apiKey, film_name: movie.title, type: 'movie', languages: langUpper, unpack: '1' };
    if (movie.year) params.year = movie.year;
    subtitles = await searchSubdlApi(params);
  }

  const targetLang = String(langCode || 'en').toLowerCase();
  const matching = subtitles.filter(s => (s.language || '').toLowerCase() === targetLang);
  return matching.map(item => ({
    id: item.sd_id || item.id,
    name: item.release_name || item.name || 'Subtitle',
    language: item.language,
    release: item.release_name || item.name || '',
    downloads: item.downloads || 0,
    rating: item.rating || 0,
    fps: item.fps || null,
    format: item.format || 'srt',
    uploadDate: item.created_at ? new Date(item.created_at).toLocaleDateString() : null,
    uploader: item.uploader || null,
    hearingImpaired: item.hearing_impaired || item.hi || false,
    url: item.url ? `https://dl.subdl.com${item.url.startsWith('/') ? item.url : '/' + item.url}` : null,
    unpack_files: item.unpack_files,
    subdlId: item.sd_id || item.id
  }));
};

const searchForEpisode = async (apiKey, show, episode, langCode) => {
  const langUpper = toSubdlLang(langCode);
  let subtitles = [];
  if (show.tmdb_id) {
    subtitles = await searchSubdlApi({
      api_key: apiKey,
      tmdb_id: show.tmdb_id,
      type: 'tv',
      season_number: episode.season_number,
      episode_number: episode.episode_number,
      languages: langUpper,
      unpack: '1'
    });
  }
  if (subtitles.length === 0 && show.imdb_id) {
    subtitles = await searchSubdlApi({
      api_key: apiKey,
      imdb_id: show.imdb_id,
      type: 'tv',
      season_number: episode.season_number,
      episode_number: episode.episode_number,
      languages: langUpper,
      unpack: '1'
    });
  }
  if (subtitles.length === 0 && show.title) {
    subtitles = await searchSubdlApi({
      api_key: apiKey,
      film_name: show.title,
      type: 'tv',
      season_number: episode.season_number,
      episode_number: episode.episode_number,
      languages: langUpper,
      unpack: '1'
    });
  }

  if (subtitles.length === 0) return [];

  const targetLang = String(langCode || 'en').toLowerCase();
  const targetSeason = Number(episode.season_number);
  const targetEp = Number(episode.episode_number);
  const targetEpPadded = String(targetEp).padStart(2, '0');
  const targetSeasonPadded = String(targetSeason).padStart(2, '0');
  const seCode = `s${targetSeasonPadded}e${targetEpPadded}`;

  const matching = subtitles.filter(s => {
    if ((s.language || '').toLowerCase() !== targetLang) return false;
    if (s.season && Number(s.season) !== targetSeason) return false;
    return true;
  });

  const items = [];
  for (const sub of matching) {
    if (sub.unpack_files?.length > 0) {
      const epFile = sub.unpack_files.find(f => Number(f.episode) === targetEp)
        || sub.unpack_files.find(f => {
          const name = (f.name || '').toLowerCase();
          return name.includes(seCode) || name.includes(`e${targetEpPadded}`) || name.includes(`episode ${targetEp}`);
        });
      if (epFile) {
        items.push({
          id: epFile.file_n_id || sub.sd_id,
          name: epFile.name || sub.filename || 'Subtitle',
          language: sub.language,
          release: epFile.release_name || sub.release_name || sub.filename || '',
          downloads: sub.downloads || 0,
          rating: sub.rating || 0,
          fps: epFile.fps || sub.fps || null,
          format: epFile.format || sub.format || 'srt',
          uploadDate: sub.created_at ? new Date(sub.created_at).toLocaleDateString() : null,
          uploader: sub.author || sub.uploader || null,
          hearingImpaired: epFile.hi || sub.hi || false,
          url: epFile?.url ? `https://dl.subdl.com${epFile.url.startsWith('/') ? epFile.url : '/' + epFile.url}` : sub.url ? `https://dl.subdl.com${sub.url.startsWith('/') ? sub.url : '/' + sub.url}` : null,
          rawUrl: epFile?.url || sub.url || null,
          subdlId: sub.sd_id || sub.id
        });
      }
    } else if (!sub.episode || Number(sub.episode) === targetEp) {
      items.push({
        id: sub.sd_id || sub.id,
        name: sub.filename || 'Subtitle',
        language: sub.language,
        release: sub.release_name || sub.filename || '',
        downloads: sub.downloads || 0,
        rating: sub.rating || 0,
        fps: sub.fps || null,
        format: sub.format || 'srt',
        uploadDate: sub.created_at ? new Date(sub.created_at).toLocaleDateString() : null,
        uploader: sub.author || sub.uploader || null,
        hearingImpaired: sub.hi || false,
        url: sub.url ? `https://dl.subdl.com${sub.url.startsWith('/') ? sub.url : '/' + sub.url}` : null,
        rawUrl: sub.url || null,
        subdlId: sub.sd_id || sub.id
      });
    }
  }
  return items;
};

const downloadForMovie = async (apiKey, movie, langCode) => {
  const items = await searchForMovie(apiKey, movie, langCode);
  if (items.length === 0) return null;

  const sorted = [...items].sort((a, b) => scoreSubtitleCandidate(b, movie) - scoreSubtitleCandidate(a, movie));

  for (const match of sorted.slice(0, 3)) {
    let relUrl = null;
    if (match.unpack_files && match.unpack_files.length > 0) {
      const regularFile = match.unpack_files.find(f => !/forced|commentary/i.test(f.name || '')) || match.unpack_files[0];
      relUrl = regularFile?.url || null;
    } else if (match.url) {
      relUrl = match.url.replace('https://dl.subdl.com', '');
    }
    if (!relUrl) continue;
    try {
      const buf = await downloadSubdlFile(relUrl);
      if (buf && buf.length > 0) return buf;
    } catch (err) {
      console.warn(`[SubDL] Movie download failed for ${relUrl}: ${err.message}`);
    }
  }
  return null;
};

const downloadForEpisode = async (apiKey, show, episode, langCode) => {
  const items = await searchForEpisode(apiKey, show, episode, langCode);
  if (items.length === 0) return null;

  const sorted = [...items].sort((a, b) => scoreSubtitleCandidate(b, episode) - scoreSubtitleCandidate(a, episode));

  for (const item of sorted.slice(0, 3)) {
    const relUrl = item.rawUrl || (item.url ? item.url.replace('https://dl.subdl.com', '') : null);
    if (!relUrl) continue;
    try {
      const buf = await downloadSubdlFile(relUrl);
      if (buf && buf.length > 0) return buf;
    } catch (err) {
      console.warn(`[SubDL] Episode download failed for ${relUrl}: ${err.message}`);
    }
  }
  return null;
};

module.exports = {
  downloadForMovie,
  downloadForEpisode,
  searchForMovie,
  searchForEpisode
};
