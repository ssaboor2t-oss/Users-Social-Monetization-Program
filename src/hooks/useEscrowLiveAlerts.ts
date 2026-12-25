import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auth } from '../firebase';
import {
  AppNotification,
  EscrowDeal,
  ListingInquiry,
  MarketplaceListing,
} from '../types/models';
import {
  clearInquiryChatForUser,
  getUidTimestampFromMap,
  isInquiryParticipantForUser,
  markDealNotificationsRead,
  markInquiryReadInFirestore,
  observeMarketplaceListings,
  observeUserEscrowDeals,
  observeUserListingInquiries,
  observeUserNotifications,
} from '../services/escrowService';
import { isCurrentAccountBlocked } from '../services/firestoreService';
import { triggerRealtimeAlert } from '../utils/notificationSound';

function loadUidTimestampMap(storageKey: string): Record<string, number> {
  if (!storageKey || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveUidTimestampMap(storageKey: string, map: Record<string, number>): void {
  if (!storageKey || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // non-fatal
  }
}

export interface EscrowLiveState {
  listings: MarketplaceListing[];
  deals: EscrowDeal[];
  inquiries: ListingInquiry[];
  notifications: AppNotification[];
  seenInquiryAtMap: Record<string, number>;
  clearedInquiryAtMap: Record<string, number>;
  markInquirySeen: (inquiryId: string, upToMillis?: number) => void;
  clearInquiryChat: (inquiryId: string, upToMillis?: number) => void;
  markDealNotificationsSeenLocal: (dealId: string) => void;
  unreadInquiryCount: number;
  unreadNotificationsCount: number;
  awaitingBuyerDealsCount: number;
  totalAttentionCount: number;
}

export function useEscrowLiveAlerts(params: {
  uid: string | null | undefined;
  email: string | null | undefined;
  enabled: boolean;
  isActiveScreen?: boolean;
  watchListings?: boolean;
  isAdminView?: boolean;
  onAlert: (message: string) => void;
}): EscrowLiveState {
  const {
    uid,
    email,
    enabled,
    isActiveScreen = true,
    watchListings = true,
    isAdminView = false,
    onAlert,
  } = params;
  const cleanEmail = (email || '').trim().toLowerCase();
  const authUid = auth.currentUser?.uid || '';

  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [deals, setDeals] = useState<EscrowDeal[]>([]);
  const [inquiries, setInquiries] = useState<ListingInquiry[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [locallyReadNotifIds, setLocallyReadNotifIds] = useState<Record<string, boolean>>({});
  const [seenInquiryAtMap, setSeenInquiryAtMap] = useState<Record<string, number>>(() =>
    uid ? loadUidTimestampMap(`boss_seen_inquiries_v1_${uid}`) : {}
  );
  const [clearedInquiryAtMap, setClearedInquiryAtMap] = useState<Record<string, number>>(() =>
    uid ? loadUidTimestampMap(`boss_cleared_inquiries_v1_${uid}`) : {}
  );

  const onAlertRef = useRef(onAlert);
  onAlertRef.current = onAlert;

  const seenInquiryAtMapRef = useRef(seenInquiryAtMap);
  seenInquiryAtMapRef.current = seenInquiryAtMap;
  const clearedInquiryAtMapRef = useRef(clearedInquiryAtMap);
  clearedInquiryAtMapRef.current = clearedInquiryAtMap;

  const inquiriesHydratedRef = useRef(false);
  const dealsHydratedRef = useRef(false);
  const notifsHydratedRef = useRef(false);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const lastPersistedReadTsRef = useRef<Record<string, number>>({});

  useEffect(() => {
    setSeenInquiryAtMap(uid ? loadUidTimestampMap(`boss_seen_inquiries_v1_${uid}`) : {});
    setClearedInquiryAtMap(uid ? loadUidTimestampMap(`boss_cleared_inquiries_v1_${uid}`) : {});
    setLocallyReadNotifIds({});
    lastPersistedReadTsRef.current = {};
  }, [uid]);

  const markInquirySeen = useCallback(
    (inquiryId: string, upToMillis?: number) => {
      if (!uid || !inquiryId) return;
      const targetMs = Math.max(Date.now(), upToMillis || 0) + 1000;
      setSeenInquiryAtMap((prev) => {
        const current = prev[inquiryId] || 0;
        if (current >= targetMs) return prev;
        const next = { ...prev, [inquiryId]: targetMs };
        saveUidTimestampMap(`boss_seen_inquiries_v1_${uid}`, next);
        return next;
      });
      const lastFsWrite = lastPersistedReadTsRef.current[inquiryId] || 0;
      if (targetMs > lastFsWrite + 1500) {
        lastPersistedReadTsRef.current[inquiryId] = targetMs;
        void markInquiryReadInFirestore(inquiryId, targetMs);
      }
    },
    [uid]
  );

  const clearInquiryChat = useCallback(
    (inquiryId: string, upToMillis?: number) => {
      if (!uid || !inquiryId) return;
      const cutoffMs = Math.max(Date.now(), upToMillis || 0) + 1;
      setClearedInquiryAtMap((prev) => {
        const current = prev[inquiryId] || 0;
        if (current >= cutoffMs) return prev;
        const next = { ...prev, [inquiryId]: cutoffMs };
        saveUidTimestampMap(`boss_cleared_inquiries_v1_${uid}`, next);
        return next;
      });
      setSeenInquiryAtMap((prev) => {
        const current = prev[inquiryId] || 0;
        if (current >= cutoffMs) return prev;
        const next = { ...prev, [inquiryId]: cutoffMs };
        saveUidTimestampMap(`boss_seen_inquiries_v1_${uid}`, next);
        return next;
      });
      lastPersistedReadTsRef.current[inquiryId] = cutoffMs;
      void clearInquiryChatForUser(inquiryId, cutoffMs);
    },
    [uid]
  );

  const markDealNotificationsSeenLocal = useCallback(
    (dealId: string) => {
      if (!dealId) return;
      setLocallyReadNotifIds((prev) => {
        let changed = false;
        const next = { ...prev };
        notifications.forEach((n) => {
          if (n.dealId === dealId && !n.read && !next[n.id]) {
            next[n.id] = true;
            changed = true;
          }
        });
        return changed ? next : prev;
      });
      void markDealNotificationsRead(dealId);
    },
    [notifications]
  );

  useEffect(() => {
    if (!enabled || !uid || isCurrentAccountBlocked(uid, cleanEmail)) {
      setListings([]);
      setDeals([]);
      setInquiries([]);
      setNotifications([]);
      inquiriesHydratedRef.current = false;
      dealsHydratedRef.current = false;
      notifsHydratedRef.current = false;
      seenKeysRef.current.clear();
      return;
    }

    if (!isActiveScreen) {
      return;
    }

    inquiriesHydratedRef.current = false;
    dealsHydratedRef.current = false;
    notifsHydratedRef.current = false;
    seenKeysRef.current.clear();

    const unsubInquiries = observeUserListingInquiries(
      uid,
      cleanEmail,
      (nextInquiries, meta) => {
        setInquiries(nextInquiries);

        const wasHydrated = inquiriesHydratedRef.current;
        const isBucketComplete = meta?.hydrated === true;
        const canAlertNow = wasHydrated;

        let alertedInBatch = false;
        for (const inq of nextInquiries) {
          const key = `inq_${inq.id}_${inq.lastMessageAtMillis}_${inq.lastMessageText || ''}`;
          if (seenKeysRef.current.has(key)) continue;
          seenKeysRef.current.add(key);

          if (!canAlertNow) continue;
          const liveAuthUid = auth.currentUser?.uid || authUid;

          // Alerts ONLY go to actual chat participants (Buyer or Seller), never Admin Monitor / everyone
          if (!isInquiryParticipantForUser(inq, uid, cleanEmail, liveAuthUid)) continue;
          if (!inq.lastSenderUid) continue;
          if (inq.lastSenderUid === uid || (liveAuthUid && inq.lastSenderUid === liveAuthUid)) {
            continue;
          }
          if (!inq.lastMessageText && !inq.lastMessageAtMillis) continue;

          const effectiveSeenAt = Math.max(
            seenInquiryAtMapRef.current[inq.id] || 0,
            clearedInquiryAtMapRef.current[inq.id] || 0,
            getUidTimestampFromMap(inq.readAtByUid, uid, liveAuthUid),
            getUidTimestampFromMap(inq.clearedAtByUid, uid, liveAuthUid)
          );
          if (inq.lastMessageAtMillis <= effectiveSeenAt) continue;

          if (!alertedInBatch) {
            alertedInBatch = true;
            const isSellerView =
              inq.sellerUid === uid ||
              (liveAuthUid && inq.sellerUid === liveAuthUid) ||
              (cleanEmail.length > 0 && inq.sellerEmail === cleanEmail);
            const preview = (inq.lastMessageText || 'New photo message').slice(0, 55);
            const senderLabel = isSellerView ? inq.buyerName : inq.sellerName;
            triggerRealtimeAlert('message');
            onAlertRef.current(`💬 ${senderLabel} (${inq.listingTitle}): ${preview}`);
          }
        }

        if (!wasHydrated && isBucketComplete) {
          inquiriesHydratedRef.current = true;
        }
      },
      { includeAllForAdmin: isAdminView }
    );

    const unsubDeals = observeUserEscrowDeals(uid, cleanEmail, (nextDeals, meta) => {
      setDeals(nextDeals);

      const wasHydrated = dealsHydratedRef.current;
      const isBucketComplete = meta?.hydrated === true;
      const canAlertNow = wasHydrated;

      let alertedInBatch = false;
      for (const d of nextDeals) {
        const key = `deal_${d.id}_${d.status}_${d.updatedAtMillis}`;
        if (seenKeysRef.current.has(key)) continue;
        seenKeysRef.current.add(key);

        if (!canAlertNow) continue;
        const liveAuthUid = auth.currentUser?.uid || authUid;

        const isSellerRole =
          d.sellerUid === uid ||
          (Boolean(liveAuthUid) && d.sellerUid === liveAuthUid) ||
          (cleanEmail.length > 0 && d.sellerEmail === cleanEmail);
        const isBuyerRole =
          !isSellerRole &&
          (d.buyerUid === uid ||
            (Boolean(liveAuthUid) && d.buyerUid === liveAuthUid) ||
            (cleanEmail.length > 0 && d.buyerEmail === cleanEmail));

        let alertText: string | null = null;
        if (
          isSellerRole &&
          (d.status === 'ESCROW_HELD' || d.status === 'PAYMENT_VERIFYING')
        ) {
          alertText =
            d.status === 'ESCROW_HELD'
              ? `🔒 New Buyer Payment Locked: ${d.title}`
              : `🛍️ New Escrow Order: ${d.title}`;
        } else if (isBuyerRole && d.status === 'AWAITING_BUYER_PAYMENT') {
          alertText = `🤝 Seller Deal Request: ${d.title}`;
        } else if (isBuyerRole && d.status === 'DELIVERED') {
          alertText = `📦 Seller Marked Delivered: ${d.title}`;
        } else if (isSellerRole && d.status === 'COMPLETED') {
          alertText = `💰 Payment Released to Seller: ${d.title}`;
        } else if ((isBuyerRole || isSellerRole) && d.status === 'DISPUTED') {
          alertText = `⚠️ Escrow Dispute Updated: ${d.title}`;
        } else if (isBuyerRole && d.status === 'REFUNDED') {
          alertText = `💸 Escrow Refunded: ${d.title}`;
        }

        if (alertText && !alertedInBatch) {
          alertedInBatch = true;
          triggerRealtimeAlert('deal');
          onAlertRef.current(alertText);
        }
      }

      if (!wasHydrated && isBucketComplete) {
        dealsHydratedRef.current = true;
      }
    });

    const unsubNotifs = observeUserNotifications(uid, cleanEmail, (nextNotifs, meta) => {
      setNotifications(nextNotifs);

      const wasHydrated = notifsHydratedRef.current;
      const isBucketComplete = meta?.hydrated === true;
      const canAlertNow = wasHydrated;

      let alertedInBatch = false;
      for (const n of nextNotifs) {
        const key = `notif_${n.id}`;
        if (seenKeysRef.current.has(key)) continue;
        seenKeysRef.current.add(key);

        if (!canAlertNow || n.read) continue;
        if (!alertedInBatch) {
          alertedInBatch = true;
          triggerRealtimeAlert('deal');
          onAlertRef.current(`🔔 ${n.title}${n.body ? ` — ${n.body.slice(0, 60)}` : ''}`);
        }
      }

      if (!wasHydrated && isBucketComplete) {
        notifsHydratedRef.current = true;
      }
    });

    return () => {
      unsubInquiries();
      unsubDeals();
      unsubNotifs();
    };
  }, [enabled, isActiveScreen, uid, cleanEmail, authUid, isAdminView]);

  useEffect(() => {
    if (!enabled || !uid || isCurrentAccountBlocked(uid, cleanEmail)) {
      setListings([]);
      return;
    }
    if (!watchListings) {
      return;
    }
    const unsubListings = observeMarketplaceListings(uid, setListings);
    return () => {
      unsubListings();
    };
  }, [enabled, uid, watchListings, cleanEmail]);

  const unreadInquiryCount = useMemo(() => {
    if (!uid) return 0;
    const liveAuthUid = auth.currentUser?.uid || authUid;
    return inquiries.filter((inq) => {
      if (!isInquiryParticipantForUser(inq, uid, cleanEmail, liveAuthUid)) return false;
      if (!inq.lastSenderUid) return false;
      if (inq.lastSenderUid === uid || (liveAuthUid && inq.lastSenderUid === liveAuthUid)) {
        return false;
      }
      const effectiveSeenAt = Math.max(
        seenInquiryAtMap[inq.id] || 0,
        clearedInquiryAtMap[inq.id] || 0,
        getUidTimestampFromMap(inq.readAtByUid, uid, liveAuthUid),
        getUidTimestampFromMap(inq.clearedAtByUid, uid, liveAuthUid)
      );
      return inq.lastMessageAtMillis > effectiveSeenAt;
    }).length;
  }, [inquiries, seenInquiryAtMap, clearedInquiryAtMap, uid, cleanEmail, authUid]);

  const effectiveNotifications = useMemo(
    () =>
      notifications.map((n) => (locallyReadNotifIds[n.id] ? { ...n, read: true } : n)),
    [notifications, locallyReadNotifIds]
  );

  const unreadNotificationsCount = useMemo(
    () => effectiveNotifications.filter((n) => !n.read).length,
    [effectiveNotifications]
  );

  const awaitingBuyerDealsCount = useMemo(() => {
    if (!uid) return 0;
    const liveAuthUid = auth.currentUser?.uid || authUid;
    return deals.filter(
      (d) =>
        d.status === 'AWAITING_BUYER_PAYMENT' &&
        (d.buyerUid === uid ||
          (Boolean(liveAuthUid) && d.buyerUid === liveAuthUid) ||
          (cleanEmail.length > 0 && d.buyerEmail === cleanEmail)) &&
        d.sellerUid !== uid
    ).length;
  }, [deals, uid, cleanEmail, authUid]);

  const totalAttentionCount =
    unreadInquiryCount + unreadNotificationsCount + awaitingBuyerDealsCount;

  return {
    listings,
    deals,
    inquiries,
    notifications: effectiveNotifications,
    seenInquiryAtMap,
    clearedInquiryAtMap,
    markInquirySeen,
    clearInquiryChat,
    markDealNotificationsSeenLocal,
    unreadInquiryCount,
    unreadNotificationsCount,
    awaitingBuyerDealsCount,
    totalAttentionCount,
  };
}
