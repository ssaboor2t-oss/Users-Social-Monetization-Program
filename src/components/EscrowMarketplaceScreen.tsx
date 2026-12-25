import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeExternalUrl } from '../utils/videoLinks';
import {
  AlertTriangle,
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
  Minus,
  Package,
  Phone,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Star,
  Trash2,
  Truck,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppNotification,
  calculateEscrowBreakdown,
  calculateGoldenCardDiscount,
  DEFAULT_GOLDEN_CARD_CONFIG,
  ESCROW_CATEGORY_META,
  ESCROW_DELIVERY_TIME_OPTIONS,
  EscrowCategory,
  EscrowChatMessage,
  EscrowDeal,
  EscrowDealStatus,
  EscrowPaymentSource,
  formatEscrowDeliveryTimeLabel,
  GoldenCardConfig,
  GoldenCardStatus,
  ListingInquiry,
  ListingInquiryMessage,
  LOCKED_OFFICIAL_GATEWAYS,
  MarketplaceListing,
  OfficialGateway,
  SellerReview,
  UserPresenceInfo,
} from '../types/models';
import { auth } from '../firebase';
import { detectEscrowCategoryFromContent } from '../utils/autoCategory';
import {
  approveAndReleaseEscrowDeal,
  claimSellerUidOnDeal,
  clearDealChatForUser,
  clearInquiryChatForUser,
  createEscrowDeal,
  createMarketplaceListing,
  createSellerEscrowRequest,
  deleteMarketplaceListing,
  fetchMissingUserPresence,
  getListingInquiryId,
  getUidTimestampFromMap,
  isInquiryParticipantForUser,
  markAllNotificationsRead,
  markDealNotificationsRead,
  markInquiryReadInFirestore,
  markNotificationRead,
  observeAllSellerReviews,
  observeEscrowDealMessages,
  observeEscrowPresenceMap,
  observeListingInquiryMessages,
  observeMarketplaceListings,
  observeUserEscrowDeals,
  observeUserListingInquiries,
  observeUserNotifications,
  parseCounterpartyIdentifier,
  payAwaitingEscrowDeal,
  raiseEscrowDispute,
  sendEscrowChatMessage,
  sendListingInquiryMessage,
  submitEscrowDeliveryProof,
  submitSellerReview,
  updateEscrowPresenceHeartbeat,
  updateMarketplaceListingStock,
} from '../services/escrowService';
import { fileToCompressedDataUrl, formatPkr } from '../utils/crypto';
import { RomanUrduGuideCard } from './RomanUrduGuideCard';
import { computeUserRoleBadge, type UserRoleBadgeInfo } from '../utils/userRoleBadge';
import { openExternalCampaignUrl } from '../utils/externalLinks';
import { triggerRealtimeAlert } from '../utils/notificationSound';
import { clearSessionDraft, loadSessionDraft, saveSessionDraft } from '../utils/draftPersistence';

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
  goldenCardStatus?: GoldenCardStatus | null;
  goldenCardConfig?: GoldenCardConfig;
  currentUserRoleBadge?: UserRoleBadgeInfo;
  sharedListings?: MarketplaceListing[];
  sharedDeals?: EscrowDeal[];
  sharedInquiries?: ListingInquiry[];
  sharedNotifications?: AppNotification[];
  seenInquiryAtMap?: Record<string, number>;
  clearedInquiryAtMap?: Record<string, number>;
  onMarkInquirySeen?: (inquiryId: string, upToMillis?: number) => void;
  onClearInquiryChat?: (inquiryId: string, upToMillis?: number) => void;
  onMarkDealNotificationsSeen?: (dealId: string) => void;
  onNotify: (msg: string) => void;
}

const ESCROW_UI_STATE_KEY = 'boss_escrow_ui_state_v1';

