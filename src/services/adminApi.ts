import {
  DEFAULT_SUPPORT_INFO,
  LOCKED_OFFICIAL_GATEWAYS,
  OfficialGateway,
  SupportInfo,
} from '../types/models';

export const VERCEL_BASE_URL = 'https://boss-social-project.vercel.app';
export const CLOUD_RUN_URL = 'https://ais-pre-vj3ckhite4y7rm5kgl64rc-922661093892.asia-southeast1.run.app';
export const DEV_URL = 'https://ais-dev-vj3ckhite4y7rm5kgl64rc-922661093892.asia-southeast1.run.app';

const ENDPOINTS = [VERCEL_BASE_URL, CLOUD_RUN_URL, DEV_URL];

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
  todayCompletedTasks?: number;
  todayLastActiveDate?: string;
  referralCode?: string;
  totalReferrals?: number;
  activeReferees?: number;
  referralBonusPKR?: number;
  referralCommissionPKR?: number;
  minWithdrawalPKR?: number;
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
  taxPKR?: number;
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
  options: RequestInit = {},
  treatClientErrorAsFinal = false
): Promise<{ ok: boolean; status: number; data: T | null; errorMessage?: string }> {
  let lastError: { ok: boolean; status: number; data: T | null; errorMessage?: string } = {
    ok: false,
    status: 0,
    data: null,
    errorMessage: 'Unable to reach Boss Social server',
  };

  for (const base of ENDPOINTS) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12000);
    try {
      const headers = new Headers(options.headers);
      headers.set('Accept', 'application/json');
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (activeBearerToken && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${activeBearerToken}`);
      }

      const res = await fetch(`${base}${path}`, {
        ...options,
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

      const parsed = JSON.parse(rawText) as T & { error?: string; message?: string; messageRomanUrdu?: string };
      if (res.ok) {
        return { ok: true, status: res.status, data: parsed };
      }

      const msg = parsed?.error || parsed?.message || parsed?.messageRomanUrdu || `HTTP ${res.status}`;
      lastError = { ok: false, status: res.status, data: parsed, errorMessage: msg };
      if (treatClientErrorAsFinal && res.status >= 400 && res.status < 500 && res.status !== 404) {
        return lastError;
      }
    } catch (err) {
      window.clearTimeout(timeoutId);
      lastError = {
        ok: false,
        status: 0,
        data: null,
        errorMessage: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  return lastError;
}

export async function verifyGoogleSignIn(payload: {
  idToken?: string | null;
  email: string;
  name?: string | null;
  firebaseUid?: string | null;
  photoUrl?: string | null;
  emailVerified?: boolean;
}): Promise<AuthResponse> {
  const res = await fetchJsonWithFallback<AuthResponse>(
    '/api/auth/google-verify',
    {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        googleUid: payload.firebaseUid,
        emailVerified: payload.emailVerified ?? true,
      }),
    },
    true
  );
  if (res.ok && res.data?.success && res.data.token) {
    return res.data;
  }
  throw new Error(res.data?.error || res.data?.message || res.errorMessage || 'Google verification failed');
}

export async function sendEmailOtp(email: string, mode: 'login' | 'register', name?: string): Promise<OtpSendResponse> {
  const purpose = mode === 'register' ? 'signup' : 'login';
  const res = await fetchJsonWithFallback<OtpSendResponse>(
    '/api/auth/otp/send',
    {
      method: 'POST',
      body: JSON.stringify({
        email: email.trim(),
        mode,
        purpose,
        name: name?.trim() || undefined,
      }),
    },
    true
  );
  if (res.ok && res.data?.success && res.data.challengeToken) {
    return res.data;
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
}): Promise<AuthResponse> {
  const purpose = payload.mode === 'register' ? 'signup' : 'login';
  const res = await fetchJsonWithFallback<AuthResponse>(
    '/api/auth/otp/verify',
    {
      method: 'POST',
      body: JSON.stringify({
        email: payload.email.trim(),
        otp: payload.otp.trim(),
        challengeToken: payload.challengeToken,
        mode: payload.mode,
        purpose,
        name: payload.name?.trim() || undefined,
        password: payload.password?.trim() || undefined,
      }),
    },
    true
  );
  if (res.ok && res.data?.success && res.data.token) {
    return res.data;
  }
  throw new Error(res.data?.error || res.data?.message || res.errorMessage || 'OTP ghalat ya expire ho chuka hai');
}

export async function loginWithPassword(email: string, password: string): Promise<AuthResponse> {
  const res = await fetchJsonWithFallback<AuthResponse>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ email: email.trim(), password }),
    },
    true
  );
  if (res.ok && res.data?.success && res.data.token) {
    return res.data;
  }
  throw new Error(res.data?.error || res.data?.message || res.errorMessage || 'Email ya password ghalat hai');
}

export async function fetchAuthMe(token: string): Promise<AuthResponse> {
  const header = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
  const res = await fetchJsonWithFallback<AuthResponse>(
    '/api/auth/me',
    {
      method: 'GET',
      headers: { Authorization: header },
    },
    true
  );
  if (res.ok && res.data?.success && res.data.user) {
    return res.data;
  }
  throw new Error(res.data?.error || res.errorMessage || 'Session expired');
}

export async function fetchPaymentGateways(): Promise<OfficialGateway[]> {
  const res = await fetchJsonWithFallback<{ success: boolean; gateways?: OfficialGateway[] }>('/api/payment-gateways');
  if (res.ok && res.data?.success && Array.isArray(res.data.gateways) && res.data.gateways.length > 0) {
    return res.data.gateways;
  }
  return LOCKED_OFFICIAL_GATEWAYS;
}

export async function fetchPricingPlans(): Promise<PricingPlanDto[]> {
  const res = await fetchJsonWithFallback<{
    success: boolean;
    catalog?: PricingPlanDto[];
    plans?: PricingPlanDto[];
    services?: PricingPlanDto[];
  }>('/api/pricing');
  if (res.ok && res.data?.success) {
    const plans = res.data.catalog || res.data.plans || res.data.services || [];
    if (plans.length > 0) return plans;
  }
  const fallback = await fetchJsonWithFallback<{
    success: boolean;
    catalog?: PricingPlanDto[];
    plans?: PricingPlanDto[];
    services?: PricingPlanDto[];
  }>('/api/pricing-plans');
  if (fallback.ok && fallback.data?.success) {
    return fallback.data.catalog || fallback.data.plans || fallback.data.services || [];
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
  const res = await fetchJsonWithFallback<{
    success: boolean;
    support?: SupportInfo;
    whatsapp?: string;
    whatsappUrl?: string;
    email?: string;
    operationsHead?: string;
  }>('/api/support/info');
  if (res.ok && res.data?.success) {
    return (
      res.data.support || {
        whatsapp: res.data.whatsapp || DEFAULT_SUPPORT_INFO.whatsapp,
        whatsappUrl: res.data.whatsappUrl || DEFAULT_SUPPORT_INFO.whatsappUrl,
        email: res.data.email || DEFAULT_SUPPORT_INFO.email,
        operationsHead: res.data.operationsHead || DEFAULT_SUPPORT_INFO.operationsHead,
        hours: DEFAULT_SUPPORT_INFO.hours,
      }
    );
  }
  return DEFAULT_SUPPORT_INFO;
}
