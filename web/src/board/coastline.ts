// Outlines computed from the island layout: beaches and shallows along the coast,
// and the moat frame one ring of cells outside the board.

import * as THREE from 'three/webgpu';
import type { Topology } from '../engine';
import { FOG_TERRAIN, lattice, SEA_TERRAIN } from './constants';

export interface FrameEdgeSpec {
  mx: number;
  mz: number;
  nx: number;
  nz: number;
  yaw: number;
}

export interface FrameVertexSpec {
  x: number;
  z: number;
  nx: number;
  nz: number;
  yaw: number;
}

const HEX_LATTICE_NEIGHBORS: readonly [number, number][] = [
  [1, -3],
  [2, 0],
  [1, 3],
  [-1, 3],
  [-2, 0],
  [-1, -3],
];

const HEX_CORNER_OFFSETS: readonly [number, number][] = [
  [0, -2],
  [1, -1],
  [1, 1],
  [0, 2],
  [-1, 1],
  [-1, -1],
];

function chaikinClosedLoop(pts: readonly [number, number][], iterations = 2): [number, number][] {
  let cur: [number, number][] = pts.map(([x, z]) => [x, z]);
  for (let it = 0; it < iterations; it++) {
    const n = cur.length;
    if (n < 3) break;
    const next: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = cur[i];
      const b = cur[(i + 1) % n];
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
      next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    cur = next;
  }
  return cur;
}

/**
 * Extracts exact closed coastal boundary loops (clockwise around islands, counter-clockwise
 * around enclosed inner lagoons) and builds smooth concave-bay-hugging sand beach &
 * turquoise coral-reef shallow ribbons with zero bay bridging and zero strait overlap.
 */
