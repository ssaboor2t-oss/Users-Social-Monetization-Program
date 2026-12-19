import React, { useState } from 'react';
import { Building2, ChevronDown, X } from 'lucide-react';
import {
  MASTER_MIN_WITHDRAWAL_PKR,
  PAKISTANI_BANKS,
  PAYMENT_METHOD_META,
  PaymentMethod,
} from '../types/models';
import { formatPkr, formatPkrFixed } from '../utils/crypto';

export interface WithdrawalModalProps {
  availableBalance: number;
  returnVoucherBalancePKR?: number;
  promo10kBonusEnabled?: boolean;
  promo10kThresholdPKR?: number;
  promo10kRewardPKR?: number;
  promo10kExpiresAt?: string;
  promo10kBonusClaimed?: boolean;
  onDismiss: () => void;
  onConfirmWithdrawal: (
    amount: number,
    method: PaymentMethod,
    accountNumber: string,
    accountTitle: string,
    bankName?: string
  ) => Promise<void>;
}

const MODAL_PAYMENT_METHODS: PaymentMethod[] = [
  PaymentMethod.EASYPAISA,
  PaymentMethod.JAZZCASH,
  PaymentMethod.SADAPAY,
  PaymentMethod.NAYAPAY,
  PaymentMethod.PAKISTANI_BANK,
];

