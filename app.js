window.App = (() => {
  const VERSION = '1.0.0'; // keep in sync with CHANGELOG.md and CACHE in sw.js (scripts/validate.mjs checks)
  // The names below come from app.json (node kit/tools/app-json.mjs checks that they agree, and --write sets them).
  const ID = 'bingo-musical'; // the repo name: intro key, cache name, URL
  const STORE = 'bingo-musical'; // the storage prefix: the repo name too, unless an older app keeps its own
  const NAME = 'Bingo Musical';
  const LANGS = ['es'];
  Kit.config({ id: ID, name: NAME, version: VERSION, prefix: STORE });
  const T = {
    tabHome: { es: 'Inicio' },
    mute: { es: 'Sonido' },
    mascotLabel: { es: 'Cinta, la casete' },
    hello: { es: '¿Jugamos al bingo?' },
    updated: { es: '¡Nueva versión {v}! Mira las novedades.' },
  };

  const store = Kit.store(STORE);
  const L = Kit.i18n({ langs: LANGS, store, strings: T });
  const t = L.t;
  const fill = Kit.fill;
  const esc = Kit.esc;
  const $ = (id) => document.getElementById(id);
  const view = $('view'), foot = $('foot'), nav = $('nav'), toastEl = $('toast');
  const dateFmt = (iso) => new Intl.DateTimeFormat(Kit.locale(L.lang), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T12:00`));
  const calm = Kit.calm;

  // ---------- data: data/<name>.json, loaded once before the first render ----------
  const data = {};
  const wanted = { lines: {}, news: [], editions: [] };
  const need = (name, fallback) => { wanted[name] = fallback; };
  let news = Kit.news.create({ items: [], store }); // What's new: filled once data/news.json is in

  // ---------- the mascot: lines, bubble, toast, voice ----------
  const mascot = (pose) => (window.Mascot ? Mascot.svg(Mascot.POSES.includes(pose) ? pose : 'idle') : '');
  const lastLine = {};
  // A random line from data/lines.json, never the same one twice in a row. Falls back to T[key].
  function line(key, vars) {
    const pool = data.lines?.[key]?.[L.lang] || data.lines?.[key]?.es;
    if (!pool?.length) return t(key, vars);
    let i = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && i === lastLine[key]) i = (i + 1) % pool.length;
    lastLine[key] = i;
    return fill(pool[i], vars);
  }
  let toastTimer = 0;
  function toast(text, { pose = 'cheer', ms = 4200 } = {}) {
    toastEl.innerHTML = `<span class="toast-head">${window.Mascot ? window.Mascot.head(pose) : ''}</span><span>${esc(text)}</span>`;
    toastEl.hidden = false;
    toastEl.classList.remove('show'); void toastEl.offsetWidth; toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
  }
  // Shows a line: in the hub's bubble when it is on screen, else in a toast. Spoken unless quiet.
  function show(text, { quiet = false, pose } = {}) {
    const bubble = $('bubble');
    if (bubble) {
      bubble.textContent = text;
      bubble.classList.remove('pop'); void bubble.offsetWidth; bubble.classList.add('pop');
      if (pose && $('heroMascot')) $('heroMascot').innerHTML = mascot(pose);
    } else toast(text, { pose });
    if (!quiet) window.Sound?.speak(text, L.lang);
    return text;
  }
  // The mascot says a line from data/lines.json.
  const say = (key, vars, opts) => show(line(key, vars), opts);
  Kit.config({ say: (text) => show(text, { pose: 'cheer' }), toast: (text) => toast(text) }); // the kit speaks through Cinta

  // ---------- routes, actions, tabs ----------
  const routes = {}, acts = {}, homeCards = [];
  const tabs = [{ id: 'home', hash: '#/', icon: '🏠', label: 'tabHome' }];
  const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

  function renderHome() {
    const fresh = news.fresh();
    view.innerHTML = `
      <h1 class="logo">Bingo <b>Musical</b></h1>
      <section class="hero">
        <button type="button" class="mascot" id="heroMascot" data-act="mascot" aria-label="${esc(t('mascotLabel'))}">${mascot('idle')}</button>
        <p class="bubble kit-bubble" data-tail="left" id="bubble">${esc(line('hello'))}</p>
      </section>
      ${fresh ? `<a class="card news-card" href="#/news"><span class="pill">${esc(Kit.t('newsFresh'))}</span> <span aria-hidden="true">${esc(fresh.emoji)}</span> ${esc(t(fresh.text))}</a>` : ''}
      ${homeCards.map((f) => f()).join('')}`;
  }
  routes.home = { render: renderHome, tab: 'home' };

  acts.mascot = (el) => {
    el.classList.remove('wiggle'); void el.offsetWidth; el.classList.add('wiggle');
    window.Sound?.play('jingle'); // Cinta's own jingle (app.json "sound"); his line waits for it to end
    say('poke', {}, { pose: 'sing' });
  };
  acts.mute = () => {
    window.Sound?.setMuted(!window.Sound.muted);
    renderMute();
    window.Sound?.play('notice'); // only heard when the tap switched the sound on
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (el && acts[el.dataset.act]) acts[el.dataset.act](el, e);
  });

  let current = '';
  function route() {
    if (!loaded) return;
    const [, name = 'home', arg] = location.hash.match(/^#\/([\w-]+)(?:\/(.+))?$/) || [];
    current = Object.hasOwn(routes, name) ? name : 'home';
    const r = routes[current];
    document.body.dataset.route = current;
    toastEl.hidden = true;
    if (Kit.update.apply()) return; // a new version arrived while the app was busy: it reloads now
    $('heading').replaceChildren();
    $('brand').removeAttribute('aria-label');
    $('brand').innerHTML = current === 'home' ? App.editionLabel() : App.icon('back') + 'Inicio';
    $('brand').href = '#/';
    r.render(arg);
    window.dispatchEvent(new Event('screenchange'));
    renderNav(r.tab);
    window.scrollTo(0, 0);
  }
  function renderNav(active) {
    nav.hidden = tabs.length < 2;
    nav.innerHTML = tabs.map((x) => `<a href="${x.hash}" class="${x.id === active ? 'active' : ''}"${x.id === active ? ' aria-current="page"' : ''}><span aria-hidden="true">${x.icon}</span>${esc(t(x.label))}</a>`).join('');
  }

  // ---------- What's new (data/news.json, for players) and the changelog (CHANGELOG.md, technical): the kit draws both ----------
  routes.news = { tab: 'home', render() { news.page(view); footer.render(); } };
  routes.changelog = { tab: 'home', render() { Kit.news.changelog(view); } };

  // ---------- shell: footer (version, What's new, More, RV Labs, install), mute, language ----------
  const footer = Kit.footer.mount(foot, { name: NAME, version: VERSION, news: { href: '#/news', unseen: () => news.unseen() } });
  function renderMute() {
    const b = $('muteBtn'), m = window.Sound?.muted;
    b.innerHTML = App.icon(m ? 'muted' : 'sound');
    b.setAttribute('aria-label', t('mute'));
    b.setAttribute('aria-pressed', m ? 'false' : 'true'); // the button says "Sound": pressed while the sound is on
  }
  L.onChange(() => { renderMute(); route(); }); // the footer redraws itself on a language change
  window.addEventListener('hashchange', route);

  // ---------- updates: the kit checks on return and reloads once, never while busy (App.busy) ----------
  Kit.update.start();

  let loaded = false;
  const get = (name, d) => fetch(`data/${name}.json`, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(name); return r.json(); }).catch(() => d);
  // Runs after every script has registered its routes, tabs and data.
  window.addEventListener('DOMContentLoaded', () => {
    const names = Object.keys(wanted);
    Promise.all(names.map((n) => get(n, wanted[n]))).then(async (all) => {
      names.forEach((n, i) => { data[n] = all[i]; });
      await Kit.app();
      const editions = await Promise.all(data.editions.map((id) => get('editions/' + id, null)));
      if (!editions.length || editions.some((e) => !e)) {
        view.innerHTML = '<p>No se han podido cargar las canciones.</p><button class="btn" data-act="retry">Volver a intentar</button>';
        acts.retry = () => location.reload();
        return;
      }
      for (const edition of editions) edition.fingerprint = Bingo.fingerprint(edition.songs);
      data.editions = editions;
      news = Kit.news.create({ items: data.news, store }); // a first visit counts everything as seen
      footer.render(); // the dot for unseen news
      loaded = true;
      L.set(L.lang);
      if (Kit.update.justUpdated({ version: VERSION, store })) setTimeout(() => say('updated', { v: VERSION }, { quiet: true, pose: 'cheer' }), Kit.intro.on ? 2400 : 600);
    });
  });

  return {
    VERSION, ID, STORE, NAME, LANGS, T, t, esc, $, view, store, data, need, mascot, line, say, show, toast, calm,
    routes, acts, tabs, homeCards, go, route, dateFmt, busy: (on, who) => Kit.update.busy(on, who),
    get lang() { return L.lang; },
  };
})();
