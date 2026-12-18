import { AIR, STONE, LOG, OPAQUE } from './blocks.js';
import { CHUNK, WORLD_H } from './gen.js';

const COLS = WORLD_H / CHUNK; // chunks per column
const P = CHUNK + 2;
const keyOf = (cx, cy, cz) => `${cx},${cy},${cz}`;

// Owns chunk data on the main thread and farms generation/meshing out to a worker pool.
// states: queued -> working -> ready. an edit to a chunk that's mid-job marks it dirty and
// it gets remeshed again as soon as the old job comes back.
export class World {
  constructor(seed, renderer) {
    this.seed = seed;
    this.r = renderer;
    this.chunks = new Map();
    this.queue = [];        // gen jobs, nearest first
    this.urgent = [];       // remesh jobs after edits, these jump the line
    this.edits = new Map(); // chunk key -> Map(index -> block), survives unload/reload
    this.center = null;
    this.radius = 0;
    this.jobId = 0;
    this.timing = { gen: 0, mesh: 0, n: 0 };

    const count = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
    this.workers = [];
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      w.busy = false;
      w.onmessage = (e) => this.finished(w, e.data);
      this.workers.push(w);
    }
  }

  // call every frame with the camera position; only does real work when you cross a chunk border
  update(x, z, radius) {
    const pcx = Math.floor(x / CHUNK), pcz = Math.floor(z / CHUNK);
    if (!this.center || this.center[0] !== pcx || this.center[1] !== pcz || radius !== this.radius) {
      this.center = [pcx, pcz];
      this.radius = radius;
      const want = [];
      for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) {
        const d = dx * dx + dz * dz;
        if (d > radius * radius) continue;
        for (let cy = 0; cy < COLS; cy++) {
          const key = keyOf(pcx + dx, cy, pcz + dz);
          if (!this.chunks.has(key)) {
            this.chunks.set(key, { key, cx: pcx + dx, cy, cz: pcz + dz, blocks: null, state: 'queued', dirty: false });
            want.push([d + cy * 0.01, key]);
          }
        }
      }
      for (const key of this.queue) { const c = this.chunks.get(key); if (c) { const dx = c.cx - pcx, dz = c.cz - pcz; want.push([dx * dx + dz * dz + c.cy * 0.01, key]); } }
      want.sort((a, b) => a[0] - b[0]);
      this.queue = want.map((w) => w[1]);

      const far = (radius + 2) * (radius + 2);
      for (const [key, c] of this.chunks) {
        const dx = c.cx - pcx, dz = c.cz - pcz;
        if (dx * dx + dz * dz > far) { this.chunks.delete(key); this.r.remove(key); }
      }
      this.queue = this.queue.filter((k) => this.chunks.get(k)?.state === 'queued');
    }
    this.pump();
  }

  pump() {
    for (const w of this.workers) {
      if (w.busy) continue;
      const job = this.urgent.shift() || this.nextGen();
      if (!job) return;
      w.busy = true;
      w.postMessage(job, job.padded ? [job.padded.buffer, job.top.buffer] : []);
    }
  }

  nextGen() {
    while (this.queue.length) {
      const c = this.chunks.get(this.queue.shift());
      if (!c || c.state !== 'queued') continue;
      c.state = 'working';
      return { id: ++this.jobId, key: c.key, cx: c.cx, cy: c.cy, cz: c.cz, seed: this.seed };
    }
    return null;
  }

  finished(w, msg) {
    w.busy = false;
    const c = this.chunks.get(msg.key);
    if (c) {
      if (msg.blocks) {
        c.blocks = msg.blocks;
        this.timing.gen += msg.genMs;
        const ed = this.edits.get(c.key);
        if (ed) { for (const [i, b] of ed) c.blocks[i] = b; c.dirty = true; }
      }
      this.timing.mesh += msg.meshMs; this.timing.n++;
      this.r.upload(c.key, c.cx, c.cy, c.cz, msg.opaque, msg.water);
      c.state = 'ready';
      if (c.dirty) { c.dirty = false; this.remesh(c); }
    }
    this.pump();
  }

  chunkAt(x, y, z) {
    return this.chunks.get(keyOf(Math.floor(x / CHUNK), Math.floor(y / CHUNK), Math.floor(z / CHUNK)));
  }

  getBlock(x, y, z) {
    if (y < 0) return STONE;
    if (y >= WORLD_H) return AIR;
    const c = this.chunkAt(x, y, z);
    if (!c || !c.blocks) return AIR;
    const lx = x - c.cx * CHUNK, ly = y - c.cy * CHUNK, lz = z - c.cz * CHUNK;
    return c.blocks[(ly * CHUNK + lz) * CHUNK + lx];
  }

  setBlock(x, y, z, b) {
    if (y < 0 || y >= WORLD_H) return false;
    const c = this.chunkAt(x, y, z);
    if (!c || !c.blocks) return false;
    const lx = x - c.cx * CHUNK, ly = y - c.cy * CHUNK, lz = z - c.cz * CHUNK;
    const i = (ly * CHUNK + lz) * CHUNK + lx;
    c.blocks[i] = b;
    if (!this.edits.has(c.key)) this.edits.set(c.key, new Map());
    this.edits.get(c.key).set(i, b);

    // AO reads diagonals, so an edit on a border can change up to 7 neighbours as well
    const span = (l, cc) => (l === 0 ? [cc - 1, cc] : l === CHUNK - 1 ? [cc, cc + 1] : [cc]);
    for (const ny of span(ly, c.cy)) for (const nz of span(lz, c.cz)) for (const nx of span(lx, c.cx)) {
      const n = this.chunks.get(keyOf(nx, ny, nz));
      if (n && n.blocks) this.remesh(n);
    }
    return true;
  }

  remesh(c) {
    if (c.state === 'working') { c.dirty = true; return; }
    const padded = new Uint8Array(P * P * P);
    const ox = c.cx * CHUNK - 1, oy = c.cy * CHUNK - 1, oz = c.cz * CHUNK - 1;
    let i = 0;
    for (let y = 0; y < P; y++) for (let z = 0; z < P; z++) for (let x = 0; x < P; x++) padded[i++] = this.getBlock(ox + x, oy + y, oz + z);
    const top = new Int16Array(P * P);
    for (let z = 0; z < P; z++) for (let x = 0; x < P; x++) {
      let y = WORLD_H - 1;
      // trunks don't count as a roof, same as the worker's height-based guess for fresh chunks
      for (let b = this.getBlock(ox + x, y, oz + z); y > 0 && (!OPAQUE[b] || b === LOG); b = this.getBlock(ox + x, y, oz + z)) y--;
      top[z * P + x] = y;
    }
    c.state = 'working';
    this.urgent.push({ id: ++this.jobId, key: c.key, cx: c.cx, cy: c.cy, cz: c.cz, seed: this.seed, padded, top });
    this.pump();
  }

  get pending() { return this.queue.length + this.urgent.length + this.workers.filter((w) => w.busy).length; }
}
