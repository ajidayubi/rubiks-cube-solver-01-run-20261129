// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261129.
//
// Method: Kociemba's two-phase algorithm, run on many relabellings of the
// cube (whole-cube symmetries and the inverse cube), with iterative
// deepening on the total depth, so the first solution found at a depth is
// the shortest two-phase solution for that view. The search is budgeted
// purely by counted nodes: no wall clock, no environment, no randomness,
// so two runs write identical bytes. Pruning tables are exact
// breadth-first distances in coordinate subspaces, built once at startup.
//
// Cube model: eight corners (permutation + twist 0..2) and twelve edges
// (permutation + flip 0..1). Corners URF UFL ULB UBR DFR DLF DBL DRB are
// 0..7; edges UR UF UL UB DR DF DL DB FR FL BL BR are 0..11. A move
// number is face*3 + power (0 quarter, 1 half, 2 counter-quarter) with
// faces in U R F D L B order. Facelet strings use Kociemba's order.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// The six quarter turns, as cubie tables: for each slot, which cubie moves
// there and how its orientation changes. (The kit's cube definition.)
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// Facelet indices of each corner slot (three facelets) and edge slot (two).
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Compose two cubie moves: apply a, then b.
function composeMove(a, b) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const ID_MOVE = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
// The 18 moves: move m is face (m/3) turned (m%3)+1 quarter turns.
const MOVE = [];
for (let f = 0; f < 6; f++) {
  let cur = ID_MOVE;
  for (let p = 0; p < 3; p++) { cur = composeMove(cur, BASIC[f]); MOVE[f * 3 + p] = cur; }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A cube is {cp, co, ep, eo} arrays. Solved cube factory.
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }
// Apply move m to cube c in place (c * move).
function applyMove(c, m) {
  const mv = MOVE[m];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = mv.cp[i]; cp[i] = c.cp[f]; co[i] = (c.co[f] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = mv.ep[i]; ep[i] = c.ep[f]; eo[i] = (c.eo[f] + mv.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}
function applyMoves(c, moves) { for (const m of moves) applyMove(c, m); return c; }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
// Invert a cube: the cube that undoes c.
function invertCube(c) {
  const inv = solvedCube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
// Invert one move, and invert a whole move list.
function invertMove(m) { const p = m % 3; return (m - p) + (p === 0 ? 2 : p === 2 ? 0 : 1); }
function invertMoves(moves) { const out = new Array(moves.length); for (let i = 0; i < moves.length; i++) out[i] = invertMove(moves[moves.length - 1 - i]); return out; }
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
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
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---- Coordinates ----
// factorials and binomial coefficients for permutation/combination ranks.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) { CNK[n] = []; for (let k = 0; k <= 12; k++) CNK[n][k] = (k > n || k < 0) ? 0 : (k === 0 || k === n) ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k]; }
// Lehmer rank of a permutation of 0..n-1.
function permRank(p) {
  const n = p.length; let r = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; r += c * FACT[n - 1 - i]; }
  return r;
}
function permUnrank(r, n) {
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const q = (r / f) | 0; r -= q * f; p[i] = avail.splice(q, 1)[0]; }
  return p;
}
// Rank of a 4-subset of 0..11, as the positions sorted ascending.
function combRank(pos) {
  let r = 0;
  for (let i = 0; i < 4; i++) r += CNK[pos[i]][i + 1];
  return r;
}
function combUnrank(r) {
  const pos = new Array(4); let need = 4;
  for (let p = 11; p >= 0 && need > 0; p--) {
    if (CNK[p][need] <= r) { r -= CNK[p][need]; pos[need - 1] = p; need--; }
  }
  return pos;
}
// Coordinate readers from a cube.
function twistOf(c) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i]; return t; }
function flipOf(c) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + c.eo[i]; return f; }
function sliceOf(c) {
  // The slice coordinate: which four edge slots hold the middle-layer
  // edges, ranked so the solved cube (middle edges in slots 8..11) is 0.
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return 494 - combRank(pos);
}
function cornerPermOf(c) { return permRank(c.cp); }
function edgePermUDOf(c) { return permRank(c.ep.slice(0, 8)); }
function slicePermOf(c) { return permRank(c.ep.slice(8, 12).map((e) => e - 8)); }
// Representative cubes: a cube with the given coordinate and all else solved.
function twistRep(t) {
  const c = solvedCube(); let sum = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = t % 3; t = (t / 3) | 0; sum += c.co[i]; }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function flipRep(f) {
  const c = solvedCube(); let sum = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = f % 2; f = (f / 2) | 0; sum += c.eo[i]; }
  c.eo[11] = sum % 2;
  return c;
}
function sliceRep(s) {
  const c = solvedCube(); const pos = combUnrank(494 - s);
  let mi = 0; let ri = 0;
  for (let i = 0; i < 12; i++) { if (pos.includes(i)) { c.ep[i] = 8 + mi++; } else { c.ep[i] = ri++; } }
  return c;
}
function cornerPermRep(r) { const c = solvedCube(); c.cp = permUnrank(r, 8); return c; }
function edgePermUDRep(r) {
  const c = solvedCube(); const p = permUnrank(r, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function slicePermRep(r) {
  const c = solvedCube(); const p = permUnrank(r, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}
// Coordinate move tables: coordinate after each of the 18 moves.
function buildCoordTable(size, rep, read) {
  const tab = new Array(18);
  for (let m = 0; m < 18; m++) {
    const row = new Int32Array(size);
    for (let v = 0; v < size; v++) { const c = rep(v); applyMove(c, m); row[v] = read(c); }
    tab[m] = row;
  }
  return tab;
}
const TWIST_N = 2187, FLIP_N = 2048, SLICE_N = 495, CPERM_N = 40320, EPERM_N = 40320, SPERM_N = 24;
const twistMove = buildCoordTable(TWIST_N, twistRep, twistOf);
const flipMove = buildCoordTable(FLIP_N, flipRep, flipOf);
const sliceMove = buildCoordTable(SLICE_N, sliceRep, sliceOf);
const cornerPermMove = buildCoordTable(CPERM_N, cornerPermRep, cornerPermOf);
const edgePermUDMove = buildCoordTable(EPERM_N, edgePermUDRep, edgePermUDOf);
const slicePermMove = buildCoordTable(SPERM_N, slicePermRep, slicePermOf);
// The ten phase-2 moves (U and D quarter turns, half turns of R, L, F, B).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---- Pruning tables: exact BFS distances in coordinate subspaces ----
// BFS over a combined coordinate (index = a*N2 + b) with a move table for
// each coordinate. Unvisited -1; values are the exact distance from solved.
function bfsTable(sizeA, sizeB, moveA, moveB, moves) {
  const n = sizeA * sizeB;
  const dist = new Int8Array(n).fill(-1);
  const queue = new Int32Array(n);
  dist[0] = 0;
  queue[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0, b = cur % sizeB;
    const d = dist[cur] + 1;
    for (let k = 0; k < moves.length; k++) {
      const m = moves[k];
      const na = moveA[m][a], nb = moveB[m][b];
      const ni = na * sizeB + nb;
      if (dist[ni] === -1) { dist[ni] = d; queue[tail++] = ni; }
    }
  }
  return dist;
}
const ALL_MOVES = []; for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
// Phase 1: twist x slice, flip x slice (18 moves).
const p1TwistSlice = bfsTable(TWIST_N, SLICE_N, twistMove, sliceMove, ALL_MOVES);
const p1FlipSlice = bfsTable(FLIP_N, SLICE_N, flipMove, sliceMove, ALL_MOVES);
// Phase 2: corner-perm x slice-perm, UD-edge-perm x slice-perm (10 G1 moves).
const p2CornerSlice = bfsTable(CPERM_N, SPERM_N, cornerPermMove, slicePermMove, P2_MOVES);
const p2EdgeSlice = bfsTable(EPERM_N, SPERM_N, edgePermUDMove, slicePermMove, P2_MOVES);
// Single-coordinate distances, by minimising the combined tables.
function deriveSingle(combined, sizeA, sizeB, alongB) {
  // combined index is a*sizeB + b. alongB=false: min over b for each a.
  // alongB=true: min over a for each b (output indexed by b).
  if (!alongB) {
    const out = new Int8Array(sizeA).fill(127);
    for (let a = 0; a < sizeA; a++) {
      let best = 127;
      const base = a * sizeB;
      for (let b = 0; b < sizeB; b++) { const v = combined[base + b]; if (v >= 0 && v < best) best = v; }
      out[a] = best;
    }
    return out;
  }
  const out = new Int8Array(sizeB).fill(127);
  for (let a = 0; a < sizeA; a++) {
    const base = a * sizeB;
    for (let b = 0; b < sizeB; b++) { const v = combined[base + b]; if (v >= 0 && v < out[b]) out[b] = v; }
  }
  return out;
}
const twistDist = deriveSingle(p1TwistSlice, TWIST_N, SLICE_N, false);
const sliceDist1 = deriveSingle(p1TwistSlice, SLICE_N, TWIST_N, true);
const flipDist = deriveSingle(p1FlipSlice, FLIP_N, SLICE_N, false);
const cornerPermDist = deriveSingle(p2CornerSlice, CPERM_N, SPERM_N, false);
const edgePermUDDist = deriveSingle(p2EdgeSlice, EPERM_N, SPERM_N, false);
// Phase-1 heuristic: distance to G1. Phase-2 heuristic: distance to solved
// inside G1. Both admissible lower bounds.
function h1(twist, flip, slice) {
  const a = p1TwistSlice[twist * SLICE_N + slice];
  const b = p1FlipSlice[flip * SLICE_N + slice];
  return a > b ? a : b;
}
function h2(cp, ep, sp) {
  const a = p2CornerSlice[cp * SPERM_N + sp];
  const b = p2EdgeSlice[ep * SPERM_N + sp];
  return a > b ? a : b;
}

// ---- Flat cubie (for the search): [cp 0..7, co 8..15, ep 16..27, eo 28..39] ----
function flatOf(c) {
  const f = new Int32Array(40);
  for (let i = 0; i < 8; i++) { f[i] = c.cp[i]; f[8 + i] = c.co[i]; }
  for (let i = 0; i < 12; i++) { f[16 + i] = c.ep[i]; f[28 + i] = c.eo[i]; }
  return f;
}
const FLAT_SCRATCH = new Int32Array(40);
function applyFlat(f, m) {
  const mv = MOVE[m];
  for (let i = 0; i < 8; i++) { FLAT_SCRATCH[i] = f[mv.cp[i]]; FLAT_SCRATCH[8 + i] = (f[8 + mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { FLAT_SCRATCH[16 + i] = f[16 + mv.ep[i]]; FLAT_SCRATCH[28 + i] = (f[28 + mv.ep[i]] + mv.eo[i]) % 2; }
  for (let i = 0; i < 40; i++) f[i] = FLAT_SCRATCH[i];
}
function flatCornerPerm(f) { return permRank([f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7]]); }
function flatEdgePermUD(f) { return permRank([f[16], f[17], f[18], f[19], f[20], f[21], f[22], f[23]]); }
function flatSlicePerm(f) { return permRank([f[24] - 8, f[25] - 8, f[26] - 8, f[27] - 8]); }

// ---- Search ----
// Node-count budgets only: no clock, no environment, no randomness.
let nodeCount = 0;
let nodeLimit = 0;
let lastNodeCount = 0;
const BUDGET_OUT = { budget: true };
const p1Stack = new Int32Array(13);
const p2Stack = new Int32Array(24);
let foundP1Len = -1;
let p2FoundLen = -1;

// Phase-2 depth-first search from a G1 state (cp, ep, sp), limit moves.
// Returns true when solved; the solution lands in p2Stack, length p2FoundLen.
function search2(cp, ep, sp, depth, limit, prevFace) {
  nodeCount++;
  if (nodeCount > nodeLimit) throw BUDGET_OUT;
  if (cp === 0 && ep === 0 && sp === 0) { p2FoundLen = depth; return true; }
  if (depth === limit) return false;
  if (h2(cp, ep, sp) > limit - depth) return false;
  for (let k = 0; k < P2_MOVES.length; k++) {
    const m = P2_MOVES[k];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace === 3 && f === 0) continue;
    if (prevFace === 4 && f === 1) continue;
    if (prevFace === 5 && f === 2) continue;
    const ncp = cornerPermMove[m][cp];
    const nep = edgePermUDMove[m][ep];
    const nsp = slicePermMove[m][sp];
    if (h2(ncp, nep, nsp) > limit - depth - 1) continue;
    p2Stack[depth] = m;
    if (search2(ncp, nep, nsp, depth + 1, limit, f)) return true;
  }
  return false;
}

// Phase-1 depth-first search from (twist, flip, slice); the flat cubie is
// kept in step so a G1 node can hand its phase-2 coordinates over.
// Returns true when a full solution is found (lengths in foundP1Len,
// p2FoundLen; the moves in p1Stack and p2Stack).
function search1(twist, flip, slice, flat, depth, d1max, prevFace, totalLimit) {
  nodeCount++;
  if (nodeCount > nodeLimit) throw BUDGET_OUT;
  if (twist === 0 && flip === 0 && slice === 0) {
    const rem = totalLimit - depth;
    if (rem >= 0) {
      const cp = flatCornerPerm(flat);
      const ep = flatEdgePermUD(flat);
      const sp = flatSlicePerm(flat);
      p2FoundLen = -1;
      if (search2(cp, ep, sp, 0, rem, -1)) { foundP1Len = depth; return true; }
    }
  }
  if (depth === d1max) return false;
  if (h1(twist, flip, slice) > d1max - depth) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace === 3 && f === 0) continue;
    if (prevFace === 4 && f === 1) continue;
    if (prevFace === 5 && f === 2) continue;
    const nt = twistMove[m][twist];
    const nf = flipMove[m][flip];
    const ns = sliceMove[m][slice];
    if (h1(nt, nf, ns) > d1max - depth - 1) continue;
    applyFlat(flat, m);
    p1Stack[depth] = m;
    const ok = search1(nt, nf, ns, flat, depth + 1, d1max, f, totalLimit);
    applyFlat(flat, invertMove(m));
    if (ok) return true;
  }
  return false;
}

// One two-phase search on one view of a cube, total depth at most
// totalLimit, at most budget nodes. Returns the move list or null.
function solveView(cubeObj, totalLimit, budget) {
  nodeCount = 0;
  nodeLimit = budget;
  const flat = flatOf(cubeObj);
  const twist = twistOf(cubeObj);
  const flip = flipOf(cubeObj);
  const slice = sliceOf(cubeObj);
  const d1max = Math.min(12, totalLimit);
  try {
    foundP1Len = -1;
    p2FoundLen = -1;
    if (search1(twist, flip, slice, flat, 0, d1max, -1, totalLimit)) {
      const out = [];
      for (let i = 0; i < foundP1Len; i++) out.push(p1Stack[i]);
      for (let i = 0; i < p2FoundLen; i++) out.push(p2Stack[i]);
      lastNodeCount = nodeCount;
      return out;
    }
  } catch (e) {
    if (e !== BUDGET_OUT) throw e;
  }
  lastNodeCount = nodeCount;
  return null;
}

// ---- Whole-cube symmetries ----
// Each sticker has a 3-D position and outward normal (x east/R, y north/B,
// z up/U). A symmetry is a signed permutation matrix; it sends each sticker
// to the sticker with the rotated position and normal.
const NORMALS = [[0, 0, 1], [1, 0, 0], [0, -1, 0], [0, 0, -1], [-1, 0, 0], [0, 1, 0]];
function faceletGeometry(idx) {
  const face = (idx / 9) | 0;
  const r = ((idx % 9) / 3) | 0;
  const c = idx % 3;
  let pos;
  if (face === 0) pos = [c - 1, 1 - r, 1];
  else if (face === 1) pos = [1, c - 1, 1 - r];
  else if (face === 2) pos = [c - 1, -1, 1 - r];
  else if (face === 3) pos = [c - 1, r - 1, -1];
  else if (face === 4) pos = [-1, 1 - c, 1 - r];
  else pos = [1 - c, 1, 1 - r];
  return { pos, normal: NORMALS[face] };
}
const GEOM = [];
for (let i = 0; i < 54; i++) GEOM.push(faceletGeometry(i));
const GEOM_KEY = new Map();
for (let i = 0; i < 54; i++) GEOM_KEY.set(GEOM[i].pos.join(',') + '|' + GEOM[i].normal.join(','), i);
function applyMatrix(mat, v) {
  return [mat[0][0] * v[0] + mat[0][1] * v[1] + mat[0][2] * v[2], mat[1][0] * v[0] + mat[1][1] * v[1] + mat[1][2] * v[2], mat[2][0] * v[0] + mat[2][1] * v[1] + mat[2][2] * v[2]];
}
function faceByNormal(n) {
  for (let f = 0; f < 6; f++) if (NORMALS[f][0] === n[0] && NORMALS[f][1] === n[1] && NORMALS[f][2] === n[2]) return f;
  return -1;
}
// All 48 signed permutation matrices: axis permutation x sign triple.
const SYMMETRIES = [];
{
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const seen = new Set();
  for (const perm of perms) {
    for (let mask = 0; mask < 8; mask++) {
      const sign = [0, 1, 2].map((i) => ((mask >> i) & 1) ? -1 : 1);
      const mat = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let i = 0; i < 3; i++) mat[i][perm[i]] = sign[i];
      // Transpose for the inverse matrix (orthogonal, so inverse = transpose).
      const inv = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) inv[i][j] = mat[j][i];
      const p = new Array(54);
      for (let i = 0; i < 54; i++) {
        const np = applyMatrix(mat, GEOM[i].pos);
        const nn = applyMatrix(mat, GEOM[i].normal);
        p[i] = GEOM_KEY.get(np.join(',') + '|' + nn.join(','));
      }
      const key = p.join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      // Inverse position permutation: the sticker now at i came from pinv[i].
      const pinv = new Array(54);
      for (let i = 0; i < 54; i++) pinv[p[i]] = i;
      // Face maps: R(f) has normal mat*n_f; Rinv(f) has normal inv*n_f.
      const faceMap = []; const faceMapInv = [];
      for (let f = 0; f < 6; f++) { faceMap.push(faceByNormal(applyMatrix(mat, NORMALS[f]))); faceMapInv.push(faceByNormal(applyMatrix(inv, NORMALS[f]))); }
      // Colour rename: a sticker of colour f becomes colour R(f).
      const colorMap = {};
      for (let f = 0; f < 6; f++) colorMap[FACES[f]] = FACES[faceMap[f]];
      // The G1 axis this symmetry puts on U/D: the old faces landing on U, D.
      const axisFaces = [faceMapInv[0], faceMapInv[3]].sort((a, b) => a - b);
      const axis = (axisFaces[0] === 0 && axisFaces[1] === 3) ? 0 : (axisFaces[0] === 2 && axisFaces[1] === 5) ? 1 : 2;
      // Determinant: sign of the axis permutation times the sign product.
      let det = 1;
      const inv_count = (perm[0] > perm[1] ? 1 : 0) + (perm[0] > perm[2] ? 1 : 0) + (perm[1] > perm[2] ? 1 : 0);
      if (inv_count % 2 === 1) det = -det;
      for (const s of sign) if (s < 0) det = -det;
      SYMMETRIES.push({ perm: p, permInv: pinv, colorMap, faceMapInv, axis, det });
    }
  }
}
// Round-robin across the three G1 axes so the first symmetries cover them.
const SYMMETRY_ORDER = [];
{
  const groups = [[], [], []];
  for (const s of SYMMETRIES) groups[s.axis].push(s);
  for (const g of groups) g.sort((a, b) => b.det - a.det);
  let i = 0;
  let added = true;
  while (added) {
    added = false;
    for (const g of groups) { if (i < g.length) { SYMMETRY_ORDER.push(g[i]); added = true; } }
    i++;
  }
}
// Relabel a cube by a symmetry: rotate the stickers, then rename their
// colours by the same rotation, so the centres stay correct and the solved
// cube is fixed. A solution for the relabelled cube maps back by renaming
// its moves with the inverse rotation (mapBackMoves).
function rotateCube(cubeObj, sym) {
  const s = toFacelets(cubeObj);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = sym.colorMap[s[sym.permInv[i]]];
  return fromFacelets(out.join(''));
}
function mapBackMoves(moves, sym) {
  // A move on face f in the relabelled frame is the move on face R^-1(f)
  // in the original frame. A reflection also reverses turn direction.
  const flip = sym.det < 0;
  return moves.map((m) => {
    const f = (m / 3) | 0;
    const p = m % 3;
    return sym.faceMapInv[f] * 3 + (flip ? (p === 0 ? 2 : p === 2 ? 0 : 1) : p);
  });
}

