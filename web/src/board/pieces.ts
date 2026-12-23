// The players' pieces: roads, bridges, camels, ships, settlements, cities, knights and
// metropolises, with their colored plinths, chimney smoke and colorblind emblems.

import * as THREE from 'three/webgpu';
import { CITY_FLAG, EMPTY } from '../engine';
import type { BoardLayout } from './board-layout';
import { seatEmblemTexture } from './board-textures';
import { DROP_MS, easeOutBack, MAX_SPOTS, TOP, WATER } from './constants';
import {
  commit,
  commitBatch,
  createLayeredBatch,
  instanced,
  Scratch,
  setBatchAt,
  type BoardMaterials,
  type Disposable,
  type LayeredBatch,
} from './instancing';
import type { PieceModelSet } from './models';
import { METROPOLIS_COLORS, PLAYER_COLORS } from './palette';
import {
  bridgeGeometry,
  camelGeometry,
  cityGeometry,
  knightBannerGeometry,
  knightGeometry,
  metropolisGeometry,
  roadGeometry,
  roadPlinthFillGeometry,
  roadPlinthRimGeometry,
  settlementGeometry,
  shipGeometry,
  std,
  vertexPlinthFillGeometry,
  vertexPlinthRimGeometry,
} from './piece-geometry';
import type { Smoke } from './smoke';
import type { Frame, Piece, PieceData } from './types';

export class BoardPieces {
  private glbRoads: LayeredBatch | null = null;
  private glbBridges: LayeredBatch | null = null;
  private glbBridgeFlags: LayeredBatch | null = null;
  private glbCamels: LayeredBatch | null = null;
  private glbSettlements: LayeredBatch | null = null;
  private glbCities: LayeredBatch | null = null;
  private glbCityFlags: LayeredBatch | null = null;
  private glbMetropolises: LayeredBatch | null = null;
  private glbMetroCrowns: LayeredBatch | null = null;
  private glbKnights: LayeredBatch | null = null;
  private glbKnightBanners: LayeredBatch | null = null;
  private glbKnightBannerFlags: LayeredBatch | null = null;
  private glbKnightCrowns: LayeredBatch | null = null;
  private glbShips: LayeredBatch | null = null;
  private models: PieceModelSet | null = null;
  private readonly roads: THREE.InstancedMesh;
  private readonly bridges: THREE.InstancedMesh;
  private readonly camels: THREE.InstancedMesh;
  private readonly ships: THREE.InstancedMesh;
  private readonly settlements: THREE.InstancedMesh;
  private readonly cities: THREE.InstancedMesh;
  private readonly knights: THREE.InstancedMesh;
  private readonly knightBanners: THREE.InstancedMesh;
  private readonly metropolises: THREE.InstancedMesh;
  private readonly vertexPlinthRims: THREE.InstancedMesh;
  private readonly vertexPlinthFills: THREE.InstancedMesh;
  private readonly roadPlinthRims: THREE.InstancedMesh;
  private readonly roadPlinthFills: THREE.InstancedMesh;

  /** Colorblind mode: a seat symbol floating over every building and knight. */
  private readonly seatEmblems = new THREE.Group();
  private readonly seatEmblemMaterials = new Map<number, THREE.SpriteMaterial>();
  private readonly seatEmblemSprites: THREE.Sprite[] = [];
  private roadPieces = new Map<number, Piece>();
  private bridgePieces = new Map<number, Piece>();
  private camelPieces = new Map<number, Piece>();
  private shipPieces = new Map<number, Piece>();
  private buildingPieces = new Map<number, Piece & { city: boolean }>();
  private knightPieces = new Map<number, Piece & { level: number; active: boolean }>();
  private metropolisPieces: { vertex: number; x: number; z: number; angle: number; track: number }[] = [];
  private vertexPlinthCount = 0;
  private metropolisCount = 0;
  private animating = false;
  private readonly disposables: Disposable[] = [];
  private readonly scratch = new Scratch();

