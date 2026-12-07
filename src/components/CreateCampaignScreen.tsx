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
  CampaignTypeConfig,
  ClientCampaign,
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
} from '../types/models';
import {
  AutoApprovalState,
  calculateBasePricePKR,
  ResolvedPlanConfig,
} from '../hooks/useClientCampaigns';
import { estimateDataUrlBytes, fileToCompressedDataUrl, formatPkr, roundPkr } from '../utils/crypto';
import { RomanUrduGuideCard } from './RomanUrduGuideCard';

interface CreateCampaignScreenProps {
  campaigns: ClientCampaign[];
  selectedPlatformGroup: ServicePlatformGroup;
  onSelectPlatformGroup: (group: ServicePlatformGroup) => void;
  selectedType: CampaignTypeConfig;
  onSelectType: (type: CampaignTypeConfig) => void;
  resolvePlan: (type: CampaignTypeConfig) => ResolvedPlanConfig;
  activePlanConfig: ResolvedPlanConfig;
  targetUrl: string;
  onTargetUrlChange: (url: string) => void;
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
  goldenCardDiscount?: GoldenCardDiscountBreakdown;
  returnVoucherBalancePkr?: number;
  voucherMaxDiscountPct?: number;
  voucherDiscount?: ReturnVoucherDiscountBreakdown;
  applyReturnVoucher?: boolean;
  onToggleReturnVoucher?: (enabled: boolean) => void;
  walletBalancePkr?: number;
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
  }) => Promise<void>;
  autoApprovalState: AutoApprovalState;
  onDismissAutoApproval: () => void;
  isSuspended: boolean;
  gateways?: OfficialGateway[];
  freeMonetizationEnabled?: boolean;
  freePackageLimit?: number;
  hiddenServices?: string[];
  onNotify: (msg: string) => void;
}

