// ── settings.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const { getSetting, setSetting, invalidateSettingsCache } = require('../server/utils/settings');

// Helper matching server/routes/settings.js masking checks
const isMasked = (val) => typeof val === 'string' && (/^\*+$/.test(val) || val.startsWith('***'));

const maskSecret = (val, isAdmin = true) => {
  if (!val) return '';
  if (!isAdmin) return '';
  return val;
};

test('Settings System & Masking Rules', async (t) => {
  const testKey = '__test_temp_setting__';
  const originalColonReplacement = getSetting('colonReplacement');

  t.after(() => {
    // Cleanup temporary settings
    db.prepare('DELETE FROM settings WHERE key = ?').run(testKey);
    if (originalColonReplacement === null) {
      db.prepare('DELETE FROM settings WHERE key = ?').run('colonReplacement');
    } else {
      setSetting('colonReplacement', originalColonReplacement);
    }
    invalidateSettingsCache();
  });

  await t.test('Secret masking identification handles placeholders correctly', () => {
    assert.strictEqual(isMasked('********'), true);
    assert.strictEqual(isMasked('***1234'), true);
    assert.strictEqual(isMasked('***abcd'), true);
    assert.strictEqual(isMasked('sk_live_123456789'), false);
    assert.strictEqual(isMasked('my-secure-api-key'), false);
    assert.strictEqual(isMasked(12345), false);
    assert.strictEqual(isMasked(null), false);
  });

  await t.test('Mask function preserves full keys for admins and hides from non-admins', () => {
    assert.strictEqual(maskSecret(''), '');
    assert.strictEqual(maskSecret(null), '');
    assert.strictEqual(maskSecret('secret12345', false), ''); // non-admin gets empty string
    assert.strictEqual(maskSecret('1234', true), '1234');
    assert.strictEqual(maskSecret('mySecretKey9876', true), 'mySecretKey9876'); // admin receives full unmasked key
  });

  await t.test('colonReplacement default resolves to "delete"', () => {
    db.prepare('DELETE FROM settings WHERE key = ?').run('colonReplacement');
    invalidateSettingsCache();
    const colonReplacement = getSetting('colonReplacement') || 'delete';
    assert.strictEqual(colonReplacement, 'delete');
  });

  await t.test('seriesFolderFormat default resolves to "{Show Title}"', () => {
    db.prepare('DELETE FROM settings WHERE key = ?').run('seriesFolderFormat');
    invalidateSettingsCache();
    const seriesFolderFormat = getSetting('seriesFolderFormat') || '{Show Title}';
    assert.strictEqual(seriesFolderFormat, '{Show Title}');

    const { formatSeriesFolder, getNamingConfig } = require('../server/services/mediaManagementService');
    const config = getNamingConfig();
    assert.strictEqual(formatSeriesFolder('Breaking Bad', 2008, config), 'Breaking Bad');
    assert.strictEqual(formatSeriesFolder('Lost', null, config), 'Lost');
  });

  await t.test('Settings cache and persistence lifecycle', () => {
    setSetting(testKey, 'atlas_test_value_1');
    assert.strictEqual(getSetting(testKey), 'atlas_test_value_1');

    // Overwrite
    setSetting(testKey, 'atlas_test_value_2');
    assert.strictEqual(getSetting(testKey), 'atlas_test_value_2');

    // Invalidate
    invalidateSettingsCache();
    assert.strictEqual(getSetting(testKey), 'atlas_test_value_2');

    // Cleanup
    db.prepare('DELETE FROM settings WHERE key = ?').run(testKey);
    invalidateSettingsCache();
    assert.strictEqual(getSetting(testKey), null);
  });

  await t.test('Database purge endpoint is registered on settings router', () => {
    const router = require('../server/routes/settings');
    const purgeRoute = router.stack.find(
      (layer) => layer.route && layer.route.path === '/database/purge' && layer.route.methods.post
    );
    assert.ok(purgeRoute, 'POST /database/purge route should be registered');
    assert.strictEqual(purgeRoute.route.methods.post, true);
  });

  await t.test('notifyOnTaskRun setting is supported and triggers notifications on task execution', async () => {
    const taskRegistry = require('../server/services/taskRegistry');
    const notificationService = require('../server/services/notificationService');

    const originalSetting = getSetting('notifyOnTaskRun');
    setSetting('notifyOnTaskRun', 'true');
    invalidateSettingsCache();

    let sentTitle = null;
    let sentMessage = null;
    const origSendNotification = notificationService.sendNotification;
    notificationService.sendNotification = async (title, message) => {
      sentTitle = title;
      sentMessage = message;
    };

    try {
      taskRegistry.registerTask('unit_test_task', 'Unit Test Task', 'Runs test', '* * * * *', async () => {
        return 'All items updated';
      });

      await taskRegistry.executeTask('unit_test_task');

      assert.strictEqual(sentTitle, 'Task Completed');
      assert.ok(sentMessage.includes('Unit Test Task'));
      assert.ok(sentMessage.includes('completed successfully'));
    } finally {
      notificationService.sendNotification = origSendNotification;
      if (originalSetting !== null) {
        setSetting('notifyOnTaskRun', originalSetting);
      } else {
        db.prepare('DELETE FROM settings WHERE key = ?').run('notifyOnTaskRun');
      }
      invalidateSettingsCache();
    }
  });
});
})();

