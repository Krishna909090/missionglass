// Personas — abstract head-and-shoulders portraits for Missionglass agents.
// Pure ES module: no imports, no DOM, no network. All variation is derived from the seed.

export const TITLE = 'Personas';
export const DIRECTION =
  'Abstract portraits that read as members of a professional team, never as robots: a tightly cropped head and shoulders cut from a few flat planes, lit from one side inside a dark glass disc, with a visor or a single band of light where a face would be. Six silhouettes (front, profile, in shadow, backlit, half-lit, sliced) share one anatomy, one tonal ladder per hue and that one band of light; the seed changes the cut of the crown, the visor, the shoulders and the direction of the light.';
export const STYLES = [
  { id: 'visor', label: 'Visor' },
  { id: 'profile', label: 'Profile' },
  { id: 'noir', label: 'Noir' },
  { id: 'eclipse', label: 'Eclipse' },
  { id: 'halflight', label: 'Half-light' },
  { id: 'strata', label: 'Strata' },
];

const PALETTE = {
  teal: '#41dcc3',
  cyan: '#59cdf7',
  blue: '#6ea3ff',
  indigo: '#8a93ff',
  violet: '#ab93fc',
  magenta: '#dd8df2',
  rose: '#f58fb5',
  coral: '#fb8d7d',
  amber: '#f6b958',
  lime: '#b7e06a',
  green: '#63d897',
  slate: '#9fb0c3',
};
const COLOR_NAMES = Object.keys(PALETTE);

// ---------- numbers and markup ----------
const r1 = (v) => +(+v).toFixed(1);
// Tagged template that rounds every interpolated number to one decimal.
const d = (s, ...v) =>
  s.reduce(
    (a, x, i) => a + x + (i < v.length ? (typeof v[i] === 'number' ? r1(v[i]) : v[i]) : ''),
    '',
  );
const poly = (pts) => 'M' + pts.map((q) => r1(q[0]) + ' ' + r1(q[1])).join('L') + 'Z';
const P = (dd, fill, extra = '') => `<path d="${dd}" fill="${fill}"${extra}/>`;
const S = (dd, stroke, sw, cap = 'round') =>
  `<path d="${dd}" fill="none" stroke="${stroke}" stroke-width="${r1(sw)}"${cap ? ` stroke-linecap="${cap}"` : ''}/>`;
const G = (clipId, inner) => `<g clip-path="url(#${clipId})">${inner}</g>`;
const clip = (id, dd, evenodd) =>
  `<clipPath id="${id}"><path${evenodd ? ' clip-rule="evenodd"' : ''} d="${dd}"/></clipPath>`;
const stop = (c, off, op) =>
  `<stop${off ? ` offset="${r1(off)}"` : ''} stop-color="${c}"${op === undefined ? '' : ` stop-opacity="${r1(op)}"`}/>`;
// Two-stop gradient across the bounding box, from (x1,y1) to (x2,y2).
const lin = (id, a, b, x1 = 0, y1 = 0, x2 = 0, y2 = 1) =>
  `<linearGradient id="${id}" x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}">${stop(a)}${stop(b, 1)}</linearGradient>`;
// Horizontal gradient in user space, from xa to xb.
const span = (id, xa, xb, stops) =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${r1(xa)}" x2="${r1(xb)}">${stops}</linearGradient>`;
const EVERYTHING = 'M-1 -1H65V65H-1Z';

// ---------- colour ----------
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) =>
  '#' +
  c
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
const mix = (a, b, t) => {
  const x = rgb(a),
    y = rgb(b);
  return hex(x.map((v, i) => v + (y[i] - v) * t));
};
const hsl = (h) => {
  const [r, g, b] = rgb(h).map((v) => v / 255),
    mx = Math.max(r, g, b),
    mn = Math.min(r, g, b),
    l = (mx + mn) / 2,
    dl = mx - mn;
  if (!dl) return [0, 0, l];
  const hh = mx === r ? ((g - b) / dl + 6) % 6 : mx === g ? (b - r) / dl + 2 : (r - g) / dl + 4;
  return [hh * 60, dl / (1 - Math.abs(2 * l - 1)), l];
};
const fromHsl = (h, s, l) => {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return hex([f(0) * 255, f(8) * 255, f(4) * 255]);
};
// One tonal ladder per hue: t1 lightest plane … t6 deepest plane, ink for glass, lux for the band of light.
function tones(c) {
  const [h, s] = hsl(c);
  const deep = fromHsl(h, Math.min(s, 0.8) * 0.7, 0.11);
  return {
    c,
    t1: mix(c, '#ffffff', 0.5),
    t2: mix(c, '#ffffff', 0.24),
    t4: mix(c, deep, 0.34),
    t5: mix(c, deep, 0.6),
    t6: mix(c, deep, 0.82),
    ink: mix(fromHsl(h, s * 0.5, 0.07), '#0b0e13', 0.4),
    lux: mix(c, '#ffffff', 0.8),
    bg1: mix(fromHsl(h, s * 0.55, 0.2), '#151c27', 0.4),
    bg0: mix(fromHsl(h, s * 0.6, 0.07), '#0b0e13', 0.5),
  };
}

