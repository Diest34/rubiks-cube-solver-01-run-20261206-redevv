// Rubik's Cube solver for make.fun — rubiks-cube-solver-01-run-20261206.
//
// A from-scratch two-phase solver (Kociemba-style), written for this entry.
// Phase 1 drives the cube into the subgroup H (corners oriented, edges
// oriented, UD-slice edges in the slice) with an IDA* search over 18 moves
// guided by three BFS pruning tables (twist 2187, flip 2048, slice 495).
// Phase 2 solves inside H with the 10 moves U/D quarter+half and R/L/F/B
// half turns, guided by three BFS pruning tables (corner permutation 40320,
// UD-edge permutation 40320, slice-edge permutation 24). Several phase-1
// solutions are tried and the shortest combined solution wins.
//
// Determinism: every budget is a count of search nodes, never a wall clock,
// so two runs on the same set write byte-identical outputs. No network, no
// files outside /bot, /input, /output, /tmp, no environment reads.
//
// Usage: node /bot/main.ts — reads /input/<id>/cube.txt (or
// MAKEFUN_INPUT_DIR), writes /output/<id>/solution.txt (or
// MAKEFUN_OUTPUT_DIR).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B. A move is face*3 + power (0 quarter, 1 half, 2 counter).
// The six quarter-turn cubie transforms below are the competition's cube
// spec (cubejs-derived): cp/co for the 8 corners, ep/eo for the 12 edges.
const FACES = 'URFDLB';
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7;
const FR = 8, FL = 9, BL = 10, BR = 11;

const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet positions (Kociemba order U,R,F,D,L,B, 9 each) of each cubie.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B

function solvedCubie() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Apply one quarter-turn of `face` to a cubie state, in place on copies.
function turnFace(c, face) {
  const b = BASIC[face];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[b.cp[i]]; co[i] = (c.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[b.ep[i]]; eo[i] = (c.eo[b.ep[i]] + b.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

export function applyMoves(c, moves) {
  const out = { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
  for (const m of moves) {
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) turnFace(out, (m / 3) | 0);
  }
  return out;
}

export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet string -> cubie state (the competition's cube spec), or null.
export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ------------------------------------------------------------ coordinate math
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

export function permIndex(arr) {
  let idx = 0;
  for (let i = 0; i < arr.length; i++) {
    let cnt = 0;
    for (let j = i + 1; j < arr.length; j++) if (arr[j] < arr[i]) cnt++;
    idx += cnt * FACT[arr.length - 1 - i];
  }
  return idx;
}

function unpermIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const fac = FACT[n - 1 - i];
    const q = (idx / fac) | 0;
    idx -= q * fac;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}

function comb(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

export const twistOf = (co) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; };
export const flipOf = (eo) => { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + eo[i]; return v; };

// Combination rank of the positions holding the 4 slice edges (pieces 8..11).
export function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return comb(pos[0], 1) + comb(pos[1], 2) + comb(pos[2], 3) + comb(pos[3], 4);
}

// ------------------------------------------------------- move + pruning tables
// All tables are built once at startup from the cubie model above.

function buildTwistMove() {
  const tab = new Array(2187);
  for (let idx = 0; idx < 2187; idx++) {
    let tmp = idx;
    const co = new Array(8).fill(0);
    for (let i = 6; i >= 0; i--) { co[i] = tmp % 3; tmp = (tmp / 3) | 0; }
    let s = 0;
    for (let i = 0; i < 7; i++) s += co[i];
    co[7] = (3 - (s % 3)) % 3;
    const row = new Array(18);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0, times = (m % 3) + 1;
      let c2 = co;
      for (let k = 0; k < times; k++) {
        const b = BASIC[face];
        const nc = new Array(8);
        for (let i = 0; i < 8; i++) nc[i] = (c2[b.cp[i]] + b.co[i]) % 3;
        c2 = nc;
      }
      row[m] = twistOf(c2);
    }
    tab[idx] = row;
  }
  return tab;
}

function buildFlipMove() {
  const tab = new Array(2048);
  for (let idx = 0; idx < 2048; idx++) {
    let tmp = idx;
    const eo = new Array(12).fill(0);
    for (let i = 10; i >= 0; i--) { eo[i] = tmp % 2; tmp = (tmp / 2) | 0; }
    let s = 0;
    for (let i = 0; i < 11; i++) s += eo[i];
    eo[11] = s % 2;
    const row = new Array(18);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0, times = (m % 3) + 1;
      let e2 = eo;
      for (let k = 0; k < times; k++) {
        const b = BASIC[face];
        const ne = new Array(12);
        for (let i = 0; i < 12; i++) ne[i] = (e2[b.ep[i]] + b.eo[i]) % 2;
        e2 = ne;
      }
      row[m] = flipOf(e2);
    }
    tab[idx] = row;
  }
  return tab;
}

