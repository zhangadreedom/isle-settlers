import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  attribute,
  clamp,
  cos,
  max,
  normalGeometry,
  normalLocal,
  positionGeometry,
  positionLocal,
  sin,
  step,
  vec3,
} from 'three/tsl';
import type { SheepArcSpec } from './models';

// Exact Three.js Y-up local sheep joint pivots (converted from Blender Z-up SHEEP_JOINTS: (x, z, -y))
const HIP_FL = [-0.024, 0.056, -0.034] as const;
const KNEE_FL = [-0.024, 0.028, -0.036] as const;
const HIP_FR = [0.024, 0.056, -0.034] as const;
const KNEE_FR = [0.024, 0.028, -0.036] as const;
const HIP_BL = [-0.025, 0.058, 0.036] as const;
const KNEE_BL = [-0.025, 0.029, 0.042] as const;
const HIP_BR = [0.025, 0.058, 0.036] as const;
const KNEE_BR = [0.025, 0.029, 0.042] as const;
const PIV_HEAD = [0.0, 0.088, -0.046] as const;
const PIV_TAIL = [0.0, 0.078, 0.058] as const;
const PIV_BELL = [0.0, 0.066, -0.062] as const;

function sstep(e0: number, e1: number, x: number): number {
  const d = e1 - e0;
  if (Math.abs(d) < 1e-8) return x >= e0 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - e0) / d));
  return t * t * (3 - 2 * t);
}

/**
 * Computes seam-welded, Laplacian-smoothed multi-joint bone weights on the rest-pose
 * sheep geometry (`aSheepUp`, `aSheepLo`, `aSheepEx`) at load time with zero GLB byte cost.
 */
export function attachSheepSkinAttributes(geom: THREE.BufferGeometry): void {
  const pos = geom.getAttribute('position');
  if (!pos) return;
  const n = pos.count;

  // 1. Spatial weld within 1.2mm so material-split seam vertices deform identically (0 cracks)
  const cellMap = new Map<string, number>();
  const vertToNode = new Int32Array(n);
  const nodeCoords: [number, number, number][] = [];
  const invCell = 1 / 0.0012;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = `${Math.round(x * invCell)},${Math.round(y * invCell)},${Math.round(z * invCell)}`;
    let nid = cellMap.get(key);
    if (nid === undefined) {
      nid = nodeCoords.length;
      cellMap.set(key, nid);
      nodeCoords.push([x, y, z]);
    }
    vertToNode[i] = nid;
  }

  const m = nodeCoords.length;
  const adj: Set<number>[] = Array.from({ length: m }, () => new Set<number>());
  const idx = geom.getIndex();
  const triCount = idx ? idx.count / 3 : n / 3;
  for (let t = 0; t < triCount; t++) {
    const a = vertToNode[idx ? idx.getX(t * 3) : t * 3];
    const b = vertToNode[idx ? idx.getX(t * 3 + 1) : t * 3 + 1];
    const c = vertToNode[idx ? idx.getX(t * 3 + 2) : t * 3 + 2];
    if (a !== b) { adj[a].add(b); adj[b].add(a); }
    if (b !== c) { adj[b].add(c); adj[c].add(b); }
    if (c !== a) { adj[c].add(a); adj[a].add(c); }
  }

  // 10 smoothed channels: [FL_up, FR_up, BL_up, BR_up, FL_lo, FR_lo, BL_lo, BR_lo, Head, Tail] + rigid Bell/spine
  let W = new Float32Array(m * 10);
  const bellW = new Float32Array(m);
  const spineS = new Float32Array(m);
  const pinned = new Uint8Array(m);

  for (let u = 0; u < m; u++) {
    const [x, y, z] = nodeCoords[u];
    const o = u * 10;
    spineS[u] = Math.max(-1, Math.min(1, -z / 0.052));
    if (z < -0.053 && y >= 0.046 && y <= 0.070 && Math.abs(x) < 0.013) {
      bellW[u] = 1;
      pinned[u] = 1;
      continue;
    }
    if ((z < -0.036 && y > 0.082) || y > 0.103 || z < -0.064) {
      W[o + 8] = Math.max(sstep(-0.034, -0.050, z) * sstep(0.076, 0.090, y), sstep(0.098, 0.108, y));
      if (y > 0.105 || z < -0.068) pinned[u] = 1;
    } else if (z > 0.050 && y > 0.054 && Math.abs(x) < 0.022) {
      W[o + 9] = sstep(0.050, 0.062, z);
    } else if (y < 0.064 && (Math.abs(x) > 0.008 || y < 0.047)) {
      const isF = z < 0;
      const legIdx = (isF ? 0 : 2) + (x < 0 ? 0 : 1);
      const zh = isF ? 0.056 : 0.058;
      const zk = isF ? 0.028 : 0.029;
      const ul = sstep(zh + 0.008, zh - 0.014, y) * (y > 0.044 ? sstep(0.007, 0.016, Math.abs(x)) : 1);
      const uk = sstep(zk + 0.009, zk - 0.009, y);
      W[o + legIdx] = ul;
      W[o + 4 + legIdx] = ul * uk;
      if (y < 0.013) pinned[u] = 1;
    }
  }

  for (let pass = 0; pass < 5; pass++) {
    const nxt = new Float32Array(W);
    for (let u = 0; u < m; u++) {
      if (pinned[u] || adj[u].size === 0) continue;
      const o = u * 10;
      const inv = 0.46 / adj[u].size;
      for (let c = 0; c < 10; c++) nxt[o + c] = W[o + c] * 0.54;
      for (const nb of adj[u]) {
        const no = nb * 10;
        for (let c = 0; c < 10; c++) nxt[o + c] += W[no + c] * inv;
      }
    }
    W = nxt;
  }

  // Interleave [aSheepUp (vec4), aSheepLoEx (vec4)] into ONE vertex buffer (well within WebGPU's 8-buffer limit)
  const skinStride = 8;
  const skinBuf = new THREE.InterleavedBuffer(new Float32Array(n * skinStride), skinStride);
  for (let i = 0; i < n; i++) {
    const u = vertToNode[i];
    const o = u * 10;
    const base = i * skinStride;
    skinBuf.array[base] = W[o];
    skinBuf.array[base + 1] = W[o + 1];
    skinBuf.array[base + 2] = W[o + 2];
    skinBuf.array[base + 3] = W[o + 3];
    // Lower legs are 4 spatially disjoint tubes (routed by sign of x, z in shader); bell is flagged via > 1.5
    skinBuf.array[base + 4] = W[o + 4] + W[o + 5] + W[o + 6] + W[o + 7];
    skinBuf.array[base + 5] = W[o + 8];
    skinBuf.array[base + 6] = W[o + 9];
    skinBuf.array[base + 7] = bellW[u] > 0.5 ? 2.0 : spineS[u];
  }
  geom.setAttribute('aSheepUp', new THREE.InterleavedBufferAttribute(skinBuf, 4, 0));
  geom.setAttribute('aSheepLoEx', new THREE.InterleavedBufferAttribute(skinBuf, 4, 4));
}

