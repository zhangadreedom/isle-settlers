// Collector's-edition 3D tabletop ritual props surrounding the hexagonal board
// on `walnut` and `chart` backdrops:
// 1. 6-slot Walnut & Brass Bank Organizer Tray with live-height resource & dev card stacks
// 2. Sculpted Longest Road & Largest Army gilded easel plaques with live player wax seals
// 3. Brass & blown-glass Oil Lantern (casting real warm PointLight in Sunset/Night) +
//    open-face Pocket Chronometer & leather-bound Spyglass
// 4. Procedural octagonal walnut & crimson-baize Dice Tray fallback (used before GLB loads
//    or in single-file `dist-embed` builds)

import * as THREE from 'three/webgpu';
import type { BoardTheme } from './BoardRenderer';
import { PLAYER_COLORS, RESOURCE_COLORS } from './palette';

export interface TabletopState {
  bank: readonly number[];
  devDeckLen: number;
  longestRoadOwner: number | null;
  largestArmyOwner: number | null;
  seafaring?: boolean;
}

const RES_TITLES = ['砖', '木', '羊', '麦', '矿'] as const;
const RES_HEX = RESOURCE_COLORS;

function makeCardTopTexture(kind: number | 'dev'): THREE.CanvasTexture {
  const w = 128;
  const h = 176;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  if (kind === 'dev') {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#2a3568');
    g.addColorStop(0.5, '#1d254c');
    g.addColorStop(1, '#141a38');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#dfb456';
    ctx.lineWidth = 5;
    ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(13, 13, w - 26, h - 26);

    // Ornate compass star medallion
    ctx.save();
    ctx.translate(w / 2, h / 2 - 6);
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const rOuter = k % 2 === 0 ? 30 : 18;
      ctx.lineTo(Math.cos(a) * rOuter, Math.sin(a) * rOuter);
      const aMid = a + Math.PI / 8;
      ctx.lineTo(Math.cos(aMid) * 8, Math.sin(aMid) * 8);
    }
    ctx.closePath();
    ctx.fillStyle = '#e7be5e';
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#f4d98c';
    ctx.font = '700 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('发展卡', w / 2, h - 24);
  } else {
    const col = new THREE.Color(RES_HEX[kind] ?? 0x888888);
    const hexCss = `#${col.getHexString()}`;
    ctx.fillStyle = '#f6efe0';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = hexCss;
    ctx.fillRect(8, 8, w - 16, h - 16);

    ctx.strokeStyle = 'rgba(255, 248, 230, 0.88)';
    ctx.lineWidth = 3;
    ctx.strokeRect(13, 13, w - 26, h - 26);

    // Warm sunlit vignette inside card art box
    const rg = ctx.createRadialGradient(w / 2, h / 2 - 8, 6, w / 2, h / 2 - 8, 52);
    rg.addColorStop(0, 'rgba(255,255,255,0.28)');
    rg.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = rg;
    ctx.fillRect(14, 14, w - 28, h - 28);

    ctx.fillStyle = 'rgba(252, 246, 234, 0.95)';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2 - 6, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#c89632';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = hexCss;
    ctx.font = '800 30px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(RES_TITLES[kind] ?? '', w / 2, h / 2 - 5);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makePlaqueTexture(kind: 'road' | 'army', seafaring: boolean): THREE.CanvasTexture {
  const w = 256;
  const h = 192;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#233040');
  g.addColorStop(1, '#141d28');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#e0b34e';
  ctx.lineWidth = 7;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.strokeStyle = 'rgba(224, 179, 78, 0.48)';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 16, w - 32, h - 32);

  ctx.fillStyle = '#f5d27a';
  ctx.font = '800 28px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  const title = kind === 'road' ? (seafaring ? '最长商路' : '最长道路') : '最大骑士';
  ctx.fillText(title, w / 2, 58);

  ctx.fillStyle = 'rgba(245, 210, 122, 0.85)';
  ctx.font = '600 18px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(kind === 'road' ? '连续 ≥ 5 段夺冠' : '出战 ≥ 3 骑夺冠', w / 2, 92);

  // +2 VP medallion pill
  ctx.fillStyle = 'rgba(234, 176, 52, 0.22)';
  ctx.strokeStyle = '#eab034';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(w / 2 - 54, 114, 108, 42, 21);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffe294';
  ctx.font = '800 24px system-ui, sans-serif';
  ctx.fillText('+2 VP', w / 2, 143);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeClockDialTexture(): THREE.CanvasTexture {
  const size = 192;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;

  const g = ctx.createRadialGradient(half, half, 8, half, half, half - 4);
  g.addColorStop(0, '#fffcf2');
  g.addColorStop(0.82, '#f2e6cc');
  g.addColorStop(1, '#d5c19a');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(half, half, half - 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#3c2b1a';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(half, half, half - 12, 0, Math.PI * 2);
  ctx.stroke();

  for (let k = 0; k < 60; k++) {
    const a = (k * Math.PI * 2) / 60;
    const major = k % 5 === 0;
    const r0 = major ? half - 24 : half - 18;
    const r1 = half - 12;
    ctx.beginPath();
    ctx.moveTo(half + Math.cos(a) * r0, half + Math.sin(a) * r0);
    ctx.lineTo(half + Math.cos(a) * r1, half + Math.sin(a) * r1);
    ctx.strokeStyle = major ? '#231c14' : 'rgba(58, 44, 24, 0.45)';
    ctx.lineWidth = major ? 2.6 : 1.1;
    ctx.stroke();
  }

  const numerals = ['XII', 'III', 'VI', 'IX'] as const;
  ctx.fillStyle = '#1f2630';
  ctx.font = '700 18px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  numerals.forEach((txt, idx) => {
    const a = -Math.PI / 2 + (idx * Math.PI) / 2;
    ctx.fillText(txt, half + Math.cos(a) * (half - 38), half + Math.sin(a) * (half - 38));
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Builds a sculpted procedural octagonal walnut, brass & crimson-baize dice tray fallback. */
export function buildFallbackDiceTray(): { group: THREE.Group; disposables: { dispose(): void }[] } {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];

  const walnutMat = new THREE.MeshStandardMaterial({ color: 0x56351e, roughness: 0.48, metalness: 0.08 });
  const baizeMat = new THREE.MeshStandardMaterial({ color: 0x821d26, roughness: 0.88, metalness: 0.02 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xdca946, roughness: 0.25, metalness: 0.86 });

  const floorGeo = new THREE.CylinderGeometry(0.68, 0.72, 0.036, 8);
  floorGeo.rotateY(Math.PI / 8);
  const floorMesh = new THREE.Mesh(floorGeo, baizeMat);
  floorMesh.position.y = 0.018;
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // 8 mitered raised walnut rim walls + brass corner studs
  const wallGeo = new THREE.BoxGeometry(0.58, 0.11, 0.09);
  const studGeo = new THREE.CylinderGeometry(0.036, 0.04, 0.122, 8);
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const wall = new THREE.Mesh(wallGeo, walnutMat);
    wall.position.set(Math.sin(a) * 0.69, 0.055, Math.cos(a) * 0.69);
    wall.rotation.y = a;
    wall.castShadow = wall.receiveShadow = true;
    group.add(wall);

    const ca = a + Math.PI / 8;
    const stud = new THREE.Mesh(studGeo, brassMat);
    stud.position.set(Math.sin(ca) * 0.73, 0.062, Math.cos(ca) * 0.73);
    stud.castShadow = true;
    group.add(stud);
  }

  disposables.push(walnutMat, baizeMat, brassMat, floorGeo, wallGeo, studGeo);
  return { group, disposables };
}

