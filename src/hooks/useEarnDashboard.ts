import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AuthType,
  calculateEarnerTaskRewardPKR,
  CampaignStatus,
  ClientCampaign,
  DAILY_LIMIT_GROUP_META,
  DailyLimitGroup,
  DEFAULT_PLATFORM_MAIN_SETTINGS,
  DEFAULT_SUPPORT_INFO,
  defaultUserShareForGroup,
  detectPlatformFromUrl,
  EarningTask,
  findCampaignTypeByServiceId,
  getDefaultWatchDurationSeconds,
  GoldenCardTier,
  isAdminGiftCampaignDisplay,
  PlatformMainSettings,
  isWalletWithdrawUnlocked,
  mapPlatformGroupToApiString,
  MASTER_MIN_PACKAGE_UNLOCK_PKR,
  MASTER_MIN_WITHDRAWAL_PKR,
  MASTER_UNFOLLOW_FINE_PKR,
  matchLivePricingPlan,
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
  WalletDeposit,
  WITHDRAWAL_LOCK_NOTICE_UR,
  WithdrawalRequest,
  WithdrawalStatus,
} from '../types/models';
import { currentPktDateString, roundPkr, safeNum, safeStr, sha256String } from '../utils/crypto';
import * as storage from '../utils/storage';
import {
  clearSessionDraft,
  loadSessionDraft,
  saveSessionDraft,
} from '../utils/draftPersistence';
import * as adminApi from '../services/adminApi';
import * as fsService from '../services/firestoreService';
import type { CanonicalUserAccount } from '../context/useAuth';
import { refreshSharedUserDocsFromServer } from '../utils/sharedDocSnapshot';
import { resolveEffectiveTaskCategory } from '../utils/autoCategory';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase';

export function isTaskEligibleForUser(
  task: EarningTask | null | undefined,
  currentUid?: string | null,
  currentEmail?: string | null,
  submittedSet?: Set<string>
): boolean {
  if (!task || !task.id || !task.targetUrl) return false;
  if (task.isCompleted || task.isPendingVerification) return false;
  if (submittedSet) {
    if (submittedSet.has(task.id)) return false;
    const isSplitPart = task.id.includes('_part_');
    if (!isSplitPart) {
      const bareTaskId = task.id.replace(/^campaign_/, '');
      if (bareTaskId && submittedSet.has(bareTaskId)) return false;
      if (task.campaignId) {
        if (submittedSet.has(task.campaignId)) return false;
        if (submittedSet.has(`campaign_${task.campaignId}`)) return false;
      }
    }
  }
  if (task.status && !['active', 'approved', 'live'].includes(task.status.toLowerCase())) return false;
  if (currentUid && task.creatorUid && task.creatorUid === currentUid) return false;
  if (
    currentEmail &&
    task.creatorEmail &&
    task.creatorEmail.toLowerCase() === currentEmail.trim().toLowerCase()
  ) {
    return false;
  }
  if (
    typeof task.targetQuantity === 'number' &&
    task.targetQuantity > 0 &&
    (task.completedCount || 0) >= task.targetQuantity
  ) {
    return false;
  }
  return true;
}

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
    isWithdrawLockedByAdmin: false,
    depositedBalancePKR: undefined,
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
      referredUsersCount: 0,
      referredBuyersCount: 0,
      goldenCardTier: undefined,
      goldenCardDiscountPct: 0,
      goldenCardShoppingLimitPKR: 0,
      goldenCardUsedShoppingPKR: 0,
    },
    unfollowPenaltyCount: 0,
    totalFinesDeductedPkr: 0,
    isSuspended: false,
    returnVoucherBalancePKR: 0,
    promo10kBonusClaimed: false,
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
    'trustpilot-reviews',
    'trustpilot-review',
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
    case 'trustpilot-reviews':
    case 'trustpilot-review':
    case 'tp-reviews':
    case 'trustpilot':
      return DailyLimitGroup.TRUSTPILOT_REVIEW;
    default:
      return null;
  }
}

export function resolveTaskCategory(
  serviceId?: string | null,
  platform?: string | null,
  targetUrl?: string | null,
  targetUrls?: readonly string[] | null
): TaskCategory {
  const matched = findCampaignTypeByServiceId(serviceId);
  const svc = (serviceId || '').toLowerCase();
  const plat = (platform || '').toLowerCase();

  // 1. Strict domain inspection from actual targetUrl / targetUrls so TikTok/IG/FB/etc. never leak into YouTube or other wrong tabs
  const urlPool: string[] = [];
  if (typeof targetUrl === 'string' && targetUrl.trim()) urlPool.push(targetUrl.trim());
  if (Array.isArray(targetUrls)) {
    targetUrls.forEach((u) => {
      if (typeof u === 'string' && u.trim()) urlPool.push(u.trim());
    });
  }
  for (const candidateUrl of urlPool) {
    const detected = detectPlatformFromUrl(candidateUrl);
    if (detected && detected.isExplicitDomain) {
      if (detected.platformGroup === ServicePlatformGroup.YOUTUBE) {
        if (svc.includes('sub') || matched?.id === 'YT_SUBSCRIBERS') {
          return TaskCategory.YOUTUBE_SUBSCRIBE;
        }
        return detected.taskCategory;
      }
      return detected.taskCategory;
    }
  }

  // 2. Fallback to explicit serviceId / platform metadata (including Google Search CTR generic domains)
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
  if (
    plat === 'trustpilot' ||
    svc.includes('trustpilot') ||
    svc.startsWith('tp-') ||
    matched?.platformGroup === ServicePlatformGroup.TRUSTPILOT
  ) {
    return TaskCategory.TRUSTPILOT;
  }
  if (urlPool.length > 0 && detectPlatformFromUrl(urlPool[0])) {
    return TaskCategory.GOOGLE_CTR;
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
    case TaskCategory.TRUSTPILOT:
      return DailyLimitGroup.TRUSTPILOT_REVIEW;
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
    case TaskCategory.TRUSTPILOT:
      return 'trustpilot';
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
  if (task.category === TaskCategory.GOOGLE_MAPS || task.category === TaskCategory.TRUSTPILOT) return 'Reviews';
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
  const s = (fp.status || '').toLowerCase().trim();
  const status =
    s === 'paid' || s === 'approved' || s === 'completed'
      ? WithdrawalStatus.APPROVED
      : s === 'rejected' || s === 'cancelled' || s === 'declined' || s === 'failed'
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
    rejectionReason: fp.rejectionReason ?? null,
  };
}

export type EarnDashboardSection = 'EARN' | 'PROMOTE' | 'TEAM' | 'WALLET' | 'WALLET_SUPPORT';

