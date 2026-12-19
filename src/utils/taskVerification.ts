import { EarningTask, TaskCategory } from '../types/models';
import { currentPktDateString } from './crypto';

export const MIN_PROOF_FILE_BYTES = 15 * 1024; // 15 KB strict minimum

export interface ScreenshotOcrResult {
  decision: 'auto_approved' | 'pending_approval' | 'reject';
  rejectReason?: string;
  flagReason?: string;
  confidence: number;
  ocrSummary: string;
}

export interface RetentionProgressRecord {
  daysCompleted: number;
  lastCheckInDate: string;
  todayStartedAt: number | null;
  retentionDays: number;
}

/**
 * Extracts an 11-character YouTube video ID from watch, shorts, youtu.be, embed, or live URLs.
 */
export function extractYouTubeVideoId(rawUrl: string | null | undefined): string | null {
  const url = (rawUrl || '').trim();
  if (!url) return null;
  const patterns = [
    /(?:youtube\.com\/watch\?.*v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/|youtube\.com\/live\/)([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = url.match(re);
    if (m?.[1]) return m[1];
  }
  try {
    const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
    const v = parsed.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
  } catch {
    // ignore malformed URL
  }
  return null;
}

/**
 * Validates that the uploaded proof file is strictly larger than 15 KB.
 */
export function validateProofFileSize(file: File): { valid: boolean; reason?: string } {
  if (!file.type.startsWith('image/')) {
    return { valid: false, reason: 'Sirf valid image / screenshot file upload karein.' };
  }
  if (file.size <= MIN_PROOF_FILE_BYTES) {
    return {
      valid: false,
      reason: `Screenshot file bohat chhoti hai (${Math.max(1, Math.round(file.size / 1024))} KB). Clear real screenshot (> 15 KB) upload karein.`,
    };
  }
  return { valid: true };
}

/**
 * Validates that a screenshot was captured AFTER the required elapsed watch/stay time
 * (with a 5-second grace tolerance).
 */
export function validateScreenshotTimestamp(params: {
  file: File;
  taskStartedAt: number | null;
  requiredSeconds: number;
  toleranceSeconds?: number;
}): { valid: boolean; reason?: string; elapsedSeconds: number } {
  const { file, taskStartedAt, requiredSeconds, toleranceSeconds = 5 } = params;
  if (!taskStartedAt || taskStartedAt <= 0) {
    return {
      valid: false,
      elapsedSeconds: 0,
      reason: 'Pehle upar button se task link kholein aur poora time mukammal karne ke baad END mein screenshot lein.',
    };
  }
  const minRequiredMs = Math.max(0, (requiredSeconds - toleranceSeconds) * 1000);
  const fileTime = typeof file.lastModified === 'number' && file.lastModified > 0 ? file.lastModified : Date.now();
  const elapsedMs = fileTime - taskStartedAt;
  const elapsedSeconds = Math.floor(elapsedMs / 1000);

  if (elapsedMs < minRequiredMs) {
    const needed = Math.max(1, requiredSeconds - toleranceSeconds);
    return {
      valid: false,
      elapsedSeconds,
      reason:
        elapsedMs < 0
          ? 'Purana screenshot upload nahi ho sakta! Task start karne ke baad poora time guzar kar naya END screenshot lein.'
          : `Screenshot jaldi liya gaya hai (${Math.max(0, elapsedSeconds)}s). Kam az kam ${needed}s ruk kar END mein naya screenshot lein warna auto-reject hoga.`,
    };
  }
  return { valid: true, elapsedSeconds };
}

const NATURAL_REVIEWS = [
  'Great experience and very reliable service! Staff was helpful and everything went smoothly. Highly recommended.',
  'Bohat achi service mili, quality aur timing dono zabardast hain. Zaroor dobara try karunga!',
  'Very satisfied with the overall quality and fast response. Definitely deserves 5 stars.',
  'Honest, polite, and super easy to deal with. Had a wonderful experience from start to finish.',
  'Best experience so far! Everything matched what was promised and support was quick.',
  'Highly professional and trustworthy. Truly happy with the results and service quality.',
  'Awesome experience! Clean, quick, and reliable — easily a 5-star recommendation.',
  'Really impressed with the service and attention to detail. Would gladly recommend to friends.',
];

/**
 * Generates a natural, deterministic 5-star review suggestion per user & task for Maps/Trustpilot tasks.
 */
export function getSuggestedReviewForTask(taskId: string, title: string, seed = ''): string {
  const key = `${taskId}_${seed}_${title}`;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return NATURAL_REVIEWS[hash % NATURAL_REVIEWS.length];
}

function getRetentionStorageKey(userId: string, campaignId: string): string {
  const cleanUid = (userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const cleanCmp = (campaignId || 'cmp').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return `boss_app_retention_v1_${cleanUid}_${cleanCmp}`;
}

export function loadRetentionProgress(
  userId: string,
  campaignId: string,
  defaultRetentionDays: number
): RetentionProgressRecord {
  const safeDays = Math.max(1, Math.min(30, Math.round(defaultRetentionDays || 1)));
  try {
    const raw = localStorage.getItem(getRetentionStorageKey(userId, campaignId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RetentionProgressRecord>;
      return {
        daysCompleted: Math.max(0, Math.min(safeDays, Number(parsed.daysCompleted) || 0)),
        lastCheckInDate: typeof parsed.lastCheckInDate === 'string' ? parsed.lastCheckInDate : '',
        todayStartedAt: typeof parsed.todayStartedAt === 'number' ? parsed.todayStartedAt : null,
        retentionDays: safeDays,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    daysCompleted: 0,
    lastCheckInDate: '',
    todayStartedAt: null,
    retentionDays: safeDays,
  };
}

export function saveRetentionProgress(
  userId: string,
  campaignId: string,
  record: RetentionProgressRecord
): void {
  try {
    localStorage.setItem(getRetentionStorageKey(userId, campaignId), JSON.stringify(record));
  } catch {
    // ignore storage errors
  }
}

export function isTodayRetentionAlreadyChecked(record: RetentionProgressRecord): boolean {
  return Boolean(record.lastCheckInDate && record.lastCheckInDate === currentPktDateString());
}

/**
 * Extracts meaningful target identifier tokens (channel handle, domain, business/app name) from a task.
 */
function extractTargetTokens(task: EarningTask): string[] {
  const tokens = new Set<string>();
  const rawUrl = (task.targetUrl || '').trim();
  try {
    const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
    const hostClean = parsed.hostname.replace(/^www\.|^m\./i, '').toLowerCase();
    const hostBase = hostClean.split('.')[0] || '';
    const genericHosts = new Set([
      'youtube',
      'youtu',
      'tiktok',
      'instagram',
      'instagr',
      'facebook',
      'fb',
      'whatsapp',
      'wa',
      'play',
      'google',
      'maps',
      'trustpilot',
      'goo',
      'vm',
      'vt',
    ]);
    if (hostBase.length >= 3 && !genericHosts.has(hostBase)) {
      tokens.add(hostBase);
      tokens.add(hostClean);
    }
    if (hostClean.includes('trustpilot') && parsed.pathname.includes('/review/')) {
      const biz = parsed.pathname.split('/review/')[1]?.split('/')[0]?.toLowerCase() || '';
      const bizBase = biz.replace(/^www\./, '').split('.')[0] || '';
      if (bizBase.length >= 3) tokens.add(bizBase);
    }
    const handleMatch = parsed.pathname.match(/\/@([a-zA-Z0-9._-]{3,})/);
    if (handleMatch?.[1]) {
      tokens.add(handleMatch[1].toLowerCase());
      tokens.add(`@${handleMatch[1].toLowerCase()}`);
    }
    if (hostClean.includes('play.google.com')) {
      const pkg = parsed.searchParams.get('id');
      if (pkg) {
        pkg
          .toLowerCase()
          .split('.')
          .filter((p) => p.length >= 3 && !['com', 'org', 'net', 'app', 'android', 'pk'].includes(p))
          .forEach((p) => tokens.add(p));
      }
    }
  } catch {
    // ignore invalid URL
  }

  const stopWords = new Set([
    'watch',
    'video',
    'views',
    'view',
    'shorts',
    'short',
    'reels',
    'reel',
    'subscribe',
    'subscribers',
    'follow',
    'followers',
    'like',
    'likes',
    'channel',
    'page',
    'youtube',
    'tiktok',
    'instagram',
    'facebook',
    'whatsapp',
    'google',
    'maps',
    'trustpilot',
    'review',
    'reviews',
    'pack',
    'testers',
    'testing',
    'install',
    'installs',
    'download',
    'with',
    'your',
    'this',
    'that',
    'from',
    'campaign',
    'real',
    'fast',
    'long',
    'standard',
    'boss',
    'social',
    'viral',
    'active',
    'non',
    'drop',
    'click',
    'search',
    'browse',
    'star',
    'stars',
    'local',
  ]);
  const titleWords = `${task.title || ''} ${task.sponsorName || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9@._-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w) && !/^\d+s?$/.test(w));

  for (const w of titleWords.slice(0, 6)) {
    tokens.add(w);
  }
  return Array.from(tokens);
}

/**
 * Runs client-side OCR via Tesseract.js on the uploaded proof image data URL.
 */
async function extractTextWithTesseract(imageDataUrl: string): Promise<{ text: string; confidence: number }> {
  const tesseractMod = await import('tesseract.js');
  const worker = await tesseractMod.createWorker('eng');
  try {
    const result = await worker.recognize(imageDataUrl);
    return {
      text: (result?.data?.text || '').toLowerCase(),
      confidence: Math.max(0, Math.min(100, Math.round(result?.data?.confidence || 0))),
    };
  } finally {
    await worker.terminate().catch(() => {});
  }
}

/**
 * Executes platform-specific OCR anti-cheat checks and determines the 2-layer verdict:
 * - 'reject' (hard block: unfollowed status or bare Play Store install screen)
 * - 'auto_approved' (high-confidence OCR match + timestamp passed)
 * - 'pending_approval' (low/unclear OCR match, timestamp passed -> manual Admin review)
 */
export async function verifyTaskScreenshotWithOcr(params: {
  task: EarningTask;
  imageDataUrl: string;
  suggestedReviewText?: string;
}): Promise<ScreenshotOcrResult> {
  const { task, imageDataUrl, suggestedReviewText } = params;
  let ocrText = '';
  let ocrConfidence = 0;

  try {
    const res = await extractTextWithTesseract(imageDataUrl);
    ocrText = res.text;
    ocrConfidence = res.confidence;
  } catch {
    return {
      decision: 'pending_approval',
      flagReason: 'Low OCR Match - Manual Review',
      confidence: 0,
      ocrSummary: 'OCR unavailable — queued for manual review',
    };
  }

  const normalizedText = ocrText.replace(/\s+/g, ' ').trim();
  const targetTokens = extractTargetTokens(task);
  const matchedTokens = targetTokens.filter((tok) => normalizedText.includes(tok));
  const hasTargetMatch = matchedTokens.length > 0;
  const snippet = normalizedText.slice(0, 120);

  // 1. Follow / Subscribe Tasks — strictly require "subscribed", "following", or "joined"
  if (
    task.isFollowOrSubscribeTask ||
    task.category === TaskCategory.YOUTUBE_SUBSCRIBE ||
    task.category === TaskCategory.WHATSAPP
  ) {
    const hasConfirmedStatus =
      /\bsubscribed\b/.test(normalizedText) ||
      /\bfollowing\b/.test(normalizedText) ||
      /\bjoined\b/.test(normalizedText);

    const hasUnfollowedOnly =
      !hasConfirmedStatus &&
      (/\bsubscribe\b/.test(normalizedText) ||
        /\bfollow\b/.test(normalizedText) ||
        /\bjoin\b/.test(normalizedText));

    if (hasUnfollowedOnly) {
      return {
        decision: 'reject',
        rejectReason:
          'Screenshot mein abhi "Subscribe / Follow / Join" likha hai (confirm nahi hua). Pehle Follow/Subscribe/Join kar ke dobara screenshot upload karein.',
        confidence: ocrConfidence,
        ocrSummary: snippet,
      };
    }

    if (hasConfirmedStatus && (hasTargetMatch || ocrConfidence >= 55)) {
      return {
        decision: 'auto_approved',
        confidence: Math.max(ocrConfidence, hasTargetMatch ? 85 : 70),
        ocrSummary: snippet,
      };
    }

    return {
      decision: 'pending_approval',
      flagReason: 'Low OCR Match - Manual Review',
      confidence: ocrConfidence,
      ocrSummary: snippet,
    };
  }

  // 2. App Installs & Play Store 15 Testers Pack (Day 1: require logged-in app screen, reject bare Play Store listing)
  if (task.category === TaskCategory.APP_DOWNLOAD || task.category === TaskCategory.PLAY_STORE_TESTER) {
    const isPlayStoreListingOnly =
      (/\binstall\b/.test(normalizedText) || /\buninstall\b/.test(normalizedText) || /\bplay store\b/.test(normalizedText)) &&
      !/\b(profile|account|logout|sign out|dashboard|settings|welcome|my account)\b/.test(normalizedText);

    if (isPlayStoreListingOnly) {
      return {
        decision: 'reject',
        rejectReason:
          'Sirf Play Store "Install" screen accept nahi hogi! App khol kar ID/account banayein aur logged-in Profile/Home screen ka screenshot upload karein.',
        confidence: ocrConfidence,
        ocrSummary: snippet,
      };
    }

    const hasLoggedInCue = /\b(profile|account|home|dashboard|settings|logout|sign out|welcome|menu|wallet|notifications)\b/.test(
      normalizedText
    );
    if (hasLoggedInCue && (hasTargetMatch || ocrConfidence >= 60)) {
      return {
        decision: 'auto_approved',
        confidence: Math.max(ocrConfidence, 78),
        ocrSummary: snippet,
      };
    }
    return {
      decision: 'pending_approval',
      flagReason: 'Low OCR Match - Manual Review',
      confidence: ocrConfidence,
      ocrSummary: snippet,
    };
  }

  // 3. Google Maps & Trustpilot Reviews
  if (task.category === TaskCategory.GOOGLE_MAPS || task.category === TaskCategory.TRUSTPILOT) {
    const hasReviewCue =
      /\b(just now|posted|your review|edited|review|stars?|helpful|trustpilot|verified|google)\b/.test(
        normalizedText
      );
    const suggestedWords = (suggestedReviewText || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 5);
    const matchedReviewWords = suggestedWords.filter((w) => normalizedText.includes(w));

    if (hasReviewCue && (hasTargetMatch || matchedReviewWords.length >= 2)) {
      return {
        decision: 'auto_approved',
        confidence: Math.max(ocrConfidence, 82),
        ocrSummary: snippet,
      };
    }
    return {
      decision: 'pending_approval',
      flagReason: 'Low OCR Match - Manual Review',
      confidence: ocrConfidence,
      ocrSummary: snippet,
    };
  }

  // 4. Video Watch (YouTube / TikTok / Instagram / Facebook) & Search CTR / Website
  const platformCues = [
    'youtube',
    'tiktok',
    'instagram',
    'facebook',
    'subscribe',
    'like',
    'comment',
    'share',
    'views',
    'reel',
    'http',
    'www',
  ];
  const hasPlatformCue = platformCues.some((c) => normalizedText.includes(c));

  if ((hasTargetMatch && ocrConfidence >= 35) || (hasPlatformCue && ocrConfidence >= 65)) {
    return {
      decision: 'auto_approved',
      confidence: Math.max(ocrConfidence, hasTargetMatch ? 80 : 68),
      ocrSummary: snippet,
    };
  }

  return {
    decision: 'pending_approval',
    flagReason: 'Low OCR Match - Manual Review',
    confidence: ocrConfidence,
    ocrSummary: snippet,
  };
}
