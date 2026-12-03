import { useState, useEffect } from 'react';
import api from './api';

/**
 * Module-level cache — shared across all component instances.
 * Populated on first call, reused by every subsequent mount.
 * Call invalidateSettingsCache() after saving settings to force a refresh.
 */
let settingsCache = null;
let inflightPromise = null; // deduplicates concurrent first-call fetches

export const invalidateSettingsCache = () => {
  settingsCache = null;
  inflightPromise = null;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('atlas:settings-updated'));
  }
};

const parseSettings = (data) => {
  const langs = data.providerLangs;
  const providerLangs = Array.isArray(langs) && langs.length > 0 ? langs : ['en'];
  const profiles = (data.profiles || []).map(p => {
    let parsedQualities = ['1080p'];
    try { if (p.qualities) parsedQualities = JSON.parse(p.qualities); } catch { /* malformed JSON */ }
    return { ...p, qualities: parsedQualities, upgrade_allowed: p.upgrade_allowed !== 0 };
  });
  const disabledMenuItems = Array.isArray(data.disabledMenuItems)
    ? data.disabledMenuItems.filter((p) => typeof p === 'string' && p !== '/settings')
    : [];
  return {
    providerLangs,
    profiles,
    defaultQualityProfileId: data.defaultQualityProfileId || null,
    disabledMenuItems,
  };
};

/**
 * Fetches settings, provider languages, and quality profiles.
 * Results are cached at the module level — only one API call per session.
 * Returns { providerLangs, profiles, defaultQualityProfileId, disabledMenuItems, loading }.
 */
export function useSettings() {
  const [providerLangs, setProviderLangs] = useState(settingsCache?.providerLangs || ['en']);
  const [profiles, setProfiles] = useState(settingsCache?.profiles || []);
  const [defaultQualityProfileId, setDefaultQualityProfileId] = useState(settingsCache?.defaultQualityProfileId || null);
  const [disabledMenuItems, setDisabledMenuItems] = useState(settingsCache?.disabledMenuItems || []);
  const [loading, setLoading] = useState(!settingsCache);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const onUpdate = () => setVersion((v) => v + 1);
    window.addEventListener('atlas:settings-updated', onUpdate);
    return () => window.removeEventListener('atlas:settings-updated', onUpdate);
  }, []);

  useEffect(() => {
    // Cache hit — state already initialised from module-level cache, nothing to do
    if (settingsCache) return;

    // Deduplicate: if another component is already fetching, reuse the same promise
    if (!inflightPromise) {
      inflightPromise = api.get('/settings');
    }

    inflightPromise
      .then(res => {
        if (res.data.status === 'success') {
          const parsed = parseSettings(res.data.data);
          settingsCache = parsed;
          setProviderLangs(parsed.providerLangs);
          setProfiles(parsed.profiles);
          setDefaultQualityProfileId(parsed.defaultQualityProfileId);
          setDisabledMenuItems(parsed.disabledMenuItems);
        }
      })
      .catch(() => { /* settings unavailable */ })
      .finally(() => {
        inflightPromise = null;
        setLoading(false);
      });
  }, [version]);

  return { providerLangs, profiles, defaultQualityProfileId, disabledMenuItems, loading };
}
