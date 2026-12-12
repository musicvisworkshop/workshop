// The scene model: everything a person can set (saved in presets), the arrangement
// presets, and compute() which turns settings + music into this frame's values.
MV.scene = (function () {
  const U = MV.util;
  const PHONE_ZOOM = 0.6;     // how far the camera pulls back in the 9:16 phone view
  const STYLES = ['waves', 'petals', 'ocean', 'drawn', 'drawnring'];          // the index is the shape number in the shader (js/shaders.js shapeD)
  const STYLE_ORDER = ['waves', 'ocean', 'petals'];      // the order of the buttons
  const STYLE_LABELS = { waves: 'Waves', ocean: 'Ocean', petals: 'Petals' };
  const MAX_TERMS = 3;
  const TERM_DRIFT = [1, -1.3, 0.8];     // how fast each term flows on its own (the drift adds to p)
  const TORN = 0.3;                      // how torn every paper edge is (fixed, the same for everyone; kept light)
  const PARTICLES = { motes: 'Light', petals: 'Petals', snow: 'Snow', sparkles: 'Sparkles', mixed: 'Light and petals', none: 'None' };
  const LENSES = { clean: 'none', watercolor: 'watercolor', riso: 'print', dreamy: 'soft glow', ascii: 'ascii' };

  // A layer's cut edge is an equation: a sum of 1-3 wave terms { a: height, k: how many, p: shift, fn: ingredient }.
  //   waves:  y = -b + a1*fn1(k1*x + p1) + a2*fn2(k2*x + p2) + ...
  //   petals: r = R*(1 + a1*fn1(k1*theta + p1) + ...)
  // The ingredients: sin (smooth), |sin| (pointy peaks / petals), round(sin) (blocky steps), wiggle (a few sines stacked).
  const FNS = ['sin', 'pointy', 'steps', 'wiggle'];
  const FN_LABELS = { sin: 'sin', pointy: '|sin|', steps: 'round(sin)', wiggle: 'wiggle' };
  function term(a, k, p, fn) { return { a, k, p: p || 0, fn: FNS.includes(fn) ? fn : (fn === true ? 'pointy' : 'sin') }; }
  function defaultTerms(style, num, amp) {
    if (style === 'petals') return [term(+(amp * 0.55).toFixed(2), Math.max(0.5, Math.round(num) / 2), 0, 'pointy')];
    return [term(+(amp * 0.18).toFixed(2), +(num * 0.55).toFixed(1), 0), term(+(amp * 0.055).toFixed(2), +(num * 1.27).toFixed(1), 1.0)];
  }
  // petals must close up into a ring: k is a whole number (half steps for |sin|, which repeats twice as often)
  function termK(style, t) {
    if (style !== 'petals') return t.k;
    return t.fn === 'pointy' ? Math.max(0.5, Math.round(t.k * 2) / 2) : Math.max(1, Math.round(t.k));
  }
  // one ingredient at u (the shader in js/shaders.js does the same maths)
  function fnValue(fn, u) {
    const w = Math.sin(u);
    if (fn === 'pointy') return Math.abs(w);
    if (fn === 'steps') { const q = w * 2, f = q - Math.floor(q); return (Math.floor(q) + U.smoothstep(0.82, 1, f)) / 2; }
    if (fn === 'wiggle') return 0.6 * w + 0.28 * Math.sin(3 * u + 1.3) + 0.14 * Math.sin(5 * u + 0.7);
    return w;
  }
  // the sum of the terms at x (or theta); amps scales every a, shift is added to every p (with its drift rate)
  function edgeValue(style, terms, x, amps, shift) {
    let v = 0;
    terms.forEach((t, j) => { v += t.a * (amps == null ? 1 : amps) * fnValue(t.fn, termK(style, t) * x + t.p + (shift || 0) * TERM_DRIFT[j]); });
    return v;
  }

  // "each layer forward": layer i (0 = back) gets i steps added to every k and p, so the tunnel changes
  // gradually from back to front. These are the terms the paper, the graph and the equation actually use.
  function layerTerms(s, i) {
    const st = s.layerStep || { k: 0, p: 0 };
    return s.layers[i].terms.map(t => Object.assign({}, t, { k: Math.max(0.1, t.k + i * st.k), p: t.p + i * st.p }));
  }

  // Drawn edges: a line people draw, kept as DRAW_N heights (-1..1) across 4 units of width that repeat.
  const DRAW_N = 64;
  // a closed drawing is a paper cut-out: its size per layer (back big -> front small, so it reads as a
  // layered paper flower even though the camera makes the front layers bigger)
  const RING_OPEN = [2.0, 1.4, 0.92, 0.56, 0.3];
  // how a drawn layer moves on its own: closed shapes spin / breathe / sway, waves drift / bob / ripple
  const MOTIONS = { ring: { spin: 'spin', breathe: 'breathe', sway: 'sway', size: 'size' }, wave: { drift: 'drift', bob: 'bob', ripple: 'ripple' } };
  function motionOf(L) {
    const kind = L.style === 'drawnring' ? 'ring' : 'wave';
    return MOTIONS[kind][L.motion] ? L.motion : kind === 'ring' ? 'spin' : 'drift';
  }
  function defaultDraw(i) {
    return Array.from({ length: DRAW_N }, (_, n) => {
      const u = n / DRAW_N * Math.PI * 2;
      return +(0.35 * Math.sin(2 * u + i * 0.9) + 0.12 * Math.sin(5 * u + i * 2.1)).toFixed(3);
    });
  }

  function layer(style, open, num, amp, extra) {
    return Object.assign({
      style, styleB: style === 'petals' ? 'waves' : 'petals', open, terms: defaultTerms(style, num, amp), color: null,
      wobble: 0.45, x: 0, y: 0, scale: 1, rot: 0, deckle: TORN, speed: 0.4, trans: 0, motion: null, mspeed: 0.3, turn: 0,
      photo: -1, photoVis: 0.6, photoMode: 'print', photoZoom: 1, photoX: 0, photoY: 0, photoTint: 0.35,
    }, extra || {});
  }
  // older saved files: num/amp -> terms, removed shapes -> the closest one left
  function upgradeLayer(L) {
    const round = { ripples: 1, clouds: 1, petals: 1 };
    const fix = st => (st === 'ocean' || st === 'drawn' || st === 'drawnring' ? st : round[st] ? 'petals' : 'waves');
    if (!Array.isArray(L.terms) || !L.terms.length) L.terms = defaultTerms(fix(L.style), L.num == null ? 4 : L.num, L.amp == null ? 0.7 : L.amp);
    L.style = fix(L.style); L.styleB = fix(L.styleB);
    L.terms = L.terms.map(t => term(t.a, t.k, t.p, t.fn || !!t.pointy));
    if (L.color === undefined) L.color = null;
    if (typeof L.trans !== 'number') L.trans = 0;
    if (typeof L.mspeed !== 'number') L.mspeed = 0.3;
    if (typeof L.turn !== 'number') L.turn = 0;
    if (!Array.isArray(L.draw) || L.draw.length !== DRAW_N) L.draw = defaultDraw(0);
    delete L.num; delete L.amp;
    return L;
  }

  // Arrangements set all five layers at once (back -> front).
  const ARRANGEMENTS = {
    ocean: { label: 'Waves', layers: [
      layer('waves', 0.3, 3, 0.55), layer('waves', 0.48, 3.5, 0.7), layer('waves', 0.6, 4, 0.8),
      layer('waves', 0.63, 4.5, 0.85), layer('waves', 0.6, 5, 0.9)] },
    blossom: { label: 'Petals', layers: [
      layer('petals', 0.68, 5, 0.5), layer('petals', 0.99, 6, 0.55, { rot: 0.3 }), layer('petals', 1.18, 7, 0.6),
      layer('petals', 1.25, 8, 0.6, { rot: 0.2 }), layer('petals', 1.24, 9, 0.65)] },
    sea: { label: 'Ocean', layers: [
      layer('ocean', 0.02, 2.6, 0.75), layer('ocean', 0.2, 3, 0.85), layer('ocean', 0.36, 3.4, 0.95),
      layer('ocean', 0.52, 3.8, 1.0), layer('ocean', 0.68, 4.2, 1.1)] },
    drawn: { label: 'Drawn', layers: [0.02, 0.2, 0.36, 0.52, 0.68].map((o, i) =>
      layer('drawn', o, 3, 0.8, { styleB: 'drawn', draw: defaultDraw(i) })) },
    tidepool: { label: 'Waves and petals', layers: [
      layer('waves', 0.3, 3, 0.6), layer('waves', 0.5, 3.5, 0.7), layer('petals', 1.1, 6, 0.5),
      layer('petals', 1.22, 8, 0.55, { rot: 0.25 }), layer('waves', 0.6, 4.5, 0.85)] },
  };

  // Shape presets: real equations behind things in nature. Picking one sets all five layers; 'try' marks
  // the one or two numbers worth dragging first (term index, key). still: no drift, so the shape holds.
  const SHAPE_PRESETS = {
    sunflower: { label: 'sunflower', style: 'petals', terms: [term(0.15, 10.5, 0, 'pointy')], try: [[0, 'k']],
      fact: '21 petals (|sin| makes 2 per k). Sunflowers grow Fibonacci numbers of petals: 13, 21, 34. Try k.' },
    heart: { label: 'heart', style: 'petals', still: true, upright: true,
      terms: [term(0.8, 0.5, 2.36, 'pointy'), term(0.35, 1, 3.14), term(0.15, 3, 0)], try: [[0, 'a']],
      fact: 'A heart curve: a notch on top from |sin|, then two waves to round the sides and point the bottom. Try the first a.' },
    snowflake: { label: 'snowflake', style: 'petals', still: true, terms: [term(0.35, 6, 1.57), term(0.12, 12, 1.57)], try: [[1, 'a']],
      fact: 'Every snow crystal has 6 arms. The second wave adds the branches: try its a.' },
    goldengate: { label: 'golden gate', style: 'ocean', still: true,
      terms: [term(0.2, 2, 4.71), term(0.04, 4, 1.57), term(0.02, 6, 4.71)], try: [[1, 'a'], [2, 'a']],
      fact: 'Bridge cables hang in a parabola. Adding waves builds its sharp towers (a Fourier series, like the FFT in step 1). Set the small a\'s to 0.' },
    purr: { label: "cat's purr", style: 'waves', terms: [term(0.1, 1, 0), term(0.03, 25, 0)], try: [[1, 'k']],
      fact: 'A slow breath with a fast purr riding on it. Cats purr about 25 to 150 times a second, down in the bass. Try the 25.' },
  };
  function applyShapePreset(s, id) {
    const P = SHAPE_PRESETS[id];
    const src = ARRANGEMENTS[P.style === 'petals' ? 'blossom' : P.style === 'ocean' ? 'sea' : 'ocean'].layers;
    s.layers.forEach((L, k) => {
      L.style = P.style; L.styleB = P.style === 'petals' ? 'waves' : 'petals';
      L.open = src[k].open; L.terms = U.deepCopy(P.terms);
      L.rot = P.upright ? 0 : src[k].rot || 0;
      L.speed = P.still ? 0 : 0.4;
    });
    s.layerStep = { k: 0, p: 0 };
    s.shapePreset = id;
    live.drift = [0, 0, 0, 0, 0];     // start from the exact shape
  }

  const DEFAULT_MODS = [
    { src: 'bass', obj: 'layer0', prop: 'depth', amt: 0.8, smooth: 0.45 },
    { src: 'bass', obj: 'layer1', prop: 'depth', amt: 0.6, smooth: 0.5 },
    { src: 'mids', obj: 'all', prop: 'open', amt: 0.45, smooth: 0.6 },
    { src: 'highs', obj: 'layer4', prop: 'sway', amt: 0.25, smooth: 0.35 },
    { src: 'highs', obj: 'particles', prop: 'size', amt: 0.6, smooth: 0.5 },
    { src: 'wave', obj: 'camera', prop: 'tilt', amt: 0.5, smooth: 0.3 },
    { src: 'kick', obj: 'light0', prop: 'bright', amt: 0.6, smooth: 0.35 },
    { src: 'bar', obj: 'backlight', prop: 'color', amt: 1, smooth: 0.6 },
    { src: 'hat', obj: 'particles', prop: 'burst', amt: 0.25, smooth: 0.3 },
  ];

  // Parts of each World, in build order (js/build.js describes them for the panel).
  const PARTS = {
    paper: ['sky', 'lights', 'layers', 'particles', 'fx', 'grain'],
    constellation: ['bg', 'ring', 'wave', 'turn', 'rings', 'stars', 'glow'],
  };
  function emptyBuild() { return { paper: [], constellation: [], layers: 0 }; }
  function fullBuild() { return { paper: PARTS.paper.slice(), constellation: PARTS.constellation.slice(), layers: 5 }; }
  const isBuilt = (s, world, id) => !s.built || s.built[world].includes(id);

  function defaults() {
    return {
      version: 1,
      world: 'paper',
      con: MV.constellation ? MV.constellation.defaults() : {},
      modsByWorld: {},
      // what has been built so far in each World (the stage starts empty and grows part by part)
      built: emptyBuild(),
      palette: 0,             // a preset, or -1 = their own two colors (ownColors)
      ownColors: ['#ff9ec4', '#5b4bb0'],
      arrangement: 'drawn',
      layers: U.deepCopy(ARRANGEMENTS.drawn.layers),
      link: true,
      depthSpread: 0.6,
      paper: { fibre: 0.7, translucency: 0.65, watercolor: 0.6, glow: 0.3, grain: 0.07 },   // grain: film grain over the whole picture (its own build step, 0 to 0.1)
      backlight: { bright: 0.45, y: 0.05 },
      lights: [
        { on: true, x: 0.0, y: -0.15, depth: 1.5, color: 0, size: 0.9, bright: 0.55 },
        { on: true, x: -1.0, y: 0.35, depth: 2.6, color: 1, size: 0.6, bright: 0.45 },
        { on: false, x: 1.0, y: 0.2, depth: 3.5, color: 2, size: 0.6, bright: 0.5 },
      ],
      atmos: { haze: 0.45, bloom: 0.45, rays: 0.3, grain: 1, vignette: 0.45 },
      particles: { type: 'mixed', amount: 0.45, size: 0.5, wind: 0.3 },
      lens: 'clean',
      intensity: 0.8,
      camera: { drift: 0.4 },
      unfoldOn: false,        // switched on for good when they reach the Unfold step
      unfold: { time: null, bars: 4, open: 1, unfurl: true, shift: false, warm: true, gust: true, push: true },
      layerStep: { k: 0, p: 0 },   // each layer forward: + k, + p
      mods: [],               // people make every connection themselves
    };
  }

  // ---- "Surprise me": random but tasteful (stays inside curated ranges). ----
  function surprise(s, seed) {
    const r = U.rng(seed || (Date.now() & 0xffff));
    const pick = a => a[Math.floor(r() * a.length)];
    const keys = Object.keys(ARRANGEMENTS);
    s.arrangement = pick(keys);
    s.layers = U.deepCopy(ARRANGEMENTS[s.arrangement].layers).map((L, i) => {
      const old = s.layers[i] || {};
      L.terms.forEach(t => { t.a = +U.clamp(t.a * (0.75 + r() * 0.5), 0.02, 0.9).toFixed(2); t.k = +U.clamp(t.k + (r() - 0.5) * 1.5, 0.5, 10).toFixed(1); t.p = +(r() * 6.28).toFixed(2); });
      L.wobble = 0.2 + r() * 0.6;
      L.rot = (r() - 0.5) * 0.6;
      L.x = (r() - 0.5) * 0.15;
      ['photo', 'photoVis', 'photoMode', 'photoZoom', 'photoX', 'photoY', 'photoTint'].forEach(k => { if (k in old) L[k] = old[k]; });
      return L;
    });
    s.palette = Math.floor(r() * MV.palettes.length);
    s.particles.type = pick(['motes', 'petals', 'snow', 'sparkles', 'mixed']);
    s.lights.forEach((l, i) => {
      l.x = (r() - 0.5) * 2.0; l.y = (r() - 0.5) * 0.8; l.depth = 0.5 + r() * 3.4;
      l.color = Math.floor(r() * 6); l.on = i < 2 || r() > 0.5;
    });
    s.layerStep = { k: +((r() - 0.5) * 0.8).toFixed(1), p: +((r() - 0.5) * 1.2).toFixed(2) };
    s.atmos.haze = 0.25 + r() * 0.5; s.atmos.rays = r() * 0.6; s.atmos.bloom = 0.35 + r() * 0.45;
    return s;
  }

  // ---- Per-frame computation ----
  const live = { turn: [0, 0, 0, 0, 0], breath: [0, 0, 0, 0, 0], mclock: [0, 0, 0, 0, 0], drift: [0, 0, 0, 0, 0], unfoldFired: false, lastT: -1, flash: 0, exposure: 1, cam: null };

  // Camera stabilizer (kind to motion-sensitive viewers): whatever the music asks for, the camera
  // stays inside these limits [min, max, max speed per second] and glides there through two
  // soft smoothing stages (~0.5 s), so it can never snap, jitter or lurch.
  const CAM_LIMITS = { push: [0, 0.6, 0.4], tilt: [-0.12, 0.12, 0.15], lift: [-0.08, 0.08, 0.1], bump: [0, 0.02, 0.05] };
  const CAM_TAU = 0.25;
  function steadyCam(key, target, dt) {
    const [lo, hi, speed] = CAM_LIMITS[key];
    target = U.clamp(target, lo, hi);
    if (!live.cam) live.cam = {};
    const c = live.cam[key] || (live.cam[key] = { a: target, b: target });
    const k = 1 - Math.exp(-dt / CAM_TAU);
    c.a += (target - c.a) * k;
    c.b += U.clamp((c.a - c.b) * k, -speed * dt, speed * dt);
    return c.b;
  }

  function colorFromCycle(c, base, swatches) {
    if (!c) return U.hexToRgb(swatches[base % swatches.length]);
    const n = swatches.length;
    if (c.blend) {
      const pos = (base + c.pos) % n, i = Math.floor(pos), t = pos - i;
      return U.mixRgb(U.hexToRgb(swatches[i]), U.hexToRgb(swatches[(i + 1) % n]), t);
    }
    const a = U.hexToRgb(swatches[(base + c.from) % n]), b = U.hexToRgb(swatches[(base + c.to) % n]);
    return U.mixRgb(a, b, c.t);
  }

  // Unfold progress per layer: blooms from the back to the front.
  // the Unfold only exists once they reach the Unfold step (before that it is hidden and does nothing)
  const unfoldTime = s => (s.unfoldOn ? s.unfold.time : null);
  function unfoldProgress(s, t) {
    const T = unfoldTime(s);
    if (T === null || T === undefined) return { u: 0, layers: [0, 0, 0, 0, 0] };
    const barLen = MV.analysis.beatLen() * 4;
    const dur = Math.max(0.2, s.unfold.bars * barLen);
    const u = U.clamp((t - T) / dur, 0, 1);
    const layers = [0, 1, 2, 3, 4].map(i => U.easeInOut(U.clamp(u * 1.6 - i * 0.15, 0, 1)));
    return { u, layers };
  }

  function compute(s, t, dt, aspect) {
    const pal = MV.currentPalette(s);
    const sw = MV.paletteSwatches(pal);
    const vals = MV.analysis.at(t);
    vals.wave = MV.analysis.tempoWave(t, false);
    vals.beatwave = MV.analysis.tempoWave(t, true);

    // seeking backwards (or looping) resets one-shot things
    if (t < live.lastT - 0.05) { live.unfoldFired = false; }
    const ev = MV.analysis.eventsBetween(live.lastT < 0 ? t : live.lastT, t);
    const T = unfoldTime(s);
    if (T !== null && T !== undefined && !live.unfoldFired && t >= T && live.lastT < T + 0.25 && live.lastT >= 0) {
      ev.unfold = 1; live.unfoldFired = true;
    }
    if (T !== null && t >= T) live.unfoldFired = true;
    live.lastT = t;

    const m = MV.mod.evaluate(s.mods, vals, ev, dt, s.intensity);
    const has = id => isBuilt(s, 'paper', id);
    const uf = unfoldProgress(s, t);
    const F = { t, dt, ev, vals, pal, sw, unfold: uf, mods: m, built: s.built || fullBuild() };
    F.layerCount = s.built ? (has('layers') ? s.built.layers : 0) : 5;
    F.sky = has('sky');

    // camera: drift + modulation, and an optional push through the tunnel at the Unfold
    const cam = m.camera || {};
    const push = steadyCam('push', (s.unfold.push ? 0.35 * U.easeInOut(uf.u) : 0) + (cam.push || 0), dt);
    const bump = steadyCam('bump', cam.bump || 0, dt);
    const driftX = steadyCam('tilt', Math.sin(t * 0.13) * 0.06 * s.camera.drift + (cam.tilt || 0), dt);
    const driftY = steadyCam('lift', Math.cos(t * 0.1) * 0.035 * s.camera.drift + (cam.lift || 0), dt);
    // Pinhole camera looking down the tunnel. Layer z = 0 (back) .. 4 (front).
    // At rest the front layer has scale 1; pushing in makes everything grow, front fastest.
    const Zbase = 4 + 3 * (0.4 + s.depthSpread);
    const Zc = Zbase - push * 2.2;
    const nearest = (Zbase - 4) / 2.5;   // the front layer never magnifies more than 2.5x
    // Phone (tall) view zooms out so the narrow frame still shows most of the scene
    const zoom = aspect < 1 ? PHONE_ZOOM : 1;
    F.zoom = zoom;
    const project = z => {
      const sc = (Zbase - 4) / Math.max(nearest, Zc - z) * (1 + bump * 4) * zoom;
      return [sc, -driftX * sc, -driftY * sc];
    };
    F.project = project;
    const projNorm = project;

    // layers
    const all = m.all || {};
    F.layers = s.layers.map((L, i) => {
      const lm = m['layer' + i] || {};
      const get = k => (lm[k] || 0) + (all[k] || 0);
      // drawn layers move by their motion (its clock runs at the speed slider); the others drift as before
      const drawn = L.style === 'drawn' || L.style === 'drawnring', mo = drawn ? motionOf(L) : null;
      // a closed shape keeps its exact outline: the music (its 'depth' connection) speeds up its motion instead
      const ringL = L.style === 'drawnring', sp = L.mspeed == null ? 0.3 : L.mspeed;
      // drawn layers move with the music (their sound connection): mv is 0 in silence, about 1 when loud
      const mv = drawn ? Math.max(0, get('depth')) / 0.4 : 0, k = Math.abs(sp);
      live.breath[i] += (mv - live.breath[i]) * Math.min(1, dt * 1.5);           // a slow, smoothed copy for breathe / sway / bob
      // the motion clock: spin turns with the music; sway and bob swing at a steady pace; ripple runs at its speed
      const c = (live.mclock[i] += dt * (mo === 'spin' ? sp * mv * 3 : mo === 'sway' || mo === 'bob' ? 2.5 : sp));
      // drift slides sideways only while the music plays, faster when it's louder
      const base = drawn ? (mo === 'drift' ? k * mv * 2 : 0) : L.speed;
      live.drift[i] += dt * (base * (0.4 + 0.15 * i) + get('drift'));
      const wave = (amp, rate) => amp * Math.sin(c * rate);
      // a closed shape's gentle steady spin (its own slider), on top of whatever the music does
      const turnA = ringL ? (live.turn[i] += dt * (L.turn || 0) * 0.8) : 0;
      const u = uf.layers[i];
      return {
        style: STYLES.indexOf(L.style), styleB: STYLES.indexOf(L.styleB), inv: L.invert ? 1 : 0, draw: L.draw, trans: U.clamp(L.trans || 0, 0, 1),
        morph: s.unfold.shift ? u : 0,
        open: Math.max(0.05, L.open * (1 + get('open')) + u * 0.45 * s.unfold.open * L.open),
        // the equation: three terms (unused ones are 0); 'depth' from the music scales every height
        terms: (eff => [0, 1, 2].map(j => eff[j] || term(0, 1, 0)))(layerTerms(s, i)),
        // a drawn line keeps its heights, except with ripple, where the music swells the heights and the ripples
        amps: ringL ? 1 : U.clamp(1 + (!drawn || mo === 'ripple' ? get('depth') * 1.2 : 0) + u * 0.2, 0, 2.6),
        ripple: mo === 'ripple' ? [0.6 + 0.8 * Math.min(2, mv), c] : [0, 0],     // small ripples running along the line (size, clock)
        motion: mo, music: mv, breath: live.breath[i],  // for the 'behind the scenes' maths
        wobble: L.wobble * 0.25, deckle: TORN,      // the big slow wobble is kept small so edges don't warp
        x: L.x + get('sway'), y: L.y + (mo === 'bob' ? Math.sin(c * 1.6) * 0.12 * k * live.breath[i] : 0),   // bob: floats more when louder
        scale: L.scale * (1 + get('pulse')) * (ringL ? (mo === 'breathe' ? 1 + 0.3 * k * live.breath[i] : mo === 'size' ? 1 + 0.4 * k * Math.min(1.5, mv) : 1)
          : mo === 'breathe' ? 1 + wave(0.12, 3) : 1),
        rot: L.rot + get('spin') + turnA + (s.unfold.unfurl ? u * 0.35 * (i % 2 ? -1 : 1) : 0) + (mo === 'spin' ? c
          : mo === 'sway' ? (ringL ? Math.sin(c) * 0.5 * k * live.breath[i] : wave(0.3, 3)) : 0),
        unfurl: s.unfold.unfurl ? u * 2.2 : 0,
        phase: live.drift[i] * 2.0,
        seed: i * 0.173 + 0.11,
        glow: s.paper.glow + get('glow'),
        photoVis: U.clamp(L.photoVis + get('photo'), 0, 1),
        proj: projNorm(i),
        paper: U.hexToRgb(L.color || pal.paper[i]),
      };
    });

    // lights
    F.lights = s.lights.map((l, i) => {
      const lm = m['light' + i] || {};
      const col = l.custom ? U.hexToRgb(l.custom) : colorFromCycle(lm.color, l.color, sw);     // custom: their own pick
      const b = l.on && has('lights') ? Math.max(0, l.bright + (lm.bright || 0)) : 0;
      const pos = [l.x + (lm.x || 0), l.y + (lm.y || 0), l.depth];
      // the glow also swells a little with its sound's brightness push, so each pulse reads as bigger, not just brighter
      return { pos, col, bright: b, size: Math.max(0.1, l.size + (lm.size || 0) + Math.max(0, lm.bright || 0) * 0.3) };
    });

    // backlight + sky (warms after the Unfold if enabled)
    const bm = m.backlight || {};
    const warm = s.unfold.warm ? U.easeInOut(uf.u) : 0;
    let backBase = colorFromCycle(bm.color, 5, sw);
    backBase = U.mixRgb(backBase, U.hexToRgb(pal.lights[0]), 0.2 + 0.4 * warm);
    if (ev.unfold) live.flash = 1;
    live.flash *= Math.exp(-dt / 0.6);
    F.backBright = has('sky') ? Math.max(0, s.backlight.bright + (bm.bright || 0) + live.flash * 0.35 + warm * 0.25) : 0;
    F.backCol = backBase;
    F.skyTop = U.mixRgb(U.hexToRgb(pal.sky[0]), U.hexToRgb(pal.after[0]), warm);
    F.skyHorizon = U.mixRgb(U.hexToRgb(pal.sky[1]), U.hexToRgb(pal.after[1]), warm);
    F.fog = U.hexToRgb(pal.fog);
    const skyLum = 0.3 * F.skyTop[0] + 0.6 * F.skyTop[1] + 0.1 * F.skyTop[2];
    F.stars = U.clamp(0.6 - skyLum * 2, 0, 0.6);

    // atmosphere (flash-type values are rate limited)
    const fx = m.fx || {};
    // haze, glow and rays arrive with the atmosphere part (a little glow before, so the light still shines)
    F.fx = has('fx');
    F.grain = has('grain') ? Math.min(0.1, s.paper.grain == null ? 0.07 : s.paper.grain) : 0;     // film grain over the whole picture
    F.haze = F.fx ? U.clamp(s.atmos.haze + (fx.haze || 0), 0, 1) : 0.15;
    // glow lives in the Lights piece now: it's on once the lights are hung
    F.bloom = has('lights') || F.fx ? U.clamp(s.atmos.bloom + (fx.bloom || 0), 0, 1.4) : 0.25;
    F.rays = F.fx ? U.clamp(s.atmos.rays + (fx.rays || 0), 0, 1.4) : 0;

    // particles
    const pm = m.particles || {};
    F.particles = {
      type: s.particles.type,
      amount: has('particles') ? U.clamp(s.particles.amount + (pm.amount || 0), 0, 1.5) : 0,
      size: Math.max(0.1, s.particles.size + (pm.size || 0)),
      wind: s.particles.wind + (pm.wind || 0),
      burst: has('particles') ? (pm.burst || 0) + (ev.unfold && s.unfold.gust ? 60 : 0) : 0,
      gust: s.unfold.gust && uf.u > 0 && uf.u < 1 ? Math.sin(Math.PI * uf.u) * 1.6 : 0,   // rises and falls with the unfold itself, strongest halfway
    };
    return F;
  }

  function resetLive() { live.turn = [0, 0, 0, 0, 0]; live.breath = [0, 0, 0, 0, 0]; live.mclock = [0, 0, 0, 0, 0]; live.drift = [0, 0, 0, 0, 0]; live.unfoldFired = false; live.lastT = -1; live.flash = 0; live.cam = null; }

  return { DRAW_N, RING_OPEN, MOTIONS, motionOf, defaultDraw, SHAPE_PRESETS, applyShapePreset, STYLES, STYLE_ORDER, STYLE_LABELS, MAX_TERMS, FNS, FN_LABELS, fnValue, term, layerTerms, defaultTerms, termK, edgeValue, upgradeLayer, PARTICLES, LENSES, ARRANGEMENTS, PARTS, DEFAULT_MODS, emptyBuild, fullBuild, isBuilt, defaults, surprise, compute, resetLive, unfoldProgress };
})();
