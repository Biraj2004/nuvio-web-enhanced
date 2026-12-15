"use client";

import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { usePathname } from "next/navigation";

export interface AuthInfo {
  session: Session | null;
  user: User | null;
  loading: boolean;
  isAuthenticated: boolean;
  /** True when the user chose "continue without account" (local guest). */
  isAnonymous: boolean;
  /** Friendly display name derived from the user metadata/email. */
  displayName: string;
}

function deriveDisplayName(user: User | null, isAnonymous: boolean): string {
  if (user) {
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const fullName = (meta.full_name || meta.name) as string | undefined;
    if (fullName && fullName.trim()) return fullName.trim();
    if (user.email) return user.email.split("@")[0];
    return "Account";
  }
  return isAnonymous ? "Guest" : "Sign In";
}

const INVALID_TOKEN_KEYWORDS = [
  "invalid token",
  "token is expired",
  "jwt expired",
  "invalid jwt",
  "jwt malformed",
  "invalid_grant",
  "invalid refresh token",
  "refresh_token_not_found",
  "user_not_found",
  "session_not_found",
  "user from sub claim in jwt does not exist",
  "claim in jwt does not exist",
  "bad_jwt",
  "unauthorized",
];

/**
 * Checks if an error object or HTTP response represents an invalid,
 * expired, malformed, or revoked authentication token.
 */
export function isInvalidTokenError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as Record<string, unknown>;
  const status = err.status || err.statusCode || err.code;
  const message = String(err.message || err.error_description || err.details || "").toLowerCase();
  const errCode = String(err.code || "").toLowerCase();

  // 401 Unauthorized or PostgREST 301 (JWT expired or invalid)
  if (status === 401 || errCode === "pgrst301" || status === "pgrst301" || status === "401") {
    return true;
  }

  return INVALID_TOKEN_KEYWORDS.some((kw) => message.includes(kw) || errCode.includes(kw));
}

function isMissingSessionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as Record<string, unknown>;
  const name = String(err.name || "").toLowerCase();
  const message = String(err.message || "").toLowerCase();
  return name === "authsessionmissingerror" || message.includes("auth session missing");
}

export function clearLocalAuthCache(includeCloudProgress = false) {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem("nuvio_is_authenticated_cache");
    localStorage.removeItem("nuvio_display_name_cache");
    localStorage.removeItem("nuvio_anon");
    if (includeCloudProgress) {
      localStorage.removeItem("nuvio_cloud_progress");
    }
  } catch {}
}

/**
 * Signs out only the current browser session so other devices (official Nuvio apps) stay signed in.
 */
export async function signOutLocal(options?: { clearCloudProgress?: boolean }) {
  clearLocalAuthCache(options?.clearCloudProgress);
  await supabase.auth.signOut({ scope: "local" });
}

let isLoggingOut = false;
let sessionRecoveryPromise: Promise<Session | null> | null = null;

/**
 * Performs auto logout for this browser only by clearing local auth caches
 * and signing out with local scope (preserving sessions on other devices).
 */
export async function performAutoLogout() {
  if (isLoggingOut) return;
  isLoggingOut = true;
  try {
    try {
      await signOutLocal({ clearCloudProgress: true });
    } catch {}
    if (typeof window !== "undefined") {
      window.location.replace("/login");
    }
  } finally {
    isLoggingOut = false;
  }
}

async function tryRecoverSession(): Promise<{ session: Session | null; invalid: boolean }> {
  if (!sessionRecoveryPromise) {
    sessionRecoveryPromise = (async () => {
      const { data, error } = await supabase.auth.refreshSession();
      if (error) {
        if (isInvalidTokenError(error) || isMissingSessionError(error)) {
          return null;
        }
        throw error;
      }
      return data.session ?? null;
    })().finally(() => {
      sessionRecoveryPromise = null;
    });
  }

  try {
    const refreshed = await sessionRecoveryPromise;
    return { session: refreshed, invalid: !refreshed };
  } catch {
    // Transient network/server error — keep the local session intact.
    return { session: null, invalid: false };
  }
}

/**
 * Checks if the error indicates an invalid token. Attempts a single coalesced
 * session refresh first and logs out this browser only if the refresh token is invalid.
 */
