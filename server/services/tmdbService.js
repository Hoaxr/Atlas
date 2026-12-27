const axios = require('axios');
const { getSetting } = require('../utils/settings');
const { safeLogValue } = require('../utils/safeLog');
const { normalizeMediaTitle } = require('../utils/mediaParsing');

// Cached via utils/settings (30s TTL) instead of hitting the settings table per call
const getTmdbApiKey = () => getSetting('tmdbApiKey');

const memoryCache = new Map();
const CACHE_TTL = 1000 * 60 * 60; // 1 hour
const MAX_MEMORY_CACHE = 500;

const pruneMemoryCache = () => {
  if (memoryCache.size <= MAX_MEMORY_CACHE) return;
  const now = Date.now();
  // Drop expired entries first
  for (const [key, entry] of memoryCache) {
    if (now - entry.timestamp >= CACHE_TTL) memoryCache.delete(key);
  }
  // Then evict oldest until under limit
  const entries = [...memoryCache.entries()].sort((a, b) => a[1].timestamp - b[1].timestamp);
  for (let i = 0; i < entries.length && memoryCache.size > MAX_MEMORY_CACHE; i++) {
    memoryCache.delete(entries[i][0]);
  }
};

const withCache = async (key, fetcher) => {
  const cached = memoryCache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) return cached.data;
  const data = await fetcher();
  if (data) {
    memoryCache.set(key, { data, timestamp: Date.now() });
    pruneMemoryCache();
  }
  return data;
};

const tmdbApi = axios.create({
  baseURL: 'https://api.themoviedb.org/3',
  timeout: 15000
});

tmdbApi.interceptors.request.use((config) => {
  const apiKey = getTmdbApiKey();
  if (!apiKey) {
    throw new Error('TMDB API Key is not configured. Please set it in Settings.');
  }
  config.params = config.params || {};
  config.params.api_key = apiKey;
  if (config.params.language === undefined) {
    config.params.language = 'en-US';
  }
  return config;
});

const normalizeTmdbObjectTitles = (obj) => {
  if (!obj || typeof obj !== 'object') return;
  if (typeof obj.title === 'string') obj.title = normalizeMediaTitle(obj.title);
  if (typeof obj.name === 'string') obj.name = normalizeMediaTitle(obj.name);
};

tmdbApi.interceptors.response.use((response) => {
  const data = response?.data;
  if (data && typeof data === 'object') {
    normalizeTmdbObjectTitles(data);
    if (Array.isArray(data.results)) data.results.forEach(normalizeTmdbObjectTitles);
    if (Array.isArray(data.similar?.results)) data.similar.results.forEach(normalizeTmdbObjectTitles);
    if (Array.isArray(data.episodes)) data.episodes.forEach(normalizeTmdbObjectTitles);
    if (Array.isArray(data.seasons)) data.seasons.forEach(normalizeTmdbObjectTitles);
    normalizeTmdbObjectTitles(data.last_episode_to_air);
    normalizeTmdbObjectTitles(data.next_episode_to_air);
  }
  return response;
});

const searchMovies = async (query) => {
  try {
    const trimmedQuery = query.trim();
    
    let isImdb = false;
    let isTmdb = false;
    let explicitId = trimmedQuery;
    
    if (trimmedQuery.startsWith('imdb:')) {
      isImdb = true;
      explicitId = trimmedQuery.replace('imdb:', '').trim();
    } else if (trimmedQuery.startsWith('tmdb:')) {
      isTmdb = true;
      explicitId = trimmedQuery.replace('tmdb:', '').trim();
    } else if (/^tt\d+$/i.test(trimmedQuery)) {
      isImdb = true;
    } else if (/^\d+$/.test(trimmedQuery)) {
      // It's all digits, we can treat it as a TMDB ID but we fallback to search just in case
      // For explicit ID parsing, we will let it fall down or we can just try it here.
    }
    
    if (isImdb) {
      const response = await tmdbApi.get(`/find/${explicitId}`, {
        params: { external_source: 'imdb_id' }
      });
      const movies = response.data.movie_results || [];
      const shows = response.data.tv_results || [];
      movies.forEach(m => m.media_type = 'movie');
      shows.forEach(s => s.media_type = 'tv');
      return [...movies, ...shows];
    }
    
    // Try ID lookup
    let idResult = null;
    if (isTmdb || /^\d+$/.test(trimmedQuery)) {
      const searchId = isTmdb ? explicitId : trimmedQuery;
      try {
        const responseMovie = await tmdbApi.get(`/movie/${searchId}`).catch(() => null);
        if (responseMovie && responseMovie.data) {
          responseMovie.data.media_type = 'movie';
          idResult = responseMovie.data;
        }
      } catch {
        // Ignore
      }
      // If explicit tmdb: prefix was used, return just the ID result (or empty if not found)
      if (isTmdb) {
        return idResult ? [idResult] : [];
      }
    }

    // Also run a text search for plain numbers — this ensures searching "300" (the title)
    // doesn't get short-circuited by the ID lookup returning a different movie
    const response = await tmdbApi.get('/search/movie', {
      params: { query: trimmedQuery, include_adult: false, page: 1 }
    });
    const textResults = response.data.results || [];

    // If we found an exact ID match, prepend it (avoid duplicate if it's already in text results)
    if (idResult) {
      const isDuplicate = textResults.some(r => r.id === idResult.id);
      if (!isDuplicate) {
        textResults.unshift(idResult);
      }
    }

    return textResults;
  } catch (error) {
    if (error.response) {
      throw new Error(`TMDB Error: ${error.response.data.status_message}`, { cause: error });
    }
    throw error;
  }
};