// How many symmetries to use (each gives a direct and an inverse view).
const SYMMETRY_COUNT = 6;
// Node budget per cube, and the most nodes one view may spend on one depth:
// most views find a solution at a depth quickly or not at all, so a cap
// keeps the budget for the views that do.
const NODES_PER_CUBE = 3500000;
const VIEW_NODE_CAP = 600000;

// Solve one cube: safety solution first, then deepen while budget lasts.
// At each depth the views are tried in order with a per-view cap; the
// first success sets the next depth to one below its length. A depth no
// view reaches within its cap ends the deepening: a shorter depth is
// harder still.
function solveCube(cubeObj) {
  const invCube = invertCube(cubeObj);
  const views = [];
  for (let i = 0; i < SYMMETRY_COUNT; i++) {
    const sym = SYMMETRY_ORDER[i];
    views.push({ cube: rotateCube(cubeObj, sym), back: (sol) => mapBackMoves(sol, sym) });
    views.push({ cube: rotateCube(invCube, sym), back: (sol) => invertMoves(mapBackMoves(sol, sym)) });
  }
  let best = null;
  let remaining = NODES_PER_CUBE;
  let D = 22;
  while (D >= 16 && remaining > 0) {
    let found = null;
    for (const view of views) {
      if (remaining <= 0) break;
      const cap = Math.min(VIEW_NODE_CAP, remaining);
      const sol = solveView(view.cube, D, cap);
      remaining -= lastNodeCount;
      if (sol) { found = view.back(sol); break; }
    }
    if (!found) break;
    best = found;
    if (best.length <= 16) break;
    D = best.length - 1;
  }
  if (!best) {
    // Last resort: a wide search for any solution up to depth 24.
    const sol = solveView(cubeObj, 24, Math.max(remaining, 1000));
    if (sol) best = sol;
  }
  return best || [];
}

// ---- Driver ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  // Verify before writing: a wrong answer scores 0, so never emit one.
  const check = cloneCube(cube);
  applyMoves(check, moves);
  if (!isSolved(check)) throw new Error(`${id}: internal error, solution does not solve the cube`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