export function handleInvalidTokenError(error: unknown): boolean {
  if (!isInvalidTokenError(error)) return false;

  void (async () => {
    const { data } = await supabase.auth.getSession();
    if (!data?.session) {
      if (typeof window !== "undefined") {
        try {
          if (localStorage.getItem("nuvio_is_authenticated_cache") === "true") {
            await performAutoLogout();
          }
        } catch {}
      }
      return;
    }

    const { invalid } = await tryRecoverSession();
    if (invalid) {
      await performAutoLogout();
    }
  })();

  return true;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(onTimeout()), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function verifyOrRefreshSession(currentSession: Session): Promise<{
  session: Session | null;
  user: User | null;
  shouldLogout: boolean;
}> {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userData?.user) {
    return { session: currentSession, user: userData.user, shouldLogout: false };
  }

  if (userError && !isInvalidTokenError(userError) && !isMissingSessionError(userError)) {
    // Transient offline/5xx error: keep current session rather than signing the user out.
    return { session: currentSession, user: currentSession.user, shouldLogout: false };
  }

  const { session: refreshed, invalid } = await tryRecoverSession();
  if (refreshed) {
    return { session: refreshed, user: refreshed.user, shouldLogout: false };
  }

  return {
    session: invalid ? null : currentSession,
    user: invalid ? null : currentSession.user,
    shouldLogout: invalid,
  };
}

const AuthContext = createContext<AuthInfo | null>(null);