const searchShows = async (query, firstAirDateYear = null) => {
  try {
    const trimmedQuery = query.trim();
    
    let isImdb = false;
    let isTmdb = false;
    let explicitId = trimmedQuery;
    
    if (trimmedQuery.startsWith('imdb:')) {
      isImdb = true;
      explicitId = trimmedQuery.replace('imdb:', '').trim();
    } else if (trimmedQuery.startsWith('tmdb:')) {
      isTmdb = true;
      explicitId = trimmedQuery.replace('tmdb:', '').trim();
    } else if (/^tt\d+$/i.test(trimmedQuery)) {
      isImdb = true;
    } else if (/^\d+$/.test(trimmedQuery)) {
      // It's all digits, we can treat it as a TMDB ID but we fallback to search just in case
    }
    
    if (isImdb) {
      const response = await tmdbApi.get(`/find/${explicitId}`, {
        params: { external_source: 'imdb_id' }
      });
      const movies = response.data.movie_results || [];
      const shows = response.data.tv_results || [];
      movies.forEach(m => m.media_type = 'movie');
      shows.forEach(s => s.media_type = 'tv');
      return [...shows, ...movies]; // prioritize shows in the list
    }
    
    // Try ID lookup
    let idResult = null;
    if (isTmdb || /^\d+$/.test(trimmedQuery)) {
      const searchId = isTmdb ? explicitId : trimmedQuery;
      try {
        const responseShow = await tmdbApi.get(`/tv/${searchId}`).catch(() => null);
        if (responseShow && responseShow.data) {
          responseShow.data.media_type = 'tv';
          idResult = responseShow.data;
        }
      } catch {
        // Ignore
      }
      // If explicit tmdb: prefix was used, return just the ID result (or empty if not found)
      if (isTmdb) {
        return idResult ? [idResult] : [];
      }
    }

    // Also run a text search for plain numbers
    const params = { query: trimmedQuery, page: 1 };
    if (firstAirDateYear) {
      params.first_air_date_year = firstAirDateYear;
    }
    const response = await tmdbApi.get('/search/tv', { params });
    let textResults = response.data.results || [];

    // If year filter yielded 0 results, fallback to search without year
    if (textResults.length === 0 && firstAirDateYear) {
      const fallbackResponse = await tmdbApi.get('/search/tv', {
        params: { query: trimmedQuery, page: 1 }
      });
      textResults = fallbackResponse.data.results || [];
    }

    // Prepend exact ID match if found and not already in results
    if (idResult) {
      const isDuplicate = textResults.some(r => r.id === idResult.id);
      if (!isDuplicate) {
        textResults.unshift(idResult);
      }
    }

    return textResults;
  } catch (error) {
    if (error.response) {
      throw new Error(`TMDB Error: ${error.response.data.status_message}`, { cause: error });
    }
    throw error;
  }
};

const searchMulti = async (query) => {
  try {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return [];

    const response = await tmdbApi.get('/search/multi', {
      params: { query: trimmedQuery, page: 1, include_adult: false }
    });
    
    // Filter out people, only return movies and tv shows
    return (response.data.results || []).filter(item => item.media_type === 'movie' || item.media_type === 'tv');
  } catch (error) {
    if (error.response) {
      throw new Error(`TMDB Error: ${error.response.data.status_message}`, { cause: error });
    }
    throw error;
  }
};

const getMovieById = async (id) => {
  return withCache(`movie_${id}`, async () => {
    try {
      const response = await tmdbApi.get(`/movie/${id}`, { params: { append_to_response: 'videos,credits,similar,release_dates' } });
      return response.data;
    } catch (error) {
      if (error.response?.status === 404) return null;
      throw error;
    }
  });
};

