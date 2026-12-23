// Dimensions, terrain codes, timings and small maths helpers shared by the board modules.

/** Terrain code of desert (see palette). */
export const DESERT_TERRAIN = 5;
/** Terrain code of the sea (see palette). */
export const SEA_TERRAIN = 6;
/** Terrain code of gold field (see palette). */
export const GOLD_TERRAIN = 7;
/** Terrain code of unexplored fog (see palette). */
export const FOG_TERRAIN = 8;
/** Height of ships and the pirate above the water plane. */
export const WATER = -0.06;

export const TILE_HEIGHT = 0.22;
export const TOP = TILE_HEIGHT;
export const SQRT3_2 = Math.sqrt(3) / 2;

/** Instance capacity for per-spot meshes; covers 5–6 player seafaring boards (165 edges). */
export const MAX_SPOTS = 192;

export const DROP_MS = 420;
export const ROBBER_MS = 550;
export const BARBARIAN_PULSE_MS = 2100;

export const ACCENT = 0xf0b429;

export const ECO_ACTIVE_WINDOW_MS = 9500;
export const PRODUCTION_BOOST_MS = 2600;

export const lattice = (x: number, y: number): [number, number] => [x * SQRT3_2, y * 0.5];
export const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Small deterministic PRNG so decorations stay put between renders. */
export function prng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export function smooth01(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}
