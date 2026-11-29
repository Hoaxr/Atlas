const axios = require('axios');
const { withRetry, scoreSubtitleCandidate } = require('./shared');
const { USER_AGENT } = require('../../../utils/constants');

const mapOpenSubtitlesItem = (item) => ({
  id: item.attributes.files[0]?.file_id,
  name: item.attributes.feature_details?.movie_name || '',
  language: item.attributes.language,
  release: item.attributes.release,
  downloads: item.attributes.download_count,
  rating: item.attributes.ratings || 0,
  fps: item.attributes.fps,
  format: item.attributes.sub_format,
  uploadDate: item.attributes.upload_date ? new Date(item.attributes.upload_date).toLocaleDateString() : null,
  aiTranslated: item.attributes.ai_translated,
  machineTranslated: item.attributes.machine_translated,
  fromTrusted: item.attributes.from_trusted,
  hearingImpaired: item.attributes.hearing_impaired,
  foreignPartsOnly: item.attributes.foreign_parts_only,
  uploader: item.attributes.uploader?.name || item.attributes.user?.name || null,
  url: item.attributes.url ? `https://www.opensubtitles.com${item.attributes.url}` : null,
  fileId: item.attributes.files[0]?.file_id
});

const buildHeaders = (apiKey) => ({
  'Api-Key': apiKey,
  'Content-Type': 'application/json',
  'Accept': 'application/json',
  'User-Agent': USER_AGENT
});

const searchOpenSubtitlesApi = async (apiKey, params) => {
  return withRetry(async () => {
    const res = await axios.get('https://api.opensubtitles.com/api/v1/subtitles', {
      headers: buildHeaders(apiKey),
      timeout: 30000,
      params
    });
    return res.data?.data || [];
  }, { label: 'OpenSubtitles' });
};

const downloadFileById = async (apiKey, fileId) => {
  return withRetry(async () => {
    const downloadRes = await axios.post(
      'https://api.opensubtitles.com/api/v1/download',
      { file_id: fileId },
      { headers: buildHeaders(apiKey), timeout: 30000 }
    );
    if (!downloadRes.data?.link) return null;
    const srtRes = await axios.get(downloadRes.data.link, {
      responseType: 'arraybuffer',
      headers: { 'User-Agent': USER_AGENT },
      timeout: 30000
    });
    return Buffer.from(srtRes.data);
  }, { label: 'OpenSubtitles' });
};

const searchForMovie = async (apiKey, movie, langCode) => {
  let data = [];
  if (movie.tmdb_id) {
    data = await searchOpenSubtitlesApi(apiKey, { tmdb_id: movie.tmdb_id, languages: langCode });
  }
  if ((!data || data.length === 0) && movie.imdb_id) {
    const cleanImdb = String(movie.imdb_id).replace(/^tt/i, '');
    data = await searchOpenSubtitlesApi(apiKey, { imdb_id: cleanImdb, languages: langCode });
  }
  if ((!data || data.length === 0) && movie.title) {
    const params = { query: movie.title, type: 'movie', languages: langCode };
    if (movie.year) params.year = movie.year;
    data = await searchOpenSubtitlesApi(apiKey, params);
    // Guard against remakes when searching by title
    if (movie.year && data.length > 0) {
      const yearFiltered = data.filter(d => {
        const y = d.attributes?.feature_details?.year;
        return !y || Math.abs(Number(y) - Number(movie.year)) <= 1;
      });
      if (yearFiltered.length > 0) data = yearFiltered;
    }
  }
  if (!data || data.length === 0) return [];
  return data.map(mapOpenSubtitlesItem);
};

const searchForEpisode = async (apiKey, show, episode, langCode) => {
  let data = [];
  if (show.tmdb_id) {
    data = await searchOpenSubtitlesApi(apiKey, {
      tmdb_id: show.tmdb_id,
      season_number: episode.season_number,
      episode_number: episode.episode_number,
      languages: langCode
    });
  }
  if ((!data || data.length === 0) && show.imdb_id) {
    const cleanImdb = String(show.imdb_id).replace(/^tt/i, '');
    data = await searchOpenSubtitlesApi(apiKey, {
      parent_imdb_id: cleanImdb,
      season_number: episode.season_number,
      episode_number: episode.episode_number,
      languages: langCode
    });
  }
  if ((!data || data.length === 0) && show.title) {
    data = await searchOpenSubtitlesApi(apiKey, {
      query: show.title,
      type: 'episode',
      season_number: episode.season_number,
      episode_number: episode.episode_number,
      languages: langCode
    });
  }
  if (!data || data.length === 0) return [];

  const targetSeason = Number(episode.season_number);
  const targetEp = Number(episode.episode_number);

  const matching = data.filter(d => {
    const fd = d.attributes?.feature_details;
    if (fd?.season_number && Number(fd.season_number) !== targetSeason) return false;
    if (fd?.episode_number && Number(fd.episode_number) !== targetEp) return false;
    return true;
  });

  return matching.map(item => {
    const mapped = mapOpenSubtitlesItem(item);
    mapped.name = item.attributes.feature_details?.movie_name || show.title;
    return mapped;
  });
};

const downloadForMovie = async (apiKey, movie, langCode) => {
  const items = await searchForMovie(apiKey, movie, langCode);
  const valid = items.filter(d => d.fileId && !d.foreignPartsOnly);
  const candidates = valid.length > 0 ? valid : items.filter(d => d.fileId);
  if (candidates.length === 0) return null;

  const sorted = [...candidates].sort((a, b) => scoreSubtitleCandidate(b, movie) - scoreSubtitleCandidate(a, movie));

  for (const candidate of sorted.slice(0, 3)) {
    try {
      const buf = await downloadFileById(apiKey, candidate.fileId);
      if (buf && buf.length > 0) return buf;
    } catch (err) {
      const msg = err.response?.data?.message || err.message;
      console.warn(`[OpenSubtitles] Download attempt failed for fileId=${candidate.fileId}: ${msg}`);
    }
  }
  return null;
};

const downloadForEpisode = async (apiKey, show, episode, langCode) => {
  const items = await searchForEpisode(apiKey, show, episode, langCode);
  const valid = items.filter(d => d.fileId && !d.foreignPartsOnly);
  const candidates = valid.length > 0 ? valid : items.filter(d => d.fileId);
  if (candidates.length === 0) return null;

  const sorted = [...candidates].sort((a, b) => scoreSubtitleCandidate(b, episode) - scoreSubtitleCandidate(a, episode));

  for (const candidate of sorted.slice(0, 3)) {
    try {
      const buf = await downloadFileById(apiKey, candidate.fileId);
      if (buf && buf.length > 0) return buf;
    } catch (err) {
      const msg = err.response?.data?.message || err.message;
      console.warn(`[OpenSubtitles] Episode download attempt failed for fileId=${candidate.fileId}: ${msg}`);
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
