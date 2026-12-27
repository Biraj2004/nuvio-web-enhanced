import type { Metadata } from "next";
import Image from "next/image";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import Sidebar from "@/components/Sidebar";
import ExtensionTools from "@/components/ExtensionTools";
import ExternalLink from "@/components/ExternalLink";
import { profileLinks } from "@/lib/extensionCatalog";

export const metadata: Metadata = {
  title: "Extensions & playback setup | Nuvio Web Enhanced",
  description: "Set up Play in MPV, Nuvio CORS Unlocker, and the Watch on Nuvio search shortcut. Get Windows MPV builds, Biraj’s config, and setup guides.",
};

export default function ExtensionsPage() {
  return (
    <div className="min-h-svh bg-(--nuvio-bg) text-(--nuvio-text)">
      <Sidebar />
      <main className="nuvio-shell-content">
        <div className="mx-auto max-w-6xl px-4 pt-7 sm:px-7 sm:pt-10 lg:px-10">
          <header className="mb-10 grid items-center gap-6 overflow-hidden rounded-3xl border border-white/10 bg-(--nuvio-bg-card) p-5 sm:p-8 lg:grid-cols-[1.05fr_1fr] lg:gap-8">
            <div>
              <p className="mb-3 text-xs font-semibold text-(--nuvio-focus)">Nuvio Web Enhanced</p>
              <h1 className="max-w-xl text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl">Extensions &amp; playback setup</h1>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-(--nuvio-text-muted) sm:text-base">
                Set up CORS Unlocker for direct browser playback. Add MPV for the widest format support or Watch on Nuvio to open titles from search results.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-2.5">
                <a href="#cors-unlocker" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-(--nuvio-focus) px-4 text-sm font-semibold text-(--nuvio-on-warm) transition-colors hover:bg-[#ffc69e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)">
                  Set up CORS Unlocker <ArrowDown aria-hidden="true" className="size-4" />
                </a>
                <a href="#browser-extensions" className="inline-flex min-h-11 items-center rounded-xl border border-white/15 px-4 text-sm font-semibold hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)">
                  Browse extensions
                </a>
              </div>
            </div>
            <figure className="m-0 overflow-hidden rounded-2xl border border-white/10 bg-[#161314]">
              <Image
                src="/extension-art/mpv-playback.jpg"
                alt="MPV with Biraj’s ModernZ playback controls and timeline"
                width={1920}
                height={1080}
                sizes="(min-width: 1280px) 400px, (min-width: 1024px) 36vw, 90vw"
                className="aspect-video h-auto w-full object-cover"
              />
              <figcaption className="border-t border-white/8 px-3 py-2 text-xs text-(--nuvio-text-muted)">MPV with Biraj’s ModernZ configuration</figcaption>
            </figure>
          </header>

          <ExtensionTools />

          <footer className="mt-10 flex flex-wrap items-center gap-4 border-t border-white/10 py-7 sm:mb-4">
            <Image src={profileLinks.avatar} unoptimized alt="Biraj’s GitHub profile photo" width={60} height={60} className="size-15 shrink-0 rounded-full border border-white/15 bg-(--nuvio-bg-elevated) object-cover" />
            <div className="min-w-0 flex-1 basis-56">
              <h2 className="font-bold">Biraj</h2>
              <p className="mt-1 max-w-lg text-sm leading-relaxed text-(--nuvio-text-muted)">
                Nuvio Web Enhanced builds on the public work of the original Nuvio Web developers and contributors. Their work made this project possible.
              </p>
              <p className="mt-2 max-w-lg text-sm leading-relaxed text-(--nuvio-text-muted)">
                I’ve built on that foundation by refining the web interface, adding direct playback in MPV, and creating the Watch on Nuvio search shortcut.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <ExternalLink href={profileLinks.portfolio} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/15 px-3 text-sm font-semibold transition-colors hover:border-white/25 hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)">
                Portfolio <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </ExternalLink>
              <ExternalLink href={profileLinks.github} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/15 px-3 text-sm font-semibold transition-colors hover:border-white/25 hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)">
                GitHub <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </ExternalLink>
            </div>
            <p className="mt-2 basis-full border-t border-white/8 pt-4 text-xs leading-relaxed text-(--nuvio-text-muted)">
              <strong className="text-white">Disclaimer:</strong> Nuvio Web Enhanced is a client interface only—we do not provide, bundle, host, or endorse any streaming add-ons, scraper plugins, or media files. All titles, metadata, and artwork come strictly from public databases and user-configured external add-ons.
            </p>
          </footer>
        </div>
      </main>
    </div>
  );
}
