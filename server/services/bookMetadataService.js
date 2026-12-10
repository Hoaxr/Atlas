/**
 * bookMetadataService.js
 * Keyless metadata provider backed by Open Library (works, authors, ISBNs, covers).
 * Docs: https://openlibrary.org/developers/api
 */

const axios = require('axios');
const { safeLogValue } = require('../utils/safeLog');

const OL_BASE = 'https://openlibrary.org';
const OL_COVERS = 'https://covers.openlibrary.org';
const USER_AGENT = 'AtlasMediaManager/1.0 (https://github.com/Hoaxr/Atlas)';

const cache = new Map();
const CACHE_TTL = 1000 * 60 * 60; // 1 hour
const MAX_CACHE = 500;

const getCached = (key) => {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts >= CACHE_TTL) {
    cache.delete(key);
    return null;
  }
  return entry.data;
};

const setCached = (key, data) => {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, { data, ts: Date.now() });
};

const olGet = async (endpoint, params = {}) => {
  const res = await axios.get(`${OL_BASE}${endpoint}`, {
    params,
    timeout: 15000,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    },
  });
  return res.data;
};

const normalizeOlid = (keyOrId) => {
  if (!keyOrId) return null;
  return String(keyOrId).replace(/^\/(authors|works|books)\//i, '').trim();
};

const coverFromId = (coverId, size = 'L') =>
  coverId ? `${OL_COVERS}/b/id/${coverId}-${size}.jpg` : null;

const authorImageFromId = (olidOrPhotoId, size = 'L') => {
  if (!olidOrPhotoId) return null;
  if (/^\d+$/.test(String(olidOrPhotoId))) {
    return `${OL_COVERS}/a/id/${olidOrPhotoId}-${size}.jpg`;
  }
  const clean = normalizeOlid(olidOrPhotoId);
  return clean ? `${OL_COVERS}/a/olid/${clean}-${size}.jpg` : null;
};

const extractDescription = (raw) => {
  if (!raw) return null;
  if (typeof raw === 'string') return raw.trim() || null;
  if (typeof raw === 'object' && typeof raw.value === 'string') return raw.value.trim() || null;
  return null;
};

/**
 * Search authors on Open Library.
 */
const searchAuthors = async (query, limit = 15) => {
  const q = (query || '').trim();
  if (!q) return [];
  const cacheKey = `authors:${q.toLowerCase()}:${limit}`;
  const hit = getCached(cacheKey);
  if (hit) return hit;

  try {
    const data = await olGet('/search/authors.json', { q, limit });
    const docs = Array.isArray(data?.docs) ? data.docs : [];
    const results = docs.map((a) => {
      const olid = normalizeOlid(a.key);
      return {
        olid,
        name: a.name,
        top_work: a.top_work || null,
        work_count: a.work_count || 0,
        top_subjects: Array.isArray(a.top_subjects) ? a.top_subjects.slice(0, 5) : [],
        image_url: authorImageFromId(olid, 'L'),
      };
    }).filter((a) => a.olid && a.name);

    setCached(cacheKey, results);
    return results;
  } catch (err) {
    console.error('[BookMetadata] searchAuthors failed:', err.message);
    return [];
  }
};

/**
 * Search books (works) on Open Library.
 */
const searchBooks = async (query, limit = 20) => {
  const q = (query || '').trim();
  if (!q) return [];
  const cacheKey = `books:${q.toLowerCase()}:${limit}`;
  const hit = getCached(cacheKey);
  if (hit) return hit;

  try {
    const [data, gbRes] = await Promise.all([
      olGet('/search.json', {
        q,
        limit,
        fields: 'key,title,author_name,author_key,first_publish_year,cover_i,cover_edition_key,isbn,number_of_pages_median,subject',
      }),
      axios.get('https://www.googleapis.com/books/v1/volumes', {
        params: { q, maxResults: 12 },
        timeout: 3500,
      }).catch(() => null),
    ]);

    const gbItems = Array.isArray(gbRes?.data?.items) ? gbRes.data.items : [];
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const findGbCover = (title, author) => {
      const nt = norm(title);
      const na = norm(author);
      const match = gbItems.find((it) => {
        const vi = it.volumeInfo || {};
        const vt = norm(vi.title);
        const va = norm((vi.authors || []).join(' '));
        return vt && nt && (vt === nt || vt.includes(nt) || nt.includes(vt)) && (!na || !va || va.includes(na) || na.includes(va));
      });
      const rawThumb = match?.volumeInfo?.imageLinks?.thumbnail || match?.volumeInfo?.imageLinks?.smallThumbnail || null;
      return rawThumb ? rawThumb.replace(/^http:\/\//i, 'https://') : null;
    };

    const docs = Array.isArray(data?.docs) ? data.docs : [];
    const results = docs.map((d) => {
      const olid = normalizeOlid(d.key);
      const authorOlid = Array.isArray(d.author_key) ? normalizeOlid(d.author_key[0]) : null;
      const authorName = Array.isArray(d.author_name) ? d.author_name[0] : (d.author_name || 'Unknown Author');
      const isbns = Array.isArray(d.isbn) ? d.isbn : [];
      const isbn13 = isbns.find((i) => String(i).length === 13) || null;
      const isbn10 = isbns.find((i) => String(i).length === 10) || null;
      const editionUrl = d.cover_edition_key ? `${OL_COVERS}/b/olid/${d.cover_edition_key}-L.jpg?default=false` : null;
      const isbnUrl = (isbn13 || isbn10) ? `${OL_COVERS}/b/isbn/${isbn13 || isbn10}-L.jpg?default=false` : null;
      const gbCover = !d.cover_i ? findGbCover(d.title, authorName) : null;
      const primaryCover = coverFromId(d.cover_i, 'L') || gbCover || editionUrl || isbnUrl;
      const fallbackCovers = [gbCover, editionUrl, isbnUrl].filter((u) => u && u !== primaryCover);

      return {
        olid,
        title: d.title,
        author_name: authorName,
        author_olid: authorOlid,
        release_year: d.first_publish_year || null,
        cover_url: primaryCover,
        fallback_covers: fallbackCovers,
        isbn_13: isbn13,
        isbn_10: isbn10,
        page_count: d.number_of_pages_median || null,
        genres: Array.isArray(d.subject) ? d.subject.slice(0, 6) : [],
      };
    }).filter((b) => b.olid && b.title);

    setCached(cacheKey, results);
    return results;
  } catch (err) {
    console.error('[BookMetadata] searchBooks failed:', err.message);
    return [];
  }
};

/**
 * Fetch full author details from Open Library.
 */
const getAuthor = async (olid) => {
  const clean = normalizeOlid(olid);
  if (!clean) return null;
  const cacheKey = `author:${clean}`;
  const hit = getCached(cacheKey);
  if (hit) return hit;

  try {
    const data = await olGet(`/authors/${clean}.json`);
    const photoId = Array.isArray(data.photos) && data.photos.length > 0 ? data.photos[0] : null;
    const author = {
      olid: clean,
      name: data.name || data.personal_name || 'Unknown Author',
      bio: extractDescription(data.bio),
      image_url: photoId ? authorImageFromId(photoId, 'L') : authorImageFromId(clean, 'L'),
    };
    setCached(cacheKey, author);
    return author;
  } catch (err) {
    console.error('%s', safeLogValue(`[BookMetadata] getAuthor(${clean}) failed: ${err.message}`).replace(/\n|\r/g, ''));
    return null;
  }
};

/**
 * Fetch an author's works from Open Library.
 */
const getAuthorWorks = async (olid, limit = 50) => {
  const clean = normalizeOlid(olid);
  if (!clean) return [];
  const cacheKey = `author_works:${clean}:${limit}`;
  const hit = getCached(cacheKey);
  if (hit) return hit;

  try {
    const data = await olGet(`/authors/${clean}/works.json`, { limit });
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    const works = entries.map((w) => {
      const workOlid = normalizeOlid(w.key);
      const coverId = Array.isArray(w.covers) ? w.covers.find((c) => c > 0) : null;
      let year = null;
      if (w.first_publish_date) {
        const m = String(w.first_publish_date).match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
        if (m) year = parseInt(m[1], 10);
      }
      return {
        olid: workOlid,
        title: w.title,
        release_year: year,
        overview: extractDescription(w.description),
        cover_url: coverFromId(coverId, 'L'),
        genres: Array.isArray(w.subjects) ? w.subjects.slice(0, 6) : [],
      };
    }).filter((w) => w.olid && w.title);

    setCached(cacheKey, works);
    return works;
  } catch (err) {
    console.error('%s', safeLogValue(`[BookMetadata] getAuthorWorks(${clean}) failed: ${err.message}`).replace(/\n|\r/g, ''));
    return [];
  }
};

/**
 * Fetch work details + first edition ISBNs if available.
 */
const getWork = async (olid) => {
  const clean = normalizeOlid(olid);
  if (!clean) return null;
  const cacheKey = `work:${clean}`;
  const hit = getCached(cacheKey);
  if (hit) return hit;

  try {
    const w = await olGet(`/works/${clean}.json`);
    const coverId = Array.isArray(w.covers) ? w.covers.find((c) => c > 0) : null;
    const authorOlid = Array.isArray(w.authors) && w.authors[0]?.author?.key
      ? normalizeOlid(w.authors[0].author.key)
      : null;

    let year = null;
    if (w.first_publish_date) {
      const m = String(w.first_publish_date).match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
      if (m) year = parseInt(m[1], 10);
    }

    const work = {
      olid: clean,
      title: w.title,
      author_olid: authorOlid,
      release_year: year,
      overview: extractDescription(w.description),
      cover_url: coverFromId(coverId, 'L'),
      genres: Array.isArray(w.subjects) ? w.subjects.slice(0, 8) : [],
    };
    setCached(cacheKey, work);
    return work;
  } catch (err) {
    console.error('%s', safeLogValue(`[BookMetadata] getWork(${clean}) failed: ${err.message}`).replace(/\n|\r/g, ''));
    return null;
  }
};

module.exports = {
  searchAuthors,
  searchBooks,
  getAuthor,
  getAuthorWorks,
  getWork,
  normalizeOlid,
  coverFromId,
  authorImageFromId,
};
