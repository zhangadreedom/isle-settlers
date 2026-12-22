// Scenery of the scenarios: the Golden River and its oasis, fishing grounds,
// pirate lairs, deep shoals and spice villages.

import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BoardBuild } from './board-build';
import { missionBadgeTexture } from './board-textures';
import { DESERT_TERRAIN, prng, TOP, WATER } from './constants';
import { commit, commitBatch, createLayeredBatch, instanced, setBatchAt } from './instancing';
import {
  box,
  leapingFishGeometry,
  oasisBankGeometry,
  oasisCrownGeometry,
  oasisPoolGeometry,
  oasisTrunkGeometry,
  riverBankGeometry,
  riverBendBankGeometry,
  riverBendWaterGeometry,
  riverRibbonGeometry,
  shoalPoolGeometry,
  shoalRippleGeometry,
  std,
} from './piece-geometry';
import type { HarborBannerSpot, RotorSpot } from './tile-motion';

/** Renders the Caravans mode Golden River (winding turquoise ribbon + golden shimmer banks) & Desert oasis. */
export function addGoldenRiver(build: BoardBuild, riverEdges: number[], terrain: number[]) {
  const valid = riverEdges.filter((e) => e >= 0 && e < build.layout.edgeXZ.length);
  if (!valid.length || !build.layout.topology) return;

  const bankMaterial = std(0xf2c64d, {
    metalness: 0.42,
    roughness: 0.34,
    emissive: 0x5c3e06,
  });
  const waterMaterial = std(0x1cc7d8, {
    metalness: 0.28,
    roughness: 0.2,
    emissive: 0x0b5260,
  });

  const banks = instanced(riverBankGeometry, bankMaterial, valid.length);
  const ribbons = instanced(riverRibbonGeometry, waterMaterial, valid.length);
  banks.castShadow = false;
  ribbons.castShadow = false;

  const vertexSet = new Set<number>();
  const ev = build.layout.topology.edgeVertices;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  valid.forEach((e, i) => {
    const spot = build.layout.edgeXZ[e];
    q.setFromAxisAngle(up, spot.angle);
    banks.setMatrixAt(i, m.compose(p.set(spot.x, TOP - 0.004, spot.z), q, s));
    ribbons.setMatrixAt(i, m.compose(p.set(spot.x, TOP + 0.012, spot.z), q, s));
    if (2 * e + 1 < ev.length) {
      vertexSet.add(ev[2 * e]);
      vertexSet.add(ev[2 * e + 1]);
    }
  });

  commit(banks, valid.length);
  commit(ribbons, valid.length);
  build.group.add(banks, ribbons);
  build.disposables.push(bankMaterial, waterMaterial, banks, ribbons);

  const bendVertices = [...vertexSet].filter((v) => v >= 0 && v < build.layout.vertexXZ.length);
  if (bendVertices.length) {
    const bendBanks = instanced(riverBendBankGeometry, bankMaterial, bendVertices.length);
    const bendWaters = instanced(riverBendWaterGeometry, waterMaterial, bendVertices.length);
    bendBanks.castShadow = false;
    bendWaters.castShadow = false;
    bendVertices.forEach((v, i) => {
      const [vx, vz] = build.layout.vertexXZ[v];
      bendBanks.setMatrixAt(i, m.makeTranslation(vx, TOP - 0.004, vz));
      bendWaters.setMatrixAt(i, m.makeTranslation(vx, TOP + 0.012, vz));
    });
    commit(bendBanks, bendVertices.length);
    commit(bendWaters, bendVertices.length);
    build.group.add(bendBanks, bendWaters);
    build.disposables.push(bendBanks, bendWaters);
  }

  const deserts = build.models?.tiles[DESERT_TERRAIN]?.static
    ? []
    : [...terrain.keys()].filter((t) => terrain[t] === DESERT_TERRAIN);
  if (deserts.length) {
    const trunkMat = std(0x7a4e2b, { roughness: 0.82 });
    const crownMat = std(0x2a8a46, { roughness: 0.68 });
    const oasisBanks = instanced(oasisBankGeometry, bankMaterial, deserts.length);
    const oasisPools = instanced(oasisPoolGeometry, waterMaterial, deserts.length);
    const palmsPerTile = 3;
    const trunks = instanced(oasisTrunkGeometry, trunkMat, deserts.length * palmsPerTile);
    const crowns = instanced(oasisCrownGeometry, crownMat, deserts.length * palmsPerTile);
    oasisBanks.castShadow = false;
    oasisPools.castShadow = false;

    const palmAngles = [2.15, 3.55, -1.35];
    let nPalms = 0;
    deserts.forEach((t, i) => {
      const [cx, cz] = build.layout.tileXZ[t];
      const ox = cx - 0.04;
      const oz = cz - 0.02;
      oasisBanks.setMatrixAt(i, m.makeTranslation(ox, TOP + 0.004, oz));
      oasisPools.setMatrixAt(i, m.makeTranslation(ox, TOP + 0.012, oz));

      palmAngles.forEach((ang, k) => {
        const r = 0.27 + (k % 2) * 0.03;
        const px = ox + Math.cos(ang) * r;
        const pz = oz + Math.sin(ang) * r;
        const sc = 0.92 + k * 0.08;
        q.setFromAxisAngle(up, -ang);
        s.set(sc, sc, sc);
        m.compose(p.set(px, TOP + 0.006, pz), q, s);
        trunks.setMatrixAt(nPalms, m);
        crowns.setMatrixAt(nPalms, m);
        nPalms++;
      });
    });

    commit(oasisBanks, deserts.length);
    commit(oasisPools, deserts.length);
    commit(trunks, nPalms);
    commit(crowns, nPalms);
    build.group.add(oasisBanks, oasisPools, trunks, crowns);
    build.disposables.push(trunkMat, crownMat, oasisBanks, oasisPools, trunks, crowns);
  }
}