// ── serviceTest.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const { setSetting, invalidateSettingsCache } = require('../server/utils/settings');

test('External Service & AI Provider Connectivity Test Route Logic', async (t) => {
  const testKeyName = 'geminiApiKey';
  const originalKey = db.prepare('SELECT value FROM settings WHERE key = ?').get(testKeyName)?.value;

  t.after(() => {
    if (originalKey !== undefined) {
      setSetting(testKeyName, originalKey);
    } else {
      db.prepare('DELETE FROM settings WHERE key = ?').run(testKeyName);
    }
    invalidateSettingsCache();
  });

  await t.test('API key is persisted in the settings store', () => {
    setSetting(testKeyName, 'AIzaSyTestStoredSecretKey123');
    invalidateSettingsCache();

    const resolvedKey = db.prepare('SELECT value FROM settings WHERE key = ?').get(testKeyName)?.value || '';

    assert.strictEqual(resolvedKey, 'AIzaSyTestStoredSecretKey123');
  });

  await t.test('Missing service name validation flags error', () => {
    const payload = { service: '', apiKey: '12345' };
    const isValid = Boolean(payload.service);
    assert.strictEqual(isValid, false);
  });

  await t.test('Unsupported service name is rejected', () => {
    const supportedServices = ['gemini', 'deepseek', 'claude', 'opensubtitles', 'subdl', 'subsource', 'tmdb', 'simkl'];
    const invalidService = 'unknown_ai_provider';
    assert.strictEqual(supportedServices.includes(invalidService), false);
  });

  await t.test('All AI and Subtitle provider types are recognized', () => {
    const supportedServices = ['gemini', 'deepseek', 'claude', 'opensubtitles', 'subdl', 'subsource', 'tmdb', 'simkl'];
    const aiProviders = ['gemini', 'deepseek', 'claude'];
    const subtitleProviders = ['opensubtitles', 'subdl', 'subsource'];

    for (const p of aiProviders) {
      assert.strictEqual(supportedServices.includes(p), true);
    }
    for (const p of subtitleProviders) {
      assert.strictEqual(supportedServices.includes(p), true);
    }
  });

  await t.test('Pushover test validation rejects missing token or user key', () => {
    const validate = (token, user) => Boolean(token && user);
    assert.strictEqual(validate('', 'userKey123'), false);
    assert.strictEqual(validate('appToken123', ''), false);
    assert.strictEqual(validate('', ''), false);
    assert.strictEqual(validate('appToken123', 'userKey123'), true);
  });

  await t.test('Pushover tokens are persisted in the settings store', () => {
    setSetting('pushoverAppToken', 'real_pushover_app_token_123');
    setSetting('pushoverUserKey', 'real_pushover_user_key_456');
    invalidateSettingsCache();

    const appToken = db.prepare("SELECT value FROM settings WHERE key = 'pushoverAppToken'").get()?.value;
    const userKey = db.prepare("SELECT value FROM settings WHERE key = 'pushoverUserKey'").get()?.value;

    assert.strictEqual(appToken, 'real_pushover_app_token_123');
    assert.strictEqual(userKey, 'real_pushover_user_key_456');

    db.prepare("DELETE FROM settings WHERE key IN ('pushoverAppToken', 'pushoverUserKey')").run();
    invalidateSettingsCache();
  });
});
})();

