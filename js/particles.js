// Particles drifting between the paper layers: light motes, petals, snow, sparkles (ginkgo kept for old files).
// Each one is drawn as maths in the particle shader (js/shaders.js); this file moves them.
MV.particles = (function () {
  const U = MV.util;
  const MAX = 360;
  const TYPE = { motes: 0, petals: 1, ginkgo: 2, snow: 3, sparkles: 4 };
  const BASE_SIZE = [16, 26, 30, 18, 22];
  const GINKGO = ['#f2c14e', '#e8a838', '#f7d774'];
  const rnd = U.rng(42);
  let list = [];
  let spawnAcc = 0;

  // the type setting can hold several at once, joined with '+': 'motes+petals' (older files: 'mixed')
  function types(setting) {
    if (!setting || setting === 'none') return [];
    if (setting === 'mixed') return ['motes', 'petals'];
    return setting.split('+').filter(t => TYPE[t] !== undefined);
  }
  function chooseType(setting) {
    const list = types(setting);
    return list.length ? TYPE[list[Math.floor(rnd() * list.length)]] : 0;
  }

  function colorFor(type, pal) {
    const pick = a => a[Math.floor(rnd() * a.length)];
    if (type === 0 || type === 4) return U.hexToRgb(pick(pal.lights));
    if (type === 1) return U.mixRgb(U.hexToRgb(pick([pal.paper[0], pal.paper[1]])), U.hexToRgb(pal.lights[1]), rnd() * 0.5);
    if (type === 2) return U.hexToRgb(pick(GINKGO));
    return U.mixRgb([1, 1, 1], U.hexToRgb(pal.paper[1]), 0.15);
  }

  function spawn(F, aspect, anywhere) {
    if (list.length >= MAX) return;
    const type = chooseType(F.particles.type);
    const z = 0.2 + rnd() * 4.6;
    const sc = F.project(z)[0];
    const hw = aspect / sc * 1.15, hh = 1 / sc * 1.15;
    let x = (rnd() * 2 - 1) * hw, y = (rnd() * 2 - 1) * hh;
    // falling things enter from the top (or the side the wind blows from); glowy things appear anywhere
    if (!anywhere && type !== 0 && type !== 4) {
      if (rnd() < 0.7) y = hh; else x = -hw * Math.sign(F.particles.wind || 1);
    }
    const fall = type === 0 ? -(0.03 + rnd() * 0.05) : type === 4 ? 0 : 0.05 + rnd() * 0.08 + (type === 2 ? 0.04 : 0);
    list.push({
      type, x, y, z, vx: 0, vy: -fall, rot: rnd() * 6.28, vr: (rnd() - 0.5) * (type === 2 ? 3 : 1.5),
      size: 0.7 + rnd() * 0.6, life: 0, max: type === 4 ? 1 + rnd() * 1.5 : 7 + rnd() * 8,
      ph: rnd() * 100, col: colorFor(type, F.pal), hw, hh,
    });
  }

  function update(F, aspect, dt) {
    const P = F.particles;
    if (P.type === 'none') { list = []; return; }
    spawnAcc += dt * P.amount * 22;
    while (spawnAcc > 1) { spawn(F, aspect, false); spawnAcc -= 1; }
    for (let i = 0; i < P.burst; i++) spawn(F, aspect, true);
    const wind = P.wind * 0.12 + P.gust * 0.7;     // the Unfold's gust of wind blows them hard to the side
    for (const p of list) {
      p.life += dt;
      const sway = Math.sin(p.life * 1.3 + p.ph);
      if (p.type === 0) { p.x += (Math.sin(p.life * 0.7 + p.ph) * 0.02 + wind * 0.4) * dt; p.y -= p.vy * dt; }
      else if (p.type === 4) { p.x += wind * 0.2 * dt; }
      else {
        p.x += (wind + sway * 0.04) * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt * (1 + Math.abs(wind) * 2);
      }
    }
    list = list.filter(p => p.life < p.max && Math.abs(p.x) < p.hw * 1.3 && Math.abs(p.y) < p.hh * 1.3);
  }

  // Build GPU data grouped by "slot" (slot k is drawn just after paper layer k).
  function build(F, aspect, pxScale) {
    const slots = [[], [], [], [], []];
    const sizeK = F.particles.size * 2 * pxScale;
    for (const p of list) {
      const [sc, sx, sy] = F.project(p.z);
      const fade = U.smoothstep(0, 0.8, p.life) * (1 - U.smoothstep(p.max - 1.2, p.max, p.life));
      let a = fade * (p.type === 0 ? 0.75 : p.type === 4 ? 0.9 : 0.92);
      if (p.type === 0 || p.type === 4) a *= 0.6 + 0.4 * Math.sin(p.life * 3 + p.ph);
      const sizePx = BASE_SIZE[p.type] * p.size * sizeK * sc;
      // farther particles are softer and hazier
      const haze = (1 - p.z / 5) * F.haze * 0.5;
      const col = U.mixRgb(p.col, F.fog, haze);
      slots[Math.min(4, Math.floor(p.z))].push(
        (p.x * sc + sx) / aspect, p.y * sc + sy, sizePx, p.rot, col[0], col[1], col[2], a, p.type);
    }
    // visible glow for each light, at its depth
    for (const L of F.lights) {
      if (L.bright <= 0.01) continue;
      const [sc, sx, sy] = F.project(L.pos[2]);
      const sizePx = Math.min(700, 150 * L.size * sc * pxScale);
      const c = L.col.map(v => v * Math.min(1.6, L.bright));     // a very bright light glows hotter, not just bigger
      slots[Math.min(4, Math.max(0, Math.floor(L.pos[2])))].push(
        (L.pos[0] * sc + sx) / aspect, L.pos[1] * sc + sy, sizePx, 0, c[0], c[1], c[2], Math.min(0.95, L.bright * 0.45), 0);
    }
    return slots.map(a => new Float32Array(a));
  }

  function clear() { list = []; spawnAcc = 0; }

  return { update, build, clear, types, get count() { return list.length; } };
})();
