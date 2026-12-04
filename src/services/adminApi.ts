import {
  DEFAULT_SUPPORT_INFO,
  LOCKED_OFFICIAL_GATEWAYS,
  OfficialGateway,
  SupportInfo,
} from '../types/models';
import { safeStr, sha256String } from '../utils/crypto';

export const VERCEL_BASE_URL = 'https://boss-social-project.vercel.app';
export const CLIENT_APP_BASE_URL = 'https://users-social-monetization-program-ebon.vercel.app';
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

function getAdminPanelEndpoints(): string[] {
  return [VERCEL_BASE_URL];
}

function getApiEndpoints(): string[] {
  return [VERCEL_BASE_URL, CLIENT_APP_BASE_URL];
}

function getClientAuthEndpoints(): string[] {
  return [CLIENT_APP_BASE_URL, VERCEL_BASE_URL];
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

export interface InvitedFriendDto {
  id?: string;
  uid?: string;
  refereeUid?: string;
  name?: string;
  userName?: string;
  refereeName?: string;
  status?: string;
  isActive?: boolean;
  referralBonusEarnedPKR?: number;
  commissionEarnedPKR?: number;
  approvedTasksCount?: number;
  createdAt?: string;
}

export interface ReferralInfoDto {
  referralCode?: string;
  isMandatory?: boolean;
  joiningBonusPKR?: number;
  tasksRequiredForBonus?: number;
  lifetimeCommissionPercent?: number;
  totalInvited?: number;
  qualifiedReferees?: number;
  earnedBonusPKR?: number;
  earnedCommissionPKR?: number;
  invitedFriends?: InvitedFriendDto[];
  referrals?: InvitedFriendDto[];
  team?: InvitedFriendDto[];
}

export interface AuthResponse {
  success: boolean;
  token?: string;
  user?: AuthUserDto;
  wallet?: UserWalletDto;
  isNewAccount?: boolean;
  message?: string;
  error?: string;
}

export interface OtpSendResponse {
  success: boolean;
  challengeToken?: string;
  expiresInSeconds?: number;
  message?: string;
  error?: string;
}

export interface PricingPlanDto {
  id: string;
  platform?: string;
  name: string;
  unit?: string;
  unitMultiplier?: number;
  basePricePKR?: number;
  taxAmountPKR?: number;
  taxPercent?: number;
  totalPricePKR?: number;
  totalClientPricePKR?: number;
  ratePerActionPKR?: number;
  userSharePKR?: number;
  minQuantity?: number;
  maxQuantity?: number;
  dailyLimit?: number;
  dailyLimitPerUser?: number;
}

export interface PricingQuoteDto {
  serviceId?: string;
  quantity?: number;
  ratePerActionPKR?: number;
  basePricePKR?: number;
  taxPercent?: number;
  taxAmountPKR?: number;
  boostingFeePKR?: number;
  totalPayablePKR?: number;
  totalCostPKR?: number;
  strikePricePKR?: number;
}

export interface CampaignDto {
  id: string;
  title?: string;
  channelOrAppName?: string;
  targetUrl: string;
  targetUrls?: string[];
  platform?: string;
  serviceId?: string;
  serviceName?: string;
  targetQuantity?: number;
  currentProgress?: number;
  totalCostPKR?: number;
  basePricePKR?: number;
  taxAmountPKR?: number;
  boostingFeePKR?: number;
  chargedAmountPKR?: number;
  userRewardPKR?: number;
  status?: string;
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

async function fetchJsonWithFallback<T>(
  path: string,
  options: RequestInit & { skipAuthHeader?: boolean } = {},
  treatClientErrorAsFinal = false,
  customEndpoints?: string[]
): Promise<{ ok: boolean; status: number; data: T | null; errorMessage?: string }> {
  let lastError: { ok: boolean; status: number; data: T | null; errorMessage?: string } | null = null;
  const endpoints = (customEndpoints ?? getApiEndpoints()).filter(
    (base) => base.startsWith('https://') || base.startsWith('http://')
  );
  const { skipAuthHeader, ...fetchOptions } = options;

  for (const base of endpoints) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12000);
    try {
      const headers = new Headers(fetchOptions.headers);
      if (!headers.has('Accept')) {
        headers.set('Accept', 'application/json');
      }
      if (fetchOptions.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (!skipAuthHeader && activeBearerToken && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${activeBearerToken}`);
      }

      const cleanPath = path.startsWith('/') ? path : `/${path}`;
      const res = await fetch(`${base}${cleanPath}`, {
        ...fetchOptions,
        cache: fetchOptions.cache ?? 'no-store',
        mode: 'cors',
        headers,
        signal: controller.signal,
      });
      window.clearTimeout(timeoutId);

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = (await res.text()).replace(/^\uFEFF/, '').trim();
      if (
        contentType.includes('text/html') ||
        !rawText ||
        rawText.startsWith('<') ||
        (!rawText.startsWith('{') && !rawText.startsWith('['))
      ) {
        continue;
      }

      let parsed:
        | (T & {
            error?: unknown;
            message?: unknown;
            messageRomanUrdu?: unknown;
          })
        | null = null;
      try {
        parsed = JSON.parse(rawText) as T & {
          error?: unknown;
          message?: unknown;
          messageRomanUrdu?: unknown;
        };
      } catch {
        // Optional endpoint returned malformed/non-JSON body — skip gracefully to fallback URL
        continue;
      }

      if (res.ok) {
        return { ok: true, status: res.status, data: parsed };
      }

      const msg =
        safeStr(parsed?.error) ||
        safeStr(parsed?.message) ||
        safeStr(parsed?.messageRomanUrdu) ||
        `HTTP ${res.status}`;
      lastError = { ok: false, status: res.status, data: parsed, errorMessage: msg };
      const isMailerUnconfigured =
        msg.includes('Gmail OTP Mailer configured nahi hai') ||
        msg.includes('GMAIL_APP_PASSWORD') ||
        msg.includes('GOOGLE_APPS_SCRIPT_URL');
      if (
        treatClientErrorAsFinal &&
        !isMailerUnconfigured &&
        res.status >= 400 &&
        res.status < 500 &&
        res.status !== 404 &&
        res.status !== 405
      ) {
        return lastError;
      }
    } catch (err) {
      window.clearTimeout(timeoutId);
      if (!lastError || lastError.status === 0) {
        const rawErr = err instanceof Error ? err.message : 'Network error';
        const friendlyErr =
          rawErr.toLowerCase().includes('failed to fetch')
            ? 'Server se connection nahi ho saka. Internet check karein ya dobara try karein.'
            : rawErr;
        lastError = {
          ok: false,
          status: 0,
          data: null,
          errorMessage: friendlyErr,
        };
      }
    }
  }

  return (
    lastError ?? {
      ok: false,
      status: 0,
      data: null,
      errorMessage: 'Unable to reach Boss Social server',
    }
  );
}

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
}): Promise<AuthResponse> {
  const res = await fetchJsonWithFallback<AuthResponse>(
    '/api/auth/google-verify',
    {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        googleUid: payload.firebaseUid,
        emailVerified: payload.emailVerified ?? true,
        referredByCode: payload.referredByCode || undefined,
        platform: payload.platform || detectClientPlatform(),
        deviceId: payload.deviceId || undefined,
      }),
    },
    true,
    getAdminPanelEndpoints()
  );
  if (res.ok && res.data?.success && res.data.token) {
    return res.data;
  }
  throw new Error(res.data?.error || res.data?.message || res.errorMessage || 'Google verification failed');
}

function generateSixDigitOtp(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

function encodeBase64Json(obj: unknown): string {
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

export async function sendEmailOtp(email: string, mode: 'login' | 'register', name?: string): Promise<OtpSendResponse> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name?.trim() || cleanEmail.split('@')[0] || 'Boss Member';
  const purpose = mode === 'register' ? 'signup' : 'login';

  const res = await fetchJsonWithFallback<OtpSendResponse>(
    '/api/auth/otp/send',
    {
      method: 'POST',
      body: JSON.stringify({
        email: cleanEmail,
        mode,
        purpose,
        name: cleanName,
      }),
    },
    true,
    getClientAuthEndpoints()
  );
  if (res.ok && res.data?.success && res.data.challengeToken) {
    return res.data;
  }

  // Client-side direct Google Apps Script fallback if VITE_GOOGLE_APPS_SCRIPT_URL is configured
  const clientAppsScriptUrl = getClientAppsScriptUrl();
  if (clientAppsScriptUrl) {
    const otp = generateSixDigitOtp();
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

    try {
      const gasRes = await fetch(clientAppsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: payloadStr,
        redirect: 'follow',
      });
      if (!gasRes.ok) {
        throw new Error(`Apps Script HTTP ${gasRes.status}`);
      }
      const raw = (await gasRes.text()).trim();
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw) as { success?: boolean; ok?: boolean; error?: string; message?: string };
        if (parsed.success === false || parsed.ok === false) {
          throw new Error(parsed.error || parsed.message || 'Apps Script rejected OTP');
        }
      }
    } catch (corsOrNetErr) {
      const msg = corsOrNetErr instanceof Error ? corsOrNetErr.message : '';
      if (msg.includes('Apps Script rejected') || msg.includes('Apps Script HTTP')) {
        throw corsOrNetErr;
      }
      await fetch(clientAppsScriptUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: payloadStr,
      });
    }

    const otpHash = await sha256String(`${cleanEmail}:${otp}`);
    const challengeToken = `local_otp:${encodeBase64Json({
      email: cleanEmail,
      otpHash,
      mode,
      name: cleanName,
      exp: Date.now() + 600_000,
    })}`;

    return {
      success: true,
      challengeToken,
      expiresInSeconds: 600,
      message: `6-digit OTP ${cleanEmail} par bhej diya gaya hai.`,
    };
  }

  throw new Error(res.data?.error || res.data?.message || res.errorMessage || 'OTP send nahi ho saka');
}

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
    const uid = `otp_${(await sha256String(cleanEmail)).slice(0, 20)}`;
    const resolvedName = payload.name?.trim() || decoded.name || cleanEmail.split('@')[0] || 'Boss Member';
    const user: AuthUserDto = {
      userId: uid,
      ownerUid: uid,
      email: cleanEmail,
      name: resolvedName,
      role: 'member',
      emailVerified: true,
    };
    const token = `local_session:${encodeBase64Json({
      user,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    })}`;
    return {
      success: true,
      token,
      user,
      isNewAccount: payload.mode === 'register' || decoded.mode === 'register',
      message: 'Gmail OTP verified successfully.',
    };
  }

  const purpose = payload.mode === 'register' ? 'signup' : 'login';
  const res = await fetchJsonWithFallback<AuthResponse>(
    '/api/auth/otp/verify',
    {
      method: 'POST',
      body: JSON.stringify({
        email: cleanEmail,
        otp: cleanOtp,
        challengeToken: payload.challengeToken,
        mode: payload.mode,
        purpose,
        name: payload.name?.trim() || undefined,
        password: payload.password?.trim() || undefined,
        referredByCode: payload.referredByCode || undefined,
      }),
    },
    true,
    getClientAuthEndpoints()
  );
  if (res.ok && res.data?.success && res.data.token) {
    return res.data;
  }
  throw new Error(res.data?.error || res.data?.message || res.errorMessage || 'OTP ghalat ya expire ho chuka hai');
}

export async function loginWithPassword(
  email: string,
  password: string,
  deviceId?: string
): Promise<AuthResponse> {
  const res = await fetchJsonWithFallback<AuthResponse>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({
        email: email.trim(),
        password,
        platform: detectClientPlatform(),
        deviceId: deviceId || undefined,
      }),
    },
    true,
    getAdminPanelEndpoints()
  );
  if (res.ok && res.data?.success && res.data.token) {
    return res.data;
  }
  throw new Error(res.data?.error || res.data?.message || res.errorMessage || 'Email ya password ghalat hai');
}

export async function syncAdminUserPresence(payload: {
  uid: string;
  email: string;
  name?: string;
  photoURL?: string;
  platform?: 'android_apk' | 'windows_exe' | 'web';
  deviceId?: string;
  authMethod: 'google' | 'password' | 'otp' | 'biometric' | 'quick_pin' | 'session_restore';
}): Promise<void> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const cleanUid = payload.uid.trim();
  if (!cleanUid && !cleanEmail) return;

  const resolvedName =
    payload.name?.trim() || (cleanEmail ? cleanEmail.split('@')[0] : 'Boss Member');
  const nowIso = new Date().toISOString();

  try {
    await fetchJsonWithFallback<{ success?: boolean }>(
      '/api/users/sync',
      {
        method: 'POST',
        body: JSON.stringify({
          uid: cleanUid || cleanEmail,
          userId: cleanUid || cleanEmail,
          email: cleanEmail,
          name: resolvedName,
          photoURL: payload.photoURL || '',
          role: 'user',
          status: 'active',
          platform: payload.platform || detectClientPlatform(),
          deviceId: payload.deviceId || undefined,
          authMethod: payload.authMethod,
          isOnline: true,
          lastLoginAt: nowIso,
          lastActiveAt: nowIso,
        }),
      },
      false,
      getAdminPanelEndpoints()
    );
  } catch {
    // Non-blocking best-effort sync to Admin Panel
  }
}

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

  const header = `Bearer ${rawToken}`;
  const res = await fetchJsonWithFallback<AuthResponse>(
    '/api/auth/me',
    {
      method: 'GET',
      headers: { Authorization: header },
    },
    false,
    getClientAuthEndpoints()
  );
  if (res.ok && res.data?.success && res.data.user) {
    return res.data;
  }
  throw new Error(res.data?.error || res.errorMessage || 'Session expired');
}

export async function fetchPaymentGateways(): Promise<OfficialGateway[]> {
  try {
    const res = await fetchJsonWithFallback<{ success: boolean; gateways?: OfficialGateway[] }>(
      '/api/payment-gateways',
      { method: 'GET', skipAuthHeader: true }
    );
    if (res.ok && res.data?.success && Array.isArray(res.data.gateways) && res.data.gateways.length > 0) {
      return res.data.gateways;
    }
  } catch {
    // fallback safely
  }
  return LOCKED_OFFICIAL_GATEWAYS;
}

function normalizePlansPayload(raw: unknown): PricingPlanDto[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as {
    success?: boolean;
    catalog?: unknown;
    plans?: unknown;
    services?: unknown;
    rates?: unknown;
    data?: unknown;
  };
  const candidateList = [obj.catalog, obj.plans, obj.services, obj.rates, obj.data];
  for (const item of candidateList) {
    if (Array.isArray(item) && item.length > 0) {
      return item.filter(
        (p): p is PricingPlanDto => Boolean(p && typeof p === 'object' && 'id' in p)
      );
    }
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const mapped = Object.entries(item as Record<string, unknown>)
        .filter(([, v]) => v && typeof v === 'object')
        .map(([id, v]) => ({ id, ...(v as Record<string, unknown>) }) as PricingPlanDto);
      if (mapped.length > 0) return mapped;
    }
  }
  return [];
}

export async function fetchPricingPlans(): Promise<PricingPlanDto[]> {
  const paths = ['/api/pricing', '/api/pricing-plans', '/api/rates'];
  for (const apiPath of paths) {
    try {
      const res = await fetchJsonWithFallback<Record<string, unknown>>(apiPath, {
        method: 'GET',
        skipAuthHeader: true,
        cache: 'no-store',
      });
      if (res.ok && res.data) {
        const plans = normalizePlansPayload(res.data);
        if (plans.length > 0) {
          return plans;
        }
      }
    } catch {
      // Never crash on optional pricing endpoints
    }
  }
  return [];
}

export async function fetchPricingQuote(
  serviceId: string,
  quantity: number,
  isBoostedCampaign: boolean
): Promise<PricingQuoteDto | null> {
  const res = await fetchJsonWithFallback<PricingQuoteDto & { success?: boolean; quote?: PricingQuoteDto }>(
    '/api/pricing/quote',
    {
      method: 'POST',
      body: JSON.stringify({
        serviceId,
        quantity,
        isBoostedCampaign,
        isBoosted: isBoostedCampaign,
      }),
    }
  );
  if (res.ok && res.data?.success) {
    return res.data.quote || res.data;
  }
  return null;
}

export async function fetchAllCampaigns(): Promise<CampaignDto[]> {
  const res = await fetchJsonWithFallback<{ success: boolean; campaigns?: CampaignDto[] }>('/api/campaigns');
  if (res.ok && res.data?.success && Array.isArray(res.data.campaigns)) {
    return res.data.campaigns;
  }
  return [];
}

export async function fetchEarnerCampaigns(): Promise<CampaignDto[]> {
  const res = await fetchJsonWithFallback<{ success: boolean; campaigns?: CampaignDto[] }>(
    '/api/campaigns?view=user_active'
  );
  if (res.ok && res.data?.success && Array.isArray(res.data.campaigns)) {
    return res.data.campaigns
      .filter((c) => {
        const s = (c.status || '').toLowerCase();
        return (s === 'active' || s === 'running') && !c.autoHidden;
      })
      .sort((a, b) => Number(Boolean(b.isBoostedCampaign)) - Number(Boolean(a.isBoostedCampaign)));
  }
  return [];
}

export async function submitCampaignApi(payload: Record<string, unknown>): Promise<CampaignDto> {
  const res = await fetchJsonWithFallback<{
    success: boolean;
    campaign?: CampaignDto;
    message?: string;
    error?: string;
  }>('/api/campaigns', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (res.ok && res.data?.success && res.data.campaign) {
    return res.data.campaign;
  }
  throw new Error(res.data?.error || res.data?.message || res.errorMessage || 'Campaign submit failed');
}

export async function checkCampaignStatusApi(campaignId: string, transactionId: string): Promise<string | null> {
  const campaigns = await fetchAllCampaigns();
  const match = campaigns.find(
    (c) =>
      c.id.toLowerCase() === campaignId.toLowerCase() ||
      (c.transactionId && c.transactionId.toLowerCase() === transactionId.toLowerCase())
  );
  return match?.status ?? null;
}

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
  taskId?: string;
  serviceId?: string;
  proofUrl?: string;
  proofNotes?: string;
}): Promise<TaskSubmissionResult> {
  const res = await fetchJsonWithFallback<{
    success?: boolean;
    code?: string;
    error?: string;
    message?: string;
    messageRomanUrdu?: string;
    submission?: { id?: string };
  }>(
    '/api/task-submissions',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    true
  );

  if (!res.data && !res.ok) {
    return { kind: 'error', message: res.errorMessage || 'Connection error: unable to reach Admin server' };
  }

  const body = res.data;
  if (res.ok && body?.success) {
    return {
      kind: 'success',
      message: body.messageRomanUrdu || body.message || 'Proof submit ho gaya! Status: PENDING_VERIFICATION.',
      submissionId: body.submission?.id,
    };
  }

  const errText = body?.error || res.errorMessage || 'Task submission failed';
  if (body?.code === 'ALREADY_CLAIMED' || errText.includes('ALREADY_CLAIMED') || errText.includes('pehle claim')) {
    return { kind: 'already_claimed', error: errText };
  }
  if (
    body?.code === 'DUPLICATE_SCREENSHOT' ||
    errText.includes('DUPLICATE_SCREENSHOT') ||
    errText.includes('Duplicate screenshot')
  ) {
    return { kind: 'duplicate_screenshot', error: errText };
  }
  return { kind: 'error', message: errText };
}

export async function fetchUserPayouts(userId: string): Promise<PayoutDto[]> {
  if (!userId) return [];
  const res = await fetchJsonWithFallback<{ success: boolean; payouts?: PayoutDto[] }>(
    `/api/payouts?userId=${encodeURIComponent(userId)}`
  );
  if (res.ok && res.data?.success && Array.isArray(res.data.payouts)) {
    return res.data.payouts;
  }
  return [];
}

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
  const res = await fetchJsonWithFallback<{ success: boolean; payout?: PayoutDto; error?: string }>(
    '/api/payouts',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    true
  );
  if (res.ok && res.data?.success && res.data.payout) {
    return res.data.payout;
  }
  throw new Error(res.data?.error || res.errorMessage || 'Payout request failed');
}

export async function fetchUserWalletResponse(userId: string): Promise<{
  wallet?: UserWalletDto;
  referral?: ReferralInfoDto;
} | null> {
  if (!userId) return null;
  const res = await fetchJsonWithFallback<{
    success: boolean;
    wallet?: UserWalletDto;
    referral?: ReferralInfoDto;
  }>(`/api/user-wallet/${encodeURIComponent(userId)}`);
  if (res.ok && res.data?.success) {
    return { wallet: res.data.wallet, referral: res.data.referral };
  }
  return null;
}

export async function fetchSupportInfo(): Promise<SupportInfo> {
  try {
    const res = await fetchJsonWithFallback<{
      success: boolean;
      support?: Partial<SupportInfo>;
      whatsapp?: string;
      supportWhatsApp?: string;
      whatsappUrl?: string;
      whatsappDirectUrl?: string;
      email?: string;
      supportEmail?: string;
      operationsHead?: string;
      accountHolder?: string;
      hours?: string;
    }>('/api/support/info', { method: 'GET', skipAuthHeader: true });
    if (res.ok && res.data?.success) {
      const d = res.data;
      const s = d.support;
      return {
        whatsapp: safeStr(s?.whatsapp) || safeStr(d.supportWhatsApp) || safeStr(d.whatsapp) || DEFAULT_SUPPORT_INFO.whatsapp,
        whatsappUrl:
          safeStr(s?.whatsappUrl) ||
          safeStr(d.whatsappDirectUrl) ||
          safeStr(d.whatsappUrl) ||
          DEFAULT_SUPPORT_INFO.whatsappUrl,
        email: safeStr(s?.email) || safeStr(d.supportEmail) || safeStr(d.email) || DEFAULT_SUPPORT_INFO.email,
        operationsHead:
          safeStr(s?.operationsHead) ||
          safeStr(d.accountHolder) ||
          safeStr(d.operationsHead) ||
          DEFAULT_SUPPORT_INFO.operationsHead,
        hours: safeStr(s?.hours) || safeStr(d.hours) || DEFAULT_SUPPORT_INFO.hours,
      };
    }
  } catch {
    // fallback safely
  }
  return DEFAULT_SUPPORT_INFO;
}
