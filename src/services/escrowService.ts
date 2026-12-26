import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  Unsubscribe,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  ensureFirebaseAuth,
  handleFirestoreError,
  logFirestorePermissionSummary,
  OperationType,
  safeSetDoc as setDoc,
  safeUpdateDoc as updateDoc,
  safeWriteBatch as writeBatch,
} from '../firebase';
import { safeNum, safeStr } from '../utils/crypto';
import { invalidateSwrCache, swrFetch } from '../utils/swrCache';
import {
  assertNotBlockedAccount,
  buildSyncDownwardBalanceUpdate,
  getActiveLinkedUids,
  getCachedPlatformMainSettings,
  getReferrerAuthorityRole,
  isCloudUserVerified,
  isCurrentAccountBlocked,
  isNetworkOnline,
  resolveActiveCanonicalUid,
  resolveAuthoritativeBalanceFromDocs,
} from './firestoreService';
import {
  AppNotification,
  calculateEscrowBreakdown,
  EscrowCategory,
  EscrowChatMessage,
  EscrowDeal,
  EscrowDealStatus,
  EscrowPaymentSource,
  formatEscrowDeliveryTimeLabel,
  GoldenCardTierKey,
  ListingInquiry,
  ListingInquiryMessage,
  MarketplaceListing,
  MarketplaceListingStatus,
  normalizeTransactionId,
  SellerReview,
  UserPresenceInfo,
} from '../types/models';

const OWNER_LEDGER_EMAIL = 'ssaboor2t@gmail.com';

function tsToMillis(val: unknown, fallback = Date.now()): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object') {
    if ('toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
      const ms = Number((val as { toMillis: () => number }).toMillis());
      if (Number.isFinite(ms)) return ms;
    }
    if ('seconds' in val) {
      const secs = Number((val as { seconds?: unknown }).seconds);
      if (Number.isFinite(secs)) return secs * 1000;
    }
    if ('_seconds' in val) {
      const secs = Number((val as { _seconds?: unknown })._seconds);
      if (Number.isFinite(secs)) return secs * 1000;
    }
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function parseUidTimestampMap(rawVal: unknown): Record<string, number> | undefined {
  if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) return undefined;
  const out: Record<string, number> = {};
  Object.entries(rawVal as Record<string, unknown>).forEach(([k, v]) => {
    const cleanKey = k.trim();
    if (cleanKey && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[cleanKey] = v;
    }
  });
  return Object.keys(out).length > 0 ? out : undefined;
}

export function getUidTimestampFromMap(
  map: Record<string, number> | undefined,
  ...uids: Array<string | null | undefined>
): number {
  if (!map) return 0;
  let max = 0;
  uids.forEach((id) => {
    const key = (id || '').trim();
    if (key && typeof map[key] === 'number' && Number.isFinite(map[key])) {
      max = Math.max(max, map[key]);
    }
  });
  return max;
}

export function isInquiryParticipantForUser(
  inq: Pick<ListingInquiry, 'buyerUid' | 'buyerEmail' | 'sellerUid' | 'sellerEmail'>,
  uid: string | null | undefined,
  email?: string | null,
  authUid?: string | null
): boolean {
  const cleanUid = (uid || '').trim();
  const cleanAuthUid = (authUid || '').trim();
  const cleanEmail = (email || '').trim().toLowerCase();
  const matchesUid = (target?: string) => {
    const t = (target || '').trim();
    return Boolean(t && ((cleanUid && t === cleanUid) || (cleanAuthUid && t === cleanAuthUid)));
  };
  if (matchesUid(inq.buyerUid) || matchesUid(inq.sellerUid)) return true;
  if (
    cleanEmail &&
    ((inq.buyerEmail && inq.buyerEmail.toLowerCase() === cleanEmail) ||
      (inq.sellerEmail && inq.sellerEmail.toLowerCase() === cleanEmail))
  ) {
    return true;
  }
  return false;
}

function normalizeEscrowCategory(raw: unknown): Exclude<EscrowCategory, EscrowCategory.ALL> {
  const s = safeStr(raw).toUpperCase();
  const allowed: Array<Exclude<EscrowCategory, EscrowCategory.ALL>> = [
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
  return allowed.find((c) => c === s) ?? EscrowCategory.OTHER_CUSTOM;
}

function normalizeListingStatus(rawStatus: unknown): MarketplaceListingStatus {
  const s = safeStr(rawStatus, 'pending_approval').trim().toUpperCase();
  if (s === 'ACTIVE' || s === 'APPROVED' || s === 'LIVE') return 'ACTIVE';
  if (s === 'SOLD') return 'SOLD';
  if (s === 'REJECTED' || s === 'DECLINED') return 'REJECTED';
  return 'PENDING_REVIEW';
}

function mapDocToListing(id: string, raw: Record<string, unknown>): MarketplaceListing {
  const asking = safeNum(raw.askingPricePKR, 0);
  const breakdown = calculateEscrowBreakdown(asking);
  const status: MarketplaceListingStatus = normalizeListingStatus(raw.status);
  const isPhysical = Boolean(raw.isPhysical);
  const rawStock = raw.stockQuantity ?? raw.stock ?? raw.availableStock ?? raw.quantity;
  const stockQuantity =
    typeof rawStock === 'number' && Number.isFinite(rawStock)
      ? Math.max(0, Math.floor(rawStock))
      : status === 'SOLD'
        ? 0
        : 1;
  const deliveryTimeHours =
    typeof raw.deliveryTimeHours === 'number' &&
    Number.isFinite(raw.deliveryTimeHours) &&
    raw.deliveryTimeHours >= 1
      ? Math.round(raw.deliveryTimeHours)
      : isPhysical
        ? 48
        : 24;
  const deliveryTimeLabel = formatEscrowDeliveryTimeLabel(
    deliveryTimeHours,
    safeStr(raw.deliveryTimeLabel || raw.deliveryTime)
  );

  const rawProof = safeStr(raw.proofImageUrl);
  const rawImgUrl = safeStr(raw.imageUrl);
  const rawImages = Array.isArray(raw.images)
    ? raw.images
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
        .slice(0, 5)
    : Array.isArray(raw.proofImages)
      ? raw.proofImages
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim())
          .slice(0, 5)
      : [];
  const mergedImages =
    rawImages.length > 0
      ? rawImages
      : rawProof
        ? [rawProof]
        : rawImgUrl
          ? [rawImgUrl]
          : [];
  const primaryImage = mergedImages[0] || rawProof || rawImgUrl;

  return {
    id,
    sellerUid: safeStr(raw.sellerUid || raw.sellerId || raw.ownerUid),
    sellerName: safeStr(raw.sellerName, 'Boss Seller'),
    sellerEmail: safeStr(raw.sellerEmail).toLowerCase(),
    category: normalizeEscrowCategory(raw.category),
    title: safeStr(raw.title, 'Untitled Listing'),
    specs: safeStr(raw.specs),
    isPhysical,
    askingPricePKR: asking,
    sellerFeePKR: safeNum(raw.sellerFeePKR, breakdown.sellerFeePKR),
    sellerNetPayoutPKR: safeNum(raw.sellerNetPayoutPKR, breakdown.sellerNetPayoutPKR),
    stockQuantity,
    deliveryTimeHours,
    deliveryTimeLabel,
    previewUrl: safeStr(raw.previewUrl) || undefined,
    description: safeStr(raw.description),
    proofImageUrl: primaryImage,
    imageUrl: rawImgUrl || primaryImage || undefined,
    images: mergedImages.length > 0 ? mergedImages : undefined,
    status,
    rejectionReason: safeStr(raw.rejectionReason) || undefined,
    createdAtMillis: tsToMillis(raw.createdAt),
    updatedAtMillis: tsToMillis(raw.updatedAt ?? raw.createdAt),
  };
}

function mapDocToDeal(id: string, raw: Record<string, unknown>): EscrowDeal {
  const asking = safeNum(raw.askingPricePKR, 0);
  const breakdown = calculateEscrowBreakdown(asking);
  const stRaw = safeStr(raw.status, 'PAYMENT_VERIFYING').toUpperCase();
  const validStatuses: EscrowDealStatus[] = [
    'AWAITING_BUYER_PAYMENT',
    'PAYMENT_VERIFYING',
    'ESCROW_HELD',
    'DELIVERED',
    'COMPLETED',
    'DISPUTED',
    'REFUNDED',
    'CANCELLED',
  ];
  const normalizedStRaw =
    stRaw === 'RELEASED'
      ? 'COMPLETED'
      : stRaw === 'AWAITING_PAYMENT'
        ? 'AWAITING_BUYER_PAYMENT'
        : stRaw;
  const status: EscrowDealStatus =
    validStatuses.find((v) => v === normalizedStRaw) ?? 'PAYMENT_VERIFYING';

  const paySrcRaw = safeStr(raw.paymentSource, 'BANK_TRANSFER').toUpperCase();
  const paymentSource: EscrowPaymentSource =
    paySrcRaw === 'WALLET_BALANCE' ? 'WALLET_BALANCE' : 'BANK_TRANSFER';

  const roleRaw = safeStr(raw.disputeRaisedByRole).toLowerCase();
  const rawDeliveryUrls = Array.isArray(raw.deliveryProofUrls)
    ? raw.deliveryProofUrls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    : [];

  return {
    id,
    dealType:
      safeStr(raw.dealType) === 'DIRECT_PRIVATE' || safeStr(raw.dealType).toLowerCase() === 'direct'
        ? 'DIRECT_PRIVATE'
        : 'LISTING',
    listingId: safeStr(raw.listingId) || undefined,
    category: normalizeEscrowCategory(raw.category),
    title: safeStr(raw.title, 'Escrow Deal'),
    deliveryTerms: safeStr(raw.deliveryTerms),
    deliveryTimeLabel: safeStr(raw.deliveryTimeLabel || raw.deliveryTime) || undefined,
    previewUrl: safeStr(raw.previewUrl) || undefined,
    isPhysical: Boolean(raw.isPhysical),
    buyerCity: safeStr(raw.buyerCity) || undefined,
    buyerAddress: safeStr(raw.buyerAddress || raw.shippingAddress) || undefined,
    buyerPhone: safeStr(raw.buyerPhone || raw.receiverPhone) || undefined,
    courierName: safeStr(raw.courierName) || undefined,
    trackingId: safeStr(raw.trackingId || raw.courierTrackingId) || undefined,
    courierSlipImage: safeStr(raw.courierSlipImage || raw.dispatchSlipUrl) || undefined,
    buyerUid: safeStr(raw.buyerUid || raw.buyerId),
    buyerName: safeStr(raw.buyerName, 'Buyer'),
    buyerEmail: safeStr(raw.buyerEmail).toLowerCase(),
    sellerUid: safeStr(raw.sellerUid || raw.sellerId) || undefined,
    sellerName: safeStr(raw.sellerName, 'Seller'),
    sellerEmail: safeStr(raw.sellerEmail).toLowerCase(),
    askingPricePKR: asking,
    buyerFeePct:
      typeof raw.buyerFeePct === 'number'
        ? raw.buyerFeePct
        : typeof raw.buyerFeePercent === 'number'
          ? raw.buyerFeePercent
          : undefined,
    sellerFeePct:
      typeof raw.sellerFeePct === 'number'
        ? raw.sellerFeePct
        : typeof raw.sellerFeePercent === 'number'
          ? raw.sellerFeePercent
          : undefined,
    buyerFeePKR: safeNum(raw.buyerFeePKR, breakdown.buyerFeePKR),
    sellerFeePKR: safeNum(raw.sellerFeePKR, breakdown.sellerFeePKR),
    totalBuyerPaidPKR: safeNum(
      raw.totalBuyerPaidPKR ?? raw.totalBuyerPayablePKR,
      breakdown.totalBuyerPaidPKR
    ),
    sellerNetPayoutPKR: safeNum(raw.sellerNetPayoutPKR, breakdown.sellerNetPayoutPKR),
    adminCommissionPKR: safeNum(raw.adminCommissionPKR, breakdown.adminCommissionPKR),
    paymentSource,
    paymentMethod: safeStr(raw.paymentMethod, 'Official Bank Transfer'),
    transactionId: safeStr(raw.transactionId || raw.paymentTid),
    normalizedTid: safeStr(raw.normalizedTid) || undefined,
    senderAccountTitle: safeStr(raw.senderAccountTitle),
    senderAccountNumber: safeStr(raw.senderAccountNumber),
    paymentProofImage: safeStr(raw.paymentProofImage || raw.paymentProofUrl) || undefined,
    deliveryProofImage: safeStr(raw.deliveryProofImage) || rawDeliveryUrls[0] || undefined,
    deliveryNote: safeStr(raw.deliveryNote) || undefined,
    disputeReason: safeStr(raw.disputeReason) || safeStr(raw.appealReason) || undefined,
    appealReason: safeStr(raw.appealReason) || safeStr(raw.disputeReason) || undefined,
    appealProofImage: safeStr(raw.appealProofImage) || undefined,
    appealSubmittedAtMillis: raw.appealSubmittedAt ? tsToMillis(raw.appealSubmittedAt) : undefined,
    disputeRaisedByUid: safeStr(raw.disputeRaisedByUid) || undefined,
    disputeRaisedByRole:
      roleRaw === 'buyer' || roleRaw === 'seller' ? roleRaw : undefined,
    status,
    settled: Boolean(raw.settled),
    sellerCredited: Boolean(raw.sellerCredited),
    commissionRecorded: Boolean(raw.commissionRecorded),
    creditedToOwnerAccount: safeStr(raw.creditedToOwnerAccount, OWNER_LEDGER_EMAIL),
    orderCreatedAtMillis: raw.orderCreatedAt
      ? tsToMillis(raw.orderCreatedAt)
      : tsToMillis(raw.createdAt),
    deliveryDeadlineAtMillis: raw.deliveryDeadlineAt
      ? tsToMillis(raw.deliveryDeadlineAt)
      : undefined,
    deliveredAtMillis: raw.deliveredAt ? tsToMillis(raw.deliveredAt) : undefined,
    createdAtMillis: tsToMillis(raw.createdAt),
    updatedAtMillis: tsToMillis(raw.updatedAt ?? raw.createdAt),
    completedAtMillis: raw.completedAt ? tsToMillis(raw.completedAt) : undefined,
    clearedAtByUid: parseUidTimestampMap(raw.clearedAtByUid),
  };
}

function isOfflineFirestoreError(err: unknown): boolean {
  if (!err) return false;
  const code =
    typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    code.includes('unavailable') ||
    msg.includes('the client is offline') ||
    msg.includes('client is offline') ||
    msg.includes('network-request-failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('offline')
  );
}

function isPermissionDeniedFirestoreError(err: unknown): boolean {
  if (!err) return false;
  const code =
    typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    code.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('permission_denied')
  );
}

function formatEscrowFirestoreError(err: unknown, contextLabel: string): Error {
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMsg = err instanceof Error ? err.message : String(err || 'Unknown error');
  if (isOfflineFirestoreError(err)) {
    const wrapped = new Error(
      `Network / Offline (${contextLabel}): Internet ya Firestore server reachable nahi hai. Connection check kar ke dubara try karein.`
    ) as Error & { code?: string };
    wrapped.code = rawCode || 'unavailable';
    return wrapped;
  }
  if (isPermissionDeniedFirestoreError(err)) {
    const wrapped = new Error(
      `Permission denied (${contextLabel}): Auth session ya access verify nahi hui. Dubara sign-in karein ya Support se rabta karein.`
    ) as Error & { code?: string };
    wrapped.code = rawCode || 'permission-denied';
    return wrapped;
  }
  const wrapped = new Error(`${rawCode ? `[${rawCode}] ` : ''}${rawMsg}`) as Error & {
    code?: string;
  };
  if (rawCode) wrapped.code = rawCode;
  return wrapped;
}

function requireAuthUid(): string {
  const authUid = auth.currentUser?.uid;
  if (!authUid) {
    throw new Error('Please sign in with a verified cloud account to use Escrow Marketplace.');
  }
  assertNotBlockedAccount(authUid, auth.currentUser?.email, 'Escrow');
  return authUid;
}

function requireSignedInUid(): string {
  const authUid = requireAuthUid();
  return resolveActiveCanonicalUid(authUid) || authUid;
}

