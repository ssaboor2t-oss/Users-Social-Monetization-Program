import { Capacitor } from '@capacitor/core';
import { APP_BUILD_TIMESTAMP, APP_VERSION } from '../version';
import { ReleaseLinksConfig } from '../types/models';
import {
  fetchPlatformReleaseLinksOnce,
  observePlatformReleaseLinks,
} from './firestoreService';

const APP_START_TIME = Date.now();
const LAST_RELOAD_KEY = 'boss_social_last_ota_reload_at';
const VERCEL_LIVE_URL = 'https://users-social-monetization-program-ebon.vercel.app';

interface VersionJsonResponse {
  version: string;
  buildTime?: string;
  timestamp?: number;
  name?: string;
}

/**
 * Purges Service Worker cache and forces a live reload
 */
export async function clearCachesAndReload(reason = 'Updating to latest version...'): Promise<void> {
  console.log(`[OTA Update] Triggering instant reload: ${reason}`);
  try {
    sessionStorage.setItem(LAST_RELOAD_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors
  }

  // 1. Notify service worker to skip waiting & clear caches (safe in native webviews)
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHE' });
      navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
    }
  } catch {
    // Ignore worker postMessage error
  }

  // 2. Clear caches API
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // Ignore cache deletion error
  }

  // 3. Force live reload: on native Capacitor redirect to live Vercel URL with cache-buster
  setTimeout(() => {
    if (Capacitor.isNativePlatform()) {
      window.location.href = `${VERCEL_LIVE_URL}/?t=${Date.now()}`;
    } else {
      window.location.reload();
    }
  }, 200);
}

/**
 * Checks remote version.json for newer build / deployment.
 * Verifies connectivity via Vercel manifest and Firestore to avoid false "internet check" errors on Android.
 */
export async function checkForOtaUpdate(
  manual = false,
  onLinksUpdated?: (links: ReleaseLinksConfig) => void
): Promise<{
  hasUpdate: boolean;
  message: string;
  remoteVersion?: string;
}> {
  let firestoreReachable = false;
  let vercelReachable = false;
  let freshLinks: ReleaseLinksConfig | null = null;

  // 1. Check Firestore connectivity & Admin forceOtaRefreshAt
  try {
    freshLinks = await fetchPlatformReleaseLinksOnce(manual);
    if (freshLinks) {
      firestoreReachable = true;
      onLinksUpdated?.(freshLinks);
      if (
        typeof freshLinks.forceOtaRefreshAt === 'number' &&
        freshLinks.forceOtaRefreshAt > APP_START_TIME
      ) {
        void clearCachesAndReload('Admin instant live update triggered');
        return {
          hasUpdate: true,
          message: 'New Over-The-Air update deployed! Reloading...',
          remoteVersion: freshLinks.version,
        };
      }
    }
  } catch (err) {
    console.warn('[OTA Update] Firestore release links check:', err);
  }

  // 2. Verify Vercel connectivity via manifest.webmanifest
  try {
    const manifestRes = await fetch(
      `${VERCEL_LIVE_URL}/manifest.webmanifest?t=${Date.now()}`,
      { cache: 'no-store' }
    );
    if (manifestRes.ok) {
      vercelReachable = true;
    }
  } catch (err) {
    console.warn('[OTA Update] Vercel manifest connectivity check:', err);
  }

  // 3. Check version.json for newer deployment
  try {
    const isNative = Capacitor.isNativePlatform();
    const isLocalWebView =
      typeof window !== 'undefined' &&
      (isNative ||
        window.location.hostname === 'appassets.androidplatform.net' ||
        window.location.hostname === 'localhost' ||
        window.location.protocol === 'file:');

    const targetUrl = isLocalWebView
      ? `${VERCEL_LIVE_URL}/version.json?t=${Date.now()}`
      : `/version.json?t=${Date.now()}`;

    const res = await fetch(targetUrl, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
    });

    if (res.ok) {
      vercelReachable = true;
      const remote: VersionJsonResponse = await res.json();
      const remoteTimestamp = typeof remote.timestamp === 'number' ? remote.timestamp : 0;
      const remoteVersion = remote.version || '';

      const isNewerBuild = remoteTimestamp > APP_BUILD_TIMESTAMP;
      const isDifferentVersion = Boolean(remoteVersion && remoteVersion !== APP_VERSION);

      if (isNewerBuild || isDifferentVersion) {
        console.log(
          `[OTA Update] New version detected! Local: ${APP_VERSION} (${APP_BUILD_TIMESTAMP}), Remote: ${remoteVersion} (${remoteTimestamp})`
        );
        void clearCachesAndReload(`New version ${remoteVersion} available`);
        return {
          hasUpdate: true,
          message: `New version ${remoteVersion} found! Reloading...`,
          remoteVersion,
        };
      }
    }
  } catch (err) {
    console.warn('[OTA Update] version.json check error:', err);
  }

  // 4. If Firestore or Vercel is reachable, the device is online and up to date
  if (firestoreReachable || vercelReachable) {
    return {
      hasUpdate: false,
      message: manual ? 'App is up to date & synced!' : '',
      remoteVersion: freshLinks?.version || APP_VERSION,
    };
  }

  // 5. Completely offline (both Firestore and Vercel failed)
  return {
    hasUpdate: false,
    message: manual ? 'Update check failed. Check your internet connection.' : '',
  };
}

