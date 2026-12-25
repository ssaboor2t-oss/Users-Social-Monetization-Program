export enum AuthType {
  GOOGLE = 'GOOGLE',
  PHONE_EASYPAISA = 'PHONE_EASYPAISA',
  GUEST = 'GUEST',
}

export interface UserProfile {
  userId: string;
  name: string;
  identifier: string;
  authType: AuthType;
  joinedTimestampMillis: number;
  referralCode: string;
  isPhoneVerified: boolean;
  isGoogleVerified: boolean;
}

export interface KycProfile {
  fullName: string;
  address: string;
  phoneNumber: string;
  cnic: string;
  email: string;
}

export interface KycRegistrationData extends KycProfile {
  password: string;
  enableFingerprint: boolean;
}

export interface BackendAuthSession {
  token: string;
  userId: string;
  ownerUid: string;
  email: string;
  name: string;
  role: string;
  emailVerified: boolean;
}

export enum ServicePlatformGroup {
  ALL = 'ALL',
  YOUTUBE = 'YOUTUBE',
  TIKTOK = 'TIKTOK',
  INSTAGRAM = 'INSTAGRAM',
  FACEBOOK = 'FACEBOOK',
  PLAY_STORE_TESTING = 'PLAY_STORE_TESTING',
  APP_DOWNLOADS = 'APP_DOWNLOADS',
  WHATSAPP_CHANNEL = 'WHATSAPP_CHANNEL',
  GOOGLE_MAPS = 'GOOGLE_MAPS',
  GOOGLE_SEARCH_CTR = 'GOOGLE_SEARCH_CTR',
  TRUSTPILOT = 'TRUSTPILOT',
  BANNER_ADS = 'BANNER_ADS',
}

export const SERVICE_PLATFORM_LABELS: Record<ServicePlatformGroup, string> = {
  [ServicePlatformGroup.ALL]: 'All (21)',
  [ServicePlatformGroup.YOUTUBE]: 'YOUTUBE',
  [ServicePlatformGroup.TIKTOK]: 'TikTok',
  [ServicePlatformGroup.INSTAGRAM]: 'Instagram',
  [ServicePlatformGroup.FACEBOOK]: 'Facebook',
  [ServicePlatformGroup.PLAY_STORE_TESTING]: 'Play Store 15 Testers',
  [ServicePlatformGroup.APP_DOWNLOADS]: 'App Installs',
  [ServicePlatformGroup.WHATSAPP_CHANNEL]: 'WhatsApp Follow',
  [ServicePlatformGroup.GOOGLE_MAPS]: 'Google Maps Review',
  [ServicePlatformGroup.GOOGLE_SEARCH_CTR]: 'Search CTR',
  [ServicePlatformGroup.TRUSTPILOT]: 'Trustpilot',
  [ServicePlatformGroup.BANNER_ADS]: 'Banner Ads',
};

/**
 * Strips any legacy "4,000h" / "4000h" / "(4,000h / Subs)" wording from static or
 * live Admin catalog titles, subtitles, badges, campaigns, and announcements.
 */
export function sanitizeServiceLabel(text: string): string {
  if (!text) return '';
  return text
    .replace(/YouTube\s*\(\s*4,?000\s*h\s*\/\s*Subs\s*\)/gi, 'YOUTUBE')
    .replace(/\(\s*4,?000\s*h\s*\/\s*Subs\s*\)/gi, '')
    .replace(/120s\s+deep\s+watch\s+sessions\s+for\s+4,?000\s*h\s+monetization/gi, '120s deep watch retention sessions')
    .replace(/for\s+4,?000\s*h\s+monetization/gi, 'for deep watch retention')
    .replace(/4,?000\s*h\s*Watchtime\s*Views/gi, 'Long Watch Views')
    .replace(/4,?000\s*h\s*Watchtime/gi, 'Long Watch Views')
    .replace(/4,?000\s*h\s*Pack/gi, 'High Retention')
    .replace(/\b4,?000\s*h(?:ours?)?\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.)])/g, '$1')
    .trim();
}

export function mapPlatformGroupToApiString(group: ServicePlatformGroup): string {
  switch (group) {
    case ServicePlatformGroup.YOUTUBE:
      return 'youtube';
    case ServicePlatformGroup.TIKTOK:
      return 'tiktok';
    case ServicePlatformGroup.INSTAGRAM:
      return 'instagram';
    case ServicePlatformGroup.FACEBOOK:
      return 'facebook';
    case ServicePlatformGroup.PLAY_STORE_TESTING:
      return 'play_store_testing';
    case ServicePlatformGroup.APP_DOWNLOADS:
      return 'app_downloads';
    case ServicePlatformGroup.WHATSAPP_CHANNEL:
      return 'whatsapp_channel';
    case ServicePlatformGroup.GOOGLE_MAPS:
      return 'google_maps';
    case ServicePlatformGroup.GOOGLE_SEARCH_CTR:
      return 'google_search_ctr';
    case ServicePlatformGroup.TRUSTPILOT:
      return 'trustpilot';
    case ServicePlatformGroup.BANNER_ADS:
      return 'banner_ads';
    default:
      return 'youtube';
  }
}

export function isValidTrustpilotReviewUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'trustpilot.com' && !host.endsWith('.trustpilot.com')) return false;
    const path = parsed.pathname.replace(/\/+$/, '');
    return path.length >= 2;
  } catch {
    return false;
  }
}

export interface CampaignTypeConfig {
  id: string;
  serviceId: string;
  platformGroup: ServicePlatformGroup;
  title: string;
  subtitle: string;
  unitLabel: string;
  basePricePkr: number;
  defaultQuantity: number;
  minCount: number;
  maxCount: number;
  stepPreset: number;
  isFlatOrPack: boolean;
  userShareLabel: string;
  rateBadgeText: string;
  brandColor: string;
  urlPlaceholder: string;
}

export const CAMPAIGN_TYPES: CampaignTypeConfig[] = [
  {
    id: 'YT_VIEWS_30S',
    serviceId: 'yt-views-30s',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YouTube Short Watch Views (30s)',
    subtitle: '30s retention watch views (FYF & Recommended)',
    unitLabel: 'Views',
    basePricePkr: 0.30,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 1000000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.15/v • Min Rs. 1/clip',
    rateBadgeText: 'Rs. 0.30/v • Total Rs. 345 / 1K',
    brandColor: '#EF4444',
    urlPlaceholder: 'https://youtube.com/watch?v=...',
  },
  {
    id: 'YT_VIEWS_60S',
    serviceId: 'yt-views-60s',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YouTube Standard Watch Views (60s)',
    subtitle: '60s watch retention, high engagement rate',
    unitLabel: 'Views',
    basePricePkr: 0.50,
    defaultQuantity: 500,
    minCount: 500,
    maxCount: 500000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.25/v • Min Rs. 1/clip',
    rateBadgeText: 'Rs. 0.50/v • Total Rs. 287.5 / 500',
    brandColor: '#DC2626',
    urlPlaceholder: 'https://youtube.com/watch?v=...',
  },
  {
    id: 'YT_VIEWS_120S',
    serviceId: 'yt-views-120s',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YouTube Long Watch Views (120s)',
    subtitle: '120s deep watch retention sessions',
    unitLabel: 'Views',
    basePricePkr: 0.90,
    defaultQuantity: 500,
    minCount: 500,
    maxCount: 200000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.45/v • Min Rs. 1/clip',
    rateBadgeText: 'Rs. 0.90/v • Total Rs. 517.5 / 500',
    brandColor: '#B91C1C',
    urlPlaceholder: 'https://youtube.com/watch?v=...',
  },
  {
    id: 'YT_SUBSCRIBERS',
    serviceId: 'yt-subs',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YouTube Active Subscribers (Non-Drop)',
    subtitle: 'Permanent non-drop channel subscribers + bell',
    unitLabel: 'Subscribers',
    basePricePkr: 1.50,
    defaultQuantity: 50,
    minCount: 50,
    maxCount: 50000,
    stepPreset: 50,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.75/s • Min Rs. 1/task',
    rateBadgeText: 'Rs. 1.50/s • Total Rs. 1,725 / 1K',
    brandColor: '#991B1B',
    urlPlaceholder: 'https://youtube.com/@ChannelName',
  },
  {
    id: 'YT_COMBO',
    serviceId: 'yt-combo',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YouTube Power Combo (1K Views + 1K Subs)',
    subtitle: '1,000 60s Views + 1,000 Real Subscribers bundle',
    unitLabel: 'Units',
    basePricePkr: 2.00,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 1000,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 1.00/u',
    rateBadgeText: 'Rs. 2.00/u • Total Rs. 2,300 / 1K',
    brandColor: '#F59E0B',
    urlPlaceholder: 'https://youtube.com/@ChannelName',
  },
  {
    id: 'TT_VIEWS_30S',
    serviceId: 'tt-views-30s',
    platformGroup: ServicePlatformGroup.TIKTOK,
    title: 'TikTok FYP Viral Views (30s)',
    subtitle: 'Instant FYP algorithm push with 30s watch',
    unitLabel: 'Views',
    basePricePkr: 0.10,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 1000000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.05/v • Min Rs. 1/clip',
    rateBadgeText: 'Rs. 0.10/v • Total Rs. 115 / 1K',
    brandColor: '#06B6D4',
    urlPlaceholder: 'https://tiktok.com/@username/video/...',
  },
  {
    id: 'TT_FOLLOWERS',
    serviceId: 'tt-followers',
    platformGroup: ServicePlatformGroup.TIKTOK,
    title: 'TikTok Creator Followers (Non-Drop)',
    subtitle: 'Non-drop permanent followers to unlock Live',
    unitLabel: 'Followers',
    basePricePkr: 0.60,
    defaultQuantity: 100,
    minCount: 100,
    maxCount: 50000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.30/f • Min Rs. 1/task',
    rateBadgeText: 'Rs. 0.60/f • Total Rs. 690 / 1K',
    brandColor: '#14B8A6',
    urlPlaceholder: 'https://tiktok.com/@username',
  },
  {
    id: 'TT_COMBO',
    serviceId: 'tt-combo',
    platformGroup: ServicePlatformGroup.TIKTOK,
    title: 'TikTok Viral Combo (1K Views + 1K Followers)',
    subtitle: '1,000 Views + 1,000 Real Followers bundle',
    unitLabel: 'Units',
    basePricePkr: 0.70,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 1000,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.35/u • Min Rs. 1/task',
    rateBadgeText: 'Rs. 0.70/u • Total Rs. 805 / 1K',
    brandColor: '#0EA5E9',
    urlPlaceholder: 'https://tiktok.com/@username',
  },
  {
    id: 'IG_REELS_30S',
    serviceId: 'ig-reels-30s',
    platformGroup: ServicePlatformGroup.INSTAGRAM,
    title: 'Instagram Reels Viral Plays (30s)',
    subtitle: 'Explore page 30s Reels plays boost',
    unitLabel: 'Plays',
    basePricePkr: 0.15,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 500000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.08/p • Min Rs. 1/clip',
    rateBadgeText: 'Rs. 0.15/p • Total Rs. 172.5 / 1K',
    brandColor: '#E1306C',
    urlPlaceholder: 'https://instagram.com/reel/...',
  },
  {
    id: 'IG_FOLLOWERS',
    serviceId: 'ig-followers',
    platformGroup: ServicePlatformGroup.INSTAGRAM,
    title: 'Instagram Profile Followers (Refill)',
    subtitle: 'Active Pakistani IG profile followers',
    unitLabel: 'Followers',
    basePricePkr: 0.50,
    defaultQuantity: 100,
    minCount: 100,
    maxCount: 100000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.25/f • Min Rs. 1/task',
    rateBadgeText: 'Rs. 0.50/f • Total Rs. 575 / 1K',
    brandColor: '#C13584',
    urlPlaceholder: 'https://instagram.com/username',
  },
  {
    id: 'IG_COMBO',
    serviceId: 'ig-combo',
    platformGroup: ServicePlatformGroup.INSTAGRAM,
    title: 'IG Creator Combo (1K Reels + 1K Followers)',
    subtitle: '1,000 Reels Plays + 1,000 Followers bundle',
    unitLabel: 'Units',
    basePricePkr: 0.65,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 1000,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.33/u • Min Rs. 1/task',
    rateBadgeText: 'Rs. 0.65/u • Total Rs. 747.5 / 1K',
    brandColor: '#D946EF',
    urlPlaceholder: 'https://instagram.com/username',
  },
  {
    id: 'FB_VIEWS_60S',
    serviceId: 'fb-views-60s',
    platformGroup: ServicePlatformGroup.FACEBOOK,
    title: 'Facebook Video Watch (60s)',
    subtitle: '60s Facebook Watch & Reels views',
    unitLabel: 'Views',
    basePricePkr: 0.30,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 500000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.15/v • Min Rs. 1/clip',
    rateBadgeText: 'Rs. 0.30/v • Total Rs. 345 / 1K',
    brandColor: '#3B82F6',
    urlPlaceholder: 'https://facebook.com/watch/?v=...',
  },
  {
    id: 'FB_FOLLOWERS',
    serviceId: 'fb-followers',
    platformGroup: ServicePlatformGroup.FACEBOOK,
    title: 'Facebook Page Likes & Followers',
    subtitle: 'Real Facebook Page likes & follows',
    unitLabel: 'Followers',
    basePricePkr: 0.50,
    defaultQuantity: 100,
    minCount: 100,
    maxCount: 100000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.25/f • Min Rs. 1/task',
    rateBadgeText: 'Rs. 0.50/f • Total Rs. 575 / 1K',
    brandColor: '#2563EB',
    urlPlaceholder: 'https://facebook.com/YourPage',
  },
  {
    id: 'FB_COMBO',
    serviceId: 'fb-combo',
    platformGroup: ServicePlatformGroup.FACEBOOK,
    title: 'FB Business Combo (1K Views + 1K Followers)',
    subtitle: '1,000 Views + 1,000 Page Followers bundle',
    unitLabel: 'Units',
    basePricePkr: 0.80,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 1000,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 0.40/u • Min Rs. 1/task',
    rateBadgeText: 'Rs. 0.80/u • Total Rs. 920 / 1K',
    brandColor: '#60A5FA',
    urlPlaceholder: 'https://facebook.com/YourPage',
  },
  {
    id: 'PLAY_STORE_LAUNCH',
    serviceId: 'play-store-launching-pack',
    platformGroup: ServicePlatformGroup.PLAY_STORE_TESTING,
    title: 'Play Store 15 Testers Launching Pack',
    subtitle: '15 Closed Testers x 15 Days retention for Google Console',
    unitLabel: 'Testers',
    basePricePkr: 250.0,
    defaultQuantity: 15,
    minCount: 15,
    maxCount: 150,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 125 / tester',
    rateBadgeText: 'Rs. 250/tester • Total Rs. 4,312.5 / 15',
    brandColor: '#34D399',
    urlPlaceholder: 'https://play.google.com/apps/testing/...',
  },
  {
    id: 'APP_INSTALL_NORMAL',
    serviceId: 'app-install-normal',
    platformGroup: ServicePlatformGroup.APP_DOWNLOADS,
    title: 'App Installs & 1-Week Active Keep',
    subtitle: 'Play Store install + 7 days active retention',
    unitLabel: 'Installs',
    basePricePkr: 100.0,
    defaultQuantity: 10,
    minCount: 10,
    maxCount: 5000,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 50 / install',
    rateBadgeText: 'Rs. 100/install • Total Rs. 1,150 / 10',
    brandColor: '#10B981',
    urlPlaceholder: 'https://play.google.com/store/apps/details?id=...',
  },
  {
    id: 'WHATSAPP_CHANNEL',
    serviceId: 'whatsapp-channel-follow',
    platformGroup: ServicePlatformGroup.WHATSAPP_CHANNEL,
    title: 'WhatsApp Channel Follow & Bell',
    subtitle: 'Channel follow + notification bell ON',
    unitLabel: 'Follows',
    basePricePkr: 40.0,
    defaultQuantity: 20,
    minCount: 20,
    maxCount: 20000,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 20 / follow',
    rateBadgeText: 'Rs. 40/follow • Total Rs. 920 / 20',
    brandColor: '#25D366',
    urlPlaceholder: 'https://whatsapp.com/channel/...',
  },
  {
    id: 'GOOGLE_MAPS_REVIEW',
    serviceId: 'google-maps-review',
    platformGroup: ServicePlatformGroup.GOOGLE_MAPS,
    title: 'Google Maps Local 5★ Review',
    subtitle: 'Authentic local guide 5-star review & rating',
    unitLabel: 'Reviews',
    basePricePkr: 60.0,
    defaultQuantity: 5,
    minCount: 5,
    maxCount: 500,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 30 / review',
    rateBadgeText: 'Rs. 60/rev • Total Rs. 345 / 5',
    brandColor: '#22C55E',
    urlPlaceholder: 'https://maps.google.com/?cid=...',
  },
  {
    id: 'GOOGLE_SEARCH_CTR',
    serviceId: 'google-search-ctr',
    platformGroup: ServicePlatformGroup.GOOGLE_SEARCH_CTR,
    title: 'Google Search CTR Click (60s Browse)',
    subtitle: 'Organic keyword search + 60s website browse',
    unitLabel: 'Clicks',
    basePricePkr: 20.0,
    defaultQuantity: 20,
    minCount: 20,
    maxCount: 10000,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 10 / click',
    rateBadgeText: 'Rs. 20/click • Total Rs. 460 / 20',
    brandColor: '#38BDF8',
    urlPlaceholder: 'https://yourwebsite.com (Keyword: ...)',
  },
  {
    id: 'TRUSTPILOT_REVIEWS',
    serviceId: 'trustpilot-reviews',
    platformGroup: ServicePlatformGroup.TRUSTPILOT,
    title: 'Trustpilot 5-Star Reviews',
    subtitle: 'Authentic 5-star business reviews from real verified users',
    unitLabel: 'Reviews',
    basePricePkr: 60.0,
    defaultQuantity: 10,
    minCount: 5,
    maxCount: 5000,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User (50%): Rs. 30 / review',
    rateBadgeText: 'Rs. 60/review • Live Admin Sync',
    brandColor: '#00B67A',
    urlPlaceholder: 'https://www.trustpilot.com/review/yourbusiness.com',
  },
  {
    id: 'STATIC_BANNER_AD',
    serviceId: 'static-banner-ad-7d',
    platformGroup: ServicePlatformGroup.BANNER_ADS,
    title: 'Static Banner Ad Placement (7 Days)',
    subtitle: 'Pinned 7-day full exposure banner in Earn Dashboard',
    unitLabel: 'Weeks',
    basePricePkr: 2000.0,
    defaultQuantity: 1,
    minCount: 1,
    maxCount: 10,
    stepPreset: 1,
    isFlatOrPack: true,
    userShareLabel: 'Flat Ad Placement',
    rateBadgeText: 'Rs. 2,000/wk • Total Rs. 2,300 flat',
    brandColor: '#FBBF24',
    urlPlaceholder: 'https://yourbrand.pk/offer',
  },
];

