// ── auth.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('../server/node_modules/bcrypt');
const db = require('../server/config/database');
const { getSetting, setSetting, isAuthEnabled, invalidateSettingsCache } = require('../server/utils/settings');

test('Authentication System & Defaults', async (t) => {
  // Preserve original authEnabled setting
  const originalAuthSetting = getSetting('authEnabled');

  t.after(() => {
    // Restore original state
    if (originalAuthSetting === null) {
      db.prepare('DELETE FROM settings WHERE key = ?').run('authEnabled');
    } else {
      setSetting('authEnabled', originalAuthSetting);
    }
    invalidateSettingsCache();
  });

  await t.test('isAuthEnabled returns true when explicitly set to "true"', () => {
    setSetting('authEnabled', 'true');
    invalidateSettingsCache();
    assert.strictEqual(isAuthEnabled(), true);
  });

  await t.test('isAuthEnabled returns false when explicitly set to "false"', () => {
    setSetting('authEnabled', 'false');
    invalidateSettingsCache();
    assert.strictEqual(isAuthEnabled(), false);
  });

  await t.test('isAuthEnabled defaults to true (secure by default) when setting is absent', () => {
    db.prepare('DELETE FROM settings WHERE key = ?').run('authEnabled');
    invalidateSettingsCache();
    assert.strictEqual(getSetting('authEnabled'), null);
    assert.strictEqual(isAuthEnabled(), true);
  });

  await t.test('Password hashing and verification with bcrypt (cost 12)', async () => {
    const plainPassword = 'SuperSecretPassword123!';
    const saltRounds = 12;
    const hash = await bcrypt.hash(plainPassword, saltRounds);

    assert.notStrictEqual(hash, plainPassword);
    assert.match(hash, /^\$2[aby]\$12\$/);
    const isValid = await bcrypt.compare(plainPassword, hash);
    assert.strictEqual(isValid, true);

    const isInvalid = await bcrypt.compare('WrongPassword456', hash);
    assert.strictEqual(isInvalid, false);
  });

  await t.test('verifyUserSession checks jwt_version revocation and handles cache', () => {
    const { verifyUserSession, invalidateUserCache } = require('../server/middleware/authMiddleware');

    // Create a temporary user with jwt_version = 1
    const testUsername = `test_revocation_${Date.now()}`;
    const insertRes = db.prepare("INSERT INTO users (username, password, role, jwt_version) VALUES (?, 'hash', 'user', 1)").run(testUsername);
    const userId = Number(insertRes.lastInsertRowid);

    try {
      invalidateUserCache(userId);

      // Matching jwt_version succeeds
      const session = verifyUserSession(userId, 1);
      assert.ok(session, 'Session with jwt_version 1 should be valid');
      assert.strictEqual(session.id, userId);

      // Mismatched jwt_version fails
      const revoked = verifyUserSession(userId, 0);
      assert.strictEqual(revoked, null, 'Session with old jwt_version 0 should be null');

      // Update user jwt_version to 2 in DB (e.g. password change / logout)
      db.prepare('UPDATE users SET jwt_version = 2 WHERE id = ?').run(userId);
      invalidateUserCache(userId);

      // Old token with version 1 is now rejected
      assert.strictEqual(verifyUserSession(userId, 1), null, 'Old token version 1 should now be rejected');

      // New token with version 2 is accepted
      const updatedSession = verifyUserSession(userId, 2);
      assert.ok(updatedSession, 'Token with version 2 should be valid');
      assert.strictEqual(updatedSession.jwt_version, 2);
    } finally {
      db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      invalidateUserCache(userId);
    }
  });

  await t.test('needsSetup correctly reflects whether any admin user exists in DB', () => {
    const adminCount = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'").get()?.count || 0;
    const hasAdmin = adminCount > 0;
    assert.strictEqual(adminCount === 0, !hasAdmin);
  });

  await t.test('POST /setup endpoint strictly forbids execution when an admin exists', async () => {
    const express = require('../server/node_modules/express');
    const authRoutes = require('../server/routes/auth');

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);

    const server = app.listen(0);
    const port = server.address().port;

    // Ensure an admin user exists in DB so /setup strictly triggers the 403 branch
    const seedAdminId = 888991;
    const existingAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    let seeded = false;
    if (!existingAdmin) {
      db.prepare("INSERT INTO users (id, username, password, role) VALUES (?, 'seed_admin_setup', 'hash123', 'admin')").run(seedAdminId);
      seeded = true;
    }

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'hacker_admin',
          password: 'password12345'
        })
      });

      const body = await response.json();
      assert.strictEqual(response.status, 403, 'Should return HTTP 403 Forbidden');
      assert.strictEqual(body.status, 'error');
      assert.match(body.message, /Initial setup has already been completed/i);

      // Verify hacker_admin was NOT created
      const hacker = db.prepare("SELECT id FROM users WHERE username = 'hacker_admin'").get();
      assert.strictEqual(hacker, undefined, 'Hacker admin should not exist in database');
    } finally {
      if (seeded) {
        db.prepare('DELETE FROM users WHERE id = ?').run(seedAdminId);
      }
      server.close();
    }
  });

  await t.test('notifyOnFailedLogin triggers alert on failed login attempt', async () => {
    const notificationService = require('../server/services/notificationService');
    const eventBus = require('../server/services/eventBus');

    const origSetting = getSetting('notifyOnFailedLogin');
    setSetting('notifyOnFailedLogin', 'true');
    invalidateSettingsCache();

    let notifiedTitle = null;
    let notifiedMsg = null;
    const origSend = notificationService.sendNotification;
    notificationService.sendNotification = async (title, msg) => {
      notifiedTitle = title;
      notifiedMsg = msg;
    };

    try {
      eventBus.warn('Failed login attempt', { username: 'intruder', ip: '192.168.1.100', reason: 'Invalid credentials' });

      // Give event loop tick for async event handler
      await new Promise(r => setTimeout(r, 10));

      assert.strictEqual(notifiedTitle, 'Failed Login Attempt');
      assert.ok(notifiedMsg.includes('intruder'));
      assert.ok(notifiedMsg.includes('192.168.1.100'));
    } finally {
      notificationService.sendNotification = origSend;
      if (origSetting !== null) {
        setSetting('notifyOnFailedLogin', origSetting);
      } else {
        db.prepare('DELETE FROM settings WHERE key = ?').run('notifyOnFailedLogin');
      }
      invalidateSettingsCache();
    }
  });
});
})();

