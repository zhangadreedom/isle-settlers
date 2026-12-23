// Where everything on the island is: tiles, corners, edges, harbors and the moat frame.

import type { Topology } from '../engine';
import { computeMoatFrameBoundary, type FrameEdgeSpec, type FrameVertexSpec } from './coastline';
import { FOG_TERRAIN, lattice, SEA_TERRAIN } from './constants';
import type { BoardData, PickKind } from './types';

/** Margin (world units) kept visible around the outermost tile centres: tiles, harbors & moat frame. */
const MARGIN_X = 1.58;
const MARGIN_Z = 1.42;

/** Positions of every spot of the current island, in world units. */
export class BoardLayout {
  /** The board as last shown; terrain codes as in the palette. */
  data: BoardData | null = null;
  topology: Topology | null = null;
  unionMoatCells: [number, number][] = [];
  frameEdges: FrameEdgeSpec[] = [];
  frameJoints: FrameVertexSpec[] = [];
  frameCompassIndices: number[] = [];
  tileXZ: [number, number][] = [];
  vertexXZ: [number, number][] = [];
  edgeXZ: { x: number; z: number; angle: number }[] = [];
  /** Unit vector pointing out to sea from each harbor slot. */
  harborOut: [number, number][] = [];
  harborDockXZ: ([number, number] | null)[] = [];
  /** Tiles on either side of each edge. */
  edgeTiles: number[][] = [];
  /** Per edge: unit direction towards open water (zero between two sea tiles). */
  edgeSeaward: [number, number][] = [];
  /** Half extents (world units) of the area that must stay in view. */
  extent = { x: 6.1, z: 5.45 };
  /** Distance from the centre to the farthest tile or frame corner along x or z. */
  radius = 0;
  moatMaxX = 4.35;
  moatMaxZ = 4.0;

  setTopology(topology: Topology): void {
    this.topology = topology;
    this.tileXZ = [];
    for (let i = 0; i < topology.tilePos.length; i += 2) this.tileXZ.push(lattice(topology.tilePos[i], topology.tilePos[i + 1]));
    this.vertexXZ = [];
    for (let i = 0; i < topology.vertexPos.length; i += 2) this.vertexXZ.push(lattice(topology.vertexPos[i], topology.vertexPos[i + 1]));
    this.edgeXZ = [];
    for (let e = 0; e < topology.edgeVertices.length / 2; e++) {
      const [ax, az] = this.vertexXZ[topology.edgeVertices[2 * e]];
      const [bx, bz] = this.vertexXZ[topology.edgeVertices[2 * e + 1]];
      this.edgeXZ.push({ x: (ax + bx) / 2, z: (az + bz) / 2, angle: -Math.atan2(bz - az, bx - ax) });
    }
    this.edgeTiles = this.edgeXZ.map(() => []);
    for (let t = 0; t < this.tileXZ.length; t++) {
      const corners = topology.tileVertices.subarray(t * 6, t * 6 + 6);
      for (let e = 0; e < this.edgeXZ.length; e++) {
        if (corners.includes(topology.edgeVertices[2 * e]) && corners.includes(topology.edgeVertices[2 * e + 1])) this.edgeTiles[e].push(t);
      }
    }
    const moat = computeMoatFrameBoundary(topology);
    this.unionMoatCells = moat.unionCells;
    this.frameEdges = moat.edges;
    this.frameJoints = moat.joints;
    this.frameCompassIndices = moat.compassIndices;
    this.moatMaxX = moat.maxAbsX;
    this.moatMaxZ = moat.maxAbsZ;
    const maxX = Math.max(...this.tileXZ.map(([x]) => Math.abs(x)));
    const maxZ = Math.max(...this.tileXZ.map(([, z]) => Math.abs(z)));
    this.extent = {
      x: Math.max(maxX + MARGIN_X, moat.maxAbsX + 0.12),
      z: Math.max(maxZ + MARGIN_Z, moat.maxAbsZ + 0.12),
    };
    this.radius = Math.max(maxX, maxZ, moat.maxAbsX, moat.maxAbsZ);
  }

  /** Works out which way the water lies from every coastal edge and harbor. */
  setTerrain(terrain: number[]): void {
    const isWater = (t: number | undefined) => t === undefined || terrain[t] === SEA_TERRAIN || terrain[t] === FOG_TERRAIN;
    // Away from the land tile of an edge, towards the water.
    const outward = (e: number): [number, number] => {
      const landTile = this.edgeTiles[e].find((t) => !isWater(t));
      const seaTile = this.edgeTiles[e].find((t) => isWater(t));
      const { x, z } = this.edgeXZ[e];
      if (landTile === undefined) return [0, 0];
      const [cx, cz] = this.tileXZ[landTile];
      if (seaTile === undefined && this.edgeTiles[e].length > 1) return [0, 0];
      const len = Math.hypot(x - cx, z - cz);
      return len > 1e-6 ? [(x - cx) / len, (z - cz) / len] : [0, 0];
    };
    this.edgeSeaward = this.edgeXZ.map((_, e) => outward(e));
    this.harborOut = [...this.topology!.harborEdges].map((e) => this.edgeSeaward[e] ?? [0, 0]);
  }

  /** World position of a pickable spot. */
  spotXZ(kind: PickKind, id: number): [number, number] {
    return kind === 'tile' ? this.tileXZ[id] : kind === 'vertex' ? this.vertexXZ[id] : [this.edgeXZ[id].x, this.edgeXZ[id].z];
  }

  /** How far the moat frame reaches along a direction. */
  frameOuterProjection(dx: number, dz: number): number {
    let best = 0;
    for (const jt of this.frameJoints) {
      const proj = jt.x * dx + jt.z * dz;
      if (proj > best) best = proj;
    }
    return best;
  }

  /** Sea approach waypoint from the northwest horizon (`pos = 0`) to right outside the moat frame (`pos = steps - 1`). */
  barbarianWaypoint(pos: number, steps: number): { x: number; z: number; yaw: number } {
    const u = Math.min(1, Math.max(0, pos) / Math.max(1, steps - 1));
    const dirNear = [-0.84, -0.5426] as const;
    const dirFar = [-0.8, -0.6] as const;
    const coastProj = this.tileXZ.reduce((mx, [tx, tz]) => Math.max(mx, tx * dirNear[0] + tz * dirNear[1]), 2.8);
    const frameProj = this.frameOuterProjection(dirNear[0], dirNear[1]);
    const nearDist = Math.max(coastProj + 2.15, frameProj > 0 ? frameProj + 0.84 : 0);
    const farDist = nearDist + 2.85;
    const farX = dirFar[0] * farDist;
    const farZ = dirFar[1] * farDist;
    const nearX = dirNear[0] * nearDist;
    const nearZ = dirNear[1] * nearDist;
    const x = farX + (nearX - farX) * u;
    const z = farZ + (nearZ - farZ) * u;
    return { x, z, yaw: -Math.atan2(-z, -x) };
  }
}