export function findCampaignTypeByServiceId(id?: string | null): CampaignTypeConfig | undefined {
  if (!id) return undefined;
  const normalized = id.toLowerCase().trim();
  const aliasMap: Record<string, string> = {
    'play-store-launch': 'play-store-launching-pack',
    'gmaps-review': 'google-maps-review',
    'google-ctr': 'google-search-ctr',
    'trustpilot-review': 'trustpilot-reviews',
    'tp-reviews': 'trustpilot-reviews',
    'tp-review': 'trustpilot-reviews',
    trustpilot: 'trustpilot-reviews',
    'whatsapp-follow': 'whatsapp-channel-follow',
    'static-banner-7d': 'static-banner-ad-7d',
  };
  const resolved = aliasMap[normalized] ?? normalized;
  return CAMPAIGN_TYPES.find((c) => c.serviceId.toLowerCase() === resolved);
}

export function calculateStrikeThroughTotal(actualTotalWithTax: number): number {
  return Math.round(actualTotalWithTax / 0.67);
}

export enum CampaignStatus {
  PENDING_VERIFICATION = 'PENDING_VERIFICATION',
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  REJECTED = 'REJECTED',
}

export const CAMPAIGN_STATUS_META: Record<CampaignStatus, { label: string; color: string }> = {
  [CampaignStatus.PENDING_VERIFICATION]: { label: 'Payment In Review', color: '#FBBF24' },
  [CampaignStatus.RUNNING]: { label: 'Active & Running', color: '#34D399' },
  [CampaignStatus.COMPLETED]: { label: 'Completed', color: '#38BDF8' },
  [CampaignStatus.REJECTED]: { label: 'Rejected', color: '#F87171' },
};

export interface ClientCampaign {
  id: string;
  type: CampaignTypeConfig;
  targetUrl: string;
  targetUrls?: string[];
  targetCount: number;
  deliveredCount: number;
  subtotalPkr: number;
  taxPercent: number;
  taxPkr: number;
  isBoosted: boolean;
  boostFeePkr: number;
  totalPricePkr: number;
  chargedAmountPKR: number | null;
  isGiftCampaign: boolean;
  paymentMethod: string;
  senderAccountTitle: string;
  senderAccountNumber: string;
  transactionId: string;
  receiptUploaded: boolean;
  receiptUri: string | null;
  status: CampaignStatus;
  createdAtMillis: number;
  originalTotalPkr?: number;
  goldenCardDiscountPct?: number;
  goldenCardDiscountPkr?: number;
  goldenCardQuotaUsedPkr?: number;
  voucherDiscountPkr?: number;
  paidViaWallet?: boolean;
  paymentSource?: string;
  rawStatus?: string;
  rejectionReason?: string;
  hasPurchasedMin200Package?: boolean;
  durationSeconds?: number;
}

export function isAdminGiftCampaignDisplay(c: ClientCampaign): boolean {
  return (
    c.isGiftCampaign ||
    c.paymentMethod.toLowerCase() === 'admin free gift' ||
    c.chargedAmountPKR === 0 ||
    (c.totalPricePkr === 0 && c.subtotalPkr === 0)
  );
}

export interface ResolvedPlanConfig {
  ratePerActionPkr: number;
  minCount: number;
  maxCount: number;
  taxPercent: number;
  userSharePkr: number | null;
  dailyLimit: number | null;
}

export enum DailyLimitGroup {
  MAPS_REVIEW = 'MAPS_REVIEW',
  PLAY_STORE_PACK = 'PLAY_STORE_PACK',
  NORMAL_APP = 'NORMAL_APP',
  YT_SUBS = 'YT_SUBS',
  YT_120S_VIEW = 'YT_120S_VIEW',
  TIKTOK_FOLLOW = 'TIKTOK_FOLLOW',
  TIKTOK_60S_VIEW = 'TIKTOK_60S_VIEW',
  IG_FOLLOW = 'IG_FOLLOW',
  IG_REELS_60S = 'IG_REELS_60S',
  FB_FOLLOW = 'FB_FOLLOW',
  FB_VIDEO_120S = 'FB_VIDEO_120S',
  WHATSAPP_FOLLOW = 'WHATSAPP_FOLLOW',
  GOOGLE_SEARCH_CTR = 'GOOGLE_SEARCH_CTR',
  TRUSTPILOT_REVIEW = 'TRUSTPILOT_REVIEW',
}

export const DAILY_LIMIT_GROUP_META: Record<
  DailyLimitGroup,
  { label: string; maxPerDay: number; maxDailyEarningsPkr: number }
> = {
  [DailyLimitGroup.MAPS_REVIEW]: { label: 'Google Maps Review', maxPerDay: 10, maxDailyEarningsPkr: 300 },
  [DailyLimitGroup.PLAY_STORE_PACK]: { label: 'Play Store 15 Testers', maxPerDay: 1, maxDailyEarningsPkr: 125 },
  [DailyLimitGroup.NORMAL_APP]: { label: 'App Installs', maxPerDay: 2, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.YT_SUBS]: { label: 'YT Subscribers', maxPerDay: 10, maxDailyEarningsPkr: 150 },
  [DailyLimitGroup.YT_120S_VIEW]: { label: 'YouTube Long Watch Views', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.TIKTOK_FOLLOW]: { label: 'TikTok Follow', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.TIKTOK_60S_VIEW]: { label: 'TikTok Clip Watch', maxPerDay: 20, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.IG_FOLLOW]: { label: 'IG Follow', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.IG_REELS_60S]: { label: 'IG Reels Clip', maxPerDay: 20, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.FB_FOLLOW]: { label: 'FB Follow', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.FB_VIDEO_120S]: { label: 'FB Video Clip', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.WHATSAPP_FOLLOW]: { label: 'WhatsApp Follow', maxPerDay: 6, maxDailyEarningsPkr: 120 },
  [DailyLimitGroup.GOOGLE_SEARCH_CTR]: { label: 'Search CTR', maxPerDay: 20, maxDailyEarningsPkr: 200 },
  [DailyLimitGroup.TRUSTPILOT_REVIEW]: { label: 'Trustpilot Review', maxPerDay: 10, maxDailyEarningsPkr: 300 },
};

export function defaultUserShareForGroup(group: DailyLimitGroup): number {
  const m = DAILY_LIMIT_GROUP_META[group];
  const perTask = m.maxPerDay > 0 ? m.maxDailyEarningsPkr / m.maxPerDay : 1;
  return Math.max(1, perTask);
}

export enum TaskCategory {
  ALL = 'ALL',
  YOUTUBE_VIDEO = 'YOUTUBE_VIDEO',
  YOUTUBE_SUBSCRIBE = 'YOUTUBE_SUBSCRIBE',
  TIKTOK = 'TIKTOK',
  INSTAGRAM = 'INSTAGRAM',
  FACEBOOK = 'FACEBOOK',
  PLAY_STORE_TESTER = 'PLAY_STORE_TESTER',
  APP_DOWNLOAD = 'APP_DOWNLOAD',
  WHATSAPP = 'WHATSAPP',
  GOOGLE_MAPS = 'GOOGLE_MAPS',
  GOOGLE_CTR = 'GOOGLE_CTR',
  TRUSTPILOT = 'TRUSTPILOT',
}

