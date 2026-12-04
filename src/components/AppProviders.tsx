"use client";

import React, { useEffect } from "react";
import { AuthProvider, useAuth } from "@/lib/useAuth";
import { ProfilesProvider, useProfiles } from "@/lib/useProfiles";
import { usePathname } from "next/navigation";
import { liveQuery } from "dexie";
import { db } from "@/lib/db";
import { getLibraryScope, observeLibrarySnapshot, pullLibraryItems, setLibraryOwner } from "@/lib/library";
import { observeWatchedSnapshot, syncWatchedHistory } from "@/lib/watchedHistory";
import { hasPendingProgressRemoval, syncWatchProgressFromCloud } from "@/lib/watchProgress";

function LibrarySync() {
  const { user, loading } = useAuth();
  const { activeProfileId } = useProfiles();
  const pathname = usePathname();
  const userId = user?.id ?? null;

  useEffect(() => {
    if (loading) return;
    setLibraryOwner(userId);
    const scope = getLibraryScope();
    if (!scope || !db) return;
    const { librarySnapshots, watchedSnapshots } = db;
    const subscription = liveQuery(() => librarySnapshots.get(scope)).subscribe({
      next: (snapshot) => observeLibrarySnapshot(snapshot, scope),
      error: () => observeLibrarySnapshot({
        scope, base: [], local: [], pending: [], categories: {}, failed: true,
      }, scope),
    });
    const watched = liveQuery(() => watchedSnapshots.get(scope)).subscribe({
      next: (snapshot) => observeWatchedSnapshot(snapshot, scope),
      error: () => observeWatchedSnapshot({
        scope, base: [], pending: [], failed: true,
      }, scope),
    });
    const refresh = () => {
      if (!document.hidden && getLibraryScope() === scope) {
        void pullLibraryItems().catch(() => { /* persistent storage is unavailable */ });
        void syncWatchedHistory().catch(() => { /* persistent storage is unavailable */ });
        if (hasPendingProgressRemoval(scope)) void syncWatchProgressFromCloud();
      }
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    const interval = window.setInterval(() => {
      if (pathname !== "/player") refresh();
      else if (!document.hidden && getLibraryScope() === scope) void syncWatchedHistory().catch(() => undefined);
    }, 30_000);
    return () => {
      subscription.unsubscribe();
      watched.unsubscribe();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(interval);
    };
  }, [activeProfileId, loading, pathname, userId]);

  return null;
}

export default function AppProviders({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target instanceof HTMLButtonElement &&
        event.target.matches(".nuvio-press:not(:disabled)")) event.target.dataset.keyPressed = "true";
    };
    const release = (event: Event) => {
      if (event.target instanceof HTMLElement) delete event.target.dataset.keyPressed;
    };
    document.addEventListener("keydown", press);
    document.addEventListener("keyup", release);
    document.addEventListener("focusout", release);
    return () => {
      document.removeEventListener("keydown", press);
      document.removeEventListener("keyup", release);
      document.removeEventListener("focusout", release);
    };
  }, []);

  return (
    <AuthProvider>
      <ProfilesProvider>
        <LibrarySync />
        {children}
      </ProfilesProvider>
    </AuthProvider>
  );
}
