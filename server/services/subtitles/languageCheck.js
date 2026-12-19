const { parseSubtitles } = require('./parser');
const { LANGUAGE_NAMES } = require('../../utils/languages');

// Scripts that are never used by Latin-script target languages. A subtitle
// labelled e.g. "Dutch" but containing Vietnamese, Cyrillic, CJK, etc. text is
// a wrong-language or partially-translated file.
const FOREIGN_SCRIPT_PATTERNS = {
  cyrillic: /[\u0400-\u04FF]/g,
  greek: /[\u0370-\u03FF]/g,
  arabic: /[\u0600-\u06FF\u0750-\u077F]/g,
  hebrew: /[\u0590-\u05FF]/g,
  devanagari: /[\u0900-\u097F]/g,
  thai: /[\u0E00-\u0E7F]/g,
  cjk: /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g,
  kana: /[\u3040-\u30FF]/g,
  hangul: /[\uAC00-\uD7AF\u1100-\u11FF]/g
};

// Characters (mostly double-diacritic / dot-below Vietnamese vowels) that are
// effectively unique to Vietnamese and do not occur in European Latin-script
// languages. `ă` (Romanian) and `đ` (Croatian) are excluded to avoid false
// positives.
const VIETNAMESE_UNIQUE_CHARS = /[ơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/g;

const TARGET_SCRIPT_BY_LANGUAGE = {
  ru: 'cyrillic',
  uk: 'cyrillic',
  bg: 'cyrillic',
  sr: 'cyrillic',
  mk: 'cyrillic',
  be: 'cyrillic',
  kk: 'cyrillic',
  ky: 'cyrillic',
  el: 'greek',
  ar: 'arabic',
  fa: 'arabic',
  ur: 'arabic',
  he: 'hebrew',
  hi: 'devanagari',
  mr: 'devanagari',
  ne: 'devanagari',
  th: 'thai',
  zh: 'cjk',
  ja: 'kana',
  ko: 'hangul'
};

// Common function words used to distinguish Latin-script languages from one
// another (detects English/German/... text saved as Dutch, etc.).
const LATIN_STOPWORDS = {
  en: new Set(('the you and what that this with have just know don\'t isn\'t i\'m it\'s we\'re they\'re can\'t won\'t didn\'t doesn\'t are was were will would could should for not but from about there here where when why how who your my his her our their me him them us if or so do does did has had been being get got go going want need think say said look come take give make let well yeah okay please thank thanks sorry he she they we it is in on to of at as an by').split(' ')),
  nl: new Set(('de het een en van ik je hij zij ze wij we jij u niet dat dit wat met voor op is zijn ben bent was waren er maar om te in als bij nog wel geen weet kan kunt moet wil wilt heeft hebben heb word wordt worden naar door over onder tussen na tot uit dan dus ook al heel meer weer nooit iets niets iemand hier daar waarom hoe wie wanneer omdat terwijl voordat nadat toen nu misschien natuurlijk eigenlijk gewoon echt even toch hoor eens mee toe af aan weg terug binnen buiten mijn jouw haar hun ons deze die welke mij jou hem zei zegt zeg gaat gaan kom komt doe doet zien gezien maken gemaakt krijgen vinden weten denken willen moeten kunnen laten blijft blijven staat staan zit zitten ligt liggen goed slecht groot klein nieuwe oude altijd soms vaak niemand alles iedereen').split(' ')),
  de: new Set(('der die das und ist nicht ich du er sie es wir ihr mit für auf ein eine einen dem den des zu von sich aber oder auch noch nur wenn wie was wer wo warum weil dass habe hast hat haben bin bist sind wird werden kann können muss müssen will wollen kein keine sehr schon jetzt hier da doch mal ja nein danke').split(' ')),
  fr: new Set(('le la les un une des et est pas je tu il elle nous vous ils elles de du que qui dans pour sur avec ce cette ces mon ma mes ton ta tes son sa ses ne se me te lui leur mais ou donc car si tout tous très bien plus moins aussi encore déjà jamais rien ici là pourquoi comment quand où parce suis es sommes êtes sont ai as a avons avez ont fait faire dire voir savoir vouloir pouvoir falloir').split(' ')),
  es: new Set(('el la los las un una unos unas y es en de que no por para con sin del al se su sus mi mis tu tus yo tú él ella nosotros vosotros ellos ellas este esta estos estas eso pero como más muy ya también cuando donde porque si lo le les me te nos os hay está están soy eres somos son era fue tiene tienen tengo tienes puede pueden hacer decir ver saber querer poder ir venir todo nada algo alguien nadie siempre nunca ahora aquí allí').split(' ')),
  it: new Set(('il lo la i gli le un uno una e è non di a da in con su per tra fra che chi cui del dello della dei degli delle al allo alla ai agli alle nel nella sono sei siamo siete ho hai ha abbiamo avete hanno questo questa quello quella ma anche più molto già ancora sempre mai niente qualcosa qualcuno nessuno dove quando perché come cosa io tu lui lei noi voi loro').split(' ')),
  pt: new Set(('o a os as um uma uns umas e é não de do da dos das em no na nos nas por para com sem que quem se seu sua seus suas eu tu ele ela nós vocês eles elas mas também muito já ainda sempre nunca nada alguém ninguém onde quando porque como isso isto aquilo está estão sou és são era foi tem têm tenho tens pode podem fazer dizer ver saber querer poder ir vir tudo todo todos aqui ali').split(' '))
};

const stripCueMarkup = (text) => String(text || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/\{[^}]*\}/g, ' ')
  .replace(/[[(][^\])]*[\])]/g, ' ')
  .replace(/[♪♫♬]/g, ' ');