  constructor(
    scene: THREE.Scene,
    private readonly group: THREE.Group,
    private readonly layout: BoardLayout,
    private readonly materials: BoardMaterials,
    private readonly smoke: Smoke,
    colorblind: boolean,
  ) {
    const pieceMaterial = std(0xffffff, { roughness: 0.6 });
    const plinthRimMaterial = new THREE.MeshStandardMaterial({
      color: 0x1d232b,
      roughness: 0.46,
      metalness: 0.36,
    });
    const plinthFillMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.05,
    });
    const camelMaterial = std(0xdba23a, { roughness: 0.58, metalness: 0.12, emissive: 0x3b2504 });
    const goldMaterial = std(0xffcf3a, { metalness: 0.5, roughness: 0.3, emissive: 0x5c3d00 });
    const metroMaterial = std(0xffffff, { metalness: 0.45, roughness: 0.3, emissive: 0x2b2000 });
    this.roads = instanced(roadGeometry, pieceMaterial, MAX_SPOTS, true);
    this.bridges = instanced(bridgeGeometry, pieceMaterial, MAX_SPOTS, true);
    this.camels = instanced(camelGeometry, camelMaterial, MAX_SPOTS);
    this.ships = instanced(shipGeometry, pieceMaterial, MAX_SPOTS, true);
    scene.add(this.ships);
    this.settlements = instanced(settlementGeometry, pieceMaterial, MAX_SPOTS, true);
    this.cities = instanced(cityGeometry, pieceMaterial, MAX_SPOTS, true);
    this.knights = instanced(knightGeometry, pieceMaterial, MAX_SPOTS, true);
    this.knightBanners = instanced(knightBannerGeometry, goldMaterial, MAX_SPOTS);
    this.metropolises = instanced(metropolisGeometry, metroMaterial, 6, true);
    this.vertexPlinthRims = instanced(vertexPlinthRimGeometry, plinthRimMaterial, MAX_SPOTS);
    this.vertexPlinthFills = instanced(vertexPlinthFillGeometry, plinthFillMaterial, MAX_SPOTS, true);
    this.roadPlinthRims = instanced(roadPlinthRimGeometry, plinthRimMaterial, MAX_SPOTS);
    this.roadPlinthFills = instanced(roadPlinthFillGeometry, plinthFillMaterial, MAX_SPOTS, true);
    this.vertexPlinthRims.castShadow = this.roadPlinthRims.castShadow = false;
    this.vertexPlinthFills.castShadow = this.roadPlinthFills.castShadow = false;
    this.seatEmblems.visible = colorblind;
    scene.add(
      this.roadPlinthRims,
      this.roadPlinthFills,
      this.vertexPlinthRims,
      this.vertexPlinthFills,
      this.roads,
      this.bridges,
      this.camels,
      this.settlements,
      this.cities,
      this.knights,
      this.knightBanners,
      this.metropolises,
      this.seatEmblems,
    );

    this.disposables.push(
      pieceMaterial,
      plinthRimMaterial,
      plinthFillMaterial,
      camelMaterial,
      goldMaterial,
      metroMaterial,
      this.vertexPlinthRims,
      this.vertexPlinthFills,
      this.roadPlinthRims,
      this.roadPlinthFills,
      this.roads,
      this.bridges,
      this.camels,
      this.ships,
      this.settlements,
      this.cities,
      this.knights,
      this.knightBanners,
      this.metropolises,
    );
  }

  /** Seat of the building on a corner, if there is one. */
  ownerAt(vertex: number): number | undefined {
    return this.buildingPieces.get(vertex)?.owner;
  }

  /** Swaps in the sculpted models and hides the built-in ones they replace. */
  applyModels(models: PieceModelSet): void {
    this.models = models;
    this.glbRoads = createLayeredBatch(this.materials, models.road, MAX_SPOTS, this.group, this.disposables);
    this.glbSettlements = createLayeredBatch(this.materials, models.settlement, MAX_SPOTS, this.group, this.disposables);
    this.glbCities = createLayeredBatch(this.materials, models.city, MAX_SPOTS, this.group, this.disposables);
    if (models.city.flagStatic || models.city.flagTint) {
      this.glbCityFlags = createLayeredBatch(
        this.materials,
        { static: models.city.flagStatic, tint: models.city.flagTint },
        MAX_SPOTS,
        this.group,
        this.disposables,
      );
    }
    if (models.metropolis.static) {
      this.glbMetropolises = createLayeredBatch(this.materials, models.metropolis, 12, this.group, this.disposables);
      if (models.metropolis.crownStatic || models.metropolis.crownTrack) {
        this.glbMetroCrowns = createLayeredBatch(
          this.materials,
          { static: models.metropolis.crownStatic, track: models.metropolis.crownTrack },
          12,
          this.group,
          this.disposables,
        );
      }
    }
    if (models.knight.static) {
      this.glbKnights = createLayeredBatch(this.materials, models.knight, MAX_SPOTS, this.group, this.disposables);
    }
    if (models.knightBanner.static) {
      this.glbKnightBanners = createLayeredBatch(
        this.materials,
        models.knightBanner,
        MAX_SPOTS,
        this.group,
        this.disposables,
      );
      if (models.knightBanner.flagStatic || models.knightBanner.flagTint || models.knightBanner.flagCoolGlow) {
        this.glbKnightBannerFlags = createLayeredBatch(
          this.materials,
          {
            static: models.knightBanner.flagStatic,
            tint: models.knightBanner.flagTint,
            coolglow: models.knightBanner.flagCoolGlow,
          },
          MAX_SPOTS,
          this.group,
          this.disposables,
        );
      }
      if (models.knightBanner.crownStatic || models.knightBanner.crownCoolGlow) {
        this.glbKnightCrowns = createLayeredBatch(
          this.materials,
          { static: models.knightBanner.crownStatic, coolglow: models.knightBanner.crownCoolGlow },
          MAX_SPOTS,
          this.group,
          this.disposables,
        );
      }
    }
    if (models.ship.static) {
      this.glbShips = createLayeredBatch(this.materials, models.ship, MAX_SPOTS, this.group, this.disposables);
    }
    if (models.bridge.static || models.bridge.tint) {
      this.glbBridges = createLayeredBatch(this.materials, models.bridge, MAX_SPOTS, this.group, this.disposables);
      if (models.bridge.flagStatic || models.bridge.flagTint) {
        this.glbBridgeFlags = createLayeredBatch(
          this.materials,
          { static: models.bridge.flagStatic, tint: models.bridge.flagTint },
          MAX_SPOTS * 2,
          this.group,
          this.disposables,
        );
      }
    }
    if (models.camel.static) {
      this.glbCamels = createLayeredBatch(this.materials, models.camel, MAX_SPOTS, this.group, this.disposables);
    }

    // Hide procedural piece batches replaced by sculpted GLB layers
    this.roads.visible = false;
    this.settlements.visible = false;
    this.cities.visible = false;
    if (this.glbMetropolises) this.metropolises.visible = false;
    if (this.glbKnights) this.knights.visible = false;
    if (this.glbKnightBanners) this.knightBanners.visible = false;
    if (this.glbShips) this.ships.visible = false;
    if (this.glbBridges) this.bridges.visible = false;
    if (this.glbCamels) this.camels.visible = false;
  }

  reset(): void {
    this.roadPieces.clear();
    this.bridgePieces.clear();
    this.camelPieces.clear();
    this.shipPieces.clear();
    this.buildingPieces.clear();
    this.knightPieces.clear();
    this.metropolisPieces = [];
    for (const sp of this.seatEmblemSprites) sp.visible = false;
  }

  /** Pieces that were not there before drop in from time `now`. */
  set({ buildings, roads, ships, knights, metropolises, camels, bridges }: PieceData, now: number): void {
    const nextKnights = new Map<number, Piece & { level: number; active: boolean }>();
    (knights ?? []).forEach((k) => {
      const prev = this.knightPieces.get(k.vertex);
      const [x, z] = this.layout.vertexXZ[k.vertex] ?? [0, 0];
      const angle = -Math.atan2(z, x);
      const born = prev && prev.owner === k.owner && prev.level === k.level ? prev.born : now;
      nextKnights.set(k.vertex, { x, z, angle, owner: k.owner, level: k.level, active: k.active, born });
    });
    this.knightPieces = nextKnights;
    this.metropolisPieces = (metropolises ?? []).flatMap((v, track) => {
      if (v === null || v === undefined) return [];
      const [x, z] = this.layout.vertexXZ[v] ?? [0, 0];
      return [{ vertex: v, x, z, angle: -Math.atan2(z, x), track }];
    });
    const nextShips = new Map<number, Piece>();
    (ships ?? []).forEach((owner, e) => {
      if (owner === EMPTY) return;
      const prev = this.shipPieces.get(e);
      const { x, z, angle } = this.layout.edgeXZ[e];
      // Coastal ships sit off the beach, bow along the edge.
      const [ox, oz] = this.layout.edgeSeaward[e] ?? [0, 0];
      const coastal = ox !== 0 || oz !== 0;
      const at = { x: x + ox * (coastal ? 0.42 : 0), z: z + oz * (coastal ? 0.42 : 0), angle };
      nextShips.set(e, { ...at, owner, born: prev?.owner === owner ? prev.born : now });
    });
    this.shipPieces = nextShips;

    const nextBridges = new Map<number, Piece>();
    (bridges ?? []).forEach((owner, e) => {
      if (owner === EMPTY || e < 0 || e >= this.layout.edgeXZ.length) return;
      const prev = this.bridgePieces.get(e);
      const { x, z, angle } = this.layout.edgeXZ[e];
      nextBridges.set(e, prev?.owner === owner ? prev : { x, z, angle, owner, born: now });
    });
    this.bridgePieces = nextBridges;

    const nextCamels = new Map<number, Piece>();
    const camelEdges = (camels ?? []).filter((e) => e >= 0 && e < this.layout.edgeXZ.length);
    const seenEdgeCounts = new Map<number, number>();
    camelEdges.forEach((e, idx) => {
      const dup = seenEdgeCounts.get(e) ?? 0;
      seenEdgeCounts.set(e, dup + 1);
      const key = e * 16 + dup;
      const prev = this.camelPieces.get(key);
      const spot = this.layout.edgeXZ[e];
      const tx = Math.cos(spot.angle);
      const tz = -Math.sin(spot.angle);
      const nx = Math.sin(spot.angle);
      const nz = Math.cos(spot.angle);
      const [ox, oz] = this.layout.edgeSeaward[e] ?? [0, 0];
      const inlandSign = ox !== 0 || oz !== 0 ? (nx * ox + nz * oz > 0 ? -1 : 1) : 1;
      const side = dup % 2 === 0 ? inlandSign : -inlandSign;
      let angle = spot.angle;
      const neighbor = camelEdges[idx + 1] ?? camelEdges[idx - 1];
      if (neighbor !== undefined && neighbor !== e && this.layout.edgeXZ[neighbor]) {
        const ns = this.layout.edgeXZ[neighbor];
        const dirX = idx + 1 < camelEdges.length ? ns.x - spot.x : spot.x - ns.x;
        const dirZ = idx + 1 < camelEdges.length ? ns.z - spot.z : spot.z - ns.z;
        if (dirX * tx + dirZ * tz < 0) angle += Math.PI;
      }
      const x = spot.x + nx * side * 0.135;
      const z = spot.z + nz * side * 0.135;
      nextCamels.set(key, prev ? { ...prev, x, z, angle } : { x, z, angle, owner: 0, born: now });
    });
    this.camelPieces = nextCamels;

    const nextRoads = new Map<number, Piece>();
    roads.forEach((owner, e) => {
      if (owner === EMPTY) return;
      const prev = this.roadPieces.get(e);
      const { x, z, angle } = this.layout.edgeXZ[e];
      nextRoads.set(e, prev?.owner === owner ? prev : { x, z, angle, owner, born: now });
    });
    this.roadPieces = nextRoads;

    const nextBuildings = new Map<number, Piece & { city: boolean }>();
    buildings.forEach((b, v) => {
      if (b === EMPTY) return;
      const owner = b & ~CITY_FLAG;
      const city = (b & CITY_FLAG) !== 0;
      const prev = this.buildingPieces.get(v);
      const [x, z] = this.layout.vertexXZ[v];
      // Face buildings towards the island centre.
      const angle = -Math.atan2(z, x);
      nextBuildings.set(v, prev && prev.owner === owner && prev.city === city ? prev : { x, z, angle, owner, city, born: now });
    });
    this.buildingPieces = nextBuildings;
  }

  /** Writes all piece matrices; returns true while a piece is dropping in. */
  update(frame: Frame, colorblind: boolean): boolean {
    this.animating = false;
    this.vertexPlinthCount = 0;
    this.metropolisCount = 0;
    const metroByVertex = new Map<number, number>();
    for (const metro of this.metropolisPieces) metroByVertex.set(metro.vertex, metro.track);
    this.updateRoads(frame);
    this.updateBridges(frame);
    this.updateCamels(frame);
    this.updateShips(frame);
    this.updateBuildings(frame, metroByVertex);
    this.updateKnights(frame);
    commit(this.vertexPlinthRims, this.vertexPlinthCount);
    commit(this.vertexPlinthFills, this.vertexPlinthCount);
    this.updateLoneMetropolises();
    this.updateSeatEmblems(frame.now, colorblind, metroByVertex);
    return this.animating;
  }

  private place(now: number, mesh: THREE.InstancedMesh, i: number, piece: Piece, y: number): void {
    const { m, q, s, p, up, color } = this.scratch;
    const t = Math.min(1, (now - piece.born) / DROP_MS);
    if (t < 1) this.animating = true;
    const k = Math.max(0.001, easeOutBack(t));
    q.setFromAxisAngle(up, piece.angle);
    s.set(k, k, k);
    p.set(piece.x, y + (1 - Math.min(1, t * 1.4)) * 1.2, piece.z);
    mesh.setMatrixAt(i, m.compose(p, q, s));
    mesh.setColorAt(i, color.setHex(PLAYER_COLORS[piece.owner]));
  }

  private placeVertexPlinth(x: number, z: number, dropY: number, scaleK: number, ownerHex: number): void {
    const { m, qSub, s, p, color } = this.scratch;
    qSub.identity();
    s.set(scaleK, Math.min(1.08, scaleK), scaleK);
    p.set(x, TOP + 0.007 + dropY, z);
    this.vertexPlinthRims.setMatrixAt(this.vertexPlinthCount, m.compose(p, qSub, s));
    p.set(x, TOP + 0.01 + dropY, z);
    this.vertexPlinthFills.setMatrixAt(this.vertexPlinthCount, m.compose(p, qSub, s));
    this.vertexPlinthFills.setColorAt(this.vertexPlinthCount, color.setHex(ownerHex));
    this.vertexPlinthCount++;
  }

  private emitChimneySmoke(frame: Frame, bx: number, by: number, bz: number, bQuat: THREE.Quaternion, kb: number, lx: number, ly: number, lz: number, seed: number): void {
    const { piv } = this.scratch;
    if (!frame.ecoMotion || !this.models || kb < 0.85) return;
    piv.set(lx * kb, ly * kb, lz * kb).applyQuaternion(bQuat);
    this.smoke.emit(frame, bx + piv.x, by + piv.y, bz + piv.z, kb, seed, 1);
  }

  private updateRoads(frame: Frame): void {
    const { now } = frame;
    const { m, q, s, p, up, color } = this.scratch;
    let n = 0;
    let nRoadPlinth = 0;
    for (const piece of this.roadPieces.values()) {
      const tr = Math.min(1, (now - piece.born) / DROP_MS);
      const kr = Math.max(0.001, easeOutBack(tr));
      const dropY = (1 - Math.min(1, tr * 1.4)) * 1.1;
      const ownerHex = PLAYER_COLORS[piece.owner];
      if (this.glbRoads) {
        if (tr < 1) this.animating = true;
        q.setFromAxisAngle(up, piece.angle);
        s.set(kr, kr, kr);
        p.set(piece.x, TOP + 0.006 + dropY, piece.z);
        setBatchAt(this.glbRoads, n++, m.compose(p, q, s), color, ownerHex);

        p.set(piece.x, TOP + dropY, piece.z);
        this.roadPlinthRims.setMatrixAt(nRoadPlinth, m.compose(p, q, s));
        this.roadPlinthFills.setMatrixAt(nRoadPlinth, m.compose(p, q, s));
        this.roadPlinthFills.setColorAt(nRoadPlinth, color.setHex(ownerHex));
        nRoadPlinth++;
      } else {
        this.place(now, this.roads, n++, piece, TOP + 0.045);
      }
    }
    if (this.glbRoads) commitBatch(this.glbRoads, n);
    else commit(this.roads, n);
    commit(this.roadPlinthRims, nRoadPlinth);
    commit(this.roadPlinthFills, nRoadPlinth);
  }

  private updateBridges(frame: Frame): void {
    const { now, ecoActive } = frame;
    const { m, q, qSub, euler, s, p, piv, up, color } = this.scratch;
    let nbr = 0;
    let nbrFlags = 0;
    const bridgeFlagMounts = this.models?.bridge.flagMounts ?? [];
    for (const [edgeId, piece] of this.bridgePieces) {
      if (this.glbBridges) {
        const tb = Math.min(1, (now - piece.born) / DROP_MS);
        if (tb < 1) this.animating = true;
        const kb = Math.max(0.001, easeOutBack(tb));
        const dropY = (1 - Math.min(1, tb * 1.4)) * 1.15;
        const ownerHex = PLAYER_COLORS[piece.owner];
        const baseY = TOP + 0.018 + dropY;
        q.setFromAxisAngle(up, piece.angle);
        s.set(kb, kb, kb);
        p.set(piece.x, baseY, piece.z);
        setBatchAt(this.glbBridges, nbr++, m.compose(p, q, s), color, ownerHex);
        if (this.glbBridgeFlags && bridgeFlagMounts.length) {
          bridgeFlagMounts.forEach((mnt, mi) => {
            piv.set(mnt.pivot[0] * kb, mnt.pivot[1] * kb, mnt.pivot[2] * kb).applyQuaternion(q);
            const waveYaw = ecoActive ? Math.sin(now * 0.0048 + edgeId * 1.3 + mi * 1.45) * 0.22 : 0;
            const waveRoll = ecoActive ? Math.cos(now * 0.0061 + edgeId * 0.9 + mi * 1.1) * 0.065 : 0;
            euler.set(0, piece.angle + mnt.yaw + waveYaw, waveRoll);
            qSub.setFromEuler(euler);
            p.set(piece.x + piv.x, baseY + piv.y, piece.z + piv.z);
            setBatchAt(this.glbBridgeFlags, nbrFlags++, m.compose(p, qSub, s), color, ownerHex);
          });
        }
      } else {
        this.place(now, this.bridges, nbr++, piece, TOP);
      }
    }
    if (this.glbBridges) {
      commitBatch(this.glbBridges, nbr);
      commitBatch(this.glbBridgeFlags, nbrFlags);
    } else {
      commit(this.bridges, nbr);
    }
  }

  private updateCamels(frame: Frame): void {
    const { now, ecoActive } = frame;
    const { m, q, euler, s, p, up, color } = this.scratch;
    let ncm = 0;
    for (const [camelKey, piece] of this.camelPieces) {
      const tc = Math.min(1, (now - piece.born) / DROP_MS);
      if (tc < 1) this.animating = true;
      const kc = Math.max(0.001, easeOutBack(tc));
      if (this.glbCamels) {
        const phase = camelKey * 0.91;
        const gaitW = now * 0.0028 + phase;
        const bobY = ecoActive ? Math.abs(Math.sin(gaitW)) * 0.0065 : 0;
        const roll = ecoActive ? Math.sin(gaitW) * 0.034 : 0;
        const pitch = ecoActive ? Math.cos(gaitW * 2) * 0.022 : 0;
        euler.set(roll, piece.angle, pitch);
        q.setFromEuler(euler);
        const sc = kc * 0.92;
        s.set(sc, sc, sc);
        p.set(piece.x, TOP + bobY + (1 - Math.min(1, tc * 1.4)) * 1.1, piece.z);
        setBatchAt(this.glbCamels, ncm++, m.compose(p, q, s), color);
      } else {
        q.setFromAxisAngle(up, piece.angle);
        s.set(kc, kc, kc);
        p.set(piece.x, TOP + (1 - Math.min(1, tc * 1.4)) * 1.1, piece.z);
        this.camels.setMatrixAt(ncm++, m.compose(p, q, s));
      }
    }
    if (this.glbCamels) commitBatch(this.glbCamels, ncm);
    else commit(this.camels, ncm);
  }

  private updateShips(frame: Frame): void {
    const { now, ecoActive } = frame;
    const { m, q, euler, s, p, color } = this.scratch;
    let nsh = 0;
    for (const [edgeId, piece] of this.shipPieces) {
      const ts = Math.min(1, (now - piece.born) / DROP_MS);
      if (ts < 1) this.animating = true;
      const ks = Math.max(0.001, easeOutBack(ts));
      const phase = edgeId * 1.37;
      const bob = ecoActive ? Math.sin(now * 0.0023 + phase) * 0.011 : 0;
      const roll = ecoActive ? Math.sin(now * 0.0021 + phase * 1.3) * 0.045 : 0;
      const pitch = ecoActive ? Math.cos(now * 0.0018 + phase * 0.7) * 0.024 : 0;
      euler.set(roll, piece.angle, pitch);
      q.setFromEuler(euler);
      s.set(ks, ks, ks);
      p.set(piece.x, WATER + bob + (1 - Math.min(1, ts * 1.4)) * 1.1, piece.z);
      m.compose(p, q, s);
      if (this.glbShips) {
        setBatchAt(this.glbShips, nsh++, m, color, PLAYER_COLORS[piece.owner]);
      } else {
        this.ships.setMatrixAt(nsh, m);
        this.ships.setColorAt(nsh, color.setHex(PLAYER_COLORS[piece.owner]));
        nsh++;
      }
    }
    if (this.glbShips) commitBatch(this.glbShips, nsh);
    else commit(this.ships, nsh);
  }

  private updateBuildings(frame: Frame, metroByVertex: Map<number, number>): void {
    const { now, ecoActive, ecoMotion } = frame;
    const { m, q, qSub, euler, s, p, piv, up, color } = this.scratch;
    let ns = 0;
    let nc = 0;
    const flagPivot = this.models?.city.flagPivot ?? [-0.165, 0.6715, -0.005];
    const crownPivot = this.models?.metropolis.crownPivot ?? [0, 0.832, 0];
    for (const [vtx, piece] of this.buildingPieces) {
      const tb = Math.min(1, (now - piece.born) / DROP_MS);
      if (tb < 1) this.animating = true;
      const kb = Math.max(0.001, easeOutBack(tb));
      const dropY = (1 - Math.min(1, tb * 1.4)) * 1.2;
      const ownerHex = PLAYER_COLORS[piece.owner];

      if (piece.city) {
        this.placeVertexPlinth(piece.x, piece.z, dropY, kb * 1.15, ownerHex);
        const pieceBaseY = TOP + 0.02 + dropY;
        const metroTrack = metroByVertex.get(vtx);
        if (metroTrack !== undefined && this.glbMetropolises) {
          const yaw = piece.angle + Math.PI / 2;
          q.setFromAxisAngle(up, yaw);
          s.set(kb, kb, kb);
          p.set(piece.x, pieceBaseY, piece.z);
          const trackHex = METROPOLIS_COLORS[metroTrack] ?? 0xffca3a;
          setBatchAt(this.glbMetropolises, this.metropolisCount, m.compose(p, q, s), color, ownerHex, trackHex);
          if (this.glbMetroCrowns) {
            const bobY = ecoActive ? Math.sin(now * 0.0024 + vtx) * 0.014 : 0;
            piv.set(crownPivot[0] * kb, (crownPivot[1] + bobY) * kb, crownPivot[2] * kb).applyQuaternion(q);
            const spinYaw = yaw + (ecoMotion ? now * 0.00085 + vtx * 0.5 : vtx * 0.5);
            qSub.setFromAxisAngle(up, spinYaw);
            p.set(piece.x + piv.x, pieceBaseY + piv.y, piece.z + piv.z);
            setBatchAt(this.glbMetroCrowns, this.metropolisCount, m.compose(p, qSub, s), color, undefined, trackHex);
          }
          this.metropolisCount++;
        } else if (this.glbCities) {
          const yaw = piece.angle + Math.PI / 2;
          q.setFromAxisAngle(up, yaw);
          const cs = kb * 1.06;
          s.set(cs, cs, cs);
          p.set(piece.x, pieceBaseY, piece.z);
          setBatchAt(this.glbCities, nc, m.compose(p, q, s), color, ownerHex);
          if (this.glbCityFlags) {
            piv.set(flagPivot[0] * cs, flagPivot[1] * cs, flagPivot[2] * cs).applyQuaternion(q);
            const waveYaw = ecoActive ? Math.sin(now * 0.0046 + vtx * 1.7) * 0.19 : 0;
            const waveRoll = ecoActive ? Math.cos(now * 0.0062 + vtx * 1.1) * 0.06 : 0;
            euler.set(0, yaw + waveYaw, waveRoll);
            qSub.setFromEuler(euler);
            p.set(piece.x + piv.x, pieceBaseY + piv.y, piece.z + piv.z);
            setBatchAt(this.glbCityFlags, nc, m.compose(p, qSub, s), color, ownerHex);
          }
          this.emitChimneySmoke(frame, piece.x, pieceBaseY, piece.z, q, cs, -0.005, 0.492, -0.075, vtx + 11);
          nc++;
        } else {
          this.place(now, this.cities, nc++, piece, pieceBaseY);
        }
      } else if (this.glbSettlements) {
        this.placeVertexPlinth(piece.x, piece.z, dropY, kb, ownerHex);
        const pieceBaseY = TOP + 0.02 + dropY;
        const yaw = piece.angle + Math.PI / 2;
        q.setFromAxisAngle(up, yaw);
        const ss = kb * 1.1;
        s.set(ss, ss, ss);
        p.set(piece.x, pieceBaseY, piece.z);
        setBatchAt(this.glbSettlements, ns++, m.compose(p, q, s), color, ownerHex);
        this.emitChimneySmoke(frame, piece.x, pieceBaseY, piece.z, q, ss, -0.121, 0.392, -0.026, vtx + 3);
      } else {
        this.placeVertexPlinth(piece.x, piece.z, dropY, kb * 0.96, ownerHex);
        this.place(now, this.settlements, ns++, piece, TOP + 0.02);
      }
    }

    if (this.glbSettlements) commitBatch(this.glbSettlements, ns);
    else commit(this.settlements, ns);
    if (this.glbCities) {
      commitBatch(this.glbCities, nc);
      commitBatch(this.glbCityFlags, nc);
    } else {
      commit(this.cities, nc);
    }
  }

  private updateKnights(frame: Frame): void {
    const { now, ecoActive, ecoMotion } = frame;
    const { m, q, qSub, euler, s, p, piv, up, color } = this.scratch;
    let nk = 0;
    let nb = 0;
    const kbFlagPivot = this.models?.knightBanner.flagPivot ?? [-0.162, 0.654, -0.108];
    const kbCrownPivot = this.models?.knightBanner.crownPivot ?? [0, 0.608, 0];
    for (const [vtx, k] of this.knightPieces) {
      const tk = Math.min(1, (now - k.born) / DROP_MS);
      if (tk < 1) this.animating = true;
      const rankScale = 0.88 + 0.16 * k.level;
      const sc = Math.max(0.001, easeOutBack(tk)) * rankScale;
      const scanYaw = ecoActive && k.active ? Math.sin(now * 0.0022 + vtx) * 0.065 : 0;
      const poiseY = ecoActive && k.active ? 1 + Math.sin(now * 0.0031 + vtx * 0.7) * 0.018 : 1;
      const ownerHex = PLAYER_COLORS[k.owner];
      const dropY = (1 - Math.min(1, tk * 1.4)) * 1.1;
      this.placeVertexPlinth(k.x, k.z, dropY, Math.max(0.001, easeOutBack(tk)) * 0.9, ownerHex);
      q.setFromAxisAngle(up, k.angle + scanYaw);
      s.set(sc, sc * poiseY, sc);
      p.set(k.x, TOP + 0.02 + dropY, k.z);
      m.compose(p, q, s);
      if (this.glbKnights) {
        setBatchAt(this.glbKnights, nk++, m, color, ownerHex);
      } else {
        this.knights.setMatrixAt(nk, m);
        this.knights.setColorAt(nk, color.setHex(ownerHex));
        nk++;
      }
      if (k.active) {
        if (this.glbKnightBanners) {
          q.setFromAxisAngle(up, k.angle);
          s.set(sc, sc, sc);
          p.set(k.x, TOP + dropY, k.z);
          setBatchAt(this.glbKnightBanners, nb, m.compose(p, q, s), color, ownerHex);
          if (this.glbKnightBannerFlags) {
            piv.set(kbFlagPivot[0] * sc, kbFlagPivot[1] * sc, kbFlagPivot[2] * sc).applyQuaternion(q);
            const waveYaw = ecoActive ? Math.sin(now * 0.0047 + vtx * 1.5) * 0.19 : 0;
            const waveRoll = ecoActive ? Math.cos(now * 0.0061 + vtx * 0.9) * 0.075 : 0;
            euler.set(0, k.angle + waveYaw, waveRoll);
            qSub.setFromEuler(euler);
            p.set(k.x + piv.x, TOP + dropY + piv.y, k.z + piv.z);
            setBatchAt(this.glbKnightBannerFlags, nb, m.compose(p, qSub, s), color, ownerHex);
          }
          if (this.glbKnightCrowns) {
            const bobY = ecoActive ? Math.sin(now * 0.0028 + vtx) * 0.013 : 0;
            piv.set(kbCrownPivot[0] * sc, (kbCrownPivot[1] + bobY) * sc, kbCrownPivot[2] * sc).applyQuaternion(q);
            const spinYaw = k.angle + (ecoMotion ? now * 0.0011 + vtx * 0.6 : vtx * 0.6);
            qSub.setFromAxisAngle(up, spinYaw);
            p.set(k.x + piv.x, TOP + dropY + piv.y, k.z + piv.z);
            setBatchAt(this.glbKnightCrowns, nb, m.compose(p, qSub, s), color);
          }
          nb++;
        } else {
          const bannerScale = this.glbKnights ? sc * 1.16 : sc;
          s.set(bannerScale, bannerScale, bannerScale);
          p.set(k.x, TOP + dropY, k.z);
          this.knightBanners.setMatrixAt(nb++, m.compose(p, q, s));
        }
      }
    }
    if (this.glbKnights) commitBatch(this.glbKnights, nk);
    else commit(this.knights, nk);
    if (this.glbKnightBanners) {
      commitBatch(this.glbKnightBanners, nb);
      commitBatch(this.glbKnightBannerFlags, nb);
      commitBatch(this.glbKnightCrowns, nb);
    } else {
      commit(this.knightBanners, nb);
    }
  }

  /** Metropolises whose city is not on the board (yet), and the built-in arches when there is no sculpted model. */
  private updateLoneMetropolises(): void {
    const { m, q, s, p, piv, up, color } = this.scratch;
    const crownPivot = this.models?.metropolis.crownPivot ?? [0, 0.832, 0];
    if (this.glbMetropolises) {
      // Also render any standalone metropolis entry whose vertex was not in buildingPieces
      for (const metro of this.metropolisPieces) {
        if (this.buildingPieces.get(metro.vertex)?.city) continue;
        const yaw = metro.angle + Math.PI / 2;
        q.setFromAxisAngle(up, yaw);
        s.set(1, 1, 1);
        p.set(metro.x, TOP, metro.z);
        const trackHex = METROPOLIS_COLORS[metro.track] ?? 0xffca3a;
        setBatchAt(this.glbMetropolises, this.metropolisCount, m.compose(p, q, s), color, trackHex, trackHex);
        if (this.glbMetroCrowns) {
          piv.set(crownPivot[0], crownPivot[1], crownPivot[2]).applyQuaternion(q);
          p.set(metro.x + piv.x, TOP + piv.y, metro.z + piv.z);
          setBatchAt(this.glbMetroCrowns, this.metropolisCount, m.compose(p, q, s), color, undefined, trackHex);
        }
        this.metropolisCount++;
      }
      commitBatch(this.glbMetropolises, this.metropolisCount);
      commitBatch(this.glbMetroCrowns, this.metropolisCount);
    } else {
      let nm = 0;
      for (const metro of this.metropolisPieces) {
        q.setFromAxisAngle(up, metro.angle);
        s.set(1, 1, 1);
        p.set(metro.x, TOP, metro.z);
        this.metropolises.setMatrixAt(nm, m.compose(p, q, s));
        this.metropolises.setColorAt(nm, color.setHex(METROPOLIS_COLORS[metro.track] ?? 0xffca3a));
        nm++;
      }
      commit(this.metropolises, nm);
    }
  }

  private updateSeatEmblems(now: number, colorblind: boolean, metroByVertex: Map<number, number>): void {
    if (!colorblind) {
      this.seatEmblems.visible = false;
    } else {
      this.seatEmblems.visible = true;
      let ei = 0;
      const placeEmblem = (owner: number, x: number, y: number, z: number, scale: number) => {
        let sp = this.seatEmblemSprites[ei];
        const mat = this.getSeatEmblemMaterial(owner);
        if (!sp) {
          sp = new THREE.Sprite(mat);
          sp.renderOrder = 12;
          this.seatEmblemSprites.push(sp);
          this.seatEmblems.add(sp);
        } else if (sp.material !== mat) {
          sp.material = mat;
        }
        sp.position.set(x, y, z);
        sp.scale.set(scale, scale, 1);
        sp.visible = true;
        ei++;
      };

      const sculptedPieces = Boolean(this.models);
      for (const [vtx, piece] of this.buildingPieces) {
        const tb = Math.min(1, (now - piece.born) / DROP_MS);
        const kb = Math.max(0.001, easeOutBack(tb));
        const dropY = (1 - Math.min(1, tb * 1.4)) * 1.2;
        const hasMetro = piece.city && metroByVertex.has(vtx);
        const baseOffset = hasMetro ? (sculptedPieces ? 1.02 : 0.92) : piece.city ? (sculptedPieces ? 0.82 : 0.65) : sculptedPieces ? 0.56 : 0.5;
        placeEmblem(piece.owner, piece.x, TOP + baseOffset + dropY, piece.z, 0.34 * kb);
      }

      for (const k of this.knightPieces.values()) {
        const tk = Math.min(1, (now - k.born) / DROP_MS);
        const kk = Math.max(0.001, easeOutBack(tk));
        const rankScale = 0.88 + 0.16 * k.level;
        const dropY = (1 - Math.min(1, tk * 1.4)) * 1.1;
        const topH = (k.active ? (sculptedPieces ? 0.82 : 0.62) : sculptedPieces ? 0.6 : 0.48) * rankScale + 0.15;
        placeEmblem(k.owner, k.x, TOP + topH + dropY, k.z, 0.32 * kk);
      }

      for (let j = ei; j < this.seatEmblemSprites.length; j++) {
        this.seatEmblemSprites[j].visible = false;
      }
    }
  }

  private getSeatEmblemMaterial(owner: number): THREE.SpriteMaterial {
    const idx = ((owner % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length;
    let mat = this.seatEmblemMaterials.get(idx);
    if (!mat) {
      const tex = seatEmblemTexture(idx);
      mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
      this.seatEmblemMaterials.set(idx, mat);
    }
    return mat;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    for (const mat of this.seatEmblemMaterials.values()) {
      mat.map?.dispose();
      mat.dispose();
    }
  }
}
