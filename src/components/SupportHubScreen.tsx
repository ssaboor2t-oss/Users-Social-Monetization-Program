import React, { useState } from 'react';
import {
  BadgeCheck,
  Check,
  Copy,
  ExternalLink,
  Headphones,
  Landmark,
  LogOut,
  Mail,
  MessageCircle,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  KycProfile,
  LOCKED_OFFICIAL_GATEWAYS,
  OfficialGateway,
  ReleaseLinksConfig,
  SupportInfo,
} from '../types/models';
import * as storage from '../utils/storage';
import {
  ADMIN_PANEL_URL,
  computeUserRoleBadge,
  type UserRoleBadgeInfo,
} from '../utils/userRoleBadge';
import { NativeAppDownloads } from './NativeAppDownloads';

export type SupportHubSection = 'ALL' | 'PROFILE' | 'DOWNLOAD' | 'RULES' | 'SUPPORT';

interface SupportHubScreenProps {
  viewSection?: SupportHubSection;
  supportInfo: SupportInfo;
  gateways?: OfficialGateway[];
  isOwner?: boolean;
  isAdmin?: boolean;
  adminPanelUrl?: string;
  roleBadge?: UserRoleBadgeInfo;
  userId: string;
  userName: string;
  userEmail: string;
  kycProfile: KycProfile | null;
  isGoogleCloudVerified: boolean;
  releaseLinks?: ReleaseLinksConfig;
  onCheckUpdates?: () => void;
  isCheckingUpdates?: boolean;
  onSignOut: () => void;
  onNotify: (msg: string) => void;
}

