import * as THREE from 'three';
import { GameConfig } from '../config/GameConfig';
import { LightingManager } from '../environment/LightingManager';
import type { QualitySettings } from '../performance/QualityManager';
import { TestEnvironment } from '../world/TestEnvironment';
import { WorldManager } from '../world/WorldManager';

/** Owns the Three.js scene graph, main camera, lighting and the active environment. */
export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly lighting: LightingManager;
  environment: TestEnvironment | null = null;
  world: WorldManager | null = null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    aspect: number,
  ) {
    this.camera = new THREE.PerspectiveCamera(GameConfig.camera.fov, aspect, GameConfig.camera.near, 2000);
    this.lighting = new LightingManager(this.scene, renderer);
  }

  applyQuality(q: QualitySettings): void {
    this.lighting.applyQuality(q);
    this.camera.far = this.world ? q.lod2Radius + 800 : Math.max(q.drawDistance * 4, 1200);
    this.camera.updateProjectionMatrix();
    this.world?.setQuality(q);
  }

  async loadTestEnvironment(q: QualitySettings, progress: (p: number, label: string) => void): Promise<TestEnvironment> {
    this.unloadEnvironment();
    this.unloadWorld();
    const env = new TestEnvironment(q);
    await env.build(progress);
    this.scene.add(env.group);
    this.environment = env;
    this.applyQuality(q);
    return env;
  }

  /** Real Brunei world; kept loaded between sessions (only streamed chunks change). */
  async loadWorld(q: QualitySettings, progress: (p: number, label: string) => void): Promise<WorldManager> {
    this.unloadEnvironment();
    if (this.world) return this.world;
    const w = new WorldManager(q);
    await w.load(progress);
    w.setRenderer(this.renderer);
    this.scene.add(w.group);
    this.world = w;
    this.applyQuality(q);
    return w;
  }

  unloadEnvironment(): void {
    if (!this.environment) return;
    this.scene.remove(this.environment.group);
    this.environment.dispose();
    this.environment = null;
  }

  unloadWorld(): void {
    if (!this.world) return;
    this.scene.remove(this.world.group);
    this.world.dispose();
    this.world = null;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
