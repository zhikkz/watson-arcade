export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeOut = (t) => {
  t = clamp(t, 0, 1);
  return 1 - (1 - t) * (1 - t) * (1 - t);
};
export const easeIn = (t) => {
  t = clamp(t, 0, 1);
  return t * t * t;
};
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}
export function angDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
export const damp = (a, b, r, dt) => b + (a - b) * Math.exp(-r * dt);
export const BRUSH = '"Ma Shan Zheng","STKaiti","KaiTi","Kaiti SC","楷体",serif';
export const SERIF = '"Noto Serif SC","Songti SC","SimSun","STSong",serif';
