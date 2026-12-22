# Title details and episode search

Search cards and title details identify movies with an amber **Movie** badge and series, including anime series, with a lavender **Series** badge. A recap film such as *Solo Leveling -ReAwakening-* opens as a movie. Open the *Solo Leveling* series to find **Episodes** below the synopsis.

<p align="center">
  <img src="diagrams/title-status-and-episodes.svg" alt="Release Status and Episode Roster Pipeline" width="860" />
</p>

## Metadata, release status, and cast

The row below the title shows the media type, release year, language, age rating, runtime, and color-coded release status when available:
- **Movies:** **Released** or **Not Released** (movies whose current-year metadata lacks an exact date or explicit status wait for TMDB confirmation before displaying **Released**).
- **Series & Anime:** **Completed**, **Ongoing**, or **Not Released**, resolved from air dates, TMDB status (`Returning Series`, `Ended`, `Canceled`, `In Production`), next-episode metadata, and add-on episode schedules.

Series runtimes are marked per episode, or as the latest episode’s runtime when that is the only value available. The cast section shows up to seven people with their roles and portraits when supplied.

Nuvio uses the add-on’s runtime, age rating, and cast when provided. A matched TMDB record can supply missing values or add portraits and roles to matching cast names. TMDB certification uses the US rating when available. MDBList supplies multi-provider scores when configured on the server; optional custom IMDb ratings or parental-guide fallback URLs can supply missing values (deprecated unresponsive public defaults are skipped automatically). [Metadata configuration](DEPLOYMENT.md#configure-services)

## Find an episode

1. Choose a season or, when offered, an arc or **All Episodes** using the dropdown next to **Episodes**. Some add-ons publish later seasons as separate series entries.
2. Enter a number and press **Enter** or choose **Jump**. The highlighted episode lands third when two preceding rows fit. Near the start of the list or in a short dialog, fewer preceding rows may appear. Enter part of a title to filter instead. Both actions cover the selected list, including episodes beyond the visible rows. The finder stays visible while you scroll through episodes.
3. Select an episode to open its stream picker. Changing seasons clears the finder.

| Query | Matches |
| --- | --- |
| `12`, `012`, `#12`, `ep. 12`, or `episode 12` | Exactly episode 12 as numbered by the provider |
| `S2E12` or `2x12` | Episode 12 when Season 2 is selected |
| `used it` | Title text containing both words, such as *I'm Used to It.* |

Title matching ignores case, punctuation, and Latin accent marks. It supports non-Latin titles. Episode numbers match by equality, so `12` never includes episode `120`. A query that specifies another season returns no match until you select that season.

After scrolling roughly one dialog height, an up arrow appears beside **Close**. Use it to scroll smoothly to the top while keeping the selected list and finder text. After a number jump, scrolling down again starts at the first episode in that list. Press **Jump** again to return to the match. With reduced motion enabled, the dialog returns to the top immediately. At widths of 1024 px and above, the pinned finder shares the toolbar row with the buttons. On narrower screens it uses a full-width row below them.

## Rendering and privacy

The episode finder uses the existing title metadata and resolves TMDB/add-on identities even when a series opens from synced Library cards with only an IMDb ID (`tt...`). A series from a metadata-capable add-on uses its episode roster by default, including its original episode IDs for playback. When an add-on omits episode thumbnails, supplies a known placeholder thumbnail, repeats a show backdrop across episodes, returns failed CDN stills, or provides an empty episode list, Nuvio safely falls back to verified TMDB season metadata and stills when aligned by episode number and air date—and conversely supplements TMDB seasons that lack stills (or episodes) from enabled installed meta-capable add-ons (checking `tvdb:` candidate IDs alongside IMDb/TMDB/Kitsu and merging across aligned results). For anime series where both add-ons and TMDB omit episode stills, Nuvio runs a non-blocking server supplement via `/api/metadata?provider=episode_stills` (AniZip + Kitsu) that fills missing episode images only after strict air-date and season alignment. Episodes whose upstream stills do not yet exist display a dimmed show-backdrop tile badged with the season and episode number (`S# E#`), and TMDB season posters appear only when explicitly enabled via `NEXT_PUBLIC_TMDB_ENRICH_ADDON_SEASON_POSTERS`. A catalog and its metadata source can use different identifiers, such as IMDb and Kitsu. See [deployment configuration](DEPLOYMENT.md#configure-services).

The app indexes titles once per loaded season. It initially renders up to 16 rows, then adds more as you scroll. A number jump brings in nearby rows on both sides of the target. **Load earlier episodes** and **Load more episodes** are available for keyboard access and browsers without automatic loading. Thumbnails use native lazy loading, fixed dimensions, and a no-referrer policy.

The input accepts up to 100 characters. Fixed regular expressions recognize episode number formats. Title words are compared as text, and the app never executes a user-supplied regular expression. The episode filter remains in the open details view. It makes no search API request and writes no query to storage or analytics. Selecting a result uses the original provider episode number and the existing playback path.

See the [visual design guide](../DESIGN.md#color-and-theme), [playback compatibility](PLAYBACK_COMPATIBILITY.md), and [privacy policy](../PRIVACY.md).
