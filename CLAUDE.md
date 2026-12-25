# Aisle Be There

Tap to hop up the aisle, and swipe to dodge the wedding party. One of the three games on the [Wedding Arcade](https://github.com/calebleungg/wedding-arcade) menu; that repo's `CLAUDE.md` covers how the four repos fit together.

- **Code:** `index.html` (page and styles) and `game.js` (everything else, drawn on a canvas). No build step, no dependencies.
- **Edit first:** the `CONFIG` block at the top of `game.js` holds the names, faces, guests, milestone banners and game-over messages. Give a guest a `name` and the game-over screen names them.
- **Deploy:** GitHub Pages serves `main` at https://calebleungg.github.io/aisle-be-there/. Merging to `main` is live for guests within a minute or two.
- **Leaderboard:** scores are saved under `/aisle` in the shared Firebase database. These are guests' real scores, so never send test scores to it.
- **Test:** with the four repos checked out side by side, run `node ../wedding-arcade/tools/smoke.js`.
- **Test links:** `?demo` plays itself and never sends a score. Add `&nobot` to play by hand, or `&warp=120` to start 120 rows in.

## Guest faces

`tools/cutout.swift` cuts a head out of a photo. It only runs on a Mac; its usage is at the top of the file. The guest faces in `tiers-of-joy` are copies of these, so add a new guest to both games.
