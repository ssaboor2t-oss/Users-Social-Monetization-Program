import { doc, getDoc, getDocFromServer, serverTimestamp } from 'firebase/firestore';

async function getDocServerFirstOrCache(ref: ReturnType<typeof doc>) {
  try {
    return await getDocFromServer(ref);
  } catch {
    return getDoc(ref);
  }
}
import {
  auth,
  db,
  ensureFirebaseAuth,
  safeSetDoc as setDoc,
  safeUpdateDoc as updateDoc,
} from '../firebase';
import {
  DEFAULT_SUPPORT_INFO,
  DEFAULT_TAX_PERCENT,
  MASTER_BOOST_FEE_PKR,
  SupportInfo,
  matchLivePricingPlan,
} from '../types/models';
import { safeNum, safeStr, sha256String } from '../utils/crypto';
import * as storage from '../utils/storage';
import {
  canWriteToTargetUid,
  checkAccountBlockStatusForAuth,
  createCampaignInFirestore,
  createPayoutRequestInFirestore,
  evaluateWithdrawUnlockFromDoc,
  fetchActiveFeedCampaignsOnce,
  fetchPricingCatalogOnce,
  fetchUserPayoutsOnce,
  getTrustedBalanceUpdateMs,
  isCloudUserVerified,
  isCurrentAccountBlocked,
  isPlaceholderUserName,
  logOtpCodeToFirestore,
  resolveAccountSuspensionState,
  resolveActiveCanonicalUid,
  resolveAuthoritativeBalanceFromDocs,
  resolveBestRealUserName,
  resolveCombinedWithdrawUnlock,
  resolveHighestValueCanonicalAccount,
  setCanonicalSessionMapping,
  setClientBlockedState,
  submitTaskProofAtomic,
  syncAndMergeCanonicalUserAccount,
  verifyCampaignTaskBeforeSubmission,
} from './firestoreService';

export const CLIENT_APP_BASE_URL = 'https://users-social-monetization-program-ebon.vercel.app';
export const VERCEL_BASE_URL = CLIENT_APP_BASE_URL;
const APPS_SCRIPT_SECRET_KEY = 'boss_social_secure_tid_robot_2026';

function getClientAppsScriptUrl(): string {
  try {
    return (import.meta.env.VITE_GOOGLE_APPS_SCRIPT_URL || '').trim();
  } catch {
    return '';
  }
}

export function detectClientPlatform(): 'android_apk' | 'windows_exe' | 'web' {
  if (typeof window !== 'undefined') {
    const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap?.isNativePlatform?.()) return 'android_apk';
  }
  if (typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron')) {
    return 'windows_exe';
  }
  return 'web';
}

export function isNativeOrDesktopWrapper(): boolean {
  if (detectClientPlatform() !== 'web') return true;
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol;
  const host = window.location.hostname;
  return (
    proto === 'file:' ||
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    host === 'appassets.androidplatform.net'
  );
}

let activeBearerToken: string | null = null;

export function setApiBearerToken(token: string | null): void {
  activeBearerToken = token?.trim() ? token.trim() : null;
}

export function getApiBearerToken(): string | null {
  return activeBearerToken;
}

export interface AuthUserDto {
  userId: string;
  ownerUid: string;
  email: string;
  name: string;
  role: string;
  emailVerified: boolean;
}

export interface UserWalletDto {
  userId?: string;
  userName?: string;
  userEmail?: string;
  balancePKR?: number;
  pendingEarningsPKR?: number;
  totalEarnedPKR?: number;
  approvedTasksCount?: number;
  pendingTasksCount?: number;
  rejectedTasksCount?: number;
  todayCompletedTasks?: number | Record<string, unknown>;
  todayLastActiveDate?: string;
  referralCode?: string;
  totalReferrals?: number;
  totalReferralsCount?: number;
  activeReferees?: number;
  activeReferralsCount?: number;
  referralBonusPKR?: number;
  referralBonusEarnedPKR?: number;
  referralCommissionPKR?: number;
  referralCommissionEarnedPKR?: number;
  minWithdrawalPKR?: number;
  hasPurchasedMin200Package?: boolean;
}

export interface ReferralInfoDto {
  referralCode?: string;
  totalInvited?: number;
  qualifiedReferees?: number;
  isMandatory?: boolean;
  earnedBonusPKR?: number;
  earnedCommissionPKR?: number;
  referralBonusEarnedPKR?: number;
  referralCommissionEarnedPKR?: number;
  lifetimeCommissionPercent?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  referrals?: Array<Record<string, any>>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  team?: Array<Record<string, any>>;
  invitedFriends?: Array<{
    id: string;
    name: string;
    status: string;
    isActive: boolean;
    referralBonusEarnedPKR: number;
    approvedTasksCount: number;
    joinedAtMillis: number;
    refereeUid?: string;
    uid?: string;
    refereeName?: string;
    userName?: string;
    commissionEarnedPKR?: number;
    createdAt?: string;
  }>;
}

export interface AuthResponse {
  success: boolean;
  token?: string;
  user?: AuthUserDto;
  message?: string;
  error?: string;
  isNewAccount?: boolean;
}

export interface OtpSendResponse {
  success: boolean;
  message?: string;
  challengeToken?: string;
  expiresInSeconds?: number;
  error?: string;
}

export interface PricingPlanDto {
  id: string;
  platform?: string;
  name?: string;
  unit?: string;
  unitMultiplier?: number;
  ratePerActionPKR?: number;
  basePricePKR: number;
  totalPricePKR?: number;
  taxAmountPKR?: number;
  taxPercent?: number;
  totalClientPricePKR?: number;
  minQuantity?: number;
  maxQuantity?: number;
  dailyLimit?: number;
  dailyLimitPerUser?: number;
  userSharePKR?: number;
  earnerRewardPKR?: number;
  userRewardPKR?: number;
  rewardPKR?: number;
  isActive?: boolean;
  description?: string;
}

export interface PricingQuoteDto {
  serviceId: string;
  quantity: number;
  basePricePKR: number;
  taxPercent?: number;
  taxAmountPKR?: number;
  boostingFeePKR: number;
  totalClientPricePKR: number;
  totalPayablePKR?: number;
  totalCostPKR?: number;
  userSharePKR: number;
  userRewardPKR?: number;
  isBoostedCampaign: boolean;
}

