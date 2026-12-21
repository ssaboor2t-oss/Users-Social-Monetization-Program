import { Capacitor } from '@capacitor/core';
import { APP_BUILD_TIME, APP_BUILD_TIMESTAMP, APP_VERSION } from '../version';
import { ReleaseLinksConfig } from '../types/models';
import {
  fetchPlatformReleaseLinksOnce,
  observePlatformReleaseLinks,
} from './firestoreService';

declare global {
  const __APP_VERSION__: string;
  const __APP_BUILD_TIME__: string;
  const __APP_BUILD_TIMESTAMP__: number;
}

const APP_START_TIME = Date.now();
const LAST_RELOAD_KEY = 'boss_social_last_ota_reload_at';
const LAST_RELOADED_VERSION_KEY = 'boss_social_last_ota_reloaded_version';
const BUILD_TS_KEY = 'app_build_ts';
const VERCEL_LIVE_URL = 'https://users-social-monetization-program-ebon.vercel.app';

interface VersionJsonResponse {
  version: string;
  buildTime?: string;
  timestamp?: number;
  name?: string;
}

/**
 * Detects local development, AI Studio preview iframes, Firebase preview channels,
 * or *.usercontent.goog / *.run.app preview hosts so background OTA polling & SW
 * registration never trigger white-screen / auto-reload loops during previews.
 */
export function isPreviewOrDevEnvironment(): boolean {
  try {
    if (import.meta.env.DEV) return true;
  } catch {
    // Ignore env access issues
  }
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return false;
  } catch {
    // Ignore Capacitor check issues
  }
  try {
    if (window.self !== window.top) return true;
  } catch {
    // Cross-origin iframe access throws SecurityError -> inside preview iframe
    return true;
  }
  const host = (window.location.hostname || '').toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.usercontent.goog') ||
    ((host.endsWith('.web.app') || host.endsWith('.firebaseapp.com')) && host.includes('--')) ||
    (host.endsWith('.run.app') && (host.startsWith('ais-dev-') || host.startsWith('ais-pre-')))
  ) {
    return true;
  }
  return false;
}

function getLastReloadedVersion(): string {
  try {
    return (
      localStorage.getItem(LAST_RELOADED_VERSION_KEY) ||
      sessionStorage.getItem(LAST_RELOADED_VERSION_KEY) ||
      ''
    );
  } catch {
    return '';
  }
}

function markReloadedVersion(versionKey: string): void {
  if (!versionKey) return;
  try {
    localStorage.setItem(LAST_RELOADED_VERSION_KEY, versionKey);
  } catch {
    // Ignore storage errors
  }
  try {
    sessionStorage.setItem(LAST_RELOADED_VERSION_KEY, versionKey);
  } catch {
    // Ignore storage errors
  }
}

function readStoredBuildTs(): string {
  try {
    return localStorage.getItem(BUILD_TS_KEY) || '';
  } catch {
    return '';
  }
}

function writeStoredBuildTs(value: string): void {
  if (!value) return;
  try {
    localStorage.setItem(BUILD_TS_KEY, value);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Unregisters all Service Workers and purges Cache API entries.
 */
async function unregisterServiceWorkersAndClearCaches(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHE' });
        navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
      }
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
    }
  } catch {
    // Safe fallback inside restricted native WebViews
  }

  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
    }
  } catch {
    // Ignore cache deletion error
  }
}

/**
 * Purges Service Worker + Cache API and forces a live cache-busted reload.
 * Never reloads more than once in the same session for the same target version.
 */