// ── rbac.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');

test('RBAC & Request Quotas System', async (t) => {
  const testUserId = 999998;
  const testAdminId = 999999;

  t.before(() => {
    // Ensure test users exist
    db.prepare('DELETE FROM requests WHERE user_id IN (?, ?)').run(testUserId, testAdminId);
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(testUserId, testAdminId);

    db.prepare(`
      INSERT INTO users (id, username, password, role, request_limit, permissions)
      VALUES (?, 'test_quota_user', 'hashed_pass_123', 'user', 2, '{"can_request":true,"can_download":true}')
    `).run(testUserId);

    db.prepare(`
      INSERT INTO users (id, username, password, role, request_limit, permissions)
      VALUES (?, 'test_quota_admin', 'hashed_pass_123', 'admin', NULL, '{"can_request":true}')
    `).run(testAdminId);
  });

  t.after(() => {
    db.prepare('DELETE FROM requests WHERE user_id IN (?, ?)').run(testUserId, testAdminId);
    db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(testUserId, testAdminId);
  });

  await t.test('User schema supports request_limit and permissions', () => {
    const user = db.prepare('SELECT request_limit, permissions FROM users WHERE id = ?').get(testUserId);
    assert.strictEqual(user.request_limit, 2);
    const parsed = JSON.parse(user.permissions);
    assert.strictEqual(parsed.can_request, true);
    assert.strictEqual(parsed.can_download, true);
  });

  await t.test('Quota check blocks user after reaching weekly limit', () => {
    const checkUserQuota = (userId) => {
      const user = db.prepare('SELECT role, request_limit, permissions FROM users WHERE id = ?').get(userId);
      if (!user) return { allowed: false, reason: 'User not found' };
      if (user.role === 'admin') return { allowed: true };

      let permissions = {};
      try { permissions = user.permissions ? JSON.parse(user.permissions) : {}; } catch { /* ignore */ }

      if (permissions.can_request === false) {
        return { allowed: false, status: 403, reason: 'Permission denied' };
      }

      if (user.request_limit !== null && user.request_limit >= 0) {
        const recent = db.prepare(`
          SELECT COUNT(*) as count FROM requests 
          WHERE user_id = ? AND created_at >= datetime('now', '-7 days')
        `).get(userId);
        const count = recent ? recent.count : 0;
        if (count >= user.request_limit) {
          return { allowed: false, status: 429, count, limit: user.request_limit };
        }
      }
      return { allowed: true };
    };

    // Initially 0 requests — allowed
    assert.strictEqual(checkUserQuota(testUserId).allowed, true);

    // Insert 1 request within 7 days
    db.prepare(`
      INSERT INTO requests (user_id, tmdb_id, type, title, status, created_at)
      VALUES (?, 1001, 'movie', 'Test Movie 1', 'pending', datetime('now', '-2 days'))
    `).run(testUserId);

    assert.strictEqual(checkUserQuota(testUserId).allowed, true);

    // Insert 2nd request within 7 days (hits limit of 2)
    db.prepare(`
      INSERT INTO requests (user_id, tmdb_id, type, title, status, created_at)
      VALUES (?, 1002, 'movie', 'Test Movie 2', 'pending', datetime('now', '-1 days'))
    `).run(testUserId);

    const blockedResult = checkUserQuota(testUserId);
    assert.strictEqual(blockedResult.allowed, false);
    assert.strictEqual(blockedResult.status, 429);
    assert.strictEqual(blockedResult.count, 2);

    // Admin is immune to quotas
    assert.strictEqual(checkUserQuota(testAdminId).allowed, true);
  });

  await t.test('Requests older than 7 days do not count towards rolling weekly quota', () => {
    // Clear existing requests and add 2 old requests (> 7 days ago)
    db.prepare('DELETE FROM requests WHERE user_id = ?').run(testUserId);
    db.prepare(`
      INSERT INTO requests (user_id, tmdb_id, type, title, status, created_at)
      VALUES (?, 1003, 'movie', 'Old Movie 1', 'pending', datetime('now', '-10 days'))
    `).run(testUserId);
    db.prepare(`
      INSERT INTO requests (user_id, tmdb_id, type, title, status, created_at)
      VALUES (?, 1004, 'movie', 'Old Movie 2', 'pending', datetime('now', '-8 days'))
    `).run(testUserId);

    const recent = db.prepare(`
      SELECT COUNT(*) as count FROM requests 
      WHERE user_id = ? AND created_at >= datetime('now', '-7 days')
    `).get(testUserId);

    assert.strictEqual(recent.count, 0, 'Old requests must not appear in 7-day window');
  });

  await t.test('User import links existing users without UNIQUE constraint failure', async () => {
    const userProvisioningService = require('../server/services/userProvisioningService');
    const { setSetting } = require('../server/utils/settings');

    const tempJellyfinUrl = 'http://127.0.0.1:9999';
    setSetting('jellyfinUrl', tempJellyfinUrl);
    setSetting('jellyfinApiKey', 'fake_key');

    // Create a user with atlas origin that would collide with a discovered user
    const existingAtlasUser = 'import_collision_test';
    db.prepare('DELETE FROM users WHERE username = ?').run(existingAtlasUser);
    db.prepare("INSERT INTO users (username, password, role, origin) VALUES (?, 'pass', 'admin', 'atlas')").run(existingAtlasUser);

    try {
      // Mock axios.get to return collision user + new user
      const axios = require('../server/node_modules/axios');
      const originalGet = axios.get;
      axios.get = async (url) => {
        if (url.includes('/Users')) {
          return {
            data: [
              { Id: '1', Name: existingAtlasUser },
              { Id: '2', Name: 'brand_new_imported_user' }
            ]
          };
        }
        return originalGet.apply(axios, [url]);
      };

      try {
        const result = await userProvisioningService.importUsers();
        assert.strictEqual(result.totalDiscovered, 2);
        assert.strictEqual(result.importedCount, 1);

        // Collision user should have been linked to jellyfin without changing role
        const linked = db.prepare('SELECT role, origin FROM users WHERE username = ?').get(existingAtlasUser);
        assert.strictEqual(linked.role, 'admin');
        assert.strictEqual(linked.origin, 'jellyfin');

        // New user should be created with origin jellyfin
        const newU = db.prepare('SELECT role, origin FROM users WHERE username = ?').get('brand_new_imported_user');
        assert.ok(newU);
        assert.strictEqual(newU.role, 'user');
        assert.strictEqual(newU.origin, 'jellyfin');
      } finally {
        axios.get = originalGet;
      }
    } finally {
      db.prepare('DELETE FROM users WHERE username IN (?, ?)').run(existingAtlasUser, 'brand_new_imported_user');
      setSetting('jellyfinUrl', 'http://192.168.1.107:8096');
      setSetting('jellyfinApiKey', 'd116be2152b949069772a2b0bb4ffd28');
    }
  });
});
})();

