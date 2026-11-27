import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AuthType,
  CampaignStatus,
  ClientCampaign,
  DAILY_LIMIT_GROUP_META,
  DailyLimitGroup,
  DEFAULT_SUPPORT_INFO,
  defaultUserShareForGroup,
  EarningTask,
  findCampaignTypeByServiceId,
  isAdminGiftCampaignDisplay,
  MASTER_MIN_WITHDRAWAL_PKR,
  MASTER_UNFOLLOW_FINE_PKR,
  PaymentMethod,
  ServicePlatformGroup,
  SupportInfo,
  TaskCategory,
  UserProfile,
  UserWalletState,
  WithdrawalRequest,
  WithdrawalStatus,
} from '../types/models';
import { currentPktDateString, roundPkr, safeNum, safeStr, sha256String } from '../utils/crypto';
import * as storage from '../utils/storage';
import * as adminApi from '../services/adminApi';
import * as fsService from '../services/firestoreService';

const INITIAL_TASKS: EarningTask[] = [
  {
    id: 'v2_gmaps_review_1',
    title: 'Google Maps 5-Star Review: Lahore Tech Hub',
    description: 'Open Google Maps link, write an authentic 5-star local review, and attach screenshot proof.',
    category: TaskCategory.GOOGLE_MAPS,
    dailyLimitGroup: DailyLimitGroup.MAPS_REVIEW,
    rewardPkr: 20,
    sponsorName: 'Lahore Tech Hub',
    targetUrl: 'https://maps.google.com/?q=Lahore+Tech+Hub',
    serviceId: 'google-maps-review',
    durationSeconds: 45,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: 'Daily Limit: Max 10/day (Rs. 200 max)',
  },
  {
    id: 'v2_play_store_pack_1',
    title: 'Play Store Launch Tester (15 Days Keep)',
    description: 'Join closed testing program & keep app for 15 days. Earn Rs. 60 on Day 1 + Rs. 60 after 15 days.',
    category: TaskCategory.APP_DOWNLOAD,
    dailyLimitGroup: DailyLimitGroup.PLAY_STORE_PACK,
    rewardPkr: 120,
    sponsorName: 'PakPay Wallet Beta',
    targetUrl: 'https://play.google.com/store/apps/details?id=com.google.android.youtube',
    serviceId: 'play-store-launching-pack',
    packageName: 'com.google.android.youtube',
    durationSeconds: 90,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: 'Rs. 60 Day 1 + Rs. 60 after 15 days • Max 1/day',
  },
  {
    id: 'v2_normal_app_1',
    title: 'Normal App Install (1 Week Keep)',
    description: 'Install from Google Play Store and open daily for 7 days. Rs. 25 on install + Rs. 25 after 1 week.',
    category: TaskCategory.APP_DOWNLOAD,
    dailyLimitGroup: DailyLimitGroup.NORMAL_APP,
    rewardPkr: 50,
    sponsorName: 'RideShare PK',
    targetUrl: 'https://play.google.com/store/apps/details?id=com.example.ridesharepk',
    serviceId: 'app-install-normal',
    packageName: 'com.example.ridesharepk',
    durationSeconds: 60,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: 'Rs. 25 install + Rs. 25 1-week keep • Max 2/day',
  },
  {
    id: 'v2_yt_subs_1',
    title: 'YouTube Subscribe + Bell: CodePakistan',
    description: 'Subscribe channel & keep Bell ON. Warning: Unsubscribing later causes Rs. 50 anti-fraud fine!',
    category: TaskCategory.YOUTUBE_SUBSCRIBE,
    dailyLimitGroup: DailyLimitGroup.YT_SUBS,
    rewardPkr: 15,
    sponsorName: 'CodePakistan Official',
    targetUrl: 'https://www.youtube.com/@CodePakistanOfficial',
    serviceId: 'yt-subs',
    durationSeconds: 20,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: true,
    payoutBreakdownNote: 'Max 10/day (Rs. 150 max) • No Unsubscribe',
  },
  {
    id: 'v2_yt_120s_1',
    title: 'YouTube 120s Watch: Pak Tech Review',
    description: 'Watch full 120 seconds with volume ON. Skipping or muting resets anti-fraud timer!',
    category: TaskCategory.YOUTUBE_VIDEO,
    dailyLimitGroup: DailyLimitGroup.YT_120S_VIEW,
    rewardPkr: 10,
    sponsorName: 'TechPK Official',
    targetUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    serviceId: 'yt-views-120s',
    durationSeconds: 120,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: true,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: 'Max 10/day (Rs. 100 max) • Skip/Mute resets timer',
  },
  {
    id: 'v2_tt_follow_1',
    title: 'TikTok Follow: @ViralPakistanOfficial',
    description: 'Follow profile on TikTok and attach proof. Unfollowing deducts Rs. 50 fine.',
    category: TaskCategory.TIKTOK,
    dailyLimitGroup: DailyLimitGroup.TIKTOK_FOLLOW,
    rewardPkr: 10,
    sponsorName: 'ViralTikTok PK',
    targetUrl: 'https://www.tiktok.com/@paktech',
    serviceId: 'tt-followers',
    durationSeconds: 20,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: true,
    payoutBreakdownNote: 'Max 10/day (Rs. 100 max)',
  },
  {
    id: 'v2_tt_view_60s_1',
    title: 'TikTok 60s Video Watch: Comedy Highlights',
    description: 'Watch TikTok video for 60s with sound ON (mute/skip resets timer).',
    category: TaskCategory.TIKTOK,
    dailyLimitGroup: DailyLimitGroup.TIKTOK_60S_VIEW,
    rewardPkr: 5,
    sponsorName: 'Lahore Vibes',
    targetUrl: 'https://www.tiktok.com/@lahorevibes',
    serviceId: 'tt-views-30s',
    durationSeconds: 60,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: true,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: 'Max 20/day (Rs. 100 max)',
  },
  {
    id: 'v2_ig_follow_1',
    title: 'Instagram Follow: @KarachiFoodies',
    description: 'Follow Instagram account & submit original screenshot proof.',
    category: TaskCategory.INSTAGRAM,
    dailyLimitGroup: DailyLimitGroup.IG_FOLLOW,
    rewardPkr: 10,
    sponsorName: 'KarachiFoodies',
    targetUrl: 'https://www.instagram.com/karachifoodies',
    serviceId: 'ig-followers',
    durationSeconds: 20,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: true,
    payoutBreakdownNote: 'Max 10/day (Rs. 100 max)',
  },
  {
    id: 'v2_ig_reels_60s_1',
    title: 'Instagram Reels 60s Watch: Fashion PK',
    description: 'Watch reel for 60s without skipping or muting audio.',
    category: TaskCategory.INSTAGRAM,
    dailyLimitGroup: DailyLimitGroup.IG_REELS_60S,
    rewardPkr: 5,
    sponsorName: 'StylePK',
    targetUrl: 'https://www.instagram.com/reel/',
    serviceId: 'ig-reels-30s',
    durationSeconds: 60,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: true,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: 'Max 20/day (Rs. 100 max)',
  },
  {
    id: 'v2_fb_follow_1',
    title: 'Facebook Page Follow: Digital Freelancers PK',
    description: 'Follow Facebook page and submit screenshot. Unfollow = Rs. 50 penalty.',
    category: TaskCategory.FACEBOOK,
    dailyLimitGroup: DailyLimitGroup.FB_FOLLOW,
    rewardPkr: 10,
    sponsorName: 'FreelancePK',
    targetUrl: 'https://www.facebook.com/freelancepk',
    serviceId: 'fb-followers',
    durationSeconds: 20,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: true,
    payoutBreakdownNote: 'Max 10/day (Rs. 100 max)',
  },
  {
    id: 'v2_fb_video_120s_1',
    title: 'Facebook Watch 120s: E-Commerce Training',
    description: 'Watch 120 seconds with volume ON. Skip/mute resets timer.',
    category: TaskCategory.FACEBOOK,
    dailyLimitGroup: DailyLimitGroup.FB_VIDEO_120S,
    rewardPkr: 10,
    sponsorName: 'Daraz Mastery',
    targetUrl: 'https://www.facebook.com/watch/?v=123456789',
    serviceId: 'fb-views-60s',
    durationSeconds: 120,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: true,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: 'Max 10/day (Rs. 100 max)',
  },
  {
    id: 'v2_wa_follow_1',
    title: 'WhatsApp Channel Follow + Bell ON',
    description: 'Follow official WhatsApp channel and enable notification bell.',
    category: TaskCategory.WHATSAPP,
    dailyLimitGroup: DailyLimitGroup.WHATSAPP_FOLLOW,
    rewardPkr: 15,
    sponsorName: 'Boss Deals Alerts',
    targetUrl: 'https://whatsapp.com/channel/0029VaBossSocial',
    serviceId: 'whatsapp-channel-follow',
    durationSeconds: 20,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: true,
    payoutBreakdownNote: 'Max 6/day (Rs. 90 max) • Rs. 15/follow',
  },
  {
    id: 'v2_google_ctr_1',
    title: 'Google Search CTR Click (60s Stay)',
    description: 'Search keyword on Google, click target website, and browse for 60s.',
    category: TaskCategory.GOOGLE_CTR,
    dailyLimitGroup: DailyLimitGroup.GOOGLE_SEARCH_CTR,
    rewardPkr: 10,
    sponsorName: 'PakHosting Cloud',
    targetUrl: 'https://www.google.com/search?q=pakhosting+cloud',
    serviceId: 'google-search-ctr',
    durationSeconds: 60,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: 'Max 20/day (Rs. 200 max) • Rs. 10/click',
  },
];

