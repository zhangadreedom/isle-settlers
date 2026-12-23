// Everything on the board that moves by itself: windmills, flags, sheep, minecarts,
// buoys, compass needles and leaping fish. The board builders register what they place.

import * as THREE from 'three/webgpu';
import { PRODUCTION_BOOST_MS } from './constants';
import { commit, commitBatch, Scratch, setBatchAt, type LayeredBatch } from './instancing';
import type { SheepArcSpec } from './models';
import { evalSheepSpotState } from './sheepMaterial';
import type { Frame } from './types';

export interface RotorSpot {
  x: number;
  y: number;
  z: number;
  tile: number;
  phase: number;
  speed: number;
  baseQuat: THREE.Quaternion;
  axis: THREE.Vector3;
}

interface RotorGroup {
  mesh: THREE.InstancedMesh;
  spots: RotorSpot[];
}

interface BannerGroup {
  mesh: THREE.InstancedMesh;
  spots: HarborBannerSpot[];
}

interface ShoalFishSpot {
  cx: number;
  cy: number;
  cz: number;
  shoalYaw: number;
  shoalScale: number;
  seedPhase: number;
  th0: number;
  ph0: number;
  rOrb: number;
  zApex: number;
  restS: number;
  isGold: boolean;
}

export interface HarborBannerSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
}

interface HarborSkiffSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
}

interface PastureSheepSpot {
  cx: number;
  cz: number;
  tileYaw: number;
  tile: number;
  tilePhase: number;
  arc: SheepArcSpec;
}

export interface MountainCartSpot {
  x: number;
  y: number;
  z: number;
  tile: number;
  phase: number;
  amp: number;
  baseQuat: THREE.Quaternion;
  slideAxis: THREE.Vector3;
}

interface SmokeSourceSpot {
  x: number;
  y: number;
  z: number;
  seed: number;
}

interface CompassNeedleSpot {
  x: number;
  y: number;
  z: number;
  phase: number;
}

interface SeaBuoySpot {
  tile: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
}

export class TileMotion {
  rotorGroups: RotorGroup[] = [];
  bannerGroups: BannerGroup[] = [];
  smokeSpots: SmokeSourceSpot[] = [];
  pastureSheep: THREE.InstancedMesh | null = null;
  pastureSheepInstBuf: THREE.InstancedInterleavedBuffer | null = null;
  pastureSheepSpots: PastureSheepSpot[] = [];
  mountainCarts: LayeredBatch | null = null;
  mountainCartSpots: MountainCartSpot[] = [];
  seaBuoys: LayeredBatch | null = null;
  seaBuoySpots: SeaBuoySpot[] = [];
  compassNeedles: LayeredBatch | null = null;
  compassNeedleSpots: CompassNeedleSpot[] = [];
  harborSkiffs: THREE.InstancedMesh | null = null;
  harborSkiffSpots: HarborSkiffSpot[] = [];
  shoalFishGold: THREE.InstancedMesh | null = null;
  shoalFishSilver: THREE.InstancedMesh | null = null;
  shoalFishSpots: ShoalFishSpot[] = [];
  /** Start time of the production burst per tile. */
  private readonly boosts = new Map<number, number>();
  private readonly scratch = new Scratch();

  /** Forgets everything placed on the old board; running production bursts go on. */
  reset(): void {
    this.rotorGroups = [];
    this.smokeSpots = [];
    this.pastureSheep = null;
    this.pastureSheepInstBuf = null;
    this.pastureSheepSpots = [];
    this.mountainCarts = null;
    this.mountainCartSpots = [];
    this.seaBuoys = null;
    this.seaBuoySpots = [];
    this.compassNeedles = null;
    this.compassNeedleSpots = [];
    this.bannerGroups = [];
    this.harborSkiffs = null;
    this.harborSkiffSpots = [];
    this.shoalFishGold = null;
    this.shoalFishSilver = null;
    this.shoalFishSpots = [];
  }

  /** Starts a lively burst on tiles that just produced. */
  boost(tiles: readonly number[], now: number): void {
    for (const t of tiles) {
      if (t >= 0) this.boosts.set(t, now);
    }
  }

  /** Strength (0..1) of the strongest burst, or null when no tile is producing. */
  flare(now: number): number | null {
    let flare: number | null = null;
    for (const [tile, started] of this.boosts) {
      const age = now - started;
      if (age >= PRODUCTION_BOOST_MS) this.boosts.delete(tile);
      else flare = Math.max(flare ?? 0, Math.sin((age / PRODUCTION_BOOST_MS) * Math.PI));
    }
    return flare;
  }