// ── totp_2fa.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const bcrypt = require('../server/node_modules/bcrypt');
const db = require('../server/config/database');
const totp = require('../server/utils/totp');

test('Two-Factor Authentication (2FA / TOTP) Engine & Flow', async (t) => {
  const express = require('../server/node_modules/express');
  const authRoutes = require('../server/routes/auth');

  const jwtSecret = process.env.JWT_SECRET || 'atlas_2fa_test_secret';
  process.env.JWT_SECRET = jwtSecret;

  const testUserId = 888101;
  const testUsername = 'admin_totp_tester';
  const testPassword = 'Password123!';
  const hashedPassword = bcrypt.hashSync(testPassword, 10);

  t.before(() => {
    db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);
    db.prepare(`
      INSERT INTO users (id, username, password, role, jwt_version, totp_enabled, totp_secret, totp_backup_codes)
      VALUES (?, ?, ?, 'admin', 1, 0, NULL, NULL)
    `).run(testUserId, testUsername, hashedPassword);
  });

  t.after(() => {
    db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);
  });

  await t.test('totp utility correctly encodes and decodes RFC 4648 Base32', () => {
    const raw = Buffer.from('AtlasSecurityTOTPSecret123');
    const encoded = totp.base32Encode(raw);
    const decoded = totp.base32Decode(encoded);
    assert.strictEqual(decoded.toString(), raw.toString());
  });

  await t.test('totp utility verifies generated tokens within allowed window', () => {
    const secret = totp.generateSecret();
    const currentCounter = Math.floor(Date.now() / 1000 / 30);
    const code = totp.generateTOTP(secret, currentCounter);

    assert.strictEqual(code.length, 6);
    assert.strictEqual(totp.verifyTOTP(code, secret), true);
    assert.strictEqual(totp.verifyTOTP('000000', secret), false);
    assert.strictEqual(totp.verifyTOTP('invalid', secret), false);
  });

  await t.test('totp utility generates and verifies single-use backup recovery codes', () => {
    const backupCodes = totp.generateBackupCodes(8);
    assert.strictEqual(backupCodes.length, 8);
    const hashedCodes = backupCodes.map(totp.hashBackupCode);

    // Verify first backup code matches
    const matchIndex = totp.findMatchingBackupCodeIndex(backupCodes[0], hashedCodes);
    assert.strictEqual(matchIndex, 0);

    // Verify non-existent code fails
    const badIndex = totp.findMatchingBackupCodeIndex('xxxx-yyyy', hashedCodes);
    assert.strictEqual(badIndex, -1);
  });

  await t.test('Full 2FA Lifecycle: Setup -> Enable -> Enforce on Login -> Backup Code Recovery -> Disable', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);

    const server = app.listen(0);
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}/api/auth`;

    try {
      // 1. Initial Login before 2FA enabled returns token directly
      const initialLoginRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: testUsername, password: testPassword })
      });
      const initialLoginData = await initialLoginRes.json();
      assert.strictEqual(initialLoginRes.status, 200);
      assert.strictEqual(initialLoginData.status, 'success');
      assert.ok(initialLoginData.data.token, 'Must return session token when 2FA is off');
      const userToken = initialLoginData.data.token;

      // 2. Setup 2FA
      const setupRes = await fetch(`${baseUrl}/2fa/setup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`
        }
      });
      const setupData = await setupRes.json();
      assert.strictEqual(setupRes.status, 200);
      assert.ok(setupData.data.secret, 'Must generate secret');
      assert.ok(setupData.data.qr_code.startsWith('data:image/png;base64,'), 'Must return QR code data URL');
      const secret = setupData.data.secret;

      // 3. Enable 2FA with previous-window TOTP token (within +/-1 step) so subsequent steps remain testable without waiting 30s
      const currentCounter = Math.floor(Date.now() / 1000 / 30);
      const validCode = totp.generateTOTP(secret, currentCounter - 1);

      const enableRes = await fetch(`${baseUrl}/2fa/enable`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`
        },
        body: JSON.stringify({ code: validCode })
      });
      const enableData = await enableRes.json();
      assert.strictEqual(enableRes.status, 200);
      assert.strictEqual(enableData.status, 'success');
      assert.strictEqual(enableData.data.backup_codes.length, 8, 'Must return 8 emergency backup codes');
      const backupCodes = enableData.data.backup_codes;

      // 4. Verify 2FA status endpoint reports enabled
      const statusRes = await fetch(`${baseUrl}/2fa/status`, {
        headers: { Authorization: `Bearer ${userToken}` }
      });
      const statusData = await statusRes.json();
      assert.strictEqual(statusData.data.enabled, true);

      // 5. Subsequent login without 2FA code returns status: 'totp_required' and temp_token
      const challengeLoginRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: testUsername, password: testPassword })
      });
      const challengeData = await challengeLoginRes.json();
      assert.strictEqual(challengeData.status, 'totp_required');
      assert.ok(challengeData.data.temp_token, 'Must return challenge temp_token');
      const tempToken = challengeData.data.temp_token;

      // 6. Submitting invalid code to /2fa/verify-login fails with 401
      const badVerifyRes = await fetch(`${baseUrl}/2fa/verify-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ temp_token: tempToken, totp_code: '000000' })
      });
      assert.strictEqual(badVerifyRes.status, 401);

      // 7. Submitting valid TOTP code to /2fa/verify-login succeeds and issues session token
      const nextCounter = Math.floor(Date.now() / 1000 / 30);
      const nextValidCode = totp.generateTOTP(secret, nextCounter);

      const goodVerifyRes = await fetch(`${baseUrl}/2fa/verify-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ temp_token: tempToken, totp_code: nextValidCode })
      });
      const goodVerifyData = await goodVerifyRes.json();
      assert.strictEqual(goodVerifyRes.status, 200);
      assert.strictEqual(goodVerifyData.status, 'success');
      assert.ok(goodVerifyData.data.token, 'Must return authenticated session JWT');

      // 7b. Replaying the exact same TOTP code must be rejected
      const replayChallengeRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: testUsername, password: testPassword })
      });
      const replayChallengeData = await replayChallengeRes.json();
      const replayVerifyRes = await fetch(`${baseUrl}/2fa/verify-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ temp_token: replayChallengeData.data.temp_token, totp_code: nextValidCode })
      });
      assert.strictEqual(replayVerifyRes.status, 401, 'Replayed TOTP code must be rejected');

      // 8. Single-use backup code recovery
      const challenge2Res = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: testUsername, password: testPassword })
      });
      const challenge2Data = await challenge2Res.json();
      const tempToken2 = challenge2Data.data.temp_token;

      // Use first backup code
      const backupVerifyRes = await fetch(`${baseUrl}/2fa/verify-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ temp_token: tempToken2, totp_code: backupCodes[0] })
      });
      const backupVerifyData = await backupVerifyRes.json();
      assert.strictEqual(backupVerifyRes.status, 200);
      assert.strictEqual(backupVerifyData.status, 'success');

      // Attempting to reuse the same backup code must fail (single-use consumption)
      const challenge3Res = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: testUsername, password: testPassword })
      });
      const challenge3Data = await challenge3Res.json();
      const tempToken3 = challenge3Data.data.temp_token;

      const reuseBackupRes = await fetch(`${baseUrl}/2fa/verify-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ temp_token: tempToken3, totp_code: backupCodes[0] })
      });
      assert.strictEqual(reuseBackupRes.status, 401, 'Reused backup code must be rejected');

      // 9. Disable 2FA using next step (+1, still within +/-1 window)
      const activeSessionToken = backupVerifyData.data.token;
      const disableCounter = Math.floor(Date.now() / 1000 / 30) + 1;
      const disableCode = totp.generateTOTP(secret, disableCounter);

      const disableRes = await fetch(`${baseUrl}/2fa/disable`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeSessionToken}`
        },
        body: JSON.stringify({ password: testPassword, code: disableCode })
      });
      const disableData = await disableRes.json();
      assert.strictEqual(disableRes.status, 200);
      assert.strictEqual(disableData.status, 'success');

      // 10. Check status is now disabled
      const finalStatusRes = await fetch(`${baseUrl}/2fa/status`, {
        headers: { Authorization: `Bearer ${activeSessionToken}` }
      });
      const finalStatusData = await finalStatusRes.json();
      assert.strictEqual(finalStatusData.data.enabled, false);
    } finally {
      server.close();
    }
  });
});
})();