// ---------- seeded randomness ----------
const mulberry = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// Alternates with the seed, but not in step with seed % 4.
const side = (k) => ((k + Math.floor(k / 4)) % 2 ? 1 : -1);

// ---------- shared anatomy (64 × 64 box, figure centred on x = 32) ----------
const CX = 32;
// Head as an egg: top y, chin y, half width, jaw 0 (pointed) … 1 (square), q > 1 flattens the crown.
const egg = (cx, ty, by, w, jaw = 0.5, q = 1) => {
  const ym = ty + (by - ty) * 0.43,
    a = w * 0.56 * q,
    b = (ym - ty) * 0.44,
    c = (by - ym) * (0.42 + 0.3 * jaw),
    e = w * (0.3 + 0.45 * jaw);
  return d`M${cx} ${ty}C${cx + a} ${ty} ${cx + w} ${ty + b} ${cx + w} ${ym}C${cx + w} ${ym + c} ${cx + e} ${by} ${cx} ${by}C${cx - e} ${by} ${cx - w} ${ym + c} ${cx - w} ${ym}C${cx - w} ${ty + b} ${cx - a} ${ty} ${cx} ${ty}Z`;
};
const HEADS = [
  // half width, top, chin, jaw, crown flatness
  [13, 10.8, 40.8, 0.55, 1],
  [12.3, 10, 41.4, 0.75, 1.04],
  [13.8, 11.6, 40.2, 0.62, 1],
  [13.2, 10.6, 41, 0.45, 1.1],
  [12.8, 11, 40.4, 0.95, 1.22],
];
// Shoulders: 0 arc, 1 tailored, 2 sloped planes.
const bust = (type, sy, hw, cx = CX) => {
  const L = cx - hw,
    X = cx + hw;
  if (type === 0)
    return d`M${L - 3} 66C${L - 3} ${sy + 8} ${cx - hw * 0.5} ${sy} ${cx} ${sy}C${cx + hw * 0.5} ${sy} ${X + 3} ${sy + 8} ${X + 3} 66Z`;
  if (type === 1)
    return d`M${L} 66V${sy + 9.5}C${L} ${sy + 4} ${L + 3.5} ${sy + 2.4} ${L + 9} ${sy + 1.6}L${cx - 6} ${sy}H${cx + 6}L${X - 9} ${sy + 1.6}C${X - 3.5} ${sy + 2.4} ${X} ${sy + 4} ${X} ${sy + 9.5}V66Z`;
  return d`M${L - 7} 66L${L + 8} ${sy + 5.5}Q${L + 10} ${sy + 3.4} ${L + 13} ${sy + 2.6}L${cx - 5.5} ${sy}H${cx + 5.5}L${X - 13} ${sy + 2.6}Q${X - 10} ${sy + 3.4} ${X - 8} ${sy + 5.5}L${X + 7} 66Z`;
};
const neck = (nw, y0, y1, cx = CX) =>
  d`M${cx - nw} ${y0}H${cx + nw}V${y1}Q${cx} ${y1 + 4.6} ${cx - nw} ${y1}Z`;