export function createSheepNodeMaterial(): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });

  type FloatNode = THREE.Node<'float'>;
  type Vec3Node = THREE.Node<'vec3'>;
  type Vec4Node = THREE.Node<'vec4'>;

  const rxVec = (v: Vec3Node, a: FloatNode): Vec3Node => {
    const c = cos(a), s = sin(a);
    return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c)));
  };
  const ryVec = (v: Vec3Node, a: FloatNode): Vec3Node => {
    const c = cos(a), s = sin(a);
    return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
  };

  const computeAngles = (gait: Vec4Node) => {
    const phi = gait.x, runEnv = gait.y, bmix = gait.z, turnSigned = gait.w;
    const turnEnv = abs(turnSigned);
    const amp = bmix.mul(0.14).add(0.76).mul(runEnv);
    const legPair = (phB: FloatNode, phT: FloatNode, kFold: number, turnSign: number) => {
      const sw = sin(phB).mul(bmix).add(sin(phT).mul(bmix.oneMinus()));
      const vel = cos(phB).mul(bmix).add(cos(phT).mul(bmix.oneMinus()));
      const vPos = clamp(vel, 0.0, 1.0);
      // Polynomial knee-tuck curve (replaces pow(0, 0.78) which is undefined/NaN in WGSL on mobile GPUs!)
      const tuck = vPos.mul(vPos.mul(-0.22).add(1.22));
      const tPh = turnSign > 0 ? phi : phi.add(Math.PI);
      const up = amp.mul(sw).add(turnEnv.mul(0.46).mul(sin(tPh)));
      const lo = tuck.mul(-kFold).mul(runEnv).add(max(cos(tPh), 0.0).mul(-0.72).mul(turnEnv));
      return [up, lo] as const;
    };
    const [flU, flL] = legPair(phi.sub(0.52), phi, 1.12, 1);
    const [frU, frL] = legPair(phi.add(0.36), phi.add(Math.PI), 1.12, -1);
    const [blU, blL] = legPair(phi.add(Math.PI - 0.44), phi.add(Math.PI), 0.92, -1);
    const [brU, brL] = legPair(phi.add(Math.PI + 0.38), phi, 0.92, 1);
    const headRx = runEnv.mul(0.10).sub(sin(phi.sub(0.2)).mul(0.24).mul(runEnv)).sub(turnEnv.mul(0.12));
    const headRy = turnSigned.mul(0.32);
    const tailRx = runEnv.mul(0.30).sub(cos(phi).mul(0.30).mul(runEnv)).add(turnEnv.mul(0.18));
    const bellRx = cos(phi.sub(0.35)).mul(-0.42).mul(runEnv).add(sin(phi).mul(0.18).mul(turnEnv));
    const spArch = cos(phi).mul(0.0085).mul(runEnv);
    return { flU, flL, frU, frL, blU, blL, brU, brL, headRx, headRy, tailRx, bellRx, spArch };
  };

  // NOTE: In Three.js NodeMaterial.setupPosition, `instancedMesh` runs BEFORE `positionNode`.
  // `instanceMatrix` stores pure world translation `(wx, wy, wz)`, so `positionLocal - positionGeometry`
  // is the exact instance world origin while `positionGeometry` & `normalGeometry` stay in pure sheep space!
  mat.positionNode = Fn(() => {
    const p0 = positionGeometry;
    const n0 = normalGeometry;
    const worldOrigin = positionLocal.sub(p0);

    const wUp = attribute<'vec4'>('aSheepUp', 'vec4');
    const wLoEx = attribute<'vec4'>('aSheepLoEx', 'vec4');
    const xform = attribute<'vec4'>('aSheepXform', 'vec4');
    const a = computeAngles(attribute<'vec4'>('aSheepGait', 'vec4'));

    const isRight = step(0.0, p0.x);
    const isLeft = isRight.oneMinus();
    const isBack = step(0.0, p0.z);
    const isFront = isBack.oneMinus();
    const wLoFL = wLoEx.x.mul(isLeft).mul(isFront);
    const wLoFR = wLoEx.x.mul(isRight).mul(isFront);
    const wLoBL = wLoEx.x.mul(isLeft).mul(isBack);
    const wLoBR = wLoEx.x.mul(isRight).mul(isBack);
    const wHead = wLoEx.y;
    const wTail = wLoEx.z;
    const wBell = step(1.5, wLoEx.w);
    const spineS = wLoEx.w.mul(wBell.oneMinus());

    const fk2 = (hip: readonly [number, number, number], knee: readonly [number, number, number],
      wu: FloatNode, wl: FloatNode, au: FloatNode, al: FloatNode): Vec3Node => {
      const hp = vec3(hip[0], hip[1], hip[2]);
      const kp = vec3(knee[0], knee[1], knee[2]);
      const rk = p0.sub(kp);
      const dHip = hp.add(rxVec(p0.sub(hp), au)).sub(p0).mul(wu);
      const dKnee = rxVec(rk, au.add(al)).sub(rxVec(rk, au)).mul(wl);
      return dHip.add(dKnee);
    };

    const pHead = vec3(PIV_HEAD[0], PIV_HEAD[1], PIV_HEAD[2]);
    const pTail = vec3(PIV_TAIL[0], PIV_TAIL[1], PIV_TAIL[2]);
    const pBell = vec3(PIV_BELL[0], PIV_BELL[1], PIV_BELL[2]);
    const dHead = pHead.add(ryVec(rxVec(p0.sub(pHead), a.headRx), a.headRy)).sub(p0).mul(wHead);
    const dTail = pTail.add(rxVec(p0.sub(pTail), a.tailRx)).sub(p0).mul(wTail);
    const dBell = pBell.add(rxVec(p0.sub(pBell), a.bellRx)).sub(p0).mul(wBell);
    const torsoMask = clamp(wUp.x.add(wUp.y).add(wUp.z).add(wUp.w).add(wBell).oneMinus(), 0.0, 1.0);
    const dSpine = vec3(0.0, a.spArch.mul(spineS.mul(spineS).oneMinus()).mul(torsoMask), 0.0);

    const pDef = p0
      .add(fk2(HIP_FL, KNEE_FL, wUp.x, wLoFL, a.flU, a.flL))
      .add(fk2(HIP_FR, KNEE_FR, wUp.y, wLoFR, a.frU, a.frL))
      .add(fk2(HIP_BL, KNEE_BL, wUp.z, wLoBL, a.blU, a.blL))
      .add(fk2(HIP_BR, KNEE_BR, wUp.w, wLoBR, a.brU, a.brL))
      .add(dHead).add(dTail).add(dBell).add(dSpine);

    const totRx = wUp.x.mul(a.flU).add(wLoFL.mul(a.flL))
      .add(wUp.y.mul(a.frU)).add(wLoFR.mul(a.frL))
      .add(wUp.z.mul(a.blU)).add(wLoBL.mul(a.blL))
      .add(wUp.w.mul(a.brU)).add(wLoBR.mul(a.brL))
      .add(wHead.mul(a.headRx)).add(wTail.mul(a.tailRx)).add(wBell.mul(a.bellRx));
    const nDef = ryVec(rxVec(n0, totRx), wHead.mul(a.headRy));
    normalLocal.assign(ryVec(rxVec(nDef, xform.x), xform.y));

    return worldOrigin.add(ryVec(rxVec(pDef.mul(xform.z), xform.x), xform.y));
  })();

  return mat;
}

