import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  Unsubscribe,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import {
  auth,
  db,
  ensureFirebaseAuth,
  handleFirestoreError,
  logFirestorePermissionSummary,
  OperationType,
  storage,
  safeSetDoc as setDoc,
  safeUpdateDoc as updateDoc,
  safeWriteBatch as writeBatch,
} from '../firebase';
import {
  AuctionBid,
  AuctionItem,
  AuctionMode,
  AuctionPrizeTier,
  AuctionStatus,
  AuctionWinnerClaimDetails,
  AuctionWinnerVideo,
  DEFAULT_AUCTION_BID_FEE_PKR,
  GoldenCardTierKey,
  WalletDeposit,
  WalletDepositStatus,
} from '../types/models';
import { safeNum, safeStr } from '../utils/crypto';
import {
  assertNotBlockedAccount,
  buildSyncDownwardBalanceUpdate,
  getCachedPlatformMainSettings,
  getReferrerAuthorityRole,
  isCurrentAccountBlocked,
  readDocBalancePKR,
  resolveActiveCanonicalUid,
  resolveAuthoritativeBalanceFromDocs,
} from './firestoreService';

function toMillis(val: unknown, fallback = Date.now()): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function normalizeAuctionMode(raw: unknown): AuctionMode {
  const s = safeStr(raw).trim().toUpperCase();
  if (s === 'SNIPER_2H' || s === 'SNIPER' || s === '2H_SNIPER') return 'SNIPER_2H';
  if (s === 'WEEKLY_MEGA' || s === 'MEGA' || s === 'WEEKLY') return 'WEEKLY_MEGA';
  return 'REVERSE_COUNT';
}

function normalizeAuctionStatus(raw: unknown): AuctionStatus {
  const s = safeStr(raw).trim().toUpperCase();
  if (s === 'UPCOMING' || s === 'SCHEDULED') return 'UPCOMING';
  if (
    s === 'ENDED' ||
    s === 'CLOSED' ||
    s === 'COMPLETED' ||
    s === 'COMPLETE' ||
    s === 'SETTLED' ||
    s === 'WINNER_ANNOUNCED' ||
    s === 'FINISHED' ||
    s === 'ARCHIVED'
  ) {
    return 'ENDED';
  }
  if (s === 'CANCELLED' || s === 'CANCELED') return 'CANCELLED';
  return 'LIVE';
}

function normalizeDepositStatus(raw: unknown): WalletDepositStatus {
  const s = safeStr(raw).trim().toUpperCase();
  if (s === 'APPROVED' || s === 'COMPLETED' || s === 'CREDITED') return 'APPROVED';
  if (s === 'REJECTED' || s === 'DECLINED' || s === 'CANCELLED') return 'REJECTED';
  return 'PENDING';
}

export function normalizeTransactionId(rawTid: string): string {
  return rawTid
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 100);
}

/* ==================== WALLET TOP-UP DEPOSITS (walletDeposits) ==================== */

const inFlightDepositTids = new Set<string>();

export async function submitWalletDeposit(params: {
  amountPKR: number;
  transactionId: string;
  paymentMethod: string;
  bankName?: string;
  senderAccountTitle?: string;
  senderAccountNumber?: string;
  screenshotUrl: string;
  userName?: string;
  userEmail?: string;
}): Promise<string> {
  await ensureFirebaseAuth().catch(() => auth.currentUser);
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Please sign in with your verified Google account to deposit funds.');
  }
  await currentUser.getIdToken().catch(() => null);
  const authUid = currentUser.uid;
  const authEmailLower = (currentUser.email || '').trim().toLowerCase();
  const canonicalUid = resolveActiveCanonicalUid(authUid) || authUid;
  assertNotBlockedAccount(canonicalUid, authEmailLower || params.userEmail, 'wallet deposit');
  const amount = Math.round(Number(params.amountPKR) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 50 || amount > 1000000) {
    throw new Error('Please enter a valid deposit amount between Rs. 50 and Rs. 1,000,000.');
  }
  const rawTid = params.transactionId.trim();
  const normalizedTid = normalizeTransactionId(rawTid);
  if (normalizedTid.length < 4) {
    throw new Error('Please enter a valid Transaction ID (TID) — minimum 4 characters.');
  }
  if (!params.screenshotUrl || params.screenshotUrl.trim().length < 16) {
    throw new Error('Please upload a clear payment receipt screenshot.');
  }
  if (params.screenshotUrl.length > 650000) {
    throw new Error('Receipt screenshot is too large. Please pick a smaller image.');
  }

  if (inFlightDepositTids.has(normalizedTid)) {
    throw new Error('Yeh deposit request pehle hi submit ho rahi hai. Barah-e-karam intezar karein.');
  }
  inFlightDepositTids.add(normalizedTid);

  try {
    const tidRef = doc(db, 'usedTransactionIds', normalizedTid);
    const dupTidMessage = `Duplicate Transaction ID (${rawTid}): Yeh TID pehle hi kisi deposit, campaign ya escrow deal mein use ho chuki hai.`;
    try {
      const serverTidSnap = await getDocFromServer(tidRef);
      if (serverTidSnap.exists()) {
        throw new Error(dupTidMessage);
      }
    } catch (err) {
      if (err instanceof Error && err.message === dupTidMessage) {
        throw err;
      }
      try {
        const cachedTid = await getDoc(tidRef);
        if (cachedTid.exists()) {
          throw new Error(dupTidMessage);
        }
      } catch (cacheErr) {
        if (cacheErr instanceof Error && cacheErr.message === dupTidMessage) {
          throw cacheErr;
        }
      }
    }

    const depositId = `dep_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const depositRef = doc(db, 'walletDeposits', depositId);
    const cleanEmail = (authEmailLower || params.userEmail || '').trim().toLowerCase().slice(0, 160);
    const cleanName = (params.userName || currentUser.displayName || 'Boss Member').trim().slice(0, 120);
    const cleanMethod = (params.paymentMethod || 'Bank Transfer').trim().slice(0, 80);

    const batch = writeBatch(db);
    batch.set(tidRef, {
      tid: normalizedTid,
      transactionId: rawTid.slice(0, 120),
      normalizedTid,
      rawTransactionId: rawTid.slice(0, 120),
      source: 'wallet_deposit',
      refId: depositId,
      depositId,
      userId: authUid,
      ...(canonicalUid !== authUid ? { canonicalUid } : {}),
      userEmail: cleanEmail,
      amountPKR: amount,
      paymentMethod: cleanMethod,
      usedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const depositPayload: Record<string, unknown> = {
      id: depositId,
      userId: authUid,
      ownerUid: authUid,
      ...(canonicalUid !== authUid ? { canonicalUid } : {}),
      userName: cleanName,
      userEmail: cleanEmail,
      amountPKR: amount,
      paymentMethod: cleanMethod,
      transactionId: rawTid.slice(0, 120),
      normalizedTid,
      screenshotUrl: params.screenshotUrl,
      proofImageUrl: params.screenshotUrl,
      status: 'PENDING',
      settled: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.bankName?.trim()) {
      depositPayload.bankName = params.bankName.trim().slice(0, 120);
    }
    if (params.senderAccountTitle?.trim()) {
      depositPayload.senderAccountTitle = params.senderAccountTitle.trim().slice(0, 120);
    }
    if (params.senderAccountNumber?.trim()) {
      depositPayload.senderAccountNumber = params.senderAccountNumber.trim().slice(0, 80);
    }

    // Write ONLY to walletDeposits (single source of truth) so Admin approval
    // can never double-credit a mirrored deposits/{id} document (e.g. 5000 -> 10000).
    batch.set(depositRef, depositPayload);
    try {
      await batch.commit();
      return depositId;
    } catch (commitErr) {
      try {
        const dupCheck = await getDocFromServer(tidRef);
        if (dupCheck.exists()) {
          throw new Error(dupTidMessage);
        }
      } catch (dupErr) {
        if (dupErr instanceof Error && dupErr.message === dupTidMessage) {
          throw dupErr;
        }
      }
      handleFirestoreError(commitErr, OperationType.CREATE, `walletDeposits/${depositId}`, false);
      throw commitErr;
    }
  } finally {
    inFlightDepositTids.delete(normalizedTid);
  }
}

export function observeUserWalletDeposits(
  uid: string,
  onData: (deposits: WalletDeposit[]) => void
): Unsubscribe {
  const effectiveCheckUid = uid || auth.currentUser?.uid || '';
  if (!effectiveCheckUid || isCurrentAccountBlocked(effectiveCheckUid, auth.currentUser?.email)) {
    onData([]);
    return () => {};
  }

  return attachWhenAuthReady(() => {
    const authUid = auth.currentUser?.uid || '';
    if (!authUid) {
      onData([]);
      return () => {};
    }

    const byId = new Map<string, WalletDeposit>();
    const mapDoc = (d: { id: string; data: () => Record<string, unknown> }): WalletDeposit => {
      const raw = d.data();
      return {
        id: d.id,
        userId: safeStr(raw.userId, authUid),
        ownerUid: safeStr(raw.ownerUid, authUid),
        userName: safeStr(raw.userName),
        userEmail: safeStr(raw.userEmail).toLowerCase(),
        amountPKR: safeNum(raw.amountPKR, 0),
        paymentMethod: safeStr(raw.paymentMethod, 'Bank Transfer'),
        bankName: typeof raw.bankName === 'string' ? raw.bankName : undefined,
        transactionId: safeStr(raw.transactionId),
        normalizedTid: typeof raw.normalizedTid === 'string' ? raw.normalizedTid : undefined,
        senderAccountTitle:
          typeof raw.senderAccountTitle === 'string' ? raw.senderAccountTitle : undefined,
        senderAccountNumber:
          typeof raw.senderAccountNumber === 'string' ? raw.senderAccountNumber : undefined,
        screenshotUrl: typeof raw.screenshotUrl === 'string' ? raw.screenshotUrl : undefined,
        status: normalizeDepositStatus(raw.status),
        rejectionReason:
          typeof raw.rejectionReason === 'string' ? raw.rejectionReason : undefined,
        createdAtMillis: toMillis(raw.createdAt),
      };
    };

    const emit = () => {
      const items = Array.from(byId.values()).sort(
        (a, b) => b.createdAtMillis - a.createdAtMillis
      );
      onData(items);
    };

    // Rule checks `resource.data.userId == request.auth.uid`
    const qRef = query(
      collection(db, 'walletDeposits'),
      where('userId', '==', authUid),
      limit(25)
    );
    let fallbackAttempted = false;
    return onSnapshot(
      qRef,
      (snap) => {
        byId.clear();
        snap.docs.forEach((d) => byId.set(d.id, mapDoc(d)));
        emit();
      },
      (err) => {
        logFirestorePermissionSummary(err, OperationType.LIST, 'walletDeposits', {
          queriedUserId: authUid,
          canonicalUid: uid || null,
        });
        if (!fallbackAttempted && auth.currentUser) {
          fallbackAttempted = true;
          void (async () => {
            try {
              await auth.currentUser?.getIdToken(true).catch(() => null);
              const snap = await getDocs(qRef);
              byId.clear();
              snap.docs.forEach((d) => byId.set(d.id, mapDoc(d)));
              emit();
            } catch {
              emit();
            }
          })();
          return;
        }
        emit();
      }
    );
  });
}

/* ==================== 3-MODE LIVE AUCTIONS (auctions & auctionBids) ==================== */

function parseClaimDetails(raw: unknown): AuctionWinnerClaimDetails | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const phone = safeStr(obj.phone);
  const name = safeStr(obj.name);
  const address = safeStr(obj.address);
  const videoUrlRaw = safeStr(obj.videoUrl || obj.receivingVideoUrl).trim();
  const videoUrl = videoUrlRaw && /^https?:\/\//i.test(videoUrlRaw) ? videoUrlRaw : undefined;
  if (!phone && !name && !address && !videoUrl) return undefined;
  const rawType = safeStr(obj.videoType).toLowerCase();
  return {
    name,
    phone,
    address,
    email: typeof obj.email === 'string' && obj.email.trim() ? obj.email.trim() : undefined,
    submittedAtMillis: obj.submittedAt ? toMillis(obj.submittedAt) : undefined,
    videoUrl,
    videoType: rawType === 'storage' || rawType === 'link' ? rawType : videoUrl ? 'link' : undefined,
    videoCaption:
      typeof obj.videoCaption === 'string' && obj.videoCaption.trim()
        ? obj.videoCaption.trim()
        : undefined,
    videoUploadedAtMillis: obj.videoUploadedAt
      ? toMillis(obj.videoUploadedAt)
      : obj.receivingVideoUploadedAt
        ? toMillis(obj.receivingVideoUploadedAt)
        : undefined,
  };
}

function parsePrizeTiers(rawList: unknown): AuctionPrizeTier[] | undefined {
  if (!Array.isArray(rawList) || rawList.length === 0) return undefined;
  const tiers: AuctionPrizeTier[] = [];
  rawList.slice(0, 10).forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const item = entry as Record<string, unknown>;
    const rank = Math.max(1, Math.min(10, Math.floor(safeNum(item.rank, idx + 1))));
    const title = safeStr(item.title || item.prizeName || item.name, `Prize #${rank}`);
    const prizeName = safeStr(item.prizeName || item.title || item.name) || undefined;
    const prizeValuePKR = Math.max(0, safeNum(item.prizeValuePKR ?? item.valuePKR ?? item.value, 0));
    const imgRaw = item.imageUrl ?? item.prizeImageUrl ?? item.photoUrl;
    const imageUrl = typeof imgRaw === 'string' && imgRaw.trim() ? imgRaw.trim() : undefined;
    const winnerId =
      typeof item.winnerId === 'string' && item.winnerId.trim()
        ? item.winnerId.trim()
        : typeof item.winnerUid === 'string' && item.winnerUid.trim()
          ? item.winnerUid.trim()
          : undefined;
    const winnerUid =
      typeof item.winnerUid === 'string' && item.winnerUid.trim()
        ? item.winnerUid.trim()
        : winnerId;
    const winnerName =
      typeof item.winnerName === 'string' && item.winnerName.trim()
        ? item.winnerName.trim()
        : undefined;
    const winningBidAmount =
      typeof item.winningBidAmount === 'number' && Number.isFinite(item.winningBidAmount)
        ? Math.floor(item.winningBidAmount)
        : undefined;

    tiers.push({
      rank,
      title,
      prizeName,
      prizeValuePKR,
      imageUrl,
      winnerName,
      winnerId,
      winnerUid,
      winningBidAmount,
      winnerClaimDetails: parseClaimDetails(item.winnerClaimDetails),
    });
  });

  if (tiers.length === 0) return undefined;
  return tiers.sort((a, b) => a.rank - b.rank);
}

