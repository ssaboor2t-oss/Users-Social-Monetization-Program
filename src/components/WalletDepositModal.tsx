import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ImagePlus,
  Loader2,
  Wallet,
  X,
} from 'lucide-react';
import {
  LOCKED_OFFICIAL_GATEWAYS,
  OfficialGateway,
  PlatformBankDetails,
} from '../types/models';
import { submitWalletDeposit } from '../services/auctionService';
import { fileToCompressedDataUrl, formatPkr } from '../utils/crypto';
import { clearSessionDraft, loadSessionDraft, saveSessionDraft } from '../utils/draftPersistence';

export interface WalletDepositModalProps {
  bankDetails?: PlatformBankDetails | null;
  gateways?: OfficialGateway[];
  userName?: string;
  userEmail?: string;
  isFirebaseUser: boolean;
  onDismiss: () => void;
  onNotify: (msg: string) => void;
}

const PRESET_AMOUNTS = [200, 500, 1000, 2000, 5000];

export const WalletDepositModal: React.FC<WalletDepositModalProps> = ({
  bankDetails,
  gateways,
  userName,
  userEmail,
  isFirebaseUser,
  onDismiss,
  onNotify,
}) => {
  const gatewayList = useMemo(() => {
    const base = gateways && gateways.length > 0 ? [...gateways] : [...LOCKED_OFFICIAL_GATEWAYS];
    if (bankDetails?.accountNumber) {
      const cleanAcc = bankDetails.accountNumber.replace(/\s+/g, '');
      const exists = base.some((g) => g.accountNumberOrIBAN.replace(/\s+/g, '') === cleanAcc);
      if (!exists) {
        base.unshift({
          id: 'live_admin_bank',
          name: bankDetails.bankName || 'Official Bank Account',
          accountType: bankDetails.accountNumber.toUpperCase().startsWith('PK')
            ? 'IBAN Transfer'
            : 'Official Bank Account',
          accountTitle: bankDetails.accountTitle,
          accountNumberOrIBAN: bankDetails.accountNumber,
          bankName: bankDetails.bankName,
          instructions:
            bankDetails.instructions ||
            'Exact PKR amount transfer karein aur TID + receipt screenshot upload karein.',
        });
      }
    }
    return base;
  }, [bankDetails, gateways]);

  const DRAFT_KEY = 'boss_wallet_deposit_draft_v1';
  const initialDraft = useMemo(
    () =>
      loadSessionDraft<{
        selectedGatewayId?: string;
        amountInput?: string;
        transactionId?: string;
        senderTitle?: string;
        senderNumber?: string;
        screenshotUrl?: string | null;
        screenshotName?: string | null;
      }>(DRAFT_KEY),
    []
  );

  const [selectedGatewayId, setSelectedGatewayId] = useState(
    initialDraft?.selectedGatewayId || gatewayList[0]?.id || ''
  );
  const [amountInput, setAmountInput] = useState(initialDraft?.amountInput || '500');
  const [transactionId, setTransactionId] = useState(initialDraft?.transactionId || '');
  const [senderTitle, setSenderTitle] = useState(
    initialDraft?.senderTitle !== undefined ? initialDraft.senderTitle : userName || ''
  );
  const [senderNumber, setSenderNumber] = useState(initialDraft?.senderNumber || '');
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(
    initialDraft?.screenshotUrl || null
  );
  const [screenshotName, setScreenshotName] = useState<string | null>(
    initialDraft?.screenshotName || null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  const flushDraft = () => {
    if (submittedId) return;
    saveSessionDraft(DRAFT_KEY, {
      selectedGatewayId,
      amountInput,
      transactionId,
      senderTitle,
      senderNumber,
      screenshotUrl,
      screenshotName,
    });
  };

  React.useEffect(() => {
    flushDraft();
  });

  const handleClose = () => {
    clearSessionDraft(DRAFT_KEY);
    onDismiss();
  };

  const selectedGateway =
    gatewayList.find((g) => g.id === selectedGatewayId) || gatewayList[0];

  React.useEffect(() => {
    if (gatewayList.length > 0 && !gatewayList.some((g) => g.id === selectedGatewayId)) {
      setSelectedGatewayId(gatewayList[0].id);
    }
  }, [gatewayList, selectedGatewayId]);

  const handleCopy = (val: string, key: string) => {
    void navigator.clipboard?.writeText(val)?.catch?.(() => {});
    setCopiedId(key);
    onNotify(`Copied: ${val}`);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setScreenshotUrl(dataUrl);
      setScreenshotName(file.name);
    } catch {
      setErrorMsg('Screenshot read nahi ho saka. Doosri clear image select karein.');
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current || submitting || submittedId) return;
    setErrorMsg(null);
    if (!isFirebaseUser) {
      setErrorMsg('Deposit submit karne ke liye pehle verified Google account link/sign-in karein.');
      return;
    }
    const amt = parseFloat(amountInput);
    if (!Number.isFinite(amt) || amt < 50) {
      setErrorMsg('Minimum deposit Rs. 50 PKR hai.');
      return;
    }
    if (amt > 1000000) {
      setErrorMsg('Maximum single deposit Rs. 1,000,000 PKR hai.');
      return;
    }
    if (!transactionId.trim() || transactionId.trim().length < 4) {
      setErrorMsg('Valid Transaction ID (TID) darj karein (kam az kam 4 characters).');
      return;
    }
    if (!screenshotUrl) {
      setErrorMsg('Payment receipt ka clear screenshot upload karein.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const id = await submitWalletDeposit({
        amountPKR: amt,
        transactionId: transactionId.trim(),
        paymentMethod: selectedGateway?.name || selectedGateway?.bankName || 'Bank Transfer',
        bankName: selectedGateway?.bankName || selectedGateway?.name,
        senderAccountTitle: senderTitle.trim() || undefined,
        senderAccountNumber: senderNumber.trim() || undefined,
        screenshotUrl,
        userName,
        userEmail,
      });
      clearSessionDraft(DRAFT_KEY);
      setSubmittedId(id);
      onNotify(
        `✅ Deposit request (${formatPkr(amt)}) submit ho gayi! Admin verify hote hi balance add ho jayega.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Deposit submit nahi ho saka.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-400/15 border border-emerald-400/40 text-emerald-300">
              <Wallet className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
                + Add Funds to Wallet (Deposit)
              </h3>
              <p className="text-[11px] text-emerald-300 truncate">
                Campaigns, Escrow &amp; Win Gifts (Boli) ke liye balance add karein
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="text-slate-400 hover:text-white p-1 cursor-pointer shrink-0"
            aria-label="Close deposit modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {submittedId ? (
          <div className="p-6 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-400/15 border border-emerald-400/45 text-emerald-300">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h4 className="text-base font-black text-white">Deposit Request Submitted!</h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                Aap ki <strong className="text-emerald-300">{formatPkr(Number(amountInput) || 0)}</strong>{' '}
                ki request (TID: <span className="font-mono text-white">{transactionId}</span>) Admin
                verification ke liye bhej di gayi hai. Verify hote hi aap ke Boss Social Wallet mein
                balance credit ho jayega.
              </p>
              <p className="text-[10px] font-mono text-slate-400 pt-1">Ref: {submittedId}</p>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              className="w-full h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-black cursor-pointer"
            >
              Done &amp; Return to Wallet
            </button>
          </div>
        ) : (
          <>
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              {/* Roman Urdu Guide */}
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/[0.08] px-3.5 py-2.5 text-xs text-amber-100 leading-relaxed">
                📖 <strong className="text-amber-200">Roman Urdu Guide:</strong> Apne wallet mein
                balance dalne ke liye Official Bank/EasyPaisa par payment bhej kar{' '}
                <strong className="text-white">Amount, TID aur screenshot</strong> submit karein.
              </div>

              {/* Official Bank / Gateway Selectable Cards */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-200">
                  1. Official Bank / Wallet Select Karein ({gatewayList.length} Active)
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {gatewayList.map((g) => {
                    const active = g.id === selectedGateway?.id;
                    const copyKey = `acc_${g.id}`;
                    return (
                      <div
                        key={g.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedGatewayId(g.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedGatewayId(g.id);
                          }
                        }}
                        className={`rounded-xl border p-3 transition cursor-pointer space-y-1.5 ${
                          active
                            ? 'bg-emerald-500/10 border-emerald-400 ring-1 ring-emerald-400/50 shadow-md'
                            : 'bg-[#020617] border-[#334155] hover:border-emerald-400/45'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
                            <Building2 className={`w-3.5 h-3.5 ${active ? 'text-emerald-400' : 'text-slate-400'}`} />
                            {g.bankName || g.name}
                            <span className="text-[10px] font-semibold text-slate-400">({g.accountType})</span>
                          </span>
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                              active
                                ? 'bg-emerald-400 text-[#020617]'
                                : 'bg-[#1E293B] text-slate-400'
                            }`}
                          >
                            {active ? 'Selected ✓' : 'Select'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-400">Title:</span>
                          <span className="font-bold text-slate-100 truncate">{g.accountTitle}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0F172A] border border-[#334155] px-2.5 py-1.5">
                          <span className="text-xs font-mono font-extrabold text-emerald-300 break-all">
                            {g.accountNumberOrIBAN}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedGatewayId(g.id);
                              handleCopy(g.accountNumberOrIBAN, copyKey);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-400/15 hover:bg-emerald-400/25 border border-emerald-400/40 text-emerald-200 text-[10px] font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            {copiedId === copyKey ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            {copiedId === copyKey ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        {active && g.instructions && (
                          <p className="text-[10px] text-emerald-200/80 pt-0.5">{g.instructions}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Amount Input */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-200">
                  2. Deposit Amount (PKR) *
                </label>
                <input
                  type="number"
                  min={50}
                  max={1000000}
                  step={1}
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder="e.g. 500"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm font-mono font-bold text-white"
                />
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_AMOUNTS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setAmountInput(String(amt))}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold cursor-pointer ${
                        Number(amountInput) === amt
                          ? 'bg-emerald-400/20 border-emerald-400 text-emerald-200'
                          : 'bg-[#1E293B] border-[#334155] text-slate-200 hover:border-emerald-400/50'
                      }`}
                    >
                      Rs. {amt.toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>

              {/* Transaction ID (TID) */}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-200">
                  3. Transaction ID (TID / Reference) *
                </label>
                <input
                  type="text"
                  value={transactionId}
                  onChange={(e) => {
                    setTransactionId(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder="e.g. 28491038471"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm font-mono text-white"
                />
                <p className="text-[10px] text-slate-400">
                  🔒 Anti-fraud TID lock active — ek TID sirf ek dafa use ho sakti hai.
                </p>
              </div>

              {/* Optional Sender Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Sender Account Title (Optional)
                  </label>
                  <input
                    type="text"
                    value={senderTitle}
                    onChange={(e) => setSenderTitle(e.target.value)}
                    placeholder="e.g. Ali Raza"
                    className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Sender Number (Optional)
                  </label>
                  <input
                    type="text"
                    value={senderNumber}
                    onChange={(e) => setSenderNumber(e.target.value)}
                    placeholder="03001234567"
                    className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs font-mono text-white"
                  />
                </div>
              </div>

              {/* Screenshot Upload */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-200">
                  4. Payment Receipt Screenshot *
                </label>
                <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-emerald-400/45 bg-[#020617]/80 hover:bg-[#020617] p-4 cursor-pointer transition">
                  {screenshotUrl ? (
                    <div className="w-full flex items-center gap-3">
                      <img
                        src={screenshotUrl}
                        alt="Receipt preview"
                        className="h-16 w-16 rounded-lg object-contain bg-black border border-white/15 shrink-0"
                      />
                      <div className="min-w-0 flex-1 text-left">
                        <p className="text-xs font-bold text-emerald-300 truncate">
                          ✓ Screenshot Uploaded
                        </p>
                        <p className="text-[10px] text-slate-400 truncate">{screenshotName}</p>
                        <p className="text-[10px] text-amber-300 mt-0.5">Click to change image</p>
                      </div>
                    </div>
                  ) : (
                    <>
                      <ImagePlus className="w-6 h-6 text-emerald-400" />
                      <span className="text-xs font-bold text-slate-200">
                        Receipt Screenshot Upload Karein
                      </span>
                      <span className="text-[10px] text-slate-400">PNG / JPG (auto-compressed)</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    onClick={flushDraft}
                    onChange={(e) => void handleFileChange(e)}
                    className="hidden"
                  />
                </label>
              </div>

              {errorMsg && (
                <div className="rounded-xl bg-red-500/15 border border-red-400/50 px-3 py-2 text-xs text-red-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-[#334155] flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleClose}
                className="flex-1 h-11 rounded-xl border border-[#334155] text-slate-300 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmit()}
                className="flex-[2] h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-[#020617] text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {submitting ? 'Submitting Deposit...' : 'Submit Deposit Request'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