/**
 * Initializes automatic background listeners for OTA updates:
 * - Tab visibility change (e.g. user returns to app)
 * - Window focus
 * - 5-minute background polling
 * - Real-time Firestore forceOtaRefreshAt (<1s reload)
 */
export function initOtaAutoUpdater(
  onReleaseLinksChange?: (links: ReleaseLinksConfig) => void,
  onNotify?: (msg: string) => void
): () => void {
  let isChecking = false;

  const triggerCheck = async (manual = false) => {
    if (isChecking) return;
    isChecking = true;
    try {
      const res = await checkForOtaUpdate(manual);
      if (manual && res.message && onNotify) {
        onNotify(res.message);
      }
    } finally {
      isChecking = false;
    }
  };

  // Initial non-blocking check 3 seconds after launch
  const initialTimer = window.setTimeout(() => {
    void triggerCheck(false);
  }, 3000);

  // Check on tab visible
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void triggerCheck(false);
    }
  };
  document.addEventListener('visibilitychange', handleVisibility);

  // Check on window focus
  const handleFocus = () => {
    void triggerCheck(false);
  };
  window.addEventListener('focus', handleFocus);

  // Background interval every 5 minutes
  const intervalTimer = window.setInterval(() => {
    void triggerCheck(false);
  }, 5 * 60 * 1000);

  // Firestore real-time listener for release links & Admin forceOtaRefreshAt (<1s)
  let lastKnownForceAt = 0;
  try {
    const savedLast = sessionStorage.getItem(LAST_RELOAD_KEY);
    if (savedLast) lastKnownForceAt = Number(savedLast) || 0;
  } catch {
    // Ignore
  }

  const unsubscribeFs = observePlatformReleaseLinks((links) => {
    if (onReleaseLinksChange) {
      onReleaseLinksChange(links);
    }

    // Check forceOtaRefreshAt from Admin (<1s instant reload)
    const forceAt = links.forceOtaRefreshAt;
    if (typeof forceAt === 'number' && forceAt > APP_START_TIME && forceAt > lastKnownForceAt) {
      lastKnownForceAt = forceAt;
      console.log('[OTA] Admin forceOtaRefreshAt received:', forceAt);
      if (onNotify) {
        onNotify('Live Over-The-Air update deployed by Admin! Reloading...');
      }
      void clearCachesAndReload('Admin instant live update triggered');
    }
  });

  return () => {
    window.clearTimeout(initialTimer);
    window.clearInterval(intervalTimer);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('focus', handleFocus);
    unsubscribeFs();
  };
}
