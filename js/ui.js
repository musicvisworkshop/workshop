// Side panel: four guided steps (Song, Build, Moment, Export), one idea per screen.
// Build: the visual is made piece by piece (pieces in js/build.js). Each piece is one card: add it,
// play with its few controls, and tap a sound to make it move. No dropdowns in the taught path.
MV.ui = (function () {
  const U = MV.util, el = U.el;
  const TABS = [
    { id: 'song', label: 'Song' },
    { id: 'build', label: 'Build' },
    { id: 'moment', label: 'Unfold' },
    { id: 'export', label: 'Export' },
  ];
  let current = 'song';
  const SHOW_LATER = false;   // the 'for later' save / load settings links on the Export step
  const tabs = () => TABS;
  const isCon = () => app.state.world === 'constellation';
  let meters = [];          // { el, fn } updated every frame
  let layerTab = { build: -1 };   // which paper layer the designer edits (-1 = all of them)
  const buildAt = {};       // which part each World's Build step is showing
  const open = {};          // which <details> sections are open (kept across re-renders)
  let app;

  function init(a) {
    app = a;
    renderTabs();
    show('song');
  }

  // ---------- building blocks ----------
  function row(label, control, valueEl, hint) {
    return el('div', { class: 'row' }, [
      el('label', { text: label }), control, valueEl || null,
      hint ? el('div', { class: 'hint', text: hint }) : null,
    ]);
  }

  function slider(label, obj, key, min, max, step, opts) {
    opts = opts || {};
    const fmt = opts.fmt || (v => (Math.abs(max - min) <= 2 ? Math.round((v - min) / (max - min) * 100) + '%' : (+v).toFixed(step < 1 ? 1 : 0)));
    const val = el('span', { class: 'val', text: fmt(obj[key]) });
    const input = el('input', { type: 'range', min, max, step, value: obj[key] });
    input.addEventListener('input', () => {
      const old = obj[key], v = parseFloat(input.value);
      if (opts.set) opts.set(v, old); else obj[key] = v;
      val.textContent = fmt(v);
      opts.after && opts.after(v);
    });
    return row(label, input, val, opts.hint);
  }

  function select(label, options, get, set, hint) {
    const s = el('select');
    const entries = Array.isArray(options) ? options.map(o => (typeof o === 'object' ? o : [o, o])) : Object.entries(options);
    entries.forEach(o => {
      const [v, t] = Array.isArray(o) ? o : [o.id, o.label];
      s.appendChild(el('option', { value: v, text: t }));
    });
    s.value = String(get());
    s.addEventListener('change', () => set(s.value));
    return row(label, s, null, hint);
  }

  function toggle(label, obj, key, after) {
    const c = el('input', { type: 'checkbox' });
    c.checked = !!obj[key];
    c.addEventListener('change', () => { obj[key] = c.checked; after && after(c.checked); });
    return el('label', { class: 'toggle' }, [c, el('span', { text: label })]);
  }

  // turn closed shapes (flowers, drawn loops) inside out, so the shape becomes the negative space
  function invertToggle(layers) {
    const c = el('input', { type: 'checkbox' });
    c.checked = layers.length > 0 && layers.every(T => T.invert);
    c.addEventListener('change', () => {
      // several layers at once: the sizes fan out so every layer still shows. Paper shapes get biggest at
      // the back (or the front one would cover the rest); holes get biggest at the front (or the back ones
      // would be hidden). Unchecking puts their own sizes back.
      if (layers.length > 1) {
        if (c.checked) {
          const paper = layers[0].style === 'petals';      // an inverted flower is paper; an inverted drawn shape is a hole
          const lo = Math.min(...layers.map(T => T.open));
          const base = paper ? lo * 0.75 : lo, fan = (paper ? [5, 3.6, 2.5, 1.65, 1.0] : [1.0, 1.5, 2.0, 2.6, 3.3]).slice(-layers.length);
          layers.forEach((T, k) => { T.openBefore = T.open; T.open = +(base * fan[k]).toFixed(3); });
        } else layers.forEach(T => { if (T.openBefore != null) { T.open = T.openBefore; delete T.openBefore; } });
      }
      layers.forEach(T => { T.invert = c.checked; });
      refresh();
    });
    return el('label', { class: 'toggle' }, [c, el('span', { text: 'invert' })]);
  }

  function button(text, onclick, cls) { return el('button', { class: cls || '', text, onclick }); }

  function section(id, title, children, startOpen) {
    if (open[id] === undefined) open[id] = !!startOpen;
    const d = el('details', {}, [el('summary', { text: title }), ...children]);
    d.open = open[id];
    d.addEventListener('toggle', () => { open[id] = d.open; });
    return d;
  }

  function meter(label, fn, cls, extra, numFn) {
    const fill = el('div', { class: 'fill ' + (cls || '') });
    const m = el('div', { class: 'meter' }, [fill]);
    meters.push({ el: fill, fn });
    let num = null;
    if (numFn) {      // the number beside the bar, updated about 8 times a second so it's readable
      num = el('span', { class: 'mval' });
      let last = 0;
      meters.push({ el: num, text: () => { const n = performance.now(); if (n - last > 120 || !num.textContent) { last = n; num._t = numFn(); } return num._t; } });
    }
    return el('div', { class: 'meter-row' }, [el('span', { class: 'mlabel', text: label }), m, num || el('span'), extra || el('span')]);
  }

  function lamp(label, fn) {
    const l = el('span', { class: 'lamp', text: label });
    meters.push({ el: l, fn, lamp: true });
    return l;
  }

  function intro(step, title, text) {
    step = tabs().findIndex(t => t.id === current) + 1;   // numbered by position, so it adapts to the World
    return el('div', { class: 'intro' }, [
      el('div', { class: 'step', text: 'Step ' + step }),
      el('h2', { text: title }),
      text ? el('p', { html: text }) : null,
    ]);
  }

  function nextButton(_, enabled) {
    const T = tabs(), i = T.findIndex(t => t.id === current);
    if (i < 0 || i >= T.length - 1) return null;
    const b = button('next', () => {
      app.stepReached = Math.max(app.stepReached, i + 1);
      show(T[i + 1].id);
    }, 'next');
    if (!enabled) b.disabled = true;
    return b;
  }

  // All · 1 · 2 · 3 · 4 · 5: "All" edits every layer together, a number edits just that layer
  function layerTabs(kind, onPick, count) {
    const wrap = el('div', { class: 'layer-tabs' });
    for (let i = -1; i < (count || 5); i++) {
      const b = el('button', { class: layerTab[kind] === i ? 'on' : '', text: i < 0 ? 'All' : String(i + 1) });
      b.addEventListener('click', () => { layerTab[kind] = i; onPick(); });
      wrap.appendChild(b);
    }
    return wrap;
  }

  // ---------- tabs ----------
  function renderTabs() {
    const bar = document.getElementById('tabs');
    bar.innerHTML = '';
    tabs().forEach((t, i) => {
      const b = el('button', { class: current === t.id ? 'on' : '', text: (i + 1) + ' ' + t.label });
      b.addEventListener('click', () => show(t.id));   // every step is open: the workshop host guides the order
      bar.appendChild(b);
    });
  }

  function show(id) {
    current = id;
    if (id === 'moment') app.state.unfoldOn = true;    // the Unfold appears (and works) from this step on
    if (id !== 'song' && app.solo && app.solo !== 'none') app.setSolo('none');   // solo is only for listening in step 1
    meters = [];
    renderTabs();
    const panel = document.getElementById('panel');
    panel.innerHTML = '';
    const builders = { song: buildSong, build: buildBuild, moment: buildMoment, export: buildExport };
    builders[id](panel);
    panel.scrollTop = 0;
  }

  function refresh() { const sc = document.getElementById('panel').scrollTop; show(current); document.getElementById('panel').scrollTop = sc; }

  // the live equation for the constellation World
  function equationBox() {
    const sym = el('div', { class: 'sym' }), live = el('div', { class: 'live' });
    meters.push({ el: sym, text: () => MV.constellation.equation(app.frame, app.state).sym });
    // the numbers update about 8 times a second, each in a fixed-width slot, so nothing jumps or rewraps
    const slots = {}; let last = 0;
    meters.push({ el: live, tick: () => {
      const now = performance.now(); if (now - last < 120) return; last = now;
      MV.constellation.equation(app.frame, app.state).live.forEach(([k, v]) => {
        if (!slots[k]) { slots[k] = el('b'); live.appendChild(el('span', { class: 'slot slot-' + k }, [k + ' = ', slots[k]])); }
        if (slots[k].textContent !== v) slots[k].textContent = v;
      });
    } });
    return el('div', { class: 'eq' }, [sym, live]);
  }

  // ---------- the shape designer: each paper layer's edge is an equation people play with ----------
  const TERM_COL = ['#ff9ec4', '#7fd6ff', '#ffd479'];
  const num = (v, d) => (+v).toFixed(d == null ? 2 : d);
  // the equation as colored HTML. Every number is a handle you drag sideways; the function name
  // (sin, |sin|, round(sin), wiggle) is tapped to swap the ingredient. The term being dragged lights up.
  const nspan = (j, key, text) => {
    const P = MV.scene.SHAPE_PRESETS[app.state.shapePreset], hot = P && P.try.some(([tj, tk]) => tj === j && tk === key);
    return '<span class="n' + (hot ? ' try' : '') + '" data-j="' + j + '" data-key="' + key + '">' + text + '</span>';
  };
  function equationHTML(L, active, i, many) {
    const S = MV.scene, pet = L.style === 'petals', x = pet ? 'θ' : 'x';
    const terms = S.layerTerms(app.state, i).map((t, j) => {
      const arg = nspan(j, 'k', num(S.termK(L.style, t), 1)) + x + ' + ' + nspan(j, 'p', num(t.p));
      const fn = name => '<span class="fn" data-j="' + j + '" title="Tap to swap the ingredient">' + name + '</span>';
      const body = t.fn === 'pointy' ? fn('|sin') + '(' + arg + ')|'
        : t.fn === 'steps' ? fn('round(sin') + '(' + arg + '))'
        : fn(t.fn === 'wiggle' ? 'wiggle' : 'sin') + '(' + arg + ')';
      return '<span class="t' + (active === j ? ' on' : '') + '" style="color:' + TERM_COL[j] + '">' + nspan(j, 'a', num(t.a)) + '·' + body + '</span>';
    }).join(' + ');
    const eqn = pet ? '<i>r</i> = ' + nspan(-1, 'R', num(L.open * 0.55)) + '·(1 + ' + terms + ')'
      : '<i>y</i> = −' + nspan(-1, 'open', num(L.open)) + ' + ' + terms;
    if (!many) return eqn;
    const st = app.state.layerStep, sg = (v, d) => (v < 0 ? '− ' : '+ ') + num(Math.abs(v), d);
    return eqn + '<div class="step-line" title="Each layer, from the back to the front, adds these to its k and p">each layer forward:  k ' +
      nspan(-1, 'dk', sg(st.k, 1)) + ',  p ' + nspan(-1, 'dp', sg(st.p, 2)) + '</div>';
  }
  // ---------- the drawing pad: each paper layer's edge is a line people draw ----------
  // The pad is the layer's 4 units of width (it repeats sideways). Drawing on All sets every layer.
  function drawDesigner(kind, count, only) {
    const s = app.state, S = MV.scene, N = S.DRAW_N;
    count = Math.max(1, count || 5);
    if (layerTab[kind] >= count) layerTab[kind] = -1;
    const one = only != null;                       // one layer's own step: drawing changes just this layer
    const all = !one && (layerTab[kind] < 0 || count === 1);
    s.link = one ? !!s.moveAll : all;               // the sliders move this layer, or all of them
    const i = one ? only : all ? 0 : layerTab[kind], L = s.layers[i];
    const box = el('div', { class: 'designer' });
    if (!one && count > 1) box.appendChild(layerTabs(kind, refresh, count));

    const cv = el('canvas', { class: 'draw-pad', width: 600, height: 220 }), g = cv.getContext('2d');
    const W = cv.width, H = cv.height, toY = v => H / 2 - v * H * 0.42;
    let stroke = null;
    // a layer's outline on the pad: a closed shape around the middle, or a line with paper below it
    const outline = (T, fill) => {
      g.beginPath();
      if (T.style === 'drawnring') {
        T.draw.forEach((d, n) => { const a = n / N * Math.PI * 2, X = W / 2 + Math.cos(a) * d * H * 0.44, Y = H / 2 - Math.sin(a) * d * H * 0.44; n ? g.lineTo(X, Y) : g.moveTo(X, Y); });
        g.closePath();
        if (fill && T.invert) g.rect(0, 0, W, H);          // inverted: the shape is a hole in the paper
      } else {
        T.draw.forEach((v, n) => n ? g.lineTo(n / N * W, toY(v)) : g.moveTo(0, toY(v)));
        g.lineTo(W, toY(T.draw[0]));
        if (fill) { g.lineTo(W, H); g.lineTo(0, H); g.closePath(); }
      }
    };
    const paint = () => {
      const col = L.color || MV.currentPalette(s).paper[i];
      g.clearRect(0, 0, W, H);
      g.strokeStyle = 'rgba(255,255,255,0.1)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
      if (all) s.layers.slice(1, count).forEach(T => { outline(T, false); g.stroke(); });   // the other layers, faintly
      outline(L, true);
      g.fillStyle = col; g.globalAlpha = stroke ? 0.35 : 0.85; g.fill('evenodd'); g.globalAlpha = 1;
      if (stroke) {
        g.strokeStyle = '#fff'; g.lineWidth = 3; g.lineJoin = g.lineCap = 'round';
        g.beginPath(); stroke.forEach(([x, y], n) => n ? g.lineTo(x * W, y * H) : g.moveTo(x * W, y * H)); g.stroke();
      }
    };
    const at = e => { const r = cv.getBoundingClientRect(); return [U.clamp((e.clientX - r.left) / r.width, 0, 0.9999), U.clamp((e.clientY - r.top) / r.height, 0, 1)]; };
    cv.addEventListener('pointerdown', e => { stroke = [at(e)]; cv.setPointerCapture(e.pointerId); e.preventDefault(); paint(); });
    cv.addEventListener('pointermove', e => { if (stroke) { stroke.push(at(e)); paint(); } });
    const finish = () => {
      if (!stroke) return;
      if (stroke.length > 2) {
        // a closed loop becomes a paper cut-out of that shape; anything else is a line with paper below
        const ring = isClosed(stroke, W / H), line = ring ? ringFromStroke(stroke, N, W / H) : sampleStroke(stroke, N);
        const waveOpen = S.ARRANGEMENTS.drawn.layers;
        s.layers.forEach((T, k) => {
          if (!all && T !== L) return;
          const was = T.style;
          T.draw = line.slice(); T.style = T.styleB = ring ? 'drawnring' : 'drawn';
          if (was !== T.style) T.open = ring ? S.RING_OPEN[k] : waveOpen[k].open;
        });
      }
      stroke = null; paint();
    };
    cv.addEventListener('pointerup', finish);
    cv.addEventListener('pointercancel', finish);
    paint();
    // two ready-made shapes to start from: a perfect flower (5 petals) and a perfect wave
    const perfect = ring => {
      const waveOpen = S.ARRANGEMENTS.drawn.layers;
      s.layers.forEach((T, k) => {
        if (!all && T !== L) return;
        const was = T.style;
        T.draw = Array.from({ length: N }, (_, n) => {
          const a = n / N * Math.PI * 2;
          return +(ring ? 0.7 + 0.3 * Math.abs(Math.sin(2.5 * a + k * 0.35)) : 0.45 * Math.sin(2 * a + k * 0.6)).toFixed(3);
        });
        T.style = T.styleB = ring ? 'drawnring' : 'drawn';
        if (was !== T.style) T.open = ring ? S.RING_OPEN[k] : waveOpen[k].open;
      });
      refresh();
    };
    box.appendChild(el('div', { class: 'btns' }, [button('flower', () => perfect(true)), button('wave', () => perfect(false))]));
    box.appendChild(el('div', { class: 'hint', text: 'or try drawing your own paper layer shape here!!' }));
    box.appendChild(cv);
    if (!all && !one) box.appendChild(el('div', { class: 'hint', text: 'Draw a new line for layer ' + (i + 1) + '.' }));

    if (one) {
      const well = el('input', { type: 'color', value: L.color || MV.currentPalette(s).paper[i] });
      well.addEventListener('input', () => { L.color = well.value; paint(); });
      well.addEventListener('change', () => refresh());
      box.appendChild(el('div', { class: 'color-row' }, [el('label', { text: 'color' }), well,
        L.color ? button('back to palette', () => { L.color = null; refresh(); }, 'link') : null]));
      // everything below changes this layer, or every layer by the same amount
      box.appendChild(choice({ one: 'move this layer', all: 'move all layers' }, () => (s.moveAll ? 'all' : 'one'), v => { s.moveAll = v === 'all'; }));
      box.appendChild(slider('Translucency', L, 'trans', 0, 1, 0.01, { set: (v, old) => linked(i, 'trans', v, old) }));
      // a closed shape can be turned inside out (with 'move all layers', every closed shape flips)
      if (L.style === 'drawnring') box.appendChild(invertToggle(s.moveAll ? s.layers.filter(T => T.style === 'drawnring') : [L]));
      // how it moves by itself: three motions for a closed shape, three for a wave, and how fast
      const ring = L.style === 'drawnring', M = S.MOTIONS[ring ? 'ring' : 'wave'];
      box.appendChild(el('div', { class: 'mini-head', text: 'Motion' }));
      box.appendChild(choice(M, () => S.motionOf(L), v => {
        s.layers.forEach(T => { if (T === L || (s.moveAll && (T.style === 'drawnring') === ring)) T.motion = v; });
      }));
      const spin = S.motionOf(L) === 'spin';
      box.appendChild(slider((ring && !spin) || S.motionOf(L) === 'bob' ? 'Amount' : 'Speed', L, 'mspeed', spin ? -1 : 0, 1, 0.01, {
        set: (v, old) => linked(i, 'mspeed', v, old),
        fmt: v => (spin ? (v < -0.005 ? 'clockwise ' : v > 0.005 ? 'counterclockwise ' : '') : '') + Math.round(Math.abs(v) * 100) + '%' }));
      // a gentle steady spin for closed shapes, whatever the music is doing (0 = still)
      if (ring) box.appendChild(slider('Steady spin', L, 'turn', -1, 1, 0.01, {
        set: (v, old) => linked(i, 'turn', v, old),
        fmt: v => (Math.abs(v) < 0.005 ? 'off' : (v < 0 ? 'clockwise ' : 'counterclockwise ') + Math.round(Math.abs(v) * 100) + '%') }));
    } else box.appendChild(layerColors(count, paint));
    const lk = key => (v, old) => linked(i, key, v, old);
    box.appendChild(slider('Rotate', L, 'rot', -3.14, 3.14, 0.01, { set: lk('rot'), fmt: v => Math.round(v * 57.3) + '°' }));
    box.appendChild(slider('Size', L, 'scale', 0.4, 2.5, 0.01, { set: lk('scale'), fmt: v => v.toFixed(1) + '×' }));
    box.appendChild(slider('Move sideways', L, 'x', -1.5, 1.5, 0.01, { set: lk('x'), fmt: v => (v > 0 ? '+' : '') + v.toFixed(2) }));
    box.appendChild(slider('Move up / down', L, 'y', -1, 1, 0.01, { set: lk('y'), fmt: v => (v > 0 ? '+' : '') + v.toFixed(2) }));
    return box;
  }
  // Is this stroke a closed loop? Its ends meet (near each other, for its size) and it is not flat.
  function isClosed(pts, aspect) {
    const P = pts.map(([x, y]) => [x * aspect, y]);
    const xs = P.map(p => p[0]), ys = P.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const [a, b] = [P[0], P[P.length - 1]], gap = Math.hypot(a[0] - b[0], a[1] - b[1]);
    return Math.min(w, h) > 0.12 && gap < 0.25 * Math.max(w, h) + 0.04;
  }
  // a closed stroke -> N radii around its middle (the outermost point at each angle), largest = 1
  function ringFromStroke(pts, N, aspect) {
    const P = [];
    for (let n = 1; n < pts.length; n++) {          // walk each segment, and close the loop at the end
      const a = pts[n - 1], b = pts[n];
      for (let k = 0; k < 8; k++) P.push([(a[0] + (b[0] - a[0]) * k / 8) * aspect, a[1] + (b[1] - a[1]) * k / 8]);
    }
    const last = pts[pts.length - 1], first = pts[0];
    for (let k = 0; k <= 8; k++) P.push([(last[0] + (first[0] - last[0]) * k / 8) * aspect, last[1] + (first[1] - last[1]) * k / 8]);
    const cx = P.reduce((t, p) => t + p[0], 0) / P.length, cy = P.reduce((t, p) => t + p[1], 0) / P.length;
    const v = new Array(N).fill(null);
    P.forEach(([x, y]) => {
      const ang = Math.atan2(-(y - cy), x - cx), b = Math.floor(((ang / (Math.PI * 2)) % 1 + 1) % 1 * N) % N, r = Math.hypot(x - cx, y - cy);
      if (v[b] === null || r > v[b]) v[b] = r;
    });
    const have = v.map((x, b) => x === null ? -1 : b).filter(b => b >= 0);
    for (let b = 0; b < N; b++) {
      if (v[b] !== null) continue;
      let a = have.filter(h => h < b).pop(), c = have.find(h => h > b);
      if (a === undefined) a = have[have.length - 1] - N;
      if (c === undefined) c = have[0] + N;
      const va = v[(a + N) % N], vc = v[c % N];
      v[b] = va + (vc - va) * (b - a) / (c - a);
    }
    const sm = v.map((x, b) => (v[(b + N - 1) % N] + 2 * x + v[(b + 1) % N]) / 4), top = Math.max(...sm);
    return sm.map(x => +(x / top).toFixed(3));
  }
  // a stroke of [x, y] points (0..1 of the pad) -> N heights. Gaps are filled in, going round the
  // ends, so the line repeats sideways without a jump; then it is smoothed a little.
  function sampleStroke(pts, N) {
    const sum = new Array(N).fill(0), cnt = new Array(N).fill(0);
    for (let n = 1; n < pts.length; n++) {      // walk each segment so fast strokes leave no holes
      const [x0, y0] = pts[n - 1], [x1, y1] = pts[n], steps = Math.max(1, Math.ceil(Math.abs(x1 - x0) * N * 2));
      for (let k = 0; k <= steps; k++) {
        const f = k / steps, b = Math.floor((x0 + (x1 - x0) * f) * N);
        sum[b] += (0.5 - (y0 + (y1 - y0) * f)) / 0.42; cnt[b]++;
      }
    }
    const v = sum.map((t, b) => cnt[b] ? U.clamp(t / cnt[b], -1.2, 1.2) : null);
    const have = v.map((x, b) => x === null ? -1 : b).filter(b => b >= 0);
    for (let b = 0; b < N; b++) {
      if (v[b] !== null) continue;
      let a = have.filter(h => h < b).pop(), c = have.find(h => h > b);
      if (a === undefined) a = have[have.length - 1] - N;
      if (c === undefined) c = have[0] + N;
      const va = v[(a + N) % N], vc = v[c % N];
      v[b] = va + (vc - va) * (b - a) / (c - a);
    }
    if (have.length && have[0] < 3 && have[have.length - 1] > N - 4) {   // drawn edge to edge: ease the seam
      for (let k = 0; k < 6; k++) { const w = (6 - k) / 7; v[N - 1 - k] = v[N - 1 - k] * (1 - w) + v[0] * w; }
    }
    return v.map((x, b) => +((v[(b + N - 1) % N] + 2 * x + v[(b + 1) % N]) / 4).toFixed(3));
  }
  // one color well per built layer (back -> front). They start as the palette's colors; picking one
  // gives that layer its own color, and 'back to palette' undoes them all.
  function layerColors(count, onChange) {
    const s = app.state, pal = MV.currentPalette(s).paper;
    const wells = s.layers.slice(0, count).map((L, k) => {
      const w = el('input', { type: 'color', value: L.color || pal[k], title: 'layer ' + (k + 1) });
      w.addEventListener('input', () => { L.color = w.value; onChange && onChange(); });
      w.addEventListener('change', () => refresh());
      return w;
    });
    const custom = s.layers.some(L => L.color);
    return el('div', { class: 'color-row' }, [
      el('label', { text: 'layer colors' }), ...wells,
      custom ? button('back to palette', () => { s.layers.forEach(L => { L.color = null; }); refresh(); }, 'link') : null,
    ]);
  }

  // five starting shapes, each a little drawing of its own equation
  function shapePresets() {
    const s = app.state, S = MV.scene, row = el('div', { class: 'presetcards' });
    Object.entries(S.SHAPE_PRESETS).forEach(([id, P]) => {
      const cv = el('canvas', { width: 120, height: 80 }), g = cv.getContext('2d');
      g.fillStyle = MV.currentPalette(s).paper[2]; g.beginPath();
      if (P.style === 'petals') {
        const R = 34 / (1 + P.terms.reduce((a, t) => a + t.a, 0));
        let cy = 0, pts = [];
        for (let n = 0; n <= 180; n++) {
          const th = n / 180 * Math.PI * 2, r = R * Math.max(0.05, 1 + S.edgeValue('petals', P.terms, th));
          pts.push([Math.cos(th) * r, -Math.sin(th) * r]); cy += -Math.sin(th) * r / 181;
        }
        pts.forEach(([x, y], n) => n ? g.lineTo(60 + x, 40 + y - cy) : g.moveTo(60 + x, 40 + y - cy));
      } else {
        const sy = 30 / (P.terms.reduce((a, t) => a + t.a, 0) * 2);
        for (let n = 0; n <= 120; n++) {
          const x = (n / 120 - 0.5) * 6, Y = 40 - S.edgeValue('waves', P.terms, x) * sy;
          n ? g.lineTo(n, Y) : g.moveTo(n, Y);
        }
        g.lineTo(120, 80); g.lineTo(0, 80);
      }
      g.closePath(); g.fill();
      const b = el('button', { class: 'presetcard' + (s.shapePreset === id ? ' on' : '') }, [cv, el('span', { text: P.label })]);
      b.addEventListener('click', () => { S.applyShapePreset(s, id); layerTab.build = -1; refresh(); });
      row.appendChild(b);
    });
    return row;
  }
  // dragging a number: how far one full sweep goes (about 220 pixels)
  const DRAG_RANGE = { a: [0, 0.5, 0, 0.9], k: [0.2, 30, 0.5, 12], p: [0, 6.283], open: [0.1, 2], R: [0.05, 1.1], dk: [-1.5, 1.5], dp: [-1.5, 1.5] };
  // a tiny live graph of the equation (it moves with the drift and the music, like the paper)
  function shapePlot(i) {
    const cv = el('canvas', { class: 'shape-plot', width: 600, height: 170 });
    const g = cv.getContext('2d');
    meters.push({ tick: () => {
      const s = app.state, L = s.layers[i], fl = app.frame && app.frame.layers ? app.frame.layers[i] : null;
      const amps = fl ? fl.amps : 1, shift = fl ? fl.phase : 0, S = MV.scene;
      const W = cv.width, H = cv.height, col = L.color || MV.currentPalette(s).paper[i];
      g.clearRect(0, 0, W, H);
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
      g.fillStyle = col; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath();
      if (L.style === 'petals') {
        const T = S.layerTerms(s, i), R = H * 0.42 / Math.max(1, 1 + T.reduce((a, t) => a + Math.abs(t.a), 0));
        g.moveTo(W / 2 + 999, 0);   // replaced below
        g.beginPath();
        for (let n = 0; n <= 240; n++) {
          const th = (n / 240) * Math.PI * 2, r = R * Math.max(0.05, 1 + S.edgeValue('petals', T, th, amps, shift * 0.15));
          const X = W / 2 + Math.cos(th) * r, Y = H / 2 - Math.sin(th) * r;
          n ? g.lineTo(X, Y) : g.moveTo(X, Y);
        }
        g.closePath();
        if (!L.invert) g.rect(0, 0, W, H);       // normally the flower is a hole in the paper
      } else {
        const sy = H * 0.4 / 0.6;   // 0.6 units of height fit in the box
        for (let n = 0; n <= 200; n++) {
          const X = (n / 200) * W, x = (n / 200 - 0.5) * 6;
          const Y = H / 2 - S.edgeValue('waves', S.layerTerms(s, i), x, amps, shift) * sy;
          n ? g.lineTo(X, Y) : g.moveTo(X, Y);
        }
        g.lineTo(W, H); g.lineTo(0, H); g.closePath();
      }
      g.globalAlpha = 0.85; g.fill('evenodd'); g.globalAlpha = 1; g.stroke();
    } });
    return cv;
  }
  // change one number of one term; on the All tab every layer changes by the same amount
  function setTerm(i, j, key, v, old) {
    const s = app.state;
    s.layers[i].terms[j][key] = v;
    if (!s.link || typeof old !== 'number') return;
    const d = v - old;
    s.layers.forEach((L, n) => { if (n !== i && L.terms[j] && L.style === s.layers[i].style) L.terms[j][key] = +(L.terms[j][key] + d).toFixed(3); });
  }
  // the layers a change applies to: all of them with Link layers on, else just this one
  const linkedLayers = i => (app.state.link ? app.state.layers : [app.state.layers[i]]);

  function shapeDesigner(kind, count) {
    const s = app.state, S = MV.scene;
    count = Math.max(1, count || 5);
    if (layerTab[kind] >= count) layerTab[kind] = -1;
    const all = layerTab[kind] < 0 || count === 1;
    s.link = all;                                   // All tab = every layer changes together
    const i = all ? 0 : layerTab[kind], L = s.layers[i], pet = L.style === 'petals';
    let active = -1;
    const box = el('div', { class: 'designer' });
    box.appendChild(shapePresets());

    // waves or petals
    const seg = el('div', { class: 'seg shape-seg' });
    S.STYLE_ORDER.forEach(st => {
      const b = el('button', { class: L.style === st ? 'on' : '', text: S.STYLE_LABELS[st] });
      b.addEventListener('click', () => {
        if (L.style === st) return;
        const src = S.ARRANGEMENTS[st === 'petals' ? 'blossom' : st === 'ocean' ? 'sea' : 'ocean'].layers;
        (all ? s.layers.map((_, k) => k) : [i]).forEach(k => {
          const T = s.layers[k];
          T.style = st; T.styleB = st === 'petals' ? 'waves' : 'petals';
          T.open = src[k].open; T.terms = U.deepCopy(src[k].terms); T.rot = src[k].rot; T.speed = 0.4;
        });
        s.shapePreset = null;
        refresh();
      });
      seg.appendChild(b);
    });
    box.appendChild(seg);
    if (count > 1) box.appendChild(layerTabs(kind, refresh, count));

    // the equation (its numbers are the controls) and its graph
    const eq = el('div', { class: 'eq shape-eq' });
    const drawEq = () => { const h = equationHTML(L, active, i, all && count > 1); if (eq._h !== h) { eq.innerHTML = h; eq._h = h; } };
    drawEq(); meters.push({ tick: drawEq });
    let drag = null;
    eq.addEventListener('pointerdown', e => {
      const n = e.target.closest('.n');
      if (!n) return;
      const j = +n.dataset.j, key = n.dataset.key;
      if (!s.layerStep) s.layerStep = { k: 0, p: 0 };
      const st = s.layerStep, off = key === 'k' ? i * st.k : key === 'p' ? i * st.p : 0;
      const start = key === 'open' ? L.open : key === 'R' ? L.open * 0.55 : key === 'dk' ? st.k : key === 'dp' ? st.p : L.terms[j][key] + off;
      drag = { j, key, x: e.clientX, start, off };
      active = j; eq.setPointerCapture(e.pointerId); e.preventDefault();
    });
    eq.addEventListener('pointermove', e => {
      if (!drag) return;
      const r = DRAG_RANGE[drag.key], lo = pet && r.length > 2 ? r[2] : r[0], hi = pet && r.length > 2 ? r[3] : r[1];
      let v = drag.start + (e.clientX - drag.x) / 220 * (hi - lo) * (e.shiftKey ? 0.2 : 1);
      if (drag.key === 'p') v = ((v % 6.283) + 6.283) % 6.283; else v = U.clamp(v, lo, hi);
      v = +v.toFixed(drag.key === 'k' || drag.key === 'dk' ? 1 : 2);
      if (drag.key === 'dk' || drag.key === 'dp') { s.layerStep[drag.key === 'dk' ? 'k' : 'p'] = v; return; }
      v = drag.key === 'k' || drag.key === 'p' ? +(v - drag.off).toFixed(3) : v;      // back to this layer's own number
      if (drag.key === 'open') linked(i, 'open', v, L.open);
      else if (drag.key === 'R') linked(i, 'open', +(v / 0.55).toFixed(3), L.open);
      else setTerm(i, drag.j, drag.key, v, L.terms[drag.j][drag.key]);
    });
    const endDrag = () => { drag = null; active = -1; };
    eq.addEventListener('pointerup', endDrag);
    eq.addEventListener('pointercancel', endDrag);
    eq.addEventListener('click', e => {
      const f = e.target.closest('.fn');
      if (f) {   // next ingredient: sin -> |sin| -> round(sin) -> wiggle -> sin
        const j = +f.dataset.j, nxt = S.FNS[(S.FNS.indexOf(L.terms[j].fn) + 1) % S.FNS.length];
        linkedLayers(i).forEach(T => { if (T.terms[j] && T.style === L.style) T.terms[j].fn = nxt; });
        refresh();
      }
    });
    box.appendChild(eq);
    const P = S.SHAPE_PRESETS[s.shapePreset];
    box.appendChild(P ? el('div', { class: 'hint preset-fact', text: P.fact })
      : el('div', { class: 'hint', html: '<b>Drag a number</b> left or right. <b>Tap <i>sin</i></b> to change it.' }));
    box.appendChild(shapePlot(i));
    // a flower can be turned inside out: the flower becomes the paper instead of the hole
    if (pet) box.appendChild(invertToggle(all ? s.layers.filter(T => T.style === 'petals') : [L]));
    // this layer's own color, and its rotation (on All every layer turns together)
    box.appendChild(layerColors(count));
    box.appendChild(slider('Rotate', L, 'rot', -0.8, 0.8, 0.01, { set: (v, old) => linked(i, 'rot', v, old), fmt: v => Math.round(v * 57.3) + '°' }));
    return box;
  }
  // the starting palettes as cards, plus "your own" from any two colors (picking one clears layer colors)
  function paletteCards() {
    const s = app.state, wrap = el('div', { class: 'palcards' });
    const pick = n => { s.palette = n; s.layers.forEach(L => { L.color = null; }); app.onPaletteChange(); refresh(); };
    MV.palettes.forEach((P, n) => {
      const dot = el('span', { class: 'palswatch', style: 'background:' + (P.swatch || P.paper[2]) });
      const b = el('button', { class: 'palcard' + (s.palette === n ? ' on' : '') }, [dot, el('span', { text: P.name })]);
      b.addEventListener('click', () => pick(n));
      wrap.appendChild(b);
    });
    const own = s.ownColors || (s.ownColors = ['#ff9ec4', '#5b4bb0']);
    const ownDot = el('span', { class: 'palswatch', style: 'background:linear-gradient(90deg,' + own[0] + ' 50%,' + own[1] + ' 50%)' });
    const ob = el('button', { class: 'palcard' + (s.palette === -1 ? ' on' : '') }, [ownDot, el('span', { text: 'your own' })]);
    ob.addEventListener('click', () => pick(-1));
    wrap.appendChild(ob);
    const kids = [wrap];
    if (s.palette === -1) {
      const wellFor = (k, label) => {
        const w = el('input', { type: 'color', value: own[k] });
        w.addEventListener('input', () => { own[k] = w.value; ownDot.style.background = 'linear-gradient(90deg,' + own[0] + ' 50%,' + own[1] + ' 50%)'; });
        w.addEventListener('change', () => app.onPaletteChange());
        return el('div', { class: 'color-row' }, [el('label', { text: label }), w]);
      };
      kids.push(wellFor(0, 'Color 1'), wellFor(1, 'Color 2'));
    }
    return el('div', {}, kids);
  }

  // ---------- 1. Song ----------
  function buildSong(p) {
    const s = app.state, a = app.analysis;
    p.appendChild(intro(1, 'Your song'));
    const file = el('input', { type: 'file', accept: 'audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg', style: 'display:none' });
    file.addEventListener('change', () => file.files[0] && app.loadSong(file.files[0]));
    p.appendChild(el('div', { class: 'btns' }, [
      button('Load your song', () => file.click(), 'primary'),
      button('Use the demo song', () => app.loadDemo()),
      file,
    ]));
    p.appendChild(el('div', { class: 'songinfo', text: app.songStatus || 'No song yet. MP3, WAV, M4A, FLAC or OGG all work (a short clip is fine!)' }));
    if (!a) { p.appendChild(projectChoice()); p.appendChild(nextButton(0, false)); return; }

    const playB = button('Play', () => app.togglePlay(), 'primary');
    meters.push({ el: playB, text: () => MV.audio.playing ? 'Pause' : 'Play' });
    p.appendChild(el('div', { class: 'btns' }, [
      playB,
      el('span', { class: 'hint', text: 'Space = play / pause' }),
    ]));

    const soloBtn = band => {
      const b = el('button', { class: 'solo' + (app.solo === band ? ' on' : ''), text: app.solo === band ? 'Solo (on)' : 'Solo' });
      b.addEventListener('click', () => { app.setSolo(app.solo === band ? 'none' : band); refresh(); });
      return b;
    };
    const v = () => app.frame ? app.frame.vals : {};
    const dB = k => () => { const d = app.analysis && MV.audio.buffer ? MV.analysis.at(MV.audio.time()).db : null; return d ? Math.round(Math.max(-60, d[k])) + ' dB' : ''; };
    p.appendChild(el('div', { class: 'hint eq-note', text: 'song info extracted with fast Fourier transform (FFT)!' }));
    p.appendChild(el('div', { class: 'meters' }, [
      meter('Bass', () => v().bass, 'bass', soloBtn('bass'), dB('bass')),
      el('div', { class: 'hint', text: 'Kick drum, bassline.' }),
      meter('Mids', () => v().mids, 'mids', soloBtn('mids'), dB('mids')),
      el('div', { class: 'hint', text: 'Vocals, chords, snare.' }),
      meter('Highs', () => v().highs, 'highs', soloBtn('highs'), dB('highs')),
      el('div', { class: 'hint', text: 'Hi-hats, cymbals, sparkle.' }),
      meter('Loudness', () => v().level, 'level', null, dB('level')),
    ]));
    const ev = () => (app.frameEvents || {});
    p.appendChild(el('div', { class: 'lamps' }, [
      lamp('beat', () => ev().beat),
    ]));
    p.appendChild(projectChoice());
    p.appendChild(nextButton(0, true));
  }

  // which visual to build: both use the same four steps
  function projectChoice() {
    return el('div', { class: 'later' }, [
      el('div', { class: 'mini-head', text: 'Choose project' }),
      choice({ paper: 'paper layers', constellation: 'dots n circles' }, () => app.state.world, w => app.setWorld(w)),
    ]);
  }

  // ---------- 3. Moment ----------
  // What the Unfold does, as three buttons that can be mixed (each sets a few of state.unfold's switches)
  const UNFOLD_FX = [
    { id: 'open', label: 'Open up', on: u => u.open > 0 || u.unfurl, set: (u, v) => { u.open = v ? 1 : 0; u.unfurl = v; u.push = v; } },
    { id: 'shift', label: 'Change shape', on: u => u.shift, set: (u, v) => { u.shift = v; } },
    { id: 'burst', label: 'Burst of light', on: u => u.warm, set: (u, v) => { u.warm = v; } },
    { id: 'wind', label: 'Gust of particle wind', on: u => u.gust, set: (u, v) => { u.gust = v; } },   // particles puff out and blow sideways
  ];
  function buildMoment(p) {
    const s = app.state, a = app.analysis;
    p.appendChild(intro(3, 'Set the unfold'));
    if (!a) { p.appendChild(el('p', { class: 'note', text: 'Load a song first (in the Song step).' })); return; }
    const u = s.unfold;
    // the unfold time: a box you can type in (1:09.4 or 69.4), kept in step with dragging and arrow keys
    const fmt = t => U.formatTime(t) + '.' + Math.floor((t % 1) * 10 + 1e-6);
    const box = el('input', { type: 'text', class: 'unfold-time', spellcheck: 'false' });
    const setFrom = () => {
      const m = box.value.trim().match(/^(?:(\d+):)?(\d+(?:\.\d*)?)$/);
      const t = m ? (m[1] ? +m[1] * 60 : 0) + parseFloat(m[2]) : NaN;
      if (isFinite(t) && t >= 0 && t <= (MV.audio.duration || Infinity)) u.time = Math.round(t * 100) / 100;
      box.value = fmt(u.time || 0);           // a time that isn't valid just goes back to the current one
    };
    box.addEventListener('keydown', e => { if (e.key === 'Enter') { setFrom(); box.blur(); } if (e.key === 'Escape') { box.value = fmt(u.time || 0); box.blur(); } });
    box.addEventListener('blur', setFrom);
    meters.push({ el: box, tick: () => { if (document.activeElement !== box) { const v = fmt(u.time || 0); if (box.value !== v) box.value = v; } } });
    p.appendChild(el('p', { class: 'teach' }, ['Your unfold is at ', box, '. Drag the unfold marker in the timeline, type a time, or nudge it with the arrow keys.']));
    p.appendChild(el('div', { class: 'btns' }, [
      button('Preview', () => app.previewUnfold(), 'primary'),
    ]));
    if (!isCon()) {
      p.appendChild(el('h3', { class: 'mini-head', text: 'At the Unfold…' }));
      const row = el('div', { class: 'choice' });
      // a drawn line has no second shape to change into, so 'change shape' is left out
      UNFOLD_FX.filter(f => f.id !== 'shift' || !s.layers[0].style.startsWith('drawn')).forEach(f => {
        const on = f.on(u), b = el('button', { class: on ? 'on' : '', text: f.label });
        b.addEventListener('click', () => { f.set(u, !on); refresh(); });
        row.appendChild(b);
      });
      p.appendChild(row);
    }
    // how fast it unfolds: 16 bars (slow) .. 1 bar, then half a bar and a single beat (very quick).
    // The slider runs slow -> fast, one step per notch.
    const SPEEDS = [16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0.5, 0.25];
    const bar = MV.analysis.beatLen() * 4;
    const near = b => SPEEDS.reduce((k, x, i) => Math.abs(x - b) < Math.abs(SPEEDS[k] - b) ? i : k, 0);
    const fast = { v: near(u.bars || 4) };
    const words = b => b === 0.25 ? '1 beat' : b === 0.5 ? 'half a bar' : b + (b === 1 ? ' bar' : ' bars');
    p.appendChild(slider('Unfold speed', fast, 'v', 0, SPEEDS.length - 1, 1, {
      set: v => { fast.v = v; u.bars = SPEEDS[v]; },
      fmt: v => 'takes ' + (SPEEDS[v] * bar).toFixed(1) + ' s (' + words(SPEEDS[v]) + ')' }));
    p.appendChild(nextButton(2, true));
  }

  // move one number on a layer; on the All tab the other layers move by the same amount
  function linked(i, key, v, old) {
    const s = app.state;
    s.layers[i][key] = v;
    if (!s.link || typeof old !== 'number') return;
    const d = v - old;
    s.layers.forEach((L, j) => { if (j !== i) L[key] = L[key] + d; });
  }

  // the constellation's optional photo / video background
  function mediaControls(c) {
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,.mov,.m4v', style: 'display:none' });
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      try { await MV.constellation.setMedia(f); }
      catch (e) { alert('Couldn\'t open ' + f.name + '. Photos: JPG or PNG. Videos: MP4 works best.'); }
      refresh();
    });
    const m = MV.constellation.media;
    return [
      m ? el('div', { class: 'thumbs' }, [el('div', { class: 'thumb' }, [el('img', { src: m.thumb }), el('span', { text: m.kind === 'video' ? '▶' : '' }),
        el('button', { class: 'x', text: '×', onclick: () => { MV.constellation.clearMedia(); refresh(); } })])]) : null,
      el('div', { class: 'btns' }, [button(m ? 'Change it' : 'Add a photo or video', () => file.click(), m ? '' : 'primary'), file]),
      m ? slider('Grain', c, 'photoGrain', 0, 1, 0.01) : null,
      m ? slider('Brightness', c, 'photoBright', 0.15, 1, 0.01) : null,
      m ? slider('Tint toward the palette', c, 'photoTint', 0, 1, 0.01) : null,
      m ? slider('Soft focus', c, 'photoBlur', 0, 1, 0.01) : null,
    ];
  }

  // ---------- Build: the World, part by part ----------
  // panel helpers the part descriptions in js/build.js use
  function partHelpers() {
    const s = app.state;
    return {
      slider, select, toggle, el, choice, choices,
      // a color well that starts as the palette's color; picking one sets their own, 'back to palette' undoes it
      colorWell: (label, get, palColor, set) => {
        const w = el('input', { type: 'color', value: get() || palColor() });
        w.addEventListener('input', () => set(w.value));
        w.addEventListener('change', () => refresh());
        return el('div', { class: 'color-row' }, [el('label', { text: label }), w,
          get() ? button('back to palette', () => { set(null); refresh(); }, 'link') : null]);
      },
      equation: equationBox,
      media: () => mediaControls(s.con),
      palette: paletteCards,
      designer: i => drawDesigner('build', s.built.layers, i),
      conPalette: () => {
        const pal = {}; MV.constellation.palettes().forEach((pp, i) => pal[i] = pp.name);
        return select('Paper and palette', pal, () => s.con.palette, v => { s.con.palette = parseInt(v, 10); refresh(); });
      },
    };
  }

  // a row of buttons, one per option (instead of a dropdown)
  function choice(options, get, set) {
    const row = el('div', { class: 'choice' });
    Object.entries(options).forEach(([v, label]) => {
      const b = el('button', { class: String(get()) === v ? 'on' : '', text: label });
      b.addEventListener('click', () => { set(v); refresh(); });
      row.appendChild(b);
    });
    return row;
  }

  // the same, but any number can be on at once (tap to switch each one on or off)
  function choices(options, get, set) {
    const row = el('div', { class: 'choice' }), on = get();
    Object.entries(options).forEach(([v, label]) => {
      const b = el('button', { class: on.includes(v) ? 'on' : '', text: label });
      b.addEventListener('click', () => { set(on.includes(v) ? on.filter(x => x !== v) : on.concat(v)); refresh(); });
      row.appendChild(b);
    });
    return row;
  }

  // "Make it move": four sounds, one tap. The piece's one target follows that sound (one row in state.mods).
  const SOUNDS = [['bass', 'Bass'], ['mids', 'Mids'], ['highs', 'Highs'], ['beat', 'Beat']];
  const SOUND_NAMES = Object.assign({ level: 'Loudness', kick: 'Kick', snare: 'Snare', hat: 'Hi-hat' }, Object.fromEntries(SOUNDS));
  // Behind the scenes: the live maths from the sound to the picture, step by step, with real numbers.
  //   sound level (0..1) -> smoothed -> x amount x range x intensity -> added to the setting
  // For the paper layers the last step is the equation being drawn right now, music included.
  const BASES = {
    'backlight.bright': ['backlight brightness', s => s.backlight.bright],
    'light0.bright': ['light brightness', s => s.lights[0].bright],
    'particles.amount': ['particle amount', s => s.particles.amount],
    'particles.size': ['particle size', s => s.particles.size],
    'fx.bloom': ['glow', s => s.atmos.bloom],
  };
  function behindTheScenes(row) {
    const box = el('div', { class: 'behind' });
    let last = 0;
    const f2 = v => (+v).toFixed(2), sg = v => (v < 0 ? '− ' : '+ ') + f2(Math.abs(v));
    meters.push({ tick: () => {
      const now = performance.now();
      if (now - last < 120) return;                 // about 8 updates a second, so the numbers are readable
      last = now;
      const s = app.state, F = app.frame;
      if (!F || !F.vals) return;
      const src = MV.mod.source(row.src), pr = MV.mod.prop(row.obj, row.prop);
      const raw = src.kind === 'level' ? (F.vals[row.src] || 0) : null;
      const db = F.vals.db && F.vals.db[row.src] != null ? String(Math.round(Math.max(-60, F.vals.db[row.src]))).padStart(3, '\u00a0') + ' dB' : null;   // padded, so the line keeps its width
      const v = MV.mod.meter(row), amt = row.amt, inten = s.intensity;
      const out = (F.mods[row.obj] || {})[row.prop] || 0;
      const name = (SOUND_NAMES[row.src] || row.src).toLowerCase();
      const lines = [];
      lines.push(src.kind === 'level'
        ? '1. ' + name + ' right now: ' + (db ? db + ' → ' : '') + '<b>' + f2(raw) + '</b><br><span>(0 = quietest, 1 = loudest)</span>'
        : '1. ' + name + ': each one jumps to <b>1.00</b>, then fades out');
      lines.push('2. smoothed: <b>' + f2(v) + '</b>');
      lines.push('3. ' + f2(v) + ' × amount ' + f2(amt) + ' × range ' + f2(pr.range) + ' × intensity ' + f2(inten) + ' = <b>' + sg(out) + '</b>');
      const key = row.obj + '.' + row.prop;
      const ln = /^layer(\d)\.depth$/.exec(key), li = key === 'all.depth' ? 0 : ln ? +ln[1] : -1;
      if (li >= 0 && F.layers && F.layers[li] && s.layers[li].style.startsWith('drawn')) {
        // a drawn layer: show what the music does to it, for its kind and its motion
        const L = s.layers[li], FL = F.layers[li], k = Math.abs(L.mspeed == null ? 0.3 : L.mspeed), m = FL.music || 0, b = FL.breath || 0;
        if (L.style !== 'drawnring') {
          const sp = L.mspeed == null ? 0.3 : L.mspeed;
          if (FL.motion === 'ripple') {
            lines.push('4. every height of your line × (1 + 1.2 × ' + f2(out) + ') = <b>× ' + f2(FL.amps) + '</b>');
            lines.push('5. ripples × (0.6 + 0.8 × music ' + f2(m) + ') = <b>× ' + f2(0.6 + 0.8 * Math.min(2, m)) + '</b>');
          } else if (FL.motion === 'bob') {
            lines.push('4. music = ' + f2(out) + ' ÷ 0.40 = ' + f2(m) + ', eased slowly = ' + f2(b));
            lines.push('5. it floats up and down ± 0.12 × amount ' + f2(k) + ' × ' + f2(b) + ' = <b>± ' + f2(0.12 * k * b) + '</b>');
          } else {
            lines.push('4. music = ' + f2(out) + ' ÷ 0.40 = ' + f2(m));
            lines.push('5. sliding speed = speed ' + f2(k) + ' × music ' + f2(m) + ' × 2 = <b>' + f2(k * m * 2) + '</b>');
          }
        } else if (FL.motion === 'spin') {
          const sp = L.mspeed == null ? 0.3 : L.mspeed;
          lines.push('4. music = ' + f2(out) + ' ÷ 0.40 = ' + f2(m));
          lines.push('5. turning speed = speed ' + f2(sp) + ' × music ' + f2(m) + ' × 3 = <b>' + f2(sp * m * 3) + '</b> radians a second (' + Math.round(sp * m * 3 * 57.3) + '° a second)');
        } else if (FL.motion === 'breathe') {
          lines.push('4. music = ' + f2(out) + ' ÷ 0.40 = ' + f2(m) + ', eased slowly = ' + f2(b));
          lines.push('5. size × (1 + 0.30 × amount ' + f2(k) + ' × ' + f2(b) + ') = <b>× ' + f2(1 + 0.3 * k * b) + '</b>');
        } else if (FL.motion === 'sway') {
          lines.push('4. music = ' + f2(out) + ' ÷ 0.40 = ' + f2(m) + ', eased slowly = ' + f2(b));
          lines.push('5. it rocks up to ± 0.50 × amount ' + f2(k) + ' × ' + f2(b) + ' = <b>± ' + Math.round(0.5 * k * b * 57.3) + '°</b>');
        } else {
          const mm = Math.min(1.5, m);
          lines.push('4. music = ' + f2(out) + ' ÷ 0.40 = ' + f2(m));
          lines.push('5. size × (1 + 0.40 × amount ' + f2(k) + ' × ' + f2(mm) + ') = <b>× ' + f2(1 + 0.4 * k * mm) + '</b>');
        }
      } else if (key === 'all.depth' && F.layers && F.layers[0]) {
        // the back layer's equation, exactly as it is drawn this moment
        const L = s.layers[0], FL = F.layers[0], S = MV.scene, drift = [1, -1.3, 0.8];
        const terms = FL.terms.filter(t => t.a > 0).map((t, j) => {
          const inner = 'sin(' + f2(S.termK(L.style, t)) + (L.style === 'petals' ? 'θ' : 'x') + ' + ' + f2(((t.p + FL.phase * (L.style === 'petals' ? 0.15 : 1) * drift[j]) % 6.283 + 6.283) % 6.283) + ')';
          const body = t.fn === 'pointy' ? '|' + inner + '|' : t.fn === 'steps' ? 'round(' + inner + ')' : t.fn === 'wiggle' ? inner.replace('sin', 'wiggle') : inner;
          return '<b>' + f2(t.a * FL.amps) + '</b>·' + body;
        }).join(' + ');
        lines.push('4. every height <i>a</i> × (1 + 1.2 × ' + f2(out) + ') = <b>× ' + f2(FL.amps) + '</b>');
        lines.push('<div class="live-eq">layer 1 right now: ' + (L.style === 'petals'
          ? '<i>r</i> = ' + f2(FL.open * 0.55) + '·(1 + ' + terms + ')'
          : '<i>y</i> = −' + f2(FL.open) + ' + ' + terms) + '</div>');
      } else if (BASES[key]) {
        const [label, base] = BASES[key], b = base(s);
        lines.push('4. ' + label + ' = ' + f2(b) + ' ' + sg(out) + ' = <b>' + f2(b + out).padStart(5, '\u00a0') + '</b>');
      } else {
        lines.push('4. ' + pr.label.toLowerCase() + ' moves by <b>' + sg(out) + '</b>');
      }
      const h = lines.map(x => '<div>' + x + '</div>').join('');
      if (box._h !== h) { box.innerHTML = h; box._h = h; }
    } });
    return el('details', { class: 'behind-wrap', open: true }, [el('summary', { text: 'behind the scenes' }), box]);
  }

  // the piece's one target, and its recommended sound (from js/build.js suggest)
  function pieceTarget(part) { return part.suggest ? [part.suggest[1], part.suggest[2]] : part.targets[0]; }
  function connectSuggested(part) {
    const s = app.state;
    if (!part.suggest || !part.targets.length) return;
    const [obj, prop] = pieceTarget(part), src = part.suggest[0];
    if (s.mods.some(r => r.obj === obj && r.prop === prop)) return;      // already connected (or changed by them)
    s.mods.push({ src, obj, prop, amt: 0.7, smooth: MV.mod.source(src).kind === 'level' ? 0.4 : 0.3 });
  }
  function soundRow(part) {
    const s = app.state, sug = part.suggest;
    const [obj, prop] = pieceTarget(part);
    const mine = r => r.obj === obj && r.prop === prop;
    const row = s.mods.find(mine);
    const box = el('div', { class: 'sound' }, [el('div', { class: 'mini-head', text: 'Make it move with…' })]);
    const btns = el('div', { class: 'choice' });
    SOUNDS.forEach(([id, label]) => {
      const on = row && row.src === id;
      const b = el('button', { class: on ? 'on' : '', text: label });
      b.addEventListener('click', () => {
        s.mods.filter(mine).forEach(r => { MV.mod.reset([r]); s.mods.splice(s.mods.indexOf(r), 1); });   // one sound per piece
        if (!on) s.mods.push({ src: id, obj, prop, amt: 0.7, smooth: MV.mod.source(id).kind === 'level' ? 0.4 : 0.3 });
        refresh();
      });
      btns.appendChild(b);
    });
    box.appendChild(btns);
    if (row) {
      const fill = el('div', { class: 'fill' });
      meters.push({ el: fill, fn: () => MV.mod.meter(row) });
      box.appendChild(el('div', { class: 'meter small' }, [fill]));
      // how strongly the sound moves it (0.7 is where it starts; up to 1.5 for a big reaction)
      if (part.amount) box.appendChild(slider('how much', row, 'amt', 0, 1.5, 0.01, { fmt: v => Math.round(v / 0.7 * 100) + '%' }));
      box.appendChild(behindTheScenes(row));
    }
    return box;
  }

  // Build is a list worked top to bottom. Finished pieces can be clicked to reopen; the current piece is
  // one card: before it's added, its teach text and an Add button; after, its controls, its sound and Next.
  function buildBuild(p) {
    const s = app.state, w = s.world, P = MV.build.parts(w);
    if (!buildAt[w] || !P.find(x => x.id === buildAt[w])) buildAt[w] = MV.build.nextPart(s, w).id;
    const part = P.find(x => x.id === buildAt[w]), built = MV.build.isBuilt(s, w, part.id), k = P.indexOf(part), nxt = P[k + 1];
    const go = id => { buildAt[w] = id; refresh(); };
    const soundOf = x => { const r = s.mods.find(r => x.targets.some(([o, pr]) => r.obj === o && r.prop === pr)); return r ? SOUND_NAMES[r.src] || r.src : null; };

    p.appendChild(intro(2, 'Build your visual'));

    const list = el('ol', { class: 'recipe' });
    P.forEach((x, n) => {
      const b = MV.build.isBuilt(s, w, x.id);
      if (x !== part) {
        const snd = soundOf(x);
        const li = el('li', { class: 'piece ' + (b ? 'done' : 'todo') }, [
          el('span', { class: 'piece-mark', text: (n + 1) + '.' }),
          el('span', { class: 'piece-title', text: x.title }),
          el('span', { class: 'piece-note', text: b ? (snd ? 'moves with ' + snd.toLowerCase() : 'done') : '' }),
        ]);
        if (b) { li.title = 'Go back to ' + x.title; li.addEventListener('click', () => go(x.id)); }
        else if (x.layer === s.built.layers) { li.title = 'Add ' + x.title; li.classList.add('skipped'); li.addEventListener('click', () => go(x.id)); }   // a skipped layer can still be added
        list.appendChild(li);
        return;
      }
      const card = el('li', { class: 'piece current' }, [el('div', { class: 'piece-head' }, [
        el('span', { class: 'piece-mark', text: (n + 1) + '.' }), el('span', { class: 'piece-title', text: x.title })])]);
      if (x.teach) card.appendChild(el('p', { class: 'teach', html: x.teach }));
      if (!built) {
        card.appendChild(el('div', { class: 'btns' }, [button('+ ' + x.add, () => {
          MV.build.add(s, w, x.id);
          connectSuggested(x);                          // it starts moving with the recommended sound
          if (!MV.audio.playing) app.togglePlay();      // watch it arrive with the music (inside the yellow bracket)
          refresh();
        }, 'primary big'),
        // paper layers 2-5 can be skipped: straight on to the lights
        x.layer > 0 ? button('skip, no more layers', () => go(P.find(y => y.layer === undefined && P.indexOf(y) > k).id), 'link') : null]));
      } else {
        x.controls(partHelpers(), s).filter(Boolean).forEach(c => card.appendChild(c));
        if (x.targets.length && !x.auto) card.appendChild(soundRow(x));
        card.appendChild(el('div', { class: 'btns' }, [nxt
          ? button('next', () => go(nxt.id), 'next')
          : button('next', () => show('moment'), 'next')]));
        if (x.layer !== undefined) card.appendChild(el('div', { class: 'btns' }, [button('remove layer', () => {
          MV.build.removeLayer(s, x.layer);
          buildAt[w] = x.layer > 0 ? 'layer' + x.layer : MV.build.nextPart(s, w).id;   // back to the layer behind it
          refresh();
        }, 'link')]));
      }
      list.appendChild(card);
    });
    p.appendChild(list);
  }

  // ---------- 4. Export ----------
  function buildExport(p) {
    const s = app.state, a = app.analysis;
    p.appendChild(intro(4, 'Render your video',
      'drag the edges of the yellow section on the timeline to change the clip length and then render~'));
    if (!a) { p.appendChild(el('p', { class: 'note', text: 'Load a song first (in the Song step).' })); return; }
    const r = app.exportRange, type = MV.exporter.bestType();
    const clip = el('p', { class: 'teach' });
    meters.push({ el: clip, text: () => 'Clip: ' + U.formatTime(r.start) + ' to ' + U.formatTime(r.start + r.len) + ' (' + Math.round(r.len) + ' s), ' +
      (app.exportOpts.shape === 'portrait' ? 'phone shape' : 'wide shape') });
    p.appendChild(clip);
    // fade in from black at the start and out to black at the end (1 s each)
    const busy = MV.exporter.active || app.rendering;
    const fades = { on: app.exportOpts.fadeIn !== 'none' };
    if (!busy) {
      p.appendChild(toggle('fade from / to black', fades, 'on', on => {
        app.exportOpts.fadeIn = app.exportOpts.fadeOut = on ? 'black' : 'none';
      }));
      // frame rate: 60 is smoother, 30 renders about twice as fast
      const fpsRow = el('div', { class: 'choice' });
      [30, 60].forEach(f => {
        const b = el('button', { class: app.exportOpts.fps === f ? 'on' : '', text: f + ' fps' });
        b.addEventListener('click', () => { app.exportOpts.fps = f; refresh(); });
        fpsRow.appendChild(b);
      });
      p.appendChild(fpsRow);
    }
    const prog = el('div', { class: 'progress' }, [el('div', { class: 'fill' })]);
    meters.push({ el: prog.firstChild, fn: () => app.exportProgress || 0 });
    p.appendChild(el('div', { class: 'btns' }, [
      app.rendering ? button('stop rendering', () => app.stopRender(), 'danger')
        : MV.exporter.active ? button('Stop recording', () => MV.exporter.stop(), 'danger')
        : button('render my video', () => app.startExport(), 'primary big'),
      busy ? null : button('center my clip on my unfold', () => { app.centreRangeOnUnfold(); refresh(); }, 'link'),
    ]));
    p.appendChild(prog);
    if (app.rendering) {
      const pc = el('p', { class: 'teach' });
      meters.push({ el: pc, text: () => {
        const q = app.exportProgress || 0, el2 = (performance.now() - app.renderStarted) / 1000;
        let left = '';
        if (q > 0.05 && el2 > 3) {                 // estimate once there's enough to go on, in steps that don't jitter
          const sec = el2 / q * (1 - q);
          left = sec < 50 ? ' · less than a minute left' : ' · about ' + Math.round(sec / 60) + ' min left';
        }
        return 'rendering frame by frame… ' + Math.round(q * 100) + '%' + left;
      } });
      p.appendChild(pc);
    }
    if (type === null) p.appendChild(el('p', { class: 'note', text: 'This browser can\'t record video. Please use Chrome, Edge or Safari.' }));
    if (app.lastExport) p.appendChild(el('p', { class: 'note', text: 'Saved ' + app.lastExport + '. Find it in your Downloads folder.' +
      (app.exportStruggled ? ' Your laptop struggled a bit, so the video may skip.' : '') }));

    // a shared folder where people can drop their finished videos, if they'd like to share
    p.appendChild(el('p', { class: 'share' }, [el('a', { class: 'slides-link', href: 'https://drive.google.com/drive/folders/1qDBmxVnb-fnEddWf98adgAK1_d6ZPeds?usp=sharing',
      target: '_blank', rel: 'noopener', text: 'share your video with the group ↗' })]));

    // for later, at home (hidden for now: set SHOW_LATER to true to bring save / load back)
    if (SHOW_LATER) p.appendChild(el('div', { class: 'later' }, [
      el('div', { class: 'mini-head', text: 'For later' }),
      el('div', { class: 'btns' }, [
        button('Save my settings', () => app.savePreset(), 'link'),
        button('Load settings', () => app.loadPreset(), 'link'),
      ]),
    ]));
  }

  // ---------- per-frame meter updates ----------
  function tick() {
    for (const m of meters) {
      if (m.tick) { m.tick(); continue; }
      if (m.text) { const t = m.text(); if (m.el.textContent !== t) m.el.textContent = t; continue; }
      const v = m.fn() || 0;
      if (m.lamp) m.el.classList.toggle('on', v > 0);
      else m.el.style.width = Math.round(U.clamp(v, 0, 1) * 100) + '%';
    }
  }

  return { init, show, refresh, tick, renderTabs, get current() { return current; } };
})();
