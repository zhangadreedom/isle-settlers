// Collector's-edition 3D tabletop & horizon backdrop system for `BoardRenderer`.
//
// Replaces the legacy flat cyan plane with:
// 1. A watertight bathymetric `InnerLagoon` sea basin strictly inside `Prop_BoardFrame`.
// 2. Switchable outer 3D environments (`walnut` Captain's Astrolabe Desk, `chart`
//    Antique Portolan Vellum Map, and `horizon` Living Archipelago Ocean & Sky Dome).
// 3. An inlaid brass-and-slate sunken Naval Raid Trough for Citadels' NW barbarian fleet
//    when playing on tabletop (`walnut` / `chart`) backdrops.

import * as THREE from 'three/webgpu';
import type { BoardTheme } from './BoardRenderer';

export type BoardBackdrop = 'walnut' | 'chart' | 'archipelago' | 'horizon';

export const BACKDROP_STORAGE_KEY = 'isle.backdrop';
export const BACKDROP_ORDER: readonly BoardBackdrop[] = ['walnut', 'chart', 'archipelago', 'horizon'];

export function readSavedBackdrop(): BoardBackdrop {
  try {
    const raw = localStorage.getItem(BACKDROP_STORAGE_KEY);
    if (raw === 'walnut' || raw === 'chart' || raw === 'archipelago' || raw === 'horizon') return raw;
  } catch {
    // Ignore blocked storage in private browsing / sandboxed embed.
  }
  return 'walnut';
}

export function saveBackdrop(next: BoardBackdrop): void {
  try {
    localStorage.setItem(BACKDROP_STORAGE_KEY, next);
  } catch {
    // Ignore blocked storage.
  }
}

export interface BackdropAtmosphere {
  skyHorizon: number;
  skyMid: number;
  skyZenith: number;
  skyLower: number;
  fogColor: number;
  deckTint: number;
  lagoonShallow: number;
  lagoonMid: number;
  lagoonDeep: number;
  inlayOpacity: number;
  inlayColor: number;
}