// Crown masses for a frontal head: `mass` sits behind the head, `fringe` is the part of it that falls over the face.
function crown(type, cx, ty, by, w, dir) {
  const H = by - ty,
    ye = ty + H * 0.4,
    yf = ty + H * 0.2,
    ym = ty + H * 0.43,
    L = cx - w,
    X = cx + w;
  const cap = d`M${L - 1} ${ye}C${L - 1.6} ${ty + 2.4} ${cx - w * 0.62} ${ty - 1.8} ${cx} ${ty - 1.8}C${cx + w * 0.62} ${ty - 1.8} ${X + 1.6} ${ty + 2.4} ${X + 1} ${ye}Z`;
  const arch = d`M${L - 3} 0H${X + 3}V${ye}H${X - 1.5}Q${X - 2.2} ${yf + 0.8} ${cx} ${yf - 1}Q${L + 2.2} ${yf + 0.8} ${L + 1.5} ${ye}H${L - 3}Z`;
  const part = (px) =>
    d`M${L - 3} 0H${X + 3}V${ye}H${X - 1.2}Q${X - 2} ${ty + H * 0.17} ${px} ${ty + H * 0.03}Q${L + 2} ${ty + H * 0.17} ${L + 1.2} ${ye}H${L - 3}Z`;
  const flat = (y) => d`M${L - 3} 0H${X + 3}V${y}H${L - 3}Z`;
  if (type === 'crop') return { mass: cap, fringe: arch };
  if (type === 'sweep')
    return {
      mass: cap,
      fringe: d`M${L - 3} 0H${X + 3}V${dir > 0 ? ye : yf - 2.5}L${L - 3} ${dir > 0 ? yf - 2.5 : ye}Z`,
    };
  if (type === 'part') return { mass: cap, fringe: part(cx + dir * 4) };
  if (type === 'high')
    return {
      mass: d`M${L - 0.7} ${ye}V${ty + 4}C${L - 0.7} ${ty - 1.6} ${L + 3.4} ${ty - 3.8} ${cx} ${ty - 3.8}C${X - 3.4} ${ty - 3.8} ${X + 0.7} ${ty - 1.6} ${X + 0.7} ${ty + 4}V${ye}Z`,
      fringe: flat(yf),
    };
  const rx = w + 3,
    ry = ym - ty + 2.4;
  if (type === 'bob')
    return {
      mass: d`M${cx - rx} ${by - 5}V${ym}A${rx} ${ry} 0 0 1 ${cx + rx} ${ym}V${by - 5}Q${cx + rx} ${by} ${cx + rx - 5} ${by}H${cx - rx + 5}Q${cx - rx} ${by} ${cx - rx} ${by - 5}Z`,
      fringe: flat(ty + H * 0.24),
    };
  if (type === 'long')
    return {
      mass: d`M${cx - rx} ${ym}A${rx} ${ry} 0 0 1 ${cx + rx} ${ym}L${cx + rx + 2.5} 62H${cx - rx - 2.5}Z`,
      fringe: part(cx),
    };
  if (type === 'drape') {
    // long on the side away from the light, tucked on the other
    const s = -dir;
    return {
      mass: d`M${cx + s * rx} 62V${ym}A${rx} ${ry} 0 0 ${s > 0 ? 0 : 1} ${cx - s * rx} ${ym}V${ye + 5}Q${cx - s * rx} ${ye + 8.5} ${cx - s * (rx - 3.5)} ${ye + 8.5}H${cx}V62Z`,
      fringe: d`M${L - 3} 0H${X + 3}V${s > 0 ? ye : yf - 2}L${L - 3} ${s > 0 ? yf - 2 : ye}Z`,
    };
  }
  if (type === 'round') {
    const r = w + 4.2,
      cy = ty + H * 0.36;
    return {
      mass: d`M${cx - r} ${cy}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`,
      fringe: d`M${L - 3} 0H${X + 3}V${yf + 2}Q${cx} ${yf - 3.6} ${L - 3} ${yf + 2}Z`,
    };
  }
  return { mass: '', fringe: '' };
}
// Visor lens with a straight brow edge at yt: 0 band, 1 slim, 2 cut shield, 3 goggle.
const lens = (v, x0, x1, yt) => {
  if (v === 2)
    return d`M${x0 + 1} ${yt}H${x1 - 1}Q${x1} ${yt} ${x1 - 0.2} ${yt + 1.2}L${x1 - 3} ${yt + 6}Q${x1 - 3.6} ${yt + 7} ${x1 - 4.8} ${yt + 7}H${x0 + 4.8}Q${x0 + 3.6} ${yt + 7} ${x0 + 3} ${yt + 6}L${x0 + 0.2} ${yt + 1.2}Q${x0} ${yt} ${x0 + 1} ${yt}Z`;
  const [h, rt, rb] = [[6.4, 1.4, 3.2], [4.2, 2.1, 2.1], 0, [8, 2, 4]][v],
    yb = yt + h;
  return d`M${x0 + rt} ${yt}H${x1 - rt}Q${x1} ${yt} ${x1} ${yt + rt}V${yb - rb}Q${x1} ${yb} ${x1 - rb} ${yb}H${x0 + rb}Q${x0} ${yb} ${x0} ${yb - rb}V${yt + rt}Q${x0} ${yt} ${x0 + rt} ${yt}Z`;
};
// Glass: tinted towards the light, with a hairline of light that fades away from it.
const glass = (u, T, lit, far) =>
  span(u + 'v', lit, far, stop(mix(T.ink, T.c, 0.5)) + stop(T.ink, 0.6)) +
  span(u + 'w', lit, far, stop(T.lux) + stop(T.lux, 0.8, 0));

