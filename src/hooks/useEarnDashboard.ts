import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AuthType,
  calculateEarnerTaskRewardPKR,
  CampaignStatus,
  ClientCampaign,
  DAILY_LIMIT_GROUP_META,
  DailyLimitGroup,
  DEFAULT_SUPPORT_INFO,
  defaultUserShareForGroup,
  EarningTask,
  findCampaignTypeByServiceId,
  isAdminGiftCampaignDisplay,
  isWalletWithdrawUnlocked,
  mapPlatformGroupToApiString,
  MASTER_MIN_PACKAGE_UNLOCK_PKR,
  MASTER_MIN_WITHDRAWAL_PKR,
  MASTER_UNFOLLOW_FINE_PKR,
  normalizeTargetUrlsList,
  PaymentMethod,
  pickRandomTargetUrl,
  ReferralMember,
  ServicePlatformGroup,
  SponsoredBannerAd,
  SupportInfo,
  supportsMultipleVideoLinks,
  TaskCategory,
  UserProfile,
  UserWalletState,
  WITHDRAWAL_LOCK_NOTICE_UR,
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
    rewardPkr: 30,
    sponsorName: 'Lahore Tech Hub',
    targetUrl: 'https://maps.google.com/?q=Lahore+Tech+Hub',
    serviceId: 'google-maps-review',
    platform: 'google_maps',
    metric: 'Reviews',
    durationSeconds: 45,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: '50% Share • Daily Limit: Max 10/day (Rs. 300 max)',
  },
  {
    id: 'v2_play_store_pack_1',
    title: 'Play Store 15 Testers Pack (15 Days Keep)',
    description: 'Join closed testing program & keep app for 15 days. 50% share Rs. 125/tester verified reward.',
    category: TaskCategory.PLAY_STORE_TESTER,
    dailyLimitGroup: DailyLimitGroup.PLAY_STORE_PACK,
    rewardPkr: 125,
    sponsorName: 'PakPay Wallet Beta',
    targetUrl: 'https://play.google.com/store/apps/details?id=com.google.android.youtube',
    serviceId: 'play-store-launching-pack',
    platform: 'play_store_testing',
    metric: 'Testers',
    packageName: 'com.google.android.youtube',
    durationSeconds: 90,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: '50% Share (Rs. 125/tester) • 15 Days Keep • Max 1/day',
  },
  {
    id: 'v2_normal_app_1',
    title: 'App Install & 1-Week Keep',
    description: 'Install from Google Play Store and open daily for 7 days. Exact 50% share Rs. 50/install.',
    category: TaskCategory.APP_DOWNLOAD,
    dailyLimitGroup: DailyLimitGroup.NORMAL_APP,
    rewardPkr: 50,
    sponsorName: 'RideShare PK',
    targetUrl: 'https://play.google.com/store/apps/details?id=com.example.ridesharepk',
    serviceId: 'app-install-normal',
    platform: 'app_downloads',
    metric: 'Installs',
    packageName: 'com.example.ridesharepk',
    durationSeconds: 60,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: false,
    payoutBreakdownNote: '50% Share (Rs. 50/install) • 1-Week Keep • Max 2/day',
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
    platform: 'youtube',
    metric: 'Subscribers',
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
    targetUrl: 'https://www.tiktok.com/@tiktok/video/7106594312292453675',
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
    targetUrl: 'https://www.instagram.com/reel/C_sampleReel01/',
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
    description: 'Follow official WhatsApp channel and enable notification bell (50% share).',
    category: TaskCategory.WHATSAPP,
    dailyLimitGroup: DailyLimitGroup.WHATSAPP_FOLLOW,
    rewardPkr: 20,
    sponsorName: 'Boss Deals Alerts',
    targetUrl: 'https://whatsapp.com/channel/0029VaBossSocial',
    serviceId: 'whatsapp-channel-follow',
    platform: 'whatsapp_channel',
    metric: 'Follows',
    durationSeconds: 20,
    isCompleted: false,
    isPendingVerification: false,
    isBoostedCampaign: false,
    isGiftCampaign: false,
    isVideoTask: false,
    isFollowOrSubscribeTask: true,
    payoutBreakdownNote: '50% Share (Rs. 20/follow) • Max 6/day (Rs. 120 max)',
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

function buildDefaultWalletState(hasUserId: boolean, userId?: string | null): UserWalletState {
  const initialBalance = 0;
  const defaultReferralCode =
    hasUserId && userId ? `BOSS-${userId.slice(-6).toUpperCase()}` : 'BOSS-MEMBER';
  return {
    balancePkr: initialBalance,
    pendingEarningsPkr: 0,
    totalLifetimeEarnedPkr: initialBalance,
    minWithdrawalPkr: MASTER_MIN_WITHDRAWAL_PKR,
    isFirstPayoutCompleted: false,
    isDepositVerified: false,
    hasPurchasedMin200Package: false,
    pendingWithdrawal: null,
    withdrawalHistory: [],
    completedTasksCount: 0,
    todayCompletedTasks: 0,
    todayLastActiveDate: currentPktDateString(),
    dailyTaskCounts: {},
    dailyLimitMaxMap: buildDefaultMaxMap(),
    dailyRewardMap: buildDefaultRewardMap(),
    referralStatus: {
      referralCode: defaultReferralCode,
      isMandatory: false,
      totalInvited: 0,
      qualifiedReferees: 0,
      joiningBonusUnlockedPkr: 0,
      lifetimeCommissionPkr: 0,
      lifetimeCommissionPercent: 10,
      invitedFriends: [],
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
  if (
    plat === 'play_store_testing' ||
    svc.includes('play-store') ||
    svc.includes('tester')
  ) {
    return TaskCategory.PLAY_STORE_TESTER;
  }
  if (
    plat === 'app_downloads' ||
    plat.includes('app') ||
    svc.includes('app-install')
  ) {
    return TaskCategory.APP_DOWNLOAD;
  }
  if (plat === 'google_maps' || svc.includes('maps') || svc.includes('gmaps')) {
    return TaskCategory.GOOGLE_MAPS;
  }
  if (plat === 'google_search_ctr' || svc.includes('ctr')) {
    return TaskCategory.GOOGLE_CTR;
  }
  if (plat === 'whatsapp_channel' || svc.includes('whatsapp')) {
    return TaskCategory.WHATSAPP;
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
    case TaskCategory.PLAY_STORE_TESTER:
      return DailyLimitGroup.PLAY_STORE_PACK;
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

export function resolveTaskPlatform(task: Pick<EarningTask, 'platform' | 'serviceId' | 'category'>): string {
  if (task.platform && task.platform.trim()) {
    return task.platform.trim().toLowerCase();
  }
  const matched = findCampaignTypeByServiceId(task.serviceId);
  if (matched) {
    return mapPlatformGroupToApiString(matched.platformGroup);
  }
  switch (task.category) {
    case TaskCategory.YOUTUBE_VIDEO:
    case TaskCategory.YOUTUBE_SUBSCRIBE:
      return 'youtube';
    case TaskCategory.TIKTOK:
      return 'tiktok';
    case TaskCategory.INSTAGRAM:
      return 'instagram';
    case TaskCategory.FACEBOOK:
      return 'facebook';
    case TaskCategory.PLAY_STORE_TESTER:
      return 'play_store_testing';
    case TaskCategory.APP_DOWNLOAD:
      return 'app_downloads';
    case TaskCategory.GOOGLE_MAPS:
      return 'google_maps';
    case TaskCategory.GOOGLE_CTR:
      return 'google_search_ctr';
    case TaskCategory.WHATSAPP:
      return 'whatsapp_channel';
    default:
      return 'youtube';
  }
}

export function resolveTaskMetric(task: Pick<EarningTask, 'metric' | 'serviceId' | 'category'>): string {
  if (task.metric && task.metric.trim()) {
    return task.metric.trim();
  }
  const matched = findCampaignTypeByServiceId(task.serviceId);
  if (matched?.unitLabel) {
    return matched.unitLabel;
  }
  const svc = (task.serviceId || '').toLowerCase();
  if (svc.includes('sub')) return 'Subscribers';
  if (svc.includes('follow')) return 'Followers';
  if (svc.includes('ctr')) return 'Clicks';
  if (svc.includes('review')) return 'Reviews';
  if (svc.includes('tester') || svc.includes('play-store')) return 'Testers';
  if (svc.includes('install')) return 'Installs';
  if (task.category === TaskCategory.YOUTUBE_SUBSCRIBE) return 'Subscribers';
  if (task.category === TaskCategory.WHATSAPP) return 'Follows';
  if (task.category === TaskCategory.PLAY_STORE_TESTER) return 'Testers';
  if (task.category === TaskCategory.GOOGLE_MAPS) return 'Reviews';
  if (task.category === TaskCategory.GOOGLE_CTR) return 'Clicks';
  if (task.category === TaskCategory.APP_DOWNLOAD) return 'Installs';
  return 'Views';
}

function mapPaymentMethod(str: string): PaymentMethod {
  const lower = str.toLowerCase();
  if (lower.includes('jazz')) return PaymentMethod.JAZZCASH;
  if (lower.includes('sada')) return PaymentMethod.SADAPAY;
  if (lower.includes('naya')) return PaymentMethod.NAYAPAY;
  if (lower.includes('islami')) return PaymentMethod.BANK_ISLAMI;
  if (lower.includes('alfalah')) return PaymentMethod.BANK_ALFALAH;
  if (
    lower.includes('bank') ||
    lower.includes('meezan') ||
    lower.includes('hbl') ||
    lower.includes('ubl') ||
    lower.includes('mcb') ||
    lower.includes('allied') ||
    lower.includes('askari') ||
    lower.includes('faysal') ||
    lower.includes('nbp') ||
    lower.includes('bop') ||
    lower.includes('soneri') ||
    lower.includes('habib') ||
    lower.includes('standard')
  ) {
    return PaymentMethod.PAKISTANI_BANK;
  }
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
  const rawPaymentMethod = safeStr(dto.paymentMethod);
  return {
    id: safeStr(dto.id, `pay_${nowMillis}`),
    amountPkr: safeNum(dto.amountPKR, 0),
    method: mapPaymentMethod(rawPaymentMethod),
    bankName: rawPaymentMethod || null,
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
    bankName: fp.paymentMethod || null,
    accountNumber: fp.accountNumber,
    accountTitle: fp.accountTitle,
    requestedTimestampMillis: createdMs,
    status,
    remainingSeconds: remaining,
    userNotice: fp.userNotice ?? null,
  };
}

export type EarnDashboardSection = 'EARN' | 'PROMOTE' | 'TEAM' | 'WALLET_SUPPORT';

export function useEarnDashboard(params: {
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  deviceId: string;
  isFirebaseUser: boolean;
  activeSection?: EarnDashboardSection;
}) {
  const {
    userId,
    userName,
    userEmail,
    deviceId,
    isFirebaseUser,
    activeSection = 'EARN',
  } = params;

  const [tasks, setTasks] = useState<EarningTask[]>(INITIAL_TASKS);
  const [activeBannerAds, setActiveBannerAds] = useState<SponsoredBannerAd[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<TaskCategory>(TaskCategory.ALL);
  const [walletState, setWalletState] = useState<UserWalletState>(() =>
    buildDefaultWalletState(Boolean(userId), userId)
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
  const fetchedFeedUidRef = useRef<string | null>(null);
  const fetchedSubmissionsUidRef = useRef<string | null>(null);
  const fetchedReferralsUidRef = useRef<string | null>(null);
  const fetchedPayoutsUidRef = useRef<string | null>(null);
  const pricingPlansRef = useRef<adminApi.PricingPlanDto[]>([]);
  const hasLiveFirestoreRatesRef = useRef(false);
  const walletRef = useRef(walletState);
  walletRef.current = walletState;
  const userNameRef = useRef(userName);
  userNameRef.current = userName;
  const userEmailRef = useRef(userEmail);
  userEmailRef.current = userEmail;

  // Reset per-account wallet & on-demand fetch caches when userId changes
  useEffect(() => {
    submittedTaskIdsRef.current.clear();
    submittedImageHashesRef.current.clear();
    hasFirestoreFeedRef.current = false;
    fetchedFeedUidRef.current = null;
    fetchedSubmissionsUidRef.current = null;
    fetchedReferralsUidRef.current = null;
    fetchedPayoutsUidRef.current = null;
    setWalletState(buildDefaultWalletState(Boolean(userId), userId));
    setTasks(INITIAL_TASKS);
    setActiveBannerAds([]);
  }, [userId]);

  const syncLimitsFromPricingPlans = useCallback((plans: adminApi.PricingPlanDto[]) => {
    if (!plans.length) return;
    pricingPlansRef.current = plans;
    const base = walletRef.current;
    const updatedMax = { ...base.dailyLimitMaxMap };
    const updatedReward = { ...base.dailyRewardMap };
    const primaryAssigned = new Set<DailyLimitGroup>();
    const ordered = [...plans].sort(
      (a, b) => Number(isPrimaryGroupPlan(a.id)) - Number(isPrimaryGroupPlan(b.id))
    );

    ordered.forEach((plan) => {
      const group = mapSingleTaskPlanToGroup(plan.id);
      if (!group) return;
      const primary = isPrimaryGroupPlan(plan.id);
      if (primaryAssigned.has(group) && !primary) return;
      const liveLimit = plan.dailyLimitPerUser ?? plan.dailyLimit ?? 0;
      if (liveLimit > 0) updatedMax[group] = liveLimit;
      updatedReward[group] = calculateEarnerTaskRewardPKR({
        ratePerActionPKR: plan.ratePerActionPKR,
        userSharePKR: plan.userSharePKR,
        fallbackGroupRewardPKR: updatedReward[group],
      });
      if (primary) primaryAssigned.add(group);
    });

    setWalletState((current) => ({
      ...current,
      dailyLimitMaxMap: updatedMax,
      dailyRewardMap: updatedReward,
    }));

    setTasks((prevTasks) =>
      prevTasks.map((t) => {
        const matchedPlan = plans.find((p) => p.id.toLowerCase() === t.serviceId.toLowerCase());
        const matchedType = findCampaignTypeByServiceId(t.serviceId);
        const maxPerDay = updatedMax[t.dailyLimitGroup];
        const share = updatedReward[t.dailyLimitGroup];
        const nextReward = t.id.startsWith('campaign_')
          ? calculateEarnerTaskRewardPKR({
              ratePerActionPKR: matchedPlan?.ratePerActionPKR ?? matchedType?.basePricePkr,
              userSharePKR: matchedPlan?.userSharePKR,
              userRewardPKR: matchedPlan ? undefined : t.rewardPkr,
              fallbackGroupRewardPKR: share,
            })
          : share > 0
            ? share
            : t.rewardPkr;
        const maxEarn = roundPkr(maxPerDay * nextReward);
        return {
          ...t,
          rewardPkr: nextReward,
          payoutBreakdownNote: `50% Share • Max ${maxPerDay}/day (Rs. ${Math.round(maxEarn)} max)`,
        };
      })
    );
  }, []);

  const applyActiveFeedCampaigns = useCallback((feedItems: fsService.FsActiveFeedCampaign[]) => {
    hasFirestoreFeedRef.current = true;
    const w = walletRef.current;
    const activeItems = feedItems
      .filter((i) => i.status.toLowerCase() === 'active' && !i.autoHidden)
      .sort((a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign));

    const bannerAds: SponsoredBannerAd[] = activeItems
      .filter(
        (i) =>
          i.serviceId.toLowerCase() === 'static-banner-ad-7d' ||
          i.platform.toLowerCase() === 'banner_ads'
      )
      .map((item) => ({
        id: item.id,
        title: item.title || 'Featured Brand Promotion',
        sponsorName: item.channelOrAppName || `Boss Sponsor #${item.id}`,
        targetUrl: item.targetUrl,
        isBoostedCampaign: item.isBoostedCampaign,
      }));
    setActiveBannerAds(bannerAds);

    const mappedTasks: EarningTask[] = activeItems
      .filter(
        (i) =>
          i.serviceId.toLowerCase() !== 'static-banner-ad-7d' &&
          i.platform.toLowerCase() !== 'banner_ads'
      )
      .map((item) => {
        const category = resolveTaskCategory(item.serviceId, item.platform);
        const limitGroup = mapServiceToLimitGroup(item.serviceId, category);
        const planDto = pricingPlansRef.current.find(
          (p) => p.id.toLowerCase() === (item.serviceId || '').toLowerCase()
        );
        const matchedType = findCampaignTypeByServiceId(item.serviceId);
        const reward = calculateEarnerTaskRewardPKR({
          ratePerActionPKR: planDto?.ratePerActionPKR ?? matchedType?.basePricePkr,
          userSharePKR: planDto?.userSharePKR,
          userRewardPKR: item.userRewardPKR,
          fallbackGroupRewardPKR: w.dailyRewardMap[limitGroup],
        });
        const maxPerDay = w.dailyLimitMaxMap[limitGroup];
        const maxEarn = roundPkr(maxPerDay * reward);
        const isGift =
          item.isGiftCampaign ||
          item.paymentMethod.toLowerCase() === 'admin free gift' ||
          item.chargedAmountPKR === 0;
        const urls = normalizeTargetUrlsList(item.targetUrls, item.targetUrl);
        const selectedUrl = pickRandomTargetUrl(urls, item.targetUrl);
        const isVideoSvc =
          category === TaskCategory.YOUTUBE_VIDEO ||
          supportsMultipleVideoLinks(item.serviceId);
        return {
          id: `campaign_${item.id}`,
          title: item.title || `Live Campaign: ${selectedUrl.slice(0, 28)}...`,
          description: `Live Client Campaign (${item.currentProgress}/${item.targetQuantity}): Complete action honestly & attach original proof.`,
          category,
          dailyLimitGroup: limitGroup,
          rewardPkr: reward,
          sponsorName: item.channelOrAppName || `Boss Client #${item.id}`,
          targetUrl: selectedUrl,
          targetUrls: urls.length > 0 ? urls : undefined,
          serviceId: item.serviceId || 'yt-views-60s',
          packageName:
            category === TaskCategory.APP_DOWNLOAD || category === TaskCategory.PLAY_STORE_TESTER
              ? 'com.google.android.youtube'
              : null,
          isCompleted: submittedTaskIdsRef.current.has(`campaign_${item.id}`),
          isPendingVerification: false,
          isBoostedCampaign: item.isBoostedCampaign,
          isGiftCampaign: isGift,
          durationSeconds:
            item.serviceId?.toLowerCase() === 'yt-views-120s'
              ? 120
              : item.serviceId?.toLowerCase() === 'yt-views-60s' || category === TaskCategory.FACEBOOK
                ? 60
                : 30,
          isVideoTask: isVideoSvc,
          isFollowOrSubscribeTask:
            category === TaskCategory.YOUTUBE_SUBSCRIBE ||
            category === TaskCategory.WHATSAPP ||
            (item.serviceId || '').toLowerCase().includes('follow') ||
            (item.serviceId || '').toLowerCase().includes('sub'),
          platform: item.platform || undefined,
          metric: matchedType?.unitLabel,
          payoutBreakdownNote: `50% Share • Max ${maxPerDay}/day (Rs. ${Math.round(maxEarn)} max)`,
        };
      });

    setTasks((current) => {
      const nonCampaigns = current.filter((t) => !t.id.startsWith('campaign_'));
      return [...mappedTasks, ...nonCampaigns].sort(
        (a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign)
      );
    });
  }, []);

  const applyTaskSubmissions = useCallback((subs: Record<string, unknown>[]) => {
    const statusByTaskId = new Map<string, 'completed' | 'pending'>();
    subs.forEach((raw) => {
      const cId = safeStr(raw.campaignId);
      const tId = safeStr(raw.taskId) || (cId ? `campaign_${cId}` : '');
      const hash = safeStr(raw.imageHash).toLowerCase();
      if (hash) submittedImageHashesRef.current.add(hash);
      const st = safeStr(raw.status).toUpperCase();
      if (tId && (st === 'PENDING_VERIFICATION' || st === 'APPROVED')) {
        submittedTaskIdsRef.current.add(tId);
        if (cId) submittedTaskIdsRef.current.add(`campaign_${cId}`);
        statusByTaskId.set(tId, st === 'APPROVED' ? 'completed' : 'pending');
        if (cId) {
          statusByTaskId.set(`campaign_${cId}`, st === 'APPROVED' ? 'completed' : 'pending');
        }
      }
    });
    if (statusByTaskId.size > 0) {
      setTasks((prev) =>
        prev.map((t) => {
          const match = statusByTaskId.get(t.id);
          if (!match) return t;
          return match === 'completed'
            ? { ...t, isCompleted: true, isPendingVerification: false }
            : { ...t, isPendingVerification: true };
        })
      );
    }
  }, []);

  const refreshEarnFeedAndSubmissions = useCallback(
    async (force = false) => {
      if (!isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
        return;
      }
      const needFeed = force || fetchedFeedUidRef.current !== userId;
      const needSubs = force || fetchedSubmissionsUidRef.current !== userId;
      if (!needFeed && !needSubs) return;

      if (needFeed) fetchedFeedUidRef.current = userId;
      if (needSubs) fetchedSubmissionsUidRef.current = userId;

      const [feedItems, subs] = await Promise.all([
        needFeed ? fsService.fetchActiveFeedCampaignsOnce() : Promise.resolve(null),
        needSubs ? fsService.fetchUserTaskSubmissionsOnce(userId) : Promise.resolve(null),
      ]);

      if (feedItems) applyActiveFeedCampaigns(feedItems);
      if (subs) applyTaskSubmissions(subs);
    },
    [isFirebaseUser, userId, applyActiveFeedCampaigns, applyTaskSubmissions]
  );

  const refreshUserReferrals = useCallback(
    async (force = false) => {
      if (!isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
        return;
      }
      if (!force && fetchedReferralsUidRef.current === userId) return;
      fetchedReferralsUidRef.current = userId;
      const fsReferrals = await fsService.fetchUserReferralsOnce(userId);
      const mappedFriends: ReferralMember[] = fsReferrals.map((r) => ({
        id: r.id,
        name: r.refereeName || 'Boss Member',
        status: r.status,
        isActive: r.isActive,
        referralBonusEarnedPKR: r.referralBonusEarnedPKR,
        approvedTasksCount: r.approvedTasksCount,
        joinedAtMillis: r.createdAt ? r.createdAt.toDate().getTime() : Date.now(),
      }));
      const qualifiedCount = mappedFriends.filter(
        (m) => m.status === 'qualified' || m.approvedTasksCount >= 10
      ).length;
      setWalletState((current) => ({
        ...current,
        referralStatus: {
          ...current.referralStatus,
          totalInvited: Math.max(current.referralStatus.totalInvited, mappedFriends.length),
          qualifiedReferees: Math.max(current.referralStatus.qualifiedReferees, qualifiedCount),
          invitedFriends: mappedFriends,
        },
      }));
    },
    [isFirebaseUser, userId]
  );

  const refreshUserPayouts = useCallback(
    async (force = false) => {
      if (!isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
        return;
      }
      if (!force && fetchedPayoutsUidRef.current === userId) return;
      fetchedPayoutsUidRef.current = userId;
      const fsPayouts = await fsService.fetchUserPayoutsOnce(userId);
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
    },
    [isFirebaseUser, userId]
  );

  // Live Firestore pricing & rate sync across ALL auth modes (APK, EXE, Web)
  useEffect(() => {
    return fsService.observePricingCatalog((fsPlans, meta) => {
      if (meta?.source === 'firestore') {
        hasLiveFirestoreRatesRef.current = true;
      }
      const active = fsPlans.filter((p) => p.isActive);
      if (active.length) {
        syncLimitsFromPricingPlans(active);
      }
    });
  }, [syncLimitsFromPricingPlans]);

  // Smart Firebase Sync:
  // - Lightweight visibility+idle-aware onSnapshot ONLY for userAccounts/{uid} & userWallets/{uid}
  useEffect(() => {
    if (!isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
      return;
    }
    const unsubs: (() => void)[] = [];

    void fsService.ensureUserWalletInitialized({
      deviceId,
      userName: userNameRef.current || 'Boss Earner',
      userEmail: userEmailRef.current || '',
      referredByCode: storage.getPendingReferralCode(),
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
        const isNewDay =
          Boolean(fsWallet.todayLastActiveDate) && fsWallet.todayLastActiveDate !== todayDate;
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
        setWalletState((current) => {
          const unlocked =
            current.hasPurchasedMin200Package || fsWallet.hasPurchasedMin200Package === true;
          return {
            ...current,
            balancePkr: fsWallet.balancePKR,
            pendingEarningsPkr: fsWallet.pendingEarningsPKR,
            totalLifetimeEarnedPkr: fsWallet.totalEarnedPKR,
            completedTasksCount: fsWallet.approvedTasksCount,
            hasPurchasedMin200Package: unlocked,
            isDepositVerified: unlocked,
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
              totalInvited: fsWallet.totalReferralsCount,
              qualifiedReferees: fsWallet.activeReferees,
              joiningBonusUnlockedPkr: fsWallet.referralBonusEarnedPKR,
              lifetimeCommissionPkr: fsWallet.referralCommissionPKR,
            },
          };
        });
      })
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [userId, deviceId, isFirebaseUser, syncLimitsFromPricingPlans]);

  // On-demand section hydration: fetch heavy lists only when user opens that tab/section
  useEffect(() => {
    if (!isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
      return;
    }
    if (activeSection === 'EARN') {
      void refreshEarnFeedAndSubmissions(false);
    } else if (activeSection === 'TEAM') {
      void refreshUserReferrals(false);
    } else if (activeSection === 'WALLET_SUPPORT') {
      void refreshUserPayouts(false);
    }
  }, [
    activeSection,
    isFirebaseUser,
    userId,
    refreshEarnFeedAndSubmissions,
    refreshUserReferrals,
    refreshUserPayouts,
  ]);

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
      if (plans.length && !hasLiveFirestoreRatesRef.current) {
        syncLimitsFromPricingPlans(plans);
        fsService.savePricingCacheToStorage(
          plans.map((p) => ({
            id: p.id,
            platform: p.platform || 'youtube',
            name: p.name || p.id,
            unit: p.unit || '',
            unitMultiplier: p.unitMultiplier,
            ratePerActionPKR: p.ratePerActionPKR ?? p.basePricePKR ?? 0,
            basePricePKR: p.basePricePKR ?? p.ratePerActionPKR ?? 0,
            taxAmountPKR: p.taxAmountPKR ?? 0,
            taxPercent: p.taxPercent,
            totalClientPricePKR: p.totalClientPricePKR ?? p.totalPricePKR ?? 0,
            minQuantity: p.minQuantity ?? 100,
            maxQuantity: p.maxQuantity ?? 100000,
            dailyLimit: p.dailyLimit ?? 0,
            dailyLimitPerUser: p.dailyLimitPerUser,
            userSharePKR: p.userSharePKR ?? 0,
            isActive: true,
          }))
        );
      }
      if (liveCampaigns.length && !hasFirestoreFeedRef.current) {
        const w = walletRef.current;
        const bannerAds: SponsoredBannerAd[] = liveCampaigns
          .filter(
            (c) =>
              safeStr(c.serviceId).toLowerCase() === 'static-banner-ad-7d' ||
              safeStr(c.platform).toLowerCase() === 'banner_ads'
          )
          .map((c) => {
            const cid = safeStr(c.id, `ban_${Math.random().toString(36).slice(2, 8)}`);
            return {
              id: cid,
              title: safeStr(c.title, 'Featured Brand Promotion'),
              sponsorName: safeStr(c.channelOrAppName, `Boss Sponsor #${cid}`),
              targetUrl: safeStr(c.targetUrl),
              isBoostedCampaign: Boolean(c.isBoostedCampaign),
            };
          });
        setActiveBannerAds(bannerAds);

        const mappedTasks: EarningTask[] = liveCampaigns
          .filter(
            (c) =>
              safeStr(c.serviceId).toLowerCase() !== 'static-banner-ad-7d' &&
              safeStr(c.platform).toLowerCase() !== 'banner_ads'
          )
          .map((c) => {
            const cid = safeStr(c.id, `cmp_${Math.random().toString(36).slice(2, 8)}`);
            const svcId = safeStr(c.serviceId, 'yt-views-60s');
            const plat = safeStr(c.platform);
            const targetUrl = safeStr(c.targetUrl);
            const category = resolveTaskCategory(svcId, plat);
            const limitGroup = mapServiceToLimitGroup(svcId, category);
            const planDto = pricingPlansRef.current.find(
              (p) => p.id.toLowerCase() === svcId.toLowerCase()
            );
            const matchedType = findCampaignTypeByServiceId(svcId);
            const apiReward = safeNum(c.userRewardPKR, 0);
            const reward = calculateEarnerTaskRewardPKR({
              ratePerActionPKR: planDto?.ratePerActionPKR ?? matchedType?.basePricePkr,
              userSharePKR: planDto?.userSharePKR,
              userRewardPKR: apiReward,
              fallbackGroupRewardPKR: w.dailyRewardMap[limitGroup],
            });
            const maxPerDay = w.dailyLimitMaxMap[limitGroup];
            const maxEarn = roundPkr(maxPerDay * reward);
            const payMethod = safeStr(c.paymentMethod);
            const isGift =
              Boolean(c.isGiftCampaign) ||
              payMethod.toLowerCase() === 'admin free gift' ||
              c.chargedAmountPKR === 0;
            const titleStr = safeStr(c.title);
            const serviceNameStr = safeStr(c.serviceName, 'Live Campaign');
            const channelStr = safeStr(c.channelOrAppName);
            const urls = normalizeTargetUrlsList(
              Array.isArray(c.targetUrls) ? c.targetUrls : undefined,
              targetUrl
            );
            const selectedUrl = pickRandomTargetUrl(urls, targetUrl);
            const isVideoSvc =
              category === TaskCategory.YOUTUBE_VIDEO || supportsMultipleVideoLinks(svcId);
            return {
              id: `campaign_${cid}`,
              title: titleStr || `${serviceNameStr}: ${selectedUrl.slice(0, 28)}...`,
              description: 'Live Client Campaign: Complete action honestly & attach original proof.',
              category,
              dailyLimitGroup: limitGroup,
              rewardPkr: reward,
              sponsorName: channelStr || `Boss Client #${cid}`,
              targetUrl: selectedUrl,
              targetUrls: urls.length > 0 ? urls : undefined,
              serviceId: svcId,
              packageName:
                category === TaskCategory.APP_DOWNLOAD || category === TaskCategory.PLAY_STORE_TESTER
                  ? 'com.google.android.youtube'
                  : null,
              isCompleted: submittedTaskIdsRef.current.has(`campaign_${cid}`),
              isPendingVerification: false,
              isBoostedCampaign: Boolean(c.isBoostedCampaign),
              isGiftCampaign: isGift,
              durationSeconds:
                svcId.toLowerCase() === 'yt-views-120s'
                  ? 120
                  : svcId.toLowerCase() === 'yt-views-60s' || category === TaskCategory.FACEBOOK
                    ? 60
                    : 30,
              isVideoTask: isVideoSvc,
              isFollowOrSubscribeTask:
                category === TaskCategory.YOUTUBE_SUBSCRIBE || category === TaskCategory.WHATSAPP,
              platform: plat || undefined,
              metric: matchedType?.unitLabel,
              payoutBreakdownNote: `50% Share • Max ${maxPerDay}/day (Rs. ${Math.round(maxEarn)} max)`,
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
          isFirebaseUser ? Promise.resolve([]) : adminApi.fetchUserPayouts(targetUid),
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

          setWalletState((current) => {
            const unlocked = current.hasPurchasedMin200Package || Boolean(wDto?.hasPurchasedMin200Package);
            return {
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
              hasPurchasedMin200Package: unlocked,
              isDepositVerified: unlocked,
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
                  rDto?.totalInvited ?? wDto?.totalReferralsCount ?? wDto?.totalReferrals,
                  current.referralStatus.totalInvited
                ),
                qualifiedReferees: safeNum(
                  rDto?.qualifiedReferees ?? wDto?.activeReferees ?? wDto?.activeReferralsCount,
                  current.referralStatus.qualifiedReferees
                ),
                joiningBonusUnlockedPkr: safeNum(
                  rDto?.earnedBonusPKR ?? wDto?.referralBonusEarnedPKR ?? wDto?.referralBonusPKR,
                  current.referralStatus.joiningBonusUnlockedPkr
                ),
                lifetimeCommissionPkr: safeNum(
                  rDto?.earnedCommissionPKR ?? wDto?.referralCommissionPKR ?? wDto?.referralCommissionEarnedPKR,
                  current.referralStatus.lifetimeCommissionPkr
                ),
                lifetimeCommissionPercent: safeNum(rDto?.lifetimeCommissionPercent, 10),
                invitedFriends: (() => {
                  if (current.referralStatus.invitedFriends.length > 0) {
                    return current.referralStatus.invitedFriends;
                  }
                  const rawList = rDto?.invitedFriends || rDto?.referrals || rDto?.team;
                  if (!Array.isArray(rawList)) return current.referralStatus.invitedFriends;
                  return rawList.map((item, idx) => {
                    const st = safeStr(item.status, 'active').toLowerCase();
                    const status: ReferralMember['status'] =
                      st === 'qualified' ? 'qualified' : st === 'pending' ? 'pending' : 'active';
                    return {
                      id: safeStr(item.id || item.refereeUid || item.uid, `ref_${idx}`),
                      name: safeStr(item.refereeName || item.userName || item.name, 'Boss Member'),
                      status,
                      isActive: item.isActive !== false,
                      referralBonusEarnedPKR: safeNum(
                        item.referralBonusEarnedPKR ?? item.commissionEarnedPKR,
                        0
                      ),
                      approvedTasksCount: safeNum(item.approvedTasksCount, 0),
                      joinedAtMillis: Date.parse(safeStr(item.createdAt)) || Date.now(),
                    };
                  });
                })(),
              },
            };
          });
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
        if (nextSec <= 0) {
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
        }
        return {
          ...current,
          pendingWithdrawal: { ...pending, remainingSeconds: nextSec },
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
    const hasApprovedMin200Campaign = clientCampaigns.some((c) => {
      if (isAdminGiftCampaignDisplay(c)) return false;
      const isApproved = c.status === CampaignStatus.RUNNING || c.status === CampaignStatus.COMPLETED;
      const paidAmount = Math.max(c.chargedAmountPKR ?? 0, c.totalPricePkr);
      return isApproved && paidAmount >= MASTER_MIN_PACKAGE_UNLOCK_PKR;
    });

    if (hasApprovedMin200Campaign && !walletRef.current.hasPurchasedMin200Package) {
      setWalletState((current) =>
        current.hasPurchasedMin200Package
          ? current
          : {
              ...current,
              hasPurchasedMin200Package: true,
              isDepositVerified: true,
            }
      );
    }

    const w = walletRef.current;
    const runningCampaigns = clientCampaigns.filter((c) => c.status === CampaignStatus.RUNNING);

    const bannerAds: SponsoredBannerAd[] = runningCampaigns
      .filter((c) => c.type.serviceId.toLowerCase() === 'static-banner-ad-7d')
      .map((c) => ({
        id: c.id,
        title: c.type.title,
        sponsorName: c.senderAccountTitle || `Boss Sponsor #${c.id}`,
        targetUrl: c.targetUrl,
        isBoostedCampaign: c.isBoosted,
      }));
    if (bannerAds.length > 0) {
      setActiveBannerAds((prev) => {
        const seen = new Set(prev.map((b) => b.id));
        const merged = bannerAds.filter((b) => !seen.has(b.id));
        return merged.length > 0 ? [...merged, ...prev] : prev;
      });
    }

    const approvedTasks: EarningTask[] = runningCampaigns
      .filter((c) => c.type.serviceId.toLowerCase() !== 'static-banner-ad-7d')
      .map((c) => {
        const category = resolveTaskCategory(c.type.serviceId, c.type.platformGroup);
        const limitGroup = mapServiceToLimitGroup(c.type.serviceId, category);
        const planDto = pricingPlansRef.current.find(
          (p) => p.id.toLowerCase() === c.type.serviceId.toLowerCase()
        );
        const reward = calculateEarnerTaskRewardPKR({
          ratePerActionPKR: planDto?.ratePerActionPKR ?? c.type.basePricePkr,
          userSharePKR: planDto?.userSharePKR,
          fallbackGroupRewardPKR: w.dailyRewardMap[limitGroup],
        });
        const urls = normalizeTargetUrlsList(c.targetUrls, c.targetUrl);
        const selectedUrl = pickRandomTargetUrl(urls, c.targetUrl);
        return {
          id: `campaign_${c.id}`,
          title: `${c.type.title}: ${selectedUrl.slice(0, 28)}...`,
          description: 'Approved Advertiser Campaign: Open external link and complete action.',
          category,
          dailyLimitGroup: limitGroup,
          rewardPkr: reward,
          sponsorName: `Client Campaign #${c.id}`,
          targetUrl: selectedUrl,
          targetUrls: urls.length > 0 ? urls : undefined,
          serviceId: c.type.serviceId,
          packageName:
            category === TaskCategory.APP_DOWNLOAD || category === TaskCategory.PLAY_STORE_TESTER
              ? 'com.google.android.youtube'
              : null,
          isCompleted: submittedTaskIdsRef.current.has(`campaign_${c.id}`),
          isPendingVerification: false,
          isBoostedCampaign: c.isBoosted,
          isGiftCampaign: isAdminGiftCampaignDisplay(c),
          durationSeconds: c.type.serviceId === 'yt-views-120s' ? 120 : c.type.serviceId === 'yt-views-60s' || category === TaskCategory.FACEBOOK ? 60 : 30,
          isVideoTask:
            category === TaskCategory.YOUTUBE_VIDEO || supportsMultipleVideoLinks(c.type.serviceId),
          isFollowOrSubscribeTask:
            category === TaskCategory.YOUTUBE_SUBSCRIBE || category === TaskCategory.WHATSAPP,
          platform: mapPlatformGroupToApiString(c.type.platformGroup),
          metric: c.type.unitLabel,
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
      const chosenUrl = pickRandomTargetUrl(task.targetUrls, task.targetUrl);
      setActiveTask(chosenUrl ? { ...task, targetUrl: chosenUrl } : task);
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

      if (
        (task.category === TaskCategory.APP_DOWNLOAD || task.category === TaskCategory.PLAY_STORE_TESTER) &&
        !isInstalledOnDevice
      ) {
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

      if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
        const alreadyInCloud = await fsService.checkProofHashExists(resolvedHash);
        if (alreadyInCloud) {
          submittedImageHashesRef.current.add(resolvedHash);
          const err = 'Duplicate screenshot detected. Naya original proof attach karein';
          setVerificationError(err);
          setToastMessage(err);
          return false;
        }
      }

      const isCampaignTask = task.id.startsWith('campaign_');
      submittedTaskIdsRef.current.add(task.id);
      submittedImageHashesRef.current.add(resolvedHash);
      const proofData = options?.screenshotBase64 || 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
      const todayDate = currentPktDateString();

      if (isCampaignTask) {
        const campaignId = task.id.replace(/^campaign_/, '');
        let firestoreSucceeded = false;

        const campaignPlatform = resolveTaskPlatform(task);
        const campaignMetric = resolveTaskMetric(task);

        if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
          try {
            await fsService.submitTaskProofAtomic({
              campaignId,
              campaignTitle: task.title,
              platform: campaignPlatform,
              metric: campaignMetric,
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
          campaignTitle: task.title,
          platform: campaignPlatform,
          metric: campaignMetric,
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
          if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
            void refreshEarnFeedAndSubmissions(true);
          }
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
      const taskPlatform = resolveTaskPlatform(task);
      const taskMetric = resolveTaskMetric(task);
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
              campaignTitle: task.title,
              platform: taskPlatform,
              metric: taskMetric,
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
        campaignTitle: task.title,
        platform: taskPlatform,
        metric: taskMetric,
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
      if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
        void refreshEarnFeedAndSubmissions(true);
      }

      return true;
    },
    [
      userId,
      userName,
      userEmail,
      deviceId,
      isFirebaseUser,
      supportInfo,
      rolloverDailyLimitsIfNeeded,
      refreshEarnFeedAndSubmissions,
    ]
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
    if (!isWalletWithdrawUnlocked(state)) {
      setToastMessage(WITHDRAWAL_LOCK_NOTICE_UR);
      return;
    }
    if (state.balancePkr < MASTER_MIN_WITHDRAWAL_PKR) {
      setToastMessage(
        `Minimum withdrawal Rs. 100 PKR hai. Maujooda balance: Rs. ${state.balancePkr.toFixed(2)}`
      );
      return;
    }
    if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
      void refreshUserPayouts(true);
    }
    setShowWithdrawalDialog(true);
  }, [supportInfo, isFirebaseUser, userId, refreshUserPayouts]);

  const initiateWithdrawal = useCallback(
    async (
      amount: number,
      method: PaymentMethod,
      accountNumber: string,
      accountTitle: string,
      bankName?: string
    ) => {
      const cleanAccNum = accountNumber.trim();
      const cleanAccTitle = accountTitle.trim();
      const cleanBankName = bankName?.trim() || '';
      const state = walletRef.current;

      if (state.isSuspended) {
        setToastMessage(
          `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`
        );
        return;
      }
      if (!isWalletWithdrawUnlocked(state)) {
        setToastMessage(WITHDRAWAL_LOCK_NOTICE_UR);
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

      const methodLabel =
        method === PaymentMethod.PAKISTANI_BANK
          ? cleanBankName || 'Pakistani Bank'
          : method === PaymentMethod.SADAPAY
            ? 'SadaPay'
            : method === PaymentMethod.NAYAPAY
              ? 'NayaPay'
              : method === PaymentMethod.JAZZCASH
                ? 'JazzCash Wallet'
                : method === PaymentMethod.BANK_ISLAMI
                  ? 'Bank Islami'
                  : method === PaymentMethod.BANK_ALFALAH
                    ? 'Bank Alfalah'
                    : 'Easypaisa Wallet';

      const payoutId = `pay_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const req: WithdrawalRequest = {
        id: payoutId,
        amountPkr: amount,
        method,
        bankName: methodLabel,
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
          .then(() => {
            void refreshUserPayouts(true);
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
    [userId, userName, userEmail, isFirebaseUser, supportInfo, refreshUserPayouts]
  );

  return {
    tasks,
    activeBannerAds,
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
