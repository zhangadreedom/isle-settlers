// The world around the board: lights, sky, fog, the table or sea it stands on, the lagoon,
// beaches and shallows, and the channel the barbarians sail in.

import * as THREE from 'three/webgpu';
import type { Topology } from '../engine';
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
  updateSkyDomeColors,
  type BoardBackdrop,
} from './backdrop';
import type { BoardLayout } from './board-layout';
import { buildCoastalShorelineGeometries } from './coastline';
import { FOG_TERRAIN, SEA_TERRAIN } from './constants';
import type { Disposable } from './instancing';
import { SKY, THEME_CONFIGS } from './palette';
import { TabletopPropsRig } from './tabletop-props';
import type { BoardTheme } from './types';

export class Environment {
  theme: BoardTheme = 'day';
  backdrop: BoardBackdrop = readSavedBackdrop();
  private readonly bgColor = new THREE.Color(SKY);
  private readonly fogObj = new THREE.Fog(SKY, 22, 60);
  readonly tabletopProps = new TabletopPropsRig();
  private readonly archipelagoScene = new ArchipelagoSceneRig();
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
  private raidChannelDisposables: Disposable[] = [];
  private raidChannelKey = '';
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly disposables: Disposable[] = [];

  constructor(
    scene: THREE.Scene,
    private readonly layout: BoardLayout,
  ) {
    scene.background = this.bgColor;
    scene.fog = this.fogObj;

    this.hemiLight = new THREE.HemisphereLight(0xdff3ff, 0x2d4a3a, 1.3);
    scene.add(this.hemiLight);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(-6, 12, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 30 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.016;
    scene.add(sun);
    this.sun = sun;

    const rim = new THREE.DirectionalLight(0x5b8cff, 0);
    rim.position.set(7, 6, -6);
    rim.castShadow = false;
    scene.add(rim);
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
    scene.add(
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
    );

    this.disposables.push(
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
    );
  }

  /** The board stands on a table (`walnut` / `chart`), not in the open sea. */
  get isTabletop(): boolean {
    return this.backdrop === 'walnut' || this.backdrop === 'chart';
  }

  applyTheme(theme: BoardTheme): void {
    this.theme = theme;
    const cfg = THEME_CONFIGS[theme];
    const atm = BACKDROP_ATMOSPHERES[this.backdrop][theme];
    this.bgColor.setHex(atm.skyZenith);
    this.fogObj.color.setHex(atm.fogColor);
    updateSkyDomeColors(this.skyDome.geometry, atm);

    this.outerDeckWalnut.visible = this.backdrop === 'walnut';
    this.outerDeckChart.visible = this.backdrop === 'chart';
    this.outerDeckHorizon.visible = this.backdrop === 'horizon' || this.backdrop === 'archipelago';
    this.tabletopProps.applyTheme(theme, this.isTabletop);
    this.archipelagoScene.applyTheme(theme, this.backdrop === 'archipelago');
    this.walnutDeckMat.color.setHex(atm.deckTint);
    this.chartDeckMat.color.setHex(atm.deckTint);
    this.horizonDeckMat.color.setHex(atm.deckTint);

    this.astrolabeBrassMesh.visible = this.backdrop === 'walnut';
    this.astrolabePortolanMesh.visible = this.backdrop === 'chart';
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
    this.rebuildInnerLagoon();
  }

  /** Moves the fog with the camera distance that frames the island. */
  updateFog(fitDistance: number): void {
    const cfg = THEME_CONFIGS[this.theme];
    const dist = fitDistance || 14;
    this.fogObj.near = Math.max(cfg.fogMinNear, dist * cfg.fogNearFactor);
    this.fogObj.far = Math.max(cfg.fogMinFar, dist * cfg.fogFarFactor);
  }

  /** Fits decks, props and shadows around a new island. */
  layoutAroundBoard(raidOn: boolean): void {
    const { moatMaxX, moatMaxZ } = this.layout;
    this.raidChannelKey = '';
    const astrolabeSpan = Math.max(moatMaxX, moatMaxZ) * 3.15 + 3.6;
    this.astrolabeBrassMesh.scale.set(astrolabeSpan, 1, astrolabeSpan);
    this.astrolabePortolanMesh.scale.set(astrolabeSpan, 1, astrolabeSpan);
    this.tabletopProps.layoutAroundBoard(moatMaxX, moatMaxZ, raidOn && this.isTabletop);
    this.archipelagoScene.layoutAroundBoard(moatMaxX, moatMaxZ);
    const r = this.layout.radius + 4.4;
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  /**
   * Builds true concave-bay-hugging golden sand beaches & turquoise coral-reef
   * shallows directly from Land-Sea boundary loops.
   */
  setCoast(topology: Topology, terrain: number[]): void {
    this.beach.geometry.dispose();
    this.shallows.geometry.dispose();
    const coastal = buildCoastalShorelineGeometries(topology, this.layout.vertexXZ, terrain);
    this.beach.geometry = coastal.beach;
    this.shallows.geometry = coastal.shallows;
    this.rebuildInnerLagoon();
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
    const atm = BACKDROP_ATMOSPHERES[this.backdrop][this.theme];
    this.innerLagoon.geometry.dispose();
    this.innerLagoon.geometry = buildInnerLagoonGeometry(this.layout.unionMoatCells, landCenters, atm);
  }

  /** Shows the barbarians' approach on the table; `raidSteps` is null when they are not in play. */
  syncRaidChannel(raidSteps: number | null): void {
    const showChannel = raidSteps !== null && this.isTabletop && Boolean(this.layout.topology);
    this.raidChannelHolder.visible = showChannel;
    this.tabletopProps.layoutAroundBoard(this.layout.moatMaxX, this.layout.moatMaxZ, showChannel);
    if (!showChannel) return;
    const key = `${this.layout.tileXZ.length}:${raidSteps}`;
    if (this.raidChannelKey === key) return;
    this.raidChannelKey = key;
    this.raidChannelHolder.clear();
    for (const d of this.raidChannelDisposables) d.dispose();
    this.raidChannelDisposables = [];
    const waypoints = Array.from({ length: raidSteps }, (_, i) => this.layout.barbarianWaypoint(i, raidSteps));
    const built = buildBarbarianRaidChannel(
      waypoints,
      this.innerLagoonMat,
      this.raidRimBrassMat,
      this.raidRimSlateMat,
    );
    this.raidChannelHolder.add(built.group);
    this.raidChannelDisposables = built.disposables;
  }

  hideRaidChannel(): void {
    this.raidChannelHolder.visible = false;
  }

  updateEco(now: number): void {
    this.tabletopProps.updateEco(now);
    this.archipelagoScene.updateEco(now);
  }

  dispose(): void {
    this.tabletopProps.dispose();
    this.archipelagoScene.dispose();
    this.beach.geometry.dispose();
    this.shallows.geometry.dispose();
    this.innerLagoon.geometry.dispose();
    for (const d of this.raidChannelDisposables) d.dispose();
    this.raidChannelDisposables = [];
    for (const d of this.disposables) d.dispose();
  }
}