// ---------- styles ----------
// Each returns [defs, body]. k is the seed, R a seeded random source, u a unique id prefix.

// Front view, lit head, wraparound glass visor carrying a line of light.
function visor(k, T, R, u) {
  const dir = side(k); // -1: light from the left, 1: from the right
  const [w0, ty, by, jaw, q] = HEADS[Math.floor(R() * HEADS.length)];
  const w = w0 + (R() - 0.5) * 0.8,
    H = by - ty,
    ey = ty + H * 0.5,
    nw = 5.8;
  const cr = crown(['bare', 'crop', 'sweep', 'part', 'high'][k % 5], CX, ty, by, w, dir);
  const sv = k % 3,
    v = k % 4,
    sy = 48.2,
    hw = 27.5 + R() * 2.5,
    hair = R() < 0.65 ? T.t5 : T.t1,
    suit = R() < 0.4;
  const x0 = CX - w - 1,
    x1 = CX + w + 1,
    lit = dir < 0 ? x0 : x1,
    far = dir < 0 ? x1 : x0,
    yt = ey - (v === 1 ? 2.1 : 3.3);
  const use = (fill) => `<use href="#${u}a" fill="${fill}"/>`;
  const defs =
    lin(u + 'h', T.t2, T.c, dir < 0 ? 0.1 : 0.9, 0, dir < 0 ? 0.8 : 0.2, 1) +
    lin(u + 's', suit ? T.t5 : T.t4, suit ? T.t6 : T.t5) +
    `<path id="${u}a" d="${egg(CX, ty, by, w, jaw, q)}"/><clipPath id="${u}k"><use href="#${u}a"/></clipPath>` +
    (cr.fringe ? clip(u + 'q', EVERYTHING + cr.fringe, 1) : '') +
    glass(u, T, lit, far);
  let o = P(bust(sv, sy, hw), suit ? T.t4 : T.c) + P(bust(sv, sy + 2.2, hw), `url(#${u}s)`);
  if (sv === 1) {
    o += P(d`M${CX - nw - 0.6} ${sy}L${CX} ${sy + 11.5}L${CX + nw + 0.6} ${sy}Z`, T.t2);
    o += P(
      d`M${CX - nw - 0.6} ${sy}L${CX} ${sy + 11.5}L${CX - 3.6} ${sy + 16}L${CX - nw - 5.6} ${sy + 1.4}Z` +
        d`M${CX + nw + 0.6} ${sy}L${CX} ${sy + 11.5}L${CX + 3.6} ${sy + 16}L${CX + nw + 5.6} ${sy + 1.4}Z`,
      suit ? T.t6 : T.t5,
    );
  }
  o += P(neck(nw, by - 8, sy + 1), T.t5) + P(neck(nw, by - 8, by + 1.2), T.t6);
  if (sv === 0)
    o += S(
      d`M${CX - nw - 0.9} ${sy + 0.8}Q${CX} ${sy + 7.8} ${CX + nw + 0.9} ${sy + 0.8}`,
      suit ? T.t4 : T.c,
      1.5,
    );
  if (sv === 2)
    o +=
      P(
        d`M${CX - nw - 1.6} ${sy - 3.4}H${CX + nw + 1.6}L${CX + nw + 3} ${sy + 2}H${CX - nw - 3}Z`,
        suit ? T.t4 : T.c,
      ) + S(d`M${CX} ${sy - 3.4}V${sy + 2}`, T.t6, 0.9);
  if (cr.mass) o += P(cr.mass, hair) + use(hair);
  const face =
    use(`url(#${u}h)`) +
    G(
      u + 'k',
      `<path fill-rule="evenodd" d="${EVERYTHING}${egg(CX + dir * 2.6, ty - 1.4, by - 1.4, w, jaw, q)}" fill="${mix(T.c, T.t4, 0.6)}"/>`,
    );
  o += cr.fringe ? G(u + 'q', face) : face;
  o +=
    P(lens(v, x0, x1, yt), `url(#${u}v)`) +
    S(d`M${lit - dir * 2.6} ${yt + 1.5}H${far + dir * 3}`, `url(#${u}w)`, v === 1 ? 1 : 1.2);
  return [defs, o];
}