export const TASK_CATEGORY_META: Record<
  TaskCategory,
  { titleEn: string; titleUr: string; brandColor: string }
> = {
  [TaskCategory.ALL]: { titleEn: 'All Tasks', titleUr: 'تمام ٹاسکس', brandColor: '#34D399' },
  [TaskCategory.YOUTUBE_VIDEO]: { titleEn: 'YT Long Watch', titleUr: 'یوٹیوب واچ ٹائم', brandColor: '#EF4444' },
  [TaskCategory.YOUTUBE_SUBSCRIBE]: { titleEn: 'YT Subscribe', titleUr: 'چینل سبسکرائب', brandColor: '#DC2626' },
  [TaskCategory.TIKTOK]: { titleEn: 'TikTok', titleUr: 'ٹک ٹاک', brandColor: '#06B6D4' },
  [TaskCategory.INSTAGRAM]: { titleEn: 'Instagram', titleUr: 'انسٹاگرام', brandColor: '#E1306C' },
  [TaskCategory.FACEBOOK]: { titleEn: 'Facebook', titleUr: 'فیس بک', brandColor: '#3B82F6' },
  [TaskCategory.PLAY_STORE_TESTER]: { titleEn: '15 Testers Pack', titleUr: 'پلے سٹور ٹیسٹر', brandColor: '#34D399' },
  [TaskCategory.APP_DOWNLOAD]: { titleEn: 'App Installs', titleUr: 'ایپس انسٹال', brandColor: '#10B981' },
  [TaskCategory.WHATSAPP]: { titleEn: 'WhatsApp Follow', titleUr: 'واٹس ایپ فالو', brandColor: '#25D366' },
  [TaskCategory.GOOGLE_MAPS]: { titleEn: 'Maps Review', titleUr: 'گوگل میپس ریویو', brandColor: '#22C55E' },
  [TaskCategory.GOOGLE_CTR]: { titleEn: 'Search CTR', titleUr: 'گوگل سرچ', brandColor: '#38BDF8' },
  [TaskCategory.TRUSTPILOT]: { titleEn: 'Trustpilot', titleUr: 'ٹرسٹ پائلٹ ریویو', brandColor: '#00B67A' },
};

export interface EarningTask {
  id: string;
  campaignId?: string;
  creatorUid?: string;
  creatorEmail?: string;
  status?: string;
  completedCount?: number;
  targetQuantity?: number;
  title: string;
  description: string;
  category: TaskCategory;
  dailyLimitGroup: DailyLimitGroup;
  rewardPkr: number;
  originalTaskRatePkr?: number;
  sponsorName: string;
  targetUrl: string;
  targetUrls?: string[];
  serviceId: string;
  parentComboServiceId?: string;
  dailyLimitOverride?: number;
  packageName?: string | null;
  isCompleted: boolean;
  isPendingVerification: boolean;
  isBoostedCampaign: boolean;
  isGiftCampaign: boolean;
  durationSeconds: number;
  isVideoTask: boolean;
  isFollowOrSubscribeTask: boolean;
  platform?: string;
  metric?: string;
  payoutBreakdownNote?: string | null;
}

export enum PaymentMethod {
  EASYPAISA = 'EASYPAISA',
  JAZZCASH = 'JAZZCASH',
  SADAPAY = 'SADAPAY',
  NAYAPAY = 'NAYAPAY',
  PAKISTANI_BANK = 'PAKISTANI_BANK',
  BANK_ISLAMI = 'BANK_ISLAMI',
  BANK_ALFALAH = 'BANK_ALFALAH',
}

export const PAKISTANI_BANKS: string[] = [
  'Meezan Bank',
  'HBL (Habib Bank Limited)',
  'UBL (United Bank Limited)',
  'MCB Bank',
  'Allied Bank (ABL)',
  'Bank Alfalah',
  'Bank Islami',
  'Askari Bank',
  'Faysal Bank',
  'National Bank of Pakistan (NBP)',
  'The Bank of Punjab (BOP)',
  'HabibMetro Bank',
  'JS Bank',
  'Soneri Bank',
  'Standard Chartered Pakistan',
  'Dubai Islamic Bank Pakistan',
  'Al Baraka Bank Pakistan',
  'Summit / Bank Makramah',
];

export const PAYMENT_METHOD_META: Record<
  PaymentMethod,
  { displayName: string; subtitle: string; accountNumberHint: string }
> = {
  [PaymentMethod.EASYPAISA]: {
    displayName: 'Easypaisa',
    subtitle: 'Mobile Wallet (03xx)',
    accountNumberHint: '03001234567',
  },
  [PaymentMethod.JAZZCASH]: {
    displayName: 'JazzCash',
    subtitle: 'Mobile Wallet (03xx)',
    accountNumberHint: '03001234567',
  },
  [PaymentMethod.SADAPAY]: {
    displayName: 'SadaPay',
    subtitle: 'Mobile Wallet / IBAN',
    accountNumberHint: '03001234567',
  },
  [PaymentMethod.NAYAPAY]: {
    displayName: 'NayaPay',
    subtitle: 'Mobile Wallet / IBAN',
    accountNumberHint: '03001234567',
  },
  [PaymentMethod.PAKISTANI_BANK]: {
    displayName: 'All Pakistani Banks',
    subtitle: 'Meezan, HBL, UBL, MCB, Allied & more',
    accountNumberHint: 'PKXX XXXX XXXX XXXX XXXX XXXX',
  },
  [PaymentMethod.BANK_ISLAMI]: {
    displayName: 'Bank Islami',
    subtitle: 'Bank Account / IBAN',
    accountNumberHint: '300800600380016',
  },
  [PaymentMethod.BANK_ALFALAH]: {
    displayName: 'Bank Alfalah',
    subtitle: 'IBAN (PK63ALFH...)',
    accountNumberHint: 'PK63ALFH0977001008094809',
  },
};

export enum WithdrawalStatus {
  PROCESSING = 'PROCESSING',
  APPROVED = 'APPROVED',
  CANCELLED = 'CANCELLED',
}

export const WITHDRAWAL_STATUS_TITLE: Record<WithdrawalStatus, string> = {
  [WithdrawalStatus.PROCESSING]: 'Processing: Will receive within 24 Hours',
  [WithdrawalStatus.APPROVED]: 'Approved & Transferred',
  [WithdrawalStatus.CANCELLED]: 'Cancelled',
};

export interface WithdrawalRequest {
  id: string;
  amountPkr: number;
  method: PaymentMethod;
  bankName?: string | null;
  accountNumber: string;
  accountTitle: string;
  requestedTimestampMillis: number;
  status: WithdrawalStatus;
  remainingSeconds: number;
  isFirstWithdrawal?: boolean;
  depositVerified?: boolean;
  transactionRef?: string | null;
  payoutDeadlineIso?: string | null;
  userNotice?: string | null;
  rejectionReason?: string | null;
}

export interface ReferralMember {
  id: string;
  name: string;
  status: 'active' | 'qualified' | 'pending';
  isActive: boolean;
  referralBonusEarnedPKR: number;
  approvedTasksCount: number;
  joinedAtMillis: number;
}

export type GoldenCardTier = 'NONE' | 'GOLD_5' | 'VIP_GOLD_8';
export type GoldenCardTierKey = 'tier_5' | 'tier_8';
export type GoldenCardCategory = 'packages' | 'shop' | 'escrow' | 'auctions';

export interface GoldenCardConfig {
  enabled: boolean;
  tier5DiscountPercent: number;
  tier5ShoppingLimitPKR: number;
  tier5MinReferredUsers: number;
  tier5MinReferredBuyers: number;
  tier8DiscountPercent: number;
  tier8ShoppingLimitPKR: number;
  tier8MinReferredUsers: number;
  tier8MinReferredBuyers: number;
  applyToPackages: boolean;
  applyToShop: boolean;
  applyToEscrow: boolean;
  applyToAuctions: boolean;
}

export const DEFAULT_GOLDEN_CARD_CONFIG: GoldenCardConfig = {
  enabled: true,
  tier5DiscountPercent: 5,
  tier5ShoppingLimitPKR: 50000,
  tier5MinReferredUsers: 50,
  tier5MinReferredBuyers: 10,
  tier8DiscountPercent: 8,
  tier8ShoppingLimitPKR: 100000,
  tier8MinReferredUsers: 100,
  tier8MinReferredBuyers: 30,
  applyToPackages: true,
  applyToShop: true,
  applyToEscrow: false,
  applyToAuctions: false,
};

export function toGoldenCardTierKey(tier?: GoldenCardTier | string | null): GoldenCardTierKey | undefined {
  const clean = String(tier ?? '').trim().toUpperCase();
  if (clean === 'VIP_GOLD_8' || clean === 'TIER_8') return 'tier_8';
  if (clean === 'GOLD_5' || clean === 'TIER_5') return 'tier_5';
  return undefined;
}

export function isGoldenCardCategoryEnabled(
  config: GoldenCardConfig | null | undefined,
  category?: GoldenCardCategory
): boolean {
  const cfg = config ?? DEFAULT_GOLDEN_CARD_CONFIG;
  if (!cfg.enabled) return false;
  if (!category) return true;
  if (category === 'packages') return cfg.applyToPackages !== false;
  if (category === 'shop') return cfg.applyToShop !== false;
  if (category === 'escrow') return cfg.applyToEscrow === true;
  if (category === 'auctions') return cfg.applyToAuctions === true;
  return true;
}

export interface GoldenCardStatus {
  tier: GoldenCardTier;
  tierKey?: GoldenCardTierKey;
  enabled: boolean;
  isActive?: boolean;
  isExpired?: boolean;
  expiresAtMs?: number;
  validFromMs?: number;
  rawStatus?: string;
  discountPct: number;
  shoppingLimitPKR: number;
  usedShoppingPKR: number;
  remainingQuotaPKR: number;
  referredUsersCount: number;
  referredBuyersCount: number;
}

export interface GoldenCardDiscountBreakdown {
  originalTotalPKR: number;
  eligibleAmountPKR: number;
  discountPct: number;
  discountPKR: number;
  finalPayablePKR: number;
  quotaConsumedPKR: number;
  tier: GoldenCardTier;
  tierUsed?: GoldenCardTierKey;
  remainingQuotaAfterPKR: number;
}

