// Everything that raids: the robber, the pirate, the barbarian fleet and the buoys marking its approach.

import * as THREE from 'three/webgpu';
import type { BoardLayout } from './board-layout';
import { BARBARIAN_PULSE_MS, easeInOut, ROBBER_MS, TOP, WATER } from './constants';
import { commit, instanced, Scratch, type BoardMaterials, type Disposable } from './instancing';
import type { BarbarianOarMount, PieceModelSet } from './models';
import {
  barbarianHull,
  barbarianRingGeometry,
  barbarianSails,
  barbarianTrim,
  pirateHull,
  pirateSails,
  std,
} from './piece-geometry';
import type { BoardTheme, PieceData } from './types';

export class Raiders {
  private buoys: THREE.InstancedMesh | null = null;
  private buoyFires: THREE.InstancedMesh | null = null;
  private buoyFireMat: THREE.MeshBasicMaterial | null = null;
  private barbarianPos: number | null = null;
  private barbarianSteps = 7;
  private barbarianPennant: THREE.Mesh | null = null;
  private barbarianForePennant: THREE.Mesh | null = null;
  private barbarianFireMat: THREE.MeshBasicMaterial | null = null;
  private barbarianOars: THREE.InstancedMesh | null = null;
  private barbarianOarMounts: BarbarianOarMount[] = [];
  private usingDedicatedBarbarianGlb = false;
  private readonly pirate = new THREE.Group();
  private readonly barbarianShip = new THREE.Group();
  private readonly barbarianSailMat: THREE.MeshStandardMaterial;
  private readonly barbarianGlowMat: THREE.MeshStandardMaterial;
  private readonly barbarianRingMat: THREE.MeshBasicMaterial;
  private readonly barbarianRing: THREE.Mesh;
  private readonly robber = new THREE.Group();
  private pirateTile: number | null = null;
  private pirateFrom: [number, number] | null = null;
  private pirateTo: [number, number] | null = null;
  private pirateStart = 0;
  private barbarianFrom: [number, number] | null = null;
  private barbarianTo: [number, number] | null = null;
  private barbarianYaw = -0.6;
  private barbarianStart = 0;
  private barbarianWarning = false;
  private barbarianPulseStart = -1e9;
  private robberFrom: [number, number] | null = null;
  private robberTo: [number, number] = [0, 0];
  private robberStart = 0;
  private hasPirateModel = false;
  private animating = false;
  private readonly disposables: Disposable[] = [];
  private readonly scratch = new Scratch();

