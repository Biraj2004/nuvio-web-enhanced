import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { buildM3UContent, buildPlayerArguments, buildWindowedMpvArguments, extractDirectStreamUrl } from "@/lib/externalPlayer";
import type { ExternalPlayerMediaMeta } from "@/lib/externalPlayer";

export const runtime = "nodejs";

function localBrowser(request: NextRequest) {
  if (process.platform !== "win32" || process.env.NUVIO_NATIVE_HANDOFF !== "true") return false;
  const host = request.headers.get("host");
  if (!host || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host)) return false;
  const remote = request.headers.get("x-forwarded-for");
  return request.headers.get("sec-fetch-site") === "same-origin" &&
    (!remote || ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote));
}

function allowedRequest(request: NextRequest) {
  if (!localBrowser(request)) return false;
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  return origin === "http://" + request.headers.get("host");
}

async function installedPath(player: "mpv" | "vlc") {
  const relative = player === "mpv" ? ["mpv", "mpv.exe"] : ["VideoLAN", "VLC", "vlc.exe"];
  const roots = [process.env.ProgramW6432, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]];
  for (const root of new Set(roots)) {
    if (!root) continue;
    const executable = join(root, ...relative);
    try {
      await access(executable);
      return executable;
    } catch { /* check the next standard installation directory */ }
  }
  return null;
}

function startPlayer(executable: string, args: string[]) {
  return new Promise<ChildProcess>((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve(child);
    });
  });
}

const mpvHandoffs = new Map<string, ChildProcess>();
const startingMpv = new Map<string, Promise<void>>();

async function launchMpv(executable: string, media: ExternalPlayerMediaMeta, id: string | null, retry: boolean) {
  if (!id) {
    await startPlayer(executable, buildWindowedMpvArguments(media));
    return;
  }
  const active = startingMpv.get(id);
  if (active) return active;
  const opening = (async () => {
    const previous = mpvHandoffs.get(id);
    if (previous && previous.exitCode === null && previous.signalCode === null) {
      if (!retry) return;
      await new Promise<void>((resolve, reject) => {
        const ended = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => {
          previous.off("exit", ended);
          reject(new Error("Previous mpv window did not close"));
        }, 2000);
        previous.once("exit", ended);
        if (!previous.kill()) {
          previous.off("exit", ended);
          clearTimeout(timer);
          reject(new Error("Could not close previous mpv window"));
        }
      });
    }
    const child = await startPlayer(executable, buildWindowedMpvArguments(media));
    mpvHandoffs.set(id, child);
    child.once("exit", () => { if (mpvHandoffs.get(id) === child) mpvHandoffs.delete(id); });
  })();
  startingMpv.set(id, opening);
  try { await opening; } finally { startingMpv.delete(id); }
}

function mediaOptions(input: Partial<ExternalPlayerMediaMeta>, origin: string): ExternalPlayerMediaMeta | null {
  if (typeof input.url !== "string" || input.url.length > 8192) return null;
  const url = extractDirectStreamUrl(input.url);
  if (!url) return null;
  return {
    url,
    relayOrigin: origin,
    relayUrl: typeof input.relayUrl === "string" && input.relayUrl.startsWith("/api/streamProxy?") ? input.relayUrl : undefined,
    title: typeof input.title === "string" ? input.title.slice(0, 300) : undefined,
    currentTime: typeof input.currentTime === "number" ? input.currentTime : undefined,
    duration: typeof input.duration === "number" ? input.duration : undefined,
    subtitleUrl: typeof input.subtitleUrl === "string" ? extractDirectStreamUrl(input.subtitleUrl) : undefined,
    requestHeaders: input.requestHeaders,
  };
}

export async function GET(request: NextRequest) {
  if (!localBrowser(request)) return NextResponse.json({ enabled: false }, { headers: { "Cache-Control": "no-store" } });
  const [mpv, vlc] = await Promise.all([installedPath("mpv"), installedPath("vlc")]);
  return NextResponse.json({ enabled: true, mpv: Boolean(mpv), vlc: Boolean(vlc) }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: NextRequest) {
  if (!allowedRequest(request)) return NextResponse.json({ error: "Local launch is unavailable." }, { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
    Number(request.headers.get("content-length")) > 20_000) {
    return NextResponse.json({ error: "Invalid playback request." }, { status: 400 });
  }
  try {
    const body = await request.text();
    if (body.length > 20_000) return NextResponse.json({ error: "Invalid playback request." }, { status: 400 });
    const input = JSON.parse(body) as Partial<ExternalPlayerMediaMeta> & { player?: unknown; handoffId?: unknown; retry?: unknown };
    const media = input && mediaOptions(input, request.headers.get("origin")!);
    if (!media) return NextResponse.json({ error: "A playable stream URL is required." }, { status: 400 });

    if (input.player === "mpv" || input.player === "vlc") {
      const executable = await installedPath(input.player);
      if (!executable) return NextResponse.json({ error: "This player is not in its standard Windows installation directory." }, { status: 404 });
      request.signal.throwIfAborted();
      if (input.player === "mpv") {
        const id = typeof input.handoffId === "string" && /^[a-f\d-]{36}$/i.test(input.handoffId) ? input.handoffId : null;
        await launchMpv(executable, media, id, input.retry === true);
      } else await startPlayer(executable, buildPlayerArguments(input.player, media));
    } else if (input.player === "system") {
      const folder = await mkdtemp(join(tmpdir(), "nuvio-handoff-"));
      const file = join(folder, "stream.m3u");
      await writeFile(file, buildM3UContent(media), { mode: 0o600 });
      setTimeout(async () => {
        try {
          await unlink(file);
          await rmdir(folder);
        } catch { /* the player may still have the playlist open */ }
      }, 600_000).unref();
      const explorer = join(process.env.SystemRoot || "C:\\Windows", "explorer.exe");
      request.signal.throwIfAborted();
      await startPlayer(explorer, [file]);
    } else {
      return NextResponse.json({ error: "Unsupported local player." }, { status: 400 });
    }
    return NextResponse.json({ opened: true });
  } catch {
    return NextResponse.json({ error: "Windows could not open the selected player." }, { status: 502 });
  }
}