export class TabletopPropsRig {
  readonly root = new THREE.Group();
  private readonly bankGroup = new THREE.Group();
  private readonly plaquesGroup = new THREE.Group();
  private readonly curiosGroup = new THREE.Group();
  private readonly lanternLight: THREE.PointLight;
  private readonly flameCore: THREE.Mesh;
  private readonly flameOuter: THREE.Mesh;
  private readonly watchMinuteHand: THREE.Group;
  private readonly watchSecondHand: THREE.Group;

  private readonly cardStacks: THREE.Mesh[] = [];
  private readonly devStack: THREE.Mesh;
  private readonly roadPlaqueFace: THREE.Mesh;
  private readonly roadPlaqueMat: THREE.MeshStandardMaterial;
  private roadTexSea = false;
  private readonly roadSealMat: THREE.MeshStandardMaterial;
  private readonly roadCrown: THREE.Mesh;
  private readonly armySealMat: THREE.MeshStandardMaterial;
  private readonly armyCrown: THREE.Mesh;
  private readonly disposables: { dispose(): void }[] = [];

  constructor() {
    const walnutDark = new THREE.MeshStandardMaterial({ color: 0x51321c, roughness: 0.46, metalness: 0.08 });
    const walnutWarm = new THREE.MeshStandardMaterial({ color: 0x6f4729, roughness: 0.52, metalness: 0.06 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xdfb04a, roughness: 0.24, metalness: 0.86 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x263240, roughness: 0.32, metalness: 0.82 });
    const cardEdgeMat = new THREE.MeshStandardMaterial({ color: 0xefe5cf, roughness: 0.72, metalness: 0.02 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xfff6e5,
      roughness: 0.12,
      metalness: 0.05,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.disposables.push(walnutDark, walnutWarm, brassMat, steelMat, cardEdgeMat, glassMat);

    // ---- 1. 6-Slot Bank Resource & Development Card Organizer Tray ----
    const trayW = 3.16;
    const trayD = 0.92;
    const baseGeo = new THREE.BoxGeometry(trayW, 0.055, trayD);
    const baseMesh = new THREE.Mesh(baseGeo, walnutDark);
    baseMesh.position.y = 0.028;
    baseMesh.castShadow = baseMesh.receiveShadow = true;

    const rimFrontGeo = new THREE.BoxGeometry(trayW + 0.06, 0.095, 0.075);
    const rimBackGeo = new THREE.BoxGeometry(trayW + 0.06, 0.145, 0.085);
    const rimFront = new THREE.Mesh(rimFrontGeo, walnutWarm);
    rimFront.position.set(0, 0.048, trayD * 0.5 - 0.02);
    const rimBack = new THREE.Mesh(rimBackGeo, walnutWarm);
    rimBack.position.set(0, 0.072, -trayD * 0.5 + 0.02);
    rimFront.castShadow = rimBack.castShadow = true;
    rimFront.receiveShadow = rimBack.receiveShadow = true;
    this.bankGroup.add(baseMesh, rimFront, rimBack);

    const divGeo = new THREE.BoxGeometry(0.048, 0.12, trayD - 0.08);
    const cornerStudGeo = new THREE.CylinderGeometry(0.038, 0.042, 0.155, 8);
    for (let i = 0; i <= 6; i++) {
      const x = -trayW * 0.5 + (i * trayW) / 6;
      const div = new THREE.Mesh(divGeo, i === 5 ? brassMat : walnutWarm);
      div.position.set(x, 0.062, 0);
      div.castShadow = div.receiveShadow = true;
      this.bankGroup.add(div);
    }
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const stud = new THREE.Mesh(cornerStudGeo, brassMat);
        stud.position.set(sx * (trayW * 0.5 + 0.01), 0.075, sz * (trayD * 0.5 - 0.01));
        stud.castShadow = true;
        this.bankGroup.add(stud);
      }
    }

    const cardStackGeo = new THREE.BoxGeometry(0.41, 0.24, 0.62);
    cardStackGeo.translate(0, 0.12, 0);
    const badgeGeo = new THREE.BoxGeometry(0.28, 0.032, 0.055);
    this.disposables.push(baseGeo, rimFrontGeo, rimBackGeo, divGeo, cornerStudGeo, cardStackGeo, badgeGeo);

    for (let r = 0; r < 5; r++) {
      const slotX = -trayW * 0.5 + ((r + 0.5) * trayW) / 6;
      const topTex = makeCardTopTexture(r);
      const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.48, metalness: 0.04 });
      const stack = new THREE.Mesh(cardStackGeo, [
        cardEdgeMat,
        cardEdgeMat,
        topMat,
        cardEdgeMat,
        cardEdgeMat,
        cardEdgeMat,
      ]);
      stack.position.set(slotX, 0.056, -0.02);
      stack.castShadow = stack.receiveShadow = true;
      this.bankGroup.add(stack);
      this.cardStacks.push(stack);

