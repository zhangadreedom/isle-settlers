// The board itself: land, sea and fog tiles, plus the fixtures and scenery on top.

import * as THREE from 'three/webgpu';
import { BoardSigns, type BoardBuild } from './board-build';
import { addBoardFrame, addHarbors, addNumberTokens } from './board-fixtures';
import type { BoardLayout } from './board-layout';
import { BadgeTextures } from './board-textures';
import { FOG_TERRAIN, prng, SEA_TERRAIN, TILE_HEIGHT, TOP } from './constants';
import {
  commit,
  commitBatch,
  createLayeredBatch,
  instanced,
  setBatchAt,
  type BoardMaterials,
  type Disposable,
} from './instancing';
import {
  addDeepShoals,
  addFishingGrounds,
  addGoldenRiver,
  addPirateLairs,
  addShoalFish,
  addSpiceIslands,
} from './mission-sites';
import type { TileModelSet } from './models';
import { TERRAIN_COLORS } from './palette';
import { DECORATIONS, fogPadGeometry, hexGeometry, seaRingGeometry, std } from './piece-geometry';
import { TileMotion, type MountainCartSpot, type RotorSpot } from './tile-motion';
import type { BoardData } from './types';

/** Quarter turns that leave low ground free for the spice village, per terrain code. */
const SPICE_CLEAR_STEP: Record<number, number> = { 0: -1, 1: -1, 2: -1, 3: 0, 4: -2, 5: 2, 7: -1 };

export class BoardTiles {
  readonly group = new THREE.Group();
  readonly motion = new TileMotion();
  readonly signs = new BoardSigns();
  /** Sculpted tiles; set it and rebuild when they have loaded. */
  models: TileModelSet | null = null;
  private readonly textures = new BadgeTextures();
  private disposables: Disposable[] = [];

  constructor(
    private readonly layout: BoardLayout,
    private readonly materials: BoardMaterials,
  ) {}

  get hasSculptedHarbors(): boolean {
    return Boolean(this.models?.harbor?.static);
  }

  /** Replaces everything on the board; `layout` must already hold the new terrain. */
  rebuild(data: BoardData, colorblind: boolean): void {
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.group.clear();
    this.motion.reset();
    this.signs.clear();
    this.layout.harborDockXZ = [];

    const { group, motion, signs, models, textures, disposables, layout, materials } = this;
    const build: BoardBuild = { group, motion, signs, models, textures, disposables, layout, materials, colorblind };
    const { terrain, numbers, harbors, fishingGrounds, riverEdges, pirateLairs, deepShoals, spiceIslands } = data;
    const spiceSet = spiceIslands?.length ? new Set(spiceIslands) : undefined;
    const land = [...terrain.keys()].filter((i) => terrain[i] !== SEA_TERRAIN && terrain[i] !== FOG_TERRAIN);
    const sea = [...terrain.keys()].filter((i) => terrain[i] === SEA_TERRAIN);
    const fog = [...terrain.keys()].filter((i) => terrain[i] === FOG_TERRAIN);

    addLand(build, land, terrain, spiceSet);
    if (sea.length) addSea(build, sea, data);
    if (fog.length) addFog(build, fog);
    addBoardFrame(build);
    addDecorations(build, terrain, spiceSet);
    if (riverEdges?.length) addGoldenRiver(build, riverEdges, terrain);
    addNumberTokens(build, numbers, terrain);
    addHarbors(build, harbors);
    if (fishingGrounds?.length) addFishingGrounds(build, fishingGrounds);
    if (pirateLairs?.length) addPirateLairs(build, pirateLairs);
    if (deepShoals?.length) addDeepShoals(build, deepShoals);
    if (spiceIslands?.length) addSpiceIslands(build, spiceIslands);
    addShoalFish(build);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.textures.dispose();
  }
}

