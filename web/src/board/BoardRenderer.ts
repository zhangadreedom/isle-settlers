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
import type { Topology } from '../engine';
import { isColorblindMode, onColorblindChange, setColorblindMode } from './a11y';
import { ArchipelagoSceneRig } from './archipelago-scene';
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
import { BoardLayout } from './board-layout';
import { buildCoastalShorelineGeometries } from './coastline';
import { ACCENT, ECO_ACTIVE_WINDOW_MS, FOG_TERRAIN, MAX_SPOTS, SEA_TERRAIN, TOP, WATER } from './constants';
import { DiceRig } from './dice';
import { BoardMaterials, commit, instanced } from './instancing';
import { loadPieceModels, loadTileModels, type PieceModelSet } from './models';
import { SKY, THEME_CONFIGS } from './palette';
import { edgeMarkerGeometry, tileMarkerGeometry, vertexMarkerGeometry } from './piece-geometry';
import { BoardPieces } from './pieces';
import { Raiders } from './raiders';
import { ResourceBursts } from './resource-bursts';
import { Smoke } from './smoke';
import { TabletopPropsRig, type TabletopState } from './tabletop-props';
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
/** Pick radius (world units) per target kind. */
const PICK_RADIUS: Record<PickKind, number> = { vertex: 0.38, edge: 0.32, tile: 0.9 };
const TILE_HOVER_RADIUS = 0.98;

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
  private readonly glbPiecesGroup = new THREE.Group();
  private readonly smoke: Smoke;
  private readonly pieces: BoardPieces;
  private readonly dice: DiceRig;
  private readonly raiders: Raiders;
  private readonly bursts: ResourceBursts;
  private readonly tabletopProps = new TabletopPropsRig();
  private readonly archipelagoScene = new ArchipelagoSceneRig();
  private ecoWakeUntil = 0;
  private readonly markers: Record<PickKind, THREE.InstancedMesh>;
  private readonly workshopOverlays: THREE.InstancedMesh;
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
  private readonly layout = new BoardLayout();
  private readonly materials = new BoardMaterials();
  private readonly tiles = new BoardTiles(this.layout, this.materials);
  private readonly raycaster = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TOP);
  private readonly seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02);
  private readonly pointerNdc = new THREE.Vector2();
  private readonly hitPoint = new THREE.Vector3();
  private renderQueued = false;
  private readonly sceneDisposables: { dispose(): void }[] = [];

  // Pieces keyed by spot so new ones can be animated.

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
      this.tiles.group,
      this.glbPiecesGroup,
    );

    this.smoke = new Smoke(this.materials);
    this.dice = new DiceRig(this.layout, this.materials);
    this.bursts = new ResourceBursts(this.glbPiecesGroup, this.layout, this.materials);
    this.glbPiecesGroup.add(this.smoke.mesh, this.dice.root);

    this.applyTheme(readSavedTheme());

    this.pieces = new BoardPieces(this.scene, this.glbPiecesGroup, this.layout, this.materials, this.smoke, this._colorblind);
    this.unsubColorblind = onColorblindChange((on) => this.applyColorblind(on));

    const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false });
    this.markers = {
      vertex: instanced(vertexMarkerGeometry, markerMaterial, MAX_SPOTS, true),
      edge: instanced(edgeMarkerGeometry, markerMaterial, MAX_SPOTS, true),
      tile: instanced(tileMarkerGeometry, markerMaterial, MAX_SPOTS, true),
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
    this.workshopOverlays = instanced(tileMarkerGeometry, workshopOverlayMaterial, MAX_SPOTS, true);
    this.workshopOverlays.castShadow = this.workshopOverlays.receiveShadow = false;
    this.workshopOverlays.renderOrder = 11;
    this.scene.add(this.workshopOverlays);

    this.raiders = new Raiders(this.scene, this.glbPiecesGroup, this.layout, this.materials);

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
      markerMaterial,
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

  private isTabletopBackdrop(): boolean {
    return this._backdrop === 'walnut' || this._backdrop === 'chart';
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
    this.dice.park(this.isTabletopBackdrop());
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
    this.materials.applyTheme(theme);
    this.rebuildInnerLagoon();
    this.updateFogBounds();
  }

  private rebuildInnerLagoon(): void {
    if (!this.layout.unionMoatCells.length) return;
    const terrain = this.layout.data?.terrain;
    const landCenters: [number, number][] = [];
    for (let t = 0; t < this.layout.tileXZ.length; t++) {
      const code = terrain ? terrain[t] : 0;
      if (code !== undefined && code >= 0 && code !== SEA_TERRAIN && code !== FOG_TERRAIN) {
        landCenters.push(this.layout.tileXZ[t]);
      }
    }
    const atm = BACKDROP_ATMOSPHERES[this._backdrop][this._theme];
    this.innerLagoon.geometry.dispose();
    this.innerLagoon.geometry = buildInnerLagoonGeometry(this.layout.unionMoatCells, landCenters, atm);
  }

  private syncRaidChannelVisibility(): void {
    const showChannel = this.raiders.raidSteps !== null && this.isTabletopBackdrop() && Boolean(this.layout.topology);
    this.raidChannelHolder.visible = showChannel;
    this.tabletopProps.layoutAroundBoard(this.layout.moatMaxX, this.layout.moatMaxZ, showChannel);
    const steps = this.raiders.raidSteps;
    if (!showChannel || steps === null) return;
    const key = `${this.layout.tileXZ.length}:${steps}`;
    if (this.raidChannelKey === key) return;
    this.raidChannelKey = key;
    this.raidChannelHolder.clear();
    for (const d of this.raidChannelDisposables) d.dispose();
    this.raidChannelDisposables = [];
    const waypoints = Array.from({ length: steps }, (_, i) => this.layout.barbarianWaypoint(i, steps));
    const built = buildBarbarianRaidChannel(
      waypoints,
      this.innerLagoonMat,
      this.raidRimBrassMat,
      this.raidRimSlateMat,
    );
    this.raidChannelHolder.add(built.group);
    this.raidChannelDisposables = built.disposables;
  }

  private applyPieceModels(models: PieceModelSet): void {
    this.pieces.applyModels(models);
    this.bursts.applyModels(models);
    this.dice.applyModels(models);
    this.raiders.applyModels(models);
    this.wakeEco();
    this.dice.park(this.isTabletopBackdrop());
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
    this.layout.setTopology(topology);
    const { moatMaxX, moatMaxZ } = this.layout;
    this.raidChannelKey = '';
    const astrolabeSpan = Math.max(moatMaxX, moatMaxZ) * 3.15 + 3.6;
    this.astrolabeBrassMesh.scale.set(astrolabeSpan, 1, astrolabeSpan);
    this.astrolabePortolanMesh.scale.set(astrolabeSpan, 1, astrolabeSpan);
    this.tabletopProps.layoutAroundBoard(moatMaxX, moatMaxZ, this.raiders.raidSteps !== null && this.isTabletopBackdrop());
    this.archipelagoScene.layoutAroundBoard(moatMaxX, moatMaxZ);
    this.dice.park(this.isTabletopBackdrop());
    const r = this.layout.radius + 4.4;
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.resize();
  }

  /**
   * Builds true concave-bay-hugging golden sand beaches & turquoise coral-reef
   * shallows directly from Land-Sea boundary loops, plus seaward edge normals.
   */
  private setLand(topology: Topology, terrain: number[]) {
    this.beach.geometry.dispose();
    this.shallows.geometry.dispose();
    const coastal = buildCoastalShorelineGeometries(topology, this.layout.vertexXZ, terrain);
    this.beach.geometry = coastal.beach;
    this.shallows.geometry = coastal.shallows;
    this.layout.setTerrain(terrain);
    this.rebuildInnerLagoon();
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
    this.raidChannelHolder.visible = false;
    this.bursts.reset();
    this.dice.reset();
    if (this.hoveredTile !== -1) {
      this.hoveredTile = -1;
      this.onHoverTile?.(null);
    }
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
    this.setLand(this.layout.topology!, shown.terrain);
    this.tiles.rebuild(shown, this._colorblind);
    this.updateWorkshopOverlays();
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
    this.syncRaidChannelVisibility();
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
      kind === 'tile' ? this.layout.tileXZ[id] : kind === 'vertex' ? this.layout.vertexXZ[id] : [this.layout.edgeXZ[id].x, this.layout.edgeXZ[id].z];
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
    this.tiles.dispose();
    for (const d of this.sceneDisposables) d.dispose();
    this.smoke.dispose();
    this.pieces.dispose();
    this.raiders.dispose();
    this.dice.dispose();
    this.bursts.dispose();
    this.materials.dispose();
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
      const [x, z] = h.kind === 'tile' ? this.layout.tileXZ[id] : h.kind === 'vertex' ? this.layout.vertexXZ[id] : [this.layout.edgeXZ[id].x, this.layout.edgeXZ[id].z];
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
    const frame: Frame = { now, ecoActive, ecoMotion: this._ecoMotion };
    let animating = ecoActive;

    // The glow flares while tiles produce.
    const flare = this.tiles.motion.flare(now);
    if (flare !== null) animating = true;
    this.materials.breathe(now, this._theme, ecoActive, flare ?? 0);
    this.tiles.motion.update(frame, this.raiders.pirateAt);
    this.smoke.begin();
    for (const ts of this.tiles.motion.smokeSpots) {
      this.smoke.emit(frame, ts.x, ts.y, ts.z, 1, ts.seed, 1.15);
    }
    animating = this.pieces.update(frame, this._colorblind) || animating;
    this.smoke.end();
    animating = this.raiders.update(now, ecoActive, this._theme) || animating;

    if (ecoActive) {
      this.tabletopProps.updateEco(now);
      this.archipelagoScene.updateEco(now);
    }

    animating = this.dice.update(now, ecoActive, this.isTabletopBackdrop()) || animating;
    animating = this.bursts.update(now) || animating;

    return animating;
  }

  private updateWorkshopOverlays() {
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
    this.updateFogBounds();
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }
}
