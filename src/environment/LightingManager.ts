import * as THREE from 'three';
import type { QualitySettings } from '../performance/QualityManager';
import { noiseRG } from '../world/TextureSynth';
import { SkyDome } from './SkyDome';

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

// Sky palette (sRGB hex). Horizon colours double as the fog colour so distant terrain
// melts into the sky.
const HORIZON_DAY = new THREE.Color(0xc3d9ea);
const HORIZON_GOLD = new THREE.Color(0xf2b585);
const HORIZON_NIGHT = new THREE.Color(0x15223a);
const HORIZON_RAIN = new THREE.Color(0x98a3ab);
const ZENITH_DAY = new THREE.Color(0x2f72c9);
const ZENITH_GOLD = new THREE.Color(0x46679e);
const ZENITH_NIGHT = new THREE.Color(0x030812);
const ZENITH_RAIN = new THREE.Color(0x6b7782);
const MOON = new THREE.Color(0x9db4ff);
const SUNLIGHT = new THREE.Color(0xfff0d8);
const SUNSET_LIGHT = new THREE.Color(0xffa866);
const HEMI_SKY = new THREE.Color(0xcfe3ff);
const HEMI_GROUND = new THREE.Color(0x6b6a4a);
const HEMI_NIGHT = new THREE.Color(0x8a9ccc);

/**
 * Sun, sky, ambient/environment lighting and fog. DayNightManager and WeatherManager drive
 * it through `applyAtmosphere` each frame. The sky is an analytic dome with clouds; it is
 * re-rendered into a PMREM environment map whenever it changes noticeably, so PBR surfaces
 * (water, glass, metal roofs) reflect the current sky on every preset.
 */
