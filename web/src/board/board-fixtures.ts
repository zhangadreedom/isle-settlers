// Fixtures of every board: the wooden frame, the number tokens and the harbors.

import * as THREE from 'three/webgpu';
import type { BoardBuild } from './board-build';
import { TOP, WATER } from './constants';
import { commit, commitBatch, createLayeredBatch, instanced, setBatchAt } from './instancing';
import { harborSignPostGeometry, labelGeometry, sculptedDialLabelGeometry, std, tokenGeometry } from './piece-geometry';
import type { HarborBannerSpot, RotorSpot } from './tile-motion';

/** Assembles `Prop_BoardFrame` (`Frame_Straight`, `Frame_Joint`, `Frame_Compass`, `Frame_CompassNeedle`) around the 1-hex moat perimeter. */
export function addBoardFrame(build: BoardBuild) {
  if (!build.layout.frameEdges.length) return;
  const frameModel = build.models?.boardFrame;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const vTmp = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  if (!frameModel) {
    // Lightweight procedural walnut & brass moat frame fallback (first paint & `dist-embed` offline mode)
    const beamGeo = new THREE.BoxGeometry(1.02, 0.095, 0.22);
    const postGeo = new THREE.CylinderGeometry(0.145, 0.16, 0.125, 8);
    const capGeo = new THREE.CylinderGeometry(0.095, 0.11, 0.035, 8);
    const woodMat = std(0x9c6d42, { roughness: 0.46, metalness: 0.08 });
    const brassMat = std(0xdca84a, { roughness: 0.28, metalness: 0.82 });
    const beams = instanced(beamGeo, woodMat, build.layout.frameEdges.length);
    const posts = instanced(postGeo, woodMat, build.layout.frameJoints.length);
    const caps = instanced(capGeo, brassMat, build.layout.frameJoints.length);
    build.layout.frameEdges.forEach((fe, idx) => {
      q.setFromAxisAngle(up, fe.yaw);
      beams.setMatrixAt(idx, m.compose(p.set(fe.mx + fe.nx * 0.08, -0.102, fe.mz + fe.nz * 0.08), q, s));
    });
    build.layout.frameJoints.forEach((jv, idx) => {
      q.setFromAxisAngle(up, jv.yaw);
      posts.setMatrixAt(idx, m.compose(p.set(jv.x + jv.nx * 0.06, -0.092, jv.z + jv.nz * 0.06), q, s));
      caps.setMatrixAt(idx, m.compose(p.set(jv.x + jv.nx * 0.06, -0.022, jv.z + jv.nz * 0.06), q, s));
    });
    commit(beams, build.layout.frameEdges.length);
    commit(posts, build.layout.frameJoints.length);
    commit(caps, build.layout.frameJoints.length);
    build.group.add(beams, posts, caps);
    build.disposables.push(beamGeo, postGeo, capGeo, woodMat, brassMat, beams, posts, caps);
    return;
  }

  const straightBbox = frameModel.straight.static?.boundingBox ?? null;
  const minY = straightBbox ? straightBbox.min.y : -0.04;
  const frameY = minY >= -0.005 ? -0.085 - minY : WATER;

  if (frameModel.straight.static || frameModel.straight.glow || frameModel.straight.veil) {
    const straightBatch = createLayeredBatch(
      build.materials,
      frameModel.straight,
      build.layout.frameEdges.length,
      build.group,
      build.disposables,
    );
    build.layout.frameEdges.forEach((fe, idx) => {
      q.setFromAxisAngle(up, fe.yaw);
      setBatchAt(straightBatch, idx, m.compose(p.set(fe.mx, frameY, fe.mz), q, s), color);
    });
    commitBatch(straightBatch, build.layout.frameEdges.length);
  }

  const compassSet = new Set(build.layout.frameCompassIndices);
  const compassBbox = frameModel.compass.static?.boundingBox ?? null;
  const jointBbox = frameModel.joint.static?.boundingBox ?? null;
  // Keep `Frame_Joint` under `Frame_Compass` only when compass is a top-mounted bezel rather than a full corner block
  const keepJointUnderCompass =
    !frameModel.compass.static ||
    Boolean(compassBbox && jointBbox && compassBbox.min.y > jointBbox.min.y + (jointBbox.max.y - jointBbox.min.y) * 0.55);

  if (frameModel.joint.static || frameModel.joint.glow || frameModel.joint.coolglow) {
    const jointVertices = keepJointUnderCompass
      ? build.layout.frameJoints
      : build.layout.frameJoints.filter((_, idx) => !compassSet.has(idx));
    if (jointVertices.length) {
      const jointBatch = createLayeredBatch(
        build.materials,
        frameModel.joint,
        jointVertices.length,
        build.group,
        build.disposables,
      );
      jointVertices.forEach((jv, idx) => {
        q.setFromAxisAngle(up, jv.yaw);
        setBatchAt(jointBatch, idx, m.compose(p.set(jv.x, frameY, jv.z), q, s), color);
      });
      commitBatch(jointBatch, jointVertices.length);
    }
  }

  if ((frameModel.compass.static || frameModel.compass.glow) && build.layout.frameCompassIndices.length) {
    const compassBatch = createLayeredBatch(
      build.materials,
      frameModel.compass,
      build.layout.frameCompassIndices.length,
      build.group,
      build.disposables,
    );
    const hasNeedle = Boolean(frameModel.needle.static || frameModel.needle.glow);
    if (hasNeedle) {
      build.motion.compassNeedles = createLayeredBatch(
        build.materials,
        frameModel.needle,
        build.layout.frameCompassIndices.length,
        build.group,
        build.disposables,
      );
    }

    build.layout.frameCompassIndices.forEach((vIdx, idx) => {
      const cv = build.layout.frameJoints[vIdx];
      if (!cv) return;
      q.identity();
      setBatchAt(compassBatch, idx, m.compose(p.set(cv.x, frameY, cv.z), q, s), color);

      if (build.motion.compassNeedles) {
        vTmp.set(frameModel.needleOffset[0], frameModel.needleOffset[1], frameModel.needleOffset[2]);
        const nx = cv.x + vTmp.x;
        const ny = frameY + vTmp.y;
        const nz = cv.z + vTmp.z;
        build.motion.compassNeedleSpots.push({ x: nx, y: ny, z: nz, phase: idx * 1.65 + 0.4 });
        setBatchAt(build.motion.compassNeedles, idx, m.compose(p.set(nx, ny, nz), q, s), color);
      }
    });
    commitBatch(compassBatch, build.layout.frameCompassIndices.length);
    if (build.motion.compassNeedles) {
      commitBatch(build.motion.compassNeedles, build.motion.compassNeedleSpots.length);
    }
  }
}

