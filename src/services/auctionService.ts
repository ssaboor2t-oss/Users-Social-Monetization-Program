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
  AuctionStatus,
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
          winnerClaimDetails:
            raw.winnerClaimDetails && typeof raw.winnerClaimDetails === 'object'
              ? {
                  name: safeStr((raw.winnerClaimDetails as Record<string, unknown>).name),
                  phone: safeStr((raw.winnerClaimDetails as Record<string, unknown>).phone),
                  address: safeStr((raw.winnerClaimDetails as Record<string, unknown>).address),
                  submittedAtMillis: (raw.winnerClaimDetails as Record<string, unknown>).submittedAt
                    ? toMillis((raw.winnerClaimDetails as Record<string, unknown>).submittedAt)
                    : undefined,
                }
              : undefined,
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
  const currentBal = walletSnap.exists() ? safeNum(walletSnap.data()?.balancePKR, 0) : 0;
  if (currentBal + 0.001 < totalDeductPKR) {
    throw new Error(
      `INSUFFICIENT_BALANCE: Available Rs. ${currentBal.toFixed(0)}, Required Rs. ${totalDeductPKR.toFixed(0)}.`
    );
  }

  const bidId = `bid_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const bidRef = doc(db, 'auctionBids', bidId);
  const auctionRef = doc(db, 'auctions', auction.id);

  const cleanName = (params.userName || currentUser.displayName || 'Boss Member').trim().slice(0, 120);
  const cleanEmail = (params.userEmail || currentUser.email || '').trim().toLowerCase().slice(0, 160);

  const nextBal = Math.max(0, Math.round((currentBal - totalDeductPKR) * 100) / 100);
  const batch = writeBatch(db);

  // 1. Atomic wallet deduction on userWallets + mirrored balance docs
  batch.update(walletRef, {
    balancePKR: nextBal,
    lastAuctionBidId: bidId,
    updatedAt: serverTimestamp(),
  });

  const mirrorRefs = [
    doc(db, 'wallets', uid),
    doc(db, 'users', uid),
    doc(db, 'userAccounts', uid),
    doc(db, 'userAccounts', `usr_${uid}`),
  ];
  const mirrorSnaps = await Promise.all(mirrorRefs.map((ref) => getDoc(ref).catch(() => null)));
  mirrorSnaps.forEach((snap, idx) => {
    if (!snap || !snap.exists()) return;
    const mBal = safeNum(snap.data()?.balancePKR, -1);
    if (mBal >= totalDeductPKR - 0.001) {
      batch.update(mirrorRefs[idx], {
        balancePKR: Math.max(0, Math.round((mBal - totalDeductPKR) * 100) / 100),
        lastAuctionBidId: bidId,
        updatedAt: serverTimestamp(),
      });
    }
  });

  // 2. Create immutable integer-only auctionBid document
  batch.set(bidRef, {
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
  });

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

  await batch.commit();
  return { bidId, extendedBy60s, deductedPKR: totalDeductPKR };
}

export async function submitAuctionWinnerClaim(params: {
  auctionId: string;
  name: string;
  phone: string;
  address: string;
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
  await updateDoc(doc(db, 'auctions', params.auctionId), {
    winnerClaimDetails: {
      name: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      submittedAt: serverTimestamp(),
    },
    updatedAt: serverTimestamp(),
  });
}

