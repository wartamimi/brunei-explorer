/**
 * Graphics quality presets (spec section 5) and device capability detection.
 */
export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
  level: QualityLevel;
  /** Max device pixel ratio used for the render target (independent of screen DPR). */
  maxPixelRatio: number;
  /** Lower bound for dynamic resolution scaling. */
  minRenderScale: number;
  shadows: boolean;
  shadowMapSize: number;
  /** PCF soft shadows vs basic hard shadows. */
  softShadows: boolean;
  antialias: boolean;
  drawDistance: number;
  fogDensity: number;
  vegetationDensity: number; // 0..1 multiplier
  anisotropy: number;
  /** Sky uses the physical scattering shader (more expensive) instead of a gradient. */
  physicalSky: boolean;
  /** Real-world streaming rings (m): full detail, reduced detail, far silhouettes. */
  lod0Radius: number;
  lod1Radius: number;
  lod2Radius: number;
  /** Fog density used in the real Brunei world (large view distances). */
  worldFogDensity: number;
  /** Max simultaneous pedestrians around the player. */
  npcCount: number;
  /** Rain particle count when raining. */
  rainParticles: number;
}

export const QualityPresets: Record<QualityLevel, QualitySettings> = {
  low: {
    level: 'low',
    maxPixelRatio: 1,
    minRenderScale: 0.6,
    shadows: false,
    shadowMapSize: 512,
    softShadows: false,
    antialias: false,
    drawDistance: 140,
    fogDensity: 0.012,
    vegetationDensity: 0.35,
    anisotropy: 1,
    physicalSky: false,
    lod0Radius: 300,
    lod1Radius: 650,
    lod2Radius: 1000,
    worldFogDensity: 0.0036,
    npcCount: 6,
    rainParticles: 1200,
  },
  medium: {
    level: 'medium',
    maxPixelRatio: 1.5,
    minRenderScale: 0.7,
    shadows: true,
    shadowMapSize: 1024,
    softShadows: true,
    antialias: false,
    drawDistance: 260,
    fogDensity: 0.0075,
    vegetationDensity: 0.7,
    anisotropy: 4,
    physicalSky: true,
    lod0Radius: 450,
    lod1Radius: 1000,
    lod2Radius: 1600,
    worldFogDensity: 0.0024,
    npcCount: 12,
    rainParticles: 2500,
  },
  high: {
    level: 'high',
    maxPixelRatio: 2,
    minRenderScale: 0.8,
    shadows: true,
    shadowMapSize: 2048,
    softShadows: true,
    antialias: true,
    drawDistance: 420,
    fogDensity: 0.0045,
    vegetationDensity: 1,
    anisotropy: 8,
    physicalSky: true,
    lod0Radius: 650,
    lod1Radius: 1400,
    lod2Radius: 2400,
    worldFogDensity: 0.0016,
    npcCount: 20,
    rainParticles: 4500,
  },
};

export interface DeviceCapabilities {
  webgl2: boolean;
  maxTextureSize: number;
  renderer: string;
  deviceMemoryGB: number | null;
  hardwareConcurrency: number;
  isMobile: boolean;
  screenPixels: number;
}

/** Pure heuristic so it can be unit tested without a browser. */
export function recommendQuality(c: DeviceCapabilities): QualityLevel {
  if (!c.webgl2) return 'low';
  const r = c.renderer.toLowerCase();
  const softwareGpu = /swiftshader|llvmpipe|software|basic render/.test(r);
  if (softwareGpu) return 'low';
  const lowMem = c.deviceMemoryGB !== null && c.deviceMemoryGB <= 3;
  const fewCores = c.hardwareConcurrency > 0 && c.hardwareConcurrency <= 4;
  // Known entry-level mobile GPU families.
  const weakMobileGpu = /mali-(4|t[678])|adreno \(tm\) (3|4|50|51)\d|powervr ge/.test(r);
  if (c.isMobile && (lowMem || weakMobileGpu || fewCores)) return 'low';
  if (c.isMobile) return 'medium';
  if (c.maxTextureSize >= 16384 && !lowMem) return 'high';
  return 'medium';
}

export function detectCapabilities(gl: WebGL2RenderingContext | WebGLRenderingContext | null): DeviceCapabilities {
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  let renderer = 'unknown';
  let maxTextureSize = 0;
  if (gl) {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
  }
  const isMobile =
    nav.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  return {
    webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
    maxTextureSize,
    renderer,
    deviceMemoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    hardwareConcurrency: navigator.hardwareConcurrency ?? 0,
    isMobile,
    screenPixels: window.screen.width * window.screen.height * (window.devicePixelRatio || 1) ** 2,
  };
}

export function isQualityLevel(v: unknown): v is QualityLevel {
  return v === 'low' || v === 'medium' || v === 'high';
}
