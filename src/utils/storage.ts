import {
  AuthType,
  BackendAuthSession,
  KycProfile,
  UserProfile,
} from '../types/models';
import { safeNum, safeStr, sha256String } from './crypto';

const PREFIX = 'boss_social_v2_';

function readItem(key: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, value);
  } catch {
    // ignore quota errors
  }
}

function removeItem(key: string): void {
  try {
    window.localStorage.removeItem(PREFIX + key);
  } catch {
    // ignore
  }
}

export function getOrCreateDeviceId(): string {
  const existing = readItem('device_id');
  if (existing && existing.length >= 8) return existing;
  const generated = `web_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  writeItem('device_id', generated);
  return generated;
}

export function saveUser(user: UserProfile): void {
  writeItem('is_logged_in', '1');
  writeItem('user_profile', JSON.stringify(user));
}

export function getUser(): UserProfile | null {
  if (readItem('is_logged_in') !== '1') return null;
  const raw = readItem('user_profile');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<UserProfile>;
    const uid = safeStr(parsed.userId);
    if (!uid) return null;
    return {
      userId: uid,
      name: safeStr(parsed.name, 'User'),
      identifier: safeStr(parsed.identifier, ''),
      authType: (safeStr(parsed.authType) as AuthType) || AuthType.GUEST,
      joinedTimestampMillis: safeNum(parsed.joinedTimestampMillis, Date.now()),
      referralCode: safeStr(parsed.referralCode, 'BOSS-EARN2026'),
      isPhoneVerified: Boolean(parsed.isPhoneVerified),
      isGoogleVerified: Boolean(parsed.isGoogleVerified),
    };
  } catch {
    return null;
  }
}

export function clearUser(): void {
  removeItem('is_logged_in');
  removeItem('user_profile');
}

export function saveBackendAuthSession(session: BackendAuthSession): void {
  const cleanEmail = session.email.trim().toLowerCase();
  const uid = session.ownerUid || session.userId;
  writeItem('backend_auth_active', '1');
  writeItem('backend_auth_session', JSON.stringify({ ...session, email: cleanEmail, ownerUid: uid }));
  if (uid && session.token) {
    writeItem(`backend_token_uid_${uid}`, session.token);
  }
  if (cleanEmail && uid) {
    writeItem(`email_uid_map_${cleanEmail}`, uid);
    writeItem('last_registered_email', cleanEmail);
  }
}

export function getBackendAuthSession(): BackendAuthSession | null {
  if (readItem('backend_auth_active') !== '1') return null;
  const raw = readItem('backend_auth_session');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as BackendAuthSession;
    const token = safeStr(parsed.token);
    const userId = safeStr(parsed.userId);
    if (!token || !userId) return null;
    return {
      token,
      userId,
      ownerUid: safeStr(parsed.ownerUid, userId),
      email: safeStr(parsed.email),
      name: safeStr(parsed.name, 'Boss Member'),
      role: safeStr(parsed.role, 'member'),
      emailVerified: Boolean(parsed.emailVerified),
    };
  } catch {
    return null;
  }
}

export function getSavedTokenForUid(uid: string): string | null {
  if (!uid) return null;
  return readItem(`backend_token_uid_${uid}`);
}

export function clearBackendAuthSession(clearSavedUidToken = false): void {
  const current = getBackendAuthSession();
  removeItem('backend_auth_active');
  removeItem('backend_auth_session');
  if (clearSavedUidToken && current?.ownerUid) {
    removeItem(`backend_token_uid_${current.ownerUid}`);
  }
}

export async function saveSecurityPassword(uid: string, rawPassword: string): Promise<void> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const hashHex = await sha256String(`${saltHex}:${uid}:${rawPassword}`);
  writeItem(`sec_pwd_salt_${uid}`, saltHex);
  writeItem(`sec_pwd_hash_${uid}`, hashHex);
}

export function clearSecurityPassword(uid: string): void {
  removeItem(`sec_pwd_salt_${uid}`);
  removeItem(`sec_pwd_hash_${uid}`);
}

export function hasSecurityPassword(uid: string): boolean {
  return Boolean(readItem(`sec_pwd_hash_${uid}`));
}

export async function verifySecurityPassword(uid: string, inputPassword: string): Promise<boolean> {
  const saltHex = readItem(`sec_pwd_salt_${uid}`);
  const storedHash = readItem(`sec_pwd_hash_${uid}`);
  if (!saltHex || !storedHash) return false;
  const candidateHash = await sha256String(`${saltHex}:${uid}:${inputPassword}`);
  return candidateHash === storedHash;
}

export function setFingerprintEnabled(uid: string, enabled: boolean): void {
  writeItem(`sec_fp_enabled_${uid}`, enabled ? '1' : '0');
}

export function isFingerprintEnabled(uid: string): boolean {
  return readItem(`sec_fp_enabled_${uid}`) === '1';
}

export function isQuickLockConfigured(uid: string): boolean {
  return hasSecurityPassword(uid) || isFingerprintEnabled(uid);
}

export function markSecurityPromptShown(uid: string): void {
  writeItem(`sec_prompt_shown_${uid}`, '1');
}

export function hasShownSecurityPrompt(uid: string): boolean {
  return readItem(`sec_prompt_shown_${uid}`) === '1';
}

export function mapEmailToUid(email: string, uid: string): void {
  const clean = email.trim().toLowerCase();
  if (!clean || !uid) return;
  writeItem(`email_uid_map_${clean}`, uid);
  writeItem('last_registered_email', clean);
}

export function findUidByEmail(email: string): string | null {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  return readItem(`email_uid_map_${clean}`);
}

export function getLastRegisteredEmail(): string {
  return readItem('last_registered_email') || '';
}

export function saveUserKycProfile(uid: string, profile: KycProfile): void {
  const normalizedEmail = profile.email.trim().toLowerCase();
  writeItem(
    `kyc_profile_${uid}`,
    JSON.stringify({
      fullName: profile.fullName.trim(),
      address: profile.address.trim(),
      phoneNumber: profile.phoneNumber.trim(),
      cnic: profile.cnic.trim(),
      email: normalizedEmail,
    })
  );
  if (normalizedEmail) {
    writeItem(`email_uid_map_${normalizedEmail}`, uid);
    writeItem('last_registered_email', normalizedEmail);
  }
}

export function getUserKycProfile(uid: string): KycProfile | null {
  const raw = readItem(`kyc_profile_${uid}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<KycProfile>;
    return {
      fullName: safeStr(parsed.fullName),
      address: safeStr(parsed.address),
      phoneNumber: safeStr(parsed.phoneNumber),
      cnic: safeStr(parsed.cnic),
      email: safeStr(parsed.email),
    };
  } catch {
    return null;
  }
}

export function normalizeReferralCode(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 40);
  return cleaned.length >= 3 ? cleaned : null;
}

export function savePendingReferralCode(code: string): string | null {
  const normalized = normalizeReferralCode(code);
  if (!normalized) return null;
  writeItem('pending_referral_code', normalized);
  return normalized;
}

export function getPendingReferralCode(): string | null {
  return normalizeReferralCode(readItem('pending_referral_code'));
}

export function clearPendingReferralCode(): void {
  removeItem('pending_referral_code');
}

export function captureReferralCodeFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const rawRef = params.get('ref') || params.get('referral') || params.get('referralCode');
    if (rawRef) {
      return savePendingReferralCode(rawRef);
    }
  } catch {
    // ignore URL parse issues
  }
  return getPendingReferralCode();
}