function subscribeAuthStorage(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

function getAnonSnapshot(): boolean {
  try {
    return !!localStorage.getItem("nuvio_anon");
  } catch {
    return false;
  }
}

function getCachedNameSnapshot(): string {
  try {
    return localStorage.getItem("nuvio_display_name_cache") || "Sign In";
  } catch {
    return "Sign In";
  }
}

function getCachedAuthSnapshot(): boolean {
  try {
    return localStorage.getItem("nuvio_is_authenticated_cache") === "true";
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  usePathname();
  const isAnonymous = useSyncExternalStore(subscribeAuthStorage, getAnonSnapshot, () => false);
  const storedName = useSyncExternalStore(subscribeAuthStorage, getCachedNameSnapshot, () => "Sign In");
  const storedAuth = useSyncExternalStore(subscribeAuthStorage, getCachedAuthSnapshot, () => false);
  const [liveName, setLiveName] = useState<string | null>(null);
  const [liveAuth, setLiveAuth] = useState<boolean | null>(null);
  const cachedName = liveName ?? storedName;
  const cachedAuth = liveAuth ?? storedAuth;

  useEffect(() => {
    let mounted = true;

    const clearSignedOutUi = () => {
      setSession(null);
      setLiveName(isAnonymous ? "Guest" : "Sign In");
      setLiveAuth(false);
      try {
        localStorage.removeItem("nuvio_is_authenticated_cache");
        localStorage.removeItem("nuvio_display_name_cache");
      } catch {}
    };

    const applyVerifiedSession = async (candidate: Session) => {
      const result = await verifyOrRefreshSession(candidate);
      if (!mounted) return;
      if (result.shouldLogout) {
        await performAutoLogout();
        return;
      }
      if (!result.session) return;

      setSession(result.session);
      const name = deriveDisplayName(result.user ?? result.session.user, false);
      setLiveName(name);
      setLiveAuth(true);
      try {
        localStorage.setItem("nuvio_is_authenticated_cache", "true");
        localStorage.setItem("nuvio_display_name_cache", name);
      } catch {}
    };

    const initSession = async () => {
      try {
        const { data, error } = await withTimeout(
          supabase.auth.getSession(),
          4000,
          () => ({ data: { session: null }, error: null }),
        );
        if (!mounted) return;

        if (error && isInvalidTokenError(error)) {
          await performAutoLogout();
          return;
        }

        if (data?.session) {
          // Unlock UI immediately from the local session while verifying/refreshing with Supabase in the background.
          setSession(data.session);
          const name = deriveDisplayName(data.session.user, false);
          setLiveName(name);
          setLiveAuth(true);
          try {
            localStorage.setItem("nuvio_is_authenticated_cache", "true");
            localStorage.setItem("nuvio_display_name_cache", name);
          } catch {}
          setLoading(false);
          void applyVerifiedSession(data.session);
          return;
        } else {
          clearSignedOutUi();
        }
      } catch (err) {
        if (isInvalidTokenError(err)) {
          await performAutoLogout();
          return;
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    initSession();

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      if (!mounted) return;

      if (event === "SIGNED_OUT") {
        clearSignedOutUi();
        setLoading(false);
        return;
      }

      if (newSession) {
        await applyVerifiedSession(newSession);
        if (mounted) setLoading(false);
      } else {
        clearSignedOutUi();
        setLoading(false);
      }
    });

    const handleInvalidTokenEvent = () => {
      void performAutoLogout();
    };

    if (typeof window !== "undefined") {
      window.addEventListener("nuvio:invalid-token", handleInvalidTokenEvent);
    }

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
      if (typeof window !== "undefined") {
        window.removeEventListener("nuvio:invalid-token", handleInvalidTokenEvent);
      }
    };
  }, [isAnonymous]);

  const user = session?.user ?? null;
  const value = {
    session,
    user,
    loading,
    isAuthenticated: !!session || cachedAuth,
    isAnonymous,
    displayName: session ? deriveDisplayName(user, isAnonymous) : cachedName,
  };

  return React.createElement(AuthContext.Provider, { value }, children);
}

export function useAuth(): AuthInfo {
  const ctx = useContext(AuthContext);
  if (ctx) return ctx;

  // eslint-disable-next-line react-hooks/rules-of-hooks
  const [session, setSession] = useState<Session | null>(null);
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const [loading, setLoading] = useState(true);
  // eslint-disable-next-line react-hooks/rules-of-hooks
  usePathname();
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const isAnonymous = useSyncExternalStore(subscribeAuthStorage, getAnonSnapshot, () => false);
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const storedName = useSyncExternalStore(subscribeAuthStorage, getCachedNameSnapshot, () => "Sign In");
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const storedAuth = useSyncExternalStore(subscribeAuthStorage, getCachedAuthSnapshot, () => false);
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const [liveName, setLiveName] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const [liveAuth, setLiveAuth] = useState<boolean | null>(null);
  const cachedName = liveName ?? storedName;
  const cachedAuth = liveAuth ?? storedAuth;

  // eslint-disable-next-line react-hooks/rules-of-hooks
  useEffect(() => {
    let mounted = true;

    const applyFallbackSession = async (candidate: Session) => {
      const result = await verifyOrRefreshSession(candidate);
      if (!mounted) return;
      if (result.shouldLogout) {
        await performAutoLogout();
        return;
      }
      if (!result.session) return;

      setSession(result.session);
      const name = deriveDisplayName(result.user ?? result.session.user, false);
      setLiveName(name);
      setLiveAuth(true);
    };

    const initFallback = async () => {
      try {
        const { data, error } = await withTimeout(
          supabase.auth.getSession(),
          4000,
          () => ({ data: { session: null }, error: null }),
        );
        if (!mounted) return;

        if (error && isInvalidTokenError(error)) {
          await performAutoLogout();
          return;
        }

        if (data?.session) {
          setSession(data.session);
          setLiveName(deriveDisplayName(data.session.user, false));
          setLiveAuth(true);
          setLoading(false);
          void applyFallbackSession(data.session);
          return;
        } else {
          setSession(null);
          setLiveName(isAnonymous ? "Guest" : "Sign In");
          setLiveAuth(false);
        }
      } catch (err) {
        if (isInvalidTokenError(err)) {
          await performAutoLogout();
          return;
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    initFallback();

    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
      if (!mounted) return;
      if (newSession) {
        await applyFallbackSession(newSession);
        if (mounted) setLoading(false);
      } else {
        setSession(null);
        setLoading(false);
        setLiveName(isAnonymous ? "Guest" : "Sign In");
        setLiveAuth(false);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [isAnonymous]);

  const user = session?.user ?? null;
  return {
    session,
    user,
    loading,
    isAuthenticated: !!session || cachedAuth,
    isAnonymous,
    displayName: session ? deriveDisplayName(user, isAnonymous) : cachedName,
  };
}
