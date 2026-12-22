// Draws a list of fixed scenes with the BoardRenderer found under @src.
import { BoardRenderer } from '@src/board/BoardRenderer';
import { loadEngine, Match, topology } from '@src/engine';

const w = window as any;
const q = new URLSearchParams(location.search);
const scenario = (q.get('scenario') ?? 'Classic') as any;
const players = Number(q.get('players') ?? 4);
const T = ['Hills', 'Forest', 'Pasture', 'Fields', 'Mountains', 'Desert', 'Sea', 'Gold', 'Fog'];
const R = ['Brick', 'Lumber', 'Wool', 'Grain', 'Ore'];
const stage = document.getElementById('stage')!;

async function main() {
  await loadEngine();
  const r = await BoardRenderer.create(stage, q.get('webgpu') === null);
  /** One frame, `ms` later; returns the picture. */
  const shot = (ms = 16) => {
    w.clock += ms;
    const queue = w.frames_.splice(0);
    for (const f of queue) f(w.clock);
    return stage.querySelector('canvas')!.toDataURL('image/png');
  };
  const match = new Match(players, 20261222, null, 'greedy', scenario);
  const b = match.board as any;
  const board = {
    terrain: b.terrain.map((t: string) => T.indexOf(t)), numbers: b.numbers,
    harbors: b.harbors.map((h: any) => (h.type === 'Generic' ? 5 : R.indexOf(h.value))),
    islands: b.islands ?? b.terrain.map(() => 1), fishingGrounds: b.fishingGrounds, riverEdges: b.riverEdges,
    pirateLairs: b.pirateLairs, deepShoals: b.deepShoals, spiceIslands: b.spiceIslands,
  };
  const topo = topology(b.layout);
  const pieces = (v: any) => ({
    buildings: v.buildings, roads: v.roads, ships: v.ships, bridges: v.bridges, camels: v.camels, robber: v.robber, pirate: v.pirate,
    knights: v.citadels?.knights, metropolises: v.citadels?.metropolises, barbarianPos: v.citadels?.barbarianPos ?? null, barbarianSteps: v.citadels?.barbarianSteps,
  });
  r.setBoard(board, topo);
  // The sculpted models decode in the background; a second renderer-free wait is enough.
  await new Promise((ok) => setTimeout(ok, Number(q.get('wait') ?? 6000)));
  for (let i = 0; i < 300; i++) if (!match.stepBot()) break;
  const v = match.view() as any;
  if (v.fog) r.updateBoard({ ...board, terrain: v.fog.terrain.map((t: string) => T.indexOf(t)), numbers: v.fog.numbers, islands: v.fog.islands });
  r.setTabletopState({ bank: v.bank, devDeckLen: v.devDeckLen, longestRoadOwner: v.longestRoadOwner, largestArmyOwner: v.largestArmyOwner, seafaring: false } as any);
  r.setPieces(pieces(v) as any, false);
  const E = topo.edgeVertices.length / 2;
  const V = topo.vertexPos.length / 2;
  const own = (n: number, f: (k: number) => number) => Array.from({ length: n }, (_, k) => f(k));
  const all: any = {
    ...pieces(v), robber: 3, pirate: 5,
    buildings: own(V, (k) => (k % 5 === 0 ? k % 6 : k % 5 === 2 ? (k % 6) | 128 : 255)),
    roads: own(E, (k) => (k % 4 === 0 ? k % 6 : 255)), ships: own(E, (k) => (k % 4 === 1 ? k % 6 : 255)), bridges: own(E, (k) => (k % 9 === 2 ? k % 6 : 255)), camels: [3, 7, 7, 11],
    knights: [0, 1, 2, 3, 4, 5].map((k) => ({ vertex: k * 5 + 1, owner: k, level: (k % 3) + 1, active: k % 2 === 0 })), metropolises: [2, null, 1], barbarianPos: 2, barbarianSteps: 7,
  };
  const scenes: [string, () => string][] = [
    ['game-day', () => { r.setBackdrop('walnut'); r.setTheme('day'); return shot(400); }],
    ['pieces-dropping-sunset', () => { r.setBackdrop('horizon'); r.setTheme('sunset'); r.setPieces(all, true); return shot(200); }],
    ['pieces-night-raid', () => { r.setBackdrop('chart'); r.setTheme('night'); r.setPieces({ ...all, robber: 8, pirate: 9, barbarianPos: 5 }, true); return shot(300); }],
    ['production-dice', () => {
      r.setBackdrop('walnut'); r.setTheme('sunset');
      r.pulseProduction([0, 1, 2, 3, 4, 5]); r.spawnResourceBursts([0, 1, 2, 3, 4].map((k) => ({ tile: k, seat: k % 4, resource: k })));
      r.roll3DDice(6, 3, { citadels: true, barbarianEvent: true }); return shot(420);
    }],
    ['colorblind-markers', () => { r.setBackdrop('archipelago'); r.setTheme('day'); r.setColorblind(true); r.setHighlights({ kind: 'vertex', ids: [1, 6, 11, 20] }); return shot(1500); }],
    ['workshop-close-up', () => { r.setColorblind(false); r.setHighlights(null); r.setWorkshopState({ enabled: true, paintDrag: true, conflictTiles: new Set([1, 2]), selectedTile: 4 }); r.zoomBy(0.45); return shot(400); }],
  ];
  if (q.get('themes') !== null) {
    for (const bd of ['walnut', 'chart', 'horizon', 'archipelago'] as const) for (const th of ['day', 'sunset', 'night'] as const) {
      scenes.push([`${bd}-${th}`, () => { r.setWorkshopState(null); r.resetView(); r.setBackdrop(bd); r.setTheme(th); return shot(300); }]);
    }
  }
  w.scenes = scenes.map(([n]) => n);
  w.draw = (i: number) => scenes[i][1]();
  // WebGPU: draw the same moment again once the pipelines are ready; the picture is taken from outside.
  w.drawSettled = async (i: number) => {
    scenes[i][1]();
    for (let k = 0; k < 2; k++) {
      await new Promise((ok) => setTimeout(ok, 2500));
      r.requestRender();
      shot(0);
    }
    await new Promise((ok) => setTimeout(ok, 1500));
    return r.drawCalls;
  };
  w.backend = r.backend;
}
main().catch((e) => w.failures.push(String(e?.stack ?? e)));
