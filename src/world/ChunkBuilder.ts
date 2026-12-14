import { ShapeUtils, Vector2 } from 'three';
import { hash2, mulberry32 } from './Random';
import { sampleGrid } from './HeightField';
import { BuildingKind, LandClass, RoadClass, decodeHeights, type ChunkLOD, type BuildingAttrs, type RawBuilding, type RawChunk } from './ChunkTypes';

/**
 * Turns one raw chunk (pipeline JSON) into GPU-ready typed arrays and collision data.
 * Pure and DOM-free so it runs inside a Web Worker and in unit tests.
 * Mesh positions are local to the chunk origin; collision data is in world space.
 */

export interface GeoBuffers {
  position: Float32Array;
  normal: Float32Array;
  uv?: Float32Array;
  color?: Float32Array;
  /** Extra per-vertex data (attribute `aux`): terrain splat weights, facade/roof style. */
  aux?: Float32Array;
  auxSize?: number;
  index: Uint32Array;
}

export interface BuildOptions {
  lod: ChunkLOD;
  /** 0..1 vegetation multiplier from the quality preset. */
  vegetation: number;
  /** Building ids (as "osm way id") to skip are handled by the pipeline; nothing here. */
  streetLamps: boolean;
  /** Raised pavements with kerbs along town streets (default true). */
  pavements?: boolean;
}

export interface BuiltChunk {
  cx: number;
  cz: number;
  lod: ChunkLOD;
  size: number;
  hn: number;
  heights: Float32Array;
  meshes: Partial<Record<MeshGroup, GeoBuffers>>;
  /** Instance data: x, y, z, scale, rotationY per tree (chunk-local positions). */
  palms: Float32Array;
  broadleaf: Float32Array;
  /** x, y, z, rotationY per lamp (chunk-local). */
  lamps: Float32Array;
  /** World-space building footprints for collision: flattened rings with offsets. */
  prismCoords: Float64Array;
  prismOffsets: Uint32Array;
  prismMinY: Float32Array;
  prismMaxY: Float32Array;
  /** World-space walkable decks: ax, ay, az, bx, by, bz, halfWidth. */
  decks: Float32Array;
  /** World-space water polygons (outer ring only) and their surface level. */
  waterCoords: Float64Array;
  waterOffsets: Uint32Array;
  waterLevels: Float32Array;
  /** World-space walk paths for NPCs: x, y, z triples, polylines split by offsets. */
  pathCoords: Float32Array;
  pathOffsets: Uint32Array;
  stats: { buildings: number; roads: number; trees: number; triangles: number };
}

export type MeshGroup =
  | 'terrain'
  | 'walls'
  | 'wallsPlain'
  | 'roofs'
  | 'roadsMajor'
  | 'roadsMinor'
  | 'paths'
  | 'bridges'
  | 'wood'
  | 'water';

/** Growable geometry accumulator. */
class Geo {
  p: number[] = [];
  n: number[] = [];
  u: number[] = [];
  c: number[] = [];
  a: number[] = [];
  i: number[] = [];
  constructor(
    readonly hasUV: boolean,
    readonly hasColor: boolean,
    readonly auxSize = 0,
  ) {}
  /** Current aux value appended for every new vertex. */
  cur: number[] = [];
  get count(): number {
    return this.p.length / 3;
  }
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, w = 0, r = 1, g = 1, b = 1): number {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    if (this.hasUV) this.u.push(u, w);
    if (this.hasColor) this.c.push(r, g, b);
    for (let k = 0; k < this.auxSize; k++) this.a.push(this.cur[k] ?? 0);
    return this.count - 1;
  }
  tri(a: number, b: number, c: number): void {
    this.i.push(a, b, c);
  }
  /** Quad a-b-c-d (counter-clockwise seen from the front). */
  quad(a: number, b: number, c: number, d: number): void {
    this.i.push(a, b, c, a, c, d);
  }
  build(): GeoBuffers | undefined {
    if (this.i.length === 0) return undefined;
    const out: GeoBuffers = {
      position: new Float32Array(this.p),
      normal: new Float32Array(this.n),
      index: new Uint32Array(this.i),
    };
    if (this.hasUV) out.uv = new Float32Array(this.u);
    if (this.hasColor) out.color = new Float32Array(this.c);
    if (this.auxSize > 0) {
      out.aux = new Float32Array(this.a);
      out.auxSize = this.auxSize;
    }
    return out;
  }
}

function hex(h: number): [number, number, number] {
  // sRGB hex -> linear (vertex colours are multiplied in linear space)
  const f = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [f((h >> 16) & 255), f((h >> 8) & 255), f(h & 255)];
}

/**
 * Terrain splat weights per land class: grass, forest floor, sand, urban ground (rock is
 * added by slope in the shader). The tint (linear) varies the textures per class.
 */
const TERRAIN_SPLAT: Record<number, number[]> = {
  [LandClass.water]: [0, 0, 0.3, 0.7],
  [LandClass.sand]: [0, 0, 1, 0],
  [LandClass.grass]: [1, 0, 0, 0],
  [LandClass.forest]: [0.15, 0.85, 0, 0],
  [LandClass.urban]: [0.45, 0, 0, 0.55],
  [LandClass.residential]: [0.8, 0, 0, 0.2],
  [LandClass.wetland]: [0.6, 0.4, 0, 0],
  [LandClass.farm]: [0.85, 0, 0, 0.15],
};
const TERRAIN_TINT: Record<number, [number, number, number]> = {
  [LandClass.water]: [0.55, 0.5, 0.42],
  [LandClass.sand]: [1, 1, 1],
  [LandClass.grass]: [1, 1, 1],
  [LandClass.forest]: [0.95, 1, 0.95],
  [LandClass.urban]: [1, 1, 1],
  [LandClass.residential]: [1.03, 1.02, 0.95],
  [LandClass.wetland]: [0.8, 0.92, 0.82],
  [LandClass.farm]: [1.15, 1.06, 0.8],
};

/** Facade layer indices (TextureSynth.FACADE_STYLES; duplicated to keep this file DOM-free and import-light). */
const FACADE = { plaster: 0, shophouse: 1, glass: 2, apartment: 3, timber: 4, metal: 5, civic: 6 } as const;
const ROOF_STYLE = { metal: 0, tile: 1, concrete: 2, rusty: 3 } as const;

