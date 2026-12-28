(() => {
  const { $, acts, view, read, save, icon, esc, mascot } = App;
  const key = () => 'game.' + App.edition().id;
  const count = () => App.edition().songs.length;
  const blank = () => ({ fingerprint: App.edition().fingerprint, order: Bingo.shuffle(count()), drawn: 0, opened: [], lineWon: false });
  const current = () => {
    const game = read(key());
    return Bingo.validGame(game, count(), App.edition().fingerprint) ? game : null;
  };
  const played = (game) => game ? game.order.slice(0, game.drawn) : [];
  const song = (n) => App.edition().songs[n - 1];

  function invitation({ changed, restart, late } = {}) {
    const url = Kit.ctx.json.url || Kit.base;
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return `<div class="invite">
      <h2>${changed ? '¡Lista nueva, partida nueva!' : '¡Todos a jugar!'}</h2>
      <p>${restart ? 'La misma tarjeta para todos. Tocad «Borrar marcas».' : 'Escanea el código, pide tarjeta y di tu nombre y número.'}</p>
      <div class="qr" role="img" aria-label="Código para entrar en Bingo Musical">${qr.createSvgTag({ scalable: true })}</div>
      <strong>${esc(new URL(url).host)}</strong>
      ${late ? '<p>¿Alguien llega tarde? Comprueba su tarjeta y enséñale qué marcar.</p>' : ''}
    </div>`;
  }
  acts.invite = () => Kit.sheet.open({ title: 'Invitar a jugar', body: invitation({ late: current()?.drawn > 0 }) });

  // Flexible label height for long titles and guest artists. The reels are Cinta's eyes.
  function tape(track) {
    return `<div class="tape">
      <div class="label">
        <b class="track-number">${track.n}</b>
        <h2>${esc(track.title)}</h2><p>${esc(track.artist)}</p>
        <div class="reels" aria-hidden="true"><i></i><svg viewBox="0 0 42 20"><path d="M5 4Q21 23 37 4" fill="none" stroke="white" stroke-width="5" stroke-linecap="round"/></svg><i></i></div>
      </div>
      <div class="base" aria-hidden="true"></div>
    </div>`;
  }
  const historyList = (numbers) => `<details class="history">
    <summary>Ya han sonado (${numbers.length})</summary>
    <ol>${numbers.slice().reverse().map((n) => `<li><b>${n}</b> ${esc(song(n).title)}</li>`).join('')}</ol>
  </details>`;

  let blockedUntil = 0;
  function host() {
    const game = current(), numbers = played(game), n = numbers.length;
    const edition = App.edition();
    App.heading(n ? `Canción ${n} de ${count()}` : 'Dirigir la partida', edition.name);
    if (!n) {
      const changed = !game && !!read(key());
      if (changed) save(key(), blank());
      view.innerHTML = `<section class="start">
        ${invitation({ changed, restart: game?.restart })}
        <div class="pair">
          <a class="btn alt" href="#/jugadores">${App.players.label()}</a>
          <button class="btn" id="next" data-act="next">Primera canción</button>
        </div>
        <p>Necesitas Spotify Premium para poner la música.</p>
      </section>`;
      return;
    }
    const track = song(numbers.at(-1)), last = n === count();
    view.innerHTML = `<section class="host">
      <progress value="${n}" max="${count()}" aria-label="Canciones que ya han sonado"></progress>
      ${tape(track)}
      <a class="btn spotify" data-act="spotify" href="https://open.spotify.com/track/${track.spotify}" rel="noreferrer">${icon('play')} Abrir en Spotify</a>
      <a class="retry" href="spotify:track:${track.spotify}">¿No se abre? Prueba así</a>
      <div class="pair">
        <a class="btn alt" href="#/comprobar">Comprobar tarjeta</a>
        <button class="btn alt" id="next" data-act="next" ${last ? 'disabled' : ''}>${last ? 'Fin de la lista' : 'Siguiente canción'}</button>
      </div>
      <div class="tools">
        <button class="plain" data-act="undo">${icon('undo')} Deshacer</button>
        <button class="plain" data-act="invite">${icon('qr')} Invitar</button>
        <a class="plain" href="#/jugadores">${icon('people')} ${App.players.label()}</a>
      </div>
      ${historyList(numbers)}
      <button class="plain restart" data-act="restart">Nueva partida</button>
    </section>`;
    highlight(game.opened.includes(track.n), last);
    if (!last && performance.now() < blockedUntil) {
      const button = $('next');
      button.disabled = true;
      setTimeout(() => { button.disabled = false; }, blockedUntil - performance.now());
    }
  }
  App.routes.dirigir = { render: host };
  function highlight(opened, last) {
    view.querySelector('.spotify').classList.toggle('alt', opened && !last);
    $('next').classList.toggle('alt', !opened || last);
    view.querySelector('.retry').style.visibility = opened ? 'visible' : 'hidden';
  }
  // Leave navigation to the original link. Some phones hand it to the app
  // and keep this document alive, others restore it from history.
  acts.spotify = (link, event) => {
    const game = current();
    const n = game?.order[game.drawn - 1];
    if (!n || !link.href.endsWith('/' + song(n).spotify)) {
      event.preventDefault();
      return host();
    }
    if (!game.opened.includes(n)) save(key(), { ...game, opened: [...game.opened, n] });
    highlight(true, game.drawn === count());
  };
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && document.body.dataset.route === 'dirigir') host();
  });
  // Save the complete order and cursor in one synchronous write before showing
  // the Spotify link. Undo only moves the cursor, so a redraw is identical.
  function commit(game) {
    save(key(), game);
    host();
    window.scrollTo(0, 0);
  }
  acts.next = () => {
    if (performance.now() < blockedUntil) return;
    const game = current() || blank();
    if (game.drawn === count()) return;
    blockedUntil = performance.now() + 900;
    commit({ ...game, drawn: game.drawn + 1 });
  };
  acts.undo = () => {
    const game = current();
    if (game?.drawn) {
      blockedUntil = 0;
      commit({ ...game, drawn: game.drawn - 1 });
    }
  };
  acts.restart = () => App.ask('¿Empezamos de cero?', 'Nueva partida', () => {
    blockedUntil = 0;
    commit({ ...blank(), restart: true });
  });

  function verdict(number, action = 'check') {
    const game = current(), hits = played(game), numbers = Bingo.card(number, count());
    const { rows, toLine, missing, bingo } = Bingo.check(numbers, hits);
    const awarded = action === 'award';
    const line = !game?.lineWon && !bingo && rows.length > 0;
    const when = Bingo.completedAt(numbers, hits);
    const left = game?.lineWon || line ? missing.length : toLine;
    const remaining = left === 1 ? 'Falta una canción.' : 'Faltan ' + left + ' canciones.';
    let title = game?.lineWon ? 'Todavía no hay bingo' : 'Todavía no hay línea';
    let message = remaining, completed;
    if (bingo) {
      title = '¡Bingo!';
      message = 'Han sonado las doce.';
      completed = when.bingo;
    } else if (line || awarded) {
      title = awarded ? '¡Línea concedida!' : '¡Línea buena!';
      message = 'Todavía no hay bingo. ' + remaining;
      completed = when.line;
    }
    view.innerHTML = `<section class="result">
      <div class="verdict">
        <div class="mini">${mascot(bingo || awarded ? 'cheer' : 'wait')}</div>
        <div><h2>${title}</h2>${completed ? `<p>Completada en la canción ${completed}</p>` : ''}<p>${message}</p></div>
      </div>
      ${App.grid(App.edition(), numbers, hits, false)}
      <div class="pair">
        ${line ? '<button class="btn" data-act="award">Dar la línea</button>' : ''}
        <a class="btn${line ? ' alt' : ''}" href="#/dirigir">Volver a la partida</a>
      </div>
      <div class="tools">
        <button class="plain" data-act="another">Comprobar otra</button>
        ${game?.lineWon ? '<button class="plain" data-act="revoke">Deshacer línea</button>' : ''}
      </div>
    </section>`;
    const who = App.players.name(number);
    App.heading((who ? who + ' · ' : '') + 'Tarjeta ' + number, App.edition().name, '#/dirigir');
    window.scrollTo(0, 0);
    // A row alone cannot confirm a shouted bingo. Wait for an explicit award.
    if (awarded || (action === 'check' && bingo)) {
      Sound.play(awarded ? 'success' : 'win');
      App.fx.burst(view.querySelector('.verdict'));
    }
    const setLine = (won) => {
      const latest = current();
      if (!latest || latest.drawn !== game.drawn || latest.order.join() !== game.order.join()) return verdict(number, 'refresh');
      save(key(), { ...latest, lineWon: won });
      verdict(number, won ? 'award' : 'revoke');
    };
    acts.award = () => setLine(true);
    acts.revoke = () => setLine(false);
  }
  function check() {
    if (read(key()) && !current()) return location.replace('#/dirigir');
    App.heading('Comprobar tarjeta', App.edition().name, '#/dirigir');
    const people = App.players.picker();
    view.innerHTML = `${people}<form class="check">
      ${people ? '' : `<div class="art">${mascot('wait')}</div>`}
      <label for="number">${people ? 'O escribe otro número' : 'Número de tarjeta'}</label>
      <input id="number" inputmode="numeric" pattern="[1-9][0-9]{2}" maxlength="3" autocomplete="off" placeholder="000" required>
      <button class="btn" disabled>Comprobar</button>
      <a class="plain" href="#/dirigir">Volver a la partida</a>
    </form>`;
    const field = $('number');
    field.oninput = () => { field.form.querySelector('button').disabled = !field.validity.valid; };
    field.form.onsubmit = (e) => {
      e.preventDefault();
      field.blur();
      verdict(Number(field.value));
    };
  }
  acts.pick = (el) => verdict(Number(el.dataset.number));
  acts.another = check;
  App.routes.comprobar = { render: check };
  window.addEventListener('storage', (event) => {
    if (document.body.dataset.route === 'dirigir' && event.key === App.store.key(key())) host();
  });
})();
