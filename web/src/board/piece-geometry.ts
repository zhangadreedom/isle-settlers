// Built-in geometry, drawn until the sculpted `.glb` packs arrive and in the offline build.
// Shared by every board on the page: never dispose any of it with a single board.

import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TILE_HEIGHT } from './constants';

export function std(color: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...extra });
}

export const smokePuffGeometry = new THREE.IcosahedronGeometry(0.028, 1);

export const hexGeometry = new THREE.CylinderGeometry(0.97, 0.97, TILE_HEIGHT, 6);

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

export function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
}

export const settlementGeometry = mergeGeometries([
  box(0.24, 0.18, 0.24, 0, 0.09, 0),
  prism(0.31, 0.16, 0.26).translate(0, 0.18, 0),
])!;

export const cityGeometry = mergeGeometries([
  box(0.44, 0.18, 0.26, 0, 0.09, 0),
  box(0.2, 0.36, 0.26, -0.12, 0.18, 0),
  prism(0.28, 0.14, 0.26).translate(0.11, 0.18, 0),
  prism(0.25, 0.12, 0.28).translate(-0.12, 0.36, 0),
])!;

/** Citadels: armored knight figure on a hexagonal plinth. */
export const knightGeometry = mergeGeometries([
  new THREE.CylinderGeometry(0.15, 0.17, 0.07, 6).translate(0, 0.035, 0).toNonIndexed(),
  new THREE.CylinderGeometry(0.085, 0.12, 0.22, 6).translate(0, 0.18, 0).toNonIndexed(),
  new THREE.SphereGeometry(0.085, 8, 6).translate(0, 0.33, 0).toNonIndexed(),
  box(0.04, 0.11, 0.14, 0, 0.4, 0),
])!;

/** Golden banner/halo marking an active knight. */
export const knightBannerGeometry = mergeGeometries([
  new THREE.RingGeometry(0.18, 0.24, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2).translate(0, 0.015, 0).toNonIndexed(),
  new THREE.OctahedronGeometry(0.065, 0).translate(0, 0.52, 0).toNonIndexed(),
])!;

/** Citadels: golden arch spire crowning a Metropolis city. */
export const metropolisGeometry = mergeGeometries([
  box(0.48, 0.06, 0.32, 0, 0.42, 0),
  new THREE.ConeGeometry(0.14, 0.32, 6).translate(-0.12, 0.61, 0).toNonIndexed(),
  new THREE.OctahedronGeometry(0.07, 0).translate(0.11, 0.52, 0).toNonIndexed(),
])!;

export const roadGeometry = new THREE.BoxGeometry(0.64, 0.09, 0.12);