function buildSliceMove() {
  const tab = new Array(495);
  for (let idx = 0; idx < 495; idx++) {
    // Unrank the combination: positions of the slice pieces.
    let rem = idx;
    const pos = [0, 0, 0, 0];
    for (let k = 4; k >= 1; k--) {
      let p = k - 1;
      while (comb(p + 1, k) <= rem) p++;
      pos[k - 1] = p;
      rem -= comb(p, k);
    }
    const ep = new Array(12);
    const others = [0, 1, 2, 3, 4, 5, 6, 7];
    const slices = [8, 9, 10, 11];
    let oi = 0, si = 0;
    for (let i = 0; i < 12; i++) {
      if (pos.includes(i)) ep[i] = slices[si++];
      else ep[i] = others[oi++];
    }
    const row = new Array(18);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0, times = (m % 3) + 1;
      let e2 = ep;
      for (let k = 0; k < times; k++) {
        const b = BASIC[face];
        const ne = new Array(12);
        for (let i = 0; i < 12; i++) ne[i] = e2[b.ep[i]];
        e2 = ne;
      }
      row[m] = sliceOf(e2);
    }
    tab[idx] = row;
  }
  return tab;
}

// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (move numbers).
export const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function buildCpMove() {
  const tab = new Array(40320);
  for (let idx = 0; idx < 40320; idx++) {
    const cp = unpermIndex(idx, 8);
    const row = new Array(10);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2_MOVES[mi];
      const face = (m / 3) | 0, times = (m % 3) + 1;
      let c2 = cp;
      for (let k = 0; k < times; k++) {
        const b = BASIC[face];
        const nc = new Array(8);
        for (let i = 0; i < 8; i++) nc[i] = c2[b.cp[i]];
        c2 = nc;
      }
      row[mi] = permIndex(c2);
    }
    tab[idx] = row;
  }
  return tab;
}

function buildEp8Move() {
  const tab = new Array(40320);
  for (let idx = 0; idx < 40320; idx++) {
    const ep = unpermIndex(idx, 8).concat([8, 9, 10, 11]);
    const row = new Array(10);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2_MOVES[mi];
      const face = (m / 3) | 0, times = (m % 3) + 1;
      let e2 = ep;
      for (let k = 0; k < times; k++) {
        const b = BASIC[face];
        const ne = new Array(12);
        for (let i = 0; i < 12; i++) ne[i] = e2[b.ep[i]];
        e2 = ne;
      }
      row[mi] = permIndex(e2.slice(0, 8));
    }
    tab[idx] = row;
  }
  return tab;
}

function buildSp4Move() {
  const tab = new Array(24);
  for (let idx = 0; idx < 24; idx++) {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(unpermIndex(idx, 4).map((v) => v + 8));
    const row = new Array(10);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2_MOVES[mi];
      const face = (m / 3) | 0, times = (m % 3) + 1;
      let e2 = ep;
      for (let k = 0; k < times; k++) {
        const b = BASIC[face];
        const ne = new Array(12);
        for (let i = 0; i < 12; i++) ne[i] = e2[b.ep[i]];
        e2 = ne;
      }
      row[mi] = permIndex(e2.slice(8).map((v) => v - 8));
    }
    tab[idx] = row;
  }
  return tab;
}

// BFS depths from the solved coordinate; -1 stays unreachable (never
// occurs for states a real search meets; treated as a large depth).
// `start` is the solved value of the coordinate (0 except the slice, whose
// solved combination {8,9,10,11} ranks 494).
function bfsPrune(moveTab, size, moveCount, start) {
  const depth = new Int8Array(size).fill(-1);
  depth[start] = 0;
  const queue = [start];
  for (let h = 0; h < queue.length; h++) {
    const cur = queue[h];
    const d = depth[cur] + 1;
    const row = moveTab[cur];
    for (let mi = 0; mi < moveCount; mi++) {
      const nx = row[mi];
      if (depth[nx] === -1) { depth[nx] = d; queue.push(nx); }
    }
  }
  return depth;
}

