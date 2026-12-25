import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  calculateGoldenCardDiscount,
  calculateReturnVoucherDiscount,
  CAMPAIGN_TYPES,
  CampaignStatus,
  CampaignTypeConfig,
  ClientCampaign,
  DEFAULT_GOLDEN_CARD_CONFIG,
  DEFAULT_TAX_PERCENT,
  detectPlatformFromUrl,
  findCampaignTypeByServiceId,
  FREE_MONETIZATION_TID,
  getCampaignDisplayTitle,
  getComboWatchTimeMultiplier,
  getDefaultWatchDurationSeconds,
  GoldenCardConfig,
  GoldenCardStatus,
  isComboCampaignServiceId,
  isValidTrustpilotReviewUrl,
  mapPlatformGroupToApiString,
  MASTER_BOOST_FEE_PKR,
  MAX_MULTI_VIDEO_LINKS,
  normalizeTargetUrlsList,
  ServicePlatformGroup,
  supportsMultipleVideoLinks,
  supportsVideoWatchDurationSelection,
  validateUrlMatchesCampaignType,
  VideoWatchDurationSeconds,
} from '../types/models';
import { roundPkr, safeNum, safeStr } from '../utils/crypto';
import {
  clearSessionDraft,
  loadSessionDraft,
  saveSessionDraft,
} from '../utils/draftPersistence';
import * as adminApi from '../services/adminApi';
import * as fsService from '../services/firestoreService';
import { ensureFirebaseAuth } from '../firebase';

export interface ResolvedPlanConfig {
  serviceId: string;
  ratePerActionPKR: number;
  taxPercent: number;
  minQuantity: number;
  maxQuantity: number;
  step: number;
  unitLabel: string;
  userSharePKR: number;
  dailyLimitPerUser: number;
  unitMultiplier: number;
  packageBasePricePKR: number;
  isPackagePlan: boolean;
}

export type AutoApprovalState =
  | { kind: 'idle' }
  | {
      kind: 'polling';
      campaignId: string;
      transactionId: string;
      paymentMethod: string;
      amountPkr: number;
      serviceTitle: string;
      elapsedSeconds: number;
      totalWaitSeconds: number;
      statusMessage: string;
    }
  | {
      kind: 'verified';
      campaignId: string;
      transactionId: string;
      serviceTitle: string;
      targetQuantity: number;
      message: string;
    }
  | {
      kind: 'pending_manual';
      campaignId: string;
      transactionId: string;
      reason: string;
    };

export function resolveQuantityStep(serviceId: string, maxQuantity: number): number {
  if (serviceId.toLowerCase().includes('combo')) return 1000;
  if (maxQuantity <= 200) return 1;
  return 100;
}

export const MIN_PROMOTE_ORDER_QUANTITY = 1;

function resolveCampaignStatus(rawStatus: string): CampaignStatus {
  const s = (rawStatus || '').trim().toLowerCase();
  if (s === 'active' || s === 'running' || s === 'approved' || s === 'live') {
    return CampaignStatus.RUNNING;
  }
  if (s === 'completed' || s === 'done' || s === 'finished') {
    return CampaignStatus.COMPLETED;
  }
  if (
    s === 'rejected' ||
    s === 'reject' ||
    s === 'declined' ||
    s === 'cancelled' ||
    s === 'canceled' ||
    s === 'failed' ||
    s === 'disapproved' ||
    s === 'refunded'
  ) {
    return CampaignStatus.REJECTED;
  }
  return CampaignStatus.PENDING_VERIFICATION;
}

export function resolvePlanFromDto(
  type: CampaignTypeConfig,
  dto?: adminApi.PricingPlanDto | null
): ResolvedPlanConfig {
  const dtoMinQ = dto?.minQuantity && dto.minQuantity > 0 ? dto.minQuantity : type.minCount;
  const maxQ = dto?.maxQuantity && dto.maxQuantity >= dtoMinQ ? dto.maxQuantity : Math.max(type.maxCount, dtoMinQ);
  const resolvedId = dto?.id || type.serviceId;
  const step = resolveQuantityStep(resolvedId, maxQ);
  const unitStr = dto?.unit || type.unitLabel;
  const isPkg = Boolean(
    dto &&
      ((dto.minQuantity && dto.minQuantity > 0 && dto.minQuantity === dto.maxQuantity && (dto.basePricePKR ?? 0) > 0) ||
        unitStr.toLowerCase().startsWith('package') ||
        ((dto.ratePerActionPKR ?? 0) <= 0 && (dto.basePricePKR ?? 0) > 0))
  );
  const multiplier =
    dto?.unitMultiplier && dto.unitMultiplier > 0 ? dto.unitMultiplier : isPkg ? Math.max(1, dtoMinQ) : 1;
  const pkgBase =
    dto?.basePricePKR && dto.basePricePKR > 0 ? dto.basePricePKR : isPkg ? roundPkr(dtoMinQ * type.basePricePkr) : 0;
  const rate =
    dto?.ratePerActionPKR && dto.ratePerActionPKR > 0
      ? dto.ratePerActionPKR
      : isPkg && pkgBase > 0
        ? roundPkr(pkgBase / Math.max(1, multiplier))
        : type.basePricePkr;
  const taxPercent =
    typeof dto?.taxPercent === 'number'
      ? Math.min(100, Math.max(0, dto.taxPercent))
      : DEFAULT_TAX_PERCENT;
  const fiftyPercentShare = roundPkr(rate * 0.5);
  const resolvedUserShare =
    resolvedId.toLowerCase() === 'static-banner-ad-7d'
      ? 0
      : dto?.userSharePKR && dto.userSharePKR > 0
        ? Math.max(roundPkr(dto.userSharePKR), fiftyPercentShare)
        : fiftyPercentShare;

  return {
    serviceId: resolvedId,
    ratePerActionPKR: rate,
    taxPercent,
    minQuantity: MIN_PROMOTE_ORDER_QUANTITY,
    maxQuantity: maxQ,
    step,
    unitLabel: type.unitLabel,
    userSharePKR: resolvedUserShare,
    dailyLimitPerUser: dto?.dailyLimitPerUser ?? dto?.dailyLimit ?? 0,
    unitMultiplier: multiplier,
    packageBasePricePKR: pkgBase,
    isPackagePlan: isPkg,
  };
}

