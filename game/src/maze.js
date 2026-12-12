// Maze generation and level layout. A maze is a grid of cells, each holding a wall bitmask
// (N=1, E=2, S=4, W=8). Carving is an iterative recursive-backtracker, then a light braid
// knocks through a share of dead ends so routes loop and a wrong turn can still recover.
// Everything here is pure and seeded: the same seed always builds the same level, which is
// what the screenshot scenes and the local tests rely on.
import { LEVEL } from './config.js';

export const NORTH = 1;
export const EAST = 2;
export const SOUTH = 4;
export const WEST = 8;

export const DIRS = [
  { bit: NORTH, opposite: SOUTH, dx: 0, dy: -1 },
  { bit: EAST, opposite: WEST, dx: 1, dy: 0 },
  { bit: SOUTH, opposite: NORTH, dx: 0, dy: 1 },
  { bit: WEST, opposite: EAST, dx: -1, dy: 0 },
];

export const cellIndex = (maze, x, y) => y * maze.cols + x;
export const cellX = (maze, index) => index % maze.cols;
export const cellY = (maze, index) => Math.floor(index / maze.cols);

/** Carve a perfect maze, then braid: knock through `braid` of the dead ends into loops. */
export function generateMaze(cols, rows, random, braid = LEVEL.braid) {
  const walls = new Uint8Array(cols * rows).fill(NORTH | EAST | SOUTH | WEST);
  const visited = new Uint8Array(cols * rows);
  const stack = [0];
  visited[0] = 1;
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const cx = current % cols;
    const cy = Math.floor(current / cols);
    const options = [];
    for (const dir of DIRS) {
      const nx = cx + dir.dx;
      const ny = cy + dir.dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const next = ny * cols + nx;
      if (!visited[next]) options.push({ dir, next });
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const { dir, next } = random.pick(options);
    walls[current] &= ~dir.bit;
    walls[next] &= ~dir.opposite;
    visited[next] = 1;
    stack.push(next);
  }
  // Braid: open one extra wall on a share of dead ends so the maze loops a little.
  for (let index = 0; index < walls.length; index += 1) {
    const open = DIRS.filter((dir) => !(walls[index] & dir.bit)).length;
    if (open !== 1 || random.next() > braid) continue;
    const cx = index % cols;
    const cy = Math.floor(index / cols);
    const closed = DIRS.filter((dir) => {
      const nx = cx + dir.dx;
      const ny = cy + dir.dy;
      return walls[index] & dir.bit && nx >= 0 && ny >= 0 && nx < cols && ny < rows;
    });
    if (closed.length === 0) continue;
    const dir = random.pick(closed);
    const next = (cy + dir.dy) * cols + (cx + dir.dx);
    walls[index] &= ~dir.bit;
    walls[next] &= ~dir.opposite;
  }
  return { cols, rows, walls };
}

/** A gate blocks the passage between two neighbouring cells until it is opened with a key. */
export const gateKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** Neighbouring cells reachable from `index` through open passages, skipping blocked gates. */
export function openNeighbours(maze, index, blocked = null) {
  const x = cellX(maze, index);
  const y = cellY(maze, index);
  const out = [];
  for (const dir of DIRS) {
    if (maze.walls[index] & dir.bit) continue;
    const nx = x + dir.dx;
    const ny = y + dir.dy;
    if (nx < 0 || ny < 0 || nx >= maze.cols || ny >= maze.rows) continue;
    const next = ny * maze.cols + nx;
    if (blocked && blocked.has(gateKey(index, next))) continue;
    out.push(next);
  }
  return out;
}

/** Breadth-first distances and parents from `start`; unreachable cells keep distance -1. */
export function bfs(maze, start, blocked = null) {
  const dist = new Int32Array(maze.cols * maze.rows).fill(-1);
  const prev = new Int32Array(maze.cols * maze.rows).fill(-1);
  const queue = [start];
  dist[start] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const next of openNeighbours(maze, current, blocked)) {
      if (dist[next] !== -1) continue;
      dist[next] = dist[current] + 1;
      prev[next] = current;
      queue.push(next);
    }
  }
  return { dist, prev };
}

/** The shortest cell path from `start` to `goal`, or null when a blocked gate seals it. */
export function solutionPath(maze, start, goal, blocked = null) {
  const { dist, prev } = bfs(maze, start, blocked);
  if (dist[goal] === -1) return null;
  const path = [];
  for (let at = goal; at !== -1; at = prev[at]) path.push(at);
  return path.reverse();
}

function deadEnds(maze) {
  const out = [];
  for (let index = 0; index < maze.walls.length; index += 1) {
    if (openNeighbours(maze, index).length === 1) out.push(index);
  }
  return out;
}

/**
 * Pick a hiding cell for a key: reachable under `blocked`, off the solution path, preferring
 * a dead end far from the start so fetching it is a real detour. Falls back gracefully on
 * small mazes where no such cell exists.
 */
