import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { QualitySettings } from '../performance/QualityManager';

/**
 * Sun, sky, ambient/environment lighting and fog. Milestone 1 uses a fixed tropical
 * late-morning sun; DayNightManager/WeatherManager will drive `setSunAngles` later.
 */
export class LightingManager {
  readonly sun = new THREE.DirectionalLight(0xfff1d6, 3.0);
  readonly hemi = new THREE.HemisphereLight(0xbfdcff, 0x5a6b3a, 0.9);
  private sky: Sky | null = null;
  private gradientSky: THREE.Mesh | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private readonly sunDir = new THREE.Vector3();
  private readonly shadowExtent = 28;
  readonly fogColor = new THREE.Color(0xb9d3e6);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
  ) {
    scene.add(this.hemi);
    this.sun.position.set(30, 60, 20);
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.setSunAngles(58, 135);
  }

  /** elevation/azimuth in degrees. */
  setSunAngles(elevationDeg: number, azimuthDeg: number): void {
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    if (this.sky) this.sky.material.uniforms['sunPosition']!.value.copy(this.sunDir);
  }

  applyQuality(q: QualitySettings): void {
    const s = this.sun;
    s.castShadow = q.shadows;
    if (q.shadows) {
      s.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      const cam = s.shadow.camera;
      const e = this.shadowExtent;
      cam.left = -e;
      cam.right = e;
      cam.top = e;
      cam.bottom = -e;
      cam.near = 1;
      cam.far = 160;
      cam.updateProjectionMatrix();
      s.shadow.bias = -0.0004;
      s.shadow.normalBias = 0.03;
      s.shadow.radius = 3;
      s.shadow.map?.dispose();
      s.shadow.map = null;
    }

    this.scene.fog = new THREE.FogExp2(this.fogColor.getHex(), q.fogDensity);
    this.buildSky(q.physicalSky);
  }

  private buildSky(physical: boolean): void {
    if (this.sky) {
      this.scene.remove(this.sky);
      this.sky.geometry.dispose();
      this.sky.material.dispose();
      this.sky = null;
    }
    if (this.gradientSky) {
      this.scene.remove(this.gradientSky);
      this.gradientSky.geometry.dispose();
      (this.gradientSky.material as THREE.Material).dispose();
      this.gradientSky = null;
    }
    this.envRT?.dispose();
    this.envRT = null;
    this.scene.environment = null;

    if (physical) {
      const sky = new Sky();
      sky.scale.setScalar(4000);
      const u = sky.material.uniforms;
      u['turbidity']!.value = 6;
      u['rayleigh']!.value = 1.6;
      u['mieCoefficient']!.value = 0.004;
      u['mieDirectionalG']!.value = 0.85;
      u['sunPosition']!.value.copy(this.sunDir);
      // Sky must not be fogged or it washes out.
      sky.material.fog = false;
      this.sky = sky;
      this.scene.add(sky);

      // Image-based lighting from the sky for PBR materials.
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new THREE.Scene();
      const envSky = new Sky();
      envSky.scale.setScalar(1000);
      for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG', 'sunPosition']) {
        envSky.material.uniforms[k]!.value = u[k]!.value;
      }
      envScene.add(envSky);
      this.envRT = pmrem.fromScene(envScene, 0, 0.1, 2000);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = 0.35;
      envSky.geometry.dispose();
      envSky.material.dispose();
      pmrem.dispose();
      this.hemi.intensity = 0.35;
      // The scattering sky is HDR; lower exposure so ACES doesn't wash the scene out.
      this.renderer.toneMappingExposure = 0.5;
      this.sun.intensity = 4.2;
    } else {
      // Cheap vertical gradient sky for low-end devices.
      const geo = new THREE.SphereGeometry(500, 24, 12);
      const mat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { top: { value: new THREE.Color(0x3d8bd9) }, bottom: { value: this.fogColor.clone() } },
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
        fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float t = clamp(vP.y*1.6, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, t), 1.0); }',
      });
      this.gradientSky = new THREE.Mesh(geo, mat);
      this.gradientSky.frustumCulled = false;
      this.scene.add(this.gradientSky);
      this.scene.background = null;
      this.hemi.intensity = 1.1;
      this.renderer.toneMappingExposure = 1.0;
      this.sun.intensity = 3.0;
    }
  }

  /** Keep the shadow frustum centred on the player so shadows stay sharp near them. */
  follow(target: THREE.Vector3, camera: THREE.Camera): void {
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).addScaledVector(this.sunDir, 80);
    if (this.sky) this.sky.position.copy(camera.position);
    if (this.gradientSky) this.gradientSky.position.copy(camera.position);
  }

  dispose(): void {
    this.envRT?.dispose();
    this.sky?.geometry.dispose();
    this.sky?.material.dispose();
    this.gradientSky?.geometry.dispose();
  }
}
