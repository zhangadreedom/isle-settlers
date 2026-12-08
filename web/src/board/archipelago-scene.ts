// Selectable outer 3D environment (`backdrop = 'archipelago'`):
// Living Archipelago Horizon Scene surrounding the main island board:
// 1. Continuous concave-foot volcanic & emerald outer islets with cellular shoreline surf foam
// 2. Rigid (`0°` sway) Skerry Reef Lighthouse with rotating 360° Fresnel searchlight beams
// 3. Distant gaff-rigged sailboats cruising along closed outer sea lanes
// 4. Articulated coastal seagulls gliding & flapping along thermals

import * as THREE from 'three/webgpu';
import type { BoardTheme } from './BoardRenderer';

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

let sharedSurfFoamTex: THREE.CanvasTexture | null = null;

/** Feathered cellular shoreline spindrift surf ring texture (`depthWrite: false`, zero discrete spheres). */
function getSurfFoamTexture(): THREE.CanvasTexture {
  if (sharedSurfFoamTex) return sharedSurfFoamTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const half = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);

      // Ring band around shoreline (`r ≈ 0.62 .. 0.94`)
      const wobble = 0.045 * Math.sin(ang * 5 + 1.2) + 0.03 * Math.cos(ang * 9 - 0.7);
      const rn = r + wobble;
      const band = Math.max(0, 1 - Math.abs((rn - 0.76) / 0.16));
      const feather = band * band * (3 - 2 * band);

      // Cellular lacy seafoam modulation
      const cell1 = 0.5 + 0.5 * Math.sin(dx * 26 + Math.cos(dy * 22) * 1.8);
      const cell2 = 0.5 + 0.5 * Math.cos(dy * 34 - Math.sin(dx * 29) * 1.6);
      const lace = Math.max(0, cell1 * 0.58 + cell2 * 0.42 - 0.22) / 0.78;
      const alpha = Math.min(1, feather * (0.38 + 0.62 * lace));

      const i = (y * size + x) * 4;
      d[i] = 244;
      d[i + 1] = 252;
      d[i + 2] = 255;
      d[i + 3] = Math.round(alpha * 215);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  sharedSurfFoamTex = tex;
  return tex;
}

/**
 * Continuous single-manifold polar heightfield islet with concave coastal foot,
 * wet basalt shoreline, sandy cove, and emerald/mossy volcanic ridge (`SKILL.md` Rule 3).
 */
