import * as THREE from 'three';

/**
 * Real ground colour from a cloud-free Sentinel-2 composite (scripts/pipeline/s2_*.py):
 * one small WebP per land chunk, streamed alongside the chunk geometry.
 *
 * The images live in a single toroidal texture: chunk (cx, cz) always occupies slot
 * (cx mod N, cz mod N), so the terrain shader samples it straight from world position
 * (uv = worldXZ / (N * chunkSize), RepeatWrapping) and neighbouring chunks filter into each
 * other without seams. N must exceed the streaming window (High: about 9 chunks across).
 * Alpha marks slots that hold the right chunk; the shader falls back to the procedural
 * ground where it is 0 (not loaded yet, or no image for that chunk).
 */
export class SatelliteLayer {
  static readonly SLOTS = 16;
  readonly texture: THREE.DataTexture;
  /** 1 / (SLOTS * chunkSize): world metres -> texture uv. */
  readonly uvScale: number;
  private readonly owner: (string | null)[];
  private readonly wanted = new Set<string>();
  private readonly loading = new Set<string>();
  private readonly queue: { key: string; cx: number; cz: number; bmp: ImageBitmap }[] = [];
  private readonly clear: THREE.DataTexture;
  private readonly pos = new THREE.Vector2();
  private renderer: THREE.WebGLRenderer | null = null;
  private failed = 0;
  private disposed = false;

  constructor(
    private readonly baseUrl: string,
    private readonly tile: number,
    chunkSize: number,
    private readonly has: (cx: number, cz: number) => boolean,
    anisotropy = 1,
  ) {
    const n = SatelliteLayer.SLOTS * tile;
    this.texture = new THREE.DataTexture(new Uint8Array(n * n * 4), n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.wrapS = this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.anisotropy = anisotropy;
    this.texture.needsUpdate = true;
    this.texture.name = 'satellite';
    this.clear = new THREE.DataTexture(new Uint8Array(tile * tile * 4), tile, tile);
    this.clear.needsUpdate = true;
    this.uvScale = 1 / (SatelliteLayer.SLOTS * chunkSize);
    this.owner = new Array<string | null>(SatelliteLayer.SLOTS * SatelliteLayer.SLOTS).fill(null);
  }

  setRenderer(r: THREE.WebGLRenderer): void {
    this.renderer = r;
  }

  private slot(cx: number, cz: number): number {
    const n = SatelliteLayer.SLOTS;
    return (((cz % n) + n) % n) * n + (((cx % n) + n) % n);
  }

  /** A chunk became visible (any LOD): make sure its image is (being) placed in its slot. */
  want(cx: number, cz: number): void {
    const key = `${cx}_${cz}`;
    this.wanted.add(key);
    const s = this.slot(cx, cz);
    if (this.owner[s] === key || this.loading.has(key)) return;
    if (this.owner[s] !== null) this.blank(s);
    if (!this.has(cx, cz) || this.failed > 20) return;
    this.loading.add(key);
    void this.fetch(key, cx, cz);
  }

  /** A chunk was unloaded. Its slot keeps the image until another chunk claims the slot. */
  drop(cx: number, cz: number): void {
    this.wanted.delete(`${cx}_${cz}`);
  }

  private async fetch(key: string, cx: number, cz: number): Promise<void> {
    try {
      const res = await fetch(new URL(`${this.baseUrl}${key}.webp`, document.baseURI).href);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      if (this.disposed) {
        bmp.close();
        return;
      }
      this.queue.push({ key, cx, cz, bmp });
    } catch (e) {
      this.failed++;
      this.loading.delete(key);
      console.warn(`[Satellite] ${key} unavailable`, e);
    }
  }

  private blank(s: number): void {
    this.owner[s] = null;
    this.upload(this.clear, s, true);
  }

  private upload(src: THREE.Texture, s: number, mips: boolean): void {
    const r = this.renderer;
    if (!r) return;
    const n = SatelliteLayer.SLOTS;
    this.pos.set((s % n) * this.tile, Math.floor(s / n) * this.tile);
    // Rebuild the mip chain only on the last copy of a frame.
    this.texture.mipmapsAutoUpdate = mips;
    r.copyTextureToTexture(src, this.texture, null, this.pos);
    this.texture.mipmapsAutoUpdate = true;
  }

  /** Copy decoded images into the texture: a few per frame to avoid hitches. */
  update(maxPerFrame = 3): void {
    if (!this.renderer || this.queue.length === 0) return;
    let left = Math.min(maxPerFrame, this.queue.length);
    while (left-- > 0) {
      const job = this.queue.shift()!;
      this.loading.delete(job.key);
      const s = this.slot(job.cx, job.cz);
      if (this.wanted.has(job.key)) {
        const src = new THREE.Texture(job.bmp);
        this.upload(src, s, left === 0 || this.queue.length === 0);
        src.dispose();
        this.owner[s] = job.key;
      }
      job.bmp.close();
    }
  }

  /** Number of chunk images currently placed. */
  get loadedCount(): number {
    return this.owner.reduce((n, o) => n + (o ? 1 : 0), 0);
  }

  dispose(): void {
    this.disposed = true;
    for (const q of this.queue) q.bmp.close();
    this.queue.length = 0;
    this.texture.dispose();
    this.clear.dispose();
  }
}
