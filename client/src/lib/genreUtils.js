const asGenreArray = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];

  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
    return typeof parsed === 'string' ? [parsed] : [];
  } catch {
    return [value];
  }
};

export const getGenreNames = (value) => [
  ...new Set(
    asGenreArray(value)
      .filter((genre) => typeof genre === 'string')
      .map((genre) => genre.trim())
      .filter(Boolean)
  ),
];

const normalizeText = (value) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/&/g, 'and');

const MUSIC_GENRE_RULES = [
  ['Metal', /\bmetal\b|\bneue deutsche harte\b/],
  ['Rap', /\bhip[\s-]?hop\b|\brap\b|\btrap\b|\bgrime\b/],
  ['Punk', /\bpunk\b/],
  ['Dance', /\bdance\b|\bedm\b|\bhouse\b|\btrance\b|\bdisco\b/],
  ['Electronic', /\belectronic\b|\bindustrial\b|\btechno\b|\bambient\b|\bsynth\b|\bidm\b/],
  ['R&B', /\br and b\b|\brhythm and blues\b/],
  ['Soul', /\bsoul\b/],
  ['Pop', /\bpop\b/],
  ['Rock', /\brock\b|\bgrunge\b|\balternative\b|\bindie\b/],
  ['Jazz', /\bjazz\b/],
  ['Blues', /\bblues\b/],
  ['Classical', /\bclassical\b|\borchestral\b|\bopera\b/],
  ['Country', /\bcountry\b|\bbluegrass\b/],
  ['Folk', /\bfolk\b|\btraditional\b/],
  ['Reggae', /\breggae\b|\bdub\b/],
  ['Latin', /\blatin\b|\bsalsa\b|\bbossa nova\b/],
  ['Soundtrack', /\bsoundtrack\b|\bscore\b|\bvideo game music\b/],
];

const BOOK_GENRE_RULES = [
  ['Thriller', /\bthrillers?\b|\bsuspense\b/],
  ['Horror', /\bhorrors?\b|\bghost stor(y|ies)\b|\bgothic fiction\b/],
  ['Mystery', /\bmyster(y|ies)\b|\bdetectives?\b|\bwhodunit\b/],
  ['Crime', /\bcrimes?\b|\bcriminal\b/],
  ['Science Fiction', /\bscience fiction\b|\bsci[ -]?fi\b|\bdystopia\b|\butopia\b/],
  ['Fantasy', /\bfantasy\b|\bmytholog(y|ies)\b|\bmagic\b/],
  ['Romance', /\bromances?\b|\blove stor(y|ies)\b/],
  ['Historical Fiction', /\bhistorical fiction\b/],
  ['Biography', /\bbiograph(y|ies)\b|\bautobiograph(y|ies)\b|\bmemoir\b/],
  ['Young Adult', /\byoung adult\b/],
  ['Children', /\bchildren\b|\bjuvenile\b/],
  ['Self-Help', /\bself[ -]?help\b|\bpersonal development\b/],
  ['Nonfiction', /\bnon[ -]?fiction\b|\bnonfiction\b/],
  ['History', /\bhistory\b|\bhistorical\b/],
  ['Poetry', /\bpoetry\b|\bpoems?\b/],
  ['Drama', /\bdrama\b|\bplays?\b/],
  ['Adventure', /\badventures?\b/],
  ['Fiction', /\bfiction\b|\bnovels?\b/],
];

const standardizeGenres = (value, rules) => {
  const genres = getGenreNames(value).map(normalizeText);
  return [...new Set(genres.map((genre) => rules.find(([, pattern]) => pattern.test(genre))?.[0] || 'Other'))];
};

export const standardizeMusicGenres = (value) => standardizeGenres(value, MUSIC_GENRE_RULES);
export const standardizeBookGenres = (value) => standardizeGenres(value, BOOK_GENRE_RULES);

export const collectGenreNames = (items, standardize = getGenreNames) => {
  const genres = new Map();

  for (const item of items) {
    for (const genre of standardize(item?.genres)) {
      const key = genre.toLowerCase();
      if (!genres.has(key)) genres.set(key, genre);
    }
  }

  return [...genres.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
};

export const addArtistGenreFallback = (albums, artists) => {
  const artistGenres = new Map(
    artists.map((artist) => [String(artist.id), getGenreNames(artist.genres)])
  );

  return albums.map((album) => {
    const albumGenres = getGenreNames(album.genres);
    return {
      ...album,
      genres: albumGenres.length > 0
        ? albumGenres
        : artistGenres.get(String(album.artist_id)) || [],
    };
  });
};

export const matchesAnyGenre = (itemGenres, selectedGenres, standardize = getGenreNames) => {
  if (selectedGenres.size === 0) return true;
  return standardize(itemGenres).some((genre) => selectedGenres.has(genre.toLowerCase()));
};
