// Version 1 card contract. Keep the integer arithmetic, deal order and numbering stable.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Bingo = factory();
})(typeof self === 'undefined' ? this : self, function () {
  'use strict';
  const columns = 3, size = 4 * columns;
  const validNumber = (n) => Number.isInteger(n) && n >= 100 && n <= 999;

  // Mulberry32. All intermediate integers wrap to 32 bits on every JS engine.
  function seeded(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(count, random = Math.random) {
    if (!Number.isInteger(count) || count < size) throw new RangeError('Faltan canciones');
    const order = Array.from({ length: count }, (_, i) => i + 1);
    for (let i = count - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  }
  // Deal from a shuffled deck. For editions with a partial card at the end,
  // wrap around until we finish a whole card and deck together, then reshuffle.
  function card(number, count) {
    if (!validNumber(number)) throw new RangeError('Número de tarjeta no válido');
    const gcd = (a, b) => b ? gcd(b, a % b) : a;
    const batch = count / gcd(count, size);
    const index = number - 100;
    const order = shuffle(count, seeded(Math.floor(index / batch) + 1));
    const start = (index % batch) * size;
    return Array.from({ length: size }, (_, i) => order[(start + i) % count]);
  }
  function check(numbers, marked) {
    const hits = new Set(marked);
    const missing = numbers.filter((n) => !hits.has(n));
    const rows = [];
    let toLine = columns;
    for (let i = 0; i < size; i += columns) {
      const left = numbers.slice(i, i + columns).filter((n) => !hits.has(n)).length;
      if (!left) rows.push(i / columns);
      toLine = Math.min(toLine, left);
    }
    return { rows, toLine, missing, bingo: !missing.length };
  }
  // One-based draw that completed the first row or the whole card.
  // Count intervening songs too. A later check must still report the original draw.
  function completedAt(numbers, played) {
    const positions = numbers.map((n) => played.indexOf(n) + 1);
    let line = null;
    for (let i = 0; i < size; i += columns) {
      const row = positions.slice(i, i + columns);
      if (row.every(Boolean)) line = Math.min(line ?? Infinity, Math.max(...row));
    }
    return { line, bingo: positions.every(Boolean) ? Math.max(...positions) : null };
  }
  // FNV-1a over the ordered, fixed-width ASCII track ids. Display edits are harmless.
  function fingerprint(songs) {
    let hash = 0xcbf29ce484222325n;
    for (const { spotify } of songs) for (const ch of spotify) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(ch.charCodeAt(0))) * 0x100000001b3n);
    }
    return hash.toString(36);
  }
  function validGame(game, count, signature) {
    return !!signature && game?.fingerprint === signature && Array.isArray(game.opened) &&
      Array.isArray(game.order) && game.order.length === count &&
      new Set(game.order).size === count && game.order.every((n) => Number.isInteger(n) && n > 0 && n <= count) &&
      Number.isInteger(game.drawn) && game.drawn >= 0 && game.drawn <= count;
  }
  // The host's players, by name as in a Spanish phone book. A card number identifies one player.
  function roster(saved) {
    return (Array.isArray(saved) ? saved : [])
      .filter((p) => typeof p?.name === 'string' && p.name && validNumber(p.number))
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base', numeric: true }) || a.number - b.number);
  }
  // Add a player, or correct the one who had the card `was`. Names and numbers never repeat.
  function enroll(players, { name, number }, was = null) {
    name = name.trim().replace(/\s+/g, ' ');
    const others = players.filter((p) => p.number !== was);
    const same = (p) => !p.name.localeCompare(name, 'es', { sensitivity: 'base' });
    const taken = others.find((p) => p.number === number), twin = others.find(same);
    if (taken || twin) return { clash: taken ? 'number' : 'name', by: taken || twin };
    return { players: roster([...others, { name, number }]) };
  }
  return { roster, enroll, card, check, completedAt, validNumber, shuffle, fingerprint, validGame, size, columns };
});