// Side view: a sculpted head leaning forward, crown mass behind, visor projecting past the brow.
function profile(k, T, R, u) {
  const flip = side(k) > 0,
    cv = k % 5,
    v = k % 4,
    sv = k % 3,
    ey = 24.4,
    xf = 45.6,
    pale = R() < 0.3,
    hair = pale && cv === 1 ? T.t1 : pale ? T.t4 : T.t5;
  const head =
    'M28.5 9.6C35.4 9.6 40.8 12.8 42.6 18.4L43.7 24.6C44 27.6 43.8 30.4 43.3 33.4L42.8 36.6Q42.4 40.9 38.2 41.1L32 41.3C23 41.3 14.4 34.4 14.4 23.6C14.4 15.6 20.6 9.6 28.5 9.6Z';
  const body = (dy) =>
    sv === 1
      ? d`M0 66C0.5 ${55 + dy} 8 ${49.8 + dy} 19 ${48.6 + dy}L38 ${48.8 + dy}C49 ${50 + dy} 58 ${56 + dy} 60 66Z`
      : d`M4 66C4.5 ${56 + dy} 10.5 ${50.2 + dy} 20 ${48.8 + dy}L36 ${48.8 + dy}C46.5 ${50.2 + dy} 53.5 ${56.5 + dy} 54.5 66Z`;
  const defs =
    lin(u + 'h', T.t2, T.c, 0.9, 0, 0.3, 1) +
    lin(u + 's', T.t4, T.t5) +
    lin(u + 'n', T.t6, T.t5) +
    (cv ? '' : clip(u + 'k', head)) +
    glass(u, T, xf, 24);
  let o = P(body(0), T.c) + P(body(2.2), `url(#${u}s)`);
  o += P('M20.4 33L33.6 39.5L34.8 51Q27 54.5 19.4 50Z', `url(#${u}n)`);
  if (sv === 2) o += P('M18.6 44.6L34.4 46.6L35.4 51.8Q27 55 18 50.8Z', T.c);
  o += P(head, `url(#${u}h)`);
  const slick =
    'M41.2 14.8C38.2 10.4 33.4 8 28 8C19.4 8 12.8 14.6 12.8 23.6C12.8 29.2 15.4 34 19.6 37L23.4 34.4C23.8 26.4 30 18 41.2 14.8Z';
  const mass = [
    '',
    slick,
    'M41.2 14.8C38.2 10.4 33.4 8 28 8C19.2 8 12.4 14.8 12.4 23.8L12.4 40Q12.4 44 16.4 44L27.4 44L29.2 24C31.6 19.6 35.6 16.6 41.2 14.8Z',
    slick + 'M9.4 31.6a5 5 0 1 1 10 0a5 5 0 1 1 -10 0Z',
    'M42.4 16.4L40.8 9Q40.4 6.8 38 6.8L22 6.8Q13.2 7.6 12.8 18L12.8 25C12.8 28 14 30.5 15.4 32.4L18 30C20.5 23 30 17 42.4 16.4Z',
  ][cv];
  o += mass ? P(mass, hair) : G(u + 'k', P(slick, mix(T.c, T.t4, 0.6)));
  const g = `url(#${u}v)`,
    line = (a, b, x = 31.5) => S(d`M${xf - 1.4} ${ey + a}L${x} ${ey + b}`, `url(#${u}w)`, 1.1);
  if (v === 0)
    o +=
      P(
        d`M${xf} ${ey - 3.3}L30 ${ey - 1.1}Q28.8 ${ey} 30 ${ey + 1.1}L${xf} ${ey + 3.3}Z`,
        g,
        ` stroke="${g}" stroke-linejoin="round"`,
      ) + line(-1.7, -0.4);
  else if (v === 1)
    o +=
      P(
        d`M${xf - 1} ${ey - 2.2}H31.2a2.2 2.2 0 0 0 0 4.4H${xf - 1}a1 1 0 0 0 1 -1V${ey - 1.2}a1 1 0 0 0 -1 -1Z`,
        g,
      ) + line(-0.8, -0.8);
  else if (v === 2)
    o +=
      P(
        d`M${xf} ${ey - 3.4}L29.6 ${ey - 2.4}Q28.6 ${ey - 1.5} 29.6 ${ey - 0.6}C36 ${ey - 0.2} 38.5 ${ey + 4.2} ${xf - 2.6} ${ey + 4.2}Q${xf} ${ey + 4.2} ${xf} ${ey + 2}Z`,
        g,
        ` stroke="${g}" stroke-linejoin="round"`,
      ) + line(-2, -1.4);
  else
    o +=
      P(
        d`M${xf} ${ey - 0.8}L28.4 ${ey - 4.6}Q27 ${ey - 3.2} 27.8 ${ey - 1.6}L${xf} ${ey + 3.2}Z`,
        g,
        ` stroke="${g}" stroke-linejoin="round"`,
      ) + line(0.4, -2.4);
  return [defs, flip ? `<g transform="matrix(-1 0 0 1 64 0)">${o}</g>` : o];
}

