import * as THREE from 'three';

/**
 * Procedurally built humanoid used until a licensed/original rigged GLB character is added
 * (see docs/ASSETS.md "Player character" for the replacement procedure).
 * Joints are exposed so CharacterAnimator can pose them.
 */
export interface PlayerRig {
  root: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  forearmL: THREE.Group;
  forearmR: THREE.Group;
  thighL: THREE.Group;
  thighR: THREE.Group;
  shinL: THREE.Group;
  shinR: THREE.Group;
  /** Rest height of the hips joint above the feet. */
  hipHeight: number;
}

export class Player {
  readonly object = new THREE.Group();
  readonly rig: PlayerRig;
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor(castShadow: boolean) {
    this.object.name = 'Player';
    this.rig = this.buildRig();
    this.object.add(this.rig.root);
    this.setShadows(castShadow);
  }

  setShadows(cast: boolean): void {
    this.object.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = cast;
    });
  }

  private mat(color: number, roughness = 0.75, metalness = 0): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    this.materials.push(m);
    return m;
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, y = 0, x = 0, z = 0): THREE.Mesh {
    this.geometries.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    return m;
  }

  private buildRig(): PlayerRig {
    const skin = this.mat(0xc68863, 0.6);
    const shirt = this.mat(0x1f7a8c, 0.8); // teal batik-inspired shirt base
    const trim = this.mat(0xe0b341, 0.5, 0.1); // gold accent
    const pants = this.mat(0x2b2f3a, 0.85);
    const shoes = this.mat(0x1a1a1a, 0.6);
    const hair = this.mat(0x15110e, 0.9);
    const cap = this.mat(0x111111, 0.7); // songkok-style cap

    const root = new THREE.Group();
    const hipHeight = 0.92;
    const hips = new THREE.Group();
    hips.position.y = hipHeight;
    root.add(hips);

    hips.add(this.mesh(new THREE.BoxGeometry(0.34, 0.16, 0.2), pants, 0));

    const spine = new THREE.Group();
    spine.position.y = 0.06;
    hips.add(spine);
    const torso = this.mesh(new THREE.CapsuleGeometry(0.17, 0.32, 4, 10), shirt, 0.3);
    torso.scale.set(1.08, 1, 0.72);
    spine.add(torso);
    spine.add(this.mesh(new THREE.BoxGeometry(0.36, 0.035, 0.2), trim, 0.1));

    const head = new THREE.Group();
    head.position.y = 0.6;
    spine.add(head);
    head.add(this.mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 8), skin, 0.02));
    const skull = this.mesh(new THREE.SphereGeometry(0.115, 16, 12), skin, 0.15);
    skull.scale.set(0.92, 1.08, 1);
    head.add(skull);
    const hairMesh = this.mesh(new THREE.SphereGeometry(0.12, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0.17, 0, -0.01);
    head.add(hairMesh);
    head.add(this.mesh(new THREE.CylinderGeometry(0.105, 0.11, 0.09, 16), cap, 0.27));
    // Nose hint so facing direction is readable.
    head.add(this.mesh(new THREE.BoxGeometry(0.03, 0.04, 0.04), skin, 0.14, 0, 0.11));

    const makeArm = (side: 1 | -1): [THREE.Group, THREE.Group] => {
      const arm = new THREE.Group();
      arm.position.set(0.23 * side, 0.5, 0);
      spine.add(arm);
      arm.add(this.mesh(new THREE.CapsuleGeometry(0.055, 0.2, 3, 8), shirt, -0.14));
      const fore = new THREE.Group();
      fore.position.y = -0.29;
      arm.add(fore);
      fore.add(this.mesh(new THREE.CapsuleGeometry(0.045, 0.2, 3, 8), skin, -0.13));
      fore.add(this.mesh(new THREE.SphereGeometry(0.05, 8, 6), skin, -0.28));
      return [arm, fore];
    };
    const [armL, forearmL] = makeArm(1);
    const [armR, forearmR] = makeArm(-1);

    const makeLeg = (side: 1 | -1): [THREE.Group, THREE.Group] => {
      const thigh = new THREE.Group();
      thigh.position.set(0.1 * side, -0.04, 0);
      hips.add(thigh);
      thigh.add(this.mesh(new THREE.CapsuleGeometry(0.075, 0.3, 3, 8), pants, -0.21));
      const shin = new THREE.Group();
      shin.position.y = -0.43;
      thigh.add(shin);
      shin.add(this.mesh(new THREE.CapsuleGeometry(0.06, 0.3, 3, 8), pants, -0.2));
      shin.add(this.mesh(new THREE.BoxGeometry(0.1, 0.07, 0.22), shoes, -0.42, 0, 0.04));
      return [thigh, shin];
    };
    const [thighL, shinL] = makeLeg(1);
    const [thighR, shinR] = makeLeg(-1);

    return { root, hips, spine, head, armL, armR, forearmL, forearmR, thighL, thighR, shinL, shinR, hipHeight };
  }

  /** Swap in an externally loaded model (e.g. a GLB) while keeping the controller. */
  replaceVisual(model: THREE.Object3D): void {
    this.object.remove(this.rig.root);
    this.object.add(model);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
