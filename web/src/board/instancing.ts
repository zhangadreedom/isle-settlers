// Instanced drawing: every repeated object is one InstancedMesh per material layer,
// keeping the scene to a few dozen draw calls.

import * as THREE from 'three/webgpu';
import type { AssetLayers } from './models';
import { createSheepNodeMaterial } from './sheepMaterial';
import type { BoardTheme } from './types';

export type Disposable = { dispose(): void };

/** Instanced meshes of one sculpted asset, one per material layer it uses. */
export interface LayeredBatch {
  static?: THREE.InstancedMesh;
  tint?: THREE.InstancedMesh;
  glow?: THREE.InstancedMesh;
  coolglow?: THREE.InstancedMesh;
  track?: THREE.InstancedMesh;
  veil?: THREE.InstancedMesh;
  beam?: THREE.InstancedMesh;
}

/**
 * `colored` allocates per-instance colors up front: the WebGPU renderer
 * builds the material program on first use, so the attribute has to exist
 * before the first frame for colors set later to show up.
 */
export function instanced(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, colored = false) {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  if (colored) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
  mesh.count = 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

export function commit(mesh: THREE.InstancedMesh, count: number) {
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/** Builds the instanced meshes of one sculpted asset, one per material layer, and adds them to `target`. */
export function createLayeredBatch(
  materials: BoardMaterials,
  layers: AssetLayers,
  capacity: number,
  target: THREE.Object3D,
  disposables: Disposable[],
): LayeredBatch {
  const batch: LayeredBatch = {};
  if (layers.static) {
    batch.static = instanced(layers.static, materials.static, capacity);
    target.add(batch.static);
    disposables.push(batch.static);
  }
  if (layers.tint) {
    batch.tint = instanced(layers.tint, materials.tint, capacity, true);
    target.add(batch.tint);
    disposables.push(batch.tint);
  }
  if (layers.track) {
    batch.track = instanced(layers.track, materials.track, capacity, true);
    target.add(batch.track);
    disposables.push(batch.track);
  }
  if (layers.glow) {
    batch.glow = instanced(layers.glow, materials.glow, capacity);
    batch.glow.castShadow = false;
    target.add(batch.glow);
    disposables.push(batch.glow);
  }
  if (layers.coolglow) {
    batch.coolglow = instanced(layers.coolglow, materials.coolGlow, capacity);
    batch.coolglow.castShadow = false;
    target.add(batch.coolglow);
    disposables.push(batch.coolglow);
  }
  if (layers.veil) {
    batch.veil = instanced(layers.veil, materials.veil, capacity);
    batch.veil.castShadow = batch.veil.receiveShadow = false;
    batch.veil.renderOrder = 3;
    target.add(batch.veil);
    disposables.push(batch.veil);
  }
  if (layers.beam) {
    batch.beam = instanced(layers.beam, materials.beam, capacity);
    batch.beam.castShadow = batch.beam.receiveShadow = false;
    batch.beam.renderOrder = 4;
    target.add(batch.beam);
    disposables.push(batch.beam);
  }
  return batch;
}

export function setBatchAt(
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

export function commitBatch(batch: LayeredBatch | null, count: number) {
  if (!batch) return;
  if (batch.static) commit(batch.static, count);
  if (batch.tint) commit(batch.tint, count);
  if (batch.track) commit(batch.track, count);
  if (batch.glow) commit(batch.glow, count);
  if (batch.coolglow) commit(batch.coolglow, count);
  if (batch.veil) commit(batch.veil, count);
  if (batch.beam) commit(batch.beam, count);
}

/** Reusable maths objects for writing instance matrices. */
export class Scratch {
  readonly m = new THREE.Matrix4();
  readonly q = new THREE.Quaternion();
  readonly qSub = new THREE.Quaternion();
  readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  readonly s = new THREE.Vector3();
  readonly p = new THREE.Vector3();
  readonly piv = new THREE.Vector3();
  readonly up = new THREE.Vector3(0, 1, 0);
  readonly color = new THREE.Color();
}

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

/** Materials of the sculpted models, one set per board; colors and glow follow the theme. */
export class BoardMaterials {
  readonly static = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  readonly sheep = createSheepNodeMaterial();
  readonly tint = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  readonly track = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.24,
    metalness: 0.28,
    emissive: 0x222222,
    emissiveIntensity: 0.42,
    side: THREE.DoubleSide,
  });
  readonly glow = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.2,
    metalness: 0.0,
    emissive: 0xffa640,
    emissiveIntensity: 0.55,
    side: THREE.DoubleSide,
  });
  readonly coolGlow = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.16,
    metalness: 0.06,
    emissive: 0x24c4ff,
    emissiveIntensity: 0.55,
    side: THREE.DoubleSide,
  });
  readonly veil = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  readonly beam = new THREE.MeshBasicMaterial({
    color: 0xfff0c2,
    vertexColors: true,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  readonly smoke = new THREE.MeshStandardMaterial({
    color: 0xf5f1e8,
    emissive: 0x2b2824,
    roughness: 0.92,
    metalness: 0.0,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });

  applyTheme(theme: BoardTheme): void {
    const glowCfg = THEME_GLOW[theme];
    this.glow.emissive.setHex(glowCfg.emissive);
    this.glow.emissiveIntensity = glowCfg.intensity;
    this.coolGlow.emissive.setHex(glowCfg.coolEmissive);
    this.coolGlow.emissiveIntensity = glowCfg.coolIntensity;
    this.veil.color.setHex(glowCfg.veilColor);
    this.beam.color.setHex(glowCfg.beamColor);
    this.beam.opacity = glowCfg.beamOpacity;
    this.smoke.color.setHex(glowCfg.smokeColor);
    this.smoke.emissive.setHex(glowCfg.smokeEmissive);
    this.smoke.opacity = glowCfg.smokeOpacity;
  }

  /** Subtle candle/hearth breathing in sunset/night themes, plus a flare while tiles produce. */
  breathe(now: number, theme: BoardTheme, ecoActive: boolean, flare: number): void {
    const glowCfg = THEME_GLOW[theme];
    const hearthWave =
      ecoActive && theme !== 'day' ? 1 + 0.065 * Math.sin(now * 0.0042) + 0.035 * Math.sin(now * 0.0097) : 1;
    const crystalWave =
      ecoActive && theme !== 'day' ? 1 + 0.08 * Math.sin(now * 0.0031 + 1.2) : 1;
    this.glow.emissiveIntensity = glowCfg.intensity * hearthWave + flare * 0.75;
    this.coolGlow.emissiveIntensity = glowCfg.coolIntensity * crystalWave + flare * 0.45;
  }

  dispose(): void {
    for (const m of [this.static, this.sheep, this.tint, this.track, this.glow, this.coolGlow, this.veil, this.beam, this.smoke]) {
      m.dispose();
    }
  }
}