export function facadeStyle(kind: number, height: number, h: number): number {
  switch (kind) {
    case BuildingKind.stilt:
      return FACADE.timber;
    case BuildingKind.industrial:
      return FACADE.metal;
    case BuildingKind.religious:
    case BuildingKind.civic:
      return FACADE.civic;
    case BuildingKind.school:
      return h < 0.6 ? FACADE.civic : FACADE.apartment;
    case BuildingKind.commercial:
      if (height > 16) return h < 0.3 ? FACADE.glass : FACADE.apartment;
      return h < 0.75 ? FACADE.shophouse : FACADE.plaster;
    case BuildingKind.residential:
      return height > 11 ? FACADE.apartment : FACADE.plaster;
    default:
      if (height > 18) return h < 0.4 ? FACADE.glass : FACADE.apartment;
      return h < 0.2 ? FACADE.shophouse : FACADE.plaster;
  }
}

const WALLS: Record<number, number[]> = {
  [BuildingKind.generic]: [0xe8e2d4, 0xd9d4c6, 0xe4d7c0],
  [BuildingKind.residential]: [0xefe6d2, 0xe8d9bd, 0xd8e2e6, 0xf1e1c5, 0xe3cfc0, 0xcfe0d0, 0xf3efe6],
  [BuildingKind.commercial]: [0xd9d6cf, 0xc7d0d6, 0xe6e0d4, 0xb9c4c9, 0xdcd2c0],
  [BuildingKind.industrial]: [0xb8b4aa, 0xa9aeb0, 0xc2beb2],
  [BuildingKind.religious]: [0xf4f1ea, 0xf0ece0],
  [BuildingKind.school]: [0xe9dcc0, 0xe0d0a8, 0xe8e0cc],
  [BuildingKind.civic]: [0xece6da, 0xe2dccd],
  [BuildingKind.stilt]: [0x8b6a48, 0x9c7a55, 0x7b5d40, 0xa08060, 0x5f8fa8, 0xc9a26b, 0x7aa37a, 0xd6cbb5],
};
const ROOFS_PITCHED = [0xa8432f, 0xb85a3a, 0x3f6f8f, 0x2f5f4f, 0x8a3a2a, 0x6a6a70, 0x9a4a30];
const ROOFS_FLAT = [0x8c8a85, 0x9a978f, 0x7f7d78];
const ROOFS_STILT = [0x7d8288, 0x9a6040, 0x4c6f88, 0x8a3a2a];

/** Tree cover of the cell containing chunk-local (x, z), or null when the chunk has none. */
export function treeCoverAt(tc: string | undefined, x: number, z: number, size: number): { cover: number; mangrove: boolean } | null {
  if (!tc) return null;
  const n = Math.round(Math.sqrt(tc.length));
  if (n * n !== tc.length) return null;
  const i = Math.min(n - 1, Math.max(0, Math.floor((x / size) * n)));
  const j = Math.min(n - 1, Math.max(0, Math.floor((z / size) * n)));
  const c = tc.charCodeAt(j * n + i);
  if (c >= 97 && c <= 106) return { cover: (c - 97) / 9, mangrove: true };
  if (c >= 48 && c <= 57) return { cover: (c - 48) / 9, mangrove: false };
  return null;
}

/** Chance of a tree at one 11 m candidate spot from real tree cover; gardens keep a few palms. */
export function treeProbability(t: { cover: number; mangrove: boolean }, cls: number): number {
  const garden = cls === LandClass.residential || cls === LandClass.grass ? 0.04 : cls === LandClass.urban ? 0.012 : 0;
  return Math.max(t.cover * (t.mangrove ? 0.6 : 0.52), garden);
}

function landClassTreeProbability(cls: number): number {
  return cls === LandClass.forest
    ? 0.5
    : cls === LandClass.wetland
      ? 0.25
      : cls === LandClass.sand
        ? 0.07
        : cls === LandClass.grass
          ? 0.06
          : cls === LandClass.residential
            ? 0.06
            : cls === LandClass.farm
              ? 0.05
              : cls === LandClass.urban
                ? 0.015
                : 0;
}

