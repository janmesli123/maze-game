// The rules of Lantern Deep, with no DOM in sight: player movement and wall collision, the
// lantern's light pooling through corridors, fog-of-war memory, the countdown clock,
// pickups, keys and gates, the compass pulse, and level-to-level progression. The renderer
// only reads this state; the screenshot autopilot drives it with the same step() a player does.
import { LEVEL, PICKUP, PLAYER } from './config.js';
import { buildLevel, cellX, cellY, gateKey, openNeighbours, solutionPath } from './maze.js';
import { makeRandom } from './random.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_CLEAR = 'clear';
export const SCREEN_OVER = 'over';

const cellCentre = (maze, index) => ({ x: cellX(maze, index) + 0.5, y: cellY(maze, index) + 0.5 });

/** Wall segments around a point, as [x1, y1, x2, y2] in cell units, gates included while shut. */
function wallSegments(level, px, py) {
  const { maze, gates } = level;
  const segments = [];
  const cx = Math.floor(px);
  const cy = Math.floor(py);
  for (let y = cy - 1; y <= cy + 1; y += 1) {
    for (let x = cx - 1; x <= cx + 1; x += 1) {
      if (x < 0 || y < 0 || x >= maze.cols || y >= maze.rows) continue;
      const walls = maze.walls[y * maze.cols + x];
      if (walls & 1) segments.push([x, y, x + 1, y]); // north
      if (walls & 8) segments.push([x, y, x, y + 1]); // west
      if (y === maze.rows - 1 && walls & 4) segments.push([x, y + 1, x + 1, y + 1]); // south rim
      if (x === maze.cols - 1 && walls & 2) segments.push([x + 1, y, x + 1, y + 1]); // east rim
    }
  }
  for (const gate of gates) {
    if (gate.open) continue;
    const a = cellCentre(maze, gate.a);
    const b = cellCentre(maze, gate.b);
    // The gate fills the shared edge between the two cells.
    if (a.x === b.x) segments.push([a.x - 0.5, (a.y + b.y) / 2, a.x + 0.5, (a.y + b.y) / 2]);
    else segments.push([(a.x + b.x) / 2, a.y - 0.5, (a.x + b.x) / 2, a.y + 0.5]);
  }
  return segments;
}

/** Push a circle out of every wall segment it overlaps; returns true when it touched one. */
function collide(player, segments) {
  let touched = false;
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [x1, y1, x2, y2] of segments) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lengthSq = dx * dx + dy * dy;
      const t = lengthSq === 0 ? 0
        : Math.max(0, Math.min(1, ((player.x - x1) * dx + (player.y - y1) * dy) / lengthSq));
      const nearX = x1 + dx * t;
      const nearY = y1 + dy * t;
      let pushX = player.x - nearX;
      let pushY = player.y - nearY;
      const dist = Math.hypot(pushX, pushY);
      if (dist >= PLAYER.radius) continue;
      touched = true;
      if (dist < 1e-6) {
        pushX = -dy;
        pushY = dx;
        const norm = Math.hypot(pushX, pushY) || 1;
        player.x += (pushX / norm) * PLAYER.radius;
        player.y += (pushY / norm) * PLAYER.radius;
      } else {
        const nx = pushX / dist;
        const ny = pushY / dist;
        player.x = nearX + nx * PLAYER.radius;
        player.y = nearY + ny * PLAYER.radius;
        // Slide, don't stick: cancel the velocity component pressing into the wall.
        const into = player.vx * nx + player.vy * ny;
        if (into < 0) {
          player.vx -= into * nx;
          player.vy -= into * ny;
        }
      }
    }
  }
  return touched;
}

