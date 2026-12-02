export default function ExternalPlaybackNotice({ status, pending, onOpen, onBrowser }: {
  status: string;
  pending: boolean;
  onOpen: () => void;
  onBrowser: () => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center px-6">
      <section aria-label="External playback" className="pointer-events-auto w-full max-w-md rounded-2xl border border-white/10 bg-[#161616] p-5 text-center sm:p-7">
        <h2 className="text-lg font-semibold text-white">External playback</h2>
        <p role="status" className="mt-2 text-sm leading-relaxed text-white/70">{status}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" disabled={pending} onClick={onOpen} className="nuvio-press min-h-11 rounded-xl bg-white px-4 text-sm font-semibold text-black disabled:opacity-50">
            <span>Open in external player</span>
          </button>
          <button type="button" disabled={pending} onClick={onBrowser} className="nuvio-press min-h-11 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-semibold text-white disabled:opacity-50">
            <span>Play in browser</span>
          </button>
        </div>
      </section>
    </div>
  );
}
