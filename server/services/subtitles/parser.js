/**
 * Subtitle Parser, Serializer & Tag Protection Engine
 * 
 * Supports:
 * - SubRip (.srt), WebVTT (.vtt), and Advanced SubStation Alpha (.ass/.ssa)
 * - Auto encoding detection: UTF-8 (with/without BOM), UTF-16 LE, UTF-16 BE, Latin1/Windows-1252
 * - Timing preservation (exact milliseconds start/end)
 * - Tag & formatting protection (HTML, ASS, Sound/Music, Speakers)
 */

const fsp = require('fs').promises;
const zlib = require('zlib');
const AdmZip = (() => { try { return require('adm-zip'); } catch { return null; } })();
const MAX_SUBTITLE_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Decodes a raw Buffer into a normalized UTF-8 string,
 * automatically handling ZIP archives, GZIP compressed payloads,
 * UTF-16 LE/BE, UTF-8 BOM, and Latin1 fallbacks.
 * 
 * @param {Buffer|string} input 
 * @returns {string}
 */
function decodeSubtitleBuffer(input, options = {}, _depth = 0) {
  if (!input) return '';
  if (_depth > 2) {
    throw new Error('Subtitle archive nesting depth exceeded');
  }

  let buf = input;
  if (typeof input === 'string') {
    // If input is a string starting with ZIP magic bytes, convert to binary buffer
    if (input.startsWith('PK\x03\x04') || input.startsWith('PK\x05\x06') || input.startsWith('PK\x07\x08')) {
      buf = Buffer.from(input, 'binary');
    } else {
      let s = input.replace(/^\uFEFF/, '').replace(/^\uFFFE/, '');
      if (s.includes('\0')) {
        s = s.replaceAll('\0', '');
      }
      return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    }
  }

  if (!Buffer.isBuffer(buf) || buf.length === 0) return '';

  // 1. Check for ZIP archive magic header: PK (0x50 0x4B)
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && AdmZip) {
    try {
      const zip = new AdmZip(buf);
      const entries = zip.getEntries().filter(e => !e.isDirectory && !e.entryName.startsWith('__MACOSX'));
      const subEntries = entries.filter(e => /\.(srt|vtt|ass|ssa|ttml|dfxp|xml|sub|smi|txt)$/i.test(e.entryName));
      const candidates = subEntries.length > 0 ? subEntries : entries;

      let subEntry = null;
      const targetEp = options.episode ?? options.episodeNumber;
      const targetSeason = options.season ?? options.seasonNumber;

      if (targetEp !== undefined && targetEp !== null && candidates.length > 1) {
        const epNum = Number(targetEp);
        const sNum = targetSeason !== undefined && targetSeason !== null ? Number(targetSeason) : null;

        // Try matching season + episode first: e.g. S01E02, 1x02, S1E2
        if (sNum !== null) {
          const sePatterns = [
            new RegExp(`\\bs0?${sNum}[._\\s-]*e0?${epNum}\\b`, 'i'),
            new RegExp(`\\b0?${sNum}x0?${epNum}\\b`, 'i')
          ];
          subEntry = candidates.find(e => sePatterns.some(p => p.test(e.entryName)));
        }

        // Next try matching episode number alone: e.g. E02, Episode 2, Ep 2, Part 2
        if (!subEntry) {
          const epPatterns = [
            new RegExp(`\\be0?${epNum}\\b`, 'i'),
            new RegExp(`\\bep(?:isode)?[._\\s-]*0?${epNum}\\b`, 'i'),
            new RegExp(`\\bpart[._\\s-]*0?${epNum}\\b`, 'i'),
            new RegExp(`[._ -]0?${epNum}[._ -]`, 'i')
          ];
          subEntry = candidates.find(e => epPatterns.some(p => p.test(e.entryName)));
        }
      }

      if (!subEntry && candidates.length > 0) {
        subEntry = candidates[0];
      }

      if (subEntry) {
        if (subEntry.header && subEntry.header.size > 15 * 1024 * 1024) {
          throw new Error(`Subtitle archive entry exceeds 15MB safety limit (${subEntry.header.size} bytes)`);
        }
        const extractedBuf = subEntry.getData();
        if (extractedBuf.length > 15 * 1024 * 1024) {
          throw new Error(`Subtitle archive extracted data exceeds 15MB safety limit (${extractedBuf.length} bytes)`);
        }
        return decodeSubtitleBuffer(extractedBuf, options, _depth + 1);
      }
    } catch (err) {
      console.error('[SubtitleParser] Failed to unpack zip archive:', err.message);
    }
  }

  // 2. Check for GZIP magic header: 0x1F 0x8B
  if (buf.length >= 2 && buf[0] === 0x1F && buf[1] === 0x8B) {
    try {
      const gunzipped = zlib.gunzipSync(buf, { maxOutputLength: 15 * 1024 * 1024 });
      return decodeSubtitleBuffer(gunzipped, options, _depth + 1);
    } catch (err) {
      console.error('[SubtitleParser] Failed to decompress gzip:', err.message);
    }
  }

  let text;

  // 3. UTF-16 LE BOM: 0xFF 0xFE
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    text = buf.slice(2).toString('utf16le');
  }
  // 4. UTF-16 BE BOM: 0xFE 0xFF
  else if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    const copy = Buffer.from(buf.slice(2));
    copy.swap16();
    text = copy.toString('utf16le');
  }
  // 5. UTF-8 BOM: 0xEF 0xBB 0xBF
  else if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
    text = buf.slice(3).toString('utf8');
  }
  // 6. Check for high density of null bytes (UTF-16 without BOM)
  else {
    let nullCount = 0;
    const sampleLen = Math.min(200, buf.length);
    for (let i = 0; i < sampleLen; i++) {
      if (buf[i] === 0) nullCount++;
    }

    if (nullCount > sampleLen * 0.15) {
      text = buf.toString('utf16le');
    } else {
      const utf8Str = buf.toString('utf8');
      // If invalid UTF-8 replacement characters present, fallback to latin1
      if (utf8Str.includes('\uFFFD')) {
        text = buf.toString('latin1');
      } else {
        text = utf8Str;
      }
    }
  }

  // Strip any remaining BOM or null bytes
  text = text.replace(/^\uFEFF/, '').replace(/^\uFFFE/, '').replaceAll('\0', '');
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Safely reads and decodes a subtitle file from disk.
 * 
 * @param {string} filePath 
 * @returns {Promise<string>}
 */
