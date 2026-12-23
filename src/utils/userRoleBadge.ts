export type UserRoleBadgeKey =
  | 'OWNER'
  | 'CO_OWNER'
  | 'PARTNER'
  | 'ADMIN'
  | 'SUB_ADMIN'
  | 'VIP_BUYER_EARNER'
  | 'VIP_BUYER'
  | 'EARNER';

export const ADMIN_PANEL_URL = 'https://boss-social-project.vercel.app';

export interface UserRoleBadgeInfo {
  key: UserRoleBadgeKey;
  label: string;
  shortLabel: string;
  badgeClass: string;
}

export interface UserRoleBadgeInput {
  email?: string | null;
  role?: string | null;
  isOwner?: boolean;
  goldenCardTier?: string | null;
  totalSpentPKR?: number | null;
  isBuyer?: boolean | null;
  hasApprovedPaidPurchase?: boolean | null;
  completedTasksCount?: number | null;
  hasCompletedEarnTasks?: boolean | null;
  ownerEmails?: string[] | null;
}

const OWNER_EMAIL_CANONICAL = 'ssaboor2t@gmail.com';
const GOLDEN_TIERS = new Set(['GOLD_5', 'VIP_GOLD_8', 'TIER_5', 'TIER_8', 'tier_5', 'tier_8']);

export function normalizeStaffRole(rawRole?: string | null): string {
  const clean = (rawRole || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (clean === 'owner') return 'owner';
  if (clean === 'co_owner' || clean === 'coowner') return 'co_owner';
  if (clean === 'partner') return 'partner';
  if (clean === 'admin' || clean === 'superadmin' || clean === 'super_admin') return 'admin';
  if (clean === 'sub_admin' || clean === 'subadmin' || clean === 'moderator' || clean === 'staff') {
    return 'sub_admin';
  }
  return clean || 'user';
}

const ROLE_PRIORITY: Record<string, number> = {
  owner: 100,
  co_owner: 90,
  partner: 80,
  admin: 70,
  sub_admin: 60,
  user: 10,
};

export function pickHighestAuthorityRole(...roles: Array<string | null | undefined>): string {
  let best = 'user';
  let bestScore = ROLE_PRIORITY.user;
  for (const raw of roles) {
    if (!raw || !raw.trim()) continue;
    const norm = normalizeStaffRole(raw);
    const score = ROLE_PRIORITY[norm] ?? (norm !== 'user' ? 50 : 10);
    if (score > bestScore) {
      best = norm;
      bestScore = score;
    }
  }
  return best;
}

export function isStaffRole(
  role?: string | null,
  email?: string | null,
  ownerEmails?: string[] | null
): boolean {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail === OWNER_EMAIL_CANONICAL) return true;
  if (Array.isArray(ownerEmails) && cleanEmail && ownerEmails.some((e) => (e || '').trim().toLowerCase() === cleanEmail)) {
    return true;
  }
  const norm = normalizeStaffRole(role);
  return (
    norm === 'owner' ||
    norm === 'co_owner' ||
    norm === 'partner' ||
    norm === 'admin' ||
    norm === 'sub_admin'
  );
}

/**
 * Computes the user's live verified role badge from Firestore (`users`, `userAccounts`, `adminRoles`),
 * Golden Card tier, paid campaign/escrow purchases, and completed earn tasks.
 */
export function computeUserRoleBadge(input: UserRoleBadgeInput): UserRoleBadgeInfo {
  const email = (input.email || '').trim().toLowerCase();
  const role = normalizeStaffRole(input.role);
  const extraOwners = Array.isArray(input.ownerEmails)
    ? input.ownerEmails.map((e) => (e || '').trim().toLowerCase())
    : [];

  const isTrueOwner =
    Boolean(input.isOwner) ||
    email === OWNER_EMAIL_CANONICAL ||
    (email.length > 0 && extraOwners.includes(email)) ||
    role === 'owner';

  if (isTrueOwner) {
    return {
      key: 'OWNER',
      label: '👑 OWNER',
      shortLabel: '👑 OWNER',
      badgeClass:
        'bg-gradient-to-r from-amber-400/25 via-yellow-300/20 to-amber-500/25 border border-amber-300/65 text-amber-200 shadow-sm shadow-amber-500/15',
    };
  }

  if (role === 'co_owner') {
    return {
      key: 'CO_OWNER',
      label: '👑 CO-OWNER',
      shortLabel: '👑 CO-OWNER',
      badgeClass:
        'bg-gradient-to-r from-amber-400/25 via-orange-400/20 to-yellow-400/25 border border-amber-300/65 text-amber-200 shadow-sm shadow-amber-500/15',
    };
  }

  if (role === 'partner') {
    return {
      key: 'PARTNER',
      label: '🤝 PARTNER',
      shortLabel: '🤝 PARTNER',
      badgeClass:
        'bg-gradient-to-r from-purple-500/25 via-fuchsia-400/20 to-indigo-500/25 border border-purple-300/65 text-purple-200 shadow-sm shadow-purple-500/15',
    };
  }

  if (role === 'admin') {
    return {
      key: 'ADMIN',
      label: '🛡️ ADMIN',
      shortLabel: '🛡️ ADMIN',
      badgeClass:
        'bg-gradient-to-r from-sky-500/25 via-indigo-400/20 to-cyan-500/25 border border-sky-300/65 text-sky-200 shadow-sm shadow-sky-500/15',
    };
  }

  if (role === 'sub_admin') {
    return {
      key: 'SUB_ADMIN',
      label: '🛡️ SUB-ADMIN',
      shortLabel: '🛡️ SUB-ADMIN',
      badgeClass:
        'bg-gradient-to-r from-teal-500/25 via-cyan-400/20 to-sky-500/25 border border-teal-300/65 text-teal-200 shadow-sm shadow-teal-500/15',
    };
  }

  const tier = (input.goldenCardTier || '').trim().toUpperCase();
  const spent = typeof input.totalSpentPKR === 'number' && Number.isFinite(input.totalSpentPKR)
    ? input.totalSpentPKR
    : 0;
  const isVipBuyer =
    GOLDEN_TIERS.has(tier) ||
    spent > 0 ||
    input.isBuyer === true ||
    input.hasApprovedPaidPurchase === true;

  const completedTasks =
    typeof input.completedTasksCount === 'number' && Number.isFinite(input.completedTasksCount)
      ? input.completedTasksCount
      : 0;
  const hasEarned = input.hasCompletedEarnTasks === true || completedTasks > 0;

  if (isVipBuyer && hasEarned) {
    return {
      key: 'VIP_BUYER_EARNER',
      label: '💎 VIP BUYER • EARNER',
      shortLabel: '💎 VIP',
      badgeClass:
        'bg-gradient-to-r from-cyan-400/20 via-indigo-400/20 to-emerald-400/20 border border-cyan-300/60 text-cyan-200 shadow-sm shadow-cyan-500/10',
    };
  }

  if (isVipBuyer) {
    return {
      key: 'VIP_BUYER',
      label: '💎 VIP BUYER',
      shortLabel: '💎 VIP',
      badgeClass:
        'bg-gradient-to-r from-cyan-400/20 to-sky-400/20 border border-cyan-300/60 text-cyan-200 shadow-sm shadow-cyan-500/10',
    };
  }

  return {
    key: 'EARNER',
    label: '⚡ EARNER',
    shortLabel: '⚡ EARNER',
    badgeClass:
      'bg-emerald-500/15 border border-emerald-400/45 text-emerald-300',
  };
}
