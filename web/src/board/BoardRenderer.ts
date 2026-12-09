// Three.js board renderer.
//
// * WebGPURenderer, falling back to WebGL2 automatically (and rebuilding on
//   WebGL2 if a WebGPU device is lost).
// * Render on demand: frames are drawn only while the camera moves, an
//   animation runs or the state changes; an idle board costs no GPU time.
// * Repeated objects (tiles, decorations, pieces, markers) are
//   InstancedMeshes, keeping the scene to a few dozen draw calls.
// * Picking intersects the pointer ray with the board plane and snaps to the
//   nearest highlighted spot; no mesh raycasting.

import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY_FLAG, EMPTY, type Topology } from '../engine';
import { isColorblindMode, onColorblindChange, SEAT_SYMBOLS, setColorblindMode, TERRAIN_SHORT_BADGE } from './a11y';
import {
  BACKDROP_ATMOSPHERES,
  buildBarbarianRaidChannel,
  buildInnerLagoonGeometry,
  buildOuterDeckGeometry,
  buildSkyDomeGeometry,
  getAstrolabeOverlayTexture,
  getHorizonOceanTexture,
  getPortolanChartTexture,
  getWalnutWoodTextures,
  getWaterCausticTexture,
  readSavedBackdrop,
  saveBackdrop,
  updateSkyDomeColors,
  type BoardBackdrop,
} from './backdrop';
import { ArchipelagoSceneRig } from './archipelago-scene';
import {
  buildFallbackDiceTray,
  TabletopPropsRig,
  type TabletopState,
} from './tabletop-props';
import {
  loadPieceModels,
  loadTileModels,
  type AssetLayers,
  type BarbarianOarMount,
  type PieceModelSet,
  type SheepArcSpec,
  type TileModelSet,
} from './models';
import { createSheepNodeMaterial, evalSheepSpotState } from './sheepMaterial';
import {
  METROPOLIS_COLORS,
  PLAYER_COLORS,
  RESOURCE_COLORS,
  RESOURCE_LABELS,
  SKY,
  TERRAIN_COLORS,
  THEME_CONFIGS,
} from './palette';

export type { BoardBackdrop, TabletopState };
export type BoardTheme = 'day' | 'sunset' | 'night';

const THEME_STORAGE_KEY = 'isle.theme';
const MOTION_STORAGE_KEY = 'isle.motion';

const THEME_GLOW: Record<
  BoardTheme,
  {
    emissive: number;
    intensity: number;
    coolEmissive: number;
    coolIntensity: number;
    smokeColor: number;
    smokeEmissive: number;
    smokeOpacity: number;
    veilColor: number;
    beamColor: number;
    beamOpacity: number;
  }
> = {
  day: {
    emissive: 0xffa640,
    intensity: 0.55,
    coolEmissive: 0x24c4ff,
    coolIntensity: 0.55,
    smokeColor: 0xf5f1e8,
    smokeEmissive: 0x2b2824,
    smokeOpacity: 0.58,
    veilColor: 0xffffff,
    beamColor: 0xffffff,
    beamOpacity: 0.44,
  },
  sunset: {
    emissive: 0xff7b1c,
    intensity: 3.25,
    coolEmissive: 0x28ccff,
    coolIntensity: 1.95,
    smokeColor: 0xffdfcc,
    smokeEmissive: 0x6b3b28,
    smokeOpacity: 0.68,
    veilColor: 0xffe4cf,
    beamColor: 0xfbf7ef,
    beamOpacity: 0.78,
  },
  night: {
    emissive: 0xff8e24,
    intensity: 5.6,
    coolEmissive: 0x30d2ff,
    coolIntensity: 3.35,
    smokeColor: 0xcbd9eb,
    smokeEmissive: 0x1f3044,
    smokeOpacity: 0.54,
    veilColor: 0x9ab4d4,
    beamColor: 0xf4f8ff,
    beamOpacity: 0.96,
  },
};

export function readSavedMotion(): boolean {
  try {
    const raw = localStorage.getItem(MOTION_STORAGE_KEY);
    if (raw === '0' || raw === 'off') return false;
    if (raw === '1' || raw === 'on') return true;
  } catch {
    // Ignore storage access errors.
  }
  return true;
}

export function saveMotion(enabled: boolean): void {
  try {
    localStorage.setItem(MOTION_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage access errors.
  }
}

interface LayeredBatch {
  static?: THREE.InstancedMesh;
  tint?: THREE.InstancedMesh;
  glow?: THREE.InstancedMesh;
  coolglow?: THREE.InstancedMesh;
  track?: THREE.InstancedMesh;
  veil?: THREE.InstancedMesh;
  beam?: THREE.InstancedMesh;
}

interface RotorSpot {
  x: number;
  y: number;
  z: number;
  tile: number;
  phase: number;
  speed: number;
  baseQuat: THREE.Quaternion;
  axis: THREE.Vector3;
}

interface RotorGroup {
  mesh: THREE.InstancedMesh;
  spots: RotorSpot[];
}

interface BannerGroup {
  mesh: THREE.InstancedMesh;
  spots: HarborBannerSpot[];
}

interface ShoalFishSpot {
  cx: number;
  cy: number;
  cz: number;
  shoalYaw: number;
  shoalScale: number;
  seedPhase: number;
  th0: number;
  ph0: number;
  rOrb: number;
  zApex: number;
  restS: number;
  isGold: boolean;
}

interface DiceAnimSpec {
  mesh: THREE.Mesh;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  qRest: THREE.Quaternion;
  spinAxis1: THREE.Vector3;
  spinAxis2: THREE.Vector3;
  tiltAxis: THREE.Vector3;
  delayMs: number;
}

interface ResourceBurstInstance {
  resource: number;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  startMs: number;
  spinSpeed: number;
  yaw0: number;
  arcHeight: number;
}

const DICE_ROLL_MS = 850;
const DICE_HOLD_MS = 1150;
const DICE_FADE_MS = 280;
const RESOURCE_BURST_MS = 1060;
const RESOURCE_BURST_CAP = 48;

function smooth01(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

/** Exact Three.js Y-up quaternion bringing canonical `Prop_DiceSet` face `1..6` straight to `+Y`. */
function dieFaceUpQuat(face: number, yawRad: number): THREE.Quaternion {
  const qFace = new THREE.Quaternion();
  const halfPi = Math.PI / 2;
  switch (face) {
    case 1:
      qFace.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
      break;
    case 2:
      qFace.setFromAxisAngle(new THREE.Vector3(1, 0, 0), halfPi);
      break;
    case 3:
      qFace.setFromAxisAngle(new THREE.Vector3(0, 0, 1), halfPi);
      break;
    case 4:
      qFace.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -halfPi);
      break;
    case 5:
      qFace.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -halfPi);
      break;
    default:
      qFace.identity();
      break;
  }
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
  return qYaw.multiply(qFace);
}

interface HarborBannerSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
}

interface HarborSkiffSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
}

interface DampedBoardSprite {
  sprite: THREE.Sprite;
  baseW: number;
  baseH: number;
}

interface PastureSheepSpot {
  cx: number;
  cz: number;
  tileYaw: number;
  tile: number;
  tilePhase: number;
  arc: SheepArcSpec;
}

interface MountainCartSpot {
  x: number;
  y: number;
  z: number;
  tile: number;
  phase: number;
  amp: number;
  baseQuat: THREE.Quaternion;
  slideAxis: THREE.Vector3;
}

interface SmokeSourceSpot {
  x: number;
  y: number;
  z: number;
  seed: number;
}

interface CompassNeedleSpot {
  x: number;
  y: number;
  z: number;
  phase: number;
}

interface SeaBuoySpot {
  tile: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
}

interface FrameEdgeSpec {
  mx: number;
  mz: number;
  nx: number;
  nz: number;
  yaw: number;
}

interface FrameVertexSpec {
  x: number;
  z: number;
  nx: number;
  nz: number;
  yaw: number;
}

export interface WorkshopInteractiveState {
  enabled: boolean;
  paintDrag: boolean;
  conflictTiles?: ReadonlySet<number>;
  selectedTile?: number | null;
}

const ECO_ACTIVE_WINDOW_MS = 9500;
const PRODUCTION_BOOST_MS = 2600;
const SMOKE_PUFFS_PER_CHIMNEY = 3;
const smokePuffGeometry = new THREE.IcosahedronGeometry(0.028, 1);

export function readSavedTheme(): BoardTheme {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'day' || raw === 'sunset' || raw === 'night') return raw;
  } catch {
    // Ignore storage access errors (private browsing / non-browser host).
  }
  return 'day';
}

export function saveTheme(t: BoardTheme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, t);
  } catch {
    // Ignore storage access errors.
  }
}

/** Static layout as numeric codes (see palette for terrain/harbor codes). */
export interface BoardData {
  terrain: number[];
  numbers: number[];
  harbors: number[];
  /** Island per tile: 0 for the sea, 1.. for land. */
  islands: number[];
  /** Fishermen mode: coastal fishing grounds with edge id and roll number. */
  fishingGrounds?: { edge: number; number: number }[];
  /** Caravans mode: edges forming the Golden River. */
  riverEdges?: number[];
  /** Explorers mode: sea tiles holding Pirate Lairs to raid. */
  pirateLairs?: number[];
  /** Explorers mode: sea tiles holding Deep Fish Shoals to haul. */
  deepShoals?: number[];
  /** Explorers mode: outer-island land tiles holding Spice Villages to trade with. */
  spiceIslands?: number[];
}

export interface KnightData {
  vertex: number;
  owner: number;
  level: number;
  active: boolean;
}

export interface PieceData {
  buildings: number[];
  roads: number[];
  /** Seafaring: ship owner per edge (or EMPTY). */
  ships?: number[];
  robber: number;
  /** Seafaring: the pirate's sea tile. */
  pirate?: number | null;
  /** Citadels: knights on vertices. */
  knights?: KnightData[];
  /** Citadels: metropolis vertex per CityTrack (`null` if unclaimed). */
  metropolises?: (number | null)[];
  /** Citadels: barbarian fleet progress (0..barbarianSteps), null/undefined when not in Citadels. */
  barbarianPos?: number | null;
  barbarianSteps?: number;
  /** Caravans mode: edge indices holding a camel caravan segment. */
  camels?: number[];
  /** Caravans mode: bridge owner per edge (or EMPTY = 255). */
  bridges?: number[];
}

export interface TileHover {
  tile: number;
  clientX: number;
  clientY: number;
}

/** Terrain code of desert (see palette). */
const DESERT_TERRAIN = 5;
/** Terrain code of the sea (see palette). */
const SEA_TERRAIN = 6;
/** Terrain code of gold field (see palette). */
const GOLD_TERRAIN = 7;
/** Terrain code of unexplored fog (see palette). */
const FOG_TERRAIN = 8;
/** Height of ships and the pirate above the water plane. */
const WATER = -0.06;

export type PickKind = 'vertex' | 'edge' | 'tile';

/** Screen space (CSS px) covered by HUD panels on each side. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Highlights {
  kind: PickKind;
  ids: number[];
}

type Backend = 'WebGPU' | 'WebGL2';

/** Minimal slice of the WebGPU device API we rely on (no @webgpu/types needed). */
interface DeviceLike {
  lost: Promise<{ reason: string; message: string }>;
}

const TILE_HEIGHT = 0.22;
const TOP = TILE_HEIGHT;
const SQRT3_2 = Math.sqrt(3) / 2;
const PIPS = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];
/** Margin (world units) kept visible around the outermost tile centres: tiles, harbors & moat frame. */
const MARGIN_X = 1.58;
const MARGIN_Z = 1.42;
/** Instance capacity for per-spot meshes; covers 5–6 player seafaring boards (165 edges). */
const MAX_SPOTS = 192;
const CAMERA_DIR = new THREE.Vector3(0, 10.5, 8.5).normalize();
const DROP_MS = 420;
const ROBBER_MS = 550;
const BARBARIAN_PULSE_MS = 2100;
/** Pick radius (world units) per target kind. */
const PICK_RADIUS: Record<PickKind, number> = { vertex: 0.38, edge: 0.32, tile: 0.9 };
const TILE_HOVER_RADIUS = 0.98;
const ACCENT = 0xf0b429;

const lattice = (x: number, y: number): [number, number] => [x * SQRT3_2, y * 0.5];
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Small deterministic PRNG so decorations stay put between renders. */
function prng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const HEX_LATTICE_NEIGHBORS: readonly [number, number][] = [
  [1, -3],
  [2, 0],
  [1, 3],
  [-1, 3],
  [-2, 0],
  [-1, -3],
];

const HEX_CORNER_OFFSETS: readonly [number, number][] = [
  [0, -2],
  [1, -1],
  [1, 1],
  [0, 2],
  [-1, 1],
  [-1, -1],
];

function chaikinClosedLoop(pts: readonly [number, number][], iterations = 2): [number, number][] {
  let cur: [number, number][] = pts.map(([x, z]) => [x, z]);
  for (let it = 0; it < iterations; it++) {
    const n = cur.length;
    if (n < 3) break;
    const next: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = cur[i];
      const b = cur[(i + 1) % n];
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
      next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    cur = next;
  }
  return cur;
}

/**
 * Extracts exact closed coastal boundary loops (clockwise around islands, counter-clockwise
 * around enclosed inner lagoons) and builds smooth concave-bay-hugging sand beach &
 * turquoise coral-reef shallow ribbons with zero bay bridging and zero strait overlap.
 */
function buildCoastalShorelineGeometries(
  topology: Topology,
  vertexXZ: readonly [number, number][],
  terrain: readonly number[],
): { beach: THREE.BufferGeometry; shallows: THREE.BufferGeometry } {
  const halfEdges = new Map<string, [number, number]>();
  const numTiles = Math.min(terrain.length, Math.floor(topology.tilePos.length / 2));

  for (let t = 0; t < numTiles; t++) {
    const code = terrain[t];
    if (code === undefined || code < 0 || code === SEA_TERRAIN || code === FOG_TERRAIN) continue;
    for (let k = 0; k < 6; k++) {
      const va = topology.tileVertices[t * 6 + k];
      const vb = topology.tileVertices[t * 6 + ((k + 1) % 6)];
      halfEdges.set(`${va}:${vb}`, [va, vb]);
    }
  }

  const nextVertex = new Map<number, number>();
  for (const [va, vb] of halfEdges.values()) {
    if (!halfEdges.has(`${vb}:${va}`)) {
      nextVertex.set(va, vb);
    }
  }

  const visited = new Set<number>();
  const rawLoops: [number, number][][] = [];
  for (const startV of nextVertex.keys()) {
    if (visited.has(startV)) continue;
    const loop: [number, number][] = [];
    let cur: number | undefined = startV;
    while (cur !== undefined && !visited.has(cur)) {
      visited.add(cur);
      const pt = vertexXZ[cur];
      if (pt) loop.push(pt);
      cur = nextVertex.get(cur);
    }
    if (loop.length >= 3) rawLoops.push(loop);
  }

  const beachPos: number[] = [];
  const beachCol: number[] = [];
  const shalPos: number[] = [];
  const shalCol: number[] = [];

  const cSandDry = new THREE.Color(0xdec793);
  const cSandBerm = new THREE.Color(0xebd8ac);
  const cSandWet = new THREE.Color(0xb69661);
  const cSurfFoam = new THREE.Color(0xe4f8fb);
  const cShalSurf = new THREE.Color(0xbaf6fa);
  const cShalReef = new THREE.Color(0x1fb3c3);
  const cShalDeep = new THREE.Color(0x186e8b);

  const pushTri3 = (
    posOut: number[],
    colOut: number[],
    a: [number, number, number],
    ca: [number, number, number],
    b: [number, number, number],
    cb: [number, number, number],
    c: [number, number, number],
    cc: [number, number, number],
  ) => {
    posOut.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colOut.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  };

  const pushTri4 = (
    posOut: number[],
    colOut: number[],
    a: [number, number, number],
    ca: [number, number, number, number],
    b: [number, number, number],
    cb: [number, number, number, number],
    c: [number, number, number],
    cc: [number, number, number, number],
  ) => {
    posOut.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colOut.push(ca[0], ca[1], ca[2], ca[3], cb[0], cb[1], cb[2], cb[3], cc[0], cc[1], cc[2], cc[3]);
  };

  for (const rawLoop of rawLoops) {
    const pts = chaikinClosedLoop(rawLoop, 2);
    const n = pts.length;
    if (n < 3) continue;

    const segNorms: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      segNorms.push([dz / len, -dx / len]);
    }

    const vNorms: [number, number][] = [];
    const arcS: number[] = [0];
    for (let i = 0; i < n; i++) {
      const nPrev = segNorms[(i - 1 + n) % n];
      const nCur = segNorms[i];
      let bx = nPrev[0] + nCur[0];
      let bz = nPrev[1] + nCur[1];
      const bLen = Math.hypot(bx, bz);
      if (bLen > 1e-5) {
        bx /= bLen;
        bz /= bLen;
      } else {
        bx = nCur[0];
        bz = nCur[1];
      }
      const dot = Math.max(0.68, bx * nCur[0] + bz * nCur[1]);
      const miter = Math.min(1.24, 1 / dot);
      vNorms.push([bx * miter, bz * miter]);
      if (i > 0) {
        arcS.push(arcS[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      }
    }

    const beachRings: [number, number, number][][] = [[], [], [], []];
    const beachRingCols: [number, number, number][][] = [[], [], [], []];
    const shalRings: [number, number, number][][] = [[], [], []];
    const shalRingCols: [number, number, number, number][][] = [[], [], []];

    for (let i = 0; i < n; i++) {
      const [px, pz] = pts[i];
      const [nx, nz] = vNorms[i];
      const s = arcS[i];
      const swash = Math.sin(s * 2.4 + px * 0.7) * 0.016 + Math.cos(s * 4.1 - pz * 0.6) * 0.009;
      const reefWave = Math.sin(s * 1.65 - px * 0.5) * 0.024;
      const shade = 0.96 + 0.04 * Math.sin(s * 3.1 + 1.2);

      beachRings[0].push([px - nx * 0.18, 0.004, pz - nz * 0.18]);
      beachRings[1].push([px + nx * (0.045 + swash * 0.35), -0.008, pz + nz * (0.045 + swash * 0.35)]);
      beachRings[2].push([px + nx * (0.165 + swash), -0.068, pz + nz * (0.165 + swash)]);
      beachRings[3].push([px + nx * (0.255 + swash * 1.25), -0.118, pz + nz * (0.255 + swash * 1.25)]);

      beachRingCols[0].push([cSandDry.r * shade, cSandDry.g * shade, cSandDry.b * shade]);
      beachRingCols[1].push([cSandBerm.r * shade, cSandBerm.g * shade, cSandBerm.b * shade]);
      beachRingCols[2].push([cSandWet.r * shade, cSandWet.g * shade, cSandWet.b * shade]);
      beachRingCols[3].push([cSurfFoam.r, cSurfFoam.g, cSurfFoam.b]);

      shalRings[0].push([px + nx * (0.195 + swash), -0.114, pz + nz * (0.195 + swash)]);
      shalRings[1].push([px + nx * (0.355 + reefWave), -0.129, pz + nz * (0.355 + reefWave)]);
      shalRings[2].push([px + nx * (0.545 + reefWave * 1.2), -0.137, pz + nz * (0.545 + reefWave * 1.2)]);

      const foamPulse = 0.68 + 0.16 * Math.sin(s * 3.8 + pz);
      shalRingCols[0].push([cShalSurf.r, cShalSurf.g, cShalSurf.b, foamPulse]);
      shalRingCols[1].push([cShalReef.r, cShalReef.g, cShalReef.b, 0.56]);
      shalRingCols[2].push([cShalDeep.r, cShalDeep.g, cShalDeep.b, 0.0]);
    }

    for (let band = 0; band < 3; band++) {
      const r0 = beachRings[band];
      const r1 = beachRings[band + 1];
      const c0 = beachRingCols[band];
      const c1 = beachRingCols[band + 1];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        pushTri3(beachPos, beachCol, r0[i], c0[i], r0[j], c0[j], r1[i], c1[i]);
        pushTri3(beachPos, beachCol, r0[j], c0[j], r1[j], c1[j], r1[i], c1[i]);
      }
    }

    for (let band = 0; band < 2; band++) {
      const r0 = shalRings[band];
      const r1 = shalRings[band + 1];
      const c0 = shalRingCols[band];
      const c1 = shalRingCols[band + 1];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        pushTri4(shalPos, shalCol, r0[i], c0[i], r0[j], c0[j], r1[i], c1[i]);
        pushTri4(shalPos, shalCol, r0[j], c0[j], r1[j], c1[j], r1[i], c1[i]);
      }
    }
  }

  const beach = new THREE.BufferGeometry();
  if (beachPos.length) {
    beach.setAttribute('position', new THREE.Float32BufferAttribute(beachPos, 3));
    beach.setAttribute('color', new THREE.Float32BufferAttribute(beachCol, 3));
    beach.computeVertexNormals();
  }

  const shallows = new THREE.BufferGeometry();
  if (shalPos.length) {
    shallows.setAttribute('position', new THREE.Float32BufferAttribute(shalPos, 3));
    shallows.setAttribute('color', new THREE.Float32BufferAttribute(shalCol, 4));
    shallows.computeVertexNormals();
  }

  return { beach, shallows };
}

/**
 * Expands `BoardCells` by 1 ring of outer-sea `MoatCells` (`BoardCells ∪ MoatCells`)
 * and extracts the ordered outer boundary edges, joint vertices, and 4 corner compass spots.
 */
function computeMoatFrameBoundary(topology: Topology): {
  unionCells: [number, number][];
  edges: FrameEdgeSpec[];
  joints: FrameVertexSpec[];
  compassIndices: number[];
  maxAbsX: number;
  maxAbsZ: number;
} {
  const unionMap = new Map<string, [number, number]>();
  for (let i = 0; i < topology.tilePos.length; i += 2) {
    const cx = topology.tilePos[i];
    const cy = topology.tilePos[i + 1];
    unionMap.set(`${cx},${cy}`, [cx, cy]);
    for (const [dx, dy] of HEX_LATTICE_NEIGHBORS) {
      const nx = cx + dx;
      const ny = cy + dy;
      unionMap.set(`${nx},${ny}`, [nx, ny]);
    }
  }

  const nextCorner = new Map<string, { toKey: string; a: [number, number]; b: [number, number] }>();
  for (const [cx, cy] of unionMap.values()) {
    for (let k = 0; k < 6; k++) {
      const [ndx, ndy] = HEX_LATTICE_NEIGHBORS[k];
      if (unionMap.has(`${cx + ndx},${cy + ndy}`)) continue;
      const c0 = HEX_CORNER_OFFSETS[k];
      const c1 = HEX_CORNER_OFFSETS[(k + 1) % 6];
      const ax = cx + c0[0];
      const ay = cy + c0[1];
      const bx = cx + c1[0];
      const by = cy + c1[1];
      nextCorner.set(`${ax},${ay}`, { toKey: `${bx},${by}`, a: lattice(ax, ay), b: lattice(bx, by) });
    }
  }

  const visited = new Set<string>();
  let bestLoop: [number, number][] = [];
  let bestSpan = -1;

  for (const startKey of nextCorner.keys()) {
    if (visited.has(startKey)) continue;
    const pts: [number, number][] = [];
    let cur: string | undefined = startKey;
    let minX = Infinity;
    let maxX = -Infinity;
    while (cur !== undefined && !visited.has(cur)) {
      visited.add(cur);
      const step = nextCorner.get(cur);
      if (!step) break;
      pts.push(step.a);
      if (step.a[0] < minX) minX = step.a[0];
      if (step.a[0] > maxX) maxX = step.a[0];
      cur = step.toKey;
    }
    const span = maxX - minX;
    if (pts.length >= 6 && span > bestSpan) {
      bestSpan = span;
      bestLoop = pts;
    }
  }

  const edges: FrameEdgeSpec[] = [];
  const joints: FrameVertexSpec[] = [];
  let maxAbsX = 0;
  let maxAbsZ = 0;
  const n = bestLoop.length;

  for (let i = 0; i < n; i++) {
    const a = bestLoop[i];
    const b = bestLoop[(i + 1) % n];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = dz / len;
    const nz = -dx / len;
    edges.push({
      mx: (a[0] + b[0]) * 0.5,
      mz: (a[1] + b[1]) * 0.5,
      nx,
      nz,
      yaw: Math.atan2(nx, nz),
    });
    if (Math.abs(a[0]) > maxAbsX) maxAbsX = Math.abs(a[0]);
    if (Math.abs(a[1]) > maxAbsZ) maxAbsZ = Math.abs(a[1]);
  }

  for (let i = 0; i < n; i++) {
    const prevE = edges[(i - 1 + n) % n];
    const curE = edges[i];
    let bx = prevE.nx + curE.nx;
    let bz = prevE.nz + curE.nz;
    const bl = Math.hypot(bx, bz) || 1;
    bx /= bl;
    bz /= bl;
    joints.push({
      x: bestLoop[i][0],
      z: bestLoop[i][1],
      nx: bx,
      nz: bz,
      yaw: Math.atan2(bx, bz),
    });
  }

  // Pick 4 distinct outer convex vertices closest to NW, NE, SE, SW quadrant diagonals
  const quadDirs: readonly [number, number][] = [
    [-0.7071, -0.7071],
    [0.7071, -0.7071],
    [0.7071, 0.7071],
    [-0.7071, 0.7071],
  ];
  const compassIndices: number[] = [];
  for (const [qx, qz] of quadDirs) {
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < n; i++) {
      if (compassIndices.includes(i)) continue;
      const prevE = edges[(i - 1 + n) % n];
      const curE = edges[i];
      // Outward normals turning clockwise (`cross >= -0.05`) mark outer convex corners
      const cross = prevE.nx * curE.nz - prevE.nz * curE.nx;
      if (cross < -0.05) continue;
      const score = joints[i].x * qx + joints[i].z * qz;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) compassIndices.push(bestIdx);
  }

  return { unionCells: [...unionMap.values()], edges, joints, compassIndices, maxAbsX, maxAbsZ };
}

function std(color: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...extra });
}

function createRenderer(forceWebGL: boolean) {
  return new THREE.WebGPURenderer({ antialias: true, forceWebGL });
}

// ---- shared geometry ----
const hexGeometry = new THREE.CylinderGeometry(0.97, 0.97, TILE_HEIGHT, 6);

function prism(width: number, height: number, depth: number) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(width / 2, 0);
  shape.lineTo(0, height);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
}

const settlementGeometry = mergeGeometries([
  box(0.24, 0.18, 0.24, 0, 0.09, 0),
  prism(0.31, 0.16, 0.26).translate(0, 0.18, 0),
])!;

const cityGeometry = mergeGeometries([
  box(0.44, 0.18, 0.26, 0, 0.09, 0),
  box(0.2, 0.36, 0.26, -0.12, 0.18, 0),
  prism(0.28, 0.14, 0.26).translate(0.11, 0.18, 0),
  prism(0.25, 0.12, 0.28).translate(-0.12, 0.36, 0),
])!;

/** Citadels: armored knight figure on a hexagonal plinth. */
const knightGeometry = mergeGeometries([
  new THREE.CylinderGeometry(0.15, 0.17, 0.07, 6).translate(0, 0.035, 0).toNonIndexed(),
  new THREE.CylinderGeometry(0.085, 0.12, 0.22, 6).translate(0, 0.18, 0).toNonIndexed(),
  new THREE.SphereGeometry(0.085, 8, 6).translate(0, 0.33, 0).toNonIndexed(),
  box(0.04, 0.11, 0.14, 0, 0.4, 0),
])!;

/** Golden banner/halo marking an active knight. */
const knightBannerGeometry = mergeGeometries([
  new THREE.RingGeometry(0.18, 0.24, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2).translate(0, 0.015, 0).toNonIndexed(),
  new THREE.OctahedronGeometry(0.065, 0).translate(0, 0.52, 0).toNonIndexed(),
])!;

/** Citadels: golden arch spire crowning a Metropolis city. */
const metropolisGeometry = mergeGeometries([
  box(0.48, 0.06, 0.32, 0, 0.42, 0),
  new THREE.ConeGeometry(0.14, 0.32, 6).translate(-0.12, 0.61, 0).toNonIndexed(),
  new THREE.OctahedronGeometry(0.07, 0).translate(0.11, 0.52, 0).toNonIndexed(),
])!;

const roadGeometry = new THREE.BoxGeometry(0.64, 0.09, 0.12);

/** Caravans: arched stone bridge with raised span and twin side parapets. */
const bridgeGeometry = mergeGeometries([
  box(0.11, 0.1, 0.22, -0.28, 0.05, 0),
  box(0.11, 0.1, 0.22, 0.28, 0.05, 0),
  new THREE.BoxGeometry(0.2, 0.052, 0.19).rotateZ(0.28).translate(-0.165, 0.112, 0).toNonIndexed(),
  new THREE.BoxGeometry(0.2, 0.052, 0.19).rotateZ(-0.28).translate(0.165, 0.112, 0).toNonIndexed(),
  box(0.2, 0.054, 0.19, 0, 0.145, 0),
  new THREE.BoxGeometry(0.2, 0.048, 0.032).rotateZ(0.28).translate(-0.165, 0.158, -0.086).toNonIndexed(),
  new THREE.BoxGeometry(0.2, 0.048, 0.032).rotateZ(0.28).translate(-0.165, 0.158, 0.086).toNonIndexed(),
  new THREE.BoxGeometry(0.2, 0.048, 0.032).rotateZ(-0.28).translate(0.165, 0.158, -0.086).toNonIndexed(),
  new THREE.BoxGeometry(0.2, 0.048, 0.032).rotateZ(-0.28).translate(0.165, 0.158, 0.086).toNonIndexed(),
  box(0.21, 0.05, 0.034, 0, 0.192, -0.086),
  box(0.21, 0.05, 0.034, 0, 0.192, 0.086),
  box(0.045, 0.075, 0.045, -0.285, 0.132, -0.088),
  box(0.045, 0.075, 0.045, -0.285, 0.132, 0.088),
  box(0.045, 0.075, 0.045, 0.285, 0.132, -0.088),
  box(0.045, 0.075, 0.045, 0.285, 0.132, 0.088),
  box(0.046, 0.072, 0.046, 0, 0.208, -0.088),
  box(0.046, 0.072, 0.046, 0, 0.208, 0.088),
])!;

/** Caravans: low-poly twin-hump 3D camel facing +x. */
const camelGeometry = mergeGeometries([
  box(0.036, 0.15, 0.036, 0.088, 0.075, -0.038),
  box(0.036, 0.15, 0.036, 0.088, 0.075, 0.038),
  box(0.038, 0.15, 0.036, -0.088, 0.075, -0.038),
  box(0.038, 0.15, 0.036, -0.088, 0.075, 0.038),
  box(0.245, 0.11, 0.115, 0, 0.188, 0),
  new THREE.ConeGeometry(0.056, 0.105, 6).translate(-0.058, 0.292, 0).toNonIndexed(),
  new THREE.ConeGeometry(0.056, 0.11, 6).translate(0.052, 0.295, 0).toNonIndexed(),
  new THREE.BoxGeometry(0.062, 0.145, 0.058).rotateZ(-0.26).translate(0.142, 0.248, 0).toNonIndexed(),
  box(0.105, 0.056, 0.056, 0.196, 0.332, 0),
  box(0.044, 0.042, 0.044, 0.252, 0.324, 0),
  box(0.02, 0.032, 0.02, 0.16, 0.372, -0.02),
  box(0.02, 0.032, 0.02, 0.16, 0.372, 0.02),
  new THREE.BoxGeometry(0.024, 0.085, 0.024).rotateZ(-0.22).translate(-0.134, 0.175, 0).toNonIndexed(),
])!;

/** Caravans: winding S-curved river water ribbon & golden bank bed along one hex edge (-0.5..0.5). */
const riverBankGeometry = mergeGeometries([
  new THREE.BoxGeometry(0.36, 0.024, 0.27).rotateY(-0.105).translate(-0.33, 0, 0.018).toNonIndexed(),
  new THREE.BoxGeometry(0.38, 0.024, 0.27).rotateY(0.2).translate(0, 0, 0).toNonIndexed(),
  new THREE.BoxGeometry(0.36, 0.024, 0.27).rotateY(-0.105).translate(0.33, 0, -0.018).toNonIndexed(),
])!;
const riverRibbonGeometry = mergeGeometries([
  new THREE.BoxGeometry(0.36, 0.02, 0.155).rotateY(-0.105).translate(-0.33, 0, 0.018).toNonIndexed(),
  new THREE.BoxGeometry(0.38, 0.02, 0.155).rotateY(0.2).translate(0, 0, 0).toNonIndexed(),
  new THREE.BoxGeometry(0.36, 0.02, 0.155).rotateY(-0.105).translate(0.33, 0, -0.018).toNonIndexed(),
])!;
const riverBendBankGeometry = new THREE.CylinderGeometry(0.135, 0.145, 0.024, 12);
const riverBendWaterGeometry = new THREE.CylinderGeometry(0.082, 0.088, 0.02, 12);
const oasisBankGeometry = new THREE.CylinderGeometry(0.33, 0.37, 0.02, 16);
const oasisPoolGeometry = new THREE.CylinderGeometry(0.25, 0.26, 0.024, 16);
const oasisTrunkGeometry = mergeGeometries([
  new THREE.CylinderGeometry(0.026, 0.038, 0.15, 6).translate(0, 0.075, 0).toNonIndexed(),
  new THREE.CylinderGeometry(0.022, 0.028, 0.14, 6).rotateZ(-0.16).translate(0.014, 0.21, 0).toNonIndexed(),
  new THREE.CylinderGeometry(0.018, 0.022, 0.13, 6).rotateZ(-0.28).translate(0.042, 0.33, 0).toNonIndexed(),
])!;
const oasisCrownGeometry = mergeGeometries([
  ...[0, 1, 2, 3, 4].map((i) =>
    new THREE.ConeGeometry(0.055, 0.24, 4)
      .scale(0.32, 1, 1)
      .rotateZ(-1.22)
      .translate(0.1, -0.01, 0)
      .rotateY((i * Math.PI * 2) / 5)
      .translate(0.058, 0.395, 0)
      .toNonIndexed(),
  ),
  new THREE.SphereGeometry(0.036, 6, 5).translate(0.058, 0.375, 0).toNonIndexed(),
])!;
/** Flat triangle pointing +x (a bow), `length` long, `width` wide, `thickness` high. */
function bow(width: number, length: number, thickness: number) {
  return prism(width, length, thickness).rotateX(Math.PI / 2).rotateY(Math.PI / 2);
}

