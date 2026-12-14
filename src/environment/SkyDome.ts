import * as THREE from 'three';

/**
 * Analytic sky: zenith/horizon gradient, sun disc and glow, and two-layer procedural clouds
 * driven by weather. Cheap enough for low-end GPUs; the same material is rendered into a
 * PMREM environment map so water, glass and metal reflect the current sky.
 */
export interface SkyUniforms {
  uSunDir: { value: THREE.Vector3 };
  uZenith: { value: THREE.Color };
  uHorizon: { value: THREE.Color };
  uSunColor: { value: THREE.Color };
  uCloud: { value: number };
  uDay: { value: number };
  uTime: { value: number };
  uNoise: { value: THREE.Texture | null };
}

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform float uCloud;
uniform float uDay;
uniform float uTime;
uniform sampler2D uNoise;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 sky = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.5));
  if (h < 0.0) sky = mix(uHorizon, uHorizon * 0.55, clamp(-h * 3.0, 0.0, 1.0));
  float sd = max(dot(d, uSunDir), 0.0);
  float clear = 1.0 - uCloud * 0.75;
  sky += uSunColor * (pow(sd, 5.0) * 0.18 + pow(sd, 48.0) * 0.5) * clear * uDay;
  sky += uSunColor * smoothstep(0.99955, 0.99975, sd) * 6.0 * (1.0 - uCloud * 0.9) * step(-0.02, uSunDir.y);
#ifdef CLOUDS
  if (h > 0.0) {
    vec2 cuv = d.xz / (h + 0.12) * 0.22;
    vec2 wind = uTime * vec2(0.0025, 0.0012);
    float n = texture2D(uNoise, cuv + wind).r * 0.65;
#if CLOUDS > 1
    n += texture2D(uNoise, cuv * 2.7 + wind * 1.7 + 0.31).g * 0.35;
#else
    n += 0.35 * 0.5;
#endif
    float cover = mix(0.6, 0.26, uCloud);
    float c = smoothstep(cover, cover + 0.2, n) * smoothstep(0.0, 0.22, h);
    float thick = clamp((n - cover) * 3.0, 0.0, 1.0);
    vec3 lit = mix(vec3(1.0), uSunColor, 0.3) * (0.9 + 0.5 * pow(sd, 4.0));
    vec3 cloud = mix(lit, uHorizon * 0.75 + vec3(0.03), thick * 0.55 + uCloud * 0.4);
    cloud *= mix(0.06, 1.0, uDay);
    sky = mix(sky, cloud, c * 0.96);
  }
#endif
  gl_FragColor = vec4(sky, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  readonly uniforms: SkyUniforms;

  constructor(noise: THREE.Texture, cloudQuality: 0 | 1 | 2) {
    this.uniforms = {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uZenith: { value: new THREE.Color(0x2a6fd0) },
      uHorizon: { value: new THREE.Color(0xb9d3e6) },
      uSunColor: { value: new THREE.Color(0xfff1d6) },
      uCloud: { value: 0.2 },
      uDay: { value: 1 },
      uTime: { value: 0 },
      uNoise: { value: noise },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms as unknown as Record<string, THREE.IUniform>,
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      defines: cloudQuality > 0 ? { CLOUDS: cloudQuality } : {},
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.name = 'SkyDome';
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
