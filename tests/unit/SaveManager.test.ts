import { describe, expect, it } from 'vitest';
import { SAVE_SCHEMA_VERSION, defaultSave, sanitizeSave } from '../../src/save/SaveManager';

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

  it('accepts a well-formed save', () => {
    const s = sanitizeSave({ settings: { quality: 'low', cameraSensitivity: 1.2, showFps: false }, player: { position: [1, 2, 3], rotationY: 1.5 } });
    expect(s.settings.quality).toBe('low');
    expect(s.player).toEqual({ position: [1, 2, 3], rotationY: 1.5 });
  });
});
