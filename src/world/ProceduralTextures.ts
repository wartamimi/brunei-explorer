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

export { mulberry32 } from './Random';
import { mulberry32 } from './Random';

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

/**
 * Neutral facade tile (one bay x one floor) for vertex-coloured walls: light wall with a
 * glazed window. Vertex colours tint the wall per building.
 */
export function neutralFacadeTexture(size: number, anisotropy: number): THREE.CanvasTexture {
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = 'rgba(0,0,0,0.10)';
    ctx.fillRect(0, s * 0.9, s, s * 0.1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(s * 0.17, s * 0.17, s * 0.66, s * 0.6);
    const g = ctx.createLinearGradient(0, s * 0.2, 0, s * 0.75);
    g.addColorStop(0, '#6f8ea6');
    g.addColorStop(1, '#3c5266');
    ctx.fillStyle = g;
    ctx.fillRect(s * 0.2, s * 0.2, s * 0.6, s * 0.54);
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.fillRect(s * 0.2, s * 0.2, s * 0.6, s * 0.07);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(s * 0.49, s * 0.2, s * 0.02, s * 0.54);
  }, anisotropy);
}

/**
 * Night window mask: 8 x 8 bays, a random subset lit. Used as emissiveMap with a repeat of
 * 1/8 so lit windows vary along a facade.
 */
export function windowGlowTexture(size: number): THREE.CanvasTexture {
  const rnd = mulberry32(57);
  const t = canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    const n = 8;
    const c = s / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (rnd() > 0.42) continue;
        const warm = rnd() < 0.75;
        ctx.fillStyle = warm ? '#ffd9a0' : '#cfe4ff';
        ctx.fillRect(x * c + c * 0.2, y * c + c * 0.2, c * 0.6, c * 0.54);
      }
    }
  }, 1);
  return t;
}

/** Plain concrete / render noise. */
export function concreteTexture(size: number, anisotropy: number, base = '#c9c6bf', seed = 61): THREE.CanvasTexture {
  const rnd = mulberry32(seed);
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < s * 5; i++) {
      const v = rnd() < 0.5 ? 0 : 255;
      ctx.fillStyle = `rgba(${v},${v},${v},${0.03 + rnd() * 0.05})`;
      ctx.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 3, 1 + rnd() * 3);
    }
  }, anisotropy);
}

/** Asphalt without markings (minor roads, lanes). */
export function plainAsphaltTexture(size: number, anisotropy: number): THREE.CanvasTexture {
  const rnd = mulberry32(13);
  return canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#45474a';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < s * 8; i++) {
      const v = 50 + rnd() * 45;
      ctx.fillStyle = `rgba(${v},${v},${v + 3},0.5)`;
      ctx.fillRect(rnd() * s, rnd() * s, 1.5, 1.5);
    }
    ctx.fillStyle = 'rgba(120,110,90,0.35)';
    ctx.fillRect(0, 0, s * 0.03, s);
    ctx.fillRect(s * 0.97, 0, s * 0.03, s);
  }, anisotropy);
}

/** Greyscale ground detail multiplied with terrain vertex colours. */
export function groundDetailTexture(size: number, anisotropy: number): THREE.CanvasTexture {
  const rnd = mulberry32(71);
  const t = canvasTexture(size, (ctx, s) => {
    ctx.fillStyle = '#e0e0e0';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < s * 10; i++) {
      const v = 150 + rnd() * 105;
      ctx.fillStyle = `rgba(${v},${v},${v},${0.25 + rnd() * 0.35})`;
      ctx.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 2 + rnd() * 4);
    }
  }, anisotropy);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Tileable water normal map from summed sine waves. */
export function waterNormalTexture(size: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  const img = ctx.createImageData(size, size);
  const waves: [number, number, number, number][] = [
    [1, 2, 0.9, 0],
    [3, -1, 0.5, 1.3],
    [-2, 3, 0.4, 2.1],
    [5, 4, 0.2, 0.7],
    [-6, 1, 0.15, 3.3],
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, a, ph] of waves) {
        const p = ((kx * x + ky * y) / size) * Math.PI * 2 + ph;
        const d = Math.cos(p) * a;
        dx += d * kx * 0.12;
        dy += d * ky * 0.12;
      }
      const l = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((-dy / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
