/**
 * Pure, DOM-free texture synthesis for the streamed world (no third-party image assets).
 * Every generator returns tightly packed RGBA8 pixels, row 0 = bottom of the texture
 * (v = 0), and tiles seamlessly in both directions. Colours are authored in sRGB.
 */

export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array;
}

type RGBA = [number, number, number, number];
/** Per-pixel shader: u, v in [0, 1). Writes sRGB colour + alpha (0..1) into `out`. */
type PixelFn = (u: number, v: number, out: RGBA) => void;

function hashi(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Deterministic 0..1 hash of an integer lattice point. */
export function hash01(x: number, y: number, seed = 0): number {
  return hashi(x | 0, y | 0, seed | 0);
}

const mod = (a: number, p: number): number => ((a % p) + p) % p;

/** Smooth value noise, periodic with `period` lattice cells in x and y. */
export function vnoise(x: number, y: number, period: number, seed: number, periodY = period): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = mod(xi, period);
  const y0 = mod(yi, periodY);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % periodY;
  const a = hashi(x0, y0, seed);
  const b = hashi(x1, y0, seed);
  const c = hashi(x0, y1, seed);
  const d = hashi(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Tileable fBm over the unit square: `freq` lattice cells across one tile. */
export function fbm(u: number, v: number, freq: number, octaves: number, seed: number, gain = 0.5): number {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let f = freq;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u * f, v * f, f, seed + o * 17);
    norm += amp;
    amp *= gain;
    f *= 2;
  }
  return sum / norm;
}

/** Anisotropic tileable fBm: integer lattice frequencies fx, fy per tile (streaks, grain). */
export function fbm2(u: number, v: number, fx: number, fy: number, octaves: number, seed: number, gain = 0.5): number {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let mx = fx;
  let my = fy;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u * mx, v * my, mx, seed + o * 17, my);
    norm += amp;
    amp *= gain;
    mx *= 2;
    my *= 2;
  }
  return sum / norm;
}

/** Ridged noise (0..1, 1 on the ridge lines) for cracks and veins. */
export function ridged(u: number, v: number, freq: number, octaves: number, seed: number): number {
  const n = fbm(u, v, freq, octaves, seed);
  return 1 - Math.abs(n * 2 - 1);
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const inRect = (u: number, v: number, x0: number, y0: number, x1: number, y1: number): boolean => u >= x0 && u < x1 && v >= y0 && v < y1;

export function render(width: number, height: number, fn: PixelFn): Pixels {
  const data = new Uint8Array(width * height * 4);
  const out: RGBA = [0, 0, 0, 1];
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 1;
      fn(u, v, out);
      const i = (y * width + x) * 4;
      data[i] = Math.round(clamp01(out[0]) * 255);
      data[i + 1] = Math.round(clamp01(out[1]) * 255);
      data[i + 2] = Math.round(clamp01(out[2]) * 255);
      data[i + 3] = Math.round(clamp01(out[3]) * 255);
    }
  }
  return { width, height, data };
}

const set = (o: RGBA, r: number, g: number, b: number, a = 1): void => {
  o[0] = r;
  o[1] = g;
  o[2] = b;
  o[3] = a;
};

// ----------------------------------------------------------------------------- ground
// One ground tile covers 8 m x 8 m. Layers: 0 grass, 1 forest floor, 2 sand, 3 urban
// ground (compacted earth and gravel), 4 rock. Alpha is unused (1).

export const GROUND_LAYERS = 5;

