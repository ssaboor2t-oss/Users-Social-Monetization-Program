import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Handshake,
  ImagePlus,
  Lock,
  MapPin,
  MessageSquare,
  Monitor,
  Package,
  Phone,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Star,
  Truck,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppNotification,
  calculateEscrowBreakdown,
  ESCROW_CATEGORY_META,
  EscrowCategory,
  EscrowChatMessage,
  EscrowDeal,
  EscrowDealStatus,
  EscrowPaymentSource,
  LOCKED_OFFICIAL_GATEWAYS,
  MarketplaceListing,
  OfficialGateway,
  SellerReview,
  UserPresenceInfo,
} from '../types/models';
import {
  approveAndReleaseEscrowDeal,
  claimSellerUidOnDeal,
  createEscrowDeal,
  createMarketplaceListing,
  markNotificationRead,
  observeAllSellerReviews,
  observeEscrowDealMessages,
  observeEscrowPresenceMap,
  observeMarketplaceListings,
  observeUserEscrowDeals,
  observeUserNotifications,
  raiseEscrowDispute,
  sendEscrowChatMessage,
  submitEscrowDeliveryProof,
  submitSellerReview,
  updateEscrowPresenceHeartbeat,
} from '../services/escrowService';
import { fileToCompressedDataUrl, formatPkr } from '../utils/crypto';
import { RomanUrduGuideCard } from './RomanUrduGuideCard';
import { computeUserRoleBadge, type UserRoleBadgeInfo } from '../utils/userRoleBadge';
import { openExternalCampaignUrl } from '../utils/externalLinks';

export interface EscrowMarketplaceScreenProps {
  currentUid: string;
  currentUserName: string;
  currentUserEmail: string;
  isFirebaseUser: boolean;
  isOwner: boolean;
  isAdmin?: boolean;
  ownerEmails?: string[];
  isSuspended: boolean;
  availableBalancePkr: number;
  gateways?: OfficialGateway[];
  buyerFeePct?: number;
  sellerFeePct?: number;
  currentUserRoleBadge?: UserRoleBadgeInfo;
  onNotify: (msg: string) => void;
}

type MarketplaceSubTab = 'BROWSE' | 'DEALS' | 'MY_LISTINGS';
type ItemTypeFilter = 'ALL' | 'PHYSICAL' | 'DIGITAL';

const SELLABLE_CATEGORIES: Array<Exclude<EscrowCategory, EscrowCategory.ALL>> = [
  EscrowCategory.MOBILE_ELECTRONICS,
  EscrowCategory.FASHION_SHOES,
  EscrowCategory.HOME_ACCESSORIES,
  EscrowCategory.PHYSICAL_CUSTOM,
  EscrowCategory.YOUTUBE_CHANNEL,
  EscrowCategory.WHATSAPP_CHANNEL,
  EscrowCategory.SOCIAL_ACCOUNT,
  EscrowCategory.WEBSITE_APP_DOMAIN,
  EscrowCategory.GAMING_ID,
  EscrowCategory.DIGITAL_PRODUCT,
  EscrowCategory.OTHER_CUSTOM,
];