export function addNumberTokens(build: BoardBuild, numbers: number[], terrain: number[]) {
  const tokenModels = build.models?.numberTokens;
  const hasSculptedTokens = Boolean(tokenModels?.std.static || tokenModels?.high.static);

  if (hasSculptedTokens && tokenModels) {
    const stdSpots: [number, number][] = [];
    const highSpots: [number, number][] = [];
    numbers.forEach((n, i) => {
      if (n === 0) return;
      const [x, z] = build.layout.tileXZ[i];
      if (n === 6 || n === 8) highSpots.push([x, z]);
      else stdSpots.push([x, z]);
    });

    const tokenScale = 1.11;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(tokenScale, tokenScale, tokenScale);
    const p = new THREE.Vector3();
    const color = new THREE.Color();

    if (stdSpots.length && (tokenModels.std.static || tokenModels.std.glow)) {
      const stdBatch = createLayeredBatch(
        build.materials,
        tokenModels.std,
        stdSpots.length,
        build.group,
        build.disposables,
      );
      stdSpots.forEach(([x, z], idx) => {
        setBatchAt(stdBatch, idx, m.compose(p.set(x, TOP, z), q, s), color);
      });
      commitBatch(stdBatch, stdSpots.length);
    }

    if (highSpots.length && (tokenModels.high.static || tokenModels.high.glow)) {
      const highBatch = createLayeredBatch(
        build.materials,
        tokenModels.high,
        highSpots.length,
        build.group,
        build.disposables,
      );
      highSpots.forEach(([x, z], idx) => {
        setBatchAt(highBatch, idx, m.compose(p.set(x, TOP, z), q, s), color);
      });
      commitBatch(highBatch, highSpots.length);
    }

    numbers.forEach((n, i) => {
      if (n === 0) return;
      const [x, z] = build.layout.tileXZ[i];
      const tCode = build.colorblind ? terrain[i] : undefined;
      const tex = build.textures.number(n, tCode);
      const labelMaterial = new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        roughness: 0.54,
        depthWrite: false,
      });
      const dialY = TOP + (n === 6 || n === 8 ? 0.0518 : 0.0478) * tokenScale + 0.0012;
      const label = new THREE.Mesh(sculptedDialLabelGeometry, labelMaterial);
      label.position.set(x, dialY, z);
      build.group.add(label);
      build.disposables.push(labelMaterial);
    });
    return;
  }

  const discMaterial = std(0xf3ead2, { roughness: 0.7 });
  build.disposables.push(discMaterial);
  numbers.forEach((n, i) => {
    if (n === 0) return;
    const [x, z] = build.layout.tileXZ[i];
    const disc = new THREE.Mesh(tokenGeometry, discMaterial);
    disc.position.set(x, TOP + 0.025, z);
    disc.castShadow = true;
    const tCode = build.colorblind ? terrain[i] : undefined;
    const tex = build.textures.number(n, tCode);
    const labelMaterial = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.7 });
    const label = new THREE.Mesh(labelGeometry, labelMaterial);
    label.position.set(x, TOP + 0.052, z);
    build.group.add(disc, label);
    build.disposables.push(labelMaterial);
  });
}

