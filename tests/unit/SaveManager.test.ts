import { describe, expect, it } from 'vitest';
import { SAVE_SCHEMA_VERSION, defaultProgress, defaultSave, sanitizeSave } from '../../src/save/SaveManager';

describe('sanitizeSave (corrupted save recovery)', () => {
  it('returns defaults for garbage', () => {
    for (const raw of [null, undefined, 42, 'x', [], { settings: 'nope' }]) {
      expect(sanitizeSave(raw)).toEqual(defaultSave());
    }
  });

  it('keeps valid fields and drops invalid ones', () => {
    const s = sanitizeSave({
      schemaVersion: 1,
      settings: { quality: 'ultra', cameraSensitivity: 99, showFps: true },
      player: { position: [1, 2, 'x'], rotationY: 0 },
      lastPlayed: 123,
    });
    expect(s.settings.quality).toBe('auto');
    expect(s.settings.cameraSensitivity).toBe(2.5);
    expect(s.settings.showFps).toBe(true);
    expect(s.player).toBeNull();
    expect(s.lastPlayed).toBe(123);
    expect(s.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
  });

  it('migrates a v1 save: keeps settings, marks the position as test-sandbox, adds default progress', () => {
    const s = sanitizeSave({ settings: { quality: 'low', cameraSensitivity: 1.2, showFps: false }, player: { position: [1, 2, 3], rotationY: 1.5 } });
    expect(s.settings.quality).toBe('low');
    expect(s.settings.sound).toBe(true);
    expect(s.settings.weather).toBe('auto');
    expect(s.player).toEqual({ position: [1, 2, 3], rotationY: 1.5, world: 'test' });
    expect(s.progress).toEqual(defaultProgress());
    expect(s.schemaVersion).toBe(2);
  });

  it('round-trips a v2 save with progress', () => {
    const v2 = {
      schemaVersion: 2,
      settings: { quality: 'high', cameraSensitivity: 1, showFps: false, sound: false, weather: 'rain', timeFlow: 'slow', minimap: false },
      player: { position: [-204.4, 1.1, 17], rotationY: -1.6, world: 'brunei' },
      progress: {
        discovered: ['kampong-ayer', 'kampong-ayer', 'omar-ali-saifuddien-mosque'],
        visitedChunks: ['-1_0', '0_0'],
        hours: 30,
        weather: 'cloudy',
        district: 'brunei-muara',
        destination: 'gadong',
      },
      lastPlayed: 5,
    };
    const s = sanitizeSave(v2);
    expect(s.settings).toEqual(v2.settings);
    expect(s.player?.world).toBe('brunei');
    expect(s.progress.discovered).toEqual(['kampong-ayer', 'omar-ali-saifuddien-mosque']);
    expect(s.progress.hours).toBe(6);
    expect(s.progress.weather).toBe('cloudy');
    expect(s.progress.destination).toBe('gadong');
  });

  it('rejects malformed progress fields', () => {
    const s = sanitizeSave({ schemaVersion: 2, progress: { discovered: 'x', visitedChunks: [1, 2], hours: 'noon', weather: 'snow' } });
    expect(s.progress).toEqual(defaultProgress());
  });
});
