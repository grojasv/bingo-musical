# Bingo Musical 1.1

A Spanish-only phone game for a group in the same room. The host supplies the music and checks claims. There is no shared session, sign-in or server. A QR code opens the public app address on a second phone. Independent phones can pick the same number. In that case one player can choose «Otra tarjeta» before play.

## Design and scope

The family should be able to play without an explanation, from children to grandparents. Keep the text short and the two main choices prominent. Spanish is the only language, by the owner's decision. There is no language switch, printed card, host card, or choice of card size or game length.

The chosen design is «La cinta». Cinta is an orange cassette whose reels are eyes. Use teal, navy and orange, cassette labels with the number above a handwritten title, and highlighter yellow for marks. The host sees the song number, title and artist on the cassette. Use local fonts and assets, including a locally generated QR code with its encoder's licence. Respect reduced motion for the intro, mascot and celebrations.

The floor is 360×640 in portrait. All twelve squares and the main action must fit at normal text size. Keep long titles whole, including «The Ketchup Song (Aserejé)», «All I Want for Christmas Is You», «Girls Just Want to Have Fun» and «Waka Waka (Esto es África)». Check both themes, including 390×844, and test enlarged text at 130% on the smaller phone and 160% on the larger one. Enlarged text may scroll vertically. On the player card the song grid scrolls independently so the call stays visible without covering a square.

## Flow

Ignore touch activations for 500 ms after a screen or sheet changes. Ignore a repeat tap on the same square for 400 ms. Different squares respond immediately.

- `#/` shows Cinta, the name, the edition, «Quiero una tarjeta», «Dirigir la partida» and the three steps at `#/ayuda`. Only show the picker when the index has multiple editions.
- `#/tarjeta/<id>/<number>` is a four-row card. The first visit chooses a random integer from 100 through 999. The hub reopens the most recent card for this edition. Changing a marked card asks first, as does clearing all marks.
- If marks are more than six hours old, joining from the hub offers «Tarjeta nueva» first, then «Seguir». After singing bingo it offers «Jugar otra vez» (the same card, no marks) before both. A new card always gets a different number and starts clean. Continuing renews the six-hour window. A reload or direct card link resumes immediately. The number and the card share one history entry so Back after «Otra tarjeta» cannot restore an old card.
- A tap toggles a song. Any horizontal row of three enables línea. «Ya han cantado línea» skips a late línea quietly. After either choice, show the remaining count and «Ver número» until all twelve enable bingo. Losing the last complete row, clearing marks or switching to a new card resets this progress. `/cantar` shows the number in giant type and a celebration. Only bingo offers a Kit.share preview. After singing bingo, «Jugar otra vez» becomes the main action. Players can still return, show the number or correct marks. A player's marks are claims, never proof.
- `#/dirigir` starts with the invitation. The first draw shuffles the whole edition independently of the cards. The current song counts immediately. Opening Spotify is a separate tap and never draws. A short lockout guards the next button. Undo moves back one position. The next draw then returns the same song. A confirmed new game starts at zero, clears the línea award, keeps the player list and asks everyone to keep their card and tap «Borrar marcas». The draw order is new, so the same cards make a new game. During play the invitation tells the host how to help a late arrival catch up.
- Show the public address alongside the QR, the draw count and the played list during play. Read the total from the edition. Spotify Premium plays the music. Open `https://open.spotify.com/track/<id>` in the same tab, saving the attempt first. For an opened song, reveal `spotify:track:<id>` as a fallback and highlight «Siguiente canción» in place if another song remains. Undo restores that song's emphasis too.
- `#/jugadores` is the host's optional player list, open before and during play. Players say their name and card number aloud and the host types them. The list is one column, always alphabetical (Spanish order, ignoring case and accents). A repeated number or name is refused with the reason. Tapping a name corrects or removes it. «Vaciar la lista» asks first. Never show who is close to winning, by the owner's decision.
- `#/comprobar` lists those players to tap, and takes three digits for anyone else. The host reconstructs the card and marks only the drawn prefix, including the current song. Bingo takes priority. Show the one-based draw when the first row or the whole card was completed, even when checked later. Until línea is awarded, report the closest row or show the complete row verdict with the missing bingo count and «Dar la línea». Only awarding the row or finding a real bingo celebrates. After the award, judge bingo alone, with a quiet missing count on failure. «Deshacer línea» reverses the award independently of song undo. The host can check another number or resume the game.

## Permanent card mapping

A song is its one-based alphabetical number `n`. Never reorder or change the size of a released edition. Give a revised list a new id. For a pool of N songs the deal repeats the shuffled deck until it ends exactly at a card boundary, after N / gcd(N, 12) cards. The next group gets a fresh shuffle. Group seeds start at 1 for card 100. Mulberry32 drives a descending Fisher–Yates shuffle of 1 through N. Deal twelve consecutive numbers, left to right, top to bottom. This balances frequencies to within one over the entire range. The permanent reference implementation is `bingo.js`. Card 147 of each released list is pinned in the Node tests.

## Data

`data/editions.json` is an ordered array of the playable edition ids. A revised list replaces the old id there, and the old file stays unchanged in the folder: `nochevieja-2026` (57 songs) replaced `navidad-2026` (60 songs) in 1.3.0. Its name, «Nochevieja 2026», lets the group check that every phone has the new list. Each `data/editions/<id>.json` has `id`, `name`, `playlist` and `songs`. Each song has `n`, display `title`, original `full`, `artist` and a Spotify track id in `spotify`. No music ships with the app.

`data/lines.json` maps each intent to a Spanish pool under `es`. News is newest first, with an increasing integer id, version, ISO date, emoji and text under `es`.

## Device state

All keys share the prefix `bingo-musical.`. The selected id is `edition` and the last number is `card.<id>`. The app writes each change synchronously.

- `marks.<id>.<number>` holds the array of song numbers in `marks`, `lineDone`, `bingoDone` and `updated` in milliseconds since the Unix epoch. The call flags record player actions. Unmarking clears the bingo flag. Open tabs refresh from storage events and reread the saved card before changing marks.
- `game.<id>` holds a permutation in `order`, a cursor in `drawn` and the song numbers opened in Spotify in `opened`. The booleans `lineWon` and `restart` record the host’s award and whether this game started through «Nueva partida». Absent flags default to false.
- `players.<id>` holds the host's list as `{ name, number }` items. It survives new games and list changes, and never leaves the phone except in the player's own backup.
- Marks and games include `fingerprint`, the base-36 FNV-1a 64-bit checksum of the concatenated 22-character Spotify ids in order. A missing or different fingerprint resets that save with a single message, even if the song count matches. Display title and artist corrections preserve play.

If storage is unavailable, the current page keeps a temporary copy and warns the player. Clearing site data removes saved play. Keep personal information and private source lists out of the public repository.

The kit handles backup, mute, speech, updates and the intro. The card and host screens (QR, song and checker) request a wake lock while visible. Game routes defer update reloads. A successful service worker installation caches all indexed editions, fonts, scripts and UI. Cinta's recorded clips use the kit's separate cache with device speech fallback.
