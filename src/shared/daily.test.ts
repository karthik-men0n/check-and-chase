import { test } from 'node:test';
import assert from 'node:assert/strict';
import { challengeLabel, emptyTally, nextUtcDate, resolveVotes, utcDate } from './daily.ts';
import { challengeFor, defaultCombo, homeSquare } from './sim/config.ts';

test('the most popular piece and square win', () => {
  const t = emptyTally();
  t.piece.bishop = 5;
  t.piece.rook = 2;
  t.square['e4'] = 3;
  t.square['d2'] = 1;
  assert.deepEqual(resolveVotes(t, '2026-12-09', { piece: 'knight', square: 'b1' }), {
    piece: 'bishop',
    square: 'e4',
    community: true,
  });
});

test('ties resolve deterministically from the date', () => {
  const t = emptyTally();
  t.piece.knight = 3;
  t.piece.rook = 3;
  t.square['a2'] = 2;
  t.square['h3'] = 2;
  const a = resolveVotes(t, '2026-12-09', { piece: 'bishop', square: 'c1' });
  assert.deepEqual(a, resolveVotes(t, '2026-12-09', { piece: 'bishop', square: 'c1' }));
  assert.ok(a.piece === 'knight' || a.piece === 'rook');
  assert.ok(a.square === 'a2' || a.square === 'h3');
  // Across many dates both tied options should win sometimes.
  const pieces = new Set<string>();
  const squares = new Set<string>();
  for (let d = 1; d <= 20; d++) {
    const r = resolveVotes(t, `2026-01-${String(d).padStart(2, '0')}`, { piece: 'bishop', square: 'c1' });
    pieces.add(r.piece);
    squares.add(r.square);
  }
  assert.deepEqual([...pieces].sort(), ['knight', 'rook']);
  assert.deepEqual([...squares].sort(), ['a2', 'h3']);
});

test('voting only a piece keeps the default square, and vice versa', () => {
  const onlyPiece = emptyTally();
  onlyPiece.piece.rook = 1;
  assert.deepEqual(resolveVotes(onlyPiece, '2026-12-09', { piece: 'knight', square: 'b1' }), {
    piece: 'rook',
    square: 'b1',
    community: true,
  });
  const onlySquare = emptyTally();
  onlySquare.square['f3'] = 4;
  assert.equal(resolveVotes(onlySquare, '2026-12-09', { piece: 'knight', square: 'b1' }).square, 'f3');
});

test('no votes falls back to the rotating default on its home square', () => {
  const r = resolveVotes(emptyTally(), '2026-12-09', defaultCombo('2026-12-09'));
  assert.equal(r.community, false);
  assert.deepEqual({ piece: r.piece, square: r.square }, defaultCombo('2026-12-09'));
  const seen = new Set<string>();
  let d = '2026-12-01';
  for (let i = 0; i < 3; i++) {
    const c = defaultCombo(d);
    assert.equal(c.square, homeSquare(c.piece));
    seen.add(c.piece);
    d = nextUtcDate(d);
  }
  assert.equal(seen.size, 3, 'default rotates through all three pieces');
});

test('challenge label reads "Piece on square"', () => {
  assert.equal(challengeLabel(challengeFor('chess', '2026-12-09', 'knight', 'e4')), 'Knight on e4');
});

test('UTC date helpers', () => {
  assert.equal(utcDate(Date.parse('2026-12-08T23:59:59Z')), '2026-12-08');
  assert.equal(nextUtcDate('2026-12-31'), '2027-01-01');
});

test('share notes are cleaned to one short plain line', async () => {
  const { cleanNote } = await import('./share.ts');
  assert.equal(cleanNote('  took the <b>rook</b>\nthen   ran  '), 'took the brook/b then ran');
  assert.equal(cleanNote(42), '');
  assert.equal(cleanNote('x'.repeat(300)).length, 140);
});
