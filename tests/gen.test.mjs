import test from 'node:test';
import assert from 'node:assert/strict';
import { makeNoise } from '../src/noise.js';
import { makeTerrain } from '../src/gen.js';

test('noise is seeded and stays in range', () => {
  const a = makeNoise(20261217), b = makeNoise(20261217), c = makeNoise(5);
  let differs = false;
  for (let i = 0; i < 2000; i++) {
    const x = i * 0.37, y = i * 0.11, z = i * -0.53;
    assert.equal(a.n2(x, z), b.n2(x, z));
    assert.equal(a.n3(x, y, z), b.n3(x, y, z));
    assert.ok(Math.abs(a.n2(x, z)) <= 1 && Math.abs(a.n3(x, y, z)) <= 1);
    if (a.n2(x, z) !== c.n2(x, z)) differs = true;
  }
  assert.ok(differs, 'a different seed should give a different world');
});

// workers generate chunks on their own, so a chunk has to come out the same
// whether it's made alone or as part of a bigger box, trees across the border included
test('chunks match across borders', () => {
  const world = makeTerrain(20261217);
  const big = 64, small = 32, oy = 32;
  const whole = new Uint8Array(big ** 3);
  world.fill(whole, 0, oy, 0, big);
  let solid = 0;
  for (const [cx, cz] of [[0, 0], [32, 0], [0, 32], [32, 32]]) {
    const chunk = new Uint8Array(small ** 3);
    world.fill(chunk, cx, oy, cz, small);
    for (let y = 0; y < small; y++) for (let z = 0; z < small; z++) for (let x = 0; x < small; x++) {
      const block = chunk[(y * small + z) * small + x];
      assert.equal(block, whole[(y * big + z + cz) * big + x + cx], `block at ${cx + x},${oy + y},${cz + z}`);
      if (block) solid++;
    }
  }
  assert.ok(solid > 0, 'the test box should not be all air');
});
