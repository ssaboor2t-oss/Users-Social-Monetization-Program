import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { currentPktDateString, safeNum, safeStr } from '../utils/crypto';

export interface FsPricingPlan {
  id: string;
  platform: string;
  name: string;
  unit: string;
  unitMultiplier?: number;
  ratePerActionPKR: number;
  basePricePKR: number;
  taxPKR: number;
  taxPercent?: number;
  totalClientPricePKR: number;
  minQuantity: number;
  maxQuantity: number;
  dailyLimit: number;
  dailyLimitPerUser?: number;
  userSharePKR: number;
  isActive: boolean;
}

export interface FsActiveFeedCampaign {
  id: string;
  title: string;
  channelOrAppName: string;
  targetUrl: string;
  serviceId: string;
  platform: string;
  targetQuantity: number;
  currentProgress: number;
  userRewardPKR: number;
  status: string;
  autoHidden: boolean;
  isBoostedCampaign: boolean;
  isGiftCampaign: boolean;
  paymentMethod: string;
  chargedAmountPKR?: number;
  createdAt?: Timestamp | null;
}

export interface FsCampaign {
  id: string;
  ownerUid: string;
  title: string;
  channelOrAppName: string;
  targetUrl: string;
  serviceId: string;
  platform: string;
  quantity: number;
  currentProgress: number;
  basePricePKR: number;
  taxPercent?: number;
  taxAmountPKR: number;
  boostingFeePKR: number;
  totalPayablePKR: number;
  chargedAmountPKR?: number;
  clientName: string;
  clientEmail?: string;
  paymentMethod: string;
  transactionId: string;
  senderAccountTitle: string;
  senderAccountNumber: string;
  paymentProofImage?: string;
  paymentReceiptUrl?: string;
  isBoostedCampaign: boolean;
  isGiftCampaign: boolean;
  status: string;
  autoHidden: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface FsUserAccount {
  id: string;
  userId: string;
  ownerUid: string;
  email: string;
  name: string;
  role: string;
  accountType: string;
  authProvider: string;
  emailVerified: boolean;
  isSuspended: boolean;
  lastLoginAt: string;
}

export interface FsUserWallet {
  id: string;
  userId: string;
  ownerUid: string;
  userName: string;
  userEmail: string;
  address: string;
  phoneNumber: string;
  cnic: string;
  deviceId: string;
  referralCode: string;
  referredByCode?: string;
  balancePKR: number;
  pendingEarningsPKR: number;
  totalEarnedPKR: number;
  approvedTasksCount: number;
  pendingTasksCount: number;
  rejectedTasksCount: number;
  todayCompletedTasks: number;
  todayLastActiveDate: string;
  totalReferrals: number;
  activeReferees: number;
  referralBonusPKR: number;
  referralCommissionPKR: number;
  dailyTaskCounts: Record<string, number>;
  unfollowPenaltyCount: number;
  penaltyFinesPKR: number;
  totalFinesDeductedPKR: number;
}

export interface FsPayout {
  id: string;
  ownerUid: string;
  userName: string;
  userEmail: string;
  amountPKR: number;
  currency: string;
  paymentMethod: string;
  accountTitle: string;
  accountNumber: string;
  status: string;
  userNotice?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export function isCloudUserVerified(expectedUid?: string | null): boolean {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return false;
  if (expectedUid && fbUser.uid !== expectedUid) return false;
  return true;
}

function requireVerifiedUid(): string {
  const user = auth.currentUser;
  if (!user) throw new Error('User must be signed in with Google before accessing Firestore.');
  if (!user.emailVerified) throw new Error('Google email must be verified before accessing Firestore.');
  return user.uid;
}

export function observePricingCatalog(onData: (plans: FsPricingPlan[]) => void): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }
  const path = 'pricingCatalog';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const plans: FsPricingPlan[] = snapshot.docs.map((d) => {
        const raw = d.data();
        return {
          id: d.id,
          platform: safeStr(raw.platform, 'youtube'),
          name: safeStr(raw.name),
          unit: safeStr(raw.unit),
          unitMultiplier: typeof raw.unitMultiplier === 'number' ? raw.unitMultiplier : undefined,
          ratePerActionPKR: safeNum(raw.ratePerActionPKR, 0),
          basePricePKR: safeNum(raw.basePricePKR, 0),
          taxPKR: safeNum(raw.taxPKR, 0),
          taxPercent: typeof raw.taxPercent === 'number' ? raw.taxPercent : undefined,
          totalClientPricePKR: safeNum(raw.totalClientPricePKR, 0),
          minQuantity: safeNum(raw.minQuantity, 100),
          maxQuantity: safeNum(raw.maxQuantity, 100000),
          dailyLimit: safeNum(raw.dailyLimit, 0),
          dailyLimitPerUser: typeof raw.dailyLimitPerUser === 'number' ? raw.dailyLimitPerUser : undefined,
          userSharePKR: safeNum(raw.userSharePKR, 0),
          isActive: raw.isActive !== false,
        };
      });
      onData(plans);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path, false);
    }
  );
}