const mast = (r: number, h: number, x: number, y: number) => new THREE.CylinderGeometry(r, r, h, 6).translate(x, y, 0).toNonIndexed();

/** A small boat: hull, bow, cabin, mast and sail; bow along +x. */
const shipGeometry = mergeGeometries([
  box(0.4, 0.09, 0.17, 0, 0.045, 0),
  bow(0.17, 0.12, 0.09).translate(0.2, 0.045, 0),
  box(0.12, 0.07, 0.11, -0.11, 0.125, 0),
  mast(0.012, 0.36, 0.04, 0.27),
  box(0.02, 0.22, 0.2, 0.06, 0.3, 0),
])!;
/** The pirate: a bigger, dark ship with two sails. */
const pirateHull = mergeGeometries([
  box(0.56, 0.12, 0.24, 0, 0.06, 0),
  bow(0.24, 0.16, 0.12).translate(0.28, 0.06, 0),
  box(0.16, 0.1, 0.2, -0.2, 0.17, 0),
  mast(0.015, 0.5, 0.08, 0.37),
  mast(0.013, 0.36, -0.1, 0.3),
])!;
const pirateSails = mergeGeometries([box(0.025, 0.3, 0.28, 0.1, 0.4, 0), box(0.022, 0.2, 0.2, -0.08, 0.32, 0)])!;
/** Citadels: menacing black-sail barbarian warship approaching from the outer sea. */
const barbarianHull = mergeGeometries([
  box(0.74, 0.14, 0.28, 0, 0.07, 0),
  bow(0.28, 0.22, 0.14).translate(0.37, 0.07, 0),
  box(0.05, 0.24, 0.05, 0.46, 0.2, 0),
  box(0.22, 0.13, 0.24, -0.26, 0.2, 0),
  mast(0.018, 0.62, 0.12, 0.44),
  mast(0.015, 0.46, -0.14, 0.36),
  box(0.025, 0.025, 0.38, 0.12, 0.58, 0),
  box(0.022, 0.022, 0.28, -0.14, 0.46, 0),
])!;
const barbarianSails = mergeGeometries([
  box(0.028, 0.2, 0.36, 0.14, 0.52, 0),
  box(0.026, 0.16, 0.3, 0.15, 0.35, -0.02),
  box(0.025, 0.24, 0.26, -0.12, 0.39, 0),
  box(0.16, 0.045, 0.02, 0.04, 0.74, 0),
])!;
const barbarianTrim = mergeGeometries([
  box(0.46, 0.055, 0.31, 0.02, 0.13, 0),
  new THREE.OctahedronGeometry(0.065, 0).translate(0.34, 0.22, 0).toNonIndexed(),
])!;
const barbarianRingGeometry = new THREE.RingGeometry(0.5, 0.65, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2);
const seaRingGeometry = new THREE.RingGeometry(0.9, 0.97, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2);
const fogPadGeometry = new THREE.CylinderGeometry(0.92, 0.96, 0.06, 6);
const tokenGeometry = new THREE.CylinderGeometry(0.25, 0.25, 0.05, 24);
const labelGeometry = new THREE.PlaneGeometry(0.5, 0.5).rotateX(-Math.PI / 2);
const sculptedDialLabelGeometry = new THREE.CircleGeometry(0.184, 32).rotateX(-Math.PI / 2);
const harborSignPostGeometry = new THREE.CylinderGeometry(0.013, 0.017, 0.42, 8);
const vertexPlinthRimGeometry = new THREE.CylinderGeometry(0.258, 0.274, 0.014, 6).rotateY(Math.PI / 6);
const vertexPlinthFillGeometry = new THREE.CylinderGeometry(0.228, 0.244, 0.02, 6).rotateY(Math.PI / 6);
const roadPlinthRimGeometry = mergeGeometries([
  box(0.226, 0.014, 0.236, -0.168, 0.007, 0),
  box(0.226, 0.014, 0.236, 0.168, 0.007, 0),
])!;
const roadPlinthFillGeometry = mergeGeometries([
  box(0.214, 0.019, 0.204, -0.168, 0.0095, 0),
  box(0.214, 0.019, 0.204, 0.168, 0.0095, 0),
])!;
const vertexMarkerGeometry = new THREE.CylinderGeometry(0.155, 0.155, 0.052, 20);
const edgeMarkerGeometry = new THREE.BoxGeometry(0.5, 0.05, 0.14);
const tileMarkerGeometry = new THREE.RingGeometry(0.72, 0.86, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2);
const shoalPoolGeometry = new THREE.CircleGeometry(0.35, 20).rotateX(-Math.PI / 2);
const shoalRippleGeometry = mergeGeometries([
  new THREE.RingGeometry(0.17, 0.215, 20).rotateX(-Math.PI / 2).toNonIndexed(),
  new THREE.RingGeometry(0.3, 0.355, 24).rotateX(-Math.PI / 2).toNonIndexed(),
])!;
const leapingFishGeometry = mergeGeometries([
  new THREE.ConeGeometry(0.038, 0.115, 6).rotateZ(-Math.PI / 2).translate(0.055, 0, 0).toNonIndexed(),
  new THREE.ConeGeometry(0.038, 0.135, 6).rotateZ(Math.PI / 2).translate(-0.065, 0, 0).toNonIndexed(),
  new THREE.ConeGeometry(0.05, 0.08, 4).scale(1, 1, 0.28).rotateZ(-Math.PI / 2).translate(-0.15, 0.006, 0).toNonIndexed(),
  new THREE.ConeGeometry(0.024, 0.05, 4).scale(1.2, 1, 0.25).translate(-0.008, 0.045, 0).toNonIndexed(),
])!;

interface Decoration {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  count: number;
  scale: [number, number];
  squash?: number;
  y?: number;
  radius?: [number, number];
  /** Optional cap stacked on each instance (snow on peaks). */
  cap?: { geometry: THREE.BufferGeometry; material: THREE.Material };
}

const DECORATIONS: Record<number, Decoration> = {
  0: { geometry: new THREE.DodecahedronGeometry(0.12, 0), material: std(0x9b4a2a), count: 4, scale: [0.8, 1.2], squash: 0.6 },
  1: { geometry: new THREE.ConeGeometry(0.13, 0.42, 6).translate(0, 0.21, 0), material: std(0x1f5e36), count: 6, scale: [0.75, 1.2] },
  2: { geometry: new THREE.IcosahedronGeometry(0.075, 0).translate(0, 0.06, 0), material: std(0xf7f7f2), count: 4, scale: [0.9, 1.15] },
  3: { geometry: new THREE.ConeGeometry(0.09, 0.22, 5).translate(0, 0.11, 0), material: std(0xc99a2e), count: 5, scale: [0.85, 1.15] },
  4: {
    geometry: new THREE.ConeGeometry(0.28, 0.6, 5).translate(0, 0.3, 0),
    material: std(0x6f747d),
    count: 3,
    scale: [0.75, 1.15],
    cap: { geometry: new THREE.ConeGeometry(0.108, 0.23, 5).translate(0, 0.485, 0), material: std(0xf4f6f8) },
  },
  5: { geometry: new THREE.SphereGeometry(0.25, 8, 5), material: std(0xd8c08a), count: 2, scale: [0.8, 1.2], squash: 0.3 },
  7: {
    geometry: new THREE.OctahedronGeometry(0.1, 0).translate(0, 0.06, 0),
    material: std(0xffcf3a, { metalness: 0.55, roughness: 0.25, emissive: 0x6b4a00 }),
    count: 7,
    scale: [0.8, 1.4],
    squash: 0.75,
  },
  8: {
    geometry: new THREE.DodecahedronGeometry(0.26, 1).translate(0, 0.14, 0),
    material: std(0xdcebf5, { roughness: 0.92, emissive: 0x162b3a }),
    count: 5,
    scale: [0.85, 1.35],
    squash: 0.55,
    y: -0.05,
    radius: [0.06, 0.46],
  },
};

