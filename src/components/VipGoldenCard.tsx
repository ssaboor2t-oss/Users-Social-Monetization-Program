import React from 'react';
import {
  Award,
  CalendarClock,
  CheckCircle2,
  Crown,
  Lock,
  ShieldAlert,
  Sparkles,
  ShoppingBag,
  Users,
} from 'lucide-react';
import {
  DEFAULT_GOLDEN_CARD_CONFIG,
  type GoldenCardConfig,
  type GoldenCardStatus,
} from '../types/models';

interface VipGoldenCardProps {
  status: GoldenCardStatus;
  config?: GoldenCardConfig;
  memberName?: string;
  referralCode?: string;
  onUseDiscount?: () => void;
}

function formatCardDate(ms?: number): string | null {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return null;
  try {
    return new Date(ms).toLocaleDateString('en-PK', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return null;
  }
}

export const VipGoldenCard: React.FC<VipGoldenCardProps> = React.memo(({
  status,
  config = DEFAULT_GOLDEN_CARD_CONFIG,
  memberName,
  referralCode,
  onUseDiscount,
}) => {
  const isEnabled = config.enabled && status.enabled !== false;
  const isVip = status.tier === 'VIP_GOLD_8' || status.tierKey === 'tier_8';
  const isGold = status.tier === 'GOLD_5' || status.tierKey === 'tier_5';
  const isUnlocked = isGold || isVip;
  const isExpired = Boolean(isUnlocked && status.isExpired === true);
  const isActive = Boolean(isUnlocked && isEnabled && !isExpired);

  const tier5Pct = config.tier5DiscountPercent;
  const tier5Limit = config.tier5ShoppingLimitPKR;
  const tier5Users = config.tier5MinReferredUsers;
  const tier5Buyers = config.tier5MinReferredBuyers;

  const tier8Pct = config.tier8DiscountPercent;
  const tier8Limit = config.tier8ShoppingLimitPKR;
  const tier8Users = config.tier8MinReferredUsers;
  const tier8Buyers = config.tier8MinReferredBuyers;

  const maxPct = Math.max(tier5Pct, tier8Pct);
  const displayTierPct = isVip ? tier8Pct : isGold ? tier5Pct : maxPct;
  const effectivePct = status.discountPct > 0 ? status.discountPct : displayTierPct;

  const expiryDateLabel = formatCardDate(status.expiresAtMs);
  const validFromLabel = formatCardDate(status.validFromMs);
  const isPastExpiryDate = Boolean(status.expiresAtMs && status.expiresAtMs <= Date.now());
  const isQuotaExhausted =
    isExpired && !isPastExpiryDate && status.shoppingLimitPKR > 0 && status.remainingQuotaPKR <= 0;

  // Progress targets driven by live Admin config
  const targetUsers = isGold || isVip ? tier8Users : tier5Users;
  const targetBuyers = isGold || isVip ? tier8Buyers : tier5Buyers;

  const userPct =
    targetUsers > 0 ? Math.min(100, Math.round((status.referredUsersCount / targetUsers) * 100)) : 100;
  const buyerPct =
    targetBuyers > 0 ? Math.min(100, Math.round((status.referredBuyersCount / targetBuyers) * 100)) : 100;

  const quotaPct =
    status.shoppingLimitPKR > 0
      ? Math.min(100, Math.round((status.remainingQuotaPKR / status.shoppingLimitPKR) * 100))
      : 0;

  const enabledCategories = [
    config.applyToPackages ? 'Packages' : null,
    config.applyToShop ? 'Shop' : null,
    config.applyToEscrow ? 'Escrow' : null,
    config.applyToAuctions ? 'Auctions' : null,
  ].filter((c): c is string => Boolean(c));

  const categorySummaryText =
    enabledCategories.length > 0 ? enabledCategories.join(', ') : 'No categories active';

  const statusBadgeLabel = !isEnabled
    ? 'PAUSED BY ADMIN'
    : isExpired
    ? 'EXPIRED'
    : isActive
    ? 'ACTIVE'
    : `UP TO ${maxPct}% OFF`;

  const validityText = isExpired
    ? expiryDateLabel
      ? `Expired on ${expiryDateLabel}`
      : isQuotaExhausted
      ? 'Quota Exhausted (100% Used)'
      : 'Validity Ended'
    : expiryDateLabel
    ? `Valid till ${expiryDateLabel}`
    : validFromLabel
    ? `Active since ${validFromLabel}`
    : 'Ongoing Validity';

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border p-3 shadow-lg transition-all ${
        isExpired
          ? 'border-rose-400/40 bg-gradient-to-br from-[#231919] via-[#2c211e] to-[#141010] shadow-rose-950/30'
          : isActive && isVip
          ? 'border-yellow-200/80 bg-gradient-to-br from-[#3a2604] via-[#7c530e] to-[#231603] shadow-amber-500/25'
          : isActive && isGold
          ? 'border-amber-300/70 bg-gradient-to-br from-[#2f1f05] via-[#66440c] to-[#1c1304] shadow-amber-500/20'
          : !isEnabled && isUnlocked
          ? 'border-rose-400/35 bg-gradient-to-br from-[#231a14] via-[#2b1f17] to-[#141114]'
          : 'border-amber-500/25 bg-gradient-to-br from-[#171923] via-[#211d15] to-[#11131b]'
      }`}
    >
      {/* Metallic glow accents */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -right-14 -top-14 h-36 w-36 rounded-full blur-3xl ${
          isActive
            ? 'bg-amber-300/35'
            : isExpired
            ? 'bg-rose-500/15'
            : 'bg-amber-500/10'
        }`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -bottom-16 -left-12 h-32 w-32 rounded-full blur-3xl ${
          isActive && isVip
            ? 'bg-yellow-200/30'
            : isExpired
            ? 'bg-amber-900/15'
            : 'bg-amber-500/10'
        }`}
      />

      <div className="relative z-10 space-y-2.5">
        {/* Dedicated Metallic Card Face when 5% or 8% is unlocked (ACTIVE / EXPIRED / PAUSED) */}
        {isUnlocked ? (
          <div
            className={`relative overflow-hidden rounded-xl border p-3 shadow-inner ${
              isExpired
                ? 'border-rose-300/25 bg-gradient-to-br from-[#342a26] via-[#261f1d] to-[#181414]'
                : isActive && isVip
                ? 'border-yellow-100/60 bg-gradient-to-br from-[#523809] via-[#a37218] to-[#3c2705]'
                : isActive && isGold
                ? 'border-amber-200/50 bg-gradient-to-br from-[#453008] via-[#896015] to-[#2e1e04]'
                : 'border-amber-300/25 bg-gradient-to-br from-[#332718] via-[#261d14] to-[#181310]'
            }`}
          >
            {/* Subtle diagonal metallic sheen */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 bg-gradient-to-tr ${
                isExpired
                  ? 'from-transparent via-white/[0.03] to-transparent'
                  : 'from-transparent via-yellow-100/[0.12] to-transparent'
              }`}
            />

            <div className="relative z-10 space-y-2.5">
              {/* Top row: Emblem + Title + Status badge */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border shadow-sm ${
                      isExpired
                        ? 'border-rose-300/30 bg-black/40 text-rose-300'
                        : isVip
                        ? 'border-yellow-100/80 bg-gradient-to-br from-yellow-100 via-amber-300 to-yellow-600 text-amber-950'
                        : 'border-amber-200/70 bg-gradient-to-br from-amber-200 via-amber-400 to-amber-700 text-amber-950'
                    }`}
                  >
                    {isExpired ? (
                      <ShieldAlert className="h-4 w-4" />
                    ) : isVip ? (
                      <Crown className="h-4 w-4" />
                    ) : (
                      <Award className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p
                      className={`text-[9px] font-bold uppercase tracking-[0.14em] truncate ${
                        isExpired ? 'text-rose-200/75' : 'text-yellow-100/85'
                      }`}
                    >
                      Boss Social Privilege
                    </p>
                    <h3 className="text-sm font-extrabold tracking-tight text-white leading-snug truncate">
                      {isVip ? 'VIP Golden Card' : 'Golden Card'}
                    </h3>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-black tracking-wider shrink-0 whitespace-nowrap ${
                    isExpired
                      ? 'border-rose-400/60 bg-rose-500/25 text-rose-100'
                      : !isEnabled
                      ? 'border-rose-400/40 bg-rose-500/20 text-rose-200'
                      : 'border-emerald-300/70 bg-emerald-500/25 text-emerald-100 shadow-sm'
                  }`}
                >
                  {isActive && <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />}
                  {isExpired && <ShieldAlert className="h-3 w-3 shrink-0" />}
                  {statusBadgeLabel}
                </span>
              </div>

              {/* Middle row: Embossed chip + big Discount % + Validity */}
              <div className="flex items-end justify-between gap-3 pt-0.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  {/* Metallic EMV chip visual */}
                  <div
                    aria-hidden="true"
                    className={`h-7 w-9 shrink-0 rounded-md border grid grid-cols-3 grid-rows-2 gap-px p-0.5 ${
                      isExpired
                        ? 'border-slate-400/30 bg-slate-500/20'
                        : 'border-yellow-100/70 bg-gradient-to-br from-yellow-200 via-amber-300 to-yellow-500'
                    }`}
                  >
                    <span className="rounded-[1px] border border-amber-950/25" />
                    <span className="rounded-[1px] border border-amber-950/25" />
                    <span className="rounded-[1px] border border-amber-950/25" />
                    <span className="rounded-[1px] border border-amber-950/25" />
                    <span className="rounded-[1px] border border-amber-950/25" />
                    <span className="rounded-[1px] border border-amber-950/25" />
                  </div>
                  <div className="min-w-0">
                    <p
                      className={`text-lg font-black leading-none tracking-tight tabular-nums ${
                        isExpired ? 'text-slate-300 line-through decoration-rose-400/80' : 'text-yellow-50'
                      }`}
                    >
                      {effectivePct}% OFF
                    </p>
                    <p
                      className={`mt-1 text-[10px] font-semibold truncate ${
                        isExpired ? 'text-rose-200/85' : 'text-yellow-100/85'
                      }`}
                    >
                      {isExpired
                        ? isQuotaExhausted
                          ? 'Card limit poori ho chuki'
                          : 'Discount Expired'
                        : isActive
                        ? 'Auto-applied at checkout'
                        : 'Temporarily paused'}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <p className="text-[9px] font-bold uppercase tracking-wider text-yellow-100/70 flex items-center justify-end gap-1">
                    <CalendarClock className="h-3 w-3 shrink-0" />
                    Validity
                  </p>
                  <p
                    className={`mt-0.5 text-[10px] font-extrabold leading-tight ${
                      isExpired ? 'text-rose-200' : 'text-white'
                    }`}
                  >
                    {validityText}
                  </p>
                </div>
              </div>

              {/* Bottom card face line: Member Name + Referral ID */}
              <div className="flex items-center justify-between gap-2 border-t border-white/15 pt-2 text-[10px]">
                <span className="font-semibold text-yellow-50/90 truncate">
                  {memberName || 'VIP Member'}
                </span>
                <span className="font-mono font-bold tracking-wider text-yellow-100/90 shrink-0">
                  {referralCode ? `ID: ${referralCode}` : isVip ? 'TIER 8%' : 'TIER 5%'}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* Locked state header (unchanged behavior) */
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300 shadow-inner">
                <Lock className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[9px] font-bold uppercase tracking-wider text-amber-200/80 truncate">
                  Boss Social Privilege
                </p>
                <h3 className="text-sm font-bold tracking-tight text-white leading-snug truncate">
                  VIP Golden Card (Locked)
                </h3>
                {(memberName || referralCode) && (
                  <p className="text-[10px] text-amber-100/70 truncate leading-tight">
                    {memberName ? memberName : 'Member'}
                    {referralCode ? ` • ID: ${referralCode}` : ''}
                  </p>
                )}
              </div>
            </div>

            <div
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-extrabold tracking-wide shrink-0 whitespace-nowrap ${
                !isEnabled
                  ? 'border-rose-400/40 bg-rose-500/20 text-rose-200'
                  : 'border-amber-400/30 bg-black/40 text-amber-200'
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0" />
              {statusBadgeLabel}
            </div>
          </div>
        )}

        {/* Active / Expired Quota Bar OR Locked Tier Overview */}
        {isUnlocked ? (
          <div
            className={`rounded-lg border p-2 space-y-1.5 ${
              isExpired
                ? 'border-rose-400/25 bg-rose-950/25'
                : 'border-amber-200/25 bg-black/30'
            }`}
          >
            <div className="flex flex-col gap-0.5 text-[11px]">
              <span className="font-semibold text-amber-100 flex items-center gap-1">
                {isExpired ? (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                ) : (
                  <CheckCircle2
                    className={`h-3.5 w-3.5 shrink-0 ${isEnabled ? 'text-emerald-300' : 'text-rose-300'}`}
                  />
                )}
                {isExpired
                  ? isQuotaExhausted
                    ? `Card Expired — Shopping quota mukammal use ho chuka hai`
                    : `Card Expired — Validity khatam ho chuki hai`
                  : isEnabled
                  ? `Active Discount (${effectivePct}% OFF)`
                  : `Discount Paused by Admin (${displayTierPct}% tier)`}
              </span>
              <span className="font-extrabold text-amber-200 font-mono tabular-nums">
                Remaining: Rs. {Math.round(status.remainingQuotaPKR).toLocaleString()} / Rs.{' '}
                {Math.round(status.shoppingLimitPKR).toLocaleString()}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/50 border border-amber-200/15">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  isExpired
                    ? 'bg-rose-400/60'
                    : 'bg-gradient-to-r from-amber-300 via-yellow-200 to-emerald-300'
                }`}
                style={{ width: `${quotaPct}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-amber-100/75">
              <span>Used: Rs. {Math.round(status.usedShoppingPKR).toLocaleString()}</span>
              {isActive && onUseDiscount && status.remainingQuotaPKR > 0 && config.applyToPackages && (
                <button
                  type="button"
                  onClick={onUseDiscount}
                  className="font-bold text-amber-200 underline underline-offset-2 hover:text-white cursor-pointer"
                >
                  Promote par use karein →
                </button>
              )}
              {isExpired && (
                <span className="font-bold text-rose-300">
                  Renew ke liye Admin / Support se rabta karein
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-amber-400/25 bg-black/30 p-2 min-w-0">
              <p className="text-[9px] font-bold uppercase tracking-wider text-amber-300 truncate">
                Tier 1 • Golden
              </p>
              <p className="mt-0.5 text-xs font-extrabold text-white leading-snug">
                {tier5Pct}% OFF
              </p>
              <p className="text-[10px] text-amber-100/80 leading-tight">
                Up to Rs. {Math.round(tier5Limit).toLocaleString()}
              </p>
              <p className="text-[9px] text-slate-300 mt-0.5 leading-tight">
                {tier5Users} Users + {tier5Buyers} Buyers
              </p>
            </div>
            <div className="rounded-lg border border-yellow-300/30 bg-amber-500/[0.08] p-2 min-w-0">
              <p className="text-[9px] font-bold uppercase tracking-wider text-yellow-200 truncate">
                Tier 2 • VIP Gold
              </p>
              <p className="mt-0.5 text-xs font-extrabold text-white leading-snug">
                {tier8Pct}% OFF
              </p>
              <p className="text-[10px] text-yellow-100/80 leading-tight">
                Up to Rs. {Math.round(tier8Limit).toLocaleString()}
              </p>
              <p className="text-[9px] text-slate-300 mt-0.5 leading-tight">
                {tier8Users} Users + {tier8Buyers} Buyers
              </p>
            </div>
          </div>
        )}

        {/* Active categories row */}
        <div className="flex flex-wrap items-center gap-1.5 text-[9px]">
          <span className="font-bold uppercase tracking-wider text-amber-200/75">Valid on:</span>
          {enabledCategories.length > 0 && isEnabled && !isExpired ? (
            enabledCategories.map((cat) => (
              <span
                key={cat}
                className="rounded border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 font-bold text-emerald-200"
              >
                {cat}
              </span>
            ))
          ) : (
            <span className="rounded border border-rose-400/35 bg-rose-500/15 px-1.5 py-0.5 font-bold text-rose-200">
              {isExpired ? 'Card expired' : !isEnabled ? 'Temporarily paused' : 'None enabled'}
            </span>
          )}
        </div>

        {/* Milestone Progress Bars */}
        <div className="space-y-2 rounded-lg border border-white/10 bg-black/25 p-2.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-bold text-amber-100 leading-snug">
              {isVip
                ? isExpired
                  ? 'VIP Milestone Achieved (Renewal Required)'
                  : 'Maximum VIP Milestone Completed!'
                : isGold
                ? `Upgrade: VIP Golden Card (${tier8Pct}% OFF up to Rs. ${Math.round(tier8Limit).toLocaleString()})`
                : `Unlock Golden Card (${tier5Pct}% OFF up to Rs. ${Math.round(tier5Limit).toLocaleString()})`}
            </span>
            <span className="text-[10px] font-semibold text-amber-200/80 leading-tight">
              {isVip ? (isExpired ? 'Expired' : '100% Unlocked') : `Target: ${targetUsers} Users & ${targetBuyers} Buyers`}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="flex items-center gap-1 text-slate-200 truncate">
                  <Users className="h-3 w-3 text-amber-300 shrink-0" />
                  Users
                </span>
                <span className="font-bold font-mono text-white shrink-0">
                  {status.referredUsersCount}/{targetUsers}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-500"
                  style={{ width: `${userPct}%` }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="flex items-center gap-1 text-slate-200 truncate">
                  <ShoppingBag className="h-3 w-3 text-emerald-300 shrink-0" />
                  Buyers
                </span>
                <span className="font-bold font-mono text-white shrink-0">
                  {status.referredBuyersCount}/{targetBuyers}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-500"
                  style={{ width: `${buyerPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Short Roman Urdu Guide (live numbers) */}
        <p className="text-[10px] leading-snug text-amber-100/80">
          <strong className="text-amber-200">Note:</strong> {tier5Users} users + {tier5Buyers} paid buyers par{' '}
          <strong className="text-amber-200">
            {tier5Pct}% OFF (Rs. {Math.round(tier5Limit).toLocaleString()} tak)
          </strong>{' '}
          aur {tier8Users} users + {tier8Buyers} buyers par{' '}
          <strong className="text-yellow-200">
            {tier8Pct}% OFF (Rs. {Math.round(tier8Limit).toLocaleString()} tak)
          </strong>{' '}
          {isExpired
            ? 'abhi EXPIRED hai — naye discount ke liye card active/renew hona zaroori hai.'
            : isEnabled && enabledCategories.length > 0
            ? `${categorySummaryText} par auto-apply hota hai.`
            : 'filhal Admin settings se paused hai.'}
        </p>
      </div>
    </div>
  );
});