function mapAuctionDoc(id: string, raw: Record<string, unknown>): AuctionItem {
  const mode = normalizeAuctionMode(raw.mode ?? raw.auctionMode ?? raw.type);
  const defaultFee = DEFAULT_AUCTION_BID_FEE_PKR[mode];
  const minBid = Math.max(1, Math.floor(safeNum(raw.minBidNumber, 1)));
  const maxBid = Math.max(minBid, Math.floor(safeNum(raw.maxBidNumber, 500)));
  const endsAtMillis = raw.endsAt
    ? toMillis(raw.endsAt, 0) || undefined
    : raw.endTime
      ? toMillis(raw.endTime, 0) || undefined
      : undefined;
  const prizes = parsePrizeTiers(raw.prizes);
  const winners = parsePrizeTiers(raw.winners);

  const rawDiscount = raw.comboPackDiscountPercent;
  const parsedDiscount =
    typeof rawDiscount === 'number' && Number.isFinite(rawDiscount)
      ? rawDiscount
      : typeof rawDiscount === 'string' &&
          rawDiscount.trim() !== '' &&
          Number.isFinite(Number(rawDiscount))
        ? Number(rawDiscount)
        : 15;
  const comboPackDiscountPercent = Math.min(90, Math.max(0, Math.round(parsedDiscount * 100) / 100));

  const winnerClaims: Record<string, AuctionWinnerClaimDetails> | undefined =
    raw.winnerClaims && typeof raw.winnerClaims === 'object'
      ? Object.entries(raw.winnerClaims as Record<string, unknown>).reduce<
          Record<string, AuctionWinnerClaimDetails>
        >((acc, [k, v]) => {
          const parsed = parseClaimDetails(v);
          if (parsed) acc[k] = parsed;
          return acc;
        }, {})
      : undefined;

  const winnerUids = Array.isArray(raw.winnerUids)
    ? raw.winnerUids.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    : undefined;

  const inferredWinnerCount = Math.max(
    1,
    Math.min(
      10,
      Math.floor(safeNum(raw.winnerCount, prizes?.length || winners?.length || 1))
    )
  );

  const settledAtMillis = raw.settledAt
    ? toMillis(raw.settledAt, 0) || undefined
    : raw.updatedAt && normalizeAuctionStatus(raw.status) === 'ENDED'
      ? toMillis(raw.updatedAt, 0) || undefined
      : undefined;

  const normalizedStatus = normalizeAuctionStatus(raw.status);
  const isFreshLive = normalizedStatus === 'LIVE';
  const rawRestartTs = raw.restartedAt ?? raw.restartAt ?? raw.lastRestartedAt;
  const restartedAtMillis = rawRestartTs ? toMillis(rawRestartTs, 0) || undefined : undefined;
  const updatedAtMillis = raw.updatedAt ? toMillis(raw.updatedAt, 0) || undefined : undefined;
  // Ignore stale pre-restart endsAt so a restarted auction never displays 00:00:00 or re-settles immediately
  const effectiveEndsAtMillis =
    isFreshLive && restartedAtMillis && endsAtMillis && endsAtMillis < restartedAtMillis
      ? undefined
      : endsAtMillis;
  const createdAtMillis =
    toMillis(raw.createdAt, 0) || restartedAtMillis || updatedAtMillis || 0;

  return {
    id,
    title: safeStr(raw.title, 'Boss Social Gift Auction'),
    description: safeStr(raw.description),
    prizeName: safeStr(raw.prizeName, safeStr(raw.title, 'Mystery Gift')),
    prizeValuePKR: Math.max(0, safeNum(raw.prizeValuePKR, 0)),
    imageUrl:
      typeof raw.imageUrl === 'string' && raw.imageUrl.trim()
        ? raw.imageUrl.trim()
        : typeof raw.prizeImageUrl === 'string' && raw.prizeImageUrl.trim()
          ? raw.prizeImageUrl.trim()
          : undefined,
    prizes,
    winners: isFreshLive ? undefined : winners,
    winnerCount: inferredWinnerCount,
    winnerUids: isFreshLive ? undefined : winnerUids,
    winnerClaims: isFreshLive ? undefined : winnerClaims,
    comboPackDiscountPercent,
    mode,
    status: normalizedStatus,
    entryFeePKR: Math.max(0, safeNum(raw.entryFeePKR, 0)),
    bidFeePKR: Math.max(1, safeNum(raw.bidFeePKR, defaultFee)),
    minBidNumber: minBid,
    maxBidNumber: maxBid,
    totalBids: Math.max(
      0,
      Math.floor(
        Math.max(
          safeNum(raw.totalBids, 0),
          safeNum(raw.exactBids, 0),
          safeNum(raw.totalBidsCount, 0)
        )
      )
    ),
    targetBidCount:
      raw.targetBidCount !== undefined && safeNum(raw.targetBidCount, 0) > 0
        ? Math.floor(safeNum(raw.targetBidCount, 0))
        : undefined,
    endsAtMillis: effectiveEndsAtMillis,
    lastBidderName: typeof raw.lastBidderName === 'string' ? raw.lastBidderName : undefined,
    lastBidderUid: typeof raw.lastBidderUid === 'string' ? raw.lastBidderUid : undefined,
    lastBidAmount:
      typeof raw.lastBidAmount === 'number' && Number.isFinite(raw.lastBidAmount)
        ? Math.floor(raw.lastBidAmount)
        : typeof raw.highestBidNumber === 'number' && Number.isFinite(raw.highestBidNumber)
          ? Math.floor(raw.highestBidNumber)
          : undefined,
    winnerName: isFreshLive ? undefined : typeof raw.winnerName === 'string' ? raw.winnerName : undefined,
    winnerId: isFreshLive
      ? undefined
      : typeof raw.winnerId === 'string' && raw.winnerId.trim()
        ? raw.winnerId.trim()
        : typeof raw.winnerUid === 'string' && raw.winnerUid.trim()
          ? raw.winnerUid.trim()
          : undefined,
    winnerUid: isFreshLive
      ? undefined
      : typeof raw.winnerUid === 'string' && raw.winnerUid.trim()
        ? raw.winnerUid.trim()
        : typeof raw.winnerId === 'string' && raw.winnerId.trim()
          ? raw.winnerId.trim()
          : undefined,
    winningBidAmount: isFreshLive
      ? undefined
      : typeof raw.winningBidAmount === 'number'
        ? Math.floor(raw.winningBidAmount)
        : undefined,
    winnerClaimDetails: isFreshLive ? undefined : parseClaimDetails(raw.winnerClaimDetails),
    vouchersDistributed: isFreshLive ? false : Boolean(raw.vouchersDistributed),
    roundNumber: Math.max(1, Math.floor(safeNum(raw.roundNumber, 1))),
    restartedAtMillis,
    settledAtMillis: isFreshLive ? undefined : settledAtMillis,
    createdAtMillis,
  };
}

