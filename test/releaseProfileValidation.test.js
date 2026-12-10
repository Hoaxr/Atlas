const test = require('node:test');
const assert = require('node:assert/strict');
const releaseProfilesRouter = require('../server/routes/releaseProfiles');

test('release profile filters are bounded literal terms, not user-supplied regexes', () => {
  const terms = releaseProfilesRouter.validateTerms([
    '  2160p  ',
    'x265',
    '.*',
    '[',
    '',
    42,
    'x'.repeat(101),
  ]);

  assert.deepEqual(terms, ['2160p', 'x265', '.*', '[']);
});
