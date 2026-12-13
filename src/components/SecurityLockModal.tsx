import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Fingerprint, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { sha256String } from '../utils/crypto';
import * as storage from '../utils/storage';

interface SecurityLockModalProps {
  userId: string;
  userEmail: string;
  deviceId?: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export const SecurityLockModal: React.FC<SecurityLockModalProps> = ({
  userId,
  userEmail,
  deviceId,
  onClose,
  onSaved,
}) => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [quickPin, setQuickPin] = useState('');
  const [hasExistingPin, setHasExistingPin] = useState(() => storage.hasQuickPin(userId));
  const [hasExistingPassword, setHasExistingPassword] = useState(() =>
    storage.hasSecurityPassword(userId)
  );
  const [fingerprintEnabled, setFingerprintEnabled] = useState(() =>
    storage.isFingerprintEnabled(userId)
  );
  const [bioStatus, setBioStatus] = useState<storage.BiometricSupportStatus | null>(null);
  const [isEnrollingBio, setIsEnrollingBio] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void storage.checkPlatformBiometricSupport().then((status) => {
      if (active) setBioStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleToggleFingerprint = async (enable: boolean) => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (!enable) {
      setFingerprintEnabled(false);
      storage.setFingerprintEnabled(userId, false);
      storage.clearWebAuthnCredentialId(userId);
      setInfoMsg('Quick Biometric unlock disable kar diya gaya.');
      return;
    }

    const currentStatus = bioStatus ?? (await storage.checkPlatformBiometricSupport());
    setBioStatus(currentStatus);

    if (currentStatus.available) {
      setIsEnrollingBio(true);
      const enrollRes = await storage.enrollPlatformBiometric(userId, userEmail);
      setIsEnrollingBio(false);
      if (enrollRes.ok) {
        setFingerprintEnabled(true);
        storage.setFingerprintEnabled(userId, true);
        const cleanEmail = userEmail.trim().toLowerCase();
        if (cleanEmail) {
          const shadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
          storage.syncBiometricAndSecurityCredentials(userId, shadowUid);
          const mappedUid = storage.findUidByEmail(cleanEmail);
          if (mappedUid) storage.syncBiometricAndSecurityCredentials(userId, mappedUid);
        }
        onSaved('Hardware Fingerprint / Biometric unlock enable ho gaya!');
        setInfoMsg(enrollRes.message);
      } else {
        setFingerprintEnabled(false);
        storage.setFingerprintEnabled(userId, false);
        setErrorMsg(enrollRes.message);
      }
    } else {
      setFingerprintEnabled(true);
      storage.setFingerprintEnabled(userId, true);
      const cleanEmail = userEmail.trim().toLowerCase();
      if (cleanEmail) {
        const shadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
        storage.syncBiometricAndSecurityCredentials(userId, shadowUid);
        const mappedUid = storage.findUidByEmail(cleanEmail);
        if (mappedUid) storage.syncBiometricAndSecurityCredentials(userId, mappedUid);
      }
      setInfoMsg(
        `${currentStatus.reason} Backup ke liye neeche 4-Digit Quick PIN zaroor set karein.`
      );
      onSaved('Device Quick Unlock enable ho gaya! 4-Digit Quick PIN bhi set karein.');
    }
  };

  const handleSaveQuickPin = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    const cleanPin = quickPin.replace(/\D/g, '');
    if (cleanPin.length !== 4) {
      setErrorMsg('Exact 4-digit numeric PIN darj karein (e.g. 2580).');
      return;
    }
    await storage.saveQuickPin(userId, cleanPin, deviceId);
    storage.setFingerprintEnabled(userId, true);
    setFingerprintEnabled(true);
    setHasExistingPin(true);
    setQuickPin('');

    const cleanEmail = userEmail.trim().toLowerCase();
    if (cleanEmail) {
      const shadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
      storage.syncBiometricAndSecurityCredentials(userId, shadowUid);
      const mappedUid = storage.findUidByEmail(cleanEmail);
      if (mappedUid) storage.syncBiometricAndSecurityCredentials(userId, mappedUid);
    }

    setInfoMsg('4-Digit Quick PIN is device ke sath securely bind ho gaya!');
    onSaved('4-Digit Quick PIN save ho gaya!');
  };

  const handleRemoveQuickPin = () => {
    storage.clearQuickPin(userId);
    setHasExistingPin(false);
    setQuickPin('');
    setInfoMsg('4-Digit Quick PIN remove kar diya gaya.');
  };

  const handleSavePassword = async () => {
    const trimmed = password.trim();
    if (trimmed.length < 4) {
      setErrorMsg('Password kam az kam 4 characters ka hona chahiye.');
      return;
    }
    if (trimmed !== confirmPassword.trim()) {
      setErrorMsg('Dono passwords match nahi kar rahe.');
      return;
    }
    await storage.saveSecurityPassword(userId, trimmed);
    const cleanEmail = userEmail.trim().toLowerCase();
    if (cleanEmail) {
      const shadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
      storage.syncBiometricAndSecurityCredentials(userId, shadowUid);
      const mappedUid = storage.findUidByEmail(cleanEmail);
      if (mappedUid) storage.syncBiometricAndSecurityCredentials(userId, mappedUid);
    }
    setHasExistingPassword(true);
    onSaved('App Login Password save ho gaya!');
    onClose();
  };

