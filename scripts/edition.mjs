// Makes an edition from a song list: node scripts/edition.mjs <list.txt> <edition-id> "<Edition name>" <playlist URL> [export.md]
// One song per line in the list: Title as Spotify writes it|Artists|Spotify track id
// Songs are sorted alphabetically by the title shown on the cards, and numbered in that order.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Titles the automatic tidy-up cannot get right.
const SHOWN = {
  'SUPERESTRELLA': 'Superestrella',
  'Waka Waka (Esto es Africa) (feat. Freshlyground)': 'Waka Waka (Esto es África)',
  'LA GRACIOSA': 'La Graciosa',
  'Pajaros de Barro': 'Pájaros de Barro',
  'Un Beso Y Una Flor - Remastered 2016': 'Un Beso y Una Flor',
  'Escandalo': 'Escándalo',
  'mariposas': 'Mariposas',
  'DESPECHÁ': 'Despechá',
  'LAS BABYS': 'Las Babys',
  'Bajo El Mar "La Sirenita"': 'Bajo El Mar',
  '6 DE FEBRERO': '6 de febrero',
  'capaz (merengueton)': 'Capaz (merenguetón)',
  'CAFé CON RON': 'Café con Ron',
  'Sera Porque Te Amo': 'Será Porque Te Amo',
};
const tidy = (t) => SHOWN[t] || t
  .replace(/\s*\((?:feat\.|con |De ")[^)]*\)/g, '')
  .replace(/\s+-\s+(?:Remastered.*|Spanish Version|Coro Infantil)$/, '')
  .trim();

const [list, id, name, playlist, md] = process.argv.slice(2);
if (!playlist) { console.error('usage: node scripts/edition.mjs <list.txt> <edition-id> "<Edition name>" <playlist URL> [export.md]'); process.exit(1); }

const songs = readFileSync(list, 'utf8').trim().split('\n').map((line) => {
  const [full, artist, spotify] = line.split('|');
  if (!full || !artist || !/^\w{22}$/.test(spotify)) throw new Error(`bad line: ${line}`);
  return { title: tidy(full), full, artist, spotify };
});
for (const field of ['title', 'spotify']) {
  if (new Set(songs.map((s) => s[field])).size !== songs.length) throw new Error(`two songs with the same ${field}`);
}
const order = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const key = (t) => t.replace(/[^\p{L}\p{N} ]/gu, ''); // word by word: "Un Beso" goes before "Una rosa"
songs.sort((a, b) => order.compare(key(a.title), key(b.title)));
const numbered = songs.map((s, i) => ({ n: i + 1, ...s }));

const out = join(ROOT, 'data/editions', `${id}.json`);
mkdirSync(dirname(out), { recursive: true });
const head = JSON.stringify({ id, name, playlist }, null, 1).slice(0, -2);
writeFileSync(out, `${head},\n "songs": [\n${numbered.map((s) => `  ${JSON.stringify(s)}`).join(',\n')}\n ]\n}\n`);
if (md) {
  writeFileSync(md, `# Bingo Musical · ${name}\n\n${numbered.length} songs in alphabetical order. Playlist: ${playlist}\n\n`
    + numbered.map((s) => `${s.n}. **${s.title}** · ${s.artist} · [Spotify](https://open.spotify.com/track/${s.spotify})`).join('\n') + '\n');
}
console.log(numbered.map((s) => `${s.n} ${s.title}`).join('\n'));