export function groundLayer(layer: number, size: number): Pixels {
  switch (layer) {
    case 0:
      return render(size, size, (u, v, o) => {
        const patch = fbm(u, v, 4, 4, 11);
        const blades = fbm2(u, v, 64, 24, 2, 12);
        const fine = vnoise(u * 128, v * 128, 128, 13);
        const dry = smooth(0.58, 0.8, patch);
        const lush = smooth(0.45, 0.2, patch);
        let r = mix(0.33, 0.47, dry) - lush * 0.05;
        let g = mix(0.43, 0.46, dry) + lush * 0.02;
        let b = mix(0.2, 0.24, dry) - lush * 0.02;
        const k = 0.72 + blades * 0.38 + (fine - 0.5) * 0.16;
        r *= k;
        g *= k;
        b *= k;
        // a few bare soil specks
        const soil = smooth(0.78, 0.84, fbm(u, v, 16, 2, 14)) * 0.6;
        set(o, mix(r, 0.42, soil), mix(g, 0.33, soil), mix(b, 0.22, soil));
      });
    case 1:
      return render(size, size, (u, v, o) => {
        const leaves = fbm(u, v, 24, 3, 21);
        const big = fbm(u, v, 3, 3, 22);
        const moss = smooth(0.55, 0.7, big);
        const litter = smooth(0.42, 0.6, leaves);
        const fine = vnoise(u * 160, v * 160, 160, 23);
        let r = mix(0.2, 0.36, litter);
        let g = mix(0.24, 0.27, litter);
        let b = mix(0.1, 0.14, litter);
        r = mix(r, 0.18, moss);
        g = mix(g, 0.32, moss);
        b = mix(b, 0.11, moss);
        const k = 0.78 + fine * 0.4;
        set(o, r * k, g * k, b * k);
      });
    case 2:
      return render(size, size, (u, v, o) => {
        const ripple = Math.sin((v + fbm(u, v, 3, 3, 31) * 0.35) * Math.PI * 2 * 18) * 0.5 + 0.5;
        const grain = hash01(Math.floor(u * size), Math.floor(v * size), 32);
        const wet = fbm(u, v, 3, 3, 33);
        const k = 0.9 + ripple * 0.06 + (grain - 0.5) * 0.12 - smooth(0.6, 0.8, wet) * 0.08;
        set(o, 0.84 * k, 0.76 * k, 0.6 * k);
      });
    case 3:
      return render(size, size, (u, v, o) => {
        const big = fbm(u, v, 4, 4, 41);
        const grain = hash01(Math.floor(u * size), Math.floor(v * size), 42);
        const pebble = smooth(0.62, 0.7, fbm(u, v, 48, 2, 43));
        const laterite = smooth(0.62, 0.85, fbm(u, v, 2, 3, 44));
        let r = mix(0.5, 0.58, laterite);
        let g = mix(0.46, 0.42, laterite);
        let b = mix(0.39, 0.3, laterite);
        const k = 0.8 + big * 0.3 + (grain - 0.5) * 0.14;
        r = mix(r * k, 0.66, pebble * 0.5);
        g = mix(g * k, 0.64, pebble * 0.5);
        b = mix(b * k, 0.6, pebble * 0.5);
        set(o, r, g, b);
      });
    default:
      return render(size, size, (u, v, o) => {
        const strata = fbm(u, v, 3, 5, 51);
        const crack = smooth(0.9, 0.97, ridged(u, v, 6, 3, 52));
        const lichen = smooth(0.62, 0.72, fbm(u, v, 8, 3, 53));
        const k = 0.72 + strata * 0.4 - crack * 0.35;
        set(o, mix(0.47, 0.4, lichen) * k, mix(0.43, 0.44, lichen) * k, mix(0.37, 0.3, lichen) * k);
      });
  }
}

// ---------------------------------------------------------------------------- facades
// One facade tile = one 3 m bay x two 3.2 m floors. v in [0, 0.5) is the ground floor,
// [0.5, 1) a typical upper floor. Alpha encodes the material:
//   0    wall, tinted by the building's vertex colour
//   0.5  untinted detail (frames, plinths, signs, shutters)
//   1    glass (low roughness, lit at night)

export const FACADE_STYLES = {
  plaster: 0,
  shophouse: 1,
  glass: 2,
  apartment: 3,
  timber: 4,
  metal: 5,
  civic: 6,
} as const;
export const FACADE_LAYERS = 7;

const WALL = 0;
const TRIM = 0.5;
const GLASS = 1;

/** Shared glass look: dark, slightly blue, brighter towards the top (sky reflection). */
function glass(o: RGBA, u: number, fv: number, seed: number): void {
  const n = fbm(u, fv, 4, 2, seed);
  const k = 0.62 + fv * 0.45 + n * 0.25;
  set(o, 0.23 * k, 0.29 * k, 0.34 * k, GLASS);
}

/** Rain streaks running down from window sills: very typical of tropical render. */
function streak(u: number, v: number, x0: number, x1: number, below: number, seed: number): number {
  if (u < x0 - 0.04 || u > x1 + 0.04 || v > below) return 0;
  const s = fbm2(u, v, 24, 3, 2, seed);
  const fade = smooth(below - 0.35, below, v);
  return smooth(0.48, 0.7, s) * fade;
}