interface EscrowPersistedUiState {
  subTab: MarketplaceSubTab;
  showCreateListing: boolean;
  showDirectDeal: boolean;
  buyingListingId: string | null;
  payingAwaitingDealId: string | null;
  activeDealId: string | null;
  activeInquiryListingId: string | null;
  activeInquiryId: string | null;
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

function getEscrowCategoryPlaceholders(
  category: Exclude<EscrowCategory, EscrowCategory.ALL>,
  isPhysical: boolean
): {
  title: string;
  specs: string;
  description: string;
  terms: string;
} {
  switch (category) {
    case EscrowCategory.MOBILE_ELECTRONICS:
      return {
        title: 'e.g. iPhone 13 Pro 128GB / Apple Watch / Laptop',
        specs: 'e.g. PTA approved, 88% battery, original box & charger',
        description: 'Mobile/device condition, warranty, PTA status, box/accessories aur courier details likhein...',
        terms: 'Original condition check video before dispatch, TCS/Leopards courier with tracking slip...',
      };
    case EscrowCategory.FASHION_SHOES:
      return {
        title: 'e.g. Original Branded Sneakers / Jacket Size L',
        specs: 'e.g. Size 42, brand new with tags & receipt',
        description: 'Size, color, fabric/material aur parcel dispatch ki tafseel likhein...',
        terms: 'Exact size & color parcel dispatch via TCS/Leopards with packing proof...',
      };
    case EscrowCategory.HOME_ACCESSORIES:
      return {
        title: 'e.g. Ring Light / Studio Mic / Home Gadget',
        specs: 'e.g. Box packed, 7-day check warranty',
        description: 'Item specifications, weight, packaging aur courier delivery details likhein...',
        terms: 'Safe bubble-wrapped parcel dispatch with tracking ID & courier receipt...',
      };
    case EscrowCategory.PHYSICAL_CUSTOM:
      return {
        title: 'e.g. DSLR Camera / Watch / Physical Product',
        specs: 'e.g. Mint condition, complete accessories included',
        description: 'Physical saman ki complete condition, city aur courier delivery tafseel likhein...',
        terms: 'Courier tracking ID + slip photo upload hogi before buyer confirmation...',
      };
    case EscrowCategory.YOUTUBE_CHANNEL:
      return {
        title: 'e.g. Monetized Tech YouTube Channel (12K Subs)',
        specs: 'e.g. 12K subs, 0 strikes, AdSense clean',
        description: 'Channel niche, monthly revenue, AdSense status aur primary owner transfer details likhein...',
        terms: 'Full Primary Owner transfer + recovery email & 2FA handover verified before Approve & Done...',
      };
    case EscrowCategory.WHATSAPP_CHANNEL:
      return {
        title: 'e.g. Active WhatsApp Channel (25K Followers)',
        specs: 'e.g. Daily organic reach, zero warnings',
        description: 'Channel niche, audience country, daily views aur admin transfer tafseel likhein...',
        terms: 'Buyer ko Admin transfer kar ke previous admin remove hone ke baad Approve & Done...',
      };
    case EscrowCategory.SOCIAL_ACCOUNT:
      return {
        title: 'e.g. Monetized TikTok / Instagram / FB Page',
        specs: 'e.g. 50K real followers, OGE included',
        description: 'Account niche, engagement stats, original email (OGE) aur transfer method likhein...',
        terms: 'Full login, OGE / recovery email & password handover without issues...',
      };
    case EscrowCategory.WEBSITE_APP_DOMAIN:
      return {
        title: 'e.g. AdSense Approved Website + Domain (.com)',
        specs: 'e.g. 15K monthly traffic, WordPress + Domain push',
        description: 'Domain registrar, hosting stack, traffic stats aur source code transfer details likhein...',
        terms: 'Domain Auth/EPP code transfer + admin panel & source files delivery verified...',
      };
    case EscrowCategory.GAMING_ID:
      return {
        title: 'e.g. PUBG Conquerer Account / Free Fire Max ID',
        specs: 'e.g. Level 78, Mythic skins, clean bind',
        description: 'Account skins, rank, linked social/recovery bindings aur handover steps likhein...',
        terms: 'Full recovery/email unbind & Buyer device bind complete hone par release...',
      };
    case EscrowCategory.DIGITAL_PRODUCT:
    case EscrowCategory.OTHER_CUSTOM:
    default:
      return isPhysical
        ? {
            title: 'e.g. Branded Watch / Phone / Physical Parcel',
            specs: 'e.g. Box packed, original receipt included',
            description: 'Physical saman ki complete details aur courier shipping terms likhein...',
            terms: 'Parcel dispatch via trusted courier + tracking slip proof required...',
          }
        : {
            title: 'e.g. Digital Service / Software / Online Account',
            specs: 'e.g. Instant online delivery, full access',
            description: 'Digital item ya online service ki complete tafseel aur delivery steps likhein...',
            terms: 'Specify exact online handover conditions, credentials, and verification steps...',
          };
  }
}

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

const PRESENCE_ONLINE_WINDOW_MS = 420_000; // 7-minute tolerance aligned with 3m visibility/focus-aware heartbeat & Admin lastSeen

const PresencePill: React.FC<{ info?: UserPresenceInfo; compact?: boolean }> = ({ info, compact }) => {
  const isOnlineNow = Boolean(
    info &&
      info.isOnline &&
      info.lastSeenAtMillis > 0 &&
      Date.now() - info.lastSeenAtMillis <= PRESENCE_ONLINE_WINDOW_MS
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
    case 'AWAITING_BUYER_PAYMENT':
      return {
        label: 'Awaiting Buyer Payment',
        cls: 'bg-amber-500/20 text-amber-200 border-amber-400/55',
      };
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

export const EscrowMarketplaceScreen: React.FC<EscrowMarketplaceScreenProps> = React.memo(({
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
  goldenCardStatus = null,
  goldenCardConfig = DEFAULT_GOLDEN_CARD_CONFIG,
  currentUserRoleBadge,
  sharedListings,
  sharedDeals,
  sharedInquiries,
  sharedNotifications,
  seenInquiryAtMap,
  clearedInquiryAtMap,
  onMarkInquirySeen,
  onClearInquiryChat,
  onMarkDealNotificationsSeen,
  onNotify,
}) => {
  const activeGateways = gateways && gateways.length > 0 ? gateways : LOCKED_OFFICIAL_GATEWAYS;
  const cleanEmail = (currentUserEmail || '').trim().toLowerCase();
  const authUid = auth.currentUser?.uid || '';
  const initialUiState = useMemo(() => loadSessionDraft<EscrowPersistedUiState>(ESCROW_UI_STATE_KEY), []);

  const [subTab, setSubTab] = useState<MarketplaceSubTab>(() => initialUiState?.subTab || 'BROWSE');
  const [typeFilter, setTypeFilter] = useState<ItemTypeFilter>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<EscrowCategory>(EscrowCategory.ALL);
  const [searchQuery, setSearchQuery] = useState('');

  const [localListings, setLocalListings] = useState<MarketplaceListing[]>([]);
  const [localDeals, setLocalDeals] = useState<EscrowDeal[]>([]);
  const [localInquiries, setLocalInquiries] = useState<ListingInquiry[]>([]);
  const [reviews, setReviews] = useState<SellerReview[]>([]);
  const [localNotifications, setLocalNotifications] = useState<AppNotification[]>([]);
  const [streamPresenceMap, setStreamPresenceMap] = useState<Record<string, UserPresenceInfo>>({});
  const [extraPresenceMap, setExtraPresenceMap] = useState<Record<string, UserPresenceInfo>>({});
  const [expandedListingReviews, setExpandedListingReviews] = useState<Record<string, boolean>>({});
  const [dismissedNotifIds, setDismissedNotifIds] = useState<Record<string, boolean>>({});
  const [localSeenInqMap, setLocalSeenInqMap] = useState<Record<string, number>>({});
  const [localClearedInqMap, setLocalClearedInqMap] = useState<Record<string, number>>({});
  const [confirmClearInqCardId, setConfirmClearInqCardId] = useState<string | null>(null);

  const [showCreateListing, setShowCreateListing] = useState<boolean>(
    () => Boolean(initialUiState?.showCreateListing)
  );
  const [showDirectDeal, setShowDirectDeal] = useState<boolean>(
    () => Boolean(initialUiState?.showDirectDeal)
  );
  const [buyingListing, setBuyingListing] = useState<MarketplaceListing | null>(null);
  const [payingAwaitingDeal, setPayingAwaitingDeal] = useState<EscrowDeal | null>(null);
  const [activeDealId, setActiveDealId] = useState<string | null>(
    () => initialUiState?.activeDealId || null
  );
  const [activeInquiryTarget, setActiveInquiryTarget] = useState<{
    listing?: MarketplaceListing;
    inquiry?: ListingInquiry;
  } | null>(null);

  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>({});
  const [updatingStockId, setUpdatingStockId] = useState<string | null>(null);
  const [confirmDeleteListingId, setConfirmDeleteListingId] = useState<string | null>(null);
  const [deletingListingId, setDeletingListingId] = useState<string | null>(null);

  const prevUnreadCountRef = useRef<number | null>(null);
  const restoredTargetsDoneRef = useRef<{
    buying: boolean;
    paying: boolean;
    inquiry: boolean;
  }>({ buying: false, paying: false, inquiry: false });

  const hasSharedListings = sharedListings !== undefined;
  const hasSharedDeals = sharedDeals !== undefined;
  const hasSharedInquiries = sharedInquiries !== undefined;
  const hasSharedNotifications = sharedNotifications !== undefined;

  useEffect(() => {
    const unsubListings = !hasSharedListings
      ? observeMarketplaceListings(isFirebaseUser ? currentUid : null, setLocalListings)
      : () => {};
    const unsubDeals = !hasSharedDeals
      ? observeUserEscrowDeals(isFirebaseUser ? currentUid : null, cleanEmail, setLocalDeals)
      : () => {};
    const unsubInquiries = !hasSharedInquiries
      ? observeUserListingInquiries(
          isFirebaseUser ? currentUid : null,
          cleanEmail,
          setLocalInquiries,
          { includeAllForAdmin: isOwner || isAdmin }
        )
      : () => {};
    const unsubReviews = isFirebaseUser
      ? observeAllSellerReviews(setReviews)
      : () => {};
    const unsubNotifs = !hasSharedNotifications
      ? observeUserNotifications(isFirebaseUser ? currentUid : null, cleanEmail, setLocalNotifications)
      : () => {};
    const unsubPresence = isFirebaseUser
      ? observeEscrowPresenceMap(setStreamPresenceMap)
      : () => {};
    if (isFirebaseUser) {
      void updateEscrowPresenceHeartbeat(true, currentUid);
    }
    return () => {
      unsubListings();
      unsubDeals();
      unsubInquiries();
      unsubReviews();
      unsubNotifs();
      unsubPresence();
    };
  }, [
    currentUid,
    cleanEmail,
    isFirebaseUser,
    isOwner,
    isAdmin,
    hasSharedListings,
    hasSharedDeals,
    hasSharedInquiries,
    hasSharedNotifications,
  ]);

  const listings = sharedListings ?? localListings;
  const deals = sharedDeals ?? localDeals;
  const inquiries = sharedInquiries ?? localInquiries;
  const notifications = sharedNotifications ?? localNotifications;

  useEffect(() => {
    if (!isFirebaseUser) return;
    const candidateUids = new Set<string>();
    listings.forEach((l) => {
      if (l.sellerUid) candidateUids.add(l.sellerUid);
    });
    deals.forEach((d) => {
      if (d.buyerUid) candidateUids.add(d.buyerUid);
      if (d.sellerUid) candidateUids.add(d.sellerUid);
    });
    inquiries.forEach((q) => {
      if (q.buyerUid) candidateUids.add(q.buyerUid);
      if (q.sellerUid) candidateUids.add(q.sellerUid);
    });
    const missing = Array.from(candidateUids).filter(
      (id) => !streamPresenceMap[id] && !extraPresenceMap[id]
    );
    if (missing.length === 0) return;
    let cancelled = false;
    void fetchMissingUserPresence(missing).then((fetched) => {
      if (cancelled || Object.keys(fetched).length === 0) return;
      setExtraPresenceMap((prev) => ({ ...prev, ...fetched }));
    });
    return () => {
      cancelled = true;
    };
  }, [isFirebaseUser, listings, deals, inquiries, streamPresenceMap, extraPresenceMap]);

  const presenceMap = useMemo(() => {
    const combined: Record<string, UserPresenceInfo> = {
      ...extraPresenceMap,
      ...streamPresenceMap,
    };
    const authUid = auth.currentUser?.uid;
    if (isFirebaseUser && authUid) {
      const ownInfo = combined[authUid] || combined[currentUid];
      if (ownInfo && currentUid && currentUid !== authUid && !combined[currentUid]) {
        combined[currentUid] = { ...ownInfo, uid: currentUid };
      }
      if (!ownInfo && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
        combined[authUid] = { uid: authUid, isOnline: true, lastSeenAtMillis: Date.now() };
        if (currentUid && currentUid !== authUid) {
          combined[currentUid] = { uid: currentUid, isOnline: true, lastSeenAtMillis: Date.now() };
        }
      }
    }
    return combined;
  }, [extraPresenceMap, streamPresenceMap, isFirebaseUser, currentUid]);

  // Restore open listing/deal/inquiry modal after Android WebView / tab activity resume
  useEffect(() => {
    if (!restoredTargetsDoneRef.current.buying && initialUiState?.buyingListingId && listings.length > 0) {
      const match = listings.find((l) => l.id === initialUiState.buyingListingId);
      if (match) setBuyingListing(match);
      restoredTargetsDoneRef.current.buying = true;
    }
    if (!restoredTargetsDoneRef.current.paying && initialUiState?.payingAwaitingDealId && deals.length > 0) {
      const match = deals.find((d) => d.id === initialUiState.payingAwaitingDealId);
      if (match) setPayingAwaitingDeal(match);
      restoredTargetsDoneRef.current.paying = true;
    }
    if (
      !restoredTargetsDoneRef.current.inquiry &&
      (initialUiState?.activeInquiryId || initialUiState?.activeInquiryListingId) &&
      (listings.length > 0 || inquiries.length > 0)
    ) {
      const matchInq = initialUiState.activeInquiryId
        ? inquiries.find((q) => q.id === initialUiState.activeInquiryId)
        : undefined;
      const targetListingId = initialUiState.activeInquiryListingId || matchInq?.listingId;
      const matchListing = targetListingId ? listings.find((l) => l.id === targetListingId) : undefined;
      if (matchInq || matchListing) {
        setActiveInquiryTarget({ listing: matchListing, inquiry: matchInq });
        restoredTargetsDoneRef.current.inquiry = true;
      }
    }
  }, [initialUiState, listings, deals, inquiries]);

  useEffect(() => {
    saveSessionDraft<EscrowPersistedUiState>(ESCROW_UI_STATE_KEY, {
      subTab,
      showCreateListing,
      showDirectDeal,
      buyingListingId: buyingListing?.id || null,
      payingAwaitingDealId: payingAwaitingDeal?.id || null,
      activeDealId,
      activeInquiryListingId:
        activeInquiryTarget?.listing?.id || activeInquiryTarget?.inquiry?.listingId || null,
      activeInquiryId: activeInquiryTarget?.inquiry?.id || null,
    });
  }, [
    subTab,
    showCreateListing,
    showDirectDeal,
    buyingListing,
    payingAwaitingDeal,
    activeDealId,
    activeInquiryTarget,
  ]);

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.read && !dismissedNotifIds[n.id]),
    [notifications, dismissedNotifIds]
  );

  useEffect(() => {
    if (sharedNotifications !== undefined) return;
    const count = unreadNotifications.length;
    if (prevUnreadCountRef.current !== null && count > prevUnreadCountRef.current) {
      triggerRealtimeAlert('deal');
    }
    prevUnreadCountRef.current = count;
  }, [unreadNotifications.length, sharedNotifications]);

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
          const detectedForFilter =
            l.category === EscrowCategory.OTHER_CUSTOM || l.category === EscrowCategory.DIGITAL_PRODUCT
              ? detectEscrowCategoryFromContent({
                  title: l.title,
                  description: l.description,
                  previewUrl: l.previewUrl,
                })?.category
              : undefined;
          const effectiveCat = detectedForFilter || l.category;
          if (selectedCategory === EscrowCategory.FASHION_SHOES) {
            if (effectiveCat !== EscrowCategory.FASHION_SHOES && effectiveCat !== EscrowCategory.HOME_ACCESSORIES) {
              return false;
            }
          } else if (selectedCategory === EscrowCategory.OTHER_CUSTOM) {
            if (
              effectiveCat !== EscrowCategory.OTHER_CUSTOM &&
              effectiveCat !== EscrowCategory.PHYSICAL_CUSTOM &&
              effectiveCat !== EscrowCategory.DIGITAL_PRODUCT
            ) {
              return false;
            }
          } else if (effectiveCat !== selectedCategory) {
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
        ['AWAITING_BUYER_PAYMENT', 'PAYMENT_VERIFYING', 'ESCROW_HELD', 'DELIVERED', 'DISPUTED'].includes(
          d.status
        )
      ).length,
    [deals]
  );

  const lockedDealListingIds = useMemo(() => {
    const lockedStatuses: EscrowDealStatus[] = [
      'PAYMENT_VERIFYING',
      'ESCROW_HELD',
      'DELIVERED',
      'DISPUTED',
    ];
    const set = new Set<string>();
    deals.forEach((d) => {
      if (d.listingId && lockedStatuses.includes(d.status)) {
        set.add(d.listingId);
      }
    });
    return set;
  }, [deals]);

  const handleMarkInqSeen = (inquiryId: string, upToMillis?: number) => {
    const ts = Math.max(Date.now(), upToMillis || 0) + 1000;
    setLocalSeenInqMap((prev) => ((prev[inquiryId] || 0) >= ts ? prev : { ...prev, [inquiryId]: ts }));
    if (onMarkInquirySeen) {
      onMarkInquirySeen(inquiryId, upToMillis);
    } else {
      void markInquiryReadInFirestore(inquiryId, ts);
    }
  };

  const handleClearInqChat = (inquiryId: string, upToMillis?: number) => {
    const ts = Math.max(Date.now(), upToMillis || 0) + 1;
    setLocalClearedInqMap((prev) => ((prev[inquiryId] || 0) >= ts ? prev : { ...prev, [inquiryId]: ts }));
    setLocalSeenInqMap((prev) => ((prev[inquiryId] || 0) >= ts ? prev : { ...prev, [inquiryId]: ts }));
    if (onClearInquiryChat) {
      onClearInquiryChat(inquiryId, upToMillis);
    } else {
      void clearInquiryChatForUser(inquiryId, ts);
    }
  };

  const getEffectiveClearedInqMs = useCallback(
    (inq: ListingInquiry): number =>
      Math.max(
        clearedInquiryAtMap?.[inq.id] || 0,
        localClearedInqMap[inq.id] || 0,
        getUidTimestampFromMap(inq.clearedAtByUid, currentUid, authUid)
      ),
    [clearedInquiryAtMap, localClearedInqMap, currentUid, authUid]
  );

  const getEffectiveSeenInqMs = useCallback(
    (inq: ListingInquiry): number =>
      Math.max(
        seenInquiryAtMap?.[inq.id] || 0,
        localSeenInqMap[inq.id] || 0,
        getUidTimestampFromMap(inq.readAtByUid, currentUid, authUid),
        getEffectiveClearedInqMs(inq)
      ),
    [seenInquiryAtMap, localSeenInqMap, currentUid, authUid, getEffectiveClearedInqMs]
  );

  // Admin always keeps full thread visibility; buyers/sellers hide threads cleared on their own side until a newer reply arrives
  const visibleInquiries = useMemo(() => {
    if (isOwner || isAdmin) return inquiries;
    return inquiries.filter((inq) => inq.lastMessageAtMillis > getEffectiveClearedInqMs(inq));
  }, [inquiries, isOwner, isAdmin, getEffectiveClearedInqMs]);

  const inquiriesByListingId = useMemo(() => {
    const map: Record<string, ListingInquiry[]> = {};
    visibleInquiries.forEach((inq) => {
      if (!map[inq.listingId]) map[inq.listingId] = [];
      map[inq.listingId].push(inq);
    });
    return map;
  }, [visibleInquiries]);

  const sellerInquiriesCount = useMemo(
    () =>
      visibleInquiries.filter(
        (inq) =>
          inq.sellerUid === currentUid ||
          (Boolean(authUid) && inq.sellerUid === authUid) ||
          (cleanEmail.length > 0 && inq.sellerEmail.toLowerCase() === cleanEmail)
      ).length,
    [visibleInquiries, currentUid, authUid, cleanEmail]
  );

  const unreadInquiryIds = useMemo(() => {
    const set = new Set<string>();
    visibleInquiries.forEach((inq) => {
      if (!isInquiryParticipantForUser(inq, currentUid, cleanEmail, authUid)) return;
      if (!inq.lastSenderUid) return;
      if (inq.lastSenderUid === currentUid || (authUid && inq.lastSenderUid === authUid)) return;
      if (inq.lastMessageAtMillis > getEffectiveSeenInqMs(inq)) {
        set.add(inq.id);
      }
    });
    return set;
  }, [visibleInquiries, getEffectiveSeenInqMs, currentUid, authUid, cleanEmail]);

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

  const handleUpdateListingStock = async (listing: MarketplaceListing, targetStock: number) => {
    if (!ensureCloudReady()) return;
    setUpdatingStockId(listing.id);
    try {
      await updateMarketplaceListingStock(listing.id, targetStock);
      setStockDrafts((prev) => ({ ...prev, [listing.id]: String(Math.max(0, Math.round(targetStock))) }));
      onNotify(
        targetStock > 0
          ? `"${listing.title}" ka stock update ho gaya (In Stock: ${Math.round(targetStock)})!`
          : `"${listing.title}" ko Out of Stock (0) mark kar diya gaya hai.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Stock update nahi ho saka.');
    } finally {
      setUpdatingStockId(null);
    }
  };

  const handleDeleteListing = async (listing: MarketplaceListing) => {
    if (!ensureCloudReady()) return;
    setDeletingListingId(listing.id);
    try {
      await deleteMarketplaceListing(listing.id, deals);
      setConfirmDeleteListingId(null);
      onNotify(`Ad "${listing.title}" delete kar diya gaya hai.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Ad delete nahi ho saka.');
    } finally {
      setDeletingListingId(null);
    }
  };

  return (
    <div className="space-y-3">
      <RomanUrduGuideCard
        sectionTitle="Kaise Use Karein? (Guide)"
        subtitle="WhatsApp, Facebook ya TikTok ki direct deals ko 100% scam-proof banayein"
        steps={[
          {
            title: 'Cheez Bechein ya Safe Deal Lock Karein',
            detail: 'Apni cheez bechni hai to "+ Cheez Bechein (Post Ad)" dabayein. Direct kisi ke sath deal karni hai to "🔒 Safe Deal Lock Karein" use karein.',
          },
          {
            title: 'Payment Safe Escrow Mein Lock',
            detail: 'Buyer ki payment Admin ke paas safe lock rehti hai jab tak item, parcel ya channel sahi tareeqay se receive aur verify na ho jaye.',
          },
          {
            title: 'Check Kar Ke Confirm Karein',
            detail: 'Item ya account mukammal check kar ke hi "Approve & Done" dabayein, warna "Raise Appeal" kar ke funds freeze karwayein.',
          },
        ]}
        tip="Hamesha Deal Room chat ke andar baat karein — kisi bhi masle par Admin chat proof dekh kar insaaf karta hai."
      />

      {/* Instant Unread Order Notification Banner */}
      {unreadNotifications.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-[11px] font-extrabold text-amber-300">
              Unread Notifications ({unreadNotifications.length})
            </span>
            <button
              type="button"
              onClick={async () => {
                await markAllNotificationsRead(currentUid, currentUserEmail);
                const dismissed: Record<string, boolean> = {};
                unreadNotifications.forEach((n) => {
                  dismissed[n.id] = true;
                });
                setDismissedNotifIds((p) => ({ ...p, ...dismissed }));
                onNotify('All notifications marked as seen / read.');
              }}
              className="text-[10px] font-extrabold px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-300 cursor-pointer"
            >
              ✓ Mark All Seen
            </button>
          </div>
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

      {/* Single Clean Anti-Scam Hero Banner */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#064E3B]/70 via-[#0B1221] to-[#020617] border border-emerald-400/35 p-4 shadow-xl space-y-3">
        <div className="pointer-events-none absolute -top-20 -right-20 w-48 h-48 rounded-full bg-emerald-400/15 blur-3xl" />
        <div className="relative space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 text-[10px] font-extrabold">
              <ShieldCheck className="w-3.5 h-3.5" />
              5% ESCROW PROTECTION • ADMIN SECURED
            </span>
          </div>
          <h2 className="text-base sm:text-lg font-black text-white leading-snug">
            100% Safe Buy &amp; Sell — Dhoka / Scam Se Bachein
          </h2>
          <div className="space-y-1.5 text-xs text-slate-200 leading-relaxed max-w-3xl">
            <p className="font-semibold text-amber-200">
              WhatsApp, Facebook, ya TikTok par kisi anjaan bande se direct deal kar ke dhoka na khayein!
            </p>
            <p>
              <strong className="text-emerald-300">• Buyer Hain?</strong> Seller ko app par free ID
              banwayein, uska Email/ID daal kar{' '}
              <strong className="text-white">🔒 Safe Deal Lock Karein</strong> — jab tak cheez sahi
              nahi milti, aapki payment Admin ke paas safe rahegi.
            </p>
            <p>
              <strong className="text-cyan-300">• Seller Hain?</strong> Agar buyer trust nahi kar raha
              to usay app par free ID banwayein — yahan deal lock hone se buyer ko 100% guarantee
              milti hai aur aapki payment bhi confirm lock ho jati hai!
            </p>
          </div>
        </div>

        {/* ONLY TWO Clear Action Buttons */}
        <div className="relative grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => {
              if (ensureCloudReady()) setShowCreateListing(true);
            }}
            className="h-11 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>+ Cheez Bechein (Post Ad)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (ensureCloudReady()) setShowDirectDeal(true);
            }}
            className="h-11 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#020617] font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition cursor-pointer"
          >
            <Lock className="w-4 h-4 shrink-0" />
            <span>🔒 Safe Deal Lock Karein</span>
          </button>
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
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-1.5 ${
              subTab === 'MY_LISTINGS'
                ? 'bg-emerald-400 text-[#020617]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            {isOwner || isAdmin ? `My Ads & Chats (${myListings.length})` : `My Ads (${myListings.length})`}
            {unreadInquiryIds.size > 0 ? (
              <span className="px-1.5 py-0.5 rounded-md bg-red-500 text-white text-[10px] font-black animate-pulse">
                💬 {unreadInquiryIds.size} NEW
              </span>
            ) : (isOwner || isAdmin ? visibleInquiries.length : sellerInquiriesCount) > 0 ? (
              <span className="px-1.5 py-0.5 rounded-md bg-cyan-400 text-[#020617] text-[10px] font-black">
                💬 {isOwner || isAdmin ? visibleInquiries.length : sellerInquiriesCount}
              </span>
            ) : null}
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
                const isOutOfStock = item.stockQuantity <= 0;
                const deliveryLabel = formatEscrowDeliveryTimeLabel(
                  item.deliveryTimeHours,
                  item.deliveryTimeLabel
                );
                const itemInquiriesCount = (inquiriesByListingId[item.id] || []).length;
                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl bg-[#0B1221] border overflow-hidden flex flex-col justify-between shadow-lg transition ${
                      isOutOfStock
                        ? 'border-red-500/35 opacity-95'
                        : 'border-white/[0.09] hover:border-emerald-400/45'
                    }`}
                  >
                    <div>
                      {item.proofImageUrl && (
                        <div className="relative h-48 w-full bg-slate-950/80 border-b border-white/[0.06] flex items-center justify-center p-2 overflow-hidden">
                          <img
                            src={item.proofImageUrl}
                            alt={item.title}
                            className={`max-h-full max-w-full w-auto h-auto object-contain drop-shadow-md ${
                              isOutOfStock ? 'grayscale opacity-75' : ''
                            }`}
                          />
                          <span
                            className="absolute top-2.5 left-2.5 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md backdrop-blur-md border border-white/15"
                            style={{ backgroundColor: `${catMeta.color}CC`, color: '#020617' }}
                          >
                            {catMeta.shortLabel}
                          </span>
                          <span
                            className={`absolute top-2.5 right-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md border inline-flex items-center gap-1 ${
                              isOutOfStock
                                ? 'bg-red-950/95 text-red-300 border-red-400/60'
                                : 'bg-emerald-950/90 text-emerald-300 border-emerald-400/45'
                            }`}
                          >
                            {isOutOfStock ? (
                              <>Out of Stock</>
                            ) : (
                              <>
                                <Package className="w-3 h-3" /> In Stock: {item.stockQuantity}
                              </>
                            )}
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
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                              isOutOfStock
                                ? 'bg-red-500/15 text-red-300 border-red-400/45'
                                : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40'
                            }`}
                          >
                            <Package className="w-3 h-3" />
                            {isOutOfStock ? 'Out of Stock' : `In Stock: ${item.stockQuantity}`}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-cyan-200">
                            <Clock className="w-3 h-3 text-cyan-400" />
                            {deliveryLabel}
                          </span>
                        </div>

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
                        {item.previewUrl && normalizeExternalUrl(item.previewUrl) && (
                          <a
                            href={normalizeExternalUrl(item.previewUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              e.preventDefault();
                              void openExternalCampaignUrl(normalizeExternalUrl(item.previewUrl || ''));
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

                      {isMine ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSubTab('MY_LISTINGS')}
                            className="flex-1 h-10 rounded-xl bg-[#1E293B] hover:bg-[#283548] border border-white/10 text-slate-200 font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                          >
                            <Package className="w-3.5 h-3.5 text-emerald-400" />
                            Manage in My Ads
                            {itemInquiriesCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-cyan-400 text-[#020617] text-[9px] font-black">
                                💬 {itemInquiriesCount}
                              </span>
                            )}
                          </button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (ensureCloudReady()) {
                                setActiveInquiryTarget({ listing: item });
                              }
                            }}
                            className="h-10 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/45 text-cyan-200 font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-cyan-300" />
                            💬 Ask Seller / Chat
                          </button>
                          <button
                            type="button"
                            disabled={isOutOfStock}
                            onClick={() => {
                              if (ensureCloudReady() && !isOutOfStock) setBuyingListing(item);
                            }}
                            className="h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-red-950/70 disabled:border disabled:border-red-500/40 disabled:text-red-300 disabled:cursor-not-allowed text-[#020617] font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            {isOutOfStock ? 'Out of Stock' : '🛒 Buy Safely'}
                          </button>
                        </div>
                      )}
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
              const isSeller =
                deal.sellerUid === currentUid ||
                (cleanEmail.length > 0 && deal.sellerEmail.toLowerCase() === cleanEmail);
              const isBuyer =
                !isSeller &&
                (deal.buyerUid === currentUid ||
                  (cleanEmail.length > 0 && deal.buyerEmail.toLowerCase() === cleanEmail));
              const catMeta = ESCROW_CATEGORY_META[deal.category];
              const counterpartyUid = isBuyer ? deal.sellerUid : deal.buyerUid;
              const counterpartyLabel = isBuyer
                ? deal.sellerEmail || deal.sellerUid || deal.sellerName
                : deal.buyerEmail || deal.buyerUid || deal.buyerName;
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
                          <span className="text-slate-200 font-semibold font-mono">
                            {counterpartyLabel}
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
                                deal.status === 'COMPLETED'),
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

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="text-[10px] text-slate-400">
                          {isBuyer ? `Total (+${deal.buyerFeePct ?? 5}%)` : `Net Payout (-${deal.sellerFeePct ?? 5}%)`}
                        </p>
                        <p className="text-base font-mono font-extrabold text-emerald-400 tabular-nums">
                          {formatPkr(isBuyer ? deal.totalBuyerPaidPKR : deal.sellerNetPayoutPKR)}
                        </p>
                      </div>
                      {deal.status === 'AWAITING_BUYER_PAYMENT' && isBuyer && (
                        <button
                          type="button"
                          onClick={() => {
                            if (ensureCloudReady()) setPayingAwaitingDeal(deal);
                          }}
                          className="h-10 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#020617] font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          Pay &amp; Lock Escrow
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onMarkDealNotificationsSeen?.(deal.id);
                          setActiveDealId(deal.id);
                        }}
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

