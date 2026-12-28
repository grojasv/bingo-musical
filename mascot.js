/* Cinta: the mascot of Bingo Musical, a retro cassette tape with a face, drawn as inline SVG.
 * Browser: <script src="mascot.js"></script> then Mascot.svg('cheer') or Mascot.head('idle', { size: 64 }).
 * Node:    const Mascot = require('./mascot.js')   (scripts/make-icons.mjs, scripts/og.mjs).
 * No external assets and no text. The app animates the parts by class:
 *   .mascot-body (bob), .mascot-eyes (blink), .mascot-pupils (look), .mascot-mouth (talk),
 *   .mascot-arm (wave), .mascot-leg, .mascot-spark (twinkle), .mascot-deco (hidden in icons).
 * The pose's lean or hop sits on .mascot-pose, outside .mascot-body, so CSS bob never fights it and
 * seasonal hats anchored in .mascot-body follow the cassette in every pose.
 * The global is always `Mascot`, whatever the mascot is called, so the app code never changes with it. */
(function (root) {
  'use strict';

  const NAME = 'Cinta';
  const C = {
    ink: '#1c2354',
    orange: '#ff6b3d',
    orangeHi: '#ff9673',
    orangeShade: '#de4c23',
    yellow: '#ffe14a',
    yellowHi: '#fff3a6',
    yellowShade: '#e5be17',
    teal: '#8fdcd3',
    white: '#ffffff',
    reel: '#d8e3f2',
    cheek: '#ff8fb3',
    mouth: '#d93860',
    tongue: '#ff94b2',
    spark: '#ffe14a',
  };
  const POSES = ['idle', 'cheer', 'sing', 'wait'];
  const SW = 4.2; // main contour weight (~1.9 % of the 220 height)
  const GROUND = 204; // baseline where her shoes stand
  let uid = 0; // clip path ids must be unique when several mascots share a page

  const f1 = (n) => +n.toFixed(1);
  const stroke = (w = SW) => `stroke="${C.ink}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;

  // Thin limbs get an ink edge (~6.5 wider than the coloured core) so they stay crisp at 56 px on light and dark.
  const limb = (d, w = 5, color = C.orange, edge = 6.5) =>
    `<path d="${d}" fill="none" ${stroke(w + edge)}/><path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

  // Four-point sparkle glint (RV Labs family style, marked mascot-deco).
  function glint(cx, cy, r, cls = 'mascot-spark mascot-deco') {
    const k = r * 0.34;
    const pts = [
      [cx, cy - r], [cx + k, cy - k], [cx + r, cy], [cx + k, cy + k],
      [cx, cy + r], [cx - k, cy + k], [cx - r, cy], [cx - k, cy - k],
    ].map(([x, y]) => `${f1(x)},${f1(y)}`).join(' ');
    return `<polygon class="${cls}" points="${pts}" fill="${C.spark}" ${stroke(2.6)}/>`;
  }

  // Vector musical eighth-note (no text), marked mascot-deco.
  function musicNote(x, y, s = 1, tilt = 0) {
    return `<g class="mascot-deco" transform="translate(${x},${y}) rotate(${tilt}) scale(${s})">
      <path d="M4,0 V-20 L16,-24 V-17 L8,-14.5 V0" fill="${C.yellow}" ${stroke(2.8)}/>
      <ellipse cx="0" cy="0" rx="6.5" ry="4.8" transform="rotate(-22)" fill="${C.yellow}" ${stroke(2.8)}/>
    </g>`;
  }

  // Double eighth-note beamed pair (no text), marked mascot-deco.
  function musicPair(x, y, s = 1, tilt = 0) {
    return `<g class="mascot-deco" transform="translate(${x},${y}) rotate(${tilt}) scale(${s})">
      <path d="M4,2 V-18 L22,-23 V-3 M4,-12 L22,-17" fill="none" ${stroke(5.8)}/>
      <path d="M4,2 V-18 L22,-23 V-3 M4,-12 L22,-17" fill="none" stroke="${C.yellow}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <ellipse cx="0" cy="2" rx="6" ry="4.4" transform="rotate(-20 0 2)" fill="${C.yellow}" ${stroke(2.6)}/>
      <ellipse cx="18" cy="-3" rx="6" ry="4.4" transform="rotate(-20 18 -3)" fill="${C.yellow}" ${stroke(2.6)}/>
    </g>`;
  }

  // ---------- the poses ----------
  // Pose lean or hop sits on .mascot-pose so .mascot-body's bob and costume anchors stay aligned.
  const LEAN = {
    idle: '',
    cheer: 'translate(0,-10)',
    sing: 'rotate(4 100 176)',
    wait: 'rotate(-10 100 176)',
  };

  const P = {
    idle: {
      look: [1.5, 0.5],
      arms: {
        // Left hand jauntily on hip (front glove), right hand waving warmly.
        l: ['M34,122 Q12,132 28,148', [31, 148], true],
        r: ['M166,114 Q186,102 186,78', [186, 75], false],
      },
      shoes: [[79, GROUND, -1, 0], [121, GROUND, 1, 0]],
      legs: ['M79,154 Q77,174 79,192', 'M121,154 Q123,174 121,192'],
    },
    cheer: {
      look: [0, 0],
      arms: {
        // Both arms thrown wide and high in a V victory!
        l: ['M34,104 Q14,80 18,44', [18, 41], false],
        r: ['M166,104 Q186,80 182,44', [182, 41], false],
      },
      shoes: [[72, GROUND - 4, -1, 20], [128, GROUND - 4, 1, -20]],
      legs: ['M79,154 Q70,174 74,188', 'M121,154 Q130,174 126,188'],
    },
    sing: {
      look: [1, -1],
      arms: {
        // Left arm sweeping out in show-woman flair; right hand in front holding a retro stage mic!
        l: ['M34,112 Q12,96 14,68', [14, 65], false],
        r: ['M166,124 Q190,126 179,102', [178, 100], true],
      },
      shoes: [[79, GROUND, -1, 0], [125, GROUND - 2, 1, -15]],
      legs: ['M79,154 Q77,174 79,192', 'M121,154 Q125,174 124,190'],
    },
    wait: {
      look: [-3.2, -1.8],
      arms: {
        // Left hand cupped up listening; right hand resting gently on hip.
        l: ['M34,112 Q14,98 25,75', [27, 73], true],
        r: ['M166,122 Q188,134 172,149', [169, 149], true],
      },
      shoes: [[80, GROUND, -1, 4], [120, GROUND, 1, 2]],
      legs: ['M80,154 Q78,174 80,192', 'M120,154 Q122,174 120,192'],
    },
  };

  // ---------- shoes and legs ----------
  function shoe([x, y, dir, tilt]) {
    // Chunky yellow sneaker drawn facing right around sole bottom (0, 0), mirrored by dir.
    return `<g class="mascot-shoe" transform="translate(${x},${y}) rotate(${tilt}) scale(${dir},1)">
      <path d="M-12,-4 Q-13,-14 -4,-15 L5,-15 Q16,-14 20,-5 Q21,0 14,0 H-9 Q-13,0 -12,-4 Z" fill="${C.yellow}" ${stroke(3.6)}/>
      <path d="M-10,-3.5 H16" stroke="${C.yellowShade}" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M7,-11 Q12,-10 16,-6" fill="none" stroke="${C.white}" stroke-width="2.4" stroke-linecap="round"/>
    </g>`;
  }

  function legs(p) {
    return `<g class="mascot-leg mascot-leg-l">${limb(p.legs[0], 5.5, C.orange, 6.5)}</g>
      <g class="mascot-leg mascot-leg-r">${limb(p.legs[1], 5.5, C.orange, 6.5)}</g>
      ${p.shoes.map(shoe).join('')}`;
  }

  // ---------- retro stage microphone (held in front in sing) ----------
  function mic() {
    // Drawn in front of the shell, tilted cleanly up-left from her right hand at (178, 100).
    return `<g class="mascot-mic" transform="translate(178,99) rotate(-14)">
      <rect x="-4" y="-29" width="8" height="33" rx="3.8" fill="${C.ink}" ${stroke(2.6)}/>
      <rect x="-5.5" y="-32" width="11" height="5.5" rx="2.5" fill="${C.yellow}" ${stroke(2.4)}/>
      <circle cx="0" cy="-42" r="11.2" fill="${C.yellow}" ${stroke(3.4)}/>
      <path d="M-9.5,-42 H9.5 M-7.5,-47 H7.5 M-7.5,-37 H7.5" stroke="${C.ink}" stroke-width="2" stroke-linecap="round"/>
      <path d="M-5,-48 A7.5,7.5 0 0 1 2,-50" fill="none" stroke="${C.white}" stroke-width="2.2" stroke-linecap="round"/>
    </g>`;
  }

  // ---------- arms and white host gloves ----------
  const glove = ([x, y]) =>
    `<ellipse cx="${x}" cy="${y}" rx="8.8" ry="8.2" fill="${C.white}" ${stroke(3.5)}/>
     <path d="M${x - 3},${y - 3} Q${x},${y - 5.5} ${x + 3},${y - 4}" fill="none" stroke="${C.reel}" stroke-width="2" stroke-linecap="round"/>`;

  function armsBack(p) {
    // Arms whose limb starts behind the cassette; gloves marked front render after the shell.
    const one = (side, [d, h, front]) =>
      `<g class="mascot-arm mascot-arm-${side}">${limb(d, 5, C.orange, 6.5)}${front ? '' : glove(h)}</g>`;
    return one('l', p.arms.l) + one('r', p.arms.r);
  }

  function armsFront(pose, p) {
    let out = '';
    if (p.arms.l[2]) out += `<g class="mascot-arm mascot-arm-l-front">${glove(p.arms.l[1])}</g>`;
    if (p.arms.r[2]) out += `<g class="mascot-arm mascot-arm-r-front">${pose === 'sing' ? mic() : ''}${glove(p.arms.r[1])}</g>`;
    return out;
  }

  // ---------- cassette shell, label, bottom trapezoid ----------
  function shell(clipShell, clipLabel) {
    const screws = [[40, 70], [160, 70], [40, 148], [160, 148]]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.2" fill="${C.ink}"/>`).join('');
    return `<clipPath id="${clipShell}"><rect x="32" y="62" width="136" height="94" rx="14"/></clipPath>
      <clipPath id="${clipLabel}"><rect x="43" y="72" width="114" height="61" rx="7.5"/></clipPath>
      <rect x="32" y="62" width="136" height="94" rx="14" fill="${C.orange}"/>
      <g clip-path="url(#${clipShell})">
        <rect x="32" y="62" width="136" height="10" fill="${C.orangeHi}"/>
        <path d="M32,147 H168 V156 H32 Z M160,62 H168 V156 H160 Z" fill="${C.orangeShade}" opacity="0.6"/>
        <path d="M46,66.5 H88" stroke="${C.white}" stroke-width="3" stroke-linecap="round" opacity="0.45"/>
      </g>
      <rect x="32" y="62" width="136" height="94" rx="14" fill="none" ${stroke(SW)}/>
      ${screws}
      <rect x="43" y="72" width="114" height="61" rx="7.5" fill="${C.white}"/>
      <g clip-path="url(#${clipLabel})">
        <rect x="43" y="72" width="114" height="4.6" fill="${C.yellow}"/>
        <rect x="43" y="76.6" width="114" height="3.4" fill="${C.teal}"/>
      </g>
      <rect x="43" y="72" width="114" height="61" rx="7.5" fill="none" ${stroke(3.6)}/>
      <path d="M62,156 L69,137 L131,137 L138,156 Z" fill="${C.yellow}" ${stroke(3.8)}/>
      <path d="M72,140.5 H128" stroke="${C.yellowHi}" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M64,152.5 H136" stroke="${C.yellowShade}" stroke-width="2.8" stroke-linecap="round"/>
      <circle cx="81" cy="147" r="2.9" fill="${C.ink}"/>
      <circle cx="119" cy="147" r="2.9" fill="${C.ink}"/>
      <rect x="96" y="145" width="8" height="4" rx="2" fill="${C.ink}"/>
      <rect x="52" y="89" width="96" height="37" rx="18.5" fill="${C.ink}"/>`;
  }

  // ---------- face: reel-eyes, brows, lashes, cheeks, mouth ----------
  const EYE = { l: [70.5, 107.5], r: [129.5, 107.5], r0: 13.5 };

  function brows(pose) {
    const line = (d) => `<path d="${d}" fill="none" ${stroke(3)}/>`;
    if (pose === 'cheer') return line('M61,84 Q70.5,79.5 80,84 M120,84 Q129.5,79.5 139,84');
    if (pose === 'sing') return line('M61,83.5 Q70.5,79 80,83.5 M120,85 Q129.5,80.5 139,85');
    if (pose === 'wait') return line('M61,84 Q70.5,79.5 80,83.5 M120,85.5 L139,84.5');
    return '';
  }

  function eyes(pose, look) {
    const [lx, ly] = EYE.l, [rx, ry] = EYE.r, r0 = EYE.r0;
    const reel = (cx, cy) =>
      `<circle cx="${cx}" cy="${cy}" r="${r0}" fill="${C.white}"/>
       <circle cx="${cx}" cy="${cy}" r="${r0 - 2.4}" fill="none" stroke="${C.reel}" stroke-width="2.1" stroke-dasharray="3.6 3.8"/>`;
    // Graceful upturned show-woman eyelash flicks at the top-outer visor corners.
    const lashes = `<path d="M53,95 Q48.5,92.5 46.5,89 M56,91 Q53.5,87.5 52.5,84.5 M147,95 Q151.5,92.5 153.5,89 M144,91 Q146.5,87.5 147.5,84.5" fill="none" ${stroke(2.7)}/>`;

    if (pose === 'cheer') {
      return `${brows(pose)}${lashes}<g class="mascot-eyes">
        ${reel(lx, ly)}${reel(rx, ry)}
        <path d="M${lx - 7},${ly + 2} Q${lx},${ly - 7.5} ${lx + 7},${ly + 2} M${rx - 7},${ry + 2} Q${rx},${ry - 7.5} ${rx + 7},${ry + 2}" fill="none" ${stroke(4)}/>
        <g class="mascot-pupils"></g>
      </g>`;
    }

    const pupil = (cx, cy, pr = 7.2) =>
      `<circle cx="${cx}" cy="${cy}" r="${pr}" fill="${C.ink}"/>
       <circle cx="${cx + 2.4}" cy="${cy - 2.4}" r="2.6" fill="${C.white}"/>
       <circle cx="${cx - 2.1}" cy="${cy + 2.4}" r="1.2" fill="${C.white}"/>`;

    if (pose === 'sing') {
      // Sparkling wide left eye + playful show-woman wink on the right eye.
      return `${brows(pose)}${lashes}<g class="mascot-eyes">
        ${reel(lx, ly)}${reel(rx, ry)}
        <g class="mascot-pupils"><g transform="translate(${look[0]},${look[1]})">${pupil(lx, ly, 7.4)}</g></g>
        <path d="M${rx - 7},${ry + 1.5} Q${rx},${ry - 7} ${rx + 7},${ry + 1.5}" fill="none" ${stroke(4)}/>
      </g>`;
    }

    const [dx, dy] = look;
    return `${brows(pose)}${lashes}<g class="mascot-eyes">
      ${reel(lx, ly)}${reel(rx, ry)}
      <g class="mascot-pupils"><g transform="translate(${dx},${dy})">${pupil(lx, ly)}${pupil(rx, ry)}</g></g>
    </g>`;
  }

  function mouth(pose) {
    const m = (s) => `<g class="mascot-mouth">${s}</g>`;
    if (pose === 'cheer') {
      return m(`<path d="M87,101 Q100,123 113,101 Q100,104 87,101 Z" fill="${C.mouth}" stroke="${C.white}" stroke-width="2.8" stroke-linejoin="round"/>
        <path d="M94,113 Q100,109 106,113 Q100,119 94,113 Z" fill="${C.tongue}"/>`);
    }
    if (pose === 'sing') {
      return m(`<path d="M90,101 Q100,98 110,101 Q112,120 100,121 Q88,120 90,101 Z" fill="${C.mouth}" stroke="${C.white}" stroke-width="2.9" stroke-linejoin="round"/>
        <path d="M94,115 Q100,111 106,115 Q100,120 94,115 Z" fill="${C.tongue}"/>`);
    }
    if (pose === 'wait') {
      return m(`<path d="M93,110 Q100,114.5 107.5,108" fill="none" stroke="${C.white}" stroke-width="3.6" stroke-linecap="round"/>`);
    }
    // idle: iconic warm white smile between the two reels (mock-up B)
    return m(`<path d="M89,106 Q100,118.5 111,106" fill="none" stroke="${C.white}" stroke-width="4" stroke-linecap="round"/>`);
  }

  function face(pose, p) {
    const cheekOp = pose === 'cheer' || pose === 'sing' ? 0.92 : 0.82;
    return `<ellipse cx="53.5" cy="127.5" rx="6.6" ry="3.5" fill="${C.cheek}" opacity="${cheekOp}"/>
      <ellipse cx="146.5" cy="127.5" rx="6.6" ry="3.5" fill="${C.cheek}" opacity="${cheekOp}"/>
      ${eyes(pose, p.look)}
      ${mouth(pose)}`;
  }

  // ---------- pose decorations (all marked mascot-deco so icons omit them) ----------
  function extras(pose) {
    if (pose === 'cheer') {
      return glint(34, 22, 10) + glint(166, 20, 9) + glint(16, 134, 6.5) + glint(184, 134, 6.5);
    }
    if (pose === 'sing') {
      return musicPair(20, 34, 0.92, -10) + musicNote(156, 26, 0.92, 12) + glint(190, 38, 5.5);
    }
    return '';
  }

  // World-space listening waves for wait (outside .mascot-pose rotation so they stay neatly inside 0..200).
  function worldExtras(pose) {
    if (pose !== 'wait') return '';
    const arc = (d) => `<path d="${d}" fill="none" ${stroke(6)}/><path d="${d}" fill="none" stroke="${C.yellow}" stroke-width="2.6" stroke-linecap="round"/>`;
    return `<g class="mascot-deco">${arc('M18,46 Q9,56 12,68')}${arc('M10,38 Q0,54 4,74')}</g>`;
  }

  // The whole cassette. full is off for head() (icons, toasts): no limbs, no shadow, no decorations.
  function draw(pose, full) {
    const p = P[pose];
    const clipShell = `mclip${uid++}`, clipLabel = `mlabel${uid++}`;
    const shadowRx = pose === 'cheer' ? 38 : 46;
    const shadow = full ? `<ellipse class="mascot-shadow mascot-deco" cx="100" cy="209" rx="${shadowRx}" ry="5.5" fill="${C.ink}" opacity="0.16"/>` : '';
    const lean = full && LEAN[pose] ? ` transform="${LEAN[pose]}"` : '';
    return `${shadow}
    <g class="mascot-pose"${lean}>
      <g class="mascot-body">
        ${full ? legs(p) : ''}
        ${full ? armsBack(p) : ''}
        ${shell(clipShell, clipLabel)}
        ${face(pose, p)}
        ${full ? armsFront(pose, p) : ''}
      </g>
      ${full ? extras(pose) : ''}
    </g>
    ${full ? worldExtras(pose) : ''}`;
  }

  const check = (pose) => (POSES.includes(pose) ? pose : 'idle');
  const size = (s, ratio) => (s ? ` width="${s}" height="${Math.round(s * ratio)}"` : '');

  const Mascot = {
    NAME,
    POSES,
    COLORS: C,
    /** The whole mascot, 200 × 220, standing on y 204. opts: { size }. */
    svg(pose = 'idle', opts = {}) {
      pose = check(pose);
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 220"${size(opts.size, 1.1)} class="mascot-svg pose-${pose}" role="img" aria-label="${NAME}">${draw(pose, true)}</svg>`;
    },
    /** The cassette without arms, legs or decoration, on a square viewBox (favicon, app icons, toasts). */
    head(pose = 'idle', opts = {}) {
      pose = check(pose);
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="24 33 152 152"${size(opts.size, 1)} class="mascot-svg mascot-head pose-${pose}" role="img" aria-label="${NAME}">${draw(pose, false)}</svg>`;
    },
  };

  if (typeof module === 'object' && module.exports) module.exports = Mascot;
  else root.Mascot = Mascot;
})(typeof self !== 'undefined' ? self : this);