function canvasTexture(draw: (ctx: CanvasRenderingContext2D, size: number) => void, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function numberTexture(n: number, terrainCode?: number) {
  if (terrainCode === undefined) {
    return canvasTexture((ctx, size) => {
      const c = size / 2;
      const red = n === 6 || n === 8;

      const grad = ctx.createRadialGradient(c, c - 14, 14, c, c, 122);
      grad.addColorStop(0, '#fffcf2');
      grad.addColorStop(0.78, '#f9f0da');
      grad.addColorStop(1, '#eadbc0');
      ctx.beginPath();
      ctx.arc(c, c, 124, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(c, c, 115, 0, Math.PI * 2);
      ctx.lineWidth = red ? 4.5 : 3;
      ctx.strokeStyle = red ? 'rgba(198, 34, 40, 0.52)' : 'rgba(148, 108, 42, 0.42)';
      ctx.stroke();

      ctx.fillStyle = red ? '#c62026' : '#181d24';
      ctx.font = `900 ${red ? 124 : 112}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n), c, c - 14);

      const pips = PIPS[n] ?? 0;
      const pipR = red ? 7.8 : 6.8;
      const pipStep = red ? 21 : 19;
      for (let i = 0; i < pips; i++) {
        ctx.beginPath();
        ctx.arc(c + (i - (pips - 1) / 2) * pipStep, c + 64, pipR, 0, Math.PI * 2);
        ctx.fill();
      }
    }, 256);
  }

  const tag = TERRAIN_SHORT_BADGE[terrainCode] ?? '';
  const accentNum =
    terrainCode >= 0 && terrainCode < RESOURCE_COLORS.length
      ? RESOURCE_COLORS[terrainCode]
      : terrainCode === GOLD_TERRAIN
        ? 0xf2b938
        : 0x3d5163;
  const accent = `#${accentNum.toString(16).padStart(6, '0')}`;

  return canvasTexture((ctx, size) => {
    const c = size / 2;
    const red = n === 6 || n === 8;

    if (tag) {
      roundedPill(ctx, c - 46, 22, 92, 44, 22);
      ctx.fillStyle = '#141c24';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = accent;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 28px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(tag, c, 45);
    }

    ctx.fillStyle = red ? '#b8322a' : '#1f2328';
    ctx.font = `900 ${red ? 92 : 84}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), c, 128);

    const pips = PIPS[n] ?? 0;
    for (let i = 0; i < pips; i++) {
      ctx.beginPath();
      ctx.arc(c + (i - (pips - 1) / 2) * 18, 194, 6.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 256);
}

function seatEmblemTexture(owner: number) {
  const sym = SEAT_SYMBOLS[owner] ?? SEAT_SYMBOLS[owner % SEAT_SYMBOLS.length];
  const borderHex = `#${(PLAYER_COLORS[owner] ?? 0xffffff).toString(16).padStart(6, '0')}`;
  return canvasTexture((ctx, size) => {
    const c = size / 2;
    roundedPill(ctx, 10, 20, size - 20, size - 40, (size - 40) / 2);
    ctx.fillStyle = '#090f14';
    ctx.fill();

    roundedPill(ctx, 16, 26, size - 32, size - 52, (size - 52) / 2);
    ctx.fillStyle = '#121b24';
    ctx.fill();
    ctx.lineWidth = 9;
    ctx.strokeStyle = borderHex;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 48px "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols 2", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(sym);
    const y = m.actualBoundingBoxAscent > 0 ? c + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 : c + 17;
    ctx.fillText(sym, c, y);
  }, 128);
}

function roundedPill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function harborTexture(code: number) {
  return canvasTexture((ctx, size) => {
    const c = size / 2;
    const generic = code < 0 || code >= RESOURCE_COLORS.length;
    const accent = generic ? '#3d5163' : `#${RESOURCE_COLORS[code].toString(16).padStart(6, '0')}`;

    // High-contrast dark outer medallion rim + vibrant resource/slate ring + ivory face.
    ctx.beginPath();
    ctx.arc(c, c, 122, 0, Math.PI * 2);
    ctx.fillStyle = '#182028';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(c, c, 111, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(c, c, 92, 0, Math.PI * 2);
    ctx.fillStyle = '#fbf4e2';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#182028';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#182028';
    ctx.font = '900 70px system-ui, -apple-system, sans-serif';
    ctx.fillText(generic ? '3:1' : '2:1', c, 86);

    if (generic) {
      // Golden `?` coin motif for 3:1 generic harbors.
      ctx.beginPath();
      ctx.arc(c, 166, 33, 0, Math.PI * 2);
      ctx.fillStyle = '#f2b938';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#7a4f08';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(c, 166, 25, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255, 248, 220, 0.8)';
      ctx.stroke();

      ctx.fillStyle = '#3a2200';
      ctx.font = '900 44px system-ui, -apple-system, sans-serif';
      ctx.fillText('?', c, 168);
    } else {
      // Vibrant resource-colored pill with high-contrast label (`砖`/`木`/`羊`/`麦`/`矿`).
      roundedPill(ctx, c - 78, 130, 156, 66, 33);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#182028';
      ctx.stroke();

      const darkInk = code === 2 || code === 3;
      ctx.fillStyle = darkInk ? '#182028' : '#fffdf8';
      ctx.font = '900 46px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(RESOURCE_LABELS[code], c, 164);
    }
  }, 256);
}

function fishingTexture(n: number) {
  return canvasTexture((ctx, size) => {
    const c = size / 2;
    const red = n === 6 || n === 8;
    const rimAccent = red ? '#e0483e' : '#35cfe0';
    const ink = red ? '#c92a2a' : '#152938';

    // Crisp pill badge with dark outer silhouette, turquoise/crimson accent rim, and ivory face.
    roundedPill(ctx, 12, 46, size - 24, 164, 82);
    ctx.fillStyle = '#13222e';
    ctx.fill();

    roundedPill(ctx, 21, 55, size - 42, 146, 73);
    ctx.fillStyle = rimAccent;
    ctx.fill();

    roundedPill(ctx, 31, 65, size - 62, 126, 63);
    ctx.fillStyle = '#fbf6e8';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#13222e';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink;
    ctx.font = `900 ${red ? 62 : 58}px system-ui, -apple-system, "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
    ctx.fillText(`🐟 ${n}`, c, 118);

    const pips = PIPS[n] ?? 0;
    ctx.fillStyle = ink;
    for (let i = 0; i < pips; i++) {
      ctx.beginPath();
      ctx.arc(c + (i - (pips - 1) / 2) * 14, 166, 4.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 256);
}

/** High-DPI 2:1 pill badge texture (`512×256`) for Explorers mission sites. */
function missionBadgeTexture(
  label: string,
  opts: { silhouette: string; rimStart: string; rimEnd: string; face: string; innerStroke: string; ink: string },
) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  roundedPill(ctx, 14, 52, 484, 152, 76);
  ctx.fillStyle = opts.silhouette;
  ctx.fill();

  roundedPill(ctx, 24, 62, 464, 132, 66);
  const grad = ctx.createLinearGradient(24, 62, 488, 194);
  grad.addColorStop(0, opts.rimStart);
  grad.addColorStop(1, opts.rimEnd);
  ctx.fillStyle = grad;
  ctx.fill();

  roundedPill(ctx, 35, 73, 442, 110, 55);
  ctx.fillStyle = opts.face;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = opts.innerStroke;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = opts.ink;
  ctx.font = '900 54px system-ui, -apple-system, "Segoe UI Emoji", "Apple Color Emoji", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(label, 256, 130, 412);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** One placed piece; `born` drives the drop-in animation. */
interface Piece {
  x: number;
  z: number;
  angle: number;
  owner: number;
  born: number;
}

export class BoardRenderer {
  /** Called when the renderer switches backend (WebGPU device loss). */
  onBackendChange?: (backend: Backend) => void;
  /** Called when a highlighted spot is clicked or tapped. */
  onPick?: (kind: PickKind, id: number) => void;
  /** Called in workshop mode when a coastal harbor dock or medallion is clicked. */
  onPickHarbor?: (slot: number) => void;
  /** Called in workshop mode when a hex tile is clicked or dragged across. */
  onWorkshopPaintTile?: (tile: number, isDrag: boolean) => void;
  /** Called when the pointer hovers over a board tile (or `null` when leaving tiles / dragging). */
  onHoverTile?: (hover: TileHover | null) => void;

  private _backend: Backend = 'WebGL2';
  private _theme: BoardTheme = 'day';
  private _backdrop: BoardBackdrop = readSavedBackdrop();
  private _ecoMotion = readSavedMotion();
  private _colorblind = isColorblindMode();
  private readonly unsubColorblind: () => void;
  private disposed = false;
  private recovering = false;
  private readonly scene = new THREE.Scene();
  private readonly bgColor = new THREE.Color(SKY);
  private readonly fogObj = new THREE.Fog(SKY, 22, 60);
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.06, 190);
  private readonly controls: OrbitControls;
  private readonly board = new THREE.Group();
  private readonly glbPiecesGroup = new THREE.Group();
  private readonly glbStaticMaterial: THREE.MeshStandardMaterial;
  private readonly glbSheepMaterial: THREE.MeshStandardNodeMaterial;
  private readonly glbTintMaterial: THREE.MeshStandardMaterial;
  private readonly glbTrackMaterial: THREE.MeshStandardMaterial;
  private readonly glbGlowMaterial: THREE.MeshStandardMaterial;
  private readonly glbCoolGlowMaterial: THREE.MeshStandardMaterial;
  private readonly glbVeilMaterial: THREE.MeshStandardMaterial;
  private readonly glbBeamMaterial: THREE.MeshBasicMaterial;
  private readonly smokeMaterial: THREE.MeshStandardMaterial;
  private readonly smokePuffs: THREE.InstancedMesh;
  private pieceModels: PieceModelSet | null = null;
  private tileModels: TileModelSet | null = null;
  private glbRoads: LayeredBatch | null = null;
  private glbBridges: LayeredBatch | null = null;
  private glbBridgeFlags: LayeredBatch | null = null;
  private glbCamels: LayeredBatch | null = null;
  private glbSettlements: LayeredBatch | null = null;
  private glbCities: LayeredBatch | null = null;
  private glbCityFlags: LayeredBatch | null = null;
  private glbMetropolises: LayeredBatch | null = null;
  private glbMetroCrowns: LayeredBatch | null = null;
  private glbKnights: LayeredBatch | null = null;
  private glbKnightBanners: LayeredBatch | null = null;
  private glbKnightBannerFlags: LayeredBatch | null = null;
  private glbKnightCrowns: LayeredBatch | null = null;
  private glbShips: LayeredBatch | null = null;
  private glbResourceBundles: (LayeredBatch | null)[] = [null, null, null, null, null];
  private activeResourceBursts: ResourceBurstInstance[] = [];
  private readonly diceGroup = new THREE.Group();
  private readonly diceMaterial: THREE.MeshStandardMaterial;
  private readonly tabletopProps = new TabletopPropsRig();
  private readonly archipelagoScene = new ArchipelagoSceneRig();
  private moatMaxX = 4.35;
  private moatMaxZ = 4.0;
  private lastDiceFaces: [number, number] = [6, 2];
  private diceTrayGroup: THREE.Group | null = null;
  private diceAnchor: [number, number] = [4.5, 2.9];
  private dieIvoryMesh: THREE.Mesh | null = null;
  private dieCrimsonMesh: THREE.Mesh | null = null;
  private dieEventMesh: THREE.Mesh | null = null;
  private activeDiceSpecs: DiceAnimSpec[] = [];
  private diceAnimStart = -1e9;
  private glbRaidBuoysStatic: THREE.InstancedMesh | null = null;
  private glbRaidBuoysGlow: THREE.InstancedMesh | null = null;
  private raidBuoyFireMat: THREE.MeshBasicMaterial | null = null;
  private barbarianPosValue: number | null = null;
  private barbarianStepsValue = 7;
  private barbarianPennant: THREE.Mesh | null = null;
  private barbarianForePennant: THREE.Mesh | null = null;
  private barbarianFireMat: THREE.MeshBasicMaterial | null = null;
  private barbarianOars: THREE.InstancedMesh | null = null;
  private barbarianOarMounts: BarbarianOarMount[] = [];
  private usingDedicatedBarbarianGlb = false;
  private tileRotorGroups: RotorGroup[] = [];
  private tileSmokeSpots: SmokeSourceSpot[] = [];
  private pastureSheep: THREE.InstancedMesh | null = null;
  private pastureSheepInstBuf: THREE.InstancedInterleavedBuffer | null = null;
  private pastureSheepSpots: PastureSheepSpot[] = [];
  private mountainCarts: LayeredBatch | null = null;
  private mountainCartSpots: MountainCartSpot[] = [];
  private seaBuoys: LayeredBatch | null = null;
  private seaBuoySpots: SeaBuoySpot[] = [];
  private compassNeedles: LayeredBatch | null = null;
  private compassNeedleSpots: CompassNeedleSpot[] = [];
  private bannerGroups: BannerGroup[] = [];
  private harborSkiffs: THREE.InstancedMesh | null = null;
  private harborSkiffSpots: HarborSkiffSpot[] = [];
  private shoalFishGold: THREE.InstancedMesh | null = null;
  private shoalFishSilver: THREE.InstancedMesh | null = null;
  private shoalFishSpots: ShoalFishSpot[] = [];
  private ecoWakeUntil = 0;
  private readonly productionBoosts = new Map<number, number>();
  private readonly roads: THREE.InstancedMesh;
  private readonly bridges: THREE.InstancedMesh;
  private readonly camels: THREE.InstancedMesh;
  private readonly ships: THREE.InstancedMesh;
  private readonly pirate = new THREE.Group();
  private readonly barbarianShip = new THREE.Group();
  private readonly barbarianSailMat: THREE.MeshStandardMaterial;
  private readonly barbarianGlowMat: THREE.MeshStandardMaterial;
  private readonly barbarianRingMat: THREE.MeshBasicMaterial;
  private readonly barbarianRing: THREE.Mesh;
  private readonly settlements: THREE.InstancedMesh;
  private readonly cities: THREE.InstancedMesh;
  private readonly knights: THREE.InstancedMesh;
  private readonly knightBanners: THREE.InstancedMesh;
  private readonly metropolises: THREE.InstancedMesh;
  private readonly vertexPlinthRims: THREE.InstancedMesh;
  private readonly vertexPlinthFills: THREE.InstancedMesh;
  private readonly roadPlinthRims: THREE.InstancedMesh;
  private readonly roadPlinthFills: THREE.InstancedMesh;
  private boardSprites: DampedBoardSprite[] = [];
  private readonly seatEmblems = new THREE.Group();
  private readonly seatEmblemMaterials = new Map<number, THREE.SpriteMaterial>();
  private readonly seatEmblemSprites: THREE.Sprite[] = [];
  private readonly markers: Record<PickKind, THREE.InstancedMesh>;
  private readonly workshopOverlays: THREE.InstancedMesh;
  private readonly robber = new THREE.Group();
  private readonly resizeObserver: ResizeObserver;
  private readonly beach: THREE.Mesh;
  private readonly shallows: THREE.Mesh;
  private readonly skyDome: THREE.Mesh;
  private readonly outerDeckWalnut: THREE.Mesh;
  private readonly outerDeckChart: THREE.Mesh;
  private readonly outerDeckHorizon: THREE.Mesh;
  private readonly walnutDeckMat: THREE.MeshStandardMaterial;
  private readonly chartDeckMat: THREE.MeshStandardMaterial;
  private readonly horizonDeckMat: THREE.MeshStandardMaterial;
  private readonly astrolabeBrassMesh: THREE.Mesh;
  private readonly astrolabePortolanMesh: THREE.Mesh;
  private readonly astrolabeBrassMat: THREE.MeshStandardMaterial;
  private readonly astrolabePortolanMat: THREE.MeshStandardMaterial;
  private readonly innerLagoon: THREE.Mesh;
  private readonly innerLagoonMat: THREE.MeshStandardMaterial;
  private readonly raidChannelHolder = new THREE.Group();
  private readonly raidRimBrassMat: THREE.MeshStandardMaterial;
  private readonly raidRimSlateMat: THREE.MeshStandardMaterial;
  private raidChannelDisposables: { dispose(): void }[] = [];
  private raidChannelKey = '';
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private topology: Topology | null = null;
  private lastBoardData: BoardData | null = null;
  private unionMoatCells: [number, number][] = [];
  private frameEdges: FrameEdgeSpec[] = [];
  private frameJoints: FrameVertexSpec[] = [];
  private frameCompassIndices: number[] = [];
  private tileXZ: [number, number][] = [];
  private vertexXZ: [number, number][] = [];
  private edgeXZ: { x: number; z: number; angle: number }[] = [];
  /** Unit vector pointing out to sea from each harbor slot. */
  private harborOut: [number, number][] = [];
  private harborDockXZ: ([number, number] | null)[] = [];
  /** Tiles on either side of each edge. */
  private edgeTiles: number[][] = [];
  /** Per edge: unit direction towards open water (zero between two sea tiles). */
  private edgeSeaward: [number, number][] = [];
  /** Half extents (world units) of the area that must stay in view. */
  private extent = { x: 6.1, z: 5.45 };
  private readonly numberTextures = new Map<string, THREE.Texture>();
  private readonly harborTextures = new Map<number, THREE.Texture>();
  private readonly fishingTextures = new Map<number, THREE.Texture>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TOP);
  private readonly seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02);
  private readonly pointerNdc = new THREE.Vector2();
  private readonly hitPoint = new THREE.Vector3();
  private renderQueued = false;
  private disposables: { dispose(): void }[] = [];
  private readonly sceneDisposables: { dispose(): void }[] = [];

  // Pieces keyed by spot so new ones can be animated.
  private roadPieces = new Map<number, Piece>();
  private bridgePieces = new Map<number, Piece>();
  private camelPieces = new Map<number, Piece>();
  private shipPieces = new Map<number, Piece>();
  private pirateTile: number | null = null;
  private pirateFrom: [number, number] | null = null;
  private pirateTo: [number, number] | null = null;
  private pirateStart = 0;
  private barbarianFrom: [number, number] | null = null;
  private barbarianTo: [number, number] | null = null;
  private barbarianYaw = -0.6;
  private barbarianStart = 0;
  private barbarianWarning = false;
  private barbarianPulseStart = -1e9;
  private buildingPieces = new Map<number, Piece & { city: boolean }>();
  private knightPieces = new Map<number, Piece & { level: number; active: boolean }>();
  private metropolisPieces: { vertex: number; x: number; z: number; angle: number; track: number }[] = [];
  private robberFrom: [number, number] | null = null;
  private robberTo: [number, number] = [0, 0];
  private robberStart = 0;

  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  /** Camera distance that frames the island; user zoom is kept relative to it. */
  private fitDistance = 0;
  private highlights: Highlights | null = null;
  private workshopState: WorkshopInteractiveState | null = null;
  private workshopPainting = false;
  private lastWorkshopTile = -1;
  private hovered = -1;
  private hoveredTile = -1;
  private hoveredHarbor = -1;
  private dragging = false;
  private pointerDown: { x: number; y: number; t: number } | null = null;

  /** `forceWebGL` skips WebGPU (also available as `?renderer=webgl`). */
  static async create(container: HTMLElement, forceWebGL = false) {
    const renderer = createRenderer(forceWebGL);
    await renderer.init();
    return new BoardRenderer(container, renderer);
  }

  private constructor(
    private readonly container: HTMLElement,
    private renderer: THREE.WebGPURenderer,
  ) {
    this.attachRenderer(renderer);

    this.scene.background = this.bgColor;
    this.scene.fog = this.fogObj;

    // Bound to the container (not the canvas) so a renderer swap keeps input working.
    this.controls = new OrbitControls(this.camera, container);
    this.controls.enableDamping = true;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;
    this.controls.zoomSpeed = 1.2;
    this.controls.minPolarAngle = 0.15;
    this.controls.maxPolarAngle = 1.32;
    this.controls.addEventListener('change', () => {
      this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, -0.05, TOP + 0.35);
      this.wakeEco(4500);
      this.requestRender();
    });

    this.hemiLight = new THREE.HemisphereLight(0xdff3ff, 0x2d4a3a, 1.3);
    this.scene.add(this.hemiLight);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(-6, 12, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 30 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.016;
    this.scene.add(sun);
    this.sun = sun;

    const rim = new THREE.DirectionalLight(0x5b8cff, 0);
    rim.position.set(7, 6, -6);
    rim.castShadow = false;
    this.scene.add(rim);
    this.rimLight = rim;

    const skyDomeGeo = buildSkyDomeGeometry();
    const skyDomeMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(skyDomeGeo, skyDomeMat);
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -10;

    const outerDeckGeo = buildOuterDeckGeometry(false);
    const outerOceanGeo = buildOuterDeckGeometry(true);
    const walnutTex = getWalnutWoodTextures();
    this.walnutDeckMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: walnutTex.map,
      bumpMap: walnutTex.bump,
      bumpScale: 0.012,
      vertexColors: true,
      roughness: 0.46,
      metalness: 0.04,
    });
    this.chartDeckMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: getPortolanChartTexture(),
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.02,
    });
    this.horizonDeckMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: getHorizonOceanTexture(),
      vertexColors: true,
      roughness: 0.28,
      metalness: 0.08,
    });
    this.outerDeckWalnut = new THREE.Mesh(outerDeckGeo, this.walnutDeckMat);
    this.outerDeckChart = new THREE.Mesh(outerDeckGeo, this.chartDeckMat);
    this.outerDeckHorizon = new THREE.Mesh(outerOceanGeo, this.horizonDeckMat);
    for (const dm of [this.outerDeckWalnut, this.outerDeckChart, this.outerDeckHorizon]) {
      dm.receiveShadow = true;
    }

    const astrolabeGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.astrolabeBrassMat = new THREE.MeshStandardMaterial({
      color: 0xf4cf7b,
      map: getAstrolabeOverlayTexture('brass'),
      transparent: true,
      opacity: 0.88,
      roughness: 0.26,
      metalness: 0.8,
      depthWrite: false,
    });
    this.astrolabePortolanMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: getAstrolabeOverlayTexture('portolan'),
      transparent: true,
      opacity: 0.86,
      roughness: 0.56,
      metalness: 0.22,
      depthWrite: false,
    });
    this.astrolabeBrassMesh = new THREE.Mesh(astrolabeGeo, this.astrolabeBrassMat);
    this.astrolabeBrassMesh.position.y = -0.146;
    this.astrolabeBrassMesh.scale.set(22, 1, 22);
    this.astrolabeBrassMesh.receiveShadow = true;
    this.astrolabePortolanMesh = new THREE.Mesh(astrolabeGeo, this.astrolabePortolanMat);
    this.astrolabePortolanMesh.position.y = -0.146;
    this.astrolabePortolanMesh.scale.set(22, 1, 22);
    this.astrolabePortolanMesh.receiveShadow = true;

    this.innerLagoonMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: getWaterCausticTexture(),
      vertexColors: true,
      roughness: 0.24,
      metalness: 0.08,
    });
    this.innerLagoon = new THREE.Mesh(new THREE.BufferGeometry(), this.innerLagoonMat);
    this.innerLagoon.receiveShadow = true;

    this.raidRimBrassMat = new THREE.MeshStandardMaterial({
      color: 0xdca84a,
      roughness: 0.28,
      metalness: 0.82,
    });
    this.raidRimSlateMat = new THREE.MeshStandardMaterial({
      color: 0xd9cbb4,
      roughness: 0.52,
      metalness: 0.12,
    });
    this.raidChannelHolder.visible = false;

    const beachMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02,
    });
    this.beach = new THREE.Mesh(new THREE.BufferGeometry(), beachMaterial);
    this.beach.position.y = 0;
    this.beach.receiveShadow = true;
    const shallowsMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.28,
      metalness: 0.06,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    this.shallows = new THREE.Mesh(new THREE.BufferGeometry(), shallowsMaterial);
    this.shallows.position.y = 0;
    this.shallows.receiveShadow = false;
    this.shallows.renderOrder = 1;
    this.scene.add(
      this.skyDome,
      this.outerDeckWalnut,
      this.outerDeckChart,
      this.outerDeckHorizon,
      this.astrolabeBrassMesh,
      this.astrolabePortolanMesh,
      this.tabletopProps.root,
      this.archipelagoScene.root,
      this.innerLagoon,
      this.raidChannelHolder,
      this.shallows,
      this.beach,
      this.board,
      this.glbPiecesGroup,
    );

    this.glbStaticMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.12,
      side: THREE.DoubleSide,
    });
    this.glbSheepMaterial = createSheepNodeMaterial();
    this.glbTintMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.34,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    this.glbTrackMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.24,
      metalness: 0.28,
      emissive: 0x222222,
      emissiveIntensity: 0.42,
      side: THREE.DoubleSide,
    });
    this.glbGlowMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.2,
      metalness: 0.0,
      emissive: 0xffa640,
      emissiveIntensity: 0.55,
      side: THREE.DoubleSide,
    });
    this.glbCoolGlowMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.16,
      metalness: 0.06,
      emissive: 0x24c4ff,
      emissiveIntensity: 0.55,
      side: THREE.DoubleSide,
    });
    this.glbVeilMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.0,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.glbBeamMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff0c2,
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.smokeMaterial = new THREE.MeshStandardMaterial({
      color: 0xf5f1e8,
      emissive: 0x2b2824,
      roughness: 0.92,
      metalness: 0.0,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.smokePuffs = this.instanced(smokePuffGeometry, this.smokeMaterial, (MAX_SPOTS + 48) * SMOKE_PUFFS_PER_CHIMNEY);
    this.smokePuffs.castShadow = this.smokePuffs.receiveShadow = false;
    this.diceMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.28,
      metalness: 0.16,
    });
    const fbTray = buildFallbackDiceTray();
    this.diceTrayGroup = fbTray.group;
    const fbDieGeo = new THREE.BoxGeometry(0.21, 0.21, 0.21);
    const fbIvoryMat = new THREE.MeshStandardMaterial({ color: 0xf7f0df, roughness: 0.32, metalness: 0.08 });
    const fbCrimsonMat = new THREE.MeshStandardMaterial({ color: 0xb52b31, roughness: 0.34, metalness: 0.1 });
    this.dieIvoryMesh = new THREE.Mesh(fbDieGeo, fbIvoryMat);
    this.dieCrimsonMesh = new THREE.Mesh(fbDieGeo, fbCrimsonMat);
    this.dieIvoryMesh.castShadow = this.dieIvoryMesh.receiveShadow = true;
    this.dieCrimsonMesh.castShadow = this.dieCrimsonMesh.receiveShadow = true;
    this.diceGroup.add(fbTray.group, this.dieIvoryMesh, this.dieCrimsonMesh);
    this.diceGroup.visible = false;
    this.sceneDisposables.push(...fbTray.disposables, fbDieGeo, fbIvoryMat, fbCrimsonMat);
    this.glbPiecesGroup.add(this.smokePuffs, this.diceGroup);

    this.applyTheme(readSavedTheme());

    const pieceMaterial = std(0xffffff, { roughness: 0.6 });
    const plinthRimMaterial = new THREE.MeshStandardMaterial({
      color: 0x1d232b,
      roughness: 0.46,
      metalness: 0.36,
    });
    const plinthFillMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.05,
    });
    const camelMaterial = std(0xdba23a, { roughness: 0.58, metalness: 0.12, emissive: 0x3b2504 });
    const goldMaterial = std(0xffcf3a, { metalness: 0.5, roughness: 0.3, emissive: 0x5c3d00 });
    const metroMaterial = std(0xffffff, { metalness: 0.45, roughness: 0.3, emissive: 0x2b2000 });
    this.roads = this.instanced(roadGeometry, pieceMaterial, MAX_SPOTS, true);
    this.bridges = this.instanced(bridgeGeometry, pieceMaterial, MAX_SPOTS, true);
    this.camels = this.instanced(camelGeometry, camelMaterial, MAX_SPOTS);
    this.ships = this.instanced(shipGeometry, pieceMaterial, MAX_SPOTS, true);
    this.scene.add(this.ships);
    this.settlements = this.instanced(settlementGeometry, pieceMaterial, MAX_SPOTS, true);
    this.cities = this.instanced(cityGeometry, pieceMaterial, MAX_SPOTS, true);
    this.knights = this.instanced(knightGeometry, pieceMaterial, MAX_SPOTS, true);
    this.knightBanners = this.instanced(knightBannerGeometry, goldMaterial, MAX_SPOTS);
    this.metropolises = this.instanced(metropolisGeometry, metroMaterial, 6, true);
    this.vertexPlinthRims = this.instanced(vertexPlinthRimGeometry, plinthRimMaterial, MAX_SPOTS);
    this.vertexPlinthFills = this.instanced(vertexPlinthFillGeometry, plinthFillMaterial, MAX_SPOTS, true);
    this.roadPlinthRims = this.instanced(roadPlinthRimGeometry, plinthRimMaterial, MAX_SPOTS);
    this.roadPlinthFills = this.instanced(roadPlinthFillGeometry, plinthFillMaterial, MAX_SPOTS, true);
    this.vertexPlinthRims.castShadow = this.roadPlinthRims.castShadow = false;
    this.vertexPlinthFills.castShadow = this.roadPlinthFills.castShadow = false;
    this.seatEmblems.visible = this._colorblind;
    this.scene.add(
      this.roadPlinthRims,
      this.roadPlinthFills,
      this.vertexPlinthRims,
      this.vertexPlinthFills,
      this.roads,
      this.bridges,
      this.camels,
      this.settlements,
      this.cities,
      this.knights,
      this.knightBanners,
      this.metropolises,
      this.seatEmblems,
    );
    this.unsubColorblind = onColorblindChange((on) => this.applyColorblind(on));

    const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false });
    this.markers = {
      vertex: this.instanced(vertexMarkerGeometry, markerMaterial, MAX_SPOTS, true),
      edge: this.instanced(edgeMarkerGeometry, markerMaterial, MAX_SPOTS, true),
      tile: this.instanced(tileMarkerGeometry, markerMaterial, MAX_SPOTS, true),
    };
    for (const m of Object.values(this.markers)) {
      m.castShadow = m.receiveShadow = false;
      m.renderOrder = 10;
      this.scene.add(m);
    }
    const workshopOverlayMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.workshopOverlays = this.instanced(tileMarkerGeometry, workshopOverlayMaterial, MAX_SPOTS, true);
    this.workshopOverlays.castShadow = this.workshopOverlays.receiveShadow = false;
    this.workshopOverlays.renderOrder = 11;
    this.scene.add(this.workshopOverlays);

    const robberMaterial = std(0x2d2d33, { roughness: 0.5 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.13, 0.3, 10).translate(0, 0.15, 0), robberMaterial);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 8).translate(0, 0.36, 0), robberMaterial);
    body.castShadow = head.castShadow = true;
    this.robber.add(body, head);
    this.scene.add(this.robber);

    const pirateHullMat = std(0x24242b, { roughness: 0.6 });
    const pirateSailMat = std(0x3b3b44, { roughness: 0.8 });
    const hull = new THREE.Mesh(pirateHull, pirateHullMat);
    const sails = new THREE.Mesh(pirateSails, pirateSailMat);
    hull.castShadow = sails.castShadow = true;
    this.pirate.add(hull, sails);
    this.pirate.visible = false;
    this.scene.add(this.pirate);

    const bHullMat = std(0x18161c, { roughness: 0.62 });
    this.barbarianSailMat = std(0x221c24, { roughness: 0.78, side: THREE.DoubleSide });
    this.barbarianGlowMat = std(0xc92a2a, { roughness: 0.35, emissive: 0x7a0c12, emissiveIntensity: 0.35 });
    this.barbarianRingMat = new THREE.MeshBasicMaterial({
      color: 0xe53935,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const bHull = new THREE.Mesh(barbarianHull, bHullMat);
    const bSails = new THREE.Mesh(barbarianSails, this.barbarianSailMat);
    const bTrim = new THREE.Mesh(barbarianTrim, this.barbarianGlowMat);
    this.barbarianRing = new THREE.Mesh(barbarianRingGeometry, this.barbarianRingMat);
    this.barbarianRing.position.y = 0.02;
    this.barbarianRing.visible = false;
    bHull.castShadow = bSails.castShadow = bTrim.castShadow = true;
    this.barbarianShip.add(bHull, bSails, bTrim, this.barbarianRing);
    this.barbarianShip.visible = false;
    this.scene.add(this.barbarianShip);

    this.sceneDisposables.push(
      skyDomeGeo,
      skyDomeMat,
      outerDeckGeo,
      outerOceanGeo,
      astrolabeGeo,
      this.walnutDeckMat,
      this.chartDeckMat,
      this.horizonDeckMat,
      this.astrolabeBrassMat,
      this.astrolabePortolanMat,
      this.innerLagoonMat,
      this.raidRimBrassMat,
      this.raidRimSlateMat,
      beachMaterial,
      shallowsMaterial,
      workshopOverlayMaterial,
      this.workshopOverlays,
      this.glbStaticMaterial,
      this.glbSheepMaterial,
      this.glbTintMaterial,
      this.glbTrackMaterial,
      this.glbGlowMaterial,
      this.glbCoolGlowMaterial,
      this.glbVeilMaterial,
      this.glbBeamMaterial,
      this.diceMaterial,
      this.smokeMaterial,
      this.smokePuffs,
      pieceMaterial,
      plinthRimMaterial,
      plinthFillMaterial,
      camelMaterial,
      goldMaterial,
      metroMaterial,
      markerMaterial,
      robberMaterial,
      body.geometry,
      head.geometry,
      pirateHullMat,
      pirateSailMat,
      bHullMat,
      this.barbarianSailMat,
      this.barbarianGlowMat,
      this.barbarianRingMat,
      this.vertexPlinthRims,
      this.vertexPlinthFills,
      this.roadPlinthRims,
      this.roadPlinthFills,
      this.roads,
      this.bridges,
      this.camels,
      this.ships,
      this.settlements,
      this.cities,
      this.knights,
      this.knightBanners,
      this.metropolises,
      ...Object.values(this.markers),
    );

    container.addEventListener('pointermove', this.onPointerMove);
    container.addEventListener('pointerdown', this.onPointerDown);
    container.addEventListener('pointerup', this.onPointerUp);
    container.addEventListener('pointerleave', this.onPointerLeave);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.wakeEco();

    // Progressive non-blocking 3D asset upgrade: procedural meshes render on frame 1,
    // then sculpted meshopt `.glb` packs hot-swap seamlessly in the background.
    void loadPieceModels().then((models) => {
      if (!models || this.disposed) return;
      this.applyPieceModels(models);
    });
    void loadTileModels().then((models) => {
      if (!models || this.disposed) return;
      this.tileModels = models;
      if (this.lastBoardData && this.topology) {
        this.updateBoard(this.lastBoardData);
      }
      this.wakeEco();
      this.requestRender();
    });
  }

  get backend(): Backend {
    return this._backend;
  }

  get theme(): BoardTheme {
    return this._theme;
  }

  get backdrop(): BoardBackdrop {
    return this._backdrop;
  }

  get ecoMotion(): boolean {
    return this._ecoMotion;
  }

  get colorblind(): boolean {
    return this._colorblind;
  }

  /** Switches the 3D board lighting & atmosphere theme, persists preference, and queues one frame. */
  setTheme(theme: BoardTheme): void {
    this.applyTheme(theme);
    saveTheme(theme);
    this.wakeEco();
    this.requestRender();
  }

  /** Switches the outer 3D environment (`walnut` desk, `chart` portolan vellum, or `horizon` ocean). */
  setBackdrop(backdrop: BoardBackdrop): void {
    if (this._backdrop === backdrop) return;
    this._backdrop = backdrop;
    saveBackdrop(backdrop);
    this.applyTheme(this._theme);
    this.syncRaidChannelVisibility();
    this.wakeEco();
    this.requestRender();
  }

  /** Enables or disables miniature eco-animations (windmills, flags, smoke, ship swell). */
  setEcoMotion(enabled: boolean): void {
    const next = Boolean(enabled);
    this._ecoMotion = next;
    saveMotion(next);
    if (next) this.wakeEco();
    else this.ecoWakeUntil = 0;
    this.updatePieces(performance.now());
    this.requestRender();
  }

  /** Triggers a lively production burst on tiles that just yielded resources. */
  pulseProduction(tiles: readonly number[]): void {
    if (!tiles.length || !this._ecoMotion) return;
    const now = performance.now();
    for (const t of tiles) {
      if (t >= 0) this.productionBoosts.set(t, now);
    }
    this.wakeEco();
    this.requestRender();
  }

  /** Launches sculpted 3D miniature resource bundles (`Res_Brick..Res_Ore`) arcing from producing hexes toward the winning player's settlements. */
  spawnResourceBursts(items: readonly { tile: number; seat: number; resource: number }[]): void {
    if (!items.length || !this._ecoMotion || !this.pieceModels) return;
    const now = performance.now();
    const perTileCount = new Map<number, number>();
    const topo = this.topology;

    for (const item of items) {
      const { tile, seat, resource } = item;
      if (resource < 0 || resource >= 5 || tile < 0 || tile >= this.tileXZ.length) continue;
      if (!this.glbResourceBundles[resource]?.static) continue;

      const idxOnTile = perTileCount.get(tile) ?? 0;
      perTileCount.set(tile, idxOnTile + 1);

      const [tx, tz] = this.tileXZ[tile];
      const spreadAng = idxOnTile * 2.15 + resource * 1.1;
      const fromX = tx + Math.cos(spreadAng) * 0.24;
      const fromZ = tz + Math.sin(spreadAng) * 0.24;

      let toX = tx + 1.05;
      let toZ = tz - 0.55;
      if (topo) {
        const corners = topo.tileVertices.subarray(tile * 6, tile * 6 + 6);
        let bestV = -1;
        for (let k = 0; k < corners.length; k++) {
          const b = this.buildingPieces.get(corners[(k + idxOnTile) % corners.length]);
          if (b && b.owner === seat) {
            bestV = corners[(k + idxOnTile) % corners.length];
            break;
          }
        }
        if (bestV >= 0 && this.vertexXZ[bestV]) {
          const [vx, vz] = this.vertexXZ[bestV];
          toX = vx + 0.26;
          toZ = vz - 0.18;
        }
      }

      if (this.activeResourceBursts.length >= RESOURCE_BURST_CAP * 5) {
        this.activeResourceBursts.shift();
      }
      this.activeResourceBursts.push({
        resource,
        fromX,
        fromZ,
        toX,
        toZ,
        startMs: now + Math.min(260, idxOnTile * 55),
        spinSpeed: 5.2 + (idxOnTile % 3) * 0.85,
        yaw0: spreadAng,
        arcHeight: 0.72 + (idxOnTile % 3) * 0.1,
      });
    }

    if (this.activeResourceBursts.length) {
      this.wakeEco();
      this.requestRender();
    }
  }

  /** Resets OrbitControls target & camera back to the canonical framing angle. */
  resetView(): void {
    this.controls.target.set(0, 0, 0);
    this.camera.position.copy(CAMERA_DIR).multiplyScalar(this.fitDistance || 14);
    this.controls.update();
    this.wakeEco();
    this.requestRender();
  }

  /** Zooms in (`factor < 1`, e.g. `0.72`) or out (`factor > 1`, e.g. `1.38`) around `controls.target`. */
  zoomBy(factor: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const curDist = offset.length();
    if (curDist <= 1e-4) return;
    const minD = this.controls.minDistance || 1.35;
    const maxD = this.controls.maxDistance || (this.fitDistance || 14) * 1.65;
    const nextDist = THREE.MathUtils.clamp(curDist * factor, minD, maxD);
    this.camera.position.copy(this.controls.target).addScaledVector(offset.normalize(), nextDist);
    this.controls.update();
    this.wakeEco();
    this.requestRender();
  }

  /** Enables or updates interactive 3D Map Workshop painting & conflict warning rings. */
  setWorkshopState(state: WorkshopInteractiveState | null): void {
    this.workshopState = state && state.enabled ? state : null;
    if (!this.workshopState) {
      this.workshopPainting = false;
      this.lastWorkshopTile = -1;
      this.hoveredHarbor = -1;
      this.controls.enabled = true;
      this.container.style.cursor = '';
    }
    this.updateWorkshopOverlays();
    this.requestRender();
  }

  private frameOuterProjection(dx: number, dz: number): number {
    let best = 0;
    for (const jt of this.frameJoints) {
      const proj = jt.x * dx + jt.z * dz;
      if (proj > best) best = proj;
    }
    return best;
  }

  /** Places the 3D dice tray in the wide-open foreground SE (or SW) ocean outside both the sand beach, harbors, and moat frame. */
  private findClearDiceSeaSpot(): [number, number] {
    const dirs = [
      [0.82, 0.5724],
      [-0.82, 0.5724],
    ] as const;
    const terrain = this.lastBoardData?.terrain;
    const blockedSet = new Set([
      ...(this.lastBoardData?.pirateLairs ?? []),
      ...(this.lastBoardData?.deepShoals ?? []),
    ]);

    let chosen: [number, number] = [5.1, 3.45];
    let bestScore = Infinity;
    for (const [dx, dz] of dirs) {
      let coastProj = 2.6;
      for (let t = 0; t < this.tileXZ.length; t++) {
        if (terrain && terrain[t] === SEA_TERRAIN && !blockedSet.has(t)) continue;
        const [tx, tz] = this.tileXZ[t];
        const proj = tx * dx + tz * dz;
        if (proj > coastProj) coastProj = proj;
      }
      const frameProj = this.frameOuterProjection(dx, dz);
      const dist = Math.max(coastProj + 2.08, frameProj > 0 ? frameProj + 1.02 : 0);
      if (dist < bestScore) {
        bestScore = dist;
        chosen = [dx * dist, dz * dist];
      }
    }
    return chosen;
  }

  private isTabletopBackdrop(): boolean {
    return this._backdrop === 'walnut' || this._backdrop === 'chart';
  }

  /** Stations the octagonal dice tray & resting 3D dice permanently on the SE tabletop (`walnut` / `chart`). */
  private parkRestingDiceOnTable(): void {
    if (this.activeDiceSpecs.length > 0) return;
    if (!this.isTabletopBackdrop() || !this.topology || !this.dieIvoryMesh || !this.dieCrimsonMesh) {
      this.diceGroup.visible = false;
      return;
    }
    const [anchorX, anchorZ] = this.findClearDiceSeaSpot();
    this.diceAnchor = [anchorX, anchorZ];
    const trayScale = 1.32;
    const trayY = -0.148;
    const dieScale = this.diceTrayGroup ? 1.34 : 1.48;
    const yFloor = this.diceTrayGroup ? trayY + 0.032 * trayScale : -0.132;
    if (this.diceTrayGroup) {
      this.diceTrayGroup.position.set(anchorX, trayY, anchorZ);
      this.diceTrayGroup.scale.setScalar(trayScale);
      this.diceTrayGroup.visible = true;
    }
    const placeDie = (mesh: THREE.Mesh, face: number, ox: number, oz: number, yaw: number) => {
      const qRest = dieFaceUpQuat(face, yaw);
      const mRot = new THREE.Matrix4().makeRotationFromQuaternion(qRest);
      const me = mRot.elements;
      const supportY = 0.084 * (Math.abs(me[1]) + Math.abs(me[5]) + Math.abs(me[9])) + 0.026;
      mesh.position.set(anchorX + ox, yFloor + supportY * dieScale, anchorZ + oz);
      mesh.quaternion.copy(qRest);
      mesh.scale.setScalar(dieScale);
      mesh.visible = true;
    };
    placeDie(this.dieIvoryMesh, this.lastDiceFaces[0], -0.26, -0.02, 0.28);
    placeDie(this.dieCrimsonMesh, this.lastDiceFaces[1], 0.26, 0.04, -0.34);
    if (this.dieEventMesh) this.dieEventMesh.visible = false;
    this.diceGroup.visible = true;
  }

  /** Updates 3D bank resource/dev card stack heights & Longest Road / Largest Army plaques. */
  setTabletopState(state: TabletopState | null): void {
    this.tabletopProps.setState(state);
    this.requestRender();
  }

  /** Projects a 3D bank resource slot (`0..4`, or `5` for dev deck) into container CSS pixels. */
  projectBankSlot(slotIndex: number): { x: number; y: number } | null {
    if (!this.isTabletopBackdrop()) return null;
    const world = this.tabletopProps.bankSlotWorldPosition(slotIndex);
    const v = world.project(this.camera);
    return {
      x: ((v.x + 1) / 2) * this.container.clientWidth,
      y: ((1 - v.y) / 2) * this.container.clientHeight,
    };
  }

  /** Tosses sculpted 3D Ivory & Crimson pip dice (plus Citadels' Event Die) onto the octagonal walnut & crimson-leather `Ritual_DiceTray`. */
  roll3DDice(d1: number, d2: number, opts?: { citadels?: boolean; barbarianEvent?: boolean }): void {
    if (!this.dieIvoryMesh || !this.dieCrimsonMesh) return;
    const f1 = Math.max(1, Math.min(6, d1 | 0));
    const f2 = Math.max(1, Math.min(6, d2 | 0));
    this.lastDiceFaces = [f1, f2];
    const seed = f1 * 13 + f2 * 29 + Math.floor(performance.now() * 0.01);
    const rand = prng(seed);

    const [anchorX, anchorZ] = this.findClearDiceSeaSpot();
    this.diceAnchor = [anchorX, anchorZ];
    const hasTray = Boolean(this.diceTrayGroup);
    const spreadX = hasTray ? 0.27 : 0.34;
    const eventZ = hasTray ? 0.26 : 0.54;
    const mainZ = hasTray ? (opts?.citadels ? -0.15 : 0.0) : 0.0;
    const edgeSign = anchorX >= 0 ? 1 : -1;

    if (this.diceTrayGroup) {
      this.diceTrayGroup.position.set(anchorX, WATER - 0.005, anchorZ);
      this.diceTrayGroup.scale.setScalar(1.32);
      this.diceTrayGroup.visible = true;
    }

    const specs: DiceAnimSpec[] = [
      {
        mesh: this.dieIvoryMesh,
        fromX: anchorX + edgeSign * 0.95,
        fromZ: anchorZ + 0.88,
        toX: anchorX - spreadX + (rand() - 0.5) * 0.04,
        toZ: anchorZ + mainZ + (rand() - 0.5) * 0.04,
        qRest: dieFaceUpQuat(f1, (rand() - 0.5) * 0.9),
        spinAxis1: new THREE.Vector3(1, 0.22, 0.15).normalize(),
        spinAxis2: new THREE.Vector3(0.18, 0.35, 1).normalize(),
        tiltAxis: new THREE.Vector3(0.8, 0, -0.6).normalize(),
        delayMs: 0,
      },
      {
        mesh: this.dieCrimsonMesh,
        fromX: anchorX + edgeSign * 1.28,
        fromZ: anchorZ + 0.96,
        toX: anchorX + spreadX + (rand() - 0.5) * 0.04,
        toZ: anchorZ + mainZ + 0.03 + (rand() - 0.5) * 0.04,
        qRest: dieFaceUpQuat(f2, (rand() - 0.5) * 0.9),
        spinAxis1: new THREE.Vector3(-0.38, 1, 0.24).normalize(),
        spinAxis2: new THREE.Vector3(1, 0.12, -0.48).normalize(),
        tiltAxis: new THREE.Vector3(-0.7, 0, -0.7).normalize(),
        delayMs: 36,
      },
    ];

    if (opts?.citadels && this.dieEventMesh) {
      const eventFaces = opts.barbarianEvent ? ([1, 3, 6] as const) : ([2, 4, 5] as const);
      const ef = eventFaces[(f1 + f2) % 3];
      specs.push({
        mesh: this.dieEventMesh,
        fromX: anchorX + edgeSign * 1.12,
        fromZ: anchorZ + 1.22,
        toX: anchorX + (rand() - 0.5) * 0.04,
        toZ: anchorZ + eventZ,
        qRest: dieFaceUpQuat(ef, (rand() - 0.5) * 0.85),
        spinAxis1: new THREE.Vector3(0.7, -0.68, 0.22).normalize(),
        spinAxis2: new THREE.Vector3(0.24, 0.48, 1).normalize(),
        tiltAxis: new THREE.Vector3(-0.6, 0, 0.8).normalize(),
        delayMs: 68,
      });
      this.dieEventMesh.visible = true;
    } else if (this.dieEventMesh) {
      this.dieEventMesh.visible = false;
    }

    this.dieIvoryMesh.visible = true;
    this.dieCrimsonMesh.visible = true;
    this.activeDiceSpecs = specs;
    this.diceAnimStart = performance.now();
    this.diceGroup.visible = true;
    this.wakeEco();
    this.requestRender();
  }

  private wakeEco(durationMs = ECO_ACTIVE_WINDOW_MS): void {
    if (!this._ecoMotion) return;
    this.ecoWakeUntil = Math.max(this.ecoWakeUntil, performance.now() + durationMs);
  }

  /** Enables or disables colorblind-friendly terrain tags & seat-symbol emblems, queuing one frame. */
  setColorblind(enabled: boolean): void {
    const next = Boolean(enabled);
    setColorblindMode(next);
    this.applyColorblind(next);
  }

  private applyColorblind(enabled: boolean): void {
    if (this._colorblind === enabled) return;
    this._colorblind = enabled;
    this.seatEmblems.visible = enabled;
    if (this.lastBoardData && this.topology) {
      this.updateBoard(this.lastBoardData);
    }
    this.updatePieces(performance.now());
    this.requestRender();
  }

  private applyTheme(theme: BoardTheme): void {
    this._theme = theme;
    const cfg = THEME_CONFIGS[theme];
    const atm = BACKDROP_ATMOSPHERES[this._backdrop][theme];
    this.bgColor.setHex(atm.skyZenith);
    this.scene.background = this.bgColor;
    this.fogObj.color.setHex(atm.fogColor);
    updateSkyDomeColors(this.skyDome.geometry, atm);

    this.outerDeckWalnut.visible = this._backdrop === 'walnut';
    this.outerDeckChart.visible = this._backdrop === 'chart';
    this.outerDeckHorizon.visible = this._backdrop === 'horizon' || this._backdrop === 'archipelago';
    this.tabletopProps.applyTheme(theme, this.isTabletopBackdrop());
    this.archipelagoScene.applyTheme(theme, this._backdrop === 'archipelago');
    this.parkRestingDiceOnTable();
    this.walnutDeckMat.color.setHex(atm.deckTint);
    this.chartDeckMat.color.setHex(atm.deckTint);
    this.horizonDeckMat.color.setHex(atm.deckTint);

    this.astrolabeBrassMesh.visible = this._backdrop === 'walnut';
    this.astrolabePortolanMesh.visible = this._backdrop === 'chart';
    this.astrolabeBrassMat.color.setHex(atm.inlayColor);
    this.astrolabeBrassMat.opacity = atm.inlayOpacity;
    this.astrolabePortolanMat.color.setHex(atm.inlayColor);
    this.astrolabePortolanMat.opacity = atm.inlayOpacity;

    this.hemiLight.color.setHex(cfg.hemiSky);
    this.hemiLight.groundColor.setHex(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;
    this.sun.color.setHex(cfg.sunColor);
    this.sun.intensity = cfg.sunIntensity;
    this.sun.position.set(cfg.sunPos[0], cfg.sunPos[1], cfg.sunPos[2]);
    this.rimLight.color.setHex(cfg.rimColor);
    this.rimLight.intensity = cfg.rimIntensity;
    this.rimLight.position.set(cfg.rimPos[0], cfg.rimPos[1], cfg.rimPos[2]);
    const glowCfg = THEME_GLOW[theme];
    this.glbGlowMaterial.emissive.setHex(glowCfg.emissive);
    this.glbGlowMaterial.emissiveIntensity = glowCfg.intensity;
    this.glbCoolGlowMaterial.emissive.setHex(glowCfg.coolEmissive);
    this.glbCoolGlowMaterial.emissiveIntensity = glowCfg.coolIntensity;
    this.glbVeilMaterial.color.setHex(glowCfg.veilColor);
    this.glbBeamMaterial.color.setHex(glowCfg.beamColor);
    this.glbBeamMaterial.opacity = glowCfg.beamOpacity;
    this.smokeMaterial.color.setHex(glowCfg.smokeColor);
    this.smokeMaterial.emissive.setHex(glowCfg.smokeEmissive);
    this.smokeMaterial.opacity = glowCfg.smokeOpacity;
    this.rebuildInnerLagoon();
    this.updateFogBounds();
  }

  private rebuildInnerLagoon(): void {
    if (!this.unionMoatCells.length) return;
    const terrain = this.lastBoardData?.terrain;
    const landCenters: [number, number][] = [];
    for (let t = 0; t < this.tileXZ.length; t++) {
      const code = terrain ? terrain[t] : 0;
      if (code !== undefined && code >= 0 && code !== SEA_TERRAIN && code !== FOG_TERRAIN) {
        landCenters.push(this.tileXZ[t]);
      }
    }
    const atm = BACKDROP_ATMOSPHERES[this._backdrop][this._theme];
    this.innerLagoon.geometry.dispose();
    this.innerLagoon.geometry = buildInnerLagoonGeometry(this.unionMoatCells, landCenters, atm);
  }

  private syncRaidChannelVisibility(): void {
    const showChannel = this.barbarianPosValue !== null && this.isTabletopBackdrop() && Boolean(this.topology);
    this.raidChannelHolder.visible = showChannel;
    this.tabletopProps.layoutAroundBoard(this.moatMaxX, this.moatMaxZ, showChannel);
    if (!showChannel || !this.topology) return;
    const steps = this.barbarianStepsValue;
    const key = `${this.tileXZ.length}:${steps}`;
    if (this.raidChannelKey === key) return;
    this.raidChannelKey = key;
    this.raidChannelHolder.clear();
    for (const d of this.raidChannelDisposables) d.dispose();
    this.raidChannelDisposables = [];
    const waypoints = Array.from({ length: steps }, (_, i) => this.barbarianWaypoint(i, steps));
    const built = buildBarbarianRaidChannel(
      waypoints,
      this.innerLagoonMat,
      this.raidRimBrassMat,
      this.raidRimSlateMat,
    );
    this.raidChannelHolder.add(built.group);
    this.raidChannelDisposables = built.disposables;
  }

  private createLayeredBatch(layers: AssetLayers, capacity: number, target: THREE.Object3D, disposables: { dispose(): void }[]): LayeredBatch {
    const batch: LayeredBatch = {};
    if (layers.static) {
      batch.static = this.instanced(layers.static, this.glbStaticMaterial, capacity);
      target.add(batch.static);
      disposables.push(batch.static);
    }
    if (layers.tint) {
      batch.tint = this.instanced(layers.tint, this.glbTintMaterial, capacity, true);
      target.add(batch.tint);
      disposables.push(batch.tint);
    }
    if (layers.track) {
      batch.track = this.instanced(layers.track, this.glbTrackMaterial, capacity, true);
      target.add(batch.track);
      disposables.push(batch.track);
    }
    if (layers.glow) {
      batch.glow = this.instanced(layers.glow, this.glbGlowMaterial, capacity);
      batch.glow.castShadow = false;
      target.add(batch.glow);
      disposables.push(batch.glow);
    }
    if (layers.coolglow) {
      batch.coolglow = this.instanced(layers.coolglow, this.glbCoolGlowMaterial, capacity);
      batch.coolglow.castShadow = false;
      target.add(batch.coolglow);
      disposables.push(batch.coolglow);
    }
    if (layers.veil) {
      batch.veil = this.instanced(layers.veil, this.glbVeilMaterial, capacity);
      batch.veil.castShadow = batch.veil.receiveShadow = false;
      batch.veil.renderOrder = 3;
      target.add(batch.veil);
      disposables.push(batch.veil);
    }
    if (layers.beam) {
      batch.beam = this.instanced(layers.beam, this.glbBeamMaterial, capacity);
      batch.beam.castShadow = batch.beam.receiveShadow = false;
      batch.beam.renderOrder = 4;
      target.add(batch.beam);
      disposables.push(batch.beam);
    }
    return batch;
  }

  private setBatchAt(
    batch: LayeredBatch | null,
    index: number,
    matrix: THREE.Matrix4,
    colorHelper: THREE.Color,
    tintHex?: number,
    trackHex?: number,
  ) {
    if (!batch) return;
    batch.static?.setMatrixAt(index, matrix);
    if (batch.tint) {
      batch.tint.setMatrixAt(index, matrix);
      if (tintHex !== undefined) batch.tint.setColorAt(index, colorHelper.setHex(tintHex));
    }
    if (batch.track) {
      batch.track.setMatrixAt(index, matrix);
      if (trackHex !== undefined) batch.track.setColorAt(index, colorHelper.setHex(trackHex));
    }
    batch.glow?.setMatrixAt(index, matrix);
    batch.coolglow?.setMatrixAt(index, matrix);
    batch.veil?.setMatrixAt(index, matrix);
    batch.beam?.setMatrixAt(index, matrix);
  }

  private commitBatch(batch: LayeredBatch | null, count: number) {
    if (!batch) return;
    if (batch.static) this.commit(batch.static, count);
    if (batch.tint) this.commit(batch.tint, count);
    if (batch.track) this.commit(batch.track, count);
    if (batch.glow) this.commit(batch.glow, count);
    if (batch.coolglow) this.commit(batch.coolglow, count);
    if (batch.veil) this.commit(batch.veil, count);
    if (batch.beam) this.commit(batch.beam, count);
  }

  private applyPieceModels(models: PieceModelSet): void {
    this.pieceModels = models;
    this.glbRoads = this.createLayeredBatch(models.road, MAX_SPOTS, this.glbPiecesGroup, this.sceneDisposables);
    this.glbSettlements = this.createLayeredBatch(models.settlement, MAX_SPOTS, this.glbPiecesGroup, this.sceneDisposables);
    this.glbCities = this.createLayeredBatch(models.city, MAX_SPOTS, this.glbPiecesGroup, this.sceneDisposables);
    if (models.city.flagStatic || models.city.flagTint) {
      this.glbCityFlags = this.createLayeredBatch(
        { static: models.city.flagStatic, tint: models.city.flagTint },
        MAX_SPOTS,
        this.glbPiecesGroup,
        this.sceneDisposables,
      );
    }
    if (models.metropolis.static) {
      this.glbMetropolises = this.createLayeredBatch(models.metropolis, 12, this.glbPiecesGroup, this.sceneDisposables);
      if (models.metropolis.crownStatic || models.metropolis.crownTrack) {
        this.glbMetroCrowns = this.createLayeredBatch(
          { static: models.metropolis.crownStatic, track: models.metropolis.crownTrack },
          12,
          this.glbPiecesGroup,
          this.sceneDisposables,
        );
      }
    }
    if (models.knight.static) {
      this.glbKnights = this.createLayeredBatch(models.knight, MAX_SPOTS, this.glbPiecesGroup, this.sceneDisposables);
    }
    if (models.knightBanner.static) {
      this.glbKnightBanners = this.createLayeredBatch(
        models.knightBanner,
        MAX_SPOTS,
        this.glbPiecesGroup,
        this.sceneDisposables,
      );
      if (models.knightBanner.flagStatic || models.knightBanner.flagTint || models.knightBanner.flagCoolGlow) {
        this.glbKnightBannerFlags = this.createLayeredBatch(
          {
            static: models.knightBanner.flagStatic,
            tint: models.knightBanner.flagTint,
            coolglow: models.knightBanner.flagCoolGlow,
          },
          MAX_SPOTS,
          this.glbPiecesGroup,
          this.sceneDisposables,
        );
      }
      if (models.knightBanner.crownStatic || models.knightBanner.crownCoolGlow) {
        this.glbKnightCrowns = this.createLayeredBatch(
          { static: models.knightBanner.crownStatic, coolglow: models.knightBanner.crownCoolGlow },
          MAX_SPOTS,
          this.glbPiecesGroup,
          this.sceneDisposables,
        );
      }
    }
    if (models.ship.static) {
      this.glbShips = this.createLayeredBatch(models.ship, MAX_SPOTS, this.glbPiecesGroup, this.sceneDisposables);
    }
    if (models.bridge.static || models.bridge.tint) {
      this.glbBridges = this.createLayeredBatch(models.bridge, MAX_SPOTS, this.glbPiecesGroup, this.sceneDisposables);
      if (models.bridge.flagStatic || models.bridge.flagTint) {
        this.glbBridgeFlags = this.createLayeredBatch(
          { static: models.bridge.flagStatic, tint: models.bridge.flagTint },
          MAX_SPOTS * 2,
          this.glbPiecesGroup,
          this.sceneDisposables,
        );
      }
    }
    if (models.camel.static) {
      this.glbCamels = this.createLayeredBatch(models.camel, MAX_SPOTS, this.glbPiecesGroup, this.sceneDisposables);
    }
    models.resourceBundles.forEach((bLayers, rIdx) => {
      if (bLayers.static) {
        this.glbResourceBundles[rIdx] = this.createLayeredBatch(
          bLayers,
          RESOURCE_BURST_CAP,
          this.glbPiecesGroup,
          this.sceneDisposables,
        );
      }
    });
    if (models.dice.ivory && models.dice.crimson) {
      this.diceGroup.clear();
      this.diceTrayGroup = null;
      if (models.tabletopRitual && (models.tabletopRitual.tray.static || models.tabletopRitual.tray.glow)) {
        const trayGrp = new THREE.Group();
        if (models.tabletopRitual.tray.static) {
          const tMesh = new THREE.Mesh(models.tabletopRitual.tray.static, this.glbStaticMaterial);
          tMesh.castShadow = tMesh.receiveShadow = true;
          trayGrp.add(tMesh);
        }
        if (models.tabletopRitual.tray.glow) {
          const tGlow = new THREE.Mesh(models.tabletopRitual.tray.glow, this.glbGlowMaterial);
          trayGrp.add(tGlow);
        }
        this.diceGroup.add(trayGrp);
        this.diceTrayGroup = trayGrp;
      }
      this.dieIvoryMesh = new THREE.Mesh(models.dice.ivory, this.diceMaterial);
      this.dieCrimsonMesh = new THREE.Mesh(models.dice.crimson, this.diceMaterial);
      this.dieIvoryMesh.castShadow = this.dieIvoryMesh.receiveShadow = true;
      this.dieCrimsonMesh.castShadow = this.dieCrimsonMesh.receiveShadow = true;
      this.diceGroup.add(this.dieIvoryMesh, this.dieCrimsonMesh);
      if (models.dice.event) {
        this.dieEventMesh = new THREE.Mesh(models.dice.event, this.diceMaterial);
        this.dieEventMesh.castShadow = this.dieEventMesh.receiveShadow = true;
        this.dieEventMesh.visible = false;
        this.diceGroup.add(this.dieEventMesh);
      }
    }

    if (models.tabletopRitual && (models.tabletopRitual.buoy.static || models.tabletopRitual.buoy.glow)) {
      if (models.tabletopRitual.buoy.static) {
        this.glbRaidBuoysStatic = this.instanced(models.tabletopRitual.buoy.static, this.glbStaticMaterial, 12);
        this.glbPiecesGroup.add(this.glbRaidBuoysStatic);
        this.sceneDisposables.push(this.glbRaidBuoysStatic);
      }
      if (models.tabletopRitual.buoy.glow) {
        this.raidBuoyFireMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          vertexColors: true,
        });
        this.glbRaidBuoysGlow = this.instanced(models.tabletopRitual.buoy.glow, this.raidBuoyFireMat, 12, true);
        this.glbRaidBuoysGlow.castShadow = false;
        this.glbPiecesGroup.add(this.glbRaidBuoysGlow);
        this.sceneDisposables.push(this.raidBuoyFireMat, this.glbRaidBuoysGlow);
      }
    }

    // Hide procedural piece batches replaced by sculpted GLB layers
    this.roads.visible = false;
    this.settlements.visible = false;
    this.cities.visible = false;
    if (this.glbMetropolises) this.metropolises.visible = false;
    if (this.glbKnights) this.knights.visible = false;
    if (this.glbKnightBanners) this.knightBanners.visible = false;
    if (this.glbShips) this.ships.visible = false;
    if (this.glbBridges) this.bridges.visible = false;
    if (this.glbCamels) this.camels.visible = false;

    if (models.robber.static) {
      this.robber.clear();
      const rStatic = new THREE.Mesh(models.robber.static, this.glbStaticMaterial);
      rStatic.castShadow = rStatic.receiveShadow = true;
      rStatic.rotation.y = Math.PI * 0.42;
      this.robber.add(rStatic);
      if (models.robber.glow) {
        const rGlow = new THREE.Mesh(models.robber.glow, this.glbGlowMaterial);
        rGlow.rotation.y = Math.PI * 0.42;
        this.robber.add(rGlow);
      }
      if (models.robber.veil) {
        const rVeil = new THREE.Mesh(models.robber.veil, this.glbVeilMaterial);
        rVeil.rotation.y = Math.PI * 0.42;
        rVeil.renderOrder = 3;
        this.robber.add(rVeil);
      }
    }

    if (models.pirateShip.static) {
      this.pirate.clear();
      const pStatic = new THREE.Mesh(models.pirateShip.static, this.glbStaticMaterial);
      pStatic.castShadow = pStatic.receiveShadow = true;
      this.pirate.add(pStatic);
      if (models.pirateShip.glow) {
        const pGlow = new THREE.Mesh(models.pirateShip.glow, this.glbGlowMaterial);
        this.pirate.add(pGlow);
      }
      if (models.pirateShip.veil) {
        const pVeil = new THREE.Mesh(models.pirateShip.veil, this.glbVeilMaterial);
        pVeil.renderOrder = 3;
        this.pirate.add(pVeil);
      }
    }

    if (models.barbarianShip.static) {
      for (const ch of [...this.barbarianShip.children]) {
        if (ch !== this.barbarianRing) this.barbarianShip.remove(ch);
      }
      this.usingDedicatedBarbarianGlb = true;
      this.barbarianSailMat.vertexColors = true;
      this.barbarianSailMat.color.setHex(0xffffff);
      this.barbarianSailMat.roughness = 0.56;
      this.barbarianSailMat.metalness = 0.14;
      this.barbarianSailMat.needsUpdate = true;

      this.barbarianFireMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
      });
      this.sceneDisposables.push(this.barbarianFireMat);

      const bScale = 1.08;
      const bHullMesh = new THREE.Mesh(models.barbarianShip.static, this.barbarianSailMat);
      bHullMesh.scale.setScalar(bScale);
      bHullMesh.castShadow = bHullMesh.receiveShadow = true;
      this.barbarianShip.add(bHullMesh);

      if (models.barbarianShip.glow) {
        const bGlowMesh = new THREE.Mesh(models.barbarianShip.glow, this.barbarianFireMat);
        bGlowMesh.scale.setScalar(bScale);
        this.barbarianShip.add(bGlowMesh);
      }

      if (models.barbarianShip.flagStatic) {
        const fp = models.barbarianShip.flagPivot;
        const bPennant = new THREE.Mesh(models.barbarianShip.flagStatic, this.barbarianSailMat);
        bPennant.position.set(fp[0] * bScale, fp[1] * bScale, fp[2] * bScale);
        bPennant.scale.setScalar(bScale);
        bPennant.castShadow = true;
        this.barbarianShip.add(bPennant);
        this.barbarianPennant = bPennant;
      }

      if (models.barbarianShip.foreFlagStatic) {
        const ffp = models.barbarianShip.foreFlagPivot;
        const bForePennant = new THREE.Mesh(models.barbarianShip.foreFlagStatic, this.barbarianSailMat);
        bForePennant.position.set(ffp[0] * bScale, ffp[1] * bScale, ffp[2] * bScale);
        bForePennant.scale.setScalar(bScale);
        bForePennant.castShadow = true;
        this.barbarianShip.add(bForePennant);
        this.barbarianForePennant = bForePennant;
      }

      if (models.barbarianShip.oar && models.barbarianShip.oarMounts.length) {
        this.barbarianOarMounts = models.barbarianShip.oarMounts;
        const oars = this.instanced(
          models.barbarianShip.oar,
          this.barbarianSailMat,
          models.barbarianShip.oarMounts.length,
        );
        this.barbarianShip.add(oars);
        this.sceneDisposables.push(oars);
        this.barbarianOars = oars;
      }
    } else if (models.pirateShip.static) {
      for (const ch of [...this.barbarianShip.children]) {
        if (ch !== this.barbarianRing) this.barbarianShip.remove(ch);
      }
      this.barbarianSailMat.vertexColors = true;
      this.barbarianSailMat.needsUpdate = true;
      const bFlagship = new THREE.Mesh(models.pirateShip.static, this.barbarianSailMat);
      bFlagship.scale.setScalar(1.14);
      bFlagship.castShadow = bFlagship.receiveShadow = true;
      this.barbarianShip.add(bFlagship);
      if (models.pirateShip.glow) {
        const bGlow = new THREE.Mesh(models.pirateShip.glow, this.glbGlowMaterial);
        bGlow.scale.setScalar(1.14);
        this.barbarianShip.add(bGlow);
      }
    }

    this.wakeEco();
    this.parkRestingDiceOnTable();
    this.updatePieces(performance.now());
    this.requestRender();
  }

  private updateFogBounds(): void {
    const cfg = THEME_CONFIGS[this._theme];
    const dist = this.fitDistance || 14;
    this.fogObj.near = Math.max(cfg.fogMinNear, dist * cfg.fogNearFactor);
    this.fogObj.far = Math.max(cfg.fogMinFar, dist * cfg.fogFarFactor);
  }

  /** Island geometry: spot positions, moat frame boundary, framing and shadow bounds. */
  private setTopology(topology: Topology) {
    this.topology = topology;
    this.tileXZ = [];
    for (let i = 0; i < topology.tilePos.length; i += 2) this.tileXZ.push(lattice(topology.tilePos[i], topology.tilePos[i + 1]));
    this.vertexXZ = [];
    for (let i = 0; i < topology.vertexPos.length; i += 2) this.vertexXZ.push(lattice(topology.vertexPos[i], topology.vertexPos[i + 1]));
    this.edgeXZ = [];
    for (let e = 0; e < topology.edgeVertices.length / 2; e++) {
      const [ax, az] = this.vertexXZ[topology.edgeVertices[2 * e]];
      const [bx, bz] = this.vertexXZ[topology.edgeVertices[2 * e + 1]];
      this.edgeXZ.push({ x: (ax + bx) / 2, z: (az + bz) / 2, angle: -Math.atan2(bz - az, bx - ax) });
    }
    this.edgeTiles = this.edgeXZ.map(() => []);
    for (let t = 0; t < this.tileXZ.length; t++) {
      const corners = topology.tileVertices.subarray(t * 6, t * 6 + 6);
      for (let e = 0; e < this.edgeXZ.length; e++) {
        if (corners.includes(topology.edgeVertices[2 * e]) && corners.includes(topology.edgeVertices[2 * e + 1])) this.edgeTiles[e].push(t);
      }
    }
    const moat = computeMoatFrameBoundary(topology);
    this.unionMoatCells = moat.unionCells;
    this.frameEdges = moat.edges;
    this.frameJoints = moat.joints;
    this.frameCompassIndices = moat.compassIndices;
    this.raidChannelKey = '';
    const astrolabeSpan = Math.max(moat.maxAbsX, moat.maxAbsZ) * 3.15 + 3.6;
    this.astrolabeBrassMesh.scale.set(astrolabeSpan, 1, astrolabeSpan);
    this.astrolabePortolanMesh.scale.set(astrolabeSpan, 1, astrolabeSpan);
    this.moatMaxX = moat.maxAbsX;
    this.moatMaxZ = moat.maxAbsZ;
    this.tabletopProps.layoutAroundBoard(moat.maxAbsX, moat.maxAbsZ, this.barbarianPosValue !== null && this.isTabletopBackdrop());
    this.archipelagoScene.layoutAroundBoard(moat.maxAbsX, moat.maxAbsZ);
    this.parkRestingDiceOnTable();
    const maxX = Math.max(...this.tileXZ.map(([x]) => Math.abs(x)));
    const maxZ = Math.max(...this.tileXZ.map(([, z]) => Math.abs(z)));
    this.extent = {
      x: Math.max(maxX + MARGIN_X, moat.maxAbsX + 0.12),
      z: Math.max(maxZ + MARGIN_Z, moat.maxAbsZ + 0.12),
    };
    const r = Math.max(maxX, maxZ, moat.maxAbsX, moat.maxAbsZ) + 4.4;
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.resize();
  }

  /**
   * Builds true concave-bay-hugging golden sand beaches & turquoise coral-reef
   * shallows directly from Land-Sea boundary loops, plus seaward edge normals.
   */
  private setLand(terrain: number[], _islands: number[]) {
    const isWater = (t: number | undefined) => t === undefined || terrain[t] === SEA_TERRAIN || terrain[t] === FOG_TERRAIN;
    this.beach.geometry.dispose();
    this.shallows.geometry.dispose();
    if (this.topology) {
      const coastal = buildCoastalShorelineGeometries(this.topology, this.vertexXZ, terrain);
      this.beach.geometry = coastal.beach;
      this.shallows.geometry = coastal.shallows;
    } else {
      this.beach.geometry = new THREE.BufferGeometry();
      this.shallows.geometry = new THREE.BufferGeometry();
    }

    // Away from the land tile of an edge, towards the water.
    const outward = (e: number): [number, number] => {
      const landTile = this.edgeTiles[e].find((t) => !isWater(t));
      const seaTile = this.edgeTiles[e].find((t) => isWater(t));
      const { x, z } = this.edgeXZ[e];
      if (landTile === undefined) return [0, 0];
      const [cx, cz] = this.tileXZ[landTile];
      if (seaTile === undefined && this.edgeTiles[e].length > 1) return [0, 0];
      const len = Math.hypot(x - cx, z - cz);
      return len > 1e-6 ? [(x - cx) / len, (z - cz) / len] : [0, 0];
    };
    this.edgeSeaward = this.edgeXZ.map((_, e) => outward(e));
    this.harborOut = [...this.topology!.harborEdges].map((e) => this.edgeSeaward[e] ?? [0, 0]);
    this.rebuildInnerLagoon();
  }

  /** Draw calls in the last frame (for the HUD). */
  get drawCalls() {
    return this.renderer.info.render.drawCalls;
  }

  /** Rebuilds tiles, number tokens, decorations and harbors for a new map. */
  setBoard(data: BoardData, topology: Topology) {
    if (topology !== this.topology) this.setTopology(topology);
    this.controls.target.set(0, 0, 0);
    this.camera.position.copy(CAMERA_DIR).multiplyScalar(this.fitDistance || 14);
    this.controls.update();
    this.roadPieces.clear();
    this.bridgePieces.clear();
    this.camelPieces.clear();
    this.shipPieces.clear();
    this.buildingPieces.clear();
    this.knightPieces.clear();
    this.metropolisPieces = [];
    for (const sp of this.seatEmblemSprites) sp.visible = false;
    this.robberFrom = null;
    this.pirateTile = null;
    this.pirateFrom = this.pirateTo = null;
    this.barbarianPosValue = null;
    this.barbarianFrom = this.barbarianTo = null;
    this.barbarianWarning = false;
    this.barbarianPulseStart = -1e9;
    this.barbarianShip.visible = false;
    this.raidChannelHolder.visible = false;
    if (this.glbRaidBuoysStatic) this.commit(this.glbRaidBuoysStatic, 0);
    if (this.glbRaidBuoysGlow) this.commit(this.glbRaidBuoysGlow, 0);
    this.activeResourceBursts = [];
    this.activeDiceSpecs = [];
    this.diceGroup.visible = false;
    if (this.hoveredTile !== -1) {
      this.hoveredTile = -1;
      this.onHoverTile?.(null);
    }
    this.updateBoard(data);
  }

  /** Refreshes board tiles, fog, beaches and tokens in place without resetting the camera or pieces. */
  updateBoard({
    terrain,
    numbers,
    harbors,
    islands,
    fishingGrounds,
    riverEdges,
    pirateLairs,
    deepShoals,
    spiceIslands,
  }: BoardData) {
    this.lastBoardData = {
      terrain: [...terrain],
      numbers: [...numbers],
      harbors: [...harbors],
      islands: [...islands],
      fishingGrounds: fishingGrounds ? [...fishingGrounds] : undefined,
      riverEdges: riverEdges ? [...riverEdges] : undefined,
      pirateLairs: pirateLairs ? [...pirateLairs] : undefined,
      deepShoals: deepShoals ? [...deepShoals] : undefined,
      spiceIslands: spiceIslands ? [...spiceIslands] : undefined,
    };
    this.setLand(terrain, islands);
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.board.clear();
    this.tileRotorGroups = [];
    this.tileSmokeSpots = [];
    this.pastureSheep = null;
    this.pastureSheepInstBuf = null;
    this.pastureSheepSpots = [];
    this.mountainCarts = null;
    this.mountainCartSpots = [];
    this.seaBuoys = null;
    this.seaBuoySpots = [];
    this.compassNeedles = null;
    this.compassNeedleSpots = [];
    this.bannerGroups = [];
    this.harborSkiffs = null;
    this.harborSkiffSpots = [];
    this.shoalFishGold = null;
    this.shoalFishSilver = null;
    this.shoalFishSpots = [];
    this.harborDockXZ = [];
    this.boardSprites = [];

    const spiceSet = spiceIslands?.length ? new Set(spiceIslands) : undefined;
    const land = [...terrain.keys()].filter((i) => terrain[i] !== SEA_TERRAIN && terrain[i] !== FOG_TERRAIN);
    const sea = [...terrain.keys()].filter((i) => terrain[i] === SEA_TERRAIN);
    const fog = [...terrain.keys()].filter((i) => terrain[i] === FOG_TERRAIN);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const vTmp = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();

    // Partition land tiles: sculpted 3D tiles vs procedural hex fallback (before tiles.glb arrives / dist-embed)
    const fallbackLand = land.filter((t) => !this.tileModels?.tiles[terrain[t]]?.static);
    if (fallbackLand.length) {
      const tileMaterial = std(0xffffff);
      const tiles = this.instanced(hexGeometry, tileMaterial, fallbackLand.length, true);
      tiles.castShadow = false;
      fallbackLand.forEach((t, i) => {
        const [x, z] = this.tileXZ[t];
        tiles.setMatrixAt(i, m.makeTranslation(x, TILE_HEIGHT / 2, z));
        tiles.setColorAt(i, color.setHex(TERRAIN_COLORS[terrain[t]]));
      });
      this.commit(tiles, fallbackLand.length);
      this.board.add(tiles);
      this.disposables.push(tileMaterial, tiles);
    }

    const SPICE_CLEAR_STEP: Record<number, number> = { 0: -1, 1: -1, 2: -1, 3: 0, 4: -2, 5: 2, 7: -1 };
    if (this.tileModels) {
      for (const [codeStr, tileEntry] of Object.entries(this.tileModels.tiles)) {
        const code = Number(codeStr);
        if (code === FOG_TERRAIN || code === SEA_TERRAIN || !tileEntry?.static) continue;
        const matching = land.filter((t) => terrain[t] === code);
        if (!matching.length) continue;

        const batch = this.createLayeredBatch(tileEntry, matching.length, this.board, this.disposables);
        if (code === 1 && batch.static) {
          // Prevent clustered multi-tier pine trees from casting dark self-shadow blotches onto lower boughs
          batch.static.receiveShadow = false;
        }
        const rotors =
          tileEntry.rotor && this.instanced(tileEntry.rotor, this.glbStaticMaterial, matching.length);
        const rotorSpots: RotorSpot[] = [];
        if (rotors) {
          this.board.add(rotors);
          this.disposables.push(rotors);
          this.tileRotorGroups.push({ mesh: rotors, spots: rotorSpots });
        }

        let sheepMesh: THREE.InstancedMesh | null = null;
        if (code === 2 && tileEntry.sheep && tileEntry.sheepArcs?.length) {
          const sheepCap = matching.length * tileEntry.sheepArcs.length;
          const sheepGeo = tileEntry.sheep.clone();
          const instBuf = new THREE.InstancedInterleavedBuffer(new Float32Array(sheepCap * 8), 8, 1);
          instBuf.setUsage(THREE.DynamicDrawUsage);
          sheepGeo.setAttribute('aSheepGait', new THREE.InterleavedBufferAttribute(instBuf, 4, 0));
          sheepGeo.setAttribute('aSheepXform', new THREE.InterleavedBufferAttribute(instBuf, 4, 4));
          sheepMesh = this.instanced(sheepGeo, this.glbSheepMaterial, sheepCap);
          this.board.add(sheepMesh);
          this.disposables.push(sheepGeo, sheepMesh);
          this.pastureSheep = sheepMesh;
          this.pastureSheepInstBuf = instBuf;
        }

        const cartBatch =
          code === 4 && (tileEntry.cartStatic || tileEntry.cartCoolGlow || tileEntry.cartVeil)
            ? this.createLayeredBatch(
                { static: tileEntry.cartStatic, coolglow: tileEntry.cartCoolGlow, veil: tileEntry.cartVeil },
                matching.length,
                this.board,
                this.disposables,
              )
            : null;
        if (cartBatch) {
          this.mountainCarts = cartBatch;
        }

        matching.forEach((t, i) => {
          const [cx, cz] = this.tileXZ[t];
          const rand = prng(t * 7919 + code * 3571 + 17);
          // On Spice Village tiles, pick the exact 60-deg step whose SW (-0.44, +0.24) meadow/terrace is open low ground!
          const step = spiceSet?.has(t)
            ? (SPICE_CLEAR_STEP[code] ?? 0)
            : code === 3
              ? [0, 1][Math.floor(rand() * 2)]
              : [-1, 0, 1][Math.floor(rand() * 3)];
          const yaw = (step * Math.PI) / 3;
          q.setFromAxisAngle(up, yaw);
          m.compose(p.set(cx, 0, cz), q, s);
          this.setBatchAt(batch, i, m, color);

          if (rotors && tileEntry.rotorPivot && tileEntry.rotorAxis) {
            const piv = new THREE.Vector3(...tileEntry.rotorPivot).applyQuaternion(q);
            const axis = new THREE.Vector3(...tileEntry.rotorAxis).applyQuaternion(q).normalize();
            const spot: RotorSpot = {
              x: cx + piv.x,
              y: piv.y,
              z: cz + piv.z,
              tile: t,
              phase: rand() * Math.PI * 2,
              speed: tileEntry.rotorSpeed ?? 1.15,
              baseQuat: q.clone(),
              axis,
            };
            rotorSpots.push(spot);
            rotors.setMatrixAt(i, m.compose(p.set(spot.x, spot.y, spot.z), spot.baseQuat, s));
          }

          if (sheepMesh && tileEntry.sheepArcs) {
            const tilePhase = rand();
            for (const arc of tileEntry.sheepArcs) {
              this.pastureSheepSpots.push({ cx, cz, tileYaw: yaw, tile: t, tilePhase, arc });
            }
          }

          if (cartBatch && tileEntry.cartPivot && tileEntry.cartSlideAxis) {
            const piv = new THREE.Vector3(...tileEntry.cartPivot).applyQuaternion(q);
            const slideAxis = new THREE.Vector3(...tileEntry.cartSlideAxis).applyQuaternion(q).normalize();
            const cSpot: MountainCartSpot = {
              x: cx + piv.x,
              y: piv.y,
              z: cz + piv.z,
              tile: t,
              phase: rand() * Math.PI * 2,
              amp: tileEntry.cartSlideAmp ?? 0.092,
              baseQuat: q.clone(),
              slideAxis,
            };
            this.mountainCartSpots.push(cSpot);
            this.setBatchAt(cartBatch, i, m.compose(p.set(cSpot.x, cSpot.y, cSpot.z), cSpot.baseQuat, s), color);
          }

          // Brick kiln chimney on Hills (code=0) & lumberjack campfire on Forest (code=1)
          if (code === 0) {
            vTmp.set(0.528, 0.708, -0.292).applyQuaternion(q);
            this.tileSmokeSpots.push({ x: cx + vTmp.x, y: vTmp.y, z: cz + vTmp.z, seed: t * 3.1 + 5 });
          } else if (code === 1) {
            vTmp.set(-0.148, 0.312, 0.451).applyQuaternion(q);
            this.tileSmokeSpots.push({ x: cx + vTmp.x, y: vTmp.y, z: cz + vTmp.z, seed: t * 2.7 + 19 });
          }
        });

        this.commitBatch(batch, matching.length);
        if (rotors) this.commit(rotors, rotorSpots.length);
        if (cartBatch) this.commitBatch(cartBatch, this.mountainCartSpots.length);
      }
    }

    if (sea.length) {
      const seaModel = this.tileModels?.tiles[SEA_TERRAIN];
      if (seaModel?.static) {
        const seaBatch = this.createLayeredBatch(seaModel, sea.length, this.board, this.disposables);
        const blockedSea = new Set([...(pirateLairs ?? []), ...(deepShoals ?? [])]);
        const openSea = sea.filter((t) => !blockedSea.has(t));
        const hasBuoy = Boolean(seaModel.buoyStatic || seaModel.buoyGlow || seaModel.buoyCoolGlow || seaModel.buoyVeil);
        if (hasBuoy && openSea.length) {
          this.seaBuoys = this.createLayeredBatch(
            {
              static: seaModel.buoyStatic,
              glow: seaModel.buoyGlow,
              coolglow: seaModel.buoyCoolGlow,
              veil: seaModel.buoyVeil,
            },
            openSea.length,
            this.board,
            this.disposables,
          );
        }
        const seaBaseY = -0.130;
        const buoyPivot = seaModel.buoyPivot ?? [0, 0.068, 0];
        s.set(1, 1, 1);
        sea.forEach((t, i) => {
          const [cx, cz] = this.tileXZ[t];
          const rand = prng(t * 5381 + 61);
          const step = Math.floor(rand() * 6);
          const yaw = (step * Math.PI) / 3;
          q.setFromAxisAngle(up, yaw);
          this.setBatchAt(seaBatch, i, m.compose(p.set(cx, seaBaseY, cz), q, s), color);
          if (this.seaBuoys && !blockedSea.has(t)) {
            vTmp.set(buoyPivot[0], buoyPivot[1], buoyPivot[2]).applyQuaternion(q);
            this.seaBuoySpots.push({
              tile: t,
              x: cx + vTmp.x,
              y: seaBaseY + vTmp.y,
              z: cz + vTmp.z,
              yaw,
              phase: rand() * Math.PI * 2,
            });
          }
        });
        this.commitBatch(seaBatch, sea.length);
      } else {
        const ringMaterial = new THREE.MeshBasicMaterial({ color: TERRAIN_COLORS[SEA_TERRAIN], transparent: true, opacity: 0.55, depthWrite: false });
        const rings = this.instanced(seaRingGeometry, ringMaterial, sea.length);
        rings.castShadow = rings.receiveShadow = false;
        sea.forEach((t, i) => rings.setMatrixAt(i, m.makeTranslation(this.tileXZ[t][0], -0.12, this.tileXZ[t][1])));
        this.commit(rings, sea.length);
        this.board.add(rings);
        this.disposables.push(ringMaterial, rings);
      }
    }
    if (fog.length) {
      const fogModel = this.tileModels?.tiles[FOG_TERRAIN];
      if (fogModel?.static) {
        const fogBatch = this.createLayeredBatch(fogModel, fog.length, this.board, this.disposables);
        const fogSolidRotors =
          fogModel.rotor && this.instanced(fogModel.rotor, this.glbStaticMaterial, fog.length);
        const fogVeilRotors =
          fogModel.veilRotor && this.instanced(fogModel.veilRotor, this.glbVeilMaterial, fog.length);
        const fogBeaconStatic =
          fogModel.beaconStatic && this.instanced(fogModel.beaconStatic, this.glbStaticMaterial, fog.length);
        const fogBeaconGlow =
          fogModel.beaconGlow && this.instanced(fogModel.beaconGlow, this.glbGlowMaterial, fog.length);
        const fogBeamRotors =
          fogModel.beamRotor && this.instanced(fogModel.beamRotor, this.glbBeamMaterial, fog.length);

        const cloudSpots: RotorSpot[] = [];
        const beaconSpots: RotorSpot[] = [];

        if (fogSolidRotors) {
          this.board.add(fogSolidRotors);
          this.disposables.push(fogSolidRotors);
          this.tileRotorGroups.push({ mesh: fogSolidRotors, spots: cloudSpots });
        }
        if (fogVeilRotors) {
          fogVeilRotors.castShadow = fogVeilRotors.receiveShadow = false;
          fogVeilRotors.renderOrder = 3;
          this.board.add(fogVeilRotors);
          this.disposables.push(fogVeilRotors);
          this.tileRotorGroups.push({ mesh: fogVeilRotors, spots: cloudSpots });
        }
        if (fogBeaconStatic) {
          this.board.add(fogBeaconStatic);
          this.disposables.push(fogBeaconStatic);
          this.tileRotorGroups.push({ mesh: fogBeaconStatic, spots: beaconSpots });
        }
        if (fogBeaconGlow) {
          fogBeaconGlow.castShadow = false;
          this.board.add(fogBeaconGlow);
          this.disposables.push(fogBeaconGlow);
          this.tileRotorGroups.push({ mesh: fogBeaconGlow, spots: beaconSpots });
        }
        if (fogBeamRotors) {
          fogBeamRotors.castShadow = fogBeamRotors.receiveShadow = false;
          fogBeamRotors.renderOrder = 5;
          this.board.add(fogBeamRotors);
          this.disposables.push(fogBeamRotors);
          this.tileRotorGroups.push({ mesh: fogBeamRotors, spots: beaconSpots });
        }

        const fogBaseY = -0.06;
        fog.forEach((t, i) => {
          const [cx, cz] = this.tileXZ[t];
          const rand = prng(t * 4999 + 83);
          const step = [-1, 0, 1][Math.floor(rand() * 3)];
          const yaw = (step * Math.PI) / 3;
          q.setFromAxisAngle(up, yaw);
          m.compose(p.set(cx, fogBaseY, cz), q, s);
          this.setBatchAt(fogBatch, i, m, color);

          if ((fogSolidRotors || fogVeilRotors) && fogModel.rotorPivot && fogModel.rotorAxis) {
            const piv = new THREE.Vector3(...fogModel.rotorPivot).applyQuaternion(q);
            const axis = new THREE.Vector3(...fogModel.rotorAxis).applyQuaternion(q).normalize();
            const spot: RotorSpot = {
              x: cx + piv.x,
              y: fogBaseY + piv.y,
              z: cz + piv.z,
              tile: -1,
              phase: rand() * Math.PI * 2,
              speed: fogModel.rotorSpeed ?? 0.14,
              baseQuat: q.clone(),
              axis,
            };
            cloudSpots.push(spot);
            const cm = m.compose(p.set(spot.x, spot.y, spot.z), spot.baseQuat, s);
            fogSolidRotors?.setMatrixAt(i, cm);
            fogVeilRotors?.setMatrixAt(i, cm);
          }

          if ((fogBeaconStatic || fogBeaconGlow || fogBeamRotors) && fogModel.beaconPivot) {
            const piv = new THREE.Vector3(...fogModel.beaconPivot).applyQuaternion(q);
            const bSpot: RotorSpot = {
              x: cx + piv.x,
              y: fogBaseY + piv.y,
              z: cz + piv.z,
              tile: -1,
              phase: rand() * Math.PI * 2,
              speed: fogModel.beaconSpeed ?? 0.92,
              baseQuat: q.clone(),
              axis: new THREE.Vector3(0, 1, 0),
            };
            beaconSpots.push(bSpot);
            const bm = m.compose(p.set(bSpot.x, bSpot.y, bSpot.z), bSpot.baseQuat, s);
            fogBeaconStatic?.setMatrixAt(i, bm);
            fogBeaconGlow?.setMatrixAt(i, bm);
            fogBeamRotors?.setMatrixAt(i, bm);
          }
        });
        this.commitBatch(fogBatch, fog.length);
        if (fogSolidRotors) this.commit(fogSolidRotors, cloudSpots.length);
        if (fogVeilRotors) this.commit(fogVeilRotors, cloudSpots.length);
        if (fogBeaconStatic) this.commit(fogBeaconStatic, beaconSpots.length);
        if (fogBeaconGlow) this.commit(fogBeaconGlow, beaconSpots.length);
        if (fogBeamRotors) this.commit(fogBeamRotors, beaconSpots.length);
      } else {
        const fogMaterial = std(TERRAIN_COLORS[FOG_TERRAIN], { transparent: true, opacity: 0.55, roughness: 0.9 });
        const pads = this.instanced(fogPadGeometry, fogMaterial, fog.length);
        pads.castShadow = false;
        fog.forEach((t, i) => pads.setMatrixAt(i, m.makeTranslation(this.tileXZ[t][0], -0.09, this.tileXZ[t][1])));
        this.commit(pads, fog.length);
        this.board.add(pads);
        this.disposables.push(fogMaterial, pads);
      }
    }

    this.addBoardFrame();
    this.addDecorations(terrain, spiceSet);
    if (riverEdges?.length) this.addGoldenRiver(riverEdges, terrain);
    this.addTokens(numbers, terrain);
    this.addHarbors(harbors);
    if (fishingGrounds?.length) this.addFishingGrounds(fishingGrounds);
    if (pirateLairs?.length) this.addPirateLairs(pirateLairs);
    if (deepShoals?.length) this.addDeepShoals(deepShoals);
    if (spiceIslands?.length) this.addSpiceIslands(spiceIslands);
    this.buildShoalFishBatches();
    this.updateWorkshopOverlays();
    this.wakeEco();
    this.requestRender();
  }

  /**
   * Updates roads, buildings and the robber. Pieces that were not there
   * before drop in; a moved robber walks over. Pass `animate: false` for the
   * first sync of a game.
   */
  setPieces(
    { buildings, roads, ships, robber, pirate, knights, metropolises, barbarianPos, barbarianSteps, camels, bridges }: PieceData,
    animate = true,
  ) {
    const now = animate ? performance.now() : -1e9;
    const nextKnights = new Map<number, Piece & { level: number; active: boolean }>();
    (knights ?? []).forEach((k) => {
      const prev = this.knightPieces.get(k.vertex);
      const [x, z] = this.vertexXZ[k.vertex] ?? [0, 0];
      const angle = -Math.atan2(z, x);
      const born = prev && prev.owner === k.owner && prev.level === k.level ? prev.born : now;
      nextKnights.set(k.vertex, { x, z, angle, owner: k.owner, level: k.level, active: k.active, born });
    });
    this.knightPieces = nextKnights;
    this.metropolisPieces = (metropolises ?? []).flatMap((v, track) => {
      if (v === null || v === undefined) return [];
      const [x, z] = this.vertexXZ[v] ?? [0, 0];
      return [{ vertex: v, x, z, angle: -Math.atan2(z, x), track }];
    });
    const nextShips = new Map<number, Piece>();
    (ships ?? []).forEach((owner, e) => {
      if (owner === EMPTY) return;
      const prev = this.shipPieces.get(e);
      const { x, z, angle } = this.edgeXZ[e];
      // Coastal ships sit off the beach, bow along the edge.
      const [ox, oz] = this.edgeSeaward[e] ?? [0, 0];
      const coastal = ox !== 0 || oz !== 0;
      const at = { x: x + ox * (coastal ? 0.42 : 0), z: z + oz * (coastal ? 0.42 : 0), angle };
      nextShips.set(e, { ...at, owner, born: prev?.owner === owner ? prev.born : now });
    });
    this.shipPieces = nextShips;

    const nextBridges = new Map<number, Piece>();
    (bridges ?? []).forEach((owner, e) => {
      if (owner === EMPTY || e < 0 || e >= this.edgeXZ.length) return;
      const prev = this.bridgePieces.get(e);
      const { x, z, angle } = this.edgeXZ[e];
      nextBridges.set(e, prev?.owner === owner ? prev : { x, z, angle, owner, born: now });
    });
    this.bridgePieces = nextBridges;

    const nextCamels = new Map<number, Piece>();
    const camelEdges = (camels ?? []).filter((e) => e >= 0 && e < this.edgeXZ.length);
    const seenEdgeCounts = new Map<number, number>();
    camelEdges.forEach((e, idx) => {
      const dup = seenEdgeCounts.get(e) ?? 0;
      seenEdgeCounts.set(e, dup + 1);
      const key = e * 16 + dup;
      const prev = this.camelPieces.get(key);
      const spot = this.edgeXZ[e];
      const tx = Math.cos(spot.angle);
      const tz = -Math.sin(spot.angle);
      const nx = Math.sin(spot.angle);
      const nz = Math.cos(spot.angle);
      const [ox, oz] = this.edgeSeaward[e] ?? [0, 0];
      const inlandSign = ox !== 0 || oz !== 0 ? (nx * ox + nz * oz > 0 ? -1 : 1) : 1;
      const side = dup % 2 === 0 ? inlandSign : -inlandSign;
      let angle = spot.angle;
      const neighbor = camelEdges[idx + 1] ?? camelEdges[idx - 1];
      if (neighbor !== undefined && neighbor !== e && this.edgeXZ[neighbor]) {
        const ns = this.edgeXZ[neighbor];
        const dirX = idx + 1 < camelEdges.length ? ns.x - spot.x : spot.x - ns.x;
        const dirZ = idx + 1 < camelEdges.length ? ns.z - spot.z : spot.z - ns.z;
        if (dirX * tx + dirZ * tz < 0) angle += Math.PI;
      }
      const x = spot.x + nx * side * 0.135;
      const z = spot.z + nz * side * 0.135;
      nextCamels.set(key, prev ? { ...prev, x, z, angle } : { x, z, angle, owner: 0, born: now });
    });
    this.camelPieces = nextCamels;

    if (pirate === undefined || pirate === null) {
      this.pirateTile = null;
      this.pirate.visible = false;
      this.pirateFrom = this.pirateTo = null;
    } else {
      this.pirateTile = pirate;
      const [px, pz] = this.tileXZ[pirate] ?? [0, 0];
      const to: [number, number] = [px, pz];
      const moved = this.pirateTo !== null && (to[0] !== this.pirateTo[0] || to[1] !== this.pirateTo[1]);
      if (animate && moved) {
        this.pirateFrom = [this.pirate.position.x, this.pirate.position.z];
        this.pirateStart = now;
      } else {
        this.pirateFrom = to;
        this.pirateStart = -1e9;
      }
      this.pirateTo = to;
      this.pirate.visible = true;
    }

    if (barbarianPos === undefined || barbarianPos === null) {
      this.barbarianPosValue = null;
      this.barbarianShip.visible = false;
      this.barbarianFrom = this.barbarianTo = null;
      this.barbarianWarning = false;
    } else {
      const steps = barbarianSteps && barbarianSteps > 1 ? barbarianSteps : 7;
      this.barbarianPosValue = barbarianPos;
      this.barbarianStepsValue = steps;
      const wp = this.barbarianWaypoint(barbarianPos, steps);
      const to: [number, number] = [wp.x, wp.z];
      const warning = barbarianPos >= steps - 2;
      const moved =
        this.barbarianTo !== null && (Math.abs(to[0] - this.barbarianTo[0]) > 1e-3 || Math.abs(to[1] - this.barbarianTo[1]) > 1e-3);
      if (animate && moved) {
        this.barbarianFrom = [this.barbarianShip.position.x, this.barbarianShip.position.z];
        this.barbarianStart = now;
      } else {
        this.barbarianFrom = to;
        this.barbarianStart = -1e9;
      }
      if (warning && (!this.barbarianWarning || moved)) {
        this.barbarianPulseStart = animate ? now : -1e9;
      }
      this.barbarianTo = to;
      this.barbarianYaw = wp.yaw;
      this.barbarianWarning = warning;
      this.barbarianShip.visible = true;
    }
    this.syncRaidChannelVisibility();
    const nextRoads = new Map<number, Piece>();
    roads.forEach((owner, e) => {
      if (owner === EMPTY) return;
      const prev = this.roadPieces.get(e);
      const { x, z, angle } = this.edgeXZ[e];
      nextRoads.set(e, prev?.owner === owner ? prev : { x, z, angle, owner, born: now });
    });
    this.roadPieces = nextRoads;

    const nextBuildings = new Map<number, Piece & { city: boolean }>();
    buildings.forEach((b, v) => {
      if (b === EMPTY) return;
      const owner = b & ~CITY_FLAG;
      const city = (b & CITY_FLAG) !== 0;
      const prev = this.buildingPieces.get(v);
      const [x, z] = this.vertexXZ[v];
      // Face buildings towards the island centre.
      const angle = -Math.atan2(z, x);
      nextBuildings.set(v, prev && prev.owner === owner && prev.city === city ? prev : { x, z, angle, owner, city, born: now });
    });
    this.buildingPieces = nextBuildings;

    const [rx, rz] = this.tileXZ[robber] ?? [0, 0];
    const to: [number, number] = [rx + 0.42, rz + 0.12];
    if (animate && (to[0] !== this.robberTo[0] || to[1] !== this.robberTo[1]) && this.robberFrom !== null) {
      this.robberFrom = [this.robber.position.x, this.robber.position.z];
      this.robberStart = now;
    } else {
      this.robberFrom = [to[0], to[1]];
      this.robberStart = -1e9;
    }
    this.robberTo = to;
    if (animate) this.wakeEco();
    this.updatePieces(performance.now());
    this.requestRender();
  }

  /** Keeps the island inside the screen area not covered by HUD panels. */
  setInsets(insets: Insets) {
    const same = (Object.keys(insets) as (keyof Insets)[]).every((k) => Math.abs(insets[k] - this.insets[k]) < 1);
    if (same) return;
    this.insets = { ...insets };
    this.resize();
  }

  /** Shows clickable markers on the given spots (or clears them). */
  setHighlights(h: Highlights | null) {
    this.highlights = h && h.ids.length ? h : null;
    this.hovered = -1;
    this.container.style.cursor = '';
    this.updateMarkers();
    this.requestRender();
  }

  /** Screen position (CSS pixels, relative to the container) of a spot. */
  project(kind: PickKind, id: number): { x: number; y: number } {
    const [x, z] =
      kind === 'tile' ? this.tileXZ[id] : kind === 'vertex' ? this.vertexXZ[id] : [this.edgeXZ[id].x, this.edgeXZ[id].z];
    const v = new THREE.Vector3(x, TOP + 0.1, z).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.container.clientWidth, y: ((1 - v.y) / 2) * this.container.clientHeight };
  }

  private registerBoardSprite(sprite: THREE.Sprite, baseW: number, baseH: number) {
    sprite.scale.set(baseW, baseH, 1);
    this.boardSprites.push({ sprite, baseW, baseH });
  }

  private syncBoardSpriteScales() {
    if (!this.boardSprites.length) return;
    const refDist = Math.max(8, this.fitDistance || 14);
    const camPos = this.camera.position;
    for (const item of this.boardSprites) {
      const d = item.sprite.position.distanceTo(camPos);
      // Dampen raw 1/d perspective blowup so foreground harbor/mission signs stay compact
      // and shrink out of the way during close-up macro piece inspection.
      const k = THREE.MathUtils.clamp(Math.pow(d / refDist, 0.72), 0.28, 1.12);
      item.sprite.scale.set(item.baseW * k, item.baseH * k, 1);
    }
  }

  requestRender() {
    if (this.renderQueued || this.disposed) return;
    this.renderQueued = true;
    requestAnimationFrame((t) => {
      this.renderQueued = false;
      if (this.disposed) return;
      const animating = this.updatePieces(t);
      this.controls.update(); // emits 'change' while damping, which queues the next frame
      this.syncBoardSpriteScales();
      this.renderer.render(this.scene, this.camera);
      if (animating && !this.disposed) this.requestRender();
    });
  }

  dispose() {
    this.disposed = true;
    this.unsubColorblind();
    this.container.removeEventListener('pointermove', this.onPointerMove);
    this.container.removeEventListener('pointerdown', this.onPointerDown);
    this.container.removeEventListener('pointerup', this.onPointerUp);
    this.container.removeEventListener('pointerleave', this.onPointerLeave);
    this.onPick = undefined;
    this.onPickHarbor = undefined;
    this.onWorkshopPaintTile = undefined;
    this.onHoverTile = undefined;
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.tabletopProps.dispose();
    this.archipelagoScene.dispose();
    this.beach.geometry.dispose();
    this.shallows.geometry.dispose();
    this.innerLagoon.geometry.dispose();
    for (const d of this.raidChannelDisposables) d.dispose();
    this.raidChannelDisposables = [];
    for (const d of this.disposables) d.dispose();
    for (const d of this.sceneDisposables) d.dispose();
    for (const mat of this.seatEmblemMaterials.values()) {
      mat.map?.dispose();
      mat.dispose();
    }
    this.seatEmblemMaterials.clear();
    this.seatEmblemSprites.length = 0;
    this.seatEmblems.clear();
    for (const t of this.numberTextures.values()) t.dispose();
    for (const t of this.harborTextures.values()) t.dispose();
    for (const t of this.fishingTextures.values()) t.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- input ----

  private intersectBoard(ev: PointerEvent): THREE.Vector3 | null {
    const rect = this.container.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointerNdc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    return this.raycaster.ray.intersectPlane(this.plane, this.hitPoint);
  }

  private tileAt(hit: THREE.Vector3 | null): number {
    if (!hit) return -1;
    let best = -1;
    let bestDist = TILE_HOVER_RADIUS;
    for (let t = 0; t < this.tileXZ.length; t++) {
      const [x, z] = this.tileXZ[t];
      const d = Math.hypot(hit.x - x, hit.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
    }
    return best;
  }

  private spotAt(hit: THREE.Vector3 | null): number {
    const h = this.highlights;
    if (!h || !hit) return -1;
    let best = -1;
    let bestDist = PICK_RADIUS[h.kind];
    for (const id of h.ids) {
      const [x, z] = h.kind === 'tile' ? this.tileXZ[id] : h.kind === 'vertex' ? this.vertexXZ[id] : [this.edgeXZ[id].x, this.edgeXZ[id].z];
      const d = Math.hypot(hit.x - x, hit.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = id;
      }
    }
    return best;
  }

  private harborAt(ev: PointerEvent): number {
    if (!this.harborDockXZ.length) return -1;
    const rect = this.container.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;

    this.pointerNdc.set((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const seaHit = this.raycaster.ray.intersectPlane(this.seaPlane, new THREE.Vector3());

    let bestSlot = -1;
    let bestScore = 1;
    const vProj = new THREE.Vector3();
    const sculpted = Boolean(this.tileModels?.harbor?.static);

    for (let slot = 0; slot < this.harborDockXZ.length; slot++) {
      const dock = this.harborDockXZ[slot];
      if (!dock) continue;
      const [dx, dz] = dock;
      const [ox, oz] = this.harborOut[slot] ?? [0, 0];

      if (seaHit) {
        const wDist = Math.hypot(seaHit.x - dx, seaHit.z - dz) / 0.56;
        if (wDist < bestScore) {
          bestScore = wDist;
          bestSlot = slot;
        }
      }

      const anchors: [number, number, number][] = sculpted
        ? [
            [dx, 0.24, dz],
            [dx + 0.11 * oz + 0.18 * ox, 0.78, dz - 0.11 * ox + 0.18 * oz],
          ]
        : [
            [dx, 0.05, dz],
            [dx, 0.44, dz],
          ];
      for (const [ax, ay, az] of anchors) {
        vProj.set(ax, ay, az).project(this.camera);
        const sx = ((vProj.x + 1) * 0.5) * rect.width;
        const sy = ((1 - vProj.y) * 0.5) * rect.height;
        const sDist = Math.hypot(px - sx, py - sy) / 28;
        if (sDist < bestScore) {
          bestScore = sDist;
          bestSlot = slot;
        }
      }
    }
    return bestSlot;
  }

  private onPointerMove = (ev: PointerEvent) => {
    if (this.workshopPainting && this.workshopState?.enabled) {
      const hit = this.intersectBoard(ev);
      const tile = this.tileAt(hit);
      if (tile >= 0 && tile !== this.lastWorkshopTile) {
        this.lastWorkshopTile = tile;
        this.hoveredTile = tile;
        this.onWorkshopPaintTile?.(tile, true);
        this.updateWorkshopOverlays();
        this.requestRender();
      }
      return;
    }

    if (ev.pointerType === 'touch') return;
    if (this.pointerDown && !this.dragging && Math.hypot(ev.clientX - this.pointerDown.x, ev.clientY - this.pointerDown.y) > 6) {
      this.dragging = true;
    }
    if (this.dragging || (ev.buttons !== 0 && !this.pointerDown)) {
      if (this.hoveredTile !== -1) {
        this.hoveredTile = -1;
        this.onHoverTile?.(null);
        if (this.workshopState?.enabled) {
          this.updateWorkshopOverlays();
          this.requestRender();
        }
      }
      return;
    }

    const ws = this.workshopState;
    if (ws?.enabled) {
      const hSlot = this.onPickHarbor ? this.harborAt(ev) : -1;
      const hit = hSlot < 0 ? this.intersectBoard(ev) : null;
      const tile = hSlot < 0 ? this.tileAt(hit) : -1;
      const prevTile = this.hoveredTile;
      this.hoveredHarbor = hSlot;
      this.hoveredTile = tile;
      this.container.style.cursor = hSlot >= 0 || tile >= 0 ? 'pointer' : '';
      if (this.onHoverTile) {
        if (tile >= 0) this.onHoverTile({ tile, clientX: ev.clientX, clientY: ev.clientY });
        else if (prevTile !== -1) this.onHoverTile(null);
      }
      if (tile !== prevTile) {
        this.updateWorkshopOverlays();
        this.requestRender();
      }
      return;
    }

    const hit = this.highlights || this.onHoverTile ? this.intersectBoard(ev) : null;
    if (this.onHoverTile) {
      const tile = this.tileAt(hit);
      if (tile >= 0) {
        this.hoveredTile = tile;
        this.onHoverTile({ tile, clientX: ev.clientX, clientY: ev.clientY });
      } else if (this.hoveredTile !== -1) {
        this.hoveredTile = -1;
        this.onHoverTile(null);
      }
    }
    if (!this.highlights) return;
    const id = this.spotAt(hit);
    if (id !== this.hovered) {
      this.hovered = id;
      this.container.style.cursor = id >= 0 ? 'pointer' : '';
      this.updateMarkers();
      this.requestRender();
    }
  };

  private onPointerDown = (ev: PointerEvent) => {
    this.pointerDown = ev.button === 0 && ev.isPrimary ? { x: ev.clientX, y: ev.clientY, t: performance.now() } : null;
    this.dragging = false;
    this.wakeEco(6000);

    if (this.workshopState?.enabled && ev.button === 0 && !ev.shiftKey && !ev.altKey) {
      const hSlot = this.onPickHarbor ? this.harborAt(ev) : -1;
      if (hSlot < 0 && this.workshopState.paintDrag) {
        const tile = this.tileAt(this.intersectBoard(ev));
        if (tile >= 0) {
          this.workshopPainting = true;
          this.lastWorkshopTile = tile;
          this.controls.enabled = false;
          this.onWorkshopPaintTile?.(tile, false);
        }
      }
    }

    this.requestRender();
  };

  private onPointerUp = (ev: PointerEvent) => {
    const down = this.pointerDown;
    this.pointerDown = null;
    const wasWorkshopPainting = this.workshopPainting;
    this.workshopPainting = false;
    this.lastWorkshopTile = -1;
    if (!this.controls.enabled) this.controls.enabled = true;
    this.dragging = false;

    if (this.workshopState?.enabled) {
      if (!down || wasWorkshopPainting) return;
      if (Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 8 || performance.now() - down.t > 600) return;
      const hSlot = this.onPickHarbor ? this.harborAt(ev) : -1;
      if (hSlot >= 0) {
        this.onPickHarbor?.(hSlot);
        return;
      }
      const tile = this.tileAt(this.intersectBoard(ev));
      if (tile >= 0) this.onWorkshopPaintTile?.(tile, false);
      return;
    }

    if (!down || !this.highlights) return;
    // A drag rotates the camera; only short, still presses count as clicks.
    if (Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 8 || performance.now() - down.t > 600) return;
    const id = this.spotAt(this.intersectBoard(ev));
    if (id >= 0) this.onPick?.(this.highlights.kind, id);
  };

  private onPointerLeave = () => {
    this.dragging = false;
    this.workshopPainting = false;
    this.lastWorkshopTile = -1;
    this.hoveredHarbor = -1;
    if (!this.controls.enabled) this.controls.enabled = true;
    if (this.hoveredTile !== -1) {
      this.hoveredTile = -1;
      this.onHoverTile?.(null);
      if (this.workshopState?.enabled) {
        this.updateWorkshopOverlays();
      }
    }
    if (this.hovered !== -1 || this.workshopState?.enabled) {
      this.hovered = -1;
      this.container.style.cursor = '';
      this.updateMarkers();
      this.requestRender();
    }
  };

  // ---- internals ----

  private attachRenderer(renderer: THREE.WebGPURenderer) {
    const backend = renderer.backend as { isWebGPUBackend?: boolean; device?: DeviceLike };
    this._backend = backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2';
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.container.appendChild(renderer.domElement);
    // A WebGPU device can be lost at any time (driver reset, GPU process
    // crash, broken adapters). Rebuild on WebGL2 instead of showing nothing.
    backend.device?.lost.then((info) => {
      if (info.reason !== 'destroyed' && renderer === this.renderer) void this.fallBackToWebGL(info.message);
    });
  }

  private async fallBackToWebGL(reason: string) {
    if (this.recovering) return;
    this.recovering = true;
    console.warn(`WebGPU device lost (${reason}); switching to WebGL2.`);
    const old = this.renderer;
    const next = createRenderer(true);
    await next.init();
    old.domElement.remove();
    try {
      old.dispose();
    } catch {
      // The lost device may refuse to release resources; nothing to do.
    }
    this.renderer = next;
    this.attachRenderer(next);
    this.recovering = false;
    this.onBackendChange?.(this._backend);
    this.resize();
  }

  /** Writes piece matrices for time `now`; returns true while animating. */
  private updatePieces(now: number): boolean {
    const docVisible = typeof document === 'undefined' || !document.hidden;
    const ecoActive = this._ecoMotion && docVisible && now < this.ecoWakeUntil;
    let animating = ecoActive;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const qSub = new THREE.Quaternion();
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const piv = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();

    // Subtle candle/hearth breathing in sunset/night themes + boost during active resource production
    let prodFlare = 0;
    for (const [tile, started] of this.productionBoosts) {
      const age = now - started;
      if (age >= PRODUCTION_BOOST_MS) {
        this.productionBoosts.delete(tile);
      } else {
        animating = true;
        prodFlare = Math.max(prodFlare, Math.sin((age / PRODUCTION_BOOST_MS) * Math.PI));
      }
    }
    const glowCfg = THEME_GLOW[this._theme];
    const hearthWave =
      ecoActive && this._theme !== 'day' ? 1 + 0.065 * Math.sin(now * 0.0042) + 0.035 * Math.sin(now * 0.0097) : 1;
    const crystalWave =
      ecoActive && this._theme !== 'day' ? 1 + 0.08 * Math.sin(now * 0.0031 + 1.2) : 1;
    this.glbGlowMaterial.emissiveIntensity = glowCfg.intensity * hearthWave + prodFlare * 0.75;
    this.glbCoolGlowMaterial.emissiveIntensity = glowCfg.coolIntensity * crystalWave + prodFlare * 0.45;

    // Spin tile rotors (wheat-field windmills, gold-canyon waterwheels, fog-vortex mist clouds)
    for (const group of this.tileRotorGroups) {
      if (!group.spots.length) continue;
      s.set(1, 1, 1);
      group.spots.forEach((spot, idx) => {
        const boostStart = this.productionBoosts.get(spot.tile);
        const boost =
          boostStart !== undefined && now - boostStart < PRODUCTION_BOOST_MS
            ? Math.sin(((now - boostStart) / PRODUCTION_BOOST_MS) * Math.PI)
            : 0;
        const dirSign = spot.speed < 0 ? -1 : 1;
        const spin = this._ecoMotion
          ? now * 0.001 * spot.speed + spot.phase + dirSign * boost * 1.9
          : spot.phase;
        qSub.setFromAxisAngle(spot.axis, spin);
        q.copy(spot.baseQuat).premultiply(qSub);
        group.mesh.setMatrixAt(idx, m.compose(p.set(spot.x, spot.y, spot.z), q, s));
      });
      this.commit(group.mesh, group.spots.length);
    }

    // Wave coastal harbor swallowtail pennants & pirate-lair battle flags in the sea breeze
    for (const bg of this.bannerGroups) {
      if (!bg.spots.length) continue;
      s.set(1, 1, 1);
      bg.spots.forEach((hb, idx) => {
        const waveYaw = ecoActive ? Math.sin(now * 0.0043 + hb.phase) * 0.21 : 0;
        const waveRoll = ecoActive ? Math.cos(now * 0.0058 + hb.phase * 0.8) * 0.068 : 0;
        euler.set(0, hb.yaw + waveYaw, waveRoll);
        qSub.setFromEuler(euler);
        bg.mesh.setMatrixAt(idx, m.compose(p.set(hb.x, hb.y, hb.z), qSub, s));
      });
      this.commit(bg.mesh, bg.spots.length);
    }
    if (this.harborSkiffs && this.harborSkiffSpots.length) {
      s.set(1, 1, 1);
      this.harborSkiffSpots.forEach((sk, idx) => {
        const bob = ecoActive ? Math.sin(now * 0.0024 + sk.phase) * 0.011 : 0;
        const roll = ecoActive ? Math.sin(now * 0.0021 + sk.phase * 1.3) * 0.055 : 0;
        const pitch = ecoActive ? Math.cos(now * 0.0018 + sk.phase * 0.8) * 0.032 : 0;
        euler.set(roll, sk.yaw, pitch);
        qSub.setFromEuler(euler);
        this.harborSkiffs!.setMatrixAt(idx, m.compose(p.set(sk.x, sk.y + bob, sk.z), qSub, s));
      });
      this.commit(this.harborSkiffs, this.harborSkiffSpots.length);
    }

    // Board frame corner compass needles gently oscillating in the sea breeze
    if (this.compassNeedles && this.compassNeedleSpots.length) {
      s.set(1, 1, 1);
      this.compassNeedleSpots.forEach((cn, idx) => {
        const nYaw = ecoActive
          ? Math.sin(now * 0.0022 + cn.phase) * 0.14 + Math.sin(now * 0.0053 + cn.phase * 1.7) * 0.045
          : 0;
        qSub.setFromAxisAngle(up, nYaw);
        this.setBatchAt(this.compassNeedles, idx, m.compose(p.set(cn.x, cn.y, cn.z), qSub, s), color);
      });
      this.commitBatch(this.compassNeedles, this.compassNeedleSpots.length);
    }

    // Open-ocean `Tile_Sea__buoy_*` channel bell buoys swaying on waves (yielding when Pirate Ship occupies tile)
    if (this.seaBuoys && this.seaBuoySpots.length) {
      s.set(1, 1, 1);
      let nBuoy = 0;
      for (const sb of this.seaBuoySpots) {
        if (this.pirateTile !== null && sb.tile === this.pirateTile) continue;
        const bob = ecoActive ? Math.sin(now * 0.0023 + sb.phase) * 0.012 : 0;
        const roll = ecoActive ? Math.sin(now * 0.0019 + sb.phase * 1.2) * 0.075 : 0;
        const pitch = ecoActive ? Math.cos(now * 0.0021 + sb.phase * 0.85) * 0.065 : 0;
        euler.set(roll, sb.yaw, pitch);
        qSub.setFromEuler(euler);
        this.setBatchAt(this.seaBuoys, nBuoy++, m.compose(p.set(sb.x, sb.y + bob, sb.z), qSub, s), color);
      }
      this.commitBatch(this.seaBuoys, nBuoy);
    }

    // Fishermen & Explorers shoals: 1 regal gold fish + 2 silver-cobalt fish leaping along parabolic arcs
    if ((this.shoalFishGold || this.shoalFishSilver) && this.shoalFishSpots.length) {
      const LEAP_SPAN = 0.88;
      const DELTA_THETA = (108 * Math.PI) / 180;
      const zWater = 0.022;
      const vFwd = new THREE.Vector3();
      const vUpRef = new THREE.Vector3();
      const vRight = new THREE.Vector3();
      const vUpTrue = new THREE.Vector3();
      const mRot = new THREE.Matrix4();
      let nGold = 0;
      let nSilver = 0;

      for (const sp of this.shoalFishSpots) {
        let sLeap: number;
        let visScale: number;
        if (this._ecoMotion) {
          const ph = (((now * 0.00028 + sp.seedPhase + sp.ph0) % 1) + 1) % 1;
          if (ph <= LEAP_SPAN) {
            sLeap = ph / LEAP_SPAN;
            const eIn = Math.min(1, Math.max(0, sLeap / 0.11));
            const eOut = Math.min(1, Math.max(0, (sLeap - 0.89) / 0.11));
            visScale = Math.max(
              0.001,
              eIn * eIn * (3 - 2 * eIn) * (1 - eOut * eOut * (3 - 2 * eOut)),
            );
          } else {
            sLeap = 0;
            visScale = 0.0005;
          }
        } else {
          sLeap = sp.restS;
          visScale = 1;
        }

        const ang = sp.th0 + DELTA_THETA * sLeap;
        const cosY = Math.cos(sp.shoalYaw);
        const sinY = Math.sin(sp.shoalYaw);
        const lx = sp.rOrb * Math.cos(ang) * sp.shoalScale;
        const lz = -sp.rOrb * Math.sin(ang) * sp.shoalScale;
        const ly = (zWater + (sp.zApex - zWater) * 4 * sLeap * (1 - sLeap)) * sp.shoalScale;
        const wx = sp.cx + lx * cosY + lz * sinY;
        const wz = sp.cz - lx * sinY + lz * cosY;
        const wy = sp.cy + ly;

        const vXY = sp.rOrb * DELTA_THETA;
        const flx = -Math.sin(ang) * vXY;
        const flz = -Math.cos(ang) * vXY;
        const fly = 0.78 * (sp.zApex - zWater) * 4 * (1 - 2 * sLeap);
        vFwd.set(flx * cosY + flz * sinY, fly, -flx * sinY + flz * cosY).normalize();

        const bank = 0.28 * Math.sin(Math.PI * sLeap);
        const ulx = -Math.cos(ang) * bank;
        const ulz = Math.sin(ang) * bank;
        vUpRef.set(ulx * cosY + ulz * sinY, 1, -ulx * sinY + ulz * cosY).normalize();

        vRight.crossVectors(vFwd, vUpRef).normalize();
        vUpTrue.crossVectors(vRight, vFwd).normalize();
        mRot.makeBasis(vFwd, vUpTrue, vRight);
        qSub.setFromRotationMatrix(mRot);

        const fScale = sp.shoalScale * visScale;
        s.set(fScale, fScale, fScale);
        m.compose(p.set(wx, wy, wz), qSub, s);
        if (sp.isGold && this.shoalFishGold) {
          this.shoalFishGold.setMatrixAt(nGold++, m);
        } else if (!sp.isGold && this.shoalFishSilver) {
          this.shoalFishSilver.setMatrixAt(nSilver++, m);
        }
      }
      if (this.shoalFishGold) this.commit(this.shoalFishGold, nGold);
      if (this.shoalFishSilver) this.commit(this.shoalFishSilver, nSilver);
    }

    // Pasture 5 frolicking sheep running with full multi-joint leg/knee/head/tail gait along meadow arcs
    if (this.pastureSheep && this.pastureSheepSpots.length) {
      this.pastureSheepSpots.forEach((sp, idx) => {
        const { arc } = sp;
        const boostStart = this.productionBoosts.get(sp.tile);
        const boost =
          boostStart !== undefined && now - boostStart < PRODUCTION_BOOST_MS
            ? Math.sin(((now - boostStart) / PRODUCTION_BOOST_MS) * Math.PI)
            : 0;
        const raw = this._ecoMotion
          ? (((now * 0.000185 + sp.tilePhase + arc.phase + boost * 0.12) % 1) + 1) % 1
          : (sp.tilePhase + arc.phase) % 1;
        const st = evalSheepSpotState(arc, raw, ecoActive, boost);
        const angBl = ((arc.degA + (arc.degB - arc.degA) * st.u) * Math.PI) / 180;
        const rr = arc.rA + (arc.rB - arc.rA) * st.u + st.drTurn;
        const lx = rr * Math.cos(angBl);
        const lz = -rr * Math.sin(angBl);

        const hs = arc.heights;
        const hf = Math.min(hs.length - 1, Math.max(0, st.u * (hs.length - 1)));
        const h0 = Math.floor(hf);
        const h1 = Math.min(hs.length - 1, h0 + 1);
        const baseY = hs[h0] + (hs[h1] - hs[h0]) * (hf - h0);

        const cosY = Math.cos(sp.tileYaw);
        const sinY = Math.sin(sp.tileYaw);
        const wx = sp.cx + lx * cosY + lz * sinY;
        const wz = sp.cz - lx * sinY + lz * cosY;

        const totalYaw = sp.tileYaw + angBl + st.yawOff;
        if (this.pastureSheepInstBuf) {
          const arr = this.pastureSheepInstBuf.array as Float32Array;
          const o = idx * 8;
          arr[o] = st.phi;
          arr[o + 1] = st.runEnv;
          arr[o + 2] = st.bmix;
          arr[o + 3] = st.turnSigned;
          arr[o + 4] = st.pitch;
          arr[o + 5] = totalYaw;
          arr[o + 6] = arc.scale;
          arr[o + 7] = 0;
        }
        this.pastureSheep!.setMatrixAt(idx, m.makeTranslation(wx, baseY + st.hopY, wz));
      });
      if (this.pastureSheepInstBuf) this.pastureSheepInstBuf.needsUpdate = true;
      this.commit(this.pastureSheep, this.pastureSheepSpots.length);
    }

    // Mountains sapphire-laden minecart gliding smoothly back-and-forth along iron rails
    if (this.mountainCarts && this.mountainCartSpots.length) {
      s.set(1, 1, 1);
      this.mountainCartSpots.forEach((cs, idx) => {
        const boostStart = this.productionBoosts.get(cs.tile);
        const boost =
          boostStart !== undefined && now - boostStart < PRODUCTION_BOOST_MS
            ? Math.sin(((now - boostStart) / PRODUCTION_BOOST_MS) * Math.PI)
            : 0;
        const w = this._ecoMotion ? now * 0.00135 + cs.phase + boost * 1.4 : cs.phase;
        const ds = cs.amp * (-0.93 * Math.cos(w) + 0.07 * Math.cos(3 * w));
        p.set(
          cs.x + cs.slideAxis.x * ds,
          cs.y + cs.slideAxis.y * ds,
          cs.z + cs.slideAxis.z * ds,
        );
        this.setBatchAt(this.mountainCarts, idx, m.compose(p, cs.baseQuat, s), color);
      });
      this.commitBatch(this.mountainCarts, this.mountainCartSpots.length);
    }

    const placeProcedural = (mesh: THREE.InstancedMesh, i: number, piece: Piece, y: number) => {
      const t = Math.min(1, (now - piece.born) / DROP_MS);
      if (t < 1) animating = true;
      const k = Math.max(0.001, easeOutBack(t));
      q.setFromAxisAngle(up, piece.angle);
      s.set(k, k, k);
      p.set(piece.x, y + (1 - Math.min(1, t * 1.4)) * 1.2, piece.z);
      mesh.setMatrixAt(i, m.compose(p, q, s));
      mesh.setColorAt(i, color.setHex(PLAYER_COLORS[piece.owner]));
    };

    let n = 0;
    let nRoadPlinth = 0;
    for (const piece of this.roadPieces.values()) {
      const tr = Math.min(1, (now - piece.born) / DROP_MS);
      const kr = Math.max(0.001, easeOutBack(tr));
      const dropY = (1 - Math.min(1, tr * 1.4)) * 1.1;
      const ownerHex = PLAYER_COLORS[piece.owner];
      if (this.glbRoads) {
        if (tr < 1) animating = true;
        q.setFromAxisAngle(up, piece.angle);
        s.set(kr, kr, kr);
        p.set(piece.x, TOP + 0.006 + dropY, piece.z);
        this.setBatchAt(this.glbRoads, n++, m.compose(p, q, s), color, ownerHex);

        p.set(piece.x, TOP + dropY, piece.z);
        this.roadPlinthRims.setMatrixAt(nRoadPlinth, m.compose(p, q, s));
        this.roadPlinthFills.setMatrixAt(nRoadPlinth, m.compose(p, q, s));
        this.roadPlinthFills.setColorAt(nRoadPlinth, color.setHex(ownerHex));
        nRoadPlinth++;
      } else {
        placeProcedural(this.roads, n++, piece, TOP + 0.045);
      }
    }
    if (this.glbRoads) this.commitBatch(this.glbRoads, n);
    else this.commit(this.roads, n);
    this.commit(this.roadPlinthRims, nRoadPlinth);
    this.commit(this.roadPlinthFills, nRoadPlinth);

    let nbr = 0;
    let nbrFlags = 0;
    const bridgeFlagMounts = this.pieceModels?.bridge.flagMounts ?? [];
    for (const [edgeId, piece] of this.bridgePieces) {
      if (this.glbBridges) {
        const tb = Math.min(1, (now - piece.born) / DROP_MS);
        if (tb < 1) animating = true;
        const kb = Math.max(0.001, easeOutBack(tb));
        const dropY = (1 - Math.min(1, tb * 1.4)) * 1.15;
        const ownerHex = PLAYER_COLORS[piece.owner];
        const baseY = TOP + 0.018 + dropY;
        q.setFromAxisAngle(up, piece.angle);
        s.set(kb, kb, kb);
        p.set(piece.x, baseY, piece.z);
        this.setBatchAt(this.glbBridges, nbr++, m.compose(p, q, s), color, ownerHex);
        if (this.glbBridgeFlags && bridgeFlagMounts.length) {
          bridgeFlagMounts.forEach((mnt, mi) => {
            piv.set(mnt.pivot[0] * kb, mnt.pivot[1] * kb, mnt.pivot[2] * kb).applyQuaternion(q);
            const waveYaw = ecoActive ? Math.sin(now * 0.0048 + edgeId * 1.3 + mi * 1.45) * 0.22 : 0;
            const waveRoll = ecoActive ? Math.cos(now * 0.0061 + edgeId * 0.9 + mi * 1.1) * 0.065 : 0;
            euler.set(0, piece.angle + mnt.yaw + waveYaw, waveRoll);
            qSub.setFromEuler(euler);
            p.set(piece.x + piv.x, baseY + piv.y, piece.z + piv.z);
            this.setBatchAt(this.glbBridgeFlags, nbrFlags++, m.compose(p, qSub, s), color, ownerHex);
          });
        }
      } else {
        placeProcedural(this.bridges, nbr++, piece, TOP);
      }
    }
    if (this.glbBridges) {
      this.commitBatch(this.glbBridges, nbr);
      this.commitBatch(this.glbBridgeFlags, nbrFlags);
    } else {
      this.commit(this.bridges, nbr);
    }

    let ncm = 0;
    for (const [camelKey, piece] of this.camelPieces) {
      const tc = Math.min(1, (now - piece.born) / DROP_MS);
      if (tc < 1) animating = true;
      const kc = Math.max(0.001, easeOutBack(tc));
      if (this.glbCamels) {
        const phase = camelKey * 0.91;
        const gaitW = now * 0.0028 + phase;
        const bobY = ecoActive ? Math.abs(Math.sin(gaitW)) * 0.0065 : 0;
        const roll = ecoActive ? Math.sin(gaitW) * 0.034 : 0;
        const pitch = ecoActive ? Math.cos(gaitW * 2) * 0.022 : 0;
        euler.set(roll, piece.angle, pitch);
        q.setFromEuler(euler);
        const sc = kc * 0.92;
        s.set(sc, sc, sc);
        p.set(piece.x, TOP + bobY + (1 - Math.min(1, tc * 1.4)) * 1.1, piece.z);
        this.setBatchAt(this.glbCamels, ncm++, m.compose(p, q, s), color);
      } else {
        q.setFromAxisAngle(up, piece.angle);
        s.set(kc, kc, kc);
        p.set(piece.x, TOP + (1 - Math.min(1, tc * 1.4)) * 1.1, piece.z);
        this.camels.setMatrixAt(ncm++, m.compose(p, q, s));
      }
    }
    if (this.glbCamels) this.commitBatch(this.glbCamels, ncm);
    else this.commit(this.camels, ncm);

    let nsh = 0;
    for (const [edgeId, piece] of this.shipPieces) {
      const ts = Math.min(1, (now - piece.born) / DROP_MS);
      if (ts < 1) animating = true;
      const ks = Math.max(0.001, easeOutBack(ts));
      const phase = edgeId * 1.37;
      const bob = ecoActive ? Math.sin(now * 0.0023 + phase) * 0.011 : 0;
      const roll = ecoActive ? Math.sin(now * 0.0021 + phase * 1.3) * 0.045 : 0;
      const pitch = ecoActive ? Math.cos(now * 0.0018 + phase * 0.7) * 0.024 : 0;
      euler.set(roll, piece.angle, pitch);
      q.setFromEuler(euler);
      s.set(ks, ks, ks);
      p.set(piece.x, WATER + bob + (1 - Math.min(1, ts * 1.4)) * 1.1, piece.z);
      m.compose(p, q, s);
      if (this.glbShips) {
        this.setBatchAt(this.glbShips, nsh++, m, color, PLAYER_COLORS[piece.owner]);
      } else {
        this.ships.setMatrixAt(nsh, m);
        this.ships.setColorAt(nsh, color.setHex(PLAYER_COLORS[piece.owner]));
        nsh++;
      }
    }
    if (this.glbShips) this.commitBatch(this.glbShips, nsh);
    else this.commit(this.ships, nsh);

    if (this.pirateTo) {
      const tp = Math.min(1, (now - this.pirateStart) / ROBBER_MS);
      const from = this.pirateFrom ?? this.pirateTo;
      const ep = easeInOut(tp);
      const swell = ecoActive ? Math.sin(now * 0.0022 + 0.8) * 0.014 : 0;
      this.pirate.position.set(
        from[0] + (this.pirateTo[0] - from[0]) * ep,
        WATER + swell + Math.sin(Math.PI * tp) * 0.25,
        from[1] + (this.pirateTo[1] - from[1]) * ep,
      );
      this.pirate.rotation.set(
        ecoActive ? Math.sin(now * 0.0019) * 0.04 : 0,
        0.6,
        ecoActive ? Math.cos(now * 0.0016) * 0.025 : 0,
      );
      if (tp < 1) animating = true;
    }
    if (this.barbarianTo) {
      const tb = Math.min(1, (now - this.barbarianStart) / ROBBER_MS);
      const from = this.barbarianFrom ?? this.barbarianTo;
      const eb = easeInOut(tb);
      const bSwell = ecoActive ? Math.sin(now * 0.002 + 2.1) * 0.015 : 0;
      this.barbarianShip.position.set(
        from[0] + (this.barbarianTo[0] - from[0]) * eb,
        WATER + bSwell + Math.sin(Math.PI * tb) * 0.18,
        from[1] + (this.barbarianTo[1] - from[1]) * eb,
      );
      this.barbarianShip.rotation.set(
        ecoActive ? Math.sin(now * 0.0018 + 1.1) * 0.038 : 0,
        this.barbarianYaw,
        0,
      );
      if (tb < 1) animating = true;

      if (this.barbarianPennant) {
        const waveYaw = ecoActive ? Math.sin(now * 0.0049 + 0.7) * 0.24 : 0;
        const waveRoll = ecoActive ? Math.cos(now * 0.0063 + 0.4) * 0.08 : 0;
        this.barbarianPennant.rotation.set(waveRoll, waveYaw, 0);
      }
      if (this.barbarianForePennant) {
        const fYaw = ecoActive ? Math.sin(now * 0.0061 - 0.5) * 0.26 : 0;
        const fRoll = ecoActive ? Math.sin(now * 0.0079 + 0.4) * 0.11 : 0;
        this.barbarianForePennant.rotation.set(fRoll, fYaw, 0);
      }

      if (this.barbarianOars && this.barbarianOarMounts.length) {
        const bScale = 1.08;
        const oarEuler = new THREE.Euler(0, 0, 0, 'YZX');
        s.set(bScale, bScale, bScale);
        this.barbarianOarMounts.forEach((mnt, oi) => {
          const th = (ecoActive ? now * 0.0046 : 0.4) - mnt.idx * 0.14;
          const swp = 0.25 * Math.cos(th);
          const rx = mnt.sgn * (0.34 + 0.32 * (1 - Math.sin(th)));
          const ry = mnt.ryMid + 0.16 * Math.sin(th);
          const rz = mnt.sgn * (Math.PI * 0.5 - swp);
          oarEuler.set(rx, rz, -ry, 'YZX');
          qSub.setFromEuler(oarEuler);
          p.set(mnt.pivot[0] * bScale, mnt.pivot[1] * bScale, mnt.pivot[2] * bScale);
          this.barbarianOars!.setMatrixAt(oi, m.compose(p, qSub, s));
        });
        this.commit(this.barbarianOars, this.barbarianOarMounts.length);
      }

      const usingGlbPirate = Boolean(this.pieceModels?.pirateShip.static);
      const fireThemeMul = this._theme === 'night' ? 1.42 : this._theme === 'sunset' ? 1.26 : 1.12;
      const fireFlicker = ecoActive ? 1 + 0.08 * Math.sin(now * 0.011) + 0.05 * Math.sin(now * 0.023 + 1.1) : 1;
      if (this.barbarianWarning) {
        const elapsed = now - this.barbarianPulseStart;
        const pulsing = elapsed >= 0 && elapsed < BARBARIAN_PULSE_MS;
        if (pulsing) animating = true;
        const wave = pulsing ? 0.5 + 0.5 * Math.sin((elapsed / BARBARIAN_PULSE_MS) * Math.PI * 6 - Math.PI / 2) : 0.75;
        if (this.usingDedicatedBarbarianGlb) {
          this.barbarianSailMat.color.setHex(0xffffff);
          this.barbarianSailMat.emissive.setHex(0x6e0d14);
          this.barbarianSailMat.emissiveIntensity = 0.18 + 0.34 * wave;
          if (this.barbarianFireMat) {
            const fMul = (fireThemeMul + 0.42 * wave) * fireFlicker;
            this.barbarianFireMat.color.setRGB(fMul, fMul * 0.94, fMul * 0.88);
          }
        } else {
          this.barbarianSailMat.color.setHex(usingGlbPirate ? 0xc89a9e : 0x3b1218);
          this.barbarianSailMat.emissive.setHex(0x8f141c);
          this.barbarianSailMat.emissiveIntensity = 0.42 + 0.52 * wave;
          this.barbarianGlowMat.emissiveIntensity = 0.8 + 0.7 * wave;
        }
        this.barbarianRing.visible = true;
        const rs = 0.94 + 0.22 * wave;
        this.barbarianRing.scale.set(rs, 1, rs);
        this.barbarianRingMat.opacity = 0.38 + 0.44 * wave;
      } else {
        if (this.usingDedicatedBarbarianGlb) {
          this.barbarianSailMat.color.setHex(0xffffff);
          this.barbarianSailMat.emissive.setHex(0x000000);
          this.barbarianSailMat.emissiveIntensity = 0;
          if (this.barbarianFireMat) {
            const fMul = fireThemeMul * fireFlicker;
            this.barbarianFireMat.color.setRGB(fMul, fMul * 0.96, fMul * 0.92);
          }
        } else {
          this.barbarianSailMat.color.setHex(usingGlbPirate ? 0xb8b2be : 0x221c24);
          this.barbarianSailMat.emissive.setHex(0x000000);
          this.barbarianSailMat.emissiveIntensity = 0;
          this.barbarianGlowMat.emissiveIntensity = 0.35;
        }
        this.barbarianRing.visible = false;
      }
    }

    // Citadels mode: 7 `Ritual_RaidBuoy` beacon buoys lining the barbarian approach channel
    if (this.glbRaidBuoysStatic) {
      if (this.barbarianPosValue !== null) {
        const steps = this.barbarianStepsValue;
        const bPos = this.barbarianPosValue;
        const elapsedWarn = now - this.barbarianPulseStart;
        const siegeWave = this.barbarianWarning
          ? 0.5 + 0.5 * Math.sin((Math.max(0, elapsedWarn) / BARBARIAN_PULSE_MS) * Math.PI * 6)
          : 0;
        if (this.barbarianWarning && elapsedWarn >= 0 && elapsedWarn < BARBARIAN_PULSE_MS) {
          animating = true;
        }
        const flicker = ecoActive ? 1 + 0.09 * Math.sin(now * 0.012) : 1;
        let nStatic = 0;
        let nGlow = 0;
        s.set(1, 1, 1);

        for (let i = 0; i < steps; i++) {
          const wp = this.barbarianWaypoint(i, steps);
          // Place beacon buoy 0.52m starboard of the flagship keel line for 0-clipping sea-lane framing
          const latX = Math.sin(wp.yaw) * 0.52;
          const latZ = Math.cos(wp.yaw) * 0.52;
          const bx = wp.x + latX;
          const bz = wp.z + latZ;
          const ph = i * 1.19 + 0.5;
          const bob = ecoActive ? Math.sin(now * 0.0023 + ph) * 0.013 : 0;
          const roll = ecoActive ? Math.sin(now * 0.002 + ph * 1.2) * 0.068 : 0;
          const pitch = ecoActive ? Math.cos(now * 0.0018 + ph * 0.9) * 0.052 : 0;
          euler.set(roll, wp.yaw, pitch);
          qSub.setFromEuler(euler);
          m.compose(p.set(bx, WATER + bob, bz), qSub, s);
          this.glbRaidBuoysStatic.setMatrixAt(nStatic++, m);

          if (this.glbRaidBuoysGlow) {
            const isSiegeSlot = i === steps - 1;
            const isLit = i < bPos || (isSiegeSlot && this.barbarianWarning);
            if (isLit) {
              this.glbRaidBuoysGlow.setMatrixAt(nGlow, m);
              if (isSiegeSlot && this.barbarianWarning) {
                const boost = 0.85 + 0.55 * siegeWave;
                this.glbRaidBuoysGlow.setColorAt(nGlow, color.setRGB(boost, boost * 0.52, boost * 0.32));
              } else {
                const warm = 0.96 * flicker;
                this.glbRaidBuoysGlow.setColorAt(nGlow, color.setRGB(warm, warm * 0.92, warm * 0.82));
              }
              nGlow++;
            }
          }
        }
        this.commit(this.glbRaidBuoysStatic, nStatic);
        if (this.glbRaidBuoysGlow) this.commit(this.glbRaidBuoysGlow, nGlow);
      } else {
        if (this.glbRaidBuoysStatic.count > 0) this.commit(this.glbRaidBuoysStatic, 0);
        if (this.glbRaidBuoysGlow && this.glbRaidBuoysGlow.count > 0) this.commit(this.glbRaidBuoysGlow, 0);
      }
    }

    const metroByVertex = new Map<number, number>();
    for (const metro of this.metropolisPieces) metroByVertex.set(metro.vertex, metro.track);

    let ns = 0;
    let nc = 0;
    let nmGlb = 0;
    let nSmoke = 0;
    let nVtxPlinth = 0;
    const emitVertexPlinth = (x: number, z: number, dropY: number, scaleK: number, ownerHex: number) => {
      qSub.identity();
      s.set(scaleK, Math.min(1.08, scaleK), scaleK);
      p.set(x, TOP + 0.007 + dropY, z);
      this.vertexPlinthRims.setMatrixAt(nVtxPlinth, m.compose(p, qSub, s));
      p.set(x, TOP + 0.01 + dropY, z);
      this.vertexPlinthFills.setMatrixAt(nVtxPlinth, m.compose(p, qSub, s));
      this.vertexPlinthFills.setColorAt(nVtxPlinth, color.setHex(ownerHex));
      nVtxPlinth++;
    };
    const flagPivot = this.pieceModels?.city.flagPivot ?? [-0.165, 0.6715, -0.005];
    const crownPivot = this.pieceModels?.metropolis.crownPivot ?? [0, 0.832, 0];

    const maxSmoke = (MAX_SPOTS + 48) * SMOKE_PUFFS_PER_CHIMNEY;
    const emitSmokeAt = (ox: number, oy: number, oz: number, kb: number, seed: number, sizeMul = 1) => {
      if (!this._ecoMotion || kb < 0.85) return;
      for (let sp = 0; sp < SMOKE_PUFFS_PER_CHIMNEY; sp++) {
        if (nSmoke >= maxSmoke) break;
        const cycle = ecoActive ? ((now * 0.00031 + seed * 0.19 + sp / SMOKE_PUFFS_PER_CHIMNEY) % 1) : (sp + 0.35) / SMOKE_PUFFS_PER_CHIMNEY;
        const bell = Math.sin(Math.PI * cycle);
        const puffScale = (0.45 + 0.75 * bell) * kb * sizeMul * (ecoActive ? 1 : 0.65);
        const driftX = Math.sin(cycle * 4.2 + seed) * 0.026 + cycle * 0.034;
        const driftZ = Math.cos(cycle * 3.6 + seed * 1.4) * 0.022 - cycle * 0.02;
        qSub.identity();
        s.set(puffScale, puffScale * 0.86, puffScale);
        p.set(ox + driftX, oy + 0.018 + cycle * 0.155 * sizeMul, oz + driftZ);
        this.smokePuffs.setMatrixAt(nSmoke++, m.compose(p, qSub, s));
      }
    };

    const emitChimneySmoke = (bx: number, by: number, bz: number, bQuat: THREE.Quaternion, kb: number, lx: number, ly: number, lz: number, seed: number) => {
      if (!this._ecoMotion || !this.pieceModels || kb < 0.85) return;
      piv.set(lx * kb, ly * kb, lz * kb).applyQuaternion(bQuat);
      emitSmokeAt(bx + piv.x, by + piv.y, bz + piv.z, kb, seed, 1);
    };

    for (const ts of this.tileSmokeSpots) {
      emitSmokeAt(ts.x, ts.y, ts.z, 1, ts.seed, 1.15);
    }

    for (const [vtx, piece] of this.buildingPieces) {
      const tb = Math.min(1, (now - piece.born) / DROP_MS);
      if (tb < 1) animating = true;
      const kb = Math.max(0.001, easeOutBack(tb));
      const dropY = (1 - Math.min(1, tb * 1.4)) * 1.2;
      const ownerHex = PLAYER_COLORS[piece.owner];

      if (piece.city) {
        emitVertexPlinth(piece.x, piece.z, dropY, kb * 1.15, ownerHex);
        const pieceBaseY = TOP + 0.02 + dropY;
        const metroTrack = metroByVertex.get(vtx);
        if (metroTrack !== undefined && this.glbMetropolises) {
          const yaw = piece.angle + Math.PI / 2;
          q.setFromAxisAngle(up, yaw);
          s.set(kb, kb, kb);
          p.set(piece.x, pieceBaseY, piece.z);
          const trackHex = METROPOLIS_COLORS[metroTrack] ?? 0xffca3a;
          this.setBatchAt(this.glbMetropolises, nmGlb, m.compose(p, q, s), color, ownerHex, trackHex);
          if (this.glbMetroCrowns) {
            const bobY = ecoActive ? Math.sin(now * 0.0024 + vtx) * 0.014 : 0;
            piv.set(crownPivot[0] * kb, (crownPivot[1] + bobY) * kb, crownPivot[2] * kb).applyQuaternion(q);
            const spinYaw = yaw + (this._ecoMotion ? now * 0.00085 + vtx * 0.5 : vtx * 0.5);
            qSub.setFromAxisAngle(up, spinYaw);
            p.set(piece.x + piv.x, pieceBaseY + piv.y, piece.z + piv.z);
            this.setBatchAt(this.glbMetroCrowns, nmGlb, m.compose(p, qSub, s), color, undefined, trackHex);
          }
          nmGlb++;
        } else if (this.glbCities) {
          const yaw = piece.angle + Math.PI / 2;
          q.setFromAxisAngle(up, yaw);
          const cs = kb * 1.06;
          s.set(cs, cs, cs);
          p.set(piece.x, pieceBaseY, piece.z);
          this.setBatchAt(this.glbCities, nc, m.compose(p, q, s), color, ownerHex);
          if (this.glbCityFlags) {
            piv.set(flagPivot[0] * cs, flagPivot[1] * cs, flagPivot[2] * cs).applyQuaternion(q);
            const waveYaw = ecoActive ? Math.sin(now * 0.0046 + vtx * 1.7) * 0.19 : 0;
            const waveRoll = ecoActive ? Math.cos(now * 0.0062 + vtx * 1.1) * 0.06 : 0;
            euler.set(0, yaw + waveYaw, waveRoll);
            qSub.setFromEuler(euler);
            p.set(piece.x + piv.x, pieceBaseY + piv.y, piece.z + piv.z);
            this.setBatchAt(this.glbCityFlags, nc, m.compose(p, qSub, s), color, ownerHex);
          }
          emitChimneySmoke(piece.x, pieceBaseY, piece.z, q, cs, -0.005, 0.492, -0.075, vtx + 11);
          nc++;
        } else {
          placeProcedural(this.cities, nc++, piece, pieceBaseY);
        }
      } else if (this.glbSettlements) {
        emitVertexPlinth(piece.x, piece.z, dropY, kb, ownerHex);
        const pieceBaseY = TOP + 0.02 + dropY;
        const yaw = piece.angle + Math.PI / 2;
        q.setFromAxisAngle(up, yaw);
        const ss = kb * 1.1;
        s.set(ss, ss, ss);
        p.set(piece.x, pieceBaseY, piece.z);
        this.setBatchAt(this.glbSettlements, ns++, m.compose(p, q, s), color, ownerHex);
        emitChimneySmoke(piece.x, pieceBaseY, piece.z, q, ss, -0.121, 0.392, -0.026, vtx + 3);
      } else {
        emitVertexPlinth(piece.x, piece.z, dropY, kb * 0.96, ownerHex);
        placeProcedural(this.settlements, ns++, piece, TOP + 0.02);
      }
    }

    if (this.glbSettlements) this.commitBatch(this.glbSettlements, ns);
    else this.commit(this.settlements, ns);
    if (this.glbCities) {
      this.commitBatch(this.glbCities, nc);
      this.commitBatch(this.glbCityFlags, nc);
    } else {
      this.commit(this.cities, nc);
    }
    this.commit(this.smokePuffs, nSmoke);

    let nk = 0;
    let nb = 0;
    const kbFlagPivot = this.pieceModels?.knightBanner.flagPivot ?? [-0.162, 0.654, -0.108];
    const kbCrownPivot = this.pieceModels?.knightBanner.crownPivot ?? [0, 0.608, 0];
    for (const [vtx, k] of this.knightPieces) {
      const tk = Math.min(1, (now - k.born) / DROP_MS);
      if (tk < 1) animating = true;
      const rankScale = 0.88 + 0.16 * k.level;
      const sc = Math.max(0.001, easeOutBack(tk)) * rankScale;
      const scanYaw = ecoActive && k.active ? Math.sin(now * 0.0022 + vtx) * 0.065 : 0;
      const poiseY = ecoActive && k.active ? 1 + Math.sin(now * 0.0031 + vtx * 0.7) * 0.018 : 1;
      const ownerHex = PLAYER_COLORS[k.owner];
      const dropY = (1 - Math.min(1, tk * 1.4)) * 1.1;
      emitVertexPlinth(k.x, k.z, dropY, Math.max(0.001, easeOutBack(tk)) * 0.9, ownerHex);
      q.setFromAxisAngle(up, k.angle + scanYaw);
      s.set(sc, sc * poiseY, sc);
      p.set(k.x, TOP + 0.02 + dropY, k.z);
      m.compose(p, q, s);
      if (this.glbKnights) {
        this.setBatchAt(this.glbKnights, nk++, m, color, ownerHex);
      } else {
        this.knights.setMatrixAt(nk, m);
        this.knights.setColorAt(nk, color.setHex(ownerHex));
        nk++;
      }
      if (k.active) {
        if (this.glbKnightBanners) {
          q.setFromAxisAngle(up, k.angle);
          s.set(sc, sc, sc);
          p.set(k.x, TOP + dropY, k.z);
          this.setBatchAt(this.glbKnightBanners, nb, m.compose(p, q, s), color, ownerHex);
          if (this.glbKnightBannerFlags) {
            piv.set(kbFlagPivot[0] * sc, kbFlagPivot[1] * sc, kbFlagPivot[2] * sc).applyQuaternion(q);
            const waveYaw = ecoActive ? Math.sin(now * 0.0047 + vtx * 1.5) * 0.19 : 0;
            const waveRoll = ecoActive ? Math.cos(now * 0.0061 + vtx * 0.9) * 0.075 : 0;
            euler.set(0, k.angle + waveYaw, waveRoll);
            qSub.setFromEuler(euler);
            p.set(k.x + piv.x, TOP + dropY + piv.y, k.z + piv.z);
            this.setBatchAt(this.glbKnightBannerFlags, nb, m.compose(p, qSub, s), color, ownerHex);
          }
          if (this.glbKnightCrowns) {
            const bobY = ecoActive ? Math.sin(now * 0.0028 + vtx) * 0.013 : 0;
            piv.set(kbCrownPivot[0] * sc, (kbCrownPivot[1] + bobY) * sc, kbCrownPivot[2] * sc).applyQuaternion(q);
            const spinYaw = k.angle + (this._ecoMotion ? now * 0.0011 + vtx * 0.6 : vtx * 0.6);
            qSub.setFromAxisAngle(up, spinYaw);
            p.set(k.x + piv.x, TOP + dropY + piv.y, k.z + piv.z);
            this.setBatchAt(this.glbKnightCrowns, nb, m.compose(p, qSub, s), color);
          }
          nb++;
        } else {
          const bannerScale = this.glbKnights ? sc * 1.16 : sc;
          s.set(bannerScale, bannerScale, bannerScale);
          p.set(k.x, TOP + dropY, k.z);
          this.knightBanners.setMatrixAt(nb++, m.compose(p, q, s));
        }
      }
    }
    if (this.glbKnights) this.commitBatch(this.glbKnights, nk);
    else this.commit(this.knights, nk);
    if (this.glbKnightBanners) {
      this.commitBatch(this.glbKnightBanners, nb);
      this.commitBatch(this.glbKnightBannerFlags, nb);
      this.commitBatch(this.glbKnightCrowns, nb);
    } else {
      this.commit(this.knightBanners, nb);
    }
    this.commit(this.vertexPlinthRims, nVtxPlinth);
    this.commit(this.vertexPlinthFills, nVtxPlinth);

    if (this.glbMetropolises) {
      // Also render any standalone metropolis entry whose vertex was not in buildingPieces
      for (const metro of this.metropolisPieces) {
        if (this.buildingPieces.get(metro.vertex)?.city) continue;
        const yaw = metro.angle + Math.PI / 2;
        q.setFromAxisAngle(up, yaw);
        s.set(1, 1, 1);
        p.set(metro.x, TOP, metro.z);
        const trackHex = METROPOLIS_COLORS[metro.track] ?? 0xffca3a;
        this.setBatchAt(this.glbMetropolises, nmGlb, m.compose(p, q, s), color, trackHex, trackHex);
        if (this.glbMetroCrowns) {
          piv.set(crownPivot[0], crownPivot[1], crownPivot[2]).applyQuaternion(q);
          p.set(metro.x + piv.x, TOP + piv.y, metro.z + piv.z);
          this.setBatchAt(this.glbMetroCrowns, nmGlb, m.compose(p, q, s), color, undefined, trackHex);
        }
        nmGlb++;
      }
      this.commitBatch(this.glbMetropolises, nmGlb);
      this.commitBatch(this.glbMetroCrowns, nmGlb);
    } else {
      let nm = 0;
      for (const metro of this.metropolisPieces) {
        q.setFromAxisAngle(up, metro.angle);
        s.set(1, 1, 1);
        p.set(metro.x, TOP, metro.z);
        this.metropolises.setMatrixAt(nm, m.compose(p, q, s));
        this.metropolises.setColorAt(nm, color.setHex(METROPOLIS_COLORS[metro.track] ?? 0xffca3a));
        nm++;
      }
      this.commit(this.metropolises, nm);
    }

    if (!this._colorblind) {
      this.seatEmblems.visible = false;
    } else {
      this.seatEmblems.visible = true;
      let ei = 0;
      const placeEmblem = (owner: number, x: number, y: number, z: number, scale: number) => {
        let sp = this.seatEmblemSprites[ei];
        const mat = this.getSeatEmblemMaterial(owner);
        if (!sp) {
          sp = new THREE.Sprite(mat);
          sp.renderOrder = 12;
          this.seatEmblemSprites.push(sp);
          this.seatEmblems.add(sp);
        } else if (sp.material !== mat) {
          sp.material = mat;
        }
        sp.position.set(x, y, z);
        sp.scale.set(scale, scale, 1);
        sp.visible = true;
        ei++;
      };

      const sculptedPieces = Boolean(this.pieceModels);
      for (const [vtx, piece] of this.buildingPieces) {
        const tb = Math.min(1, (now - piece.born) / DROP_MS);
        const kb = Math.max(0.001, easeOutBack(tb));
        const dropY = (1 - Math.min(1, tb * 1.4)) * 1.2;
        const hasMetro = piece.city && metroByVertex.has(vtx);
        const baseOffset = hasMetro ? (sculptedPieces ? 1.02 : 0.92) : piece.city ? (sculptedPieces ? 0.82 : 0.65) : sculptedPieces ? 0.56 : 0.5;
        placeEmblem(piece.owner, piece.x, TOP + baseOffset + dropY, piece.z, 0.34 * kb);
      }

      for (const k of this.knightPieces.values()) {
        const tk = Math.min(1, (now - k.born) / DROP_MS);
        const kk = Math.max(0.001, easeOutBack(tk));
        const rankScale = 0.88 + 0.16 * k.level;
        const dropY = (1 - Math.min(1, tk * 1.4)) * 1.1;
        const topH = (k.active ? (sculptedPieces ? 0.82 : 0.62) : sculptedPieces ? 0.6 : 0.48) * rankScale + 0.15;
        placeEmblem(k.owner, k.x, TOP + topH + dropY, k.z, 0.32 * kk);
      }

      for (let j = ei; j < this.seatEmblemSprites.length; j++) {
        this.seatEmblemSprites[j].visible = false;
      }
    }

    // 3D Physical Dice Set (`Die_Ivory`, `Die_Crimson`, `Die_Event`) ballistic toss, multi-bounce & exact face settle
    if (ecoActive) {
      this.tabletopProps.updateEco(now);
      this.archipelagoScene.updateEco(now);
    }
    if (this.diceGroup.visible && this.activeDiceSpecs.length) {
      const onTabletop = this.isTabletopBackdrop();
      const totalDiceMs = onTabletop ? DICE_ROLL_MS + 90 : DICE_ROLL_MS + DICE_HOLD_MS + DICE_FADE_MS;
      const elapsedAll = now - this.diceAnimStart;
      if (elapsedAll >= totalDiceMs + 90) {
        this.activeDiceSpecs = [];
        if (onTabletop) {
          if (this.dieEventMesh) this.dieEventMesh.visible = false;
        } else {
          this.diceGroup.visible = false;
        }
      } else {
        animating = true;
        const trayScale = 1.32;
        const dieScaleBase = this.diceTrayGroup ? 1.34 : 1.48;
        const trayY = onTabletop ? -0.148 : WATER - 0.005;
        const yFloor = this.diceTrayGroup ? trayY + 0.032 * trayScale : (onTabletop ? -0.132 : WATER + 0.02);
        if (this.diceTrayGroup) {
          const trayFade = onTabletop
            ? 1
            : elapsedAll > DICE_ROLL_MS + DICE_HOLD_MS
              ? Math.max(0.001, 1 - smooth01(Math.min(1, (elapsedAll - DICE_ROLL_MS - DICE_HOLD_MS) / DICE_FADE_MS)))
              : Math.min(1, 0.92 + 0.08 * smooth01(elapsedAll / 120));
          const trayBob = !onTabletop && ecoActive ? Math.sin(now * 0.0021) * 0.005 : 0;
          this.diceTrayGroup.position.set(this.diceAnchor[0], trayY + trayBob, this.diceAnchor[1]);
          this.diceTrayGroup.scale.setScalar(trayScale * trayFade);
        }
        const qA = new THREE.Quaternion();
        const qB = new THREE.Quaternion();
        const qC = new THREE.Quaternion();
        const mRot = new THREE.Matrix4();

        for (const ds of this.activeDiceSpecs) {
          const dt = Math.max(0, elapsedAll - ds.delayMs);
          let fadeScale = 1;
          if (!onTabletop && dt > DICE_ROLL_MS + DICE_HOLD_MS) {
            const uf = Math.min(1, (dt - DICE_ROLL_MS - DICE_HOLD_MS) / DICE_FADE_MS);
            fadeScale = Math.max(0.001, 1 - smooth01(uf));
          }

          const uRoll = Math.min(1, dt / DICE_ROLL_MS);
          let hopH = 0;
          if (uRoll < 0.48) {
            const s1 = uRoll / 0.48;
            const se = smooth01(s1);
            qA.setFromAxisAngle(ds.spinAxis1, Math.PI * 2 * (0.35 * s1 + 0.65 * se));
            qB.setFromAxisAngle(ds.spinAxis2, Math.PI * 2 * s1);
            qC.setFromAxisAngle(ds.tiltAxis, 0.48 * smooth01((s1 - 0.55) / 0.45));
            q.copy(qC).multiply(qB).multiply(qA).multiply(ds.qRest);
            hopH = (1 - s1) * 0.72 + 0.46 * 4 * s1 * (1 - s1);
          } else if (uRoll < 0.73) {
            const s2 = (uRoll - 0.48) / 0.25;
            qA.setFromAxisAngle(ds.tiltAxis, 0.48 * (1 - smooth01(s2)) - 0.24 * smooth01(s2));
            qB.setFromAxisAngle(up, 0.16 * Math.sin(Math.PI * s2));
            q.copy(qB).multiply(qA).multiply(ds.qRest);
            hopH = 0.22 * 4 * s2 * (1 - s2);
          } else if (uRoll < 0.9) {
            const s3 = (uRoll - 0.73) / 0.17;
            qA.setFromAxisAngle(ds.tiltAxis, -0.24 * (1 - smooth01(s3)) + 0.085 * smooth01(s3));
            q.copy(qA).multiply(ds.qRest);
            hopH = 0.08 * 4 * s3 * (1 - s3);
          } else if (uRoll < 1) {
            const s4 = (uRoll - 0.9) / 0.1;
            qA.setFromAxisAngle(ds.tiltAxis, 0.085 * (1 - smooth01(s4)));
            q.copy(qA).multiply(ds.qRest);
            hopH = 0.022 * 4 * s4 * (1 - s4);
          } else {
            q.copy(ds.qRest);
            hopH = 0;
          }

          mRot.makeRotationFromQuaternion(q);
          const me = mRot.elements;
          const supportY = 0.084 * (Math.abs(me[1]) + Math.abs(me[5]) + Math.abs(me[9])) + 0.026;
          const xyEase = 1 - Math.pow(1 - uRoll, 1.85);
          const dx = ds.fromX + (ds.toX - ds.fromX) * xyEase;
          const dz = ds.fromZ + (ds.toZ - ds.fromZ) * xyEase;
          const dScale = dieScaleBase * fadeScale;

          ds.mesh.position.set(dx, yFloor + supportY * dScale + hopH, dz);
          ds.mesh.quaternion.copy(q);
          ds.mesh.scale.setScalar(dScale);
        }
      }
    }

    // 3D Miniature Resource Bundles (`Res_Brick..Res_Ore`) parabolic harvest arcs
    if (this.activeResourceBursts.length) {
      const counts = [0, 0, 0, 0, 0];
      const kept: ResourceBurstInstance[] = [];
      for (const rb of this.activeResourceBursts) {
        const age = now - rb.startMs;
        if (age < 0) {
          kept.push(rb);
          animating = true;
          continue;
        }
        if (age >= RESOURCE_BURST_MS) continue;
        kept.push(rb);
        animating = true;

        const batch = this.glbResourceBundles[rb.resource];
        if (!batch || counts[rb.resource] >= RESOURCE_BURST_CAP) continue;

        const u = age / RESOURCE_BURST_MS;
        const uEase = smooth01(u);
        const bx = rb.fromX + (rb.toX - rb.fromX) * uEase;
        const bz = rb.fromZ + (rb.toZ - rb.fromZ) * uEase;
        const by = TOP + 0.16 + rb.arcHeight * Math.sin(Math.PI * Math.pow(u, 0.85)) + 0.24 * uEase;

        const popIn = Math.min(1, u / 0.2);
        const fadeOut = 1 - smooth01((u - 0.76) / 0.24);
        const bScale = Math.max(0.001, easeOutBack(popIn) * fadeOut * 1.24);

        const yaw = rb.yaw0 + u * rb.spinSpeed;
        const bank = Math.sin(Math.PI * u) * 0.22;
        euler.set(bank * 0.5, yaw, -bank);
        qSub.setFromEuler(euler);
        s.set(bScale, bScale, bScale);
        p.set(bx, by, bz);
        this.setBatchAt(batch, counts[rb.resource]++, m.compose(p, qSub, s), color);
      }
      this.activeResourceBursts = kept;
      for (let r = 0; r < 5; r++) {
        this.commitBatch(this.glbResourceBundles[r], counts[r]);
      }
    } else {
      for (let r = 0; r < 5; r++) {
        if (this.glbResourceBundles[r]?.static?.count) {
          this.commitBatch(this.glbResourceBundles[r], 0);
        }
      }
    }

    const t = Math.min(1, (now - this.robberStart) / ROBBER_MS);
    const from = this.robberFrom ?? this.robberTo;
    const e = easeInOut(t);
    this.robber.position.set(
      from[0] + (this.robberTo[0] - from[0]) * e,
      TOP + Math.sin(Math.PI * t) * 0.9,
      from[1] + (this.robberTo[1] - from[1]) * e,
    );
    this.robber.rotation.y = ecoActive ? Math.sin(now * 0.0021) * 0.095 : 0;
    this.robber.scale.set(1, ecoActive ? 1 + Math.sin(now * 0.0031) * 0.018 : 1, 1);
    if (t < 1) animating = true;
    return animating;
  }

  private updateWorkshopOverlays() {
    const ws = this.workshopState;
    if (!ws || !ws.enabled || !this.tileXZ.length) {
      if (this.workshopOverlays.count > 0) this.commit(this.workshopOverlays, 0);
      return;
    }

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const color = new THREE.Color();
    let count = 0;

    const conflicts = ws.conflictTiles;
    const selected = ws.selectedTile ?? null;
    const hovered = this.hoveredTile;
    const drawn = new Set<number>();

    const emitRing = (tile: number, hexColor: number, scale: number, yOff: number) => {
      if (tile < 0 || tile >= this.tileXZ.length || count >= MAX_SPOTS || drawn.has(tile)) return;
      drawn.add(tile);
      const [tx, tz] = this.tileXZ[tile];
      const terrainCode = this.lastBoardData?.terrain[tile];
      const baseTop =
        terrainCode === SEA_TERRAIN || terrainCode === FOG_TERRAIN ? WATER + 0.025 : TOP + yOff;
      s.set(scale, 1, scale);
      this.workshopOverlays.setMatrixAt(count, m.compose(p.set(tx, baseTop, tz), q, s));
      this.workshopOverlays.setColorAt(count, color.setHex(hexColor));
      count++;
    };

    if (selected !== null && selected >= 0) {
      emitRing(selected, ACCENT, 1.06, 0.032);
    }
    if (conflicts) {
      for (const t of conflicts) {
        emitRing(t, 0xff3b3b, 1.04, 0.028);
      }
    }
    if (hovered >= 0 && !drawn.has(hovered)) {
      emitRing(hovered, 0x67e8f9, 1.02, 0.024);
    }
    if (this.hoveredHarbor >= 0 && count < MAX_SPOTS) {
      const dock = this.harborDockXZ[this.hoveredHarbor];
      if (dock) {
        s.set(0.56, 1, 0.56);
        this.workshopOverlays.setMatrixAt(count, m.compose(p.set(dock[0], WATER + 0.032, dock[1]), q, s));
        this.workshopOverlays.setColorAt(count, color.setHex(0x67e8f9));
        count++;
      }
    }

    this.commit(this.workshopOverlays, count);
  }

  /** Assembles `Prop_BoardFrame` (`Frame_Straight`, `Frame_Joint`, `Frame_Compass`, `Frame_CompassNeedle`) around the 1-hex moat perimeter. */
  private addBoardFrame() {
    if (!this.frameEdges.length) return;
    const frameModel = this.tileModels?.boardFrame;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const vTmp = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();

    if (!frameModel) {
      // Lightweight procedural walnut & brass moat frame fallback (first paint & `dist-embed` offline mode)
      const beamGeo = new THREE.BoxGeometry(1.02, 0.095, 0.22);
      const postGeo = new THREE.CylinderGeometry(0.145, 0.16, 0.125, 8);
      const capGeo = new THREE.CylinderGeometry(0.095, 0.11, 0.035, 8);
      const woodMat = std(0x9c6d42, { roughness: 0.46, metalness: 0.08 });
      const brassMat = std(0xdca84a, { roughness: 0.28, metalness: 0.82 });
      const beams = this.instanced(beamGeo, woodMat, this.frameEdges.length);
      const posts = this.instanced(postGeo, woodMat, this.frameJoints.length);
      const caps = this.instanced(capGeo, brassMat, this.frameJoints.length);
      this.frameEdges.forEach((fe, idx) => {
        q.setFromAxisAngle(up, fe.yaw);
        beams.setMatrixAt(idx, m.compose(p.set(fe.mx + fe.nx * 0.08, -0.102, fe.mz + fe.nz * 0.08), q, s));
      });
      this.frameJoints.forEach((jv, idx) => {
        q.setFromAxisAngle(up, jv.yaw);
        posts.setMatrixAt(idx, m.compose(p.set(jv.x + jv.nx * 0.06, -0.092, jv.z + jv.nz * 0.06), q, s));
        caps.setMatrixAt(idx, m.compose(p.set(jv.x + jv.nx * 0.06, -0.022, jv.z + jv.nz * 0.06), q, s));
      });
      this.commit(beams, this.frameEdges.length);
      this.commit(posts, this.frameJoints.length);
      this.commit(caps, this.frameJoints.length);
      this.board.add(beams, posts, caps);
      this.disposables.push(beamGeo, postGeo, capGeo, woodMat, brassMat, beams, posts, caps);
      return;
    }

    const straightBbox = frameModel.straight.static?.boundingBox ?? null;
    const minY = straightBbox ? straightBbox.min.y : -0.04;
    const frameY = minY >= -0.005 ? -0.085 - minY : WATER;

    if (frameModel.straight.static || frameModel.straight.glow || frameModel.straight.veil) {
      const straightBatch = this.createLayeredBatch(
        frameModel.straight,
        this.frameEdges.length,
        this.board,
        this.disposables,
      );
      this.frameEdges.forEach((fe, idx) => {
        q.setFromAxisAngle(up, fe.yaw);
        this.setBatchAt(straightBatch, idx, m.compose(p.set(fe.mx, frameY, fe.mz), q, s), color);
      });
      this.commitBatch(straightBatch, this.frameEdges.length);
    }

    const compassSet = new Set(this.frameCompassIndices);
    const compassBbox = frameModel.compass.static?.boundingBox ?? null;
    const jointBbox = frameModel.joint.static?.boundingBox ?? null;
    // Keep `Frame_Joint` under `Frame_Compass` only when compass is a top-mounted bezel rather than a full corner block
    const keepJointUnderCompass =
      !frameModel.compass.static ||
      Boolean(compassBbox && jointBbox && compassBbox.min.y > jointBbox.min.y + (jointBbox.max.y - jointBbox.min.y) * 0.55);

    if (frameModel.joint.static || frameModel.joint.glow || frameModel.joint.coolglow) {
      const jointVertices = keepJointUnderCompass
        ? this.frameJoints
        : this.frameJoints.filter((_, idx) => !compassSet.has(idx));
      if (jointVertices.length) {
        const jointBatch = this.createLayeredBatch(
          frameModel.joint,
          jointVertices.length,
          this.board,
          this.disposables,
        );
        jointVertices.forEach((jv, idx) => {
          q.setFromAxisAngle(up, jv.yaw);
          this.setBatchAt(jointBatch, idx, m.compose(p.set(jv.x, frameY, jv.z), q, s), color);
        });
        this.commitBatch(jointBatch, jointVertices.length);
      }
    }

    if ((frameModel.compass.static || frameModel.compass.glow) && this.frameCompassIndices.length) {
      const compassBatch = this.createLayeredBatch(
        frameModel.compass,
        this.frameCompassIndices.length,
        this.board,
        this.disposables,
      );
      const hasNeedle = Boolean(frameModel.needle.static || frameModel.needle.glow);
      if (hasNeedle) {
        this.compassNeedles = this.createLayeredBatch(
          frameModel.needle,
          this.frameCompassIndices.length,
          this.board,
          this.disposables,
        );
      }

      this.frameCompassIndices.forEach((vIdx, idx) => {
        const cv = this.frameJoints[vIdx];
        if (!cv) return;
        q.identity();
        this.setBatchAt(compassBatch, idx, m.compose(p.set(cv.x, frameY, cv.z), q, s), color);

        if (this.compassNeedles) {
          vTmp.set(frameModel.needleOffset[0], frameModel.needleOffset[1], frameModel.needleOffset[2]);
          const nx = cv.x + vTmp.x;
          const ny = frameY + vTmp.y;
          const nz = cv.z + vTmp.z;
          this.compassNeedleSpots.push({ x: nx, y: ny, z: nz, phase: idx * 1.65 + 0.4 });
          this.setBatchAt(this.compassNeedles, idx, m.compose(p.set(nx, ny, nz), q, s), color);
        }
      });
      this.commitBatch(compassBatch, this.frameCompassIndices.length);
      if (this.compassNeedles) {
        this.commitBatch(this.compassNeedles, this.compassNeedleSpots.length);
      }
    }
  }

  private updateMarkers() {
    for (const mesh of Object.values(this.markers)) mesh.count = 0;
    const h = this.highlights;
    if (!h) return;
    const mesh = this.markers[h.kind];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();
    h.ids.forEach((id, i) => {
      const hover = id === this.hovered;
      const k = hover ? 1.35 : 1;
      if (h.kind === 'vertex') {
        const [x, z] = this.vertexXZ[id];
        p.set(x, TOP + 0.03, z);
        q.identity();
      } else if (h.kind === 'edge') {
        const { x, z, angle } = this.edgeXZ[id];
        p.set(x, TOP + 0.03, z);
        q.setFromAxisAngle(up, angle);
      } else {
        const [x, z] = this.tileXZ[id];
        p.set(x, TOP + 0.02, z);
        q.identity();
      }
      s.set(k, 1, k);
      mesh.setMatrixAt(i, m.compose(p, q, s));
      mesh.setColorAt(i, color.setHex(hover ? ACCENT : 0xffffff));
    });
    this.commit(mesh, h.ids.length);
  }

  /**
   * `colored` allocates per-instance colors up front: the WebGPU renderer
   * builds the material program on first use, so the attribute has to exist
   * before the first frame for colors set later to show up.
   */
  private instanced(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, colored = false) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    if (colored) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  private commit(mesh: THREE.InstancedMesh, count: number) {
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private addDecorations(terrain: number[], spiceSet?: Set<number>) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (const [code, deco] of Object.entries(DECORATIONS)) {
      const numCode = Number(code);
      const hasSculptedTile = Boolean(this.tileModels?.tiles[numCode]?.static);
      const tilesOfType = [...terrain.keys()].filter((i) => terrain[i] === numCode && !hasSculptedTile);
      const capacity = tilesOfType.length * deco.count;
      if (capacity === 0) continue;
      const mesh = this.instanced(deco.geometry, deco.material, capacity);
      const cap = deco.cap && this.instanced(deco.cap.geometry, deco.cap.material, capacity);
      let n = 0;
      for (const t of tilesOfType) {
        const rand = prng(t * 7919 + Number(code) * 104729);
        const [cx, cz] = this.tileXZ[t];
        const offset = rand() * Math.PI * 2;
        const [rLo, rHi] = deco.radius ?? [0.42, 0.64];
        const baseY = deco.y ?? TOP;
        const hasSpiceTent = spiceSet?.has(t) ?? false;
        for (let k = 0; k < deco.count; k++) {
          const angle = offset + (k / deco.count) * Math.PI * 2 + (rand() - 0.5) * 0.6;
          const r = k === 0 && deco.radius ? rLo * 0.5 : rLo + rand() * (rHi - rLo);
          const sc = deco.scale[0] + rand() * (deco.scale[1] - deco.scale[0]);
          const dx = Math.cos(angle) * r;
          const dz = Math.sin(angle) * r;
          if (hasSpiceTent && Math.hypot(dx + 0.44, dz - 0.24) < 0.38) continue;
          q.setFromAxisAngle(up, rand() * Math.PI * 2);
          s.set(sc, sc * (deco.squash ?? 1), sc);
          m.compose(p.set(cx + dx, baseY, cz + dz), q, s);
          mesh.setMatrixAt(n, m);
          cap?.setMatrixAt(n, m);
          n++;
        }
      }
      this.commit(mesh, n);
      this.board.add(mesh);
      this.disposables.push(mesh);
      if (cap) {
        this.commit(cap, n);
        this.board.add(cap);
        this.disposables.push(cap);
      }
    }
  }

  private getSeatEmblemMaterial(owner: number): THREE.SpriteMaterial {
    const idx = ((owner % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length;
    let mat = this.seatEmblemMaterials.get(idx);
    if (!mat) {
      const tex = seatEmblemTexture(idx);
      mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
      this.seatEmblemMaterials.set(idx, mat);
    }
    return mat;
  }

  /** Renders the Caravans mode Golden River (winding turquoise ribbon + golden shimmer banks) & Desert oasis. */
  private addGoldenRiver(riverEdges: number[], terrain: number[]) {
    const valid = riverEdges.filter((e) => e >= 0 && e < this.edgeXZ.length);
    if (!valid.length || !this.topology) return;

    const bankMaterial = std(0xf2c64d, {
      metalness: 0.42,
      roughness: 0.34,
      emissive: 0x5c3e06,
    });
    const waterMaterial = std(0x1cc7d8, {
      metalness: 0.28,
      roughness: 0.2,
      emissive: 0x0b5260,
    });

    const banks = this.instanced(riverBankGeometry, bankMaterial, valid.length);
    const ribbons = this.instanced(riverRibbonGeometry, waterMaterial, valid.length);
    banks.castShadow = false;
    ribbons.castShadow = false;

    const vertexSet = new Set<number>();
    const ev = this.topology.edgeVertices;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    valid.forEach((e, i) => {
      const spot = this.edgeXZ[e];
      q.setFromAxisAngle(up, spot.angle);
      banks.setMatrixAt(i, m.compose(p.set(spot.x, TOP - 0.004, spot.z), q, s));
      ribbons.setMatrixAt(i, m.compose(p.set(spot.x, TOP + 0.012, spot.z), q, s));
      if (2 * e + 1 < ev.length) {
        vertexSet.add(ev[2 * e]);
        vertexSet.add(ev[2 * e + 1]);
      }
    });

    this.commit(banks, valid.length);
    this.commit(ribbons, valid.length);
    this.board.add(banks, ribbons);
    this.disposables.push(bankMaterial, waterMaterial, banks, ribbons);

    const bendVertices = [...vertexSet].filter((v) => v >= 0 && v < this.vertexXZ.length);
    if (bendVertices.length) {
      const bendBanks = this.instanced(riverBendBankGeometry, bankMaterial, bendVertices.length);
      const bendWaters = this.instanced(riverBendWaterGeometry, waterMaterial, bendVertices.length);
      bendBanks.castShadow = false;
      bendWaters.castShadow = false;
      bendVertices.forEach((v, i) => {
        const [vx, vz] = this.vertexXZ[v];
        bendBanks.setMatrixAt(i, m.makeTranslation(vx, TOP - 0.004, vz));
        bendWaters.setMatrixAt(i, m.makeTranslation(vx, TOP + 0.012, vz));
      });
      this.commit(bendBanks, bendVertices.length);
      this.commit(bendWaters, bendVertices.length);
      this.board.add(bendBanks, bendWaters);
      this.disposables.push(bendBanks, bendWaters);
    }

    const deserts = this.tileModels?.tiles[DESERT_TERRAIN]?.static
      ? []
      : [...terrain.keys()].filter((t) => terrain[t] === DESERT_TERRAIN);
    if (deserts.length) {
      const trunkMat = std(0x7a4e2b, { roughness: 0.82 });
      const crownMat = std(0x2a8a46, { roughness: 0.68 });
      const oasisBanks = this.instanced(oasisBankGeometry, bankMaterial, deserts.length);
      const oasisPools = this.instanced(oasisPoolGeometry, waterMaterial, deserts.length);
      const palmsPerTile = 3;
      const trunks = this.instanced(oasisTrunkGeometry, trunkMat, deserts.length * palmsPerTile);
      const crowns = this.instanced(oasisCrownGeometry, crownMat, deserts.length * palmsPerTile);
      oasisBanks.castShadow = false;
      oasisPools.castShadow = false;

      const palmAngles = [2.15, 3.55, -1.35];
      let nPalms = 0;
      deserts.forEach((t, i) => {
        const [cx, cz] = this.tileXZ[t];
        const ox = cx - 0.04;
        const oz = cz - 0.02;
        oasisBanks.setMatrixAt(i, m.makeTranslation(ox, TOP + 0.004, oz));
        oasisPools.setMatrixAt(i, m.makeTranslation(ox, TOP + 0.012, oz));

        palmAngles.forEach((ang, k) => {
          const r = 0.27 + (k % 2) * 0.03;
          const px = ox + Math.cos(ang) * r;
          const pz = oz + Math.sin(ang) * r;
          const sc = 0.92 + k * 0.08;
          q.setFromAxisAngle(up, -ang);
          s.set(sc, sc, sc);
          m.compose(p.set(px, TOP + 0.006, pz), q, s);
          trunks.setMatrixAt(nPalms, m);
          crowns.setMatrixAt(nPalms, m);
          nPalms++;
        });
      });

      this.commit(oasisBanks, deserts.length);
      this.commit(oasisPools, deserts.length);
      this.commit(trunks, nPalms);
      this.commit(crowns, nPalms);
      this.board.add(oasisBanks, oasisPools, trunks, crowns);
      this.disposables.push(trunkMat, crownMat, oasisBanks, oasisPools, trunks, crowns);
    }
  }

  private addTokens(numbers: number[], terrain: number[]) {
    const tokenModels = this.tileModels?.numberTokens;
    const hasSculptedTokens = Boolean(tokenModels?.std.static || tokenModels?.high.static);

    if (hasSculptedTokens && tokenModels) {
      const stdSpots: [number, number][] = [];
      const highSpots: [number, number][] = [];
      numbers.forEach((n, i) => {
        if (n === 0) return;
        const [x, z] = this.tileXZ[i];
        if (n === 6 || n === 8) highSpots.push([x, z]);
        else stdSpots.push([x, z]);
      });

      const tokenScale = 1.11;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3(tokenScale, tokenScale, tokenScale);
      const p = new THREE.Vector3();
      const color = new THREE.Color();

      if (stdSpots.length && (tokenModels.std.static || tokenModels.std.glow)) {
        const stdBatch = this.createLayeredBatch(
          tokenModels.std,
          stdSpots.length,
          this.board,
          this.disposables,
        );
        stdSpots.forEach(([x, z], idx) => {
          this.setBatchAt(stdBatch, idx, m.compose(p.set(x, TOP, z), q, s), color);
        });
        this.commitBatch(stdBatch, stdSpots.length);
      }

      if (highSpots.length && (tokenModels.high.static || tokenModels.high.glow)) {
        const highBatch = this.createLayeredBatch(
          tokenModels.high,
          highSpots.length,
          this.board,
          this.disposables,
        );
        highSpots.forEach(([x, z], idx) => {
          this.setBatchAt(highBatch, idx, m.compose(p.set(x, TOP, z), q, s), color);
        });
        this.commitBatch(highBatch, highSpots.length);
      }

      numbers.forEach((n, i) => {
        if (n === 0) return;
        const [x, z] = this.tileXZ[i];
        const tCode = this._colorblind ? terrain[i] : undefined;
        const key = tCode === undefined ? String(n) : `cb:${n}:${tCode}`;
        let tex = this.numberTextures.get(key);
        if (!tex) this.numberTextures.set(key, (tex = numberTexture(n, tCode)));
        const labelMaterial = new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          roughness: 0.54,
          depthWrite: false,
        });
        const dialY = TOP + (n === 6 || n === 8 ? 0.0518 : 0.0478) * tokenScale + 0.0012;
        const label = new THREE.Mesh(sculptedDialLabelGeometry, labelMaterial);
        label.position.set(x, dialY, z);
        this.board.add(label);
        this.disposables.push(labelMaterial);
      });
      return;
    }

    const discMaterial = std(0xf3ead2, { roughness: 0.7 });
    this.disposables.push(discMaterial);
    numbers.forEach((n, i) => {
      if (n === 0) return;
      const [x, z] = this.tileXZ[i];
      const disc = new THREE.Mesh(tokenGeometry, discMaterial);
      disc.position.set(x, TOP + 0.025, z);
      disc.castShadow = true;
      const tCode = this._colorblind ? terrain[i] : undefined;
      const key = tCode === undefined ? String(n) : `cb:${n}:${tCode}`;
      let tex = this.numberTextures.get(key);
      if (!tex) this.numberTextures.set(key, (tex = numberTexture(n, tCode)));
      const labelMaterial = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.7 });
      const label = new THREE.Mesh(labelGeometry, labelMaterial);
      label.position.set(x, TOP + 0.052, z);
      this.board.add(disc, label);
      this.disposables.push(labelMaterial);
    });
  }

  /** Sea approach waypoint from the northwest horizon (`pos = 0`) to right outside the moat frame (`pos = steps - 1`). */
  private barbarianWaypoint(pos: number, steps: number): { x: number; z: number; yaw: number } {
    const u = Math.min(1, Math.max(0, pos) / Math.max(1, steps - 1));
    const dirNear = [-0.84, -0.5426] as const;
    const dirFar = [-0.8, -0.6] as const;
    const coastProj = this.tileXZ.reduce((mx, [tx, tz]) => Math.max(mx, tx * dirNear[0] + tz * dirNear[1]), 2.8);
    const frameProj = this.frameOuterProjection(dirNear[0], dirNear[1]);
    const nearDist = Math.max(coastProj + 2.15, frameProj > 0 ? frameProj + 0.84 : 0);
    const farDist = nearDist + 2.85;
    const farX = dirFar[0] * farDist;
    const farZ = dirFar[1] * farDist;
    const nearX = dirNear[0] * nearDist;
    const nearZ = dirNear[1] * nearDist;
    const x = farX + (nearX - farX) * u;
    const z = farZ + (nearZ - farZ) * u;
    return { x, z, yaw: -Math.atan2(-z, -x) };
  }

  private addHarbors(harbors: number[]) {
    if (!harbors.length || !this.topology) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();
    const topology = this.topology;
    const ev = topology.edgeVertices;

    const harborModel = this.tileModels?.harbor;
    if (harborModel?.static) {
      const batch = this.createLayeredBatch(harborModel, harbors.length, this.board, this.disposables);
      const banners =
        harborModel.flagStatic &&
        this.instanced(harborModel.flagStatic, this.glbStaticMaterial, harbors.length);
      const harborBannerSpots: HarborBannerSpot[] = [];
      if (banners) {
        this.board.add(banners);
        this.disposables.push(banners);
        this.bannerGroups.push({ mesh: banners, spots: harborBannerSpots });
      }
      const beaconStatic =
        harborModel.beaconStatic &&
        this.instanced(harborModel.beaconStatic, this.glbStaticMaterial, harbors.length);
      const beaconGlow =
        harborModel.beaconGlow &&
        this.instanced(harborModel.beaconGlow, this.glbGlowMaterial, harbors.length);
      const harborBeaconSpots: RotorSpot[] = [];
      if (beaconStatic) {
        this.board.add(beaconStatic);
        this.disposables.push(beaconStatic);
        this.tileRotorGroups.push({ mesh: beaconStatic, spots: harborBeaconSpots });
      }
      if (beaconGlow) {
        beaconGlow.castShadow = false;
        this.board.add(beaconGlow);
        this.disposables.push(beaconGlow);
        this.tileRotorGroups.push({ mesh: beaconGlow, spots: harborBeaconSpots });
      }
      const skiffs =
        harborModel.skiffStatic &&
        this.instanced(harborModel.skiffStatic, this.glbStaticMaterial, harbors.length);
      if (skiffs) {
        this.board.add(skiffs);
        this.disposables.push(skiffs);
        this.harborSkiffs = skiffs;
      }

      const signPostMat = std(0xc5933c, { roughness: 0.28, metalness: 0.82 });
      const signPosts = this.instanced(harborSignPostGeometry, signPostMat, Math.max(1, harbors.length));
      this.board.add(signPosts);
      this.disposables.push(signPostMat, signPosts);

      const piv = new THREE.Vector3();
      const qIdentity = new THREE.Quaternion();
      let nProps = 0;
      s.set(1, 1, 1);
      harbors.forEach((code, slot) => {
        if (slot >= topology.harborEdges.length) return;
        const e = topology.harborEdges[slot];
        if (2 * e + 1 >= ev.length) return;
        const [ox, oz] = this.harborOut[slot] ?? [0, 0];
        if (ox === 0 && oz === 0) return;
        const a = this.vertexXZ[ev[2 * e]];
        const b = this.vertexXZ[ev[2 * e + 1]];
        if (!a || !b) return;
        const mx = (a[0] + b[0]) / 2;
        const mz = (a[1] + b[1]) / 2;
        // Twin V-splayed shore walkways span z=+0.452, x=+-0.446 -> dock at +0.46 seaward locks flush onto both hex vertices!
        const dock: [number, number] = [mx + ox * 0.46, mz + oz * 0.46];
        this.harborDockXZ[slot] = dock;
        const dockY = -0.02;
        const yaw = Math.atan2(-ox, -oz);
        q.setFromAxisAngle(up, yaw);
        this.setBatchAt(batch, nProps, m.compose(p.set(dock[0], dockY, dock[1]), q, s), color);

        if (banners) {
          piv.set(...harborModel.flagPivot).applyQuaternion(q);
          const bx = dock[0] + piv.x;
          const by = dockY + piv.y;
          const bz = dock[1] + piv.z;
          harborBannerSpots.push({ x: bx, y: by, z: bz, yaw, phase: slot * 1.47 + 0.4 });
          banners.setMatrixAt(nProps, m.compose(p.set(bx, by, bz), q, s));
        }

        if ((beaconStatic || beaconGlow) && harborModel.beaconPivot) {
          piv.set(...harborModel.beaconPivot).applyQuaternion(q);
          const bSpot: RotorSpot = {
            x: dock[0] + piv.x,
            y: dockY + piv.y,
            z: dock[1] + piv.z,
            tile: -1,
            phase: slot * 1.93 + 0.8,
            speed: harborModel.beaconSpeed ?? 1.15,
            baseQuat: q.clone(),
            axis: new THREE.Vector3(0, 1, 0),
          };
          harborBeaconSpots.push(bSpot);
          const bm = m.compose(p.set(bSpot.x, bSpot.y, bSpot.z), bSpot.baseQuat, s);
          beaconStatic?.setMatrixAt(nProps, bm);
          beaconGlow?.setMatrixAt(nProps, bm);
        }

        if (skiffs && harborModel.skiffPivot) {
          piv.set(...harborModel.skiffPivot).applyQuaternion(q);
          const sx = dock[0] + piv.x;
          const sy = dockY + piv.y;
          const sz = dock[1] + piv.z;
          this.harborSkiffSpots.push({ x: sx, y: sy, z: sz, yaw, phase: slot * 2.11 + 0.3 });
          skiffs.setMatrixAt(nProps, m.compose(p.set(sx, sy, sz), q, s));
        }

        // Customs warehouse brick chimney hearth smoke
        piv.set(-0.168, 0.566, 0.142).applyQuaternion(q);
        this.tileSmokeSpots.push({
          x: dock[0] + piv.x,
          y: dockY + piv.y,
          z: dock[1] + piv.z,
          seed: slot * 4.3 + 31,
        });

        // Mount harbor medallion on an aged-brass standard over the low customs gable (x=-0.11, z=-0.18),
        // keeping 0.33m lateral clearance from the +0.22 lighthouse spire so y=0.78 never floats in mid-air!
        piv.set(-0.11, 0, -0.18).applyQuaternion(q);
        const signX = dock[0] + piv.x;
        const signZ = dock[1] + piv.z;
        signPosts.setMatrixAt(nProps, m.compose(p.set(signX, 0.52, signZ), qIdentity, s));

        nProps++;

        let tex = this.harborTextures.get(code);
        if (!tex) this.harborTextures.set(code, (tex = harborTexture(code)));
        const mat = new THREE.SpriteMaterial({ map: tex, depthTest: true });
        const label = new THREE.Sprite(mat);
        this.registerBoardSprite(label, 0.52, 0.52);
        label.position.set(signX, 0.78, signZ);
        this.board.add(label);
        this.disposables.push(mat);
      });
      this.commitBatch(batch, nProps);
      this.commit(signPosts, nProps);
      if (banners) this.commit(banners, harborBannerSpots.length);
      if (beaconStatic) this.commit(beaconStatic, harborBeaconSpots.length);
      if (beaconGlow) this.commit(beaconGlow, harborBeaconSpots.length);
      if (skiffs) this.commit(skiffs, this.harborSkiffSpots.length);
      return;
    }

    const plankMaterial = std(0x8a5a35);
    const planks = this.instanced(new THREE.BoxGeometry(1, 0.055, 0.11), plankMaterial, Math.max(1, harbors.length * 2));
    const docks = this.instanced(new THREE.BoxGeometry(0.38, 0.09, 0.38), plankMaterial, Math.max(1, harbors.length));
    this.disposables.push(plankMaterial, planks, docks, planks.geometry, docks.geometry);

    let nDocks = 0;
    let nPlanks = 0;
    harbors.forEach((code, slot) => {
      if (slot >= topology.harborEdges.length) return;
      const e = topology.harborEdges[slot];
      if (2 * e + 1 >= ev.length) return;
      const [ox, oz] = this.harborOut[slot] ?? [0, 0];
      if (ox === 0 && oz === 0) return;
      const a = this.vertexXZ[ev[2 * e]];
      const b = this.vertexXZ[ev[2 * e + 1]];
      if (!a || !b) return;
      const mx = (a[0] + b[0]) / 2;
      const mz = (a[1] + b[1]) / 2;
      const dock: [number, number] = [mx + ox * 0.52, mz + oz * 0.52];
      this.harborDockXZ[slot] = dock;
      docks.setMatrixAt(nDocks++, m.makeTranslation(dock[0], -0.015, dock[1]));
      for (const v of [a, b]) {
        const dx = dock[0] - v[0];
        const dz = dock[1] - v[1];
        q.setFromAxisAngle(up, -Math.atan2(dz, dx));
        s.set(Math.hypot(dx, dz), 1, 1);
        planks.setMatrixAt(nPlanks++, m.compose(p.set((v[0] + dock[0]) / 2, 0.025, (v[1] + dock[1]) / 2), q, s));
      }
      let tex = this.harborTextures.get(code);
      if (!tex) this.harborTextures.set(code, (tex = harborTexture(code)));
      const mat = new THREE.SpriteMaterial({ map: tex, depthTest: true });
      const label = new THREE.Sprite(mat);
      this.registerBoardSprite(label, 0.54, 0.54);
      label.position.set(dock[0], 0.44, dock[1]);
      this.board.add(label);
      this.disposables.push(mat);
    });
    this.commit(planks, nPlanks);
    this.commit(docks, nDocks);
    this.board.add(planks, docks);
  }

  private registerShoalFishAt(
    cx: number,
    cy: number,
    cz: number,
    shoalYaw: number,
    shoalScale: number,
    seedPhase: number,
  ) {
    this.shoalFishSpots.push(
      {
        cx,
        cy,
        cz,
        shoalYaw,
        shoalScale,
        seedPhase,
        th0: (12 * Math.PI) / 180,
        ph0: 0.176,
        rOrb: 0.236,
        zApex: 0.325,
        restS: 0.34,
        isGold: true,
      },
      {
        cx,
        cy,
        cz,
        shoalYaw,
        shoalScale,
        seedPhase,
        th0: (132 * Math.PI) / 180,
        ph0: 0.843,
        rOrb: 0.252,
        zApex: 0.3,
        restS: 0.56,
        isGold: false,
      },
      {
        cx,
        cy,
        cz,
        shoalYaw,
        shoalScale,
        seedPhase,
        th0: (252 * Math.PI) / 180,
        ph0: 0.509,
        rOrb: 0.246,
        zApex: 0.28,
        restS: 0.74,
        isGold: false,
      },
    );
  }

  private buildShoalFishBatches() {
    const shoalModel = this.tileModels?.fishShoal;
    if (!shoalModel || !this.shoalFishSpots.length) return;
    const goldCap = this.shoalFishSpots.filter((s) => s.isGold).length;
    const silverCap = this.shoalFishSpots.length - goldCap;
    if (shoalModel.fishGold && goldCap > 0) {
      this.shoalFishGold = this.instanced(shoalModel.fishGold, this.glbStaticMaterial, goldCap);
      this.board.add(this.shoalFishGold);
      this.disposables.push(this.shoalFishGold);
    }
    if (shoalModel.fishSilver && silverCap > 0) {
      this.shoalFishSilver = this.instanced(shoalModel.fishSilver, this.glbStaticMaterial, silverCap);
      this.board.add(this.shoalFishSilver);
      this.disposables.push(this.shoalFishSilver);
    }
  }

  /** Renders 3D coastal fishing shoals (emerald coral vortex, cork lantern buoy, leaping fish & `🐟 N` badge). */
  private addFishingGrounds(fishingGrounds: { edge: number; number: number }[]) {
    const valid = fishingGrounds.filter((fg) => fg.edge >= 0 && fg.edge < this.edgeXZ.length);
    if (!valid.length) return;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();

    const shoalModel = this.tileModels?.fishShoal;
    if (shoalModel?.static) {
      const batch = this.createLayeredBatch(shoalModel, valid.length, this.board, this.disposables);
      const shoalScale = 0.78;
      const baseY = -0.126;
      const harborDocks: [number, number][] = [];
      const activeHarbors = this.lastBoardData?.harbors ?? [];
      if (this.topology) {
        const ev = this.topology.edgeVertices;
        activeHarbors.forEach((_, slot) => {
          if (slot >= this.topology!.harborEdges.length) return;
          const e = this.topology!.harborEdges[slot];
          const [hox, hoz] = this.harborOut[slot] ?? [0, 0];
          const a = this.vertexXZ[ev[2 * e]];
          const b = this.vertexXZ[ev[2 * e + 1]];
          if (a && b && (hox !== 0 || hoz !== 0)) {
            harborDocks.push([(a[0] + b[0]) / 2 + hox * 0.46, (a[1] + b[1]) / 2 + hoz * 0.46]);
          }
        });
      }
      let nShoals = 0;

      for (const fg of valid) {
        const spot = this.edgeXZ[fg.edge];
        if (!spot) continue;
        let [ox, oz] = this.edgeSeaward[fg.edge] ?? [0, 0];
        if (ox === 0 && oz === 0) {
          const d = Math.hypot(spot.x, spot.z);
          if (d > 1e-6) {
            ox = spot.x / d;
            oz = spot.z / d;
          }
        }
        let sx = spot.x + ox * 0.68;
        let sz = spot.z + oz * 0.68;
        // Keep coastal shoals clear of neighboring Hanseatic harbor piers in concave bays
        for (const [hx, hz] of harborDocks) {
          const dx = sx - hx;
          const dz = sz - hz;
          const dist = Math.hypot(dx, dz);
          if (dist < 0.92 && dist > 1e-5) {
            const pushX = dx / dist + ox * 0.35;
            const pushZ = dz / dist + oz * 0.35;
            const pLen = Math.hypot(pushX, pushZ) || 1;
            sx = hx + (pushX / pLen) * 0.94;
            sz = hz + (pushZ / pLen) * 0.94;
          }
        }
        const yaw = spot.angle + fg.edge * 0.71;
        q.setFromAxisAngle(up, yaw);
        s.set(shoalScale, shoalScale, shoalScale);
        this.setBatchAt(batch, nShoals++, m.compose(p.set(sx, baseY, sz), q, s), color);
        this.registerShoalFishAt(sx, baseY, sz, yaw, shoalScale, (fg.edge * 0.23) % 1);

        let tex = this.fishingTextures.get(fg.number);
        if (!tex) this.fishingTextures.set(fg.number, (tex = fishingTexture(fg.number)));
        const badgeMat = new THREE.SpriteMaterial({ map: tex, depthTest: true });
        const badge = new THREE.Sprite(badgeMat);
        this.registerBoardSprite(badge, 0.56, 0.56);
        badge.position.set(sx, baseY + 0.52, sz);
        this.board.add(badge);
        this.disposables.push(badgeMat);
      }

      this.commitBatch(batch, nShoals);
      return;
    }

    const poolMaterial = new THREE.MeshStandardMaterial({
      color: 0x1fc4d6,
      emissive: 0x0a4b58,
      roughness: 0.25,
      metalness: 0.2,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    const rippleMaterial = new THREE.MeshStandardMaterial({
      color: 0xc2f9ff,
      emissive: 0x3baec2,
      roughness: 0.2,
      metalness: 0.55,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const fishMaterial = std(0xdbe9f5, {
      metalness: 0.65,
      roughness: 0.22,
      emissive: 0x1e384a,
    });

    const pools = this.instanced(shoalPoolGeometry, poolMaterial, valid.length);
    const ripples = this.instanced(shoalRippleGeometry, rippleMaterial, valid.length);
    const fishes = this.instanced(leapingFishGeometry, fishMaterial, valid.length * 2);
    pools.castShadow = pools.receiveShadow = false;
    ripples.castShadow = ripples.receiveShadow = false;

    const surfaceY = -0.115;
    let nShoals = 0;
    let nFish = 0;

    for (const fg of valid) {
      const spot = this.edgeXZ[fg.edge];
      if (!spot) continue;
      let [ox, oz] = this.edgeSeaward[fg.edge] ?? [0, 0];
      if (ox === 0 && oz === 0) {
        const d = Math.hypot(spot.x, spot.z);
        if (d > 1e-6) {
          ox = spot.x / d;
          oz = spot.z / d;
        }
      }

      const sx = spot.x + ox * 0.62;
      const sz = spot.z + oz * 0.62;

      pools.setMatrixAt(nShoals, m.makeTranslation(sx, surfaceY, sz));
      ripples.setMatrixAt(nShoals, m.makeTranslation(sx, surfaceY + 0.006, sz));
      nShoals++;

      const tx = Math.cos(spot.angle);
      const tz = -Math.sin(spot.angle);

      euler.set(0, spot.angle + 0.28, -0.34);
      q.setFromEuler(euler);
      s.set(1, 1, 1);
      p.set(sx - tx * 0.1 + ox * 0.04, surfaceY + 0.11, sz - tz * 0.1 + oz * 0.04);
      fishes.setMatrixAt(nFish++, m.compose(p, q, s));

      euler.set(0, spot.angle + Math.PI - 0.24, -0.42);
      q.setFromEuler(euler);
      s.set(0.86, 0.86, 0.86);
      p.set(sx + tx * 0.11 - ox * 0.05, surfaceY + 0.085, sz + tz * 0.11 - oz * 0.05);
      fishes.setMatrixAt(nFish++, m.compose(p, q, s));

      let tex = this.fishingTextures.get(fg.number);
      if (!tex) this.fishingTextures.set(fg.number, (tex = fishingTexture(fg.number)));
      const badgeMat = new THREE.SpriteMaterial({ map: tex, depthTest: true });
      const badge = new THREE.Sprite(badgeMat);
      this.registerBoardSprite(badge, 0.56, 0.56);
      badge.position.set(sx, surfaceY + 0.42, sz);
      this.board.add(badge);
      this.disposables.push(badgeMat);
    }

    this.commit(pools, nShoals);
    this.commit(ripples, nShoals);
    this.commit(fishes, nFish);
    this.board.add(pools, ripples, fishes);
    this.disposables.push(poolMaterial, rippleMaterial, fishMaterial, pools, ripples, fishes);
  }

  /** Explorers mode: menacing jagged sea-fortress reef, black bastion tower & `☠ 海盗巢` pennant. */
  private addPirateLairs(pirateLairs: number[]) {
    const valid = [...new Set(pirateLairs)].filter((t) => t >= 0 && t < this.tileXZ.length);
    if (!valid.length) return;

    const badgeTex = missionBadgeTexture('☠ 海盗巢', {
      silhouette: '#12070a',
      rimStart: '#e03131',
      rimEnd: '#9c141c',
      face: '#260c12',
      innerStroke: '#f0b429',
      ink: '#fff5eb',
    });
    const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, depthTest: true });

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const piv = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();

    const lairModel = this.tileModels?.pirateLair;
    if (lairModel?.static) {
      const batch = this.createLayeredBatch(lairModel, valid.length, this.board, this.disposables);
      const flags =
        lairModel.flagStatic &&
        this.instanced(lairModel.flagStatic, this.glbStaticMaterial, valid.length);
      const lairBannerSpots: HarborBannerSpot[] = [];
      if (flags) {
        this.board.add(flags);
        this.disposables.push(flags);
        this.bannerGroups.push({ mesh: flags, spots: lairBannerSpots });
      }

      const baseY = -0.125;
      valid.forEach((t, i) => {
        const [x, z] = this.tileXZ[t];
        const rand = prng(t * 6151 + 911);
        const yaw = (rand() - 0.5) * 0.9;
        q.setFromAxisAngle(up, yaw);
        this.setBatchAt(batch, i, m.compose(p.set(x, baseY, z), q, s), color);

        if (flags) {
          piv.set(...lairModel.flagPivot).applyQuaternion(q);
          const fx = x + piv.x;
          const fy = baseY + piv.y;
          const fz = z + piv.z;
          lairBannerSpots.push({ x: fx, y: fy, z: fz, yaw, phase: t * 1.37 + 0.9 });
          flags.setMatrixAt(i, m.compose(p.set(fx, fy, fz), q, s));
        }

        // Watchtower brazier smoke rising above flame tip
        piv.set(-0.165, 0.71, -0.082).applyQuaternion(q);
        this.tileSmokeSpots.push({ x: x + piv.x, y: baseY + piv.y, z: z + piv.z, seed: t * 3.7 + 41 });

        const badge = new THREE.Sprite(badgeMat);
        this.registerBoardSprite(badge, 0.92, 0.46);
        badge.position.set(x, baseY + 0.98, z);
        this.board.add(badge);
      });

      this.commitBatch(batch, valid.length);
      if (flags) this.commit(flags, lairBannerSpots.length);
      this.disposables.push(badgeTex, badgeMat);
      return;
    }

    const reefGeom = mergeGeometries([
      new THREE.CylinderGeometry(0.42, 0.54, 0.14, 7).translate(0, -0.04, 0).toNonIndexed(),
      new THREE.ConeGeometry(0.14, 0.42, 5).rotateZ(0.16).translate(-0.27, 0.16, 0.14).toNonIndexed(),
      new THREE.ConeGeometry(0.12, 0.34, 5).rotateZ(-0.18).translate(0.29, 0.13, 0.12).toNonIndexed(),
      new THREE.ConeGeometry(0.13, 0.38, 5).rotateX(0.15).translate(0.06, 0.15, -0.3).toNonIndexed(),
      new THREE.CylinderGeometry(0.055, 0.13, 0.28, 5).rotateZ(0.12).translate(-0.22, 0.1, -0.22).toNonIndexed(),
      new THREE.ConeGeometry(0.11, 0.29, 5).rotateX(-0.16).translate(0.22, 0.1, -0.2).toNonIndexed(),
      new THREE.ConeGeometry(0.1, 0.25, 5).translate(-0.04, 0.09, 0.31).toNonIndexed(),
    ])!;

    const bastionGeom = mergeGeometries([
      new THREE.CylinderGeometry(0.21, 0.25, 0.14, 6).translate(0, 0.09, -0.02).toNonIndexed(),
      new THREE.CylinderGeometry(0.165, 0.195, 0.28, 6).translate(0, 0.28, -0.02).toNonIndexed(),
      new THREE.CylinderGeometry(0.195, 0.175, 0.06, 6).translate(0, 0.43, -0.02).toNonIndexed(),
      ...[0, 1, 2, 3, 4, 5].map((k) =>
        new THREE.BoxGeometry(0.065, 0.055, 0.045)
          .translate(0, 0.48, 0.165)
          .rotateY((k * Math.PI) / 3)
          .translate(0, 0, -0.02)
          .toNonIndexed(),
      ),
      new THREE.CylinderGeometry(0.013, 0.016, 0.3, 6).translate(0.03, 0.58, -0.02).toNonIndexed(),
    ])!;

    const pennantGeom = mergeGeometries([
      new THREE.CylinderGeometry(0.176, 0.18, 0.035, 6).translate(0, 0.34, -0.02).toNonIndexed(),
      box(0.16, 0.09, 0.018, 0.11, 0.67, -0.02),
      new THREE.ConeGeometry(0.045, 0.09, 4).rotateZ(-Math.PI / 2).translate(0.22, 0.67, -0.02).toNonIndexed(),
    ])!;

    const reefMat = std(0x272a34, { roughness: 0.9 });
    const bastionMat = std(0x14151b, { roughness: 0.68, metalness: 0.22 });
    const pennantMat = std(0xc92a2a, { roughness: 0.42, emissive: 0x610b10 });

    const reefs = this.instanced(reefGeom, reefMat, valid.length);
    const bastions = this.instanced(bastionGeom, bastionMat, valid.length);
    const pennants = this.instanced(pennantGeom, pennantMat, valid.length);

    valid.forEach((t, i) => {
      const [x, z] = this.tileXZ[t];
      const rand = prng(t * 6151 + 911);
      q.setFromAxisAngle(up, (rand() - 0.5) * 0.9);
      m.compose(p.set(x, WATER, z), q, s);
      reefs.setMatrixAt(i, m);
      bastions.setMatrixAt(i, m);
      pennants.setMatrixAt(i, m);

      const badge = new THREE.Sprite(badgeMat);
      badge.scale.set(1.04, 0.52, 1);
      badge.position.set(x, WATER + 0.92, z);
      this.board.add(badge);
    });

    this.commit(reefs, valid.length);
    this.commit(bastions, valid.length);
    this.commit(pennants, valid.length);
    this.board.add(reefs, bastions, pennants);
    this.disposables.push(
      reefGeom,
      bastionGeom,
      pennantGeom,
      reefMat,
      bastionMat,
      pennantMat,
      reefs,
      bastions,
      pennants,
      badgeTex,
      badgeMat,
    );
  }

  /** Explorers mode: emerald coral shoal, cork lantern buoy, three leaping golden/silver fish & `🐟 远洋渔场`. */
  private addDeepShoals(deepShoals: number[]) {
    const valid = [...new Set(deepShoals)].filter((t) => t >= 0 && t < this.tileXZ.length);
    if (!valid.length) return;

    const badgeTex = missionBadgeTexture('🐟 远洋渔场', {
      silhouette: '#0d222b',
      rimStart: '#1fd6c8',
      rimEnd: '#f2be38',
      face: '#fbf6e8',
      innerStroke: '#12303d',
      ink: '#12303d',
    });
    const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, depthTest: true });

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();

    const shoalModel = this.tileModels?.fishShoal;
    if (shoalModel?.static) {
      const batch = this.createLayeredBatch(shoalModel, valid.length, this.board, this.disposables);
      const shoalScale = 1.05;
      const baseY = -0.125;

      valid.forEach((t, i) => {
        const [x, z] = this.tileXZ[t];
        const yaw = (t * 1.17) % (Math.PI * 2);
        q.setFromAxisAngle(up, yaw);
        s.set(shoalScale, shoalScale, shoalScale);
        this.setBatchAt(batch, i, m.compose(p.set(x, baseY, z), q, s), color);
        this.registerShoalFishAt(x, baseY, z, yaw, shoalScale, (t * 0.31 + 0.14) % 1);

        const badge = new THREE.Sprite(badgeMat);
        this.registerBoardSprite(badge, 0.96, 0.48);
        badge.position.set(x, baseY + 0.6, z);
        this.board.add(badge);
      });

      this.commitBatch(batch, valid.length);
      this.disposables.push(badgeTex, badgeMat);
      return;
    }

    const poolGeom = new THREE.CircleGeometry(0.5, 24).rotateX(-Math.PI / 2).translate(0, -0.045, 0);
    const ringGeom = mergeGeometries([
      new THREE.RingGeometry(0.21, 0.27, 24).rotateX(-Math.PI / 2).translate(0, -0.038, 0).toNonIndexed(),
      new THREE.RingGeometry(0.39, 0.47, 28).rotateX(-Math.PI / 2).translate(0, -0.038, 0).toNonIndexed(),
    ])!;
    const fishGeom = leapingFishGeometry.clone();

    const poolMat = new THREE.MeshStandardMaterial({
      color: 0x16c9c9,
      emissive: 0x0a5661,
      roughness: 0.24,
      metalness: 0.25,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xf7cf4c,
      emissive: 0x2fa89c,
      roughness: 0.18,
      metalness: 0.62,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const fishMat = std(0xffffff, {
      metalness: 0.68,
      roughness: 0.2,
      emissive: 0x30260c,
    });

    const pools = this.instanced(poolGeom, poolMat, valid.length);
    const rings = this.instanced(ringGeom, ringMat, valid.length);
    const fishes = this.instanced(fishGeom, fishMat, valid.length * 3, true);
    pools.castShadow = pools.receiveShadow = false;
    rings.castShadow = rings.receiveShadow = false;

    const fishPalette = [0xffcf40, 0xe2effa, 0xf5a623] as const;
    const fishScales = [1.06, 0.94, 0.98] as const;
    const fishHeights = [0.125, 0.095, 0.11] as const;

    let nFish = 0;
    valid.forEach((t, i) => {
      const [x, z] = this.tileXZ[t];
      pools.setMatrixAt(i, m.makeTranslation(x, WATER, z));
      rings.setMatrixAt(i, m.makeTranslation(x, WATER, z));

      const baseAng = (t * 1.17) % (Math.PI * 2);
      for (let k = 0; k < 3; k++) {
        const ang = baseAng + (k * Math.PI * 2) / 3;
        const r = 0.24;
        const fx = x + Math.cos(ang) * r;
        const fz = z + Math.sin(ang) * r;
        euler.set(0, -ang + Math.PI / 2, -0.38);
        q.setFromEuler(euler);
        const sc = fishScales[k];
        s.set(sc, sc, sc);
        p.set(fx, WATER + fishHeights[k], fz);
        fishes.setMatrixAt(nFish, m.compose(p, q, s));
        fishes.setColorAt(nFish, color.setHex(fishPalette[k]));
        nFish++;
      }

      const badge = new THREE.Sprite(badgeMat);
      badge.scale.set(1.08, 0.54, 1);
      badge.position.set(x, WATER + 0.52, z);
      this.board.add(badge);
    });

    this.commit(pools, valid.length);
    this.commit(rings, valid.length);
    this.commit(fishes, nFish);
    this.board.add(pools, rings, fishes);
    this.disposables.push(
      poolGeom,
      ringGeom,
      fishGeom,
      poolMat,
      ringMat,
      fishMat,
      pools,
      rings,
      fishes,
      badgeTex,
      badgeMat,
    );
  }

  /** Explorers mode: purple-gold silk dome Spice Pavilion, rotating astrolabe finial & `🏺 香料村` on outer land tiles. */
  private addSpiceIslands(spiceIslands: number[]) {
    const valid = [...new Set(spiceIslands)].filter((t) => t >= 0 && t < this.tileXZ.length);
    if (!valid.length) return;

    const badgeTex = missionBadgeTexture('🏺 香料村', {
      silhouette: '#1d0d2b',
      rimStart: '#9b4de8',
      rimEnd: '#f4b938',
      face: '#fdf5e6',
      innerStroke: '#3b1554',
      ink: '#3b1554',
    });
    const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, depthTest: true });

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const piv = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();

    const spiceModel = this.tileModels?.spiceVillage;
    if (spiceModel?.static) {
      const batch = this.createLayeredBatch(spiceModel, valid.length, this.board, this.disposables);
      const finials =
        spiceModel.rotor && this.instanced(spiceModel.rotor, this.glbStaticMaterial, valid.length);
      const finialSpots: RotorSpot[] = [];
      if (finials) {
        this.board.add(finials);
        this.disposables.push(finials);
        this.tileRotorGroups.push({ mesh: finials, spots: finialSpots });
      }

      const spiceY = TOP + 0.014;
      valid.forEach((t, i) => {
        const [x, z] = this.tileXZ[t];
        const sx = x - 0.44;
        const sz = z + 0.24;
        const yaw = 0.28;
        q.setFromAxisAngle(up, yaw);
        this.setBatchAt(batch, i, m.compose(p.set(sx, spiceY, sz), q, s), color);

        if (finials && spiceModel.rotorPivot && spiceModel.rotorAxis) {
          piv.set(...spiceModel.rotorPivot).applyQuaternion(q);
          const axis = new THREE.Vector3(...spiceModel.rotorAxis).applyQuaternion(q).normalize();
          const fSpot: RotorSpot = {
            x: sx + piv.x,
            y: spiceY + piv.y,
            z: sz + piv.z,
            tile: t,
            phase: t * 1.29,
            speed: spiceModel.rotorSpeed ?? 0.85,
            baseQuat: q.clone(),
            axis,
          };
          finialSpots.push(fSpot);
          finials.setMatrixAt(i, m.compose(p.set(fSpot.x, fSpot.y, fSpot.z), fSpot.baseQuat, s));
        }

        // Brass censer incense smoke rising beside the spice merchant pavilion
        piv.set(-0.162, 0.148, 0.075).applyQuaternion(q);
        this.tileSmokeSpots.push({ x: sx + piv.x, y: spiceY + piv.y, z: sz + piv.z, seed: t * 2.9 + 53 });

        const badge = new THREE.Sprite(badgeMat);
        this.registerBoardSprite(badge, 0.92, 0.46);
        badge.position.set(sx, spiceY + 0.72, sz);
        this.board.add(badge);
      });

      this.commitBatch(batch, valid.length);
      if (finials) this.commit(finials, finialSpots.length);
      this.disposables.push(badgeTex, badgeMat);
      return;
    }

    const canopyGeom = mergeGeometries([
      new THREE.CylinderGeometry(0.165, 0.19, 0.13, 6).translate(0, 0.065, 0).toNonIndexed(),
      new THREE.ConeGeometry(0.21, 0.21, 6).translate(0, 0.235, 0).toNonIndexed(),
    ])!;

    const goldGeom = mergeGeometries([
      new THREE.CylinderGeometry(0.202, 0.208, 0.028, 6).translate(0, 0.132, 0).toNonIndexed(),
      ...[0, 1, 2, 3, 4, 5].map((k) =>
        new THREE.BoxGeometry(0.036, 0.3, 0.018)
          .rotateX(-0.79)
          .translate(0, 0.235, 0.107)
          .rotateY((k * Math.PI) / 3)
          .toNonIndexed(),
      ),
      new THREE.BoxGeometry(0.13, 0.016, 0.09).rotateX(0.28).translate(0, 0.125, 0.19).toNonIndexed(),
      new THREE.OctahedronGeometry(0.042, 0).translate(0, 0.37, 0),
    ])!;

    const cratesGeom = mergeGeometries([
      box(0.085, 0.065, 0.085, -0.155, 0.0325, 0.135),
      new THREE.BoxGeometry(0.072, 0.056, 0.072).rotateY(0.35).translate(-0.15, 0.093, 0.13).toNonIndexed(),
      box(0.078, 0.058, 0.078, 0.145, 0.029, 0.145),
      new THREE.CylinderGeometry(0.034, 0.042, 0.078, 7).translate(-0.205, 0.039, 0.04).toNonIndexed(),
    ])!;

    const canopyMat = std(0x7b2cbf, { roughness: 0.65, emissive: 0x24093d });
    const goldMat = std(0xf4b938, { metalness: 0.36, roughness: 0.36, emissive: 0x4d3100 });
    const cratesMat = std(0x9e6332, { roughness: 0.8 });

    const canopies = this.instanced(canopyGeom, canopyMat, valid.length);
    const golds = this.instanced(goldGeom, goldMat, valid.length);
    const crates = this.instanced(cratesGeom, cratesMat, valid.length);

    valid.forEach((t, i) => {
      const [x, z] = this.tileXZ[t];
      const sx = x - 0.44;
      const sz = z + 0.24;
      q.setFromAxisAngle(up, 0.28);
      m.compose(p.set(sx, TOP, sz), q, s);
      canopies.setMatrixAt(i, m);
      golds.setMatrixAt(i, m);
      crates.setMatrixAt(i, m);

      const badge = new THREE.Sprite(badgeMat);
      badge.scale.set(1.02, 0.51, 1);
      badge.position.set(sx, TOP + 0.58, sz);
      this.board.add(badge);
    });

    this.commit(canopies, valid.length);
    this.commit(golds, valid.length);
    this.commit(crates, valid.length);
    this.board.add(canopies, golds, crates);
    this.disposables.push(
      canopyGeom,
      goldGeom,
      cratesGeom,
      canopyMat,
      goldMat,
      cratesMat,
      canopies,
      golds,
      crates,
      badgeTex,
      badgeMat,
    );
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // Fit the island into the free area (at least 45% of the screen each way)
    // and shift the projection centre into the middle of that area.
    const { top, right, bottom, left } = this.insets;
    const safeW = Math.max(w * 0.45, w - left - right);
    const safeH = Math.max(h * 0.45, h - top - bottom);
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * this.camera.aspect;
    const distance = Math.max(this.extent.x / (tanH * (safeW / w)), this.extent.z / (tanV * (safeH / h)));
    const shiftX = Math.min(left, w - safeW) + safeW / 2 - w / 2;
    const shiftY = Math.min(top, h - safeH) + safeH / 2 - h / 2;
    this.camera.setViewOffset(w, h, -shiftX, -shiftY, w, h);
    // Keep the user's focus target, viewing angle, and relative zoom across refits.
    const offset = this.camera.position.clone().sub(this.controls.target);
    const current = offset.length();
    const zoom = this.fitDistance > 0 && current > 0 ? current / this.fitDistance : 1;
    const dir = current > 0 && this.fitDistance > 0 ? offset.normalize() : CAMERA_DIR;
    this.fitDistance = distance;
    this.controls.maxTargetRadius = Math.hypot(this.extent.x, this.extent.z) * 0.95;
    this.controls.minDistance = 1.35;
    this.controls.maxDistance = Math.max(distance * 1.65, 18);
    const nextDist = THREE.MathUtils.clamp(distance * zoom, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.copy(this.controls.target).addScaledVector(dir, nextDist);
    this.updateFogBounds();
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }
}