function buildDefaultMaxMap(): Record<DailyLimitGroup, number> {
  const map = {} as Record<DailyLimitGroup, number>;
  Object.values(DailyLimitGroup).forEach((g) => {
    map[g] = DAILY_LIMIT_GROUP_META[g].maxPerDay;
  });
  return map;
}

function buildDefaultRewardMap(): Record<DailyLimitGroup, number> {
  const map = {} as Record<DailyLimitGroup, number>;
  Object.values(DailyLimitGroup).forEach((g) => {
    map[g] = defaultUserShareForGroup(g);
  });
  return map;
}

function buildDefaultWalletState(hasUserId: boolean): UserWalletState {
  const initialBalance = hasUserId ? 0 : 125;
  return {
    balancePkr: initialBalance,
    pendingEarningsPkr: 0,
    totalLifetimeEarnedPkr: initialBalance,
    minWithdrawalPkr: MASTER_MIN_WITHDRAWAL_PKR,
    isFirstPayoutCompleted: true,
    isDepositVerified: true,
    pendingWithdrawal: null,
    withdrawalHistory: [],
    completedTasksCount: 0,
    todayCompletedTasks: 0,
    todayLastActiveDate: currentPktDateString(),
    dailyTaskCounts: {},
    dailyLimitMaxMap: buildDefaultMaxMap(),
    dailyRewardMap: buildDefaultRewardMap(),
    referralStatus: {
      referralCode: 'BOSS-SABOOR10',
      isMandatory: false,
      totalInvited: 0,
      qualifiedReferees: 0,
      joiningBonusUnlockedPkr: 0,
      lifetimeCommissionPkr: 0,
      lifetimeCommissionPercent: 10,
    },
    unfollowPenaltyCount: 0,
    totalFinesDeductedPkr: 0,
    isSuspended: false,
  };
}

function isPrimaryGroupPlan(serviceId: string): boolean {
  return [
    'yt-views-120s',
    'yt-subs',
    'tt-followers',
    'tt-views-30s',
    'ig-followers',
    'ig-reels-30s',
    'fb-followers',
    'fb-views-60s',
    'whatsapp-channel-follow',
    'whatsapp-follow',
    'google-maps-review',
    'gmaps-review',
    'google-search-ctr',
    'google-ctr',
    'app-install-normal',
    'play-store-launching-pack',
    'play-store-launch',
  ].includes(serviceId.toLowerCase().trim());
}

export function mapSingleTaskPlanToGroup(serviceId: string): DailyLimitGroup | null {
  switch (serviceId.toLowerCase().trim()) {
    case 'google-maps-review':
    case 'gmaps-review':
      return DailyLimitGroup.MAPS_REVIEW;
    case 'play-store-launching-pack':
    case 'play-store-launch':
      return DailyLimitGroup.PLAY_STORE_PACK;
    case 'app-install-normal':
      return DailyLimitGroup.NORMAL_APP;
    case 'yt-subs':
      return DailyLimitGroup.YT_SUBS;
    case 'yt-views-30s':
    case 'yt-views-60s':
    case 'yt-views-120s':
      return DailyLimitGroup.YT_120S_VIEW;
    case 'tt-followers':
      return DailyLimitGroup.TIKTOK_FOLLOW;
    case 'tt-views-30s':
      return DailyLimitGroup.TIKTOK_60S_VIEW;
    case 'ig-followers':
      return DailyLimitGroup.IG_FOLLOW;
    case 'ig-reels-30s':
      return DailyLimitGroup.IG_REELS_60S;
    case 'fb-followers':
      return DailyLimitGroup.FB_FOLLOW;
    case 'fb-views-60s':
      return DailyLimitGroup.FB_VIDEO_120S;
    case 'whatsapp-channel-follow':
    case 'whatsapp-follow':
      return DailyLimitGroup.WHATSAPP_FOLLOW;
    case 'google-search-ctr':
    case 'google-ctr':
      return DailyLimitGroup.GOOGLE_SEARCH_CTR;
    default:
      return null;
  }
}

export function resolveTaskCategory(serviceId?: string | null, platform?: string | null): TaskCategory {
  const matched = findCampaignTypeByServiceId(serviceId);
  const svc = (serviceId || '').toLowerCase();
  const plat = (platform || '').toLowerCase();
  if (matched?.platformGroup === ServicePlatformGroup.YOUTUBE) {
    return matched.id === 'YT_SUBSCRIBERS' ? TaskCategory.YOUTUBE_SUBSCRIBE : TaskCategory.YOUTUBE_VIDEO;
  }
  if (plat === 'youtube') {
    return svc.includes('sub') ? TaskCategory.YOUTUBE_SUBSCRIBE : TaskCategory.YOUTUBE_VIDEO;
  }
  if (plat === 'tiktok' || svc.startsWith('tt-')) return TaskCategory.TIKTOK;
  if (plat === 'instagram' || svc.startsWith('ig-')) return TaskCategory.INSTAGRAM;
  if (plat === 'facebook' || svc.startsWith('fb-')) return TaskCategory.FACEBOOK;
  if (svc.includes('maps') || svc.includes('gmaps')) return TaskCategory.GOOGLE_MAPS;
  if (svc.includes('ctr')) return TaskCategory.GOOGLE_CTR;
  if (svc.includes('whatsapp')) return TaskCategory.WHATSAPP;
  if (plat.includes('app') || svc.includes('play-store') || svc.includes('app-install')) {
    return TaskCategory.APP_DOWNLOAD;
  }
  return TaskCategory.YOUTUBE_VIDEO;
}