const getShowById = async (id) => {
  return withCache(`show_${id}`, async () => {
    try {
      const response = await tmdbApi.get(`/tv/${id}`, { params: { append_to_response: 'videos,credits,aggregate_credits,external_ids' } });
      return response.data;
    } catch (error) {
      if (error.response?.status === 404) return null;
      throw error;
    }
  });
};

const getSeasonById = async (showId, seasonNumber) => {
  try {
    const response = await tmdbApi.get(`/tv/${showId}/season/${seasonNumber}`);
    return response.data;
  } catch (error) {
    if (error.response?.status === 404) return null;
    throw error;
  }
};

const getShowSeasons = async (tmdbId) => {
  if (!getTmdbApiKey()) return [];
  try {
    const res = await tmdbApi.get(`/tv/${encodeURIComponent(tmdbId)}`);
    return res.data?.seasons || [];
  } catch (err) {
    console.error('Failed to fetch show seasons', err.message);
    return [];
  }
};

const getSeasonEpisodes = async (tmdbId, seasonNumber) => {
  if (!getTmdbApiKey()) return [];
  try {
    const res = await tmdbApi.get(`/tv/${encodeURIComponent(tmdbId)}/season/${encodeURIComponent(seasonNumber)}`);
    return res.data?.episodes || [];
  } catch (err) {
    console.error(`Failed to fetch episodes for season ${seasonNumber}`, err.message);
    return [];
  }
};

const getTrendingMovies = async () => {
  return withCache('trending_movies', async () => {
    try {
      const response = await tmdbApi.get('/trending/movie/day');
      return response.data.results.map(r => ({ ...r, media_type: 'movie' }));
    } catch (error) {
      console.error('TMDB Trending Movies Error:', error.message);
      return [];
    }
  });
};

const getTrendingShows = async () => {
  return withCache('trending_shows', async () => {
    try {
      const response = await tmdbApi.get('/trending/tv/day');
      return response.data.results.map(r => ({ ...r, media_type: 'tv' }));
    } catch (error) {
      console.error('TMDB Trending Shows Error:', error.message);
      return [];
    }
  });
};

const getRecentMovies = async () => {
  return withCache('recent_movies', async () => {
    try {
      const response = await tmdbApi.get('/movie/now_playing');
      return response.data.results.map(r => ({ ...r, media_type: 'movie' }));
    } catch (error) {
      console.error('TMDB Recent Movies Error:', error.message);
      return [];
    }
  });
};

/**
 * Get the earliest digital (4) or physical (5) release date for a movie.
 * Falls back to theatrical release_date if no digital/physical date found.
 */
const getMovieReleaseDates = async (tmdbId) => {
  try {
    const res = await tmdbApi.get(`/movie/${tmdbId}/release_dates`);
    const results = res.data.results || [];
    let digitalDate = null;
    let physicalDate = null;

    for (const country of results) {
      for (const rd of country.release_dates || []) {
        // Type 4 = Digital, Type 5 = Physical
        if (rd.type === 4 && rd.release_date) {
          if (!digitalDate || rd.release_date < digitalDate) digitalDate = rd.release_date;
        }
        if (rd.type === 5 && rd.release_date) {
          if (!physicalDate || rd.release_date < physicalDate) physicalDate = rd.release_date;
        }
      }
    }

    // Return earliest of digital or physical, or null if neither found
    if (digitalDate && physicalDate) return digitalDate < physicalDate ? digitalDate : physicalDate;
    if (digitalDate) return digitalDate;
    if (physicalDate) return physicalDate;
    return null;
  } catch (err) {
    console.error('%s', safeLogValue(`[TMDB] Failed to fetch release dates for movie ${tmdbId}: ${err.message}`).replace(/\n|\r/g, ''));
    return null;
  }
};

/**
 * Fetch and deduplicate multiple TMDB list pages so client-side library filtering
 * still leaves plenty of items on wide displays.
 */
const fetchPagedTmdbResults = async (endpoint, pages = [1, 2]) => {
  const responses = await Promise.allSettled(
    pages.map((page) => tmdbApi.get(endpoint, { params: { page } }))
  );
  const seenIds = new Set();
  const combined = [];
  for (const res of responses) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value?.data?.results || []) {
      if (item?.id && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        combined.push(item);
      }
    }
  }
  return combined;
};