export function calculateBasePricePKR(
  quantity: number,
  plan: ResolvedPlanConfig,
  watchDurationSeconds?: VideoWatchDurationSeconds
): number {
  if (quantity <= 0) return 0;
  const watchTimeMultiplier =
    watchDurationSeconds && isComboCampaignServiceId(plan.serviceId)
      ? getComboWatchTimeMultiplier(watchDurationSeconds, plan.serviceId)
      : 1;
  if (plan.isPackagePlan && plan.packageBasePricePKR > 0) {
    const units = Math.max(1, quantity / Math.max(1, plan.unitMultiplier));
    return roundPkr(plan.packageBasePricePKR * units * watchTimeMultiplier);
  }
  if (plan.packageBasePricePKR > 0 && plan.unitMultiplier > 1 && plan.ratePerActionPKR <= 0) {
    return roundPkr(plan.packageBasePricePKR * (quantity / plan.unitMultiplier) * watchTimeMultiplier);
  }
  return roundPkr(quantity * plan.ratePerActionPKR * watchTimeMultiplier);
}

export function useClientCampaigns(params: {
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  deviceId: string;
  isFirebaseUser: boolean;
  isActiveTab?: boolean;
  externalIsSuspended?: boolean;
  freeMonetizationEnabled?: boolean;
  freePackageLimit?: number;
  walletBalancePkr?: number;
  depositBalancePkr?: number;
  allowEarningsPromotion?: boolean;
  goldenCardStatus?: GoldenCardStatus | null;
  goldenCardConfig?: GoldenCardConfig;
  returnVoucherBalancePkr?: number;
  voucherMaxDiscountPct?: number;
}) {
  const {
    userId,
    userName,
    userEmail,
    isFirebaseUser,
    isActiveTab = false,
    externalIsSuspended = false,
    freeMonetizationEnabled = false,
    freePackageLimit,
    walletBalancePkr = 0,
    depositBalancePkr = 0,
    allowEarningsPromotion = false,
    goldenCardStatus = null,
    goldenCardConfig = DEFAULT_GOLDEN_CARD_CONFIG,
    returnVoucherBalancePkr = 0,
    voucherMaxDiscountPct = 30,
  } = params;

  const PROMOTE_DRAFT_KEY = 'boss_promote_draft_v1';
  const savedPromoteDraft = useMemo(
    () =>
      loadSessionDraft<{
        selectedPlatformGroup?: ServicePlatformGroup;
        selectedTypeId?: string;
        watchDurationSeconds?: VideoWatchDurationSeconds;
        targetUrls?: string[];
        targetCount?: number;
        isBoosted?: boolean;
        applyReturnVoucher?: boolean;
        showPaymentDialog?: boolean;
      }>(PROMOTE_DRAFT_KEY),
    []
  );

  const initialType = useMemo(() => {
    if (savedPromoteDraft?.selectedTypeId) {
      const match = CAMPAIGN_TYPES.find((c) => c.id === savedPromoteDraft.selectedTypeId);
      if (match) return match;
    }
    return CAMPAIGN_TYPES[1];
  }, [savedPromoteDraft?.selectedTypeId]);

  const [serverPricingPlans, setServerPricingPlans] = useState<adminApi.PricingPlanDto[]>([]);
  const [serverQuote, setServerQuote] = useState<adminApi.PricingQuoteDto | null>(null);
  const [selectedPlatformGroup, setSelectedPlatformGroup] = useState<ServicePlatformGroup>(
    savedPromoteDraft?.selectedPlatformGroup || ServicePlatformGroup.ALL
  );
  const [selectedType, setSelectedType] = useState<CampaignTypeConfig>(initialType);
  const [watchDurationSeconds, setWatchDurationSeconds] = useState<VideoWatchDurationSeconds>(() => {
    const saved = savedPromoteDraft?.watchDurationSeconds;
    if (saved === 30 || saved === 60 || saved === 120) return saved;
    return getDefaultWatchDurationSeconds(initialType.serviceId);
  });
  const [targetUrls, setTargetUrls] = useState<string[]>(
    Array.isArray(savedPromoteDraft?.targetUrls) && savedPromoteDraft.targetUrls.length > 0
      ? savedPromoteDraft.targetUrls
      : ['']
  );
  const targetUrl = targetUrls[0] || '';
  const [targetCount, setTargetCount] = useState(
    savedPromoteDraft?.targetCount && savedPromoteDraft.targetCount > 0
      ? savedPromoteDraft.targetCount
      : initialType.minCount
  );
  const [targetCountString, setTargetCountString] = useState(
    String(
      savedPromoteDraft?.targetCount && savedPromoteDraft.targetCount > 0
        ? savedPromoteDraft.targetCount
        : initialType.minCount
    )
  );
  const [isBoosted, setIsBoosted] = useState(Boolean(savedPromoteDraft?.isBoosted));
  const [applyReturnVoucher, setApplyReturnVoucher] = useState(
    Boolean(savedPromoteDraft?.applyReturnVoucher)
  );
  const isSuspended = Boolean(externalIsSuspended);
  const [showPaymentDialog, setShowPaymentDialog] = useState(
    Boolean(savedPromoteDraft?.showPaymentDialog)
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [autoApprovalState, setAutoApprovalState] = useState<AutoApprovalState>({ kind: 'idle' });
  const [campaigns, setCampaigns] = useState<ClientCampaign[]>([]);

  useEffect(() => {
    saveSessionDraft(PROMOTE_DRAFT_KEY, {
      selectedPlatformGroup,
      selectedTypeId: selectedType.id,
      watchDurationSeconds,
      targetUrls,
      targetCount,
      isBoosted,
      applyReturnVoucher,
      showPaymentDialog,
    });
  }, [
    selectedPlatformGroup,
    selectedType.id,
    watchDurationSeconds,
    targetUrls,
    targetCount,
    isBoosted,
    applyReturnVoucher,
    showPaymentDialog,
  ]);

  const pollingCancelRef = useRef(false);
  const fetchedCampaignsUidRef = useRef<string | null>(null);
  const autoApprovalRef = useRef(autoApprovalState);
  autoApprovalRef.current = autoApprovalState;
  const serverPricingPlansRef = useRef<adminApi.PricingPlanDto[]>(serverPricingPlans);
  serverPricingPlansRef.current = serverPricingPlans;
  const hasLiveFirestoreRatesRef = useRef(false);

  useEffect(() => {
    fetchedCampaignsUidRef.current = null;
    setCampaigns([]);
  }, [userId]);

  const resolvePlan = useCallback(
    (type: CampaignTypeConfig, plans?: adminApi.PricingPlanDto[]): ResolvedPlanConfig => {
      const source = plans ?? serverPricingPlans;
      const dto = source.find(
        (p) =>
          p.id.toLowerCase() === type.serviceId.toLowerCase() ||
          findCampaignTypeByServiceId(p.id)?.id === type.id
      );
      return resolvePlanFromDto(type, dto);
    },
    [serverPricingPlans]
  );

  const resolvePlanStable = useCallback(
    (type: CampaignTypeConfig, plans?: adminApi.PricingPlanDto[]): ResolvedPlanConfig => {
      const source = plans ?? serverPricingPlansRef.current;
      const dto = source.find(
        (p) =>
          p.id.toLowerCase() === type.serviceId.toLowerCase() ||
          findCampaignTypeByServiceId(p.id)?.id === type.id
      );
      return resolvePlanFromDto(type, dto);
    },
    []
  );

  const activePlanConfig = useMemo(() => resolvePlan(selectedType), [resolvePlan, selectedType]);
  const subtotalPrice = useMemo(
    () => calculateBasePricePKR(targetCount, activePlanConfig, watchDurationSeconds),
    [targetCount, activePlanConfig, watchDurationSeconds]
  );
  const taxPrice = useMemo(
    () => roundPkr(subtotalPrice * (activePlanConfig.taxPercent / 100)),
    [subtotalPrice, activePlanConfig.taxPercent]
  );
  const boostFee = isBoosted ? MASTER_BOOST_FEE_PKR : 0;
  const totalPrice = useMemo(
    () => roundPkr(subtotalPrice + taxPrice + boostFee),
    [subtotalPrice, taxPrice, boostFee]
  );
  const goldenCardDiscount = useMemo(
    () => calculateGoldenCardDiscount(totalPrice, goldenCardStatus, goldenCardConfig, 'packages'),
    [totalPrice, goldenCardStatus, goldenCardConfig]
  );
  const voucherDiscount = useMemo(
    () =>
      calculateReturnVoucherDiscount(
        goldenCardDiscount.finalPayablePKR,
        returnVoucherBalancePkr,
        voucherMaxDiscountPct,
        applyReturnVoucher
      ),
    [goldenCardDiscount.finalPayablePKR, returnVoucherBalancePkr, voucherMaxDiscountPct, applyReturnVoucher]
  );
  const finalPayablePrice = voucherDiscount.finalPayablePKR;

  const refreshUserCampaigns = useCallback(
    async (force = false) => {
      if (!isFirebaseUser || !userId || !fsService.isCloudUserVerified(userId)) {
        return;
      }
      if (!force && fetchedCampaignsUidRef.current === userId) return;
      fetchedCampaignsUidRef.current = userId;

      const fsCampaigns = await fsService.fetchUserCampaignsOnce(userId);
      const mapped: ClientCampaign[] = fsCampaigns.map((fc) => {
        const type = findCampaignTypeByServiceId(fc.serviceId) || CAMPAIGN_TYPES[1];
        const plan = resolvePlanStable(type);
        const status = resolveCampaignStatus(fc.status);
        const isGift =
          fc.isGiftCampaign ||
          fc.paymentMethod.toLowerCase() === 'admin free gift' ||
          fc.chargedAmountPKR === 0;
        const urls = normalizeTargetUrlsList(fc.targetUrls, fc.targetUrl);
        return {
          id: fc.id,
          type,
          targetUrl: urls[0] || fc.targetUrl,
          targetUrls: urls.length > 0 ? urls : undefined,
          targetCount: Math.max(1, fc.targetQuantity),
          deliveredCount: Math.max(0, fc.currentProgress),
          subtotalPkr: fc.basePricePKR,
          taxPercent: fc.taxPercent ?? plan.taxPercent,
          taxPkr: fc.taxAmountPKR,
          isBoosted: fc.isBoostedCampaign,
          boostFeePkr: fc.boostingFeePKR,
          totalPricePkr: fc.totalPayablePKR,
          chargedAmountPKR: fc.chargedAmountPKR ?? fc.totalPayablePKR,
          isGiftCampaign: isGift,
          paymentMethod: fc.paymentMethod || (isGift ? 'Admin Free Gift' : 'Easypaisa Wallet'),
          senderAccountTitle: fc.senderAccountTitle || fc.clientName,
          senderAccountNumber: fc.senderAccountNumber,
          transactionId: fc.transactionId,
          receiptUploaded: Boolean(fc.paymentProofImage || fc.paymentReceiptUrl),
          receiptUri: fc.paymentReceiptUrl || fc.paymentProofImage || null,
          status,
          createdAtMillis: fc.createdAt ? fc.createdAt.toDate().getTime() : Date.now(),
          paidViaWallet: fc.paidViaWallet,
          paymentSource: fc.paymentSource,
          rawStatus: fc.rawStatus,
          rejectionReason: fc.rejectionReason,
          hasPurchasedMin200Package: fc.hasPurchasedMin200Package,
          durationSeconds: fc.durationSeconds,
        };
      });
      setCampaigns(mapped);

      const curPoll = autoApprovalRef.current;
      if (curPoll.kind === 'polling') {
        const liveMatch = mapped.find(
          (c) =>
            (c.id.toLowerCase() === curPoll.campaignId.toLowerCase() ||
              c.transactionId.toLowerCase() === curPoll.transactionId.toLowerCase()) &&
            c.status === CampaignStatus.RUNNING
        );
        if (liveMatch) {
          pollingCancelRef.current = true;
          setAutoApprovalState({
            kind: 'verified',
            campaignId: liveMatch.id,
            transactionId: liveMatch.transactionId,
            serviceTitle: liveMatch.type.title,
            targetQuantity: liveMatch.targetCount,
            message: '✅ Payment Verified! Aapki campaign live chal chuki hai!',
          });
        } else {
          const rejectedMatch = mapped.find(
            (c) =>
              (c.id.toLowerCase() === curPoll.campaignId.toLowerCase() ||
                c.transactionId.toLowerCase() === curPoll.transactionId.toLowerCase()) &&
              c.status === CampaignStatus.REJECTED
          );
          if (rejectedMatch) {
            pollingCancelRef.current = true;
            setAutoApprovalState({
              kind: 'pending_manual',
              campaignId: rejectedMatch.id,
              transactionId: rejectedMatch.transactionId,
              reason: rejectedMatch.rejectionReason
                ? `❌ Order Rejected: ${rejectedMatch.rejectionReason}`
                : '❌ Admin ne yeh order reject/cancel kar diya hai.',
            });
          }
        }
      }
    },
    [isFirebaseUser, userId, resolvePlanStable]
  );

  // Live Firestore pricing catalog across ALL auth modes (APK, EXE, Web)
  useEffect(() => {
    const unsub = fsService.observePricingCatalog((fsPlans, meta) => {
      if (meta?.source === 'firestore') {
        hasLiveFirestoreRatesRef.current = true;
      }
      const active = fsPlans.filter((p) => p.isActive);
      if (active.length) {
        setServerPricingPlans(active);
      }
    });
    return () => {
      unsub();
    };
  }, []);

  // On-demand campaign history fetch ONLY when PROMOTE tab is opened
  useEffect(() => {
    if (isActiveTab && isFirebaseUser && userId && fsService.isCloudUserVerified(userId)) {
      void refreshUserCampaigns(false);
    }
  }, [isActiveTab, isFirebaseUser, userId, refreshUserCampaigns]);

  // API Pricing & user campaigns fallback
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const plans = await adminApi.fetchPricingPlans();
      if (!cancelled && plans.length && !hasLiveFirestoreRatesRef.current) {
        setServerPricingPlans(plans);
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
      if (isActiveTab && !isFirebaseUser && userId) {
        const remote = await adminApi.fetchAllCampaigns();
        if (cancelled) return;
        const mine = remote.filter((dto) => {
          const matchesUid = Boolean(dto.ownerUid && dto.ownerUid === userId);
          const matchesEmail = Boolean(
            dto.clientEmail && userEmail && dto.clientEmail.toLowerCase() === userEmail.toLowerCase()
          );
          const noOwner = !dto.ownerUid && !dto.clientEmail;
          return matchesUid || matchesEmail || noOwner;
        });
        if (mine.length) {
          const mapped: ClientCampaign[] = mine.map((dto) => {
            const type = findCampaignTypeByServiceId(safeStr(dto.serviceId)) || CAMPAIGN_TYPES[1];
            const plan = resolvePlanStable(type, plans);
            const status = resolveCampaignStatus(safeStr(dto.status));
            const chargedVal =
              dto.chargedAmountPKR !== undefined ? safeNum(dto.chargedAmountPKR, 0) : null;
            const total = chargedVal ?? safeNum(dto.totalCostPKR, 0);
            const payMethod = safeStr(dto.paymentMethod);
            const isGift =
              Boolean(dto.isGiftCampaign) ||
              payMethod.toLowerCase() === 'admin free gift' ||
              chargedVal === 0;
            const proofImg = safeStr(dto.paymentProofImage) || null;
            const receiptUrl = safeStr(dto.paymentReceiptUrl) || null;
            const urls = normalizeTargetUrlsList(dto.targetUrls, safeStr(dto.targetUrl));
            return {
              id: safeStr(dto.id, `cmp_${Math.random().toString(36).slice(2, 8)}`),
              type,
              targetUrl: urls[0] || safeStr(dto.targetUrl),
              targetUrls: urls.length > 0 ? urls : undefined,
              targetCount: Math.max(1, safeNum(dto.targetQuantity, 1000)),
              deliveredCount: Math.max(0, safeNum(dto.currentProgress, 0)),
              subtotalPkr: safeNum(dto.basePricePKR, 0),
              taxPercent: plan.taxPercent,
              taxPkr: safeNum(dto.taxAmountPKR, 0),
              isBoosted: Boolean(dto.isBoostedCampaign),
              boostFeePkr: safeNum(dto.boostingFeePKR, 0),
              totalPricePkr: total,
              chargedAmountPKR: chargedVal ?? total,
              isGiftCampaign: isGift,
              paymentMethod: payMethod || (isGift ? 'Admin Free Gift' : 'Easypaisa Wallet'),
              senderAccountTitle: safeStr(dto.senderAccountTitle),
              senderAccountNumber: safeStr(dto.senderAccountNumber),
              transactionId: safeStr(dto.transactionId),
              receiptUploaded: Boolean(proofImg || receiptUrl),
              receiptUri: receiptUrl || proofImg || null,
              status,
              rawStatus: safeStr(dto.status),
              rejectionReason: safeStr(dto.rejectionReason) || undefined,
              createdAtMillis: Date.now(),
              durationSeconds:
                typeof dto.durationSeconds === 'number' && dto.durationSeconds > 0
                  ? Math.round(dto.durationSeconds)
                  : undefined,
            };
          });
          setCampaigns((prev) => {
            const byId = new Set(mapped.map((m) => m.id));
            return [...mapped, ...prev.filter((p) => !byId.has(p.id))];
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isActiveTab, userId, userEmail, isFirebaseUser, resolvePlanStable]);

  // Debounced server quote refresh (only while PROMOTE tab is active)
  useEffect(() => {
    if (!isActiveTab || targetCount <= 0) return;
    const handle = window.setTimeout(() => {
      void adminApi
        .fetchPricingQuote(activePlanConfig.serviceId, targetCount, isBoosted)
        .then((quote) => {
          if (quote) setServerQuote(quote);
        });
    }, 260);
    return () => window.clearTimeout(handle);
  }, [isActiveTab, activePlanConfig.serviceId, targetCount, isBoosted]);

  const selectCampaignType = useCallback(
    (type: CampaignTypeConfig) => {
      setSelectedType(type);
      setWatchDurationSeconds(getDefaultWatchDurationSeconds(type.serviceId));
      const resolved = resolvePlan(type);
      const initialQty = Math.min(
        resolved.maxQuantity,
        Math.max(resolved.minQuantity, type.defaultQuantity || type.minCount || resolved.minQuantity)
      );
      setTargetCount(initialQty);
      setTargetCountString(String(initialQty));
      if (!supportsMultipleVideoLinks(type.serviceId)) {
        setTargetUrls((prev) => [prev[0] || '']);
      }
    },
    [resolvePlan]
  );

  const selectWatchDuration = useCallback(
    (seconds: VideoWatchDurationSeconds) => {
      setWatchDurationSeconds(seconds);
      if (
        selectedType.id === 'YT_VIEWS_30S' ||
        selectedType.id === 'YT_VIEWS_60S' ||
        selectedType.id === 'YT_VIEWS_120S'
      ) {
        const nextTypeId = `YT_VIEWS_${seconds}S`;
        const nextType = CAMPAIGN_TYPES.find((c) => c.id === nextTypeId);
        if (nextType && nextType.id !== selectedType.id) {
          setSelectedType(nextType);
          const resolved = resolvePlan(nextType);
          const clamped = Math.min(
            resolved.maxQuantity,
            Math.max(resolved.minQuantity, targetCount || resolved.minQuantity)
          );
          setTargetCount(clamped);
          setTargetCountString(String(clamped));
        }
      }
    },
    [selectedType.id, resolvePlan, targetCount]
  );

  const detectAndSwitchForUrl = useCallback(
    (rawUrl: string, allowGenericSearchCtr: boolean) => {
      const trimmed = (rawUrl || '').trim();
      if (trimmed.length < 7) return;
      if (selectedType.platformGroup === ServicePlatformGroup.BANNER_ADS) return;

      const detected = detectPlatformFromUrl(trimmed);
      if (!detected) return;
      if (!detected.isExplicitDomain && !allowGenericSearchCtr) return;

      const currentCheck = validateUrlMatchesCampaignType(trimmed, selectedType);
      if (currentCheck.valid) return;

      const recommended = CAMPAIGN_TYPES.find((c) => c.id === detected.recommendedTypeId);
      if (!recommended) return;

      setSelectedPlatformGroup(recommended.platformGroup);
      setSelectedType(recommended);
      setWatchDurationSeconds(getDefaultWatchDurationSeconds(recommended.serviceId));
      const resolved = resolvePlan(recommended);
      const initialQty = Math.min(
        resolved.maxQuantity,
        Math.max(resolved.minQuantity, recommended.defaultQuantity || recommended.minCount || resolved.minQuantity)
      );
      setTargetCount(initialQty);
      setTargetCountString(String(initialQty));
      if (!supportsMultipleVideoLinks(recommended.serviceId)) {
        setTargetUrls([trimmed]);
      }
      setToastMessage(
        `✨ Auto-detected ${detected.platformLabel} link — "${detected.tabLabel}" tab select ho gaya!`
      );
    },
    [selectedType, resolvePlan]
  );

  const setTargetUrl = useCallback(
    (url: string) => {
      setTargetUrls((prev) => [url, ...prev.slice(1)]);
      const looksCompleteUrl = /^https?:\/\/[^/\s]+\.[a-z]{2,}/i.test(url.trim());
      detectAndSwitchForUrl(url, looksCompleteUrl);
    },
    [detectAndSwitchForUrl]
  );

  const updateTargetUrlAt = useCallback(
    (index: number, value: string) => {
      setTargetUrls((prev) => prev.map((item, idx) => (idx === index ? value : item)));
      const looksCompleteUrl = /^https?:\/\/[^/\s]+\.[a-z]{2,}/i.test(value.trim());
      detectAndSwitchForUrl(value, looksCompleteUrl);
    },
    [detectAndSwitchForUrl]
  );

  const handleTargetUrlPaste = useCallback(
    (rawPastedText: string) => {
      detectAndSwitchForUrl(rawPastedText, true);
    },
    [detectAndSwitchForUrl]
  );

  const addTargetUrlInput = useCallback(() => {
    setTargetUrls((prev) => {
      if (prev.length >= MAX_MULTI_VIDEO_LINKS) return prev;
      return [...prev, ''];
    });
  }, []);

  const removeTargetUrlInput = useCallback((index: number) => {
    setTargetUrls((prev) => {
      if (prev.length <= 1) return [''];
      return prev.filter((_, idx) => idx !== index);
    });
  }, []);

  const onTargetCountStringChanged = useCallback(
    (input: string) => {
      const digits = input.replace(/\D/g, '');
      setTargetCountString(digits);
      const parsed = parseInt(digits, 10);
      if (!Number.isNaN(parsed) && parsed >= activePlanConfig.minQuantity) {
        setTargetCount(Math.min(parsed, activePlanConfig.maxQuantity));
      } else {
        setTargetCount(0);
      }
    },
    [activePlanConfig.minQuantity, activePlanConfig.maxQuantity]
  );

  const onSliderQuantityChanged = useCallback(
    (rawVal: number) => {
      const { minQuantity, maxQuantity } = activePlanConfig;
      const clamped = Math.min(maxQuantity, Math.max(minQuantity, Math.round(rawVal)));
      setTargetCount(clamped);
      setTargetCountString(String(clamped));
    },
    [activePlanConfig]
  );

  const addCountPreset = useCallback(
    (delta: number) => {
      const base = targetCount > 0 ? targetCount : 0;
      const next = Math.min(
        activePlanConfig.maxQuantity,
        Math.max(activePlanConfig.minQuantity, Math.round(base + delta))
      );
      setTargetCount(next);
      setTargetCountString(String(next));
    },
    [activePlanConfig, targetCount]
  );

  const openPaymentModal = useCallback(() => {
    if (isSuspended) {
      setToastMessage('Account suspended: Official WhatsApp Support se rabta karein.');
      return;
    }
    const isMulti = supportsMultipleVideoLinks(activePlanConfig.serviceId);
    const activeSlice = isMulti ? targetUrls : [targetUrls[0] || ''];
    const cleanedUrls = normalizeTargetUrlsList(activeSlice);
    if (cleanedUrls.length === 0) {
      setToastMessage(
        isMulti
          ? 'Kam az kam 1 Video / Reel link darj karein (5 se 10 links recommended hain).'
          : 'Please enter target link / URL'
      );
      return;
    }
    if (cleanedUrls.some((u) => u.length < 4)) {
      setToastMessage('Har link valid URL hona chahiye (e.g. https://...)');
      return;
    }
    for (const u of cleanedUrls) {
      const check = validateUrlMatchesCampaignType(u, selectedType);
      if (!check.valid) {
        setToastMessage(
          check.reason ||
            'Is link ka platform selected tab se match nahi karta. Sahih tab select karein.'
        );
        return;
      }
    }
    if (
      activePlanConfig.serviceId.toLowerCase() === 'trustpilot-reviews' &&
      !isValidTrustpilotReviewUrl(cleanedUrls[0])
    ) {
      setToastMessage(
        'Please enter a valid Trustpilot business review URL (e.g. https://www.trustpilot.com/review/yourbusiness.com).'
      );
      return;
    }
    const normalizedQty = Math.round(targetCount);
    if (!Number.isFinite(normalizedQty) || normalizedQty < activePlanConfig.minQuantity) {
      setToastMessage(`Minimum quantity is ${activePlanConfig.minQuantity} ${activePlanConfig.unitLabel}`);
      return;
    }
    setShowPaymentDialog(true);
  }, [isSuspended, targetUrls, targetCount, activePlanConfig, selectedType]);

  const markCampaignActive = useCallback((localId: string, serverId: string) => {
    setCampaigns((prev) =>
      prev.map((c) =>
        c.id === localId || c.id === serverId
          ? {
              ...c,
              id: serverId,
              status: CampaignStatus.RUNNING,
              deliveredCount: Math.max(1, Math.floor(c.targetCount * 0.05)),
            }
          : c
      )
    );
  }, []);

  const submitCampaignOrder = useCallback(
    async (paramsSubmit: {
      paymentMethod: string;
      transactionId: string;
      receiptUploaded: boolean;
      senderAccountNumber: string;
      senderAccountTitle: string;
      receiptUri: string | null;
      isFreeGrant?: boolean;
      isWalletPay?: boolean;
      walletPayMode?: 'total' | 'deposit';
    }): Promise<boolean> => {
      if (isSuspended) {
        setToastMessage('Account suspended: Official WhatsApp Support se rabta karein.');
        return false;
      }

      if (isFirebaseUser) {
        const fbUser = await ensureFirebaseAuth().catch(() => null);
        if (!fbUser || fbUser.isAnonymous) {
          console.error('[CampaignSubmit] Auth not ready before submit:', {
            signedIn: Boolean(fbUser),
            isAnonymous: fbUser?.isAnonymous ?? null,
            userId,
          });
          setToastMessage(
            fbUser?.isAnonymous
              ? 'Permission denied: Verified Google account se sign-in kar ke campaign submit karein.'
              : 'Auth session abhi ready nahi hui. Dobara Google Sign-In karein aur phr submit karein.'
          );
          return false;
        }
      }

      const isFreeLaunch =
        freeMonetizationEnabled &&
        (Boolean(paramsSubmit.isFreeGrant) ||
          paramsSubmit.paymentMethod === 'FREE_MONETIZATION');
      const isWalletPay = !isFreeLaunch && Boolean(paramsSubmit.isWalletPay);
      const isDepositWalletPay =
        isWalletPay &&
        (paramsSubmit.walletPayMode === 'deposit' || !allowEarningsPromotion);
      if (isWalletPay && !isDepositWalletPay && !allowEarningsPromotion) {
        setToastMessage('Earnings se promotion filhaal Admin ne band ki hui hai.');
        return false;
      }
      if (
        isFreeLaunch &&
        typeof freePackageLimit === 'number' &&
        freePackageLimit > 0
      ) {
        const usedFreeCount = campaigns.filter(
          (c) =>
            c.transactionId === FREE_MONETIZATION_TID ||
            c.transactionId.toUpperCase().startsWith('FREE-') ||
            c.paymentMethod === 'FREE_MONETIZATION' ||
            c.isGiftCampaign
        ).length;
        if (usedFreeCount >= freePackageLimit) {
          setToastMessage(
            `Free package limit poori ho chuki hai (${usedFreeCount}/${freePackageLimit}).`
          );
          return false;
        }
      }

      const orderedQuantity = Math.max(activePlanConfig.minQuantity, Math.round(targetCount));
      const rawSubtotal = calculateBasePricePKR(
        orderedQuantity,
        activePlanConfig,
        watchDurationSeconds
      );
      const taxPct = isFreeLaunch ? 0 : activePlanConfig.taxPercent;
      const subtotal = isFreeLaunch ? 0 : rawSubtotal;
      const tax = isFreeLaunch ? 0 : roundPkr(rawSubtotal * (taxPct / 100));
      const boost = isFreeLaunch ? 0 : isBoosted ? MASTER_BOOST_FEE_PKR : 0;
      const originalTotal = isFreeLaunch ? 0 : roundPkr(subtotal + tax + boost);
      const discountCalc = isFreeLaunch
        ? calculateGoldenCardDiscount(0, null, goldenCardConfig, 'packages')
        : calculateGoldenCardDiscount(originalTotal, goldenCardStatus, goldenCardConfig, 'packages');
      const voucherCalc = isFreeLaunch
        ? calculateReturnVoucherDiscount(0, 0, voucherMaxDiscountPct, false)
        : calculateReturnVoucherDiscount(
            discountCalc.finalPayablePKR,
            returnVoucherBalancePkr,
            voucherMaxDiscountPct,
            applyReturnVoucher
          );
      const total = isFreeLaunch ? 0 : voucherCalc.finalPayablePKR;

      if (isWalletPay) {
        if (isDepositWalletPay && total > depositBalancePkr + 0.001) {
          setToastMessage(
            `Insufficient Deposit Balance (Deposit Bal: Rs. ${depositBalancePkr.toFixed(0)}, Required: Rs. ${total.toFixed(0)}).`
          );
          return false;
        }
        if (!isDepositWalletPay && total > walletBalancePkr + 0.001) {
          setToastMessage(
            `Insufficient Wallet Balance (Balance: Rs. ${walletBalancePkr.toFixed(0)}, Required: Rs. ${total.toFixed(0)}).`
          );
          return false;
        }
      }

      const localDocId = `cmp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const resolvedTid = isFreeLaunch
        ? paramsSubmit.transactionId.trim().toUpperCase().startsWith('FREE-') &&
          paramsSubmit.transactionId.trim().toUpperCase() !== FREE_MONETIZATION_TID
          ? paramsSubmit.transactionId.trim()
          : `FREE-${Date.now()}`
        : isWalletPay
          ? `${isDepositWalletPay ? 'DEPOSIT' : 'WALLET'}-${localDocId.slice(-10).toUpperCase()}`
          : paramsSubmit.transactionId.trim();
      const resolvedPaymentMethod = isFreeLaunch
        ? 'FREE_MONETIZATION'
        : isWalletPay
          ? isDepositWalletPay
            ? 'Deposit Wallet'
            : 'Boss Social Wallet'
          : paramsSubmit.paymentMethod;
      const resolvedPaymentSource = isWalletPay
        ? isDepositWalletPay
          ? 'WALLET_DEPOSIT'
          : 'WALLET_TOTAL'
        : undefined;
      const resolvedSenderTitle = isFreeLaunch
        ? (userName || userEmail || 'Free Monetization Member').trim()
        : isWalletPay
          ? (userName || userEmail || 'Wallet Member').trim()
          : paramsSubmit.senderAccountTitle.trim() || 'Client Title';
      const resolvedSenderNumber = isFreeLaunch
        ? 'FREE-GRANT'
        : isWalletPay
          ? `${isDepositWalletPay ? 'DEPOSIT' : 'WALLET'}:${(userId || 'user').slice(0, 16)}`
          : paramsSubmit.senderAccountNumber.trim();

      if (!resolvedTid) {
        setToastMessage('Please enter Transaction ID (TID)');
        return false;
      }
      if (!resolvedSenderNumber) {
        setToastMessage('Please enter your Sender Mobile/Account Number');
        return false;
      }
      const isMulti = supportsMultipleVideoLinks(activePlanConfig.serviceId);
      const cleanedTargetUrls = normalizeTargetUrlsList(
        isMulti ? targetUrls : [targetUrls[0] || ''],
        targetUrl.trim()
      );
      if (cleanedTargetUrls.length === 0) {
        setToastMessage('Please enter target link / URL');
        return false;
      }
      for (const u of cleanedTargetUrls) {
        const check = validateUrlMatchesCampaignType(u, selectedType);
        if (!check.valid) {
          setToastMessage(
            check.reason ||
              'Is link ka platform selected tab se match nahi karta. Sahih tab select karein.'
          );
          return false;
        }
      }
      const primaryTargetUrl = cleanedTargetUrls[0] || targetUrl.trim();
      if (
        activePlanConfig.serviceId.toLowerCase() === 'trustpilot-reviews' &&
        !isValidTrustpilotReviewUrl(primaryTargetUrl)
      ) {
        setToastMessage(
          'Please enter a valid Trustpilot business review URL (e.g. https://www.trustpilot.com/review/yourbusiness.com).'
        );
        return false;
      }

      const resolvedDurationSeconds = supportsVideoWatchDurationSelection(selectedType)
        ? watchDurationSeconds
        : undefined;

      const newCampaign: ClientCampaign = {
        id: localDocId,
        type: selectedType,
        targetUrl: primaryTargetUrl,
        targetUrls: cleanedTargetUrls,
        targetCount: orderedQuantity,
        deliveredCount: 0,
        subtotalPkr: subtotal,
        taxPercent: taxPct,
        taxPkr: tax,
        isBoosted,
        boostFeePkr: boost,
        totalPricePkr: total,
        chargedAmountPKR: total,
        isGiftCampaign: isFreeLaunch,
        paymentMethod: resolvedPaymentMethod,
        senderAccountTitle: resolvedSenderTitle,
        senderAccountNumber: resolvedSenderNumber,
        transactionId: resolvedTid,
        receiptUploaded: isFreeLaunch ? false : paramsSubmit.receiptUploaded,
        receiptUri: isFreeLaunch ? null : paramsSubmit.receiptUri,
        status: CampaignStatus.PENDING_VERIFICATION,
        createdAtMillis: Date.now(),
        originalTotalPkr: originalTotal,
        goldenCardDiscountPct: discountCalc.discountPct,
        goldenCardDiscountPkr: discountCalc.discountPKR,
        goldenCardQuotaUsedPkr: discountCalc.quotaConsumedPKR,
        voucherDiscountPkr: voucherCalc.appliedDiscountPKR,
        paidViaWallet: isWalletPay,
        paymentSource: resolvedPaymentSource,
        hasPurchasedMin200Package: !isFreeLaunch && total >= 200,
        durationSeconds: resolvedDurationSeconds,
      };

      setCampaigns((prev) => [newCampaign, ...prev]);
      setShowPaymentDialog(false);
      setTargetUrls(['']);
      clearSessionDraft(PROMOTE_DRAFT_KEY);

      if (!isWalletPay) {
        pollingCancelRef.current = false;
        setAutoApprovalState({
          kind: 'polling',
          campaignId: newCampaign.id,
          transactionId: newCampaign.transactionId,
          paymentMethod: resolvedPaymentMethod,
          amountPkr: total,
          serviceTitle: `${getCampaignDisplayTitle(selectedType)}${resolvedDurationSeconds ? ` (${resolvedDurationSeconds}s)` : ''}`,
          elapsedSeconds: 0,
          totalWaitSeconds: isFreeLaunch ? 15 : 60,
          statusMessage: isFreeLaunch
            ? 'Free Monetization Grant campaign submit ho rahi hai (Rs. 0 • No TID required)...'
            : 'Payment check ho rahi hai... Barah-e-karam 30 se 60 seconds intezar karein. Aapka order bank email verify hote hi khud ba khud Live ho jayega.',
        });
      }

      const proofImage =
        !isFreeLaunch && paramsSubmit.receiptUri && paramsSubmit.receiptUri.startsWith('data:image')
          ? paramsSubmit.receiptUri
          : `data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/proof_${newCampaign.transactionId}`;

      if (!isFreeLaunch) {
        const quote = await adminApi.fetchPricingQuote(
          activePlanConfig.serviceId,
          orderedQuantity,
          isBoosted
        );
        if (quote) {
          setServerQuote(quote);
          const quotedTotal = quote.totalPayablePKR || quote.totalCostPKR || 0;
          if (quotedTotal > 0 && !isComboCampaignServiceId(activePlanConfig.serviceId)) {
            setAutoApprovalState((prev) =>
              prev.kind === 'polling' ? { ...prev, amountPkr: roundPkr(quotedTotal) } : prev
            );
          }
        }
      }

      const formatSubmitError = (err: unknown): string => {
        const fbCode =
          typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : '';
        const fbMsg = err instanceof Error ? err.message : String(err || 'Unknown error');
        const lowerMsg = fbMsg.toLowerCase();
        if (
          fbCode.includes('permission-denied') ||
          lowerMsg.includes('permission denied') ||
          lowerMsg.includes('missing or insufficient permissions')
        ) {
          return fbMsg.startsWith('Permission denied (')
            ? fbMsg
            : `Permission denied (${fbCode || 'permission-denied'}): ${fbMsg}`;
        }
        if (
          fbCode.includes('unauthenticated') ||
          lowerMsg.includes('auth session')
        ) {
          return `Auth not ready (${fbCode || 'unauthenticated'}): ${fbMsg}`;
        }
        if (
          fbCode.includes('unavailable') ||
          lowerMsg.includes('client is offline') ||
          lowerMsg.includes('offline')
        ) {
          return `Network offline (${fbCode || 'unavailable'}): Internet/Firestore connection check kar ke dubara try karein.`;
        }
        if (fbCode) {
          return `Campaign submit failed (${fbCode}): ${fbMsg}`;
        }
        return `Campaign submit failed: ${fbMsg}`;
      };

      let firestoreSaved = false;
      let lastFirestoreError: unknown = null;
      const baseDisplayTitle = getCampaignDisplayTitle(selectedType);
      try {
        await fsService.createCampaignInFirestore(
          {
            title:
              resolvedDurationSeconds && !baseDisplayTitle.includes(`${resolvedDurationSeconds}s`)
                ? `${baseDisplayTitle} (${resolvedDurationSeconds}s Watch) Promotion`
                : `${baseDisplayTitle} Promotion`,
            channelOrAppName: userName || '@BossClient',
            targetUrl: newCampaign.targetUrl,
            targetUrls: cleanedTargetUrls,
            serviceId: activePlanConfig.serviceId,
            platform: mapPlatformGroupToApiString(selectedType.platformGroup),
            targetQuantity: orderedQuantity,
            currentProgress: 0,
            basePricePKR: subtotal,
            taxPercent: taxPct,
            taxAmountPKR: tax,
            boostingFeePKR: boost,
            totalPayablePKR: total,
            chargedAmountPKR: total,
            amountPaidPKR: isFreeLaunch ? 0 : total,
            clientName: userName || newCampaign.senderAccountTitle,
            clientEmail: userEmail || '',
            userEmail: userEmail || '',
            paymentMethod: resolvedPaymentMethod,
            transactionId: newCampaign.transactionId,
            senderAccountTitle: newCampaign.senderAccountTitle,
            senderAccountNumber: newCampaign.senderAccountNumber,
            paymentProofImage: isFreeLaunch ? undefined : proofImage,
            paymentReceiptUrl:
              !isFreeLaunch && paramsSubmit.receiptUri && paramsSubmit.receiptUri.startsWith('http')
                ? paramsSubmit.receiptUri
                : undefined,
            isBoostedCampaign: isBoosted,
            isGiftCampaign: isFreeLaunch,
            isFreeCampaign: isFreeLaunch,
            status: 'pending_approval',
            autoHidden: false,
            originalTotalPKR: originalTotal,
            goldenCardDiscountPct: discountCalc.discountPct > 0 ? discountCalc.discountPct : undefined,
            goldenCardDiscountPKR: discountCalc.discountPKR > 0 ? discountCalc.discountPKR : undefined,
            goldenCardDiscountAppliedPKR:
              discountCalc.discountPKR > 0 ? discountCalc.discountPKR : undefined,
            goldenCardTierUsed:
              discountCalc.discountPKR > 0 && discountCalc.tierUsed
                ? discountCalc.tierUsed
                : undefined,
            goldenCardQuotaUsedPKR:
              discountCalc.quotaConsumedPKR > 0 ? discountCalc.quotaConsumedPKR : undefined,
            voucherDiscountPKR:
              voucherCalc.appliedDiscountPKR > 0 ? voucherCalc.appliedDiscountPKR : undefined,
            paidViaWallet: isWalletPay || undefined,
            paymentSource: resolvedPaymentSource,
            depositAvailablePKR: isDepositWalletPay ? depositBalancePkr : undefined,
            durationSeconds: resolvedDurationSeconds,
          },
          localDocId
        );
        firestoreSaved = true;
        void refreshUserCampaigns(true);
      } catch (err) {
        lastFirestoreError = err;
        console.error('Firestore campaign save failed:', err);
      }

      if (!firestoreSaved) {
        pollingCancelRef.current = true;
        setCampaigns((prev) => prev.filter((c) => c.id !== localDocId));
        setAutoApprovalState({ kind: 'idle' });
        setToastMessage(formatSubmitError(lastFirestoreError));
        return false;
      }

      const serverId = localDocId;

      if (isWalletPay) {
        pollingCancelRef.current = true;
        setAutoApprovalState({ kind: 'idle' });
        setToastMessage(
          `✅ Rs. ${total.toLocaleString('en-PK')} ${isDepositWalletPay ? 'Deposit Wallet' : 'Boss Social Wallet'} se deduct ho gaye! Campaign Live Orders mein submit ho gayi hai${total >= 200 ? ' aur Withdraw Unlock active ho gaya hai' : ''}.`
        );
        return true;
      }

      if (isFreeLaunch) {
        setAutoApprovalState({
          kind: 'pending_manual',
          campaignId: serverId,
          transactionId: newCampaign.transactionId,
          reason:
            'Aapki Free Monetization campaign (Rs. 0 • FREE_MONETIZATION) successfully submit ho gayi hai aur Admin approval ke liye queue mein hai.',
        });
        setToastMessage('✅ Free Monetization campaign submitted for Admin approval!');
        return true;
      }

      let elapsed = 0;
      let isLive = false;
      while (elapsed < 60 && !pollingCancelRef.current) {
        await new Promise((r) => window.setTimeout(r, 1000));
        if (pollingCancelRef.current) break;
        elapsed += 1;
        setAutoApprovalState((prev) =>
          prev.kind === 'polling'
            ? { ...prev, campaignId: serverId, elapsedSeconds: elapsed }
            : prev
        );
        if (elapsed === 5 || elapsed % 10 === 0) {
          const st = await adminApi.checkCampaignStatusApi(serverId, newCampaign.transactionId);
          if (st) {
            const resolvedSt = resolveCampaignStatus(st);
            if (resolvedSt === CampaignStatus.RUNNING) {
              isLive = true;
              break;
            }
            if (resolvedSt === CampaignStatus.REJECTED) {
              pollingCancelRef.current = true;
              void refreshUserCampaigns(true);
              setAutoApprovalState({
                kind: 'pending_manual',
                campaignId: serverId,
                transactionId: newCampaign.transactionId,
                reason: '❌ Admin ne yeh order reject/cancel kar diya hai.',
              });
              break;
            }
          }
          if (isFirebaseUser && elapsed % 15 === 0) {
            void refreshUserCampaigns(true);
          }
        }
      }

      if (pollingCancelRef.current) return true;
      if (isLive) {
        markCampaignActive(localDocId, serverId);
        setAutoApprovalState({
          kind: 'verified',
          campaignId: serverId,
          transactionId: newCampaign.transactionId,
          serviceTitle: selectedType.title,
          targetQuantity: newCampaign.targetCount,
          message: '✅ Payment Verified! Aapki campaign live chal chuki hai!',
        });
      } else {
        setAutoApprovalState((prev) =>
          prev.kind === 'polling'
            ? {
                kind: 'pending_manual',
                campaignId: serverId,
                transactionId: newCampaign.transactionId,
                reason: isFreeLaunch
                  ? "Aapki Free Monetization campaign (Rs. 0 • Admin Free Grant) successfully submit ho gayi hai aur Admin approval ke liye queue mein hai."
                  : "Aapka order 'Pending' par save kar liya gaya hai. Chunkay TID bank email se foran match nahi hui, yeh order Admin panel par chala gaya hai jahan manual review kar ke approve kiya jaye ga.",
              }
            : prev
        );
      }
      return true;
    },
    [
      isSuspended,
      freeMonetizationEnabled,
      freePackageLimit,
      allowEarningsPromotion,
      walletBalancePkr,
      depositBalancePkr,
      goldenCardStatus,
      goldenCardConfig,
      returnVoucherBalancePkr,
      voucherMaxDiscountPct,
      applyReturnVoucher,
      campaigns,
      targetCount,
      activePlanConfig,
      isBoosted,
      selectedType,
      watchDurationSeconds,
      targetUrl,
      targetUrls,
      isFirebaseUser,
      userId,
      userName,
      userEmail,
      markCampaignActive,
      refreshUserCampaigns,
    ]
  );

  const dismissAutoApprovalDialog = useCallback(() => {
    pollingCancelRef.current = true;
    setAutoApprovalState({ kind: 'idle' });
  }, []);

  return {
    campaigns,
    selectedPlatformGroup,
    setSelectedPlatformGroup,
    selectedType,
    selectCampaignType,
    watchDurationSeconds,
    selectWatchDuration,
    targetUrl,
    setTargetUrl,
    targetUrls,
    updateTargetUrlAt,
    handleTargetUrlPaste,
    addTargetUrlInput,
    removeTargetUrlInput,
    targetCount,
    targetCountString,
    onTargetCountStringChanged,
    onSliderQuantityChanged,
    addCountPreset,
    isBoosted,
    setIsBoosted,
    activePlanConfig,
    subtotalPrice,
    taxPrice,
    boostFee,
    totalPrice,
    goldenCardDiscount,
    voucherDiscount,
    applyReturnVoucher,
    setApplyReturnVoucher,
    finalPayablePrice,
    serverQuote,
    showPaymentDialog,
    openPaymentModal,
    closePaymentModal: useCallback(() => setShowPaymentDialog(false), []),
    submitCampaignOrder,
    autoApprovalState,
    dismissAutoApprovalDialog,
    resolvePlan,
    isSuspended,
    toastMessage,
    clearToast: useCallback(() => setToastMessage(null), []),
  };
}