export function createWorld(runSeed) {
  const world = {
    screen: SCREEN_TITLE,
    runSeed,
    levelNumber: 1,
    level: null,
    player: { x: 0.5, y: 0.5, vx: 0, vy: 0, facing: 1, walkPhase: 0, moving: false },
    explored: null,
    light: null,
    timeLeft: 0,
    elapsed: 0,
    score: 0,
    embers: 0,
    levelsCleared: 0,
    keysHeld: 0,
    compassCharges: 0,
    oilUntil: -1,
    compassTrail: null,
    compassUntil: -1,
    lastClear: null,
    bumpCooldown: 0,
  };

  const levelSeed = (number) => (runSeed ^ Math.imul(number, 0x9e3779b9)) >>> 0;

  function loadLevel(number) {
    world.levelNumber = number;
    world.level = buildLevel(number, makeRandom(levelSeed(number)));
    const { maze, start } = world.level;
    const centre = cellCentre(maze, start);
    world.player.x = centre.x;
    world.player.y = centre.y;
    world.player.vx = 0;
    world.player.vy = 0;
    world.explored = new Uint8Array(maze.cols * maze.rows);
    world.light = new Float32Array(maze.cols * maze.rows);
    world.timeLeft = world.level.timeLimit;
    world.keysHeld = 0;
    world.compassCharges += LEVEL.compassPerLevel;
    world.oilUntil = -1;
    world.compassTrail = null;
    updateLight();
  }

  /** Lantern light floods through open passages and dies against walls; explored cells stay. */
  function updateLight() {
    const { maze, gates } = world.level;
    const reach = world.elapsed < world.oilUntil ? PLAYER.oilLightCells : PLAYER.lightCells;
    const blocked = new Set(gates.filter((gate) => !gate.open).map((gate) => gateKey(gate.a, gate.b)));
    world.light.fill(0);
    const startCell = Math.floor(world.player.y) * maze.cols + Math.floor(world.player.x);
    const queue = [[startCell, 0]];
    world.light[startCell] = 1;
    for (let head = 0; head < queue.length; head += 1) {
      const [cell, steps] = queue[head];
      if (steps >= reach) continue;
      for (const next of openNeighbours(maze, cell, blocked)) {
        const level = 1 - (steps + 1) / (reach + 0.6);
        if (level <= world.light[next]) continue;
        world.light[next] = level;
        queue.push([next, steps + 1]);
      }
    }
    for (let index = 0; index < world.light.length; index += 1) {
      if (world.light[index] > 0.18) world.explored[index] = 1;
    }
  }

  world.playerCell = () => {
    const { maze } = world.level;
    const x = Math.max(0, Math.min(maze.cols - 1, Math.floor(world.player.x)));
    const y = Math.max(0, Math.min(maze.rows - 1, Math.floor(world.player.y)));
    return y * maze.cols + x;
  };

  world.exploredShare = () => {
    let seen = 0;
    for (const cell of world.explored) seen += cell;
    return seen / world.explored.length;
  };

  /** Begin a fresh run at level 1 (or a chosen level, for the screenshot scenes). */
  world.startRun = (fromLevel = 1) => {
    world.score = 0;
    world.embers = 0;
    world.levelsCleared = 0;
    world.elapsed = 0;
    world.compassCharges = 0;
    loadLevel(fromLevel);
    world.screen = SCREEN_PLAY;
  };

  world.toTitle = () => {
    if (!world.level) loadLevel(1);
    world.screen = SCREEN_TITLE;
  };

  function fireCompass(events) {
    if (world.compassCharges <= 0) return;
    world.compassCharges -= 1;
    const { maze, gates, keys, exit } = world.level;
    const shut = new Set(gates.filter((gate) => !gate.open).map((gate) => gateKey(gate.a, gate.b)));
    let trail = solutionPath(maze, world.playerCell(), exit, world.keysHeld > 0 ? null : shut);
    if (!trail) {
      // Sealed by a gate with no key in hand: point at the nearest key instead.
      const open = keys.filter((key) => !key.taken);
      let best = null;
      for (const key of open) {
        const path = solutionPath(maze, world.playerCell(), key.cell, shut);
        if (path && (!best || path.length < best.length)) best = path;
      }
      trail = best;
    }
    world.compassTrail = trail;
    world.compassUntil = world.elapsed + 2.6;
    events.push({ type: 'compass' });
  }

  /**
   * Advance the game one fixed step. `input` is { moveX, moveY, compass, confirm } with the
   * move vector in [-1, 1]; returns the events that happened, for sound and particles.
   */
  world.step = (dt, input) => {
    const events = [];
    if (world.screen === SCREEN_TITLE || world.screen === SCREEN_OVER) {
      if (input.confirm) world.startRun(1);
      return events;
    }
    if (world.screen === SCREEN_CLEAR) {
      if (input.confirm) {
        loadLevel(world.levelNumber + 1);
        world.screen = SCREEN_PLAY;
      }
      return events;
    }

    world.elapsed += dt;
    world.bumpCooldown = Math.max(0, world.bumpCooldown - dt);
    const player = world.player;
    const magnitude = Math.hypot(input.moveX, input.moveY);
    const scale = magnitude > 1 ? 1 / magnitude : 1;
    const wantX = input.moveX * scale * PLAYER.speed;
    const wantY = input.moveY * scale * PLAYER.speed;
    const blend = Math.min(1, (PLAYER.accel * dt) / PLAYER.speed);
    player.vx += (wantX - player.vx) * blend;
    player.vy += (wantY - player.vy) * blend;
    player.x += player.vx * dt;
    player.y += player.vy * dt;
    const touched = collide(player, wallSegments(world.level, player.x, player.y));
    if (touched && magnitude > 0.4 && world.bumpCooldown === 0) {
      world.bumpCooldown = 0.35;
      events.push({ type: 'bump', x: player.x, y: player.y });
    }
    player.moving = Math.hypot(player.vx, player.vy) > 0.35;
    if (player.moving) {
      player.walkPhase += dt * Math.hypot(player.vx, player.vy) * 2.6;
      if (Math.abs(player.vx) > 0.2) player.facing = player.vx > 0 ? 1 : -1;
    }
    if (input.compass) fireCompass(events);
    updateLight();

    const { maze, exit, gates, keys, pickups } = world.level;
    for (const pickup of pickups) {
      if (pickup.taken) continue;
      const centre = cellCentre(maze, pickup.cell);
      if (Math.hypot(player.x - centre.x, player.y - centre.y) > 0.48) continue;
      pickup.taken = true;
      if (pickup.kind === 'ember') {
        world.embers += 1;
        world.score += PICKUP.emberScore;
        world.timeLeft += PICKUP.emberSeconds;
        events.push({ type: 'ember', x: centre.x, y: centre.y });
      } else {
        world.score += PICKUP.oilScore;
        world.oilUntil = world.elapsed + PLAYER.oilSeconds;
        events.push({ type: 'oil', x: centre.x, y: centre.y });
      }
    }
    for (const key of keys) {
      if (key.taken) continue;
      const centre = cellCentre(maze, key.cell);
      if (Math.hypot(player.x - centre.x, player.y - centre.y) > 0.48) continue;
      key.taken = true;
      world.keysHeld += 1;
      events.push({ type: 'key', x: centre.x, y: centre.y });
    }
    for (const gate of gates) {
      if (gate.open || world.keysHeld <= 0) continue;
      const a = cellCentre(maze, gate.a);
      const b = cellCentre(maze, gate.b);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      if (Math.hypot(player.x - midX, player.y - midY) > 0.62) continue;
      gate.open = true;
      world.keysHeld -= 1;
      events.push({ type: 'gate', x: midX, y: midY });
    }

    const exitCentre = cellCentre(maze, exit);
    if (Math.hypot(player.x - exitCentre.x, player.y - exitCentre.y) < 0.42) {
      const timeBonus = Math.round(world.timeLeft) * PICKUP.clearScorePerSecond;
      world.score += PICKUP.clearBase + timeBonus;
      world.levelsCleared += 1;
      world.lastClear = {
        level: world.levelNumber,
        timeLeft: world.timeLeft,
        timeBonus,
        explored: world.exploredShare(),
      };
      world.screen = SCREEN_CLEAR;
      events.push({ type: 'clear', x: exitCentre.x, y: exitCentre.y });
      return events;
    }

    world.timeLeft -= dt;
    if (world.timeLeft <= 0) {
      world.timeLeft = 0;
      world.screen = SCREEN_OVER;
      events.push({ type: 'over' });
    }
    return events;
  };

  loadLevel(1);
  return world;
}
