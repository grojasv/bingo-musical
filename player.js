(() => {
  const { $, acts, view, read, save, icon, mascot } = App;
  let edition, number, numbers, marks, lineDone, bingoDone;
  const path = () => '#/tarjeta/' + edition.id + '/' + number;
  const marksKey = (id, n) => 'marks.' + id + '.' + n;
  const lastKey = (id) => 'card.' + id;

  const sixHours = 6 * 60 * 60 * 1000;
  function saveMarks() {
    save(marksKey(edition.id, number), { fingerprint: edition.fingerprint, marks, lineDone, bingoDone, updated: Date.now() });
  }
  // Another tab's write can be visible before its storage event arrives.
  function loadMarks() {
    const stored = read(marksKey(edition.id, number));
    const changed = stored && stored.fingerprint !== edition.fingerprint;
    marks = !changed && Array.isArray(stored?.marks) ? numbers.filter((n) => stored.marks.includes(n)) : [];
    const result = Bingo.check(numbers, marks);
    lineDone = stored?.lineDone === true && result.rows.length > 0;
    bingoDone = stored?.bingoDone === true && result.bingo;
    if (changed) saveMarks();
    return { changed, ...result };
  }
  function reset(ed, n) {
    save(marksKey(ed.id, n), { fingerprint: ed.fingerprint, marks: [], lineDone: false, bingoDone: false, updated: Date.now() });
  }
  function newCard(ed, previous) {
    const next = 100 + ((previous - 100 + 1 + Math.floor(Math.random() * 899)) % 900);
    reset(ed, next);
    return '#/tarjeta/' + ed.id + '/' + next;
  }
  acts.join = () => {
    const ed = App.edition(), last = read(lastKey(ed.id));
    const base = '#/tarjeta/' + ed.id + '/';
    if (!Bingo.validNumber(last)) return App.go(base + (100 + Math.floor(Math.random() * 900)));
    const key = marksKey(ed.id, last), stored = read(key);
    if (stored?.fingerprint === ed.fingerprint && stored.marks?.length && (stored.bingoDone || Date.now() - stored.updated > sixHours)) {
      const again = { label: 'Jugar otra vez', primary: true, run() { reset(ed, last); App.go(base + last); } };
      return App.choose('¿Sigues con la tarjeta ' + last + '?', ...(stored.bingoDone ? [again] : []),
        { label: 'Tarjeta nueva', primary: !stored.bingoDone, run: () => App.go(newCard(ed, last)) },
        { label: 'Seguir', run() {
          const latest = read(key);
          if (latest) save(key, { ...latest, updated: Date.now() });
          App.go(base + last);
        } });
    }
    App.go(base + last);
  };
  acts.other = () => {
    loadMarks();
    const change = () => location.replace(newCard(edition, number));
    if (marks.length) App.ask('¿Cambias de tarjeta? Perderás las marcas.', 'Otra tarjeta', change);
    else change();
  };
  acts.clear = () => App.ask('¿Borramos todas las marcas?', 'Borrar marcas', () => {
    reset(edition, number);
    if (location.hash === path()) App.route();
    else acts.resume(); // from the giant number
  });

  function refresh() {
    const { rows, bingo, missing } = Bingo.check(numbers, marks);
    const button = $('sing'), extra = $('line-action');
    $('clear').disabled = !marks.length;
    button.disabled = !bingo && (!rows.length || lineDone);
    button.dataset.act = bingoDone ? 'clear' : 'sing';
    if (bingoDone) button.innerHTML = icon('ticket') + 'Jugar otra vez';
    else if (!button.disabled) button.innerHTML = icon('mic') + (bingo ? '¡Cantar bingo!' : '¡Cantar línea!');
    else if (lineDone) button.textContent = missing.length === 1 ? 'Falta 1 para bingo' : `Faltan ${missing.length} para bingo`;
    else button.textContent = marks.length ? `${marks.length} de ${Bingo.size} marcadas` : 'Toca las canciones que suenen';
    extra.hidden = !rows.length || (bingo && !bingoDone);
    extra.textContent = lineDone ? 'Ver número' : 'Ya han cantado línea';
    view.querySelectorAll('.square').forEach((el, i) => {
      const hit = marks.includes(numbers[i]);
      el.setAttribute('aria-pressed', String(hit));
      el.classList.toggle('marked', hit);
      el.classList.toggle('row', rows.includes(Math.floor(i / Bingo.columns)));
    });
  }
  acts.mark = (el) => {
    loadMarks();
    const n = Number(el.dataset.n);
    const on = !marks.includes(n);
    marks = on ? [...marks, n] : marks.filter((v) => v !== n);
    if (!on && !Bingo.check(numbers, marks).rows.length) lineDone = false;
    bingoDone = false;
    saveMarks();
    refresh();
  };
  // Keep the number and card in one history slot, even through repeated calls.
  const showNumber = () => location.replace(path() + '/cantar');
  acts.line = () => {
    const result = loadMarks();
    if (!result.rows.length) return refresh();
    if (lineDone) return showNumber();
    lineDone = true;
    saveMarks();
    refresh();
  };
  acts.sing = () => {
    const result = loadMarks();
    if (!result.rows.length || bingoDone) return refresh();
    lineDone = true;
    bingoDone = result.bingo;
    saveMarks();
    Sound.play(result.bingo ? 'win' : 'success');
    Sound.speak(App.line(result.bingo ? 'bingo' : 'linea'), 'es');
    showNumber();
  };
  acts.share = () => Kit.share.open({ title: '¡Bingo!', value: String(number), label: 'Tarjeta', lines: [edition.name], pose: 'cheer' });
  acts.resume = () => location.replace(path());

  function celebrate(bingo) {
    App.heading(edition.name, '', path());
    view.innerHTML = `<section class="win">
      <div class="art">${mascot(bingo ? 'cheer' : 'sing')}</div>
      <h2>${bingo ? '¡Bingo!' : '¡Línea!'}</h2>
      <div class="winning-number">Tarjeta<strong>${number}</strong></div>
      ${bingo ? `<button class="btn" data-act="clear">${icon('ticket')} Jugar otra vez</button>
        <div class="tools"><button class="plain" data-act="resume">Volver a mi tarjeta</button>
        <button class="plain" data-act="other">Otra tarjeta</button>
        <button class="plain share-btn" data-act="share">${icon('share')} Compartir</button></div>` :
        '<button class="btn" data-act="resume">Volver a mi tarjeta</button>'}
    </section>`;
    App.fx.burst(view.querySelector('h2'), { n: bingo ? 36 : 22 });
  }

  App.routes.tarjeta = { render(arg = '') {
    const parts = arg.split('/');
    edition = App.data.editions.find((e) => e.id === parts[0]);
    if (!edition || !/^[1-9]\d{2}$/.test(parts[1])) return location.replace('#/');
    number = Number(parts[1]);
    save('edition', edition.id);
    save(lastKey(edition.id), number);
    numbers = Bingo.card(number, edition.songs.length);
    const result = loadMarks();
    if (parts[2] === 'cantar' && result.rows.length) return celebrate(result.bingo);
    App.heading('Tarjeta ' + number, edition.name);
    $('heading').insertAdjacentHTML('afterbegin', `<span class="mini">${mascot('idle')}</span>`);
    view.innerHTML = `<section class="player">
      <div class="songs">${App.grid(edition, numbers, marks, true)}</div>
      <div class="call">
        <button class="btn" id="sing" data-act="sing"></button>
        <button class="plain" id="line-action" data-act="line"></button>
      </div>
      <div class="tools"><button class="plain" id="other" data-act="other">Otra tarjeta</button>
        <button class="plain" id="clear" data-act="clear">Borrar marcas</button></div>
    </section>`;
    refresh();
    if (result.changed) $('sing').textContent = '¡Lista nueva! Empezamos sin marcas.';
  } };

  // Back from the number or card must not push another copy of this card.
  $('brand').addEventListener('click', (event) => {
    if (document.body.dataset.route !== 'tarjeta') return;
    event.preventDefault();
    location.replace($('brand').hash);
  });

  window.addEventListener('storage', (event) => {
    if (document.body.dataset.route !== 'tarjeta' || event.key !== App.store.key(marksKey(edition.id, number))) return;
    const wasBingo = marks.length === Bingo.size;
    const result = loadMarks();
    if ($('sing')) refresh();
    else if (!result.rows.length || result.bingo !== wasBingo) acts.resume();
  });
})();