/** Draws the fish of all shoals on the board; call it once every shoal is placed. */
export function addShoalFish(build: BoardBuild) {
  const shoalModel = build.models?.fishShoal;
  if (!shoalModel || !build.motion.shoalFishSpots.length) return;
  const goldCap = build.motion.shoalFishSpots.filter((s) => s.isGold).length;
  const silverCap = build.motion.shoalFishSpots.length - goldCap;
  if (shoalModel.fishGold && goldCap > 0) {
    build.motion.shoalFishGold = instanced(shoalModel.fishGold, build.materials.static, goldCap);
    build.group.add(build.motion.shoalFishGold);
    build.disposables.push(build.motion.shoalFishGold);
  }
  if (shoalModel.fishSilver && silverCap > 0) {
    build.motion.shoalFishSilver = instanced(shoalModel.fishSilver, build.materials.static, silverCap);
    build.group.add(build.motion.shoalFishSilver);
    build.disposables.push(build.motion.shoalFishSilver);
  }
}

/** Renders 3D coastal fishing shoals (emerald coral vortex, cork lantern buoy, leaping fish & `🐟 N` badge). */
export function addFishingGrounds(build: BoardBuild, fishingGrounds: { edge: number; number: number }[]) {
  const valid = fishingGrounds.filter((fg) => fg.edge >= 0 && fg.edge < build.layout.edgeXZ.length);
  if (!valid.length) return;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  const shoalModel = build.models?.fishShoal;
  if (shoalModel?.static) {
    const batch = createLayeredBatch(build.materials, shoalModel, valid.length, build.group, build.disposables);
    const shoalScale = 0.78;
    const baseY = -0.126;
    const harborDocks: [number, number][] = [];
    const activeHarbors = build.layout.data?.harbors ?? [];
    if (build.layout.topology) {
      const ev = build.layout.topology.edgeVertices;
      activeHarbors.forEach((_, slot) => {
        if (slot >= build.layout.topology!.harborEdges.length) return;
        const e = build.layout.topology!.harborEdges[slot];
        const [hox, hoz] = build.layout.harborOut[slot] ?? [0, 0];
        const a = build.layout.vertexXZ[ev[2 * e]];
        const b = build.layout.vertexXZ[ev[2 * e + 1]];
        if (a && b && (hox !== 0 || hoz !== 0)) {
          harborDocks.push([(a[0] + b[0]) / 2 + hox * 0.46, (a[1] + b[1]) / 2 + hoz * 0.46]);
        }
      });
    }
    let nShoals = 0;

    for (const fg of valid) {
      const spot = build.layout.edgeXZ[fg.edge];
      if (!spot) continue;
      let [ox, oz] = build.layout.edgeSeaward[fg.edge] ?? [0, 0];
      if (ox === 0 && oz === 0) {
        const d = Math.hypot(spot.x, spot.z);
        if (d > 1e-6) {
          ox = spot.x / d;
          oz = spot.z / d;
        }
      }
      let sx = spot.x + ox * 0.68;
      let sz = spot.z + oz * 0.68;
      // Keep coastal shoals clear of neighboring Hanseatic harbor piers in concave bays
      for (const [hx, hz] of harborDocks) {
        const dx = sx - hx;
        const dz = sz - hz;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.92 && dist > 1e-5) {
          const pushX = dx / dist + ox * 0.35;
          const pushZ = dz / dist + oz * 0.35;
          const pLen = Math.hypot(pushX, pushZ) || 1;
          sx = hx + (pushX / pLen) * 0.94;
          sz = hz + (pushZ / pLen) * 0.94;
        }
      }
      const yaw = spot.angle + fg.edge * 0.71;
      q.setFromAxisAngle(up, yaw);
      s.set(shoalScale, shoalScale, shoalScale);
      setBatchAt(batch, nShoals++, m.compose(p.set(sx, baseY, sz), q, s), color);
      build.motion.addShoalFish(sx, baseY, sz, yaw, shoalScale, (fg.edge * 0.23) % 1);

      const tex = build.textures.fishingGround(fg.number);
      const badgeMat = new THREE.SpriteMaterial({ map: tex, depthTest: true });
      const badge = new THREE.Sprite(badgeMat);
      build.signs.add(badge, 0.56, 0.56);
      badge.position.set(sx, baseY + 0.52, sz);
      build.group.add(badge);
      build.disposables.push(badgeMat);
    }

    commitBatch(batch, nShoals);
    return;
  }

  const poolMaterial = new THREE.MeshStandardMaterial({
    color: 0x1fc4d6,
    emissive: 0x0a4b58,
    roughness: 0.25,
    metalness: 0.2,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
  });
  const rippleMaterial = new THREE.MeshStandardMaterial({
    color: 0xc2f9ff,
    emissive: 0x3baec2,
    roughness: 0.2,
    metalness: 0.55,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const fishMaterial = std(0xdbe9f5, {
    metalness: 0.65,
    roughness: 0.22,
    emissive: 0x1e384a,
  });

  const pools = instanced(shoalPoolGeometry, poolMaterial, valid.length);
  const ripples = instanced(shoalRippleGeometry, rippleMaterial, valid.length);
  const fishes = instanced(leapingFishGeometry, fishMaterial, valid.length * 2);
  pools.castShadow = pools.receiveShadow = false;
  ripples.castShadow = ripples.receiveShadow = false;

  const surfaceY = -0.115;
  let nShoals = 0;
  let nFish = 0;

  for (const fg of valid) {
    const spot = build.layout.edgeXZ[fg.edge];
    if (!spot) continue;
    let [ox, oz] = build.layout.edgeSeaward[fg.edge] ?? [0, 0];
    if (ox === 0 && oz === 0) {
      const d = Math.hypot(spot.x, spot.z);
      if (d > 1e-6) {
        ox = spot.x / d;
        oz = spot.z / d;
      }
    }

    const sx = spot.x + ox * 0.62;
    const sz = spot.z + oz * 0.62;

    pools.setMatrixAt(nShoals, m.makeTranslation(sx, surfaceY, sz));
    ripples.setMatrixAt(nShoals, m.makeTranslation(sx, surfaceY + 0.006, sz));
    nShoals++;

    const tx = Math.cos(spot.angle);
    const tz = -Math.sin(spot.angle);

    euler.set(0, spot.angle + 0.28, -0.34);
    q.setFromEuler(euler);
    s.set(1, 1, 1);
    p.set(sx - tx * 0.1 + ox * 0.04, surfaceY + 0.11, sz - tz * 0.1 + oz * 0.04);
    fishes.setMatrixAt(nFish++, m.compose(p, q, s));

    euler.set(0, spot.angle + Math.PI - 0.24, -0.42);
    q.setFromEuler(euler);
    s.set(0.86, 0.86, 0.86);
    p.set(sx + tx * 0.11 - ox * 0.05, surfaceY + 0.085, sz + tz * 0.11 - oz * 0.05);
    fishes.setMatrixAt(nFish++, m.compose(p, q, s));

    const tex = build.textures.fishingGround(fg.number);
    const badgeMat = new THREE.SpriteMaterial({ map: tex, depthTest: true });
    const badge = new THREE.Sprite(badgeMat);
    build.signs.add(badge, 0.56, 0.56);
    badge.position.set(sx, surfaceY + 0.42, sz);
    build.group.add(badge);
    build.disposables.push(badgeMat);
  }

  commit(pools, nShoals);
  commit(ripples, nShoals);
  commit(fishes, nFish);
  build.group.add(pools, ripples, fishes);
  build.disposables.push(poolMaterial, rippleMaterial, fishMaterial, pools, ripples, fishes);
}

/** Explorers mode: menacing jagged sea-fortress reef, black bastion tower & `☠ 海盗巢` pennant. */
export function addPirateLairs(build: BoardBuild, pirateLairs: number[]) {
  const valid = [...new Set(pirateLairs)].filter((t) => t >= 0 && t < build.layout.tileXZ.length);
  if (!valid.length) return;

  const badgeTex = missionBadgeTexture('☠ 海盗巢', {
    silhouette: '#12070a',
    rimStart: '#e03131',
    rimEnd: '#9c141c',
    face: '#260c12',
    innerStroke: '#f0b429',
    ink: '#fff5eb',
  });
  const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, depthTest: true });

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const piv = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  const lairModel = build.models?.pirateLair;
  if (lairModel?.static) {
    const batch = createLayeredBatch(build.materials, lairModel, valid.length, build.group, build.disposables);
    const flags =
      lairModel.flagStatic &&
      instanced(lairModel.flagStatic, build.materials.static, valid.length);
    const lairBannerSpots: HarborBannerSpot[] = [];
    if (flags) {
      build.group.add(flags);
      build.disposables.push(flags);
      build.motion.bannerGroups.push({ mesh: flags, spots: lairBannerSpots });
    }

    const baseY = -0.125;
    valid.forEach((t, i) => {
      const [x, z] = build.layout.tileXZ[t];
      const rand = prng(t * 6151 + 911);
      const yaw = (rand() - 0.5) * 0.9;
      q.setFromAxisAngle(up, yaw);
      setBatchAt(batch, i, m.compose(p.set(x, baseY, z), q, s), color);

      if (flags) {
        piv.set(...lairModel.flagPivot).applyQuaternion(q);
        const fx = x + piv.x;
        const fy = baseY + piv.y;
        const fz = z + piv.z;
        lairBannerSpots.push({ x: fx, y: fy, z: fz, yaw, phase: t * 1.37 + 0.9 });
        flags.setMatrixAt(i, m.compose(p.set(fx, fy, fz), q, s));
      }

      // Watchtower brazier smoke rising above flame tip
      piv.set(-0.165, 0.71, -0.082).applyQuaternion(q);
      build.motion.smokeSpots.push({ x: x + piv.x, y: baseY + piv.y, z: z + piv.z, seed: t * 3.7 + 41 });

      const badge = new THREE.Sprite(badgeMat);
      build.signs.add(badge, 0.92, 0.46);
      badge.position.set(x, baseY + 0.98, z);
      build.group.add(badge);
    });

    commitBatch(batch, valid.length);
    if (flags) commit(flags, lairBannerSpots.length);
    build.disposables.push(badgeTex, badgeMat);
    return;
  }

  const reefGeom = mergeGeometries([
    new THREE.CylinderGeometry(0.42, 0.54, 0.14, 7).translate(0, -0.04, 0).toNonIndexed(),
    new THREE.ConeGeometry(0.14, 0.42, 5).rotateZ(0.16).translate(-0.27, 0.16, 0.14).toNonIndexed(),
    new THREE.ConeGeometry(0.12, 0.34, 5).rotateZ(-0.18).translate(0.29, 0.13, 0.12).toNonIndexed(),
    new THREE.ConeGeometry(0.13, 0.38, 5).rotateX(0.15).translate(0.06, 0.15, -0.3).toNonIndexed(),
    new THREE.CylinderGeometry(0.055, 0.13, 0.28, 5).rotateZ(0.12).translate(-0.22, 0.1, -0.22).toNonIndexed(),
    new THREE.ConeGeometry(0.11, 0.29, 5).rotateX(-0.16).translate(0.22, 0.1, -0.2).toNonIndexed(),
    new THREE.ConeGeometry(0.1, 0.25, 5).translate(-0.04, 0.09, 0.31).toNonIndexed(),
  ])!;

  const bastionGeom = mergeGeometries([
    new THREE.CylinderGeometry(0.21, 0.25, 0.14, 6).translate(0, 0.09, -0.02).toNonIndexed(),
    new THREE.CylinderGeometry(0.165, 0.195, 0.28, 6).translate(0, 0.28, -0.02).toNonIndexed(),
    new THREE.CylinderGeometry(0.195, 0.175, 0.06, 6).translate(0, 0.43, -0.02).toNonIndexed(),
    ...[0, 1, 2, 3, 4, 5].map((k) =>
      new THREE.BoxGeometry(0.065, 0.055, 0.045)
        .translate(0, 0.48, 0.165)
        .rotateY((k * Math.PI) / 3)
        .translate(0, 0, -0.02)
        .toNonIndexed(),
    ),
    new THREE.CylinderGeometry(0.013, 0.016, 0.3, 6).translate(0.03, 0.58, -0.02).toNonIndexed(),
  ])!;

  const pennantGeom = mergeGeometries([
    new THREE.CylinderGeometry(0.176, 0.18, 0.035, 6).translate(0, 0.34, -0.02).toNonIndexed(),
    box(0.16, 0.09, 0.018, 0.11, 0.67, -0.02),
    new THREE.ConeGeometry(0.045, 0.09, 4).rotateZ(-Math.PI / 2).translate(0.22, 0.67, -0.02).toNonIndexed(),
  ])!;

  const reefMat = std(0x272a34, { roughness: 0.9 });
  const bastionMat = std(0x14151b, { roughness: 0.68, metalness: 0.22 });
  const pennantMat = std(0xc92a2a, { roughness: 0.42, emissive: 0x610b10 });

  const reefs = instanced(reefGeom, reefMat, valid.length);
  const bastions = instanced(bastionGeom, bastionMat, valid.length);
  const pennants = instanced(pennantGeom, pennantMat, valid.length);

  valid.forEach((t, i) => {
    const [x, z] = build.layout.tileXZ[t];
    const rand = prng(t * 6151 + 911);
    q.setFromAxisAngle(up, (rand() - 0.5) * 0.9);
    m.compose(p.set(x, WATER, z), q, s);
    reefs.setMatrixAt(i, m);
    bastions.setMatrixAt(i, m);
    pennants.setMatrixAt(i, m);

    const badge = new THREE.Sprite(badgeMat);
    badge.scale.set(1.04, 0.52, 1);
    badge.position.set(x, WATER + 0.92, z);
    build.group.add(badge);
  });

  commit(reefs, valid.length);
  commit(bastions, valid.length);
  commit(pennants, valid.length);
  build.group.add(reefs, bastions, pennants);
  build.disposables.push(
    reefGeom,
    bastionGeom,
    pennantGeom,
    reefMat,
    bastionMat,
    pennantMat,
    reefs,
    bastions,
    pennants,
    badgeTex,
    badgeMat,
  );
}

