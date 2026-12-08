import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PIECES,
  SIZES,
  VARIANTS,
  Simulation,
  buildChallenge,
  START_SQUARES,
  challengeFor,
  homeSquare,
  replay,
  squareIndex,
  sqColour,
  sqName,
  toSq,
  type ChallengeConfig,
} from './index.ts';
import { botAct } from './bot.ts';

const make = (piece: 'knight' | 'rook' | 'bishop', size: 6 | 8 | 10, variantId = 'steady', seed = 42) =>
  buildChallenge({ challengeId: 't', date: '2026-12-08', piece, size, seed, variantId });

const runBot = (cfg: ChallengeConfig) => {
  const sim = new Simulation(cfg);
  while (sim.status === 'playing') {
    botAct(sim);
    sim.step();
    // The rule that matters most: never two surviving pieces on one square.
    const squares = sim.enemies.filter((e) => e.alive).map((e) => e.sq);
    assert.equal(new Set(squares).size, squares.length, 'enemies overlap');
    if (sim.status === 'playing') assert.ok(!squares.includes(sim.player.sq), 'player shares a square');
  }
  return sim;
};

test('8x8 starting squares match a chess back rank', () => {
  const names = (c: ChallengeConfig) => c.enemies.map((e) => `${e.kind}@${sqName(e.sq, 8)}`).sort();
  const k = make('knight', 8);
  assert.deepEqual(names(k), ['bishop@c8', 'bishop@f8', 'rook@a8', 'rook@h8']);
  assert.equal(sqName(k.player.sq, 8), 'b1');
  // Rook games spread the enemies over ranks 8-5 (see the rook tests below).
  assert.deepEqual(names(make('rook', 8)), ['bishop@c7', 'bishop@e6', 'knight@b5', 'knight@g8']);
  assert.equal(sqName(make('rook', 8).player.sq, 8), 'a1');
  assert.deepEqual(names(make('bishop', 8)), ['knight@b8', 'knight@g8', 'rook@a8', 'rook@h8']);
  assert.equal(sqName(make('bishop', 8).player.sq, 8), 'c1');
});

test('all nine piece/board combinations load, for every variant', () => {
  for (const piece of PIECES)
    for (const size of SIZES)
      for (const v of VARIANTS) {
        const cfg = make(piece, size, v.id);
        assert.equal(cfg.enemies.length, 4);
        assert.equal(new Set(cfg.enemies.map((e) => e.sq)).size, 4);
        for (const e of cfg.enemies) {
          assert.ok(e.cycleMs >= 1200 && e.cycleMs <= 1900, 'cycle in range');
          assert.notEqual(e.kind, piece);
        }
        assert.ok(cfg.timing.warnMs >= 400);
        const sim = new Simulation(cfg);
        assert.ok(sim.dashTargets().length > 0, `${piece} ${size} can move`);
      }
});

test('movement follows piece geometry', () => {
  const sim = new Simulation(make('rook', 8));
  // Rook on a1 with nothing on the a-file or first rank until a8 enemy.
  const t = sim.dashTargets().map((s) => sqName(s, 8)).sort();
  assert.ok(t.includes('a8'), 'rook can capture up the open file');
  assert.ok(t.includes('h1'));
  assert.ok(!t.includes('b2'));
  const kn = new Simulation(make('knight', 8));
  assert.deepEqual(kn.dashTargets().map((s) => sqName(s, 8)).sort(), ['a3', 'c3', 'd2']);
  const bi = new Simulation(make('bishop', 8));
  const bt = bi.dashTargets().map((s) => sqName(s, 8)).sort();
  assert.deepEqual(bt, ['a3', 'b2', 'd2', 'e3', 'f4', 'g5', 'h6']);
});

test('enemies keep moving when the player does nothing', () => {
  for (const piece of PIECES) {
    const sim = new Simulation(make(piece, 10));
    const lands = new Map<number, number>();
    for (let i = 0; i < 600 && sim.status === 'playing'; i++) {
      sim.step();
      for (const ev of sim.drainEvents())
        if (ev.type === 'enemyLand') lands.set(ev.enemyId, (lands.get(ev.enemyId) ?? 0) + 1);
    }
    // 6 seconds of idling: every enemy should have moved at least twice, or the
    // player was already caught (which also proves they move).
    if (sim.status === 'playing') for (const e of sim.enemies) assert.ok((lands.get(e.id) ?? 0) >= 2);
    else assert.equal(sim.status, 'lost');
  }
});