  private boostAt(tile: number, now: number): number {
    const started = this.boosts.get(tile);
    return started !== undefined && now - started < PRODUCTION_BOOST_MS
      ? Math.sin(((now - started) / PRODUCTION_BOOST_MS) * Math.PI)
      : 0;
  }

  /** Three fish leaping around a shoal: one gold, two silver. */
  addShoalFish(
    cx: number,
    cy: number,
    cz: number,
    shoalYaw: number,
    shoalScale: number,
    seedPhase: number,
  ) {
    this.shoalFishSpots.push(
      {
        cx,
        cy,
        cz,
        shoalYaw,
        shoalScale,
        seedPhase,
        th0: (12 * Math.PI) / 180,
        ph0: 0.176,
        rOrb: 0.236,
        zApex: 0.325,
        restS: 0.34,
        isGold: true,
      },
      {
        cx,
        cy,
        cz,
        shoalYaw,
        shoalScale,
        seedPhase,
        th0: (132 * Math.PI) / 180,
        ph0: 0.843,
        rOrb: 0.252,
        zApex: 0.3,
        restS: 0.56,
        isGold: false,
      },
      {
        cx,
        cy,
        cz,
        shoalYaw,
        shoalScale,
        seedPhase,
        th0: (252 * Math.PI) / 180,
        ph0: 0.509,
        rOrb: 0.246,
        zApex: 0.28,
        restS: 0.74,
        isGold: false,
      },
    );
  }

