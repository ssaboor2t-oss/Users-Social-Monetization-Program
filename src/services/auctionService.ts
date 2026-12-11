import {
  collection,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import {
  AuctionBid,
  AuctionItem,
  AuctionMode,
  AuctionPrizeTier,
  AuctionStatus,
  AuctionWinnerClaimDetails,
  DEFAULT_AUCTION_BID_FEE_PKR,
  WalletDeposit,
  WalletDepositStatus,
} from '../types/models';
import { safeNum, safeStr } from '../utils/crypto';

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
  if (s === 'ENDED' || s === 'CLOSED' || s === 'COMPLETED' || s === 'SETTLED') return 'ENDED';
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
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Please sign in with your verified Google account to deposit funds.');
  }
  const uid = currentUser.uid;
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

  const tidRef = doc(db, 'usedTransactionIds', normalizedTid);
  try {
    const existingTid = await getDoc(tidRef);
    if (existingTid.exists()) {
      throw new Error(
        `Duplicate Transaction ID (${rawTid}): Yeh TID pehle hi kisi deposit, campaign ya escrow deal mein use ho chuki hai.`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Duplicate Transaction ID')) {
      throw err;
    }
  }

  const depositId = `dep_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const depositRef = doc(db, 'walletDeposits', depositId);
  const cleanEmail = (params.userEmail || currentUser.email || '').trim().toLowerCase().slice(0, 160);
  const cleanName = (params.userName || currentUser.displayName || 'Boss Member').trim().slice(0, 120);
  const cleanMethod = (params.paymentMethod || 'Bank Transfer').trim().slice(0, 80);

  const batch = writeBatch(db);
  batch.set(tidRef, {
    tid: normalizedTid,
    rawTransactionId: rawTid.slice(0, 120),
    source: 'wallet_deposit',
    refId: depositId,
    userId: uid,
    userEmail: cleanEmail,
    amountPKR: amount,
    paymentMethod: cleanMethod,
    createdAt: serverTimestamp(),
  });

  const depositPayload: Record<string, unknown> = {
    userId: uid,
    ownerUid: uid,
    userName: cleanName,
    userEmail: cleanEmail,
    amountPKR: amount,
    paymentMethod: cleanMethod,
    transactionId: rawTid.slice(0, 120),
    normalizedTid,
    screenshotUrl: params.screenshotUrl,
    status: 'PENDING',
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

  batch.set(depositRef, depositPayload);
  await batch.commit();
  return depositId;
}

export function observeUserWalletDeposits(
  uid: string,
  onData: (deposits: WalletDeposit[]) => void
): Unsubscribe {
  if (!uid) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'walletDeposits'),
    where('userId', '==', uid),
    limit(25)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: WalletDeposit[] = snap.docs
        .map((d) => {
          const raw = d.data();
          return {
            id: d.id,
            userId: safeStr(raw.userId, uid),
            ownerUid: safeStr(raw.ownerUid, uid),
            userName: safeStr(raw.userName),
            userEmail: safeStr(raw.userEmail),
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
        })
        .sort((a, b) => b.createdAtMillis - a.createdAtMillis);
      onData(items);
    },
    () => {
      onData([]);
    }
  );
}

/* ==================== 3-MODE LIVE AUCTIONS (auctions & auctionBids) ==================== */

function parseClaimDetails(raw: unknown): AuctionWinnerClaimDetails | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const phone = safeStr(obj.phone);
  const name = safeStr(obj.name);
  const address = safeStr(obj.address);
  if (!phone && !name && !address) return undefined;
  return {
    name,
    phone,
    address,
    submittedAtMillis: obj.submittedAt ? toMillis(obj.submittedAt) : undefined,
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

export function observeLiveAuctions(onData: (auctions: AuctionItem[]) => void): Unsubscribe {
  const q = query(collection(db, 'auctions'), orderBy('createdAt', 'desc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const mapped: AuctionItem[] = snap.docs.map((d) => {
        const raw = d.data();
        const mode = normalizeAuctionMode(raw.mode ?? raw.auctionMode ?? raw.type);
        const defaultFee = DEFAULT_AUCTION_BID_FEE_PKR[mode];
        const minBid = Math.max(1, Math.floor(safeNum(raw.minBidNumber, 1)));
        const maxBid = Math.max(minBid, Math.floor(safeNum(raw.maxBidNumber, 500)));
        const endsAtMillis = raw.endsAt ? toMillis(raw.endsAt, 0) || undefined : undefined;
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

        return {
          id: d.id,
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
          winners,
          winnerCount: inferredWinnerCount,
          winnerUids,
          winnerClaims,
          comboPackDiscountPercent,
          mode,
          status: normalizeAuctionStatus(raw.status),
          entryFeePKR: Math.max(0, safeNum(raw.entryFeePKR, 0)),
          bidFeePKR: Math.max(1, safeNum(raw.bidFeePKR, defaultFee)),
          minBidNumber: minBid,
          maxBidNumber: maxBid,
          totalBids: Math.max(0, Math.floor(safeNum(raw.totalBids, 0))),
          targetBidCount:
            raw.targetBidCount !== undefined && safeNum(raw.targetBidCount, 0) > 0
              ? Math.floor(safeNum(raw.targetBidCount, 0))
              : undefined,
          endsAtMillis,
          lastBidderName: typeof raw.lastBidderName === 'string' ? raw.lastBidderName : undefined,
          lastBidderUid: typeof raw.lastBidderUid === 'string' ? raw.lastBidderUid : undefined,
          lastBidAmount:
            typeof raw.lastBidAmount === 'number' && Number.isFinite(raw.lastBidAmount)
              ? Math.floor(raw.lastBidAmount)
              : undefined,
          winnerName: typeof raw.winnerName === 'string' ? raw.winnerName : undefined,
          winnerId:
            typeof raw.winnerId === 'string' && raw.winnerId.trim()
              ? raw.winnerId.trim()
              : typeof raw.winnerUid === 'string' && raw.winnerUid.trim()
                ? raw.winnerUid.trim()
                : undefined,
          winnerUid:
            typeof raw.winnerUid === 'string' && raw.winnerUid.trim()
              ? raw.winnerUid.trim()
              : typeof raw.winnerId === 'string' && raw.winnerId.trim()
                ? raw.winnerId.trim()
                : undefined,
          winningBidAmount:
            typeof raw.winningBidAmount === 'number' ? Math.floor(raw.winningBidAmount) : undefined,
          winnerClaimDetails: parseClaimDetails(raw.winnerClaimDetails),
          vouchersDistributed: Boolean(raw.vouchersDistributed),
          createdAtMillis: toMillis(raw.createdAt),
        };
      });
      onData(mapped);
    },
    () => {
      onData([]);
    }
  );
}

export function observeUserAuctionBids(
  uid: string,
  onData: (bids: AuctionBid[]) => void
): Unsubscribe {
  if (!uid) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'auctionBids'), where('userId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const items: AuctionBid[] = snap.docs
        .map((d) => {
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
          return {
            id: d.id,
            auctionId: safeStr(raw.auctionId),
            auctionTitle: safeStr(raw.auctionTitle, 'Auction'),
            mode: normalizeAuctionMode(raw.mode),
            userId: safeStr(raw.userId, uid),
            ownerUid: safeStr(raw.ownerUid, uid),
            userName: safeStr(raw.userName),
            userEmail: safeStr(raw.userEmail),
            bidAmount: Math.floor(safeNum(raw.bidAmount, 0)),
            bidFeePKR: safeNum(raw.bidFeePKR, 0),
            entryFeePKR: safeNum(raw.entryFeePKR, 0),
            status,
            createdAtMillis: toMillis(raw.createdAt),
          };
        })
        .sort((a, b) => b.createdAtMillis - a.createdAtMillis);
      onData(items);
    },
    () => {
      onData([]);
    }
  );
}

export async function placeAuctionBid(params: {
  auction: AuctionItem;
  bidAmount: number;
  hasAlreadyEntered?: boolean;
  userName?: string;
  userEmail?: string;
}): Promise<{ bidId: string; extendedBy60s: boolean; deductedPKR: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Bid lagane ke liye verified Google account se sign in karein.');
  }
  const uid = currentUser.uid;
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
  const totalDeductPKR = Math.round((bidFeePKR + entryFeePKR) * 100) / 100;

  const walletRef = doc(db, 'userWallets', uid);
  const walletSnap = await getDoc(walletRef);
  const rawWalletBal = walletSnap.exists() ? walletSnap.data()?.balancePKR : undefined;
  const currentBal = walletSnap.exists() ? safeNum(rawWalletBal, 0) : 0;
  if (currentBal + 0.001 < totalDeductPKR) {
    throw new Error(
      `INSUFFICIENT_BALANCE: Available Rs. ${currentBal.toFixed(0)}, Required Rs. ${totalDeductPKR.toFixed(0)}.`
    );
  }

  const bidId = `bid_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const bidRef = doc(db, 'auctionBids', bidId);
  const bidNumberRef = doc(db, 'auctions', auction.id, 'bidNumbers', bidId);
  const auctionRef = doc(db, 'auctions', auction.id);

  const cleanName = (params.userName || currentUser.displayName || 'Boss Member').trim().slice(0, 120);
  const cleanEmail = (params.userEmail || currentUser.email || '').trim().toLowerCase().slice(0, 160);

  const numericWalletBal =
    typeof rawWalletBal === 'number' && Number.isFinite(rawWalletBal) ? rawWalletBal : currentBal;
  const nextBal = Math.min(
    numericWalletBal,
    Math.max(0, Math.round((numericWalletBal - totalDeductPKR) * 100) / 100)
  );
  const batch = writeBatch(db);

  // 1. Atomic wallet deduction on userWallets + mirrored numeric balance docs
  const walletPayload = {
    balancePKR: nextBal,
    lastAuctionBidId: bidId,
    updatedAt: serverTimestamp(),
  };
  if (typeof rawWalletBal === 'number' && Number.isFinite(rawWalletBal)) {
    batch.update(walletRef, walletPayload);
  }

  const mirrorRefs = [
    doc(db, 'wallets', uid),
    doc(db, 'users', uid),
    doc(db, 'userAccounts', uid),
    doc(db, 'userAccounts', `usr_${uid}`),
  ];
  const mirrorSnaps = await Promise.all(mirrorRefs.map((ref) => getDoc(ref).catch(() => null)));
  const mirrorUpdates: Array<{ ref: typeof walletRef; nextBal: number }> = [];
  mirrorSnaps.forEach((snap, idx) => {
    if (!snap || !snap.exists()) return;
    const rawMBal = snap.data()?.balancePKR;
    if (typeof rawMBal === 'number' && Number.isFinite(rawMBal) && rawMBal >= totalDeductPKR - 0.001) {
      const nextMirrorBal = Math.min(
        rawMBal,
        Math.max(0, Math.round((rawMBal - totalDeductPKR) * 100) / 100)
      );
      mirrorUpdates.push({ ref: mirrorRefs[idx], nextBal: nextMirrorBal });
      batch.update(mirrorRefs[idx], {
        balancePKR: nextMirrorBal,
        lastAuctionBidId: bidId,
        updatedAt: serverTimestamp(),
      });
    }
  });

  // 2. Create immutable integer-only auctionBid document + PII-free bidNumbers entry
  const bidPayload = {
    auctionId: auction.id,
    auctionTitle: auction.title.slice(0, 180),
    mode: auction.mode,
    userId: uid,
    ownerUid: uid,
    userName: cleanName,
    userEmail: cleanEmail,
    bidAmount,
    bidFeePKR,
    entryFeePKR,
    totalChargedPKR: totalDeductPKR,
    status: 'ACTIVE',
    createdAt: serverTimestamp(),
  };
  batch.set(bidRef, bidPayload);

  const bidNumberPayload = {
    auctionId: auction.id,
    bidAmount,
    createdAt: serverTimestamp(),
  };
  batch.set(bidNumberRef, bidNumberPayload);

  // 3. Increment auction totalBids (+ anti-snipe +60s in final 60s for SNIPER_2H)
  let extendedBy60s = false;
  const auctionUpdate: Record<string, unknown> = {
    totalBids: increment(1),
    lastBidId: bidId,
    lastBidAt: serverTimestamp(),
    lastBidderUid: uid,
    lastBidderName: cleanName,
    updatedAt: serverTimestamp(),
  };
  if (auction.mode !== 'REVERSE_COUNT') {
    auctionUpdate.lastBidAmount = bidAmount;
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
      // Retry essential atomic batch (wallet + bid + auction) without optional bidNumbers/mirrors
      const essentialBatch = writeBatch(db);
      if (typeof rawWalletBal === 'number' && Number.isFinite(rawWalletBal)) {
        essentialBatch.update(walletRef, walletPayload);
      }
      essentialBatch.set(bidRef, bidPayload);
      essentialBatch.update(auctionRef, auctionUpdate);
      try {
        await essentialBatch.commit();
        await Promise.allSettled([
          setDoc(bidNumberRef, bidNumberPayload),
          ...mirrorUpdates.map((m) =>
            updateDoc(m.ref, {
              balancePKR: m.nextBal,
              lastAuctionBidId: bidId,
              updatedAt: serverTimestamp(),
            })
          ),
        ]);
      } catch (essentialErr) {
        // Fallback: commit wallet + bid atomically and attempt auction counter separately
        const bidOnlyBatch = writeBatch(db);
        if (typeof rawWalletBal === 'number' && Number.isFinite(rawWalletBal)) {
          bidOnlyBatch.update(walletRef, walletPayload);
        }
        bidOnlyBatch.set(bidRef, bidPayload);
        try {
          await bidOnlyBatch.commit();
          await Promise.allSettled([
            updateDoc(auctionRef, auctionUpdate),
            setDoc(bidNumberRef, bidNumberPayload),
            ...mirrorUpdates.map((m) =>
              updateDoc(m.ref, {
                balancePKR: m.nextBal,
                lastAuctionBidId: bidId,
                updatedAt: serverTimestamp(),
              })
            ),
          ]);
        } catch (finalErr) {
          const fErr = finalErr as { code?: string; message?: string } | null;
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
}): Promise<{ bidIds: string[]; extendedBy60s: boolean; deductedPKR: number; discountPercent: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Bid lagane ke liye verified account se sign in karein.');
  }
  const uid = currentUser.uid;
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
  const totalDeductPKR = Math.round((comboBidsFeePKR + entryFeePKR) * 100) / 100;

  const walletRef = doc(db, 'userWallets', uid);
  const walletSnap = await getDoc(walletRef);
  const rawWalletBal = walletSnap.exists() ? walletSnap.data()?.balancePKR : undefined;
  const currentBal = walletSnap.exists() ? safeNum(rawWalletBal, 0) : 0;
  if (currentBal + 0.001 < totalDeductPKR) {
    throw new Error(
      `INSUFFICIENT_BALANCE: Available Rs. ${currentBal.toFixed(0)}, Required Rs. ${totalDeductPKR.toFixed(0)}.`
    );
  }

  const bidIds = bidAmounts.map(() => `bid_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`);
  const lastBidId = bidIds[bidIds.length - 1];
  const auctionRef = doc(db, 'auctions', auction.id);

  const cleanName = (params.userName || currentUser.displayName || 'Boss Member').trim().slice(0, 120);
  const cleanEmail = (params.userEmail || currentUser.email || '').trim().toLowerCase().slice(0, 160);

  const numericWalletBal =
    typeof rawWalletBal === 'number' && Number.isFinite(rawWalletBal) ? rawWalletBal : currentBal;
  const nextBal = Math.min(
    numericWalletBal,
    Math.max(0, Math.round((numericWalletBal - totalDeductPKR) * 100) / 100)
  );
  const batch = writeBatch(db);

  const walletPayload = {
    balancePKR: nextBal,
    lastAuctionBidId: lastBidId,
    updatedAt: serverTimestamp(),
  };
  if (typeof rawWalletBal === 'number' && Number.isFinite(rawWalletBal)) {
    batch.update(walletRef, walletPayload);
  }

  const mirrorRefs = [
    doc(db, 'wallets', uid),
    doc(db, 'users', uid),
    doc(db, 'userAccounts', uid),
    doc(db, 'userAccounts', `usr_${uid}`),
  ];
  const mirrorSnaps = await Promise.all(mirrorRefs.map((ref) => getDoc(ref).catch(() => null)));
  const mirrorUpdates: Array<{ ref: typeof walletRef; nextBal: number }> = [];
  mirrorSnaps.forEach((snap, idx) => {
    if (!snap || !snap.exists()) return;
    const rawMBal = snap.data()?.balancePKR;
    if (typeof rawMBal === 'number' && Number.isFinite(rawMBal) && rawMBal >= totalDeductPKR - 0.001) {
      const nextMirrorBal = Math.min(
        rawMBal,
        Math.max(0, Math.round((rawMBal - totalDeductPKR) * 100) / 100)
      );
      mirrorUpdates.push({ ref: mirrorRefs[idx], nextBal: nextMirrorBal });
      batch.update(mirrorRefs[idx], {
        balancePKR: nextMirrorBal,
        lastAuctionBidId: lastBidId,
        updatedAt: serverTimestamp(),
      });
    }
  });

  const perBidRecordedFee = Math.round((comboBidsFeePKR / 3) * 100) / 100;
  const bidPayloads = bidAmounts.map((num, idx) => ({
    bidRef: doc(db, 'auctionBids', bidIds[idx]),
    bidNumberRef: doc(db, 'auctions', auction.id, 'bidNumbers', bidIds[idx]),
    payload: {
      auctionId: auction.id,
      auctionTitle: auction.title.slice(0, 180),
      mode: auction.mode,
      userId: uid,
      ownerUid: uid,
      userName: cleanName,
      userEmail: cleanEmail,
      bidAmount: num,
      bidFeePKR: perBidRecordedFee,
      entryFeePKR: idx === 0 ? entryFeePKR : 0,
      totalChargedPKR: idx === 0 ? totalDeductPKR : 0,
      isComboPack: true,
      comboDiscountPercent: discountPercent,
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
    },
    numberPayload: {
      auctionId: auction.id,
      bidAmount: num,
      createdAt: serverTimestamp(),
    },
  }));
  bidPayloads.forEach((item) => {
    batch.set(item.bidRef, item.payload);
    batch.set(item.bidNumberRef, item.numberPayload);
  });

  let extendedBy60s = false;
  const auctionUpdate: Record<string, unknown> = {
    totalBids: increment(bidAmounts.length),
    lastBidId,
    lastBidAt: serverTimestamp(),
    lastBidderUid: uid,
    lastBidderName: cleanName,
    updatedAt: serverTimestamp(),
  };
  if (auction.mode !== 'REVERSE_COUNT') {
    auctionUpdate.lastBidAmount = bidAmounts[bidAmounts.length - 1];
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
      if (typeof rawWalletBal === 'number' && Number.isFinite(rawWalletBal)) {
        essentialBatch.update(walletRef, walletPayload);
      }
      bidPayloads.forEach((item) => essentialBatch.set(item.bidRef, item.payload));
      essentialBatch.update(auctionRef, auctionUpdate);
      try {
        await essentialBatch.commit();
        await Promise.allSettled([
          ...bidPayloads.map((item) => setDoc(item.bidNumberRef, item.numberPayload)),
          ...mirrorUpdates.map((m) =>
            updateDoc(m.ref, {
              balancePKR: m.nextBal,
              lastAuctionBidId: lastBidId,
              updatedAt: serverTimestamp(),
            })
          ),
        ]);
      } catch (essentialErr) {
        const bidOnlyBatch = writeBatch(db);
        if (typeof rawWalletBal === 'number' && Number.isFinite(rawWalletBal)) {
          bidOnlyBatch.update(walletRef, walletPayload);
        }
        bidPayloads.forEach((item) => bidOnlyBatch.set(item.bidRef, item.payload));
        try {
          await bidOnlyBatch.commit();
          await Promise.allSettled([
            updateDoc(auctionRef, auctionUpdate),
            ...bidPayloads.map((item) => setDoc(item.bidNumberRef, item.numberPayload)),
            ...mirrorUpdates.map((m) =>
              updateDoc(m.ref, {
                balancePKR: m.nextBal,
                lastAuctionBidId: lastBidId,
                updatedAt: serverTimestamp(),
              })
            ),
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
  return { bidIds, extendedBy60s, deductedPKR: totalDeductPKR, discountPercent };
}

export async function fetchMyAuctionWinnerClaim(
  auctionId: string,
  uid: string
): Promise<AuctionWinnerClaimDetails | null> {
  if (!auctionId || !uid) return null;
  try {
    const snap = await getDoc(doc(db, 'auctions', auctionId, 'winnerClaims', uid));
    if (!snap.exists()) return null;
    return parseClaimDetails(snap.data()) || null;
  } catch {
    return null;
  }
}

export async function submitAuctionWinnerClaim(params: {
  auctionId: string;
  name: string;
  phone: string;
  address: string;
  rank?: number;
  prizeTitle?: string;
  isPrimaryWinner?: boolean;
  isInWinnerUids?: boolean;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Prize claim submit karne ke liye signed in hona zaroori hai.');
  }
  const cleanName = params.name.trim().slice(0, 120);
  const cleanPhone = params.phone.trim().slice(0, 40);
  const cleanAddress = params.address.trim().slice(0, 320);
  if (cleanName.length < 2) {
    throw new Error('Barah-e-karam apna poora naam likhein.');
  }
  if (cleanPhone.length < 7) {
    throw new Error('Barah-e-karam valid WhatsApp / Mobile number likhein.');
  }
  if (cleanAddress.length < 6) {
    throw new Error('Barah-e-karam apna City aur mukammal address likhein.');
  }

  // Always write to winnerClaims subcollection keyed by caller UID
  await setDoc(
    doc(db, 'auctions', params.auctionId, 'winnerClaims', uid),
    {
      uid,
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
      [`winnerClaims.${uid}`]: {
        name: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        submittedAt: serverTimestamp(),
      },
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

