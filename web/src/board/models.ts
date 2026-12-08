// Progressive background loader & meshopt dequantizer for sculpted 3D GLB board assets.
//
// * Never blocks first paint: `BoardRenderer` boots immediately with lightweight
//   procedural geometry, then hot-swaps pieces and terrain tiles as packs arrive.
// * Resolves `./models/*.glb` relative to Vite's `BASE_URL` (works in root,
//   sub-path `dist-embed`, and GitHub Pages) and fails silently if offline or
//   if `.glb` files are absent.
// * Unpacks quantized/interleaved `EXT_meshopt_compression` attributes into pure
//   32-bit `Float32BufferAttribute` geometries so both WebGPURenderer and WebGL2
//   `InstancedMesh` pipelines run with zero stride/integer quirks.

import * as THREE from 'three/webgpu';
import { MODEL_PACK_VERSION } from './model-version';
import { attachSheepSkinAttributes } from './sheepMaterial';

export interface AssetLayers {
  static?: THREE.BufferGeometry;
  tint?: THREE.BufferGeometry;
  glow?: THREE.BufferGeometry;
  coolglow?: THREE.BufferGeometry;
  track?: THREE.BufferGeometry;
  veil?: THREE.BufferGeometry;
  beam?: THREE.BufferGeometry;
}

export interface CityLayers extends AssetLayers {
  flagStatic?: THREE.BufferGeometry;
  flagTint?: THREE.BufferGeometry;
  flagPivot: [number, number, number];
}

export interface MetropolisLayers extends AssetLayers {
  crownStatic?: THREE.BufferGeometry;
  crownTrack?: THREE.BufferGeometry;
  crownPivot: [number, number, number];
}

export interface SheepArcSpec {
  degA: number;
  degB: number;
  rA: number;
  rB: number;
  scale: number;
  phase: number;
  strides: number;
  hop: number;
  boundMix?: number;
  heights: number[];
}

export interface TileLayers extends AssetLayers {
  rotor?: THREE.BufferGeometry;
  veilRotor?: THREE.BufferGeometry;
  rotorPivot?: [number, number, number];
  rotorAxis?: [number, number, number];
  rotorSpeed?: number;
  beaconStatic?: THREE.BufferGeometry;
  beaconGlow?: THREE.BufferGeometry;
  beamRotor?: THREE.BufferGeometry;
  beaconPivot?: [number, number, number];
  beaconSpeed?: number;
  sheep?: THREE.BufferGeometry;
  sheepArcs?: SheepArcSpec[];
  cartStatic?: THREE.BufferGeometry;
  cartCoolGlow?: THREE.BufferGeometry;
  cartVeil?: THREE.BufferGeometry;
  cartPivot?: [number, number, number];
  cartSlideAxis?: [number, number, number];
  cartSlideAmp?: number;
  buoyStatic?: THREE.BufferGeometry;
  buoyGlow?: THREE.BufferGeometry;
  buoyCoolGlow?: THREE.BufferGeometry;
  buoyVeil?: THREE.BufferGeometry;
  buoyPivot?: [number, number, number];
}

export interface HarborLayers extends AssetLayers {
  flagStatic?: THREE.BufferGeometry;
  flagPivot: [number, number, number];
  beaconStatic?: THREE.BufferGeometry;
  beaconGlow?: THREE.BufferGeometry;
  beaconPivot?: [number, number, number];
  beaconSpeed?: number;
  skiffStatic?: THREE.BufferGeometry;
  skiffPivot?: [number, number, number];
}

export interface BridgeFlagMount {
  pivot: [number, number, number];
  yaw: number;
}

export interface BridgeLayers extends AssetLayers {
  flagStatic?: THREE.BufferGeometry;
  flagTint?: THREE.BufferGeometry;
  flagMounts: BridgeFlagMount[];
}

export interface PirateLairLayers extends AssetLayers {
  flagStatic?: THREE.BufferGeometry;
  flagPivot: [number, number, number];
}

export interface SpiceVillageLayers extends AssetLayers {
  rotor?: THREE.BufferGeometry;
  rotorPivot?: [number, number, number];
  rotorAxis?: [number, number, number];
  rotorSpeed?: number;
}

export interface FishShoalLayers extends AssetLayers {
  fishGold?: THREE.BufferGeometry;
  fishSilver?: THREE.BufferGeometry;
}