// Front view in shadow: one raking strip of light reveals the crown and the face it crosses.
function noir(k, T, R, u) {
  const dir = side(k),
    cv = k % 5,
    v = k % 4,
    ty = 14.4,
    by = 42.4,
    w = 10.9 + (R() - 0.5) * 0.6,
    ey = 27;
  const face = egg(CX, ty, by, w, 0.5, 1);
  const cr = crown(['bob', 'long', 'crop', 'round', 'drape'][cv], CX, ty, by, w, dir),
    behind = cv === 1 || cv === 4;
  const s = dir * [3.2, -3.2, 0, 5.4][v],
    h = [2.9, 2.9, 2.5, 2.5][v]; // strip: rise towards +x, half thickness
  const strip = poly([
    [-2, ey + s - h],
    [66, ey - s - h],
    [66, ey - s + h],
    [-2, ey + s + h],
  ]);
  const xa = CX + dir * (w + 5),
    xb = CX - dir * (w + 5);
  const defs =
    lin(u + 'h', mix(T.c, T.t4, 0.2), T.t5) +
    lin(u + 'p', T.t5, T.t6) +
    span(u + 'j', 5, 59, stop('#fff', 0, 0) + stop('#fff', 0.5, 0.2) + stop('#fff', 1, 0)) +
    `<path id="${u}m" d="${cr.mass}"/><path id="${u}a" d="${face}"/>` +
    clip(u + 'q', EVERYTHING + cr.fringe, 1) +
    clip(u + 'z', strip) +
    span(u + 'l', xa, xb, stop(T.t1) + stop(T.c, 0.6) + stop(T.t4, 1)) +
    span(u + 'e', xa, xb, stop(T.lux) + stop(T.t2, 0.5) + stop(T.t5, 1));
  const use = (id, fill) => `<use href="#${u}${id}" fill="${fill}"/>`;
  let o = behind ? use('m', `url(#${u}h)`) : '';
  o += P(bust(k % 3, 48.6, 28), T.t4) + P(bust(k % 3, 50.6, 28), T.t5);
  if (!behind) o += use('m', `url(#${u}h)`);
  o += P(neck(5.2, by - 8, 49.4), T.t6) + G(u + 'q', use('a', `url(#${u}p)`));
  o += G(
    u + 'z',
    `<rect width="64" height="64" fill="url(#${u}j)"/>` +
      use('m', `url(#${u}l)`) +
      G(u + 'q', use('a', `url(#${u}e)`)),
  );
  return [defs, o];
}

// Back-lit: a dark figure against a luminous plane, edged with rim light, a slit of light for a visor.
function eclipse(k, T, R, u) {
  const dir = side(k),
    bv = k % 5;
  const [w0, ty0, by0, jaw, q] = HEADS[Math.floor(R() * HEADS.length)];
  const w = w0 - 0.6,
    ty = ty0 + 1,
    by = by0,
    ey = ty + (by - ty) * 0.5;
  const head = egg(CX, ty, by, w, jaw, q);
  const cr = crown(['bare', 'bob', 'high', 'round'][k % 4], CX, ty, by, w, dir);
  const g = `url(#${u}g)`,
    e = ` stroke="url(#${u}e)" stroke-width=".9"`;
  const defs =
    `<radialGradient id="${u}g" cx=".5" cy=".4" r=".6">${stop(T.t1)}${stop(T.c, 0.6)}${stop(T.t4, 1)}</radialGradient>` +
    lin(u + 'h', T.t6, T.ink) +
    `<linearGradient id="${u}e" x2="0" y2="1">${stop(T.lux)}${stop(T.lux, 0.5, 0)}</linearGradient>` +
    span(
      u + 'w',
      dir < 0 ? CX - w : CX + w,
      dir < 0 ? CX + w : CX - w,
      stop(T.lux) + stop(T.lux, 1, 0.1),
    );
  let o = [
    `<circle cx="32" cy="25" r="20" fill="${g}"/>`,
    P('M14.5 58V26a17.5 17.5 0 0 1 35 0V58Z', g),
    `<circle cx="32" cy="37" r="23.5" fill="${g}"/>`,
    `<circle cx="${r1(32 + dir * 8)}" cy="23" r="17" fill="${g}"/>`,
    `<rect x="13" y="8" width="38" height="52" rx="10" fill="${g}"/>`,
  ][bv];
  o += P(bust(k % 3, 48.4, 28), T.t6, e) + P(neck(5.6, by - 8, 49.4), T.ink);
  if (cr.mass) o += P(cr.mass, `url(#${u}h)`, e);
  o += P(head, `url(#${u}h)`, cr.mass ? '' : e);
  o += S(d`M${CX - w + 2.6} ${ey}H${CX + w - 2.6}`, `url(#${u}w)`, 1.7);
  return [defs, o];
}

