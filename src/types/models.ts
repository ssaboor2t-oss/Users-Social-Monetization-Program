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
  APPS = 'APPS',
  GOOGLE = 'GOOGLE',
  WHATSAPP_ADS = 'WHATSAPP_ADS',
}

export const SERVICE_PLATFORM_LABELS: Record<ServicePlatformGroup, string> = {
  [ServicePlatformGroup.ALL]: 'All (20)',
  [ServicePlatformGroup.YOUTUBE]: 'YouTube',
  [ServicePlatformGroup.TIKTOK]: 'TikTok',
  [ServicePlatformGroup.INSTAGRAM]: 'Instagram',
  [ServicePlatformGroup.FACEBOOK]: 'Facebook',
  [ServicePlatformGroup.APPS]: 'Apps & Play Store',
  [ServicePlatformGroup.GOOGLE]: 'Maps & CTR',
  [ServicePlatformGroup.WHATSAPP_ADS]: 'WhatsApp & Ads',
};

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
    title: 'YouTube Views (30s)',
    subtitle: 'High retention 30s watch view',
    unitLabel: 'Views',
    basePricePkr: 0.30,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.15/v',
    rateBadgeText: 'Rs. 0.30/v • Total Rs. 345 / 1K',
    brandColor: '#EF4444',
    urlPlaceholder: 'https://youtube.com/watch?v=...',
  },
  {
    id: 'YT_VIEWS_60S',
    serviceId: 'yt-views-60s',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YouTube Views (60s)',
    subtitle: 'Standard 60s organic watch view',
    unitLabel: 'Views',
    basePricePkr: 0.50,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.25/v',
    rateBadgeText: 'Rs. 0.50/v • Total Rs. 575 / 1K',
    brandColor: '#DC2626',
    urlPlaceholder: 'https://youtube.com/watch?v=...',
  },
  {
    id: 'YT_VIEWS_120S',
    serviceId: 'yt-views-120s',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YouTube Views (120s)',
    subtitle: 'Deep watchtime 120s boost',
    unitLabel: 'Views',
    basePricePkr: 0.90,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.45/v',
    rateBadgeText: 'Rs. 0.90/v • Total Rs. 1,035 / 1K',
    brandColor: '#B91C1C',
    urlPlaceholder: 'https://youtube.com/watch?v=...',
  },
  {
    id: 'YT_SUBSCRIBERS',
    serviceId: 'yt-subs',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YouTube Subscribers',
    subtitle: 'Real channel subscribers + bell',
    unitLabel: 'Subscribers',
    basePricePkr: 1.50,
    defaultQuantity: 100,
    minCount: 100,
    maxCount: 50000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.75/s',
    rateBadgeText: 'Rs. 1.50/s • Total Rs. 1,725 / 1K',
    brandColor: '#991B1B',
    urlPlaceholder: 'https://youtube.com/@ChannelName',
  },
  {
    id: 'YT_COMBO',
    serviceId: 'yt-combo',
    platformGroup: ServicePlatformGroup.YOUTUBE,
    title: 'YT Combo Pack',
    subtitle: '1K Views (60s) + 1K Subscribers',
    unitLabel: 'Units',
    basePricePkr: 2.00,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 10000,
    stepPreset: 1000,
    isFlatOrPack: false,
    userShareLabel: 'User Pool: Rs. 1,000',
    rateBadgeText: 'Rs. 2.00/u • Total Rs. 2,300 / 1K',
    brandColor: '#F59E0B',
    urlPlaceholder: 'https://youtube.com/@ChannelName',
  },
  {
    id: 'TT_VIEWS_30S',
    serviceId: 'tt-views-30s',
    platformGroup: ServicePlatformGroup.TIKTOK,
    title: 'TikTok Views (30s)',
    subtitle: 'Fast TikTok reel views',
    unitLabel: 'Views',
    basePricePkr: 0.10,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.05/v',
    rateBadgeText: 'Rs. 0.10/v • Total Rs. 115 / 1K',
    brandColor: '#06B6D4',
    urlPlaceholder: 'https://tiktok.com/@username/video/...',
  },
  {
    id: 'TT_FOLLOWERS',
    serviceId: 'tt-followers',
    platformGroup: ServicePlatformGroup.TIKTOK,
    title: 'TikTok Followers',
    subtitle: 'Non-drop real TikTok followers',
    unitLabel: 'Followers',
    basePricePkr: 0.60,
    defaultQuantity: 100,
    minCount: 100,
    maxCount: 50000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.30/f',
    rateBadgeText: 'Rs. 0.60/f • Total Rs. 690 / 1K',
    brandColor: '#14B8A6',
    urlPlaceholder: 'https://tiktok.com/@username',
  },
  {
    id: 'TT_COMBO',
    serviceId: 'tt-combo',
    platformGroup: ServicePlatformGroup.TIKTOK,
    title: 'TikTok Combo Pack',
    subtitle: '1K Views + 1K Followers bundle',
    unitLabel: 'Units',
    basePricePkr: 0.70,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 10000,
    stepPreset: 1000,
    isFlatOrPack: false,
    userShareLabel: 'User Pool: Rs. 350',
    rateBadgeText: 'Rs. 0.70/u • Total Rs. 805 / 1K',
    brandColor: '#0EA5E9',
    urlPlaceholder: 'https://tiktok.com/@username',
  },
  {
    id: 'IG_REELS_30S',
    serviceId: 'ig-reels-30s',
    platformGroup: ServicePlatformGroup.INSTAGRAM,
    title: 'Instagram Reels (30s)',
    subtitle: 'Organic 30s Reels plays',
    unitLabel: 'Plays',
    basePricePkr: 0.15,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.07/p',
    rateBadgeText: 'Rs. 0.15/p • Total Rs. 172.5 / 1K',
    brandColor: '#E1306C',
    urlPlaceholder: 'https://instagram.com/reel/...',
  },
  {
    id: 'IG_FOLLOWERS',
    serviceId: 'ig-followers',
    platformGroup: ServicePlatformGroup.INSTAGRAM,
    title: 'Instagram Followers',
    subtitle: 'Active Pakistani IG followers',
    unitLabel: 'Followers',
    basePricePkr: 0.50,
    defaultQuantity: 100,
    minCount: 100,
    maxCount: 50000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.24/f',
    rateBadgeText: 'Rs. 0.50/f • Total Rs. 575 / 1K',
    brandColor: '#C13584',
    urlPlaceholder: 'https://instagram.com/username',
  },
  {
    id: 'IG_COMBO',
    serviceId: 'ig-combo',
    platformGroup: ServicePlatformGroup.INSTAGRAM,
    title: 'IG Combo Pack',
    subtitle: '1K Reels + 1K Followers bundle',
    unitLabel: 'Units',
    basePricePkr: 0.65,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 10000,
    stepPreset: 1000,
    isFlatOrPack: false,
    userShareLabel: 'User Pool: Rs. 310',
    rateBadgeText: 'Rs. 0.65/u • Total Rs. 747.5 / 1K',
    brandColor: '#D946EF',
    urlPlaceholder: 'https://instagram.com/username',
  },
  {
    id: 'FB_VIEWS_60S',
    serviceId: 'fb-views-60s',
    platformGroup: ServicePlatformGroup.FACEBOOK,
    title: 'Facebook Views (60s)',
    subtitle: '60s Facebook Watch & Reels views',
    unitLabel: 'Views',
    basePricePkr: 0.30,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 100000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.15/v',
    rateBadgeText: 'Rs. 0.30/v • Total Rs. 345 / 1K',
    brandColor: '#3B82F6',
    urlPlaceholder: 'https://facebook.com/watch/?v=...',
  },
  {
    id: 'FB_FOLLOWERS',
    serviceId: 'fb-followers',
    platformGroup: ServicePlatformGroup.FACEBOOK,
    title: 'FB Page Followers',
    subtitle: 'Real Facebook Page likes & follows',
    unitLabel: 'Followers',
    basePricePkr: 0.50,
    defaultQuantity: 100,
    minCount: 100,
    maxCount: 50000,
    stepPreset: 100,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 0.24/f',
    rateBadgeText: 'Rs. 0.50/f • Total Rs. 575 / 1K',
    brandColor: '#2563EB',
    urlPlaceholder: 'https://facebook.com/YourPage',
  },
  {
    id: 'FB_COMBO',
    serviceId: 'fb-combo',
    platformGroup: ServicePlatformGroup.FACEBOOK,
    title: 'FB Combo Pack',
    subtitle: '1K Views + 1K Page Followers',
    unitLabel: 'Units',
    basePricePkr: 0.80,
    defaultQuantity: 1000,
    minCount: 1000,
    maxCount: 10000,
    stepPreset: 1000,
    isFlatOrPack: false,
    userShareLabel: 'User Pool: Rs. 390',
    rateBadgeText: 'Rs. 0.80/u • Total Rs. 920 / 1K',
    brandColor: '#60A5FA',
    urlPlaceholder: 'https://facebook.com/YourPage',
  },
  {
    id: 'APP_INSTALL_NORMAL',
    serviceId: 'app-install-normal',
    platformGroup: ServicePlatformGroup.APPS,
    title: 'Normal App Install',
    subtitle: '1 Week keep (Rs. 25 install + Rs. 25 daily)',
    unitLabel: 'Installs',
    basePricePkr: 100.0,
    defaultQuantity: 5,
    minCount: 5,
    maxCount: 200,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 50 / install',
    rateBadgeText: 'Rs. 100/i • Total Rs. 115 / install',
    brandColor: '#10B981',
    urlPlaceholder: 'https://play.google.com/store/apps/details?id=...',
  },
  {
    id: 'PLAY_STORE_LAUNCH',
    serviceId: 'play-store-launching-pack',
    platformGroup: ServicePlatformGroup.APPS,
    title: 'Play Store Launch Pack',
    subtitle: '15 Closed Testers x 15 Days retention',
    unitLabel: 'Testers',
    basePricePkr: 250.0,
    defaultQuantity: 15,
    minCount: 15,
    maxCount: 100,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 120 (60+60)',
    rateBadgeText: 'Rs. 250/tester • Total Rs. 4,312.5 / 15',
    brandColor: '#34D399',
    urlPlaceholder: 'https://play.google.com/apps/testing/...',
  },
  {
    id: 'GOOGLE_MAPS_REVIEW',
    serviceId: 'google-maps-review',
    platformGroup: ServicePlatformGroup.GOOGLE,
    title: 'Google Maps 5★ Review',
    subtitle: 'Authentic local guide 5-star review',
    unitLabel: 'Reviews',
    basePricePkr: 60.0,
    defaultQuantity: 5,
    minCount: 5,
    maxCount: 200,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 20 / review',
    rateBadgeText: 'Rs. 60/rev • Total Rs. 69 / review',
    brandColor: '#22C55E',
    urlPlaceholder: 'https://maps.google.com/?cid=...',
  },
  {
    id: 'GOOGLE_SEARCH_CTR',
    serviceId: 'google-search-ctr',
    platformGroup: ServicePlatformGroup.GOOGLE,
    title: 'Google Search CTR (60s)',
    subtitle: 'Organic keyword search + 60s site stay',
    unitLabel: 'Clicks',
    basePricePkr: 20.0,
    defaultQuantity: 10,
    minCount: 10,
    maxCount: 200,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 10 / click',
    rateBadgeText: 'Rs. 20/click • Total Rs. 23 / click',
    brandColor: '#38BDF8',
    urlPlaceholder: 'https://yourwebsite.com (Keyword: ...)',
  },
  {
    id: 'WHATSAPP_CHANNEL',
    serviceId: 'whatsapp-channel-follow',
    platformGroup: ServicePlatformGroup.WHATSAPP_ADS,
    title: 'WhatsApp Channel Follow',
    subtitle: 'Channel follow + notification bell ON',
    unitLabel: 'Follows',
    basePricePkr: 40.0,
    defaultQuantity: 10,
    minCount: 10,
    maxCount: 200,
    stepPreset: 1,
    isFlatOrPack: false,
    userShareLabel: 'User: Rs. 15 / follow',
    rateBadgeText: 'Rs. 40/follow • Total Rs. 46 / follow',
    brandColor: '#25D366',
    urlPlaceholder: 'https://whatsapp.com/channel/...',
  },
  {
    id: 'STATIC_BANNER_AD',
    serviceId: 'static-banner-ad-7d',
    platformGroup: ServicePlatformGroup.WHATSAPP_ADS,
    title: 'Static Banner Ad (7 Days)',
    subtitle: 'Pinned 7-day banner in Earn Dashboard',
    unitLabel: 'Weeks',
    basePricePkr: 2000.0,
    defaultQuantity: 1,
    minCount: 1,
    maxCount: 30,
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
}

