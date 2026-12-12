// Five starting palettes (people can then recolor any paper layer: layer.color).
// swatch: the one color shown on its button   sky: [top, horizon]   paper: 5 layers, back -> front   lights: glow colors
// fog: atmosphere tint   after: sky used once the Unfold has happened
MV.palettes = [
  {
    name: 'Purple-pink', swatch: '#c99ae0',
    sky: ['#2b2350', '#f6a5c0'],
    after: ['#3a2a6a', '#ffd3a1'],
    paper: ['#ffd9e6', '#f7b8d2', '#c9a7e8', '#8f7fd6', '#4b3f8f'],
    lights: ['#ffe3a3', '#ffb3d1', '#a8e6ff'],
    fog: '#e9c6e8',
  },
  {
    name: 'Blue', swatch: '#6fb3d8',
    sky: ['#1d3a5f', '#a6e3e9'],
    after: ['#2a2f6b', '#ffc8dd'],
    paper: ['#e0fbfc', '#a6e3e9', '#71c9ce', '#5aa9c9', '#2f5d8a'],
    lights: ['#fff3b0', '#ffc8dd', '#cdb4db'],
    fog: '#c8f0f0',
  },
  {
    name: 'Purple-peach', swatch: '#d89fae',
    sky: ['#5b3a5a', '#ffcfa8'],
    after: ['#7a3d63', '#fff1c1'],
    paper: ['#fff1e0', '#ffd6b8', '#ffb5a7', '#e58f9d', '#8e5572'],
    lights: ['#fff6c9', '#ffd1dc', '#ffe0a3'],
    fog: '#ffe2d0',
  },
  {
    name: 'Green-black', swatch: '#8fb47a',          // a misty forest: deep greens, lichen, warm gold light
    sky: ['#14261f', '#c9d6a3'],
    after: ['#1f3a2c', '#f4dc9a'],
    paper: ['#e8efd0', '#bfd39a', '#8fb47a', '#557f5c', '#2a4a3a'],
    lights: ['#ffe6a0', '#f6c86b', '#d8f0b0'],
    fog: '#d6e2c0',
  },
  {
    name: 'Orange', swatch: '#f07a52',         // a hot sunset: apricot, coral, brick and deep wine
    sky: ['#2a0f14', '#ff9a5a'],
    after: ['#45121c', '#ffd27a'],
    paper: ['#ffe2c2', '#ffb47e', '#f07a52', '#b8433f', '#5e1f2c'],
    lights: ['#fff0b8', '#ffc061', '#ff8f6b'],
    fog: '#f7c7a3',
  },
];

// "Your own": a whole palette made from two colors people pick (a = light end, b = deep end).
MV.makePalette = function (a, b) {
  const U = MV.util, hex = c => '#' + c.map(v => Math.round(U.clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
  const mix = (x, y, t) => hex(U.mixRgb(U.hexToRgb(x), U.hexToRgb(y), t));
  const W = '#ffffff', K = '#000000', mid = mix(a, b, 0.5);
  return {
    name: 'your own', swatch: a,
    sky: [mix(b, K, 0.65), mix(a, W, 0.25)],
    after: [mix(b, K, 0.5), mix(a, W, 0.6)],
    paper: [mix(a, W, 0.65), mix(a, W, 0.35), mid, b, mix(b, K, 0.35)],
    lights: [mix(a, W, 0.75), mix(b, W, 0.55), mix(mid, W, 0.7)],
    fog: mix(mix(a, b, 0.3), W, 0.55),
  };
};
// The palette in use: one of the presets, or (palette -1) the one made from the person's two colors.
MV.currentPalette = function (s) {
  if (s.palette === -1) { const c = s.ownColors || ['#ff9ec4', '#5b4bb0']; return MV.makePalette(c[0], c[1]); }
  return MV.palettes[s.palette] || MV.palettes[0];
};

// Every color a user can pick for a light or a color cycle: the palette's own swatches.
MV.paletteSwatches = function (p) {
  return [p.lights[0], p.lights[1], p.lights[2], p.paper[0], p.paper[2], p.sky[1]];
};
