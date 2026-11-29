const axios = require('axios');
const { CODE_TO_LANG, USER_AGENT } = require('../../../utils/constants');
const { LANGUAGE_NAMES } = require('../../../utils/languages');
const { withRetry, scoreSubtitleCandidate } = require('./shared');

const resolveLangName = (langCode) => {
  const c = String(langCode || 'en').toLowerCase();
  return CODE_TO_LANG[c] || (LANGUAGE_NAMES[c] ? LANGUAGE_NAMES[c].toLowerCase() : 'english');
};

const findMovieEntry = (searchData, movie) => {
  if (!searchData || searchData.length === 0) return null;

  // 1. Prefer exact TMDB ID match if available
  if (movie.tmdb_id) {
    const tmdbMatch = searchData.find(s => s.type === 'movie' && String(s.tmdbId) === String(movie.tmdb_id));
    if (tmdbMatch) return tmdbMatch;
  }

  const movieYear = movie.year || (movie.release_date ? parseInt(movie.release_date.split('-')[0], 10) : null);

  // 2. Enforce year matching when release year is known to avoid remake/sequel collisions
  if (movieYear) {
    const yearMatch = searchData.find(s => s.type === 'movie' && s.releaseYear && Math.abs(Number(s.releaseYear) - Number(movieYear)) <= 1);
    if (yearMatch) return yearMatch;
    // If entries have release years and none match within ±1 year, reject rather than matching wrong remake
    if (searchData.some(s => s.type === 'movie' && s.releaseYear)) {
      return null;
    }
  }

  return searchData.find(s => s.type === 'movie') || null;
};

const findShowSeasonEntry = (searchData, show, episode) => {
  if (!searchData || searchData.length === 0) return null;
  const targetSeason = Number(episode.season_number);

  if (show.tmdb_id) {
    const tmdbMatch = searchData.find(s =>
      (s.type === 'tvseries' || s.type === 'tv') &&
      Number(s.season) === targetSeason &&
      String(s.tmdbId) === String(show.tmdb_id)
    );
    if (tmdbMatch) return tmdbMatch;
  }

  const seasonMatch = searchData.find(s =>
    (s.type === 'tvseries' || s.type === 'tv') &&
    Number(s.season) === targetSeason
  );
  if (seasonMatch) return seasonMatch;

  return null;
};

const filterSubsForEpisode = (subtitles, episode) => {
  if (!Array.isArray(subtitles)) return [];
  const targetEp = Number(episode.episode_number);
  const targetSeason = Number(episode.season_number);
  const seRegex = new RegExp(`\\bs0?${targetSeason}[._\\s-]*e0?${targetEp}\\b`, 'i');
  const epRegex = new RegExp(`\\be0?${targetEp}\\b|\\bepisode[._\\s-]*0?${targetEp}\\b`, 'i');

  const isDifferentEp = (text) => {
    const m = text.match(/\b(?:s\d{1,2})?[._\\s-]*e(\d{1,3})\b/i) || text.match(/\bepisode[._\\s-]*(\d{1,3})\b/i);
    if (m && Number(m[1]) !== targetEp) return true;
    return false;
  };

  return subtitles.filter(item => {
    if (item.episode !== undefined && item.episode !== null && Number(item.episode) === targetEp) return true;

    const releases = Array.isArray(item.releaseInfo) ? item.releaseInfo.join(' ') : String(item.releaseInfo || '');
    const link = item.link || '';
    const combined = `${releases} ${link}`;

    if (isDifferentEp(combined)) return false;
    if (seRegex.test(combined) || epRegex.test(combined)) return true;
    if (/\b(?:s\d{1,2}|season[._\\s-]*\d{1,2})\b/i.test(combined)) return true;

    return false;
  });
};

const mapSubsourceItem = (item, langCode) => ({
  id: item.subtitleId || item.id,
  name: langCode,
  language: langCode,
  release: Array.isArray(item.releaseInfo) ? item.releaseInfo[0] || '' : (item.releaseInfo || ''),
  downloads: item.downloads || 0,
  rating: item.rating?.total || item.rating || 0,
  fps: item.framerate || null,
  format: 'srt',
  uploadDate: item.createdAt ? new Date(item.createdAt).toLocaleDateString() : null,
  uploader: item.contributors?.[0]?.displayname || null,
  hearingImpaired: item.hearingImpaired || false,
  url: item.link ? `https://subsource.net${item.link}` : null,
  subId: item.subtitleId
});

