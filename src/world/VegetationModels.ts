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

export function createBroadleafGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.22, 0.38, 6, 6, 1);
  trunk.translate(0, 3, 0);
  const c1 = new THREE.IcosahedronGeometry(3.4, 0);
  c1.scale(1.2, 0.75, 1.2);
  c1.translate(0, 7.2, 0);
  const c2 = new THREE.IcosahedronGeometry(2.4, 0);
  c2.translate(1.4, 8.6, 0.6);
  const c3 = new THREE.IcosahedronGeometry(2.2, 0);
  c3.translate(-1.5, 8.1, -0.8);
  const parts = [colorize(strip(trunk), 0x5e4a36), colorize(strip(c1), 0x2f5e26), colorize(strip(c2), 0x3a6c2c), colorize(strip(c3), 0x335f27)];
  const nonIndexed = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(nonIndexed, false)!;
  for (const p of [...parts, ...nonIndexed]) p.dispose();
  g.computeVertexNormals();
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
