// npm run shots [-- --all] captures the README or a full light/dark review set.
import { chromium } from 'playwright-core';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve, ROOT } from './serve.mjs';
import { frame } from './frame.mjs';

const all = process.argv.includes('--all');
const out = mkdtempSync(join(tmpdir(), 'bingo-musical-'));
console.log(out);
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome' });
const sizes = all ? [[360, 640], [390, 844]] : [[390, 844]];
async function capture(width, height, colorScheme) {
  const dir = all ? join(out, `${width}x${height}-${colorScheme}`) : out;
  mkdirSync(dir, { recursive: true });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: all ? 1 : 3,
    locale: 'es-ES', colorScheme, hasTouch: true, isMobile: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
  page.setDefaultTimeout(4000);
  page.on('pageerror', console.error);
  const shot = async (name) => {
    await page.evaluate(async () => { await document.fonts.ready; scrollTo(0, 0); });
    await page.screenshot({ path: join(dir, name + '.png') });
  };
  const goto = async (hash, selector) => {
    await page.goto(server.url + '?season=christmas#/' + hash);
    await page.waitForSelector(selector);
  };
  const click = (sel) => page.locator(sel).click();
  if (all) {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(server.url + '?intro&season=christmas');
    await page.waitForSelector('#intro');
    await page.waitForTimeout(1530);
    await shot('entrada');
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
  await goto('', '.hero');
  await page.evaluate(() => { Sound.setMuted(true); document.querySelector('#bubble').textContent = '¿Echamos una partida?'; });
  if (!all) await page.addStyleTag({ content: ':root { --top: 44px; }' });
  await shot('inicio');
  const id = await page.evaluate(() => App.edition().id);
  if (all) {
    await goto('ayuda', '.guide'); await shot('ayuda');
    await goto('dirigir', '.qr'); await shot('invitar');
  }
  await goto('tarjeta/' + id + '/494', '.player');
  const mark = (indices) => page.evaluate((ids) => ids.forEach((i) => document.querySelectorAll('.square')[i].click()), indices);
  if (all) await shot('tarjeta');
  await mark([0, 2, 3, 4, 5, 7, 11]);
  await shot('marcas');
  if (all) {
    const zoom = await page.addStyleTag({ content: ':root { font-size: 130% }' });
    await shot('marcas-130');
    await page.locator('.square').last().evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
    await shot('marcas-130-fin');
    await zoom.evaluate((el) => el.remove());
    for (const [action, name] of [['other', 'otra-tarjeta'], ['clear', 'borrar']]) {
      await click('[data-act=' + action + ']'); await shot(name); await click('.confirm .alt');
    }
    await click('#sing'); await page.waitForSelector('.win'); await shot('linea');
    await click('[data-act=resume]'); await page.waitForSelector('.player');
    await shot('hacia-bingo');
    await page.evaluate(() => {
      const key = 'marks.' + App.edition().id + '.494';
      App.save(key, { ...App.read(key), updated: Date.now() - 7 * 3600000 });
    });
    await click('.brand'); await click('[data-act=join]'); await shot('ayer');
    await click('.confirm .alt'); await page.waitForSelector('.player');
    await mark([1, 6, 8, 9, 10]);
    await shot('completa');
    await click('#sing'); await page.waitForSelector('.share-btn'); await shot('bingo');
    await click('.share-btn'); await page.waitForSelector('.kit-sh-img', { timeout: 15000 }); await shot('compartir');
    await click('.kit-sheet-x');
    await click('[data-act=resume]'); await page.waitForSelector('.player'); await shot('tras-bingo');
    await click('.brand'); await click('[data-act=join]'); await shot('repetir');
    await click('.confirm button:last-child'); await page.waitForSelector('.player');
  }
  const game = async (drawn) => page.evaluate((drawn) => {
    const { id, songs, fingerprint } = App.edition();
    const card = Bingo.card(494, songs.length);
    const order = [...card, ...songs.map((s) => s.n).filter((n) => !card.includes(n))];
    App.save('game.' + id, { order, drawn, fingerprint, opened: [] });
  }, drawn);
  if (all) {
    await goto('jugadores', '.roster'); await shot('sin-jugadores');
    await page.evaluate(() => App.save('players.' + App.edition().id, ['Abuela', 'Álvaro', 'Bea', 'Carlos', 'Lucía', 'Maximiliano', 'Tía Mari Carmen', 'Óscar', 'Zoe', 'Papá', 'Marta', 'Hugo'].map((name, i) => ({ name, number: 494 + i }))));
    await goto('ayuda', '.guide'); await goto('jugadores', '.roster'); await shot('jugadores');
    await page.locator('.person').nth(6).click(); await shot('cambiar-jugador');
    await goto('dirigir', '.start'); await shot('invitar-jugadores');
    await goto('ayuda', '.guide');
  }
  await game(8);
  await goto('dirigir', '.spotify'); await shot('dirigir');
  if (all) {
    await page.locator('.spotify').evaluate((link) => link.addEventListener('click', (e) => e.preventDefault(), { once: true }));
    await click('.spotify'); await shot('siguiente');
    await click('.restart'); await shot('nueva-partida'); await click('.confirm .alt');
    await click('summary'); await page.locator('summary').evaluate((e) => e.scrollIntoView());
    await page.screenshot({ path: join(dir, 'historial.png') });
    await click('[data-act=invite]'); await page.waitForSelector('.qr'); await shot('codigo');
    await click('.kit-sheet-x');
    for (const [drawn, name] of [[2, 'faltan'], [8, 'linea-buena'], [12, 'bingo-bueno']]) {
      await game(drawn);
      await goto('comprobar', '.check');
      await page.fill('input#number', '494');
      if (drawn === 2) await shot('comprobar');
      await click('.check button'); await shot(name);
      if (drawn === 8) {
        await click('[data-act=award]'); await shot('linea-concedida');
        await click('[data-act=another]'); await page.fill('input#number', '494');
        await click('.check button'); await shot('falso-bingo');
      }
      await click('[data-act=another]');
    }
    const total = await page.evaluate(() => App.edition().songs.length);
    await game(total);
    await goto('dirigir', '.host'); await shot('fin');
    await click('.restart'); await click('.confirm .btn:not(.alt)'); await shot('segunda-partida');
    await page.evaluate(() => {
      const game = 'game.' + App.edition().id, marks = 'marks.' + App.edition().id + '.494';
      for (const key of [game, marks]) App.save(key, { ...App.read(key), fingerprint: 'old' });
      App.route();
    });
    await shot('lista-nueva');
    await goto('tarjeta/' + id + '/494', '.player'); await shot('sin-marcas');
    await goto('news', '.kit-news-item'); await shot('novedades');
    await goto('changelog', '#clog h3'); await shot('cambios');
    await goto('', '.hero'); await click('.kit-more-btn'); await shot('mas');
    await click('.kit-sheet-x');
    await click('#installBtn');
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.screenshot({ path: join(dir, 'instalar.png') });
  }
  await page.close();
}
try {
  for (const [w, h] of sizes) for (const mode of all ? ['light', 'dark'] : ['light']) await capture(w, h, mode);
} finally { await browser.close(); await server.close(); }
if (!all) await frame(join(ROOT, 'docs', 'phones.png'), ['inicio', 'marcas', 'dirigir'].map((n) => ({ file: join(out, n + '.png') })));
