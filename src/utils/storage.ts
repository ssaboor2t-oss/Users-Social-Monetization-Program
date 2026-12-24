import { Capacitor } from '@capacitor/core';
import { BiometricAuth, BiometryErrorType } from '@aparajita/capacitor-biometric-auth';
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

export function clearCachedAdminRoleSession(): void {
  const current = getBackendAuthSession();
  if (!current) return;
  const normRole = (current.role || '').trim().toLowerCase();
  if (normRole && normRole !== 'user' && normRole !== 'member') {
    writeItem(
      'backend_auth_session',
      JSON.stringify({ ...current, role: 'user' })
    );
  }
}

export function setLastSessionLoginMs(ms: number = Date.now()): void {
  const safeMs = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : Date.now();
  writeItem('last_session_login_ms', String(safeMs));
}

export function getLastSessionLoginMs(): number {
  const raw = readItem('last_session_login_ms');
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function clearLastSessionLoginMs(): void {
  removeItem('last_session_login_ms');
}

export function clearAllClientSessionCaches(options?: { preserveBlockedLock?: boolean }): void {
  clearBackendAuthSession(true);
  clearUser();
  clearLastSavedGoogleAccount();
  clearLastSessionLoginMs();
  removeItem('last_registered_email');
  if (typeof window !== 'undefined') {
    try {
      const lsToDelete: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (!k) continue;
        if (options?.preserveBlockedLock && k === 'boss_account_blocked_lock_v1') continue;
        if (
          k.startsWith(PREFIX + 'email_uid_map_') ||
          k.startsWith(PREFIX + 'backend_token_uid_') ||
          k === 'boss_social_canonical_session_v1' ||
          k === 'boss_social_canonical_session_map_v1' ||
          k === 'boss_social_synced_canon_v1'
        ) {
          lsToDelete.push(k);
        }
      }
      lsToDelete.forEach((k) => window.localStorage.removeItem(k));
    } catch {
      // ignore storage errors
    }
    try {
      window.sessionStorage.clear();
    } catch {
      // ignore storage errors
    }
  }
}

export function syncBiometricAndSecurityCredentials(sourceUid: string, targetUid: string): void {
  if (!sourceUid || !targetUid || sourceUid === targetUid) return;

  // 1. Quick PIN
  const pinHash = readItem(`sec_pin_hash_${sourceUid}`) || readItem(`sec_pin_hash_${targetUid}`);
  const pinSalt = readItem(`sec_pin_salt_${sourceUid}`) || readItem(`sec_pin_salt_${targetUid}`);
  const pinDev = readItem(`sec_pin_dev_${sourceUid}`) || readItem(`sec_pin_dev_${targetUid}`);
  if (pinHash && pinSalt) {
    writeItem(`sec_pin_hash_${sourceUid}`, pinHash);
    writeItem(`sec_pin_salt_${sourceUid}`, pinSalt);
    if (pinDev) writeItem(`sec_pin_dev_${sourceUid}`, pinDev);
    writeItem(`sec_pin_hash_${targetUid}`, pinHash);
    writeItem(`sec_pin_salt_${targetUid}`, pinSalt);
    if (pinDev) writeItem(`sec_pin_dev_${targetUid}`, pinDev);
  }

  // 2. Fingerprint & Biometric
  const fpEnabled =
    readItem(`sec_fp_enabled_${sourceUid}`) === '1' || readItem(`sec_fp_enabled_${targetUid}`) === '1';
  if (fpEnabled) {
    writeItem(`sec_fp_enabled_${sourceUid}`, '1');
    writeItem(`sec_fp_enabled_${targetUid}`, '1');
  }
  const nativeBio =
    readItem(`native_bio_enrolled_${sourceUid}`) === '1' ||
    readItem(`native_bio_enrolled_${targetUid}`) === '1';
  if (nativeBio) {
    writeItem(`native_bio_enrolled_${sourceUid}`, '1');
    writeItem(`native_bio_enrolled_${targetUid}`, '1');
  }
  const webAuthn = readItem(`webauthn_cred_${sourceUid}`) || readItem(`webauthn_cred_${targetUid}`);
  if (webAuthn) {
    writeItem(`webauthn_cred_${sourceUid}`, webAuthn);
    writeItem(`webauthn_cred_${targetUid}`, webAuthn);
  }

  // 3. Security Password
  const pwdHash = readItem(`sec_pwd_hash_${sourceUid}`) || readItem(`sec_pwd_hash_${targetUid}`);
  const pwdSalt = readItem(`sec_pwd_salt_${sourceUid}`) || readItem(`sec_pwd_salt_${targetUid}`);
  if (pwdHash && pwdSalt) {
    writeItem(`sec_pwd_hash_${sourceUid}`, pwdHash);
    writeItem(`sec_pwd_salt_${sourceUid}`, pwdSalt);
    writeItem(`sec_pwd_hash_${targetUid}`, pwdHash);
    writeItem(`sec_pwd_salt_${targetUid}`, pwdSalt);
  }

  // 4. Token & KYC Profile
  const token =
    readItem(`backend_token_uid_${sourceUid}`) || readItem(`backend_token_uid_${targetUid}`);
  if (token) {
    writeItem(`backend_token_uid_${sourceUid}`, token);
    writeItem(`backend_token_uid_${targetUid}`, token);
  }
  const kyc = readItem(`kyc_profile_${sourceUid}`) || readItem(`kyc_profile_${targetUid}`);
  if (kyc) {
    writeItem(`kyc_profile_${sourceUid}`, kyc);
    writeItem(`kyc_profile_${targetUid}`, kyc);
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

  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    const altHashHex = await sha256String(`${saltHex}:${altUid}:${rawPassword}`);
    writeItem(`sec_pwd_salt_${altUid}`, saltHex);
    writeItem(`sec_pwd_hash_${altUid}`, altHashHex);
  }
}