function formatLastSeen(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return 'Offline';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function playNotificationPing(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {
    // Ignore autoplay restrictions
  }
}

const PresencePill: React.FC<{ info?: UserPresenceInfo; compact?: boolean }> = ({ info, compact }) => {
  const isOnlineNow = Boolean(
    info && info.isOnline && Date.now() - info.lastSeenAtMillis <= 120_000
  );
  if (isOnlineNow) {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[9px] font-extrabold whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
        Online
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-700/40 border border-slate-500/30 text-slate-400 text-[9px] font-bold whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
      {compact
        ? 'Offline'
        : info?.lastSeenAtMillis
          ? `Offline (${formatLastSeen(info.lastSeenAtMillis)})`
          : 'Offline'}
    </span>
  );
};

const SellerReviewComposer: React.FC<{
  deal: EscrowDeal;
  existingReview?: SellerReview;
  buyerName: string;
  buyerEmail: string;
  onSubmitted: () => void;
}> = ({ deal, existingReview, buyerName, buyerEmail, onSubmitted }) => {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (existingReview) {
    return (
      <div className="rounded-xl bg-amber-400/10 border border-amber-400/35 p-3 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-extrabold text-amber-300 inline-flex items-center gap-1">
            ⭐ Aapka Verified Review Submit Ho Chuka Hai
          </span>
          <span className="inline-flex items-center gap-0.5 text-amber-400">
            {[1, 2, 3, 4, 5].map((s) => (
              <Star
                key={s}
                className={`w-3.5 h-3.5 ${s <= existingReview.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-600'}`}
              />
            ))}
          </span>
        </div>
        {existingReview.comment && (
          <p className="text-[11px] text-slate-200">&ldquo;{existingReview.comment}&rdquo;</p>
        )}
      </div>
    );
  }

  const handleSave = async () => {
    setSaving(true);
    setErr(null);
    try {
      await submitSellerReview({
        dealId: deal.id,
        sellerUid: deal.sellerUid || '',
        sellerEmail: deal.sellerEmail,
        rating,
        comment,
        buyerName,
        buyerEmail,
      });
      onSubmitted();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Review save nahi ho saka.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl bg-gradient-to-br from-amber-500/15 via-[#0B1221] to-[#020617] border border-amber-400/45 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-extrabold text-amber-300">
            ⭐ Seller ko Rate Karein (1-Tap Review)
          </p>
          <p className="text-[10px] text-slate-300">
            Aapka review achay sellers ko Marketplace mein sab se upar lane mein madad karta hai.
          </p>
        </div>
        <div className="inline-flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setRating(s)}
              className="p-0.5 cursor-pointer transition hover:scale-110"
              aria-label={`Rate ${s} stars`}
            >
              <Star
                className={`w-5 h-5 ${s <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-600'}`}
              />
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          maxLength={400}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Apna tajurba likhein (e.g. Fast delivery, genuine seller, bilkul original item)..."
          className="flex-1 h-9 px-3 rounded-lg bg-[#020617] border border-amber-400/35 text-white text-xs outline-none focus:border-amber-400"
        />
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="h-9 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#020617] font-extrabold text-xs cursor-pointer shrink-0"
        >
          {saving ? 'Saving...' : `Submit ${rating}★ Review`}
        </button>
      </div>
      {err && <p className="text-[10px] text-red-300 font-semibold">{err}</p>}
    </div>
  );
};

function formatDealTimestamp(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return 'Pending';
  try {
    return new Date(ms).toLocaleString('en-PK', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function getDealStatusBadge(status: EscrowDealStatus): { label: string; cls: string } {
  switch (status) {
    case 'PAYMENT_VERIFYING':
      return {
        label: 'Payment Verifying',
        cls: 'bg-amber-400/15 text-amber-300 border-amber-400/45',
      };
    case 'ESCROW_HELD':
      return {
        label: 'Escrow Held (Deliver Now)',
        cls: 'bg-cyan-400/15 text-cyan-300 border-cyan-400/45',
      };
    case 'DELIVERED':
      return {
        label: 'Delivered (Buyer Verify)',
        cls: 'bg-purple-400/15 text-purple-300 border-purple-400/45',
      };
    case 'COMPLETED':
      return {
        label: 'Completed & Paid',
        cls: 'bg-emerald-400/15 text-emerald-300 border-emerald-400/45',
      };
    case 'DISPUTED':
      return {
        label: 'Disputed (Funds Frozen)',
        cls: 'bg-red-500/20 text-red-300 border-red-400/55',
      };
    case 'REFUNDED':
      return {
        label: 'Refunded to Buyer',
        cls: 'bg-slate-600/30 text-slate-200 border-slate-400/40',
      };
    default:
      return {
        label: 'Cancelled',
        cls: 'bg-slate-700/40 text-slate-300 border-slate-500/40',
      };
  }
}

const RoleBadgePill: React.FC<{ badge: UserRoleBadgeInfo; short?: boolean }> = ({
  badge,
  short = false,
}) => (
  <span
    title={badge.label}
    className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[8px] font-black uppercase tracking-wide whitespace-nowrap shrink-0 leading-none ${badge.badgeClass}`}
  >
    {short ? badge.shortLabel : badge.label}
  </span>
);

export const EscrowMarketplaceScreen: React.FC<EscrowMarketplaceScreenProps> = ({
  currentUid,
  currentUserName,
  currentUserEmail,
  isFirebaseUser,
  isOwner,
  isAdmin = false,
  ownerEmails,
  isSuspended,
  availableBalancePkr,
  gateways,
  buyerFeePct = 5,
  sellerFeePct = 5,
  currentUserRoleBadge,
  onNotify,
}) => {
  const totalFeePct = Math.round((buyerFeePct + sellerFeePct) * 100) / 100;
  const activeGateways = gateways && gateways.length > 0 ? gateways : LOCKED_OFFICIAL_GATEWAYS;
  const cleanEmail = (currentUserEmail || '').trim().toLowerCase();

  const [subTab, setSubTab] = useState<MarketplaceSubTab>('BROWSE');
  const [typeFilter, setTypeFilter] = useState<ItemTypeFilter>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<EscrowCategory>(EscrowCategory.ALL);
  const [searchQuery, setSearchQuery] = useState('');

  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [deals, setDeals] = useState<EscrowDeal[]>([]);
  const [reviews, setReviews] = useState<SellerReview[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [presenceMap, setPresenceMap] = useState<Record<string, UserPresenceInfo>>({});
  const [expandedListingReviews, setExpandedListingReviews] = useState<Record<string, boolean>>({});
  const [dismissedNotifIds, setDismissedNotifIds] = useState<Record<string, boolean>>({});

  const [showCreateListing, setShowCreateListing] = useState(false);
  const [createListingDefaultPhysical, setCreateListingDefaultPhysical] = useState(false);
  const [showDirectDeal, setShowDirectDeal] = useState(false);
  const [buyingListing, setBuyingListing] = useState<MarketplaceListing | null>(null);
  const [activeDealId, setActiveDealId] = useState<string | null>(null);

  const prevUnreadCountRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubListings = observeMarketplaceListings(
      isFirebaseUser ? currentUid : null,
      setListings
    );
    const unsubDeals = observeUserEscrowDeals(
      isFirebaseUser ? currentUid : null,
      cleanEmail,
      setDeals
    );
    const unsubReviews = isFirebaseUser
      ? observeAllSellerReviews(setReviews)
      : () => {};
    const unsubNotifs = observeUserNotifications(
      isFirebaseUser ? currentUid : null,
      cleanEmail,
      setNotifications
    );
    const unsubPresence = isFirebaseUser
      ? observeEscrowPresenceMap(setPresenceMap)
      : () => {};
    return () => {
      unsubListings();
      unsubDeals();
      unsubReviews();
      unsubNotifs();
      unsubPresence();
    };
  }, [currentUid, cleanEmail, isFirebaseUser]);

  // Quota-friendly Presence Heartbeat: ONLY runs once every 90 seconds while viewing Buy & Sell / Deal Room
  useEffect(() => {
    if (!isFirebaseUser || !currentUid) return;
    if (document.visibilityState === 'visible') {
      void updateEscrowPresenceHeartbeat(true);
    }
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void updateEscrowPresenceHeartbeat(true);
      }
    }, 90_000);

    const handleVisibility = () => {
      void updateEscrowPresenceHeartbeat(document.visibilityState === 'visible');
    };
    const handleUnload = () => {
      void updateEscrowPresenceHeartbeat(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleUnload);
      void updateEscrowPresenceHeartbeat(false);
    };
  }, [isFirebaseUser, currentUid]);

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.read && !dismissedNotifIds[n.id]),
    [notifications, dismissedNotifIds]
  );

  useEffect(() => {
    const count = unreadNotifications.length;
    if (prevUnreadCountRef.current !== null && count > prevUnreadCountRef.current) {
      playNotificationPing();
    }
    prevUnreadCountRef.current = count;
  }, [unreadNotifications.length]);

  const reviewsByDealId = useMemo(() => {
    const map: Record<string, SellerReview> = {};
    reviews.forEach((r) => {
      map[r.id] = r;
    });
    return map;
  }, [reviews]);

  const sellerStats = useMemo(() => {
    const byKey = new Map<string, { sum: number; count: number; items: SellerReview[] }>();
    const add = (key: string, r: SellerReview) => {
      if (!key) return;
      const cur = byKey.get(key) || { sum: 0, count: 0, items: [] };
      cur.sum += r.rating;
      cur.count += 1;
      cur.items.push(r);
      byKey.set(key, cur);
    };
    reviews.forEach((r) => {
      if (r.sellerUid) add(`uid:${r.sellerUid}`, r);
      if (r.sellerEmail) add(`email:${r.sellerEmail.toLowerCase()}`, r);
    });
    return {
      get(sellerUid?: string, sellerEmail?: string) {
        const uidEntry = sellerUid ? byKey.get(`uid:${sellerUid}`) : undefined;
        const emailEntry = sellerEmail ? byKey.get(`email:${sellerEmail.toLowerCase()}`) : undefined;
        const entry =
          uidEntry && emailEntry
            ? uidEntry.count >= emailEntry.count
              ? uidEntry
              : emailEntry
            : uidEntry || emailEntry;
        if (!entry || entry.count === 0) return { avg: 0, count: 0, items: [] as SellerReview[] };
        return {
          avg: Math.round((entry.sum / entry.count) * 10) / 10,
          count: entry.count,
          items: entry.items,
        };
      },
    };
  }, [reviews]);

  const activeDeal = useMemo(
    () => (activeDealId ? deals.find((d) => d.id === activeDealId) || null : null),
    [deals, activeDealId]
  );

  const publicListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return listings
      .filter((l) => {
        if (l.status !== 'ACTIVE') return false;
        if (typeFilter === 'PHYSICAL' && !l.isPhysical) return false;
        if (typeFilter === 'DIGITAL' && l.isPhysical) return false;
        if (selectedCategory !== EscrowCategory.ALL) {
          if (selectedCategory === EscrowCategory.FASHION_SHOES) {
            if (l.category !== EscrowCategory.FASHION_SHOES && l.category !== EscrowCategory.HOME_ACCESSORIES) {
              return false;
            }
          } else if (selectedCategory === EscrowCategory.OTHER_CUSTOM) {
            if (
              l.category !== EscrowCategory.OTHER_CUSTOM &&
              l.category !== EscrowCategory.PHYSICAL_CUSTOM &&
              l.category !== EscrowCategory.DIGITAL_PRODUCT
            ) {
              return false;
            }
          } else if (l.category !== selectedCategory) {
            return false;
          }
        }
        if (
          q &&
          !l.title.toLowerCase().includes(q) &&
          !l.specs.toLowerCase().includes(q) &&
          !l.description.toLowerCase().includes(q) &&
          !l.sellerName.toLowerCase().includes(q) &&
          !ESCROW_CATEGORY_META[l.category].label.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const sa = sellerStats.get(a.sellerUid, a.sellerEmail);
        const sb = sellerStats.get(b.sellerUid, b.sellerEmail);
        if (sb.avg !== sa.avg) return sb.avg - sa.avg;
        if (sb.count !== sa.count) return sb.count - sa.count;
        return b.createdAtMillis - a.createdAtMillis;
      });
  }, [listings, typeFilter, selectedCategory, searchQuery, sellerStats]);

  const myListings = useMemo(
    () => listings.filter((l) => l.sellerUid === currentUid),
    [listings, currentUid]
  );

  const activeDealsCount = useMemo(
    () =>
      deals.filter((d) =>
        ['PAYMENT_VERIFYING', 'ESCROW_HELD', 'DELIVERED', 'DISPUTED'].includes(d.status)
      ).length,
    [deals]
  );

  const ensureCloudReady = (): boolean => {
    if (isSuspended) {
      onNotify('Account suspended: Escrow actions blocked.');
      return false;
    }
    if (!isFirebaseUser) {
      onNotify('Please sign in / link a verified Google or Email cloud account to use Escrow.');
      return false;
    }
    return true;
  };

  return (
    <div className="space-y-2">
      <RomanUrduGuideCard
        sectionTitle="Buy & Sell (Safe Escrow)"
        subtitle="YouTube channel, account, website ya koi bhi cheez 100% safe tareeqay se khareedein ya bechein"
        steps={[
          {
            title: 'Buy ya Sell Mode Chunein',
            detail: 'Kuch khareedna hai to "Buy Karein" dabayein, aur apni cheez bechni hai to "Sell Karein" select karein.',
          },
          {
            title: 'Payment Safe Escrow Mein',
            detail: 'Buyer ke paise Boss Social Escrow mein lock rehte hain jab tak cheez/channel sahi tareeqay se mil na jaye.',
          },
          {
            title: 'Check Kar Ke Confirm Karein',
            detail: 'Channel ya account login aur recovery change kar ke hi "Approve & Done" dabayein, warna "Appeal" karein.',
          },
        ]}
        tip="Hamesha Deal Room chat ke andar baat karein — koi bhi masla ho to Admin chat proof dekh kar faisla karta hai."
      />

      {/* Instant Unread Order Notification Banner */}
      {unreadNotifications.length > 0 && (
        <div className="space-y-2">
          {unreadNotifications.slice(0, 2).map((notif) => (
            <div
              key={notif.id}
              className="rounded-2xl bg-gradient-to-r from-red-600/25 via-amber-500/20 to-red-600/20 border-2 border-red-400/70 p-3.5 shadow-lg shadow-red-500/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-red-500 text-white flex items-center justify-center shrink-0 animate-bounce">
                  <Bell className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-black text-white flex items-center gap-1.5">
                    {notif.title}
                    <span className="px-1.5 py-0.5 rounded bg-red-500 text-white text-[9px] font-black uppercase">
                      NEW
                    </span>
                  </p>
                  <p className="text-[11px] text-amber-100 leading-snug mt-0.5">{notif.body}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {notif.dealId && (
                  <button
                    type="button"
                    onClick={() => {
                      void markNotificationRead(notif.id);
                      setDismissedNotifIds((p) => ({ ...p, [notif.id]: true }));
                      setSubTab('DEALS');
                      setActiveDealId(notif.dealId || null);
                    }}
                    className="h-9 px-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-extrabold text-xs cursor-pointer"
                  >
                    Open Order
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void markNotificationRead(notif.id);
                    setDismissedNotifIds((p) => ({ ...p, [notif.id]: true }));
                  }}
                  className="h-9 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
                  aria-label="Dismiss notification"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Friendly Compact 2-Column Showcase: Physical Saman vs Online / Digital */}
      <section className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-gradient-to-br from-amber-500/20 via-[#151A2C] to-[#020617] border border-amber-400/45 p-2.5 flex flex-col justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-400 text-[#020617] text-[10px] font-black truncate">
                <Package className="w-3 h-3 shrink-0" />
                <span className="truncate">📦 Physical Saman</span>
              </span>
              <Truck className="w-3.5 h-3.5 text-amber-300 shrink-0 hidden sm:block" />
            </div>
            <p className="text-[11px] text-slate-200 leading-snug line-clamp-2">
              Mobiles, watches, earbuds, fashion, shoes &amp; home parcel delivery.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => {
                setSubTab('BROWSE');
                setTypeFilter('PHYSICAL');
                setSelectedCategory(EscrowCategory.ALL);
              }}
              className="py-1.5 px-1.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/50 text-amber-200 text-[11px] font-extrabold cursor-pointer text-center truncate"
            >
              Dekhein
            </button>
            <button
              type="button"
              onClick={() => {
                if (ensureCloudReady()) {
                  setCreateListingDefaultPhysical(true);
                  setShowCreateListing(true);
                }
              }}
              className="py-1.5 px-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020617] text-[11px] font-extrabold cursor-pointer text-center truncate"
            >
              + Bechein
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-gradient-to-br from-cyan-500/20 via-[#0E1A2B] to-[#020617] border border-cyan-400/45 p-2.5 flex flex-col justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-cyan-400 text-[#020617] text-[10px] font-black truncate">
                <Monitor className="w-3 h-3 shrink-0" />
                <span className="truncate">💻 Online / Digital</span>
              </span>
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-300 shrink-0 hidden sm:block" />
            </div>
            <p className="text-[11px] text-slate-200 leading-snug line-clamp-2">
              YouTube, WhatsApp, TikTok, websites, domains &amp; gaming IDs.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => {
                setSubTab('BROWSE');
                setTypeFilter('DIGITAL');
                setSelectedCategory(EscrowCategory.ALL);
              }}
              className="py-1.5 px-1.5 rounded-lg bg-cyan-400/20 hover:bg-cyan-400/30 border border-cyan-400/50 text-cyan-200 text-[11px] font-extrabold cursor-pointer text-center truncate"
            >
              Dekhein
            </button>
            <button
              type="button"
              onClick={() => {
                if (ensureCloudReady()) {
                  setCreateListingDefaultPhysical(false);
                  setShowCreateListing(true);
                }
              }}
              className="py-1.5 px-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#020617] text-[11px] font-extrabold cursor-pointer text-center truncate"
            >
              + Bechein
            </button>
          </div>
        </div>
      </section>

      {/* Compact Hero Banner */}
      <section className="relative overflow-hidden rounded-xl bg-gradient-to-br from-[#064E3B]/65 via-[#0B1221] to-[#020617] border border-emerald-400/30 p-2.5 shadow-lg space-y-2">
        <div className="pointer-events-none absolute -top-20 -right-20 w-44 h-44 rounded-full bg-emerald-400/15 blur-3xl" />
        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 text-[9px] font-extrabold">
              <ShieldCheck className="w-3 h-3" />
              100% SCAM-PROOF ESCROW
            </span>
            <h2 className="text-sm font-bold text-white leading-snug">
              Buy &amp; Sell Anything Safely (Physical + Online)
            </h2>
            <p className="text-[11px] text-slate-300/90 max-w-xl leading-snug">
              Payment Admin ke paas lock rehti hai jab tak aap parcel ya channel check kar ke Confirm na kar dein.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (ensureCloudReady()) setShowDirectDeal(true);
              }}
              className="py-1.5 px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020617] font-extrabold text-xs inline-flex items-center gap-1 shadow-sm shadow-amber-500/20 transition cursor-pointer whitespace-nowrap"
            >
              <Handshake className="w-3.5 h-3.5 shrink-0" />
              Direct Escrow Deal
            </button>
            <button
              type="button"
              onClick={() => {
                if (ensureCloudReady()) setShowCreateListing(true);
              }}
              className="py-1.5 px-2.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-extrabold text-xs inline-flex items-center gap-1 shadow-sm shadow-emerald-500/20 transition cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              Create Listing
            </button>
          </div>
        </div>

        {/* Fee & Protection Summary */}
        <div className="relative grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-1.5 border-t border-white/[0.08] text-[10px]">
          <div className="rounded-lg bg-[#020617]/70 border border-white/[0.08] px-2 py-1.5 flex items-center gap-1.5">
            <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
            <span className="text-slate-200 truncate">
              <strong className="text-white">
                {buyerFeePct}% + {sellerFeePct}%
              </strong>{' '}
              Fee ({totalFeePct}% Total)
            </span>
          </div>
          <div className="rounded-lg bg-[#020617]/70 border border-white/[0.08] px-2 py-1.5 flex items-center gap-1.5">
            <BadgeCheck className="w-3 h-3 text-cyan-400 shrink-0" />
            <span className="text-slate-200 truncate">
              <strong className="text-white">Buyer Release:</strong> No self-complete
            </span>
          </div>
          <div className="rounded-lg bg-[#020617]/70 border border-white/[0.08] px-2 py-1.5 flex items-center gap-1.5">
            <ShieldAlert className="w-3 h-3 text-amber-400 shrink-0" />
            <span className="text-slate-200 truncate">
              <strong className="text-white">Dispute Freeze:</strong> Admin reviews proof
            </span>
          </div>
        </div>
      </section>

      {/* Compact 2-Column Mode Cards: BUY vs SELL */}
      <section className="grid grid-cols-2 gap-2">
        <div
          className={`rounded-xl border p-2.5 transition flex flex-col justify-between gap-2 ${
            subTab === 'BROWSE'
              ? 'border-emerald-400 bg-gradient-to-br from-emerald-500/20 via-[#0B172A] to-[#020617] shadow-sm shadow-emerald-500/15'
              : 'border-white/[0.1] bg-[#0B1221] hover:border-emerald-400/45'
          }`}
        >
          <button
            type="button"
            onClick={() => setSubTab('BROWSE')}
            className="text-left space-y-0.5 cursor-pointer"
          >
            <p className="text-xs sm:text-sm font-bold text-white leading-snug">
              🛒 Buy Karein
            </p>
            <p className="text-[11px] text-slate-300 leading-snug line-clamp-2">
              Verified items ({publicListings.length}) ya direct safe deal.
            </p>
          </button>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setSubTab('BROWSE')}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-extrabold transition cursor-pointer whitespace-nowrap ${
                subTab === 'BROWSE'
                  ? 'bg-emerald-400 text-[#020617]'
                  : 'bg-white/[0.08] text-white hover:bg-white/[0.14]'
              }`}
            >
              Items ({publicListings.length})
            </button>
            <button
              type="button"
              onClick={() => {
                if (ensureCloudReady()) setShowDirectDeal(true);
              }}
              className="py-1.5 px-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020617] text-[11px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
            >
              <Handshake className="w-3 h-3 shrink-0" />
              Direct Buy
            </button>
          </div>
        </div>

        <div
          className={`rounded-xl border p-2.5 transition flex flex-col justify-between gap-2 ${
            subTab === 'MY_LISTINGS' || subTab === 'DEALS'
              ? 'border-amber-400 bg-gradient-to-br from-amber-500/15 via-[#0B172A] to-[#020617] shadow-sm shadow-amber-500/15'
              : 'border-white/[0.1] bg-[#0B1221] hover:border-amber-400/45'
          }`}
        >
          <button
            type="button"
            onClick={() => setSubTab(myListings.length > 0 ? 'MY_LISTINGS' : 'DEALS')}
            className="text-left space-y-0.5 cursor-pointer"
          >
            <p className="text-xs sm:text-sm font-bold text-white leading-snug">
              💰 Sell Karein
            </p>
            <p className="text-[11px] text-slate-300 leading-snug line-clamp-2">
              Free ad lagayein aur apne orders manage karein.
            </p>
          </button>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => {
                if (ensureCloudReady()) setShowCreateListing(true);
              }}
              className="py-1.5 px-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-[11px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3 shrink-0" />
              Post Ad
            </button>
            <button
              type="button"
              onClick={() => setSubTab(subTab === 'MY_LISTINGS' ? 'DEALS' : 'MY_LISTINGS')}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-extrabold transition cursor-pointer whitespace-nowrap ${
                subTab === 'MY_LISTINGS' || subTab === 'DEALS'
                  ? 'bg-amber-400 text-[#020617]'
                  : 'bg-white/[0.08] text-white hover:bg-white/[0.14]'
              }`}
            >
              Orders ({myListings.length + deals.length})
            </button>
          </div>
        </div>
      </section>

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1.5 p-1 rounded-2xl bg-[#0B1221] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setSubTab('BROWSE')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-1.5 ${
              subTab === 'BROWSE'
                ? 'bg-emerald-400 text-[#020617]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Marketplace ({publicListings.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('DEALS')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-1.5 ${
              subTab === 'DEALS'
                ? 'bg-emerald-400 text-[#020617]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            My Escrow Deals ({deals.length})
            {activeDealsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-amber-400 text-[#020617] text-[10px] font-black">
                {activeDealsCount}
              </span>
            )}
            {unreadNotifications.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-red-500 text-white text-[10px] font-black animate-pulse">
                🔔 {unreadNotifications.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('MY_LISTINGS')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              subTab === 'MY_LISTINGS'
                ? 'bg-emerald-400 text-[#020617]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            My Listings ({myListings.length})
          </button>
        </div>

        {subTab === 'BROWSE' && (
          <div className="relative w-full sm:w-80">
            <Search className="w-3.5 h-3.5 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="🔍 Search items, channels, mobiles, services..."
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-[#0B1221] border border-white/[0.12] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* TAB 1: PUBLIC MARKETPLACE */}
      {subTab === 'BROWSE' && (
        <div className="space-y-2.5">
          {/* Quick Physical vs Online Filter + Top-Rated Hint */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0B1221] border border-white/[0.08]">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'PHYSICAL', label: '📦 Physical' },
                  { id: 'DIGITAL', label: '💻 Online / Digital' },
                ] as Array<{ id: ItemTypeFilter; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTypeFilter(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition cursor-pointer whitespace-nowrap ${
                    typeFilter === opt.id
                      ? 'bg-emerald-400 text-[#020617]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-[10px] font-bold text-amber-300/90 inline-flex items-center gap-1">
              <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
              Top-Rated Sellers ranked first
            </span>
          </div>

          <div data-drag-scroll="x" className="flex items-center gap-1.5 overflow-x-auto pb-1 select-none">
            {(
              [
                { id: EscrowCategory.ALL, label: 'All' },
                { id: EscrowCategory.YOUTUBE_CHANNEL, label: 'YouTube Channels' },
                { id: EscrowCategory.WHATSAPP_CHANNEL, label: 'WhatsApp Channels' },
                { id: EscrowCategory.SOCIAL_ACCOUNT, label: 'Social Accounts' },
                { id: EscrowCategory.WEBSITE_APP_DOMAIN, label: 'Websites & Domains' },
                { id: EscrowCategory.GAMING_ID, label: 'Gaming IDs' },
                { id: EscrowCategory.MOBILE_ELECTRONICS, label: 'Mobiles & Electronics' },
                { id: EscrowCategory.FASHION_SHOES, label: 'Fashion & Home' },
                { id: EscrowCategory.OTHER_CUSTOM, label: 'Custom Items' },
              ] as const
            ).map((tab) => {
              const active = selectedCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSelectedCategory(tab.id)}
                  className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-emerald-400 text-[#020617] border-emerald-400 font-extrabold'
                      : 'bg-[#0B1221] text-slate-300 border-white/[0.08] hover:border-emerald-400/40'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {publicListings.length === 0 ? (
            <div className="rounded-3xl bg-[#0B1221] border border-white/[0.08] p-8 text-center space-y-3">
              <ShoppingBag className="w-8 h-8 text-emerald-400/70 mx-auto" />
              <p className="text-sm font-extrabold text-white">No live listings in this category yet</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Be the first to list a channel, account, website, gaming ID, or service — or click
                &ldquo;Start Direct Escrow Deal&rdquo; if you already have a buyer/seller.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (ensureCloudReady()) setShowCreateListing(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer"
                >
                  + Create Public Listing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (ensureCloudReady()) setShowDirectDeal(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/50 text-amber-300 text-xs font-extrabold cursor-pointer"
                >
                  Start Direct Escrow Deal
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {publicListings.map((item) => {
                const catMeta = ESCROW_CATEGORY_META[item.category];
                const breakdown = calculateEscrowBreakdown(
                  item.askingPricePKR,
                  buyerFeePct,
                  sellerFeePct
                );
                const isMine =
                  item.sellerUid === currentUid ||
                  (cleanEmail.length > 0 && item.sellerEmail.toLowerCase() === cleanEmail);
                const stats = sellerStats.get(item.sellerUid, item.sellerEmail);
                const isReviewsOpen = Boolean(expandedListingReviews[item.id]);
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-[#0B1221] border border-white/[0.09] hover:border-emerald-400/45 overflow-hidden flex flex-col justify-between shadow-lg transition"
                  >
                    <div>
                      {item.proofImageUrl && (
                        <div className="relative h-48 w-full bg-slate-950/80 border-b border-white/[0.06] flex items-center justify-center p-2 overflow-hidden">
                          <img
                            src={item.proofImageUrl}
                            alt={item.title}
                            className="max-h-full max-w-full w-auto h-auto object-contain drop-shadow-md"
                          />
                          <span
                            className="absolute top-2.5 left-2.5 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md backdrop-blur-md border border-white/15"
                            style={{ backgroundColor: `${catMeta.color}CC`, color: '#020617' }}
                          >
                            {catMeta.shortLabel}
                          </span>
                          <span className="absolute top-2.5 right-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-950/90 text-emerald-300 border border-emerald-400/45 inline-flex items-center gap-1">
                            <ShieldCheck className="w-3 h-3" /> Verified
                          </span>
                          <span
                            className={`absolute bottom-2 left-2.5 text-[9px] font-black px-2 py-0.5 rounded-md border backdrop-blur-md ${
                              item.isPhysical
                                ? 'bg-amber-950/90 text-amber-200 border-amber-400/50'
                                : 'bg-cyan-950/90 text-cyan-200 border-cyan-400/50'
                            }`}
                          >
                            {item.isPhysical ? '📦 Physical (Courier)' : '💻 Online / Digital'}
                          </span>
                        </div>
                      )}
                      <div className="p-4 space-y-2">
                        <h3 className="text-sm font-extrabold text-white leading-snug line-clamp-2">
                          {item.title}
                        </h3>
                        {item.specs && (
                          <p className="text-[11px] font-semibold text-cyan-300 bg-cyan-400/10 border border-cyan-400/25 rounded-lg px-2.5 py-1 line-clamp-2">
                            {item.specs}
                          </p>
                        )}
                        <p className="text-xs text-slate-300/90 line-clamp-3 leading-relaxed">
                          {item.description}
                        </p>
                        {item.previewUrl && (
                          <a
                            href={item.previewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              e.preventDefault();
                              void openExternalCampaignUrl(item.previewUrl || '');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" /> Preview Link
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="p-4 pt-3 border-t border-white/[0.07] space-y-2.5 bg-[#070D19]/60">
                      <div className="flex items-end justify-between gap-2">
                        <div>
                          <p className="text-[10px] text-slate-400">Asking Price</p>
                          <p className="text-lg font-mono font-extrabold text-emerald-400 tabular-nums">
                            {formatPkr(item.askingPricePKR)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] text-slate-400">+{buyerFeePct}% Buyer Escrow</p>
                          <p className="text-xs font-mono font-bold text-white tabular-nums">
                            Total {formatPkr(breakdown.totalBuyerPaidPKR)}
                          </p>
                        </div>
                      </div>

                      {/* Seller Name + Role Badge + Live Presence + Star Rating */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="text-[10px] text-slate-300 font-semibold truncate">
                            {item.sellerName}
                          </span>
                          <RoleBadgePill
                            short
                            badge={
                              (item.sellerUid === currentUid ||
                                (cleanEmail.length > 0 &&
                                  (item.sellerEmail || '').trim().toLowerCase() === cleanEmail)) &&
                              currentUserRoleBadge
                                ? currentUserRoleBadge
                                : computeUserRoleBadge({
                                    email: item.sellerEmail,
                                    ownerEmails,
                                  })
                            }
                          />
                          <PresencePill info={presenceMap[item.sellerUid]} compact />
                        </div>
                        {stats.count > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedListingReviews((p) => ({
                                ...p,
                                [item.id]: !p[item.id],
                              }))
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[10px] font-extrabold cursor-pointer"
                          >
                            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                            {stats.avg.toFixed(1)} ({stats.count})
                            {isReviewsOpen ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-500 font-semibold">New Seller</span>
                        )}
                      </div>

                      {isReviewsOpen && stats.items.length > 0 && (
                        <div className="rounded-xl bg-[#020617] border border-amber-400/25 p-2.5 space-y-2 max-h-36 overflow-y-auto">
                          <p className="text-[10px] font-extrabold text-amber-300">
                            Verified Buyer Reviews ({stats.count})
                          </p>
                          {stats.items.slice(0, 5).map((rev) => (
                            <div key={rev.id} className="border-t border-white/[0.06] pt-1.5 space-y-0.5">
                              <div className="flex items-center justify-between gap-1 text-[10px]">
                                <span className="font-bold text-slate-200 truncate">{rev.buyerName}</span>
                                <span className="text-amber-400 font-mono font-bold shrink-0">
                                  {'★'.repeat(rev.rating)}
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-300 leading-snug">{rev.comment}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={isMine}
                        onClick={() => {
                          if (ensureCloudReady()) setBuyingListing(item);
                        }}
                        className="w-full h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-[#1E293B] disabled:text-slate-400 text-[#020617] font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        {isMine ? 'Your Active Listing' : '🛒 Buy Safely via Escrow'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MY ESCROW DEALS */}
      {subTab === 'DEALS' && (
        <div className="space-y-3">
          {deals.length === 0 ? (
            <div className="rounded-3xl bg-[#0B1221] border border-white/[0.08] p-8 text-center space-y-3">
              <Handshake className="w-8 h-8 text-amber-400/80 mx-auto" />
              <p className="text-sm font-extrabold text-white">No escrow deals yet</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Buy a verified listing or start a Direct Private Escrow Deal with any counterparty
                by email to protect your money.
              </p>
            </div>
          ) : (
            deals.map((deal) => {
              const badge = getDealStatusBadge(deal.status);
              const isBuyer = deal.buyerUid === currentUid;
              const catMeta = ESCROW_CATEGORY_META[deal.category];
              const counterpartyUid = isBuyer ? deal.sellerUid : deal.buyerUid;
              const existingRev = reviewsByDealId[deal.id];
              return (
                <div
                  key={deal.id}
                  className="rounded-2xl bg-[#0B1221] border border-white/[0.09] hover:border-emerald-400/40 p-4 space-y-3 transition"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-white/[0.06] text-slate-200 border border-white/10">
                          {isBuyer ? 'ROLE: BUYER' : 'ROLE: SELLER'}
                        </span>
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                            deal.isPhysical
                              ? 'bg-amber-400/15 text-amber-200 border-amber-400/40'
                              : 'bg-cyan-400/15 text-cyan-200 border-cyan-400/40'
                          }`}
                        >
                          {deal.isPhysical ? '📦 Physical' : '💻 Digital'}
                        </span>
                        <span className="text-[10px] font-bold text-slate-400">
                          {catMeta.shortLabel}
                        </span>
                      </div>
                      <h3 className="text-sm font-extrabold text-white truncate">{deal.title}</h3>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span>
                          Counterparty:{' '}
                          <span className="text-slate-200 font-semibold">
                            {isBuyer ? deal.sellerEmail : deal.buyerEmail}
                          </span>
                        </span>
                        <RoleBadgePill
                          short
                          badge={computeUserRoleBadge({
                            email: isBuyer ? deal.sellerEmail : deal.buyerEmail,
                            ownerEmails,
                            isBuyer:
                              !isBuyer &&
                              (deal.status === 'ESCROW_HELD' ||
                                deal.status === 'DELIVERED' ||
                                deal.status === 'COMPLETED' ||
                                deal.totalBuyerPaidPKR > 0),
                          })}
                        />
                        {counterpartyUid && <PresencePill info={presenceMap[counterpartyUid]} />}
                        <span>
                          • ID: <span className="font-mono text-slate-300">{deal.id}</span>
                        </span>
                      </div>
                      {deal.isPhysical && deal.trackingId && (
                        <p className="text-[11px] text-amber-300 font-semibold inline-flex items-center gap-1">
                          <Truck className="w-3.5 h-3.5" />
                          {deal.courierName || 'Courier'} • Tracking: <span className="font-mono">{deal.trackingId}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="text-[10px] text-slate-400">
                          {isBuyer ? 'Total Paid (+5%)' : 'Net Payout (-5%)'}
                        </p>
                        <p className="text-base font-mono font-extrabold text-emerald-400 tabular-nums">
                          {formatPkr(isBuyer ? deal.totalBuyerPaidPKR : deal.sellerNetPayoutPKR)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveDealId(deal.id)}
                        className="h-10 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Open Deal Room
                      </button>
                    </div>
                  </div>

                  {/* Quick 5-Star Rating Box for Completed Buyer Deals */}
                  {deal.status === 'COMPLETED' && isBuyer && (
                    <SellerReviewComposer
                      deal={deal}
                      existingReview={existingRev}
                      buyerName={currentUserName}
                      buyerEmail={cleanEmail}
                      onSubmitted={() => onNotify('Shukriya! Aapka 5-Star Seller Review submit ho gaya hai.')}
                    />
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: MY LISTINGS */}
      {subTab === 'MY_LISTINGS' && (
        <div className="space-y-3">
          {myListings.length === 0 ? (
            <div className="rounded-3xl bg-[#0B1221] border border-white/[0.08] p-8 text-center space-y-2">
              <p className="text-sm font-extrabold text-white">You haven&apos;t created any listings yet</p>
              <p className="text-xs text-slate-400">
                Create a listing and once Admin approves it, it goes live in the Public Marketplace.
              </p>
            </div>
          ) : (
            myListings.map((l) => {
              const stCls =
                l.status === 'ACTIVE'
                  ? 'bg-emerald-400/15 text-emerald-300 border-emerald-400/45'
                  : l.status === 'SOLD'
                    ? 'bg-cyan-400/15 text-cyan-300 border-cyan-400/45'
                    : l.status === 'REJECTED'
                      ? 'bg-red-500/20 text-red-300 border-red-400/50'
                      : 'bg-amber-400/15 text-amber-300 border-amber-400/45';
              return (
                <div
                  key={l.id}
                  className="rounded-2xl bg-[#0B1221] border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${stCls}`}>
                        {l.status === 'PENDING_REVIEW' ? 'Pending Admin Approval' : l.status}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {ESCROW_CATEGORY_META[l.category].label}
                      </span>
                    </div>
                    <h4 className="text-sm font-extrabold text-white truncate">{l.title}</h4>
                    <p className="text-[11px] text-slate-400">
                      Asking: <strong className="text-white">{formatPkr(l.askingPricePKR)}</strong> | 5%
                      Seller Fee: <strong className="text-amber-300">{formatPkr(l.sellerFeePKR)}</strong>{' '}
                      | You Receive:{' '}
                      <strong className="text-emerald-400">{formatPkr(l.sellerNetPayoutPKR)}</strong>
                    </p>
                    {l.rejectionReason && (
                      <p className="text-[11px] text-red-300">Reason: {l.rejectionReason}</p>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">{l.id}</span>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* MODAL: CREATE PUBLIC LISTING */}
      {showCreateListing && (
        <CreateListingModal
          defaultPhysical={createListingDefaultPhysical}
          sellerName={currentUserName}
          sellerEmail={cleanEmail}
          sellerFeePct={sellerFeePct}
          onClose={() => setShowCreateListing(false)}
          onCreated={() => {
            setShowCreateListing(false);
            setSubTab('MY_LISTINGS');
            onNotify('Listing submitted! Status: PENDING_REVIEW (live after Admin approval).');
          }}
        />
      )}

      {/* MODAL: DIRECT PRIVATE ESCROW DEAL OR BUY LISTING */}
      {(showDirectDeal || buyingListing) && (
        <EscrowDealPaymentModal
          mode={buyingListing ? 'LISTING' : 'DIRECT_PRIVATE'}
          listing={buyingListing || undefined}
          buyerName={currentUserName}
          buyerEmail={cleanEmail}
          availableBalancePkr={availableBalancePkr}
          gateways={activeGateways}
          buyerFeePct={buyerFeePct}
          sellerFeePct={sellerFeePct}
          onClose={() => {
            setShowDirectDeal(false);
            setBuyingListing(null);
          }}
          onCreated={(dealId, isInstantWallet) => {
            setShowDirectDeal(false);
            setBuyingListing(null);
            setSubTab('DEALS');
            setActiveDealId(dealId);
            onNotify(
              isInstantWallet
                ? 'Escrow secured from Wallet Balance! Seller can now deliver in the Deal Room.'
                : 'Escrow deal created! Waiting for Admin payment verification.'
            );
          }}
        />
      )}

      {/* MODAL: IN-APP DEAL ROOM */}
      {activeDeal && (
        <EscrowDealRoomModal
          deal={activeDeal}
          currentUid={currentUid}
          currentUserName={currentUserName}
          currentUserEmail={cleanEmail}
          isOwner={isOwner}
          isAdmin={isAdmin}
          ownerEmails={ownerEmails}
          currentUserRoleBadge={currentUserRoleBadge}
          presenceMap={presenceMap}
          existingReview={reviewsByDealId[activeDeal.id]}
          onClose={() => setActiveDealId(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};

/* ---------------- CREATE LISTING MODAL ---------------- */

const CreateListingModal: React.FC<{
  defaultPhysical?: boolean;
  sellerName: string;
  sellerEmail: string;
  sellerFeePct: number;
  onClose: () => void;
  onCreated: () => void;
}> = ({ defaultPhysical = false, sellerName, sellerEmail, sellerFeePct, onClose, onCreated }) => {
  const [category, setCategory] = useState<Exclude<EscrowCategory, EscrowCategory.ALL>>(
    defaultPhysical ? EscrowCategory.MOBILE_ELECTRONICS : EscrowCategory.YOUTUBE_CHANNEL
  );
  const [isPhysical, setIsPhysical] = useState(defaultPhysical);
  const [title, setTitle] = useState('');
  const [specs, setSpecs] = useState('');
  const [askingInput, setAskingInput] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [description, setDescription] = useState('');
  const [proofImage, setProofImage] = useState<string>('');
  const [proofName, setProofName] = useState<string>('');
  const [legalConfirmed, setLegalConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const askingNum = parseFloat(askingInput) || 0;
  const breakdown = calculateEscrowBreakdown(askingNum, 5, sellerFeePct);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setProofImage(dataUrl);
      setProofName(file.name);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load screenshot.');
    }
  };

  const handleSubmit = async () => {
    if (title.trim().length < 4) {
      setError('Please enter a clear listing title (min 4 characters).');
      return;
    }
    if (askingNum < 100) {
      setError('Minimum asking price is Rs. 100 PKR.');
      return;
    }
    if (description.trim().length < 10) {
      setError('Please enter item description & details (min 10 characters).');
      return;
    }
    if (!proofImage) {
      setError('Ownership / Item proof screenshot is required.');
      return;
    }
    if (!legalConfirmed) {
      setError('Please tick the legal & ownership confirmation checkbox before posting.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await createMarketplaceListing({
        category,
        title,
        specs,
        isPhysical,
        askingPricePKR: askingNum,
        previewUrl: previewUrl.trim() || undefined,
        description,
        proofImageUrl: proofImage,
        sellerName,
        sellerEmail,
        sellerFeePct,
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create listing.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-emerald-400/45 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-extrabold text-white">Create Public Listing</h3>
            <p className="text-[11px] text-slate-400">
              Admin reviews &amp; approves before listing goes live
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto text-xs">
          {/* Category & Item Type */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-300 mb-1">Category *</label>
              <select
                value={category}
                onChange={(e) => {
                  const nextCat = e.target.value as Exclude<EscrowCategory, EscrowCategory.ALL>;
                  setCategory(nextCat);
                  setIsPhysical(Boolean(ESCROW_CATEGORY_META[nextCat]?.isPhysicalDefault));
                }}
                className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
              >
                {SELLABLE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {ESCROW_CATEGORY_META[c].label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Item Type *</label>
              <div className="grid grid-cols-2 gap-2 h-10">
                <button
                  type="button"
                  onClick={() => setIsPhysical(false)}
                  className={`rounded-xl font-bold text-[11px] border transition cursor-pointer ${
                    !isPhysical
                      ? 'bg-emerald-400 text-[#020617] border-emerald-400'
                      : 'bg-[#020617] text-slate-300 border-[#334155]'
                  }`}
                >
                  💻 Digital (Instant)
                </button>
                <button
                  type="button"
                  onClick={() => setIsPhysical(true)}
                  className={`rounded-xl font-bold text-[11px] border transition cursor-pointer ${
                    isPhysical
                      ? 'bg-emerald-400 text-[#020617] border-emerald-400'
                      : 'bg-[#020617] text-slate-300 border-[#334155]'
                  }`}
                >
                  📦 Physical (Courier)
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-300 mb-1">Listing Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Monetized Tech YouTube Channel (12K Subs)"
              className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-300 mb-1">Key Specs / Metrics</label>
              <input
                type="text"
                value={specs}
                onChange={(e) => setSpecs(e.target.value)}
                placeholder="e.g. 12K subs, 0 strikes, AdSense clean"
                className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Asking Price (PKR) *</label>
              <input
                type="number"
                min={100}
                value={askingInput}
                onChange={(e) => setAskingInput(e.target.value)}
                placeholder="e.g. 15000"
                className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-emerald-400 font-mono font-bold outline-none focus:border-emerald-400"
              />
            </div>
          </div>

          {/* Live Seller Breakdown */}
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/35 px-3 py-2.5 text-[11px] font-semibold text-emerald-100">
            Asking Price: <strong className="text-white font-mono">{formatPkr(breakdown.askingPricePKR)}</strong> | {sellerFeePct}% Seller Escrow Fee:{' '}
            <strong className="text-amber-300 font-mono">{formatPkr(breakdown.sellerFeePKR)}</strong> | You Receive on Deal Done:{' '}
            <strong className="text-emerald-400 font-mono">{formatPkr(breakdown.sellerNetPayoutPKR)}</strong>
          </div>

          <div>
            <label className="block font-bold text-slate-300 mb-1">Link / Preview URL (Optional)</label>
            <input
              type="url"
              value={previewUrl}
              onChange={(e) => setPreviewUrl(e.target.value)}
              placeholder="https://..."
              className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-300 mb-1">Description *</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe history, monetization status, revenue, transfer method, etc."
              className="w-full p-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400 resize-none"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-300 mb-1">
              Ownership / Item Proof Screenshot *
            </label>
            <label className="w-full h-10 rounded-xl bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-white font-bold flex items-center justify-center gap-2 cursor-pointer">
              <ImagePlus className="w-4 h-4 text-emerald-400" />
              {proofName ? `Uploaded: ${proofName}` : 'Upload Ownership Proof Screenshot'}
              <input type="file" accept="image/*" onChange={(e) => void handleFile(e)} className="hidden" />
            </label>
          </div>

          <label className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-400/40 p-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={legalConfirmed}
              onChange={(e) => {
                setLegalConfirmed(e.target.checked);
                if (e.target.checked) setError(null);
              }}
              className="mt-0.5 w-4 h-4 accent-emerald-400 shrink-0 cursor-pointer"
            />
            <span className="text-[11px] font-bold text-amber-100 leading-snug">
              I confirm this item/account is 100% legal and owned by me.{' '}
              <span className="text-slate-300 font-normal">
                (Illegal, hacked, stolen, counterfeit, weapon, drug, ya fraudulent items par permanent ban &amp; fund freeze hoga.)
              </span>
            </span>
          </label>

          {error && (
            <div className="rounded-xl bg-red-950/90 border border-red-400 p-2.5 text-red-100 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[#334155] flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="py-2 px-3 rounded-xl border border-[#334155] text-slate-300 font-bold text-xs cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || !legalConfirmed}
            onClick={() => void handleSubmit()}
            className="flex-1 py-2 px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 disabled:cursor-not-allowed text-[#020617] font-extrabold text-xs cursor-pointer"
          >
            {submitting ? 'Submitting Listing...' : 'Submit Listing for Approval'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------------- ESCROW DEAL & PAYMENT MODAL ---------------- */

const EscrowDealPaymentModal: React.FC<{
  mode: 'LISTING' | 'DIRECT_PRIVATE';
  listing?: MarketplaceListing;
  buyerName: string;
  buyerEmail: string;
  availableBalancePkr: number;
  gateways: OfficialGateway[];
  buyerFeePct: number;
  sellerFeePct: number;
  onClose: () => void;
  onCreated: (dealId: string, isInstantWallet: boolean) => void;
}> = ({
  mode,
  listing,
  buyerName,
  buyerEmail,
  availableBalancePkr,
  gateways,
  buyerFeePct,
  sellerFeePct,
  onClose,
  onCreated,
}) => {
  const [counterpartyEmail, setCounterpartyEmail] = useState(listing?.sellerEmail || '');
  const [counterpartyName, setCounterpartyName] = useState(listing?.sellerName || '');
  const [category, setCategory] = useState<Exclude<EscrowCategory, EscrowCategory.ALL>>(
    listing?.category || EscrowCategory.YOUTUBE_CHANNEL
  );
  const [isPhysical, setIsPhysical] = useState<boolean>(
    listing ? Boolean(listing.isPhysical) : false
  );
  const [buyerCity, setBuyerCity] = useState('');
  const [buyerAddress, setBuyerAddress] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [title, setTitle] = useState(listing?.title || '');
  const [deliveryTerms, setDeliveryTerms] = useState(
    listing ? `Deliver exact listed item: ${listing.title}. ${listing.specs}` : ''
  );
  const [amountInput, setAmountInput] = useState(
    listing ? String(listing.askingPricePKR) : ''
  );
  const [deliveryWindowHours, setDeliveryWindowHours] = useState<number>(
    listing?.isPhysical ? 72 : 24
  );

  const [paymentSource, setPaymentSource] = useState<EscrowPaymentSource>('BANK_TRANSFER');
  const [selectedGatewayIdx, setSelectedGatewayIdx] = useState(0);
  const [copiedAcc, setCopiedAcc] = useState(false);
  const [senderTitle, setSenderTitle] = useState('');
  const [senderNumber, setSenderNumber] = useState('');
  const [tid, setTid] = useState('');
  const [proofImage, setProofImage] = useState('');
  const [proofName, setProofName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const askingNum = listing ? listing.askingPricePKR : parseFloat(amountInput) || 0;
  const breakdown = calculateEscrowBreakdown(askingNum, buyerFeePct, sellerFeePct);
  const totalFeePct = Math.round((buyerFeePct + sellerFeePct) * 100) / 100;
  const activeGateway = gateways[selectedGatewayIdx] || gateways[0];
  const canUseWallet = availableBalancePkr >= breakdown.totalBuyerPaidPKR && breakdown.totalBuyerPaidPKR > 0;

  const handleCopyAccount = () => {
    if (!activeGateway?.accountNumberOrIBAN) return;
    void navigator.clipboard?.writeText(activeGateway.accountNumberOrIBAN);
    setCopiedAcc(true);
    window.setTimeout(() => setCopiedAcc(false), 1800);
  };

  const handleReceipt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await fileToCompressedDataUrl(file);
      setProofImage(url);
      setProofName(file.name);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payment screenshot.');
    }
  };

  const handleSubmit = async () => {
    if (!counterpartyEmail.trim() || !counterpartyEmail.includes('@')) {
      setError('Enter a valid Seller / Counterparty email address.');
      return;
    }
    if (
      buyerEmail.trim().length > 0 &&
      counterpartyEmail.trim().toLowerCase() === buyerEmail.trim().toLowerCase()
    ) {
      setError('Self-dealing blocked: Counterparty email cannot be your own email address.');
      return;
    }
    if (title.trim().length < 3) {
      setError('Enter a clear item / service title.');
      return;
    }
    if (askingNum < 100) {
      setError('Minimum escrow deal amount is Rs. 100 PKR.');
      return;
    }
    if (isPhysical) {
      if (buyerCity.trim().length < 2) {
        setError('Physical saman ke liye apna City (Shehar) zaroor likhein.');
        return;
      }
      if (buyerAddress.trim().length < 6) {
        setError('Physical saman ke liye mukammal ghar ka pata (Full Delivery Address) likhein.');
        return;
      }
      if (buyerPhone.trim().length < 7) {
        setError('Courier delivery ke liye apna valid Mobile Number likhein.');
        return;
      }
    }
    if (paymentSource === 'WALLET_BALANCE') {
      if (!canUseWallet) {
        setError(
          `Insufficient wallet balance. Required: ${formatPkr(breakdown.totalBuyerPaidPKR)} (Available: ${formatPkr(availableBalancePkr)}).`
        );
        return;
      }
    } else {
      if (!senderTitle.trim() || senderNumber.trim().length < 4) {
        setError('Enter your Sender Account Title and Account Number.');
        return;
      }
      if (tid.trim().length < 3) {
        setError('Enter your Bank / Wallet Transaction ID (TID).');
        return;
      }
      if (!proofImage) {
        setError('Upload your payment receipt screenshot.');
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    try {
      const dealId = await createEscrowDeal({
        dealType: mode,
        listingId: listing?.id,
        category,
        isPhysical,
        buyerCity: isPhysical ? buyerCity.trim() : undefined,
        buyerAddress: isPhysical ? buyerAddress.trim() : undefined,
        buyerPhone: isPhysical ? buyerPhone.trim() : undefined,
        title,
        deliveryTerms: deliveryTerms.trim() || 'Deliver agreed item/service safely.',
        previewUrl: listing?.previewUrl,
        sellerUid: listing?.sellerUid,
        sellerName: counterpartyName.trim() || counterpartyEmail.split('@')[0] || 'Seller',
        sellerEmail: counterpartyEmail.trim(),
        buyerName,
        buyerEmail,
        askingPricePKR: askingNum,
        buyerFeePct,
        sellerFeePct,
        deliveryWindowHours,
        paymentSource,
        paymentMethod: activeGateway ? `${activeGateway.bankName} (${activeGateway.name})` : 'Bank Transfer',
        transactionId: tid.trim(),
        senderAccountTitle: senderTitle.trim(),
        senderAccountNumber: senderNumber.trim(),
        paymentProofImage: proofImage || undefined,
      });
      onCreated(dealId, paymentSource === 'WALLET_BALANCE');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start escrow deal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-extrabold text-white">
              {mode === 'DIRECT_PRIVATE' ? 'Start Direct Escrow Deal' : 'Pay into Protected Escrow'}
            </h3>
            <p className="text-[11px] text-emerald-400 font-semibold">
              {buyerFeePct}% Buyer + {sellerFeePct}% Seller Fee • Admin holds funds until delivery verified
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto text-xs">
          {mode === 'DIRECT_PRIVATE' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-300 mb-1">
                    Counterparty (Seller) Email *
                  </label>
                  <input
                    type="email"
                    value={counterpartyEmail}
                    onChange={(e) => setCounterpartyEmail(e.target.value)}
                    placeholder="seller@gmail.com"
                    className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-300 mb-1">Seller Name (Optional)</label>
                  <input
                    type="text"
                    value={counterpartyName}
                    onChange={(e) => setCounterpartyName(e.target.value)}
                    placeholder="Seller display name"
                    className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-300 mb-1">Category *</label>
                  <select
                    value={category}
                    onChange={(e) => {
                      const nextCat = e.target.value as Exclude<EscrowCategory, EscrowCategory.ALL>;
                      setCategory(nextCat);
                      const phys = Boolean(ESCROW_CATEGORY_META[nextCat]?.isPhysicalDefault);
                      setIsPhysical(phys);
                      if (phys && deliveryWindowHours < 72) setDeliveryWindowHours(72);
                    }}
                    className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
                  >
                    {SELLABLE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {ESCROW_CATEGORY_META[c].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-300 mb-1">Deal Amount (PKR) *</label>
                  <input
                    type="number"
                    min={100}
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="e.g. 10000"
                    className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-emerald-400 font-mono font-bold outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              {/* Item Type Selector (Physical vs Online) */}
              <div>
                <label className="block font-bold text-slate-300 mb-1">
                  Cheez Ki Qisam (Item Type) *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setIsPhysical(false)}
                    className={`p-2 rounded-xl border text-[11px] font-extrabold cursor-pointer transition ${
                      !isPhysical
                        ? 'bg-cyan-400 text-[#020617] border-cyan-400'
                        : 'bg-[#020617] text-slate-300 border-[#334155]'
                    }`}
                  >
                    💻 Online / Digital (No Address)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPhysical(true);
                      if (deliveryWindowHours < 72) setDeliveryWindowHours(72);
                    }}
                    className={`p-2 rounded-xl border text-[11px] font-extrabold cursor-pointer transition ${
                      isPhysical
                        ? 'bg-amber-400 text-[#020617] border-amber-400'
                        : 'bg-[#020617] text-slate-300 border-[#334155]'
                    }`}
                  >
                    📦 Physical Saman (Courier)
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1">Item / Service Title *</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    isPhysical
                      ? 'e.g. iPhone 13 Pro 128GB / Smart Watch'
                      : 'e.g. PUBG Account Transfer / YouTube Channel'
                  }
                  className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1">Delivery Terms *</label>
                <textarea
                  rows={2}
                  value={deliveryTerms}
                  onChange={(e) => setDeliveryTerms(e.target.value)}
                  placeholder={
                    isPhysical
                      ? 'e.g. Original box & charger, TCS courier packing video...'
                      : 'Specify exact handover conditions, timeline, email/admin access, etc.'
                  }
                  className="w-full p-2.5 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400 resize-none"
                />
              </div>
            </>
          ) : (
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-extrabold uppercase text-emerald-400">
                  {ESCROW_CATEGORY_META[category].label}
                </p>
                <span
                  className={`text-[9px] font-black px-2 py-0.5 rounded-md border ${
                    isPhysical
                      ? 'bg-amber-400/15 text-amber-200 border-amber-400/40'
                      : 'bg-cyan-400/15 text-cyan-200 border-cyan-400/40'
                  }`}
                >
                  {isPhysical ? '📦 Physical (Courier)' : '💻 Online / Digital'}
                </span>
              </div>
              <p className="text-sm font-extrabold text-white">{listing?.title}</p>
              <p className="text-[11px] text-slate-400">
                Seller: <span className="text-slate-200">{listing?.sellerName}</span> ({listing?.sellerEmail})
              </p>
            </div>
          )}

          {/* Conditional Physical Delivery Address (ONLY shown for isPhysical === true) */}
          {isPhysical && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/45 p-3 space-y-2.5">
              <p className="text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                📦 Courier Delivery Address (Zaroori — Sirf Physical Saman Ke Liye)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={buyerCity}
                  onChange={(e) => setBuyerCity(e.target.value)}
                  placeholder="City / Shehar (e.g. Lahore, Karachi) *"
                  className="h-9 px-3 rounded-lg bg-[#020617] border border-amber-400/35 text-white outline-none focus:border-amber-400"
                />
                <input
                  type="tel"
                  value={buyerPhone}
                  onChange={(e) => setBuyerPhone(e.target.value)}
                  placeholder="Mobile Number (e.g. 0300-1234567) *"
                  className="h-9 px-3 rounded-lg bg-[#020617] border border-amber-400/35 text-white outline-none focus:border-amber-400"
                />
              </div>
              <textarea
                rows={2}
                value={buyerAddress}
                onChange={(e) => setBuyerAddress(e.target.value)}
                placeholder="Mukammal Ghar / Shop ka Pata (House #, Street, Area, Landmark) *"
                className="w-full p-2.5 rounded-lg bg-[#020617] border border-amber-400/35 text-white outline-none focus:border-amber-400 resize-none"
              />
            </div>
          )}

              <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-slate-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-400" />
                  Delivery Deadline Window
                </span>
                <select
                  value={deliveryWindowHours}
                  onChange={(e) => setDeliveryWindowHours(Number(e.target.value) || 24)}
                  className="h-8 px-2.5 rounded-lg bg-[#0F172A] border border-[#334155] text-white font-semibold outline-none focus:border-emerald-400"
                >
                  <option value={12}>12 Hours</option>
                  <option value={24}>24 Hours (Default)</option>
                  <option value={48}>48 Hours</option>
                  <option value={72}>72 Hours</option>
                  <option value={168}>7 Days</option>
                </select>
              </div>

          {/* Exact 5% + 5% Fee Breakdown */}
          <div className="rounded-xl bg-[#020617] border border-emerald-400/35 p-3 space-y-1.5 text-[11px]">
            <div className="flex justify-between text-slate-300">
              <span>Agreed Deal Amount</span>
              <span className="font-mono font-bold text-white">{formatPkr(breakdown.askingPricePKR)}</span>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Buyer Escrow Fee ({buyerFeePct}%)</span>
              <span className="font-mono font-bold text-amber-300">+{formatPkr(breakdown.buyerFeePKR)}</span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-white/10 text-xs font-extrabold">
              <span className="text-white">Total Buyer Pays to Escrow</span>
              <span className="font-mono text-emerald-400">{formatPkr(breakdown.totalBuyerPaidPKR)}</span>
            </div>
            <div className="flex justify-between text-[10px] text-slate-400 pt-1">
              <span>Seller Net Payout (after {sellerFeePct}% seller fee)</span>
              <span className="font-mono text-slate-200">{formatPkr(breakdown.sellerNetPayoutPKR)}</span>
            </div>
            <div className="flex justify-between text-[10px] text-slate-400">
              <span>Platform Commission ({totalFeePct}% total)</span>
              <span className="font-mono text-slate-200">{formatPkr(breakdown.adminCommissionPKR)}</span>
            </div>
          </div>

          {/* Payment Source Selector */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPaymentSource('BANK_TRANSFER')}
              className={`p-2.5 rounded-xl border text-left cursor-pointer transition ${
                paymentSource === 'BANK_TRANSFER'
                  ? 'bg-emerald-400/15 border-emerald-400 text-white'
                  : 'bg-[#020617] border-[#334155] text-slate-300'
              }`}
            >
              <p className="font-extrabold">Official Bank / Wallet</p>
              <p className="text-[10px] text-slate-400 mt-0.5">Upload TID + receipt screenshot</p>
            </button>
            <button
              type="button"
              onClick={() => setPaymentSource('WALLET_BALANCE')}
              className={`p-2.5 rounded-xl border text-left cursor-pointer transition ${
                paymentSource === 'WALLET_BALANCE'
                  ? 'bg-emerald-400/15 border-emerald-400 text-white'
                  : 'bg-[#020617] border-[#334155] text-slate-300'
              }`}
            >
              <p className="font-extrabold flex items-center gap-1">
                <Wallet className="w-3.5 h-3.5 text-emerald-400" /> Wallet Balance
              </p>
              <p className="text-[10px] text-emerald-300 font-mono mt-0.5">
                Bal: {formatPkr(availableBalancePkr)}
              </p>
            </button>
          </div>

          {paymentSource === 'BANK_TRANSFER' && activeGateway && (
            <div className="space-y-3 rounded-xl bg-[#020617] border border-[#334155] p-3">
              {gateways.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {gateways.map((gw, idx) => (
                    <button
                      key={`${gw.accountNumberOrIBAN}_${idx}`}
                      type="button"
                      onClick={() => setSelectedGatewayIdx(idx)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold border cursor-pointer ${
                        idx === selectedGatewayIdx
                          ? 'bg-emerald-400 text-[#020617] border-emerald-400'
                          : 'bg-[#0F172A] text-slate-300 border-[#334155]'
                      }`}
                    >
                      {gw.bankName || gw.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 bg-[#0F172A] border border-emerald-400/30 rounded-lg p-2.5">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold text-emerald-400">{activeGateway.bankName}</p>
                  <p className="text-xs font-extrabold text-white truncate">
                    {activeGateway.accountTitle}
                  </p>
                  <p className="text-xs font-mono text-slate-200">{activeGateway.accountNumberOrIBAN}</p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyAccount}
                  className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] border border-[#334155] text-[10px] font-bold text-emerald-300 inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copiedAcc ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedAcc ? 'Copied' : 'Copy'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={senderTitle}
                  onChange={(e) => setSenderTitle(e.target.value)}
                  placeholder="Your Sender Account Title *"
                  className="h-9 px-3 rounded-lg bg-[#0F172A] border border-[#334155] text-white outline-none focus:border-emerald-400"
                />
                <input
                  type="text"
                  value={senderNumber}
                  onChange={(e) => setSenderNumber(e.target.value)}
                  placeholder="Your Sender Mobile / IBAN *"
                  className="h-9 px-3 rounded-lg bg-[#0F172A] border border-[#334155] text-white outline-none focus:border-emerald-400"
                />
              </div>

              <input
                type="text"
                value={tid}
                onChange={(e) => setTid(e.target.value)}
                placeholder="Transaction ID (TID / Reference) *"
                className="w-full h-9 px-3 rounded-lg bg-[#0F172A] border border-[#334155] text-white font-mono outline-none focus:border-emerald-400"
              />

              <label className="w-full h-9 rounded-lg bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-white font-bold flex items-center justify-center gap-2 cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-emerald-400" />
                {proofName ? `Receipt: ${proofName}` : 'Upload Payment Screenshot *'}
                <input type="file" accept="image/*" onChange={(e) => void handleReceipt(e)} className="hidden" />
              </label>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-red-950/90 border border-red-400 p-2.5 text-red-100 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#334155] flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl border border-[#334155] text-slate-300 font-bold text-xs cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className="flex-1 h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#020617] font-extrabold text-xs cursor-pointer"
          >
            {submitting
              ? 'Creating Escrow Deal...'
              : paymentSource === 'WALLET_BALANCE'
                ? `Pay ${formatPkr(breakdown.totalBuyerPaidPKR)} from Wallet`
                : `Submit Escrow Payment (${formatPkr(breakdown.totalBuyerPaidPKR)})`}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------------- IN-APP DEAL ROOM MODAL ---------------- */

const EscrowDealRoomModal: React.FC<{
  deal: EscrowDeal;
  currentUid: string;
  currentUserName: string;
  currentUserEmail: string;
  isOwner: boolean;
  isAdmin?: boolean;
  ownerEmails?: string[];
  currentUserRoleBadge?: UserRoleBadgeInfo;
  presenceMap: Record<string, UserPresenceInfo>;
  existingReview?: SellerReview;
  onClose: () => void;
  onNotify: (msg: string) => void;
}> = ({
  deal,
  currentUid,
  currentUserName,
  currentUserEmail,
  isOwner,
  isAdmin = false,
  ownerEmails,
  currentUserRoleBadge,
  presenceMap,
  existingReview,
  onClose,
  onNotify,
}) => {
  const isBuyer = deal.buyerUid === currentUid;
  const isSeller =
    deal.sellerUid === currentUid ||
    (currentUserEmail.length > 0 && deal.sellerEmail.toLowerCase() === currentUserEmail);

  const buyerHasPaidEscrow =
    deal.status === 'ESCROW_HELD' ||
    deal.status === 'DELIVERED' ||
    deal.status === 'COMPLETED' ||
    deal.totalBuyerPaidPKR > 0;

  const buyerRoleBadge =
    isBuyer && currentUserRoleBadge
      ? currentUserRoleBadge
      : computeUserRoleBadge({
          email: deal.buyerEmail,
          ownerEmails,
          isBuyer: buyerHasPaidEscrow,
        });

  const sellerRoleBadge =
    isSeller && currentUserRoleBadge
      ? currentUserRoleBadge
      : computeUserRoleBadge({
          email: deal.sellerEmail,
          ownerEmails,
        });

  const [messages, setMessages] = useState<EscrowChatMessage[]>([]);
  const [chatText, setChatText] = useState('');
  const [chatAttachment, setChatAttachment] = useState('');
  const [chatAttachmentName, setChatAttachmentName] = useState('');
  const [sendingChat, setSendingChat] = useState(false);

  const [courierName, setCourierName] = useState('');
  const [trackingId, setTrackingId] = useState('');
  const [deliveryNote, setDeliveryNote] = useState('');
  const [deliveryProof, setDeliveryProof] = useState('');
  const [deliveryFileName, setDeliveryFileName] = useState('');
  const [uploadingDelivery, setUploadingDelivery] = useState(false);

  const [buyerVerifiedChecked, setBuyerVerifiedChecked] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [releasing, setReleasing] = useState(false);

  const [showDisputeBox, setShowDisputeBox] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');
  const [appealProof, setAppealProof] = useState('');
  const [appealFileName, setAppealFileName] = useState('');
  const [raisingDispute, setRaisingDispute] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void claimSellerUidOnDeal(deal);
  }, [deal]);

  useEffect(() => {
    const unsub = observeEscrowDealMessages(deal.id, setMessages);
    return () => unsub();
  }, [deal.id]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const badge = getDealStatusBadge(deal.status);
  const hasDeliveredTimestamp = Boolean(deal.deliveredAtMillis || deal.status === 'DELIVERED');
  const canSellerDeliver = isSeller && deal.status === 'ESCROW_HELD' && !hasDeliveredTimestamp;
  const canBuyerRelease =
    isBuyer &&
    !deal.settled &&
    !deal.sellerCredited &&
    (deal.status === 'ESCROW_HELD' || deal.status === 'DELIVERED');
  const canDispute =
    (isBuyer || isSeller) &&
    (deal.status === 'ESCROW_HELD' || deal.status === 'DELIVERED');

  const orderTimeMs = deal.orderCreatedAtMillis || deal.createdAtMillis;
  const deadlineMs =
    deal.deliveryDeadlineAtMillis ||
    (orderTimeMs > 0 ? orderTimeMs + 24 * 3600 * 1000 : undefined);
  const deliveredMs = deal.deliveredAtMillis;
  const deliveryTimingBadge: { label: string; cls: string } | null = deliveredMs && deadlineMs
    ? deliveredMs <= deadlineMs
      ? { label: 'On-Time', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50' }
      : { label: 'Late', cls: 'bg-red-500/20 text-red-300 border-red-400/50' }
    : deadlineMs &&
        (deal.status === 'ESCROW_HELD' || deal.status === 'PAYMENT_VERIFYING') &&
        Date.now() > deadlineMs
      ? { label: 'Late', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/50' }
      : null;
  const sellerNetPct = Math.round((100 - (deal.sellerFeePct ?? 5)) * 100) / 100;

  const handleSendChat = async () => {
    if (!chatText.trim() && !chatAttachment) return;
    setSendingChat(true);
    try {
      await sendEscrowChatMessage({
        dealId: deal.id,
        senderName: currentUserName,
        senderEmail: currentUserEmail,
        senderRole: isBuyer ? 'buyer' : isSeller ? 'seller' : isOwner || isAdmin ? 'admin' : 'buyer',
        text: chatText,
        attachmentUrl: chatAttachment || undefined,
      });
      setChatText('');
      setChatAttachment('');
      setChatAttachmentName('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Message failed to send.');
    } finally {
      setSendingChat(false);
    }
  };

  const handleUploadDelivery = async () => {
    if (deal.isPhysical) {
      if (courierName.trim().length < 2) {
        setActionError('Physical saman ke liye Courier Name (e.g. TCS, Leopards, PostEx) likhein.');
        return;
      }
      if (trackingId.trim().length < 3) {
        setActionError('Physical saman ke liye Tracking ID / CN Number likhein.');
        return;
      }
    }
    if (!deliveryProof || deliveryNote.trim().length < 4) {
      setActionError(
        deal.isPhysical
          ? 'Courier slip ki photo aur delivery note zaroor attach karein.'
          : 'Please enter a delivery note and attach delivery proof screenshot.'
      );
      return;
    }
    setUploadingDelivery(true);
    setActionError(null);
    try {
      await submitEscrowDeliveryProof({
        deal,
        deliveryNote,
        deliveryProofImage: deliveryProof,
        sellerName: currentUserName,
        sellerEmail: currentUserEmail,
        courierName: deal.isPhysical ? courierName.trim() : undefined,
        trackingId: deal.isPhysical ? trackingId.trim() : undefined,
      });
      setCourierName('');
      setTrackingId('');
      setDeliveryNote('');
      setDeliveryProof('');
      setDeliveryFileName('');
      onNotify(
        deal.isPhysical
          ? 'Parcel tracking & courier slip uploaded! Buyer has been notified.'
          : 'Delivery proof uploaded! Buyer has been notified to verify & approve.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to upload delivery proof.');
    } finally {
      setUploadingDelivery(false);
    }
  };

  const handleApproveRelease = async () => {
    setReleasing(true);
    setActionError(null);
    try {
      const res = await approveAndReleaseEscrowDeal({
        deal,
        actorName: currentUserName,
        actorEmail: currentUserEmail,
      });
      setConfirmRelease(false);
      onNotify(
        res.sellerCredited
          ? `Deal Completed! ${formatPkr(deal.sellerNetPayoutPKR)} released to Seller wallet.`
          : 'Deal Completed! Seller payout queued for Admin settlement.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to release escrow payment.');
    } finally {
      setReleasing(false);
    }
  };

  const handleRaiseDispute = async () => {
    setRaisingDispute(true);
    setActionError(null);
    try {
      await raiseEscrowDispute({
        deal,
        reason: disputeReason,
        appealProofImage: appealProof || undefined,
        actorRole: isBuyer ? 'buyer' : 'seller',
        actorName: currentUserName,
        actorEmail: currentUserEmail,
      });
      setShowDisputeBox(false);
      setDisputeReason('');
      setAppealProof('');
      setAppealFileName('');
      onNotify('Appeal / Dispute submitted! Escrow funds are now FROZEN until Admin review.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to submit appeal.');
    } finally {
      setRaisingDispute(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl max-h-[94dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#334155] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${badge.cls}`}>
                {badge.label}
              </span>
              <span className="text-[10px] font-mono text-slate-400">{deal.id}</span>
            </div>
            <h3 className="text-sm font-extrabold text-white truncate mt-0.5">{deal.title}</h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 overflow-y-auto flex-1 text-xs">
          {/* Read-Only Server-Locked Order & Delivery Timeline Bar */}
          <div className="rounded-xl bg-[#020617] border border-white/[0.1] p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-emerald-400" />
                Server-Locked Escrow Timeline (Read-Only)
              </span>
              {deliveryTimingBadge && (
                <span
                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${deliveryTimingBadge.cls}`}
                >
                  {deliveryTimingBadge.label}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <div className="rounded-lg bg-[#0B1221] border border-white/[0.06] px-2.5 py-2">
                <p className="text-[9px] uppercase font-bold text-slate-400">Order Time</p>
                <p className="font-mono font-bold text-white mt-0.5">
                  {formatDealTimestamp(orderTimeMs)}
                </p>
              </div>
              <div className="rounded-lg bg-[#0B1221] border border-white/[0.06] px-2.5 py-2">
                <p className="text-[9px] uppercase font-bold text-slate-400">Delivery Deadline</p>
                <p className="font-mono font-bold text-amber-300 mt-0.5">
                  {formatDealTimestamp(deadlineMs)}
                </p>
              </div>
              <div className="rounded-lg bg-[#0B1221] border border-white/[0.06] px-2.5 py-2">
                <p className="text-[9px] uppercase font-bold text-slate-400">Actual Delivery Time</p>
                <p
                  className={`font-mono font-bold mt-0.5 ${
                    deliveredMs ? 'text-emerald-300' : 'text-slate-400'
                  }`}
                >
                  {deliveredMs ? formatDealTimestamp(deliveredMs) : 'Awaiting Handover'}
                </p>
              </div>
            </div>
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5">
              <p className="text-[10px] text-slate-400">Deal Price</p>
              <p className="font-mono font-extrabold text-white">{formatPkr(deal.askingPricePKR)}</p>
            </div>
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5">
              <p className="text-[10px] text-slate-400">
                Buyer Paid (+{deal.buyerFeePct ?? 5}%)
              </p>
              <p className="font-mono font-extrabold text-cyan-300">{formatPkr(deal.totalBuyerPaidPKR)}</p>
            </div>
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5">
              <p className="text-[10px] text-slate-400">
                Seller Gets (-{deal.sellerFeePct ?? 5}%)
              </p>
              <p className="font-mono font-extrabold text-emerald-400">{formatPkr(deal.sellerNetPayoutPKR)}</p>
            </div>
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5">
              <p className="text-[10px] text-slate-400">
                Escrow Fee ({Math.round(((deal.buyerFeePct ?? 5) + (deal.sellerFeePct ?? 5)) * 100) / 100}%)
              </p>
              <p className="font-mono font-extrabold text-amber-300">{formatPkr(deal.adminCommissionPKR)}</p>
            </div>
          </div>

          <div className="rounded-xl bg-[#020617] border border-white/[0.07] p-3 text-[11px] space-y-1.5 text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 flex-wrap">
                <strong className="text-white">Buyer:</strong> {deal.buyerName} ({deal.buyerEmail})
                <RoleBadgePill badge={buyerRoleBadge} short />
                <PresencePill info={presenceMap[deal.buyerUid]} />
              </span>
              <span className="text-slate-600">•</span>
              <span className="inline-flex items-center gap-1.5 flex-wrap">
                <strong className="text-white">Seller:</strong> {deal.sellerName} ({deal.sellerEmail})
                <RoleBadgePill badge={sellerRoleBadge} short />
                {deal.sellerUid && <PresencePill info={presenceMap[deal.sellerUid]} />}
              </span>
            </div>
            <p>
              <strong className="text-white">Terms:</strong> {deal.deliveryTerms}
            </p>
            {(deal.appealReason || deal.disputeReason) && (
              <div className="mt-1.5 rounded-lg bg-red-950/60 border border-red-400/40 p-2 text-red-200 space-y-1">
                <p className="font-bold">
                  Appeal / Dispute Reason: {deal.appealReason || deal.disputeReason}
                </p>
                {deal.appealSubmittedAtMillis && (
                  <p className="text-[10px] text-red-300/90 font-mono">
                    Submitted: {formatDealTimestamp(deal.appealSubmittedAtMillis)}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Conditional Physical Delivery Address + 3-Step Live Courier Tracking Bar (ONLY for isPhysical === true) */}
          {deal.isPhysical && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/45 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-amber-300 inline-flex items-center gap-1.5">
                  <Truck className="w-4 h-4 text-amber-400" />
                  📦 Live Courier Order Tracker (Physical Delivery)
                </span>
                <span className="text-[10px] font-bold text-amber-200">
                  {deal.status === 'COMPLETED'
                    ? 'Step 3 / 3 — Delivered'
                    : deal.status === 'DELIVERED' || Boolean(deal.trackingId)
                      ? 'Step 2 / 3 — Shipped'
                      : 'Step 1 / 3 — Order Placed'}
                </span>
              </div>

              {/* 3-Step Visual Progress Bar */}
              <div className="grid grid-cols-3 gap-2 text-[10px]">
                {[
                  {
                    step: 1,
                    title: '1. Order Placed',
                    sub: 'Payment Locked',
                    done: true,
                  },
                  {
                    step: 2,
                    title: '2. Packed & Shipped',
                    sub: deal.courierName ? `${deal.courierName}` : 'Courier Pending',
                    done:
                      deal.status === 'DELIVERED' ||
                      deal.status === 'COMPLETED' ||
                      Boolean(deal.trackingId),
                  },
                  {
                    step: 3,
                    title: '3. Delivered',
                    sub: 'Buyer Confirmed',
                    done: deal.status === 'COMPLETED',
                  },
                ].map((s) => (
                  <div
                    key={s.step}
                    className={`rounded-lg border p-2 text-center transition ${
                      s.done
                        ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-100'
                        : 'bg-[#020617]/70 border-white/10 text-slate-400'
                    }`}
                  >
                    <p className="font-extrabold">{s.done ? '✅ ' : '⏳ '}{s.title}</p>
                    <p className="text-[9px] mt-0.5 truncate">{s.sub}</p>
                  </div>
                ))}
              </div>

              {/* Buyer Delivery Address Box */}
              {(deal.buyerCity || deal.buyerAddress || deal.buyerPhone) && (
                <div className="rounded-lg bg-[#020617]/80 border border-amber-400/30 p-2.5 text-[11px] space-y-1 text-slate-200">
                  <p className="text-[10px] font-extrabold text-amber-300 inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> Buyer Delivery Address
                  </p>
                  <p>
                    <strong className="text-white">City:</strong> {deal.buyerCity || '—'} •{' '}
                    <strong className="text-white inline-flex items-center gap-0.5">
                      <Phone className="w-3 h-3 text-emerald-400" /> {deal.buyerPhone || '—'}
                    </strong>
                  </p>
                  <p>
                    <strong className="text-white">Address:</strong> {deal.buyerAddress || '—'}
                  </p>
                </div>
              )}

              {/* Courier Tracking Info & Slip Thumbnail */}
              {(deal.courierName || deal.trackingId || deal.courierSlipImage) && (
                <div className="rounded-lg bg-[#020617]/80 border border-emerald-400/35 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                  <div className="space-y-0.5">
                    <p className="font-extrabold text-emerald-300">
                      Courier: {deal.courierName || 'Submitted'}
                    </p>
                    <p className="font-mono text-white">
                      Tracking / CN #: <strong>{deal.trackingId || '—'}</strong>
                    </p>
                  </div>
                  {deal.courierSlipImage && (
                    <img
                      src={deal.courierSlipImage}
                      alt="Courier receipt slip"
                      className="h-16 w-24 object-cover rounded-lg border border-white/20 bg-black shrink-0"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Seller 24-Hour Payout Guarantee Note */}
          {isSeller && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/45 px-3.5 py-2.5 text-[11px] font-semibold text-emerald-100 leading-relaxed">
              ✅ <strong className="text-emerald-300">Seller Note:</strong> Jaise hi Buyer order
              receive kar ke Confirm / Done karega, aapki net payment ({sellerNetPct}%) 24 ghante ke
              andar aapke wallet mein receive ho jayegi.
            </div>
          )}

          {/* Seller Single-Write Delivery Proof Upload */}
          {canSellerDeliver && (
            <div className="rounded-xl bg-cyan-500/10 border border-cyan-400/40 p-3 space-y-2.5">
              <p className="text-xs font-extrabold text-cyan-200 flex items-center gap-1.5">
                <Upload className="w-4 h-4 text-cyan-400" />
                {deal.isPhysical
                  ? 'Step 2 (Seller): Parcel Ship Karein — Courier Tracking & Slip Upload'
                  : 'Step 2 (Seller): Submit Handover Proof (One-Time Server Timestamp)'}
              </p>
              {deal.isPhysical && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={courierName}
                    onChange={(e) => setCourierName(e.target.value)}
                    placeholder="Courier Name (TCS, Leopards, PostEx, M&P) *"
                    className="h-9 px-3 rounded-lg bg-[#020617] border border-amber-400/45 text-white outline-none focus:border-amber-400"
                  />
                  <input
                    type="text"
                    value={trackingId}
                    onChange={(e) => setTrackingId(e.target.value)}
                    placeholder="Tracking ID / CN Number *"
                    className="h-9 px-3 rounded-lg bg-[#020617] border border-amber-400/45 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
              )}
              <input
                type="text"
                value={deliveryNote}
                onChange={(e) => setDeliveryNote(e.target.value)}
                placeholder={
                  deal.isPhysical
                    ? 'Parcel packing / dispatch note (e.g. Dispatched today from Lahore)...'
                    : 'Delivery details / handover confirmation note...'
                }
                className="w-full h-9 px-3 rounded-lg bg-[#020617] border border-[#334155] text-white outline-none focus:border-cyan-400"
              />
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex-1 min-w-[180px] h-9 rounded-lg bg-[#1E293B] border border-[#334155] hover:border-cyan-400/60 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-cyan-400" />
                  {deliveryFileName ||
                    (deal.isPhysical ? 'Attach Courier Slip Photo *' : 'Attach Handover Screenshot *')}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const url = await fileToCompressedDataUrl(f);
                      setDeliveryProof(url);
                      setDeliveryFileName(f.name);
                    }}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  disabled={uploadingDelivery}
                  onClick={() => void handleUploadDelivery()}
                  className="h-9 px-4 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-[#020617] font-extrabold cursor-pointer"
                >
                  {uploadingDelivery
                    ? 'Submitting...'
                    : deal.isPhysical
                      ? '📦 Mark as Shipped / Delivered'
                      : 'Mark as Delivered (Submit Handover Proof)'}
                </button>
              </div>
            </div>
          )}

          {isSeller && hasDeliveredTimestamp && deal.status === 'DELIVERED' && (
            <div className="rounded-xl bg-purple-500/10 border border-purple-400/40 px-3 py-2.5 text-[11px] font-semibold text-purple-200 flex items-center justify-between gap-2">
              <span>
                Handover proof submitted &amp; server-locked at{' '}
                <strong className="font-mono text-white">
                  {formatDealTimestamp(deliveredMs)}
                </strong>
                . Waiting for Buyer to inspect &amp; click Approve &amp; Done.
              </span>
              {canDispute && (
                <button
                  type="button"
                  onClick={() => setShowDisputeBox(true)}
                  className="shrink-0 px-2.5 py-1.5 rounded-lg bg-red-500/20 border border-red-400/50 text-red-200 font-extrabold text-[10px] cursor-pointer"
                >
                  Raise Appeal
                </button>
              )}
            </div>
          )}

          {/* Buyer Mandatory Warning, Confirmation Checkbox, Approve & Appeal Controls */}
          {canBuyerRelease && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/45 p-3.5 space-y-3">
              <p className="text-xs font-extrabold text-emerald-200 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                Step 3 (Buyer Only): Verify Delivery &amp; Release Payment
              </p>

              {/* Prominent Amber/Red Mandatory Warning Card */}
              <div className="rounded-xl bg-gradient-to-r from-amber-500/20 via-red-500/15 to-amber-500/15 border border-amber-400/60 p-3 text-[11px] text-amber-100 leading-relaxed font-semibold">
                ⚠️ <strong className="text-amber-300">Important Warning:</strong> Confirm/Done karne
                se pehle apne channel, account, ya item ki achi tarah tasalli kar lein (password,
                recovery email, admin access sab check kar lein). Ek baar Approve / Done karne ke
                baad payment Seller ko transfer ho jayegi aur kisi surat return/refund nahi ho sakti!
              </div>

              {/* Mandatory Confirmation Checkbox */}
              <label className="flex items-start gap-2.5 rounded-lg bg-[#020617]/80 border border-white/10 p-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={buyerVerifiedChecked}
                  onChange={(e) => {
                    setBuyerVerifiedChecked(e.target.checked);
                    if (!e.target.checked) setConfirmRelease(false);
                  }}
                  className="mt-0.5 w-4 h-4 accent-emerald-400 shrink-0 cursor-pointer"
                />
                <span className="text-[11px] font-bold text-slate-100 leading-snug">
                  Maine item/channel ki mukammal tasalli kar li hai aur main payment release karne
                  par razamand hoon
                </span>
              </label>

              {!confirmRelease ? (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <button
                    type="button"
                    disabled={!buyerVerifiedChecked}
                    onClick={() => setConfirmRelease(true)}
                    className="flex-1 h-10 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-[#1E293B] disabled:text-slate-500 disabled:cursor-not-allowed text-[#020617] font-extrabold text-xs cursor-pointer transition"
                  >
                    Approve &amp; Done (Confirm Delivery)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDisputeBox(true)}
                    className="h-10 px-4 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-400/55 text-red-200 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition shrink-0"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                    Raise Appeal / Report Problem
                  </button>
                </div>
              ) : (
                <div className="space-y-2 bg-[#020617] border border-emerald-400/40 rounded-lg p-2.5">
                  <p className="text-[11px] text-amber-200 font-semibold">
                    Final confirmation: Release {formatPkr(deal.sellerNetPayoutPKR)} to Seller? This
                    action is permanent and non-refundable.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmRelease(false)}
                      className="h-9 px-3 rounded-lg border border-[#334155] text-slate-300 font-bold cursor-pointer"
                    >
                      Go Back
                    </button>
                    <button
                      type="button"
                      disabled={releasing || !buyerVerifiedChecked}
                      onClick={() => void handleApproveRelease()}
                      className="flex-1 h-9 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#020617] font-extrabold cursor-pointer"
                    >
                      {releasing ? 'Releasing Funds...' : 'Yes, Approve & Release Now'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Real-Time Deal Room Chat */}
          <div className="rounded-xl bg-[#020617] border border-[#334155] flex flex-col overflow-hidden">
            <div className="px-3 py-2 border-b border-[#334155] flex items-center justify-between">
              <span className="text-[11px] font-extrabold text-white flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                Live Deal Room Chat (Buyer • Seller • Admin)
              </span>
              {canDispute && (
                <button
                  type="button"
                  onClick={() => setShowDisputeBox((v) => !v)}
                  className="text-[10px] font-extrabold text-red-300 hover:text-red-200 px-2 py-1 rounded-md bg-red-500/15 border border-red-400/40 cursor-pointer inline-flex items-center gap-1"
                >
                  <ShieldAlert className="w-3 h-3" /> Raise Appeal / Report
                </button>
              )}
            </div>

            {showDisputeBox && (
              <div className="p-3 bg-red-950/60 border-b border-red-400/45 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold text-red-200 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                    Raise Appeal / Report Problem — Freezes Funds for Admin Review
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowDisputeBox(false)}
                    className="text-red-300/80 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  placeholder="Masla / scam attempt ki tafseel likhein (e.g. wrong password, access removed, delayed delivery)..."
                  className="w-full p-2.5 rounded-lg bg-[#020617] border border-red-400/50 text-white text-xs outline-none resize-none"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex-1 min-w-[170px] h-9 px-3 rounded-lg bg-[#1E293B] border border-red-400/40 hover:border-red-300 text-red-100 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5 text-red-300" />
                    {appealFileName || 'Attach Proof Screenshot (Optional)'}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const url = await fileToCompressedDataUrl(f);
                        setAppealProof(url);
                        setAppealFileName(f.name);
                      }}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={raisingDispute || disputeReason.trim().length < 6}
                    onClick={() => void handleRaiseDispute()}
                    className="h-9 px-4 rounded-lg bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white font-extrabold text-xs cursor-pointer"
                  >
                    {raisingDispute ? 'Freezing...' : 'Submit Appeal & Freeze Funds'}
                  </button>
                </div>
              </div>
            )}

            <div className="h-52 overflow-y-auto p-3 space-y-2">
              {messages.map((m) => {
                const isSystem = m.senderRole === 'system';
                const isMine = m.senderUid === currentUid && !isSystem;
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${
                      isSystem ? 'items-center' : isMine ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-xl px-3 py-2 text-[11px] space-y-1 ${
                        isSystem
                          ? 'bg-amber-400/10 border border-amber-400/30 text-amber-100 text-center'
                          : isMine
                            ? 'bg-emerald-500/20 border border-emerald-400/40 text-white'
                            : 'bg-[#1E293B] border border-[#334155] text-slate-100'
                      }`}
                    >
                      {!isSystem && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[9px] font-extrabold uppercase text-emerald-300">
                            {m.senderName} ({m.senderRole})
                          </span>
                          <RoleBadgePill
                            short
                            badge={
                              isMine && currentUserRoleBadge
                                ? currentUserRoleBadge
                                : m.senderRole === 'admin'
                                  ? computeUserRoleBadge({
                                      role: 'admin',
                                      email: m.senderEmail,
                                      ownerEmails,
                                    })
                                  : m.senderRole === 'buyer'
                                    ? buyerRoleBadge
                                    : m.senderRole === 'seller'
                                      ? sellerRoleBadge
                                      : computeUserRoleBadge({})
                            }
                          />
                        </div>
                      )}
                      <p className="leading-relaxed whitespace-pre-wrap break-words">{m.text}</p>
                      {m.attachmentUrl && (
                        <img
                          src={m.attachmentUrl}
                          alt="Proof attachment"
                          className="mt-1.5 max-h-40 rounded-lg border border-white/15 object-contain bg-black"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
              <div ref={chatEndRef} />
            </div>

            {chatAttachment && (
              <div className="px-3 py-1.5 border-t border-[#334155] bg-[#0B1221] flex items-center justify-between gap-2 text-[10px]">
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-bold truncate">
                  <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                  Photo ready: {chatAttachmentName || 'image'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setChatAttachment('');
                    setChatAttachmentName('');
                  }}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="p-2 border-t border-[#334155] flex items-center gap-2">
              <label
                className="h-9 w-9 rounded-lg bg-[#1E293B] border border-[#334155] hover:border-emerald-400 text-emerald-300 flex items-center justify-center cursor-pointer shrink-0"
                title="Attach photo proof"
              >
                <ImagePlus className="w-4 h-4" />
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      const url = await fileToCompressedDataUrl(f);
                      setChatAttachment(url);
                      setChatAttachmentName(f.name);
                    } catch (err) {
                      setActionError(err instanceof Error ? err.message : 'Photo load nahi ho saki.');
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
              <input
                type="text"
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendChat();
                  }
                }}
                placeholder="Write message or attach photo proof..."
                className="flex-1 h-9 px-3 rounded-lg bg-[#0F172A] border border-[#334155] text-white text-xs outline-none focus:border-emerald-400"
              />
              <button
                type="button"
                disabled={sendingChat || (!chatText.trim() && !chatAttachment)}
                onClick={() => void handleSendChat()}
                className="h-9 px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#020617] font-extrabold inline-flex items-center gap-1 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 5-Star Seller Review Composer on Completed Deal */}
          {deal.status === 'COMPLETED' && isBuyer && (
            <SellerReviewComposer
              deal={deal}
              existingReview={existingReview}
              buyerName={currentUserName}
              buyerEmail={currentUserEmail}
              onSubmitted={() => onNotify('Shukriya! Aapka Seller Review submit ho gaya hai.')}
            />
          )}

          {actionError && (
            <div className="rounded-xl bg-red-950/90 border border-red-400 p-2.5 text-red-100 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default EscrowMarketplaceScreen;