export function buildChunk(raw: RawChunk, opt: BuildOptions): BuiltChunk {
  const size = raw.size;
  const n = raw.hn;
  const step = size / (n - 1);
  const ox = raw.cx * size;
  const oz = raw.cz * size;
  const heights = decodeHeights(raw.h);
  const H = (lx: number, lz: number): number => sampleGrid(heights, n, step, lx, lz);
  const rnd = mulberry32((raw.cx * 73856093) ^ (raw.cz * 19349663) ^ 0x5bd1e995);
  const lod = opt.lod;
  let triangles = 0;

  // Water polygons (chunk-local) for level lookups inside the builder.
  const waters: { ring: number[]; level: number; minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
  for (const [levelDm, rings] of raw.w) {
    const r = rings[0]!.map((v) => v / 10);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < r.length; i += 2) {
      minX = Math.min(minX, r[i]!);
      maxX = Math.max(maxX, r[i]!);
      minZ = Math.min(minZ, r[i + 1]!);
      maxZ = Math.max(maxZ, r[i + 1]!);
    }
    waters.push({ ring: r, level: levelDm / 10, minX, maxX, minZ, maxZ });
  }
  const waterLevelAt = (lx: number, lz: number): number => {
    for (const w of waters) {
      if (lx < w.minX || lx > w.maxX || lz < w.minZ || lz > w.maxZ) continue;
      if (inRing(w.ring, lx, lz)) return w.level;
    }
    return H(lx, lz) < 0 ? 0 : -Infinity;
  };

  const meshes: Partial<Record<MeshGroup, GeoBuffers>> = {};

  // ---------------------------------------------------------------- terrain
  {
    const stride = lod === 2 ? 2 : 1;
    const tn = (n - 1) / stride + 1;
    const tstep = step * stride;
    const g = new Geo(true, true, 4);
    const ln = raw.ln;
    const lstep = size / (ln - 1);
    for (let j = 0; j < tn; j++) {
      for (let i = 0; i < tn; i++) {
        const gi = i * stride;
        const gj = j * stride;
        const y = heights[gj * n + gi]!;
        const hl = heights[gj * n + Math.max(0, gi - 1)]!;
        const hr = heights[gj * n + Math.min(n - 1, gi + 1)]!;
        const hd = heights[Math.max(0, gj - 1) * n + gi]!;
        const hu = heights[Math.min(n - 1, gj + 1) * n + gi]!;
        let nx = hl - hr;
        let ny = 2 * step;
        let nz = hd - hu;
        const nl = Math.hypot(nx, ny, nz);
        nx /= nl;
        ny /= nl;
        nz /= nl;
        const lx = i * tstep;
        const lz = j * tstep;
        const li = Math.min(ln - 1, Math.round(lx / lstep));
        const lj = Math.min(ln - 1, Math.round(lz / lstep));
        const cls = y < -0.3 ? LandClass.water : (raw.lc[lj * ln + li] ?? LandClass.grass);
        const tint = TERRAIN_TINT[cls] ?? TERRAIN_TINT[LandClass.grass]!;
        const v = 0.9 + hash2(raw.cx * 64 + i, raw.cz * 64 + j) * 0.18;
        g.cur = TERRAIN_SPLAT[cls] ?? TERRAIN_SPLAT[LandClass.grass]!;
        g.v(lx, y, lz, nx, ny, nz, (ox + lx) / 8, (oz + lz) / 8, tint[0] * v, tint[1] * v, tint[2] * v);
      }
    }
    for (let j = 0; j < tn - 1; j++) {
      for (let i = 0; i < tn - 1; i++) {
        const a = j * tn + i;
        const b = a + 1;
        const c = a + tn;
        const d = c + 1;
        // diagonal b-c, matching HeightField.sampleGrid
        g.tri(a, c, b);
        g.tri(b, c, d);
      }
    }
    // Skirts hide cracks between neighbouring chunks at different LODs.
    const skirt = (idx: number[]): void => {
      for (let k = 0; k < idx.length - 1; k++) {
        const a = idx[k]!;
        const b = idx[k + 1]!;
        const pa = [g.p[a * 3]!, g.p[a * 3 + 1]!, g.p[a * 3 + 2]!];
        const pb = [g.p[b * 3]!, g.p[b * 3 + 1]!, g.p[b * 3 + 2]!];
        const ca = [g.c[a * 3]!, g.c[a * 3 + 1]!, g.c[a * 3 + 2]!];
        g.cur = [g.a[a * 4]!, g.a[a * 4 + 1]!, g.a[a * 4 + 2]!, g.a[a * 4 + 3]!];
        const a2 = g.v(pa[0]!, pa[1]! - 4, pa[2]!, 0, 1, 0, 0, 0, ca[0], ca[1], ca[2]);
        const b2 = g.v(pb[0]!, pb[1]! - 4, pb[2]!, 0, 1, 0, 0, 0, ca[0], ca[1], ca[2]);
        g.tri(a, b, b2);
        g.tri(a, b2, a2);
        g.tri(a, b2, b);
        g.tri(a, a2, b2);
      }
    };
    const top: number[] = [];
    const bottom: number[] = [];
    const left: number[] = [];
    const right: number[] = [];
    for (let k = 0; k < tn; k++) {
      top.push(k);
      bottom.push((tn - 1) * tn + k);
      left.push(k * tn);
      right.push(k * tn + tn - 1);
    }
    // roundabout islands: raised grass discs with a kerb
    for (const [ixd, izd, ird] of raw.ri ?? []) {
      const ix = ixd / 10;
      const iz = izd / 10;
      const ir = ird / 10;
      const segs = Math.max(12, Math.min(40, Math.round(ir * 1.5)));
      const y = H(ix, iz) + 0.45;
      g.cur = [1, 0, 0, 0];
      const centre = g.v(ix, y + Math.min(0.6, ir * 0.04), iz, 0, 1, 0, 0, 0, 1, 1, 1);
      const rim: number[] = [];
      const foot: number[] = [];
      for (let k = 0; k < segs; k++) {
        const a = (k / segs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const x = ix + ca * ir;
        const z = iz + sa * ir;
        rim.push(g.v(x, y, z, 0, 1, 0, 0, 0, 1, 1, 1));
        foot.push(g.v(x, H(x, z) - 0.2, z, ca, 0, sa, 0, 0, 0.75, 0.75, 0.72));
      }
      // the kerb face needs its own top vertices (horizontal normal)
      const kerbTop: number[] = [];
      for (let k = 0; k < segs; k++) {
        const a = (k / segs) * Math.PI * 2;
        kerbTop.push(g.v(ix + Math.cos(a) * ir, y, iz + Math.sin(a) * ir, Math.cos(a), 0, Math.sin(a), 0, 0, 0.75, 0.75, 0.72));
      }
      for (let k = 0; k < segs; k++) {
        const k2 = (k + 1) % segs;
        g.tri(centre, rim[k2]!, rim[k]!);
        g.tri(kerbTop[k]!, kerbTop[k2]!, foot[k2]!);
        g.tri(kerbTop[k]!, foot[k2]!, foot[k]!);
      }
    }
    skirt(top);
    skirt(bottom);
    skirt(left);
    skirt(right);
    meshes.terrain = g.build();
    triangles += g.i.length / 3;
  }

  // ------------------------------------------------------------- occupancy grid
  const OCC = 4;
  const occN = Math.ceil(size / OCC);
  const occ = new Uint8Array(occN * occN);
  const mark = (lx: number, lz: number, r: number): void => {
    const i0 = Math.max(0, Math.floor((lx - r) / OCC));
    const i1 = Math.min(occN - 1, Math.floor((lx + r) / OCC));
    const j0 = Math.max(0, Math.floor((lz - r) / OCC));
    const j1 = Math.min(occN - 1, Math.floor((lz + r) / OCC));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) occ[j * occN + i] = 1;
  };

  // ---------------------------------------------------------------- buildings
  const prismCoords: number[] = [];
  const prismOffsets: number[] = [];
  const prismMinY: number[] = [];
  const prismMaxY: number[] = [];
  const walls = new Geo(true, true, 1);
  const wallsPlain = new Geo(true, true, 1);
  const roofs = new Geo(true, true, 1);
  const wood = new Geo(true, false);
  let nb = 0;
  for (const b of raw.b) {
    const kind = b[0];
    const height = b[1] / 10;
    const ring = b[2];
    const m = ring.length / 2;
    if (m < 3) continue;
    const xs = new Array<number>(m);
    const zs = new Array<number>(m);
    let area = 0;
    let cxs = 0;
    let czs = 0;
    for (let k = 0; k < m; k++) {
      xs[k] = ring[k * 2]! / 10;
      zs[k] = ring[k * 2 + 1]! / 10;
      cxs += xs[k]!;
      czs += zs[k]!;
    }
    for (let k = 0; k < m; k++) {
      const k2 = (k + 1) % m;
      area += xs[k]! * zs[k2]! - xs[k2]! * zs[k]!;
    }
    area /= 2;
    if (lod === 1 && Math.abs(area) < 60) continue;
    if (lod === 2 && (Math.abs(area) < 400 || height < 9)) continue;
    // Ensure counter-clockwise when viewed from above (+Y): with x east / z south that is area < 0.
    if (area > 0) {
      xs.reverse();
      zs.reverse();
    }
    const ccx = cxs / m;
    const ccz = czs / m;
    let ground = Infinity;
    let groundMax = -Infinity;
    for (let k = 0; k < m; k++) {
      const h = H(xs[k]!, zs[k]!);
      ground = Math.min(ground, h);
      groundMax = Math.max(groundMax, h);
    }
    const stilt = kind === BuildingKind.stilt;
    let base = ground - 0.6;
    let top = groundMax + height;
    if (stilt) {
      const wl = waterLevelAt(ccx, ccz);
      const level = wl === -Infinity ? Math.max(0.2, ground) : wl;
      base = level + 1.9;
      top = base + height;
    }
    const pal = WALLS[kind] ?? WALLS[0]!;
    const at = buildingAttrs(b);
    const col = at?.fc ? hexStr(at.fc) : hex(pal[Math.floor(hash2(ring[0]!, ring[1]!) * pal.length)]!);
    const target = kind === BuildingKind.industrial ? wallsPlain : walls;
    const bh = hash2(ring[0]! + 7, ring[1]! - 3);
    // style index + per-building seed (fractional part) for lit-window patterns
    target.cur = [facadeStyle(kind, height, bh) + bh * 0.98];
    // walls
    let along = 0;
    for (let k = 0; k < m; k++) {
      const k2 = (k + 1) % m;
      const x0 = xs[k]!;
      const z0 = zs[k]!;
      const x1 = xs[k2]!;
      const z1 = zs[k2]!;
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      // Outward normal; the ring was normalised above so the quad's front face points out.
      const nx = -(z1 - z0) / len;
      const nz = (x1 - x0) / len;
      const u0 = along / 3.0;
      const u1 = (along + len) / 3.0;
      along += len;
      const vb = 0;
      const vt = (top - base) / 3.2;
      const a = target.v(x0, base, z0, nx, 0, nz, u0, vb, col[0], col[1], col[2]);
      const bb = target.v(x1, base, z1, nx, 0, nz, u1, vb, col[0], col[1], col[2]);
      const c = target.v(x1, top, z1, nx, 0, nz, u1, vt, col[0], col[1], col[2]);
      const d = target.v(x0, top, z0, nx, 0, nz, u0, vt, col[0], col[1], col[2]);
      target.quad(a, bb, c, d);
      triangles += 2;
    }
    // roof: OSM roof:shape / roof:colour where mapped, else satellite-classified colour and a
    // hip roof for house-sized, roughly rectangular footprints (most Brunei houses)
    const obb = m === 4 ? { xs, zs, fill: 1 } : orientedBox(xs, zs, Math.abs(area));
    const houseKind = kind === BuildingKind.residential || kind === BuildingKind.stilt || kind === BuildingKind.generic;
    let shape: RoofShape = 'f';
    if (at?.rs) shape = at.rs;
    else if (houseKind && Math.abs(area) < 700 && obb.fill > 0.8) shape = 'h';
    if (shape !== 'f' && obb.fill < 0.7) shape = 'f';
    const pitched = shape !== 'f';
    const rpal = stilt ? ROOFS_STILT : pitched ? ROOFS_PITCHED : ROOFS_FLAT;
    const rh = hash2(ring[2]!, ring[3]!);
    const rc = at?.rc ? hexStr(at.rc) : hex(rpal[Math.floor(rh * rpal.length)]!);
    roofs.cur = [
      at?.rm === 't' ? ROOF_STYLE.tile : at?.rm === 'm' ? (stilt ? ROOF_STYLE.rusty : ROOF_STYLE.metal) : stilt ? ROOF_STYLE.rusty : pitched ? (rh > 0.45 ? ROOF_STYLE.metal : ROOF_STYLE.tile) : ROOF_STYLE.concrete,
    ];
    if (pitched && lod < 2) {
      if (m !== 4) {
        // the roof follows the footprint's oriented box (eaves overhang notches); a ceiling
        // closes the walls' top when seen from under the eaves
        const flat = xs.map((x, k) => new Vector2(x, zs[k]!));
        const tris = ShapeUtils.triangulateShape(flat, []);
        const s0 = roofs.count;
        for (let k = 0; k < m; k++) roofs.v(xs[k]!, top - 0.05, zs[k]!, 0, -1, 0, (ox + xs[k]!) / 4, (oz + zs[k]!) / 4, rc[0] * 0.5, rc[1] * 0.5, rc[2] * 0.5);
        for (const t of tris) {
          // face down (seen from below the eaves)
          const [a, b, c] = [t[0]!, t[1]!, t[2]!];
          const up = (zs[b]! - zs[a]!) * (xs[c]! - xs[a]!) - (xs[b]! - xs[a]!) * (zs[c]! - zs[a]!);
          if (up > 0) roofs.tri(s0 + a, s0 + c, s0 + b);
          else roofs.tri(s0 + a, s0 + b, s0 + c);
        }
        triangles += tris.length;
      }
      const rise = at?.rh ? at.rh / 10 : undefined;
      triangles += pitchedRoof(roofs, target, obb.xs, obb.zs, top, rc, col, shape, rise);
    } else {
      const contour = xs.map((x, k) => new Vector2(x, zs[k]!));
      const tris = ShapeUtils.triangulateShape(contour, []);
      const startIdx = roofs.count;
      for (let k = 0; k < m; k++) roofs.v(xs[k]!, top, zs[k]!, 0, 1, 0, (ox + xs[k]!) / 4, (oz + zs[k]!) / 4, rc[0], rc[1], rc[2]);
      for (const t of tris) {
        // Make every roof triangle face up regardless of the triangulator's winding.
        const a = t[0]!;
        const b = t[1]!;
        const c = t[2]!;
        const up = (zs[b]! - zs[a]!) * (xs[c]! - xs[a]!) - (xs[b]! - xs[a]!) * (zs[c]! - zs[a]!);
        if (up > 0) roofs.tri(startIdx + a, startIdx + b, startIdx + c);
        else roofs.tri(startIdx + a, startIdx + c, startIdx + b);
      }
      triangles += tris.length;
    }
    // stilts
    if (stilt && lod === 0) {
      const wl = waterLevelAt(ccx, ccz);
      const bottomY = (wl === -Infinity ? ground : wl) - 1.5;
      for (let k = 0; k < m; k++) addPost(wood, xs[k]!, bottomY, base, zs[k]!, 0.12);
      addPost(wood, ccx, bottomY, base, ccz, 0.12);
    }
    // collision prism (world space)
    prismOffsets.push(prismCoords.length);
    for (let k = 0; k < m; k++) prismCoords.push(xs[k]! + ox, zs[k]! + oz);
    prismMinY.push(base);
    prismMaxY.push(top);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < m; k++) {
      minX = Math.min(minX, xs[k]!);
      maxX = Math.max(maxX, xs[k]!);
      minZ = Math.min(minZ, zs[k]!);
      maxZ = Math.max(maxZ, zs[k]!);
    }
    for (let lz = minZ; lz <= maxZ; lz += OCC) for (let lx = minX; lx <= maxX; lx += OCC) mark(lx, lz, 1);
    nb++;
  }
  meshes.walls = walls.build();
  meshes.wallsPlain = wallsPlain.build();
  meshes.roofs = roofs.build();

  // ---------------------------------------------------------------- roads
  // aux: road width (m) and one-way flag, for the procedural lane markings (patchRoad)
  const major = new Geo(true, false, 2);
  const minor = new Geo(true, false);
  const paths = new Geo(true, false);
  const bridges = new Geo(true, false);
  const decks: number[] = [];
  const pathCoords: number[] = [];
  const pathOffsets: number[] = [];
  const lamps: number[] = [];
  let nr = 0;
  for (const r of raw.r) {
    const code = r[0];
    const isBridge = (r[1] & 1) === 1;
    const oneway = (r[1] & 2) === 2;
    const width = r[2] / 10;
    const coords = r[3];
    if (lod === 2 && code > RoadClass.tertiary) continue;
    if (lod === 1 && code >= RoadClass.track && !isBridge) continue;
    // points: chunk-local x, y, z
    const pts: number[] = [];
    if (isBridge) {
      for (let k = 0; k < coords.length; k += 3) pts.push(coords[k]! / 10, coords[k + 1]! / 10, coords[k + 2]! / 10);
    } else {
      const lift = code <= RoadClass.tertiary ? 0.22 : code <= RoadClass.track ? 0.18 : 0.14;
      for (let k = 0; k + 3 < coords.length + 2 && k < coords.length - 2; k += 2) {
        const x0 = coords[k]! / 10;
        const z0 = coords[k + 1]! / 10;
        const x1 = coords[k + 2]! / 10;
        const z1 = coords[k + 3]! / 10;
        const len = Math.hypot(x1 - x0, z1 - z0);
        const segs = Math.max(1, Math.ceil(len / 6));
        for (let s = 0; s < segs; s++) {
          const t = s / segs;
          const x = x0 + (x1 - x0) * t;
          const z = z0 + (z1 - z0) * t;
          pts.push(x, H(x, z) + lift, z);
        }
      }
      const lx = coords[coords.length - 2]! / 10;
      const lz = coords[coords.length - 1]! / 10;
      pts.push(lx, H(lx, lz) + (code <= RoadClass.tertiary ? 0.22 : 0.16), lz);
    }
    if (pts.length < 6) continue;
    const footBridge = isBridge && code >= RoadClass.pedestrian;
    const target = footBridge ? wood : code <= RoadClass.tertiary ? major : code <= RoadClass.track ? minor : paths;
    major.cur = [width, oneway ? 1 : 0];
    triangles += ribbon(target, pts, width, code <= RoadClass.tertiary ? width : 6);
    // raised pavements with kerbs along town streets (not at the ends: those are junctions)
    if (lod === 0 && opt.pavements !== false && !isBridge && code >= RoadClass.secondary && code <= RoadClass.residential && !oneway) {
      const mid = Math.floor(pts.length / 6) * 3;
      const li = Math.min(raw.ln - 1, Math.max(0, Math.round((pts[mid]! / size) * (raw.ln - 1))));
      const lj = Math.min(raw.ln - 1, Math.max(0, Math.round((pts[mid + 2]! / size) * (raw.ln - 1))));
      const lcl = raw.lc[lj * raw.ln + li];
      if (lcl === LandClass.urban || lcl === LandClass.residential) triangles += pavements(paths, pts, width, H);
    }
    nr++;
    for (let k = 0; k < pts.length; k += 3) mark(pts[k]!, pts[k + 2]!, width / 2 + 1);
    if (isBridge) {
      // side walls / railings and pillars
      const railH = footBridge ? 0.9 : 1.0;
      triangles += bridgeSides(footBridge ? wood : bridges, pts, width, railH, footBridge);
      for (let k = 0; k + 3 < pts.length; k += 3) {
        decks.push(pts[k]! + ox, pts[k + 1]!, pts[k + 2]! + oz, pts[k + 3]! + ox, pts[k + 4]!, pts[k + 5]! + oz, width / 2 + 0.1);
      }
      if (lod < 2) {
        const spacing = footBridge ? 6 : 28;
        let acc = 0;
        for (let k = 0; k + 3 < pts.length; k += 3) {
          const len = Math.hypot(pts[k + 3]! - pts[k]!, pts[k + 5]! - pts[k + 2]!);
          acc += len;
          if (acc >= spacing) {
            acc = 0;
            const x = pts[k + 3]!;
            const z = pts[k + 5]!;
            const deckY = pts[k + 4]!;
            const wl = waterLevelAt(x, z);
            const g0 = Math.min(H(x, z), wl === -Infinity ? Infinity : wl - 1.5);
            if (deckY - g0 > 0.8) {
              if (footBridge) addPost(wood, x, g0, deckY, z, 0.1);
              else addPost(bridges, x, g0, deckY - 0.3, z, Math.min(1.2, width * 0.12));
            }
          }
        }
      }
    }
    // NPC walk paths (sidewalks of small roads, all footways, Kampong Ayer boardwalks)
    if (lod === 0 && (code >= RoadClass.residential && code !== RoadClass.track)) {
      pathOffsets.push(pathCoords.length);
      for (let k = 0; k < pts.length; k += 3) pathCoords.push(pts[k]! + ox, pts[k + 1]!, pts[k + 2]! + oz);
    }
    // street lamps along major roads
    if (opt.streetLamps && lod < 2 && !isBridge && code <= RoadClass.secondary) {
      let acc = 17;
      for (let k = 0; k + 3 < pts.length; k += 3) {
        const dx = pts[k + 3]! - pts[k]!;
        const dz = pts[k + 5]! - pts[k + 2]!;
        const len = Math.hypot(dx, dz);
        acc += len;
        if (acc > 38 && len > 0.1) {
          acc = 0;
          const nx = dz / len;
          const nz = -dx / len;
          const off = width / 2 + 1.0;
          const x = pts[k]! + nx * off;
          const z = pts[k + 2]! + nz * off;
          if (x < 0 || z < 0 || x > size || z > size) continue;
          lamps.push(x, H(x, z), z, Math.atan2(-nx, -nz));
        }
      }
    }
  }
  meshes.roadsMajor = major.build();
  meshes.roadsMinor = minor.build();
  meshes.paths = paths.build();
  meshes.bridges = bridges.build();
  meshes.wood = wood.build();

  // ---------------------------------------------------------------- water surfaces
  const waterGeo = new Geo(false, false);
  const waterCoords: number[] = [];
  const waterOffsets: number[] = [];
  const waterLevels: number[] = [];
  for (const [levelDm, rings] of raw.w) {
    const level = levelDm / 10;
    const toV = (rr: number[]): Vector2[] => {
      const out: Vector2[] = [];
      for (let k = 0; k < rr.length; k += 2) out.push(new Vector2(rr[k]! / 10, rr[k + 1]! / 10));
      return out;
    };
    const outer = toV(rings[0]!);
    const holes = rings.slice(1).map(toV);
    if (outer.length < 3) continue;
    const tris = ShapeUtils.triangulateShape(outer, holes);
    const all = [...outer, ...holes.flat()];
    const s0 = waterGeo.count;
    for (const p of all) waterGeo.v(p.x, level, p.y, 0, 1, 0);
    for (const t of tris) {
      // ensure upward-facing winding
      const a = all[t[0]!]!;
      const b = all[t[1]!]!;
      const c = all[t[2]!]!;
      const up = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y);
      if (up > 0) waterGeo.tri(s0 + t[0]!, s0 + t[1]!, s0 + t[2]!);
      else waterGeo.tri(s0 + t[0]!, s0 + t[2]!, s0 + t[1]!);
    }
    triangles += tris.length;
    waterOffsets.push(waterCoords.length);
    for (const p of outer) waterCoords.push(p.x + ox, p.y + oz);
    waterLevels.push(level);
  }
  meshes.water = waterGeo.build();

  // ---------------------------------------------------------------- vegetation
  // Where the chunk carries WorldCover tree cover, trees follow the real forest edges,
  // clearings and mangroves; older data falls back to the land-cover class.
  const palms: number[] = [];
  const broad: number[] = [];
  if (lod < 2 && opt.vegetation > 0) {
    const ln = raw.ln;
    const lstep = size / (ln - 1);
    const spacing = 11;
    const lodMul = lod === 0 ? 1 : 0.3;
    for (let lz = spacing / 2; lz < size; lz += spacing) {
      for (let lx = spacing / 2; lx < size; lx += spacing) {
        const x = lx + (rnd() - 0.5) * spacing * 0.9;
        const z = lz + (rnd() - 0.5) * spacing * 0.9;
        if (x < 0 || z < 0 || x >= size || z >= size) continue;
        const li = Math.min(ln - 1, Math.round(x / lstep));
        const lj = Math.min(ln - 1, Math.round(z / lstep));
        const cls = raw.lc[lj * ln + li] ?? LandClass.grass;
        const tree = treeCoverAt(raw.tc, x, z, size);
        const p = tree ? treeProbability(tree, cls) : landClassTreeProbability(cls);
        const roll = rnd();
        if (roll > p * opt.vegetation * lodMul) continue;
        if (occ[Math.floor(z / OCC) * occN + Math.floor(x / OCC)]) continue;
        let y = H(x, z);
        const mangrove = tree?.mangrove === true;
        if (mangrove) {
          // mangroves stand in the tidal shallows
          if (y < -1.5) continue;
          y = Math.max(y, -0.2);
        } else if (y < 0.4) continue;
        if (!mangrove && waterLevelAt(x, z) > y - 0.3) continue;
        const s = mangrove ? 0.5 + rnd() * 0.3 : 0.75 + rnd() * 0.6;
        const rot = rnd() * Math.PI * 2;
        const forestLike = mangrove || cls === LandClass.forest || cls === LandClass.wetland || (tree !== null && tree.cover >= 0.6);
        const isPalm = forestLike ? !mangrove && rnd() < 0.08 : rnd() < 0.7;
        (isPalm ? palms : broad).push(x, y, z, s, rot);
      }
    }
  }

  return {
    cx: raw.cx,
    cz: raw.cz,
    lod,
    size,
    hn: n,
    heights,
    meshes,
    palms: new Float32Array(palms),
    broadleaf: new Float32Array(broad),
    lamps: new Float32Array(lamps),
    prismCoords: new Float64Array(prismCoords),
    prismOffsets: new Uint32Array(prismOffsets),
    prismMinY: new Float32Array(prismMinY),
    prismMaxY: new Float32Array(prismMaxY),
    decks: new Float32Array(decks),
    waterCoords: new Float64Array(waterCoords),
    waterOffsets: new Uint32Array(waterOffsets),
    waterLevels: new Float32Array(waterLevels),
    pathCoords: new Float32Array(pathCoords),
    pathOffsets: new Uint32Array(pathOffsets),
    stats: { buildings: nb, roads: nr, trees: (palms.length + broad.length) / 5, triangles },
  };
}

