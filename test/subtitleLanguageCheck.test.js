const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSubtitleLanguage, detectSubtitleLanguage } = require('../server/services/subtitles/languageCheck');

const makeSrt = (lines) => lines.map((text, i) => {
  const start = String(i * 3 + 1).padStart(2, '0');
  return `${i + 1}\n00:00:${start},000 --> 00:00:${start},900\n${text}\n`;
}).join('\n');

const DUTCH_LINES = [
  'Ik weet niet wat er is gebeurd.',
  'Hij heeft het niet gedaan, dat weet ik zeker.',
  'We moeten naar de politie gaan, nu meteen.',
  'Wat bedoel je daarmee?',
  'Ik ben bang dat hij het niet gaat redden.',
  'Dat is niet goed, we moeten iets doen.',
  'Waar is hij nu? Ik kan hem niet vinden.',
  'Ik zie hem daar bij de deur staan.',
  'Zeg niets, hou je mond en luister.',
  'Het is al laat, we moeten gaan.',
  'Heb je het wapen gezien dat hij had?',
  'Nee, ik heb niets gezien vannacht.'
];

const ENGLISH_LINES = [
  'I do not know what happened here.',
  'He did not do it, I know that for sure.',
  'We have to go to the police right now.',
  'What do you mean by that?',
  'I am afraid he is not going to make it.',
  'That is not good, we have to do something.',
  'Where is he now? I cannot find him.',
  'I see him standing there by the door.',
  'Say nothing, keep quiet and listen to me.',
  'It is already late, we have to go.',
  'Did you see the gun that he was holding?',
  'No, I did not see anything last night.'
];

const VIETNAMESE_LINES = [
  'Tôi không biết chuyện gì đã xảy ra.',
  'Anh ấy không làm điều đó, tôi chắc chắn.',
  'Chúng ta phải đến gặp cảnh sát ngay bây giờ.',
  'Bạn có ý gì khi nói như vậy?',
  'Tôi sợ rằng anh ấy sẽ không qua khỏi.',
  'Điều đó không tốt, chúng ta phải làm gì đó.',
  'Bây giờ anh ấy đang ở đâu? Tôi không thể tìm thấy.',
  'Tôi thấy anh ấy đứng đó cạnh cửa.',
  'Đừng nói gì, hãy im lặng và lắng nghe.',
  'Đã muộn rồi, chúng ta phải đi.',
  'Bạn có thấy khẩu súng anh ấy cầm không?',
  'Không, đêm qua tôi không thấy gì cả.'
];

test('Subtitle language validation', async (t) => {
  await t.test('accepts matching-language subtitles', () => {
    const nl = validateSubtitleLanguage(makeSrt(DUTCH_LINES), 'nl');
    assert.strictEqual(nl.ok, true, nl.reason);

    const en = validateSubtitleLanguage(makeSrt(ENGLISH_LINES), 'en');
    assert.strictEqual(en.ok, true, en.reason);

    const vi = validateSubtitleLanguage(makeSrt(VIETNAMESE_LINES), 'vi');
    assert.strictEqual(vi.ok, true, vi.reason);
  });

  await t.test('rejects English content labelled as Dutch', () => {
    const res = validateSubtitleLanguage(makeSrt(ENGLISH_LINES), 'nl');
    assert.strictEqual(res.ok, false);
    assert.match(res.reason, /English|Dutch/);
  });

  await t.test('rejects a partially translated Dutch/Vietnamese subtitle', () => {
    const mixed = [
      ...DUTCH_LINES.slice(0, 4),
      ...VIETNAMESE_LINES.slice(0, 6),
      ...DUTCH_LINES.slice(4, 8)
    ];
    const res = validateSubtitleLanguage(makeSrt(mixed), 'nl');
    assert.strictEqual(res.ok, false);
    assert.match(res.reason, /Vietnamese/);
  });

  await t.test('rejects a partially translated Dutch/English subtitle', () => {
    const mixed = [
      ...DUTCH_LINES.slice(0, 4),
      ...ENGLISH_LINES.slice(0, 8),
      ...DUTCH_LINES.slice(4, 8)
    ];
    const res = validateSubtitleLanguage(makeSrt(mixed), 'nl');
    assert.strictEqual(res.ok, false);
    assert.match(res.reason, /partially translated|English/);
  });

  await t.test('rejects non-Latin script mismatches for Latin languages', () => {
    const cyrillic = Array.from({ length: 8 }, (_, i) => `Это тестовая строка номер ${i + 1} для проверки.`);
    const res = validateSubtitleLanguage(makeSrt(cyrillic), 'nl');
    assert.strictEqual(res.ok, false);
    assert.match(res.reason, /cyrillic/);
  });

  await t.test('ignores short snippets, credits and music cues', () => {
    const tiny = makeSrt(['Hallo.', 'Dag.', 'Ja.', 'Nee.', 'Oké.']);
    assert.strictEqual(validateSubtitleLanguage(tiny, 'nl').ok, true);

    const withCredits = makeSrt([
      ...DUTCH_LINES,
      'Subtitles by OpenSubtitles.com',
      '♪ onheilspellende muziek ♪'
    ]);
    assert.strictEqual(validateSubtitleLanguage(withCredits, 'nl').ok, true);
  });

  await t.test('skips unknown/undetermined language codes', () => {
    assert.strictEqual(validateSubtitleLanguage(makeSrt(ENGLISH_LINES), 'und').ok, true);
    assert.strictEqual(validateSubtitleLanguage(makeSrt(ENGLISH_LINES), '').ok, true);
  });
});

test('Subtitle language detection', async (t) => {
  await t.test('detects English, Dutch and Vietnamese content', () => {
    const en = detectSubtitleLanguage(makeSrt(ENGLISH_LINES));
    assert.strictEqual(en.langCode, 'en', JSON.stringify(en.scores));
    assert.ok(en.confidence >= 0.4);

    const nl = detectSubtitleLanguage(makeSrt(DUTCH_LINES));
    assert.strictEqual(nl.langCode, 'nl', JSON.stringify(nl.scores));
    assert.ok(nl.confidence >= 0.4);

    const vi = detectSubtitleLanguage(makeSrt(VIETNAMESE_LINES));
    assert.strictEqual(vi.langCode, 'vi');
  });

  await t.test('detects non-Latin scripts when unambiguous', () => {
    const korean = Array.from({ length: 8 }, (_, i) => `이것은 테스트 문장 번호 ${i + 1} 입니다.`);
    assert.strictEqual(detectSubtitleLanguage(makeSrt(korean)).langCode, 'ko');
  });

  await t.test('returns null when the language is not confidently identifiable', () => {
    const unknown = Array.from({ length: 12 }, (_, i) => `Xylophone quasar zenith ${i} plinth grommet flew.`);
    assert.strictEqual(detectSubtitleLanguage(makeSrt(unknown)).langCode, null);
    assert.strictEqual(detectSubtitleLanguage(makeSrt(['Ja.', 'Nee.'])).langCode, null);
    assert.strictEqual(detectSubtitleLanguage('').langCode, null);
  });
});