export function clearSecurityPassword(uid: string): void {
  removeItem(`sec_pwd_salt_${uid}`);
  removeItem(`sec_pwd_hash_${uid}`);
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    removeItem(`sec_pwd_salt_${altUid}`);
    removeItem(`sec_pwd_hash_${altUid}`);
  }
}

export function hasSecurityPassword(uid: string): boolean {
  if (readItem(`sec_pwd_hash_${uid}`)) return true;
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid && readItem(`sec_pwd_hash_${altUid}`)) {
    return true;
  }
  return false;
}

export async function verifySecurityPassword(uid: string, inputPassword: string): Promise<boolean> {
  const saltHex = readItem(`sec_pwd_salt_${uid}`);
  const storedHash = readItem(`sec_pwd_hash_${uid}`);
  if (saltHex && storedHash) {
    const candidateHash = await sha256String(`${saltHex}:${uid}:${inputPassword}`);
    if (candidateHash === storedHash) return true;
  }
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    const altSalt = readItem(`sec_pwd_salt_${altUid}`);
    const altHash = readItem(`sec_pwd_hash_${altUid}`);
    if (altSalt && altHash) {
      const candidateAlt = await sha256String(`${altSalt}:${altUid}:${inputPassword}`);
      if (candidateAlt === altHash) {
        syncBiometricAndSecurityCredentials(altUid, uid);
        return true;
      }
    }
  }
  return false;
}

export function setFingerprintEnabled(uid: string, enabled: boolean): void {
  writeItem(`sec_fp_enabled_${uid}`, enabled ? '1' : '0');
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    writeItem(`sec_fp_enabled_${altUid}`, enabled ? '1' : '0');
  }
}

export function isFingerprintEnabled(uid: string): boolean {
  if (readItem(`sec_fp_enabled_${uid}`) === '1') return true;
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid && readItem(`sec_fp_enabled_${altUid}`) === '1') {
    return true;
  }
  return false;
}

export async function saveQuickPin(uid: string, pin4: string, deviceId?: string): Promise<void> {
  const cleanPin = pin4.replace(/\D/g, '').slice(0, 4);
  if (cleanPin.length !== 4 || !uid) return;
  const boundDeviceId = deviceId || getOrCreateDeviceId();
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const hashHex = await sha256String(`${saltHex}:${uid}:${boundDeviceId}:${cleanPin}`);
  writeItem(`sec_pin_salt_${uid}`, saltHex);
  writeItem(`sec_pin_hash_${uid}`, hashHex);
  writeItem(`sec_pin_dev_${uid}`, boundDeviceId);

  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    const altHashHex = await sha256String(`${saltHex}:${altUid}:${boundDeviceId}:${cleanPin}`);
    writeItem(`sec_pin_salt_${altUid}`, saltHex);
    writeItem(`sec_pin_hash_${altUid}`, altHashHex);
    writeItem(`sec_pin_dev_${altUid}`, boundDeviceId);
  }
}