export function computeGoldenCardStatus(input?: {
  referredUsersCount?: number;
  referredBuyersCount?: number;
  goldenCardTier?: string;
  goldenCardDiscountPct?: number;
  goldenCardShoppingLimitPKR?: number;
  goldenCardUsedShoppingPKR?: number;
  goldenCardActive?: boolean;
  goldenCardExpiresAtMs?: number;
  goldenCardValidFromMs?: number;
  goldenCardStatus?: string;
  goldenCardExpired?: boolean;
  config?: GoldenCardConfig | null;
} | null, configOverride?: GoldenCardConfig | null): GoldenCardStatus {
  const cfg = configOverride ?? input?.config ?? DEFAULT_GOLDEN_CARD_CONFIG;
  const rawStatusNorm = String(input?.goldenCardStatus ?? '').trim().toLowerCase();
  const explicitExpiredFlag = input?.goldenCardExpired === true || rawStatusNorm === 'expired';
  const expiresAtMs =
    typeof input?.goldenCardExpiresAtMs === 'number' &&
    Number.isFinite(input.goldenCardExpiresAtMs) &&
    input.goldenCardExpiresAtMs > 0
      ? input.goldenCardExpiresAtMs
      : undefined;
  const validFromMs =
    typeof input?.goldenCardValidFromMs === 'number' &&
    Number.isFinite(input.goldenCardValidFromMs) &&
    input.goldenCardValidFromMs > 0
      ? input.goldenCardValidFromMs
      : undefined;
  const isPastExpiry = Boolean(expiresAtMs && expiresAtMs <= Date.now());
  const isEnabled =
    cfg.enabled !== false &&
    (input?.goldenCardActive !== false || explicitExpiredFlag || isPastExpiry) &&
    rawStatusNorm !== 'paused' &&
    rawStatusNorm !== 'disabled';
  const users = Math.max(0, Math.floor(Number(input?.referredUsersCount ?? 0) || 0));
  const buyers = Math.max(0, Math.floor(Number(input?.referredBuyersCount ?? 0) || 0));
  const used = Math.max(0, Number(input?.goldenCardUsedShoppingPKR ?? 0) || 0);

  let autoTier: GoldenCardTier = 'NONE';
  if (users >= cfg.tier8MinReferredUsers && buyers >= cfg.tier8MinReferredBuyers) {
    autoTier = 'VIP_GOLD_8';
  } else if (users >= cfg.tier5MinReferredUsers && buyers >= cfg.tier5MinReferredBuyers) {
    autoTier = 'GOLD_5';
  }

  const rawTier = String(input?.goldenCardTier ?? '').trim().toUpperCase();
  const explicitDeactivated =
    (input?.goldenCardActive === false && !explicitExpiredFlag && !isPastExpiry) ||
    rawTier === 'NONE';
  const rawPctInput = Number(input?.goldenCardDiscountPct ?? 0);
  const inferredTierFromPct: GoldenCardTier =
    !explicitDeactivated && Number.isFinite(rawPctInput) && rawPctInput >= 8
      ? 'VIP_GOLD_8'
      : !explicitDeactivated && Number.isFinite(rawPctInput) && rawPctInput >= 5
        ? 'GOLD_5'
        : 'NONE';

  const serverTier: GoldenCardTier =
    rawTier === 'VIP_GOLD_8' || rawTier === 'TIER_8'
      ? 'VIP_GOLD_8'
      : rawTier === 'GOLD_5' || rawTier === 'TIER_5'
        ? 'GOLD_5'
        : rawTier === 'NONE'
          ? 'NONE'
          : inferredTierFromPct;

  const rank = (t: GoldenCardTier) => (t === 'VIP_GOLD_8' ? 2 : t === 'GOLD_5' ? 1 : 0);
  const tier: GoldenCardTier = explicitDeactivated
    ? 'NONE'
    : rank(serverTier) >= rank(autoTier)
      ? serverTier
      : autoTier;

  const configPct =
    tier === 'VIP_GOLD_8'
      ? Math.max(0, cfg.tier8DiscountPercent)
      : tier === 'GOLD_5'
        ? Math.max(0, cfg.tier5DiscountPercent)
        : 0;
  const effectivePct =
    Number.isFinite(rawPctInput) && rawPctInput > 0 && serverTier === tier
      ? Math.min(100, rawPctInput)
      : configPct;

  const configLimit =
    tier === 'VIP_GOLD_8'
      ? Math.max(0, cfg.tier8ShoppingLimitPKR)
      : tier === 'GOLD_5'
        ? Math.max(0, cfg.tier5ShoppingLimitPKR)
        : 0;
  const serverLimit = Number(input?.goldenCardShoppingLimitPKR ?? 0);
  const shoppingLimitPKR =
    tier === 'NONE' || (!isEnabled && !explicitExpiredFlag && !isPastExpiry)
      ? 0
      : Number.isFinite(serverLimit) && serverLimit > 0
        ? Math.round(serverLimit)
        : configLimit > 0
          ? Math.round(configLimit)
          : 0;

  const clampedUsed = Math.min(shoppingLimitPKR, Math.round(used * 100) / 100);
  const remainingQuotaPKR = Math.max(0, Math.round((shoppingLimitPKR - clampedUsed) * 100) / 100);

  const hasTier = tier !== 'NONE';
  const isQuotaExhausted =
    hasTier &&
    isEnabled &&
    !explicitExpiredFlag &&
    !isPastExpiry &&
    shoppingLimitPKR > 0 &&
    remainingQuotaPKR <= 0;
  const isExpired = Boolean(hasTier && (explicitExpiredFlag || isPastExpiry || isQuotaExhausted));
  const isActive = Boolean(hasTier && isEnabled && !isExpired);
  const discountPct =
    tier === 'NONE' || !isEnabled || isExpired ? 0 : Math.round(effectivePct * 100) / 100;

  return {
    tier,
    tierKey: toGoldenCardTierKey(tier),
    enabled: isEnabled,
    isActive,
    isExpired,
    expiresAtMs,
    validFromMs,
    rawStatus: rawStatusNorm || undefined,
    discountPct,
    shoppingLimitPKR,
    usedShoppingPKR: clampedUsed,
    remainingQuotaPKR,
    referredUsersCount: users,
    referredBuyersCount: buyers,
  };
}

export function calculateGoldenCardDiscount(
  orderTotalPKR: number,
  card?: GoldenCardStatus | null,
  config?: GoldenCardConfig | null,
  category?: GoldenCardCategory
): GoldenCardDiscountBreakdown {
  const safeTotal = Math.max(0, Math.round((Number(orderTotalPKR) || 0) * 100) / 100);
  const categoryAllowed = isGoldenCardCategoryEnabled(config, category);
  if (
    !card ||
    !card.enabled ||
    card.isExpired === true ||
    !categoryAllowed ||
    card.tier === 'NONE' ||
    card.discountPct <= 0 ||
    card.remainingQuotaPKR <= 0 ||
    safeTotal <= 0
  ) {
    return {
      originalTotalPKR: safeTotal,
      eligibleAmountPKR: 0,
      discountPct: 0,
      discountPKR: 0,
      finalPayablePKR: safeTotal,
      quotaConsumedPKR: 0,
      tier: card?.tier ?? 'NONE',
      tierUsed: undefined,
      remainingQuotaAfterPKR: card?.remainingQuotaPKR ?? 0,
    };
  }

  const eligibleAmountPKR = Math.min(safeTotal, card.remainingQuotaPKR);
  const rawDiscountPKR = Math.round(eligibleAmountPKR * (card.discountPct / 100) * 100) / 100;
  const discountPKR = Math.min(safeTotal, card.remainingQuotaPKR, rawDiscountPKR);
  const finalPayablePKR = Math.max(0, Math.round((safeTotal - discountPKR) * 100) / 100);
  const quotaConsumedPKR = Math.round(eligibleAmountPKR * 100) / 100;
  const remainingQuotaAfterPKR = Math.max(
    0,
    Math.round((card.remainingQuotaPKR - quotaConsumedPKR) * 100) / 100
  );

  return {
    originalTotalPKR: safeTotal,
    eligibleAmountPKR,
    discountPct: card.discountPct,
    discountPKR,
    finalPayablePKR,
    quotaConsumedPKR,
    tier: card.tier,
    tierUsed: toGoldenCardTierKey(card.tier),
    remainingQuotaAfterPKR,
  };
}

export interface ReferralStatus {
  referralCode: string;
  isMandatory: boolean;
  totalInvited: number;
  qualifiedReferees: number;
  joiningBonusUnlockedPkr: number;
  lifetimeCommissionPkr: number;
  lifetimeCommissionPercent: number;
  invitedFriends: ReferralMember[];
  referredUsersCount?: number;
  referredBuyersCount?: number;
  goldenCardTier?: GoldenCardTier;
  goldenCardDiscountPct?: number;
  goldenCardShoppingLimitPKR?: number;
  goldenCardUsedShoppingPKR?: number;
  goldenCardActive?: boolean;
  goldenCardExpiresAtMs?: number;
  goldenCardValidFromMs?: number;
  goldenCardStatus?: string;
  goldenCardExpired?: boolean;
}

export interface UserWalletState {
  balancePkr: number;
  pendingEarningsPkr: number;
  totalLifetimeEarnedPkr: number;
  minWithdrawalPkr: number;
  isFirstPayoutCompleted: boolean;
  isDepositVerified: boolean;
  hasPurchasedMin200Package: boolean;
  isWithdrawLockedByAdmin?: boolean;
  depositedBalancePKR?: number;
  pendingWithdrawal: WithdrawalRequest | null;
  withdrawalHistory: WithdrawalRequest[];
  completedTasksCount: number;
  todayCompletedTasks: number;
  todayLastActiveDate: string;
  dailyTaskCounts: Partial<Record<DailyLimitGroup, number>>;
  dailyLimitMaxMap: Record<DailyLimitGroup, number>;
  dailyRewardMap: Record<DailyLimitGroup, number>;
  referralStatus: ReferralStatus;
  unfollowPenaltyCount: number;
  totalFinesDeductedPkr: number;
  isSuspended: boolean;
  returnVoucherBalancePKR: number;
  promo10kBonusClaimed: boolean;
}

export interface SponsoredBannerAd {
  id: string;
  title: string;
  sponsorName: string;
  targetUrl: string;
  isBoostedCampaign: boolean;
}

export interface OfficialGateway {
  id: string;
  name: string;
  accountType: string;
  accountTitle: string;
  accountNumberOrIBAN: string;
  bankName: string;
  instructions: string;
}

export const LOCKED_OFFICIAL_GATEWAYS: OfficialGateway[] = [
  {
    id: 'easypaisa',
    name: 'Easypaisa Wallet',
    accountType: 'Mobile Wallet',
    accountTitle: 'Syed Saboor Nawab',
    accountNumberOrIBAN: '03105524225',
    bankName: 'Telenor Microfinance Bank / Easypaisa',
    instructions: 'Send exact PKR & upload TID screenshot',
  },
  {
    id: 'bankislami',
    name: 'Bank Islami',
    accountType: 'Bank Account',
    accountTitle: 'Syed Saboor Nawab',
    accountNumberOrIBAN: '300800600380016',
    bankName: 'Bank Islami Pakistan',
    instructions: 'Transfer via IBFT / Raast & copy TID',
  },
  {
    id: 'bankalfalah',
    name: 'Bank Alfalah',
    accountType: 'IBAN Transfer',
    accountTitle: 'Syed Saboor Nawab',
    accountNumberOrIBAN: 'PK63ALFH0977001008094809',
    bankName: 'Bank Alfalah Limited',
    instructions: 'Use IBAN for instant bank verification',
  },
];

export interface SupportInfo {
  whatsapp: string;
  whatsappUrl: string;
  email: string;
  operationsHead: string;
  hours: string;
}

export const DEFAULT_SUPPORT_INFO: SupportInfo = {
  whatsapp: '03355918981',
  whatsappUrl: 'https://wa.me/923355918981',
  email: 'ssaboor2t@gmail.com',
  operationsHead: 'Syed Saboor Nawab',
  hours: '24/7 Live Support & Payout Desk',
};

export const MASTER_MIN_WITHDRAWAL_PKR = 100;
export const MASTER_MIN_PACKAGE_UNLOCK_PKR = 200;
export const MASTER_MIN_CLIP_REWARD_PKR = 1.0;
export const MASTER_UNFOLLOW_FINE_PKR = 50;
export const MASTER_BOOST_FEE_PKR = 150;
export const DEFAULT_TAX_PERCENT = 15.0;

export const WITHDRAWAL_LOCK_NOTICE_UR =
  'Pehla withdraw lene ke liye kam az kam Rs. 200 ka koi promotion package purchase karein. Package approve hotay hi aapka withdraw hamesha ke liye unlock ho jayega!';

export const MAX_MULTI_VIDEO_LINKS = 10;
export const RECOMMENDED_MIN_VIDEO_LINKS = 5;

export const MULTI_LINK_VIDEO_SERVICE_IDS = new Set([
  'yt-views-30s',
  'yt-views-60s',
  'yt-views-120s',
  'tt-views-30s',
  'ig-reels-30s',
  'fb-views-60s',
]);

export function supportsMultipleVideoLinks(serviceId?: string | null): boolean {
  if (!serviceId) return false;
  const normalized = serviceId.toLowerCase().trim();
  if (MULTI_LINK_VIDEO_SERVICE_IDS.has(normalized)) return true;
  return (
    normalized.includes('view') ||
    normalized.includes('watch') ||
    normalized.includes('reel')
  );
}

export function normalizeTargetUrlsList(
  targetUrls?: readonly string[] | null,
  fallbackUrl?: string | null
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const append = (raw?: string | null) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) return;
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  if (Array.isArray(targetUrls)) {
    targetUrls.forEach((u) => append(u));
  }
  append(fallbackUrl);
  return out.slice(0, MAX_MULTI_VIDEO_LINKS);
}

export function pickRandomTargetUrl(
  targetUrls?: readonly string[] | null,
  fallbackUrl = ''
): string {
  const pool = normalizeTargetUrlsList(targetUrls, fallbackUrl);
  if (pool.length === 0) return fallbackUrl;
  const idx = Math.floor(Math.random() * pool.length);
  return pool[idx] || fallbackUrl;
}

export const VIDEO_WATCH_DURATION_OPTIONS = [30, 60, 120] as const;
export type VideoWatchDurationSeconds = (typeof VIDEO_WATCH_DURATION_OPTIONS)[number];

export function isComboCampaignServiceId(
  typeOrServiceId?: string | Pick<CampaignTypeConfig, 'id' | 'serviceId'> | null
): boolean {
  if (!typeOrServiceId) return false;
  const idStr =
    typeof typeOrServiceId === 'string'
      ? typeOrServiceId
      : `${typeOrServiceId.id} ${typeOrServiceId.serviceId}`;
  const lower = idStr.toLowerCase().trim();
  return (
    lower.includes('yt-combo') ||
    lower.includes('yt_combo') ||
    lower.includes('tt-combo') ||
    lower.includes('tt_combo') ||
    lower.includes('ig-combo') ||
    lower.includes('ig_combo') ||
    lower.includes('fb-combo') ||
    lower.includes('fb_combo')
  );
}