export function buildCoastalShorelineGeometries(
  topology: Topology,
  vertexXZ: readonly [number, number][],
  terrain: readonly number[],
): { beach: THREE.BufferGeometry; shallows: THREE.BufferGeometry } {
  const halfEdges = new Map<string, [number, number]>();
  const numTiles = Math.min(terrain.length, Math.floor(topology.tilePos.length / 2));

  for (let t = 0; t < numTiles; t++) {
    const code = terrain[t];
    if (code === undefined || code < 0 || code === SEA_TERRAIN || code === FOG_TERRAIN) continue;
    for (let k = 0; k < 6; k++) {
      const va = topology.tileVertices[t * 6 + k];
      const vb = topology.tileVertices[t * 6 + ((k + 1) % 6)];
      halfEdges.set(`${va}:${vb}`, [va, vb]);
    }
  }

  const nextVertex = new Map<number, number>();
  for (const [va, vb] of halfEdges.values()) {
    if (!halfEdges.has(`${vb}:${va}`)) {
      nextVertex.set(va, vb);
    }
  }

  const visited = new Set<number>();
  const rawLoops: [number, number][][] = [];
  for (const startV of nextVertex.keys()) {
    if (visited.has(startV)) continue;
    const loop: [number, number][] = [];
    let cur: number | undefined = startV;
    while (cur !== undefined && !visited.has(cur)) {
      visited.add(cur);
      const pt = vertexXZ[cur];
      if (pt) loop.push(pt);
      cur = nextVertex.get(cur);
    }
    if (loop.length >= 3) rawLoops.push(loop);
  }

  const beachPos: number[] = [];
  const beachCol: number[] = [];
  const shalPos: number[] = [];
  const shalCol: number[] = [];

  const cSandDry = new THREE.Color(0xdec793);
  const cSandBerm = new THREE.Color(0xebd8ac);
  const cSandWet = new THREE.Color(0xb69661);
  const cSurfFoam = new THREE.Color(0xe4f8fb);
  const cShalSurf = new THREE.Color(0xbaf6fa);
  const cShalReef = new THREE.Color(0x1fb3c3);
  const cShalDeep = new THREE.Color(0x186e8b);

  const pushTri3 = (
    posOut: number[],
    colOut: number[],
    a: [number, number, number],
    ca: [number, number, number],
    b: [number, number, number],
    cb: [number, number, number],
    c: [number, number, number],
    cc: [number, number, number],
  ) => {
    posOut.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colOut.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  };

  const pushTri4 = (
    posOut: number[],
    colOut: number[],
    a: [number, number, number],
    ca: [number, number, number, number],
    b: [number, number, number],
    cb: [number, number, number, number],
    c: [number, number, number],
    cc: [number, number, number, number],
  ) => {
    posOut.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colOut.push(ca[0], ca[1], ca[2], ca[3], cb[0], cb[1], cb[2], cb[3], cc[0], cc[1], cc[2], cc[3]);
  };

  for (const rawLoop of rawLoops) {
    const pts = chaikinClosedLoop(rawLoop, 2);
    const n = pts.length;
    if (n < 3) continue;

    const segNorms: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      segNorms.push([dz / len, -dx / len]);
    }

    const vNorms: [number, number][] = [];
    const arcS: number[] = [0];
    for (let i = 0; i < n; i++) {
      const nPrev = segNorms[(i - 1 + n) % n];
      const nCur = segNorms[i];
      let bx = nPrev[0] + nCur[0];
      let bz = nPrev[1] + nCur[1];
      const bLen = Math.hypot(bx, bz);
      if (bLen > 1e-5) {
        bx /= bLen;
        bz /= bLen;
      } else {
        bx = nCur[0];
        bz = nCur[1];
      }
      const dot = Math.max(0.68, bx * nCur[0] + bz * nCur[1]);
      const miter = Math.min(1.24, 1 / dot);
      vNorms.push([bx * miter, bz * miter]);
      if (i > 0) {
        arcS.push(arcS[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      }
    }

    const beachRings: [number, number, number][][] = [[], [], [], []];
    const beachRingCols: [number, number, number][][] = [[], [], [], []];
    const shalRings: [number, number, number][][] = [[], [], []];
    const shalRingCols: [number, number, number, number][][] = [[], [], []];

    for (let i = 0; i < n; i++) {
      const [px, pz] = pts[i];
      const [nx, nz] = vNorms[i];
      const s = arcS[i];
      const swash = Math.sin(s * 2.4 + px * 0.7) * 0.016 + Math.cos(s * 4.1 - pz * 0.6) * 0.009;
      const reefWave = Math.sin(s * 1.65 - px * 0.5) * 0.024;
      const shade = 0.96 + 0.04 * Math.sin(s * 3.1 + 1.2);

      beachRings[0].push([px - nx * 0.18, 0.004, pz - nz * 0.18]);
      beachRings[1].push([px + nx * (0.045 + swash * 0.35), -0.008, pz + nz * (0.045 + swash * 0.35)]);
      beachRings[2].push([px + nx * (0.165 + swash), -0.068, pz + nz * (0.165 + swash)]);
      beachRings[3].push([px + nx * (0.255 + swash * 1.25), -0.118, pz + nz * (0.255 + swash * 1.25)]);

      beachRingCols[0].push([cSandDry.r * shade, cSandDry.g * shade, cSandDry.b * shade]);
      beachRingCols[1].push([cSandBerm.r * shade, cSandBerm.g * shade, cSandBerm.b * shade]);
      beachRingCols[2].push([cSandWet.r * shade, cSandWet.g * shade, cSandWet.b * shade]);
      beachRingCols[3].push([cSurfFoam.r, cSurfFoam.g, cSurfFoam.b]);

      shalRings[0].push([px + nx * (0.195 + swash), -0.114, pz + nz * (0.195 + swash)]);
      shalRings[1].push([px + nx * (0.355 + reefWave), -0.129, pz + nz * (0.355 + reefWave)]);
      shalRings[2].push([px + nx * (0.545 + reefWave * 1.2), -0.137, pz + nz * (0.545 + reefWave * 1.2)]);

      const foamPulse = 0.68 + 0.16 * Math.sin(s * 3.8 + pz);
      shalRingCols[0].push([cShalSurf.r, cShalSurf.g, cShalSurf.b, foamPulse]);
      shalRingCols[1].push([cShalReef.r, cShalReef.g, cShalReef.b, 0.56]);
      shalRingCols[2].push([cShalDeep.r, cShalDeep.g, cShalDeep.b, 0.0]);
    }

    for (let band = 0; band < 3; band++) {
      const r0 = beachRings[band];
      const r1 = beachRings[band + 1];
      const c0 = beachRingCols[band];
      const c1 = beachRingCols[band + 1];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        pushTri3(beachPos, beachCol, r0[i], c0[i], r0[j], c0[j], r1[i], c1[i]);
        pushTri3(beachPos, beachCol, r0[j], c0[j], r1[j], c1[j], r1[i], c1[i]);
      }
    }

    for (let band = 0; band < 2; band++) {
      const r0 = shalRings[band];
      const r1 = shalRings[band + 1];
      const c0 = shalRingCols[band];
      const c1 = shalRingCols[band + 1];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        pushTri4(shalPos, shalCol, r0[i], c0[i], r0[j], c0[j], r1[i], c1[i]);
        pushTri4(shalPos, shalCol, r0[j], c0[j], r1[j], c1[j], r1[i], c1[i]);
      }
    }
  }

  const beach = new THREE.BufferGeometry();
  if (beachPos.length) {
    beach.setAttribute('position', new THREE.Float32BufferAttribute(beachPos, 3));
    beach.setAttribute('color', new THREE.Float32BufferAttribute(beachCol, 3));
    beach.computeVertexNormals();
  }

  const shallows = new THREE.BufferGeometry();
  if (shalPos.length) {
    shallows.setAttribute('position', new THREE.Float32BufferAttribute(shalPos, 3));
    shallows.setAttribute('color', new THREE.Float32BufferAttribute(shalCol, 4));
    shallows.computeVertexNormals();
  }

  return { beach, shallows };
}

