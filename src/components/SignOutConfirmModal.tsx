"use client";

import { LogOut } from "lucide-react";
import ConfirmActionModal from "./ConfirmActionModal";

interface SignOutConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  userDisplayName?: string | null;
  signingOut?: boolean;
}

export default function SignOutConfirmModal({
  isOpen, onClose, onConfirm, userDisplayName, signingOut,
}: SignOutConfirmModalProps) {
  return (
    <ConfirmActionModal
      isOpen={isOpen}
      onClose={onClose}
      onConfirm={onConfirm}
      title="Sign Out?"
      description="Are you sure you want to sign out? Your cloud library, addons, and profile settings will remain safely synced to your account."
      icon={<LogOut className="size-6" />}
      confirmLabel="Sign Out"
      pendingLabel="Signing out…"
      pending={signingOut}
    >
      {userDisplayName && (
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-white/5 bg-white/5 px-2.5 py-1 text-[11px] text-[#aaa]">
          <span className="size-1.5 rounded-full bg-emerald-400" />
          <span>Signed in as <strong className="text-white">{userDisplayName}</strong></span>
        </div>
      )}
    </ConfirmActionModal>
  );
}