function attachWhenAuthReady(attach: () => Unsubscribe): Unsubscribe {
  let disposed = false;
  let snapUnsub: Unsubscribe | null = null;
  let authUnsub: Unsubscribe | null = null;

  const start = () => {
    if (disposed || snapUnsub || !auth.currentUser) return;
    snapUnsub = attach();
  };

  if (auth.currentUser) {
    start();
  } else {
    authUnsub = auth.onAuthStateChanged((fbUser) => {
      if (fbUser && !disposed) {
        start();
        if (authUnsub) {
          authUnsub();
          authUnsub = null;
        }
      }
    });
    void ensureFirebaseAuth().then((u) => {
      if (u && !disposed) start();
    });
  }

  return () => {
    disposed = true;
    if (authUnsub) {
      try {
        authUnsub();
      } catch {
        // ignore
      }
      authUnsub = null;
    }
    if (snapUnsub) {
      try {
        snapUnsub();
      } catch {
        // ignore
      }
      snapUnsub = null;
    }
  };
}

interface AuctionPoolEntry<T> {
  unsub: Unsubscribe;
  subscribers: Set<(data: T) => void>;
  hasData: boolean;
  lastData: T;
}

const latchedAuctionLivePools = new Map<string, AuctionPoolEntry<unknown>>();

function subscribeSessionLatchedAuctionPool<T>(
  key: string,
  initialValue: T,
  startSource: (emit: (val: T) => void) => Unsubscribe,
  onData: (val: T) => void
): Unsubscribe {
  let entry = latchedAuctionLivePools.get(key) as AuctionPoolEntry<T> | undefined;
  if (!entry) {
    const newEntry: AuctionPoolEntry<T> = {
      unsub: () => {},
      subscribers: new Set([onData]),
      hasData: false,
      lastData: initialValue,
    };
    latchedAuctionLivePools.set(key, newEntry as AuctionPoolEntry<unknown>);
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
    entry.subscribers.add(onData);
    if (entry.hasData) {
      onData(entry.lastData);
    }
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const current = latchedAuctionLivePools.get(key) as AuctionPoolEntry<T> | undefined;
    current?.subscribers.delete(onData);
  };
}

export function clearAuctionObserverCaches(): void {
  latchedAuctionLivePools.forEach((entry) => {
    try {
      entry.unsub();
    } catch {
      // ignore
    }
  });
  latchedAuctionLivePools.clear();
}

export function observeLiveAuctions(onData: (auctions: AuctionItem[]) => void): Unsubscribe {
  if (isCurrentAccountBlocked(auth.currentUser?.uid, auth.currentUser?.email)) {
    onData([]);
    return () => {};
  }
  // Intentionally avoid orderBy('createdAt', 'desc') because Firestore silently excludes
  // restarted/cloned auction documents if createdAt is missing, null, or pending serverTimestamp.
  return subscribeSessionLatchedAuctionPool<AuctionItem[]>(
    'auctions_live',
    [],
    (emit) =>
      attachWhenAuthReady(() => {
        const q = query(collection(db, 'auctions'), limit(15));
        return onSnapshot(
          q,
          (snap) => {
            const items = snap.docs
              .map((d) => mapAuctionDoc(d.id, d.data() as Record<string, unknown>))
              .sort(
                (a, b) =>
                  Math.max(b.restartedAtMillis || 0, b.createdAtMillis || 0) -
                  Math.max(a.restartedAtMillis || 0, a.createdAtMillis || 0)
              );
            emit(items);
          },
          (err) => {
            console.warn('observeLiveAuctions notice:', err?.message || err);
          }
        );
      }),
    onData
  );
}

const COMPLETED_AUCTION_STATUSES = [
  'ENDED',
  'ended',
  'CLOSED',
  'closed',
  'COMPLETED',
  'completed',
  'SETTLED',
  'settled',
  'WINNER_ANNOUNCED',
  'FINISHED',
];

export function observeCompletedAuctionsHistory(
  onData: (auctions: AuctionItem[]) => void
): Unsubscribe {
  return subscribeSessionLatchedAuctionPool<AuctionItem[]>(
    'auctions_completed_history',
    [],
    (emit) =>
      attachWhenAuthReady(() => {
        const q = query(
          collection(db, 'auctions'),
          where('status', 'in', COMPLETED_AUCTION_STATUSES),
          limit(15)
        );
        return onSnapshot(
          q,
          (snap) => {
            const items = snap.docs
              .map((d) => mapAuctionDoc(d.id, d.data() as Record<string, unknown>))
              .sort(
                (a, b) =>
                  (b.settledAtMillis || b.createdAtMillis) - (a.settledAtMillis || a.createdAtMillis)
              );
            emit(items);
          },
          (err) => {
            console.warn('observeCompletedAuctionsHistory notice:', err?.message || err);
          }
        );
      }),
    onData
  );
}

