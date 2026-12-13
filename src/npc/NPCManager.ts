import * as THREE from 'three';
import { mulberry32 } from '../world/Random';
import type { WalkPath } from '../world/WorldManager';

/**
 * Ambient pedestrians (Phase 6). Pooled, fully instanced (4 draw calls for all NPCs):
 * they walk along footways, small roads and Kampong Ayer boardwalks near the player,
 * pause, turn back at path ends and despawn when far away. They are simple
 * placeholders for future rigged characters, not a crowd simulation.
 */
interface NPC {
  active: boolean;
  path: WalkPath | null;
  key: string;
  seg: number;
  t: number;
  dir: 1 | -1;
  speed: number;
  pause: number;
  phase: number;
  x: number;
  y: number;
  z: number;
  facing: number;
  greeting: string;
}

const SHIRTS = [0x1f7a8c, 0xc0392b, 0xf2f0e6, 0x2c3e50, 0xe0b341, 0x6c3483, 0x27ae60, 0xd35400, 0x34495e, 0xa04060];
const SKINS = [0xc68863, 0xa86f4c, 0xe0ac84, 0x8d5a3b, 0xd29b76];
const PANTS = [0x2b2b33, 0x3b4a5a, 0x5a4a3a, 0x1c2833, 0x6b6b6b];
const LINES = [
  'Selamat datang ke Brunei Darussalam!',
  'Cuaca panas hari ini, jangan lupa minum air.',
  'Sudah cuba nasi katok?',
  'Hati-hati melintas jalan.',
  'Kalau hujan, cari tempat berteduh dulu.',
  'Jalan-jalan saja kah?',
];

function greetingFor(hours: number): string {
  if (hours >= 5 && hours < 12) return 'Selamat pagi!';
  if (hours >= 12 && hours < 14) return 'Selamat tengah hari!';
  if (hours >= 14 && hours < 19) return 'Selamat petang!';
  return 'Selamat malam!';
}

export class NPCManager {
  readonly group = new THREE.Group();
  private readonly npcs: NPC[] = [];
  private readonly shirt: THREE.InstancedMesh;
  private readonly head: THREE.InstancedMesh;
  private readonly legL: THREE.InstancedMesh;
  private readonly legR: THREE.InstancedMesh;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly rnd = mulberry32(4242);
  private spawnTimer = 0;
  private pathKeys: string[] = [];
  private pathsVersion = -1;
  target: number;

