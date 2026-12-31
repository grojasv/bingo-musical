// The app in a real browser (Google Chrome through playwright-core): node scripts/test-browser.mjs
// Needs `npm install` once (dev tooling only: the app itself has no dependencies) and Google Chrome.
// Covers the intro, Spanish-only shell, player and host, backup, share card, updates and offline.
// smallest supported screen (docs/CONVENTIONS.md § 10): nothing cut off at 360×640, 390×844, 412×915 and on a tablet or computer
// (1280×720), light and dark; the main action on screen without scrolling at 360×640; text at 130 % on 360×640
// and 160 % on 390×844; a phone on its side gets the turn-your-phone screen (640×360, 844×390). Any page error fails the test.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { serve, ROOT } from './serve.mjs';

let chromium;
try { ({ chromium } = await import('playwright-core')); } catch { console.error('playwright-core is missing: run `npm install` first'); process.exit(1); }

const ID = readFileSync(join(ROOT, 'app.js'), 'utf8').match(/const ID = '([^']+)'/)[1];
const STORE = readFileSync(join(ROOT, 'app.js'), 'utf8').match(/const STORE = '([^']+)'/)[1]; // the storage prefix
const VERSION = readFileSync(join(ROOT, 'app.js'), 'utf8').match(/const VERSION = '([^']+)'/)[1];
let bumped = false; // the update test flips this to serve a newer sw.js
const server = await serve({ rewrite: (file, body) => (bumped && file === '/sw.js' ? body.toString().replace(/const CACHE = '([^']+)'/, "const CACHE = '$1-next'") : body) });
const URL_ = server.url;
const browser = await chromium.launch({ channel: 'chrome', ignoreDefaultArgs: ['--disable-back-forward-cache'] });

let passed = 0, failed = 0;
// text: the player's text size in per cent (130 = 130 %): the browser's default font size, as a text-size setting sets it.
// It reaches what the app sizes in rem/em (so the app writes its font sizes in rem/em, not px, on html and body).
// screen: the phone's own size when the window is smaller (the keyboard is open). sideways: the page is played sideways on purpose.
// ONLY=<regular expression> runs only the tests whose name matches (while working on one feature).
async function test(name, { width = 390, height = 844, dark = false, motion = 'no-preference', sw = false, setup, text = 100, screen, sideways = false } = {}, fn) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  const ctx = await browser.newContext({ viewport: { width, height }, screen, colorScheme: dark ? 'dark' : 'light', reducedMotion: motion, locale: 'es-ES', hasTouch: true, serviceWorkers: sw ? 'allow' : 'block' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  // Intro coverage has its own tests. Other cases resume an already-open session.
  if (!/intro|turn:|reduced motion/.test(name)) {
    await page.addInitScript((id) => {
      if (location.protocol === 'http:') sessionStorage.setItem(id + '.intro', '1');
    }, ID);
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // Muted, so the test makes no noise; the first-paint probe records what the first frame would show.
  await page.addInitScript(([id, s]) => {
    try {
      if (!sessionStorage.getItem('test.init')) { sessionStorage.setItem('test.init', '1'); localStorage.setItem(`${id}.mute`, 'true'); for (const [k, v] of Object.entries(s || {})) localStorage.setItem(`${id}.${k}`, JSON.stringify(v)); }
    } catch { /* about:blank and data: pages have no storage */ }
    // The first frame that can show the hub's top bar. A frame can run before <html> or .top exist, while the blocking
    // kit/intro.js in <head> still loads, or before a stylesheet has loaded: nothing of the app can be painted then (a pending
    // stylesheet blocks rendering), so such a frame is skipped; on a busy runner it read .top unstyled and failed the test (1.3.2).
    const probe = () => {
      const top = document.documentElement && document.querySelector('.top');
      if (!top || [...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => !l.sheet)) { requestAnimationFrame(probe); return; }
      window.__firstFrame = { intro: document.documentElement.classList.contains('kit-intro'), hubShown: getComputedStyle(top).visibility !== 'hidden' };
    };
    requestAnimationFrame(probe);
  }, [STORE, setup]);
  if (sideways) await page.addInitScript(() => new MutationObserver((_, o) => { if (document.documentElement) { document.documentElement.dataset.sideways = ''; o.disconnect(); } }).observe(document, { childList: true }));
  if (text !== 100) await (await ctx.newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: Math.round(16 * text / 100), fixed: Math.round(13 * text / 100) } });
  try {
    await fn(page, ctx);
    assert.deepEqual(errors, [], 'page errors');
    passed++;
  } catch (e) { failed++; console.error(`✗ ${name} (${width}×${height}${dark ? ' dark' : ''}${text !== 100 ? ` text ${text} %` : ''})\n  ${e.message.split('\n').slice(0, 8).join('\n  ')}`); }
  await ctx.close();
}

// ---------- helpers ----------
const playing = (page) => page.evaluate(() => document.documentElement.classList.contains('kit-intro'));
const stored = (page, k) => page.evaluate(([id, key]) => JSON.parse(localStorage.getItem(`${id}.${key}`)), [STORE, k]);
async function hub(page, url = URL_) { // open the app and wait until the intro (if any) is over
  await page.goto(url);
  await page.locator('.hero').waitFor({ state: 'attached' });
  await page.waitForFunction(() => !document.documentElement.classList.contains('kit-intro') && !document.getElementById('intro'), null, { timeout: 4000 });
}
// Every animation that ends has ended (docs/CONVENTIONS.md § 9, kit 1.6.1): a bubble measured during its entrance sits a few px off,
// a hat mid-jump is higher than at rest, confetti widens a card. Endless ones (Cinta's idle sway) and paused ones are left alone.
async function settle(page) {
  await page.evaluate(async () => {
    const running = () => document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime !== Infinity);
    for (let i = 0; i < 20; i++) {
      const r = running();
      if (!r.length) return;
      await Promise.all(r.map((a) => a.finished.catch(() => {})));
      await new Promise((ok) => requestAnimationFrame(ok));
    }
  });
}
// Nothing wider than the screen, nothing that leaves it sideways, and no text cut by its own box.
async function fits(page, selectors, where) {
  const bad = await page.evaluate((sels) => {
    const out = [], W = innerWidth;
    if (document.documentElement.scrollWidth > W + 1) out.push(`page is ${document.documentElement.scrollWidth}px wide, screen ${W}px`);
    for (const sel of sels) {
      const all = document.querySelectorAll(sel);
      if (!all.length) out.push(`${sel} is missing`);
      for (const e of all) {
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height) continue; // hidden at this size
        const text = `${sel} «${e.textContent.trim().slice(0, 24)}»`;
        if (r.left < -1 || r.right > W + 1) out.push(`${text} leaves the screen (${Math.round(r.left)} to ${Math.round(r.right)})`);
        const cs = getComputedStyle(e);
        if (e.scrollWidth > e.clientWidth + 1 && cs.overflow !== 'visible' && cs.textOverflow !== 'ellipsis') out.push(`${text} is cut (${e.scrollWidth}px in ${e.clientWidth}px)`);
      }
    }
    return out;
  }, selectors);
  assert.deepEqual(bad, [], where);
}
// The bottom nav must not hide the last thing on the page: scrolled to the end, the footer sits above it.
async function clearOfNav(page, where) {
  const gap = await page.evaluate(() => {
    scrollTo(0, document.documentElement.scrollHeight);
    const nav = document.getElementById('nav');
    return nav.hidden ? 1 : nav.getBoundingClientRect().top - document.querySelector('.foot .ver').getBoundingClientRect().bottom;
  });
  assert.ok(gap >= 0, `${where}: the footer is under the bottom nav (${gap}px)`);
}
const SHELL = ['.top', '.brand', '#muteBtn', '.foot .ver', '.nav a'];

// ---------- the smallest supported screen (docs/CONVENTIONS.md § 10) ----------
// Phones are upright: the floor is 360×640; 390×844 and 412×915 are the common ones. 1280×720 stands for every tablet and computer.
// Below the floor nothing is tested. A phone on its side has one screen, kit/turn.js's (below).
const SIZES = [[360, 640], [390, 844], [412, 915], [1280, 720]];
const cardUrl = URL_ + '#/tarjeta/nochevieja-2026/494';
const mark = (page, n) => page.locator('.square').evaluateAll((els, count) => els.slice(0, count).forEach((e) => e.click()), n);
async function win(page, n = 12) {
  await page.goto(cardUrl);
  await page.waitForSelector('.player');
  await mark(page, n);
  await page.click('#sing');
  await page.waitForSelector('.win');
}
async function everyScreen(page) {
  await hub(page);
  await settle(page);
  await fits(page, [...SHELL, '.hero', '.mascot', '.bubble', '.choices', '.choices .btn', '#installBtn'], 'hub');
  await clearOfNav(page, 'hub');
  await page.click('[href="#/ayuda"]');
  await page.waitForSelector('.guide');
  await fits(page, [...SHELL, '.guide li', '.btn'], 'guide');
  await page.goto(cardUrl);
  await page.waitForSelector('.player');
  await page.evaluate(() => document.fonts.ready);
  await fits(page, [...SHELL, '.square', '.square span', '#sing', '.tools'], 'card');
  assert.equal(await page.locator('.square').count(), 12);
  await mark(page, 3);
  await fits(page, ['#sing', '#line-action'], 'line or skip');
  await onScreen(page, '#sing', 'call line');
  await onScreen(page, '#line-action', 'skip line');
  await page.click('#line-action');
  await fits(page, ['#sing', '#line-action'], 'bingo progress');
  await mark(page, 3);
  for (const n of [3, 12]) {
    await win(page, n);
    await settle(page);
    await fits(page, [...SHELL, '.win', '.winning-number strong', '.win button'], 'winning card');
    await page.click('[data-act=resume]');
    await page.click('#clear');
    await page.click('.confirm button:last-child');
  }
  await page.goto(URL_ + '#/dirigir');
  await page.waitForSelector('.qr');
  await fits(page, [...SHELL, '.invite', '.qr svg', '.pair > *'], 'invitation');
  await page.evaluate(() => App.save('players.nochevieja-2026', ['Ana', 'Maximiliano Fernández', 'Tía Mari Carmen', 'Bea'].map((name, i) => ({ name, number: 200 + i }))));
  await page.click('[href="#/jugadores"]');
  await page.click('.person');
  await fits(page, [...SHELL, '.roster input', '#add', '#editing > *', '.person', '.person span', '.person b', '.roster > .btn', '#empty'], 'players');
  await page.click('.roster [href="#/dirigir"]');
  await page.click('#next');
  await fits(page, [...SHELL, '.tape', '.label h2', '.label p', '.pair > *', '.spotify', '.tools > *', '.history'], 'host');
  await page.click('[href="#/comprobar"]');
  await page.waitForSelector('.check');
  await fits(page, [...SHELL, '.person', '.person span', '.check', '#number', '.check button'], 'check');
  await page.fill('#number', '494');
  await page.click('.check button');
  await fits(page, [...SHELL, '.square', '.verdict', '.result .btn'], 'verdict');
  await page.goto(`${URL_}#/news`);
  await page.waitForSelector('.news li');
  await fits(page, [...SHELL, '.news li', '.news p'], 'What\'s new');
  await page.locator('a[href="#/changelog"]').click();
  await page.locator('#clog h3').first().waitFor();
  await fits(page, [...SHELL, '#clog', '#clog li'], 'changelog');
}
// The main action is on screen without scrolling: inside the viewport and above the bottom nav.
async function onScreen(page, sel, where) {
  const r = await page.evaluate((s) => {
    const nav = document.getElementById('nav'), b = document.querySelector(s).getBoundingClientRect();
    return { top: b.top, bottom: b.bottom, limit: nav && !nav.hidden ? nav.getBoundingClientRect().top : innerHeight, scrolled: scrollY };
  }, sel);
  assert.ok(r.scrolled === 0 && r.top >= 0 && r.bottom <= r.limit + 1, `${where}: ${sel} is not on screen without scrolling (${Math.round(r.top)} to ${Math.round(r.bottom)}, visible to ${Math.round(r.limit)})`);
}
for (const [width, height] of SIZES) for (const dark of [false, true]) {
  await test('screens fit: hub, card, host, results, What\'s new, changelog', { width, height, dark }, everyScreen);
}
await test('text at 130 % on the floor: screens fit', { width: 360, height: 640, text: 130 }, everyScreen);
await test('text at 160 % on 390×844: screens fit', { width: 390, height: 844, text: 160 }, everyScreen);
await test('one screen at the floor: main actions, every title at normal size', { width: 360, height: 640 }, async (page) => {
  await hub(page);
  await onScreen(page, '.choices .alt', 'hub');
  await page.goto(cardUrl);
  await page.waitForSelector('.player');
  await page.evaluate(() => document.fonts.ready);
  await onScreen(page, '#sing', 'card');
  await page.goto(URL_ + '#/dirigir');
  await page.waitForSelector('.qr');
  await page.click('#next');
  await onScreen(page, '#next', 'draw');
});

for (const [width, height, text] of [[360, 640, 100], [360, 640, 130], [390, 844, 160]]) {
  await test('every song label fits, even twelve copies of the tallest title', { width, height, text }, async (page) => {
    await page.goto(cardUrl);
    await page.waitForSelector('.square');
    const bad = await page.evaluate(async (scale) => {
      await document.fonts.ready;
      const out = [];
      for (const ed of App.data.editions) for (const { n, title } of ed.songs) {
        const grid = document.querySelector('.grid');
        grid.outerHTML = App.grid(ed, Array(12).fill(n), [], true);
        const box = document.querySelector('.square span');
        const r = document.createRange();
        if (box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1) out.push('overflow ' + title);
        const call = document.querySelector('#sing').getBoundingClientRect();
        if (call.bottom > innerHeight) out.push('off screen ' + title);
        if (scale === 100 && box.closest('.songs').scrollHeight > box.closest('.songs').clientHeight + 1) out.push('card scrolls ' + title);
        if (scale <= 130) for (const m of title.matchAll(/\S+/g)) {
          r.setStart(box.firstChild, m.index);
          r.setEnd(box.firstChild, m.index + m[0].length);
          if (r.getClientRects().length > 1) out.push('word split ' + m[0]);
        }
      }
      return out;
    }, text);
    assert.deepEqual(bad, []);
  });
}

