"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronDown, ChevronRight, Puzzle, UserRoundCog } from "lucide-react";
import { useAuth, signOutLocal } from "@/lib/useAuth";
import { useProfiles } from "@/lib/useProfiles";
import ProfileAvatar from "@/components/ProfileAvatar";
import SignOutConfirmModal from "@/components/SignOutConfirmModal";

const profilesSettingsHref = "/settings?section=profiles";
const profileMenuItem = "flex min-h-11 min-w-0 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--nuvio-focus) motion-reduce:transition-none";

const NAV_ITEMS = [
  {
    href: "/dashboard",
    label: "Home",
    icon: (active: boolean) => (
      <svg viewBox="0 0 24 24" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.8} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
      </svg>
    ),
  },
  {
    href: "/search",
    label: "Search",
    icon: () => (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
      </svg>
    ),
  },
  {
    href: "/library",
    label: "Library",
    icon: () => (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 016 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18A2.25 2.25 0 0120.25 9v.776" />
      </svg>
    ),
  },
  {
    href: "/player?localTesting=true",
    label: "Quick Play",
    icon: () => (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M14.25 9.75L16.5 12l-2.25 2.25m-4.5 0L7.5 12l2.25-2.25M6 20.25h12A2.25 2.25 0 0020.25 18V6A2.25 2.25 0 0018 3.75H6A2.25 2.25 0 003.75 6v12A2.25 2.25 0 006 20.25z" />
      </svg>
    ),
  },
  {
    href: "/extensions",
    label: "Extensions",
    compactLabel: "Tools",
    icon: () => <Puzzle aria-hidden="true" className="size-5" />,
  },
  {
    href: "/settings",
    label: "Settings",
    icon: () => (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
];

function subscribeLocationSearch(onStoreChange: () => void) {
  window.addEventListener("popstate", onStoreChange);
  return () => window.removeEventListener("popstate", onStoreChange);
}

function getLocalTestingSnapshot(): boolean {
  return window.location.search.includes("localTesting=true");
}

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { isAuthenticated, displayName } = useAuth();
  const { profiles, activeProfile, activeProfileId, switchProfile } = useProfiles();
  const [profileMenuOpen, setProfileMenuOpen] = React.useState(false);
  const profileMenuId = React.useId();
  const sidebar = React.useRef<HTMLElement>(null);
  const profileList = React.useRef<HTMLDivElement>(null);
  const profileControls = React.useRef<HTMLDivElement>(null);
  const profileTrigger = React.useRef<HTMLButtonElement>(null);
  const localTestingActive = React.useSyncExternalStore(subscribeLocationSearch, getLocalTestingSnapshot, () => false);
  const [showSignOutConfirm, setShowSignOutConfirm] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);

  React.useEffect(() => {
    const panel = sidebar.current;
    if (!panel) return;
    const preventPageScroll = (event: WheelEvent) => {
      const list = profileList.current;
      if (event.ctrlKey || (list && event.target instanceof Node && list.contains(event.target) && list.scrollHeight > list.clientHeight)) return;
      event.preventDefault();
    };
    panel.addEventListener("wheel", preventPageScroll, { passive: false });
    return () => panel.removeEventListener("wheel", preventPageScroll);
  }, []);

  React.useEffect(() => {
    if (!profileMenuOpen) return;
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !profileControls.current?.contains(event.target)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [profileMenuOpen]);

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

  // Prefer the active profile's name when profiles exist; otherwise the account name.
  const shownName = activeProfile?.name || displayName;

  return (
    <aside ref={sidebar} className="nuvio-sidebar fixed bg-[#111111] border-white/10 z-40">
      {/* User profile at top - with profile quick-switcher */}
      <div
        ref={profileControls}
        className="nuvio-sidebar-profile relative border-white/5"
        onKeyDown={(event) => {
          if (event.key === "Escape" && profileMenuOpen) {
            event.stopPropagation();
            setProfileMenuOpen(false);
            profileTrigger.current?.focus({ preventScroll: true });
          }
        }}
      >
        <div className="nuvio-profile-row p-3">
          <button
            ref={profileTrigger}
            type="button"
            aria-label={profiles.length > 1 ? `Switch profile, current profile ${shownName}` : isAuthenticated ? "Manage profiles" : "Sign in"}
            aria-expanded={profiles.length > 1 ? profileMenuOpen : undefined}
            aria-controls={profileMenuOpen && profiles.length > 1 ? profileMenuId : undefined}
            className="nuvio-profile-trigger flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-white/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--nuvio-focus) aria-expanded:bg-white/5 motion-reduce:transition-none"
            onClick={() => {
              if (profiles.length > 1) setProfileMenuOpen((o) => !o);
              else router.push(isAuthenticated ? profilesSettingsHref : "/login");
            }}
          >
            <ProfileAvatar profile={activeProfile} name={shownName} size={32} />
            <span suppressHydrationWarning className="nuvio-profile-name min-w-0 flex-1 truncate text-sm font-semibold text-(--nuvio-text)">{shownName}</span>
            {profiles.length > 1 && (
              <ChevronDown aria-hidden="true" className={`nuvio-profile-chevron size-4 shrink-0 text-(--nuvio-text-muted) transition-transform motion-reduce:transition-none ${profileMenuOpen ? "rotate-180" : ""}`} />
            )}
          </button>
        </div>

        {profileMenuOpen && profiles.length > 1 && (
          <div id={profileMenuId} role="group" aria-label="Profiles" className="nuvio-profile-menu absolute z-50 flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-(--nuvio-bg-card) p-1.5 shadow-xl">
            <div ref={profileList} className="min-h-0 space-y-0.5 overflow-y-auto overscroll-contain scrollbar-thin">
              {profiles.map((profile) => {
                const active = profile.profile_index === activeProfileId;
                const name = profile.name || `Profile ${profile.profile_index}`;
                return (
                  <button
                    key={profile.profile_index}
                    type="button"
                    aria-label={name}
                    aria-pressed={active}
                    title={name}
                    onClick={() => {
                      if (!active) switchProfile(profile.profile_index);
                      setProfileMenuOpen(false);
                      profileTrigger.current?.focus({ preventScroll: true });
                    }}
                    className={`${profileMenuItem} cursor-pointer text-(--nuvio-text) ${active ? "bg-white/8 font-semibold hover:bg-white/12" : "hover:bg-white/5"}`}
                  >
                    <ProfileAvatar profile={profile} size={28} />
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {active && <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-400" />}
                  </button>
                );
              })}
            </div>
            <div className="mt-1 shrink-0 border-t border-white/10 pt-1">
              <Link href={profilesSettingsHref} onClick={() => setProfileMenuOpen(false)} className={`${profileMenuItem} font-medium text-(--nuvio-text-muted) hover:bg-white/5 hover:text-(--nuvio-text)`}>
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-white/6" aria-hidden="true">
                  <UserRoundCog className="size-4" />
                </span>
                <span className="flex-1">Manage profiles</span>
                <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
              </Link>
            </div>
          </div>
        )}
      </div>

      {/* Nav items */}
      <nav aria-label="Main navigation" className="nuvio-sidebar-nav">
        {NAV_ITEMS.map((item) => {
          const isItemTesting = item.href.includes("localTesting=true");
          const isActive = isItemTesting
            ? localTestingActive
            : (!localTestingActive && (pathname === item.href || (item.href === "/dashboard" && (pathname === "/" || pathname?.startsWith("/collection")))));
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={isActive ? "page" : undefined}
              className={`nuvio-nav-link flex items-center gap-3 rounded-xl transition-colors duration-150 text-[14px] font-medium group ${isActive
                  ? "sidebar-item-active text-white"
                  : "text-[#888] hover:text-white hover:bg-white/5"
                }`}
            >
              <span className={isActive ? "text-white" : "text-[#888] group-hover:text-white"}>
                {item.icon(isActive)}
              </span>
              <span className="nuvio-nav-label">
                {item.compactLabel ? (
                  <>
                    <span className="max-[359px]:hidden">{item.label}</span>
                    <span className="hidden max-[359px]:inline">{item.compactLabel}</span>
                  </>
                ) : item.label}
              </span>
            </Link>
          );
        })}
      </nav>

      {/* Sign in / out at bottom */}
      <div className="nuvio-sidebar-account p-3 border-t border-white/5">
        {isAuthenticated ? (
          <button
            aria-label="Sign Out"
            onClick={() => setShowSignOutConfirm(true)}
            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] font-medium text-[#888] hover:text-white hover:bg-white/5 w-full transition-all duration-150 cursor-pointer"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
            </svg>
            <span className="nuvio-nav-label">Sign Out</span>
          </button>
        ) : (
          <Link
            href="/login"
            aria-label="Sign In"
            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] font-medium text-[#888] hover:text-white hover:bg-white/5 w-full transition-all duration-150"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
            </svg>
            <span className="nuvio-nav-label">Sign In</span>
          </Link>
        )}
      </div>

      {/* Two-step Sign Out Confirmation Modal */}
      <SignOutConfirmModal
        isOpen={showSignOutConfirm}
        onClose={() => setShowSignOutConfirm(false)}
        onConfirm={handleSignOutConfirm}
        userDisplayName={shownName}
        signingOut={signingOut}
      />
    </aside>
  );
}