export function clearQuickPin(uid: string): void {
  removeItem(`sec_pin_salt_${uid}`);
  removeItem(`sec_pin_hash_${uid}`);
  removeItem(`sec_pin_dev_${uid}`);
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    removeItem(`sec_pin_salt_${altUid}`);
    removeItem(`sec_pin_hash_${altUid}`);
    removeItem(`sec_pin_dev_${altUid}`);
  }
}

export function hasQuickPin(uid: string): boolean {
  if (readItem(`sec_pin_hash_${uid}`)) return true;
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid && readItem(`sec_pin_hash_${altUid}`)) {
    return true;
  }
  return false;
}

export async function verifyQuickPin(
  uid: string,
  inputPin: string,
  deviceId?: string
): Promise<boolean> {
  const cleanPin = inputPin.replace(/\D/g, '').slice(0, 4);
  if (cleanPin.length !== 4 || !uid) return false;
  const saltHex = readItem(`sec_pin_salt_${uid}`);
  const storedHash = readItem(`sec_pin_hash_${uid}`);
  const boundDeviceId = readItem(`sec_pin_dev_${uid}`) || deviceId || getOrCreateDeviceId();
  if (saltHex && storedHash) {
    const candidateHash = await sha256String(`${saltHex}:${uid}:${boundDeviceId}:${cleanPin}`);
    if (candidateHash === storedHash) return true;
  }
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    const altSalt = readItem(`sec_pin_salt_${altUid}`);
    const altHash = readItem(`sec_pin_hash_${altUid}`);
    const altDev = readItem(`sec_pin_dev_${altUid}`) || boundDeviceId;
    if (altSalt && altHash) {
      const candidateAlt = await sha256String(`${altSalt}:${altUid}:${altDev}:${cleanPin}`);
      if (candidateAlt === altHash) {
        syncBiometricAndSecurityCredentials(altUid, uid);
        return true;
      }
    }
  }
  return false;
}

export function isQuickLockConfigured(uid: string): boolean {
  return hasSecurityPassword(uid) || isFingerprintEnabled(uid) || hasQuickPin(uid);
}

export interface BiometricSupportStatus {
  available: boolean;
  isNativeBiometric: boolean;
  isWrapper: boolean;
  reason: string;
}

