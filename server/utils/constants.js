/**
 * Shared constants — single source of truth for magic values
 * used across routes, services, and utilities.
 */

// HTTP User-Agent sent to external APIs (OpenSubtitles, SubDL, SubSource, Prowlarr)
const USER_AGENT = 'Atlas/1.0';

// Default target language for subtitle translation/download
const DEFAULT_TARGET_LANG = 'Dutch';

// Language name → ISO 639-1 code mapping (used across subtitle routes & services)
const LANG_TO_CODE = {
  'English': 'en', 'Dutch': 'nl', 'French': 'fr', 'German': 'de',
  'Spanish': 'es', 'Italian': 'it', 'Portuguese': 'pt', 'Russian': 'ru',
  'Japanese': 'ja', 'Chinese': 'zh', 'Swedish': 'sv', 'Danish': 'da',
  'Norwegian': 'no', 'Finnish': 'fi', 'Polish': 'pl', 'Turkish': 'tr',
  'Arabic': 'ar', 'Hindi': 'hi', 'Korean': 'ko', 'Vietnamese': 'vi',
  'Thai': 'th', 'Czech': 'cs', 'Greek': 'el', 'Hebrew': 'he',
  'Hungarian': 'hu', 'Indonesian': 'id', 'Romanian': 'ro', 'Ukrainian': 'uk',
  'Bulgarian': 'bg', 'Croatian': 'hr', 'Serbian': 'sr', 'Slovak': 'sk',
  'Slovenian': 'sl', 'Catalan': 'ca', 'Persian': 'fa',
};

// ISO 639-1 → language name mapping (for provider search queries)
const CODE_TO_LANG = {
  'en': 'english', 'nl': 'dutch', 'fr': 'french', 'de': 'german',
  'es': 'spanish', 'it': 'italian', 'pt': 'portuguese', 'ru': 'russian',
  'ja': 'japanese', 'zh': 'chinese', 'sv': 'swedish', 'da': 'danish',
  'no': 'norwegian', 'fi': 'finnish', 'pl': 'polish', 'tr': 'turkish',
  'ar': 'arabic', 'hi': 'hindi', 'ko': 'korean', 'vi': 'vietnamese',
  'th': 'thai', 'cs': 'czech', 'el': 'greek', 'he': 'hebrew',
  'hu': 'hungarian', 'id': 'indonesian', 'ro': 'romanian', 'uk': 'ukrainian',
  'bg': 'bulgarian', 'hr': 'croatian', 'sr': 'serbian', 'sk': 'slovak',
  'sl': 'slovenian', 'ca': 'catalan', 'fa': 'persian',
};

// Broadcast intervals (milliseconds) — server → client push
const LAYOUT_PUSH_INTERVAL = 15_000;
const TORRENTS_PUSH_INTERVAL = 5_000;

module.exports = {
  USER_AGENT,
  DEFAULT_TARGET_LANG,
  LANG_TO_CODE,
  CODE_TO_LANG,
  LAYOUT_PUSH_INTERVAL,
  TORRENTS_PUSH_INTERVAL,
};
