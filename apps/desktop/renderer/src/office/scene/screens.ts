import type { Look } from '../look';

/** What a screen shows. The numbers are used by the shader below. */
const MODES = {
  off: 0,
  code: 1,
  tool: 2,
  think: 3,
  talk: 4,
  wait: 5,
  error: 6,
  done: 7,
  pause: 8,
  lost: 9,
};
const SCREENS: Record<Look, keyof typeof MODES> = {
  absent: 'off',
  starting: 'think',
  working: 'code',
  tool: 'tool',
  thinking: 'think',
  talking: 'talk',
  waiting: 'wait',
  resting: 'off',
  blocked: 'pause',
  failed: 'error',
  done: 'done',
  stopped: 'off',
  quiet: 'lost',
  unknown: 'off',
};
export const screenMode = (look: Look) => MODES[SCREENS[look]];

export const vertexShader = /* glsl */ `
attribute vec3 tone;
attribute float mode;
attribute float seed;
varying vec2 vUv;
varying vec3 vTone;
varying float vMode;
varying float vSeed;
void main() {
  vUv = uv;
  vTone = tone;
  vMode = mode;
  vSeed = seed;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;

/** Lines of made-up length stand for text, because a project may not keep the real one. */
export const fragmentShader = /* glsl */ `
uniform float time;
uniform vec3 glass;
uniform float strength;
varying vec2 vUv;
varying vec3 vTone;
varying float vMode;
varying float vSeed;

float hash(float n) { return fract(sin(n * 91.345 + 13.7) * 47453.5453); }
float box(vec2 p, vec2 centre, vec2 size) {
  vec2 d = abs(p - centre) - size;
  return 1.0 - smoothstep(0.0, 0.012, max(d.x, d.y));
}
float stroke(vec2 p, vec2 a, vec2 b, float width) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float d = length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
  return 1.0 - smoothstep(width, width + 0.015, d);
}
float lines(vec2 p, float rows, float moved) {
  float y = p.y * rows - moved;
  float row = floor(y);
  float inRow = fract(y);
  float start = 0.08 + floor(hash(row + vSeed * 57.0) * 3.0) * 0.09;
  float end = start + 0.18 + hash(row * 1.7 + vSeed * 31.0) * 0.55;
  float gap = step(0.16, hash(row * 3.1 + vSeed));
  return gap * step(start, p.x) * step(p.x, min(end, 0.92)) * step(0.3, inRow) * step(inRow, 0.68);
}

void main() {
  vec2 p = vUv;
  vec2 q = vec2((p.x - 0.5) * 2.0, p.y - 0.5);
  vec3 colour = glass;
  float light = 0.0;
  float inside = step(0.04, p.y) * step(p.y, 0.96);
  bool on = vMode > 0.5;
  if (vMode > 0.5 && vMode < 1.5) {
    light = lines(p, 9.0, -time * 1.6 - vSeed * 40.0) * inside * (0.55 + 0.45 * hash(floor(p.x * 9.0)));
  } else if (vMode < 2.5 && on) {
    float phase = fract(time * 0.45 + vSeed);
    light = lines(vec2(p.x, p.y * 0.55), 9.0, vSeed * 40.0) * step(0.44, p.y) * step(p.y, 0.92) * 0.7;
    light = max(light, box(p, vec2(0.5, 0.26), vec2(0.42, 0.055)) * 0.25);
    float at = 0.08 + phase * 0.84;
    light = max(light, box(p, vec2(at, 0.26), vec2(0.12, 0.055)) * step(0.08, p.x) * step(p.x, 0.92));
  } else if (vMode < 3.5 && on) {
    for (int i = 0; i < 3; i++) {
      float n = float(i);
      float size = 0.055 + 0.03 * sin(time * 3.2 - n * 0.9);
      light = max(light, 1.0 - smoothstep(size, size + 0.02, length(q - vec2((n - 1.0) * 0.34, 0.0))));
    }
  } else if (vMode < 4.5 && on) {
    light = max(box(p, vec2(0.36, 0.72), vec2(0.27, 0.1)), box(p, vec2(0.62, 0.3), vec2(0.29, 0.1)) * 0.55);
  } else if (vMode < 5.5 && on) {
    float d = length(q);
    light = (1.0 - smoothstep(0.02, 0.04, abs(d - 0.27))) * 0.8;
    light = max(light, stroke(q, vec2(0.0), vec2(0.0, 0.17), 0.018));
    light = max(light, stroke(q, vec2(0.0), vec2(0.13, -0.05), 0.018));
  } else if (vMode < 6.5 && on) {
    colour = mix(colour, vTone, 0.24 + 0.1 * sin(time * 3.0));
    light = max(stroke(q, vec2(-0.2, -0.2), vec2(0.2, 0.2), 0.035), stroke(q, vec2(-0.2, 0.2), vec2(0.2, -0.2), 0.035));
  } else if (vMode < 7.5 && on) {
    light = max(stroke(q, vec2(-0.24, 0.0), vec2(-0.06, -0.18), 0.035), stroke(q, vec2(-0.06, -0.18), vec2(0.28, 0.2), 0.035));
  } else if (vMode > 8.5) {
    // Two halves of a line that no longer meet.
    light = max(stroke(q, vec2(-0.5, 0.0), vec2(-0.16, 0.0), 0.022), stroke(q, vec2(0.16, 0.0), vec2(0.5, 0.0), 0.022));
    light = max(light, max(stroke(q, vec2(-0.12, -0.14), vec2(-0.12, 0.14), 0.022), stroke(q, vec2(0.12, -0.14), vec2(0.12, 0.14), 0.022)));
  } else if (on) {
    light = max(box(q, vec2(-0.12, 0.0), vec2(0.05, 0.2)), box(q, vec2(0.12, 0.0), vec2(0.05, 0.2)));
  }
  float edge = 1.0 - step(0.012, p.x) * step(p.x, 0.988) * step(0.024, p.y) * step(p.y, 0.976);
  colour = mix(colour, vTone, on ? 0.07 : 0.0);
  colour = mix(colour, vTone * strength, light);
  colour = mix(colour, on ? vTone : mix(glass, vec3(0.5), 0.35), edge * (on ? 0.75 : 0.5));
  float alpha = on ? 0.86 : 0.62;
  gl_FragColor = vec4(colour, max(alpha, max(light, edge * 0.9)));
  #include <colorspace_fragment>
}`;
