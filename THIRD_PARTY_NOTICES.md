# Third-party notices

| Material | Upstream and notice |
| --- | --- |
| Local playback option in `public/element.js` | The tracked browser bundle is based on [movi-player](https://github.com/mrujjwalg/movi-player). It differs from the npm release file. [Apache 2.0 license supplied in the npm package](licenses/movi-player.txt) |
| Compatibility patches under `patches/playsvideo/` and `patch-playsvideo.js` | [PlaysVideo](https://github.com/kzahel/playsvideo) by Kyle Graehl. [MIT notice supplied in the npm package](licenses/playsvideo.txt) |

Other npm dependencies and their licenses are listed in [package-lock.json](package-lock.json) and in their installed packages. The vendored movi-player build includes WebAssembly media components. Confirm the exact build provenance and bundled component notices before redistributing it as a release artifact. The notices above apply to the named dependencies.