function isActorUid(targetUid: string | null | undefined, actorUid: string): boolean {
  const cleanTarget = (targetUid || '').trim();
  if (!cleanTarget) return false;
  if (cleanTarget === actorUid) return true;
  if (auth.currentUser?.uid && cleanTarget === auth.currentUser.uid) return true;
  return getActiveLinkedUids().includes(cleanTarget);
}

export type ParsedCounterpartyIdentifier =
  | { kind: 'email'; email: string; uid: '' }
  | { kind: 'uid'; email: ''; uid: string };

export function parseCounterpartyIdentifier(rawInput: string): ParsedCounterpartyIdentifier | null {
  const clean = (rawInput || '').trim();
  if (!clean) return null;
  if (clean.includes('@')) {
    const lower = clean.toLowerCase().slice(0, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) return null;
    return { kind: 'email', email: lower, uid: '' };
  }
  if (/^[a-zA-Z0-9_-]{6,128}$/.test(clean)) {
    return { kind: 'uid', email: '', uid: clean };
  }
  return null;
}

const PUBLIC_LISTINGS_CACHE_KEY = 'public_marketplace_listings_v1';
const PUBLIC_LISTINGS_STORAGE_KEY = 'boss_public_marketplace_listings_cache_v1';
const PUBLIC_LISTINGS_FRESH_TTL_MS = 2 * 60 * 1000; // 2 min fresh TTL
const PUBLIC_LISTINGS_STALE_TTL_MS = 30 * 60 * 1000; // 30 min stale-while-revalidate window

const publicListingsSubscribers = new Set<(listings: MarketplaceListing[]) => void>();

export function invalidatePublicMarketplaceListingsCache(): void {
  invalidateSwrCache(PUBLIC_LISTINGS_CACHE_KEY, PUBLIC_LISTINGS_STORAGE_KEY);
}

/**
 * Fetches public active marketplace listings using SWR TTL cache (2m fresh / 30m stale)
 * and in-flight request deduplication across all callers.
 */
export async function fetchPublicMarketplaceListingsOnce(options?: {
  forceRefresh?: boolean;
  onRevalidated?: (listings: MarketplaceListing[]) => void;
}): Promise<MarketplaceListing[]> {
  if (!auth.currentUser) {
    await ensureFirebaseAuth().catch(() => null);
  }
  const fbUser = auth.currentUser;
  if (!fbUser || isCurrentAccountBlocked(fbUser.uid, fbUser.email)) {
    return [];
  }
  const forceRefresh = Boolean(options?.forceRefresh);
  const online = isNetworkOnline();

  return swrFetch<MarketplaceListing[]>({
    cacheKey: PUBLIC_LISTINGS_CACHE_KEY,
    storageKey: PUBLIC_LISTINGS_STORAGE_KEY,
    freshTtlMs: PUBLIC_LISTINGS_FRESH_TTL_MS,
    staleTtlMs: PUBLIC_LISTINGS_STALE_TTL_MS,
    forceRefresh,
    isOnline: online,
    onBackgroundRevalidate: (fresh) => {
      options?.onRevalidated?.(fresh);
      publicListingsSubscribers.forEach((cb) => {
        try {
          cb(fresh);
        } catch {
          // isolate subscriber errors
        }
      });
    },
    fetcher: async () => {
      await fbUser.getIdToken().catch(() => null);
      const runDocs = forceRefresh && online ? getDocsFromServer : getDocs;
      const [activeSnap, upperActiveSnap, approvedSnap, legacyUpperSnap, legacyLowerSnap] =
        await Promise.allSettled([
          runDocs(query(collection(db, 'escrowListings'), where('status', '==', 'active'), limit(30))),
          runDocs(query(collection(db, 'escrowListings'), where('status', '==', 'ACTIVE'), limit(30))),
          runDocs(query(collection(db, 'escrowListings'), where('status', '==', 'approved'), limit(30))),
          runDocs(query(collection(db, 'marketplaceListings'), where('status', '==', 'ACTIVE'), limit(30))),
          runDocs(query(collection(db, 'marketplaceListings'), where('status', '==', 'active'), limit(30))),
        ]);

      const merged = new Map<string, MarketplaceListing>();
      const results = [activeSnap, upperActiveSnap, approvedSnap, legacyUpperSnap, legacyLowerSnap];
      results.forEach((res) => {
        if (res.status === 'fulfilled') {
          res.value.docs.forEach((d) => {
            merged.set(d.id, mapDocToListing(d.id, d.data() as Record<string, unknown>));
          });
        }
      });

      const list = Array.from(merged.values()).sort(
        (a, b) => b.createdAtMillis - a.createdAtMillis
      );
      return list;
    },
  });
}

/**
 * Observes public marketplace listings via SWR TTL cache + deduplicated periodic refresh (when visible)
 * and keeps real-time listeners scoped ONLY to the current seller's own listings.
 */
export function observeMarketplaceListings(
  currentUid: string | null | undefined,
  onListings: (listings: MarketplaceListing[]) => void
): Unsubscribe {
  if (isCurrentAccountBlocked(currentUid || auth.currentUser?.uid, auth.currentUser?.email)) {
    onListings([]);
    return () => {};
  }
  const buckets = new Map<string, Map<string, MarketplaceListing>>();
  let cancelled = false;
  let started = false;
  let authUnsub: Unsubscribe | null = null;
  let revalidateTimer: number | null = null;
  const unsubs: Unsubscribe[] = [];

  const emit = () => {
    if (cancelled) return;
    const merged = new Map<string, MarketplaceListing>();
    buckets.forEach((b) => b.forEach((v, k) => merged.set(k, v)));
    const list = Array.from(merged.values()).sort(
      (a, b) => b.createdAtMillis - a.createdAtMillis
    );
    onListings(list);
  };

  const setPublicBucket = (items: MarketplaceListing[]) => {
    if (cancelled) return;
    const publicMap = new Map<string, MarketplaceListing>();
    items.forEach((item) => publicMap.set(item.id, item));
    buckets.set('public_swr', publicMap);
    emit();
  };

  publicListingsSubscribers.add(setPublicBucket);

  const loadPublicListings = async (forceRefresh = false) => {
    if (cancelled || !auth.currentUser) return;
    try {
      const items = await fetchPublicMarketplaceListingsOnce({
        forceRefresh,
        onRevalidated: setPublicBucket,
      });
      setPublicBucket(items);
    } catch {
      // Non-fatal fallback
    }
  };

  const attachSellerBucket = (key: string, qRef: ReturnType<typeof query>) => {
    const bucket = new Map<string, MarketplaceListing>();
    buckets.set(key, bucket);
    return onSnapshot(
      qRef,
      (snap) => {
        bucket.clear();
        snap.docs.forEach((d) =>
          bucket.set(d.id, mapDocToListing(d.id, d.data() as Record<string, unknown>))
        );
        emit();
      },
      (err) => {
        bucket.clear();
        emit();
        const collectionPath = key.startsWith('legacy_') ? 'marketplaceListings' : 'escrowListings';
        logFirestorePermissionSummary(err, OperationType.LIST, collectionPath, {
          bucketKey: key,
          queriedUid: auth.currentUser?.uid || null,
          canonicalUid: currentUid || null,
        });
      }
    );
  };

  const startListeners = async () => {
    if (cancelled || started || !auth.currentUser) return;
    started = true;
    const fbUser = auth.currentUser;
    await fbUser.getIdToken().catch(() => null);
    if (cancelled || !auth.currentUser) return;

    // 1. Public active listings served via SWR TTL cache + in-flight deduplication
    void loadPublicListings(false);
    revalidateTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadPublicListings(false);
    }, PUBLIC_LISTINGS_FRESH_TTL_MS);

    // 2. Real-time listeners strictly for current user's own listings (PENDING_REVIEW / REJECTED / SOLD)
    const liveAuthUid = auth.currentUser.uid;
    if (liveAuthUid && (isCloudUserVerified(liveAuthUid) || (currentUid && isCloudUserVerified(currentUid)))) {
      unsubs.push(
        attachSellerBucket(
          `escrow_sellerId_${liveAuthUid}`,
          query(collection(db, 'escrowListings'), where('sellerId', '==', liveAuthUid), limit(25))
        ),
        attachSellerBucket(
          `escrow_sellerUid_${liveAuthUid}`,
          query(collection(db, 'escrowListings'), where('sellerUid', '==', liveAuthUid), limit(25))
        ),
        attachSellerBucket(
          `legacy_sellerUid_${liveAuthUid}`,
          query(collection(db, 'marketplaceListings'), where('sellerUid', '==', liveAuthUid), limit(25))
        )
      );
    }
  };

  if (auth.currentUser) {
    void startListeners();
  } else {
    authUnsub = auth.onAuthStateChanged((fbUser) => {
      if (fbUser && !cancelled) {
        void startListeners();
        if (authUnsub) {
          authUnsub();
          authUnsub = null;
        }
      }
    });
    void ensureFirebaseAuth().then((u) => {
      if (u && !cancelled) {
        void startListeners();
      }
    });
  }

  return () => {
    cancelled = true;
    publicListingsSubscribers.delete(setPublicBucket);
    if (revalidateTimer !== null) {
      window.clearInterval(revalidateTimer);
      revalidateTimer = null;
    }
    if (authUnsub) {
      try {
        authUnsub();
      } catch {
        // ignore
      }
      authUnsub = null;
    }
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
  };
}

/**
 * Creates a public listing directly in `escrowListings` with `sellerId: auth.uid`, `sellerUid: auth.uid`,
 * `images` (1-5 compressed JPEGs), `imageUrl: images[0]`, and `status: 'pending_approval'`.
 */
export async function createMarketplaceListing(params: {
  category: Exclude<EscrowCategory, EscrowCategory.ALL>;
  title: string;
  specs: string;
  isPhysical: boolean;
  askingPricePKR: number;
  stockQuantity: number;
  deliveryTimeHours: number;
  previewUrl?: string;
  description: string;
  proofImageUrl: string;
  images?: string[];
  sellerName: string;
  sellerEmail: string;
  sellerFeePct?: number;
}): Promise<string> {
  await ensureFirebaseAuth().catch(() => auth.currentUser);
  const canonicalUid = requireSignedInUid();
  const authUid = auth.currentUser?.uid;
  if (!authUid) {
    throw new Error('Please sign in with a verified Google account to post a listing.');
  }
  await auth.currentUser?.getIdToken().catch(() => null);
  const breakdown = calculateEscrowBreakdown(params.askingPricePKR, 5, params.sellerFeePct ?? 5);
  if (breakdown.askingPricePKR < 100) {
    throw new Error('Minimum listing asking price is Rs. 100 PKR.');
  }
  const stockQty = Math.round(Number(params.stockQuantity));
  if (!Number.isFinite(stockQty) || stockQty < 1 || stockQty > 10000) {
    throw new Error('Available Stock Quantity kam az kam 1 (aur max 10,000) honi chahiye.');
  }
  const deliveryHours = Math.min(
    720,
    Math.max(1, Math.round(Number(params.deliveryTimeHours) || (params.isPhysical ? 48 : 24)))
  );
  const deliveryLabel = formatEscrowDeliveryTimeLabel(deliveryHours);

  const normalizedImages = (Array.isArray(params.images) ? params.images : [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, 140000))
    .slice(0, 5);
  const fallbackPrimary = (params.proofImageUrl || '').trim().slice(0, 140000);
  const finalImages =
    normalizedImages.length > 0
      ? normalizedImages
      : fallbackPrimary
        ? [fallbackPrimary]
        : [];
  const primaryImage = finalImages[0] || fallbackPrimary;

  if (!primaryImage || finalImages.length === 0) {
    throw new Error('Kam az kam 1 (aur zyada se zyada 5) item photos upload karna zaroori hai.');
  }
  if (finalImages.length > 5) {
    throw new Error('Maximum 5 photos upload ki ja sakti hain.');
  }
  const totalImagesBytes = finalImages.reduce((acc, img) => acc + img.length, 0);
  if (totalImagesBytes > 550000) {
    throw new Error('Photos ka total size bohat zyada hai. Kam size wali photos upload karein.');
  }

  const listingId = `lst_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const cleanEmail = (auth.currentUser?.email || params.sellerEmail || '')
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const cleanPreview = (params.previewUrl || '').trim().slice(0, 1000);

  const payload: Record<string, unknown> = {
    sellerId: authUid,
    sellerUid: authUid,
    ownerUid: canonicalUid,
    sellerName: (params.sellerName || auth.currentUser?.displayName || 'Boss Seller').trim().slice(0, 120),
    sellerEmail: cleanEmail,
    category: params.category,
    title: params.title.trim().slice(0, 140),
    specs: params.specs.trim().slice(0, 240),
    isPhysical: Boolean(params.isPhysical),
    askingPricePKR: breakdown.askingPricePKR,
    sellerFeePKR: breakdown.sellerFeePKR,
    sellerNetPayoutPKR: breakdown.sellerNetPayoutPKR,
    stockQuantity: stockQty,
    deliveryTimeHours: deliveryHours,
    deliveryTimeLabel: deliveryLabel,
    deliveryTime: deliveryLabel,
    description: params.description.trim().slice(0, 1500),
    images: finalImages,
    proofImages: finalImages,
    imageUrl: primaryImage,
    proofImageUrl: primaryImage,
    status: 'pending_approval',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanPreview) {
    payload.previewUrl = cleanPreview;
  }

  try {
    await setDoc(doc(db, 'escrowListings', listingId), payload);
    invalidatePublicMarketplaceListingsCache();
    return listingId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `escrowListings/${listingId}`, false);
    const e = err as { code?: string; message?: string } | null;
    throw new Error(`${e?.code ? `[${e.code}] ` : ''}${e?.message || String(err)}`);
  }
}

async function resolveListingDocRef(listingId: string) {
  const escrowRef = doc(db, 'escrowListings', listingId);
  let escrowReadErr: unknown = null;
  try {
    const escrowSnap = await getDoc(escrowRef);
    if (escrowSnap.exists()) {
      return { ref: escrowRef, snap: escrowSnap, col: 'escrowListings' as const, readError: null };
    }
  } catch (err) {
    escrowReadErr = err;
    console.warn('[Escrow] escrowListings lookup failed (will try fallback):', err);
  }
  const legacyRef = doc(db, 'marketplaceListings', listingId);
  try {
    const legacySnap = await getDoc(legacyRef);
    if (legacySnap.exists()) {
      return { ref: legacyRef, snap: legacySnap, col: 'marketplaceListings' as const, readError: null };
    }
    return {
      ref: escrowReadErr ? escrowRef : legacyRef,
      snap: escrowReadErr ? null : legacySnap,
      col: (escrowReadErr ? 'escrowListings' : 'marketplaceListings') as 'escrowListings' | 'marketplaceListings',
      readError: escrowReadErr,
    };
  } catch (legacyErr) {
    console.warn('[Escrow] marketplaceListings lookup failed (uncached/offline):', legacyErr);
    return {
      ref: escrowRef,
      snap: null,
      col: 'escrowListings' as const,
      readError: escrowReadErr || legacyErr,
    };
  }
}

/**
 * Seller updates `stockQuantity` on their own listing. Restocking a SOLD listing > 0 restores active status.
 */
export async function updateMarketplaceListingStock(
  listingId: string,
  nextStock: number
): Promise<void> {
  const uid = requireSignedInUid();
  const clampedStock = Math.round(Number(nextStock));
  if (!Number.isFinite(clampedStock) || clampedStock < 0 || clampedStock > 10000) {
    throw new Error('Stock quantity 0 se 10,000 ke darmiyan honi chahiye.');
  }
  const { ref, snap, col, readError } = await resolveListingDocRef(listingId);
  if (!snap) {
    throw formatEscrowFirestoreError(readError, `${col}/${listingId}`);
  }
  if (!snap.exists()) {
    throw new Error('Yeh ad database mein maujood nahi hai.');
  }
  const raw = snap.data();
  if (!isActorUid(safeStr(raw.sellerUid || raw.sellerId), uid)) {
    throw new Error('Sirf apni listing ka stock update kar sakte hain.');
  }
  const curStatus = normalizeListingStatus(raw.status);
  const rawSt = safeStr(raw.status, 'pending_approval');
  const nextStatus =
    curStatus === 'SOLD' && clampedStock > 0
      ? col === 'escrowListings'
        ? 'active'
        : 'ACTIVE'
      : rawSt;

  try {
    await updateDoc(ref, {
      stockQuantity: clampedStock,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    invalidatePublicMarketplaceListingsCache();
    if (publicListingsSubscribers.size > 0) {
      void fetchPublicMarketplaceListingsOnce({ forceRefresh: true }).catch(() => []);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${col}/${listingId}`, false);
    const e = err as { code?: string; message?: string } | null;
    throw new Error(`${e?.code ? `[${e.code}] ` : ''}${e?.message || String(err)}`);
  }
}