/** Explorers mode: emerald coral shoal, cork lantern buoy, three leaping golden/silver fish & `🐟 远洋渔场`. */
export function addDeepShoals(build: BoardBuild, deepShoals: number[]) {
  const valid = [...new Set(deepShoals)].filter((t) => t >= 0 && t < build.layout.tileXZ.length);
  if (!valid.length) return;

  const badgeTex = missionBadgeTexture('🐟 远洋渔场', {
    silhouette: '#0d222b',
    rimStart: '#1fd6c8',
    rimEnd: '#f2be38',
    face: '#fbf6e8',
    innerStroke: '#12303d',
    ink: '#12303d',
  });
  const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, depthTest: true });

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  const shoalModel = build.models?.fishShoal;
  if (shoalModel?.static) {
    const batch = createLayeredBatch(build.materials, shoalModel, valid.length, build.group, build.disposables);
    const shoalScale = 1.05;
    const baseY = -0.125;

    valid.forEach((t, i) => {
      const [x, z] = build.layout.tileXZ[t];
      const yaw = (t * 1.17) % (Math.PI * 2);
      q.setFromAxisAngle(up, yaw);
      s.set(shoalScale, shoalScale, shoalScale);
      setBatchAt(batch, i, m.compose(p.set(x, baseY, z), q, s), color);
      build.motion.addShoalFish(x, baseY, z, yaw, shoalScale, (t * 0.31 + 0.14) % 1);

      const badge = new THREE.Sprite(badgeMat);
      build.signs.add(badge, 0.96, 0.48);
      badge.position.set(x, baseY + 0.6, z);
      build.group.add(badge);
    });

    commitBatch(batch, valid.length);
    build.disposables.push(badgeTex, badgeMat);
    return;
  }

  const poolGeom = new THREE.CircleGeometry(0.5, 24).rotateX(-Math.PI / 2).translate(0, -0.045, 0);
  const ringGeom = mergeGeometries([
    new THREE.RingGeometry(0.21, 0.27, 24).rotateX(-Math.PI / 2).translate(0, -0.038, 0).toNonIndexed(),
    new THREE.RingGeometry(0.39, 0.47, 28).rotateX(-Math.PI / 2).translate(0, -0.038, 0).toNonIndexed(),
  ])!;
  const fishGeom = leapingFishGeometry.clone();

  const poolMat = new THREE.MeshStandardMaterial({
    color: 0x16c9c9,
    emissive: 0x0a5661,
    roughness: 0.24,
    metalness: 0.25,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  });
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xf7cf4c,
    emissive: 0x2fa89c,
    roughness: 0.18,
    metalness: 0.62,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const fishMat = std(0xffffff, {
    metalness: 0.68,
    roughness: 0.2,
    emissive: 0x30260c,
  });

  const pools = instanced(poolGeom, poolMat, valid.length);
  const rings = instanced(ringGeom, ringMat, valid.length);
  const fishes = instanced(fishGeom, fishMat, valid.length * 3, true);
  pools.castShadow = pools.receiveShadow = false;
  rings.castShadow = rings.receiveShadow = false;

  const fishPalette = [0xffcf40, 0xe2effa, 0xf5a623] as const;
  const fishScales = [1.06, 0.94, 0.98] as const;
  const fishHeights = [0.125, 0.095, 0.11] as const;

  let nFish = 0;
  valid.forEach((t, i) => {
    const [x, z] = build.layout.tileXZ[t];
    pools.setMatrixAt(i, m.makeTranslation(x, WATER, z));
    rings.setMatrixAt(i, m.makeTranslation(x, WATER, z));

    const baseAng = (t * 1.17) % (Math.PI * 2);
    for (let k = 0; k < 3; k++) {
      const ang = baseAng + (k * Math.PI * 2) / 3;
      const r = 0.24;
      const fx = x + Math.cos(ang) * r;
      const fz = z + Math.sin(ang) * r;
      euler.set(0, -ang + Math.PI / 2, -0.38);
      q.setFromEuler(euler);
      const sc = fishScales[k];
      s.set(sc, sc, sc);
      p.set(fx, WATER + fishHeights[k], fz);
      fishes.setMatrixAt(nFish, m.compose(p, q, s));
      fishes.setColorAt(nFish, color.setHex(fishPalette[k]));
      nFish++;
    }

    const badge = new THREE.Sprite(badgeMat);
    badge.scale.set(1.08, 0.54, 1);
    badge.position.set(x, WATER + 0.52, z);
    build.group.add(badge);
  });

  commit(pools, valid.length);
  commit(rings, valid.length);
  commit(fishes, nFish);
  build.group.add(pools, rings, fishes);
  build.disposables.push(
    poolGeom,
    ringGeom,
    fishGeom,
    poolMat,
    ringMat,
    fishMat,
    pools,
    rings,
    fishes,
    badgeTex,
    badgeMat,
  );
}