function inRing(r: number[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i]!;
    const zi = r[i + 1]!;
    const xj = r[j]!;
    const zj = r[j + 1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Flat ribbon along a polyline (x,y,z triples). Returns triangle count. */
function ribbon(g: Geo, pts: number[], width: number, vScale: number): number {
  const hw = width / 2;
  const count = pts.length / 3;
  let along = 0;
  let prev = -1;
  let tris = 0;
  for (let k = 0; k < count; k++) {
    const x = pts[k * 3]!;
    const y = pts[k * 3 + 1]!;
    const z = pts[k * 3 + 2]!;
    // tangent: average of adjacent segments
    const kp = Math.max(0, k - 1);
    const kn = Math.min(count - 1, k + 1);
    let tx = pts[kn * 3]! - pts[kp * 3]!;
    let tz = pts[kn * 3 + 2]! - pts[kp * 3 + 2]!;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const nx = tz;
    const nz = -tx;
    if (k > 0) along += Math.hypot(x - pts[(k - 1) * 3]!, z - pts[(k - 1) * 3 + 2]!);
    const v = along / vScale;
    const a = g.v(x + nx * hw, y, z + nz * hw, 0, 1, 0, 0, v);
    g.v(x - nx * hw, y, z - nz * hw, 0, 1, 0, 1, v);
    if (prev >= 0) {
      // prev: (prev, prev+1) ; current: (a, a+1)
      g.tri(prev, prev + 1, a);
      g.tri(prev + 1, a + 1, a);
      tris += 2;
    }
    prev = a;
  }
  return tris;
}

/** Quad a-b-c-d wound so its front face points along (ex, ey, ez). */
function faceQuad(g: Geo, a: number, b: number, c: number, d: number, ex: number, ey: number, ez: number): void {
  const P = g.p;
  const ux = P[b * 3]! - P[a * 3]!;
  const uy = P[b * 3 + 1]! - P[a * 3 + 1]!;
  const uz = P[b * 3 + 2]! - P[a * 3 + 2]!;
  const vx = P[c * 3]! - P[a * 3]!;
  const vy = P[c * 3 + 1]! - P[a * 3 + 1]!;
  const vz = P[c * 3 + 2]! - P[a * 3 + 2]!;
  const dot = (uy * vz - uz * vy) * ex + (uz * vx - ux * vz) * ey + (ux * vy - uy * vx) * ez;
  if (dot >= 0) g.quad(a, b, c, d);
  else g.quad(a, d, c, b);
}

/**
 * Pavements both sides of a street: kerb face, 1.8 m paved strip 0.15 m above the road,
 * stopping 9 m short of each end so junctions stay open. Returns triangle count.
 */
function pavements(g: Geo, pts: number[], width: number, H: (x: number, z: number) => number): number {
  const count = pts.length / 3;
  let total = 0;
  for (let k = 1; k < count; k++) total += Math.hypot(pts[k * 3]! - pts[(k - 1) * 3]!, pts[k * 3 + 2]! - pts[(k - 1) * 3 + 2]!);
  if (total < 30) return 0;
  const hw = width / 2;
  const pw = 1.8;
  let tris = 0;
  for (const side of [1, -1]) {
    let prev: number[] | null = null;
    let along = 0;
    for (let k = 0; k < count; k++) {
      if (k > 0) along += Math.hypot(pts[k * 3]! - pts[(k - 1) * 3]!, pts[k * 3 + 2]! - pts[(k - 1) * 3 + 2]!);
      if (along < 9 || along > total - 9) {
        prev = null;
        continue;
      }
      const x = pts[k * 3]!;
      const y = pts[k * 3 + 1]!;
      const z = pts[k * 3 + 2]!;
      const kp = Math.max(0, k - 1);
      const kn = Math.min(count - 1, k + 1);
      let tx = pts[kn * 3]! - pts[kp * 3]!;
      let tz = pts[kn * 3 + 2]! - pts[kp * 3 + 2]!;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const nx = tz * side;
      const nz = -tx * side;
      const ix = x + nx * hw;
      const iz = z + nz * hw;
      const ox2 = x + nx * (hw + pw);
      const oz2 = z + nz * (hw + pw);
      const top = y + 0.15;
      const v = along / 4;
      const cur = [
        g.v(ix, y - 0.05, iz, -nx, 0, -nz, 0, v), // kerb foot
        g.v(ix, top, iz, -nx, 0, -nz, 0.05, v), // kerb top (face)
        g.v(ix, top, iz, 0, 1, 0, 0, v), // pavement inner
        g.v(ox2, Math.max(top - 0.05, H(ox2, oz2) + 0.12), oz2, 0, 1, 0, pw / 4, v), // pavement outer
      ];
      if (prev) {
        // front faces: pavement up, kerb towards the road
        faceQuad(g, prev[0]!, cur[0]!, cur[1]!, prev[1]!, -nx, 0, -nz);
        faceQuad(g, prev[2]!, cur[2]!, cur[3]!, prev[3]!, 0, 1, 0);
        tris += 4;
      }
      prev = cur;
    }
  }
  return tris;
}

function bridgeSides(g: Geo, pts: number[], width: number, h: number, thin: boolean): number {
  const count = pts.length / 3;
  const hw = width / 2;
  let tris = 0;
  for (const side of [1, -1]) {
    let prevTop = -1;
    let along = 0;
    for (let k = 0; k < count; k++) {
      const x = pts[k * 3]!;
      const y = pts[k * 3 + 1]!;
      const z = pts[k * 3 + 2]!;
      const kp = Math.max(0, k - 1);
      const kn = Math.min(count - 1, k + 1);
      let tx = pts[kn * 3]! - pts[kp * 3]!;
      let tz = pts[kn * 3 + 2]! - pts[kp * 3 + 2]!;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const nx = tz * side;
      const nz = -tx * side;
      if (k > 0) along += Math.hypot(x - pts[(k - 1) * 3]!, z - pts[(k - 1) * 3 + 2]!);
      const ex = x + nx * hw;
      const ez = z + nz * hw;
      const bottom = thin ? y + h - 0.12 : y - 0.8;
      const t = g.v(ex, y + h, ez, nx, 0, nz, along / 4, 1);
      g.v(ex, bottom, ez, nx, 0, nz, along / 4, 0);
      if (prevTop >= 0) {
        if (side === -1) {
          g.tri(prevTop, prevTop + 1, t + 1);
          g.tri(prevTop, t + 1, t);
        } else {
          g.tri(prevTop, t + 1, prevTop + 1);
          g.tri(prevTop, t, t + 1);
        }
        tris += 2;
      }
      prevTop = t;
    }
  }
  return tris;
}

/** Square post from y0 to y1. */
function addPost(g: Geo, x: number, y0: number, y1: number, z: number, r: number): void {
  const faces: [number, number][] = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  for (const [nx, nz] of faces) {
    const tx = nz;
    const tz = -nx;
    const cx = x + nx * r;
    const cz = z + nz * r;
    const a = g.v(cx - tx * r, y0, cz - tz * r, nx, 0, nz, 0, 0);
    const b = g.v(cx + tx * r, y0, cz + tz * r, nx, 0, nz, 1, 0);
    const c = g.v(cx + tx * r, y1, cz + tz * r, nx, 0, nz, 1, (y1 - y0) / 2);
    const d = g.v(cx - tx * r, y1, cz - tz * r, nx, 0, nz, 0, (y1 - y0) / 2);
    g.quad(a, b, c, d);
  }
}

type RoofShape = 'h' | 'g' | 's' | 'p' | 'f';

/** Attributes object of a raw building (index 3 when unnamed, else 4). */
export function buildingAttrs(b: RawBuilding): BuildingAttrs | null {
  const a = typeof b[3] === 'object' ? b[3] : b[4];
  return a && typeof a === 'object' ? a : null;
}

function hexStr(s: string): [number, number, number] {
  const v = parseInt(s.replace('#', ''), 16);
  return Number.isFinite(v) ? hex(v) : [0.6, 0.6, 0.6];
}

/**
 * Minimum-area oriented rectangle of a footprint (edges of the convex hull as candidate axes).
 * `fill` = footprint area / box area: close to 1 for rectangular buildings.
 */
export function orientedBox(xs: number[], zs: number[], area: number): { xs: number[]; zs: number[]; fill: number } {
  const n = xs.length;
  let best = { a: Infinity, ux: 1, uz: 0, min0: 0, max0: 0, min1: 0, max1: 0 };
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    const ex = xs[k2]! - xs[k]!;
    const ez = zs[k2]! - zs[k]!;
    const l = Math.hypot(ex, ez);
    if (l < 0.5) continue;
    const ux = ex / l;
    const uz = ez / l;
    let min0 = Infinity;
    let max0 = -Infinity;
    let min1 = Infinity;
    let max1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const p0 = xs[i]! * ux + zs[i]! * uz;
      const p1 = -xs[i]! * uz + zs[i]! * ux;
      min0 = Math.min(min0, p0);
      max0 = Math.max(max0, p0);
      min1 = Math.min(min1, p1);
      max1 = Math.max(max1, p1);
    }
    const a = (max0 - min0) * (max1 - min1);
    if (a < best.a) best = { a, ux, uz, min0, max0, min1, max1 };
  }
  const { ux, uz } = best;
  const pt = (p0: number, p1: number): [number, number] => [p0 * ux - p1 * uz, p0 * uz + p1 * ux];
  const c = [pt(best.min0, best.min1), pt(best.max0, best.min1), pt(best.max0, best.max1), pt(best.min0, best.max1)];
  return { xs: c.map((q) => q[0]), zs: c.map((q) => q[1]), fill: best.a > 0 && Number.isFinite(best.a) ? area / best.a : 0 };
}

