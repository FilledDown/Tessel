// block ids. the worker and the main thread both import this, keep it free of DOM stuff

export const AIR = 0, STONE = 1, DIRT = 2, GRASS = 3, SAND = 4, WATER = 5, LOG = 6, LEAVES = 7,
  SNOW = 8, COAL = 9, PLANKS = 10, GLASS = 11, GRAVEL = 12;

// texture array layers, built by atlas.js in this order
export const LAYERS = ['stone', 'dirt', 'grass_top', 'grass_side', 'sand', 'water', 'log_side', 'log_top',
  'leaves', 'snow', 'snow_side', 'coal', 'planks', 'glass', 'gravel'];
const L = Object.fromEntries(LAYERS.map((n, i) => [n, i]));

// name, top, bottom, side
const DEFS = [
  ['air', 0, 0, 0],
  ['stone', L.stone, L.stone, L.stone],
  ['dirt', L.dirt, L.dirt, L.dirt],
  ['grass', L.grass_top, L.dirt, L.grass_side],
  ['sand', L.sand, L.sand, L.sand],
  ['water', L.water, L.water, L.water],
  ['log', L.log_top, L.log_top, L.log_side],
  ['leaves', L.leaves, L.leaves, L.leaves],
  ['snow', L.snow, L.dirt, L.snow_side],
  ['coal ore', L.coal, L.coal, L.coal],
  ['planks', L.planks, L.planks, L.planks],
  ['glass', L.glass, L.glass, L.glass],
  ['gravel', L.gravel, L.gravel, L.gravel],
];

export const NAMES = DEFS.map((d) => d[0]);
export const BLOCK_COUNT = DEFS.length;

// faces are always ordered +x -x +y -y +z -z
export const FACE_LAYER = new Uint8Array(BLOCK_COUNT * 6);
for (let b = 1; b < BLOCK_COUNT; b++) {
  const [, top, bottom, side] = DEFS[b];
  FACE_LAYER.set([side, side, top, bottom, side, side], b * 6);
}

const table = (fn) => Uint8Array.from(DEFS, (_, b) => (fn(b) ? 1 : 0));
export const OPAQUE = table((b) => b !== AIR && b !== WATER && b !== LEAVES && b !== GLASS); // hides the face behind it
export const CUTOUT = table((b) => b === LEAVES || b === GLASS);                              // alpha tested
export const SOLID = table((b) => b !== AIR && b !== WATER);                                  // you collide with it
export const WATER_LAYER = L.water;
