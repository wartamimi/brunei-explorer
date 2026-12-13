import * as THREE from 'three';

export type WeatherKind = 'clear' | 'cloudy' | 'rain';
export const WEATHER_KINDS: WeatherKind[] = ['clear', 'cloudy', 'rain'];

export function isWeatherKind(v: unknown): v is WeatherKind {
  return v === 'clear' || v === 'cloudy' || v === 'rain';
}

const TARGETS: Record<WeatherKind, { cloud: number; rain: number }> = {
  clear: { cloud: 0.1, rain: 0 },
  cloudy: { cloud: 0.65, rain: 0 },
  rain: { cloud: 0.95, rain: 1 },
};

/** Tropical weather: probabilities favour afternoon showers, typical for Brunei. */
export function nextWeather(hours: number, r: number): WeatherKind {
  const afternoon = hours >= 13 && hours <= 18;
  const pRain = afternoon ? 0.4 : 0.18;
  const pCloud = 0.3;
  if (r < pRain) return 'rain';
  if (r < pRain + pCloud) return 'cloudy';
  return 'clear';
}

/**
 * Weather state machine (Phase 6) with GPU-animated rain streaks around the camera.
 * Cloud/rain values ease toward the target so transitions are gradual.
 */
export class WeatherManager {
  kind: WeatherKind = 'clear';
  /** When false, the player locked the weather from settings/photo mode. */
  auto = true;
  cloud = 0.1;
  rain = 0;
  private timer = 240;
  private readonly rainMesh: THREE.LineSegments;
  private readonly rainMat: THREE.ShaderMaterial;
  onChange: ((k: WeatherKind) => void) | null = null;

  constructor(scene: THREE.Scene, particles: number) {
    const n = Math.max(100, particles);
    const pos = new Float32Array(n * 2 * 3);
    const seed = new Float32Array(n * 2);
    let s = 99991;
    const rnd = (): number => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const x = (rnd() - 0.5) * 60;
      const y = rnd() * 30;
      const z = (rnd() - 0.5) * 60;
      pos.set([x, y, z, x, y, z], i * 6);
      seed[i * 2] = 0; // head
      seed[i * 2 + 1] = 1; // tail
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('tail', new THREE.BufferAttribute(seed, 1));
    this.rainMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: { time: { value: 0 }, opacity: { value: 0 }, origin: { value: new THREE.Vector3() } },
      vertexShader: `
        attribute float tail;
        uniform float time; uniform vec3 origin;
        void main() {
          vec3 p = position;
          float fall = 22.0;
          p.y = mod(p.y - time * fall, 30.0) - 8.0 + tail * 0.9;
          p.x += tail * 0.12;
          // wrap the 60 m box around the camera
          p.x = mod(p.x - origin.x + 30.0, 60.0) - 30.0 + origin.x;
          p.z = mod(p.z - origin.z + 30.0, 60.0) - 30.0 + origin.z;
          p.y += origin.y;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `uniform float opacity; void main() { gl_FragColor = vec4(0.75, 0.8, 0.88, opacity); }`,
    });
    this.rainMesh = new THREE.LineSegments(g, this.rainMat);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.name = 'Rain';
    this.rainMesh.visible = false;
    scene.add(this.rainMesh);
  }

  set(kind: WeatherKind, immediate = false): void {
    if (kind !== this.kind) {
      this.kind = kind;
      this.onChange?.(kind);
    }
    if (immediate) {
      this.cloud = TARGETS[kind].cloud;
      this.rain = TARGETS[kind].rain;
    }
    this.timer = 180 + Math.random() * 300;
  }

  update(dt: number, hours: number, camera: THREE.Camera, time: number): void {
    if (this.auto) {
      this.timer -= dt;
      if (this.timer <= 0) this.set(nextWeather(hours, Math.random()));
    }
    const t = TARGETS[this.kind];
    const k = Math.min(1, dt * 0.15);
    this.cloud += (t.cloud - this.cloud) * k;
    // rain starts after clouds build up
    const rainTarget = this.cloud > 0.75 ? t.rain : 0;
    this.rain += (rainTarget - this.rain) * k;
    this.rainMat.uniforms['time']!.value = time;
    this.rainMat.uniforms['opacity']!.value = this.rain * 0.45;
    this.rainMat.uniforms['origin']!.value.copy(camera.position);
    this.rainMesh.visible = this.rain > 0.02;
  }

  dispose(): void {
    this.rainMesh.removeFromParent();
    this.rainMesh.geometry.dispose();
    this.rainMat.dispose();
  }
}