export const CreateCampaignScreen: React.FC<CreateCampaignScreenProps> = ({
  campaigns,
  selectedPlatformGroup,
  onSelectPlatformGroup,
  selectedType,
  onSelectType,
  resolvePlan,
  activePlanConfig,
  targetUrl,
  onTargetUrlChange,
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
  goldenCardDiscount,
  returnVoucherBalancePkr = 0,
  voucherMaxDiscountPct = 30,
  voucherDiscount,
  applyReturnVoucher = false,
  onToggleReturnVoucher,
  walletBalancePkr = 0,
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
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);

  const discount = useMemo(
    () => goldenCardDiscount ?? calculateGoldenCardDiscount(totalPrice, goldenCardStatus),
    [goldenCardDiscount, totalPrice, goldenCardStatus]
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
  const canPayViaWallet = allowEarningsPromotion && !freeMonetizationEnabled && finalPayablePkr > 0 && walletBalancePkr + 0.001 >= finalPayablePkr;

  const validateStep2 = (): boolean => {
    const isMulti = supportsMultipleVideoLinks(activePlanConfig.serviceId);
    const urls = (isMulti ? targetUrls : [targetUrls[0] || targetUrl]).map((u) => u.trim()).filter(Boolean);
    if (urls.length === 0 || urls.some((u) => u.length < 4)) {
      onNotify('Barah-e-karam valid target link / URL darj karein (e.g. https://...)');
      return false;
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
    if (targetCount < activePlanConfig.minQuantity) {
      onNotify(`Minimum quantity is ${activePlanConfig.minQuantity} ${activePlanConfig.unitLabel}`);
      return false;
    }
    return true;
  };

  const handleDirectWalletPay = async () => {
    if (!validateStep2()) return;
    if (!allowEarningsPromotion) {
      onNotify('Wallet se promotion filhaal Admin ne band ki hui hai.');
      return;
    }
    if (walletBalancePkr + 0.001 < finalPayablePkr) {
      onNotify(
        `Wallet balance kam hai! Available: ${formatPkr(walletBalancePkr)}, Required: ${formatPkr(finalPayablePkr)}.`
      );
      return;
    }
    setLaunchingWallet(true);
    try {
      await onSubmitOrder({
        paymentMethod: 'Boss Social Wallet',
        transactionId: 'WALLET-INSTANT',
        receiptUploaded: false,
        senderAccountNumber: 'WALLET',
        senderAccountTitle: 'Boss Social Wallet',
        receiptUri: null,
        isWalletPay: true,
      });
      setWizardStep(4);
    } finally {
      setLaunchingWallet(false);
    }
  };

  const handleDirectFreeLaunch = async () => {
    const isMulti = supportsMultipleVideoLinks(activePlanConfig.serviceId);
    const urls = (isMulti ? targetUrls : [targetUrls[0] || targetUrl]).map((u) => u.trim()).filter(Boolean);
    if (urls.length === 0 || urls.some((u) => u.length < 4)) {
      onNotify('Barah-e-karam valid target link / URL darj karein (e.g. https://...)');
      return;
    }
    if (
      activePlanConfig.serviceId.toLowerCase() === 'trustpilot-reviews' &&
      !isValidTrustpilotReviewUrl(urls[0])
    ) {
      onNotify(
        'Please enter a valid Trustpilot business review URL (e.g. https://www.trustpilot.com/review/yourbusiness.com).'
      );
      return;
    }
    if (targetCount < activePlanConfig.minQuantity) {
      onNotify(`Minimum quantity is ${activePlanConfig.minQuantity} ${activePlanConfig.unitLabel}`);
      return;
    }
    setLaunchingFree(true);
    try {
      await onSubmitOrder({
        paymentMethod: 'Admin Free Grant',
        transactionId: 'FREE-MONETIZATION-GRANT',
        receiptUploaded: false,
        senderAccountNumber: 'FREE-GRANT',
        senderAccountTitle: 'Admin Free Grant',
        receiptUri: null,
        isFreeGrant: true,
      });
    } finally {
      setLaunchingFree(false);
    }
  };
  const filteredServices = useMemo(() => {
    const hiddenSet = new Set(hiddenServices.map((s) => s.toLowerCase()));
    const visible = CAMPAIGN_TYPES.filter(
      (t) => !hiddenSet.has(t.serviceId.toLowerCase())
    );
    const pool = visible.length > 0 ? visible : CAMPAIGN_TYPES;
    if (selectedPlatformGroup === ServicePlatformGroup.ALL) return pool;
    return pool.filter((t) => t.platformGroup === selectedPlatformGroup);
  }, [selectedPlatformGroup, hiddenServices]);

  const strikeTotal = useMemo(() => calculateStrikeThroughTotal(totalPrice), [totalPrice]);
  const isMultiLinkVideoService = supportsMultipleVideoLinks(activePlanConfig.serviceId);
  const filledLinksCount = targetUrls.filter((u) => u.trim().length > 0).length;

  return (
    <div className="space-y-5">
      <RomanUrduGuideCard
        sectionTitle="Promote (4-Step Campaign Wizard)"
        subtitle="4 asaan steps mein apna channel, video, app ya website promote karein"
        steps={[
          {
            title: '1. Platform & Package',
            detail: 'YouTube, TikTok, Instagram, Facebook ya Trustpilot mein se apna desired package select karein.',
          },
          {
            title: '2. Link & Quantity',
            detail: 'Apni video/channel/page ka sahi link paste karein aur quantity set karein.',
          },
          {
            title: '3. Payment & Golden Card',
            detail: 'Agar aap ka VIP Golden Card active hai to 5% ya 8% discount khud lag jayega. Wallet ya Bank/EasyPaisa se pay karein.',
          },
        ]}
        tip="Order submit karne ke baad Step 4 (Live Orders) mein live progress dekh sakte hain: Completed / Total — Remaining."
      />

      {/* Header Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#064E3B]/60 via-[#0B1221] to-[#020617] border border-emerald-400/25 p-5 shadow-xl">
        <div className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full bg-emerald-400/15 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 text-[11px] font-extrabold">
              <Rocket className="w-3.5 h-3.5" />
              21 ORGANIC GROWTH SERVICES
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-2">
              Promote Your Channel, App, or Brand
            </h2>
            <p className="text-xs text-slate-300/90 mt-0.5">
              100% Real Pakistani Users · Pure PKR Pricing · Instant Bank Verification
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {goldenCardStatus && goldenCardStatus.tier !== 'NONE' && (
              <div className="rounded-2xl bg-amber-400/15 border border-amber-300/55 px-3.5 py-2 text-right">
                <p className="text-[10px] font-black uppercase text-amber-200">
                  {goldenCardStatus.tier === 'VIP_GOLD_8' ? '👑 VIP Golden Card' : '🏅 Golden Card'}
                </p>
                <p className="text-xs font-extrabold text-white">
                  {goldenCardStatus.discountPct}% OFF • Quota {formatPkr(goldenCardStatus.remainingQuotaPKR)}
                </p>
              </div>
            )}
            <div className="rounded-2xl bg-white/[0.04] backdrop-blur-md border border-amber-400/40 px-4 py-2 text-right">
              <p className="text-[10px] font-extrabold uppercase text-amber-400">33% Promo Active</p>
              <p className="text-xs font-extrabold text-white">Live Rate Sync</p>
            </div>
          </div>
        </div>
      </section>

      {/* Clean 4-Step Wizard Navigation Bar */}
      <nav aria-label="Promote wizard steps" className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {(
          [
            { step: 1 as const, label: 'Platform & Package', hint: 'Service chunein' },
            { step: 2 as const, label: 'Link & Quantity', hint: 'URL aur tadaad' },
            { step: 3 as const, label: 'Payment', hint: 'Discount & pay' },
            { step: 4 as const, label: `Live Orders (${campaigns.length})`, hint: 'Progress dekhein' },
          ] as const
        ).map((item) => {
          const isCurrent = wizardStep === item.step;
          const isDone = wizardStep > item.step && item.step < 4;
          return (
            <button
              key={item.step}
              type="button"
              onClick={() => setWizardStep(item.step)}
              className={`rounded-2xl border p-3 text-left transition cursor-pointer flex items-center gap-2.5 ${
                isCurrent
                  ? 'bg-emerald-400 text-[#020617] border-emerald-300 shadow-md shadow-emerald-500/20'
                  : isDone
                    ? 'bg-emerald-500/10 text-emerald-200 border-emerald-400/35 hover:bg-emerald-500/15'
                    : 'bg-[#0B1221] text-slate-300 border-white/[0.08] hover:border-emerald-400/40'
              }`}
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-xs font-black ${
                  isCurrent
                    ? 'bg-[#020617] text-emerald-300'
                    : isDone
                      ? 'bg-emerald-400/25 text-emerald-200'
                      : 'bg-white/[0.08] text-slate-300'
                }`}
              >
                {isDone ? '✓' : item.step}
              </span>
              <div className="min-w-0 leading-tight">
                <p className="text-xs font-extrabold truncate">{item.label}</p>
                <p
                  className={`text-[10px] truncate ${
                    isCurrent ? 'text-[#020617]/75 font-semibold' : 'text-slate-400'
                  }`}
                >
                  {item.hint}
                </p>
              </div>
            </button>
          );
        })}
      </nav>

      {/* STEP 1: Platform Filter Chips + Service Cards */}
      {wizardStep === 1 && (
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0B1221]/80 px-3.5 py-2">
          <p className="text-xs text-slate-300">
            <strong className="text-emerald-300">Step 1:</strong> Pehle apna platform aur package select karein, phir <strong className="text-white">Next</strong> dabayein.
          </p>
          <button
            type="button"
            onClick={() => setWizardStep(2)}
            className="px-3.5 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer shrink-0"
          >
            Next: Link &amp; Quantity →
          </button>
        </div>
        <div data-drag-scroll="x" className="flex items-center gap-2 overflow-x-auto pb-1 select-none">
          {Object.values(ServicePlatformGroup).map((grp) => {
            const active = selectedPlatformGroup === grp;
            return (
              <button
                key={grp}
                type="button"
                onClick={() => onSelectPlatformGroup(grp)}
                className={`shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-emerald-400 text-[#020617] border-emerald-400 font-extrabold shadow-md shadow-emerald-500/20'
                    : 'bg-[#0B1221] text-slate-300 border-white/[0.08] hover:border-emerald-400/40'
                }`}
              >
                {SERVICE_PLATFORM_LABELS[grp]}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {filteredServices.map((service) => {
            const active = selectedType.id === service.id;
            const resolved = resolvePlan(service);
            const sampleQty = resolved.minQuantity;
            const sampleBase = calculateBasePricePKR(sampleQty, resolved);
            const sampleTotal = roundPkr(sampleBase * (1 + resolved.taxPercent / 100));
            const sampleStrike = calculateStrikeThroughTotal(sampleTotal);

            const isStarter200Popular = service.id === 'YT_VIEWS_60S';
            const isLongWatchPopular = service.id === 'YT_VIEWS_120S';
            const isPopular = isStarter200Popular || isLongWatchPopular;

            return (
              <button
                key={service.id}
                type="button"
                onClick={() => onSelectType(service)}
                className={`relative overflow-hidden p-4 rounded-2xl backdrop-blur-md border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between gap-2.5 ${
                  active
                    ? 'bg-emerald-500/15 border-emerald-400 ring-1 ring-emerald-400/50 shadow-xl shadow-emerald-500/15'
                    : isPopular
                      ? 'bg-white/[0.05] border-amber-400/45 hover:bg-white/[0.08] hover:border-amber-300 shadow-lg'
                      : 'bg-white/[0.03] border-white/[0.09] hover:bg-white/[0.06] hover:border-emerald-400/40 shadow-lg'
                }`}
              >
                {isPopular && (
                  <div className="absolute top-0 right-0 bg-gradient-to-r from-amber-400 via-orange-400 to-amber-300 text-[#020617] text-[9px] font-black tracking-wide px-2.5 py-1 rounded-bl-xl shadow-md">
                    🔥 MOST POPULAR{isStarter200Popular ? ' • Rs. 200+ Starter' : ' • High Retention'}
                  </div>
                )}

                <div className={isPopular ? 'pt-4' : ''}>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md"
                      style={{ backgroundColor: `${service.brandColor}24`, color: service.brandColor }}
                    >
                      {sanitizeServiceLabel(SERVICE_PLATFORM_LABELS[service.platformGroup])}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 line-through tabular-nums">
                      {formatPkr(sampleStrike)}
                    </span>
                  </div>
                  <h3 className="text-sm font-extrabold text-white mt-2 leading-snug">
                    {sanitizeServiceLabel(service.title)}
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                    {sanitizeServiceLabel(service.subtitle)}
                  </p>
                </div>

                <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between gap-1 text-xs">
                  <span className="text-slate-300 font-semibold truncate">
                    {service.serviceId === 'static-banner-ad-7d'
                      ? 'Banner Placement'
                      : '⚡ Real Pakistani Humans • Non-Drop'}
                  </span>
                  <span className="font-mono font-extrabold text-emerald-400 tabular-nums shrink-0">
                    {formatPkr(sampleTotal)} / {sampleQty}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-400/30 bg-[#0B1221] p-3.5">
          <div className="min-w-0">
            <p className="text-[11px] text-slate-400">Selected Package:</p>
            <p className="text-sm font-extrabold text-white truncate">
              {sanitizeServiceLabel(selectedType.title)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setWizardStep(2)}
            className="px-5 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-black cursor-pointer shrink-0"
          >
            Continue to Step 2 →
          </button>
        </div>
      </section>
      )}

      {/* STEP 2 & STEP 3: Order Configurator + Live Dynamic Pricing / Payment Card */}
      {(wizardStep === 2 || wizardStep === 3) && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Target URL & Quantity Controls */}
        <section className={`${wizardStep === 2 ? 'lg:col-span-12' : 'lg:col-span-7 hidden lg:block'} rounded-3xl bg-[#0B1221]/95 backdrop-blur-md border border-white/[0.08] p-5 space-y-4 shadow-xl`}>
          <p className="text-xs text-amber-200/90 rounded-xl bg-amber-500/[0.07] border border-amber-400/25 px-3 py-2">
            💡 <strong>Step 2 Guide:</strong> Apni video, channel ya website ka exact link paste karein aur quantity choose kar ke Payment step par jayein.
          </p>
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-white">
              Configure Order: {sanitizeServiceLabel(selectedType.title)}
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
              step={activePlanConfig.step}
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
                ? 'Aap apne Boss Social Wallet balance ya EasyPaisa/JazzCash/Bank se payment kar sakte hain.'
                : 'EasyPaisa, JazzCash ya Bank transfer par exact Final Payable amount bhej kar TID submit karein.'}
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
                {allowEarningsPromotion && (
                  <button
                    type="button"
                    disabled={isSuspended || launchingWallet || !canPayViaWallet}
                    onClick={() => void handleDirectWalletPay()}
                    className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer border ${
                      canPayViaWallet
                        ? 'bg-gradient-to-r from-amber-300 to-yellow-200 hover:opacity-95 text-[#020617] border-amber-200 shadow-lg shadow-amber-500/20'
                        : 'bg-[#1E293B] text-slate-400 border-white/10 cursor-not-allowed'
                    }`}
                  >
                    {launchingWallet ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Wallet className="w-4 h-4" />
                    )}
                    <span>
                      {launchingWallet
                        ? 'Deducting from Wallet...'
                        : canPayViaWallet
                          ? `Pay via Boss Social Wallet (${formatPkr(finalPayablePkr)})`
                          : `Boss Social Wallet (${formatPkr(walletBalancePkr)} available — insufficient)`}
                    </span>
                  </button>
                )}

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
              const statusMeta = CAMPAIGN_STATUS_META[c.status];
              const pct = c.targetCount > 0 ? Math.min(100, Math.round((c.deliveredCount / c.targetCount) * 100)) : 0;
              const isGift = isAdminGiftCampaignDisplay(c);
              return (
                <div
                  key={c.id}
                  className="rounded-xl bg-[#020617] border border-[#334155] p-3.5 space-y-2"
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
                      className="px-2.5 py-0.5 rounded-md text-[11px] font-extrabold"
                      style={{ backgroundColor: `${statusMeta.color}22`, color: statusMeta.color }}
                    >
                      {statusMeta.label}
                    </span>
                  </div>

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
                      <span className="font-bold text-emerald-400">{pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#1E293B] overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                    <span>
                      {c.paymentMethod} • TID: <strong className="text-slate-200">{c.transactionId}</strong>
                    </span>
                    <span className="font-mono font-bold text-emerald-400 tabular-nums">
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
              ? `${selectedType.title} (${discount.discountPct}% Golden Card OFF)`
              : selectedType.title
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
};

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
  const [selectedGatewayId, setSelectedGatewayId] = useState(list[0].id);
  const [senderAccountNumber, setSenderAccountNumber] = useState('');
  const [senderAccountTitle, setSenderAccountTitle] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState<string | null>(null);
  const [receiptName, setReceiptName] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
        paymentMethod: selectedGateway.name,
        transactionId: transactionId.trim(),
        receiptUploaded: true,
        senderAccountNumber: senderAccountNumber.trim(),
        senderAccountTitle: senderAccountTitle.trim(),
        receiptUri: receiptDataUrl,
      });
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
          <button type="button" onClick={onDismiss} className="text-slate-400 hover:text-white p-1 cursor-pointer">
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
            {receiptName && (
              <p className="text-[11px] font-mono text-emerald-400 truncate">Attached: {receiptName}</p>
            )}
            <label className="w-full h-10 rounded-lg bg-[#1E293B] hover:bg-[#273549] border border-[#334155] hover:border-emerald-400/50 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer transition">
              <ImagePlus className="w-4 h-4 text-emerald-400" />
              Upload Payment Screenshot Receipt
              <input type="file" accept="image/*" onChange={(e) => void handleFileChange(e)} className="hidden" />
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
            onClick={onDismiss}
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

