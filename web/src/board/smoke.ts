// Smoke puffs rising from chimneys and fires, all drawn as one instanced mesh.

import * as THREE from 'three/webgpu';
import { MAX_SPOTS } from './constants';
import { commit, instanced, Scratch, type BoardMaterials } from './instancing';
import { smokePuffGeometry } from './piece-geometry';
import type { Frame } from './types';

const SMOKE_PUFFS_PER_CHIMNEY = 3;
const MAX_PUFFS = (MAX_SPOTS + 48) * SMOKE_PUFFS_PER_CHIMNEY;

export class Smoke {
  readonly mesh: THREE.InstancedMesh;
  private count = 0;
  private readonly scratch = new Scratch();

  constructor(materials: BoardMaterials) {
    this.mesh = instanced(smokePuffGeometry, materials.smoke, MAX_PUFFS);
    this.mesh.castShadow = this.mesh.receiveShadow = false;
  }

  begin(): void {
    this.count = 0;
  }

  /** Adds the puffs of one source; `kb` is the drop-in scale of its building. */
  emit({ now, ecoActive, ecoMotion }: Frame, ox: number, oy: number, oz: number, kb: number, seed: number, sizeMul = 1): void {
    const { m, qSub, s, p } = this.scratch;
    if (!ecoMotion || kb < 0.85) return;
    for (let sp = 0; sp < SMOKE_PUFFS_PER_CHIMNEY; sp++) {
      if (this.count >= MAX_PUFFS) break;
      const cycle = ecoActive ? ((now * 0.00031 + seed * 0.19 + sp / SMOKE_PUFFS_PER_CHIMNEY) % 1) : (sp + 0.35) / SMOKE_PUFFS_PER_CHIMNEY;
      const bell = Math.sin(Math.PI * cycle);
      const puffScale = (0.45 + 0.75 * bell) * kb * sizeMul * (ecoActive ? 1 : 0.65);
      const driftX = Math.sin(cycle * 4.2 + seed) * 0.026 + cycle * 0.034;
      const driftZ = Math.cos(cycle * 3.6 + seed * 1.4) * 0.022 - cycle * 0.02;
      qSub.identity();
      s.set(puffScale, puffScale * 0.86, puffScale);
      p.set(ox + driftX, oy + 0.018 + cycle * 0.155 * sizeMul, oz + driftZ);
      this.mesh.setMatrixAt(this.count++, m.compose(p, qSub, s));
    }
  }

  end(): void {
    commit(this.mesh, this.count);
  }

  dispose(): void {
    this.mesh.dispose();
  }
}
