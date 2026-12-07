import { TaskCategory } from '../types/models';

export type VideoEmbedPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'other';

export interface EmbeddedPlayerInfo {
  platform: VideoEmbedPlatform;
  /** Exact embeddable iframe URL, or null when no exact video/post ID can be guaranteed. */
  embedUrl: string | null;
  /** Normalized safe external campaign URL. */
  directUrl: string;
  platformLabel: string;
  isVertical: boolean;
  /** True when the URL is a TikTok short link (vm./vt./t/) that can be checked via oEmbed/noembed. */
  needsTikTokShortResolve: boolean;
  fallbackHint?: string;
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const TIKTOK_ID_RE = /^\d{15,22}$/;
const INSTAGRAM_CODE_RE = /^[A-Za-z0-9_-]{5,40}$/;

/**
 * Ensures the URL uses http(s) so unsafe schemes (javascript:, data:, etc.) are never rendered.
 */
export function normalizeExternalUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return '';
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  }
}

/**
 * Extracts an exact 11-character YouTube video ID from watch, youtu.be, shorts, embed, live, or /v/ URLs.
 * Returns null if no exact 11-character ID is present (never returns a hardcoded fallback ID).
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  const safeUrl = normalizeExternalUrl(rawUrl);
  if (!safeUrl) return null;

  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const parts = parsed.pathname.split('/').filter(Boolean);

    let candidate = '';
    if (host === 'youtu.be') {
      candidate = parts[0] || '';
    } else if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    ) {
      const markerIdx = parts.findIndex((seg) =>
        ['shorts', 'embed', 'live', 'v', 'e'].includes(seg.toLowerCase())
      );
      if (markerIdx !== -1 && parts[markerIdx + 1]) {
        candidate = parts[markerIdx + 1];
      } else {
        candidate = parsed.searchParams.get('v') || '';
      }
    }

    const cleaned = candidate.trim();
    if (YOUTUBE_ID_RE.test(cleaned)) return cleaned;
  } catch {
    // Fallback regex below
  }

  const regexMatch = safeUrl.match(
    /(?:[?&]v=|youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:shorts|embed|live|v)\/)([A-Za-z0-9_-]{11})(?:[?&#/]|$)/i
  );
  return regexMatch?.[1] && YOUTUBE_ID_RE.test(regexMatch[1]) ? regexMatch[1] : null;
}

/**
 * Extracts an exact numeric TikTok video ID (typically 19 digits, 15-22 digits supported).
 * Returns null if the URL is a profile or short link without a numeric video ID.
 */