export const SupportHubScreen: React.FC<SupportHubScreenProps> = ({
  viewSection = 'ALL',
  supportInfo,
  gateways,
  isOwner = false,
  isAdmin = false,
  adminPanelUrl = ADMIN_PANEL_URL,
  roleBadge,
  userId,
  userName,
  userEmail,
  kycProfile,
  isGoogleCloudVerified,
  releaseLinks,
  onCheckUpdates,
  isCheckingUpdates,
  onSignOut,
  onNotify,
}) => {
  const activeGateways = gateways && gateways.length > 0 ? gateways : LOCKED_OFFICIAL_GATEWAYS;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const showSupport = viewSection === 'ALL' || viewSection === 'SUPPORT';
  const showDownload = viewSection === 'ALL' || viewSection === 'DOWNLOAD';
  const showProfile = viewSection === 'ALL' || viewSection === 'PROFILE';
  const showRules = viewSection === 'ALL' || viewSection === 'RULES';

  const handleCopy = (id: string, text: string, label: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
      }
    } catch {
      // safe fallback
    }
    setCopiedId(id);
    onNotify(`${label} copied: ${text}`);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  };

  return (
    <div className="space-y-3 pb-4">
      {/* Live Support Hero */}
      {showSupport && (
        <section className="rounded-2xl bg-[#0B1221]/95 border border-emerald-400/35 p-3 sm:p-4 shadow-xl space-y-2.5">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-400/15 border border-emerald-400/35 flex items-center justify-center shrink-0">
              <Headphones className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white">Boss Social Live Support Hub</h2>
              <p className="text-[11px] font-semibold text-emerald-400">{supportInfo.hours}</p>
            </div>
          </div>

          <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-2.5 flex items-center gap-2.5">
            <BadgeCheck className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <p className="text-[10px] font-medium text-slate-400">Operations Head</p>
              <p className="text-xs font-extrabold text-white">{supportInfo.operationsHead}</p>
            </div>
          </div>

          {isOwner ? (
            <div className="rounded-xl bg-amber-400/15 border border-amber-400/45 p-2.5 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <BadgeCheck className="w-4 h-4 text-amber-400 shrink-0" />
                <div>
                  <p className="text-xs font-extrabold text-amber-300">Official Owner</p>
                  <p className="text-[10px] text-amber-100/80">Verified platform owner session active</p>
                </div>
              </div>
              <a
                href={adminPanelUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020617] font-extrabold text-[11px] px-2.5 py-1.5 transition-colors shrink-0"
              >
                <span>Open Admin Panel</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ) : (isAdmin ||
              roleBadge?.key === 'CO_OWNER' ||
              roleBadge?.key === 'PARTNER' ||
              roleBadge?.key === 'ADMIN' ||
              roleBadge?.key === 'SUB_ADMIN') ? (
            <div className="rounded-xl bg-sky-400/15 border border-sky-400/45 p-2.5 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-sky-300 shrink-0" />
                <div>
                  <p className="text-xs font-extrabold text-sky-200">
                    Verified {roleBadge?.label || 'Admin / Staff'}
                  </p>
                  <p className="text-[10px] text-sky-100/80">
                    Official promoted staff access active
                  </p>
                </div>
              </div>
              <a
                href={adminPanelUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-[#020617] font-extrabold text-[11px] px-2.5 py-1.5 transition-colors shrink-0"
              >
                <span>Open Admin Panel</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <a
              href={supportInfo.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 rounded-xl bg-[#25D366] hover:bg-[#1fc25c] text-[#020617] font-extrabold text-xs py-2 px-3 transition-colors text-center"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">Join Official WhatsApp Support</span>
            </a>

            <a
              href={`mailto:${supportInfo.email}?subject=${encodeURIComponent('Boss Social Support Request')}`}
              className="flex items-center justify-center gap-2 rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-emerald-400/60 text-emerald-400 font-bold text-xs py-2 px-3 transition-colors text-center"
            >
              <Mail className="w-4 h-4 shrink-0" />
              <span className="truncate">Email: {supportInfo.email}</span>
            </a>
          </div>
        </section>
      )}

      {/* Official Locked Receiving Accounts (shown under Support) */}
      {showSupport && (
        <section className="rounded-2xl bg-[#0B1221]/95 border border-white/[0.08] p-3 sm:p-4 space-y-2.5 shadow-xl">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-amber-400" />
            <h3 className="text-xs sm:text-sm font-bold text-white">Official Receiving Accounts (Live Sync)</h3>
          </div>
          <p className="text-[11px] text-slate-400">
            Always verify the account title shown below before sending deposits or escrow payments.
          </p>

          <div className="grid md:grid-cols-3 gap-2">
            {activeGateways.map((gw) => (
              <div
                key={gw.id}
                className="rounded-xl bg-[#1E293B] border border-[#334155] p-2.5 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-emerald-400">{gw.name}</span>
                    <span className="text-[10px] font-semibold text-slate-400">{gw.accountType}</span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5 font-medium">{gw.accountTitle}</p>
                  <p className="font-mono text-xs font-bold text-white mt-1 break-all">
                    {gw.accountNumberOrIBAN}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">{gw.instructions}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(gw.id, gw.accountNumberOrIBAN, gw.name)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] hover:bg-slate-900 border border-[#334155] text-[11px] font-bold text-emerald-400 py-1.5 px-2.5 transition-colors cursor-pointer"
                >
                  {copiedId === gw.id ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Account</span>
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Official Native Wrapper & OTA Updates */}
      {showDownload && (
        <NativeAppDownloads
          releaseLinks={releaseLinks}
          variant="support"
          onCheckUpdates={onCheckUpdates}
          isCheckingUpdates={isCheckingUpdates}
          onNotify={onNotify}
        />
      )}

      {/* Account, KYC & Security Card */}
      {showProfile && (
        <section className="rounded-2xl bg-[#0B1221]/95 border border-white/[0.08] p-3 sm:p-4 space-y-2.5 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-400" />
              <h3 className="text-xs sm:text-sm font-bold text-white">Profile, KYC &amp; Security</h3>
            </div>
            {isGoogleCloudVerified ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/40 text-emerald-400 text-[10px] font-bold">
                <BadgeCheck className="w-3 h-3" /> Verified ID
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/40 text-amber-400 text-[10px] font-bold">
                Standard Session
              </span>
            )}
          </div>

          <div className="grid sm:grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-2.5">
              <p className="text-slate-400 text-[10px]">Account Holder</p>
              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                <p className="font-bold text-white leading-tight">
                  {kycProfile?.fullName || userName}
                </p>
                {(() => {
                  const badge =
                    roleBadge ?? computeUserRoleBadge({ email: userEmail, isOwner });
                  return (
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wide whitespace-nowrap ${badge.badgeClass}`}
                    >
                      {badge.label}
                    </span>
                  );
                })()}
              </div>
              <p className="text-slate-400 text-[11px] mt-0.5 truncate">{userEmail || 'Boss Social Member'}</p>
            </div>

            <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-2.5">
              <p className="text-slate-400 text-[10px]">Verified User ID</p>
              <p className="font-mono font-bold text-emerald-400 mt-0.5 truncate">{userId}</p>
              {kycProfile?.cnic && (
                <p className="text-slate-300 font-mono text-[10px] mt-0.5">
                  CNIC: {kycProfile.cnic} • {kycProfile.phoneNumber}
                </p>
              )}
            </div>
          </div>

          {kycProfile?.address && (
            <div className="rounded-xl bg-[#1E293B] border border-[#334155] px-2.5 py-2 text-[11px]">
              <span className="text-slate-400">KYC Address: </span>
              <span className="text-slate-200 font-medium">{kycProfile.address}</span>
            </div>
          )}

          {(isOwner ||
            isAdmin ||
            roleBadge?.key === 'OWNER' ||
            roleBadge?.key === 'CO_OWNER' ||
            roleBadge?.key === 'PARTNER' ||
            roleBadge?.key === 'ADMIN' ||
            roleBadge?.key === 'SUB_ADMIN') && (
            <div className="rounded-xl bg-gradient-to-r from-sky-500/15 via-indigo-500/10 to-amber-500/15 border border-sky-400/45 p-2.5 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-sky-300 shrink-0" />
                <div>
                  <p className="text-xs font-extrabold text-white">
                    {roleBadge?.label || '🛡️ STAFF'} Access Active
                  </p>
                  <p className="text-[10px] text-slate-300">
                    Manage approvals, payouts, disputes &amp; listings in Admin Panel
                  </p>
                </div>
              </div>
              <a
                href={adminPanelUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-extrabold text-xs px-3 py-2 transition-colors shrink-0"
              >
                <span>Open Admin Panel</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-0.5">
            <button
              type="button"
              onClick={onSignOut}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-red-950/50 border border-[#334155] hover:border-red-400/50 text-amber-400 hover:text-red-300 font-bold text-xs py-2 px-3 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-400/50 text-red-300 font-bold text-xs py-2 px-3 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Account</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    storage.clearBackendAuthSession(true);
                    storage.clearUser();
                    try {
                      window.localStorage.removeItem(`boss_social_v2_kyc_profile_${userId}`);
                    } catch {
                      // ignore
                    }
                    storage.clearSecurityPassword(userId);
                    setConfirmDelete(false);
                    onSignOut();
                    onNotify('Account successfully delete kar diya gaya.');
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-red-500 hover:bg-red-400 text-white font-extrabold text-xs py-2 px-3 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Confirm Delete</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-[#334155] text-slate-300 font-bold text-xs py-2 px-3 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Master Plan V3 & Zero-Tolerance Anti-Scam Policies */}
      {showRules && (
        <section className="rounded-2xl bg-[#0B1221]/95 border border-emerald-400/30 p-3 sm:p-4 space-y-2.5 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="text-xs sm:text-sm font-extrabold text-white">
                Master Plan V3 &amp; Zero-Tolerance Anti-Scam Policies
              </h3>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 text-[10px] font-black shrink-0">
              V3 ACTIVE
            </span>
          </div>

          <div className="rounded-xl bg-red-500/15 border border-red-400/50 p-2.5 text-[11px] text-red-100 leading-snug">
            <strong className="text-red-300">🚫 Zero-Tolerance Prohibited Items Policy:</strong>{' '}
            Illegal, hacked, stolen, counterfeit/fake, weapon, drug, adult, carded, ya fraudulent
            items/accounts/channels list karna ya bechna sakht mana hai. Violation par{' '}
            <strong className="text-white">permanent account ban &amp; fund freeze</strong> kiya
            jayega.
          </div>

          <ul className="space-y-1.5 text-[11px] sm:text-xs text-slate-300 leading-relaxed">
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-bold">•</span>
              <span>
                <strong className="text-white">Universal P2P Escrow (Physical + Online):</strong>{' '}
                5% Buyer + 5% Seller fee. Buyer payment Admin escrow mein lock rehti hai; self-dealing
                block hai aur duplicate bank/wallet TID hamesha ke liye reject hoti hai. Physical
                orders par Courier Tracking &amp; Slip zaroori hai.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-bold">•</span>
              <span>
                <strong className="text-white">Win Gifts (Boli) Live Auctions:</strong> Rs. 0 Entry
                Fee. Chota Inam Rs. 50 / Normal Rs. 100 / Bara Inam Rs. 200 per bid. Sirf poora number
                (1–500) allowed hai. Sab se chhota unique number jeetta hai (24h–48h prize delivery).
                Non-winners ko 100% Return Voucher credit (non-withdrawable shopping discount) milta hai.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-bold">•</span>
              <span>
                <strong className="text-white">Promote &amp; Trustpilot Services:</strong> 21 organic
                services (YouTube, TikTok, Instagram, Facebook, WhatsApp, Trustpilot 5-Star Reviews)
                with live Admin-synced PKR rates.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-bold">•</span>
              <span>
                <strong className="text-white">Wallet &amp; Withdrawals:</strong> Minimum withdrawal{' '}
                <strong className="text-white">Rs. 100 PKR</strong> (Unlocked via Rs. 200+ Promo
                Package OR 20 Referrals + 3 Buyers). 24-hour payout processing via JazzCash,
                EasyPaisa, SadaPay, NayaPay &amp; Banks.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-bold">•</span>
              <span>
                <strong className="text-white">Anti-Fraud Proofing:</strong>{' '}
                <strong className="text-white">1 User = 1 Task</strong> permanent lock + SHA-256
                duplicate screenshot blocker + unique TID lock.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-bold">•</span>
              <span>
                <strong className="text-white">Video Integrity:</strong> In-App Video Player mein
                video <strong className="text-amber-300">skip ya mute</strong> karne par countdown
                timer dobara <strong className="text-white">0s</strong> se reset ho jata hai.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-bold">•</span>
              <span>
                <strong className="text-white">Channel Compliance:</strong> Baad mein unfollow ya
                unsubscribe karne par <strong className="text-red-400">Rs. 50.00</strong> anti-fraud
                fine deduct hota hai.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-emerald-400 font-bold">•</span>
              <span>
                <strong className="text-white">Referrals &amp; VIP Golden Card:</strong> 10% lifetime
                commission on approved tasks &amp; purchases. 50 Users + 10 Buyers ={' '}
                <strong className="text-amber-300">5% OFF (Rs. 50,000 limit)</strong>; 100 Users + 30
                Buyers = <strong className="text-amber-300">8% OFF (Rs. 100,000 limit)</strong>.
              </span>
            </li>
          </ul>
        </section>
      )}
    </div>
  );
};

export default SupportHubScreen;

