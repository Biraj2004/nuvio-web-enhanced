# Saved library sync

**Saved** holds catalog titles for the active Nuvio profile. **TorBox Cloud** browses files from a separate provider. A signed-in Nuvio account is required for cloud saves.

## How saves move between devices

1. The browser stores the last acknowledged cloud list, device-only titles, category overrides, and pending operations in one IndexedDB snapshot per account and profile. Guest profiles have their own snapshots.
2. Add and remove update the local view immediately. For a signed-in profile, the browser writes a durable operation in the same transaction and starts cloud sync automatically. Categories edited on the web stay local to that browser while the backend exposes only the playback type.
3. Sync reads a complete, paginated cloud snapshot. The normal read path filters `library_items` by user and profile. Deployments that reject that query can use the profile-scoped `sync_pull_library` RPC. A read failure preserves the last good snapshot. A successful empty snapshot replaces expired cached cloud rows.
4. The browser applies queued operations in order for each title. A failed edit stays queued while edits for other titles continue. Inserts carry the Android-compatible `movie` or `series` type and resolve an IMDb identifier when available. Removal matches the exact remote identity, account, and profile. The client consumes an edit after acknowledgement and signals the existing invalidation RPC when available. Active browsers pull on navigation, focus, reconnect, and every 30 seconds on visible non-player pages.

Use Supabase row policies keyed to the authenticated owner and enforce the deployed library identity constraint. If the backend rejects a write, it stays queued. Check the backend privileges and constraints before retrying against a new deployment. For simultaneous operations on the same title, operation order at the server determines the outcome. The web client does not replay a whole stale library snapshot.

## Restore and troubleshooting

- **On this device** indicates a guest save. **Pending sync** means a write awaits acknowledgement. **Saved locally · Retry sync** means that a pending operation failed. **Sync unavailable** means the cloud read failed. If a retry fails, check connectivity, account session, and the selected Nuvio profile.
- Backup restore adds library data locally. New saves made while signed in sync automatically. **Sync** lets you refresh the cloud list or retry a failed operation.

## Profiles

Use the sidebar’s profile menu to switch profiles or open **Manage profiles**. On phones, open **More** to reach profile management. Secondary profile cards have a delete button. Deletion uses a two-step confirmation and removes the selected profile and its saved data. The primary profile is protected from deletion.

## Continue Watching

- Select a card to resume from its saved position. Use the **View details** info button at top left to open the title without starting playback.
- For synced Kitsu progress, compatible enabled add-ons can supply the series title, episode title, and thumbnail. Nuvio matches the stored episode by its provider video ID or episode coordinates. If episode artwork is missing, the card can use series artwork or a placeholder.
- To clear saved resume positions for a title, select its × and choose **Clear progress**. The card groups matching movie or series positions, including older episodes represented by the same series card. The success message clears after a few seconds. Saved library items and watched history are independent of this action.
- The browser records the removal for the active profile before refreshing the row. Guests clear progress on this device. For signed-in profiles, an offline removal stays queued and retries on reconnect or when choosing **Retry sync**. Cloud cleanup uses the progress keys visible to the profile and leaves newer playback and ambiguous keys in place. The browser keeps the removal cutoff so an older cached row cannot reappear.

## Watched status

- The tick in Details and on saved cards uses a separate watched-history record. Unmarking takes confirmation and leaves saved titles intact.
- A series tick applies to regular episodes with an air date through today. Future episodes, undated episodes, and specials stay outside the bulk action. The series shows partial progress when only some aired episodes are watched.
- Manual marks hide older resume positions in Nuvio Web and preserve them for unmarking. Newer playback can appear in Continue Watching. Existing automatic playback completion still clears its own resume position.
- Signed-in edits are queued per account and profile. Cloud writes require the profile-scoped watched-history protocol with a delta cursor, paginated reads, merge-only pushes, and exact-key deletes. The web app retains pending edits when that protocol is unavailable. Guest marks stay on the device, and native clients using another history provider may display different status.
- To check a sync deployment, use a disposable title on the same account and profile in independent browser sessions and Nuvio Android. Save in one client, refresh in the other, remove from the second client, and verify the first client after refresh. Check a second profile, an empty library, and an offline/reconnect cycle. Record the exact Android version and any Trakt override.

## Verification record

The localhost browser run saved a disposable title, confirmed it in a second signed-in origin with separate browser storage, then removed it from the second origin and confirmed the original count in the first. A separate guest title persisted on reload and was absent from the signed-in library. Physical Android sync and Android invalidation behavior still need device verification.
## Recovering older local data

Resume progress is stored per account and profile. Signed-in cloud positions continue to load through the existing sync. To recover positions from an older web build in the same browser, choose the matching profile and open **Settings → Advanced → Recover progress**. Confirm only when the older history belongs to that profile. Recovery merges the newest positions and leaves cloud data unchanged.

TorBox and Trakt connections are stored per Nuvio account, including a separate connection for guest mode. If you connected them in an older version, enter the TorBox key again or reconnect Trakt in **Settings → Integrations**. Older credentials had no account owner, so the app asks you to choose the account by reconnecting.

Add-ons and plugin repositories use separate caches for each account and profile. After logout, guest mode uses its own add-ons and the public defaults. Signing back in reloads your cloud install list. Reinstall a device-only add-on or re-enter any scraper settings saved by an older web build. The old browser-wide cache is excluded from active sources and backups because its owner cannot be verified.

## Local backups and player reset

**Settings → Advanced** shows counts for the active browser profile. A JSON export includes the current account’s cached saved titles and local resume positions across profile slots, the active profile’s cached provider lists, and browser player defaults. Keep the file private because configured add-on URLs can contain access tokens. Account connections, cloud-only watched history, and pending sync queues are outside the backup.

Restore validates the file and shows a preview before merging. Profile slots in the file map to the same slot numbers on the current account or guest session. Previously saved titles and newer resume positions take precedence. The browser keeps existing progress-clear records. New guest add-ons and plugin repositories are restored disabled. Review them and refresh restored repositories in Plugins before enabling them. For signed-in accounts, provider lists come from cloud sync.

**Reset preferences** clears the browser-wide player engine, playback core, and external-player defaults. Saved titles, resume positions, pending edits, account connections, and account settings remain available.