function keyCell(maze, start, solutionSet, blocked, random, taken) {
  const { dist } = bfs(maze, start, blocked);
  const ends = deadEnds(maze).filter(
    (index) => dist[index] > 2 && !solutionSet.has(index) && !taken.has(index),
  );
  const pool = ends.length > 0
    ? ends
    : [...dist.keys()].filter(
        (index) => dist[index] > 2 && !solutionSet.has(index) && !taken.has(index),
      );
  if (pool.length === 0) return -1;
  pool.sort((a, b) => dist[b] - dist[a]);
  return random.pick(pool.slice(0, Math.max(1, Math.ceil(pool.length / 3))));
}

/**
 * Build one level: maze sized by level number, start in the south-west, exit at the cell
 * farthest from it, gates across the solution from level 3, keys hidden off the route, and
 * embers and oil scattered through the branches. The clock is priced from the solution.
 */
export function buildLevel(levelNumber, random) {
  const cols = Math.min(LEVEL.maxCols, LEVEL.startCols + LEVEL.growCols * (levelNumber - 1));
  const rows = Math.min(LEVEL.maxRows, LEVEL.startRows + LEVEL.growRows * (levelNumber - 1));
  const maze = generateMaze(cols, rows, random);
  const start = cellIndex(maze, 0, rows - 1);
  const { dist } = bfs(maze, start);
  let exit = start;
  for (let index = 0; index < dist.length; index += 1) {
    if (dist[index] > dist[exit]) exit = index;
  }
  const solution = solutionPath(maze, start, exit);
  const solutionSet = new Set(solution);
  const taken = new Set([start, exit]);

  // Gates sit across the solution itself, so the direct route always demands the detour.
  const gateCount = levelNumber >= LEVEL.secondGateFromLevel ? 2
    : levelNumber >= LEVEL.gatesFromLevel ? 1 : 0;
  const gates = [];
  const gateAt = [0.55, 0.82];
  for (let g = 0; g < gateCount; g += 1) {
    const at = Math.min(solution.length - 2, Math.max(1, Math.floor(solution.length * gateAt[g])));
    const a = solution[at];
    const b = solution[at + 1];
    if (gates.some((gate) => gateKey(gate.a, gate.b) === gateKey(a, b))) continue;
    gates.push({ a, b, open: false });
  }

  const keys = [];
  for (let g = 0; g < gates.length; g += 1) {
    // Key g must be reachable with gates g..end still shut (earlier gates may be open).
    const blocked = new Set(gates.slice(g).map((gate) => gateKey(gate.a, gate.b)));
    const cell = keyCell(maze, start, solutionSet, blocked, random, taken);
    if (cell === -1) {
      gates[g].open = true; // nowhere to hide a key: leave the gate open rather than seal the run
      continue;
    }
    taken.add(cell);
    keys.push({ cell, taken: false });
  }

  const pickups = [];
  const ends = random.shuffle(deadEnds(maze).filter((index) => !taken.has(index)));
  const emberCount = Math.round((cols * rows) / 16);
  for (const cell of ends.slice(0, emberCount)) {
    taken.add(cell);
    pickups.push({ cell, kind: 'ember', taken: false });
  }
  const spare = random.shuffle(
    [...Array(cols * rows).keys()].filter((index) => !taken.has(index) && dist[index] > 3),
  );
  for (const cell of spare.slice(0, Math.max(0, emberCount - pickups.length))) {
    taken.add(cell);
    pickups.push({ cell, kind: 'ember', taken: false });
  }
  const oilCount = levelNumber >= 2 ? 2 : 1;
  for (const cell of spare.slice(emberCount, emberCount + oilCount)) {
    if (taken.has(cell)) continue;
    taken.add(cell);
    pickups.push({ cell, kind: 'oil', taken: false });
  }

  // The clock is priced from the route a player must actually walk: start to each key in
  // gate order, then to the exit, so the forced detours are paid for and wrong turns are not.
  let routeCells = solution.length - 1;
  if (keys.length > 0) {
    routeCells = 0;
    let from = start;
    keys.forEach((key, i) => {
      const blocked = new Set(gates.slice(i).filter((gate) => !gate.open).map((gate) => gateKey(gate.a, gate.b)));
      routeCells += bfs(maze, from, blocked).dist[key.cell];
      from = key.cell;
    });
    routeCells += bfs(maze, from).dist[exit];
  }
  const solutionSeconds = routeCells * LEVEL.secondsPerSolutionCell;
  return {
    number: levelNumber,
    maze,
    start,
    exit,
    solution,
    gates,
    keys,
    pickups,
    routeCells,
    timeLimit: Math.round(solutionSeconds * LEVEL.slack + LEVEL.graceSeconds),
    parSeconds: Math.round(solutionSeconds),
  };
}