test('each enemy chases on exactly every third move', () => {
  for (const piece of PIECES) {
    const sim = new Simulation(make(piece, 8, 'prowl', 7));
    const counts = new Map<number, number>();
    while (sim.status === 'playing' && sim.tick < 4000) {
      botAct(sim);
      sim.step();
      for (const ev of sim.drainEvents()) {
        if (ev.type !== 'enemyWarn') continue;
        const n = (counts.get(ev.enemyId) ?? 0) + 1;
        counts.set(ev.enemyId, n);
        assert.equal(ev.chase, n % 3 === 0, `enemy ${ev.enemyId} move ${n}`);
      }
    }
  }
});

test('identical config and timed inputs give identical outcomes', () => {
  for (const piece of PIECES)
    for (const size of SIZES) {
      const cfg = make(piece, size, 'crossfire', 99);
      const live = runBot(cfg);
      const a = live.outcome();
      const b = replay(cfg, live.inputs);
      const c = replay(cfg, live.inputs);
      assert.deepEqual(b, a, `${piece} ${size} replay matches live run`);
      assert.deepEqual(c, b);
    }
});

test('restart resets all state', () => {
  const cfg = make('knight', 8);
  const first = runBot(cfg);
  const fresh = new Simulation(cfg);
  assert.equal(fresh.tick, 0);
  assert.equal(fresh.status, 'playing');
  assert.equal(fresh.remaining(), 4);
  assert.equal(fresh.player.sq, cfg.player.sq);
  const again = runBot(cfg);
  assert.deepEqual(again.outcome(), first.outcome());
});

test('landing on an enemy captures it; invalid input does nothing', () => {
  const sim = new Simulation(make('rook', 8));
  const a5 = toSq(0, 3, 8);
  assert.equal(sim.queue('dash', toSq(3, 3, 8)), true); // d5 is not reachable from a1
  sim.step();
  assert.equal(sim.player.moving, null, 'illegal destination ignored');
  assert.equal(sim.queue('dash', a5), true);
  assert.equal(sim.queue('dash', a5), false, 'cannot stack a second input');
  while (sim.player.moving !== null || sim.tick < 2) sim.step();
  assert.equal(sim.player.sq, a5);
  assert.equal(sim.remaining(), 4, 'a5 was empty');
  const b8 = toSq(1, 3, 8); // the knight on b5, next to a5
  assert.equal(sim.enemyAt(b8)?.kind, 'knight');
  while (!sim.canDash()) sim.step();
  assert.equal(sim.queue('dash', b8), true);
  sim.step();
  while (sim.player.moving !== null) sim.step();
  assert.equal(sim.player.sq, b8);
  assert.equal(sim.remaining(), 3, 'landing on the knight captured it');
});

test('bishop players can reach both square colours with Colour Shift', () => {
  const sim = new Simulation(make('bishop', 8));
  const start = sqColour(sim.player.sq, 8);
  const shifts = sim.shiftTargets();
  assert.ok(shifts.length > 0);
  assert.equal(sim.queue('shift', shifts[0]!), true);
  for (let i = 0; i < 40; i++) sim.step();
  assert.notEqual(sqColour(sim.player.sq, 8), start);
  assert.equal(sim.canShift(), false, 'shift is on cooldown');
  assert.ok(new Simulation(make('rook', 8)).shiftTargets().length === 0, 'only bishops shift');
});

test('daily challenge is the same for everyone in a subreddit', () => {
  assert.deepEqual(challengeFor('chess', '2026-12-08', 'knight', 'e4'), challengeFor('chess', '2026-12-08', 'knight', 'e4'));
  assert.notEqual(challengeFor('chess', '2026-12-08', 'knight', 'e4').seed, challengeFor('other', '2026-12-08', 'knight', 'e4').seed);
});