export const CAMPAIGN_STATUS_META: Record<CampaignStatus, { label: string; color: string }> = {
  [CampaignStatus.PENDING_VERIFICATION]: { label: 'Payment In Review', color: '#FBBF24' },
  [CampaignStatus.RUNNING]: { label: 'Active & Running', color: '#34D399' },
  [CampaignStatus.COMPLETED]: { label: 'Completed', color: '#38BDF8' },
};

export interface ClientCampaign {
  id: string;
  type: CampaignTypeConfig;
  targetUrl: string;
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
}

export const DAILY_LIMIT_GROUP_META: Record<
  DailyLimitGroup,
  { label: string; maxPerDay: number; maxDailyEarningsPkr: number }
> = {
  [DailyLimitGroup.MAPS_REVIEW]: { label: 'Maps Review', maxPerDay: 10, maxDailyEarningsPkr: 200 },
  [DailyLimitGroup.PLAY_STORE_PACK]: { label: 'Play Store Pack', maxPerDay: 1, maxDailyEarningsPkr: 120 },
  [DailyLimitGroup.NORMAL_APP]: { label: 'Normal App Install', maxPerDay: 2, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.YT_SUBS]: { label: 'YT Subscribers', maxPerDay: 10, maxDailyEarningsPkr: 150 },
  [DailyLimitGroup.YT_120S_VIEW]: { label: 'YT 120s View', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.TIKTOK_FOLLOW]: { label: 'TikTok Follow', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.TIKTOK_60S_VIEW]: { label: 'TikTok 60s View', maxPerDay: 20, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.IG_FOLLOW]: { label: 'IG Follow', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.IG_REELS_60S]: { label: 'IG Reels 60s', maxPerDay: 20, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.FB_FOLLOW]: { label: 'FB Follow', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.FB_VIDEO_120S]: { label: 'FB Video 120s', maxPerDay: 10, maxDailyEarningsPkr: 100 },
  [DailyLimitGroup.WHATSAPP_FOLLOW]: { label: 'WhatsApp Follow', maxPerDay: 6, maxDailyEarningsPkr: 90 },
  [DailyLimitGroup.GOOGLE_SEARCH_CTR]: { label: 'Google Search CTR', maxPerDay: 20, maxDailyEarningsPkr: 200 },
};

