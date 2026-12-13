import { isWeatherKind, type WeatherKind } from '../environment/WeatherManager';
import { isQualityLevel, type QualityLevel } from '../performance/QualityManager';
import { Database } from './Database';

export const SAVE_SCHEMA_VERSION = 2;

export type TimeFlow = 'normal' | 'slow' | 'paused';
export type WeatherSetting = 'auto' | WeatherKind;
/** Which world a saved position belongs to (v1 saves were made in the test sandbox). */
export type WorldId = 'brunei' | 'test';

export interface Settings {
  quality: QualityLevel | 'auto';
  cameraSensitivity: number; // multiplier, 0.3..2.5
  showFps: boolean;
  sound: boolean;
  weather: WeatherSetting;
  timeFlow: TimeFlow;
  minimap: boolean;
}

export interface PlayerSave {
  position: [number, number, number];
  rotationY: number;
  world: WorldId;
}

export interface WorldProgress {
  discovered: string[];
  visitedChunks: string[];
  hours: number;
  weather: WeatherKind;
  district: string | null;
  destination: string | null;
}

export interface SaveData {
  schemaVersion: number;
  settings: Settings;
  player: PlayerSave | null;
  progress: WorldProgress;
  lastPlayed: number;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto',
  cameraSensitivity: 1,
  showFps: false,
  sound: true,
  weather: 'auto',
  timeFlow: 'normal',
  minimap: true,
};

export function defaultProgress(): WorldProgress {
  return { discovered: [], visitedChunks: [], hours: 9.5, weather: 'clear', district: null, destination: null };
}

export function defaultSave(): SaveData {
  return { schemaVersion: SAVE_SCHEMA_VERSION, settings: { ...DEFAULT_SETTINGS }, player: null, progress: defaultProgress(), lastPlayed: 0 };
}

const isStrArray = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length < 80);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Validates and migrates any stored value into a well-formed SaveData.
 * Corrupted or unknown fields fall back to defaults instead of crashing (spec 13).
 */
export function sanitizeSave(raw: unknown): SaveData {
  const out = defaultSave();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  // Migrations: v1 had no progress block and its player position was in the test sandbox.
  const version = isNum(r.schemaVersion) ? r.schemaVersion : 1;
  const s = r.settings as Record<string, unknown> | undefined;
  if (s && typeof s === 'object') {
    if (s.quality === 'auto' || isQualityLevel(s.quality)) out.settings.quality = s.quality;
    if (isNum(s.cameraSensitivity)) out.settings.cameraSensitivity = Math.min(2.5, Math.max(0.3, s.cameraSensitivity));
    if (typeof s.showFps === 'boolean') out.settings.showFps = s.showFps;
    if (typeof s.sound === 'boolean') out.settings.sound = s.sound;
    if (s.weather === 'auto' || isWeatherKind(s.weather)) out.settings.weather = s.weather;
    if (s.timeFlow === 'normal' || s.timeFlow === 'slow' || s.timeFlow === 'paused') out.settings.timeFlow = s.timeFlow;
    if (typeof s.minimap === 'boolean') out.settings.minimap = s.minimap;
  }
  const p = r.player as Record<string, unknown> | undefined;
  if (p && typeof p === 'object' && Array.isArray(p.position) && p.position.length === 3 && p.position.every(isNum) && isNum(p.rotationY)) {
    const [x, y, z] = p.position as [number, number, number];
    const world: WorldId = version < 2 ? 'test' : p.world === 'test' ? 'test' : 'brunei';
    out.player = { position: [x, y, z], rotationY: p.rotationY, world };
  }
  const g = r.progress as Record<string, unknown> | undefined;
  if (version >= 2 && g && typeof g === 'object') {
    if (isStrArray(g.discovered, 500)) out.progress.discovered = [...new Set(g.discovered)];
    if (isStrArray(g.visitedChunks, 20000)) out.progress.visitedChunks = [...new Set(g.visitedChunks)];
    if (isNum(g.hours)) out.progress.hours = ((g.hours % 24) + 24) % 24;
    if (isWeatherKind(g.weather)) out.progress.weather = g.weather;
    if (typeof g.district === 'string') out.progress.district = g.district;
    if (typeof g.destination === 'string') out.progress.destination = g.destination;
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