async function readSubtitleFile(filePath) {
  let handle;
  try {
    handle = await fsp.open(filePath, 'r');
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`Subtitle file not found: ${filePath}`, { cause: err });
    }
    throw err;
  }

  let buf;
  try {
    const stat = await handle.stat();
    if (stat.size > MAX_SUBTITLE_FILE_BYTES) {
      throw new Error(`Subtitle file exceeds 5MB size limit (${stat.size} bytes)`);
    }

    const chunks = [];
    let bytesReadTotal = 0;
    while (bytesReadTotal <= MAX_SUBTITLE_FILE_BYTES) {
      const chunk = Buffer.alloc(Math.min(64 * 1024, MAX_SUBTITLE_FILE_BYTES + 1 - bytesReadTotal));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      bytesReadTotal += bytesRead;
      if (bytesReadTotal > MAX_SUBTITLE_FILE_BYTES) {
        throw new Error(`Subtitle file exceeds 5MB size limit (${bytesReadTotal} bytes)`);
      }
      chunks.push(chunk.subarray(0, bytesRead));
    }
    buf = Buffer.concat(chunks, bytesReadTotal);
  } finally {
    await handle.close();
  }

  if (buf.length === 0) {
    throw new Error('Subtitle file is empty (0 bytes)');
  }
  const text = decodeSubtitleBuffer(buf).trim();
  if (!text) {
    throw new Error('Subtitle file contains no readable text content');
  }
  if (text.toLowerCase().startsWith('<!doctype html') || text.toLowerCase().startsWith('<html')) {
    throw new Error('File appears to be an HTML error page, not a valid subtitle');
  }
  return text;
}

