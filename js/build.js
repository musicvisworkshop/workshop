// The build-up: each visual is made piece by piece. For every piece: what it teaches, its few controls,
// and the one thing that moves with the sound people tap (targets[0]).
// The order of parts is MV.scene.PARTS; js/ui.js shows them in the Build step.
MV.build = (function () {
  // h = panel helpers from js/ui.js: slider, select, choice, toggle, el, media, equation, palette, designer
  // Each piece has one 'target': the thing that moves with the sound people tap (suggest[0] is the one to try first).
  const WAVES = [
    {
      id: 'sky', title: 'Colors',
      teach: '',
      add: 'Add the sky',
      controls: h => [h.palette()],
      targets: [['backlight', 'bright']],
      suggest: ['bass', 'backlight', 'bright'],
      auto: true,      // always moves with the bass; no sound row (the other sounds looked the same here)
    },
    // the five paper layers, each its own step (back to front). Internally they are still the 'layers'
    // part, with s.built.layers counting how many are out.
    ...[0, 1, 2, 3, 4].map(i => ({
      id: 'layer' + (i + 1), layer: i, title: 'Paper layer ' + (i + 1),
      teach: '',
      add: 'Add paper layer ' + (i + 1),
      controls: h => [h.designer(i)],
      targets: [['layer' + i, 'depth']],
      suggest: ['bass', 'layer' + i, 'depth'],
    })),
    {
      id: 'lights', title: 'Lights',
      teach: '',
      add: 'Hang the lights',
      controls: (h, s) => [h.slider('Depth forward', s.lights[0], 'depth', 0, 4.9, 0.01, { fmt: v => 'behind layer ' + Math.min(5, Math.floor(v) + 2) }),
        h.slider('Left / right', s.lights[0], 'x', -1.5, 1.5, 0.01, { fmt: v => (v > 0 ? '+' : '') + v.toFixed(2) }),
        h.slider('Up / down', s.lights[0], 'y', -1, 1, 0.01, { fmt: v => (v > 0 ? '+' : '') + v.toFixed(2) }),
        h.colorWell('light color', () => s.lights[0].custom, () => { const sw = MV.paletteSwatches(MV.currentPalette(s)); return sw[s.lights[0].color % sw.length]; }, v => { s.lights[0].custom = v; }),
        h.slider('Brightness', s.lights[0], 'bright', 0, 3, 0.01, { fmt: v => Math.round(v / 0.55 * 100) + '%' }),
        h.slider('Glow', s.atmos, 'bloom', 0, 1, 0.01)],
      targets: [['light0', 'bright']],
      suggest: ['beat', 'light0', 'bright'],
      amount: true,          // its sound row gets a 'how much' slider
    },
    {
      id: 'particles', title: 'Particles',
      teach: '',
      add: 'Add particles',
      controls: (h, s) => [h.choices({ motes: 'Light', petals: 'Petals', snow: 'Snow' }, () => MV.particles.types(s.particles.type), list => { s.particles.type = list.length ? list.join('+') : 'none'; MV.particles.clear(); }),
        h.slider('How many', s.particles, 'amount', 0, 1, 0.01),
        // one size for all of them; each particle still gets its own random 0.7x-1.3x of it (js/particles.js)
        h.slider('Size', s.particles, 'size', 0.15, 1.5, 0.01, { fmt: v => (v / 0.5).toFixed(1) + '×' })],
      targets: [['particles', 'size']],
      suggest: ['highs', 'particles', 'size'],
    },
    {
      id: 'fx', title: 'Filter',
      teach: '',
      add: 'Add a filter',
      controls: (h, s) => [h.el('div', { class: 'mini-head', text: 'Post-processing filter' }), h.choice(MV.scene.LENSES, () => s.lens, v => { s.lens = v; })],
      targets: [],
    },
    {
      id: 'grain', title: 'Film grain',
      teach: '',
      add: 'Add film grain',
      controls: (h, s) => [h.slider('Film grain', s.paper, 'grain', 0, 0.1, 0.0025, { fmt: v => Math.round(v / 0.1 * 100) + '%' })],
      targets: [],
    },
  ];
  // the light is placed right after the colors, before any paper goes up
  WAVES.splice(1, 0, ...WAVES.splice(WAVES.findIndex(p => p.id === 'lights'), 1));

  const CON = [
    {
      id: 'bg', title: 'Background',
      teach: 'Mottled paper, or your own photo or video.',
      add: 'Lay down the background',
      controls: (h, s) => [h.conPalette(), ...h.media()],
      targets: [],
    },
    {
      id: 'ring', title: 'One ring',
      teach: 'Dots spaced evenly around a circle: <b>θᵢ = i·2π / n</b>.',
      add: 'Place the first ring',
      controls: (h, s) => [h.equation(), h.slider('Dot density (n)', s.con, 'density', 0.6, 1.5, 0.01)],
      targets: [['rings', 'breathe'], ['dots', 'size'], ['dots', 'bright']],
      suggest: ['bass', 'rings', 'breathe'],
    },
    {
      id: 'wave', title: 'The wave',
      teach: 'A sine wave nudges each dot in or out: <b>R + A·sin(kθ)</b>.',
      add: 'Make it wave',
      controls: (h, s) => [h.equation(), h.slider('Bumps round the ring (k)', s.con, 'lobes', 2, 12, 1), h.slider('Wobble (A)', s.con, 'wobble', 0, 1, 0.01)],
      targets: [['rings', 'wobble']],
      suggest: ['bass', 'rings', 'wobble'],
    },
    {
      id: 'turn', title: 'Turning',
      teach: 'Add a little to every angle and the ring turns.',
      add: 'Set it turning',
      controls: (h, s) => [h.equation(), h.slider('Resting turn', s.con, 'spin', 0, 1, 0.01)],
      targets: [['rings', 'spin']],
      suggest: ['mids', 'rings', 'spin'],
    },
    {
      id: 'rings', title: 'More rings',
      teach: 'The same ring again, at different sizes and places.',
      add: 'Add more rings',
      controls: () => [],
      targets: [['rings', 'run']],
      suggest: ['kick', 'rings', 'run'],
    },
    {
      id: 'stars', title: 'Stars and lines',
      teach: 'Bright stars, and lines of dots joining the rings.',
      add: 'Scatter the stars',
      controls: () => [],
      targets: [['dots', 'twinkle']],
      suggest: ['highs', 'dots', 'twinkle'],
    },
    {
      id: 'glow', title: 'Glow',
      teach: 'A soft halo around every dot.',
      add: 'Make it glow',
      controls: (h, s) => [h.slider('Glow', s.con, 'glow', 0, 1, 0.01), h.slider('Paper grain', s.con, 'grain', 0, 1, 0.01)],
      targets: [['glow', 'bright']],
      suggest: ['beat', 'glow', 'bright'],
    },
  ];

  const parts = world => (world === 'constellation' ? CON : WAVES);

  // Has this part been added? Paper layers count as added from the first one.
  const layerNum = id => (/^layer[1-5]$/.test(id) ? +id[5] : 0);
  const isBuilt = (s, world, id) => (layerNum(id) ? s.built[world].includes('layers') && (s.built.layers || 0) >= layerNum(id) : s.built[world].includes(id));
  function add(s, world, id) {
    const B = s.built, n = layerNum(id);
    if (n) {        // a new layer starts as a copy of the one behind it, so the stack carries on
      if (n > 1 && (B.layers || 0) < n) copyLayer(s, n - 2, n - 1);
      B.layers = Math.max(B.layers || 0, n); id = 'layers';
    }
    if (id === 'layers' && !n) B.layers = Math.min(5, (B.layers || 0) + 1);
    if (!B[world].includes(id)) B[world].push(id);
  }
  // take paper layer i out: the layers in front of it move back one place (keeping their looks and their
  // sounds), and a fresh layer waits at the end
  function removeLayer(s, i) {
    const B = s.built, S = MV.scene, n = B.layers || 0;
    if (i >= n) return;
    const fresh = MV.util.deepCopy(S.ARRANGEMENTS.drawn.layers[4]);
    s.layers.splice(i, 1); s.layers.push(fresh);
    s.layers.forEach((T, k) => { if (k >= i && k < n - 1) T.open = T.style === 'drawnring' ? S.RING_OPEN[k] : S.ARRANGEMENTS.drawn.layers[k].open; });
    s.mods = s.mods.filter(r => r.obj !== 'layer' + i);
    s.mods.forEach(r => { const m = /^layer(\d)$/.exec(r.obj); if (m && +m[1] > i) r.obj = 'layer' + (+m[1] - 1); });
    MV.mod.reset(s.mods);
    B.layers = n - 1;
    if (!B.layers) B[s.world] = B[s.world].filter(id => id !== 'layers');
  }
  function copyLayer(s, from, to) {
    const A = s.layers[from], T = s.layers[to], S = MV.scene;
    T.style = A.style; T.styleB = A.styleB; T.motion = A.motion; T.mspeed = A.mspeed; T.turn = A.turn; T.draw = A.draw ? A.draw.slice() : T.draw; T.terms = MV.util.deepCopy(A.terms);
    T.open = A.style === 'drawnring' ? S.RING_OPEN[to] : S.ARRANGEMENTS.drawn.layers[to].open;
  }
  // the first part not built yet (or the last part, once everything is built)
  function nextPart(s, world) {
    const P = parts(world);
    return P.find(p => !isBuilt(s, world, p.id)) || P[P.length - 1];
  }
  // every visual piece people can plug a sound into right now (only parts that are built)
  function targets(s, world, onlyPart) {
    const out = [];
    for (const p of parts(world)) {
      if (!isBuilt(s, world, p.id) || (onlyPart && p.id !== onlyPart)) continue;
      for (const [obj, prop] of p.targets) {
        const o = MV.mod.object(obj), pp = o.props.find(x => x.id === prop);
        out.push({ obj, prop, group: p.title, label: (o.id === 'all' ? '' : o.label + ': ') + pp.label });
      }
    }
    return out;
  }

  return { parts, isBuilt, add, removeLayer, nextPart, targets };
})();
