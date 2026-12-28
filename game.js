// Common controls, edition selection and card rendering.
(() => {
  const { $, acts, data, esc, store, view, mascot } = App;
  // Protect touch activations before links, forms and delegated actions run.
  // Watching only screen roots leaves individual marks and button updates instant.
  let blockedUntil = 0, touch = false;
  const lastTap = new WeakMap();
  const screens = new MutationObserver((changes) => {
    for (const { target, addedNodes, removedNodes } of changes) {
      const changed = target === view ? removedNodes.length :
        [...addedNodes, ...removedNodes].some((el) => el.matches?.('dialog.kit-sheet'));
      if (changed) blockedUntil = performance.now() + 500;
    }
  });
  screens.observe(view, { childList: true });
  screens.observe(document.body, { childList: true });
  document.addEventListener('pointerdown', (event) => { touch = event.pointerType === 'touch'; }, true);
  document.addEventListener('click', (event) => {
    if (!event.detail || (!touch && event.pointerType !== 'touch')) return;
    const now = performance.now(), square = event.target.closest('[data-act="mark"]');
    if (now < blockedUntil || now - (lastTap.get(square) ?? -Infinity) < 400) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (square) lastTap.set(square, now);
  }, true);

  const paths = {
    back: 'M15 5l-7 7 7 7', sound: 'M3 9h4l5-4v14l-5-4H3z M16 9q3 3 0 6 M19 5q6 7 0 14',
    muted: 'M3 9h4l5-4v14l-5-4H3z M16 9l6 6m0-6-6 6',
    ticket: 'M3 4h18v16H3z M3 9h18 M3 14h18 M9 9v11 M15 9v11',
    play: 'M6 3l14 9-14 9z', help: 'M9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2 M12 17v.2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
    next: 'M4 5l10 7-10 7z M19 5v14', undo: 'M8 5L3 10l5 5 M4 10h10q6 0 6 6v3',
    check: 'M4 12l5 5L20 6', mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4 M9 22h6',
    people: 'M12 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M1 21v-2q0-4 7-4t7 4v2 M15 4a4 4 0 0 1 0 8 M18 15q5 1 5 4v2',
    qr: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h4v4 M14 21h2 M21 14h.1',
    share: 'M12 15V2m-5 5 5-5 5 5 M6 10H4v11h16V10h-2',
    note: 'M9 17V6l11-3v11 M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M20 14a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  };
  const icon = App.icon = (key) => `<svg class="symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;

  // Keep playing if private storage fails, but never promise persistence in that case.
  const volatile = new Map();
  App.read = (key) => volatile.has(key) ? volatile.get(key) : store.get(key);
  App.save = (key, value) => {
    if (store.set(key, value)) volatile.delete(key);
    else {
      volatile.set(key, value);
      App.toast('Este móvil no guarda la partida. No cierres la página.');
    }
  };
  const edition = App.edition = () => data.editions.find((e) => e.id === App.read('edition')) || data.editions[0];
  App.editionLabel = () => icon('note') + esc(edition().name);
  App.homeCards.push(() => `
    <div class="choices">
      ${data.editions.length > 1 ? `<select aria-label="Edición" id="edition">${data.editions.map((e) =>
        `<option value="${e.id}" ${e === edition() ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>` : ''}
      <button class="btn main-choice" data-act="join">${icon('ticket')} Quiero una tarjeta</button>
      <a class="btn alt" href="#/dirigir">${icon('play')} Dirigir la partida</a>
      <a class="plain" href="#/ayuda">${icon('help')} Cómo se juega</a>
    </div>`);
  view.addEventListener('change', (event) => {
    if (event.target.id !== 'edition') return;
    App.save('edition', event.target.value);
    App.route();
  });

  App.heading = (title, subtitle = '', back = '#/') => {
    $('brand').href = back;
    $('brand').innerHTML = icon('back');
    $('brand').setAttribute('aria-label', back === '#/' ? 'Inicio' : 'Volver');
    $('heading').innerHTML = `<h1>${esc(title)}</h1>${subtitle ? `<small>${esc(subtitle)}</small>` : ''}`;
  };
  App.choose = (title, ...choices) => {
    const sheet = Kit.sheet.open({ title, body: `
      <div class="confirm">${choices.map(({ label, primary }) =>
        `<button class="btn${primary ? '' : ' alt'}">${esc(label)}</button>`).join('')}</div>` });
    sheet.body.querySelectorAll('button').forEach((button, i) => {
      button.onclick = () => { sheet.close(); choices[i].run?.(); };
    });
  };
  App.ask = (title, label, run) => App.choose(title, { label: 'Cancelar' }, { label, run, primary: true });
  App.grid = (edition, numbers, marks, playable) => {
    const tag = playable ? 'button' : 'div';
    return `<div class="grid">${numbers.map((n) => {
      const song = edition.songs[n - 1], hit = marks.includes(n);
      const longest = Math.max(...song.title.split(' ').map((word) => word.length));
      const length = longest > 11 ? 'long' : longest >= 9 ? 'medium' : '';
      const attr = playable ? `data-act="mark" aria-pressed="${hit}"` : '';
      return `<${tag} class="square${hit ? ' marked' : ''}" data-n="${n}" ${attr}>
        <b>${n}${icon('check')}</b><span class="${length}">${esc(song.title)}</span>
      </${tag}>`;
    }).join('')}</div>`;
  };

  App.routes.ayuda = { render() {
    App.heading('Cómo se juega');
    view.innerHTML = `<div class="guide">
      <div class="art">${mascot('sing')}</div>
      <ol>
        <li><b>Una persona pone la música.</b> Elige «Dirigir la partida» y abre cada canción en Spotify Premium.</li>
        <li><b>Los demás piden tarjeta.</b> Dicen su nombre y número, y tocan cada canción que suena. Si se equivocan, vuelven a tocarla.</li>
        <li><b>Quien canta enseña su número.</b> Una fila completa es línea. Toda la tarjeta es bingo.</li>
      </ol>
      <a class="btn" href="#/">¡A jugar!</a>
    </div>`;
  } };
  // Safari and Chrome release the lock when hidden. Reacquire on return,
  // and release a late request if we left the game while it was pending.
  let lock, pending = false;
  const playing = () => ['dirigir', 'jugadores', 'comprobar', 'tarjeta'].includes(document.body.dataset.route);
  const wantsLock = () => !document.hidden && playing();
  async function wake() {
    if (!wantsLock()) {
      lock?.release().catch(() => {});
      lock = null;
    } else if (navigator.wakeLock && !pending && (!lock || lock.released)) {
      pending = true;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (!wantsLock()) await lock.release();
      } catch { /* Low battery or permission denied. Play is already saved. */ }
      finally { pending = false; }
    }
  }
  window.addEventListener('screenchange', () => {
    App.busy(playing(), 'game');
    wake();
  });
  document.addEventListener('visibilitychange', wake);

  Kit.backup.start({ describe: (copy) => App.data.editions.flatMap(({ id, name }) => {
    const n = copy['card.' + id];
    return Bingo.validNumber(n) ? [name + ' · Tarjeta ' + n] : [];
  }) });
})();