export function useEarnDashboard(params: {
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  deviceId: string;
  isFirebaseUser: boolean;
  canonicalBalancePkr?: number;
  canonicalAccount?: CanonicalUserAccount | null;
  activeSection?: EarnDashboardSection;
}) {
  const {
    userId,
    userName,
    userEmail,
    deviceId,
    isFirebaseUser,
    canonicalBalancePkr,
    canonicalAccount,
    activeSection = 'EARN',
  } = params;

  const [authReadyUid, setAuthReadyUid] = useState<string>(() => auth.currentUser?.uid || '');

  useEffect(() => {
    return onAuthStateChanged(auth, (fbUser) => {
      setAuthReadyUid(fbUser?.uid || '');
    });
  }, []);

  const accountDocBalRef = useRef<number>(0);
  const accountDocBalUpdatedMsRef = useRef<number>(0);
  const accountHasBalFieldRef = useRef<boolean>(false);
  const accountExplicitBalWriteRef = useRef<boolean>(false);
  const walletDocBalRef = useRef<number>(0);
  const walletDocBalUpdatedMsRef = useRef<number>(0);
  const walletHasBalFieldRef = useRef<boolean>(false);
  const walletExplicitBalWriteRef = useRef<boolean>(false);
  const hasAccountSnapRef = useRef<boolean>(false);
  const hasWalletSnapRef = useRef<boolean>(false);
  const canonicalBalanceRef = useRef<number>(
    typeof canonicalBalancePkr === 'number' ? canonicalBalancePkr : 0
  );
  const accountWithdrawFlagRef = useRef<boolean | undefined>(undefined);
  const accountUnlockUpdatedMsRef = useRef<number>(0);
  const walletWithdrawFlagRef = useRef<boolean | undefined>(undefined);
  const walletUnlockUpdatedMsRef = useRef<number>(0);
  const organicMin200CampaignRef = useRef<boolean>(false);
  const latestOrganicCampaignUnlockMsRef = useRef<number>(0);
  const organicMin200DepositRef = useRef<boolean>(false);
  const latestOrganicDepositUnlockMsRef = useRef<number>(0);
  const organicReferralUnlockRef = useRef<boolean>(false);
  const accountSuspendedRef = useRef<boolean>(false);
  const walletSuspendedRef = useRef<boolean>(false);
  const canonicalWithdrawFlagRef = useRef<boolean | undefined>(undefined);
  const canonicalUnlockUpdatedMsRef = useRef<number>(0);
  const accountFreeMonRef = useRef<{ enabled?: boolean; limit?: number; ts: number }>({ ts: 0 });
  const walletFreeMonRef = useRef<{ enabled?: boolean; limit?: number; ts: number }>({ ts: 0 });
  const canonicalFreeMonRef = useRef<{ enabled?: boolean; limit?: number; ts: number }>({ ts: 0 });
  const accountGoldenRef = useRef<{
    tier?: GoldenCardTier;
    pct?: number;
    limit?: number;
    used?: number;
    active?: boolean;
    expiresAtMs?: number;
    validFromMs?: number;
    status?: string;
    expired?: boolean;
    ts: number;
  }>({ ts: 0 });
  const walletGoldenRef = useRef<{
    tier?: GoldenCardTier;
    pct?: number;
    limit?: number;
    used?: number;
    active?: boolean;
    expiresAtMs?: number;
    validFromMs?: number;
    status?: string;
    expired?: boolean;
    ts: number;
  }>({ ts: 0 });
  const canonicalGoldenRef = useRef<{
    tier?: GoldenCardTier;
    pct?: number;
    limit?: number;
    used?: number;
    active?: boolean;
    expiresAtMs?: number;
    validFromMs?: number;
    status?: string;
    expired?: boolean;
    ts: number;
  }>({ ts: 0 });
  const liveTaskPendingRef = useRef<{ known: boolean; count: number; sumPKR: number }>({
    known: false,
    count: 0,
    sumPKR: 0,
  });

  const computeLiveFreeMonetization = useCallback((): { enabled: boolean; limit?: number } => {
    const candidates = [accountFreeMonRef.current, walletFreeMonRef.current, canonicalFreeMonRef.current];
    const withFlag = candidates.filter((c) => c.enabled !== undefined);
    let enabled = false;
    if (withFlag.length > 0) {
      let best = withFlag[0];
      for (const cur of withFlag.slice(1)) {
        if (cur.ts > best.ts + 800) {
          best = cur;
        } else if (Math.abs(cur.ts - best.ts) <= 800 && cur.enabled === false) {
          best = cur;
        }
      }
      enabled = best.enabled === true;
    }
    const withLimit = candidates.filter((c) => c.limit !== undefined);
    let limit: number | undefined = undefined;
    if (withLimit.length > 0) {
      let bestLim = withLimit[0];
      for (const cur of withLimit.slice(1)) {
        if (cur.ts >= bestLim.ts) {
          bestLim = cur;
        }
      }
      limit = bestLim.limit;
    }
    return { enabled, limit };
  }, []);

  const computeLiveGoldenCardFields = useCallback(() => {
    const a = accountGoldenRef.current;
    const w = walletGoldenRef.current;
    const c = canonicalGoldenRef.current;
    const candidates = [w, a, c].filter(
      (item) =>
        item.tier !== undefined ||
        item.pct !== undefined ||
        item.limit !== undefined ||
        item.active !== undefined ||
        item.expiresAtMs !== undefined ||
        item.status !== undefined ||
        item.expired !== undefined
    );
    let chosen: typeof a = { ts: 0 };
    if (candidates.length > 0) {
      chosen = candidates[0];
      for (const cur of candidates.slice(1)) {
        if (cur.ts > chosen.ts + 800) {
          chosen = cur;
        } else if (Math.abs(cur.ts - chosen.ts) <= 800) {
          const curDeactivated = cur.active === false || cur.tier === 'NONE' || cur.expired === true || cur.status === 'expired';
          const chosenDeactivated = chosen.active === false || chosen.tier === 'NONE' || chosen.expired === true || chosen.status === 'expired';
          if (curDeactivated && !chosenDeactivated) {
            chosen = cur;
          } else if (cur.ts > chosen.ts && curDeactivated === chosenDeactivated) {
            chosen = cur;
          }
        }
      }
    }
    const maxExpiry = Math.max(0, chosen.expiresAtMs ?? 0, ...candidates.map((item) => item.expiresAtMs ?? 0));
    const maxValidFrom = Math.max(0, chosen.validFromMs ?? 0, ...candidates.map((item) => item.validFromMs ?? 0));
    return {
      goldenCardTier: chosen.tier,
      goldenCardDiscountPct: chosen.pct ?? 0,
      goldenCardShoppingLimitPKR: chosen.limit ?? 0,
      goldenCardUsedShoppingPKR: Math.max(a.used ?? 0, w.used ?? 0, c.used ?? 0, chosen.used ?? 0),
      goldenCardActive: chosen.active,
      goldenCardExpiresAtMs: chosen.expiresAtMs ?? (maxExpiry > 0 ? maxExpiry : undefined),
      goldenCardValidFromMs: chosen.validFromMs ?? (maxValidFrom > 0 ? maxValidFrom : undefined),
      goldenCardStatus: chosen.status,
      goldenCardExpired: chosen.expired,
    };
  }, []);

  const computeLiveBalancePkr = useCallback((): number => {
    const hasAcc = hasAccountSnapRef.current && accountHasBalFieldRef.current;
    const hasWal = hasWalletSnapRef.current && walletHasBalFieldRef.current;
    const aBal = Math.max(0, accountDocBalRef.current);
    const wBal = Math.max(0, walletDocBalRef.current);
    const cBal = Math.max(0, canonicalBalanceRef.current);

    if (hasAcc && hasWal) {
      const aTs = accountDocBalUpdatedMsRef.current;
      const wTs = walletDocBalUpdatedMsRef.current;
      if (aTs > wTs + 800) {
        if (aBal === 0 && wBal > 0 && !accountExplicitBalWriteRef.current) return wBal;
        if (aBal === 0 && wBal === 0 && cBal > 0 && !accountExplicitBalWriteRef.current && !walletExplicitBalWriteRef.current) {
          return cBal;
        }
        return aBal;
      }
      if (wTs > aTs + 800) {
        if (wBal === 0 && aBal > 0 && !walletExplicitBalWriteRef.current) return aBal;
        if (wBal === 0 && aBal === 0 && cBal > 0 && !accountExplicitBalWriteRef.current && !walletExplicitBalWriteRef.current) {
          return cBal;
        }
        return wBal;
      }
      const maxDoc = Math.max(0, aBal, wBal);
      if (maxDoc === 0 && cBal > 0 && !accountExplicitBalWriteRef.current && !walletExplicitBalWriteRef.current) {
        return cBal;
      }
      return maxDoc;
    }

    if (hasAcc) {
      if (aBal === 0 && !accountExplicitBalWriteRef.current && cBal > 0) return cBal;
      return aBal;
    }
    if (hasWal) {
      if (wBal === 0 && !walletExplicitBalWriteRef.current && cBal > 0) return cBal;
      return wBal;
    }

    return Math.max(0, accountDocBalRef.current, walletDocBalRef.current, cBal);
  }, []);

  const computeLiveWithdrawState = useCallback((): { unlocked: boolean; lockedByAdmin: boolean } => {
    const entries: Array<{ flag: boolean; ts: number }> = [];
    if (accountWithdrawFlagRef.current !== undefined) {
      entries.push({ flag: accountWithdrawFlagRef.current, ts: accountUnlockUpdatedMsRef.current });
    }
    if (walletWithdrawFlagRef.current !== undefined) {
      entries.push({ flag: walletWithdrawFlagRef.current, ts: walletUnlockUpdatedMsRef.current });
    }
    if (canonicalWithdrawFlagRef.current !== undefined) {
      entries.push({ flag: canonicalWithdrawFlagRef.current, ts: canonicalUnlockUpdatedMsRef.current });
    }

    let adminFlag: boolean | undefined = undefined;
    let adminFlagMs = 0;

    if (entries.length > 0) {
      let best = entries[0];
      for (const cur of entries.slice(1)) {
        if (cur.ts > best.ts + 800) {
          best = cur;
        } else if (Math.abs(cur.ts - best.ts) <= 800 && cur.flag === false) {
          // On conflict with equal/unknown timestamps, honor explicit Admin lock (false)
          best = cur;
        }
      }
      adminFlag = best.flag;
      adminFlagMs = best.ts;
    }

    if (adminFlag === true) {
      return { unlocked: true, lockedByAdmin: false };
    }

    if (adminFlag === false) {
      // STRICTLY WITHDRAW LOCKED unless user earns a FRESH qualification AFTER the lock timestamp
      const freshCampaignAfterLock =
        adminFlagMs > 0 && latestOrganicCampaignUnlockMsRef.current > adminFlagMs;
      const freshDepositAfterLock =
        adminFlagMs > 0 && latestOrganicDepositUnlockMsRef.current > adminFlagMs;
      if (freshCampaignAfterLock || freshDepositAfterLock) {
        return { unlocked: true, lockedByAdmin: false };
      }
      return { unlocked: false, lockedByAdmin: true };
    }

    const organicUnlocked =
      organicMin200CampaignRef.current ||
      organicMin200DepositRef.current ||
      organicReferralUnlockRef.current;
    return { unlocked: organicUnlocked, lockedByAdmin: false };
  }, []);

  const computeLiveWithdrawUnlocked = useCallback((): boolean => {
    return computeLiveWithdrawState().unlocked;
  }, [computeLiveWithdrawState]);

  const [tasks, setTasks] = useState<EarningTask[]>([]);
  const [activeBannerAds, setActiveBannerAds] = useState<SponsoredBannerAd[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<TaskCategory>(TaskCategory.ALL);
  const [autoPlayNext, setAutoPlayNext] = useState<boolean>(true);
  const [walletState, setWalletState] = useState<UserWalletState>(() => {
    const base = buildDefaultWalletState(Boolean(userId), userId);
    if (typeof canonicalBalancePkr === 'number' && canonicalBalancePkr > 0) {
      base.balancePkr = canonicalBalancePkr;
    }
    return base;
  });
  const [isLiveWalletLoading, setIsLiveWalletLoading] = useState<boolean>(
    () => Boolean(userId) && isFirebaseUser && fsService.isNetworkOnline()
  );

  const canonicalBalancePropRef = useRef<number | undefined>(canonicalBalancePkr);
  canonicalBalancePropRef.current = canonicalBalancePkr;

  useEffect(() => {
    accountDocBalRef.current = 0;
    accountDocBalUpdatedMsRef.current = 0;
    accountHasBalFieldRef.current = false;
    accountExplicitBalWriteRef.current = false;
    walletDocBalRef.current = 0;
    walletDocBalUpdatedMsRef.current = 0;
    walletHasBalFieldRef.current = false;
    walletExplicitBalWriteRef.current = false;
    hasAccountSnapRef.current = false;
    hasWalletSnapRef.current = false;
    accountWithdrawFlagRef.current = undefined;
    accountUnlockUpdatedMsRef.current = 0;
    walletWithdrawFlagRef.current = undefined;
    walletUnlockUpdatedMsRef.current = 0;
    organicMin200CampaignRef.current = false;
    latestOrganicCampaignUnlockMsRef.current = 0;
    organicMin200DepositRef.current = false;
    latestOrganicDepositUnlockMsRef.current = 0;
    organicReferralUnlockRef.current = false;
    accountSuspendedRef.current = false;
    walletSuspendedRef.current = false;
    accountFreeMonRef.current = { ts: 0 };
    walletFreeMonRef.current = { ts: 0 };
    canonicalFreeMonRef.current = { ts: 0 };
    accountGoldenRef.current = { ts: 0 };
    walletGoldenRef.current = { ts: 0 };
    canonicalGoldenRef.current = { ts: 0 };
    canonicalWithdrawFlagRef.current = undefined;
    canonicalUnlockUpdatedMsRef.current = 0;
    const initialCanon =
      typeof canonicalBalancePropRef.current === 'number' &&
      Number.isFinite(canonicalBalancePropRef.current)
        ? Math.max(0, canonicalBalancePropRef.current)
        : 0;
    canonicalBalanceRef.current = initialCanon;
    if (!userId) {
      setWalletState(buildDefaultWalletState(false, null));
    } else {
      setWalletState((prev) => ({
        ...prev,
        balancePkr: initialCanon,
      }));
    }
  }, [userId]);

  useEffect(() => {
    canonicalBalanceRef.current =
      typeof canonicalBalancePkr === 'number' && Number.isFinite(canonicalBalancePkr)
        ? Math.max(0, canonicalBalancePkr)
        : 0;
    if (typeof canonicalBalancePkr === 'number' && Number.isFinite(canonicalBalancePkr)) {
      setWalletState((prev) => ({
        ...prev,
        balancePkr: computeLiveBalancePkr(),
      }));
    }
  }, [userId, canonicalBalancePkr, computeLiveBalancePkr]);

  useEffect(() => {
    if (!userId || !canonicalAccount) {
      canonicalWithdrawFlagRef.current = undefined;
      canonicalUnlockUpdatedMsRef.current = 0;
      canonicalFreeMonRef.current = { ts: 0 };
      canonicalGoldenRef.current = { ts: 0 };
      return;
    }
    canonicalWithdrawFlagRef.current = canonicalAccount.withdrawUnlocked;
    canonicalUnlockUpdatedMsRef.current = canonicalAccount.unlockUpdatedMs ?? 0;
    canonicalFreeMonRef.current = {
      enabled: canonicalAccount.freeMonetizationEnabled,
      limit: canonicalAccount.freePackageLimit,
      ts: canonicalAccount.freeMonetizationUpdatedMs ?? 0,
    };
    canonicalGoldenRef.current = {
      tier: canonicalAccount.goldenCardTier,
      pct: canonicalAccount.goldenCardDiscountPct,
      limit: canonicalAccount.goldenCardShoppingLimitPKR,
      used: canonicalAccount.goldenCardUsedShoppingPKR,
      active: canonicalAccount.goldenCardActive,
      expiresAtMs: canonicalAccount.goldenCardExpiresAtMs,
      validFromMs: canonicalAccount.goldenCardValidFromMs,
      status: canonicalAccount.goldenCardStatus,
      expired: canonicalAccount.goldenCardExpired,
      ts: canonicalAccount.goldenCardUpdatedMs ?? 0,
    };
    const liveFree = computeLiveFreeMonetization();
    const liveGolden = computeLiveGoldenCardFields();
    const liveWithdraw = computeLiveWithdrawState();
    setFreeMonetizationEnabled(liveFree.enabled);
    setFreePackageLimit(liveFree.limit);
    setWalletState((prev) => ({
      ...prev,
      isSuspended:
        accountSuspendedRef.current ||
        walletSuspendedRef.current ||
        canonicalAccount.isSuspended === true ||
        canonicalAccount.isBlocked === true,
      hasPurchasedMin200Package: liveWithdraw.unlocked,
      isDepositVerified: liveWithdraw.unlocked,
      isWithdrawLockedByAdmin: liveWithdraw.lockedByAdmin,
      referralStatus: {
        ...prev.referralStatus,
        ...liveGolden,
      },
    }));
  }, [
    userId,
    canonicalAccount,
    computeLiveFreeMonetization,
    computeLiveGoldenCardFields,
    computeLiveWithdrawState,
  ]);
  const [platformSettings, setPlatformSettings] = useState<PlatformMainSettings>(
    DEFAULT_PLATFORM_MAIN_SETTINGS
  );
  const [supportInfo, setSupportInfo] = useState<SupportInfo>(DEFAULT_SUPPORT_INFO);
  const [freeMonetizationEnabled, setFreeMonetizationEnabled] = useState<boolean>(false);
  const [freePackageLimit, setFreePackageLimit] = useState<number | undefined>(undefined);
  const [userAccountMeta, setUserAccountMeta] = useState<{
    role: string;
    totalSpentPKR: number;
    isBuyer: boolean;
  }>({ role: 'user', totalSpentPKR: 0, isBuyer: false });
  const ACTIVE_TASK_DRAFT_KEY = 'boss_earn_active_task_v1';
  const savedActiveTaskDraft = useMemo(() => {
    if (!userId) return null;
    const d = loadSessionDraft<{
      uid?: string;
      activeTask?: EarningTask | null;
      hasLaunchedExternalLink?: boolean;
    }>(ACTIVE_TASK_DRAFT_KEY);
    return d && d.uid === userId ? d : null;
  }, [userId]);

  const [activeTask, setActiveTask] = useState<EarningTask | null>(
    savedActiveTaskDraft?.activeTask || null
  );
  const [hasLaunchedExternalLink, setHasLaunchedExternalLink] = useState(
    Boolean(savedActiveTaskDraft?.hasLaunchedExternalLink)
  );
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [showWithdrawalDialog, setShowWithdrawalDialog] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!userId || !activeTask) {
      clearSessionDraft(ACTIVE_TASK_DRAFT_KEY);
      return;
    }
    saveSessionDraft(ACTIVE_TASK_DRAFT_KEY, {
      uid: userId,
      activeTask,
      hasLaunchedExternalLink,
    });
  }, [userId, activeTask, hasLaunchedExternalLink]);

  const [completedTaskIds, setCompletedTaskIds] = useState<Set<string>>(() => new Set());

  const submittedTaskIdsRef = useRef<Set<string>>(new Set());
  const submittedImageHashesRef = useRef<Set<string>>(new Set());

  const mergeCompletedIds = useCallback((ids: string[]) => {
    if (!ids.length) return;
    let addedAny = false;
    ids.forEach((raw) => {
      const clean = raw.trim();
      if (!clean) return;
      const bare = clean.replace(/^campaign_/, '');
      const candidates = bare ? [clean, bare, `campaign_${bare}`] : [clean];
      candidates.forEach((key) => {
        if (!submittedTaskIdsRef.current.has(key)) {
          submittedTaskIdsRef.current.add(key);
          addedAny = true;
        }
      });
    });
    if (addedAny) {
      setCompletedTaskIds(new Set(submittedTaskIdsRef.current));
    }
  }, []);
  const hasFirestoreFeedRef = useRef(false);
  const fetchedFeedUidRef = useRef<string | null>(null);
  const fetchedSubmissionsUidRef = useRef<string | null>(null);
  const fetchedReferralsUidRef = useRef<string | null>(null);
  const fetchedPayoutsUidRef = useRef<string | null>(null);
  const pricingPlansRef = useRef<adminApi.PricingPlanDto[]>([]);
  const hasLiveFirestoreRatesRef = useRef(false);
  const autoPlayNextRef = useRef(autoPlayNext);
  autoPlayNextRef.current = autoPlayNext;
  const autoPlayTimerRef = useRef<number | null>(null);
  const walletRef = useRef(walletState);
  walletRef.current = walletState;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const userNameRef = useRef(userName);
  userNameRef.current = userName;
  const userEmailRef = useRef(userEmail);
  userEmailRef.current = userEmail;
  const deviceIdRef = useRef(deviceId);
  deviceIdRef.current = deviceId;
  const computeLiveBalancePkrRef = useRef(computeLiveBalancePkr);
  computeLiveBalancePkrRef.current = computeLiveBalancePkr;
  const computeLiveWithdrawStateRef = useRef(computeLiveWithdrawState);
  computeLiveWithdrawStateRef.current = computeLiveWithdrawState;
  const computeLiveWithdrawUnlockedRef = useRef(computeLiveWithdrawUnlocked);
  computeLiveWithdrawUnlockedRef.current = computeLiveWithdrawUnlocked;
  const selectedCategoryRef = useRef(selectedCategory);
  selectedCategoryRef.current = selectedCategory;
  const activeTaskRef = useRef(activeTask);
  activeTaskRef.current = activeTask;

  const lastOnlineReconnectAtRef = useRef<number>(0);

  const isUnsupportedStandaloneLikeTask = useCallback(
    (
      serviceId: string | undefined,
      title: string | undefined,
      plans: readonly adminApi.PricingPlanDto[]
    ): boolean => {
      const svc = (serviceId || '').trim().toLowerCase();
      const ttl = (title || '').trim().toLowerCase();
      if (
        svc.includes('combo') ||
        svc.includes('follow') ||
        svc.includes('sub') ||
        svc.includes('view') ||
        svc.includes('watch') ||
        svc.includes('reel')
      ) {
        return false;
      }
      const looksLikeOnly =
        /(?:^|[-_])likes?(?:$|[-_])/.test(svc) ||
        /^(?:like\s|like\s&\s)/.test(ttl) ||
        /[—-]\s*like\b/.test(ttl);
      if (!looksLikeOnly) return false;
      return !plans.some(
        (p) => (p.id || '').trim().toLowerCase() === svc && p.isActive !== false
      );
    },
    []
  );

  const availableTasks = useMemo(() => {
    const flags = platformSettings.featureFlags;
    const hiddenSet = new Set(platformSettings.hiddenServices.map((s) => s.toLowerCase()));
    return tasks.filter((t) => {
      if (!isTaskEligibleForUser(t, userId, userEmail, completedTaskIds)) return false;
      if (flags.dailyTasks === false) return false;
      if (flags.videoTasks === false && t.isVideoTask) return false;
      if (flags.channelTasks === false && t.isFollowOrSubscribeTask) return false;
      const svc = (t.serviceId || '').toLowerCase();
      if (svc && hiddenSet.has(svc)) return false;
      if (isUnsupportedStandaloneLikeTask(t.serviceId, t.title, pricingPlansRef.current)) {
        return false;
      }
      return true;
    });
  }, [tasks, userId, userEmail, completedTaskIds, platformSettings, isUnsupportedStandaloneLikeTask]);
  const availableTasksRef = useRef<EarningTask[]>(availableTasks);
  availableTasksRef.current = availableTasks;

  // Clean up Auto-Play timer on unmount
  useEffect(() => {
    return () => {
      if (autoPlayTimerRef.current !== null) {
        window.clearTimeout(autoPlayTimerRef.current);
        autoPlayTimerRef.current = null;
      }
    };
  }, []);

  // Anti-fraud watchdog: wait until live Firestore feed has loaded once before validating restored activeTask
  useEffect(() => {
    if (!activeTask) return;
    if (!hasFirestoreFeedRef.current && tasks.length === 0) return;
    const stillValid =
      availableTasks.length > 0 &&
      isTaskEligibleForUser(activeTask, userId, userEmail, completedTaskIds) &&
      availableTasks.some((t) => t.id === activeTask.id);
    if (!stillValid) {
      setActiveTask(null);
      setHasLaunchedExternalLink(false);
      setVerificationError(null);
    }
  }, [activeTask, availableTasks, tasks.length, userId, userEmail, completedTaskIds]);

  // Reset per-account wallet & on-demand fetch caches when userId changes
  const prevUserIdForResetRef = useRef<string | null>(userId);
  useEffect(() => {
    if (prevUserIdForResetRef.current === userId) return;
    prevUserIdForResetRef.current = userId;
    if (autoPlayTimerRef.current !== null) {
      window.clearTimeout(autoPlayTimerRef.current);
      autoPlayTimerRef.current = null;
    }
    submittedTaskIdsRef.current.clear();
    setCompletedTaskIds(new Set());
    submittedImageHashesRef.current.clear();
    hasFirestoreFeedRef.current = false;
    fetchedFeedUidRef.current = null;
    fetchedSubmissionsUidRef.current = null;
    fetchedReferralsUidRef.current = null;
    fetchedPayoutsUidRef.current = null;
    const baseWallet = buildDefaultWalletState(Boolean(userId), userId);
    const preservedCanonicalBal =
      userId &&
      typeof canonicalBalancePropRef.current === 'number' &&
      Number.isFinite(canonicalBalancePropRef.current)
        ? Math.max(0, canonicalBalancePropRef.current)
        : 0;
    if (preservedCanonicalBal > 0) {
      baseWallet.balancePkr = preservedCanonicalBal;
    }
    setWalletState(baseWallet);
    setTasks([]);
    setActiveTask(null);
    setActiveBannerAds([]);
  }, [userId]);

  const [pricingMap, setPricingMap] = useState<Record<string, adminApi.PricingPlanDto>>({});

  const COMBO_PART_COUNTS: Record<string, number> = useMemo(
    () => ({
      'yt-combo': 2,
      'tt-combo': 2,
      'ig-combo': 2,
      'fb-combo': 2,
    }),
    []
  );

  const resolveLiveEarnerRewardForTask = useCallback(
    (params: {
      plans: readonly adminApi.PricingPlanDto[];
      serviceId?: string | null;
      parentComboServiceId?: string | null;
      platform?: string | null;
      limitGroup: DailyLimitGroup;
      rewardMap: Record<DailyLimitGroup, number>;
      campaignFallbackReward?: number | null;
      isSplitComboPart?: boolean;
      isVideoTask?: boolean;
      isFollowOrSubscribeTask?: boolean;
      category?: TaskCategory;
      durationSeconds?: number;
      title?: string;
    }): number => {
      const svcLower = (params.serviceId || '').trim().toLowerCase();
      const parentComboKey = (
        params.parentComboServiceId ||
        (COMBO_PART_COUNTS[svcLower] ? svcLower : '')
      )
        .trim()
        .toLowerCase();
      const isLegacyComboId = Boolean(COMBO_PART_COUNTS[svcLower]);

      if (!isLegacyComboId) {
        const matchedPlan = matchLivePricingPlan(
          params.plans,
          params.serviceId,
          params.platform,
          {
            isVideoTask: params.isVideoTask,
            isFollowOrSubscribeTask: params.isFollowOrSubscribeTask,
            category: params.category,
            durationSeconds: params.durationSeconds,
            title: params.title,
          }
        );
        if (matchedPlan) {
          const matchedType = findCampaignTypeByServiceId(params.serviceId || '');
          return calculateEarnerTaskRewardPKR({
            earnerRewardPKR: matchedPlan.earnerRewardPKR,
            liveUserRewardPKR: matchedPlan.userRewardPKR,
            rewardPKR: matchedPlan.rewardPKR,
            userSharePKR: matchedPlan.userSharePKR,
            ratePerActionPKR: matchedPlan.ratePerActionPKR ?? matchedType?.basePricePkr,
            fallbackGroupRewardPKR: params.rewardMap[params.limitGroup],
            hasLiveCatalogMatch: true,
          });
        }
      }

      if (params.isSplitComboPart && parentComboKey && COMBO_PART_COUNTS[parentComboKey]) {
        const comboPlan = matchLivePricingPlan(params.plans, parentComboKey, params.platform);
        const comboType = findCampaignTypeByServiceId(parentComboKey);
        if (comboPlan) {
          const comboBase = calculateEarnerTaskRewardPKR({
            earnerRewardPKR: comboPlan.earnerRewardPKR,
            liveUserRewardPKR: comboPlan.userRewardPKR,
            rewardPKR: comboPlan.rewardPKR,
            userSharePKR: comboPlan.userSharePKR,
            ratePerActionPKR: comboPlan.ratePerActionPKR ?? comboType?.basePricePkr,
            fallbackGroupRewardPKR: params.rewardMap[params.limitGroup],
            hasLiveCatalogMatch: true,
          });
          return Math.max(0.01, roundPkr(comboBase / COMBO_PART_COUNTS[parentComboKey]));
        }
        if (
          typeof params.campaignFallbackReward === 'number' &&
          Number.isFinite(params.campaignFallbackReward) &&
          params.campaignFallbackReward > 0
        ) {
          return Math.max(0.01, roundPkr(params.campaignFallbackReward));
        }
      }

      const matchedPlan = isLegacyComboId
        ? matchLivePricingPlan(params.plans, params.serviceId, params.platform, {
            isVideoTask: params.isVideoTask,
            isFollowOrSubscribeTask: params.isFollowOrSubscribeTask,
            category: params.category,
            durationSeconds: params.durationSeconds,
            title: params.title,
          })
        : undefined;
      const matchedType = findCampaignTypeByServiceId(params.serviceId || '');
      const baseReward = calculateEarnerTaskRewardPKR({
        earnerRewardPKR: matchedPlan?.earnerRewardPKR,
        liveUserRewardPKR: matchedPlan?.userRewardPKR,
        rewardPKR: matchedPlan?.rewardPKR,
        userSharePKR: matchedPlan?.userSharePKR,
        ratePerActionPKR: matchedPlan?.ratePerActionPKR ?? matchedType?.basePricePkr,
        userRewardPKR: matchedPlan ? undefined : params.campaignFallbackReward,
        fallbackGroupRewardPKR: params.rewardMap[params.limitGroup],
        hasLiveCatalogMatch: Boolean(matchedPlan),
      });
      const comboCount = params.isSplitComboPart ? COMBO_PART_COUNTS[svcLower] || 0 : 0;
      if (comboCount > 1) {
        return Math.max(0.01, roundPkr(baseReward / comboCount));
      }
      return baseReward;
    },
    [COMBO_PART_COUNTS]
  );

  const resolveLiveDailyLimitOverride = useCallback(
    (
      plans: readonly adminApi.PricingPlanDto[],
      serviceId?: string | null,
      platform?: string | null,
      hints?: {
        isVideoTask?: boolean;
        isFollowOrSubscribeTask?: boolean;
        category?: TaskCategory;
        durationSeconds?: number;
        title?: string;
      }
    ): number | undefined => {
      const matched = matchLivePricingPlan(plans, serviceId, platform, hints);
      const liveLimit = matched?.dailyLimitPerUser ?? matched?.dailyLimit ?? 0;
      return liveLimit > 0 ? liveLimit : undefined;
    },
    []
  );

  const syncLimitsFromPricingPlans = useCallback(
    (plans: adminApi.PricingPlanDto[]) => {
      if (!plans.length) return;
      pricingPlansRef.current = plans;
      const nextPricingMap: Record<string, adminApi.PricingPlanDto> = {};
      plans.forEach((p) => {
        const key = (p.id || '').trim().toLowerCase();
        if (key) nextPricingMap[key] = p;
      });
      setPricingMap(nextPricingMap);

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
          earnerRewardPKR: plan.earnerRewardPKR,
          liveUserRewardPKR: plan.userRewardPKR,
          rewardPKR: plan.rewardPKR,
          ratePerActionPKR: plan.ratePerActionPKR,
          userSharePKR: plan.userSharePKR,
          fallbackGroupRewardPKR: updatedReward[group],
          hasLiveCatalogMatch: true,
        });
        if (primary) primaryAssigned.add(group);
      });

      setWalletState((current) => ({
        ...current,
        dailyLimitMaxMap: updatedMax,
        dailyRewardMap: updatedReward,
      }));

      const remapTaskWithLiveRate = (t: EarningTask): EarningTask => {
        const svcLower = (t.serviceId || '').trim().toLowerCase();
        const isSplitComboPart =
          t.id.includes('_part_') &&
          Boolean(t.parentComboServiceId || COMBO_PART_COUNTS[svcLower]);
        const nextReward = resolveLiveEarnerRewardForTask({
          plans,
          serviceId: t.serviceId,
          parentComboServiceId: t.parentComboServiceId,
          platform: t.platform,
          limitGroup: t.dailyLimitGroup,
          rewardMap: updatedReward,
          campaignFallbackReward: t.rewardPkr,
          isSplitComboPart,
          isVideoTask: t.isVideoTask,
          isFollowOrSubscribeTask: t.isFollowOrSubscribeTask,
          category: t.category,
          durationSeconds: t.durationSeconds,
          title: t.title,
        });
        const nextDailyLimitOverride = isSplitComboPart
          ? resolveLiveDailyLimitOverride(plans, t.serviceId, t.platform, {
              isVideoTask: t.isVideoTask,
              isFollowOrSubscribeTask: t.isFollowOrSubscribeTask,
              category: t.category,
              durationSeconds: t.durationSeconds,
              title: t.title,
            })
          : t.dailyLimitOverride;
        return {
          ...t,
          rewardPkr: nextReward,
          dailyLimitOverride: nextDailyLimitOverride,
          payoutBreakdownNote: null,
        };
      };

      setTasks((prevTasks) => prevTasks.map(remapTaskWithLiveRate));
      setActiveTask((prevActive) => (prevActive ? remapTaskWithLiveRate(prevActive) : null));
    },
    [COMBO_PART_COUNTS, resolveLiveDailyLimitOverride, resolveLiveEarnerRewardForTask]
  );

  const applyActiveFeedCampaigns = useCallback((feedItems: fsService.FsActiveFeedCampaign[]) => {
    hasFirestoreFeedRef.current = true;
    const w = walletRef.current;
    const activeItems = feedItems
      .filter(
        (i) =>
          ['active', 'approved', 'live'].includes(i.status.toLowerCase()) &&
          !i.autoHidden &&
          i.targetUrl.trim().length > 0 &&
          (i.targetQuantity <= 0 || i.currentProgress < i.targetQuantity)
      )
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

    const COMBO_PARTS_MAP: Record<
      string,
      Array<{
        serviceId: string;
        label: string;
        category: TaskCategory;
        isVideo: boolean;
        isFollow: boolean;
        durationSeconds: number;
      }>
    > = {
      'yt-combo': [
        { serviceId: 'yt-subscribe', label: 'Subscribe Channel', category: TaskCategory.YOUTUBE_SUBSCRIBE, isVideo: false, isFollow: true, durationSeconds: 30 },
        { serviceId: 'yt-watch-30s', label: 'Watch YouTube Video', category: TaskCategory.YOUTUBE_VIDEO, isVideo: true, isFollow: false, durationSeconds: 30 },
      ],
      'tt-combo': [
        { serviceId: 'tt-followers', label: 'Follow TikTok', category: TaskCategory.TIKTOK, isVideo: false, isFollow: true, durationSeconds: 30 },
        { serviceId: 'tt-views-30s', label: 'Watch TikTok Video', category: TaskCategory.TIKTOK, isVideo: true, isFollow: false, durationSeconds: 30 },
      ],
      'ig-combo': [
        { serviceId: 'ig-followers', label: 'Follow Instagram', category: TaskCategory.INSTAGRAM, isVideo: false, isFollow: true, durationSeconds: 30 },
        { serviceId: 'ig-reels-30s', label: 'Watch Reel', category: TaskCategory.INSTAGRAM, isVideo: true, isFollow: false, durationSeconds: 30 },
      ],
      'fb-combo': [
        { serviceId: 'fb-followers', label: 'Follow Page', category: TaskCategory.FACEBOOK, isVideo: false, isFollow: true, durationSeconds: 30 },
        { serviceId: 'fb-views', label: 'Watch Facebook Video', category: TaskCategory.FACEBOOK, isVideo: true, isFollow: false, durationSeconds: 60 },
      ],
    };

    const mappedTasks: EarningTask[] = [];
    activeItems
      .filter(
        (i) =>
          i.serviceId.toLowerCase() !== 'static-banner-ad-7d' &&
          i.platform.toLowerCase() !== 'banner_ads' &&
          !isUnsupportedStandaloneLikeTask(i.serviceId, i.title, pricingPlansRef.current)
      )
      .forEach((item) => {
        const svcLower = (item.serviceId || '').toLowerCase().trim();
        const urls = normalizeTargetUrlsList(item.targetUrls, item.targetUrl);
        const category = resolveTaskCategory(
          item.serviceId,
          item.platform,
          urls[0] || item.targetUrl,
          urls
        );
        const limitGroup = mapServiceToLimitGroup(item.serviceId, category);
        const matchedType = findCampaignTypeByServiceId(item.serviceId);
        const isFollowHint =
          category === TaskCategory.YOUTUBE_SUBSCRIBE ||
          category === TaskCategory.WHATSAPP ||
          svcLower.includes('follow') ||
          svcLower.includes('sub');
        const isVideoHint =
          !isFollowHint &&
          (category === TaskCategory.YOUTUBE_VIDEO ||
            supportsMultipleVideoLinks(item.serviceId) ||
            svcLower.includes('view') ||
            svcLower.includes('watch') ||
            svcLower.includes('reel') ||
            svcLower.includes('short'));
        const explicitDuration =
          typeof item.durationSeconds === 'number' &&
          Number.isFinite(item.durationSeconds) &&
          item.durationSeconds > 0
            ? Math.round(item.durationSeconds)
            : undefined;
        const durationHint =
          explicitDuration ??
          (svcLower.includes('120')
            ? 120
            : svcLower.includes('60') || category === TaskCategory.FACEBOOK
              ? 60
              : getDefaultWatchDurationSeconds(item.serviceId));
        const reward = resolveLiveEarnerRewardForTask({
          plans: pricingPlansRef.current,
          serviceId: item.serviceId,
          platform: item.platform,
          limitGroup,
          rewardMap: w.dailyRewardMap,
          campaignFallbackReward: item.userRewardPKR,
          isSplitComboPart: false,
          isVideoTask: isVideoHint,
          isFollowOrSubscribeTask: isFollowHint,
          category,
          durationSeconds: durationHint,
          title: item.title,
        });
        const isGift =
          item.isGiftCampaign ||
          item.paymentMethod.toLowerCase() === 'admin free gift' ||
          item.paymentMethod.toLowerCase() === 'admin free grant' ||
          item.chargedAmountPKR === 0;
        const baseTitle = item.title || `Live Campaign: ${item.targetUrl.slice(0, 28)}...`;
        const comboParts = COMBO_PARTS_MAP[svcLower];

        const originalCampaignRate =
          item.userRewardPKR > 0
            ? roundPkr(item.userRewardPKR)
            : typeof item.chargedAmountPKR === 'number' &&
                item.chargedAmountPKR > 0 &&
                item.targetQuantity > 0
              ? roundPkr(item.chargedAmountPKR / item.targetQuantity)
              : reward;

        if (comboParts && comboParts.length > 0) {
          const fallbackPerPartReward = Math.max(0.01, roundPkr(reward / comboParts.length));
          const perPartOriginalRate = Math.max(
            0.01,
            roundPkr(originalCampaignRate / comboParts.length)
          );
          comboParts.forEach((part, idx) => {
            const partTaskId = `${item.id}_part_${idx}`;
            const partUrl = urls[idx] || urls[0] || item.targetUrl;
            const partDetected = detectPlatformFromUrl(partUrl);
            const partCategory =
              partDetected && partDetected.isExplicitDomain
                ? partDetected.platformGroup === ServicePlatformGroup.YOUTUBE && part.isFollow
                  ? TaskCategory.YOUTUBE_SUBSCRIBE
                  : partDetected.taskCategory
                : part.category;
            const partGroup = mapServiceToLimitGroup(part.serviceId, partCategory);
            const partDurationSec =
              part.isVideo && explicitDuration ? explicitDuration : part.durationSeconds;
            const partReward = resolveLiveEarnerRewardForTask({
              plans: pricingPlansRef.current,
              serviceId: part.serviceId,
              parentComboServiceId: svcLower,
              platform: item.platform,
              limitGroup: partGroup,
              rewardMap: w.dailyRewardMap,
              campaignFallbackReward: fallbackPerPartReward,
              isSplitComboPart: true,
              isVideoTask: part.isVideo,
              isFollowOrSubscribeTask: part.isFollow,
              category: partCategory,
              durationSeconds: partDurationSec,
              title: part.label,
            });
            const partDailyLimit = resolveLiveDailyLimitOverride(
              pricingPlansRef.current,
              part.serviceId,
              item.platform,
              {
                isVideoTask: part.isVideo,
                isFollowOrSubscribeTask: part.isFollow,
                category: partCategory,
                durationSeconds: partDurationSec,
                title: part.label,
              }
            );
            mappedTasks.push({
              id: partTaskId,
              campaignId: item.id,
              creatorUid: item.ownerUid,
              creatorEmail: item.clientEmail,
              status: item.status,
              completedCount: item.currentProgress,
              targetQuantity: item.targetQuantity,
              title: `${baseTitle} — ${part.label}`,
              description: `Combo Task ${idx + 1}/${comboParts.length} (${part.label}): Complete action honestly & attach original proof.`,
              category: partCategory,
              dailyLimitGroup: partGroup,
              dailyLimitOverride: partDailyLimit,
              rewardPkr: partReward,
              originalTaskRatePkr: perPartOriginalRate,
              sponsorName: item.channelOrAppName || `Boss Client #${item.id}`,
              targetUrl: partUrl,
              serviceId: part.serviceId,
              parentComboServiceId: svcLower,
              packageName: null,
              isCompleted: submittedTaskIdsRef.current.has(partTaskId),
              isPendingVerification: false,
              isBoostedCampaign: item.isBoostedCampaign,
              isGiftCampaign: isGift,
              durationSeconds: partDurationSec,
              isVideoTask: part.isVideo,
              isFollowOrSubscribeTask: part.isFollow,
              platform: item.platform || undefined,
              metric: part.label,
              payoutBreakdownNote: undefined,
            });
          });
          return;
        }

        const isFollowSvc =
          category === TaskCategory.YOUTUBE_SUBSCRIBE ||
          category === TaskCategory.WHATSAPP ||
          svcLower.includes('follow') ||
          svcLower.includes('sub');
        const isVideoSvc =
          !isFollowSvc &&
          (category === TaskCategory.YOUTUBE_VIDEO ||
            supportsMultipleVideoLinks(item.serviceId) ||
            svcLower.includes('view') ||
            svcLower.includes('watch') ||
            svcLower.includes('reel'));
        const durationSec = durationHint;

        if (urls.length > 1) {
          urls.forEach((url, idx) => {
            const partTaskId = `${item.id}_part_${idx}`;
            const partCategory = resolveTaskCategory(item.serviceId, item.platform, url);
            const partLimitGroup = mapServiceToLimitGroup(item.serviceId, partCategory);
            mappedTasks.push({
              id: partTaskId,
              campaignId: item.id,
              creatorUid: item.ownerUid,
              creatorEmail: item.clientEmail,
              status: item.status,
              completedCount: item.currentProgress,
              targetQuantity: item.targetQuantity,
              title: `${baseTitle} (Part ${idx + 1}/${urls.length})`,
              description: `Live Client Campaign (${item.currentProgress}/${item.targetQuantity}): Complete video/link ${idx + 1} of ${urls.length} & attach original proof.`,
              category: partCategory,
              dailyLimitGroup: partLimitGroup,
              rewardPkr: reward,
              originalTaskRatePkr: originalCampaignRate,
              sponsorName: item.channelOrAppName || `Boss Client #${item.id}`,
              targetUrl: url,
              serviceId: item.serviceId || 'yt-views-60s',
              packageName:
                partCategory === TaskCategory.APP_DOWNLOAD || partCategory === TaskCategory.PLAY_STORE_TESTER
                  ? 'com.google.android.youtube'
                  : null,
              isCompleted: submittedTaskIdsRef.current.has(partTaskId),
              isPendingVerification: false,
              isBoostedCampaign: item.isBoostedCampaign,
              isGiftCampaign: isGift,
              durationSeconds: durationSec,
              isVideoTask: isVideoSvc,
              isFollowOrSubscribeTask: isFollowSvc,
              platform: item.platform || undefined,
              metric: matchedType?.unitLabel,
              payoutBreakdownNote: undefined,
            });
          });
          return;
        }

        const selectedUrl = urls[0] || item.targetUrl;
        const taskId = `campaign_${item.id}`;
        mappedTasks.push({
          id: taskId,
          campaignId: item.id,
          creatorUid: item.ownerUid,
          creatorEmail: item.clientEmail,
          status: item.status,
          completedCount: item.currentProgress,
          targetQuantity: item.targetQuantity,
          title: baseTitle,
          description: `Live Client Campaign (${item.currentProgress}/${item.targetQuantity}): Complete action honestly & attach original proof.`,
          category,
          dailyLimitGroup: limitGroup,
          rewardPkr: reward,
          originalTaskRatePkr: originalCampaignRate,
          sponsorName: item.channelOrAppName || `Boss Client #${item.id}`,
          targetUrl: selectedUrl,
          targetUrls: urls.length > 0 ? urls : undefined,
          serviceId: item.serviceId || 'yt-views-60s',
          packageName:
            category === TaskCategory.APP_DOWNLOAD || category === TaskCategory.PLAY_STORE_TESTER
              ? 'com.google.android.youtube'
              : null,
          isCompleted:
            submittedTaskIdsRef.current.has(taskId) ||
            submittedTaskIdsRef.current.has(item.id),
          isPendingVerification: false,
          isBoostedCampaign: item.isBoostedCampaign,
          isGiftCampaign: isGift,
          durationSeconds: durationSec,
          isVideoTask: isVideoSvc,
          isFollowOrSubscribeTask: isFollowSvc,
          platform: item.platform || undefined,
          metric: matchedType?.unitLabel,
          payoutBreakdownNote: undefined,
        });
      });

    setTasks(
      mappedTasks.sort((a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign))
    );
  }, [
    isUnsupportedStandaloneLikeTask,
    resolveLiveDailyLimitOverride,
    resolveLiveEarnerRewardForTask,
  ]);

  const applyTaskSubmissions = useCallback(
    (subs: Record<string, unknown>[]) => {
      const statusByTaskId = new Map<string, 'completed' | 'pending'>();
      const lockedIds: string[] = [];
      let pendingSum = 0;
      let hasPendingSubmissions = false;
      subs.forEach((raw) => {
        const cId = safeStr(raw.campaignId).trim();
        const tId = (safeStr(raw.taskId).trim() || (cId ? `campaign_${cId}` : '')).trim();
        const hash = safeStr(raw.imageHash).toLowerCase();
        if (hash) submittedImageHashesRef.current.add(hash);
        const st = safeStr(raw.status).trim().toUpperCase();
        const isApprovedOrCompleted = st === 'APPROVED' || st === 'COMPLETED';
        const isPending =
          st === 'PENDING' ||
          st === 'PENDING_APPROVAL' ||
          st === 'UNDER_REVIEW' ||
          st === 'IN_REVIEW' ||
          st === 'PENDING_VERIFICATION';
        if (isPending) {
          hasPendingSubmissions = true;
          pendingSum += safeNum(
            raw.rewardPKR ?? raw.rewardAmountPKR ?? raw.rewardAmount ?? raw.liveEarnerRatePKR,
            0.30
          );
        }
        // Permanently lock all non-rejected submissions (pending, pending_verification, approved, under_review, completed, in_review, etc.)
        if ((tId || cId) && st !== 'REJECTED') {
          if (tId) {
            lockedIds.push(tId);
            statusByTaskId.set(
              tId,
              isApprovedOrCompleted ? 'completed' : 'pending'
            );
          }
          if (cId) {
            lockedIds.push(cId, `campaign_${cId}`);
            statusByTaskId.set(
              `campaign_${cId}`,
              isApprovedOrCompleted ? 'completed' : 'pending'
            );
          }
        }
      });
      if (lockedIds.length > 0) {
        mergeCompletedIds(lockedIds);
      }
      const nextPendingSum = hasPendingSubmissions ? roundPkr(pendingSum) : 0;
      liveTaskPendingRef.current = {
        known: true,
        count: hasPendingSubmissions ? 1 : 0,
        sumPKR: nextPendingSum,
      };
      setWalletState((current) => ({
        ...current,
        pendingEarningsPkr: nextPendingSum,
      }));
      if (statusByTaskId.size > 0) {
        setTasks((prev) =>
          prev.map((t) => {
            const match =
              statusByTaskId.get(t.id) ||
              (t.campaignId ? statusByTaskId.get(`campaign_${t.campaignId}`) : undefined);
            if (!match) return t;
            return match === 'completed'
              ? { ...t, isCompleted: true, isPendingVerification: false }
              : { ...t, isPendingVerification: true };
          })
        );
      }
    },
    [mergeCompletedIds]
  );

  const refreshEarnFeedAndSubmissions = useCallback(
    async (force = false) => {
      if (!isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
        return;
      }
      if (!auth.currentUser) {
        return;
      }
      const needFeed = force || fetchedFeedUidRef.current !== userId;
      const needSubs = force || fetchedSubmissionsUidRef.current !== userId;
      if (!needFeed && !needSubs) return;

      if (needFeed) fetchedFeedUidRef.current = userId;
      if (needSubs) fetchedSubmissionsUidRef.current = userId;

      const [feedItems, subs] = await Promise.all([
        needFeed ? fsService.fetchActiveFeedCampaignsOnce(force) : Promise.resolve(null),
        needSubs ? fsService.fetchUserTaskSubmissionsOnce(userId) : Promise.resolve(null),
      ]);

      if (feedItems) applyActiveFeedCampaigns(feedItems);
      if (subs) applyTaskSubmissions(subs);
    },
    [isFirebaseUser, userId, applyActiveFeedCampaigns, applyTaskSubmissions]
  );

  const mergeCompletedIdsRef = useRef(mergeCompletedIds);
  mergeCompletedIdsRef.current = mergeCompletedIds;
  const applyActiveFeedCampaignsRef = useRef(applyActiveFeedCampaigns);
  applyActiveFeedCampaignsRef.current = applyActiveFeedCampaigns;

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
      const fsPayouts = await fsService.fetchUserPayoutsOnce(userId, userEmailRef.current);
      const mapped = fsPayouts.map(mapFsPayout);
      const activeBanner =
        mapped.find((p) => p.status === WithdrawalStatus.PROCESSING) || null;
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
  // - Single stable onSnapshot lifecycle keyed only on userId + auth readiness (0 visibility/focus restarts)
  useEffect(() => {
    liveTaskPendingRef.current = { known: false, count: 0, sumPKR: 0 };
    if (!userId || !isFirebaseUser || !fsService.isCloudUserVerified(userId)) {
      setIsLiveWalletLoading(false);
      return;
    }
    if (fsService.isNetworkOnline()) {
      setIsLiveWalletLoading(true);
    } else {
      setIsLiveWalletLoading(false);
    }
    const loadingSafetyTimer = window.setTimeout(() => {
      setIsLiveWalletLoading(false);
    }, 4000);
    const markLiveWalletLoaded = () => {
      window.clearTimeout(loadingSafetyTimer);
      setIsLiveWalletLoading(false);
    };
    const unsubs: (() => void)[] = [];
    const currentEmail = userEmailRef.current;

    if (
      isFirebaseUser &&
      fsService.canWriteToTargetUid(userId) &&
      !fsService.isCurrentAccountBlocked(userId, currentEmail)
    ) {
      const initKey = `boss_wallet_init_v1_${userId}`;
      let alreadyInitInSession = false;
      try {
        alreadyInitInSession = sessionStorage.getItem(initKey) === '1';
      } catch {
        alreadyInitInSession = false;
      }
      if (!alreadyInitInSession) {
        try {
          sessionStorage.setItem(initKey, '1');
        } catch {
          // ignore
        }
        void fsService.ensureUserWalletInitialized({
          deviceId: deviceIdRef.current,
          userName: userNameRef.current || 'Boss Earner',
          userEmail: currentEmail || '',
          referredByCode: storage.getPendingReferralCode(),
        });
      }
    }

    unsubs.push(
      fsService.observeUserAccount(userId, (account) => {
        markLiveWalletLoaded();
        if (account) {
          hasAccountSnapRef.current = true;
          accountHasBalFieldRef.current = account.hasBalanceField === true;
          accountExplicitBalWriteRef.current = account.hasExplicitBalanceWrite === true;
          accountSuspendedRef.current = account.isSuspended === true;
          if ((account.qualifiedReferralsCount ?? 0) >= 20) {
            organicReferralUnlockRef.current = true;
          }
          accountFreeMonRef.current = {
            enabled: account.freeMonetizationEnabled,
            limit: account.freePackageLimit,
            ts: account.freeMonetizationUpdatedMs ?? 0,
          };
          accountGoldenRef.current = {
            tier: account.goldenCardTier,
            pct: account.goldenCardDiscountPct,
            limit: account.goldenCardShoppingLimitPKR,
            used: account.goldenCardUsedShoppingPKR,
            active: account.goldenCardActive,
            expiresAtMs: account.goldenCardExpiresAtMs,
            validFromMs: account.goldenCardValidFromMs,
            status: account.goldenCardStatus,
            expired: account.goldenCardExpired,
            ts: account.goldenCardUpdatedMs ?? 0,
          };
        } else {
          accountHasBalFieldRef.current = false;
          accountExplicitBalWriteRef.current = false;
          accountSuspendedRef.current = false;
          accountFreeMonRef.current = { ts: 0 };
          accountGoldenRef.current = { ts: 0 };
        }
        accountDocBalRef.current = Math.max(0, account?.balancePKR ?? 0);
        accountDocBalUpdatedMsRef.current = account?.balanceUpdatedMs ?? 0;
        accountWithdrawFlagRef.current = account?.withdrawUnlocked;
        accountUnlockUpdatedMsRef.current = account?.unlockUpdatedMs ?? 0;
        const liveWithdraw = computeLiveWithdrawStateRef.current();
        const liveFree = computeLiveFreeMonetization();
        const liveGolden = computeLiveGoldenCardFields();
        setWalletState((prev) => ({
          ...prev,
          isSuspended: accountSuspendedRef.current || walletSuspendedRef.current,
          hasPurchasedMin200Package: liveWithdraw.unlocked,
          isDepositVerified: liveWithdraw.unlocked,
          isWithdrawLockedByAdmin: liveWithdraw.lockedByAdmin,
          balancePkr: computeLiveBalancePkrRef.current(),
          referralStatus: {
            ...prev.referralStatus,
            ...liveGolden,
          },
        }));
        setFreeMonetizationEnabled(liveFree.enabled);
        setFreePackageLimit(liveFree.limit);
        setUserAccountMeta({
          role: account?.role || 'user',
          totalSpentPKR: account?.totalSpentPKR || 0,
          isBuyer: account?.isBuyer === true,
        });
      }, currentEmail)
    );

    unsubs.push(
      fsService.observeUserWallet(
        userId,
        (fsWallet) => {
          markLiveWalletLoaded();
          if (!fsWallet) {
            hasWalletSnapRef.current = false;
            walletDocBalRef.current = 0;
            walletDocBalUpdatedMsRef.current = 0;
            walletHasBalFieldRef.current = false;
            walletExplicitBalWriteRef.current = false;
            walletWithdrawFlagRef.current = undefined;
            walletUnlockUpdatedMsRef.current = 0;
            walletSuspendedRef.current = false;
            walletFreeMonRef.current = { ts: 0 };
            walletGoldenRef.current = { ts: 0 };
            const liveWithdraw = computeLiveWithdrawStateRef.current();
            const liveFree = computeLiveFreeMonetization();
            const liveGolden = computeLiveGoldenCardFields();
            setFreeMonetizationEnabled(liveFree.enabled);
            setFreePackageLimit(liveFree.limit);
            setWalletState((current) => ({
              ...current,
              isSuspended: accountSuspendedRef.current || walletSuspendedRef.current,
              hasPurchasedMin200Package: liveWithdraw.unlocked,
              isDepositVerified: liveWithdraw.unlocked,
              isWithdrawLockedByAdmin: liveWithdraw.lockedByAdmin,
              balancePkr: computeLiveBalancePkrRef.current(),
              referralStatus: {
                ...current.referralStatus,
                ...liveGolden,
              },
            }));
            return;
          }
          hasWalletSnapRef.current = true;
          walletHasBalFieldRef.current = fsWallet.hasBalanceField !== false;
          walletExplicitBalWriteRef.current = fsWallet.hasExplicitBalanceWrite === true;
          walletDocBalRef.current = Math.max(0, fsWallet.balancePKR);
          walletDocBalUpdatedMsRef.current = fsWallet.balanceUpdatedMs ?? 0;
          walletWithdrawFlagRef.current = fsWallet.withdrawUnlocked;
          walletUnlockUpdatedMsRef.current = fsWallet.unlockUpdatedMs ?? 0;
          walletSuspendedRef.current = fsWallet.isSuspended === true;
          if ((fsWallet.qualifiedReferralsCount ?? 0) >= 20) {
            organicReferralUnlockRef.current = true;
          }
          walletFreeMonRef.current = {
            enabled: fsWallet.freeMonetizationEnabled,
            limit: fsWallet.freePackageLimit,
            ts: fsWallet.freeMonetizationUpdatedMs ?? 0,
          };
          walletGoldenRef.current = {
            tier: fsWallet.goldenCardTier,
            pct: fsWallet.goldenCardDiscountPct,
            limit: fsWallet.goldenCardShoppingLimitPKR,
            used: fsWallet.goldenCardUsedShoppingPKR,
            active: fsWallet.goldenCardActive,
            expiresAtMs: fsWallet.goldenCardExpiresAtMs,
            validFromMs: fsWallet.goldenCardValidFromMs,
            status: fsWallet.goldenCardStatus,
            expired: fsWallet.goldenCardExpired,
            ts: fsWallet.goldenCardUpdatedMs ?? 0,
          };
          const liveFree = computeLiveFreeMonetization();
          const liveGolden = computeLiveGoldenCardFields();
          setFreeMonetizationEnabled(liveFree.enabled);
          setFreePackageLimit(liveFree.limit);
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
          }
          // NOTE: Never trigger Firestore writes inside an onSnapshot callback (UI handles day rollover
          // locally and actual task completion persists daily counts in verifyAndCompleteTask).
          setWalletState((current) => {
            const liveInvitedFriendsCount = current.referralStatus.invitedFriends.length;
            const liveQualifiedFriendsCount = current.referralStatus.invitedFriends.filter(
              (f) => f.status === 'qualified'
            ).length;
            const nextTotalInvited = Math.max(
              fsWallet.totalReferralsCount,
              fsWallet.referredUsersCount,
              liveInvitedFriendsCount
            );
            const nextQualifiedBuyers = Math.max(
              fsWallet.referredBuyersCount,
              fsWallet.activeReferees,
              liveQualifiedFriendsCount
            );
            if (
              (nextTotalInvited >= 20 && nextQualifiedBuyers >= 3) ||
              (fsWallet.qualifiedReferralsCount ?? 0) >= 20
            ) {
              organicReferralUnlockRef.current = true;
            }
            const liveWithdraw = computeLiveWithdrawStateRef.current();
            return {
              ...current,
              isSuspended: accountSuspendedRef.current || walletSuspendedRef.current,
              balancePkr: computeLiveBalancePkrRef.current(),
              pendingEarningsPkr: liveTaskPendingRef.current.known
                ? liveTaskPendingRef.current.sumPKR
                : fsWallet.pendingTasksCount === 0
                  ? 0
                  : fsWallet.pendingEarningsPKR,
              totalLifetimeEarnedPkr: fsWallet.totalEarnedPKR,
              completedTasksCount: fsWallet.approvedTasksCount,
              hasPurchasedMin200Package: liveWithdraw.unlocked,
              isDepositVerified: liveWithdraw.unlocked,
              isWithdrawLockedByAdmin: liveWithdraw.lockedByAdmin,
              depositedBalancePKR: fsWallet.depositedBalancePKR,
              todayCompletedTasks: isNewDay ? 0 : fsWallet.todayCompletedTasks,
              todayLastActiveDate: fsWallet.todayLastActiveDate || todayDate,
              dailyTaskCounts:
                isNewDay || fsWallet.todayCompletedTasks === 0 ? {} : mappedCounts,
              unfollowPenaltyCount: fsWallet.unfollowPenaltyCount,
              totalFinesDeductedPkr: fsWallet.totalFinesDeductedPKR,
              returnVoucherBalancePKR: fsWallet.returnVoucherBalancePKR,
              promo10kBonusClaimed: fsWallet.promo10kBonusClaimed,
              referralStatus: {
                ...current.referralStatus,
                referralCode:
                  fsWallet.referralCode ||
                  current.referralStatus.referralCode ||
                  (userId ? `BOSS-${userId.slice(-6).toUpperCase()}` : 'BOSS-EARNER'),
                totalInvited: nextTotalInvited,
                qualifiedReferees: Math.max(fsWallet.activeReferees, liveQualifiedFriendsCount),
                joiningBonusUnlockedPkr: fsWallet.referralBonusEarnedPKR,
                lifetimeCommissionPkr: fsWallet.referralCommissionPKR,
                referredUsersCount: fsWallet.referredUsersCount,
                referredBuyersCount: fsWallet.referredBuyersCount,
                ...liveGolden,
              },
            };
          });
        },
        currentEmail
      )
    );

    return () => {
      window.clearTimeout(loadingSafetyTimer);
      unsubs.forEach((u) => u());
    };
  }, [userId, isFirebaseUser, authReadyUid]);

  // Scoped EARN / WALLET listeners: active task feed & user submission/pending-sum watcher
  // Only attached on EARN or WALLET (needed for pending earnings) and detached on other tabs.
  const shouldWatchEarnFeed = activeSection === 'EARN' || activeSection === 'WALLET';
  useEffect(() => {
    if (!shouldWatchEarnFeed || !userId || !fsService.isCloudUserVerified(userId)) {
      return;
    }
    const hasLiveFbAuth = isFirebaseUser || Boolean(auth.currentUser);
    if (!hasLiveFbAuth) {
      return;
    }
    const currentEmail = userEmailRef.current;
    const unsubFeed = fsService.observeActiveFeedCampaigns((feedItems) => {
      fetchedFeedUidRef.current = userId;
      applyActiveFeedCampaignsRef.current(feedItems);
    });
    const unsubCompleted = fsService.observeUserCompletedTaskIds(
      userId,
      currentEmail,
      (ids) => {
        fetchedSubmissionsUidRef.current = userId;
        mergeCompletedIdsRef.current(ids);
      },
      (pendingSummary) => {
        const safePendingSum = roundPkr(Math.max(0, pendingSummary.pendingSumPKR));
        liveTaskPendingRef.current = {
          known: true,
          count: pendingSummary.pendingCount,
          sumPKR: safePendingSum,
        };
        setWalletState((current) =>
          current.pendingEarningsPkr === safePendingSum
            ? current
            : { ...current, pendingEarningsPkr: safePendingSum }
        );
      }
    );
    return () => {
      unsubFeed();
      unsubCompleted();
    };
  }, [shouldWatchEarnFeed, userId, isFirebaseUser, authReadyUid]);

  // Scoped TEAM referrals listener: attached ONLY while TEAM screen is active
  const isTeamScreenActive = activeSection === 'TEAM';
  useEffect(() => {
    if (!isTeamScreenActive || !isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
      return;
    }
    const activeRefCode =
      walletRef.current.referralStatus.referralCode ||
      (userId ? `BOSS-${userId.slice(-6).toUpperCase()}` : null);

    return fsService.observeUserReferrals(userId, activeRefCode, (fsReferrals) => {
      fetchedReferralsUidRef.current = userId;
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
      const liveCommissionSum = mappedFriends.reduce(
        (acc, m) => acc + (m.referralBonusEarnedPKR || 0),
        0
      );
      setWalletState((current) => {
        const nextTotalInvited = Math.max(current.referralStatus.totalInvited, mappedFriends.length);
        const nextQualifiedReferees = Math.max(current.referralStatus.qualifiedReferees, qualifiedCount);
        if (nextTotalInvited >= 20 && nextQualifiedReferees >= 3) {
          organicReferralUnlockRef.current = true;
        }
        const liveWithdraw = computeLiveWithdrawStateRef.current();
        return {
          ...current,
          hasPurchasedMin200Package: liveWithdraw.unlocked,
          isDepositVerified: liveWithdraw.unlocked,
          isWithdrawLockedByAdmin: liveWithdraw.lockedByAdmin,
          referralStatus: {
            ...current.referralStatus,
            totalInvited: nextTotalInvited,
            qualifiedReferees: nextQualifiedReferees,
            lifetimeCommissionPkr: Math.max(current.referralStatus.lifetimeCommissionPkr, liveCommissionSum),
            invitedFriends: mappedFriends,
          },
        };
      });
    });
  }, [isTeamScreenActive, isFirebaseUser, userId, authReadyUid]);

  // Scoped WALLET payouts/withdrawals listener: attached ONLY while WALLET or withdrawal dialog is active
  const isWalletPayoutsActive = activeSection === 'WALLET' || showWithdrawalDialog;
  useEffect(() => {
    if (!isWalletPayoutsActive || !isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
      return;
    }
    return fsService.observeUserWithdrawals(userId, userEmailRef.current, (fsPayouts) => {
      fetchedPayoutsUidRef.current = userId;
      const mapped = fsPayouts.map(mapFsPayout);
      const activeBanner =
        mapped.find((p) => p.status === WithdrawalStatus.PROCESSING) || null;
      setWalletState((current) => ({
        ...current,
        withdrawalHistory: mapped,
        pendingWithdrawal: activeBanner,
      }));
    });
  }, [isWalletPayoutsActive, isFirebaseUser, userId, authReadyUid]);

  // Real-time onSnapshot listener on platformSettings/main merged with platformSettings/live_rates
  useEffect(() => {
    return fsService.observePlatformMainSettings((settings) => {
      setPlatformSettings(settings);
      setSupportInfo(settings.supportInfo);
    });
  }, []);

  // API hydration (pricing & initial feed fallback; earner feed only fetched on EARN)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [plans, liveCampaigns] = await Promise.all([
        adminApi.fetchPricingPlans(),
        activeSection === 'EARN' ? adminApi.fetchEarnerCampaigns() : Promise.resolve([]),
      ]);
      if (cancelled) return;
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
      if (!hasFirestoreFeedRef.current) {
        if (liveCampaigns.length) {
          const w = walletRef.current;
          const activeLive = liveCampaigns.filter((c) => {
            const st = safeStr(c.status, 'active').toLowerCase();
            const target = safeNum(c.targetQuantity, 0);
            const prog = safeNum(c.currentProgress, 0);
            return (
              st === 'active' &&
              !c.autoHidden &&
              safeStr(c.targetUrl).length > 0 &&
              (target <= 0 || prog < target)
            );
          });

          const bannerAds: SponsoredBannerAd[] = activeLive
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

          const mappedTasks: EarningTask[] = activeLive
            .filter(
              (c) =>
                safeStr(c.serviceId).toLowerCase() !== 'static-banner-ad-7d' &&
                safeStr(c.platform).toLowerCase() !== 'banner_ads'
            )
            .map((c) => {
              const cid = safeStr(c.id, `cmp_${Math.random().toString(36).slice(2, 8)}`);
              const svcId = safeStr(c.serviceId, 'yt-views-60s');
              const svcLower = svcId.toLowerCase();
              const plat = safeStr(c.platform);
              const targetUrl = safeStr(c.targetUrl);
              const urls = normalizeTargetUrlsList(
                Array.isArray(c.targetUrls) ? c.targetUrls : undefined,
                targetUrl
              );
              const category = resolveTaskCategory(svcId, plat, urls[0] || targetUrl, urls);
              const limitGroup = mapServiceToLimitGroup(svcId, category);
              const matchedType = findCampaignTypeByServiceId(svcId);
              const apiReward = safeNum(c.userRewardPKR, 0);
              const isFollowSvc =
                category === TaskCategory.YOUTUBE_SUBSCRIBE ||
                category === TaskCategory.WHATSAPP ||
                svcLower.includes('follow') ||
                svcLower.includes('sub');
              const isVideoSvc =
                !isFollowSvc &&
                (category === TaskCategory.YOUTUBE_VIDEO ||
                  supportsMultipleVideoLinks(svcId) ||
                  svcLower.includes('view') ||
                  svcLower.includes('watch') ||
                  svcLower.includes('reel'));
              const explicitDur =
                typeof c.durationSeconds === 'number' &&
                Number.isFinite(c.durationSeconds) &&
                c.durationSeconds > 0
                  ? Math.round(c.durationSeconds)
                  : undefined;
              const resolvedDurationSec =
                explicitDur ??
                (svcLower.includes('120')
                  ? 120
                  : svcLower.includes('60') || category === TaskCategory.FACEBOOK
                    ? 60
                    : getDefaultWatchDurationSeconds(svcId));
              const reward = resolveLiveEarnerRewardForTask({
                plans: pricingPlansRef.current,
                serviceId: svcId,
                platform: plat,
                limitGroup,
                rewardMap: w.dailyRewardMap,
                campaignFallbackReward: apiReward,
                isSplitComboPart: false,
                isVideoTask: isVideoSvc,
                isFollowOrSubscribeTask: isFollowSvc,
                category,
                durationSeconds: resolvedDurationSec,
                title: safeStr(c.title),
              });
              const payMethod = safeStr(c.paymentMethod);
              const isGift =
                Boolean(c.isGiftCampaign) ||
                payMethod.toLowerCase() === 'admin free gift' ||
                c.chargedAmountPKR === 0;
              const titleStr = safeStr(c.title);
              const serviceNameStr = safeStr(c.serviceName, 'Live Campaign');
              const channelStr = safeStr(c.channelOrAppName);
              const selectedUrl = pickRandomTargetUrl(urls, targetUrl);
              const taskId = `campaign_${cid}`;
              return {
                id: taskId,
                campaignId: cid,
                creatorUid: safeStr(c.ownerUid) || undefined,
                creatorEmail: safeStr(c.clientEmail).toLowerCase() || undefined,
                status: safeStr(c.status, 'active'),
                completedCount: safeNum(c.currentProgress, 0),
                targetQuantity: safeNum(c.targetQuantity, 0),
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
                isCompleted: submittedTaskIdsRef.current.has(taskId),
                isPendingVerification: false,
                isBoostedCampaign: Boolean(c.isBoostedCampaign),
                isGiftCampaign: isGift,
                durationSeconds: resolvedDurationSec,
                isVideoTask: isVideoSvc,
                isFollowOrSubscribeTask: isFollowSvc,
                platform: plat || undefined,
                metric: matchedType?.unitLabel,
                payoutBreakdownNote: undefined,
              };
            });
          setTasks(
            mappedTasks.sort((a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign))
          );
        } else if (!isFirebaseUser) {
          setTasks([]);
        }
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
            if (typeof wDto?.hasPurchasedMin200Package === 'boolean' && walletWithdrawFlagRef.current === undefined) {
              walletWithdrawFlagRef.current = wDto.hasPurchasedMin200Package;
            }
            const liveWithdraw = computeLiveWithdrawState();
            const nextBal =
              isFirebaseUser && (hasAccountSnapRef.current || hasWalletSnapRef.current)
                ? computeLiveBalancePkr()
                : wDto?.balancePKR !== undefined
                  ? Math.max(
                      safeNum(wDto.balancePKR, current.balancePkr),
                      accountDocBalRef.current,
                      walletDocBalRef.current,
                      canonicalBalanceRef.current
                    )
                  : current.balancePkr;
            return {
              ...current,
              balancePkr: nextBal,
              pendingEarningsPkr: liveTaskPendingRef.current.known
                ? liveTaskPendingRef.current.sumPKR
                : wDto?.pendingTasksCount === 0
                  ? 0
                  : wDto?.pendingEarningsPKR !== undefined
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
              hasPurchasedMin200Package: liveWithdraw.unlocked,
              isDepositVerified: liveWithdraw.unlocked,
              isWithdrawLockedByAdmin: liveWithdraw.lockedByAdmin,
              todayCompletedTasks: isNewDay
                ? 0
                : resolvedTodayTotal !== null
                  ? resolvedTodayTotal
                  : current.todayCompletedTasks,
              todayLastActiveDate: isNewDay ? todayDate : lastActiveStr || current.todayLastActiveDate,
              dailyTaskCounts:
                isNewDay || resolvedTodayTotal === 0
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
  }, [
    userId,
    isFirebaseUser,
    syncLimitsFromPricingPlans,
    computeLiveBalancePkr,
    computeLiveWithdrawUnlocked,
    resolveLiveEarnerRewardForTask,
  ]);

  // 24-hour reverse countdown timer ticker (runs only while a withdrawal countdown is active)
  const hasActiveWithdrawalCountdown = Boolean(
    walletState.pendingWithdrawal && walletState.pendingWithdrawal.remainingSeconds > 0
  );
  useEffect(() => {
    if (!hasActiveWithdrawalCountdown) return;
    const id = window.setInterval(() => {
      setWalletState((current) => {
        const pending = current.pendingWithdrawal;
        if (!pending || pending.remainingSeconds <= 0) return current;
        const nextSec = pending.remainingSeconds - 1;
        if (nextSec <= 0) {
          const stillProcessing: WithdrawalRequest = {
            ...pending,
            remainingSeconds: 0,
            status: WithdrawalStatus.PROCESSING,
          };
          return {
            ...current,
            pendingWithdrawal: stillProcessing,
            withdrawalHistory: current.withdrawalHistory.map((item) =>
              item.id === pending.id ? stillProcessing : item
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
  }, [hasActiveWithdrawalCountdown]);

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

  const syncWithClientCampaigns = useCallback(
    (clientCampaigns: ClientCampaign[], walletDeposits?: WalletDeposit[]) => {
      let latestCampaignMs = 0;
      const hasApprovedMin200Campaign = clientCampaigns.some((c) => {
        if (isAdminGiftCampaignDisplay(c)) return false;
        const isApproved =
          c.status === CampaignStatus.RUNNING ||
          c.status === CampaignStatus.COMPLETED ||
          (c.paidViaWallet === true && (c.rawStatus || '').toLowerCase() !== 'rejected');
        const paidAmount = Math.max(c.chargedAmountPKR ?? 0, c.totalPricePkr);
        if (isApproved && paidAmount >= MASTER_MIN_PACKAGE_UNLOCK_PKR) {
          latestCampaignMs = Math.max(latestCampaignMs, c.createdAtMillis || 0);
          return true;
        }
        return false;
      });

      let latestDepositMs = 0;
      const approvedDepositTotal = (walletDeposits || []).reduce((sum, dep) => {
        if (dep.status === 'APPROVED') {
          latestDepositMs = Math.max(latestDepositMs, dep.createdAtMillis || 0);
          return sum + safeNum(dep.amountPKR, 0);
        }
        return sum;
      }, 0);
      const hasApprovedMin200Deposit = approvedDepositTotal >= MASTER_MIN_PACKAGE_UNLOCK_PKR;

      organicMin200CampaignRef.current = hasApprovedMin200Campaign;
      latestOrganicCampaignUnlockMsRef.current = latestCampaignMs;
      organicMin200DepositRef.current = hasApprovedMin200Deposit;
      latestOrganicDepositUnlockMsRef.current = latestDepositMs;
      const liveWithdraw = computeLiveWithdrawState();
      setWalletState((current) =>
        current.hasPurchasedMin200Package === liveWithdraw.unlocked &&
        current.isDepositVerified === liveWithdraw.unlocked &&
        Boolean(current.isWithdrawLockedByAdmin) === liveWithdraw.lockedByAdmin
          ? current
          : {
              ...current,
              hasPurchasedMin200Package: liveWithdraw.unlocked,
              isDepositVerified: liveWithdraw.unlocked,
              isWithdrawLockedByAdmin: liveWithdraw.lockedByAdmin,
            }
      );
      // Own campaigns are NEVER added to Earner Tasks (Self-Task Exclusion).
    },
    [computeLiveWithdrawState]
  );

  const startTask = useCallback(
    (task: EarningTask) => {
      if (autoPlayTimerRef.current !== null) {
        window.clearTimeout(autoPlayTimerRef.current);
        autoPlayTimerRef.current = null;
      }
      if (
        walletRef.current.isSuspended ||
        fsService.isCurrentAccountBlocked(userIdRef.current, userEmailRef.current)
      ) {
        setToastMessage(
          `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`
        );
        return;
      }
      rolloverDailyLimitsIfNeeded();
      if (
        availableTasksRef.current.length === 0 ||
        !isTaskEligibleForUser(task, userIdRef.current, userEmailRef.current, submittedTaskIdsRef.current)
      ) {
        setActiveTask(null);
        setToastMessage('No active task available — reward blocked');
        return;
      }
      const used = walletRef.current.dailyTaskCounts[task.dailyLimitGroup] ?? 0;
      const max =
        task.dailyLimitOverride ?? walletRef.current.dailyLimitMaxMap[task.dailyLimitGroup];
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

  const skipToNextTask = useCallback(
    (currentTaskId?: string) => {
      if (autoPlayTimerRef.current !== null) {
        window.clearTimeout(autoPlayTimerRef.current);
        autoPlayTimerRef.current = null;
      }
      const targetId = currentTaskId || activeTaskRef.current?.id;
      const cat = selectedCategoryRef.current;
      const queue = availableTasksRef.current.filter(
        (t) => cat === TaskCategory.ALL || t.category === cat
      );
      if (queue.length <= 1) {
        setToastMessage(
          queue.length === 0 ? 'Wait for new task' : 'Queue mein abhi sirf yahi 1 task maujood hai.'
        );
        return;
      }
      const rotatedNext =
        queue.find((t) => t.id !== targetId) || null;
      if (targetId) {
        setTasks((prev) => {
          const idx = prev.findIndex((t) => t.id === targetId);
          if (idx === -1) return prev;
          const copy = [...prev];
          const [skipped] = copy.splice(idx, 1);
          copy.push(skipped);
          return copy;
        });
      }
      if (activeTaskRef.current && rotatedNext) {
        const chosenUrl = pickRandomTargetUrl(rotatedNext.targetUrls, rotatedNext.targetUrl);
        setActiveTask(chosenUrl ? { ...rotatedNext, targetUrl: chosenUrl } : rotatedNext);
        setHasLaunchedExternalLink(false);
        setVerificationError(null);
      }
    },
    []
  );

  const verifyAndCompleteTask = useCallback(
    async (
      task: EarningTask,
      options?: {
        isInstalledOnDevice?: boolean;
        screenshotHash?: string;
        screenshotBase64?: string;
        autoDecision?: 'auto_approved' | 'pending_approval';
        autoVerified?: boolean;
        flagReason?: string;
        ocrConfidence?: number;
        ocrSummary?: string;
      }
    ): Promise<boolean> => {
      const isInstalledOnDevice = options?.isInstalledOnDevice ?? true;
      if (
        walletRef.current.isSuspended ||
        fsService.isCurrentAccountBlocked(userIdRef.current, userEmailRef.current)
      ) {
        const err = `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`;
        setVerificationError(err);
        setToastMessage(err);
        return false;
      }
      rolloverDailyLimitsIfNeeded();

      const campaignIdCandidate = (task.campaignId || task.id.replace(/^campaign_/, '')).trim();
      const handleAlreadyCompletedDuplicate = (lockedCampaignId: string, uidForBackfill?: string) => {
        const idsToLock = [
          task.id,
          lockedCampaignId,
          lockedCampaignId ? `campaign_${lockedCampaignId}` : '',
        ].filter(Boolean);
        mergeCompletedIds(idsToLock);
        if (
          uidForBackfill &&
          lockedCampaignId &&
          isFirebaseUser &&
          fsService.isCloudUserVerified(userId)
        ) {
          void fsService.recordCompletedCampaignIdsForUser({
            uid: uidForBackfill,
            taskId: task.id,
            campaignId: lockedCampaignId,
          });
        }
        setTasks((prev) =>
          prev.filter(
            (t) =>
              t.id !== task.id &&
              (!lockedCampaignId || t.campaignId !== lockedCampaignId)
          )
        );
        setActiveTask(null);
        setHasLaunchedExternalLink(false);
        const dupMsg = 'You have already completed this task!';
        setVerificationError(dupMsg);
        setToastMessage(dupMsg);

        const cat = selectedCategoryRef.current;
        const remainingAll = availableTasksRef.current.filter(
          (t) =>
            t.id !== task.id &&
            (!lockedCampaignId || t.campaignId !== lockedCampaignId) &&
            isTaskEligibleForUser(t, userId, userEmail, submittedTaskIdsRef.current)
        );
        const remainingInCat = remainingAll.filter(
          (t) => cat === TaskCategory.ALL || resolveEffectiveTaskCategory(t) === cat
        );
        const nextTask = (remainingInCat.length > 0 ? remainingInCat : remainingAll)[0] || null;
        if (autoPlayTimerRef.current !== null) {
          window.clearTimeout(autoPlayTimerRef.current);
          autoPlayTimerRef.current = null;
        }
        if (nextTask && autoPlayNextRef.current) {
          autoPlayTimerRef.current = window.setTimeout(() => {
            autoPlayTimerRef.current = null;
            if (!autoPlayNextRef.current) return;
            if (
              availableTasksRef.current.length === 0 ||
              !isTaskEligibleForUser(
                nextTask,
                userIdRef.current,
                userEmailRef.current,
                submittedTaskIdsRef.current
              )
            ) {
              setActiveTask(null);
              return;
            }
            const chosenUrl = pickRandomTargetUrl(nextTask.targetUrls, nextTask.targetUrl);
            setActiveTask(chosenUrl ? { ...nextTask, targetUrl: chosenUrl } : nextTask);
            setHasLaunchedExternalLink(false);
            setVerificationError(null);
          }, 1200);
        }
      };

      const isSplitPartTask = task.id.includes('_part_');
      const isLocallyCompleted =
        submittedTaskIdsRef.current.has(task.id) ||
        (!isSplitPartTask &&
          campaignIdCandidate.length > 0 &&
          (submittedTaskIdsRef.current.has(campaignIdCandidate) ||
            submittedTaskIdsRef.current.has(`campaign_${campaignIdCandidate}`)));

      if (isLocallyCompleted) {
        handleAlreadyCompletedDuplicate(campaignIdCandidate, userId || undefined);
        return false;
      }

      if (
        availableTasksRef.current.length === 0 ||
        !isTaskEligibleForUser(task, userId, userEmail, submittedTaskIdsRef.current)
      ) {
        const err = 'No active task available — reward blocked';
        setVerificationError(err);
        setToastMessage(err);
        setActiveTask(null);
        setHasLaunchedExternalLink(false);
        setTasks((prev) => prev.filter((t) => t.id !== task.id));
        return false;
      }

      const used = walletRef.current.dailyTaskCounts[task.dailyLimitGroup] ?? 0;
      const max =
        task.dailyLimitOverride ?? walletRef.current.dailyLimitMaxMap[task.dailyLimitGroup];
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

      const campaignId = (task.campaignId || task.id.replace(/^campaign_/, '')).trim();
      if (!campaignId) {
        const err = 'No active task available — reward blocked';
        setVerificationError(err);
        setToastMessage(err);
        setActiveTask(null);
        setHasLaunchedExternalLink(false);
        setTasks((prev) => prev.filter((t) => t.id !== task.id));
        return false;
      }

      const resolvedUid = userId || storage.getUser()?.userId || '';
      const resolvedName = userName || storage.getUser()?.name || 'Boss Earner';
      const resolvedEmail = (userEmail || storage.getUser()?.identifier || '').trim().toLowerCase();
      if (!resolvedUid) {
        const err = 'No active task available — reward blocked';
        setVerificationError(err);
        setToastMessage(err);
        setActiveTask(null);
        return false;
      }

      const resolvedHash =
        options?.screenshotHash || (await sha256String(`${task.id}_${resolvedUid}_${Date.now()}_${Math.random()}`));

      if (submittedImageHashesRef.current.has(resolvedHash)) {
        const err = 'Duplicate screenshot detected. Naya original proof attach karein';
        setVerificationError(err);
        setToastMessage(err);
        return false;
      }

      // Live Firestore pre-submission anti-fraud check BEFORE creating submission or crediting reward
      if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
        const [alreadyInCloud, liveCheck] = await Promise.all([
          fsService.checkProofHashExists(resolvedHash),
          fsService.verifyCampaignTaskBeforeSubmission({
            campaignId,
            taskId: task.id,
            currentUserUid: resolvedUid,
            currentUserEmail: resolvedEmail,
          }),
        ]);
        if (alreadyInCloud) {
          submittedImageHashesRef.current.add(resolvedHash);
          const err = 'Duplicate screenshot detected. Naya original proof attach karein';
          setVerificationError(err);
          setToastMessage(err);
          return false;
        }
        if (!liveCheck.valid) {
          if (liveCheck.alreadyCompleted) {
            handleAlreadyCompletedDuplicate(campaignId, resolvedUid);
            return false;
          }
          const err = liveCheck.reason || 'No active task available — reward blocked';
          setVerificationError(err);
          setToastMessage(err);
          setActiveTask(null);
          setHasLaunchedExternalLink(false);
          setTasks((prev) =>
            prev.filter((t) => t.id !== task.id && t.campaignId !== campaignId)
          );
          return false;
        }
      }

      submittedTaskIdsRef.current.add(task.id);
      submittedTaskIdsRef.current.add(`campaign_${campaignId}`);
      submittedImageHashesRef.current.add(resolvedHash);
      const proofData = options?.screenshotBase64 || 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
      const todayDate = currentPktDateString();
      const campaignPlatform = resolveTaskPlatform(task);
      const campaignMetric = resolveTaskMetric(task);
      const svcLowerForSubmit = (task.serviceId || '').trim().toLowerCase();
      const isSplitComboSubmit =
        task.id.includes('_part_') &&
        Boolean(task.parentComboServiceId || COMBO_PART_COUNTS[svcLowerForSubmit]);
      const reward = resolveLiveEarnerRewardForTask({
        plans: pricingPlansRef.current,
        serviceId: task.serviceId,
        parentComboServiceId: task.parentComboServiceId,
        platform: task.platform,
        limitGroup: task.dailyLimitGroup,
        rewardMap: walletRef.current.dailyRewardMap,
        campaignFallbackReward: task.rewardPkr,
        isSplitComboPart: isSplitComboSubmit,
        isVideoTask: task.isVideoTask,
        isFollowOrSubscribeTask: task.isFollowOrSubscribeTask,
        category: task.category,
        durationSeconds: task.durationSeconds,
        title: task.title,
      });

      let submittedOk = false;
      let finalSubmissionStatus: 'auto_approved' | 'pending_approval' = 'pending_approval';
      let creditedReward = reward;

      if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
        try {
          const result = await fsService.submitTaskProofAtomic({
            campaignId,
            campaignTitle: task.title,
            platform: campaignPlatform,
            metric: campaignMetric,
            taskId: task.id,
            serviceId: task.serviceId,
            parentComboServiceId: task.parentComboServiceId,
            proofUrl: task.targetUrl,
            screenshotUrl: proofData,
            proofNotes: `Verified on client web: ${task.title}`,
            imageHash: resolvedHash,
            rewardAmountPKR: reward,
            originalTaskRatePKR: task.originalTaskRatePkr ?? reward,
            isVideoTask: task.isVideoTask,
            isFollowOrSubscribeTask: task.isFollowOrSubscribeTask,
            durationSeconds: task.durationSeconds,
            userName: resolvedName,
            userEmail: resolvedEmail || 'earner@gmail.com',
            autoDecision: options?.autoDecision,
            autoVerified: options?.autoVerified,
            flagReason: options?.flagReason,
            ocrConfidence: options?.ocrConfidence,
            ocrSummary: options?.ocrSummary,
          });
          submittedOk = true;
          finalSubmissionStatus = result.status;
          creditedReward = result.rewardAmountPKR > 0 ? result.rewardAmountPKR : reward;
        } catch (err) {
          submittedTaskIdsRef.current.delete(task.id);
          submittedTaskIdsRef.current.delete(`campaign_${campaignId}`);
          const msg = err instanceof Error ? err.message : String(err);
          const lowerMsg = msg.toLowerCase();
          const isPermOrExists =
            lowerMsg.includes('already_exists') ||
            lowerMsg.includes('permission_denied') ||
            lowerMsg.includes('missing or insufficient permissions');
          const hashAlreadyExists = isPermOrExists
            ? await fsService.checkProofHashExists(resolvedHash)
            : false;
          let mappedMsg: string;
          if (hashAlreadyExists || lowerMsg.includes('already_exists')) {
            mappedMsg = 'Duplicate screenshot detected. Naya original proof attach karein';
          } else {
            submittedImageHashesRef.current.delete(resolvedHash);
            let cleanErr = msg;
            try {
              const parsed = JSON.parse(msg) as { error?: string };
              if (parsed?.error) cleanErr = parsed.error;
            } catch {
              // keep original message
            }
            mappedMsg = `Submission failed: ${cleanErr}`;
          }
          setVerificationError(mappedMsg);
          setToastMessage(mappedMsg);
          return false;
        }
      } else {
        const apiResult = await adminApi.submitTaskProofApi({
          campaignId,
          campaignTitle: task.title,
          platform: campaignPlatform,
          metric: campaignMetric,
          userId: resolvedUid,
          userName: resolvedName,
          userEmail: resolvedEmail || 'earner@gmail.com',
          screenshotUrl: proofData,
          imageHash: resolvedHash,
          rewardAmountPKR: reward,
          taskId: task.id,
          serviceId: task.serviceId,
          proofUrl: task.targetUrl,
          proofNotes: `Verified on client web: ${task.title}`,
        });
        if (apiResult.kind === 'success') {
          submittedOk = true;
        } else {
          submittedTaskIdsRef.current.delete(task.id);
          submittedTaskIdsRef.current.delete(`campaign_${campaignId}`);
          submittedImageHashesRef.current.delete(resolvedHash);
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
      }

      if (!submittedOk) return false;

      // Permanently lock completed task/campaign in reactive state & Firestore user docs
      const idsToPersist = task.id.includes('_part_')
        ? [task.id]
        : [task.id, campaignId, `campaign_${campaignId}`];
      mergeCompletedIds(idsToPersist);
      if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
        void fsService.recordCompletedCampaignIdsForUser({
          uid: resolvedUid,
          taskId: task.id,
          campaignId: task.id.includes('_part_') ? '' : campaignId,
        });
        void fsService.incrementCampaignProgressSafe(campaignId);
      }

      // Live wallet & daily limit update (zero reload)
      const isAutoApprovedNow = finalSubmissionStatus === 'auto_approved';
      if (isAutoApprovedNow) {
        walletDocBalRef.current = roundPkr(walletDocBalRef.current + creditedReward);
        accountDocBalRef.current = roundPkr(accountDocBalRef.current + creditedReward);
      }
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
            ...(isAutoApprovedNow
              ? {}
              : { pendingEarningsDeltaPKR: creditedReward, pendingTasksDelta: 1 }),
            deviceId,
          });
        }
        if (!isAutoApprovedNow) {
          liveTaskPendingRef.current = {
            known: true,
            count: liveTaskPendingRef.current.count + 1,
            sumPKR: roundPkr((liveTaskPendingRef.current.known ? liveTaskPendingRef.current.sumPKR : current.pendingEarningsPkr) + creditedReward),
          };
        }
        return {
          ...current,
          ...(isAutoApprovedNow
            ? {
                balancePkr: roundPkr(current.balancePkr + creditedReward),
                totalLifetimeEarnedPkr: roundPkr(current.totalLifetimeEarnedPkr + creditedReward),
                completedTasksCount: current.completedTasksCount + 1,
              }
            : {
                pendingEarningsPkr: roundPkr(current.pendingEarningsPkr + creditedReward),
              }),
          todayCompletedTasks: nextToday,
          todayLastActiveDate: todayDate,
          dailyTaskCounts: nextCounts,
        };
      });

      // Optimistically remove completed task from queue without reload
      setTasks((prev) =>
        prev.filter((t) => t.id !== task.id && t.campaignId !== campaignId)
      );

      // Compute remaining eligible queue respecting active filter
      const cat = selectedCategoryRef.current;
      const remainingAll = availableTasksRef.current.filter(
        (t) =>
          t.id !== task.id &&
          t.campaignId !== campaignId &&
          isTaskEligibleForUser(t, userId, userEmail, submittedTaskIdsRef.current)
      );
      const remainingInCat = remainingAll.filter(
        (t) => cat === TaskCategory.ALL || resolveEffectiveTaskCategory(t) === cat
      );
      const nextQueue = remainingInCat.length > 0 ? remainingInCat : remainingAll;
      const nextTask = nextQueue[0] || null;

      setActiveTask(null);
      setHasLaunchedExternalLink(false);
      setVerificationError(null);

      if (autoPlayTimerRef.current !== null) {
        window.clearTimeout(autoPlayTimerRef.current);
        autoPlayTimerRef.current = null;
      }

      const successHeadline = isAutoApprovedNow
        ? `🎉 Auto-verified! Rs. ${creditedReward.toFixed(0)} aapke wallet mein credit ho gaya!`
        : '⏳ Manual review ke liye bheja gaya (Low OCR Match).';

      if (nextTask && autoPlayNextRef.current) {
        setToastMessage(`${successHeadline} Loading next task...`);
        autoPlayTimerRef.current = window.setTimeout(() => {
          autoPlayTimerRef.current = null;
          if (!autoPlayNextRef.current) return;
          if (
            availableTasksRef.current.length === 0 ||
            !isTaskEligibleForUser(
              nextTask,
              userIdRef.current,
              userEmailRef.current,
              submittedTaskIdsRef.current
            )
          ) {
            setActiveTask(null);
            return;
          }
          const nextUsed = walletRef.current.dailyTaskCounts[nextTask.dailyLimitGroup] ?? 0;
          const nextMax =
            nextTask.dailyLimitOverride ??
            walletRef.current.dailyLimitMaxMap[nextTask.dailyLimitGroup];
          if (nextUsed >= nextMax) {
            setToastMessage(
              `Daily Limit Reached: ${DAILY_LIMIT_GROUP_META[nextTask.dailyLimitGroup].label} (${nextMax}/day)`
            );
            return;
          }
          const chosenUrl = pickRandomTargetUrl(nextTask.targetUrls, nextTask.targetUrl);
          setActiveTask(chosenUrl ? { ...nextTask, targetUrl: chosenUrl } : nextTask);
          setHasLaunchedExternalLink(false);
          setVerificationError(null);
        }, 1500);
      } else if (!nextTask) {
        setToastMessage(`${successHeadline} Wait for new task.`);
      } else {
        setToastMessage(successHeadline);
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
      mergeCompletedIds,
      COMBO_PART_COUNTS,
      resolveLiveEarnerRewardForTask,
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
    if (state.isSuspended || fsService.isCurrentAccountBlocked(userIdRef.current, userEmailRef.current)) {
      setToastMessage(
        `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`
      );
      return;
    }
    if (!isWalletWithdrawUnlocked(state)) {
      setToastMessage(
        state.isWithdrawLockedByAdmin
          ? 'WITHDRAW LOCKED: Admin ne aapka withdraw lock kiya hai. Dobara unlock karne ke liye Rs. 200+ ki nayi campaign/package purchase karein, ya 20 referrals + 3 buyers pooray karein.'
          : WITHDRAWAL_LOCK_NOTICE_UR
      );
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
      const cleanAmount = Math.round(amount * 100) / 100;
      const state = walletRef.current;

      if (state.isSuspended || fsService.isCurrentAccountBlocked(userIdRef.current, userEmailRef.current)) {
        setToastMessage(
          `Account suspended: Support se rabta karein (${supportInfo.whatsapp} / ${supportInfo.email})`
        );
        return;
      }
      if (!isWalletWithdrawUnlocked(state)) {
        setToastMessage(
          state.isWithdrawLockedByAdmin
            ? 'WITHDRAW LOCKED: Admin ne aapka withdraw lock kiya hai. Dobara unlock karne ke liye Rs. 200+ ki nayi campaign/package purchase karein, ya 20 referrals + 3 buyers pooray karein.'
            : WITHDRAWAL_LOCK_NOTICE_UR
        );
        return;
      }
      if (!Number.isFinite(cleanAmount) || cleanAmount < MASTER_MIN_WITHDRAWAL_PKR) {
        setToastMessage('Minimum withdrawal Rs. 100 PKR hai');
        return;
      }
      if (cleanAmount > Math.round(state.balancePkr * 100) / 100 + 0.001) {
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
        amountPkr: cleanAmount,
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

      const resolvedUid = userId || storage.getUser()?.userId || 'user_id';
      const resolvedName = userName || storage.getUser()?.name || cleanAccTitle;
      const resolvedEmail = userEmail || storage.getUser()?.identifier || 'earner@gmail.com';

      if (isFirebaseUser && fsService.isCloudUserVerified(userId)) {
        try {
          await fsService.createPayoutRequestInFirestore({
            id: payoutId,
            amountPKR: cleanAmount,
            paymentMethod: methodLabel,
            accountTitle: cleanAccTitle,
            accountNumber: cleanAccNum,
            userName: resolvedName,
            userEmail: resolvedEmail,
          });
          const nowMs = Date.now();
          const nextBalance = Math.max(0, roundPkr(walletRef.current.balancePkr - cleanAmount));
          accountDocBalRef.current = nextBalance;
          accountDocBalUpdatedMsRef.current = nowMs;
          walletDocBalRef.current = nextBalance;
          walletDocBalUpdatedMsRef.current = nowMs;
          canonicalBalanceRef.current = nextBalance;
          setWalletState((current) => ({
            ...current,
            balancePkr: Math.max(0, roundPkr(current.balancePkr - cleanAmount)),
            pendingWithdrawal: req,
            withdrawalHistory: current.withdrawalHistory.some((w) => w.id === req.id)
              ? current.withdrawalHistory
              : [req, ...current.withdrawalHistory],
          }));
          setShowWithdrawalDialog(false);
          setToastMessage('Withdrawal submit ho gaya! Paisa 24 ghante mein release hoga.');
          void refreshUserPayouts(true);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Withdrawal failed. Dobara koshish karein.';
          setToastMessage(`Withdrawal failed: ${msg}`);
          throw new Error(msg);
        }
        return;
      }

      const nowLocalMs = Date.now();
      const nextLocalBalance = Math.max(0, roundPkr(walletRef.current.balancePkr - cleanAmount));
      accountDocBalRef.current = nextLocalBalance;
      accountDocBalUpdatedMsRef.current = nowLocalMs;
      walletDocBalRef.current = nextLocalBalance;
      walletDocBalUpdatedMsRef.current = nowLocalMs;
      canonicalBalanceRef.current = nextLocalBalance;
      setWalletState((current) => ({
        ...current,
        balancePkr: Math.max(0, roundPkr(current.balancePkr - cleanAmount)),
        pendingWithdrawal: req,
        withdrawalHistory: current.withdrawalHistory.some((w) => w.id === req.id)
          ? current.withdrawalHistory
          : [req, ...current.withdrawalHistory],
      }));
      setShowWithdrawalDialog(false);
      setToastMessage('Withdrawal submit ho gaya! Paisa 24 ghante mein release hoga.');

      try {
        const serverPayout = await adminApi.submitPayoutApi({
          userId: resolvedUid,
          userName: cleanAccTitle,
          userEmail: resolvedEmail,
          channelName: `${cleanAccTitle} Channel`,
          platform: 'youtube',
          amountPKR: cleanAmount,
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
        // fallback state kept
      }
    },
    [userId, userName, userEmail, isFirebaseUser, supportInfo, refreshUserPayouts]
  );

  const refreshAllLiveData = useCallback(async () => {
    await Promise.allSettled([
      refreshSharedUserDocsFromServer({ force: true }),
      refreshEarnFeedAndSubmissions(true),
      refreshUserReferrals(true),
      refreshUserPayouts(true),
    ]);
  }, [refreshEarnFeedAndSubmissions, refreshUserReferrals, refreshUserPayouts]);

  // On reconnect after offline mode, revalidate with 60s cooldown respecting SWR TTL caches
  useEffect(() => {
    if (typeof window === 'undefined' || !userId || !isFirebaseUser) return;
    const handleOnlineReconnect = () => {
      const now = Date.now();
      if (now - lastOnlineReconnectAtRef.current < 60_000) return;
      lastOnlineReconnectAtRef.current = now;
      const tasksToRun: Array<Promise<unknown>> = [
        fsService.fetchPricingCatalogOnce(false),
        fsService.fetchPlatformReleaseLinksOnce(false),
        refreshSharedUserDocsFromServer(),
      ];
      if (activeSection === 'EARN' || activeSection === 'WALLET') {
        tasksToRun.push(refreshEarnFeedAndSubmissions(false));
      }
      if (activeSection === 'TEAM') {
        tasksToRun.push(refreshUserReferrals(false));
      }
      if (activeSection === 'WALLET') {
        tasksToRun.push(refreshUserPayouts(false));
      }
      void Promise.allSettled(tasksToRun);
    };
    window.addEventListener('online', handleOnlineReconnect);
    return () => {
      window.removeEventListener('online', handleOnlineReconnect);
    };
  }, [userId, isFirebaseUser, activeSection, refreshEarnFeedAndSubmissions, refreshUserReferrals, refreshUserPayouts]);

  return {
    tasks: availableTasks,
    allTasks: tasks,
    completedTaskIds,
    isLiveWalletLoading,
    activeBannerAds,
    selectedCategory,
    setSelectedCategory,
    autoPlayNext,
    setAutoPlayNext,
    walletState,
    supportInfo,
    platformSettings,
    pricingMap,
    freeMonetizationEnabled,
    freePackageLimit,
    userAccountMeta,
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
    skipToNextTask,
    cancelActiveTask: useCallback(() => {
      if (autoPlayTimerRef.current !== null) {
        window.clearTimeout(autoPlayTimerRef.current);
        autoPlayTimerRef.current = null;
      }
      setActiveTask(null);
      setHasLaunchedExternalLink(false);
      setVerificationError(null);
    }, []),
    verifyAndCompleteTask,
    applyUnfollowPenalty,
    openWithdrawalSheet,
    initiateWithdrawal,
    syncWithClientCampaigns,
    refreshAllLiveData,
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