function addLand(build: BoardBuild, land: number[], terrain: number[], spiceSet?: Set<number>): void {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const vTmp = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  // Partition land tiles: sculpted 3D tiles vs procedural hex fallback (before tiles.glb arrives / dist-embed)
  const fallbackLand = land.filter((t) => !build.models?.tiles[terrain[t]]?.static);
  if (fallbackLand.length) {
    const tileMaterial = std(0xffffff);
    const tiles = instanced(hexGeometry, tileMaterial, fallbackLand.length, true);
    tiles.castShadow = false;
    fallbackLand.forEach((t, i) => {
      const [x, z] = build.layout.tileXZ[t];
      tiles.setMatrixAt(i, m.makeTranslation(x, TILE_HEIGHT / 2, z));
      tiles.setColorAt(i, color.setHex(TERRAIN_COLORS[terrain[t]]));
    });
    commit(tiles, fallbackLand.length);
    build.group.add(tiles);
    build.disposables.push(tileMaterial, tiles);
  }

  if (build.models) {
    for (const [codeStr, tileEntry] of Object.entries(build.models.tiles)) {
      const code = Number(codeStr);
      if (code === FOG_TERRAIN || code === SEA_TERRAIN || !tileEntry?.static) continue;
      const matching = land.filter((t) => terrain[t] === code);
      if (!matching.length) continue;

      const batch = createLayeredBatch(build.materials, tileEntry, matching.length, build.group, build.disposables);
      if (code === 1 && batch.static) {
        // Prevent clustered multi-tier pine trees from casting dark self-shadow blotches onto lower boughs
        batch.static.receiveShadow = false;
      }
      const rotors =
        tileEntry.rotor && instanced(tileEntry.rotor, build.materials.static, matching.length);
      const rotorSpots: RotorSpot[] = [];
      if (rotors) {
        build.group.add(rotors);
        build.disposables.push(rotors);
        build.motion.rotorGroups.push({ mesh: rotors, spots: rotorSpots });
      }

      let sheepMesh: THREE.InstancedMesh | null = null;
      if (code === 2 && tileEntry.sheep && tileEntry.sheepArcs?.length) {
        const sheepCap = matching.length * tileEntry.sheepArcs.length;
        const sheepGeo = tileEntry.sheep.clone();
        const instBuf = new THREE.InstancedInterleavedBuffer(new Float32Array(sheepCap * 8), 8, 1);
        instBuf.setUsage(THREE.DynamicDrawUsage);
        sheepGeo.setAttribute('aSheepGait', new THREE.InterleavedBufferAttribute(instBuf, 4, 0));
        sheepGeo.setAttribute('aSheepXform', new THREE.InterleavedBufferAttribute(instBuf, 4, 4));
        sheepMesh = instanced(sheepGeo, build.materials.sheep, sheepCap);
        build.group.add(sheepMesh);
        build.disposables.push(sheepGeo, sheepMesh);
        build.motion.pastureSheep = sheepMesh;
        build.motion.pastureSheepInstBuf = instBuf;
      }

      const cartBatch =
        code === 4 && (tileEntry.cartStatic || tileEntry.cartCoolGlow || tileEntry.cartVeil)
          ? createLayeredBatch(
              build.materials,
              { static: tileEntry.cartStatic, coolglow: tileEntry.cartCoolGlow, veil: tileEntry.cartVeil },
              matching.length,
              build.group,
              build.disposables,
            )
          : null;
      if (cartBatch) {
        build.motion.mountainCarts = cartBatch;
      }

      matching.forEach((t, i) => {
        const [cx, cz] = build.layout.tileXZ[t];
        const rand = prng(t * 7919 + code * 3571 + 17);
        // On Spice Village tiles, pick the exact 60-deg step whose SW (-0.44, +0.24) meadow/terrace is open low ground!
        const step = spiceSet?.has(t)
          ? (SPICE_CLEAR_STEP[code] ?? 0)
          : code === 3
            ? [0, 1][Math.floor(rand() * 2)]
            : [-1, 0, 1][Math.floor(rand() * 3)];
        const yaw = (step * Math.PI) / 3;
        q.setFromAxisAngle(up, yaw);
        m.compose(p.set(cx, 0, cz), q, s);
        setBatchAt(batch, i, m, color);

        if (rotors && tileEntry.rotorPivot && tileEntry.rotorAxis) {
          const piv = new THREE.Vector3(...tileEntry.rotorPivot).applyQuaternion(q);
          const axis = new THREE.Vector3(...tileEntry.rotorAxis).applyQuaternion(q).normalize();
          const spot: RotorSpot = {
            x: cx + piv.x,
            y: piv.y,
            z: cz + piv.z,
            tile: t,
            phase: rand() * Math.PI * 2,
            speed: tileEntry.rotorSpeed ?? 1.15,
            baseQuat: q.clone(),
            axis,
          };
          rotorSpots.push(spot);
          rotors.setMatrixAt(i, m.compose(p.set(spot.x, spot.y, spot.z), spot.baseQuat, s));
        }

        if (sheepMesh && tileEntry.sheepArcs) {
          const tilePhase = rand();
          for (const arc of tileEntry.sheepArcs) {
            build.motion.pastureSheepSpots.push({ cx, cz, tileYaw: yaw, tile: t, tilePhase, arc });
          }
        }

        if (cartBatch && tileEntry.cartPivot && tileEntry.cartSlideAxis) {
          const piv = new THREE.Vector3(...tileEntry.cartPivot).applyQuaternion(q);
          const slideAxis = new THREE.Vector3(...tileEntry.cartSlideAxis).applyQuaternion(q).normalize();
          const cSpot: MountainCartSpot = {
            x: cx + piv.x,
            y: piv.y,
            z: cz + piv.z,
            tile: t,
            phase: rand() * Math.PI * 2,
            amp: tileEntry.cartSlideAmp ?? 0.092,
            baseQuat: q.clone(),
            slideAxis,
          };
          build.motion.mountainCartSpots.push(cSpot);
          setBatchAt(cartBatch, i, m.compose(p.set(cSpot.x, cSpot.y, cSpot.z), cSpot.baseQuat, s), color);
        }

        // Brick kiln chimney on Hills (code=0) & lumberjack campfire on Forest (code=1)
        if (code === 0) {
          vTmp.set(0.528, 0.708, -0.292).applyQuaternion(q);
          build.motion.smokeSpots.push({ x: cx + vTmp.x, y: vTmp.y, z: cz + vTmp.z, seed: t * 3.1 + 5 });
        } else if (code === 1) {
          vTmp.set(-0.148, 0.312, 0.451).applyQuaternion(q);
          build.motion.smokeSpots.push({ x: cx + vTmp.x, y: vTmp.y, z: cz + vTmp.z, seed: t * 2.7 + 19 });
        }
      });

      commitBatch(batch, matching.length);
      if (rotors) commit(rotors, rotorSpots.length);
      if (cartBatch) commitBatch(cartBatch, build.motion.mountainCartSpots.length);
    }
  }
}