export function mapServiceToLimitGroup(serviceId: string | undefined | null, category: TaskCategory): DailyLimitGroup {
  const s = (serviceId || '').toLowerCase().trim();
  const mapped = mapSingleTaskPlanToGroup(s);
  if (mapped) return mapped;
  if (s === 'yt-combo') return DailyLimitGroup.YT_SUBS;
  if (s === 'tt-combo') return DailyLimitGroup.TIKTOK_FOLLOW;
  if (s === 'ig-combo') return DailyLimitGroup.IG_FOLLOW;
  if (s === 'fb-combo') return DailyLimitGroup.FB_FOLLOW;
  switch (category) {
    case TaskCategory.GOOGLE_MAPS:
      return DailyLimitGroup.MAPS_REVIEW;
    case TaskCategory.GOOGLE_CTR:
      return DailyLimitGroup.GOOGLE_SEARCH_CTR;
    case TaskCategory.WHATSAPP:
      return DailyLimitGroup.WHATSAPP_FOLLOW;
    case TaskCategory.APP_DOWNLOAD:
      return DailyLimitGroup.NORMAL_APP;
    case TaskCategory.YOUTUBE_SUBSCRIBE:
      return DailyLimitGroup.YT_SUBS;
    case TaskCategory.YOUTUBE_VIDEO:
      return DailyLimitGroup.YT_120S_VIEW;
    case TaskCategory.TIKTOK:
      return DailyLimitGroup.TIKTOK_FOLLOW;
    case TaskCategory.INSTAGRAM:
      return DailyLimitGroup.IG_FOLLOW;
    case TaskCategory.FACEBOOK:
      return DailyLimitGroup.FB_FOLLOW;
    default:
      return DailyLimitGroup.YT_120S_VIEW;
  }
}

function mapPaymentMethod(str: string): PaymentMethod {
  const lower = str.toLowerCase();
  if (lower.includes('jazz')) return PaymentMethod.JAZZCASH;
  if (lower.includes('islami')) return PaymentMethod.BANK_ISLAMI;
  if (lower.includes('alfalah')) return PaymentMethod.BANK_ALFALAH;
  return PaymentMethod.EASYPAISA;
}

function mapApiPayout(dto: adminApi.PayoutDto, nowMillis = Date.now()): WithdrawalRequest {
  const s = safeStr(dto.status).toLowerCase().trim();
  const status =
    s === 'paid' || s === 'approved' || s === 'completed'
      ? WithdrawalStatus.APPROVED
      : s === 'rejected' || s === 'cancelled' || s === 'failed'
        ? WithdrawalStatus.CANCELLED
        : WithdrawalStatus.PROCESSING;
  const createdMs = Date.parse(safeStr(dto.createdAt) || safeStr(dto.requestedAt)) || nowMillis;
  const deadlineMs = Date.parse(safeStr(dto.payoutDeadline)) || createdMs + 86_400_000;
  const remaining = Math.max(0, Math.floor((deadlineMs - nowMillis) / 1000));
  const rawRef = safeStr(dto.transactionRef);
  const rawDeadline = safeStr(dto.payoutDeadline);
  const rawNotice = safeStr(dto.userNotice);
  return {
    id: safeStr(dto.id, `pay_${nowMillis}`),
    amountPkr: safeNum(dto.amountPKR, 0),
    method: mapPaymentMethod(safeStr(dto.paymentMethod)),
    accountNumber: safeStr(dto.accountNumber),
    accountTitle: safeStr(dto.accountTitle),
    requestedTimestampMillis: createdMs,
    status,
    remainingSeconds: status === WithdrawalStatus.CANCELLED ? 0 : remaining,
    transactionRef: rawRef || null,
    payoutDeadlineIso: rawDeadline || null,
    userNotice: rawNotice || (status === WithdrawalStatus.APPROVED ? 'Received in 24 Hours' : null),
  };
}

function mapFsPayout(fp: fsService.FsPayout): WithdrawalRequest {
  const s = (fp.status || '').toLowerCase();
  const status =
    s === 'paid' || s === 'approved'
      ? WithdrawalStatus.APPROVED
      : s === 'rejected' || s === 'cancelled'
        ? WithdrawalStatus.CANCELLED
        : WithdrawalStatus.PROCESSING;
  const createdMs = fp.createdAt ? fp.createdAt.toDate().getTime() : Date.now();
  const elapsed = Math.max(0, Math.floor((Date.now() - createdMs) / 1000));
  const remaining = status === WithdrawalStatus.PROCESSING ? Math.max(0, 86400 - elapsed) : 0;
  return {
    id: fp.id,
    amountPkr: fp.amountPKR,
    method: mapPaymentMethod(fp.paymentMethod),
    accountNumber: fp.accountNumber,
    accountTitle: fp.accountTitle,
    requestedTimestampMillis: createdMs,
    status,
    remainingSeconds: remaining,
    userNotice: fp.userNotice ?? null,
  };
}

