// All GLSL lives here. Units: screen y runs -1..1, x runs -aspect..aspect.
// Layer 0 is the BACK of the paper tunnel, layer 4 is the FRONT.
MV.shaders = {};

MV.shaders.fullscreenVS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// ---------------------------------------------------------------------------
// One-time generator for a tileable paper/noise texture.
// R = cloudy thickness, G = washi fibres, B = fine granulation, A = mid noise (edge wobble)
MV.shaders.noiseFS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float pnoise(vec2 p, vec2 per) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(mod(i, per)), b = hash(mod(i + vec2(1.0, 0.0), per));
  float c = hash(mod(i + vec2(0.0, 1.0), per)), d = hash(mod(i + vec2(1.0, 1.0), per));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float pfbm(vec2 p, vec2 per, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    s += a * pnoise(p, per); n += a;
    p *= 2.0; per *= 2.0; a *= 0.5;
  }
  return s / n;
}
float fibre(vec2 q, vec2 per, vec2 warpUv) {
  float w = pnoise(warpUv * 6.0, vec2(6.0)) * 2.5;
  float n = pnoise(q + vec2(0.0, w), per);
  float ridge = 1.0 - abs(n * 2.0 - 1.0);
  return pow(ridge, 14.0);
}
void main() {
  vec2 uv = vUv;
  float clouds = pfbm(uv * 5.0, vec2(5.0), 5);
  float f = 0.0;
  f += fibre(vec2(uv.x * 7.0, uv.y * 110.0), vec2(7.0, 110.0), uv);
  f += fibre(vec2(uv.y * 6.0, uv.x * 95.0), vec2(6.0, 95.0), uv.yx + 0.3);
  f += 0.8 * fibre(vec2((uv.x + uv.y) * 5.0, (uv.x - uv.y) * 80.0), vec2(5.0, 80.0), uv + 0.7);
  f += 0.8 * fibre(vec2((uv.x - uv.y) * 4.0, (uv.x + uv.y) * 70.0), vec2(4.0, 70.0), uv + 0.1);
  float gran = 0.6 * pnoise(uv * 256.0, vec2(256.0)) + 0.4 * pnoise(uv * 97.0, vec2(97.0));
  float mid = pfbm(uv * 12.0, vec2(12.0), 4);
  o = vec4(clouds, clamp(f, 0.0, 1.0), gran, mid);
}`;

// ---------------------------------------------------------------------------
// Sky / backlight at the far end of the tunnel.
MV.shaders.skyFS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform vec2 uRes;
uniform vec3 uSkyTop, uSkyHorizon, uBackCol, uFog;
uniform vec2 uBackPos;        // screen-space centre of the glow
uniform float uTime, uStars;
uniform sampler2D uNoise;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  float aspect = uRes.x / uRes.y;
  vec2 s = (vUv - 0.5) * vec2(aspect, 1.0) * 2.0;
  float r = length(s - uBackPos);
  float t = smoothstep(1.6, 0.0, r * 0.9 + (s.y + 1.0) * 0.12);
  vec3 col = mix(uSkyTop, uSkyHorizon, t);
  // watercolor wash variation in the sky
  vec4 n = texture(uNoise, vUv * vec2(aspect, 1.0) * 0.35 + uTime * 0.003);
  col *= 0.93 + 0.14 * n.r;
  col = mix(col, uFog, 0.12 * n.a);
  // the backlight glow
  float gl = clamp(exp(-r * r * 3.0) * 0.6, 0.0, 1.0);
  col = mix(col * 0.88, normalize(uBackCol + 1e-4) * 0.95, gl * min(1.0, length(uBackCol) * 1.4)) + uBackCol * exp(-r * 1.4) * 0.06;
  // tiny twinkles on dark skies
  if (uStars > 0.0) {
    vec2 g = floor(s * 60.0);
    float h = hash(g);
    if (h > 0.985) {
      vec2 c = (g + 0.5) / 60.0;
      float d = length(s - c) * 60.0;
      float tw = 0.5 + 0.5 * sin(uTime * (1.0 + h * 3.0) + h * 40.0);
      col += vec3(1.0, 0.95, 0.9) * uStars * tw * smoothstep(0.5, 0.0, d) * (1.0 - t * 0.7);
    }
  }
  o = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------------------
// One washi paper layer. Every layer's shape is passed in uniform arrays so a layer
// can also compute the shadows that the layer in front casts onto it.
MV.shaders.layerFS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
#define NL 5
uniform vec2 uRes;
uniform int uLayer;
uniform int uCount;            // how many layers are built (only built layers cast shadows)
uniform float uStyle[NL], uStyleB[NL], uMorph[NL], uInv[NL];   // uInv: a closed shape turned inside out
uniform float uOpen[NL], uAmps[NL], uWob[NL], uScale[NL], uRot[NL], uDeckle[NL], uPhase[NL], uSeed[NL], uUnfurl[NL];
uniform vec2 uOff[NL];
uniform vec3 uTA[NL], uTK[NL], uTP[NL], uTFn[NL];   // the edge equation: 3 terms per layer (a, k, p, ingredient)
uniform vec4 uDraw[NL * 16];    // drawn edges: 64 heights per layer (-1..1), packed four to a vec4
uniform vec3 uProj[NL];         // x = screen scale of this depth, yz = parallax shift
uniform vec3 uPaper, uFog;
uniform vec2 uRipple[NL];        // ripple motion: x = on (0/1), y = its clock
uniform float uSee[NL];          // each layer's translucency slider: 0 solid paper .. 1 see-through, glowing
uniform float uHaze, uFibre, uTrans, uWater, uGlow, uTime, uPaperGrain;
uniform vec3 uLightPos[3];      // xy in world units, z = depth (0 = back layer .. 4 = front layer)
uniform vec3 uLightCol[3];      // color * brightness
uniform float uLightSize[3];
uniform vec3 uBackCol;
uniform sampler2D uNoise, uPhoto;
uniform float uHasPhoto, uPhotoVis, uPhotoMode, uPhotoZoom, uPhotoTint, uPhotoAspect;
uniform vec2 uPhotoOff;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// The ingredients (same maths as fnValue in js/scene.js): 0 sin, 1 |sin| pointy, 2 round(sin) steps, 3 wiggle
float fnValue(float fn, float u) {
  float w = sin(u);
  if (fn < 0.5) return w;
  if (fn < 1.5) return abs(w);
  if (fn < 2.5) { float q = w * 2.0; return (floor(q) + smoothstep(0.82, 1.0, fract(q))) * 0.5; }
  return 0.6 * w + 0.28 * sin(3.0 * u + 1.3) + 0.14 * sin(5.0 * u + 0.7);
}
// The sum of a layer's wave terms at x: a1*fn1(k1*x + p1) + ...
// k comes in already rounded for petals (scene.js termK); 'shift' is the drift, each term flowing at its own rate.
float edgeSum(int j, float x, float shift) {
  vec3 A = uTA[j] * uAmps[j], K = uTK[j], Pp = uTP[j], F = uTFn[j];
  vec3 drift = vec3(1.0, -1.3, 0.8);
  float v = 0.0;
  for (int t = 0; t < 3; t++) v += A[t] * fnValue(F[t], K[t] * x + Pp[t] + shift * drift[t]);
  return v;
}

// One of a layer's 64 drawn values, at u (0..1, wrapping round), smoothly in between.
float drawSample(int j, float u) {
  u = fract(u) * 64.0;
  int i0 = int(floor(u)) % 64, i1 = (i0 + 1) % 64;
  int k0 = j * 64 + i0, k1 = j * 64 + i1;
  return mix(uDraw[k0 / 4][k0 % 4], uDraw[k1 / 4][k1 % 4], fract(u));
}
// A drawn edge at x: the line repeats every 4 units and slides sideways with the drift.
float drawEdge(int j, float x, float shift) {
  float e = drawSample(j, x / 4.0 + 0.5 - shift * 0.06) * 0.45 * uAmps[j];
  // ripple: two small waves running along the line, like wind over water (the drawing itself stays put)
  float c = uRipple[j].y * 6.0;
  e += uRipple[j].x * (0.022 * sin(x * 6.0 - c) + 0.011 * sin(x * 13.0 - c * 1.7 + 1.3));
  return e;
}

float shapeD(int st, int j, vec2 p, float open, float phase, float unfurl) {
  if (st == 3) return -open + drawEdge(j, p.x, phase) - p.y;     // drawn line: paper below it
  if (st == 4) {            // drawn closed shape: the paper IS the shape (radius at each angle, turning slowly)
    float th = atan(p.y, p.x) + unfurl * 0.6;
    float v = drawSample(j, th / 6.2832 + phase * 0.01);
    float d = open * max(0.05, 1.0 + (v - 1.0) * uAmps[j]) - length(p);
    return uInv[j] > 0.5 ? -d : d;           // inverted: the shape is cut out of the paper instead
  }
  if (st == 0) {            // waves: paper below the equation's edge, and above a softer copy of it up top
    float yb = -open + edgeSum(j, p.x, phase);
    float yt = open * 1.25 + 0.7 * edgeSum(j, p.x * 0.8 + 1.7, phase * 0.8);
    return max(yb - p.y, p.y - yt);
  }
  if (st == 2) {            // ocean: rolling swells, paper only below the equation's edge (open sky above)
    return -open + edgeSum(j, p.x, phase) - p.y;
  }
  // petals: a flower-shaped opening, r = R * (1 + the terms around the circle)
  float r = length(p), th = atan(p.y, p.x);
  float R = open * 0.55 * max(0.05, 1.0 + edgeSum(j, th + unfurl * 0.6, phase * 0.15));
  return uInv[j] > 0.5 ? R - r : r - R;     // inverted: the flower itself is paper, the rest is open
}

vec2 toLocal(int j, vec2 w) {
  return rot(-uRot[j]) * (w - uOff[j]) / uScale[j];
}

float layerD(int j, vec2 w) {
  vec2 p = toLocal(j, w);
  float dA = shapeD(int(uStyle[j] + 0.5), j, p, uOpen[j], uPhase[j], uUnfurl[j]);
  float d = dA;
  if (uMorph[j] > 0.001) {
    float dB = shapeD(int(uStyleB[j] + 0.5), j, p, uOpen[j], uPhase[j], uUnfurl[j]);
    d = mix(dA, dB, uMorph[j]);
  }
  vec2 nuv = p * 0.33 + uSeed[j];
  d += uWob[j] * 0.07 * (texture(uNoise, nuv).a - 0.5) * 2.0;
  d += uDeckle[j] * 0.018 * (texture(uNoise, p * 2.1 + uSeed[j] * 1.7).a - 0.5) * 2.0;
  return d * uScale[j];
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 s = (vUv - 0.5) * vec2(aspect, 1.0) * 2.0;
  int i = uLayer;
  vec2 w = (s - uProj[i].yz) / uProj[i].x;     // screen -> this layer's world plane
  float d = layerD(i, w);
  float px = 2.5 / (uRes.y * uProj[i].x);
  float alpha = smoothstep(-px, px, d);
  if (alpha <= 0.0) { o = vec4(0.0); return; }

  vec2 p = toLocal(i, w);
  vec4 nz = texture(uNoise, p * 0.22 + uSeed[i]);
  vec4 nf = texture(uNoise, p * 0.11 + uSeed[i] * 1.3);
  float gran = texture(uNoise, p * 0.8 + uSeed[i] * 0.7).b;
  float thickness = 0.55 + 0.45 * nz.r;
  float fib = nf.g * uFibre;

  // --- albedo: paper color + watercolor pigment variation + optional photo
  vec3 albedo = uPaper * (1.0 - uWater * 0.16 * (nz.r - 0.5) * 2.0);
  albedo *= 1.0 - uWater * 0.06 * (gran - 0.5);
  float pool = exp(-max(d, 0.0) / 0.025);                 // pigment pools at the cut edge
  albedo *= 1.0 - uWater * 0.22 * pool;
  vec3 photoT = vec3(1.0);
  if (uHasPhoto > 0.5) {
    vec2 puv = vec2(p.x / uPhotoAspect, p.y) * 0.5 / uPhotoZoom + 0.5 + uPhotoOff;
    if (uPhotoMode > 1.5) puv += (nz.ga - 0.5) * 0.02 * uWater;           // wash: pigment bleeds
    vec3 pc = texture(uPhoto, clamp(puv, 0.0, 1.0)).rgb;
    float lum = dot(pc, vec3(0.299, 0.587, 0.114));
    vec3 tinted = mix(pc, uPaper * lum * 1.7, uPhotoTint);
    float edgeFade = smoothstep(0.0, 0.04, min(min(puv.x, 1.0 - puv.x), min(puv.y, 1.0 - puv.y)));
    float v = uPhotoVis * edgeFade;
    if (uPhotoMode < 0.5) albedo = mix(albedo, tinted * mix(vec3(1.0), uPaper, 0.3), v * 0.85);
    else if (uPhotoMode < 1.5) photoT = mix(vec3(1.0), tinted * 1.5, v);
    else albedo = mix(albedo, mix(tinted, uPaper, 0.35), v * 0.55);
  }

  // --- light passing THROUGH the paper from behind (backlight + lights behind this layer)
  float covered[NL];
  for (int j = 0; j < NL; j++) covered[j] = 0.0;
  for (int j = 0; j < NL; j++) { if (j >= i) break; covered[j] = smoothstep(-0.02, 0.02, layerD(j, w)); }
  float backAtten = 1.0;
  for (int j = 0; j < NL; j++) { if (j >= i) break; backAtten *= 1.0 - 0.55 * covered[j]; }
  float rb = length(w);
  vec3 trans = uBackCol * (exp(-rb * rb * 0.9) * 0.7 + 0.12) * backAtten;
  vec3 front = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    vec3 L = uLightPos[k];
    vec2 dl = w - L.xy;
    float dz = float(i) - L.z;
    float sig = uLightSize[k] * (0.35 + 0.3 * abs(dz));
    float g = exp(-dot(dl, dl) / (sig * sig));
    if (dz > 0.0) {
      float at = 1.0;
      for (int j = 0; j < NL; j++) { if (j >= i) break; if (float(j) > L.z) at *= 1.0 - 0.6 * covered[j]; }
      trans += uLightCol[k] * g * at * 1.3;
    } else {
      front += uLightCol[k] * g * 0.55;
    }
  }
  float translucency = uTrans * (0.45 + 0.75 * (1.0 - thickness)) * (1.0 + 1.5 * uSee[i]);
  vec3 transLit = trans * translucency * (0.65 + 1.1 * fib) * photoT;
  float rim = 1.0 - smoothstep(0.0, 0.025 + uDeckle[i] * 0.05, d);

  // --- shadow cast by the layer in front of this one
  float shadow = 0.0;
  if (i < uCount - 1) {
    float df = layerD(i + 1, w + vec2(-0.035, 0.05));
    shadow = smoothstep(-0.09, 0.05, df) * 0.38;
  }

  vec3 ambient = vec3(0.66 + 0.1 * float(i) / 4.0);
  vec3 col = albedo * (ambient + front) * (1.0 - shadow) + albedo * transLit * 1.2 + rim * trans * (0.5 + uGlow) * 0.6;
  // atmospheric haze: deeper layers fade into the fog
  float hz = uHaze * (1.0 - float(i) / 4.0) * 0.55;
  col = mix(col, uFog * 0.75 + trans * 0.25, hz);
  // (film grain is added over the whole picture at the end, in the post shader)
  alpha *= 1.0 - 0.92 * uSee[i];          // translucent paper lets the layers behind show through
  o = vec4(col * alpha, alpha);
}`;