function wallNoise(u: number, v: number, seed: number): number {
  return 0.9 + (fbm(u, v, 6, 4, seed) - 0.5) * 0.14 + (hash01(Math.floor(u * 512), Math.floor(v * 1024), seed + 1) - 0.5) * 0.04;
}

export function facadeLayer(style: number, w: number, h: number): Pixels {
  return render(w, h, (u, v, o) => {
    const upper = v >= 0.5;
    const fv = upper ? (v - 0.5) * 2 : v * 2; // 0..1 within the floor
    const base = wallNoise(u, v, 100 + style * 7);
    const slab = fv < 0.035 ? 0.82 : 1; // floor slab shadow line
    switch (style) {
      case FACADE_STYLES.plaster: {
        if (!upper && fv < 0.08) return set(o, 0.5, 0.49, 0.46, TRIM); // plinth
        const wx0 = 0.22;
        const wx1 = 0.78;
        const wy0 = upper ? 0.3 : 0.28;
        const wy1 = 0.8;
        if (inRect(u, fv, wx0 - 0.03, wy0 - 0.03, wx1 + 0.03, wy1 + 0.03)) {
          if (inRect(u, fv, wx0, wy0, wx1, wy1)) {
            // louvred window with a security grille on the ground floor
            glass(o, u, fv, 7);
            if (Math.abs(u - 0.5) < 0.012) return set(o, 0.9, 0.9, 0.88, TRIM);
            const louvre = Math.sin(fv * Math.PI * 2 * 22) > 0.55;
            if (louvre) o[0] = o[1] = o[2] = o[1] * 1.6;
            if (!upper && Math.sin(u * Math.PI * 2 * 14) > 0.8) return set(o, 0.2, 0.2, 0.2, TRIM);
            return;
          }
          return set(o, 0.93, 0.92, 0.9, TRIM); // frame
        }
        if (inRect(u, fv, wx0 - 0.06, wy0 - 0.06, wx1 + 0.06, wy0 - 0.03)) return set(o, 0.88, 0.87, 0.84, TRIM); // sill
        const st = streak(u, fv, wx0, wx1, wy0 - 0.06, 3);
        const k = base * slab * (1 - st * 0.28);
        return set(o, k, k, k, WALL);
      }
      case FACADE_STYLES.shophouse: {
        if (!upper) {
          if (fv > 0.74) {
            // signboard band with a lighter lettering block
            if (fv > 0.78 && fv < 0.94 && u > 0.12 && u < 0.88) {
              const letters = fv > 0.82 && fv < 0.9 && u > 0.2 && u < 0.8 && Math.sin(u * 60) > -0.2;
              return letters ? set(o, 0.95, 0.93, 0.85, TRIM) : set(o, 0.55, 0.16, 0.14, TRIM);
            }
            const k = base * 0.95;
            return set(o, k, k, k, WALL);
          }
          if (fv > 0.68) return set(o, 0.22, 0.22, 0.22, TRIM); // shutter box / five-foot-way shadow
          if (u < 0.06 || u > 0.94) return set(o, base * 0.8, base * 0.8, base * 0.8, WALL); // pillar
          // shopfront glazing with mullions
          if (Math.abs(u - 0.5) < 0.01 || fv < 0.05) return set(o, 0.3, 0.3, 0.32, TRIM);
          glass(o, u, fv, 9);
          o[0] *= 1.3;
          o[1] *= 1.2;
          o[2] *= 1.05; // lit interior, warmer
          return;
        }
        // upper floor: two tall shuttered windows
        for (const cx of [0.3, 0.7]) {
          if (inRect(u, fv, cx - 0.12, 0.2, cx + 0.12, 0.84)) {
            if (inRect(u, fv, cx - 0.1, 0.22, cx + 0.1, 0.82)) {
              glass(o, u, fv, 11);
              if (Math.abs(u - cx) < 0.008) set(o, 0.85, 0.85, 0.82, TRIM);
              return;
            }
            return set(o, 0.9, 0.89, 0.86, TRIM);
          }
        }
        const st = streak(u, fv, 0.18, 0.82, 0.2, 5);
        const cornice = fv > 0.93 ? 0.86 : 1;
        const k = base * slab * cornice * (1 - st * 0.3);
        return set(o, k, k, k, WALL);
      }
      case FACADE_STYLES.glass: {
        if (fv < 0.1) return set(o, 0.3, 0.32, 0.34, TRIM); // spandrel
        if (u < 0.025 || u > 0.975 || Math.abs(u - 0.5) < 0.008) return set(o, 0.55, 0.58, 0.6, TRIM); // mullions
        if (!upper && fv < 0.12) return set(o, 0.25, 0.25, 0.25, TRIM);
        glass(o, u, fv, 13);
        // curtain wall tint: blue-green
        o[1] *= 1.08;
        o[2] *= 1.1;
        return;
      }
      case FACADE_STYLES.apartment: {
        // ribbon windows with concrete bands and small balcony ledges
        if (inRect(u, fv, 0, 0.36, 1, 0.78)) {
          if (Math.abs(u - 0.33) < 0.012 || Math.abs(u - 0.66) < 0.012 || u < 0.012 || u > 0.988) return set(o, 0.8, 0.8, 0.78, TRIM);
          glass(o, u, fv, 15);
          return;
        }
        if (inRect(u, fv, 0, 0.3, 1, 0.36)) return set(o, base * 0.7, base * 0.7, base * 0.7, WALL); // ledge shadow
        const st = streak(u, fv, 0.05, 0.95, 0.3, 7);
        const k = base * slab * (1 - st * 0.32);
        return set(o, k, k, k, WALL);
      }
      case FACADE_STYLES.timber: {
        // horizontal planks, painted; small shuttered window per bay
        const planks = 16;
        const pv = v * planks * 2;
        const pf = pv - Math.floor(pv);
        const row = Math.floor(pv);
        if (inRect(u, fv, 0.32, 0.34, 0.68, 0.76)) {
          if (inRect(u, fv, 0.35, 0.37, 0.65, 0.73)) {
            glass(o, u, fv, 17);
            o[0] *= 0.8;
            o[1] *= 0.8;
            o[2] *= 0.8;
            return;
          }
          return set(o, 0.35, 0.25, 0.17, TRIM);
        }
        const grain = fbm2(u + hash01(row, 0, 61), v, 8, 64, 3, 62);
        const plankShade = 0.84 + hash01(row, 1, 63) * 0.14;
        const gap = pf < 0.09 ? 0.45 : 1;
        const weather = 1 - smooth(0.55, 0.8, fbm(u, v, 5, 3, 64)) * 0.2;
        const k = (0.78 + grain * 0.24) * plankShade * gap * weather;
        return set(o, k, k, k, WALL);
      }
      case FACADE_STYLES.metal: {
        const rib = Math.sin(u * Math.PI * 2 * 10);
        if (!upper && inRect(u, fv, 0.1, 0, 0.9, 0.78)) {
          // roller door
          const slat = Math.sin(fv * Math.PI * 2 * 30) * 0.5 + 0.5;
          const k = 0.55 + slat * 0.12 + (fbm(u, fv, 5, 3, 71) - 0.5) * 0.1;
          return set(o, k, k, k * 1.02, TRIM);
        }
        if (upper && inRect(u, fv, 0.05, 0.72, 0.95, 0.86)) {
          glass(o, u, fv, 19);
          return;
        }
        const dirt = smooth(0.55, 0.85, fbm(u, v, 4, 4, 72)) * 0.18;
        const k = (0.86 + rib * 0.07) * (1 - dirt) * slab;
        return set(o, k, k, k, WALL);
      }
      default: {
        // civic / religious / school: arched windows, deep reveals, plinth
        if (!upper && fv < 0.1) return set(o, 0.62, 0.6, 0.56, TRIM);
        const dx = (u - 0.5) / 0.2;
        const archTop = 0.62;
        const inArch = Math.abs(dx) < 1 && fv > 0.2 && (fv < archTop || (fv - archTop) / 0.2 < Math.sqrt(Math.max(0, 1 - dx * dx)));
        const outerDx = (u - 0.5) / 0.24;
        const inFrame = Math.abs(outerDx) < 1 && fv > 0.17 && (fv < archTop || (fv - archTop) / 0.24 < Math.sqrt(Math.max(0, 1 - outerDx * outerDx)));
        if (inArch) {
          glass(o, u, fv, 21);
          if (Math.abs(u - 0.5) < 0.01) set(o, 0.9, 0.9, 0.88, TRIM);
          return;
        }
        if (inFrame) return set(o, 0.95, 0.94, 0.9, TRIM);
        const pilaster = u < 0.05 || u > 0.95 ? 0.93 : 1;
        const st = streak(u, fv, 0.3, 0.7, 0.17, 9);
        const k = base * slab * pilaster * (1 - st * 0.25);
        return set(o, k, k, k, WALL);
      }
    }
  });
}

