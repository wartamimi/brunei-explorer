import { isQualityLevel, type QualityLevel } from '../performance/QualityManager';
import { Database } from './Database';

export const SAVE_SCHEMA_VERSION = 1;

export interface Settings {
  quality: QualityLevel | 'auto';
  cameraSensitivity: number; // multiplier, 0.3..2.5
  showFps: boolean;
}

export interface PlayerSave {
  position: [number, number, number];
  rotationY: number;
}

export interface SaveData {
  schemaVersion: number;
  settings: Settings;
  player: PlayerSave | null;
  lastPlayed: number;
}

export const DEFAULT_SETTINGS: Settings = { quality: 'auto', cameraSensitivity: 1, showFps: false };

export function defaultSave(): SaveData {
  return { schemaVersion: SAVE_SCHEMA_VERSION, settings: { ...DEFAULT_SETTINGS }, player: null, lastPlayed: 0 };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Validates and migrates any stored value into a well-formed SaveData.
 * Corrupted or unknown fields fall back to defaults instead of crashing (spec 13).
 */
export function sanitizeSave(raw: unknown): SaveData {
  const out = defaultSave();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  // Future migrations: switch on r.schemaVersion here before field validation.
  const s = r.settings as Record<string, unknown> | undefined;
  if (s && typeof s === 'object') {
    if (s.quality === 'auto' || isQualityLevel(s.quality)) out.settings.quality = s.quality;
    if (isNum(s.cameraSensitivity)) out.settings.cameraSensitivity = Math.min(2.5, Math.max(0.3, s.cameraSensitivity));
    if (typeof s.showFps === 'boolean') out.settings.showFps = s.showFps;
  }
  const p = r.player as Record<string, unknown> | undefined;
  if (p && typeof p === 'object' && Array.isArray(p.position) && p.position.length === 3 && p.position.every(isNum) && isNum(p.rotationY)) {
    const [x, y, z] = p.position as [number, number, number];
    out.player = { position: [x, y, z], rotationY: p.rotationY };
  }
  if (isNum(r.lastPlayed)) out.lastPlayed = r.lastPlayed;
  return out;
}

const KEY = 'save:slot0';

export class SaveManager {
  private readonly db = Database.isAvailable() ? new Database() : null;
  data: SaveData = defaultSave();

  async load(): Promise<SaveData> {
    if (!this.db) return this.data;
    try {
      this.data = sanitizeSave(await this.db.get(KEY));
    } catch (err) {
      console.warn('[SaveManager] load failed, using defaults', err);
      this.data = defaultSave();
    }
    return this.data;
  }

  async save(): Promise<boolean> {
    if (!this.db) return false;
    this.data.lastPlayed = Date.now();
    try {
      await this.db.set(KEY, this.data);
      return true;
    } catch (err) {
      console.warn('[SaveManager] save failed', err);
      return false;
    }
  }
}