export const BACKDROP_ATMOSPHERES: Record<BoardBackdrop, Record<BoardTheme, BackdropAtmosphere>> = {
  walnut: {
    day: {
      skyHorizon: 0xf8f1e4,
      skyMid: 0xe6f0f9,
      skyZenith: 0xcbe1f5,
      skyLower: 0xf1e6d4,
      fogColor: 0xf4ecde,
      deckTint: 0xffffff,
      lagoonShallow: 0x64eaf3,
      lagoonMid: 0x34c4e2,
      lagoonDeep: 0x2099c4,
      inlayOpacity: 0.76,
      inlayColor: 0xb57d24,
    },
    sunset: {
      skyHorizon: 0xf5caa8,
      skyMid: 0xc98b84,
      skyZenith: 0x594263,
      skyLower: 0xdcb494,
      fogColor: 0xebc2a4,
      deckTint: 0xffdfc4,
      lagoonShallow: 0x4ccbd9,
      lagoonMid: 0x2692b5,
      lagoonDeep: 0x18668a,
      inlayOpacity: 0.82,
      inlayColor: 0xc48228,
    },
    night: {
      skyHorizon: 0x1d2d42,
      skyMid: 0x121d2e,
      skyZenith: 0x09101c,
      skyLower: 0x141f2e,
      fogColor: 0x182638,
      deckTint: 0x6f849e,
      lagoonShallow: 0x2ab2c9,
      lagoonMid: 0x15688a,
      lagoonDeep: 0x0b3a54,
      inlayOpacity: 0.75,
      inlayColor: 0xd8c38c,
    },
  },
  chart: {
    day: {
      skyHorizon: 0xfbf6ec,
      skyMid: 0xedf3f9,
      skyZenith: 0xd6e7f6,
      skyLower: 0xf5ede0,
      fogColor: 0xf7f1e5,
      deckTint: 0xffffff,
      lagoonShallow: 0x64eaf3,
      lagoonMid: 0x34c4e2,
      lagoonDeep: 0x2099c4,
      inlayOpacity: 0.82,
      inlayColor: 0xffffff,
    },
    sunset: {
      skyHorizon: 0xf7cfb0,
      skyMid: 0xcf928a,
      skyZenith: 0x5c4566,
      skyLower: 0xe2bc9c,
      fogColor: 0xeec8ab,
      deckTint: 0xffe2c8,
      lagoonShallow: 0x4ccbd9,
      lagoonMid: 0x2692b5,
      lagoonDeep: 0x18668a,
      inlayOpacity: 0.85,
      inlayColor: 0xffe6c7,
    },
    night: {
      skyHorizon: 0x1e2f45,
      skyMid: 0x131f30,
      skyZenith: 0x09101c,
      skyLower: 0x152130,
      fogColor: 0x19283b,
      deckTint: 0x687e99,
      lagoonShallow: 0x2ab2c9,
      lagoonMid: 0x15688a,
      lagoonDeep: 0x0b3a54,
      inlayOpacity: 0.74,
      inlayColor: 0xb8cde6,
    },
  },
  archipelago: {
    day: {
      skyHorizon: 0xe8f9ff,
      skyMid: 0x8ed2f6,
      skyZenith: 0x4ca6e6,
      skyLower: 0x4ec6e2,
      fogColor: 0xd4f2fc,
      deckTint: 0xffffff,
      lagoonShallow: 0x6ceef6,
      lagoonMid: 0x38c8e6,
      lagoonDeep: 0x249fd0,
      inlayOpacity: 0,
      inlayColor: 0xffffff,
    },
    sunset: {
      skyHorizon: 0xf9b684,
      skyMid: 0xc06f79,
      skyZenith: 0x463058,
      skyLower: 0x367b98,
      fogColor: 0xeba987,
      deckTint: 0xffd4b6,
      lagoonShallow: 0x50d1db,
      lagoonMid: 0x2996b8,
      lagoonDeep: 0x1a6b8d,
      inlayOpacity: 0,
      inlayColor: 0xffffff,
    },
    night: {
      skyHorizon: 0x1d3c5d,
      skyMid: 0x10243b,
      skyZenith: 0x06101e,
      skyLower: 0x0d2a43,
      fogColor: 0x15314d,
      deckTint: 0x78a4cc,
      lagoonShallow: 0x2cb6ce,
      lagoonMid: 0x176c8e,
      lagoonDeep: 0x0d405e,
      inlayOpacity: 0,
      inlayColor: 0xffffff,
    },
  },
  horizon: {
    day: {
      skyHorizon: 0xecf8ff,
      skyMid: 0x9ad5f7,
      skyZenith: 0x5cb0eb,
      skyLower: 0x52c8e4,
      fogColor: 0xd6f3fc,
      deckTint: 0xffffff,
      lagoonShallow: 0x6ceef6,
      lagoonMid: 0x3ccae8,
      lagoonDeep: 0x2aa8d4,
      inlayOpacity: 0,
      inlayColor: 0xffffff,
    },
    sunset: {
      skyHorizon: 0xf7b286,
      skyMid: 0xb86b78,
      skyZenith: 0x483259,
      skyLower: 0x347896,
      fogColor: 0xe8a888,
      deckTint: 0xffd2b5,
      lagoonShallow: 0x4ecfd9,
      lagoonMid: 0x2894b5,
      lagoonDeep: 0x1b6c8e,
      inlayOpacity: 0,
      inlayColor: 0xffffff,
    },
    night: {
      skyHorizon: 0x1c3a59,
      skyMid: 0x0f2238,
      skyZenith: 0x06101e,
      skyLower: 0x0c2840,
      fogColor: 0x142f4a,
      deckTint: 0x76a0c8,
      lagoonShallow: 0x2ab4cc,
      lagoonMid: 0x166a8c,
      lagoonDeep: 0x0d3f5c,
      inlayOpacity: 0,
      inlayColor: 0xffffff,
    },
  },
};

const SQRT3_2 = Math.sqrt(3) / 2;
const HEX_CORNERS: readonly [number, number][] = [
  [0, -1],
  [SQRT3_2, -0.5],
  [SQRT3_2, 0.5],
  [0, 1],
  [-SQRT3_2, 0.5],
  [-SQRT3_2, -0.5],
];

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