export function isNativeCapacitorApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function checkPlatformBiometricSupport(): Promise<BiometricSupportStatus> {
  if (typeof window === 'undefined') {
    return {
      available: false,
      isNativeBiometric: false,
      isWrapper: false,
      reason: 'Biometric check browser environment mein hi available hai.',
    };
  }

  // 1. Native Android / iOS Capacitor App: use @aparajita/capacitor-biometric-auth
  if (isNativeCapacitorApp()) {
    try {
      const info = await BiometricAuth.checkBiometry();
      if (info.isAvailable) {
        return {
          available: true,
          isNativeBiometric: true,
          isWrapper: true,
          reason: 'Android Fingerprint / Biometric sensor active hai!',
        };
      }
      return {
        available: false,
        isNativeBiometric: true,
        isWrapper: true,
        reason:
          info.reason ||
          'Is phone par Fingerprint / Screen Lock set nahi hai. 4-Digit Quick PIN ya Password use karein.',
      };
    } catch {
      return {
        available: false,
        isNativeBiometric: true,
        isWrapper: true,
        reason:
          'Phone biometric sensor check nahi ho saka. 4-Digit Quick PIN ya Password use karein.',
      };
    }
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isElectron = ua.includes('Electron');
  const isWebViewUa = /; wv\)/i.test(ua);
  const proto = window.location.protocol;
  const host = window.location.hostname;
  const isWrapper =
    isElectron ||
    isWebViewUa ||
    proto === 'file:' ||
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    host === 'appassets.androidplatform.net';

  if (
    typeof window.PublicKeyCredential === 'undefined' ||
    typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
  ) {
    return {
      available: false,
      isNativeBiometric: false,
      isWrapper,
      reason: isWrapper
        ? 'Desktop / WebView mein hardware WebAuthn available nahi. Apna 4-Digit Quick PIN ya Password use karein.'
        : 'Is device/browser mein hardware Fingerprint/Passkey supported nahi. 4-Digit Quick PIN ya Password use karein.',
    };
  }

  if (isElectron || proto === 'file:' || proto === 'capacitor:') {
    return {
      available: false,
      isNativeBiometric: false,
      isWrapper: true,
      reason:
        'Desktop EXE / Native wrapper mein WebAuthn blocked hai. 4-Digit Quick PIN ya Password se instant unlock karein.',
    };
  }

  try {
    const platformOk =
      await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    if (!platformOk) {
      return {
        available: false,
        isNativeBiometric: false,
        isWrapper,
        reason: isWrapper
          ? 'WebView hardware fingerprint allow nahi kar raha. 4-Digit Quick PIN ya Password se unlock karein.'
          : 'Device par platform biometric sensor active nahi hai. 4-Digit Quick PIN ya Password use karein.',
      };
    }
    return {
      available: true,
      isNativeBiometric: false,
      isWrapper,
      reason: 'Device Fingerprint / Passkey active hai.',
    };
  } catch {
    return {
      available: false,
      isNativeBiometric: false,
      isWrapper,
      reason:
        'WebView security policy ki wajah se Biometric prompt blocked hai. 4-Digit Quick PIN ya Password use karein.',
    };
  }
}

function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8Array(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function getWebAuthnCredentialId(uid: string): string | null {
  const direct = readItem(`webauthn_cred_${uid}`);
  if (direct) return direct;
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    return readItem(`webauthn_cred_${altUid}`);
  }
  return null;
}

export function clearWebAuthnCredentialId(uid: string): void {
  removeItem(`webauthn_cred_${uid}`);
  const lastEmail = getLastRegisteredEmail();
  const altUid = lastEmail ? findUidByEmail(lastEmail) : null;
  if (altUid && altUid !== uid) {
    removeItem(`webauthn_cred_${altUid}`);
  }
}

export async function enrollPlatformBiometric(
  uid: string,
  email: string
): Promise<{
  ok: boolean;
  blockedByWebView: boolean;
  isNativeBiometric: boolean;
  message: string;
}> {
  const support = await checkPlatformBiometricSupport();
  if (!support.available) {
    return {
      ok: false,
      blockedByWebView: !support.isNativeBiometric,
      isNativeBiometric: support.isNativeBiometric,
      message: support.reason,
    };
  }

  // Native Android Fingerprint Sensor Verification before enabling Quick Unlock
  if (support.isNativeBiometric) {
    try {
      await BiometricAuth.authenticate({
        reason: 'Verify your fingerprint to enable Quick Unlock',
        cancelTitle: 'Cancel',
        allowDeviceCredential: true,
        androidTitle: 'Boss Social Fingerprint Setup',
        androidSubtitle: 'Touch your fingerprint sensor',
      });
      writeItem(`native_bio_enrolled_${uid}`, '1');
      return {
        ok: true,
        blockedByWebView: false,
        isNativeBiometric: true,
        message: 'Fingerprint verify ho gaya! Quick Unlock enable ho chuka hai.',
      };
    } catch (err) {
      const bioErr = err as { code?: BiometryErrorType | string; message?: string } | null;
      const code = bioErr?.code;
      const cancelled =
        code === BiometryErrorType.userCancel ||
        code === BiometryErrorType.systemCancel ||
        code === BiometryErrorType.appCancel ||
        code === BiometryErrorType.userFallback;
      return {
        ok: false,
        blockedByWebView: false,
        isNativeBiometric: true,
        message: cancelled
          ? 'Fingerprint verification cancel ho gayi. Quick Unlock enable karne ke liye fingerprint scan karein ya 4-Digit Quick PIN set karein.'
          : bioErr?.message || 'Fingerprint verify nahi ho saka. 4-Digit Quick PIN set karein.',
      };
    }
  }

  if (!navigator.credentials?.create) {
    return {
      ok: false,
      blockedByWebView: true,
      isNativeBiometric: false,
      message: 'WebAuthn credentials API available nahi. 4-Digit Quick PIN set karein.',
    };
  }
  try {
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    const userIdBytes = new TextEncoder().encode(uid.slice(0, 64));
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'Boss Social' },
        user: {
          id: userIdBytes,
          name: email || uid,
          displayName: email || 'Boss Social Member',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 45000,
      },
    })) as PublicKeyCredential | null;

    if (!cred?.rawId) {
      return {
        ok: false,
        blockedByWebView: false,
        isNativeBiometric: false,
        message: 'Biometric enrollment complete nahi ho saki. 4-Digit Quick PIN use karein.',
      };
    }
    writeItem(`webauthn_cred_${uid}`, bufferToBase64Url(cred.rawId));
    return {
      ok: true,
      blockedByWebView: false,
      isNativeBiometric: false,
      message: 'Device Fingerprint / Biometric passkey save ho gaya!',
    };
  } catch {
    return {
      ok: false,
      blockedByWebView: true,
      isNativeBiometric: false,
      message:
        'WebView / Browser ne Biometric passkey create karne se roka hai. 4-Digit Quick PIN set karein.',
    };
  }
}