function addSea(build: BoardBuild, sea: number[], data: BoardData): void {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const vTmp = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  const seaModel = build.models?.tiles[SEA_TERRAIN];
  if (seaModel?.static) {
    const seaBatch = createLayeredBatch(build.materials, seaModel, sea.length, build.group, build.disposables);
    const blockedSea = new Set([...(data.pirateLairs ?? []), ...(data.deepShoals ?? [])]);
    const openSea = sea.filter((t) => !blockedSea.has(t));
    const hasBuoy = Boolean(seaModel.buoyStatic || seaModel.buoyGlow || seaModel.buoyCoolGlow || seaModel.buoyVeil);
    if (hasBuoy && openSea.length) {
      build.motion.seaBuoys = createLayeredBatch(
        build.materials,
        {
          static: seaModel.buoyStatic,
          glow: seaModel.buoyGlow,
          coolglow: seaModel.buoyCoolGlow,
          veil: seaModel.buoyVeil,
        },
        openSea.length,
        build.group,
        build.disposables,
      );
    }
    const seaBaseY = -0.130;
    const buoyPivot = seaModel.buoyPivot ?? [0, 0.068, 0];
    s.set(1, 1, 1);
    sea.forEach((t, i) => {
      const [cx, cz] = build.layout.tileXZ[t];
      const rand = prng(t * 5381 + 61);
      const step = Math.floor(rand() * 6);
      const yaw = (step * Math.PI) / 3;
      q.setFromAxisAngle(up, yaw);
      setBatchAt(seaBatch, i, m.compose(p.set(cx, seaBaseY, cz), q, s), color);
      if (build.motion.seaBuoys && !blockedSea.has(t)) {
        vTmp.set(buoyPivot[0], buoyPivot[1], buoyPivot[2]).applyQuaternion(q);
        build.motion.seaBuoySpots.push({
          tile: t,
          x: cx + vTmp.x,
          y: seaBaseY + vTmp.y,
          z: cz + vTmp.z,
          yaw,
          phase: rand() * Math.PI * 2,
        });
      }
    });
    commitBatch(seaBatch, sea.length);
  } else {
    const ringMaterial = new THREE.MeshBasicMaterial({ color: TERRAIN_COLORS[SEA_TERRAIN], transparent: true, opacity: 0.55, depthWrite: false });
    const rings = instanced(seaRingGeometry, ringMaterial, sea.length);
    rings.castShadow = rings.receiveShadow = false;
    sea.forEach((t, i) => rings.setMatrixAt(i, m.makeTranslation(build.layout.tileXZ[t][0], -0.12, build.layout.tileXZ[t][1])));
    commit(rings, sea.length);
    build.group.add(rings);
    build.disposables.push(ringMaterial, rings);
  }
}

