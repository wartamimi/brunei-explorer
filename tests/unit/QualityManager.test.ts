import { describe, expect, it } from 'vitest';
import { PerformanceMonitor } from '../../src/performance/PerformanceMonitor';
import { QualityPresets, recommendQuality, type DeviceCapabilities } from '../../src/performance/QualityManager';

const base: DeviceCapabilities = {
  webgl2: true,
  maxTextureSize: 16384,
  renderer: 'Adreno (TM) 740',
  deviceMemoryGB: 8,
  hardwareConcurrency: 8,
  isMobile: true,
  screenPixels: 2400 * 1080,
};

describe('quality presets', () => {
  it('increase in cost from low to high', () => {
    const { low, medium, high } = QualityPresets;
    expect(low.shadows).toBe(false);
    expect(medium.shadowMapSize).toBeLessThan(high.shadowMapSize);
    expect(low.drawDistance).toBeLessThan(medium.drawDistance);
    expect(medium.drawDistance).toBeLessThan(high.drawDistance);
    expect(low.vegetationDensity).toBeLessThan(high.vegetationDensity);
    expect(low.maxPixelRatio).toBeLessThanOrEqual(medium.maxPixelRatio);
  });
});

describe('recommendQuality', () => {
  it('no WebGL2 -> low', () => expect(recommendQuality({ ...base, webgl2: false })).toBe('low'));
  it('software renderer -> low', () => expect(recommendQuality({ ...base, renderer: 'SwiftShader Device' })).toBe('low'));
  it('low-RAM phone -> low', () => expect(recommendQuality({ ...base, deviceMemoryGB: 2 })).toBe('low'));
  it('old Mali phone -> low', () => expect(recommendQuality({ ...base, renderer: 'Mali-T830' })).toBe('low'));
  it('capable phone -> medium', () => expect(recommendQuality(base)).toBe('medium'));
  it('desktop with big textures -> high', () =>
    expect(recommendQuality({ ...base, isMobile: false, renderer: 'NVIDIA GeForce RTX 4070' })).toBe('high'));
});

describe('PerformanceMonitor dynamic resolution', () => {
  it('reduces render scale when FPS is low, never below minimum', () => {
    const p = new PerformanceMonitor(45, 28, 0.6);
    for (let i = 0; i < 600; i++) p.record(1 / 20);
    expect(p.renderScale).toBeCloseTo(0.6);
    expect(p.fps).toBeCloseTo(20, 0);
  });
  it('restores render scale when FPS recovers', () => {
    const p = new PerformanceMonitor(45, 28, 0.6);
    for (let i = 0; i < 300; i++) p.record(1 / 20);
    for (let i = 0; i < 1200; i++) p.record(1 / 60);
    expect(p.renderScale).toBe(1);
  });
  it('ignores huge frame spikes (tab switches)', () => {
    const p = new PerformanceMonitor(45, 28, 0.6);
    expect(p.record(2)).toBe(false);
    expect(p.fps).toBe(0);
  });
});
