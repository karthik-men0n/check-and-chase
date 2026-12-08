import { between, destinations, CAPTURABLE, EMPTY, BLOCKED, moveDistances, sqColour } from './board.ts';
import type { Simulation } from './sim.ts';

/**
 * Simple automated player used by tests and balance checks. It is not part of
 * the game and is never used to claim a challenge is solvable.
 */
export const botAct = (sim: Simulation): void => {
  if (!sim.canDash()) return;
  const size = sim.size;
  const danger = new Set<number>();
  for (const e of sim.enemies) {
    if (!e.alive) continue;
    if (e.target >= 0) {
      danger.add(e.target);
      if (e.kind !== 'knight') for (const s of between(e.sq, e.target, size)) danger.add(s);
    }
    // Squares this enemy could hit on its next move.
    const nextIsChase = (e.moveCount + 1) % 3 === 0 && e.phase !== 'warn' && e.phase !== 'move';
    if (nextIsChase) {
      for (const s of destinations(e.kind, e.sq, size, (q) =>
        sim.enemies.some((o) => o.alive && o !== e && o.sq === q) ? BLOCKED : EMPTY
      ))
        danger.add(s);
    }
  }
  const targets = sim.dashTargets();
  const captures = targets.filter((s) => sim.enemyAt(s) && !danger.has(s));
  if (captures.length > 0) {
    sim.queue('dash', captures[0]!);
    return;
  }
  const safe = targets.filter((s) => !danger.has(s));
  const alive = sim.enemies.filter((e) => e.alive);
  const enemyBlocked = (s: number): boolean => alive.some((e) => e.sq === s);
  // Distance from each square to the nearest catchable enemy.
  let bestSq = -1;
  let bestScore = Infinity;
  const dists = alive
    .filter((e) => sim.config.piece !== 'bishop' || sqColour(e.sq, size) === sqColour(sim.player.sq, size))
    .map((e) => moveDistances(sim.player.kind, e.sq, size, (s) => s !== e.sq && enemyBlocked(s)));
  if (dists.length === 0 && sim.canShift()) {
    const shifts = sim.shiftTargets().filter((s) => !danger.has(s));
    if (shifts.length > 0) {
      sim.queue('shift', shifts[0]!);
      return;
    }
  }
  for (const s of safe) {
    let score = 50;
    for (const d of dists) if (d[s]! >= 0) score = Math.min(score, d[s]!);
    if (score < bestScore) {
      bestScore = score;
      bestSq = s;
    }
  }
  const here = danger.has(sim.player.sq);
  if (bestSq >= 0 && (here || bestScore <= 2)) sim.queue('dash', bestSq);
  void CAPTURABLE;
};