  const handleRemovePassword = () => {
    storage.clearSecurityPassword(userId);
    setHasExistingPassword(false);
    setPassword('');
    setConfirmPassword('');
    onSaved('App Login Password remove kar diya gaya.');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#334155]">
          <div className="flex items-center gap-2">
            <Lock className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-extrabold text-white">Security, Quick PIN &amp; Fingerprint</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div>
            <p className="text-xs font-bold text-emerald-400">Account: {userEmail}</p>
            <p className="text-xs text-slate-300 mt-1 leading-relaxed">
              Apna 4-Digit Quick PIN, Fingerprint/Passkey aur App Password set karein taake Android APK, Desktop EXE, aur Web par instant unlock ho sakein.
            </p>
          </div>

          {bioStatus && (
            <div
              className={`rounded-xl px-3 py-2.5 border text-[11px] flex items-start gap-2 ${
                bioStatus.available
                  ? 'bg-emerald-500/10 border-emerald-400/40 text-emerald-200'
                  : 'bg-amber-500/10 border-amber-400/40 text-amber-200'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{bioStatus.reason}</span>
            </div>
          )}

          {/* Quick Fingerprint / Passkey Toggle */}
          <div
            className={`rounded-xl bg-[#1E293B] border p-3.5 flex items-center justify-between ${
              fingerprintEnabled ? 'border-emerald-400' : 'border-[#334155]'
            }`}
          >
            <div className="flex items-center gap-3">
              <Fingerprint
                className={`w-7 h-7 ${fingerprintEnabled ? 'text-emerald-400' : 'text-amber-400'}`}
              />
              <div>
                <p className="text-sm font-bold text-white">Quick Fingerprint / Device Unlock</p>
                <p className="text-[11px] text-slate-400">
                  {isEnrollingBio
                    ? 'Registering device passkey...'
                    : bioStatus?.available
                      ? 'Hardware Passkey + Device Quick Unlock'
                      : 'Device-Bound Quick PIN / Fast Unlock mode'}
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              disabled={isEnrollingBio}
              checked={fingerprintEnabled}
              onChange={(e) => void handleToggleFingerprint(e.target.checked)}
              className="w-5 h-5 accent-emerald-400 cursor-pointer"
            />
          </div>

          {/* 4-Digit Quick PIN (Device Bound) */}
          <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-400" />
                <p className="text-xs font-extrabold text-white">
                  {hasExistingPin ? '4-Digit Quick PIN (Active)' : 'Set 4-Digit Quick PIN'}
                </p>
              </div>
              {hasExistingPin && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  Device Bound
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Android APK aur Windows EXE mein agar WebAuthn block ho to 4-Digit PIN se instant unlock karein.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={quickPin}
                onChange={(e) => {
                  setQuickPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setErrorMsg(null);
                }}
                placeholder="4-Digit PIN (e.g. 2580)"
                className="flex-1 h-10 px-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-amber-400 outline-none text-sm font-mono tracking-widest text-white"
              />
              <button
                type="button"
                onClick={() => void handleSaveQuickPin()}
                className="h-10 px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#020617] font-extrabold text-xs transition cursor-pointer shrink-0"
              >
                {hasExistingPin ? 'Update PIN' : 'Save PIN'}
              </button>
            </div>
            {hasExistingPin && (
              <button
                type="button"
                onClick={handleRemoveQuickPin}
                className="text-[11px] font-semibold text-red-400 hover:text-red-300 cursor-pointer"
              >
                Remove 4-Digit Quick PIN
              </button>
            )}
          </div>

          {infoMsg && (
            <p className="text-xs font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-400/40 rounded-xl p-2.5">
              {infoMsg}
            </p>
          )}

          {/* App Password Section */}
          <div className="space-y-3 pt-1">
            <p className="text-xs font-bold text-white">
              {hasExistingPassword ? 'Login Password Update Karein' : 'Naya Login Password Set Karein'}
            </p>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setErrorMsg(null);
                }}
                placeholder="Password (Min 4 characters)"
                className="w-full h-11 px-3.5 pr-10 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm text-white"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <input
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setErrorMsg(null);
              }}
              placeholder="Confirm Password"
              className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm text-white"
            />

            {errorMsg && <p className="text-xs font-semibold text-red-400">{errorMsg}</p>}

            <button
              type="button"
              onClick={() => void handleSavePassword()}
              className="w-full h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-extrabold text-sm transition cursor-pointer"
            >
              {hasExistingPassword ? 'Update Password' : 'Save Password'}
            </button>

            {hasExistingPassword && (
              <button
                type="button"
                onClick={handleRemovePassword}
                className="w-full h-10 rounded-xl border border-red-400/60 text-red-400 hover:bg-red-400/10 font-bold text-xs transition cursor-pointer"
              >
                Remove Password
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SecurityLockModal;
