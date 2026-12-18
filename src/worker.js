// Generates and/or meshes one chunk. Runs in a module worker, several of these at once.
import { makeTerrain, CHUNK } from './gen.js';
import { greedyMesh } from './mesher.js';

const P = CHUNK + 2;
let terrain = null, terrainSeed = null;

onmessage = ({ data: job }) => {
  const t0 = performance.now();
  let padded = job.padded;
  let blocks = null;
  if (!padded) {
    if (job.seed !== terrainSeed) { terrain = makeTerrain(job.seed); terrainSeed = job.seed; }
    padded = new Uint8Array(P * P * P);
    terrain.fill(padded, job.cx * CHUNK - 1, job.cy * CHUNK - 1, job.cz * CHUNK - 1, P);
    blocks = new Uint8Array(CHUNK * CHUNK * CHUNK);
    for (let y = 0; y < CHUNK; y++) for (let z = 0; z < CHUNK; z++) {
      const from = ((y + 1) * P + (z + 1)) * P + 1;
      blocks.set(padded.subarray(from, from + CHUNK), (y * CHUNK + z) * CHUNK);
    }
  }
  const t1 = performance.now();
  const { opaque, water } = greedyMesh(padded);
  const t2 = performance.now();

  const transfer = [opaque.verts.buffer, opaque.idx.buffer, water.verts.buffer, water.idx.buffer];
  if (blocks) transfer.push(blocks.buffer);
  postMessage({ id: job.id, key: job.key, blocks, opaque, water, genMs: blocks ? t1 - t0 : 0, meshMs: t2 - t1 }, transfer);
};
