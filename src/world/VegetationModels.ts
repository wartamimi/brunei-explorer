import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createFrondGeometry } from './TestEnvironment';

/** Low-poly vegetation and street furniture shared by all chunks (instanced per chunk). */

function colorize(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function strip(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = g.index ? g : g;
  for (const k of Object.keys(ni.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') ni.deleteAttribute(k);
  return ni;
}

export function createPalmGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.15, 0.25, 8, 6, 1);
  trunk.translate(0, 4, 0);
  parts.push(colorize(strip(trunk), 0x7a6248));
  const fronds = 8;
  const m = new THREE.Matrix4();
  const e = new THREE.Euler();
  for (let k = 0; k < fronds; k++) {
    const f = createFrondGeometry();
    e.set(-0.25 - (k % 3) * 0.15, (k / fronds) * Math.PI * 2, 0, 'YXZ');
    m.makeRotationFromEuler(e).setPosition(0, 8, 0);
    f.applyMatrix4(m);
    parts.push(colorize(f, k % 2 ? 0x3f7f2e : 0x4a8a34));
  }
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

/**
 * Lumpy canopy blob: subdivided icosahedron with deterministic per-vertex displacement
 * (keyed on position so shared corners stay welded) and a light-top / dark-underside
 * colour gradient that fakes self-shadowing inside the crown.
 */
function canopy(radius: number, x: number, y: number, z: number, sy: number, top: number, bottom: number, seed: number, detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const h = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + seed) * 43758.5453;
    const k = 0.82 + (h - Math.floor(h)) * 0.32;
    v.multiplyScalar(k);
    v.y *= sy;
    pos.setXYZ(i, v.x + x, v.y + y, v.z + z);
  }
  const ct = new THREE.Color(top);
  const cb = new THREE.Color(bottom);
  const c = new THREE.Color();
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.clamp((pos.getY(i) - (y - radius * sy)) / (2 * radius * sy), 0, 1);
    c.copy(cb).lerp(ct, t * t);
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  // Spherical normals: soft, rounded shading instead of faceted blobs.
  const nrm = g.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i) - x, (pos.getY(i) - y) / sy, pos.getZ(i) - z).normalize();
    nrm.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** `detail` 0 = 20 faces per canopy blob (low/medium), 1 = 80 (high). */
export function createBroadleafGeometry(detail = 0): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.22, 0.38, 6, 6, 1);
  trunk.translate(0, 3, 0);
  const parts = [
    colorize(strip(trunk), 0x5e4a36),
    canopy(3.4, 0, 7.2, 0, 0.72, 0x4f8a36, 0x1f3d18, 1, detail),
    canopy(2.4, 1.5, 8.7, 0.6, 0.85, 0x5a9440, 0x24451b, 2, detail),
    canopy(2.3, -1.5, 8.2, -0.9, 0.85, 0x4a8233, 0x203f19, 3, detail),
    ...(detail > 0 ? [canopy(1.9, 0.2, 9.6, -1.4, 0.9, 0x5f9a45, 0x2a4c1e, 4, detail)] : []),
  ];
  const nonIndexed = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(nonIndexed, false)!;
  for (const p of new Set([...parts, ...nonIndexed])) p.dispose();
  g.computeBoundingSphere();
  return g;
}

/** Street lamp: post + arm (post material) and the lamp head (emissive material). */
export function createLampGeometries(): { post: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  const post = new THREE.CylinderGeometry(0.08, 0.12, 7, 6, 1);
  post.translate(0, 3.5, 0);
  const arm = new THREE.BoxGeometry(0.08, 0.08, 1.6);
  arm.translate(0, 6.9, 0.75);
  const p = mergeGeometries([strip(post.toNonIndexed()), strip(arm.toNonIndexed())], false)!;
  const head = new THREE.BoxGeometry(0.3, 0.14, 0.6);
  head.translate(0, 6.8, 1.45);
  strip(head);
  post.dispose();
  arm.dispose();
  return { post: p, head };
}
