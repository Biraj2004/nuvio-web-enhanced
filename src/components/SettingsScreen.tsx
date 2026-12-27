"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signOutLocal } from "@/lib/useAuth";
import Sidebar from "./Sidebar";
import ExternalLink from "./ExternalLink";
import { ArrowUpRight } from "lucide-react";
import { config } from "@/lib/config";
import { useAuth } from "@/lib/useAuth";
import { useProfiles } from "@/lib/useProfiles";
import ProfileAvatar from "./ProfileAvatar";
import AddonsSection from "./settings/AddonsSection";
import PluginsSection from "./settings/PluginsSection";
import ProfilesSection from "./settings/ProfilesSection";
import CollectionsSection from "./settings/CollectionsSection";
import IntegrationsSection from "./settings/IntegrationsSection";
import PlaybackSection from "./settings/PlaybackSection";
import AdvancedSection from "./settings/AdvancedSection";
import SignOutConfirmModal from "./SignOutConfirmModal";

const CATEGORIES = [
  { id: "account", label: "Account" },
  { id: "profiles", label: "Profiles" },
  { id: "addons", label: "Addons" },
  { id: "plugins", label: "Plugins" },
  { id: "collections", label: "Collections" },
  { id: "integrations", label: "Integrations" },
  { id: "playback", label: "Playback" },
  { id: "advanced", label: "Advanced" },
] as const;

type SettingsCategory = (typeof CATEGORIES)[number]["id"];

const SETTINGS_SECTION_EVENT = "nuvio:settings-section";
const footerLink = "inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-(--nuvio-text-muted) transition-colors hover:bg-white/5 hover:text-white";

function subscribeSettingsCategory(onStoreChange: () => void) {
  window.addEventListener(SETTINGS_SECTION_EVENT, onStoreChange);
  return () => window.removeEventListener(SETTINGS_SECTION_EVENT, onStoreChange);
}

function getSettingsCategorySnapshot(): SettingsCategory {
  try {
    const saved = sessionStorage.getItem("nuvio.settings_section");
    const category = CATEGORIES.find(({ id }) => id === saved);
    if (category) return category.id;
  } catch { /* Settings can still be used without tab storage. */ }
  return "profiles";
}

