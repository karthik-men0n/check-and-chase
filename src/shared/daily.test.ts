import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTally, nextUtcDate, resolveVotes, utcDate } from './daily.ts';
import { defaultCombo } from './sim/config.ts';

test('votes resolve to the most popular option', () => {
  const t = emptyTally();
  t.piece.bishop = 5;
  t.piece.rook = 2;
  t.size['10'] = 3;
  assert.deepEqual(resolveVotes(t, '2026-12-09', { piece: 'knight', size: 8 }), {
    piece: 'bishop',
    size: 10,
    community: true,
  });
});

test('ties resolve deterministically from the date', () => {
  const t = emptyTally();
  t.piece.knight = 3;
  t.piece.rook = 3;
  const a = resolveVotes(t, '2026-12-09', { piece: 'bishop', size: 8 });
  const b = resolveVotes(t, '2026-12-09', { piece: 'bishop', size: 8 });
  assert.deepEqual(a, b);
  assert.ok(a.piece === 'knight' || a.piece === 'rook');
  // Across many dates both tied options should win sometimes.
  const winners = new Set<string>();
  for (let d = 1; d <= 20; d++) winners.add(resolveVotes(t, `2026-01-${String(d).padStart(2, '0')}`, { piece: 'bishop', size: 8 }).piece);
  assert.deepEqual([...winners].sort(), ['knight', 'rook']);
});

test('no votes falls back to the rotating default', () => {
  const r = resolveVotes(emptyTally(), '2026-12-09', defaultCombo('2026-12-09'));
  assert.equal(r.community, false);
  assert.deepEqual({ piece: r.piece, size: r.size }, defaultCombo('2026-12-09'));
  const seen = new Set<string>();
  let d = '2026-12-01';
  for (let i = 0; i < 9; i++) {
    const c = defaultCombo(d);
    seen.add(`${c.piece}${c.size}`);
    d = nextUtcDate(d);
  }
  assert.equal(seen.size, 9, 'default rotates through all nine combinations');
});

test('UTC date helpers', () => {
  assert.equal(utcDate(Date.parse('2026-12-08T23:59:59Z')), '2026-12-08');
  assert.equal(nextUtcDate('2026-12-31'), '2027-01-01');
});
