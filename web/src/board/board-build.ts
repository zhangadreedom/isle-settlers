// What the functions that build the board share.

import * as THREE from 'three/webgpu';
import type { BoardLayout } from './board-layout';
import type { BadgeTextures } from './board-textures';
import type { BoardMaterials, Disposable } from './instancing';
import type { TileModelSet } from './models';
import type { TileMotion } from './tile-motion';

interface DampedBoardSprite {
  sprite: THREE.Sprite;
  baseW: number;
  baseH: number;
}

/** Signs floating over the board (harbors, fishing grounds, mission sites). */
export class BoardSigns {
  private signs: DampedBoardSprite[] = [];

  add(sprite: THREE.Sprite, baseW: number, baseH: number) {
    sprite.scale.set(baseW, baseH, 1);
    this.signs.push({ sprite, baseW, baseH });
  }

  clear(): void {
    this.signs = [];
  }

  sync(camera: THREE.Camera, fitDistance: number) {
    if (!this.signs.length) return;
    const refDist = Math.max(8, fitDistance || 14);
    const camPos = camera.position;
    for (const item of this.signs) {
      const d = item.sprite.position.distanceTo(camPos);
      // Dampen raw 1/d perspective blowup so foreground harbor/mission signs stay compact
      // and shrink out of the way during close-up macro piece inspection.
      const k = THREE.MathUtils.clamp(Math.pow(d / refDist, 0.72), 0.28, 1.12);
      item.sprite.scale.set(item.baseW * k, item.baseH * k, 1);
    }
  }
}

export interface BoardBuild {
  layout: BoardLayout;
  materials: BoardMaterials;
  /** Sculpted tiles; null until they load and in the offline build. */
  models: TileModelSet | null;
  /** Receives everything that is built; emptied before the next build. */
  group: THREE.Group;
  /** Freed before the next build. */
  disposables: Disposable[];
  motion: TileMotion;
  signs: BoardSigns;
  textures: BadgeTextures;
  /** Adds terrain tags to the number tokens. */
  colorblind: boolean;
}
