# Nuvio design

Nuvio is a dark, artwork-led media library. The dashboard puts film and series artwork first. Library and Settings use quieter surfaces that make scanning and changing state easy.

## Visual language

- Use the charcoal shells and surfaces in `src/app/globals.css`, near-white text for titles and primary actions, and muted grey for supporting text. Keep the warm accent for branding, focus, and selected emphasis. Reserve green for acknowledged cloud state and red for a specific error or destructive action.
- Use the existing system font stack, with a clear page heading and shorter line lengths for explanations. Keep media badges secondary to titles and control labels.
- Use 12 px for controls, 16 px for cards, and 24 px for large dialog panels. When edges are deliberately concentric, subtract the actual padding and border from the outer radius. The Add to Library result row uses a 16 px outer radius and an 11 px inset for its thumbnail. Use circles and pills for their own visual roles.
- Keep buttons' layout and focus rings in place. The shared press treatment compresses the inner content to 98% over 90 ms and releases over 200 ms. Native keyboard activation drives the same action. Reduced motion disables the scale and uses tonal feedback.

## Layout and interaction

- Below 640 px, use the bottom navigation and account entry with space for safe-area insets. Use the compact rail at 640–1023 px and the labelled sidebar from 1024 px.
- Keep filters, search, and sorting available when the Library toolbar wraps. Offer poster actions on touch, mouse hover, and keyboard focus. Each icon-only control needs an accessible name.
- Keep a visible focus ring. Dialogs have a named panel, focus containment, Escape handling, and return focus to their trigger. Prefer a 44 px hit area for primary touch controls.
- Show loading, empty, and error states in the affected area. In Library, describe where a save lives and whether it has been acknowledged. Keep TorBox Cloud a separate tab.

Check the real flows at 390, 768, and 1440 px, plus keyboard navigation, touch, zoom, long titles, and reduced motion. Playback controls need a separate landscape check.

## Settings

Keep the Settings section navigation visible while the details pane scrolls. On narrower or shorter screens, put the section buttons in a horizontal row. Start each selected section at its top and remember the selected section per tab.

Apply playback changes immediately in the browser. Keep the player engine and core source as browser preferences. Sync profile playback changes to the account with the existing settings format, and keep pending edits locally until the account confirms them.

## Playback diagnostics

Now Playing and Quick Play share the Stats for nerds panel. It sits between the title bar and seek controls, scrolls independently, and keeps the player controls visible while open. Use the info button or **I** to toggle it. Close returns focus to the info button. Refresh readings only while the panel is open and the app is visible, and clear readings when the source changes.

The stream picker keeps add-on filters in the active profile’s saved order. Reserve a filter position as soon as each source is known. Show source activity on the filter and render each completed result group in the same order. Honor reduced-motion preferences for loading and result transitions.
