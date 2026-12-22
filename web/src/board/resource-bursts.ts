// Miniature resource bundles that arc from a producing tile to the winning player's settlement.

import * as THREE from 'three/webgpu';
import type { BoardLayout } from './board-layout';
import { easeOutBack, smooth01, TOP } from './constants';
import {
  commitBatch,
  createLayeredBatch,
  Scratch,
  setBatchAt,
  type BoardMaterials,
  type Disposable,
  type LayeredBatch,
} from './instancing';
import type { PieceModelSet } from './models';

const RESOURCE_BURST_MS = 1060;
const RESOURCE_BURST_CAP = 48;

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

export class ResourceBursts {
  private readonly bundles: (LayeredBatch | null)[] = [null, null, null, null, null];
  private active: ResourceBurstInstance[] = [];
  private readonly disposables: Disposable[] = [];
  private readonly scratch = new Scratch();

  constructor(
    private readonly group: THREE.Group,
    private readonly layout: BoardLayout,
    private readonly materials: BoardMaterials,
  ) {}

  applyModels(models: PieceModelSet): void {
    models.resourceBundles.forEach((bLayers, rIdx) => {
      if (bLayers.static) {
        this.bundles[rIdx] = createLayeredBatch(
          this.materials,
          bLayers,
          RESOURCE_BURST_CAP,
          this.group,
          this.disposables,
        );
      }
    });
  }

  /** Launches the bundles; `ownerAt` gives the seat holding a corner. Returns true if any are in the air. */
  launch(items: readonly { tile: number; seat: number; resource: number }[], ownerAt: (vertex: number) => number | undefined): boolean {
    const now = performance.now();
    const perTileCount = new Map<number, number>();
    const topo = this.layout.topology;

    for (const item of items) {
      const { tile, seat, resource } = item;
      if (resource < 0 || resource >= 5 || tile < 0 || tile >= this.layout.tileXZ.length) continue;
      if (!this.bundles[resource]?.static) continue;

      const idxOnTile = perTileCount.get(tile) ?? 0;
      perTileCount.set(tile, idxOnTile + 1);

      const [tx, tz] = this.layout.tileXZ[tile];
      const spreadAng = idxOnTile * 2.15 + resource * 1.1;
      const fromX = tx + Math.cos(spreadAng) * 0.24;
      const fromZ = tz + Math.sin(spreadAng) * 0.24;

      let toX = tx + 1.05;
      let toZ = tz - 0.55;
      if (topo) {
        const corners = topo.tileVertices.subarray(tile * 6, tile * 6 + 6);
        let bestV = -1;
        for (let k = 0; k < corners.length; k++) {
          if (ownerAt(corners[(k + idxOnTile) % corners.length]) === seat) {
            bestV = corners[(k + idxOnTile) % corners.length];
            break;
          }
        }
        if (bestV >= 0 && this.layout.vertexXZ[bestV]) {
          const [vx, vz] = this.layout.vertexXZ[bestV];
          toX = vx + 0.26;
          toZ = vz - 0.18;
        }
      }

      if (this.active.length >= RESOURCE_BURST_CAP * 5) {
        this.active.shift();
      }
      this.active.push({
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
    return this.active.length > 0;
  }

  reset(): void {
    this.active = [];
  }

  /** Parabolic harvest arcs; returns true while any bundle is waiting or flying. */
  update(now: number): boolean {
    const { m, qSub, euler, s, p, color } = this.scratch;
    if (this.active.length) {
      const counts = [0, 0, 0, 0, 0];
      const kept: ResourceBurstInstance[] = [];
      for (const rb of this.active) {
        const age = now - rb.startMs;
        if (age < 0) {
          kept.push(rb);
          continue;
        }
        if (age >= RESOURCE_BURST_MS) continue;
        kept.push(rb);

        const batch = this.bundles[rb.resource];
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
        setBatchAt(batch, counts[rb.resource]++, m.compose(p, qSub, s), color);
      }
      this.active = kept;
      for (let r = 0; r < 5; r++) {
        commitBatch(this.bundles[r], counts[r]);
      }
    } else {
      for (let r = 0; r < 5; r++) {
        if (this.bundles[r]?.static?.count) {
          commitBatch(this.bundles[r], 0);
        }
      }
    }
    return this.active.length > 0;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
