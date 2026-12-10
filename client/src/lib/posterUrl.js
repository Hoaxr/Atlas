import { withServerUrl } from './serverUrl';

// Keep in sync with MUSIC_IMAGE_VERSION in server/routes/library/music.js.
// Bumping this changes the image URL so browsers drop any previously cached art/placeholder.
const MUSIC_IMAGE_VERSION = '2';

/**
 * posterUrl — returns the URL for a cached poster served by Atlas.
 *
 * Usage:
 *   posterUrl('movies', item.tmdb_id)   → /api/images/movies/12345/poster
 *   posterUrl('shows',  item.tmdb_id)   → /api/images/shows/67890/poster
 *
 * Falls back to a TMDB CDN URL for items that only carry a raw tmdb path
 * (e.g. search results from the Discover page that are not yet in the library).
 *
 * @param {'movies'|'shows'} type
 * @param {number|string|null} tmdbId    Internal TMDB id stored in the DB
 * @param {string|null}        [tmdbPath] Raw TMDB poster_path fallback (e.g. "/abc.jpg")
 * @param {string}             [size]     TMDB size for the fallback URL (default 'w500')
 */
export const posterUrl = (type, tmdbId, tmdbPath = null, size = 'w500') => {
  if (tmdbId) {
    const query = (tmdbPath && typeof tmdbPath === 'string' && tmdbPath.startsWith('/'))
      ? `?path=${encodeURIComponent(tmdbPath)}`
      : '';
    return withServerUrl(`/api/images/${type}/${tmdbId}/poster${query}`);
  }
  // Fallback for items not yet in the library (search results, discover)
  if (tmdbPath) {
    return tmdbPath.startsWith('http') ? tmdbPath : `https://image.tmdb.org/t/p/${size}${tmdbPath}`;
  }
  return null;
};

/**
 * backdropUrl — returns the URL for a cached backdrop served by Atlas.
 *
 * Usage:
 *   backdropUrl('movies', item.tmdb_id, item.backdrop_path)
 *   backdropUrl('shows',  item.tmdb_id, item.backdrop_path)
 *
 * Falls back to TMDB CDN if no tmdbId is present.
 *
 * @param {'movies'|'shows'} type
 * @param {number|string|null} tmdbId
 * @param {string|null}        [tmdbPath]
 * @param {string}             [size]
 */
export const backdropUrl = (type, tmdbId, tmdbPath = null, size = 'w780') => {
  if (tmdbId) {
    const query = tmdbPath ? `?path=${encodeURIComponent(tmdbPath)}` : '';
    return withServerUrl(`/api/images/${type}/${tmdbId}/backdrop${query}`);
  }
  if (tmdbPath) {
    return `https://image.tmdb.org/t/p/${size}${tmdbPath}`;
  }
  return null;
};

/**
 * Convenience: build a TMDB CDN URL directly (for people/backdrops that are
 * never stored locally — cast profile pics, backdrop hero images, etc.)
 */
export const tmdbImgUrl = (tmdbPath, size = 'w500') =>
  tmdbPath ? `https://image.tmdb.org/t/p/${size}${tmdbPath}` : null;

/**
 * albumCoverUrl — URL for a music album's cover served by Atlas.
 * Accepts album object, numeric id, or MBID string.
 *
 * @param {object|number|string|null} albumOrIdOrMbid
 * @returns {string|null}
 */
export const albumCoverUrl = (albumOrIdOrMbid) => {
  if (!albumOrIdOrMbid) return null;
  const key = typeof albumOrIdOrMbid === 'object'
    ? (albumOrIdOrMbid.id || albumOrIdOrMbid.mbid)
    : albumOrIdOrMbid;
  if (!key) return null;
  return withServerUrl(`/api/library/music/albums/${key}/cover?v=${MUSIC_IMAGE_VERSION}`);
};

/**
 * artistImageUrl — URL for a music artist's image served by Atlas.
 * Accepts artist object, numeric id, or MBID string.
 *
 * @param {object|number|string|null} artistOrIdOrMbid
 * @returns {string|null}
 */
export const artistImageUrl = (artistOrIdOrMbid) => {
  if (!artistOrIdOrMbid) return null;
  const key = typeof artistOrIdOrMbid === 'object'
    ? (artistOrIdOrMbid.id || artistOrIdOrMbid.mbid)
    : artistOrIdOrMbid;
  if (!key) return null;
  return withServerUrl(`/api/library/music/artists/${key}/image?v=${MUSIC_IMAGE_VERSION}`);
};

/**
 * trackStreamUrl — streaming audio URL for a downloaded music track.
 * @param {number|string|null} trackId
 * @returns {string|null}
 */
export const trackStreamUrl = (trackId) => {
  if (!trackId) return null;
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('atlas_token') : null;
  return withServerUrl(token
    ? `/api/library/music/tracks/${trackId}/stream?token=${encodeURIComponent(token)}`
    : `/api/library/music/tracks/${trackId}/stream`);
};

export const bookCoverUrl = (bookOrId) => {
  if (!bookOrId) return null;
  if (typeof bookOrId === 'object') {
    if (bookOrId.id) return withServerUrl(`/api/library/books/${bookOrId.id}/cover`);
    return withServerUrl(bookOrId.cover_url || null);
  }
  return withServerUrl(`/api/library/books/${bookOrId}/cover`);
};

export const bookAuthorImageUrl = (authorOrId) => {
  if (!authorOrId) return null;
  if (typeof authorOrId === 'object') {
    if (authorOrId.id) return withServerUrl(`/api/library/books/authors/${authorOrId.id}/image`);
    return withServerUrl(authorOrId.image_url || null);
  }
  return withServerUrl(`/api/library/books/authors/${authorOrId}/image`);
};

export const bookFileStreamUrl = (fileId, download = false) => {
  if (!fileId) return null;
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('atlas_token') : null;
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (download) params.set('download', '1');
  const qs = params.toString();
  return withServerUrl(qs ? `/api/library/books/files/${fileId}/stream?${qs}` : `/api/library/books/files/${fileId}/stream`);
};