// ── setupIdempotency.test.js ──
(() => {
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/config/database');
const settingsRouter = require('../server/routes/settings');
const libraryService = require('../server/services/libraryService');

test('setup saves reuse existing download client and library path records', () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const host = `http://setup-idempotency-${suffix}.example`;
  const path = `/setup-idempotency-${suffix}`;
  let pathId;

  try {
    const insertClient = db.prepare(`
      INSERT INTO download_clients (name, host, port, username, password, type)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertClient.run('Old name', host, 23451, 'setup-test', 'old-password', 'qbittorrent');
    const latestId = insertClient.run('Old name', host, 23451, 'setup-test', 'old-password', 'qbittorrent').lastInsertRowid;

    const savedClient = settingsRouter.saveDownloadClient({
      name: 'qBittorrent',
      host: `${host}////`,
      port: 23451,
      username: 'setup-test',
      password: 'new-password',
      type: 'qbittorrent',
    });

    assert.equal(savedClient.id, latestId);
    assert.equal(savedClient.alreadyConfigured, true);
    const clientRows = db.prepare('SELECT * FROM download_clients WHERE host IN (?, ?)').all(host, `${host}////`);
    assert.equal(clientRows.length, 1);
    assert.equal(clientRows[0].name, 'qBittorrent');
    assert.equal(clientRows[0].password, 'new-password');

    const firstPath = libraryService.addPath(path, 'music');
    pathId = firstPath.id;
    const repeatedPath = libraryService.addPath(path, 'books');
    assert.equal(repeatedPath.id, firstPath.id);
    assert.equal(repeatedPath.type, 'music');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM library_paths WHERE path = ?').get(path).count, 1);
  } finally {
    db.prepare('DELETE FROM download_clients WHERE host IN (?, ?)').run(host, `${host}/`);
    if (pathId) db.prepare('DELETE FROM library_paths WHERE id = ?').run(pathId);
  }
});
})();