// ------------------------------------------------------------------------------ roofs
// One roof tile = 4 m x 4 m; u runs along the eaves, v down the slope.

export const ROOF_STYLES = { metal: 0, tile: 1, concrete: 2, rusty: 3 } as const;
export const ROOF_LAYERS = 4;

export function roofLayer(style: number, size: number): Pixels {
  return render(size, size, (u, v, o) => {
    switch (style) {
      case ROOF_STYLES.metal: {
        const rib = Math.sin(u * Math.PI * 2 * 20);
        const ridge = smooth(0.6, 1, rib) * 0.12 - smooth(-0.4, -1, rib) * 0.1;
        const dirt = smooth(0.5, 0.85, fbm(u, v, 3, 4, 81)) * 0.16;
        const seam = Math.abs(v - 0.5) < 0.006 ? 0.8 : 1;
        const k = (0.86 + ridge) * (1 - dirt) * seam;
        return set(o, k, k, k);
      }
      case ROOF_STYLES.tile: {
        const rows = 12;
        const rv = v * rows;
        const row = Math.floor(rv);
        const fr = rv - row;
        const cols = 14;
        const cu = u * cols + (row % 2) * 0.5;
        const fc = cu - Math.floor(cu);
        const curve = Math.sin(fc * Math.PI);
        const lap = fr < 0.12 ? 0.6 + fr * 3 : 1; // shadow of the overlapping course
        const tileVar = 0.88 + hash01(Math.floor(cu), row, 82) * 0.18;
        const moss = smooth(0.62, 0.8, fbm(u, v, 4, 3, 83)) * 0.3;
        const k = (0.7 + curve * 0.3) * lap * tileVar;
        return set(o, mix(k, k * 0.55, moss), mix(k, k * 0.62, moss), mix(k, k * 0.45, moss));
      }
      case ROOF_STYLES.concrete: {
        const slabs = Math.abs(u * 2 - Math.round(u * 2)) < 0.006 || Math.abs(v * 2 - Math.round(v * 2)) < 0.006 ? 0.78 : 1;
        const stain = smooth(0.52, 0.85, fbm(u, v, 3, 5, 84)) * 0.3;
        const grain = (hash01(Math.floor(u * size), Math.floor(v * size), 85) - 0.5) * 0.08;
        const k = (0.86 + grain) * slabs * (1 - stain);
        return set(o, k, k * 0.99, k * 0.96);
      }
      default: {
        const rib = Math.sin(u * Math.PI * 2 * 20);
        const ridge = smooth(0.6, 1, rib) * 0.12 - smooth(-0.4, -1, rib) * 0.1;
        const rust = smooth(0.45, 0.75, fbm2(u, v, 4, 3, 5, 86));
        const sheet = Math.abs(u * 3 - Math.round(u * 3)) < 0.008 ? 0.7 : 1;
        const k = (0.8 + ridge) * sheet;
        return set(o, mix(k, 0.55 * k, rust * 0.6) * mix(1, 1.15, rust), mix(k, 0.36 * k, rust), mix(k, 0.24 * k, rust));
      }
    }
  });
}

