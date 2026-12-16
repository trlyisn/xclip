import React from 'react';
import { KeyRound, ShieldAlert } from 'lucide-react';

interface RevokedScreenProps {
  onContinueToOnboarding: () => void;
}

export const RevokedScreen: React.FC<RevokedScreenProps> = ({ onContinueToOnboarding }) => {
  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center p-6">
      <div className="glass-modal w-full max-w-md rounded-3xl p-8 text-center">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/30 bg-rose-500/15 text-rose-300">
          <ShieldAlert className="h-7 w-7" strokeWidth={1.75} />
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-white">Device Access Revoked</h1>
        <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
          This browser was removed from your encrypted vault by another paired device. All local
          keys, cached clips, and decrypted images have been wiped from this browser.
        </p>
        <button
          type="button"
          onClick={onContinueToOnboarding}
          className="accent-btn mt-7 inline-flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-medium"
        >
          <KeyRound className="h-4 w-4" />
          Pair Again or Create Vault
        </button>
      </div>
    </div>
  );
};
