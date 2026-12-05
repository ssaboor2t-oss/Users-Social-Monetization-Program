import React, { useState } from 'react';
import {
  BadgeCheck,
  Check,
  Copy,
  ExternalLink,
  Fingerprint,
  Headphones,
  Landmark,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  ADMIN_CONSOLE_URL,
  KycProfile,
  LOCKED_OFFICIAL_GATEWAYS,
  OfficialGateway,
  ReleaseLinksConfig,
  SupportInfo,
} from '../types/models';
import * as storage from '../utils/storage';
import { NativeAppDownloads } from './NativeAppDownloads';

interface SupportHubScreenProps {
  supportInfo: SupportInfo;
  gateways?: OfficialGateway[];
  isOwner?: boolean;
  userId: string;
  userName: string;
  userEmail: string;
  kycProfile: KycProfile | null;
  isGoogleCloudVerified: boolean;
  hasQuickLockConfigured: boolean;
  releaseLinks?: ReleaseLinksConfig;
  onCheckUpdates?: () => void;
  isCheckingUpdates?: boolean;
  onOpenSecurityLock: () => void;
  onLockSession?: () => void;
  onLinkGoogle?: () => void;
  onSignOut: () => void;
  onNotify: (msg: string) => void;
}

export const SupportHubScreen: React.FC<SupportHubScreenProps> = ({
  supportInfo,
  gateways,
  isOwner = false,
  userId,
  userName,
  userEmail,
  kycProfile,
  isGoogleCloudVerified,
  hasQuickLockConfigured,
  releaseLinks,
  onCheckUpdates,
  isCheckingUpdates,
  onOpenSecurityLock,
  onLockSession,
  onLinkGoogle,
  onSignOut,
  onNotify,
}) => {
  const activeGateways = gateways && gateways.length > 0 ? gateways : LOCKED_OFFICIAL_GATEWAYS;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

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
    <div className="space-y-4 pb-8">
      {/* Live Support Hero */}
      <section className="rounded-3xl bg-[#0B1221]/95 border border-emerald-400/35 p-5 shadow-xl">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-400/15 border border-emerald-400/35 flex items-center justify-center shrink-0">
            <Headphones className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-white">Boss Social Live Support Hub</h2>
            <p className="text-xs font-semibold text-emerald-400">{supportInfo.hours}</p>
          </div>
        </div>

        <div className="mt-4 rounded-xl bg-[#1E293B] border border-[#334155] p-3.5 flex items-center gap-3">
          <BadgeCheck className="w-5 h-5 text-amber-400 shrink-0" />
          <div>
            <p className="text-[11px] font-medium text-slate-400">Operations Head</p>
            <p className="text-sm font-extrabold text-white">{supportInfo.operationsHead}</p>
          </div>
        </div>

        {isOwner && (
          <div className="mt-4 rounded-xl bg-amber-400/15 border border-amber-400/45 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BadgeCheck className="w-5 h-5 text-amber-400 shrink-0" />
              <div>
                <p className="text-xs font-extrabold text-amber-300">Official Owner / Admin</p>
                <p className="text-[11px] text-amber-100/80">Verified platform owner session active</p>
              </div>
            </div>
            <a
              href={ADMIN_CONSOLE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020617] font-extrabold text-xs px-3 py-2 transition-colors"
            >
              <span>Open Admin Console</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <a
            href={supportInfo.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 rounded-xl bg-[#25D366] hover:bg-[#1fc25c] text-[#020617] font-extrabold text-xs sm:text-sm py-3 px-4 transition-colors text-center"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">Join Official WhatsApp Support</span>
          </a>

          <a
            href={`mailto:${supportInfo.email}?subject=${encodeURIComponent('Boss Social Support Request')}`}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-emerald-400/60 text-emerald-400 font-bold text-xs sm:text-sm py-3 px-4 transition-colors text-center"
          >
            <Mail className="w-4 h-4 shrink-0" />
            <span className="truncate">Email: {supportInfo.email}</span>
          </a>
        </div>
      </section>

      {/* Official Native Wrapper & OTA Updates */}
      <NativeAppDownloads
        releaseLinks={releaseLinks}
        variant="support"
        onCheckUpdates={onCheckUpdates}
        isCheckingUpdates={isCheckingUpdates}
        onNotify={onNotify}
      />

      {/* Account, KYC & Security Card */}
      <section className="rounded-3xl bg-[#0B1221]/95 border border-white/[0.08] p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <UserCheck className="w-5 h-5 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">Account & KYC Verification</h3>
          </div>
          {isGoogleCloudVerified ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/40 text-emerald-400 text-[11px] font-bold">
              <BadgeCheck className="w-3.5 h-3.5" /> Verified ID
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/40 text-amber-400 text-[11px] font-bold">
              Standard Session
            </span>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-3">
            <p className="text-slate-400 text-[11px]">Account Holder</p>
            <p className="font-bold text-white mt-0.5">{kycProfile?.fullName || userName}</p>
            <p className="text-slate-400 mt-1 truncate">{userEmail || 'Boss Social Member'}</p>
          </div>

          <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-3">
            <p className="text-slate-400 text-[11px]">Verified User ID</p>
            <p className="font-mono font-bold text-emerald-400 mt-0.5 truncate">{userId}</p>
            {kycProfile?.cnic && (
              <p className="text-slate-300 font-mono text-[11px] mt-1">
                CNIC: {kycProfile.cnic} • {kycProfile.phoneNumber}
              </p>
            )}
          </div>
        </div>

        {kycProfile?.address && (
          <div className="rounded-xl bg-[#1E293B] border border-[#334155] px-3 py-2.5 text-xs">
            <span className="text-slate-400">KYC Address: </span>
            <span className="text-slate-200 font-medium">{kycProfile.address}</span>
          </div>
        )}

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            onClick={onOpenSecurityLock}
            className="flex-1 min-w-[200px] flex items-center justify-center gap-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-extrabold text-xs py-2.5 px-4 transition-colors cursor-pointer"
          >
            <Fingerprint className="w-4 h-4" />
            <span>{hasQuickLockConfigured ? 'Manage Password & Quick Lock' : 'Set Password / Quick Lock'}</span>
          </button>

          {hasQuickLockConfigured && onLockSession && (
            <button
              type="button"
              onClick={onLockSession}
              className="flex items-center justify-center gap-2 rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-[#334155] text-white font-bold text-xs py-2.5 px-4 transition-colors cursor-pointer"
            >
              <Lock className="w-4 h-4 text-emerald-400" />
              <span>Lock Session</span>
            </button>
          )}

          {!isGoogleCloudVerified && onLinkGoogle && (
            <button
              type="button"
              onClick={onLinkGoogle}
              className="flex items-center justify-center gap-2 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/45 text-amber-300 font-bold text-xs py-2.5 px-4 transition-colors cursor-pointer"
            >
              <BadgeCheck className="w-4 h-4" />
              <span>Link Google Sync</span>
            </button>
          )}

          <button
            type="button"
            onClick={onSignOut}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#1E293B] hover:bg-red-950/50 border border-[#334155] hover:border-red-400/50 text-amber-400 hover:text-red-300 font-bold text-xs py-2.5 px-4 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>

          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="flex items-center justify-center gap-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-400/50 text-red-300 font-bold text-xs py-2.5 px-4 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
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
                className="flex items-center justify-center gap-1.5 rounded-xl bg-red-500 hover:bg-red-400 text-white font-extrabold text-xs py-2.5 px-3.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirm Delete</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-[#334155] text-slate-300 font-bold text-xs py-2.5 px-3 transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Official Locked Receiving Accounts */}
      <section className="rounded-3xl bg-[#0B1221]/95 border border-white/[0.08] p-5 space-y-3 shadow-xl">
        <div className="flex items-center gap-2">
          <Landmark className="w-5 h-5 text-amber-400" />
          <h3 className="text-sm font-bold text-white">Official Receiving Accounts (Live Sync)</h3>
        </div>
        <p className="text-xs text-slate-400">
          Always verify the account title shown below before sending campaign deposits.
        </p>

        <div className="grid md:grid-cols-3 gap-3">
          {activeGateways.map((gw) => (
            <div
              key={gw.id}
              className="rounded-xl bg-[#1E293B] border border-[#334155] p-3.5 flex flex-col justify-between gap-2"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-emerald-400">{gw.name}</span>
                  <span className="text-[10px] font-semibold text-slate-400">{gw.accountType}</span>
                </div>
                <p className="text-xs text-slate-300 mt-1 font-medium">{gw.accountTitle}</p>
                <p className="font-mono text-xs font-bold text-white mt-1.5 break-all">
                  {gw.accountNumberOrIBAN}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">{gw.instructions}</p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(gw.id, gw.accountNumberOrIBAN, gw.name)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] hover:bg-slate-900 border border-[#334155] text-xs font-bold text-emerald-400 py-1.5 px-2.5 transition-colors cursor-pointer"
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

      {/* Master Plan V2 Policies */}
      <section className="rounded-3xl bg-[#0B1221]/95 border border-white/[0.08] p-5 space-y-3 shadow-xl">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-emerald-400" />
          <h3 className="text-sm font-bold text-white">Master Plan V2 Policies</h3>
        </div>
        <ul className="space-y-2 text-xs text-slate-300 leading-relaxed">
          <li className="flex items-start gap-2">
            <span className="text-emerald-400 font-bold">•</span>
            <span>Minimum Withdrawal: <strong className="text-white">Rs. 100 PKR</strong> (Unlocked via Rs. 200+ Promo Package OR 20 Referrals + 3 Buyers)</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-emerald-400 font-bold">•</span>
            <span>Payout Processing: <strong className="text-white">24-Hour Reverse Countdown Timer</strong> (JazzCash, EasyPaisa, SadaPay, NayaPay & Banks)</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-emerald-400 font-bold">•</span>
            <span>Anti-Fraud Proofing: <strong className="text-white">1 User = 1 Task</strong> constraint + SHA-256 duplicate screenshot blocker</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-emerald-400 font-bold">•</span>
            <span>Video Integrity: <strong className="text-white">In-App Video Player</strong> — skipping or muting resets countdown timer to 0s</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-emerald-400 font-bold">•</span>
            <span>Channel Compliance: Unfollowing or unsubscribing later deducts <strong className="text-red-400">Rs. 50.00</strong> anti-fraud fine</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-emerald-400 font-bold">•</span>
            <span>Referral Program: <strong className="text-white">10% Lifetime Commission</strong> on every approved task & package purchase</span>
          </li>
        </ul>
      </section>
    </div>
  );
};

export default SupportHubScreen;

