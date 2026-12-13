import type { Interactable } from '../world/TestEnvironment';

/** Finds the nearest interactable in range of the player (spec 9: show INTERACT when near). */
export class InteractionManager {
  constructor(private readonly items: Interactable[]) {}

  nearest(x: number, z: number): Interactable | null {
    let best: Interactable | null = null;
    let bestD = Infinity;
    for (const it of this.items) {
      const d = Math.hypot(it.position.x - x, it.position.z - z);
      if (d <= it.radius && d < bestD) {
        best = it;
        bestD = d;
      }
    }
    return best;
  }
}
