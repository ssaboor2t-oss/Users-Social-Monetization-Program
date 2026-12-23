import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppNotification,
  EscrowDeal,
  ListingInquiry,
  MarketplaceListing,
} from '../types/models';
import {
  observeMarketplaceListings,
  observeUserEscrowDeals,
  observeUserListingInquiries,
  observeUserNotifications,
} from '../services/escrowService';
import { isCurrentAccountBlocked } from '../services/firestoreService';
import { triggerRealtimeAlert } from '../utils/notificationSound';

function loadSeenInquiryMap(uid: string): Record<string, number> {
  if (!uid || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`boss_seen_inquiries_v1_${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveSeenInquiryMap(uid: string, map: Record<string, number>): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`boss_seen_inquiries_v1_${uid}`, JSON.stringify(map));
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
  markInquirySeen: (inquiryId: string, upToMillis?: number) => void;
  unreadInquiryCount: number;
  unreadNotificationsCount: number;
  awaitingBuyerDealsCount: number;
  totalAttentionCount: number;
}

export function useEscrowLiveAlerts(params: {
  uid: string | null | undefined;
  email: string | null | undefined;
  enabled: boolean;
  watchListings?: boolean;
  isAdminView?: boolean;
  onAlert: (message: string) => void;
}): EscrowLiveState {
  const { uid, email, enabled, watchListings = true, isAdminView = false, onAlert } = params;
  const cleanEmail = (email || '').trim().toLowerCase();

  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [deals, setDeals] = useState<EscrowDeal[]>([]);
  const [inquiries, setInquiries] = useState<ListingInquiry[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [seenInquiryAtMap, setSeenInquiryAtMap] = useState<Record<string, number>>(() =>
    uid ? loadSeenInquiryMap(uid) : {}
  );

  const onAlertRef = useRef(onAlert);
  onAlertRef.current = onAlert;

  const isWarmRef = useRef(false);
  const seenKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setSeenInquiryAtMap(uid ? loadSeenInquiryMap(uid) : {});
  }, [uid]);

  const markInquirySeen = useCallback(
    (inquiryId: string, upToMillis?: number) => {
      if (!uid || !inquiryId) return;
      const targetMs = Math.max(Date.now(), upToMillis || 0);
      setSeenInquiryAtMap((prev) => {
        const current = prev[inquiryId] || 0;
        if (current >= targetMs) return prev;
        const next = { ...prev, [inquiryId]: targetMs };
        saveSeenInquiryMap(uid, next);
        return next;
      });
    },
    [uid]
  );

  useEffect(() => {
    if (!enabled || !uid || isCurrentAccountBlocked(uid, cleanEmail)) {
      setListings([]);
      setDeals([]);
      setInquiries([]);
      setNotifications([]);
      isWarmRef.current = false;
      seenKeysRef.current.clear();
      return;
    }

    isWarmRef.current = false;
    seenKeysRef.current.clear();
    const warmTimer = window.setTimeout(() => {
      isWarmRef.current = true;
    }, 2000);

    const unsubInquiries = observeUserListingInquiries(
      uid,
      cleanEmail,
      (nextInquiries) => {
        setInquiries(nextInquiries);

        let alertedInBatch = false;
        for (const inq of nextInquiries) {
          const key = `inq_${inq.id}_${inq.lastMessageAtMillis}_${inq.lastMessageText || ''}`;
          if (seenKeysRef.current.has(key)) continue;
          seenKeysRef.current.add(key);

          if (!isWarmRef.current) continue;
          if (!inq.lastSenderUid || inq.lastSenderUid === uid) continue;
          if (!inq.lastMessageText && !inq.lastMessageAtMillis) continue;

          if (!alertedInBatch) {
            alertedInBatch = true;
            const isSellerView =
              inq.sellerUid === uid || (cleanEmail.length > 0 && inq.sellerEmail === cleanEmail);
            const isBuyerView =
              inq.buyerUid === uid || (cleanEmail.length > 0 && inq.buyerEmail === cleanEmail);
            const preview = (inq.lastMessageText || 'New photo message').slice(0, 55);
            const senderLabel =
              isAdminView && !isSellerView && !isBuyerView
                ? `${inq.buyerName} ↔ ${inq.sellerName}`
                : isSellerView
                  ? inq.buyerName
                  : inq.sellerName;
            triggerRealtimeAlert('message');
            onAlertRef.current(`💬 ${senderLabel} (${inq.listingTitle}): ${preview}`);
          }
        }
      },
      { includeAllForAdmin: isAdminView }
    );

    const unsubDeals = observeUserEscrowDeals(uid, cleanEmail, (nextDeals) => {
      setDeals(nextDeals);

      let alertedInBatch = false;
      for (const d of nextDeals) {
        const key = `deal_${d.id}_${d.status}_${d.updatedAtMillis}`;
        if (seenKeysRef.current.has(key)) continue;
        seenKeysRef.current.add(key);

        if (!isWarmRef.current) continue;

        const isSellerRole =
          d.sellerUid === uid || (cleanEmail.length > 0 && d.sellerEmail === cleanEmail);
        const isBuyerRole =
          !isSellerRole &&
          (d.buyerUid === uid || (cleanEmail.length > 0 && d.buyerEmail === cleanEmail));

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
        } else if (d.status === 'DISPUTED') {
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
    });

    const unsubNotifs = observeUserNotifications(uid, cleanEmail, (nextNotifs) => {
      setNotifications(nextNotifs);

      let alertedInBatch = false;
      for (const n of nextNotifs) {
        const key = `notif_${n.id}`;
        if (seenKeysRef.current.has(key)) continue;
        seenKeysRef.current.add(key);

        if (!isWarmRef.current || n.read) continue;
        if (!alertedInBatch) {
          alertedInBatch = true;
          triggerRealtimeAlert('deal');
          onAlertRef.current(`🔔 ${n.title}${n.body ? ` — ${n.body.slice(0, 60)}` : ''}`);
        }
      }
    });

    return () => {
      window.clearTimeout(warmTimer);
      unsubInquiries();
      unsubDeals();
      unsubNotifs();
    };
  }, [enabled, uid, cleanEmail, isAdminView]);

  useEffect(() => {
    if (!enabled || !uid || !watchListings || isCurrentAccountBlocked(uid, cleanEmail)) {
      setListings([]);
      return;
    }
    const unsubListings = observeMarketplaceListings(uid, setListings);
    return () => {
      unsubListings();
    };
  }, [enabled, uid, watchListings, cleanEmail]);

  const unreadInquiryCount = useMemo(() => {
    if (!uid) return 0;
    return inquiries.filter(
      (inq) =>
        inq.lastSenderUid &&
        inq.lastSenderUid !== uid &&
        inq.lastMessageAtMillis > (seenInquiryAtMap[inq.id] || 0)
    ).length;
  }, [inquiries, seenInquiryAtMap, uid]);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const awaitingBuyerDealsCount = useMemo(() => {
    if (!uid) return 0;
    return deals.filter(
      (d) =>
        d.status === 'AWAITING_BUYER_PAYMENT' &&
        (d.buyerUid === uid || (cleanEmail.length > 0 && d.buyerEmail === cleanEmail)) &&
        d.sellerUid !== uid
    ).length;
  }, [deals, uid, cleanEmail]);

  const totalAttentionCount =
    unreadInquiryCount + unreadNotificationsCount + awaitingBuyerDealsCount;

  return {
    listings,
    deals,
    inquiries,
    notifications,
    seenInquiryAtMap,
    markInquirySeen,
    unreadInquiryCount,
    unreadNotificationsCount,
    awaitingBuyerDealsCount,
    totalAttentionCount,
  };
}