export default function SettingsScreen() {
  const router = useRouter();
  const requestedSection = useSearchParams().get("section");
  const { displayName, user } = useAuth();
  const { activeProfile, activeProfileId } = useProfiles();
  const scope = `${user?.id ?? "guest"}:${activeProfileId}`;
  const savedSection = useSyncExternalStore<SettingsCategory>(
    subscribeSettingsCategory,
    getSettingsCategorySnapshot,
    () => "profiles"
  );
  const linkedCategory = CATEGORIES.find(({ id }) => id === requestedSection);
  const active = linkedCategory?.id ?? savedSection;
  const details = useRef<HTMLElement>(null);
  const categoryNav = useRef<HTMLElement>(null);
  const activeLabel = CATEGORIES.find((category) => category.id === active)?.label;
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (details.current) details.current.scrollTop = 0;
    const nav = categoryNav.current;
    if (!nav) return;
    const revealActiveSection = () => {
      const selected = nav.querySelector('button[aria-pressed="true"]');
      if (!selected || nav.scrollWidth <= nav.clientWidth) return;
      const bounds = nav.getBoundingClientRect();
      const button = selected.getBoundingClientRect();
      if (button.left < bounds.left) nav.scrollLeft += button.left - bounds.left - 4;
      else if (button.right > bounds.right) nav.scrollLeft += button.right - bounds.right + 4;
    };
    revealActiveSection();
    const observer = new ResizeObserver(revealActiveSection);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [active]);

  const selectCategory = (category: SettingsCategory) => {
    try {
      sessionStorage.setItem("nuvio.settings_section", category);
      window.dispatchEvent(new Event(SETTINGS_SECTION_EVENT));
    } catch {}
    if (linkedCategory) {
      const url = new URL(window.location.href);
      url.searchParams.set("section", category);
      window.history.replaceState(null, "", url);
    }
  };

  const handleSignOutConfirm = async () => {
    setSigningOut(true);
    try {
      await signOutLocal();
      setShowSignOutConfirm(false);
      router.push("/");
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-[#111111]">
      <Sidebar />

      <main className="nuvio-shell-content nuvio-settings-layout flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden">
        {/* Category sidebar */}
        <div className="nuvio-settings-sections shrink-0 border-b border-white/5 px-4 pt-4">
          <h1 className="nuvio-settings-title mb-2 px-2 text-2xl font-bold text-white">Settings</h1>
          <nav ref={categoryNav} aria-label="Settings sections" className="nuvio-settings-nav -mx-1 flex gap-1 overflow-x-auto px-1 pb-2 scrollbar-thin [scrollbar-color:#595959_transparent]">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => selectCategory(cat.id)}
                aria-pressed={active === cat.id}
                aria-controls="settings-details"
                className={`nuvio-press min-h-11 shrink-0 text-left px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active === cat.id ? "bg-white/10 text-white" : "text-[#888] hover:text-white hover:bg-white/5"
                }`}
                style={{ whiteSpace: "nowrap" }}
              >
                <span>{cat.label}</span>
              </button>
            ))}
          </nav>
        </div>

        {/* Detail panel */}
        <section
          ref={details}
          id="settings-details"
          aria-label={`${activeLabel} settings`}
          tabIndex={0}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain scrollbar-gutter-stable [scrollbar-color:#595959_transparent] focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          <div className="nuvio-settings-content max-w-4xl px-4 pb-12 pt-6 sm:px-6">
            {active === "account" && (
              <div>
                <h2 className="text-2xl font-bold text-white mb-8">Account</h2>
                <div className="bg-[#1a1a1a] border border-white/5 rounded-2xl p-6">
                  <div className="flex items-center gap-4 mb-6">
                    <ProfileAvatar
                      profile={activeProfile}
                      name={displayName}
                      size={56}
                      className="text-xl font-bold shadow-lg"
                    />
                    <div>
                      <p className="text-white font-semibold text-lg">{activeProfile?.name || displayName}</p>
                      <p className="text-[#888] text-sm">
                        {activeProfile ? `Profile #${activeProfile.profile_index} • Signed in` : "Signed in"}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowSignOutConfirm(true)}
                    className="flex items-center gap-2 text-red-400 hover:text-red-300 font-semibold bg-red-400/10 hover:bg-red-400/20 px-4 py-2.5 rounded-xl text-sm transition-colors cursor-pointer"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75" />
                    </svg>
                    Sign Out
                  </button>
                </div>
              </div>
            )}

            {/* Two-step Sign Out Confirmation Modal */}
            <SignOutConfirmModal
              isOpen={showSignOutConfirm}
              onClose={() => setShowSignOutConfirm(false)}
              onConfirm={handleSignOutConfirm}
              userDisplayName={activeProfile?.name || displayName}
              signingOut={signingOut}
            />

            {active === "profiles" && <ProfilesSection />}
            {active === "addons" && <AddonsSection key={scope} />}
            {active === "plugins" && <PluginsSection key={scope} />}
            {active === "collections" && <CollectionsSection />}
            {active === "integrations" && <IntegrationsSection key={user?.id} />}

            {active === "playback" && <PlaybackSection key={activeProfile?.profile_index} />}

            {active === "advanced" && <AdvancedSection key={scope} />}

            {/* Footer */}
            <div className="mt-16 text-center text-[#555] text-xs flex flex-col items-center gap-1.5">
              <p className="max-w-md leading-relaxed text-[#777]">
                Client interface only — provides no built-in add-ons, scrapers, or streams. Metadata &amp; artwork come from public sources and external add-ons you connect.
              </p>
              <p className="mt-1">Made with ❤️ by Tapframe and friends</p>
              <div className="flex items-center gap-3 mt-2">
                {config.contributionsUrl && (
                  <ExternalLink href={config.contributionsUrl} className={footerLink}>Contributions <ArrowUpRight aria-hidden="true" className="size-3.5" /></ExternalLink>
                )}
                {config.donationsBaseUrl && (
                  <ExternalLink href={config.donationsBaseUrl} className={footerLink}>Donate <ArrowUpRight aria-hidden="true" className="size-3.5" /></ExternalLink>
                )}
              </div>
              <p className="mt-4">Version 2.0.0 (web) · Based on NuvioTV v1.1.1</p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