// ---------- turn your phone (kit/turn.js, 1.8) ----------
const turnUp = (page) => page.evaluate(() => !!Kit.turn.up && !!document.querySelector('.kit-turn[open]'));
const cardUp = async (page) => { await page.goto(cardUrl); await page.locator('.player').waitFor(); };
for (const [width, height, text, dark, url] of [[640, 360, 100, false, ''], [640, 360, 130, true, '?season=christmas'], [844, 390, 100, true, '']]) {
  await test('turn: a phone opened on its side sees Cinta, the phone and the sentence, whole, in the three languages', { width, height, text, dark }, async (page) => {
    await page.goto(`${URL_}${url}`); // the intro is under it
    await page.locator('.kit-turn[open]').waitFor();
    if (url) await page.locator('.kit-turn .kit-costume-christmas').first().waitFor({ state: 'attached' });
    for (const lang of ['ca', 'es', 'en']) {
      const r = await page.evaluate((l) => {
        const p = document.querySelector('.kit-turn p'), box = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, innerWidth - b.right, innerHeight - b.bottom].map(Math.round); };
        p.textContent = Kit.STR.turnPhone[l];
        document.getAnimations().forEach((a) => a.cancel());
        const hat = document.querySelector('.kit-turn .kit-costume');
        return { out: [p, document.querySelector('.kit-turn-art'), document.querySelector('.kit-turn-mascot svg'), hat].filter(Boolean).map(box).filter((b) => b.some((x) => x < 0)), cut: p.scrollWidth > p.clientWidth + 1, px: parseFloat(getComputedStyle(p).fontSize), seen: getComputedStyle(p).visibility };
      }, lang);
      assert.deepEqual([r.out, r.cut, r.seen], [[], false, 'visible'], `${lang}: all of it is on the screen`);
      assert.ok(r.px >= 24, `${lang}: big letters (${r.px}px)`);
    }
  });
}
await test('turn: never on a computer or a tablet, nor on an upright phone whose keyboard makes the window short', { width: 1280, height: 480, screen: { width: 1280, height: 720 } }, async (page) => {
  await hub(page);
  assert.equal(await turnUp(page), false, 'a short window on a big screen');
});
await test('turn: an upright phone with the keyboard open is upright', { width: 360, height: 300, screen: { width: 360, height: 640 } }, async (page) => {
  await hub(page);
  assert.ok(await page.evaluate(() => matchMedia('(orientation: landscape) and (max-height: 500px) and (pointer: coarse)').matches), 'the window alone looks like a phone on its side');
  assert.equal(await turnUp(page), false);
});
await test('turn: played sideways on purpose: the whole app or page, and one moment from its own code', { width: 640, height: 360, sideways: true }, async (page) => {
  await hub(page);
  assert.equal(await turnUp(page), false, '<html data-sideways>');
  await page.evaluate(() => document.documentElement.toggleAttribute('data-sideways', false));
  await page.locator('.kit-turn[open]').waitFor(); // the moment is over and the phone is still on its side
  await page.evaluate(() => document.documentElement.toggleAttribute('data-sideways', true));
  await page.locator('.kit-turn').waitFor({ state: 'detached' });
});
await test('turn: the app rests while it is up and goes on where it was: signals, frames, scroll, focus, a sheet, no reload', { width: 360, height: 640 }, async (page) => {
  await cardUp(page);
  await page.locator('.square').first().click();
  await page.evaluate(() => {
    window.__same = 1; window.__log = []; window.__frames = 0;
    document.addEventListener('visibilitychange', () => __log.push(document.hidden === (document.visibilityState === 'hidden') ? `hidden ${document.hidden}` : 'the two disagree'));
    document.addEventListener('kit-turn', (e) => __log.push(`turn ${e.detail.up}`));
    document.addEventListener('click', () => __log.push('click'));
    (function loop() { window.__frames++; requestAnimationFrame(loop); })();
    document.body.style.cssText = 'display:block;height:auto'; // the card fits one screen: make this page scroll
    document.body.insertAdjacentHTML('beforeend', '<div id="box" style="height:400px;overflow:auto"><div style="height:800px"></div></div>');
    document.getElementById('box').scrollTop = 120;
    scrollTo(0, 260);
    document.getElementById('clear').disabled = false;
    document.getElementById('clear').focus({ preventScroll: true });
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // the scroll events
  await page.setViewportSize({ width: 640, height: 360 });
  await page.locator('.kit-turn[open]').waitFor();
  const at = await page.evaluate(() => window.__frames);
  await page.mouse.click(100, 100);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Tab');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // put away and taken out: no news
  await page.waitForTimeout(150);
  assert.ok(await turnUp(page), 'the back button does not close it');
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.kit-turn, body') && !document.activeElement.closest('main, .top, .nav')), 'the focus cannot reach the app');
  assert.ok(await page.evaluate(() => window.__frames) <= at + 1, 'no frames for the app');
  assert.equal(await page.evaluate(() => Kit.sound.play('jingle')), 0, 'and no sound');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.locator('.kit-turn').waitFor({ state: 'detached' });
  await page.waitForFunction((n) => window.__frames > n + 2, at);
  assert.deepEqual(await page.evaluate(() => [window.__same, scrollY, document.getElementById('box').scrollTop, document.activeElement.id, document.hidden, Object.hasOwn(document, 'hidden')]), [1, 260, 120, 'clear', false, false]);
  assert.equal(await page.locator('.square.marked').count(), 1, 'what she had picked is there');
  assert.deepEqual(await page.evaluate(() => __log), ['hidden true', 'turn true', 'hidden false', 'turn false'], 'one signal each way, and no tap reached the app');
  await page.evaluate(() => Kit.sheet.open({ title: 'x', body: 'y' }));
  await page.setViewportSize({ width: 640, height: 360 });
  await page.locator('.kit-turn[open]').waitFor();
  assert.ok(await page.evaluate(() => !!document.elementFromPoint(320, 300).closest('.kit-turn')), 'it is over an open sheet');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.locator('.kit-turn').waitFor({ state: 'detached' });
  assert.ok(await page.locator('.kit-sheet').isVisible(), 'and the sheet is still open after');
});

// ---------- the intro ----------
await test('intro: plays with no flash of the hub, a tap skips it, no replay, ?intro forces it, the hub works after', {}, async (page) => {
  await page.goto(URL_);
  await page.locator('#intro').waitFor();
  assert.ok(await playing(page), 'the intro plays when the app opens');
  const first = await page.evaluate(() => window.__firstFrame) ?? await (await page.waitForFunction(() => window.__firstFrame)).jsonValue();
  assert.ok(first.intro && !first.hubShown, `the first frame hides the hub (${JSON.stringify(first)})`);
  assert.equal(await page.locator('.top').evaluate((e) => getComputedStyle(e).visibility), 'hidden', 'the hub is hidden under the intro');
  await page.mouse.click(8, 600); // a tap anywhere
  assert.ok(!(await playing(page)), 'a tap skips the intro');
  await page.locator('#intro').waitFor({ state: 'detached', timeout: 600 });
  await page.reload();
  await page.locator('.hero').waitFor();
  assert.ok(!(await playing(page)) && !(await page.locator('#intro').count()), 'a reload in the same session does not replay it');
  await page.goto(`${URL_}?intro`);
  await page.locator('#intro').waitFor();
  assert.ok(await playing(page), '?intro forces the intro');
  await page.waitForFunction(() => !document.getElementById('intro'), null, { timeout: 3000 }); // it ends by itself, in about 2 s
  await page.locator('[data-act=join]').click(); // the hub works after the intro: nothing left on top of it
  await page.locator('.player').waitFor();
});
await test('intro: never on a deep link', {}, async (page) => {
  await page.goto(cardUrl);
  await page.locator('.player').waitFor();
  assert.ok(!(await playing(page)) && !(await page.locator('#intro').count()), 'no intro outside the hub');
});
await test('reduced motion: no intro even with ?intro, no bursts', { motion: 'reduce' }, async (page) => {
  await page.goto(`${URL_}?intro`);
  await page.locator('.hero').waitFor();
  assert.ok(!(await playing(page)) && !(await page.locator('#intro').count()), 'no intro with reduced motion');
  await page.goto(cardUrl);
  await win(page);
  assert.equal(await page.locator('.fx-bubble, .fx-star').count(), 0, 'no burst with reduced motion');
});

// ---------- players and host ----------
const wakeProbe = () => {
  window.locks = 0;
  Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
    window.locks++;
    return { release: async () => { window.locks--; } };
  } } });
};
await test('game: join, mark, reload, sing, draw the whole edition, undo and adjudicate', {}, async (page) => {
  await page.addInitScript(wakeProbe);
  await hub(page);
  await page.click('[data-act=join]');
  await page.waitForSelector('.player');
  assert.match(page.url(), /#\/tarjeta\/nochevieja-2026\/[1-9]\d\d$/);
  const number = Number(page.url().split('/').pop());
  const card = await page.locator('.square').evaluateAll((els) => els.map((e) => Number(e.dataset.n)));
  assert.equal(await page.evaluate(() => locks), 1);
  assert.equal(new Set(card).size, 12);
  await page.locator('.square').first().click();
  await page.locator('.square').first().click();
  assert.equal(await page.locator('.marked').count(), 0);
  await mark(page, 2);
  assert.ok(await page.isDisabled('#sing'));
  await page.reload();
  await page.waitForSelector('.marked');
  assert.equal(await page.locator('.marked').count(), 2);
  await page.click('[data-act=other]');
  await page.click('.confirm .alt');
  await page.locator('.square').nth(2).click();
  await page.click('#sing');
  await page.waitForSelector('.win');
  assert.equal(await page.innerText('.win h2'), '¡Línea!');
  assert.equal(await page.innerText('.win strong'), String(number));
  assert.ok(await page.locator('.fx-bubble').count() > 0);
  await page.click('[data-act=resume]');
  await page.waitForSelector('.player');
  await page.locator('.square:not(.marked)').evaluateAll((els) => els.forEach((e) => e.click()));
  await page.click('#sing');
  await page.waitForSelector('.share-btn');
  assert.equal(await page.innerText('.win h2'), '¡Bingo!');
  await page.click('[data-act=resume]');
  await page.click('#clear');
  await page.click('.confirm button:last-child');
  assert.equal(await page.locator('.marked').count(), 0);
  await page.click('[data-act=other]');
  await page.waitForFunction((n) => !location.hash.endsWith('/' + n), number);
  await page.click('.brand');
  await page.click('[href="#/dirigir"]');
  await page.waitForSelector('.qr svg');
  assert.equal(await page.evaluate(() => locks), 1);
  assert.equal(await page.innerText('.invite strong'), 'bingo.rvlabs.app');
  await page.click('#next');
  assert.ok(await page.isDisabled('#next'));
  const key = 'game.nochevieja-2026';
  const first = await stored(page, key);
  assert.equal(first.drawn, 1);
  const href = await page.getAttribute('.spotify', 'href');
  assert.equal(href, await page.evaluate((n) => 'https://open.spotify.com/track/' + App.edition().songs[n - 1].spotify, first.order[0]));
  await page.reload();
  await page.waitForSelector('.spotify');
  assert.deepEqual(await stored(page, key), first);
  await page.click('#next');
  await page.click('[data-act=undo]');
  assert.equal(await page.getAttribute('.spotify', 'href'), href);
  assert.deepEqual(await stored(page, key), first);
  const checkCard = async (expected) => {
    await page.click('[href="#/comprobar"]');
    await page.fill('#number', '01');
    assert.ok(await page.isDisabled('.check button'));
    await page.fill('#number', String(number));
    await page.click('.check button');
    assert.equal(await page.innerText('.verdict h2'), expected);
    assert.deepEqual(await page.locator('.square').evaluateAll((els) => els.map((e) => Number(e.dataset.n))), card);
    const game = await stored(page, key);
    assert.deepEqual(await page.locator('.marked').evaluateAll((els) => els.map((e) => Number(e.dataset.n))),
      card.filter((n) => game.order.slice(0, game.drawn).includes(n)));
    await page.click('.result a[href="#/dirigir"]');
    await page.waitForSelector('.spotify');
  };
  await checkCard('Todavía no hay línea');
  // Advance only the test clock between real draws after testing the debounce above.
  await page.clock.install();
  const firstLine = Math.min(...[0, 3, 6, 9].map((i) => Math.max(...card.slice(i, i + 3).map((n) => first.order.indexOf(n) + 1))));
  for (let i = 2; i <= first.order.length; i++) {
    await page.clock.fastForward(1100);
    await page.click('#next');
    assert.equal(Number(await page.innerText('.track-number')), first.order[i - 1]);
    if (i === firstLine) await checkCard('¡Línea buena!');
  }
  assert.ok(await page.isDisabled('#next'));
  assert.equal(await page.locator('.history li').count(), first.order.length);
  await checkCard('¡Bingo!');
  await page.click('.restart');
  await page.click('.confirm .alt');
  assert.equal((await stored(page, key)).drawn, first.order.length);
  await page.click('.restart');
  await page.click('.confirm button:last-child');
  await page.waitForSelector('.qr');
  assert.equal((await stored(page, key)).drawn, 0);
});
const marksKey = 'marks.nochevieja-2026.494', gameKey = 'game.nochevieja-2026';
// Use two independent touch sequences at the original coordinates. The second
// touch can land on an entirely different element after the first navigation.
async function doubleTap(page, locator, delay = 150) {
  const box = await locator.boundingBox();
  const tap = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await tap();
  await page.waitForTimeout(delay);
  await tap();
}
for (const [width, height] of SIZES.slice(0, 2)) {
  for (const delay of [60, 150, 350]) {
    await test('game: double tap join at ' + delay + ' ms', { width, height }, async (page) => {
      await hub(page);
      await page.evaluate(() => document.fonts.ready);
      await doubleTap(page, page.locator('[data-act=join]'), delay);
      await page.waitForSelector('.player');
      assert.equal(await page.locator('.marked').count(), 0);
    });
  }
  await test('game: double tap one square, mark neighbours instantly, correct later', { width, height }, async (page) => {
    await cardUp(page);
    await page.evaluate(() => document.fonts.ready);
    const squares = page.locator('.square');
    await doubleTap(page, squares.first());
    await squares.nth(1).tap();
    await squares.nth(2).tap();
    assert.equal(await page.locator('.marked').count(), 3);
    await page.waitForTimeout(420);
    await squares.first().tap();
    assert.equal(await page.locator('.marked').count(), 2);
  });
  await test('game: double tap sing keeps the number visible', { width, height }, async (page) => {
    await cardUp(page);
    await mark(page, 3);
    await page.evaluate(() => document.fonts.ready);
    await doubleTap(page, page.locator('#sing'));
    await page.waitForTimeout(100); // let the second hashchange run if the repeat escaped
    assert.ok(await page.isVisible('.winning-number'));
  });
  await test('game: double tap host stays on the QR', { width, height }, async (page) => {
    await hub(page);
    await page.evaluate(() => document.fonts.ready);
    await doubleTap(page, page.locator('[href="#/dirigir"]'));
    assert.ok(await page.isVisible('.qr'));
    assert.equal(await stored(page, gameKey), null);
  });
}
await test('game: same card in two tabs, even before a storage event arrives', {}, async (page, ctx) => {
  await cardUp(page);
  const other = await ctx.newPage();
  other.setDefaultTimeout(2500);
  await cardUp(other);
  await other.evaluate(() => addEventListener('storage', (e) => e.stopImmediatePropagation(), { capture: true, once: true }));
  await mark(page, 1);
  await other.locator('.square').nth(1).click();
  assert.equal((await stored(other, marksKey)).marks.length, 2);
  await page.waitForSelector('.square:nth-child(2).marked');
  await page.locator('.square').nth(2).click();
  await other.waitForSelector('#sing:enabled');
  assert.equal(await other.locator('.marked').count(), 3);
  await other.click('#line-action');
  await page.waitForFunction(() => document.querySelector('#sing').textContent.includes('para bingo'));
  await page.click('#clear');
  await page.click('.confirm .btn:not(.alt)');
  await other.waitForSelector('.marked', { state: 'detached' });
});
await test('game: Back after changing a card cannot reclaim the previous one', {}, async (page) => {
  await hub(page);
  await win(page, 3);
  await page.click('[data-act=resume]');
  await page.click('[data-act=other]');
  await page.click('.confirm .btn:not(.alt)');
  await page.waitForFunction(() => document.querySelector('#heading h1')?.textContent !== 'Tarjeta 494');
  const next = await stored(page, 'card.nochevieja-2026');
  assert.notEqual(next, 494);
  await page.goBack();
  await page.waitForSelector('.hero');
  assert.equal(await stored(page, 'card.nochevieja-2026'), next);
});
await test('game: second game after singing bingo', {}, async (page) => {
  await hub(page);
  await win(page);
  assert.equal(await page.innerText('.win .btn'), 'Jugar otra vez');
  await page.click('.win .btn');
  await page.click('.confirm .btn:not(.alt)');
  await page.waitForSelector('.player');
  assert.equal(await page.innerText('#heading h1'), 'Tarjeta 494');
  assert.equal(await page.locator('.marked').count(), 0);
  await mark(page, 12);
  await page.click('#sing');
  await page.click('[data-act=resume]');
  assert.equal(await page.innerText('.player .btn:enabled'), 'Jugar otra vez');
  await page.click('.brand');
  await page.click('[data-act=join]');
  assert.ok(await page.isVisible('.confirm'));
  assert.equal(await page.innerText('.kit-sheet h2'), '¿Sigues con la tarjeta 494?');
  assert.deepEqual(await page.locator('.confirm button').allInnerTexts(), ['Jugar otra vez', 'Tarjeta nueva', 'Seguir']);
  await page.click('.confirm button:first-child');
  await page.waitForSelector('.player');
  assert.equal(await page.locator('.marked').count(), 0);
  assert.equal(await page.innerText('#heading h1'), 'Tarjeta 494');
  await mark(page, 12);
  await page.click('#sing');
  await page.click('[data-act=resume]');
  await page.click('#other');
  assert.equal(await page.innerText('.kit-sheet h2'), '¿Cambias de tarjeta? Perderás las marcas.');
  await page.click('.confirm .btn:not(.alt)');
  await page.waitForFunction(() => document.querySelector('#heading h1')?.textContent !== 'Tarjeta 494');
  assert.equal(await page.locator('.marked').count(), 0);
});
await test('game: host keeps QR, song and checker awake and releases on exit', {}, async (page) => {
  await page.addInitScript(wakeProbe);
  await hub(page);
  for (const [action, expected] of [['[href="#/dirigir"]', 1], ['#next', 1], ['[href="#/comprobar"]', 1], ['.brand', 1], ['.brand', 0]]) {
    await page.click(action);
    await page.waitForFunction((n) => window.locks === n, expected, { timeout: 1000 });
  }
});
for (const text of [100, 130]) await test('game: line call stays visible at 130 %, every square reachable above it', { width: 360, height: 640, text }, async (page) => {
  await cardUp(page);
  // Scaling only the root text leaves em-based media queries at their original breakpoints.
  if (text === 100) await page.addStyleTag({ content: ':root { font-size: 130% }' });
  await page.evaluate(() => document.fonts.ready);
  await mark(page, 3);
  await onScreen(page, '#sing', 'line');
  for (const index of [0, 11]) {
    await page.locator('.square').nth(index).evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
    assert.ok(await page.locator('.square').nth(index).evaluate((el) => {
      const square = el.getBoundingClientRect(), call = document.querySelector('#sing').getBoundingClientRect();
      return square.top >= 0 && square.bottom <= call.top && call.bottom <= innerHeight;
    }));
  }
});
async function hostAt(page, drawn) {
  await page.evaluate((drawn) => {
    const { id, fingerprint, songs } = App.edition();
    const card = Bingo.card(494, songs.length);
    const order = [...card, ...songs.map((s) => s.n).filter((n) => !card.includes(n))];
    App.save('game.' + id, { ...App.read('game.' + id), order, drawn, fingerprint, opened: [] });
  }, drawn);
  await page.evaluate(() => App.go('#/dirigir'));
  await page.waitForSelector('.host');
}
await test('game: late arrival, same cards on restart', { width: 360, height: 640 }, async (page) => {
  await hub(page);
  await hostAt(page, 20);
  await page.click('[data-act=invite]');
  assert.match(await page.innerText('.invite'), /tarde.*[Cc]omprueba.*marcar/);
  await page.click('.kit-sheet-x');
  await page.click('.restart');
  await page.click('.confirm .btn:not(.alt)');
  assert.match(await page.innerText('.start'), /misma tarjeta.*«Borrar marcas»/);
  await onScreen(page, '#next', 'restart');
});
const enroll = async (page, name, number) => {
  await page.fill('#name', name);
  await page.press('#name', 'Enter');
  await page.keyboard.type(String(number));
  await page.click('#add');
};
const PEOPLE = 'players.nochevieja-2026';
await test('game: player list, alphabetical, no repeats, correct, remove, tap to check, kept for the next game', { width: 360, height: 640 }, async (page) => {
  await hub(page);
  await page.click('[href="#/dirigir"]');
  await page.waitForSelector('.qr');
  await onScreen(page, '#next', 'first song');
  await onScreen(page, '.start [href="#/jugadores"]', 'players');
  await page.click('[href="#/jugadores"]');
  const names = () => page.locator('.person span').allInnerTexts();
  assert.ok(await page.isDisabled('#add'));
  for (const [name, n] of [['Óscar', 300], ['zoe', 301], ['Ana', 494], ['<b>Pilar', 303], ['Álvaro', 304]]) await enroll(page, name, n);
  assert.deepEqual(await names(), ['<b>Pilar', 'Álvaro', 'Ana', 'Óscar', 'zoe']);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'name');
  await enroll(page, 'Luis', 494);
  assert.match(await page.innerText('#problem'), /494 ya la tiene Ana/);
  await enroll(page, ' ANA ', 500);
  assert.match(await page.innerText('#problem'), /Ya está Ana/);
  assert.equal((await names()).length, 5);
  await page.click('.person:has-text("zoe")');
  assert.equal(await page.inputValue('#card'), '301');
  await page.fill('#name', 'Bea');
  await page.click('#add');
  assert.deepEqual(await names(), ['<b>Pilar', 'Álvaro', 'Ana', 'Bea', 'Óscar']);
  await page.click('.person:has-text("Pilar")');
  await page.click('[data-act=remove]');
  assert.equal(await page.innerText('#heading h1'), 'Jugadores (4)');
  await page.click('.roster [href="#/dirigir"]');
  assert.match(await page.innerText('.start .alt'), /Jugadores \(4\)/);
  await hostAt(page, 12);
  assert.match(await page.innerText('.tools'), /Jugadores \(4\)/);
  await page.click('[href="#/comprobar"]');
  await page.waitForSelector('.who');
  assert.deepEqual(await names(), ['Álvaro', 'Ana', 'Bea', 'Óscar']);
  await page.click('.person:has-text("Ana")');
  assert.equal(await page.innerText('#heading h1'), 'Ana · Tarjeta 494');
  assert.match(await page.innerText('.verdict'), /¡Bingo!/);
  await page.click('[data-act=another]');
  await page.fill('#number', '700');
  await page.click('.check button');
  assert.equal(await page.innerText('#heading h1'), 'Tarjeta 700');
  await page.click('.result a[href="#/dirigir"]');
  await page.click('.restart');
  await page.click('.confirm .btn:not(.alt)');
  assert.match(await page.innerText('.start .alt'), /Jugadores \(4\)/);
  await page.reload();
  await page.waitForSelector('.start');
  await page.click('[href="#/jugadores"]');
  await page.waitForSelector('.roster');
  assert.equal((await names()).length, 4);
  await page.click('#empty');
  await page.click('.confirm .btn:not(.alt)');
  assert.equal((await names()).length, 0);
  assert.deepEqual(await stored(page, PEOPLE), []);
});
await test('game: false bingo before and after awarding the line, undo and reset', { width: 360, height: 640 }, async (page) => {
  await hub(page);
  await hostAt(page, 8);
  const observeEffects = () => page.evaluate(() => {
    window.effects = [];
    App.fx.burst = () => effects.push('burst');
    Sound.play = (name) => effects.push(name);
  });
  await observeEffects();
  const check = async () => {
    await page.click('[href="#/comprobar"]');
    await page.fill('#number', '494');
    await page.evaluate(() => { effects.length = 0; });
    await page.click('.check button');
    assert.equal(await page.locator('.result .square').count(), 12);
    return page.innerText('.verdict');
  };
  assert.match(await check(), /Línea buena.*Completada en la canción 3.*no hay bingo.*Faltan 4 canciones/s);
  assert.deepEqual(await page.evaluate(() => effects), []);
  await onScreen(page, '[data-act=award]', 'award');
  await page.click('[data-act=award]');
  assert.match(await page.innerText('.verdict'), /Línea concedida/);
  await onScreen(page, '[data-act=revoke]', 'undo line');
  assert.deepEqual(await page.evaluate(() => effects), ['success', 'burst']);
  await page.click('.result a[href="#/dirigir"]');
  await page.reload();
  await page.waitForSelector('.host');
  await observeEffects();
  assert.match(await check(), /Todavía no hay bingo.*Faltan 4 canciones/s);
  assert.deepEqual(await page.evaluate(() => effects), []);
  assert.ok(await page.isVisible('.verdict .pose-wait'));
  assert.equal(await page.locator('[data-act=award]').count(), 0);
  await page.click('[data-act=revoke]');
  assert.match(await page.innerText('.verdict'), /Línea buena/);
  await page.click('[data-act=award]');
  await hostAt(page, 15);
  assert.match(await check(), /¡Bingo!.*Completada en la canción 12.*Han sonado las doce/s);
  assert.deepEqual(await page.evaluate(() => effects), ['win', 'burst']);
  await page.click('.result a[href="#/dirigir"]');
  await page.click('.restart');
  await page.click('.confirm .btn:not(.alt)');
  await page.waitForSelector('.start');
  await hostAt(page, 8);
  assert.match(await check(), /Línea buena/);
});
await test('game: changing one Spotify id resets each save once, even with the same song count', {}, async (page) => {
  await cardUp(page);
  await mark(page, 3);
  await page.click('#line-action');
  await page.goto(URL_ + '#/dirigir');
  await page.click('#next');
  const first = await stored(page, gameKey);
  assert.ok(first.fingerprint);
  assert.equal((await stored(page, marksKey)).fingerprint, first.fingerprint);
  const edition = JSON.parse(readFileSync(join(ROOT, 'data/editions/nochevieja-2026.json')));
  edition.songs[0].spotify = '0'.repeat(22);
  await page.route('**/data/editions/nochevieja-2026.json', (r) => r.fulfill({ json: edition }));
  await page.reload();
  await page.waitForSelector('.start');
  assert.match(await page.innerText('.start h2'), /Lista nueva/);
  const fresh = await stored(page, gameKey);
  assert.notEqual(fresh.fingerprint, first.fingerprint);
  assert.equal(fresh.drawn, 0);
  await page.reload();
  await page.waitForSelector('.start');
  assert.doesNotMatch(await page.innerText('.start h2'), /Lista nueva/);
  assert.deepEqual(await stored(page, gameKey), fresh);
  await page.click('.brand');
  await page.click('[data-act=join]');
  await page.waitForSelector('.player');
  assert.equal(await page.locator('.marked').count(), 0);
  assert.match(await page.innerText('#sing'), /Lista nueva/);
  const clean = await stored(page, marksKey);
  assert.deepEqual([clean.fingerprint, clean.marks, clean.lineDone], [fresh.fingerprint, [], false]);
  await page.reload();
  await page.waitForSelector('.player');
  assert.doesNotMatch(await page.innerText('#sing'), /Lista nueva/);
});
await test('game: a phone with the retired edition starts clean on the new list', { setup: { edition: 'navidad-2026', 'card.navidad-2026': 147 } }, async (page) => {
  await page.goto(URL_ + '#/tarjeta/navidad-2026/147');
  await page.waitForSelector('[data-act=join]');
  assert.equal(await page.locator('#edition').count(), 0, 'one edition, no picker');
  await page.click('[data-act=join]');
  await page.waitForSelector('.player');
  assert.match(page.url(), /#\/tarjeta\/nochevieja-2026\/[1-9]\d\d$/);
  assert.equal(await page.locator('.marked').count(), 0);
});
await test('game: legacy data without a fingerprint never carries over', {}, async (page) => {
  await cardUp(page);
  await page.evaluate(([card, game]) => {
    const count = App.edition().songs.length;
    App.save(card, Bingo.card(494, count));
    App.save(game, { order: Bingo.shuffle(count), drawn: count });
  }, [marksKey, gameKey]);
  await page.reload();
  await page.waitForSelector('.player');
  assert.equal(await page.locator('.marked').count(), 0);
  assert.match(await page.innerText('#sing'), /Lista nueva/);
  await page.goto(URL_ + '#/comprobar');
  await page.waitForSelector('.start');
  assert.equal((await stored(page, gameKey)).drawn, 0);
});
await test('game: after singing or skipping a line, show the number quietly and aim for bingo', {}, async (page) => {
  await win(page, 7);
  await page.click('[data-act=resume]');
  await page.waitForSelector('.player');
  await page.reload();
  await page.waitForSelector('.player');
  assert.equal(await page.innerText('#sing'), 'Faltan 5 para bingo');
  assert.ok(await page.isDisabled('#sing'));
  assert.equal(await page.innerText('#line-action'), 'Ver número');
  await page.click('#line-action');
  assert.equal(await page.innerText('.win strong'), '494');
  await page.click('[data-act=resume]');
  await page.locator('.square').first().click();
  assert.ok(await page.isDisabled('#sing'), 'a second row remains');
  await page.locator('.square').nth(3).click();
  await page.locator('.square').first().click();
  assert.equal(await page.innerText('#sing'), '¡Cantar línea!');
  assert.equal(await page.innerText('#line-action'), 'Ya han cantado línea');
  await page.click('#line-action');
  assert.equal(await page.innerText('#sing'), 'Faltan 6 para bingo');
  await page.reload();
  await page.waitForSelector('.player');
  assert.ok(await page.isDisabled('#sing'));
  await page.locator('.square:not(.marked)').evaluateAll((els) => els.slice(1).forEach((e) => e.click()));
  assert.equal(await page.innerText('#sing'), 'Falta 1 para bingo');
  await page.locator('.square:not(.marked)').click();
  assert.equal(await page.innerText('#sing'), '¡Cantar bingo!');
  assert.ok(await page.isEnabled('#sing'));
  await page.click('#clear');
  await page.click('.confirm button:last-child');
  await mark(page, 3);
  assert.equal(await page.innerText('#sing'), '¡Cantar línea!');
  await page.click('#line-action');
  await page.click('[data-act=other]');
  await page.click('.confirm button:last-child');
  await page.waitForFunction(() => document.querySelector('#heading h1').textContent !== 'Tarjeta 494');
  await mark(page, 3);
  assert.equal(await page.innerText('#sing'), '¡Cantar línea!');
});
await test('game: only ask about old marks after six hours, once per choice', {}, async (page) => {
  const now = Date.now(), limit = 6 * 3600000;
  await page.clock.setFixedTime(now);
  await cardUp(page);
  await mark(page, 3);
  await page.click('#line-action');
  const joinAgain = async (ms) => {
    await page.clock.setFixedTime(now + ms);
    await page.click('.brand');
    await page.click('[data-act=join]');
  };
  await joinAgain(limit);
  await page.waitForSelector('.player');
  await joinAgain(limit + 1);
  assert.equal(await page.innerText('.kit-sheet h2'), '¿Sigues con la tarjeta 494?');
  assert.deepEqual(await page.locator('.confirm button').allInnerTexts(), ['Tarjeta nueva', 'Seguir']);
  await page.click('.confirm button:last-child');
  await joinAgain(limit + 2);
  await page.waitForSelector('.player');
  assert.equal(await page.locator('.marked').count(), 3);
  assert.equal(await page.innerText('#sing'), 'Faltan 9 para bingo');
  await joinAgain(2 * limit + 2);
  await page.click('.confirm button:first-child');
  await page.waitForSelector('.player');
  assert.ok(!page.url().endsWith('/494'));
  assert.equal(await page.locator('.marked').count(), 0);
  await joinAgain(4 * limit);
  await page.waitForSelector('.player');
});
// A cached return fires visibilitychange. Let the kit check a real worker registration.
await test('game: Spotify uses one tab, Back, page cache, reload and undo preserve the next step', { width: 360, height: 640, sw: true }, async (page, ctx) => {
  await ctx.route('https://open.spotify.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Spotify</title><link rel="icon" href="data:,">' }));
  await page.goto(URL_ + '#/dirigir');
  await page.click('#next');
  await page.evaluate(async () => { await document.fonts.ready; await navigator.serviceWorker.ready; });
  const url = await page.getAttribute('.spotify', 'href');
  const controls = () => page.locator('.host .btn').evaluateAll((els) => els.map((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [x, y, width, height];
  }));
  const before = await controls();
  assert.ok(await page.isHidden('.retry'));
  assert.ok(await page.isVisible('.spotify:not(.alt)'));
  assert.ok(await page.isVisible('#next.alt'));
  await page.click('.spotify');
  await page.waitForURL(url);
  assert.equal(ctx.pages().length, 1);
  await page.goBack({ waitUntil: 'commit' });
  const returned = async () => {
    await page.waitForSelector('.retry');
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.getAttribute('.spotify.alt', 'href'), url);
    assert.equal(await page.getAttribute('.retry', 'href'), 'spotify:track:' + url.split('/').pop());
    assert.ok(await page.isVisible('#next:not(.alt)'));
    assert.deepEqual(await controls(), before);
  };
  await returned();
  await page.reload();
  await returned();
  await page.evaluate(() => {
    document.querySelector('.retry').style.visibility = 'hidden';
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await returned();
  await page.click('#next');
  assert.ok(await page.isHidden('.retry'));
  assert.ok(await page.isVisible('.spotify:not(.alt)'));
  await page.click('[data-act=undo]');
  await returned();
});
await test('game: both host actions stay above the fold for every track', { width: 360, height: 640 }, async (page) => {
  await page.goto(URL_ + '#/dirigir');
  await page.click('#next');
  const offscreen = await page.evaluate(async () => {
    await document.fonts.ready;
    const ed = App.edition(), key = 'game.' + ed.id;
    const game = App.read(key), bad = [];
    game.opened = game.order;
    for (let drawn = 1; drawn <= game.order.length; drawn++) {
      App.save(key, { ...game, drawn });
      App.route();
      if (document.querySelector('.pair').getBoundingClientRect().bottom > innerHeight) bad.push(ed.songs[game.order[drawn - 1] - 1].title);
    }
    return bad;
  });
  assert.deepEqual(offscreen, []);
});
// ---------- the shell ----------
await test('shell: footer, What\'s new, mute, install help, mascot', {}, async (page) => {
  await hub(page);
  const lab = page.locator('.foot .ver a.lab');
  assert.equal(await lab.getAttribute('href'), 'https://rvlabs.app/');
  assert.equal((await lab.innerText()).trim(), 'RV Labs');
  assert.ok((await page.locator('.foot .ver').innerText()).includes(`v${VERSION}`), 'the footer shows the version');
  assert.equal(await page.locator('.news-card').count(), 0, 'a first visit has no news to show');
  await page.evaluate((id) => localStorage.setItem(`${id}.newsSeen`, '0'), STORE); // as if a release came out since the last visit
  await page.reload();
  await page.locator('.news-card').waitFor();
  assert.equal(await page.locator('.foot .kit-dot').count(), 1, 'the footer marks the news');
  assert.equal(await page.locator('.foot .dot').count(), 0, 'with the kit\'s own class only, so an app\'s .dot never styles it');
  const dot = await page.locator('.foot .kit-dot').evaluate((e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return [Math.round(r.width), Math.round(r.height), cs.borderRadius, cs.backgroundColor]; });
  assert.deepEqual(dot, [8, 8, '50%', 'rgb(255, 59, 107)'], 'kit.css draws the dot by itself');
  await page.locator('.news-card').click();
  await page.locator('.news li').first().waitFor();
  assert.ok(await page.locator('.news li.kit-news-item').count() > 0 && !(await page.locator('.news li.card').count()), 'What\'s new entries carry the kit\'s own class, not the app\'s .card');
  await page.goto(URL_);
  assert.equal(await page.locator('.news-card').count(), 0, 'seen news leave the hub');
  // The button is labelled "Sound": pressed while the sound is on, not pressed while muted (1.3.2; it was the other way round).
  assert.equal(await page.locator('#muteBtn').getAttribute('aria-label'), 'Sonido');
  assert.equal(await page.locator('#muteBtn').getAttribute('aria-pressed'), 'false', 'muted: "Sound" is not pressed');
  await page.locator('#muteBtn').click();
  assert.equal(await stored(page, 'mute'), false, 'one tap unmutes, saved');
  assert.equal(await page.locator('#muteBtn').getAttribute('aria-pressed'), 'true', 'sound on: "Sound" is pressed');
  await page.locator('#muteBtn').click();
  assert.equal(await stored(page, 'mute'), true);
  assert.equal(await page.locator('#muteBtn').getAttribute('aria-pressed'), 'false');
  assert.ok(await page.locator('#installHelp').isHidden());
  await page.locator('#installBtn').click(); // no install prompt in a test browser: the help shows instead
  assert.ok(await page.locator('#installHelp').isVisible(), 'the install help shows when the browser cannot prompt');
  const before = await page.locator('#bubble').innerText();
  await page.locator('#heroMascot').click();
  await page.waitForTimeout(50);
  assert.notEqual(await page.locator('#bubble').innerText(), before, 'a tap on Cinta gets a new line');
});

