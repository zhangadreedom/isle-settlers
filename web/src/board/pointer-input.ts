// Mouse and touch on the board: picking highlighted spots, hovering tiles, painting in the
// map workshop, and the markers and rings that show it. Picking intersects the pointer ray
// with the board plane and snaps to the nearest spot; no mesh raycasting.

import * as THREE from 'three/webgpu';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { BoardLayout } from './board-layout';
import { ACCENT, FOG_TERRAIN, MAX_SPOTS, SEA_TERRAIN, TOP, WATER } from './constants';
import { commit, instanced, type Disposable } from './instancing';
import { edgeMarkerGeometry, tileMarkerGeometry, vertexMarkerGeometry } from './piece-geometry';
import type { BoardTiles } from './tiles';
import type { Highlights, PickKind, TileHover, WorkshopInteractiveState } from './types';

/** Pick radius (world units) per target kind. */
const PICK_RADIUS: Record<PickKind, number> = { vertex: 0.38, edge: 0.32, tile: 0.9 };
const TILE_HOVER_RADIUS = 0.98;

/** Callbacks set by the owner of the board; read at every event, so they can change at any time. */
export interface PickHandlers {
  onPick?: (kind: PickKind, id: number) => void;
  onPickHarbor?: (slot: number) => void;
  onWorkshopPaintTile?: (tile: number, isDrag: boolean) => void;
  onHoverTile?: (hover: TileHover | null) => void;
}