/** Caravans: arched stone bridge with raised span and twin side parapets. */
export const bridgeGeometry = mergeGeometries([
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
export const camelGeometry = mergeGeometries([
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
export const riverBankGeometry = mergeGeometries([
  new THREE.BoxGeometry(0.36, 0.024, 0.27).rotateY(-0.105).translate(-0.33, 0, 0.018).toNonIndexed(),
  new THREE.BoxGeometry(0.38, 0.024, 0.27).rotateY(0.2).translate(0, 0, 0).toNonIndexed(),
  new THREE.BoxGeometry(0.36, 0.024, 0.27).rotateY(-0.105).translate(0.33, 0, -0.018).toNonIndexed(),
])!;
export const riverRibbonGeometry = mergeGeometries([
  new THREE.BoxGeometry(0.36, 0.02, 0.155).rotateY(-0.105).translate(-0.33, 0, 0.018).toNonIndexed(),
  new THREE.BoxGeometry(0.38, 0.02, 0.155).rotateY(0.2).translate(0, 0, 0).toNonIndexed(),
  new THREE.BoxGeometry(0.36, 0.02, 0.155).rotateY(-0.105).translate(0.33, 0, -0.018).toNonIndexed(),
])!;
export const riverBendBankGeometry = new THREE.CylinderGeometry(0.135, 0.145, 0.024, 12);
export const riverBendWaterGeometry = new THREE.CylinderGeometry(0.082, 0.088, 0.02, 12);
export const oasisBankGeometry = new THREE.CylinderGeometry(0.33, 0.37, 0.02, 16);
export const oasisPoolGeometry = new THREE.CylinderGeometry(0.25, 0.26, 0.024, 16);
export const oasisTrunkGeometry = mergeGeometries([
  new THREE.CylinderGeometry(0.026, 0.038, 0.15, 6).translate(0, 0.075, 0).toNonIndexed(),
  new THREE.CylinderGeometry(0.022, 0.028, 0.14, 6).rotateZ(-0.16).translate(0.014, 0.21, 0).toNonIndexed(),
  new THREE.CylinderGeometry(0.018, 0.022, 0.13, 6).rotateZ(-0.28).translate(0.042, 0.33, 0).toNonIndexed(),
])!;
export const oasisCrownGeometry = mergeGeometries([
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
export const shipGeometry = mergeGeometries([
  box(0.4, 0.09, 0.17, 0, 0.045, 0),
  bow(0.17, 0.12, 0.09).translate(0.2, 0.045, 0),
  box(0.12, 0.07, 0.11, -0.11, 0.125, 0),
  mast(0.012, 0.36, 0.04, 0.27),
  box(0.02, 0.22, 0.2, 0.06, 0.3, 0),
])!;
/** The pirate: a bigger, dark ship with two sails. */
export const pirateHull = mergeGeometries([
  box(0.56, 0.12, 0.24, 0, 0.06, 0),
  bow(0.24, 0.16, 0.12).translate(0.28, 0.06, 0),
  box(0.16, 0.1, 0.2, -0.2, 0.17, 0),
  mast(0.015, 0.5, 0.08, 0.37),
  mast(0.013, 0.36, -0.1, 0.3),
])!;
export const pirateSails = mergeGeometries([box(0.025, 0.3, 0.28, 0.1, 0.4, 0), box(0.022, 0.2, 0.2, -0.08, 0.32, 0)])!;
/** Citadels: menacing black-sail barbarian warship approaching from the outer sea. */
export const barbarianHull = mergeGeometries([
  box(0.74, 0.14, 0.28, 0, 0.07, 0),
  bow(0.28, 0.22, 0.14).translate(0.37, 0.07, 0),
  box(0.05, 0.24, 0.05, 0.46, 0.2, 0),
  box(0.22, 0.13, 0.24, -0.26, 0.2, 0),
  mast(0.018, 0.62, 0.12, 0.44),
  mast(0.015, 0.46, -0.14, 0.36),
  box(0.025, 0.025, 0.38, 0.12, 0.58, 0),
  box(0.022, 0.022, 0.28, -0.14, 0.46, 0),
])!;
export const barbarianSails = mergeGeometries([
  box(0.028, 0.2, 0.36, 0.14, 0.52, 0),
  box(0.026, 0.16, 0.3, 0.15, 0.35, -0.02),
  box(0.025, 0.24, 0.26, -0.12, 0.39, 0),
  box(0.16, 0.045, 0.02, 0.04, 0.74, 0),
])!;
export const barbarianTrim = mergeGeometries([
  box(0.46, 0.055, 0.31, 0.02, 0.13, 0),
  new THREE.OctahedronGeometry(0.065, 0).translate(0.34, 0.22, 0).toNonIndexed(),
])!;
export const barbarianRingGeometry = new THREE.RingGeometry(0.5, 0.65, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2);
export const seaRingGeometry = new THREE.RingGeometry(0.9, 0.97, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2);
export const fogPadGeometry = new THREE.CylinderGeometry(0.92, 0.96, 0.06, 6);
export const tokenGeometry = new THREE.CylinderGeometry(0.25, 0.25, 0.05, 24);
export const labelGeometry = new THREE.PlaneGeometry(0.5, 0.5).rotateX(-Math.PI / 2);
export const sculptedDialLabelGeometry = new THREE.CircleGeometry(0.184, 32).rotateX(-Math.PI / 2);
export const harborSignPostGeometry = new THREE.CylinderGeometry(0.013, 0.017, 0.42, 8);
export const vertexPlinthRimGeometry = new THREE.CylinderGeometry(0.258, 0.274, 0.014, 6).rotateY(Math.PI / 6);
export const vertexPlinthFillGeometry = new THREE.CylinderGeometry(0.228, 0.244, 0.02, 6).rotateY(Math.PI / 6);
export const roadPlinthRimGeometry = mergeGeometries([
  box(0.226, 0.014, 0.236, -0.168, 0.007, 0),
  box(0.226, 0.014, 0.236, 0.168, 0.007, 0),
])!;
export const roadPlinthFillGeometry = mergeGeometries([
  box(0.214, 0.019, 0.204, -0.168, 0.0095, 0),
  box(0.214, 0.019, 0.204, 0.168, 0.0095, 0),
])!;
export const vertexMarkerGeometry = new THREE.CylinderGeometry(0.155, 0.155, 0.052, 20);
export const edgeMarkerGeometry = new THREE.BoxGeometry(0.5, 0.05, 0.14);
export const tileMarkerGeometry = new THREE.RingGeometry(0.72, 0.86, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2);
export const shoalPoolGeometry = new THREE.CircleGeometry(0.35, 20).rotateX(-Math.PI / 2);
export const shoalRippleGeometry = mergeGeometries([
  new THREE.RingGeometry(0.17, 0.215, 20).rotateX(-Math.PI / 2).toNonIndexed(),
  new THREE.RingGeometry(0.3, 0.355, 24).rotateX(-Math.PI / 2).toNonIndexed(),
])!;
export const leapingFishGeometry = mergeGeometries([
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

export const DECORATIONS: Record<number, Decoration> = {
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