// ---------- the kit: costumes, backup, secrets ----------
await test('costume: ?season= dresses Cinta inside his own groups, follows a redraw, ?season=none leaves him bare', {}, async (page) => {
  await hub(page, `${URL_}?season=christmas`);
  await page.locator('#heroMascot svg[data-kit-costume="christmas"] .mascot-body .kit-costume-christmas').waitFor({ state: 'attached' });
  await page.locator('#heroMascot').click(); // Cinta is drawn again with another pose: the costume comes back by itself
  await page.waitForTimeout(50);
  assert.equal(await page.locator('#heroMascot .kit-costume').count(), 1, 'one hat, also after a redraw');
  await hub(page, `${URL_}?season=summer`);
  await page.locator('#heroMascot .mascot-body > .kit-costume-summer').waitFor({ state: 'attached' });
  await hub(page, `${URL_}?season=none`);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.kit-costume').count(), 0, 'no costume when forced off');
});
for (const [width, height, text] of [[360, 640, 100], [360, 640, 130], [1280, 720, 100], [390, 844, 160]]) for (const dark of [false, true]) {
  await test('backup sheet fits', { width, height, dark, text }, async (page) => {
    await hub(page);
    await page.locator('.kit-more-btn').click();
    await page.locator('.kit-bk-export').waitFor();
    await fits(page, ['.kit-sheet', '.kit-sheet-head h2', '.kit-bk-hint', '.kit-bk-export', '.kit-bk-import'], 'More sheet');
  });
}
await test('backup: export a file, change things, import it back: exactly restored; another app\'s file is refused', { setup: { found: ['sea', 'sun'], 'card.nochevieja-2026': 147 } }, async (page) => {
  await hub(page);
  await page.locator('.kit-more-btn').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.kit-bk-export').click()]);
  assert.match(dl.suggestedFilename(), new RegExp(`^${ID}-\\d{4}-\\d{2}-\\d{2}\\.json$`));
  const file = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.equal(file.app, ID);
  assert.equal(file.version, VERSION);
  assert.deepEqual(file.data.found, ['sea', 'sun']);
  assert.ok(!('backupAt' in file.data), 'the kit\'s own note is not in the file');
  assert.match(await page.locator('.kit-bk-last').innerText(), /Última copia/, 'the sheet says when');
  await page.evaluate((id) => { localStorage.setItem(`${id}.found`, '["steam"]'); localStorage.setItem(`${id}.junk`, '1'); }, STORE);
  const input = page.locator('.kit-bk-import input');
  await input.setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...file, app: 'padel-score' })) });
  await page.locator('.kit-bk-msg').waitFor();
  assert.match(await page.locator('.kit-bk-msg').innerText(), /otra app \(padel-score\)/);
  await input.setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
  await page.waitForFunction(() => /no es una copia de Bingo Musical/.test(document.querySelector('.kit-bk-msg').textContent), null, { timeout: 2000 }); // the file is read asynchronously
  await input.setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.locator('.kit-bk-confirm').waitFor();
  const facts = await page.locator('.kit-bk-facts').innerText();
  assert.match(facts, /Nochevieja 2026 · Tarjeta 147/, 'the app describes what the file holds');
  assert.match(facts, /Lo que tienes ahora en este teléfono se borra y se queda lo de la copia/, 'the count line in plain words');
  await page.locator('.kit-bk-no').click(); // cancel changes nothing
  assert.equal(await stored(page, 'found').then((x) => x.join()), 'steam');
  await input.setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const reloaded = page.waitForEvent('load');
  await page.locator('.kit-bk-yes').click();
  await reloaded;
  await page.locator('.hero').waitFor();
  assert.deepEqual(await stored(page, 'found'), ['sea', 'sun'], 'restored');
  assert.equal(await stored(page, 'junk'), null, 'what the copy did not have is gone');
  await page.click('[data-act=join]');
  await page.waitForSelector('.player');
  assert.match(page.url(), /\/147$/);
});
await test('secrets: five quick taps make Cinta do something silly and say a secret line; the Konami code starts the party', {}, async (page) => {
  await hub(page);
  for (let i = 0; i < 5; i++) await page.locator('#heroMascot').click();
  await page.waitForFunction(() => /secreto/i.test(document.getElementById('bubble').textContent), null, { timeout: 2000 });
  assert.ok(await page.evaluate(() => !!document.querySelector('#heroMascot.kit-spin, #heroMascot.kit-jump')), 'a silly move');
  for (const k of ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']) await page.keyboard.press(k);
  await page.locator('.kit-party img').first().waitFor({ state: 'attached' });
  assert.ok(await page.locator('.kit-party img').count() > 10, 'it rains Pips');
  assert.equal(await page.locator('.kit-party').evaluate((e) => getComputedStyle(e).pointerEvents), 'none', 'the party never takes a tap');
  await page.locator('[data-act=join]').click(); // the app works under it
  await page.locator('.player').waitFor();
});
await test('secrets: a long press on the version starts the party; never while busy', {}, async (page) => {
  await hub(page);
  await page.evaluate(() => App.busy(true));
  const v = await page.locator('.kit-ver-name').boundingBox();
  await page.mouse.move(v.x + 5, v.y + 5); await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
  assert.equal(await page.locator('.kit-party').count(), 0, 'no party while busy');
  await page.evaluate(() => App.busy(false));
  await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
  await page.locator('.kit-party').waitFor({ state: 'attached' });
});
for (const dark of [false, true]) await test('secrets: with reduced motion nothing moves, the mascot glows over its own filter, the party is a still row', { motion: 'reduce', dark }, async (page) => {
  await hub(page);
  for (let i = 0; i < 5; i++) await page.locator('#heroMascot').click();
  await page.locator('#heroMascot.kit-glow').waitFor({ state: 'attached' });
  const filter = await page.locator('#heroMascot').evaluate((e) => getComputedStyle(e).filter);
  assert.match(filter, /rgb\(255, 210, 63\)/, `the glow wins over the app's .mascot filter (${filter})`);
  if (dark) assert.match(filter, /rgba\(245, 231, 204, 0\.78\)/, 'and the app\'s own rim (the kit\'s --kit-rim, on dark) stays under it');
  assert.equal(await page.locator('#heroMascot.kit-spin, #heroMascot.kit-jump, .kit-confetti').count(), 0);
  await page.evaluate(() => Kit.secrets.party());
  await page.locator('.kit-party-calm').waitFor();
  assert.equal(await page.locator('.kit-party-calm img').first().evaluate((e) => getComputedStyle(e).animationName), 'none');
});

// ---------- kit 1.2: the fixes the apps asked for ----------
await test('intro: a held tap skips it and ends there: the button under the finger is not tapped', {}, async (page, ctx) => {
  await page.goto(URL_);
  await page.locator('#intro').waitFor();
  await page.locator('[data-act=join]').waitFor({ state: 'attached' });
  const b = await page.locator('[data-act=join]').boundingBox(); // laid out under the intro, hidden
  const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const cdp = await ctx.newCDPSession(page); // a real finger: touch down, hold, lift
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await page.waitForTimeout(450);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(500);
  assert.ok(!(await playing(page)), 'the tap skipped the intro');
  assert.equal(await page.evaluate(() => location.hash), '', 'the lift did not open a card');
  await page.locator('[data-act=join]').click(); // and the next tap works as usual
  await page.locator('.player').waitFor();
});
await test('intro: a first open on a deep link does not use up the session: the hub still gets it', {}, async (page) => {
  await page.goto(cardUrl);
  await page.locator('.player').waitFor();
  assert.equal(await page.evaluate((id) => sessionStorage.getItem(`${id}.intro`), ID), null, 'not marked as played');
  await page.goto(URL_);
  await page.locator('#intro').waitFor();
});
await test('intro: plays in place inside an element, and the rest of the page shows and works', {}, async (page) => {
  await page.route(`${URL_}inplace.html*`, (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en"><head>
    <script src="kit/intro.js" data-id="fixture" data-inplace></script><link rel="stylesheet" href="kit/kit.css"></head>
    <body><header id="top">Top</header><div id="box" style="width:200px;height:120px;margin:20px"></div><button id="under" onclick="window.tapped=1">Tap</button>
    <script src="kit/core.js"></script><script>window.r = Kit.intro.play({ html: '<p>Hi</p>', into: '#box', ms: 1200, layerClass: 'mine' });</script></body></html>` }));
  await page.goto(`${URL_}inplace.html?intro`);
  await page.locator('#box > #intro.kit-intro-layer.mine').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#top').evaluate((e) => getComputedStyle(e).visibility), 'visible', 'the page is not hidden');
  const [layer, box] = await Promise.all([page.locator('#intro').boundingBox(), page.locator('#box').boundingBox()]);
  assert.deepEqual([layer.x, layer.y, layer.width, layer.height], [box.x, box.y, box.width, box.height], 'the layer covers the box only');
  await page.locator('#under').click();
  assert.equal(await page.evaluate(() => window.tapped), 1, 'the page works while it plays');
  await page.waitForFunction(() => !document.getElementById('intro'), null, { timeout: 2500 });
});
await test('core: Kit.base never throws, on about:blank or a data: page', {}, async (page) => {
  const core = readFileSync(join(ROOT, 'kit/core.js'), 'utf8');
  for (const where of ['about:blank', 'data:text/html,<p>icons</p>']) {
    await page.goto(where);
    await page.addScriptTag({ content: core });
    const r = await page.evaluate(async () => ({ base: Kit.base, url: Kit.url('app.json'), app: await Kit.app() }));
    assert.equal(typeof r.base, 'string', where);
    assert.equal(r.url, 'app.json', `${where}: a path stays a path`);
    assert.deepEqual(r.app, {}, `${where}: no app.json, no error`);
  }
});
await test('secrets: five taps count even when the app redraws the mascot inside its own click handler', {}, async (page) => {
  await hub(page);
  await page.evaluate(() => document.getElementById('heroMascot').addEventListener('click', (e) => { e.currentTarget.innerHTML = App.mascot('sing'); }));
  for (let i = 0; i < 5; i++) await page.locator('#heroMascot').click();
  await page.waitForFunction(() => /secreto/i.test(document.getElementById('bubble').textContent), null, { timeout: 2000 });
});
await test('footer: redraws itself on a language change; before as a function, extra links, version only', {}, async (page) => {
  await hub(page);
  await page.evaluate(() => {
    const l = Kit.i18n();
    window.testLang = l;
    l.set('en');
  });
  const r = await page.evaluate(async () => {
    const el = document.body.appendChild(document.createElement('div'));
    let n = 0, clicked = 0;
    Kit.footer.mount(el, { install: false, before: () => `<p class="b">draw ${++n}</p>`,
      links: [{ label: { es: 'Ayuda', ca: 'Ajuda', en: 'Help' }, href: '#/help' }, { key: 'news', onClick: () => { clicked++; } }] });
    const first = el.querySelector('.b').textContent;
    el.querySelector('.kit-link-btn').click();
    window.testLang.set('ca');
    await new Promise((ok) => setTimeout(ok, 50));
    const v = document.body.appendChild(document.createElement('div'));
    Kit.footer.mount(v, { versionOnly: true, name: 'Quiz', version: '1.0.0', before: '<p>Hi</p>' });
    return { first, after: el.querySelector('.b').textContent, help: el.querySelector('a.kit-link').textContent, href: el.querySelector('a.kit-link').getAttribute('href'),
      btn: el.querySelector('.kit-link-btn').textContent, clicked, line: el.querySelector('.kit-ver').textContent.replace(/\s+/g, ' '), only: v.textContent.replace(/\s+/g, ' ').trim(), lab: v.querySelectorAll('.kit-lab, .kit-more-btn').length };
  });
  assert.equal(r.first, 'draw 1');
  assert.equal(r.after, 'draw 2', 'before() is called again on the redraw a language change makes');
  assert.deepEqual([r.help, r.href, r.btn, r.clicked], ['Ajuda', '#/help', 'Novetats', 1], 'links in the current language; onClick runs');
  assert.match(r.line, /Ajuda · Novetats · RV Labs$/, 'the links sit before RV Labs');
  assert.equal(r.only, 'HiQuiz v1.0.0');
  assert.equal(r.lab, 0, 'version only: nothing else on the line');
  assert.equal(await page.locator('.foot .kit-more-btn').innerText(), 'Més', 'the app\'s own footer followed too, with no render() call');
});
await test('costume: the room a hat needs is reported and reserved, so the hat stays below the top bar', {}, async (page) => {
  await hub(page, `${URL_}?season=christmas`);
  await page.locator('#heroMascot svg[data-kit-costume]').waitFor({ state: 'attached' });
  const r = await page.evaluate(() => {
    const m = document.getElementById('heroMascot'), cs = getComputedStyle(m);
    return { share: Kit.season.room('#heroMascot svg'), v: cs.getPropertyValue('--kit-hat-room').trim(), px: cs.getPropertyValue('--kit-hat-room-px').trim(), pad: cs.paddingTop,
      hat: m.querySelector('.kit-costume').getBoundingClientRect().top, top: document.querySelector('.top').getBoundingClientRect().bottom };
  });
  assert.ok(r.share >= 0 && r.share < 0.6, `a Santa hat may fit inside the cassette viewBox (${r.share})`);
  assert.equal(+r.v, r.share);
  assert.equal(parseFloat(r.pad), parseFloat(r.px), 'Cinta\'s holder reserves it (style.css)');
  assert.ok(r.hat >= r.top - 4, `the hat (${r.hat}) stays below the top bar (${r.top})`);
  await hub(page, `${URL_}?season=summer`);
  await page.locator('#heroMascot svg[data-kit-costume]').waitFor({ state: 'attached' });
  assert.ok(await page.evaluate(() => Kit.season.room('#heroMascot svg')) < 0.03, 'sunglasses need no room');
});
await test('backup: collect() puts outside data in the file, restore() gets it back before the reload; a failing restore changes nothing', { setup: { found: ['sea'] } }, async (page) => {
  await hub(page);
  await page.evaluate(() => Kit.backup.start({ collect: async () => ({ db: [1, 2, 3] }), restore: async () => { throw new Error('no db'); }, icons: { export: '', import: '⬆️' } }));
  await page.locator('.kit-more-btn').click();
  assert.equal((await page.locator('.kit-bk-export').innerText()).trim(), 'Exportar mis datos', 'no icon when the app says so');
  assert.match(await page.locator('.kit-bk-import').innerText(), /^⬆️ Importar/);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.kit-bk-export').click()]);
  const file = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.deepEqual(file.extra, { db: [1, 2, 3] }, 'collect() went into the file');
  await page.evaluate((id) => localStorage.setItem(`${id}.found`, '["steam"]'), STORE);
  const input = page.locator('.kit-bk-import input');
  await input.setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.locator('.kit-bk-yes').click();
  await page.locator('.kit-bk-fail').waitFor();
  assert.match(await page.locator('.kit-bk-fail').innerText(), /No se ha podido recuperar/);
  assert.deepEqual(await stored(page, 'found'), ['steam'], 'a failing restore() leaves localStorage alone');
  await page.locator('.kit-bk-no').click();
  await page.evaluate(() => Kit.backup.start({ restore: async (extra, f) => { await new Promise((ok) => setTimeout(ok, 50)); localStorage.setItem('test.restored', JSON.stringify([extra, f.app])); } }));
  await input.setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const reloaded = page.waitForEvent('load');
  await page.locator('.kit-bk-yes').click();
  await reloaded;
  await page.locator('.hero').waitFor();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('test.restored'))), [{ db: [1, 2, 3] }, ID], 'restore() was awaited with the extra data');
  assert.deepEqual(await stored(page, 'found'), ['sea'], 'then localStorage was restored');
});
await test('backup: accept() sees every chosen file first and may take it over (a shared journal); anything else goes on as usual', { setup: { found: ['sea'], lang: 'en' } }, async (page) => {
  await hub(page);
  await page.evaluate(() => {
    window.seen = [];
    Kit.backup.start({ accept: async (file, parsed, { box, close }) => {
      window.seen.push([file.name, parsed && Object.keys(parsed).sort().join(), !!box]);
      if (parsed && parsed.trip) { await new Promise((ok) => setTimeout(ok, 30)); close(); window.opened = parsed.trip; return true; }
      if (parsed && parsed.boom) throw new Error('broken');
    } });
  });
  await page.locator('.kit-more-btn').click();
  const input = page.locator('.kit-bk-import input');
  await input.setInputFiles({ name: 'trip.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'bitacora-journal', trip: { id: 7 } })) });
  await page.waitForFunction(() => window.opened, null, { timeout: 2000 });
  assert.deepEqual(await page.evaluate(() => window.opened), { id: 7 }, 'the app opened it as its own');
  assert.equal(await page.locator('dialog.kit-sheet').count(), 0, 'close() closed the More sheet');
  assert.equal(await page.locator('.kit-bk-confirm, .kit-bk-msg:not([hidden])').count(), 0, 'the kit neither asked nor complained');
  assert.deepEqual(await stored(page, 'found'), ['sea'], 'nothing imported');
  await page.locator('.kit-more-btn').click();
  await input.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
  await page.waitForFunction(() => /no es una copia de Bingo Musical/.test(document.querySelector('.kit-bk-msg').textContent), null, { timeout: 2000 });
  await input.setInputFiles({ name: 'boom.json', mimeType: 'application/json', buffer: Buffer.from('{"boom":1}') });
  await page.waitForFunction(() => window.seen.length === 3, null, { timeout: 2000 });
  assert.match(await page.locator('.kit-bk-msg').innerText(), /no es una copia de Bingo Musical/, 'a throwing accept() stops with the plain message');
  const copy = { rvlabs: 'backup', app: ID, version: VERSION, date: '2026-12-05T10:00:00.000Z', data: { found: ['sun'] } };
  await input.setInputFiles({ name: 'copy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(copy)) });
  await page.locator('.kit-bk-confirm').waitFor();
  assert.deepEqual(await page.evaluate(() => window.seen), [['trip.json', 'app,trip', true], ['bad.json', null, true], ['boom.json', 'boom', true], ['copy.json', 'app,data,date,rvlabs,version', true]],
    'accept() got each file, its JSON (null when not JSON) and the box');
  await page.locator('.kit-bk-no').click();
  const r = await page.evaluate(async () => {
    const f = new File([JSON.stringify({ trip: { id: 8 } })], 't.json', { type: 'application/json' });
    const skip = Kit.backup.importFile(f, null, { accept: false }); // straight to the kit: not a copy, says so
    return [await skip, window.seen.length];
  });
  assert.deepEqual(r, [{ ok: false, error: 'shape' }, 4], '{ accept: false } skips the hook');
});
await test('voice picker: a long voice name wraps inside the sheet at 160 % text on the smallest phone', { width: 360, height: 640, text: 160 }, async (page) => {
  await hub(page);
  await page.evaluate(() => {
    const sh = Kit.sheet.open({ title: 'Voz' });
    sh.body.innerHTML = '<div class="kit-row"><select class="kit-sp-pick"><option>Automática: Microsoft Helena Online (Natural) - Spanish (Spain)</option></select><button type="button" class="btn small kit-btn kit-sp-try">🔈 Probar la voz</button></div>';
  });
  await fits(page, ['.kit-sheet', '.kit-sp-pick', '.kit-sp-try'], 'voice picker at 160 %');
});
await test('voice picker: in boxes sized to their content (a fieldset grid, an inline grid, a flex item) it never grows past the screen', { width: 360, height: 640, text: 160 }, async (page) => {
  await hub(page);
  await page.evaluate(() => {
    const row = '<div class="kit-row"><select class="kit-sp-pick"><option>Automática: Microsoft Helena Online (Natural) - Spanish (Spain), a very long name</option></select><button type="button" class="btn small kit-btn kit-sp-try">🔈 Probar la voz</button></div>';
    const box = document.createElement('section');
    box.id = 'shrink';
    box.innerHTML = `<fieldset style="border:0;margin:0;padding:0;display:grid;gap:8px"><legend>Voz</legend><div class="voice">${row}</div></fieldset>
      <div style="display:inline-grid"><div>${row}</div></div><div style="display:flex"><div>${row}</div></div>`;
    document.querySelector('main').prepend(box);
  });
  await fits(page, ['#shrink fieldset', '#shrink .kit-sp-pick', '#shrink .kit-sp-try'], 'voice picker in shrink-to-fit boxes at 160 %');
});

// ---------- kit 1.3: the sound identity (kit/sound.js) ----------
// Counts what Web Audio is asked to make and what the phone is asked to vibrate (Linux Chrome has no vibration: a stub records it).
const audioProbe = () => {
  window.__osc = 0; window.__vib = [];
  const A = window.AudioContext;
  if (A) { const make = A.prototype.createOscillator; A.prototype.createOscillator = function () { window.__osc++; return make.call(this); }; }
  Object.defineProperty(Navigator.prototype, 'vibrate', { configurable: true, value(p) { window.__vib.push(p); return true; } });
};
const probe = (page) => page.evaluate(() => ({ osc: window.__osc, vib: window.__vib.length, last: window.__vib[window.__vib.length - 1] || null }));
await test('sound: nothing before the first tap; a tap on Cinta plays his jingle and vibrates with a pattern; ordinary taps stay silent', { setup: { mute: false } }, async (page) => {
  await page.addInitScript(audioProbe);
  await hub(page);
  assert.equal(await page.evaluate(() => Kit.sound.play('success')), 0, 'no sound before a gesture');
  assert.deepEqual(await probe(page), { osc: 0, vib: 0, last: null });
  await page.locator('#heroMascot').click();
  await page.waitForFunction(() => window.__osc > 0, null, { timeout: 2000 });
  const after = await probe(page);
  assert.ok(after.osc >= 6, `the jingle scheduled its notes (${after.osc} oscillators)`);
  assert.ok(Array.isArray(after.last) && after.last.length >= 3 && after.last.every((x) => x > 0), `vibrated with a pattern (${JSON.stringify(after.last)})`);
  assert.ok(await page.evaluate(() => Kit.sound.unlocked && Kit.sound.context.state === 'running'), 'the tap started the AudioContext');
  assert.ok(await page.evaluate(() => Kit.sound.left()) > 0, 'the voice knows how long to wait');
  await page.click('[data-act=join]');
  await page.waitForSelector('.player');
  const before = (await probe(page)).osc;
  await mark(page, 3);
  assert.equal((await probe(page)).osc, before, 'marking a song makes no sound');
  await page.click('#sing');
  assert.ok((await probe(page)).osc > before, 'singing is a moment: success');
});
await test('sound: muted means silent and still; the app\'s own vibration setting may still vibrate; never over the voice', { setup: { mute: false } }, async (page) => {
  await page.addInitScript(audioProbe);
  await hub(page);
  await page.locator('[data-act=join]').click(); // the first gesture
  await page.locator('#muteBtn').click(); // muted now
  const m = await probe(page);
  assert.equal(await page.evaluate(() => Kit.sound.play('win')), 0);
  assert.deepEqual(await probe(page), m, 'muted: no sound, no vibration');
  await page.evaluate(() => Kit.sound.start({ vibrate: () => true })); // the app asks for vibration on its own
  assert.equal(await page.evaluate(() => Kit.sound.play('error')), 0);
  const v = await probe(page);
  assert.equal(v.osc, m.osc, 'still no sound');
  assert.equal(v.vib, m.vib + 1, 'but the vibration the app asked for separately');
  await page.evaluate(() => Kit.sound.start({ vibrate: true }));
  await page.locator('#muteBtn').click(); // sound on
  await page.evaluate(() => Object.defineProperty(Kit.speech, 'talking', { configurable: true, get: () => true }));
  const t0 = (await probe(page)).osc;
  assert.equal(await page.evaluate(() => Kit.sound.play('jingle')), 0, 'a jingle never talks over a line');
  assert.equal((await probe(page)).osc, t0);
  assert.ok(await page.evaluate(() => Kit.sound.play('jingle', { overSpeech: true })) > 0, 'unless the app asks');
});
await test('sound: the kit palette plays after a gesture', { setup: { mute: false } }, async (page) => {
  await page.addInitScript(audioProbe);
  await hub(page);
  await page.click('[data-act=join]');
  for (const n of ['error', 'jingle', 'notice', 'pop', 'success', 'win']) {
    const before = (await probe(page)).osc;
    await page.evaluate((name) => Sound.play(name), n);
    assert.ok((await probe(page)).osc > before, n + ' plays');
  }
});
await test('sound: no Web Audio at all is a silent no-op, never an error', {}, async (page) => {
  await page.addInitScript(() => { delete window.AudioContext; delete window.webkitAudioContext; });
  await hub(page);
  await page.locator('#muteBtn').click();
  await page.locator('#heroMascot').click();
  assert.equal(await page.evaluate(() => Kit.sound.play('win')), 0);
});

// ---------- kit 1.3: share cards (kit/share.js) ----------
// What a card looks like, read back from its PNG: size, colours, and whether the mascot's box holds a drawing.
const readCard = (page, opts) => page.evaluate(async (o) => {
  const c = await Kit.share.card(o);
  const head = new Uint8Array(await c.blob.slice(0, 8).arrayBuffer());
  const bmp = await createImageBitmap(c.blob);
  const cv = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
  const g = cv.getContext('2d'); g.drawImage(bmp, 0, 0);
  const px = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3)).join();
  const colours = new Set();
  for (let y = 5; y < bmp.height; y += 37) for (let x = 5; x < bmp.width; x += 37) colours.add(px(x, y));
  let inked = 0, total = 0;
  const m = c.layout.mascot;
  if (m) { const bg = px(3, Math.round(m.y + m.h / 2)); for (let y = m.y; y < m.y + m.h; y += 9) for (let x = m.x; x < m.x + m.w; x += 9) { total++; if (px(x, y) !== bg) inked++; } }
  // every line, measured with the font it was drawn in, is inside the card's margins and above the footer
  const gm = c.canvas.getContext('2d'), out = [];
  for (const b of c.layout.blocks) for (const l of b.lines) {
    gm.font = `${b.weight} ${b.size.toFixed(1)}px ${getComputedStyle(document.body).fontFamily}`;
    const w = gm.measureText(l.text).width;
    if (w > c.layout.inner + 1 || l.y + b.size / 2 > c.layout.band.y) out.push(`${b.kind} «${l.text}» ${Math.round(w)} > ${c.layout.inner}`);
  }
  return { png: Array.from(head).join() === '137,80,78,71,13,10,26,10', type: c.blob.type, w: bmp.width, h: bmp.height, colours: colours.size,
    mascot: m ? inked / total : 0, cut: out, fits: c.layout.fits, k: c.layout.k, text: c.text, name: c.name, lines: c.layout.blocks.flatMap((b) => b.lines.map((l) => l.text)) };
}, opts);
await test('share: a card is a PNG of the asked size, not blank, with Cinta drawn and the app\'s footer, in every size', {}, async (page) => {
  await hub(page);
  for (const [size, w, h] of [[undefined, 1080, 1350], ['square', 1080, 1080], ['story', 1080, 1920]]) {
    const r = await readCard(page, { title: '¡Bingo!', value: '147', label: 'Tarjeta', lines: ['Nochevieja 2026'], size });
    assert.ok(r.png && r.type === 'image/png', 'a PNG');
    assert.deepEqual([r.w, r.h], [w, h], `${size || 'portrait'}: the asked size`);
    assert.ok(r.colours >= 6, `not blank (${r.colours} colours)`);
    assert.ok(r.mascot > 0.15, `Cinta is drawn (${Math.round(r.mascot * 100)} % of his box)`);
    assert.deepEqual(r.cut, [], 'nothing cut');
  }
  const r = await readCard(page, { title: { es: 'Hola', ca: 'Hola', en: 'Hello' }, value: '1' });
  assert.match(r.text, /^Hola: 1\nJuega tú también en Bingo Musical: https:\/\/bingo\.rvlabs\.app\/$/, 'the text in the app\'s language, with the address');
  assert.equal(r.name, 'bingo-musical-share.png');
});
for (const dark of [false, true]) await test('share: long text still fits (it wraps and shrinks, never cut), light and dark, with today\'s costume', { dark }, async (page) => {
  await hub(page, `${URL_}?season=christmas`);
  const long = 'Un titular larguísimo que no cabe de ninguna manera en una sola línea de la tarjeta y que sigue y sigue';
  const r = await readCard(page, { title: long, value: '12345678901234567890', label: 'puntos de experiencia acumulados', lines: Array(4).fill('Una línea bastante larga que tendrá que partirse en dos o más trozos para caber'), size: 'square' });
  assert.ok(r.fits, 'it fits');
  assert.deepEqual(r.cut, []);
  assert.equal(r.lines.join(' ').replace(/\s+/g, ''), [long, '12345678901234567890', 'puntos de experiencia acumulados', ...Array(4).fill('Una línea bastante larga que tendrá que partirse en dos o más trozos para caber')].join('').replace(/\s+/g, ''), 'every word is on the card');
  assert.ok(r.mascot > 0.1, 'Cinta is still there');
});
await test('share: with no navigator.share (GitHub\'s Linux Chrome) Save downloads the image and copies the text', {}, async (page) => {
  await page.addInitScript(() => {
    delete Navigator.prototype.share; delete Navigator.prototype.canShare;
    window.__copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { window.__copied.push(s); } } });
  });
  await hub(page);
  await win(page);
  await page.locator('.share-btn').click();
  await page.locator('.kit-sh-img').waitFor();
  assert.equal(await page.locator('.kit-sh-share').count(), 0, 'no Share button where the browser cannot share');
  assert.equal(await page.locator('.kit-sh-hint').innerText(), 'Esto es lo que envías:');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.kit-sh-save').click()]);
  assert.equal(dl.suggestedFilename(), 'bingo-musical-share.png');
  const buf = readFileSync(await dl.path());
  assert.deepEqual([buf.readUInt32BE(16), buf.readUInt32BE(20)], [1080, 1350], 'the downloaded PNG');
  await page.locator('.kit-sh-msg:not([hidden])').waitFor();
  assert.match(await page.locator('.kit-sh-msg').innerText(), /Imagen guardada y texto copiado/);
  const copied = await page.evaluate(() => window.__copied);
  assert.equal(copied.length, 1);
  assert.match(copied[0], /^¡Bingo!: 494 Tarjeta\nNochevieja 2026\nJuega tú también en Bingo Musical: https:\/\/bingo\.rvlabs\.app\/$/);
  assert.equal(await page.evaluate(async () => { const c = await Kit.share.card({ title: 'x' }); return Kit.share.send(c); }), 'saved', 'send() takes the same fallback');
});
await test('share: where the phone can share files, Share sends the PNG through navigator.share', {}, async (page) => {
  await page.addInitScript(() => {
    window.__shared = [];
    Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: (d) => !!(d && d.files && d.files.length) });
    Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: async (d) => { window.__shared.push({ files: (d.files || []).map((f) => [f.name, f.type, f.size]), text: d.text, url: d.url }); } });
  });
  await hub(page);
  await win(page);
  await page.locator('.share-btn').click();
  await page.locator('.kit-sh-share:not([disabled])').click();
  await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 3000 });
  const [s] = await page.evaluate(() => window.__shared);
  assert.equal(s.files.length, 1);
  assert.deepEqual(s.files[0].slice(0, 2), ['bingo-musical-share.png', 'image/png']);
  assert.ok(s.files[0][2] > 20000, 'a real image');
  assert.match(s.text, /bingo\.rvlabs\.app/);
  await page.locator('dialog.kit-sheet').waitFor({ state: 'detached' });
  const text = await page.evaluate(async () => {
    window.__shared = [];
    Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: () => false });
    const c = await Kit.share.card({ title: 'x', value: '1' });
    return [await Kit.share.send(c), window.__shared[0]];
  });
  assert.equal(text[0], 'text', 'no file sharing: the text and the link');
  assert.deepEqual([text[1].files, text[1].url], [[], 'https://bingo.rvlabs.app/']);
});
for (const [width, height, text] of [[360, 640, 100], [360, 640, 130], [390, 844, 160], [1280, 720, 100]]) for (const dark of [false, true]) {
  await test('share sheet fits', { width, height, dark, text }, async (page) => {
    await hub(page);
    await win(page);
    await page.locator('.share-btn').click();
    await page.locator('.kit-sh-img').waitFor();
    await page.locator('.kit-sh-img').evaluate((img) => img.decode());
    await fits(page, ['.kit-sheet', '.kit-sh-hint', '.kit-sh-img', '.kit-sh-save'], 'share sheet');
  });
}

// ---------- kit 1.3.1: what the seven apps found ----------
await test('sound (1.3.1): a newer kit sound takes over from an older one (left() is the newer one\'s); overlap: mix keeps both', { setup: { mute: false } }, async (page) => {
  await page.addInitScript(audioProbe);
  await hub(page);
  await page.locator('[data-act=join]').click(); // the first gesture
  const r = await page.evaluate(async () => {
    const jingle = Kit.sound.play('jingle'), o1 = window.__osc;
    const error = Kit.sound.play('error'), o2 = window.__osc;
    const left = Kit.sound.left();
    Kit.sound.stop();
    const j2 = Kit.sound.play('jingle'), e2 = Kit.sound.play('error', { overlap: 'mix' });
    const leftMix = Kit.sound.left();
    Kit.sound.stop();
    return { jingle, error, o1, o2, left, j2, e2, leftMix };
  });
  assert.ok(r.jingle > 800 && r.error > 0 && r.error < r.jingle, JSON.stringify(r));
  assert.ok(r.o2 > r.o1, 'the newer sound plays (its notes are scheduled)');
  assert.ok(Math.abs(r.left - r.error) < 120, `the older jingle stopped counting: left ${r.left} ms, the error lasts ${r.error} ms`);
  assert.ok(r.leftMix > r.e2 + 200, `overlap: 'mix': the jingle still counts (${r.leftMix} ms left)`);
});
await test('share (1.3.1): the invitation: "Play it too" by default, "Made with" for an app that is not a game (option or app.json)', {}, async (page) => {
  await hub(page);
  await page.evaluate(() => Kit.config({ lang: 'en' }));
  const text = (o) => page.evaluate(async (x) => (await Kit.share.card({ title: 'Trip', value: '6', ...x })).text, o);
  assert.match(await text({}), /\nPlay it too on Bingo Musical: https:\/\/bingo\.rvlabs\.app\/$/);
  assert.match(await text({ invite: 'made' }), /\nMade with Bingo Musical: https:\/\/bingo\.rvlabs\.app\/$/);
  assert.match(await text({ invite: { es: 'Hecho con {name}', ca: 'Fet amb {name}', en: 'Kept with {name}: {url}' } }), /\nKept with Bingo Musical: https:/);
  assert.equal(await text({ invite: 'none' }), 'Trip: 6');
  await page.evaluate(() => Kit.config({ lang: 'ca' }));
  assert.match(await text({ invite: 'made' }), /\nFet amb Bingo Musical: /);
});
await test('share (1.3.1): app.json "share": { "invite": "made" } sets the app\'s invitation', {}, async (page) => {
  await page.route(/\/app\.json$/, async (route) => { const r = await route.fetch(); const j = await r.json(); route.fulfill({ response: r, json: { ...j, share: { invite: 'made' } } }); });
  await hub(page);
  assert.match(await page.evaluate(async () => (await Kit.share.card({ title: 'x', value: '1' })).text), /\nHecho con Bingo Musical: https:/);
});
await test('share (1.3.1): with real type a big value never drops a piece to a second line; Cinta is cropped to his drawing', {}, async (page) => {
  await hub(page);
  const r = await page.evaluate(async () => {
    const out = [];
    for (const value of ['1.638.400 €', '1.638.400 €\u200a', '819.200 €', '99.999.999 €', '6-7, 7-6, 10-8', '12:34:56']) {
      for (const size of ['portrait', 'square', 'story']) {
        const c = await Kit.share.card({ title: '¿Te lo llevas?', value, label: '¡Me lo he llevado todo!', lines: ['Ana · Escalón 15/15'], size });
        const v = c.layout.blocks.find((b) => b.kind === 'value');
        if (v.lines.length !== 1) out.push(`${value} ${size}: ${v.lines.map((l) => l.text).join(' | ')}`);
      }
    }
    const c = await Kit.share.card({ title: 'Hola', value: '7' });
    return { out, m: c.layout.mascot, H: c.height };
  });
  assert.deepEqual(r.out, []);
  assert.ok(r.m.h >= r.H * 0.3, `with little text Cinta is big: ${r.m.w}×${r.m.h}`);
});
for (const [width, height] of [[640, 360], [360, 640]]) for (const dark of [false, true]) { // 640×360: in an app that is played sideways
  await test('share sheet (1.3.1): with tall app buttons and text at 130 % both buttons are on the screen', { width, height, dark, text: 130, sideways: width > height }, async (page) => {
    await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: async () => {} }); Object.defineProperty(Navigator.prototype, 'canShare', { configurable: true, value: () => true }); });
    await hub(page);
    await page.addStyleTag({ content: '.btn { min-height: 64px; padding: 16px 28px; font-size: 1.25rem; }' }); // an app with big buttons (padel-score's are tall)
    await win(page);
    await page.locator('.share-btn').click();
    await page.locator('.kit-sh-img').waitFor();
    await page.locator('.kit-sh-img').evaluate((img) => img.decode());
    await page.waitForTimeout(450); // the sheet's opening animation
    const r = await page.evaluate(() => {
      const sheet = document.querySelector('.kit-sheet').getBoundingClientRect();
      const btn = (sel) => document.querySelector(sel).getBoundingClientRect();
      const img = document.querySelector('.kit-sh-img').getBoundingClientRect();
      return { bottom: Math.min(sheet.bottom, innerHeight), share: btn('.kit-sh-share').bottom, save: btn('.kit-sh-save').bottom, img: Math.round(img.height), scroll: document.querySelector('.kit-sheet').scrollTop };
    });
    assert.ok(r.share <= r.bottom + 0.5 && r.save <= r.bottom + 0.5, `Share ends at ${Math.round(r.share)}, Save at ${Math.round(r.save)}, the sheet at ${Math.round(r.bottom)}`);
    assert.equal(r.scroll, 0, 'without scrolling');
    assert.ok(r.img >= 64, `the card still shows (${r.img} px)`);
    await fits(page, ['.kit-sheet', '.kit-sh-hint', '.kit-sh-img', '.kit-sh-share', '.kit-sh-save'], 'share sheet');
  });
}

// ---------- updates and offline (a real service worker) ----------
await test('updates: no reload on first install, waits while busy, reloads once, works offline', { sw: true }, async (page, ctx) => {
  bumped = false;
  await hub(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 8000 });
  await page.evaluate(() => { window.__same = 1; });
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__same), 1, 'the first install does not reload the page');
  const cache = await page.evaluate(() => caches.keys().then((k) => k.filter((n) => !n.endsWith('-speech')))); // recorded voice clips live in their own cache, kept across releases
  assert.deepEqual(cache, [`${ID}-${VERSION}`], 'the cache is named after the version');
  assert.equal(await page.evaluate(() => {
    const r = Kit.update.registration, looked = [];
    r.update = async () => { looked.push(1); };
    document.dispatchEvent(Object.assign(new Event('visibilitychange'), { kitTurn: true }));
    delete r.update;
    return looked.length;
  }), 0, 'turning the phone (kit/turn.js) is no return to the app: no look for a new version, so no reload');
  bumped = true; // a new release is out
  await page.evaluate(() => { App.busy(true); document.dispatchEvent(new Event('visibilitychange')); }); // the app comes back to the screen
  for (let i = 0; !(await page.evaluate((v) => caches.has(v), `${ID}-${VERSION}-next`)); i++) { assert.ok(i < 80, 'the new release is not in the cache'); await page.waitForTimeout(100); } // waitForFunction takes a promise for a yes, so it cannot ask the caches
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__same), 1, 'no reload while the app is busy');
  const reloaded = page.waitForEvent('load', { timeout: 5000 });
  await page.evaluate(() => App.busy(false));
  await reloaded;
  await page.locator('.hero').waitFor();
  assert.equal(await page.evaluate(() => window.__same), undefined, 'reloaded once the app was free');
  assert.deepEqual(await page.evaluate(() => caches.keys().then((k) => k.filter((n) => !n.endsWith('-speech')))), [`${ID}-${VERSION}-next`], 'the old cache is gone');
  bumped = false;
  await ctx.setOffline(true);
  await page.reload();
  await page.locator('.hero').waitFor();
  await page.goto(cardUrl);
  await page.waitForSelector('.square');
  assert.equal(await page.locator('.square').count(), 12, 'offline card');
  await page.goto(URL_ + '#/dirigir');
  await page.click('#next');
  await page.reload();
  await page.waitForSelector('.spotify');
  assert.equal((await stored(page, 'game.nochevieja-2026')).drawn, 1, 'offline host');
  await ctx.setOffline(false);
});

// ---------- kit 1.3.2: the footer's separators and tap areas, the sheet's close button ----------
// In the page: the footer's separators that are shown sit on one line with both neighbours; the hidden ones sit at a break.
const SEPS = () => [...document.querySelectorAll('.kit-ver .kit-sep')].map((s) => {
  const mid = (r) => (r.top + r.bottom) / 2, me = s.getBoundingClientRect();
  const a = [...s.previousElementSibling.getClientRects()].pop(), b = s.nextElementSibling.getClientRects()[0];
  const apart = mid(me) < a.top || mid(me) > a.bottom || mid(me) < b.top || mid(me) > b.bottom;
  return { cut: s.classList.contains('kit-sep-cut'), shown: getComputedStyle(s).visibility !== 'hidden', apart, around: `${s.previousElementSibling.textContent} · ${s.nextElementSibling.textContent}` };
});
const twoFrames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
for (const [width, height, text] of [[360, 640, 100], [360, 640, 130], [390, 844, 160], [1280, 720, 100]]) {
  await test('footer (1.3.2): a separator never starts or ends a line, in every footer the apps have', { width, height, text }, async (page) => {
    await hub(page);
    // Footers like the apps': links (a changelog, a room, a button), `before`, the news dot, a long name, versionOnly.
    await page.evaluate(() => {
      const add = (o, cls = '') => { const el = document.createElement('footer'); el.className = `foot test-foot ${cls}`; document.body.append(el); return Kit.footer.mount(el, o); };
      // school-menu keeps each part of the line whole: `.foot .ver > * { white-space: nowrap }` (the line still breaks between them)
      document.head.insertAdjacentHTML('beforeend', '<style>.test-foot.whole .ver > * { white-space: nowrap; }</style>');
      window.__feet = [
        add({ name: 'Economics Game', version: '0.7.2', install: false, more: false, news: { href: '#/news', unseen: () => true },
          links: [{ label: { es: 'Registro de cambios', ca: 'Registre de canvis', en: 'Changelog' }, href: 'CHANGELOG.md' }, { label: '🎵 Sala de música', href: 'music/' }, { label: '💾 Tus datos', onClick: () => {} }] }),
        add({ name: 'Gym Coach', version: '0.20.4', before: () => '<p>No es consejo médico. Si algo duele, para.</p>', news: { href: '#/news', unseen: () => false } }),
        add({ name: '', version: '1.45.2', install: false, more: false }),
        add({ name: 'Laboratorio Mellis', version: '1.45.2', versionOnly: true }),
        add({ name: 'School Menu', version: '1.3.3', news: { href: '#/news', unseen: () => true } }, 'whole'),
      ];
    });
    for (let w = 360; w >= 180; w -= 6) { // every wrap a footer can get, narrower and narrower
      await page.evaluate((px) => document.querySelectorAll('.foot').forEach((f) => { f.style.width = `${px}px`; f.style.maxWidth = 'none'; }), Math.min(w, width - 32));
      await twoFrames(page); // the footer measures itself again (ResizeObserver)
      const bad = (await page.evaluate(SEPS)).filter((x) => (x.shown && x.apart) || (!x.shown && !x.apart) || x.cut === x.shown);
      assert.deepEqual(bad, [], `${w}px: a separator at a line's edge is hidden, every other one shows`);
      // (an item kept whole that is itself wider than the line, as big text on a narrow footer can make it, is not a line that failed to wrap)
      const wide = await page.evaluate(() => [...document.querySelectorAll('.test-foot .kit-ver')].filter((p) => p.scrollWidth > p.clientWidth + 1 && [...p.children].every((c) => c.getBoundingClientRect().width <= p.clientWidth + 1)).map((p) => p.textContent));
      assert.deepEqual(wide, [], `${w}px: every line still wraps (school-menu's nowrap parts too)`);
    }
    const line = await page.locator('.test-foot .kit-ver').first().evaluate((p) => p.textContent);
    assert.match(line, /Economics Game v0\.7\.2 · Novedades · Registro de cambios · 🎵 Sala de música · 💾 Tus datos · RV Labs/s, 'the same text as before: " · " between the items');
    assert.equal(await page.locator('.test-foot .kit-ver').nth(3).evaluate((p) => p.innerHTML), '<span class="kit-ver-name">Laboratorio Mellis v1.45.2</span>', 'versionOnly: the version alone, as before');
  });
}
// From the middle of an element, how far a tap still lands on it, across and down (as a finger finds it). A link broken over two
// lines is measured from the middle of its first line (`split`).
const TAP = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().width).map((e) => {
  e.scrollIntoView({ block: 'center' });
  const split = e.getClientRects().length > 1;
  const b = split ? e.getClientRects()[0] : e.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
  const on = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === e || e.contains(h)); };
  const reach = (dx, dy) => { let k = 0; while (k < 40 && on(cx + dx * (k + 1), cy + dy * (k + 1))) k++; return k; };
  // Every point of its own box takes the tap: no neighbour's tap area covers it.
  let own = true;
  for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.15, 0.5, 0.85]) own = own && on(b.left + b.width * fx, b.top + b.height * fy);
  const [t, r, bo, l] = [reach(0, -1), reach(1, 0), reach(0, 1), reach(-1, 0)];
  // Where the tap area stops, is it against something (real room used up), or in empty space? Just beyond each edge: another
  // control or the version, anything outside the footer that is not its background, or the end of the page.
  const foot = e.closest('.foot, footer') || e.parentElement;
  const SEL = 'a[href], button, [role="button"], .kit-ver-name';
  const against = (x, y) => {
    if (y >= innerHeight) return scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
    const h = document.elementFromPoint(x, y);
    if (!h || h === e || e.contains(h) || h.contains(foot)) return false;
    return !!h.closest(SEL) || !foot.contains(h);
  };
  const edge = (pts) => pts.some(([x, y]) => against(x, y));
  const along = (a, z) => Array.from({ length: 9 }, (_, i) => a + (z - a) * i / 8);
  const stop = {
    t: edge([1, 2].flatMap((d) => along(cx - l, cx + r).map((x) => [x, cy - t - d]))),
    b: edge([1, 2].flatMap((d) => along(cx - l, cx + r).map((x) => [x, cy + bo + d]))),
    l: edge([1, 2].flatMap((d) => along(cy - t, cy + bo).map((y) => [cx - l - d, y]))),
    r: edge([1, 2].flatMap((d) => along(cy - t, cy + bo).map((y) => [cx + r + d, y]))),
  };
  return { split, what: e.textContent.trim().slice(0, 20) || e.getAttribute('aria-label'), w: l + r + 1, h: t + bo + 1, bw: Math.round(b.width), bh: Math.round(b.height), own, stop };
});
for (const phone of ['fr-FR', 'es-MX', 'ca-ES', 'en-GB']) {
  await test('Spanish only on a phone set to ' + phone, { setup: { lang: 'en' } }, async (page) => {
    await page.addInitScript((l) => Object.defineProperty(navigator, 'languages', { value: [l] }), phone);
    await hub(page);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'es');
    assert.equal(await page.locator('[data-lang], .langs, #edition').count(), 0);
    assert.match(await page.innerText('.choices'), /Quiero una tarjeta/);
    await page.reload();
    await page.waitForSelector('.hero');
    assert.equal(await stored(page, 'lang'), 'es');
  });
}

