# Title details and episode search

Search cards and title details identify movies with an amber **Movie** badge and series, including anime series, with a lavender **Series** badge. A recap film such as *Solo Leveling -ReAwakening-* opens as a movie. Open the *Solo Leveling* series to find **Episodes** below the synopsis.

## Find an episode

1. Choose a season using the dropdown next to **Episodes**. Some add-ons publish later seasons as separate series entries.
2. Enter a number and press **Enter** or choose **Jump** to bring that episode into view with its neighbours. Enter part of a title to filter the list. Both actions cover the selected season, including episodes beyond the currently visible rows. The finder stays visible while you scroll through episodes.
3. Select an episode to open its stream picker. Changing seasons clears the finder.

| Query | Matches |
| --- | --- |
| `12`, `012`, `#12`, `ep. 12`, or `episode 12` | Exactly episode 12 as numbered by the provider |
| `S2E12` or `2x12` | Episode 12 when Season 2 is selected |
| `used it` | Title text containing both words, such as *I'm Used to It.* |

Title matching ignores case, punctuation, and Latin accent marks. It supports non-Latin titles. Episode numbers match by equality, so `12` never includes episode `120`. A query that specifies another season returns no match until you select that season.

After scrolling roughly one dialog height, an up arrow appears beside **Close**. Use it to scroll smoothly to the top while keeping the selected season and finder text. After a number jump, scrolling down from the top starts at the first episode in the selected list. With reduced motion enabled, the popup returns to the top immediately. On desktop, the pinned finder shares the toolbar row with these buttons. On tablets and phones, it uses a full-width row below them.

## Rendering and privacy

The episode finder uses the existing title metadata. An add-on series uses the add-on roster by default. A TMDB-native series loads its selected season through the existing metadata route. See [deployment configuration](DEPLOYMENT.md#configure-services).

The app indexes titles once per loaded season. It initially renders up to 16 rows, then adds more as you scroll. A number jump brings in nearby rows on both sides of the target. **Load earlier episodes** and **Load more episodes** are available for keyboard access and browsers without automatic loading. Thumbnails use native lazy loading, fixed dimensions, and a no-referrer policy.

The input accepts up to 100 characters. Fixed regular expressions recognize episode number formats. Title words are compared as text, and the app never executes a user-supplied regular expression. The episode filter remains in the open details view. It makes no search API request and writes no query to storage or analytics. Selecting a result uses the original provider episode number and the existing playback path.

See the [visual design guide](../DESIGN.md#color-and-theme), [playback compatibility](PLAYBACK_COMPATIBILITY.md), and [privacy policy](../PRIVACY.md).