  /** Poses everything for one frame. The buoy on `pirateAt` makes way for the pirate ship. */
  update({ now, ecoActive, ecoMotion }: Frame, pirateAt: number | null): void {
    const { m, q, qSub, euler, s, p, up, color } = this.scratch;
    // Spin tile rotors (wheat-field windmills, gold-canyon waterwheels, fog-vortex mist clouds)
    for (const group of this.rotorGroups) {
      if (!group.spots.length) continue;
      s.set(1, 1, 1);
      group.spots.forEach((spot, idx) => {
        const boost = this.boostAt(spot.tile, now);
        const dirSign = spot.speed < 0 ? -1 : 1;
        const spin = ecoMotion
          ? now * 0.001 * spot.speed + spot.phase + dirSign * boost * 1.9
          : spot.phase;
        qSub.setFromAxisAngle(spot.axis, spin);
        q.copy(spot.baseQuat).premultiply(qSub);
        group.mesh.setMatrixAt(idx, m.compose(p.set(spot.x, spot.y, spot.z), q, s));
      });
      commit(group.mesh, group.spots.length);
    }

    // Wave coastal harbor swallowtail pennants & pirate-lair battle flags in the sea breeze
    for (const bg of this.bannerGroups) {
      if (!bg.spots.length) continue;
      s.set(1, 1, 1);
      bg.spots.forEach((hb, idx) => {
        const waveYaw = ecoActive ? Math.sin(now * 0.0043 + hb.phase) * 0.21 : 0;
        const waveRoll = ecoActive ? Math.cos(now * 0.0058 + hb.phase * 0.8) * 0.068 : 0;
        euler.set(0, hb.yaw + waveYaw, waveRoll);
        qSub.setFromEuler(euler);
        bg.mesh.setMatrixAt(idx, m.compose(p.set(hb.x, hb.y, hb.z), qSub, s));
      });
      commit(bg.mesh, bg.spots.length);
    }
    if (this.harborSkiffs && this.harborSkiffSpots.length) {
      s.set(1, 1, 1);
      this.harborSkiffSpots.forEach((sk, idx) => {
        const bob = ecoActive ? Math.sin(now * 0.0024 + sk.phase) * 0.011 : 0;
        const roll = ecoActive ? Math.sin(now * 0.0021 + sk.phase * 1.3) * 0.055 : 0;
        const pitch = ecoActive ? Math.cos(now * 0.0018 + sk.phase * 0.8) * 0.032 : 0;
        euler.set(roll, sk.yaw, pitch);
        qSub.setFromEuler(euler);
        this.harborSkiffs!.setMatrixAt(idx, m.compose(p.set(sk.x, sk.y + bob, sk.z), qSub, s));
      });
      commit(this.harborSkiffs, this.harborSkiffSpots.length);
    }

    // Board frame corner compass needles gently oscillating in the sea breeze
    if (this.compassNeedles && this.compassNeedleSpots.length) {
      s.set(1, 1, 1);
      this.compassNeedleSpots.forEach((cn, idx) => {
        const nYaw = ecoActive
          ? Math.sin(now * 0.0022 + cn.phase) * 0.14 + Math.sin(now * 0.0053 + cn.phase * 1.7) * 0.045
          : 0;
        qSub.setFromAxisAngle(up, nYaw);
        setBatchAt(this.compassNeedles, idx, m.compose(p.set(cn.x, cn.y, cn.z), qSub, s), color);
      });
      commitBatch(this.compassNeedles, this.compassNeedleSpots.length);
    }

    // Open-ocean `Tile_Sea__buoy_*` channel bell buoys swaying on waves (yielding when Pirate Ship occupies tile)
    if (this.seaBuoys && this.seaBuoySpots.length) {
      s.set(1, 1, 1);
      let nBuoy = 0;
      for (const sb of this.seaBuoySpots) {
        if (sb.tile === pirateAt) continue;
        const bob = ecoActive ? Math.sin(now * 0.0023 + sb.phase) * 0.012 : 0;
        const roll = ecoActive ? Math.sin(now * 0.0019 + sb.phase * 1.2) * 0.075 : 0;
        const pitch = ecoActive ? Math.cos(now * 0.0021 + sb.phase * 0.85) * 0.065 : 0;
        euler.set(roll, sb.yaw, pitch);
        qSub.setFromEuler(euler);
        setBatchAt(this.seaBuoys, nBuoy++, m.compose(p.set(sb.x, sb.y + bob, sb.z), qSub, s), color);
      }
      commitBatch(this.seaBuoys, nBuoy);
    }

    // Fishermen & Explorers shoals: 1 regal gold fish + 2 silver-cobalt fish leaping along parabolic arcs
    if ((this.shoalFishGold || this.shoalFishSilver) && this.shoalFishSpots.length) {
      const LEAP_SPAN = 0.88;
      const DELTA_THETA = (108 * Math.PI) / 180;
      const zWater = 0.022;
      const vFwd = new THREE.Vector3();
      const vUpRef = new THREE.Vector3();
      const vRight = new THREE.Vector3();
      const vUpTrue = new THREE.Vector3();
      const mRot = new THREE.Matrix4();
      let nGold = 0;
      let nSilver = 0;

      for (const sp of this.shoalFishSpots) {
        let sLeap: number;
        let visScale: number;
        if (ecoMotion) {
          const ph = (((now * 0.00028 + sp.seedPhase + sp.ph0) % 1) + 1) % 1;
          if (ph <= LEAP_SPAN) {
            sLeap = ph / LEAP_SPAN;
            const eIn = Math.min(1, Math.max(0, sLeap / 0.11));
            const eOut = Math.min(1, Math.max(0, (sLeap - 0.89) / 0.11));
            visScale = Math.max(
              0.001,
              eIn * eIn * (3 - 2 * eIn) * (1 - eOut * eOut * (3 - 2 * eOut)),
            );
          } else {
            sLeap = 0;
            visScale = 0.0005;
          }
        } else {
          sLeap = sp.restS;
          visScale = 1;
        }

        const ang = sp.th0 + DELTA_THETA * sLeap;
        const cosY = Math.cos(sp.shoalYaw);
        const sinY = Math.sin(sp.shoalYaw);
        const lx = sp.rOrb * Math.cos(ang) * sp.shoalScale;
        const lz = -sp.rOrb * Math.sin(ang) * sp.shoalScale;
        const ly = (zWater + (sp.zApex - zWater) * 4 * sLeap * (1 - sLeap)) * sp.shoalScale;
        const wx = sp.cx + lx * cosY + lz * sinY;
        const wz = sp.cz - lx * sinY + lz * cosY;
        const wy = sp.cy + ly;

        const vXY = sp.rOrb * DELTA_THETA;
        const flx = -Math.sin(ang) * vXY;
        const flz = -Math.cos(ang) * vXY;
        const fly = 0.78 * (sp.zApex - zWater) * 4 * (1 - 2 * sLeap);
        vFwd.set(flx * cosY + flz * sinY, fly, -flx * sinY + flz * cosY).normalize();

        const bank = 0.28 * Math.sin(Math.PI * sLeap);
        const ulx = -Math.cos(ang) * bank;
        const ulz = Math.sin(ang) * bank;
        vUpRef.set(ulx * cosY + ulz * sinY, 1, -ulx * sinY + ulz * cosY).normalize();

        vRight.crossVectors(vFwd, vUpRef).normalize();
        vUpTrue.crossVectors(vRight, vFwd).normalize();
        mRot.makeBasis(vFwd, vUpTrue, vRight);
        qSub.setFromRotationMatrix(mRot);

        const fScale = sp.shoalScale * visScale;
        s.set(fScale, fScale, fScale);
        m.compose(p.set(wx, wy, wz), qSub, s);
        if (sp.isGold && this.shoalFishGold) {
          this.shoalFishGold.setMatrixAt(nGold++, m);
        } else if (!sp.isGold && this.shoalFishSilver) {
          this.shoalFishSilver.setMatrixAt(nSilver++, m);
        }
      }
      if (this.shoalFishGold) commit(this.shoalFishGold, nGold);
      if (this.shoalFishSilver) commit(this.shoalFishSilver, nSilver);
    }

    // Pasture 5 frolicking sheep running with full multi-joint leg/knee/head/tail gait along meadow arcs
    if (this.pastureSheep && this.pastureSheepSpots.length) {
      this.pastureSheepSpots.forEach((sp, idx) => {
        const { arc } = sp;
        const boost = this.boostAt(sp.tile, now);
        const raw = ecoMotion
          ? (((now * 0.000185 + sp.tilePhase + arc.phase + boost * 0.12) % 1) + 1) % 1
          : (sp.tilePhase + arc.phase) % 1;
        const st = evalSheepSpotState(arc, raw, ecoActive, boost);
        const angBl = ((arc.degA + (arc.degB - arc.degA) * st.u) * Math.PI) / 180;
        const rr = arc.rA + (arc.rB - arc.rA) * st.u + st.drTurn;
        const lx = rr * Math.cos(angBl);
        const lz = -rr * Math.sin(angBl);

        const hs = arc.heights;
        const hf = Math.min(hs.length - 1, Math.max(0, st.u * (hs.length - 1)));
        const h0 = Math.floor(hf);
        const h1 = Math.min(hs.length - 1, h0 + 1);
        const baseY = hs[h0] + (hs[h1] - hs[h0]) * (hf - h0);

        const cosY = Math.cos(sp.tileYaw);
        const sinY = Math.sin(sp.tileYaw);
        const wx = sp.cx + lx * cosY + lz * sinY;
        const wz = sp.cz - lx * sinY + lz * cosY;

        const totalYaw = sp.tileYaw + angBl + st.yawOff;
        if (this.pastureSheepInstBuf) {
          const arr = this.pastureSheepInstBuf.array as Float32Array;
          const o = idx * 8;
          arr[o] = st.phi;
          arr[o + 1] = st.runEnv;
          arr[o + 2] = st.bmix;
          arr[o + 3] = st.turnSigned;
          arr[o + 4] = st.pitch;
          arr[o + 5] = totalYaw;
          arr[o + 6] = arc.scale;
          arr[o + 7] = 0;
        }
        this.pastureSheep!.setMatrixAt(idx, m.makeTranslation(wx, baseY + st.hopY, wz));
      });
      if (this.pastureSheepInstBuf) this.pastureSheepInstBuf.needsUpdate = true;
      commit(this.pastureSheep, this.pastureSheepSpots.length);
    }

    // Mountains sapphire-laden minecart gliding smoothly back-and-forth along iron rails
    if (this.mountainCarts && this.mountainCartSpots.length) {
      s.set(1, 1, 1);
      this.mountainCartSpots.forEach((cs, idx) => {
        const boost = this.boostAt(cs.tile, now);
        const w = ecoMotion ? now * 0.00135 + cs.phase + boost * 1.4 : cs.phase;
        const ds = cs.amp * (-0.93 * Math.cos(w) + 0.07 * Math.cos(3 * w));
        p.set(
          cs.x + cs.slideAxis.x * ds,
          cs.y + cs.slideAxis.y * ds,
          cs.z + cs.slideAxis.z * ds,
        );
        setBatchAt(this.mountainCarts, idx, m.compose(p, cs.baseQuat, s), color);
      });
      commitBatch(this.mountainCarts, this.mountainCartSpots.length);
    }
  }
}
