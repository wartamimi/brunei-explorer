import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { QualitySettings } from '../performance/QualityManager';

export interface Atmosphere {
  sunElevation: number;
  sunAzimuth: number;
  daylight: number;
  night: number;
  golden: number;
  cloud: number;
  rain: number;
  fogDensity: number;
}

const FOG_DAY = new THREE.Color(0xb9d3e6);
const FOG_GOLD = new THREE.Color(0xe6b48c);
const FOG_NIGHT = new THREE.Color(0x1a2a40);
const FOG_RAIN = new THREE.Color(0x8d99a2);
const SKY_TOP_DAY = new THREE.Color(0x3d8bd9);
const SKY_TOP_NIGHT = new THREE.Color(0x050b18);
const SKY_TOP_RAIN = new THREE.Color(0x6f7c86);
const MOON = new THREE.Color(0x9db4ff);
const SUNLIGHT = new THREE.Color(0xfff1d6);
const SUNSET_LIGHT = new THREE.Color(0xffb27a);

/**
 * Sun, sky, ambient/environment lighting and fog. DayNightManager and WeatherManager drive
 * it through `applyAtmosphere` each frame.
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
  private baseSun = 3;
  private baseHemi = 1;
  private baseEnv = 0.35;
  private physical = false;
  private readonly tmpColor = new THREE.Color();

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
    this.captureBase();
  }

  /** Blend sun/moon, sky, ambient and fog for time of day and weather. */
  applyAtmosphere(a: Atmosphere): void {
    const isMoon = a.sunElevation < -2;
    this.setSunAngles(isMoon ? Math.max(25, -a.sunElevation) : Math.max(2, a.sunElevation), isMoon ? a.sunAzimuth - 180 : a.sunAzimuth);
    if (this.sky) {
      // Physical sky uses the true sun position (dark below the horizon).
      const phi = THREE.MathUtils.degToRad(90 - a.sunElevation);
      const theta = THREE.MathUtils.degToRad(a.sunAzimuth);
      const u = this.sky.material.uniforms;
      u['sunPosition']!.value.setFromSphericalCoords(1, phi, theta);
      u['turbidity']!.value = 6 + a.cloud * 12;
      u['rayleigh']!.value = 1.6 + a.cloud * 1.4;
      u['mieCoefficient']!.value = 0.004 + a.cloud * 0.02;
    }
    const overcast = 1 - a.cloud * 0.7;
    if (isMoon) {
      this.sun.color.copy(MOON);
      this.sun.intensity = this.baseSun * 0.16 * a.night * (1 - a.cloud * 0.6);
    } else {
      this.sun.color.copy(SUNLIGHT).lerp(SUNSET_LIGHT, a.golden * 0.8);
      this.sun.intensity = this.baseSun * a.daylight * overcast;
    }
    this.hemi.intensity = this.baseHemi * (0.3 + 0.7 * a.daylight) * (1 - a.cloud * 0.2);
    this.scene.environmentIntensity = this.baseEnv * (0.15 + 0.85 * a.daylight);
    // Fog / horizon colour.
    const c = this.fogColor.copy(FOG_DAY).lerp(FOG_GOLD, a.golden * 0.7 * (1 - a.cloud));
    c.lerp(FOG_RAIN, Math.min(1, a.cloud * 0.8 + a.rain * 0.3) * a.daylight);
    c.lerp(FOG_NIGHT, a.night);
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) {
      fog.color.copy(c);
      fog.density = a.fogDensity;
    }
    if (this.gradientSky) {
      const u = (this.gradientSky.material as THREE.ShaderMaterial).uniforms;
      const top = this.tmpColor.copy(SKY_TOP_DAY).lerp(SKY_TOP_RAIN, a.cloud * 0.8).lerp(SKY_TOP_NIGHT, a.night);
      u['top']!.value.copy(top);
      u['bottom']!.value.copy(c);
    }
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
      this.physical = true;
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
      this.physical = false;
    }
  }

  private captureBase(): void {
    this.baseSun = this.sun.intensity;
    this.baseHemi = this.hemi.intensity;
    this.baseEnv = this.physical ? 0.35 : 0;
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