let sharedCausticTex: THREE.CanvasTexture | null = null;
let sharedWalnutTex: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;
let sharedChartTex: THREE.CanvasTexture | null = null;
let sharedOceanTex: THREE.CanvasTexture | null = null;
let sharedBrassAstrolabeTex: THREE.CanvasTexture | null = null;
let sharedPortolanOverlayTex: THREE.CanvasTexture | null = null;

/** Seamless 512×512 sunlit water ripple & subtle caustic shimmer map. */
export function getWaterCausticTexture(): THREE.CanvasTexture {
  if (sharedCausticTex) return sharedCausticTex;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#d9f2f7';
  ctx.fillRect(0, 0, size, size);

  // Soft periodic harmonic swells (strictly tileable on [0..size])
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = (y / size) * tau;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * tau;
      const w1 = Math.sin(u * 3 + v * 2 + 0.6 * Math.sin(u * 2 - v * 3));
      const w2 = Math.cos(u * 5 - v * 4 + 0.5 * Math.cos(u * 3 + v * 5));
      const w3 = Math.sin(u * 8 + v * 7);
      const ridge = Math.pow(Math.max(0, 1 - Math.abs(w1 * 0.62 + w2 * 0.38)), 3.2);
      const lum = Math.min(255, Math.max(180, Math.round(214 + w1 * 12 + w3 * 6 + ridge * 34)));
      const idx = (y * size + x) * 4;
      d[idx] = Math.min(255, Math.round(lum * 0.96));
      d[idx + 1] = lum;
      d[idx + 2] = Math.min(255, Math.round(lum * 1.03));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  sharedCausticTex = tex;
  return tex;
}