export function extractTikTokVideoId(rawUrl: string): string | null {
  const safeUrl = normalizeExternalUrl(rawUrl);
  if (!safeUrl) return null;

  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('tiktok.com')) return null;

    const pathMatch = parsed.pathname.match(
      /\/(?:video|photo|v|embed\/v2|embed|player\/v1)\/(\d{15,22})(?:\.html)?(?:\/|$)/i
    );
    if (pathMatch?.[1] && TIKTOK_ID_RE.test(pathMatch[1])) {
      return pathMatch[1];
    }

    for (const key of ['item_id', 'share_item_id', 'aweme_id', 'video_id']) {
      const qVal = (parsed.searchParams.get(key) || '').trim();
      if (TIKTOK_ID_RE.test(qVal)) return qVal;
    }
  } catch {
    // Fallback regex below
  }

  const fallbackMatch = safeUrl.match(/tiktok\.com\/.*\/(?:video|photo|v)\/(\d{15,22})(?:\.html|[?&#/]|$)/i);
  return fallbackMatch?.[1] && TIKTOK_ID_RE.test(fallbackMatch[1]) ? fallbackMatch[1] : null;
}

/**
 * Returns true if the URL is a TikTok short redirect link (vm.tiktok.com, vt.tiktok.com, or tiktok.com/t/...).
 */
export function isTikTokShortUrl(rawUrl: string): boolean {
  const safeUrl = normalizeExternalUrl(rawUrl);
  if (!safeUrl) return false;
  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
      return parsed.pathname.replace(/\//g, '').length > 0;
    }
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
      return /^\/t\/[A-Za-z0-9_-]+/i.test(parsed.pathname);
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * Builds the official TikTok embed v2 URL for an exact numeric video ID.
 */
export function buildTikTokEmbedUrl(videoId: string): string {
  return `https://www.tiktok.com/embed/v2/${encodeURIComponent(videoId)}`;
}

/**
 * Resolves a TikTok short link (vm./vt./t/) to an exact numeric video ID using public oEmbed / noembed.
 * Returns null safely if CORS/network prevents resolution (caller shows direct "Open Exact Campaign Link" card).
 */
export async function resolveTikTokShortUrlVideoId(
  rawUrl: string,
  signal?: AbortSignal
): Promise<string | null> {
  const safeUrl = normalizeExternalUrl(rawUrl);
  if (!safeUrl) return null;

  const direct = extractTikTokVideoId(safeUrl);
  if (direct) return direct;

  const endpoints = [
    `https://www.tiktok.com/oembed?url=${encodeURIComponent(safeUrl)}`,
    `https://noembed.com/embed?url=${encodeURIComponent(safeUrl)}`,
  ];

  for (const endpoint of endpoints) {
    if (signal?.aborted) return null;
    try {
      const resp = await fetch(endpoint, { signal, mode: 'cors' });
      if (!resp.ok) continue;
      const data = (await resp.json()) as Record<string, unknown>;

      const productId = typeof data.embed_product_id === 'string' ? data.embed_product_id.trim() : '';
      if (TIKTOK_ID_RE.test(productId)) return productId;

      const html = typeof data.html === 'string' ? data.html : '';
      const dataIdMatch = html.match(/data-video-id=["'](\d{15,22})["']/i);
      if (dataIdMatch?.[1] && TIKTOK_ID_RE.test(dataIdMatch[1])) return dataIdMatch[1];

      const citeMatch = html.match(/cite=["']([^"']+)["']/i);
      if (citeMatch?.[1]) {
        const fromCite = extractTikTokVideoId(citeMatch[1]);
        if (fromCite) return fromCite;
      }

      const urlField = typeof data.url === 'string' ? data.url : '';
      if (urlField) {
        const fromUrl = extractTikTokVideoId(urlField);
        if (fromUrl) return fromUrl;
      }
    } catch {
      // Try next endpoint or fall back cleanly to direct link card
    }
  }

  return null;
}

/**
 * Extracts exact Instagram media type (/reel/, /p/, /tv/) and shortcode.
 * Returns null if no exact post/reel shortcode exists.
 */
export function extractInstagramMedia(
  rawUrl: string
): { kind: 'reel' | 'p' | 'tv'; shortcode: string } | null {
  const safeUrl = normalizeExternalUrl(rawUrl);
  if (!safeUrl) return null;

  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'instagram.com' && !host.endsWith('.instagram.com')) return null;

    const match = parsed.pathname.match(
      /\/(reels?|p|tv)\/([A-Za-z0-9_-]{5,40})(?:\/|$)/i
    );
    if (match?.[1] && match?.[2] && INSTAGRAM_CODE_RE.test(match[2])) {
      const rawKind = match[1].toLowerCase();
      const kind: 'reel' | 'p' | 'tv' =
        rawKind.startsWith('reel') ? 'reel' : rawKind === 'tv' ? 'tv' : 'p';
      return { kind, shortcode: match[2] };
    }
  } catch {
    // Fallback regex below
  }

  const fallback = safeUrl.match(
    /instagram\.com\/(?:[^/]+\/)?(reels?|p|tv)\/([A-Za-z0-9_-]{5,40})(?:[/?#]|$)/i
  );
  if (fallback?.[1] && fallback?.[2] && INSTAGRAM_CODE_RE.test(fallback[2])) {
    const rawKind = fallback[1].toLowerCase();
    const kind: 'reel' | 'p' | 'tv' =
      rawKind.startsWith('reel') ? 'reel' : rawKind === 'tv' ? 'tv' : 'p';
    return { kind, shortcode: fallback[2] };
  }

  return null;
}

/**
 * Returns true when the URL points to a specific Facebook video, watch link, or reel (not a bare homepage/profile).
 */
export function isFacebookEmbeddableVideoUrl(rawUrl: string): boolean {
  const safeUrl = normalizeExternalUrl(rawUrl);
  if (!safeUrl) return false;
  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname.toLowerCase();

    if (host === 'fb.watch' || host.endsWith('.fb.watch')) {
      return path.replace(/\//g, '').length > 0;
    }
    if (host === 'facebook.com' || host.endsWith('.facebook.com')) {
      if (path.includes('/reel/') || path.includes('/videos/') || path.includes('/watch')) {
        return path.includes('/watch')
          ? Boolean(parsed.searchParams.get('v')) || path.replace(/\/watch\/?/, '').length > 0
          : true;
      }
      if (path.includes('/video.php') && Boolean(parsed.searchParams.get('v'))) {
        return true;
      }
      if (/\/share\/[rv]\//i.test(path)) {
        return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * Resolves the exact in-app embed URL for a campaign task.
 * STRICT ANTI-RANDOM GUARD: Never returns hardcoded/demo video IDs or search fallback embeds.
 * When an exact video/post ID cannot be extracted, `embedUrl` is `null` so the UI renders
 * a clean "Open Exact Campaign Link" card pointing straight to `task.targetUrl`.
 */
export function resolveEmbeddedVideoPlayer(
  rawUrl: string,
  category?: TaskCategory
): EmbeddedPlayerInfo {
  const directUrl = normalizeExternalUrl(rawUrl);
  const lower = directUrl.toLowerCase();

  // 1. YouTube
  if (
    lower.includes('youtube.com') ||
    lower.includes('youtu.be') ||
    lower.includes('youtube-nocookie.com') ||
    category === TaskCategory.YOUTUBE_VIDEO
  ) {
    const videoId = extractYouTubeVideoId(directUrl);
    return {
      platform: 'youtube',
      embedUrl: videoId
        ? `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0`
        : null,
      directUrl,
      platformLabel: 'YouTube In-App Player',
      isVertical: lower.includes('/shorts/'),
      needsTikTokShortResolve: false,
      fallbackHint: videoId
        ? undefined
        : 'Exact YouTube video ID could not be parsed from this link. Open the exact campaign link directly to watch.',
    };
  }

  // 2. TikTok
  if (lower.includes('tiktok.com') || category === TaskCategory.TIKTOK) {
    const videoId = extractTikTokVideoId(directUrl);
    const isShort = !videoId && isTikTokShortUrl(directUrl);
    return {
      platform: 'tiktok',
      embedUrl: videoId ? buildTikTokEmbedUrl(videoId) : null,
      directUrl,
      platformLabel: 'TikTok In-App Player',
      isVertical: true,
      needsTikTokShortResolve: isShort,
      fallbackHint: videoId
        ? undefined
        : 'TikTok short link or profile URL detected. Open the exact campaign link directly to watch the promoted video.',
    };
  }

  // 3. Instagram
  if (lower.includes('instagram.com') || category === TaskCategory.INSTAGRAM) {
    const media = extractInstagramMedia(directUrl);
    return {
      platform: 'instagram',
      embedUrl: media
        ? `https://www.instagram.com/${media.kind}/${encodeURIComponent(media.shortcode)}/embed/`
        : null,
      directUrl,
      platformLabel: 'Instagram In-App Player',
      isVertical: true,
      needsTikTokShortResolve: false,
      fallbackHint: media
        ? undefined
        : 'Exact Instagram reel/post code could not be parsed. Open the exact campaign link directly.',
    };
  }

  // 4. Facebook
  if (
    lower.includes('facebook.com') ||
    lower.includes('fb.watch') ||
    category === TaskCategory.FACEBOOK
  ) {
    const canEmbed = isFacebookEmbeddableVideoUrl(directUrl);
    return {
      platform: 'facebook',
      embedUrl: canEmbed
        ? `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(
            directUrl
          )}&show_text=false&autoplay=true`
        : null,
      directUrl,
      platformLabel: 'Facebook Watch In-App Player',
      isVertical: lower.includes('/reel'),
      needsTikTokShortResolve: false,
      fallbackHint: canEmbed
        ? undefined
        : 'Exact Facebook video/reel link could not be embedded. Open the exact campaign link directly.',
    };
  }

  return {
    platform: 'other',
    embedUrl: null,
    directUrl,
    platformLabel: 'Campaign Video Link',
    isVertical: false,
    needsTikTokShortResolve: false,
    fallbackHint: 'Open the exact campaign link directly to watch the promoted video.',
  };
}
