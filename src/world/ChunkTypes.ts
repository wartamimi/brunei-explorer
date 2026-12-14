/**
 * Data contracts shared by the world pipeline output (public/world), the chunk worker
 * and the main thread. Coordinates in chunk files are integer decimetres relative to the
 * chunk origin (cx * size, cz * size); world axes: +X east, +Z south, +Y up.
 */
export const CHUNK_SCHEMA = 1;

export const LandClass = {
  water: 0,
  sand: 1,
  grass: 2,
  forest: 3,
  urban: 4,
  residential: 5,
  wetland: 6,
  farm: 7,
} as const;

export const BuildingKind = {
  generic: 0,
  residential: 1,
  commercial: 2,
  industrial: 3,
  religious: 4,
  school: 5,
  civic: 6,
  stilt: 7,
} as const;

/** Road class codes written by the pipeline. */
export const RoadClass = {
  motorway: 0,
  trunk: 1,
  primary: 2,
  secondary: 3,
  tertiary: 4,
  residential: 5,
  service: 6,
  track: 7,
  pedestrian: 8,
  footway: 9,
} as const;

/** [kind, heightDm, ringDm, name?] */
/**
 * Optional per-building attributes (build_world.py): rs roof shape h hipped / g gabled /
 * s skillion / p pyramidal / f flat; rc roof colour 'rrggbb' (OSM roof:colour, else classified
 * from Sentinel-2); rm roof material t tiles / m metal; rh roof height dm; fc facade colour.
 */
export interface BuildingAttrs {
  rs?: 'h' | 'g' | 's' | 'p' | 'f';
  rc?: string;
  rm?: 't' | 'm';
  rh?: number;
  fc?: string;
}
/** [kind, heightDm, ringDm, name?, attrs?] (attrs may follow directly when there is no name) */
export type RawBuilding = [number, number, number[], (string | BuildingAttrs)?, BuildingAttrs?];
/** [classCode, flags (1 bridge, 2 one-way), widthDm, coords (xz pairs, or xyz triples when bridge), name?] */
export type RawRoad = [number, number, number, number[], string?];
/** [levelDm, rings (outer + holes, xz pairs)] */
export type RawWater = [number, number[][]];

export interface RawChunk {
  v: number;
  cx: number;
  cz: number;
  size: number;
  hn: number;
  /** Heights in dm, delta-encoded row-major (z rows, x columns). */
  h: number[];
  ln: number;
  lc: number[];
  /**
   * Tree cover from ESA WorldCover (scripts/pipeline/wc_chunks.py), optional: tcN x tcN cells
   * row-major from the chunk's north edge; '0'..'9' = cover 0..90 %+, 'a'..'j' = mangrove.
   */
  tc?: string;
  b: RawBuilding[];
  r: RawRoad[];
  w: RawWater[];
  /** Roundabout islands [xDm, zDm, radiusDm] (detected from road geometry), optional. */
  ri?: [number, number, number][];
}

export interface LandmarkData {
  id: string;
  name: string;
  kind: string;
  status: 'verified' | 'unverified';
  source: string | null;
  description: string;
  district: string;
  x?: number;
  y?: number;
  z?: number;
  lat?: number;
  lon?: number;
  radius?: number;
  model?: string;
  modelSize?: [number, number];
  modelAngle?: number;
  footprint?: [number, number][];
}

export interface DistrictData {
  id: string;
  name: string;
  source: string;
  rings: [number, number][][];
}

export interface WorldMeta {
  schema: number;
  generated: string;
  origin: { lat: number; lon: number; utmZone: number; source: string };
  chunkSize: number;
  heightSamples: number;
  landSamples: number;
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  /** [cx, cz, flags] flags: 1 buildings, 2 roads, 4 water, 8 land, 16 satellite image */
  chunks: [number, number, number][];
  /** Sentinel-2 ground colour tiles (scripts/pipeline/s2_tiles.py); absent in older builds. */
  satellite?: { tile: number; path: string; flag: number; source: string };
  districts: DistrictData[];
  landmarks: LandmarkData[];
  spawn: { x: number; z: number; facing: number };
  attribution: string[];
}

export interface OverviewData {
  outline: [number, number][][];
  districts: { id: string; name: string; rings: [number, number][][] }[];
  roads: [number, [number, number][]][];
  water: [number, number][][];
  towns: [string, number, number][];
}

export type ChunkLOD = 0 | 1 | 2;

export function chunkId(cx: number, cz: number): string {
  return `${cx}_${cz}`;
}

/** Decode delta-encoded decimetre heights into metres. */
export function decodeHeights(h: number[], out?: Float32Array): Float32Array {
  const a = out ?? new Float32Array(h.length);
  let acc = 0;
  for (let i = 0; i < h.length; i++) {
    acc += h[i]!;
    a[i] = acc / 10;
  }
  return a;
}