// ---------------------------------------------------------------------- surfaces

/** Asphalt, U across the road (0..1 = full width), V along (one tile = 8 m). */
export function asphalt(size: number, markings: boolean): Pixels {
  return render(size, size, (u, v, o) => {
    const big = fbm(u, v, 3, 4, 91);
    const grain = hash01(Math.floor(u * size), Math.floor(v * size), 92);
    const agg = hash01(Math.floor(u * size * 0.5), Math.floor(v * size * 0.5), 93) > 0.93 ? 0.08 : 0;
    // tyre wear: slightly darker, smoother bands in each lane
    const wear = markings ? Math.max(smooth(0.06, 0, Math.abs(u - 0.22)), smooth(0.06, 0, Math.abs(u - 0.78))) : smooth(0.08, 0, Math.abs(u - 0.5));
    const patch = smooth(0.76, 0.78, fbm(u, v, 3, 2, 94)) * 0.045;
    const crack = smooth(0.975, 0.995, ridged(u, v, 9, 2, 95)) * 0.07;
    let k = 0.26 + big * 0.06 + (grain - 0.5) * 0.05 + agg - wear * 0.03 - patch - crack;
    // edge grime towards the kerbs
    k -= smooth(0.08, 0, Math.min(u, 1 - u)) * 0.04;
    let r = k;
    let g = k;
    let b = k * 1.04;
    if (markings) {
      const worn = 0.75 + fbm(u, v, 12, 2, 96) * 0.35;
      const centre = Math.abs(u - 0.5) < 0.012 && v % 0.5 < 0.25;
      const edge = Math.abs(u - 0.045) < 0.008 || Math.abs(u - 0.955) < 0.008;
      if (centre) {
        r = mix(r, 0.92, worn);
        g = mix(g, 0.86, worn);
        b = mix(b, 0.62, worn);
      } else if (edge) {
        r = mix(r, 0.88, worn);
        g = mix(g, 0.88, worn);
        b = mix(b, 0.86, worn);
      }
    } else if (Math.min(u, 1 - u) < 0.03) {
      // crumbly unmarked edge
      r = 0.42;
      g = 0.39;
      b = 0.33;
    }
    set(o, r, g, b);
  });
}

