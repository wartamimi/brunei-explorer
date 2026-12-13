import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LandmarkData } from './ChunkTypes';

/**
 * Procedural, simplified exterior representations of major landmarks.
 *
 * Placement (position, footprint size, orientation) comes from verified OpenStreetMap
 * footprints in world.json. The shapes themselves are hand-built approximations
 * (main volume, domes, minarets) and are NOT surveyed or photogrammetric models; see
 * docs/ASSETS.md. Replace with licensed/authored models when available.
 */

export interface LandmarkModel {
  object: THREE.Object3D;
  /** Height of the main solid volume, used for collision. */
  solidHeight: number;
}

interface Palette {
  white: THREE.Material;
  gold: THREE.Material;
  marble: THREE.Material;
  roofGreen: THREE.Material;
  roofBlue: THREE.Material;
  glass: THREE.Material;
  stone: THREE.Material;
}

let shared: Palette | null = null;
function palette(): Palette {
  if (shared) return shared;
  shared = {
    white: new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.6 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd8a93a, metalness: 0.85, roughness: 0.28 }),
    marble: new THREE.MeshStandardMaterial({ color: 0xe8e2d6, roughness: 0.45 }),
    roofGreen: new THREE.MeshStandardMaterial({ color: 0x2f5d50, roughness: 0.55 }),
    roofBlue: new THREE.MeshStandardMaterial({ color: 0x31557a, roughness: 0.5 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x23384a, roughness: 0.15, metalness: 0.3 }),
    stone: new THREE.MeshStandardMaterial({ color: 0xcfc6b4, roughness: 0.85 }),
  };
  return shared;
}

/** Onion-shaped dome as a lathe. Base at y = 0. */
export function onionDome(radius: number, height: number, segments = 20): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    // bulge out to 1.12 r at ~30% height, taper to a point
    const r = radius * (t < 0.3 ? 1 + 0.12 * Math.sin((t / 0.3) * Math.PI * 0.5) : 1.12 * Math.cos(((t - 0.3) / 0.7) * Math.PI * 0.5) ** 0.8);
    pts.push(new THREE.Vector2(Math.max(0.001, r), t * height));
  }
  const g = new THREE.LatheGeometry(pts, segments);
  return g;
}

function box(w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y + h / 2, z);
  return g;
}

function cyl(r: number, h: number, x = 0, y = 0, z = 0, seg = 16, rTop = r): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, r, h, seg);
  g.translate(x, y + h / 2, z);
  return g;
}

function dome(r: number, h: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = onionDome(r, h);
  g.translate(x, y, z);
  return g;
}