// ---------------------------------------------------------------------------
// Particles (light motes, petals, ginkgo leaves, snow, sparkles) and light glows.
MV.shaders.particleVS = `#version 300 es
layout(location = 0) in vec4 aPosSizeRot;   // x, y (NDC), size (px), rotation
layout(location = 1) in vec4 aColor;
layout(location = 2) in float aType;
out vec4 vColor; out float vType; out float vRot;
void main() {
  gl_Position = vec4(aPosSizeRot.xy, 0.0, 1.0);
  gl_PointSize = aPosSizeRot.z;
  vColor = aColor; vType = aType; vRot = aPosSizeRot.w;
}`;

MV.shaders.particleFS = `#version 300 es
precision highp float;
in vec4 vColor; in float vType; in float vRot;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  q.y = -q.y;
  float c = cos(vRot), s = sin(vRot);
  vec2 p = mat2(c, -s, s, c) * q;
  int t = int(vType + 0.5);
  float a = 0.0; float glow = 0.0; vec3 col = vColor.rgb;
  if (t == 0) {                 // soft light mote / orb (glows)
    float r = length(q);
    a = exp(-r * r * 6.0) + 0.35 * exp(-r * r * 1.5);
    a *= smoothstep(1.0, 0.7, r);   // fade to nothing before the sprite's square edge (a bright light showed it)
    glow = 1.0;
  } else if (t == 1) {          // petal: rounded teardrop with a notch
    vec2 pp = p * vec2(1.0, 0.75);
    float r = length(pp - vec2(0.0, -0.15));
    float notch = smoothstep(0.12, 0.0, length(pp - vec2(0.0, 0.72)));
    a = smoothstep(0.62, 0.52, r + 0.25 * pp.y * pp.y) * (1.0 - notch);
    col *= 0.85 + 0.25 * (1.0 - r);
  } else if (t == 2) {          // ginkgo fan
    float ang = atan(p.x, p.y + 0.7);
    float r = length(p + vec2(0.0, 0.7));
    float fan = step(abs(ang), 0.75) * smoothstep(1.45, 1.35, r) * step(0.15, r);
    float split = smoothstep(0.04, 0.0, abs(ang)) * step(1.05, r);
    float stem = smoothstep(0.06, 0.0, abs(p.x)) * step(p.y, -0.5) * step(-0.95, p.y);
    a = max(fan * (1.0 - split), stem);
    col *= 0.8 + 0.3 * smoothstep(0.2, 1.4, r);
  } else if (t == 3) {          // snowflake: six arms
    float ang = atan(p.y, p.x);
    float r = length(p);
    float arm = abs(sin(ang * 3.0));
    float arms = smoothstep(0.1, 0.0, arm * r) * step(r, 0.9);
    float twig = smoothstep(0.08, 0.0, abs(sin((ang) * 3.0 + 0.6)) * r) * step(0.35, r) * step(r, 0.6);
    a = max(max(arms, twig), smoothstep(0.2, 0.1, r));
    a += 0.25 * exp(-r * r * 3.0);
    glow = 0.4;
  } else {                      // four-point sparkle
    float r = length(q);
    float star = max(smoothstep(0.12, 0.0, abs(q.x)) * (1.0 - abs(q.y)), smoothstep(0.12, 0.0, abs(q.y)) * (1.0 - abs(q.x)));
    a = star + exp(-r * r * 12.0);
    glow = 1.0;
  }
  a = clamp(a, 0.0, 1.0) * vColor.a;
  // premultiplied output; glowing sprites mostly add light
  o = vec4(col * a, a * (1.0 - glow * 0.85));
}`;

