# Saved library sync

**Saved** holds catalog titles for the active Nuvio profile. **TorBox Cloud** browses files from a separate provider. A signed-in Nuvio account is required for cloud saves.

## How saves move between devices

1. The browser stores the last acknowledged cloud list, device-only titles, category overrides, and pending operations in one IndexedDB snapshot per account and profile. Guest profiles have their own snapshots.
2. Add and remove update the local view immediately. For a signed-in profile, the browser writes a durable operation in the same transaction and starts cloud sync automatically. Categories edited on the web stay local to that browser while the backend exposes only the playback type.
3. Sync reads a complete, paginated cloud snapshot. The normal read path filters `library_items` by user and profile. Deployments that reject that query can use the profile-scoped `sync_pull_library` RPC. A read failure preserves the last good snapshot. A successful empty snapshot replaces expired cached cloud rows.
4. The browser applies queued operations one title at a time. Rows use the verified account and active profile. Inserts carry the Android-compatible `movie` or `series` type and resolve an IMDb identifier when available. Removal matches the exact remote identity, account, and profile. The client consumes an edit after acknowledgement and signals the existing invalidation RPC when available. Active browsers also pull on Library entry, focus, reconnect, and every 30 seconds while Library is visible.

Use Supabase row policies keyed to the authenticated owner and enforce the deployed library identity constraint. If the backend rejects a write, it stays queued. Check the backend privileges and constraints before retrying against a new deployment. For simultaneous operations on the same title, operation order at the server determines the outcome. The web client does not replay a whole stale library snapshot.

## Restore and troubleshooting

- **On this device** indicates a guest save. **Pending sync** means a write awaits acknowledgement. **Saved locally · Retry sync** means that a pending operation failed. **Sync unavailable** means the cloud read failed. If a retry fails, check connectivity, account session, and the selected Nuvio profile.
- Backup restore adds library data locally. New saves made while signed in sync automatically. **Sync** lets you refresh the cloud list or retry a failed operation.
- To check a sync deployment, use a disposable title on the same account and profile in independent browser sessions and Nuvio Android. Save in one client, refresh in the other, remove from the second client, and verify the first client after refresh. Check a second profile, an empty library, and an offline/reconnect cycle. Record the exact Android version and any Trakt override.

## Verification record

The localhost browser run saved a disposable title, confirmed it in a second signed-in origin with separate browser storage, then removed it from the second origin and confirmed the original count in the first. A separate guest title persisted on reload and was absent from the signed-in library. Physical Android sync and Android invalidation behavior still need device verification.
