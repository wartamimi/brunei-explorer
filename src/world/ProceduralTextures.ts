import * as THREE from 'three';

/**
 * Small procedural canvas textures so milestone 1 needs zero external image assets.
 * Replaced by KTX2-compressed licensed textures in later phases (docs/ASSETS.md).
 */
function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void, anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  draw(ctx, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  return t;
}

/** Deterministic PRNG so textures/scene layout are identical every load (and in tests). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function grassTexture(size: number, anisotropy: number): THREE.CanvasTexture {
  const rnd = mulberry32(7);
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#5f8a3a';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < s * 6; i++) {
      const g = 90 + rnd() * 70;
      ctx.fillStyle = `rgba(${40 + rnd() * 40},${g},${30 + rnd() * 25},${0.25 + rnd() * 0.35})`;
      const x = rnd() * s;
      const y = rnd() * s;
      ctx.fillRect(x, y, 1 + rnd() * 2, 2 + rnd() * 4);
    }
  }, anisotropy);
}

export function asphaltTexture(size: number, anisotropy: number): THREE.CanvasTexture {
  const rnd = mulberry32(11);
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#3a3c40';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < s * 8; i++) {
      const v = 45 + rnd() * 40;
      ctx.fillStyle = `rgba(${v},${v},${v + 3},0.5)`;
      ctx.fillRect(rnd() * s, rnd() * s, 1.5, 1.5);
    }
    // Centre dashed line (texture is mapped with U across the road, V along it).
    ctx.fillStyle = '#e8e2c8';
    for (let y = 0; y < s; y += s / 4) ctx.fillRect(s / 2 - s * 0.012, y, s * 0.024, s / 8);
    // Edge lines
    ctx.fillStyle = '#d9d6cc';
    ctx.fillRect(s * 0.04, 0, s * 0.015, s);
    ctx.fillRect(s * 0.945, 0, s * 0.015, s);
  }, anisotropy);
}

export function pavingTexture(size: number, anisotropy: number): THREE.CanvasTexture {
  const rnd = mulberry32(23);
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#bdb3a2';
    ctx.fillRect(0, 0, s, s);
    const n = 8;
    const t = s / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = 170 + rnd() * 35;
        ctx.fillStyle = `rgb(${v},${v - 8},${v - 22})`;
        ctx.fillRect(x * t + 1, y * t + 1, t - 2, t - 2);
      }
    }
  }, anisotropy);
}

/** Facade with window grid; one tile = 3 m x 3.2 m (one floor, one bay). */
export function facadeTexture(size: number, anisotropy: number, wall: string, seed: number): THREE.CanvasTexture {
  const rnd = mulberry32(seed);
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, s, s);
    // Slab band
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(0, s * 0.9, s, s * 0.1);
    // Window
    const g = ctx.createLinearGradient(0, s * 0.2, 0, s * 0.75);
    const tint = 60 + rnd() * 40;
    g.addColorStop(0, `rgb(${tint},${tint + 40},${tint + 70})`);
    g.addColorStop(1, `rgb(${tint - 30},${tint},${tint + 25})`);
    ctx.fillStyle = '#e9e4da';
    ctx.fillRect(s * 0.17, s * 0.17, s * 0.66, s * 0.6);
    ctx.fillStyle = g;
    ctx.fillRect(s * 0.2, s * 0.2, s * 0.6, s * 0.54);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(s * 0.2, s * 0.2, s * 0.6, s * 0.08);
    ctx.fillStyle = '#e9e4da';
    ctx.fillRect(s * 0.49, s * 0.2, s * 0.02, s * 0.54);
  }, anisotropy);
}

export function roofTexture(size: number, anisotropy: number): THREE.CanvasTexture {
  const rnd = mulberry32(31);
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#8e8a82';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < s * 3; i++) {
      const v = 120 + rnd() * 30;
      ctx.fillStyle = `rgba(${v},${v},${v - 6},0.35)`;
      ctx.fillRect(rnd() * s, rnd() * s, 3, 3);
    }
  }, anisotropy);
}

export function woodTexture(size: number, anisotropy: number): THREE.CanvasTexture {
  const rnd = mulberry32(41);
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#8a5a32';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += s / 8) {
      ctx.fillStyle = `rgba(40,20,5,${0.25 + rnd() * 0.2})`;
      ctx.fillRect(0, y, s, 2);
      for (let i = 0; i < 20; i++) {
        ctx.fillStyle = `rgba(${150 + rnd() * 40},${90 + rnd() * 30},50,0.2)`;
        ctx.fillRect(rnd() * s, y + rnd() * (s / 8), 20 + rnd() * 40, 1);
      }
    }
  }, anisotropy);
}
