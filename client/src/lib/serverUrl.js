import { Capacitor } from '@capacitor/core';

const SERVER_URL_KEY = 'atlas_server_url';

export const isNativeApp = () => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export const normalizeServerUrl = (raw) => {
  if (!raw || typeof raw !== 'string') return '';
  let url = raw.trim().replace(/\/+$/, '');
  if (!url) return '';

  // Strip trailing /api if user pasted an API URL
  url = url.replace(/\/api$/i, '').replace(/\/+$/, '');

  if (!/^https?:\/\//i.test(url)) {
    const isLocalHostOrIp =
      /^localhost(?::|\/|$)/i.test(url) ||
      /^\d{1,3}(?:\.\d{1,3}){3}(?::|\/|$)/.test(url) ||
      /:\d+(?:\/|$)/.test(url);
    url = `${isLocalHostOrIp ? 'http' : 'https'}://${url}`;
  }

  try {
    const parsed = new URL(url);
    return parsed.origin;
  } catch {
    return '';
  }
};

export const getServerUrl = () => {
  try {
    return localStorage.getItem(SERVER_URL_KEY) || '';
  } catch {
    return '';
  }
};

export const setServerUrl = (raw) => {
  const normalized = normalizeServerUrl(raw);
  if (!normalized) return '';
  try {
    localStorage.setItem(SERVER_URL_KEY, normalized);
  } catch { /* ignore */ }
  return normalized;
};

export const clearServerUrl = () => {
  try {
    localStorage.removeItem(SERVER_URL_KEY);
  } catch { /* ignore */ }
};

export const getApiBaseUrl = () => {
  const serverUrl = getServerUrl();
  if (serverUrl) return `${serverUrl}/api`;
  return import.meta.env.VITE_API_URL || '/api';
};

export const withServerUrl = (path) => {
  if (!path || typeof path !== 'string') return path;
  if (/^https?:\/\//i.test(path)) return path;
  const serverUrl = getServerUrl();
  if (!serverUrl) return path;
  return `${serverUrl}${path.startsWith('/') ? '' : '/'}${path}`;
};

export const getWebSocketUrl = () => {
  const serverUrl = getServerUrl();
  if (serverUrl) {
    try {
      const parsed = new URL(serverUrl);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${parsed.host}/ws`;
    } catch { /* fall through */ }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
};
