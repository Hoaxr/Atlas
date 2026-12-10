const test = require('node:test');
const assert = require('node:assert/strict');
const notificationService = require('../server/services/notificationService');

test('stripEpisodeSuffix removes season and episode text in linear scans', () => {
  assert.equal(notificationService.stripEpisodeSuffix('Example Show S01E02 - Episode'), 'Example Show');
  assert.equal(notificationService.stripEpisodeSuffix('Example Show'), 'Example Show');
  assert.equal(notificationService.stripEpisodeSuffix(`Example${' '.repeat(10000)}S${'0'.repeat(10000)}E02`), 'Example');
});
