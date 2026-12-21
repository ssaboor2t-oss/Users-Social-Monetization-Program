import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, Monitor, Smartphone, Sparkles, X } from 'lucide-react';
import { ReleaseLinksConfig } from '../types/models';
import { APP_VERSION } from '../version';
import { detectClientPlatform } from '../services/adminApi';
import { openExternalCampaignUrl } from '../utils/externalLinks';

const FALLBACK_ANDROID_APK_URL =
  'https://github.com/ssaboor2t-oss/users-social-monetization-program/releases/download/latest-build/BossSocial.apk';
const FALLBACK_WINDOWS_EXE_URL =
  'https://github.com/ssaboor2t-oss/users-social-monetization-program/releases/download/latest-build/BossSocial-Setup.exe';

const COMPLETED_UPDATE_PREFIX = 'boss_completed_native_update_v2_';
const POPUP_SHOWN_PREFIX = 'boss_shown_native_popup_v2_';
const DISMISSED_BANNER_PREFIX = 'boss_dismissed_native_banner_v2_';

function readStoredFlag(key: string): string {
  try {
    return window.localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeStoredFlag(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function parseSemverParts(raw?: string): [number, number, number] | null {
  const clean = (raw || '').trim().replace(/^v/i, '');
  if (!clean) return null;
  const parts = clean.split('.').map((p) => Number.parseInt(p.replace(/[^0-9]/g, ''), 10));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function compareSemver(a?: string, b?: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

function resolveDownloadUrl(
  rawUrl: string | undefined,
  fallbackUrl: string,
  versionTag?: string
): string {
  const trimmed = (rawUrl || '').trim();
  let target = fallbackUrl;
  const isLegacyOrHtmlPage =
    !trimmed ||
    trimmed.includes('github.com/bosssocial/') ||
    trimmed.includes('github.com/ssaboor2t/boss-social/') ||
    trimmed.endsWith('/releases/latest') ||
    trimmed.endsWith('/releases/latest/') ||
    /\/releases\/tag\/[^/]+\/?$/i.test(trimmed);

  if (!isLegacyOrHtmlPage) {
    target = trimmed;
  }

  // Always bypass browser/WebView cache for rolling latest-build GitHub release binaries
  // so even very old installed versions immediately download the single newest build.
  if (
    target.includes('github.com/') &&
    (target.includes('/latest-build/') || target.includes('/releases/latest/download/')) &&
    !target.includes('?')
  ) {
    const vParam = encodeURIComponent((versionTag || 'latest').trim());
    return `${target}?v=${vParam}&t=${Date.now()}`;
  }
  return target;
}

function getInstalledNativeVersion(): { version: string; isNativeReported: boolean } {
  if (typeof window === 'undefined') return { version: APP_VERSION, isNativeReported: false };
  try {
    const params = new URLSearchParams(window.location.search);
    const urlVer = params.get('nativeVer') || params.get('app_version');
    if (urlVer && urlVer.trim()) {
      return { version: urlVer.trim(), isNativeReported: true };
    }
  } catch {
    // ignore URL parse error
  }
  const win = window as unknown as {
    BossSocialNative?: { getAppVersion?: () => string; getVersion?: () => string };
    electronAPI?: { getVersion?: () => string; appVersion?: string };
  };
  try {
    const nativeVer =
      win.BossSocialNative?.getAppVersion?.() ||
      win.BossSocialNative?.getVersion?.() ||
      win.electronAPI?.appVersion ||
      (typeof win.electronAPI?.getVersion === 'function' ? win.electronAPI.getVersion() : '');
    if (nativeVer && typeof nativeVer === 'string' && nativeVer.trim()) {
      return { version: nativeVer.trim(), isNativeReported: true };
    }
  } catch {
    // ignore native bridge error
  }
  return { version: APP_VERSION, isNativeReported: false };
}

interface AppUpdateBannerProps {
  releaseLinks: ReleaseLinksConfig;
  onNotify?: (msg: string) => void;
}

export const AppUpdateBanner: React.FC<AppUpdateBannerProps> = ({
  releaseLinks,
  onNotify,
}) => {
  const platform = useMemo(() => detectClientPlatform(), []);
  const installedInfo = useMemo(() => getInstalledNativeVersion(), []);

  const updateInfo = useMemo(() => {
    const isApk = platform === 'android_apk';
    const isExe = platform === 'windows_exe';
    const isNativeShell = isApk || isExe;

    // Strictly use native-only version fields — NEVER fall back to OTA web version,
    // so normal Over-The-Air web updates never trigger an APK/EXE reinstall notification.
    const nativeLatestVersion = (
      isApk ? releaseLinks.latestApkVersion : isExe ? releaseLinks.latestExeVersion : undefined
    )?.trim();
    const minRequiredVersion = (
      isApk
        ? releaseLinks.minRequiredApkVersion
        : isExe
          ? releaseLinks.minRequiredExeVersion
          : undefined
    )?.trim();

    const targetVersion =
      nativeLatestVersion || minRequiredVersion || releaseLinks.version?.trim() || APP_VERSION;

    const forceFlag = Boolean(
      isNativeShell &&
        (releaseLinks.forceNativeUpdate ||
          (isApk && releaseLinks.forceApkUpdate) ||
          (isExe && releaseLinks.forceExeUpdate))
    );

    const isBelowMinRequired = Boolean(
      isNativeShell &&
        minRequiredVersion &&
        compareSemver(installedInfo.version, minRequiredVersion) < 0
    );

    const isAlreadyAtNativeLatest = Boolean(
      nativeLatestVersion &&
        installedInfo.isNativeReported &&
        compareSemver(installedInfo.version, nativeLatestVersion) >= 0
    );

    // Stable key strictly tied to the native release (NOT web OTA buildTime),
    // so regular OTA deployments never re-trigger this native update popup.
    const releaseKey = `native_${platform}_${minRequiredVersion || nativeLatestVersion || (forceFlag ? 'forced' : 'none')}`;

    const completedKey = `${COMPLETED_UPDATE_PREFIX}${platform}`;
    const alreadyCompletedThisRelease = readStoredFlag(completedKey) === releaseKey;

    // Show ONLY when a true direct-install native update is required:
    // 1) Installed APK/EXE shell is older than minRequiredApkVersion / minRequiredExeVersion, OR
    // 2) Admin explicitly enabled forceNativeUpdate / forceApkUpdate / forceExeUpdate
    //    (and the native shell is not already on >= latest native version).
    const requiresForcedUpdate = Boolean(forceFlag && !isAlreadyAtNativeLatest);
    const shouldShow =
      isNativeShell &&
      !alreadyCompletedThisRelease &&
      (isBelowMinRequired || requiresForcedUpdate);

    const isMandatory = shouldShow;

    const downloadUrl = isExe
      ? resolveDownloadUrl(releaseLinks.windowsExeUrl, FALLBACK_WINDOWS_EXE_URL, targetVersion)
      : resolveDownloadUrl(releaseLinks.androidApkUrl, FALLBACK_ANDROID_APK_URL, targetVersion);

    return {
      shouldShow,
      isMandatory,
      isApk,
      isExe,
      releaseKey,
      platformLabel: isExe ? 'Windows (.exe)' : isApk ? 'Android (.apk)' : 'App Update (APK / EXE)',
      targetVersion,
      downloadUrl,
      notes:
        releaseLinks.releaseNotes ||
        'Yeh update OTA se nahi ho sakti — naya latest version direct install karein.',
    };
  }, [platform, installedInfo.version, installedInfo.isNativeReported, releaseLinks]);

  const completedStorageKey = `${COMPLETED_UPDATE_PREFIX}${platform}`;
  const popupShownStorageKey = `${POPUP_SHOWN_PREFIX}${platform}`;
  const dismissedBannerStorageKey = `${DISMISSED_BANNER_PREFIX}${platform}`;

  const [completedLocally, setCompletedLocally] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);

  useEffect(() => {
    if (!updateInfo.shouldShow) {
      setPopupOpen(false);
      return;
    }

    if (readStoredFlag(completedStorageKey) === updateInfo.releaseKey) {
      setCompletedLocally(true);
      setPopupOpen(false);
      setBannerDismissed(true);
      return;
    }

    setCompletedLocally(false);

    // Show the popup modal ONLY ONCE per update releaseKey (so reopening the app never spams the popup again!)
    const alreadyShownPopup = readStoredFlag(popupShownStorageKey) === updateInfo.releaseKey;
    if (!alreadyShownPopup) {
      setPopupOpen(true);
      writeStoredFlag(popupShownStorageKey, updateInfo.releaseKey);
    } else {
      setPopupOpen(false);
    }

    // Top bar stays visible until the user installs/clicks update (for mandatory) or dismisses (for optional)
    const alreadyDismissedBanner =
      !updateInfo.isMandatory &&
      readStoredFlag(dismissedBannerStorageKey) === updateInfo.releaseKey;
    setBannerDismissed(alreadyDismissedBanner);
  }, [
    updateInfo.shouldShow,
    updateInfo.releaseKey,
    updateInfo.isMandatory,
    completedStorageKey,
    popupShownStorageKey,
    dismissedBannerStorageKey,
  ]);

  if (!updateInfo.shouldShow || completedLocally) return null;

  const markUpdateCompleted = () => {
    writeStoredFlag(completedStorageKey, updateInfo.releaseKey);
    writeStoredFlag(popupShownStorageKey, updateInfo.releaseKey);
    writeStoredFlag(dismissedBannerStorageKey, updateInfo.releaseKey);
    setCompletedLocally(true);
    setPopupOpen(false);
    setBannerDismissed(true);
  };

  const triggerDownload = (type: 'android' | 'windows' = updateInfo.isExe ? 'windows' : 'android') => {
    const url =
      type === 'windows'
        ? resolveDownloadUrl(releaseLinks.windowsExeUrl, FALLBACK_WINDOWS_EXE_URL, updateInfo.targetVersion)
        : resolveDownloadUrl(releaseLinks.androidApkUrl, FALLBACK_ANDROID_APK_URL, updateInfo.targetVersion);

    // Mark this release as updated/acknowledged so this exact popup & banner never repeat again
    markUpdateCompleted();

    onNotify?.(
      type === 'windows'
        ? `Boss Social Windows (.exe) v${updateInfo.targetVersion} download start ho rahi hai...`
        : `Boss Social Android (.apk) v${updateInfo.targetVersion} download start ho rahi hai...`
    );

    void openExternalCampaignUrl(url).then((opened) => {
      if (!opened) {
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', type === 'windows' ? 'BossSocial-Setup.exe' : 'BossSocial.apk');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    });
  };

  const handleDismissOptional = () => {
    setPopupOpen(false);
    if (!updateInfo.isMandatory) {
      setBannerDismissed(true);
      writeStoredFlag(dismissedBannerStorageKey, updateInfo.releaseKey);
    }
  };

  return (
    <>
      {/* TOP STICKY UPDATE NOTIFICATION BAR */}
      {(!bannerDismissed || updateInfo.isMandatory) && (
        <div
          className={`sticky top-0 z-40 w-full border-b px-3 py-2 shadow-lg ${
            updateInfo.isMandatory
              ? 'bg-gradient-to-r from-red-900/95 via-amber-900/95 to-red-900/95 border-amber-400/70'
              : 'bg-gradient-to-r from-emerald-950/95 via-[#0B1221] to-amber-950/95 border-emerald-400/50'
          }`}
          role="alert"
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  updateInfo.isMandatory
                    ? 'bg-amber-400 text-[#020617] animate-pulse'
                    : 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/40'
                }`}
              >
                {updateInfo.isExe ? (
                  <Monitor className="w-4 h-4" />
                ) : (
                  <Smartphone className="w-4 h-4" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-black text-white leading-tight truncate">
                  {updateInfo.isMandatory ? '⚠️ Zaroori Update!' : '✨ Naya Update Available!'}{' '}
                  <span className="text-amber-300">
                    {updateInfo.platformLabel} v{updateInfo.targetVersion}
                  </span>
                </p>
                <p className="text-[10px] text-slate-200 truncate">
                  {updateInfo.isMandatory
                    ? 'Naya EXE/APK install karna zaroori hai taake app sahi chale.'
                    : updateInfo.notes}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => triggerDownload()}
                className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020617] text-[11px] font-black inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                Update Install Karein
              </button>
              <button
                type="button"
                onClick={markUpdateCompleted}
                className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-slate-100 text-[10px] font-bold cursor-pointer whitespace-nowrap"
              >
                Already Updated
              </button>
              {!updateInfo.isMandatory && (
                <button
                  type="button"
                  onClick={handleDismissOptional}
                  aria-label="Dismiss update banner"
                  className="p-1 rounded-md text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ONE-TIME PER-VERSION UPDATE POPUP MODAL */}
      {popupOpen && (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="App Update Required"
        >
          <div
            className={`relative w-full max-w-sm rounded-3xl p-5 space-y-4 text-center shadow-2xl border-2 animate-winner-pop ${
              updateInfo.isMandatory
                ? 'bg-gradient-to-b from-[#2a120a] via-[#0B1221] to-[#020617] border-amber-400/75'
                : 'bg-gradient-to-b from-[#08241d] via-[#0B1221] to-[#020617] border-emerald-400/60'
            }`}
          >
            <button
              type="button"
              onClick={() => (updateInfo.isMandatory ? setPopupOpen(false) : handleDismissOptional())}
              aria-label="Close Update Popup"
              className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-slate-900/80 hover:bg-slate-800 border border-white/15 text-slate-300 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex flex-col items-center gap-2">
              <div
                className={`w-16 h-16 rounded-2xl flex items-center justify-center shadow-lg ${
                  updateInfo.isMandatory
                    ? 'bg-gradient-to-br from-amber-400 to-orange-500 text-[#020617]'
                    : 'bg-gradient-to-br from-emerald-400 to-teal-400 text-[#020617]'
                }`}
              >
                {updateInfo.isMandatory ? (
                  <AlertTriangle className="w-8 h-8" />
                ) : (
                  <Sparkles className="w-8 h-8" />
                )}
              </div>

              <span className="px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/50 text-amber-200 text-[10px] font-black uppercase tracking-wider">
                {updateInfo.isMandatory ? 'Mandatory Update' : 'New Version Available'}
              </span>

              <h3 className="text-xl font-black text-white leading-tight">
                {updateInfo.platformLabel} v{updateInfo.targetVersion}
              </h3>

              <p className="text-xs text-slate-200 leading-relaxed">
                {updateInfo.notes}
              </p>
            </div>

            <div className="space-y-2">
              {updateInfo.isApk || updateInfo.isExe ? (
                <button
                  type="button"
                  onClick={() => triggerDownload()}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 hover:opacity-95 text-[#020617] text-sm font-black inline-flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-amber-500/25"
                >
                  <Download className="w-4 h-4" />
                  {updateInfo.isExe ? 'New Windows EXE Download' : 'New Android APK Download'}
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => triggerDownload('android')}
                    className="py-2.5 px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5" /> APK
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerDownload('windows')}
                    className="py-2.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#020617] text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Monitor className="w-3.5 h-3.5" /> EXE
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={markUpdateCompleted}
                  className="py-2 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold cursor-pointer"
                >
                  Already Updated
                </button>
                <button
                  type="button"
                  onClick={() => (updateInfo.isMandatory ? setPopupOpen(false) : handleDismissOptional())}
                  className="py-2 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-300 text-[11px] font-bold cursor-pointer"
                >
                  {updateInfo.isMandatory ? 'Close Popup' : 'Baad Mein'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