function addFog(build: BoardBuild, fog: number[]): void {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  const fogModel = build.models?.tiles[FOG_TERRAIN];
  if (fogModel?.static) {
    const fogBatch = createLayeredBatch(build.materials, fogModel, fog.length, build.group, build.disposables);
    const fogSolidRotors =
      fogModel.rotor && instanced(fogModel.rotor, build.materials.static, fog.length);
    const fogVeilRotors =
      fogModel.veilRotor && instanced(fogModel.veilRotor, build.materials.veil, fog.length);
    const fogBeaconStatic =
      fogModel.beaconStatic && instanced(fogModel.beaconStatic, build.materials.static, fog.length);
    const fogBeaconGlow =
      fogModel.beaconGlow && instanced(fogModel.beaconGlow, build.materials.glow, fog.length);
    const fogBeamRotors =
      fogModel.beamRotor && instanced(fogModel.beamRotor, build.materials.beam, fog.length);

    const cloudSpots: RotorSpot[] = [];
    const beaconSpots: RotorSpot[] = [];

    if (fogSolidRotors) {
      build.group.add(fogSolidRotors);
      build.disposables.push(fogSolidRotors);
      build.motion.rotorGroups.push({ mesh: fogSolidRotors, spots: cloudSpots });
    }
    if (fogVeilRotors) {
      fogVeilRotors.castShadow = fogVeilRotors.receiveShadow = false;
      fogVeilRotors.renderOrder = 3;
      build.group.add(fogVeilRotors);
      build.disposables.push(fogVeilRotors);
      build.motion.rotorGroups.push({ mesh: fogVeilRotors, spots: cloudSpots });
    }
    if (fogBeaconStatic) {
      build.group.add(fogBeaconStatic);
      build.disposables.push(fogBeaconStatic);
      build.motion.rotorGroups.push({ mesh: fogBeaconStatic, spots: beaconSpots });
    }
    if (fogBeaconGlow) {
      fogBeaconGlow.castShadow = false;
      build.group.add(fogBeaconGlow);
      build.disposables.push(fogBeaconGlow);
      build.motion.rotorGroups.push({ mesh: fogBeaconGlow, spots: beaconSpots });
    }
    if (fogBeamRotors) {
      fogBeamRotors.castShadow = fogBeamRotors.receiveShadow = false;
      fogBeamRotors.renderOrder = 5;
      build.group.add(fogBeamRotors);
      build.disposables.push(fogBeamRotors);
      build.motion.rotorGroups.push({ mesh: fogBeamRotors, spots: beaconSpots });
    }

    const fogBaseY = -0.06;
    fog.forEach((t, i) => {
      const [cx, cz] = build.layout.tileXZ[t];
      const rand = prng(t * 4999 + 83);
      const step = [-1, 0, 1][Math.floor(rand() * 3)];
      const yaw = (step * Math.PI) / 3;
      q.setFromAxisAngle(up, yaw);
      m.compose(p.set(cx, fogBaseY, cz), q, s);
      setBatchAt(fogBatch, i, m, color);

      if ((fogSolidRotors || fogVeilRotors) && fogModel.rotorPivot && fogModel.rotorAxis) {
        const piv = new THREE.Vector3(...fogModel.rotorPivot).applyQuaternion(q);
        const axis = new THREE.Vector3(...fogModel.rotorAxis).applyQuaternion(q).normalize();
        const spot: RotorSpot = {
          x: cx + piv.x,
          y: fogBaseY + piv.y,
          z: cz + piv.z,
          tile: -1,
          phase: rand() * Math.PI * 2,
          speed: fogModel.rotorSpeed ?? 0.14,
          baseQuat: q.clone(),
          axis,
        };
        cloudSpots.push(spot);
        const cm = m.compose(p.set(spot.x, spot.y, spot.z), spot.baseQuat, s);
        fogSolidRotors?.setMatrixAt(i, cm);
        fogVeilRotors?.setMatrixAt(i, cm);
      }

      if ((fogBeaconStatic || fogBeaconGlow || fogBeamRotors) && fogModel.beaconPivot) {
        const piv = new THREE.Vector3(...fogModel.beaconPivot).applyQuaternion(q);
        const bSpot: RotorSpot = {
          x: cx + piv.x,
          y: fogBaseY + piv.y,
          z: cz + piv.z,
          tile: -1,
          phase: rand() * Math.PI * 2,
          speed: fogModel.beaconSpeed ?? 0.92,
          baseQuat: q.clone(),
          axis: new THREE.Vector3(0, 1, 0),
        };
        beaconSpots.push(bSpot);
        const bm = m.compose(p.set(bSpot.x, bSpot.y, bSpot.z), bSpot.baseQuat, s);
        fogBeaconStatic?.setMatrixAt(i, bm);
        fogBeaconGlow?.setMatrixAt(i, bm);
        fogBeamRotors?.setMatrixAt(i, bm);
      }
    });
    commitBatch(fogBatch, fog.length);
    if (fogSolidRotors) commit(fogSolidRotors, cloudSpots.length);
    if (fogVeilRotors) commit(fogVeilRotors, cloudSpots.length);
    if (fogBeaconStatic) commit(fogBeaconStatic, beaconSpots.length);
    if (fogBeaconGlow) commit(fogBeaconGlow, beaconSpots.length);
    if (fogBeamRotors) commit(fogBeamRotors, beaconSpots.length);
  } else {
    const fogMaterial = std(TERRAIN_COLORS[FOG_TERRAIN], { transparent: true, opacity: 0.55, roughness: 0.9 });
    const pads = instanced(fogPadGeometry, fogMaterial, fog.length);
    pads.castShadow = false;
    fog.forEach((t, i) => pads.setMatrixAt(i, m.makeTranslation(build.layout.tileXZ[t][0], -0.09, build.layout.tileXZ[t][1])));
    commit(pads, fog.length);
    build.group.add(pads);
    build.disposables.push(fogMaterial, pads);
  }
}

