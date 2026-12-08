import { Capacitor } from '@capacitor/core';

export interface PlatformLaunchMeta {
  id:
    | 'youtube'
    | 'tiktok'
    | 'instagram'
    | 'facebook'
    | 'trustpilot'
    | 'playstore'
    | 'whatsapp'
    | 'web';
  name: string;
  appLabel: string;
  badgeText: string;
  accentClass: string;
  iconBgClass: string;
  emoji: string;
}

interface CapacitorWindowLike {
  BossSocialNative?: {
    openUrl?: (url: string) => boolean;
  };
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      Browser?: {
        open?: (options: { url: string; windowName?: string }) => Promise<void>;
      };
    };
  };
}

/**
 * Safely normalizes any campaign / task URL to an absolute `http:` or `https:` URL.
 * Extracts the first `http(s)://` URL if a promoter pasted extra caption text around it.
 * Rejects dangerous protocols (`javascript:`, `data:`, `vbscript:`, `file:`).
 */
export function normalizeExternalUrl(rawUrl: string | null | undefined): string | null {
  let trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  // Extract first http(s):// URL if surrounded by text/spaces (e.g. TikTok share captions)
  const embeddedMatch = trimmed.match(/https?:\/\/[^\s<>"']+/i);
  if (embeddedMatch && /\s/.test(trimmed)) {
    trimmed = embeddedMatch[0].replace(/[),.;!?]+$/, '');
  }

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return null;
  }

  let candidate = trimmed;
  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Detects whether the app is currently running inside the Android Capacitor APK
 * or an Android WebView container (where in-WebView external navigation fails).
 */
export function isAndroidNativeOrWebView(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {
    // Ignore Capacitor detection errors on pure web/SSR
  }
  const capWin = window as unknown as CapacitorWindowLike;
  if (typeof capWin.Capacitor?.isNativePlatform === 'function') {
    try {
      if (capWin.Capacitor.isNativePlatform()) return true;
    } catch {
      // ignore
    }
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /Android/i.test(ua) && (/;\s*wv\)/i.test(ua) || /Version\/\d+\.\d+.*Chrome/i.test(ua));
}

/**
 * Returns clean display branding for the target social/review platform so users
 * immediately recognize which real app (`YouTube`, `TikTok`, `Instagram`, `Facebook`,
 * `Trustpilot`, `Play Store`, etc.) will open.
 */
export function detectPlatformLaunchMeta(
  rawUrl: string | null | undefined,
  category?: string | null,
  platform?: string | null
): PlatformLaunchMeta {
  const normalized = normalizeExternalUrl(rawUrl) || (rawUrl || '').trim();
  const hay = `${normalized} ${category || ''} ${platform || ''}`.toLowerCase();

  if (hay.includes('youtube.com') || hay.includes('youtu.be') || hay.includes('youtube')) {
    return {
      id: 'youtube',
      name: 'YouTube',
      appLabel: 'YouTube App',
      badgeText: 'YOUTUBE',
      accentClass: 'border-red-500/45 bg-red-500/10 text-red-300',
      iconBgClass: 'bg-red-600 text-white shadow-red-600/30',
      emoji: '▶️',
    };
  }

  if (hay.includes('tiktok.com') || hay.includes('tiktok')) {
    return {
      id: 'tiktok',
      name: 'TikTok',
      appLabel: 'TikTok App',
      badgeText: 'TIKTOK',
      accentClass: 'border-pink-400/45 bg-pink-500/10 text-pink-200',
      iconBgClass: 'bg-gradient-to-br from-cyan-400 via-slate-900 to-pink-500 text-white shadow-pink-500/25',
      emoji: '🎵',
    };
  }

  if (hay.includes('instagram.com') || hay.includes('instagr.am') || hay.includes('instagram')) {
    return {
      id: 'instagram',
      name: 'Instagram',
      appLabel: 'Instagram App',
      badgeText: 'INSTAGRAM',
      accentClass: 'border-fuchsia-400/45 bg-fuchsia-500/10 text-fuchsia-200',
      iconBgClass: 'bg-gradient-to-br from-amber-400 via-pink-500 to-purple-600 text-white shadow-fuchsia-500/25',
      emoji: '📸',
    };
  }

  if (
    hay.includes('facebook.com') ||
    hay.includes('fb.watch') ||
    hay.includes('fb.com') ||
    hay.includes('facebook')
  ) {
    return {
      id: 'facebook',
      name: 'Facebook',
      appLabel: 'Facebook App',
      badgeText: 'FACEBOOK',
      accentClass: 'border-blue-400/45 bg-blue-500/10 text-blue-200',
      iconBgClass: 'bg-blue-600 text-white shadow-blue-600/30',
      emoji: '📘',
    };
  }

  if (hay.includes('trustpilot.com') || hay.includes('trustpilot')) {
    return {
      id: 'trustpilot',
      name: 'Trustpilot',
      appLabel: 'Trustpilot',
      badgeText: 'TRUSTPILOT',
      accentClass: 'border-emerald-400/45 bg-emerald-500/10 text-emerald-200',
      iconBgClass: 'bg-emerald-600 text-white shadow-emerald-600/30',
      emoji: '⭐',
    };
  }

  if (
    hay.includes('play.google.com') ||
    hay.includes('app_download') ||
    hay.includes('play_store')
  ) {
    return {
      id: 'playstore',
      name: 'Play Store',
      appLabel: 'Play Store App',
      badgeText: 'PLAY STORE',
      accentClass: 'border-teal-400/45 bg-teal-500/10 text-teal-200',
      iconBgClass: 'bg-gradient-to-br from-emerald-500 to-cyan-500 text-white shadow-teal-500/25',
      emoji: '📲',
    };
  }

  if (hay.includes('wa.me') || hay.includes('whatsapp.com') || hay.includes('whatsapp')) {
    return {
      id: 'whatsapp',
      name: 'WhatsApp',
      appLabel: 'WhatsApp App',
      badgeText: 'WHATSAPP',
      accentClass: 'border-green-400/45 bg-green-500/10 text-green-200',
      iconBgClass: 'bg-[#25D366] text-[#020617] shadow-green-500/25',
      emoji: '💬',
    };
  }

  return {
    id: 'web',
    name: 'Browser',
    appLabel: 'Browser App',
    badgeText: 'LINK',
    accentClass: 'border-cyan-400/45 bg-cyan-500/10 text-cyan-200',
    iconBgClass: 'bg-cyan-600 text-white shadow-cyan-600/25',
    emoji: '🌐',
  };
}

function triggerAnchorFallback(url: string, target: '_blank' | '_system' = '_blank'): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = target;
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    window.setTimeout(() => {
      try {
        anchor.remove();
      } catch {
        // ignore cleanup errors
      }
    }, 100);
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens an external campaign / task URL directly in the user's real installed app
 * (YouTube, TikTok, Instagram, Facebook, Trustpilot, WhatsApp, Play Store) or system
 * browser across Android APK (Capacitor / WebView), Windows Electron `.exe`, and Web.
 * Prevents Android WebView "Web connection error" caused by in-WebView navigation.
 */
export async function openExternalCampaignUrl(rawUrl: string): Promise<boolean> {
  // Always normalize to a clean https:// (or http://) universal link — never construct raw intent:// strings in JS
  const url = normalizeExternalUrl(rawUrl);
  if (!url || typeof window === 'undefined') {
    return false;
  }

  const capWin = window as unknown as CapacitorWindowLike;

  // 1. Direct Android APK Native JS Bridge (bypasses WebView navigation completely -> Intent.ACTION_VIEW -> real app!)
  const nativeOpenUrl = capWin.BossSocialNative?.openUrl;
  if (typeof nativeOpenUrl === 'function') {
    try {
      const ok = nativeOpenUrl.call(capWin.BossSocialNative, url);
      if (ok !== false) {
        return true;
      }
    } catch {
      // Fall through to Capacitor Browser / window.open
    }
  }

  // 2. On Android Capacitor APK: use @capacitor/browser if registered at runtime
  if (isAndroidNativeOrWebView()) {
    const browserOpen = capWin.Capacitor?.Plugins?.Browser?.open;
    if (typeof browserOpen === 'function') {
      try {
        await browserOpen({ url });
        return true;
      } catch {
        // Fall through to clean window.open('_blank') intercepted by MainActivity BridgeWebViewClient
      }
    }
  }

  // 3. Clean HTTPS universal link via window.open('_blank', 'noopener,noreferrer')
  //    - Android APK MainActivity intercepts & opens the real installed YouTube/TikTok/IG/FB app or Chrome via Intent.ACTION_VIEW
  //    - Windows Electron `.exe` intercepts & calls shell.openExternal(url)
  //    - Web browsers open a clean new tab
  try {
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (opened) {
      return true;
    }
  } catch {
    // Fall through to anchor click fallback
  }

  // 4. Programmatic <a href="https://..." target="_blank" rel="noopener noreferrer"> fallback
  return triggerAnchorFallback(url, '_blank');
}