export function observeActiveFeedCampaigns(onData: (items: FsActiveFeedCampaign[]) => void): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }
  const path = 'activeFeedCampaigns';
  const q = query(
    collection(db, path),
    where('status', '==', 'active'),
    where('autoHidden', '==', false)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: FsActiveFeedCampaign[] = snapshot.docs
        .map((d) => {
          const raw = d.data();
          return {
            id: d.id,
            title: safeStr(raw.title),
            channelOrAppName: safeStr(raw.channelOrAppName),
            targetUrl: safeStr(raw.targetUrl),
            serviceId: safeStr(raw.serviceId),
            platform: safeStr(raw.platform, 'youtube'),
            targetQuantity: safeNum(raw.targetQuantity, 1000),
            currentProgress: safeNum(raw.currentProgress, 0),
            userRewardPKR: safeNum(raw.userRewardPKR, 0),
            status: safeStr(raw.status, 'active'),
            autoHidden: Boolean(raw.autoHidden),
            isBoostedCampaign: Boolean(raw.isBoostedCampaign),
            isGiftCampaign: Boolean(raw.isGiftCampaign),
            paymentMethod: safeStr(raw.paymentMethod),
            chargedAmountPKR: typeof raw.chargedAmountPKR === 'number' ? raw.chargedAmountPKR : undefined,
            createdAt: (raw.createdAt as Timestamp | null) ?? null,
          };
        })
        .filter((i) => i.status === 'active' && !i.autoHidden)
        .sort((a, b) => {
          if (a.isBoostedCampaign !== b.isBoostedCampaign) {
            return a.isBoostedCampaign ? -1 : 1;
          }
          return (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0);
        });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path, false);
    }
  );
}

export function observeUserCampaigns(ownerUid: string, onData: (items: FsCampaign[]) => void): Unsubscribe {
  const path = 'campaigns';
  const q = query(collection(db, path), where('ownerUid', '==', ownerUid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: FsCampaign[] = snapshot.docs
        .map((d) => {
          const raw = d.data();
          return {
            id: d.id,
            ownerUid: safeStr(raw.ownerUid),
            title: safeStr(raw.title),
            channelOrAppName: safeStr(raw.channelOrAppName),
            targetUrl: safeStr(raw.targetUrl),
            serviceId: safeStr(raw.serviceId),
            platform: safeStr(raw.platform, 'youtube'),
            quantity: safeNum(raw.quantity, 1000),
            currentProgress: safeNum(raw.currentProgress, 0),
            basePricePKR: safeNum(raw.basePricePKR, 0),
            taxPercent: typeof raw.taxPercent === 'number' ? raw.taxPercent : undefined,
            taxAmountPKR: safeNum(raw.taxAmountPKR, 0),
            boostingFeePKR: safeNum(raw.boostingFeePKR, 0),
            totalPayablePKR: safeNum(raw.totalPayablePKR, 0),
            chargedAmountPKR: typeof raw.chargedAmountPKR === 'number' ? raw.chargedAmountPKR : undefined,
            clientName: safeStr(raw.clientName),
            clientEmail: typeof raw.clientEmail === 'string' ? raw.clientEmail : undefined,
            paymentMethod: safeStr(raw.paymentMethod),
            transactionId: safeStr(raw.transactionId),
            senderAccountTitle: safeStr(raw.senderAccountTitle),
            senderAccountNumber: safeStr(raw.senderAccountNumber),
            paymentProofImage: typeof raw.paymentProofImage === 'string' ? raw.paymentProofImage : undefined,
            paymentReceiptUrl: typeof raw.paymentReceiptUrl === 'string' ? raw.paymentReceiptUrl : undefined,
            isBoostedCampaign: Boolean(raw.isBoostedCampaign),
            isGiftCampaign: Boolean(raw.isGiftCampaign),
            status: safeStr(raw.status, 'pending_approval'),
            autoHidden: Boolean(raw.autoHidden),
            createdAt: (raw.createdAt as Timestamp | null) ?? null,
            updatedAt: (raw.updatedAt as Timestamp | null) ?? null,
          };
        })
        .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
      onData(list);
    },
    (error) => {
      if (auth.currentUser?.uid === ownerUid) {
        handleFirestoreError(error, OperationType.LIST, path, false);
      }
    }
  );
}