export function useEarnDashboard(params: {
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  deviceId: string;
  isFirebaseUser: boolean;
}) {
  const { userId, userName, userEmail, deviceId, isFirebaseUser } = params;

  const [tasks, setTasks] = useState<EarningTask[]>(INITIAL_TASKS);
  const [selectedCategory, setSelectedCategory] = useState<TaskCategory>(TaskCategory.ALL);
  const [walletState, setWalletState] = useState<UserWalletState>(() =>
    buildDefaultWalletState(Boolean(userId))
  );
  const [supportInfo, setSupportInfo] = useState<SupportInfo>(DEFAULT_SUPPORT_INFO);
  const [activeTask, setActiveTask] = useState<EarningTask | null>(null);
  const [hasLaunchedExternalLink, setHasLaunchedExternalLink] = useState(false);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [showWithdrawalDialog, setShowWithdrawalDialog] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const submittedTaskIdsRef = useRef<Set<string>>(new Set());
  const submittedImageHashesRef = useRef<Set<string>>(new Set());
  const hasFirestoreFeedRef = useRef(false);
  const walletRef = useRef(walletState);
  walletRef.current = walletState;

  // Reset per-account wallet when userId changes
  useEffect(() => {
    submittedTaskIdsRef.current.clear();
    submittedImageHashesRef.current.clear();
    hasFirestoreFeedRef.current = false;
    setWalletState(buildDefaultWalletState(Boolean(userId)));
    setTasks(INITIAL_TASKS);
  }, [userId]);

  const syncLimitsFromPricingPlans = useCallback((plans: adminApi.PricingPlanDto[]) => {
    if (!plans.length) return;
    setWalletState((current) => {
      const updatedMax = { ...current.dailyLimitMaxMap };
      const updatedReward = { ...current.dailyRewardMap };
      const primaryAssigned = new Set<DailyLimitGroup>();
      const ordered = [...plans].sort((a, b) => Number(isPrimaryGroupPlan(a.id)) - Number(isPrimaryGroupPlan(b.id)));

      ordered.forEach((plan) => {
        const group = mapSingleTaskPlanToGroup(plan.id);
        if (!group) return;
        const primary = isPrimaryGroupPlan(plan.id);
        if (primaryAssigned.has(group) && !primary) return;
        const liveLimit = plan.dailyLimitPerUser ?? plan.dailyLimit ?? 0;
        if (liveLimit > 0) updatedMax[group] = liveLimit;
        if (plan.userSharePKR && plan.userSharePKR > 0) updatedReward[group] = plan.userSharePKR;
        if (primary) primaryAssigned.add(group);
      });

      setTasks((prevTasks) =>
        prevTasks.map((t) => {
          const maxPerDay = updatedMax[t.dailyLimitGroup];
          const share = updatedReward[t.dailyLimitGroup];
          const maxEarn = roundPkr(maxPerDay * share);
          return {
            ...t,
            rewardPkr: !t.id.startsWith('campaign_') && share > 0 ? share : t.rewardPkr,
            payoutBreakdownNote: `Max ${maxPerDay}/day (Rs. ${Math.round(maxEarn)} max)`,
          };
        })
      );

      return {
        ...current,
        dailyLimitMaxMap: updatedMax,
        dailyRewardMap: updatedReward,
      };
    });
  }, []);

  // Firestore real-time streams (authenticated Firebase user only; REST API serves fallback/public feed)
  useEffect(() => {
    if (!isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
      return;
    }
    const unsubs: (() => void)[] = [];

    unsubs.push(
      fsService.observePricingCatalog((fsPlans) => {
        const active = fsPlans.filter((p) => p.isActive);
        if (active.length) {
          syncLimitsFromPricingPlans(active);
        }
      })
    );

    unsubs.push(
      fsService.observeActiveFeedCampaigns((feedItems) => {
        hasFirestoreFeedRef.current = true;
        const w = walletRef.current;
        const mappedTasks: EarningTask[] = feedItems
          .filter((i) => i.status.toLowerCase() === 'active' && !i.autoHidden)
          .sort((a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign))
          .map((item) => {
            const category = resolveTaskCategory(item.serviceId, item.platform);
            const limitGroup = mapServiceToLimitGroup(item.serviceId, category);
            const reward = item.userRewardPKR > 0 ? item.userRewardPKR : w.dailyRewardMap[limitGroup];
            const maxPerDay = w.dailyLimitMaxMap[limitGroup];
            const maxEarn = roundPkr(maxPerDay * w.dailyRewardMap[limitGroup]);
            const isGift =
              item.isGiftCampaign ||
              item.paymentMethod.toLowerCase() === 'admin free gift' ||
              item.chargedAmountPKR === 0;
            return {
              id: `campaign_${item.id}`,
              title: item.title || `Live Campaign: ${item.targetUrl.slice(0, 28)}...`,
              description: `Live Client Campaign (${item.currentProgress}/${item.targetQuantity}): Complete action honestly & attach original proof.`,
              category,
              dailyLimitGroup: limitGroup,
              rewardPkr: reward,
              sponsorName: item.channelOrAppName || `Boss Client #${item.id}`,
              targetUrl: item.targetUrl,
              serviceId: item.serviceId || 'yt-views-60s',
              packageName: category === TaskCategory.APP_DOWNLOAD ? 'com.google.android.youtube' : null,
              isCompleted: submittedTaskIdsRef.current.has(`campaign_${item.id}`),
              isPendingVerification: false,
              isBoostedCampaign: item.isBoostedCampaign,
              isGiftCampaign: isGift,
              durationSeconds:
                category === TaskCategory.YOUTUBE_VIDEO || category === TaskCategory.FACEBOOK ? 120 : 60,
              isVideoTask:
                category === TaskCategory.YOUTUBE_VIDEO ||
                (category === TaskCategory.TIKTOK && limitGroup === DailyLimitGroup.TIKTOK_60S_VIEW),
              isFollowOrSubscribeTask:
                category === TaskCategory.YOUTUBE_SUBSCRIBE || category === TaskCategory.WHATSAPP,
              payoutBreakdownNote: `Max ${maxPerDay}/day (Rs. ${Math.round(maxEarn)} max)`,
            };
          });

        setTasks((current) => {
          const nonCampaigns = current.filter((t) => !t.id.startsWith('campaign_'));
          return [...mappedTasks, ...nonCampaigns].sort(
            (a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign)
          );
        });
      })
    );

    void fsService.upsertUserAccount({
      email: userEmail || '',
      name: userName || 'Boss Earner',
      accountType: 'both',
      authProvider: 'google',
    });
      void fsService.ensureUserWalletInitialized({
        deviceId,
        userName: userName || 'Boss Earner',
        userEmail: userEmail || '',
      });

      unsubs.push(
        fsService.observeUserAccount(userId, (account) => {
          setWalletState((prev) => ({ ...prev, isSuspended: account?.isSuspended === true }));
        })
      );

      unsubs.push(
        fsService.observeUserWallet(userId, (fsWallet) => {
          if (!fsWallet) return;
          const todayDate = currentPktDateString();
          const isNewDay = Boolean(fsWallet.todayLastActiveDate) && fsWallet.todayLastActiveDate !== todayDate;
          const mappedCounts: Partial<Record<DailyLimitGroup, number>> = {};
          if (!isNewDay) {
            Object.entries(fsWallet.dailyTaskCounts || {}).forEach(([k, count]) => {
              const g =
                Object.values(DailyLimitGroup).find((dg) => dg.toLowerCase() === k.toLowerCase()) ||
                mapSingleTaskPlanToGroup(k);
              if (g) {
                mappedCounts[g] = (mappedCounts[g] || 0) + count;
              }
            });
          } else {
            void fsService.updateUserWalletDailyActivity({
              todayCompletedTasks: 0,
              todayLastActiveDate: todayDate,
              dailyTaskCounts: {},
              deviceId,
            });
          }
          setWalletState((current) => ({
            ...current,
            balancePkr: fsWallet.balancePKR,
            pendingEarningsPkr: fsWallet.pendingEarningsPKR,
            totalLifetimeEarnedPkr: fsWallet.totalEarnedPKR,
            completedTasksCount: fsWallet.approvedTasksCount,
            todayCompletedTasks: isNewDay ? 0 : fsWallet.todayCompletedTasks,
            todayLastActiveDate: fsWallet.todayLastActiveDate || todayDate,
            dailyTaskCounts: isNewDay
              ? {}
              : Object.keys(mappedCounts).length > 0
                ? mappedCounts
                : current.dailyTaskCounts,
            unfollowPenaltyCount: fsWallet.unfollowPenaltyCount,
            totalFinesDeductedPkr: fsWallet.totalFinesDeductedPKR,
            referralStatus: {
              ...current.referralStatus,
              referralCode: fsWallet.referralCode || current.referralStatus.referralCode,
              totalInvited: fsWallet.totalReferrals,
              qualifiedReferees: fsWallet.activeReferees,
              joiningBonusUnlockedPkr: fsWallet.referralBonusPKR,
              lifetimeCommissionPkr: fsWallet.referralCommissionPKR,
            },
          }));
        })
      );

      unsubs.push(
        fsService.observeUserPayouts(userId, (fsPayouts) => {
          const mapped = fsPayouts.map(mapFsPayout);
          const activeBanner =
            mapped.find(
              (p) =>
                p.status === WithdrawalStatus.PROCESSING ||
                (p.status === WithdrawalStatus.APPROVED && p.remainingSeconds > 0)
            ) || null;
          setWalletState((current) => ({
            ...current,
            withdrawalHistory: mapped,
            pendingWithdrawal: activeBanner,
          }));
        })
      );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [userId, userName, userEmail, deviceId, isFirebaseUser, syncLimitsFromPricingPlans]);

  // API hydration
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [info, plans, liveCampaigns] = await Promise.all([
        adminApi.fetchSupportInfo(),
        adminApi.fetchPricingPlans(),
        adminApi.fetchEarnerCampaigns(),
      ]);
      if (cancelled) return;
      setSupportInfo(info);
      if (plans.length) syncLimitsFromPricingPlans(plans);
      if (liveCampaigns.length && !hasFirestoreFeedRef.current) {
        const w = walletRef.current;
        const mappedTasks: EarningTask[] = liveCampaigns.map((c) => {
          const cid = safeStr(c.id, `cmp_${Math.random().toString(36).slice(2, 8)}`);
          const svcId = safeStr(c.serviceId, 'yt-views-60s');
          const plat = safeStr(c.platform);
          const targetUrl = safeStr(c.targetUrl);
          const category = resolveTaskCategory(svcId, plat);
          const limitGroup = mapServiceToLimitGroup(svcId, category);
          const apiReward = safeNum(c.userRewardPKR, 0);
          const reward = apiReward > 0 ? apiReward : w.dailyRewardMap[limitGroup];
          const maxPerDay = w.dailyLimitMaxMap[limitGroup];
          const maxEarn = roundPkr(maxPerDay * w.dailyRewardMap[limitGroup]);
          const payMethod = safeStr(c.paymentMethod);
          const isGift =
            Boolean(c.isGiftCampaign) ||
            payMethod.toLowerCase() === 'admin free gift' ||
            c.chargedAmountPKR === 0;
          const titleStr = safeStr(c.title);
          const serviceNameStr = safeStr(c.serviceName, 'Live Campaign');
          const channelStr = safeStr(c.channelOrAppName);
          return {
            id: `campaign_${cid}`,
            title: titleStr || `${serviceNameStr}: ${targetUrl.slice(0, 28)}...`,
            description: 'Live Client Campaign: Complete action honestly & attach original proof.',
            category,
            dailyLimitGroup: limitGroup,
            rewardPkr: reward,
            sponsorName: channelStr || `Boss Client #${cid}`,
            targetUrl,
            serviceId: svcId,
            packageName: category === TaskCategory.APP_DOWNLOAD ? 'com.google.android.youtube' : null,
            isCompleted: submittedTaskIdsRef.current.has(`campaign_${cid}`),
            isPendingVerification: false,
            isBoostedCampaign: Boolean(c.isBoostedCampaign),
            isGiftCampaign: isGift,
            durationSeconds:
              category === TaskCategory.YOUTUBE_VIDEO || category === TaskCategory.FACEBOOK ? 120 : 60,
            isVideoTask:
              category === TaskCategory.YOUTUBE_VIDEO ||
              (category === TaskCategory.TIKTOK && limitGroup === DailyLimitGroup.TIKTOK_60S_VIEW),
            isFollowOrSubscribeTask:
              category === TaskCategory.YOUTUBE_SUBSCRIBE || category === TaskCategory.WHATSAPP,
            payoutBreakdownNote: `Max ${maxPerDay}/day (Rs. ${Math.round(maxEarn)} max)`,
          };
        });
        setTasks((current) => {
          const nonCampaigns = current.filter((t) => !t.id.startsWith('campaign_'));
          return [...mappedTasks, ...nonCampaigns].sort(
            (a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign)
          );
        });
      }

      const targetUid = userId || storage.getUser()?.userId;
      if (targetUid) {
        const [walletResp, payouts] = await Promise.all([
          adminApi.fetchUserWalletResponse(targetUid),
          adminApi.fetchUserPayouts(targetUid),
        ]);
        if (cancelled) return;
        const wDto = walletResp?.wallet;
        const rDto = walletResp?.referral;
        if (wDto || rDto) {
          const todayDate = currentPktDateString();
          const lastActiveStr = safeStr(wDto?.todayLastActiveDate);
          const isNewDay = Boolean(lastActiveStr) && lastActiveStr !== todayDate;
          const rawTodayVal = wDto?.todayCompletedTasks;
          let resolvedTodayTotal: number | null = null;
          const apiDailyCounts: Partial<Record<DailyLimitGroup, number>> = {};

          if (typeof rawTodayVal === 'number' && Number.isFinite(rawTodayVal)) {
            resolvedTodayTotal = rawTodayVal;
          } else if (rawTodayVal && typeof rawTodayVal === 'object' && !Array.isArray(rawTodayVal)) {
            let sum = 0;
            Object.entries(rawTodayVal as Record<string, unknown>).forEach(([k, val]) => {
              const count = safeNum(val, 0);
              if (count > 0) {
                sum += count;
                const g =
                  Object.values(DailyLimitGroup).find((dg) => dg.toLowerCase() === k.toLowerCase()) ||
                  mapSingleTaskPlanToGroup(k);
                if (g) {
                  apiDailyCounts[g] = (apiDailyCounts[g] || 0) + count;
                }
              }
            });
            resolvedTodayTotal = sum;
          }

          setWalletState((current) => ({
            ...current,
            balancePkr:
              wDto?.balancePKR !== undefined ? safeNum(wDto.balancePKR, current.balancePkr) : current.balancePkr,
            pendingEarningsPkr:
              wDto?.pendingEarningsPKR !== undefined
                ? safeNum(wDto.pendingEarningsPKR, current.pendingEarningsPkr)
                : current.pendingEarningsPkr,
            totalLifetimeEarnedPkr:
              wDto?.totalEarnedPKR !== undefined
                ? safeNum(wDto.totalEarnedPKR, current.totalLifetimeEarnedPkr)
                : current.totalLifetimeEarnedPkr,
            completedTasksCount:
              wDto?.approvedTasksCount !== undefined
                ? safeNum(wDto.approvedTasksCount, current.completedTasksCount)
                : current.completedTasksCount,
            todayCompletedTasks: isNewDay
              ? 0
              : resolvedTodayTotal !== null
                ? resolvedTodayTotal
                : current.todayCompletedTasks,
            todayLastActiveDate: isNewDay ? todayDate : lastActiveStr || current.todayLastActiveDate,
            dailyTaskCounts: isNewDay
              ? {}
              : Object.keys(apiDailyCounts).length > 0
                ? apiDailyCounts
                : current.dailyTaskCounts,
            referralStatus: {
              referralCode:
                safeStr(rDto?.referralCode) || safeStr(wDto?.referralCode) || current.referralStatus.referralCode,
              isMandatory: Boolean(rDto?.isMandatory),
              totalInvited: safeNum(
                rDto?.totalInvited ?? wDto?.totalReferrals ?? wDto?.totalReferralsCount,
                current.referralStatus.totalInvited
              ),
              qualifiedReferees: safeNum(
                rDto?.qualifiedReferees ?? wDto?.activeReferees ?? wDto?.activeReferralsCount,
                current.referralStatus.qualifiedReferees
              ),
              joiningBonusUnlockedPkr: safeNum(
                rDto?.earnedBonusPKR ?? wDto?.referralBonusPKR ?? wDto?.referralBonusEarnedPKR,
                current.referralStatus.joiningBonusUnlockedPkr
              ),
              lifetimeCommissionPkr: safeNum(
                rDto?.earnedCommissionPKR ?? wDto?.referralCommissionPKR ?? wDto?.referralCommissionEarnedPKR,
                current.referralStatus.lifetimeCommissionPkr
              ),
              lifetimeCommissionPercent: safeNum(rDto?.lifetimeCommissionPercent, 10),
            },
          }));
        }
        if (payouts.length && !isFirebaseUser) {
          const mapped = payouts.map((p) => mapApiPayout(p));
          const activeBanner =
            mapped.find(
              (p) =>
                p.status === WithdrawalStatus.PROCESSING ||
                (p.status === WithdrawalStatus.APPROVED && p.remainingSeconds > 0)
            ) || null;
          setWalletState((current) => ({
            ...current,
            withdrawalHistory: mapped,
            pendingWithdrawal: activeBanner || current.pendingWithdrawal,
          }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, isFirebaseUser, syncLimitsFromPricingPlans]);

  // 24-hour reverse countdown timer ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      setWalletState((current) => {
        const pending = current.pendingWithdrawal;
        if (!pending || pending.remainingSeconds <= 0) return current;
        const nextSec = pending.remainingSeconds - 1;
        const updatedPending: WithdrawalRequest =
          nextSec <= 0
            ? { ...pending, remainingSeconds: 0, status: WithdrawalStatus.APPROVED }
            : { ...pending, remainingSeconds: nextSec };
        return {
          ...current,
          pendingWithdrawal: updatedPending,
        };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const rolloverDailyLimitsIfNeeded = useCallback((): boolean => {
    const todayDate = currentPktDateString();
    const current = walletRef.current;
    if (current.todayLastActiveDate && current.todayLastActiveDate !== todayDate) {
      setWalletState((prev) => ({
        ...prev,
        todayCompletedTasks: 0,
        todayLastActiveDate: todayDate,
        dailyTaskCounts: {},
      }));
      return true;
    }
    if (!current.todayLastActiveDate) {
      setWalletState((prev) => ({ ...prev, todayLastActiveDate: todayDate }));
    }
    return false;
  }, []);

  const syncWithClientCampaigns = useCallback((clientCampaigns: ClientCampaign[]) => {
    const w = walletRef.current;
    const approvedTasks: EarningTask[] = clientCampaigns
      .filter((c) => c.status === CampaignStatus.RUNNING)
      .map((c) => {
        const category = resolveTaskCategory(c.type.serviceId, c.type.platformGroup);
        const limitGroup = mapServiceToLimitGroup(c.type.serviceId, category);
        return {
          id: `campaign_${c.id}`,
          title: `${c.type.title}: ${c.targetUrl.slice(0, 28)}...`,
          description: 'Approved Advertiser Campaign: Open external link and complete action.',
          category,
          dailyLimitGroup: limitGroup,
          rewardPkr: w.dailyRewardMap[limitGroup],
          sponsorName: `Client Campaign #${c.id}`,
          targetUrl: c.targetUrl,
          serviceId: c.type.serviceId,
          packageName: category === TaskCategory.APP_DOWNLOAD ? 'com.google.android.youtube' : null,
          isCompleted: submittedTaskIdsRef.current.has(`campaign_${c.id}`),
          isPendingVerification: false,
          isBoostedCampaign: c.isBoosted,
          isGiftCampaign: isAdminGiftCampaignDisplay(c),
          durationSeconds: 60,
          isVideoTask: category === TaskCategory.YOUTUBE_VIDEO || category === TaskCategory.FACEBOOK,
          isFollowOrSubscribeTask:
            category === TaskCategory.YOUTUBE_SUBSCRIBE || category === TaskCategory.WHATSAPP,
        };
      });

    setTasks((current) => {
      const existingIds = new Set(current.map((t) => t.id));
      const mergedApproved = approvedTasks.filter((t) => !existingIds.has(t.id));
      const currentCampaignTasks = current.filter((t) => t.id.startsWith('campaign_'));
      const nonCampaigns = current.filter((t) => !t.id.startsWith('campaign_'));
      const combined = hasFirestoreFeedRef.current
        ? [...currentCampaignTasks, ...mergedApproved]
        : approvedTasks;
      return [...combined, ...nonCampaigns].sort(
        (a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign)
      );
    });
  }, []);

  const startTask = useCallback(
    (task: EarningTask) => {
      if (walletRef.current.isSuspended) {
        setToastMessage(
          `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`
        );
        return;
      }
      rolloverDailyLimitsIfNeeded();
      if (task.isCompleted || submittedTaskIdsRef.current.has(task.id)) {
        setToastMessage('1 User = 1 Task: Aap yeh task pehle complete kar chuke hain!');
        return;
      }
      const used = walletRef.current.dailyTaskCounts[task.dailyLimitGroup] ?? 0;
      const max = walletRef.current.dailyLimitMaxMap[task.dailyLimitGroup];
      if (used >= max) {
        setToastMessage(
          `Daily Limit Reached: ${DAILY_LIMIT_GROUP_META[task.dailyLimitGroup].label} ki aaj ki limit (${max}/day) poori ho chuki hai!`
        );
        return;
      }
      setActiveTask(task);
      setHasLaunchedExternalLink(false);
      setVerificationError(null);
    },
    [supportInfo, rolloverDailyLimitsIfNeeded]
  );

  const verifyAndCompleteTask = useCallback(
    async (
      task: EarningTask,
      options?: { isInstalledOnDevice?: boolean; screenshotHash?: string; screenshotBase64?: string }
    ): Promise<boolean> => {
      const isInstalledOnDevice = options?.isInstalledOnDevice ?? true;
      if (walletRef.current.isSuspended) {
        const err = `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`;
        setVerificationError(err);
        setToastMessage(err);
        return false;
      }
      rolloverDailyLimitsIfNeeded();

      if (submittedTaskIdsRef.current.has(task.id) || task.isCompleted) {
        const err = '1 User = 1 Task: Aap is campaign ka reward pehle claim kar chuke hain';
        setVerificationError(err);
        setToastMessage(err);
        return false;
      }

      const used = walletRef.current.dailyTaskCounts[task.dailyLimitGroup] ?? 0;
      const max = walletRef.current.dailyLimitMaxMap[task.dailyLimitGroup];
      if (used >= max) {
        const err = `Daily limit poori ho chuki hai: ${DAILY_LIMIT_GROUP_META[task.dailyLimitGroup].label} (${max}/day)`;
        setVerificationError(err);
        setToastMessage(err);
        return false;
      }

      if (task.category === TaskCategory.APP_DOWNLOAD && !isInstalledOnDevice) {
        const pkg = task.packageName || 'target.app';
        setVerificationError(
          `Package '${pkg}' device par install verify nahi hua! Play Store se install confirm karein.`
        );
        return false;
      }

      const resolvedUid = userId || storage.getUser()?.userId || 'user_12345';
      const resolvedName = userName || storage.getUser()?.name || 'Ali Khan';
      const resolvedEmail = userEmail || storage.getUser()?.identifier || 'ali@gmail.com';
      const resolvedHash =
        options?.screenshotHash || (await sha256String(`${task.id}_${resolvedUid}_${Date.now()}_${Math.random()}`));

      if (submittedImageHashesRef.current.has(resolvedHash)) {
        const err = 'Duplicate screenshot detected. Naya original proof attach karein';
        setVerificationError(err);
        setToastMessage(err);
        return false;
      }

      const isCampaignTask = task.id.startsWith('campaign_');
      submittedTaskIdsRef.current.add(task.id);
      submittedImageHashesRef.current.add(resolvedHash);
      const proofData = options?.screenshotBase64 || 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
      const todayDate = currentPktDateString();

      if (isCampaignTask) {
        const campaignId = task.id.replace(/^campaign_/, '');
        let firestoreSucceeded = false;

        if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
          try {
            await fsService.submitTaskProofAtomic({
              campaignId,
              taskId: task.id,
              serviceId: task.serviceId,
              proofUrl: task.targetUrl,
              screenshotUrl: proofData,
              proofNotes: `Verified on client web: ${task.title}`,
              imageHash: resolvedHash,
              rewardAmountPKR: task.rewardPkr,
              userName: resolvedName,
              userEmail: resolvedEmail,
            });
            firestoreSucceeded = true;
          } catch (err) {
            submittedTaskIdsRef.current.delete(task.id);
            const msg = err instanceof Error ? err.message : String(err);
            const mappedMsg =
              msg.includes('PERMISSION_DENIED') || msg.includes('ALREADY_EXISTS')
                ? 'Duplicate screenshot detected. Naya original proof attach karein'
                : (submittedImageHashesRef.current.delete(resolvedHash), `Submission failed: ${msg}`);
            setVerificationError(mappedMsg);
            setToastMessage(mappedMsg);
            return false;
          }
        }

        const apiResult = await adminApi.submitTaskProofApi({
          campaignId,
          userId: resolvedUid,
          userName: resolvedName,
          userEmail: resolvedEmail,
          screenshotUrl: proofData,
          imageHash: resolvedHash,
          taskId: task.id,
          serviceId: task.serviceId,
          proofUrl: task.targetUrl,
          proofNotes: `Verified on client web: ${task.title}`,
        });

        if (firestoreSucceeded || apiResult.kind === 'success') {
          setWalletState((current) => {
            const nextCounts = { ...current.dailyTaskCounts };
            nextCounts[task.dailyLimitGroup] = (nextCounts[task.dailyLimitGroup] ?? 0) + 1;
            const nextToday = current.todayCompletedTasks + 1;
            if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
              const stringCounts: Record<string, number> = {};
              Object.entries(nextCounts).forEach(([k, v]) => {
                if (typeof v === 'number') stringCounts[k] = v;
              });
              void fsService.updateUserWalletDailyActivity({
                todayCompletedTasks: nextToday,
                todayLastActiveDate: todayDate,
                dailyTaskCounts: stringCounts,
                deviceId,
              });
            }
            return {
              ...current,
              todayCompletedTasks: nextToday,
              todayLastActiveDate: todayDate,
              dailyTaskCounts: nextCounts,
            };
          });
          setTasks((prev) =>
            prev.map((t) => (t.id === task.id ? { ...t, isPendingVerification: true } : t))
          );
          setActiveTask(null);
          setHasLaunchedExternalLink(false);
          setVerificationError(null);
          setToastMessage(
            'Proof submit ho gaya! Status: PENDING_VERIFICATION. Admin approval ke baad reward wallet mein credit hoga.'
          );
          return true;
        }

        const errMsg =
          apiResult.kind === 'already_claimed'
            ? 'Aap is campaign ka reward pehle claim kar chuke hain'
            : apiResult.kind === 'duplicate_screenshot'
              ? 'Duplicate screenshot detected. Naya original proof attach karein'
              : apiResult.message;
        setVerificationError(errMsg);
        setToastMessage(errMsg);
        return false;
      }

      // Standard Master Plan V2 Task completion
      const reward = task.rewardPkr;
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, isCompleted: true } : t)));
      setWalletState((current) => {
        const nextCounts = { ...current.dailyTaskCounts };
        nextCounts[task.dailyLimitGroup] = (nextCounts[task.dailyLimitGroup] ?? 0) + 1;
        const nextToday = current.todayCompletedTasks + 1;

        if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
          const stringCounts: Record<string, number> = {};
          Object.entries(nextCounts).forEach(([k, v]) => {
            if (typeof v === 'number') stringCounts[k] = v;
          });
          void fsService
            .submitTaskProofAtomic({
              campaignId: task.id,
              taskId: task.id,
              serviceId: task.serviceId,
              proofUrl: task.targetUrl,
              screenshotUrl: proofData,
              proofNotes: `Master Plan V2 Client Verified: ${task.title}`,
              imageHash: resolvedHash,
              rewardAmountPKR: reward,
              userName: resolvedName,
              userEmail: resolvedEmail,
            })
            .catch(() => {});
          void fsService.updateUserWalletDailyActivity({
            todayCompletedTasks: nextToday,
            todayLastActiveDate: todayDate,
            dailyTaskCounts: stringCounts,
            deviceId,
          });
        }

        return {
          ...current,
          balancePkr: roundPkr(current.balancePkr + reward),
          totalLifetimeEarnedPkr: roundPkr(current.totalLifetimeEarnedPkr + reward),
          completedTasksCount: current.completedTasksCount + 1,
          todayCompletedTasks: nextToday,
          todayLastActiveDate: todayDate,
          dailyTaskCounts: nextCounts,
        };
      });

      setActiveTask(null);
      setHasLaunchedExternalLink(false);
      setVerificationError(null);
      setToastMessage(`Action verified! Rs. ${reward.toFixed(2)} wallet mein credit ho gaye.`);

      void adminApi.submitTaskProofApi({
        campaignId: task.id,
        userId: resolvedUid,
        userName: resolvedName,
        userEmail: resolvedEmail,
        screenshotUrl: proofData,
        imageHash: resolvedHash,
        taskId: task.id,
        serviceId: task.serviceId,
        proofUrl: task.targetUrl,
        proofNotes: `Master Plan V2 Client Verified: ${task.title}`,
      });
      return true;
    },
    [userId, userName, userEmail, deviceId, isFirebaseUser, supportInfo, rolloverDailyLimitsIfNeeded]
  );

  const applyUnfollowPenalty = useCallback((taskTitle = 'Channel / Page') => {
    setWalletState((current) => ({
      ...current,
      balancePkr: roundPkr(Math.max(0, current.balancePkr - MASTER_UNFOLLOW_FINE_PKR)),
      unfollowPenaltyCount: current.unfollowPenaltyCount + 1,
      totalFinesDeductedPkr: roundPkr(current.totalFinesDeductedPkr + MASTER_UNFOLLOW_FINE_PKR),
    }));
    setToastMessage(`⚠️ Anti-Fraud Fine: ${taskTitle} ko unfollow/unsubscribe karne par Rs. 50.00 deduct ho gaye!`);
  }, []);

  const openWithdrawalSheet = useCallback(() => {
    const state = walletRef.current;
    if (state.isSuspended) {
      setToastMessage(
        `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`
      );
      return;
    }
    if (state.balancePkr < MASTER_MIN_WITHDRAWAL_PKR) {
      setToastMessage(
        `Minimum withdrawal Rs. 100 PKR hai. Maujooda balance: Rs. ${state.balancePkr.toFixed(2)}`
      );
      return;
    }
    setShowWithdrawalDialog(true);
  }, [supportInfo]);

  const initiateWithdrawal = useCallback(
    async (amount: number, method: PaymentMethod, accountNumber: string, accountTitle: string) => {
      const cleanAccNum = accountNumber.trim();
      const cleanAccTitle = accountTitle.trim();
      const state = walletRef.current;

      if (state.isSuspended) {
        setToastMessage(
          `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`
        );
        return;
      }
      if (amount < MASTER_MIN_WITHDRAWAL_PKR) {
        setToastMessage('Minimum withdrawal Rs. 100 PKR hai');
        return;
      }
      if (amount > state.balancePkr) {
        setToastMessage('Wallet mein kaafi balance nahi hai.');
        return;
      }
      if (!cleanAccNum || !cleanAccTitle) {
        setToastMessage('Account Number aur Account Title lazmi darj karein.');
        return;
      }

      const payoutId = `pay_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const req: WithdrawalRequest = {
        id: payoutId,
        amountPkr: amount,
        method,
        accountNumber: cleanAccNum,
        accountTitle: cleanAccTitle,
        requestedTimestampMillis: Date.now(),
        status: WithdrawalStatus.PROCESSING,
        remainingSeconds: 86400,
        isFirstWithdrawal: false,
        depositVerified: true,
      };

      setWalletState((current) => ({
        ...current,
        balancePkr: roundPkr(current.balancePkr - amount),
        pendingWithdrawal: req,
        withdrawalHistory: [req, ...current.withdrawalHistory],
      }));
      setShowWithdrawalDialog(false);
      setToastMessage('Withdrawal submit ho gaya! Paisa 24 ghante mein release hoga.');

      const resolvedUid = userId || storage.getUser()?.userId || 'user_id';
      const resolvedName = userName || storage.getUser()?.name || cleanAccTitle;
      const resolvedEmail = userEmail || storage.getUser()?.identifier || 'earner@gmail.com';
      const methodLabel =
        method === PaymentMethod.JAZZCASH
          ? 'JazzCash Wallet'
          : method === PaymentMethod.BANK_ISLAMI
            ? 'Bank Islami'
            : method === PaymentMethod.BANK_ALFALAH
              ? 'Bank Alfalah'
              : 'Easypaisa Wallet';

      if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
        void fsService
          .createPayoutRequestInFirestore({
            amountPKR: amount,
            paymentMethod: methodLabel,
            accountTitle: cleanAccTitle,
            accountNumber: cleanAccNum,
            userName: resolvedName,
            userEmail: resolvedEmail,
          })
          .catch(() => {});
      }

      try {
        const serverPayout = await adminApi.submitPayoutApi({
          userId: resolvedUid,
          userName: cleanAccTitle,
          userEmail: resolvedEmail,
          channelName: `${cleanAccTitle} Channel`,
          platform: 'youtube',
          amountPKR: amount,
          paymentMethod: methodLabel,
          accountTitle: cleanAccTitle,
          accountNumber: cleanAccNum,
        });
        const mapped = mapApiPayout(serverPayout);
        setWalletState((current) => ({
          ...current,
          pendingWithdrawal:
            current.pendingWithdrawal?.id === req.id ? mapped : current.pendingWithdrawal,
          withdrawalHistory: current.withdrawalHistory.map((item) =>
            item.id === req.id ? mapped : item
          ),
        }));
      } catch {
        // local state & Firestore already saved
      }
    },
    [userId, userName, userEmail, isFirebaseUser, supportInfo]
  );

  const demoSimulateQualifiedReferral = useCallback(() => {
    const bonus = 10;
    const commission = 20;
    setWalletState((current) => ({
      ...current,
      balancePkr: roundPkr(current.balancePkr + bonus + commission),
      totalLifetimeEarnedPkr: roundPkr(current.totalLifetimeEarnedPkr + bonus + commission),
      referralStatus: {
        ...current.referralStatus,
        totalInvited: current.referralStatus.totalInvited + 1,
        qualifiedReferees: current.referralStatus.qualifiedReferees + 1,
        joiningBonusUnlockedPkr: roundPkr(current.referralStatus.joiningBonusUnlockedPkr + bonus),
        lifetimeCommissionPkr: roundPkr(current.referralStatus.lifetimeCommissionPkr + commission),
      },
    }));
    setToastMessage('Referral Unlocked! +Rs. 10 Joining Bonus & +Rs. 20 (10% Commission) credited!');
  }, []);

  const demoAddFunds = useCallback((amount: number) => {
    setWalletState((current) => ({
      ...current,
      balancePkr: roundPkr(current.balancePkr + amount),
      totalLifetimeEarnedPkr: roundPkr(current.totalLifetimeEarnedPkr + amount),
    }));
    setToastMessage(`Demo: Rs. ${amount.toFixed(2)} added to wallet.`);
  }, []);

  const demoResetAll = useCallback(() => {
    submittedTaskIdsRef.current.clear();
    submittedImageHashesRef.current.clear();
    setTasks(INITIAL_TASKS);
    setWalletState(buildDefaultWalletState(false));
    setActiveTask(null);
    setHasLaunchedExternalLink(false);
    setVerificationError(null);
    setShowWithdrawalDialog(false);
    setToastMessage('Demo state reset.');
  }, []);

  const demoFastForwardTimer = useCallback(() => {
    setWalletState((current) => {
      const pending = current.pendingWithdrawal;
      if (!pending) return current;
      const completed: WithdrawalRequest = {
        ...pending,
        remainingSeconds: 0,
        status: WithdrawalStatus.APPROVED,
      };
      return {
        ...current,
        pendingWithdrawal: null,
        withdrawalHistory: current.withdrawalHistory.map((item) =>
          item.id === pending.id ? completed : item
        ),
      };
    });
    setToastMessage('Demo: 24h timer fast-forwarded to Approved!');
  }, []);

  return {
    tasks,
    selectedCategory,
    setSelectedCategory,
    walletState,
    supportInfo,
    activeTask,
    hasLaunchedExternalLink,
    setHasLaunchedExternalLink,
    verificationError,
    setVerificationError,
    showWithdrawalDialog,
    setShowWithdrawalDialog,
    toastMessage,
    clearToast: useCallback(() => setToastMessage(null), []),
    startTask,
    cancelActiveTask: useCallback(() => {
      setActiveTask(null);
      setHasLaunchedExternalLink(false);
      setVerificationError(null);
    }, []),
    verifyAndCompleteTask,
    applyUnfollowPenalty,
    openWithdrawalSheet,
    initiateWithdrawal,
    demoSimulateQualifiedReferral,
    demoAddFunds,
    demoResetAll,
    demoFastForwardTimer,
    syncWithClientCampaigns,
    makeFallbackProfile: useCallback(
      (name: string, email: string): UserProfile => ({
        userId: userId || 'user_12345',
        name,
        identifier: email,
        authType: AuthType.GOOGLE,
        joinedTimestampMillis: Date.now(),
        referralCode: walletRef.current.referralStatus.referralCode,
        isPhoneVerified: false,
        isGoogleVerified: true,
      }),
      [userId]
    ),
  };
}