export function supportsVideoWatchDurationSelection(
  typeOrServiceId?: string | Pick<CampaignTypeConfig, 'id' | 'serviceId' | 'platformGroup'> | null
): boolean {
  if (!typeOrServiceId) return false;
  if (isComboCampaignServiceId(typeOrServiceId)) return true;
  const idStr =
    typeof typeOrServiceId === 'string'
      ? typeOrServiceId
      : `${typeOrServiceId.id} ${typeOrServiceId.serviceId}`;
  const lower = idStr.toLowerCase().trim();
  return (
    lower.includes('yt-views') ||
    lower.includes('yt_views') ||
    lower.includes('yt-watch') ||
    lower.includes('tt-views') ||
    lower.includes('tt_views') ||
    lower.includes('ig-reels') ||
    lower.includes('ig_reels') ||
    lower.includes('fb-views') ||
    lower.includes('fb_views')
  );
}

export function getDefaultWatchDurationSeconds(
  serviceId?: string | null
): VideoWatchDurationSeconds {
  const lower = (serviceId || '').toLowerCase();
  if (lower.includes('120')) return 120;
  if (
    lower.includes('60') ||
    lower.includes('fb-views') ||
    lower.includes('fb_views') ||
    lower.includes('yt-combo') ||
    lower.includes('yt_combo') ||
    lower.includes('fb-combo') ||
    lower.includes('fb_combo')
  ) {
    return 60;
  }
  return 30;
}

const COMBO_WATCH_TIME_FACTORS: Record<VideoWatchDurationSeconds, number> = {
  30: 1,
  60: 1.5,
  120: 2.5,
};

export function getComboWatchTimeMultiplier(
  durationSeconds: VideoWatchDurationSeconds,
  serviceId?: string | null
): number {
  const defaultDuration = getDefaultWatchDurationSeconds(serviceId);
  const baseFactor = COMBO_WATCH_TIME_FACTORS[defaultDuration] ?? 1;
  const selectedFactor = COMBO_WATCH_TIME_FACTORS[durationSeconds] ?? 1;
  return Math.round((selectedFactor / baseFactor) * 1000) / 1000;
}



export interface DetectedUrlPlatform {
  taskCategory: TaskCategory;
  platformGroup: ServicePlatformGroup;
  recommendedTypeId: string;
  platformLabel: string;
  tabLabel: string;
  isExplicitDomain: boolean;
  youtubeKind?: 'video' | 'channel';
}

function parseCandidateUrl(rawUrl: string): URL | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.length < 4 || /\s/.test(trimmed)) return null;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return null;
    const parts = host.split('.');
    const tld = parts[parts.length - 1] || '';
    if (tld.length < 2) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function detectPlatformFromUrl(rawUrl: string): DetectedUrlPlatform | null {
  const parsed = parseCandidateUrl(rawUrl);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname.toLowerCase();
  const fullLower = parsed.href.toLowerCase();

  // 1 & 2. YouTube (YT Long Watch vs YT Subscribe)
  if (
    host === 'youtu.be' ||
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com')
  ) {
    const isVideo =
      host === 'youtu.be' ||
      path.startsWith('/watch') ||
      path.startsWith('/shorts') ||
      path.startsWith('/live') ||
      path.startsWith('/embed') ||
      parsed.searchParams.has('v');
    const isChannel =
      !isVideo &&
      (path.startsWith('/@') ||
        path.startsWith('/channel/') ||
        path.startsWith('/c/') ||
        path.startsWith('/user/') ||
        parsed.searchParams.has('sub_confirmation'));
    if (isChannel) {
      return {
        taskCategory: TaskCategory.YOUTUBE_SUBSCRIBE,
        platformGroup: ServicePlatformGroup.YOUTUBE,
        recommendedTypeId: 'YT_SUBSCRIBERS',
        platformLabel: 'YouTube Channel',
        tabLabel: 'YT Subscribe',
        isExplicitDomain: true,
        youtubeKind: 'channel',
      };
    }
    return {
      taskCategory: TaskCategory.YOUTUBE_VIDEO,
      platformGroup: ServicePlatformGroup.YOUTUBE,
      recommendedTypeId: 'YT_VIEWS_60S',
      platformLabel: 'YouTube Video',
      tabLabel: 'YT Long Watch',
      isExplicitDomain: true,
      youtubeKind: isVideo ? 'video' : undefined,
    };
  }

  // 3. TikTok
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    const isVideo =
      host === 'vm.tiktok.com' ||
      host === 'vt.tiktok.com' ||
      path.includes('/video/') ||
      path.includes('/photo/') ||
      path.includes('/t/');
    return {
      taskCategory: TaskCategory.TIKTOK,
      platformGroup: ServicePlatformGroup.TIKTOK,
      recommendedTypeId: isVideo ? 'TT_VIEWS_30S' : 'TT_FOLLOWERS',
      platformLabel: 'TikTok',
      tabLabel: 'TikTok',
      isExplicitDomain: true,
    };
  }

  // 4. Instagram
  if (
    host === 'instagram.com' ||
    host.endsWith('.instagram.com') ||
    host === 'instagr.am'
  ) {
    const isReelOrPost =
      path.includes('/reel') || path.includes('/p/') || path.includes('/tv/');
    return {
      taskCategory: TaskCategory.INSTAGRAM,
      platformGroup: ServicePlatformGroup.INSTAGRAM,
      recommendedTypeId: isReelOrPost ? 'IG_REELS_30S' : 'IG_FOLLOWERS',
      platformLabel: 'Instagram',
      tabLabel: 'Instagram',
      isExplicitDomain: true,
    };
  }

  // 5. Facebook
  if (
    host === 'facebook.com' ||
    host.endsWith('.facebook.com') ||
    host === 'fb.watch' ||
    host === 'fb.com' ||
    host.endsWith('.fb.com') ||
    host === 'fb.gg'
  ) {
    const isVideo =
      host === 'fb.watch' ||
      path.includes('/watch') ||
      path.includes('/reel') ||
      path.includes('/videos/') ||
      path.includes('/share/v/') ||
      parsed.searchParams.has('v');
    return {
      taskCategory: TaskCategory.FACEBOOK,
      platformGroup: ServicePlatformGroup.FACEBOOK,
      recommendedTypeId: isVideo ? 'FB_VIEWS_60S' : 'FB_FOLLOWERS',
      platformLabel: 'Facebook',
      tabLabel: 'Facebook',
      isExplicitDomain: true,
    };
  }

  // 6 & 7. Play Store Testing (15 Testers) vs App Installs
  if (host === 'play.google.com') {
    const isTesting =
      path.includes('/apps/testing') ||
      parsed.searchParams.has('testing') ||
      fullLower.includes('/apps/testing');
    if (isTesting) {
      return {
        taskCategory: TaskCategory.PLAY_STORE_TESTER,
        platformGroup: ServicePlatformGroup.PLAY_STORE_TESTING,
        recommendedTypeId: 'PLAY_STORE_LAUNCH',
        platformLabel: 'Play Store Closed Testing',
        tabLabel: '15 Testers Pack',
        isExplicitDomain: true,
      };
    }
    return {
      taskCategory: TaskCategory.APP_DOWNLOAD,
      platformGroup: ServicePlatformGroup.APP_DOWNLOADS,
      recommendedTypeId: 'APP_INSTALL_NORMAL',
      platformLabel: 'Google Play App',
      tabLabel: 'App Installs',
      isExplicitDomain: true,
    };
  }

  if (
    host === 'apps.apple.com' ||
    host.endsWith('.apps.apple.com') ||
    host === 'appgallery.huawei.com' ||
    host === 'apkpure.com' ||
    host.endsWith('.apkpure.com') ||
    host === 'apkcombo.com' ||
    host === 'uptodown.com' ||
    host.endsWith('.uptodown.com')
  ) {
    return {
      taskCategory: TaskCategory.APP_DOWNLOAD,
      platformGroup: ServicePlatformGroup.APP_DOWNLOADS,
      recommendedTypeId: 'APP_INSTALL_NORMAL',
      platformLabel: 'App Store / APK',
      tabLabel: 'App Installs',
      isExplicitDomain: true,
    };
  }

  // 8. WhatsApp Follow
  if (
    host === 'whatsapp.com' ||
    host.endsWith('.whatsapp.com') ||
    host === 'wa.me'
  ) {
    return {
      taskCategory: TaskCategory.WHATSAPP,
      platformGroup: ServicePlatformGroup.WHATSAPP_CHANNEL,
      recommendedTypeId: 'WHATSAPP_CHANNEL',
      platformLabel: 'WhatsApp Channel',
      tabLabel: 'WhatsApp Follow',
      isExplicitDomain: true,
    };
  }

  // 9. Google Maps Review
  if (
    host.startsWith('maps.google.') ||
    host === 'maps.app.goo.gl' ||
    (host === 'goo.gl' && path.startsWith('/maps')) ||
    ((host === 'google.com' || host.includes('.google.')) &&
      (path.startsWith('/maps') || parsed.searchParams.has('cid') || fullLower.includes('/maps/')))
  ) {
    return {
      taskCategory: TaskCategory.GOOGLE_MAPS,
      platformGroup: ServicePlatformGroup.GOOGLE_MAPS,
      recommendedTypeId: 'GOOGLE_MAPS_REVIEW',
      platformLabel: 'Google Maps',
      tabLabel: 'Maps Review',
      isExplicitDomain: true,
    };
  }

  // 10. Trustpilot
  if (host === 'trustpilot.com' || host.endsWith('.trustpilot.com')) {
    return {
      taskCategory: TaskCategory.TRUSTPILOT,
      platformGroup: ServicePlatformGroup.TRUSTPILOT,
      recommendedTypeId: 'TRUSTPILOT_REVIEWS',
      platformLabel: 'Trustpilot',
      tabLabel: 'Trustpilot',
      isExplicitDomain: true,
    };
  }

  // 11. Search CTR (any other valid HTTP/HTTPS website domain)
  return {
    taskCategory: TaskCategory.GOOGLE_CTR,
    platformGroup: ServicePlatformGroup.GOOGLE_SEARCH_CTR,
    recommendedTypeId: 'GOOGLE_SEARCH_CTR',
    platformLabel: 'Website / Search CTR',
    tabLabel: 'Search CTR',
    isExplicitDomain: false,
  };
}

export function validateUrlMatchesCampaignType(
  rawUrl: string,
  campaignType: CampaignTypeConfig
): { valid: boolean; reason?: string; detected?: DetectedUrlPlatform } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Please enter a valid target link / URL.' };
  }
  const detected = detectPlatformFromUrl(trimmed);
  if (!detected) {
    return {
      valid: false,
      reason: 'Invalid URL — mukammal website ya app link darj karein (e.g. https://...)',
    };
  }
  if (campaignType.platformGroup === ServicePlatformGroup.BANNER_ADS) {
    return { valid: true, detected };
  }
  if (detected.platformGroup !== campaignType.platformGroup) {
    return {
      valid: false,
      detected,
      reason: `Yeh ${detected.platformLabel} ka link hai — isay "${SERVICE_PLATFORM_LABELS[campaignType.platformGroup]}" package mein submit nahi kiya ja sakta. Sahih tab "${detected.tabLabel}" select karein.`,
    };
  }
  if (
    campaignType.id === 'YT_SUBSCRIBERS' &&
    detected.youtubeKind === 'video'
  ) {
    return {
      valid: false,
      detected,
      reason:
        'Yeh YouTube Video link hai — Subscribers ke liye YouTube Channel link (/@channel) darj karein ya "YT Long Watch" select karein.',
    };
  }
  if (
    (campaignType.id === 'YT_VIEWS_30S' ||
      campaignType.id === 'YT_VIEWS_60S' ||
      campaignType.id === 'YT_VIEWS_120S') &&
    detected.youtubeKind === 'channel'
  ) {
    return {
      valid: false,
      detected,
      reason:
        'Yeh YouTube Channel link hai — Views ke liye Video/Shorts link darj karein ya "YT Subscribe" select karein.',
    };
  }
  return { valid: true, detected };
}