  constructor(max: number, castShadow: boolean) {
    this.group.name = 'NPCs';
    this.target = max;
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    this.disposables.push(mat);
    const torso = new THREE.BoxGeometry(0.42, 0.62, 0.24);
    torso.translate(0, 1.18, 0);
    const arms = new THREE.BoxGeometry(0.6, 0.55, 0.14);
    arms.translate(0, 1.2, 0);
    const shirtGeo = mergeSimple([torso, arms]);
    const headGeo = new THREE.SphereGeometry(0.13, 10, 8);
    headGeo.translate(0, 1.64, 0);
    const legGeo = new THREE.BoxGeometry(0.15, 0.86, 0.16);
    legGeo.translate(0, -0.43, 0);
    this.disposables.push(shirtGeo, headGeo, legGeo, torso, arms);
    const mk = (g: THREE.BufferGeometry, name: string): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(g, mat, max);
      m.name = name;
      m.castShadow = castShadow;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
      return m;
    };
    this.shirt = mk(shirtGeo, 'npcShirt');
    this.head = mk(headGeo, 'npcHead');
    this.legL = mk(legGeo, 'npcLegL');
    this.legR = mk(legGeo, 'npcLegR');
    const c = new THREE.Color();
    for (let i = 0; i < max; i++) {
      this.npcs.push({ active: false, path: null, key: '', seg: 0, t: 0, dir: 1, speed: 1.2, pause: 0, phase: 0, x: 0, y: 0, z: 0, facing: 0, greeting: '' });
      this.shirt.setColorAt(i, c.setHex(SHIRTS[i % SHIRTS.length]!));
      this.head.setColorAt(i, c.setHex(SKINS[i % SKINS.length]!));
      this.legL.setColorAt(i, c.setHex(PANTS[i % PANTS.length]!));
      this.legR.setColorAt(i, c.setHex(PANTS[i % PANTS.length]!));
    }
    this.writeInstances();
  }

  get activeCount(): number {
    return this.npcs.filter((n) => n.active).length;
  }

  /** Nearest active NPC within `radius` of the point, for interaction. */
  nearest(x: number, z: number, radius: number): { index: number; distance: number } | null {
    let best: { index: number; distance: number } | null = null;
    this.npcs.forEach((n, i) => {
      if (!n.active) return;
      const d = Math.hypot(n.x - x, n.z - z);
      if (d <= radius && (!best || d < best.distance)) best = { index: i, distance: d };
    });
    return best;
  }

  /** Make the NPC stop, face the player and return what it says. */
  talk(index: number, px: number, pz: number, hours: number): string {
    const n = this.npcs[index];
    if (!n) return '';
    n.pause = 4;
    n.facing = Math.atan2(px - n.x, pz - n.z);
    if (!n.greeting) n.greeting = LINES[Math.floor(this.rnd() * LINES.length)]!;
    return `${greetingFor(hours)} ${n.greeting}`;
  }

  update(dt: number, px: number, pz: number, paths: Map<string, WalkPath>, pathsVersion: number): void {
    if (pathsVersion !== this.pathsVersion) {
      this.pathsVersion = pathsVersion;
      this.pathKeys = [...paths.keys()];
    }
    // Despawn
    let active = 0;
    for (const n of this.npcs) {
      if (!n.active) continue;
      if (!paths.has(n.key) || Math.hypot(n.x - px, n.z - pz) > 170) n.active = false;
      else active++;
    }
    // Spawn a few per second
    this.spawnTimer -= dt;
    if (active < this.target && this.spawnTimer <= 0 && this.pathKeys.length > 0) {
      this.spawnTimer = 0.25;
      this.trySpawn(px, pz, paths);
    }
    // Move
    for (const n of this.npcs) if (n.active) this.step(n, dt, px, pz);
    this.writeInstances();
  }

  private trySpawn(px: number, pz: number, paths: Map<string, WalkPath>): void {
    const slot = this.npcs.find((n) => !n.active);
    if (!slot) return;
    for (let attempt = 0; attempt < 12; attempt++) {
      const key = this.pathKeys[Math.floor(this.rnd() * this.pathKeys.length)]!;
      const path = paths.get(key);
      if (!path) continue;
      const nseg = path.points.length / 3 - 1;
      const seg = Math.floor(this.rnd() * nseg);
      const x = path.points[seg * 3]!;
      const z = path.points[seg * 3 + 2]!;
      const d = Math.hypot(x - px, z - pz);
      if (d < 18 || d > 120) continue;
      Object.assign(slot, {
        active: true,
        path,
        key,
        seg,
        t: this.rnd(),
        dir: this.rnd() < 0.5 ? 1 : -1,
        speed: 1.05 + this.rnd() * 0.5,
        pause: 0,
        phase: this.rnd() * 10,
        greeting: '',
      });
      this.place(slot);
      return;
    }
  }

  private place(n: NPC): void {
    const p = n.path!.points;
    const i = n.seg * 3;
    const ax = p[i]!;
    const ay = p[i + 1]!;
    const az = p[i + 2]!;
    const bx = p[i + 3]!;
    const by = p[i + 4]!;
    const bz = p[i + 5]!;
    // Walk on the right-hand side of the path centreline.
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const side = 0.9 * n.dir;
    n.x = ax + dx * n.t + (dz / len) * side;
    n.z = az + dz * n.t - (dx / len) * side;
    n.y = ay + (by - ay) * n.t - 0.1;
  }

  private step(n: NPC, dt: number, px: number, pz: number): void {
    n.phase += dt;
    if (n.pause > 0) {
      n.pause -= dt;
      return;
    }
    // Give way to the player.
    if (Math.hypot(n.x - px, n.z - pz) < 1.3) {
      n.pause = 1.2;
      return;
    }
    const p = n.path!.points;
    const nseg = p.length / 3 - 1;
    const i = n.seg * 3;
    const segLen = Math.hypot(p[i + 3]! - p[i]!, p[i + 5]! - p[i + 2]!) || 0.01;
    n.t += (n.dir * n.speed * dt) / segLen;
    if (n.t > 1) {
      if (n.seg + 1 < nseg) {
        n.seg++;
        n.t -= 1;
      } else {
        n.t = 1;
        n.dir = -1;
        n.pause = 1 + this.rnd() * 3;
      }
    } else if (n.t < 0) {
      if (n.seg > 0) {
        n.seg--;
        n.t += 1;
      } else {
        n.t = 0;
        n.dir = 1;
        n.pause = 1 + this.rnd() * 3;
      }
    }
    if (this.rnd() < dt * 0.02) n.pause = 2 + this.rnd() * 4; // occasional stop
    const j = n.seg * 3;
    n.facing = Math.atan2((p[j + 3]! - p[j]!) * n.dir, (p[j + 5]! - p[j + 2]!) * n.dir);
    this.place(n);
  }

  private readonly m = new THREE.Matrix4();
  private readonly leg = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly pos = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);

  private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  private writeInstances(): void {
    this.npcs.forEach((n, i) => {
      if (!n.active) {
        for (const mesh of [this.shirt, this.head, this.legL, this.legR]) mesh.setMatrixAt(i, this.hidden);
        return;
      }
      this.q.setFromAxisAngle(this.up, n.facing);
      const walking = n.pause <= 0;
      const bob = walking ? Math.abs(Math.sin(n.phase * n.speed * 5)) * 0.04 : 0;
      this.pos.set(n.x, n.y + bob, n.z);
      this.m.compose(this.pos, this.q, this.one);
      this.shirt.setMatrixAt(i, this.m);
      this.head.setMatrixAt(i, this.m);
      const swing = walking ? Math.sin(n.phase * n.speed * 5) * 0.5 : 0;
      for (const [mesh, s, off] of [
        [this.legL, swing, -0.1],
        [this.legR, -swing, 0.1],
      ] as const) {
        this.leg.makeRotationX(s).setPosition(off, 0.88, 0);
        mesh.setMatrixAt(i, this.leg.premultiply(this.m));
      }
    });
    for (const mesh of [this.shirt, this.head, this.legL, this.legR]) {
      mesh.count = this.npcs.length;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const mesh of [this.shirt, this.head, this.legL, this.legR]) mesh.dispose();
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}

function mergeSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = geos.map((g) => g.toNonIndexed());
  let n = 0;
  for (const p of parts) n += p.getAttribute('position').count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.getAttribute('position').array as Float32Array, o * 3);
    nor.set(p.getAttribute('normal').array as Float32Array, o * 3);
    o += p.getAttribute('position').count;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}
