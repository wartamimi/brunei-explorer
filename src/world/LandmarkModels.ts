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
    white: new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.6, emissive: 0xfff1d8, emissiveIntensity: 0 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd8a93a, metalness: 0.85, roughness: 0.28, emissive: 0xffc860, emissiveIntensity: 0 }),
    marble: new THREE.MeshStandardMaterial({ color: 0xe8e2d6, roughness: 0.45, emissive: 0xfff1d8, emissiveIntensity: 0 }),
    roofGreen: new THREE.MeshStandardMaterial({ color: 0x2f5d50, roughness: 0.55 }),
    roofBlue: new THREE.MeshStandardMaterial({ color: 0x31557a, roughness: 0.5 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x23384a, roughness: 0.15, metalness: 0.3 }),
    stone: new THREE.MeshStandardMaterial({ color: 0xcfc6b4, roughness: 0.85 }),
  };
  return shared;
}

/**
 * Floodlighting: the big mosques and the palace are lit at night. 0 = day, 1 = night.
 */
export function setLandmarkNight(f: number): void {
  const p = palette();
  (p.white as THREE.MeshStandardMaterial).emissiveIntensity = f * 0.32;
  (p.marble as THREE.MeshStandardMaterial).emissiveIntensity = f * 0.28;
  (p.gold as THREE.MeshStandardMaterial).emissiveIntensity = f * 0.55;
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

/** Gold finial on a dome: stem, two balls and a crescent (the usual alem of Brunei mosques). */
function finial(x: number, y: number, z: number, s: number, out: Record<keyof Palette, THREE.BufferGeometry[]>): void {
  out.gold.push(cyl(0.08 * s, 1.2 * s, x, y, z, 6));
  const b1 = new THREE.SphereGeometry(0.28 * s, 10, 6);
  b1.translate(x, y + 0.5 * s, z);
  const b2 = new THREE.SphereGeometry(0.2 * s, 10, 6);
  b2.translate(x, y + 1.0 * s, z);
  const cr = new THREE.TorusGeometry(0.42 * s, 0.07 * s, 5, 14, Math.PI * 1.35);
  cr.rotateZ(-Math.PI * 0.18);
  cr.translate(x, y + 1.65 * s, z);
  out.gold.push(b1, b2, cr);
}

/**
 * Arcade screen: a wall of pointed (ogee-like) arches, `n` bays, extruded `depth` thick.
 * Centred on (x, z), running along local X, rotated by `rot` about Y.
 */
function arcade(len: number, h: number, depth: number, n: number, x: number, y: number, z: number, rot: number): THREE.BufferGeometry {
  const sh = new THREE.Shape();
  sh.moveTo(-len / 2, 0);
  sh.lineTo(len / 2, 0);
  sh.lineTo(len / 2, h);
  sh.lineTo(-len / 2, h);
  sh.closePath();
  const bay = len / n;
  const pier = Math.max(0.5, bay * 0.18);
  const aw = bay - pier;
  const spring = h * 0.62;
  const apex = Math.min(h - 0.5, spring + aw * 0.75);
  for (let i = 0; i < n; i++) {
    const cx = -len / 2 + bay * (i + 0.5);
    const hole = new THREE.Path();
    hole.moveTo(cx - aw / 2, 0.01);
    hole.lineTo(cx + aw / 2, 0.01);
    hole.lineTo(cx + aw / 2, spring);
    hole.quadraticCurveTo(cx + aw / 2, apex - (apex - spring) * 0.35, cx, apex);
    hole.quadraticCurveTo(cx - aw / 2, apex - (apex - spring) * 0.35, cx - aw / 2, spring);
    hole.closePath();
    sh.holes.push(hole);
  }
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, 0, -depth / 2);
  g.rotateY(rot);
  g.translate(x, y, z);
  return g;
}

/** Four arcade screens around a w x d hall (verandah `gap` metres out). */
function arcadeRing(w: number, d: number, h: number, gap: number, y: number, bay: number, out: THREE.BufferGeometry[]): void {
  const W = w + gap * 2;
  const D = d + gap * 2;
  out.push(arcade(W, h, 0.8, Math.max(3, Math.round(W / bay)), 0, y, D / 2, 0));
  out.push(arcade(W, h, 0.8, Math.max(3, Math.round(W / bay)), 0, y, -D / 2, 0));
  out.push(arcade(D, h, 0.8, Math.max(3, Math.round(D / bay)), W / 2, y, 0, Math.PI / 2));
  out.push(arcade(D, h, 0.8, Math.max(3, Math.round(D / bay)), -W / 2, y, 0, Math.PI / 2));
}