export const twistMove = buildTwistMove();
export const flipMove = buildFlipMove();
export const sliceMove = buildSliceMove();
export const cpMove = buildCpMove();
export const ep8Move = buildEp8Move();
export const sp4Move = buildSp4Move();
export const twistPrun = bfsPrune(twistMove, 2187, 18, 0);
export const flipPrun = bfsPrune(flipMove, 2048, 18, 0);
export const slicePrun = bfsPrune(sliceMove, 495, 18, 494);
export const cpPrun = bfsPrune(cpMove, 40320, 10, 0);
export const ep8Prun = bfsPrune(ep8Move, 40320, 10, 0);
export const sp4Prun = bfsPrune(sp4Move, 24, 10, 0);

// Combined phase-1 pruning tables (Kociemba's SliceFlip / SliceTwist):
// BFS over (slice, flip) and (slice, twist) pairs from the solved pair.
// Far stronger than the three single tables apart, which is what makes a
// depth-12 phase-1 enumeration cheap.
function buildPairPrun(otherMove, otherSize, otherSolved) {
  const N = 495 * otherSize;
  const depth = new Int8Array(N).fill(-1);
  const start = 494 * otherSize + otherSolved;
  depth[start] = 0;
  const queue = [start];
  for (let h = 0; h < queue.length; h++) {
    const cur = queue[h];
    const s = (cur / otherSize) | 0, o = cur % otherSize;
    const d = depth[cur] + 1;
    for (let m = 0; m < 18; m++) {
      const nx = sliceMove[s][m] * otherSize + otherMove[o][m];
      if (depth[nx] === -1) { depth[nx] = d; queue.push(nx); }
    }
  }
  return depth;
}
const sliceFlipPrun = buildPairPrun(flipMove, 2048, 0);
const sliceTwistPrun = buildPairPrun(twistMove, 2187, 0);

const h1 = (t, f, s) => {
  const a = twistPrun[t], b = flipPrun[f], c = slicePrun[s];
  const d = sliceFlipPrun[s * 2048 + f], e = sliceTwistPrun[s * 2187 + t];
  // -1 marks a pair no cube reaches; it never occurs in a real search.
  return Math.max(a, b, c, d < 0 ? 0 : d, e < 0 ? 0 : e);
};
const h2 = (cp, ep, sp) => Math.max(cpPrun[cp], ep8Prun[ep], sp4Prun[sp]);

// ------------------------------------------------------------ search budgets
// Node counts only — never the clock — so runs are byte-identical.
const P1_SOLUTIONS_PER_DEPTH = 200;
const P1_NODE_BUDGET = 10000000;
const P2_NODE_BUDGET_PER_CALL = 5000000;
const P2_NODE_BUDGET_PER_CUBE = 80000000;
const P1_MAX_DEPTH = 14;

// Phase 1: enumerate solutions of exactly `maxDepth` moves (up to cap).
export function phase1Enumerate(t0, f0, s0, maxDepth, cap, nodeBudget) {
  const sols = [];
  let nodes = 0;
  const seq = new Array(maxDepth);
  const dfs = (t, f, s, depth, prevFace) => {
    if (sols.length >= cap || nodes > nodeBudget) return;
    nodes++;
    if (h1(t, f, s) > maxDepth - depth) return;
    if (depth === maxDepth) {
      if (t === 0 && f === 0 && s === 494) sols.push(seq.slice(0, depth));
      return;
    }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace !== -1 && OPP[face] === prevFace && face < prevFace) continue;
      seq[depth] = m;
      dfs(twistMove[t][m], flipMove[f][m], sliceMove[s][m], depth + 1, face);
      if (sols.length >= cap || nodes > nodeBudget) return;
    }
  };
  dfs(t0, f0, s0, 0, -1);
  return sols;
}