export async function clearCachesAndReload(
  reason = 'Updating to latest version...',
  versionTag?: string
): Promise<void> {
  const targetVersionKey = (versionTag || '').trim() || String(Date.now());
  if (versionTag && getLastReloadedVersion() === targetVersionKey) {
    console.log(`[OTA Update] Skipping duplicate reload for version ${targetVersionKey}`);
    return;
  }

  console.log(`[OTA Update] Triggering instant reload: ${reason}`);
  markReloadedVersion(targetVersionKey);
  try {
    sessionStorage.setItem(LAST_RELOAD_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors
  }

  await unregisterServiceWorkersAndClearCaches();

  const cacheBuster = encodeURIComponent(targetVersionKey);
  setTimeout(() => {
    const isNative = Capacitor.isNativePlatform();
    const isLocalWebView =
      typeof window !== 'undefined' &&
      (isNative ||
        window.location.hostname === 'appassets.androidplatform.net' ||
        window.location.protocol === 'capacitor:' ||
        window.location.protocol === 'ionic:' ||
        window.location.protocol === 'file:');

    if (isLocalWebView || window.location.origin === VERCEL_LIVE_URL) {
      window.location.replace(`${VERCEL_LIVE_URL}/?_ota=${cacheBuster}`);
    } else {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('_ota', targetVersionKey);
      window.location.replace(nextUrl.toString());
    }
  }, 150);
}

/**
 * Checks remote version.json for newer build / deployment.
 * Disabled automatically inside dev/preview/iframe environments unless manual === true.
 */
export async function checkForOtaUpdate(
  manual = false,
  onLinksUpdated?: (links: ReleaseLinksConfig) => void
): Promise<{
  hasUpdate: boolean;
  message: string;
  remoteVersion?: string;
}> {
  const isDevOrPreview = isPreviewOrDevEnvironment();
  if (!manual && isDevOrPreview) {
    return {
      hasUpdate: false,
      message: '',
      remoteVersion: APP_VERSION,
    };
  }

  let firestoreReachable = false;
  let vercelReachable = false;
  let freshLinks: ReleaseLinksConfig | null = null;

  // 1. Check Firestore connectivity & Admin forceOtaRefreshAt
  try {
    freshLinks = await fetchPlatformReleaseLinksOnce(manual);
    if (freshLinks) {
      firestoreReachable = true;
      onLinksUpdated?.(freshLinks);
      const forceTag =
        typeof freshLinks.forceOtaRefreshAt === 'number' ? String(freshLinks.forceOtaRefreshAt) : '';
      if (
        typeof freshLinks.forceOtaRefreshAt === 'number' &&
        freshLinks.forceOtaRefreshAt > APP_START_TIME &&
        (!isDevOrPreview || manual) &&
        getLastReloadedVersion() !== forceTag
      ) {
        void clearCachesAndReload('Admin instant live update triggered', forceTag);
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

  // 2. Verify connectivity & check version.json for newer deployment
  try {
    const isNative = Capacitor.isNativePlatform();
    const isLocalWebView =
      typeof window !== 'undefined' &&
      (isNative ||
        window.location.hostname === 'appassets.androidplatform.net' ||
        window.location.protocol === 'capacitor:' ||
        window.location.protocol === 'ionic:' ||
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
      const remoteVersion = (remote.version || '').trim();
      const remoteBuildKey = String(remote.buildTime || remote.timestamp || remoteVersion || '').trim();

      const localTimestamp = typeof __APP_BUILD_TIMESTAMP__ !== 'undefined' ? __APP_BUILD_TIMESTAMP__ : APP_BUILD_TIMESTAMP;
      const localVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : APP_VERSION;
      const storedBuildTs = readStoredBuildTs();
      const localBuildKey = storedBuildTs || (typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : APP_BUILD_TIME);

      // Guard against infinite reload loop within 15 seconds AND never reload twice for the same version
      let lastReloadAt = 0;
      try {
        lastReloadAt = Number(sessionStorage.getItem(LAST_RELOAD_KEY) || 0) || 0;
      } catch {
        lastReloadAt = 0;
      }
      const inReloadCooldown = Date.now() - lastReloadAt < 15_000;
      const targetVersionKey = remoteBuildKey || remoteVersion || String(remoteTimestamp || '');
      const alreadyReloadedSameVersion = Boolean(
        targetVersionKey && getLastReloadedVersion() === targetVersionKey
      );

      const isNewerBuild = remoteTimestamp > localTimestamp;
      const isDifferentVersion = Boolean(remoteVersion && remoteVersion !== localVersion);
      const isDifferentBuildTs = Boolean(
        remoteBuildKey && localBuildKey && remoteBuildKey !== localBuildKey
      );

      if (remoteBuildKey && !storedBuildTs && !isNewerBuild && !isDifferentVersion) {
        writeStoredBuildTs(remoteBuildKey);
      }

      if (
        (isNewerBuild || isDifferentVersion || isDifferentBuildTs) &&
        !inReloadCooldown &&
        !alreadyReloadedSameVersion &&
        (!isDevOrPreview || manual)
      ) {
        console.log(
          `[OTA Update] New build detected! Local: ${localVersion} (${localBuildKey}), Remote: ${remoteVersion} (${remoteBuildKey})`
        );
        if (remoteBuildKey) {
          writeStoredBuildTs(remoteBuildKey);
        }
        const bustTag = targetVersionKey || String(Date.now());
        void clearCachesAndReload(`New version ${remoteVersion || bustTag} available`, bustTag);
        return {
          hasUpdate: true,
          message: `New version ${remoteVersion || 'update'} found! Reloading...`,
          remoteVersion,
        };
      }

      if (remoteBuildKey) {
        writeStoredBuildTs(remoteBuildKey);
      }
    }
  } catch (err) {
    console.warn('[OTA Update] version.json check error:', err);
  }

  // 3. If Firestore or Vercel is reachable, the device is online and up to date
  if (firestoreReachable || vercelReachable) {
    return {
      hasUpdate: false,
      message: manual ? 'App is up to date & synced!' : '',
      remoteVersion: freshLinks?.version || APP_VERSION,
    };
  }

  // 4. Completely offline (both Firestore and Vercel failed)
  return {
    hasUpdate: false,
    message: manual ? 'Update check failed. Check your internet connection.' : '',
  };
}

/**
 * Initializes automatic background listeners for OTA updates:
 * - Automatically disabled in dev/preview/iframe environments to prevent white-screen reload loops.
 * - Immediate non-blocking boot check (and SW purge inside Capacitor native WebView)
 * - Tab visibility change (e.g. user returns to app)
 * - Window focus / pageshow / online / Capacitor resume
 * - 5-minute background polling
 * - Real-time Firestore forceOtaRefreshAt (<1s reload)
 */
export function initOtaAutoUpdater(
  onReleaseLinksChange?: (links: ReleaseLinksConfig) => void,
  onNotify?: (msg: string) => void
): () => void {
  const isDevOrPreview = isPreviewOrDevEnvironment();

  if (Capacitor.isNativePlatform() || isDevOrPreview) {
    void unregisterServiceWorkersAndClearCaches();
  }

  // Real-time Firestore listener for release links (and Admin forceOtaRefreshAt on production only)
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

    if (isDevOrPreview) return;

    const forceAt = links.forceOtaRefreshAt;
    const forceTag = typeof forceAt === 'number' ? String(forceAt) : '';
    if (
      typeof forceAt === 'number' &&
      forceAt > APP_START_TIME &&
      forceAt > lastKnownForceAt &&
      getLastReloadedVersion() !== forceTag
    ) {
      lastKnownForceAt = forceAt;
      console.log('[OTA] Admin forceOtaRefreshAt received:', forceAt);
      if (onNotify) {
        onNotify('Live Over-The-Air update deployed by Admin! Reloading...');
      }
      void clearCachesAndReload('Admin instant live update triggered', forceTag);
    }
  });

  if (isDevOrPreview) {
    return () => {
      unsubscribeFs();
    };
  }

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

  // Immediate non-blocking boot check on app open
  const initialTimer = window.setTimeout(() => {
    void triggerCheck(false);
  }, 400);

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

  // Check on pageshow (e.g. back/forward cache restore)
  const handlePageShow = (e: PageTransitionEvent) => {
    if (e.persisted) {
      void triggerCheck(false);
    }
  };
  window.addEventListener('pageshow', handlePageShow);

  // Check on network online restoration
  const handleOnline = () => {
    void triggerCheck(false);
  };
  window.addEventListener('online', handleOnline);

  // Check on Capacitor app resume
  let capListener: { remove: () => void } | null = null;
  try {
    const cap = (window as unknown as { Capacitor?: { Plugins?: { App?: { addListener: (evt: string, cb: (state: unknown) => void) => Promise<{ remove: () => void }> } } } }).Capacitor;
    if (cap?.Plugins?.App?.addListener) {
      void cap.Plugins.App.addListener('appStateChange', (state: unknown) => {
        const st = state as { isActive?: boolean };
        if (st?.isActive) {
          void triggerCheck(false);
        }
      }).then((l) => {
        capListener = l;
      }).catch(() => {});
    }
  } catch {
    // Ignore capacitor errors
  }

  // Background interval every 5 minutes
  const intervalTimer = window.setInterval(() => {
    void triggerCheck(false);
  }, 5 * 60 * 1000);

  return () => {
    window.clearTimeout(initialTimer);
    window.clearInterval(intervalTimer);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('focus', handleFocus);
    window.removeEventListener('pageshow', handlePageShow);
    window.removeEventListener('online', handleOnline);
    if (capListener && typeof capListener.remove === 'function') {
      try {
        capListener.remove();
      } catch {
        // ignore
      }
    }
    unsubscribeFs();
  };
}