      {/* TAB 3: MY ADS & PRE-PURCHASE INQUIRIES */}
      {subTab === 'MY_LISTINGS' && (
        <div className="space-y-4">
          {/* Pre-Purchase Buyer-Seller Inquiries Inbox */}
          {visibleInquiries.length > 0 && (
            <div className="rounded-2xl bg-[#0B1221] border border-cyan-400/35 p-3 sm:p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <h3 className="text-xs sm:text-sm font-extrabold text-cyan-300 inline-flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-cyan-400 shrink-0" />
                  <span>
                    Pre-Purchase Buyer-Seller Inquiries ({visibleInquiries.length})
                  </span>
                </h3>
                <span className="text-[10px] font-semibold text-slate-400">
                  {isOwner || isAdmin
                    ? 'Admin View: Tamam Buyer-Seller chats'
                    : 'Payment lock karne se pehle sawal-jawab'}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {visibleInquiries.map((inq) => {
                  const amSeller =
                    inq.sellerUid === currentUid ||
                    (Boolean(authUid) && inq.sellerUid === authUid) ||
                    (cleanEmail.length > 0 && inq.sellerEmail.toLowerCase() === cleanEmail);
                  const amBuyer =
                    inq.buyerUid === currentUid ||
                    (Boolean(authUid) && inq.buyerUid === authUid) ||
                    (cleanEmail.length > 0 && inq.buyerEmail.toLowerCase() === cleanEmail);
                  const isAdminMonitorCard = (isOwner || isAdmin) && !amSeller && !amBuyer;
                  const liveListing = listings.find((li) => li.id === inq.listingId);
                  const isUnreadInq = unreadInquiryIds.has(inq.id);
                  const isConfirmingClear = confirmClearInqCardId === inq.id;
                  const hasClearedOnMySide = inq.lastMessageAtMillis <= getEffectiveClearedInqMs(inq);
                  return (
                    <div
                      key={inq.id}
                      className={`rounded-xl bg-[#020617] border p-3 flex items-center justify-between gap-2.5 ${
                        isUnreadInq
                          ? 'border-cyan-400/75 shadow-sm shadow-cyan-500/20'
                          : isAdminMonitorCard
                            ? 'border-purple-400/35'
                            : 'border-white/[0.08]'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.5 rounded border whitespace-nowrap ${
                              isAdminMonitorCard
                                ? 'bg-purple-500/15 text-purple-200 border-purple-400/40'
                                : amSeller
                                  ? 'bg-amber-400/15 text-amber-200 border-amber-400/40'
                                  : 'bg-cyan-400/15 text-cyan-200 border-cyan-400/40'
                            }`}
                          >
                            {isAdminMonitorCard
                              ? `${inq.buyerName} ↔ ${inq.sellerName}`
                              : amSeller
                                ? `Buyer: ${inq.buyerName}`
                                : `Seller: ${inq.sellerName}`}
                          </span>
                          {isUnreadInq && (
                            <span className="px-1.5 py-0.5 rounded bg-red-500 text-white text-[9px] font-black animate-pulse whitespace-nowrap">
                              NEW MSG
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-emerald-400 font-bold whitespace-nowrap">
                            {formatPkr(liveListing?.askingPricePKR ?? inq.listingPricePKR)}
                          </span>
                        </div>
                        <p className="text-xs font-extrabold text-white truncate">
                          {liveListing?.title || inq.listingTitle}
                        </p>
                        {inq.lastMessageText && (
                          <p className={`text-[11px] truncate ${isUnreadInq ? 'text-cyan-200 font-semibold' : 'text-slate-400'}`}>
                            {hasClearedOnMySide && (isOwner || isAdmin)
                              ? 'Cleared on your view (Admin log intact)'
                              : inq.lastMessageText}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {(amBuyer || amSeller) && !isAdminMonitorCard && (
                          isConfirmingClear ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  handleClearInqChat(inq.id, inq.lastMessageAtMillis);
                                  setConfirmClearInqCardId(null);
                                  onNotify('Chat aapki taraf se clear ho gayi (Admin record mehfooz rahega).');
                                }}
                                className="h-8 px-2 rounded-lg bg-red-500 hover:bg-red-400 text-white font-extrabold text-[10px] cursor-pointer whitespace-nowrap"
                              >
                                Clear?
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmClearInqCardId(null)}
                                className="h-8 px-1.5 rounded-lg bg-white/10 text-slate-300 text-[10px] font-bold cursor-pointer"
                                aria-label="Cancel clear chat"
                              >
                                ✕
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmClearInqCardId(inq.id)}
                              title="Clear chat on my side only"
                              className="h-9 w-8 rounded-lg bg-[#1E293B] hover:bg-red-500/20 border border-[#334155] hover:border-red-400/50 text-slate-300 hover:text-red-300 flex items-center justify-center cursor-pointer"
                              aria-label="Clear inquiry chat"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (ensureCloudReady()) {
                              if (amBuyer || amSeller) {
                                handleMarkInqSeen(inq.id, inq.lastMessageAtMillis || Date.now());
                              }
                              setActiveInquiryTarget({
                                listing: liveListing,
                                inquiry: inq,
                              });
                            }
                          }}
                          className="h-9 px-3 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#020617] font-extrabold text-[11px] shrink-0 whitespace-nowrap cursor-pointer"
                        >
                          {isAdminMonitorCard ? '👁 Monitor' : amSeller ? '💬 Reply' : '💬 Open Chat'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {myListings.length === 0 ? (
            <div className="rounded-3xl bg-[#0B1221] border border-white/[0.08] p-8 text-center space-y-2">
              <p className="text-sm font-extrabold text-white">You haven&apos;t posted any ads yet</p>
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
              const draftRaw = stockDrafts[l.id] ?? String(l.stockQuantity);
              const parsedDraft = Math.max(0, Math.min(10000, Math.round(Number(draftRaw) || 0)));
              const isOutOfStock = l.stockQuantity <= 0;
              const hasLockedDeal = lockedDealListingIds.has(l.id);
              const isConfirmingDelete = confirmDeleteListingId === l.id;
              const isUpdatingThisStock = updatingStockId === l.id;
              const isDeletingThis = deletingListingId === l.id;
              const adInquiries = inquiriesByListingId[l.id] || [];
              const deliveryLabel = formatEscrowDeliveryTimeLabel(
                l.deliveryTimeHours,
                l.deliveryTimeLabel
              );

              return (
                <div
                  key={l.id}
                  className="rounded-2xl bg-[#0B1221] border border-white/[0.08] p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${stCls}`}>
                          {l.status === 'PENDING_REVIEW' ? 'Pending Admin Approval' : l.status}
                        </span>
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border inline-flex items-center gap-1 ${
                            isOutOfStock
                              ? 'bg-red-500/15 text-red-300 border-red-400/45'
                              : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/45'
                          }`}
                        >
                          <Package className="w-3 h-3" />
                          {isOutOfStock ? 'Out of Stock (0)' : `In Stock: ${l.stockQuantity}`}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-cyan-200 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-cyan-400" />
                          {deliveryLabel}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {ESCROW_CATEGORY_META[l.category].label}
                        </span>
                      </div>
                      <h4 className="text-sm font-extrabold text-white truncate">{l.title}</h4>
                      <p className="text-[11px] text-slate-400">
                        Asking: <strong className="text-white">{formatPkr(l.askingPricePKR)}</strong> | {sellerFeePct}%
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

                  {/* Seller Stock Update & Delete Controls */}
                  <div className="pt-2.5 border-t border-white/[0.07] flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold text-slate-300">Stock Quantity:</span>
                      <div className="inline-flex items-center rounded-xl bg-[#020617] border border-[#334155] overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setStockDrafts((p) => ({
                              ...p,
                              [l.id]: String(Math.max(0, parsedDraft - 1)),
                            }))
                          }
                          className="h-9 w-8 flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                          aria-label="Decrease stock"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={10000}
                          value={draftRaw}
                          onChange={(e) =>
                            setStockDrafts((p) => ({ ...p, [l.id]: e.target.value }))
                          }
                          className="w-16 h-9 bg-transparent text-center text-xs font-mono font-extrabold text-white outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setStockDrafts((p) => ({
                              ...p,
                              [l.id]: String(Math.min(10000, parsedDraft + 1)),
                            }))
                          }
                          className="h-9 w-8 flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                          aria-label="Increase stock"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={isUpdatingThisStock}
                        onClick={() => void handleUpdateListingStock(l, parsedDraft)}
                        className="h-9 px-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#020617] font-extrabold text-xs cursor-pointer"
                      >
                        {isUpdatingThisStock
                          ? 'Updating...'
                          : isOutOfStock && parsedDraft > 0
                            ? 'Restock & Go Live'
                            : 'Update Stock'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {adInquiries.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setActiveInquiryTarget({
                              listing: l,
                              inquiry: adInquiries[0],
                            })
                          }
                          className="h-9 px-3 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/45 text-cyan-200 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Buyer Chat ({adInquiries.length})
                        </button>
                      )}

                      {hasLockedDeal ? (
                        <span className="h-9 px-3 rounded-xl bg-amber-500/10 border border-amber-400/35 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-amber-300" />
                          Active Deal Locked (Delete Blocked)
                        </span>
                      ) : isConfirmingDelete ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteListingId(null)}
                            className="h-9 px-3 rounded-xl border border-[#334155] text-slate-300 text-xs font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isDeletingThis}
                            onClick={() => void handleDeleteListing(l)}
                            className="h-9 px-3.5 rounded-xl bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                          >
                            {isDeletingThis ? 'Deleting...' : 'Confirm Delete'}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteListingId(l.id)}
                          className="h-9 px-3 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-400/45 text-red-200 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Ad
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* MODAL: CREATE PUBLIC LISTING */}
      {showCreateListing && (
        <CreateListingModal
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

      {/* MODAL: DIRECT PRIVATE ESCROW DEAL, BUY LISTING, OR PAY AWAITING REQUEST */}
      {(showDirectDeal || buyingListing || payingAwaitingDeal) && (
        <EscrowDealPaymentModal
          mode={
            payingAwaitingDeal
              ? 'COMPLETE_REQUEST'
              : buyingListing
                ? 'LISTING'
                : 'DIRECT_PRIVATE'
          }
          listing={buyingListing || undefined}
          awaitingDeal={payingAwaitingDeal || undefined}
          currentUid={currentUid}
          buyerName={currentUserName}
          buyerEmail={cleanEmail}
          availableBalancePkr={availableBalancePkr}
          gateways={activeGateways}
          buyerFeePct={buyerFeePct}
          sellerFeePct={sellerFeePct}
          goldenCardStatus={goldenCardStatus}
          goldenCardConfig={goldenCardConfig}
          presenceMap={presenceMap}
          onClose={() => {
            setShowDirectDeal(false);
            setBuyingListing(null);
            setPayingAwaitingDeal(null);
          }}
          onCreated={(dealId, outcome) => {
            setShowDirectDeal(false);
            setBuyingListing(null);
            setPayingAwaitingDeal(null);
            setSubTab('DEALS');
            setActiveDealId(dealId);
            onNotify(
              outcome === 'SELLER_REQUEST'
                ? '📩 Safe Deal Request Buyer ko bhej di gayi hai! Jab Buyer payment lock karega aapko notification milegi.'
                : outcome === 'WALLET_HELD'
                  ? 'Escrow secured from Wallet Balance! Seller can now deliver in the Deal Room.'
                  : 'Escrow payment submitted! Waiting for Admin payment verification.'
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
          onMarkDealNotificationsSeen={onMarkDealNotificationsSeen}
          onPayAwaitingDeal={(dealToPay) => {
            setActiveDealId(null);
            if (ensureCloudReady()) setPayingAwaitingDeal(dealToPay);
          }}
          onClose={() => setActiveDealId(null)}
          onNotify={onNotify}
        />
      )}

      {/* MODAL: PRE-PURCHASE BUYER-SELLER INQUIRY CHAT */}
      {activeInquiryTarget && (
        <PrePurchaseInquiryModal
          initialListing={activeInquiryTarget.listing}
          initialInquiry={activeInquiryTarget.inquiry}
          allListings={listings}
          allInquiries={inquiries}
          currentUid={currentUid}
          currentUserName={currentUserName}
          currentUserEmail={cleanEmail}
          isOwner={isOwner}
          isAdmin={isAdmin}
          ownerEmails={ownerEmails}
          presenceMap={presenceMap}
          clearedInquiryAtMap={clearedInquiryAtMap}
          onMarkInquirySeen={handleMarkInqSeen}
          onClearInquiryChat={handleClearInqChat}
          onClose={() => setActiveInquiryTarget(null)}
          onBuyNow={(targetListing) => {
            setActiveInquiryTarget(null);
            if (ensureCloudReady() && targetListing.stockQuantity > 0) {
              setBuyingListing(targetListing);
            }
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
});

/* ---------------- CREATE LISTING MODAL ---------------- */

const CREATE_LISTING_DRAFT_KEY = 'boss_escrow_create_listing_v1';

interface CreateListingDraft {
  category: Exclude<EscrowCategory, EscrowCategory.ALL>;
  isPhysical: boolean;
  title: string;
  specs: string;
  askingInput: string;
  stockQuantityInput: string;
  deliveryTimeHours: number;
  deliveryTouched: boolean;
  previewUrl: string;
  description: string;
  images: string[];
  imageNames: string[];
  proofImage?: string;
  proofName?: string;
  legalConfirmed: boolean;
}

const MAX_LISTING_PHOTOS = 5;

const CreateListingModal: React.FC<{
  defaultPhysical?: boolean;
  sellerName: string;
  sellerEmail: string;
  sellerFeePct: number;
  onClose: () => void;
  onCreated: () => void;
}> = ({ defaultPhysical = false, sellerName, sellerEmail, sellerFeePct, onClose, onCreated }) => {
  const savedDraft = useMemo(() => loadSessionDraft<CreateListingDraft>(CREATE_LISTING_DRAFT_KEY), []);

  const [category, setCategory] = useState<Exclude<EscrowCategory, EscrowCategory.ALL>>(
    () =>
      savedDraft?.category ??
      (defaultPhysical ? EscrowCategory.MOBILE_ELECTRONICS : EscrowCategory.YOUTUBE_CHANNEL)
  );
  const [categoryManual, setCategoryManual] = useState<boolean>(false);
  const [autoDetectedLabel, setAutoDetectedLabel] = useState<string | null>(null);
  const [isPhysical, setIsPhysical] = useState(() => savedDraft?.isPhysical ?? defaultPhysical);
  const [title, setTitle] = useState(() => savedDraft?.title ?? '');
  const [specs, setSpecs] = useState(() => savedDraft?.specs ?? '');
  const [askingInput, setAskingInput] = useState(() => savedDraft?.askingInput ?? '');
  const [stockQuantityInput, setStockQuantityInput] = useState(
    () => savedDraft?.stockQuantityInput ?? '1'
  );
  const [deliveryTimeHours, setDeliveryTimeHours] = useState<number>(
    () => savedDraft?.deliveryTimeHours ?? (defaultPhysical ? 48 : 24)
  );
  const [deliveryTouched, setDeliveryTouched] = useState(() => Boolean(savedDraft?.deliveryTouched));
  const [previewUrl, setPreviewUrl] = useState(() => savedDraft?.previewUrl ?? '');
  const [description, setDescription] = useState(() => savedDraft?.description ?? '');
  const [images, setImages] = useState<string[]>(() => {
    if (Array.isArray(savedDraft?.images) && savedDraft.images.length > 0) {
      return savedDraft.images.slice(0, MAX_LISTING_PHOTOS);
    }
    return savedDraft?.proofImage ? [savedDraft.proofImage] : [];
  });
  const [imageNames, setImageNames] = useState<string[]>(() => {
    if (Array.isArray(savedDraft?.imageNames) && savedDraft.imageNames.length > 0) {
      return savedDraft.imageNames.slice(0, MAX_LISTING_PHOTOS);
    }
    return savedDraft?.proofName ? [savedDraft.proofName] : [];
  });
  const [legalConfirmed, setLegalConfirmed] = useState(() => Boolean(savedDraft?.legalConfirmed));
  const [error, setError] = useState<string | null>(null);
  const [compressingPhotos, setCompressingPhotos] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const flushDraft = () => {
    saveSessionDraft<CreateListingDraft>(CREATE_LISTING_DRAFT_KEY, {
      category,
      isPhysical,
      title,
      specs,
      askingInput,
      stockQuantityInput,
      deliveryTimeHours,
      deliveryTouched,
      previewUrl,
      description,
      images,
      imageNames,
      legalConfirmed,
    });
  };

  useEffect(() => {
    flushDraft();
  });

  useEffect(() => {
    if (categoryManual) return;
    const detected = detectEscrowCategoryFromContent({ title, description, previewUrl });
    if (!detected) {
      setAutoDetectedLabel(null);
      return;
    }
    setAutoDetectedLabel(detected.label);
    if (detected.category !== category) {
      setCategory(detected.category);
      const phys = Boolean(ESCROW_CATEGORY_META[detected.category]?.isPhysicalDefault);
      setIsPhysical(phys);
      if (!deliveryTouched) setDeliveryTimeHours(phys ? 48 : 24);
    }
  }, [title, description, previewUrl, categoryManual, category, deliveryTouched]);

  const handleCloseClean = () => {
    clearSessionDraft(CREATE_LISTING_DRAFT_KEY);
    onClose();
  };

  const askingNum = parseFloat(askingInput) || 0;
  const stockNum = Math.round(Number(stockQuantityInput));
  const breakdown = calculateEscrowBreakdown(askingNum, 5, sellerFeePct);
  const placeholders = getEscrowCategoryPlaceholders(category, isPhysical);

  const syncItemTypeAndCategory = (nextPhysical: boolean) => {
    setIsPhysical(nextPhysical);
    if (!deliveryTouched) {
      setDeliveryTimeHours(nextPhysical ? 48 : 24);
    }
    const currentIsPhys = Boolean(ESCROW_CATEGORY_META[category]?.isPhysicalDefault);
    if (currentIsPhys !== nextPhysical) {
      setCategory(
        nextPhysical ? EscrowCategory.MOBILE_ELECTRONICS : EscrowCategory.YOUTUBE_CHANNEL
      );
    }
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files ?? []);
    if (selectedFiles.length === 0) return;
    const remainingSlots = MAX_LISTING_PHOTOS - images.length;
    if (remainingSlots <= 0) {
      setError('Maximum 5 photos hi upload ki ja sakti hain.');
      e.target.value = '';
      return;
    }
    const filesToProcess = selectedFiles.slice(0, remainingSlots);
    setCompressingPhotos(true);
    setError(null);
    try {
      const nextUrls: string[] = [];
      const nextNames: string[] = [];
      for (const file of filesToProcess) {
        const dataUrl = await fileToCompressedDataUrl(file, 800, 0.72, 62 * 1024, 'image/jpeg');
        nextUrls.push(dataUrl);
        nextNames.push(file.name);
      }
      setImages((prev) => [...prev, ...nextUrls].slice(0, MAX_LISTING_PHOTOS));
      setImageNames((prev) => [...prev, ...nextNames].slice(0, MAX_LISTING_PHOTOS));
      if (selectedFiles.length > remainingSlots) {
        setError(`Sirf pehli ${remainingSlots} mazeed photo(s) add ki gayi (max 5 allowed).`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compress selected photo(s).');
    } finally {
      setCompressingPhotos(false);
      e.target.value = '';
    }
  };

  const removePhotoAt = (idx: number) => {
    setImages((prev) => prev.filter((_, i) => i !== idx));
    setImageNames((prev) => prev.filter((_, i) => i !== idx));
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
    if (!Number.isFinite(stockNum) || stockNum < 1 || stockNum > 10000) {
      setError('Available Stock Quantity kam az kam 1 (aur max 10,000) honi chahiye.');
      return;
    }
    if (description.trim().length < 10) {
      setError('Please enter item description & details (min 10 characters).');
      return;
    }
    if (images.length < 1) {
      setError('Kam az kam 1 item photo / proof screenshot upload karna zaroori hai.');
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
        stockQuantity: stockNum,
        deliveryTimeHours,
        previewUrl: previewUrl.trim() || undefined,
        description,
        proofImageUrl: images[0],
        images,
        sellerName,
        sellerEmail,
        sellerFeePct,
      });
      clearSessionDraft(CREATE_LISTING_DRAFT_KEY);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err) || 'Failed to create listing.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-emerald-400/45 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-extrabold text-white">+ Cheez Bechein (Create Public Listing)</h3>
            <p className="text-[11px] text-slate-400">
              Admin reviews &amp; approves before listing goes live
            </p>
          </div>
          <button type="button" onClick={handleCloseClean} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto text-xs">
          {/* Category & Item Type (Auto-Synced) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-300 mb-1">
                Category *{' '}
                {!categoryManual && autoDetectedLabel && (
                  <span className="text-[10px] font-semibold text-emerald-300">
                    (Auto: {autoDetectedLabel})
                  </span>
                )}
              </label>
              <select
                value={category}
                onChange={(e) => {
                  const nextCat = e.target.value as Exclude<EscrowCategory, EscrowCategory.ALL>;
                  setCategoryManual(true);
                  setAutoDetectedLabel(null);
                  setCategory(nextCat);
                  const phys = Boolean(ESCROW_CATEGORY_META[nextCat]?.isPhysicalDefault);
                  setIsPhysical(phys);
                  if (!deliveryTouched) setDeliveryTimeHours(phys ? 48 : 24);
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
                  onClick={() => syncItemTypeAndCategory(false)}
                  className={`rounded-xl font-bold text-[11px] border transition cursor-pointer ${
                    !isPhysical
                      ? 'bg-cyan-400 text-[#020617] border-cyan-400'
                      : 'bg-[#020617] text-slate-300 border-[#334155]'
                  }`}
                >
                  💻 Digital (Online)
                </button>
                <button
                  type="button"
                  onClick={() => syncItemTypeAndCategory(true)}
                  className={`rounded-xl font-bold text-[11px] border transition cursor-pointer ${
                    isPhysical
                      ? 'bg-amber-400 text-[#020617] border-amber-400'
                      : 'bg-[#020617] text-slate-300 border-[#334155]'
                  }`}
                >
                  📦 Physical (Courier)
                </button>
              </div>
            </div>
          </div>

          {isPhysical && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 px-3 py-2 text-[11px] text-amber-100">
              📦 <strong>Physical Item Selected:</strong> Order ke waqt Buyer apna City, Mobile Number aur Courier Address dega — aap TCS/Leopards/PostEx tracking upload karenge.
            </div>
          )}

          <div>
            <label className="block font-bold text-slate-300 mb-1">Listing Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={placeholders.title}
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
                placeholder={placeholders.specs}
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

          {/* Seller Stock Quantity & Delivery / Handover Time */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-300 mb-1">
                Available Stock Quantity *
              </label>
              <input
                type="number"
                min={1}
                max={10000}
                required
                value={stockQuantityInput}
                onChange={(e) => setStockQuantityInput(e.target.value)}
                placeholder="1"
                className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white font-mono font-bold outline-none focus:border-emerald-400"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">
                Delivery / Handover Time *
              </label>
              <select
                value={deliveryTimeHours}
                onChange={(e) => {
                  setDeliveryTimeHours(Number(e.target.value) || 24);
                  setDeliveryTouched(true);
                }}
                className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
              >
                {ESCROW_DELIVERY_TIME_OPTIONS.map((opt) => (
                  <option key={opt.hours} value={opt.hours}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Clean 5% User Fee Summary */}
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/35 px-3 py-2.5 text-[11px] font-semibold text-emerald-100">
            Asking Price: <strong className="text-white font-mono">{formatPkr(breakdown.askingPricePKR)}</strong> | {sellerFeePct}% Escrow Fee:{' '}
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
              placeholder={placeholders.description}
              className="w-full p-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400 resize-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block font-bold text-slate-300">
                {isPhysical ? 'Item Real Photos (1 to 5 Photos) *' : 'Ownership / Item Proof Photos (1 to 5 Photos) *'}
              </label>
              <span className="text-[10px] font-mono font-bold text-emerald-300">
                {images.length}/{MAX_LISTING_PHOTOS}
              </span>
            </div>
            {images.length < MAX_LISTING_PHOTOS && (
              <label className="w-full h-10 rounded-xl bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-white font-bold flex items-center justify-center gap-2 cursor-pointer">
                <ImagePlus className="w-4 h-4 text-emerald-400" />
                {compressingPhotos
                  ? 'Compressing photo(s)...'
                  : images.length > 0
                    ? `Add More Photos (${MAX_LISTING_PHOTOS - images.length} remaining)`
                    : isPhysical
                      ? 'Upload Item Photos (1–5)'
                      : 'Upload Proof Photos (1–5)'}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={compressingPhotos}
                  onClick={flushDraft}
                  onChange={(e) => void handleFile(e)}
                  className="hidden"
                />
              </label>
            )}
            {images.length > 0 && (
              <div className="mt-2 grid grid-cols-3 sm:grid-cols-5 gap-2">
                {images.map((imgSrc, idx) => (
                  <div
                    key={`${idx}_${imgSrc.slice(-16)}`}
                    className="relative rounded-xl bg-black border border-emerald-400/35 p-1 flex flex-col items-center justify-center"
                  >
                    <img
                      src={imgSrc}
                      alt={imageNames[idx] || `Photo ${idx + 1}`}
                      className="h-20 w-full object-cover rounded-lg bg-black"
                    />
                    <button
                      type="button"
                      onClick={() => removePhotoAt(idx)}
                      className="mt-1 w-full py-0.5 rounded-md bg-white/10 hover:bg-red-500/30 text-slate-200 text-[9px] font-bold cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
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
            onClick={handleCloseClean}
            className="py-2 px-3 rounded-xl border border-[#334155] text-slate-300 font-bold text-xs cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || compressingPhotos || !legalConfirmed}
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

interface EscrowPaymentModalDraft {
  dealRole: 'BUYER' | 'SELLER';
  counterpartyIdentifier: string;
  counterpartyName: string;
  category: Exclude<EscrowCategory, EscrowCategory.ALL>;
  isPhysical: boolean;
  buyerCity: string;
  buyerAddress: string;
  buyerPhone: string;
  title: string;
  deliveryTerms: string;
  amountInput: string;
  deliveryWindowHours: number;
  paymentSource: EscrowPaymentSource;
  selectedGatewayIdx: number;
  senderTitle: string;
  senderNumber: string;
  tid: string;
  proofImage: string;
  proofName: string;
}

const EscrowDealPaymentModal: React.FC<{
  mode: 'LISTING' | 'DIRECT_PRIVATE' | 'COMPLETE_REQUEST';
  listing?: MarketplaceListing;
  awaitingDeal?: EscrowDeal;
  currentUid: string;
  buyerName: string;
  buyerEmail: string;
  availableBalancePkr: number;
  gateways: OfficialGateway[];
  buyerFeePct: number;
  sellerFeePct: number;
  goldenCardStatus?: GoldenCardStatus | null;
  goldenCardConfig?: GoldenCardConfig;
  presenceMap: Record<string, UserPresenceInfo>;
  onClose: () => void;
  onCreated: (dealId: string, outcome: 'BANK_VERIFYING' | 'WALLET_HELD' | 'SELLER_REQUEST') => void;
}> = ({
  mode,
  listing,
  awaitingDeal,
  currentUid,
  buyerName,
  buyerEmail,
  availableBalancePkr,
  gateways,
  buyerFeePct,
  sellerFeePct,
  goldenCardStatus = null,
  goldenCardConfig = DEFAULT_GOLDEN_CARD_CONFIG,
  presenceMap,
  onClose,
  onCreated,
}) => {
  const draftKey = `boss_escrow_pay_modal_v1_${mode}_${listing?.id || awaitingDeal?.id || 'direct'}`;
  const savedPayDraft = useMemo(() => loadSessionDraft<EscrowPaymentModalDraft>(draftKey), [draftKey]);

  const [dealRole, setDealRole] = useState<'BUYER' | 'SELLER'>(() => savedPayDraft?.dealRole ?? 'BUYER');
  const [counterpartyIdentifier, setCounterpartyIdentifier] = useState(
    () => savedPayDraft?.counterpartyIdentifier ?? (listing?.sellerEmail || '')
  );
  const [counterpartyName, setCounterpartyName] = useState(
    () => savedPayDraft?.counterpartyName ?? (listing?.sellerName || '')
  );
  const [category, setCategory] = useState<Exclude<EscrowCategory, EscrowCategory.ALL>>(
    () => savedPayDraft?.category ?? listing?.category ?? awaitingDeal?.category ?? EscrowCategory.YOUTUBE_CHANNEL
  );
  const [isPhysical, setIsPhysical] = useState<boolean>(
    () =>
      savedPayDraft?.isPhysical ??
      (listing ? Boolean(listing.isPhysical) : awaitingDeal ? Boolean(awaitingDeal.isPhysical) : false)
  );
  const [buyerCity, setBuyerCity] = useState(() => savedPayDraft?.buyerCity ?? '');
  const [buyerAddress, setBuyerAddress] = useState(() => savedPayDraft?.buyerAddress ?? '');
  const [buyerPhone, setBuyerPhone] = useState(() => savedPayDraft?.buyerPhone ?? '');
  const [title, setTitle] = useState(
    () => savedPayDraft?.title ?? (listing?.title || awaitingDeal?.title || '')
  );
  const [deliveryTerms, setDeliveryTerms] = useState(
    () =>
      savedPayDraft?.deliveryTerms ??
      (listing
        ? `Deliver exact listed item: ${listing.title}. ${listing.specs}`
        : awaitingDeal?.deliveryTerms || '')
  );
  const [amountInput, setAmountInput] = useState(
    () =>
      savedPayDraft?.amountInput ??
      (listing
        ? String(listing.askingPricePKR)
        : awaitingDeal
          ? String(awaitingDeal.askingPricePKR)
          : '')
  );
  const [deliveryWindowHours, setDeliveryWindowHours] = useState<number>(
    () =>
      savedPayDraft?.deliveryWindowHours ??
      listing?.deliveryTimeHours ??
      (listing?.isPhysical || awaitingDeal?.isPhysical ? 48 : 24)
  );

  const [paymentSource, setPaymentSource] = useState<EscrowPaymentSource>(
    () => savedPayDraft?.paymentSource ?? 'BANK_TRANSFER'
  );
  const [selectedGatewayIdx, setSelectedGatewayIdx] = useState(() => savedPayDraft?.selectedGatewayIdx ?? 0);
  const [copiedGwIdx, setCopiedGwIdx] = useState<number | null>(null);
  useEffect(() => {
    if (gateways.length > 0 && selectedGatewayIdx >= gateways.length) {
      setSelectedGatewayIdx(0);
    }
  }, [gateways.length, selectedGatewayIdx]);
  const [senderTitle, setSenderTitle] = useState(() => savedPayDraft?.senderTitle ?? '');
  const [senderNumber, setSenderNumber] = useState(() => savedPayDraft?.senderNumber ?? '');
  const [tid, setTid] = useState(() => savedPayDraft?.tid ?? '');
  const [proofImage, setProofImage] = useState(() => savedPayDraft?.proofImage ?? '');
  const [proofName, setProofName] = useState(() => savedPayDraft?.proofName ?? '');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const flushDraft = () => {
    saveSessionDraft<EscrowPaymentModalDraft>(draftKey, {
      dealRole,
      counterpartyIdentifier,
      counterpartyName,
      category,
      isPhysical,
      buyerCity,
      buyerAddress,
      buyerPhone,
      title,
      deliveryTerms,
      amountInput,
      deliveryWindowHours,
      paymentSource,
      selectedGatewayIdx,
      senderTitle,
      senderNumber,
      tid,
      proofImage,
      proofName,
    });
  };

  useEffect(() => {
    flushDraft();
  });

  const handleCloseClean = () => {
    clearSessionDraft(draftKey);
    onClose();
  };

  const isSellerRequestMode = mode === 'DIRECT_PRIVATE' && dealRole === 'SELLER';
  const isBuyerPayingNow = mode !== 'DIRECT_PRIVATE' || dealRole === 'BUYER';
  const askingNum = listing
    ? listing.askingPricePKR
    : awaitingDeal
      ? awaitingDeal.askingPricePKR
      : parseFloat(amountInput) || 0;
  const breakdown = calculateEscrowBreakdown(
    askingNum,
    awaitingDeal?.buyerFeePct ?? buyerFeePct,
    awaitingDeal?.sellerFeePct ?? sellerFeePct
  );
  const rawGoldenEscrowDiscount =
    isBuyerPayingNow && mode !== 'COMPLETE_REQUEST'
      ? calculateGoldenCardDiscount(
          breakdown.totalBuyerPaidPKR,
          goldenCardStatus,
          goldenCardConfig,
          'escrow'
        )
      : null;
  // Clamp escrow Golden Card discount to buyerFeePKR so seller net payout & totalBuyerPaidPKR >= askingPricePKR remain guaranteed
  const appliedGoldenEscrowDiscountPKR =
    rawGoldenEscrowDiscount && rawGoldenEscrowDiscount.discountPKR > 0 && rawGoldenEscrowDiscount.tierUsed
      ? Math.min(breakdown.buyerFeePKR, rawGoldenEscrowDiscount.discountPKR)
      : 0;
  const effectiveBuyerPayablePKR = Math.max(
    breakdown.askingPricePKR,
    Math.round((breakdown.totalBuyerPaidPKR - appliedGoldenEscrowDiscountPKR) * 100) / 100
  );
  const effectiveBuyerFeePct = awaitingDeal?.buyerFeePct ?? buyerFeePct;
  const activeGateway = gateways[selectedGatewayIdx] || gateways[0];
  const canUseWallet =
    availableBalancePkr >= effectiveBuyerPayablePKR && effectiveBuyerPayablePKR > 0;
  const parsedIdentifier = parseCounterpartyIdentifier(counterpartyIdentifier);
  const uidPresenceHint =
    parsedIdentifier?.kind === 'uid' ? presenceMap[parsedIdentifier.uid] : undefined;
  const placeholders = getEscrowCategoryPlaceholders(category, isPhysical);

  const syncItemTypeAndCategory = (nextPhysical: boolean) => {
    setIsPhysical(nextPhysical);
    if (nextPhysical && deliveryWindowHours < 48) {
      setDeliveryWindowHours(48);
    }
    const currentIsPhys = Boolean(ESCROW_CATEGORY_META[category]?.isPhysicalDefault);
    if (currentIsPhys !== nextPhysical) {
      setCategory(
        nextPhysical ? EscrowCategory.MOBILE_ELECTRONICS : EscrowCategory.YOUTUBE_CHANNEL
      );
    }
  };

  const handleCopyAccount = (idx: number) => {
    const gw = gateways[idx];
    if (!gw?.accountNumberOrIBAN) return;
    void navigator.clipboard?.writeText(gw.accountNumberOrIBAN)?.catch?.(() => {});
    setSelectedGatewayIdx(idx);
    setCopiedGwIdx(idx);
    window.setTimeout(() => setCopiedGwIdx(null), 1800);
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
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = async () => {
    // 1. Complete existing Seller-initiated awaiting_buyer_payment request
    if (mode === 'COMPLETE_REQUEST' && awaitingDeal) {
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
            `Insufficient wallet balance. Required: ${formatPkr(effectiveBuyerPayablePKR)} (Available: ${formatPkr(availableBalancePkr)}).`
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
        await payAwaitingEscrowDeal({
          deal: awaitingDeal,
          buyerName,
          buyerEmail,
          buyerCity: isPhysical ? buyerCity.trim() : undefined,
          buyerAddress: isPhysical ? buyerAddress.trim() : undefined,
          buyerPhone: isPhysical ? buyerPhone.trim() : undefined,
          paymentSource,
          paymentMethod: activeGateway
            ? activeGateway.bankName &&
              activeGateway.name &&
              activeGateway.bankName !== activeGateway.name
              ? `${activeGateway.bankName} (${activeGateway.name})`
              : activeGateway.bankName || activeGateway.name
            : 'Bank Transfer',
          transactionId: tid.trim(),
          senderAccountTitle: senderTitle.trim(),
          senderAccountNumber: senderNumber.trim(),
          paymentProofImage: proofImage || undefined,
        });
        clearSessionDraft(draftKey);
        onCreated(
          awaitingDeal.id,
          paymentSource === 'WALLET_BALANCE' ? 'WALLET_HELD' : 'BANK_VERIFYING'
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Payment submit nahi ho saki.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // 2. Direct Private Deal OR Listing Buy
    let targetEmail = listing?.sellerEmail || '';
    let targetUid = listing?.sellerUid || '';
    if (mode === 'DIRECT_PRIVATE') {
      if (!parsedIdentifier) {
        setError(
          `Counterparty (${dealRole === 'BUYER' ? 'Seller' : 'Buyer'}) ka valid Email ya User ID likhein.`
        );
        return;
      }
      targetEmail = parsedIdentifier.kind === 'email' ? parsedIdentifier.email : '';
      targetUid = parsedIdentifier.kind === 'uid' ? parsedIdentifier.uid : '';
      if (targetUid && targetUid === currentUid) {
        setError('Self-dealing blocked: Counterparty User ID aapki apni ID nahi ho sakti.');
        return;
      }
      if (
        targetEmail &&
        buyerEmail.trim().length > 0 &&
        targetEmail === buyerEmail.trim().toLowerCase()
      ) {
        setError('Self-dealing blocked: Counterparty email aapke apne email jaisa nahi ho sakta.');
        return;
      }
    }

    if (title.trim().length < 3) {
      setError('Enter a clear item / service title.');
      return;
    }
    if (askingNum < 100) {
      setError('Minimum escrow deal amount is Rs. 100 PKR.');
      return;
    }

    // Seller-initiated request flow
    if (isSellerRequestMode) {
      setSubmitting(true);
      setError(null);
      try {
        const dealId = await createSellerEscrowRequest({
          category,
          isPhysical,
          title,
          deliveryTerms:
            deliveryTerms.trim() || 'Deliver agreed item safely once Buyer locks escrow payment.',
          buyerUid: targetUid || undefined,
          buyerEmail: targetEmail || undefined,
          buyerName: counterpartyName.trim() || undefined,
          sellerName: buyerName,
          sellerEmail: buyerEmail,
          askingPricePKR: askingNum,
          buyerFeePct,
          sellerFeePct,
          deliveryWindowHours,
        });
        clearSessionDraft(draftKey);
        onCreated(dealId, 'SELLER_REQUEST');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Deal request send nahi ho saki.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Buyer paying flow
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
          `Insufficient wallet balance. Required: ${formatPkr(effectiveBuyerPayablePKR)} (Available: ${formatPkr(availableBalancePkr)}).`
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
        dealType: mode === 'LISTING' ? 'LISTING' : 'DIRECT_PRIVATE',
        listingId: listing?.id,
        category,
        isPhysical,
        buyerCity: isPhysical ? buyerCity.trim() : undefined,
        buyerAddress: isPhysical ? buyerAddress.trim() : undefined,
        buyerPhone: isPhysical ? buyerPhone.trim() : undefined,
        title,
        deliveryTerms: deliveryTerms.trim() || 'Deliver agreed item/service safely.',
        deliveryTimeLabel:
          listing?.deliveryTimeLabel ||
          formatEscrowDeliveryTimeLabel(listing?.deliveryTimeHours ?? deliveryWindowHours),
        previewUrl: listing?.previewUrl,
        sellerUid: targetUid || listing?.sellerUid,
        sellerName:
          counterpartyName.trim() ||
          (targetEmail ? targetEmail.split('@')[0] : targetUid ? `Member (${targetUid.slice(0, 6)}...)` : 'Seller'),
        sellerEmail: targetEmail,
        buyerName,
        buyerEmail,
        askingPricePKR: askingNum,
        buyerFeePct,
        sellerFeePct,
        deliveryWindowHours: listing?.deliveryTimeHours ?? deliveryWindowHours,
        paymentSource,
        paymentMethod: activeGateway
          ? activeGateway.bankName &&
            activeGateway.name &&
            activeGateway.bankName !== activeGateway.name
            ? `${activeGateway.bankName} (${activeGateway.name})`
            : activeGateway.bankName || activeGateway.name
          : 'Bank Transfer',
        transactionId: tid.trim(),
        senderAccountTitle: senderTitle.trim(),
        senderAccountNumber: senderNumber.trim(),
        paymentProofImage: proofImage || undefined,
        ...(appliedGoldenEscrowDiscountPKR > 0 && rawGoldenEscrowDiscount?.tierUsed
          ? {
              goldenCardDiscountAppliedPKR: appliedGoldenEscrowDiscountPKR,
              goldenCardTierUsed: rawGoldenEscrowDiscount.tierUsed,
            }
          : {}),
      });
      clearSessionDraft(draftKey);
      onCreated(dealId, paymentSource === 'WALLET_BALANCE' ? 'WALLET_HELD' : 'BANK_VERIFYING');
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
              {mode === 'COMPLETE_REQUEST'
                ? 'Pay & Lock Seller Deal Request'
                : mode === 'DIRECT_PRIVATE'
                  ? 'Start Direct Escrow Deal'
                  : 'Pay into Protected Escrow'}
            </h3>
            <p className="text-[11px] text-emerald-400 font-semibold">
              {isSellerRequestMode
                ? `${sellerFeePct}% Escrow Protection Fee • Buyer locks funds before you deliver`
                : `${effectiveBuyerFeePct}% Escrow Protection Fee • Admin holds funds until delivery verified`}
            </p>
          </div>
          <button type="button" onClick={handleCloseClean} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto text-xs">
          {mode === 'DIRECT_PRIVATE' ? (
            <>
              {/* 1-Line Helper Note for Inviting Outside Users */}
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/40 px-3 py-2 text-[11px] text-amber-100 leading-snug">
                💡 Agar samne wala banda naya hai (WhatsApp/FB/TikTok se), to pehle usay app par apni{' '}
                <strong className="text-white">free ID</strong> banwayein — phir uska Email ya User ID yahan daalein.
              </div>

              {/* 2-Way Buyer vs Seller Role Toggle */}
              <div>
                <label className="block font-bold text-slate-300 mb-1">Aap Kaun Hain? *</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDealRole('BUYER')}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      dealRole === 'BUYER'
                        ? 'bg-emerald-400/15 border-emerald-400 text-white'
                        : 'bg-[#020617] border-[#334155] text-slate-300'
                    }`}
                  >
                    <p className="font-extrabold text-[11px]">Main Buyer Hoon</p>
                    <p className="text-[10px] text-emerald-300/90 mt-0.5">(Payment Lock Karni Hai)</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDealRole('SELLER')}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      dealRole === 'SELLER'
                        ? 'bg-cyan-400/15 border-cyan-400 text-white'
                        : 'bg-[#020617] border-[#334155] text-slate-300'
                    }`}
                  >
                    <p className="font-extrabold text-[11px]">Main Seller Hoon</p>
                    <p className="text-[10px] text-cyan-300/90 mt-0.5">(Buyer ko Deal Request Bhejni Hai)</p>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-300 mb-1">
                    {dealRole === 'BUYER' ? 'Seller' : 'Buyer'} Email ya User ID *
                  </label>
                  <input
                    type="text"
                    value={counterpartyIdentifier}
                    onChange={(e) => setCounterpartyIdentifier(e.target.value)}
                    placeholder="email@gmail.com ya User ID"
                    className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
                  />
                  {parsedIdentifier?.kind === 'uid' && (
                    <p className="text-[10px] mt-1 font-semibold text-cyan-300">
                      {uidPresenceHint
                        ? `✅ User ID Matched (${uidPresenceHint.isOnline ? 'Online' : 'Registered'})`
                        : '🆔 User ID detected — deal will be linked directly to this UID'}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block font-bold text-slate-300 mb-1">
                    {dealRole === 'BUYER' ? 'Seller' : 'Buyer'} Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={counterpartyName}
                    onChange={(e) => setCounterpartyName(e.target.value)}
                    placeholder={dealRole === 'BUYER' ? 'Seller display name' : 'Buyer display name'}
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
                      if (phys && deliveryWindowHours < 48) setDeliveryWindowHours(48);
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

              {/* Item Type Selector (Auto-Synced with Category) */}
              <div>
                <label className="block font-bold text-slate-300 mb-1">
                  Cheez Ki Qisam (Item Type) *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => syncItemTypeAndCategory(false)}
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
                    onClick={() => syncItemTypeAndCategory(true)}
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
                  placeholder={placeholders.title}
                  className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-300 mb-1">Delivery Terms *</label>
                <textarea
                  rows={2}
                  value={deliveryTerms}
                  onChange={(e) => setDeliveryTerms(e.target.value)}
                  placeholder={placeholders.terms}
                  className="w-full p-2.5 rounded-xl bg-[#020617] border border-[#334155] text-white outline-none focus:border-emerald-400 resize-none"
                />
              </div>

              {isPhysical && isSellerRequestMode && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 px-3 py-2 text-[11px] text-amber-100">
                  📦 <strong>Physical Parcel Note:</strong> Buyer is request par payment lock karte waqt apna City, Mobile Number aur mukammal Courier Delivery Address khud submit karega.
                </div>
              )}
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
              <p className="text-sm font-extrabold text-white">
                {listing?.title || awaitingDeal?.title}
              </p>
              <p className="text-[11px] text-slate-400">
                Seller:{' '}
                <span className="text-slate-200">
                  {listing?.sellerName || awaitingDeal?.sellerName}
                </span>{' '}
                ({listing?.sellerEmail || awaitingDeal?.sellerEmail || awaitingDeal?.sellerUid})
              </p>
              {awaitingDeal?.deliveryTerms && (
                <p className="text-[11px] text-slate-300 pt-1">
                  <strong className="text-white">Terms:</strong> {awaitingDeal.deliveryTerms}
                </p>
              )}
            </div>
          )}

          {/* Conditional Physical Delivery Address (ONLY shown for isPhysical === true when Buyer is paying) */}
          {isPhysical && isBuyerPayingNow && (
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

          {isSellerRequestMode ? (
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-bold text-slate-300 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-emerald-400" />
                Seller Delivery Time
              </span>
              <select
                value={deliveryWindowHours}
                onChange={(e) => setDeliveryWindowHours(Number(e.target.value) || 24)}
                className="h-8 px-2.5 rounded-lg bg-[#0F172A] border border-[#334155] text-white font-semibold outline-none focus:border-emerald-400"
              >
                {ESCROW_DELIVERY_TIME_OPTIONS.map((opt) => (
                  <option key={opt.hours} value={opt.hours}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="rounded-xl bg-[#020617] border border-cyan-400/25 px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-bold text-slate-300 inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                Seller Delivery Time
              </span>
              <span className="px-2 py-0.5 rounded-md bg-cyan-400/15 border border-cyan-400/40 text-cyan-200 font-extrabold">
                {listing
                  ? formatEscrowDeliveryTimeLabel(listing.deliveryTimeHours, listing.deliveryTimeLabel)
                  : awaitingDeal
                    ? formatEscrowDeliveryTimeLabel(
                        awaitingDeal.isPhysical ? 48 : 24,
                        awaitingDeal.deliveryTimeLabel
                      )
                    : formatEscrowDeliveryTimeLabel(isPhysical ? 48 : 24)}
              </span>
            </div>
          )}

          {/* Clean 5% User Fee Summary */}
          <div className="rounded-xl bg-[#020617] border border-emerald-400/35 p-3 space-y-1.5 text-[11px]">
            <div className="flex justify-between text-slate-300">
              <span>Agreed Deal Amount</span>
              <span className="font-mono font-bold text-white">{formatPkr(breakdown.askingPricePKR)}</span>
            </div>
            {isSellerRequestMode ? (
              <>
                <div className="flex justify-between text-slate-300">
                  <span>Escrow Protection Fee ({sellerFeePct}%)</span>
                  <span className="font-mono font-bold text-amber-300">
                    -{formatPkr(breakdown.sellerFeePKR)}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-white/10 text-xs font-extrabold">
                  <span className="text-white">You Receive on Deal Done</span>
                  <span className="font-mono text-emerald-400">
                    {formatPkr(breakdown.sellerNetPayoutPKR)}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="flex justify-between text-slate-300">
                  <span>Escrow Protection Fee ({effectiveBuyerFeePct}%)</span>
                  <span className="font-mono font-bold text-amber-300">
                    +{formatPkr(breakdown.buyerFeePKR)}
                  </span>
                </div>
                {appliedGoldenEscrowDiscountPKR > 0 && rawGoldenEscrowDiscount && (
                  <div className="flex justify-between text-amber-200 font-semibold">
                    <span>
                      Golden Card Discount ({rawGoldenEscrowDiscount.discountPct}% OFF · capped at fee)
                    </span>
                    <span className="font-mono font-bold text-emerald-300">
                      -{formatPkr(appliedGoldenEscrowDiscountPKR)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-1.5 border-t border-white/10 text-xs font-extrabold">
                  <span className="text-white">Total You Pay to Escrow</span>
                  <span className="font-mono text-emerald-400">
                    {formatPkr(effectiveBuyerPayablePKR)}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Payment Source Selector (Shown ONLY when Buyer is paying) */}
          {isBuyerPayingNow && (
            <>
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
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-200">
                      Official Receiving Bank / Wallet Select Karein ({gateways.length} Active)
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2">
                    {gateways.map((gw, idx) => {
                      const isSelected = idx === selectedGatewayIdx;
                      return (
                        <div
                          key={`${gw.id}_${gw.accountNumberOrIBAN}_${idx}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => setSelectedGatewayIdx(idx)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedGatewayIdx(idx);
                            }
                          }}
                          className={`rounded-xl border p-2.5 transition cursor-pointer space-y-1.5 ${
                            isSelected
                              ? 'bg-emerald-500/10 border-emerald-400 ring-1 ring-emerald-400/50 shadow-md'
                              : 'bg-[#0F172A] border-[#334155] hover:border-emerald-400/45'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-white truncate">
                              {gw.bankName || gw.name}
                              <span className="text-[10px] font-semibold text-slate-400 ml-1">
                                ({gw.accountType})
                              </span>
                            </span>
                            <span
                              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full shrink-0 ${
                                isSelected
                                  ? 'bg-emerald-400 text-[#020617]'
                                  : 'bg-[#1E293B] text-slate-400'
                              }`}
                            >
                              {isSelected ? 'Selected ✓' : 'Select'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-slate-400">Title:</span>
                            <span className="font-bold text-slate-100 truncate">{gw.accountTitle}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 rounded-lg bg-[#020617] border border-[#334155] px-2.5 py-1.5">
                            <span className="text-xs font-mono font-extrabold text-emerald-300 break-all">
                              {gw.accountNumberOrIBAN}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopyAccount(idx);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-400/15 hover:bg-emerald-400/25 border border-emerald-400/40 text-emerald-200 text-[10px] font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              {copiedGwIdx === idx ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {copiedGwIdx === idx ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          {isSelected && gw.instructions && (
                            <p className="text-[10px] text-emerald-200/80 pt-0.5">{gw.instructions}</p>
                          )}
                        </div>
                      );
                    })}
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
                    <input
                      type="file"
                      accept="image/*"
                      onClick={flushDraft}
                      onChange={(e) => void handleReceipt(e)}
                      className="hidden"
                    />
                  </label>
                  {proofImage && (
                    <div className="rounded-lg bg-black border border-emerald-400/35 p-2 flex items-center justify-between gap-2">
                      <img
                        src={proofImage}
                        alt="Payment receipt preview"
                        className="h-20 w-auto max-w-[180px] object-contain rounded bg-black"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setProofImage('');
                          setProofName('');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[10px] font-bold cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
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
            onClick={handleCloseClean}
            className="h-10 px-4 rounded-xl border border-[#334155] text-slate-300 font-bold text-xs cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className={`flex-1 h-10 rounded-xl disabled:opacity-50 text-[#020617] font-extrabold text-xs cursor-pointer ${
              isSellerRequestMode
                ? 'bg-cyan-400 hover:bg-cyan-300'
                : 'bg-emerald-400 hover:bg-emerald-300'
            }`}
          >
            {submitting
              ? isSellerRequestMode
                ? 'Sending Deal Request...'
                : 'Creating Escrow Deal...'
              : isSellerRequestMode
                ? '📩 Send Safe Deal Request to Buyer'
                : paymentSource === 'WALLET_BALANCE'
                  ? `Pay ${formatPkr(effectiveBuyerPayablePKR)} from Wallet`
                  : `Submit Escrow Payment (${formatPkr(effectiveBuyerPayablePKR)})`}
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
  onMarkDealNotificationsSeen?: (dealId: string) => void;
  onPayAwaitingDeal: (deal: EscrowDeal) => void;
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
  onMarkDealNotificationsSeen,
  onPayAwaitingDeal,
  onClose,
  onNotify,
}) => {
  const authUid = auth.currentUser?.uid || '';
  const isSeller =
    deal.sellerUid === currentUid ||
    (Boolean(authUid) && deal.sellerUid === authUid) ||
    (currentUserEmail.length > 0 && deal.sellerEmail.toLowerCase() === currentUserEmail);
  const isBuyer =
    !isSeller &&
    (deal.buyerUid === currentUid ||
      (Boolean(authUid) && deal.buyerUid === authUid) ||
      (currentUserEmail.length > 0 && deal.buyerEmail.toLowerCase() === currentUserEmail));
  const isAdminStaff = isOwner || isAdmin;
  const isAdminObserver = isAdminStaff && !isSeller && !isBuyer;

  const buyerHasPaidEscrow =
    deal.status === 'ESCROW_HELD' ||
    deal.status === 'DELIVERED' ||
    deal.status === 'COMPLETED';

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

  interface RoomDraft {
    chatText: string;
    chatAttachment: string;
    chatAttachmentName: string;
    courierName: string;
    trackingId: string;
    deliveryNote: string;
    deliveryProof: string;
    deliveryFileName: string;
    showDisputeBox: boolean;
    disputeReason: string;
    appealProof: string;
    appealFileName: string;
  }

  const roomDraftKey = `boss_escrow_room_draft_v1_${deal.id}`;
  const savedRoomDraft = useMemo(() => loadSessionDraft<RoomDraft>(roomDraftKey), [roomDraftKey]);

  const [messages, setMessages] = useState<EscrowChatMessage[]>([]);
  const [chatText, setChatText] = useState(() => savedRoomDraft?.chatText ?? '');
  const [chatAttachment, setChatAttachment] = useState(() => savedRoomDraft?.chatAttachment ?? '');
  const [chatAttachmentName, setChatAttachmentName] = useState(
    () => savedRoomDraft?.chatAttachmentName ?? ''
  );
  const [sendingChat, setSendingChat] = useState(false);

  const [courierName, setCourierName] = useState(() => savedRoomDraft?.courierName ?? '');
  const [trackingId, setTrackingId] = useState(() => savedRoomDraft?.trackingId ?? '');
  const [deliveryNote, setDeliveryNote] = useState(() => savedRoomDraft?.deliveryNote ?? '');
  const [deliveryProof, setDeliveryProof] = useState(() => savedRoomDraft?.deliveryProof ?? '');
  const [deliveryFileName, setDeliveryFileName] = useState(
    () => savedRoomDraft?.deliveryFileName ?? ''
  );
  const [uploadingDelivery, setUploadingDelivery] = useState(false);

  const [buyerVerifiedChecked, setBuyerVerifiedChecked] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [releasing, setReleasing] = useState(false);

  const [showDisputeBox, setShowDisputeBox] = useState(() => Boolean(savedRoomDraft?.showDisputeBox));
  const [disputeReason, setDisputeReason] = useState(() => savedRoomDraft?.disputeReason ?? '');
  const [appealProof, setAppealProof] = useState(() => savedRoomDraft?.appealProof ?? '');
  const [appealFileName, setAppealFileName] = useState(() => savedRoomDraft?.appealFileName ?? '');
  const [raisingDispute, setRaisingDispute] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [localClearedDealTs, setLocalClearedDealTs] = useState<number>(() => {
    if (typeof window === 'undefined' || !currentUid) return 0;
    try {
      const raw = window.localStorage.getItem(`boss_cleared_deal_chat_v1_${currentUid}_${deal.id}`);
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  });
  const [confirmClearDealChat, setConfirmClearDealChat] = useState(false);
  const [adminShowFullDealLog, setAdminShowFullDealLog] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatInitRef = useRef(false);
  const seenChatIdsRef = useRef<Set<string>>(new Set());

  const flushRoomDraft = () => {
    saveSessionDraft<RoomDraft>(roomDraftKey, {
      chatText,
      chatAttachment,
      chatAttachmentName,
      courierName,
      trackingId,
      deliveryNote,
      deliveryProof,
      deliveryFileName,
      showDisputeBox,
      disputeReason,
      appealProof,
      appealFileName,
    });
  };

  useEffect(() => {
    flushRoomDraft();
  });

  const syncedDealIdRef = useRef<string | null>(null);
  const latestDealRef = useRef(deal);
  latestDealRef.current = deal;
  useEffect(() => {
    if (syncedDealIdRef.current === deal.id) return;
    syncedDealIdRef.current = deal.id;
    void claimSellerUidOnDeal(latestDealRef.current);
    onMarkDealNotificationsSeen?.(deal.id);
    void markDealNotificationsRead(deal.id);
  }, [deal.id, onMarkDealNotificationsSeen]);

  useEffect(() => {
    chatInitRef.current = false;
    seenChatIdsRef.current.clear();
    const unsub = observeEscrowDealMessages(deal.id, (nextMsgs) => {
      setMessages(nextMsgs);
      if (!chatInitRef.current) {
        nextMsgs.forEach((m) => seenChatIdsRef.current.add(m.id));
        chatInitRef.current = true;
        return;
      }
      let shouldAlert = false;
      nextMsgs.forEach((m) => {
        if (!seenChatIdsRef.current.has(m.id)) {
          seenChatIdsRef.current.add(m.id);
          const isFromMe =
            m.senderUid === currentUid || (Boolean(authUid) && m.senderUid === authUid);
          if (!isAdminObserver && m.senderRole !== 'system' && !isFromMe) {
            shouldAlert = true;
          }
        }
      });
      if (shouldAlert) {
        triggerRealtimeAlert('message');
      }
    });
    return () => unsub();
  }, [deal.id, currentUid, authUid, isAdminObserver]);

  const effectiveClearedDealMs = Math.max(
    localClearedDealTs,
    getUidTimestampFromMap(deal.clearedAtByUid, currentUid, authUid)
  );
  const visibleDealMessages = useMemo(() => {
    if (isAdminObserver || (isAdminStaff && adminShowFullDealLog) || effectiveClearedDealMs <= 0) {
      return messages;
    }
    return messages.filter((m) => m.createdAtMillis > effectiveClearedDealMs);
  }, [messages, isAdminObserver, isAdminStaff, adminShowFullDealLog, effectiveClearedDealMs]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleDealMessages.length]);

  const handleClearDealChatSide = () => {
    const maxMsgMs = messages.reduce((acc, m) => Math.max(acc, m.createdAtMillis || 0), 0);
    const cutoffMs = Math.max(Date.now(), maxMsgMs) + 1;
    setLocalClearedDealTs(cutoffMs);
    setConfirmClearDealChat(false);
    setAdminShowFullDealLog(false);
    if (typeof window !== 'undefined' && currentUid) {
      try {
        window.localStorage.setItem(
          `boss_cleared_deal_chat_v1_${currentUid}_${deal.id}`,
          String(cutoffMs)
        );
      } catch {
        // non-fatal
      }
    }
    void clearDealChatForUser(deal.id, cutoffMs);
    onNotify('Deal chat aapki taraf se clear ho gayi (Admin record mehfooz rahega).');
  };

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

          {/* Summary Strip (Clean 5% User-Focused Breakdown) */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5">
              <p className="text-[10px] text-slate-400">Deal Price</p>
              <p className="font-mono font-extrabold text-white">{formatPkr(deal.askingPricePKR)}</p>
            </div>
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5">
              <p className="text-[10px] text-slate-400">
                {isBuyer ? `Total (+${deal.buyerFeePct ?? 5}% Fee)` : `Escrow Fee (${deal.sellerFeePct ?? 5}%)`}
              </p>
              <p className="font-mono font-extrabold text-cyan-300">
                {isBuyer ? formatPkr(deal.totalBuyerPaidPKR) : `-${formatPkr(deal.sellerFeePKR)}`}
              </p>
            </div>
            <div className="rounded-xl bg-[#020617] border border-white/[0.08] p-2.5">
              <p className="text-[10px] text-slate-400">
                {isBuyer ? 'Buyer Status' : `Seller Gets (-${deal.sellerFeePct ?? 5}%)`}
              </p>
              <p className="font-mono font-extrabold text-emerald-400">
                {isBuyer ? badge.label.split(' ')[0] : formatPkr(deal.sellerNetPayoutPKR)}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#020617] border border-white/[0.07] p-3 text-[11px] space-y-1.5 text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 flex-wrap">
                <strong className="text-white">Buyer:</strong> {deal.buyerName} (
                {deal.buyerEmail || deal.buyerUid || 'Invited Buyer'})
                <RoleBadgePill badge={buyerRoleBadge} short />
                {deal.buyerUid && <PresencePill info={presenceMap[deal.buyerUid]} />}
              </span>
              <span className="text-slate-600">•</span>
              <span className="inline-flex items-center gap-1.5 flex-wrap">
                <strong className="text-white">Seller:</strong> {deal.sellerName} (
                {deal.sellerEmail || deal.sellerUid || 'Seller'})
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

          {/* AWAITING_BUYER_PAYMENT Call-to-Action */}
          {deal.status === 'AWAITING_BUYER_PAYMENT' && (
            isBuyer ? (
              <div className="rounded-xl bg-amber-500/15 border border-amber-400/55 p-3.5 space-y-2.5">
                <p className="text-xs font-extrabold text-amber-200 flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-amber-300" />
                  Seller ne Safe Deal Request bheji hai — Payment Lock Karein
                </p>
                <p className="text-[11px] text-slate-200 leading-relaxed">
                  Aapki payment Admin Escrow mein mehfooz rahegi jab tak Seller delivery na kar de aur aap Approve na karein.
                </p>
                <button
                  type="button"
                  onClick={() => onPayAwaitingDeal(deal)}
                  className="w-full h-10 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#020617] font-black text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  🔒 Pay &amp; Lock Escrow ({formatPkr(deal.totalBuyerPaidPKR)})
                </button>
              </div>
            ) : (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/40 px-3.5 py-2.5 text-[11px] font-semibold text-amber-100">
                ⏳ <strong className="text-amber-300">Waiting for Buyer Payment:</strong> Buyer ko deal request bhej di gayi hai. Jaise hi Buyer payment lock karega, aapko notification mil jayegi — tab aap delivery start karenge.
              </div>
            )
          )}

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
                      className="h-20 w-28 object-contain rounded-lg border border-white/20 bg-black shrink-0"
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
                    onClick={flushRoomDraft}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      try {
                        const url = await fileToCompressedDataUrl(f);
                        setDeliveryProof(url);
                        setDeliveryFileName(f.name);
                      } catch (err) {
                        setActionError(err instanceof Error ? err.message : 'Photo load nahi ho saki.');
                      } finally {
                        e.target.value = '';
                      }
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
              {deliveryProof && (
                <div className="rounded-lg bg-black border border-cyan-400/35 p-2 flex items-center justify-between gap-2">
                  <img
                    src={deliveryProof}
                    alt="Delivery proof preview"
                    className="h-20 w-auto max-w-[180px] object-contain rounded bg-black"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setDeliveryProof('');
                      setDeliveryFileName('');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[10px] font-bold cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}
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
            <div className="px-3 py-2 border-b border-[#334155] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-white flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                Live Deal Room Chat (Buyer • Seller • Admin)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {isAdminStaff && !isAdminObserver && effectiveClearedDealMs > 0 && (
                  <button
                    type="button"
                    onClick={() => setAdminShowFullDealLog((v) => !v)}
                    className="text-[10px] font-extrabold text-purple-200 px-2 py-1 rounded-md bg-purple-500/20 border border-purple-400/40 cursor-pointer"
                  >
                    {adminShowFullDealLog ? 'Hide Cleared' : 'Admin Log (Full)'}
                  </button>
                )}
                {(isBuyer || isSeller) && visibleDealMessages.length > 0 && (
                  confirmClearDealChat ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleClearDealChatSide}
                        className="text-[10px] font-extrabold text-white px-2 py-1 rounded-md bg-red-500 hover:bg-red-400 cursor-pointer"
                      >
                        Confirm Clear?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearDealChat(false)}
                        className="text-[10px] font-bold text-slate-300 px-1.5 py-1 rounded-md bg-white/10 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearDealChat(true)}
                      title="Apni taraf se chat clear karein (Admin record mehfooz rahega)"
                      className="text-[10px] font-extrabold text-slate-300 hover:text-red-300 px-2 py-1 rounded-md bg-[#1E293B] border border-[#334155] hover:border-red-400/45 cursor-pointer inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" /> Clear Chat
                    </button>
                  )
                )}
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
                      onClick={flushRoomDraft}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const url = await fileToCompressedDataUrl(f);
                          setAppealProof(url);
                          setAppealFileName(f.name);
                        } catch (err) {
                          setActionError(err instanceof Error ? err.message : 'Photo load nahi ho saki.');
                        } finally {
                          e.target.value = '';
                        }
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
                {appealProof && (
                  <div className="rounded-lg bg-black border border-red-400/35 p-2 flex items-center justify-between gap-2">
                    <img
                      src={appealProof}
                      alt="Appeal proof preview"
                      className="h-20 w-auto max-w-[180px] object-contain rounded bg-black"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setAppealProof('');
                        setAppealFileName('');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[10px] font-bold cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="h-52 overflow-y-auto p-3 space-y-2">
              {visibleDealMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 text-[11px] px-4">
                  <p className="font-bold text-slate-300">
                    {effectiveClearedDealMs > 0
                      ? 'Aapki taraf se purani chat clear ho chuki hai.'
                      : 'Abhi koi message nahi hai.'}
                  </p>
                  {effectiveClearedDealMs > 0 && (
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Naye messages yahan show honge • Admin security record hamesha mehfooz rehta hai.
                    </p>
                  )}
                </div>
              ) : (
                visibleDealMessages.map((m) => {
                  const isSystem = m.senderRole === 'system';
                  const isMine =
                    (m.senderUid === currentUid || (Boolean(authUid) && m.senderUid === authUid)) &&
                    !isSystem;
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
                })
              )}
              <div ref={chatEndRef} />
            </div>

            {chatAttachment && (
              <div className="px-3 py-1.5 border-t border-[#334155] bg-[#0B1221] flex items-center justify-between gap-2 text-[10px]">
                <span className="inline-flex items-center gap-2 text-emerald-300 font-bold truncate">
                  <img
                    src={chatAttachment}
                    alt="Attachment preview"
                    className="h-10 w-10 rounded object-contain bg-black border border-emerald-400/35 shrink-0"
                  />
                  <span className="truncate">Photo ready: {chatAttachmentName || 'image'}</span>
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
                  onClick={flushRoomDraft}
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

/* ---------------- PRE-PURCHASE BUYER-SELLER INQUIRY CHAT MODAL ---------------- */

interface InquiryDraft {
  text: string;
  attachment: string;
  attachmentName: string;
}

const PrePurchaseInquiryModal: React.FC<{
  initialListing?: MarketplaceListing;
  initialInquiry?: ListingInquiry;
  allListings: MarketplaceListing[];
  allInquiries: ListingInquiry[];
  currentUid: string;
  currentUserName: string;
  currentUserEmail: string;
  isOwner?: boolean;
  isAdmin?: boolean;
  ownerEmails?: string[];
  presenceMap: Record<string, UserPresenceInfo>;
  clearedInquiryAtMap?: Record<string, number>;
  onMarkInquirySeen?: (inquiryId: string, upToMillis?: number) => void;
  onClearInquiryChat?: (inquiryId: string, upToMillis?: number) => void;
  onClose: () => void;
  onBuyNow: (listing: MarketplaceListing) => void;
  onNotify: (msg: string) => void;
}> = ({
  initialListing,
  initialInquiry,
  allListings,
  allInquiries,
  currentUid,
  currentUserName,
  currentUserEmail,
  isOwner = false,
  isAdmin = false,
  ownerEmails,
  presenceMap,
  clearedInquiryAtMap,
  onMarkInquirySeen,
  onClearInquiryChat,
  onClose,
  onBuyNow,
  onNotify,
}) => {
  const authUid = auth.currentUser?.uid || '';
  const listingId = initialListing?.id || initialInquiry?.listingId || '';
  const liveListing = useMemo(
    () => allListings.find((l) => l.id === listingId) || initialListing,
    [allListings, listingId, initialListing]
  );

  const sellerUid = liveListing?.sellerUid || initialInquiry?.sellerUid || '';
  const sellerName = liveListing?.sellerName || initialInquiry?.sellerName || 'Seller';
  const sellerEmail = liveListing?.sellerEmail || initialInquiry?.sellerEmail || '';
  const isSeller =
    sellerUid === currentUid ||
    (Boolean(authUid) && sellerUid === authUid) ||
    (currentUserEmail.length > 0 && sellerEmail.toLowerCase() === currentUserEmail);

  const buyerUid = initialInquiry?.buyerUid || (isSeller ? '' : currentUid);
  const isBuyer =
    !isSeller &&
    (buyerUid === currentUid ||
      (Boolean(authUid) && buyerUid === authUid) ||
      (currentUserEmail.length > 0 &&
        (initialInquiry?.buyerEmail || '').toLowerCase() === currentUserEmail));
  const isAdminStaff = isOwner || isAdmin;
  const isAdminObserver = isAdminStaff && !isSeller && Boolean(initialInquiry) && !isBuyer;
  const inquiryId =
    initialInquiry?.id ||
    (listingId && buyerUid ? getListingInquiryId(listingId, buyerUid) : '');

  const liveInquiry = useMemo(
    () => allInquiries.find((q) => q.id === inquiryId) || initialInquiry,
    [allInquiries, inquiryId, initialInquiry]
  );

  const buyerName = liveInquiry?.buyerName || currentUserName;
  const buyerEmail = liveInquiry?.buyerEmail || currentUserEmail;

  const listingTitle = liveListing?.title || liveInquiry?.listingTitle || 'Marketplace Ad';
  const listingPrice = liveListing?.askingPricePKR ?? liveInquiry?.listingPricePKR ?? 0;
  const liveStock = liveListing?.stockQuantity ?? liveInquiry?.stockQuantity ?? 1;
  const isOutOfStock = liveStock <= 0;
  const deliveryLabel = formatEscrowDeliveryTimeLabel(
    liveListing?.deliveryTimeHours ?? liveInquiry?.deliveryTimeHours,
    liveListing?.deliveryTimeLabel ?? liveInquiry?.deliveryTimeLabel
  );
  const counterpartyUid = isSeller ? buyerUid : sellerUid;
  const counterpartyName = isSeller ? buyerName : sellerName;
  const counterpartyEmail = isSeller ? buyerEmail : sellerEmail;

  const inqDraftKey = `boss_escrow_inq_draft_v1_${inquiryId || listingId || 'new'}`;
  const savedInqDraft = useMemo(() => loadSessionDraft<InquiryDraft>(inqDraftKey), [inqDraftKey]);

  const [messages, setMessages] = useState<ListingInquiryMessage[]>([]);
  const [pendingLocalMsgs, setPendingLocalMsgs] = useState<ListingInquiryMessage[]>([]);
  const [ackedMsgIds, setAckedMsgIds] = useState<Record<string, true>>({});
  const [threadCreatedLocally, setThreadCreatedLocally] = useState(false);
  const [text, setText] = useState(() => savedInqDraft?.text ?? '');
  const [attachment, setAttachment] = useState(() => savedInqDraft?.attachment ?? '');
  const [attachmentName, setAttachmentName] = useState(() => savedInqDraft?.attachmentName ?? '');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [localClearedInqTs, setLocalClearedInqTs] = useState(0);
  const [confirmClearChat, setConfirmClearChat] = useState(false);
  const [adminShowFullLog, setAdminShowFullLog] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inqInitRef = useRef(false);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());

  const flushInqDraft = () => {
    saveSessionDraft<InquiryDraft>(inqDraftKey, { text, attachment, attachmentName });
  };

  useEffect(() => {
    flushInqDraft();
  });

  const threadActive = Boolean(liveInquiry || threadCreatedLocally);

  useEffect(() => {
    if (inquiryId && (isBuyer || isSeller)) {
      onMarkInquirySeen?.(inquiryId, liveInquiry?.lastMessageAtMillis || Date.now());
    }
  }, [inquiryId, liveInquiry?.lastMessageAtMillis, isBuyer, isSeller, onMarkInquirySeen]);

  useEffect(() => {
    if (!inquiryId || !threadActive) {
      setMessages([]);
      inqInitRef.current = false;
      seenMsgIdsRef.current.clear();
      return;
    }
    inqInitRef.current = false;
    seenMsgIdsRef.current.clear();
    const unsub = observeListingInquiryMessages(inquiryId, (nextMsgs) => {
      setMessages(nextMsgs);
      const maxMsgMs = nextMsgs.reduce((acc, m) => Math.max(acc, m.createdAtMillis || 0), 0);
      if (isBuyer || isSeller) {
        onMarkInquirySeen?.(inquiryId, Math.max(Date.now(), maxMsgMs));
      }
      if (!inqInitRef.current) {
        nextMsgs.forEach((m) => seenMsgIdsRef.current.add(m.id));
        inqInitRef.current = true;
        return;
      }
      let shouldAlert = false;
      nextMsgs.forEach((m) => {
        if (!seenMsgIdsRef.current.has(m.id)) {
          seenMsgIdsRef.current.add(m.id);
          const isFromMe =
            m.senderUid === currentUid || (Boolean(authUid) && m.senderUid === authUid);
          if (!isAdminObserver && !isFromMe) {
            shouldAlert = true;
          }
        }
      });
      if (shouldAlert) {
        triggerRealtimeAlert('message');
      }
    });
    return () => unsub();
  }, [inquiryId, threadActive, currentUid, authUid, isBuyer, isSeller, isAdminObserver, onMarkInquirySeen]);

  const myClearedAt = Math.max(
    localClearedInqTs,
    (inquiryId && clearedInquiryAtMap?.[inquiryId]) || 0,
    getUidTimestampFromMap(liveInquiry?.clearedAtByUid, currentUid, authUid)
  );

  const visibleMessages = useMemo(() => {
    const base =
      isAdminObserver || (isAdminStaff && adminShowFullLog) || myClearedAt <= 0
        ? messages
        : messages.filter((m) => m.createdAtMillis > myClearedAt);
    if (pendingLocalMsgs.length === 0) return base;
    return [...base, ...pendingLocalMsgs];
  }, [messages, pendingLocalMsgs, isAdminObserver, isAdminStaff, adminShowFullLog, myClearedAt]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleMessages.length]);

  const handleClearInquirySide = () => {
    if (!inquiryId) return;
    const maxMsgMs = messages.reduce(
      (acc, m) => Math.max(acc, m.createdAtMillis || 0),
      liveInquiry?.lastMessageAtMillis || 0
    );
    const cutoffMs = Math.max(Date.now(), maxMsgMs);
    setLocalClearedInqTs(cutoffMs + 1);
    setConfirmClearChat(false);
    setAdminShowFullLog(false);
    if (onClearInquiryChat) {
      onClearInquiryChat(inquiryId, cutoffMs);
    } else {
      void clearInquiryChatForUser(inquiryId, cutoffMs + 1);
    }
    onNotify('Chat aapki taraf se clear ho gayi — Admin record mehfooz rahega.');
  };

  const handleSend = async () => {
    if (!inquiryId || (!text.trim() && !attachment)) return;
    const draftText = text;
    const draftAttachment = attachment;
    const draftAttachmentName = attachmentName;
    const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const senderRole: 'buyer' | 'seller' | 'admin' = isSeller
      ? 'seller'
      : isAdminObserver
        ? 'admin'
        : 'buyer';
    const optimisticMsg: ListingInquiryMessage = {
      id: tempId,
      inquiryId,
      listingId,
      senderUid: authUid || currentUid,
      senderName: currentUserName,
      senderEmail: currentUserEmail,
      senderRole,
      text: draftText.trim() || '📷 Photo attached',
      attachmentUrl: draftAttachment || undefined,
      createdAtMillis: Date.now(),
      isPending: true,
    };
    const wasThreadActive = threadActive;
    setSending(true);
    setErr(null);
    setPendingLocalMsgs((prev) => [...prev, optimisticMsg]);
    try {
      const committedMsgId = await sendListingInquiryMessage({
        inquiryId,
        listingId,
        listingTitle,
        listingPricePKR: listingPrice,
        listingImageUrl: liveListing?.proofImageUrl || liveInquiry?.listingImageUrl,
        isPhysical: liveListing?.isPhysical ?? liveInquiry?.isPhysical ?? false,
        stockQuantity: liveStock,
        deliveryTimeHours: liveListing?.deliveryTimeHours ?? liveInquiry?.deliveryTimeHours,
        deliveryTimeLabel: deliveryLabel,
        buyerUid,
        buyerName,
        buyerEmail,
        sellerUid,
        sellerName,
        sellerEmail,
        senderRole,
        senderName: currentUserName,
        senderEmail: currentUserEmail,
        text: draftText,
        attachmentUrl: draftAttachment || undefined,
        knownExists: wasThreadActive,
      });
      setAckedMsgIds((prev) => ({ ...prev, [committedMsgId]: true }));
      setPendingLocalMsgs((prev) => prev.filter((m) => m.id !== tempId));
      setThreadCreatedLocally(true);
      setText('');
      setAttachment('');
      setAttachmentName('');
    } catch (e) {
      // Revert local optimistic state on failed write and preserve user's draft
      setPendingLocalMsgs((prev) => prev.filter((m) => m.id !== tempId));
      if (!wasThreadActive) {
        setThreadCreatedLocally(false);
      }
      setText((cur) => (cur.trim() ? cur : draftText));
      if (draftAttachment) {
        setAttachment((cur) => cur || draftAttachment);
        setAttachmentName((cur) => cur || draftAttachmentName);
      }
      const msg = e instanceof Error ? e.message : 'Message send nahi ho saka.';
      setErr(msg);
      onNotify(msg);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
      <div className="w-full max-w-xl rounded-2xl bg-[#0F172A] border border-cyan-400/45 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Mobile-first Header with horizontal badge row + Direct Buy Now & Lock Payment CTA */}
        <div className="px-3.5 sm:px-5 py-3 border-b border-[#334155] bg-[#0B1221] space-y-2">
          {/* Row 1: Badges in a clean horizontal row + Close button */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="text-[10px] font-black px-2 py-0.5 rounded bg-cyan-400/15 border border-cyan-400/40 text-cyan-200 whitespace-nowrap shrink-0">
                Pre-Purchase Inquiry
              </span>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded border whitespace-nowrap shrink-0 ${
                  isOutOfStock
                    ? 'bg-red-500/15 text-red-300 border-red-400/45'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40'
                }`}
              >
                {isOutOfStock ? 'Out of Stock' : `In Stock: ${liveStock}`}
              </span>
              <span className="text-[10px] font-bold text-slate-300 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] whitespace-nowrap shrink-0">
                <Clock className="w-3 h-3 text-cyan-400 shrink-0" />
                {deliveryLabel}
              </span>
              {isAdminObserver && (
                <span className="text-[10px] font-black px-2 py-0.5 rounded bg-purple-500/20 border border-purple-400/45 text-purple-200 whitespace-nowrap shrink-0">
                  Admin View
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1 -mt-0.5 -mr-1 shrink-0 cursor-pointer"
              aria-label="Close inquiry chat"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Row 2: Listing Title & Price */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <h3 className="text-sm sm:text-base font-extrabold text-white leading-snug min-w-0 truncate">
              {listingTitle}
            </h3>
            <span className="text-xs sm:text-sm font-mono font-extrabold text-emerald-400 whitespace-nowrap shrink-0">
              {formatPkr(listingPrice)}
            </span>
          </div>

          {/* Row 3: Seller / Buyer Info + Role & Presence Pills + Per-User Clear Chat */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              {isAdminObserver ? (
                <>
                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                    Buyer: <strong className="text-cyan-200">{buyerName}</strong>
                  </span>
                  <span className="text-slate-600">↔</span>
                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                    Seller: <strong className="text-amber-200">{sellerName}</strong>
                  </span>
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  <span className="whitespace-nowrap">
                    {isSeller ? 'Buyer:' : 'Seller:'}{' '}
                    <strong className="text-white">{counterpartyName}</strong>
                  </span>
                  <RoleBadgePill
                    short
                    badge={computeUserRoleBadge({
                      email: counterpartyEmail,
                      ownerEmails,
                    })}
                  />
                  {counterpartyUid && <PresencePill info={presenceMap[counterpartyUid]} compact />}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isAdminStaff && !isAdminObserver && myClearedAt > 0 && (
                <button
                  type="button"
                  onClick={() => setAdminShowFullLog((v) => !v)}
                  className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-purple-500/20 border border-purple-400/45 text-purple-200 cursor-pointer whitespace-nowrap"
                >
                  {adminShowFullLog ? 'Hide Cleared' : 'Admin Log'}
                </button>
              )}
              {(isBuyer || isSeller) && !isAdminObserver && threadActive && visibleMessages.length > 0 && (
                confirmClearChat ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleClearInquirySide}
                      className="px-2 py-0.5 rounded bg-red-500 hover:bg-red-400 text-white text-[10px] font-extrabold cursor-pointer whitespace-nowrap"
                    >
                      Confirm Clear?
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearChat(false)}
                      className="px-1.5 py-0.5 rounded bg-white/10 text-slate-300 text-[10px] font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearChat(true)}
                    title="Apni taraf se chat clear karein (Admin record mehfooz rahega)"
                    className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-[#1E293B] hover:bg-red-500/20 border border-[#334155] hover:border-red-400/50 text-slate-300 hover:text-red-300 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" /> Clear Chat
                  </button>
                )
              )}
            </div>
          </div>

          {/* Row 4: Full-width Buy Now CTA on mobile */}
          {!isSeller && !isAdminObserver && liveListing && liveListing.status === 'ACTIVE' && (
            <button
              type="button"
              disabled={isOutOfStock}
              onClick={() => onBuyNow(liveListing)}
              className="w-full h-9 px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-red-950/70 disabled:text-red-300 disabled:border disabled:border-red-400/40 disabled:cursor-not-allowed text-[#020617] font-black text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 shrink-0" />
              {isOutOfStock ? 'Out of Stock' : 'Buy Now & Lock Payment'}
            </button>
          )}
        </div>

        {/* Mandatory Escrow Safety Reminder */}
        <div className="mx-4 mt-3 rounded-xl bg-amber-500/15 border border-amber-400/50 px-3 py-2 text-[11px] text-amber-100 font-semibold leading-snug flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>
            Sawal-jawab ke baad payment hamesha &ldquo;Buy Now / Lock Safe Deal&rdquo; button se hi
            lock karein — direct bahar payment na bhejein
          </span>
        </div>

        {/* Message List */}
        <div className="p-4 flex-1 overflow-y-auto space-y-2.5 min-h-[240px] max-h-[46vh]">
          {visibleMessages.length === 0 ? (
            <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center text-slate-400 space-y-1.5 px-4">
              <MessageSquare className="w-7 h-7 text-cyan-400/70" />
              <p className="text-xs font-bold text-slate-200">
                {myClearedAt > 0
                  ? 'Aapki taraf se chat clear ho chuki hai'
                  : 'Seller se pehle sawal-jawab poochein'}
              </p>
              <p className="text-[11px] text-slate-400 max-w-sm">
                {myClearedAt > 0
                  ? 'Naya message aane par chat yahan dobara show hogi. Admin verification record mehfooz rehta hai.'
                  : 'Item condition, analytics, warranty ya handover details confirm karein — phir upar "Buy Now & Lock Payment" dabakar safe escrow deal shuru karein.'}
              </p>
            </div>
          ) : (
            visibleMessages.map((m) => {
              const isMine =
                m.senderUid === currentUid || (Boolean(authUid) && m.senderUid === authUid);
              const isAcked = Boolean(ackedMsgIds[m.id]);
              const isWaitingAck =
                isMine && !isAcked && (Boolean(m.isPending) || m.id.startsWith('tmp_'));
              const isConfirmedSent = isMine && !isWaitingAck;
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-3 py-2 text-[11px] space-y-1 ${
                      m.senderRole === 'admin'
                        ? 'bg-purple-500/20 border border-purple-400/45 text-purple-50'
                        : isMine
                          ? isWaitingAck
                            ? 'bg-amber-500/15 border border-amber-400/35 text-amber-50'
                            : 'bg-emerald-500/20 border border-emerald-400/40 text-white'
                          : 'bg-[#1E293B] border border-[#334155] text-slate-100'
                    }`}
                  >
                    <div
                      className={`flex items-center gap-1.5 text-[9px] font-extrabold uppercase ${
                        m.senderRole === 'admin' ? 'text-purple-300' : 'text-cyan-300'
                      }`}
                    >
                      <span>
                        {m.senderName} ({m.senderRole})
                      </span>
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap break-words">{m.text}</p>
                    {m.attachmentUrl && (
                      <img
                        src={m.attachmentUrl}
                        alt="Inquiry attachment"
                        className="mt-1.5 max-h-40 rounded-lg border border-white/15 object-contain bg-black"
                      />
                    )}
                    {isMine && (
                      <div className="flex justify-end pt-0.5 text-[9px] font-bold">
                        {isWaitingAck ? (
                          <span className="text-amber-300">Sending...</span>
                        ) : isConfirmedSent ? (
                          <span className="text-emerald-300">Sent ✓</span>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {attachment && (
          <div className="mx-4 mb-2 px-3 py-1.5 rounded-lg border border-emerald-400/35 bg-[#0B1221] flex items-center justify-between gap-2 text-[10px]">
            <span className="inline-flex items-center gap-2 text-emerald-300 font-bold truncate">
              <img
                src={attachment}
                alt="Attachment preview"
                className="h-10 w-10 rounded object-contain bg-black border border-emerald-400/35 shrink-0"
              />
              <span className="truncate">Photo ready: {attachmentName || 'image'}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setAttachment('');
                setAttachmentName('');
              }}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {err && (
          <div className="mx-4 mb-2 rounded-xl bg-red-950/90 border border-red-400 p-2 text-red-100 text-[11px] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{err}</span>
          </div>
        )}

        {/* Composer */}
        <div className="p-3 border-t border-[#334155] bg-[#0B1221] flex items-center gap-2">
          <label
            className="h-9 w-9 rounded-lg bg-[#1E293B] border border-[#334155] hover:border-cyan-400 text-cyan-300 flex items-center justify-center cursor-pointer shrink-0"
            title="Attach photo"
          >
            <ImagePlus className="w-4 h-4" />
            <input
              type="file"
              accept="image/*"
              onClick={flushInqDraft}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const url = await fileToCompressedDataUrl(f);
                  setAttachment(url);
                  setAttachmentName(f.name);
                } catch (eImg) {
                  setErr(eImg instanceof Error ? eImg.message : 'Photo load nahi ho saki.');
                }
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              isAdminObserver
                ? 'Admin note ya reply likhein...'
                : isSeller
                  ? 'Buyer ke sawal ka jawab likhein...'
                  : 'Seller se item/channel ke bare mein sawal poochein...'
            }
            className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#020617] border border-[#334155] text-white text-xs outline-none focus:border-cyan-400"
          />
          <button
            type="button"
            disabled={sending || (!text.trim() && !attachment)}
            onClick={() => void handleSend()}
            className="h-9 px-3.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-[#020617] font-extrabold text-xs inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer"
          >
            <Send className="w-3.5 h-3.5 shrink-0" />
            Send
          </button>
        </div>
      </div>
    </div>
  );
};

export default EscrowMarketplaceScreen;
