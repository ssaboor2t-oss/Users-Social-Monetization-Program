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

function resolveDownloadUrl(rawUrl: string | undefined, fallbackUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (
    !trimmed ||
    trimmed.includes('github.com/bosssocial/') ||
    trimmed.includes('github.com/ssaboor2t/boss-social/') ||
    trimmed.endsWith('/releases/latest') ||
    trimmed.endsWith('/releases/latest/')
  ) {
    return fallbackUrl;
  }
  return trimmed;
}

function getInstalledNativeVersion(): string {
  if (typeof window === 'undefined') return APP_VERSION;
  try {
    const urlVer = new URLSearchParams(window.location.search).get('nativeVer') ||
      new URLSearchParams(window.location.search).get('app_version');
    if (urlVer && urlVer.trim()) return urlVer.trim();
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
      return nativeVer.trim();
    }
  } catch {
    // ignore native bridge error
  }
  return APP_VERSION;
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
  const installedVersion = useMemo(() => getInstalledNativeVersion(), []);

  const updateInfo = useMemo(() => {
    const isApk = platform === 'android_apk';
    const isExe = platform === 'windows_exe';
    const targetVersion = isApk
      ? releaseLinks.latestApkVersion || releaseLinks.version
      : isExe
        ? releaseLinks.latestExeVersion || releaseLinks.version
        : releaseLinks.version;
    const minRequiredVersion = isApk
      ? releaseLinks.minRequiredApkVersion
      : isExe
        ? releaseLinks.minRequiredExeVersion
        : undefined;

    const isBelowLatest = Boolean(targetVersion && compareSemver(installedVersion, targetVersion) < 0);
    const isBelowMinRequired = Boolean(
      minRequiredVersion && compareSemver(installedVersion, minRequiredVersion) < 0
    );

    const forceFlag = Boolean(
      releaseLinks.forceNativeUpdate ||
        (isApk && releaseLinks.forceApkUpdate) ||
        (isExe && releaseLinks.forceExeUpdate)
    );

    // Show on APK/EXE whenever forced, below minRequired, or newer version exists.
    // On Web, show a gentle top banner only if Admin explicitly forced a native update so everyone stays aware.
    const shouldShow =
      (isApk || isExe)
        ? Boolean(forceFlag || isBelowMinRequired || isBelowLatest)
        : Boolean(forceFlag);

    const isMandatory = Boolean(forceFlag || isBelowMinRequired);
    const downloadUrl = isExe
      ? resolveDownloadUrl(releaseLinks.windowsExeUrl, FALLBACK_WINDOWS_EXE_URL)
      : resolveDownloadUrl(releaseLinks.androidApkUrl, FALLBACK_ANDROID_APK_URL);

    return {
      shouldShow,
      isMandatory,
      isApk,
      isExe,
      platformLabel: isExe ? 'Windows (.exe)' : isApk ? 'Android (.apk)' : 'App Update (APK / EXE)',
      targetVersion: targetVersion || APP_VERSION,
      downloadUrl,
      notes:
        releaseLinks.releaseNotes ||
        'Nayi features, speed improvements aur zaroori bug fixes ke liye latest version install karein.',
    };
  }, [platform, installedVersion, releaseLinks]);

  const dismissKey = `boss_dismissed_native_update_${platform}_${updateInfo.targetVersion}`;
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);

  useEffect(() => {
    if (!updateInfo.shouldShow) {
      setPopupOpen(false);
      return;
    }
    if (updateInfo.isMandatory) {
      setBannerDismissed(false);
      setPopupOpen(true);
      return;
    }
    try {
      const seen = window.localStorage.getItem(dismissKey) === '1';
      setBannerDismissed(seen);
      setPopupOpen(!seen);
    } catch {
      setBannerDismissed(false);
      setPopupOpen(true);
    }
  }, [updateInfo.shouldShow, updateInfo.isMandatory, dismissKey]);

  if (!updateInfo.shouldShow) return null;

  const triggerDownload = (type: 'android' | 'windows' = updateInfo.isExe ? 'windows' : 'android') => {
    const url =
      type === 'windows'
        ? resolveDownloadUrl(releaseLinks.windowsExeUrl, FALLBACK_WINDOWS_EXE_URL)
        : resolveDownloadUrl(releaseLinks.androidApkUrl, FALLBACK_ANDROID_APK_URL);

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
      try {
        window.localStorage.setItem(dismissKey, '1');
      } catch {
        // ignore storage errors
      }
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

      {/* PROMINENT UPDATE POPUP MODAL */}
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

              <button
                type="button"
                onClick={() => (updateInfo.isMandatory ? setPopupOpen(false) : handleDismissOptional())}
                className="w-full py-2 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-300 text-xs font-bold cursor-pointer"
              >
                {updateInfo.isMandatory ? 'Abhi Band Karein (Top Bar Rahegi)' : 'Baad Mein'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
