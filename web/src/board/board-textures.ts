// Canvas textures: number tokens, harbor medallions, fishing badges, mission badges and seat emblems.

import * as THREE from 'three/webgpu';
import { SEAT_SYMBOLS, TERRAIN_SHORT_BADGE } from './a11y';
import { GOLD_TERRAIN } from './constants';
import { PLAYER_COLORS, RESOURCE_COLORS, RESOURCE_LABELS } from './palette';

const PIPS = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];

function canvasTexture(draw: (ctx: CanvasRenderingContext2D, size: number) => void, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function numberTexture(n: number, terrainCode?: number) {
  if (terrainCode === undefined) {
    return canvasTexture((ctx, size) => {
      const c = size / 2;
      const red = n === 6 || n === 8;

      const grad = ctx.createRadialGradient(c, c - 14, 14, c, c, 122);
      grad.addColorStop(0, '#fffcf2');
      grad.addColorStop(0.78, '#f9f0da');
      grad.addColorStop(1, '#eadbc0');
      ctx.beginPath();
      ctx.arc(c, c, 124, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(c, c, 115, 0, Math.PI * 2);
      ctx.lineWidth = red ? 4.5 : 3;
      ctx.strokeStyle = red ? 'rgba(198, 34, 40, 0.52)' : 'rgba(148, 108, 42, 0.42)';
      ctx.stroke();

      ctx.fillStyle = red ? '#c62026' : '#181d24';
      ctx.font = `900 ${red ? 124 : 112}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n), c, c - 14);

      const pips = PIPS[n] ?? 0;
      const pipR = red ? 7.8 : 6.8;
      const pipStep = red ? 21 : 19;
      for (let i = 0; i < pips; i++) {
        ctx.beginPath();
        ctx.arc(c + (i - (pips - 1) / 2) * pipStep, c + 64, pipR, 0, Math.PI * 2);
        ctx.fill();
      }
    }, 256);
  }

  const tag = TERRAIN_SHORT_BADGE[terrainCode] ?? '';
  const accentNum =
    terrainCode >= 0 && terrainCode < RESOURCE_COLORS.length
      ? RESOURCE_COLORS[terrainCode]
      : terrainCode === GOLD_TERRAIN
        ? 0xf2b938
        : 0x3d5163;
  const accent = `#${accentNum.toString(16).padStart(6, '0')}`;

  return canvasTexture((ctx, size) => {
    const c = size / 2;
    const red = n === 6 || n === 8;

    if (tag) {
      roundedPill(ctx, c - 46, 22, 92, 44, 22);
      ctx.fillStyle = '#141c24';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = accent;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 28px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(tag, c, 45);
    }

    ctx.fillStyle = red ? '#b8322a' : '#1f2328';
    ctx.font = `900 ${red ? 92 : 84}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), c, 128);

    const pips = PIPS[n] ?? 0;
    for (let i = 0; i < pips; i++) {
      ctx.beginPath();
      ctx.arc(c + (i - (pips - 1) / 2) * 18, 194, 6.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 256);
}

export function seatEmblemTexture(owner: number) {
  const sym = SEAT_SYMBOLS[owner] ?? SEAT_SYMBOLS[owner % SEAT_SYMBOLS.length];
  const borderHex = `#${(PLAYER_COLORS[owner] ?? 0xffffff).toString(16).padStart(6, '0')}`;
  return canvasTexture((ctx, size) => {
    const c = size / 2;
    roundedPill(ctx, 10, 20, size - 20, size - 40, (size - 40) / 2);
    ctx.fillStyle = '#090f14';
    ctx.fill();

    roundedPill(ctx, 16, 26, size - 32, size - 52, (size - 52) / 2);
    ctx.fillStyle = '#121b24';
    ctx.fill();
    ctx.lineWidth = 9;
    ctx.strokeStyle = borderHex;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 48px "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols 2", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(sym);
    const y = m.actualBoundingBoxAscent > 0 ? c + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 : c + 17;
    ctx.fillText(sym, c, y);
  }, 128);
}

function roundedPill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function harborTexture(code: number) {
  return canvasTexture((ctx, size) => {
    const c = size / 2;
    const generic = code < 0 || code >= RESOURCE_COLORS.length;
    const accent = generic ? '#3d5163' : `#${RESOURCE_COLORS[code].toString(16).padStart(6, '0')}`;

    // High-contrast dark outer medallion rim + vibrant resource/slate ring + ivory face.
    ctx.beginPath();
    ctx.arc(c, c, 122, 0, Math.PI * 2);
    ctx.fillStyle = '#182028';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(c, c, 111, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(c, c, 92, 0, Math.PI * 2);
    ctx.fillStyle = '#fbf4e2';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#182028';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#182028';
    ctx.font = '900 70px system-ui, -apple-system, sans-serif';
    ctx.fillText(generic ? '3:1' : '2:1', c, 86);

    if (generic) {
      // Golden `?` coin motif for 3:1 generic harbors.
      ctx.beginPath();
      ctx.arc(c, 166, 33, 0, Math.PI * 2);
      ctx.fillStyle = '#f2b938';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#7a4f08';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(c, 166, 25, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255, 248, 220, 0.8)';
      ctx.stroke();

      ctx.fillStyle = '#3a2200';
      ctx.font = '900 44px system-ui, -apple-system, sans-serif';
      ctx.fillText('?', c, 168);
    } else {
      // Vibrant resource-colored pill with high-contrast label (`砖`/`木`/`羊`/`麦`/`矿`).
      roundedPill(ctx, c - 78, 130, 156, 66, 33);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#182028';
      ctx.stroke();

      const darkInk = code === 2 || code === 3;
      ctx.fillStyle = darkInk ? '#182028' : '#fffdf8';
      ctx.font = '900 46px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(RESOURCE_LABELS[code], c, 164);
    }
  }, 256);
}

function fishingTexture(n: number) {
  return canvasTexture((ctx, size) => {
    const c = size / 2;
    const red = n === 6 || n === 8;
    const rimAccent = red ? '#e0483e' : '#35cfe0';
    const ink = red ? '#c92a2a' : '#152938';

    // Crisp pill badge with dark outer silhouette, turquoise/crimson accent rim, and ivory face.
    roundedPill(ctx, 12, 46, size - 24, 164, 82);
    ctx.fillStyle = '#13222e';
    ctx.fill();

    roundedPill(ctx, 21, 55, size - 42, 146, 73);
    ctx.fillStyle = rimAccent;
    ctx.fill();

    roundedPill(ctx, 31, 65, size - 62, 126, 63);
    ctx.fillStyle = '#fbf6e8';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#13222e';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink;
    ctx.font = `900 ${red ? 62 : 58}px system-ui, -apple-system, "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
    ctx.fillText(`🐟 ${n}`, c, 118);

    const pips = PIPS[n] ?? 0;
    ctx.fillStyle = ink;
    for (let i = 0; i < pips; i++) {
      ctx.beginPath();
      ctx.arc(c + (i - (pips - 1) / 2) * 14, 166, 4.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 256);
}

/** High-DPI 2:1 pill badge texture (`512×256`) for Explorers mission sites. */
export function missionBadgeTexture(
  label: string,
  opts: { silhouette: string; rimStart: string; rimEnd: string; face: string; innerStroke: string; ink: string },
) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  roundedPill(ctx, 14, 52, 484, 152, 76);
  ctx.fillStyle = opts.silhouette;
  ctx.fill();

  roundedPill(ctx, 24, 62, 464, 132, 66);
  const grad = ctx.createLinearGradient(24, 62, 488, 194);
  grad.addColorStop(0, opts.rimStart);
  grad.addColorStop(1, opts.rimEnd);
  ctx.fillStyle = grad;
  ctx.fill();

  roundedPill(ctx, 35, 73, 442, 110, 55);
  ctx.fillStyle = opts.face;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = opts.innerStroke;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = opts.ink;
  ctx.font = '900 54px system-ui, -apple-system, "Segoe UI Emoji", "Apple Color Emoji", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(label, 256, 130, 412);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Number, harbor and fishing textures, kept across board rebuilds. */
export class BadgeTextures {
  private readonly numbers = new Map<string, THREE.Texture>();
  private readonly harbors = new Map<number, THREE.Texture>();
  private readonly fishing = new Map<number, THREE.Texture>();

  /** `terrainCode` adds the colorblind terrain tag. */
  number(n: number, terrainCode?: number): THREE.Texture {
    const key = terrainCode === undefined ? String(n) : `cb:${n}:${terrainCode}`;
    let tex = this.numbers.get(key);
    if (!tex) this.numbers.set(key, (tex = numberTexture(n, terrainCode)));
    return tex;
  }

  harbor(code: number): THREE.Texture {
    let tex = this.harbors.get(code);
    if (!tex) this.harbors.set(code, (tex = harborTexture(code)));
    return tex;
  }

  fishingGround(n: number): THREE.Texture {
    let tex = this.fishing.get(n);
    if (!tex) this.fishing.set(n, (tex = fishingTexture(n)));
    return tex;
  }

  dispose(): void {
    for (const cache of [this.numbers, this.harbors, this.fishing]) {
      for (const t of cache.values()) t.dispose();
    }
  }
}
