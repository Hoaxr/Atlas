const express = require('express');
const router = express.Router();
const db = require('../config/database');

// Get all release profiles
router.get('/', (req, res) => {
  try {
    const stmt = db.prepare('SELECT * FROM release_profiles');
    const profiles = stmt.all().map(p => ({
      ...p,
      enabled: Boolean(p.enabled),
      must_contain: JSON.parse(p.must_contain || '[]'),
      must_contain_any: JSON.parse(p.must_contain_any || '[]'),
      must_not_contain: JSON.parse(p.must_not_contain || '[]')
    }));
    res.json({ status: 'success', data: profiles });
  } catch (error) {
    console.error('Error fetching release profiles:', error);
    res.status(500).json({ status: 'error', message: error.message });
  }
});

const validateTerms = (arr) => {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((item) => (
      typeof item === 'string' &&
      item.trim().length > 0 &&
      item.trim().length <= 100
    ))
    .map((item) => item.trim());
};

// Create a release profile
router.post('/', (req, res, next) => {
  try {
    const { name, enabled, must_contain, must_contain_any, must_not_contain, indexer_id, apply_to } = req.body;
    const cleanMustContain = validateTerms(must_contain);
    const cleanMustContainAny = validateTerms(must_contain_any);
    const cleanMustNotContain = validateTerms(must_not_contain);

    const stmt = db.prepare(`
      INSERT INTO release_profiles (name, enabled, must_contain, must_contain_any, must_not_contain, indexer_id, apply_to)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      name || 'New Profile',
      enabled ? 1 : 0,
      JSON.stringify(cleanMustContain),
      JSON.stringify(cleanMustContainAny),
      JSON.stringify(cleanMustNotContain),
      indexer_id || null,
      apply_to || 'all'
    );
    res.json({ status: 'success', data: { id: info.lastInsertRowid } });
  } catch (error) {
    next(error);
  }
});

// Update a release profile
router.put('/:id', (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, enabled, must_contain, must_contain_any, must_not_contain, indexer_id, apply_to } = req.body;
    const cleanMustContain = validateTerms(must_contain);
    const cleanMustContainAny = validateTerms(must_contain_any);
    const cleanMustNotContain = validateTerms(must_not_contain);

    const stmt = db.prepare(`
      UPDATE release_profiles 
      SET name = ?, enabled = ?, must_contain = ?, must_contain_any = ?, must_not_contain = ?, indexer_id = ?, apply_to = ?
      WHERE id = ?
    `);
    stmt.run(
      name,
      enabled ? 1 : 0,
      JSON.stringify(cleanMustContain),
      JSON.stringify(cleanMustContainAny),
      JSON.stringify(cleanMustNotContain),
      indexer_id || null,
      apply_to || 'all',
      id
    );
    res.json({ status: 'success' });
  } catch (error) {
    next(error);
  }
});

// Delete a release profile
router.delete('/:id', (req, res, next) => {
  try {
    const { id } = req.params;
    const stmt = db.prepare('DELETE FROM release_profiles WHERE id = ?');
    stmt.run(id);
    res.json({ status: 'success' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
module.exports.validateTerms = validateTerms;