export async function createCampaignInFirestore(
  campaign: Omit<FsCampaign, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>,
  documentId?: string
): Promise<string> {
  const uid = requireVerifiedUid();
  const safeDocId =
    documentId && /^[a-zA-Z0-9_-]+$/.test(documentId)
      ? documentId
      : `cmp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const docRef = doc(db, 'campaigns', safeDocId);
  const payload: Record<string, unknown> = {
    ownerUid: uid,
    title: campaign.title.slice(0, 180),
    channelOrAppName: (campaign.channelOrAppName || '@BossClient').slice(0, 140),
    targetUrl: campaign.targetUrl.slice(0, 1000),
    serviceId: campaign.serviceId.slice(0, 80),
    platform: campaign.platform.slice(0, 60),
    quantity: Math.max(1, Math.round(campaign.quantity)),
    currentProgress: 0,
    basePricePKR: campaign.basePricePKR,
    taxAmountPKR: campaign.taxAmountPKR,
    boostingFeePKR: campaign.boostingFeePKR,
    totalPayablePKR: campaign.totalPayablePKR,
    chargedAmountPKR: campaign.chargedAmountPKR ?? campaign.totalPayablePKR,
    clientName: (campaign.clientName || campaign.senderAccountTitle).slice(0, 120),
    paymentMethod: campaign.paymentMethod.slice(0, 80),
    transactionId: campaign.transactionId.slice(0, 120),
    senderAccountTitle: campaign.senderAccountTitle.slice(0, 120),
    senderAccountNumber: campaign.senderAccountNumber.slice(0, 80),
    isBoostedCampaign: Boolean(campaign.isBoostedCampaign),
    isGiftCampaign: false,
    status: 'pending_approval',
    autoHidden: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof campaign.taxPercent === 'number') payload.taxPercent = campaign.taxPercent;
  if (campaign.clientEmail) payload.clientEmail = campaign.clientEmail.slice(0, 160);
  if (campaign.paymentProofImage && campaign.paymentProofImage.length <= 650000) {
    payload.paymentProofImage = campaign.paymentProofImage;
  }
  if (campaign.paymentReceiptUrl && campaign.paymentReceiptUrl.length <= 1000) {
    payload.paymentReceiptUrl = campaign.paymentReceiptUrl;
  }

  try {
    await setDoc(docRef, payload);
    return safeDocId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `campaigns/${safeDocId}`);
    throw error;
  }
}

export async function submitTaskProofAtomic(params: {
  campaignId: string;
  taskId: string;
  serviceId: string;
  proofUrl: string;
  screenshotUrl: string;
  proofNotes: string;
  imageHash: string;
  rewardAmountPKR: number;
  userName: string;
  userEmail: string;
}): Promise<string> {
  const uid = requireVerifiedUid();
  const safeHash = params.imageHash.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (safeHash.length < 16) throw new Error('Invalid SHA-256 screenshot hash');

  const submissionId = `sub_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const proofRef = doc(db, 'proofHashes', safeHash);
  const subRef = doc(db, 'taskSubmissions', submissionId);

  const batch = writeBatch(db);
  batch.set(proofRef, {
    userId: uid,
    imageHash: safeHash,
    submissionId,
    campaignId: params.campaignId.slice(0, 128),
    createdAt: serverTimestamp(),
  });
  batch.set(subRef, {
    userId: uid,
    ownerUid: uid,
    submissionKey: `${uid}_${params.campaignId}`.slice(0, 200),
    userName: (params.userName || 'Earner').slice(0, 120),
    userEmail: (params.userEmail || 'earner@gmail.com').slice(0, 160),
    campaignId: params.campaignId.slice(0, 128),
    taskId: params.taskId.slice(0, 128),
    serviceId: params.serviceId.slice(0, 80),
    proofUrl: params.proofUrl.slice(0, 1000),
    screenshotUrl: params.screenshotUrl.slice(0, 650000),
    proofNotes: params.proofNotes.slice(0, 500),
    imageHash: safeHash,
    rewardAmountPKR: params.rewardAmountPKR,
    status: 'PENDING_VERIFICATION',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return submissionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `taskSubmissions/${submissionId}`);
    throw error;
  }
}

