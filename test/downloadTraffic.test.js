const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const { getSetting, invalidateSettingsCache } = require('../server/utils/settings');
const { accumulateClientTraffic } = require('../server/services/downloadClientService');

describe('Persistent Download Traffic Accumulator', () => {
  const testClientId = 'test-traffic-client-99999';
  const prevSetting = db.prepare("SELECT value FROM settings WHERE key = 'download_traffic_totals'").get()?.value ?? null;

  after(() => {
    if (prevSetting === null) {
      db.prepare("DELETE FROM settings WHERE key = 'download_traffic_totals'").run();
    } else {
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('download_traffic_totals', ?)").run(prevSetting);
    }
    invalidateSettingsCache();
  });

  it('accumulates deltas and preserves total traffic across client counter resets', () => {
    // 1. Initial sample: 1000 DL, 200 UP
    let state = accumulateClientTraffic(testClientId, { dl_info_data: 1000, up_info_data: 200 });
    assert.strictEqual(state.totalDl, 1000);
    assert.strictEqual(state.totalUp, 200);

    // 2. Normal growth in same session: +500 DL, +100 UP
    state = accumulateClientTraffic(testClientId, { dl_info_data: 1500, up_info_data: 300 });
    assert.strictEqual(state.totalDl, 1500);
    assert.strictEqual(state.totalUp, 300);

    // 3. Download client restarts (session counters drop to 400 DL, 50 UP)
    state = accumulateClientTraffic(testClientId, { dl_info_data: 400, up_info_data: 50 });
    assert.strictEqual(state.totalDl, 1900);
    assert.strictEqual(state.totalUp, 350);

    // 4. Verify persisted in SQLite settings table
    invalidateSettingsCache();
    const persisted = JSON.parse(getSetting('download_traffic_totals') || '{}');
    assert.strictEqual(persisted[testClientId].totalDl, 1900);
    assert.strictEqual(persisted[testClientId].totalUp, 350);
  });
});
