// Missionglass built-in avatars, direction "Glass".
// A pure ES module: no imports, no DOM, no network. Everything is derived from (style, color, seed).

export const TITLE = 'Glass';
export const DIRECTION =
  'Every agent is a small lit glass sphere, cut from the same dark glass as the orbs of the product: a navy body, the agent colour glowing up from the lower rim, a soft highlight from above and a fine edge of light. Inside floats one bold monoline symbol that shines in the agent colour. Each style is a symbol family built from one primitive (rings, polygons, bars, rays, nodes, curves, traces); the seed picks the symbol and turns it. In lists of 30 px and smaller the symbol grows and the hairline lights drop away.';
export const STYLES = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'prism', label: 'Prism' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'spark', label: 'Spark' },
  { id: 'link', label: 'Link' },
  { id: 'loop', label: 'Loop' },
  { id: 'circuit', label: 'Circuit' },
];

const HEX = {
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

/* ---------- numbers, points, colour ---------- */

const W = 4.6; // stroke width of every symbol
const D = Math.PI / 180;
const O = [32, 32];
/** One decimal, no "-0", no leading zero. */
const n = (v) => {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? '0' : String(r).replace(/^(-?)0\./, '$1.');
};
const xy = (p) => `${n(p[0])} ${n(p[1])}`;
/** Polar point: angle in degrees, 0 = up, clockwise. */
const P = (a, r, c = O) => [c[0] + r * Math.sin(a * D), c[1] - r * Math.cos(a * D)];
/** Rotate a point about the centre of the canvas. */
const R = (p, a) => {
  const c = Math.cos(a * D),
    s = Math.sin(a * D),
    x = p[0] - 32,
    y = p[1] - 32;
  return [32 + x * c - y * s, 32 + x * s + y * c];
};
const seg = (a, b) => `M${xy(a)}L${xy(b)}`;
const poly = (pts, closed = true) => 'M' + pts.map(xy).join('L') + (closed ? 'Z' : '');
const arc = (r, a0, a1, c = O) =>
  `M${xy(P(a0, r, c))}A${n(r)} ${n(r)} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${xy(P(a1, r, c))}`;
const ring = (r, c = O) =>
  `M${xy([c[0] - r, c[1]])}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
const ellipse = (rx, ry, f) => {
  const a = [32 - rx * Math.cos(f * D), 32 - rx * Math.sin(f * D)],
    b = [64 - a[0], 64 - a[1]];
  return `M${xy(a)}A${n(rx)} ${n(ry)} ${n(f)} 1 0 ${xy(b)}A${n(rx)} ${n(ry)} ${n(f)} 1 0 ${xy(a)}Z`;
};
const ngon = (k, r, rot = 0, c = O) =>
  Array.from({ length: k }, (_, i) => P(rot + (i * 360) / k, r, c));
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const toward = (a, b, d) => {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [a[0] + ((b[0] - a[0]) / len) * d, a[1] + ((b[1] - a[1]) / len) * d];
};
/** Open polyline with rounded corners. */
const rounded = (pts, rad = 3.6) => {
  let d = 'M' + xy(pts[0]);
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1],
      b = pts[i],
      c = pts[i + 1];
    const r = Math.min(
      rad,
      Math.hypot(a[0] - b[0], a[1] - b[1]) / 2,
      Math.hypot(c[0] - b[0], c[1] - b[1]) / 2,
    );
    d += 'L' + xy(toward(b, a, r)) + 'Q' + xy(b) + ' ' + xy(toward(b, c, r));
  }
  return d + 'L' + xy(pts[pts.length - 1]);
};
/** Closed smooth curve: a uniform quadratic B-spline through the given control polygon. */
const smooth = (pts) => {
  const m = pts.length;
  let d = 'M' + xy(mid(pts[0], pts[1]));
  for (let i = 1; i <= m; i++)
    d += 'Q' + xy(pts[i % m]) + ' ' + xy(mid(pts[i % m], pts[(i + 1) % m]));
  return d + 'Z';
};
/** Sample z(t) = e^(it) + a·e^(i·w·t), scale its largest radius to `size`, turn it and centre it. */
const trochoid = (w, a, size, turn = 0, c = O, m = 30) =>
  Array.from({ length: m }, (_, i) => {
    const t = (i / m) * 2 * Math.PI,
      k = size / (1 + Math.abs(a));
    const q = R(
      [32 + k * (Math.sin(t) + a * Math.sin(w * t)), 32 - k * (Math.cos(t) + a * Math.cos(w * t))],
      turn,
    );
    return [q[0] + c[0] - 32, q[1] + c[1] - 32];
  });
/** A run of sine half waves starting at (x, y) and going right, as cubic curves passed through `t`. */
const wave = (x, y, half, amp, count, t) => {
  let d = 'M' + xy(t([x, y]));
  for (let i = 0; i < count; i++) {
    const h = (i % 2 ? 1 : -1) * amp * 1.333,
      x0 = x + i * half;
    d += `C${xy(t([x0 + half * 0.364, y + h]))} ${xy(t([x0 + half * 0.636, y + h]))} ${xy(t([x0 + half, y]))}`;
  }
  return d;
};

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => {
  const x = rgb(a),
    y = rgb(b);
  return (
    '#' +
    x
      .map((v, i) =>
        Math.round(v + (y[i] - v) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
};

/* ---------- symbol families ----------
   (variant, turn) -> { p: bright strokes, q: quiet strokes, o: their opacity, d: [x, y, r] dots }
   Every family avoids marks that read as a face, a letter, a digit or a control of the app. */

function orbit(v, k) {
  const q = 45 + 90 * (k % 4);
  switch (v) {
    case 0:
      return { p: ring(14), d: [[32, 32, 4.6]] };
    case 1:
      return { p: arc(14.5, q + 44, q + 316), d: [[...P(q, 14.5), 4.2]] };
    case 2:
      return { p: arc(15.2, q + 55, q + 305) + arc(7.2, q + 235, q + 485) };
    case 3: {
      const c = P(q + 180, 2.4);
      return { p: ring(8.2, c) + arc(16, q - 46, q + 46, c) };
    }
    case 4:
      return { p: ring(15.2) + ring(7.2) };
    case 5: {
      const t = 90 * (k % 2);
      return { p: arc(14.5, t + 26, t + 154) + arc(14.5, t + 206, t + 334), d: [[32, 32, 4.6]] };
    }
    case 6: {
      const t = 60 * (k % 2);
      return {
        p: [0, 120, 240].map((j) => arc(14.5, t + j - 40, t + j + 40)).join(''),
        d: [[32, 32, 4.2]],
      };
    }
    case 7:
      return {
        p: [90, 270].map((j) => arc(8.8, j - 40, j + 40) + arc(15.6, j - 38, j + 38)).join(''),
        d: [[32, 32, 4]],
      };
    case 8: {
      const t = [45, 135, 0, 90][k % 4];
      return {
        p: ring(8.2),
        d: [
          [...P(t, 16.2), 3.6],
          [...P(t + 180, 16.2), 3.6],
        ],
      };
    }
    case 9:
      return { p: arc(15.2, q + 60, q + 300) + ring(6.4) };
    case 10: {
      const t = 45 * (k % 2);
      return {
        p: [0, 90, 180, 270].map((j) => arc(15, t + j - 25, t + j + 25)).join('') + ring(6.4),
      };
    }
    default: {
      const a = R([27.6, 35.6], 90 * (k % 4)),
        b = R([44.6, 19.8], 90 * (k % 4));
      return { p: ring(10.2, a) + ring(4.9, b) };
    }
  }
}

function prism(v, k) {
  const f = k % 2,
    fy = (p) => (f ? [p[0], 64 - p[1]] : p);
  switch (v) {
    case 0: {
      const a = [32, 16.8];
      return { p: poly([a, [48, 44.5], [16, 44.5]].map(fy)), q: seg(fy(a), fy([38, 44.5])) };
    }
    case 1:
      return { p: poly(ngon(4, 16.5)), q: f ? 'M32 15.5Q40 32 32 48.5' : 'M15.5 32Q32 40 48.5 32' };
    case 2:
      return {
        p: poly(ngon(6, 16)),
        q: [0, 120, 240].map((j) => seg(O, P((f ? 0 : 60) + j, 16))).join(''),
      };
    case 3: {
      const c = [32, f ? 31 : 33];
      return { p: poly(ngon(5, 16, f ? 180 : 0, c)), d: [[c[0], c[1], 4.2]] };
    }
    case 4: {
      const t = (p) => (f ? [p[1], p[0]] : p);
      return {
        p:
          poly(
            [
              [20, 27.5],
              [32, 15.5],
              [44, 27.5],
            ].map(t),
            false,
          ) +
          poly(
            [
              [20, 36.5],
              [32, 48.5],
              [44, 36.5],
            ].map(t),
            false,
          ),
        d: [[32, 32, 3.8]],
      };
    }
    case 5:
      return {
        p: poly(
          [
            [32, 14],
            [43, 27.5],
            [32, 50],
            [21, 27.5],
          ].map(fy),
        ),
        q: poly(
          [
            [21, 27.5],
            [32, 33],
            [43, 27.5],
          ].map(fy),
          false,
        ),
      };
    case 6:
      return { p: poly(ngon(6, 16, 30)), d: [[32, 32, 4.4]] };
    case 7: {
      const c = f
        ? [
            [32, 26.8],
            [32, 37.2],
          ]
        : [
            [26.8, 32],
            [37.2, 32],
          ];
      return { p: poly(ngon(4, 11.4, 0, c[0])), q: poly(ngon(4, 11.4, 0, c[1])) };
    }
    case 8: {
      const h = ngon(6, 16),
        j = k % 6;
      return {
        p: poly(
          Array.from({ length: 6 }, (_, i) => h[(j + 1 + i) % 6]),
          false,
        ),
        d: [[...mid(h[j], h[(j + 1) % 6]), 4.1]],
      };
    }
    default:
      return { p: poly(ngon(4, 17.4, 45)), d: [[32, 32, 4.4]] };
  }
}

const BARS = [
  [12, 30, 20, 8],
  [10, 20, 30, 20, 10],
  [14, 30, 14],
  [28, 12, 22, 8],
  [30, 16, 5, 16, 30],
  [10, 26, 26, 10],
  [7, 14, 22, 30],
  [22, 8, 22, 8, 22],
  [18, 30, 8],
  [6, 24, 30, 14],
  [14, 26, 6, 26, 14],
  [30, 8, 20, 12],
];
function pulse(v, k) {
  const src = BARS[v],
    m = src.length,
    hs = src.map((_, i) => src[(i + k) % m]);
  const gap = m === 3 ? 10.5 : m === 4 ? 8.6 : 7,
    x0 = 32 - (gap * (m - 1)) / 2;
  return { p: hs.map((h, i) => `M${n(x0 + i * gap)} ${n(32 - h / 2)}v${n(h)}`).join('') };
}

function spark(v, k) {
  const f = k % 2;
  const lines = (m, r, rot) =>
    Array.from({ length: m }, (_, i) =>
      seg(P(rot + (i * 180) / m, r), P(rot + (i * 180) / m + 180, r)),
    ).join('');
  const rays = (m, r0, r1, rot) =>
    Array.from({ length: m }, (_, i) =>
      seg(P(rot + (i * 360) / m, r0), P(rot + (i * 360) / m, r1)),
    ).join('');
  const dots = (m, r, rot, size) =>
    Array.from({ length: m }, (_, i) => [...P(rot + (i * 360) / m, r), size]);
  /** Four point star with hollow sides; `waist` is how far the sides stay from the centre. */
  const twinkle = (waist) => {
    let d = 'M32 15';
    for (let i = 0; i < 4; i++)
      d += 'Q' + xy(P(45 + 90 * i, waist)) + ' ' + xy(P(90 * (i + 1), 17));
    return d + 'Z';
  };
  switch (v) {
    case 0:
      return { p: lines(3, 16, f ? 30 : 0) };
    case 1: {
      const t = f ? 45 : 0;
      return { p: lines(2, 16, t), d: dots(4, 11.8, t + 45, 3) };
    }
    case 2: {
      const t = f ? 45 : 0;
      return { p: lines(2, 16.3, t) + lines(2, 9, t + 45) };
    }
    case 3:
      return { p: twinkle(f ? 7 : 4.4) };
    case 4:
      return { p: rays(4, 8.4, 16.4, f ? 0 : 45), d: [[32, 32, 4]] };
    case 5:
      return { p: lines(4, 15.6, f ? 22.5 : 0) };
    case 6: {
      const t = f ? 45 : 0;
      return { p: rays(4, 7.6, 16.4, t) + rays(4, 7.6, 11, t + 45), d: [[32, 32, 3.6]] };
    }
    default:
      return { p: twinkle(f ? 7.4 : 5.4), d: [[32, 32, f ? 3.6 : 3]] };
  }
}

function link(v, k) {
  const turn = (angles) => angles[k % angles.length];
  const build = (nodes, chains, a) => {
    const t = nodes.map((p) => [...R(p, a), p[2]]);
    return {
      o: 0.8,
      q: chains
        .map((ch) =>
          poly(
            ch.map((i) => t[i]),
            false,
          ),
        )
        .join(''),
      d: t.filter((p) => p[2]),
    };
  };
  switch (v) {
    case 0:
      return build(
        [
          [22.5, 41.5, 6.4],
          [43.5, 20.5, 4.2],
        ],
        [[0, 1]],
        turn([0, 90, 180, 270]),
      );
    case 1:
      return build(
        ngon(3, 15, 0, [32, 34.4]).map((p) => [...p, 4.6]),
        [[0, 1, 2, 0]],
        turn([0, 180]),
      );
    case 2:
      return build(
        [
          [16.5, 32, 4],
          [32, 32, 6.2],
          [47.5, 32, 4],
        ],
        [[0, 2]],
        turn([0, 45, 90, 135]),
      );
    case 3: {
      const c = [32, 33.5];
      return build(
        [[...c, 5.4], ...ngon(3, 15.8, 0, c).map((p) => [...p, 4])],
        [
          [0, 1],
          [0, 2],
          [0, 3],
        ],
        turn([0, 180]),
      );
    }
    case 4:
      return build(
        [
          [20.5, 20.5, 4.4],
          [20.5, 43.5, 4.4],
          [43.5, 43.5, 4.4],
          [43.5, 20.5, 4.4],
        ],
        [[0, 1, 2, 3]],
        turn([0, 90, 180, 270]),
      );
    case 5:
      return build(
        [
          [32, 18.5, 5.4],
          [19, 44, 4.2],
          [45, 44, 4.2],
        ],
        [[1, 0, 2]],
        turn([0, 180, 90, 270]),
      );
    case 6:
      return build(
        [
          [16.5, 40, 4.2],
          [27, 24, 4.2],
          [37, 40, 4.2],
          [47.5, 24, 4.2],
        ],
        [[0, 1, 2, 3]],
        turn([0, 180]),
      );
    case 7:
      return build(
        [[32, 32, 5.2], ...ngon(4, 16.2, 45).map((p) => [...p, 3.9])],
        [
          [1, 3],
          [2, 4],
        ],
        turn([0, 45]),
      );
    case 8:
      return build(
        ngon(4, 15.6).map((p) => [...p, 4.4]),
        [[0, 1, 2, 3, 0]],
        turn([0, 45]),
      );
    case 9:
      return build(
        [
          [32, 47.5, 4.8],
          [20.5, 18.5, 4.2],
          [43.5, 18.5, 4.2],
          [32, 33, 0],
        ],
        [
          [0, 3],
          [1, 3, 2],
        ],
        turn([0, 180, 90, 270]),
      );
    case 10:
      return build(
        ngon(5, 15.5, 0, [32, 33]).map((p) => [...p, 4.1]),
        [[0, 1, 2, 3, 4, 0]],
        turn([0, 180]),
      );
    default: {
      const a = turn([0, 90, 180, 270]),
        t = (p) => R(p, a);
      return {
        o: 0.8,
        q:
          seg(t([21.5, 18]), t([21.5, 46])) +
          `M${xy(t([43.5, 25]))}C${xy(t([43.5, 37]))} ${xy(t([21.5, 33]))} ${xy(t([21.5, 46]))}`,
        d: [
          [21.5, 18],
          [21.5, 46],
          [43.5, 25],
        ].map((p) => [...t(p), 4.5]),
      };
    }
  }
}

function loop(v, k) {
  const a3 = [0, 45, 135][k % 3],
    f = k % 2;
  /** Two circles joined by crossing tangents, centred on the canvas. */
  const lemniscate = (r1, r2, a) => {
    const dist = (r1 + r2) / Math.sin(48 * D),
      e1 = (dist * r1) / (r1 + r2),
      e2 = dist - e1;
    const t1 = Math.sqrt(e1 * e1 - r1 * r1),
      t2 = Math.sqrt(e2 * e2 - r2 * r2),
      c = Math.cos(48 * D),
      s = Math.sin(48 * D);
    const x = 32 + (e1 + r1 - e2 - r2) / 2,
      t = (u, w) => xy(R([x + u, 32 + w], a));
    return `M${t(t2 * c, -t2 * s)}A${n(r2)} ${n(r2)} 0 1 1 ${t(t2 * c, t2 * s)}L${t(-t1 * c, -t1 * s)}A${n(r1)} ${n(r1)} 0 1 0 ${t(-t1 * c, t1 * s)}Z`;
  };
  const flip = (p) => (f ? [64 - p[0], p[1]] : p);
  switch (v) {
    case 0:
      return { p: lemniscate(7, 7, [0, -24, 24][k % 3]) };
    case 1:
      return { p: smooth(trochoid(-2, 2, 17, f ? 60 : 0, [32, f ? 31 : 33])) };
    case 2: {
      const a = R([26.4, 32], a3),
        b = R([37.6, 32], a3);
      return { p: ring(10, a) + ring(10, b) };
    }
    case 3:
      return { p: wave(15.5, 32, 16.5, 10, 2, flip) };
    case 4: {
      const a = 45 * (k % 2);
      return { p: ellipse(16.5, 7.6, a + 45) + ellipse(16.5, 7.6, a - 45) };
    }
    case 5:
      return { p: wave(15.5, 25.8, 16.5, 5.6, 2, flip) + wave(15.5, 38.2, 16.5, 5.6, 2, flip) };
    case 6:
      return { p: lemniscate(8.6, 5.4, [-18, 18, 162, 198][k % 4]) };
    case 7:
      return {
        p: wave(15, 32, 11.3, 7.5, 3, flip) + wave(15, 32, 11.3, 7.5, 3, (p) => [p[0], 64 - p[1]]),
      };
    default:
      return { p: wave(15.5, 32, 11, 9, 3, flip) };
  }
}

function circuit(v, k) {
  const sym = (turns, flipped) => (p) => {
    let [i, j] = p;
    if (flipped) i = 2 - i;
    for (let q = 0; q < turns; q++) [i, j] = [2 - j, i];
    return [19.4 + 12.6 * i, 19.4 + 12.6 * j];
  };
  let g = sym(k % 4, (k >> 2) & 1);
  const path = (...chains) => chains.map((ch) => rounded(ch.map(g))).join('');
  const dot = (i, j, rad) => [...g([i, j]), rad];
  switch (v) {
    case 0:
      return {
        p: path(
          [
            [0, 1],
            [0, 0],
            [2, 0],
          ],
          [
            [2, 1],
            [2, 2],
            [0, 2],
          ],
        ),
        d: [dot(1, 1, 4.2)],
      };
    case 1:
      return {
        p: path([
          [0, 2],
          [0, 1],
          [1, 1],
          [1, 0],
          [2, 0],
        ]),
        d: [dot(2, 0, 4.4)],
      };
    case 2:
      return {
        p: path(
          [
            [0.6, 0],
            [0, 0],
            [0, 2],
            [0.6, 2],
          ],
          [
            [1.4, 0],
            [2, 0],
            [2, 2],
            [1.4, 2],
          ],
        ),
        d: [dot(1, 1, 4.4)],
      };
    case 3:
      return {
        p: path([
          [0, 0],
          [1, 0],
          [1, 2],
          [2, 2],
        ]),
        d: [dot(0, 0, 4.4), dot(2, 2, 4.4)],
      };
    case 4:
      g = sym(2 * (k % 2), (k >> 1) & 1);
      return {
        p: path([
          [0, 1.5],
          [0.58, 1.5],
          [0.58, 0.5],
          [1.42, 0.5],
          [1.42, 1.5],
          [2, 1.5],
        ]),
      };
    case 5:
      return {
        p: path(
          [
            [0, 0],
            [0, 2],
            [2, 2],
          ],
          [
            [1, 0],
            [1, 1],
            [2, 1],
          ],
        ),
        d: [dot(2, 0, 3.9)],
      };
    case 6:
      g = sym(2 * (k % 2), 0);
      return {
        p: path(
          [
            [2, 0],
            [1, 0],
            [1, 2],
            [2, 2],
          ],
          [
            [0, 1],
            [1, 1],
          ],
        ),
        d: [dot(0, 1, 4.4)],
      };
    case 7:
      return {
        p: path(
          [
            [0, 1],
            [0, 0],
            [1, 0],
          ],
          [
            [2, 1],
            [2, 2],
            [1, 2],
          ],
        ),
        d: [dot(2, 0, 4), dot(0, 2, 4)],
      };
    default:
      g = sym(2 * (k % 2), (k >> 1) & 1);
      return {
        p: path([
          [0, 0.35],
          [1.7, 0.35],
          [1.7, 1.65],
          [0, 1.65],
        ]),
        d: [dot(0, 0.35, 4.4)],
      };
  }
}

/** Each family with its number of symbols: seed % count picks the symbol, the rest of the seed turns it. */
const FAMILY = {
  orbit: [orbit, 12],
  prism: [prism, 10],
  pulse: [pulse, 12],
  spark: [spark, 8],
  link: [link, 12],
  loop: [loop, 9],
  circuit: [circuit, 9],
};

/* ---------- the glass sphere ---------- */

export function renderAvatar({ style, color, seed } = {}) {
  const c = HEX[color] || HEX.teal;
  const s = Number.isFinite(+seed) ? Math.abs(Math.floor(+seed)) : 0;
  const [make, count] = FAMILY[style] || FAMILY[STYLES[0].id];
  const sym = make(s % count, Math.floor(s / count));

  // Navy glass with a little of the hue in it; every light on it is the hue itself.
  const b2 = mix('#1e2735', c, 0.22),
    b1 = mix('#121824', c, 0.17),
    b0 = mix('#080b11', c, 0.1);
  const hot = mix(c, '#ffffff', 0.5),
    sheen = mix(c, '#ffffff', 0.62),
    top = mix(c, '#ffffff', 0.56);
  const dots = (sym.d || [])
    .filter((p) => p[2])
    .map(([x, y, r]) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}"/>`)
    .join('');
  const stop = (offset, colour, opacity) =>
    `<stop offset="${offset}%" stop-color="${colour}"${opacity === undefined ? '' : ` stop-opacity="${opacity}"`}/>`;
  const U = 'gradientUnits="userSpaceOnUse"';

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
    // Optical size: in a list (30 px and smaller) the symbol grows and the hairline lights go.
    '<style>@media(max-width:30px){.m{transform:translate(32px,32px) scale(1.2) translate(-32px,-32px)}.x{display:none}}</style><defs>' +
    `<radialGradient id="a" ${U} cx="32" cy="22" r="44">${stop(0, b2)}${stop(55, b1)}${stop(100, b0)}</radialGradient>` +
    `<radialGradient id="b" ${U} cx="32" cy="62" r="40">${stop(0, c, 0.9)}${stop(40, c, 0.4)}${stop(100, c, 0)}</radialGradient>` +
    `<radialGradient id="c" ${U} cx="28" cy="0" r="34">${stop(0, sheen, 0.6)}${stop(55, sheen, 0.1)}${stop(100, sheen, 0)}</radialGradient>` +
    `<linearGradient id="d" ${U} x1="6" y1="0" x2="58" y2="0">${stop(0, hot, 0)}${stop(50, hot, 1)}${stop(100, hot, 0)}</linearGradient>` +
    `<linearGradient id="e" ${U} x1="6.1" y1="19.4" x2="27" y2="3.6">${stop(0, '#fff', 0)}${stop(50, '#fff', 1)}${stop(100, '#fff', 0)}</linearGradient>` +
    `<linearGradient id="k" ${U} x1="0" y1="14" x2="0" y2="50">${stop(0, top)}${stop(100, c)}</linearGradient>` +
    '<filter id="f" filterUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><feGaussianBlur stdDeviation="2.4"/></filter>' +
    `<g id="s" stroke-width="${W}" stroke-linecap="round" stroke-linejoin="round">` +
    (sym.q ? `<path fill="none" opacity="${sym.o || 0.6}" d="${sym.q}"/>` : '') +
    (sym.p ? `<path fill="none" d="${sym.p}"/>` : '') +
    (dots ? `<g stroke="none">${dots}</g>` : '') +
    '</g></defs>' +
    '<rect width="64" height="64" fill="url(#a)"/><rect width="64" height="64" fill="url(#b)" opacity=".9"/>' +
    '<path class="x" d="M57.8 48.1A30.4 30.4 0 0 1 6.2 48.1" fill="none" stroke="url(#d)" stroke-width="1.4" opacity=".8"/>' +
    `<g class="m"><use href="#s" fill="${c}" stroke="${c}" opacity=".5" filter="url(#f)"/><use href="#s" fill="url(#k)" stroke="url(#k)"/></g>` +
    '<rect width="64" height="64" fill="url(#c)" opacity=".5"/>' +
    '<path class="x" d="M6.1 19.4A28.8 28.8 0 0 1 27 3.6" fill="none" stroke="url(#e)" stroke-width="1.5" stroke-linecap="round" opacity=".5"/>' +
    `<circle class="x" cx="32" cy="32" r="31.4" fill="none" stroke="${hot}" stroke-width="1.2" opacity=".2"/>` +
    '</svg>'
  );
}