/** Explorers mode: purple-gold silk dome Spice Pavilion, rotating astrolabe finial & `🏺 香料村` on outer land tiles. */
export function addSpiceIslands(build: BoardBuild, spiceIslands: number[]) {
  const valid = [...new Set(spiceIslands)].filter((t) => t >= 0 && t < build.layout.tileXZ.length);
  if (!valid.length) return;

  const badgeTex = missionBadgeTexture('🏺 香料村', {
    silhouette: '#1d0d2b',
    rimStart: '#9b4de8',
    rimEnd: '#f4b938',
    face: '#fdf5e6',
    innerStroke: '#3b1554',
    ink: '#3b1554',
  });
  const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, depthTest: true });

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const piv = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  const spiceModel = build.models?.spiceVillage;
  if (spiceModel?.static) {
    const batch = createLayeredBatch(build.materials, spiceModel, valid.length, build.group, build.disposables);
    const finials =
      spiceModel.rotor && instanced(spiceModel.rotor, build.materials.static, valid.length);
    const finialSpots: RotorSpot[] = [];
    if (finials) {
      build.group.add(finials);
      build.disposables.push(finials);
      build.motion.rotorGroups.push({ mesh: finials, spots: finialSpots });
    }

    const spiceY = TOP + 0.014;
    valid.forEach((t, i) => {
      const [x, z] = build.layout.tileXZ[t];
      const sx = x - 0.44;
      const sz = z + 0.24;
      const yaw = 0.28;
      q.setFromAxisAngle(up, yaw);
      setBatchAt(batch, i, m.compose(p.set(sx, spiceY, sz), q, s), color);

      if (finials && spiceModel.rotorPivot && spiceModel.rotorAxis) {
        piv.set(...spiceModel.rotorPivot).applyQuaternion(q);
        const axis = new THREE.Vector3(...spiceModel.rotorAxis).applyQuaternion(q).normalize();
        const fSpot: RotorSpot = {
          x: sx + piv.x,
          y: spiceY + piv.y,
          z: sz + piv.z,
          tile: t,
          phase: t * 1.29,
          speed: spiceModel.rotorSpeed ?? 0.85,
          baseQuat: q.clone(),
          axis,
        };
        finialSpots.push(fSpot);
        finials.setMatrixAt(i, m.compose(p.set(fSpot.x, fSpot.y, fSpot.z), fSpot.baseQuat, s));
      }

      // Brass censer incense smoke rising beside the spice merchant pavilion
      piv.set(-0.162, 0.148, 0.075).applyQuaternion(q);
      build.motion.smokeSpots.push({ x: sx + piv.x, y: spiceY + piv.y, z: sz + piv.z, seed: t * 2.9 + 53 });

      const badge = new THREE.Sprite(badgeMat);
      build.signs.add(badge, 0.92, 0.46);
      badge.position.set(sx, spiceY + 0.72, sz);
      build.group.add(badge);
    });

    commitBatch(batch, valid.length);
    if (finials) commit(finials, finialSpots.length);
    build.disposables.push(badgeTex, badgeMat);
    return;
  }

  const canopyGeom = mergeGeometries([
    new THREE.CylinderGeometry(0.165, 0.19, 0.13, 6).translate(0, 0.065, 0).toNonIndexed(),
    new THREE.ConeGeometry(0.21, 0.21, 6).translate(0, 0.235, 0).toNonIndexed(),
  ])!;

  const goldGeom = mergeGeometries([
    new THREE.CylinderGeometry(0.202, 0.208, 0.028, 6).translate(0, 0.132, 0).toNonIndexed(),
    ...[0, 1, 2, 3, 4, 5].map((k) =>
      new THREE.BoxGeometry(0.036, 0.3, 0.018)
        .rotateX(-0.79)
        .translate(0, 0.235, 0.107)
        .rotateY((k * Math.PI) / 3)
        .toNonIndexed(),
    ),
    new THREE.BoxGeometry(0.13, 0.016, 0.09).rotateX(0.28).translate(0, 0.125, 0.19).toNonIndexed(),
    new THREE.OctahedronGeometry(0.042, 0).translate(0, 0.37, 0),
  ])!;

  const cratesGeom = mergeGeometries([
    box(0.085, 0.065, 0.085, -0.155, 0.0325, 0.135),
    new THREE.BoxGeometry(0.072, 0.056, 0.072).rotateY(0.35).translate(-0.15, 0.093, 0.13).toNonIndexed(),
    box(0.078, 0.058, 0.078, 0.145, 0.029, 0.145),
    new THREE.CylinderGeometry(0.034, 0.042, 0.078, 7).translate(-0.205, 0.039, 0.04).toNonIndexed(),
  ])!;

  const canopyMat = std(0x7b2cbf, { roughness: 0.65, emissive: 0x24093d });
  const goldMat = std(0xf4b938, { metalness: 0.36, roughness: 0.36, emissive: 0x4d3100 });
  const cratesMat = std(0x9e6332, { roughness: 0.8 });

  const canopies = instanced(canopyGeom, canopyMat, valid.length);
  const golds = instanced(goldGeom, goldMat, valid.length);
  const crates = instanced(cratesGeom, cratesMat, valid.length);

  valid.forEach((t, i) => {
    const [x, z] = build.layout.tileXZ[t];
    const sx = x - 0.44;
    const sz = z + 0.24;
    q.setFromAxisAngle(up, 0.28);
    m.compose(p.set(sx, TOP, sz), q, s);
    canopies.setMatrixAt(i, m);
    golds.setMatrixAt(i, m);
    crates.setMatrixAt(i, m);

    const badge = new THREE.Sprite(badgeMat);
    badge.scale.set(1.02, 0.51, 1);
    badge.position.set(sx, TOP + 0.58, sz);
    build.group.add(badge);
  });

  commit(canopies, valid.length);
  commit(golds, valid.length);
  commit(crates, valid.length);
  build.group.add(canopies, golds, crates);
  build.disposables.push(
    canopyGeom,
    goldGeom,
    cratesGeom,
    canopyMat,
    goldMat,
    cratesMat,
    canopies,
    golds,
    crates,
    badgeTex,
    badgeMat,
  );
}
