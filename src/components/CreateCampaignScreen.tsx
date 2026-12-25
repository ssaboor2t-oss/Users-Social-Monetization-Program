import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flame,
  Gift,
  ImagePlus,
  Link2,
  Loader2,
  Plus,
  Rocket,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  calculateGoldenCardDiscount,
  calculateReturnVoucherDiscount,
  calculateStrikeThroughTotal,
  CAMPAIGN_STATUS_META,
  CAMPAIGN_TYPES,
  CampaignStatus,
  CampaignTypeConfig,
  ClientCampaign,
  DEFAULT_GOLDEN_CARD_CONFIG,
  getComboWatchTimeMultiplier,
  getDefaultWatchDurationSeconds,
  getCampaignDisplayTitle,
  getCampaignDisplaySubtitle,
  isComboCampaignServiceId,
  isYoutubeVideoWatchTypeId,
  GoldenCardConfig,
  GoldenCardDiscountBreakdown,
  GoldenCardStatus,
  isAdminGiftCampaignDisplay,
  isValidTrustpilotReviewUrl,
  LOCKED_OFFICIAL_GATEWAYS,
  MASTER_BOOST_FEE_PKR,
  MAX_MULTI_VIDEO_LINKS,
  OfficialGateway,
  RECOMMENDED_MIN_VIDEO_LINKS,
  ReturnVoucherDiscountBreakdown,
  sanitizeServiceLabel,
  SERVICE_PLATFORM_LABELS,
  ServicePlatformGroup,
  supportsMultipleVideoLinks,
  supportsVideoWatchDurationSelection,
  validateUrlMatchesCampaignType,
  VIDEO_WATCH_DURATION_OPTIONS,
  VideoWatchDurationSeconds,
} from '../types/models';
import {
  AutoApprovalState,
  calculateBasePricePKR,
  ResolvedPlanConfig,
} from '../hooks/useClientCampaigns';
import { estimateDataUrlBytes, fileToCompressedDataUrl, formatPkr, roundPkr } from '../utils/crypto';
import {
  clearSessionDraft,
  loadSessionDraft,
  loadSessionString,
  saveSessionDraft,
  saveSessionString,
} from '../utils/draftPersistence';
import { RomanUrduGuideCard } from './RomanUrduGuideCard';

interface CreateCampaignScreenProps {
  campaigns: ClientCampaign[];
  selectedPlatformGroup: ServicePlatformGroup;
  onSelectPlatformGroup: (group: ServicePlatformGroup) => void;
  selectedType: CampaignTypeConfig;
  onSelectType: (type: CampaignTypeConfig) => void;
  watchDurationSeconds?: VideoWatchDurationSeconds;
  onSelectWatchDuration?: (sec: VideoWatchDurationSeconds) => void;
  resolvePlan: (type: CampaignTypeConfig) => ResolvedPlanConfig;
  activePlanConfig: ResolvedPlanConfig;
  targetUrl: string;
  onTargetUrlChange: (url: string) => void;
  onTargetUrlPaste?: (rawUrl: string) => void;
  targetUrls: string[];
  onTargetUrlAtChange: (index: number, url: string) => void;
  onAddTargetUrl: () => void;
  onRemoveTargetUrl: (index: number) => void;
  targetCount: number;
  targetCountString: string;
  onTargetCountStringChange: (val: string) => void;
  onSliderQuantityChange: (val: number) => void;
  onAddCountPreset: (delta: number) => void;
  isBoosted: boolean;
  onBoostedChange: (boost: boolean) => void;
  subtotalPrice: number;
  taxPrice: number;
  boostFee: number;
  totalPrice: number;
  goldenCardStatus?: GoldenCardStatus | null;
  goldenCardConfig?: GoldenCardConfig;
  goldenCardDiscount?: GoldenCardDiscountBreakdown;
  returnVoucherBalancePkr?: number;
  voucherMaxDiscountPct?: number;
  voucherDiscount?: ReturnVoucherDiscountBreakdown;
  applyReturnVoucher?: boolean;
  onToggleReturnVoucher?: (enabled: boolean) => void;
  walletBalancePkr?: number;
  depositBalancePkr?: number;
  allowEarningsPromotion?: boolean;
  showPaymentDialog: boolean;
  onOpenPaymentModal: () => void;
  onClosePaymentModal: () => void;
  onSubmitOrder: (params: {
    paymentMethod: string;
    transactionId: string;
    receiptUploaded: boolean;
    senderAccountNumber: string;
    senderAccountTitle: string;
    receiptUri: string | null;
    isFreeGrant?: boolean;
    isWalletPay?: boolean;
    walletPayMode?: 'total' | 'deposit';
  }) => Promise<boolean | void>;
  autoApprovalState: AutoApprovalState;
  onDismissAutoApproval: () => void;
  isSuspended: boolean;
  gateways?: OfficialGateway[];
  freeMonetizationEnabled?: boolean;
  freePackageLimit?: number;
  hiddenServices?: string[];
  onNotify: (msg: string) => void;
}