const getUpcomingMovies = async () => {
  return withCache('upcoming_movies', async () => {
    try {
      const results = await fetchPagedTmdbResults('/movie/upcoming', [1, 2]);
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 180);
      const cutoffStr = cutoff.toISOString().split('T')[0];

      // Exclude old re-releases / catalog entries whose original release_date is >6 months old
      const movies = results
        .filter(r => !r.release_date || r.release_date >= cutoffStr)
        .slice(0, 30)
        .map(r => ({ ...r, media_type: 'movie' }));
      const enriched = await Promise.all(movies.map(async m => {
        try {
          const digital = await getMovieReleaseDates(m.id);
          let estimated = digital ? digital.split('T')[0] : null;
          if (!estimated && m.release_date) {
            const parts = m.release_date.split('-').map(Number);
            if (parts.length === 3 && !parts.some(isNaN)) {
              const d = new Date(parts[0], parts[1] - 1, parts[2]);
              d.setDate(d.getDate() + 45); // standard ~45-day theatrical window
              const y = d.getFullYear();
              const mo = String(d.getMonth() + 1).padStart(2, '0');
              const da = String(d.getDate()).padStart(2, '0');
              estimated = `${y}-${mo}-${da}`;
            }
          }
          return {
            ...m,
            digital_release_date: digital ? digital.split('T')[0] : null,
            estimated_download_date: estimated
          };
        } catch {
          return m;
        }
      }));
      return enriched;
    } catch (error) {
      console.error('TMDB Upcoming Movies Error:', error.message);
      return [];
    }
  });
};

const getUpcomingShows = async () => {
  return withCache('upcoming_shows', async () => {
    try {
      const results = await fetchPagedTmdbResults('/tv/on_the_air', [1, 2]);
      return results.slice(0, 30).map(r => ({ 
        ...r, 
        media_type: 'tv',
        estimated_download_date: r.first_air_date || null
      }));
    } catch (error) {
      console.error('TMDB Upcoming Shows Error:', error.message);
      return [];
    }
  });
};

const getRecentShows = async () => {
  return withCache('recent_shows', async () => {
    try {
      const response = await tmdbApi.get('/tv/on_the_air');
      return response.data.results.map(r => ({ ...r, media_type: 'tv' }));
    } catch (error) {
      console.error('TMDB Recent Shows Error:', error.message);
      return [];
    }
  });
};

const getRecommendations = async (type, libraryIds, excludeIds = []) => {
  if (!libraryIds || libraryIds.length === 0) return [];
  // Pick up to 6 random IDs to seed recommendations so filtering watched/library items leaves plenty of results
  const shuffled = [...libraryIds].sort(() => 0.5 - Math.random());
  const seedIds = shuffled.slice(0, 6);
  
  const results = [];
  const seenIds = new Set([...libraryIds, ...excludeIds].map(Number));

  await Promise.all(seedIds.map(async (id) => {
    try {
      const cacheKey = `recs_${type}_${id}`;
      const data = await withCache(cacheKey, async () => {
        const endpoint = type === 'movie' ? `/movie/${id}/recommendations` : `/tv/${id}/recommendations`;
        const response = await tmdbApi.get(endpoint);
        return response.data;
      });
      const items = data.results || [];
      for (const item of items) {
        if (!seenIds.has(Number(item.id))) {
          item.media_type = type;
          results.push(item);
          seenIds.add(Number(item.id));
        }
      }
    } catch (e) {
      console.error(`Failed to get recommendations for ${type} ${id}:`, e.message);
    }
  }));

  // Sort by popularity and return top 30
  results.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  return results.slice(0, 30);
};

const getRecommendationsForMovies = (libraryIds, excludeIds) => getRecommendations('movie', libraryIds, excludeIds);
const getRecommendationsForShows = (libraryIds, excludeIds) => getRecommendations('tv', libraryIds, excludeIds);

const getPersonById = async (personId) => {
  try {
    const response = await tmdbApi.get(`/person/${personId}`, {
      params: { append_to_response: 'combined_credits' }
    });
    return response.data;
  } catch (err) {
    console.error('%s', safeLogValue(`[TMDB] Failed to fetch person ${personId}: ${err.message}`).replace(/\n|\r/g, ''));
    return null;
  }
};



module.exports = {
  searchMovies,
  searchShows,
  searchMulti,
  getMovieById,
  getShowById,
  getSeasonById,
  getShowSeasons,
  getSeasonEpisodes,
  getTrendingMovies,
  getTrendingShows,
  getRecentMovies,
  getUpcomingMovies,
  getUpcomingShows,
  getRecentShows,
  getRecommendationsForMovies,
  getRecommendationsForShows,
  getPersonById,
  getMovieReleaseDates,
};
