# rubiks-cube-solver-01-run-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Diest34/rubiks-cube-solver-01-run-20261206-redevv/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Diest34/rubiks-cube-solver-01-run-20261206-redevv/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A from-scratch two-phase Rubik's Cube solver for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): one program answers 10 scrambled 3x3x3 cubes in a single run, with a move string per cube that is as short as it can find in the half-turn metric.

## How it works

`main.ts` (Node 22, no dependencies, no network) implements Kociemba's two-phase algorithm from scratch:

- **Phase 1** drives the cube into the subgroup H (corners oriented, edges oriented, UD-slice edges in the slice) with an IDA* search over the 18 moves, guided by BFS pruning tables: twist (2,187), flip (2,048), slice (495), plus the combined Slice×Flip and Slice×Twist tables.
- **Phase 2** solves inside H with the 10 moves (U/D quarter and half turns, R/L/F/B half turns), guided by BFS pruning tables for corner permutation (40,320), UD-edge permutation (40,320) and slice-edge permutation (24).
- Several phase-1 solutions are tried per cube (most promising first) and the shortest combined solution wins. All search budgets are counts of search nodes, never the wall clock, so two runs on the same set write byte-identical outputs.

All tables are built at startup from the cubie model; nothing is shipped as data.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (or `MAKEFUN_INPUT_DIR`), writes `/output/<id>/solution.txt` per cube.

## Practice set

Score **625,505** on the kit's practice set (10 cubes solved, 19–22 moves each, ~6 s for the whole set on one CPU), against the house baseline two-phase 1.0.0 at 585,405 on the same set.

---

<sub>Entered on [make.fun](https://make.fun/?ref=y12bs3e6&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
