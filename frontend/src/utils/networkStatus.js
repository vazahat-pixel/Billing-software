/** Real network state — WiFi off, API down, or sticky false-offline recovery */
import { useLocalApiAsSourceOfTruth } from './desktopMode';

let browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
let serverReachable = true;
const listeners = new Set();
let initialized = false;
let probeTimer = null;
let probing = false;

const PROBE_MS = 4000;

export const getNetworkStatus = () => {
  // Standalone desktop: local API is the SoR — never divert to IndexedDB write path
  if (useLocalApiAsSourceOfTruth()) {
    return { browserOnline: true, serverReachable: true, isOffline: false };
  }
  return {
    browserOnline,
    serverReachable,
    isOffline: !browserOnline || !serverReachable,
  };
};

export const isOffline = () => getNetworkStatus().isOffline;

export const isBrowserOffline = () => {
  if (useLocalApiAsSourceOfTruth()) return false;
  return !browserOnline;
};

export const subscribeNetworkStatus = (fn) => {
  listeners.add(fn);
  fn(getNetworkStatus());
  return () => listeners.delete(fn);
};

const notify = () => {
  const status = getNetworkStatus();
  listeners.forEach((fn) => fn(status));
  scheduleProbe();
};

export const markServerUnreachable = () => {
  if (useLocalApiAsSourceOfTruth()) {
    // Local stack blips — keep probing but do not flip the app into IDB-SoR mode
    scheduleProbe();
    return;
  }
  if (!serverReachable) {
    scheduleProbe();
    return;
  }
  serverReachable = false;
  notify();
};

export const markServerReachable = () => {
  if (!browserOnline && !useLocalApiAsSourceOfTruth()) return;
  const wasOffline = !serverReachable;
  serverReachable = true;
  // Only notify subscribers when transitioning from offline → online to avoid UI flicker
  if (wasOffline) notify();
};

export const getApiOrigin = () => {
  if (typeof window === 'undefined') return '';
  try {
    const desktopUrl = window.textileDesktop?.getApiBaseUrlSync?.();
    if (desktopUrl) {
      const u = new URL(desktopUrl, 'http://127.0.0.1');
      return u.origin;
    }
  } catch {
    /* fall through */
  }

  const envUrl = import.meta.env?.VITE_API_URL;
  if (envUrl) {
    try {
      const isLocalHost =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
      if (isLocalHost || (!envUrl.includes('localhost') && !envUrl.includes('127.0.0.1'))) {
        const u = new URL(envUrl, window.location.origin);
        return u.origin;
      }
    } catch {
      /* fall through */
    }
  }
  return window.location.origin;
};

/**
 * Lightweight health probe. Always allowed even when "offline"
 * so sticky false-offline can recover when WiFi + API are fine.
 */
export const probeServerReachability = async () => {
  if (probing) return getNetworkStatus();
  if (typeof window === 'undefined') return getNetworkStatus();

  browserOnline = navigator.onLine;
  if (!browserOnline && !useLocalApiAsSourceOfTruth()) {
    if (serverReachable) {
      serverReachable = false;
      notify();
    }
    return getNetworkStatus();
  }

  probing = true;
  try {
    const origin = getApiOrigin();
    const TIMEOUT_MS = 5000;

    const tryFetch = async (url) => {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
      try {
        const res = await fetch(url, {
          method: 'GET',
          cache: 'no-store',
          signal: ctrl?.signal,
        });
        return res;
      } finally {
        if (t != null) clearTimeout(t);
      }
    };

    let res;
    try {
      res = await tryFetch(`${origin}/api/health`);
    } catch {
      /* try fallback */
    }
    if (!res || !res.ok) {
      try {
        res = await tryFetch(`${origin}/health`);
      } catch {
        /* ignore */
      }
    }
    if (res && (res.ok || (res.status >= 200 && res.status < 500))) {
      markServerReachable();
    } else {
      markServerUnreachable();
    }
  } catch {
    markServerUnreachable();
  } finally {
    probing = false;
  }
  return getNetworkStatus();
};

const scheduleProbe = () => {
  if (typeof window === 'undefined') return;
  if (probeTimer) return;
  if (browserOnline && serverReachable) return;

  probeTimer = setTimeout(async () => {
    probeTimer = null;
    if (!browserOnline || serverReachable) return;
    await probeServerReachability();
    if (browserOnline && !serverReachable) scheduleProbe();
  }, PROBE_MS);
};

export const initNetworkListeners = () => {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const handleOnline = () => {
    browserOnline = true;
    // Don't assume API is up — probe immediately
    notify();
    probeServerReachability();
  };

  const handleOffline = () => {
    browserOnline = false;
    serverReachable = false;
    notify();
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  // Startup + visibility: recover if tab was backgrounded while API came back
  probeServerReachability();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') probeServerReachability();
  });
};

initNetworkListeners();
