// The two (or three) 3D dice and their tray: resting on the table, thrown, bounced and settled.

import * as THREE from 'three/webgpu';
import type { BoardLayout } from './board-layout';
import { prng, SEA_TERRAIN, smooth01, WATER } from './constants';
import type { BoardMaterials, Disposable } from './instancing';
import type { PieceModelSet } from './models';
import { buildFallbackDiceTray } from './tabletop-props';

const DICE_ROLL_MS = 850;
const DICE_HOLD_MS = 1150;
const DICE_FADE_MS = 280;

interface DiceAnimSpec {
  mesh: THREE.Mesh;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  qRest: THREE.Quaternion;
  spinAxis1: THREE.Vector3;
  spinAxis2: THREE.Vector3;
  tiltAxis: THREE.Vector3;
  delayMs: number;
}

/** Exact Three.js Y-up quaternion bringing canonical `Prop_DiceSet` face `1..6` straight to `+Y`. */
function dieFaceUpQuat(face: number, yawRad: number): THREE.Quaternion {
  const qFace = new THREE.Quaternion();
  const halfPi = Math.PI / 2;
  switch (face) {
    case 1:
      qFace.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
      break;
    case 2:
      qFace.setFromAxisAngle(new THREE.Vector3(1, 0, 0), halfPi);
      break;
    case 3:
      qFace.setFromAxisAngle(new THREE.Vector3(0, 0, 1), halfPi);
      break;
    case 4:
      qFace.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -halfPi);
      break;
    case 5:
      qFace.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -halfPi);
      break;
    default:
      qFace.identity();
      break;
  }
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
  return qYaw.multiply(qFace);
}