export interface BarbarianOarMount {
  pivot: [number, number, number];
  sgn: number;
  idx: number;
  ryMid: number;
}

export interface BarbarianShipLayers extends AssetLayers {
  flagStatic?: THREE.BufferGeometry;
  flagPivot: [number, number, number];
  foreFlagStatic?: THREE.BufferGeometry;
  foreFlagPivot: [number, number, number];
  oar?: THREE.BufferGeometry;
  oarMounts: BarbarianOarMount[];
}

export interface KnightBannerLayers extends AssetLayers {
  flagStatic?: THREE.BufferGeometry;
  flagTint?: THREE.BufferGeometry;
  flagCoolGlow?: THREE.BufferGeometry;
  flagPivot: [number, number, number];
  flagYaw: number;
  crownStatic?: THREE.BufferGeometry;
  crownCoolGlow?: THREE.BufferGeometry;
  crownPivot: [number, number, number];
}

export interface DiceSetLayers {
  ivory?: THREE.BufferGeometry;
  crimson?: THREE.BufferGeometry;
  event?: THREE.BufferGeometry;
}

export interface BoardFrameLayers {
  straight: AssetLayers;
  joint: AssetLayers;
  compass: AssetLayers;
  needle: AssetLayers;
  needleOffset: [number, number, number];
}

export interface NumberTokenLayers {
  std: AssetLayers;
  high: AssetLayers;
}

export interface TabletopRitualLayers {
  tray: AssetLayers;
  buoy: AssetLayers;
}

export interface PieceModelSet {
  settlement: AssetLayers;
  city: CityLayers;
  metropolis: MetropolisLayers;
  knight: AssetLayers;
  knightBanner: KnightBannerLayers;
  ship: AssetLayers;
  pirateShip: AssetLayers;
  barbarianShip: BarbarianShipLayers;
  robber: AssetLayers;
  road: AssetLayers;
  camel: AssetLayers;
  bridge: BridgeLayers;
  dice: DiceSetLayers;
  resourceBundles: AssetLayers[];
  tabletopRitual?: TabletopRitualLayers;
}

export interface TileModelSet {
  tiles: Partial<Record<number, TileLayers>>;
  harbor?: HarborLayers;
  pirateLair?: PirateLairLayers;
  spiceVillage?: SpiceVillageLayers;
  fishShoal?: FishShoalLayers;
  boardFrame?: BoardFrameLayers;
  numberTokens?: NumberTokenLayers;
}

const TILE_NODE_TO_CODE: Record<string, number> = {
  Tile_Hills: 0,
  Tile_Forest: 1,
  Tile_Pasture: 2,
  Tile_Fields: 3,
  Tile_Mountains: 4,
  Tile_Desert: 5,
  Tile_Sea: 6,
  Tile_Gold: 7,
  Tile_Fog: 8,
};

let cachedPiecesPromise: Promise<PieceModelSet | null> | null = null;
let cachedTilesPromise: Promise<TileModelSet | null> | null = null;

