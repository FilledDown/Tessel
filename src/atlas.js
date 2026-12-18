import { LAYERS } from './blocks.js';
import { mulberry32 } from './noise.js';

// 16x16 textures painted in code, one array layer each. no image files to load.
export const TEX = 16;

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

const PAINT = {
  stone(px, rnd) { each(px, rnd, [128, 129, 134], 22, (x, y, r) => (r < 0.07 ? -30 : 0)); },
  dirt(px, rnd) { each(px, rnd, [134, 94, 62], 20, (x, y, r) => (r < 0.05 ? -26 : 0)); },
  grass_top(px, rnd) { each(px, rnd, [100, 166, 72], 26); },
  grass_side(px, rnd) {
    PAINT.dirt(px, rnd);
    for (let x = 0; x < TEX; x++) {
      const depth = 3 + (rnd() < 0.45 ? 1 : 0) + (rnd() < 0.15 ? 2 : 0);
      for (let y = 0; y < depth; y++) px(x, y, shade([100, 166, 72], (rnd() - 0.5) * 24));
    }
  },
  sand(px, rnd) { each(px, rnd, [221, 205, 142], 14, (x, y, r) => (r < 0.04 ? -22 : 0)); },
  water(px, rnd) {
    for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
      const streak = (x + y * 3) % 11 === 0 && rnd() < 0.6;
      px(x, y, streak ? [128, 176, 236, 190] : [...shade([46, 112, 204], (rnd() - 0.5) * 12), 168]);
    }
  },
  log_side(px, rnd) {
    for (let x = 0; x < TEX; x++) {
      const groove = x % 4 === 0 ? -20 : x % 4 === 2 ? 8 : 0;
      for (let y = 0; y < TEX; y++) px(x, y, shade([104, 74, 46], groove + (rnd() - 0.5) * 12));
    }
  },
  log_top(px, rnd) {
    for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5);
      const c = d > 6.6 ? [104, 74, 46] : Math.floor(d * 1.35) % 2 ? [176, 138, 86] : [154, 116, 68];
      px(x, y, shade(c, (rnd() - 0.5) * 10));
    }
  },
  leaves(px, rnd) {
    for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
      if (rnd() < 0.17) { px(x, y, [0, 0, 0, 0]); continue; }
      px(x, y, shade([58, 124, 50], (rnd() - 0.5) * 34));
    }
  },
  snow(px, rnd) { each(px, rnd, [238, 243, 248], 9); },
  snow_side(px, rnd) {
    PAINT.dirt(px, rnd);
    for (let x = 0; x < TEX; x++) {
      const depth = 3 + (rnd() < 0.5 ? 1 : 0);
      for (let y = 0; y < depth; y++) px(x, y, shade([238, 243, 248], (rnd() - 0.5) * 9));
    }
  },
  coal(px, rnd) {
    PAINT.stone(px, rnd);
    for (let k = 0; k < 6; k++) {
      const cx = 2 + Math.floor(rnd() * 12), cy = 2 + Math.floor(rnd() * 12);
      for (let j = 0; j < 4; j++) px(cx + Math.floor(rnd() * 3) - 1, cy + Math.floor(rnd() * 3) - 1, shade([38, 38, 42], rnd() * 14));
    }
  },
  planks(px, rnd) {
    for (let y = 0; y < TEX; y++) {
      const row = y >> 2, seam = row % 2 ? 4 : 11;
      for (let x = 0; x < TEX; x++) {
        const edge = y % 4 === 3 || x === seam;
        px(x, y, shade(edge ? [126, 92, 58] : [180, 136, 88], (rnd() - 0.5) * 10 + (row % 2 ? -6 : 0)));
      }
    }
  },
  glass(px, rnd) {
    for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
      const border = x === 0 || y === 0 || x === TEX - 1 || y === TEX - 1;
      const glint = (x + y === 10 || x + y === 12) && x > 3 && x < 10;
      px(x, y, border ? [214, 232, 242, 230] : glint ? [236, 246, 255, 160] : [0, 0, 0, 0]);
    }
  },
  gravel(px, rnd) { each(px, rnd, [128, 122, 116], 40); },
};

function shade(c, k) { return [clamp(c[0] + k), clamp(c[1] + k), clamp(c[2] + k), c[3] ?? 255]; }
function each(px, rnd, base, amount, extra) {
  for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
    const r = rnd();
    px(x, y, shade(base, (rnd() - 0.5) * amount + (extra ? extra(x, y, r) : 0)));
  }
}

export function buildAtlas() {
  const data = new Uint8Array(LAYERS.length * TEX * TEX * 4);
  LAYERS.forEach((name, layer) => {
    const rnd = mulberry32(layer * 7919 + 13);
    const px = (x, y, c) => {
      if (x < 0 || y < 0 || x >= TEX || y >= TEX) return;
      const o = ((layer * TEX + y) * TEX + x) * 4;
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = c[3] ?? 255;
    };
    PAINT[name](px, rnd);
  });
  return data;
}

// hotbar icons: copy one layer into a canvas
export function layerToCanvas(data, layer, scale = 3) {
  const c = document.createElement('canvas');
  c.width = c.height = TEX * scale;
  const g = c.getContext('2d');
  const img = new ImageData(new Uint8ClampedArray(data.buffer, layer * TEX * TEX * 4, TEX * TEX * 4).slice(), TEX, TEX);
  const tmp = document.createElement('canvas'); tmp.width = tmp.height = TEX;
  tmp.getContext('2d').putImageData(img, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(tmp, 0, 0, c.width, c.height);
  return c;
}
