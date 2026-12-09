const RELOAD_STORAGE_KEY = 'atlas_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15000;

export const isChunkLoadError = (err) => {
  const msg = String(err?.message || err || '');
  return /dynamically imported module|Failed to fetch|Loading chunk|ChunkLoadError/i.test(msg);
};

/**
 * Triggers a single hard reload when a stale JS chunk is requested after a deploy.
 * Returns true if a reload was initiated (or false if already retried recently).
 */
export const reloadForStaleChunk = () => {
  try {
    const lastReload = Number(sessionStorage.getItem(RELOAD_STORAGE_KEY) || 0);
    if (Date.now() - lastReload < RELOAD_COOLDOWN_MS) {
      return false;
    }
    sessionStorage.setItem(RELOAD_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore sessionStorage errors (private browsing / restricted mode)
  }
  window.location.reload();
  return true;
};
