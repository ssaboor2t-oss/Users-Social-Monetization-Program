import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, Monitor, RefreshCw, Smartphone, Sparkles, X } from 'lucide-react';
import { DEFAULT_RELEASE_LINKS, ReleaseLinksConfig } from '../types/models';
import { APP_VERSION } from '../version';
import { isAndroidNativeOrWebView, openExternalCampaignUrl } from '../utils/externalLinks';
import { normalizeExternalUrl } from '../utils/videoLinks';

const FALLBACK_ANDROID_APK_URL =
  'https://github.com/ssaboor2t-oss/users-social-monetization-program/releases/download/latest-build/BossSocial.apk';
const FALLBACK_WINDOWS_EXE_URL =
  'https://github.com/ssaboor2t-oss/users-social-monetization-program/releases/download/latest-build/BossSocial-Setup.exe';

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

interface NativeAppDownloadsProps {
  releaseLinks?: ReleaseLinksConfig;
  variant?: 'auth' | 'support' | 'compact';
  onCheckUpdates?: () => void;
  isCheckingUpdates?: boolean;
  onNotify?: (msg: string) => void;
}

export const NativeAppDownloads: React.FC<NativeAppDownloadsProps> = ({
  releaseLinks = DEFAULT_RELEASE_LINKS,
  variant = 'auth',
  onCheckUpdates,
  isCheckingUpdates = false,
  onNotify,
}) => {
  const [deferredPrompt, setDeferredPrompt] = useState<{
    prompt: () => void;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  } | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIOSModal, setShowIOSModal] = useState(false);
  const [showApkPromptModal, setShowApkPromptModal] = useState(false);
  const [apkDownloadUrl, setApkDownloadUrl] = useState('');

  useEffect(() => {
    const isStandaloneMode =
      (typeof window !== 'undefined' &&
        window.matchMedia?.('(display-mode: standalone)')?.matches) ||
      Boolean((navigator as { standalone?: boolean }).standalone);
    if (isStandaloneMode) {
      setIsStandalone(true);
      return;
    }

    const ua = navigator.userAgent;
    setIsIOS(/iphone|ipad|ipod/i.test(ua));

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as unknown as {
        prompt: () => void;
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
      });
    };

    const handleInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handler);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const handlePwaInstall = async () => {
    if (isIOS) {
      setShowIOSModal(true);
      return;
    }
    if (!deferredPrompt) {
      setShowIOSModal(true);
      return;
    }
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsStandalone(true);
      if (onNotify) onNotify('Boss Social PWA App successfully installed!');
    }
    setDeferredPrompt(null);
  };

  const handleDownload = (type: 'android' | 'windows') => {
    const ver =
      type === 'android'
        ? releaseLinks.latestApkVersion || releaseLinks.version || APP_VERSION
        : releaseLinks.latestExeVersion || releaseLinks.version || APP_VERSION;
    const rawUrl =
      type === 'android'
        ? resolveDownloadUrl(releaseLinks.androidApkUrl, FALLBACK_ANDROID_APK_URL, ver)
        : resolveDownloadUrl(releaseLinks.windowsExeUrl, FALLBACK_WINDOWS_EXE_URL, ver);
    const fallbackUrl = type === 'android' ? FALLBACK_ANDROID_APK_URL : FALLBACK_WINDOWS_EXE_URL;
    const url = normalizeExternalUrl(rawUrl) || fallbackUrl;

    if (type === 'android' && isAndroidNativeOrWebView()) {
      setApkDownloadUrl(url);
      setShowApkPromptModal(true);
      return;
    }

    if (onNotify) {
      onNotify(
        type === 'android'
          ? `Android APK (v${releaseLinks.version || APP_VERSION}) download browser mein khul rahi hai...`
          : `Windows Setup (.exe) download start ho rahi hai...`
      );
    }

    void openExternalCampaignUrl(url).then((opened) => {
      if (!opened) {
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', type === 'android' ? 'BossSocial.apk' : 'BossSocial-Setup.exe');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    });
  };

  const executeDirectApkDownload = () => {
    const target = normalizeExternalUrl(apkDownloadUrl || FALLBACK_ANDROID_APK_URL) || FALLBACK_ANDROID_APK_URL;
    setShowApkPromptModal(false);

    // 1. Try native JS bridge
    const capWin = window as unknown as {
      BossSocialNative?: { openUrl?: (u: string) => boolean };
    };
    if (typeof capWin.BossSocialNative?.openUrl === 'function') {
      try {
        const ok = capWin.BossSocialNative.openUrl(target);
        if (ok) return;
      } catch {
        // fallback
      }
    }

    // 2. Open via _system / standard window.open
    try {
      const opened = window.open(target, '_system', 'noopener,noreferrer');
      if (opened) return;
    } catch {
      // fallback
    }

    // 3. Fallback direct anchor
    const link = document.createElement('a');
    link.href = target;
    link.setAttribute('download', 'BossSocial.apk');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (variant === 'compact') {
    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => handleDownload('android')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-300 text-xs font-bold transition cursor-pointer"
          title="Download Android APK"
        >
          <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
          <span>Android .APK</span>
        </button>
        <button
          type="button"
          onClick={() => handleDownload('windows')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-300 text-xs font-bold transition cursor-pointer"
          title="Download Windows .EXE"
        >
          <Monitor className="w-3.5 h-3.5 text-cyan-400" />
          <span>Windows .EXE</span>
        </button>
      </div>
    );
  }

  const isAuthCompact = variant === 'auth';

  return (
    <div
      className={`rounded-2xl bg-gradient-to-br from-[#0B1221] to-[#0F172A] border border-emerald-500/30 shadow-xl ${
        isAuthCompact ? 'p-2.5 space-y-2' : 'p-3.5 sm:p-4 space-y-3'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`rounded-lg bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0 ${
              isAuthCompact ? 'w-6 h-6' : 'w-7 h-7'
            }`}
          >
            <Download className={isAuthCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-extrabold text-white truncate">
              {isAuthCompact ? 'Download Native App (APK / EXE)' : 'Official Native Apps & OTA Updates'}
            </h3>
            {!isAuthCompact && (
              <p className="text-[10px] text-emerald-300">
                1-Time Install • Automatic Over-The-Air Updates
              </p>
            )}
          </div>
        </div>

        {onCheckUpdates && (
          <button
            type="button"
            disabled={isCheckingUpdates}
            onClick={onCheckUpdates}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#273549] border border-white/10 text-[11px] font-bold text-slate-200 transition cursor-pointer disabled:opacity-60"
            title="Check for Over-The-Air live updates"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-emerald-400 ${isCheckingUpdates ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">Check Updates</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {/* Android .APK Button */}
        <button
          type="button"
          onClick={() => handleDownload('android')}
          className={`group relative rounded-xl bg-[#020617] hover:bg-emerald-950/30 border border-emerald-500/40 hover:border-emerald-400 transition cursor-pointer shadow-sm ${
            isAuthCompact
              ? 'flex items-center justify-center gap-2 px-2.5 py-2 text-left'
              : 'flex flex-col items-center justify-center p-3 text-center'
          }`}
        >
          <div
            className={`rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400 group-hover:scale-105 transition-transform shrink-0 ${
              isAuthCompact ? 'w-7 h-7' : 'w-9 h-9 rounded-xl mb-1.5'
            }`}
          >
            <Smartphone className={isAuthCompact ? 'w-4 h-4' : 'w-5 h-5'} />
          </div>
          <div className={isAuthCompact ? 'min-w-0' : ''}>
            <span className="block text-[11px] sm:text-xs font-extrabold text-white truncate">
              Android (.apk)
            </span>
            <span className="block text-[9px] sm:text-[10px] text-emerald-300">
              v{releaseLinks.version || APP_VERSION} • 1-Click
            </span>
          </div>
          {!isAuthCompact && (
            <span className="mt-1 text-[9px] font-mono text-slate-400 bg-[#1E293B] px-2 py-0.5 rounded-full">
              v{releaseLinks.version || APP_VERSION} • OTA Ready
            </span>
          )}
        </button>

        {/* Windows .EXE Button */}
        <button
          type="button"
          onClick={() => handleDownload('windows')}
          className={`group relative rounded-xl bg-[#020617] hover:bg-cyan-950/30 border border-cyan-500/40 hover:border-cyan-400 transition cursor-pointer shadow-sm ${
            isAuthCompact
              ? 'flex items-center justify-center gap-2 px-2.5 py-2 text-left'
              : 'flex flex-col items-center justify-center p-3 text-center'
          }`}
        >
          <div
            className={`rounded-lg bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400 group-hover:scale-105 transition-transform shrink-0 ${
              isAuthCompact ? 'w-7 h-7' : 'w-9 h-9 rounded-xl mb-1.5'
            }`}
          >
            <Monitor className={isAuthCompact ? 'w-4 h-4' : 'w-5 h-5'} />
          </div>
          <div className={isAuthCompact ? 'min-w-0' : ''}>
            <span className="block text-[11px] sm:text-xs font-extrabold text-white truncate">
              Windows (.exe)
            </span>
            <span className="block text-[9px] sm:text-[10px] text-cyan-300">
              v{releaseLinks.version || APP_VERSION} • 64-Bit
            </span>
          </div>
          {!isAuthCompact && (
            <span className="mt-1 text-[9px] font-mono text-slate-400 bg-[#1E293B] px-2 py-0.5 rounded-full">
              v{releaseLinks.version || APP_VERSION} • 64-Bit
            </span>
          )}
        </button>
      </div>

      {/* Optional PWA 1-Tap Install Option */}
      {!isStandalone && (
        <div
          className={`flex items-center justify-between rounded-xl bg-[#1E293B]/70 border border-white/[0.08] px-3 text-xs ${
            isAuthCompact ? 'py-1.5' : 'pt-1 py-2'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="text-slate-300 text-[10px] sm:text-[11px]">
              {isIOS ? 'iPhone / iPad Safari:' : 'Browser Instant PWA:'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handlePwaInstall()}
            className="text-[10px] sm:text-[11px] font-extrabold text-amber-300 hover:text-amber-200 underline cursor-pointer"
          >
            {isIOS ? 'Share → Add to Home' : 'Install PWA 1-Tap'}
          </button>
        </div>
      )}

      {/* Mobile APK Download Prompt Modal (Ensures Chrome/Browser Download Manager opens properly) */}
      {showApkPromptModal && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4">
          <div className="bg-[#0f172a] border border-emerald-500/50 rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-emerald-400" />
                Boss Social APK Download
              </h3>
              <button
                type="button"
                onClick={() => setShowApkPromptModal(false)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs text-slate-300">
              <p className="font-semibold text-emerald-300">
                📲 Android APK Download &amp; Install:
              </p>
              <p className="leading-relaxed">
                Neeche <strong className="text-white">"Download APK Now"</strong> button dabate hi download manager start ho jayega aur notification bar mein progress show hogi. Download complete hone par open kar ke <strong className="text-emerald-400">Install</strong> dabayein!
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowApkPromptModal(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 text-slate-300 hover:text-white text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeDirectApkDownload()}
                className="flex-1 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-emerald-500/20"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Download APK Now</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* iOS Help Modal */}
      {showIOSModal && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4">
          <div className="bg-[#0f172a] border border-emerald-500/50 rounded-2xl p-5 max-w-sm w-full space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-400" />
              iPhone / iPad Install Guide
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              1. Safari browser ke bottom mein <strong className="text-emerald-400">Share</strong>{' '}
              icon dabayein.<br />
              2. Neeche scroll kar ke{' '}
              <strong className="text-emerald-400">Add to Home Screen</strong> select karein.<br />
              3. Top right par <strong className="text-emerald-400">Add</strong> tap karein!
            </p>
            <button
              type="button"
              onClick={() => setShowIOSModal(false)}
              className="w-full py-2 bg-emerald-500 hover:bg-emerald-400 text-[#020617] font-extrabold text-xs rounded-xl cursor-pointer"
            >
              Samajh Gaya (Done)
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default NativeAppDownloads;