export async function verifyPlatformBiometric(uid: string): Promise<{
  verified: boolean;
  hasCredential: boolean;
  blockedByWebView: boolean;
  isNativeBiometric: boolean;
  message: string;
}> {
  const support = await checkPlatformBiometricSupport();

  // Native Android Fingerprint Prompt
  if (support.isNativeBiometric) {
    if (!support.available) {
      return {
        verified: false,
        hasCredential: false,
        blockedByWebView: false,
        isNativeBiometric: true,
        message: support.reason,
      };
    }
    try {
      await BiometricAuth.authenticate({
        reason: 'Unlock Boss Social with Fingerprint',
        cancelTitle: 'Use PIN / Password',
        allowDeviceCredential: true,
        androidTitle: 'Unlock Boss Social',
        androidSubtitle: 'Touch your fingerprint sensor',
      });
      return {
        verified: true,
        hasCredential: true,
        blockedByWebView: false,
        isNativeBiometric: true,
        message: 'Fingerprint verified!',
      };
    } catch (err) {
      const bioErr = err as { code?: BiometryErrorType | string; message?: string } | null;
      const code = bioErr?.code;
      const userChoseFallback =
        code === BiometryErrorType.userCancel ||
        code === BiometryErrorType.userFallback ||
        code === BiometryErrorType.systemCancel ||
        code === BiometryErrorType.appCancel;
      return {
        verified: false,
        hasCredential: true,
        blockedByWebView: false,
        isNativeBiometric: true,
        message: userChoseFallback
          ? 'Fingerprint cancel ho gaya. 4-Digit Quick PIN ya Password se unlock karein.'
          : bioErr?.message ||
            'Fingerprint verify nahi ho saka. 4-Digit Quick PIN ya Password use karein.',
      };
    }
  }

  const credId = getWebAuthnCredentialId(uid);

  if (!support.available) {
    return {
      verified: false,
      hasCredential: Boolean(credId),
      blockedByWebView: true,
      isNativeBiometric: false,
      message: support.reason,
    };
  }
  if (!credId) {
    return {
      verified: false,
      hasCredential: false,
      blockedByWebView: false,
      isNativeBiometric: false,
      message: 'Is device par hardware passkey registered nahi hai.',
    };
  }
  if (!navigator.credentials?.get) {
    return {
      verified: false,
      hasCredential: true,
      blockedByWebView: true,
      isNativeBiometric: false,
      message: 'WebAuthn sensor unavailable. 4-Digit Quick PIN use karein.',
    };
  }

  try {
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [
          {
            type: 'public-key',
            id: base64UrlToUint8Array(credId) as unknown as BufferSource,
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 45000,
      },
    });
    if (assertion) {
      return {
        verified: true,
        hasCredential: true,
        blockedByWebView: false,
        isNativeBiometric: false,
        message: 'Biometric verified.',
      };
    }
    return {
      verified: false,
      hasCredential: true,
      blockedByWebView: false,
      isNativeBiometric: false,
      message: 'Biometric verification cancel ho gayi. Dobara try karein ya Quick PIN use karein.',
    };
  } catch {
    return {
      verified: false,
      hasCredential: true,
      blockedByWebView: true,
      isNativeBiometric: false,
      message:
        'Android WebView / Browser ne Biometric prompt block kar diya. 4-Digit Quick PIN ya Password use karein.',
    };
  }
}

