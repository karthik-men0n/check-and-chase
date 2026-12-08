import { toSq } from '../shared/sim/board.ts';
import { DEFAULT_TIMING, ENEMY_KINDS } from '../shared/sim/config.ts';
import { Simulation, type SimEvent } from '../shared/sim/sim.ts';
import { RULES_VERSION, type ChallengeConfig, type PieceKind } from '../shared/sim/types.ts';

export type TutorialStep = {
  title: string;
  hint: string;
  /** Build a fresh practice board for this step. */
  make(): Simulation;
  /** 'done' to advance, 'retry' to reset the step, or undefined to keep going. */
  check(sim: Simulation, events: SimEvent[]): 'done' | 'retry' | undefined;
  /** Message shown if the step resets. */
  retryHint?: string;
};

const N = 6;
const FROZEN = 10 * 60 * 1000;

const base = (piece: PieceKind, playerSq: number, enemies: ChallengeConfig['enemies']): ChallengeConfig => ({
  rulesVersion: RULES_VERSION,
  challengeId: 'tutorial',
  date: 'tutorial',
  piece,
  size: N,
  seed: 1,
  configId: 'tutorial',
  timing: { ...DEFAULT_TIMING, warnMs: 900 },
  player: { sq: playerSq },
  enemies,
});

/** A square one move away from (2,4) for each piece kind. */
const oneMoveFrom = (kind: PieceKind): number =>
  kind === 'knight' ? toSq(3, 2, N) : kind === 'rook' ? toSq(2, 0, N) : toSq(5, 1, N);

export const tutorialSteps = (piece: PieceKind): TutorialStep[] => {
  const start = toSq(2, 4, N);
  const foe = ENEMY_KINDS[piece][0];
  const steps: TutorialStep[] = [
    {
      title: '1 · Dash',
      hint: 'Tap a highlighted square to dash there.',
      make: () =>
        new Simulation(
          base(piece, start, [
            { id: 0, kind: foe, sq: toSq(piece === 'bishop' ? 0 : 5, 0, N), cycleMs: 1500, startDelayMs: FROZEN, waypoints: [0] },
          ])
        ),
      check: (_sim, ev) => (ev.some((e) => e.type === 'dashLand') ? 'done' : undefined),
    },
    {
      title: '2 · Capture',
      hint: 'Land on the enemy to capture it.',
      make: () =>
        new Simulation(
          base(piece, start, [
            { id: 0, kind: foe, sq: oneMoveFrom(piece), cycleMs: 1500, startDelayMs: FROZEN, waypoints: [0] },
          ])
        ),
      check: (_sim, ev) => (ev.some((e) => e.type === 'capture') ? 'done' : undefined),
    },
    {
      title: '3 · Dodge',
      hint: 'Red shows where it will land and the line it slides along. Get off it before the ring fills!',
      retryHint: 'Caught! Get off the marked square and its path before the ring fills.',
      make: () => {
        // An enemy that can hit the player directly, and whose first move is a chase.
        const enemySq = foe === 'rook' ? toSq(2, 0, N) : foe === 'knight' ? toSq(3, 2, N) : toSq(4, 2, N);
        const sim = new Simulation(
          base(piece, start, [{ id: 0, kind: foe, sq: enemySq, cycleMs: 2400, startDelayMs: 900, waypoints: [enemySq] }])
        );
        sim.enemies[0]!.moveCount = 2;
        return sim;
      },
      check: (sim, ev) => {
        if (ev.some((e) => e.type === 'playerCaptured')) return 'retry';
        if (ev.some((e) => e.type === 'enemyLand') && sim.player.alive) return 'done';
        return undefined;
      },
    },
  ];
  if (piece === 'bishop') {
    steps.push({
      title: '4 · Colour Shift',
      hint: 'Bishops stay on one colour. Use Colour Shift to reach the other half of the board.',
      make: () =>
        new Simulation(
          base(piece, start, [
            { id: 0, kind: foe, sq: toSq(3, 0, N), cycleMs: 1500, startDelayMs: FROZEN, waypoints: [0] },
          ])
        ),
      check: (_sim, ev) => (ev.some((e) => e.type === 'dashLand' && e.kind === 'shift') ? 'done' : undefined),
    });
  }
  return steps;
};