export class LightingManager {
  readonly sun = new THREE.DirectionalLight(0xfff1d6, 3.0);
  readonly hemi = new THREE.HemisphereLight(HEMI_SKY, HEMI_GROUND, 0.6);
  private sky: SkyDome | null = null;
  private envScene: THREE.Scene | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envSize = 64;
  private envLast = { elevation: 999, cloud: -1, at: -1e9 };
  private readonly noise: THREE.DataTexture;
  private readonly sunDir = new THREE.Vector3();
  private readonly trueSunDir = new THREE.Vector3(0, 1, 0);
  private readonly shadowExtent = 28;
  readonly fogColor = new THREE.Color(HORIZON_DAY);
  private baseSun = 3;
  private baseHemi = 0.6;
  private baseEnv = 0.9;
  private readonly tmpColor = new THREE.Color();
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
  ) {
    scene.add(this.hemi);
    this.sun.position.set(30, 60, 20);
    scene.add(this.sun);
    scene.add(this.sun.target);
    const n = noiseRG(128);
    this.noise = new THREE.DataTexture(n.data, n.width, n.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.noise.wrapS = this.noise.wrapT = THREE.RepeatWrapping;
    this.noise.magFilter = THREE.LinearFilter;
    this.noise.minFilter = THREE.LinearMipmapLinearFilter;
    this.noise.generateMipmaps = true;
    this.noise.needsUpdate = true;
    this.setSunAngles(58, 135);
  }

  /** elevation/azimuth in degrees (light direction; clamped above the horizon by callers). */
  setSunAngles(elevationDeg: number, azimuthDeg: number): void {
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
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
    // Low preset: no environment map (cheaper shaders); a stronger hemisphere light stands in.
    this.buildSky(q.physicalSky ? 2 : 1, q.physicalSky ? (q.level === 'high' ? 128 : 64) : 0);
    this.renderer.toneMappingExposure = 1.0;
    this.sun.intensity = 3.0;
    this.hemi.intensity = this.envSize > 0 ? 0.6 : 1.05;
    this.captureBase();
    // Default mid-morning sky until a day/night cycle drives it (test sandbox, menus).
    this.applyAtmosphere({ sunElevation: 58, sunAzimuth: 135, daylight: 1, night: 0, golden: 0, cloud: 0.15, rain: 0, fogDensity: q.fogDensity });
  }

  /** Blend sun/moon, sky, ambient and fog for time of day and weather. */
  applyAtmosphere(a: Atmosphere): void {
    const isMoon = a.sunElevation < -2;
    this.setSunAngles(isMoon ? Math.max(25, -a.sunElevation) : Math.max(2, a.sunElevation), isMoon ? a.sunAzimuth - 180 : a.sunAzimuth);
    this.trueSunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - a.sunElevation), THREE.MathUtils.degToRad(a.sunAzimuth));
    const overcast = 1 - a.cloud * 0.72;
    if (isMoon) {
      this.sun.color.copy(MOON);
      this.sun.intensity = this.baseSun * 0.16 * a.night * (1 - a.cloud * 0.6);
    } else {
      this.sun.color.copy(SUNLIGHT).lerp(SUNSET_LIGHT, a.golden * 0.85);
      this.sun.intensity = this.baseSun * a.daylight * overcast;
    }
    // Overcast skies light the scene more evenly: more ambient, less direct sun.
    this.hemi.intensity = this.baseHemi * (0.55 + 0.45 * a.daylight + 0.55 * a.night) * (1 + a.cloud * 0.5);
    this.hemi.color.copy(HEMI_SKY).lerp(HORIZON_GOLD, a.golden * 0.4).lerp(HEMI_NIGHT, a.night);
    this.scene.environmentIntensity = this.baseEnv * (0.25 + 0.75 * a.daylight);

    // Horizon (= fog) and zenith colours.
    const goldMix = a.golden * 0.75 * (1 - a.cloud * 0.8);
    const wet = Math.min(1, a.cloud * 0.85 + a.rain * 0.3) * a.daylight;
    const hz = this.fogColor.copy(HORIZON_DAY).lerp(HORIZON_GOLD, goldMix).lerp(HORIZON_RAIN, wet).lerp(HORIZON_NIGHT, a.night);
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) {
      fog.color.copy(hz);
      fog.density = a.fogDensity;
    }
    if (this.sky) {
      const u = this.sky.uniforms;
      u.uHorizon.value.copy(hz);
      u.uZenith.value.copy(this.tmpColor.copy(ZENITH_DAY).lerp(ZENITH_GOLD, goldMix).lerp(ZENITH_RAIN, wet).lerp(ZENITH_NIGHT, a.night));
      u.uSunDir.value.copy(this.trueSunDir);
      u.uSunColor.value.copy(SUNLIGHT).lerp(SUNSET_LIGHT, a.golden);
      u.uCloud.value = a.cloud;
      u.uDay.value = a.daylight;
    }
    this.maybeUpdateEnv(a);
  }

  /** Current sky zenith colour (horizon colour = `fogColor`). */
  get zenithColor(): THREE.Color {
    return this.sky ? this.sky.uniforms.uZenith.value : this.fogColor;
  }

  /** Diagnostics fallback: stop using the PMREM environment map. */
  disableEnvironment(): void {
    this.pmrem?.dispose();
    this.pmrem = null;
    this.envRT?.dispose();
    this.envRT = null;
    this.scene.environment = null;
    this.baseEnv = 0;
    this.baseHemi = Math.max(this.baseHemi, 1.05);
  }

  /** Diagnostics fallback: hide the sky dome and clear to the horizon colour instead. */
  disableSky(): void {
    if (this.sky) this.sky.mesh.visible = false;
    this.renderer.setClearColor(this.fogColor);
  }

  /** Advance cloud drift. */
  update(dt: number): void {
    this.time += dt;
    if (this.sky) this.sky.uniforms.uTime.value = this.time;
  }

  private maybeUpdateEnv(a: Atmosphere): void {
    if (!this.envScene || !this.pmrem) return;
    const now = performance.now();
    const l = this.envLast;
    const changed = Math.abs(a.sunElevation - l.elevation) > 2.5 || Math.abs(a.cloud - l.cloud) > 0.06;
    if (!changed || now - l.at < 1500) return;
    l.elevation = a.sunElevation;
    l.cloud = a.cloud;
    l.at = now;
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 1000, { size: this.envSize });
    this.scene.environment = this.envRT.texture;
    old?.dispose();
  }

  private buildSky(cloudQuality: 0 | 1 | 2, envSize: number): void {
    this.sky?.dispose();
    this.envRT?.dispose();
    this.envRT = null;
    this.pmrem?.dispose();
    this.pmrem = null;
    this.scene.environment = null;
    this.scene.background = null;

    this.sky = new SkyDome(this.noise, cloudQuality);
    this.scene.add(this.sky.mesh);
    this.envScene = new THREE.Scene();
    const envDome = new THREE.Mesh(this.sky.mesh.geometry, this.sky.material);
    envDome.frustumCulled = false;
    this.envScene.add(envDome);
    this.envSize = envSize;
    if (envSize > 0) this.pmrem = new THREE.PMREMGenerator(this.renderer);
    else this.pmrem = null;
    this.envLast = { elevation: 999, cloud: -1, at: -1e9 };
  }

  private captureBase(): void {
    this.baseSun = this.sun.intensity;
    this.baseHemi = this.hemi.intensity;
    this.baseEnv = this.envSize > 0 ? 0.9 : 0;
  }

  /** Keep the shadow frustum centred on the player so shadows stay sharp near them. */
  follow(target: THREE.Vector3, camera: THREE.Camera): void {
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).addScaledVector(this.sunDir, 80);
    if (this.sky) this.sky.mesh.position.copy(camera.position);
  }

  dispose(): void {
    this.envRT?.dispose();
    this.pmrem?.dispose();
    this.sky?.dispose();
    this.noise.dispose();
  }
}
