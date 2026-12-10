const test = require('node:test');
const assert = require('node:assert/strict');
const { safeLogValue } = require('../server/utils/safeLog');

test('safeLogValue escapes CR/LF while preserving diagnostic text', () => {
  assert.equal(safeLogValue('line one\r\nline two'), 'line one\\r\\nline two');
});

test('safeLogValue renders structured and error diagnostics without raw newlines', () => {
  assert.equal(safeLogValue({ message: 'bad\r\ninput' }), '{"message":"bad\\r\\ninput"}');
  const errorText = safeLogValue(new Error('bad\r\ninput'));
  assert.match(errorText, /^Error: bad\\r\\ninput(?:\\n|$)/);
  assert.doesNotMatch(errorText, /[\r\n]/);
});
