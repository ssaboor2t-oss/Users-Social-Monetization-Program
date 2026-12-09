export type UserRoleBadgeKey = 'OWNER' | 'ADMIN' | 'VIP_BUYER_EARNER' | 'VIP_BUYER' | 'EARNER';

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
const ADMIN_ONLY_ROLES = new Set(['admin', 'superadmin', 'super_admin']);
const GOLDEN_TIERS = new Set(['GOLD_5', 'VIP_GOLD_8']);

/**
 * Computes the user's live verified role badge from existing Firestore profile
 * (`users` / `userAccounts`), Golden Card tier, paid campaign/escrow purchases,
 * and completed earn tasks. Zero Admin Panel schema changes required.
 */
export function computeUserRoleBadge(input: UserRoleBadgeInput): UserRoleBadgeInfo {
  const email = (input.email || '').trim().toLowerCase();
  const role = (input.role || '').trim().toLowerCase();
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

  if (ADMIN_ONLY_ROLES.has(role)) {
    return {
      key: 'ADMIN',
      label: '🛡️ ADMIN',
      shortLabel: '🛡️ ADMIN',
      badgeClass:
        'bg-gradient-to-r from-sky-500/25 via-indigo-400/20 to-cyan-500/25 border border-sky-300/65 text-sky-200 shadow-sm shadow-sky-500/15',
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