/** Seamless 1024×1024 bookmatched American black walnut plank albedo & bump textures. */
export function getWalnutWoodTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (sharedWalnutTex) return sharedWalnutTex;
  const size = 1024;
  const cMap = document.createElement('canvas');
  const cBump = document.createElement('canvas');
  cMap.width = cMap.height = size;
  cBump.width = cBump.height = size;
  const ctx = cMap.getContext('2d')!;
  const bctx = cBump.getContext('2d')!;

  const img = ctx.createImageData(size, size);
  const bimg = bctx.createImageData(size, size);
  const d = img.data;
  const bd = bimg.data;
  const planks = 8;
  const plankW = size / planks;
  const tau = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = (y / size) * tau;
    for (let x = 0; x < size; x++) {
      const pIdx = Math.floor(x / plankW);
      const px = (x % plankW) / plankW;
      const seamDist = Math.min(px, 1 - px) * plankW;

      const seed = pIdx * 19.7 + 3.3;
      // Gentle, long-wavelength longitudinal walnut fibers (subtle luxury furniture grain, never zebra stripes)
      const slowWave = 0.32 * Math.sin(v + seed) + 0.14 * Math.cos(v * 2 - seed * 1.4);
      const arch = Math.sin((px - 0.5) * 5.2 + slowWave * 1.35 + seed) * 0.5 + 0.5;
      const fineFiber = Math.sin(px * 140 + slowWave * 6 + v * 2) * 0.5 + 0.5;
      const micro = (hash2(Math.floor(x * 0.7), Math.floor(y * 0.12 + pIdx * 41)) - 0.5) * 0.14;
      const pore = hash2(Math.floor(x * 0.8), Math.floor(y * 0.18 + pIdx * 23)) > 0.94 ? 0.91 : 1;

      const plankTone = 0.94 + 0.09 * hash2(pIdx, 13);
      const grain = Math.max(0, Math.min(1, 0.36 + 0.38 * arch + 0.20 * fineFiber + micro)) * plankTone * pore;
      const lightSeam = seamDist < 2.2 ? 0.80 + 0.20 * (seamDist / 2.2) : 1;

      // Bright Sunlit Golden Honey-Maple / Natural Light Oak (`#d2b07e` .. `#eed3a8`)
      const r = Math.min(255, Math.round((204 + grain * 36) * lightSeam));
      const g = Math.min(255, Math.round((168 + grain * 38) * lightSeam));
      const b = Math.min(255, Math.round((120 + grain * 36) * lightSeam));

      const i = (y * size + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;

      const bh = Math.round((130 + arch * 18 + fineFiber * 18) * lightSeam * pore);
      bd[i] = bd[i + 1] = bd[i + 2] = bh;
      bd[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  bctx.putImageData(bimg, 0, 0);

  const map = new THREE.CanvasTexture(cMap);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const bump = new THREE.CanvasTexture(cBump);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = 4;

  sharedWalnutTex = { map, bump };
  return sharedWalnutTex;
}

/** Seamless 1024×1024 aged Renaissance vellum portolan parchment texture. */
export function getPortolanChartTexture(): THREE.CanvasTexture {
  if (sharedChartTex) return sharedChartTex;
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;

  const img = ctx.createImageData(size, size);
  const d = img.data;
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = (y / size) * tau;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * tau;
      const cloud =
        0.5 +
        0.24 * Math.sin(u * 2 + v * 1 + 0.8) +
        0.16 * Math.cos(u * 4 - v * 3) +
        0.1 * Math.sin(u * 9 + v * 7);
      const fiber = (hash2(x, y * 0.35) - 0.5) * 7 + (hash2(x * 0.35, y) - 0.5) * 6;
      const r = Math.min(255, Math.max(0, Math.round(234 + cloud * 15 + fiber)));
      const g = Math.min(255, Math.max(0, Math.round(224 + cloud * 15 + fiber * 0.9)));
      const b = Math.min(255, Math.max(0, Math.round(202 + cloud * 16 + fiber * 0.8)));
      const i = (y * size + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Faint cartographic latitude/longitude graticules
  ctx.strokeStyle = 'rgba(84, 56, 32, 0.13)';
  ctx.lineWidth = 1.2;
  const step = size / 8;
  for (let k = 0; k < 8; k++) {
    const pos = k * step + 0.5;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  sharedChartTex = tex;
  return tex;
}

/** Seamless 512×512 subtle organic ocean ripple texture (free of periodic grid dots). */
export function getHorizonOceanTexture(): THREE.CanvasTexture {
  if (sharedOceanTex) return sharedOceanTex;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = (y / size) * tau;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * tau;
      const w1 = Math.sin(u * 2 + v * 1 + 0.7 * Math.sin(u - v * 2));
      const w2 = Math.cos(u * 5 - v * 3 + 0.5 * Math.cos(u * 2 + v * 4));
      const w3 = Math.sin(u * 9 + v * 8) * 0.4 + (hash2(x, y) - 0.5) * 0.35;
      const ripple = 0.5 + 0.22 * w1 + 0.16 * w2 + 0.10 * w3;
      const lum = Math.min(255, Math.max(198, Math.round(218 + ripple * 34)));
      const i = (y * size + x) * 4;
      d[i] = Math.round(lum * 0.95);
      d[i + 1] = lum;
      d[i + 2] = Math.min(255, Math.round(lum * 1.03));
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  sharedOceanTex = tex;
  return tex;
}

/**
 * High-DPI 1024×1024 centered celestial astrolabe & 32-wind portolan rose overlay
 * (`style = 'brass'` for inlaid metallic gold on walnut, `'portolan'` for crimson/sepia ink on vellum).
 */
export function getAstrolabeOverlayTexture(style: 'brass' | 'portolan'): THREE.CanvasTexture {
  if (style === 'brass' && sharedBrassAstrolabeTex) return sharedBrassAstrolabeTex;
  if (style === 'portolan' && sharedPortolanOverlayTex) return sharedPortolanOverlayTex;

  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;

  const pri = style === 'brass' ? 'rgba(162, 110, 34, 0.62)' : 'rgba(124, 78, 42, 0.52)';
  const sec = style === 'brass' ? 'rgba(186, 134, 48, 0.38)' : 'rgba(168, 62, 48, 0.34)';
  const faint = style === 'brass' ? 'rgba(168, 118, 42, 0.20)' : 'rgba(128, 88, 52, 0.18)';

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(half, half);

  // Concentric astrolabe & portolan degree rings outside the board frame (`r = 0.41..0.95`)
  const rInner = half * 0.42;
  const rMid1 = half * 0.56;
  const rMid2 = half * 0.585;
  const rOuter1 = half * 0.86;
  const rOuter2 = half * 0.892;
  const rBorder = half * 0.945;

  for (const [r, lw, col] of [
    [rInner, 1.8, sec],
    [rMid1, 2.2, pri],
    [rMid2, 1.4, sec],
    [rOuter1, 2.6, pri],
    [rOuter2, 1.6, pri],
    [rBorder, 3.2, pri],
  ] as const) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.stroke();
  }

  // 360 degree ticks between rOuter1 and rOuter2, plus 72 ticks on rMid1..rMid2
  for (let deg = 0; deg < 360; deg++) {
    const a = (deg * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const major = deg % 15 === 0;
    const med = deg % 5 === 0;
    if (med) {
      ctx.beginPath();
      ctx.moveTo(cos * rOuter1, sin * rOuter1);
      ctx.lineTo(cos * (major ? rOuter2 + 7 : rOuter2), sin * (major ? rOuter2 + 7 : rOuter2));
      ctx.strokeStyle = major ? pri : sec;
      ctx.lineWidth = major ? 2.0 : 1.1;
      ctx.stroke();
    }
    if (deg % 5 === 0) {
      ctx.beginPath();
      ctx.moveTo(cos * rMid1, sin * rMid1);
      ctx.lineTo(cos * rMid2, sin * rMid2);
      ctx.strokeStyle = major ? pri : faint;
      ctx.lineWidth = major ? 1.8 : 1.0;
      ctx.stroke();
    }
  }

  // 32-wind radiating rhumb lines & 8 satellite portolan intersections
  for (let k = 0; k < 32; k++) {
    const a = (k * Math.PI * 2) / 32;
    const cardinal = k % 8 === 0;
    const inter = k % 4 === 0;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * rInner, Math.sin(a) * rInner);
    ctx.lineTo(Math.cos(a) * (cardinal ? rBorder : rOuter1), Math.sin(a) * (cardinal ? rBorder : rOuter1));
    ctx.strokeStyle = cardinal ? pri : inter ? sec : faint;
    ctx.lineWidth = cardinal ? 2.2 : inter ? 1.3 : 0.85;
    ctx.stroke();
  }

  // Portolan chord web connecting 16 perimeter stations outside the inner board
  const stations: [number, number][] = Array.from({ length: 16 }, (_, k) => {
    const a = (k * Math.PI * 2) / 16;
    return [Math.cos(a) * rOuter1, Math.sin(a) * rOuter1];
  });
  ctx.strokeStyle = faint;
  ctx.lineWidth = 0.85;
  for (let i = 0; i < 16; i++) {
    for (const step of [5, 6]) {
      const j = (i + step) % 16;
      ctx.beginPath();
      ctx.moveTo(stations[i][0], stations[i][1]);
      ctx.lineTo(stations[j][0], stations[j][1]);
      ctx.stroke();
    }
  }

  // 8 compass star tips & cardinal N/E/S/W glyphs on the outer astrolabe ring
  const labels: readonly [number, string][] = [
    [-Math.PI / 2, 'N'],
    [0, 'E'],
    [Math.PI / 2, 'S'],
    [Math.PI, 'W'],
  ];
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const rBase = (rOuter2 + rBorder) * 0.5;
    ctx.save();
    ctx.translate(Math.cos(a) * rBase, Math.sin(a) * rBase);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath();
    const sz = k % 2 === 0 ? 15 : 9;
    ctx.moveTo(0, -sz * 1.25);
    ctx.lineTo(sz * 0.55, 0);
    ctx.lineTo(0, sz * 1.25);
    ctx.lineTo(-sz * 0.55, 0);
    ctx.closePath();
    ctx.fillStyle = k % 2 === 0 ? pri : sec;
    ctx.fill();
    ctx.restore();
  }

  ctx.font = '700 24px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pri;
  for (const [ang, ch] of labels) {
    const rr = rMid2 + 22;
    ctx.save();
    ctx.translate(Math.cos(ang) * rr, Math.sin(ang) * rr);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  }

  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  if (style === 'brass') sharedBrassAstrolabeTex = tex;
  else sharedPortolanOverlayTex = tex;
  return tex;
}

/**
 * Builds the watertight bathymetric inner sea basin strictly inside `BoardCells ∪ MoatCells`.
 */
export function buildInnerLagoonGeometry(
  unionCells: readonly [number, number][],
  landCenters: readonly [number, number][],
  atm: BackdropAtmosphere,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const cols: number[] = [];

  const cShallow = new THREE.Color(atm.lagoonShallow);
  const cMid = new THREE.Color(atm.lagoonMid);
  const cDeep = new THREE.Color(atm.lagoonDeep);
  const cTmp = new THREE.Color();

  const cellSet = new Set(unionCells.map(([cx, cy]) => `${cx},${cy}`));
  const N_NEIGH: readonly [number, number][] = [
    [1, -3],
    [2, 0],
    [1, 3],
    [-1, 3],
    [-2, 0],
    [-1, -3],
  ];

  const colorAt = (wx: number, wz: number, onOuterEdge: boolean): [number, number, number] => {
    if (onOuterEdge) {
      return [cDeep.r, cDeep.g, cDeep.b];
    }
    let minD = Infinity;
    for (let i = 0; i < landCenters.length; i++) {
      const dx = wx - landCenters[i][0];
      const dz = wz - landCenters[i][1];
      const d = Math.hypot(dx, dz);
      if (d < minD) minD = d;
    }
    if (!Number.isFinite(minD)) {
      return [cMid.r, cMid.g, cMid.b];
    }
    const u = Math.max(0, Math.min(1, (minD - 0.85) / 2.35));
    if (u < 0.5) {
      cTmp.copy(cShallow).lerp(cMid, u * 2);
    } else {
      cTmp.copy(cMid).lerp(cDeep, (u - 0.5) * 2);
    }
    return [cTmp.r, cTmp.g, cTmp.b];
  };

  const yPlane = -0.14;
  const uvScale = 0.24;
  const pushVert = (wx: number, wz: number, rgb: [number, number, number]) => {
    pos.push(wx, yPlane, wz);
    norm.push(0, 1, 0);
    uvs.push(wx * uvScale, wz * uvScale);
    cols.push(rgb[0], rgb[1], rgb[2]);
  };

  for (const [lx, ly] of unionCells) {
    const cx = lx * SQRT3_2;
    const cz = ly * 0.5;
    const cCol = colorAt(cx, cz, false);

    // Inset outer-boundary corners slightly (`0.965`) so water never pokes outside `Frame_Straight`
    const midRing: [number, number][] = [];
    const midCols: [number, number, number][] = [];
    const outRing: [number, number][] = [];
    const outCols: [number, number, number][] = [];

    const sideOpen = N_NEIGH.map(([dx, dy]) => !cellSet.has(`${lx + dx},${ly + dy}`));
    for (let k = 0; k < 6; k++) {
      const prevOpen = sideOpen[(k + 5) % 6];
      const curOpen = sideOpen[k];
      const cornerOpen = prevOpen || curOpen;
      const rOut = cornerOpen ? 0.965 : 1.002;
      const mx = cx + HEX_CORNERS[k][0] * 0.5;
      const mz = cz + HEX_CORNERS[k][1] * 0.5;
      const ox = cx + HEX_CORNERS[k][0] * rOut;
      const oz = cz + HEX_CORNERS[k][1] * rOut;
      midRing.push([mx, mz]);
      midCols.push(colorAt(mx, mz, false));
      outRing.push([ox, oz]);
      outCols.push(colorAt(ox, oz, cornerOpen));
    }

    for (let k = 0; k < 6; k++) {
      const kNext = (k + 1) % 6;
      // Inner triangle (CCW seen from +Y: center -> kNext -> k)
      pushVert(cx, cz, cCol);
      pushVert(midRing[kNext][0], midRing[kNext][1], midCols[kNext]);
      pushVert(midRing[k][0], midRing[k][1], midCols[k]);

      // Outer quad (2 triangles)
      pushVert(midRing[k][0], midRing[k][1], midCols[k]);
      pushVert(midRing[kNext][0], midRing[kNext][1], midCols[kNext]);
      pushVert(outRing[kNext][0], outRing[kNext][1], outCols[kNext]);

      pushVert(midRing[k][0], midRing[k][1], midCols[k]);
      pushVert(outRing[kNext][0], outRing[kNext][1], outCols[kNext]);
      pushVert(outRing[k][0], outRing[k][1], outCols[k]);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.computeBoundingSphere();
  return g;
}

/**
 * Radial 24-ring × 72-sector surface (`r = 0..96`).
 * When `isOcean` is true, bakes a turquoise-shelf -> cerulean -> deep-sapphire bathymetry gradient!
 */
export function buildOuterDeckGeometry(isOcean = false): THREE.BufferGeometry {
  const rings = 24;
  const segs = 72;
  const maxR = 96;
  const y = -0.152;
  const uvScale = isOcean ? 0.068 : 0.088;

  const cCenter = isOcean ? new THREE.Color(0x6ae8f2) : new THREE.Color(0xffffff);
  const cMid = isOcean ? new THREE.Color(0x46c6e6) : new THREE.Color(0xfcfaf6);
  const cFar = isOcean ? new THREE.Color(0x5ec4eb) : new THREE.Color(0xf4eee2);
  const tmp = new THREE.Color();

  const positions: number[] = [0, y, 0];
  const normals: number[] = [0, 1, 0];
  const uvs: number[] = [0.5, 0.5];
  const colors: number[] = [cCenter.r, cCenter.g, cCenter.b];
  const indices: number[] = [];

  for (let ri = 1; ri <= rings; ri++) {
    const u = ri / rings;
    const r = maxR * Math.pow(u, 1.55);
    if (isOcean) {
      const k = Math.min(1, Math.max(0, (r - 4.2) / 22));
      if (k < 0.42) tmp.copy(cCenter).lerp(cMid, k / 0.42);
      else tmp.copy(cMid).lerp(cFar, (k - 0.42) / 0.58);
    } else {
      const k = Math.min(1, Math.max(0, (r - 5.8) / 26));
      if (k < 0.45) tmp.copy(cCenter).lerp(cMid, k / 0.45);
      else tmp.copy(cMid).lerp(cFar, (k - 0.45) / 0.55);
    }
    for (let si = 0; si <= segs; si++) {
      const a = (si / segs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      positions.push(x, y, z);
      normals.push(0, 1, 0);
      uvs.push(x * uvScale, z * uvScale);
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }

  const stride = segs + 1;
  for (let si = 0; si < segs; si++) {
    indices.push(0, 1 + si + 1, 1 + si);
  }
  for (let ri = 0; ri < rings - 1; ri++) {
    const base0 = 1 + ri * stride;
    const base1 = base0 + stride;
    for (let si = 0; si < segs; si++) {
      const a = base0 + si;
      const b = base0 + si + 1;
      const c = base1 + si;
      const d = base1 + si + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeBoundingSphere();
  return g;
}

/** Builds a vertex-colored atmospheric sky dome (`BackSide`, radius `96`) and updates its gradient in-place. */
export function buildSkyDomeGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(96, 48, 24);
  const count = g.attributes.position.count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
  return g;
}

export function updateSkyDomeColors(geom: THREE.BufferGeometry, atm: BackdropAtmosphere): void {
  const pos = geom.getAttribute('position');
  const col = geom.getAttribute('color') as THREE.BufferAttribute;
  const cLow = new THREE.Color(atm.skyLower);
  const cHor = new THREE.Color(atm.skyHorizon);
  const cMid = new THREE.Color(atm.skyMid);
  const cZen = new THREE.Color(atm.skyZenith);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const ny = Math.max(-1, Math.min(1, pos.getY(i) / 96));
    if (ny < 0) {
      const t = Math.min(1, -ny / 0.28);
      tmp.copy(cHor).lerp(cLow, t);
    } else if (ny < 0.24) {
      const t = ny / 0.24;
      tmp.copy(cHor).lerp(cMid, t * t * (3 - 2 * t));
    } else {
      const t = Math.min(1, (ny - 0.24) / 0.62);
      tmp.copy(cMid).lerp(cZen, t);
    }
    col.setXYZ(i, tmp.r, tmp.g, tmp.b);
  }
  col.needsUpdate = true;
}

/**
 * Builds a sculpted 3D blued-steel, brass & sapphire-water Naval Raid Trough inlaid into the
 * tabletop underneath Citadels' NW barbarian fleet track (`pos = 0..steps-1`).
 */
export function buildBarbarianRaidChannel(
  waypoints: readonly { x: number; z: number }[],
  waterMat: THREE.Material,
  rimBrassMat: THREE.Material,
  rimSlateMat: THREE.Material,
): { group: THREE.Group; disposables: { dispose(): void }[] } {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  if (waypoints.length < 2) return { group, disposables };

  const p0 = waypoints[0];
  const p1 = waypoints[waypoints.length - 1];
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const len = Math.hypot(dx, dz) || 1;
  const yaw = -Math.atan2(dz, dx);
  // Shift channel centerline +0.24m starboard so both the flagship keel (0.0m)
  // and the 7 starboard cresset buoys (+0.52m) float cleanly inside the trough.
  const starX = Math.sin(yaw) * 0.24;
  const starZ = Math.cos(yaw) * 0.24;
  const cx = (p0.x + p1.x) * 0.5 + starX;
  const cz = (p0.z + p1.z) * 0.5 + starZ;

  const totalLen = len + 1.48;
  const innerW = 1.48;
  const outerW = 1.72;

  // Outer beveled blued-slate & brass coping frame inlaid into tabletop (`y = -0.152`)
  const baseFrame = new THREE.BoxGeometry(totalLen, 0.056, outerW);
  const baseMesh = new THREE.Mesh(baseFrame, rimSlateMat);
  baseMesh.position.y = -0.126;
  baseMesh.receiveShadow = true;

  const railL = new THREE.BoxGeometry(totalLen + 0.05, 0.068, 0.072);
  const railLMesh = new THREE.Mesh(railL, rimBrassMat);
  railLMesh.position.set(0, -0.114, -outerW * 0.47);
  const railRMesh = new THREE.Mesh(railL, rimBrassMat);
  railRMesh.position.set(0, -0.114, outerW * 0.47);

  const capEnd = new THREE.BoxGeometry(0.08, 0.07, outerW + 0.05);
  const capFar = new THREE.Mesh(capEnd, rimBrassMat);
  capFar.position.set(-totalLen * 0.5, -0.113, 0);
  capFar.castShadow = true;
  const capNear = new THREE.Mesh(capEnd, rimBrassMat);
  capNear.position.set(totalLen * 0.5, -0.113, 0);
  capNear.castShadow = true;

  // Sunken Prussian-sapphire water bed (`y = -0.078`, below `WATER = -0.06`)
  const waterGeo = new THREE.PlaneGeometry(totalLen - 0.12, innerW, 14, 6).rotateX(-Math.PI / 2);
  const wCount = waterGeo.attributes.position.count;
  const wPos = waterGeo.attributes.position;
  const wCols = new Float32Array(wCount * 3);
  for (let i = 0; i < wCount; i++) {
    const lat = Math.abs(wPos.getZ(i)) / (innerW * 0.5);
    const shade = 1 - 0.18 * lat;
    wCols[i * 3] = 0.20 * shade;
    wCols[i * 3 + 1] = 0.72 * shade;
    wCols[i * 3 + 2] = 0.86 * shade;
  }
  waterGeo.setAttribute('color', new THREE.Float32BufferAttribute(wCols, 3));
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = -0.078;
  waterMesh.receiveShadow = true;

  const channelHolder = new THREE.Group();
  channelHolder.position.set(cx, 0, cz);
  channelHolder.rotation.y = yaw;
  channelHolder.add(baseMesh, railLMesh, railRMesh, capFar, capNear, waterMesh);
  group.add(channelHolder);

  // Brass milestone pips alongside each step of the raid track
  const pipGeo = new THREE.CylinderGeometry(0.046, 0.054, 0.064, 8);
  const nx = Math.sin(yaw);
  const nz = Math.cos(yaw);
  for (const wp of waypoints) {
    const wx = wp.x + starX;
    const wz = wp.z + starZ;
    for (const sgn of [-1, 1] as const) {
      const pip = new THREE.Mesh(pipGeo, rimBrassMat);
      pip.position.set(wx + nx * sgn * (outerW * 0.47), -0.106, wz + nz * sgn * (outerW * 0.47));
      group.add(pip);
    }
  }

  disposables.push(baseFrame, railL, capEnd, waterGeo, pipGeo);
  return { group, disposables };
}