const SERVICE_ID_ALIAS_GROUPS: readonly (readonly string[])[] = [
  // YouTube 30s / Shorts / Video Views
  [
    'yt-views-30s',
    'yt-watch-30s',
    'yt-shorts',
    'yt-short-views',
    'yt-shorts-views',
    'youtube-views-30s',
    'youtube-shorts',
    'yt-views',
    'yt-watch',
    'yt-video',
    'yt-video-views',
    'youtube-views',
    'youtube-watch',
    'youtube-video',
  ],
  // YouTube 60s / Standard Watch
  [
    'yt-views-60s',
    'youtube-views-60s',
    'yt-watch',
    'yt-views',
    'yt-video',
    'yt-video-views',
    'youtube-watch',
    'youtube-views',
    'youtube-video',
    'yt-watch-60s',
  ],
  // YouTube 120s / Watchtime
  [
    'yt-views-120s',
    'youtube-views-120s',
    'yt-watchtime',
    'youtube-watchtime',
    'yt-watch-120s',
    'yt-4000h',
    'yt-watch',
    'yt-views',
    'yt-views-60s',
    'youtube-watch',
    'youtube-views',
  ],
  // YouTube Subscribers
  ['yt-subs', 'yt-subscribers', 'yt-sub', 'yt-subscribe', 'youtube-subs', 'youtube-subscribers', 'youtube-subscribe'],
  // YouTube Combo
  ['yt-combo', 'youtube-combo'],
  // TikTok Views / Video
  [
    'tt-views-30s',
    'tiktok-views-30s',
    'tt-views',
    'tt-watch',
    'tt-video',
    'tt-video-views',
    'tiktok-views',
    'tiktok-watch',
    'tiktok-video',
  ],
  // TikTok Followers
  ['tt-followers', 'tt-follow', 'tiktok-followers', 'tiktok-follow'],
  // TikTok Combo
  ['tt-combo', 'tiktok-combo'],
  // Instagram Reels / Views / Video
  [
    'ig-reels-30s',
    'instagram-reels-30s',
    'ig-reels',
    'ig-reel',
    'ig-reel-views',
    'ig-views',
    'ig-watch',
    'ig-video',
    'ig-video-views',
    'instagram-reels',
    'instagram-reel',
    'instagram-views',
    'instagram-watch',
    'instagram-video',
  ],
  // Instagram Followers
  ['ig-followers', 'ig-follow', 'instagram-followers', 'instagram-follow'],
  // Instagram Combo
  ['ig-combo', 'instagram-combo'],
  // Facebook Views / Watch / Video / Reels
  [
    'fb-views-60s',
    'facebook-views-60s',
    'fb-views',
    'fb-watch',
    'fb-video',
    'fb-video-views',
    'fb-reels',
    'facebook-views',
    'facebook-watch',
    'facebook-video',
    'facebook-reels',
  ],
  // Facebook Followers / Page Likes
  [
    'fb-followers',
    'fb-follow',
    'fb-page-likes',
    'facebook-followers',
    'facebook-follow',
    'facebook-page-likes',
  ],
  // Individual Like Services (kept distinct so combo like sub-tasks use their own rate)
  ['yt-likes', 'yt-like', 'youtube-likes', 'youtube-like'],
  ['tt-likes', 'tt-like', 'tiktok-likes', 'tiktok-like'],
  ['ig-likes', 'ig-like', 'instagram-likes', 'instagram-like'],
  ['fb-likes', 'fb-like', 'facebook-likes', 'facebook-like'],
  // Facebook Combo
  ['fb-combo', 'facebook-combo'],
  // WhatsApp Channel
  ['whatsapp-channel-follow', 'wa-channel', 'wa-follow', 'whatsapp-follow', 'whatsapp-channel'],
  // App Downloads / Installs
  ['app-install-normal', 'app-install', 'app-installs', 'app-download', 'app-downloads'],
  // Play Store Testing
  ['play-store-launching-pack', 'play-store-tester', 'play-store-testers', 'play-store-testing', 'play-tester'],
  // Google Maps, Search CTR & Trustpilot
  ['google-maps-review', 'gmaps-review', 'maps-review'],
  ['google-search-ctr', 'google-ctr', 'search-ctr'],
  ['trustpilot-reviews', 'trustpilot-review', 'tp-reviews', 'tp-review', 'trustpilot'],
];