export function observeAuctionWinnerVideos(
  onData: (videos: AuctionWinnerVideo[]) => void
): Unsubscribe {
  return subscribeSessionLatchedAuctionPool<AuctionWinnerVideo[]>(
    'auction_winner_videos',
    [],
    (emit) =>
      attachWhenAuthReady(() => {
        const q = query(collection(db, 'auctionWinnerVideos'), limit(20));
        return onSnapshot(
          q,
          (snap) => {
            const videos: AuctionWinnerVideo[] = snap.docs
              .map((d) => {
                const raw = d.data() as Record<string, unknown>;
                const videoUrl = safeStr(raw.videoUrl).trim();
                if (!videoUrl || !/^https?:\/\//i.test(videoUrl)) return null;
                const rawType = safeStr(raw.videoType).toLowerCase();
                return {
                  id: d.id,
                  auctionId: safeStr(raw.auctionId),
                  auctionTitle: safeStr(raw.auctionTitle, 'Auction Prize'),
                  prizeTitle: safeStr(raw.prizeTitle, 'Winner Prize'),
                  prizeImageUrl:
                    typeof raw.prizeImageUrl === 'string' && raw.prizeImageUrl.trim()
                      ? raw.prizeImageUrl.trim()
                      : undefined,
                  rank: Math.max(1, Math.min(10, Math.floor(safeNum(raw.rank, 1)))),
                  winnerUid: safeStr(raw.winnerUid),
                  winnerName: safeStr(raw.winnerName, 'Boss Winner'),
                  winningBidAmount:
                    typeof raw.winningBidAmount === 'number' && Number.isFinite(raw.winningBidAmount)
                      ? Math.floor(raw.winningBidAmount)
                      : undefined,
                  videoUrl,
                  videoType: rawType === 'storage' ? 'storage' : 'link',
                  caption:
                    typeof raw.caption === 'string' && raw.caption.trim()
                      ? raw.caption.trim()
                      : undefined,
                  createdAtMillis: toMillis(raw.createdAt || raw.updatedAt),
                } as AuctionWinnerVideo;
              })
              .filter((v): v is AuctionWinnerVideo => v !== null)
              .sort((a, b) => b.createdAtMillis - a.createdAtMillis);
            emit(videos);
          },
          (err) => {
            console.warn('observeAuctionWinnerVideos notice:', err?.message || err);
          }
        );
      }),
    onData
  );
}

export function observeUserAuctionBids(
  uid: string,
  onData: (bids: AuctionBid[]) => void
): Unsubscribe {
  if (!uid || isCurrentAccountBlocked(uid, auth.currentUser?.email)) {
    onData([]);
    return () => {};
  }
  const authUid = auth.currentUser?.uid || '';
  const queryUids = Array.from(new Set([uid, authUid].filter((v): v is string => Boolean(v && v.trim()))));
  const poolKey = `user_bids_${queryUids.join('_')}`;

  return subscribeSessionLatchedAuctionPool<AuctionBid[]>(
    poolKey,
    [],
    (emitData) => {
      const buckets = new Map<string, Map<string, AuctionBid>>();

      const emit = () => {
        const merged = new Map<string, AuctionBid>();
        buckets.forEach((b) => b.forEach((v, k) => merged.set(k, v)));
        emitData(Array.from(merged.values()).sort((a, b) => b.createdAtMillis - a.createdAtMillis));
      };

      const unsubs = queryUids.map((qUid) => {
        const bucket = new Map<string, AuctionBid>();
        buckets.set(qUid, bucket);
        return onSnapshot(
          query(collection(db, 'auctionBids'), where('userId', '==', qUid), limit(25)),
          (snap) => {
            bucket.clear();
            snap.docs.forEach((d) => {
              const raw = d.data();
              const stRaw = safeStr(raw.status, 'ACTIVE').toUpperCase();
              const status: AuctionBid['status'] =
                stRaw === 'WON'
                  ? 'WON'
                  : stRaw === 'LOST_REFUNDED_VOUCHER' || stRaw === 'REFUNDED'
                    ? 'LOST_REFUNDED_VOUCHER'
                    : stRaw === 'CANCELLED'
                      ? 'CANCELLED'
                      : 'ACTIVE';
              bucket.set(d.id, {
                id: d.id,
                auctionId: safeStr(raw.auctionId),
                auctionTitle: safeStr(raw.auctionTitle, 'Auction'),
                mode: normalizeAuctionMode(raw.mode),
                userId: safeStr(raw.userId, qUid),
                ownerUid: safeStr(raw.ownerUid, qUid),
                userName: safeStr(raw.userName),
                userEmail: safeStr(raw.userEmail),
                bidAmount: Math.floor(safeNum(raw.bidAmount, 0)),
                bidFeePKR: safeNum(raw.bidFeePKR, 0),
                entryFeePKR: safeNum(raw.entryFeePKR, 0),
                status,
                roundNumber: Math.max(1, Math.floor(safeNum(raw.roundNumber, 1))),
                createdAtMillis: toMillis(raw.createdAt),
              });
            });
            emit();
          },
          () => {
            emit();
          }
        );
      });

      return () => {
        unsubs.forEach((u) => {
          try {
            u();
          } catch {
            // ignore
          }
        });
      };
    },
    onData
  );
}

export async function placeAuctionBid(params: {
  auction: AuctionItem;
  bidAmount: number;
  hasAlreadyEntered?: boolean;
  userName?: string;
  userEmail?: string;
  goldenCardDiscountAppliedPKR?: number;
  goldenCardTierUsed?: GoldenCardTierKey;
}): Promise<{ bidId: string; extendedBy60s: boolean; deductedPKR: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Bid lagane ke liye verified Google account se sign in karein.');
  }
  const uid = resolveActiveCanonicalUid(currentUser.uid) || currentUser.uid;
  const authUid = currentUser.uid;
  assertNotBlockedAccount(uid, params.userEmail || currentUser.email, 'auction bidding');
  const { auction, bidAmount } = params;

  if (auction.status !== 'LIVE') {
    throw new Error('Yeh auction abhi LIVE nahi hai.');
  }
  if (!Number.isInteger(bidAmount)) {
    throw new Error('Sirf poora number (whole number) likhein — point (jaise 5.3) allowed nahi hai.');
  }
  const minN = Math.max(1, Math.floor(auction.minBidNumber ?? 1));
  const maxN = Math.max(minN, Math.floor(auction.maxBidNumber ?? 500));
  if (bidAmount < minN || bidAmount > maxN) {
    throw new Error(`Bid number ${minN} se ${maxN} ke darmiyan hona chahiye.`);
  }
  if (auction.targetBidCount && auction.totalBids >= auction.targetBidCount) {
    throw new Error('Is auction ka target bid count poora ho chuka hai.');
  }
  const nowMs = Date.now();
  if (auction.endsAtMillis && auction.endsAtMillis <= nowMs) {
    throw new Error('Is auction ka waqt khatam ho chuka hai.');
  }

  const bidFeePKR = Math.max(1, Math.round(auction.bidFeePKR * 100) / 100);
  const entryFeePKR =
    !params.hasAlreadyEntered && (auction.entryFeePKR ?? 0) > 0
      ? Math.round(auction.entryFeePKR * 100) / 100
      : 0;
  const rawTotalDeductPKR = Math.round((bidFeePKR + entryFeePKR) * 100) / 100;
  const appliedGoldenDiscount =
    params.goldenCardTierUsed && Number(params.goldenCardDiscountAppliedPKR) > 0
      ? Math.min(rawTotalDeductPKR, Math.round(Number(params.goldenCardDiscountAppliedPKR) * 100) / 100)
      : 0;
  const totalDeductPKR = Math.max(0, Math.round((rawTotalDeductPKR - appliedGoldenDiscount) * 100) / 100);

  const cleanEmailLower = (params.userEmail || currentUser.email || '').trim().toLowerCase().slice(0, 160);
  const rawCandidateRefs = [
    doc(db, 'userWallets', authUid),
    doc(db, 'wallets', authUid),
    doc(db, 'users', authUid),
    doc(db, 'userAccounts', authUid),
    doc(db, 'userAccounts', `usr_${authUid}`),
    ...(cleanEmailLower && cleanEmailLower !== authUid && cleanEmailLower !== uid
      ? [doc(db, 'wallets', cleanEmailLower)]
      : []),
    ...(uid !== authUid
      ? [
          doc(db, 'userWallets', uid),
          doc(db, 'wallets', uid),
          doc(db, 'users', uid),
          doc(db, 'userAccounts', uid),
          doc(db, 'userAccounts', `usr_${uid}`),
        ]
      : []),
  ];
  const seenBidRefPaths = new Set<string>();
  const candidateRefs = rawCandidateRefs.filter((r) => {
    if (seenBidRefPaths.has(r.path)) return false;
    seenBidRefPaths.add(r.path);
    return true;
  });
  const candidateSnaps = await Promise.all(
    candidateRefs.map((ref) => getDoc(ref).catch(() => null))
  );

  const existingBidMirrorDocs = candidateSnaps
    .map((snap) => (snap && snap.exists() ? (snap.data() as Record<string, unknown>) : null))
    .filter((d): d is Record<string, unknown> => Boolean(d));
  const currentBal = resolveAuthoritativeBalanceFromDocs(existingBidMirrorDocs).balancePKR;

  if (currentBal + 0.001 < totalDeductPKR) {
    throw new Error(
      `INSUFFICIENT_BALANCE: Available Rs. ${currentBal.toFixed(0)}, Required Rs. ${totalDeductPKR.toFixed(0)}.`
    );
  }

  const nextBidBal = Math.max(0, Math.round((currentBal - totalDeductPKR) * 100) / 100);
  const bidId = `bid_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const bidRef = doc(db, 'auctionBids', bidId);
  const subcollectionBidRef = doc(db, 'auctions', auction.id, 'bids', bidId);
  const bidNumberRef = doc(db, 'auctions', auction.id, 'bidNumbers', bidId);
  const auctionRef = doc(db, 'auctions', auction.id);

  const cleanName = (params.userName || currentUser.displayName || 'Boss Member').trim().slice(0, 120);
  const cleanEmail = cleanEmailLower;

  const batch = writeBatch(db);

  // 1. Atomic wallet deduction across verified user balance docs (self docs prioritized)
  const balanceUpdates: Array<{
    ref: (typeof candidateRefs)[number];
    payload: Record<string, unknown>;
    isSelf: boolean;
  }> = [];
  candidateSnaps.forEach((snap, idx) => {
    if (!snap || !snap.exists()) return;
    const docData = snap.data() as Record<string, unknown>;
    if (readDocBalancePKR(docData) > nextBidBal) {
      const upd = buildSyncDownwardBalanceUpdate(docData, nextBidBal, {
        lastAuctionBidId: bidId,
        updatedAt: serverTimestamp(),
      });
      if (upd) {
        const ref = candidateRefs[idx];
        const isSelf = ref.id === authUid || ref.id === `usr_${authUid}`;
        balanceUpdates.push({ ref, payload: upd, isSelf });
        batch.update(ref, upd);
      }
    }
  });
  const primaryBalanceUpdate =
    balanceUpdates.find((u) => u.isSelf) || balanceUpdates[0] || null;
  const secondaryBalanceUpdates = balanceUpdates.filter((u) => u !== primaryBalanceUpdate);

  // Look up bidder's referrer and apply live auction rates (10% normal, 15% admin/partner)
  let bidderReferrerUid = '';
  for (const docData of existingBidMirrorDocs) {
    const cand = safeStr(docData.referredByUid || docData.referrerUid).trim();
    if (cand && cand !== authUid && cand !== uid) {
      bidderReferrerUid = cand;
      break;
    }
  }
  const settings = getCachedPlatformMainSettings();
  let auctionRefPercent = 0;
  let auctionRefCommissionPKR = 0;
  if (bidderReferrerUid) {
    const refRole = await getReferrerAuthorityRole(bidderReferrerUid);
    auctionRefPercent = refRole === 'admin_partner'
      ? (settings.adminAuctionRefPercent ?? 15)
      : (settings.normalAuctionRefPercent ?? 10);
    auctionRefCommissionPKR = Math.round(totalDeductPKR * (auctionRefPercent / 100) * 100) / 100;
  }

  // 2. Create immutable integer-only auctionBid document + subcollection bids + PII-free bidNumbers entry
  const bidPayload = {
    id: bidId,
    auctionId: auction.id,
    auctionTitle: auction.title.slice(0, 180),
    mode: auction.mode,
    userId: authUid,
    bidderUid: authUid,
    ownerUid: authUid,
    ...(uid !== authUid ? { canonicalUid: uid } : {}),
    userName: cleanName,
    userEmail: cleanEmail,
    bidAmount,
    bidFeePKR,
    originalBidFeePKR: bidFeePKR,
    actualPaidFeePKR: Math.max(0, Math.round((bidFeePKR - appliedGoldenDiscount) * 100) / 100),
    entryFeePKR,
    totalChargedPKR: totalDeductPKR,
    totalPaidPKR: totalDeductPKR,
    isComboBid: false,
    roundNumber: Math.max(1, Math.floor(auction.roundNumber ?? 1)),
    status: 'ACTIVE',
    ...(appliedGoldenDiscount > 0 && params.goldenCardTierUsed
      ? {
          goldenCardDiscountAppliedPKR: appliedGoldenDiscount,
          goldenCardTierUsed: params.goldenCardTierUsed,
        }
      : {}),
    ...(bidderReferrerUid ? {
      referredByUid: bidderReferrerUid,
      referrerUid: bidderReferrerUid,
      referralCommissionPercent: auctionRefPercent,
      referralCommissionPKR: auctionRefCommissionPKR,
    } : {}),
    createdAt: serverTimestamp(),
  };
  batch.set(bidRef, bidPayload);
  batch.set(subcollectionBidRef, bidPayload);

  const bidNumberPayload = {
    auctionId: auction.id,
    bidAmount,
    roundNumber: Math.max(1, Math.floor(auction.roundNumber ?? 1)),
    createdAt: serverTimestamp(),
  };
  batch.set(bidNumberRef, bidNumberPayload);

  // 3. Increment auction totalBids and exactBids (+ anti-snipe +60s in final 60s for SNIPER_2H)
  let extendedBy60s = false;
  const auctionUpdate: Record<string, unknown> = {
    totalBids: increment(1),
    exactBids: increment(1),
    currentBids: increment(1),
    bidsCount: increment(1),
    totalBidsCount: increment(1),
    lastBidId: bidId,
    lastBidAt: serverTimestamp(),
    lastBidderUid: authUid,
    lastBidderName: cleanName,
    updatedAt: serverTimestamp(),
  };
  if (auction.mode !== 'REVERSE_COUNT') {
    auctionUpdate.lastBidAmount = bidAmount;
    auctionUpdate.highestBidNumber = bidAmount;
  }
  if (
    auction.mode === 'SNIPER_2H' &&
    auction.endsAtMillis &&
    auction.endsAtMillis - nowMs > 0 &&
    auction.endsAtMillis - nowMs <= 60_000
  ) {
    auctionUpdate.endsAt = Timestamp.fromMillis(auction.endsAtMillis + 60_000);
    extendedBy60s = true;
  }
  batch.update(auctionRef, auctionUpdate);

  try {
    await batch.commit();
  } catch (err) {
    const code = (err as { code?: string } | null)?.code || '';
    if (code === 'permission-denied') {
      // Retry essential atomic batch (primary writable wallet + bids + auction) without optional mirrors
      const essentialBatch = writeBatch(db);
      if (primaryBalanceUpdate) {
        essentialBatch.update(primaryBalanceUpdate.ref, primaryBalanceUpdate.payload);
      }
      essentialBatch.set(bidRef, bidPayload);
      essentialBatch.set(subcollectionBidRef, bidPayload);
      essentialBatch.update(auctionRef, auctionUpdate);
      try {
        await essentialBatch.commit();
        await Promise.allSettled([
          setDoc(bidNumberRef, bidNumberPayload),
          ...secondaryBalanceUpdates.map((m) => updateDoc(m.ref, m.payload)),
        ]);
      } catch (essentialErr) {
        // Fallback: commit primary wallet + bid atomically and attempt auction counter separately
        const bidOnlyBatch = writeBatch(db);
        if (primaryBalanceUpdate) {
          bidOnlyBatch.update(primaryBalanceUpdate.ref, primaryBalanceUpdate.payload);
        }
        bidOnlyBatch.set(bidRef, bidPayload);
        bidOnlyBatch.set(subcollectionBidRef, bidPayload);
        try {
          await bidOnlyBatch.commit();
          await Promise.allSettled([
            updateDoc(auctionRef, auctionUpdate),
            setDoc(bidNumberRef, bidNumberPayload),
            ...secondaryBalanceUpdates.map((m) => updateDoc(m.ref, m.payload)),
          ]);
        } catch (finalErr) {
          const fErr = finalErr as { message?: string } | null;
          const eErr = essentialErr as { message?: string } | null;
          throw new Error(
            `${fErr?.message || eErr?.message || 'Permission denied'} (auction:${auction.id}, uid:${uid})`
          );
        }
      }
    } else {
      throw err;
    }
  }

  // Auto-settle immediately if target count reached
  if (auction.targetBidCount && (auction.totalBids || 0) + 1 >= auction.targetBidCount) {
    void autoSettleAuction(auction.id).catch(() => {});
  }

  return { bidId, extendedBy60s, deductedPKR: totalDeductPKR };
}

/**
 * Atomically places a 3-Bid Smart Combo Pack using the auction's dynamic `comboPackDiscountPercent` (default 15%).
 */
export async function placeAuctionComboBids(params: {
  auction: AuctionItem;
  bidAmounts: number[];
  hasAlreadyEntered?: boolean;
  userName?: string;
  userEmail?: string;
  goldenCardDiscountAppliedPKR?: number;
  goldenCardTierUsed?: GoldenCardTierKey;
}): Promise<{ bidIds: string[]; extendedBy60s: boolean; deductedPKR: number; discountPercent: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Bid lagane ke liye verified account se sign in karein.');
  }
  const uid = resolveActiveCanonicalUid(currentUser.uid) || currentUser.uid;
  const authUid = currentUser.uid;
  assertNotBlockedAccount(uid, params.userEmail || currentUser.email, 'auction combo bidding');
  const { auction, bidAmounts } = params;

  if (auction.status !== 'LIVE') {
    throw new Error('Yeh auction abhi LIVE nahi hai.');
  }
  if (!Array.isArray(bidAmounts) || bidAmounts.length !== 3) {
    throw new Error('3-Bid Pack ke liye 3 numbers zaroori hain.');
  }
  const minN = Math.max(1, Math.floor(auction.minBidNumber ?? 1));
  const maxN = Math.max(minN, Math.floor(auction.maxBidNumber ?? 500));
  for (const num of bidAmounts) {
    if (!Number.isInteger(num) || num < minN || num > maxN) {
      throw new Error(`Sab bid numbers ${minN} se ${maxN} ke darmiyan poore numbers hone chahiye.`);
    }
  }
  if (new Set(bidAmounts).size !== 3) {
    throw new Error('Teenon bid numbers alag (distinct) hone chahiye — ek hi number dobara nahi likh sakte.');
  }
  if (auction.targetBidCount && auction.totalBids >= auction.targetBidCount) {
    throw new Error('Is auction ka target bid count poora ho chuka hai.');
  }
  const nowMs = Date.now();
  if (auction.endsAtMillis && auction.endsAtMillis <= nowMs) {
    throw new Error('Is auction ka waqt khatam ho chuka hai.');
  }

  const baseBidFee = Math.max(1, Math.round(auction.bidFeePKR * 100) / 100);
  const discountPercent = Math.min(90, Math.max(0, auction.comboPackDiscountPercent ?? 15));
  const comboBidsFeePKR = Math.max(0, Math.round(baseBidFee * 3 * (1 - discountPercent / 100)));
  const entryFeePKR =
    !params.hasAlreadyEntered && (auction.entryFeePKR ?? 0) > 0
      ? Math.round(auction.entryFeePKR * 100) / 100
      : 0;
  const rawComboTotalDeductPKR = Math.round((comboBidsFeePKR + entryFeePKR) * 100) / 100;
  const appliedComboGoldenDiscount =
    params.goldenCardTierUsed && Number(params.goldenCardDiscountAppliedPKR) > 0
      ? Math.min(rawComboTotalDeductPKR, Math.round(Number(params.goldenCardDiscountAppliedPKR) * 100) / 100)
      : 0;
  const totalDeductPKR = Math.max(0, Math.round((rawComboTotalDeductPKR - appliedComboGoldenDiscount) * 100) / 100);

  const cleanEmailLower = (params.userEmail || currentUser.email || '').trim().toLowerCase().slice(0, 160);
  const rawCandidateRefs = [
    doc(db, 'userWallets', authUid),
    doc(db, 'wallets', authUid),
    doc(db, 'users', authUid),
    doc(db, 'userAccounts', authUid),
    doc(db, 'userAccounts', `usr_${authUid}`),
    ...(cleanEmailLower && cleanEmailLower !== authUid && cleanEmailLower !== uid
      ? [doc(db, 'wallets', cleanEmailLower)]
      : []),
    ...(uid !== authUid
      ? [
          doc(db, 'userWallets', uid),
          doc(db, 'wallets', uid),
          doc(db, 'users', uid),
          doc(db, 'userAccounts', uid),
          doc(db, 'userAccounts', `usr_${uid}`),
        ]
      : []),
  ];
  const seenComboPaths = new Set<string>();
  const candidateRefs = rawCandidateRefs.filter((r) => {
    if (seenComboPaths.has(r.path)) return false;
    seenComboPaths.add(r.path);
    return true;
  });
  const candidateSnaps = await Promise.all(
    candidateRefs.map((ref) => getDoc(ref).catch(() => null))
  );

  const existingComboDocs = candidateSnaps
    .map((snap) => (snap && snap.exists() ? (snap.data() as Record<string, unknown>) : null))
    .filter((d): d is Record<string, unknown> => Boolean(d));
  const currentBal = resolveAuthoritativeBalanceFromDocs(existingComboDocs).balancePKR;

  if (currentBal + 0.001 < totalDeductPKR) {
    throw new Error(
      `INSUFFICIENT_BALANCE: Available Rs. ${currentBal.toFixed(0)}, Required Rs. ${totalDeductPKR.toFixed(0)}.`
    );
  }

  const nextComboBal = Math.max(0, Math.round((currentBal - totalDeductPKR) * 100) / 100);
  const bidIds = bidAmounts.map(() => `bid_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`);
  const lastBidId = bidIds[bidIds.length - 1];
  const auctionRef = doc(db, 'auctions', auction.id);

  const cleanName = (params.userName || currentUser.displayName || 'Boss Member').trim().slice(0, 120);
  const cleanEmail = cleanEmailLower;

  const batch = writeBatch(db);

  const balanceUpdates: Array<{
    ref: (typeof candidateRefs)[number];
    payload: Record<string, unknown>;
    isSelf: boolean;
  }> = [];
  candidateSnaps.forEach((snap, idx) => {
    if (!snap || !snap.exists()) return;
    const docData = snap.data() as Record<string, unknown>;
    if (readDocBalancePKR(docData) > nextComboBal) {
      const upd = buildSyncDownwardBalanceUpdate(docData, nextComboBal, {
        lastAuctionBidId: lastBidId,
        updatedAt: serverTimestamp(),
      });
      if (upd) {
        const ref = candidateRefs[idx];
        const isSelf = ref.id === authUid || ref.id === `usr_${authUid}`;
        balanceUpdates.push({ ref, payload: upd, isSelf });
        batch.update(ref, upd);
      }
    }
  });
  const primaryBalanceUpdate =
    balanceUpdates.find((u) => u.isSelf) || balanceUpdates[0] || null;
  const secondaryBalanceUpdates = balanceUpdates.filter((u) => u !== primaryBalanceUpdate);

  // Look up bidder's referrer and apply live auction rates (10% normal, 15% admin/partner)
  let bidderReferrerUid = '';
  for (const docData of existingComboDocs) {
    const cand = safeStr(docData.referredByUid || docData.referrerUid).trim();
    if (cand && cand !== authUid && cand !== uid) {
      bidderReferrerUid = cand;
      break;
    }
  }
  const settings = getCachedPlatformMainSettings();
  let comboAuctionRefPercent = 0;
  let comboAuctionRefCommissionPKR = 0;
  if (bidderReferrerUid) {
    const refRole = await getReferrerAuthorityRole(bidderReferrerUid);
    comboAuctionRefPercent = refRole === 'admin_partner'
      ? (settings.adminAuctionRefPercent ?? 15)
      : (settings.normalAuctionRefPercent ?? 10);
    comboAuctionRefCommissionPKR = Math.round(totalDeductPKR * (comboAuctionRefPercent / 100) * 100) / 100;
  }

  const perBidRecordedFee = Math.round((comboBidsFeePKR / 3) * 100) / 100;
  const bidPayloads = bidAmounts.map((num, idx) => ({
    bidRef: doc(db, 'auctionBids', bidIds[idx]),
    subcollectionBidRef: doc(db, 'auctions', auction.id, 'bids', bidIds[idx]),
    bidNumberRef: doc(db, 'auctions', auction.id, 'bidNumbers', bidIds[idx]),
    payload: {
      id: bidIds[idx],
      auctionId: auction.id,
      auctionTitle: auction.title.slice(0, 180),
      mode: auction.mode,
      userId: authUid,
      bidderUid: authUid,
      ownerUid: authUid,
      ...(uid !== authUid ? { canonicalUid: uid } : {}),
      userName: cleanName,
      userEmail: cleanEmail,
      bidAmount: num,
      bidFeePKR: perBidRecordedFee,
      originalBidFeePKR: baseBidFee,
      actualPaidFeePKR: perBidRecordedFee,
      entryFeePKR: idx === 0 ? entryFeePKR : 0,
      totalChargedPKR: idx === 0 ? totalDeductPKR : 0,
      totalPaidPKR: idx === 0 ? totalDeductPKR : 0,
      isComboPack: true,
      isComboBid: true,
      comboPackSize: 3,
      comboDiscountPercent: discountPercent,
      roundNumber: Math.max(1, Math.floor(auction.roundNumber ?? 1)),
      status: 'ACTIVE',
      ...(idx === 0 && appliedComboGoldenDiscount > 0 && params.goldenCardTierUsed
        ? {
            goldenCardDiscountAppliedPKR: appliedComboGoldenDiscount,
            goldenCardTierUsed: params.goldenCardTierUsed,
          }
        : {}),
      ...(bidderReferrerUid ? {
        referredByUid: bidderReferrerUid,
        referrerUid: bidderReferrerUid,
        referralCommissionPercent: comboAuctionRefPercent,
        referralCommissionPKR: idx === 0 ? comboAuctionRefCommissionPKR : 0,
      } : {}),
      createdAt: serverTimestamp(),
    },
    numberPayload: {
      auctionId: auction.id,
      bidAmount: num,
      roundNumber: Math.max(1, Math.floor(auction.roundNumber ?? 1)),
      createdAt: serverTimestamp(),
    },
  }));
  bidPayloads.forEach((item) => {
    batch.set(item.bidRef, item.payload);
    batch.set(item.subcollectionBidRef, item.payload);
    batch.set(item.bidNumberRef, item.numberPayload);
  });

  let extendedBy60s = false;
  const auctionUpdate: Record<string, unknown> = {
    totalBids: increment(bidAmounts.length),
    exactBids: increment(bidAmounts.length),
    currentBids: increment(bidAmounts.length),
    bidsCount: increment(bidAmounts.length),
    totalBidsCount: increment(bidAmounts.length),
    lastBidId,
    lastBidAt: serverTimestamp(),
    lastBidderUid: authUid,
    lastBidderName: cleanName,
    updatedAt: serverTimestamp(),
  };
  if (auction.mode !== 'REVERSE_COUNT') {
    auctionUpdate.lastBidAmount = bidAmounts[bidAmounts.length - 1];
    auctionUpdate.highestBidNumber = bidAmounts[bidAmounts.length - 1];
  }
  if (
    auction.mode === 'SNIPER_2H' &&
    auction.endsAtMillis &&
    auction.endsAtMillis - nowMs > 0 &&
    auction.endsAtMillis - nowMs <= 60_000
  ) {
    auctionUpdate.endsAt = Timestamp.fromMillis(auction.endsAtMillis + 60_000);
    extendedBy60s = true;
  }
  batch.update(auctionRef, auctionUpdate);

  try {
    await batch.commit();
  } catch (err) {
    const code = (err as { code?: string } | null)?.code || '';
    if (code === 'permission-denied') {
      const essentialBatch = writeBatch(db);
      if (primaryBalanceUpdate) {
        essentialBatch.update(primaryBalanceUpdate.ref, primaryBalanceUpdate.payload);
      }
      bidPayloads.forEach((item) => {
        essentialBatch.set(item.bidRef, item.payload);
        essentialBatch.set(item.subcollectionBidRef, item.payload);
      });
      essentialBatch.update(auctionRef, auctionUpdate);
      try {
        await essentialBatch.commit();
        await Promise.allSettled([
          ...bidPayloads.map((item) => setDoc(item.bidNumberRef, item.numberPayload)),
          ...secondaryBalanceUpdates.map((m) => updateDoc(m.ref, m.payload)),
        ]);
      } catch (essentialErr) {
        const bidOnlyBatch = writeBatch(db);
        if (primaryBalanceUpdate) {
          bidOnlyBatch.update(primaryBalanceUpdate.ref, primaryBalanceUpdate.payload);
        }
        bidPayloads.forEach((item) => {
          bidOnlyBatch.set(item.bidRef, item.payload);
          bidOnlyBatch.set(item.subcollectionBidRef, item.payload);
        });
        try {
          await bidOnlyBatch.commit();
          await Promise.allSettled([
            updateDoc(auctionRef, auctionUpdate),
            ...bidPayloads.map((item) => setDoc(item.bidNumberRef, item.numberPayload)),
            ...secondaryBalanceUpdates.map((m) => updateDoc(m.ref, m.payload)),
          ]);
        } catch (finalErr) {
          const fErr = finalErr as { message?: string } | null;
          const eErr = essentialErr as { message?: string } | null;
          throw new Error(
            `${fErr?.message || eErr?.message || 'Permission denied'} (auction:${auction.id}, uid:${uid})`
          );
        }
      }
    } else {
      throw err;
    }
  }

  // Auto-settle immediately if target count reached
  if (
    auction.targetBidCount &&
    (auction.totalBids || 0) + bidAmounts.length >= auction.targetBidCount
  ) {
    void autoSettleAuction(auction.id).catch(() => {});
  }

  return { bidIds, extendedBy60s, deductedPKR: totalDeductPKR, discountPercent };
}

export async function fetchMyAuctionWinnerClaim(
  auctionId: string,
  uid: string
): Promise<AuctionWinnerClaimDetails | null> {
  if (!auctionId || isCurrentAccountBlocked(uid || auth.currentUser?.uid, auth.currentUser?.email)) return null;
  const authUid = auth.currentUser?.uid || '';
  const candidateUids = Array.from(new Set([authUid, uid].filter(Boolean)));
  for (const candidateUid of candidateUids) {
    try {
      const snap = await getDoc(doc(db, 'auctions', auctionId, 'winnerClaims', candidateUid));
      if (snap.exists()) {
        return parseClaimDetails(snap.data()) || null;
      }
    } catch {
      // try next uid
    }
  }
  return null;
}

export async function submitAuctionWinnerClaim(params: {
  auctionId: string;
  name: string;
  phone: string;
  address: string;
  email?: string;
  rank?: number;
  prizeTitle?: string;
  isPrimaryWinner?: boolean;
  isInWinnerUids?: boolean;
}): Promise<void> {
  const authUid = auth.currentUser?.uid;
  if (!authUid) {
    throw new Error('Prize claim submit karne ke liye signed in hona zaroori hai.');
  }
  const canonicalUid = resolveActiveCanonicalUid(authUid) || authUid;
  assertNotBlockedAccount(canonicalUid, params.email || auth.currentUser?.email, 'prize claim');
  const cleanName = params.name.trim().slice(0, 120);
  const cleanPhone = params.phone.trim().slice(0, 40);
  const cleanAddress = params.address.trim().slice(0, 320);
  const cleanEmail = (params.email || auth.currentUser?.email || '').trim().toLowerCase().slice(0, 160);
  if (cleanName.length < 2) {
    throw new Error('Barah-e-karam apna poora naam likhein.');
  }
  if (cleanPhone.length < 7) {
    throw new Error('Barah-e-karam valid WhatsApp / Mobile number likhein.');
  }
  if (cleanAddress.length < 6) {
    throw new Error('Barah-e-karam apna City aur mukammal address likhein.');
  }

  try {
    // Always write to winnerClaims subcollection keyed by Firebase auth UID (matches isSelf rule)
    await setDoc(
      doc(db, 'auctions', params.auctionId, 'winnerClaims', authUid),
      {
        uid: authUid,
        ...(canonicalUid !== authUid ? { canonicalUid } : {}),
        ...(cleanEmail ? { email: cleanEmail } : {}),
        rank: Math.max(1, Math.min(10, Math.floor(params.rank || 1))),
        prizeTitle: (params.prizeTitle || 'Auction Prize').trim().slice(0, 140),
        name: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = (err as Error)?.message || '';
    if (code === 'permission-denied' || /insufficient permissions/i.test(msg)) {
      throw new Error(
        'Permission error aaya hai. Dobara login kar ke try karein — agar masla rahe to Admin se auction status check karwayein.'
      );
    }
    throw new Error(msg || 'Prize claim submit nahi ho saka. Dobara koshish karein.');
  }

  // Also mirror to parent auction document when allowed (Rank 1 or winnerUids)
  if (params.isPrimaryWinner) {
    await updateDoc(doc(db, 'auctions', params.auctionId), {
      winnerClaimDetails: {
        name: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        submittedAt: serverTimestamp(),
      },
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  } else if (params.isInWinnerUids) {
    await updateDoc(doc(db, 'auctions', params.auctionId), {
      [`winnerClaims.${authUid}`]: {
        name: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        submittedAt: serverTimestamp(),
      },
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function uploadAuctionWinnerVideoFile(params: {
  auctionId: string;
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<string> {
  const authUid = auth.currentUser?.uid;
  if (!authUid) {
    throw new Error('Video upload karne ke liye signed in hona zaroori hai.');
  }
  assertNotBlockedAccount(authUid, auth.currentUser?.email, 'video upload');
  if (!storage) {
    throw new Error(
      'Direct video storage available nahi hai — neeche "Paste Video Link" tab se YouTube ya Google Drive link paste karein.'
    );
  }
  const { file, auctionId, onProgress } = params;
  if (!file.type.startsWith('video/')) {
    throw new Error('Sirf video file (MP4, MOV, WebM) select karein.');
  }
  const maxBytes = 15 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(
      'Compress hone ke baad bhi video 15MB se badi hai — barah-e-karam YouTube ya Google Drive link paste karein.'
    );
  }

  const rawExt = (file.name.split('.').pop() || 'webm').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ext = rawExt || 'webm';
  const path = `auctionWinnerVideos/${auctionId}/${authUid}_${Date.now()}.${ext}`;
  const fileRef = storageRef(storage, path);

  return new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(fileRef, file, {
      contentType: file.type || (ext === 'mp4' ? 'video/mp4' : 'video/webm'),
      cacheControl: 'public, max-age=31536000, immutable',
    });
    task.on(
      'state_changed',
      (snap) => {
        if (onProgress && snap.totalBytes > 0) {
          onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
        }
      },
      (err) => {
        const msg = err?.message || '';
        reject(
          new Error(
            /unauthorized|permission|storage/i.test(msg)
              ? 'Direct file upload abhi blocked hai — neeche "Paste Video Link" tab se YouTube ya Google Drive link submit karein.'
              : `Video upload fail ho gaya: ${msg || 'Dobara koshish karein.'}`
          )
        );
      },
      () => {
        getDownloadURL(task.snapshot.ref)
          .then((url) => resolve(url))
          .catch((e) => reject(new Error(e?.message || 'Video URL nahi mil saka.')));
      }
    );
  });
}

export async function saveAuctionWinnerVideo(params: {
  auction: AuctionItem;
  rank: number;
  prizeTitle: string;
  prizeImageUrl?: string;
  winnerName: string;
  winningBidAmount?: number;
  videoUrl: string;
  videoType: 'storage' | 'link';
  caption?: string;
}): Promise<string> {
  const authUid = auth.currentUser?.uid;
  if (!authUid) {
    throw new Error('Video save karne ke liye signed in hona zaroori hai.');
  }
  assertNotBlockedAccount(authUid, auth.currentUser?.email, 'winner video');
  const cleanUrl = params.videoUrl.trim().slice(0, 1000);
  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    throw new Error('Barah-e-karam valid video URL (https://...) likhein.');
  }
  const cleanCaption = (params.caption || '').trim().slice(0, 300);
  const docId = `${params.auction.id}_${authUid}`;

  const payload: Record<string, unknown> = {
    id: docId,
    auctionId: params.auction.id,
    auctionTitle: (params.auction.title || 'Gift Auction').trim().slice(0, 200),
    prizeTitle: (params.prizeTitle || params.auction.prizeName || 'Prize').trim().slice(0, 200),
    ...(params.prizeImageUrl ? { prizeImageUrl: params.prizeImageUrl.trim().slice(0, 1000) } : {}),
    rank: Math.max(1, Math.min(10, Math.floor(params.rank || 1))),
    winnerUid: authUid,
    winnerName: (params.winnerName || auth.currentUser?.displayName || 'Boss Winner').trim().slice(0, 120),
    ...(typeof params.winningBidAmount === 'number' && Number.isFinite(params.winningBidAmount)
      ? { winningBidAmount: Math.floor(params.winningBidAmount) }
      : {}),
    videoUrl: cleanUrl,
    videoType: params.videoType,
    ...(cleanCaption ? { caption: cleanCaption } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'auctionWinnerVideos', docId), payload, { merge: true });

  // Also mirror metadata onto the winner's private claim doc if it exists
  await updateDoc(doc(db, 'auctions', params.auction.id, 'winnerClaims', authUid), {
    videoUrl: cleanUrl,
    videoType: params.videoType,
    ...(cleanCaption ? { videoCaption: cleanCaption } : {}),
    videoUploadedAt: serverTimestamp(),
    receivingVideoUrl: cleanUrl,
    receivingVideoUploadedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  return docId;
}

/* ==================== AUTO-SETTLEMENT & WINNER ANNOUNCEMENT ==================== */

const activeSettlingAuctions = new Set<string>();

export interface AutoSettleResult {
  settled: boolean;
  auctionId: string;
  reason?: string;
  winnerCount?: number;
  totalBidsProcessed?: number;
}

/**
 * Automatically computes Lowest Unique Bid (LUB) winners, announces them, and settles the auction
 * as soon as target bid count is reached or the auction timer expires.
 */
export async function autoSettleAuction(auctionId: string): Promise<AutoSettleResult> {
  if (!auctionId || typeof auctionId !== 'string') {
    return { settled: false, auctionId, reason: 'Invalid auction ID' };
  }
  if (isCurrentAccountBlocked(auth.currentUser?.uid, auth.currentUser?.email)) {
    return { settled: false, auctionId, reason: 'Account blocked' };
  }
  if (activeSettlingAuctions.has(auctionId)) {
    return { settled: false, auctionId, reason: 'Settlement already in progress' };
  }
  activeSettlingAuctions.add(auctionId);

  try {
    const auctionRef = doc(db, 'auctions', auctionId);
    const auctionSnap = await getDoc(auctionRef);
    if (!auctionSnap.exists()) {
      return { settled: false, auctionId, reason: 'Auction does not exist' };
    }
    const data = auctionSnap.data();
    const status = normalizeAuctionStatus(data.status);
    if (status === 'ENDED' || status === 'CANCELLED') {
      return { settled: false, auctionId, reason: 'Auction is already ended or cancelled' };
    }

    const targetBidCount = safeNum(data.targetBidCount, 0);
    const totalBids = safeNum(data.totalBids, 0);
    const endsAtMillis = data.endsAt ? toMillis(data.endsAt, 0) : undefined;
    const nowMs = Date.now();

    const isTargetReached = targetBidCount > 0 && totalBids >= targetBidCount;
    const isTimeExpired = Boolean(endsAtMillis && endsAtMillis <= nowMs);

    if (!isTargetReached && !isTimeExpired) {
      return { settled: false, auctionId, reason: 'Neither target reached nor timer expired' };
    }

    const currentRound = Math.max(1, Math.floor(safeNum(data.roundNumber, 1)));
    const restartedAtMillis = data.restartedAt ? toMillis(data.restartedAt, 0) : 0;

    // 1. Fetch all bids from both subcollection and top-level auctionBids (filtered strictly to currentRound)
    const [subSnap, topSnap] = await Promise.allSettled([
      getDocs(query(collection(db, 'auctions', auctionId, 'bids'), limit(250))),
      getDocs(query(collection(db, 'auctionBids'), where('auctionId', '==', auctionId), limit(250))),
    ]);

    const belongsToCurrentRound = (raw: Record<string, unknown>, createdAtMs: number): boolean => {
      const bidRound = Math.max(1, Math.floor(safeNum(raw.roundNumber, 1)));
      if (bidRound !== currentRound) return false;
      if (restartedAtMillis > 0 && createdAtMs > 0 && createdAtMs < restartedAtMillis) {
        return false;
      }
      return true;
    };

    interface RawBidDoc {
      id: string;
      userId: string;
      userName: string;
      userEmail?: string;
      bidAmount: number;
      bidFeePKR: number;
      entryFeePKR: number;
      goldenCardDiscountAppliedPKR: number;
      createdAtMillis: number;
      inSubcollection: boolean;
      status: string;
    }

    const bidsMap = new Map<string, RawBidDoc>();

    if (subSnap.status === 'fulfilled') {
      subSnap.value.docs.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        const createdAtMs = toMillis(raw.createdAt);
        if (!belongsToCurrentRound(raw, createdAtMs)) return;
        const amt = Math.floor(safeNum(raw.bidAmount, 0));
        if (amt >= 1) {
          bidsMap.set(d.id, {
            id: d.id,
            userId: safeStr(raw.userId || raw.ownerUid || raw.uid),
            userName: safeStr(raw.userName, 'Boss Member'),
            userEmail: typeof raw.userEmail === 'string' ? raw.userEmail : undefined,
            bidAmount: amt,
            bidFeePKR: safeNum(raw.bidFeePKR, 0),
            entryFeePKR: safeNum(raw.entryFeePKR, 0),
            goldenCardDiscountAppliedPKR: Math.max(0, safeNum(raw.goldenCardDiscountAppliedPKR, 0)),
            createdAtMillis: createdAtMs,
            inSubcollection: true,
            status: safeStr(raw.status, 'ACTIVE'),
          });
        }
      });
    }

    if (topSnap.status === 'fulfilled') {
      topSnap.value.docs.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        const createdAtMs = toMillis(raw.createdAt);
        if (!belongsToCurrentRound(raw, createdAtMs)) return;
        const amt = Math.floor(safeNum(raw.bidAmount, 0));
        if (amt >= 1) {
          const existing = bidsMap.get(d.id);
          const docGoldenDisc = Math.max(0, safeNum(raw.goldenCardDiscountAppliedPKR, 0));
          if (existing) {
            if (!existing.userId && (raw.userId || raw.ownerUid)) {
              existing.userId = safeStr(raw.userId || raw.ownerUid);
            }
            if (existing.goldenCardDiscountAppliedPKR === 0 && docGoldenDisc > 0) {
              existing.goldenCardDiscountAppliedPKR = docGoldenDisc;
            }
          } else {
            bidsMap.set(d.id, {
              id: d.id,
              userId: safeStr(raw.userId || raw.ownerUid || raw.uid),
              userName: safeStr(raw.userName, 'Boss Member'),
              userEmail: typeof raw.userEmail === 'string' ? raw.userEmail : undefined,
              bidAmount: amt,
              bidFeePKR: safeNum(raw.bidFeePKR, 0),
              entryFeePKR: safeNum(raw.entryFeePKR, 0),
              goldenCardDiscountAppliedPKR: docGoldenDisc,
              createdAtMillis: createdAtMs,
              inSubcollection: false,
              status: safeStr(raw.status, 'ACTIVE'),
            });
          }
        }
      });
    }

    const allBids = Array.from(bidsMap.values()).sort(
      (a, b) => a.createdAtMillis - b.createdAtMillis
    );

    // 2. Synchronize only caller-owned missing bids into subcollection auctions/{id}/bids
    const callerAuthUid = auth.currentUser?.uid || '';
    const missingInSub = callerAuthUid
      ? allBids.filter((b) => !b.inSubcollection && b.userId === callerAuthUid)
      : [];
    if (missingInSub.length > 0) {
      await Promise.allSettled(
        missingInSub.slice(0, 50).map((b) =>
          setDoc(
            doc(db, 'auctions', auctionId, 'bids', b.id),
            {
              id: b.id,
              auctionId,
              userId: b.userId,
              userName: b.userName,
              userEmail: b.userEmail || '',
              bidAmount: b.bidAmount,
              bidFeePKR: b.bidFeePKR,
              entryFeePKR: b.entryFeePKR,
              roundNumber: currentRound,
              status: b.status || 'ACTIVE',
              createdAt: Timestamp.fromMillis(b.createdAtMillis || Date.now()),
            },
            { merge: true }
          )
        )
      );
    }

    // 3. Compute Lowest Unique Bid (LUB) ranks
    const freqMap = new Map<number, number>();
    for (const b of allBids) {
      freqMap.set(b.bidAmount, (freqMap.get(b.bidAmount) || 0) + 1);
    }

    // Unique amounts: frequency === 1, sorted ascending
    const uniqueAmounts = Array.from(freqMap.entries())
      .filter(([, count]) => count === 1)
      .map(([amount]) => amount)
      .sort((a, b) => a - b);

    // Non-unique amounts grouped by frequency ascending, then amount ascending
    const duplicateAmounts = Array.from(freqMap.entries())
      .filter(([, count]) => count > 1)
      .sort((a, b) => {
        if (a[1] !== b[1]) return a[1] - b[1]; // lower frequency first
        return a[0] - b[0]; // lower amount first
      })
      .map(([amount]) => amount);

    const orderedAmounts = [...uniqueAmounts, ...duplicateAmounts];

    // Read prize tiers configured by Admin
    const existingPrizes = parsePrizeTiers(data.prizes) || [];
    const maxWinners = Math.max(
      1,
      Math.min(
        10,
        Math.floor(safeNum(data.winnerCount, existingPrizes.length > 0 ? existingPrizes.length : 1))
      )
    );

    // Select ranked winners
    const winningBids: RawBidDoc[] = [];
    const usedBidIds = new Set<string>();

    for (const amt of orderedAmounts) {
      if (winningBids.length >= maxWinners) break;
      const matching = allBids.filter((b) => b.bidAmount === amt && !usedBidIds.has(b.id));
      for (const m of matching) {
        if (winningBids.length >= maxWinners) break;
        winningBids.push(m);
        usedBidIds.add(m.id);
      }
    }

    // Build the final prize tiers with winner info populated
    const finalWinnersList: Record<string, unknown>[] = [];
    const winnerUids: string[] = [];

    winningBids.forEach((wb, idx) => {
      const rank = idx + 1;
      const prizeConfig = existingPrizes.find((p) => p.rank === rank) || existingPrizes[idx];
      const tierTitle = prizeConfig?.title || prizeConfig?.prizeName || `Prize #${rank}`;
      const prizeValuePKR = prizeConfig?.prizeValuePKR || Math.max(0, safeNum(data.prizeValuePKR, 0));
      const imageUrl = prizeConfig?.imageUrl || data.imageUrl || undefined;

      finalWinnersList.push({
        rank,
        title: tierTitle,
        prizeName: prizeConfig?.prizeName || tierTitle,
        prizeValuePKR,
        ...(imageUrl ? { imageUrl } : {}),
        winnerName: wb.userName,
        winnerId: wb.userId,
        winnerUid: wb.userId,
        winningBidAmount: wb.bidAmount,
      });

      if (wb.userId && !winnerUids.includes(wb.userId)) {
        winnerUids.push(wb.userId);
      }
    });

    const primaryWinner = winningBids[0];
    const winningBidIdSet = new Set(winningBids.map((w) => w.id));
    const effectiveTotalBids = Math.max(allBids.length, totalBids);

    // 4. Update the parent auction document to ENDED with winners list and synched bid counts
    const auctionUpdatePayload: Record<string, unknown> = {
      status: 'ENDED',
      winnerName: primaryWinner?.userName || 'Boss Member',
      winnerId: primaryWinner?.userId || '',
      winnerUid: primaryWinner?.userId || '',
      winningBidAmount: primaryWinner?.bidAmount ?? 0,
      winners: finalWinnersList,
      winnerUids,
      totalBids: effectiveTotalBids,
      exactBids: effectiveTotalBids,
      currentBids: effectiveTotalBids,
      bidsCount: effectiveTotalBids,
      totalBidsCount: effectiveTotalBids,
      vouchersDistributed: true,
      settledAt: serverTimestamp(),
      settledBy: 'auto_target_complete',
      updatedAt: serverTimestamp(),
    };

    await updateDoc(auctionRef, auctionUpdatePayload);

    // 5. Update bid statuses on winning and losing bids
    // Winners -> 'WON'
    await Promise.allSettled(
      winningBids.map(async (wb) => {
        const update = { status: 'WON', updatedAt: serverTimestamp() };
        await Promise.allSettled([
          updateDoc(doc(db, 'auctions', auctionId, 'bids', wb.id), update),
          updateDoc(doc(db, 'auctionBids', wb.id), update),
        ]);
      })
    );

    // Losers -> 'LOST_REFUNDED_VOUCHER'
    const losingBids = allBids.filter((b) => !winningBidIdSet.has(b.id));
    await Promise.allSettled(
      losingBids.slice(0, 100).map(async (lb) => {
        const update = { status: 'LOST_REFUNDED_VOUCHER', updatedAt: serverTimestamp() };
        await Promise.allSettled([
          updateDoc(doc(db, 'auctions', auctionId, 'bids', lb.id), update),
          updateDoc(doc(db, 'auctionBids', lb.id), update),
        ]);
      })
    );

    // 6. Credit net cash Return Vouchers (after any Golden Card discount) to losing bidders' wallets
    const loserRefundMap = new Map<string, number>();
    for (const lb of losingBids) {
      if (lb.userId) {
        const grossFee = Math.max(0, lb.bidFeePKR + (lb.entryFeePKR || 0));
        const goldenDiscount = Math.max(0, lb.goldenCardDiscountAppliedPKR || 0);
        const netRefund = Math.max(0, Math.round((grossFee - goldenDiscount) * 100) / 100);
        loserRefundMap.set(lb.userId, (loserRefundMap.get(lb.userId) || 0) + netRefund);
      }
    }

    await Promise.allSettled(
      Array.from(loserRefundMap.entries()).map(async ([lUid, refundAmount]) => {
        if (refundAmount <= 0) return;
        const refundPayload = {
          returnVoucherBalancePKR: increment(Math.round(refundAmount * 100) / 100),
          lastVoucherAuctionId: auctionId,
          updatedAt: serverTimestamp(),
        };
        await Promise.allSettled([
          updateDoc(doc(db, 'userWallets', lUid), refundPayload),
          updateDoc(doc(db, 'wallets', lUid), refundPayload),
        ]);
      })
    );

    return {
      settled: true,
      auctionId,
      winnerCount: finalWinnersList.length,
      totalBidsProcessed: allBids.length,
    };
  } catch (err) {
    const msg = (err as Error)?.message || 'Unknown settlement error';
    return { settled: false, auctionId, reason: msg };
  } finally {
    activeSettlingAuctions.delete(auctionId);
  }
}


