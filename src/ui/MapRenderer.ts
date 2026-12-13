import type { OverviewData, DistrictData } from '../world/ChunkTypes';

/** Shared 2D map drawing for the full map and the minimap (north up, +X east, +Z south). */
export interface MapView {
  /** World point at the canvas centre. */
  cx: number;
  cz: number;
  /** Pixels per metre. */
  scale: number;
}

export interface MapMarker {
  id: string;
  x: number;
  z: number;
  label: string;
  discovered: boolean;
  kind: string;
}

interface Poly {
  pts: Float32Array;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const DISTRICT_FILL: Record<string, string> = {
  'brunei-muara': '#c8b56f',
  tutong: '#86b06a',
  belait: '#6fa79a',
  temburong: '#9fc46c',
};

function toPoly(pts: [number, number][]): Poly {
  const a = new Float32Array(pts.length * 2);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  pts.forEach(([x, z], i) => {
    a[i * 2] = x;
    a[i * 2 + 1] = z;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  });
  return { pts: a, minX, maxX, minZ, maxZ };
}

export class MapRenderer {
  private readonly outline: Poly[];
  private readonly districts: { id: string; name: string; polys: Poly[] }[];
  private readonly roads: { cls: number; poly: Poly }[];
  private readonly water: Poly[];
  readonly towns: [string, number, number][];

  constructor(overview: OverviewData | null, districts: DistrictData[]) {
    this.outline = (overview?.outline ?? []).map(toPoly);
    const src = overview?.districts ?? districts;
    this.districts = src.map((d) => ({ id: d.id, name: d.name, polys: d.rings.map(toPoly) }));
    this.roads = (overview?.roads ?? []).map(([cls, pts]) => ({ cls, poly: toPoly(pts) }));
    this.water = (overview?.water ?? []).map(toPoly);
    this.towns = overview?.towns ?? [];
  }

  private path(ctx: CanvasRenderingContext2D, p: Poly, v: MapView, w: number, h: number, close: boolean): void {
    const s = v.scale;
    const ox = w / 2 - v.cx * s;
    const oz = h / 2 - v.cz * s;
    ctx.moveTo(p.pts[0]! * s + ox, p.pts[1]! * s + oz);
    for (let i = 2; i < p.pts.length; i += 2) ctx.lineTo(p.pts[i]! * s + ox, p.pts[i + 1]! * s + oz);
    if (close) ctx.closePath();
  }

  private visible(p: Poly, v: MapView, w: number, h: number): boolean {
    const hw = w / 2 / v.scale;
    const hh = h / 2 / v.scale;
    return !(p.maxX < v.cx - hw || p.minX > v.cx + hw || p.maxZ < v.cz - hh || p.minZ > v.cz + hh);
  }

  toScreen(v: MapView, w: number, h: number, x: number, z: number): [number, number] {
    return [(x - v.cx) * v.scale + w / 2, (z - v.cz) * v.scale + h / 2];
  }

  toWorld(v: MapView, w: number, h: number, sx: number, sy: number): [number, number] {
    return [(sx - w / 2) / v.scale + v.cx, (sy - h / 2) / v.scale + v.cz];
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, v: MapView, opts: { labels: boolean; minor: boolean }): void {
    ctx.fillStyle = '#174a63';
    ctx.fillRect(0, 0, w, h);
    // Districts (land)
    for (const d of this.districts) {
      ctx.beginPath();
      let any = false;
      for (const p of d.polys) {
        if (!this.visible(p, v, w, h)) continue;
        this.path(ctx, p, v, w, h, true);
        any = true;
      }
      if (!any) continue;
      ctx.fillStyle = DISTRICT_FILL[d.id] ?? '#a9b97a';
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(60,50,30,0.6)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Country outline
    ctx.beginPath();
    for (const p of this.outline) if (this.visible(p, v, w, h)) this.path(ctx, p, v, w, h, true);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Water
    ctx.beginPath();
    for (const p of this.water) if (this.visible(p, v, w, h)) this.path(ctx, p, v, w, h, true);
    ctx.fillStyle = '#2b6f8c';
    ctx.fill('evenodd');
    // Roads: minor first
    const zoomed = v.scale > 0.01;
    for (const pass of [1, 0]) {
      ctx.beginPath();
      for (const r of this.roads) {
        const major = r.cls <= 2;
        if ((pass === 0) !== major) continue;
        if (!major && !opts.minor && !zoomed) continue;
        if (!this.visible(r.poly, v, w, h)) continue;
        this.path(ctx, r.poly, v, w, h, false);
      }
      ctx.strokeStyle = pass === 0 ? '#f7d87a' : 'rgba(255,255,255,0.75)';
      ctx.lineWidth = pass === 0 ? Math.max(1.5, Math.min(4, v.scale * 300)) : Math.max(0.8, Math.min(2.5, v.scale * 200));
      ctx.stroke();
    }
    if (opts.labels) {
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      if (v.scale > 0.004) {
        ctx.fillStyle = 'rgba(20,20,20,0.75)';
        for (const [name, x, z] of this.towns) {
          const [sx, sy] = this.toScreen(v, w, h, x, z);
          if (sx < -50 || sy < -20 || sx > w + 50 || sy > h + 20) continue;
          ctx.fillText(name, sx, sy);
        }
      }
    }
  }

  drawMarkers(ctx: CanvasRenderingContext2D, w: number, h: number, v: MapView, markers: MapMarker[], selected: string | null, labels: boolean): void {
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const m of markers) {
      const [sx, sy] = this.toScreen(v, w, h, m.x, m.z);
      if (sx < -20 || sy < -20 || sx > w + 20 || sy > h + 20) continue;
      const sel = m.id === selected;
      ctx.beginPath();
      ctx.arc(sx, sy, sel ? 9 : 6.5, 0, Math.PI * 2);
      ctx.fillStyle = m.discovered ? '#e0b341' : '#5e6a72';
      ctx.fill();
      ctx.lineWidth = sel ? 3 : 2;
      ctx.strokeStyle = sel ? '#ffffff' : '#0b1d2a';
      ctx.stroke();
      if (labels && (sel || v.scale > 0.02)) {
        ctx.fillStyle = '#0b1d2a';
        ctx.fillText(m.discovered ? m.label : '???', sx, sy - 12);
      }
    }
  }

  drawPlayer(ctx: CanvasRenderingContext2D, w: number, h: number, v: MapView, x: number, z: number, facing: number): void {
    const [sx, sy] = this.toScreen(v, w, h, x, z);
    ctx.save();
    ctx.translate(sx, sy);
    // facing: atan2(dirX, dirZ) in world; screen +y is +Z
    ctx.rotate(-facing + Math.PI);
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fillStyle = '#ff4d4d';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.restore();
  }

  drawRoute(ctx: CanvasRenderingContext2D, w: number, h: number, v: MapView, ax: number, az: number, bx: number, bz: number): void {
    const [x0, y0] = this.toScreen(v, w, h, ax, az);
    const [x1, y1] = this.toScreen(v, w, h, bx, bz);
    ctx.save();
    ctx.setLineDash([8, 6]);
    ctx.strokeStyle = '#ff4d4d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }
}
