import { corsSetupPath } from "@/lib/extensionCatalog";

export default function PlaybackSetupLink({ browserPlayback = false }: { browserPlayback?: boolean }) {
  return (
    <a
      href={browserPlayback ? corsSetupPath : "/extensions#mpv-setup"}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 inline-flex min-h-11 items-center rounded-lg px-1.5 text-xs font-medium text-white/75 underline underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-(--nuvio-focus)"
    >
      {browserPlayback ? "Set up CORS Unlocker for desktop browser playback" : "External playback setup"}
    </a>
  );
}