// ---------------------------------------------------------------------------
// Post-processing
MV.shaders.brightFS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform float uThreshold; uniform vec2 uSpread;
void main() {
  // uSpread is 0 in the preview; for a render drawn extra-large it gathers four spots so small sparkles don't flicker
  vec3 c = clamp(0.25 * (texture(uTex, vUv + uSpread).rgb + texture(uTex, vUv - uSpread).rgb +
                         texture(uTex, vUv + vec2(uSpread.x, -uSpread.y)).rgb + texture(uTex, vUv - vec2(uSpread.x, -uSpread.y)).rgb), 0.0, 1.0);
  float l = max(c.r, max(c.g, c.b));
  o = vec4(c * smoothstep(uThreshold, uThreshold + 0.3, l), 1.0);
}`;

MV.shaders.blurFS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uDir;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 0.227;
  c += texture(uTex, vUv + uDir * 1.385).rgb * 0.316;
  c += texture(uTex, vUv - uDir * 1.385).rgb * 0.316;
  c += texture(uTex, vUv + uDir * 3.231).rgb * 0.070;
  c += texture(uTex, vUv - uDir * 3.231).rgb * 0.070;
  o = vec4(c, 1.0);
}`;

MV.shaders.raysFS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uCenter; uniform float uLength;
void main() {
  vec2 dir = (vUv - uCenter) * uLength / 32.0;
  vec2 uv = vUv; vec3 acc = vec3(0.0); float w = 1.0;
  for (int i = 0; i < 32; i++) { uv -= dir; acc += texture(uTex, uv).rgb * w; w *= 0.95; }
  o = vec4(acc / 40.0, 1.0);
}`;

MV.shaders.finalFS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv; out vec4 o;
uniform vec2 uRes;
uniform sampler2D uScene, uBloom, uBloomWide, uRays, uNoise, uGlyphs;
uniform float uTime, uBloomAmt, uRaysAmt, uGrain, uVignette, uPaperOverlay, uExposure, uFade;
uniform vec3 uFadeCol;          // export fade: 0 = picture, 1 = all black / white
uniform int uLens;               // 0 clean, 1 watercolor, 2 riso, 3 dreamy, 4 ascii
uniform vec3 uInkA, uInkB, uPaperWhite, uShadowTint;
uniform float uAsciiCell, uAsciiMono;

vec4 scn(vec2 u) { return clamp(texture(uScene, u), 0.0, 1.0); }  // same 0..1 range as before
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float grainHash(uvec3 v) {            // pcg3d: fast, even integer noise, 0..1
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return float(v.x) / 4294967295.0;
}
float grainNoise(vec2 p, uint f) {    // smooth value noise from grainHash, for film-like clumps
  vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
  uvec2 k = uvec2(ivec2(i) + 8192);
  float a = grainHash(uvec3(k, f)), b = grainHash(uvec3(k + uvec2(1u, 0u), f));
  float c = grainHash(uvec3(k + uvec2(0u, 1u), f)), d = grainHash(uvec3(k + uvec2(1u, 1u), f));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
vec3 softClip(vec3 x) {
  return mix(x, 0.8 + 0.2 * (1.0 - exp(-(x - 0.8) / 0.2)), step(0.8, x));
}
float halftone(vec2 fc, float cov, float ang, float cell) {
  float c = cos(ang), s = sin(ang);
  vec2 q = mat2(c, -s, s, c) * fc / cell;
  vec2 f = fract(q) - 0.5;
  float r = sqrt(clamp(cov, 0.0, 1.0)) * 0.72;
  return smoothstep(r + 0.08, r - 0.08, length(f));
}

void main() {
  vec2 uv = vUv;
  vec2 fc = gl_FragCoord.xy;
  float resScale = uRes.y / 1080.0;
  vec4 n = texture(uNoise, uv * vec2(uRes.x / uRes.y, 1.0) * 1.3);
  vec3 col;

  if (uLens == 1) {                       // watercolor
    vec4 n2 = texture(uNoise, uv * 2.0 + uTime * 0.004);
    vec2 wuv = uv + (n2.ra - 0.5) * 0.006;
    col = scn(wuv).rgb;
    vec2 px = 1.5 / uRes;
    float gx = lum(scn(wuv + vec2(px.x, 0.0)).rgb) - lum(scn(wuv - vec2(px.x, 0.0)).rgb);
    float gy = lum(scn(wuv + vec2(0.0, px.y)).rgb) - lum(scn(wuv - vec2(0.0, px.y)).rgb);
    float edge = clamp(length(vec2(gx, gy)) * 4.0, 0.0, 1.0);
    col *= 1.0 - edge * 0.3;
    col *= 0.9 + 0.12 * n.b;
    col = mix(col, vec3(lum(col)), -0.08);
    col = mix(col, uPaperWhite, 0.06);
  } else if (uLens == 2) {                // risograph: two inks, halftone, misregistration
    vec3 cA = scn(uv).rgb;
    vec3 cB = scn(uv + vec2(0.0025, -0.0018)).rgb;
    float covA = 1.0 - lum(cA) * 1.05;
    float sat = max(cB.r, max(cB.g, cB.b)) - min(cB.r, min(cB.g, cB.b));
    float covB = clamp(sat * 1.4 + lum(cB) * 0.25, 0.0, 1.0);
    float cell = 5.0 * max(resScale, 0.5);
    float hA = halftone(fc, covA, 0.26, cell);
    float hB = halftone(fc + 1.7, covB, 1.1, cell);
    col = uPaperWhite;
    col *= mix(vec3(1.0), uInkA, hA * 0.92);
    col *= mix(vec3(1.0), uInkB, hB * 0.85);
    col *= 0.94 + 0.08 * n.b;
  } else if (uLens == 4) {                // ASCII
    float cell = uAsciiCell * max(resScale, 0.5);
    vec2 cid = floor(fc / cell);
    vec2 cuv = (cid + 0.5) * cell / uRes;
    vec3 cc = scn(cuv).rgb + texture(uBloom, cuv).rgb * 0.5;
    float L = clamp(lum(cc) * 1.15, 0.0, 0.999);
    float g = floor(L * 16.0);
    vec2 local = fract(fc / cell);
    float m = texture(uGlyphs, vec2((g + local.x) / 16.0, local.y)).r;
    vec3 ink = mix(cc * 1.7 + 0.18, mix(vec3(0.6, 1.0, 0.7), uInkB, 0.2) * (0.4 + L), uAsciiMono);
    col = uShadowTint * 0.12 + ink * m;
  } else {
    col = scn(uv).rgb;
    if (uLens == 3) {                     // dreamy: chromatic shimmer + soft focus
      vec2 dc = (uv - 0.5) * 0.006;
      col.r = scn(uv + dc).r;
      col.b = scn(uv - dc).b;
      col = mix(col, texture(uBloom, uv).rgb * 1.6, 0.18);
      col = mix(col, vec3(1.0, 0.92, 0.97), 0.05);
    }
  }

  if (uLens != 4) {
    float bloomBoost = uLens == 3 ? 1.8 : 1.0;
    vec3 bloom = texture(uBloom, uv).rgb * 0.55 + texture(uBloomWide, uv).rgb * 0.6;
    col += bloom * uBloomAmt * bloomBoost * (uLens == 2 ? 0.25 : 1.0);
    col += texture(uRays, uv).rgb * uRaysAmt * (uLens == 2 ? 0.2 : 1.0);
    // gentle paper texture over everything + shadows tinted toward the palette
    col *= 1.0 - uPaperOverlay * (0.06 * (n.r - 0.5) + 0.05 * n.g);
    col += uShadowTint * 0.035;
  }
  col *= uExposure;
  vec2 v = uv - 0.5;
  col *= 1.0 - uVignette * smoothstep(0.25, 0.85, length(v * vec2(1.1, 1.0)));
  // film grain over everything: fresh every frame, a little stronger in the mid-tones, like film.
  // integer hash: stays even at any screen size (the old sin() trick drew jittering lines on some GPUs)
  // soft clumps about 1.5 px wide at 1080p (same size in the preview): fine per-pixel speckle gets smoothed away by video compression
  uvec3 gp = uvec3(uvec2(fc), uint(fract(uTime * 0.731) * 65536.0));
  vec2 gq = fc / (1.5 * max(resScale, 0.5));
  float g1 = grainNoise(gq, gp.z), g2 = grainNoise(gq + vec2(37.2, 11.9), gp.z + 7919u);
  float lumC = dot(col, vec3(0.299, 0.587, 0.114));
  col += ((g1 + g2) - 1.0) * 1.7 * uGrain * (0.55 + 0.9 * lumC * (1.0 - lumC));     // 1.7: smoothing the noise softens it, so it's boosted back
  col = softClip(col);
  col = mix(col, uFadeCol, uFade);
  // a whisper of dither (about one shade step) so smooth gradients don't band, even with no grain
  col += (grainHash(gp + uvec3(15485863u, 2u, 3u)) + grainHash(gp + uvec3(5u, 32452843u, 9u)) - 1.0) / 255.0;
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;