// Phase 2: shortest solution up to maxDepth moves (IDA*), or null.
// Returns { moves, nodes } so the caller can budget work deterministically.
export let lastP2Nodes = 0;
export function phase2Solve(cp0, ep0, sp0, maxDepth, nodeBudget) {
  const start = h2(cp0, ep0, sp0);
  if (start > maxDepth) { lastP2Nodes = 0; return null; }
  let nodes = 0;
  for (let limit = start; limit <= maxDepth; limit++) {
    const seq = new Array(limit);
    let found = null;
    const dfs = (cp, ep, sp, depth, prevFace) => {
      if (found !== null || nodes > nodeBudget) return;
      nodes++;
      if (h2(cp, ep, sp) > limit - depth) return;
      if (depth === limit) {
        if (cp === 0 && ep === 0 && sp === 0) found = seq.slice(0, depth);
        return;
      }
      for (let mi = 0; mi < 10; mi++) {
        const face = (P2_MOVES[mi] / 3) | 0;
        if (face === prevFace) continue;
        if (prevFace !== -1 && OPP[face] === prevFace && face < prevFace) continue;
        seq[depth] = mi;
        dfs(cpMove[cp][mi], ep8Move[ep][mi], sp4Move[sp][mi], depth + 1, face);
        if (found !== null || nodes > nodeBudget) return;
      }
    };
    dfs(cp0, ep0, sp0, 0, -1);
    if (found !== null) { lastP2Nodes = nodes; return { moves: found, nodes }; }
    if (nodes > nodeBudget) { lastP2Nodes = nodes; return null; }
  }
  lastP2Nodes = nodes;
  return null;
}

// Solve one cube; returns the move-number list (empty when unsolved).
export function solveCube(facelets) {
  const cube = fromFacelets(facelets);
  if (cube === null) return [];
  const t0 = twistOf(cube.co), f0 = flipOf(cube.eo), s0 = sliceOf(cube.ep);
  const dMin = h1(t0, f0, s0);
  let best = null;
  let p2Nodes = 0;
  for (let d1 = dMin; d1 <= P1_MAX_DEPTH; d1++) {
    const sols = phase1Enumerate(t0, f0, s0, d1, P1_SOLUTIONS_PER_DEPTH, P1_NODE_BUDGET);
    // Try the most promising phase-1 solutions first (smallest phase-2
    // lower bound), so the node budget is spent where it pays off.
    const ranked = sols.map((s1) => {
      const mid = applyMoves(cube, s1);
      const cp0 = permIndex(mid.cp);
      const ep0 = permIndex(mid.ep.slice(0, 8));
      const sp0 = permIndex(mid.ep.slice(8).map((v) => v - 8));
      return { s1, cp0, ep0, sp0, bound: h2(cp0, ep0, sp0) };
    }).sort((a, b) => a.bound - b.bound);
    for (const { s1, cp0, ep0, sp0, bound } of ranked) {
      const maxP2 = best === null ? 18 : best.length - 1 - d1;
      if (maxP2 < bound) continue;
      const left = P2_NODE_BUDGET_PER_CUBE - p2Nodes;
      if (left <= 0) break;
      const r = phase2Solve(cp0, ep0, sp0, maxP2, Math.min(P2_NODE_BUDGET_PER_CALL, left));
      p2Nodes += lastP2Nodes;
      const s2 = r === null ? null : r.moves;
      if (s2 !== null) {
        const total = s1.concat(s2.map((mi) => P2_MOVES[mi]));
        if (best === null || total.length < best.length) best = total;
      }
    }
    if (best !== null && best.length <= d1 + 1) break;
    if (p2Nodes >= P2_NODE_BUDGET_PER_CUBE) break;
    if (sols.length === 0 && d1 >= dMin + 1) {
      // Deeper phase-1 depths rarely help once two depths gave nothing;
      // keep going only while the first depths produced candidates.
      if (best !== null) break;
    }
  }
  if (best !== null) return best;
  // Last resort: one deeper phase-1 pass with a generous phase-2 budget.
  const sols = phase1Enumerate(t0, f0, s0, P1_MAX_DEPTH + 1, 8, P1_NODE_BUDGET);
  for (const s1 of sols) {
    const mid = applyMoves(cube, s1);
    const r2 = phase2Solve(
      permIndex(mid.cp),
      permIndex(mid.ep.slice(0, 8)),
      permIndex(mid.ep.slice(8).map((v) => v - 8)),
      18,
      P2_NODE_BUDGET_PER_CALL,
    );
    if (r2 !== null) return s1.concat(r2.moves.map((mi) => P2_MOVES[mi]));
  }
  return [];
}

// --------------------------------------------------------------------- driver
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(INPUT_DIR).sort().filter((d) => /^i\d+$/.test(d));
for (const id of ids) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}

export const TABLES = { twistMove, flipMove, sliceMove, cpMove, ep8Move, sp4Move, twistPrun, flipPrun, slicePrun, cpPrun, ep8Prun, sp4Prun };
