# Nuvio design

Nuvio is a dark, artwork-led media library. The dashboard puts film and series artwork first. Library and Settings use quieter surfaces that make scanning and changing state easy.

## Visual language

- Use the existing system font stack, with a clear page heading and shorter line lengths for explanations. Keep media badges secondary to titles and control labels.
- Use 12 px for controls, 16 px for cards, and 24 px for large dialog panels. When edges are deliberately concentric, subtract the actual padding and border from the outer radius. The Add to Library result row uses a 16 px outer radius and an 11 px inset for its thumbnail. Use circles and pills for their own visual roles.
- Keep buttons' layout and focus rings in place. The shared press treatment compresses the inner content to 98% over 90 ms and releases over 200 ms. Native keyboard activation drives the same action. Reduced motion disables the scale and uses tonal feedback.

## Color and theme

Nuvio uses a dark color scheme with neutral charcoal behind artwork. This section records the role of each color. The root tokens in [globals.css](src/app/globals.css) hold the implementation values.

| Role | Color and use |
| --- | --- |
| Canvas and elevation | `--nuvio-bg` (`#111111`) for the shell, `--nuvio-bg-card` (`#1A1A1A`) for cards, and `--nuvio-bg-elevated` (`#222222`) for raised controls. Use low-opacity white for separators on charcoal. |
| Text and primary actions | `--nuvio-text` (`#F5F5F5`) for titles and readable foregrounds. Use `--nuvio-text-muted` (`#999999`) for secondary text. Use a near-white fill with dark ink for primary actions such as Play and Add to Library. |
| Brand and focus | `--nuvio-accent` (`#E50914`) is the brand red. `--nuvio-focus` (`#FFB878`) is the warm focus outline and can highlight a reversible action. Pair it with `--nuvio-on-warm` (`#2B190F`) when it becomes a fill. Existing warm selection treatments, such as In Library, indicate selection. |
| Close title details | The white × sits on a 60% black scrim with a 20% white border. Pointer hover uses an opaque fill that mixes brand red and black equally in Oklab, with a 70% brand-red border. Keyboard focus uses the shared warm outline. |
| Close stream picker | The white × sits on a 5% white fill with a transparent border. Pointer hover adds a 20% brand-red fill and a 30% brand-red border over the dialog surface. Keyboard focus uses the shared warm outline. |
| Clear Continue Watching progress | The white × sits on a 75% black artwork scrim with a 20% white border. Hover or keyboard focus uses the shared destructive hover color. Keyboard focus keeps the warm outline. The confirmation uses the destructive button fill. |
| Scroll to top in title details | The near-white arrow sits on the same black scrim as Close. Hover uses the elevated charcoal surface and a stronger neutral border. Keyboard focus uses the shared warm outline. |
| Watch history | `--nuvio-watched` (`#B9D9FF`) is the watched fill and the partial-state icon and border. `--nuvio-watched-hover` (`#93BEF5`) deepens the fill on interaction. Use `--nuvio-on-watched` (`#10263D`) on both blue fills. |
| Media types & release status | Movie uses amber ink (`--nuvio-type-movie`, `#F6D18C`) on warm charcoal (`--nuvio-type-movie-bg`, `#332818`). Series uses lavender ink (`--nuvio-type-series`, `#D4C3FF`) on plum charcoal (`--nuvio-type-series-bg`, `#302644`). Borders mix 35% of the ink with the surface, and static badges always include a text label. Title Details release status pills pair a 6 px indicator dot with explicit text: **Released** / **Completed** (emerald), **Ongoing** (sky blue), and **Not Released** (amber). Extensions status pills follow the same indicator pattern: **Installed** (emerald), **Not installed** (red), **Checking…** (sky blue), and **Unverified** (muted white/zinc). |
| Sync and warnings | Emerald indicates acknowledged cloud state. Amber is used for pending sync, retry, or device-only context where applicable. Always show a text label that identifies the actual state. Yellow ratings encode a score and stay visually attached to the rating. |
| Errors and destructive actions | Red text carries actionable errors. Use `--nuvio-danger` for a destructive confirmation and `--nuvio-danger-hover` for its hover and the poster trash hover. These use the established Tailwind red 700 and 600 values. `--nuvio-on-danger` is white. |

### Library and watched actions