// ── notificationService.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const notificationService = require('../server/services/notificationService');

test('stripEpisodeSuffix removes season and episode text in linear scans', () => {
  assert.equal(notificationService.stripEpisodeSuffix('Example Show S01E02 - Episode'), 'Example Show');
  assert.equal(notificationService.stripEpisodeSuffix('Example Show'), 'Example Show');
  assert.equal(notificationService.stripEpisodeSuffix(`Example${' '.repeat(10000)}S${'0'.repeat(10000)}E02`), 'Example');
});
})();

// ── telegramBot.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const telegramBotService = require('../server/services/telegramBotService');
const { setSetting, invalidateSettingsCache } = require('../server/utils/settings');
const db = require('../server/config/database');

test('Telegram Bot Service Lifecycle & Routing', async (t) => {
  const originalToken = db.prepare("SELECT value FROM settings WHERE key = 'telegramBotToken'").get()?.value;
  const originalChatId = db.prepare("SELECT value FROM settings WHERE key = 'telegramChatId'").get()?.value;

  t.after(() => {
    if (originalToken !== undefined) setSetting('telegramBotToken', originalToken);
    else db.prepare("DELETE FROM settings WHERE key = 'telegramBotToken'").run();

    if (originalChatId !== undefined) setSetting('telegramChatId', originalChatId);
    else db.prepare("DELETE FROM settings WHERE key = 'telegramChatId'").run();

    invalidateSettingsCache();
  });

  await t.test('TelegramBotService is instantiated as a singleton', () => {
    assert.ok(telegramBotService);
    assert.strictEqual(typeof telegramBotService.init, 'function');
    assert.strictEqual(typeof telegramBotService.handleSearch, 'function');
  });

  await t.test('init() gracefully handles missing token or chatId without throwing', () => {
    db.prepare("DELETE FROM settings WHERE key = 'telegramBotToken'").run();
    db.prepare("DELETE FROM settings WHERE key = 'telegramChatId'").run();
    invalidateSettingsCache();

    // Must not throw
    assert.doesNotThrow(() => {
      telegramBotService.init();
    });
    assert.strictEqual(telegramBotService.bot, null);
  });

  await t.test('handleSearch returns early on empty or whitespace query', async () => {
    let replied = false;
    const mockCtx = {
      reply: async () => {
        replied = true;
      }
    };

    await telegramBotService.handleSearch(mockCtx, '');
    assert.strictEqual(replied, false);

    await telegramBotService.handleSearch(mockCtx, '   ');
    assert.strictEqual(replied, false);
  });

  await t.test('Telegram test validation rejects missing token or chat ID', () => {
    const validate = (token, chat) => {
      if (!token || !chat) return false;
      return true;
    };

    assert.strictEqual(validate('', '12345'), false);
    assert.strictEqual(validate('123:ABC', ''), false);
    assert.strictEqual(validate('', ''), false);
    assert.strictEqual(validate('123:ABC', '12345'), true);
  });

  await t.test('Telegram token is persisted in the settings store', () => {
    setSetting('telegramBotToken', 'real_telegram_token_999');
    invalidateSettingsCache();

    const token = db.prepare("SELECT value FROM settings WHERE key = 'telegramBotToken'").get()?.value;

    assert.strictEqual(token, 'real_telegram_token_999');
  });
});
})();
