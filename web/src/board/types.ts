// Types of the 3D board, shared by its modules and by the UI.

export type BoardTheme = 'day' | 'sunset' | 'night';

export interface WorkshopInteractiveState {
  enabled: boolean;
  paintDrag: boolean;
  conflictTiles?: ReadonlySet<number>;
  selectedTile?: number | null;
}

/** Static layout as numeric codes (see palette for terrain/harbor codes). */
export interface BoardData {
  terrain: number[];
  numbers: number[];
  harbors: number[];
  /** Island per tile: 0 for the sea, 1.. for land. */
  islands: number[];
  /** Fishermen mode: coastal fishing grounds with edge id and roll number. */
  fishingGrounds?: { edge: number; number: number }[];
  /** Caravans mode: edges forming the Golden River. */
  riverEdges?: number[];
  /** Explorers mode: sea tiles holding Pirate Lairs to raid. */
  pirateLairs?: number[];
  /** Explorers mode: sea tiles holding Deep Fish Shoals to haul. */
  deepShoals?: number[];
  /** Explorers mode: outer-island land tiles holding Spice Villages to trade with. */
  spiceIslands?: number[];
}

export interface KnightData {
  vertex: number;
  owner: number;
  level: number;
  active: boolean;
}

export interface PieceData {
  buildings: number[];
  roads: number[];
  /** Seafaring: ship owner per edge (or EMPTY). */
  ships?: number[];
  robber: number;
  /** Seafaring: the pirate's sea tile. */
  pirate?: number | null;
  /** Citadels: knights on vertices. */
  knights?: KnightData[];
  /** Citadels: metropolis vertex per CityTrack (`null` if unclaimed). */
  metropolises?: (number | null)[];
  /** Citadels: barbarian fleet progress (0..barbarianSteps), null/undefined when not in Citadels. */
  barbarianPos?: number | null;
  barbarianSteps?: number;
  /** Caravans mode: edge indices holding a camel caravan segment. */
  camels?: number[];
  /** Caravans mode: bridge owner per edge (or EMPTY = 255). */
  bridges?: number[];
}

export interface TileHover {
  tile: number;
  clientX: number;
  clientY: number;
}

export type PickKind = 'vertex' | 'edge' | 'tile';

/** Screen space (CSS px) covered by HUD panels on each side. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Highlights {
  kind: PickKind;
  ids: number[];
}

/** One placed piece; `born` drives the drop-in animation. */
export interface Piece {
  x: number;
  z: number;
  angle: number;
  owner: number;
  born: number;
}

/** Clock and motion settings of the frame being drawn. */
export interface Frame {
  now: number;
  /** Ambient motion runs right now: the setting is on, the page is visible and the board was touched lately. */
  ecoActive: boolean;
  /** The ambient motion setting itself. */
  ecoMotion: boolean;
}
