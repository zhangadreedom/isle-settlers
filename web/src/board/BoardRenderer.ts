// Three.js board renderer: the public face of the 3D board. It owns the camera, the render
// loop and the WebGPU/WebGL2 backends, and hands everything else to the modules next to it:
//
//   types.ts            data the UI passes in
//   constants.ts        dimensions, terrain codes, timings, easing
//   board-layout.ts     where every tile, corner, edge and harbor is
//   coastline.ts        outlines of the beaches and the moat frame
//   instancing.ts       instanced meshes and the materials of the sculpted models
//   piece-geometry.ts   built-in shapes, before (or without) the sculpted models
//   board-textures.ts   number tokens, badges and emblems drawn on canvases
//   environment.ts      lights, sky, table or sea, lagoon, beaches
//   tiles.ts            land, sea and fog tiles; calls the builders below
//   board-build.ts      what those builders share
//   board-fixtures.ts   frame, number tokens, harbors
//   mission-sites.ts    scenery of the scenarios
//   tile-motion.ts      windmills, flags, sheep, buoys, fish
//   pieces.ts           roads, ships, buildings, knights
//   smoke.ts            chimney smoke
//   raiders.ts          robber, pirate, barbarians
//   dice.ts             3D dice and their tray
//   resource-bursts.ts  resources flying to their owners
//   pointer-input.ts    picking, hovering, map workshop painting
//
// * WebGPURenderer, falling back to WebGL2 automatically (and rebuilding on
//   WebGL2 if a WebGPU device is lost).
// * Render on demand: frames are drawn only while the camera moves, an
//   animation runs or the state changes; an idle board costs no GPU time.
// * Objects are created in a fixed order: three.js breaks depth ties by creation
//   order, so reordering the modules in the constructor can change the picture.

import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Topology } from '../engine';
import { isColorblindMode, onColorblindChange, setColorblindMode } from './a11y';
import { saveBackdrop, type BoardBackdrop } from './backdrop';
import { BoardLayout } from './board-layout';
import { ECO_ACTIVE_WINDOW_MS, TOP } from './constants';
import { DiceRig } from './dice';
import { Environment } from './environment';
import { BoardMaterials } from './instancing';
import { loadPieceModels, loadTileModels, type PieceModelSet } from './models';
import { BoardPieces } from './pieces';
import { PointerInput } from './pointer-input';
import { Raiders } from './raiders';
import { ResourceBursts } from './resource-bursts';
import { Smoke } from './smoke';
import type { TabletopState } from './tabletop-props';
import { BoardTiles } from './tiles';
import type {
  BoardData,
  BoardTheme,
  Frame,
  Highlights,
  Insets,
  PickKind,
  PieceData,
  TileHover,
  WorkshopInteractiveState,
} from './types';

export type { BoardBackdrop, TabletopState };
export type {
  BoardData,
  BoardTheme,
  Highlights,
  Insets,
  KnightData,
  PickKind,
  PieceData,
  TileHover,
  WorkshopInteractiveState,
} from './types';

const THEME_STORAGE_KEY = 'isle.theme';
const MOTION_STORAGE_KEY = 'isle.motion';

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

type Backend = 'WebGPU' | 'WebGL2';

/** Minimal slice of the WebGPU device API we rely on (no @webgpu/types needed). */
interface DeviceLike {
  lost: Promise<{ reason: string; message: string }>;
}

const CAMERA_DIR = new THREE.Vector3(0, 10.5, 8.5).normalize();