export function defaultUserShareForGroup(group: DailyLimitGroup): number {
  const m = DAILY_LIMIT_GROUP_META[group];
  return m.maxPerDay > 0 ? m.maxDailyEarningsPkr / m.maxPerDay : 0;
}

export enum TaskCategory {
  ALL = 'ALL',
  YOUTUBE_VIDEO = 'YOUTUBE_VIDEO',
  YOUTUBE_SUBSCRIBE = 'YOUTUBE_SUBSCRIBE',
  TIKTOK = 'TIKTOK',
  INSTAGRAM = 'INSTAGRAM',
  FACEBOOK = 'FACEBOOK',
  GOOGLE_MAPS = 'GOOGLE_MAPS',
  GOOGLE_CTR = 'GOOGLE_CTR',
  WHATSAPP = 'WHATSAPP',
  APP_DOWNLOAD = 'APP_DOWNLOAD',
}

export const TASK_CATEGORY_META: Record<
  TaskCategory,
  { titleEn: string; titleUr: string; brandColor: string }
> = {
  [TaskCategory.ALL]: { titleEn: 'All Tasks', titleUr: 'تمام ٹاسکس', brandColor: '#34D399' },
  [TaskCategory.YOUTUBE_VIDEO]: { titleEn: 'YT Views', titleUr: 'یوٹیوب ویوز', brandColor: '#EF4444' },
  [TaskCategory.YOUTUBE_SUBSCRIBE]: { titleEn: 'YT Subscribe', titleUr: 'چینل سبسکرائب', brandColor: '#DC2626' },
  [TaskCategory.TIKTOK]: { titleEn: 'TikTok', titleUr: 'ٹک ٹاک', brandColor: '#06B6D4' },
  [TaskCategory.INSTAGRAM]: { titleEn: 'Instagram', titleUr: 'انسٹاگرام', brandColor: '#E1306C' },
  [TaskCategory.FACEBOOK]: { titleEn: 'Facebook', titleUr: 'فیس بک', brandColor: '#3B82F6' },
  [TaskCategory.GOOGLE_MAPS]: { titleEn: 'Maps Review', titleUr: 'گوگل میپس', brandColor: '#22C55E' },
  [TaskCategory.GOOGLE_CTR]: { titleEn: 'Google CTR', titleUr: 'گوگل سرچ', brandColor: '#38BDF8' },
  [TaskCategory.WHATSAPP]: { titleEn: 'WhatsApp', titleUr: 'واٹس ایپ', brandColor: '#25D366' },
  [TaskCategory.APP_DOWNLOAD]: { titleEn: 'Apps & Play', titleUr: 'ایپس انسٹال', brandColor: '#10B981' },
};