/**
 * Seller deletes their own listing, provided no active funded deal is currently locked on it.
 */
export async function deleteMarketplaceListing(
  listingId: string,
  userDeals: EscrowDeal[]
): Promise<void> {
  const uid = requireSignedInUid();
  const lockedStatuses: EscrowDealStatus[] = [
    'PAYMENT_VERIFYING',
    'ESCROW_HELD',
    'DELIVERED',
    'DISPUTED',
  ];
  const hasLockedDeal = userDeals.some(
    (d) => d.listingId === listingId && lockedStatuses.includes(d.status)
  );
  if (hasLockedDeal) {
    throw new Error(
      'Is ad par abhi aik active Escrow deal lock hai — deal complete ya resolve hone ke baad hi delete ho sakti hai.'
    );
  }
  const { ref, snap, col, readError } = await resolveListingDocRef(listingId);
  if (!snap) {
    throw formatEscrowFirestoreError(readError, `${col}/${listingId}`);
  }
  if (!snap.exists()) return;
  const raw = snap.data();
  if (!isActorUid(safeStr(raw.sellerUid || raw.sellerId), uid)) {
    throw new Error('Sirf apna ad delete kar sakte hain.');
  }
  try {
    await deleteDoc(ref);
    invalidatePublicMarketplaceListingsCache();
    if (publicListingsSubscribers.size > 0) {
      void fetchPublicMarketplaceListingsOnce({ forceRefresh: true }).catch(() => []);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${col}/${listingId}`, false);
    const e = err as { code?: string; message?: string } | null;
    throw new Error(`${e?.code ? `[${e.code}] ` : ''}${e?.message || String(err)}`);
  }
}

/**
 * Observes all escrowDeals where the current user is Buyer (by uid), Seller (by uid), or Seller (by email for Direct Private deals).
 */
export function observeUserEscrowDeals(
  currentUid: string | null | undefined,
  currentEmail: string | null | undefined,
  onDeals: (deals: EscrowDeal[], meta?: { hydrated: boolean }) => void
): Unsubscribe {
  const effectiveCheckUid = currentUid || auth.currentUser?.uid;
  const effectiveCheckEmail = currentEmail || auth.currentUser?.email;
  if (
    !effectiveCheckUid ||
    (!isCloudUserVerified(effectiveCheckUid) && !auth.currentUser?.uid) ||
    isCurrentAccountBlocked(effectiveCheckUid, effectiveCheckEmail)
  ) {
    onDeals([], { hydrated: true });
    return () => {};
  }

  const buckets = new Map<string, Map<string, EscrowDeal>>();
  const settledKeys = new Set<string>();
  const unsubs: Unsubscribe[] = [];
  let cancelled = false;
  let started = false;
  let authUnsub: Unsubscribe | null = null;
  let expectedKeysCount = 0;

  const emit = () => {
    if (cancelled) return;
    const merged = new Map<string, EscrowDeal>();
    buckets.forEach((b) => b.forEach((v, k) => merged.set(k, v)));
    onDeals(
      Array.from(merged.values()).sort((a, b) => b.updatedAtMillis - a.updatedAtMillis),
      { hydrated: expectedKeysCount > 0 && settledKeys.size >= expectedKeysCount }
    );
  };

  const attach = (key: string, qRef: ReturnType<typeof query>) => {
    const bucket = new Map<string, EscrowDeal>();
    buckets.set(key, bucket);
    let fallbackAttempted = false;
    return onSnapshot(
      qRef,
      (snap) => {
        bucket.clear();
        snap.docs.forEach((d) =>
          bucket.set(d.id, mapDocToDeal(d.id, d.data() as Record<string, unknown>))
        );
        settledKeys.add(key);
        emit();
      },
      (err) => {
        bucket.clear();
        settledKeys.add(key);
        emit();
        logFirestorePermissionSummary(err, OperationType.LIST, 'escrowDeals', {
          bucketKey: key,
          queriedUid: key.includes('Uid_') ? auth.currentUser?.uid || null : undefined,
          queriedEmail: key.endsWith('Email')
            ? (auth.currentUser?.email || '').trim().toLowerCase() || null
            : undefined,
          canonicalUid: currentUid || null,
        });
        if (!fallbackAttempted && auth.currentUser && !cancelled) {
          fallbackAttempted = true;
          void (async () => {
            try {
              await auth.currentUser?.getIdToken(true).catch(() => null);
              const snap = await getDocs(qRef);
              if (cancelled) return;
              bucket.clear();
              snap.docs.forEach((d) =>
                bucket.set(d.id, mapDocToDeal(d.id, d.data() as Record<string, unknown>))
              );
              emit();
            } catch {
              // Non-fatal fallback
            }
          })();
        }
        if (!isPermissionDeniedFirestoreError(err)) {
          console.warn(`escrowDeals observer (${key}) notice:`, err);
        }
      }
    );
  };

  const startListeners = async () => {
    if (cancelled || started || !auth.currentUser) return;
    started = true;
    const fbUser = auth.currentUser;
    await fbUser.getIdToken().catch(() => null);
    if (cancelled || !auth.currentUser) return;

    const authUid = auth.currentUser.uid;
    // Query email MUST match token email for Firestore static allow-list proof (`authEmail()`)
    const tokenEmail = (auth.currentUser.email || '').trim().toLowerCase();
    expectedKeysCount = (authUid ? 2 : 0) + (tokenEmail ? 2 : 0);

    if (authUid) {
      unsubs.push(
        attach(
          `buyerUid_${authUid}`,
          query(collection(db, 'escrowDeals'), where('buyerUid', '==', authUid), limit(25))
        ),
        attach(
          `sellerUid_${authUid}`,
          query(collection(db, 'escrowDeals'), where('sellerUid', '==', authUid), limit(25))
        )
      );
    }

    if (tokenEmail) {
      unsubs.push(
        attach(
          'sellerEmail',
          query(collection(db, 'escrowDeals'), where('sellerEmail', '==', tokenEmail), limit(25))
        ),
        attach(
          'buyerEmail',
          query(collection(db, 'escrowDeals'), where('buyerEmail', '==', tokenEmail), limit(25))
        )
      );
    }

    if (expectedKeysCount === 0) {
      onDeals([], { hydrated: true });
    }
  };

  if (auth.currentUser) {
    void startListeners();
  } else {
    authUnsub = auth.onAuthStateChanged((fbUser) => {
      if (fbUser && !cancelled) {
        void startListeners();
        if (authUnsub) {
          authUnsub();
          authUnsub = null;
        }
      }
    });
    void ensureFirebaseAuth().then((u) => {
      if (u && !cancelled) {
        void startListeners();
      }
    });
  }

  return () => {
    cancelled = true;
    if (authUnsub) {
      try {
        authUnsub();
      } catch {
        // ignore
      }
      authUnsub = null;
    }
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
  };
}

async function assertUniqueEscrowTransactionId(
  normalizedTid: string,
  rawTransactionId: string
): Promise<void> {
  if (normalizedTid.length < 4) {
    throw new Error(
      'Please enter a valid Bank / JazzCash / EasyPaisa Transaction ID (min 4 characters).'
    );
  }
  const dupMessage = `Duplicate Transaction ID (${rawTransactionId.trim()}): Yeh TID pehle hi kisi escrow deal, campaign ya deposit mein use ho chuka hai.`;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'Internet connection required: Live server se Transaction ID (TID) verify kiye baghair deal submit nahi ho sakti.'
    );
  }

  const tidRef = doc(db, 'usedTransactionIds', normalizedTid);
  try {
    const serverSnap = await getDocFromServer(tidRef);
    if (serverSnap.exists()) {
      throw new Error(dupMessage);
    }
    return;
  } catch (serverErr) {
    if (serverErr instanceof Error && serverErr.message === dupMessage) {
      throw serverErr;
    }
    try {
      const cachedSnap = await getDoc(tidRef);
      if (cachedSnap.exists()) {
        throw new Error(dupMessage);
      }
    } catch (cacheErr) {
      if (cacheErr instanceof Error && cacheErr.message === dupMessage) {
        throw cacheErr;
      }
    }
    if (isOfflineFirestoreError(serverErr)) {
      throw new Error(
        'Server se Transaction ID (TID) verify nahi ho saki (network/offline). Internet check kar ke dubara try karein — deal create nahi ki gayi.'
      );
    }
    if (isPermissionDeniedFirestoreError(serverErr)) {
      throw new Error(
        'Transaction ID (TID) verify karne ki permission nahi mili. Account re-verify kar ke dubara try karein.'
      );
    }
    throw formatEscrowFirestoreError(serverErr, `usedTransactionIds/${normalizedTid}`);
  }
}

async function resolveDuplicateTidIfExistsOnServer(
  normalizedTid: string,
  rawTransactionId: string
): Promise<Error | null> {
  if (!normalizedTid) return null;
  try {
    const snap = await getDocFromServer(doc(db, 'usedTransactionIds', normalizedTid));
    if (snap.exists()) {
      return new Error(
        `Duplicate Transaction ID (${rawTransactionId.trim()}): Yeh TID pehle hi kisi escrow deal, campaign ya deposit mein use ho chuka hai.`
      );
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Creates a protected Escrow Deal (either from a public listing OR Direct Private Escrow Deal).
 * Supports paying via Official Bank/Wallet (status: PAYMENT_VERIFYING) OR available Wallet Balance (atomically deducted, status: ESCROW_HELD).
 * Accepts Seller Email OR Seller User ID (UID).
 */
export async function createEscrowDeal(params: {
  dealType: 'LISTING' | 'DIRECT_PRIVATE';
  listingId?: string;
  category: Exclude<EscrowCategory, EscrowCategory.ALL>;
  title: string;
  deliveryTerms: string;
  deliveryTimeLabel?: string;
  previewUrl?: string;
  isPhysical?: boolean;
  buyerCity?: string;
  buyerAddress?: string;
  buyerPhone?: string;
  sellerUid?: string;
  sellerName: string;
  sellerEmail: string;
  buyerName: string;
  buyerEmail: string;
  askingPricePKR: number;
  buyerFeePct?: number;
  sellerFeePct?: number;
  deliveryWindowHours?: number;
  paymentSource: EscrowPaymentSource;
  paymentMethod: string;
  transactionId: string;
  senderAccountTitle: string;
  senderAccountNumber: string;
  paymentProofImage?: string;
  goldenCardDiscountAppliedPKR?: number;
  goldenCardTierUsed?: GoldenCardTierKey;
}): Promise<string> {
  await ensureFirebaseAuth().catch(() => auth.currentUser);
  const buyerUid = requireAuthUid();
  await auth.currentUser?.getIdToken().catch(() => null);
  const buyerCanonicalUid = requireSignedInUid();
  const authEmail = (auth.currentUser?.email || '').trim().toLowerCase();
  const cleanBuyerEmail = (authEmail || params.buyerEmail || '')
    .trim()
    .toLowerCase()
    .slice(0, 160);
  let cleanSellerEmail = (params.sellerEmail || '').trim().toLowerCase().slice(0, 160);
  let cleanSellerUid = (params.sellerUid || '').trim().slice(0, 128);

  if ((!cleanSellerEmail || !cleanSellerEmail.includes('@')) && cleanSellerUid.length < 6) {
    throw new Error('Seller ka valid Email ya User ID daalein.');
  }
  if (cleanSellerUid && isActorUid(cleanSellerUid, buyerCanonicalUid)) {
    throw new Error('Self-dealing blocked: You cannot buy your own listing or start a deal with yourself.');
  }
  if (
    cleanSellerEmail &&
    ((cleanBuyerEmail && cleanSellerEmail === cleanBuyerEmail) ||
      (authEmail && cleanSellerEmail === authEmail))
  ) {
    throw new Error('Self-dealing blocked: Counterparty email cannot match your own email address.');
  }

  let listingStockUpdate: { ref: ReturnType<typeof doc>; nextStock: number } | null = null;
  let resolvedDeliveryHours = params.deliveryWindowHours;
  let resolvedDeliveryLabel = params.deliveryTimeLabel;

  // Extra server-side listing ownership & live stock check across escrowListings + marketplaceListings
  // Do NOT block payment submit if listing doc read fails due to offline/uncached state.
  if (params.listingId && params.listingId.trim()) {
    const cleanListingId = params.listingId.trim();
    const { ref: listingRef, snap: listingSnap, readError } = await resolveListingDocRef(cleanListingId);
    if (!listingSnap) {
      console.warn(
        '[Escrow] Proceeding without pre-submit listing stock read (offline/uncached):',
        readError
      );
    } else if (!listingSnap.exists()) {
      throw new Error('Yeh listing ab available nahi hai.');
    } else {
      const lData = listingSnap.data();
      const lSellerUid = safeStr(lData.sellerUid || lData.sellerId).trim();
      const lSellerEmail = safeStr(lData.sellerEmail).trim().toLowerCase();
      if (!cleanSellerUid && lSellerUid) {
        cleanSellerUid = lSellerUid.slice(0, 128);
      }
      if (!cleanSellerEmail && lSellerEmail) {
        cleanSellerEmail = lSellerEmail.slice(0, 160);
      }
      if (
        isActorUid(lSellerUid, buyerUid) ||
        (cleanBuyerEmail && lSellerEmail === cleanBuyerEmail) ||
        (authEmail && lSellerEmail === authEmail)
      ) {
        throw new Error('Self-dealing blocked: You cannot purchase your own marketplace listing.');
      }
      const lStatus = normalizeListingStatus(lData.status);
      if (lStatus !== 'ACTIVE') {
        throw new Error('Yeh listing abhi active nahi hai.');
      }
      const currentStock =
        typeof lData.stockQuantity === 'number' && Number.isFinite(lData.stockQuantity)
          ? Math.max(0, Math.floor(lData.stockQuantity))
          : 1;
      if (currentStock <= 0) {
        throw new Error('Yeh item Out of Stock ho chuka hai.');
      }
      listingStockUpdate = {
        ref: listingRef,
        nextStock: currentStock - 1,
      };
      if (typeof lData.deliveryTimeHours === 'number' && lData.deliveryTimeHours >= 1) {
        resolvedDeliveryHours = lData.deliveryTimeHours;
      }
      if (typeof lData.deliveryTimeLabel === 'string' && lData.deliveryTimeLabel.trim()) {
        resolvedDeliveryLabel = lData.deliveryTimeLabel.trim();
      }
    }
  }

  const breakdown = calculateEscrowBreakdown(
    params.askingPricePKR,
    params.buyerFeePct ?? 5,
    params.sellerFeePct ?? 5
  );
  if (breakdown.askingPricePKR < 100) {
    throw new Error('Minimum escrow deal amount is Rs. 100 PKR.');
  }
  const requestedGoldenDiscount = Math.max(
    0,
    Math.round((Number(params.goldenCardDiscountAppliedPKR) || 0) * 100) / 100
  );
  // Clamp to buyerFeePKR so totalBuyerPaidPKR always remains >= askingPricePKR (seller payout protected & firestore.rules compliant)
  const appliedGoldenDiscount =
    params.goldenCardTierUsed && requestedGoldenDiscount > 0
      ? Math.min(breakdown.buyerFeePKR, requestedGoldenDiscount)
      : 0;
  const effectiveTotalBuyerPaidPKR = Math.max(
    breakdown.askingPricePKR,
    Math.round((breakdown.totalBuyerPaidPKR - appliedGoldenDiscount) * 100) / 100
  );

  const isPhysicalItem = Boolean(params.isPhysical);
  const cleanCity = (params.buyerCity || '').trim().slice(0, 80);
  const cleanAddress = (params.buyerAddress || '').trim().slice(0, 320);
  const cleanPhone = (params.buyerPhone || '').trim().slice(0, 30);
  if (isPhysicalItem) {
    if (cleanCity.length < 2) {
      throw new Error('Physical saman ke liye apna City (Shehar) zaroor likhein.');
    }
    if (cleanAddress.length < 6) {
      throw new Error('Physical saman ke liye mukammal ghar ka pata (Full Delivery Address) likhein.');
    }
    if (cleanPhone.length < 7) {
      throw new Error('Courier delivery ke liye apna valid Mobile Number likhein.');
    }
  }

  const dealId = `esc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const dealRef = doc(db, 'escrowDeals', dealId);
  const isWalletPay = params.paymentSource === 'WALLET_BALANCE';

  let normalizedTid = '';
  if (!isWalletPay) {
    normalizedTid = normalizeTransactionId(params.transactionId);
    await assertUniqueEscrowTransactionId(normalizedTid, params.transactionId);
  }

  const batch = writeBatch(db);

  if (!isWalletPay && normalizedTid) {
    batch.set(doc(db, 'usedTransactionIds', normalizedTid), {
      tid: normalizedTid,
      rawTransactionId: params.transactionId.trim().slice(0, 120),
      source: 'escrow_deal',
      refId: dealId,
      userId: buyerUid,
      userEmail: cleanBuyerEmail,
      amountPKR: effectiveTotalBuyerPaidPKR,
      paymentMethod: params.paymentMethod.trim().slice(0, 80),
      createdAt: serverTimestamp(),
    });
  }

  if (isWalletPay) {
    const candidateRefs = [
      doc(db, 'userWallets', buyerCanonicalUid),
      doc(db, 'wallets', buyerCanonicalUid),
      doc(db, 'users', buyerCanonicalUid),
      doc(db, 'userAccounts', buyerCanonicalUid),
      doc(db, 'userAccounts', `usr_${buyerCanonicalUid}`),
      ...(cleanBuyerEmail && cleanBuyerEmail !== buyerCanonicalUid
        ? [doc(db, 'wallets', cleanBuyerEmail)]
        : []),
      ...(buyerUid !== buyerCanonicalUid
        ? [
            doc(db, 'userWallets', buyerUid),
            doc(db, 'wallets', buyerUid),
            doc(db, 'users', buyerUid),
            doc(db, 'userAccounts', buyerUid),
          ]
        : []),
    ];
    const seenPaths = new Set<string>();
    const refs = candidateRefs.filter((r) => {
      if (seenPaths.has(r.path)) return false;
      seenPaths.add(r.path);
      return true;
    });
    const snaps = await Promise.allSettled(refs.map((ref) => getDoc(ref)));

    const existingDocsData: Record<string, unknown>[] = [];
    snaps.forEach((s) => {
      if (s.status === 'fulfilled' && s.value.exists()) {
        existingDocsData.push(s.value.data() as Record<string, unknown>);
      }
    });

    const maxBal = resolveAuthoritativeBalanceFromDocs(existingDocsData).balancePKR;

    if (existingDocsData.length === 0) {
      const firstRejected = snaps.find(
        (s): s is PromiseRejectedResult => s.status === 'rejected'
      );
      if (firstRejected && (isOfflineFirestoreError(firstRejected.reason) || isPermissionDeniedFirestoreError(firstRejected.reason))) {
        throw formatEscrowFirestoreError(firstRejected.reason, 'Wallet Balance Verify');
      }
    }
    if (existingDocsData.length === 0 || maxBal + 0.01 < effectiveTotalBuyerPaidPKR) {
      throw new Error(
        `Insufficient wallet balance. Need Rs. ${effectiveTotalBuyerPaidPKR.toFixed(2)}.`
      );
    }

    const nextBal = Math.max(0, Math.round((maxBal - effectiveTotalBuyerPaidPKR) * 100) / 100);

    snaps.forEach((s, idx) => {
      if (s.status === 'fulfilled' && s.value.exists()) {
        const docData = s.value.data() as Record<string, unknown>;
        const upd = buildSyncDownwardBalanceUpdate(docData, nextBal, {
          lastEscrowDealId: dealId,
          updatedAt: serverTimestamp(),
        });
        if (upd) {
          batch.update(refs[idx], upd);
        }
      }
    });
  }

  const dealPayload: Record<string, unknown> = {
    dealType: params.dealType,
    category: params.category,
    title: params.title.trim().slice(0, 140),
    deliveryTerms: (params.deliveryTerms || 'Deliver exact item/account as listed.').trim().slice(0, 1200),
    buyerUid,
    buyerId: buyerUid,
    buyerName: (params.buyerName || 'Buyer').trim().slice(0, 120),
    buyerEmail: cleanBuyerEmail,
    sellerName: (
      params.sellerName ||
      (cleanSellerEmail ? cleanSellerEmail.split('@')[0] : '') ||
      (cleanSellerUid ? `Member (${cleanSellerUid.slice(0, 6)}...)` : 'Seller')
    )
      .trim()
      .slice(0, 120),
    sellerEmail: cleanSellerEmail,
    askingPricePKR: breakdown.askingPricePKR,
    buyerFeePct: breakdown.buyerFeePct,
    buyerFeePercent: breakdown.buyerFeePct,
    sellerFeePct: breakdown.sellerFeePct,
    sellerFeePercent: breakdown.sellerFeePct,
    buyerFeePKR: breakdown.buyerFeePKR,
    sellerFeePKR: breakdown.sellerFeePKR,
    totalBuyerPaidPKR: effectiveTotalBuyerPaidPKR,
    totalBuyerPayablePKR: effectiveTotalBuyerPaidPKR,
    sellerNetPayoutPKR: breakdown.sellerNetPayoutPKR,
    adminCommissionPKR: Math.max(
      0,
      Math.round((breakdown.adminCommissionPKR - appliedGoldenDiscount) * 100) / 100
    ),
    ...(appliedGoldenDiscount > 0 && params.goldenCardTierUsed
      ? {
          goldenCardDiscountAppliedPKR: appliedGoldenDiscount,
          goldenCardTierUsed: params.goldenCardTierUsed,
        }
      : {}),
    initiatedBy: 'buyer',
    paymentSource: params.paymentSource,
    paymentMethod: isWalletPay
      ? 'Wallet Balance (Instant Escrow)'
      : params.paymentMethod.trim().slice(0, 80),
    transactionId: isWalletPay
      ? `WALLET-${dealId.toUpperCase()}`
      : params.transactionId.trim().slice(0, 120),
    paymentTid: isWalletPay
      ? `WALLET-${dealId.toUpperCase()}`
      : params.transactionId.trim().slice(0, 120),
    senderAccountTitle: isWalletPay
      ? (params.buyerName || cleanBuyerEmail || buyerUid).slice(0, 120)
      : params.senderAccountTitle.trim().slice(0, 120),
    senderAccountNumber: isWalletPay
      ? buyerUid.slice(0, 80)
      : params.senderAccountNumber.trim().slice(0, 80),
    status: isWalletPay ? 'ESCROW_HELD' : 'PAYMENT_VERIFYING',
    settled: false,
    sellerCredited: false,
    commissionRecorded: false,
    creditedToOwnerAccount: OWNER_LEDGER_EMAIL,
    orderCreatedAt: serverTimestamp(),
    deliveryDeadlineAt: Timestamp.fromMillis(
      Date.now() +
        Math.min(720, Math.max(1, Math.round(resolvedDeliveryHours ?? (isPhysicalItem ? 48 : 24)))) *
          3600 *
          1000
    ),
    isPhysical: isPhysicalItem,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (resolvedDeliveryLabel?.trim()) {
    dealPayload.deliveryTimeLabel = resolvedDeliveryLabel.trim().slice(0, 80);
  } else {
    dealPayload.deliveryTimeLabel = formatEscrowDeliveryTimeLabel(
      resolvedDeliveryHours ?? (isPhysicalItem ? 48 : 24)
    );
  }
  if (isPhysicalItem) {
    dealPayload.buyerCity = cleanCity;
    dealPayload.buyerAddress = cleanAddress;
    dealPayload.shippingAddress = cleanAddress;
    dealPayload.buyerPhone = cleanPhone;
    dealPayload.receiverPhone = cleanPhone;
  }
  if (!isWalletPay && normalizedTid) dealPayload.normalizedTid = normalizedTid;
  if (params.listingId) dealPayload.listingId = params.listingId.slice(0, 128);
  if (params.previewUrl?.trim()) dealPayload.previewUrl = params.previewUrl.trim().slice(0, 1000);
  if (cleanSellerUid) {
    dealPayload.sellerUid = cleanSellerUid;
    dealPayload.sellerId = cleanSellerUid;
  }
  if (params.paymentProofImage) {
    const safePayProof = params.paymentProofImage.slice(0, 700000);
    dealPayload.paymentProofImage = safePayProof;
    dealPayload.paymentProofUrl = safePayProof;
  }

  batch.set(dealRef, dealPayload);

  if (listingStockUpdate) {
    batch.update(listingStockUpdate.ref, {
      stockQuantity: listingStockUpdate.nextStock,
      updatedAt: serverTimestamp(),
    });
  }

  // Instant Seller Notification in `notifications` collection
  const notifId = `notif_${dealId}_new`;
  const notifRef = doc(db, 'notifications', notifId);
  batch.set(notifRef, {
    userId:
      cleanSellerUid ||
      `email_${cleanSellerEmail.replace(/[^a-z0-9]/g, '_').slice(0, 80)}`,
    recipientEmail: cleanSellerEmail,
    senderUid: buyerUid,
    type: 'ESCROW_NEW_ORDER',
    dealId,
    title: '🔔 New Order Request!',
    body: `${(params.buyerName || 'Buyer').trim().slice(0, 60)} ne "${params.title.trim().slice(0, 80)}" par Rs. ${breakdown.askingPricePKR.toLocaleString()} ka ${isPhysicalItem ? '📦 Physical (Courier)' : '💻 Online/Digital'} order lagaya hai (${isWalletPay ? 'Payment Locked in Escrow' : 'Payment Verifying'}).`,
    read: false,
    createdAt: serverTimestamp(),
  });

  // Initial system timeline message in Deal Room
  const initMsgRef = doc(db, 'escrowDeals', dealId, 'messages', `msg_${dealId}_init`);
  batch.set(initMsgRef, {
    dealId,
    senderUid: buyerUid,
    senderName: 'Boss Escrow Guard',
    senderEmail: cleanBuyerEmail,
    senderRole: 'system',
    text: isWalletPay
      ? `Escrow started & secured via Wallet Balance (Rs. ${breakdown.totalBuyerPaidPKR.toLocaleString()}). ${isPhysicalItem ? `📦 Physical Courier Delivery to ${cleanCity}. Seller ab parcel pack kar ke Courier Name, Tracking ID & Slip upload karein.` : '💻 Digital Item — Seller ab handover proof upload karein.'}`
      : `Escrow deal created. Buyer submitted payment proof of Rs. ${breakdown.totalBuyerPaidPKR.toLocaleString()} (TID: ${dealPayload.transactionId}). Waiting for Admin payment verification.`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return dealId;
  } catch (err) {
    if (!isWalletPay && normalizedTid) {
      const dupErr = await resolveDuplicateTidIfExistsOnServer(normalizedTid, params.transactionId);
      if (dupErr) throw dupErr;
    }
    console.error('Escrow deal creation failed:', err);
    handleFirestoreError(err, OperationType.CREATE, `escrowDeals/${dealId}`, false);
    throw formatEscrowFirestoreError(err, `escrowDeals/${dealId}`);
  }
}

/**
 * Seller initiates a Direct Escrow Deal Request (`AWAITING_BUYER_PAYMENT`) addressed to Buyer's Email OR User ID.
 * Buyer reviews & locks payment into Admin Escrow before Seller dispatches/delivers.
 */
export async function createSellerEscrowRequest(params: {
  category: Exclude<EscrowCategory, EscrowCategory.ALL>;
  title: string;
  deliveryTerms: string;
  isPhysical?: boolean;
  buyerUid?: string;
  buyerName?: string;
  buyerEmail?: string;
  sellerName: string;
  sellerEmail: string;
  askingPricePKR: number;
  buyerFeePct?: number;
  sellerFeePct?: number;
  deliveryWindowHours?: number;
}): Promise<string> {
  await ensureFirebaseAuth().catch(() => auth.currentUser);
  const sellerUid = requireAuthUid();
  await auth.currentUser?.getIdToken().catch(() => null);
  const sellerCanonicalUid = requireSignedInUid();
  const authEmail = (auth.currentUser?.email || '').trim().toLowerCase();
  const cleanSellerEmail = (authEmail || params.sellerEmail || '')
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const cleanBuyerEmail = (params.buyerEmail || '').trim().toLowerCase().slice(0, 160);
  const cleanBuyerUid = (params.buyerUid || '').trim().slice(0, 128);

  if ((!cleanBuyerEmail || !cleanBuyerEmail.includes('@')) && cleanBuyerUid.length < 6) {
    throw new Error('Buyer ka valid Email ya User ID daalein.');
  }
  if (cleanBuyerUid && isActorUid(cleanBuyerUid, sellerCanonicalUid)) {
    throw new Error('Self-dealing blocked: Counterparty User ID aapki apni ID nahi ho sakti.');
  }
  if (
    cleanBuyerEmail &&
    ((cleanSellerEmail && cleanBuyerEmail === cleanSellerEmail) ||
      (authEmail && cleanBuyerEmail === authEmail))
  ) {
    throw new Error('Self-dealing blocked: Counterparty email aapke apne email jaisa nahi ho sakta.');
  }

  const breakdown = calculateEscrowBreakdown(
    params.askingPricePKR,
    params.buyerFeePct ?? 5,
    params.sellerFeePct ?? 5
  );
  if (breakdown.askingPricePKR < 100) {
    throw new Error('Minimum escrow deal amount is Rs. 100 PKR.');
  }

  const isPhysicalItem = Boolean(params.isPhysical);
  const dealId = `esc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const dealRef = doc(db, 'escrowDeals', dealId);
  const batch = writeBatch(db);

  const buyerDisplayName = (
    params.buyerName ||
    (cleanBuyerEmail ? cleanBuyerEmail.split('@')[0] : '') ||
    (cleanBuyerUid ? `Buyer (${cleanBuyerUid.slice(0, 6)}...)` : 'Buyer')
  )
    .trim()
    .slice(0, 120);

  const dealPayload: Record<string, unknown> = {
    dealType: 'DIRECT_PRIVATE',
    category: params.category,
    title: params.title.trim().slice(0, 140),
    deliveryTerms: (params.deliveryTerms || 'Deliver exact agreed item safely after Buyer locks payment.').trim().slice(0, 1200),
    buyerUid: cleanBuyerUid,
    ...(cleanBuyerUid ? { buyerId: cleanBuyerUid } : {}),
    buyerName: buyerDisplayName,
    buyerEmail: cleanBuyerEmail,
    sellerUid,
    sellerId: sellerUid,
    sellerName: (params.sellerName || cleanSellerEmail || 'Seller').trim().slice(0, 120),
    sellerEmail: cleanSellerEmail,
    askingPricePKR: breakdown.askingPricePKR,
    buyerFeePct: breakdown.buyerFeePct,
    buyerFeePercent: breakdown.buyerFeePct,
    sellerFeePct: breakdown.sellerFeePct,
    sellerFeePercent: breakdown.sellerFeePct,
    buyerFeePKR: breakdown.buyerFeePKR,
    sellerFeePKR: breakdown.sellerFeePKR,
    totalBuyerPaidPKR: breakdown.totalBuyerPaidPKR,
    totalBuyerPayablePKR: breakdown.totalBuyerPaidPKR,
    sellerNetPayoutPKR: breakdown.sellerNetPayoutPKR,
    adminCommissionPKR: breakdown.adminCommissionPKR,
    initiatedBy: 'seller',
    paymentSource: 'BANK_TRANSFER',
    paymentMethod: 'Awaiting Buyer Payment',
    transactionId: '',
    senderAccountTitle: '',
    senderAccountNumber: '',
    status: 'AWAITING_BUYER_PAYMENT',
    settled: false,
    sellerCredited: false,
    commissionRecorded: false,
    creditedToOwnerAccount: OWNER_LEDGER_EMAIL,
    orderCreatedAt: serverTimestamp(),
    deliveryDeadlineAt: Timestamp.fromMillis(
      Date.now() +
        Math.min(336, Math.max(1, Math.round(params.deliveryWindowHours ?? (isPhysicalItem ? 72 : 24)))) * 3600 * 1000
    ),
    isPhysical: isPhysicalItem,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  batch.set(dealRef, dealPayload);

  // Instant Buyer Notification
  batch.set(doc(db, 'notifications', `notif_${dealId}_req`), {
    userId:
      cleanBuyerUid ||
      `email_${cleanBuyerEmail.replace(/[^a-z0-9]/g, '_').slice(0, 80)}`,
    recipientEmail: cleanBuyerEmail,
    senderUid: sellerUid,
    type: 'ESCROW_NEW_ORDER',
    dealId,
    title: '🔒 Safe Deal Request Received!',
    body: `${(params.sellerName || 'Seller').trim().slice(0, 60)} ne "${params.title.trim().slice(0, 80)}" (Rs. ${breakdown.askingPricePKR.toLocaleString()}) ki Safe Escrow Request bheji hai. Open kar ke payment lock karein.`,
    read: false,
    createdAt: serverTimestamp(),
  });

  // Initial system timeline message in Deal Room
  batch.set(doc(db, 'escrowDeals', dealId, 'messages', `msg_${dealId}_init`), {
    dealId,
    senderUid: sellerUid,
    senderName: 'Boss Escrow Guard',
    senderEmail: cleanSellerEmail,
    senderRole: 'system',
    text: `Seller (${(params.sellerName || 'Seller').trim()}) ne Safe Deal Request bheji hai (Rs. ${breakdown.askingPricePKR.toLocaleString()}). Buyer ab Deal Room mein payment lock karein — payment Admin ke paas safe rahegi jab tak delivery confirm na ho.`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return dealId;
  } catch (err) {
    console.error('Seller escrow request creation failed:', err);
    handleFirestoreError(err, OperationType.CREATE, `escrowDeals/${dealId}`, false);
    const e = err as { code?: string; message?: string } | null;
    throw new Error(`${e?.code ? `[${e.code}] ` : ''}${e?.message || String(err)}`);
  }
}

/**
 * Buyer accepts & pays a Seller-initiated `AWAITING_BUYER_PAYMENT` deal request.
 */
export async function payAwaitingEscrowDeal(params: {
  deal: EscrowDeal;
  buyerName: string;
  buyerEmail: string;
  buyerCity?: string;
  buyerAddress?: string;
  buyerPhone?: string;
  paymentSource: EscrowPaymentSource;
  paymentMethod: string;
  transactionId: string;
  senderAccountTitle: string;
  senderAccountNumber: string;
  paymentProofImage?: string;
}): Promise<void> {
  await ensureFirebaseAuth().catch(() => auth.currentUser);
  const buyerUid = requireAuthUid();
  await auth.currentUser?.getIdToken().catch(() => null);
  const buyerCanonicalUid = requireSignedInUid();
  if (params.deal.status !== 'AWAITING_BUYER_PAYMENT') {
    throw new Error('Is deal ki payment pehle hi submit ya process ho chuki hai.');
  }
  if (params.deal.sellerUid && isActorUid(params.deal.sellerUid, buyerCanonicalUid)) {
    throw new Error('Self-dealing blocked: Seller apni hi deal request par pay nahi kar sakta.');
  }

  const authEmail = (auth.currentUser?.email || '').trim().toLowerCase();
  const cleanBuyerEmail = (authEmail || params.buyerEmail || params.deal.buyerEmail || '')
    .trim()
    .toLowerCase()
    .slice(0, 160);

  const isPhysicalItem = Boolean(params.deal.isPhysical);
  const cleanCity = (params.buyerCity || '').trim().slice(0, 80);
  const cleanAddress = (params.buyerAddress || '').trim().slice(0, 320);
  const cleanPhone = (params.buyerPhone || '').trim().slice(0, 30);
  if (isPhysicalItem) {
    if (cleanCity.length < 2) {
      throw new Error('Physical saman ke liye apna City (Shehar) zaroor likhein.');
    }
    if (cleanAddress.length < 6) {
      throw new Error('Physical saman ke liye mukammal ghar ka pata (Full Delivery Address) likhein.');
    }
    if (cleanPhone.length < 7) {
      throw new Error('Courier delivery ke liye apna valid Mobile Number likhein.');
    }
  }

  const isWalletPay = params.paymentSource === 'WALLET_BALANCE';
  const totalPayable = params.deal.totalBuyerPaidPKR;
  let normalizedTid = '';

  if (!isWalletPay) {
    normalizedTid = normalizeTransactionId(params.transactionId);
    await assertUniqueEscrowTransactionId(normalizedTid, params.transactionId);
  }

  const batch = writeBatch(db);

  if (!isWalletPay && normalizedTid) {
    batch.set(doc(db, 'usedTransactionIds', normalizedTid), {
      tid: normalizedTid,
      rawTransactionId: params.transactionId.trim().slice(0, 120),
      source: 'escrow_deal',
      refId: params.deal.id,
      userId: buyerUid,
      userEmail: cleanBuyerEmail,
      amountPKR: totalPayable,
      paymentMethod: params.paymentMethod.trim().slice(0, 80),
      createdAt: serverTimestamp(),
    });
  }

  if (isWalletPay) {
    const candidateRefs = [
      doc(db, 'userWallets', buyerCanonicalUid),
      doc(db, 'wallets', buyerCanonicalUid),
      doc(db, 'users', buyerCanonicalUid),
      doc(db, 'userAccounts', buyerCanonicalUid),
      doc(db, 'userAccounts', `usr_${buyerCanonicalUid}`),
      ...(cleanBuyerEmail && cleanBuyerEmail !== buyerCanonicalUid
        ? [doc(db, 'wallets', cleanBuyerEmail)]
        : []),
      ...(buyerUid !== buyerCanonicalUid
        ? [
            doc(db, 'userWallets', buyerUid),
            doc(db, 'wallets', buyerUid),
            doc(db, 'users', buyerUid),
            doc(db, 'userAccounts', buyerUid),
          ]
        : []),
    ];
    const seenPaths = new Set<string>();
    const refs = candidateRefs.filter((r) => {
      if (seenPaths.has(r.path)) return false;
      seenPaths.add(r.path);
      return true;
    });
    const snaps = await Promise.allSettled(refs.map((ref) => getDoc(ref)));

    const existingDocsData: Record<string, unknown>[] = [];
    snaps.forEach((s) => {
      if (s.status === 'fulfilled' && s.value.exists()) {
        existingDocsData.push(s.value.data() as Record<string, unknown>);
      }
    });

    const maxBal = resolveAuthoritativeBalanceFromDocs(existingDocsData).balancePKR;

    if (existingDocsData.length === 0) {
      const firstRejected = snaps.find(
        (s): s is PromiseRejectedResult => s.status === 'rejected'
      );
      if (firstRejected && (isOfflineFirestoreError(firstRejected.reason) || isPermissionDeniedFirestoreError(firstRejected.reason))) {
        throw formatEscrowFirestoreError(firstRejected.reason, 'Wallet Balance Verify');
      }
    }
    if (existingDocsData.length === 0 || maxBal + 0.01 < totalPayable) {
      throw new Error(
        `Insufficient wallet balance. Need Rs. ${totalPayable.toFixed(2)}.`
      );
    }

    const nextBal = Math.max(0, Math.round((maxBal - totalPayable) * 100) / 100);

    snaps.forEach((s, idx) => {
      if (s.status === 'fulfilled' && s.value.exists()) {
        const docData = s.value.data() as Record<string, unknown>;
        const upd = buildSyncDownwardBalanceUpdate(docData, nextBal, {
          lastEscrowDealId: params.deal.id,
          updatedAt: serverTimestamp(),
        });
        if (upd) {
          batch.update(refs[idx], upd);
        }
      }
    });
  }

  const updatePayload: Record<string, unknown> = {
    buyerUid,
    buyerId: buyerUid,
    buyerName: (params.buyerName || 'Buyer').trim().slice(0, 120),
    buyerEmail: cleanBuyerEmail,
    paymentSource: params.paymentSource,
    paymentMethod: isWalletPay
      ? 'Wallet Balance (Instant Escrow)'
      : params.paymentMethod.trim().slice(0, 80),
    transactionId: isWalletPay
      ? `WALLET-${params.deal.id.toUpperCase()}`
      : params.transactionId.trim().slice(0, 120),
    paymentTid: isWalletPay
      ? `WALLET-${params.deal.id.toUpperCase()}`
      : params.transactionId.trim().slice(0, 120),
    senderAccountTitle: isWalletPay
      ? (params.buyerName || cleanBuyerEmail || buyerUid).slice(0, 120)
      : params.senderAccountTitle.trim().slice(0, 120),
    senderAccountNumber: isWalletPay
      ? buyerUid.slice(0, 80)
      : params.senderAccountNumber.trim().slice(0, 80),
    status: isWalletPay ? 'ESCROW_HELD' : 'PAYMENT_VERIFYING',
    orderCreatedAt: serverTimestamp(),
    deliveryDeadlineAt: Timestamp.fromMillis(
      Date.now() + (isPhysicalItem ? 72 : 24) * 3600 * 1000
    ),
    updatedAt: serverTimestamp(),
  };

  if (isPhysicalItem) {
    updatePayload.buyerCity = cleanCity;
    updatePayload.buyerAddress = cleanAddress;
    updatePayload.shippingAddress = cleanAddress;
    updatePayload.buyerPhone = cleanPhone;
    updatePayload.receiverPhone = cleanPhone;
  }
  if (!isWalletPay && normalizedTid) {
    updatePayload.normalizedTid = normalizedTid;
  }
  if (params.paymentProofImage) {
    const safePayProof = params.paymentProofImage.slice(0, 700000);
    updatePayload.paymentProofImage = safePayProof;
    updatePayload.paymentProofUrl = safePayProof;
  }

  batch.update(doc(db, 'escrowDeals', params.deal.id), updatePayload);

  // Notify Seller
  const cleanSellerUid = (params.deal.sellerUid || '').trim();
  const cleanSellerEmail = (params.deal.sellerEmail || '').trim().toLowerCase();
  if (cleanSellerUid || cleanSellerEmail) {
    batch.set(doc(db, 'notifications', `notif_${params.deal.id}_paid`), {
      userId:
        cleanSellerUid ||
        `email_${cleanSellerEmail.replace(/[^a-z0-9]/g, '_').slice(0, 80)}`,
      recipientEmail: cleanSellerEmail,
      senderUid: buyerUid,
      type: 'ESCROW_NEW_ORDER',
      dealId: params.deal.id,
      title: isWalletPay ? '✅ Buyer Payment Locked in Escrow!' : '⏳ Buyer Submitted Payment!',
      body: `${(params.buyerName || 'Buyer').trim().slice(0, 60)} ne "${params.deal.title.slice(0, 70)}" par Rs. ${totalPayable.toLocaleString()} ${isWalletPay ? 'Escrow mein lock kar diya hai — ab delivery karein!' : 'ki payment proof submit kar di hai (Admin verifying).'}`,
      read: false,
      createdAt: serverTimestamp(),
    });
  }

  // Timeline message
  batch.set(
    doc(
      db,
      'escrowDeals',
      params.deal.id,
      'messages',
      `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`
    ),
    {
      dealId: params.deal.id,
      senderUid: buyerUid,
      senderName: 'Boss Escrow Guard',
      senderEmail: cleanBuyerEmail,
      senderRole: 'system',
      text: isWalletPay
        ? `Buyer locked Rs. ${totalPayable.toLocaleString()} via Wallet Balance. ${isPhysicalItem ? `📦 Deliver to ${cleanCity}. Seller ab parcel dispatch kar ke Courier details upload karein.` : '💻 Seller ab handover proof upload karein.'}`
        : `Buyer submitted payment proof of Rs. ${totalPayable.toLocaleString()} (TID: ${updatePayload.transactionId}). Waiting for Admin payment verification.`,
      createdAt: serverTimestamp(),
    }
  );

  try {
    await batch.commit();
  } catch (err) {
    if (!isWalletPay && normalizedTid) {
      const dupErr = await resolveDuplicateTidIfExistsOnServer(normalizedTid, params.transactionId);
      if (dupErr) throw dupErr;
    }
    console.error('Buyer pay awaiting escrow deal failed:', err);
    handleFirestoreError(err, OperationType.UPDATE, `escrowDeals/${params.deal.id}`, false);
    throw formatEscrowFirestoreError(err, `escrowDeals/${params.deal.id}`);
  }
}

/**
 * Seller uploads delivery proof and binds their sellerUid (important for Direct Private deals started by email).
 */
export async function submitEscrowDeliveryProof(params: {
  deal: EscrowDeal;
  deliveryNote: string;
  deliveryProofImage: string;
  sellerName: string;
  sellerEmail: string;
  courierName?: string;
  trackingId?: string;
}): Promise<void> {
  await ensureFirebaseAuth().catch(() => auth.currentUser);
  const uid = requireAuthUid();
  await auth.currentUser?.getIdToken().catch(() => null);
  const canonicalUid = requireSignedInUid();
  const cleanEmail = (auth.currentUser?.email || params.sellerEmail || '').trim().toLowerCase();
  const isSeller =
    isActorUid(params.deal.sellerUid, canonicalUid) ||
    (cleanEmail.length > 0 && params.deal.sellerEmail.toLowerCase() === cleanEmail);
  if (!isSeller) {
    throw new Error('Only the designated Seller can upload delivery proof for this deal.');
  }
  if (params.deal.deliveredAtMillis || params.deal.status === 'DELIVERED') {
    throw new Error('Delivery handover proof has already been submitted and timestamp-locked.');
  }
  if (params.deal.status !== 'ESCROW_HELD') {
    throw new Error('Delivery proof can only be uploaded after payment is held in escrow (ESCROW_HELD).');
  }

  const cleanCourier = (params.courierName || '').trim().slice(0, 80);
  const cleanTracking = (params.trackingId || '').trim().slice(0, 100);
  if (params.deal.isPhysical) {
    if (cleanCourier.length < 2) {
      throw new Error('Physical saman ke liye Courier Name (e.g. TCS, Leopards, PostEx) likhein.');
    }
    if (cleanTracking.length < 3) {
      throw new Error('Physical saman ke liye Tracking ID / CN Number likhein.');
    }
  }

  const dealRef = doc(db, 'escrowDeals', params.deal.id);
  const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  const msgRef = doc(db, 'escrowDeals', params.deal.id, 'messages', msgId);
  const safeImg = params.deliveryProofImage.slice(0, 700000);

  const updatePayload: Record<string, unknown> = {
    sellerUid: uid,
    sellerId: uid,
    sellerName: (params.sellerName || params.deal.sellerName || 'Seller').trim().slice(0, 120),
    deliveryNote: params.deliveryNote.trim().slice(0, 1000),
    deliveryProofImage: safeImg,
    deliveryProofUrls: [safeImg],
    status: 'DELIVERED',
    deliveredAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.deal.isPhysical) {
    updatePayload.courierName = cleanCourier;
    updatePayload.trackingId = cleanTracking;
    updatePayload.courierTrackingId = cleanTracking;
    updatePayload.courierSlipImage = safeImg;
    updatePayload.dispatchSlipUrl = safeImg;
  }

  const batch = writeBatch(db);
  batch.update(dealRef, updatePayload);
  batch.set(msgRef, {
    dealId: params.deal.id,
    senderUid: uid,
    senderName: (params.sellerName || 'Seller').trim().slice(0, 120),
    senderEmail: cleanEmail,
    senderRole: 'seller',
    text: params.deal.isPhysical
      ? `📦 Parcel Shipped via ${cleanCourier} | Tracking ID: ${cleanTracking}. Note: ${params.deliveryNote.trim().slice(0, 400)}`
      : `Delivery Proof Uploaded: ${params.deliveryNote.trim().slice(0, 500)}`,
    attachmentUrl: safeImg,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'notifications', `notif_${params.deal.id}_deliv`), {
    userId: params.deal.buyerUid,
    recipientEmail: params.deal.buyerEmail,
    senderUid: uid,
    type: 'ESCROW_DELIVERED',
    dealId: params.deal.id,
    title: params.deal.isPhysical ? '📦 Parcel Shipped!' : '✅ Order Delivered!',
    body: params.deal.isPhysical
      ? `"${params.deal.title.slice(0, 70)}" ${cleanCourier} (Tracking: ${cleanTracking}) se bhej diya gaya hai. Receive kar ke check karein.`
      : `Seller ne "${params.deal.title.slice(0, 70)}" ka handover proof upload kar diya hai. Tasalli kar ke Approve & Done karein.`,
    read: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `escrowDeals/${params.deal.id}`, false);
    const e = err as { code?: string; message?: string } | null;
    throw new Error(`${e?.code ? `[${e.code}] ` : ''}${e?.message || String(err)}`);
  }
}

/**
 * Step 3: ONLY Buyer (or Admin) can click "Approve & Done (Release Payment)".
 * Atomically sets deal status -> COMPLETED, credits sellerNetPayoutPKR (askingPrice - 5%)
 * to Seller's wallet docs if sellerUid is bound, and logs adminCommissionPKR (10%) to adminCommissionLedger.
 */
export async function approveAndReleaseEscrowDeal(params: {
  deal: EscrowDeal;
  actorName: string;
  actorEmail: string;
}): Promise<{ sellerCredited: boolean }> {
  const uid = requireAuthUid();
  const canonicalUid = requireSignedInUid();
  if (!isActorUid(params.deal.buyerUid, canonicalUid)) {
    throw new Error('Only the Buyer can approve delivery and release escrow payment.');
  }
  if (params.deal.status !== 'ESCROW_HELD' && params.deal.status !== 'DELIVERED') {
    throw new Error('This deal cannot be released in its current status.');
  }
  if (params.deal.settled || params.deal.sellerCredited) {
    throw new Error('Payment has already been settled and released for this deal.');
  }

  const dealRef = doc(db, 'escrowDeals', params.deal.id);
  const ledgerRef = doc(db, 'adminCommissionLedger', params.deal.id);
  const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  const msgRef = doc(db, 'escrowDeals', params.deal.id, 'messages', msgId);

  const sellerUid = (params.deal.sellerUid || '').trim();
  const buyerUid = params.deal.buyerUid;
  const netPayout = Math.round(params.deal.sellerNetPayoutPKR * 100) / 100;
  const actorEmailClean = (auth.currentUser?.email || params.actorEmail || '').trim().toLowerCase();

  // Look up buyer's referrer (Seller's referrer gets 0%, self-deals buyerUid == sellerUid get 0%)
  let buyerReferrerUid = safeStr(params.deal.buyerReferrerUid).trim();
  if (!buyerReferrerUid && buyerUid) {
    try {
      const bSnap = await getDoc(doc(db, 'users', buyerUid));
      if (bSnap.exists()) {
        buyerReferrerUid = safeStr(bSnap.get('referrerUid') || bSnap.get('referredByUid')).trim();
      }
    } catch {
      // ignore
    }
  }

  const settings = getCachedPlatformMainSettings();
  let escrowRefPercent = 0;
  let buyerCommissionPKR = 0;
  let hasBuyerRefWallet = false;
  if (
    buyerReferrerUid &&
    buyerUid !== sellerUid &&
    buyerReferrerUid !== buyerUid &&
    buyerReferrerUid !== sellerUid
  ) {
    const refRole = await getReferrerAuthorityRole(buyerReferrerUid);
    if (refRole === 'admin_partner') {
      escrowRefPercent = settings.adminEscrowRefPercent ?? 5;
    } else {
      escrowRefPercent = settings.normalEscrowRefPercent ?? 0;
    }
    if (escrowRefPercent > 0) {
      buyerCommissionPKR = Math.round(params.deal.askingPricePKR * (escrowRefPercent / 100) * 100) / 100;
      try {
        const wSnap = await getDoc(doc(db, 'userWallets', buyerReferrerUid));
        hasBuyerRefWallet = wSnap.exists();
      } catch {
        hasBuyerRefWallet = false;
      }
    }
  }

  const runReleaseBatch = async (
    sellerTargetRefs: Array<ReturnType<typeof doc>>,
    sellerCreditedFlag: boolean
  ): Promise<void> => {
    const batch = writeBatch(db);
    batch.update(dealRef, {
      status: 'COMPLETED',
      settled: true,
      sellerCredited: sellerCreditedFlag,
      commissionRecorded: true,
      buyerReferrerUid: buyerReferrerUid || null,
      buyerReferralCommissionPercent: escrowRefPercent,
      buyerReferralCommissionPKR: buyerCommissionPKR,
      completedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (sellerCreditedFlag) {
      sellerTargetRefs.forEach((ref) => {
        batch.update(ref, {
          balancePKR: increment(netPayout),
          lastEscrowDealId: params.deal.id,
          updatedAt: serverTimestamp(),
        });
      });
    }

    if (buyerCommissionPKR > 0 && buyerReferrerUid && hasBuyerRefWallet) {
      const buyerRefWallet = doc(db, 'userWallets', buyerReferrerUid);
      batch.update(buyerRefWallet, {
        balancePKR: increment(buyerCommissionPKR),
        referralCommissionPKR: increment(buyerCommissionPKR),
        referralCommissionEarnedPKR: increment(buyerCommissionPKR),
        totalEarnedPKR: increment(buyerCommissionPKR),
        lastEscrowDealId: params.deal.id,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(ledgerRef, {
      dealId: params.deal.id,
      source: 'escrow_marketplace',
      title: params.deal.title.slice(0, 140),
      buyerUid: params.deal.buyerUid,
      buyerEmail: params.deal.buyerEmail,
      buyerReferrerUid: buyerReferrerUid || null,
      buyerReferralCommissionPercent: escrowRefPercent,
      buyerReferralCommissionPKR: buyerCommissionPKR,
      sellerUid: sellerUid || 'pending_seller_claim',
      sellerEmail: params.deal.sellerEmail,
      askingPricePKR: params.deal.askingPricePKR,
      buyerFeePKR: params.deal.buyerFeePKR,
      sellerFeePKR: params.deal.sellerFeePKR,
      adminCommissionPKR: params.deal.adminCommissionPKR,
      sellerNetPayoutPKR: netPayout,
      sellerCredited: sellerCreditedFlag,
      creditedToOwnerAccount: OWNER_LEDGER_EMAIL,
      createdAt: serverTimestamp(),
    });

    batch.set(msgRef, {
      dealId: params.deal.id,
      senderUid: uid,
      senderName: 'Boss Escrow Guard',
      senderEmail: actorEmailClean,
      senderRole: 'system',
      text: sellerCreditedFlag
        ? `Deal APPROVED & COMPLETED by ${params.actorName}. Rs. ${netPayout.toLocaleString()} credited to Seller wallet (after 5% seller fee). 10% platform commission (Rs. ${params.deal.adminCommissionPKR.toLocaleString()}) logged to Owner ledger.${buyerCommissionPKR > 0 ? ` Rs. ${buyerCommissionPKR.toLocaleString()} (5%) buyer referral bonus credited to inviter.` : ''}`
        : `Deal APPROVED & COMPLETED by ${params.actorName}. Rs. ${netPayout.toLocaleString()} queued for Admin payout credit to Seller (${params.deal.sellerEmail}).`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  };

  const canAttemptSellerCredit = Boolean(sellerUid && sellerUid !== uid && netPayout > 0);
  const fullSellerRefs = [
    doc(db, 'userWallets', sellerUid || 'none'),
    doc(db, 'users', sellerUid || 'none'),
    doc(db, 'userAccounts', sellerUid || 'none'),
  ];
  const primarySellerWalletRef = [doc(db, 'userWallets', sellerUid || 'none')];

  try {
    if (canAttemptSellerCredit) {
      try {
        await runReleaseBatch(fullSellerRefs, true);
        return { sellerCredited: true };
      } catch (fullErr) {
        const code = ((fullErr as { code?: string } | null)?.code || '').toLowerCase();
        if (code.includes('not-found') || code.includes('permission-denied')) {
          try {
            await runReleaseBatch(primarySellerWalletRef, true);
            return { sellerCredited: true };
          } catch (primaryErr) {
            const pCode = ((primaryErr as { code?: string } | null)?.code || '').toLowerCase();
            if (pCode.includes('not-found')) {
              await runReleaseBatch([], false);
              return { sellerCredited: false };
            }
            throw primaryErr;
          }
        }
        throw fullErr;
      }
    }

    await runReleaseBatch([], false);
    return { sellerCredited: false };
  } catch (err) {
    console.error('Escrow approve/release batch failed:', err);
    handleFirestoreError(err, OperationType.UPDATE, `escrowDeals/${params.deal.id}`, false);
    const e = err as { code?: string; message?: string } | null;
    throw new Error(`${e?.code ? `[${e.code}] ` : ''}${e?.message || String(err)}`);
  }
}

/**
 * Step 4: Anti-Scam Dispute Guard — freezes funds (status: DISPUTED) until Admin resolves.
 */
export async function raiseEscrowDispute(params: {
  deal: EscrowDeal;
  reason: string;
  appealProofImage?: string;
  actorRole: 'buyer' | 'seller';
  actorName: string;
  actorEmail: string;
}): Promise<void> {
  const uid = requireAuthUid();
  const cleanReason = params.reason.trim().slice(0, 600);
  if (cleanReason.length < 6) {
    throw new Error('Please describe the appeal / dispute reason (at least 6 characters).');
  }
  if (params.deal.status !== 'ESCROW_HELD' && params.deal.status !== 'DELIVERED') {
    throw new Error('Appeals can only be raised while funds are held in Escrow (ESCROW_HELD or DELIVERED).');
  }

  const dealRef = doc(db, 'escrowDeals', params.deal.id);
  const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  const msgRef = doc(db, 'escrowDeals', params.deal.id, 'messages', msgId);

  const updatePayload: Record<string, unknown> = {
    status: 'DISPUTED',
    disputeReason: cleanReason,
    appealReason: cleanReason,
    appealSubmittedAt: serverTimestamp(),
    disputeRaisedByUid: uid,
    disputeRaisedByRole: params.actorRole,
    updatedAt: serverTimestamp(),
  };
  const msgPayload: Record<string, unknown> = {
    dealId: params.deal.id,
    senderUid: uid,
    senderName: 'Boss Escrow Guard',
    senderEmail: (auth.currentUser?.email || params.actorEmail || '').trim().toLowerCase(),
    senderRole: 'system',
    text: `APPEAL / DISPUTE RAISED by ${params.actorRole.toUpperCase()} (${params.actorName}): "${cleanReason}". Funds are FROZEN immediately until Admin reviews Deal Room proofs.`,
    createdAt: serverTimestamp(),
  };

  if (params.appealProofImage && params.appealProofImage.trim()) {
    const safeImg = params.appealProofImage.slice(0, 700000);
    updatePayload.appealProofImage = safeImg;
    msgPayload.attachmentUrl = safeImg;
  }

  const batch = writeBatch(db);
  batch.update(dealRef, updatePayload);
  batch.set(msgRef, msgPayload);

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `escrowDeals/${params.deal.id}`, false);
    const e = err as { code?: string; message?: string } | null;
    throw new Error(`${e?.code ? `[${e.code}] ` : ''}${e?.message || String(err)}`);
  }
}

/**
 * Binds `sellerUid` (and `sellerEmail` if missing) when a Seller opens a Direct Private Escrow deal.
 */
export async function claimSellerUidOnDeal(deal: EscrowDeal): Promise<void> {
  const uid = auth.currentUser?.uid;
  const email = (auth.currentUser?.email || '').trim().toLowerCase();
  if (!uid || deal.buyerUid === uid || isCurrentAccountBlocked(uid, email)) return;
  const matchesEmail = Boolean(email && deal.sellerEmail && deal.sellerEmail.toLowerCase() === email);
  const matchesUid = Boolean(deal.sellerUid && deal.sellerUid === uid);
  if (!matchesEmail && !matchesUid) return;
  const needsUid = !deal.sellerUid;
  const needsEmail = Boolean(email && !deal.sellerEmail);
  if (!needsUid && !needsEmail) return;
  try {
    await updateDoc(doc(db, 'escrowDeals', deal.id), {
      sellerUid: uid,
      sellerEmail: deal.sellerEmail || email,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal
  }
}

/**
 * Real-time chat observer for a specific Deal Room (`escrowDeals/{dealId}/messages`).
 */
export function observeEscrowDealMessages(
  dealId: string,
  onMessages: (messages: EscrowChatMessage[]) => void
): Unsubscribe {
  if (!dealId || isCurrentAccountBlocked(auth.currentUser?.uid, auth.currentUser?.email)) {
    onMessages([]);
    return () => {};
  }
  return onSnapshot(
    query(
      collection(db, 'escrowDeals', dealId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(25)
    ),
    { includeMetadataChanges: true },
    (snap) => {
      const msgs: EscrowChatMessage[] = snap.docs
        .map((d) => {
          const raw = d.data();
          const r = safeStr(raw.senderRole, 'buyer').toLowerCase();
          const senderRole: EscrowChatMessage['senderRole'] =
            r === 'seller' || r === 'admin' || r === 'system' ? r : 'buyer';
          return {
            id: d.id,
            dealId,
            senderUid: safeStr(raw.senderUid),
            senderName: safeStr(raw.senderName, 'Member'),
            senderEmail: safeStr(raw.senderEmail),
            senderRole,
            text: safeStr(raw.text),
            attachmentUrl: safeStr(raw.attachmentUrl) || undefined,
            createdAtMillis: tsToMillis(raw.createdAt),
          };
        })
        .reverse();
      onMessages(msgs);
    },
    (err) => {
      logFirestorePermissionSummary(err, OperationType.LIST, `escrowDeals/${dealId}/messages`);
      console.warn('Escrow messages observer error:', err);
    }
  );
}

export async function sendEscrowChatMessage(params: {
  dealId: string;
  senderName: string;
  senderEmail: string;
  senderRole: 'buyer' | 'seller' | 'admin';
  text: string;
  attachmentUrl?: string;
}): Promise<void> {
  const uid = requireAuthUid();
  const cleanText = params.text.trim().slice(0, 1000);
  if (!cleanText && !params.attachmentUrl) return;

  const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const payload: Record<string, unknown> = {
    id: msgId,
    dealId: params.dealId,
    senderUid: uid,
    senderName: (params.senderName || 'Member').trim().slice(0, 120),
    senderEmail: (auth.currentUser?.email || params.senderEmail || '').trim().toLowerCase().slice(0, 160),
    senderRole: params.senderRole,
    text: cleanText || 'Attached proof image',
    createdAt: serverTimestamp(),
    createdAtTimestamp: serverTimestamp(),
  };
  if (params.attachmentUrl) {
    const safeAtt = params.attachmentUrl.slice(0, 700000);
    payload.attachmentUrl = safeAtt;
    payload.proofUrl = safeAtt;
  }

  try {
    await setDoc(doc(db, 'escrowDeals', params.dealId, 'messages', msgId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `escrowDeals/${params.dealId}/messages/${msgId}`, false);
    throw err;
  }
}

export async function submitSellerReview(params: {
  dealId: string;
  sellerUid: string;
  sellerEmail: string;
  rating: number;
  comment: string;
  buyerName: string;
  buyerEmail: string;
}): Promise<void> {
  const buyerUid = requireAuthUid();
  const rating = Math.min(5, Math.max(1, Math.round(params.rating)));
  const cleanComment = params.comment.trim().slice(0, 500);
  const reviewRef = doc(db, 'sellerReviews', params.dealId);
  try {
    await setDoc(reviewRef, {
      sellerUid: (params.sellerUid || '').trim().slice(0, 128),
      sellerEmail: params.sellerEmail.trim().toLowerCase().slice(0, 160),
      buyerUid,
      buyerName: (params.buyerName || 'Buyer').trim().slice(0, 120),
      buyerEmail: (auth.currentUser?.email || params.buyerEmail || '').trim().toLowerCase().slice(0, 160),
      rating,
      comment: cleanComment || `${rating}-Star Verified Escrow Experience`,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `sellerReviews/${params.dealId}`, false);
    throw err;
  }
}

interface EscrowPoolEntry<T> {
  unsub: Unsubscribe;
  subscribers: Set<(val: T) => void>;
  hasData: boolean;
  lastData: T;
  stopTimer: number | null;
}

const latchedEscrowPools = new Map<string, EscrowPoolEntry<unknown>>();
const ESCROW_POOL_UNSUB_GRACE_MS = 5000;

function subscribeSessionLatchedEscrowPool<T>(
  key: string,
  initialValue: T,
  startSource: (emit: (val: T) => void) => Unsubscribe,
  onData: (val: T) => void
): Unsubscribe {
  let entry = latchedEscrowPools.get(key) as EscrowPoolEntry<T> | undefined;
  if (!entry) {
    const newEntry: EscrowPoolEntry<T> = {
      unsub: () => {},
      subscribers: new Set([onData]),
      hasData: false,
      lastData: initialValue,
      stopTimer: null,
    };
    latchedEscrowPools.set(key, newEntry as EscrowPoolEntry<unknown>);
    newEntry.unsub = startSource((val) => {
      newEntry.hasData = true;
      newEntry.lastData = val;
      newEntry.subscribers.forEach((cb) => {
        try {
          cb(val);
        } catch {
          // isolate subscriber errors
        }
      });
    });
    entry = newEntry;
  } else {
    if (entry.stopTimer !== null) {
      window.clearTimeout(entry.stopTimer);
      entry.stopTimer = null;
    }
    entry.subscribers.add(onData);
    if (entry.hasData) {
      onData(entry.lastData);
    }
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const current = latchedEscrowPools.get(key) as EscrowPoolEntry<T> | undefined;
    if (!current) return;
    current.subscribers.delete(onData);
    if (current.subscribers.size === 0 && current.stopTimer === null) {
      current.stopTimer = window.setTimeout(() => {
        const latest = latchedEscrowPools.get(key) as EscrowPoolEntry<T> | undefined;
        if (!latest || latest !== current) return;
        latest.stopTimer = null;
        if (latest.subscribers.size === 0) {
          latchedEscrowPools.delete(key);
          try {
            latest.unsub();
          } catch {
            // ignore
          }
        }
      }, ESCROW_POOL_UNSUB_GRACE_MS);
    }
  };
}

export function clearEscrowObserverCaches(): void {
  invalidatePublicMarketplaceListingsCache();
  latchedEscrowPools.forEach((entry) => {
    if (entry.stopTimer !== null) {
      window.clearTimeout(entry.stopTimer);
      entry.stopTimer = null;
    }
    try {
      entry.unsub();
    } catch {
      // ignore
    }
  });
  latchedEscrowPools.clear();
}

/**
 * Single quota-friendly, session-latched listener for marketplace seller reviews (limit 25).
 */
export function observeAllSellerReviews(
  onReviews: (reviews: SellerReview[]) => void
): Unsubscribe {
  if (!auth.currentUser?.uid || isCurrentAccountBlocked(auth.currentUser.uid, auth.currentUser.email)) {
    onReviews([]);
    return () => {};
  }
  return subscribeSessionLatchedEscrowPool<SellerReview[]>(
    'seller_reviews',
    [],
    (emit) =>
      onSnapshot(
        query(collection(db, 'sellerReviews'), orderBy('createdAt', 'desc'), limit(25)),
        (snap) => {
          const list: SellerReview[] = snap.docs.map((d) => {
            const raw = d.data();
            return {
              id: d.id,
              sellerUid: safeStr(raw.sellerUid),
              sellerEmail: safeStr(raw.sellerEmail).toLowerCase(),
              buyerUid: safeStr(raw.buyerUid),
              buyerName: safeStr(raw.buyerName, 'Buyer'),
              buyerEmail: safeStr(raw.buyerEmail).toLowerCase(),
              rating: Math.min(5, Math.max(1, Math.round(safeNum(raw.rating, 5)))),
              comment: safeStr(raw.comment),
              createdAtMillis: tsToMillis(raw.createdAt),
            };
          });
          emit(list);
        },
        (err) => {
          console.warn('sellerReviews observer notice:', err);
          emit([]);
        }
      ),
    onReviews
  );
}

/**
 * Observes real-time notifications for the signed-in user (by userId AND recipientEmail for direct deals).
 */
export function observeUserNotifications(
  userUid: string | null | undefined,
  userEmail: string | null | undefined,
  onNotifications: (notifications: AppNotification[], meta?: { hydrated: boolean }) => void
): Unsubscribe {
  if (
    !userUid ||
    !isCloudUserVerified(userUid) ||
    isCurrentAccountBlocked(userUid, userEmail || auth.currentUser?.email)
  ) {
    onNotifications([], { hydrated: true });
    return () => {};
  }

  const cleanEmail = (userEmail || auth.currentUser?.email || '').trim().toLowerCase();
  const byUid = new Map<string, AppNotification>();
  const byEmail = new Map<string, AppNotification>();
  const queryUids = Array.from(
    new Set([userUid, auth.currentUser?.uid].filter((id): id is string => Boolean(id && id.trim())))
  );
  const expectedKeysCount = queryUids.length + (cleanEmail ? 1 : 0);
  const settledKeys = new Set<string>();

  const mapNotif = (id: string, raw: Record<string, unknown>): AppNotification => {
    const tRaw = safeStr(raw.type, 'GENERAL').toUpperCase();
    const type: AppNotification['type'] =
      tRaw === 'ESCROW_NEW_ORDER' || tRaw === 'ESCROW_DELIVERED' || tRaw === 'ESCROW_COMPLETED'
        ? tRaw
        : 'GENERAL';
    return {
      id,
      userId: safeStr(raw.userId),
      recipientEmail: safeStr(raw.recipientEmail).toLowerCase() || undefined,
      type,
      dealId: safeStr(raw.dealId) || undefined,
      title: safeStr(raw.title, 'Notification'),
      body: safeStr(raw.body),
      read: Boolean(raw.read),
      createdAtMillis: tsToMillis(raw.createdAt),
    };
  };

  const emit = () => {
    const merged = new Map<string, AppNotification>();
    byUid.forEach((v, k) => merged.set(k, v));
    byEmail.forEach((v, k) => merged.set(k, v));
    onNotifications(
      Array.from(merged.values()).sort((a, b) => b.createdAtMillis - a.createdAtMillis).slice(0, 30),
      { hydrated: settledKeys.size >= expectedKeysCount }
    );
  };

  const unsubs: Unsubscribe[] = queryUids.map((qUid) =>
    onSnapshot(
      query(collection(db, 'notifications'), where('userId', '==', qUid), limit(25)),
      (snap) => {
        snap.docs.forEach((d) => byUid.set(d.id, mapNotif(d.id, d.data() as Record<string, unknown>)));
        settledKeys.add(`uid_${qUid}`);
        emit();
      },
      () => {
        settledKeys.add(`uid_${qUid}`);
        emit();
      }
    )
  );

  if (cleanEmail) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'notifications'), where('recipientEmail', '==', cleanEmail), limit(25)),
        (snap) => {
          byEmail.clear();
          snap.docs.forEach((d) =>
            byEmail.set(d.id, mapNotif(d.id, d.data() as Record<string, unknown>))
          );
          settledKeys.add('email');
          emit();
        },
        () => {
          settledKeys.add('email');
          emit();
        }
      )
    );
  }

  return () => {
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
  };
}

export async function markNotificationRead(notifId: string): Promise<void> {
  if (!auth.currentUser?.uid || !notifId || isCurrentAccountBlocked(auth.currentUser.uid, auth.currentUser.email)) return;
  try {
    await updateDoc(doc(db, 'notifications', notifId), {
      read: true,
    });
  } catch {
    // Non-fatal
  }
}

export async function markAllNotificationsRead(userUid: string, userEmail?: string): Promise<void> {
  if (
    !userUid ||
    !isCloudUserVerified(userUid) ||
    isCurrentAccountBlocked(userUid, userEmail || auth.currentUser?.email)
  ) return;
  try {
    const cleanEmail = (userEmail || auth.currentUser?.email || '').trim().toLowerCase();
    const batch = writeBatch(db);
    const queryUids = Array.from(
      new Set([userUid, auth.currentUser?.uid].filter((id): id is string => Boolean(id && id.trim())))
    );
    for (const qUid of queryUids) {
      const qUidRef = query(
        collection(db, 'notifications'),
        where('userId', '==', qUid),
        where('read', '==', false),
        limit(50)
      );
      const snapUid = await getDocs(qUidRef);
      snapUid.docs.forEach((d) => {
        batch.update(d.ref, { read: true });
      });
    }
    if (cleanEmail) {
      const qEmail = query(
        collection(db, 'notifications'),
        where('recipientEmail', '==', cleanEmail),
        where('read', '==', false),
        limit(50)
      );
      const snapEmail = await getDocs(qEmail);
      snapEmail.docs.forEach((d) => {
        batch.update(d.ref, { read: true });
      });
    }
    await batch.commit();
  } catch (err) {
    console.warn('markAllNotificationsRead notice:', err);
  }
}

export async function markDealNotificationsRead(dealId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  const cleanEmail = (auth.currentUser?.email || '').trim().toLowerCase();
  if (!uid || !dealId || isCurrentAccountBlocked(uid, cleanEmail)) return;
  const canonUid = resolveActiveCanonicalUid(uid) || uid;
  const queryUids = Array.from(new Set([canonUid, uid]));
  try {
    const batch = writeBatch(db);
    const queuedIds = new Set<string>();
    for (const qUid of queryUids) {
      const q = query(
        collection(db, 'notifications'),
        where('dealId', '==', dealId),
        where('userId', '==', qUid),
        where('read', '==', false),
        limit(25)
      );
      const snap = await getDocs(q);
      snap.docs.forEach((d) => {
        if (queuedIds.has(d.id)) return;
        queuedIds.add(d.id);
        batch.update(d.ref, { read: true });
      });
    }
    if (cleanEmail) {
      const qEmail = query(
        collection(db, 'notifications'),
        where('dealId', '==', dealId),
        where('recipientEmail', '==', cleanEmail),
        where('read', '==', false),
        limit(25)
      );
      const snapEmail = await getDocs(qEmail);
      snapEmail.docs.forEach((d) => {
        if (queuedIds.has(d.id)) return;
        queuedIds.add(d.id);
        batch.update(d.ref, { read: true });
      });
    }
    if (queuedIds.size === 0) return;
    await batch.commit();
  } catch {
    // non-fatal
  }
}

const PRESENCE_HEARTBEAT_COOLDOWN_MS = 165_000; // ~2.75 min guard for 3-min interval
const ACCOUNT_PRESENCE_MIRROR_COOLDOWN_MS = 10 * 60 * 1000; // 10 min mirror cadence to users/userAccounts
let lastPresenceHeartbeatAtMs = 0;
let lastAccountPresenceMirrorAtMs = 0;
let lastPresenceOnlineState: boolean | null = null;
let presenceHeartbeatInFlight: Promise<void> | null = null;
const presenceTargetLookupCache = new Map<string, number>();

export function isPresenceWindowActive(): boolean {
  if (!isNetworkOnline()) return false;
  if (typeof document === 'undefined') return true;
  if (document.visibilityState === 'hidden') return false;
  if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
  return true;
}

/**
 * Low-frequency, visibility/focus-aware presence heartbeat:
 * - Skips online pings when tab/window is hidden, blurred, or offline.
 * - Enforces a ~2.75 min cooldown on `userPresence/{uid}` writes (with 3-min timer)
 *   and throttles redundant `users`/`userAccounts` mirror writes to 10 min / state transitions.
 */
export async function updateEscrowPresenceHeartbeat(
  isOnline: boolean,
  canonicalUidHint?: string | null
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || isCurrentAccountBlocked(uid, auth.currentUser?.email)) return;

  if (isOnline && !isPresenceWindowActive()) {
    return;
  }

  const now = Date.now();
  if (
    isOnline &&
    lastPresenceOnlineState === true &&
    now - lastPresenceHeartbeatAtMs < PRESENCE_HEARTBEAT_COOLDOWN_MS
  ) {
    return;
  }

  if (presenceHeartbeatInFlight) {
    return presenceHeartbeatInFlight;
  }

  const transitioned = lastPresenceOnlineState !== isOnline;
  const shouldMirrorAccounts =
    !isOnline ||
    transitioned ||
    now - lastAccountPresenceMirrorAtMs >= ACCOUNT_PRESENCE_MIRROR_COOLDOWN_MS;

  lastPresenceHeartbeatAtMs = now;
  lastPresenceOnlineState = isOnline;
  if (shouldMirrorAccounts) {
    lastAccountPresenceMirrorAtMs = now;
  }

  const presencePayload = {
    uid,
    isOnline,
    lastSeenAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const mirrorTargets: Array<Promise<unknown>> = [
    setDoc(doc(db, 'userPresence', uid), presencePayload, { merge: true }),
  ];

  if (shouldMirrorAccounts) {
    const accountPatch = {
      isOnline,
      lastSeenAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const canonicalUid = (canonicalUidHint || resolveActiveCanonicalUid(uid) || '').trim();
    mirrorTargets.push(
      updateDoc(doc(db, 'users', uid), accountPatch),
      updateDoc(doc(db, 'userAccounts', uid), accountPatch)
    );
    if (canonicalUid && canonicalUid !== uid) {
      mirrorTargets.push(
        updateDoc(doc(db, 'users', canonicalUid), accountPatch),
        updateDoc(doc(db, 'userAccounts', canonicalUid), accountPatch)
      );
    }
  }

  presenceHeartbeatInFlight = Promise.allSettled(mirrorTargets)
    .then(() => undefined)
    .finally(() => {
      presenceHeartbeatInFlight = null;
    });

  return presenceHeartbeatInFlight;
}

function parsePresenceDoc(uid: string, raw: Record<string, unknown>, hasPendingWrites = false): UserPresenceInfo {
  const isOnline = Boolean(raw.isOnline);
  const rawTs = raw.lastSeenAt ?? raw.lastActiveAt ?? raw.updatedAt;
  const parsedMs = tsToMillis(rawTs, 0);
  const lastSeenAtMillis = parsedMs > 0 ? parsedMs : hasPendingWrites && isOnline ? Date.now() : 0;
  return {
    uid,
    isOnline,
    lastSeenAtMillis,
  };
}

/**
 * Fetches live `userPresence/{uid}` docs for visible counterparties not returned in the top-50 stream.
 */
export async function fetchMissingUserPresence(
  uids: string[]
): Promise<Record<string, UserPresenceInfo>> {
  if (!auth.currentUser?.uid || isCurrentAccountBlocked(auth.currentUser.uid, auth.currentUser.email)) {
    return {};
  }
  const now = Date.now();
  const toFetch = Array.from(
    new Set(
      uids
        .map((id) => (id || '').trim())
        .filter((id) => id.length >= 4 && !id.includes('@'))
    )
  )
    .filter((id) => now - (presenceTargetLookupCache.get(id) || 0) >= 60_000)
    .slice(0, 15);

  if (toFetch.length === 0) return {};
  toFetch.forEach((id) => presenceTargetLookupCache.set(id, now));

  const snaps = await Promise.allSettled(
    toFetch.map((id) => getDoc(doc(db, 'userPresence', id)))
  );
  const out: Record<string, UserPresenceInfo> = {};
  snaps.forEach((res, idx) => {
    const id = toFetch[idx];
    if (res.status === 'fulfilled' && res.value.exists()) {
      out[id] = parsePresenceDoc(
        id,
        res.value.data() as Record<string, unknown>,
        res.value.metadata.hasPendingWrites
      );
    }
  });
  return out;
}

/**
 * Single quota-friendly, session-latched observer for PII-free `userPresence` collection,
 * ordered by `lastSeenAt` desc (limit 50) so active online users are always prioritized.
 */
export function observeEscrowPresenceMap(
  onMap: (map: Record<string, UserPresenceInfo>) => void
): Unsubscribe {
  if (!auth.currentUser?.uid || isCurrentAccountBlocked(auth.currentUser.uid, auth.currentUser.email)) {
    onMap({});
    return () => {};
  }
  return subscribeSessionLatchedEscrowPool<Record<string, UserPresenceInfo>>(
    'escrow_presence_map',
    {},
    (emit) => {
      let innerUnsub: Unsubscribe = () => {};
      let disposed = false;

      const attachOrdered = () => {
        if (disposed) return;
        innerUnsub = onSnapshot(
          query(collection(db, 'userPresence'), orderBy('lastSeenAt', 'desc'), limit(50)),
          (snap) => {
            const next: Record<string, UserPresenceInfo> = {};
            snap.docs.forEach((d) => {
              next[d.id] = parsePresenceDoc(
                d.id,
                d.data() as Record<string, unknown>,
                d.metadata.hasPendingWrites
              );
            });
            emit(next);
          },
          () => {
            if (disposed) return;
            innerUnsub = onSnapshot(
              query(collection(db, 'userPresence'), limit(50)),
              (snap) => {
                const next: Record<string, UserPresenceInfo> = {};
                snap.docs.forEach((d) => {
                  next[d.id] = parsePresenceDoc(
                    d.id,
                    d.data() as Record<string, unknown>,
                    d.metadata.hasPendingWrites
                  );
                });
                emit(next);
              },
              () => emit({})
            );
          }
        );
      };

      attachOrdered();
      return () => {
        disposed = true;
        try {
          innerUnsub();
        } catch {
          // ignore
        }
      };
    },
    onMap
  );
}

/* ---------------- PRE-PURCHASE LISTING INQUIRY CHAT ---------------- */

export function getListingInquiryId(listingId: string, buyerUid: string): string {
  return `inq_${listingId}_${buyerUid}`;
}

function mapDocToInquiry(id: string, raw: Record<string, unknown>): ListingInquiry {
  return {
    id,
    listingId: safeStr(raw.listingId),
    listingTitle: safeStr(raw.listingTitle, 'Marketplace Ad'),
    listingPricePKR: safeNum(raw.listingPricePKR, 0),
    listingImageUrl: safeStr(raw.listingImageUrl) || undefined,
    isPhysical: Boolean(raw.isPhysical),
    stockQuantity:
      typeof raw.stockQuantity === 'number' && Number.isFinite(raw.stockQuantity)
        ? Math.max(0, Math.floor(raw.stockQuantity))
        : 1,
    deliveryTimeHours:
      typeof raw.deliveryTimeHours === 'number' && Number.isFinite(raw.deliveryTimeHours)
        ? raw.deliveryTimeHours
        : undefined,
    deliveryTimeLabel: safeStr(raw.deliveryTimeLabel) || undefined,
    buyerUid: safeStr(raw.buyerUid),
    buyerName: safeStr(raw.buyerName, 'Buyer'),
    buyerEmail: safeStr(raw.buyerEmail).toLowerCase(),
    sellerUid: safeStr(raw.sellerUid),
    sellerName: safeStr(raw.sellerName, 'Seller'),
    sellerEmail: safeStr(raw.sellerEmail).toLowerCase(),
    lastMessageText: safeStr(raw.lastMessageText) || undefined,
    lastSenderUid: safeStr(raw.lastSenderUid) || undefined,
    lastMessageAtMillis: tsToMillis(raw.lastMessageAt ?? raw.updatedAt ?? raw.createdAt),
    createdAtMillis: tsToMillis(raw.createdAt),
    updatedAtMillis: tsToMillis(raw.updatedAt ?? raw.createdAt),
    readAtByUid: parseUidTimestampMap(raw.readAtByUid),
    clearedAtByUid: parseUidTimestampMap(raw.clearedAtByUid),
  };
}

/**
 * Observes all pre-purchase inquiries where current user is Buyer OR Seller.
 */
export function observeUserListingInquiries(
  currentUid: string | null | undefined,
  currentEmail: string | null | undefined,
  onInquiries: (inquiries: ListingInquiry[], meta?: { hydrated: boolean }) => void,
  options?: { includeAllForAdmin?: boolean }
): Unsubscribe {
  if (
    !currentUid ||
    !isCloudUserVerified(currentUid) ||
    isCurrentAccountBlocked(currentUid, currentEmail || auth.currentUser?.email)
  ) {
    onInquiries([], { hydrated: true });
    return () => {};
  }

  const cleanEmail = (auth.currentUser?.email || currentEmail || '').trim().toLowerCase();
  const buckets = new Map<string, Map<string, ListingInquiry>>();
  const settledKeys = new Set<string>();
  const queryUids = Array.from(
    new Set([currentUid, auth.currentUser?.uid].filter((id): id is string => Boolean(id && id.trim())))
  );
  const expectedKeysCount =
    queryUids.length * 2 + (cleanEmail ? 2 : 0) + (options?.includeAllForAdmin ? 1 : 0);

  const emit = () => {
    const merged = new Map<string, ListingInquiry>();
    buckets.forEach((b) => b.forEach((v, k) => merged.set(k, v)));
    onInquiries(
      Array.from(merged.values()).sort((a, b) => b.lastMessageAtMillis - a.lastMessageAtMillis),
      { hydrated: settledKeys.size >= expectedKeysCount }
    );
  };

  const attach = (key: string, qRef: ReturnType<typeof query>) => {
    const bucket = new Map<string, ListingInquiry>();
    buckets.set(key, bucket);
    return onSnapshot(
      qRef,
      (snap) => {
        bucket.clear();
        snap.docs.forEach((d) =>
          bucket.set(d.id, mapDocToInquiry(d.id, d.data() as Record<string, unknown>))
        );
        settledKeys.add(key);
        emit();
      },
      (err) => {
        logFirestorePermissionSummary(err, OperationType.LIST, 'listingInquiries', { queryKey: key });
        console.warn(`listingInquiries observer (${key}) notice:`, err);
        settledKeys.add(key);
        emit();
      }
    );
  };

  const unsubs: Unsubscribe[] = queryUids.flatMap((qUid) => [
    attach(
      `buyerUid_${qUid}`,
      query(collection(db, 'listingInquiries'), where('buyerUid', '==', qUid), limit(30))
    ),
    attach(
      `sellerUid_${qUid}`,
      query(collection(db, 'listingInquiries'), where('sellerUid', '==', qUid), limit(30))
    ),
  ]);

  if (cleanEmail) {
    unsubs.push(
      attach(
        'sellerEmail',
        query(collection(db, 'listingInquiries'), where('sellerEmail', '==', cleanEmail), limit(30))
      ),
      attach(
        'buyerEmail',
        query(collection(db, 'listingInquiries'), where('buyerEmail', '==', cleanEmail), limit(30))
      )
    );
  }

  if (options?.includeAllForAdmin) {
    unsubs.push(
      attach(
        'admin_all_inquiries',
        query(collection(db, 'listingInquiries'), limit(50))
      )
    );
  }

  return () => {
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
  };
}

export async function markInquiryReadInFirestore(
  inquiryId: string,
  upToMillis: number
): Promise<void> {
  const authUid = auth.currentUser?.uid;
  if (!authUid || !inquiryId || isCurrentAccountBlocked(authUid, auth.currentUser?.email)) return;
  if (!Number.isFinite(upToMillis) || upToMillis < 0) return;
  try {
    await updateDoc(doc(db, 'listingInquiries', inquiryId), {
      [`readAtByUid.${authUid}`]: Math.floor(upToMillis),
    });
  } catch {
    // Non-fatal (e.g., if user is Admin observer only or offline; local state still persists)
  }
}

export async function clearInquiryChatForUser(
  inquiryId: string,
  clearCutoffMillis: number
): Promise<void> {
  const authUid = auth.currentUser?.uid;
  if (!authUid || !inquiryId || isCurrentAccountBlocked(authUid, auth.currentUser?.email)) return;
  if (!Number.isFinite(clearCutoffMillis) || clearCutoffMillis < 0) return;
  const safeTs = Math.floor(clearCutoffMillis);
  try {
    await updateDoc(doc(db, 'listingInquiries', inquiryId), {
      [`clearedAtByUid.${authUid}`]: safeTs,
      [`readAtByUid.${authUid}`]: safeTs,
    });
  } catch {
    // Non-fatal (e.g., offline or Admin observer; local clear map still applies)
  }
}

export async function clearDealChatForUser(
  dealId: string,
  clearCutoffMillis: number
): Promise<void> {
  const authUid = auth.currentUser?.uid;
  if (!authUid || !dealId || isCurrentAccountBlocked(authUid, auth.currentUser?.email)) return;
  if (!Number.isFinite(clearCutoffMillis) || clearCutoffMillis < 0) return;
  try {
    await updateDoc(doc(db, 'escrowDeals', dealId), {
      [`clearedAtByUid.${authUid}`]: Math.floor(clearCutoffMillis),
    });
  } catch {
    // Non-fatal
  }
}

export function observeListingInquiryMessages(
  inquiryId: string,
  onMessages: (messages: ListingInquiryMessage[]) => void
): Unsubscribe {
  if (
    !inquiryId ||
    !auth.currentUser?.uid ||
    isCurrentAccountBlocked(auth.currentUser.uid, auth.currentUser.email)
  ) {
    onMessages([]);
    return () => {};
  }
  return onSnapshot(
    query(
      collection(db, 'listingInquiries', inquiryId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(25)
    ),
    { includeMetadataChanges: true },
    (snap) => {
      const msgs: ListingInquiryMessage[] = snap.docs
        .map((d): ListingInquiryMessage => {
          const raw = d.data();
          const roleRaw = safeStr(raw.senderRole, 'buyer').toLowerCase();
          return {
            id: d.id,
            inquiryId,
            listingId: safeStr(raw.listingId),
            senderUid: safeStr(raw.senderUid),
            senderName: safeStr(raw.senderName, 'Member'),
            senderEmail: safeStr(raw.senderEmail),
            senderRole:
              roleRaw === 'admin'
                ? 'admin'
                : roleRaw === 'seller'
                  ? 'seller'
                  : 'buyer',
            text: safeStr(raw.text),
            attachmentUrl: safeStr(raw.attachmentUrl) || undefined,
            createdAtMillis: tsToMillis(raw.createdAt),
            isPending: Boolean(d.metadata?.hasPendingWrites),
          };
        })
        .reverse();
      onMessages(msgs);
    },
    (err) => {
      logFirestorePermissionSummary(err, OperationType.LIST, `listingInquiries/${inquiryId}/messages`);
      console.warn('Listing inquiry messages observer notice:', err);
    }
  );
}

export async function sendListingInquiryMessage(params: {
  inquiryId: string;
  listingId: string;
  listingTitle: string;
  listingPricePKR: number;
  listingImageUrl?: string;
  isPhysical: boolean;
  stockQuantity: number;
  deliveryTimeHours?: number;
  deliveryTimeLabel?: string;
  buyerUid: string;
  buyerName: string;
  buyerEmail: string;
  sellerUid: string;
  sellerName: string;
  sellerEmail: string;
  senderRole: 'buyer' | 'seller' | 'admin';
  senderName: string;
  senderEmail: string;
  text: string;
  attachmentUrl?: string;
  knownExists?: boolean;
}): Promise<string> {
  await ensureFirebaseAuth().catch(() => auth.currentUser);
  const uid = requireAuthUid();
  const canonicalUid = requireSignedInUid();
  const cleanText = params.text.trim().slice(0, 1000);
  if (!cleanText && !params.attachmentUrl) {
    throw new Error('Message khali nahi ho sakta.');
  }
  const resolvedBuyerUid =
    params.senderRole === 'buyer'
      ? uid
      : params.buyerUid;
  if (!resolvedBuyerUid) {
    throw new Error('Buyer UID missing for inquiry.');
  }
  if (isActorUid(params.sellerUid, canonicalUid) && params.senderRole === 'buyer') {
    throw new Error('Aap apni hi listing par pre-purchase chat nahi kar sakte.');
  }

  const inqRef = doc(db, 'listingInquiries', params.inquiryId);
  const msgId = `iqm_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const msgRef = doc(db, 'listingInquiries', params.inquiryId, 'messages', msgId);
  const previewText = cleanText || '📷 Photo attached';

  let threadExists = Boolean(params.knownExists);
  if (!threadExists) {
    try {
      const existingSnap = await getDoc(inqRef);
      threadExists = existingSnap.exists();
    } catch (lookupErr) {
      if (isOfflineFirestoreError(lookupErr) || isPermissionDeniedFirestoreError(lookupErr)) {
        throw formatEscrowFirestoreError(lookupErr, `listingInquiries/${params.inquiryId}`);
      }
      threadExists = false;
    }
  }
  const batch = writeBatch(db);

  if (!threadExists) {
    if (params.senderRole === 'admin') {
      throw new Error('Thread abhi exist nahi karta.');
    }
    if (resolvedBuyerUid !== uid) {
      throw new Error('Thread initiate karne ke liye Buyer ka message zaroori hai.');
    }
    const parentPayload: Record<string, unknown> = {
      listingId: params.listingId.slice(0, 128),
      listingTitle: params.listingTitle.trim().slice(0, 160),
      listingPricePKR: safeNum(params.listingPricePKR, 0),
      isPhysical: Boolean(params.isPhysical),
      stockQuantity: Math.max(0, Math.floor(params.stockQuantity)),
      deliveryTimeHours: params.deliveryTimeHours ?? (params.isPhysical ? 48 : 24),
      deliveryTimeLabel: formatEscrowDeliveryTimeLabel(
        params.deliveryTimeHours,
        params.deliveryTimeLabel
      ),
      buyerUid: resolvedBuyerUid.slice(0, 128),
      buyerName: (params.buyerName || 'Buyer').trim().slice(0, 120),
      buyerEmail: (auth.currentUser?.email || params.buyerEmail || '').trim().toLowerCase().slice(0, 160),
      sellerUid: params.sellerUid.slice(0, 128),
      sellerName: (params.sellerName || 'Seller').trim().slice(0, 120),
      sellerEmail: params.sellerEmail.trim().toLowerCase().slice(0, 160),
      lastMessageText: previewText.slice(0, 1100),
      lastSenderUid: uid,
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.listingImageUrl) {
      parentPayload.listingImageUrl = params.listingImageUrl.slice(0, 700000);
    }
    batch.set(inqRef, parentPayload);
  } else {
    batch.update(inqRef, {
      lastMessageText: previewText.slice(0, 1100),
      lastSenderUid: uid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      listingTitle: params.listingTitle.trim().slice(0, 160),
      listingPricePKR: safeNum(params.listingPricePKR, 0),
      stockQuantity: Math.max(0, Math.floor(params.stockQuantity)),
      deliveryTimeLabel: formatEscrowDeliveryTimeLabel(
        params.deliveryTimeHours,
        params.deliveryTimeLabel
      ),
    });
  }

  const resolvedBuyerEmail = (
    params.senderRole === 'buyer' ? auth.currentUser?.email || params.buyerEmail : params.buyerEmail
  )
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const resolvedSellerEmail = (
    params.senderRole === 'seller' ? auth.currentUser?.email || params.sellerEmail : params.sellerEmail
  )
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const msgPayload: Record<string, unknown> = {
    inquiryId: params.inquiryId,
    listingId: params.listingId.slice(0, 128),
    buyerUid: resolvedBuyerUid.slice(0, 128),
    buyerEmail: resolvedBuyerEmail,
    sellerUid: params.sellerUid.slice(0, 128),
    sellerEmail: resolvedSellerEmail,
    senderUid: uid,
    senderName: (params.senderName || 'Member').trim().slice(0, 120),
    senderEmail: (auth.currentUser?.email || params.senderEmail || '').trim().toLowerCase().slice(0, 160),
    senderRole: params.senderRole,
    text: previewText,
    createdAt: serverTimestamp(),
  };
  if (params.attachmentUrl) {
    msgPayload.attachmentUrl = params.attachmentUrl.slice(0, 700000);
  }

  batch.set(msgRef, msgPayload);

  try {
    await batch.commit();
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `listingInquiries/${params.inquiryId}`, false);
    throw formatEscrowFirestoreError(err, `listingInquiries/${params.inquiryId}`);
  }
}