  constructor(
    scene: THREE.Scene,
    private readonly group: THREE.Group,
    private readonly layout: BoardLayout,
    private readonly materials: BoardMaterials,
  ) {
    const robberMaterial = std(0x2d2d33, { roughness: 0.5 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.13, 0.3, 10).translate(0, 0.15, 0), robberMaterial);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 8).translate(0, 0.36, 0), robberMaterial);
    body.castShadow = head.castShadow = true;
    this.robber.add(body, head);
    scene.add(this.robber);

    const pirateHullMat = std(0x24242b, { roughness: 0.6 });
    const pirateSailMat = std(0x3b3b44, { roughness: 0.8 });
    const hull = new THREE.Mesh(pirateHull, pirateHullMat);
    const sails = new THREE.Mesh(pirateSails, pirateSailMat);
    hull.castShadow = sails.castShadow = true;
    this.pirate.add(hull, sails);
    this.pirate.visible = false;
    scene.add(this.pirate);

    const bHullMat = std(0x18161c, { roughness: 0.62 });
    this.barbarianSailMat = std(0x221c24, { roughness: 0.78, side: THREE.DoubleSide });
    this.barbarianGlowMat = std(0xc92a2a, { roughness: 0.35, emissive: 0x7a0c12, emissiveIntensity: 0.35 });
    this.barbarianRingMat = new THREE.MeshBasicMaterial({
      color: 0xe53935,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const bHull = new THREE.Mesh(barbarianHull, bHullMat);
    const bSails = new THREE.Mesh(barbarianSails, this.barbarianSailMat);
    const bTrim = new THREE.Mesh(barbarianTrim, this.barbarianGlowMat);
    this.barbarianRing = new THREE.Mesh(barbarianRingGeometry, this.barbarianRingMat);
    this.barbarianRing.position.y = 0.02;
    this.barbarianRing.visible = false;
    bHull.castShadow = bSails.castShadow = bTrim.castShadow = true;
    this.barbarianShip.add(bHull, bSails, bTrim, this.barbarianRing);
    this.barbarianShip.visible = false;
    scene.add(this.barbarianShip);

    this.disposables.push(
      robberMaterial,
      body.geometry,
      head.geometry,
      pirateHullMat,
      pirateSailMat,
      bHullMat,
      this.barbarianSailMat,
      this.barbarianGlowMat,
      this.barbarianRingMat,
    );
  }

  /** Sea tile the pirate stands on, or null. */
  get pirateAt(): number | null {
    return this.pirateTile;
  }

  /** Length of the barbarians' approach, or null when they are not in play. */
  get raidSteps(): number | null {
    return this.barbarianPos === null ? null : this.barbarianSteps;
  }

  /** Swaps in the sculpted models. */
  applyModels(models: PieceModelSet): void {
    this.hasPirateModel = Boolean(models.pirateShip.static);
    if (models.tabletopRitual && (models.tabletopRitual.buoy.static || models.tabletopRitual.buoy.glow)) {
      if (models.tabletopRitual.buoy.static) {
        this.buoys = instanced(models.tabletopRitual.buoy.static, this.materials.static, 12);
        this.group.add(this.buoys);
        this.disposables.push(this.buoys);
      }
      if (models.tabletopRitual.buoy.glow) {
        this.buoyFireMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          vertexColors: true,
        });
        this.buoyFires = instanced(models.tabletopRitual.buoy.glow, this.buoyFireMat, 12, true);
        this.buoyFires.castShadow = false;
        this.group.add(this.buoyFires);
        this.disposables.push(this.buoyFireMat, this.buoyFires);
      }
    }

    if (models.robber.static) {
      this.robber.clear();
      const rStatic = new THREE.Mesh(models.robber.static, this.materials.static);
      rStatic.castShadow = rStatic.receiveShadow = true;
      rStatic.rotation.y = Math.PI * 0.42;
      this.robber.add(rStatic);
      if (models.robber.glow) {
        const rGlow = new THREE.Mesh(models.robber.glow, this.materials.glow);
        rGlow.rotation.y = Math.PI * 0.42;
        this.robber.add(rGlow);
      }
      if (models.robber.veil) {
        const rVeil = new THREE.Mesh(models.robber.veil, this.materials.veil);
        rVeil.rotation.y = Math.PI * 0.42;
        rVeil.renderOrder = 3;
        this.robber.add(rVeil);
      }
    }

    if (models.pirateShip.static) {
      this.pirate.clear();
      const pStatic = new THREE.Mesh(models.pirateShip.static, this.materials.static);
      pStatic.castShadow = pStatic.receiveShadow = true;
      this.pirate.add(pStatic);
      if (models.pirateShip.glow) {
        const pGlow = new THREE.Mesh(models.pirateShip.glow, this.materials.glow);
        this.pirate.add(pGlow);
      }
      if (models.pirateShip.veil) {
        const pVeil = new THREE.Mesh(models.pirateShip.veil, this.materials.veil);
        pVeil.renderOrder = 3;
        this.pirate.add(pVeil);
      }
    }

    if (models.barbarianShip.static) {
      for (const ch of [...this.barbarianShip.children]) {
        if (ch !== this.barbarianRing) this.barbarianShip.remove(ch);
      }
      this.usingDedicatedBarbarianGlb = true;
      this.barbarianSailMat.vertexColors = true;
      this.barbarianSailMat.color.setHex(0xffffff);
      this.barbarianSailMat.roughness = 0.56;
      this.barbarianSailMat.metalness = 0.14;
      this.barbarianSailMat.needsUpdate = true;

      this.barbarianFireMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
      });
      this.disposables.push(this.barbarianFireMat);

      const bScale = 1.08;
      const bHullMesh = new THREE.Mesh(models.barbarianShip.static, this.barbarianSailMat);
      bHullMesh.scale.setScalar(bScale);
      bHullMesh.castShadow = bHullMesh.receiveShadow = true;
      this.barbarianShip.add(bHullMesh);

      if (models.barbarianShip.glow) {
        const bGlowMesh = new THREE.Mesh(models.barbarianShip.glow, this.barbarianFireMat);
        bGlowMesh.scale.setScalar(bScale);
        this.barbarianShip.add(bGlowMesh);
      }

      if (models.barbarianShip.flagStatic) {
        const fp = models.barbarianShip.flagPivot;
        const bPennant = new THREE.Mesh(models.barbarianShip.flagStatic, this.barbarianSailMat);
        bPennant.position.set(fp[0] * bScale, fp[1] * bScale, fp[2] * bScale);
        bPennant.scale.setScalar(bScale);
        bPennant.castShadow = true;
        this.barbarianShip.add(bPennant);
        this.barbarianPennant = bPennant;
      }

      if (models.barbarianShip.foreFlagStatic) {
        const ffp = models.barbarianShip.foreFlagPivot;
        const bForePennant = new THREE.Mesh(models.barbarianShip.foreFlagStatic, this.barbarianSailMat);
        bForePennant.position.set(ffp[0] * bScale, ffp[1] * bScale, ffp[2] * bScale);
        bForePennant.scale.setScalar(bScale);
        bForePennant.castShadow = true;
        this.barbarianShip.add(bForePennant);
        this.barbarianForePennant = bForePennant;
      }

      if (models.barbarianShip.oar && models.barbarianShip.oarMounts.length) {
        this.barbarianOarMounts = models.barbarianShip.oarMounts;
        const oars = instanced(
          models.barbarianShip.oar,
          this.barbarianSailMat,
          models.barbarianShip.oarMounts.length,
        );
        this.barbarianShip.add(oars);
        this.disposables.push(oars);
        this.barbarianOars = oars;
      }
    } else if (models.pirateShip.static) {
      for (const ch of [...this.barbarianShip.children]) {
        if (ch !== this.barbarianRing) this.barbarianShip.remove(ch);
      }
      this.barbarianSailMat.vertexColors = true;
      this.barbarianSailMat.needsUpdate = true;
      const bFlagship = new THREE.Mesh(models.pirateShip.static, this.barbarianSailMat);
      bFlagship.scale.setScalar(1.14);
      bFlagship.castShadow = bFlagship.receiveShadow = true;
      this.barbarianShip.add(bFlagship);
      if (models.pirateShip.glow) {
        const bGlow = new THREE.Mesh(models.pirateShip.glow, this.materials.glow);
        bGlow.scale.setScalar(1.14);
        this.barbarianShip.add(bGlow);
      }
    }

  }

  /** Forgets the last game; the robber appears on its first tile without walking. */
  reset(): void {
    this.robberFrom = null;
    this.pirateTile = null;
    this.pirateFrom = this.pirateTo = null;
    this.barbarianPos = null;
    this.barbarianFrom = this.barbarianTo = null;
    this.barbarianWarning = false;
    this.barbarianPulseStart = -1e9;
    this.barbarianShip.visible = false;
    if (this.buoys) commit(this.buoys, 0);
    if (this.buoyFires) commit(this.buoyFires, 0);
  }

  /** Moves the raiders to their tiles; `now` starts the walk when `animate` is set. */
  set({ robber, pirate, barbarianPos, barbarianSteps }: PieceData, now: number, animate: boolean): void {
    if (pirate === undefined || pirate === null) {
      this.pirateTile = null;
      this.pirate.visible = false;
      this.pirateFrom = this.pirateTo = null;
    } else {
      this.pirateTile = pirate;
      const [px, pz] = this.layout.tileXZ[pirate] ?? [0, 0];
      const to: [number, number] = [px, pz];
      const moved = this.pirateTo !== null && (to[0] !== this.pirateTo[0] || to[1] !== this.pirateTo[1]);
      if (animate && moved) {
        this.pirateFrom = [this.pirate.position.x, this.pirate.position.z];
        this.pirateStart = now;
      } else {
        this.pirateFrom = to;
        this.pirateStart = -1e9;
      }
      this.pirateTo = to;
      this.pirate.visible = true;
    }

    if (barbarianPos === undefined || barbarianPos === null) {
      this.barbarianPos = null;
      this.barbarianShip.visible = false;
      this.barbarianFrom = this.barbarianTo = null;
      this.barbarianWarning = false;
    } else {
      const steps = barbarianSteps && barbarianSteps > 1 ? barbarianSteps : 7;
      this.barbarianPos = barbarianPos;
      this.barbarianSteps = steps;
      const wp = this.layout.barbarianWaypoint(barbarianPos, steps);
      const to: [number, number] = [wp.x, wp.z];
      const warning = barbarianPos >= steps - 2;
      const moved =
        this.barbarianTo !== null && (Math.abs(to[0] - this.barbarianTo[0]) > 1e-3 || Math.abs(to[1] - this.barbarianTo[1]) > 1e-3);
      if (animate && moved) {
        this.barbarianFrom = [this.barbarianShip.position.x, this.barbarianShip.position.z];
        this.barbarianStart = now;
      } else {
        this.barbarianFrom = to;
        this.barbarianStart = -1e9;
      }
      if (warning && (!this.barbarianWarning || moved)) {
        this.barbarianPulseStart = animate ? now : -1e9;
      }
      this.barbarianTo = to;
      this.barbarianYaw = wp.yaw;
      this.barbarianWarning = warning;
      this.barbarianShip.visible = true;
    }

    const [rx, rz] = this.layout.tileXZ[robber] ?? [0, 0];
    const to: [number, number] = [rx + 0.42, rz + 0.12];
    if (animate && (to[0] !== this.robberTo[0] || to[1] !== this.robberTo[1]) && this.robberFrom !== null) {
      this.robberFrom = [this.robber.position.x, this.robber.position.z];
      this.robberStart = now;
    } else {
      this.robberFrom = [to[0], to[1]];
      this.robberStart = -1e9;
    }
    this.robberTo = to;
  }

  /** Returns true while anyone is moving or the raid warning pulses. */
  update(now: number, ecoActive: boolean, theme: BoardTheme): boolean {
    this.animating = false;
    this.updatePirate(now, ecoActive);
    this.updateBarbarian(now, ecoActive, theme);
    this.updateBuoys(now, ecoActive);
    this.updateRobber(now, ecoActive);
    return this.animating;
  }

  private updatePirate(now: number, ecoActive: boolean): void {
    if (!this.pirateTo) return;
    const tp = Math.min(1, (now - this.pirateStart) / ROBBER_MS);
    const from = this.pirateFrom ?? this.pirateTo;
    const ep = easeInOut(tp);
    const swell = ecoActive ? Math.sin(now * 0.0022 + 0.8) * 0.014 : 0;
    this.pirate.position.set(
      from[0] + (this.pirateTo[0] - from[0]) * ep,
      WATER + swell + Math.sin(Math.PI * tp) * 0.25,
      from[1] + (this.pirateTo[1] - from[1]) * ep,
    );
    this.pirate.rotation.set(
      ecoActive ? Math.sin(now * 0.0019) * 0.04 : 0,
      0.6,
      ecoActive ? Math.cos(now * 0.0016) * 0.025 : 0,
    );
    if (tp < 1) this.animating = true;
  }

  private updateBarbarian(now: number, ecoActive: boolean, theme: BoardTheme): void {
    const { m, qSub, s, p } = this.scratch;
    if (!this.barbarianTo) return;
    const tb = Math.min(1, (now - this.barbarianStart) / ROBBER_MS);
    const from = this.barbarianFrom ?? this.barbarianTo;
    const eb = easeInOut(tb);
    const bSwell = ecoActive ? Math.sin(now * 0.002 + 2.1) * 0.015 : 0;
    this.barbarianShip.position.set(
      from[0] + (this.barbarianTo[0] - from[0]) * eb,
      WATER + bSwell + Math.sin(Math.PI * tb) * 0.18,
      from[1] + (this.barbarianTo[1] - from[1]) * eb,
    );
    this.barbarianShip.rotation.set(
      ecoActive ? Math.sin(now * 0.0018 + 1.1) * 0.038 : 0,
      this.barbarianYaw,
      0,
    );
    if (tb < 1) this.animating = true;

    if (this.barbarianPennant) {
      const waveYaw = ecoActive ? Math.sin(now * 0.0049 + 0.7) * 0.24 : 0;
      const waveRoll = ecoActive ? Math.cos(now * 0.0063 + 0.4) * 0.08 : 0;
      this.barbarianPennant.rotation.set(waveRoll, waveYaw, 0);
    }
    if (this.barbarianForePennant) {
      const fYaw = ecoActive ? Math.sin(now * 0.0061 - 0.5) * 0.26 : 0;
      const fRoll = ecoActive ? Math.sin(now * 0.0079 + 0.4) * 0.11 : 0;
      this.barbarianForePennant.rotation.set(fRoll, fYaw, 0);
    }

    if (this.barbarianOars && this.barbarianOarMounts.length) {
      const bScale = 1.08;
      const oarEuler = new THREE.Euler(0, 0, 0, 'YZX');
      s.set(bScale, bScale, bScale);
      this.barbarianOarMounts.forEach((mnt, oi) => {
        const th = (ecoActive ? now * 0.0046 : 0.4) - mnt.idx * 0.14;
        const swp = 0.25 * Math.cos(th);
        const rx = mnt.sgn * (0.34 + 0.32 * (1 - Math.sin(th)));
        const ry = mnt.ryMid + 0.16 * Math.sin(th);
        const rz = mnt.sgn * (Math.PI * 0.5 - swp);
        oarEuler.set(rx, rz, -ry, 'YZX');
        qSub.setFromEuler(oarEuler);
        p.set(mnt.pivot[0] * bScale, mnt.pivot[1] * bScale, mnt.pivot[2] * bScale);
        this.barbarianOars!.setMatrixAt(oi, m.compose(p, qSub, s));
      });
      commit(this.barbarianOars, this.barbarianOarMounts.length);
    }

    const usingGlbPirate = this.hasPirateModel;
    const fireThemeMul = theme === 'night' ? 1.42 : theme === 'sunset' ? 1.26 : 1.12;
    const fireFlicker = ecoActive ? 1 + 0.08 * Math.sin(now * 0.011) + 0.05 * Math.sin(now * 0.023 + 1.1) : 1;
    if (this.barbarianWarning) {
      const elapsed = now - this.barbarianPulseStart;
      const pulsing = elapsed >= 0 && elapsed < BARBARIAN_PULSE_MS;
      if (pulsing) this.animating = true;
      const wave = pulsing ? 0.5 + 0.5 * Math.sin((elapsed / BARBARIAN_PULSE_MS) * Math.PI * 6 - Math.PI / 2) : 0.75;
      if (this.usingDedicatedBarbarianGlb) {
        this.barbarianSailMat.color.setHex(0xffffff);
        this.barbarianSailMat.emissive.setHex(0x6e0d14);
        this.barbarianSailMat.emissiveIntensity = 0.18 + 0.34 * wave;
        if (this.barbarianFireMat) {
          const fMul = (fireThemeMul + 0.42 * wave) * fireFlicker;
          this.barbarianFireMat.color.setRGB(fMul, fMul * 0.94, fMul * 0.88);
        }
      } else {
        this.barbarianSailMat.color.setHex(usingGlbPirate ? 0xc89a9e : 0x3b1218);
        this.barbarianSailMat.emissive.setHex(0x8f141c);
        this.barbarianSailMat.emissiveIntensity = 0.42 + 0.52 * wave;
        this.barbarianGlowMat.emissiveIntensity = 0.8 + 0.7 * wave;
      }
      this.barbarianRing.visible = true;
      const rs = 0.94 + 0.22 * wave;
      this.barbarianRing.scale.set(rs, 1, rs);
      this.barbarianRingMat.opacity = 0.38 + 0.44 * wave;
    } else {
      if (this.usingDedicatedBarbarianGlb) {
        this.barbarianSailMat.color.setHex(0xffffff);
        this.barbarianSailMat.emissive.setHex(0x000000);
        this.barbarianSailMat.emissiveIntensity = 0;
        if (this.barbarianFireMat) {
          const fMul = fireThemeMul * fireFlicker;
          this.barbarianFireMat.color.setRGB(fMul, fMul * 0.96, fMul * 0.92);
        }
      } else {
        this.barbarianSailMat.color.setHex(usingGlbPirate ? 0xb8b2be : 0x221c24);
        this.barbarianSailMat.emissive.setHex(0x000000);
        this.barbarianSailMat.emissiveIntensity = 0;
        this.barbarianGlowMat.emissiveIntensity = 0.35;
      }
      this.barbarianRing.visible = false;
    }
  }

  /** Citadels mode: 7 `Ritual_RaidBuoy` beacon buoys lining the barbarian approach channel. */
  private updateBuoys(now: number, ecoActive: boolean): void {
    const { m, qSub, euler, s, p, color } = this.scratch;
    if (!this.buoys) return;
    if (this.barbarianPos !== null) {
      const steps = this.barbarianSteps;
      const bPos = this.barbarianPos;
      const elapsedWarn = now - this.barbarianPulseStart;
      const siegeWave = this.barbarianWarning
        ? 0.5 + 0.5 * Math.sin((Math.max(0, elapsedWarn) / BARBARIAN_PULSE_MS) * Math.PI * 6)
        : 0;
      if (this.barbarianWarning && elapsedWarn >= 0 && elapsedWarn < BARBARIAN_PULSE_MS) {
        this.animating = true;
      }
      const flicker = ecoActive ? 1 + 0.09 * Math.sin(now * 0.012) : 1;
      let nStatic = 0;
      let nGlow = 0;
      s.set(1, 1, 1);

      for (let i = 0; i < steps; i++) {
        const wp = this.layout.barbarianWaypoint(i, steps);
        // Place beacon buoy 0.52m starboard of the flagship keel line for 0-clipping sea-lane framing
        const latX = Math.sin(wp.yaw) * 0.52;
        const latZ = Math.cos(wp.yaw) * 0.52;
        const bx = wp.x + latX;
        const bz = wp.z + latZ;
        const ph = i * 1.19 + 0.5;
        const bob = ecoActive ? Math.sin(now * 0.0023 + ph) * 0.013 : 0;
        const roll = ecoActive ? Math.sin(now * 0.002 + ph * 1.2) * 0.068 : 0;
        const pitch = ecoActive ? Math.cos(now * 0.0018 + ph * 0.9) * 0.052 : 0;
        euler.set(roll, wp.yaw, pitch);
        qSub.setFromEuler(euler);
        m.compose(p.set(bx, WATER + bob, bz), qSub, s);
        this.buoys.setMatrixAt(nStatic++, m);

        if (this.buoyFires) {
          const isSiegeSlot = i === steps - 1;
          const isLit = i < bPos || (isSiegeSlot && this.barbarianWarning);
          if (isLit) {
            this.buoyFires.setMatrixAt(nGlow, m);
            if (isSiegeSlot && this.barbarianWarning) {
              const boost = 0.85 + 0.55 * siegeWave;
              this.buoyFires.setColorAt(nGlow, color.setRGB(boost, boost * 0.52, boost * 0.32));
            } else {
              const warm = 0.96 * flicker;
              this.buoyFires.setColorAt(nGlow, color.setRGB(warm, warm * 0.92, warm * 0.82));
            }
            nGlow++;
          }
        }
      }
      commit(this.buoys, nStatic);
      if (this.buoyFires) commit(this.buoyFires, nGlow);
    } else {
      if (this.buoys.count > 0) commit(this.buoys, 0);
      if (this.buoyFires && this.buoyFires.count > 0) commit(this.buoyFires, 0);
    }
  }

  private updateRobber(now: number, ecoActive: boolean): void {
    const t = Math.min(1, (now - this.robberStart) / ROBBER_MS);
    const from = this.robberFrom ?? this.robberTo;
    const e = easeInOut(t);
    this.robber.position.set(
      from[0] + (this.robberTo[0] - from[0]) * e,
      TOP + Math.sin(Math.PI * t) * 0.9,
      from[1] + (this.robberTo[1] - from[1]) * e,
    );
    this.robber.rotation.y = ecoActive ? Math.sin(now * 0.0021) * 0.095 : 0;
    this.robber.scale.set(1, ecoActive ? 1 + Math.sin(now * 0.0031) * 0.018 : 1, 1);
    if (t < 1) this.animating = true;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
