const fs = require('fs');
const path = require('path');
const db = require('../config/database');
const {
  getExplicitMapping,
  getDownloadsRoot,
  relativeTo,
  stripTrailingSlash,
} = require('../utils/downloadPaths');

/**
 * What Atlas uses right now to turn a download client path into a local one.
 *  - source 'custom'    → the explicit Remote Path Mapping from Settings
 *  - source 'downloads' → automatic resolution against the Downloads library root
 *  - source null        → nothing configured
 */
const getActiveMapping = () => {
  const explicit = getExplicitMapping();
  const downloadsRoot = getDownloadsRoot();
  return {
    source: explicit ? 'custom' : downloadsRoot ? 'downloads' : null,
    mapping: explicit || null,
    downloadsRoot,
  };
};

// Look for the release inside the Downloads root, without consulting the explicit mapping.
const findLocalCopy = (reportedPath, savePath, downloadsRoot) => {
  if (!reportedPath || !downloadsRoot) return null;
  const candidates = [];
  if (savePath) {
    const tail = relativeTo(reportedPath, savePath);
    if (tail) candidates.push(path.join(downloadsRoot, tail));
  }
  const base = path.basename(stripTrailingSlash(reportedPath));
  if (base) candidates.push(path.join(downloadsRoot, base));
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
};

const reportedPathFor = (torrent) =>
  torrent.content_path
  || torrent.contentPath
  || (torrent.save_path ? path.join(torrent.save_path, torrent.name) : null);

/**
 * Probes the configured download clients for a completed torrent and derives the
 * remote → local pair that actually matches a file Atlas can read. Returns null
 * for the pair when it cannot be proven, so the UI never shows an invented mapping.
 */
const detectMapping = async ({ fetchTorrents } = {}) => {
  const active = getActiveMapping();
  const clients = db.prepare('SELECT id, name, type FROM download_clients ORDER BY id ASC').all();
  const clientName = clients[0]?.name || clients[0]?.type || null;

  let torrents = [];
  if (fetchTorrents || clients.length > 0) {
    try {
      const fetch = fetchTorrents || (() => require('./downloadClientService').getTorrents());
      torrents = await fetch();
    } catch {
      torrents = [];
    }
  }

  let remotePath = null;
  for (const torrent of torrents || []) {
    const reported = reportedPathFor(torrent);
    if (!reported) continue;

    const savePath = stripTrailingSlash(torrent.save_path || path.dirname(reported));
    remotePath = remotePath || savePath || null;

    const localCopy = findLocalCopy(reported, torrent.save_path, active.downloadsRoot);
    if (!localCopy || !savePath || !active.downloadsRoot) continue;
    if (savePath === active.downloadsRoot) continue;

    return {
      ...active,
      clientName: torrent.clientName || clientName,
      remotePath: savePath,
      sample: torrent.name || null,
      detected: { mapping: [savePath, active.downloadsRoot], localPath: localCopy },
    };
  }

  return {
    ...active,
    clientName,
    remotePath,
    sample: null,
    detected: null,
  };
};

module.exports = {
  getActiveMapping,
  detectMapping,
};
