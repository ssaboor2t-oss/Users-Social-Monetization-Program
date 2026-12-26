import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  DocumentData,
  DocumentSnapshot,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  increment,
  limit,
  onSnapshot,
  query,
  Query,
  QuerySnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp,
  Unsubscribe,
  where,
} from 'firebase/firestore';

export function isNetworkOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

async function getDocServerFirst(
  ref: ReturnType<typeof doc>,
  preferServer = true
): Promise<DocumentSnapshot<DocumentData>> {
  if (!preferServer || !isNetworkOnline()) {
    return getDoc(ref);
  }
  try {
    return await getDocFromServer(ref);
  } catch {
    return getDoc(ref);
  }
}

async function getDocsServerFirst<T = DocumentData>(
  q: Query<T>,
  preferServer = true
): Promise<QuerySnapshot<T>> {
  if (!preferServer || !isNetworkOnline()) {
    return getDocs(q);
  }
  try {
    return await getDocsFromServer(q);
  } catch {
    return getDocs(q);
  }
}

async function ensureMissingDocConfirmedOnServer(
  ref: ReturnType<typeof doc>,
  settled: PromiseSettledResult<DocumentSnapshot<DocumentData>>
): Promise<{
  snap: DocumentSnapshot<DocumentData> | null;
  exists: boolean;
  verifiedAbsent: boolean;
}> {
  if (settled.status === 'fulfilled') {
    const snap = settled.value;
    if (snap.exists()) {
      return { snap, exists: true, verifiedAbsent: false };
    }
    if (!snap.metadata.fromCache) {
      return { snap, exists: false, verifiedAbsent: true };
    }
  }
  try {
    const serverSnap = await getDocFromServer(ref);
    if (serverSnap.exists()) {
      return { snap: serverSnap, exists: true, verifiedAbsent: false };
    }
    return { snap: serverSnap, exists: false, verifiedAbsent: true };
  } catch {
    return { snap: null, exists: false, verifiedAbsent: false };
  }
}
import {
  auth,
  db,
  ensureFirebaseAuth,
  handleFirestoreError,
  OperationType,
  safeSetDoc as setDoc,
  safeUpdateDoc as updateDoc,
  safeWriteBatch as writeBatch,
} from '../firebase';
import { currentPktDateString, safeNum, safeStr, sha256String } from '../utils/crypto';
import {
  isStaffRole,
  normalizeStaffRole,
  pickHighestAuthorityRole,
} from '../utils/userRoleBadge';
import * as storage from '../utils/storage';
import {
  subscribeSharedDoc,
  subscribeSharedEmailQuery,
} from '../utils/sharedDocSnapshot';
import {
  dedupeInFlight,
  readSwrCache,
  swrFetch,
  writeSwrCache,
} from '../utils/swrCache';
import {
  AuthType,
  calculateEarnerTaskRewardPKR,
  DEFAULT_OWNER_EMAILS,
  DEFAULT_PLATFORM_MAIN_SETTINGS,
  DEFAULT_RELEASE_LINKS,
  DEFAULT_SUPPORT_INFO,
  LOCKED_OFFICIAL_GATEWAYS,
  matchLivePricingPlan,
  normalizeRateKey,
  OfficialGateway,
  PlatformAnnouncement,
  PlatformBankDetails,
  PlatformFeatureFlags,
  PlatformMainSettings,
  ReleaseLinksConfig,
  sanitizeServiceLabel,
} from '../types/models';

function parseBalanceValue(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? Math.max(0, val) : 0;
  if (typeof val === 'string') {
    const cleaned = val.replace(/rs\.?|pkr|,/gi, '').trim();
    if (!cleaned) return 0;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }
  return 0;
}

export function parseAnyTimestampMs(val: unknown): number {
  if (val && typeof val === 'object') {
    const obj = val as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) return obj.seconds * 1000;
    if (typeof obj._seconds === 'number' && Number.isFinite(obj._seconds)) return obj._seconds * 1000;
  } else if (typeof val === 'string') {
    const num = Number(val.trim());
    if (Number.isFinite(num) && num > 0) {
      return num > 1e9 && num < 1e11 ? num * 1000 : num;
    }
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  } else if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val > 1e9 && val < 1e11 ? val * 1000 : val;
  }
  return 0;
}

export function parseDocUpdatedMs(raw?: Record<string, unknown> | null): number {
  if (!raw) return 0;
  return parseAnyTimestampMs(raw.updatedAt);
}

export function readDocBalancePKR(docData?: Record<string, unknown> | null): number {
  if (!docData) return 0;
  return Math.max(
    0,
    parseBalanceValue(docData.balancePKR),
    parseBalanceValue(docData.walletBalance),
    parseBalanceValue(docData.walletBalancePKR),
    parseBalanceValue(docData.availableBalancePKR),
    parseBalanceValue(docData.balance),
    parseBalanceValue(docData.balancePkr),
    parseBalanceValue(docData.availableBalance),
    parseBalanceValue(docData.currentBalance)
  );
}

const BALANCE_DOC_KEYS = [
  'balancePKR',
  'walletBalance',
  'walletBalancePKR',
  'availableBalancePKR',
  'balance',
  'balancePkr',
  'availableBalance',
  'currentBalance',
] as const;

export function hasAnyBalanceField(docData?: Record<string, unknown> | null): boolean {
  if (!docData) return false;
  for (const key of BALANCE_DOC_KEYS) {
    const v = docData[key];
    if (typeof v === 'number' && Number.isFinite(v)) return true;
    if (typeof v === 'string' && v.replace(/rs\.?|pkr|,/gi, '').trim() !== '') {
      const parsed = Number(v.replace(/rs\.?|pkr|,/gi, '').trim());
      if (Number.isFinite(parsed)) return true;
    }
  }
  return false;
}

export function hasExplicitBalanceTimestampOrTx(raw?: Record<string, unknown> | null): boolean {
  if (!raw) return false;
  const explicitBalMs = parseAnyTimestampMs(
    raw.balanceUpdatedAt ??
      raw.balanceUpdatedAtMs ??
      raw.walletUpdatedAt ??
      raw.lastBalanceUpdateAt ??
      raw.adminAdjustedAt ??
      raw.adminUpdatedAtMs ??
      raw.adminUpdatedAt ??
      raw.lastAdminActionAt
  );
  if (explicitBalMs > 0) return true;
  return Boolean(
    raw.lastWithdrawalId ||
      raw.lastPayoutId ||
      raw.lastDepositId ||
      raw.lastAutoTaskSubmissionId ||
      raw.lastCampaignId ||
      raw.lastEscrowDealId ||
      raw.lastAuctionBidId ||
      raw.lastVoucherAuctionId ||
      raw.mergedFromShadowUid
  );
}

/**
 * Returns the timestamp of the latest explicit withdraw lock/unlock write on a doc.
 * Never lets routine task-earning balance updates overwrite an explicit Admin lock.
 */
export function getWithdrawUnlockUpdateMs(raw?: Record<string, unknown> | null): number {
  if (!raw) return 0;
  const explicitUnlockMs = parseAnyTimestampMs(
    raw.unlockUpdatedMs ??
      raw.unlockUpdatedAt ??
      raw.withdrawLockedAt ??
      raw.withdrawUnlockedAt ??
      raw.manualWithdrawOverrideAt ??
      raw.min200PurchasedAt ??
      raw.adminUpdatedAtMs ??
      raw.adminUpdatedAt ??
      raw.lastAdminActionAt
  );
  if (explicitUnlockMs > 0) return explicitUnlockMs;
  return parseDocUpdatedMs(raw);
}

function getExplicitSyncTs(
  raw?: Record<string, unknown> | null,
  featureTsKeys: readonly string[] = []
): number {
  if (!raw) return 0;
  let maxFeatureTs = 0;
  for (const key of featureTsKeys) {
    const t = parseAnyTimestampMs(raw[key]);
    if (t > maxFeatureTs) maxFeatureTs = t;
  }
  const adminTs = Math.max(
    0,
    parseAnyTimestampMs(raw.adminUpdatedAtMs),
    parseAnyTimestampMs(raw.adminUpdatedAt),
    parseAnyTimestampMs(raw.lastAdminActionAt),
    parseAnyTimestampMs(raw.adminAdjustedAt)
  );
  return Math.max(maxFeatureTs, adminTs);
}

function getAdminSyncDocMs(
  raw?: Record<string, unknown> | null,
  featureTsKeys: readonly string[] = []
): number {
  if (!raw) return 0;
  return Math.max(
    0,
    getExplicitSyncTs(raw, featureTsKeys),
    parseDocUpdatedMs(raw)
  );
}

function pickNewestDocWithField(
  docs: Array<Record<string, unknown> | null | undefined>,
  fieldNames: string[],
  featureTsKeys: readonly string[] = []
): Record<string, unknown> | null {
  let bestDoc: Record<string, unknown> | null = null;
  let bestHasExplicit = -1;
  let bestMs = -1;
  for (const d of docs) {
    if (!d) continue;
    const hasField = fieldNames.some((k) => d[k] !== undefined && d[k] !== null);
    if (!hasField) continue;
    const explicitMs = getExplicitSyncTs(d, featureTsKeys);
    const hasExplicit = explicitMs > 0 ? 1 : 0;
    const ms = explicitMs > 0 ? explicitMs : parseDocUpdatedMs(d);
    if (
      bestDoc === null ||
      hasExplicit > bestHasExplicit ||
      (hasExplicit === bestHasExplicit && ms > bestMs)
    ) {
      bestDoc = d;
      bestHasExplicit = hasExplicit;
      bestMs = ms;
    }
  }
  return bestDoc;
}

export const FREE_MON_TS_KEYS = [
  'freeMonetizationUpdatedMs',
  'freeMonetizationUpdatedAt',
  'adminUpdatedAtMs',
  'adminUpdatedAt',
  'lastAdminActionAt',
] as const;

export function readFreeMonetizationBooleanFromDoc(
  raw?: Record<string, unknown> | null
): boolean | undefined {
  if (!raw) return undefined;
  const boolValues = [
    raw.freeMonetizationEnabled,
    raw.freeMonetization,
    raw.allowFreeMonetization,
  ].filter((v): v is boolean => typeof v === 'boolean');
  if (boolValues.length === 0) return undefined;
  return boolValues.includes(false) ? false : boolValues.includes(true);
}

export function evaluateFreeMonetizationDocsList(
  docs: Array<Record<string, unknown> | null | undefined>
): { enabled?: boolean; limit?: number; updatedMs: number } {
  const candidates = docs
    .filter((d): d is Record<string, unknown> => Boolean(d))
    .map((d) => {
      const flag = readFreeMonetizationBooleanFromDoc(d);
      if (flag === undefined) return null;
      const explicitTs = getExplicitSyncTs(d, FREE_MON_TS_KEYS);
      return {
        val: flag,
        hasExplicit: explicitTs > 0 ? 1 : 0,
        ts: explicitTs > 0 ? explicitTs : parseDocUpdatedMs(d),
      };
    })
    .filter((x): x is { val: boolean; hasExplicit: number; ts: number } => Boolean(x));

  let enabled: boolean | undefined = undefined;
  let updatedMs = 0;
  if (candidates.length > 0) {
    const hasAnyExplicit = candidates.some((c) => c.hasExplicit === 1);
    const scoped = hasAnyExplicit ? candidates.filter((c) => c.hasExplicit === 1) : candidates;
    const maxTs = Math.max(...scoped.map((c) => c.ts));
    updatedMs = maxTs;
    const newestCohort = maxTs > 0 ? scoped.filter((c) => c.ts >= maxTs - 800) : scoped;
    enabled = newestCohort.some((c) => c.val === false)
      ? false
      : newestCohort.some((c) => c.val === true);
  }

  const freeLimitDoc = pickNewestDocWithField(docs, ['freePackageLimit'], FREE_MON_TS_KEYS);
  const limit =
    freeLimitDoc && typeof freeLimitDoc.freePackageLimit === 'number'
      ? freeLimitDoc.freePackageLimit
      : undefined;
  const limitMs = freeLimitDoc ? getAdminSyncDocMs(freeLimitDoc, FREE_MON_TS_KEYS) : 0;

  return {
    enabled,
    limit,
    updatedMs: Math.max(updatedMs, limitMs),
  };
}

export const GOLDEN_TS_KEYS = [
  'goldenCardUpdatedMs',
  'goldenCardUpdatedAt',
  'adminUpdatedAtMs',
  'adminUpdatedAt',
  'lastAdminActionAt',
] as const;

const GOLDEN_DOC_FIELDS = [
  'goldenCardTier',
  'goldenCardDiscountPct',
  'goldenCardDiscountPercent',
  'goldenCardShoppingLimitPKR',
  'goldenCardUsedShoppingPKR',
  'goldenCardActive',
  'goldenCardExpiresAtMs',
  'goldenCardExpiryAtMs',
  'goldenCardExpiresAt',
  'goldenCardExpiryAt',
  'goldenCardExpiry',
  'goldenCardValidUntil',
  'goldenCardValidTill',
  'goldenCardEndDate',
  'goldenCardValidFromMs',
  'goldenCardValidFrom',
  'goldenCardIssuedAt',
  'goldenCardActivatedAt',
  'goldenCardStatus',
  'goldenCardExpired',
];

function parseGoldenExpiryMsFromDoc(docData?: Record<string, unknown> | null): number {
  if (!docData) return 0;
  return Math.max(
    0,
    parseAnyTimestampMs(docData.goldenCardExpiresAtMs),
    parseAnyTimestampMs(docData.goldenCardExpiryAtMs),
    parseAnyTimestampMs(docData.goldenCardExpiresAt),
    parseAnyTimestampMs(docData.goldenCardExpiryAt),
    parseAnyTimestampMs(docData.goldenCardExpiry),
    parseAnyTimestampMs(docData.goldenCardValidUntil),
    parseAnyTimestampMs(docData.goldenCardValidTill),
    parseAnyTimestampMs(docData.goldenCardEndDate)
  );
}

function parseGoldenValidFromMsFromDoc(docData?: Record<string, unknown> | null): number {
  if (!docData) return 0;
  return Math.max(
    0,
    parseAnyTimestampMs(docData.goldenCardValidFromMs),
    parseAnyTimestampMs(docData.goldenCardValidFrom),
    parseAnyTimestampMs(docData.goldenCardIssuedAt),
    parseAnyTimestampMs(docData.goldenCardActivatedAt)
  );
}

export function normalizeGoldenCardTierFromDoc(
  docData?: Record<string, unknown> | null
): 'NONE' | 'GOLD_5' | 'VIP_GOLD_8' | undefined {
  if (!docData) return undefined;
  const rawTier = safeStr(docData.goldenCardTier).trim().toUpperCase();
  const rawStatus = safeStr(docData.goldenCardStatus).trim().toLowerCase();
  const isMarkedExpired =
    docData.goldenCardExpired === true ||
    rawStatus === 'expired' ||
    (parseGoldenExpiryMsFromDoc(docData) > 0 && parseGoldenExpiryMsFromDoc(docData) <= Date.now());
  if (rawTier === 'NONE') return 'NONE';
  if (docData.goldenCardActive === false && !isMarkedExpired) return 'NONE';
  if (rawTier === 'VIP_GOLD_8' || rawTier === 'TIER_8') return 'VIP_GOLD_8';
  if (rawTier === 'GOLD_5' || rawTier === 'TIER_5') return 'GOLD_5';
  const rawPct = docData.goldenCardDiscountPercent ?? docData.goldenCardDiscountPct;
  if (typeof rawPct === 'number' && Number.isFinite(rawPct)) {
    if (rawPct >= 8) return 'VIP_GOLD_8';
    if (rawPct >= 5) return 'GOLD_5';
    if (rawPct <= 0 && docData.goldenCardActive === undefined && !isMarkedExpired) return 'NONE';
  }
  return undefined;
}

export function evaluateGoldenCardDocsList(
  docs: Array<Record<string, unknown> | null | undefined>
): {
  goldenCardTier?: 'NONE' | 'GOLD_5' | 'VIP_GOLD_8';
  goldenCardDiscountPct?: number;
  goldenCardShoppingLimitPKR?: number;
  goldenCardUsedShoppingPKR?: number;
  goldenCardActive?: boolean;
  goldenCardExpiresAtMs?: number;
  goldenCardValidFromMs?: number;
  goldenCardStatus?: string;
  goldenCardExpired?: boolean;
  goldenCardUpdatedMs: number;
} {
  const candidates = docs
    .filter((d): d is Record<string, unknown> => Boolean(d))
    .filter((d) => GOLDEN_DOC_FIELDS.some((k) => d[k] !== undefined && d[k] !== null))
    .map((d) => {
      const explicitTs = getExplicitSyncTs(d, GOLDEN_TS_KEYS);
      return {
        doc: d,
        hasExplicit: explicitTs > 0 ? 1 : 0,
        ts: explicitTs > 0 ? explicitTs : parseDocUpdatedMs(d),
        tier: normalizeGoldenCardTierFromDoc(d),
      };
    });

  if (candidates.length === 0) {
    return { goldenCardUpdatedMs: 0 };
  }

  const hasAnyExplicit = candidates.some((c) => c.hasExplicit === 1);
  const scoped = hasAnyExplicit ? candidates.filter((c) => c.hasExplicit === 1) : candidates;
  const maxTs = Math.max(...scoped.map((c) => c.ts));
  const cohort = maxTs > 0 ? scoped.filter((c) => c.ts >= maxTs - 800) : scoped;
  const deactivatedInCohort = cohort.find(
    (c) =>
      c.tier === 'NONE' ||
      (c.doc.goldenCardActive === false &&
        c.doc.goldenCardExpired !== true &&
        safeStr(c.doc.goldenCardStatus).trim().toLowerCase() !== 'expired')
  );
  const goldenSource = (deactivatedInCohort ?? cohort[0]).doc;

  const normalizedTier = normalizeGoldenCardTierFromDoc(goldenSource);
  const rawPct = safeNum(
    goldenSource.goldenCardDiscountPercent ?? goldenSource.goldenCardDiscountPct,
    normalizedTier === 'VIP_GOLD_8' ? 8 : normalizedTier === 'GOLD_5' ? 5 : 0
  );
  const usedMax = Math.max(
    0,
    ...candidates.map((c) => safeNum(c.doc.goldenCardUsedShoppingPKR, 0))
  );
  const expiresAtMs =
    parseGoldenExpiryMsFromDoc(goldenSource) ||
    Math.max(0, ...scoped.map((c) => parseGoldenExpiryMsFromDoc(c.doc)));
  const validFromMs =
    parseGoldenValidFromMsFromDoc(goldenSource) ||
    Math.max(0, ...scoped.map((c) => parseGoldenValidFromMsFromDoc(c.doc)));
  const rawStatus = safeStr(goldenSource.goldenCardStatus).trim().toLowerCase() || undefined;
  const explicitExpired =
    goldenSource.goldenCardExpired === true || rawStatus === 'expired';

  return {
    goldenCardTier: normalizedTier,
    goldenCardDiscountPct:
      normalizedTier === 'NONE' ? 0 : Math.max(0, Math.min(100, rawPct)),
    goldenCardShoppingLimitPKR: Math.max(
      0,
      safeNum(goldenSource.goldenCardShoppingLimitPKR, 0)
    ),
    goldenCardUsedShoppingPKR: usedMax,
    goldenCardActive:
      typeof goldenSource.goldenCardActive === 'boolean'
        ? goldenSource.goldenCardActive
        : normalizedTier === 'NONE'
          ? false
          : undefined,
    goldenCardExpiresAtMs: expiresAtMs > 0 ? expiresAtMs : undefined,
    goldenCardValidFromMs: validFromMs > 0 ? validFromMs : undefined,
    goldenCardStatus: rawStatus,
    goldenCardExpired: explicitExpired ? true : undefined,
    goldenCardUpdatedMs: getAdminSyncDocMs(goldenSource, GOLDEN_TS_KEYS),
  };
}

export function resolveDocsForceLogoutMs(
  docs: Array<Record<string, unknown> | null | undefined>
): number {
  let maxLogoutMs = 0;
  for (const d of docs) {
    if (!d) continue;
    const ms = Math.max(
      0,
      parseAnyTimestampMs(d.forceLogoutAt),
      parseAnyTimestampMs(d.forceLogoutAtMs),
      parseAnyTimestampMs(d.logoutBeforeMs)
    );
    if (ms > maxLogoutMs) maxLogoutMs = ms;
  }
  return maxLogoutMs;
}

/**
 * Returns a reliable balance/unlock modification timestamp for a user/wallet doc.
 * Filters out profile-only docs (no balance fields), freshly auto-created 0-balance docs,
 * and routine login/presence pings (`lastLoginAt`/`lastActiveAt`/`metadataUpdatedAt`) so
 * Admin adjustments (both upward and downward) and real spends always win over stale mirrors.
 */
export function getTrustedBalanceUpdateMs(raw?: Record<string, unknown> | null): number {
  if (!raw) return 0;
  if (!hasAnyBalanceField(raw)) return 0;

  const explicitBalMs = parseAnyTimestampMs(
    raw.balanceUpdatedAt ??
      raw.balanceUpdatedAtMs ??
      raw.walletUpdatedAt ??
      raw.lastBalanceUpdateAt ??
      raw.adminAdjustedAt ??
      raw.adminUpdatedAtMs ??
      raw.adminUpdatedAt ??
      raw.lastAdminActionAt
  );
  if (explicitBalMs > 0) return explicitBalMs;

  const updatedMs = parseDocUpdatedMs(raw);
  if (updatedMs <= 0) return 0;

  const hasTxMarker = hasExplicitBalanceTimestampOrTx(raw);
  if (hasTxMarker) return updatedMs;

  const bal = readDocBalancePKR(raw);
  // A 0-balance doc without an explicit balance timestamp or transaction marker
  // must NEVER clobber a positive real balance on another mirror doc (e.g. during
  // login/profile sync where lastLoginAt string and updatedAt serverTimestamp skew).
  if (bal <= 0) {
    return 0;
  }

  const lastLoginMs = parseAnyTimestampMs(raw.lastLoginAt);
  const lastActiveMs = parseAnyTimestampMs(raw.lastActiveAt);
  const metadataUpdatedMs = parseAnyTimestampMs(raw.metadataUpdatedAt);
  const latestPresenceMs = Math.max(lastLoginMs, lastActiveMs, metadataUpdatedMs);
  if (latestPresenceMs > 0 && Math.abs(updatedMs - latestPresenceMs) <= 3000) {
    return 0;
  }

  return updatedMs;
}

export function resolveAuthoritativeBalanceFromDocs(
  docs: Array<Record<string, unknown> | null | undefined>
): {
  balancePKR: number;
  updatedMs: number;
  hasBalanceField: boolean;
  hasExplicitBalanceWrite: boolean;
} {
  const entries = docs
    .filter((d): d is Record<string, unknown> => Boolean(d) && hasAnyBalanceField(d))
    .map((d) => ({
      bal: readDocBalancePKR(d),
      ts: getTrustedBalanceUpdateMs(d),
      explicit: hasExplicitBalanceTimestampOrTx(d),
    }));

  if (entries.length === 0) {
    return {
      balancePKR: 0,
      updatedMs: 0,
      hasBalanceField: false,
      hasExplicitBalanceWrite: false,
    };
  }

  const maxPositive = Math.max(0, ...entries.map((e) => e.bal));
  const maxTs = Math.max(...entries.map((e) => e.ts));
  if (maxTs > 0) {
    const latestCohort = entries.filter((e) => e.ts >= maxTs - 800);
    const cohortMax = Math.max(0, ...latestCohort.map((e) => e.bal));
    const cohortHasExplicit = latestCohort.some((e) => e.explicit);
    if (cohortMax === 0 && maxPositive > 0 && !cohortHasExplicit) {
      return {
        balancePKR: maxPositive,
        updatedMs: maxTs,
        hasBalanceField: true,
        hasExplicitBalanceWrite: entries.some((e) => e.explicit && e.bal > 0),
      };
    }
    return {
      balancePKR: cohortMax,
      updatedMs: maxTs,
      hasBalanceField: true,
      hasExplicitBalanceWrite: cohortHasExplicit,
    };
  }

  return {
    balancePKR: maxPositive,
    updatedMs: 0,
    hasBalanceField: true,
    hasExplicitBalanceWrite: entries.some((e) => e.explicit),
  };
}

export function buildDownwardBalanceUpdate(
  docData: Record<string, unknown> | undefined | null,
  deductAmount: number,
  extraFields: Record<string, unknown> = {}
): Record<string, unknown> | null {
  if (!docData || !(deductAmount > 0)) return null;
  const upd: Record<string, unknown> = { ...extraFields };
  let hasDeduction = false;
  const balanceKeys = [
    'balancePKR',
    'walletBalance',
    'walletBalancePKR',
    'availableBalancePKR',
    'balance',
    'balancePkr',
    'availableBalance',
    'currentBalance',
  ] as const;

  let lowestRemaining: number | null = null;
  for (const key of balanceKeys) {
    const rawVal = docData[key];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
      const nextVal = Math.max(0, Math.round((rawVal - deductAmount) * 100) / 100);
      if (lowestRemaining === null || nextVal < lowestRemaining) {
        lowestRemaining = nextVal;
      }
    }
  }

  for (const key of balanceKeys) {
    const rawVal = docData[key];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
      const computed = Math.max(0, Math.round((rawVal - deductAmount) * 100) / 100);
      const nextVal = lowestRemaining !== null ? Math.min(rawVal, lowestRemaining, computed) : computed;
      if (nextVal < rawVal) {
        upd[key] = nextVal;
        hasDeduction = true;
      }
    }
  }

  return hasDeduction ? upd : null;
}

export function buildSyncDownwardBalanceUpdate(
  docData: Record<string, unknown> | undefined | null,
  targetNextBalance: number,
  extraFields: Record<string, unknown> = {}
): Record<string, unknown> | null {
  if (!docData) return null;
  const safeTarget = Math.max(0, Math.round(targetNextBalance * 100) / 100);
  const upd: Record<string, unknown> = { ...extraFields };
  let hasChange = false;
  const balanceKeys = [
    'balancePKR',
    'walletBalance',
    'walletBalancePKR',
    'availableBalancePKR',
    'balance',
    'balancePkr',
    'availableBalance',
    'currentBalance',
  ] as const;

  for (const key of balanceKeys) {
    const rawVal = docData[key];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > safeTarget) {
      upd[key] = safeTarget;
      hasChange = true;
    }
  }

  return hasChange || Object.keys(extraFields).length > 0 ? upd : null;
}

function readActiveAdminRoleDoc(docData?: Record<string, unknown> | null): string | null {
  if (!docData) return null;
  const isDisabled =
    docData.active === false ||
    docData.isActive === false ||
    docData.revoked === true ||
    ['inactive', 'revoked', 'disabled', 'removed'].includes(
      safeStr(docData.status).trim().toLowerCase()
    );
  if (isDisabled) return null;
  const r = normalizeStaffRole(safeStr(docData.role || docData.staffRole || docData.position).trim());
  if (
    r === 'owner' ||
    r === 'co_owner' ||
    r === 'partner' ||
    r === 'admin' ||
    r === 'sub_admin'
  ) {
    return r;
  }
  return null;
}

const ROLE_TS_KEYS = ['roleUpdatedMs', 'roleUpdatedAt', 'adminUpdatedAtMs', 'adminUpdatedAt', 'lastAdminActionAt'] as const;

/**
 * Strict authoritative role resolution across users/userAccounts and adminRoles:
 * - Permanent Owner (`ssaboor2t@gmail.com`) is always `'owner'`.
 * - A users/userAccounts doc only grants staff access when `role` is a valid staff role AND `isAdmin !== false`.
 * - If the newest Admin/role update sets `role: 'user'` and `isAdmin === false`, demotes immediately to `'user'`
 *   and clears any cached Admin role in localStorage.
 * - Otherwise an active `adminRoles` doc (`active: true` / not revoked) grants its staff role.
 */
export function resolveAuthoritativeUserRole(params: {
  accDocs: Array<Record<string, unknown> | null | undefined>;
  adminRoleDocs?: Array<Record<string, unknown> | null | undefined>;
  email?: string | null;
}): string {
  const cleanEmail = (params.email || '').trim().toLowerCase();
  if (cleanEmail === 'ssaboor2t@gmail.com' || DEFAULT_OWNER_EMAILS.includes(cleanEmail)) {
    return 'owner';
  }

  const validAccDocs = params.accDocs.filter((d): d is Record<string, unknown> => Boolean(d));
  const validAdminDocs = (params.adminRoleDocs || []).filter(
    (d): d is Record<string, unknown> => Boolean(d)
  );

  const activeAdminCandidates = validAdminDocs
    .map((d) => ({
      role: readActiveAdminRoleDoc(d),
      explicitActive: d.active === true,
      ts: getAdminSyncDocMs(d, ROLE_TS_KEYS),
    }))
    .filter((x): x is { role: string; explicitActive: boolean; ts: number } => Boolean(x.role));

  const newestActiveAdminRole =
    activeAdminCandidates.length > 0
      ? pickHighestAuthorityRole(...activeAdminCandidates.map((x) => x.role))
      : null;
  const newestActiveAdminTs = Math.max(0, ...activeAdminCandidates.map((x) => x.ts));

  const newestRoleDoc = pickNewestDocWithField(
    validAccDocs,
    ['role', 'isAdmin', 'isOwner'],
    ROLE_TS_KEYS
  );

  if (newestRoleDoc) {
    const rawDocRole = safeStr(newestRoleDoc.role).trim();
    const normDocRole = normalizeStaffRole(rawDocRole);
    const isExplicitDemotion =
      newestRoleDoc.isAdmin === false &&
      (normDocRole === 'user' || normDocRole === 'member' || !rawDocRole);
    const newestRoleExplicitTs = getExplicitSyncTs(newestRoleDoc, ROLE_TS_KEYS);
    const newestRoleTs = getAdminSyncDocMs(newestRoleDoc, ROLE_TS_KEYS);

    // If Admin explicitly set role: 'user' and isAdmin: false on the account doc,
    // honor demotion unless a strictly newer active adminRoles doc overrides it.
    if (isExplicitDemotion) {
      const hasNewerActiveAdminDoc =
        Boolean(newestActiveAdminRole) &&
        newestActiveAdminTs > newestRoleTs + 1000 &&
        newestRoleExplicitTs === 0;
      if (!hasNewerActiveAdminDoc) {
        storage.clearCachedAdminRoleSession();
        return 'user';
      }
    }

    const docIsStaff =
      newestRoleDoc.isOwner === true
        ? 'owner'
        : isStaffRole(normDocRole) && newestRoleDoc.isAdmin !== false
          ? normDocRole
          : null;

    if (docIsStaff && newestActiveAdminRole) {
      return pickHighestAuthorityRole(docIsStaff, newestActiveAdminRole);
    }
    if (newestActiveAdminRole) {
      return newestActiveAdminRole;
    }
    if (docIsStaff) {
      return docIsStaff;
    }
    storage.clearCachedAdminRoleSession();
    return 'user';
  }

  if (newestActiveAdminRole) {
    return newestActiveAdminRole;
  }

  storage.clearCachedAdminRoleSession();
  return 'user';
}

export interface FsPricingPlan {
  id: string;
  platform: string;
  name: string;
  unit: string;
  unitMultiplier?: number;
  ratePerActionPKR: number;
  basePricePKR: number;
  taxAmountPKR: number;
  taxPercent?: number;
  totalClientPricePKR: number;
  minQuantity: number;
  maxQuantity: number;
  dailyLimit: number;
  dailyLimitPerUser?: number;
  userSharePKR: number;
  earnerRewardPKR?: number;
  userRewardPKR?: number;
  rewardPKR?: number;
  isActive: boolean;
}

export interface FsActiveFeedCampaign {
  id: string;
  ownerUid?: string;
  clientEmail?: string;
  title: string;
  channelOrAppName: string;
  targetUrl: string;
  targetUrls?: string[];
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
  durationSeconds?: number;
  createdAt?: Timestamp | null;
}

export interface FsCampaign {
  id: string;
  ownerUid: string;
  title: string;
  channelOrAppName: string;
  targetUrl: string;
  targetUrls?: string[];
  serviceId: string;
  platform: string;
  targetQuantity: number;
  currentProgress: number;
  basePricePKR: number;
  taxPercent?: number;
  taxAmountPKR: number;
  boostingFeePKR: number;
  totalPayablePKR: number;
  chargedAmountPKR?: number;
  amountPaidPKR?: number;
  clientName: string;
  clientEmail?: string;
  userEmail?: string;
  paymentMethod: string;
  transactionId: string;
  senderAccountTitle: string;
  senderAccountNumber: string;
  paymentProofImage?: string;
  paymentReceiptUrl?: string;
  isBoostedCampaign: boolean;
  isGiftCampaign: boolean;
  isFreeCampaign?: boolean;
  status: string;
  autoHidden: boolean;
  originalTotalPKR?: number;
  goldenCardDiscountPct?: number;
  goldenCardDiscountPKR?: number;
  goldenCardDiscountAppliedPKR?: number;
  goldenCardTierUsed?: string;
  goldenCardQuotaUsedPKR?: number;
  voucherDiscountPKR?: number;
  paidViaWallet?: boolean;
  paymentSource?: string;
  rawStatus?: string;
  rejectionReason?: string;
  hasPurchasedMin200Package?: boolean;
  isWithdrawUnlocked?: boolean;
  depositAvailablePKR?: number;
  durationSeconds?: number;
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
  forceLogoutAtMs?: number;
  balancePKR?: number;
  balanceUpdatedMs?: number;
  hasBalanceField?: boolean;
  hasExplicitBalanceWrite?: boolean;
  freeMonetizationEnabled?: boolean;
  freePackageLimit?: number;
  freeMonetizationUpdatedMs?: number;
  goldenCardTier?: 'NONE' | 'GOLD_5' | 'VIP_GOLD_8';
  goldenCardDiscountPct?: number;
  goldenCardShoppingLimitPKR?: number;
  goldenCardUsedShoppingPKR?: number;
  goldenCardActive?: boolean;
  goldenCardExpiresAtMs?: number;
  goldenCardValidFromMs?: number;
  goldenCardStatus?: string;
  goldenCardExpired?: boolean;
  goldenCardUpdatedMs?: number;
  qualifiedReferralsCount?: number;
  totalSpentPKR?: number;
  isBuyer?: boolean;
  hasPurchasedMin200Package?: boolean;
  withdrawUnlocked?: boolean;
  unlockUpdatedMs?: number;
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
  referredByUid?: string;
  balancePKR: number;
  balanceUpdatedMs?: number;
  hasBalanceField?: boolean;
  hasExplicitBalanceWrite?: boolean;
  pendingEarningsPKR: number;
  totalEarnedPKR: number;
  approvedTasksCount: number;
  pendingTasksCount: number;
  rejectedTasksCount: number;
  todayCompletedTasks: number;
  todayLastActiveDate: string;
  totalReferralsCount: number;
  activeReferees: number;
  qualifiedReferralsCount?: number;
  referralBonusEarnedPKR: number;
  referralCommissionPKR: number;
  dailyTaskCounts: Record<string, number>;
  unfollowPenaltyCount: number;
  penaltyFinesPKR: number;
  totalFinesDeductedPKR: number;
  isSuspended?: boolean;
  forceLogoutAtMs?: number;
  hasPurchasedMin200Package: boolean;
  withdrawUnlocked?: boolean;
  unlockUpdatedMs?: number;
  depositedBalancePKR?: number;
  referredUsersCount: number;
  referredBuyersCount: number;
  goldenCardTier?: 'NONE' | 'GOLD_5' | 'VIP_GOLD_8';
  goldenCardDiscountPct: number;
  goldenCardShoppingLimitPKR: number;
  goldenCardUsedShoppingPKR: number;
  goldenCardActive?: boolean;
  goldenCardExpiresAtMs?: number;
  goldenCardValidFromMs?: number;
  goldenCardStatus?: string;
  goldenCardExpired?: boolean;
  goldenCardUpdatedMs?: number;
  freeMonetizationEnabled?: boolean;
  freePackageLimit?: number;
  freeMonetizationUpdatedMs?: number;
  returnVoucherBalancePKR: number;
  promo10kBonusClaimed: boolean;
}

export interface FsReferral {
  id: string;
  refereeUid: string;
  refereeName: string;
  referrerUid: string;
  referralCode: string;
  status: 'active' | 'qualified' | 'pending';
  isActive: boolean;
  referralBonusEarnedPKR: number;
  approvedTasksCount: number;
  createdAt?: Timestamp | null;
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
  rejectionReason?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

const CANONICAL_SESSION_STORAGE_KEY = 'boss_social_canonical_session_map_v1';
let activeCanonicalUidState: string | null = null;
let activeCanonicalEmailState: string | null = null;
let activeLinkedUidsSet = new Set<string>();

function isValidCanonicalUidStr(val?: string | null): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return Boolean(trimmed) && !trimmed.includes('@') && /^[a-zA-Z0-9_:-]{3,160}$/.test(trimmed);
}

function normalizeEmailKey(val?: unknown): string {
  return typeof val === 'string' ? val.trim().toLowerCase() : '';
}

function readDocEmailLower(raw?: Record<string, unknown> | null): string {
  if (!raw) return '';
  return normalizeEmailKey(raw.email || raw.userEmail);
}

function docMatchesExpectedEmail(
  raw: Record<string, unknown> | null | undefined,
  expectedEmailLower: string
): boolean {
  if (!raw) return false;
  if (!expectedEmailLower) return true;
  const docEmail = readDocEmailLower(raw);
  return !docEmail || docEmail === expectedEmailLower;
}

function hydrateCanonicalSessionMapping(): void {
  if (activeCanonicalUidState && isValidCanonicalUidStr(activeCanonicalUidState)) return;
  activeCanonicalUidState = null;
  activeCanonicalEmailState = null;
  try {
    const raw = window.localStorage.getItem(CANONICAL_SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      canonicalUid?: unknown;
      email?: unknown;
      linkedUids?: unknown;
    };
    const storedEmail = normalizeEmailKey(parsed.email);
    const fbEmail = normalizeEmailKey(auth.currentUser?.email);
    if (fbEmail && storedEmail && storedEmail !== fbEmail) {
      // Stale mapping from another Gmail on the same device — discard immediately
      window.localStorage.removeItem(CANONICAL_SESSION_STORAGE_KEY);
      return;
    }
    if (typeof parsed.canonicalUid === 'string' && isValidCanonicalUidStr(parsed.canonicalUid)) {
      activeCanonicalUidState = parsed.canonicalUid.trim();
      activeCanonicalEmailState = storedEmail || null;
      const set = new Set<string>([activeCanonicalUidState]);
      if (Array.isArray(parsed.linkedUids)) {
        for (const item of parsed.linkedUids) {
          if (typeof item === 'string' && isValidCanonicalUidStr(item)) set.add(item.trim());
        }
      }
      activeLinkedUidsSet = set;
    } else {
      window.localStorage.removeItem(CANONICAL_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage read issues
  }
}

export function setCanonicalSessionMapping(
  canonicalUid: string,
  linkedUids: readonly string[] = [],
  email?: string | null
): void {
  const cleanCanon = canonicalUid.trim();
  if (!isValidCanonicalUidStr(cleanCanon)) return;
  const fbEmail = normalizeEmailKey(auth.currentUser?.email);
  const cleanEmail = normalizeEmailKey(email) || fbEmail || activeCanonicalEmailState || '';
  const isEmailSwitch = Boolean(
    activeCanonicalEmailState && cleanEmail && activeCanonicalEmailState !== cleanEmail
  );
  activeCanonicalUidState = cleanCanon;
  activeCanonicalEmailState = cleanEmail || null;
  const nextSet = new Set<string>([cleanCanon]);
  if (auth.currentUser?.uid && (!cleanEmail || !fbEmail || fbEmail === cleanEmail)) {
    nextSet.add(auth.currentUser.uid);
  }
  if (!isEmailSwitch) {
    for (const id of linkedUids) {
      const trimmed = typeof id === 'string' ? id.trim() : '';
      if (isValidCanonicalUidStr(trimmed)) nextSet.add(trimmed);
    }
  }
  activeLinkedUidsSet = nextSet;
  try {
    window.localStorage.setItem(
      CANONICAL_SESSION_STORAGE_KEY,
      JSON.stringify({
        canonicalUid: cleanCanon,
        email: cleanEmail || undefined,
        linkedUids: Array.from(nextSet),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function clearCanonicalSessionMapping(): void {
  activeCanonicalUidState = null;
  activeCanonicalEmailState = null;
  activeLinkedUidsSet = new Set<string>();
  try {
    window.localStorage.removeItem(CANONICAL_SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

const BLOCK_LOCK_STORAGE_KEY = 'boss_account_blocked_lock_v1';
const blockedUidRegistry = new Set<string>();
const blockedEmailRegistry = new Set<string>();
let activeBlockedReasonText: string | null = null;

export interface PersistedBlockedAccountLock {
  uid?: string;
  email?: string;
  reason?: string;
  blockedAtMs: number;
}

function readRawPersistedBlockedLock(): PersistedBlockedAccountLock | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(BLOCK_LOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedBlockedAccountLock>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      uid: typeof parsed.uid === 'string' && parsed.uid.trim() ? parsed.uid.trim() : undefined,
      email: typeof parsed.email === 'string' && parsed.email.trim()
        ? parsed.email.trim().toLowerCase()
        : undefined,
      reason: typeof parsed.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim() : undefined,
      blockedAtMs: typeof parsed.blockedAtMs === 'number' ? parsed.blockedAtMs : Date.now(),
    };
  } catch {
    return null;
  }
}

export function getPersistedBlockedLockForAccount(
  uid?: string | null,
  email?: string | null
): PersistedBlockedAccountLock | null {
  const lock = readRawPersistedBlockedLock();
  if (!lock) return null;
  const cleanUid = (uid || '').trim();
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanUid && !cleanEmail) {
    return lock;
  }
  if (cleanUid && lock.uid && lock.uid === cleanUid) return lock;
  if (cleanEmail && lock.email && lock.email === cleanEmail) return lock;
  return null;
}

export function setClientBlockedState(params: {
  uid?: string | null;
  email?: string | null;
  linkedUids?: readonly string[];
  blocked: boolean;
  persist?: boolean;
  reason?: string | null;
}): void {
  const cleanUid = (params.uid || '').trim();
  const authUid = auth.currentUser?.uid && !auth.currentUser.isAnonymous ? auth.currentUser.uid : '';
  const cleanEmail = (
    params.email ||
    auth.currentUser?.email ||
    activeCanonicalEmailState ||
    ''
  )
    .trim()
    .toLowerCase();
  const allUids = Array.from(
    new Set(
      [
        cleanUid,
        authUid,
        activeCanonicalUidState || '',
        ...(params.linkedUids || []),
      ].filter((id) => Boolean(id && id.trim() && !id.startsWith('guest_')))
    )
  );

  if (params.blocked) {
    allUids.forEach((id) => blockedUidRegistry.add(id));
    if (cleanEmail) blockedEmailRegistry.add(cleanEmail);
    if (params.reason) activeBlockedReasonText = params.reason;
    if (params.persist !== false && typeof window !== 'undefined' && (cleanUid || cleanEmail)) {
      try {
        const payload: PersistedBlockedAccountLock = {
          uid: cleanUid || authUid || undefined,
          email: cleanEmail || undefined,
          reason:
            (params.reason || activeBlockedReasonText || undefined) ??
            'Admin ne aapka account temporarily block/suspend kar diya hai.',
          blockedAtMs: Date.now(),
        };
        window.localStorage.setItem(BLOCK_LOCK_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // ignore storage errors
      }
    }
    return;
  }

  allUids.forEach((id) => blockedUidRegistry.delete(id));
  if (cleanEmail) blockedEmailRegistry.delete(cleanEmail);
  activeBlockedReasonText = null;
  if (typeof window !== 'undefined') {
    const existing = readRawPersistedBlockedLock();
    if (
      existing &&
      ((!cleanUid && !cleanEmail) ||
        (existing.uid && allUids.includes(existing.uid)) ||
        (cleanEmail && existing.email === cleanEmail) ||
        (!existing.uid && !existing.email))
    ) {
      try {
        window.localStorage.removeItem(BLOCK_LOCK_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }
}

export function isCurrentAccountBlocked(
  uid?: string | null,
  email?: string | null
): boolean {
  const cleanUid = (uid || '').trim();
  const authUid = auth.currentUser?.uid && !auth.currentUser.isAnonymous ? auth.currentUser.uid : '';
  const canonUid = activeCanonicalUidState || '';
  const cleanEmail = (email || '').trim().toLowerCase();
  const authEmail = (auth.currentUser?.email || '').trim().toLowerCase();
  const canonEmail = (activeCanonicalEmailState || '').trim().toLowerCase();

  for (const id of [cleanUid, authUid, canonUid]) {
    if (id && blockedUidRegistry.has(id)) return true;
  }
  for (const em of [cleanEmail, authEmail, canonEmail]) {
    if (em && blockedEmailRegistry.has(em)) return true;
  }
  const persisted =
    getPersistedBlockedLockForAccount(cleanUid || authUid || canonUid, cleanEmail || authEmail || canonEmail);
  if (persisted) {
    return true;
  }
  return false;
}

export function assertNotBlockedAccount(
  uid?: string | null,
  email?: string | null,
  actionLabel?: string
): void {
  if (isCurrentAccountBlocked(uid, email)) {
    const baseMsg =
      activeBlockedReasonText ||
      'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.';
    throw new Error(actionLabel ? `${baseMsg} (${actionLabel})` : baseMsg);
  }
}

export function getActiveCanonicalEmail(): string | null {
  hydrateCanonicalSessionMapping();
  return activeCanonicalEmailState;
}

export function resolveActiveCanonicalUid(fallbackUid?: string | null): string {
  hydrateCanonicalSessionMapping();
  const fbUid = auth.currentUser?.uid || '';
  const fbEmail = normalizeEmailKey(auth.currentUser?.email);
  if (fbEmail && activeCanonicalEmailState && activeCanonicalEmailState !== fbEmail) {
    clearCanonicalSessionMapping();
    const safeFb = isValidCanonicalUidStr(fallbackUid) ? fallbackUid.trim() : '';
    return (fbUid || safeFb || '').trim();
  }
  if (activeCanonicalUidState && isValidCanonicalUidStr(activeCanonicalUidState)) {
    if (!fbUid || activeLinkedUidsSet.has(fbUid)) {
      return activeCanonicalUidState;
    }
  }
  const safeFallback = isValidCanonicalUidStr(fallbackUid) ? fallbackUid.trim() : '';
  return (safeFallback || fbUid || '').trim();
}

export function getActiveLinkedUids(): string[] {
  hydrateCanonicalSessionMapping();
  const fbEmail = normalizeEmailKey(auth.currentUser?.email);
  if (fbEmail && activeCanonicalEmailState && activeCanonicalEmailState !== fbEmail) {
    return auth.currentUser?.uid ? [auth.currentUser.uid] : [];
  }
  const ids = new Set<string>(activeLinkedUidsSet);
  if (auth.currentUser?.uid) ids.add(auth.currentUser.uid);
  if (activeCanonicalUidState) ids.add(activeCanonicalUidState);
  return Array.from(ids);
}

export function isCloudUserVerified(expectedUid?: string | null): boolean {
  const fbUser = auth.currentUser;
  if (!fbUser) return false;
  if (!expectedUid) return true;
  if (fbUser.uid === expectedUid) return true;
  const fbEmail = normalizeEmailKey(fbUser.email);
  hydrateCanonicalSessionMapping();
  if (
    (!fbEmail || !activeCanonicalEmailState || activeCanonicalEmailState === fbEmail) &&
    (activeCanonicalUidState === expectedUid || activeLinkedUidsSet.has(expectedUid))
  ) {
    return true;
  }
  const session = storage.getBackendAuthSession();
  if (
    session &&
    (session.userId === expectedUid || session.ownerUid === expectedUid) &&
    (!fbEmail || !session.email || normalizeEmailKey(session.email) === fbEmail)
  ) {
    return true;
  }
  const storedUser = storage.getUser();
  if (
    storedUser &&
    storedUser.userId === expectedUid &&
    (!fbEmail || !storedUser.identifier || normalizeEmailKey(storedUser.identifier) === fbEmail)
  ) {
    return true;
  }
  if (fbEmail && storage.findUidByEmail(fbEmail) === expectedUid) {
    return true;
  }
  return false;
}

export function canWriteToTargetUid(targetUid?: string | null): boolean {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.isAnonymous) return false;
  if (!targetUid) return true;
  return fbUser.uid === targetUid || targetUid === `usr_${fbUser.uid}`;
}

function requireVerifiedUid(): string {
  const user = auth.currentUser;
  if (!user) throw new Error('User must be signed in before accessing Firestore.');
  return resolveActiveCanonicalUid(user.uid) || user.uid;
}

function isPermissionDeniedError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code || '') : '';
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code.includes('permission-denied') ||
    msg.toLowerCase().includes('missing or insufficient permissions') ||
    msg.toLowerCase().includes('permission_denied')
  );
}

let userAccountsPermissionDenied = false;

export function resetUserAccountsPermissionCache(): void {
  userAccountsPermissionDenied = false;
}

// Keep snapshot listeners stably mounted for the component lifecycle without tearing down and
// recreating watch targets on every focus/visibility/idle event (which triggers Firestore ca9/b815
// watch-target races and delays Admin updates on APK/EXE/Web).
function createVisibilityAwareObserver(
  factory: () => Unsubscribe | null
): Unsubscribe {
  let currentUnsub: Unsubscribe | null = null;
  let disposed = false;

  try {
    currentUnsub = factory();
  } catch {
    currentUnsub = null;
  }

  return () => {
    if (disposed) return;
    disposed = true;
    if (currentUnsub) {
      try {
        currentUnsub();
      } catch {
        // ignore unsubscribe errors
      }
      currentUnsub = null;
    }
  };
}

const PRICING_CACHE_STORAGE_KEY = 'boss_social_pricing_catalog_cache_v2';
const LEGACY_PRICING_CACHE_KEYS = [
  'boss_social_pricing_catalog_cache_v1',
  'boss_social_rates_cache_v1',
];
const PRICING_FRESH_TTL_MS = 5 * 60 * 1000; // 5 min fresh TTL
const PRICING_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour SWR window

function mapRawToPricingPlan(id: string, raw: Record<string, unknown>): FsPricingPlan {
  const earnerRewardPKR = safeNum(raw.earnerRewardPKR ?? raw.userSharePKR ?? raw.earnerSharePKR, 0);
  const userRewardPKR = safeNum(raw.userRewardPKR, 0);
  const rewardPKR = safeNum(raw.rewardPKR, 0);
  const rateVal = safeNum(
    raw.ratePerActionPKR ??
      raw.rate ??
      raw.pricePKR ??
      raw.basePricePKR ??
      raw.price ??
      raw.amount ??
      raw.cost ??
      raw.fee,
    0
  );
  const basePriceVal = safeNum(
    raw.basePricePKR ??
      raw.ratePerActionPKR ??
      raw.rate ??
      raw.pricePKR ??
      raw.price ??
      raw.amount,
    0
  );
  const clientPriceVal = safeNum(
    raw.totalClientPricePKR ?? raw.clientPrice ?? raw.totalPrice ?? basePriceVal,
    0
  );

  const explicitEarnerShare = safeNum(
    raw.earnerRewardPKR ??
      raw.userRewardPKR ??
      raw.rewardPKR ??
      raw.userSharePKR ??
      raw.earnerSharePKR ??
      (rateVal > 0 ? rateVal * 0.5 : 0),
    0
  );

  return {
    id,
    platform: safeStr(raw.platform, 'youtube'),
    name: sanitizeServiceLabel(safeStr(raw.name, id)),
    unit: safeStr(raw.unit, 'Views'),
    unitMultiplier: typeof raw.unitMultiplier === 'number' ? raw.unitMultiplier : undefined,
    ratePerActionPKR: rateVal,
    basePricePKR: basePriceVal,
    taxAmountPKR: safeNum(raw.taxAmountPKR, 0),
    taxPercent: typeof raw.taxPercent === 'number' ? raw.taxPercent : undefined,
    totalClientPricePKR: clientPriceVal,
    minQuantity: safeNum(raw.minQuantity ?? raw.minCount ?? raw.min, 100),
    maxQuantity: safeNum(raw.maxQuantity ?? raw.maxCount ?? raw.max, 100000),
    dailyLimit: safeNum(raw.dailyLimit, 0),
    dailyLimitPerUser:
      typeof raw.dailyLimitPerUser === 'number' ? raw.dailyLimitPerUser : undefined,
    userSharePKR: explicitEarnerShare,
    earnerRewardPKR: earnerRewardPKR > 0 ? earnerRewardPKR : undefined,
    userRewardPKR: userRewardPKR > 0 ? userRewardPKR : undefined,
    rewardPKR: rewardPKR > 0 ? rewardPKR : undefined,
    isActive: raw.isActive !== false && raw.active !== false && raw.enabled !== false,
  };
}

function extractPlansFromCollectionSnapshot(
  docs: { id: string; data: () => Record<string, unknown> }[]
): FsPricingPlan[] {
  const byId = new Map<string, FsPricingPlan>();
  // Process `live_rates` last so platformSettings/live_rates always wins over platformSettings/main
  const orderedDocs = [...docs].sort((a, b) => {
    const rank = (docId: string) =>
      docId === 'live_rates' ? 2 : docId === 'main' ? 1 : 0;
    return rank(a.id) - rank(b.id);
  });

  for (const d of orderedDocs) {
    const raw = d.data();
    if (!raw || typeof raw !== 'object') continue;

    const nestedLists = [raw.plans, raw.catalog, raw.services, raw.rates, raw.pricing, raw.items];
    let parsedNested = false;

    for (const container of nestedLists) {
      if (Array.isArray(container)) {
        parsedNested = true;
        container.forEach((entry) => {
          if (entry && typeof entry === 'object') {
            const rec = entry as Record<string, unknown>;
            const sid = safeStr(rec.id || rec.serviceId || rec.key || rec.name);
            if (sid) {
              const plan = mapRawToPricingPlan(sid, rec);
              byId.set(normalizeRateKey(sid), plan);
            }
          }
        });
      } else if (container && typeof container === 'object') {
        parsedNested = true;
        Object.entries(container as Record<string, unknown>).forEach(([sid, val]) => {
          if (val && typeof val === 'object') {
            const rec = val as Record<string, unknown>;
            const plan = mapRawToPricingPlan(sid, rec);
            byId.set(normalizeRateKey(sid), plan);
          } else if (typeof val === 'number' && Number.isFinite(val)) {
            const plan = mapRawToPricingPlan(sid, { ratePerActionPKR: val });
            byId.set(normalizeRateKey(sid), plan);
          }
        });
      }
    }

    // Top-level object properties that look like explicit service rate objects (never arbitrary numeric config fields)
    const ignoredTopLevelKeys = new Set([
      'plans',
      'catalog',
      'services',
      'rates',
      'pricing',
      'items',
      'bankDetails',
      'paymentAccounts',
      'gateways',
      'announcement',
      'supportInfo',
      'featureFlags',
      'hiddenSections',
      'visibleSections',
      'hiddenServices',
      'ownerEmails',
    ]);
    Object.entries(raw).forEach(([topKey, topVal]) => {
      if (ignoredTopLevelKeys.has(topKey)) return;
      if (topVal && typeof topVal === 'object' && !Array.isArray(topVal)) {
        const rec = topVal as Record<string, unknown>;
        if (
          'ratePerActionPKR' in rec ||
          'rate' in rec ||
          'pricePKR' in rec ||
          'basePricePKR' in rec ||
          'earnerRewardPKR' in rec ||
          'userSharePKR' in rec ||
          'price' in rec
        ) {
          parsedNested = true;
          const plan = mapRawToPricingPlan(topKey, rec);
          byId.set(normalizeRateKey(topKey), plan);
        }
      }
    });

    if (
      !parsedNested &&
      (typeof raw.ratePerActionPKR === 'number' ||
        typeof raw.basePricePKR === 'number' ||
        typeof raw.userSharePKR === 'number' ||
        typeof raw.earnerRewardPKR === 'number' ||
        typeof raw.userRewardPKR === 'number' ||
        typeof raw.rewardPKR === 'number' ||
        typeof raw.rate === 'number' ||
        typeof raw.price === 'number')
    ) {
      const plan = mapRawToPricingPlan(d.id, raw);
      byId.set(normalizeRateKey(d.id), plan);
    }
  }

  return Array.from(byId.values());
}

function getPricingCacheFromStorage(
  maxAgeMs = PRICING_CACHE_TTL_MS
): { plans: FsPricingPlan[]; timestamp: number; fresh: boolean } | null {
  try {
    const swrHit = readSwrCache<FsPricingPlan[]>(
      'pricing_catalog',
      PRICING_CACHE_STORAGE_KEY,
      PRICING_FRESH_TTL_MS,
      maxAgeMs
    );
    if (swrHit && Array.isArray(swrHit.value) && swrHit.value.length > 0) {
      return {
        timestamp: swrHit.timestamp,
        fresh: swrHit.fresh,
        plans: swrHit.value.map((p) => ({
          ...p,
          name: sanitizeServiceLabel(p.name || p.id),
        })),
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export function savePricingCacheToStorage(plans: FsPricingPlan[]): void {
  try {
    LEGACY_PRICING_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
    const sanitized = plans.map((p) => ({
      ...p,
      name: sanitizeServiceLabel(p.name || p.id),
    }));
    writeSwrCache('pricing_catalog', PRICING_CACHE_STORAGE_KEY, sanitized);
  } catch {
    // ignore
  }
}

export async function fetchPricingCatalogOnce(forceRefresh = false): Promise<FsPricingPlan[]> {
  const online = isNetworkOnline();
  const path = 'pricingCatalog';

  try {
    const plans = await swrFetch<FsPricingPlan[]>({
      cacheKey: 'pricing_catalog',
      storageKey: PRICING_CACHE_STORAGE_KEY,
      freshTtlMs: PRICING_FRESH_TTL_MS,
      staleTtlMs: PRICING_CACHE_TTL_MS,
      forceRefresh,
      isOnline: online,
      isCacheable: (items) => Array.isArray(items) && items.length > 0,
      onBackgroundRevalidate: (freshPlans) => {
        if (freshPlans.length > 0 && liveRateSubscribers.size > 0) {
          liveRateSubscribers.forEach((cb) => cb(freshPlans, { source: 'firestore' }));
        }
      },
      fetcher: async () => {
        const useServerBypass = forceRefresh && online;
        const [catalogRes, liveRatesRes, mainSettingsRes] = await Promise.allSettled([
          getDocsServerFirst(query(collection(db, path), limit(25)), useServerBypass),
          getDocServerFirst(doc(db, 'platformSettings', 'live_rates'), useServerBypass),
          getDocServerFirst(doc(db, 'platformSettings', 'main'), useServerBypass),
        ]);

        const prevCache = new Map(liveRateSnapshotCache);
        if (catalogRes.status === 'fulfilled') {
          const extracted = extractPlansFromCollectionSnapshot(catalogRes.value.docs);
          if (extracted.length > 0) {
            liveRateSnapshotCache.set('pricingCatalog', extracted);
          }
        }

        const platformDocs: { id: string; data: () => Record<string, unknown> }[] = [];
        if (mainSettingsRes.status === 'fulfilled' && mainSettingsRes.value.exists()) {
          platformDocs.push({
            id: 'main',
            data: () => mainSettingsRes.value.data() as Record<string, unknown>,
          });
        }
        if (liveRatesRes.status === 'fulfilled' && liveRatesRes.value.exists()) {
          platformDocs.push({
            id: 'live_rates',
            data: () => liveRatesRes.value.data() as Record<string, unknown>,
          });
        }
        if (platformDocs.length > 0) {
          const extractedPlatform = extractPlansFromCollectionSnapshot(platformDocs);
          if (extractedPlatform.length > 0) {
            liveRateSnapshotCache.set('platformSettings', extractedPlatform);
          }
        }

        const merged =
          liveRateSnapshotCache.size > 0
            ? mergeLiveRateCollections()
            : prevCache.size > 0
              ? mergeLiveRateCollections()
              : [];

        if (merged.length > 0) {
          savePricingCacheToStorage(merged);
          return merged;
        }
        return getPricingCacheFromStorage()?.plans ?? [];
      },
    });
    return plans.map((p) => ({
      ...p,
      name: sanitizeServiceLabel(p.name || p.id),
    }));
  } catch (error) {
    if (!isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.LIST, path, false);
    }
    return getPricingCacheFromStorage()?.plans ?? [];
  }
}

type PricingCatalogListener = (
  plans: FsPricingPlan[],
  meta?: { source: 'cache' | 'firestore' }
) => void;

const liveRateSubscribers = new Set<PricingCatalogListener>();
let liveRateSnapshotCache: Map<string, FsPricingPlan[]> = new Map();
let liveRateUnsubs: Unsubscribe[] = [];
let liveRateStopTimer: number | null = null;

function mergeLiveRateCollections(): FsPricingPlan[] {
  const merged = new Map<string, FsPricingPlan>();
  const order = ['pricingCatalog', 'configs', 'settings', 'platformSettings', 'rates'];
  for (const colName of order) {
    const items = liveRateSnapshotCache.get(colName);
    if (!items) continue;
    for (const plan of items) {
      const key = normalizeRateKey(plan.id);
      const prev = merged.get(key);
      if (!prev) {
        merged.set(key, plan);
      } else {
        merged.set(key, {
          ...prev,
          name: plan.name && plan.name !== plan.id ? plan.name : prev.name,
          platform: plan.platform || prev.platform,
          unit: plan.unit || prev.unit,
          unitMultiplier:
            plan.unitMultiplier !== undefined ? plan.unitMultiplier : prev.unitMultiplier,
          ratePerActionPKR: plan.ratePerActionPKR > 0 ? plan.ratePerActionPKR : prev.ratePerActionPKR,
          basePricePKR: plan.basePricePKR > 0 ? plan.basePricePKR : prev.basePricePKR,
          userSharePKR: plan.userSharePKR > 0 ? plan.userSharePKR : prev.userSharePKR,
          earnerRewardPKR:
            plan.earnerRewardPKR && plan.earnerRewardPKR > 0
              ? plan.earnerRewardPKR
              : prev.earnerRewardPKR,
          userRewardPKR:
            plan.userRewardPKR && plan.userRewardPKR > 0
              ? plan.userRewardPKR
              : prev.userRewardPKR,
          rewardPKR:
            plan.rewardPKR && plan.rewardPKR > 0 ? plan.rewardPKR : prev.rewardPKR,
          taxPercent: plan.taxPercent !== undefined ? plan.taxPercent : prev.taxPercent,
          dailyLimit: plan.dailyLimit > 0 ? plan.dailyLimit : prev.dailyLimit,
          dailyLimitPerUser:
            plan.dailyLimitPerUser !== undefined ? plan.dailyLimitPerUser : prev.dailyLimitPerUser,
          minQuantity: plan.minQuantity > 0 ? plan.minQuantity : prev.minQuantity,
          maxQuantity: plan.maxQuantity > 0 ? plan.maxQuantity : prev.maxQuantity,
          isActive: plan.isActive,
        });
      }
    }
  }
  return Array.from(merged.values());
}

function startSharedRateListeners(): void {
  if (liveRateStopTimer !== null) {
    window.clearTimeout(liveRateStopTimer);
    liveRateStopTimer = null;
  }
  if (liveRateUnsubs.length > 0) return;

  const notifyRateUpdate = (source: 'cache' | 'firestore' = 'firestore') => {
    const merged = mergeLiveRateCollections();
    if (merged.length > 0) {
      if (source === 'firestore') {
        savePricingCacheToStorage(merged);
      }
      liveRateSubscribers.forEach((cb) => cb(merged, { source }));
    }
  };

  let mainSettingsDoc: { id: string; data: () => Record<string, unknown> } | null = null;
  let liveRatesSettingsDoc: { id: string; data: () => Record<string, unknown> } | null = null;

  const emitPlatformSettingRates = (source: 'cache' | 'firestore') => {
    const docs = [mainSettingsDoc, liveRatesSettingsDoc].filter(
      (d): d is { id: string; data: () => Record<string, unknown> } => d !== null
    );
    const extracted = extractPlansFromCollectionSnapshot(docs);
    if (extracted.length > 0) {
      liveRateSnapshotCache.set('platformSettings', extracted);
      notifyRateUpdate(source);
    }
  };

  liveRateUnsubs = [
    onSnapshot(
      query(collection(db, 'pricingCatalog'), limit(25)),
      { includeMetadataChanges: false },
      (snapshot) => {
        const extracted = extractPlansFromCollectionSnapshot(snapshot.docs);
        if (extracted.length > 0) {
          liveRateSnapshotCache.set('pricingCatalog', extracted);
          notifyRateUpdate(snapshot.metadata.fromCache ? 'cache' : 'firestore');
        }
      },
      (error) => {
        if (!isPermissionDeniedError(error)) {
          handleFirestoreError(error, OperationType.LIST, 'pricingCatalog', false);
        }
      }
    ),
    subscribeSharedDoc('platformSettings', 'main', (snap) => {
      mainSettingsDoc = snap.exists()
        ? { id: snap.id, data: () => (snap.data() || {}) as Record<string, unknown> }
        : null;
      emitPlatformSettingRates(snap.metadata.fromCache ? 'cache' : 'firestore');
    }),
    subscribeSharedDoc('platformSettings', 'live_rates', (snap) => {
      liveRatesSettingsDoc = snap.exists()
        ? { id: snap.id, data: () => (snap.data() || {}) as Record<string, unknown> }
        : null;
      emitPlatformSettingRates(snap.metadata.fromCache ? 'cache' : 'firestore');
    }),
  ];
}

function stopSharedRateListeners(): void {
  if (liveRateUnsubs.length === 0) return;
  liveRateUnsubs.forEach((unsub) => {
    try {
      unsub();
    } catch {
      // ignore
    }
  });
  liveRateUnsubs = [];
  liveRateSnapshotCache = new Map();
}

export function observePricingCatalog(onData: PricingCatalogListener): Unsubscribe {
  liveRateSubscribers.add(onData);
  // Stale-while-revalidate: immediately deliver TTL-cached pricing so UI never stalls or hammers server
  const cached = getPricingCacheFromStorage();
  if (cached?.plans.length) {
    onData(cached.plans, { source: 'cache' });
  }
  startSharedRateListeners();

  return () => {
    liveRateSubscribers.delete(onData);
    if (liveRateSubscribers.size === 0 && liveRateStopTimer === null) {
      liveRateStopTimer = window.setTimeout(() => {
        liveRateStopTimer = null;
        if (liveRateSubscribers.size === 0) {
          stopSharedRateListeners();
        }
      }, 2500);
    }
  };
}

function mapRawActiveFeedCampaignDoc(
  id: string,
  raw: Record<string, unknown>
): FsActiveFeedCampaign {
  const parsedUrls = Array.isArray(raw.targetUrls)
    ? raw.targetUrls
        .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        .map((u) => u.trim().slice(0, 1000))
        .slice(0, 10)
    : undefined;
  const primaryUrl = safeStr(raw.targetUrl) || parsedUrls?.[0] || '';
  return {
    id,
    ownerUid: safeStr(raw.ownerUid || raw.creatorUid) || undefined,
    clientEmail: safeStr(raw.clientEmail || raw.creatorEmail).toLowerCase() || undefined,
    title: sanitizeServiceLabel(safeStr(raw.title)),
    channelOrAppName: safeStr(raw.channelOrAppName),
    targetUrl: primaryUrl,
    targetUrls: parsedUrls && parsedUrls.length > 0 ? parsedUrls : undefined,
    serviceId: safeStr(raw.serviceId),
    platform: safeStr(raw.platform, 'youtube'),
    targetQuantity: safeNum(raw.targetQuantity, 1000),
    currentProgress: safeNum(raw.currentProgress ?? raw.completedCount, 0),
    userRewardPKR: safeNum(raw.userRewardPKR ?? raw.rewardPKR ?? raw.earnerRewardPKR, 0),
    status: safeStr(raw.status, 'active'),
    autoHidden: Boolean(raw.autoHidden),
    isBoostedCampaign: Boolean(raw.isBoostedCampaign),
    isGiftCampaign: Boolean(raw.isGiftCampaign),
    paymentMethod: safeStr(raw.paymentMethod),
    chargedAmountPKR: typeof raw.chargedAmountPKR === 'number' ? raw.chargedAmountPKR : undefined,
    durationSeconds:
      typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds) && raw.durationSeconds > 0
        ? Math.round(raw.durationSeconds)
        : undefined,
    createdAt: (raw.createdAt as Timestamp | null) ?? null,
  };
}

function filterAndSortActiveFeedCampaigns(
  items: FsActiveFeedCampaign[]
): FsActiveFeedCampaign[] {
  return items
    .filter(
      (i) =>
        ['active', 'approved', 'live'].includes(i.status.toLowerCase()) &&
        !i.autoHidden &&
        i.targetUrl.trim().length > 0 &&
        (i.targetQuantity <= 0 || i.currentProgress < i.targetQuantity)
    )
    .sort((a, b) => {
      if (a.isBoostedCampaign !== b.isBoostedCampaign) {
        return a.isBoostedCampaign ? -1 : 1;
      }
      return (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0);
    });
}

function mergeActiveAndCampaignFeed(
  activeItems: FsActiveFeedCampaign[],
  campaignItems: FsActiveFeedCampaign[]
): FsActiveFeedCampaign[] {
  const byId = new Map<string, FsActiveFeedCampaign>();
  // Insert campaigns fallback first so activeFeedCampaigns entries take precedence
  for (const item of campaignItems) {
    if (item.id) byId.set(item.id, item);
  }
  for (const item of activeItems) {
    if (item.id) byId.set(item.id, item);
  }
  return filterAndSortActiveFeedCampaigns(Array.from(byId.values()));
}

export async function fetchActiveFeedCampaignsOnce(
  forceRefresh = false
): Promise<FsActiveFeedCampaign[]> {
  if (!auth.currentUser) {
    await ensureFirebaseAuth().catch(() => null);
  }
  if (!auth.currentUser) return [];
  const path = 'activeFeedCampaigns';
  try {
    return await swrFetch<FsActiveFeedCampaign[]>({
      cacheKey: 'active_feed_campaigns',
      freshTtlMs: 60_000,
      staleTtlMs: 5 * 60 * 1000,
      forceRefresh,
      isOnline: isNetworkOnline(),
      fetcher: async () => {
        const activeQ = query(
          collection(db, path),
          where('status', 'in', ['active', 'ACTIVE', 'approved', 'APPROVED', 'live', 'LIVE']),
          limit(35)
        );
        // Must match firestore.rules static allow-list statuses for `campaigns`
        const campaignsQ = query(
          collection(db, 'campaigns'),
          where('status', 'in', ['active', 'ACTIVE', 'APPROVED', 'LIVE']),
          limit(35)
        );
        const [activeRes, campRes] = await Promise.allSettled([
          getDocsServerFirst(activeQ, forceRefresh && isNetworkOnline()),
          getDocsServerFirst(campaignsQ, forceRefresh && isNetworkOnline()),
        ]);
        const activeItems =
          activeRes.status === 'fulfilled'
            ? activeRes.value.docs.map((d) => mapRawActiveFeedCampaignDoc(d.id, d.data()))
            : [];
        const campItems =
          campRes.status === 'fulfilled'
            ? campRes.value.docs.map((d) => mapRawActiveFeedCampaignDoc(d.id, d.data()))
            : [];
        return mergeActiveAndCampaignFeed(activeItems, campItems);
      },
    });
  } catch (error) {
    if (!isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.LIST, path, false);
    }
    return [];
  }
}

/**
 * Real-time onSnapshot observer for `activeFeedCampaigns` + `campaigns` fallback.
 * Relies on Firestore persistent SDK cache for instant display and automatic live delta sync.
 */
export function observeActiveFeedCampaigns(
  onData: (campaigns: FsActiveFeedCampaign[]) => void
): Unsubscribe {
  let disposed = false;
  let snapUnsub: Unsubscribe | null = null;
  let campSnapUnsub: Unsubscribe | null = null;
  let authUnsub: Unsubscribe | null = null;
  let activeFeedItems: FsActiveFeedCampaign[] = [];
  let campaignFallbackItems: FsActiveFeedCampaign[] = [];

  const emitMergedFeed = () => {
    if (disposed) return;
    const merged = mergeActiveAndCampaignFeed(activeFeedItems, campaignFallbackItems);
    writeSwrCache('active_feed_campaigns', null, merged);
    onData(merged);
  };

  const attachFeed = () => {
    if (disposed || !auth.currentUser || isCurrentAccountBlocked()) return;
    if (!snapUnsub) {
      const q = query(
        collection(db, 'activeFeedCampaigns'),
        where('status', 'in', ['active', 'ACTIVE', 'approved', 'APPROVED', 'live', 'LIVE']),
        limit(35)
      );
      snapUnsub = onSnapshot(
        q,
        (snapshot) => {
          if (disposed) return;
          activeFeedItems = snapshot.docs.map((d) => mapRawActiveFeedCampaignDoc(d.id, d.data()));
          emitMergedFeed();
        },
        (error) => {
          if (!disposed && !isPermissionDeniedError(error)) {
            handleFirestoreError(error, OperationType.LIST, 'activeFeedCampaigns', false);
          }
        }
      );
    }
    if (!campSnapUnsub) {
      const campQ = query(
        collection(db, 'campaigns'),
        where('status', 'in', ['active', 'ACTIVE', 'APPROVED', 'LIVE']),
        limit(35)
      );
      campSnapUnsub = onSnapshot(
        campQ,
        (snapshot) => {
          if (disposed) return;
          campaignFallbackItems = snapshot.docs.map((d) =>
            mapRawActiveFeedCampaignDoc(d.id, d.data())
          );
          emitMergedFeed();
        },
        (error) => {
          if (!disposed && !isPermissionDeniedError(error)) {
            handleFirestoreError(error, OperationType.LIST, 'campaigns', false);
          }
        }
      );
    }
  };

  if (auth.currentUser) {
    attachFeed();
  } else {
    authUnsub = auth.onAuthStateChanged((fbUser) => {
      if (fbUser && !disposed) {
        attachFeed();
        if (authUnsub) {
          authUnsub();
          authUnsub = null;
        }
      }
    });
    void ensureFirebaseAuth().then((u) => {
      if (u && !disposed) attachFeed();
    });
  }

  return () => {
    disposed = true;
    if (snapUnsub) {
      snapUnsub();
      snapUnsub = null;
    }
    if (campSnapUnsub) {
      campSnapUnsub();
      campSnapUnsub = null;
    }
    if (authUnsub) {
      try {
        authUnsub();
      } catch {
        // ignore
      }
      authUnsub = null;
    }
  };
}

export async function fetchUserCampaignsOnce(ownerUid: string): Promise<FsCampaign[]> {
  if (!isCloudUserVerified(ownerUid) || isCurrentAccountBlocked(ownerUid)) return [];
  const path = 'campaigns';
  const authUid = auth.currentUser?.uid || '';
  const queryUids = Array.from(new Set([ownerUid, authUid].filter((v) => v.length > 0)));
  return dedupeInFlight(`user_campaigns_${ownerUid}`, async () => {
    try {
      const snaps = await Promise.allSettled(
        queryUids.flatMap((uidKey) => [
          getDocsServerFirst(query(collection(db, path), where('ownerUid', '==', uidKey), limit(25)), false),
          getDocsServerFirst(query(collection(db, path), where('userId', '==', uidKey), limit(25)), false),
        ])
      );
      const byId = new Map<string, FsCampaign>();
      for (const res of snaps) {
        if (res.status !== 'fulfilled') continue;
        for (const d of res.value.docs) {
          if (byId.has(d.id)) continue;
          const raw = d.data();
          const parsedUrls = Array.isArray(raw.targetUrls)
            ? raw.targetUrls
                .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
                .map((u) => u.trim().slice(0, 1000))
                .slice(0, 10)
            : undefined;
          const primaryUrl = safeStr(raw.targetUrl) || parsedUrls?.[0] || '';
          byId.set(d.id, {
            id: d.id,
            ownerUid: safeStr(raw.ownerUid),
            title: sanitizeServiceLabel(safeStr(raw.title)),
            channelOrAppName: safeStr(raw.channelOrAppName),
            targetUrl: primaryUrl,
            targetUrls: parsedUrls && parsedUrls.length > 0 ? parsedUrls : undefined,
            serviceId: safeStr(raw.serviceId),
            platform: safeStr(raw.platform, 'youtube'),
            targetQuantity: safeNum(raw.targetQuantity, 1000),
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
            rawStatus: safeStr(raw.status, 'pending_approval'),
            rejectionReason:
              safeStr(
                raw.rejectionReason ||
                  raw.rejectReason ||
                  raw.cancelReason ||
                  raw.cancellationReason ||
                  raw.statusReason ||
                  raw.rejectionNote ||
                  raw.reason ||
                  raw.adminNote
              ).trim() || undefined,
            paidViaWallet: Boolean(raw.paidViaWallet),
            paymentSource: typeof raw.paymentSource === 'string' ? raw.paymentSource : undefined,
            hasPurchasedMin200Package: Boolean(raw.hasPurchasedMin200Package),
            autoHidden: Boolean(raw.autoHidden),
            durationSeconds:
              typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds) && raw.durationSeconds > 0
                ? Math.round(raw.durationSeconds)
                : undefined,
            createdAt: (raw.createdAt as Timestamp | null) ?? null,
            updatedAt: (raw.updatedAt as Timestamp | null) ?? null,
          });
        }
      }
      return Array.from(byId.values()).sort(
        (a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)
      );
    } catch (error) {
      if (isCloudUserVerified(ownerUid) && !isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.LIST, path, false);
      }
      return [];
    }
  });
}

export async function createCampaignInFirestore(
  campaign: Omit<FsCampaign, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>,
  documentId?: string
): Promise<string> {
  const readyUser = await ensureFirebaseAuth().catch(() => auth.currentUser);
  if (!readyUser) {
    const authErr = new Error(
      'Auth session ready nahi hai. Barah-e-karam Google Sign-In karein aur dubara submit karein.'
    ) as Error & { code?: string };
    authErr.code = 'unauthenticated';
    console.error('[CampaignCreate] Blocked before write: auth.currentUser is null after ensureFirebaseAuth()');
    throw authErr;
  }
  if (readyUser.isAnonymous) {
    const anonErr = new Error(
      'Campaign create karne ke liye verified Google account se sign-in zaroori hai (anonymous session allowed nahi).'
    ) as Error & { code?: string };
    anonErr.code = 'permission-denied';
    console.error('[CampaignCreate] Blocked before write: anonymous Firebase user', {
      uid: readyUser.uid,
    });
    throw anonErr;
  }
  await readyUser.getIdToken().catch(() => null);
  const uid = requireVerifiedUid();
  assertNotBlockedAccount(uid, campaign.userEmail || campaign.clientEmail);
  const authUid = readyUser.uid;
  const safeDocId =
    documentId && /^[a-zA-Z0-9_-]+$/.test(documentId)
      ? documentId
      : `cmp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const docRef = doc(db, 'campaigns', safeDocId);
  const cleanTargetUrls = Array.isArray(campaign.targetUrls)
    ? campaign.targetUrls
        .filter((u): u is string => typeof u === 'string' && u.trim().length >= 4)
        .map((u) => u.trim().slice(0, 1000))
        .slice(0, 10)
    : [];
  const primaryUrl = (cleanTargetUrls[0] || campaign.targetUrl).slice(0, 1000);
  const isFreeCampaign =
    Boolean(campaign.isFreeCampaign) ||
    Boolean(campaign.isGiftCampaign) ||
    campaign.paymentMethod === 'FREE_MONETIZATION' ||
    campaign.totalPayablePKR === 0;
  const resolvedEmail = (campaign.userEmail || campaign.clientEmail || auth.currentUser?.email || '')
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const resolvedTid = isFreeCampaign
    ? (campaign.transactionId && campaign.transactionId.trim().toUpperCase().startsWith('FREE-')
        ? campaign.transactionId.trim()
        : `FREE-${Date.now()}`
      ).slice(0, 120)
    : campaign.transactionId.slice(0, 120);
  const resolvedPaymentMethod = isFreeCampaign
    ? 'FREE_MONETIZATION'
    : campaign.paymentMethod.slice(0, 80);
  const resolvedAmountPKR = isFreeCampaign
    ? 0
    : Math.max(0, campaign.amountPaidPKR ?? campaign.chargedAmountPKR ?? campaign.totalPayablePKR);

  const payload: Record<string, unknown> = {
    ownerUid: authUid,
    userId: authUid,
    uid: authUid,
    promoterUid: authUid,
    ...(uid !== authUid ? { canonicalUid: uid } : {}),
    userEmail: resolvedEmail,
    title: campaign.title.slice(0, 180),
    channelOrAppName: (campaign.channelOrAppName || '@BossClient').slice(0, 140),
    targetUrl: primaryUrl,
    serviceId: campaign.serviceId.slice(0, 80),
    platform: campaign.platform.slice(0, 60),
    targetQuantity: Math.max(1, Math.round(campaign.targetQuantity)),
    currentProgress: 0,
    basePricePKR: isFreeCampaign ? 0 : campaign.basePricePKR,
    taxAmountPKR: isFreeCampaign ? 0 : campaign.taxAmountPKR,
    boostingFeePKR: isFreeCampaign ? 0 : campaign.boostingFeePKR,
    totalPayablePKR: isFreeCampaign ? 0 : campaign.totalPayablePKR,
    chargedAmountPKR: resolvedAmountPKR,
    amountPaidPKR: resolvedAmountPKR,
    clientName: (campaign.clientName || campaign.senderAccountTitle).slice(0, 120),
    paymentMethod: resolvedPaymentMethod,
    transactionId: resolvedTid,
    senderAccountTitle: campaign.senderAccountTitle.slice(0, 120),
    senderAccountNumber: campaign.senderAccountNumber.slice(0, 80),
    isBoostedCampaign: Boolean(campaign.isBoostedCampaign),
    isGiftCampaign: isFreeCampaign,
    isFreeCampaign,
    status: 'pending_approval',
    approvalStatus: 'pending_approval',
    autoHidden: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanTargetUrls.length > 0) {
    payload.targetUrls = cleanTargetUrls;
  }
  if (typeof campaign.taxPercent === 'number') {
    payload.taxPercent = isFreeCampaign ? 0 : campaign.taxPercent;
  }
  if (resolvedEmail) payload.clientEmail = resolvedEmail;
  if (campaign.paymentProofImage && campaign.paymentProofImage.length <= 650000) {
    payload.paymentProofImage = campaign.paymentProofImage;
  }
  if (campaign.paymentReceiptUrl && campaign.paymentReceiptUrl.length <= 1000) {
    payload.paymentReceiptUrl = campaign.paymentReceiptUrl;
  }
  if (typeof campaign.originalTotalPKR === 'number' && campaign.originalTotalPKR >= 0) {
    payload.originalTotalPKR = campaign.originalTotalPKR;
    payload.displayOriginalPricePKR = campaign.originalTotalPKR;
  }
  if (typeof campaign.goldenCardDiscountPct === 'number' && campaign.goldenCardDiscountPct > 0) {
    payload.goldenCardDiscountPct = campaign.goldenCardDiscountPct;
    payload.goldenCardDiscountPercent = campaign.goldenCardDiscountPct;
  }
  if (typeof campaign.goldenCardDiscountPKR === 'number' && campaign.goldenCardDiscountPKR > 0) {
    payload.goldenCardDiscountPKR = campaign.goldenCardDiscountPKR;
  }
  const appliedDiscountPKR =
    typeof campaign.goldenCardDiscountAppliedPKR === 'number' &&
    campaign.goldenCardDiscountAppliedPKR > 0
      ? Math.round(campaign.goldenCardDiscountAppliedPKR * 100) / 100
      : typeof campaign.goldenCardDiscountPKR === 'number' && campaign.goldenCardDiscountPKR > 0
        ? Math.round(campaign.goldenCardDiscountPKR * 100) / 100
        : 0;
  if (appliedDiscountPKR > 0) {
    payload.goldenCardDiscountAppliedPKR = appliedDiscountPKR;
  }
  if (campaign.goldenCardTierUsed === 'tier_5' || campaign.goldenCardTierUsed === 'tier_8') {
    payload.goldenCardTierUsed = campaign.goldenCardTierUsed;
  }
  const quotaUsedPKR =
    typeof campaign.goldenCardQuotaUsedPKR === 'number' && campaign.goldenCardQuotaUsedPKR > 0
      ? Math.round(campaign.goldenCardQuotaUsedPKR * 100) / 100
      : 0;
  if (quotaUsedPKR > 0) {
    payload.goldenCardQuotaUsedPKR = quotaUsedPKR;
  }
  const voucherUsedPKR =
    typeof campaign.voucherDiscountPKR === 'number' && campaign.voucherDiscountPKR > 0
      ? Math.round(campaign.voucherDiscountPKR * 100) / 100
      : 0;
  if (voucherUsedPKR > 0) {
    payload.voucherDiscountPKR = voucherUsedPKR;
    payload.isVoucherCampaign = true;
    payload.hasVoucherDiscount = true;
    payload.referralCommissionEligible = false;
    payload.referralCommissionPercent = 0;
    payload.referralCommissionPKR = 0;
  } else {
    payload.isVoucherCampaign = false;
    payload.hasVoucherDiscount = false;
  }
  const isWalletPayment = Boolean(campaign.paidViaWallet) && campaign.totalPayablePKR > 0;
  const isDepositWalletPayment =
    isWalletPayment &&
    (campaign.paymentSource === 'WALLET_DEPOSIT' || resolvedPaymentMethod === 'Deposit Wallet');
  const qualifiesMin200 = !isFreeCampaign && resolvedAmountPKR >= 200;
  if (isWalletPayment) {
    payload.paidViaWallet = true;
    payload.paymentSource = isDepositWalletPayment ? 'WALLET_DEPOSIT' : 'WALLET_TOTAL';
    if (qualifiesMin200) {
      payload.hasPurchasedMin200Package = true;
      payload.isWithdrawUnlocked = true;
    }
  } else if (qualifiesMin200) {
    payload.hasPurchasedMin200Package = true;
  }
  if (typeof campaign.durationSeconds === 'number' && Number.isFinite(campaign.durationSeconds) && campaign.durationSeconds > 0) {
    const roundedDur = Math.round(campaign.durationSeconds);
    payload.durationSeconds = roundedDur;
    payload.watchDuration = roundedDur;
  }

  // Calculate live referral rates for campaign (0% if voucher used or free, 10% Normal, 15% Admin/Partner)
  if (voucherUsedPKR <= 0 && !isFreeCampaign && resolvedAmountPKR > 0) {
    let promoterReferrerUid = '';
    try {
      const uSnap = await getDoc(doc(db, 'users', authUid));
      if (uSnap.exists()) {
        promoterReferrerUid = safeStr(uSnap.get('referrerUid') || uSnap.get('referredByUid')).trim();
      }
    } catch {
      // ignore
    }
    if (!promoterReferrerUid && uid !== authUid) {
      try {
        const cSnap = await getDoc(doc(db, 'users', uid));
        if (cSnap.exists()) {
          promoterReferrerUid = safeStr(cSnap.get('referrerUid') || cSnap.get('referredByUid')).trim();
        }
      } catch {
        // ignore
      }
    }

    const settings = getCachedPlatformMainSettings();
    let campaignRefPercent = 0;
    let campaignCommissionPKR = 0;
    if (promoterReferrerUid && promoterReferrerUid !== authUid && promoterReferrerUid !== uid) {
      const refRole = await getReferrerAuthorityRole(promoterReferrerUid);
      campaignRefPercent = refRole === 'admin_partner'
        ? (settings.adminCampaignRefPercent ?? 15)
        : (settings.normalCampaignRefPercent ?? 10);
      campaignCommissionPKR = Math.round(resolvedAmountPKR * (campaignRefPercent / 100) * 100) / 100;
    }
    payload.referrerUid = promoterReferrerUid || null;
    payload.referralCommissionPercent = campaignRefPercent;
    payload.referralCommissionPKR = campaignCommissionPKR;
    payload.referralCommissionEligible = campaignCommissionPKR > 0;
  }

  const rawTid = (campaign.transactionId || '').trim();
  const normalizedTid = rawTid
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 100);
  const isPaidWithTid =
    !isFreeCampaign &&
    !isWalletPayment &&
    campaign.totalPayablePKR > 0 &&
    !rawTid.toUpperCase().startsWith('FREE-') &&
    normalizedTid.length >= 4;

  try {
    if (isPaidWithTid) {
      const tidRef = doc(db, 'usedTransactionIds', normalizedTid);
      try {
        const existingTid = await getDoc(tidRef);
        if (existingTid.exists()) {
          throw new Error(
            `Duplicate Transaction ID (${rawTid}): This TID has already been used for another campaign or escrow deal.`
          );
        }
      } catch (checkErr) {
        if (checkErr instanceof Error && checkErr.message.startsWith('Duplicate Transaction ID')) {
          throw checkErr;
        }
      }
    }

    const needsAtomicTx = isPaidWithTid || isWalletPayment || quotaUsedPKR > 0 || voucherUsedPKR > 0;
    if (needsAtomicTx) {
      const deductAmount = Math.round(campaign.totalPayablePKR * 100) / 100;
      const unlockNowMs = Date.now();
      const txId = `wtx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

      const walletRef = doc(db, 'userWallets', uid);
      const authMirrorUid = auth.currentUser?.uid;
      const cleanClientEmail = (campaign.clientEmail || auth.currentUser?.email || '').trim().toLowerCase();
      const candidateMirrorRefs = isWalletPayment
        ? [
            doc(db, 'wallets', uid),
            doc(db, 'users', uid),
            doc(db, 'userAccounts', uid),
            doc(db, 'userAccounts', `usr_${uid}`),
            ...(cleanClientEmail && cleanClientEmail !== uid ? [doc(db, 'wallets', cleanClientEmail)] : []),
            ...(authMirrorUid && authMirrorUid !== uid
              ? [
                  doc(db, 'userWallets', authMirrorUid),
                  doc(db, 'wallets', authMirrorUid),
                  doc(db, 'users', authMirrorUid),
                  doc(db, 'userAccounts', authMirrorUid),
                ]
              : []),
          ]
        : [];
      const seenPaths = new Set<string>([walletRef.path]);
      const mirrorRefs = candidateMirrorRefs.filter((r) => {
        if (seenPaths.has(r.path)) return false;
        seenPaths.add(r.path);
        return true;
      });

      await runTransaction(db, async (tx) => {
        // ---- PHASE 1: ALL READS FIRST ----
        let tidRef: ReturnType<typeof doc> | null = null;
        if (isPaidWithTid) {
          tidRef = doc(db, 'usedTransactionIds', normalizedTid);
          const tidSnap = await tx.get(tidRef);
          if (tidSnap.exists()) {
            throw new Error(
              `Duplicate Transaction ID (${rawTid}): This TID has already been used for another campaign or escrow deal.`
            );
          }
        }

        const shouldReadWallet = isWalletPayment || quotaUsedPKR > 0 || voucherUsedPKR > 0;
        const walletSnap = shouldReadWallet ? await tx.get(walletRef) : null;
        const walletData = walletSnap && walletSnap.exists() ? (walletSnap.data() as Record<string, unknown>) : {};

        const mirrorSnaps = isWalletPayment
          ? await Promise.all(
              mirrorRefs.map((ref) =>
                tx.get(ref).catch(() => null)
              )
            )
          : [];

        // ---- PHASE 2: VALIDATE ----
        const walletUpdate: Record<string, unknown> = {
          lastCampaignId: safeDocId,
          updatedAt: serverTimestamp(),
        };

        if (isWalletPayment) {
          const existingMirrorDatas = mirrorSnaps
            .map((s) => (s && s.exists() ? (s.data() as Record<string, unknown>) : null))
            .filter((d): d is Record<string, unknown> => Boolean(d));
          const authoritative = resolveAuthoritativeBalanceFromDocs([
            walletSnap && walletSnap.exists() ? walletData : null,
            ...existingMirrorDatas,
          ]);
          const maxAvailable = authoritative.balancePKR;

          if (isDepositWalletPayment) {
            const docDepositField =
              typeof walletData.depositedBalancePKR === 'number' && Number.isFinite(walletData.depositedBalancePKR)
                ? walletData.depositedBalancePKR
                : typeof walletData.depositBalancePKR === 'number' && Number.isFinite(walletData.depositBalancePKR)
                  ? walletData.depositBalancePKR
                  : typeof walletData.verifiedDepositBalancePKR === 'number' && Number.isFinite(walletData.verifiedDepositBalancePKR)
                    ? walletData.verifiedDepositBalancePKR
                    : undefined;
            const callerDepositCap =
              typeof campaign.depositAvailablePKR === 'number' && Number.isFinite(campaign.depositAvailablePKR)
                ? Math.max(0, campaign.depositAvailablePKR)
                : maxAvailable;
            const availableDeposit = Math.min(
              maxAvailable,
              docDepositField !== undefined ? Math.max(0, docDepositField) : callerDepositCap
            );

            if (availableDeposit + 0.001 < deductAmount) {
              throw new Error(
                `Insufficient Deposit Balance (Available: Rs. ${availableDeposit.toFixed(2)}, Required: Rs. ${deductAmount.toFixed(2)}).`
              );
            }

            if (docDepositField !== undefined) {
              walletUpdate.depositedBalancePKR = Math.max(
                0,
                Math.round((docDepositField - deductAmount) * 100) / 100
              );
            }
          } else if (maxAvailable + 0.001 < deductAmount) {
            throw new Error(
              `Insufficient Wallet Balance (Available: Rs. ${maxAvailable.toFixed(2)}, Required: Rs. ${deductAmount.toFixed(2)}).`
            );
          }

          const nextBalance = Math.max(0, Math.round((maxAvailable - deductAmount) * 100) / 100);
          walletUpdate.lastWalletTxId = txId;
          walletUpdate.balanceUpdatedAt = serverTimestamp();

          const primaryWalletUpd = buildSyncDownwardBalanceUpdate(walletData, nextBalance, {});
          if (primaryWalletUpd) {
            Object.assign(walletUpdate, primaryWalletUpd);
          }

          if (qualifiesMin200) {
            walletUpdate.hasPurchasedMin200Package = true;
            walletUpdate.isWithdrawUnlocked = true;
            walletUpdate.withdrawUnlocked = true;
            walletUpdate.unlockUpdatedMs = unlockNowMs;
            walletUpdate.unlockUpdatedAt = serverTimestamp();
          }

          // ---- PHASE 3: ALL WRITES ----
          const txRef = doc(db, 'walletTransactions', txId);
          tx.set(txRef, {
            id: txId,
            userId: authUid,
            userEmail: resolvedEmail,
            ownerUid: uid,
            type: 'debit',
            amountPKR: deductAmount,
            source: 'campaign_order',
            campaignId: safeDocId,
            campaignTitle: campaign.title.slice(0, 140),
            paymentMethod: resolvedPaymentMethod,
            paymentSource: isDepositWalletPayment ? 'WALLET_DEPOSIT' : 'WALLET_TOTAL',
            description: `Campaign Promotion: ${campaign.title.slice(0, 80)}`,
            hasPurchasedMin200Package: qualifiesMin200,
            createdAt: serverTimestamp(),
          });

          mirrorSnaps.forEach((snap, idx) => {
            if (!snap || !snap.exists()) return;
            const docData = snap.data() as Record<string, unknown>;
            const extraFields: Record<string, unknown> = {
              lastCampaignId: safeDocId,
              lastWalletTxId: txId,
              balanceUpdatedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (qualifiesMin200) {
              extraFields.hasPurchasedMin200Package = true;
              extraFields.isWithdrawUnlocked = true;
              extraFields.withdrawUnlocked = true;
              extraFields.unlockUpdatedMs = unlockNowMs;
              extraFields.unlockUpdatedAt = serverTimestamp();
            }
            const upd = buildSyncDownwardBalanceUpdate(docData, nextBalance, extraFields);
            if (upd) {
              tx.update(mirrorRefs[idx], upd);
            }
          });
        }

        if (voucherUsedPKR > 0) {
          const currentVoucher = safeNum(walletData.returnVoucherBalancePKR, 0);
          if (currentVoucher + 0.001 < voucherUsedPKR) {
            throw new Error(
              `Insufficient Return Voucher balance (Available: Rs. ${currentVoucher.toFixed(2)}, Requested: Rs. ${voucherUsedPKR.toFixed(2)}).`
            );
          }
          walletUpdate.returnVoucherBalancePKR = Math.max(
            0,
            Math.round((currentVoucher - voucherUsedPKR) * 100) / 100
          );
        }

        if (tidRef) {
          tx.set(tidRef, {
            tid: normalizedTid,
            rawTransactionId: rawTid.slice(0, 120),
            source: 'campaign_order',
            refId: safeDocId,
            userId: authUid,
            userEmail: (campaign.clientEmail || auth.currentUser?.email || '')
              .trim()
              .toLowerCase()
              .slice(0, 160),
            amountPKR: campaign.totalPayablePKR,
            paymentMethod: campaign.paymentMethod.slice(0, 80),
            createdAt: serverTimestamp(),
          });
        }

        if (walletSnap && walletSnap.exists() && Object.keys(walletUpdate).length > 0) {
          tx.update(walletRef, walletUpdate);
        }

        tx.set(docRef, payload);
      });
      return safeDocId;
    }

    await setDoc(docRef, payload);
    return safeDocId;
  } catch (error) {
    const errCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    const errMsg = error instanceof Error ? error.message : String(error || 'Unknown error');
    const path = `campaigns/${safeDocId}`;
    handleFirestoreError(error, OperationType.CREATE, path, false);
    console.error('[CampaignCreate] Firestore write diagnostic:', {
      code: errCode || 'unknown',
      message: errMsg,
      path,
      authUid: auth.currentUser?.uid ?? null,
      authEmail: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      payloadOwnerUid: payload.ownerUid,
      payloadUserId: payload.userId,
      status: payload.status,
      paymentMethod: payload.paymentMethod,
      isFreeCampaign,
      isWalletPayment,
      totalPayablePKR: payload.totalPayablePKR,
      amountPaidPKR: payload.amountPaidPKR,
    });
    if (isPermissionDeniedError(error)) {
      const diagErr = new Error(
        `Permission denied (${path}): Auth uid=${auth.currentUser?.uid ?? 'none'}, email=${auth.currentUser?.email ?? 'none'}, mode=${isFreeCampaign ? 'FREE' : isWalletPayment ? 'WALLET' : 'BANK'}. Session refresh/re-login kar ke dubara try karein.`
      ) as Error & { code?: string };
      diagErr.code = 'permission-denied';
      throw diagErr;
    }
    throw error;
  }
}

export async function verifyCampaignTaskBeforeSubmission(params: {
  campaignId: string;
  taskId: string;
  currentUserUid: string;
  currentUserEmail?: string | null;
}): Promise<{ valid: boolean; reason?: string; alreadyCompleted?: boolean }> {
  const cleanUid = params.currentUserUid.trim();
  const cleanEmail = (params.currentUserEmail || '').trim().toLowerCase();
  const cleanCampaignId = params.campaignId.trim();

  if (!cleanUid || !cleanCampaignId || isCurrentAccountBlocked(cleanUid, cleanEmail)) {
    return {
      valid: false,
      reason: isCurrentAccountBlocked(cleanUid, cleanEmail)
        ? 'Account blocked by Admin — reward blocked'
        : 'No active task available — reward blocked',
    };
  }

  let validatedCampaign = false;

  // 1. Live Firestore check on campaigns/{campaignId}
  try {
    const cmpSnap = await getDoc(doc(db, 'campaigns', cleanCampaignId));
    if (cmpSnap.exists()) {
      const data = cmpSnap.data();
      const status = safeStr(data.status).toLowerCase();
      const owner = safeStr(data.ownerUid || data.creatorUid || data.userId || data.promoterUid);
      const ownerEmail = safeStr(data.clientEmail || data.creatorEmail || data.userEmail).toLowerCase();
      const completed = safeNum(data.completedCount ?? data.currentProgress, 0);
      const target = safeNum(data.targetQuantity, 0);
      const callerAuthUid = auth.currentUser?.uid || '';

      if (
        !['active', 'approved', 'live'].includes(status) ||
        Boolean(data.autoHidden) ||
        (owner && (owner === cleanUid || (callerAuthUid && owner === callerAuthUid))) ||
        (cleanEmail && ownerEmail && ownerEmail === cleanEmail) ||
        (target > 0 && completed >= target)
      ) {
        return { valid: false, reason: 'No active task available — reward blocked' };
      }
      validatedCampaign = true;
    }
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      return { valid: false, reason: 'No active task available — reward blocked' };
    }
  }

  // 2. Live Firestore check on activeFeedCampaigns/{campaignId}
  try {
    const feedSnap = await getDoc(doc(db, 'activeFeedCampaigns', cleanCampaignId));
    if (feedSnap.exists()) {
      const data = feedSnap.data();
      const status = safeStr(data.status).toLowerCase();
      const owner = safeStr(data.ownerUid || data.creatorUid || data.userId || data.promoterUid);
      const ownerEmail = safeStr(data.clientEmail || data.creatorEmail || data.userEmail).toLowerCase();
      const completed = safeNum(data.completedCount ?? data.currentProgress, 0);
      const target = safeNum(data.targetQuantity, 0);
      const callerAuthUid = auth.currentUser?.uid || '';

      if (
        !['active', 'approved', 'live'].includes(status) ||
        Boolean(data.autoHidden) ||
        (owner && (owner === cleanUid || (callerAuthUid && owner === callerAuthUid))) ||
        (cleanEmail && ownerEmail && ownerEmail === cleanEmail) ||
        (target > 0 && completed >= target)
      ) {
        return { valid: false, reason: 'No active task available — reward blocked' };
      }
      validatedCampaign = true;
    } else if (!validatedCampaign) {
      return { valid: false, reason: 'No active task available — reward blocked' };
    }
  } catch {
    if (!validatedCampaign) {
      return { valid: false, reason: 'No active task available — reward blocked' };
    }
  }

  if (!validatedCampaign) {
    return { valid: false, reason: 'No active task available — reward blocked' };
  }

  // 3. Enforce permanent 1 User = 1 Task constraint via live Firestore taskSubmissions & user docs
  const alreadyDone = await hasUserSubmittedCampaignOnce({
    uid: cleanUid,
    email: cleanEmail,
    campaignId: cleanCampaignId,
    taskId: params.taskId,
  });
  if (alreadyDone) {
    return {
      valid: false,
      alreadyCompleted: true,
      reason: 'You have already completed this task!',
    };
  }

  return { valid: true };
}

function isBlockingSubmissionStatus(rawStatus: unknown): boolean {
  const st = safeStr(rawStatus).trim().toUpperCase();
  if (!st) return true;
  if (st === 'REJECTED') return false;
  return (
    st === 'PENDING' ||
    st === 'PENDING_VERIFICATION' ||
    st === 'APPROVED' ||
    st === 'UNDER_REVIEW' ||
    st === 'COMPLETED' ||
    st === 'IN_REVIEW'
  );
}

function expandTaskKeyVariants(rawId: string, out: Set<string>): void {
  const clean = rawId.trim();
  if (!clean) return;
  out.add(clean);
  if (clean.startsWith('campaign_')) {
    const bare = clean.replace(/^campaign_/, '').trim();
    if (bare) out.add(bare);
  } else {
    out.add(`campaign_${clean}`);
  }
}

export async function hasUserSubmittedCampaignOnce(params: {
  uid: string;
  email?: string | null;
  campaignId: string;
  taskId?: string;
}): Promise<boolean> {
  const cleanUid = params.uid.trim();
  const cleanEmail = (params.email || '').trim().toLowerCase();
  const cleanCampaignId = params.campaignId.trim();
  const cleanTaskId = (params.taskId || '').trim();
  if (!cleanUid || !cleanCampaignId) return false;

  const targetKeys = new Set<string>();
  expandTaskKeyVariants(cleanCampaignId, targetKeys);
  if (cleanTaskId) expandTaskKeyVariants(cleanTaskId, targetKeys);

  // 1. Direct compound query: taskSubmissions where userId == uid AND campaignId == campaignId
  try {
    const exactQ = query(
      collection(db, 'taskSubmissions'),
      where('userId', '==', cleanUid),
      where('campaignId', '==', cleanCampaignId),
      limit(5)
    );
    const exactSnap = await getDocs(exactQ);
    if (exactSnap.docs.some((d) => isBlockingSubmissionStatus(d.data().status))) {
      return true;
    }
  } catch {
    // Fallback to single-field query if composite index is not built yet
    try {
      const uidQ = query(
        collection(db, 'taskSubmissions'),
        where('userId', '==', cleanUid),
        limit(30)
      );
      const uidSnap = await getDocs(uidQ);
      const found = uidSnap.docs.some((d) => {
        const raw = d.data();
        if (!isBlockingSubmissionStatus(raw.status)) return false;
        const cId = safeStr(raw.campaignId).trim();
        const tId = safeStr(raw.taskId).trim();
        return (cId && targetKeys.has(cId)) || (tId && targetKeys.has(tId));
      });
      if (found) return true;
    } catch {
      // ignore non-fatal read error
    }
  }

  // 2. Check by lowercase userEmail across linked accounts/devices
  if (cleanEmail) {
    try {
      const emailQ = query(
        collection(db, 'taskSubmissions'),
        where('userEmail', '==', cleanEmail),
        limit(30)
      );
      const emailSnap = await getDocs(emailQ);
      const foundByEmail = emailSnap.docs.some((d) => {
        const raw = d.data();
        if (!isBlockingSubmissionStatus(raw.status)) return false;
        const cId = safeStr(raw.campaignId).trim();
        const tId = safeStr(raw.taskId).trim();
        return (cId && targetKeys.has(cId)) || (tId && targetKeys.has(tId));
      });
      if (foundByEmail) return true;
    } catch {
      // ignore if token email differs or permission denied
    }
  }

  // 3. Check persistent completedCampaignIds array on users/{uid} & userAccounts/{uid}
  const checkDocArray = async (colName: 'users' | 'userAccounts'): Promise<boolean> => {
    try {
      const snap = await getDoc(doc(db, colName, cleanUid));
      if (!snap.exists()) return false;
      const arr = snap.data()?.completedCampaignIds;
      if (!Array.isArray(arr)) return false;
      return arr.some((item) => typeof item === 'string' && targetKeys.has(item.trim()));
    } catch {
      return false;
    }
  };

  const [inUsers, inAccounts] = await Promise.all([
    checkDocArray('users'),
    checkDocArray('userAccounts'),
  ]);
  return inUsers || inAccounts;
}

export async function recordCompletedCampaignIdsForUser(params: {
  uid: string;
  taskId: string;
  campaignId: string;
}): Promise<void> {
  const cleanUid = params.uid.trim();
  const cleanCampaignId = params.campaignId.trim().slice(0, 128);
  const cleanTaskId = params.taskId.trim().slice(0, 128);
  if (!cleanUid || (!cleanCampaignId && !cleanTaskId) || !isCloudUserVerified(cleanUid) || isCurrentAccountBlocked(cleanUid)) return;

  const entries = Array.from(
    new Set(
      [
        cleanTaskId,
        cleanCampaignId,
        cleanCampaignId ? `campaign_${cleanCampaignId}` : '',
      ].filter((v) => v.length > 0 && v.length <= 160)
    )
  );
  if (entries.length === 0) return;

  const persistToCollection = async (colName: 'users' | 'userAccounts') => {
    try {
      const ref = doc(db, colName, cleanUid);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, {
          completedCampaignIds: arrayUnion(...entries),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal: taskSubmissions doc already exists as primary ledger
    }
  };

  await Promise.allSettled([
    persistToCollection('users'),
    persistToCollection('userAccounts'),
  ]);
}

export function observeUserCompletedTaskIds(
  ownerUid: string,
  userEmail: string | null | undefined,
  onIds: (ids: string[]) => void,
  onPendingSummary?: (summary: { pendingCount: number; pendingSumPKR: number }) => void
): Unsubscribe {
  return createVisibilityAwareObserver(() => {
    if (!isCloudUserVerified(ownerUid) || isCurrentAccountBlocked(ownerUid, userEmail)) {
      return () => {};
    }
    const cleanEmail = (userEmail || auth.currentUser?.email || '').trim().toLowerCase();
    const uidSubIds = new Set<string>();
    const emailSubIds = new Set<string>();
    const userDocIds = new Set<string>();
    const accountDocIds = new Set<string>();
    const uidPendingMap = new Map<string, number>();
    const emailPendingMap = new Map<string, number>();
    let uidSnapLoaded = false;
    let emailSnapLoaded = !cleanEmail;

    const isPendingSubStatus = (rawStatus: unknown): boolean => {
      const st = safeStr(rawStatus).trim().toUpperCase();
      return (
        st === 'PENDING' ||
        st === 'PENDING_APPROVAL' ||
        st === 'UNDER_REVIEW' ||
        st === 'IN_REVIEW' ||
        st === 'PENDING_VERIFICATION'
      );
    };

    const emitMerged = () => {
      const merged = new Set<string>();
      uidSubIds.forEach((v) => merged.add(v));
      emailSubIds.forEach((v) => merged.add(v));
      userDocIds.forEach((v) => merged.add(v));
      accountDocIds.forEach((v) => merged.add(v));
      onIds(Array.from(merged));
    };

    const emitPendingSummary = () => {
      if (!onPendingSummary || (!uidSnapLoaded && !emailSnapLoaded)) return;
      const mergedPending = new Map<string, number>();
      uidPendingMap.forEach((reward, docId) => mergedPending.set(docId, reward));
      emailPendingMap.forEach((reward, docId) => {
        if (!mergedPending.has(docId)) mergedPending.set(docId, reward);
      });
      let pendingSumPKR = 0;
      mergedPending.forEach((reward) => {
        pendingSumPKR += reward;
      });
      onPendingSummary({
        pendingCount: mergedPending.size,
        pendingSumPKR: Math.round(pendingSumPKR * 100) / 100,
      });
    };

    const unsubs: Unsubscribe[] = [];

    // 1. Live taskSubmissions by userId
    unsubs.push(
      onSnapshot(
        query(collection(db, 'taskSubmissions'), where('userId', '==', ownerUid), limit(30)),
        (snap) => {
          uidSubIds.clear();
          uidPendingMap.clear();
          uidSnapLoaded = true;
          snap.docs.forEach((d) => {
            const raw = d.data();
            if (isPendingSubStatus(raw.status)) {
              const r = safeNum(
                raw.rewardPKR ?? raw.rewardAmountPKR ?? raw.rewardAmount ?? raw.liveEarnerRatePKR,
                0.3
              );
              uidPendingMap.set(d.id, Math.max(0, r));
            }
            if (!isBlockingSubmissionStatus(raw.status)) return;
            const cId = safeStr(raw.campaignId);
            const tId = safeStr(raw.taskId);
            if (cId) expandTaskKeyVariants(cId, uidSubIds);
            if (tId) expandTaskKeyVariants(tId, uidSubIds);
          });
          emitMerged();
          emitPendingSummary();
        },
        () => {
          uidSnapLoaded = true;
          emitPendingSummary();
        }
      )
    );

    // 2. Live taskSubmissions by lowercase userEmail (catches legacy UIDs / cross-device)
    if (cleanEmail) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'taskSubmissions'), where('userEmail', '==', cleanEmail), limit(30)),
          (snap) => {
            emailSubIds.clear();
            emailPendingMap.clear();
            emailSnapLoaded = true;
            snap.docs.forEach((d) => {
              const raw = d.data();
              if (isPendingSubStatus(raw.status)) {
                const r = safeNum(
                  raw.rewardPKR ?? raw.rewardAmountPKR ?? raw.rewardAmount ?? raw.liveEarnerRatePKR,
                  0.3
                );
                emailPendingMap.set(d.id, Math.max(0, r));
              }
              if (!isBlockingSubmissionStatus(raw.status)) return;
              const cId = safeStr(raw.campaignId);
              const tId = safeStr(raw.taskId);
              if (cId) expandTaskKeyVariants(cId, emailSubIds);
              if (tId) expandTaskKeyVariants(tId, emailSubIds);
            });
            emitMerged();
            emitPendingSummary();
          },
          () => {
            emailSnapLoaded = true;
            emitPendingSummary();
          }
        )
      );
    }

    // 3. Live users/{uid}.completedCampaignIds (shared listener)
    unsubs.push(
      subscribeSharedDoc(
        'users',
        ownerUid,
        (snap) => {
          userDocIds.clear();
          if (snap.exists()) {
            const arr = snap.data()?.completedCampaignIds;
            if (Array.isArray(arr)) {
              arr.forEach((item) => {
                if (typeof item === 'string') expandTaskKeyVariants(item, userDocIds);
              });
            }
          }
          emitMerged();
        },
        () => {
          // non-fatal
        }
      )
    );

    // 4. Live userAccounts/{uid}.completedCampaignIds (shared listener)
    unsubs.push(
      subscribeSharedDoc(
        'userAccounts',
        ownerUid,
        (snap) => {
          accountDocIds.clear();
          if (snap.exists()) {
            const arr = snap.data()?.completedCampaignIds;
            if (Array.isArray(arr)) {
              arr.forEach((item) => {
                if (typeof item === 'string') expandTaskKeyVariants(item, accountDocIds);
              });
            }
          }
          emitMerged();
        },
        () => {
          // non-fatal
        }
      )
    );

    return () => {
      unsubs.forEach((u) => {
        try {
          u();
        } catch {
          // ignore
        }
      });
    };
  });
}

export interface SubmitTaskProofAtomicResult {
  submissionId: string;
  status: 'auto_approved' | 'pending_approval';
  rewardAmountPKR: number;
  referralCommissionPKR: number;
}

export async function submitTaskProofAtomic(params: {
  campaignId: string;
  campaignTitle: string;
  platform: string;
  metric: string;
  taskId: string;
  serviceId: string;
  proofUrl: string;
  screenshotUrl: string;
  proofNotes: string;
  imageHash: string;
  rewardAmountPKR: number;
  originalTaskRatePKR?: number;
  parentComboServiceId?: string;
  isVideoTask?: boolean;
  isFollowOrSubscribeTask?: boolean;
  durationSeconds?: number;
  userName: string;
  userEmail: string;
  autoDecision?: 'auto_approved' | 'pending_approval';
  autoVerified?: boolean;
  flagReason?: string;
  ocrConfidence?: number;
  ocrSummary?: string;
  referralCommissionPercent?: number;
}): Promise<SubmitTaskProofAtomicResult> {
  const uid = requireVerifiedUid();
  assertNotBlockedAccount(uid, params.userEmail);
  const authUid = auth.currentUser?.uid || uid;
  const safeHash = params.imageHash.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 128);
  if (safeHash.length < 16) throw new Error('Invalid SHA-256 screenshot hash');

  const safeCampaignId = (params.campaignId || '').trim().slice(0, 128);
  if (!safeCampaignId) throw new Error('Invalid campaign ID');

  const safeServiceId = (params.serviceId || '').trim().slice(0, 80) || 'yt-views-60s';
  const safeTaskId = (params.taskId || `campaign_${safeCampaignId}`).trim().slice(0, 128);

  // Always prefer the latest live Admin catalog earner rate synced via onSnapshot; offline cache only when offline
  const livePlans = mergeLiveRateCollections();
  const catalogPlans =
    livePlans.length > 0 ? livePlans : (!isNetworkOnline() ? (getPricingCacheFromStorage()?.plans ?? []) : []);
  const svcLower = safeServiceId.toLowerCase();
  const isComboId = (id: string) =>
    id === 'yt-combo' || id === 'tt-combo' || id === 'ig-combo' || id === 'fb-combo';
  const isLegacyComboId = isComboId(svcLower);
  const parentComboKey = (params.parentComboServiceId || (isLegacyComboId ? svcLower : ''))
    .trim()
    .toLowerCase();

  let resolvedLiveReward = Number.isFinite(params.rewardAmountPKR) ? params.rewardAmountPKR : 0;

  // 1. Try individual sub-task / service rate first (never divide by 3)
  const matchedIndividualPlan = !isLegacyComboId
    ? matchLivePricingPlan(catalogPlans, safeServiceId, params.platform, {
        isVideoTask: params.isVideoTask,
        isFollowOrSubscribeTask: params.isFollowOrSubscribeTask,
        durationSeconds: params.durationSeconds,
        title: params.campaignTitle,
      })
    : undefined;

  if (matchedIndividualPlan) {
    resolvedLiveReward = calculateEarnerTaskRewardPKR({
      earnerRewardPKR: matchedIndividualPlan.earnerRewardPKR,
      liveUserRewardPKR: matchedIndividualPlan.userRewardPKR,
      rewardPKR: matchedIndividualPlan.rewardPKR,
      userSharePKR: matchedIndividualPlan.userSharePKR,
      ratePerActionPKR: matchedIndividualPlan.ratePerActionPKR,
      hasLiveCatalogMatch: true,
    });
  } else if (parentComboKey && safeTaskId.includes('_part_')) {
    // 2. Fallback to parent combo / 3 ONLY when individual sub-task rate is not configured
    const matchedParentPlan = matchLivePricingPlan(catalogPlans, parentComboKey, params.platform);
    if (matchedParentPlan) {
      const baseCombo = calculateEarnerTaskRewardPKR({
        earnerRewardPKR: matchedParentPlan.earnerRewardPKR,
        liveUserRewardPKR: matchedParentPlan.userRewardPKR,
        rewardPKR: matchedParentPlan.rewardPKR,
        userSharePKR: matchedParentPlan.userSharePKR,
        ratePerActionPKR: matchedParentPlan.ratePerActionPKR,
        hasLiveCatalogMatch: true,
      });
      // Fallback to parent combo / 2 ONLY when individual sub-task rate is not configured
      resolvedLiveReward = Math.max(0.01, baseCombo / 2);
    }
  }

  const currentLiveEarnerRate = Math.max(
    0,
    Math.min(10000, Number(resolvedLiveReward.toFixed(2)))
  );
  const originalTaskRate = Math.max(
    0,
    Math.min(
      10000,
      Number(
        (typeof params.originalTaskRatePKR === 'number' &&
        Number.isFinite(params.originalTaskRatePKR) &&
        params.originalTaskRatePKR > 0
          ? params.originalTaskRatePKR
          : currentLiveEarnerRate
        ).toFixed(2)
      )
    )
  );
  // Positive if old campaign had a higher rate, negative if lower; routed to Owner ledger in Admin Panel
  const rateSpreadPKR = Math.max(
    -10000,
    Math.min(10000, Number((originalTaskRate - currentLiveEarnerRate).toFixed(2)))
  );

  const submissionId = `sub_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const proofRef = doc(db, 'proofHashes', safeHash);
  const subRef = doc(db, 'taskSubmissions', submissionId);

  const isAutoApproved = params.autoDecision === 'auto_approved' && params.autoVerified === true && currentLiveEarnerRate > 0 && currentLiveEarnerRate <= 500;
  const finalStatus: 'auto_approved' | 'pending_approval' = isAutoApproved ? 'auto_approved' : 'pending_approval';
  const cleanEmailLower = (params.userEmail || auth.currentUser?.email || '').trim().toLowerCase().slice(0, 160);

  let referrerUid = '';
  let referralCommissionPKR = 0;
  let refPercent = 10;

  // Read earner docs to locate referrerUid (only when auto-approving) and existing balance docs to credit
  const earnerBalanceRefs = [
    doc(db, 'userWallets', authUid),
    doc(db, 'wallets', authUid),
    doc(db, 'users', authUid),
    doc(db, 'userAccounts', authUid),
    ...(cleanEmailLower ? [doc(db, 'wallets', cleanEmailLower)] : []),
  ];
  const seenEarnerPaths = new Set<string>();
  const uniqueEarnerRefs = earnerBalanceRefs.filter((r) => {
    if (seenEarnerPaths.has(r.path)) return false;
    seenEarnerPaths.add(r.path);
    return true;
  });

  const existingEarnerDocs: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
  if (isAutoApproved) {
    const snaps = await Promise.allSettled(uniqueEarnerRefs.map((r) => getDoc(r)));
    for (let i = 0; i < snaps.length; i += 1) {
      const res = snaps[i];
      if (res.status === 'fulfilled' && res.value.exists()) {
        const d = res.value.data() as Record<string, unknown>;
        existingEarnerDocs.push({ ref: uniqueEarnerRefs[i], data: d });
        if (!referrerUid) {
          const cand = safeStr(d.referredByUid || d.referrerUid).trim();
          if (cand && cand !== authUid && cand !== uid) {
            referrerUid = cand;
          }
        }
      }
    }
    if (referrerUid) {
      const settings = getCachedPlatformMainSettings();
      const refRole = await getReferrerAuthorityRole(referrerUid);
      refPercent = refRole === 'admin_partner'
        ? (settings.adminTaskRefPercent ?? 10)
        : (settings.normalTaskRefPercent ?? 10);
      if (refPercent > 0) {
        referralCommissionPKR = Math.min(
          50,
          Math.round(currentLiveEarnerRate * (refPercent / 100) * 100) / 100
        );
      }
    }
  }

  const batch = writeBatch(db);
  batch.set(proofRef, {
    userId: authUid,
    ...(uid !== authUid ? { canonicalUid: uid } : {}),
    imageHash: safeHash,
    proofHash: safeHash,
    submissionId,
    campaignId: safeCampaignId,
    createdAt: serverTimestamp(),
  });
  batch.set(subRef, {
    id: submissionId,
    userId: authUid,
    ownerUid: authUid,
    ...(uid !== authUid ? { canonicalUid: uid } : {}),
    submissionKey: `${authUid}_${safeCampaignId}`.slice(0, 200),
    userName: (params.userName || 'Earner').trim().slice(0, 120) || 'Earner',
    userEmail: (params.userEmail || 'earner@gmail.com').trim().slice(0, 160) || 'earner@gmail.com',
    campaignId: safeCampaignId,
    campaignTitle: (params.campaignTitle || 'Boss Social Campaign').trim().slice(0, 180) || 'Boss Social Campaign',
    platform: (params.platform || 'youtube').trim().slice(0, 60) || 'youtube',
    metric: (params.metric || 'views').trim().slice(0, 80) || 'views',
    taskId: safeTaskId,
    serviceId: safeServiceId,
    proofUrl: (params.proofUrl || '').trim().slice(0, 1000),
    screenshotUrl: (params.screenshotUrl || '').slice(0, 650000),
    proofNotes: (params.proofNotes || '').slice(0, 500),
    imageHash: safeHash,
    proofHash: safeHash,
    rewardAmount: currentLiveEarnerRate,
    rewardAmountPKR: currentLiveEarnerRate,
    originalTaskRatePKR: originalTaskRate,
    liveEarnerRatePKR: currentLiveEarnerRate,
    rateSpreadPKR,
    creditedToOwnerAccount: 'ssaboor2t@gmail.com',
    status: finalStatus,
    autoVerified: isAutoApproved,
    ...(isAutoApproved
      ? { approvedAt: serverTimestamp(), reviewedAt: serverTimestamp() }
      : { flagReason: (params.flagReason || 'Low OCR Match - Manual Review').slice(0, 180) }),
    ...(typeof params.ocrConfidence === 'number' ? { ocrConfidence: params.ocrConfidence } : {}),
    ...(params.ocrSummary ? { ocrSummary: params.ocrSummary.slice(0, 240) } : {}),
    ...(referrerUid ? { referredByUid: referrerUid, referralCommissionPKR, referralCommissionPercent: refPercent } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (isAutoApproved) {
    for (const entry of existingEarnerDocs) {
      const nextBal = Math.round((safeNum(entry.data.balancePKR, 0) + currentLiveEarnerRate) * 100) / 100;
      const creditPatch: Record<string, unknown> = {
        balancePKR: nextBal,
        lastAutoTaskSubmissionId: submissionId,
        updatedAt: serverTimestamp(),
      };
      if (typeof entry.data.walletBalance === 'number') {
        creditPatch.walletBalance = Math.round((entry.data.walletBalance + currentLiveEarnerRate) * 100) / 100;
      }
      if (typeof entry.data.walletBalancePKR === 'number') {
        creditPatch.walletBalancePKR = Math.round((entry.data.walletBalancePKR + currentLiveEarnerRate) * 100) / 100;
      }
      if (typeof entry.data.availableBalancePKR === 'number') {
        creditPatch.availableBalancePKR = Math.round((entry.data.availableBalancePKR + currentLiveEarnerRate) * 100) / 100;
      }
      if (typeof entry.data.balance === 'number') {
        creditPatch.balance = Math.round((entry.data.balance + currentLiveEarnerRate) * 100) / 100;
      }
      if (typeof entry.data.totalEarnedPKR === 'number') {
        creditPatch.totalEarnedPKR = Math.round((entry.data.totalEarnedPKR + currentLiveEarnerRate) * 100) / 100;
      }
      if (typeof entry.data.approvedTasksCount === 'number') {
        creditPatch.approvedTasksCount = Math.floor(entry.data.approvedTasksCount) + 1;
      }
      batch.update(entry.ref, creditPatch);
    }

    if (referrerUid && referralCommissionPKR > 0) {
      const refWalletRef = doc(db, 'userWallets', referrerUid);
      const refSnap = await getDoc(refWalletRef).catch(() => null);
      if (refSnap && refSnap.exists()) {
        const refData = refSnap.data() as Record<string, unknown>;
        const nextRefBal = Math.round((safeNum(refData.balancePKR, 0) + referralCommissionPKR) * 100) / 100;
        const refPatch: Record<string, unknown> = {
          balancePKR: nextRefBal,
          lastAutoTaskSubmissionId: submissionId,
          updatedAt: serverTimestamp(),
        };
        if (typeof refData.referralCommissionPKR === 'number') {
          refPatch.referralCommissionPKR = Math.round((refData.referralCommissionPKR + referralCommissionPKR) * 100) / 100;
        }
        if (typeof refData.referralCommissionEarnedPKR === 'number') {
          refPatch.referralCommissionEarnedPKR = Math.round((refData.referralCommissionEarnedPKR + referralCommissionPKR) * 100) / 100;
        }
        batch.update(refWalletRef, refPatch);
      }
    }
  }

  try {
    await batch.commit();
    return {
      submissionId,
      status: finalStatus,
      rewardAmountPKR: currentLiveEarnerRate,
      referralCommissionPKR: isAutoApproved ? referralCommissionPKR : 0,
    };
  } catch (error) {
    // If atomic auto-credit hits a rule edge case on an optional mirror doc, safely fall back to pending_approval queue
    if (isAutoApproved) {
      try {
        const fallbackBatch = writeBatch(db);
        fallbackBatch.set(proofRef, {
          userId: authUid,
          ...(uid !== authUid ? { canonicalUid: uid } : {}),
          imageHash: safeHash,
          proofHash: safeHash,
          submissionId,
          campaignId: safeCampaignId,
          createdAt: serverTimestamp(),
        });
        fallbackBatch.set(subRef, {
          id: submissionId,
          userId: authUid,
          ownerUid: authUid,
          ...(uid !== authUid ? { canonicalUid: uid } : {}),
          submissionKey: `${authUid}_${safeCampaignId}`.slice(0, 200),
          userName: (params.userName || 'Earner').trim().slice(0, 120) || 'Earner',
          userEmail: (params.userEmail || 'earner@gmail.com').trim().slice(0, 160) || 'earner@gmail.com',
          campaignId: safeCampaignId,
          campaignTitle: (params.campaignTitle || 'Boss Social Campaign').trim().slice(0, 180) || 'Boss Social Campaign',
          platform: (params.platform || 'youtube').trim().slice(0, 60) || 'youtube',
          metric: (params.metric || 'views').trim().slice(0, 80) || 'views',
          taskId: safeTaskId,
          serviceId: safeServiceId,
          proofUrl: (params.proofUrl || '').trim().slice(0, 1000),
          screenshotUrl: (params.screenshotUrl || '').slice(0, 650000),
          proofNotes: (params.proofNotes || '').slice(0, 500),
          imageHash: safeHash,
          proofHash: safeHash,
          rewardAmount: currentLiveEarnerRate,
          rewardAmountPKR: currentLiveEarnerRate,
          originalTaskRatePKR: originalTaskRate,
          liveEarnerRatePKR: currentLiveEarnerRate,
          rateSpreadPKR,
          creditedToOwnerAccount: 'ssaboor2t@gmail.com',
          status: 'pending_approval',
          autoVerified: false,
          flagReason: 'Low OCR Match - Manual Review',
          ...(typeof params.ocrConfidence === 'number' ? { ocrConfidence: params.ocrConfidence } : {}),
          ...(params.ocrSummary ? { ocrSummary: params.ocrSummary.slice(0, 240) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await fallbackBatch.commit();
        return {
          submissionId,
          status: 'pending_approval',
          rewardAmountPKR: currentLiveEarnerRate,
          referralCommissionPKR: 0,
        };
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.WRITE, `taskSubmissions/${submissionId}`);
        throw fallbackErr;
      }
    }
    handleFirestoreError(error, OperationType.WRITE, `taskSubmissions/${submissionId}`);
    throw error;
  }
}

export async function checkProofHashExists(imageHash: string): Promise<boolean> {
  const safeHash = imageHash.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (safeHash.length < 16 || !isCloudUserVerified() || isCurrentAccountBlocked()) return false;
  try {
    const snap = await getDoc(doc(db, 'proofHashes', safeHash));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchUserTaskSubmissionsOnce(
  ownerUid: string
): Promise<Record<string, unknown>[]> {
  if (!isCloudUserVerified(ownerUid) || isCurrentAccountBlocked(ownerUid)) return [];
  const path = 'taskSubmissions';
  const authUid = auth.currentUser?.uid || '';
  const queryUids = Array.from(new Set([ownerUid, authUid].filter((v) => v.length > 0)));
  try {
    const snaps = await Promise.allSettled(
      queryUids.map((uidKey) =>
        getDocs(query(collection(db, path), where('userId', '==', uidKey), limit(25)))
      )
    );
    const byId = new Map<string, Record<string, unknown>>();
    for (const res of snaps) {
      if (res.status !== 'fulfilled') continue;
      for (const d of res.value.docs) {
        if (!byId.has(d.id)) byId.set(d.id, { id: d.id, ...d.data() });
      }
    }
    return Array.from(byId.values());
  } catch (error) {
    if (isCloudUserVerified(ownerUid) && !isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.LIST, path, false);
    }
    return [];
  }
}

export function observeUserWallet(
  ownerUid: string,
  onData: (wallet: FsUserWallet | null) => void,
  ownerEmail?: string | null
): Unsubscribe {
  return createVisibilityAwareObserver(() => {
    if (isCurrentAccountBlocked(ownerUid, ownerEmail)) {
      return () => {};
    }
    const path = `userWallets/${ownerUid}`;
    const authUid = auth.currentUser?.uid && !auth.currentUser.isAnonymous ? auth.currentUser.uid : '';
    const usrAuthUid = authUid ? `usr_${authUid}` : '';
    const providerEmail =
      auth.currentUser?.providerData?.find((p) => typeof p?.email === 'string' && p.email.trim())?.email || '';
    const emailLower = (ownerEmail || auth.currentUser?.email || providerEmail || '').trim().toLowerCase();
    const canReadEmailWallet = Boolean(
      emailLower &&
        emailLower !== ownerUid &&
        (auth.currentUser?.emailVerified ||
          auth.currentUser?.providerData?.some((p) => p?.providerId === 'google.com'))
    );

    let primaryRaw: Record<string, unknown> | null = null;
    let legacyRaw: Record<string, unknown> | null = null;
    let emailPrimaryRaw: Record<string, unknown> | null = null;
    let emailLegacyRaw: Record<string, unknown> | null = null;
    let authPrimaryRaw: Record<string, unknown> | null = null;
    let authLegacyRaw: Record<string, unknown> | null = null;
    let usrPrimaryRaw: Record<string, unknown> | null = null;
    let usrLegacyRaw: Record<string, unknown> | null = null;
    let emailQueryWalletsRaw: Array<Record<string, unknown>> = [];
    let userEmailQueryWalletsRaw: Array<Record<string, unknown>> = [];
    let emailQueryLegacyWalletsRaw: Array<Record<string, unknown>> = [];
    let userEmailQueryLegacyWalletsRaw: Array<Record<string, unknown>> = [];
    let primaryFromCache = false;
    let legacyFromCache = false;
    let emailPrimaryFromCache = false;
    let emailLegacyFromCache = false;
    let authPrimaryFromCache = false;
    let authLegacyFromCache = false;
    let usrPrimaryFromCache = false;
    let usrLegacyFromCache = false;
    let emailQWalletsFromCache = false;
    let userEmailQWalletsFromCache = false;
    let emailQLegacyWalletsFromCache = false;
    let userEmailQLegacyWalletsFromCache = false;
    let serverEmptyWalletVerified = false;
    let serverEmptyWalletInFlight = false;
    let walletObserverDisposed = false;
    const receivedSources = new Set<string>();
    const expectedSourceCount =
      2 +
      (canReadEmailWallet ? 2 : 0) +
      (authUid && authUid !== ownerUid ? 2 : 0) +
      (usrAuthUid && usrAuthUid !== ownerUid && usrAuthUid !== authUid ? 2 : 0);

    const refreshWalletsFromServer = () => {
      if (serverEmptyWalletInFlight || walletObserverDisposed) return;
      serverEmptyWalletInFlight = true;
      void Promise.allSettled([
        getDocFromServer(doc(db, 'userWallets', ownerUid)),
        getDocFromServer(doc(db, 'wallets', ownerUid)),
        ...(canReadEmailWallet
          ? [
              getDocFromServer(doc(db, 'userWallets', emailLower)),
              getDocFromServer(doc(db, 'wallets', emailLower)),
            ]
          : []),
        ...(authUid && authUid !== ownerUid
          ? [
              getDocFromServer(doc(db, 'userWallets', authUid)),
              getDocFromServer(doc(db, 'wallets', authUid)),
            ]
          : []),
        ...(usrAuthUid && usrAuthUid !== ownerUid && usrAuthUid !== authUid
          ? [
              getDocFromServer(doc(db, 'userWallets', usrAuthUid)),
              getDocFromServer(doc(db, 'wallets', usrAuthUid)),
            ]
          : []),
      ]).then((results) => {
        serverEmptyWalletInFlight = false;
        serverEmptyWalletVerified = true;
        if (walletObserverDisposed) return;
        let idx = 0;
        const pRes = results[idx++];
        const lRes = results[idx++];
        const epRes = canReadEmailWallet ? results[idx++] : null;
        const elRes = canReadEmailWallet ? results[idx++] : null;
        const apRes = authUid && authUid !== ownerUid ? results[idx++] : null;
        const alRes = authUid && authUid !== ownerUid ? results[idx++] : null;
        const upRes = usrAuthUid && usrAuthUid !== ownerUid && usrAuthUid !== authUid ? results[idx++] : null;
        const ulRes = usrAuthUid && usrAuthUid !== ownerUid && usrAuthUid !== authUid ? results[idx++] : null;
        if (pRes && pRes.status === 'fulfilled') {
          primaryFromCache = false;
          primaryRaw = pRes.value.exists() ? (pRes.value.data() as Record<string, unknown>) : null;
        }
        if (lRes && lRes.status === 'fulfilled') {
          legacyFromCache = false;
          legacyRaw = lRes.value.exists() ? (lRes.value.data() as Record<string, unknown>) : null;
        }
        if (epRes && epRes.status === 'fulfilled') {
          emailPrimaryFromCache = false;
          emailPrimaryRaw = epRes.value.exists() ? (epRes.value.data() as Record<string, unknown>) : null;
        }
        if (elRes && elRes.status === 'fulfilled') {
          emailLegacyFromCache = false;
          emailLegacyRaw = elRes.value.exists() ? (elRes.value.data() as Record<string, unknown>) : null;
        }
        if (apRes && apRes.status === 'fulfilled') {
          authPrimaryFromCache = false;
          authPrimaryRaw = apRes.value.exists() ? (apRes.value.data() as Record<string, unknown>) : null;
        }
        if (alRes && alRes.status === 'fulfilled') {
          authLegacyFromCache = false;
          authLegacyRaw = alRes.value.exists() ? (alRes.value.data() as Record<string, unknown>) : null;
        }
        if (upRes && upRes.status === 'fulfilled') {
          usrPrimaryFromCache = false;
          usrPrimaryRaw = upRes.value.exists() ? (upRes.value.data() as Record<string, unknown>) : null;
        }
        if (ulRes && ulRes.status === 'fulfilled') {
          usrLegacyFromCache = false;
          usrLegacyRaw = ulRes.value.exists() ? (ulRes.value.data() as Record<string, unknown>) : null;
        }
        emitMerged();
      });
    };

    const emitMerged = () => {
      if (walletObserverDisposed) return;
      const safePrimary = docMatchesExpectedEmail(primaryRaw, emailLower) ? primaryRaw : null;
      const safeAuthPrimary = docMatchesExpectedEmail(authPrimaryRaw, emailLower) ? authPrimaryRaw : null;
      const safeUsrPrimary = docMatchesExpectedEmail(usrPrimaryRaw, emailLower) ? usrPrimaryRaw : null;
      const safeEmailPrimary = docMatchesExpectedEmail(emailPrimaryRaw, emailLower) ? emailPrimaryRaw : null;
      const safeLegacy = docMatchesExpectedEmail(legacyRaw, emailLower) ? legacyRaw : null;
      const safeAuthLegacy = docMatchesExpectedEmail(authLegacyRaw, emailLower) ? authLegacyRaw : null;
      const safeUsrLegacy = docMatchesExpectedEmail(usrLegacyRaw, emailLower) ? usrLegacyRaw : null;
      const safeEmailLegacy = docMatchesExpectedEmail(emailLegacyRaw, emailLower) ? emailLegacyRaw : null;
      const safeEmailQWallets = emailQueryWalletsRaw.filter((d) => docMatchesExpectedEmail(d, emailLower));
      const safeUserEmailQWallets = userEmailQueryWalletsRaw.filter((d) => docMatchesExpectedEmail(d, emailLower));
      const safeEmailQLegacyWallets = emailQueryLegacyWalletsRaw.filter((d) => docMatchesExpectedEmail(d, emailLower));
      const safeUserEmailQLegacyWallets = userEmailQueryLegacyWalletsRaw.filter((d) => docMatchesExpectedEmail(d, emailLower));

      const walletCacheFlags = [
        { has: Boolean(safePrimary), fromCache: primaryFromCache },
        { has: Boolean(safeAuthPrimary), fromCache: authPrimaryFromCache },
        { has: Boolean(safeUsrPrimary), fromCache: usrPrimaryFromCache },
        { has: Boolean(safeEmailPrimary), fromCache: emailPrimaryFromCache },
        { has: Boolean(safeLegacy), fromCache: legacyFromCache },
        { has: Boolean(safeAuthLegacy), fromCache: authLegacyFromCache },
        { has: Boolean(safeUsrLegacy), fromCache: usrLegacyFromCache },
        { has: Boolean(safeEmailLegacy), fromCache: emailLegacyFromCache },
        { has: safeEmailQWallets.length > 0, fromCache: emailQWalletsFromCache },
        { has: safeUserEmailQWallets.length > 0, fromCache: userEmailQWalletsFromCache },
        { has: safeEmailQLegacyWallets.length > 0, fromCache: emailQLegacyWalletsFromCache },
        { has: safeUserEmailQLegacyWallets.length > 0, fromCache: userEmailQLegacyWalletsFromCache },
      ].filter((x) => x.has);
      const allWalletSourcesFromCache =
        walletCacheFlags.length > 0 && walletCacheFlags.every((x) => x.fromCache);

      // Network-first on online startup: never flash stale cached balance/lock/voucher before live server responds
      if (allWalletSourcesFromCache && isNetworkOnline() && !serverEmptyWalletVerified) {
        refreshWalletsFromServer();
        return;
      }

      const baseRaw =
        safePrimary ||
        safeAuthPrimary ||
        safeUsrPrimary ||
        safeEmailPrimary ||
        safeEmailQWallets[0] ||
        safeUserEmailQWallets[0] ||
        safeLegacy ||
        safeAuthLegacy ||
        safeUsrLegacy ||
        safeEmailLegacy ||
        safeEmailQLegacyWallets[0] ||
        safeUserEmailQLegacyWallets[0];
      if (!baseRaw) {
        if (receivedSources.size >= expectedSourceCount) {
          const anyFromCache =
            primaryFromCache ||
            legacyFromCache ||
            emailPrimaryFromCache ||
            emailLegacyFromCache ||
            authPrimaryFromCache ||
            authLegacyFromCache ||
            usrPrimaryFromCache ||
            usrLegacyFromCache;
          if (anyFromCache && isNetworkOnline() && !serverEmptyWalletVerified) {
            refreshWalletsFromServer();
            return;
          }
          onData(null);
        }
        return;
      }
      const walletDocsList = [
        safePrimary,
        safeAuthPrimary,
        safeUsrPrimary,
        safeEmailPrimary,
        ...safeEmailQWallets,
        ...safeUserEmailQWallets,
        safeLegacy,
        safeAuthLegacy,
        safeUsrLegacy,
        safeEmailLegacy,
        ...safeEmailQLegacyWallets,
        ...safeUserEmailQLegacyWallets,
      ];
      const raw = safePrimary || safeAuthPrimary || baseRaw;

      const walletBlockRes = resolveAccountSuspensionState({
        extraPrimaryDocs: walletDocsList,
      });
      const forceLogoutAtMs = resolveDocsForceLogoutMs(walletDocsList);
      if (walletBlockRes.isBlocked) {
        setClientBlockedState({
          uid: ownerUid,
          email: emailLower,
          linkedUids: Array.from(new Set([ownerUid, authUid, usrAuthUid].filter(Boolean))),
          blocked: true,
          persist: true,
        });
      }

      const dailySource =
        pickNewestDocWithField(walletDocsList, ['todayCompletedTasks', 'dailyTaskCounts', 'todayLastActiveDate']) || raw;
      const dailyTaskCounts: Record<string, number> = {};
      let todayCompletedTotal = 0;
      if (dailySource.todayCompletedTasks === 0) {
        // Explicit Admin daily reset: zero out all daily task counters regardless of stale map fields
        todayCompletedTotal = 0;
      } else {
        const countsRaw = (dailySource.dailyTaskCounts || {}) as Record<string, unknown>;
        Object.entries(countsRaw).forEach(([k, v]) => {
          dailyTaskCounts[k] = safeNum(v, 0);
        });
        if (
          dailySource.todayCompletedTasks &&
          typeof dailySource.todayCompletedTasks === 'object' &&
          !Array.isArray(dailySource.todayCompletedTasks)
        ) {
          Object.entries(dailySource.todayCompletedTasks as Record<string, unknown>).forEach(([k, v]) => {
            const n = Math.max(0, Math.floor(safeNum(v, 0)));
            dailyTaskCounts[k] = n;
            todayCompletedTotal += n;
          });
        } else {
          todayCompletedTotal = safeNum(dailySource.todayCompletedTasks, 0);
        }
      }

      const {
        balancePKR: mergedBalancePKR,
        updatedMs: balanceUpdatedMs,
        hasBalanceField,
        hasExplicitBalanceWrite,
      } = resolveAuthoritativeBalanceFromDocs(walletDocsList);

      const { unlocked: resolvedUnlock, updatedMs: unlockUpdatedMs } =
        evaluateWithdrawUnlockDocsList(walletDocsList);

      const goldenFields = evaluateGoldenCardDocsList(walletDocsList);
      const freeFields = evaluateFreeMonetizationDocsList(walletDocsList);

      const refSource =
        pickNewestDocWithField(walletDocsList, [
          'referredUsersCount',
          'referredBuyersCount',
          'totalReferralsCount',
          'activeReferees',
          'activeReferralsCount',
          'qualifiedReferralsCount',
        ]) || raw;
      const penaltySource =
        pickNewestDocWithField(walletDocsList, [
          'unfollowPenaltyCount',
          'penaltyFinesPKR',
          'totalFinesDeductedPKR',
        ]) || raw;
      const statsSource =
        pickNewestDocWithField(walletDocsList, [
          'totalEarnedPKR',
          'approvedTasksCount',
          'rejectedTasksCount',
          'promo10kBonusClaimed',
        ]) || raw;
      const voucherSource =
        pickNewestDocWithField(walletDocsList, ['returnVoucherBalancePKR']) || raw;
      const depositSource =
        pickNewestDocWithField(walletDocsList, [
          'depositedBalancePKR',
          'depositBalancePKR',
          'verifiedDepositBalancePKR',
        ]) || raw;

      onData({
        id: ownerUid,
        userId: safeStr(raw.userId, ownerUid),
        ownerUid: safeStr(raw.ownerUid, ownerUid),
        userName: safeStr(raw.userName),
        userEmail: safeStr(raw.userEmail || raw.email || emailLower),
        address: safeStr(raw.address),
        phoneNumber: safeStr(raw.phoneNumber),
        cnic: safeStr(raw.cnic),
        deviceId: safeStr(raw.deviceId),
        referralCode: safeStr(raw.referralCode),
        referredByCode: typeof raw.referredByCode === 'string' ? raw.referredByCode : undefined,
        referredByUid: typeof raw.referredByUid === 'string' ? raw.referredByUid : undefined,
        balancePKR: mergedBalancePKR,
        balanceUpdatedMs,
        hasBalanceField,
        hasExplicitBalanceWrite,
        pendingEarningsPKR: (() => {
          const pCount = safeNum(primaryRaw ? primaryRaw.pendingTasksCount : raw.pendingTasksCount, 0);
          if (pCount === 0) return 0;
          const primaryOrFallback = primaryRaw
            ? safeNum(safePrimary?.pendingEarningsPKR, 0)
            : Math.max(
                0,
                safeNum(safeLegacy?.pendingEarningsPKR, 0),
                safeNum(safeEmailLegacy?.pendingEarningsPKR, 0)
              );
          return Math.max(0, primaryOrFallback);
        })(),
        totalEarnedPKR: Math.max(0, safeNum(statsSource.totalEarnedPKR, 0)),
        approvedTasksCount: Math.max(0, safeNum(statsSource.approvedTasksCount, 0)),
        pendingTasksCount: safeNum(primaryRaw ? primaryRaw.pendingTasksCount : raw.pendingTasksCount, 0),
        rejectedTasksCount: safeNum(statsSource.rejectedTasksCount, 0),
        todayCompletedTasks: todayCompletedTotal,
        todayLastActiveDate: safeStr(dailySource.todayLastActiveDate),
        totalReferralsCount: safeNum(refSource.totalReferralsCount, 0),
        activeReferees: safeNum(refSource.activeReferees ?? refSource.activeReferralsCount, 0),
        qualifiedReferralsCount: Math.max(0, Math.floor(safeNum(refSource.qualifiedReferralsCount, 0))),
        referralBonusEarnedPKR: safeNum(raw.referralBonusEarnedPKR, 0),
        referralCommissionPKR: safeNum(raw.referralCommissionPKR ?? raw.referralCommissionEarnedPKR, 0),
        dailyTaskCounts,
        unfollowPenaltyCount: safeNum(penaltySource.unfollowPenaltyCount, 0),
        penaltyFinesPKR: safeNum(penaltySource.penaltyFinesPKR, 0),
        totalFinesDeductedPKR: safeNum(penaltySource.totalFinesDeductedPKR, 0),
        isSuspended: walletBlockRes.isBlocked,
        forceLogoutAtMs: forceLogoutAtMs > 0 ? forceLogoutAtMs : undefined,
        hasPurchasedMin200Package: resolvedUnlock === true,
        withdrawUnlocked: resolvedUnlock,
        unlockUpdatedMs,
        depositedBalancePKR:
          depositSource.depositedBalancePKR !== undefined ||
          depositSource.depositBalancePKR !== undefined ||
          depositSource.verifiedDepositBalancePKR !== undefined
            ? Math.max(
                0,
                safeNum(
                  depositSource.depositedBalancePKR ??
                    depositSource.depositBalancePKR ??
                    depositSource.verifiedDepositBalancePKR,
                  0
                )
              )
            : undefined,
        referredUsersCount: Math.max(
          0,
          Math.floor(safeNum(refSource.referredUsersCount, safeNum(refSource.totalReferralsCount, 0)))
        ),
        referredBuyersCount: Math.max(
          0,
          Math.floor(safeNum(refSource.referredBuyersCount, safeNum(refSource.qualifiedReferralsCount, 0)))
        ),
        goldenCardTier: goldenFields.goldenCardTier,
        goldenCardDiscountPct: goldenFields.goldenCardDiscountPct ?? 0,
        goldenCardShoppingLimitPKR: goldenFields.goldenCardShoppingLimitPKR ?? 0,
        goldenCardUsedShoppingPKR: goldenFields.goldenCardUsedShoppingPKR ?? 0,
        goldenCardActive: goldenFields.goldenCardActive,
        goldenCardExpiresAtMs: goldenFields.goldenCardExpiresAtMs,
        goldenCardValidFromMs: goldenFields.goldenCardValidFromMs,
        goldenCardStatus: goldenFields.goldenCardStatus,
        goldenCardExpired: goldenFields.goldenCardExpired,
        goldenCardUpdatedMs: goldenFields.goldenCardUpdatedMs,
        freeMonetizationEnabled: freeFields.enabled,
        freePackageLimit: freeFields.limit,
        freeMonetizationUpdatedMs: freeFields.updatedMs,
        returnVoucherBalancePKR: Math.max(0, safeNum(voucherSource.returnVoucherBalancePKR, 0)),
        promo10kBonusClaimed: Boolean(statsSource.promo10kBonusClaimed),
      });
    };

    const unsubs: Unsubscribe[] = [];
    unsubs.push(
      subscribeSharedDoc(
        'userWallets',
        ownerUid,
        (snapshot) => {
          receivedSources.add('primary');
          primaryFromCache = snapshot.metadata.fromCache;
          primaryRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
          emitMerged();
        },
        (error) => {
          receivedSources.add('primary');
          primaryFromCache = false;
          if (auth.currentUser?.uid === ownerUid && !isPermissionDeniedError(error)) {
            handleFirestoreError(error, OperationType.GET, path, false);
          }
          emitMerged();
        }
      )
    );
    unsubs.push(
      subscribeSharedDoc(
        'wallets',
        ownerUid,
        (snapshot) => {
          receivedSources.add('legacy');
          legacyFromCache = snapshot.metadata.fromCache;
          legacyRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
          emitMerged();
        },
        () => {
          receivedSources.add('legacy');
          legacyFromCache = false;
          emitMerged();
        }
      )
    );
    if (canReadEmailWallet) {
      unsubs.push(
        subscribeSharedDoc(
          'userWallets',
          emailLower,
          (snapshot) => {
            receivedSources.add('email_primary');
            emailPrimaryFromCache = snapshot.metadata.fromCache;
            emailPrimaryRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedSources.add('email_primary');
            emailPrimaryFromCache = false;
            emitMerged();
          }
        ),
        subscribeSharedDoc(
          'wallets',
          emailLower,
          (snapshot) => {
            receivedSources.add('email_legacy');
            emailLegacyFromCache = snapshot.metadata.fromCache;
            emailLegacyRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedSources.add('email_legacy');
            emailLegacyFromCache = false;
            emitMerged();
          }
        ),
        subscribeSharedEmailQuery(
          'userWallets',
          'email',
          emailLower,
          (qSnap) => {
            emailQWalletsFromCache = qSnap.metadata.fromCache;
            emailQueryWalletsRaw = qSnap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Record<string, unknown>),
            }));
            emitMerged();
          },
          () => {}
        ),
        subscribeSharedEmailQuery(
          'userWallets',
          'userEmail',
          emailLower,
          (qSnap) => {
            userEmailQWalletsFromCache = qSnap.metadata.fromCache;
            userEmailQueryWalletsRaw = qSnap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Record<string, unknown>),
            }));
            emitMerged();
          },
          () => {}
        ),
        subscribeSharedEmailQuery(
          'wallets',
          'email',
          emailLower,
          (qSnap) => {
            emailQLegacyWalletsFromCache = qSnap.metadata.fromCache;
            emailQueryLegacyWalletsRaw = qSnap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Record<string, unknown>),
            }));
            emitMerged();
          },
          () => {}
        ),
        subscribeSharedEmailQuery(
          'wallets',
          'userEmail',
          emailLower,
          (qSnap) => {
            userEmailQLegacyWalletsFromCache = qSnap.metadata.fromCache;
            userEmailQueryLegacyWalletsRaw = qSnap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Record<string, unknown>),
            }));
            emitMerged();
          },
          () => {}
        )
      );
    }
    if (authUid && authUid !== ownerUid) {
      unsubs.push(
        subscribeSharedDoc(
          'userWallets',
          authUid,
          (snapshot) => {
            receivedSources.add('auth_primary');
            authPrimaryFromCache = snapshot.metadata.fromCache;
            authPrimaryRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedSources.add('auth_primary');
            authPrimaryFromCache = false;
            emitMerged();
          }
        ),
        subscribeSharedDoc(
          'wallets',
          authUid,
          (snapshot) => {
            receivedSources.add('auth_legacy');
            authLegacyFromCache = snapshot.metadata.fromCache;
            authLegacyRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedSources.add('auth_legacy');
            authLegacyFromCache = false;
            emitMerged();
          }
        )
      );
    }
    if (usrAuthUid && usrAuthUid !== ownerUid && usrAuthUid !== authUid) {
      unsubs.push(
        subscribeSharedDoc(
          'userWallets',
          usrAuthUid,
          (snapshot) => {
            receivedSources.add('usr_primary');
            usrPrimaryFromCache = snapshot.metadata.fromCache;
            usrPrimaryRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedSources.add('usr_primary');
            usrPrimaryFromCache = false;
            emitMerged();
          }
        ),
        subscribeSharedDoc(
          'wallets',
          usrAuthUid,
          (snapshot) => {
            receivedSources.add('usr_legacy');
            usrLegacyFromCache = snapshot.metadata.fromCache;
            usrLegacyRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedSources.add('usr_legacy');
            usrLegacyFromCache = false;
            emitMerged();
          }
        )
      );
    }

    return () => {
      walletObserverDisposed = true;
      unsubs.forEach((u) => u());
    };
  });
}

const PLACEHOLDER_USER_NAMES = new Set([
  '',
  'member',
  'boss member',
  'boss social member',
  'user',
  'earner',
  'boss earner',
  'client',
  'guest',
  'demo',
  'unknown',
  'nameless',
  'n/a',
]);

export function isPlaceholderUserName(raw?: unknown): boolean {
  if (typeof raw !== 'string') return true;
  return PLACEHOLDER_USER_NAMES.has(raw.trim().toLowerCase());
}

export function resolveBestRealUserName(
  candidates: Array<unknown>,
  fallbackEmail?: string | null
): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const cleaned = candidate.trim().slice(0, 120);
      if (cleaned && !isPlaceholderUserName(cleaned)) {
        return cleaned;
      }
    }
  }
  const cleanEmail = (fallbackEmail || '').trim().toLowerCase();
  if (cleanEmail.includes('@')) {
    const prefix = cleanEmail.split('@')[0]?.trim().slice(0, 120);
    if (prefix && !isPlaceholderUserName(prefix)) {
      return prefix;
    }
  }
  return 'Boss Member';
}

interface DocBlockSignal {
  exists: boolean;
  explicitBlocked: boolean;
  explicitUnblocked: boolean;
  legacySuspendedOnly: boolean;
  explicitIsBlockedFalse: boolean;
  hasExplicitUnblockTimestamp: boolean;
  blockEventMs: number;
  unblockEventMs: number;
  adminUpdatedMs: number;
  updatedMs: number;
}

function getDocBlockSignal(raw?: Record<string, unknown> | null): DocBlockSignal {
  if (!raw) {
    return {
      exists: false,
      explicitBlocked: false,
      explicitUnblocked: false,
      legacySuspendedOnly: false,
      explicitIsBlockedFalse: false,
      hasExplicitUnblockTimestamp: false,
      blockEventMs: 0,
      unblockEventMs: 0,
      adminUpdatedMs: 0,
      updatedMs: 0,
    };
  }
  const status = safeStr(raw.status).trim().toLowerCase();
  const accountStatus = safeStr(raw.accountStatus).trim().toLowerCase();
  const blockedStatuses = new Set(['blocked', 'suspended', 'banned', 'disabled']);
  const isBlockedStatus = blockedStatuses.has(status) || blockedStatuses.has(accountStatus);
  const isActiveStatus = status === 'active' || (!status && accountStatus === 'active');
  const isBlockedTrue =
    raw.isBlocked === true ||
    raw.blocked === true ||
    raw.isBlockedByAdmin === true ||
    raw.isDisabled === true ||
    raw.accountDisabled === true ||
    raw.disabled === true;
  const isBlockedFalse = raw.isBlocked === false;
  const isBannedTrue = raw.isBanned === true || raw.banned === true;
  const isSuspendedTrue =
    raw.isSuspended === true ||
    raw.suspended === true ||
    raw.forceSuspended === true;

  const updatedMs = parseDocUpdatedMs(raw);
  const blockedAtMs = parseAnyTimestampMs(
    raw.blockedAt ?? raw.bannedAt ?? raw.suspendedAt ?? raw.blockUpdatedAt
  );
  const blockEventMs = Math.max(
    0,
    parseAnyTimestampMs(raw.blockedAt),
    parseAnyTimestampMs(raw.bannedAt),
    parseAnyTimestampMs(raw.suspendedAt),
    parseAnyTimestampMs(raw.blockUpdatedAt)
  );
  const unblockEventMs = parseAnyTimestampMs(raw.unblockedAt);
  const adminUpdatedMs = Math.max(
    0,
    parseAnyTimestampMs(raw.adminUpdatedAtMs),
    parseAnyTimestampMs(raw.adminUpdatedAt),
    parseAnyTimestampMs(raw.updatedAt),
    blockEventMs,
    unblockEventMs
  );
  const unblockedMoreRecently = unblockEventMs > 0 && unblockEventMs >= blockEventMs;
  const anyActiveBlockFlag = isBlockedTrue || isBlockedStatus || isBannedTrue || isSuspendedTrue;
  // Treat blockedAt/suspendedAt as stale if Admin explicitly cleared ALL block flags and updated the doc later
  const clearedByNewerAdminWrite =
    !anyActiveBlockFlag &&
    (isActiveStatus || isBlockedFalse) &&
    updatedMs > blockEventMs + 1000;
  const hasBlockNewerThanUnblock =
    blockEventMs > 0 &&
    blockEventMs > unblockEventMs &&
    !clearedByNewerAdminWrite &&
    !(isActiveStatus && isBlockedFalse && !anyActiveBlockFlag);

  // Genuine Admin unblock: unblockedAt >= blockedAt/suspendedAt while no active block flag remains
  const explicitTimestampUnblock =
    unblockedMoreRecently &&
    !anyActiveBlockFlag &&
    (isActiveStatus || isBlockedFalse || !isBlockedStatus) &&
    raw.isBlocked !== true &&
    raw.blocked !== true &&
    raw.isBlockedByAdmin !== true &&
    !isSuspendedTrue &&
    raw.isDisabled !== true &&
    raw.accountDisabled !== true &&
    raw.disabled !== true;

  // Legacy Admin unblock (when unblockedAt wasn't written or old blockedAt stayed on doc):
  // status='active' + isBlocked=false with NO active block/suspend/ban/disable flags
  const strongUnblock =
    explicitTimestampUnblock ||
    (isActiveStatus &&
      isBlockedFalse &&
      !anyActiveBlockFlag);

  const explicitUnblocked =
    strongUnblock ||
    (isActiveStatus &&
      !anyActiveBlockFlag &&
      !hasBlockNewerThanUnblock);

  // NEVER let status:'active' silence an active isBlocked:true, isSuspended:true, status:'blocked'|'suspended', etc.
  const explicitBlocked =
    !explicitTimestampUnblock &&
    anyActiveBlockFlag &&
    (raw.isBlocked === true ||
      isBlockedStatus ||
      isSuspendedTrue ||
      raw.isDisabled === true ||
      raw.accountDisabled === true ||
      raw.disabled === true ||
      raw.isBlockedByAdmin === true ||
      hasBlockNewerThanUnblock ||
      ((raw.blocked === true || isBannedTrue) && !strongUnblock));

  const legacySuspendedOnly = isSuspendedTrue && !explicitBlocked && !explicitTimestampUnblock;

  return {
    exists: true,
    explicitBlocked,
    explicitUnblocked: explicitUnblocked && !explicitBlocked && !legacySuspendedOnly,
    legacySuspendedOnly,
    explicitIsBlockedFalse: strongUnblock && !explicitBlocked && !legacySuspendedOnly,
    hasExplicitUnblockTimestamp: explicitTimestampUnblock,
    blockEventMs: anyActiveBlockFlag ? Math.max(blockEventMs, blockedAtMs) : 0,
    unblockEventMs,
    adminUpdatedMs,
    updatedMs: Math.max(updatedMs, unblockEventMs, blockEventMs),
  };
}

export function evaluateWithdrawUnlockFromDoc(raw?: Record<string, unknown> | null): boolean | undefined {
  if (!raw) return undefined;
  // Explicit Admin lock (`false`) takes highest precedence even if a legacy boolean still reads true
  if (
    raw.withdrawUnlocked === false ||
    raw.isWithdrawUnlocked === false ||
    raw.withdrawalUnlocked === false ||
    raw.isWithdrawalUnlocked === false ||
    raw.canWithdraw === false ||
    raw.trackAUnlocked === false ||
    raw.manualWithdrawOverride === false
  ) {
    return false;
  }
  if (
    raw.withdrawUnlocked === true ||
    raw.isWithdrawUnlocked === true ||
    raw.withdrawalUnlocked === true ||
    raw.isWithdrawalUnlocked === true ||
    raw.canWithdraw === true ||
    raw.trackAUnlocked === true ||
    raw.manualWithdrawOverride === true ||
    raw.hasPurchasedMin200Package === true ||
    raw.hasBought200Pkg === true ||
    Number(raw.qualifiedReferralsCount ?? 0) >= 20
  ) {
    return true;
  }
  // Ignore default initial `hasPurchasedMin200Package: false` on wallets when no explicit Admin unlock/lock flag is set
  return undefined;
}

export function evaluateWithdrawUnlockDocsList(
  docs: Array<Record<string, unknown> | null | undefined>
): { unlocked: boolean | undefined; updatedMs: number } {
  const candidates = docs
    .map((d) => {
      const flag = evaluateWithdrawUnlockFromDoc(d);
      if (flag === undefined || !d) return null;
      const hasExplicitAdminFlag =
        d.withdrawUnlocked !== undefined ||
        d.isWithdrawUnlocked !== undefined ||
        d.withdrawalUnlocked !== undefined ||
        d.isWithdrawalUnlocked !== undefined ||
        d.canWithdraw !== undefined ||
        d.trackAUnlocked !== undefined ||
        d.manualWithdrawOverride !== undefined;
      return {
        flag,
        hasExplicitAdminFlag,
        ts: getWithdrawUnlockUpdateMs(d),
      };
    })
    .filter((x): x is { flag: boolean; hasExplicitAdminFlag: boolean; ts: number } => Boolean(x));

  if (candidates.length === 0) {
    return { unlocked: undefined, updatedMs: 0 };
  }
  const maxFlagTs = Math.max(...candidates.map((x) => x.ts));
  if (maxFlagTs > 0) {
    const newestCohort = candidates.filter((x) => x.ts >= maxFlagTs - 800);
    if (newestCohort.some((x) => x.flag === false)) {
      return { unlocked: false, updatedMs: maxFlagTs };
    }
    if (newestCohort.some((x) => x.flag === true)) {
      return { unlocked: true, updatedMs: maxFlagTs };
    }
  }
  if (candidates.some((x) => x.flag === false)) {
    return { unlocked: false, updatedMs: maxFlagTs };
  }
  if (candidates.some((x) => x.flag === true)) {
    return { unlocked: true, updatedMs: maxFlagTs };
  }
  return { unlocked: undefined, updatedMs: maxFlagTs };
}

export function resolveCombinedWithdrawUnlock(
  userDoc?: Record<string, unknown> | null,
  accDoc?: Record<string, unknown> | null
): boolean | undefined {
  return evaluateWithdrawUnlockDocsList([userDoc, accDoc]).unlocked;
}

export interface AccountBlockResolution {
  isBlocked: boolean;
  primaryExplicitlyUnblocked: boolean;
}

export function resolveAccountSuspensionState(params: {
  userDoc?: Record<string, unknown> | null;
  accountDoc?: Record<string, unknown> | null;
  extraPrimaryDocs?: Array<Record<string, unknown> | null | undefined>;
  shadowDocs?: Array<Record<string, unknown> | null | undefined>;
}): AccountBlockResolution {
  const u = getDocBlockSignal(params.userDoc);
  const a = getDocBlockSignal(params.accountDoc);
  const extraPrimary = (params.extraPrimaryDocs || [])
    .filter((d): d is Record<string, unknown> => Boolean(d))
    .map((d) => getDocBlockSignal(d))
    .filter((s) => s.exists);

  const primarySignals = [u, a, ...extraPrimary].filter((s) => s.exists);

  if (primarySignals.length > 0) {
    const blockingPrimary = primarySignals.filter(
      (s) => s.explicitBlocked || s.legacySuspendedOnly
    );

    if (blockingPrimary.length > 0) {
      const maxBlockEventMs = Math.max(0, ...blockingPrimary.map((s) => s.blockEventMs));
      const maxBlockAdminMs = Math.max(
        0,
        ...blockingPrimary.map((s) => Math.max(s.blockEventMs, s.adminUpdatedMs))
      );

      // Default signup `{ status: 'active', isBlocked: false }` (older timestamp)
      // MUST NEVER override a newer active block on another primary doc.
      const hasNewerTimestampedUnblock = primarySignals.some(
        (s) =>
          s.hasExplicitUnblockTimestamp &&
          s.unblockEventMs >= maxBlockEventMs
      );
      if (hasNewerTimestampedUnblock) {
        return { isBlocked: false, primaryExplicitlyUnblocked: true };
      }

      // Admin unblock without `unblockedAt`: allow an explicitly unblocked primary doc
      // (`status: 'active'` + `isBlocked: false` + zero active block flags) to override
      // an older blocking mirror doc ONLY when its `updatedAt` is strictly newer than the block.
      const hasNewerExplicitUnblockWrite = primarySignals.some(
        (s) =>
          s.explicitIsBlockedFalse &&
          !s.explicitBlocked &&
          !s.legacySuspendedOnly &&
          s.adminUpdatedMs > maxBlockAdminMs + 1000
      );
      if (hasNewerExplicitUnblockWrite) {
        return { isBlocked: false, primaryExplicitlyUnblocked: true };
      }

      return { isBlocked: true, primaryExplicitlyUnblocked: false };
    }

    const anyExplicitUnblock = primarySignals.some((s) => s.explicitUnblocked);
    return { isBlocked: false, primaryExplicitlyUnblocked: anyExplicitUnblock };
  }

  // Fallback to linked shadow usr_... docs ONLY when no canonical primary doc exists yet
  const shadows = (params.shadowDocs || [])
    .map((d) => getDocBlockSignal(d))
    .filter((s) => s.exists);
  if (shadows.length === 0) {
    return { isBlocked: false, primaryExplicitlyUnblocked: false };
  }
  const hasExplicitShadowUnblock = shadows.some(
    (s) => s.hasExplicitUnblockTimestamp || s.explicitIsBlockedFalse || s.explicitUnblocked
  );
  const newestUnblockMs = Math.max(
    0,
    ...shadows
      .filter((s) => s.explicitUnblocked)
      .map((s) => Math.max(s.unblockEventMs, s.adminUpdatedMs))
  );
  const hasBlockingShadow = shadows.some(
    (s) =>
      (s.explicitBlocked || s.legacySuspendedOnly) &&
      (!hasExplicitShadowUnblock || Math.max(s.blockEventMs, s.adminUpdatedMs) > newestUnblockMs + 1500)
  );
  return {
    isBlocked: hasBlockingShadow,
    primaryExplicitlyUnblocked: hasExplicitShadowUnblock && !hasBlockingShadow,
  };
}

export async function checkAccountBlockStatusForAuth(params: {
  uid?: string | null;
  email?: string | null;
  preferServer?: boolean;
}): Promise<{
  isBlocked: boolean;
  primaryExplicitlyUnblocked: boolean;
  forceLogoutTriggered: boolean;
}> {
  const cleanEmail = (params.email || auth.currentUser?.email || '').trim().toLowerCase();
  const cleanUid = (params.uid || auth.currentUser?.uid || '').trim();
  if (!cleanUid && !cleanEmail) {
    return {
      isBlocked: false,
      primaryExplicitlyUnblocked: false,
      forceLogoutTriggered: false,
    };
  }

  const preferServer = params.preferServer !== false;
  const authUid = auth.currentUser?.uid && !auth.currentUser.isAnonymous ? auth.currentUser.uid : '';
  const emailShadowUid = cleanEmail ? `usr_${(await sha256String(cleanEmail)).slice(0, 20)}` : '';
  const legacyShadowUid = cleanUid && !cleanUid.startsWith('usr_') ? `usr_${cleanUid}` : '';
  const mappedLocalUid = cleanEmail ? storage.findUidByEmail(cleanEmail) : null;
  const primaryCandidateUids = Array.from(
    new Set([cleanUid, authUid, mappedLocalUid].filter((id): id is string => Boolean(id)))
  );
  const shadowIds = Array.from(
    new Set([emailShadowUid, legacyShadowUid].filter((id) => Boolean(id) && !primaryCandidateUids.includes(id)))
  );

  const readOne = (collName: 'users' | 'userAccounts' | 'userWallets' | 'wallets', id: string) =>
    getDocServerFirst(doc(db, collName, id), preferServer);

  const primaryReads = primaryCandidateUids.flatMap((id) => [
    readOne('users', id),
    !userAccountsPermissionDenied ? readOne('userAccounts', id) : Promise.resolve(null),
    readOne('userWallets', id),
    readOne('wallets', id),
  ]);
  const shadowReads = shadowIds.flatMap((sId) => [
    readOne('users', sId),
    !userAccountsPermissionDenied ? readOne('userAccounts', sId) : Promise.resolve(null),
    readOne('userWallets', sId),
    readOne('wallets', sId),
  ]);

  // Also check any other users/userAccounts/userWallets/wallets doc matching this verified Gmail
  const canQueryByEmail = Boolean(cleanEmail && auth.currentUser && !auth.currentUser.isAnonymous);
  const emailQueries = canQueryByEmail
    ? [
        getDocsServerFirst(
          query(collection(db, 'users'), where('email', '==', cleanEmail), limit(5)),
          preferServer
        ),
        !userAccountsPermissionDenied
          ? getDocsServerFirst(
              query(collection(db, 'userAccounts'), where('email', '==', cleanEmail), limit(5)),
              preferServer
            )
          : Promise.resolve(null),
        readOne('userWallets', cleanEmail),
        readOne('wallets', cleanEmail),
      ]
    : [];

  const [primaryResults, shadowResults, emailQueryResults] = await Promise.all([
    Promise.allSettled(primaryReads),
    Promise.allSettled(shadowReads),
    Promise.allSettled(emailQueries),
  ]);

  const primaryUserDocs: Array<Record<string, unknown>> = [];
  const primaryAccDocs: Array<Record<string, unknown>> = [];
  const primaryWalletDocs: Array<Record<string, unknown>> = [];
  const seenPrimaryPaths = new Set<string>();
  const recordPrimarySnap = (
    snap: DocumentSnapshot<DocumentData> | null,
    kind: 'user' | 'acc' | 'wallet'
  ) => {
    if (!snap || !snap.exists()) return;
    if (!docMatchesExpectedEmail(snap.data() as Record<string, unknown>, cleanEmail)) return;
    if (seenPrimaryPaths.has(snap.ref.path)) return;
    seenPrimaryPaths.add(snap.ref.path);
    const data = snap.data() as Record<string, unknown>;
    if (kind === 'user') primaryUserDocs.push(data);
    else if (kind === 'acc') primaryAccDocs.push(data);
    else primaryWalletDocs.push(data);
  };

  for (let i = 0; i < primaryCandidateUids.length; i += 1) {
    const base = i * 4;
    const uRes = primaryResults[base];
    const aRes = primaryResults[base + 1];
    const wRes = primaryResults[base + 2];
    const lwRes = primaryResults[base + 3];
    recordPrimarySnap(uRes?.status === 'fulfilled' ? uRes.value : null, 'user');
    recordPrimarySnap(aRes?.status === 'fulfilled' ? aRes.value : null, 'acc');
    recordPrimarySnap(wRes?.status === 'fulfilled' ? wRes.value : null, 'wallet');
    recordPrimarySnap(lwRes?.status === 'fulfilled' ? lwRes.value : null, 'wallet');
  }

  for (let i = 0; i < emailQueryResults.length; i += 1) {
    const r = emailQueryResults[i];
    if (r?.status !== 'fulfilled' || !r.value) continue;
    if (i < 2 && 'docs' in r.value) {
      (r.value as QuerySnapshot<DocumentData>).docs.forEach((d) => {
        if (!d.id.startsWith('usr_')) {
          recordPrimarySnap(d, i === 0 ? 'user' : 'acc');
        }
      });
    } else if (i >= 2 && 'exists' in r.value) {
      recordPrimarySnap(r.value as DocumentSnapshot<DocumentData>, 'wallet');
    }
  }

  const shadowDocs: Array<Record<string, unknown>> = [];
  for (const r of shadowResults) {
    if (r.status === 'fulfilled' && r.value && r.value.exists()) {
      const data = r.value.data() as Record<string, unknown>;
      if (docMatchesExpectedEmail(data, cleanEmail)) {
        shadowDocs.push(data);
      }
    }
  }

  const res = resolveAccountSuspensionState({
    userDoc: primaryUserDocs[0] ?? null,
    accountDoc: primaryAccDocs[0] ?? null,
    extraPrimaryDocs: [
      ...primaryUserDocs.slice(1),
      ...primaryAccDocs.slice(1),
      ...primaryWalletDocs,
    ],
    shadowDocs,
  });

  const allCheckedDocs = [
    ...primaryUserDocs,
    ...primaryAccDocs,
    ...primaryWalletDocs,
    ...shadowDocs,
  ];
  const forceLogoutAtMs = resolveDocsForceLogoutMs(allCheckedDocs);
  const sessionLoginMs = storage.getLastSessionLoginMs();
  const forceLogoutTriggered =
    forceLogoutAtMs > 0 && sessionLoginMs > 0 && forceLogoutAtMs > sessionLoginMs;

  setClientBlockedState({
    uid: cleanUid || authUid,
    email: cleanEmail,
    linkedUids: primaryCandidateUids,
    blocked: res.isBlocked,
    persist: true,
  });

  return {
    ...res,
    forceLogoutTriggered,
  };
}

export function normalizePhoneVariants(rawPhone?: string | null): string[] {
  if (!rawPhone) return [];
  const cleaned = rawPhone.trim().replace(/[^\d+]/g, '');
  if (!cleaned) return [];
  const digits = cleaned.replace(/\D/g, '');
  const variants = new Set<string>([rawPhone.trim(), cleaned]);
  if (digits.length >= 10) {
    const last10 = digits.slice(-10);
    variants.add(`0${last10}`);
    variants.add(`+92${last10}`);
    variants.add(`92${last10}`);
    variants.add(last10);
  }
  return Array.from(variants).filter((v) => v.length >= 7);
}

export interface HighestValueCanonicalAccountResult {
  canonicalUid: string;
  matchedUids: string[];
  allLinkedUids: string[];
  bestBalancePKR: number;
  bestVoucherPKR: number;
  bestName: string;
  bestPhone: string;
  bestEmail: string;
  role: string;
  isBlocked: boolean;
}

export async function resolveHighestValueCanonicalAccount(params: {
  authUid?: string | null;
  email?: string | null;
  phone?: string | null;
  extraCandidateUids?: Array<string | null | undefined>;
  preferServer?: boolean;
}): Promise<HighestValueCanonicalAccountResult> {
  const preferServer = params.preferServer !== false;
  if (!auth.currentUser) {
    await ensureFirebaseAuth().catch(() => null);
  }
  const rawInputEmail = (params.email || auth.currentUser?.email || '').trim();
  const cleanEmail = rawInputEmail.toLowerCase();
  const isCurrentAuthAnon = Boolean(auth.currentUser?.isAnonymous);
  const authSelfUid = !isCurrentAuthAnon ? auth.currentUser?.uid || '' : '';
  const rawAuthUid = (params.authUid || authSelfUid || '').trim();
  const phoneVariants = normalizePhoneVariants(params.phone);
  const emailShadowUid = cleanEmail ? `usr_${(await sha256String(cleanEmail)).slice(0, 20)}` : '';
  const mappedLocalUid = cleanEmail ? storage.findUidByEmail(cleanEmail) : null;

  const discoveredIds = new Set<string>();
  const addId = (val?: unknown) => {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      // Never treat email-keyed mirror IDs (e.g. wallets/{emailLower}, adminRoles/{emailLower}) as a canonical UID!
      if (isValidCanonicalUidStr(trimmed)) {
        discoveredIds.add(trimmed);
      }
    }
  };

  if (rawAuthUid && (!auth.currentUser?.isAnonymous || rawAuthUid !== auth.currentUser.uid)) {
    addId(rawAuthUid);
  }
  if (authSelfUid) {
    addId(authSelfUid);
  }
  addId(mappedLocalUid);
  addId(emailShadowUid);
  for (const extra of params.extraCandidateUids || []) {
    addId(extra);
  }

  interface CandidateDocs {
    userSnap: DocumentSnapshot<DocumentData> | null;
    accSnap: DocumentSnapshot<DocumentData> | null;
    walletSnap: DocumentSnapshot<DocumentData> | null;
    legacyWalletSnap: DocumentSnapshot<DocumentData> | null;
    adminRoleSnap: DocumentSnapshot<DocumentData> | null;
  }

  const candidateDocsMap = new Map<string, CandidateDocs>();
  const ensureBucket = (uidKey: string): CandidateDocs => {
    let entry = candidateDocsMap.get(uidKey);
    if (!entry) {
      entry = {
        userSnap: null,
        accSnap: null,
        walletSnap: null,
        legacyWalletSnap: null,
        adminRoleSnap: null,
      };
      candidateDocsMap.set(uidKey, entry);
    }
    return entry;
  };

  const emailMirrorDocs: {
    walletData: Record<string, unknown> | null;
    adminRoleData: Record<string, unknown> | null;
  } = { walletData: null, adminRoleData: null };

  // 1. Run Firestore queries by normalized email, phone variants, and linkedUids when authenticated
  if (auth.currentUser) {
    const queryTasks: Array<Promise<void>> = [];
    const runCollectionQuery = (
      colName: 'users' | 'userAccounts' | 'userWallets' | 'wallets',
      q: ReturnType<typeof query>
    ) => {
      queryTasks.push(
        getDocsServerFirst(q, preferServer)
          .then((snap) => {
            snap.docs.forEach((d) => {
              const data = d.data() as Record<string, unknown>;
              const dEmail = readDocEmailLower(data);
              // STRICT GMAIL ISOLATION: Never pull or link another Gmail's document on a shared device
              if (cleanEmail && dEmail && dEmail !== cleanEmail) {
                return;
              }
              addId(data.canonicalUid);
              addId(data.ownerUid);
              addId(data.userId);
              addId(data.uid);
              if (Array.isArray(data.linkedUids)) {
                data.linkedUids.forEach((lid) => addId(lid));
              }
              if (d.id.includes('@')) {
                if (colName === 'wallets' && !emailMirrorDocs.walletData) {
                  emailMirrorDocs.walletData = data;
                }
                return;
              }
              addId(d.id);
              const bucket = ensureBucket(d.id);
              if (colName === 'users') bucket.userSnap = d as unknown as DocumentSnapshot<DocumentData>;
              else if (colName === 'userAccounts') bucket.accSnap = d as unknown as DocumentSnapshot<DocumentData>;
              else if (colName === 'wallets') bucket.legacyWalletSnap = d as unknown as DocumentSnapshot<DocumentData>;
              else bucket.walletSnap = d as unknown as DocumentSnapshot<DocumentData>;
            });
          })
          .catch(() => {
            // Non-fatal if rule/index skips query
          })
      );
    };

    if (cleanEmail) {
      const emailCandidates =
        rawInputEmail && rawInputEmail !== cleanEmail ? [cleanEmail, rawInputEmail] : [cleanEmail];
      queryTasks.push(
        getDocServerFirst(doc(db, 'wallets', cleanEmail), preferServer)
          .then((snap) => {
            if (snap.exists()) {
              const d = snap.data() as Record<string, unknown>;
              emailMirrorDocs.walletData = d;
              addId(d.canonicalUid);
              addId(d.ownerUid);
              addId(d.userId);
              addId(d.uid);
            }
          })
          .catch(() => {}),
        getDocServerFirst(doc(db, 'adminRoles', cleanEmail), preferServer)
          .then((snap) => {
            if (snap.exists()) {
              const d = snap.data() as Record<string, unknown>;
              emailMirrorDocs.adminRoleData = d;
              addId(d.uid);
              addId(d.userId);
              addId(d.ownerUid);
            }
          })
          .catch(() => {})
      );
      for (const em of emailCandidates) {
        runCollectionQuery(
          'users',
          query(collection(db, 'users'), where('email', '==', em), limit(10))
        );
        runCollectionQuery(
          'users',
          query(collection(db, 'users'), where('emailLower', '==', cleanEmail), limit(10))
        );
        runCollectionQuery(
          'users',
          query(collection(db, 'users'), where('userEmail', '==', em), limit(10))
        );
        runCollectionQuery(
          'userAccounts',
          query(collection(db, 'userAccounts'), where('email', '==', em), limit(10))
        );
        runCollectionQuery(
          'userAccounts',
          query(collection(db, 'userAccounts'), where('emailLower', '==', cleanEmail), limit(10))
        );
        runCollectionQuery(
          'userAccounts',
          query(collection(db, 'userAccounts'), where('userEmail', '==', em), limit(10))
        );
        runCollectionQuery(
          'userWallets',
          query(collection(db, 'userWallets'), where('userEmail', '==', em), limit(10))
        );
        runCollectionQuery(
          'userWallets',
          query(collection(db, 'userWallets'), where('email', '==', em), limit(10))
        );
        runCollectionQuery(
          'userWallets',
          query(collection(db, 'userWallets'), where('emailLower', '==', cleanEmail), limit(10))
        );
        runCollectionQuery(
          'wallets',
          query(collection(db, 'wallets'), where('userEmail', '==', em), limit(10))
        );
        runCollectionQuery(
          'wallets',
          query(collection(db, 'wallets'), where('email', '==', em), limit(10))
        );
        runCollectionQuery(
          'wallets',
          query(collection(db, 'wallets'), where('emailLower', '==', cleanEmail), limit(10))
        );
      }
    }

    for (const pVar of phoneVariants.slice(0, 3)) {
      runCollectionQuery(
        'users',
        query(collection(db, 'users'), where('phone', '==', pVar), limit(5))
      );
      runCollectionQuery(
        'users',
        query(collection(db, 'users'), where('phoneNumber', '==', pVar), limit(5))
      );
      runCollectionQuery(
        'userAccounts',
        query(collection(db, 'userAccounts'), where('phone', '==', pVar), limit(5))
      );
    }

    if (authSelfUid) {
      runCollectionQuery(
        'users',
        query(
          collection(db, 'users'),
          where('linkedUids', 'array-contains', authSelfUid),
          limit(10)
        )
      );
      runCollectionQuery(
        'userAccounts',
        query(
          collection(db, 'userAccounts'),
          where('linkedUids', 'array-contains', authSelfUid),
          limit(10)
        )
      );
    }

    await Promise.allSettled(queryTasks);
  }

  // 2. Direct getDoc across all discovered IDs (capped at 15) for users, userAccounts, userWallets, wallets, adminRoles
  const idList = Array.from(discoveredIds).slice(0, 15);
  await Promise.allSettled(
    idList.map(async (uidKey) => {
      const bucket = ensureBucket(uidKey);
      const [uRes, aRes, wRes, lwRes, arRes] = await Promise.allSettled([
        bucket.userSnap ? Promise.resolve(bucket.userSnap) : getDocServerFirst(doc(db, 'users', uidKey), preferServer),
        bucket.accSnap ? Promise.resolve(bucket.accSnap) : getDocServerFirst(doc(db, 'userAccounts', uidKey), preferServer),
        getDocServerFirst(doc(db, 'userWallets', uidKey), preferServer),
        getDocServerFirst(doc(db, 'wallets', uidKey), preferServer),
        getDocServerFirst(doc(db, 'adminRoles', uidKey), preferServer),
      ]);
      if (uRes.status === 'fulfilled' && uRes.value && uRes.value.exists()) {
        bucket.userSnap = uRes.value;
      }
      if (aRes.status === 'fulfilled' && aRes.value && aRes.value.exists()) {
        bucket.accSnap = aRes.value;
      }
      if (wRes.status === 'fulfilled' && wRes.value && wRes.value.exists()) {
        bucket.walletSnap = wRes.value;
      }
      if (lwRes.status === 'fulfilled' && lwRes.value && lwRes.value.exists()) {
        bucket.legacyWalletSnap = lwRes.value;
      }
      if (arRes.status === 'fulfilled' && arRes.value && arRes.value.exists()) {
        bucket.adminRoleSnap = arRes.value;
      }
    })
  );

  // Follow any canonicalUid references not yet fetched
  const extraCanonicalTargets: string[] = [];
  for (const [, bucket] of candidateDocsMap.entries()) {
    const uRefUid = safeStr(bucket.userSnap?.data()?.canonicalUid).trim();
    const aRefUid = safeStr(bucket.accSnap?.data()?.canonicalUid).trim();
    for (const refUid of [uRefUid, aRefUid]) {
      if (isValidCanonicalUidStr(refUid) && !candidateDocsMap.has(refUid)) {
        extraCanonicalTargets.push(refUid);
      }
    }
  }
  if (extraCanonicalTargets.length > 0) {
    await Promise.allSettled(
      Array.from(new Set(extraCanonicalTargets))
        .slice(0, 5)
        .map(async (uidKey) => {
          const bucket = ensureBucket(uidKey);
          const [uRes, aRes, wRes, lwRes, arRes] = await Promise.allSettled([
            getDocServerFirst(doc(db, 'users', uidKey), preferServer),
            getDocServerFirst(doc(db, 'userAccounts', uidKey), preferServer),
            getDocServerFirst(doc(db, 'userWallets', uidKey), preferServer),
            getDocServerFirst(doc(db, 'wallets', uidKey), preferServer),
            getDocServerFirst(doc(db, 'adminRoles', uidKey), preferServer),
          ]);
          if (uRes.status === 'fulfilled' && uRes.value.exists()) bucket.userSnap = uRes.value;
          if (aRes.status === 'fulfilled' && aRes.value.exists()) bucket.accSnap = aRes.value;
          if (wRes.status === 'fulfilled' && wRes.value.exists()) bucket.walletSnap = wRes.value;
          if (lwRes.status === 'fulfilled' && lwRes.value.exists()) bucket.legacyWalletSnap = lwRes.value;
          if (arRes.status === 'fulfilled' && arRes.value.exists()) bucket.adminRoleSnap = arRes.value;
        })
    );
  }

  interface ScoredCandidate {
    uid: string;
    score: number;
    bal: number;
    voucher: number;
    name: string;
    phone: string;
    email: string;
    role: string;
    isShadow: boolean;
    exists: boolean;
  }

  const scored: ScoredCandidate[] = [];
  const allLinkedSet = new Set<string>();
  const matchedExistingUids: string[] = [];

  for (const [uidKey, bucket] of candidateDocsMap.entries()) {
    const uDoc = bucket.userSnap?.exists() ? (bucket.userSnap.data() as Record<string, unknown>) : null;
    const aDoc = bucket.accSnap?.exists() ? (bucket.accSnap.data() as Record<string, unknown>) : null;
    const wDoc = bucket.walletSnap?.exists() ? (bucket.walletSnap.data() as Record<string, unknown>) : null;
    const lwDoc = bucket.legacyWalletSnap?.exists()
      ? (bucket.legacyWalletSnap.data() as Record<string, unknown>)
      : null;
    const arDoc = bucket.adminRoleSnap?.exists()
      ? (bucket.adminRoleSnap.data() as Record<string, unknown>)
      : null;

    const docEmail = safeStr(
      uDoc?.email || aDoc?.email || wDoc?.userEmail || lwDoc?.userEmail || arDoc?.email
    )
      .trim()
      .toLowerCase();
    // STRICT GMAIL ISOLATION: Reject any candidate belonging to a different Gmail
    if (cleanEmail && docEmail && docEmail !== cleanEmail) {
      continue;
    }
    const docPhone = safeStr(
      uDoc?.phone || uDoc?.phoneNumber || aDoc?.phone || aDoc?.phoneNumber || wDoc?.phoneNumber
    ).trim();

    // Verify ownership/match before ranking foreign records
    const isShadow = uidKey.startsWith('usr_');
    const idMatchesCaller =
      uidKey === rawAuthUid ||
      uidKey === emailShadowUid ||
      uidKey === mappedLocalUid ||
      Boolean(authSelfUid && uidKey === authSelfUid);
    const emailMatches = Boolean(cleanEmail && docEmail && docEmail === cleanEmail);
    const phoneMatches =
      phoneVariants.length > 0 &&
      Boolean(docPhone) &&
      normalizePhoneVariants(docPhone).some((v) => phoneVariants.includes(v));
    const linkedMatches =
      Boolean(authSelfUid) &&
      ((Array.isArray(uDoc?.linkedUids) && uDoc.linkedUids.includes(authSelfUid)) ||
        (Array.isArray(aDoc?.linkedUids) && aDoc.linkedUids.includes(authSelfUid)));

    const docExists = Boolean(uDoc || aDoc || wDoc || lwDoc || arDoc);
    if (!idMatchesCaller && !emailMatches && !phoneMatches && !linkedMatches) {
      continue;
    }

    allLinkedSet.add(uidKey);
    if (Array.isArray(uDoc?.linkedUids)) {
      uDoc.linkedUids.forEach((lid) => {
        if (typeof lid === 'string' && lid.trim()) allLinkedSet.add(lid.trim());
      });
    }
    if (Array.isArray(aDoc?.linkedUids)) {
      aDoc.linkedUids.forEach((lid) => {
        if (typeof lid === 'string' && lid.trim()) allLinkedSet.add(lid.trim());
      });
    }
    if (docExists) {
      matchedExistingUids.push(uidKey);
    }

    const walletBal = Math.max(0, readDocBalancePKR(wDoc), readDocBalancePKR(lwDoc));
    const accountBal = Math.max(0, readDocBalancePKR(uDoc), readDocBalancePKR(aDoc));
    const bal = Math.max(walletBal, accountBal);
    const voucher = Math.max(
      0,
      safeNum(wDoc?.returnVoucherBalancePKR, 0),
      safeNum(lwDoc?.returnVoucherBalancePKR, 0),
      safeNum(uDoc?.returnVoucherBalancePKR, 0)
    );
    const totalEarned = Math.max(
      0,
      safeNum(wDoc?.totalEarnedPKR, 0),
      safeNum(uDoc?.totalEarnedPKR, 0)
    );
    const approvedTasks = Math.max(
      0,
      safeNum(wDoc?.approvedTasksCount, 0),
      safeNum(uDoc?.approvedTasksCount, 0)
    );
    const referralsCount = Math.max(
      0,
      safeNum(wDoc?.totalReferralsCount, 0),
      safeNum(wDoc?.referredUsersCount, 0)
    );
    const role = pickHighestAuthorityRole(
      readActiveAdminRoleDoc(arDoc),
      safeStr(uDoc?.role),
      safeStr(aDoc?.role),
      uDoc?.isOwner === true || aDoc?.isOwner === true ? 'owner' : undefined,
      uDoc?.isAdmin === true || aDoc?.isAdmin === true ? 'admin' : undefined
    );
    const isOwnerOrAdmin = isStaffRole(role, docEmail || cleanEmail);

    const providerStr = safeStr(uDoc?.authProvider || aDoc?.authProvider).toLowerCase();
    const isGoogleLinked =
      !isShadow &&
      (uDoc?.googleLinked === true ||
        aDoc?.googleLinked === true ||
        providerStr === 'google' ||
        (auth.currentUser?.uid === uidKey &&
          auth.currentUser.providerData?.some((p) => p.providerId === 'google.com')));

    const candidateName = resolveBestRealUserName(
      [uDoc?.name, aDoc?.name, wDoc?.userName],
      docEmail || cleanEmail
    );

    let score = 0;
    if (docExists) score += 100;
    if (isOwnerOrAdmin) score += 1_000_000_000;
    if (bal > 0) score += 100_000_000 + Math.round(bal * 100);
    if (voucher > 0) score += 5_000_000 + Math.round(voucher * 10);
    if (
      totalEarned > 0 ||
      approvedTasks > 0 ||
      referralsCount > 0 ||
      wDoc?.hasPurchasedMin200Package ||
      uDoc?.isBuyer ||
      aDoc?.isBuyer
    ) {
      score += 2_000_000 + Math.round(totalEarned * 10) + approvedTasks * 100 + referralsCount * 500;
    }
    if (isGoogleLinked) score += 500_000;
    else if (!isShadow) score += 100_000;
    if (uDoc || aDoc || wDoc) score += 10_000;
    if (!isPlaceholderUserName(candidateName)) score += 1_000;
    if (docPhone) score += 500;
    // Prefer canonical primary account when doc isn't explicitly a redirected mirror
    if (!safeStr(uDoc?.canonicalUid).trim() || safeStr(uDoc?.canonicalUid).trim() === uidKey) {
      score += 250;
    }

    scored.push({
      uid: uidKey,
      score,
      bal,
      voucher,
      name: candidateName,
      phone: docPhone,
      email: docEmail || cleanEmail,
      role: role || 'user',
      isShadow,
      exists: docExists,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const winner = scored[0];
  const canonicalUid =
    winner?.uid || rawAuthUid || mappedLocalUid || emailShadowUid || '';

  const winnerBucket = canonicalUid ? candidateDocsMap.get(canonicalUid) : undefined;
  const winnerUserSnap = winnerBucket?.userSnap || null;
  const winnerAccSnap = winnerBucket?.accSnap || null;

  const extraPrimaryMatchedDocs = matchedExistingUids
    .filter((id) => id !== canonicalUid && !id.startsWith('usr_'))
    .flatMap((id) => {
      const b = candidateDocsMap.get(id);
      return [
        b?.userSnap?.exists() ? (b.userSnap.data() as Record<string, unknown>) : null,
        b?.accSnap?.exists() ? (b.accSnap.data() as Record<string, unknown>) : null,
      ];
    });

  let blockRes = resolveAccountSuspensionState({
    userDoc: winnerUserSnap?.exists() ? (winnerUserSnap.data() as Record<string, unknown>) : null,
    accountDoc: winnerAccSnap?.exists() ? (winnerAccSnap.data() as Record<string, unknown>) : null,
    extraPrimaryDocs: extraPrimaryMatchedDocs,
    shadowDocs: matchedExistingUids
      .filter((id) => id !== canonicalUid && id.startsWith('usr_'))
      .flatMap((id) => {
        const b = candidateDocsMap.get(id);
        return [
          b?.userSnap?.exists() ? (b.userSnap.data() as Record<string, unknown>) : null,
          b?.accSnap?.exists() ? (b.accSnap.data() as Record<string, unknown>) : null,
        ];
      }),
  });

  let refreshedServerUserDoc: Record<string, unknown> | null = null;
  let refreshedServerAccDoc: Record<string, unknown> | null = null;
  let refreshedServerWalletDoc: Record<string, unknown> | null = null;
  let refreshedServerLegacyWalletDoc: Record<string, unknown> | null = null;

  const anyPrimaryCached = Boolean(
    winnerUserSnap?.metadata.fromCache || winnerAccSnap?.metadata.fromCache
  );
  const extraPrimaryIds = matchedExistingUids.filter(
    (id) => id !== canonicalUid && !id.startsWith('usr_')
  );
  if ((blockRes.isBlocked || anyPrimaryCached) && canonicalUid) {
    const [sUserRes, sAccRes, sWalletRes, sLegacyWalletRes, ...extraPrimaryServerReads] =
      await Promise.allSettled([
        getDocFromServer(doc(db, 'users', canonicalUid)),
        getDocFromServer(doc(db, 'userAccounts', canonicalUid)),
        getDocFromServer(doc(db, 'userWallets', canonicalUid)),
        getDocFromServer(doc(db, 'wallets', canonicalUid)),
        ...extraPrimaryIds.flatMap((id) => [
          getDocFromServer(doc(db, 'users', id)),
          getDocFromServer(doc(db, 'userAccounts', id)),
        ]),
      ]);
    if (sUserRes.status === 'fulfilled' && sUserRes.value.exists()) {
      refreshedServerUserDoc = sUserRes.value.data() as Record<string, unknown>;
    }
    if (sAccRes.status === 'fulfilled' && sAccRes.value.exists()) {
      refreshedServerAccDoc = sAccRes.value.data() as Record<string, unknown>;
    }
    if (sWalletRes.status === 'fulfilled' && sWalletRes.value.exists()) {
      refreshedServerWalletDoc = sWalletRes.value.data() as Record<string, unknown>;
    }
    if (sLegacyWalletRes.status === 'fulfilled' && sLegacyWalletRes.value.exists()) {
      refreshedServerLegacyWalletDoc = sLegacyWalletRes.value.data() as Record<string, unknown>;
    }
    if (
      sUserRes.status === 'fulfilled' ||
      sAccRes.status === 'fulfilled' ||
      extraPrimaryServerReads.some((r) => r.status === 'fulfilled')
    ) {
      const refreshedExtraPrimaryDocs: Array<Record<string, unknown> | null> = [];
      for (const r of extraPrimaryServerReads) {
        if (r.status === 'fulfilled' && r.value.exists()) {
          const data = r.value.data() as Record<string, unknown>;
          if (docMatchesExpectedEmail(data, cleanEmail)) {
            refreshedExtraPrimaryDocs.push(data);
          }
        }
      }
      blockRes = resolveAccountSuspensionState({
        userDoc:
          sUserRes.status === 'fulfilled'
            ? refreshedServerUserDoc
            : winnerUserSnap?.exists()
              ? (winnerUserSnap.data() as Record<string, unknown>)
              : null,
        accountDoc:
          sAccRes.status === 'fulfilled'
            ? refreshedServerAccDoc
            : winnerAccSnap?.exists()
              ? (winnerAccSnap.data() as Record<string, unknown>)
              : null,
        extraPrimaryDocs:
          extraPrimaryServerReads.some((r) => r.status === 'fulfilled')
            ? refreshedExtraPrimaryDocs
            : extraPrimaryMatchedDocs,
      });
    }
  }

  if (canonicalUid) allLinkedSet.add(canonicalUid);
  if (rawAuthUid) allLinkedSet.add(rawAuthUid);
  if (emailShadowUid) allLinkedSet.add(emailShadowUid);

  const emailMirrorBalancePKR = readDocBalancePKR(emailMirrorDocs.walletData);
  const emailMirrorVoucherPKR = Math.max(
    0,
    safeNum(emailMirrorDocs.walletData?.returnVoucherBalancePKR, 0)
  );

  const serverRefreshedBalancePKR = Math.max(
    0,
    readDocBalancePKR(refreshedServerWalletDoc),
    readDocBalancePKR(refreshedServerLegacyWalletDoc),
    readDocBalancePKR(refreshedServerUserDoc),
    readDocBalancePKR(refreshedServerAccDoc)
  );
  const serverRefreshedVoucherPKR = Math.max(
    0,
    safeNum(refreshedServerWalletDoc?.returnVoucherBalancePKR, 0),
    safeNum(refreshedServerLegacyWalletDoc?.returnVoucherBalancePKR, 0),
    safeNum(refreshedServerUserDoc?.returnVoucherBalancePKR, 0)
  );

  const bestBalancePKR = Math.max(
    0,
    emailMirrorBalancePKR,
    serverRefreshedBalancePKR,
    ...scored.map((s) => s.bal)
  );
  const bestVoucherPKR = Math.max(
    0,
    emailMirrorVoucherPKR,
    serverRefreshedVoucherPKR,
    ...scored.map((s) => s.voucher)
  );
  const bestPhone =
    safeStr(
      refreshedServerUserDoc?.phone ||
        refreshedServerUserDoc?.phoneNumber ||
        refreshedServerAccDoc?.phone ||
        refreshedServerAccDoc?.phoneNumber ||
        refreshedServerWalletDoc?.phoneNumber
    ).trim() ||
    scored.find((s) => s.phone)?.phone ||
    (params.phone || '').trim().slice(0, 30);
  const bestEmail =
    scored.find((s) => s.email)?.email || cleanEmail || 'user@gmail.com';
  const bestName = resolveBestRealUserName(
    [
      refreshedServerUserDoc?.name,
      refreshedServerAccDoc?.name,
      refreshedServerWalletDoc?.userName,
      ...scored.map((s) => s.name),
      emailMirrorDocs.walletData?.userName,
      emailMirrorDocs.adminRoleData?.name,
    ],
    bestEmail
  );
  const bestRole = resolveAuthoritativeUserRole({
    accDocs: [refreshedServerUserDoc, refreshedServerAccDoc],
    adminRoleDocs: [emailMirrorDocs.adminRoleData],
    email: bestEmail,
  });

  return {
    canonicalUid,
    matchedUids: matchedExistingUids,
    allLinkedUids: Array.from(allLinkedSet),
    bestBalancePKR,
    bestVoucherPKR,
    bestName,
    bestPhone,
    bestEmail,
    role: bestRole || 'user',
    isBlocked: blockRes.isBlocked,
  };
}

export interface CanonicalResolvedProfile {
  uid: string;
  name: string;
  email: string;
  walletBalance: number;
  balancePKR: number;
  isVerified: boolean;
  role: string;
  linkedUids: string[];
}

export async function forceLoadCanonicalAccountByEmail(
  rawEmail: string
): Promise<CanonicalResolvedProfile> {
  const trimmedEmail = rawEmail.trim();
  const cleanEmail = trimmedEmail.toLowerCase();
  await ensureFirebaseAuth().catch(() => null);

  const shadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
  const mappedUid = storage.findUidByEmail(cleanEmail);
  const realAuthUid = auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null;

  const resolution = await resolveHighestValueCanonicalAccount({
    email: trimmedEmail || cleanEmail,
    authUid: realAuthUid || mappedUid || shadowUid,
    extraCandidateUids: [mappedUid, shadowUid],
  });

  const canonicalUid = resolution.canonicalUid || mappedUid || shadowUid;
  const bestBal = resolution.bestBalancePKR;
  const bestName = resolution.bestName || cleanEmail.split('@')[0] || 'Boss Member';
  const bestRole = resolution.role || 'user';
  const allLinked = resolution.allLinkedUids.length > 0 ? resolution.allLinkedUids : [canonicalUid];

  setCanonicalSessionMapping(canonicalUid, allLinked, cleanEmail);
  storage.mapEmailToUid(cleanEmail, canonicalUid);
  storage.syncBiometricAndSecurityCredentials(canonicalUid, shadowUid);
  if (mappedUid && mappedUid !== canonicalUid) {
    storage.syncBiometricAndSecurityCredentials(canonicalUid, mappedUid);
  }

  // Set user profile directly into localStorage
  storage.saveUser({
    userId: canonicalUid,
    name: bestName,
    identifier: cleanEmail,
    authType: AuthType.GOOGLE,
    joinedTimestampMillis: Date.now(),
    referralCode: `BOSS-${canonicalUid.slice(-6).toUpperCase()}`,
    isPhoneVerified: true,
    isGoogleVerified: true,
  });

  return {
    uid: canonicalUid,
    name: bestName,
    email: cleanEmail,
    walletBalance: bestBal,
    balancePKR: bestBal,
    isVerified: true,
    role: bestRole,
    linkedUids: allLinked,
  };
}

export interface CanonicalSyncAndMergeParams {
  fbUser: {
    uid: string;
    email?: string | null;
    displayName?: string | null;
    photoURL?: string | null;
    emailVerified?: boolean;
  };
  hintName?: string | null;
  hintPhone?: string | null;
  hintAddress?: string | null;
  hintCnic?: string | null;
  previousShadowUid?: string | null;
  platform?: 'android_apk' | 'windows_exe' | 'web';
  deviceId?: string;
  authProvider?: 'google' | 'gmail_otp' | 'password' | 'biometric' | 'quick_pin';
}

export interface CanonicalSyncAndMergeResult {
  uid: string;
  email: string;
  name: string;
  phone: string;
  walletBalancePKR: number;
  isBlocked: boolean;
  mergedShadowCount: number;
  linkedUids?: string[];
  role?: string;
}

export async function syncAndMergeCanonicalUserAccount(
  params: CanonicalSyncAndMergeParams
): Promise<CanonicalSyncAndMergeResult> {
  const incomingUid = params.fbUser.uid;
  const providerEmail =
    auth.currentUser?.providerData?.find((p) => typeof p?.email === 'string' && p.email.trim())?.email || '';
  const cleanEmail = (
    params.fbUser.email ||
    auth.currentUser?.email ||
    providerEmail ||
    ''
  )
    .trim()
    .toLowerCase();
  const safeEmail = cleanEmail || 'user@gmail.com';
  const fallbackName = resolveBestRealUserName(
    [params.hintName, params.fbUser.displayName],
    cleanEmail
  );

  const isOtpOrPasswordAuth =
    params.authProvider === 'gmail_otp' ||
    params.authProvider === 'password' ||
    params.authProvider === 'biometric' ||
    params.authProvider === 'quick_pin';
  if (
    !incomingUid ||
    (!isOtpOrPasswordAuth && (!auth.currentUser || auth.currentUser.uid !== incomingUid)) ||
    params.fbUser.emailVerified === false
  ) {
    return {
      uid: incomingUid,
      email: safeEmail,
      name: fallbackName,
      phone: (params.hintPhone || '').trim(),
      walletBalancePKR: 0,
      isBlocked: false,
      mergedShadowCount: 0,
    };
  }

  // Always resolve the highest-value primary account across users/userAccounts/wallets first!
  const resolution = await resolveHighestValueCanonicalAccount({
    authUid: incomingUid,
    email: cleanEmail,
    phone: params.hintPhone,
    extraCandidateUids: [params.previousShadowUid],
  });

  const uid = resolution.canonicalUid || incomingUid;
  const currentAuthUser = auth.currentUser;
  const currentAuthUid = currentAuthUser && !currentAuthUser.isAnonymous ? currentAuthUser.uid : '';
  const allLinkedUids = Array.from(
    new Set(
      [
        uid,
        incomingUid,
        currentAuthUid,
        ...resolution.allLinkedUids,
      ].filter((id): id is string => Boolean(id) && id.trim().length > 0)
    )
  ).slice(0, 30);

  setCanonicalSessionMapping(uid, allLinkedUids, cleanEmail);

  const deviceId = (params.deviceId || storage.getOrCreateDeviceId()).slice(0, 128);
  const platform = params.platform || 'web';
  const authProvider = params.authProvider || 'google';
  const lastLoginAt = new Date().toISOString().slice(0, 64);

  const emailShadowUid = cleanEmail ? `usr_${(await sha256String(cleanEmail)).slice(0, 20)}` : '';
  const legacyShadowUid = `usr_${uid}`;
  const mappedLocalUid = cleanEmail ? storage.findUidByEmail(cleanEmail) : null;
  const prevShadow = params.previousShadowUid?.trim() || null;

  const candidateShadowIds = Array.from(
    new Set(
      [
        emailShadowUid,
        legacyShadowUid,
        mappedLocalUid,
        prevShadow,
        incomingUid,
        currentAuthUid,
        ...resolution.matchedUids,
      ].filter((id): id is string => Boolean(id) && id !== uid)
    )
  );
  // Only auto-delete/merge usr_ shadow docs (NEVER delete another real Firebase UID)
  const firestoreShadowIds = candidateShadowIds.filter((id) => /^usr_[a-zA-Z0-9_-]+$/.test(id));

  const userRef = doc(db, 'users', uid);
  const accRef = doc(db, 'userAccounts', uid);
  const walletRef = doc(db, 'userWallets', uid);

  const [canonUserRes, canonAccRes, canonWalletRes, ...shadowReads] = await Promise.allSettled([
    getDocServerFirst(userRef, true),
    getDocServerFirst(accRef, true),
    getDocServerFirst(walletRef, true),
    ...firestoreShadowIds.flatMap((sId) => [
      getDocServerFirst(doc(db, 'users', sId), true),
      getDocServerFirst(doc(db, 'userAccounts', sId), true),
      getDocServerFirst(doc(db, 'userWallets', sId), true),
      getDocServerFirst(doc(db, 'wallets', sId), true),
    ]),
  ]);

  const [userExistence, accExistence, walletExistence] = await Promise.all([
    ensureMissingDocConfirmedOnServer(userRef, canonUserRes),
    ensureMissingDocConfirmedOnServer(accRef, canonAccRes),
    ensureMissingDocConfirmedOnServer(walletRef, canonWalletRes),
  ]);

  let canonUserSnap = userExistence.snap && userExistence.exists ? userExistence.snap : null;
  let canonAccSnap = accExistence.snap && accExistence.exists ? accExistence.snap : null;
  let canonWalletSnap = walletExistence.snap && walletExistence.exists ? walletExistence.snap : null;

  let canonUser = canonUserSnap ? (canonUserSnap.data() as Record<string, unknown>) : null;
  let canonAcc = canonAccSnap ? (canonAccSnap.data() as Record<string, unknown>) : null;
  let canonWallet = canonWalletSnap ? (canonWalletSnap.data() as Record<string, unknown>) : null;

  const canonUserVerifiedAbsent = !canonUser && userExistence.verifiedAbsent;
  const canonAccVerifiedAbsent = !canonAcc && accExistence.verifiedAbsent;
  const canonWalletVerifiedAbsent = !canonWallet && walletExistence.verifiedAbsent;

  interface ShadowRecordBundle {
    shadowId: string;
    userSnap: DocumentSnapshot<DocumentData> | null;
    accSnap: DocumentSnapshot<DocumentData> | null;
    userDoc: Record<string, unknown> | null;
    accDoc: Record<string, unknown> | null;
    walletDoc: Record<string, unknown> | null;
    legacyWalletDoc: Record<string, unknown> | null;
  }

  const shadowBundles: ShadowRecordBundle[] = [];
  for (let i = 0; i < firestoreShadowIds.length; i += 1) {
    const base = i * 4;
    const uR = shadowReads[base];
    const aR = shadowReads[base + 1];
    const wR = shadowReads[base + 2];
    const lwR = shadowReads[base + 3];
    const uSnap = uR?.status === 'fulfilled' && uR.value.exists() ? uR.value : null;
    const aSnap = aR?.status === 'fulfilled' && aR.value.exists() ? aR.value : null;
    const uDoc = uSnap ? (uSnap.data() as Record<string, unknown>) : null;
    const aDoc = aSnap ? (aSnap.data() as Record<string, unknown>) : null;
    const wDoc =
      wR?.status === 'fulfilled' && wR.value.exists()
        ? (wR.value.data() as Record<string, unknown>)
        : null;
    const lwDoc =
      lwR?.status === 'fulfilled' && lwR.value.exists()
        ? (lwR.value.data() as Record<string, unknown>)
        : null;
    const shadowEmail = safeStr(
      uDoc?.email || aDoc?.email || wDoc?.userEmail || lwDoc?.userEmail
    )
      .trim()
      .toLowerCase();
    if (cleanEmail && shadowEmail && shadowEmail !== cleanEmail) {
      // Never merge or delete a shadow doc that belongs to a different Gmail
      continue;
    }
    if (uDoc || aDoc || wDoc || lwDoc) {
      shadowBundles.push({
        shadowId: firestoreShadowIds[i],
        userSnap: uSnap,
        accSnap: aSnap,
        userDoc: uDoc,
        accDoc: aDoc,
        walletDoc: wDoc,
        legacyWalletDoc: lwDoc,
      });
    }
  }

  const shadowAccountDocs = shadowBundles.flatMap((b) => [b.userDoc, b.accDoc]).filter(Boolean);
  let blockResolution = resolveAccountSuspensionState({
    userDoc: canonUser,
    accountDoc: canonAcc,
    shadowDocs: shadowAccountDocs,
  });

  let didServerBlockRefresh = false;
  if (blockResolution.isBlocked || resolution.isBlocked) {
    const extraPrimaryIds = resolution.matchedUids.filter(
      (id) => id !== uid && !id.startsWith('usr_')
    );
    const [serverUserRes, serverAccRes, serverWalletRes, ...serverExtraReads] = await Promise.allSettled([
      getDocFromServer(userRef),
      getDocFromServer(accRef),
      getDocFromServer(walletRef),
      ...extraPrimaryIds.flatMap((pId) => [
        getDocFromServer(doc(db, 'users', pId)),
        getDocFromServer(doc(db, 'userAccounts', pId)),
      ]),
      ...firestoreShadowIds.flatMap((sId) => [
        getDocFromServer(doc(db, 'users', sId)),
        getDocFromServer(doc(db, 'userAccounts', sId)),
      ]),
    ]);

    const extraPrimaryCount = extraPrimaryIds.length * 2;
    const serverExtraPrimaryReads = serverExtraReads.slice(0, extraPrimaryCount);
    const serverShadowReads = serverExtraReads.slice(extraPrimaryCount);

    if (
      serverUserRes.status === 'fulfilled' ||
      serverAccRes.status === 'fulfilled' ||
      serverWalletRes.status === 'fulfilled' ||
      serverExtraReads.some((r) => r.status === 'fulfilled')
    ) {
      didServerBlockRefresh =
        serverUserRes.status === 'fulfilled' || serverAccRes.status === 'fulfilled';
      const sUser =
        serverUserRes.status === 'fulfilled' && serverUserRes.value.exists()
          ? (serverUserRes.value.data() as Record<string, unknown>)
          : null;
      const sAcc =
        serverAccRes.status === 'fulfilled' && serverAccRes.value.exists()
          ? (serverAccRes.value.data() as Record<string, unknown>)
          : null;
      const sWallet =
        serverWalletRes.status === 'fulfilled' && serverWalletRes.value.exists()
          ? (serverWalletRes.value.data() as Record<string, unknown>)
          : null;
      if (serverUserRes.status === 'fulfilled') {
        canonUserSnap = serverUserRes.value.exists() ? serverUserRes.value : null;
        canonUser = sUser;
      }
      if (serverAccRes.status === 'fulfilled') {
        canonAccSnap = serverAccRes.value.exists() ? serverAccRes.value : null;
        canonAcc = sAcc;
      }
      if (serverWalletRes.status === 'fulfilled') {
        canonWalletSnap = serverWalletRes.value.exists() ? serverWalletRes.value : null;
        canonWallet = sWallet;
      }
      const sExtraPrimaryDocs: Array<Record<string, unknown>> = [];
      for (const r of serverExtraPrimaryReads) {
        if (r.status === 'fulfilled' && r.value && r.value.exists()) {
          const data = r.value.data() as Record<string, unknown>;
          if (docMatchesExpectedEmail(data, cleanEmail)) {
            sExtraPrimaryDocs.push(data);
          }
        }
      }
      const sShadowDocs: Array<Record<string, unknown>> = [];
      for (const r of serverShadowReads) {
        if (r.status === 'fulfilled' && r.value && r.value.exists()) {
          const data = r.value.data() as Record<string, unknown>;
          if (docMatchesExpectedEmail(data, cleanEmail)) {
            sShadowDocs.push(data);
          }
        }
      }
      blockResolution = resolveAccountSuspensionState({
        userDoc: sUser,
        accountDoc: sAcc,
        extraPrimaryDocs: sExtraPrimaryDocs,
        shadowDocs: sShadowDocs,
      });
    }
  }

  const resolvedEmailForBlock = (cleanEmail || params.fbUser.email || '').trim().toLowerCase();
  const isEffectiveBlocked = didServerBlockRefresh
    ? blockResolution.isBlocked
    : blockResolution.isBlocked || resolution.isBlocked;
  setClientBlockedState({
    uid,
    email: resolvedEmailForBlock,
    linkedUids: allLinkedUids,
    blocked: isEffectiveBlocked,
    persist: true,
  });

  const canonKyc = storage.getUserKycProfile(uid);
  const shadowKycs = candidateShadowIds
    .map((id) => storage.getUserKycProfile(id))
    .filter((k): k is NonNullable<typeof k> => Boolean(k));
  const storedUser = storage.getUser();
  const storedUserMatchingEmail =
    storedUser && cleanEmail && storedUser.identifier.toLowerCase() === cleanEmail
      ? storedUser.name
      : null;

  const firstNonEmpty = (...vals: Array<unknown>): string => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
  };

  const bestName = resolveBestRealUserName(
    [
      resolution.bestName,
      params.hintName,
      ...shadowKycs.map((k) => k.fullName),
      canonKyc?.fullName,
      canonUser?.name,
      canonAcc?.name,
      canonWallet?.userName,
      ...shadowBundles.flatMap((b) => [b.userDoc?.name, b.accDoc?.name, b.walletDoc?.userName]),
      params.fbUser.displayName,
      storedUserMatchingEmail,
    ],
    safeEmail
  );

  const bestPhone = firstNonEmpty(
    params.hintPhone,
    resolution.bestPhone,
    ...shadowKycs.map((k) => k.phoneNumber),
    canonKyc?.phoneNumber,
    canonUser?.phone,
    canonUser?.phoneNumber,
    canonAcc?.phone,
    canonAcc?.phoneNumber,
    canonWallet?.phoneNumber,
    ...shadowBundles.flatMap((b) => [
      b.userDoc?.phone,
      b.userDoc?.phoneNumber,
      b.accDoc?.phone,
      b.accDoc?.phoneNumber,
      b.walletDoc?.phoneNumber,
    ])
  ).slice(0, 30);

  const bestAddress = firstNonEmpty(
    params.hintAddress,
    ...shadowKycs.map((k) => k.address),
    canonKyc?.address,
    canonWallet?.address,
    ...shadowBundles.map((b) => b.walletDoc?.address)
  ).slice(0, 240);

  const bestCnic = firstNonEmpty(
    params.hintCnic,
    ...shadowKycs.map((k) => k.cnic),
    canonKyc?.cnic,
    canonWallet?.cnic,
    ...shadowBundles.map((b) => b.walletDoc?.cnic)
  ).slice(0, 20);

  const bestPhoto = (
    params.fbUser.photoURL ||
    safeStr(canonUser?.photoURL) ||
    safeStr(shadowBundles[0]?.userDoc?.photoURL)
  )
    .trim()
    .slice(0, 1000);

  const canonResolvedBal = resolveAuthoritativeBalanceFromDocs([canonWallet, canonUser, canonAcc]);
  const canonWalletBal = readDocBalancePKR(canonWallet);
  const canonUserBal = readDocBalancePKR(canonUser);
  const canonAccBal = readDocBalancePKR(canonAcc);
  const canonVoucherBal = Math.max(0, safeNum(canonWallet?.returnVoucherBalancePKR, 0));

  if (isEffectiveBlocked) {
    return {
      uid,
      email: safeEmail,
      name: bestName,
      phone: bestPhone,
      walletBalancePKR: canonResolvedBal.balancePKR || resolution.bestBalancePKR,
      isBlocked: true,
      mergedShadowCount: 0,
      linkedUids: allLinkedUids,
      role: resolution.role,
    };
  }

  // Always point local email mapping + Fingerprint/PIN/Password credentials to canonicalUid
  if (cleanEmail) {
    storage.mapEmailToUid(cleanEmail, uid);
  }
  for (const sId of candidateShadowIds) {
    if (sId && sId !== uid) {
      storage.syncBiometricAndSecurityCredentials(uid, sId);
    }
  }
  if (bestPhone || bestAddress || bestCnic || shadowKycs.length > 0) {
    storage.saveUserKycProfile(uid, {
      fullName: bestName,
      address: bestAddress,
      phoneNumber: bestPhone,
      cnic: bestCnic,
      email: safeEmail,
    });
  }

  // If Firebase Auth is NOT signed in as the canonical user (e.g., anonymous Standard Session
  // or local OTP/Password session restore), return the resolved highest-value account without
  // attempting forbidden Firestore writes (eliminates 400 Bad Request / permission-denied).
  if (!canWriteToTargetUid(uid)) {
    return {
      uid,
      email: safeEmail,
      name: bestName,
      phone: bestPhone,
      walletBalancePKR: canonResolvedBal.balancePKR || resolution.bestBalancePKR,
      isBlocked: false,
      mergedShadowCount: 0,
      linkedUids: allLinkedUids,
      role: resolution.role,
    };
  }

  // Pick a usr_ shadow source with balance > 0 for atomic transfer (when present)
  let transferShadowId: string | null = null;
  let transferSourceType: 'userWallets' | 'users' | null = null;
  let transferBalancePKR = 0;
  let transferVoucherPKR = 0;

  for (const b of shadowBundles) {
    const wBal = readDocBalancePKR(b.walletDoc);
    const wVoucher = Math.max(0, safeNum(b.walletDoc?.returnVoucherBalancePKR, 0));
    if (b.walletDoc && (wBal > 0 || wVoucher > 0)) {
      transferShadowId = b.shadowId;
      transferSourceType = 'userWallets';
      transferBalancePKR = wBal;
      transferVoucherPKR = wVoucher;
      break;
    }
    const uBal = Math.max(readDocBalancePKR(b.userDoc), readDocBalancePKR(b.accDoc));
    if (b.userDoc && uBal > 0) {
      transferShadowId = b.shadowId;
      transferSourceType = 'users';
      transferBalancePKR = uBal;
      break;
    }
  }

  const nextCanonWalletBal = Math.round((canonWalletBal + transferBalancePKR) * 100) / 100;
  const nextCanonUserBal = Math.round((canonUserBal + transferBalancePKR) * 100) / 100;
  const nextCanonAccBal = Math.round((canonAccBal + transferBalancePKR) * 100) / 100;
  const nextCanonVoucherBal = Math.round((canonVoucherBal + transferVoucherPKR) * 100) / 100;
  const effectiveCanonBal =
    transferBalancePKR > 0
      ? Math.max(nextCanonWalletBal, nextCanonUserBal, nextCanonAccBal, transferBalancePKR)
      : canonResolvedBal.updatedMs > 0
        ? canonResolvedBal.balancePKR
        : Math.max(canonResolvedBal.balancePKR, resolution.bestBalancePKR);

  const emailPrefix = safeEmail.includes('@') ? safeEmail.split('@')[0]?.toLowerCase() || '' : '';
  const shouldUpgradeName = (existingRaw?: unknown): boolean => {
    if (typeof existingRaw !== 'string') return true;
    const t = existingRaw.trim();
    if (isPlaceholderUserName(t)) return true;
    if (emailPrefix && t.toLowerCase() === emailPrefix && bestName.toLowerCase() !== emailPrefix) {
      return true;
    }
    return false;
  };

  const isGoogleAuthSession =
    authProvider === 'google' ||
    Boolean(auth.currentUser?.providerData?.some((p) => p.providerId === 'google.com'));

  const batch = writeBatch(db);
  const transferMeta = transferShadowId ? { mergedFromShadowUid: transferShadowId } : {};
  const defaultReferralCode = `BOSS-${uid.slice(-6).toUpperCase()}`;

  // 1. Canonical users/{uid} (only create with defaults if server explicitly confirmed non-existent!)
  if (!canonUser) {
    if (canonUserVerifiedAbsent) {
      batch.set(userRef, {
        uid,
        userId: uid,
        ownerUid: uid,
        canonicalUid: uid,
        linkedUids: allLinkedUids,
        email: safeEmail,
        name: bestName,
        referralCode: defaultReferralCode,
        ...(bestPhone ? { phone: bestPhone, phoneNumber: bestPhone } : {}),
        photoURL: bestPhoto,
        role: 'user',
        isAdmin: false,
        status: 'active',
        isBlocked: false,
        isSuspended: false,
        balancePKR: effectiveCanonBal,
        walletBalance: effectiveCanonBal,
        returnVoucherBalancePKR: nextCanonVoucherBal,
        goldenCardDiscountPct: 0,
        goldenCardShoppingLimitPKR: 0,
        platform,
        deviceId,
        isOnline: true,
        accountType: 'both',
        authProvider,
        googleLinked: isGoogleAuthSession,
        emailVerified: true,
        ...transferMeta,
        lastLoginAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(
        userRef,
        {
          uid,
          userId: uid,
          ownerUid: uid,
          canonicalUid: uid,
          linkedUids: arrayUnion(...allLinkedUids),
          platform,
          deviceId,
          isOnline: true,
          emailVerified: true,
          lastLoginAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } else {
    const userPatch: Record<string, unknown> = {
      uid,
      userId: uid,
      ownerUid: uid,
      canonicalUid: uid,
      linkedUids: arrayUnion(...allLinkedUids),
      platform,
      deviceId,
      isOnline: true,
      emailVerified: true,
      lastLoginAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
    };
    if (!safeStr(canonUser.referralCode).trim()) {
      userPatch.referralCode = defaultReferralCode;
    }
    if (isGoogleAuthSession && !canonUser.googleLinked) {
      userPatch.googleLinked = true;
    }
    if (shouldUpgradeName(canonUser.name) && bestName && !isPlaceholderUserName(bestName)) {
      userPatch.name = bestName;
    }
    if (!safeStr(canonUser.email).trim()) {
      userPatch.email = safeEmail;
    }
    if (bestPhone && !safeStr(canonUser.phone || canonUser.phoneNumber).trim()) {
      userPatch.phone = bestPhone;
      userPatch.phoneNumber = bestPhone;
    }
    if (bestPhoto && !safeStr(canonUser.photoURL).trim()) {
      userPatch.photoURL = bestPhoto;
    }
    if (!safeStr(canonUser.status).trim()) {
      userPatch.status = 'active';
      userPatch.isBlocked = false;
    } else if (
      blockResolution.primaryExplicitlyUnblocked &&
      (canonUser.isBlocked === true ||
        canonUser.blocked === true ||
        ['blocked', 'suspended', 'banned'].includes(safeStr(canonUser.status).toLowerCase()))
    ) {
      userPatch.isBlocked = false;
      userPatch.blocked = false;
      userPatch.status = 'active';
    }
    if (transferShadowId && transferBalancePKR > 0) {
      userPatch.mergedFromShadowUid = transferShadowId;
      userPatch.updatedAt = serverTimestamp();
    }
    batch.update(userRef, userPatch);
  }

  // 2. Canonical userAccounts/{uid}
  if (!canonAcc) {
    if (canonAccVerifiedAbsent) {
      batch.set(accRef, {
        userId: uid,
        ownerUid: uid,
        canonicalUid: uid,
        linkedUids: allLinkedUids,
        email: safeEmail,
        name: bestName,
        referralCode: defaultReferralCode,
        ...(bestPhone ? { phone: bestPhone, phoneNumber: bestPhone } : {}),
        photoURL: bestPhoto,
        role: 'user',
        isAdmin: false,
        status: 'active',
        isBlocked: false,
        isSuspended: false,
        balancePKR: effectiveCanonBal,
        walletBalance: effectiveCanonBal,
        returnVoucherBalancePKR: nextCanonVoucherBal,
        goldenCardDiscountPct: 0,
        goldenCardShoppingLimitPKR: 0,
        platform,
        deviceId,
        isOnline: true,
        accountType: 'both',
        authProvider,
        googleLinked: isGoogleAuthSession,
        emailVerified: true,
        ...transferMeta,
        lastLoginAt,
        lastActiveAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(
        accRef,
        {
          userId: uid,
          ownerUid: uid,
          canonicalUid: uid,
          linkedUids: arrayUnion(...allLinkedUids),
          platform,
          deviceId,
          isOnline: true,
          emailVerified: true,
          lastLoginAt,
          lastActiveAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } else {
    const accPatch: Record<string, unknown> = {
      userId: uid,
      ownerUid: uid,
      canonicalUid: uid,
      linkedUids: arrayUnion(...allLinkedUids),
      platform,
      deviceId,
      isOnline: true,
      emailVerified: true,
      lastLoginAt,
      lastActiveAt: serverTimestamp(),
    };
    if (!safeStr(canonAcc.referralCode).trim()) {
      accPatch.referralCode = defaultReferralCode;
    }
    if (isGoogleAuthSession && !canonAcc.googleLinked) {
      accPatch.googleLinked = true;
    }
    if (shouldUpgradeName(canonAcc.name) && bestName && !isPlaceholderUserName(bestName)) {
      accPatch.name = bestName;
    }
    if (!safeStr(canonAcc.email).trim()) {
      accPatch.email = safeEmail;
    }
    if (bestPhone && !safeStr(canonAcc.phone || canonAcc.phoneNumber).trim()) {
      accPatch.phone = bestPhone;
      accPatch.phoneNumber = bestPhone;
    }
    if (!safeStr(canonAcc.status).trim()) {
      accPatch.status = 'active';
      accPatch.isBlocked = false;
    } else if (
      blockResolution.primaryExplicitlyUnblocked &&
      (canonAcc.isBlocked === true ||
        canonAcc.blocked === true ||
        ['blocked', 'suspended', 'banned'].includes(safeStr(canonAcc.status).toLowerCase()))
    ) {
      accPatch.isBlocked = false;
      accPatch.blocked = false;
      accPatch.status = 'active';
    }
    if (transferShadowId && transferBalancePKR > 0) {
      accPatch.mergedFromShadowUid = transferShadowId;
      accPatch.updatedAt = serverTimestamp();
    }
    batch.update(accRef, accPatch);
  }

  // 3. Canonical userWallets/{uid} (NEVER overwrite an existing/unread wallet doc with 0 defaults)
  if (!canonWallet) {
    if (canonWalletVerifiedAbsent) {
      const todayDate = currentPktDateString();
      const initialWalletBalance = Math.max(
        transferSourceType === 'userWallets' ? nextCanonWalletBal : 0,
        effectiveCanonBal
      );
      const initialVoucherBalance = Math.max(
        transferSourceType === 'userWallets' ? nextCanonVoucherBal : 0,
        resolution.bestVoucherPKR
      );
      batch.set(walletRef, {
        userId: uid,
        ownerUid: uid,
        userName: bestName,
        userEmail: safeEmail,
        phoneNumber: bestPhone,
        address: bestAddress,
        cnic: bestCnic,
        deviceId,
        referralCode: defaultReferralCode,
        balancePKR: initialWalletBalance,
        pendingBalancePKR: 0,
        pendingEarningsPKR: 0,
        totalEarnedPKR: 0,
        returnVoucherBalancePKR: initialVoucherBalance,
        approvedTasksCount: 0,
        pendingTasksCount: 0,
        rejectedTasksCount: 0,
        todayCompletedTasks: 0,
        todayLastActiveDate: todayDate,
        totalReferralsCount: 0,
        activeReferees: 0,
        referralBonusEarnedPKR: 0,
        referralCommissionPKR: 0,
        dailyTaskCounts: {},
        unfollowPenaltyCount: 0,
        penaltyFinesPKR: 0,
        totalFinesDeductedPKR: 0,
        hasPurchasedMin200Package: false,
        ...(transferSourceType === 'userWallets' && transferShadowId
          ? { mergedFromShadowUid: transferShadowId }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } else {
    const walletPatch: Record<string, unknown> = {};
    if (!safeStr(canonWallet.referralCode).trim()) {
      walletPatch.referralCode = defaultReferralCode;
    }
    if (shouldUpgradeName(canonWallet.userName)) {
      walletPatch.userName = bestName;
    }
    if (!safeStr(canonWallet.userEmail).trim()) {
      walletPatch.userEmail = safeEmail;
    }
    if (bestPhone && !safeStr(canonWallet.phoneNumber).trim()) {
      walletPatch.phoneNumber = bestPhone;
    }
    if (bestAddress && !safeStr(canonWallet.address).trim()) {
      walletPatch.address = bestAddress;
    }
    if (bestCnic && !safeStr(canonWallet.cnic).trim()) {
      walletPatch.cnic = bestCnic;
    }
    const isShadowBalanceTransfer = Boolean(
      transferSourceType === 'userWallets' &&
        transferShadowId &&
        (transferBalancePKR > 0 || transferVoucherPKR > 0)
    );
    if (isShadowBalanceTransfer) {
      walletPatch.mergedFromShadowUid = transferShadowId;
      walletPatch.balancePKR = nextCanonWalletBal;
      walletPatch.returnVoucherBalancePKR = nextCanonVoucherBal;
      walletPatch.updatedAt = serverTimestamp();
    }
    if (Object.keys(walletPatch).length > 0) {
      if (!isShadowBalanceTransfer) {
        walletPatch.metadataUpdatedAt = serverTimestamp();
      }
      batch.update(walletRef, walletPatch);
    }
  }

  // 4. Clean up / remove duplicate usr_... shadow documents so no nameless "Member" remains
  const shadowCleanupRefs: Array<{ collection: string; id: string }> = [];
  for (const b of shadowBundles) {
    if (b.userDoc) shadowCleanupRefs.push({ collection: 'users', id: b.shadowId });
    if (b.accDoc) shadowCleanupRefs.push({ collection: 'userAccounts', id: b.shadowId });
    if (b.walletDoc) shadowCleanupRefs.push({ collection: 'userWallets', id: b.shadowId });
    if (b.legacyWalletDoc) shadowCleanupRefs.push({ collection: 'wallets', id: b.shadowId });
  }
  for (const item of shadowCleanupRefs) {
    batch.delete(doc(db, item.collection, item.id));
  }

  let mergedShadowCount = 0;
  try {
    await batch.commit();
    mergedShadowCount = shadowBundles.length;
  } catch {
    // Fallback to safe individual canonical heal + shadow cleanup/heal if batch had any partial rule mismatch
    await Promise.allSettled([
      setDoc(
        userRef,
        {
          uid,
          userId: uid,
          ownerUid: uid,
          canonicalUid: uid,
          linkedUids: arrayUnion(...allLinkedUids),
          email: safeEmail,
          name: bestName,
          ...(bestPhone ? { phone: bestPhone, phoneNumber: bestPhone } : {}),
          ...(bestPhoto ? { photoURL: bestPhoto } : {}),
          platform,
          deviceId,
          isOnline: true,
          emailVerified: true,
          lastLoginAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ),
      setDoc(
        accRef,
        {
          userId: uid,
          ownerUid: uid,
          canonicalUid: uid,
          linkedUids: arrayUnion(...allLinkedUids),
          email: safeEmail,
          name: bestName,
          ...(bestPhone ? { phone: bestPhone, phoneNumber: bestPhone } : {}),
          platform,
          deviceId,
          isOnline: true,
          emailVerified: true,
          lastLoginAt,
          lastActiveAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ),
    ]);

    for (const item of shadowCleanupRefs) {
      try {
        await deleteDoc(doc(db, item.collection, item.id));
        mergedShadowCount += 1;
      } catch {
        // Fallback: heal & unblock shadow doc so it never stays nameless or falsely blocked
        await updateDoc(doc(db, item.collection, item.id), {
          isBlocked: false,
          status: 'active',
          mergedToUid: uid,
          canonicalUid: uid,
          ...(item.collection === 'userWallets' || item.collection === 'wallets'
            ? { userName: bestName, userEmail: safeEmail }
            : { name: bestName, email: safeEmail }),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
  }

  // 5. If current verified request.auth.uid differs from canonicalUid, NEVER create a duplicate
  //    users/{auth.uid} or userAccounts/{auth.uid} account! Only update link pointers if the doc already exists.
  if (currentAuthUid && currentAuthUid !== uid && !currentAuthUser?.isAnonymous) {
    const linkOnlyPatch = {
      ownerUid: uid,
      canonicalUid: uid,
      linkedUids: arrayUnion(...allLinkedUids),
      platform,
      deviceId,
      isOnline: true,
      lastLoginAt,
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const [existingAuthUser, existingAuthAcc] = await Promise.allSettled([
      getDoc(doc(db, 'users', currentAuthUid)),
      getDoc(doc(db, 'userAccounts', currentAuthUid)),
    ]);
    const linkWrites: Array<Promise<void>> = [];
    if (existingAuthUser.status === 'fulfilled' && existingAuthUser.value.exists()) {
      linkWrites.push(updateDoc(doc(db, 'users', currentAuthUid), linkOnlyPatch));
    }
    if (existingAuthAcc.status === 'fulfilled' && existingAuthAcc.value.exists()) {
      linkWrites.push(updateDoc(doc(db, 'userAccounts', currentAuthUid), linkOnlyPatch));
    }
    if (linkWrites.length > 0) {
      await Promise.allSettled(linkWrites);
    }
  }

  // 6. Auto-bind pending referral code from invite link (?ref=) if user has no inviter bound yet
  const pendingRefCode = storage.getPendingReferralCode();
  const existingBoundInviter = safeStr(
    canonUser?.referrerUid ||
      canonUser?.referredByUid ||
      canonAcc?.referrerUid ||
      canonAcc?.referredByUid ||
      canonWallet?.referrerUid ||
      canonWallet?.referredByUid
  );
  if (pendingRefCode && !existingBoundInviter) {
    try {
      await bindUserReferralInviter({
        refereeUid: uid,
        refereeName: bestName,
        refereeEmail: safeEmail,
        rawReferralCode: pendingRefCode,
      });
    } catch {
      // non-fatal
    }
  }

  void ensureReferralCodeRegistered(defaultReferralCode, uid, bestName);

  return {
    uid,
    email: safeEmail,
    name: bestName,
    phone: bestPhone,
    walletBalancePKR: effectiveCanonBal,
    isBlocked: false,
    mergedShadowCount,
    linkedUids: allLinkedUids,
    role: resolution.role,
  };
}

export function observeUserAccount(
  ownerUid: string,
  onData: (account: FsUserAccount | null) => void,
  ownerEmail?: string | null
): Unsubscribe {
  return createVisibilityAwareObserver(() => {
    if (!isCloudUserVerified(ownerUid)) {
      return () => {};
    }
    const authUid = auth.currentUser?.uid && !auth.currentUser.isAnonymous ? auth.currentUser.uid : '';
    const usrAuthUid = authUid ? `usr_${authUid}` : '';
    const providerEmail =
      auth.currentUser?.providerData?.find((p) => typeof p?.email === 'string' && p.email.trim())?.email || '';
    const authEmailLower = (ownerEmail || auth.currentUser?.email || providerEmail || '').trim().toLowerCase();
    const canQueryByEmail = Boolean(
      authEmailLower &&
        (auth.currentUser?.emailVerified ||
          auth.currentUser?.providerData?.some((p) => p?.providerId === 'google.com'))
    );

    let accRaw: Record<string, unknown> | null = null;
    let userRaw: Record<string, unknown> | null = null;
    let authAccRaw: Record<string, unknown> | null = null;
    let authUserRaw: Record<string, unknown> | null = null;
    let usrAccRaw: Record<string, unknown> | null = null;
    let usrUserRaw: Record<string, unknown> | null = null;
    let emailQueryUsersRaw: Array<Record<string, unknown>> = [];
    let userEmailQueryUsersRaw: Array<Record<string, unknown>> = [];
    let emailQueryAccsRaw: Array<Record<string, unknown>> = [];
    let userEmailQueryAccsRaw: Array<Record<string, unknown>> = [];
    let accFromCache = false;
    let userFromCache = false;
    let authAccFromCache = false;
    let authUserFromCache = false;
    let usrAccFromCache = false;
    let usrUserFromCache = false;
    let emailUsersFromCache = false;
    let userEmailUsersFromCache = false;
    let emailAccsFromCache = false;
    let userEmailAccsFromCache = false;
    let serverBlockVerifyInFlight = false;
    let serverBlockVerifyDone = false;
    let accountObserverDisposed = false;
    let adminRoleRaw: Record<string, unknown> | null = null;
    let authAdminRoleRaw: Record<string, unknown> | null = null;
    let emailAdminRoleRaw: Record<string, unknown> | null = null;
    const receivedAccountSources = new Set<string>();
    const expectedAccountSourceCount =
      1 +
      (!userAccountsPermissionDenied ? 1 : 0) +
      (authUid && authUid !== ownerUid ? 2 : 0) +
      (usrAuthUid && usrAuthUid !== ownerUid && usrAuthUid !== authUid ? 2 : 0);

    const refreshAllPrimaryFromServer = () => {
      if (serverBlockVerifyInFlight || accountObserverDisposed) return;
      serverBlockVerifyInFlight = true;
      const hasDistinctAuth = Boolean(authUid && authUid !== ownerUid);
      const hasDistinctUsr = Boolean(usrAuthUid && usrAuthUid !== ownerUid && usrAuthUid !== authUid);
      void Promise.allSettled([
        getDocFromServer(doc(db, 'users', ownerUid)),
        !userAccountsPermissionDenied
          ? getDocFromServer(doc(db, 'userAccounts', ownerUid))
          : Promise.resolve(null),
        ...(hasDistinctAuth
          ? [
              getDocFromServer(doc(db, 'users', authUid)),
              !userAccountsPermissionDenied
                ? getDocFromServer(doc(db, 'userAccounts', authUid))
                : Promise.resolve(null),
            ]
          : [Promise.resolve(null), Promise.resolve(null)]),
        ...(hasDistinctUsr
          ? [
              getDocFromServer(doc(db, 'users', usrAuthUid)),
              !userAccountsPermissionDenied
                ? getDocFromServer(doc(db, 'userAccounts', usrAuthUid))
                : Promise.resolve(null),
            ]
          : [Promise.resolve(null), Promise.resolve(null)]),
      ]).then(([sU, sA, sAU, sAA, sUU, sUA]) => {
        serverBlockVerifyInFlight = false;
        serverBlockVerifyDone = true;
        if (accountObserverDisposed) return;
        if (sU && sU.status === 'fulfilled' && sU.value) {
          userFromCache = false;
          userRaw = sU.value.exists() ? (sU.value.data() as Record<string, unknown>) : null;
        }
        if (sA && sA.status === 'fulfilled' && sA.value) {
          accFromCache = false;
          accRaw = sA.value.exists() ? (sA.value.data() as Record<string, unknown>) : null;
        }
        if (sAU && sAU.status === 'fulfilled' && sAU.value) {
          authUserFromCache = false;
          authUserRaw = sAU.value.exists() ? (sAU.value.data() as Record<string, unknown>) : null;
        }
        if (sAA && sAA.status === 'fulfilled' && sAA.value) {
          authAccFromCache = false;
          authAccRaw = sAA.value.exists() ? (sAA.value.data() as Record<string, unknown>) : null;
        }
        if (sUU && sUU.status === 'fulfilled' && sUU.value) {
          usrUserFromCache = false;
          usrUserRaw = sUU.value.exists() ? (sUU.value.data() as Record<string, unknown>) : null;
        }
        if (sUA && sUA.status === 'fulfilled' && sUA.value) {
          usrAccFromCache = false;
          usrAccRaw = sUA.value.exists() ? (sUA.value.data() as Record<string, unknown>) : null;
        }
        emitMerged();
      });
    };

    const emitMerged = () => {
      if (accountObserverDisposed) return;
      const safeAcc = docMatchesExpectedEmail(accRaw, authEmailLower) ? accRaw : null;
      const safeUser = docMatchesExpectedEmail(userRaw, authEmailLower) ? userRaw : null;
      const safeAuthAcc = docMatchesExpectedEmail(authAccRaw, authEmailLower) ? authAccRaw : null;
      const safeAuthUser = docMatchesExpectedEmail(authUserRaw, authEmailLower) ? authUserRaw : null;
      const safeUsrAcc = docMatchesExpectedEmail(usrAccRaw, authEmailLower) ? usrAccRaw : null;
      const safeUsrUser = docMatchesExpectedEmail(usrUserRaw, authEmailLower) ? usrUserRaw : null;
      const safeEmailUsers = emailQueryUsersRaw.filter((d) => docMatchesExpectedEmail(d, authEmailLower));
      const safeUserEmailUsers = userEmailQueryUsersRaw.filter((d) => docMatchesExpectedEmail(d, authEmailLower));
      const safeEmailAccs = emailQueryAccsRaw.filter((d) => docMatchesExpectedEmail(d, authEmailLower));
      const safeUserEmailAccs = userEmailQueryAccsRaw.filter((d) => docMatchesExpectedEmail(d, authEmailLower));

      const accDocsList = [
        safeUser,
        safeAcc,
        safeAuthUser,
        safeAuthAcc,
        safeUsrUser,
        safeUsrAcc,
        ...safeEmailUsers,
        ...safeUserEmailUsers,
        ...safeEmailAccs,
        ...safeUserEmailAccs,
      ].filter((d): d is Record<string, unknown> => Boolean(d));

      if (accDocsList.length === 0) {
        if (receivedAccountSources.size >= expectedAccountSourceCount) {
          onData(null);
        }
        return;
      }
      const primary =
        safeUser || safeAcc || safeAuthUser || safeAuthAcc || safeUsrUser || safeUsrAcc || accDocsList[0] || {};
      const secondary =
        safeAcc || safeUser || safeAuthAcc || safeAuthUser || safeUsrAcc || safeUsrUser || accDocsList[1] || {};
      const extraAccDocs = accDocsList.filter((d) => d !== primary && d !== secondary);
      const blockResolution = resolveAccountSuspensionState({
        userDoc: safeUser || safeAuthUser || safeEmailUsers[0] || safeUserEmailUsers[0] || null,
        accountDoc: safeAcc || safeAuthAcc || safeEmailAccs[0] || safeUserEmailAccs[0] || null,
        extraPrimaryDocs: extraAccDocs,
      });
      const forceLogoutAtMs = resolveDocsForceLogoutMs(accDocsList);

      const docPairs: Array<{ doc: Record<string, unknown> | null; fromCache: boolean }> = [
        { doc: safeUser, fromCache: userFromCache },
        { doc: safeAcc, fromCache: accFromCache },
        { doc: safeAuthUser, fromCache: authUserFromCache },
        { doc: safeAuthAcc, fromCache: authAccFromCache },
        { doc: safeUsrUser, fromCache: usrUserFromCache },
        { doc: safeUsrAcc, fromCache: usrAccFromCache },
        ...(safeEmailUsers.length > 0 ? [{ doc: safeEmailUsers[0], fromCache: emailUsersFromCache }] : []),
        ...(safeUserEmailUsers.length > 0 ? [{ doc: safeUserEmailUsers[0], fromCache: userEmailUsersFromCache }] : []),
        ...(safeEmailAccs.length > 0 ? [{ doc: safeEmailAccs[0], fromCache: emailAccsFromCache }] : []),
        ...(safeUserEmailAccs.length > 0 ? [{ doc: safeUserEmailAccs[0], fromCache: userEmailAccsFromCache }] : []),
      ].filter((p) => Boolean(p.doc));

      const allSourcesFromCache = docPairs.length > 0 && docPairs.every((p) => p.fromCache);

      // Network-first when online: never flash stale cached account balance/lock/block/settings before server confirms
      if (allSourcesFromCache && isNetworkOnline() && !serverBlockVerifyDone) {
        refreshAllPrimaryFromServer();
        return;
      }

      const resolvedEmail = safeStr(
        primary.email || secondary.email || auth.currentUser?.email
      )
        .trim()
        .toLowerCase();

      if (blockResolution.isBlocked) {
        setClientBlockedState({
          uid: ownerUid,
          email: resolvedEmail || authEmailLower,
          linkedUids: Array.from(new Set([ownerUid, authUid, usrAuthUid].filter(Boolean))),
          blocked: true,
          persist: true,
        });
      } else if (!allSourcesFromCache || serverBlockVerifyDone) {
        setClientBlockedState({
          uid: ownerUid,
          email: resolvedEmail || authEmailLower,
          linkedUids: Array.from(new Set([ownerUid, authUid, usrAuthUid].filter(Boolean))),
          blocked: false,
          persist: true,
        });
      }

      const resolvedName = resolveBestRealUserName(
        [primary.name, secondary.name, auth.currentUser?.displayName],
        resolvedEmail
      );

      const freeFields = evaluateFreeMonetizationDocsList(accDocsList);
      const rawLimit = freeFields.limit;
      const freeMonetizationUpdatedMs = freeFields.updatedMs;

      const goldenFields = evaluateGoldenCardDocsList(accDocsList);

      const resolvedRole = resolveAuthoritativeUserRole({
        accDocs: accDocsList,
        adminRoleDocs: [adminRoleRaw, authAdminRoleRaw, emailAdminRoleRaw],
        email: resolvedEmail || authEmailLower,
      });

      const {
        balancePKR: resolvedBalancePKR,
        updatedMs: balanceUpdatedMs,
        hasBalanceField,
        hasExplicitBalanceWrite,
      } = resolveAuthoritativeBalanceFromDocs(accDocsList);
      const { unlocked: resolvedUnlock, updatedMs: unlockUpdatedMs } =
        evaluateWithdrawUnlockDocsList(accDocsList);

      const maxQualifiedReferrals = Math.max(
        0,
        ...accDocsList.map((d) => Math.floor(safeNum(d.qualifiedReferralsCount, 0)))
      );

      onData({
        id: ownerUid,
        ownerUid: safeStr(primary.ownerUid || secondary.ownerUid, ownerUid),
        userId: safeStr(primary.userId || secondary.userId, ownerUid),
        email: resolvedEmail,
        name: resolvedName,
        role: resolvedRole,
        accountType: safeStr(primary.accountType || secondary.accountType, 'both'),
        authProvider: safeStr(primary.authProvider || secondary.authProvider, 'google'),
        emailVerified: Boolean(primary.emailVerified || secondary.emailVerified),
        isSuspended: blockResolution.isBlocked,
        forceLogoutAtMs: forceLogoutAtMs > 0 ? forceLogoutAtMs : undefined,
        balancePKR: resolvedBalancePKR,
        balanceUpdatedMs,
        hasBalanceField,
        hasExplicitBalanceWrite,
        freeMonetizationEnabled: freeFields.enabled,
        freePackageLimit: rawLimit,
        freeMonetizationUpdatedMs,
        goldenCardTier: goldenFields.goldenCardTier,
        goldenCardDiscountPct: goldenFields.goldenCardDiscountPct,
        goldenCardShoppingLimitPKR: goldenFields.goldenCardShoppingLimitPKR,
        goldenCardUsedShoppingPKR: goldenFields.goldenCardUsedShoppingPKR,
        goldenCardActive: goldenFields.goldenCardActive,
        goldenCardExpiresAtMs: goldenFields.goldenCardExpiresAtMs,
        goldenCardValidFromMs: goldenFields.goldenCardValidFromMs,
        goldenCardStatus: goldenFields.goldenCardStatus,
        goldenCardExpired: goldenFields.goldenCardExpired,
        goldenCardUpdatedMs: goldenFields.goldenCardUpdatedMs,
        qualifiedReferralsCount: maxQualifiedReferrals,
        totalSpentPKR: Math.max(0, ...accDocsList.map((d) => safeNum(d.totalSpentPKR, 0))),
        isBuyer: accDocsList.some((d) => d.isBuyer === true),
        hasPurchasedMin200Package: resolvedUnlock,
        withdrawUnlocked: resolvedUnlock,
        unlockUpdatedMs,
        lastLoginAt: safeStr(primary.lastLoginAt || secondary.lastLoginAt),
      });
    };

    const unsubs: Unsubscribe[] = [];
    if (!userAccountsPermissionDenied) {
      unsubs.push(
        subscribeSharedDoc(
          'userAccounts',
          ownerUid,
          (snapshot) => {
            receivedAccountSources.add('acc');
            accFromCache = snapshot.metadata.fromCache;
            if (!snapshot.metadata.fromCache) {
              serverBlockVerifyDone = false;
            }
            accRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          (error) => {
            receivedAccountSources.add('acc');
            accFromCache = false;
            if (isPermissionDeniedError(error)) {
              userAccountsPermissionDenied = true;
              accRaw = null;
              emitMerged();
              return;
            }
            if (auth.currentUser?.uid === ownerUid) {
              handleFirestoreError(error, OperationType.GET, `userAccounts/${ownerUid}`, false);
            }
            emitMerged();
          }
        )
      );
    }

    unsubs.push(
      subscribeSharedDoc(
        'users',
        ownerUid,
        (snapshot) => {
          receivedAccountSources.add('user');
          userFromCache = snapshot.metadata.fromCache;
          if (!snapshot.metadata.fromCache) {
            serverBlockVerifyDone = false;
          }
          userRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
          emitMerged();
        },
        () => {
          receivedAccountSources.add('user');
          userFromCache = false;
          emitMerged();
        }
      )
    );

    unsubs.push(
      subscribeSharedDoc(
        'adminRoles',
        ownerUid,
        (snapshot) => {
          adminRoleRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
          emitMerged();
        },
        () => {
          // Non-fatal if user has no adminRoles doc
        }
      )
    );

    if (authUid && authUid !== ownerUid) {
      unsubs.push(
        subscribeSharedDoc(
          'users',
          authUid,
          (snapshot) => {
            receivedAccountSources.add('auth_user');
            authUserFromCache = snapshot.metadata.fromCache;
            if (!snapshot.metadata.fromCache) {
              serverBlockVerifyDone = false;
            }
            authUserRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedAccountSources.add('auth_user');
            authUserFromCache = false;
            emitMerged();
          }
        ),
        subscribeSharedDoc(
          'userAccounts',
          authUid,
          (snapshot) => {
            receivedAccountSources.add('auth_acc');
            authAccFromCache = snapshot.metadata.fromCache;
            if (!snapshot.metadata.fromCache) {
              serverBlockVerifyDone = false;
            }
            authAccRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedAccountSources.add('auth_acc');
            authAccFromCache = false;
            emitMerged();
          }
        ),
        subscribeSharedDoc(
          'adminRoles',
          authUid,
          (snapshot) => {
            authAdminRoleRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {}
        )
      );
    }

    if (usrAuthUid && usrAuthUid !== ownerUid && usrAuthUid !== authUid) {
      unsubs.push(
        subscribeSharedDoc(
          'users',
          usrAuthUid,
          (snapshot) => {
            receivedAccountSources.add('usr_user');
            usrUserFromCache = snapshot.metadata.fromCache;
            if (!snapshot.metadata.fromCache) {
              serverBlockVerifyDone = false;
            }
            usrUserRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedAccountSources.add('usr_user');
            usrUserFromCache = false;
            emitMerged();
          }
        ),
        subscribeSharedDoc(
          'userAccounts',
          usrAuthUid,
          (snapshot) => {
            receivedAccountSources.add('usr_acc');
            usrAccFromCache = snapshot.metadata.fromCache;
            if (!snapshot.metadata.fromCache) {
              serverBlockVerifyDone = false;
            }
            usrAccRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {
            receivedAccountSources.add('usr_acc');
            usrAccFromCache = false;
            emitMerged();
          }
        )
      );
    }

    if (authEmailLower && authEmailLower !== ownerUid && authEmailLower !== authUid) {
      unsubs.push(
        subscribeSharedDoc(
          'adminRoles',
          authEmailLower,
          (snapshot) => {
            emailAdminRoleRaw = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            emitMerged();
          },
          () => {}
        )
      );
    }

    if (canQueryByEmail) {
      unsubs.push(
        subscribeSharedEmailQuery(
          'users',
          'email',
          authEmailLower,
          (qSnap) => {
            emailUsersFromCache = qSnap.metadata.fromCache;
            emailQueryUsersRaw = qSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
            emitMerged();
          },
          () => {}
        ),
        subscribeSharedEmailQuery(
          'users',
          'userEmail',
          authEmailLower,
          (qSnap) => {
            userEmailUsersFromCache = qSnap.metadata.fromCache;
            userEmailQueryUsersRaw = qSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
            emitMerged();
          },
          () => {}
        ),
        subscribeSharedEmailQuery(
          'userAccounts',
          'email',
          authEmailLower,
          (qSnap) => {
            emailAccsFromCache = qSnap.metadata.fromCache;
            emailQueryAccsRaw = qSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
            emitMerged();
          },
          () => {}
        ),
        subscribeSharedEmailQuery(
          'userAccounts',
          'userEmail',
          authEmailLower,
          (qSnap) => {
            userEmailAccsFromCache = qSnap.metadata.fromCache;
            userEmailQueryAccsRaw = qSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
            emitMerged();
          },
          () => {}
        )
      );
    }

    return () => {
      accountObserverDisposed = true;
      unsubs.forEach((u) => u());
    };
  });
}

export async function upsertUserAccount(params: {
  email: string;
  name: string;
  accountType?: 'earner' | 'channel_owner' | 'both';
  authProvider?: 'google' | 'gmail_otp';
}): Promise<void> {
  if (userAccountsPermissionDenied || !isCloudUserVerified() || isCurrentAccountBlocked(undefined, params.email)) return;
  const uid = requireVerifiedUid();
  if (!canWriteToTargetUid(uid) || isCurrentAccountBlocked(uid, params.email)) return;
  const docRef = doc(db, 'userAccounts', uid);
  const safeEmail = (params.email.trim() || auth.currentUser?.email || 'user@gmail.com')
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const safeName = resolveBestRealUserName(
    [params.name, auth.currentUser?.displayName],
    safeEmail
  );
  const safeAccountType = params.accountType ?? 'both';
  const safeProvider = params.authProvider ?? 'google';
  const lastLoginAt = new Date().toISOString().slice(0, 64);

  try {
    let snap = await getDocServerFirst(docRef, true);
    if (!snap.exists() && snap.metadata.fromCache) {
      // Never blindly create & overwrite with default active/0-fields if server status is unknown
      snap = await getDocFromServer(docRef);
    }
    if (!snap.exists()) {
      await setDoc(
        docRef,
        {
          userId: uid,
          ownerUid: uid,
          email: safeEmail,
          name: safeName,
          role: 'user',
          isAdmin: false,
          status: 'active',
          isBlocked: false,
          accountType: safeAccountType,
          authProvider: safeProvider,
          emailVerified: true,
          isSuspended: false,
          lastLoginAt,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } else {
      const existingData = snap.data() as Record<string, unknown>;
      const existingName = safeStr(existingData?.name).trim();
      const existingEmail = safeStr(existingData?.email).trim().toLowerCase();
      const updates: Record<string, unknown> = {
        accountType: safeAccountType,
        authProvider: safeProvider,
        lastLoginAt,
        metadataUpdatedAt: serverTimestamp(),
      };
      // Auto-heal missing or placeholder "Member" name, and preserve genuine existing names
      if (isPlaceholderUserName(existingName) && !isPlaceholderUserName(safeName)) {
        updates.name = resolveBestRealUserName([params.name, existingName, auth.currentUser?.displayName], safeEmail);
      }
      if (!existingEmail && safeEmail) {
        updates.email = safeEmail;
      }
      const linked = getActiveLinkedUids();
      if (linked.length > 0 && (!existingEmail || !safeEmail || existingEmail === safeEmail)) {
        updates.linkedUids = arrayUnion(...linked);
        updates.canonicalUid = uid;
      }
      await updateDoc(docRef, updates);
    }
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      userAccountsPermissionDenied = true;
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `userAccounts/${uid}`, false);
  }
}

async function ensureReferralCodeRegistered(
  rawCode: string,
  ownerUid: string,
  ownerName: string
): Promise<void> {
  const code = storage.normalizeReferralCode(rawCode);
  if (!code || !/^[a-zA-Z0-9_-]+$/.test(code)) return;
  try {
    const codeRef = doc(db, 'referralCodes', code);
    const snap = await getDoc(codeRef);
    if (!snap.exists()) {
      await setDoc(codeRef, {
        code,
        ownerUid,
        ownerName: (ownerName.trim() || 'Boss Member').slice(0, 120),
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // non-fatal lookup cache registration
  }
}

export interface ReferrerLookupResult {
  referrerUid: string;
  referrerCode: string;
  referrerName?: string;
  referrerEmail?: string;
}

export async function lookupReferrerByCodeOrUid(
  rawInput: string | null | undefined,
  currentUid?: string | null
): Promise<ReferrerLookupResult | null> {
  const cleanInput = storage.normalizeReferralCode(rawInput);
  if (!cleanInput) return null;
  const upper = cleanInput.toUpperCase();
  const myDefaultCode = currentUid ? `BOSS-${currentUid.slice(-6).toUpperCase()}` : null;
  if (currentUid && (upper === currentUid.toUpperCase() || (myDefaultCode && upper === myDefaultCode))) {
    return null; // Self-referral blocked
  }

  const candidateCodes = new Set<string>();
  candidateCodes.add(upper);
  if (upper.startsWith('BOSS-')) {
    const suffix = upper.slice(5).trim();
    if (suffix) candidateCodes.add(suffix);
  } else if (/^[A-Z0-9]{4,10}$/.test(upper)) {
    candidateCodes.add(`BOSS-${upper}`);
  }

  // 1. Check referralCodes collection
  for (const code of candidateCodes) {
    try {
      const codeSnap = await getDoc(doc(db, 'referralCodes', code));
      if (codeSnap.exists()) {
        const ownerUid = safeStr(codeSnap.get('ownerUid'));
        if (ownerUid && ownerUid !== currentUid) {
          const ownerName = safeStr(codeSnap.get('ownerName'), 'Boss Inviter');
          return {
            referrerUid: ownerUid,
            referrerCode: code.startsWith('BOSS-') ? code : `BOSS-${ownerUid.slice(-6).toUpperCase()}`,
            referrerName: ownerName,
          };
        }
      }
    } catch {
      // continue next lookup
    }
  }

  // 2. Query users & userAccounts by referralCode
  for (const code of candidateCodes) {
    try {
      const userQ = query(collection(db, 'users'), where('referralCode', '==', code), limit(1));
      const userSnap = await getDocs(userQ);
      if (!userSnap.empty) {
        const d = userSnap.docs[0];
        if (d.id !== currentUid) {
          const data = d.data();
          const refCode = safeStr(data.referralCode) || `BOSS-${d.id.slice(-6).toUpperCase()}`;
          return {
            referrerUid: d.id,
            referrerCode: refCode,
            referrerName: safeStr(data.name || data.userName, 'Boss Inviter'),
            referrerEmail: safeStr(data.email),
          };
        }
      }
    } catch {
      // continue next lookup
    }

    try {
      const accQ = query(collection(db, 'userAccounts'), where('referralCode', '==', code), limit(1));
      const accSnap = await getDocs(accQ);
      if (!accSnap.empty) {
        const d = accSnap.docs[0];
        if (d.id !== currentUid) {
          const data = d.data();
          const refCode = safeStr(data.referralCode) || `BOSS-${d.id.slice(-6).toUpperCase()}`;
          return {
            referrerUid: d.id,
            referrerCode: refCode,
            referrerName: safeStr(data.name || data.userName, 'Boss Inviter'),
            referrerEmail: safeStr(data.email),
          };
        }
      }
    } catch {
      // continue next lookup
    }
  }

  // 3. Direct document lookup by UID on users & userAccounts
  if (cleanInput.length >= 6) {
    try {
      const directUserSnap = await getDoc(doc(db, 'users', cleanInput));
      if (directUserSnap.exists() && directUserSnap.id !== currentUid) {
        const data = directUserSnap.data();
        const refCode = safeStr(data?.referralCode) || `BOSS-${directUserSnap.id.slice(-6).toUpperCase()}`;
        return {
          referrerUid: directUserSnap.id,
          referrerCode: refCode,
          referrerName: safeStr(data?.name || data?.userName, 'Boss Inviter'),
          referrerEmail: safeStr(data?.email),
        };
      }
    } catch {
      // continue next lookup
    }

    try {
      const directAccSnap = await getDoc(doc(db, 'userAccounts', cleanInput));
      if (directAccSnap.exists() && directAccSnap.id !== currentUid) {
        const data = directAccSnap.data();
        const refCode = safeStr(data?.referralCode) || `BOSS-${directAccSnap.id.slice(-6).toUpperCase()}`;
        return {
          referrerUid: directAccSnap.id,
          referrerCode: refCode,
          referrerName: safeStr(data?.name || data?.userName, 'Boss Inviter'),
          referrerEmail: safeStr(data?.email),
        };
      }
    } catch {
      // continue next lookup
    }
  }

  return null;
}

export async function bindUserReferralInviter(params: {
  refereeUid: string;
  refereeName?: string | null;
  refereeEmail?: string | null;
  rawReferralCode: string;
}): Promise<{ success: boolean; referrerCode?: string; message?: string }> {
  const { refereeUid, rawReferralCode } = params;
  if (!refereeUid || !rawReferralCode) {
    return { success: false, message: 'Missing referral parameters' };
  }

  const resolved = await lookupReferrerByCodeOrUid(rawReferralCode, refereeUid);
  if (!resolved) {
    return { success: false, message: 'Invalid or expired referral code' };
  }

  const { referrerUid, referrerCode } = resolved;
  if (referrerUid === refereeUid) {
    return { success: false, message: 'Self-referral is not allowed' };
  }

  const safeRefereeName = (params.refereeName || auth.currentUser?.displayName || 'Boss Member').slice(0, 120);
  const safeRefereeEmail = (params.refereeEmail || auth.currentUser?.email || '').trim().toLowerCase().slice(0, 160);

  // Check if referee already has a referrer bound
  try {
    const userDoc = await getDoc(doc(db, 'users', refereeUid));
    if (userDoc.exists()) {
      const existingRef = safeStr(userDoc.get('referrerUid') || userDoc.get('referredByUid'));
      if (existingRef) {
        storage.clearPendingReferralCode();
        return {
          success: true,
          referrerCode: safeStr(userDoc.get('referredBy') || referrerCode),
          message: 'Already bound to inviter',
        };
      }
    }
  } catch {
    // continue
  }

  const refereeBindingFields = {
    referredBy: referrerCode,
    referredByUid: referrerUid,
    referrerUid: referrerUid,
    referrerCode: referrerCode,
    referredByCode: referrerCode,
    referralJoinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const authUid = auth.currentUser?.uid || refereeUid;
  const referralDocId = authUid.replace(/^usr_/, '') || authUid;

  const settings = getCachedPlatformMainSettings();
  const signupBonus = Math.max(0, safeNum(settings.referralSignupBonusPKR, 10));

  const referralDocPayload = {
    refereeUid: authUid,
    referredUid: authUid,
    ...(refereeUid !== authUid ? { canonicalUid: refereeUid } : {}),
    refereeName: safeRefereeName,
    referredName: safeRefereeName,
    referredEmail: safeRefereeEmail,
    referrerUid,
    referrerCode,
    referralCode: referrerCode,
    status: 'active',
    isActive: true,
    commissionEarned: 0,
    signupBonusPKR: signupBonus,
    referralBonusEarnedPKR: signupBonus,
    approvedTasksCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Check which referrer docs exist so we only update existing docs (avoids batch rollback / cross-user create denials)
  const [refUserSnap, refAccSnap, refWalletSnap] = await Promise.all([
    getDoc(doc(db, 'users', referrerUid)).catch(() => null),
    getDoc(doc(db, 'userAccounts', referrerUid)).catch(() => null),
    getDoc(doc(db, 'userWallets', referrerUid)).catch(() => null),
  ]);

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'users', authUid), refereeBindingFields, { merge: true });
    batch.set(doc(db, 'userAccounts', authUid), refereeBindingFields, { merge: true });
    batch.set(doc(db, 'userWallets', authUid), refereeBindingFields, { merge: true });
    if (refereeUid !== authUid) {
      batch.set(doc(db, 'users', refereeUid), refereeBindingFields, { merge: true });
      batch.set(doc(db, 'userAccounts', refereeUid), refereeBindingFields, { merge: true });
      batch.set(doc(db, 'userWallets', refereeUid), refereeBindingFields, { merge: true });
    }
    batch.set(doc(db, 'referrals', referralDocId), referralDocPayload, { merge: true });

    if (refUserSnap?.exists()) {
      batch.update(doc(db, 'users', referrerUid), {
        referralCount: increment(1),
        referredUsersCount: increment(1),
        totalReferralsCount: increment(1),
        balancePKR: increment(signupBonus),
        referralBonusEarnedPKR: increment(signupBonus),
        totalEarnedPKR: increment(signupBonus),
        updatedAt: serverTimestamp(),
      });
    }
    if (refAccSnap?.exists()) {
      batch.update(doc(db, 'userAccounts', referrerUid), {
        referralCount: increment(1),
        referredUsersCount: increment(1),
        totalReferralsCount: increment(1),
        balancePKR: increment(signupBonus),
        referralBonusEarnedPKR: increment(signupBonus),
        totalEarnedPKR: increment(signupBonus),
        updatedAt: serverTimestamp(),
      });
    }
    if (refWalletSnap?.exists()) {
      batch.update(doc(db, 'userWallets', referrerUid), {
        totalReferralsCount: increment(1),
        referredUsersCount: increment(1),
        balancePKR: increment(signupBonus),
        referralBonusEarnedPKR: increment(signupBonus),
        totalEarnedPKR: increment(signupBonus),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    storage.clearPendingReferralCode();
    return { success: true, referrerCode, message: 'Successfully joined via referral!' };
  } catch (batchErr) {
    console.warn('Batch referral bind notice, falling back to resilient sets:', batchErr);
    try {
      await Promise.allSettled([
        setDoc(doc(db, 'users', authUid), refereeBindingFields, { merge: true }),
        setDoc(doc(db, 'userAccounts', authUid), refereeBindingFields, { merge: true }),
        setDoc(doc(db, 'userWallets', authUid), refereeBindingFields, { merge: true }),
        setDoc(doc(db, 'referrals', referralDocId), referralDocPayload, { merge: true }),
        ...(refUserSnap?.exists()
          ? [
              updateDoc(doc(db, 'users', referrerUid), {
                referralCount: increment(1),
                referredUsersCount: increment(1),
                totalReferralsCount: increment(1),
                balancePKR: increment(signupBonus),
                referralBonusEarnedPKR: increment(signupBonus),
                totalEarnedPKR: increment(signupBonus),
                updatedAt: serverTimestamp(),
              }),
            ]
          : []),
        ...(refAccSnap?.exists()
          ? [
              updateDoc(doc(db, 'userAccounts', referrerUid), {
                referralCount: increment(1),
                referredUsersCount: increment(1),
                totalReferralsCount: increment(1),
                balancePKR: increment(signupBonus),
                referralBonusEarnedPKR: increment(signupBonus),
                totalEarnedPKR: increment(signupBonus),
                updatedAt: serverTimestamp(),
              }),
            ]
          : []),
        ...(refWalletSnap?.exists()
          ? [
              updateDoc(doc(db, 'userWallets', referrerUid), {
                totalReferralsCount: increment(1),
                referredUsersCount: increment(1),
                balancePKR: increment(signupBonus),
                referralBonusEarnedPKR: increment(signupBonus),
                totalEarnedPKR: increment(signupBonus),
                updatedAt: serverTimestamp(),
              }),
            ]
          : []),
      ]);
      storage.clearPendingReferralCode();
      return { success: true, referrerCode, message: 'Referral link applied.' };
    } catch (fallbackErr) {
      console.error('Failed to bind referral inviter:', fallbackErr);
      return { success: false, message: 'Failed to bind referral link.' };
    }
  }
}

export async function fetchUserReferralsOnce(referrerUid: string): Promise<FsReferral[]> {
  if (!isCloudUserVerified(referrerUid) || isCurrentAccountBlocked(referrerUid)) return [];
  try {
    const refQ = query(collection(db, 'referrals'), where('referrerUid', '==', referrerUid), limit(30));
    const userQ = query(collection(db, 'users'), where('referrerUid', '==', referrerUid), limit(30));
    const [refSnap, userSnap] = await Promise.allSettled([getDocs(refQ), getDocs(userQ)]);

    const map = new Map<string, FsReferral>();

    const mapFsReferralDoc = (id: string, raw: Record<string, unknown>): FsReferral => {
      const rawStatus = safeStr(raw.status, 'active').toLowerCase();
      const status: FsReferral['status'] =
        rawStatus === 'qualified' ? 'qualified' : rawStatus === 'pending' ? 'pending' : 'active';
      const refereeUid = safeStr(raw.refereeUid || raw.referredUid || raw.userId || id, id);
      const refereeName = resolveBestRealUserName(
        [raw.refereeName, raw.referredName, raw.name, raw.userName],
        safeStr(raw.referredEmail || raw.userEmail || raw.email)
      );
      return {
        id,
        refereeUid,
        refereeName,
        referrerUid: safeStr(raw.referrerUid || raw.referredByUid, referrerUid),
        referralCode: safeStr(raw.referralCode || raw.referrerCode || raw.referredByCode || raw.referredBy),
        status,
        isActive: raw.isActive !== false,
        referralBonusEarnedPKR: safeNum(
          raw.referralBonusEarnedPKR ?? raw.commissionEarnedPKR ?? raw.commissionEarned,
          0
        ),
        approvedTasksCount: safeNum(raw.approvedTasksCount ?? raw.completedTasksCount, 0),
        createdAt: (raw.createdAt as Timestamp | null) ?? (raw.referralJoinedAt as Timestamp | null) ?? null,
      };
    };

    if (refSnap.status === 'fulfilled') {
      refSnap.value.docs.forEach((d) => {
        const item = mapFsReferralDoc(d.id, d.data() as Record<string, unknown>);
        map.set(item.refereeUid, item);
      });
    }

    if (userSnap.status === 'fulfilled') {
      userSnap.value.docs.forEach((d) => {
        const item = mapFsReferralDoc(d.id, d.data() as Record<string, unknown>);
        const existing = map.get(item.refereeUid);
        if (!existing) {
          map.set(item.refereeUid, item);
        } else {
          const bestName =
            !isPlaceholderUserName(item.refereeName) && isPlaceholderUserName(existing.refereeName)
              ? item.refereeName
              : existing.refereeName;
          map.set(item.refereeUid, {
            ...existing,
            refereeName: bestName,
            referralBonusEarnedPKR: Math.max(existing.referralBonusEarnedPKR, item.referralBonusEarnedPKR),
            approvedTasksCount: Math.max(existing.approvedTasksCount, item.approvedTasksCount),
          });
        }
      });
    }

    return Array.from(map.values()).sort(
      (a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)
    );
  } catch (error) {
    if (isCloudUserVerified(referrerUid) && !isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.LIST, 'referrals', false);
    }
    return [];
  }
}

export function observeUserReferrals(
  referrerUid: string,
  myReferralCode: string | null | undefined,
  onData: (referrals: FsReferral[]) => void
): Unsubscribe {
  return createVisibilityAwareObserver(() => {
    if (!isCloudUserVerified(referrerUid) || isCurrentAccountBlocked(referrerUid)) {
      return () => {};
    }
    const bucketMaps = new Map<string, Map<string, FsReferral>>();

    const emitMerged = () => {
      const combined = new Map<string, FsReferral>();
      bucketMaps.forEach((bucket) => {
        bucket.forEach((rec) => {
          const key = rec.refereeUid || rec.id;
          const existing = combined.get(key);
          if (!existing) {
            combined.set(key, rec);
          } else {
            const bestName =
              !isPlaceholderUserName(rec.refereeName) && isPlaceholderUserName(existing.refereeName)
                ? rec.refereeName
                : existing.refereeName;
            const maxBonus = Math.max(existing.referralBonusEarnedPKR, rec.referralBonusEarnedPKR);
            const maxTasks = Math.max(existing.approvedTasksCount, rec.approvedTasksCount);
            const status: FsReferral['status'] =
              existing.status === 'qualified' || rec.status === 'qualified'
                ? 'qualified'
                : existing.status === 'active' || rec.status === 'active'
                  ? 'active'
                  : existing.status;
            combined.set(key, {
              ...existing,
              refereeName: bestName,
              referralBonusEarnedPKR: maxBonus,
              approvedTasksCount: maxTasks,
              status,
              isActive: existing.isActive || rec.isActive,
              createdAt: existing.createdAt || rec.createdAt,
            });
          }
        });
      });
      const sorted = Array.from(combined.values()).sort(
        (a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)
      );
      onData(sorted);
    };

    const mapFsReferralDoc = (id: string, raw: Record<string, unknown>): FsReferral => {
      const rawStatus = safeStr(raw.status, 'active').toLowerCase();
      const status: FsReferral['status'] =
        rawStatus === 'qualified'
          ? 'qualified'
          : rawStatus === 'pending'
            ? 'pending'
            : 'active';
      const refereeUid = safeStr(raw.refereeUid || raw.referredUid || raw.userId || id, id);
      const refereeName = resolveBestRealUserName(
        [raw.refereeName, raw.referredName, raw.name, raw.userName],
        safeStr(raw.referredEmail || raw.userEmail || raw.email)
      );
      return {
        id,
        refereeUid,
        refereeName,
        referrerUid: safeStr(raw.referrerUid || raw.referredByUid, referrerUid),
        referralCode: safeStr(raw.referralCode || raw.referrerCode || raw.referredByCode || raw.referredBy),
        status,
        isActive: raw.isActive !== false,
        referralBonusEarnedPKR: safeNum(
          raw.referralBonusEarnedPKR ?? raw.commissionEarnedPKR ?? raw.commissionEarned,
          0
        ),
        approvedTasksCount: safeNum(raw.approvedTasksCount ?? raw.completedTasksCount, 0),
        createdAt: (raw.createdAt as Timestamp | null) ?? (raw.referralJoinedAt as Timestamp | null) ?? null,
      };
    };

    const attach = (
      key: string,
      q: ReturnType<typeof query>
    ): Unsubscribe => {
      return onSnapshot(
        q,
        (snap) => {
          const next = new Map<string, FsReferral>();
          snap.docs.forEach((d) => {
            next.set(d.id, mapFsReferralDoc(d.id, d.data() as Record<string, unknown>));
          });
          bucketMaps.set(key, next);
          emitMerged();
        },
        () => {}
      );
    };

    const unsubs: Unsubscribe[] = [
      attach('ref_referrerUid', query(collection(db, 'referrals'), where('referrerUid', '==', referrerUid), limit(30))),
      attach('users_referrerUid', query(collection(db, 'users'), where('referrerUid', '==', referrerUid), limit(30))),
      attach('users_referredByUid', query(collection(db, 'users'), where('referredByUid', '==', referrerUid), limit(30))),
      attach('userAccounts_referrerUid', query(collection(db, 'userAccounts'), where('referrerUid', '==', referrerUid), limit(30))),
      attach('userAccounts_referredByUid', query(collection(db, 'userAccounts'), where('referredByUid', '==', referrerUid), limit(30))),
    ];

    const cleanCode = storage.normalizeReferralCode(myReferralCode) || `BOSS-${referrerUid.slice(-6).toUpperCase()}`;
    if (cleanCode) {
      unsubs.push(
        attach('users_referredBy', query(collection(db, 'users'), where('referredBy', '==', cleanCode), limit(30))),
        attach('users_referredByCode', query(collection(db, 'users'), where('referredByCode', '==', cleanCode), limit(30))),
        attach('userAccounts_referredBy', query(collection(db, 'userAccounts'), where('referredBy', '==', cleanCode), limit(30))),
        attach('referrals_referralCode', query(collection(db, 'referrals'), where('referralCode', '==', cleanCode), limit(30)))
      );
    }

    return () => {
      unsubs.forEach((u) => {
        try {
          u();
        } catch {
          // ignore
        }
      });
    };
  });
}

export async function ensureUserWalletInitialized(params: {
  deviceId: string;
  userName: string;
  userEmail: string;
  referredByCode?: string | null;
}): Promise<void> {
  const uid = requireVerifiedUid();
  if (!canWriteToTargetUid(uid) || isCurrentAccountBlocked(uid, params.userEmail)) return;
  const docRef = doc(db, 'userWallets', uid);
  const todayDate = currentPktDateString();
  const myDefaultCode = `BOSS-${uid.slice(-6).toUpperCase()}`;
  const safeName = (params.userName || 'Boss Earner').slice(0, 120);
  const safeEmail = (params.userEmail || auth.currentUser?.email || 'user@gmail.com').trim().toLowerCase().slice(0, 160);

  try {
    // Always verify against server before creating an empty 0-balance wallet doc!
    let snap = await getDocServerFirst(docRef, true);
    if (!snap.exists() && snap.metadata.fromCache) {
      snap = await getDocFromServer(docRef);
    }
    const candidateRefCode = storage.normalizeReferralCode(
      params.referredByCode || storage.getPendingReferralCode()
    );
    const validExternalRefCode =
      candidateRefCode && candidateRefCode !== myDefaultCode ? candidateRefCode : null;

    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        userId: uid,
        ownerUid: uid,
        userName: safeName,
        userEmail: safeEmail,
        deviceId: params.deviceId.slice(0, 128),
        referralCode: myDefaultCode,
        balancePKR: 0,
        pendingEarningsPKR: 0,
        totalEarnedPKR: 0,
        approvedTasksCount: 0,
        pendingTasksCount: 0,
        rejectedTasksCount: 0,
        todayCompletedTasks: 0,
        todayLastActiveDate: todayDate,
        totalReferralsCount: 0,
        activeReferees: 0,
        referralBonusEarnedPKR: 0,
        referralCommissionPKR: 0,
        dailyTaskCounts: {},
        unfollowPenaltyCount: 0,
        penaltyFinesPKR: 0,
        totalFinesDeductedPKR: 0,
        hasPurchasedMin200Package: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(docRef, payload);

      if (validExternalRefCode) {
        await bindUserReferralInviter({
          refereeUid: uid,
          refereeName: safeName,
          refereeEmail: safeEmail,
          rawReferralCode: validExternalRefCode,
        });
      }

      await ensureReferralCodeRegistered(myDefaultCode, uid, safeName);
    } else {
      const existingCode = safeStr(snap.get('referralCode')) || myDefaultCode;
      const existingInviter = safeStr(snap.get('referrerUid') || snap.get('referredByUid'));
      if (validExternalRefCode && !existingInviter) {
        await bindUserReferralInviter({
          refereeUid: uid,
          refereeName: safeName,
          refereeEmail: safeEmail,
          rawReferralCode: validExternalRefCode,
        });
      }

      const existingUserName = safeStr(snap.get('userName')).trim();
      const existingUserEmail = safeStr(snap.get('userEmail')).trim().toLowerCase();
      const cleanParamEmail = (params.userEmail || auth.currentUser?.email || '').trim().toLowerCase();
      const healedName = resolveBestRealUserName(
        [params.userName, auth.currentUser?.displayName, existingUserName],
        cleanParamEmail || existingUserEmail
      );
      const walletUpdates: Record<string, unknown> = {};
      if (!snap.get('deviceId') && params.deviceId) {
        walletUpdates.deviceId = params.deviceId.slice(0, 128);
      }
      if (isPlaceholderUserName(existingUserName) && !isPlaceholderUserName(healedName)) {
        walletUpdates.userName = healedName;
      }
      if (!existingUserEmail && cleanParamEmail) {
        walletUpdates.userEmail = cleanParamEmail.slice(0, 160);
      }
      if (!snap.get('referralCode')) {
        walletUpdates.referralCode = myDefaultCode;
      }
      if (Object.keys(walletUpdates).length > 0) {
        walletUpdates.metadataUpdatedAt = serverTimestamp();
        await updateDoc(docRef, walletUpdates);
      }
      await ensureReferralCodeRegistered(existingCode || myDefaultCode, uid, existingUserName && !isPlaceholderUserName(existingUserName) ? existingUserName : healedName);
    }
  } catch (error) {
    if (!isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.WRITE, `userWallets/${uid}`, false);
    }
  }
}

export async function updateUserWalletDailyActivity(params: {
  todayCompletedTasks: number;
  todayLastActiveDate: string;
  dailyTaskCounts: Record<string, number>;
  pendingEarningsDeltaPKR?: number;
  pendingTasksDelta?: number;
  deviceId?: string;
}): Promise<void> {
  const uid = requireVerifiedUid();
  if (!canWriteToTargetUid(uid) || isCurrentAccountBlocked(uid)) return;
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
    if (
      typeof params.pendingEarningsDeltaPKR === 'number' &&
      Number.isFinite(params.pendingEarningsDeltaPKR) &&
      params.pendingEarningsDeltaPKR > 0 &&
      params.pendingEarningsDeltaPKR <= 500
    ) {
      updates.pendingEarningsPKR = increment(params.pendingEarningsDeltaPKR);
    }
    if (
      typeof params.pendingTasksDelta === 'number' &&
      params.pendingTasksDelta === 1
    ) {
      updates.pendingTasksCount = increment(1);
    }
    if (!snap.get('deviceId') && params.deviceId) {
      updates.deviceId = params.deviceId.slice(0, 128);
    }
    await updateDoc(docRef, updates);
  } catch (error) {
    if (!isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.UPDATE, `userWallets/${uid}`, false);
    }
  }
}

export async function updateUserKycProfileInFirestore(params: {
  userName: string;
  userEmail: string;
  address: string;
  phoneNumber: string;
  cnic: string;
  deviceId: string;
  referredByCode?: string | null;
}): Promise<void> {
  const uid = requireVerifiedUid();
  assertNotBlockedAccount(uid, params.userEmail);
  const docRef = doc(db, 'userWallets', uid);
  const safeEmail = (params.userEmail.trim() || auth.currentUser?.email || 'user@gmail.com')
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const safeName = resolveBestRealUserName(
    [params.userName, auth.currentUser?.displayName],
    safeEmail
  );
  const safePhone = params.phoneNumber.trim().slice(0, 30);

  try {
    let snap = await getDoc(docRef);
    if (!snap.exists()) {
      await ensureUserWalletInitialized({
        deviceId: params.deviceId,
        userName: safeName,
        userEmail: safeEmail,
        referredByCode: params.referredByCode,
      });
      snap = await getDoc(docRef);
    }
    if (snap.exists()) {
      await updateDoc(docRef, {
        userName: safeName,
        userEmail: safeEmail,
        address: params.address.trim().slice(0, 240),
        phoneNumber: safePhone,
        cnic: params.cnic.trim().slice(0, 20),
        updatedAt: serverTimestamp(),
      });
    }
    const accountHeal: Record<string, unknown> = {
      name: safeName,
      email: safeEmail,
      updatedAt: serverTimestamp(),
    };
    if (safePhone) {
      accountHeal.phone = safePhone;
      accountHeal.phoneNumber = safePhone;
    }
    await Promise.allSettled([
      updateDoc(doc(db, 'users', uid), accountHeal),
      updateDoc(doc(db, 'userAccounts', uid), accountHeal),
    ]);
  } catch (error) {
    if (!isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.WRITE, `userWallets/${uid}`, false);
    }
  }
}

function payoutStatusRank(status: string): number {
  const s = (status || '').toLowerCase().trim();
  if (
    s === 'paid' ||
    s === 'completed' ||
    s === 'approved' ||
    s === 'rejected' ||
    s === 'cancelled' ||
    s === 'declined' ||
    s === 'failed'
  ) {
    return 2;
  }
  return 1;
}

function pickBestPayoutStatus(raw: Record<string, unknown>): string {
  const candidates = [raw.status, raw.payoutStatus, raw.state, raw.statusUpper]
    .map((v) => safeStr(v).trim())
    .filter(Boolean);
  if (candidates.length === 0) return 'Pending';
  const terminal = candidates.find((c) => payoutStatusRank(c) >= 2);
  return terminal || candidates[0];
}

function getPayoutSortSeconds(p: FsPayout): number {
  if (p.createdAt?.seconds) return p.createdAt.seconds;
  if (p.updatedAt?.seconds) return p.updatedAt.seconds;
  return Math.floor(Date.now() / 1000) + 5;
}

function mapRawPayoutDoc(id: string, raw: Record<string, unknown>): FsPayout {
  const rawReason = safeStr(
    raw.rejectionReason || raw.rejectReason || raw.reason || raw.adminNote || ''
  );
  return {
    id,
    ownerUid: safeStr(raw.ownerUid || raw.uid || raw.userId),
    userName: safeStr(raw.userName || raw.name),
    userEmail: safeStr(raw.userEmail || raw.email),
    amountPKR: safeNum(raw.amountPKR ?? raw.amount, 0),
    currency: safeStr(raw.currency, 'PKR'),
    paymentMethod: safeStr(raw.paymentMethod || raw.method),
    accountTitle: safeStr(raw.accountTitle),
    accountNumber: safeStr(raw.accountNumber),
    status: pickBestPayoutStatus(raw),
    userNotice: typeof raw.userNotice === 'string' ? raw.userNotice : undefined,
    rejectionReason: rawReason || undefined,
    createdAt: (raw.createdAt as Timestamp | null) ?? null,
    updatedAt: (raw.updatedAt as Timestamp | null) ?? null,
  };
}

function mergePayoutRecord(byId: Map<string, FsPayout>, candidate: FsPayout): void {
  const existing = byId.get(candidate.id);
  if (!existing) {
    byId.set(candidate.id, candidate);
    return;
  }
  const candUpdated = candidate.updatedAt?.seconds ?? 0;
  const existUpdated = existing.updatedAt?.seconds ?? 0;
  const candRank = payoutStatusRank(candidate.status);
  const existRank = payoutStatusRank(existing.status);
  if (candRank > existRank || (candRank === existRank && candUpdated >= existUpdated)) {
    byId.set(candidate.id, {
      ...existing,
      ...candidate,
      rejectionReason: candidate.rejectionReason || existing.rejectionReason,
      userNotice: candidate.userNotice || existing.userNotice,
      createdAt: candidate.createdAt || existing.createdAt,
    });
  } else if (!existing.rejectionReason && candidate.rejectionReason) {
    byId.set(candidate.id, { ...existing, rejectionReason: candidate.rejectionReason });
  }
}

export async function fetchUserPayoutsOnce(
  ownerUid: string,
  userEmail?: string | null
): Promise<FsPayout[]> {
  if (!isCloudUserVerified(ownerUid) || isCurrentAccountBlocked(ownerUid, userEmail)) return [];
  const byId = new Map<string, FsPayout>();
  const cleanEmail = (userEmail || auth.currentUser?.email || '').trim().toLowerCase();
  const authUid = auth.currentUser?.uid || '';
  const uidList = Array.from(new Set([ownerUid, authUid].filter((v) => v.length > 0)));

  const queries = uidList.flatMap((u) => [
    getDocs(query(collection(db, 'payouts'), where('ownerUid', '==', u), limit(25))),
    getDocs(query(collection(db, 'payouts'), where('userId', '==', u), limit(25))),
    getDocs(query(collection(db, 'withdrawals'), where('uid', '==', u), limit(25))),
    getDocs(query(collection(db, 'withdrawals'), where('userId', '==', u), limit(25))),
  ]);
  if (cleanEmail) {
    queries.push(
      getDocs(query(collection(db, 'withdrawals'), where('email', '==', cleanEmail), limit(25))),
      getDocs(query(collection(db, 'payouts'), where('userEmail', '==', cleanEmail), limit(25)))
    );
  }

  const results = await Promise.allSettled(queries);
  results.forEach((res) => {
    if (res.status === 'fulfilled') {
      res.value.docs.forEach((d) => mergePayoutRecord(byId, mapRawPayoutDoc(d.id, d.data())));
    }
  });

  return Array.from(byId.values()).sort(
    (a, b) => getPayoutSortSeconds(b) - getPayoutSortSeconds(a)
  );
}

/**
 * Real-time onSnapshot subscription merging BOTH `withdrawals` and `payouts`
 * filtered by `uid`, `userId`, `ownerUid`, and `email` / `userEmail`.
 */
export function observeUserWithdrawals(
  ownerUid: string,
  userEmail: string | null | undefined,
  onData: (payouts: FsPayout[]) => void
): Unsubscribe {
  if (!isCloudUserVerified(ownerUid) || isCurrentAccountBlocked(ownerUid, userEmail)) return () => {};
  const cleanEmail = (userEmail || auth.currentUser?.email || '').trim().toLowerCase();
  const authUid = auth.currentUser?.uid || '';
  const uidList = Array.from(new Set([ownerUid, authUid].filter((v) => v.length > 0)));
  const bucketMaps = new Map<string, Map<string, FsPayout>>();

  const emitMerged = () => {
    const combined = new Map<string, FsPayout>();
    bucketMaps.forEach((bucket) => {
      bucket.forEach((rec) => mergePayoutRecord(combined, rec));
    });
    const sorted = Array.from(combined.values()).sort(
      (a, b) => getPayoutSortSeconds(b) - getPayoutSortSeconds(a)
    );
    onData(sorted);
  };

  const attach = (
    key: string,
    q: ReturnType<typeof query>,
    pathLabel: string
  ): Unsubscribe => {
    return onSnapshot(
      q,
      (snap) => {
        const next = new Map<string, FsPayout>();
        snap.docs.forEach((d) =>
          next.set(d.id, mapRawPayoutDoc(d.id, d.data() as Record<string, unknown>))
        );
        bucketMaps.set(key, next);
        emitMerged();
      },
      (error) => {
        if (isCloudUserVerified(ownerUid) && !isPermissionDeniedError(error)) {
          handleFirestoreError(error, OperationType.LIST, pathLabel, false);
        }
      }
    );
  };

  const unsubs: Unsubscribe[] = uidList.flatMap((u, idx) => [
    attach(
      `w_uid_${idx}`,
      query(collection(db, 'withdrawals'), where('uid', '==', u), limit(25)),
      'withdrawals'
    ),
    attach(
      `w_userId_${idx}`,
      query(collection(db, 'withdrawals'), where('userId', '==', u), limit(25)),
      'withdrawals'
    ),
    attach(
      `p_ownerUid_${idx}`,
      query(collection(db, 'payouts'), where('ownerUid', '==', u), limit(25)),
      'payouts'
    ),
    attach(
      `p_userId_${idx}`,
      query(collection(db, 'payouts'), where('userId', '==', u), limit(25)),
      'payouts'
    ),
  ]);

  if (cleanEmail) {
    unsubs.push(
      attach(
        'w_email',
        query(collection(db, 'withdrawals'), where('email', '==', cleanEmail), limit(25)),
        'withdrawals'
      ),
      attach(
        'p_userEmail',
        query(collection(db, 'payouts'), where('userEmail', '==', cleanEmail), limit(25)),
        'payouts'
      )
    );
  }

  return () => {
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
  };
}

export async function createPayoutRequestInFirestore(params: {
  id?: string;
  amountPKR: number;
  paymentMethod: string;
  accountTitle: string;
  accountNumber: string;
  userName: string;
  userEmail: string;
}): Promise<string> {
  const uid = requireVerifiedUid();
  assertNotBlockedAccount(uid, params.userEmail);
  const authUid = auth.currentUser?.uid || uid;
  const safeAmount = Math.round(params.amountPKR * 100) / 100;
  if (!Number.isFinite(safeAmount) || safeAmount < 100) {
    throw new Error('Minimum withdrawal Rs. 100 PKR hai');
  }
  const cleanId = (params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const payoutId = cleanId || `pay_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const cleanName = (params.userName || params.accountTitle).slice(0, 120);
  const cleanEmail = (params.userEmail || auth.currentUser?.email || 'earner@gmail.com')
    .trim()
    .toLowerCase()
    .slice(0, 160);
  const cleanMethod = params.paymentMethod.slice(0, 80);
  const cleanTitle = params.accountTitle.slice(0, 120);
  const cleanNumber = params.accountNumber.slice(0, 80);

  const authEmailLower = (auth.currentUser?.email || '').trim().toLowerCase().slice(0, 160);
  const coreUsersRef = doc(db, 'users', uid);
  const coreUserAccountsRef = doc(db, 'userAccounts', uid);
  const coreUserWalletsRef = doc(db, 'userWallets', uid);
  const coreMirrorPathSet = new Set([
    coreUsersRef.path,
    coreUserAccountsRef.path,
    coreUserWalletsRef.path,
  ]);

  const candidateRefs = [
    coreUserWalletsRef,
    coreUsersRef,
    coreUserAccountsRef,
    doc(db, 'wallets', uid),
    doc(db, 'userWallets', `usr_${uid}`),
    doc(db, 'wallets', `usr_${uid}`),
    doc(db, 'users', `usr_${uid}`),
    doc(db, 'userAccounts', `usr_${uid}`),
    ...(authUid && authUid !== uid
      ? [
          doc(db, 'userWallets', authUid),
          doc(db, 'wallets', authUid),
          doc(db, 'users', authUid),
          doc(db, 'userAccounts', authUid),
          doc(db, 'userWallets', `usr_${authUid}`),
          doc(db, 'wallets', `usr_${authUid}`),
          doc(db, 'users', `usr_${authUid}`),
          doc(db, 'userAccounts', `usr_${authUid}`),
        ]
      : []),
    ...(cleanEmail ? [doc(db, 'wallets', cleanEmail)] : []),
    ...(authEmailLower && authEmailLower !== cleanEmail ? [doc(db, 'wallets', authEmailLower)] : []),
  ];
  const seenRefPaths = new Set<string>();
  const allBalanceRefs = candidateRefs.filter((ref) => {
    if (seenRefPaths.has(ref.path)) return false;
    seenRefPaths.add(ref.path);
    return true;
  });

  const withdrawalRef = doc(db, 'withdrawals', payoutId);
  const payoutRef = doc(db, 'payouts', payoutId);

  const EXTRA_BALANCE_MIRROR_KEYS = [
    'walletBalancePKR',
    'availableBalancePKR',
    'balance',
    'balancePkr',
    'availableBalance',
    'currentBalance',
  ] as const;

  const buildExactMirrorUpdate = (
    docData: Record<string, unknown>,
    nextBalance: number
  ): Record<string, unknown> => {
    const upd: Record<string, unknown> = {
      walletBalance: nextBalance,
      balancePKR: nextBalance,
      lastWithdrawalId: payoutId,
      updatedAt: serverTimestamp(),
    };
    for (const key of EXTRA_BALANCE_MIRROR_KEYS) {
      const val = docData[key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        upd[key] = nextBalance;
      }
    }
    return upd;
  };

  try {
    await runTransaction(db, async (transaction) => {
      // 1. Read Phase (all reads before any write)
      const snaps = await Promise.all(allBalanceRefs.map((ref) => transaction.get(ref)));

      let foundAnyBalanceDoc = false;
      const existingDocsData: Record<string, unknown>[] = [];
      const snapByPath = new Map<string, (typeof snaps)[number]>();

      allBalanceRefs.forEach((ref, idx) => {
        const snap = snaps[idx];
        snapByPath.set(ref.path, snap);
        if (snap.exists()) {
          const docData = snap.data() as Record<string, unknown>;
          const bal = readDocBalancePKR(docData);
          if (
            bal > 0 ||
            typeof docData?.balancePKR === 'number' ||
            typeof docData?.walletBalance === 'number' ||
            typeof docData?.walletBalancePKR === 'number' ||
            typeof docData?.availableBalancePKR === 'number' ||
            typeof docData?.balance === 'number' ||
            typeof docData?.balancePkr === 'number' ||
            typeof docData?.availableBalance === 'number' ||
            typeof docData?.currentBalance === 'number'
          ) {
            foundAnyBalanceDoc = true;
            existingDocsData.push(docData);
          }
        }
      });

      const currentBalance = resolveAuthoritativeBalanceFromDocs(existingDocsData).balancePKR;

      if (!foundAnyBalanceDoc || currentBalance + 0.001 < safeAmount) {
        throw new Error(
          `Wallet mein kaafi balance nahi hai (Available: Rs. ${currentBalance.toFixed(2)}).`
        );
      }

      const nextBalance = Math.max(0, Math.round((currentBalance - safeAmount) * 100) / 100);

      const withdrawalPayload = {
        id: payoutId,
        uid: authUid,
        userId: authUid,
        ownerUid: uid,
        email: cleanEmail,
        name: cleanName,
        userEmail: cleanEmail,
        userName: cleanName,
        amount: safeAmount,
        amountPKR: safeAmount,
        currency: 'PKR',
        method: cleanMethod,
        paymentMethod: cleanMethod,
        accountTitle: cleanTitle,
        accountNumber: cleanNumber,
        status: 'pending',
        statusUpper: 'PENDING',
        state: 'PENDING',
        payoutStatus: 'PENDING',
        settled: false,
        balanceDeductedOnSubmit: true,
        balanceBeforePKR: currentBalance,
        balanceAfterPKR: nextBalance,
        userNotice: 'Received in 24 Hours',
        requestedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const payoutPayload = {
        id: payoutId,
        ownerUid: uid,
        uid: authUid,
        userId: authUid,
        userName: cleanName,
        userEmail: cleanEmail,
        email: cleanEmail,
        amount: safeAmount,
        amountPKR: safeAmount,
        currency: 'PKR',
        method: cleanMethod,
        paymentMethod: cleanMethod,
        accountTitle: cleanTitle,
        accountNumber: cleanNumber,
        status: 'pending',
        statusUpper: 'PENDING',
        state: 'PENDING',
        payoutStatus: 'PENDING',
        settled: false,
        balanceDeductedOnSubmit: true,
        balanceBeforePKR: currentBalance,
        balanceAfterPKR: nextBalance,
        userNotice: 'Received in 24 Hours',
        requestedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      // 2. Write Phase (single atomic commit across withdrawals, payouts, and all balance mirror docs)
      transaction.set(withdrawalRef, withdrawalPayload);
      transaction.set(payoutRef, payoutPayload);

      // Ensure ALL THREE core mirror docs (users/{uid}, userAccounts/{uid}, userWallets/{uid}) have exact nextBalance
      const usersSnap = snapByPath.get(coreUsersRef.path);
      if (usersSnap?.exists()) {
        transaction.update(
          coreUsersRef,
          buildExactMirrorUpdate(usersSnap.data() as Record<string, unknown>, nextBalance)
        );
      } else {
        transaction.set(coreUsersRef, {
          uid,
          ownerUid: uid,
          userId: authUid,
          email: cleanEmail,
          name: cleanName,
          role: 'user',
          isAdmin: false,
          isOwner: false,
          walletBalance: nextBalance,
          balancePKR: nextBalance,
          returnVoucherBalancePKR: 0,
          goldenCardDiscountPct: 0,
          goldenCardShoppingLimitPKR: 0,
          pendingBalancePKR: 0,
          totalEarnedPKR: 0,
          lastWithdrawalId: payoutId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const userAccountsSnap = snapByPath.get(coreUserAccountsRef.path);
      if (userAccountsSnap?.exists()) {
        transaction.update(
          coreUserAccountsRef,
          buildExactMirrorUpdate(userAccountsSnap.data() as Record<string, unknown>, nextBalance)
        );
      } else {
        transaction.set(coreUserAccountsRef, {
          uid,
          ownerUid: uid,
          userId: authUid,
          email: cleanEmail,
          name: cleanName,
          role: 'user',
          isAdmin: false,
          isOwner: false,
          walletBalance: nextBalance,
          balancePKR: nextBalance,
          returnVoucherBalancePKR: 0,
          goldenCardDiscountPct: 0,
          goldenCardShoppingLimitPKR: 0,
          pendingBalancePKR: 0,
          totalEarnedPKR: 0,
          lastWithdrawalId: payoutId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const userWalletsSnap = snapByPath.get(coreUserWalletsRef.path);
      if (userWalletsSnap?.exists()) {
        transaction.update(
          coreUserWalletsRef,
          buildExactMirrorUpdate(userWalletsSnap.data() as Record<string, unknown>, nextBalance)
        );
      } else {
        transaction.set(coreUserWalletsRef, {
          id: uid,
          ownerUid: uid,
          userId: authUid,
          userEmail: cleanEmail,
          userName: cleanName,
          walletBalance: nextBalance,
          balancePKR: nextBalance,
          pendingBalancePKR: 0,
          pendingEarningsPKR: 0,
          totalEarnedPKR: 0,
          returnVoucherBalancePKR: 0,
          approvedTasksCount: 0,
          pendingTasksCount: 0,
          rejectedTasksCount: 0,
          todayCompletedTasks: 0,
          lastWithdrawalId: payoutId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Sync any existing secondary/legacy mirror docs to exact nextBalance in the same transaction
      allBalanceRefs.forEach((ref, idx) => {
        if (coreMirrorPathSet.has(ref.path)) return;
        const snap = snaps[idx];
        if (snap.exists()) {
          transaction.update(
            ref,
            buildExactMirrorUpdate(snap.data() as Record<string, unknown>, nextBalance)
          );
        }
      });
    });

    return payoutId;
  } catch (txErr) {
    console.error('Withdrawal atomic transaction failed:', {
      uid,
      payoutId,
      amountPKR: safeAmount,
      error: txErr,
    });
    const rawMsg = txErr instanceof Error ? txErr.message : String(txErr);
    if (rawMsg.includes('Wallet mein kaafi balance nahi hai')) {
      throw txErr;
    }
    handleFirestoreError(txErr, OperationType.WRITE, `withdrawals/${payoutId}`, false);
    const errObj = txErr as { code?: string; message?: string } | null;
    const code = errObj?.code ? `[${errObj.code}] ` : '';
    throw new Error(`${code}${errObj?.message || rawMsg}`);
  }
}

const RELEASE_LINKS_CACHE_KEY = 'boss_social_release_links_cache_v2';
const RELEASE_LINKS_FRESH_TTL_MS = 10 * 60 * 1000; // 10 min fresh TTL
const RELEASE_LINKS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour SWR cache

function getReleaseLinksCacheFromStorage(): ReleaseLinksConfig | null {
  try {
    const swrHit = readSwrCache<ReleaseLinksConfig>(
      'platform_release_links',
      RELEASE_LINKS_CACHE_KEY,
      RELEASE_LINKS_FRESH_TTL_MS,
      RELEASE_LINKS_CACHE_TTL_MS
    );
    return swrHit?.value ?? null;
  } catch {
    // ignore
  }
  return null;
}

function saveReleaseLinksCacheToStorage(data: ReleaseLinksConfig) {
  try {
    writeSwrCache('platform_release_links', RELEASE_LINKS_CACHE_KEY, data);
  } catch {
    // ignore
  }
}

export async function fetchPlatformReleaseLinksOnce(
  forceRefresh = false
): Promise<ReleaseLinksConfig> {
  const online = isNetworkOnline();
  try {
    return await swrFetch<ReleaseLinksConfig>({
      cacheKey: 'platform_release_links',
      storageKey: RELEASE_LINKS_CACHE_KEY,
      freshTtlMs: RELEASE_LINKS_FRESH_TTL_MS,
      staleTtlMs: RELEASE_LINKS_CACHE_TTL_MS,
      forceRefresh,
      isOnline: online,
      fetcher: async () => {
        const docRef = doc(db, 'platformConfig', 'release_links');
        const snap = await getDocServerFirst(docRef, forceRefresh && online);
        if (!snap.exists()) {
          saveReleaseLinksCacheToStorage(DEFAULT_RELEASE_LINKS);
          return DEFAULT_RELEASE_LINKS;
        }
        const raw = snap.data();
        const forceAt =
          raw.forceOtaRefreshAt instanceof Timestamp
            ? raw.forceOtaRefreshAt.toMillis()
            : typeof raw.forceOtaRefreshAt === 'number'
              ? raw.forceOtaRefreshAt
              : null;

        const rawApk = safeStr(raw.androidApkUrl).trim();
        const rawExe = safeStr(raw.windowsExeUrl).trim();
        const isLegacyPlaceholder = (u: string) =>
          !u ||
          u.includes('github.com/bosssocial/') ||
          u.includes('github.com/ssaboor2t/boss-social/');

        const resolved: ReleaseLinksConfig = {
          androidApkUrl: isLegacyPlaceholder(rawApk)
            ? DEFAULT_RELEASE_LINKS.androidApkUrl
            : rawApk,
          windowsExeUrl: isLegacyPlaceholder(rawExe)
            ? DEFAULT_RELEASE_LINKS.windowsExeUrl
            : rawExe,
          webAppUrl: safeStr(raw.webAppUrl) || DEFAULT_RELEASE_LINKS.webAppUrl,
          version: safeStr(raw.latestVersion || raw.version) || DEFAULT_RELEASE_LINKS.version,
          latestApkVersion: safeStr(raw.latestApkVersion || raw.apkVersion || raw.nativeApkVersion) || undefined,
          latestExeVersion: safeStr(raw.latestExeVersion || raw.exeVersion || raw.nativeExeVersion) || undefined,
          minRequiredApkVersion: safeStr(raw.minRequiredApkVersion || raw.minApkVersion) || undefined,
          minRequiredExeVersion: safeStr(raw.minRequiredExeVersion || raw.minExeVersion) || undefined,
          forceNativeUpdate: Boolean(raw.forceNativeUpdate || raw.forceUpdate),
          forceApkUpdate: Boolean(raw.forceApkUpdate),
          forceExeUpdate: Boolean(raw.forceExeUpdate),
          buildTime: safeStr(raw.buildTime),
          forceOtaRefreshAt: forceAt,
          releaseNotes: safeStr(raw.releaseNotes) || DEFAULT_RELEASE_LINKS.releaseNotes,
          updatedAtMillis: raw.updatedAt instanceof Timestamp ? raw.updatedAt.toMillis() : Date.now(),
        };
        saveReleaseLinksCacheToStorage(resolved);
        return resolved;
      },
    });
  } catch (err) {
    console.warn(
      'fetchPlatformReleaseLinksOnce notice (using defaults):',
      err instanceof Error ? err.message : String(err)
    );
    return getReleaseLinksCacheFromStorage() ?? DEFAULT_RELEASE_LINKS;
  }
}

export function observePlatformReleaseLinks(
  onData: (links: ReleaseLinksConfig) => void
): Unsubscribe {
  let active = true;
  const cached = getReleaseLinksCacheFromStorage();
  if (cached) {
    onData(cached);
  }
  const unsub = subscribeSharedDoc(
    'platformConfig',
    'release_links',
    (snap) => {
      if (!active) return;
      if (!snap.exists()) {
        onData(DEFAULT_RELEASE_LINKS);
        return;
      }
      const raw = snap.data();
      const forceAt =
        raw.forceOtaRefreshAt instanceof Timestamp
          ? raw.forceOtaRefreshAt.toMillis()
          : typeof raw.forceOtaRefreshAt === 'number'
            ? raw.forceOtaRefreshAt
            : null;
      const rawApk = safeStr(raw.androidApkUrl).trim();
      const rawExe = safeStr(raw.windowsExeUrl).trim();
      const isLegacyPlaceholder = (u: string) =>
        !u ||
        u.includes('github.com/bosssocial/') ||
        u.includes('github.com/ssaboor2t/boss-social/');
      const resolved: ReleaseLinksConfig = {
        androidApkUrl: isLegacyPlaceholder(rawApk)
          ? DEFAULT_RELEASE_LINKS.androidApkUrl
          : rawApk,
        windowsExeUrl: isLegacyPlaceholder(rawExe)
          ? DEFAULT_RELEASE_LINKS.windowsExeUrl
          : rawExe,
        webAppUrl: safeStr(raw.webAppUrl) || DEFAULT_RELEASE_LINKS.webAppUrl,
        version: safeStr(raw.latestVersion || raw.version) || DEFAULT_RELEASE_LINKS.version,
        latestApkVersion: safeStr(raw.latestApkVersion || raw.apkVersion || raw.nativeApkVersion) || undefined,
        latestExeVersion: safeStr(raw.latestExeVersion || raw.exeVersion || raw.nativeExeVersion) || undefined,
        minRequiredApkVersion: safeStr(raw.minRequiredApkVersion || raw.minApkVersion) || undefined,
        minRequiredExeVersion: safeStr(raw.minRequiredExeVersion || raw.minExeVersion) || undefined,
        forceNativeUpdate: Boolean(raw.forceNativeUpdate || raw.forceUpdate),
        forceApkUpdate: Boolean(raw.forceApkUpdate),
        forceExeUpdate: Boolean(raw.forceExeUpdate),
        buildTime: safeStr(raw.buildTime),
        forceOtaRefreshAt: forceAt,
        releaseNotes: safeStr(raw.releaseNotes) || DEFAULT_RELEASE_LINKS.releaseNotes,
        updatedAtMillis: raw.updatedAt instanceof Timestamp ? raw.updatedAt.toMillis() : Date.now(),
      };
      saveReleaseLinksCacheToStorage(resolved);
      onData(resolved);
    },
    () => {
      if (!active) return;
      const cached = getReleaseLinksCacheFromStorage() ?? DEFAULT_RELEASE_LINKS;
      onData(cached);
    }
  );
  return () => {
    active = false;
    unsub();
  };
}

/**
 * Safely increments currentProgress & completedCount (+1) on activeFeedCampaigns and campaigns
 * after a verified non-owner task proof submission. Best-effort & bounded by Firestore rules.
 */
export async function incrementCampaignProgressSafe(campaignId: string): Promise<void> {
  const cleanId = campaignId.trim().slice(0, 128);
  if (!cleanId || !isCloudUserVerified()) return;

  const tryIncrement = async (colName: 'activeFeedCampaigns' | 'campaigns') => {
    try {
      await updateDoc(doc(db, colName, cleanId), {
        currentProgress: increment(1),
        completedCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal: e.g. doc only exists in one collection or already reached targetQuantity
    }
  };

  await Promise.allSettled([
    tryIncrement('activeFeedCampaigns'),
    tryIncrement('campaigns'),
  ]);
}

function normalizeGatewayFromRaw(raw: Record<string, unknown>, idx: number): OfficialGateway | null {
  const bankName = safeStr(
    raw.bankName || raw.provider || raw.method || raw.walletName || raw.label || raw.name
  );
  const accountTitle = safeStr(
    raw.accountTitle || raw.title || raw.holderName || raw.accountHolder || raw.ownerName
  );
  const accountNumberOrIBAN = safeStr(
    raw.accountNumberOrIBAN ||
      raw.accountNumber ||
      raw.accountNo ||
      raw.iban ||
      raw.number ||
      raw.mobileNumber ||
      raw.phone
  );
  if (!accountNumberOrIBAN) return null;
  const resolvedType = safeStr(
    raw.accountType ||
      raw.type ||
      raw.category ||
      (accountNumberOrIBAN.toUpperCase().startsWith('PK') ? 'IBAN Transfer' : 'Bank / Wallet')
  );
  return {
    id: safeStr(raw.id, `gw_${idx + 1}`),
    name: safeStr(raw.name || raw.label || bankName, 'Official Bank Account'),
    accountType: resolvedType,
    accountTitle: accountTitle || 'Official Boss Social Account',
    accountNumberOrIBAN,
    bankName: bankName || safeStr(raw.name, 'Official Bank'),
    instructions: safeStr(
      raw.instructions || raw.note || raw.description,
      'Transfer exact PKR amount and upload receipt + TID'
    ),
  };
}

function normalizeStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : ''))
      .filter((v) => v.length > 0);
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>)
      .filter(([, val]) => val === true)
      .map(([k]) => k.trim().toLowerCase())
      .filter((k) => k.length > 0);
  }
  return [];
}

const PLATFORM_SETTINGS_CACHE_KEY = 'boss_social_platform_settings_cache_v1';
const PLATFORM_SETTINGS_FRESH_TTL_MS = 5 * 60 * 1000;
const PLATFORM_SETTINGS_STALE_TTL_MS = 60 * 60 * 1000;

let cachedPlatformMainSettings: PlatformMainSettings = DEFAULT_PLATFORM_MAIN_SETTINGS;

function getOfflinePlatformMainSettingsCache(): PlatformMainSettings | null {
  try {
    const swrHit = readSwrCache<PlatformMainSettings>(
      'platform_main_settings',
      PLATFORM_SETTINGS_CACHE_KEY,
      PLATFORM_SETTINGS_FRESH_TTL_MS,
      PLATFORM_SETTINGS_STALE_TTL_MS
    );
    const candidate = swrHit?.value;
    if (!candidate || typeof candidate !== 'object' || !candidate.featureFlags) {
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
}

function savePlatformMainSettingsCache(settings: PlatformMainSettings): void {
  try {
    writeSwrCache('platform_main_settings', PLATFORM_SETTINGS_CACHE_KEY, settings);
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedPlatformMainSettings(): PlatformMainSettings {
  return cachedPlatformMainSettings;
}

/**
 * Real-time merged onSnapshot observer for `platformSettings/main` and `platformSettings/live_rates`.
 */
export function observePlatformMainSettings(
  onData: (settings: PlatformMainSettings) => void
): Unsubscribe {
  let mainData: Record<string, unknown> = {};
  let liveRatesData: Record<string, unknown> = {};

  const emitMerged = () => {
    const s = (mainData.supportInfo || mainData.support || {}) as Record<string, unknown>;
    const supportLink =
      safeStr(mainData.supportLink) ||
      safeStr(s.supportLink) ||
      safeStr(s.whatsappUrl) ||
      safeStr(mainData.whatsappDirectUrl) ||
      safeStr(mainData.whatsappUrl) ||
      DEFAULT_SUPPORT_INFO.whatsappUrl;

    const supportInfo = {
      whatsapp:
        safeStr(s.whatsapp) ||
        safeStr(mainData.supportWhatsApp) ||
        safeStr(mainData.whatsapp) ||
        DEFAULT_SUPPORT_INFO.whatsapp,
      whatsappUrl: supportLink,
      email:
        safeStr(s.email) ||
        safeStr(mainData.supportEmail) ||
        safeStr(mainData.email) ||
        DEFAULT_SUPPORT_INFO.email,
      operationsHead:
        safeStr(s.operationsHead) ||
        safeStr(mainData.accountHolder) ||
        safeStr(mainData.operationsHead) ||
        DEFAULT_SUPPORT_INFO.operationsHead,
      hours:
        safeStr(s.hours) ||
        safeStr(mainData.hours) ||
        DEFAULT_SUPPORT_INFO.hours,
    };

    const rawBank = (mainData.bankDetails || liveRatesData.bankDetails || null) as
      | Record<string, unknown>
      | null;
    let bankDetails: PlatformBankDetails | null = null;
    if (rawBank && typeof rawBank === 'object') {
      const bName = safeStr(rawBank.bankName || rawBank.name);
      const bTitle = safeStr(rawBank.accountTitle || rawBank.title);
      const bNum = safeStr(rawBank.accountNumber || rawBank.accountNumberOrIBAN || rawBank.iban);
      if (bName || bNum) {
        bankDetails = {
          bankName: bName || 'Official Bank Account',
          accountTitle: bTitle || supportInfo.operationsHead,
          accountNumber: bNum,
          instructions: safeStr(rawBank.instructions),
        };
      }
    }

    const parsedGateways: OfficialGateway[] = [];
    const rawPaymentAccounts = Array.isArray(mainData.paymentAccounts)
      ? mainData.paymentAccounts
      : Array.isArray(liveRatesData.paymentAccounts)
        ? liveRatesData.paymentAccounts
        : [];
    const rawGateways = Array.isArray(mainData.gateways)
      ? mainData.gateways
      : Array.isArray(liveRatesData.gateways)
        ? liveRatesData.gateways
        : [];
    const combinedRaw = [...rawPaymentAccounts, ...rawGateways];
    combinedRaw.forEach((item, idx) => {
      if (item && typeof item === 'object') {
        const rawRec = item as Record<string, unknown>;
        if (
          rawRec.isActive !== false &&
          rawRec.active !== false &&
          rawRec.enabled !== false &&
          rawRec.status !== 'inactive'
        ) {
          const g = normalizeGatewayFromRaw(rawRec, idx);
          if (g) {
            const cleanAcc = g.accountNumberOrIBAN.replace(/\s+/g, '');
            const exists = parsedGateways.some(
              (p) => p.accountNumberOrIBAN.replace(/\s+/g, '') === cleanAcc
            );
            if (!exists) parsedGateways.push(g);
          }
        }
      }
    });

    if (bankDetails && bankDetails.accountNumber) {
      const alreadyPresent = parsedGateways.some(
        (g) => g.accountNumberOrIBAN.replace(/\s+/g, '') === bankDetails!.accountNumber.replace(/\s+/g, '')
      );
      if (!alreadyPresent) {
        parsedGateways.unshift({
          id: 'admin_primary_bank',
          name: bankDetails.bankName,
          accountType: bankDetails.accountNumber.toUpperCase().startsWith('PK')
            ? 'IBAN Transfer'
            : 'Official Bank Account',
          accountTitle: bankDetails.accountTitle,
          accountNumberOrIBAN: bankDetails.accountNumber,
          bankName: bankDetails.bankName,
          instructions:
            bankDetails.instructions || 'Transfer exact PKR amount & submit TID with screenshot',
        });
      }
    }

    const gateways = parsedGateways.length > 0 ? parsedGateways : LOCKED_OFFICIAL_GATEWAYS;

    let announcement: PlatformAnnouncement | null = null;
    const rawAnn = (mainData.announcement || null) as Record<string, unknown> | null;
    if (rawAnn && typeof rawAnn === 'object') {
      const msg = sanitizeServiceLabel(safeStr(rawAnn.message));
      const isActive = Boolean(rawAnn.active);
      if (isActive && msg) {
        const styleRaw = safeStr(rawAnn.style, 'info').toLowerCase();
        const style: PlatformAnnouncement['style'] =
          styleRaw === 'promo' || styleRaw === 'warning' || styleRaw === 'success'
            ? styleRaw
            : 'info';
        announcement = {
          active: true,
          title: sanitizeServiceLabel(safeStr(rawAnn.title)),
          message: msg,
          style,
        };
      }
    }

    const rawFlags = (mainData.featureFlags || liveRatesData.featureFlags || {}) as Record<
      string,
      unknown
    >;
    const mainEscrowCfg = (mainData.escrowConfig || liveRatesData.escrowConfig || {}) as Record<
      string,
      unknown
    >;
    const rawEscrowEnabled =
      mainData.escrowEnabled !== undefined
        ? mainData.escrowEnabled
        : liveRatesData.escrowEnabled !== undefined
          ? liveRatesData.escrowEnabled
          : mainEscrowCfg.enabled !== undefined
            ? mainEscrowCfg.enabled
            : rawFlags.escrowMarketplace !== undefined
              ? rawFlags.escrowMarketplace
              : rawFlags.escrow !== undefined
                ? rawFlags.escrow
                : rawFlags.escrowEnabled;
    const escrowEnabled = rawEscrowEnabled !== false;

    const parseFeePct = (val: unknown, fallback = 5): number => {
      const n = typeof val === 'number' ? val : Number(val);
      if (!Number.isFinite(n) || n < 0 || n > 25) return fallback;
      return Math.round(n * 100) / 100;
    };
    const escrowBuyerFeePct = parseFeePct(
      mainData.escrowBuyerFeePct ??
        mainData.escrowBuyerFeePercent ??
        liveRatesData.escrowBuyerFeePct ??
        liveRatesData.escrowBuyerFeePercent ??
        mainEscrowCfg.buyerFeePercent,
      5
    );
    const escrowSellerFeePct = parseFeePct(
      mainData.escrowSellerFeePct ??
        mainData.escrowSellerFeePercent ??
        liveRatesData.escrowSellerFeePct ??
        liveRatesData.escrowSellerFeePercent ??
        mainEscrowCfg.sellerFeePercent,
      5
    );

    const featureFlags: PlatformFeatureFlags = {
      dailyTasks: rawFlags.dailyTasks !== false,
      videoTasks: rawFlags.videoTasks !== false,
      channelTasks: rawFlags.channelTasks !== false,
      packages: rawFlags.packages !== false,
      withdrawals: rawFlags.withdrawals !== false,
      referrals: rawFlags.referrals !== false,
      dailyBonus: rawFlags.dailyBonus !== false,
      escrow: escrowEnabled,
      auctions:
        mainData.auctionsEnabled !== false &&
        liveRatesData.auctionsEnabled !== false &&
        rawFlags.auctions !== false,
    };

    const hiddenSections = Array.from(
      new Set([
        ...normalizeStringList(mainData.hiddenSections),
        ...normalizeStringList(liveRatesData.hiddenSections),
      ])
    );
    const visibleSections = normalizeStringList(
      mainData.visibleSections ?? liveRatesData.visibleSections
    );

    const hiddenServiceSet = new Set<string>([
      ...normalizeStringList(mainData.hiddenServices),
      ...normalizeStringList(liveRatesData.hiddenServices),
    ]);
    // Admin Panel also stores `hiddenServices` as a boolean map `{ [planId]: true/false }`
    for (const hsSource of [mainData.hiddenServices, liveRatesData.hiddenServices]) {
      if (hsSource && typeof hsSource === 'object' && !Array.isArray(hsSource)) {
        Object.entries(hsSource as Record<string, unknown>).forEach(([svcId, isHidden]) => {
          if (isHidden === true) {
            hiddenServiceSet.add(svcId.trim().toLowerCase());
          }
        });
      }
    }
    const rateMaps = [mainData.rates, liveRatesData.rates];
    for (const rateMap of rateMaps) {
      if (rateMap && typeof rateMap === 'object') {
        Object.entries(rateMap as Record<string, unknown>).forEach(([rateId, val]) => {
          if (val && typeof val === 'object') {
            const rec = val as Record<string, unknown>;
            if (
              rec.isHidden === true ||
              rec.hidden === true ||
              rec.visible === false ||
              rec.isActive === false
            ) {
              hiddenServiceSet.add(rateId.trim().toLowerCase());
            }
          }
        });
      }
    }

    const ownerEmails = Array.from(
      new Set([
        ...DEFAULT_OWNER_EMAILS,
        ...normalizeStringList(mainData.ownerEmails),
      ])
    );

    const allowEarningsForPromotion = Boolean(
      mainData.allowEarningsForPromotion === true ||
      mainData.earningsPromotionEnabled === true ||
      mainData.allowEarningsPromotion === true ||
      liveRatesData.allowEarningsForPromotion === true ||
      liveRatesData.earningsPromotionEnabled === true ||
      liveRatesData.allowEarningsPromotion === true ||
      rawFlags.allowEarningsForPromotion === true ||
      rawFlags.earningsPromotionEnabled === true ||
      rawFlags.allowEarningsPromotion === true
    );
    const allowEarningsPromotion = allowEarningsForPromotion;
    const auctionsEnabled = featureFlags.auctions !== false;
    const rawVoucherPct = Number(
      mainData.voucherMaxDiscountPct ?? liveRatesData.voucherMaxDiscountPct ?? 30
    );
    const voucherMaxDiscountPct =
      Number.isFinite(rawVoucherPct) && rawVoucherPct >= 0 && rawVoucherPct <= 100
        ? Math.round(rawVoucherPct)
        : 30;
    const rawPromoEnabled =
      mainData.promo10kEnabled !== undefined
        ? mainData.promo10kEnabled
        : liveRatesData.promo10kEnabled !== undefined
          ? liveRatesData.promo10kEnabled
          : mainData.promo10kBonusEnabled !== undefined
            ? mainData.promo10kBonusEnabled
            : liveRatesData.promo10kBonusEnabled;
    const promo10kBonusEnabled = rawPromoEnabled !== false;
    const rawPromoThresh = Number(
      mainData.promo10kMinWithdrawalPKR ??
        liveRatesData.promo10kMinWithdrawalPKR ??
        mainData.promo10kThresholdPKR ??
        liveRatesData.promo10kThresholdPKR ??
        10000
    );
    const promo10kThresholdPKR =
      Number.isFinite(rawPromoThresh) && rawPromoThresh >= 100 ? Math.round(rawPromoThresh) : 10000;
    const rawPromoReward = Number(
      mainData.promo10kBonusPKR ??
        liveRatesData.promo10kBonusPKR ??
        mainData.promo10kRewardPKR ??
        liveRatesData.promo10kRewardPKR ??
        500
    );
    const promo10kRewardPKR =
      Number.isFinite(rawPromoReward) && rawPromoReward >= 0 ? Math.round(rawPromoReward) : 500;
    const rawPromoExp = mainData.promo10kExpiresAt ?? liveRatesData.promo10kExpiresAt;
    const promo10kExpiresAt =
      typeof rawPromoExp === 'string' && rawPromoExp.trim()
        ? rawPromoExp.trim()
        : rawPromoExp instanceof Timestamp
          ? rawPromoExp.toDate().toISOString()
          : '2027-02-07T23:59:59Z';

    const parseRatePct = (val: unknown, fallback: number): number => {
      const n = typeof val === 'number' ? val : Number(val);
      if (!Number.isFinite(n) || n < 0 || n > 100) return fallback;
      return Math.round(n * 100) / 100;
    };
    const parseBonusPkr = (val: unknown, fallback: number): number => {
      const n = typeof val === 'number' ? val : Number(val);
      if (!Number.isFinite(n) || n < 0 || n > 50000) return fallback;
      return Math.round(n * 100) / 100;
    };

    const referralSignupBonusPKR = parseBonusPkr(
      mainData.referralSignupBonusPKR ??
        liveRatesData.referralSignupBonusPKR ??
        mainData.referralSignupBonus ??
        liveRatesData.referralSignupBonus,
      10
    );
    const normalTaskRefPercent = parseRatePct(
      mainData.normalTaskRefPercent ??
        liveRatesData.normalTaskRefPercent ??
        mainData.taskRefPercent ??
        liveRatesData.taskRefPercent,
      10
    );
    const adminTaskRefPercent = parseRatePct(
      mainData.adminTaskRefPercent ??
        liveRatesData.adminTaskRefPercent ??
        mainData.partnerTaskRefPercent ??
        liveRatesData.partnerTaskRefPercent,
      10
    );
    const normalCampaignRefPercent = parseRatePct(
      mainData.normalCampaignRefPercent ??
        liveRatesData.normalCampaignRefPercent ??
        mainData.campaignRefPercent ??
        liveRatesData.campaignRefPercent,
      10
    );
    const adminCampaignRefPercent = parseRatePct(
      mainData.adminCampaignRefPercent ??
        liveRatesData.adminCampaignRefPercent ??
        mainData.partnerCampaignRefPercent ??
        liveRatesData.partnerCampaignRefPercent,
      15
    );
    const normalAuctionRefPercent = parseRatePct(
      mainData.normalAuctionRefPercent ??
        liveRatesData.normalAuctionRefPercent ??
        mainData.auctionRefPercent ??
        liveRatesData.auctionRefPercent,
      10
    );
    const adminAuctionRefPercent = parseRatePct(
      mainData.adminAuctionRefPercent ??
        liveRatesData.adminAuctionRefPercent ??
        mainData.partnerAuctionRefPercent ??
        liveRatesData.partnerAuctionRefPercent,
      15
    );
    const normalEscrowRefPercent = parseRatePct(
      mainData.normalEscrowRefPercent ??
        liveRatesData.normalEscrowRefPercent ??
        mainData.escrowRefPercent ??
        liveRatesData.escrowRefPercent,
      0
    );
    const adminEscrowRefPercent = parseRatePct(
      mainData.adminEscrowRefPercent ??
        liveRatesData.adminEscrowRefPercent ??
        mainData.partnerEscrowRefPercent ??
        liveRatesData.partnerEscrowRefPercent,
      5
    );

    const rawGcMain =
      mainData.goldenCardConfig && typeof mainData.goldenCardConfig === 'object'
        ? (mainData.goldenCardConfig as Record<string, unknown>)
        : {};
    const rawGcLive =
      liveRatesData.goldenCardConfig && typeof liveRatesData.goldenCardConfig === 'object'
        ? (liveRatesData.goldenCardConfig as Record<string, unknown>)
        : {};
    const parseBool = (val: unknown, fallback: boolean): boolean => {
      if (typeof val === 'boolean') return val;
      if (typeof val === 'string') {
        const s = val.trim().toLowerCase();
        if (s === 'true' || s === '1' || s === 'on' || s === 'enabled') return true;
        if (s === 'false' || s === '0' || s === 'off' || s === 'disabled') return false;
      }
      return fallback;
    };
    const parsePositiveInt = (val: unknown, fallback: number): number => {
      const n = typeof val === 'number' ? val : Number(val);
      if (!Number.isFinite(n) || n < 0) return fallback;
      return Math.floor(n);
    };
    const parseLimitPkr = (val: unknown, fallback: number): number => {
      const n = typeof val === 'number' ? val : Number(val);
      if (!Number.isFinite(n) || n < 0 || n > 100000000) return fallback;
      return Math.round(n);
    };

    const goldenCardConfig = {
      enabled: parseBool(
        rawGcMain.enabled ??
          rawGcLive.enabled ??
          mainData.goldenCardEnabled ??
          liveRatesData.goldenCardEnabled,
        true
      ),
      tier5DiscountPercent: parseRatePct(
        rawGcMain.tier5DiscountPercent ??
          rawGcLive.tier5DiscountPercent ??
          mainData.goldenCardTier5Percent ??
          liveRatesData.goldenCardTier5Percent,
        5
      ),
      tier5ShoppingLimitPKR: parseLimitPkr(
        rawGcMain.tier5ShoppingLimitPKR ??
          rawGcLive.tier5ShoppingLimitPKR ??
          mainData.goldenCardTier5LimitPKR ??
          liveRatesData.goldenCardTier5LimitPKR,
        50000
      ),
      tier5MinReferredUsers: parsePositiveInt(
        rawGcMain.tier5MinReferredUsers ??
          rawGcLive.tier5MinReferredUsers ??
          mainData.goldenCardTier5MinReferredUsers ??
          liveRatesData.goldenCardTier5MinReferredUsers ??
          mainData.goldenCardTier5MinUsers ??
          liveRatesData.goldenCardTier5MinUsers,
        50
      ),
      tier5MinReferredBuyers: parsePositiveInt(
        rawGcMain.tier5MinReferredBuyers ??
          rawGcLive.tier5MinReferredBuyers ??
          mainData.goldenCardTier5MinReferredBuyers ??
          liveRatesData.goldenCardTier5MinReferredBuyers ??
          mainData.goldenCardTier5MinBuyers ??
          liveRatesData.goldenCardTier5MinBuyers,
        10
      ),
      tier8DiscountPercent: parseRatePct(
        rawGcMain.tier8DiscountPercent ??
          rawGcLive.tier8DiscountPercent ??
          mainData.goldenCardTier8Percent ??
          liveRatesData.goldenCardTier8Percent,
        8
      ),
      tier8ShoppingLimitPKR: parseLimitPkr(
        rawGcMain.tier8ShoppingLimitPKR ??
          rawGcLive.tier8ShoppingLimitPKR ??
          mainData.goldenCardTier8LimitPKR ??
          liveRatesData.goldenCardTier8LimitPKR,
        100000
      ),
      tier8MinReferredUsers: parsePositiveInt(
        rawGcMain.tier8MinReferredUsers ??
          rawGcLive.tier8MinReferredUsers ??
          mainData.goldenCardTier8MinReferredUsers ??
          liveRatesData.goldenCardTier8MinReferredUsers ??
          mainData.goldenCardTier8MinUsers ??
          liveRatesData.goldenCardTier8MinUsers,
        100
      ),
      tier8MinReferredBuyers: parsePositiveInt(
        rawGcMain.tier8MinReferredBuyers ??
          rawGcLive.tier8MinReferredBuyers ??
          mainData.goldenCardTier8MinReferredBuyers ??
          liveRatesData.goldenCardTier8MinReferredBuyers ??
          mainData.goldenCardTier8MinBuyers ??
          liveRatesData.goldenCardTier8MinBuyers,
        30
      ),
      applyToPackages: parseBool(
        rawGcMain.applyToPackages ??
          rawGcLive.applyToPackages ??
          mainData.goldenCardApplyToPackages ??
          liveRatesData.goldenCardApplyToPackages,
        true
      ),
      applyToShop: parseBool(
        rawGcMain.applyToShop ??
          rawGcLive.applyToShop ??
          mainData.goldenCardApplyToShop ??
          liveRatesData.goldenCardApplyToShop,
        true
      ),
      applyToEscrow: parseBool(
        rawGcMain.applyToEscrow ??
          rawGcLive.applyToEscrow ??
          mainData.goldenCardApplyToEscrow ??
          liveRatesData.goldenCardApplyToEscrow,
        false
      ),
      applyToAuctions: parseBool(
        rawGcMain.applyToAuctions ??
          rawGcLive.applyToAuctions ??
          mainData.goldenCardApplyToAuctions ??
          liveRatesData.goldenCardApplyToAuctions,
        false
      ),
    };

    const mergedSettings: PlatformMainSettings = {
      supportInfo,
      supportLink,
      bankDetails,
      gateways,
      announcement,
      featureFlags,
      hiddenSections,
      visibleSections,
      hiddenServices: Array.from(hiddenServiceSet),
      ownerEmails,
      escrowEnabled,
      escrowBuyerFeePct,
      escrowSellerFeePct,
      allowEarningsPromotion,
      allowEarningsForPromotion,
      earningsPromotionEnabled: allowEarningsForPromotion,
      auctionsEnabled,
      voucherMaxDiscountPct,
      promo10kBonusEnabled,
      promo10kThresholdPKR,
      promo10kRewardPKR,
      promo10kExpiresAt,
      referralSignupBonusPKR,
      normalTaskRefPercent,
      adminTaskRefPercent,
      normalCampaignRefPercent,
      adminCampaignRefPercent,
      normalAuctionRefPercent,
      adminAuctionRefPercent,
      normalEscrowRefPercent,
      adminEscrowRefPercent,
      goldenCardConfig,
    };

    cachedPlatformMainSettings = mergedSettings;
    savePlatformMainSettingsCache(mergedSettings);
    onData(mergedSettings);
  };

  let hasEmitted = false;
  let disposed = false;

  const initialCached = getOfflinePlatformMainSettingsCache();
  if (initialCached) {
    hasEmitted = true;
    cachedPlatformMainSettings = initialCached;
    onData(initialCached);
  }

  const unsubMain = subscribeSharedDoc(
    'platformSettings',
    'main',
    (snap) => {
      if (disposed) return;
      mainData = snap.exists() ? (snap.data() as Record<string, unknown>) : {};
      hasEmitted = true;
      emitMerged();
    },
    () => {
      if (disposed || hasEmitted) return;
      hasEmitted = true;
      const offlineCached = getOfflinePlatformMainSettingsCache();
      onData(offlineCached ?? DEFAULT_PLATFORM_MAIN_SETTINGS);
    }
  );

  const unsubRates = subscribeSharedDoc(
    'platformSettings',
    'live_rates',
    (snap) => {
      if (disposed) return;
      liveRatesData = snap.exists() ? (snap.data() as Record<string, unknown>) : {};
      emitMerged();
    },
    () => {
      // Non-fatal
    }
  );

  return () => {
    disposed = true;
    unsubMain();
    unsubRates();
  };
}

/**
 * Checks whether a given referrer UID holds an Admin/Partner role (Owner, Co-Owner, Partner, Admin, Sub-Admin)
 * or is a Normal user, checking their `users` and `userAccounts` profiles.
 */
export async function getReferrerAuthorityRole(referrerUid: string): Promise<'admin_partner' | 'normal'> {
  const cleanUid = (referrerUid || '').trim();
  if (!cleanUid) return 'normal';
  try {
    const [uSnap, aSnap] = await Promise.allSettled([
      getDoc(doc(db, 'users', cleanUid)),
      getDoc(doc(db, 'userAccounts', cleanUid)),
    ]);
    const uData = uSnap.status === 'fulfilled' && uSnap.value.exists() ? (uSnap.value.data() as Record<string, unknown>) : null;
    const aData = aSnap.status === 'fulfilled' && aSnap.value.exists() ? (aSnap.value.data() as Record<string, unknown>) : null;
    const email = safeStr(uData?.email || aData?.email).trim().toLowerCase();
    const role = pickHighestAuthorityRole(uData?.role as string, aData?.role as string);
    const settings = getCachedPlatformMainSettings();
    if (isStaffRole(role, email, settings.ownerEmails)) {
      return 'admin_partner';
    }
  } catch {
    // fallback to normal
  }
  return 'normal';
}



