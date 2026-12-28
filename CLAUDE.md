# Bingo Musical: project rules

A Spanish-only musical bingo game for phones. Cinta is a cassette with a face. Plain HTML/CSS/JS, no build step, relative paths at https://bingo.rvlabs.app/. Read [SPEC.md](SPEC.md) for the permanent deal, storage and decisions and [Development](docs/DEVELOPMENT.md) for tooling. The shared [RV Labs conventions](https://github.com/grojasv/rvlabs-skeleton/blob/main/docs/CONVENTIONS.md) apply except for multilingual UI. Do not edit the vendored kit.

## Files
- `app.json`: what the app is (id, names, colours, URLs, birthday, the mascot's costume anchors). `node kit/tools/app-json.mjs --write` writes the places that repeat it.
- `index.html`, `style.css`: the shell and the look (tokens on `:root`, light and dark). `kit/intro.js` in `<head>` decides the intro before the first paint.
- `app.js`: the core as `window.App` (storage, data, router, mascot lines, the hub) on the kit (languages, footer, install, What's new, updates). **`VERSION` here must match `CHANGELOG.md` and `CACHE` in `sw.js`.**
- `kit/` is shared with the other apps and updated by the kit workflow.
- `game.js` holds shared controls and help. `player.js`, `roster.js` (the host's players) and `host.js` register routes and actions.
- Pure rules are UMD files with no DOM, tested in `scripts/test.mjs`: `bingo.js`.
- `fx.js`: effects only (intro, bursts, eyes). Never changes data; everything is skipped with `prefers-reduced-motion`. `?intro` forces the intro.
- `mascot.js`: Cinta as SVG (`Mascot.svg(pose)`, `Mascot.head(pose)`), UMD so the scripts reuse it.
- `sound.js`: `Sound.play(name)` (the kit's palette, `kit/sound.js`: Cinta's jingle from `app.json` `sound`, success, error, win, notice, pop; moments only,
  never ordinary taps) and `Sound.speak(text, lang)` (a line waits for a jingle). One mute for sound, voice and vibration. The voice is `kit/speech.js`: recorded clips in `speech/`
  (`npm run speech` after changing a line), the phone's voice for the rest. See `docs/SPEECH.md`.
- `data/lines.json`, `data/news.json`, `data/editions.json`, `data/editions/<id>.json`: all the content. Formats in `SPEC.md`.
- `raw/`: private source material, if any. **Gitignored. Never commit or publish it.**

## Content rules
- Spanish is the source language and the only supported language. No language switch. Keep the deal and the order of any released edition.
- Mascot lines are spoken: 12 words at most, no emoji, no symbols, no digits.
- Content items have stable numbers (`n`), never reused or renumbered.
- No medical, nutrition or money advice.

## Rules
- `npm test` must pass before every commit: the kit check, the app.json check, `validate.mjs`, `test.mjs` and `test-browser.mjs` (real Chrome through playwright-core; `npm install` once). CI runs the same (`.github/workflows/test.yml`).
- Every rule change in a pure file gets a test. Every new screen gets a browser test, including the sizes below.
- Everything that needs a user gesture (sound, speech) happens inside a tap.
- Anything that must not be cut by an update reload calls `App.busy(true)` and then `App.busy(false)`.
- Everything on the phone is in `localStorage` under `bingo-musical.*` through `App.store`.
- Phones are upright (conventions § 10): on its side a phone sees `kit/turn.js`, so no sideways phone layouts. Smallest supported screen: 360×640. The browser test checks 360×640, 390×844, 412×915 and 1280×720 (tablets, computers), light and dark, text at 130 % on 360×640 and 160 % on 390×844. Look at 360×640 and 390×844 after any UI change. Run with `npm start` (port 8779).
- Release: `VERSION` in `app.js`, a new section on top of `CHANGELOG.md` (Keep a Changelog + SemVer), `CACHE` in `sw.js` (`bingo-musical-<version>`),
  a line in `data/news.json` when a player would notice, new files in `SHELL`. All in the same commit as the change.
- Icons and `docs/mascot.svg` come from `npm run icons` (the kit's one recipe, `kit/tools/icons.mjs`; the family rules for mascots, icons and the name under the icon are in the [RV Labs conventions](https://github.com/grojasv/rvlabs-skeleton/blob/main/docs/CONVENTIONS.md) § 8), the link preview from `npm run og`, `docs/phones.png` from `npm run shots`. Never edit them by hand; look at them after.
- Tooling is Node and Google Chrome only: no uv, no Python tools.
- Commits use the GitHub noreply email (repo-local git config), never a work address.
- Releases: `node kit/tools/release.mjs --patch|--minor --note "…"` bumps `VERSION`, `CACHE` and the CHANGELOG in one go.
- The public URL and `CNAME` agree with `app.json`. Preserve the shared kit-update workflow.