      const crestMat = new THREE.MeshStandardMaterial({ color: RES_HEX[r], roughness: 0.35, metalness: 0.18 });
      const crest = new THREE.Mesh(badgeGeo, crestMat);
      crest.position.set(slotX, 0.092, trayD * 0.5 - 0.015);
      this.bankGroup.add(crest);
      this.disposables.push(topTex, topMat, crestMat);
    }

    const devSlotX = -trayW * 0.5 + (5.5 * trayW) / 6;
    const devTex = makeCardTopTexture('dev');
    const devTopMat = new THREE.MeshStandardMaterial({ map: devTex, roughness: 0.38, metalness: 0.16 });
    this.devStack = new THREE.Mesh(cardStackGeo, [
      cardEdgeMat,
      cardEdgeMat,
      devTopMat,
      cardEdgeMat,
      cardEdgeMat,
      cardEdgeMat,
    ]);
    this.devStack.position.set(devSlotX, 0.056, -0.02);
    this.devStack.castShadow = this.devStack.receiveShadow = true;
    this.bankGroup.add(this.devStack);
    this.disposables.push(devTex, devTopMat);

    // ---- 2. Honor Plaques (`最长道路 +2` & `最大骑士 +2`) ----
    const plaqueBoardGeo = new THREE.BoxGeometry(0.92, 0.72, 0.065);
    const plaqueRimGeo = new THREE.BoxGeometry(0.98, 0.78, 0.045);
    const easelLegGeo = new THREE.BoxGeometry(0.06, 0.58, 0.06);
    const sealGeo = new THREE.CylinderGeometry(0.115, 0.125, 0.045, 16);
    sealGeo.rotateX(Math.PI / 2);
    const crownGeo = new THREE.ConeGeometry(0.11, 0.15, 5);
    this.disposables.push(plaqueBoardGeo, plaqueRimGeo, easelLegGeo, sealGeo, crownGeo);

    const buildEasel = (
      tex: THREE.CanvasTexture,
      sealColorHex: number,
      offsetX: number,
    ): {
      face: THREE.Mesh;
      faceMat: THREE.MeshStandardMaterial;
      sealMat: THREE.MeshStandardMaterial;
      crown: THREE.Mesh;
    } => {
      const holder = new THREE.Group();
      holder.position.set(offsetX, 0, 0);

      const tilt = new THREE.Group();
      tilt.position.set(0, 0.37, 0);
      tilt.rotation.x = -0.34;

      const rim = new THREE.Mesh(plaqueRimGeo, brassMat);
      rim.position.z = -0.012;
      rim.castShadow = rim.receiveShadow = true;

      const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.36, metalness: 0.18 });
      const face = new THREE.Mesh(plaqueBoardGeo, [
        steelMat,
        steelMat,
        steelMat,
        steelMat,
        faceMat,
        steelMat,
      ]);
      face.castShadow = face.receiveShadow = true;

      const sealMat = new THREE.MeshStandardMaterial({ color: sealColorHex, roughness: 0.34, metalness: 0.22 });
      const seal = new THREE.Mesh(sealGeo, sealMat);
      seal.position.set(0.32, -0.22, 0.042);
      seal.castShadow = true;

      const crown = new THREE.Mesh(crownGeo, brassMat);
      crown.position.set(0, 0.44, 0);
      crown.castShadow = true;
      crown.visible = false;

      tilt.add(rim, face, seal, crown);

      const backLeg = new THREE.Mesh(easelLegGeo, walnutDark);
      backLeg.position.set(0, 0.26, -0.22);
      backLeg.rotation.x = 0.44;
      backLeg.castShadow = true;

      holder.add(tilt, backLeg);
      this.plaquesGroup.add(holder);
      this.disposables.push(tex, faceMat, sealMat);
      return { face, faceMat, sealMat, crown };
    };

    const roadEasel = buildEasel(makePlaqueTexture('road', false), 0x566370, -0.58);
    const armyEasel = buildEasel(makePlaqueTexture('army', false), 0x566370, 0.58);
    this.roadPlaqueFace = roadEasel.face;
    this.roadPlaqueMat = roadEasel.faceMat;
    this.roadSealMat = roadEasel.sealMat;
    this.roadCrown = roadEasel.crown;
    this.armySealMat = armyEasel.sealMat;
    this.armyCrown = armyEasel.crown;

    // ---- 3. Tabletop Curios: Brass Oil Lantern + Chronometer + Spyglass ----
    const lantern = new THREE.Group();
    const lBaseGeo = new THREE.CylinderGeometry(0.24, 0.31, 0.09, 18);
    const lFontGeo = new THREE.CylinderGeometry(0.22, 0.25, 0.16, 18);
    const lCollarGeo = new THREE.CylinderGeometry(0.14, 0.19, 0.07, 16);
    const lGlassGeo = new THREE.CylinderGeometry(0.15, 0.18, 0.44, 16, 1, true);
    const lCapGeo = new THREE.ConeGeometry(0.22, 0.14, 16);
    const lRingGeo = new THREE.TorusGeometry(0.08, 0.016, 8, 16);

    const lBase = new THREE.Mesh(lBaseGeo, brassMat);
    lBase.position.y = 0.045;
    const lFont = new THREE.Mesh(lFontGeo, steelMat);
    lFont.position.y = 0.16;
    const lCollar = new THREE.Mesh(lCollarGeo, brassMat);
    lCollar.position.y = 0.27;
    const lGlass = new THREE.Mesh(lGlassGeo, glassMat);
    lGlass.position.y = 0.51;
    lGlass.renderOrder = 4;
    const lCap = new THREE.Mesh(lCapGeo, brassMat);
    lCap.position.y = 0.78;
    const lRing = new THREE.Mesh(lRingGeo, brassMat);
    lRing.position.y = 0.91;
    lBase.castShadow = lFont.castShadow = lCollar.castShadow = lCap.castShadow = true;
    lBase.receiveShadow = lFont.receiveShadow = true;

    // Specular=0 blackbody flame core + amber outer tongue (`SKILL.md` Rule 7)
    const flameCoreGeo = new THREE.ConeGeometry(0.038, 0.13, 10);
    flameCoreGeo.translate(0, 0.065, 0);
    const flameOuterGeo = new THREE.ConeGeometry(0.062, 0.19, 10);
    flameOuterGeo.translate(0, 0.095, 0);
    const flameCoreMat = new THREE.MeshBasicMaterial({ color: 0xfff4b8 });
    const flameOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff8c1a,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.flameCore = new THREE.Mesh(flameCoreGeo, flameCoreMat);
    this.flameCore.position.y = 0.32;
    this.flameOuter = new THREE.Mesh(flameOuterGeo, flameOuterMat);
    this.flameOuter.position.y = 0.31;
    this.flameOuter.renderOrder = 3;

    this.lanternLight = new THREE.PointLight(0xffaa44, 0.2, 11, 1.5);
    this.lanternLight.position.set(0, 0.54, 0);
    this.lanternLight.castShadow = false;

    lantern.add(lBase, lFont, lCollar, lGlass, lCap, lRing, this.flameOuter, this.flameCore, this.lanternLight);
    lantern.position.set(-0.42, 0, -0.14);
    this.curiosGroup.add(lantern);

    // Open-face Brass Pocket Chronometer
    const watch = new THREE.Group();
    const wCaseGeo = new THREE.CylinderGeometry(0.24, 0.25, 0.065, 24);
    const wDialGeo = new THREE.CircleGeometry(0.21, 24);
    wDialGeo.rotateX(-Math.PI / 2);
    const wDialTex = makeClockDialTexture();
    const wDialMat = new THREE.MeshStandardMaterial({ map: wDialTex, roughness: 0.32, metalness: 0.06 });
    const wCase = new THREE.Mesh(wCaseGeo, brassMat);
    wCase.position.y = 0.033;
    wCase.castShadow = wCase.receiveShadow = true;
    const wDial = new THREE.Mesh(wDialGeo, wDialMat);
    wDial.position.y = 0.068;

    const minHandGeo = new THREE.BoxGeometry(0.018, 0.008, 0.15);
    minHandGeo.translate(0, 0, -0.06);
    const secHandGeo = new THREE.BoxGeometry(0.01, 0.008, 0.17);
    secHandGeo.translate(0, 0, -0.07);
    this.watchMinuteHand = new THREE.Group();
    this.watchMinuteHand.position.y = 0.074;
    this.watchMinuteHand.add(new THREE.Mesh(minHandGeo, steelMat));
    this.watchSecondHand = new THREE.Group();
    this.watchSecondHand.position.y = 0.078;
    this.watchSecondHand.add(new THREE.Mesh(secHandGeo, brassMat));

    watch.add(wCase, wDial, this.watchMinuteHand, this.watchSecondHand);
    watch.position.set(0.32, 0, 0.22);
    watch.rotation.y = -0.42;
    this.curiosGroup.add(watch);

    // Leather-wrapped Brass Spyglass
    const spyglass = new THREE.Group();
    const tube1Geo = new THREE.CylinderGeometry(0.062, 0.056, 0.42, 14);
    tube1Geo.rotateZ(Math.PI / 2);
    const tube2Geo = new THREE.CylinderGeometry(0.048, 0.042, 0.34, 14);
    tube2Geo.rotateZ(Math.PI / 2);
    const tube3Geo = new THREE.CylinderGeometry(0.036, 0.032, 0.26, 14);
    tube3Geo.rotateZ(Math.PI / 2);
    const t1 = new THREE.Mesh(tube1Geo, walnutDark);
    const t2 = new THREE.Mesh(tube2Geo, brassMat);
    t2.position.x = 0.32;
    const t3 = new THREE.Mesh(tube3Geo, brassMat);
    t3.position.x = 0.56;
    t1.castShadow = t2.castShadow = t3.castShadow = true;
    spyglass.add(t1, t2, t3);
    spyglass.position.set(0.12, 0.062, -0.32);
    spyglass.rotation.y = 0.36;
    this.curiosGroup.add(spyglass);

    this.disposables.push(
      lBaseGeo,
      lFontGeo,
      lCollarGeo,
      lGlassGeo,
      lCapGeo,
      lRingGeo,
      flameCoreGeo,
      flameOuterGeo,
      flameCoreMat,
      flameOuterMat,
      wCaseGeo,
      wDialGeo,
      wDialTex,
      wDialMat,
      minHandGeo,
      secHandGeo,
      tube1Geo,
      tube2Geo,
      tube3Geo,
    );

    this.root.add(this.bankGroup, this.plaquesGroup, this.curiosGroup);
  }

  /** Repositions all 3D tabletop groups cleanly outside the hexagonal moat frame. */
  layoutAroundBoard(moatMaxX: number, moatMaxZ: number, hasRaidChannel: boolean): void {
    const yTable = -0.15;
    // West-Southwest: 6-slot Bank Resource & Dev Card Tray (clear of NW Citadels raid channel)
    this.bankGroup.position.set(-(moatMaxX + 1.38), yTable, moatMaxZ * 0.34);
    this.bankGroup.rotation.y = Math.PI * 0.5 - 0.28;

    // Northeast: Longest Road & Largest Army Easel Plaques
    this.plaquesGroup.position.set(moatMaxX + 1.28, yTable, -moatMaxZ * 0.42);
    this.plaquesGroup.rotation.y = -0.44;

    // Northwest (or North-Northeast when Citadels NW Raid Trough is active): Oil Lantern, Watch & Spyglass
    if (hasRaidChannel) {
      this.curiosGroup.position.set(moatMaxX * 0.26, yTable, -(moatMaxZ + 1.18));
      this.curiosGroup.rotation.y = -0.18;
    } else {
      this.curiosGroup.position.set(-(moatMaxX + 1.22), yTable, -moatMaxZ * 0.56);
      this.curiosGroup.rotation.y = 0.48;
    }
  }

  /** Updates bank card pile heights & award plaque wax seals from live match state. */
  setState(state: TabletopState | null): void {
    const bank = state?.bank ?? [19, 19, 19, 19, 19];
    const devLen = state?.devDeckLen ?? 25;
    for (let r = 0; r < 5; r++) {
      const count = Math.max(0, Math.min(24, bank[r] ?? 19));
      const mesh = this.cardStacks[r];
      if (!mesh) continue;
      mesh.visible = count > 0;
      if (count > 0) {
        mesh.scale.y = Math.max(0.08, count / 19);
      }
    }
    this.devStack.visible = devLen > 0;
    if (devLen > 0) {
      this.devStack.scale.y = Math.max(0.08, Math.min(1.25, devLen / 25));
    }

    const wantSea = Boolean(state?.seafaring);
    if (wantSea !== this.roadTexSea) {
      this.roadTexSea = wantSea;
      const nextTex = makePlaqueTexture('road', wantSea);
      this.roadPlaqueMat.map?.dispose();
      this.roadPlaqueMat.map = nextTex;
      this.roadPlaqueMat.needsUpdate = true;
      void this.roadPlaqueFace;
    }

    const roadOwner = state?.longestRoadOwner ?? null;
    if (roadOwner !== null && PLAYER_COLORS[roadOwner] !== undefined) {
      this.roadSealMat.color.setHex(PLAYER_COLORS[roadOwner]);
      this.roadSealMat.emissive.setHex(PLAYER_COLORS[roadOwner]);
      this.roadSealMat.emissiveIntensity = 0.22;
      this.roadCrown.visible = true;
    } else {
      this.roadSealMat.color.setHex(0x566370);
      this.roadSealMat.emissive.setHex(0x000000);
      this.roadSealMat.emissiveIntensity = 0;
      this.roadCrown.visible = false;
    }

    const armyOwner = state?.largestArmyOwner ?? null;
    if (armyOwner !== null && PLAYER_COLORS[armyOwner] !== undefined) {
      this.armySealMat.color.setHex(PLAYER_COLORS[armyOwner]);
      this.armySealMat.emissive.setHex(PLAYER_COLORS[armyOwner]);
      this.armySealMat.emissiveIntensity = 0.22;
      this.armyCrown.visible = true;
    } else {
      this.armySealMat.color.setHex(0x566370);
      this.armySealMat.emissive.setHex(0x000000);
      this.armySealMat.emissiveIntensity = 0;
      this.armyCrown.visible = false;
    }
  }

  /** Adjusts brass oil lantern warmth & real PointLight intensity across Day / Sunset / Night. */
  applyTheme(theme: BoardTheme, visible: boolean): void {
    this.root.visible = visible;
    if (!visible) {
      this.lanternLight.intensity = 0;
      return;
    }
    if (theme === 'night') {
      this.lanternLight.color.setHex(0xffa947);
      this.lanternLight.intensity = 4.6;
      this.lanternLight.distance = 13.5;
    } else if (theme === 'sunset') {
      this.lanternLight.color.setHex(0xff9d3b);
      this.lanternLight.intensity = 2.1;
      this.lanternLight.distance = 10.5;
    } else {
      this.lanternLight.color.setHex(0xffb85c);
      this.lanternLight.intensity = 0.35;
      this.lanternLight.distance = 6.5;
    }
  }

  /** Gentle eco-motion update for lantern wick breath & chronometer hands. */
  updateEco(nowMs: number): void {
    if (!this.root.visible) return;
    const t = nowMs * 0.001;
    const breath = 1 + 0.09 * Math.sin(t * 7.3) + 0.05 * Math.cos(t * 13.1);
    const sway = 0.06 * Math.sin(t * 5.2);
    this.flameCore.scale.set(1, breath, 1);
    this.flameOuter.scale.set(1 + 0.04 * Math.sin(t * 9.1), breath * 1.04, 1);
    this.flameOuter.rotation.z = sway;

    this.watchSecondHand.rotation.y = -((t % 60) / 60) * Math.PI * 2;
    this.watchMinuteHand.rotation.y = -((t / 60) % 60) * (Math.PI * 2 / 60) - 0.8;
  }

  /** World position of resource slot `0..4` (or `5` for dev deck) on the 3D bank tray. */
  bankSlotWorldPosition(slotIndex: number, target = new THREE.Vector3()): THREE.Vector3 {
    const trayW = 3.16;
    const clamped = Math.max(0, Math.min(5, slotIndex));
    const localX = -trayW * 0.5 + ((clamped + 0.5) * trayW) / 6;
    target.set(localX, 0.22, -0.02);
    return this.bankGroup.localToWorld(target);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
