import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface AssetLoadError {
  url: string;
  message: string;
}

/**
 * Central loader with caching, progress, and failure recovery (spec 20: "Game can recover
 * from asset loading errors"). A failed asset resolves to `null` and is reported via
 * `onError`, never as an uncaught rejection; callers supply a fallback.
 */
export class AssetManager {
  readonly manager = new THREE.LoadingManager();
  private readonly gltfLoader: GLTFLoader;
  private readonly cache = new Map<string, Promise<GLTF | null>>();
  readonly errors: AssetLoadError[] = [];
  onError?: (e: AssetLoadError) => void;
  onProgress?: (loaded: number, total: number) => void;

  constructor(private readonly baseUrl: string = import.meta.env.BASE_URL) {
    this.gltfLoader = new GLTFLoader(this.manager);
    this.manager.onProgress = (_url, loaded, total) => this.onProgress?.(loaded, total);
  }

  resolve(path: string): string {
    if (/^(https?:)?\/\//.test(path) || path.startsWith('data:')) return path;
    return `${this.baseUrl.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
  }

  /** Load a GLB/GLTF; resolves null on failure (with retries for transient network errors). */
  loadGLTF(path: string, retries = 1): Promise<GLTF | null> {
    const url = this.resolve(path);
    const cached = this.cache.get(url);
    if (cached) return cached;
    const attempt = (left: number): Promise<GLTF | null> =>
      this.gltfLoader.loadAsync(url).catch((err: unknown) => {
        if (left > 0) return attempt(left - 1);
        const e: AssetLoadError = { url, message: err instanceof Error ? err.message : String(err) };
        this.errors.push(e);
        this.onError?.(e);
        this.cache.delete(url); // allow a later retry
        return null;
      });
    const p = attempt(retries);
    this.cache.set(url, p);
    return p;
  }

  /** Reads public/assets/manifest.json so we only request assets that actually exist. */
  async loadManifest(): Promise<Record<string, { path: string }>> {
    try {
      const res = await fetch(this.resolve('assets/manifest.json'), { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { assets?: Record<string, { path: string }> };
      return json.assets ?? {};
    } catch (err) {
      const e = { url: 'assets/manifest.json', message: err instanceof Error ? err.message : String(err) };
      this.errors.push(e);
      this.onError?.(e);
      return {};
    }
  }
}