/**
 * Parses timestamp string (00:01:23,456 or 00:01:23.456 or 1:23:45.67) to milliseconds.
 */
function timestampToMs(timeStr) {
  if (!timeStr) return 0;
  const match = timeStr.trim().match(/(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,4})/);
  if (!match) {
    // Fallback: MM:SS,mmm format without hours
    const matchNoHour = timeStr.trim().match(/(\d{1,2}):(\d{2})[,.](\d{1,4})/);
    if (matchNoHour) {
      const mins = parseInt(matchNoHour[1], 10);
      const secs = parseInt(matchNoHour[2], 10);
      const ms = parseInt(matchNoHour[3].padEnd(3, '0').slice(0, 3), 10);
      return mins * 60000 + secs * 1000 + ms;
    }
    return 0;
  }
  const hours = parseInt(match[1] || '0', 10);
  const minutes = parseInt(match[2], 10);
  const seconds = parseInt(match[3], 10);
  const millis = parseInt(match[4].padEnd(3, '0').slice(0, 3), 10);
  return hours * 3600000 + minutes * 60000 + seconds * 1000 + millis;
}

/**
 * Converts milliseconds to SRT timestamp string (00:00:00,000) or VTT (00:00:00.000).
 */
function msToTimestamp(ms, format = 'srt') {
  if (isNaN(ms) || ms < 0) ms = 0;
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = Math.floor(ms % 1000);

  const pad2 = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => String(n).padStart(3, '0');
  const sep = format === 'vtt' ? '.' : ',';

  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}${sep}${pad3(millis)}`;
}

/**
 * Tag & token patterns to protect from machine translation
 */
const TAG_PATTERNS = [
  // ASS / SSA override tags (e.g. {\an8}, {\pos(100,200)})
  /\{[\\/][^}]+\}/gi,
  // HTML tags (e.g. <i>, </b>, <font color="#ff0000">)
  /<\/?[a-zA-Z][^>]*>/gi,
  // Music notes symbols (e.g. ♪, ♫, &#9834;)
  /[♪♫]/g,
  // Sound / environment indicators: [Music], [Applause], (Gunshot), (Laughter)
  /\[[a-zA-Z0-9\s.,'?!_-]{2,40}\]/g,
  /\([a-zA-Z0-9\s.,'?!_-]{2,40}\)/g,
  // Speaker prefix at start of line (e.g. "JOHN:", "DETECTIVE MILLER:")
  /^[A-Z0-9\s.'_-]{2,25}:(?=\s)/gm
];

/**
 * Protects formatting tags, sound descriptions, and special markers by
 * substituting them with language-neutral placeholder tokens: ❲T1❳, ❲T2❳, etc.
 * 
 * @param {string} text 
 * @returns {{ protectedText: string, tagMap: Map<string, string> }}
 */
function protectTags(text) {
  if (!text) return { protectedText: '', tagMap: new Map() };

  let tokenIndex = 1;
  const tagMap = new Map();
  let protectedText = text;

  for (const pattern of TAG_PATTERNS) {
    protectedText = protectedText.replace(pattern, (match) => {
      if (/^❲T\d+❳$/.test(match)) return match;
      const token = `❲T${tokenIndex++}❳`;
      tagMap.set(token, match);
      return token;
    });
  }

  return { protectedText, tagMap };
}

/**
 * Restores original formatting tags and special tokens into translated text.
 * 
 * @param {string} translatedText 
 * @param {Map<string, string>} tagMap 
 * @returns {string}
 */
function restoreTags(translatedText, tagMap) {
  if (!translatedText || !tagMap || tagMap.size === 0) return translatedText || '';

  let restored = translatedText;

  for (const [token, originalTag] of tagMap.entries()) {
    const tokenNum = token.replace(/[^\d]/g, '');
    const flexibleRegex = new RegExp(`[❲\\[\\(]\\s*T\\s*${tokenNum}\\s*[❳\\]\\)]`, 'g');
    restored = restored.replace(flexibleRegex, originalTag);
  }

  for (const [token, originalTag] of tagMap.entries()) {
    if (restored.includes(token)) {
      restored = restored.split(token).join(originalTag);
    }
  }

  return restored;
}

/**
 * Detects whether a buffer or filename represents a bitmap/image-based subtitle
 * (PGS .sup, VobSub .idx/.sub) rather than a text-based subtitle.
 */
function isBitmapSubtitleBuffer(buf, filename = '') {
  const ext = String(filename || '').toLowerCase();
  if (ext.endsWith('.sup') || ext.endsWith('.idx')) return true;
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  // PGS (.sup) magic bytes: "PG" (0x50 0x47)
  if (buf[0] === 0x50 && buf[1] === 0x47) return true;
  // VobSub (.sub) MPEG-2 Program Stream pack header: 0x00 0x00 0x01 0xBA
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0xBA) return true;
  // VobSub text index header
  if (ext.endsWith('.sub') && buf.slice(0, 64).toString('utf8').includes('# VobSub index file')) return true;
  return false;
}

/**
 * Detects subtitle format from decoded text content.
 * @returns {'vtt'|'ass'|'ttml'|'sub'|'srt'}
 */
function detectSubtitleFormat(cleaned) {
  if (!cleaned) return 'srt';
  if (cleaned.startsWith('WEBVTT')) return 'vtt';
  if (cleaned.includes('[Events]') && cleaned.includes('Dialogue:')) return 'ass';
  if (/<tt\b/i.test(cleaned) && (/<p\b/i.test(cleaned) || /<div\b/i.test(cleaned))) return 'ttml';
  if (/^\{\d+\}\{\d+\}/m.test(cleaned)) return 'sub';
  return 'srt';
}

/**
 * Parses TTML time expression (e.g. "00:01:23.456", "00:01:23:12", "83.45s", "83450ms").
 */
function parseTtmlTime(expr, fps = 23.976) {
  if (!expr) return 0;
  const s = String(expr).trim();
  if (s.endsWith('ms')) return Math.round(parseFloat(s.slice(0, -2)) || 0);
  if (s.endsWith('s')) return Math.round((parseFloat(s.slice(0, -1)) || 0) * 1000);
  if (s.endsWith('m')) return Math.round((parseFloat(s.slice(0, -1)) || 0) * 60000);
  if (s.endsWith('h')) return Math.round((parseFloat(s.slice(0, -1)) || 0) * 3600000);
  const frameMatch = s.match(/^(\d{1,2}):(\d{2}):(\d{2}):(\d{1,3})$/);
  if (frameMatch) {
    const baseMs = (parseInt(frameMatch[1], 10) * 3600 + parseInt(frameMatch[2], 10) * 60 + parseInt(frameMatch[3], 10)) * 1000;
    const frameMs = Math.round((parseInt(frameMatch[4], 10) / fps) * 1000);
    return baseMs + frameMs;
  }
  return timestampToMs(s);
}

/**
 * Parses raw SRT, VTT, ASS/SSA, TTML/XML, or MicroDVD SUB content into SubtitleCue objects.
 * 
 * @param {Buffer|string} rawInput 
 * @param {object} [options]
 * @returns {{ cues: Array<object>, format: 'srt'|'vtt'|'ass'|'ttml'|'sub', header: string }}
 */
function parseSubtitles(rawInput, options = {}) {
  if (Buffer.isBuffer(rawInput) && isBitmapSubtitleBuffer(rawInput, options.filename)) {
    return { cues: [], format: 'bitmap', header: '' };
  }

  const cleaned = decodeSubtitleBuffer(rawInput, options);
  if (!cleaned) {
    return { cues: [], format: 'srt', header: '' };
  }

  const format = detectSubtitleFormat(cleaned);
  const isVtt = format === 'vtt';
  const isAss = format === 'ass';

  // Handle TTML / XML subtitles
  if (format === 'ttml') {
    const cues = [];
    const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let m;
    let cueId = 1;
    while ((m = pRegex.exec(cleaned)) !== null) {
      const attrs = m[1] || '';
      const beginMatch = attrs.match(/\bbegin\s*=\s*["']([^"']+)["']/i);
      const endMatch = attrs.match(/\bend\s*=\s*["']([^"']+)["']/i);
      const durMatch = attrs.match(/\bdur\s*=\s*["']([^"']+)["']/i);
      if (!beginMatch) continue;
      const startMs = parseTtmlTime(beginMatch[1], options.fps || 23.976);
      const endMs = endMatch
        ? parseTtmlTime(endMatch[1], options.fps || 23.976)
        : (durMatch ? startMs + parseTtmlTime(durMatch[1], options.fps || 23.976) : startMs + 2000);
      let text = m[2]
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/&amp;(?!lt;|gt;)/g, '&')
        .replace(/&(lt|gt|quot|apos|#39);/g, entity => ({
          '&lt;': '<',
          '&gt;': '>',
          '&quot;': '"',
          '&apos;': "'",
          '&#39;': "'"
        })[entity]);
      let previousText;
      do {
        previousText = text;
        text = text.replace(/<[^>]*>/g, '');
      } while (text !== previousText);
      text = text.replace(/<|>/g, '').trim();
      if (!text) continue;
      cues.push({
        id: cueId++,
        startTime: msToTimestamp(startMs, 'srt'),
        endTime: msToTimestamp(endMs, 'srt'),
        startMs,
        endMs,
        settings: '',
        text,
        lines: text.split('\n')
      });
    }
    return { cues, format: 'ttml', header: '' };
  }

  // Handle MicroDVD (.sub) frame-based subtitles: {startFrame}{endFrame}text
  if (format === 'sub') {
    const fps = Number(options.fps) || 23.976;
    const cues = [];
    let cueId = 1;
    for (const line of cleaned.split('\n')) {
      const match = line.trim().match(/^\{(\d+)\}\{(\d+)\}(.*)$/);
      if (match) {
        const startFrame = parseInt(match[1], 10);
        const endFrame = parseInt(match[2], 10);
        const text = match[3].replace(/\|/g, '\n').replace(/\{[^}]+\}/g, '').trim();
        // Skip MicroDVD fps header cue like {1}{1}23.976
        if (startFrame <= 1 && endFrame <= 1 && /^\d+(\.\d+)?$/.test(text)) continue;
        const startMs = Math.round((startFrame / fps) * 1000);
        const endMs = Math.round((endFrame / fps) * 1000);
        cues.push({
          id: cueId++,
          startTime: msToTimestamp(startMs, 'srt'),
          endTime: msToTimestamp(endMs, 'srt'),
          startMs,
          endMs,
          settings: '',
          text,
          lines: text.split('\n')
        });
      }
    }
    return { cues, format: 'sub', header: '' };
  }

  // Handle ASS / SSA subtitles
  if (isAss) {
    const cues = [];
    const lines = cleaned.split('\n');
    let cueId = 1;
    for (const line of lines) {
      const match = line.match(/^Dialogue:\s*\d+,\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{2,3}),\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{2,3}),[^,]*?,[^,]*?,[^,]*?,[^,]*?,[^,]*?,[^,]*?,(.*)$/i);
      if (match) {
        const startTime = match[1];
        const endTime = match[2];
        const text = match[3].replace(/\\N/g, '\n').replace(/\\n/g, '\n').trim();
        const startMs = timestampToMs(startTime);
        const endMs = timestampToMs(endTime);
        cues.push({
          id: cueId++,
          startTime: msToTimestamp(startMs, 'srt'),
          endTime: msToTimestamp(endMs, 'srt'),
          startMs,
          endMs,
          settings: '',
          text,
          lines: text.split('\n')
        });
      }
    }
    return { cues, format: 'ass', header: '' };
  }

  // Handle SRT and VTT with line-by-line scanning
  const lines = cleaned.split('\n');
  const cues = [];
  let header = '';
  let i = 0;

  if (isVtt) {
    while (i < lines.length && !lines[i].includes('-->')) {
      header += lines[i] + '\n';
      i++;
    }
  }

  // Matches timestamps with --> or -> or —>
  const timeRegex = /((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{1,4})\s*(?:-->|->|—>)\s*((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{1,4})(?:[ \t]+([^\n\r]*))?/;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    let timeMatch = line.match(timeRegex);
    let explicitId = null;

    if (!timeMatch && /^\d+$/.test(line) && i + 1 < lines.length) {
      explicitId = parseInt(line, 10);
      timeMatch = lines[i + 1].trim().match(timeRegex);
      if (timeMatch) {
        i++; // skip sequence ID line
      }
    }

    if (timeMatch) {
      const startTime = timeMatch[1];
      const endTime = timeMatch[2];
      const settings = timeMatch[3] || '';
      i++;

      const textLines = [];
      while (i < lines.length) {
        const nextLine = lines[i];
        if (nextLine.trim() === '') {
          // Look ahead to check if next block is a new cue
          let peek = i + 1;
          while (peek < lines.length && lines[peek].trim() === '') peek++;
          if (peek < lines.length && (timeRegex.test(lines[peek]) || (/^\d+$/.test(lines[peek].trim()) && peek + 1 < lines.length && timeRegex.test(lines[peek + 1])))) {
            break;
          }
        }
        if (timeRegex.test(nextLine) || (/^\d+$/.test(nextLine.trim()) && i + 1 < lines.length && timeRegex.test(lines[i + 1]))) {
          break;
        }
        textLines.push(nextLine);
        i++;
      }

      const cueText = textLines.join('\n').trim();
      const startMs = timestampToMs(startTime);
      const endMs = timestampToMs(endTime);

      cues.push({
        id: explicitId || cues.length + 1,
        startTime: msToTimestamp(startMs, format === 'vtt' ? 'vtt' : 'srt'),
        endTime: msToTimestamp(endMs, format === 'vtt' ? 'vtt' : 'srt'),
        startMs,
        endMs,
        settings: settings.trim(),
        text: cueText,
        lines: textLines
      });
    } else {
      i++;
    }
  }

  return { cues, format, header: header.trim() };
}

/**
 * Serializes an array of SubtitleCue objects back to SRT or VTT string.
 * 
 * @param {Array<object>} cues 
 * @param {'srt'|'vtt'} [format='srt'] 
 * @param {string} [header=''] 
 * @returns {string}
 */
function serializeSubtitles(cues, format = 'srt', header = '') {
  if (!Array.isArray(cues) || cues.length === 0) {
    return format === 'vtt' ? 'WEBVTT\n\n' : '';
  }

  const blocks = [];

  if (format === 'vtt') {
    blocks.push(header || 'WEBVTT\n');
  }

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const id = i + 1;
    const start = msToTimestamp(cue.startMs !== undefined ? cue.startMs : timestampToMs(cue.startTime), format);
    const end = msToTimestamp(cue.endMs !== undefined ? cue.endMs : timestampToMs(cue.endTime), format);
    const settings = cue.settings ? ` ${cue.settings}` : '';
    const text = (cue.text || '').trim();

    blocks.push(`${id}\n${start} --> ${end}${settings}\n${text}`);
  }

  return blocks.join('\n\n') + '\n';
}

/**
 * Validates decoded subtitle content for structural integrity, timing sanity, and corruption.
 * Rejects HTML/JSON error pages, empty files, and files with zero valid cues.
 *
 * @param {Buffer|string} rawInput
 * @param {object} [options]
 * @returns {{ valid: boolean, format: string, cueCount: number, errors: string[], warnings: string[] }}
 */
function validateSubtitleContent(rawInput, options = {}) {
  const errors = [];
  const warnings = [];

  if (!rawInput || (typeof rawInput === 'string' && !rawInput.trim()) || (Buffer.isBuffer(rawInput) && rawInput.length === 0)) {
    return { valid: false, format: 'unknown', cueCount: 0, errors: ['Subtitle content is empty'], warnings };
  }

  if (Buffer.isBuffer(rawInput) && isBitmapSubtitleBuffer(rawInput, options.filename)) {
    return { valid: true, format: 'bitmap', cueCount: 0, errors: [], warnings: ['Bitmap subtitle track (not text-editable)'] };
  }

  const text = decodeSubtitleBuffer(rawInput, options).trim();
  if (!text || text.length < 10) {
    return { valid: false, format: 'unknown', cueCount: 0, errors: ['Subtitle content is too short or empty'], warnings };
  }

  const lowerHead = text.slice(0, 512).toLowerCase();
  if (lowerHead.startsWith('<!doctype html') || lowerHead.startsWith('<html') || lowerHead.includes('<head>') || lowerHead.includes('cloudflare')) {
    return { valid: false, format: 'html', cueCount: 0, errors: ['Content is an HTML error/challenge page, not a subtitle'], warnings };
  }
  if (lowerHead.startsWith('{') && (lowerHead.includes('"error"') || lowerHead.includes('"message"') || lowerHead.includes('"status"'))) {
    return { valid: false, format: 'json', cueCount: 0, errors: ['Content is a JSON API error response, not a subtitle'], warnings };
  }

  const { cues, format } = parseSubtitles(text, options);
  if (!cues || cues.length === 0) {
    return { valid: false, format, cueCount: 0, errors: ['No valid subtitle cues or timestamps found'], warnings };
  }

  let invalidTimingCount = 0;
  let outOfOrderCount = 0;
  let overlapCount = 0;
  let longDurationCount = 0;
  let emptyCueCount = 0;

  let prevStartMs = -1;
  let prevEndMs = -1;

  for (const cue of cues) {
    if (cue.startMs < 0 || cue.endMs <= cue.startMs) {
      invalidTimingCount++;
    }
    if (prevStartMs >= 0 && cue.startMs < prevStartMs) {
      outOfOrderCount++;
    }
    if (prevEndMs >= 0 && cue.startMs < prevEndMs) {
      overlapCount++;
    }
    if (cue.endMs - cue.startMs > 30000) {
      longDurationCount++;
    }
    if (!cue.text || !cue.text.trim()) {
      emptyCueCount++;
    }
    prevStartMs = cue.startMs;
    prevEndMs = Math.max(prevEndMs, cue.endMs);
  }

  if (invalidTimingCount > 0) warnings.push(`${invalidTimingCount} cue(s) with invalid or zero/negative duration`);
  if (outOfOrderCount > 0) warnings.push(`${outOfOrderCount} out-of-order timestamp(s)`);
  if (overlapCount > 0) warnings.push(`${overlapCount} overlapping cue(s)`);
  if (longDurationCount > 0) warnings.push(`${longDurationCount} cue(s) longer than 30 seconds`);
  if (emptyCueCount > 0) warnings.push(`${emptyCueCount} empty dialogue cue(s)`);

  // If > 50% of cues have broken timestamps, consider the file corrupted
  if (invalidTimingCount > cues.length * 0.5) {
    errors.push('Majority of subtitle cues have corrupted timestamps');
  }

  return {
    valid: errors.length === 0,
    format,
    cueCount: cues.length,
    errors,
    warnings
  };
}

module.exports = {
  decodeSubtitleBuffer,
  readSubtitleFile,
  timestampToMs,
  msToTimestamp,
  protectTags,
  restoreTags,
  parseSubtitles,
  serializeSubtitles,
  isBitmapSubtitleBuffer,
  detectSubtitleFormat,
  validateSubtitleContent
};
