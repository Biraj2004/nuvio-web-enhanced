"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { completeTraktAuth } from "@/lib/trakt";
import { useAuth } from "@/lib/useAuth";

function TraktCallbackInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { loading } = useAuth();
  const [status, setStatus] = useState<"working" | "ok" | "error">("working");
  const attemptedCode = useRef<string | null>(null);
  const code = params.get("code");
  const state = params.get("state");
  const error = params.get("error");
  const invalidCallback = !loading && Boolean(error || !code);
  const effectiveStatus = invalidCallback ? "error" : status;

  useEffect(() => {
    if (loading || error || !code) return;
    if (attemptedCode.current === code) return;
    attemptedCode.current = code;
    completeTraktAuth(code, state).then((ok) => {
      setStatus(ok ? "ok" : "error");
      if (ok) setTimeout(() => router.replace("/settings"), 1200);
    });
  }, [loading, code, state, error, router]);

  return (
    <div className="min-h-dvh bg-[#0d0d0d] flex flex-col items-center justify-center gap-4 text-center px-6">
      {effectiveStatus === "working" && (
        <>
          <div className="w-10 h-10 border-4 border-white/20 border-t-white rounded-full animate-spin" />
          <p className="text-white font-semibold">Connecting your Trakt account…</p>
        </>
      )}
      {effectiveStatus === "ok" && (
        <>
          <p className="text-2xl">✅</p>
          <p className="text-white font-semibold">Trakt connected. Redirecting…</p>
        </>
      )}
      {effectiveStatus === "error" && (
        <>
          <p className="text-2xl">⚠️</p>
          <p className="text-white font-semibold">Could not connect Trakt.</p>
          <button
            onClick={() => router.replace("/settings")}
            className="mt-2 px-5 py-2.5 rounded-xl bg-white text-black font-semibold text-sm"
          >
            Back to Settings
          </button>
        </>
      )}
    </div>
  );
}

export default function TraktCallbackPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#0d0d0d]" />}>
      <TraktCallbackInner />
    </Suspense>
  );
}