test('balance report: bot win rate per combination (informational)', () => {
  const rows: string[] = [];
  for (const piece of PIECES)
    for (const size of SIZES) {
      let wins = 0;
      let total = 0;
      for (const v of VARIANTS)
        for (let seed = 1; seed <= 8; seed++) {
          total++;
          if (runBot(make(piece, size, v.id, seed)).status === 'won') wins++;
        }
      rows.push(`${piece.padEnd(6)} ${size}x${size}: ${wins}/${total}`);
    }
  console.log(rows.join('\n'));
});

// ------------------------------------------------------------ path captures

/** A board with one enemy forced into a move from `from` to `to`. */
const slideSetup = (kind: 'rook' | 'bishop' | 'knight', from: number, to: number, playerSq: number) => {
  const cfg = make('knight', 8);
  cfg.player = { sq: playerSq };
  cfg.enemies = [{ id: 0, kind, sq: from, cycleMs: 1500, startDelayMs: 600_000, waypoints: [from] }];
  const sim = new Simulation(cfg);
  const e = sim.enemies[0]!;
  e.phase = 'move';
  e.target = to;
  e.phaseStart = 0;
  e.phaseEnd = 24;
  return sim;
};

test('a sliding rook captures the player anywhere on its path', () => {
  const sim = slideSetup('rook', toSq(0, 0, 8), toSq(0, 7, 8), toSq(0, 4, 8));
  const events = [];
  while (sim.status === 'playing') {
    sim.step();
    events.push(...sim.drainEvents());
  }
  assert.equal(sim.status, 'lost');
  assert.equal(sim.enemies[0]!.sq, toSq(0, 4, 8), 'rook stops where it ran the player over');
  const cap = events.find((e) => e.type === 'playerCaptured');
  assert.ok(cap && cap.type === 'playerCaptured' && cap.path === true);
  // It happened mid-move, before the planned arrival.
  assert.ok(sim.endTick < 24);
});

test('a sliding bishop captures along its diagonal too', () => {
  const sim = slideSetup('bishop', toSq(0, 0, 8), toSq(6, 6, 8), toSq(3, 3, 8));
  while (sim.status === 'playing') sim.step();
  assert.equal(sim.status, 'lost');
  assert.equal(sim.enemies[0]!.sq, toSq(3, 3, 8));
});

test('stepping onto a square the slider already passed is safe', () => {
  const sim = slideSetup('rook', toSq(0, 0, 8), toSq(0, 7, 8), toSq(4, 4, 8));
  // Let the rook sweep past a2..a4 (indices 0..2), then put the player on a7 (index 1).
  while (sim.tick < 14) sim.step();
  sim.player.sq = toSq(0, 1, 8);
  while (sim.enemies[0]!.phase === 'move') sim.step();
  assert.equal(sim.status, 'playing');
  assert.equal(sim.enemies[0]!.sq, toSq(0, 7, 8), 'rook completed its move');
});

test('standing ahead of the slider gets you caught when it reaches you', () => {
  const sim = slideSetup('rook', toSq(0, 0, 8), toSq(0, 7, 8), toSq(4, 4, 8));
  while (sim.tick < 5) sim.step();
  sim.player.sq = toSq(0, 6, 8); // ahead of the rook, last square before its target
  while (sim.status === 'playing' && sim.enemies[0]!.phase === 'move') sim.step();
  assert.equal(sim.status, 'lost');
  assert.equal(sim.enemies[0]!.sq, toSq(0, 6, 8));
});

test('knights jump: being between does not count, only the landing square', () => {
  // Knight b8 -> c6 passes "over" b7/c7; the player on b7 is safe.
  const sim = slideSetup('knight', toSq(1, 0, 8), toSq(2, 2, 8), toSq(1, 1, 8));
  while (sim.enemies[0]!.phase === 'move') sim.step();
  assert.equal(sim.status, 'playing');
  assert.equal(sim.enemies[0]!.sq, toSq(2, 2, 8));
});

// ----------------------------------------------------- voted start squares

