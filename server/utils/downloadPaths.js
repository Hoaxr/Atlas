const fs = require('fs');
const path = require('path');
const db = require('../config/database');

const stripTrailingSlash = (p) => (typeof p === 'string' ? p.replace(/\/+$/, '') : p);

/**
 * Explicit "Remote Path Mapping" configured under Settings → Download Clients.
 * Returns [from, to] or null when not configured.
 */
const getExplicitMapping = () => {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'downloadPathMapping'").get();
    if (!row?.value) return null;
    const [from, to] = JSON.parse(row.value);
    if (!from || !to) return null;
    return [stripTrailingSlash(from), stripTrailingSlash(to)];
  } catch {
    return null;
  }
};

/**
 * The "Downloads" root from Library Management — the folder Atlas itself can read.
 */
const getDownloadsRoot = () => {
  try {
    const row = db.prepare("SELECT path FROM library_paths WHERE type = 'downloads' ORDER BY id ASC LIMIT 1").get();
    return row?.path ? stripTrailingSlash(row.path) : null;
  } catch {
    return null;
  }
};

// Tail of `target` relative to `root`, or null when it is not nested inside it.
const relativeTo = (target, root) => {
  const t = stripTrailingSlash(target);
  const r = stripTrailingSlash(root);
  if (!t || !r) return null;
  if (t === r) return '';
  return t.startsWith(r + '/') ? t.slice(r.length + 1) : null;
};

/**
 * Translates a path reported by a download client into a path Atlas can read.
 *
 * Order of preference:
 *  1. The explicit Remote Path Mapping (when it resolves to something on disk).
 *  2. The same relative location underneath the Downloads library root, which covers
 *     clients that report a different mount point for the same folder (e.g. /downloads
 *     vs /mnt/nas/downloads) without any manual configuration.
 *  3. The reported path unchanged, so callers can still report what they looked for.
 */
const resolveDownloadPath = (reportedPath, savePath = null) => {
  if (!reportedPath) return null;

  const explicit = getExplicitMapping();
  let mapped = null;
  if (explicit) {
    const tail = relativeTo(reportedPath, explicit[0]);
    if (tail !== null) mapped = tail ? path.join(explicit[1], tail) : explicit[1];
  }
  if (mapped && fs.existsSync(mapped)) return mapped;

  const downloadsRoot = getDownloadsRoot();
  if (downloadsRoot) {
    const candidates = [];

    if (savePath) {
      const saveTail = relativeTo(reportedPath, savePath);
      if (saveTail) candidates.push(path.join(downloadsRoot, saveTail));
      if (path.basename(stripTrailingSlash(savePath)) === path.basename(downloadsRoot)) {
        candidates.push(downloadsRoot);
      }
    }
    candidates.push(path.join(downloadsRoot, path.basename(stripTrailingSlash(reportedPath))));

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }

  return mapped || reportedPath;
};

module.exports = {
  resolveDownloadPath,
  getDownloadsRoot,
  getExplicitMapping,
  stripTrailingSlash,
  relativeTo,
};