/** Hip roof over a w x d rectangle. */
function hipRoof(w: number, d: number, rise: number, x = 0, y = 0, z = 0): THREE.BufferGeometry {
  const hw = w / 2;
  const hd = d / 2;
  const inset = Math.min(hw, hd);
  const ridge = Math.max(0.01, hw - inset);
  const v = [
    [-hw, 0, -hd],
    [hw, 0, -hd],
    [hw, 0, hd],
    [-hw, 0, hd],
    [-ridge, rise, 0],
    [ridge, rise, 0],
  ];
  const f = [
    [0, 4, 5],
    [0, 5, 1],
    [2, 5, 4],
    [2, 4, 3],
    [3, 4, 0],
    [1, 5, 2],
  ];
  const pos: number[] = [];
  for (const tri of f) for (const i of tri) pos.push(v[i]![0]! + x, v[i]![1]! + y, v[i]![2]! + z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function minaret(height: number, r: number, x: number, z: number, out: Record<keyof Palette, THREE.BufferGeometry[]>): void {
  out.white.push(cyl(r, height * 0.78, x, 0, z, 12, r * 0.85));
  out.marble.push(cyl(r * 1.45, 0.8, x, height * 0.62, z, 12)); // balcony
  out.marble.push(cyl(r * 1.35, 0.6, x, height * 0.78, z, 12));
  out.white.push(cyl(r * 0.75, height * 0.08, x, height * 0.78, z, 12));
  out.gold.push(dome(r * 0.95, height * 0.14, x, height * 0.86, z));
}

function assemble(parts: Record<keyof Palette, THREE.BufferGeometry[]>): THREE.Group {
  const p = palette();
  const g = new THREE.Group();
  for (const key of Object.keys(parts) as (keyof Palette)[]) {
    const list = parts[key];
    if (list.length === 0) continue;
    const nonIdx = list.map((x) => (x.index ? x.toNonIndexed() : x));
    for (const x of nonIdx) for (const k of Object.keys(x.attributes)) if (k !== 'position' && k !== 'normal') x.deleteAttribute(k);
    const merged = mergeGeometries(nonIdx, false);
    for (const x of [...list, ...nonIdx]) if (x !== merged) x.dispose();
    if (!merged) continue;
    const m = new THREE.Mesh(merged, p[key]);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

function emptyParts(): Record<keyof Palette, THREE.BufferGeometry[]> {
  return { white: [], gold: [], marble: [], roofGreen: [], roofBlue: [], glass: [], stone: [] };
}

/** Masjid Omar Ali Saifuddien: white hall, central golden onion dome, one tall minaret. */
function omarAliMosque(L: number, W: number): LandmarkModel {
  const P = emptyParts();
  const hallL = L * 0.72;
  const hallW = W * 0.72;
  const hallH = 13;
  P.stone.push(box(L, 4.2, W, 0, -3));
  P.white.push(box(hallL, hallH, hallW, 0, 1.2, 0));
  P.marble.push(box(hallL + 1.2, 0.8, hallW + 1.2, 0, 1.2 + hallH, 0));
  // arcade columns along the long sides
  for (let i = -4; i <= 4; i++) {
    for (const s of [-1, 1]) P.marble.push(cyl(0.45, hallH - 2, (i * hallL) / 9, 1.2, s * (hallW / 2 + 2.2), 10));
  }
  P.marble.push(box(hallL + 4.4, 0.7, 1.6, 0, hallH - 0.8, hallW / 2 + 2.2), box(hallL + 4.4, 0.7, 1.6, 0, hallH - 0.8, -hallW / 2 - 2.2));
  const roofY = 2 + hallH;
  const dr = Math.min(hallW * 0.3, 11);
  P.white.push(cyl(dr * 0.92, 5, 0, roofY, 0, 24));
  P.gold.push(dome(dr, dr * 1.9, 0, roofY + 5, 0));
  P.gold.push(cyl(0.12, 4, 0, roofY + 5 + dr * 1.9, 0, 6));
  // small corner domes
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    P.white.push(cyl(1.6, 2.5, (sx * hallL) / 2.3, roofY, (sz * hallW) / 2.3, 10));
    P.gold.push(dome(1.7, 3.6, (sx * hallL) / 2.3, roofY + 2.5, (sz * hallW) / 2.3));
  }
  minaret(52, 2.1, L * 0.47, 0, P);
  return { object: assemble(P), solidHeight: roofY };
}

/** Masjid Jame' Asr Hassanil Bolkiah: large hall, many golden domes, four minarets. */
function jameAsrMosque(L: number, W: number): LandmarkModel {
  const P = emptyParts();
  const hallL = L * 0.62;
  const hallW = W * 0.66;
  const hallH = 15;
  P.stone.push(box(L * 0.92, 4.5, W * 0.92, 0, -3));
  P.white.push(box(hallL, hallH, hallW, 0, 1.5, 0));
  P.marble.push(box(hallL + 1.5, 1, hallW + 1.5, 0, 1.5 + hallH, 0));
  const roofY = 2.5 + hallH;
  P.white.push(cyl(12, 6, 0, roofY, 0, 28));
  P.gold.push(dome(13, 22, 0, roofY + 6, 0));
  // ring of smaller domes
  const ring = 10;
  for (let i = 0; i < ring; i++) {
    const a = (i / ring) * Math.PI * 2;
    const x = Math.cos(a) * hallL * 0.38;
    const z = Math.sin(a) * hallW * 0.36;
    P.white.push(cyl(2.6, 2.5, x, roofY, z, 12));
    P.gold.push(dome(2.8, 5.5, x, roofY + 2.5, z));
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) minaret(58, 2.3, (sx * L) / 2.25, (sz * W) / 2.25, P);
  return { object: assemble(P), solidHeight: roofY };
}

/** Istana Nurul Iman exterior: long Malay-style wings with tiered roofs and golden domes. */
function istana(L: number, W: number): LandmarkModel {
  const P = emptyParts();
  const coreL = L * 0.45;
  const coreW = W * 0.35;
  P.stone.push(box(L * 0.9, 4.5, W * 0.6, 0, -3));
  P.marble.push(box(coreL, 18, coreW, 0, 1.5, 0));
  P.roofGreen.push(hipRoof(coreL + 4, coreW + 4, 9, 0, 19.5, 0));
  for (const s of [-1, 1]) {
    const wx = s * (coreL / 2 + L * 0.2);
    P.marble.push(box(L * 0.4, 13, W * 0.26, wx, 1.5, 0));
    P.roofGreen.push(hipRoof(L * 0.4 + 3, W * 0.26 + 3, 6, wx, 14.5, 0));
  }
  // grand entrance canopy and golden domes
  P.marble.push(box(coreL * 0.35, 10, 10, 0, 1.5, coreW / 2 + 5));
  P.roofBlue.push(hipRoof(coreL * 0.35 + 2, 12, 5, 0, 11.5, coreW / 2 + 5));
  P.white.push(cyl(9, 5, -coreL * 0.25, 28.5, 0, 24));
  P.gold.push(dome(10, 16, -coreL * 0.25, 33.5, 0));
  P.white.push(cyl(5, 3, coreL * 0.3, 28.5, 0, 16));
  P.gold.push(dome(5.5, 9, coreL * 0.3, 31.5, 0));
  return { object: assemble(P), solidHeight: 19.5 };
}

/** Muzium Alat Kebesaran Diraja: white hall with a large central dome. */
function regaliaMuseum(L: number, W: number): LandmarkModel {
  const P = emptyParts();
  const hl = L * 0.7;
  const hw = W * 0.6;
  P.stone.push(box(L * 0.85, 4.2, W * 0.8, 0, -3));
  P.white.push(box(hl, 14, hw, 0, 1.2, 0));
  P.marble.push(box(hl + 1.2, 1, hw + 1.2, 0, 15.2, 0));
  // front portico
  P.white.push(box(hl * 0.35, 11, 8, 0, 1.2, hw / 2 + 4));
  P.glass.push(box(hl * 0.3, 7, 0.4, 0, 1.6, hw / 2 + 8.05));
  const r = Math.min(hw * 0.28, 16);
  P.white.push(cyl(r, 5, 0, 16.2, 0, 28));
  const d = new THREE.SphereGeometry(r * 1.02, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  d.translate(0, 21.2, 0);
  P.gold.push(d);
  P.gold.push(cyl(0.6, 3, 0, 21.2 + r, 0, 8, 0.1));
  return { object: assemble(P), solidHeight: 16.2 };
}

const BUILDERS: Record<string, (L: number, W: number) => LandmarkModel> = {
  'omar-ali-mosque': omarAliMosque,
  'jame-asr-mosque': jameAsrMosque,
  istana,
  'regalia-museum': regaliaMuseum,
};

export function hasLandmarkModel(id: string | undefined): boolean {
  return !!id && id in BUILDERS;
}

/** Build and place a landmark model in world space (position from verified data). */
export function buildLandmarkModel(l: LandmarkData): LandmarkModel | null {
  if (!l.model || !l.modelSize || l.x === undefined || l.z === undefined) return null;
  const b = BUILDERS[l.model];
  if (!b) return null;
  const m = b(l.modelSize[0], l.modelSize[1]);
  m.object.name = `landmark_${l.id}`;
  m.object.position.set(l.x, l.y ?? 0, l.z);
  // modelAngle is the long-axis direction atan2(dz, dx) in world XZ.
  m.object.rotation.y = -(l.modelAngle ?? 0);
  m.object.updateMatrixWorld(true);
  return m;
}
