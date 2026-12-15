"use client";

import React, { createContext, useContext, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  NuvioProfile,
  getActiveProfileId,
  setActiveProfileId as persistActiveProfileId,
  pullProfiles,
  DEFAULT_FALLBACK_PROFILES,
  ACTIVE_PROFILE_KEY,
} from "./profiles";
import { supabase } from "./supabase";

export interface ProfilesState {
  profiles: NuvioProfile[];
  activeProfileId: number;
  activeProfile: NuvioProfile | null;
  loading: boolean;
  refresh: () => Promise<void>;
  switchProfile: (index: number) => void;
}

const ProfilesContext = createContext<ProfilesState | null>(null);

const PROFILES_CACHE_EVENT = "nuvio:profiles-cache-updated";
let cachedProfilesRaw: string | null = null;
let cachedProfilesParsed: NuvioProfile[] | null = null;

function subscribeProfilesStorage(onStoreChange: () => void) {
  window.addEventListener("nuvio:profile-changed", onStoreChange);
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(PROFILES_CACHE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("nuvio:profile-changed", onStoreChange);
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(PROFILES_CACHE_EVENT, onStoreChange);
  };
}

function getCachedProfilesSnapshot(): NuvioProfile[] | null {
  try {
    const raw = localStorage.getItem("nuvio_profiles_cache");
    if (raw === cachedProfilesRaw) return cachedProfilesParsed;
    cachedProfilesRaw = raw;
    if (!raw) {
      cachedProfilesParsed = null;
      return null;
    }
    const parsed = JSON.parse(raw);
    cachedProfilesParsed = Array.isArray(parsed) && parsed.length > 0 ? (parsed as NuvioProfile[]) : null;
    return cachedProfilesParsed;
  } catch {
    return null;
  }
}

export function ProfilesProvider({ children }: { children: React.ReactNode }) {
  const [liveProfiles, setLiveProfiles] = useState<NuvioProfile[] | null>(null);
  const cachedProfiles = useSyncExternalStore(subscribeProfilesStorage, getCachedProfilesSnapshot, () => null);
  const [selectedProfileId, setSelectedProfileId] = useState<number | null>(null);
  const storedProfileId = useSyncExternalStore(subscribeProfilesStorage, getActiveProfileId, () => 1);
  const activeProfileId = selectedProfileId ?? storedProfileId;
  const profiles = liveProfiles ?? cachedProfiles ?? DEFAULT_FALLBACK_PROFILES;
  const [rawLoading, setRawLoading] = useState(true);
  const loading = rawLoading && !cachedProfiles;
  const requestVersion = useRef(0);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    const list = await pullProfiles();
    if (version !== requestVersion.current) return;
    if (list && list.length > 0) {
      setLiveProfiles(list);
      if (!list.some((profile) => profile.profile_index === getActiveProfileId())) {
        persistActiveProfileId(list[0].profile_index);
        setSelectedProfileId(list[0].profile_index);
      }
      try {
        localStorage.setItem("nuvio_profiles_cache", JSON.stringify(list));
        window.dispatchEvent(new Event(PROFILES_CACHE_EVENT));
      } catch {}
    } else {
      // Retain existing cached profiles if network/auth hasn't finished hydrating
      const cached = getCachedProfilesSnapshot();
      if (cached) setLiveProfiles(cached);
    }
    setRawLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void refresh();
    });

    const onChange = (event: Event) => {
      if (event instanceof StorageEvent && event.key !== null &&
        event.key !== ACTIVE_PROFILE_KEY && event.key !== "nuvio_profiles_cache") return;
      setSelectedProfileId(getActiveProfileId());
      const cached = getCachedProfilesSnapshot();
      if (cached) setLiveProfiles(cached);
    };
    window.addEventListener("nuvio:profile-changed", onChange);
    window.addEventListener("storage", onChange);

    let currentAccount: string | null | undefined;
    let accountRefresh: number | undefined;
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const account = session?.user.id ?? null;
      if (event === "INITIAL_SESSION") {
        if (currentAccount === undefined) currentAccount = account;
      } else if (account && account !== currentAccount) {
        currentAccount = account;
        window.clearTimeout(accountRefresh);
        accountRefresh = window.setTimeout(() => { void refresh(); }, 0);
      } else if (event === "SIGNED_OUT") {
        currentAccount = null;
        requestVersion.current++;
        window.clearTimeout(accountRefresh);
        setRawLoading(false);
        setLiveProfiles([]);
        try {
          localStorage.removeItem("nuvio_profiles_cache");
          window.dispatchEvent(new Event(PROFILES_CACHE_EVENT));
        } catch {}
      }
    });

    const versionRef = requestVersion;
    return () => {
      active = false;
      versionRef.current++;
      window.clearTimeout(accountRefresh);
      window.removeEventListener("nuvio:profile-changed", onChange);
      window.removeEventListener("storage", onChange);
      sub.subscription.unsubscribe();
    };
  }, [refresh]);

  const switchProfile = useCallback((index: number) => {
    persistActiveProfileId(index);
    setSelectedProfileId(index);
  }, []);

  const activeProfile = profiles.find((p) => p.profile_index === activeProfileId) || profiles[0] || null;
  const value = { profiles, activeProfileId, activeProfile, loading, refresh, switchProfile };

  return React.createElement(ProfilesContext.Provider, { value }, children);
}