test('every piece loads on every votable start square (ranks 1-4) on 8x8', () => {
  assert.equal(START_SQUARES.length, 32);
  for (const piece of PIECES)
    for (const name of START_SQUARES) {
      const cfg = challengeFor('chess', '2026-12-08', piece, name);
      assert.equal(cfg.size, 8);
      assert.equal(sqName(cfg.player.sq, 8), name, `${piece} starts on ${name}`);
      assert.ok(!cfg.enemies.some((e) => e.sq === cfg.player.sq));
      const sim = new Simulation(cfg);
      assert.ok(sim.dashTargets().length > 0, `${piece} on ${name} can move`);
      // A few seconds of play must run cleanly from every start.
      for (let i = 0; i < 300 && sim.status === 'playing'; i++) {
        botAct(sim);
        sim.step();
      }
    }
});

test('square names map to the right squares', () => {
  assert.equal(squareIndex('a1'), toSq(0, 7, 8));
  assert.equal(squareIndex('h4'), toSq(7, 4, 8));
  assert.equal(squareIndex('e4'), toSq(4, 4, 8));
  assert.equal(homeSquare('knight'), 'b1');
  assert.equal(homeSquare('rook'), 'a1');
  assert.equal(homeSquare('bishop'), 'c1');
});

test('an invalid voted square falls back to the home square', () => {
  const cfg = challengeFor('chess', '2026-12-08', 'rook', 'e7');
  assert.equal(sqName(cfg.player.sq, 8), 'a1');
});

// ---------------------------------------------------------------- rook games

test('rook games spread enemies: one per rank, no shared files, bishops on both colours', () => {
  for (const seed of [42, 43]) {
    const cfg = make('rook', 8, 'steady', seed);
    const ranks = cfg.enemies.map((e) => Math.floor(e.sq / 8));
    const files = cfg.enemies.map((e) => e.sq % 8);
    assert.equal(new Set(ranks).size, 4, 'no two enemies on one rank');
    assert.equal(new Set(files).size, 4, 'no two enemies on one file');
    assert.ok(ranks.every((y) => y <= 3), 'all enemies on ranks 5-8');
    const bishops = cfg.enemies.filter((e) => e.kind === 'bishop');
    assert.notEqual(sqColour(bishops[0]!.sq, 8), sqColour(bishops[1]!.sq, 8));
  }
  // Odd seeds mirror the layout left-to-right for variety.
  const even = make('rook', 8, 'steady', 42).enemies.map((e) => sqName(e.sq, 8)).sort();
  const odd = make('rook', 8, 'steady', 43).enemies.map((e) => sqName(e.sq, 8)).sort();
  assert.notDeepEqual(even, odd);
  // A rook on any start square never sees two enemies on one line.
  for (const name of START_SQUARES) {
    const cfg = challengeFor('chess', '2026-12-08', 'rook', name);
    const hits = new Simulation(cfg).dashTargets().filter((s) => cfg.enemies.some((e) => e.sq === s));
    assert.ok(hits.length <= 2, `rook on ${name} can reach at most one enemy per direction`);
  }
});

test('other pieces still face a back-rank line', () => {
  for (const piece of ['knight', 'bishop'] as const) {
    const cfg = make(piece, 8);
    assert.ok(cfg.enemies.every((e) => Math.floor(e.sq / 8) === 0));
  }
});

test('enemies are only slightly faster in rook games', () => {
  for (const v of VARIANTS) {
    const rook = make('rook', 8, v.id).enemies.map((e) => e.cycleMs);
    const knight = make('knight', 8, v.id).enemies.map((e) => e.cycleMs);
    rook.forEach((ms, i) => {
      const ratio = ms / knight[i]!;
      assert.ok(ratio >= 0.85 && ratio <= 0.95, `${v.id} enemy ${i}: ${ratio.toFixed(3)}`);
    });
    // Warnings stay the same so dodging is just as readable.
    assert.equal(make('rook', 8, v.id).timing.warnMs, make('knight', 8, v.id).timing.warnMs);
  }
  // Only rook games change.
  assert.deepEqual(
    make('bishop', 8).enemies.map((e) => e.cycleMs),
    make('knight', 8).enemies.map((e) => e.cycleMs)
  );
});