function createRenderer(forceWebGL: boolean) {
  return new THREE.WebGPURenderer({ antialias: true, forceWebGL });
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
  private _ecoMotion = readSavedMotion();
  private _colorblind = isColorblindMode();
  private readonly unsubColorblind: () => void;
  private disposed = false;
  private recovering = false;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.06, 190);
  private readonly controls: OrbitControls;
  private readonly layout = new BoardLayout();
  private readonly materials = new BoardMaterials();
  private readonly environment: Environment;
  private readonly tiles = new BoardTiles(this.layout, this.materials);
  /** Holds the sculpted pieces, the smoke and the dice. */
  private readonly piecesGroup = new THREE.Group();
  private readonly smoke: Smoke;
  private readonly dice: DiceRig;
  private readonly bursts: ResourceBursts;
  private readonly pieces: BoardPieces;
  private readonly pointer: PointerInput;
  private readonly raiders: Raiders;
  private readonly resizeObserver: ResizeObserver;
  private renderQueued = false;
  private ecoWakeUntil = 0;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  /** Camera distance that frames the island; user zoom is kept relative to it. */
  private fitDistance = 0;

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

    this.environment = new Environment(this.scene, this.layout);
    this.scene.add(this.tiles.group, this.piecesGroup);

    this.smoke = new Smoke(this.materials);
    this.dice = new DiceRig(this.layout, this.materials);
    this.bursts = new ResourceBursts(this.piecesGroup, this.layout, this.materials);
    this.piecesGroup.add(this.smoke.mesh, this.dice.root);

    this.applyTheme(readSavedTheme());

    this.pieces = new BoardPieces(this.scene, this.piecesGroup, this.layout, this.materials, this.smoke, this._colorblind);
    this.unsubColorblind = onColorblindChange((on) => this.applyColorblind(on));

    this.pointer = new PointerInput(
      container,
      this.scene,
      this.camera,
      this.controls,
      this.layout,
      this.tiles,
      this,
      () => this.requestRender(),
      (ms) => this.wakeEco(ms),
    );
    this.raiders = new Raiders(this.scene, this.piecesGroup, this.layout, this.materials);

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
      this.tiles.models = models;
      if (this.layout.data && this.layout.topology) {
        this.updateBoard(this.layout.data);
      }
      this.wakeEco();
      this.requestRender();
    });
  }

  get backend(): Backend {
    return this._backend;
  }

  get theme(): BoardTheme {
    return this.environment.theme;
  }

  get backdrop(): BoardBackdrop {
    return this.environment.backdrop;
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
    if (this.environment.backdrop === backdrop) return;
    this.environment.backdrop = backdrop;
    saveBackdrop(backdrop);
    this.applyTheme(this.environment.theme);
    this.environment.syncRaidChannel(this.raiders.raidSteps);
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
    this.tiles.motion.boost(tiles, performance.now());
    this.wakeEco();
    this.requestRender();
  }

  /** Launches sculpted 3D miniature resource bundles (`Res_Brick..Res_Ore`) arcing from producing hexes toward the winning player's settlements. */
  spawnResourceBursts(items: readonly { tile: number; seat: number; resource: number }[]): void {
    if (!items.length || !this._ecoMotion) return;
    if (!this.bursts.launch(items, (v) => this.pieces.ownerAt(v))) return;
    this.wakeEco();
    this.requestRender();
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
    this.pointer.setWorkshopState(state);
  }

  /** Updates 3D bank resource/dev card stack heights & Longest Road / Largest Army plaques. */
  setTabletopState(state: TabletopState | null): void {
    this.environment.tabletopProps.setState(state);
    this.requestRender();
  }

  /** Projects a 3D bank resource slot (`0..4`, or `5` for dev deck) into container CSS pixels. */
  projectBankSlot(slotIndex: number): { x: number; y: number } | null {
    if (!this.environment.isTabletop) return null;
    const world = this.environment.tabletopProps.bankSlotWorldPosition(slotIndex);
    const v = world.project(this.camera);
    return {
      x: ((v.x + 1) / 2) * this.container.clientWidth,
      y: ((1 - v.y) / 2) * this.container.clientHeight,
    };
  }

  /** Tosses sculpted 3D Ivory & Crimson pip dice (plus Citadels' Event Die) onto the octagonal walnut & crimson-leather `Ritual_DiceTray`. */
  roll3DDice(d1: number, d2: number, opts?: { citadels?: boolean; barbarianEvent?: boolean }): void {
    this.dice.roll(d1, d2, opts);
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
    if (this.layout.data && this.layout.topology) {
      this.updateBoard(this.layout.data);
    }
    this.updatePieces(performance.now());
    this.requestRender();
  }

  private applyTheme(theme: BoardTheme): void {
    this.environment.applyTheme(theme);
    this.materials.applyTheme(theme);
    this.dice.park(this.environment.isTabletop);
    this.environment.updateFog(this.fitDistance);
  }

  private applyPieceModels(models: PieceModelSet): void {
    this.pieces.applyModels(models);
    this.bursts.applyModels(models);
    this.dice.applyModels(models);
    this.raiders.applyModels(models);
    this.wakeEco();
    this.dice.park(this.environment.isTabletop);
    this.updatePieces(performance.now());
    this.requestRender();
  }

  /** Island geometry: spot positions, moat frame boundary, framing and shadow bounds. */
  private setTopology(topology: Topology) {
    this.layout.setTopology(topology);
    this.environment.layoutAroundBoard(this.raiders.raidSteps !== null);
    this.dice.park(this.environment.isTabletop);
    this.resize();
  }

  /** Draw calls in the last frame (for the HUD). */
  get drawCalls() {
    return this.renderer.info.render.drawCalls;
  }

  /** Rebuilds tiles, number tokens, decorations and harbors for a new map. */
  setBoard(data: BoardData, topology: Topology) {
    if (topology !== this.layout.topology) this.setTopology(topology);
    this.controls.target.set(0, 0, 0);
    this.camera.position.copy(CAMERA_DIR).multiplyScalar(this.fitDistance || 14);
    this.controls.update();
    this.pieces.reset();
    this.raiders.reset();
    this.environment.hideRaidChannel();
    this.bursts.reset();
    this.dice.reset();
    this.pointer.clearHover();
    this.updateBoard(data);
  }

  /** Refreshes board tiles, fog, beaches and tokens in place without resetting the camera or pieces. */
  updateBoard(data: BoardData) {
    const copy = <T>(list: T[] | undefined) => (list ? [...list] : undefined);
    const shown: BoardData = {
      terrain: [...data.terrain],
      numbers: [...data.numbers],
      harbors: [...data.harbors],
      islands: [...data.islands],
      fishingGrounds: copy(data.fishingGrounds),
      riverEdges: copy(data.riverEdges),
      pirateLairs: copy(data.pirateLairs),
      deepShoals: copy(data.deepShoals),
      spiceIslands: copy(data.spiceIslands),
    };
    this.layout.data = shown;
    this.layout.setTerrain(shown.terrain);
    this.environment.setCoast(this.layout.topology!, shown.terrain);
    this.tiles.rebuild(shown, this._colorblind);
    this.pointer.updateWorkshopOverlays();
    this.wakeEco();
    this.requestRender();
  }

  /**
   * Updates roads, buildings and the robber. Pieces that were not there
   * before drop in; a moved robber walks over. Pass `animate: false` for the
   * first sync of a game.
   */
  setPieces(data: PieceData, animate = true) {
    const now = animate ? performance.now() : -1e9;
    this.pieces.set(data, now);
    this.raiders.set(data, now, animate);
    this.environment.syncRaidChannel(this.raiders.raidSteps);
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
    this.pointer.setHighlights(h);
  }

  /** Screen position (CSS pixels, relative to the container) of a spot. */
  project(kind: PickKind, id: number): { x: number; y: number } {
    const [x, z] = this.layout.spotXZ(kind, id);
    const v = new THREE.Vector3(x, TOP + 0.1, z).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.container.clientWidth, y: ((1 - v.y) / 2) * this.container.clientHeight };
  }

  requestRender() {
    if (this.renderQueued || this.disposed) return;
    this.renderQueued = true;
    requestAnimationFrame((t) => {
      this.renderQueued = false;
      if (this.disposed) return;
      const animating = this.updatePieces(t);
      this.controls.update(); // emits 'change' while damping, which queues the next frame
      this.tiles.signs.sync(this.camera, this.fitDistance);
      this.renderer.render(this.scene, this.camera);
      if (animating && !this.disposed) this.requestRender();
    });
  }

  dispose() {
    this.disposed = true;
    this.unsubColorblind();
    this.onPick = undefined;
    this.onPickHarbor = undefined;
    this.onWorkshopPaintTile = undefined;
    this.onHoverTile = undefined;
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.tiles.dispose();
    this.pointer.dispose();
    this.environment.dispose();
    this.smoke.dispose();
    this.pieces.dispose();
    this.raiders.dispose();
    this.dice.dispose();
    this.bursts.dispose();
    this.materials.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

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
    if (this.recovering || this.disposed) return;
    this.recovering = true;
    console.warn(`WebGPU device lost (${reason}); switching to WebGL2.`);
    const old = this.renderer;
    const next = createRenderer(true);
    await next.init();
    if (this.disposed) {
      // The board went away while WebGL2 was starting; `dispose` already freed `old`.
      next.dispose();
      return;
    }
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

  /** Poses everything for time `now`; returns true while animating. */
  private updatePieces(now: number): boolean {
    const docVisible = typeof document === 'undefined' || !document.hidden;
    const ecoActive = this._ecoMotion && docVisible && now < this.ecoWakeUntil;
    const frame: Frame = { now, ecoActive, ecoMotion: this._ecoMotion };
    let animating = ecoActive;

    // The glow flares while tiles produce.
    const flare = this.tiles.motion.flare(now);
    if (flare !== null) animating = true;
    this.materials.breathe(now, this.environment.theme, ecoActive, flare ?? 0);
    this.tiles.motion.update(frame, this.raiders.pirateAt);
    this.smoke.begin();
    for (const ts of this.tiles.motion.smokeSpots) {
      this.smoke.emit(frame, ts.x, ts.y, ts.z, 1, ts.seed, 1.15);
    }
    animating = this.pieces.update(frame, this._colorblind) || animating;
    this.smoke.end();
    animating = this.raiders.update(now, ecoActive, this.environment.theme) || animating;

    if (ecoActive) this.environment.updateEco(now);
    animating = this.dice.update(now, ecoActive, this.environment.isTabletop) || animating;
    animating = this.bursts.update(now) || animating;
    return animating;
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
    const distance = Math.max(this.layout.extent.x / (tanH * (safeW / w)), this.layout.extent.z / (tanV * (safeH / h)));
    const shiftX = Math.min(left, w - safeW) + safeW / 2 - w / 2;
    const shiftY = Math.min(top, h - safeH) + safeH / 2 - h / 2;
    this.camera.setViewOffset(w, h, -shiftX, -shiftY, w, h);
    // Keep the user's focus target, viewing angle, and relative zoom across refits.
    const offset = this.camera.position.clone().sub(this.controls.target);
    const current = offset.length();
    const zoom = this.fitDistance > 0 && current > 0 ? current / this.fitDistance : 1;
    const dir = current > 0 && this.fitDistance > 0 ? offset.normalize() : CAMERA_DIR;
    this.fitDistance = distance;
    this.controls.maxTargetRadius = Math.hypot(this.layout.extent.x, this.layout.extent.z) * 0.95;
    this.controls.minDistance = 1.35;
    this.controls.maxDistance = Math.max(distance * 1.65, 18);
    const nextDist = THREE.MathUtils.clamp(distance * zoom, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.copy(this.controls.target).addScaledVector(dir, nextDist);
    this.environment.updateFog(this.fitDistance);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }
}