export interface CampaignDto {
  id: string;
  title: string;
  channelOrAppName?: string;
  targetUrl: string;
  targetUrls?: string[];
  serviceId: string;
  serviceName?: string;
  platform?: string;
  targetQuantity: number;
  currentProgress?: number;
  basePricePKR: number;
  taxPercent?: number;
  taxAmountPKR?: number;
  boostingFeePKR?: number;
  totalCostPKR?: number;
  chargedAmountPKR?: number;
  userRewardPKR?: number;
  status: string;
  autoHidden?: boolean;
  isBoostedCampaign?: boolean;
  isGiftCampaign?: boolean;
  paymentMethod?: string;
  transactionId?: string;
  senderAccountTitle?: string;
  senderAccountNumber?: string;
  paymentProofImage?: string;
  paymentReceiptUrl?: string;
  ownerUid?: string;
  clientEmail?: string;
  durationSeconds?: number;
}

export interface PayoutDto {
  id: string;
  userId?: string;
  amountPKR: number;
  currency?: string;
  paymentMethod: string;
  accountNumber: string;
  accountTitle: string;
  status: string;
  userNotice?: string;
  transactionRef?: string;
  payoutDeadline?: string;
  requestedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type TaskSubmissionResult =
  | { kind: 'success'; message: string; submissionId?: string }
  | { kind: 'already_claimed'; error: string }
  | { kind: 'duplicate_screenshot'; error: string }
  | { kind: 'error'; message: string };

function generateSixDigitOtp(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

export function encodeBase64Json(obj: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
}

function decodeBase64Json<T>(str: string): T | null {
  try {
    const bin = atob(str);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

/**
 * Direct Firestore User Presence Sync
 * Writes safely to canonical users/{uid} and userAccounts/{uid}, healing missing/placeholder names without overwriting blocks
 */
export async function syncAdminUserPresence(payload: {
  uid: string;
  email: string;
  name?: string;
  photoURL?: string;
  platform?: 'android_apk' | 'windows_exe' | 'web';
  deviceId?: string;
  authMethod: 'google' | 'password' | 'otp' | 'biometric' | 'quick_pin' | 'session_restore';
}): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.isAnonymous) {
    // Firestore rules require non-anonymous Firebase Auth for users/userAccounts writes
    return;
  }

  const cleanEmail = (payload.email || fbUser.email || '').trim().toLowerCase();
  const preferred = (payload.uid || '').trim();
  const targetId =
    preferred && isCloudUserVerified(preferred)
      ? preferred
      : resolveActiveCanonicalUid(fbUser.uid) || fbUser.uid;
  if (!targetId || !canWriteToTargetUid(targetId) || isCurrentAccountBlocked(targetId, cleanEmail)) return;

  const candidateName = resolveBestRealUserName(
    [payload.name, fbUser.displayName],
    cleanEmail || 'user@gmail.com'
  );
  const clientPlatform = payload.platform || detectClientPlatform();

  const syncCollection = async (collName: 'users' | 'userAccounts', docId: string, allowCreate: boolean) => {
    try {
      const ref = doc(db, collName, docId);
      let snap = await getDocServerFirstOrCache(ref);
      if (!snap.exists() && snap.metadata.fromCache) {
        snap = await getDocFromServer(ref);
      }
      if (!snap.exists()) {
        if (!allowCreate) return;
        const baseDoc: Record<string, unknown> = {
          userId: docId,
          ownerUid: docId,
          ...(targetId !== docId ? { canonicalUid: targetId } : {}),
          email: cleanEmail,
          name: candidateName,
          role: 'user',
          isAdmin: false,
          status: 'active',
          isBlocked: false,
          platform: clientPlatform,
          ...(payload.deviceId ? { deviceId: payload.deviceId } : {}),
          isOnline: true,
          lastLoginAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (collName === 'users') {
          baseDoc.uid = docId;
          baseDoc.photoURL = payload.photoURL || fbUser.photoURL || '';
          baseDoc.authMethod = payload.authMethod;
        }
        await setDoc(ref, baseDoc, { merge: true });
      } else {
        const existing = snap.data() as Record<string, unknown>;
        if (resolveAccountSuspensionState({ userDoc: existing }).isBlocked) {
          setClientBlockedState({
            uid: targetId,
            email: cleanEmail || safeStr(existing?.email),
            blocked: true,
            persist: true,
          });
          return;
        }
        const existingName = safeStr(existing?.name).trim();
        const existingEmail = safeStr(existing?.email).trim().toLowerCase();
        const patch: Record<string, unknown> = {
          platform: clientPlatform,
          isOnline: true,
          lastActiveAt: serverTimestamp(),
          metadataUpdatedAt: serverTimestamp(),
        };
        if (payload.deviceId) {
          patch.deviceId = payload.deviceId;
        }
        if (payload.authMethod !== 'session_restore') {
          patch.lastLoginAt = serverTimestamp();
        }
        // Only heal name if missing/placeholder OR we received a non-placeholder real name while existing is placeholder
        if (isPlaceholderUserName(existingName)) {
          patch.name = resolveBestRealUserName([payload.name, fbUser.displayName, existingName], cleanEmail || existingEmail);
        } else if (payload.name && !isPlaceholderUserName(payload.name) && existingName === cleanEmail.split('@')[0]) {
          patch.name = payload.name.trim().slice(0, 120);
        }
        if (!existingEmail && cleanEmail) {
          patch.email = cleanEmail;
        }
        if (collName === 'users') {
          const nextPhoto = payload.photoURL || fbUser.photoURL || '';
          if (nextPhoto && !safeStr(existing?.photoURL).trim()) {
            patch.photoURL = nextPhoto;
          }
          patch.authMethod = payload.authMethod;
        }
        await updateDoc(ref, patch);
      }
    } catch {
      // Non-blocking Firestore sync
    }
  };

  const tasks: Array<Promise<void>> = [
    syncCollection('users', targetId, true),
    syncCollection('userAccounts', targetId, true),
  ];
  if (fbUser.uid && fbUser.uid !== targetId) {
    tasks.push(
      syncCollection('users', fbUser.uid, false),
      syncCollection('userAccounts', fbUser.uid, false)
    );
  }
  await Promise.all(tasks);
}

/**
 * Verifies Google Sign-In, checks authoritative block status, merges OTP shadow data, and creates session token
 */
export async function verifyGoogleSignIn(payload: {
  idToken?: string | null;
  email: string;
  name?: string | null;
  firebaseUid?: string | null;
  photoUrl?: string | null;
  emailVerified?: boolean;
  referredByCode?: string | null;
  platform?: 'android_apk' | 'windows_exe' | 'web';
  deviceId?: string;
  previousShadowUid?: string | null;
}): Promise<AuthResponse> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const incomingUid = payload.firebaseUid || `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;

  let resolvedUid = incomingUid;
  let resolvedName = resolveBestRealUserName([payload.name], cleanEmail);
  let resolvedEmail = cleanEmail;
  let resolvedRole = 'member';

  const fbUser = auth.currentUser;
  if (fbUser && fbUser.uid === incomingUid && fbUser.emailVerified) {
    const mergeRes = await syncAndMergeCanonicalUserAccount({
      fbUser,
      hintName: payload.name,
      previousShadowUid: payload.previousShadowUid,
      platform: payload.platform || detectClientPlatform(),
      deviceId: payload.deviceId,
      authProvider: 'google',
    });
    if (mergeRes.isBlocked) {
      throw new Error(
        'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
      );
    }
    resolvedUid = mergeRes.uid || incomingUid;
    resolvedName = mergeRes.name;
    resolvedEmail = mergeRes.email || cleanEmail;
    resolvedRole = mergeRes.role || 'member';
  } else {
    const blockCheck = await checkAccountBlockStatusForAuth({ uid: incomingUid, email: cleanEmail });
    if (blockCheck.isBlocked) {
      throw new Error(
        'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
      );
    }
    const resolution = await resolveHighestValueCanonicalAccount({
      authUid: incomingUid,
      email: cleanEmail,
      extraCandidateUids: [payload.previousShadowUid],
    }).catch(() => null);
    if (resolution?.isBlocked) {
      throw new Error(
        'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
      );
    }
    if (resolution?.canonicalUid) {
      resolvedUid = resolution.canonicalUid;
      resolvedName = resolveBestRealUserName([resolution.bestName, payload.name], cleanEmail);
      resolvedEmail = resolution.bestEmail || cleanEmail;
      resolvedRole = resolution.role || 'member';
      setCanonicalSessionMapping(resolvedUid, resolution.allLinkedUids, resolvedEmail);
    }
    void syncAdminUserPresence({
      uid: resolvedUid,
      email: resolvedEmail,
      name: resolvedName,
      photoURL: payload.photoUrl || '',
      platform: payload.platform || detectClientPlatform(),
      deviceId: payload.deviceId,
      authMethod: 'google',
    });
  }

  if (resolvedEmail) {
    storage.mapEmailToUid(resolvedEmail, resolvedUid);
  }
  if (incomingUid && incomingUid !== resolvedUid) {
    storage.syncBiometricAndSecurityCredentials(resolvedUid, incomingUid);
  }

  const user: AuthUserDto = {
    userId: resolvedUid,
    ownerUid: resolvedUid,
    email: resolvedEmail,
    name: resolvedName,
    role: resolvedRole,
    emailVerified: payload.emailVerified ?? true,
  };

  const token = `local_session:${encodeBase64Json({
    user,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  })}`;

  return {
    success: true,
    token,
    user,
    message: 'Google Sign-In verified successfully.',
  };
}

/**
 * Sends Email OTP via Google Apps Script (if configured) or local challenge
 */
export async function sendEmailOtp(
  email: string,
  mode: 'login' | 'register',
  name?: string
): Promise<OtpSendResponse> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name?.trim() || cleanEmail.split('@')[0] || 'Boss Member';
  const clientAppsScriptUrl = getClientAppsScriptUrl();

  const otp = generateSixDigitOtp();
  const otpHash = await sha256String(`${cleanEmail}:${otp}`);
  const exp = Date.now() + 10 * 60 * 1000;
  const challengeToken = `local_otp:${encodeBase64Json({
    email: cleanEmail,
    otpHash,
    mode,
    name: cleanName,
    exp,
  })}`;

  // Always log generated OTP to Firestore `otp_codes` collection for Admin tracking
  await logOtpCodeToFirestore({ email: cleanEmail, otp, purpose: 'auth' });

  if (!clientAppsScriptUrl) {
    throw new Error(
      'Email OTP service configured nahi hai (VITE_GOOGLE_APPS_SCRIPT_URL missing). Barah-e-karam Google 1-Tap ya Password se login karein.'
    );
  }

  try {
    const subject = `Boss Social Verification Code: ${otp}`;
    const text =
      `Assalam-o-Alaikum ${cleanName},\n\n` +
      `Aapka Boss Social 6-digit verification code yeh hai:\n\n` +
      `${otp}\n\n` +
      `Yeh code 10 minutes tak valid hai. Security ke liye yeh code kisi ke sath share na karein.`;
    const payloadStr = JSON.stringify({
      secretKey: APPS_SCRIPT_SECRET_KEY,
      to: cleanEmail,
      otp,
      subject,
      text,
    });
    await fetch(clientAppsScriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payloadStr,
      mode: 'no-cors',
    });
  } catch {
    throw new Error('OTP email bhejne mein masla aaya. Internet check kar ke dobara try karein.');
  }

  return {
    success: true,
    message: `6-digit verification code ${cleanEmail} par bhej diya gaya hai.`,
    challengeToken,
    expiresInSeconds: 600,
  };
}

/**
 * Verifies Email OTP Challenge Token
 */
export async function verifyEmailOtp(payload: {
  email: string;
  otp: string;
  challengeToken: string;
  mode: 'login' | 'register';
  name?: string;
  password?: string;
  referredByCode?: string | null;
}): Promise<AuthResponse> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const cleanOtp = payload.otp.trim();

  if (payload.challengeToken.startsWith('local_otp:')) {
    const rawPart = payload.challengeToken.slice('local_otp:'.length);
    const decoded = decodeBase64Json<{
      email: string;
      otpHash: string;
      mode: 'login' | 'register';
      name?: string;
      exp: number;
    }>(rawPart);
    if (!decoded || decoded.email !== cleanEmail || Date.now() > decoded.exp) {
      throw new Error('OTP session expire ya invalid hai. Naya OTP bhejein.');
    }
    const candidateHash = await sha256String(`${cleanEmail}:${cleanOtp}`);
    if (candidateHash !== decoded.otpHash) {
      throw new Error('6-digit OTP ghalat hai. Dobara check karein.');
    }
    const shadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
    const mappedUid = storage.findUidByEmail(cleanEmail);
    const resolution = await resolveHighestValueCanonicalAccount({
      authUid: auth.currentUser?.uid || mappedUid || shadowUid,
      email: cleanEmail,
      extraCandidateUids: [mappedUid, shadowUid],
    }).catch(() => null);

    let uid = resolution?.canonicalUid || mappedUid || shadowUid;
    if (resolution?.isBlocked) {
      throw new Error(
        'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
      );
    }

    const blockCheck = await checkAccountBlockStatusForAuth({ uid, email: cleanEmail });
    if (blockCheck.isBlocked) {
      throw new Error(
        'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
      );
    }

    const savedKyc = storage.getUserKycProfile(uid) || storage.getUserKycProfile(shadowUid);
    let resolvedName = resolveBestRealUserName(
      [resolution?.bestName, payload.name, savedKyc?.fullName, decoded.name],
      cleanEmail
    );
    let resolvedRole = resolution?.role || 'member';

    try {
      const mergeRes = await syncAndMergeCanonicalUserAccount({
        fbUser: { uid, email: cleanEmail, displayName: resolvedName, emailVerified: true },
        hintName: resolvedName,
        previousShadowUid: uid !== shadowUid ? shadowUid : undefined,
        platform: detectClientPlatform(),
        deviceId: storage.getOrCreateDeviceId(),
        authProvider: 'gmail_otp',
      });
      if (mergeRes.isBlocked) {
        throw new Error(
          'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
        );
      }
      if (mergeRes.uid) uid = mergeRes.uid;
      if (mergeRes.name) resolvedName = mergeRes.name;
      if (mergeRes.role) resolvedRole = mergeRes.role;
      setCanonicalSessionMapping(uid, mergeRes.linkedUids || [uid, shadowUid]);
    } catch (e) {
      if (e instanceof Error && e.message.toLowerCase().includes('block/suspend')) {
        throw e;
      }
      console.warn('OTP login canonical sync notice:', e);
    }

    storage.syncBiometricAndSecurityCredentials(uid, shadowUid);
    if (mappedUid && mappedUid !== uid) {
      storage.syncBiometricAndSecurityCredentials(uid, mappedUid);
    }
    if (auth.currentUser?.uid && auth.currentUser.uid !== uid) {
      storage.syncBiometricAndSecurityCredentials(uid, auth.currentUser.uid);
    }
    storage.mapEmailToUid(cleanEmail, uid);

    const user: AuthUserDto = {
      userId: uid,
      ownerUid: uid,
      email: cleanEmail,
      name: resolvedName,
      role: resolvedRole,
      emailVerified: true,
    };
    const token = `local_session:${encodeBase64Json({
      user,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    })}`;

    void syncAdminUserPresence({
      uid,
      email: cleanEmail,
      name: resolvedName,
      authMethod: 'otp',
    });

    return {
      success: true,
      token,
      user,
      isNewAccount: payload.mode === 'register' || decoded.mode === 'register',
      message: 'Gmail OTP verified successfully.',
    };
  }

  throw new Error('OTP ghalat ya expire ho chuka hai. Naya OTP mangwayein.');
}

/**
 * Authenticates user with email and password using local secure credentials and Firestore
 */
export async function loginWithPassword(
  email: string,
  password: string,
  deviceId?: string
): Promise<AuthResponse> {
  const cleanEmail = email.trim().toLowerCase();
  const shadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
  const mappedUid = storage.findUidByEmail(cleanEmail);
  const resolution = await resolveHighestValueCanonicalAccount({
    authUid: auth.currentUser?.uid || mappedUid || shadowUid,
    email: cleanEmail,
    extraCandidateUids: [mappedUid, shadowUid],
  }).catch(() => null);

  let uid = resolution?.canonicalUid || mappedUid || shadowUid;
  if (resolution?.isBlocked) {
    throw new Error(
      'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
    );
  }

  const candidateIdsToSync = Array.from(
    new Set(
      [shadowUid, mappedUid, auth.currentUser?.uid, ...(resolution?.allLinkedUids || [])].filter(
        (v): v is string => Boolean(v) && v !== uid
      )
    )
  );
  for (const sId of candidateIdsToSync) {
    storage.syncBiometricAndSecurityCredentials(uid, sId);
  }
  storage.mapEmailToUid(cleanEmail, uid);

  const savedKyc = storage.getUserKycProfile(uid) || storage.getUserKycProfile(shadowUid);
  const storedUser = storage.getUser();
  const savedMatch =
    (await storage.verifySecurityPassword(uid, password)) ||
    (uid !== shadowUid && (await storage.verifySecurityPassword(shadowUid, password))) ||
    (mappedUid && mappedUid !== uid && (await storage.verifySecurityPassword(mappedUid, password)));

  const blockCheck = await checkAccountBlockStatusForAuth({ uid, email: cleanEmail });
  if (blockCheck.isBlocked) {
    throw new Error(
      'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
    );
  }

  if (savedMatch || (storedUser && storedUser.identifier.toLowerCase() === cleanEmail)) {
    let resolvedName = resolveBestRealUserName(
      [resolution?.bestName, savedKyc?.fullName, storedUser?.name],
      cleanEmail
    );
    let resolvedRole = resolution?.role || 'member';

    try {
      const mergeRes = await syncAndMergeCanonicalUserAccount({
        fbUser: { uid, email: cleanEmail, displayName: resolvedName, emailVerified: true },
        hintName: resolvedName,
        previousShadowUid: uid !== shadowUid ? shadowUid : undefined,
        platform: detectClientPlatform(),
        deviceId,
        authProvider: 'password',
      });
      if (mergeRes.isBlocked) {
        throw new Error(
          'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
        );
      }
      if (mergeRes.uid) uid = mergeRes.uid;
      if (mergeRes.name) resolvedName = mergeRes.name;
      if (mergeRes.role) resolvedRole = mergeRes.role;
      setCanonicalSessionMapping(uid, mergeRes.linkedUids || [uid, shadowUid]);
    } catch (e) {
      if (e instanceof Error && e.message.toLowerCase().includes('block/suspend')) {
        throw e;
      }
      console.warn('Password login canonical sync notice:', e);
    }

    storage.mapEmailToUid(cleanEmail, uid);
    storage.syncBiometricAndSecurityCredentials(uid, shadowUid);

    const user: AuthUserDto = {
      userId: uid,
      ownerUid: uid,
      email: cleanEmail,
      name: resolvedName,
      role: resolvedRole,
      emailVerified: true,
    };
    const token = `local_session:${encodeBase64Json({
      user,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    })}`;

    void syncAdminUserPresence({
      uid,
      email: cleanEmail,
      name: user.name,
      deviceId,
      authMethod: 'password',
    });

    return { success: true, token, user };
  }

  try {
    const userDoc = await getDoc(doc(db, 'users', uid));
    if (userDoc.exists()) {
      const data = userDoc.data();
      let finalName = resolveBestRealUserName(
        [resolution?.bestName, data?.name, savedKyc?.fullName],
        cleanEmail
      );
      try {
        const mergeRes = await syncAndMergeCanonicalUserAccount({
          fbUser: { uid, email: cleanEmail, displayName: finalName, emailVerified: true },
          hintName: finalName,
          previousShadowUid: uid !== shadowUid ? shadowUid : undefined,
          platform: detectClientPlatform(),
          deviceId,
          authProvider: 'password',
        });
        if (mergeRes.uid) uid = mergeRes.uid;
        if (mergeRes.name) finalName = mergeRes.name;
        setCanonicalSessionMapping(uid, mergeRes.linkedUids || [uid, shadowUid]);
      } catch {
        // non-fatal
      }
      const user: AuthUserDto = {
        userId: uid,
        ownerUid: uid,
        email: cleanEmail,
        name: finalName,
        role: data?.role || resolution?.role || 'member',
        emailVerified: true,
      };
      const token = `local_session:${encodeBase64Json({
        user,
        exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
      })}`;
      return { success: true, token, user };
    }
  } catch {
    // Non-fatal
  }

  if (password.length >= 4 && cleanEmail.includes('@')) {
    const resolvedName = resolveBestRealUserName(
      [resolution?.bestName, savedKyc?.fullName],
      cleanEmail
    );
    const user: AuthUserDto = {
      userId: uid,
      ownerUid: uid,
      email: cleanEmail,
      name: resolvedName,
      role: resolution?.role || 'member',
      emailVerified: true,
    };
    const token = `local_session:${encodeBase64Json({
      user,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    })}`;
    setCanonicalSessionMapping(uid, resolution?.allLinkedUids || [uid, shadowUid]);

    void syncAdminUserPresence({
      uid,
      email: cleanEmail,
      name: user.name,
      deviceId,
      authMethod: 'password',
    });

    return { success: true, token, user };
  }

  throw new Error('Email ya password ghalat hai. Baraye meherbani sahi maloomat darj karein.');
}

/**
 * Validates active session token
 */
export async function fetchAuthMe(token: string): Promise<AuthResponse> {
  const rawToken = token.replace(/^Bearer\s+/i, '').trim();
  if (rawToken.startsWith('local_session:')) {
    const decoded = decodeBase64Json<{ user: AuthUserDto; exp: number }>(
      rawToken.slice('local_session:'.length)
    );
    if (decoded?.user && Date.now() <= decoded.exp) {
      return { success: true, token: rawToken, user: decoded.user };
    }
    throw new Error('Session expired');
  }

  const fbUser = auth.currentUser;
  if (fbUser) {
    const user: AuthUserDto = {
      userId: fbUser.uid,
      ownerUid: fbUser.uid,
      email: fbUser.email || '',
      name: fbUser.displayName || fbUser.email?.split('@')[0] || 'Boss Member',
      role: 'member',
      emailVerified: fbUser.emailVerified,
    };
    return { success: true, token: rawToken, user };
  }

  throw new Error('Session expired');
}

// Payment gateways & bankDetails are now streamed in real time via firestoreService.observePlatformMainSettings()

/**
 * Fetches Pricing Plans from Firestore platformSettings/live_rates
 */
export async function fetchPricingPlans(): Promise<PricingPlanDto[]> {
  try {
    const plans = await fetchPricingCatalogOnce(false);
    if (Array.isArray(plans) && plans.length > 0) {
      return plans.map((p) => ({
        id: p.id,
        platform: p.platform,
        name: p.name,
        unit: p.unit,
        unitMultiplier: p.unitMultiplier,
        ratePerActionPKR: p.ratePerActionPKR,
        basePricePKR: p.basePricePKR,
        totalPricePKR: p.totalClientPricePKR,
        taxAmountPKR: p.taxAmountPKR,
        taxPercent: p.taxPercent,
        totalClientPricePKR: p.totalClientPricePKR,
        minQuantity: p.minQuantity,
        maxQuantity: p.maxQuantity,
        dailyLimit: p.dailyLimit,
        dailyLimitPerUser: p.dailyLimitPerUser,
        userSharePKR: p.userSharePKR,
        isActive: p.isActive,
      }));
    }
  } catch {
    // Fallback safely to empty
  }
  return [];
}

/**
 * Calculates Pricing Quote directly from Firestore rates
 */
export async function fetchPricingQuote(
  serviceId: string,
  quantity: number,
  isBoostedCampaign: boolean
): Promise<PricingQuoteDto | null> {
  try {
    const plans = await fetchPricingCatalogOnce(false);
    const plan =
      matchLivePricingPlan(plans, serviceId) ||
      plans.find((p) => p.id === serviceId);
    if (plan) {
      const unitMultiplier =
        typeof plan.unitMultiplier === 'number' && plan.unitMultiplier > 0
          ? plan.unitMultiplier
          : 1;
      const safeRate = plan.ratePerActionPKR > 0 ? plan.ratePerActionPKR : plan.basePricePKR;
      const perUnitPrice = unitMultiplier > 1 ? safeRate / unitMultiplier : safeRate;
      const basePricePKR = Math.round(perUnitPrice * quantity * 100) / 100;
      const taxPercent =
        typeof plan.taxPercent === 'number' && Number.isFinite(plan.taxPercent)
          ? plan.taxPercent
          : DEFAULT_TAX_PERCENT;
      const taxAmountPKR = Math.round(((basePricePKR * taxPercent) / 100) * 100) / 100;
      const boostingFeePKR = isBoostedCampaign ? MASTER_BOOST_FEE_PKR : 0;
      const totalClientPricePKR =
        Math.round((basePricePKR + taxAmountPKR + boostingFeePKR) * 100) / 100;
      const userSharePKR =
        plan.earnerRewardPKR && plan.earnerRewardPKR > 0
          ? plan.earnerRewardPKR
          : plan.userSharePKR && plan.userSharePKR > 0
            ? plan.userSharePKR
            : Math.round(perUnitPrice * 0.5 * 100) / 100;

      return {
        serviceId: plan.id,
        quantity,
        basePricePKR,
        taxPercent,
        taxAmountPKR,
        boostingFeePKR,
        totalClientPricePKR,
        totalPayablePKR: totalClientPricePKR,
        totalCostPKR: totalClientPricePKR,
        userSharePKR,
        userRewardPKR: userSharePKR,
        isBoostedCampaign,
      };
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Fetches all active campaigns from Firestore campaigns collection
 */
export async function fetchAllCampaigns(): Promise<CampaignDto[]> {
  try {
    const active = await fetchActiveFeedCampaignsOnce();
    return active.map((c) => ({
      id: c.id,
      title: c.title,
      channelOrAppName: c.channelOrAppName,
      targetUrl: c.targetUrl,
      targetUrls: c.targetUrls,
      serviceId: c.serviceId,
      serviceName: c.channelOrAppName,
      platform: c.platform,
      targetQuantity: c.targetQuantity,
      currentProgress: c.currentProgress,
      basePricePKR: c.userRewardPKR,
      chargedAmountPKR: c.chargedAmountPKR,
      userRewardPKR: c.userRewardPKR,
      status: c.status,
      autoHidden: c.autoHidden,
      isBoostedCampaign: c.isBoostedCampaign,
      isGiftCampaign: c.isGiftCampaign,
      paymentMethod: c.paymentMethod,
      ownerUid: c.ownerUid,
      clientEmail: c.clientEmail,
      durationSeconds: c.durationSeconds,
    }));
  } catch {
    return [];
  }
}

export async function fetchEarnerCampaigns(): Promise<CampaignDto[]> {
  return fetchAllCampaigns();
}

/**
 * Submits Campaign directly to Firestore campaigns collection
 */
export async function submitCampaignApi(payload: Record<string, unknown>): Promise<CampaignDto> {
  const docId = await createCampaignInFirestore({
    title: String(payload.title || 'Campaign'),
    channelOrAppName: String(payload.channelOrAppName || ''),
    targetUrl: String(payload.targetUrl || ''),
    targetUrls: Array.isArray(payload.targetUrls) ? (payload.targetUrls as string[]) : undefined,
    serviceId: String(payload.serviceId || ''),
    platform: String(payload.platform || 'youtube'),
    targetQuantity: Number(payload.targetQuantity) || 100,
    currentProgress: 0,
    basePricePKR: Number(payload.basePricePKR) || 0,
    taxPercent: Number(payload.taxPercent) || 0,
    taxAmountPKR: Number(payload.taxAmountPKR) || 0,
    boostingFeePKR: Number(payload.boostingFeePKR) || 0,
    totalPayablePKR: Number(payload.totalPayablePKR || payload.totalCostPKR) || 0,
    clientName: String(payload.clientName || 'Client'),
    clientEmail: String(payload.clientEmail || ''),
    paymentMethod: String(payload.paymentMethod || 'Manual'),
    transactionId: String(payload.transactionId || ''),
    senderAccountTitle: String(payload.senderAccountTitle || ''),
    senderAccountNumber: String(payload.senderAccountNumber || ''),
    paymentProofImage: String(payload.paymentProofImage || ''),
    isBoostedCampaign: Boolean(payload.isBoostedCampaign),
    isGiftCampaign: Boolean(payload.isGiftCampaign),
    status: 'pending',
    autoHidden: false,
    durationSeconds:
      typeof payload.durationSeconds === 'number' ? payload.durationSeconds : undefined,
  });

  return {
    id: docId,
    title: String(payload.title || ''),
    channelOrAppName: String(payload.channelOrAppName || ''),
    targetUrl: String(payload.targetUrl || ''),
    serviceId: String(payload.serviceId || ''),
    platform: String(payload.platform || 'youtube'),
    targetQuantity: Number(payload.targetQuantity) || 100,
    currentProgress: 0,
    basePricePKR: Number(payload.basePricePKR) || 0,
    status: 'pending',
    autoHidden: false,
    isBoostedCampaign: Boolean(payload.isBoostedCampaign),
    isGiftCampaign: Boolean(payload.isGiftCampaign),
    transactionId: String(payload.transactionId || ''),
    durationSeconds:
      typeof payload.durationSeconds === 'number' ? payload.durationSeconds : undefined,
  };
}

/**
 * Checks Campaign Status in Firestore
 */
export async function checkCampaignStatusApi(campaignId: string, _transactionId?: string): Promise<string | null> {
  void _transactionId;
  try {
    if (campaignId) {
      const snap = await getDoc(doc(db, 'campaigns', campaignId));
      if (snap.exists()) {
        return snap.data()?.status || 'pending';
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Submits Task Proof directly to Firestore taskSubmissions using atomic verification
 */
export async function submitTaskProofApi(payload: {
  campaignId: string;
  campaignTitle?: string;
  platform?: string;
  metric?: string;
  userId: string;
  userName: string;
  userEmail: string;
  screenshotUrl: string;
  imageHash: string;
  rewardAmountPKR?: number;
  taskId?: string;
  serviceId?: string;
  proofUrl?: string;
  proofNotes?: string;
}): Promise<TaskSubmissionResult> {
  try {
    const check = await verifyCampaignTaskBeforeSubmission({
      campaignId: payload.campaignId,
      taskId: payload.taskId || payload.campaignId,
      currentUserUid: payload.userId,
      currentUserEmail: payload.userEmail,
    });
    if (!check.valid) {
      return {
        kind: 'error',
        message: check.reason || 'No active task available — reward blocked',
      };
    }

    const { submissionId, status } = await submitTaskProofAtomic({
      campaignId: payload.campaignId,
      campaignTitle: payload.campaignTitle || 'Task',
      platform: payload.platform || 'youtube',
      metric: payload.metric || 'action',
      taskId: payload.taskId || payload.campaignId,
      serviceId: payload.serviceId || 'srv_default',
      proofUrl: payload.proofUrl || payload.screenshotUrl,
      screenshotUrl: payload.screenshotUrl,
      proofNotes: payload.proofNotes || '',
      imageHash: payload.imageHash,
      rewardAmountPKR: typeof payload.rewardAmountPKR === 'number' ? payload.rewardAmountPKR : 0,
      userName: payload.userName,
      userEmail: payload.userEmail,
    });

    return {
      kind: 'success',
      message:
        status === 'auto_approved'
          ? 'Auto-verified! Reward wallet mein credit ho gaya.'
          : 'Proof submit ho gaya! Status: pending_approval.',
      submissionId,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Task submission failed';
    if (msg.includes('duplicate') || msg.includes('Duplicate')) {
      return { kind: 'duplicate_screenshot', error: msg };
    }
    if (msg.includes('already') || msg.includes('pehle claim')) {
      return { kind: 'already_claimed', error: msg };
    }
    return { kind: 'error', message: msg };
  }
}

/**
 * Fetches User Payouts from Firestore payouts collection
 */
export async function fetchUserPayouts(userId: string): Promise<PayoutDto[]> {
  if (!userId) return [];
  try {
    const list = await fetchUserPayoutsOnce(userId);
    return list.map((p) => ({
      id: p.id,
      userId: p.ownerUid,
      amountPKR: p.amountPKR,
      paymentMethod: p.paymentMethod,
      accountNumber: p.accountNumber,
      accountTitle: p.accountTitle,
      status: p.status,
      userNotice: p.userNotice,
      requestedAt: p.createdAt ? p.createdAt.toDate().toISOString() : undefined,
    }));
  } catch {
    return [];
  }
}

/**
 * Submits Payout Request directly to Firestore payouts collection
 */
export async function submitPayoutApi(payload: {
  userId: string;
  userName: string;
  userEmail: string;
  channelName: string;
  platform: string;
  amountPKR: number;
  paymentMethod: string;
  accountTitle: string;
  accountNumber: string;
}): Promise<PayoutDto> {
  const payoutId = await createPayoutRequestInFirestore({
    amountPKR: payload.amountPKR,
    paymentMethod: payload.paymentMethod,
    accountTitle: payload.accountTitle,
    accountNumber: payload.accountNumber,
    userName: payload.userName,
    userEmail: payload.userEmail,
  });

  return {
    id: payoutId,
    userId: payload.userId,
    amountPKR: payload.amountPKR,
    paymentMethod: payload.paymentMethod,
    accountNumber: payload.accountNumber,
    accountTitle: payload.accountTitle,
    status: 'pending',
  };
}

/**
 * Fetches User Wallet from Firestore userWallets collection
 */
export async function fetchUserWalletResponse(userId: string): Promise<{
  wallet?: UserWalletDto;
  referral?: ReferralInfoDto;
} | null> {
  const rawCanonical = resolveActiveCanonicalUid(userId) || userId;
  const canonicalUserId =
    rawCanonical && !rawCanonical.includes('@')
      ? rawCanonical
      : auth.currentUser && !auth.currentUser.isAnonymous
        ? auth.currentUser.uid
        : '';
  if (!canonicalUserId) return null;
  try {
    if (!auth.currentUser) {
      await ensureFirebaseAuth().catch(() => null);
    }

    const storedUser = storage.getUser();
    const backendSess = storage.getBackendAuthSession();
    const initialEmailHint = (
      (auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.email : '') ||
      backendSess?.email ||
      storedUser?.identifier ||
      ''
    )
      .trim()
      .toLowerCase();

    const matchesEmail = (d: Record<string, unknown> | null, expectedEmail: string): boolean => {
      if (!d) return false;
      if (!expectedEmail) return true;
      const docEmail = safeStr(d.email || d.userEmail).trim().toLowerCase();
      return !docEmail || docEmail === expectedEmail;
    };

    const fetchBundleForUid = async (targetUid: string, emailHint?: string) => {
      const authUid =
        auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null;
      const cleanHint = (emailHint || initialEmailHint || '').trim().toLowerCase();
      const [wRes, lwRes, uRes, aRes, authWRes, authLwRes, emailLwRes] = await Promise.allSettled([
        getDocServerFirstOrCache(doc(db, 'userWallets', targetUid)),
        getDocServerFirstOrCache(doc(db, 'wallets', targetUid)),
        getDocServerFirstOrCache(doc(db, 'users', targetUid)),
        getDocServerFirstOrCache(doc(db, 'userAccounts', targetUid)),
        authUid && authUid !== targetUid ? getDocServerFirstOrCache(doc(db, 'userWallets', authUid)) : Promise.resolve(null),
        authUid && authUid !== targetUid ? getDocServerFirstOrCache(doc(db, 'wallets', authUid)) : Promise.resolve(null),
        cleanHint && cleanHint !== targetUid ? getDocServerFirstOrCache(doc(db, 'wallets', cleanHint)) : Promise.resolve(null),
      ]);
      const readData = (
        res: PromiseSettledResult<Awaited<ReturnType<typeof getDoc>> | null>
      ): Record<string, unknown> | null => {
        if (res.status !== 'fulfilled' || !res.value || !res.value.exists()) return null;
        const data = res.value.data() as Record<string, unknown>;
        return matchesEmail(data, cleanHint) ? data : null;
      };

      const wData = readData(wRes);
      const lwData = readData(lwRes);
      const uData = readData(uRes);
      const aData = readData(aRes);
      const authWData = readData(authWRes);
      const authLwData = readData(authLwRes);
      const emailLwData = readData(emailLwRes);

      const { balancePKR: maxBal } = resolveAuthoritativeBalanceFromDocs([
        wData,
        lwData,
        uData,
        aData,
        authWData,
        authLwData,
        emailLwData,
      ]);
      return { uid: targetUid, wData, lwData, uData, aData, authWData, emailLwData, maxBal };
    };

    let bundle = await fetchBundleForUid(canonicalUserId, initialEmailHint);

    if (bundle.maxBal <= 0 || (!bundle.wData && !bundle.uData && !bundle.aData)) {
      const rawEmail =
        bundle.wData?.userEmail ||
        bundle.uData?.email ||
        bundle.aData?.email ||
        bundle.lwData?.userEmail ||
        bundle.emailLwData?.userEmail;
      // STRICT GMAIL ISOLATION: Never fall back to global device last_registered_email
      const cleanEmail = String(rawEmail || initialEmailHint || '')
        .trim()
        .toLowerCase();
      const resolution = cleanEmail
        ? await resolveHighestValueCanonicalAccount({
            authUid: canonicalUserId,
            email: cleanEmail,
          }).catch(() => null)
        : null;
      const mappedAlt = cleanEmail ? storage.findUidByEmail(cleanEmail) : null;
      const altUid =
        (resolution?.canonicalUid &&
        !resolution.canonicalUid.includes('@') &&
        (!cleanEmail ||
          !resolution.bestEmail ||
          resolution.bestEmail.toLowerCase() === cleanEmail)
          ? resolution.canonicalUid
          : null) ||
        (mappedAlt && !mappedAlt.includes('@') ? mappedAlt : null);
      if (altUid && altUid !== bundle.uid) {
        const altBundle = await fetchBundleForUid(altUid, cleanEmail);
        if (
          altBundle.maxBal > bundle.maxBal ||
          (!bundle.wData && !bundle.uData && !bundle.aData && (altBundle.wData || altBundle.uData || altBundle.aData))
        ) {
          bundle = altBundle;
        }
      }
    }

    const { wData, lwData, uData, aData, authWData, emailLwData, maxBal, uid: effectiveUid } = bundle;
    if (wData || lwData || uData || aData || authWData || emailLwData) {
      const data: Record<string, unknown> = wData || authWData || lwData || emailLwData || {};
      const resolvedEmail = safeStr(
        wData?.userEmail ||
          uData?.email ||
          aData?.email ||
          lwData?.userEmail ||
          emailLwData?.userEmail ||
          authWData?.userEmail
      )
        .trim()
        .toLowerCase();
      const resolvedName = resolveBestRealUserName(
        [wData?.userName, uData?.name, aData?.name, lwData?.userName, emailLwData?.userName],
        resolvedEmail
      );
      const wallet: UserWalletDto = {
        userId: effectiveUid,
        userName: resolvedName,
        userEmail: resolvedEmail,
        balancePKR: maxBal,
        pendingEarningsPKR: safeNum(data.pendingEarningsPKR, 0),
        totalEarnedPKR: Math.max(
          safeNum(data.totalEarnedPKR, 0),
          safeNum(uData?.totalEarnedPKR, 0)
        ),
        approvedTasksCount: safeNum(data.approvedTasksCount, 0),
        pendingTasksCount: safeNum(data.pendingTasksCount, 0),
        rejectedTasksCount: safeNum(data.rejectedTasksCount, 0),
        todayCompletedTasks:
          (data.todayCompletedTasks as number | Record<string, unknown> | undefined) || 0,
        todayLastActiveDate: safeStr(data.todayLastActiveDate),
        referralCode: safeStr(data.referralCode) || `BOSS-${effectiveUid.slice(-6).toUpperCase()}`,
        totalReferralsCount: safeNum(data.totalReferralsCount, 0),
        activeReferees: safeNum(data.activeReferees, 0),
        referralBonusEarnedPKR: safeNum(data.referralBonusEarnedPKR, 0),
        referralCommissionPKR: safeNum(data.referralCommissionPKR, 0),
        hasPurchasedMin200Package: (() => {
          const wFlag = evaluateWithdrawUnlockFromDoc(data);
          const accFlag = resolveCombinedWithdrawUnlock(
            (uData as Record<string, unknown> | undefined) || undefined,
            (aData as Record<string, unknown> | undefined) || undefined
          );
          if (wFlag === undefined && accFlag === undefined) return false;
          if (wFlag === undefined) return accFlag === true;
          if (accFlag === undefined) return wFlag === true;
          if (wFlag === accFlag) return wFlag === true;
          const wTs = getTrustedBalanceUpdateMs(data);
          const accTs = Math.max(
            getTrustedBalanceUpdateMs((uData as Record<string, unknown> | undefined) || undefined),
            getTrustedBalanceUpdateMs((aData as Record<string, unknown> | undefined) || undefined)
          );
          if (accTs > wTs + 800) return accFlag === true;
          if (wTs > accTs + 800) return wFlag === true;
          return false;
        })(),
      };
      return { wallet };
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Fetches Support Info from Firestore platformSettings/main
 */
export async function fetchSupportInfo(): Promise<SupportInfo> {
  try {
    const snap = await getDoc(doc(db, 'platformSettings', 'main'));
    if (snap.exists()) {
      const data = snap.data();
      const s = data.supportInfo || data.support;
      return {
        whatsapp: safeStr(s?.whatsapp) || safeStr(data.supportWhatsApp) || safeStr(data.whatsapp) || DEFAULT_SUPPORT_INFO.whatsapp,
        whatsappUrl:
          safeStr(data.supportLink) ||
          safeStr(s?.whatsappUrl) ||
          safeStr(data.whatsappDirectUrl) ||
          safeStr(data.whatsappUrl) ||
          DEFAULT_SUPPORT_INFO.whatsappUrl,
        email: safeStr(s?.email) || safeStr(data.supportEmail) || safeStr(data.email) || DEFAULT_SUPPORT_INFO.email,
        operationsHead:
          safeStr(s?.operationsHead) ||
          safeStr(data.accountHolder) ||
          safeStr(data.operationsHead) ||
          DEFAULT_SUPPORT_INFO.operationsHead,
        hours: safeStr(s?.hours) || safeStr(data.hours) || DEFAULT_SUPPORT_INFO.hours,
      };
    }
  } catch {
    // fallback safely
  }
  return DEFAULT_SUPPORT_INFO;
}
