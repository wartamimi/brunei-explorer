import * as THREE from 'three';
import { GameConfig } from '../config/GameConfig';
import { LightingManager } from '../environment/LightingManager';
import type { QualitySettings } from '../performance/QualityManager';
import { TestEnvironment } from '../world/TestEnvironment';

/** Owns the Three.js scene graph, main camera, lighting and the active environment. */
export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly lighting: LightingManager;
  environment: TestEnvironment | null = null;

  constructor(renderer: THREE.WebGLRenderer, aspect: number) {
    this.camera = new THREE.PerspectiveCamera(GameConfig.camera.fov, aspect, GameConfig.camera.near, 2000);
    this.lighting = new LightingManager(this.scene, renderer);
  }

  applyQuality(q: QualitySettings): void {
    this.lighting.applyQuality(q);
    this.camera.far = Math.max(q.drawDistance * 4, 1200);
    this.camera.updateProjectionMatrix();
  }

  async loadTestEnvironment(q: QualitySettings, progress: (p: number, label: string) => void): Promise<TestEnvironment> {
    this.unloadEnvironment();
    const env = new TestEnvironment(q);
    await env.build(progress);
    this.scene.add(env.group);
    this.environment = env;
    return env;
  }

  unloadEnvironment(): void {
    if (!this.environment) return;
    this.scene.remove(this.environment.group);
    this.environment.dispose();
    this.environment = null;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