/** Minaret: tapering shaft with three balconies, an open lantern and a gold cupola. */
function minaret(height: number, r: number, x: number, z: number, out: Record<keyof Palette, THREE.BufferGeometry[]>): void {
  out.marble.push(cyl(r * 1.35, height * 0.08, x, 0, z, 8, r * 1.2)); // octagonal base
  out.white.push(cyl(r * 1.05, height * 0.66, x, height * 0.08, z, 16, r * 0.82));
  for (const t of [0.34, 0.54, 0.74]) {
    const y = height * t;
    out.marble.push(cyl(r * 1.5, 0.45, x, y, z, 16, r * 1.62)); // balcony slab
    out.marble.push(cyl(r * 1.5, 0.9, x, y + 0.45, z, 16)); // parapet
    out.gold.push(cyl(r * 1.02, 0.35, x, y - 0.35, z, 16)); // band
  }
  // lantern: ring of slender columns under the cupola
  const ly = height * 0.74 + 1.35;
  const lh = height * 0.08;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    out.white.push(cyl(0.16 * r, lh, x + Math.cos(a) * r * 0.62, ly, z + Math.sin(a) * r * 0.62, 6));
  }
  out.marble.push(cyl(r * 0.85, 0.5, x, ly + lh, z, 16));
  out.gold.push(dome(r * 0.85, height * 0.12, x, ly + lh + 0.5, z));
  finial(x, ly + lh + 0.5 + height * 0.12, z, r * 0.55, out);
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
  // arched verandah all round the prayer hall
  arcadeRing(hallL, hallW, hallH - 1.5, 2.4, 1.2, 4.2, P.marble);
  P.marble.push(box(hallL + 6.4, 0.7, hallW + 6.4, 0, hallH - 0.3, 0));
  // windows: tall pointed openings on the hall walls (dark glass behind the arcade)
  P.glass.push(box(hallL * 0.9, hallH * 0.5, hallW + 0.1, 0, 3.2, 0));
  const roofY = 2 + hallH;
  // parapet with small pinnacles
  for (let i = 0; i <= 10; i++) {
    for (const s of [-1, 1]) {
      P.white.push(cyl(0.25, 1.4, -hallL / 2 + (i * hallL) / 10, roofY, s * (hallW / 2 + 0.3), 6, 0.05));
    }
  }
  const dr = Math.min(hallW * 0.3, 11);
  P.white.push(cyl(dr * 0.95, 1.2, 0, roofY, 0, 32, dr * 0.92));
  P.white.push(cyl(dr * 0.92, 4.4, 0, roofY + 1.2, 0, 32));
  // drum windows
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    P.glass.push(box(1.1, 2.4, 0.3, Math.cos(a) * dr * 0.93, roofY + 2.2, Math.sin(a) * dr * 0.93));
  }
  P.gold.push(dome(dr, dr * 1.9, 0, roofY + 5.6, 0));
  finial(0, roofY + 5.6 + dr * 1.9, 0, 2.2, P);
  // small corner domes on open kiosks
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const kx = (sx * hallL) / 2.3;
    const kz = (sz * hallW) / 2.3;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      P.white.push(cyl(0.14, 2.5, kx + Math.cos(a) * 1.3, roofY, kz + Math.sin(a) * 1.3, 6));
    }
    P.marble.push(cyl(1.7, 0.35, kx, roofY + 2.5, kz, 12));
    P.gold.push(dome(1.7, 3.6, kx, roofY + 2.85, kz));
    finial(kx, roofY + 2.85 + 3.6, kz, 0.6, P);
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
  arcadeRing(hallL, hallW, hallH - 2, 3, 1.5, 4.5, P.marble);
  P.marble.push(box(hallL + 7.5, 0.8, hallW + 7.5, 0, hallH - 0.5, 0));
  P.glass.push(box(hallL * 0.92, hallH * 0.45, hallW + 0.1, 0, 3.5, 0));
  P.white.push(cyl(12.4, 1.2, 0, roofY, 0, 32, 12));
  P.white.push(cyl(12, 5, 0, roofY + 1.2, 0, 32));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    P.glass.push(box(1.2, 2.6, 0.3, Math.cos(a) * 12.05, roofY + 2.3, Math.sin(a) * 12.05));
  }
  P.gold.push(dome(13, 22, 0, roofY + 6.2, 0));
  finial(0, roofY + 28.2, 0, 2.6, P);
  // The mosque is known for its 29 golden domes: the main dome, an inner ring of 8 and
  // smaller domes along the verandah (layout approximated).
  const placeDome = (x: number, z: number, r: number, y: number): void => {
    P.white.push(cyl(r * 0.95, r, x, y, z, 12));
    P.gold.push(dome(r, r * 2, x, y + r, z));
    finial(x, y + r * 3, z, r * 0.3, P);
  };
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    placeDome(Math.cos(a) * hallL * 0.36, Math.sin(a) * hallW * 0.34, 2.8, roofY);
  }
  const vy = hallH + 0.3;
  const vx = hallL / 2 + 3;
  const vz = hallW / 2 + 3;
  const outer: [number, number][] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) outer.push([sx * vx, sz * vz]);
  for (let i = 1; i <= 3; i++) for (const s of [-1, 1]) outer.push([-vx + (2 * vx * i) / 4, s * vz]);
  for (let i = 1; i <= 2; i++) for (const s of [-1, 1]) outer.push([s * vx, -vz + (2 * vz * i) / 3]);
  outer.push([0, vz + 4], [0, -vz - 4]);
  for (const [x, z] of outer.slice(0, 20)) placeDome(x, z, 1.7, vy);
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
  arcadeRing(coreL, coreW, 12, 2.5, 1.5, 5, P.marble);
  P.white.push(cyl(9, 5, -coreL * 0.25, 28.5, 0, 24));
  P.gold.push(dome(10, 16, -coreL * 0.25, 33.5, 0));
  finial(-coreL * 0.25, 49.5, 0, 2, P);
  P.white.push(cyl(5, 3, coreL * 0.3, 28.5, 0, 16));
  P.gold.push(dome(5.5, 9, coreL * 0.3, 31.5, 0));
  finial(coreL * 0.3, 40.5, 0, 1.2, P);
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
  arcadeRing(hl, hw, 10, 2.2, 1.2, 4.5, P.marble);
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