// One half lit, one half lost to shadow; the visor inverts across the edge of the light.
function halflight(k, T, R, u) {
  const dir = side(k),
    tv = k % 5; // dir: side that is lit
  const [w0, ty, by, jaw, q] = HEADS[Math.floor(R() * HEADS.length)];
  const w = w0 + (R() - 0.5) * 0.6,
    ey = ty + (by - ty) * 0.5,
    sy = 48.2,
    hw = 28,
    nw = 5.8,
    sv = k % 3,
    v = k % 4;
  const [ta, tb] = [
      [0, 0],
      [5, -5],
      [-5, 5],
      [3, 3],
      [-3, -3],
    ][tv],
    xt = 32 + ta,
    xb = 32 + tb,
    xe = xt + ((xb - xt) * ey) / 64;
  const cr = crown(['bare', 'crop', 'bob', 'high'][k % 4], CX, ty, by, w, dir);
  const Lp = poly([
      [-1, -1],
      [xt, -1],
      [xb, 65],
      [-1, 65],
    ]),
    Rp = poly([
      [xt, -1],
      [65, -1],
      [65, 65],
      [xb, 65],
    ]);
  const litP = dir < 0 ? Lp : Rp,
    darkP = dir < 0 ? Rp : Lp,
    x0 = CX - w - 1,
    x1 = CX + w + 1,
    far = dir < 0 ? CX + w : CX - w,
    yt = ey - (v === 1 ? 2.1 : 3.3);
  const use = (id, fill) => `<use href="#${u}${id}"${fill ? ` fill="${fill}"` : ''}/>`,
    nk = neck(nw, by - 8, sy + 1);
  const defs =
    lin(u + 'h', T.t2, T.c, dir < 0 ? 0.1 : 0.9, 0, dir < 0 ? 0.8 : 0.2, 1) +
    lin(u + 's', T.t4, T.t5) +
    `<path id="${u}a" d="${egg(CX, ty, by, w, jaw, q)}"/><path id="${u}o" d="${bust(sv, sy, hw)}"/>` +
    (cr.mass ? `<path id="${u}m" d="${cr.mass}"/>` : '') +
    clip(u + 'x', litP) +
    clip(u + 'y', darkP) +
    (cr.fringe ? clip(u + 'q', EVERYTHING + cr.fringe, 1) : '') +
    `<radialGradient id="${u}g" gradientUnits="userSpaceOnUse" cx="32" cy="29" r="31">${stop(T.t5, 0, 0.9)}${stop(T.t6, 1, 0)}</radialGradient>` +
    span(u + 'w', xe, far, stop(T.lux) + stop(T.lux, 1, 0.1)) +
    span(u + 'v', dir < 0 ? x0 : x1, xe, stop(mix(T.ink, T.c, 0.5)) + stop(T.ink, 0.8));
  const dark =
    `<g fill="${T.ink}">` +
    use('o') +
    P(nk, T.ink) +
    (cr.mass ? use('m') : '') +
    use('a') +
    '</g>' +
    S(d`M${xe - dir * 2} ${yt + 1.5}H${far + dir * 2}`, `url(#${u}w)`, 1.4, '');
  let lit =
    use('o', T.c) +
    P(bust(sv, sy + 2.2, hw), `url(#${u}s)`) +
    P(nk, T.t5) +
    P(neck(nw, by - 8, by + 1.2), T.t6);
  if (cr.mass) lit += use('m', T.t5) + use('a', T.t5);
  lit +=
    (cr.fringe ? G(u + 'q', use('a', `url(#${u}h)`)) : use('a', `url(#${u}h)`)) +
    P(lens(v, x0, x1, yt), `url(#${u}v)`);
  return [defs, P(darkP, `url(#${u}g)`) + G(u + 'y', dark) + G(u + 'x', lit)];
}

