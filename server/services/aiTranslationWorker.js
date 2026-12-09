const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const axios = require('axios');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const db = require('../config/database');
const taskRegistry = require('./taskRegistry');
const eventBus = require('./eventBus');
const { runWithConcurrency } = require('../utils/concurrency');
const { registerJob } = require('../utils/cronRegistry');
const { LANG_CODE } = require('../routes/library/helpers');
const { decodeSubtitleBuffer } = require('./subtitles/parser');
const { syncMovieSubtitles, syncEpisodeSubtitles } = require('./subtitles/sync');


const cleanSrtContent = (text) => {
  if (!text) return '';
  let cleaned = String(text).trim();

  // Strip Markdown code fence blocks (```srt ... ``` or ``` ...)
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z0-9_-]*\r?\n/, '');
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.replace(/\r?\n```\s*$/, '');
  }

  // Strip any AI conversational preamble before the first SRT sequence number
  const cueStart = cleaned.search(/(?:^|\n)\s*1\s*\r?\n\s*\d{2}:\d{2}:\d{2}/);
  if (cueStart > 0) {
    cleaned = cleaned.substring(cueStart).trim();
  }

  return cleaned.trim() + '\n';
};

const translateWithGemini = async (text, targetLang, apiKey) => {
  const modelName = db.prepare("SELECT value FROM settings WHERE key = 'geminiModel'").get()?.value || 'gemini-2.5-flash';
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: modelName });
  const prompt = `You are a professional subtitle translator. Translate the following SRT file from English to ${targetLang}. 
Keep the SRT formatting exactly the same (timestamps and sequence numbers). Do not add any extra text or conversational response, output ONLY the translated SRT content.

${text}`;
  const result = await model.generateContent(prompt);
  return cleanSrtContent(result.response.text());
};

const translateWithGoogleTranslate = async (text, targetLang) => {
  const target = LANG_CODE[targetLang] || (typeof targetLang === 'string' && targetLang.length === 2 ? targetLang.toLowerCase() : 'nl');

  // Split SRT into lines
  const lines = text.split('\n');
  const translatedLines = [];

  // Collect text lines with their indices for batch translation
  const textIndices = [];
  const textContents = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\d+$/.test(line.trim()) || /^\d{2}:\d{2}:\d{2}/.test(line.trim()) || line.trim() === '') {
      translatedLines[i] = line;
    } else {
      textIndices.push(i);
      textContents.push(line);
    }
  }

  // Translate lines using GET. Uses recursive halving: if a batch gets a 400
  // (too long/malformed) it splits in half and retries, eventually falling
  // back to one line at a time. Retries on 429 with exponential backoff.
  const gtxTranslate = async (lines, targetCode, retries = 4) => {
    if (lines.length === 0) return [];
    const q = lines.join('\n');
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const res = await axios.get('https://translate.googleapis.com/translate_a/single', {
          params: { client: 'gtx', sl: 'en', tl: targetCode, dt: 't', q },
          timeout: 12000
        });
        const segments = res.data?.[0] || [];
        let fullText = '';
        for (const seg of segments) fullText += (seg?.[0] || '');
        // Split translated text back into lines — Google preserves \n
        const parts = fullText.split('\n');
        return lines.map((orig, i) => parts[i]?.trim() || orig);
      } catch (err) {
        const status = err?.response?.status;
        if (status === 429) {
          if (attempt < retries - 1) {
            const wait = 3000 * Math.pow(2, attempt);
            console.warn(`[GoogleTranslate] Rate limit (429) encountered, retrying in ${wait}ms...`);
            await new Promise(r => setTimeout(r, wait));
            continue;
          }
          throw new Error('Google Translate rate limit exceeded (429). Please wait or use an AI translation provider.', { cause: err });
        }
        // 400/413/other: if more than one line, split in half and retry each half
        if (lines.length > 1) {
          const mid = Math.ceil(lines.length / 2);
          await new Promise(r => setTimeout(r, 400));
          const left = await gtxTranslate(lines.slice(0, mid), targetCode, retries);
          await new Promise(r => setTimeout(r, 400));
          const right = await gtxTranslate(lines.slice(mid), targetCode, retries);
          return [...left, ...right];
        }
        // Single line still failing — keep the original
        console.warn(`[GoogleTranslate] Failed to translate line, keeping original: ${err?.message}`);
        return lines;
      }
    }
    return lines; // fallback: return originals if all retries exhausted
  };

  const BATCH_SIZE = 5;
  for (let b = 0; b < textContents.length; b += BATCH_SIZE) {
    const batch = textContents.slice(b, b + BATCH_SIZE);
    const translated = await gtxTranslate(batch, target);
    for (let j = 0; j < batch.length; j++) {
      translatedLines[textIndices[b + j]] = translated[j] ?? batch[j];
    }
    if (b + BATCH_SIZE < textContents.length) {
      await new Promise(r => setTimeout(r, 300));
    }
  }

  return translatedLines.join('\n');
};

const translateWithDeepSeek = async (text, targetLang, apiKey) => {
  const prompt = `You are a professional subtitle translator. Translate the following SRT file from English to ${targetLang}. 
Keep the SRT formatting exactly the same (timestamps and sequence numbers). Do not add any extra text or conversational response, output ONLY the translated SRT content.

${text}`;
  const res = await axios.post('https://api.deepseek.com/v1/chat/completions', {
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: prompt }]
  }, {
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    timeout: 60000
  });
  return cleanSrtContent(res.data.choices[0].message.content);
};

const translateWithClaude = async (text, targetLang, apiKey) => {
  const modelName = db.prepare("SELECT value FROM settings WHERE key = 'claudeModel'").get()?.value || 'claude-3-haiku-20240307';
  const prompt = `You are a professional subtitle translator. Translate the following SRT file from English to ${targetLang}. 
Keep the SRT formatting exactly the same (timestamps and sequence numbers). Do not add any extra text or conversational response, output ONLY the translated SRT content.

${text}`;
  const res = await axios.post('https://api.anthropic.com/v1/messages', {
    model: modelName,
    max_tokens: 4096,
    messages: [{ role: 'user', content: prompt }]
  }, {
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
    timeout: 60000
  });
  return cleanSrtContent(res.data.content[0].text);
};

const { parseSubtitles, serializeSubtitles } = require('./subtitles/parser');
const { getTranslationProvider, createCueBatches } = require('./subtitles/translationProviders');

/**
 * Centralized translation dispatch — reads provider & API keys from DB settings
 * and routes through the robust parser and provider abstraction.
 *
 * @param {string} srtContent - Raw SRT text to translate
 * @param {string} targetLang - Target language name (e.g. 'Dutch', 'French')
 * @param {object} [overrides] - Optional overrides: { provider, geminiApiKey, deepseekApiKey, claudeApiKey }
 * @returns {Promise<string>} Translated SRT text
 */
const translateWithProvider = async (srtContent, targetLang, overrides = {}) => {
  const { cues, format, header } = parseSubtitles(srtContent);
  if (!cues || cues.length === 0) return srtContent;

  const providerInstance = getTranslationProvider(overrides.provider, overrides);
  const batchSize = providerInstance.name === 'googleTranslate' ? 20 : 60;
  const batches = createCueBatches(cues, batchSize);

  const translatedCues = [];
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const translatedBatch = await providerInstance.translateBatch(batch, 'English', targetLang, overrides);
    for (let j = 0; j < batch.length; j++) {
      const originalCue = batch[j];
      const transResult = translatedBatch.find(t => String(t.id) === String(originalCue.id)) || translatedBatch[j];
      translatedCues.push({
        ...originalCue,
        text: transResult?.text || originalCue.text
      });
    }
    if (i < batches.length - 1) {
      const pacingMs = providerInstance.name === 'gemini' ? 3500 : (providerInstance.name === 'googleTranslate' ? 800 : 1000);
      await new Promise(r => setTimeout(r, pacingMs));
    }
  }

  const serialized = serializeSubtitles(translatedCues, format, header);

  // Step 17: Post-translation verification
  const verification = parseSubtitles(serialized);
  if (!verification.cues || verification.cues.length === 0) {
    throw new Error('Post-translation verification failed: serialized output contains 0 valid cues');
  }
  if (verification.cues.length !== cues.length) {
    console.warn(`[AITranslator] Post-translation verification notice: cue count difference (original=${cues.length}, verified=${verification.cues.length})`);
  }

  return serialized;
};

const translateSubtitles = async () => {
  const provider = db.prepare("SELECT value FROM settings WHERE key = 'translationProvider'").get();
  const geminiApiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'geminiApiKey'").get();
  const deepseekApiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'deepseekApiKey'").get();
  const claudeApiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'claudeApiKey'").get();
  const targetLangRow = db.prepare("SELECT value FROM settings WHERE key = 'targetLang'").get();

  const activeProvider = (provider && provider.value) || 'gemini';
  const targetLang = targetLangRow && targetLangRow.value ? targetLangRow.value : 'Dutch';

  const providerChecks = {
    gemini: { key: geminiApiKeyRow, name: 'Gemini API Key' },
    deepseek: { key: deepseekApiKeyRow, name: 'DeepSeek API Key' },
    claude: { key: claudeApiKeyRow, name: 'Claude API Key' },
  };

  if (providerChecks[activeProvider] && (!providerChecks[activeProvider].key || !providerChecks[activeProvider].key.value)) {
    throw new Error(`${providerChecks[activeProvider].name} missing. Please set it in Settings.`);
  }

  const langCode = LANG_CODE[targetLang] || 'nl';

  const translateFile = async (filePath, displayName, seasonNum, episodeNum) => {
    if (!fs.existsSync(filePath)) return null;

    const parsedPath = path.parse(filePath);
    const dir = parsedPath.dir;
    const enSubPath = path.join(dir, `${parsedPath.name}.en.srt`);

    // Find English subtitle — try exact name match first, then SxxExx pattern for episodes
    let enSub = null;
    if (fs.existsSync(enSubPath)) {
      enSub = enSubPath;
    } else if (seasonNum !== undefined && episodeNum !== undefined) {
      try {
        const files = fs.readdirSync(dir);
        const matchStr1 = `s${String(seasonNum).padStart(2, '0')}e${String(episodeNum).padStart(2, '0')}`;
        const matchStr2 = `${seasonNum}x${String(episodeNum).padStart(2, '0')}`;
        const found = files.find(f => {
          const fLower = f.toLowerCase();
          return fLower.endsWith('.en.srt') && (fLower.includes(matchStr1) || fLower.includes(matchStr2));
        });
        if (found) enSub = path.join(dir, found);
      } catch { /* ignore */ }
    }

    if (!enSub) return null;

    // Determine target path from the found English subtitle name
    const enParsed = path.parse(enSub);
    const baseClean = enParsed.name.replace(/\.en$/i, '').replace(/\.+$/, '');
    const safeLang = (String(langCode || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '')) || 'nl';
    const targetSub = path.join(dir, `${baseClean}.${safeLang}.srt`);
    if (fs.existsSync(targetSub)) {
      try {
        const existingBuf = fs.readFileSync(targetSub);
        const isCorrupt = existingBuf.length >= 4 && existingBuf[0] === 0x50 && existingBuf[1] === 0x4B;
        if (!isCorrupt && existingBuf.length > 50) return null;
        console.log(`[AITranslator] Existing target subtitle ${targetSub} is corrupt (raw zip) — re-translating...`);
      } catch { /* proceed */ }
    }

    const rawBuf = fs.readFileSync(enSub);
    const enSrtContent = decodeSubtitleBuffer(rawBuf);

    if (!enSrtContent || enSrtContent.startsWith('PK') || enSrtContent.length < 10) {
      console.warn(`[AITranslator] English subtitle for ${displayName} is corrupt or not valid text (${enSub}) — skipping translation`);
      return null;
    }

    console.log(`[AITranslator] Translating subtitles for ${displayName} into ${targetLang} (via ${activeProvider})...`);
    
    const rawTranslated = await translateWithProvider(enSrtContent, targetLang, {
      provider: activeProvider,
      geminiApiKey: geminiApiKeyRow?.value,
      deepseekApiKey: deepseekApiKeyRow?.value,
      claudeApiKey: claudeApiKeyRow?.value
    });

    const translatedText = cleanSrtContent(rawTranslated);

    if (!translatedText || translatedText.length < 10) {
      console.warn(`[AITranslator] Translation returned empty result for ${displayName} — skipping write`);
      return null;
    }

    // Atomic write: temp file + rename so a crash never leaves a torn/partial subtitle
    // that would block future retries (existing files are skipped).
    const tmpPath = `${targetSub}.tmp`;
    fs.writeFileSync(tmpPath, translatedText);
    fs.renameSync(tmpPath, targetSub);
    console.log(`[AITranslator] Successfully translated and saved ${targetSub}`);
    return displayName;
  };

  // Process movies
  const movies = db.prepare("SELECT * FROM movies WHERE status = 'downloaded' AND file_path IS NOT NULL").all();
  let translatedCount = 0;
  
  const processMovie = async (movie) => {
    try {
      const result = await translateFile(movie.file_path, movie.title);
      if (result) {
        await syncMovieSubtitles(movie.id, movie.file_path);
        eventBus.success('Subtitle translated', { title: movie.title, type: 'movie', language: targetLang });
        translatedCount++;
      }
    } catch (err) {
      console.error(`[AITranslator] Failed to translate ${movie.title}:`, err.message);
      eventBus.error(`Subtitle translation failed: ${movie.title}`, { title: movie.title, type: 'movie', error: err.message });
    }
  };

  await runWithConcurrency(movies, 2, processMovie);

  // Process TV show episodes
  const episodes = db.prepare("SELECT e.*, s.title as show_title FROM episodes e JOIN shows s ON e.show_id = s.id WHERE e.status = 'downloaded' AND e.file_path IS NOT NULL").all();
  
  const processEpisode = async (ep) => {
    try {
      const label = `${ep.show_title} S${String(ep.season_number).padStart(2, '0')}E${String(ep.episode_number).padStart(2, '0')}`;
      const result = await translateFile(ep.file_path, label, ep.season_number, ep.episode_number);
      if (result) {
        await syncEpisodeSubtitles(ep.id, ep.file_path);
        eventBus.success('Subtitle translated', { title: label, type: 'episode', language: targetLang });
        translatedCount++;
      }
    } catch (err) {
      console.error(`[AITranslator] Failed to translate ${ep.show_title} S${ep.season_number}E${ep.episode_number}:`, err.message);
      eventBus.error(`Subtitle translation failed: ${ep.show_title} S${ep.season_number}E${ep.episode_number}`, { title: `${ep.show_title} S${ep.season_number}E${ep.episode_number}`, type: 'episode', error: err.message });
    }
  };

  await runWithConcurrency(episodes, 2, processEpisode);

  if (translatedCount > 0) {
    console.log(`[AITranslator] Translated ${translatedCount} subtitle(s) into ${targetLang}`);
  }
};

const init = () => {
  const cronExp = '55 */12 * * *'; // Every 12 hours at :55
  
  taskRegistry.registerTask(
    'ai_translator', 
    'AI Subtitle Translator', 
    'Translates downloaded English subtitles into the target language.',
    cronExp,
    translateSubtitles
  );

  const job = cron.schedule(cronExp, () => taskRegistry.executeTask('ai_translator'));
  registerJob(job);
  console.log('[AITranslator] Scheduler initialized.');
};

module.exports = {
  init,
  translateSubtitles,
  translateWithProvider,
  translateWithGemini,
  translateWithGoogleTranslate,
  translateWithDeepSeek,
  translateWithClaude
};