function easeRun(tau: number): number {
  return 0.65 * (0.5 * (1 - Math.cos(Math.PI * tau))) + 0.35 * (tau * tau * (3 - 2 * tau));
}

export function evalSheepSpotState(arc: SheepArcSpec, sCyc: number, ecoActive: boolean, boost: number) {
  const bmix = arc.boundMix ?? 0.78;
  let u = 0, drTurn = 0, yawOff = 0, phi = 0, runEnv = 0, turnSigned = 0, hopRaw = 0, pitch = 0;

  if (sCyc >= 0.08 && sCyc < 0.42) {
    const tau = (sCyc - 0.08) / 0.34;
    u = easeRun(tau);
    drTurn = 0.012 * Math.sin(Math.PI * tau);
    if (ecoActive) {
      runEnv = Math.pow(Math.sin(Math.PI * tau), 0.68);
      phi = Math.PI * 2 * arc.strides * tau;
      hopRaw = arc.hop * runEnv * (0.5 * (1 - Math.cos(phi))) * (1 + boost * 0.45);
      pitch = 0.20 * runEnv * Math.sin(phi) * (0.45 + 0.55 * bmix);
    }
  } else if (sCyc >= 0.42 && sCyc < 0.58) {
    const q = (sCyc - 0.42) / 0.16;
    u = 1;
    drTurn = -0.018 * Math.sin(Math.PI * q);
    yawOff = Math.PI * (q * q * (3 - 2 * q));
    if (ecoActive) {
      turnSigned = Math.sin(Math.PI * q);
      phi = Math.PI * 4 * q;
      hopRaw = 0.005 * turnSigned * Math.abs(Math.sin(phi));
      pitch = -0.04 * turnSigned;
    }
  } else if (sCyc >= 0.58 && sCyc < 0.92) {
    const tau = (sCyc - 0.58) / 0.34;
    u = 1 - easeRun(tau);
    drTurn = -0.012 * Math.sin(Math.PI * tau);
    yawOff = Math.PI;
    if (ecoActive) {
      runEnv = Math.pow(Math.sin(Math.PI * tau), 0.68);
      phi = Math.PI * 2 * arc.strides * tau;
      hopRaw = arc.hop * runEnv * (0.5 * (1 - Math.cos(phi))) * (1 + boost * 0.45);
      pitch = 0.20 * runEnv * Math.sin(phi) * (0.45 + 0.55 * bmix);
    }
  } else {
    const q = (((sCyc - 0.92) % 1) + 1) % 1 / 0.16;
    u = 0;
    drTurn = -0.018 * Math.sin(Math.PI * q);
    yawOff = Math.PI * (1 - q * q * (3 - 2 * q));
    if (ecoActive) {
      const te = Math.sin(Math.PI * q);
      turnSigned = -te;
      phi = Math.PI * 4 * q;
      hopRaw = 0.005 * te * Math.abs(Math.sin(phi));
      pitch = -0.04 * te;
    }
  }

  // Ensure hooves never clip below grass when body pitches nose-up/down
  const pitchClear = Math.abs(Math.sin(pitch)) * 0.042 * arc.scale;
  const hopY = Math.max(hopRaw, pitchClear);
  return { u, drTurn, yawOff, phi, runEnv, bmix, turnSigned, hopY, pitch };
}