/** Footpath paving: 0.5 m pavers in a running bond, one tile = 4 m. */
export function paving(size: number): Pixels {
  return render(size, size, (u, v, o) => {
    const n = 8;
    const row = Math.floor(v * n);
    const cu = u * n + (row % 2) * 0.5;
    const fu = cu - Math.floor(cu);
    const fv = v * n - row;
    const joint = fu < 0.04 || fv < 0.04 ? 0.62 : 1;
    const tone = 0.84 + hash01(Math.floor(cu), row, 101) * 0.12;
    const dirt = smooth(0.55, 0.85, fbm(u, v, 3, 4, 102)) * 0.18;
    const k = tone * joint * (1 - dirt);
    set(o, 0.78 * k, 0.74 * k, 0.68 * k);
  });
}

/** Weathered concrete (bridges, jetties). */
export function concrete(size: number): Pixels {
  return render(size, size, (u, v, o) => {
    const big = fbm(u, v, 3, 5, 111);
    const grain = (hash01(Math.floor(u * size), Math.floor(v * size), 112) - 0.5) * 0.06;
    const stain = smooth(0.55, 0.85, fbm2(u, v, 6, 2, 3, 113)) * 0.2;
    const k = (0.72 + big * 0.12 + grain) * (1 - stain);
    set(o, k, k * 0.98, k * 0.95);
  });
}

/** Boardwalk planks running across the walkway (U across, V along; tile = 4 m). */
export function boardwalk(size: number): Pixels {
  return render(size, size, (u, v, o) => {
    const planks = 20;
    const pv = v * planks;
    const row = Math.floor(pv);
    const f = pv - row;
    const gap = f < 0.08 ? 0.3 : 1;
    const grain = fbm2(u + hash01(row, 3, 121), v, 6, 80, 3, 122);
    const age = hash01(row, 5, 123);
    const grey = smooth(0.3, 0.9, age); // some planks silvered by the sun, others newer
    const r = mix(0.5, 0.52, grey);
    const g = mix(0.34, 0.47, grey);
    const b = mix(0.2, 0.4, grey);
    const k = (0.75 + grain * 0.35) * gap;
    set(o, r * k, g * k, b * k);
  });
}

/** Single-channel tileable fBm noise in R, a second octave set in G (clouds, variation). */
export function noiseRG(size: number): Pixels {
  return render(size, size, (u, v, o) => {
    set(o, fbm(u, v, 4, 5, 131), fbm(u, v, 8, 4, 132), 0, 1);
  });
}

/** Tangent-space water normal map from a tileable fBm height field. */
export function waterNormals(size: number): Pixels {
  const hgt = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // stretched along one axis for wind-driven ripples
      hgt[y * size + x] = fbm2(u, v, 4, 6, 5, 141, 0.55) + 0.35 * fbm(u, v, 16, 2, 142);
    }
  }
  const data = new Uint8Array(size * size * 4);
  const strength = size / 24;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hl = hgt[y * size + mod(x - 1, size)]!;
      const hr = hgt[y * size + mod(x + 1, size)]!;
      const hd = hgt[mod(y - 1, size) * size + x]!;
      const hu = hgt[mod(y + 1, size) * size + x]!;
      const dx = (hl - hr) * strength;
      const dy = (hd - hu) * strength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round((dx / l * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((dy / l * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}
