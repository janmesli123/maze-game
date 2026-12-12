// The screenshot scenes behind ?shot=play|title|deep|win. Each one plays the real rules
// forward from a fresh run, steered by an autopilot that pathfinds like a competent player
// (fetching the key when a gate bars the way), so every frame is what the game really looks
// like mid-run and the same seed always gives the same frame.
import { STEP } from './config.js';
import { cellX, cellY, gateKey, solutionPath } from './maze.js';
import { SCREEN_PLAY, SCREEN_TITLE } from './world.js';

const centreOf = (maze, cell) => ({ x: cellX(maze, cell) + 0.5, y: cellY(maze, cell) + 0.5 });

/** Where the autopilot wants to go: a nearby ember first (a player would grab it), then
 * the exit, or the nearest key when a gate seals it. */
function targetPath(world) {
  const { maze, gates, keys, exit, pickups } = world.level;
  const shut = new Set(gates.filter((gate) => !gate.open).map((gate) => gateKey(gate.a, gate.b)));
  if (world.embers < 3) {
    let best = null;
    for (const pickup of pickups) {
      if (pickup.taken || pickup.kind !== 'ember') continue;
      const path = solutionPath(maze, world.playerCell(), pickup.cell, shut);
      if (path && path.length <= 8 && (!best || path.length < best.length)) best = path;
    }
    if (best) return best;
  }
  const direct = solutionPath(maze, world.playerCell(), exit, world.keysHeld > 0 ? null : shut);
  if (direct) return direct;
  let best = null;
  for (const key of keys) {
    if (key.taken) continue;
    const path = solutionPath(maze, world.playerCell(), key.cell, shut);
    if (path && (!best || path.length < best.length)) best = path;
  }
  return best ?? [world.playerCell()];
}

/** One autopilot step: steer for the next path cell's centre, then the one after. */
function autopilotStep(world) {
  const path = targetPath(world);
  let look = path[Math.min(path.length - 1, 1)];
  let target = centreOf(world.level.maze, look);
  if (Math.hypot(target.x - world.player.x, target.y - world.player.y) < 0.24
      && path.length > 2) {
    look = path[2];
    target = centreOf(world.level.maze, look);
  }
  const dx = target.x - world.player.x;
  const dy = target.y - world.player.y;
  const dist = Math.hypot(dx, dy) || 1;
  return world.step(STEP, { moveX: dx / dist, moveY: dy / dist, compass: false, confirm: false });
}

/**
 * A frame worth photographing: map part-filled, bearer clear of the HUD and minimap, and
 * the exit beacon within shimmering distance. Staging plays until this holds (or gives up
 * at a explored-share cap so it always terminates).
 */
function wellFramed(world, minExplored) {
  const { maze, exit } = world.level;
  if (world.exploredShare() < minExplored) return false;
  const { x, y } = world.player;
  if (x < 3.2 || x > maze.cols - 3.2 || y < 2.4 || y > maze.rows - 2.0) return false;
  const exitDist = Math.hypot(x - (cellX(maze, exit) + 0.5), y - (cellY(maze, exit) + 0.5));
  return exitDist < 12;
}

function playUntilFramed(world, minExplored, capExplored, maxSeconds) {
  for (let i = 0; i < maxSeconds / STEP && world.screen === SCREEN_PLAY; i += 1) {
    autopilotStep(world);
    if (i % 15 !== 0) continue;
    const { maze, exit } = world.level;
    const exitDist = Math.hypot(
      world.player.x - (cellX(maze, exit) + 0.5),
      world.player.y - (cellY(maze, exit) + 0.5),
    );
    const nearlyDone = world.exploredShare() > minExplored && exitDist < 5;
    if (wellFramed(world, minExplored) || world.exploredShare() > capExplored || nearlyDone) break;
  }
  world.step(STEP, { moveX: 0, moveY: 0, compass: true, confirm: false });
  for (let i = 0; i < 0.5 / STEP; i += 1) autopilotStep(world);
}

/**
 * Stage `world` into the named scene. Play and deep stop mid-run with the map part-filled
 * (the compass fired a moment before, so its trail shows); win plays a level out to the
 * clear screen; title explores a little, then raises the title over the maze.
 */
export function stageShot(name, world) {
  if (name === 'deep') {
    world.startRun(5);
    playUntilFramed(world, 0.34, 0.58, 70);
    return;
  }
  if (name === 'win') {
    world.startRun(1);
    for (let i = 0; i < 150 / STEP && world.screen === SCREEN_PLAY; i += 1) autopilotStep(world);
    return;
  }
  if (name === 'title') {
    world.startRun(1);
    for (let i = 0; i < 7 / STEP && world.screen === SCREEN_PLAY; i += 1) autopilotStep(world);
    world.screen = SCREEN_TITLE;
    return;
  }
  // play: the cover shot, a level-2 run well under way.
  world.startRun(2);
  playUntilFramed(world, 0.36, 0.6, 45);
}
