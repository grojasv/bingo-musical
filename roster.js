// The host's player list. Names and card numbers are read aloud, typed here and kept on this phone only.
(() => {
  const { $, acts, view, read, save, icon, esc } = App;
  const key = () => 'players.' + App.edition().id;
  const list = () => Bingo.roster(read(key()));
  const button = (act) => ({ name, number }) =>
    `<li><button class="person" data-act="${act}" data-number="${number}"><span>${esc(name)}</span> <b>${number}</b></button></li>`;

  App.players = {
    name: (number) => list().find((p) => p.number === number)?.name,
    label: () => { const n = list().length; return n ? `Jugadores (${n})` : 'Jugadores'; },
    // Tap a name instead of typing a number. Never hint at who is ahead.
    picker: () => { const people = list(); return people.length ? `<section class="who">
      <h2>¿Quién ha cantado?</h2><ul class="people">${people.map(button('pick')).join('')}</ul>
    </section>` : ''; },
  };

  let editing = null; // the number of the card being corrected
  function draw(message = '') {
    const people = list(), person = people.find((p) => p.number === editing);
    if (!person) editing = null;
    App.heading(App.players.label(), App.edition().name, '#/dirigir');
    $('add').textContent = person ? 'Guardar' : 'Añadir';
    $('editing').hidden = !person;
    $('problem').textContent = message;
    $('people').innerHTML = people.map(button('person')).join('');
    $('hint').textContent = people.length ? 'Toca un nombre para cambiarlo o quitarlo.' : 'Que cada uno diga su nombre y el número de su tarjeta.';
    $('empty').hidden = !people.length;
    view.querySelector(`[data-number="${editing}"]`)?.setAttribute('aria-current', 'true');
    ready();
  }
  const ready = () => { $('add').disabled = !$('name').value.trim() || !$('card').validity.valid; };
  function fill(person) {
    editing = person?.number ?? null;
    $('name').value = person?.name ?? '';
    $('card').value = person?.number ?? '';
    draw();
  }
  function submit(event) {
    event.preventDefault();
    ready();
    if ($('add').disabled) return;
    const { players, clash, by } = Bingo.enroll(list(), { name: $('name').value, number: Number($('card').value) }, editing);
    if (clash) {
      draw(clash === 'number' ? `La ${by.number} ya la tiene ${by.name}. Pide otra tarjeta.` : `Ya está ${by.name} en la lista. Añade una inicial.`);
      return $(clash === 'number' ? 'card' : 'name').select();
    }
    save(key(), players);
    fill();
    $('name').focus(); // ready for the next voice
  }
  App.routes.jugadores = { render() {
    editing = null;
    view.innerHTML = `<section class="roster">
      <form>
        <label>Nombre<input id="name" maxlength="20" autocomplete="off" autocapitalize="words" enterkeyhint="next" required></label>
        <label>Tarjeta<input id="card" inputmode="numeric" pattern="[1-9][0-9]{2}" maxlength="3" autocomplete="off" placeholder="000" required></label>
        <button class="btn" id="add"></button>
      </form>
      <p id="problem" role="alert"></p>
      <div class="tools" id="editing"><button class="plain" data-act="remove">Quitar</button><button class="plain" data-act="keep">Cancelar</button></div>
      <p id="hint"></p>
      <ul class="people" id="people"></ul>
      <a class="btn alt" href="#/dirigir">${icon('check')} Listo</a>
      <button class="plain" id="empty" data-act="empty">Vaciar la lista</button>
    </section>`;
    view.querySelector('form').onsubmit = submit;
    $('name').oninput = $('card').oninput = ready;
    $('name').onkeydown = (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      $('card').select();
    };
    draw();
  } };
  acts.person = (el) => { fill(list().find((p) => p.number === Number(el.dataset.number))); window.scrollTo(0, 0); };
  acts.keep = () => fill();
  acts.remove = () => { save(key(), list().filter((p) => p.number !== editing)); fill(); };
  acts.empty = () => App.ask('¿Quitamos a todos los jugadores?', 'Vaciar la lista', () => { save(key(), []); fill(); });
})();
