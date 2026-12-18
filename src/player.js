import { AIR, WATER, SOLID } from './blocks.js';
import { forwardOf } from './math.js';

const HALF_W = 0.3, HEIGHT = 1.8, EYE = 1.62;

export class Player {
  constructor(x, y, z) {
    this.pos = [x, y, z];
    this.vel = [0, 0, 0];
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = false;
    this.fly = false;
  }

  eye() { return [this.pos[0], this.pos[1] + EYE, this.pos[2]]; }
  forward() { return forwardOf(this.yaw, this.pitch); }

  update(dt, input, world) {
    const [x, y, z] = this.pos;
    const inWater = world.getBlock(Math.floor(x), Math.floor(y + 0.4), Math.floor(z)) === WATER;

    let f = input.forward - input.back, s = input.right - input.left;
    const len = Math.hypot(f, s) || 1; f /= len; s /= len;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const wx = -sy * f + cy * s, wz = -cy * f - sy * s;

    const speed = this.fly ? 22 : inWater ? 3.2 : input.sprint ? 7.4 : 4.6;
    const grip = this.fly || this.onGround ? 12 : inWater ? 5 : 2.5; // less steering in the air
    const k = 1 - Math.exp(-grip * dt);
    this.vel[0] += (wx * speed - this.vel[0]) * k;
    this.vel[2] += (wz * speed - this.vel[2]) * k;

    if (this.fly) {
      this.vel[1] += ((input.jump - input.down) * speed - this.vel[1]) * (1 - Math.exp(-10 * dt));
    } else if (inWater) {
      this.vel[1] -= 9 * dt;
      if (input.jump) this.vel[1] += 22 * dt;
      this.vel[1] *= Math.exp(-2.5 * dt);
    } else {
      this.vel[1] = Math.max(-60, this.vel[1] - 28 * dt);
      if (input.jump && this.onGround) this.vel[1] = 8.4;
    }

    // substep so a fast fall can't skip through a one block floor
    const travel = Math.max(Math.abs(this.vel[0]), Math.abs(this.vel[1]), Math.abs(this.vel[2])) * dt;
    const steps = Math.max(1, Math.ceil(travel / 0.45));
    this.onGround = false;
    for (let i = 0; i < steps; i++) {
      this.move(1, this.vel[1] * dt / steps, world);
      this.move(0, this.vel[0] * dt / steps, world);
      this.move(2, this.vel[2] * dt / steps, world);
    }
  }

  // move along one axis, then push back out of anything solid we ended up inside
  move(axis, amount, world) {
    if (!amount) return;
    const p = this.pos;
    p[axis] += amount;
    const x0 = Math.floor(p[0] - HALF_W), x1 = Math.floor(p[0] + HALF_W - 1e-6);
    const y0 = Math.floor(p[1]), y1 = Math.floor(p[1] + HEIGHT - 1e-6);
    const z0 = Math.floor(p[2] - HALF_W), z1 = Math.floor(p[2] + HALF_W - 1e-6);
    for (let by = y0; by <= y1; by++) for (let bz = z0; bz <= z1; bz++) for (let bx = x0; bx <= x1; bx++) {
      if (!SOLID[world.getBlock(bx, by, bz)]) continue;
      if (axis === 0) p[0] = amount > 0 ? bx - HALF_W - 1e-4 : bx + 1 + HALF_W + 1e-4;
      if (axis === 2) p[2] = amount > 0 ? bz - HALF_W - 1e-4 : bz + 1 + HALF_W + 1e-4;
      if (axis === 1) {
        if (amount > 0) p[1] = by - HEIGHT - 1e-4;
        else { p[1] = by + 1 + 1e-4; this.onGround = true; }
      }
      this.vel[axis] = 0;
      return;
    }
  }

  // would a block at (bx,by,bz) end up inside us
  overlaps(bx, by, bz) {
    const p = this.pos;
    return bx + 1 > p[0] - HALF_W && bx < p[0] + HALF_W && by + 1 > p[1] && by < p[1] + HEIGHT && bz + 1 > p[2] - HALF_W && bz < p[2] + HALF_W;
  }
}

// Amanatides & Woo grid walk. returns the first non-air, non-water block and the face we came through.
export function raycast(world, o, d, maxDist) {
  let x = Math.floor(o[0]), y = Math.floor(o[1]), z = Math.floor(o[2]);
  const sx = Math.sign(d[0]), sy = Math.sign(d[1]), sz = Math.sign(d[2]);
  const tdx = d[0] ? Math.abs(1 / d[0]) : Infinity, tdy = d[1] ? Math.abs(1 / d[1]) : Infinity, tdz = d[2] ? Math.abs(1 / d[2]) : Infinity;
  let tx = d[0] ? (sx > 0 ? x + 1 - o[0] : o[0] - x) * tdx : Infinity;
  let ty = d[1] ? (sy > 0 ? y + 1 - o[1] : o[1] - y) * tdy : Infinity;
  let tz = d[2] ? (sz > 0 ? z + 1 - o[2] : o[2] - z) * tdz : Infinity;
  let normal = [0, 0, 0], t = 0;
  while (t <= maxDist) {
    const b = world.getBlock(x, y, z);
    if (b !== AIR && b !== WATER) return { x, y, z, block: b, normal, t };
    if (tx < ty && tx < tz) { x += sx; t = tx; tx += tdx; normal = [-sx, 0, 0]; }
    else if (ty < tz) { y += sy; t = ty; ty += tdy; normal = [0, -sy, 0]; }
    else { z += sz; t = tz; tz += tdz; normal = [0, 0, -sz]; }
  }
  return null;
}