export function observeUserWallet(ownerUid: string, onData: (wallet: FsUserWallet | null) => void): Unsubscribe {
  const path = `userWallets/${ownerUid}`;
  return onSnapshot(
    doc(db, 'userWallets', ownerUid),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      const raw = snapshot.data();
      const countsRaw = (raw.dailyTaskCounts || {}) as Record<string, unknown>;
      const dailyTaskCounts: Record<string, number> = {};
      Object.entries(countsRaw).forEach(([k, v]) => {
        dailyTaskCounts[k] = safeNum(v, 0);
      });
      onData({
        id: snapshot.id,
        userId: safeStr(raw.userId, ownerUid),
        ownerUid: safeStr(raw.ownerUid, ownerUid),
        userName: safeStr(raw.userName),
        userEmail: safeStr(raw.userEmail),
        address: safeStr(raw.address),
        phoneNumber: safeStr(raw.phoneNumber),
        cnic: safeStr(raw.cnic),
        deviceId: safeStr(raw.deviceId),
        referralCode: safeStr(raw.referralCode),
        referredByCode: typeof raw.referredByCode === 'string' ? raw.referredByCode : undefined,
        balancePKR: safeNum(raw.balancePKR, 0),
        pendingEarningsPKR: safeNum(raw.pendingEarningsPKR, 0),
        totalEarnedPKR: safeNum(raw.totalEarnedPKR, 0),
        approvedTasksCount: safeNum(raw.approvedTasksCount, 0),
        pendingTasksCount: safeNum(raw.pendingTasksCount, 0),
        rejectedTasksCount: safeNum(raw.rejectedTasksCount, 0),
        todayCompletedTasks: safeNum(raw.todayCompletedTasks, 0),
        todayLastActiveDate: safeStr(raw.todayLastActiveDate),
        totalReferrals: safeNum(raw.totalReferrals, 0),
        activeReferees: safeNum(raw.activeReferees, 0),
        referralBonusPKR: safeNum(raw.referralBonusPKR, 0),
        referralCommissionPKR: safeNum(raw.referralCommissionPKR, 0),
        dailyTaskCounts,
        unfollowPenaltyCount: safeNum(raw.unfollowPenaltyCount, 0),
        penaltyFinesPKR: safeNum(raw.penaltyFinesPKR, 0),
        totalFinesDeductedPKR: safeNum(raw.totalFinesDeductedPKR, 0),
      });
    },
    (error) => {
      if (auth.currentUser?.uid === ownerUid) {
        handleFirestoreError(error, OperationType.GET, path, false);
      }
    }
  );
}

export function observeUserAccount(ownerUid: string, onData: (account: FsUserAccount | null) => void): Unsubscribe {
  const path = `userAccounts/${ownerUid}`;
  return onSnapshot(
    doc(db, 'userAccounts', ownerUid),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      const raw = snapshot.data();
      onData({
        id: snapshot.id,
        ownerUid: safeStr(raw.ownerUid, ownerUid),
        userId: safeStr(raw.userId, ownerUid),
        email: safeStr(raw.email),
        name: safeStr(raw.name),
        role: safeStr(raw.role, 'user'),
        accountType: safeStr(raw.accountType, 'both'),
        authProvider: safeStr(raw.authProvider, 'google'),
        emailVerified: Boolean(raw.emailVerified),
        isSuspended: Boolean(raw.isSuspended),
        lastLoginAt: safeStr(raw.lastLoginAt),
      });
    },
    (error) => {
      if (auth.currentUser?.uid === ownerUid) {
        handleFirestoreError(error, OperationType.GET, path, false);
      }
    }
  );
}