function buildIsletGeometry(radius: number, peakH: number, seed: number, rockyOnly = false): THREE.BufferGeometry {
  const rings = 20;
  const segs = 36;
  const yBase = -0.155;

  const cSand = new THREE.Color(0xe6cf9c);
  const cWetRock = new THREE.Color(0x3a4752);
  const cRock = new THREE.Color(0x68737d);
  const cLush = new THREE.Color(0x4b9448);
  const cCanopy = new THREE.Color(0x33763b);
  const cRidge = new THREE.Color(rockyOnly ? 0x8a939b : 0x67ad53);
  const tmp = new THREE.Color();

  const shapeAt = (ang: number): number =>
    1 +
    0.16 * Math.sin(ang * 2 + seed) +
    0.11 * Math.cos(ang * 3 - seed * 1.7) +
    0.06 * Math.sin(ang * 5 + seed * 2.3);

  const ridgeOffsetAng = seed * 1.3;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let ri = 0; ri <= rings; ri++) {
    const u = ri / rings; // 0 = center peak, 1 = outer submerged toe
    for (let si = 0; si <= segs; si++) {
      const ang = (si / segs) * Math.PI * 2;
      const rad = radius * u * shapeAt(ang);
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;

      // Concave mountain foot (`(1 - u)^2.15`) + secondary saddle ridge
      const ridgeBias = 1 + 0.22 * Math.cos(ang - ridgeOffsetAng) * (1 - u);
      const saddle = 0.08 * Math.sin(ang * 3 + seed) * u * (1 - u);
      const elev = Math.pow(Math.max(0, 1 - u), 2.15) * peakH * ridgeBias + saddle * peakH;
      const y = yBase + elev;
      positions.push(x, y, z);

      const hNorm = Math.max(0, (y - yBase) / Math.max(0.01, peakH));
      const coveFactor = 0.5 + 0.5 * Math.sin(ang * 2 - seed * 0.8);
      if (y < -0.09) {
        tmp.copy(cWetRock).lerp(cSand, coveFactor * 0.55);
      } else if (hNorm < 0.22) {
        tmp.copy(coveFactor > 0.55 && !rockyOnly ? cSand : cWetRock).lerp(cRock, hNorm / 0.22);
      } else if (rockyOnly) {
        tmp.copy(cRock).lerp(cRidge, Math.min(1, (hNorm - 0.22) / 0.78));
      } else if (hNorm < 0.62) {
        tmp.copy(cLush).lerp(cCanopy, (hNorm - 0.22) / 0.4);
      } else {
        tmp.copy(cCanopy).lerp(cRidge, Math.min(1, (hNorm - 0.62) / 0.38));
      }
      const micro = 0.94 + 0.12 * hash2(ri * 7 + seed, si * 3);
      colors.push(
        Math.min(1, tmp.r * micro),
        Math.min(1, tmp.g * micro),
        Math.min(1, tmp.b * micro),
      );
    }
  }

  const stride = segs + 1;
  for (let ri = 0; ri < rings; ri++) {
    const b0 = ri * stride;
    const b1 = (ri + 1) * stride;
    for (let si = 0; si < segs; si++) {
      const a = b0 + si;
      const b = b0 + si + 1;
      const c = b1 + si;
      const d = b1 + si + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

interface IsletSpec {
  dirX: number;
  dirZ: number;
  extraDist: number;
  radius: number;
  peakH: number;
  seed: number;
  hasLighthouse?: boolean;
}

const ISLET_SPECS: readonly IsletSpec[] = [
  { dirX: -0.82, dirZ: -0.57, extraDist: 3.4, radius: 1.55, peakH: 0.78, seed: 1.7, hasLighthouse: true },
  { dirX: 0.86, dirZ: -0.51, extraDist: 4.1, radius: 2.1, peakH: 1.15, seed: 3.9 },
  { dirX: -0.88, dirZ: 0.38, extraDist: 3.5, radius: 1.75, peakH: 0.88, seed: 6.2 },
  { dirX: 0.89, dirZ: 0.42, extraDist: 4.2, radius: 1.65, peakH: 0.76, seed: 8.5 },
  { dirX: 0.14, dirZ: -0.99, extraDist: 3.9, radius: 1.7, peakH: 0.94, seed: 11.1 },
];

interface BoatOrbit {
  group: THREE.Group;
  rx: number;
  rz: number;
  speed: number;
  phase: number;
  dir: 1 | -1;
}

interface GullSpec {
  root: THREE.Group;
  leftWing: THREE.Group;
  rightWing: THREE.Group;
  cx: number;
  cz: number;
  orbitR: number;
  alt: number;
  speed: number;
  phase: number;
}

export class ArchipelagoSceneRig {
  readonly root = new THREE.Group();
  private readonly isletHolders: THREE.Group[] = [];
  private readonly lighthouseBeaconRotor = new THREE.Group();
  private readonly lighthouseBeamMat: THREE.MeshBasicMaterial;
  private readonly lighthouseGlowMat: THREE.MeshBasicMaterial;
  private readonly boats: BoatOrbit[] = [];
  private readonly gulls: GullSpec[] = [];
  private baseOrbitR = 7.5;
  private readonly disposables: { dispose(): void }[] = [];

  constructor() {
    this.root.visible = false;

    const isletMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02,
    });
    const surfMat = new THREE.MeshBasicMaterial({
      map: getSurfFoamTexture(),
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const surfPlaneGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const pineCanopyGeo = new THREE.ConeGeometry(0.14, 0.32, 7);
    pineCanopyGeo.translate(0, 0.16, 0);
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x2d6e38, roughness: 0.8 });

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xe8dfd0, roughness: 0.65, metalness: 0.04 });
    const stripeRedMat = new THREE.MeshStandardMaterial({ color: 0xb8332a, roughness: 0.56, metalness: 0.06 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xdca946, roughness: 0.28, metalness: 0.82 });
    this.lighthouseGlowMat = new THREE.MeshBasicMaterial({ color: 0xfff0b5 });
    this.lighthouseBeamMat = new THREE.MeshBasicMaterial({
      color: 0xfff2c2,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.disposables.push(
      isletMat,
      surfMat,
      surfPlaneGeo,
      pineCanopyGeo,
      pineMat,
      stoneMat,
      stripeRedMat,
      brassMat,
      this.lighthouseGlowMat,
      this.lighthouseBeamMat,
    );

    // ---- 1. Distant Concave-Foot Islets + Skerry Lighthouse ----
    ISLET_SPECS.forEach((spec) => {
      const holder = new THREE.Group();
      const geo = buildIsletGeometry(spec.radius, spec.peakH, spec.seed, Boolean(spec.hasLighthouse));
      const mesh = new THREE.Mesh(geo, isletMat);
      mesh.castShadow = mesh.receiveShadow = true;
      holder.add(mesh);
      this.disposables.push(geo);

      const surf = new THREE.Mesh(surfPlaneGeo, surfMat);
      surf.position.y = -0.136;
      surf.scale.set(spec.radius * 2.45, 1, spec.radius * 2.45);
      surf.renderOrder = 2;
      holder.add(surf);

      if (spec.hasLighthouse) {
        // Rigid (`0°` sway) stone & crimson-striped reef lighthouse (`SKILL.md` Rule 8)
        const lh = new THREE.Group();
        lh.position.set(0, spec.peakH - 0.22, 0);

        const plinthGeo = new THREE.CylinderGeometry(0.24, 0.29, 0.16, 10);
        const seg1Geo = new THREE.CylinderGeometry(0.18, 0.22, 0.26, 12);
        const seg2Geo = new THREE.CylinderGeometry(0.15, 0.18, 0.24, 12);
        const seg3Geo = new THREE.CylinderGeometry(0.13, 0.15, 0.22, 12);
        const galleryGeo = new THREE.CylinderGeometry(0.19, 0.16, 0.06, 12);
        const lanternGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.16, 10);
        const domeGeo = new THREE.ConeGeometry(0.15, 0.14, 12);

        const plinth = new THREE.Mesh(plinthGeo, stoneMat);
        plinth.position.y = 0.08;
        const s1 = new THREE.Mesh(seg1Geo, stoneMat);
        s1.position.y = 0.29;
        const s2 = new THREE.Mesh(seg2Geo, stripeRedMat);
        s2.position.y = 0.54;
        const s3 = new THREE.Mesh(seg3Geo, stoneMat);
        s3.position.y = 0.77;
        const gal = new THREE.Mesh(galleryGeo, brassMat);
        gal.position.y = 0.91;
        const lanternCore = new THREE.Mesh(lanternGeo, this.lighthouseGlowMat);
        lanternCore.position.y = 1.01;
        const dome = new THREE.Mesh(domeGeo, brassMat);
        dome.position.y = 1.15;
        plinth.castShadow = s1.castShadow = s2.castShadow = s3.castShadow = dome.castShadow = true;

        // Dual opposing 360° Fresnel volumetric searchlight cones
        const beamGeo = new THREE.ConeGeometry(0.42, 3.2, 14, 1, true);
        beamGeo.translate(0, -1.6, 0);
        beamGeo.rotateX(Math.PI / 2);
        const beamA = new THREE.Mesh(beamGeo, this.lighthouseBeamMat);
        const beamB = new THREE.Mesh(beamGeo, this.lighthouseBeamMat);
        beamB.rotation.y = Math.PI;
        beamA.renderOrder = beamB.renderOrder = 5;
        this.lighthouseBeaconRotor.position.y = 1.01;
        this.lighthouseBeaconRotor.add(beamA, beamB);

        lh.add(plinth, s1, s2, s3, gal, lanternCore, dome, this.lighthouseBeaconRotor);
        holder.add(lh);
        this.disposables.push(plinthGeo, seg1Geo, seg2Geo, seg3Geo, galleryGeo, lanternGeo, domeGeo, beamGeo);
      } else {
        // Miniature coastal pines clustered on upper slopes
        for (let k = 0; k < 5; k++) {
          const a = k * 1.35 + spec.seed;
          const rr = spec.radius * (0.22 + 0.18 * (k % 2));
          const tree = new THREE.Mesh(pineCanopyGeo, pineMat);
          const u = rr / spec.radius;
          const ty = -0.155 + Math.pow(Math.max(0, 1 - u), 2.15) * spec.peakH - 0.03;
          tree.position.set(Math.cos(a) * rr, ty, Math.sin(a) * rr);
          tree.scale.setScalar(0.85 + (k % 3) * 0.22);
          tree.castShadow = true;
          holder.add(tree);
        }
      }

      this.isletHolders.push(holder);
      this.root.add(holder);
    });

    // ---- 2. Distant Cruising Sailboats ----
    const hullGeo = new THREE.BoxGeometry(0.46, 0.11, 0.16);
    const mastGeo = new THREE.CylinderGeometry(0.014, 0.018, 0.52, 6);
    const sailGeo = new THREE.ConeGeometry(0.19, 0.44, 3);
    sailGeo.scale(1, 1, 0.22);
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: 0.55 });
    const sailMat = new THREE.MeshStandardMaterial({ color: 0xfbf6ea, roughness: 0.65, side: THREE.DoubleSide });
    this.disposables.push(hullGeo, mastGeo, sailGeo, hullMat, sailMat);

    for (let i = 0; i < 3; i++) {
      const boat = new THREE.Group();
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.position.y = 0.03;
      const mast = new THREE.Mesh(mastGeo, hullMat);
      mast.position.set(0.03, 0.28, 0);
      const sail = new THREE.Mesh(sailGeo, sailMat);
      sail.position.set(-0.02, 0.3, 0);
      sail.rotation.y = Math.PI / 2;
      hull.castShadow = sail.castShadow = true;
      boat.add(hull, mast, sail);
      this.root.add(boat);
      this.boats.push({
        group: boat,
        rx: 1,
        rz: 1,
        speed: 0.055 + i * 0.014,
        phase: (i * Math.PI * 2) / 3 + 0.4,
        dir: i % 2 === 0 ? 1 : -1,
      });
    }

    // ---- 3. Soaring Coastal Seagulls ----
    const bodyGeo = new THREE.ConeGeometry(0.032, 0.16, 6);
    bodyGeo.rotateX(Math.PI / 2);
    const wingGeo = new THREE.BoxGeometry(0.16, 0.012, 0.055);
    wingGeo.translate(0.08, 0, 0);
    const gullMat = new THREE.MeshStandardMaterial({ color: 0xf7f9fb, roughness: 0.5 });
    this.disposables.push(bodyGeo, wingGeo, gullMat);

    for (let i = 0; i < 5; i++) {
      const gull = new THREE.Group();
      gull.add(new THREE.Mesh(bodyGeo, gullMat));
      const lw = new THREE.Group();
      const rw = new THREE.Group();
      const lwMesh = new THREE.Mesh(wingGeo, gullMat);
      lwMesh.scale.x = -1;
      lw.add(lwMesh);
      rw.add(new THREE.Mesh(wingGeo, gullMat));
      gull.add(lw, rw);
      this.root.add(gull);
      this.gulls.push({
        root: gull,
        leftWing: lw,
        rightWing: rw,
        cx: Math.cos(i * 1.25) * 4.5,
        cz: Math.sin(i * 1.25) * 3.8,
        orbitR: 1.8 + (i % 3) * 0.85,
        alt: 1.9 + (i % 3) * 0.38,
        speed: 0.38 + (i % 2) * 0.11,
        phase: i * 1.4,
      });
    }
  }

  /** Anchors outer islets, sea lanes, and gull thermals safely outside the active board's moat. */
  layoutAroundBoard(moatMaxX: number, moatMaxZ: number): void {
    const baseR = Math.max(moatMaxX, moatMaxZ);
    this.baseOrbitR = baseR;

    ISLET_SPECS.forEach((spec, idx) => {
      const holder = this.isletHolders[idx];
      if (!holder) return;
      const dist = baseR + spec.extraDist;
      holder.position.set(spec.dirX * dist, 0, spec.dirZ * dist);
    });

    this.boats.forEach((b, idx) => {
      b.rx = moatMaxX + 2.4 + idx * 1.45;
      b.rz = moatMaxZ + 2.1 + idx * 1.25;
    });

    this.gulls.forEach((g, idx) => {
      const a = idx * ((Math.PI * 2) / this.gulls.length) + 0.5;
      g.cx = Math.cos(a) * (baseR + 2.2);
      g.cz = Math.sin(a) * (baseR + 1.8);
    });

    this.updateEco(performance.now());
  }

  applyTheme(theme: BoardTheme, visible: boolean): void {
    this.root.visible = visible;
    if (!visible) return;
    if (theme === 'night') {
      this.lighthouseBeamMat.opacity = 0.52;
      this.lighthouseGlowMat.color.setHex(0xffe89e);
    } else if (theme === 'sunset') {
      this.lighthouseBeamMat.opacity = 0.34;
      this.lighthouseGlowMat.color.setHex(0xffe29a);
    } else {
      this.lighthouseBeamMat.opacity = 0.08;
      this.lighthouseGlowMat.color.setHex(0xfff8dc);
    }
    void this.baseOrbitR;
  }

  updateEco(nowMs: number): void {
    if (!this.root.visible) return;
    const t = nowMs * 0.001;

    // 360° steady Fresnel lighthouse rotation (`0°` tower sway)
    this.lighthouseBeaconRotor.rotation.y = (t * 0.65) % (Math.PI * 2);

    // Smooth elliptical sailboat cruising + gentle wave pitch/roll
    for (const b of this.boats) {
      const ang = b.phase + b.dir * t * b.speed;
      const x = Math.cos(ang) * b.rx;
      const z = Math.sin(ang) * b.rz;
      const dx = -Math.sin(ang) * b.rx * b.dir;
      const dz = Math.cos(ang) * b.rz * b.dir;
      b.group.position.set(x, -0.125 + Math.sin(t * 2.2 + b.phase) * 0.012, z);
      b.group.rotation.set(
        Math.sin(t * 2.6 + b.phase) * 0.04,
        -Math.atan2(dz, dx),
        Math.cos(t * 1.9 + b.phase) * 0.05,
      );
    }

    // Articulated seagull gliding & wing-flap cycle
    for (const g of this.gulls) {
      const ang = g.phase + t * g.speed;
      const x = g.cx + Math.cos(ang) * g.orbitR;
      const z = g.cz + Math.sin(ang) * g.orbitR;
      const dx = -Math.sin(ang);
      const dz = Math.cos(ang);
      const flap = Math.sin(t * 5.8 + g.phase * 2.1) * 0.42;
      g.root.position.set(x, g.alt + Math.sin(t * 1.4 + g.phase) * 0.08, z);
      g.root.rotation.set(0, Math.atan2(dx, dz), -0.18);
      g.leftWing.rotation.z = -flap;
      g.rightWing.rotation.z = flap;
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
