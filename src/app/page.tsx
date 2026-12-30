"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth, signOutLocal } from "@/lib/useAuth";
import Toast from "@/components/Toast";
import NuvioIcon from "@/components/NuvioIcon";
import SignOutConfirmModal from "@/components/SignOutConfirmModal";
import { corsSetupPath } from "@/lib/extensionCatalog";

function keepRedirectToastVisible() { /* navigation removes the toast */ }

export default function Home() {
  const router = useRouter();
  const { isAuthenticated, loading, displayName } = useAuth();
  const [showToast, setShowToast] = React.useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);

  React.useEffect(() => {
    router.prefetch("/dashboard");
  }, [router]);

  React.useEffect(() => {
    if (showToast) {
      const timer = setTimeout(() => {
        try { localStorage.setItem("nuvio_anon", "1"); } catch { /* ignore */ }
        router.push("/dashboard");
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [showToast, router]);

  const handleLaunchDashboard = () => {
    if (showToast) return;
    if (isAuthenticated) {
      router.push("/dashboard");
    } else {
      setShowToast(true);
    }
  };

  const handleSignOutConfirm = async () => {
    setSigningOut(true);
    try {
      await signOutLocal();
      setShowSignOutConfirm(false);
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div
      className="min-h-svh flex flex-col"
      style={{ background: "linear-gradient(135deg, #0d0d0d 0%, #1a0a1a 50%, #0a0d1a 100%)" }}
    >
      {/* Top bar */}
      <header className="flex items-center justify-between px-6 sm:px-10 py-5">
        <div className="flex items-center gap-2.5">
          <NuvioIcon
            size={30}
            withBackground
            className="shrink-0 rounded-[7px] drop-shadow-[0_6px_16px_rgba(0,0,0,0.55)]"
          />
          <span className="nuvio-wordmark text-2xl font-black tracking-tight text-white">
            Nuvio
          </span>
        </div>
        <div className="flex items-center gap-3">
          {!loading && isAuthenticated ? (
            <>
              <span className="hidden sm:inline text-sm text-[#aaa]">
                Signed in as <span className="text-white font-semibold">{displayName}</span>
              </span>
              <button
                onClick={() => setShowSignOutConfirm(true)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Logout
              </button>
            </>
          ) : !loading ? (
            <>
              <Link
                href="/login"
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-semibold transition-colors"
              >
                Login
              </Link>
              <Link
                href="/login?mode=signup"
                className="px-4 py-2 rounded-xl bg-white hover:bg-gray-100 text-black text-sm font-bold transition-colors"
              >
                Sign Up
              </Link>
            </>
          ) : null}
        </div>
      </header>

      {/* Hero */}
      <main className="flex-1 flex flex-col items-center justify-center text-center px-6">
        <h1 className="text-5xl sm:text-7xl font-black tracking-tight text-white mb-4">
          Stream anything.
          <br />
          <span className="bg-linear-to-r from-orange-400 to-pink-500 bg-clip-text text-transparent">
            Everywhere.
          </span>
        </h1>
        <p className="text-[#999] text-base sm:text-lg max-w-xl mb-10">
          Browse catalogs, manage add-ons, and watch in your browser. Set up CORS Unlocker on desktop Chrome, Edge, or Brave for direct playback on supported streams.
        </p>

        <div className="flex flex-col sm:flex-row items-center gap-3">
          <button
            onClick={handleLaunchDashboard}
            disabled={loading || showToast}
            aria-busy={loading || showToast}
            className="nuvio-press px-8 py-3.5 rounded-xl bg-white hover:bg-gray-100 text-black font-bold text-base transition-all shadow-lg cursor-pointer disabled:cursor-wait"
          >
            <span>{loading ? "Checking sign-in…" : isAuthenticated ? "Launch Dashboard" : "Launch as Guest"}</span>
          </button>
          {!loading && !isAuthenticated && (
            <Link
              href="/login"
              className="px-8 py-3.5 rounded-xl bg-transparent border border-white/20 hover:border-white/40 hover:bg-white/5 text-white font-semibold text-base transition-all"
            >
              Login / Sign Up
            </Link>
          )}
        </div>

        <p className="text-[#555] text-xs mt-8 max-w-md">
          Browsing is open to everyone. Sign in to play, manage settings, and sync your library across devices.
        </p>
        <Link href={corsSetupPath} className="mt-2 inline-flex min-h-11 items-center rounded-lg text-sm font-medium text-(--nuvio-focus) underline underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-(--nuvio-focus)">
          Set up CORS Unlocker
        </Link>
      </main>

      <footer className="mx-auto max-w-2xl px-6 py-6 text-center text-xs leading-relaxed text-[#666] space-y-2">
        <p className="text-[#888]">
          Client interface only — Nuvio Web Enhanced provides no add-ons, streams, or media files. Metadata &amp; artwork come strictly from public sources and external add-ons you connect.
        </p>
        <p className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[#777]">
          <span className="text-[#555]">Hosted Suite:</span>
          <a href="https://uni-metadata-sync.newkid.workers.dev/" target="_blank" rel="noopener noreferrer" className="hover:text-white hover:underline">UnifiedMeta ↗</a>
          <span aria-hidden="true">·</span>
          <a href="https://dupur-matinee.newkid.workers.dev/" target="_blank" rel="noopener noreferrer" className="hover:text-white hover:underline">Dupur Matinee ↗</a>
          <span aria-hidden="true">·</span>
          <a href="https://torbox-library-sync-addon.vercel.app/" target="_blank" rel="noopener noreferrer" className="hover:text-white hover:underline">Torbox Library Sync ↗</a>
        </p>
        <p className="text-[#555]">
          Maintained by <a href="https://iambiraj.vercel.app" target="_blank" rel="noopener noreferrer" className="text-[#888] hover:text-white hover:underline">Biraj Sarkar</a> · Powered by Nuvio · Tapframe &amp; friends
        </p>
      </footer>

      {showToast && (
        <Toast
          message="Entering Guest Mode. Redirecting..."
          duration={1500}
          onClose={keepRedirectToastVisible}
        />
      )}

      {/* Two-step Sign Out Confirmation Modal */}
      <SignOutConfirmModal
        isOpen={showSignOutConfirm}
        onClose={() => setShowSignOutConfirm(false)}
        onConfirm={handleSignOutConfirm}
        userDisplayName={displayName}
        signingOut={signingOut}
      />
    </div>
  );
}
