import React from 'react';
import { Award, CheckCircle2, Crown, Lock, Sparkles, ShoppingBag, Users } from 'lucide-react';
import { DEFAULT_GOLDEN_CARD_CONFIG, type GoldenCardConfig, type GoldenCardStatus } from '../types/models';

interface VipGoldenCardProps {
  status: GoldenCardStatus;
  config?: GoldenCardConfig;
  memberName?: string;
  referralCode?: string;
  onUseDiscount?: () => void;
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

  const tier5Pct = config.tier5DiscountPercent;
  const tier5Limit = config.tier5ShoppingLimitPKR;
  const tier5Users = config.tier5MinReferredUsers;
  const tier5Buyers = config.tier5MinReferredBuyers;

  const tier8Pct = config.tier8DiscountPercent;
  const tier8Limit = config.tier8ShoppingLimitPKR;
  const tier8Users = config.tier8MinReferredUsers;
  const tier8Buyers = config.tier8MinReferredBuyers;

  const maxPct = Math.max(tier5Pct, tier8Pct);

  // Progress targets driven by live Admin config
  const targetUsers = isGold || isVip ? tier8Users : tier5Users;
  const targetBuyers = isGold || isVip ? tier8Buyers : tier5Buyers;

  const userPct = targetUsers > 0 ? Math.min(100, Math.round((status.referredUsersCount / targetUsers) * 100)) : 100;
  const buyerPct = targetBuyers > 0 ? Math.min(100, Math.round((status.referredBuyersCount / targetBuyers) * 100)) : 100;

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

  const badgeLabel = !isEnabled
    ? 'PAUSED BY ADMIN'
    : isUnlocked
    ? `${status.discountPct}% OFF ACTIVE`
    : `UP TO ${maxPct}% OFF`;

  return (
    <div
      className={`relative overflow-hidden rounded-xl border p-2.5 shadow-lg transition-all ${
        isVip
          ? 'border-amber-300/70 bg-gradient-to-br from-[#3b2906] via-[#785310] to-[#261a04] shadow-amber-500/20'
          : isGold
          ? 'border-amber-400/55 bg-gradient-to-br from-[#2d2107] via-[#5c400e] to-[#1e1505] shadow-amber-500/15'
          : 'border-amber-500/25 bg-gradient-to-br from-[#171923] via-[#211d15] to-[#11131b]'
      }`}
    >
      {/* Animated shimmer glow accents */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -right-14 -top-14 h-36 w-36 rounded-full blur-3xl ${
          isUnlocked && isEnabled ? 'bg-amber-300/30 animate-pulse' : 'bg-amber-500/10'
        }`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -bottom-16 -left-12 h-32 w-32 rounded-full blur-3xl ${
          isVip && isEnabled ? 'bg-yellow-200/25 animate-pulse' : 'bg-amber-500/10'
        }`}
      />

      <div className="relative z-10 space-y-2">
        {/* Card Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border shadow-inner ${
                isVip
                  ? 'border-yellow-200/70 bg-gradient-to-br from-yellow-200 via-amber-400 to-yellow-600 text-amber-950'
                  : isGold
                  ? 'border-amber-300/60 bg-gradient-to-br from-amber-300 via-amber-500 to-amber-700 text-amber-950'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {isVip ? (
                <Crown className="h-4 w-4" />
              ) : isGold ? (
                <Award className="h-4 w-4" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[9px] font-bold uppercase tracking-wider text-amber-200/80 truncate">
                Boss Social Privilege
              </p>
              <h3 className="text-sm font-bold tracking-tight text-white leading-snug truncate">
                {isVip
                  ? 'VIP Golden Card'
                  : isGold
                  ? 'Golden Card'
                  : 'VIP Golden Card (Locked)'}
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
                : isUnlocked
                ? 'border-yellow-200/70 bg-gradient-to-r from-amber-300 to-yellow-200 text-amber-950 shadow-sm shadow-amber-500/20'
                : 'border-amber-400/30 bg-black/40 text-amber-200'
            }`}
          >
            <Sparkles className="h-3 w-3 shrink-0" />
            {badgeLabel}
          </div>
        </div>

        {/* Active Quota Bar (when unlocked) */}
        {isUnlocked ? (
          <div className="rounded-lg border border-amber-200/25 bg-black/30 p-2 space-y-1.5">
            <div className="flex flex-col gap-0.5 text-[11px]">
              <span className="font-semibold text-amber-100 flex items-center gap-1">
                <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${isEnabled ? 'text-emerald-300' : 'text-rose-300'}`} />
                {isEnabled
                  ? `Active Discount (${status.discountPct}% OFF)`
                  : `Discount Paused by Admin (${status.discountPct}% tier)`}
              </span>
              <span className="font-extrabold text-amber-200 font-mono tabular-nums">
                Remaining: Rs. {Math.round(status.remainingQuotaPKR).toLocaleString()} / Rs.{' '}
                {Math.round(status.shoppingLimitPKR).toLocaleString()}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/50 border border-amber-200/15">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-300 via-yellow-200 to-emerald-300 transition-all duration-500"
                style={{ width: `${quotaPct}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-amber-100/75">
              <span>Used: Rs. {Math.round(status.usedShoppingPKR).toLocaleString()}</span>
              {isEnabled && onUseDiscount && status.remainingQuotaPKR > 0 && config.applyToPackages && (
                <button
                  type="button"
                  onClick={onUseDiscount}
                  className="font-bold text-amber-200 underline underline-offset-2 hover:text-white cursor-pointer"
                >
                  Promote par use karein →
                </button>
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
          {enabledCategories.length > 0 && isEnabled ? (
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
              {!isEnabled ? 'Temporarily paused' : 'None enabled'}
            </span>
          )}
        </div>

        {/* Milestone Progress Bars */}
        <div className="space-y-2 rounded-lg border border-white/10 bg-black/25 p-2.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-bold text-amber-100 leading-snug">
              {isVip
                ? 'Maximum VIP Milestone Completed!'
                : isGold
                ? `Upgrade: VIP Golden Card (${tier8Pct}% OFF up to Rs. ${Math.round(tier8Limit).toLocaleString()})`
                : `Unlock Golden Card (${tier5Pct}% OFF up to Rs. ${Math.round(tier5Limit).toLocaleString()})`}
            </span>
            <span className="text-[10px] font-semibold text-amber-200/80 leading-tight">
              {isVip ? '100% Unlocked' : `Target: ${targetUsers} Users & ${targetBuyers} Buyers`}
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
          {isEnabled && enabledCategories.length > 0
            ? `${categorySummaryText} par auto-apply hota hai.`
            : 'filhal Admin settings se paused hai.'}
        </p>
      </div>
    </div>
  );
});