export class DiceRig {
  readonly root = new THREE.Group();
  private readonly material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.16,
  });
  private tray: THREE.Group | null;
  private ivory: THREE.Mesh;
  private crimson: THREE.Mesh;
  private event: THREE.Mesh | null = null;
  private faces: [number, number] = [6, 2];
  private anchor: [number, number] = [4.5, 2.9];
  private rolling: DiceAnimSpec[] = [];
  private rollStart = -1e9;
  private readonly disposables: Disposable[] = [this.material];

  constructor(
    private readonly layout: BoardLayout,
    private readonly materials: BoardMaterials,
  ) {
    const fbTray = buildFallbackDiceTray();
    this.tray = fbTray.group;
    const fbDieGeo = new THREE.BoxGeometry(0.21, 0.21, 0.21);
    const fbIvoryMat = new THREE.MeshStandardMaterial({ color: 0xf7f0df, roughness: 0.32, metalness: 0.08 });
    const fbCrimsonMat = new THREE.MeshStandardMaterial({ color: 0xb52b31, roughness: 0.34, metalness: 0.1 });
    this.ivory = new THREE.Mesh(fbDieGeo, fbIvoryMat);
    this.crimson = new THREE.Mesh(fbDieGeo, fbCrimsonMat);
    this.ivory.castShadow = this.ivory.receiveShadow = true;
    this.crimson.castShadow = this.crimson.receiveShadow = true;
    this.root.add(fbTray.group, this.ivory, this.crimson);
    this.root.visible = false;
    this.disposables.push(...fbTray.disposables, fbDieGeo, fbIvoryMat, fbCrimsonMat);
  }

  /** Swaps in the sculpted dice and tray. */
  applyModels(models: PieceModelSet): void {
    if (!models.dice.ivory || !models.dice.crimson) return;
    this.root.clear();
    this.tray = null;
    if (models.tabletopRitual && (models.tabletopRitual.tray.static || models.tabletopRitual.tray.glow)) {
      const trayGrp = new THREE.Group();
      if (models.tabletopRitual.tray.static) {
        const tMesh = new THREE.Mesh(models.tabletopRitual.tray.static, this.materials.static);
        tMesh.castShadow = tMesh.receiveShadow = true;
        trayGrp.add(tMesh);
      }
      if (models.tabletopRitual.tray.glow) {
        const tGlow = new THREE.Mesh(models.tabletopRitual.tray.glow, this.materials.glow);
        trayGrp.add(tGlow);
      }
      this.root.add(trayGrp);
      this.tray = trayGrp;
    }
    this.ivory = new THREE.Mesh(models.dice.ivory, this.material);
    this.crimson = new THREE.Mesh(models.dice.crimson, this.material);
    this.ivory.castShadow = this.ivory.receiveShadow = true;
    this.crimson.castShadow = this.crimson.receiveShadow = true;
    this.root.add(this.ivory, this.crimson);
    if (models.dice.event) {
      this.event = new THREE.Mesh(models.dice.event, this.material);
      this.event.castShadow = this.event.receiveShadow = true;
      this.event.visible = false;
      this.root.add(this.event);
    }
  }

  /** Places the 3D dice tray in the wide-open foreground SE (or SW) ocean outside both the sand beach, harbors, and moat frame. */
  private clearSeaSpot(): [number, number] {
    const dirs = [
      [0.82, 0.5724],
      [-0.82, 0.5724],
    ] as const;
    const terrain = this.layout.data?.terrain;
    const blockedSet = new Set([
      ...(this.layout.data?.pirateLairs ?? []),
      ...(this.layout.data?.deepShoals ?? []),
    ]);

    let chosen: [number, number] = [5.1, 3.45];
    let bestScore = Infinity;
    for (const [dx, dz] of dirs) {
      let coastProj = 2.6;
      for (let t = 0; t < this.layout.tileXZ.length; t++) {
        if (terrain && terrain[t] === SEA_TERRAIN && !blockedSet.has(t)) continue;
        const [tx, tz] = this.layout.tileXZ[t];
        const proj = tx * dx + tz * dz;
        if (proj > coastProj) coastProj = proj;
      }
      const frameProj = this.layout.frameOuterProjection(dx, dz);
      const dist = Math.max(coastProj + 2.08, frameProj > 0 ? frameProj + 1.02 : 0);
      if (dist < bestScore) {
        bestScore = dist;
        chosen = [dx * dist, dz * dist];
      }
    }
    return chosen;
  }

  /** Stations the octagonal dice tray & resting 3D dice permanently on the SE tabletop (`walnut` / `chart`). */
  park(onTabletop: boolean): void {
    if (this.rolling.length > 0) return;
    if (!onTabletop || !this.layout.topology) {
      this.root.visible = false;
      return;
    }
    const [anchorX, anchorZ] = this.clearSeaSpot();
    this.anchor = [anchorX, anchorZ];
    const trayScale = 1.32;
    const trayY = -0.148;
    const dieScale = this.tray ? 1.34 : 1.48;
    const yFloor = this.tray ? trayY + 0.032 * trayScale : -0.132;
    if (this.tray) {
      this.tray.position.set(anchorX, trayY, anchorZ);
      this.tray.scale.setScalar(trayScale);
      this.tray.visible = true;
    }
    const placeDie = (mesh: THREE.Mesh, face: number, ox: number, oz: number, yaw: number) => {
      const qRest = dieFaceUpQuat(face, yaw);
      const mRot = new THREE.Matrix4().makeRotationFromQuaternion(qRest);
      const me = mRot.elements;
      const supportY = 0.084 * (Math.abs(me[1]) + Math.abs(me[5]) + Math.abs(me[9])) + 0.026;
      mesh.position.set(anchorX + ox, yFloor + supportY * dieScale, anchorZ + oz);
      mesh.quaternion.copy(qRest);
      mesh.scale.setScalar(dieScale);
      mesh.visible = true;
    };
    placeDie(this.ivory, this.faces[0], -0.26, -0.02, 0.28);
    placeDie(this.crimson, this.faces[1], 0.26, 0.04, -0.34);
    if (this.event) this.event.visible = false;
    this.root.visible = true;
  }

  /** Tosses sculpted 3D Ivory & Crimson pip dice (plus Citadels' Event Die) onto the octagonal walnut & crimson-leather `Ritual_DiceTray`. */
  roll(d1: number, d2: number, opts?: { citadels?: boolean; barbarianEvent?: boolean }): void {
    const f1 = Math.max(1, Math.min(6, d1 | 0));
    const f2 = Math.max(1, Math.min(6, d2 | 0));
    this.faces = [f1, f2];
    const seed = f1 * 13 + f2 * 29 + Math.floor(performance.now() * 0.01);
    const rand = prng(seed);

    const [anchorX, anchorZ] = this.clearSeaSpot();
    this.anchor = [anchorX, anchorZ];
    const hasTray = Boolean(this.tray);
    const spreadX = hasTray ? 0.27 : 0.34;
    const eventZ = hasTray ? 0.26 : 0.54;
    const mainZ = hasTray ? (opts?.citadels ? -0.15 : 0.0) : 0.0;
    const edgeSign = anchorX >= 0 ? 1 : -1;

    if (this.tray) {
      this.tray.position.set(anchorX, WATER - 0.005, anchorZ);
      this.tray.scale.setScalar(1.32);
      this.tray.visible = true;
    }

    const specs: DiceAnimSpec[] = [
      {
        mesh: this.ivory,
        fromX: anchorX + edgeSign * 0.95,
        fromZ: anchorZ + 0.88,
        toX: anchorX - spreadX + (rand() - 0.5) * 0.04,
        toZ: anchorZ + mainZ + (rand() - 0.5) * 0.04,
        qRest: dieFaceUpQuat(f1, (rand() - 0.5) * 0.9),
        spinAxis1: new THREE.Vector3(1, 0.22, 0.15).normalize(),
        spinAxis2: new THREE.Vector3(0.18, 0.35, 1).normalize(),
        tiltAxis: new THREE.Vector3(0.8, 0, -0.6).normalize(),
        delayMs: 0,
      },
      {
        mesh: this.crimson,
        fromX: anchorX + edgeSign * 1.28,
        fromZ: anchorZ + 0.96,
        toX: anchorX + spreadX + (rand() - 0.5) * 0.04,
        toZ: anchorZ + mainZ + 0.03 + (rand() - 0.5) * 0.04,
        qRest: dieFaceUpQuat(f2, (rand() - 0.5) * 0.9),
        spinAxis1: new THREE.Vector3(-0.38, 1, 0.24).normalize(),
        spinAxis2: new THREE.Vector3(1, 0.12, -0.48).normalize(),
        tiltAxis: new THREE.Vector3(-0.7, 0, -0.7).normalize(),
        delayMs: 36,
      },
    ];

    if (opts?.citadels && this.event) {
      const eventFaces = opts.barbarianEvent ? ([1, 3, 6] as const) : ([2, 4, 5] as const);
      const ef = eventFaces[(f1 + f2) % 3];
      specs.push({
        mesh: this.event,
        fromX: anchorX + edgeSign * 1.12,
        fromZ: anchorZ + 1.22,
        toX: anchorX + (rand() - 0.5) * 0.04,
        toZ: anchorZ + eventZ,
        qRest: dieFaceUpQuat(ef, (rand() - 0.5) * 0.85),
        spinAxis1: new THREE.Vector3(0.7, -0.68, 0.22).normalize(),
        spinAxis2: new THREE.Vector3(0.24, 0.48, 1).normalize(),
        tiltAxis: new THREE.Vector3(-0.6, 0, 0.8).normalize(),
        delayMs: 68,
      });
      this.event.visible = true;
    } else if (this.event) {
      this.event.visible = false;
    }

    this.ivory.visible = true;
    this.crimson.visible = true;
    this.rolling = specs;
    this.rollStart = performance.now();
    this.root.visible = true;
  }

  /** Drops a throw in progress, for a new board. */
  reset(): void {
    this.rolling = [];
    this.root.visible = false;
  }

  /** Ballistic toss, multi-bounce & exact face settle; returns true while the dice move. */
  update(now: number, ecoActive: boolean, onTabletop: boolean): boolean {
    if (!this.root.visible || !this.rolling.length) return false;
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const totalDiceMs = onTabletop ? DICE_ROLL_MS + 90 : DICE_ROLL_MS + DICE_HOLD_MS + DICE_FADE_MS;
    const elapsedAll = now - this.rollStart;
    if (elapsedAll >= totalDiceMs + 90) {
      this.rolling = [];
      if (onTabletop) {
        if (this.event) this.event.visible = false;
      } else {
        this.root.visible = false;
      }
      return false;
    }
    const trayScale = 1.32;
    const dieScaleBase = this.tray ? 1.34 : 1.48;
    const trayY = onTabletop ? -0.148 : WATER - 0.005;
    const yFloor = this.tray ? trayY + 0.032 * trayScale : (onTabletop ? -0.132 : WATER + 0.02);
    if (this.tray) {
      const trayFade = onTabletop
        ? 1
        : elapsedAll > DICE_ROLL_MS + DICE_HOLD_MS
          ? Math.max(0.001, 1 - smooth01(Math.min(1, (elapsedAll - DICE_ROLL_MS - DICE_HOLD_MS) / DICE_FADE_MS)))
          : Math.min(1, 0.92 + 0.08 * smooth01(elapsedAll / 120));
      const trayBob = !onTabletop && ecoActive ? Math.sin(now * 0.0021) * 0.005 : 0;
      this.tray.position.set(this.anchor[0], trayY + trayBob, this.anchor[1]);
      this.tray.scale.setScalar(trayScale * trayFade);
    }
    const qA = new THREE.Quaternion();
    const qB = new THREE.Quaternion();
    const qC = new THREE.Quaternion();
    const mRot = new THREE.Matrix4();

    for (const ds of this.rolling) {
      const dt = Math.max(0, elapsedAll - ds.delayMs);
      let fadeScale = 1;
      if (!onTabletop && dt > DICE_ROLL_MS + DICE_HOLD_MS) {
        const uf = Math.min(1, (dt - DICE_ROLL_MS - DICE_HOLD_MS) / DICE_FADE_MS);
        fadeScale = Math.max(0.001, 1 - smooth01(uf));
      }

      const uRoll = Math.min(1, dt / DICE_ROLL_MS);
      let hopH = 0;
      if (uRoll < 0.48) {
        const s1 = uRoll / 0.48;
        const se = smooth01(s1);
        qA.setFromAxisAngle(ds.spinAxis1, Math.PI * 2 * (0.35 * s1 + 0.65 * se));
        qB.setFromAxisAngle(ds.spinAxis2, Math.PI * 2 * s1);
        qC.setFromAxisAngle(ds.tiltAxis, 0.48 * smooth01((s1 - 0.55) / 0.45));
        q.copy(qC).multiply(qB).multiply(qA).multiply(ds.qRest);
        hopH = (1 - s1) * 0.72 + 0.46 * 4 * s1 * (1 - s1);
      } else if (uRoll < 0.73) {
        const s2 = (uRoll - 0.48) / 0.25;
        qA.setFromAxisAngle(ds.tiltAxis, 0.48 * (1 - smooth01(s2)) - 0.24 * smooth01(s2));
        qB.setFromAxisAngle(up, 0.16 * Math.sin(Math.PI * s2));
        q.copy(qB).multiply(qA).multiply(ds.qRest);
        hopH = 0.22 * 4 * s2 * (1 - s2);
      } else if (uRoll < 0.9) {
        const s3 = (uRoll - 0.73) / 0.17;
        qA.setFromAxisAngle(ds.tiltAxis, -0.24 * (1 - smooth01(s3)) + 0.085 * smooth01(s3));
        q.copy(qA).multiply(ds.qRest);
        hopH = 0.08 * 4 * s3 * (1 - s3);
      } else if (uRoll < 1) {
        const s4 = (uRoll - 0.9) / 0.1;
        qA.setFromAxisAngle(ds.tiltAxis, 0.085 * (1 - smooth01(s4)));
        q.copy(qA).multiply(ds.qRest);
        hopH = 0.022 * 4 * s4 * (1 - s4);
      } else {
        q.copy(ds.qRest);
        hopH = 0;
      }

      mRot.makeRotationFromQuaternion(q);
      const me = mRot.elements;
      const supportY = 0.084 * (Math.abs(me[1]) + Math.abs(me[5]) + Math.abs(me[9])) + 0.026;
      const xyEase = 1 - Math.pow(1 - uRoll, 1.85);
      const dx = ds.fromX + (ds.toX - ds.fromX) * xyEase;
      const dz = ds.fromZ + (ds.toZ - ds.fromZ) * xyEase;
      const dScale = dieScaleBase * fadeScale;

      ds.mesh.position.set(dx, yFloor + supportY * dScale + hopH, dz);
      ds.mesh.quaternion.copy(q);
      ds.mesh.scale.setScalar(dScale);
    }
    return true;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
