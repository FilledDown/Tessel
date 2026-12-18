import { makeNoise } from './noise.js';
import { AIR, STONE, DIRT, GRASS, SAND, WATER, LOG, LEAVES, SNOW, COAL, GRAVEL } from './blocks.js';

export const CHUNK = 32;
export const WORLD_H = 128; // 4 chunks tall
export const SEA = 34;

// Everything here is a pure function of (seed, x, y, z) so a worker can generate any box of the
// world on its own, including the 1-block border the mesher needs, without asking neighbours.
export function makeTerrain(seed) {
  const n = makeNoise(seed);
  const hash = (x, z, salt = 0) => {
    let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed + salt, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  function height(x, z) {
    // warp the input first, otherwise fbm hills all look like the same blob
    const wx = x + n.fbm2(x * 0.0021, z * 0.0021, 3) * 55;
    const wz = z + n.fbm2(x * 0.0021 + 91.7, z * 0.0021 - 33.1, 3) * 55;
    const base = n.fbm2(wx * 0.0034, wz * 0.0034, 5);
    const mask = Math.max(0, n.fbm2(wx * 0.0011 + 40, wz * 0.0011 - 40, 3) * 1.7 - 0.25);
    const ridge = 1 - Math.abs(n.n2(wx * 0.0075, wz * 0.0075));
    const h = SEA + 5 + base * 17 + mask * ridge * ridge * 52;
    return Math.min(WORLD_H - 8, Math.floor(h));
  }

  // spaghetti caves: the thin zero crossing of two independent 3d fields
  function cave(x, y, z) {
    const a = n.n3(x * 0.028, y * 0.045, z * 0.028);
    const b = n.n3(x * 0.028 + 51.3, y * 0.045 + 17.9, z * 0.028 - 37.4);
    return a * a + b * b < 0.0042 || n.n3(x * 0.011, y * 0.02, z * 0.011) > 0.64;
  }

  // out[(y * size + z) * size + x] for the box starting at (ox, oy, oz)
  function fill(out, ox, oy, oz, size) {
    const hs = size + 2;
    const H = new Int16Array(hs * hs); // one extra ring so slopes work at the edge
    for (let z = 0; z < hs; z++) for (let x = 0; x < hs; x++) H[z * hs + x] = height(ox + x - 1, oz + z - 1);

    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const c = (z + 1) * hs + (x + 1);
        const h = H[c];
        const slope = Math.abs(H[c + 1] - H[c - 1]) + Math.abs(H[c + hs] - H[c - hs]);
        const wx = ox + x, wz = oz + z;
        let top = GRASS, under = DIRT;
        if (h <= SEA + 1) { top = SAND; under = SAND; }
        else if (slope > 7) { top = h > 70 ? STONE : GRAVEL; under = STONE; }
        else if (h > 84) { top = SNOW; under = STONE; }
        const underwaterFloor = h < SEA + 2;

        for (let y = 0; y < size; y++) {
          const wy = oy + y;
          let b;
          if (wy > h) b = wy <= SEA ? WATER : AIR;
          else if (wy === h) b = top;
          else if (wy > h - 4) b = under;
          else b = STONE;

          if (b !== WATER && b !== AIR && wy > 1 && wy < h - 1 && !(underwaterFloor && wy > h - 7) && cave(wx, wy, wz)) b = AIR;
          else if (b === STONE && n.n3(wx * 0.11, wy * 0.11, wz * 0.11) > 0.7) b = COAL;
          out[(y * size + z) * size + x] = b;
        }
      }
    }
    trees(out, ox, oy, oz, size);
  }

  // one candidate tree per 8x8 cell, jittered. scanning a margin of 3 around the box
  // means a tree whose trunk is in the neighbour still drops its leaves in here.
  function trees(out, ox, oy, oz, size) {
    const put = (x, y, z, b, onlyAir) => {
      x -= ox; y -= oy; z -= oz;
      if (x < 0 || y < 0 || z < 0 || x >= size || y >= size || z >= size) return;
      const i = (y * size + z) * size + x;
      if (!onlyAir || out[i] === AIR) out[i] = b;
    };
    const c0x = Math.floor((ox - 3) / 8), c1x = Math.floor((ox + size + 3) / 8);
    const c0z = Math.floor((oz - 3) / 8), c1z = Math.floor((oz + size + 3) / 8);
    for (let cz = c0z; cz <= c1z; cz++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        if (hash(cx, cz, 7) > 0.62) continue;
        const tx = cx * 8 + 1 + Math.floor(hash(cx, cz, 11) * 6);
        const tz = cz * 8 + 1 + Math.floor(hash(cx, cz, 13) * 6);
        const h = height(tx, tz);
        if (h <= SEA + 1 || h > 80) continue;
        const slope = Math.abs(height(tx + 1, tz) - height(tx - 1, tz)) + Math.abs(height(tx, tz + 1) - height(tx, tz - 1));
        if (slope > 4) continue;
        const trunk = 4 + Math.floor(hash(cx, cz, 17) * 3);
        const top = h + trunk;
        for (let dy = -2; dy <= 1; dy++) {
          const r = dy < 0 ? 2 : 1;
          for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) === r && Math.abs(dz) === r && (dy > -2 || hash(tx + dx, tz + dz, dy) < 0.5)) continue;
            put(tx + dx, top + dy, tz + dz, LEAVES, true);
          }
        }
        put(tx, top + 2, tz, LEAVES, true);
        for (let y = h + 1; y <= top; y++) put(tx, y, tz, LOG, false);
        put(tx, h, tz, DIRT, false);
      }
    }
  }

  return { height, fill };
}