export async function upsertUserAccount(params: {
  email: string;
  name: string;
  accountType?: 'earner' | 'channel_owner' | 'both';
  authProvider?: 'google' | 'gmail_otp';
}): Promise<void> {
  const uid = requireVerifiedUid();
  const docRef = doc(db, 'userAccounts', uid);
  const safeEmail = (params.email.trim() || auth.currentUser?.email || 'user@gmail.com').slice(0, 160);
  const safeName = (params.name.trim() || safeEmail.split('@')[0] || 'Boss Member').slice(0, 120);
  const safeAccountType = params.accountType ?? 'both';
  const safeProvider = params.authProvider ?? 'google';
  const lastLoginAt = new Date().toISOString().slice(0, 64);

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(docRef, {
        userId: uid,
        ownerUid: uid,
        email: safeEmail,
        name: safeName,
        role: 'user',
        accountType: safeAccountType,
        authProvider: safeProvider,
        emailVerified: true,
        isSuspended: false,
        lastLoginAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        name: safeName,
        email: safeEmail,
        accountType: safeAccountType,
        authProvider: safeProvider,
        lastLoginAt,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userAccounts/${uid}`, false);
  }
}

export async function ensureUserWalletInitialized(params: {
  deviceId: string;
  userName: string;
  userEmail: string;
  referredByCode?: string | null;
}): Promise<void> {
  const uid = requireVerifiedUid();
  const docRef = doc(db, 'userWallets', uid);
  const todayDate = currentPktDateString();
  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        userId: uid,
        ownerUid: uid,
        userName: (params.userName || 'Boss Earner').slice(0, 120),
        userEmail: (params.userEmail || 'user@gmail.com').slice(0, 160),
        deviceId: params.deviceId.slice(0, 128),
        referralCode: `BOSS-${uid.slice(-6).toUpperCase()}`,
        balancePKR: 0,
        pendingEarningsPKR: 0,
        totalEarnedPKR: 0,
        approvedTasksCount: 0,
        pendingTasksCount: 0,
        rejectedTasksCount: 0,
        todayCompletedTasks: 0,
        todayLastActiveDate: todayDate,
        totalReferrals: 0,
        activeReferees: 0,
        referralBonusPKR: 0,
        referralCommissionPKR: 0,
        dailyTaskCounts: {},
        unfollowPenaltyCount: 0,
        penaltyFinesPKR: 0,
        totalFinesDeductedPKR: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (params.referredByCode) {
        payload.referredByCode = params.referredByCode.slice(0, 40);
      }
      await setDoc(docRef, payload);
    } else if (!snap.get('deviceId') && params.deviceId) {
      await updateDoc(docRef, {
        deviceId: params.deviceId.slice(0, 128),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userWallets/${uid}`, false);
  }
}

export async function updateUserWalletDailyActivity(params: {
  todayCompletedTasks: number;
  todayLastActiveDate: string;
  dailyTaskCounts: Record<string, number>;
  deviceId?: string;
}): Promise<void> {
  const uid = requireVerifiedUid();
  const docRef = doc(db, 'userWallets', uid);
  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) return;
    const updates: Record<string, unknown> = {
      todayCompletedTasks: Math.max(0, Math.round(params.todayCompletedTasks)),
      todayLastActiveDate: params.todayLastActiveDate.slice(0, 20),
      dailyTaskCounts: params.dailyTaskCounts,
      updatedAt: serverTimestamp(),
    };
    if (!snap.get('deviceId') && params.deviceId) {
      updates.deviceId = params.deviceId.slice(0, 128);
    }
    await updateDoc(docRef, updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `userWallets/${uid}`, false);
  }
}