export interface EarningTask {
  id: string;
  title: string;
  description: string;
  category: TaskCategory;
  dailyLimitGroup: DailyLimitGroup;
  rewardPkr: number;
  sponsorName: string;
  targetUrl: string;
  serviceId: string;
  packageName?: string | null;
  isCompleted: boolean;
  isPendingVerification: boolean;
  isBoostedCampaign: boolean;
  isGiftCampaign: boolean;
  durationSeconds: number;
  isVideoTask: boolean;
  isFollowOrSubscribeTask: boolean;
  payoutBreakdownNote?: string | null;
}

export enum PaymentMethod {
  EASYPAISA = 'EASYPAISA',
  JAZZCASH = 'JAZZCASH',
  BANK_ISLAMI = 'BANK_ISLAMI',
  BANK_ALFALAH = 'BANK_ALFALAH',
}

export const PAYMENT_METHOD_META: Record<
  PaymentMethod,
  { displayName: string; subtitle: string; accountNumberHint: string }
> = {
  [PaymentMethod.EASYPAISA]: {
    displayName: 'Easypaisa Wallet',
    subtitle: 'Mobile Wallet (03xx-xxxxxxx)',
    accountNumberHint: '03001234567',
  },
  [PaymentMethod.JAZZCASH]: {
    displayName: 'JazzCash Wallet',
    subtitle: 'Mobile Wallet (03xx-xxxxxxx)',
    accountNumberHint: '03001234567',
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
}

export interface ReferralStatus {
  referralCode: string;
  isMandatory: boolean;
  totalInvited: number;
  qualifiedReferees: number;
  joiningBonusUnlockedPkr: number;
  lifetimeCommissionPkr: number;
  lifetimeCommissionPercent: number;
}

export interface UserWalletState {
  balancePkr: number;
  pendingEarningsPkr: number;
  totalLifetimeEarnedPkr: number;
  minWithdrawalPkr: number;
  isFirstPayoutCompleted: boolean;
  isDepositVerified: boolean;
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
export const MASTER_UNFOLLOW_FINE_PKR = 50;
export const MASTER_BOOST_FEE_PKR = 150;
export const DEFAULT_TAX_PERCENT = 15.0;