| State | Watched tick on posters and in Details |
| --- | --- |
| Ready to mark | Near-white check on a dark circular button. Poster controls use a dark scrim over artwork. |
| Hover or keyboard focus before marking | Peach fill with dark ink. Keyboard focus also keeps the outline. |
| Partially watched | Powder-blue border and minus on charcoal, with a label describing the action for remaining aired episodes. |
| Watched | Solid powder-blue circle with a dark check. The completed mark stays visible on the poster at rest and uses the stronger blue on hover or keyboard focus. |
| Loading or unavailable | Keep the current fill and withhold the hover color while an operation is busy. Use a spinner for active work and reduced opacity for a disabled control. |
| Confirm removal of watched status | The tick keeps its watched cue until confirmation. The separate destructive confirmation button uses the red action treatment. |

The watched action sits top-left on the poster and the trash action sits top-right. Poster actions share the same size and inset. Retain accessible action names, the partial minus icon, and the focus outline so state and intent remain discernible across input modes. In forced-colors mode, use the system highlight pair for the watched state.

When changing a color role, update its token and this guide together. Record the normal, hover, focus, selected, and disabled treatments that apply, including the foreground on each colored fill. Check contrast over charcoal and representative light and dark artwork. A canvas color change also needs to be reflected in the browser theme color and SSR icon links in `src/app/layout.tsx`, the PWA manifests in `public/`, and client-side SPA icon syncing in `RouteFaviconSync` (`src/components/AppProviders.tsx`).

## Layout and interaction

- Below 640 px, keep Home, Search, Library, and More in the bottom bar with space for safe-area insets. More opens a scrollable card for Quick Play, Extensions, Settings, and account actions. Use the compact rail at 640–1023 px and the labelled sidebar from 1024 px.
- Keep filters, search, and sorting available when the Library toolbar wraps. Offer poster actions on touch, mouse hover, and keyboard focus. Each icon-only control needs an accessible name.
- Keep a visible focus ring. Dialogs have a named panel, focus containment, Escape handling, and return focus to their trigger. Prefer a 44 px hit area for primary touch controls.
- Show loading, empty, and error states in the affected area. In Library, describe where a save lives and whether it has been acknowledged. Keep TorBox Cloud a separate tab.
- In title details, start the episode finder below the Episodes heading and season control. At 1024 px and above, reserve room for the toolbar actions to the right of the pinned finder. On narrower screens keep the finder full-width below the toolbar. Keep the field, clear button, season control, and episode rows keyboard reachable. Use smaller 16:9 thumbnails on narrow screens so longer titles can wrap. See [title details and episode search](docs/TITLE_DETAILS.md).
- Highlight the episode jump target with a warm surface and a single outline. Prefer two preceding rows when the target still fits. In Continue Watching, put View details at the top left and Clear progress at the top right. Keep the actions available on touch and keyboard alongside desktop hover.
- Place the 44 px scroll-to-top button beside the existing close button, with an 8 px gap. Show it only after a substantial scroll inside the dialog. Use a solid toolbar background while the dialog is scrolled so titles and episodes pass underneath it without showing above the pinned finder.

Check the real flows at 390, 768, and 1440 px, plus keyboard navigation, touch, zoom, long titles, and reduced motion. Playback controls need a separate landscape check.

## Settings

Keep the Settings section navigation visible while the details pane scrolls. On narrower or shorter screens, put the section buttons in a horizontal row. Start each selected section at its top and remember the selected section per tab.

In Installed Addons, use the external-link icon for opening a URL in a new tab. Show the **Open** label on wide screens. Keep the shared warm keyboard focus outline and use a 44 px target on phones.

Apply playback changes immediately in the browser. Keep the player engine and core source as browser preferences. Sync profile playback changes to the account with the existing settings format, and keep pending edits locally until the account confirms them.

## Playback diagnostics

Now Playing and Quick Play share the Stats for nerds panel. It sits between the title bar and seek controls, scrolls independently, and keeps the player controls visible while open. Use the info button or **I** to toggle it. Close returns focus to the info button. Refresh readings only while the panel is open and the app is visible, and clear readings when the source changes.

The stream picker keeps add-on filters in the active profile’s saved order. Reserve a filter position as soon as each source is known. Show source activity on the filter and render each completed result group in the same order. Honor reduced-motion preferences for loading and result transitions.

Show the stream add-on reload action beside the results status after the initial load. Keep repeated activation from starting overlapping reloads. On the external playback card, give the selected player the primary action, with **Play in browser** beside it. Place the stream link and playlist download in the second row.