export function addHarbors(build: BoardBuild, harbors: number[]) {
  if (!harbors.length || !build.layout.topology) return;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const topology = build.layout.topology;
  const ev = topology.edgeVertices;

  const harborModel = build.models?.harbor;
  if (harborModel?.static) {
    const batch = createLayeredBatch(build.materials, harborModel, harbors.length, build.group, build.disposables);
    const banners =
      harborModel.flagStatic &&
      instanced(harborModel.flagStatic, build.materials.static, harbors.length);
    const harborBannerSpots: HarborBannerSpot[] = [];
    if (banners) {
      build.group.add(banners);
      build.disposables.push(banners);
      build.motion.bannerGroups.push({ mesh: banners, spots: harborBannerSpots });
    }
    const beaconStatic =
      harborModel.beaconStatic &&
      instanced(harborModel.beaconStatic, build.materials.static, harbors.length);
    const beaconGlow =
      harborModel.beaconGlow &&
      instanced(harborModel.beaconGlow, build.materials.glow, harbors.length);
    const harborBeaconSpots: RotorSpot[] = [];
    if (beaconStatic) {
      build.group.add(beaconStatic);
      build.disposables.push(beaconStatic);
      build.motion.rotorGroups.push({ mesh: beaconStatic, spots: harborBeaconSpots });
    }
    if (beaconGlow) {
      beaconGlow.castShadow = false;
      build.group.add(beaconGlow);
      build.disposables.push(beaconGlow);
      build.motion.rotorGroups.push({ mesh: beaconGlow, spots: harborBeaconSpots });
    }
    const skiffs =
      harborModel.skiffStatic &&
      instanced(harborModel.skiffStatic, build.materials.static, harbors.length);
    if (skiffs) {
      build.group.add(skiffs);
      build.disposables.push(skiffs);
      build.motion.harborSkiffs = skiffs;
    }

    const signPostMat = std(0xc5933c, { roughness: 0.28, metalness: 0.82 });
    const signPosts = instanced(harborSignPostGeometry, signPostMat, Math.max(1, harbors.length));
    build.group.add(signPosts);
    build.disposables.push(signPostMat, signPosts);

    const piv = new THREE.Vector3();
    const qIdentity = new THREE.Quaternion();
    let nProps = 0;
    s.set(1, 1, 1);
    harbors.forEach((code, slot) => {
      if (slot >= topology.harborEdges.length) return;
      const e = topology.harborEdges[slot];
      if (2 * e + 1 >= ev.length) return;
      const [ox, oz] = build.layout.harborOut[slot] ?? [0, 0];
      if (ox === 0 && oz === 0) return;
      const a = build.layout.vertexXZ[ev[2 * e]];
      const b = build.layout.vertexXZ[ev[2 * e + 1]];
      if (!a || !b) return;
      const mx = (a[0] + b[0]) / 2;
      const mz = (a[1] + b[1]) / 2;
      // Twin V-splayed shore walkways span z=+0.452, x=+-0.446 -> dock at +0.46 seaward locks flush onto both hex vertices!
      const dock: [number, number] = [mx + ox * 0.46, mz + oz * 0.46];
      build.layout.harborDockXZ[slot] = dock;
      const dockY = -0.02;
      const yaw = Math.atan2(-ox, -oz);
      q.setFromAxisAngle(up, yaw);
      setBatchAt(batch, nProps, m.compose(p.set(dock[0], dockY, dock[1]), q, s), color);

      if (banners) {
        piv.set(...harborModel.flagPivot).applyQuaternion(q);
        const bx = dock[0] + piv.x;
        const by = dockY + piv.y;
        const bz = dock[1] + piv.z;
        harborBannerSpots.push({ x: bx, y: by, z: bz, yaw, phase: slot * 1.47 + 0.4 });
        banners.setMatrixAt(nProps, m.compose(p.set(bx, by, bz), q, s));
      }

      if ((beaconStatic || beaconGlow) && harborModel.beaconPivot) {
        piv.set(...harborModel.beaconPivot).applyQuaternion(q);
        const bSpot: RotorSpot = {
          x: dock[0] + piv.x,
          y: dockY + piv.y,
          z: dock[1] + piv.z,
          tile: -1,
          phase: slot * 1.93 + 0.8,
          speed: harborModel.beaconSpeed ?? 1.15,
          baseQuat: q.clone(),
          axis: new THREE.Vector3(0, 1, 0),
        };
        harborBeaconSpots.push(bSpot);
        const bm = m.compose(p.set(bSpot.x, bSpot.y, bSpot.z), bSpot.baseQuat, s);
        beaconStatic?.setMatrixAt(nProps, bm);
        beaconGlow?.setMatrixAt(nProps, bm);
      }

      if (skiffs && harborModel.skiffPivot) {
        piv.set(...harborModel.skiffPivot).applyQuaternion(q);
        const sx = dock[0] + piv.x;
        const sy = dockY + piv.y;
        const sz = dock[1] + piv.z;
        build.motion.harborSkiffSpots.push({ x: sx, y: sy, z: sz, yaw, phase: slot * 2.11 + 0.3 });
        skiffs.setMatrixAt(nProps, m.compose(p.set(sx, sy, sz), q, s));
      }

      // Customs warehouse brick chimney hearth smoke
      piv.set(-0.168, 0.566, 0.142).applyQuaternion(q);
      build.motion.smokeSpots.push({
        x: dock[0] + piv.x,
        y: dockY + piv.y,
        z: dock[1] + piv.z,
        seed: slot * 4.3 + 31,
      });

      // Mount harbor medallion on an aged-brass standard over the low customs gable (x=-0.11, z=-0.18),
      // keeping 0.33m lateral clearance from the +0.22 lighthouse spire so y=0.78 never floats in mid-air!
      piv.set(-0.11, 0, -0.18).applyQuaternion(q);
      const signX = dock[0] + piv.x;
      const signZ = dock[1] + piv.z;
      signPosts.setMatrixAt(nProps, m.compose(p.set(signX, 0.52, signZ), qIdentity, s));

      nProps++;

      const tex = build.textures.harbor(code);
      const mat = new THREE.SpriteMaterial({ map: tex, depthTest: true });
      const label = new THREE.Sprite(mat);
      build.signs.add(label, 0.52, 0.52);
      label.position.set(signX, 0.78, signZ);
      build.group.add(label);
      build.disposables.push(mat);
    });
    commitBatch(batch, nProps);
    commit(signPosts, nProps);
    if (banners) commit(banners, harborBannerSpots.length);
    if (beaconStatic) commit(beaconStatic, harborBeaconSpots.length);
    if (beaconGlow) commit(beaconGlow, harborBeaconSpots.length);
    if (skiffs) commit(skiffs, build.motion.harborSkiffSpots.length);
    return;
  }

  const plankMaterial = std(0x8a5a35);
  const planks = instanced(new THREE.BoxGeometry(1, 0.055, 0.11), plankMaterial, Math.max(1, harbors.length * 2));
  const docks = instanced(new THREE.BoxGeometry(0.38, 0.09, 0.38), plankMaterial, Math.max(1, harbors.length));
  build.disposables.push(plankMaterial, planks, docks, planks.geometry, docks.geometry);

  let nDocks = 0;
  let nPlanks = 0;
  harbors.forEach((code, slot) => {
    if (slot >= topology.harborEdges.length) return;
    const e = topology.harborEdges[slot];
    if (2 * e + 1 >= ev.length) return;
    const [ox, oz] = build.layout.harborOut[slot] ?? [0, 0];
    if (ox === 0 && oz === 0) return;
    const a = build.layout.vertexXZ[ev[2 * e]];
    const b = build.layout.vertexXZ[ev[2 * e + 1]];
    if (!a || !b) return;
    const mx = (a[0] + b[0]) / 2;
    const mz = (a[1] + b[1]) / 2;
    const dock: [number, number] = [mx + ox * 0.52, mz + oz * 0.52];
    build.layout.harborDockXZ[slot] = dock;
    docks.setMatrixAt(nDocks++, m.makeTranslation(dock[0], -0.015, dock[1]));
    for (const v of [a, b]) {
      const dx = dock[0] - v[0];
      const dz = dock[1] - v[1];
      q.setFromAxisAngle(up, -Math.atan2(dz, dx));
      s.set(Math.hypot(dx, dz), 1, 1);
      planks.setMatrixAt(nPlanks++, m.compose(p.set((v[0] + dock[0]) / 2, 0.025, (v[1] + dock[1]) / 2), q, s));
    }
    const tex = build.textures.harbor(code);
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: true });
    const label = new THREE.Sprite(mat);
    build.signs.add(label, 0.54, 0.54);
    label.position.set(dock[0], 0.44, dock[1]);
    build.group.add(label);
    build.disposables.push(mat);
  });
  commit(planks, nPlanks);
  commit(docks, nDocks);
  build.group.add(planks, docks);
}