function addDecorations(build: BoardBuild, terrain: number[], spiceSet?: Set<number>) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  for (const [code, deco] of Object.entries(DECORATIONS)) {
    const numCode = Number(code);
    const hasSculptedTile = Boolean(build.models?.tiles[numCode]?.static);
    const tilesOfType = [...terrain.keys()].filter((i) => terrain[i] === numCode && !hasSculptedTile);
    const capacity = tilesOfType.length * deco.count;
    if (capacity === 0) continue;
    const mesh = instanced(deco.geometry, deco.material, capacity);
    const cap = deco.cap && instanced(deco.cap.geometry, deco.cap.material, capacity);
    let n = 0;
    for (const t of tilesOfType) {
      const rand = prng(t * 7919 + Number(code) * 104729);
      const [cx, cz] = build.layout.tileXZ[t];
      const offset = rand() * Math.PI * 2;
      const [rLo, rHi] = deco.radius ?? [0.42, 0.64];
      const baseY = deco.y ?? TOP;
      const hasSpiceTent = spiceSet?.has(t) ?? false;
      for (let k = 0; k < deco.count; k++) {
        const angle = offset + (k / deco.count) * Math.PI * 2 + (rand() - 0.5) * 0.6;
        const r = k === 0 && deco.radius ? rLo * 0.5 : rLo + rand() * (rHi - rLo);
        const sc = deco.scale[0] + rand() * (deco.scale[1] - deco.scale[0]);
        const dx = Math.cos(angle) * r;
        const dz = Math.sin(angle) * r;
        if (hasSpiceTent && Math.hypot(dx + 0.44, dz - 0.24) < 0.38) continue;
        q.setFromAxisAngle(up, rand() * Math.PI * 2);
        s.set(sc, sc * (deco.squash ?? 1), sc);
        m.compose(p.set(cx + dx, baseY, cz + dz), q, s);
        mesh.setMatrixAt(n, m);
        cap?.setMatrixAt(n, m);
        n++;
      }
    }
    commit(mesh, n);
    build.group.add(mesh);
    build.disposables.push(mesh);
    if (cap) {
      commit(cap, n);
      build.group.add(cap);
      build.disposables.push(cap);
    }
  }
}
