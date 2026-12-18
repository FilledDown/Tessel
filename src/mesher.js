import { AIR, WATER, OPAQUE, SOLID, FACE_LAYER } from './blocks.js';
import { CHUNK } from './gen.js';

// Greedy mesher with per-vertex ambient occlusion.
//
// Input is the chunk plus a 1-block border (34^3), indexed ((y+1)*S + (z+1))*S + (x+1).
// Two faces only merge when they have the same block AND the same four AO values, otherwise
// the merged quad would smear the corner shading across the whole rectangle.
//
// Vertex format, two uint32 per vertex:
//   a: x 6 | y 6 | z 6 | face 3 | ao 2 | sky 4
//   b: layer 8 | u 6 | v 6
//
// sky is 0..15: full above the highest opaque block in the column, then fading 2 levels per
// block of depth, so caves go dark without a real flood fill. top[] is that height per column
// of the padded box, (z+1)*S + (x+1).
// u/v are in blocks, the texture array is set to REPEAT so a 7x3 quad tiles 7x3 times.

const S = CHUNK + 2;
const STRIDE = [1, S * S, S]; // x, y, z

const at = (x, y, z) => ((y + 1) * S + (z + 1)) * S + (x + 1);

function visible(a, b) {
  if (b === AIR) return true;
  if (a === WATER || a === b) return false; // water only shows its surface; leaves don't draw against leaves
  return !OPAQUE[b];
}

// corners in order (-u,-v) (+u,-v) (+u,+v) (-u,+v), sampled in the layer the face looks into
function aoFor(P, base, su, sv) {
  const l = SOLID[P[base - su]], r = SOLID[P[base + su]], d = SOLID[P[base - sv]], t = SOLID[P[base + sv]];
  const ld = SOLID[P[base - su - sv]], rd = SOLID[P[base + su - sv]], rt = SOLID[P[base + su + sv]], lt = SOLID[P[base - su + sv]];
  const c = (s1, s2, k) => (s1 && s2 ? 0 : 3 - s1 - s2 - k);
  return c(l, d, ld) | (c(r, d, rd) << 2) | (c(r, t, rt) << 4) | (c(l, t, lt) << 6);
}

const makeOut = () => ({ v: new Uint32Array(1 << 14), i: new Uint32Array(3 << 12), quads: 0 });
function grow(o) {
  const v = new Uint32Array(o.v.length * 2); v.set(o.v); o.v = v;
  const i = new Uint32Array(o.i.length * 2); i.set(o.i); o.i = i;
}

export function greedyMesh(P, top, oy) {
  const opaque = makeOut(), water = makeOut();
  const done = () => ({
    opaque: { verts: opaque.v.slice(0, opaque.quads * 8), idx: opaque.i.slice(0, opaque.quads * 6) },
    water: { verts: water.v.slice(0, water.quads * 8), idx: water.i.slice(0, water.quads * 6) },
  });

  // all air, or a solid lump of one block with no gaps: nothing to draw
  let uniform = true;
  for (let k = 1; k < P.length; k++) if (P[k] !== P[0]) { uniform = false; break; }
  if (uniform && (P[0] === AIR || OPAQUE[P[0]])) return done();

  const mask = new Int32Array(CHUNK * CHUNK);
  const q = [0, 0, 0], x = [0, 0, 0];

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3;
    const su = STRIDE[u], sv = STRIDE[v];
    // texture axes: sides use y as "up" so grass edges and bark point the right way
    const tu = d === 0 ? 2 : 0, tv = d === 1 ? 2 : 1;

    for (let side = 0; side < 2; side++) {
      const dir = side === 0 ? 1 : -1, face = d * 2 + side, step = dir * STRIDE[d];

      for (let s = 0; s < CHUNK; s++) {
        let n = 0;
        q[d] = s;
        for (let j = 0; j < CHUNK; j++) {
          q[v] = j;
          for (let i = 0; i < CHUNK; i++, n++) {
            q[u] = i;
            const idx = at(q[0], q[1], q[2]);
            const a = P[idx];
            if (a === AIR || !visible(a, P[idx + step])) { mask[n] = 0; continue; }
            const ao = a === WATER ? 0xff : aoFor(P, idx + step, su, sv);
            q[d] += dir; // the air cell this face looks into decides how lit it is
            const depth = top[(q[2] + 1) * S + (q[0] + 1)] - (oy + 1 + q[1]) + 1;
            q[d] -= dir;
            const sky = depth <= 0 ? 15 : Math.max(0, 15 - depth * 2);
            mask[n] = a | (ao << 8) | (sky << 16);
          }
        }

        n = 0;
        for (let j = 0; j < CHUNK; j++) {
          for (let i = 0; i < CHUNK;) {
            const m = mask[n];
            if (!m) { i++; n++; continue; }
            let w = 1;
            while (i + w < CHUNK && mask[n + w] === m) w++;
            let h = 1;
            grow_h: for (; j + h < CHUNK; h++) {
              for (let k = 0; k < w; k++) if (mask[n + k + h * CHUNK] !== m) break grow_h;
            }

            const block = m & 0xff, ao = (m >> 8) & 0xff, sky = (m >> 16) & 15;
            const o = block === WATER ? water : opaque;
            if ((o.quads + 1) * 8 > o.v.length || (o.quads + 1) * 6 > o.i.length) grow(o);

            x[d] = s + (side === 0 ? 1 : 0); x[u] = i; x[v] = j;
            const layer = FACE_LAYER[block * 6 + face];
            const vb = o.quads * 4;
            let p = o.quads * 8;
            for (let c = 0; c < 4; c++) {
              const cu = c === 1 || c === 2 ? w : 0, cv = c >= 2 ? h : 0;
              const px = x[0] + (u === 0 ? cu : v === 0 ? cv : 0);
              const py = x[1] + (u === 1 ? cu : v === 1 ? cv : 0);
              const pz = x[2] + (u === 2 ? cu : v === 2 ? cv : 0);
              const pc = [px, py, pz];
              o.v[p++] = px | (py << 6) | (pz << 12) | (face << 18) | (((ao >> (c * 2)) & 3) << 21) | (sky << 23);
              o.v[p++] = layer | (pc[tu] << 8) | (pc[tv] << 14);
            }

            // split along the brighter diagonal, otherwise AO gets a visible crease
            const a0 = ao & 3, a1 = (ao >> 2) & 3, a2 = (ao >> 4) & 3, a3 = (ao >> 6) & 3;
            const flip = a0 + a2 < a1 + a3;
            const T = side === 0
              ? (flip ? [0, 1, 3, 1, 2, 3] : [0, 1, 2, 0, 2, 3])
              : (flip ? [0, 3, 1, 1, 3, 2] : [0, 2, 1, 0, 3, 2]);
            let ii = o.quads * 6;
            for (let t = 0; t < 6; t++) o.i[ii++] = vb + T[t];
            o.quads++;

            for (let l = 0; l < h; l++) for (let k = 0; k < w; k++) mask[n + k + l * CHUNK] = 0;
            i += w; n += w;
          }
        }
      }
    }
  }
  return done();
}