export const WithdrawalModal: React.FC<WithdrawalModalProps> = ({
  availableBalance,
  returnVoucherBalancePKR = 0,
  promo10kBonusEnabled = true,
  promo10kThresholdPKR = 10000,
  promo10kRewardPKR = 500,
  promo10kExpiresAt = '2027-02-07T23:59:59Z',
  promo10kBonusClaimed = false,
  onDismiss,
  onConfirmWithdrawal,
}) => {
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>(PaymentMethod.EASYPAISA);
  const [selectedBank, setSelectedBank] = useState<string>(PAKISTANI_BANKS[0]);
  const [amountInput, setAmountInput] = useState(() =>
    String(Math.floor(Math.min(availableBalance, Math.max(MASTER_MIN_WITHDRAWAL_PKR, availableBalance))))
  );
  const [accountNumber, setAccountNumber] = useState('');
  const [accountTitle, setAccountTitle] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const quickAmounts = [100, 250, 500, 10000].filter((a) => a <= availableBalance);
  const isBankSelected = selectedMethod === PaymentMethod.PAKISTANI_BANK;
  const parsedAmt = parseFloat(amountInput);
  const promoExpiresMs = Date.parse(promo10kExpiresAt);
  const isPromoActive =
    promo10kBonusEnabled &&
    !promo10kBonusClaimed &&
    promo10kRewardPKR > 0 &&
    (!Number.isFinite(promoExpiresMs) || promoExpiresMs > Date.now());
  const qualifiesFor10kBonus =
    isPromoActive && Number.isFinite(parsedAmt) && parsedAmt >= promo10kThresholdPKR;

  const handleSubmit = async () => {
    if (submitting) return;
    const rawAmount = parseFloat(amountInput);
    const amount = Math.round(rawAmount * 100) / 100;
    const maxAllowed = Math.round(availableBalance * 100) / 100;
    if (Number.isNaN(rawAmount) || amount < MASTER_MIN_WITHDRAWAL_PKR) {
      setErrorText('Minimum withdrawal Rs. 100 PKR hai.');
      return;
    }
    if (amount > maxAllowed + 0.001) {
      setErrorText('Wallet mein kaafi balance nahi hai.');
      return;
    }
    const finalAmount = Math.min(amount, maxAllowed);
    if (!accountNumber.trim() || accountNumber.trim().length < (isBankSelected ? 8 : 4)) {
      setErrorText(
        isBankSelected
          ? 'Sahi Bank Account Number ya 24-digit IBAN (PK...) darj karein.'
          : 'Sahi Account / Wallet Number darj karein.'
      );
      return;
    }
    if (!accountTitle.trim() || accountTitle.trim().length < 2) {
      setErrorText('Sahi Account Title darj karein.');
      return;
    }
    setSubmitting(true);
    try {
      await onConfirmWithdrawal(
        finalAmount,
        selectedMethod,
        accountNumber,
        accountTitle,
        isBankSelected ? selectedBank : undefined
      );
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Withdrawal request failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between">
          <div>
            <h3 className="text-base font-extrabold text-white">Withdraw PKR</h3>
            <p className="text-[11px] text-emerald-400 font-semibold">
              Available: {formatPkrFixed(availableBalance)} • Min Rs. 100
            </p>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="text-slate-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {returnVoucherBalancePKR > 0 && (
            <div className="rounded-xl bg-purple-500/10 border border-purple-400/35 px-3 py-2 text-[11px] text-purple-200 leading-snug">
              🎟️ <strong className="text-purple-100">Return Voucher Credit:</strong>{' '}
              {formatPkr(returnVoucherBalancePKR)} is{' '}
              <strong className="text-white">non-withdrawable</strong> (shopping discount only) and
              is excluded from your cash balance above.
            </div>
          )}

          {qualifiesFor10kBonus ? (
            <div className="rounded-xl bg-gradient-to-r from-amber-400/20 via-yellow-300/15 to-emerald-400/15 border border-amber-300/65 px-3.5 py-2.5 text-xs text-amber-100 space-y-0.5">
              <p className="font-black text-amber-200">
                🎁 +{formatPkr(promo10kRewardPKR)} Extra Lump-Sum Bonus Eligible!
              </p>
              <p className="text-[11px] text-amber-100/90">
                Mubarak ho! Ek hi baar mein {formatPkr(promo10kThresholdPKR)}+ withdrawal par Admin
                approval ke sath <strong className="text-white">+{formatPkr(promo10kRewardPKR)}</strong>{' '}
                extra bonus milega.
              </p>
            </div>
          ) : (
            isPromoActive && (
              <div className="rounded-xl bg-amber-500/[0.07] border border-amber-400/30 px-3 py-2 text-[11px] text-amber-100/90 leading-snug">
                🎁 <strong className="text-amber-200">Special Offer:</strong> Balance hold kar ke ek
                hi baar mein <strong className="text-white">{formatPkr(promo10kThresholdPKR)}</strong>{' '}
                withdraw karein aur{' '}
                <strong className="text-emerald-300">{formatPkr(promo10kRewardPKR)} Extra Bonus</strong>{' '}
                payein!
              </div>
            )
          )}
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">
              Select Payout Gateway
            </label>
            <div className="grid grid-cols-2 gap-2">
              {MODAL_PAYMENT_METHODS.map((method) => {
                const meta = PAYMENT_METHOD_META[method];
                const active = selectedMethod === method;
                const isBankTile = method === PaymentMethod.PAKISTANI_BANK;
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => {
                      setSelectedMethod(method);
                      setErrorText(null);
                    }}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      isBankTile ? 'col-span-2 flex items-center justify-between gap-2' : ''
                    } ${
                      active
                        ? 'bg-emerald-400/15 border-emerald-400 text-white'
                        : 'bg-[#020617] border-[#334155] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-extrabold flex items-center gap-1.5">
                        {isBankTile && <Building2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                        <span>{meta.displayName}</span>
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">{meta.subtitle}</p>
                    </div>
                    {isBankTile && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-cyan-400/15 text-cyan-300 border border-cyan-400/30 shrink-0">
                        IBFT / Raast
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {isBankSelected && (
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Select Pakistani Bank *
              </label>
              <div className="relative">
                <select
                  value={selectedBank}
                  onChange={(e) => {
                    setSelectedBank(e.target.value);
                    setErrorText(null);
                  }}
                  className="w-full h-11 pl-3.5 pr-9 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs font-bold text-white appearance-none cursor-pointer"
                >
                  {PAKISTANI_BANKS.map((bank) => (
                    <option key={bank} value={bank}>
                      {bank}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">
              Amount (PKR)
            </label>
            <input
              type="number"
              min={MASTER_MIN_WITHDRAWAL_PKR}
              max={availableBalance}
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setErrorText(null);
              }}
              className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm font-mono font-bold text-white"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {quickAmounts.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmountInput(String(amt))}
                  className="px-2.5 py-1 rounded-lg bg-[#1E293B] border border-[#334155] text-[11px] font-mono font-bold text-emerald-400 hover:border-emerald-400 cursor-pointer"
                >
                  Rs. {amt}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setAmountInput(String(Math.floor(availableBalance)))}
                className="px-2.5 py-1 rounded-lg bg-[#1E293B] border border-[#334155] text-[11px] font-bold text-amber-400 hover:border-amber-400 cursor-pointer"
              >
                Max ({formatPkr(Math.floor(availableBalance))})
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">
              {isBankSelected ? 'IBAN / Bank Account Number *' : 'Mobile Wallet Number / IBAN *'}
            </label>
            <input
              type="text"
              value={accountNumber}
              onChange={(e) => {
                setAccountNumber(e.target.value);
                setErrorText(null);
              }}
              placeholder={PAYMENT_METHOD_META[selectedMethod].accountNumberHint}
              className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm font-mono text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">
              Account Title *
            </label>
            <input
              type="text"
              value={accountTitle}
              onChange={(e) => {
                setAccountTitle(e.target.value);
                setErrorText(null);
              }}
              placeholder="e.g. Muhammad Ali"
              className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm text-white"
            />
          </div>

          {errorText && <p className="text-xs font-semibold text-red-400">{errorText}</p>}
        </div>

        <div className="px-5 py-3.5 border-t border-[#334155] flex items-center gap-2.5">
          <button
            type="button"
            onClick={onDismiss}
            className="flex-1 h-11 rounded-xl border border-[#334155] text-slate-300 text-xs font-bold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className="flex-[2] h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer"
          >
            {submitting ? 'Submitting...' : 'Submit Withdrawal (24H)'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default WithdrawalModal;
