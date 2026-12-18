import { Renderer } from './renderer.js';
import { World } from './world.js';
import { Player, raycast } from './player.js';
import { makeTerrain, SEA, CHUNK } from './gen.js';
import { AIR, WATER, GRASS, DIRT, STONE, PLANKS, LOG, LEAVES, GLASS, SAND, SNOW, NAMES, FACE_LAYER } from './blocks.js';
import { perspective, multiply, fpsView } from './math.js';
import { layerToCanvas } from './atlas.js';
import { loadEdits, saveEditsSoon, forget } from './save.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');

let renderer;
try { renderer = new Renderer(canvas); }
catch (e) { $('play').replaceWith(Object.assign(document.createElement('p'), { textContent: e.message, className: 'err' })); throw e; }

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || ((Math.random() * 1e9) | 0);
const terrain = makeTerrain(seed);
const world = new World(seed, renderer);
world.edits = await loadEdits(seed);
$('reset').addEventListener('click', async (e) => { e.preventDefault(); await forget(seed); location.reload(); });
const touch = matchMedia('(pointer: coarse)').matches;
let radius = Number(params.get('r')) || (touch ? 5 : 8);
$('seed').textContent = seed;

// walk a spiral out from the origin until we find dry land
function findSpawn() {
  for (let r = 0; r < 600; r += 6) for (let a = 0; a < 12; a++) {
    const x = Math.round(Math.cos((a / 12) * Math.PI * 2) * r), z = Math.round(Math.sin((a / 12) * Math.PI * 2) * r);
    const h = terrain.height(x, z);
    if (h > SEA + 2 && h < 78) return [x + 0.5, h + 1.01, z + 0.5];
  }
  return [0.5, 110, 0.5];
}
const player = new Player(...findSpawn());

/* hotbar */
const HOTBAR = [GRASS, DIRT, STONE, PLANKS, LOG, LEAVES, GLASS, SAND, SNOW];
let slot = 0;
const slots = HOTBAR.map((b, i) => {
  const el = document.createElement('div');
  el.className = 'slot';
  el.title = NAMES[b];
  el.append(layerToCanvas(renderer.atlas, FACE_LAYER[b * 6 + 4], 3));
  el.insertAdjacentHTML('beforeend', `<span>${i + 1}</span>`);
  $('hotbar').append(el);
  return el;
});
const pick = (i) => { slot = (i + HOTBAR.length) % HOTBAR.length; slots.forEach((s, k) => s.classList.toggle('on', k === slot)); };
pick(0);

/* input */
const keys = new Set();
let locked = false, showDebug = !touch, target = null;
addEventListener('keydown', (e) => {
  if (e.code === 'F3') { e.preventDefault(); showDebug = !showDebug; $('debug').hidden = !showDebug; return; }
  if (!locked) return;
  keys.add(e.code);
  if (e.code.startsWith('Digit')) { const n = Number(e.code.slice(5)); if (n >= 1 && n <= HOTBAR.length) pick(n - 1); }
  if (e.code === 'KeyF') { player.fly = !player.fly; player.vel[1] = 0; }
  if (e.code === 'BracketLeft') radius = Math.max(3, radius - 1);
  if (e.code === 'BracketRight') radius = Math.min(16, radius + 1);
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const input = () => ({
  forward: +keys.has('KeyW'), back: +keys.has('KeyS'), left: +keys.has('KeyA'), right: +keys.has('KeyD'),
  jump: +keys.has('Space'), down: +(keys.has('ShiftLeft') || keys.has('ShiftRight')), sprint: keys.has('ShiftLeft') || keys.has('ControlLeft'),
});

const lock = () => canvas.requestPointerLock?.();
$('play').addEventListener('click', lock);
canvas.addEventListener('click', () => { if (!locked) lock(); });
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  $('menu').hidden = locked;
  document.body.classList.toggle('playing', locked);
  if (!locked) keys.clear();
});
addEventListener('mousemove', (e) => {
  if (!locked) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch = Math.max(-1.55, Math.min(1.55, player.pitch - e.movementY * 0.0022));
});
addEventListener('mousedown', (e) => {
  if (!locked || !target) return;
  let changed = false;
  if (e.button === 0) changed = world.setBlock(target.x, target.y, target.z, AIR);
  if (e.button === 2) {
    const x = target.x + target.normal[0], y = target.y + target.normal[1], z = target.z + target.normal[2];
    const there = world.getBlock(x, y, z);
    if ((there === AIR || there === WATER) && !player.overlaps(x, y, z)) changed = world.setBlock(x, y, z, HOTBAR[slot]);
  }
  if (changed) saveEditsSoon(seed, world.edits);
});
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('wheel', (e) => { if (locked) pick(slot + Math.sign(e.deltaY)); }, { passive: true });

