const ISO_639_2_TO_1 = {
  // English
  eng: 'en', english: 'en',
  // Dutch
  dut: 'nl', nld: 'nl', dutch: 'nl',
  // French
  fre: 'fr', fra: 'fr', french: 'fr',
  // German
  ger: 'de', deu: 'de', german: 'de',
  // Spanish
  spa: 'es', spanish: 'es',
  // Italian
  ita: 'it', italian: 'it',
  // Portuguese
  por: 'pt', portuguese: 'pt',
  // Russian
  rus: 'ru', russian: 'ru',
  // Japanese
  jpn: 'ja', japanese: 'ja',
  // Chinese
  chi: 'zh', zho: 'zh', chinese: 'zh',
  // Swedish
  swe: 'sv', swedish: 'sv',
  // Danish
  dan: 'da', danish: 'da',
  // Norwegian
  nor: 'no', nob: 'no', nno: 'no', norwegian: 'no',
  // Finnish
  fin: 'fi', finnish: 'fi',
  // Polish
  pol: 'pl', polish: 'pl',
  // Turkish
  tur: 'tr', turkish: 'tr',
  // Arabic
  ara: 'ar', arabic: 'ar',
  // Hindi
  hin: 'hi', hindi: 'hi',
  // Korean
  kor: 'ko', korean: 'ko',
  // Vietnamese
  vie: 'vi', vietnamese: 'vi',
  // Thai
  tha: 'th', thai: 'th',
  // Czech
  cze: 'cs', ces: 'cs', czech: 'cs',
  // Greek
  gre: 'el', ell: 'el', greek: 'el',
  // Hebrew
  heb: 'he', hebrew: 'he',
  // Hungarian
  hun: 'hu', hungarian: 'hu',
  // Indonesian
  ind: 'id', indonesian: 'id',
  // Romanian
  rum: 'ro', ron: 'ro', romanian: 'ro',
  // Ukrainian
  ukr: 'uk', ukrainian: 'uk',
  // Bulgarian
  bul: 'bg', bulgarian: 'bg',
  // Croatian
  hrv: 'hr', croatian: 'hr',
  // Serbian
  srp: 'sr', serbian: 'sr',
  // Slovak
  slk: 'sk', slo: 'sk', slovak: 'sk',
  // Slovenian
  slv: 'sl', slovenian: 'sl',
  // Catalan
  cat: 'ca', catalan: 'ca',
  // Basque
  baq: 'eu', eus: 'eu', basque: 'eu',
  // Galician
  glg: 'gl', galician: 'gl',
  // Persian / Farsi
  per: 'fa', fas: 'fa', persian: 'fa', farsi: 'fa',
};

const LANGUAGE_NAMES = {
  en: 'English',
  nl: 'Dutch',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  ru: 'Russian',
  ja: 'Japanese',
  zh: 'Chinese',
  sv: 'Swedish',
  da: 'Danish',
  no: 'Norwegian',
  fi: 'Finnish',
  pl: 'Polish',
  tr: 'Turkish',
  ar: 'Arabic',
  hi: 'Hindi',
  ko: 'Korean',
  vi: 'Vietnamese',
  th: 'Thai',
  cs: 'Czech',
  el: 'Greek',
  he: 'Hebrew',
  hu: 'Hungarian',
  id: 'Indonesian',
  ro: 'Romanian',
  uk: 'Ukrainian',
  bg: 'Bulgarian',
  hr: 'Croatian',
  sr: 'Serbian',
  sk: 'Slovak',
  sl: 'Slovenian',
  ca: 'Catalan',
  eu: 'Basque',
  gl: 'Galician',
  fa: 'Persian',
};

const VALID_LANGUAGES = new Set([
  'ab','aa','af','ak','sq','am','ar','an','hy','as','av','ae','ay','az','bm','ba','eu','be','bn','bh','bi','bs','br','bg','my','ca','ch','ce','ny','zh','cv','kw','co','cr','hr','cs','da','dv','nl','dz','en','eo','et','ee','fo','fj','fi','fr','ff','gl','ka','de','el','gn','gu','ht','ha','he','hz','hi','ho','hu','ia','id','ie','ga','ig','ik','io','is','it','iu','ja','jv','kl','kn','kr','ks','kk','km','ki','rw','ky','kv','kg','ko','ku','kj','la','lb','lg','li','ln','lo','lt','lu','lv','gv','mk','mg','ms','ml','mt','mi','mr','mh','mn','na','nv','nd','ne','ng','nb','nn','no','ii','nr','oc','oj','cu','om','or','os','pa','pi','fa','pl','ps','pt','qu','rm','rn','ro','ru','sa','sc','sd','se','sm','sg','sr','gd','sn','si','sk','sl','so','st','es','su','sw','ss','sv','ta','te','tg','th','ti','bo','tk','tl','tn','to','tr','ts','tt','tw','ty','ug','uk','ur','uz','ve','vi','vo','wa','cy','wo','fy','xh','yi','yo','za','zu',
  'eng', 'fre', 'fra', 'ger', 'deu', 'dut', 'nld', 'spa', 'ita', 'por', 'rus', 'jpn', 'chi', 'zho', 'swe', 'dan', 'nor', 'fin', 'pol', 'tur', 'ara', 'hin', 'kor', 'vie', 'tha'
]);