export const CreateCampaignScreen: React.FC<CreateCampaignScreenProps> = React.memo(({
  campaigns,
  selectedPlatformGroup,
  onSelectPlatformGroup,
  selectedType,
  onSelectType,
  watchDurationSeconds: propWatchDurationSeconds,
  onSelectWatchDuration,
  resolvePlan,
  activePlanConfig,
  targetUrl,
  onTargetUrlChange,
  onTargetUrlPaste,
  targetUrls,
  onTargetUrlAtChange,
  onAddTargetUrl,
  onRemoveTargetUrl,
  targetCount,
  targetCountString,
  onTargetCountStringChange,
  onSliderQuantityChange,
  onAddCountPreset,
  isBoosted,
  onBoostedChange,
  subtotalPrice,
  taxPrice,
  boostFee,
  totalPrice,
  goldenCardStatus = null,
  goldenCardConfig = DEFAULT_GOLDEN_CARD_CONFIG,
  goldenCardDiscount,
  returnVoucherBalancePkr = 0,
  voucherMaxDiscountPct = 30,
  voucherDiscount,
  applyReturnVoucher = false,
  onToggleReturnVoucher,
  walletBalancePkr = 0,
  depositBalancePkr = 0,
  allowEarningsPromotion = false,
  showPaymentDialog,
  onOpenPaymentModal,
  onClosePaymentModal,
  onSubmitOrder,
  autoApprovalState,
  onDismissAutoApproval,
  isSuspended,
  gateways,
  freeMonetizationEnabled = false,
  freePackageLimit,
  hiddenServices = [],
  onNotify,
}) => {
  const activeGateways = gateways && gateways.length > 0 ? gateways : LOCKED_OFFICIAL_GATEWAYS;
  const [launchingFree, setLaunchingFree] = useState(false);
  const [launchingWallet, setLaunchingWallet] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(() => {
    const saved = Number(loadSessionString('boss_promote_wizard_step_v1'));
    return saved === 1 || saved === 2 || saved === 3 || saved === 4 ? saved : 1;
  });

  React.useEffect(() => {
    saveSessionString('boss_promote_wizard_step_v1', String(wizardStep));
  }, [wizardStep]);

  const discount = useMemo(
    () =>
      goldenCardDiscount ??
      calculateGoldenCardDiscount(totalPrice, goldenCardStatus, goldenCardConfig, 'packages'),
    [goldenCardDiscount, totalPrice, goldenCardStatus, goldenCardConfig]
  );
  const voucher = useMemo(
    () =>
      voucherDiscount ??
      calculateReturnVoucherDiscount(
        discount.finalPayablePKR,
        returnVoucherBalancePkr,
        voucherMaxDiscountPct,
        applyReturnVoucher
      ),
    [
      voucherDiscount,
      discount.finalPayablePKR,
      returnVoucherBalancePkr,
      voucherMaxDiscountPct,
      applyReturnVoucher,
    ]
  );
  const hasGoldenDiscount = !freeMonetizationEnabled && discount.discountPct > 0 && discount.discountPKR > 0;
  const hasVoucherDiscount = !freeMonetizationEnabled && applyReturnVoucher && voucher.appliedDiscountPKR > 0;
  const finalPayablePkr = freeMonetizationEnabled ? 0 : voucher.finalPayablePKR;
  const isDepositWalletMode = !allowEarningsPromotion;
  const activeWalletBalancePkr = isDepositWalletMode ? depositBalancePkr : walletBalancePkr;
  const canPayViaWallet =
    !freeMonetizationEnabled &&
    finalPayablePkr > 0 &&
    activeWalletBalancePkr + 0.001 >= finalPayablePkr;

  const activeWatchDuration =
    propWatchDurationSeconds ?? getDefaultWatchDurationSeconds(selectedType.serviceId);
  const showWatchDurationSelector = supportsVideoWatchDurationSelection(selectedType);

  const urlValidationIssue = useMemo(() => {
    const isMulti = supportsMultipleVideoLinks(activePlanConfig.serviceId);
    const urls = (isMulti ? targetUrls : [targetUrls[0] || targetUrl])
      .map((u) => u.trim())
      .filter((u) => u.length >= 6);
    for (const u of urls) {
      const res = validateUrlMatchesCampaignType(u, selectedType);
      if (!res.valid) return res;
    }
    return null;
  }, [activePlanConfig.serviceId, targetUrls, targetUrl, selectedType]);

  const validateStep2 = (): boolean => {
    const isMulti = supportsMultipleVideoLinks(activePlanConfig.serviceId);
    const urls = (isMulti ? targetUrls : [targetUrls[0] || targetUrl]).map((u) => u.trim()).filter(Boolean);
    if (urls.length === 0 || urls.some((u) => u.length < 4)) {
      onNotify('Barah-e-karam valid target link / URL darj karein (e.g. https://...)');
      return false;
    }
    for (const u of urls) {
      const check = validateUrlMatchesCampaignType(u, selectedType);
      if (!check.valid) {
        onNotify(
          check.reason ||
            'Is link ka platform selected package se match nahi karta. Sahih tab select karein.'
        );
        return false;
      }
    }
    if (
      activePlanConfig.serviceId.toLowerCase() === 'trustpilot-reviews' &&
      !isValidTrustpilotReviewUrl(urls[0])
    ) {
      onNotify(
        'Please enter a valid Trustpilot business review URL (e.g. https://www.trustpilot.com/review/yourbusiness.com).'
      );
      return false;
    }
    const normalizedQty = Math.round(targetCount);
    if (!Number.isFinite(normalizedQty) || normalizedQty < activePlanConfig.minQuantity) {
      onNotify(`Minimum quantity is ${activePlanConfig.minQuantity} ${activePlanConfig.unitLabel}`);
      return false;
    }
    return true;
  };

  const handleDirectWalletPay = async () => {
    if (!validateStep2()) return;
    if (isDepositWalletMode) {
      if (depositBalancePkr + 0.001 < finalPayablePkr) {
        onNotify(
          `Insufficient Deposit Balance! Deposit Bal: ${formatPkr(depositBalancePkr)}, Required: ${formatPkr(finalPayablePkr)}.`
        );
        return;
      }
    } else if (walletBalancePkr + 0.001 < finalPayablePkr) {
      onNotify(
        `Insufficient Wallet Balance! Balance: ${formatPkr(walletBalancePkr)}, Required: ${formatPkr(finalPayablePkr)}.`
      );
      return;
    }
    setLaunchingWallet(true);
    try {
      const ok = await onSubmitOrder({
        paymentMethod: isDepositWalletMode ? 'Deposit Wallet' : 'Boss Social Wallet',
        transactionId: isDepositWalletMode ? 'DEPOSIT-WALLET-INSTANT' : 'WALLET-INSTANT',
        receiptUploaded: false,
        senderAccountNumber: isDepositWalletMode ? 'DEPOSIT-WALLET' : 'WALLET',
        senderAccountTitle: isDepositWalletMode ? 'Deposit Wallet' : 'Boss Social Wallet',
        receiptUri: null,
        isWalletPay: true,
        walletPayMode: isDepositWalletMode ? 'deposit' : 'total',
      });
      if (ok !== false) {
        setWizardStep(4);
      }
    } finally {
      setLaunchingWallet(false);
    }
  };

  const handleDirectFreeLaunch = async () => {
    if (!validateStep2()) return;
    setLaunchingFree(true);
    try {
      await onSubmitOrder({
        paymentMethod: 'FREE_MONETIZATION',
        transactionId: `FREE-${Date.now()}`,
        receiptUploaded: false,
        senderAccountNumber: 'FREE-GRANT',
        senderAccountTitle: 'Free Monetization',
        receiptUri: null,
        isFreeGrant: true,
      });
      setWizardStep(4);
    } finally {
      setLaunchingFree(false);
    }
  };
  const consolidatedCatalog = useMemo(() => {
    const hiddenSet = new Set(hiddenServices.map((s) => s.toLowerCase()));
    const visible = CAMPAIGN_TYPES.filter(
      (t) => !hiddenSet.has(t.serviceId.toLowerCase())
    );
    const pool = visible.length > 0 ? visible : CAMPAIGN_TYPES;
    const ytWatchOptions = pool.filter((t) => isYoutubeVideoWatchTypeId(t.id));
    const preferredYtWatch =
      ytWatchOptions.find((t) => t.id === selectedType.id) ||
      ytWatchOptions.find((t) => t.id === 'YT_VIEWS_60S') ||
      ytWatchOptions[0] ||
      null;

    let addedYtWatch = false;
    return pool.filter((t) => {
      if (!isYoutubeVideoWatchTypeId(t.id)) return true;
      if (addedYtWatch) return false;
      if (preferredYtWatch && t.id !== preferredYtWatch.id) return false;
      addedYtWatch = true;
      return true;
    });
  }, [hiddenServices, selectedType.id]);

  const filteredServices = useMemo(() => {
    if (selectedPlatformGroup === ServicePlatformGroup.ALL) return consolidatedCatalog;
    return consolidatedCatalog.filter((t) => t.platformGroup === selectedPlatformGroup);
  }, [consolidatedCatalog, selectedPlatformGroup]);

  const strikeTotal = useMemo(() => calculateStrikeThroughTotal(totalPrice), [totalPrice]);
  const isMultiLinkVideoService = supportsMultipleVideoLinks(activePlanConfig.serviceId);
  const filledLinksCount = targetUrls.filter((u) => u.trim().length > 0).length;

  return (
    <div className="space-y-2">
      <RomanUrduGuideCard
        sectionTitle="Promote (4-Step Campaign Wizard)"
        subtitle="4 asaan steps mein apna channel, video, app ya website promote karein"
        steps={[
          {
            title: '1. Platform & Package',
            detail: 'Kisi bhi package card par tap karein — aap khud Step 2 par chale jayenge.',
          },
          {
            title: '2. Link & Quantity',
            detail: 'Apni video/channel/page ka sahi link paste karein aur quantity set karein.',
          },
          {
            title: '3. Payment & Golden Card',
            detail: 'VIP Golden Card / Return Voucher discount khud lag jayega. Wallet ya Bank/EasyPaisa se pay karein.',
          },
        ]}
        tip="Order submit karne ke baad Live Orders mein live progress dekh sakte hain: Completed / Total — Remaining."
      />

      {/* Compact Header Banner + Top Live Orders Shortcut */}
      <section className="relative overflow-hidden rounded-xl bg-gradient-to-br from-[#064E3B]/60 via-[#0B1221] to-[#020617] border border-emerald-400/25 p-2.5 shadow-lg">
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 text-[9px] font-extrabold">
                <Rocket className="w-2.5 h-2.5" />
                {consolidatedCatalog.length} ORGANIC SERVICES
              </span>
              {goldenCardStatus &&
                goldenCardStatus.tier !== 'NONE' &&
                goldenCardStatus.enabled !== false &&
                goldenCardConfig.enabled &&
                goldenCardConfig.applyToPackages &&
                goldenCardStatus.discountPct > 0 && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-300/50 text-amber-200 text-[9px] font-black">
                  {goldenCardStatus.tier === 'VIP_GOLD_8' ? '👑 VIP' : '🏅 Gold'} {goldenCardStatus.discountPct}% OFF
                </span>
              )}
            </div>
            <h2 className="text-sm font-bold text-white mt-0.5 leading-snug">
              Promote Your Channel, App, or Brand
            </h2>
            <p className="text-[11px] leading-snug text-slate-300/90">
              100% Real Pakistani Users · Pure PKR · Live Rates
            </p>
          </div>
          <button
            type="button"
            onClick={() => setWizardStep(4)}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-extrabold border transition cursor-pointer shrink-0 whitespace-nowrap ${
              wizardStep === 4
                ? 'bg-emerald-400 text-[#020617] border-emerald-300'
                : 'bg-amber-400/15 hover:bg-amber-400/25 border-amber-400/50 text-amber-200'
            }`}
          >
            📊 Live Orders ({campaigns.length})
          </button>
        </div>
      </section>

      {/* Clean Ultra-Compact 4-Step Wizard Navigation Bar */}
      <nav aria-label="Promote wizard steps" className="grid grid-cols-2 lg:grid-cols-4 gap-1.5">
        {(
          [
            { step: 1 as const, label: 'Package' },
            { step: 2 as const, label: 'Link & Qty' },
            { step: 3 as const, label: 'Payment' },
            { step: 4 as const, label: `Live Orders (${campaigns.length})` },
          ] as const
        ).map((item) => {
          const isCurrent = wizardStep === item.step;
          const isDone = wizardStep > item.step && item.step < 4;
          return (
            <button
              key={item.step}
              type="button"
              onClick={() => {
                if (item.step === 3 && !validateStep2()) return;
                setWizardStep(item.step);
              }}
              className={`rounded-lg border py-1.5 px-2 text-[11px] text-left transition cursor-pointer flex items-center gap-1.5 ${
                isCurrent
                  ? 'bg-emerald-400 text-[#020617] border-emerald-300 font-extrabold shadow-sm shadow-emerald-500/20'
                  : isDone
                    ? 'bg-emerald-500/10 text-emerald-200 border-emerald-400/35 hover:bg-emerald-500/15 font-bold'
                    : 'bg-[#0B1221] text-slate-300 border-white/[0.08] hover:border-emerald-400/40 font-bold'
              }`}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-black ${
                  isCurrent
                    ? 'bg-[#020617] text-emerald-300'
                    : isDone
                      ? 'bg-emerald-400/25 text-emerald-200'
                      : 'bg-white/[0.08] text-slate-300'
                }`}
              >
                {isDone ? '✓' : item.step}
              </span>
              <span className="truncate leading-tight">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* STEP 1: Platform Filter Chips + 1-Tap Auto-Next Service Cards */}
      {wizardStep === 1 && (
      <section className="space-y-2">
        <p className="text-[11px] text-slate-300 rounded-xl border border-white/[0.08] bg-[#0B1221]/80 px-3 py-1.5">
          <strong className="text-emerald-300">Step 1:</strong> Kisi bhi package par tap karein — seedha <strong className="text-white">Step 2 (Link &amp; Quantity)</strong> open ho jayega.
        </p>
        <div data-drag-scroll="x" className="flex items-center gap-2 overflow-x-auto pb-1 select-none">
          {Object.values(ServicePlatformGroup).map((grp) => {
            const active = selectedPlatformGroup === grp;
            return (
              <button
                key={grp}
                type="button"
                onClick={() => onSelectPlatformGroup(grp)}
                className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-emerald-400 text-[#020617] border-emerald-400 font-extrabold shadow-sm shadow-emerald-500/20'
                    : 'bg-[#0B1221] text-slate-300 border-white/[0.08] hover:border-emerald-400/40'
                }`}
              >
                {grp === ServicePlatformGroup.ALL
                  ? `All (${consolidatedCatalog.length})`
                  : SERVICE_PLATFORM_LABELS[grp]}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
          {filteredServices.map((service) => {
            const isYtWatchCard = isYoutubeVideoWatchTypeId(service.id);
            const active =
              selectedType.id === service.id ||
              (isYtWatchCard && isYoutubeVideoWatchTypeId(selectedType.id));
            const resolved = resolvePlan(service);
            const sampleQty = service.defaultQuantity || service.minCount || resolved.minQuantity;
            const sampleBase = calculateBasePricePKR(sampleQty, resolved);
            const sampleTotal = roundPkr(sampleBase * (1 + resolved.taxPercent / 100));
            const sampleStrike = calculateStrikeThroughTotal(sampleTotal);

            const isPopular = isYtWatchCard;

            return (
              <button
                key={service.id}
                type="button"
                onClick={() => {
                  onSelectType(service);
                  setWizardStep(2);
                }}
                className={`relative overflow-hidden p-2.5 rounded-xl backdrop-blur-md border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between gap-1.5 ${
                  active
                    ? 'bg-emerald-500/15 border-emerald-400 ring-1 ring-emerald-400/50 shadow-md shadow-emerald-500/15'
                    : isPopular
                      ? 'bg-white/[0.05] border-amber-400/45 hover:bg-white/[0.08] hover:border-amber-300 shadow-sm'
                      : 'bg-white/[0.03] border-white/[0.09] hover:bg-white/[0.06] hover:border-emerald-400/40 shadow-sm'
                }`}
              >
                {isPopular && (
                  <div className="absolute top-0 right-0 bg-gradient-to-r from-amber-400 via-orange-400 to-amber-300 text-[#020617] text-[8px] font-black tracking-wide px-2 py-0.5 rounded-bl-lg shadow-sm">
                    🔥 POPULAR • Starter
                  </div>
                )}

                <div className={isPopular ? 'pt-3' : ''}>
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded"
                      style={{ backgroundColor: `${service.brandColor}24`, color: service.brandColor }}
                    >
                      {sanitizeServiceLabel(SERVICE_PLATFORM_LABELS[service.platformGroup])}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 line-through tabular-nums whitespace-nowrap">
                      {formatPkr(sampleStrike)}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-white mt-1 leading-snug truncate">
                    {getCampaignDisplayTitle(service)}
                  </h3>
                  <p className="text-[11px] leading-snug text-slate-400 truncate">
                    {getCampaignDisplaySubtitle(service)}
                  </p>
                </div>

                <div className="pt-1.5 border-t border-white/[0.08] flex items-center justify-between gap-1.5 text-[11px]">
                  <span className="text-slate-300 font-semibold truncate">
                    {service.serviceId === 'static-banner-ad-7d'
                      ? 'Banner Ad'
                      : '⚡ Real PK • Non-Drop'}
                  </span>
                  <span className="px-1.5 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/35 font-mono font-extrabold text-emerald-300 text-[10px] tabular-nums shrink-0 whitespace-nowrap">
                    {formatPkr(sampleTotal)}/{sampleQty}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
      )}

      {/* STEP 2 & STEP 3: Order Configurator + Live Dynamic Pricing / Payment Card */}
      {(wizardStep === 2 || wizardStep === 3) && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* Left: Target URL & Quantity Controls */}
        <section className={`${wizardStep === 2 ? 'lg:col-span-12' : 'lg:col-span-7 hidden lg:block'} rounded-xl bg-[#0B1221]/95 backdrop-blur-md border border-white/[0.08] p-2.5 space-y-2 shadow-lg`}>
          <p className="text-[11px] leading-snug text-amber-200/90 rounded-lg bg-amber-500/[0.07] border border-amber-400/25 px-2.5 py-1.5">
            💡 <strong>Step 2:</strong> Video, channel ya website ka link paste karein aur quantity choose karein.
          </p>
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-white">
              Configure Order: {getCampaignDisplayTitle(selectedType)}
            </h3>
            <span className="text-[11px] font-mono text-emerald-400 font-bold">
              Min {activePlanConfig.minQuantity} • Max {activePlanConfig.maxQuantity.toLocaleString()}
            </span>
          </div>

          {isMultiLinkVideoService ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-200">
                  Video / Reel Links * ({filledLinksCount}/{MAX_MULTI_VIDEO_LINKS} added)
                </label>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                    filledLinksCount >= RECOMMENDED_MIN_VIDEO_LINKS
                      ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/40'
                      : 'bg-cyan-400/15 text-cyan-300 border border-cyan-400/35'
                  }`}
                >
                  {RECOMMENDED_MIN_VIDEO_LINKS}–{MAX_MULTI_VIDEO_LINKS} Videos Recommended
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Safe organic growth aur monetization ke liye 5 se 10 alag video/reel links add karein — har earner ko random link open hoga.
              </p>

              <div className="space-y-2">
                {targetUrls.map((urlVal, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Link2 className="w-4 h-4 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="url"
                        value={urlVal}
                        onChange={(e) => onTargetUrlAtChange(idx, e.target.value)}
                        onPaste={(e) => {
                          const pasted = e.clipboardData?.getData('text');
                          if (pasted && onTargetUrlPaste) onTargetUrlPaste(pasted);
                        }}
                        placeholder={`Video/Reel #${idx + 1}: ${selectedType.urlPlaceholder}`}
                        className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs sm:text-sm text-white placeholder:text-slate-500"
                      />
                    </div>
                    {targetUrls.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onRemoveTargetUrl(idx)}
                        className="h-10 w-10 shrink-0 rounded-xl bg-[#020617] border border-[#334155] hover:border-red-400/70 text-slate-400 hover:text-red-400 flex items-center justify-center transition cursor-pointer"
                        title={`Remove link #${idx + 1}`}
                        aria-label={`Remove link #${idx + 1}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {targetUrls.length < MAX_MULTI_VIDEO_LINKS ? (
                <button
                  type="button"
                  onClick={onAddTargetUrl}
                  className="w-full h-10 rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-emerald-400/50 text-emerald-300 font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  + Add Another Video/Reel Link ({targetUrls.length}/{MAX_MULTI_VIDEO_LINKS})
                </button>
              ) : (
                <p className="text-[11px] font-semibold text-emerald-400">
                  Maximum {MAX_MULTI_VIDEO_LINKS} video/reel links add ho chuke hain.
                </p>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Target Link / Channel / App URL *
              </label>
              <div className="relative">
                <Link2 className="w-4 h-4 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="url"
                  value={targetUrl}
                  onChange={(e) => onTargetUrlChange(e.target.value)}
                  onPaste={(e) => {
                    const pasted = e.clipboardData?.getData('text');
                    if (pasted && onTargetUrlPaste) onTargetUrlPaste(pasted);
                  }}
                  placeholder={selectedType.urlPlaceholder}
                  className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm text-white placeholder:text-slate-500"
                />
              </div>
              {selectedType.serviceId === 'trustpilot-reviews' &&
                targetUrl.trim().length > 0 &&
                !isValidTrustpilotReviewUrl(targetUrl) && (
                  <p className="mt-1.5 text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    Enter a valid Trustpilot URL (e.g. https://www.trustpilot.com/review/yourbusiness.com)
                  </p>
                )}
              {targetUrl.trim().length >= 8 && (
                <p className="mt-1.5 text-[11px] font-semibold text-emerald-300/90 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  Auto-detected category: <span className="text-white">{getCampaignDisplayTitle(selectedType)}</span>
                </p>
              )}
            </div>
          )}

          {urlValidationIssue && (
            <div className="rounded-xl bg-red-500/15 border border-red-400/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-red-100">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
                <span>{urlValidationIssue.reason}</span>
              </div>
              {urlValidationIssue.detected && (
                <button
                  type="button"
                  onClick={() => {
                    const rec = CAMPAIGN_TYPES.find(
                      (c) => c.id === urlValidationIssue.detected!.recommendedTypeId
                    );
                    if (rec) {
                      onSelectPlatformGroup(rec.platformGroup);
                      onSelectType(rec);
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-[11px] font-extrabold shrink-0 cursor-pointer"
                >
                  Switch to {urlValidationIssue.detected.tabLabel} →
                </button>
              )}
            </div>
          )}

          {showWatchDurationSelector && onSelectWatchDuration && (
            <div className="rounded-xl bg-[#020617] border border-emerald-400/35 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-400" />
                  Video Watch Time (Har Earner Kitni Der Dekhe?)
                </span>
                <span className="text-[10px] font-mono font-bold text-emerald-300">
                  Selected: {activeWatchDuration}s
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {VIDEO_WATCH_DURATION_OPTIONS.map((sec) => {
                  const selected = activeWatchDuration === sec;
                  const ytTier = isYoutubeVideoWatchTypeId(selectedType.id)
                    ? CAMPAIGN_TYPES.find((c) => c.id === `YT_VIEWS_${sec}S`)
                    : null;
                  const ytTierPlan = ytTier ? resolvePlan(ytTier) : null;
                  const isCombo = isComboCampaignServiceId(activePlanConfig.serviceId);
                  const comboMult = isCombo
                    ? getComboWatchTimeMultiplier(sec, activePlanConfig.serviceId)
                    : 1;
                  const comboUnitRate = isCombo
                    ? roundPkr(activePlanConfig.ratePerActionPKR * comboMult)
                    : null;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => onSelectWatchDuration(sec)}
                      className={`py-2 px-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer flex flex-col items-center justify-center ${
                        selected
                          ? 'bg-emerald-400 text-[#020617] border-emerald-300 shadow-sm shadow-emerald-500/20'
                          : 'bg-[#0F172A] text-slate-200 border-[#334155] hover:border-emerald-400/50'
                      }`}
                    >
                      <span className="font-mono text-sm">{sec}s</span>
                      <span
                        className={`text-[10px] font-bold ${
                          selected ? 'text-[#020617]/80' : 'text-slate-400'
                        }`}
                      >
                        {sec === 30 ? 'Fast Watch' : sec === 60 ? 'Standard' : 'Deep Watch'}
                        {ytTierPlan
                          ? ` • ${formatPkr(ytTierPlan.ratePerActionPKR)}/v`
                          : comboUnitRate !== null
                            ? ` • ${formatPkr(comboUnitRate)}/u (${comboMult}x)`
                            : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-300">
                Quantity ({activePlanConfig.unitLabel})
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={targetCountString}
                onChange={(e) => onTargetCountStringChange(e.target.value)}
                className="w-32 h-9 px-3 rounded-lg bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm font-mono font-bold text-right text-emerald-400 tabular-nums"
              />
            </div>

            <input
              type="range"
              min={activePlanConfig.minQuantity}
              max={activePlanConfig.maxQuantity}
              step={1}
              value={Math.min(activePlanConfig.maxQuantity, Math.max(activePlanConfig.minQuantity, targetCount))}
              onChange={(e) => onSliderQuantityChange(Number(e.target.value))}
              className="w-full accent-emerald-400 cursor-pointer"
            />

            <div className="flex flex-wrap gap-2">
              {[1, 2, 5, 10].map((mult) => {
                const delta = activePlanConfig.step * mult;
                return (
                  <button
                    key={mult}
                    type="button"
                    onClick={() => onAddCountPreset(delta)}
                    className="px-3 py-1 rounded-lg bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-xs font-mono font-bold text-slate-200 cursor-pointer"
                  >
                    +{delta.toLocaleString()}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional +Rs. 150 Boost Campaign Ad Checkbox */}
          <label
            className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 cursor-pointer transition ${
              isBoosted
                ? 'bg-amber-400/10 border-amber-400'
                : 'bg-[#020617] border-[#334155] hover:border-slate-500'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-400/20 flex items-center justify-center text-amber-400">
                <Flame className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-extrabold text-white">
                  Boost Campaign Ad (Pinned at TOP of Earn Feed)
                </p>
                <p className="text-[11px] text-slate-400">
                  3x faster organic completion • One-time fee +{formatPkr(MASTER_BOOST_FEE_PKR)}
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={isBoosted}
              onChange={(e) => onBoostedChange(e.target.checked)}
              className="w-5 h-5 accent-amber-400"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setWizardStep(1)}
              className="px-4 py-2.5 rounded-xl bg-[#1E293B] hover:bg-[#273549] text-slate-200 text-xs font-extrabold cursor-pointer"
            >
              ← Step 1: Change Package
            </button>
            <button
              type="button"
              onClick={() => {
                if (validateStep2()) setWizardStep(3);
              }}
              className="px-5 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-black cursor-pointer"
            >
              Next: Payment ({formatPkr(finalPayablePkr)}) →
            </button>
          </div>
        </section>

        {/* Right: Dynamic Pricing & Payment Card (Step 3) */}
        <section className={`${wizardStep === 3 ? 'lg:col-span-5' : 'hidden'} rounded-3xl bg-gradient-to-br from-[#064E3B]/35 via-[#0B1221] to-[#020617] backdrop-blur-md border border-emerald-400/35 p-5 flex flex-col justify-between space-y-4 shadow-xl`}>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase text-emerald-400 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                Live PKR Summary
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-400/20 text-emerald-300 text-[10px] font-extrabold">
                33% OFF APPLIED
              </span>
            </div>

            <div className="space-y-2 text-xs pt-2 border-t border-[#334155]">
              <div className="flex justify-between">
                <span className="text-slate-400">
                  Base Rate
                  {isComboCampaignServiceId(activePlanConfig.serviceId)
                    ? ` (${activeWatchDuration}s • ${getComboWatchTimeMultiplier(activeWatchDuration, activePlanConfig.serviceId)}x)`
                    : ''}
                </span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {formatPkr(subtotalPrice)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">
                  Admin Tax ({activePlanConfig.taxPercent.toFixed(1).replace(/\.0$/, '')}%)
                </span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {formatPkr(taxPrice)}
                </span>
              </div>
              {isBoosted && (
                <div className="flex justify-between text-amber-400">
                  <span>Boosted Feed Placement</span>
                  <span className="font-mono font-bold tabular-nums">+{formatPkr(boostFee)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-400">
                <span>Delivery Quality</span>
                <span className="font-semibold text-emerald-300">
                  {activePlanConfig.serviceId === 'static-banner-ad-7d'
                    ? 'Featured Banner Placement'
                    : '⚡ Real Pakistani Humans • Non-Drop'}
                </span>
              </div>
            </div>
            {totalPrice >= 200 && (
              <p className="text-[11px] font-semibold text-emerald-300 bg-emerald-400/10 border border-emerald-400/30 rounded-lg px-2.5 py-1.5">
                Admin approval ke baad is Rs. 200+ package se aapka First Withdrawal hamesha ke liye unlock ho jayega!
              </p>
            )}

            {freeMonetizationEnabled && (
              <div className="rounded-xl bg-purple-500/15 border border-purple-400/45 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-purple-200 flex items-center gap-1.5">
                  <Gift className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                  Free Monetization Granted by Admin
                </span>
                {typeof freePackageLimit === 'number' && freePackageLimit > 0 && (
                  <span className="text-[10px] font-mono font-bold text-purple-300 shrink-0">
                    Limit: {freePackageLimit}
                  </span>
                )}
              </div>
            )}

            {hasGoldenDiscount && (
              <div className="rounded-xl bg-amber-400/15 border border-amber-300/50 p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-amber-200 font-extrabold">
                  <span>
                    {discount.tier === 'VIP_GOLD_8' ? '👑 VIP Golden Card' : '🏅 Golden Card'} Discount (-{discount.discountPct}%)
                  </span>
                  <span className="font-mono">-{formatPkr(discount.discountPKR)}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-amber-100/80">
                  <span>Original Price:</span>
                  <span className="font-mono line-through">{formatPkr(discount.originalTotalPKR)}</span>
                </div>
                <p className="text-[10px] text-amber-100/75">
                  Remaining quota after this order:{' '}
                  <strong className="font-mono text-amber-200">
                    {formatPkr(discount.remainingQuotaAfterPKR)}
                  </strong>
                </p>
              </div>
            )}

            {!freeMonetizationEnabled && returnVoucherBalancePkr > 0 && (
              <label className="flex items-start justify-between gap-2.5 rounded-xl bg-purple-500/15 border border-purple-400/45 p-3 text-xs cursor-pointer">
                <div className="space-y-1 min-w-0">
                  <p className="font-extrabold text-purple-100">
                    🎟️ Return Voucher Credit: {formatPkr(returnVoucherBalancePkr)}
                  </p>
                  <p className="text-[10px] text-purple-200/85 leading-snug">
                    Shopping Discount Only (Non-Withdrawable) • Max {voucherMaxDiscountPct}% off this
                    order ({formatPkr(voucher.maxAllowedDiscountPKR)} max)
                  </p>
                  {hasVoucherDiscount && (
                    <p className="text-[11px] font-mono font-bold text-emerald-300">
                      Applied: -{formatPkr(voucher.appliedDiscountPKR)} (Left:{' '}
                      {formatPkr(voucher.remainingVoucherAfterPKR)})
                    </p>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={applyReturnVoucher}
                  onChange={(e) => onToggleReturnVoucher?.(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-purple-400 shrink-0"
                />
              </label>
            )}

            <div className="pt-3 border-t border-[#334155] flex items-end justify-between">
              <div>
                <p className="text-[11px] text-slate-400">
                  {hasGoldenDiscount || hasVoucherDiscount
                    ? 'Final Payable PKR (After Discounts)'
                    : 'Total Payable (PKR)'}
                </p>
                <p className="text-xs font-mono text-slate-500 line-through tabular-nums">
                  {formatPkr(
                    freeMonetizationEnabled
                      ? totalPrice
                      : hasGoldenDiscount || hasVoucherDiscount
                        ? totalPrice
                        : strikeTotal
                  )}
                </p>
              </div>
              <p className="text-2xl font-extrabold font-mono text-emerald-400 tabular-nums">
                {freeMonetizationEnabled ? 'Rs. 0' : formatPkr(finalPayablePkr)}
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <p className="text-[11px] text-slate-300">
              💡 <strong>Step 3 Guide:</strong>{' '}
              {allowEarningsPromotion
                ? 'Aap apne Boss Social Wallet (Deposit + Earnings) ya EasyPaisa/JazzCash/Bank se payment kar sakte hain.'
                : 'Aap apne Deposit Wallet Balance (verified deposits) ya EasyPaisa/JazzCash/Bank se payment kar sakte hain.'}
            </p>

            {freeMonetizationEnabled ? (
              <button
                type="button"
                disabled={isSuspended || launchingFree}
                onClick={() => void handleDirectFreeLaunch()}
                className="w-full h-12 rounded-xl bg-gradient-to-r from-purple-400 to-emerald-400 hover:opacity-95 disabled:bg-[#1E293B] disabled:text-slate-500 text-[#020617] font-extrabold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {launchingFree ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Gift className="w-4 h-4" />
                )}
                {launchingFree ? 'Launching Free Campaign...' : 'Launch Free Campaign (Rs. 0 • No TID)'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isSuspended || launchingWallet || !canPayViaWallet}
                  onClick={() => void handleDirectWalletPay()}
                  className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition border ${
                    canPayViaWallet
                      ? 'bg-gradient-to-r from-amber-300 to-yellow-200 hover:opacity-95 text-[#020617] border-amber-200 shadow-lg shadow-amber-500/20 cursor-pointer'
                      : 'bg-[#1E293B] text-slate-400 border-white/10 cursor-not-allowed'
                  }`}
                >
                  {launchingWallet ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Wallet className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {launchingWallet
                      ? 'Deducting from Wallet...'
                      : isDepositWalletMode
                        ? canPayViaWallet
                          ? `Pay via Deposit Wallet (Deposit Bal: ${formatPkr(depositBalancePkr)})`
                          : `Insufficient Deposit Balance (Deposit Bal: ${formatPkr(depositBalancePkr)})`
                        : canPayViaWallet
                          ? `Pay via Boss Social Wallet (Balance: ${formatPkr(walletBalancePkr)})`
                          : `Insufficient Wallet Balance (Balance: ${formatPkr(walletBalancePkr)})`}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSuspended}
                  onClick={() => {
                    if (!validateStep2()) return;
                    onOpenPaymentModal();
                  }}
                  className="w-full h-12 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-[#1E293B] disabled:text-slate-500 text-[#020617] font-extrabold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Wallet className="w-4 h-4" />
                  Pay via EasyPaisa / JazzCash / Bank ({formatPkr(finalPayablePkr)})
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setWizardStep(2)}
              className="w-full py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 text-xs font-bold cursor-pointer lg:hidden"
            >
              ← Back to Link &amp; Quantity
            </button>
          </div>
        </section>
      </div>
      )}

      {/* STEP 4: Live Order Progress (Client Campaigns List) */}
      {wizardStep === 4 && (
      <section className="rounded-3xl bg-[#0B1221]/95 backdrop-blur-md border border-white/[0.08] p-5 space-y-3 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-white">
              Live Order Progress ({campaigns.length})
            </h3>
            <p className="text-[11px] text-slate-400">
              Har campaign ka live completed, total aur remaining count yahan real-time update hota hai.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setWizardStep(1)}
            className="px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer"
          >
            + New Campaign
          </button>
        </div>
        {campaigns.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            No campaigns ordered yet. Select a service above to launch your first campaign!
          </p>
        ) : (
          <div className="space-y-2.5">
            {campaigns.map((c) => {
              const statusMeta = CAMPAIGN_STATUS_META[c.status] ?? CAMPAIGN_STATUS_META[CampaignStatus.PENDING_VERIFICATION];
              const isRejected = c.status === CampaignStatus.REJECTED;
              const isCancelledRaw = (c.rawStatus || '').toLowerCase().includes('cancel');
              const pct = c.targetCount > 0 ? Math.min(100, Math.round((c.deliveredCount / c.targetCount) * 100)) : 0;
              const isGift = isAdminGiftCampaignDisplay(c);
              const rejectionText =
                c.rejectionReason ||
                (isCancelledRaw
                  ? 'Admin ne yeh order cancel kar diya hai.'
                  : 'Admin ne yeh order reject kar diya hai. Tafseel ke liye Support se rabta karein.');
              return (
                <div
                  key={c.id}
                  className={`rounded-xl border p-3.5 space-y-2 ${
                    isRejected
                      ? 'bg-rose-950/20 border-rose-500/40'
                      : 'bg-[#020617] border-[#334155]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-extrabold text-white">{c.type.title}</span>
                      {c.isBoosted && (
                        <span className="px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 text-[10px] font-extrabold">
                          BOOSTED
                        </span>
                      )}
                      {isGift && (
                        <span className="px-2 py-0.5 rounded bg-purple-400/20 text-purple-300 text-[10px] font-extrabold flex items-center gap-1">
                          <Gift className="w-3 h-3" /> FREE GIFT
                        </span>
                      )}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-extrabold ${
                        isRejected ? 'border border-rose-500/40' : ''
                      }`}
                      style={{ backgroundColor: `${statusMeta.color}22`, color: statusMeta.color }}
                    >
                      {isRejected && <AlertCircle className="w-3 h-3 shrink-0" />}
                      {statusMeta.label}
                    </span>
                  </div>

                  {isRejected && (
                    <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-2.5 py-2 flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      <p className="text-[11px] text-rose-200 leading-snug">
                        <strong className="text-rose-300">
                          {isCancelledRaw && !c.rejectionReason ? 'Cancelled:' : 'Reason:'}
                        </strong>{' '}
                        {rejectionText}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-slate-400 truncate font-mono flex-1 min-w-0">
                      {c.targetUrl}
                    </p>
                    {c.targetUrls && c.targetUrls.length > 1 && (
                      <span className="px-2 py-0.5 rounded bg-cyan-400/15 border border-cyan-400/35 text-cyan-300 text-[10px] font-extrabold shrink-0">
                        {c.targetUrls.length} Videos Rotating
                      </span>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap justify-between gap-1 text-[11px] text-slate-300 font-mono tabular-nums">
                      <span>
                        Completed: {c.deliveredCount.toLocaleString()} / Total:{' '}
                        {c.targetCount.toLocaleString()} — Remaining:{' '}
                        {Math.max(0, c.targetCount - c.deliveredCount).toLocaleString()}
                      </span>
                      <span className={`font-bold ${isRejected ? 'text-rose-400' : 'text-emerald-400'}`}>
                        {isRejected ? 'Stopped' : `${pct}%`}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#1E293B] overflow-hidden">
                      <div
                        className={`h-full transition-all ${isRejected ? 'bg-rose-500/70' : 'bg-emerald-400'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                    <span>
                      {c.paymentMethod} • TID: <strong className="text-slate-200">{c.transactionId}</strong>
                    </span>
                    <span className={`font-mono font-bold tabular-nums ${isRejected ? 'text-slate-400 line-through' : 'text-emerald-400'}`}>
                      {isGift ? 'Rs. 0 (Gift)' : formatPkr(c.totalPricePkr)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {/* Live Admin Payment Instruction Modal */}
      {showPaymentDialog && (
        <PaymentInstructionModal
          totalPrice={finalPayablePkr}
          serviceTitle={
            hasGoldenDiscount
              ? `${getCampaignDisplayTitle(selectedType)}${showWatchDurationSelector ? ` (${activeWatchDuration}s)` : ''} (${discount.discountPct}% Golden Card OFF)`
              : `${getCampaignDisplayTitle(selectedType)}${showWatchDurationSelector ? ` (${activeWatchDuration}s)` : ''}`
          }
          gateways={activeGateways}
          onDismiss={onClosePaymentModal}
          onSubmit={async (p) => {
            await onSubmitOrder(p);
            setWizardStep(4);
          }}
          onNotify={onNotify}
        />
      )}

      {/* Bank Robot Auto-Approval Polling Modal */}
      {autoApprovalState.kind !== 'idle' && (
        <AutoApprovalModal
          state={autoApprovalState}
          onDismiss={onDismissAutoApproval}
        />
      )}
    </div>
  );
});

/* =================== PAYMENT INSTRUCTION MODAL =================== */

interface PaymentInstructionModalProps {
  totalPrice: number;
  serviceTitle: string;
  gateways: OfficialGateway[];
  onDismiss: () => void;
  onSubmit: (params: {
    paymentMethod: string;
    transactionId: string;
    receiptUploaded: boolean;
    senderAccountNumber: string;
    senderAccountTitle: string;
    receiptUri: string | null;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

const PaymentInstructionModal: React.FC<PaymentInstructionModalProps> = ({
  totalPrice,
  serviceTitle,
  gateways,
  onDismiss,
  onSubmit,
  onNotify,
}) => {
  const list = gateways.length > 0 ? gateways : LOCKED_OFFICIAL_GATEWAYS;
  const PAY_DRAFT_KEY = 'boss_promote_pay_modal_draft_v1';
  const savedPayDraft = useMemo(
    () =>
      loadSessionDraft<{
        selectedGatewayId?: string;
        senderAccountNumber?: string;
        senderAccountTitle?: string;
        transactionId?: string;
        receiptDataUrl?: string | null;
        receiptName?: string | null;
      }>(PAY_DRAFT_KEY),
    []
  );

  const [selectedGatewayId, setSelectedGatewayId] = useState(
    savedPayDraft?.selectedGatewayId || list[0].id
  );
  React.useEffect(() => {
    if (list.length > 0 && !list.some((g) => g.id === selectedGatewayId)) {
      setSelectedGatewayId(list[0].id);
    }
  }, [list, selectedGatewayId]);
  const [senderAccountNumber, setSenderAccountNumber] = useState(
    savedPayDraft?.senderAccountNumber || ''
  );
  const [senderAccountTitle, setSenderAccountTitle] = useState(
    savedPayDraft?.senderAccountTitle || ''
  );
  const [transactionId, setTransactionId] = useState(savedPayDraft?.transactionId || '');
  const [receiptDataUrl, setReceiptDataUrl] = useState<string | null>(
    savedPayDraft?.receiptDataUrl || null
  );
  const [receiptName, setReceiptName] = useState<string | null>(savedPayDraft?.receiptName || null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const flushDraft = () => {
    saveSessionDraft(PAY_DRAFT_KEY, {
      selectedGatewayId,
      senderAccountNumber,
      senderAccountTitle,
      transactionId,
      receiptDataUrl,
      receiptName,
    });
  };

  React.useEffect(() => {
    flushDraft();
  });

  const handleClose = () => {
    clearSessionDraft(PAY_DRAFT_KEY);
    onDismiss();
  };

  const selectedGateway = list.find((g) => g.id === selectedGatewayId) || list[0];

  const handleCopy = (text: string, id: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    onNotify(`Copied: ${text}`);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await fileToCompressedDataUrl(file);
      const sizeKb = Math.max(1, Math.round(estimateDataUrlBytes(compressed) / 1024));
      setReceiptDataUrl(compressed);
      setReceiptName(`${file.name} (${sizeKb} KB)`);
      setErrorMsg(null);
    } catch (err) {
      setReceiptDataUrl(null);
      setReceiptName(null);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Receipt image compress nahi ho saki. Valid screenshot select karein.'
      );
    }
  };

  const handleConfirm = async () => {
    if (!senderAccountNumber.trim() || senderAccountNumber.trim().length < 4) {
      setErrorMsg('Sender Mobile / Account Number lazmi darj karein.');
      return;
    }
    if (!senderAccountTitle.trim()) {
      setErrorMsg('Sender Account Title lazmi darj karein.');
      return;
    }
    if (!transactionId.trim() || transactionId.trim().length < 3) {
      setErrorMsg('Transaction ID (TID) darj karein.');
      return;
    }
    if (!receiptDataUrl) {
      setErrorMsg('Payment screenshot proof attach karna lazmi hai.');
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit({
        paymentMethod: selectedGateway.bankName
          ? `${selectedGateway.bankName} (${selectedGateway.name})`
          : selectedGateway.name,
        transactionId: transactionId.trim(),
        receiptUploaded: true,
        senderAccountNumber: senderAccountNumber.trim(),
        senderAccountTitle: senderAccountTitle.trim(),
        receiptUri: receiptDataUrl,
      });
      clearSessionDraft(PAY_DRAFT_KEY);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Campaign submit nahi ho saki');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between">
          <div>
            <h3 className="text-base font-extrabold text-white">Send Payment &amp; Submit TID</h3>
            <p className="text-[11px] text-emerald-400 font-semibold">
              {serviceTitle} • Payable: {formatPkr(totalPrice)}
            </p>
          </div>
          <button type="button" onClick={handleClose} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-300">
              Select Official Receiving Account (Live Admin Sync):
            </p>
            {list.map((gw) => {
              const active = gw.id === selectedGatewayId;
              return (
                <div
                  key={gw.id}
                  onClick={() => setSelectedGatewayId(gw.id)}
                  className={`rounded-xl border p-3 flex items-center justify-between gap-2 cursor-pointer transition ${
                    active
                      ? 'bg-emerald-400/10 border-emerald-400'
                      : 'bg-[#020617] border-[#334155] hover:border-slate-500'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-white">{gw.name}</p>
                    <p className="text-[11px] text-slate-400">Title: {gw.accountTitle}</p>
                    <p className="text-xs font-mono font-bold text-emerald-400 mt-0.5 break-all">
                      {gw.accountNumberOrIBAN}
                    </p>
                    {gw.instructions && (
                      <p className="text-[10px] text-slate-400 mt-0.5">{gw.instructions}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCopy(gw.accountNumberOrIBAN, gw.id);
                    }}
                    className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#1E293B] border border-[#334155] text-xs font-bold text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === gw.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Your Sender Number *
              </label>
              <input
                type="text"
                value={senderAccountNumber}
                onChange={(e) => setSenderAccountNumber(e.target.value)}
                placeholder="03001234567"
                className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs font-mono text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Sender Account Title *
              </label>
              <input
                type="text"
                value={senderAccountTitle}
                onChange={(e) => setSenderAccountTitle(e.target.value)}
                placeholder="Your Account Name"
                className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-300 mb-1">
              Transaction ID (TID) *
            </label>
            <input
              type="text"
              value={transactionId}
              onChange={(e) => setTransactionId(e.target.value)}
              placeholder="e.g. EP-98431209"
              className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs font-mono text-white"
            />
          </div>

          <div className="rounded-xl bg-[#020617] border border-[#334155] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">Payment Screenshot Proof *</span>
              {receiptDataUrl && <BadgeCheck className="w-4 h-4 text-emerald-400" />}
            </div>
            {receiptDataUrl && (
              <div className="rounded-lg bg-black border border-emerald-400/30 p-2 flex items-center gap-2.5">
                <img
                  src={receiptDataUrl}
                  alt="Receipt preview"
                  className="h-14 w-16 rounded object-contain bg-black shrink-0"
                />
                {receiptName && (
                  <p className="text-[11px] font-mono text-emerald-400 truncate flex-1">
                    Attached: {receiptName}
                  </p>
                )}
              </div>
            )}
            <label className="w-full h-10 rounded-lg bg-[#1E293B] hover:bg-[#273549] border border-[#334155] hover:border-emerald-400/50 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer transition">
              <ImagePlus className="w-4 h-4 text-emerald-400" />
              {receiptDataUrl ? 'Change Payment Screenshot Receipt' : 'Upload Payment Screenshot Receipt'}
              <input
                type="file"
                accept="image/*"
                onClick={flushDraft}
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
            </label>
          </div>

          {errorMsg && (
            <p className="text-xs font-semibold text-red-400 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {errorMsg}
            </p>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#334155] flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleClose}
            className="flex-1 h-11 rounded-xl border border-[#334155] text-slate-300 text-xs font-bold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="flex-[2] h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer"
          >
            {submitting ? 'Submitting Order...' : `Confirm & Verify (${formatPkr(totalPrice)})`}
          </button>
        </div>
      </div>
    </div>
  );
};

/* =================== AUTO-APPROVAL MODAL =================== */

interface AutoApprovalModalProps {
  state: Exclude<AutoApprovalState, { kind: 'idle' }>;
  onDismiss: () => void;
}

const AutoApprovalModal: React.FC<AutoApprovalModalProps> = ({
  state,
  onDismiss,
}) => {
  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#0F172A] border border-emerald-400/50 p-6 shadow-2xl space-y-4 text-center">
        {state.kind === 'polling' && (
          <>
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-400/15 border border-emerald-400/40 flex items-center justify-center text-emerald-400">
              <Loader2 className="w-7 h-7 animate-spin" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">Bank Robot Auto-Verification</h3>
              <p className="text-xs font-mono text-amber-400 font-bold mt-1 tabular-nums">
                {state.elapsedSeconds}s / {state.totalWaitSeconds}s • TID: {state.transactionId}
              </p>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{state.statusMessage}</p>
            <div className="pt-2">
              <button
                type="button"
                onClick={onDismiss}
                className="w-full h-11 rounded-xl border border-[#334155] hover:border-emerald-400/50 text-slate-200 hover:text-white text-xs font-bold cursor-pointer transition"
              >
                Continue in Background
              </button>
            </div>
          </>
        )}

        {state.kind === 'verified' && (
          <>
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-400/20 border border-emerald-400 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-extrabold text-white">Campaign Live!</h3>
            <p className="text-xs text-emerald-300 font-semibold">{state.message}</p>
            <p className="text-xs text-slate-400 font-mono">
              {state.serviceTitle} • {state.targetQuantity.toLocaleString()} units • TID {state.transactionId}
            </p>
            <button
              type="button"
              onClick={onDismiss}
              className="w-full h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer"
            >
              Done
            </button>
          </>
        )}

        {state.kind === 'pending_manual' && (
          <>
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-400/15 border border-amber-400/50 flex items-center justify-center text-amber-400">
              <Clock className="w-7 h-7" />
            </div>
            <h3 className="text-base font-extrabold text-white">Pending Admin Manual Review</h3>
            <p className="text-xs text-slate-300 leading-relaxed">{state.reason}</p>
            <p className="text-[11px] font-mono text-slate-400">
              Order ID: {state.campaignId} • TID: {state.transactionId}
            </p>
            <button
              type="button"
              onClick={onDismiss}
              className="w-full h-11 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#020617] text-xs font-extrabold cursor-pointer"
            >
              Okay, Got It
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default CreateCampaignScreen;