for (const [width, height, dark] of [[360, 640, false], [390, 844, true], [1280, 720, false]]) {
  await test('footer (1.3.2): its links, More and the install button take a tap of about 44 px, without moving anything or covering each other', { width, height, dark }, async (page) => {
    await hub(page);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const before = await page.evaluate(() => ({ items: [...document.querySelectorAll('.foot .kit-ver > *, .foot .kit-install')].map((e) => JSON.stringify(e.getBoundingClientRect())), page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight] }));
    const taps = await page.evaluate(TAP, '.foot .kit-ver a, .foot .kit-ver button, .foot .kit-install');
    assert.equal(taps.length, 4, 'What\'s new, More, RV Labs and the install button');
    for (const t of taps) {
      assert.ok(t.own, `«${t.what}»: every point of it takes its own tap`);
      // A link the line broke in two ("RV / Labs" with some fonts) keeps its own box: the kit does not grow it. Smaller than 40
      // only where there is no more room: both edges of that side against a neighbour (two lines of links 19 px apart share them).
      if (t.split) continue;
      assert.ok(t.h >= 40 || (t.stop.t && t.stop.b), `«${t.what}» (${t.bw}×${t.bh}) takes a tap ${t.w}×${t.h}, with room left (${JSON.stringify(t.stop)})`);
      assert.ok(t.w >= 40 || (t.stop.l && t.stop.r), `«${t.what}» (${t.bw}×${t.bh}) takes a tap ${t.w}×${t.h}, with room left (${JSON.stringify(t.stop)})`);
    }
    const name = await page.evaluate(TAP, '.foot .kit-ver-name');
    assert.ok(name[0].own, 'the version (a long press starts the party) is never under a link\'s tap area');
    // Without the tap areas, everything is exactly where it was, and the page is not one pixel bigger: they move nothing.
    const without = await page.evaluate(() => {
      document.querySelectorAll('.foot .kit-ver a, .foot .kit-ver button, .foot .kit-install').forEach((e) => ['t', 'r', 'b', 'l'].forEach((k) => e.style.setProperty(`--kit-hit-${k}`, '0px')));
      return { items: [...document.querySelectorAll('.foot .kit-ver > *, .foot .kit-install')].map((e) => JSON.stringify(e.getBoundingClientRect())), page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight] };
    });
    assert.deepEqual(without, before, 'the tap areas move nothing and do not make the page bigger');
    // The app's controls above the footer keep every tap of theirs.
    const near = await page.evaluate(TAP, '[data-act=join], .bubble, #heroMascot');
    for (const t of near) assert.ok(t.own, `«${t.what}» keeps its taps`);
    // A link broken over two lines (as "RV Labs" is with some fonts) is one box per line: its neighbours still grow beside it,
    // and no tap area covers either of its lines.
    await page.evaluate(() => { document.querySelector('.foot .kit-lab').innerHTML = 'RV<br>Labs'; const f = document.querySelector('.foot'); f.style.width = `${f.getBoundingClientRect().width - 1}px`; });
    await twoFrames(page);
    const broken = await page.evaluate(() => {
      const e = document.querySelector('.foot .kit-lab');
      e.scrollIntoView({ block: 'center' });
      const rs = [...e.getClientRects()];
      const on = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === e || e.contains(h)); };
      return { lines: rs.length, own: rs.every((b) => [0.15, 0.5, 0.85].every((fx) => [0.2, 0.5, 0.8].every((fy) => on(b.left + b.width * fx, b.top + b.height * fy)))) };
    });
    assert.equal(broken.lines, 2);
    assert.ok(broken.own, 'every point of both lines of «RV Labs» takes its own tap');
    const more = (await page.evaluate(TAP, '.foot .kit-more-btn'))[0];
    assert.ok(more.own && more.w >= 40 && more.h >= 40, `«Más» beside it still takes a tap of ${more.w}×${more.h}`);
  });
}
await test('sheet (1.3.2): the close button takes a tap of 44 × 44 (it is drawn at 36), the title and the sheet stay as they were', { width: 360, height: 640 }, async (page) => {
  await hub(page);
  await page.locator('.foot .kit-more-btn').click();
  const x = page.locator('.kit-sheet-x');
  await x.waitFor();
  const [t] = await page.evaluate(TAP, '.kit-sheet-x');
  assert.deepEqual([t.bw, t.bh], [36, 36], 'drawn as before');
  assert.ok(t.w >= 44 && t.h >= 44 && t.own, `a tap of ${t.w}×${t.h}`);
  const title = await page.evaluate(TAP, '.kit-sheet-head h2');
  assert.ok(title[0].own, 'the title is not under it');
  const first = await page.evaluate(TAP, '.kit-sheet-body .kit-more-sec:first-child .kit-btn');
  assert.ok(first.length && first.every((f) => f.own), `nor the first buttons of the sheet (${JSON.stringify(first)})`);
  // An app that draws it at 40 px (economics-game) still gets 44, and an app's own hit area (school-menu's inset: -6px) wins.
  await page.addStyleTag({ content: '.kit-sheet-x { width: 40px; height: 40px; }' });
  const [t40] = await page.evaluate(TAP, '.kit-sheet-x');
  assert.ok(t40.w >= 44 && t40.w <= 46 && t40.h >= 44, `40 px drawn: ${t40.w}×${t40.h}`);
  await page.addStyleTag({ content: '.kit-sheet-x::after { content: ""; position: absolute; inset: -6px; }' });
  const [own] = await page.evaluate(TAP, '.kit-sheet-x');
  assert.ok(own.w >= 47 && own.w > t40.w, `the app's own rule wins: ${own.w}×${own.h}`);
  await x.click();
  await page.locator('.kit-sheet').waitFor({ state: 'detached', timeout: 2000 }).catch(() => {});
  assert.equal(await page.locator('.kit-sheet[open]').count(), 0, 'a tap closes it');
});
// ---------- the speech bubble (kit 1.5): the kit's .kit-bubble, tail joined and anchored, the app sets only its look ----------
const ONE = '¡Vamos!', THREE = '¡Hoy toca cantar en familia! A ver quién hace la primera línea de la partida.';
// Where the tail is, from the bubble's own box: its middle along its side, how far it sits from that side, and what it draws.
const tailOf = async (page) => (await settle(page), page.evaluate(() => {
  const b = document.getElementById('bubble'), cs = getComputedStyle(b), side = b.dataset.tail;
  const r = b.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(b);
  const lines = new Set([...range.getClientRects()].map((q) => Math.round(q.top))).size; // the lines the text takes
  const pe = (p) => { const s = getComputedStyle(b, p); return { content: s.content, x: parseFloat(s.left) + parseFloat(cs.borderLeftWidth), y: parseFloat(s.top) + parseFloat(cs.borderTopWidth), w: parseFloat(s.width), clip: s.clipPath, events: s.pointerEvents }; };
  return { side, width: r.width, height: r.height, lines, before: pe('::before'), after: pe('::after'), text: b.innerText, scroll: document.documentElement.scrollWidth, screen: innerWidth };
}));
for (const [width, height] of [[360, 640], [390, 844]]) await test('bubble (kit 1.5): the tail is on every side asked for, attached, at the same place for one line and three, nothing sideways', { width, height }, async (page) => {
  await hub(page);
  assert.deepEqual(await page.evaluate(() => { const b = document.getElementById('bubble'); return [b.tagName, b.classList.contains('kit-bubble'), b.dataset.tail, b.closest('[aria-live]')?.id]; }), ['P', true, 'left', 'view'], 'the hub\'s bubble is the kit\'s, a <p> with its tail on the left, inside the live region');
  for (const side of ['left', 'right', 'top', 'bottom']) {
    const seen = [];
    for (const text of [ONE, THREE]) {
      await page.evaluate(([s, t]) => { const b = document.getElementById('bubble'); b.dataset.tail = s; b.textContent = t; }, [side, text]);
      const t = await tailOf(page);
      const where = `${side}, «${text.slice(0, 12)}»`;
      for (const p of ['before', 'after']) {
        assert.equal(t[p].content, '""', `${where}: ::${p} is drawn, with no text (nothing for a screen reader)`);
        assert.ok(t[p].w > 10 && t[p].clip.startsWith('polygon'), `${where}: ::${p} is a triangle`);
        assert.equal(t[p].events, 'none', `${where}: ::${p} takes no taps`);
      }
      assert.equal(t.text, text, `${where}: the bubble's text is only the line`);
      // Attached: the tail's middle is on the bubble's outer edge, on its side.
      const edge = { left: [t.before.x, 0], right: [t.before.x, t.width], top: [t.before.y, 0], bottom: [t.before.y, t.height] }[side];
      assert.ok(Math.abs(edge[0] - edge[1]) < 0.75, `${where}: the tail sits on the edge (${edge[0].toFixed(2)} vs ${edge[1].toFixed(2)})`);
      assert.ok(Math.abs(t.before.x - t.after.x) < 0.01 && Math.abs(t.before.y - t.after.y) < 0.01, `${where}: outline and fill triangles together`);
      seen.push({ at: side === 'left' || side === 'right' ? t.before.y : t.before.x, lines: t.lines });
      assert.ok(t.scroll <= t.screen, `${where}: the page is ${t.scroll}px wide on a ${t.screen}px screen`);
    }
    assert.equal(seen[0].lines, 1, `${side}: «${ONE}» takes one line`);
    assert.ok(seen[1].lines >= 3, `${side}: the long line takes three lines or more (${seen[1].lines})`);
    assert.ok(Math.abs(seen[0].at - seen[1].at) < 0.5, `${side}: the tail stays put from one line to three (${seen[0].at} → ${seen[1].at})`);
  }
  // data-tail="none" (and no attribute): no tail at all.
  await page.evaluate(() => { document.getElementById('bubble').dataset.tail = 'none'; });
  assert.equal((await tailOf(page)).before.content, 'none', 'data-tail="none": no tail');
});
// Cinta's mouth: the tail points at it, one line or three, bare or in a hat (the room a hat needs moves Cinta down, not the tail off him).
for (const [width, height, season] of [[360, 640, 'none'], [390, 844, 'none'], [390, 844, 'christmas'], [360, 640, 'christmas']]) {
  await test(`bubble (kit 1.5): the tail points at Cinta's mouth (${season})`, { width, height, motion: 'reduce' }, async (page) => {
    await hub(page, `${URL_}?season=${season}`);
    for (const text of [ONE, THREE]) {
      await page.evaluate((t) => { document.getElementById('bubble').textContent = t; }, text);
      await settle(page); // a hat's jump, a pop: measured at rest
      const { tail, mouth, gap } = await page.evaluate(() => {
        const b = document.getElementById('bubble'), r = b.getBoundingClientRect(), s = getComputedStyle(b, '::before');
        const m = document.querySelector('#heroMascot .mascot-mouth').getBoundingClientRect(), pip = document.querySelector('#heroMascot svg').getBoundingClientRect();
        return { tail: r.top + parseFloat(s.top) + parseFloat(getComputedStyle(b).borderTopWidth), mouth: m.top + m.height / 2, gap: r.left - pip.right };
      });
      assert.ok(Math.abs(tail - mouth) <= 8, `«${text.slice(0, 12)}»: the tail is at ${tail.toFixed(1)}, Cinta's mouth at ${mouth.toFixed(1)}`);
      assert.ok(gap >= 12, `the bubble leaves the tail its room beside Cinta (${gap.toFixed(1)}px)`);
    }
  });
}
for (const [width, height, text, dark] of [[360, 640, 130, false], [390, 844, 160, true]]) await test('bubble (kit 1.5): with large text the tail stays attached and the line fits', { width, height, text, dark }, async (page) => {
  await hub(page);
  await page.evaluate((t) => { document.getElementById('bubble').textContent = t; }, THREE);
  const t = await tailOf(page);
  assert.ok(Math.abs(t.before.x) < 0.75 && t.before.y > 0 && t.before.y < t.height, 'the tail is on the left edge, inside its height');
  await settle(page);
  await fits(page, ['.hero', '.bubble'], 'the hub with a long line');
});
await test('bubble (kit 1.5): .pop plays the kit\'s pop, and nothing moves with reduced motion', {}, async (page) => {
  await hub(page);
  await page.locator('#heroMascot').click();
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('bubble')).animationName), 'kit-bubble-pop', 'a new line pops');
});
await test('bubble (kit 1.5): with reduced motion a new line does not pop', { motion: 'reduce' }, async (page) => {
  await hub(page);
  await page.locator('#heroMascot').click();
  assert.ok(await page.evaluate(() => document.getElementById('bubble').classList.contains('pop')), 'the app still adds .pop');
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('bubble')).animationName), 'none');
});
for (const dark of [false, true]) await test('bubble (kit 1.5): the tail is really drawn, in the bubble\'s colours', { dark, motion: 'reduce' }, async (page) => {
  await hub(page);
  const t = await tailOf(page), b = await page.locator('#bubble').boundingBox();
  const shot = () => page.screenshot({ clip: { x: Math.round(b.x - 8), y: Math.round(b.y + t.before.y - 3), width: 6, height: 6 } });
  const withTail = await shot();
  await page.evaluate(() => { document.getElementById('bubble').dataset.tail = 'none'; });
  assert.ok(!withTail.equals(await shot()), 'the pixels just outside the left edge change when the tail goes');
});
// Kit 1.6.1: whole words. A bubble's smallest width is its longest word, never one letter; a word breaks only where it is longer
// than the room the layout gives; and the bubble never carries a word off the screen. Small pages with the kit's own CSS.
const kitPage = (page, body, css = '') => page.setContent(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="${URL_}kit/kit.css"><style>body { margin: 16px; font: 18px/1.3 sans-serif; } ${css}</style></head><body>${body}</body></html>`, { waitUntil: 'load' });
const WORDS = () => [...document.querySelectorAll('.kit-bubble')].map((b) => {
  const r = b.getBoundingClientRect(), split = [];
  const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) for (const m of n.data.matchAll(/\p{L}+/gu)) {
    const rg = document.createRange(); rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
    if (new Set([...rg.getClientRects()].map((q) => Math.round(q.top))).size > 1) split.push(m[0]);
  }
  return { id: b.id, w: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right), split, page: document.documentElement.scrollWidth, screen: innerWidth };
});
await test('bubble (kit 1.6.1): whole words: the bubble\'s smallest width is its longest word, and only a word longer than the room breaks', { width: 360, height: 640 }, async (page) => {
  await kitPage(page, `
    <div style="display:grid;grid-template-columns:minmax(110px,190px) minmax(min-content,1fr);column-gap:12px"><i style="height:90px;background:#ccc"></i><p class="kit-bubble" data-tail="left" id="track">¡Menuda remontada, campeona!</p></div>
    <div style="position:relative;height:120px"><p class="kit-bubble" data-tail="bottom" id="abs" style="position:absolute;left:150px;top:0">¡Qué remontada!</p></div>
    <div style="width:210px"><p class="kit-bubble" data-tail="left" id="long" style="width:fit-content">Supercalifragilisticoexpialidosamente dicho</p></div>
    <div style="display:flex;gap:14px"><i style="flex:none;width:150px;height:90px;background:#ccc"></i><p class="kit-bubble" data-tail="left" id="row" style="flex:1">Supercalifragilisticoexpialidosamente</p></div>`);
  const [track, abs, long, row] = await page.evaluate(WORDS);
  // A min-content track (the way to let the words win over the mascot): the mascot's column gives way, no word is cut.
  assert.deepEqual(track.split, [], `a min-content track keeps «remontada» whole (bubble ${track.w}px)`);
  // Sized by its text (position: absolute, beside the edge): the bubble keeps its words (before 1.6.1: «remon-tada»).
  assert.deepEqual(abs.split, [], `an absolutely placed bubble keeps its words (${abs.w}px)`);
  // A word longer than the room breaks, inside the box it was given; and in a row whose mascot does not give way, it breaks too:
  // the bubble never takes the row off the screen.
  assert.deepEqual(long.split, ['Supercalifragilisticoexpialidosamente'], 'a word longer than the line breaks');
  assert.ok(long.w <= 210, `and the bubble stays in its 210px (${long.w}px)`);
  assert.deepEqual(row.split, ['Supercalifragilisticoexpialidosamente'], 'beside a mascot that does not give way, a too-long word breaks');
  assert.ok(row.right <= 344 && row.page <= 360, `nothing leaves the screen (${row.right}px, page ${row.page}px)`);
});
// The rule (docs/CONVENTIONS.md § 10): no word broken at the floor up to 130 % text. (At 160 % on 390 × 844 «descubrimiento» is longer than the room.)
for (const [width, height, text] of [[360, 640, 100], [360, 640, 130], [390, 844, 100]]) await test('bubble (kit 1.6.1): no line of Cinta\'s breaks a word on the hub, in any language', { width, height, text, motion: 'reduce' }, async (page) => {
  await hub(page);
  const lines = JSON.parse(readFileSync(join(ROOT, 'data/lines.json'), 'utf8'));
  const all = Object.values(lines).flatMap((pool) => ['es', 'ca', 'en'].flatMap((l) => pool[l] || []));
  const bad = [];
  for (const line of all) {
    await page.evaluate((t) => { document.getElementById('bubble').textContent = t; }, line);
    const [b] = await page.evaluate(WORDS);
    if (b.split.length || b.page > b.screen) bad.push(`«${line}»: ${b.split.join(', ') || `page ${b.page}px`}`);
  }
  assert.ok(all.length === Object.values(lines).reduce((sum, pool) => sum + pool.es.length, 0) && all.length > 0, 'the lines are there');
  assert.deepEqual(bad, [], 'every hub line keeps its words');
});
// Kit 1.6.1: a percentage --kit-tail-at (a top or bottom tail on a bubble the layout sizes) only places the tail. Before, the kit put
// it in the bubble's min-width too, where a percentage is of the parent: Mellis' clock bubble ran 40 px off the screen.
await test('bubble (kit 1.6.1): a percentage --kit-tail-at places the tail and does not stretch the bubble', { width: 360, height: 640 }, async (page) => {
  await kitPage(page, `
    <div style="display:flex;gap:4px;align-items:flex-end"><i style="flex:none;width:64px;height:60px;background:#ccc"></i><div class="kit-bubble" data-tail="top" id="clock" style="flex:1;--kit-tail-at:calc(100% - 34px)">¿Qué hora es?</div></div>
    <div style="display:flex;flex-direction:column;align-items:center;margin-top:30px"><p class="kit-bubble" data-tail="top" id="half" style="--kit-tail-at:50%">¡Sí!</p></div>
    <div style="width:240px;margin-top:30px"><p class="kit-bubble" data-tail="bottom" id="px" style="width:fit-content;--kit-tail-at:150px">Hola</p></div>`);
  const at = await page.evaluate(() => [...document.querySelectorAll('.kit-bubble')].map((b) => {
    const r = b.getBoundingClientRect(), s = getComputedStyle(b, '::before');
    return { w: r.width, right: r.right, tail: parseFloat(s.left) + parseFloat(getComputedStyle(b).borderLeftWidth), page: document.documentElement.scrollWidth };
  }));
  const [clock, half, px] = at;
  assert.ok(clock.right <= 344.5 && clock.page <= 360, `the clock's bubble stays on the screen (right edge ${clock.right}, page ${clock.page})`);
  assert.ok(Math.abs(clock.tail - (clock.w - 34)) < 5, `its tail is about 34 px from its right end (a percentage is of the inside width) (${clock.tail} of ${clock.w})`);
  assert.ok(half.w < 100, `a short line with a 50 % tail is as wide as its text needs (${half.w}px), not half the page`);
  assert.ok(Math.abs(half.tail - half.w / 2) < 1, 'and its tail is in the middle');
  assert.ok(px.w >= 150 + 30 - 0.5, `a length still makes the side long enough for the tail (${px.w}px for 150px)`);
});
// Kit 1.6.1: the top bar's name, like any small link, takes a 44 px tap with class="kit-tap", drawn and placed as it was.
for (const [width, height, text] of [[360, 640, 100], [360, 640, 130], [390, 844, 160]]) await test('top bar (kit 1.6.1): the app\'s name takes a tap of 44 px (kit-tap), nothing moves', { width, height, text }, async (page) => {
  await hub(page);
  await settle(page);
  const [brand] = await page.evaluate(TAP, '.brand');
  assert.ok(brand.h >= 44 && brand.own, `«${brand.what}» (${brand.bw}×${brand.bh}) takes a tap ${brand.w}×${brand.h}`);
  const others = await page.evaluate(TAP, '#muteBtn');
  for (const t of others) assert.ok(t.own, `«${t.what}» keeps its taps`);
  const box = async () => { await settle(page); return page.evaluate(() => ['.brand', '#muteBtn', '.hero'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.left, r.top + scrollY, r.width, r.height].map(Math.round).join(); })); };
  const before = await box();
  await page.evaluate(() => document.querySelector('.brand').classList.remove('kit-tap'));
  assert.deepEqual(await box(), before, 'kit-tap moves and resizes nothing');
  const [bare] = await page.evaluate(TAP, '.brand');
  if (text === 100) assert.ok(bare.h < 40, `without it the name is ${bare.h}px to tap (the audit's tap-size failure in four apps)`);
});
// The skeleton's own audit (not in an app made by new-app.mjs): the tap-size check measures in Chrome.
if (existsSync(join(ROOT, 'scripts/audit.mjs')) && !process.env.ONLY) {
  // The audit exits 1 when a check fails: its JSON is on stdout all the same.
  const run = (dir, ...more) => { try { return JSON.parse(execFileSync(process.execPath, [join(ROOT, 'scripts/audit.mjs'), dir, '--json', ...more], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch (e) { return JSON.parse(e.stdout); } };
  try {
    const mine = run(ROOT).checks.find((c) => c.id === 'tap-size');
    assert.equal(mine.status, 'PASS', `the skeleton passes its own tap-size check (${mine.reason})`);
    assert.equal(mine.tag, 'behaviour');
    const tmp = mkdtempSync(join(tmpdir(), 'rvlabs-taps-'));
    try {
      cpSync(ROOT, tmp, { recursive: true, filter: (src) => !/[/\\](\.git|node_modules|speech)([/\\]|$)/.test(src.slice(ROOT.length)) });
      writeFileSync(join(tmp, 'style.css'), `${readFileSync(join(tmp, 'style.css'), 'utf8')}\n.icon-btn::after { display: none; }\n`);
      const small = run(tmp).checks.find((c) => c.id === 'tap-size');
      assert.equal(small.status, 'FAIL');
      assert.match(small.reason, /button#muteBtn «Sonido» 38×38/, small.reason);
      assert.match(small.reason, /add class="kit-tap" to each/, 'it names the one-line fix (kit 1.6.1)');
      writeFileSync(join(tmp, 'index.html'), readFileSync(join(tmp, 'index.html'), 'utf8').replace('class="brand kit-tap"', 'class="brand"'));
      assert.match(run(tmp).checks.find((c) => c.id === 'tap-size').reason, /a\.brand «Bingo Musical» \d+×(1|2|3)\d\b/, 'the name in the top bar without kit-tap is too small');
      assert.equal(run(tmp, '--no-browser').checks.find((c) => c.id === 'tap-size').status, 'N/A', '--no-browser skips it');
    } finally { rmSync(tmp, { recursive: true, force: true }); }
    passed++;
  } catch (e) {
    failed++; console.error(`✗ audit (1.3.2): tap-size\n  ${e.message.split('\n').slice(0, 6).join('\n  ')}`);
  }
}

await browser.close();
await server.close();
console.log(`test-browser: ${passed} passed${failed ? `, ${failed} FAILED` : ''}`);
if (failed) process.exit(1);
