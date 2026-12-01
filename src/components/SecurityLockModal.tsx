import React, { useState } from 'react';
import { Eye, EyeOff, Fingerprint, Lock, X } from 'lucide-react';
import * as storage from '../utils/storage';

interface SecurityLockModalProps {
  userId: string;
  userEmail: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export const SecurityLockModal: React.FC<SecurityLockModalProps> = ({
  userId,
  userEmail,
  onClose,
  onSaved,
}) => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [hasExistingPassword, setHasExistingPassword] = useState(() =>
    storage.hasSecurityPassword(userId)
  );
  const [fingerprintEnabled, setFingerprintEnabled] = useState(() =>
    storage.isFingerprintEnabled(userId)
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleToggleFingerprint = (enable: boolean) => {
    setErrorMsg(null);
    setFingerprintEnabled(enable);
    storage.setFingerprintEnabled(userId, enable);
    if (enable) {
      onSaved('Quick Fingerprint / Biometric unlock enable ho gaya!');
    }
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
            <h3 className="text-base font-extrabold text-white">Password &amp; Fingerprint Set</h3>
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
              Apna App Login Password aur Fingerprint quick-unlock set karein taake agli baar bina wait kiye instant login ho sakein.
            </p>
          </div>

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
                <p className="text-sm font-bold text-white">Quick Fingerprint / Passkey Unlock</p>
                <p className="text-[11px] text-slate-400">
                  Browser session par fast unlock enabled rakhein
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={fingerprintEnabled}
              onChange={(e) => handleToggleFingerprint(e.target.checked)}
              className="w-5 h-5 accent-emerald-400 cursor-pointer"
            />
          </div>

          <div className="space-y-3">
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