export class PointerInput {
  private readonly markers: Record<PickKind, THREE.InstancedMesh>;
  private readonly workshopOverlays: THREE.InstancedMesh;
  private readonly raycaster = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TOP);
  private readonly seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02);
  private readonly pointerNdc = new THREE.Vector2();
  private readonly hitPoint = new THREE.Vector3();
  private highlights: Highlights | null = null;
  private workshopState: WorkshopInteractiveState | null = null;
  private workshopPainting = false;
  private lastWorkshopTile = -1;
  private hovered = -1;
  private hoveredTile = -1;
  private hoveredHarbor = -1;
  private dragging = false;
  private pointerDown: { x: number; y: number; t: number } | null = null;
  private readonly disposables: Disposable[] = [];

  constructor(
    // Bound to the container (not the canvas) so a renderer swap keeps input working.
    private readonly container: HTMLElement,
    scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly controls: OrbitControls,
    private readonly layout: BoardLayout,
    private readonly tiles: BoardTiles,
    private readonly handlers: PickHandlers,
    private readonly requestRender: () => void,
    private readonly wakeEco: (durationMs: number) => void,
  ) {
    const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false });
    this.markers = {
      vertex: instanced(vertexMarkerGeometry, markerMaterial, MAX_SPOTS, true),
      edge: instanced(edgeMarkerGeometry, markerMaterial, MAX_SPOTS, true),
      tile: instanced(tileMarkerGeometry, markerMaterial, MAX_SPOTS, true),
    };
    for (const m of Object.values(this.markers)) {
      m.castShadow = m.receiveShadow = false;
      m.renderOrder = 10;
      scene.add(m);
    }
    const workshopOverlayMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.workshopOverlays = instanced(tileMarkerGeometry, workshopOverlayMaterial, MAX_SPOTS, true);
    this.workshopOverlays.castShadow = this.workshopOverlays.receiveShadow = false;
    this.workshopOverlays.renderOrder = 11;
    scene.add(this.workshopOverlays);

    this.disposables.push(
      workshopOverlayMaterial,
      this.workshopOverlays,
      markerMaterial,
      ...Object.values(this.markers),
    );

    container.addEventListener('pointermove', this.onPointerMove);
    container.addEventListener('pointerdown', this.onPointerDown);
    container.addEventListener('pointerup', this.onPointerUp);
    container.addEventListener('pointerleave', this.onPointerLeave);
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

  /** Shows clickable markers on the given spots (or clears them). */
  setHighlights(h: Highlights | null) {
    this.highlights = h && h.ids.length ? h : null;
    this.hovered = -1;
    this.container.style.cursor = '';
    this.updateMarkers();
    this.requestRender();
  }

  /** Forgets the hovered tile, for a new board. */
  clearHover(): void {
    if (this.hoveredTile !== -1) {
      this.hoveredTile = -1;
      this.handlers.onHoverTile?.(null);
    }
  }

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
    for (let t = 0; t < this.layout.tileXZ.length; t++) {
      const [x, z] = this.layout.tileXZ[t];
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
      const [x, z] = this.layout.spotXZ(h.kind, id);
      const d = Math.hypot(hit.x - x, hit.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = id;
      }
    }
    return best;
  }

  private harborAt(ev: PointerEvent): number {
    if (!this.layout.harborDockXZ.length) return -1;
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
    const sculpted = this.tiles.hasSculptedHarbors;

    for (let slot = 0; slot < this.layout.harborDockXZ.length; slot++) {
      const dock = this.layout.harborDockXZ[slot];
      if (!dock) continue;
      const [dx, dz] = dock;
      const [ox, oz] = this.layout.harborOut[slot] ?? [0, 0];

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
        this.handlers.onWorkshopPaintTile?.(tile, true);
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
        this.handlers.onHoverTile?.(null);
        if (this.workshopState?.enabled) {
          this.updateWorkshopOverlays();
          this.requestRender();
        }
      }
      return;
    }

    const ws = this.workshopState;
    if (ws?.enabled) {
      const hSlot = this.handlers.onPickHarbor ? this.harborAt(ev) : -1;
      const hit = hSlot < 0 ? this.intersectBoard(ev) : null;
      const tile = hSlot < 0 ? this.tileAt(hit) : -1;
      const prevTile = this.hoveredTile;
      this.hoveredHarbor = hSlot;
      this.hoveredTile = tile;
      this.container.style.cursor = hSlot >= 0 || tile >= 0 ? 'pointer' : '';
      if (this.handlers.onHoverTile) {
        if (tile >= 0) this.handlers.onHoverTile({ tile, clientX: ev.clientX, clientY: ev.clientY });
        else if (prevTile !== -1) this.handlers.onHoverTile(null);
      }
      if (tile !== prevTile) {
        this.updateWorkshopOverlays();
        this.requestRender();
      }
      return;
    }

    const hit = this.highlights || this.handlers.onHoverTile ? this.intersectBoard(ev) : null;
    if (this.handlers.onHoverTile) {
      const tile = this.tileAt(hit);
      if (tile >= 0) {
        this.hoveredTile = tile;
        this.handlers.onHoverTile({ tile, clientX: ev.clientX, clientY: ev.clientY });
      } else if (this.hoveredTile !== -1) {
        this.hoveredTile = -1;
        this.handlers.onHoverTile(null);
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
      const hSlot = this.handlers.onPickHarbor ? this.harborAt(ev) : -1;
      if (hSlot < 0 && this.workshopState.paintDrag) {
        const tile = this.tileAt(this.intersectBoard(ev));
        if (tile >= 0) {
          this.workshopPainting = true;
          this.lastWorkshopTile = tile;
          this.controls.enabled = false;
          this.handlers.onWorkshopPaintTile?.(tile, false);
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
      const hSlot = this.handlers.onPickHarbor ? this.harborAt(ev) : -1;
      if (hSlot >= 0) {
        this.handlers.onPickHarbor?.(hSlot);
        return;
      }
      const tile = this.tileAt(this.intersectBoard(ev));
      if (tile >= 0) this.handlers.onWorkshopPaintTile?.(tile, false);
      return;
    }

    if (!down || !this.highlights) return;
    // A drag rotates the camera; only short, still presses count as clicks.
    if (Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 8 || performance.now() - down.t > 600) return;
    const id = this.spotAt(this.intersectBoard(ev));
    if (id >= 0) this.handlers.onPick?.(this.highlights.kind, id);
  };

  private onPointerLeave = () => {
    this.dragging = false;
    this.workshopPainting = false;
    this.lastWorkshopTile = -1;
    this.hoveredHarbor = -1;
    if (!this.controls.enabled) this.controls.enabled = true;
    if (this.hoveredTile !== -1) {
      this.hoveredTile = -1;
      this.handlers.onHoverTile?.(null);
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

  updateWorkshopOverlays() {
    const ws = this.workshopState;
    if (!ws || !ws.enabled || !this.layout.tileXZ.length) {
      if (this.workshopOverlays.count > 0) commit(this.workshopOverlays, 0);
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
      if (tile < 0 || tile >= this.layout.tileXZ.length || count >= MAX_SPOTS || drawn.has(tile)) return;
      drawn.add(tile);
      const [tx, tz] = this.layout.tileXZ[tile];
      const terrainCode = this.layout.data?.terrain[tile];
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
      const dock = this.layout.harborDockXZ[this.hoveredHarbor];
      if (dock) {
        s.set(0.56, 1, 0.56);
        this.workshopOverlays.setMatrixAt(count, m.compose(p.set(dock[0], WATER + 0.032, dock[1]), q, s));
        this.workshopOverlays.setColorAt(count, color.setHex(0x67e8f9));
        count++;
      }
    }

    commit(this.workshopOverlays, count);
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
        const [x, z] = this.layout.vertexXZ[id];
        p.set(x, TOP + 0.03, z);
        q.identity();
      } else if (h.kind === 'edge') {
        const { x, z, angle } = this.layout.edgeXZ[id];
        p.set(x, TOP + 0.03, z);
        q.setFromAxisAngle(up, angle);
      } else {
        const [x, z] = this.layout.tileXZ[id];
        p.set(x, TOP + 0.02, z);
        q.identity();
      }
      s.set(k, 1, k);
      mesh.setMatrixAt(i, m.compose(p, q, s));
      mesh.setColorAt(i, color.setHex(hover ? ACCENT : 0xffffff));
    });
    commit(mesh, h.ids.length);
  }

  dispose(): void {
    this.container.removeEventListener('pointermove', this.onPointerMove);
    this.container.removeEventListener('pointerdown', this.onPointerDown);
    this.container.removeEventListener('pointerup', this.onPointerUp);
    this.container.removeEventListener('pointerleave', this.onPointerLeave);
    for (const d of this.disposables) d.dispose();
  }
}