const searchSubsourceMovies = async (apiKey, query) => {
  return withRetry(async () => {
    const res = await axios.get('https://api.subsource.net/api/v1/movies/search', {
      params: { api_key: apiKey, searchType: 'text', q: query },
      headers: { 'User-Agent': USER_AGENT },
      timeout: 30000
    });
    return res.data?.data || [];
  }, { label: 'SubSource' });
};

const fetchSubsourceSubtitles = async (apiKey, movieId, langName) => {
  return withRetry(async () => {
    const res = await axios.get('https://api.subsource.net/api/v1/subtitles', {
      params: { api_key: apiKey, movieId, language: langName, limit: 30 },
      headers: { 'User-Agent': USER_AGENT },
      timeout: 30000
    });
    return res.data?.data || [];
  }, { label: 'SubSource' });
};

const downloadSubsourceById = async (apiKey, subId) => {
  return withRetry(async () => {
    const dlRes = await axios.get(`https://api.subsource.net/api/v1/subtitles/${subId}/download`, {
      params: { api_key: apiKey },
      headers: { 'User-Agent': USER_AGENT },
      responseType: 'arraybuffer',
      timeout: 30000
    });
    return Buffer.from(dlRes.data);
  }, { label: 'SubSource' });
};

const searchForMovie = async (apiKey, movie, langCode) => {
  const searchData = await searchSubsourceMovies(apiKey, movie.title);
  if (!searchData || searchData.length === 0) return [];
  const movieEntry = findMovieEntry(searchData, movie);
  if (!movieEntry) return [];

  const subs = await fetchSubsourceSubtitles(apiKey, movieEntry.movieId, resolveLangName(langCode));
  return subs.map(item => mapSubsourceItem(item, langCode));
};

const searchForEpisode = async (apiKey, show, episode, langCode) => {
  const searchData = await searchSubsourceMovies(apiKey, show.title);
  if (!searchData || searchData.length === 0) return [];
  const showEntry = findShowSeasonEntry(searchData, show, episode);
  if (!showEntry) return [];

  const subs = await fetchSubsourceSubtitles(apiKey, showEntry.movieId, resolveLangName(langCode));
  const matched = filterSubsForEpisode(subs, episode);
  return matched.map(item => mapSubsourceItem(item, langCode));
};

const downloadForMovie = async (apiKey, movie, langCode) => {
  const results = await searchForMovie(apiKey, movie, langCode);
  if (!results || results.length === 0) return null;

  const sorted = [...results].sort((a, b) => scoreSubtitleCandidate(b, movie) - scoreSubtitleCandidate(a, movie));
  for (const candidate of sorted.slice(0, 3)) {
    if (!candidate.subId) continue;
    try {
      const buf = await downloadSubsourceById(apiKey, candidate.subId);
      if (buf && buf.length > 0) return buf;
    } catch (err) {
      console.warn(`[SubSource] Movie download failed for subId=${candidate.subId}: ${err.message}`);
    }
  }
  return null;
};

const downloadForEpisode = async (apiKey, show, episode, langCode) => {
  const results = await searchForEpisode(apiKey, show, episode, langCode);
  if (!results || results.length === 0) return null;

  const sorted = [...results].sort((a, b) => scoreSubtitleCandidate(b, episode) - scoreSubtitleCandidate(a, episode));
  for (const candidate of sorted.slice(0, 3)) {
    if (!candidate.subId) continue;
    try {
      const buf = await downloadSubsourceById(apiKey, candidate.subId);
      if (buf && buf.length > 0) return buf;
    } catch (err) {
      console.warn(`[SubSource] Episode download failed for subId=${candidate.subId}: ${err.message}`);
    }
  }
  return null;
};

module.exports = {
  downloadForMovie,
  downloadForEpisode,
  searchForMovie,
  searchForEpisode,
  findMovieEntry,
  findShowSeasonEntry,
  filterSubsForEpisode
};