/**
 * Pitched roof over a 4-corner footprint: h hipped, g gabled (gable ends in the wall colour),
 * p pyramidal, s skillion (mono-pitch). Returns triangle count.
 */
function pitchedRoof(
  g: Geo,
  wallGeo: Geo,
  xs: number[],
  zs: number[],
  top: number,
  c: [number, number, number],
  wc: [number, number, number],
  shape: RoofShape,
  riseIn?: number,
): number {
  // Find the longer pair of opposite edges.
  const e0 = Math.hypot(xs[1]! - xs[0]!, zs[1]! - zs[0]!);
  const e1 = Math.hypot(xs[2]! - xs[1]!, zs[2]! - zs[1]!);
  const o = e0 >= e1 ? 0 : 1; // edge o and o+2 are the long sides
  const p = (k: number): [number, number] => [xs[(k + o) % 4]!, zs[(k + o) % 4]!];
  const [ax, az] = p(0);
  const [bx, bz] = p(1);
  const [cx, cz] = p(2);
  const [dx, dz] = p(3);
  const long = Math.max(e0, e1);
  const short = Math.min(e0, e1);
  const rise = Math.max(0.4, Math.min(riseIn ?? Math.min(3.5, short * (shape === 's' ? 0.2 : 0.38)), 12));
  const inset = shape === 'g' || shape === 's' ? 0 : shape === 'p' ? long / 2 : Math.min(short / 2, long / 2 - 0.01);
  // ridge endpoints: midpoints of short edges (d-a and b-c), pulled inwards
  const m1x = (dx + ax) / 2;
  const m1z = (dz + az) / 2;
  const m2x = (bx + cx) / 2;
  const m2z = (bz + cz) / 2;
  const L = Math.hypot(m2x - m1x, m2z - m1z) || 1;
  const ux = (m2x - m1x) / L;
  const uz = (m2z - m1z) / L;
  const r1x = m1x + ux * inset;
  const r1z = m1z + uz * inset;
  const r2x = m2x - ux * inset;
  const r2z = m2z - uz * inset;
  const ry = top + rise;
  const tri = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number): void => {
    // normal from cross product; make it point up
    const ux1 = x1 - x0;
    const uy1 = y1 - y0;
    const uz1 = z1 - z0;
    const vx = x2 - x0;
    const vy = y2 - y0;
    const vz = z2 - z0;
    let nx = uy1 * vz - uz1 * vy;
    let ny = uz1 * vx - ux1 * vz;
    let nz = ux1 * vy - uy1 * vx;
    let flip = false;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
      flip = true;
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    // u along the eaves, v down the slope (corrugations and tile courses follow the fall line)
    const hl = Math.hypot(nx, nz) || 1;
    const dx = nx / hl;
    const dz = nz / hl;
    const slope = 1 / Math.max(0.3, ny);
    const uvOf = (x: number, z: number): [number, number] => [(-dz * x + dx * z) / 4, ((dx * x + dz * z) * slope) / 4];
    const [u0, v0] = uvOf(x0, z0);
    const [u1, v1] = uvOf(x1, z1);
    const [u2, v2] = uvOf(x2, z2);
    const i0 = g.v(x0, y0, z0, nx, ny, nz, u0, v0, c[0], c[1], c[2]);
    const i1 = g.v(x1, y1, z1, nx, ny, nz, u1, v1, c[0], c[1], c[2]);
    const i2 = g.v(x2, y2, z2, nx, ny, nz, u2, v2, c[0], c[1], c[2]);
    if (flip) g.tri(i0, i2, i1);
    else g.tri(i0, i1, i2);
  };
  const wall = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number): void => {
    // vertical gable / skillion side: horizontal outward normal, wall material
    let nx = z1 - z0;
    let nz = -(x1 - x0);
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    const along = (x: number, z: number): number => (-nz * x + nx * z) / 3;
    const i0 = wallGeo.v(x0, y0, z0, nx, 0, nz, along(x0, z0), y0 / 3.2, wc[0], wc[1], wc[2]);
    const i1 = wallGeo.v(x1, y1, z1, nx, 0, nz, along(x1, z1), y1 / 3.2, wc[0], wc[1], wc[2]);
    const i2 = wallGeo.v(x2, y2, z2, nx, 0, nz, along(x2, z2), y2 / 3.2, wc[0], wc[1], wc[2]);
    wallGeo.tri(i0, i1, i2);
    wallGeo.tri(i0, i2, i1);
  };
  if (shape === 's') {
    // low eave along a-b, high along c-d
    const hy = top + rise;
    tri(ax, top, az, bx, top, bz, cx, hy, cz);
    tri(ax, top, az, cx, hy, cz, dx, hy, dz);
    wall(bx, top, bz, cx, top, cz, cx, hy, cz);
    wall(dx, top, dz, ax, top, az, dx, hy, dz);
    wall(cx, top, cz, dx, top, dz, dx, hy, dz);
    wall(cx, top, cz, dx, hy, dz, cx, hy, cz);
    return 4;
  }
  // long side a-b with ridge r1-r2
  tri(ax, top, az, bx, top, bz, r2x, ry, r2z);
  tri(ax, top, az, r2x, ry, r2z, r1x, ry, r1z);
  // long side c-d
  tri(cx, top, cz, dx, top, dz, r1x, ry, r1z);
  tri(cx, top, cz, r1x, ry, r1z, r2x, ry, r2z);
  if (shape === 'g') {
    wall(dx, top, dz, ax, top, az, r1x, ry, r1z);
    wall(bx, top, bz, cx, top, cz, r2x, ry, r2z);
    return 4;
  }
  // hips
  tri(dx, top, dz, ax, top, az, r1x, ry, r1z);
  tri(bx, top, bz, cx, top, cz, r2x, ry, r2z);
  // eaves underside (flat, so the roof is closed from below)
  return 6;
}
