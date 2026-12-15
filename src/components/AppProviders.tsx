"use client";

import React, { useEffect, useRef } from "react";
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

function RouteFaviconSync() {
  const pathname = usePathname();
  const previousPath = useRef<string | null>(null);
  const routeIcon = useRef<HTMLLinkElement | null>(null);

  useEffect(() => {
    if (previousPath.current === null) {
      previousPath.current = pathname;
      return;
    }
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;

    const head = document.head;
    if (!head) return;

    let link = routeIcon.current;
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      link.type = "image/png";
      link.sizes = "512x512";
      link.href = "/icon-512.png";
      link.dataset.nuvioRouteIcon = "true";
      routeIcon.current = link;
    } else if (link.isConnected) {
      link.remove();
    }

    // Re-attach on the next frame while SSR icons stay mounted so Chromium/Brave
    // re-associates the favicon with the new pushState route without flickering.
    const raf = window.requestAnimationFrame(() => {
      if (!link.isConnected) head.appendChild(link);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (!link.isConnected) head.appendChild(link);
    };
  }, [pathname]);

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
        <RouteFaviconSync />
        {children}
      </ProfilesProvider>
    </AuthProvider>
  );
}