/**
 * Normalizes any language code or name (2-letter, 3-letter, or full name)
 * to a standard 2-letter ISO 639-1 code.
 * @param {string} code
 * @returns {string|null} 2-letter lowercase language code, or null if unknown
 */
const normalizeLanguageCode = (code) => {
  if (!code) return null;
  const c = String(code).toLowerCase().trim().split(/[-_]/)[0];
  if (ISO_639_2_TO_1[c]) return ISO_639_2_TO_1[c];
  if (VALID_LANGUAGES.has(c)) {
    return ISO_639_2_TO_1[c] || (c.length === 2 ? c : null);
  }
  return null;
};

const MAX_SUBTITLE_FILENAME_LENGTH = 1024;

const splitSubtitleFilenameTokens = (filename) => {
  const boundedFilename = filename.slice(-MAX_SUBTITLE_FILENAME_LENGTH);
  const tokens = [];
  let token = '';

  const pushToken = () => {
    if (token) tokens.push(token);
    token = '';
  };

  for (let i = 0; i < MAX_SUBTITLE_FILENAME_LENGTH && i < boundedFilename.length; i++) {
    const character = boundedFilename[i];
    if (character === '.' || character === '_' || /\s/.test(character)) {
      pushToken();
      if (/\s/.test(character)) {
        while (i + 1 < MAX_SUBTITLE_FILENAME_LENGTH && i + 1 < boundedFilename.length && /\s/.test(boundedFilename[i + 1])) i++;
        if (boundedFilename[i + 1] === '-') {
          const afterHyphen = i + 2;
          if (afterHyphen < MAX_SUBTITLE_FILENAME_LENGTH && afterHyphen < boundedFilename.length && /\s/.test(boundedFilename[afterHyphen])) {
            i = afterHyphen;
            while (i + 1 < MAX_SUBTITLE_FILENAME_LENGTH && i + 1 < boundedFilename.length && /\s/.test(boundedFilename[i + 1])) i++;
          }
        }
      }
    } else {
      token += character;
    }
  }

  pushToken();
  return tokens;
};

const SCENE_MEDIA_TAGS = new Set([
  'web', 'webdl', 'web-dl', 'webrip', 'bluray', 'blu-ray', 'bdrip', 'brrip', 'dvd', 'dvdrip', 'hdtv', 'pdtv',
  '2160p', '1080p', '720p', '480p', '4k', 'uhd',
  'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', '10bit',
  'aac', 'dts', 'ac3', 'eac3', 'truehd', 'atmos', 'ddp5', 'dd5',
  'repack', 'proper', 'internal', 'remux', 'yify', 'rarbg', 'ettv', 'eztv', 'sparks'
]);

/**
 * Extracts rich metadata from a subtitle filename.
 * Handles compound tags (.en.forced.sdh), regional tags (.nl-BE, .pt-BR),
 * distinguishes Hindi (.hi) from Hearing Impaired (.en.hi),
 * and ignores scene/resolution tags.
 *
 * @param {string} filename 
 * @returns {{ langCode: string, langName: string, isForced: boolean, isSdh: boolean, isHearingImpaired: boolean, source: string|null }}
 */
const parseSubtitleMetadata = (filename) => {
  if (!filename) {
    return { langCode: 'und', langName: 'Undetermined', isForced: false, isSdh: false, isHearingImpaired: false, source: null };
  }

  const base = String(filename).slice(-MAX_SUBTITLE_FILENAME_LENGTH).replace(/\.[^.]+$/, '');
  const tokens = splitSubtitleFilenameTokens(base.toLowerCase());

  let isForced = false;
  let isSdh = false;
  let isHearingImpaired = false;
  let langCode = null;
  let source = null;

  for (let i = tokens.length - 1; i >= 0; i--) {
    let t = tokens[i];
    let start = 0;
    let end = t.length;
    while (start < end && t[start] === '-') start++;
    while (end > start && t[end - 1] === '-') end--;
    if (start > 0 || end < t.length) t = t.slice(start, end);
    if (!t) continue;

    if (t === 'forced') {
      isForced = true;
      continue;
    }
    if (t === 'sdh' || t === 'cc') {
      isSdh = true;
      isHearingImpaired = true;
      continue;
    }
    if (t === 'hi') {
      const prevIsLang = i > 0 && Boolean(normalizeLanguageCode(tokens[i - 1]));
      if (isForced || isSdh || prevIsLang) {
        isHearingImpaired = true;
        continue;
      }
    }
    if (SCENE_MEDIA_TAGS.has(t)) {
      if (['web', 'webdl', 'web-dl', 'webrip', 'bluray', 'blu-ray', 'dvd', 'hdtv'].includes(t) && !source) {
        source = t;
      }
      continue;
    }

    const norm = normalizeLanguageCode(t);
    if (norm) {
      langCode = norm;
      break;
    }
  }

  const finalLang = langCode || 'und';
  return {
    langCode: finalLang,
    langName: LANGUAGE_NAMES[finalLang] || (finalLang === 'und' ? 'Undetermined' : finalLang.toUpperCase()),
    isForced,
    isSdh,
    isHearingImpaired,
    source
  };
};

module.exports = {
  VALID_LANGUAGES,
  ISO_639_2_TO_1,
  LANGUAGE_NAMES,
  normalizeLanguageCode,
  parseSubtitleMetadata,
  SCENE_MEDIA_TAGS
};