export function markSecurityPromptShown(uid: string): void {
  writeItem(`sec_prompt_shown_${uid}`, '1');
}

export function hasShownSecurityPrompt(uid: string): boolean {
  return readItem(`sec_prompt_shown_${uid}`) === '1';
}

export function mapEmailToUid(email: string, uid: string): void {
  const clean = email.trim().toLowerCase();
  const cleanUid = (uid || '').trim();
  if (!clean || !cleanUid || cleanUid.includes('@')) return;
  writeItem(`email_uid_map_${clean}`, cleanUid);
  writeItem('last_registered_email', clean);
}

export function findUidByEmail(email: string): string | null {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const cached = readItem(`email_uid_map_${clean}`);
  if (cached && cached.includes('@')) {
    removeItem(`email_uid_map_${clean}`);
    return null;
  }
  return cached;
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
  if (normalizedEmail && uid && !uid.includes('@')) {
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
    let rawRef = params.get('ref') || params.get('referral') || params.get('referralCode') || params.get('invite');
    if (!rawRef && window.location.hash) {
      const hashPart = window.location.hash.includes('?') ? window.location.hash.split('?')[1] : window.location.hash;
      const hashParams = new URLSearchParams(hashPart);
      rawRef = hashParams.get('ref') || hashParams.get('referral') || hashParams.get('referralCode') || hashParams.get('invite');
    }
    if (rawRef) {
      return savePendingReferralCode(rawRef);
    }
  } catch {
    // ignore URL parse issues
  }
  return getPendingReferralCode();
}

export function hasDismissedReferralModal(uid: string): boolean {
  return readItem(`dismissed_ref_modal_${uid}`) === '1';
}

export function setDismissedReferralModal(uid: string): void {
  writeItem(`dismissed_ref_modal_${uid}`, '1');
}

export function setSessionLocked(locked: boolean): void {
  if (locked) {
    writeItem('boss_session_locked_v1', '1');
  } else {
    removeItem('boss_session_locked_v1');
  }
}

export function isSessionLocked(): boolean {
  return readItem('boss_session_locked_v1') === '1';
}

export interface SavedGoogleAccount {
  uid: string;
  name: string;
  email: string;
  photoUrl?: string;
  savedAtMillis: number;
}

export function saveLastSavedGoogleAccount(account: {
  uid: string;
  name: string;
  email: string;
  photoUrl?: string;
}): void {
  const cleanUid = (account.uid || '').trim();
  const cleanEmail = (account.email || '').trim().toLowerCase();
  const existing = getLastSavedGoogleAccount();
  const preservedPhoto =
    account.photoUrl !== undefined
      ? account.photoUrl
      : existing && existing.email === cleanEmail
        ? existing.photoUrl
        : undefined;
  const payload: SavedGoogleAccount = {
    uid: cleanUid.includes('@') ? '' : cleanUid,
    name: account.name || 'Verified User',
    email: cleanEmail,
    photoUrl: preservedPhoto,
    savedAtMillis: Date.now(),
  };
  writeItem('boss_saved_google_account_v1', JSON.stringify(payload));
  if (payload.email) {
    writeItem('last_registered_email', payload.email);
    if (payload.uid) {
      mapEmailToUid(payload.email, payload.uid);
    }
  }
}

export function getLastSavedGoogleAccount(): SavedGoogleAccount | null {
  const raw = readItem('boss_saved_google_account_v1');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.uid === 'string') return parsed;
  } catch {
    // ignore
  }
  return null;
}

export function clearLastSavedGoogleAccount(): void {
  removeItem('boss_saved_google_account_v1');
}


