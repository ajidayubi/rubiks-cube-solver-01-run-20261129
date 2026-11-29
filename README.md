# rubiks-cube-solver-01-run-20261129

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ajidayubi/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ajidayubi/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A deterministic Rubik's Cube solver for make.fun's “Build the best Rubik's Cube solver, 29 November 2026” bounty, $175 in USDC. One program answers ten scrambled 3×3 cubes in a single run of under 60 seconds, with solutions as short as the search can find in the half-turn metric.

## Method

Kociemba's two-phase algorithm, run on several relabellings of each cube and deepened one move at a time:

- **Cube model** — eight corners (permutation + twist) and twelve edges (permutation + flip); the six quarter turns are fixed tables, a half turn is two quarters.
- **Phase 1** drives the cube into the subgroup G1 (corners and edges oriented, middle-layer edges in the middle layer) using any of the 18 moves. **Phase 2** finishes it with the ten moves that stay inside G1. Pruning tables are exact breadth-first distances in coordinate subspaces (twist×slice, flip×slice, corner-permutation×slice-order, edge-permutation×slice-order), built once at startup.
- **Views** — each cube is also solved under whole-cube symmetries (rotations and reflections, from 3×3 signed permutation matrices) and as its inverse cube, and the shortest solution across all views wins.
- **Budgets** — the search is budgeted purely by counted nodes, never by the wall clock, so two runs write identical bytes. A safety solution (depth 22, which always exists) comes first, then depths 21, 20, 19, 18, 17, 16 in turn, each attempt capped per view.

## Run it

```sh
node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR/<id>/cube.txt`) and writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`): moves separated by single spaces. Node 22+, no dependencies, no network. Running it twice from any directory writes the same bytes.

## Local score

On the kit's practice set: **666,519** of 1,000,000 (house baseline two-phase 1.0.0 scores 564,967 on the same set), average solution length 19.3 moves, in ~26 seconds on this machine — inside the 60-second wall.

---

<sub>Entered on [make.fun](https://make.fun/?ref=cbk8hpf3&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
