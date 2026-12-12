// The mod matrix: "pick a sound, give it a visual".
// Each row connects a SOURCE (something in the music) to a PROPERTY of an OBJECT in the scene.
MV.mod = (function () {
  const SOURCES = [
    { id: 'bass', label: 'Bass (kick, bassline)', kind: 'level' },
    { id: 'mids', label: 'Mids (vocals, chords)', kind: 'level' },
    { id: 'highs', label: 'Highs (hi-hats, air)', kind: 'level' },
    { id: 'level', label: 'Overall loudness', kind: 'level' },
    { id: 'brightness', label: 'Brightness (sparkly sound)', kind: 'level' },
    { id: 'progress', label: 'Song progress', kind: 'level' },
    { id: 'wave', label: 'Tempo wave (1 per bar)', kind: 'level' },
    { id: 'beatwave', label: 'Tempo wave (1 per beat)', kind: 'level' },
    { id: 'kick', label: 'Kick hit', kind: 'trigger' },
    { id: 'snare', label: 'Snare hit', kind: 'trigger' },
    { id: 'hat', label: 'Hi-hat hit', kind: 'trigger' },
    { id: 'beat', label: 'Every beat', kind: 'trigger' },
    { id: 'bar', label: 'Every bar', kind: 'trigger' },
    { id: 'phrase', label: 'Every phrase (8 bars)', kind: 'trigger' },
    { id: 'unfold', label: 'The Unfold', kind: 'trigger' },
  ];

  // range = how far the property can move at Amount 100%. These ranges are the
  // "hard to make ugly" guardrails: tuned so any setting still looks good.
  const LAYER_PROPS = [
    { id: 'depth', label: 'Wave depth (breathe)', range: 0.7 },
    { id: 'open', label: 'Opening size', range: 0.14 },
    { id: 'sway', label: 'Sway sideways', range: 0.1, signed: true },
    { id: 'drift', label: 'Wave drift speed', range: 2.5 },
    { id: 'pulse', label: 'Pulse size', range: 0.05 },
    { id: 'spin', label: 'Twist', range: 0.08, signed: true },
    { id: 'glow', label: 'Edge glow', range: 1.0, flash: true },
  ];
  const OBJECTS = [
    { id: 'all', label: 'All layers', props: LAYER_PROPS },
    { id: 'layer0', label: 'Layer 1 (back)', props: LAYER_PROPS },
    { id: 'layer1', label: 'Layer 2', props: LAYER_PROPS },
    { id: 'layer2', label: 'Layer 3', props: LAYER_PROPS },
    { id: 'layer3', label: 'Layer 4', props: LAYER_PROPS },
    { id: 'layer4', label: 'Layer 5 (front)', props: LAYER_PROPS },
    { id: 'light0', label: 'Light 1', props: lightProps() },
    { id: 'light1', label: 'Light 2', props: lightProps() },
    { id: 'light2', label: 'Light 3', props: lightProps() },
    { id: 'backlight', label: 'Backlight', props: [
      { id: 'bright', label: 'Brightness', range: 0.7, flash: true },
      { id: 'color', label: 'Cycle colors', range: 1, color: true },
    ] },
    { id: 'particles', label: 'Particles', props: [
      { id: 'burst', label: 'Burst (on hits)', range: 18 },
      { id: 'amount', label: 'Amount', range: 1.0 },
      { id: 'size', label: 'Size', range: 0.3 },   // kept small: particles swell a little, not balloon
      { id: 'wind', label: 'Wind gust', range: 1.5 },
    ] },
    { id: 'camera', label: 'Camera', props: [
      { id: 'push', label: 'Push in', range: 0.5 },
      { id: 'bump', label: 'Bump', range: 0.025 },
      { id: 'tilt', label: 'Drift sideways', range: 0.18, signed: true },
      { id: 'lift', label: 'Drift up/down', range: 0.12, signed: true },
    ] },
    { id: 'fx', label: 'Atmosphere', props: [
      { id: 'bloom', label: 'Glow (bloom)', range: 0.6, flash: true },
      { id: 'rays', label: 'Light rays', range: 0.7, flash: true },
      { id: 'haze', label: 'Haze', range: 0.35 },
    ] },
  ];
  function lightProps() {
    return [
      { id: 'bright', label: 'Brightness', range: 2.0, flash: true },   // big: a light should clearly pulse with its sound
      { id: 'size', label: 'Size', range: 0.5 },
      { id: 'x', label: 'Move sideways', range: 0.35, signed: true },
      { id: 'y', label: 'Move up/down', range: 0.25, signed: true },
      { id: 'color', label: 'Cycle colors', range: 1, color: true },
    ];
  }

  // Which property to offer first for each kind of source (the "suggest the best match" guardrail).
  const SUGGEST = { level: 'depth', trigger: 'glow' };

  const source = id => SOURCES.find(s => s.id === id) || SOURCES[0];
  // Worlds other than Paper Layers bring their own objects (see js/worlds/)
  const worldObjects = w => (w === 'constellation' && MV.constellation ? MV.constellation.OBJECTS : OBJECTS);
  const allObjects = () => OBJECTS.concat(MV.constellation ? MV.constellation.OBJECTS : []);
  const object = id => allObjects().find(o => o.id === id) || OBJECTS[0];
  const prop = (objId, propId) => object(objId).props.find(p => p.id === propId) || object(objId).props[0];

  // Runtime state per row (envelopes, color index). Keyed by row object.
  const state = new WeakMap();

  // Smoothing slider -> attack/release times (seconds). Flash-type properties get a
  // minimum softness so nothing strobes (kind to light-sensitive eyes in a dark room).
  function times(row, p) {
    const s = row.smooth;
    let atk = 0.008 + s * s * 0.35, rel = 0.06 + s * 1.2;
    if (p.flash) { atk = Math.max(atk, 0.05); rel = Math.max(rel, 0.18); }
    return [atk, rel];
  }

  // Advance all rows by dt. vals = continuous sources (0..1), ev = triggers this frame.
  // Returns accumulated offsets: out[objId][propId] = value, plus color cycle info.
  function evaluate(rows, vals, ev, dt, intensity) {
    const out = {};
    for (const row of rows) {
      if (row.off) continue;
      const src = source(row.src), p = prop(row.obj, row.prop);
      let st = state.get(row);
      if (!st) { st = { v: 0, colorIdx: 0, colorFrom: 0, colorT: 1, meter: 0 }; state.set(row, st); }
      const [atk, rel] = times(row, p);
      if (src.kind === 'level') {
        const target = vals[src.id] || 0;
        const tc = target > st.v ? atk : rel;
        st.v += (target - st.v) * (1 - Math.exp(-dt / tc));
      } else {
        if (ev[src.id]) {
          st.v = 1;
          if (p.color) { st.colorFrom = st.colorIdx; st.colorIdx++; st.colorT = 0; }
          if (p.id === 'burst') st.burst = (st.burst || 0) + 1;
        } else st.v *= Math.exp(-dt / rel);
      }
      st.meter = st.v;
      const o = out[row.obj] || (out[row.obj] = {});
      if (p.color) {
        const fadeTime = 0.05 + row.smooth * 2.0;
        st.colorT = Math.min(1, st.colorT + dt / fadeTime);
        // level sources slide through the swatches (a gradient map); triggers step through them
        o.color = src.kind === 'level'
          ? { pos: st.v * row.amt * 5, blend: true }
          : { from: st.colorFrom, to: st.colorIdx, t: MV.util.easeInOut(st.colorT), amt: row.amt };
      } else if (p.id === 'burst') {
        o.burst = (o.burst || 0) + (st.burst || 0) * Math.round(p.range * row.amt * intensity + 1);
        st.burst = 0;
      } else {
        const sign = row.invert ? -1 : 1;
        let v = st.v;
        if (p.signed && src.kind === 'level') v = v * 2 - 1;   // sway both ways
        o[p.id] = (o[p.id] || 0) + sign * v * row.amt * p.range * intensity;
      }
    }
    return out;
  }

  function meter(row) { const st = state.get(row); return st ? st.meter : 0; }
  function reset(rows) { rows.forEach(r => state.delete(r)); }

  return { SOURCES, OBJECTS, SUGGEST, source, object, prop, evaluate, meter, reset, worldObjects };
})();