// The same bust cut into strata that thin out; the stratum at eye level carries the light.
function strata(k, T, R, u) {
  const dir = side(k),
    pv = k % 5,
    v = k % 4;
  const [w0, ty, by, jaw, q] = HEADS[Math.floor(R() * HEADS.length)];
  const w = w0,
    ey = ty + (by - ty) * 0.5;
  const cr = crown(['bare', 'crop', 'high'][k % 3], CX, ty, by, w, dir);
  const fig =
    bust(Math.floor(R() * 3), 48.2, 28) +
    neck(5.8, by - 8, 49.2) +
    cr.mass +
    egg(CX, ty, by, w, jaw, q);
  // [bar, gap] for the i-th stratum away from eye level: steady, or thinning out
  const steady = (b, g) => () => [b, g],
    thin = (b, f, g) => (i) => [Math.max(0.9, b * f ** i), 1.1 + g * i];
  const [hl, up, down] = [
    [5, steady(5, 1), thin(4.6, 0.78, 0.3)],
    [4.4, steady(4.4, 1.2), steady(4.4, 1.2)],
    [5, thin(4.2, 0.7, 0.35), steady(5, 1)],
    [2.6, steady(2.4, 1), steady(2.4, 1)],
    [4.6, thin(4, 0.7, 0.35), thin(4.4, 0.8, 0.3)],
  ][pv];
  const above = [],
    below = [];
  for (let y = ey + hl / 2, i = 0; y < 64; i++) {
    const [b, g] = down(i);
    below.push([y + g, b]);
    y += g + b;
  }
  for (let y = ey - hl / 2, i = 0; y > 6; i++) {
    const [b, g] = up(i);
    above.push([y - g - b, b]);
    y -= g + b;
  }
  const slip = null,
    dx = r1((v === 3 ? -dir : dir) * 2.6);
  const rect = ([y, h]) => `M0 ${r1(y)}h64v${r1(h)}H0z`;
  const defs =
    `<path id="${u}i" d="${fig}"/><linearGradient id="${u}h" gradientUnits="userSpaceOnUse" x1="0" y1="8" x2="0" y2="64">${stop(T.t2)}${stop(T.c, 0.4)}${stop(T.t5, 1)}</linearGradient>` +
    clip(u + 'c', [...above, ...below].map(rect).join('')) +
    clip(u + 'e', rect([ey - hl / 2, hl])) +
    (slip ? clip(u + 's', rect(slip)) : '');
  let o = `<use href="#${u}i" fill="${T.t6}"/><use href="#${u}i" fill="url(#${u}h)" clip-path="url(#${u}c)"/>`;
  if (slip) o += G(u + 's', `<use href="#${u}i" x="${-dx}" fill="url(#${u}h)"/>`);
  o += G(u + 'e', `<use href="#${u}i"${v % 2 ? ` x="${dx}"` : ''} fill="${T.lux}"/>`);
  return [defs, o];
}

const DRAW = { visor, profile, noir, eclipse, halflight, strata };

export function renderAvatar({ style, color, seed } = {}) {
  const si = Math.max(
    0,
    STYLES.findIndex((s) => s.id === style),
  );
  const ci = COLOR_NAMES.indexOf(color) < 0 ? COLOR_NAMES.length - 1 : COLOR_NAMES.indexOf(color);
  let k = Math.floor(Math.abs(Number(seed)));
  if (!Number.isFinite(k)) k = 0;
  const T = tones(PALETTE[COLOR_NAMES[ci]]);
  const R = mulberry(
    (Math.imul((k % 4294967296) ^ Math.floor(k / 4294967296), 0x9e3779b1) + si * 7919) | 0,
  );
  const u = 'p' + si + ci.toString(36) + k.toString(36);
  const [defs, body] = DRAW[STYLES[si].id](k, T, R, u);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>` +
    `<radialGradient id="${u}b" cx=".5" cy=".3" r=".8">${stop(T.bg1)}${stop(T.bg0, 1)}</radialGradient>` +
    `<linearGradient id="${u}f" x2="0" y2="1">${stop(T.bg0, 0, 0)}${stop(T.bg0, 1, 0.9)}</linearGradient>` +
    `<linearGradient id="${u}r" x2="0" y2="1">${stop('#fff', 0, 0.3)}${stop('#fff', 0.5, 0)}${stop(T.c, 1, 0.2)}</linearGradient>` +
    defs +
    `</defs><rect width="64" height="64" fill="url(#${u}b)"/>` +
    body +
    `<rect y="46" width="64" height="18" fill="url(#${u}f)"/>` +
    `<circle cx="32" cy="32" r="31.5" fill="none" stroke="url(#${u}r)"/></svg>`;
  return svg.replace(/([^\d.#])0\.(\d)/g, '$1.$2'); // drop leading zeros: smaller, same picture
}