const isCreditsCue = (text) => {
  const lower = String(text || '').toLowerCase();
  return /(opensubtitles|subdl|subsource|addic7ed|yify|yts|lemonfm|subscene|osdb|\.com|\.vn|\.org|vertaling|subtitles by|translated by|synced by|ripped by)/i.test(lower);
};

const countMatches = (text, pattern) => {
  const matches = String(text || '').match(pattern);
  return matches ? matches.length : 0;
};

const classifyLatinCues = (cleaned, { target = null, minBestMatch = 2 } = {}) => {
  const codes = Object.keys(LATIN_STOPWORDS);
  const knownTarget = codes.includes(target) ? target : null;
  const counts = new Map(codes.map((code) => [code, 0]));
  let scorable = 0;

  for (const text of cleaned) {
    const tokens = text.toLowerCase().match(/[a-zà-öø-ÿœæß']+/g) || [];
    if (tokens.length < 2) continue;
    scorable++;

    const tokenSet = new Set(tokens);
    let bestLang = null;
    let bestCount = 0;
    let targetCount = 0;
    for (const code of codes) {
      let matched = 0;
      for (const token of tokenSet) {
        if (LATIN_STOPWORDS[code].has(token)) matched++;
      }
      if (code === knownTarget) targetCount = matched;
      if (matched > bestCount) {
        bestCount = matched;
        bestLang = code;
      } else if (knownTarget && matched === bestCount && code === knownTarget) {
        bestLang = knownTarget;
      }
    }

    if (knownTarget && targetCount >= 1 && targetCount >= bestCount) {
      counts.set(knownTarget, (counts.get(knownTarget) || 0) + 1);
    } else if (bestLang && bestLang !== knownTarget && bestCount >= minBestMatch) {
      counts.set(bestLang, (counts.get(bestLang) || 0) + 1);
    }
  }

  return { counts: Object.fromEntries(counts), scorable };
};

const SCRIPT_LANGUAGES = [
  ['kana', 'ja'],
  ['hangul', 'ko'],
  ['greek', 'el'],
  ['hebrew', 'he'],
  ['thai', 'th']
];

/**
 * Validates that subtitle content is actually in the requested language.
 * Detects wrong-language files and partially translated/mixed subtitles.
 *
 * @param {string} content - Raw subtitle file content (SRT/VTT/ASS)
 * @param {string} langCode - Expected 2-letter language code
 * @param {object} [options]
 * @param {number} [options.minForeignCueRatio=0.05] - Foreign-script cue ratio that triggers rejection
 * @returns {{ ok: boolean, reason: string|null, checks: object }}
 */
const validateSubtitleLanguage = (content, langCode, options = {}) => {
  const minForeignCueRatio = options.minForeignCueRatio ?? 0.05;
  const target = String(langCode || '').toLowerCase().split(/[-_]/)[0];
  const result = { ok: true, reason: null, checks: {} };

  if (!content || !target || target === 'und') return result;

  let cues;
  try {
    cues = parseSubtitles(content).cues || [];
  } catch {
    return result;
  }

  const dialogueCues = cues.filter((cue) => {
    const text = (cue.text || '').trim();
    if (!text) return false;
    if (isCreditsCue(text)) return false;
    return true;
  });
  if (dialogueCues.length < 5) return result;

  const cleaned = dialogueCues.map((cue) => stripCueMarkup(cue.text).trim()).filter(Boolean);
  if (cleaned.length < 5) return result;

  const total = cleaned.length;
  const targetScript = TARGET_SCRIPT_BY_LANGUAGE[target];
  const targetIsLatin = !targetScript;

  if (targetIsLatin) {
    const foreignScriptCuesByType = {};
    let foreignScriptCues = 0;
    let vietnameseCues = 0;

    for (const text of cleaned) {
      let hasForeign = false;
      for (const [script, pattern] of Object.entries(FOREIGN_SCRIPT_PATTERNS)) {
        if (script === 'kana' && target === 'ja') continue;
        if (countMatches(text, pattern) >= 2) {
          hasForeign = true;
          foreignScriptCuesByType[script] = (foreignScriptCuesByType[script] || 0) + 1;
        }
      }
      if (hasForeign) foreignScriptCues++;
      if (target !== 'vi' && countMatches(text, VIETNAMESE_UNIQUE_CHARS) >= 2) {
        vietnameseCues++;
      }
    }

    const foreignRatio = foreignScriptCues / total;
    const vietnameseRatio = vietnameseCues / total;
    result.checks.foreignScriptRatio = Number(foreignRatio.toFixed(3));
    result.checks.vietnameseRatio = Number(vietnameseRatio.toFixed(3));
    result.checks.foreignScripts = foreignScriptCuesByType;

    if (vietnameseRatio >= 0.02) {
      result.ok = false;
      result.reason = `Subtitle for "${target}" contains Vietnamese text in ${Math.round(vietnameseRatio * 100)}% of cues (partially translated or wrong language)`;
      return result;
    }

    if (foreignRatio >= minForeignCueRatio) {
      const scripts = Object.keys(foreignScriptCuesByType).join(', ') || 'non-Latin';
      result.ok = false;
      result.reason = `Subtitle for "${target}" contains ${scripts} script text in ${Math.round(foreignRatio * 100)}% of cues (wrong language)`;
      return result;
    }

    // Latin-language cross-check using function words (only when the target
    // language has a stopword list and enough multi-word cues exist).
    const targetStops = LATIN_STOPWORDS[target];
    if (targetStops) {
      const { counts, scorable } = classifyLatinCues(cleaned, { target, minBestMatch: 2 });

      if (scorable >= 10) {
        const targetShare = counts[target] / scorable;
        let dominantForeign = null;
        let dominantCount = 0;
        for (const [code, count] of Object.entries(counts)) {
          if (code === target) continue;
          if (count > dominantCount) {
            dominantCount = count;
            dominantForeign = code;
          }
        }
        const foreignShare = dominantCount / scorable;
        result.checks.latinTargetShare = Number(targetShare.toFixed(3));
        result.checks.latinForeignShare = Number(foreignShare.toFixed(3));
        result.checks.latinForeignLanguage = dominantForeign;

        if (dominantForeign && foreignShare >= 0.5 && targetShare < 0.25) {
          result.ok = false;
          result.reason = `Subtitle for "${target}" appears to be ${LANGUAGE_NAMES[dominantForeign] || dominantForeign} (${Math.round(foreignShare * 100)}% of cues match that language)`;
          return result;
        }

        if (dominantForeign && foreignShare >= 0.15 && targetShare < 0.6) {
          result.ok = false;
          result.reason = `Subtitle for "${target}" is partially translated: ${Math.round(foreignShare * 100)}% of cues appear to be ${LANGUAGE_NAMES[dominantForeign] || dominantForeign}`;
          return result;
        }
      }
    }
  } else {
    const pattern = FOREIGN_SCRIPT_PATTERNS[targetScript];
    let targetScriptCues = 0;
    for (const text of cleaned) {
      if (countMatches(text, pattern) >= 1) targetScriptCues++;
    }
    const targetRatio = targetScriptCues / total;
    result.checks.targetScriptRatio = Number(targetRatio.toFixed(3));
    if (targetRatio < 0.3) {
      result.ok = false;
      result.reason = `Subtitle for "${target}" does not contain ${targetScript} script text (${Math.round(targetRatio * 100)}% of cues match the expected script)`;
      return result;
    }
  }

  return result;
};

/**
 * Detects the language of subtitle content without a filename/container hint.
 * Used for untagged embedded subtitle tracks. Returns `langCode: null` when
 * the language cannot be determined confidently.
 *
 * @returns {{ langCode: string|null, confidence: number, scores: object }}
 */
const detectSubtitleLanguage = (content, options = {}) => {
  const minShare = options.minShare ?? 0.4;
  const minMargin = options.minMargin ?? 0.15;
  const minScorable = options.minScorable ?? 10;
  const result = { langCode: null, confidence: 0, scores: {} };
  if (!content) return result;

  let cues;
  try {
    cues = parseSubtitles(content).cues || [];
  } catch {
    return result;
  }

  const cleaned = cues.map((cue) => stripCueMarkup(cue?.text).trim()).filter((text) => text && !isCreditsCue(text));
  if (cleaned.length < 5) return result;
  const total = cleaned.length;

  const scriptCounts = {};
  let vietnameseCues = 0;
  for (const text of cleaned) {
    for (const [script, pattern] of Object.entries(FOREIGN_SCRIPT_PATTERNS)) {
      if (countMatches(text, pattern) >= 2) {
        scriptCounts[script] = (scriptCounts[script] || 0) + 1;
      }
    }
    if (countMatches(text, VIETNAMESE_UNIQUE_CHARS) >= 2) vietnameseCues++;
  }

  if (vietnameseCues / total >= 0.05) {
    return {
      langCode: 'vi',
      confidence: Number((vietnameseCues / total).toFixed(3)),
      scores: { vi: Number((vietnameseCues / total).toFixed(3)) }
    };
  }

  for (const [script, langCode] of SCRIPT_LANGUAGES) {
    const ratio = (scriptCounts[script] || 0) / total;
    if (ratio >= 0.3) {
      return { langCode, confidence: Number(ratio.toFixed(3)), scores: {} };
    }
  }

  const { counts, scorable } = classifyLatinCues(cleaned, { minBestMatch: 1 });
  if (scorable < minScorable) return result;

  const ranked = Object.entries(counts)
    .map(([code, count]) => [code, count / scorable])
    .sort((a, b) => b[1] - a[1]);
  result.scores = Object.fromEntries(ranked.map(([code, share]) => [code, Number(share.toFixed(3))]));

  const [bestLang, bestShare] = ranked[0] || [null, 0];
  const secondShare = ranked[1]?.[1] || 0;
  if (bestLang && bestShare >= minShare && bestShare - secondShare >= minMargin) {
    result.langCode = bestLang;
    result.confidence = Number(bestShare.toFixed(3));
  }

  return result;
};

module.exports = {
  validateSubtitleLanguage,
  detectSubtitleLanguage,
  LATIN_STOPWORDS,
  FOREIGN_SCRIPT_PATTERNS,
  VIETNAMESE_UNIQUE_CHARS
};