/* loop */
const proj = new Float32Array(16), view = new Float32Array(16), viewProj = new Float32Array(16);
let last = performance.now(), lastDebug = 0, orbit = 0.6, fps = 60, clock = 0;
let tod = 0.32; // time of day, 0..1, 0.25 is sunrise-ish and 0.5 is noon
const DAY_SECONDS = 600;
const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (dt > 0) fps += (1 / dt - fps) * 0.05;
  const aspect = renderer.resize();

  let eye, yaw, pitch;
  if (locked) {
    // hold still until the ground under us has actually been generated
    const ground = world.chunkAt(player.pos[0], Math.max(0, player.pos[1] - 1), player.pos[2]);
    if (player.fly || ground?.blocks) player.update(dt, input(), world);
    eye = player.eye(); yaw = player.yaw; pitch = player.pitch;
  } else {
    // menu up: drift around the spawn point so the world streams in behind the menu
    orbit += dt * 0.045;
    const [sx, sy, sz] = player.pos;
    eye = [sx + Math.sin(orbit) * 52, sy + 30, sz + Math.cos(orbit) * 52];
    yaw = orbit; pitch = -0.45;
  }

  if (window.tessel?.cam) ({ eye, yaw, pitch } = window.tessel.cam);
  world.update(eye[0], eye[2], radius);
  perspective(proj, (72 * Math.PI) / 180, aspect, 0.08, radius * CHUNK * 1.25);
  fpsView(view, eye, yaw, pitch);
  multiply(viewProj, proj, view);

  target = locked ? raycast(world, eye, player.forward(), 7) : null;

  // day/night. hold T to fast forward
  clock += dt;
  tod = (tod + (dt / DAY_SECONDS) * (keys.has('KeyT') ? 40 : 1)) % 1;
  const sun = Math.sin((tod - 0.25) * Math.PI * 2);           // -1 midnight, 1 noon
  const day = Math.min(1, Math.max(0, sun * 2.2 + 0.35));
  const dusk = Math.max(0, 1 - Math.abs(sun) * 4) * 0.55;     // warm band around sunrise and sunset
  const under = world.getBlock(Math.floor(eye[0]), Math.floor(eye[1]), Math.floor(eye[2])) === WATER;
  let sky = mix3([0.03, 0.05, 0.11], [0.63, 0.78, 0.92], day);
  sky = mix3(sky, [0.93, 0.56, 0.36], dusk * day + dusk * 0.4);
  if (under) sky = mix3([0.02, 0.06, 0.12], [0.1, 0.24, 0.42], day);
  renderer.draw(viewProj, eye, sky, under ? 0.07 : 1.55 / (radius * CHUNK), target, 0.16 + 0.84 * day, clock);

  if (showDebug && now - lastDebug > 200) { lastDebug = now; debug(eye); }
}

function debug(eye) {
  const s = renderer.stats, t = world.timing, p = player.pos;
  const facing = ['north', 'west', 'south', 'east'][((Math.round(player.yaw / (Math.PI / 2)) % 4) + 4) % 4];
  const avg = (v) => (t.n ? (v / t.n).toFixed(2) : '-');
  const state = player.fly ? 'flying' : player.onGround ? 'grounded' : 'airborne';
  $('debug').textContent = [
    `tessel  seed ${seed}`,
    `${fps.toFixed(0)} fps  ${s.calls} draws  ${(s.tris / 1e6).toFixed(2)}M tris`,
    `xyz ${p[0].toFixed(2)} / ${p[1].toFixed(2)} / ${p[2].toFixed(2)}`,
    `chunk ${Math.floor(p[0] / CHUNK)} ${Math.floor(p[1] / CHUNK)} ${Math.floor(p[2] / CHUNK)}  facing ${facing}  ${state}`,
    `chunks ${world.chunks.size} loaded  ${s.drawn} in view  radius ${radius}`,
    `workers ${world.workers.length}  pending ${world.pending}  gen ${avg(t.gen)} ms  mesh ${avg(t.mesh)} ms`,
    `gpu buffers ${(renderer.bytes / 1048576).toFixed(1)} MB  time ${String(Math.floor(tod * 24)).padStart(2, '0')}:${String(Math.floor((tod * 1440) % 60)).padStart(2, '0')}`,
    target ? `looking at ${NAMES[target.block]}  ${target.x} ${target.y} ${target.z}` : '',
  ].join('\n');
}

$('debug').hidden = !showDebug;
if (touch) $('play').textContent = 'Needs a keyboard and mouse';
requestAnimationFrame(frame);
window.tessel = { world, player, renderer }; // poke at it from the console
