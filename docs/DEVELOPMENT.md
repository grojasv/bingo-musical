# Development

Use Node and Google Chrome. The app has no build step. Run `npm install` once, then `npm start` and open http://localhost:8779/. Use `?intro` to replay the entrance and `?season=christmas` to see the hat.

## Files

- `app.js` starts the kit, loads the edition index and content, then routes. `game.js` provides the shared card markup, help and actions. `player.js`, `roster.js` (the player list) and `host.js` own their respective flows.
- `bingo.js` is a DOM-free UMD module used by Node and the browser. The mapping and persistence contract are in [SPEC.md](../SPEC.md).
- `mascot.js`, `fx.js`, `sound.js` and `style.css` provide Cinta, motion, audio and the two themes. Use `npm run speech` after changing the lines. See [Speech](SPEECH.md).
- `app.json` defines the identity. Run `node kit/tools/app-json.mjs --write` after a change. The [kit](https://github.com/grojasv/rvlabs-skeleton/blob/main/docs/KIT.md) is vendored intact.
- Rubik Variable and Gochi Hand are Latin WOFF2 subsets from Fontsource 5.3.1. The OFL licences are in `fonts/`. The unmodified browser distribution of qrcode-generator 2.0.4 and its MIT licence are in `vendor/`. All are served locally.

## Add an edition

Create `data/editions/<id>.json` and append that id to `data/editions.json`. Use a new lower-case id with dashes. The picker appears automatically with the second edition. The service worker reads the same index on install. Keep released editions immutable. For a revised playlist, make a new edition and replace the old id in the index instead of appending.

To prepare a file from a private UTF-8 list of `title|artist|Spotify track id` lines, run
`node scripts/edition.mjs raw/list.txt fiesta "Fiesta" "<playlist URL>"` with an unused id. Review the titles and ordering before release. Never commit the private list.

## Verify

`npm test` runs the validators, kit integrity checks, recording checks, Node rules, voice tests and real Chrome tests in sequence. To isolate a browser test use `ONLY=game node scripts/test-browser.mjs`. Use one browser run at a time.

The size matrix covers 360×640, 390×844, 412×915 and 1280×720, light and dark. Enlarged text uses 130% at the floor and 160% at 390×844. Landscape phones show the kit rotation prompt. Check the current edition's longest titles, especially at the floor.

`npm run shots -- --all` writes review PNGs to a fresh temporary directory. `npm run shots` rebuilds the README image from three 390×844 views. Use `npm run icons` and `npm run og` for the mascot assets. Inspect generated files before committing.

## Release

Keep the version in `app.js`, `CHANGELOG.md` and the service worker cache in sync. Add player-facing changes to `data/news.json`. Include new local assets in `SHELL`. Release an edition change with a new cache version so installed copies pick up the new list. Use `node kit/tools/release.mjs --patch --note "…"` for a patch.