export async function updateUserKycProfileInFirestore(params: {
  userName: string;
  userEmail: string;
  address: string;
  phoneNumber: string;
  cnic: string;
  deviceId: string;
}): Promise<void> {
  const uid = requireVerifiedUid();
  const docRef = doc(db, 'userWallets', uid);
  const todayDate = currentPktDateString();
  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(docRef, {
        userId: uid,
        ownerUid: uid,
        userName: (params.userName.trim() || 'Boss Member').slice(0, 120),
        userEmail: (params.userEmail.trim() || 'user@gmail.com').slice(0, 160),
        address: params.address.trim().slice(0, 240),
        phoneNumber: params.phoneNumber.trim().slice(0, 30),
        cnic: params.cnic.trim().slice(0, 20),
        deviceId: params.deviceId.trim().slice(0, 128),
        referralCode: `BOSS-${uid.slice(-6).toUpperCase()}`,
        balancePKR: 0,
        pendingEarningsPKR: 0,
        totalEarnedPKR: 0,
        approvedTasksCount: 0,
        pendingTasksCount: 0,
        rejectedTasksCount: 0,
        todayCompletedTasks: 0,
        todayLastActiveDate: todayDate,
        totalReferrals: 0,
        activeReferees: 0,
        referralBonusPKR: 0,
        referralCommissionPKR: 0,
        dailyTaskCounts: {},
        unfollowPenaltyCount: 0,
        penaltyFinesPKR: 0,
        totalFinesDeductedPKR: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        userName: (params.userName.trim() || 'Boss Member').slice(0, 120),
        userEmail: (params.userEmail.trim() || 'user@gmail.com').slice(0, 160),
        address: params.address.trim().slice(0, 240),
        phoneNumber: params.phoneNumber.trim().slice(0, 30),
        cnic: params.cnic.trim().slice(0, 20),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userWallets/${uid}`, false);
  }
}

export function observeUserPayouts(ownerUid: string, onData: (payouts: FsPayout[]) => void): Unsubscribe {
  const path = 'payouts';
  const q = query(collection(db, path), where('ownerUid', '==', ownerUid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: FsPayout[] = snapshot.docs
        .map((d) => {
          const raw = d.data();
          return {
            id: d.id,
            ownerUid: safeStr(raw.ownerUid),
            userName: safeStr(raw.userName),
            userEmail: safeStr(raw.userEmail),
            amountPKR: safeNum(raw.amountPKR, 0),
            currency: safeStr(raw.currency, 'PKR'),
            paymentMethod: safeStr(raw.paymentMethod),
            accountTitle: safeStr(raw.accountTitle),
            accountNumber: safeStr(raw.accountNumber),
            status: safeStr(raw.status, 'Pending'),
            userNotice: typeof raw.userNotice === 'string' ? raw.userNotice : undefined,
            createdAt: (raw.createdAt as Timestamp | null) ?? null,
            updatedAt: (raw.updatedAt as Timestamp | null) ?? null,
          };
        })
        .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
      onData(list);
    },
    (error) => {
      if (auth.currentUser?.uid === ownerUid) {
        handleFirestoreError(error, OperationType.LIST, path, false);
      }
    }
  );
}

export async function createPayoutRequestInFirestore(params: {
  amountPKR: number;
  paymentMethod: string;
  accountTitle: string;
  accountNumber: string;
  userName: string;
  userEmail: string;
}): Promise<string> {
  const uid = requireVerifiedUid();
  if (params.amountPKR < 100) {
    throw new Error('Minimum withdrawal Rs. 100 PKR hai');
  }
  const payoutId = `pay_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const docRef = doc(db, 'payouts', payoutId);
  try {
    await setDoc(docRef, {
      ownerUid: uid,
      userName: (params.userName || params.accountTitle).slice(0, 120),
      userEmail: (params.userEmail || 'earner@gmail.com').slice(0, 160),
      amountPKR: params.amountPKR,
      currency: 'PKR',
      paymentMethod: params.paymentMethod.slice(0, 80),
      accountTitle: params.accountTitle.slice(0, 120),
      accountNumber: params.accountNumber.slice(0, 80),
      status: 'Pending',
      userNotice: 'Received in 24 Hours',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return payoutId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `payouts/${payoutId}`);
    throw error;
  }
}