/**
 * Reactive profile state. Pulls profiles from Supabase and tracks the active
 * profile index (persisted in localStorage). Switching a profile broadcasts a
 * `nuvio:profile-changed` event so other parts of the app can re-pull
 * profile-scoped data (addons, plugins, collections, watch progress).
 */
export function useProfiles(): ProfilesState {
  const ctx = useContext(ProfilesContext);
  if (ctx) return ctx;

  // Fallback to local state if hook is used outside provider
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const [profiles, setProfiles] = useState<NuvioProfile[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem("nuvio_profiles_cache");
        if (cached) return JSON.parse(cached);
      } catch {}
    }
    return [];
  });
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const [activeProfileId, setActiveProfileId] = useState<number>(() => {
    if (typeof window !== "undefined") {
      return getActiveProfileId();
    }
    return 1;
  });
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const [rawLoading, setRawLoading] = useState(true);
  const loading = rawLoading && profiles.length === 0;

  // eslint-disable-next-line react-hooks/rules-of-hooks
  const refresh = useCallback(async () => {
    const list = await pullProfiles();
    if (list && list.length > 0) {
      setProfiles(list);
      try {
        localStorage.setItem("nuvio_profiles_cache", JSON.stringify(list));
      } catch {}
    } else {
      const cached = getCachedProfilesSnapshot();
      if (cached) setProfiles(cached);
    }
    setRawLoading(false);
  }, []);

  // eslint-disable-next-line react-hooks/rules-of-hooks
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void refresh();
    });

    const onChange = () => {
      setActiveProfileId(getActiveProfileId());
      try {
        const cached = localStorage.getItem("nuvio_profiles_cache");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) setProfiles(parsed);
        }
      } catch {}
    };
    window.addEventListener("nuvio:profile-changed", onChange);
    window.addEventListener("storage", onChange);

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        refresh();
      } else if (event === "SIGNED_OUT") {
        setProfiles([]);
        try {
          localStorage.removeItem("nuvio_profiles_cache");
        } catch {}
      }
    });

    return () => {
      active = false;
      window.removeEventListener("nuvio:profile-changed", onChange);
      window.removeEventListener("storage", onChange);
      sub.subscription.unsubscribe();
    };
  }, [refresh]);

  // eslint-disable-next-line react-hooks/rules-of-hooks
  const switchProfile = useCallback((index: number) => {
    persistActiveProfileId(index);
    setActiveProfileId(index);
  }, []);

  const activeProfile = profiles.find((p) => p.profile_index === activeProfileId) || profiles[0] || null;

  return { profiles, activeProfileId, activeProfile, loading, refresh, switchProfile };
}