function modelUrl(file: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}models/${file}?v=${MODEL_PACK_VERSION}`;
}

function asVec3Tuple(raw: unknown, fallback: [number, number, number]): [number, number, number] {
  if (Array.isArray(raw) && raw.length >= 3 && raw.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    return [raw[0], raw[1], raw[2]];
  }
  return fallback;
}

/**
 * Converts a `GLTFLoader` mesh (potentially backed by quantized `Int16`/`Uint8`
 * `InterleavedBufferAttribute`s) into a standard `Float32BufferAttribute` geometry
 * in asset-root space, optionally centered on `pivot` for animated sub-parts.
 */
function unpackMeshGeometry(
  mesh: THREE.Mesh,
  pivot?: [number, number, number],
  withAlpha = false,
): THREE.BufferGeometry {
  const src = mesh.geometry;
  const posAttr = src.getAttribute('position');
  const normAttr = src.getAttribute('normal');
  const colAttr = src.getAttribute('color');
  const count = posAttr.count;
  const colStride = withAlpha ? 4 : 3;

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * colStride);

  for (let i = 0; i < count; i++) {
    const o = i * 3;
    const oc = i * colStride;
    positions[o] = posAttr.getX(i);
    positions[o + 1] = posAttr.getY(i);
    positions[o + 2] = posAttr.getZ(i);

    if (normAttr) {
      normals[o] = normAttr.getX(i);
      normals[o + 1] = normAttr.getY(i);
      normals[o + 2] = normAttr.getZ(i);
    } else {
      normals[o + 1] = 1;
    }

    if (colAttr) {
      colors[oc] = colAttr.getX(i);
      colors[oc + 1] = colAttr.getY(i);
      colors[oc + 2] = colAttr.getZ(i);
      if (withAlpha) {
        colors[oc + 3] = colAttr.itemSize >= 4 ? colAttr.getW(i) : 1;
      }
    } else {
      colors[oc] = colors[oc + 1] = colors[oc + 2] = 1;
      if (withAlpha) colors[oc + 3] = 1;
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(colors, colStride));

  if (src.index) {
    const idxCount = src.index.count;
    const indices = count > 65535 ? new Uint32Array(idxCount) : new Uint16Array(idxCount);
    for (let i = 0; i < idxCount; i++) indices[i] = src.index.getX(i);
    out.setIndex(new THREE.BufferAttribute(indices, 1));
  }

  mesh.updateMatrix();
  out.applyMatrix4(mesh.matrix);

  if (pivot) {
    out.translate(-pivot[0], -pivot[1], -pivot[2]);
  }
  if (!normAttr) {
    out.computeVertexNormals();
  }
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

async function fetchAndParseGlb(url: string): Promise<THREE.Group | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('text/html')) return null;
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength < 20) return null;
    // Verify GLB magic ('glTF' = 0x46546C67)
    const magic = new DataView(buffer).getUint32(0, true);
    if (magic !== 0x46546c67) return null;

    const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js'),
    ]);
    await MeshoptDecoder.ready;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.parseAsync(buffer, '');
    return gltf.scene;
  } catch {
    return null;
  }
}

function readStandardLayers(root: THREE.Object3D): AssetLayers {
  const layers: AssetLayers = {};
  for (const child of root.children) {
    if (!(child as THREE.Mesh).isMesh) continue;
    const mesh = child as THREE.Mesh;
    const suffix = child.name.split('__')[1];
    if (suffix === 'static' || suffix === 'tint' || suffix === 'glow' || suffix === 'coolglow' || suffix === 'track') {
      layers[suffix] = unpackMeshGeometry(mesh);
    } else if (suffix === 'veil') {
      layers.veil = unpackMeshGeometry(mesh, undefined, true);
    } else if (suffix === 'beam') {
      layers.beam = unpackMeshGeometry(mesh, undefined, true);
    }
  }
  return layers;
}

function readPrefixedLayers(root: THREE.Object3D, tag: string): AssetLayers {
  const layers: AssetLayers = {};
  const prefix = `__${tag}_`;
  for (const child of root.children) {
    if (!(child as THREE.Mesh).isMesh) continue;
    const mesh = child as THREE.Mesh;
    const idx = child.name.indexOf(prefix);
    if (idx < 0) continue;
    const role = child.name.slice(idx + prefix.length);
    if (role === 'static' || role === 'tint' || role === 'glow' || role === 'coolglow' || role === 'track') {
      layers[role] = unpackMeshGeometry(mesh);
    } else if (role === 'veil') {
      layers.veil = unpackMeshGeometry(mesh, undefined, true);
    } else if (role === 'beam') {
      layers.beam = unpackMeshGeometry(mesh, undefined, true);
    }
  }
  return layers;
}

function disposeSceneRaw(scene: THREE.Object3D) {
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) m.dispose();
    }
  });
}

export function loadPieceModels(): Promise<PieceModelSet | null> {
  if (cachedPiecesPromise) return cachedPiecesPromise;

  cachedPiecesPromise = (async () => {
    const scene = await fetchAndParseGlb(modelUrl('pieces.glb'));
    if (!scene) return null;
    try {
      const byName = new Map<string, THREE.Object3D>();
      for (const child of scene.children) byName.set(child.name, child);

      const cityRoot = byName.get('Piece_City');
      const metroRoot = byName.get('Piece_Metropolis');
      const settleRoot = byName.get('Piece_Settlement');
      const knightRoot = byName.get('Piece_Knight');
      const shipRoot = byName.get('Piece_Ship');
      const pirateRoot = byName.get('Piece_PirateShip');
      const robberRoot = byName.get('Piece_Robber');
      const roadRoot = byName.get('Piece_Road');
      const camelRoot = byName.get('Piece_Camel');
      const bridgeRoot = byName.get('Piece_Bridge');
      const barbRoot = byName.get('Piece_BarbarianShip');
      const bannerRoot = byName.get('Prop_KnightBanner');
      const diceRoot = byName.get('Prop_DiceSet');
      const bundlesRoot = byName.get('Prop_ResourceBundles');
      const ritualRoot = byName.get('Prop_TabletopRitual');

      if (!cityRoot || !settleRoot || !roadRoot) return null;

      let flagPivot: [number, number, number] = [-0.105, 0.6715, -0.01];
      let flagStatic: THREE.BufferGeometry | undefined;
      let flagTint: THREE.BufferGeometry | undefined;
      for (const ch of cityRoot.children) {
        if (!(ch as THREE.Mesh).isMesh) continue;
        const mesh = ch as THREE.Mesh;
        if (ch.name.endsWith('__flag_static') || ch.name.endsWith('__flag_tint')) {
          flagPivot = asVec3Tuple(mesh.userData?.pivot, flagPivot);
          if (ch.name.endsWith('__flag_static')) flagStatic = unpackMeshGeometry(mesh, flagPivot);
          else flagTint = unpackMeshGeometry(mesh, flagPivot);
        }
      }

      let crownPivot: [number, number, number] = [0, 0.832, 0];
      let crownStatic: THREE.BufferGeometry | undefined;
      let crownTrack: THREE.BufferGeometry | undefined;
      if (metroRoot) {
        for (const ch of metroRoot.children) {
          if (!(ch as THREE.Mesh).isMesh) continue;
          const mesh = ch as THREE.Mesh;
          if (ch.name.endsWith('__crown_static') || ch.name.endsWith('__crown_track')) {
            crownPivot = asVec3Tuple(mesh.userData?.pivot, crownPivot);
            if (ch.name.endsWith('__crown_static')) crownStatic = unpackMeshGeometry(mesh, crownPivot);
            else crownTrack = unpackMeshGeometry(mesh, crownPivot);
          }
        }
      }

      let bridgeFlagStatic: THREE.BufferGeometry | undefined;
      let bridgeFlagTint: THREE.BufferGeometry | undefined;
      let bridgeFlagMounts: BridgeFlagMount[] = [
        { pivot: [-0.21231, 0.236, 0.08108], yaw: 0.24435 },
        { pivot: [-0.21224, 0.236, -0.08253], yaw: 0.13963 },
      ];
      if (bridgeRoot) {
        for (const ch of bridgeRoot.children) {
          if (!(ch as THREE.Mesh).isMesh) continue;
          const mesh = ch as THREE.Mesh;
          if (ch.name.endsWith('__flag_static') || ch.name.endsWith('__flag_tint')) {
            if (Array.isArray(mesh.userData?.flagMounts) && mesh.userData.flagMounts.length > 0) {
              bridgeFlagMounts = mesh.userData.flagMounts.map((m: { pivot?: unknown; yaw?: unknown }) => ({
                pivot: asVec3Tuple(m?.pivot, [-0.2123, 0.236, 0.081]),
                yaw: typeof m?.yaw === 'number' ? m.yaw : 0.2,
              }));
            }
            if (ch.name.endsWith('__flag_static')) bridgeFlagStatic = unpackMeshGeometry(mesh);
            else bridgeFlagTint = unpackMeshGeometry(mesh);
          }
        }
      }

      let barbFlagPivot: [number, number, number] = [-0.0803, 0.6606, 0];
      let barbFlagStatic: THREE.BufferGeometry | undefined;
      let barbForeFlagPivot: [number, number, number] = [0.1614, 0.521, 0];
      let barbForeFlagStatic: THREE.BufferGeometry | undefined;
      let barbOar: THREE.BufferGeometry | undefined;
      let barbOarMounts: BarbarianOarMount[] = [];
      if (barbRoot) {
        for (const ch of barbRoot.children) {
          if (!(ch as THREE.Mesh).isMesh) continue;
          const mesh = ch as THREE.Mesh;
          if (ch.name.endsWith('__fore_flag_static')) {
            barbForeFlagPivot = asVec3Tuple(mesh.userData?.pivot, barbForeFlagPivot);
            barbForeFlagStatic = unpackMeshGeometry(mesh, barbForeFlagPivot);
          } else if (ch.name.endsWith('__flag_static')) {
            barbFlagPivot = asVec3Tuple(mesh.userData?.pivot, barbFlagPivot);
            barbFlagStatic = unpackMeshGeometry(mesh, barbFlagPivot);
          } else if (ch.name.endsWith('__oar')) {
            barbOar = unpackMeshGeometry(mesh);
            if (Array.isArray(mesh.userData?.oarMounts)) {
              barbOarMounts = mesh.userData.oarMounts.map(
                (m: { pivot?: unknown; sgn?: unknown; idx?: unknown; ryMid?: unknown }) => ({
                  pivot: asVec3Tuple(m?.pivot, [0, 0.09, -0.13]),
                  sgn: typeof m?.sgn === 'number' ? m.sgn : 1,
                  idx: typeof m?.idx === 'number' ? m.idx : 0,
                  ryMid: typeof m?.ryMid === 'number' ? m.ryMid : 0.6,
                }),
              );
            }
          }
        }
      }

      let kbFlagPivot: [number, number, number] = [-0.162, 0.654, -0.108];
      let kbFlagYaw = 0.38397;
      let kbFlagStatic: THREE.BufferGeometry | undefined;
      let kbFlagTint: THREE.BufferGeometry | undefined;
      let kbFlagCoolGlow: THREE.BufferGeometry | undefined;
      let kbCrownPivot: [number, number, number] = [0, 0.608, 0];
      let kbCrownStatic: THREE.BufferGeometry | undefined;
      let kbCrownCoolGlow: THREE.BufferGeometry | undefined;
      if (bannerRoot) {
        for (const ch of bannerRoot.children) {
          if (!(ch as THREE.Mesh).isMesh) continue;
          const mesh = ch as THREE.Mesh;
          if (
            ch.name.endsWith('__flag_static') ||
            ch.name.endsWith('__flag_tint') ||
            ch.name.endsWith('__flag_coolglow')
          ) {
            kbFlagPivot = asVec3Tuple(mesh.userData?.pivot, kbFlagPivot);
            if (typeof mesh.userData?.flagYaw === 'number') kbFlagYaw = mesh.userData.flagYaw;
            if (ch.name.endsWith('__flag_static')) kbFlagStatic = unpackMeshGeometry(mesh, kbFlagPivot);
            else if (ch.name.endsWith('__flag_tint')) kbFlagTint = unpackMeshGeometry(mesh, kbFlagPivot);
            else kbFlagCoolGlow = unpackMeshGeometry(mesh, kbFlagPivot);
          } else if (ch.name.endsWith('__crown_static') || ch.name.endsWith('__crown_coolglow')) {
            kbCrownPivot = asVec3Tuple(mesh.userData?.pivot, kbCrownPivot);
            if (ch.name.endsWith('__crown_static')) kbCrownStatic = unpackMeshGeometry(mesh, kbCrownPivot);
            else kbCrownCoolGlow = unpackMeshGeometry(mesh, kbCrownPivot);
          }
        }
      }

      const dice: DiceSetLayers = {};
      if (diceRoot) {
        for (const ch of diceRoot.children) {
          if (!(ch as THREE.Mesh).isMesh) continue;
          const mesh = ch as THREE.Mesh;
          if (ch.name.endsWith('__ivory_static')) dice.ivory = unpackMeshGeometry(mesh);
          else if (ch.name.endsWith('__crimson_static')) dice.crimson = unpackMeshGeometry(mesh);
          else if (ch.name.endsWith('__event_static')) dice.event = unpackMeshGeometry(mesh);
        }
      }

      const resourceBundles: AssetLayers[] = [{}, {}, {}, {}, {}];
      if (bundlesRoot) {
        for (const ch of bundlesRoot.children) {
          if (!(ch as THREE.Mesh).isMesh) continue;
          const mesh = ch as THREE.Mesh;
          const m = ch.name.match(/__res_([0-4])_(static|coolglow|glow|veil)$/);
          if (m) {
            const rIdx = Number(m[1]);
            const role = m[2] as 'static' | 'coolglow' | 'glow' | 'veil';
            resourceBundles[rIdx][role] = unpackMeshGeometry(mesh, undefined, role === 'veil');
          }
        }
      }

      let tabletopRitual: TabletopRitualLayers | undefined;
      if (ritualRoot) {
        const tray = readPrefixedLayers(ritualRoot, 'tray');
        const buoy = readPrefixedLayers(ritualRoot, 'buoy');
        if (tray.static || tray.glow || buoy.static || buoy.glow) {
          tabletopRitual = { tray, buoy };
        }
      }

      return {
        settlement: readStandardLayers(settleRoot),
        city: { ...readStandardLayers(cityRoot), flagStatic, flagTint, flagPivot },
        metropolis: {
          ...(metroRoot ? readStandardLayers(metroRoot) : {}),
          crownStatic,
          crownTrack,
          crownPivot,
        },
        knight: knightRoot ? readStandardLayers(knightRoot) : {},
        knightBanner: {
          ...(bannerRoot ? readStandardLayers(bannerRoot) : {}),
          flagStatic: kbFlagStatic,
          flagTint: kbFlagTint,
          flagCoolGlow: kbFlagCoolGlow,
          flagPivot: kbFlagPivot,
          flagYaw: kbFlagYaw,
          crownStatic: kbCrownStatic,
          crownCoolGlow: kbCrownCoolGlow,
          crownPivot: kbCrownPivot,
        },
        ship: shipRoot ? readStandardLayers(shipRoot) : {},
        pirateShip: pirateRoot ? readStandardLayers(pirateRoot) : {},
        barbarianShip: {
          ...(barbRoot ? readStandardLayers(barbRoot) : {}),
          flagStatic: barbFlagStatic,
          flagPivot: barbFlagPivot,
          foreFlagStatic: barbForeFlagStatic,
          foreFlagPivot: barbForeFlagPivot,
          oar: barbOar,
          oarMounts: barbOarMounts,
        },
        robber: robberRoot ? readStandardLayers(robberRoot) : {},
        road: readStandardLayers(roadRoot),
        camel: camelRoot ? readStandardLayers(camelRoot) : {},
        bridge: {
          ...(bridgeRoot ? readStandardLayers(bridgeRoot) : {}),
          flagStatic: bridgeFlagStatic,
          flagTint: bridgeFlagTint,
          flagMounts: bridgeFlagMounts,
        },
        dice,
        resourceBundles,
        tabletopRitual,
      };
    } finally {
      disposeSceneRaw(scene);
    }
  })();

  return cachedPiecesPromise;
}

export function loadTileModels(): Promise<TileModelSet | null> {
  if (cachedTilesPromise) return cachedTilesPromise;

  cachedTilesPromise = (async () => {
    const scene = await fetchAndParseGlb(modelUrl('tiles.glb'));
    if (!scene) return null;
    try {
      const tiles: Partial<Record<number, TileLayers>> = {};
      let harbor: HarborLayers | undefined;
      let pirateLair: PirateLairLayers | undefined;
      let spiceVillage: SpiceVillageLayers | undefined;
      let fishShoal: FishShoalLayers | undefined;
      let boardFrame: BoardFrameLayers | undefined;
      let numberTokens: NumberTokenLayers | undefined;

      for (const root of scene.children) {
        if (root.name === 'Prop_BoardFrame') {
          const straight = readPrefixedLayers(root, 'straight');
          const joint = readPrefixedLayers(root, 'joint');
          const compass = readPrefixedLayers(root, 'compass');
          const needle = readPrefixedLayers(root, 'needle');
          let needleOffset: [number, number, number] = [0, 0.045, 0];
          for (const ch of root.children) {
            if ((ch as THREE.Mesh).isMesh && ch.name.includes('__needle_')) {
              const mesh = ch as THREE.Mesh;
              needleOffset = asVec3Tuple(mesh.userData?.needleOffset, needleOffset);
              break;
            }
          }
          if (straight.static || joint.static || compass.static) {
            boardFrame = { straight, joint, compass, needle, needleOffset };
          }
          continue;
        }
        if (root.name === 'Prop_NumberTokens') {
          const std = readPrefixedLayers(root, 'std');
          const high = readPrefixedLayers(root, 'high');
          if (std.static || high.static) {
            numberTokens = { std, high };
          }
          continue;
        }
        if (root.name === 'Prop_Harbor') {
          let flagPivot: [number, number, number] = [0.2189, 0.796, -0.1061];
          let flagStatic: THREE.BufferGeometry | undefined;
          let beaconPivot: [number, number, number] | undefined;
          let beaconSpeed = 1.15;
          let beaconStatic: THREE.BufferGeometry | undefined;
          let beaconGlow: THREE.BufferGeometry | undefined;
          let skiffPivot: [number, number, number] | undefined;
          let skiffStatic: THREE.BufferGeometry | undefined;

          for (const ch of root.children) {
            if (!(ch as THREE.Mesh).isMesh) continue;
            const mesh = ch as THREE.Mesh;
            if (ch.name.endsWith('__flag_static')) {
              flagPivot = asVec3Tuple(mesh.userData?.pivot, flagPivot);
              flagStatic = unpackMeshGeometry(mesh, flagPivot);
            } else if (ch.name.endsWith('__beacon_static') || ch.name.endsWith('__beacon_glow')) {
              beaconPivot = asVec3Tuple(mesh.userData?.pivot, beaconPivot ?? [0.228, 0.588, -0.102]);
              if (typeof mesh.userData?.rotorSpeed === 'number') beaconSpeed = mesh.userData.rotorSpeed;
              if (ch.name.endsWith('__beacon_static')) beaconStatic = unpackMeshGeometry(mesh, beaconPivot);
              else beaconGlow = unpackMeshGeometry(mesh, beaconPivot);
            } else if (ch.name.endsWith('__skiff_static')) {
              skiffPivot = asVec3Tuple(mesh.userData?.pivot, [-0.105, -0.044, -0.362]);
              skiffStatic = unpackMeshGeometry(mesh, skiffPivot);
            }
          }
          harbor = {
            ...readStandardLayers(root),
            flagStatic,
            flagPivot,
            beaconStatic,
            beaconGlow,
            beaconPivot,
            beaconSpeed,
            skiffStatic,
            skiffPivot,
          };
          continue;
        }
        if (root.name === 'Prop_PirateLair') {
          let flagPivot: [number, number, number] = [0.061, 0.74255, 0.00905];
          let flagStatic: THREE.BufferGeometry | undefined;
          for (const ch of root.children) {
            if ((ch as THREE.Mesh).isMesh && ch.name.endsWith('__flag_static')) {
              const mesh = ch as THREE.Mesh;
              flagPivot = asVec3Tuple(mesh.userData?.pivot, flagPivot);
              flagStatic = unpackMeshGeometry(mesh, flagPivot);
            }
          }
          pirateLair = { ...readStandardLayers(root), flagStatic, flagPivot };
          continue;
        }
        if (root.name === 'Prop_SpiceVillage') {
          const sv: SpiceVillageLayers = readStandardLayers(root);
          for (const ch of root.children) {
            if ((ch as THREE.Mesh).isMesh && ch.name.endsWith('__rotor')) {
              const mesh = ch as THREE.Mesh;
              const pivot = asVec3Tuple(mesh.userData?.pivot, [0, 0.436, -0.018]);
              const axis = asVec3Tuple(mesh.userData?.rotorAxis, [0, 1, 0]);
              const speed = typeof mesh.userData?.rotorSpeed === 'number' ? mesh.userData.rotorSpeed : 0.85;
              sv.rotorPivot = pivot;
              sv.rotorAxis = axis;
              sv.rotorSpeed = speed;
              sv.rotor = unpackMeshGeometry(mesh, pivot);
            }
          }
          spiceVillage = sv;
          continue;
        }
        if (root.name === 'Prop_FishShoal') {
          const fs: FishShoalLayers = readStandardLayers(root);
          for (const ch of root.children) {
            if (!(ch as THREE.Mesh).isMesh) continue;
            const mesh = ch as THREE.Mesh;
            if (ch.name.endsWith('__fish_gold')) fs.fishGold = unpackMeshGeometry(mesh);
            else if (ch.name.endsWith('__fish_silver')) fs.fishSilver = unpackMeshGeometry(mesh);
          }
          fishShoal = fs;
          continue;
        }
        const code = TILE_NODE_TO_CODE[root.name];
        if (code === undefined) continue;
        const entry: TileLayers = readStandardLayers(root);
        for (const ch of root.children) {
          if (!(ch as THREE.Mesh).isMesh) continue;
          const mesh = ch as THREE.Mesh;
          if (ch.name.endsWith('__rotor') || ch.name.endsWith('__veil_rotor')) {
            const pivot = asVec3Tuple(mesh.userData?.pivot, [0.247, 0.742, -0.213]);
            const axis = asVec3Tuple(mesh.userData?.rotorAxis, [-0.584, 0.113, 0.804]);
            const speed = typeof mesh.userData?.rotorSpeed === 'number' ? mesh.userData.rotorSpeed : 1.15;
            entry.rotorPivot = pivot;
            entry.rotorAxis = axis;
            entry.rotorSpeed = speed;
            if (ch.name.endsWith('__veil_rotor')) {
              entry.veilRotor = unpackMeshGeometry(mesh, pivot, true);
            } else {
              entry.rotor = unpackMeshGeometry(mesh, pivot);
            }
          } else if (
            ch.name.endsWith('__beacon_static') ||
            ch.name.endsWith('__beacon_glow') ||
            ch.name.endsWith('__beam_rotor')
          ) {
            const pivot = asVec3Tuple(mesh.userData?.pivot, entry.beaconPivot ?? [-0.07, 0.404, 0.375]);
            const speed = typeof mesh.userData?.rotorSpeed === 'number' ? mesh.userData.rotorSpeed : 0.92;
            entry.beaconPivot = pivot;
            entry.beaconSpeed = speed;
            if (ch.name.endsWith('__beacon_static')) {
              entry.beaconStatic = unpackMeshGeometry(mesh, pivot);
            } else if (ch.name.endsWith('__beacon_glow')) {
              entry.beaconGlow = unpackMeshGeometry(mesh, pivot);
            } else {
              entry.beamRotor = unpackMeshGeometry(mesh, pivot, true);
            }
          } else if (ch.name.endsWith('__sheep')) {
            entry.sheep = unpackMeshGeometry(mesh);
            attachSheepSkinAttributes(entry.sheep);
            if (Array.isArray(mesh.userData?.sheepArcs)) {
              entry.sheepArcs = mesh.userData.sheepArcs as SheepArcSpec[];
            }
          } else if (
            ch.name.endsWith('__cart_static') ||
            ch.name.endsWith('__cart_coolglow') ||
            ch.name.endsWith('__cart_veil')
          ) {
            const pivot = asVec3Tuple(mesh.userData?.pivot, entry.cartPivot ?? [0.045, 0.256, 0.479]);
            const slideAxis = asVec3Tuple(mesh.userData?.slideAxis, [0.92718, 0, 0.37461]);
            const slideAmp = typeof mesh.userData?.slideAmp === 'number' ? mesh.userData.slideAmp : 0.092;
            entry.cartPivot = pivot;
            entry.cartSlideAxis = slideAxis;
            entry.cartSlideAmp = slideAmp;
            if (ch.name.endsWith('__cart_static')) {
              entry.cartStatic = unpackMeshGeometry(mesh, pivot);
            } else if (ch.name.endsWith('__cart_coolglow')) {
              entry.cartCoolGlow = unpackMeshGeometry(mesh, pivot);
            } else {
              entry.cartVeil = unpackMeshGeometry(mesh, pivot, true);
            }
          } else if (
            ch.name.endsWith('__buoy_static') ||
            ch.name.endsWith('__buoy_glow') ||
            ch.name.endsWith('__buoy_coolglow') ||
            ch.name.endsWith('__buoy_veil')
          ) {
            const pivot = asVec3Tuple(mesh.userData?.pivot, entry.buoyPivot ?? [0, 0.068, 0]);
            entry.buoyPivot = pivot;
            if (ch.name.endsWith('__buoy_static')) {
              entry.buoyStatic = unpackMeshGeometry(mesh, pivot);
            } else if (ch.name.endsWith('__buoy_glow')) {
              entry.buoyGlow = unpackMeshGeometry(mesh, pivot);
            } else if (ch.name.endsWith('__buoy_coolglow')) {
              entry.buoyCoolGlow = unpackMeshGeometry(mesh, pivot);
            } else {
              entry.buoyVeil = unpackMeshGeometry(mesh, pivot, true);
            }
          }
        }
        tiles[code] = entry;
      }

      return { tiles, harbor, pirateLair, spiceVillage, fishShoal, boardFrame, numberTokens };
    } finally {
      disposeSceneRaw(scene);
    }
  })();

  return cachedTilesPromise;
}