/**
 * Expands `BoardCells` by 1 ring of outer-sea `MoatCells` (`BoardCells ∪ MoatCells`)
 * and extracts the ordered outer boundary edges, joint vertices, and 4 corner compass spots.
 */
export function computeMoatFrameBoundary(topology: Topology): {
  unionCells: [number, number][];
  edges: FrameEdgeSpec[];
  joints: FrameVertexSpec[];
  compassIndices: number[];
  maxAbsX: number;
  maxAbsZ: number;
} {
  const unionMap = new Map<string, [number, number]>();
  for (let i = 0; i < topology.tilePos.length; i += 2) {
    const cx = topology.tilePos[i];
    const cy = topology.tilePos[i + 1];
    unionMap.set(`${cx},${cy}`, [cx, cy]);
    for (const [dx, dy] of HEX_LATTICE_NEIGHBORS) {
      const nx = cx + dx;
      const ny = cy + dy;
      unionMap.set(`${nx},${ny}`, [nx, ny]);
    }
  }

  const nextCorner = new Map<string, { toKey: string; a: [number, number]; b: [number, number] }>();
  for (const [cx, cy] of unionMap.values()) {
    for (let k = 0; k < 6; k++) {
      const [ndx, ndy] = HEX_LATTICE_NEIGHBORS[k];
      if (unionMap.has(`${cx + ndx},${cy + ndy}`)) continue;
      const c0 = HEX_CORNER_OFFSETS[k];
      const c1 = HEX_CORNER_OFFSETS[(k + 1) % 6];
      const ax = cx + c0[0];
      const ay = cy + c0[1];
      const bx = cx + c1[0];
      const by = cy + c1[1];
      nextCorner.set(`${ax},${ay}`, { toKey: `${bx},${by}`, a: lattice(ax, ay), b: lattice(bx, by) });
    }
  }

  const visited = new Set<string>();
  let bestLoop: [number, number][] = [];
  let bestSpan = -1;

  for (const startKey of nextCorner.keys()) {
    if (visited.has(startKey)) continue;
    const pts: [number, number][] = [];
    let cur: string | undefined = startKey;
    let minX = Infinity;
    let maxX = -Infinity;
    while (cur !== undefined && !visited.has(cur)) {
      visited.add(cur);
      const step = nextCorner.get(cur);
      if (!step) break;
      pts.push(step.a);
      if (step.a[0] < minX) minX = step.a[0];
      if (step.a[0] > maxX) maxX = step.a[0];
      cur = step.toKey;
    }
    const span = maxX - minX;
    if (pts.length >= 6 && span > bestSpan) {
      bestSpan = span;
      bestLoop = pts;
    }
  }

  const edges: FrameEdgeSpec[] = [];
  const joints: FrameVertexSpec[] = [];
  let maxAbsX = 0;
  let maxAbsZ = 0;
  const n = bestLoop.length;

  for (let i = 0; i < n; i++) {
    const a = bestLoop[i];
    const b = bestLoop[(i + 1) % n];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = dz / len;
    const nz = -dx / len;
    edges.push({
      mx: (a[0] + b[0]) * 0.5,
      mz: (a[1] + b[1]) * 0.5,
      nx,
      nz,
      yaw: Math.atan2(nx, nz),
    });
    if (Math.abs(a[0]) > maxAbsX) maxAbsX = Math.abs(a[0]);
    if (Math.abs(a[1]) > maxAbsZ) maxAbsZ = Math.abs(a[1]);
  }

  for (let i = 0; i < n; i++) {
    const prevE = edges[(i - 1 + n) % n];
    const curE = edges[i];
    let bx = prevE.nx + curE.nx;
    let bz = prevE.nz + curE.nz;
    const bl = Math.hypot(bx, bz) || 1;
    bx /= bl;
    bz /= bl;
    joints.push({
      x: bestLoop[i][0],
      z: bestLoop[i][1],
      nx: bx,
      nz: bz,
      yaw: Math.atan2(bx, bz),
    });
  }

  // Pick 4 distinct outer convex vertices closest to NW, NE, SE, SW quadrant diagonals
  const quadDirs: readonly [number, number][] = [
    [-0.7071, -0.7071],
    [0.7071, -0.7071],
    [0.7071, 0.7071],
    [-0.7071, 0.7071],
  ];
  const compassIndices: number[] = [];
  for (const [qx, qz] of quadDirs) {
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < n; i++) {
      if (compassIndices.includes(i)) continue;
      const prevE = edges[(i - 1 + n) % n];
      const curE = edges[i];
      // Outward normals turning clockwise (`cross >= -0.05`) mark outer convex corners
      const cross = prevE.nx * curE.nz - prevE.nz * curE.nx;
      if (cross < -0.05) continue;
      const score = joints[i].x * qx + joints[i].z * qz;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) compassIndices.push(bestIdx);
  }

  return { unionCells: [...unionMap.values()], edges, joints, compassIndices, maxAbsX, maxAbsZ };
}