export function normalizeRateKey(raw?: string | null): string {
  return (raw || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function inferCanonicalPlatform(
  serviceId?: string | null,
  platform?: string | null,
  category?: TaskCategory
): string {
  const combined = `${platform || ''} ${serviceId || ''}`.toLowerCase();
  if (
    combined.includes('youtube') ||
    combined.startsWith('yt') ||
    /\byt[-_\s]/.test(combined) ||
    category === TaskCategory.YOUTUBE_VIDEO ||
    category === TaskCategory.YOUTUBE_SUBSCRIBE
  ) {
    return 'youtube';
  }
  if (
    combined.includes('tiktok') ||
    combined.startsWith('tt') ||
    /\btt[-_\s]/.test(combined) ||
    category === TaskCategory.TIKTOK
  ) {
    return 'tiktok';
  }
  if (
    combined.includes('instagram') ||
    combined.includes('insta') ||
    combined.startsWith('ig') ||
    /\big[-_\s]/.test(combined) ||
    category === TaskCategory.INSTAGRAM
  ) {
    return 'instagram';
  }
  if (
    combined.includes('facebook') ||
    combined.startsWith('fb') ||
    /\bfb[-_\s]/.test(combined) ||
    category === TaskCategory.FACEBOOK
  ) {
    return 'facebook';
  }
  if (
    combined.includes('whatsapp') ||
    combined.startsWith('wa') ||
    /\bwa[-_\s]/.test(combined) ||
    category === TaskCategory.WHATSAPP
  ) {
    return 'whatsapp';
  }
  if (combined.includes('play') && combined.includes('test')) return 'playstore';
  if (category === TaskCategory.PLAY_STORE_TESTER) return 'playstore';
  if (combined.includes('app') || category === TaskCategory.APP_DOWNLOAD) return 'app';
  if (combined.includes('map')) return 'google_maps';
  if (combined.includes('ctr') || combined.includes('search')) return 'google_search';
  if (combined.includes('trustpilot') || category === TaskCategory.TRUSTPILOT) return 'trustpilot';
  return '';
}

function inferTaskIntent(
  serviceId?: string | null,
  hints?: {
    isVideoTask?: boolean;
    isFollowOrSubscribeTask?: boolean;
    category?: TaskCategory;
    title?: string;
  }
): 'combo' | 'follow' | 'like' | 'video' | 'other' {
  const svc = (serviceId || '').toLowerCase().trim();
  const s = `${svc} ${hints?.title || ''}`.toLowerCase();
  if (svc.includes('combo') || svc.includes('bundle')) return 'combo';
  if (svc.includes('like') && !svc.includes('page')) return 'like';
  if (svc.includes('sub') || svc.includes('follow') || svc.includes('page')) return 'follow';
  if (
    svc.includes('view') ||
    svc.includes('watch') ||
    svc.includes('reel') ||
    svc.includes('short') ||
    svc.includes('video') ||
    svc.includes('play')
  ) {
    return 'video';
  }
  if (s.includes('combo') || s.includes('bundle')) return 'combo';
  if (
    hints?.isFollowOrSubscribeTask ||
    hints?.category === TaskCategory.YOUTUBE_SUBSCRIBE ||
    s.includes('sub') ||
    s.includes('follow') ||
    s.includes('page')
  ) {
    return 'follow';
  }
  if (s.includes('like') && !hints?.isVideoTask) return 'like';
  if (
    hints?.isVideoTask ||
    hints?.category === TaskCategory.YOUTUBE_VIDEO ||
    s.includes('view') ||
    s.includes('watch') ||
    s.includes('reel') ||
    s.includes('short') ||
    s.includes('video') ||
    s.includes('play')
  ) {
    return 'video';
  }
  return 'other';
}

export function matchLivePricingPlan<T extends { id: string; platform?: string }>(
  plans: readonly T[],
  serviceId?: string | null,
  platform?: string | null,
  hints?: {
    isVideoTask?: boolean;
    isFollowOrSubscribeTask?: boolean;
    category?: TaskCategory;
    durationSeconds?: number;
    title?: string;
  }
): T | undefined {
  if (!plans.length) return undefined;

  const svcLower = (serviceId || '').trim().toLowerCase();
  const svcNorm = normalizeRateKey(serviceId);

  // 1. Exact lowercase ID match
  if (svcLower) {
    const exact = plans.find((p) => p.id.trim().toLowerCase() === svcLower);
    if (exact) return exact;
  }

  // 2. Hyphen / underscore / space insensitive match
  if (svcNorm) {
    const normalized = plans.find((p) => normalizeRateKey(p.id) === svcNorm);
    if (normalized) return normalized;

    // 3. Explicit alias group match (handles yt-watch <-> yt-views-60s, tt-views <-> tt-views-30s, ig-reels <-> ig-reels-30s, fb-views <-> fb-views-60s, etc.)
    const matchingGroups = SERVICE_ID_ALIAS_GROUPS.filter((group) =>
      group.some((alias) => normalizeRateKey(alias) === svcNorm)
    );
    for (const group of matchingGroups) {
      for (const alias of group) {
        const aliasNorm = normalizeRateKey(alias);
        const found = plans.find((p) => normalizeRateKey(p.id) === aliasNorm);
        if (found) return found;
      }
    }
  }

  // 4. Platform + task type match for older/legacy campaigns with non-standard serviceId
  const targetPlatform = inferCanonicalPlatform(serviceId, platform, hints?.category);
  const targetIntent = inferTaskIntent(serviceId, hints);

  if (targetPlatform) {
    const samePlatform = plans.filter(
      (p) => inferCanonicalPlatform(p.id, p.platform) === targetPlatform
    );
    if (samePlatform.length > 0) {
      const sameIntent = samePlatform.filter((p) => inferTaskIntent(p.id) === targetIntent);
      const pool = sameIntent.length > 0 ? sameIntent : targetIntent === 'other' ? samePlatform : [];
      if (pool.length === 1) return pool[0];
      if (pool.length > 1) {
        const dur = hints?.durationSeconds;
        if (dur && dur >= 100) {
          const hit = pool.find((p) => p.id.includes('120') || p.id.toLowerCase().includes('watchtime'));
          if (hit) return hit;
        } else if (dur && dur >= 50) {
          const hit = pool.find((p) => p.id.includes('60'));
          if (hit) return hit;
        } else if (dur && dur <= 35) {
          const hit = pool.find((p) => p.id.includes('30') || p.id.toLowerCase().includes('short'));
          if (hit) return hit;
        }
        // Prefer canonical standard video watch plan (60s -> 30s -> first)
        return (
          pool.find((p) => p.id.includes('60')) ||
          pool.find((p) => p.id.includes('30')) ||
          pool[0]
        );
      }
    }
  }

  // 5. Direct platform ID fallback
  const platNorm = normalizeRateKey(platform);
  if (platNorm) {
    const byPlat = plans.find((p) => normalizeRateKey(p.id) === platNorm);
    if (byPlat) return byPlat;
  }

  return undefined;
}

export function calculateEarnerTaskRewardPKR(params: {
  earnerRewardPKR?: number | null;
  liveUserRewardPKR?: number | null;
  rewardPKR?: number | null;
  ratePerActionPKR?: number | null;
  userSharePKR?: number | null;
  userRewardPKR?: number | null;
  fallbackGroupRewardPKR?: number | null;
  hasLiveCatalogMatch?: boolean;
}): number {
  const pos = (v?: number | null): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;

  const liveExplicitReward =
    pos(params.earnerRewardPKR) ||
    pos(params.liveUserRewardPKR) ||
    pos(params.rewardPKR) ||
    pos(params.userSharePKR);

  const rate = pos(params.ratePerActionPKR);
  const fiftyPercentShare = rate > 0 ? Math.round(rate * 0.5 * 100) / 100 : 0;
  const campaignFallbackReward = pos(params.userRewardPKR);
  const groupFallback = pos(params.fallbackGroupRewardPKR);

  // Live Admin pricing catalog ALWAYS overrides stale campaign reward values.
  // When Admin specifies an explicit live earner reward, return that exact rate without clamping.
  if (liveExplicitReward > 0) {
    return Math.max(0.01, Math.round(liveExplicitReward * 100) / 100);
  }

  const resolved =
    params.hasLiveCatalogMatch && fiftyPercentShare > 0
      ? fiftyPercentShare
      : campaignFallbackReward > 0
        ? campaignFallbackReward
        : fiftyPercentShare > 0
          ? fiftyPercentShare
          : groupFallback;

  if (params.hasLiveCatalogMatch && fiftyPercentShare > 0) {
    return Math.max(0.01, Math.round(resolved * 100) / 100);
  }

  return Math.max(MASTER_MIN_CLIP_REWARD_PKR, Math.round(resolved * 100) / 100);
}

export function getQualifiedBuyersCount(wallet: Pick<UserWalletState, 'referralStatus'>): number {
  const fromCount = wallet.referralStatus.qualifiedReferees || 0;
  const fromList = wallet.referralStatus.invitedFriends.filter(
    (f) => f.status === 'qualified'
  ).length;
  return Math.max(fromCount, fromList);
}

export function isWalletWithdrawUnlocked(
  wallet: Pick<UserWalletState, 'hasPurchasedMin200Package' | 'referralStatus'> & {
    isWithdrawLockedByAdmin?: boolean;
  }
): boolean {
  if (wallet.isWithdrawLockedByAdmin === true) return false;
  if (wallet.hasPurchasedMin200Package === true) return true;
  const totalRefs = wallet.referralStatus.totalInvited || 0;
  const qualifiedBuyers = getQualifiedBuyersCount(wallet);
  return totalRefs >= 20 && qualifiedBuyers >= 3;
}

export interface ReleaseLinksConfig {
  androidApkUrl: string;
  windowsExeUrl: string;
  webAppUrl: string;
  version: string;
  latestApkVersion?: string;
  latestExeVersion?: string;
  minRequiredApkVersion?: string;
  minRequiredExeVersion?: string;
  forceNativeUpdate?: boolean;
  forceApkUpdate?: boolean;
  forceExeUpdate?: boolean;
  buildTime?: string;
  forceOtaRefreshAt?: number | null;
  releaseNotes?: string;
  updatedAtMillis?: number;
}

export const DEFAULT_RELEASE_LINKS: ReleaseLinksConfig = {
  androidApkUrl:
    'https://github.com/ssaboor2t-oss/users-social-monetization-program/releases/download/latest-build/BossSocial.apk',
  windowsExeUrl:
    'https://github.com/ssaboor2t-oss/users-social-monetization-program/releases/download/latest-build/BossSocial-Setup.exe',
  webAppUrl: 'https://users-social-monetization-program-ebon.vercel.app',
  version: '2.1.3',
  forceOtaRefreshAt: null,
  releaseNotes: 'Over-The-Air Zero-Reinstall updates enabled for Web, Android & Windows.',
};

export const DEFAULT_OWNER_EMAILS = ['ssaboor2t@gmail.com'];
export const FREE_MONETIZATION_TID = 'FREE-MONETIZATION-GRANT';

export interface PlatformAnnouncement {
  active: boolean;
  title: string;
  message: string;
  style: 'promo' | 'info' | 'warning' | 'success';
}

export interface PlatformFeatureFlags {
  dailyTasks: boolean;
  videoTasks: boolean;
  channelTasks: boolean;
  packages: boolean;
  withdrawals: boolean;
  referrals: boolean;
  dailyBonus: boolean;
  escrow: boolean;
  auctions: boolean;
}

export interface PlatformBankDetails {
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  instructions?: string;
}

export interface PlatformMainSettings {
  supportInfo: SupportInfo;
  supportLink: string;
  bankDetails: PlatformBankDetails | null;
  gateways: OfficialGateway[];
  announcement: PlatformAnnouncement | null;
  featureFlags: PlatformFeatureFlags;
  hiddenSections: string[];
  visibleSections: string[];
  hiddenServices: string[];
  ownerEmails: string[];
  escrowEnabled: boolean;
  escrowBuyerFeePct: number;
  escrowSellerFeePct: number;
  allowEarningsPromotion: boolean;
  allowEarningsForPromotion?: boolean;
  earningsPromotionEnabled?: boolean;
  auctionsEnabled: boolean;
  voucherMaxDiscountPct: number;
  promo10kBonusEnabled: boolean;
  promo10kThresholdPKR: number;
  promo10kRewardPKR: number;
  promo10kExpiresAt: string;
  referralSignupBonusPKR: number;
  normalTaskRefPercent: number;
  adminTaskRefPercent: number;
  normalCampaignRefPercent: number;
  adminCampaignRefPercent: number;
  normalAuctionRefPercent: number;
  adminAuctionRefPercent: number;
  normalEscrowRefPercent: number;
  adminEscrowRefPercent: number;
  goldenCardConfig: GoldenCardConfig;
}

export const DEFAULT_FEATURE_FLAGS: PlatformFeatureFlags = {
  dailyTasks: true,
  videoTasks: true,
  channelTasks: true,
  packages: true,
  withdrawals: true,
  referrals: true,
  dailyBonus: true,
  escrow: true,
  auctions: true,
};

export const DEFAULT_PLATFORM_MAIN_SETTINGS: PlatformMainSettings = {
  supportInfo: DEFAULT_SUPPORT_INFO,
  supportLink: DEFAULT_SUPPORT_INFO.whatsappUrl,
  bankDetails: null,
  gateways: LOCKED_OFFICIAL_GATEWAYS,
  announcement: null,
  featureFlags: DEFAULT_FEATURE_FLAGS,
  hiddenSections: [],
  visibleSections: [],
  hiddenServices: [],
  ownerEmails: DEFAULT_OWNER_EMAILS,
  escrowEnabled: true,
  escrowBuyerFeePct: 5,
  escrowSellerFeePct: 5,
  allowEarningsPromotion: false,
  allowEarningsForPromotion: false,
  earningsPromotionEnabled: false,
  auctionsEnabled: true,
  voucherMaxDiscountPct: 30,
  promo10kBonusEnabled: true,
  promo10kThresholdPKR: 10000,
  promo10kRewardPKR: 500,
  promo10kExpiresAt: '2027-02-07T23:59:59Z',
  referralSignupBonusPKR: 10,
  normalTaskRefPercent: 10,
  adminTaskRefPercent: 10,
  normalCampaignRefPercent: 10,
  adminCampaignRefPercent: 15,
  normalAuctionRefPercent: 10,
  adminAuctionRefPercent: 15,
  normalEscrowRefPercent: 0,
  adminEscrowRefPercent: 5,
  goldenCardConfig: DEFAULT_GOLDEN_CARD_CONFIG,
};

// --- UNIVERSAL P2P ESCROW MARKETPLACE ("Buy & Sell Anything Safely") ---

export enum EscrowCategory {
  ALL = 'ALL',
  MOBILE_ELECTRONICS = 'MOBILE_ELECTRONICS',
  FASHION_SHOES = 'FASHION_SHOES',
  HOME_ACCESSORIES = 'HOME_ACCESSORIES',
  PHYSICAL_CUSTOM = 'PHYSICAL_CUSTOM',
  YOUTUBE_CHANNEL = 'YOUTUBE_CHANNEL',
  WHATSAPP_CHANNEL = 'WHATSAPP_CHANNEL',
  SOCIAL_ACCOUNT = 'SOCIAL_ACCOUNT',
  WEBSITE_APP_DOMAIN = 'WEBSITE_APP_DOMAIN',
  GAMING_ID = 'GAMING_ID',
  DIGITAL_PRODUCT = 'DIGITAL_PRODUCT',
  OTHER_CUSTOM = 'OTHER_CUSTOM',
}

export const ESCROW_CATEGORY_META: Record<
  EscrowCategory,
  { label: string; shortLabel: string; color: string; isPhysicalDefault: boolean }
> = {
  [EscrowCategory.ALL]: {
    label: 'All Categories',
    shortLabel: 'All',
    color: '#34D399',
    isPhysicalDefault: false,
  },
  [EscrowCategory.MOBILE_ELECTRONICS]: {
    label: '📦 Mobile / Watch / Electronics',
    shortLabel: 'Electronics',
    color: '#FB923C',
    isPhysicalDefault: true,
  },
  [EscrowCategory.FASHION_SHOES]: {
    label: '📦 Kapray / Fashion / Shoes',
    shortLabel: 'Fashion',
    color: '#F472B6',
    isPhysicalDefault: true,
  },
  [EscrowCategory.HOME_ACCESSORIES]: {
    label: '📦 Home Items / Accessories',
    shortLabel: 'Home & Gear',
    color: '#FBBF24',
    isPhysicalDefault: true,
  },
  [EscrowCategory.PHYSICAL_CUSTOM]: {
    label: '📦 Custom Physical Saman',
    shortLabel: 'Physical',
    color: '#F97316',
    isPhysicalDefault: true,
  },
  [EscrowCategory.YOUTUBE_CHANNEL]: {
    label: '💻 YouTube Channel',
    shortLabel: 'YouTube',
    color: '#EF4444',
    isPhysicalDefault: false,
  },
  [EscrowCategory.WHATSAPP_CHANNEL]: {
    label: '💻 WhatsApp Channel',
    shortLabel: 'WhatsApp',
    color: '#25D366',
    isPhysicalDefault: false,
  },
  [EscrowCategory.SOCIAL_ACCOUNT]: {
    label: '💻 TikTok / IG / FB Account',
    shortLabel: 'Social Acct',
    color: '#06B6D4',
    isPhysicalDefault: false,
  },
  [EscrowCategory.WEBSITE_APP_DOMAIN]: {
    label: '💻 Website / App / Domain',
    shortLabel: 'Web / App',
    color: '#38BDF8',
    isPhysicalDefault: false,
  },
  [EscrowCategory.GAMING_ID]: {
    label: '💻 Gaming ID / Account',
    shortLabel: 'Gaming ID',
    color: '#A855F7',
    isPhysicalDefault: false,
  },
  [EscrowCategory.DIGITAL_PRODUCT]: {
    label: '💻 Online Service / Digital',
    shortLabel: 'Digital',
    color: '#F59E0B',
    isPhysicalDefault: false,
  },
  [EscrowCategory.OTHER_CUSTOM]: {
    label: '💻 Other Online Item',
    shortLabel: 'Other',
    color: '#94A3B8',
    isPhysicalDefault: false,
  },
};

export const ESCROW_BUYER_FEE_RATE = 0.05; // Default 5% Buyer Escrow Fee
export const ESCROW_SELLER_FEE_RATE = 0.05; // Default 5% Seller Escrow Fee (Total 10% Platform Commission)

/**
 * Normalizes a Bank / JazzCash / EasyPaisa Transaction ID (TID) for global duplicate locking
 * in `usedTransactionIds/{normalizedTid}` across escrow deals and campaigns.
 */
export function normalizeTransactionId(rawTid: string): string {
  return (rawTid || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 100);
}

export function clampEscrowFeePct(rawPct: unknown, fallbackPct = 5): number {
  const num = typeof rawPct === 'number' ? rawPct : Number(rawPct);
  if (!Number.isFinite(num) || num < 0 || num > 25) return fallbackPct;
  return Math.round(num * 100) / 100;
}

export interface EscrowFeeBreakdown {
  askingPricePKR: number;
  buyerFeePct: number;
  sellerFeePct: number;
  buyerFeePKR: number;
  sellerFeePKR: number;
  totalBuyerPaidPKR: number;
  sellerNetPayoutPKR: number;
  adminCommissionPKR: number;
}

export function calculateEscrowBreakdown(
  rawAskingPKR: number,
  rawBuyerFeePct = 5,
  rawSellerFeePct = 5
): EscrowFeeBreakdown {
  const safe = Number.isFinite(rawAskingPKR) && rawAskingPKR > 0 ? Math.round(rawAskingPKR * 100) / 100 : 0;
  const buyerFeePct = clampEscrowFeePct(rawBuyerFeePct, 5);
  const sellerFeePct = clampEscrowFeePct(rawSellerFeePct, 5);
  const buyerFeePKR = Math.round(safe * (buyerFeePct / 100) * 100) / 100;
  const sellerFeePKR = Math.round(safe * (sellerFeePct / 100) * 100) / 100;
  const totalBuyerPaidPKR = Math.round((safe + buyerFeePKR) * 100) / 100;
  const sellerNetPayoutPKR = Math.round(Math.max(0, safe - sellerFeePKR) * 100) / 100;
  const adminCommissionPKR = Math.round((buyerFeePKR + sellerFeePKR) * 100) / 100;
  return {
    askingPricePKR: safe,
    buyerFeePct,
    sellerFeePct,
    buyerFeePKR,
    sellerFeePKR,
    totalBuyerPaidPKR,
    sellerNetPayoutPKR,
    adminCommissionPKR,
  };
}

export type MarketplaceListingStatus = 'PENDING_REVIEW' | 'ACTIVE' | 'SOLD' | 'REJECTED';

export const ESCROW_DELIVERY_TIME_OPTIONS: Array<{
  hours: number;
  label: string;
}> = [
  { hours: 24, label: 'Instant / Within 24 Hours' },
  { hours: 48, label: '1–2 Days' },
  { hours: 120, label: '3–5 Days' },
  { hours: 168, label: '5–7 Days' },
];

export function formatEscrowDeliveryTimeLabel(hours?: number, explicitLabel?: string): string {
  const clean = (explicitLabel || '').trim();
  if (clean) return clean;
  const h = typeof hours === 'number' && Number.isFinite(hours) ? Math.round(hours) : 24;
  const preset = ESCROW_DELIVERY_TIME_OPTIONS.find((opt) => opt.hours === h);
  if (preset) return preset.label;
  if (h <= 24) return 'Instant / Within 24 Hours';
  if (h <= 48) return '1–2 Days';
  if (h <= 120) return '3–5 Days';
  return '5–7 Days';
}

export interface MarketplaceListing {
  id: string;
  sellerUid: string;
  sellerName: string;
  sellerEmail: string;
  category: Exclude<EscrowCategory, EscrowCategory.ALL>;
  title: string;
  specs: string;
  isPhysical: boolean;
  askingPricePKR: number;
  sellerFeePKR: number;
  sellerNetPayoutPKR: number;
  stockQuantity: number;
  deliveryTimeHours?: number;
  deliveryTimeLabel?: string;
  previewUrl?: string;
  description: string;
  proofImageUrl: string;
  imageUrl?: string;
  images?: string[];
  status: MarketplaceListingStatus;
  rejectionReason?: string;
  createdAtMillis: number;
  updatedAtMillis: number;
}

export type EscrowDealStatus =
  | 'AWAITING_BUYER_PAYMENT'
  | 'PAYMENT_VERIFYING'
  | 'ESCROW_HELD'
  | 'DELIVERED'
  | 'COMPLETED'
  | 'DISPUTED'
  | 'REFUNDED'
  | 'CANCELLED';

export type EscrowPaymentSource = 'BANK_TRANSFER' | 'WALLET_BALANCE';

export interface EscrowDeal {
  id: string;
  dealType: 'LISTING' | 'DIRECT_PRIVATE';
  listingId?: string;
  category: Exclude<EscrowCategory, EscrowCategory.ALL>;
  title: string;
  deliveryTerms: string;
  deliveryTimeLabel?: string;
  previewUrl?: string;
  isPhysical: boolean;
  buyerCity?: string;
  buyerAddress?: string;
  buyerPhone?: string;
  courierName?: string;
  trackingId?: string;
  courierSlipImage?: string;
  buyerUid: string;
  buyerName: string;
  buyerEmail: string;
  sellerUid?: string;
  sellerName: string;
  sellerEmail: string;
  askingPricePKR: number;
  buyerFeePct?: number;
  sellerFeePct?: number;
  buyerFeePKR: number;
  sellerFeePKR: number;
  totalBuyerPaidPKR: number;
  sellerNetPayoutPKR: number;
  adminCommissionPKR: number;
  paymentSource: EscrowPaymentSource;
  paymentMethod: string;
  transactionId: string;
  normalizedTid?: string;
  senderAccountTitle: string;
  senderAccountNumber: string;
  paymentProofImage?: string;
  deliveryProofImage?: string;
  deliveryNote?: string;
  disputeReason?: string;
  appealReason?: string;
  appealProofImage?: string;
  appealSubmittedAtMillis?: number;
  disputeRaisedByUid?: string;
  disputeRaisedByRole?: 'buyer' | 'seller';
  status: EscrowDealStatus;
  settled?: boolean;
  sellerCredited: boolean;
  commissionRecorded: boolean;
  buyerReferrerUid?: string;
  buyerReferralCommissionPercent?: number;
  buyerReferralCommissionPKR?: number;
  goldenCardDiscountAppliedPKR?: number;
  goldenCardTierUsed?: GoldenCardTierKey;
  creditedToOwnerAccount: string;
  orderCreatedAtMillis?: number;
  deliveryDeadlineAtMillis?: number;
  deliveredAtMillis?: number;
  createdAtMillis: number;
  updatedAtMillis: number;
  completedAtMillis?: number;
  clearedAtByUid?: Record<string, number>;
}

export interface SellerReview {
  id: string; // dealId
  sellerUid: string;
  sellerEmail: string;
  buyerUid: string;
  buyerName: string;
  buyerEmail: string;
  rating: number; // 1 to 5
  comment: string;
  createdAtMillis: number;
}

export interface UserPresenceInfo {
  uid: string;
  isOnline: boolean;
  lastSeenAtMillis: number;
}

export interface AppNotification {
  id: string;
  userId: string;
  recipientEmail?: string;
  type: 'ESCROW_NEW_ORDER' | 'ESCROW_DELIVERED' | 'ESCROW_COMPLETED' | 'GENERAL';
  dealId?: string;
  title: string;
  body: string;
  read: boolean;
  createdAtMillis: number;
}

export interface EscrowChatMessage {
  id: string;
  dealId: string;
  senderUid: string;
  senderName: string;
  senderEmail: string;
  senderRole: 'buyer' | 'seller' | 'admin' | 'system';
  text: string;
  attachmentUrl?: string;
  createdAtMillis: number;
}

export interface ListingInquiry {
  id: string;
  listingId: string;
  listingTitle: string;
  listingPricePKR: number;
  listingImageUrl?: string;
  isPhysical: boolean;
  stockQuantity: number;
  deliveryTimeHours?: number;
  deliveryTimeLabel?: string;
  buyerUid: string;
  buyerName: string;
  buyerEmail: string;
  sellerUid: string;
  sellerName: string;
  sellerEmail: string;
  lastMessageText?: string;
  lastSenderUid?: string;
  lastMessageAtMillis: number;
  createdAtMillis: number;
  updatedAtMillis: number;
  readAtByUid?: Record<string, number>;
  clearedAtByUid?: Record<string, number>;
}

export interface ListingInquiryMessage {
  id: string;
  inquiryId: string;
  listingId: string;
  senderUid: string;
  senderName: string;
  senderEmail: string;
  senderRole: 'buyer' | 'seller' | 'admin';
  text: string;
  attachmentUrl?: string;
  createdAtMillis: number;
  isPending?: boolean;
}




// --- WALLET TOP-UP DEPOSITS (walletDeposits) ---

export type WalletDepositStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface WalletDeposit {
  id: string;
  userId: string;
  ownerUid: string;
  userName: string;
  userEmail: string;
  amountPKR: number;
  paymentMethod: string;
  bankName?: string;
  transactionId: string;
  normalizedTid?: string;
  senderAccountTitle?: string;
  senderAccountNumber?: string;
  screenshotUrl?: string;
  status: WalletDepositStatus;
  rejectionReason?: string;
  createdAtMillis: number;
}

// --- 3-MODE LIVE AUCTIONS ("Win Gifts / Boli") & UNIVERSAL RETURN VOUCHERS ---

export type AuctionMode = 'REVERSE_COUNT' | 'SNIPER_2H' | 'WEEKLY_MEGA';
export type AuctionStatus = 'LIVE' | 'UPCOMING' | 'ENDED' | 'CANCELLED';

export const DEFAULT_AUCTION_BID_FEE_PKR: Record<AuctionMode, number> = {
  REVERSE_COUNT: 100,
  SNIPER_2H: 50,
  WEEKLY_MEGA: 200,
};

export const AUCTION_MODE_META: Record<
  AuctionMode,
  {
    label: string;
    shortLabel: string;
    defaultFeePKR: number;
    badgeClass: string;
    ruleRomanUrdu: string;
  }
> = {
  REVERSE_COUNT: {
    label: 'Mode 1: Lowest Unique Reverse Bid',
    shortLabel: 'Reverse Unique',
    defaultFeePKR: 100,
    badgeClass: 'bg-cyan-400/15 text-cyan-300 border-cyan-400/40',
    ruleRomanUrdu:
      'Target bid count poora hone par close hoti hai — sab se chhota UNIQUE (akela) poora number jeet jata hai!',
  },
  SNIPER_2H: {
    label: 'Mode 2: 2-Hour Sniper Auction',
    shortLabel: '2H Sniper',
    defaultFeePKR: 50,
    badgeClass: 'bg-amber-400/15 text-amber-300 border-amber-400/40',
    ruleRomanUrdu:
      '2 ghante ka live timer — aakhri 60 seconds mein koi bhi bid lage to timer +1 minute barh jata hai!',
  },
  WEEKLY_MEGA: {
    label: 'Mode 3: Weekly Mega Auction',
    shortLabel: 'Weekly Mega',
    defaultFeePKR: 200,
    badgeClass: 'bg-purple-400/15 text-purple-300 border-purple-400/40',
    ruleRomanUrdu:
      '7 din ka grand prize timer + bid cap — bade inamaat ke liye haftawar mega boli!',
  },
};

export interface AuctionWinnerClaimDetails {
  name: string;
  phone: string;
  address: string;
  email?: string;
  submittedAtMillis?: number;
  videoUrl?: string;
  videoType?: 'storage' | 'link';
  videoCaption?: string;
  videoUploadedAtMillis?: number;
}

export interface AuctionWinnerVideo {
  id: string;
  auctionId: string;
  auctionTitle: string;
  prizeTitle: string;
  prizeImageUrl?: string;
  rank: number;
  winnerUid: string;
  winnerName: string;
  winningBidAmount?: number;
  videoUrl: string;
  videoType: 'storage' | 'link';
  caption?: string;
  createdAtMillis: number;
}

export interface AuctionPrizeTier {
  rank: number;
  title: string;
  prizeName?: string;
  prizeValuePKR: number;
  imageUrl?: string;
  winnerName?: string;
  winnerId?: string;
  winnerUid?: string;
  winningBidAmount?: number;
  winnerClaimDetails?: AuctionWinnerClaimDetails;
}

export interface AuctionItem {
  id: string;
  title: string;
  description: string;
  prizeName: string;
  prizeValuePKR: number;
  imageUrl?: string;
  prizes?: AuctionPrizeTier[];
  winners?: AuctionPrizeTier[];
  winnerCount?: number;
  winnerUids?: string[];
  winnerClaims?: Record<string, AuctionWinnerClaimDetails>;
  comboPackDiscountPercent?: number;
  mode: AuctionMode;
  status: AuctionStatus;
  entryFeePKR: number;
  bidFeePKR: number;
  minBidNumber: number;
  maxBidNumber: number;
  totalBids: number;
  targetBidCount?: number;
  endsAtMillis?: number;
  lastBidderName?: string;
  lastBidderUid?: string;
  lastBidAmount?: number;
  winnerName?: string;
  winnerId?: string;
  winnerUid?: string;
  winningBidAmount?: number;
  winnerClaimDetails?: AuctionWinnerClaimDetails;
  vouchersDistributed?: boolean;
  roundNumber?: number;
  restartedAtMillis?: number;
  settledAtMillis?: number;
  createdAtMillis: number;
}

export interface AuctionBid {
  id: string;
  auctionId: string;
  auctionTitle: string;
  mode: AuctionMode;
  userId: string;
  ownerUid: string;
  userName: string;
  userEmail: string;
  bidAmount: number;
  bidFeePKR: number;
  entryFeePKR: number;
  status: 'ACTIVE' | 'WON' | 'LOST_REFUNDED_VOUCHER' | 'CANCELLED';
  roundNumber?: number;
  createdAtMillis: number;
}

export interface ReturnVoucherDiscountBreakdown {
  baseAmountPKR: number;
  availableVoucherPKR: number;
  maxDiscountPct: number;
  maxAllowedDiscountPKR: number;
  appliedDiscountPKR: number;
  finalPayablePKR: number;
  remainingVoucherAfterPKR: number;
}

export function isYoutubeVideoWatchTypeId(id: string): boolean {
  return /YT_VIEWS/i.test(id) || /yt-views/i.test(id);
}

export function getCampaignDisplayTitle(
  typeOrConfig: CampaignTypeConfig | string | null | undefined
): string {
  if (!typeOrConfig) return 'Campaign';
  if (typeof typeOrConfig === 'string') {
    if (isYoutubeVideoWatchTypeId(typeOrConfig)) {
      return 'YouTube Video Watch Views';
    }
    const found = CAMPAIGN_TYPES.find((c) => c.id === typeOrConfig || c.serviceId === typeOrConfig);
    if (found) return found.title;
    return typeOrConfig;
  }
  if (isYoutubeVideoWatchTypeId(typeOrConfig.id) || isYoutubeVideoWatchTypeId(typeOrConfig.serviceId)) {
    return 'YouTube Video Watch Views';
  }
  return typeOrConfig.title || typeOrConfig.id || 'Campaign';
}

export function getCampaignDisplaySubtitle(
  typeOrConfig: CampaignTypeConfig | string | null | undefined
): string {
  if (!typeOrConfig) return '';
  if (typeof typeOrConfig === 'string') {
    if (isYoutubeVideoWatchTypeId(typeOrConfig)) {
      return 'Choose 30s, 60s, or 120s retention watch views';
    }
    const found = CAMPAIGN_TYPES.find((c) => c.id === typeOrConfig || c.serviceId === typeOrConfig);
    if (found) return found.subtitle;
    return '';
  }
  if (isYoutubeVideoWatchTypeId(typeOrConfig.id) || isYoutubeVideoWatchTypeId(typeOrConfig.serviceId)) {
    return 'Choose 30s, 60s, or 120s retention watch views';
  }
  return typeOrConfig.subtitle || '';
}

export function calculateReturnVoucherDiscount(
  baseAmountPKR: number,
  availableVoucherPKR: number,
  maxDiscountPct = 30,
  enabled = true
): ReturnVoucherDiscountBreakdown {
  const safeBase = Math.max(0, Math.round((Number(baseAmountPKR) || 0) * 100) / 100);
  const safeVoucher = Math.max(0, Math.round((Number(availableVoucherPKR) || 0) * 100) / 100);
  const safePct = Math.min(100, Math.max(0, Number(maxDiscountPct) || 30));
  const maxAllowedDiscountPKR = Math.round(safeBase * (safePct / 100) * 100) / 100;

  if (!enabled || safeBase <= 0 || safeVoucher <= 0 || safePct <= 0) {
    return {
      baseAmountPKR: safeBase,
      availableVoucherPKR: safeVoucher,
      maxDiscountPct: safePct,
      maxAllowedDiscountPKR,
      appliedDiscountPKR: 0,
      finalPayablePKR: safeBase,
      remainingVoucherAfterPKR: safeVoucher,
    };
  }

  const appliedDiscountPKR = Math.min(safeVoucher, maxAllowedDiscountPKR);
  const finalPayablePKR = Math.max(0, Math.round((safeBase - appliedDiscountPKR) * 100) / 100);
  const remainingVoucherAfterPKR = Math.max(
    0,
    Math.round((safeVoucher - appliedDiscountPKR) * 100) / 100
  );

  return {
    baseAmountPKR: safeBase,
    availableVoucherPKR: safeVoucher,
    maxDiscountPct: safePct,
    maxAllowedDiscountPKR,
    appliedDiscountPKR,
    finalPayablePKR,
    remainingVoucherAfterPKR,
  };
}


