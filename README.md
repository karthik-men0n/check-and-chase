# Check & Chase

A real-time chess arcade game for Reddit (Devvit Web). You control one piece;
four enemy pieces never stop moving. **Land on them to capture. Don't let them
land on you.** Always on an 8×8 board. The subreddit votes on tomorrow's
piece and the square it starts on (any square on ranks 1–4, e.g. "Knight on
e4"). Piece and square are tallied separately; ties break by date; with no
votes the piece rotates daily and starts on its home square (b1/a1/c1).

## Layout

| Path | What it is |
|---|---|
| `src/shared/sim/` | Deterministic simulation: movement rules, enemy AI, timing, captures, seeded RNG, replay. Runs on both the client and the server. |
| `src/shared/daily.ts` | Dates, vote resolution, tie-breaking. |
| `src/client/` | Canvas renderer (`render.ts`, implements `GameRenderer` so a Rive renderer can replace it), controls, HUD, tutorial, menus. |
| `src/server/` | Hono server: daily challenge, voting, run tokens + replay verification, leaderboard, share, scheduler, mod menu. |

## Commands

```
npm run test:unit    # simulation + voting tests
npm run test:types   # typecheck
npm run build        # build client + server for Devvit
npm run preview      # play the client in a browser at http://localhost:5199/game.html (unranked, offline)
npm run login        # log in to Reddit's developer platform (you do this yourself)
npm run dev          # devvit playtest on your test subreddit
```

Preview options: `game.html?piece=bishop&square=e4` to try any piece and start square.

## Tuning

- Player and enemy timing: `DEFAULT_TIMING` in `src/shared/sim/config.ts`.
- Enemy pace, warning length and patrol patterns: `VARIANTS` in the same file.
- Votable start squares: `START_SQUARES` in the same file.
- Changing anything that affects outcomes: bump `RULES_VERSION` in `src/shared/sim/types.ts`
  so old run tokens are rejected instead of mis-verified.

## Rules engine notes

- Fixed 10 ms ticks. Each tick resolves: player arrival → enemy arrivals (by id) → win check → player input → enemy phase changes.
- Pieces keep their origin square until a move completes; moves are re-validated on arrival.
- Every third move of each enemy is a chase move, chosen by BFS distance to where the player was when the warning started.
- Rooks and bishops capture on every square they sweep through, not just where they land; knights only where they land.
- Ranked runs: the server issues a token, then replays the submitted inputs and ranks only replays that end in a win.
