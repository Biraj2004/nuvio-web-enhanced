"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { Database, Download, RotateCcw, Upload } from "lucide-react";
import { exportLocalBackup, getDatabaseStats, resetWebPlayerPreferences, restoreLocalBackup } from "@/lib/db";
import { getLibraryScope } from "@/lib/library";
import { MAX_LOCAL_BACKUP_BYTES, parseLocalBackup } from "@/lib/localBackup";
import { getActiveProfileId } from "@/lib/profiles";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { useLockBodyScroll } from "@/lib/useLockBodyScroll";
import { recoverLegacyWatchProgress } from "@/lib/watchProgress";

type Confirmation =
  | { kind: "restore"; scope: string; fileName: string; json: string; counts: string }
  | { kind: "reset" }
  | { kind: "recover"; scope: string };

const secondary = "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none";
const primary = "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-(--nuvio-text) px-4 text-sm font-semibold text-(--nuvio-bg) transition-colors hover:bg-white/85 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none";

export default function AdvancedSection() {
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getDatabaseStats>>>();
  const [hasLegacyProgress, setHasLegacyProgress] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  const fileInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const panel = useDialogFocus(Boolean(confirmation), () => { if (!busy) setConfirmation(null); });
  useLockBodyScroll(Boolean(confirmation));

  useEffect(() => {
    let revision = 0;
    const refresh = async () => {
      const current = ++revision;
      try {
        const next = await getDatabaseStats();
        if (current !== revision) return;
        setStats(next);
        setHasLegacyProgress(Boolean(localStorage.getItem(`nuvio_watch_progress_${getActiveProfileId()}`)));
      } catch {
        if (current === revision) setNotice({ error: true, text: "Browser storage is unavailable." });
      }
    };
    const events = ["nuvio:library-updated", "nuvio:watch-progress-updated", "nuvio:profile-changed"];
    void refresh();
    for (const event of events) window.addEventListener(event, refresh);
    return () => {
      revision++;
      for (const event of events) window.removeEventListener(event, refresh);
    };
  }, []);

  async function downloadBackup() {
    setBusy(true);
    setNotice(undefined);
    try {
      const backup = await exportLocalBackup();
      const url = URL.createObjectURL(new Blob([backup], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `nuvio-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice({ error: false, text: "Backup download started." });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : "Couldn’t export the backup." });
    } finally {
      setBusy(false);
    }
  }

  async function chooseBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const scope = getLibraryScope();
      if (!scope) throw new Error("Wait for your profile to load.");
      if (file.size > MAX_LOCAL_BACKUP_BYTES) throw new Error("The backup exceeds the 5 MB limit.");
      const json = await file.text();
      const backup = parseLocalBackup(json);
      if (getLibraryScope() !== scope) throw new Error("The active profile changed. Choose the backup again.");
      const saved = backup.library.reduce((total, slot) => total + slot.rows.length, 0);
      const progress = backup.progress.reduce((total, slot) => total + slot.rows.length, 0);
      setConfirmation({
        kind: "restore", scope, fileName: file.name, json,
        counts: `${saved} saved ${saved === 1 ? "title" : "titles"} · ${progress} resume ${progress === 1 ? "position" : "positions"}`,
      });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : "Couldn’t read the backup file." });
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!confirmation || busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      let message: string;
      if (confirmation.kind === "restore") {
        message = await restoreLocalBackup(confirmation.json, confirmation.scope);
      } else if (confirmation.kind === "recover") {
        if (confirmation.scope !== getLibraryScope()) throw new Error("The active profile changed. Open recovery again.");
        if (!recoverLegacyWatchProgress()) throw new Error("No older progress was available for this profile.");
        message = "Playback progress recovered for this profile.";
      } else {
        resetWebPlayerPreferences();
        message = "Browser player preferences reset.";
      }
      setConfirmation(null);
      setNotice({ error: false, text: message });
    } catch (error) {
      setConfirmation(null);
      setNotice({ error: true, text: error instanceof Error ? error.message : "Couldn’t complete the operation." });
    } finally {
      setBusy(false);
    }
  }

  const dialogTitle = confirmation?.kind === "restore" ? "Merge this backup?"
    : confirmation?.kind === "reset" ? "Reset browser player preferences?" : "Recover older progress?";
  const confirmLabel = confirmation?.kind === "restore" ? "Merge backup"
    : confirmation?.kind === "reset" ? "Reset preferences" : "Recover progress";

  return (
    <div className="w-full">
      <h2 className="mb-2 text-2xl font-bold text-white">Advanced</h2>
      <p className="mb-6 text-sm text-(--nuvio-text-muted)">Back up browser data, restore saved positions, or reset this browser’s player preferences.</p>

      {notice && (
        <p role={notice.error ? "alert" : "status"} className={`mb-4 rounded-xl border px-4 py-3 text-sm ${notice.error ? "border-red-500/30 bg-red-500/10 text-red-300" : "border-white/10 bg-white/5 text-(--nuvio-text)"}`}>
          {notice.text}
        </p>
      )}

      <section aria-label="Data management and backup" className="rounded-(--nuvio-radius-panel) border border-white/10 bg-(--nuvio-bg-card) p-4 sm:p-6">
        <div className="flex items-center gap-3">
          <Database aria-hidden="true" className="size-5 shrink-0 text-(--nuvio-text-muted)" />
          <h3 className="text-lg font-semibold text-white">Data Management &amp; Backup</h3>
        </div>

        <dl className="my-5 grid grid-cols-1 gap-2 min-[400px]:grid-cols-3">
          {[
            ["Cached saved titles", stats?.libraryCount],
            ["Local resume positions", stats?.historyCount],
            ["Cached add-ons & plugins", stats && stats.addonsCount + stats.pluginsCount],
          ].map(([label, count]) => (
            <div key={label} className="flex min-w-0 items-baseline justify-between gap-2 rounded-xl border border-white/10 bg-(--nuvio-bg-elevated) px-3 py-2 min-[400px]:flex-col">
              <dt className="text-xs text-(--nuvio-text-muted)">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums text-white">{count ?? "—"}</dd>
            </div>
          ))}
        </dl>
        <p className="mb-2 text-xs text-(--nuvio-text-muted)">Counts are for the active profile on this browser.</p>

        <div className="divide-y divide-white/10 border-y border-white/10">
          <div className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h4 className="text-sm font-semibold text-white">Export local backup</h4>
              <p className="mt-1 text-sm text-(--nuvio-text-muted)">Download cached saved titles, local resume positions, provider lists, and browser player preferences. Add-on URLs can contain private access tokens.</p>
            </div>
            <button type="button" disabled={busy} onClick={downloadBackup} className={primary}>
              <Download aria-hidden="true" className="size-4" /> Export backup
            </button>
          </div>

          <div className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h4 className="text-sm font-semibold text-white">Restore from backup</h4>
              <p className="mt-1 text-sm text-(--nuvio-text-muted)">Review a Nuvio JSON backup before merging it. Existing saved titles and newer resume positions are kept.</p>
            </div>
            <input ref={fileInput} type="file" accept=".json,application/json" onChange={chooseBackup} hidden />
            <button type="button" disabled={busy} onClick={() => fileInput.current?.click()} className={secondary}>
              <Upload aria-hidden="true" className="size-4" /> Choose backup
            </button>
          </div>

          {hasLegacyProgress && (
            <div className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h4 className="text-sm font-semibold text-white">Older local playback progress</h4>
                <p className="mt-1 text-sm text-(--nuvio-text-muted)">Recover positions saved before this browser tied them to an account.</p>
              </div>
              <button type="button" disabled={busy} className={secondary} onClick={() => {
                const scope = getLibraryScope();
                if (scope) setConfirmation({ kind: "recover", scope });
              }}>Recover progress</button>
            </div>
          )}

          <div className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h4 className="text-sm font-semibold text-white">Reset browser player preferences</h4>
              <p className="mt-1 text-sm text-(--nuvio-text-muted)">Reset this browser’s player engine, playback core, and external-player defaults.</p>
            </div>
            <button type="button" disabled={busy} onClick={() => setConfirmation({ kind: "reset" })} className={`${secondary} text-red-300`}>
              <RotateCcw aria-hidden="true" className="size-4" /> Reset preferences
            </button>
          </div>
        </div>
        <p className="mt-4 text-xs text-(--nuvio-text-muted)">Browser storage uses IndexedDB and local storage. Account data syncs through Supabase.</p>
      </section>

      {confirmation && createPortal(
        <div className="nuvio-dialog-frame fixed inset-0 z-120 grid place-items-center bg-black/75"
          onClick={(event) => { if (!busy && event.target === event.currentTarget) setConfirmation(null); }}>
          <div ref={panel} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} tabIndex={-1}
            className="nuvio-dialog-height w-full max-w-md overflow-y-auto overscroll-contain rounded-3xl border border-white/15 bg-(--nuvio-bg-card) p-5">
            <h3 id={titleId} className="text-lg font-semibold text-white">{dialogTitle}</h3>
            <div id={descriptionId} className="mt-2 space-y-2 text-sm leading-relaxed text-(--nuvio-text-muted)">
              {confirmation.kind === "restore" ? (
                <>
                  <p className="wrap-anywhere text-white">{confirmation.fileName}</p>
                  <p>{confirmation.counts}</p>
                  <p>Saved titles and resume positions merge into the matching profile slots for the current account or guest session. Browser player preferences from the backup replace the current browser defaults.</p>
                  <p>{confirmation.scope.startsWith("guest:") ? "New add-ons and plugin repositories are restored disabled." : "Account add-ons and plugins are managed by cloud sync and are skipped."}</p>
                </>
              ) : confirmation.kind === "reset" ? (
                <p>Saved titles, resume positions, pending sync changes, and account settings stay intact.</p>
              ) : (
                <p>Recover to the active profile only if the older playback history belongs to you.</p>
              )}
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" className={secondary} data-initial-focus disabled={busy} onClick={() => setConfirmation(null)}>Cancel</button>
              <button type="button" className={confirmation.kind === "reset"
                ? "min-h-11 rounded-xl bg-(--nuvio-danger) px-4 text-sm font-semibold text-(--nuvio-on-danger) hover:bg-(--nuvio-danger-hover) disabled:opacity-50"
                : primary} disabled={busy} onClick={confirm}>
                {busy ? "Working…" : confirmLabel}
              </button>
            </div>
          </div>
        </div>, document.body,
      )}
    </div>
  );
}
