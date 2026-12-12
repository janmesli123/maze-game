// Canvas rendering for Lantern Deep: the maze lit by the lantern's pooled light, fog of
// war over unexplored corridors, the exit beacon, pickups, gates, the lantern-bearer,
// particles, the HUD with its filling minimap, and the title / clear / game-over screens.
// The renderer only reads world state; all rules live in world.js.
import { CELL, FIELD, FONT, PALETTE, PLAYER, TITLE_FONT } from './config.js';
import { cellX, cellY } from './maze.js';
import { SCREEN_CLEAR, SCREEN_OVER, SCREEN_PLAY, SCREEN_TITLE } from './world.js';

const rgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
const mix = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;

const FLOOR = rgb(PALETTE.floor);
const FLOOR_DIM = rgb(PALETTE.floorDim);
const WALL = rgb(PALETTE.wall);
const WALL_DIM = rgb(PALETTE.wallDim);
const DARK = rgb('#070a16');

/** Deterministic per-cell speckle so floors have texture that never shimmers. */
function speckle(x, y, salt) {
  let h = (x * 374761393 + y * 668265263 + salt * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >> 13), 1274126177);
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;
  const particles = [];
  let cameraX = null;
  let cameraY = null;

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    scale = Math.min(canvas.width / FIELD.width, canvas.height / FIELD.height);
    offsetX = (canvas.width - FIELD.width * scale) / 2;
    offsetY = (canvas.height - FIELD.height * scale) / 2;
  }
  window.addEventListener('resize', resize);
  resize();

  /** Client (CSS pixel) coordinates to logical field coordinates, for pointer steering. */
  function toLogical(clientX, clientY) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    return {
      x: (clientX * dpr - offsetX) / scale,
      y: (clientY * dpr - offsetY) / scale,
    };
  }

  function spawnBurst(x, y, colour, count, speed) {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = speed * (0.3 + Math.random() * 0.7);
      particles.push({
        x, y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity - 0.6,
        life: 0.7 + Math.random() * 0.6,
        age: 0,
        size: 2 + Math.random() * 3,
        colour,
      });
    }
  }

  function handleEvents(events) {
    for (const event of events) {
      if (event.type === 'ember') spawnBurst(event.x, event.y, PALETTE.ember, 14, 1.6);
      else if (event.type === 'oil') spawnBurst(event.x, event.y, PALETTE.oil, 16, 1.4);
      else if (event.type === 'key') spawnBurst(event.x, event.y, PALETTE.key, 18, 1.8);
      else if (event.type === 'gate') spawnBurst(event.x, event.y, PALETTE.gate, 22, 2.0);
      else if (event.type === 'clear') spawnBurst(event.x, event.y, PALETTE.exit, 46, 2.6);
      else if (event.type === 'compass') spawnBurst(event.x ?? 0, event.y ?? 0, '#a8c8ff', 10, 1.2);
    }
  }

  function updateParticles(dt, world) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= 0.7 * dt; // embers rise
      p.vx *= 1 - 1.6 * dt;
    }
    // Ambient motes drifting in the lantern light.
    if (world.screen === SCREEN_PLAY && Math.random() < 0.35 && particles.length < 220) {
      const angle = Math.random() * Math.PI * 2;
      const dist = Math.random() * PLAYER.lightCells * 0.8;
      particles.push({
        x: world.player.x + Math.cos(angle) * dist,
        y: world.player.y + Math.sin(angle) * dist,
        vx: (Math.random() - 0.5) * 0.12,
        vy: -0.08 - Math.random() * 0.12,
        life: 1.6 + Math.random() * 1.6,
        age: 0,
        size: 1 + Math.random() * 1.8,
        colour: '#ffca7a',
      });
    }
  }

  /** Camera in cell units: follows the player with a little lookahead, clamped to the maze. */
  function camera(world, snap) {
    const { maze } = world.level;
    const viewW = FIELD.width / CELL;
    const viewH = FIELD.height / CELL;
    const targetX = world.player.x + world.player.vx * 0.22;
    const targetY = world.player.y + world.player.vy * 0.22;
    if (cameraX === null || snap) {
      cameraX = targetX;
      cameraY = targetY;
    } else {
      cameraX += (targetX - cameraX) * 0.08;
      cameraY += (targetY - cameraY) * 0.08;
    }
    const clampAxis = (value, view, size) => (size <= view
      ? size / 2
      : Math.max(view / 2, Math.min(size - view / 2, value)));
    return {
      x: clampAxis(cameraX, viewW, maze.cols),
      y: clampAxis(cameraY, viewH, maze.rows),
    };
  }

  function drawMaze(world, cam, now) {
    const { maze, exit, gates, keys, pickups } = world.level;
    const originX = FIELD.width / 2 - cam.x * CELL;
    const originY = FIELD.height / 2 - cam.y * CELL;
    const toScreen = (cx, cy) => [originX + cx * CELL, originY + cy * CELL];
    const flicker = 0.96 + 0.04 * Math.sin(now * 11) * Math.sin(now * 5.7 + 1.3);

    // Floors, shaded by lantern light, then by explored memory, then dark.
    for (let y = 0; y < maze.rows; y += 1) {
      for (let x = 0; x < maze.cols; x += 1) {
        const index = y * maze.cols + x;
        const light = Math.min(1, world.light[index] * flicker);
        const [sx, sy] = toScreen(x, y);
        if (sx + CELL < 0 || sy + CELL < 0 || sx > FIELD.width || sy > FIELD.height) continue;
        let colour;
        if (light > 0.02) colour = mix(FLOOR_DIM, FLOOR, Math.min(1, light * 1.25));
        else if (world.explored[index]) colour = mix(DARK, FLOOR_DIM, 1.0);
        else colour = mix(DARK, FLOOR_DIM, 0.34);
        ctx.fillStyle = colour;
        ctx.fillRect(sx, sy, CELL + 1, CELL + 1);
        if (light > 0.25) {
          ctx.fillStyle = `rgba(255, 220, 170, ${0.05 * light})`;
          const n = speckle(x, y, 1);
          ctx.fillRect(sx + 8 + n * 44, sy + 10 + speckle(x, y, 2) * 44, 3, 3);
          ctx.fillRect(sx + 12 + speckle(x, y, 3) * 40, sy + 14 + speckle(x, y, 4) * 40, 2, 2);
        }
      }
    }

    // Compass trail: fading guide dots along the true route.
    if (world.compassTrail && world.elapsed < world.compassUntil) {
      const fade = Math.min(1, (world.compassUntil - world.elapsed) / 0.8);
      ctx.fillStyle = `rgba(168, 200, 255, ${0.75 * fade})`;
      world.compassTrail.slice(0, 30).forEach((cell, i) => {
        if (i === 0) return;
        const [sx, sy] = toScreen(cellX(maze, cell) + 0.5, cellY(maze, cell) + 0.5);
        const pulse = 3.2 + 1.4 * Math.sin(now * 6 - i * 0.55);
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1.4, pulse), 0, Math.PI * 2);
        ctx.fill();
      });
    }

    drawExit(world, toScreen, now);
    for (const pickup of pickups) {
      if (!pickup.taken) drawPickup(world, pickup, toScreen, now);
    }
    for (const key of keys) {
      if (!key.taken) drawKey(world, key, toScreen, now);
    }
    drawWalls(world, toScreen, flicker);
    for (const gate of gates) drawGate(world, gate, toScreen);
    drawPlayer(world, toScreen, now, flicker);

    // Soft light pool and vignette over the scene.
    const [px, py] = toScreen(world.player.x, world.player.y);
    const oil = world.elapsed < world.oilUntil;
    const radius = (oil ? PLAYER.oilLightCells : PLAYER.lightCells) * CELL * 1.12 * flicker;
    const glow = ctx.createRadialGradient(px, py, radius * 0.12, px, py, radius);
    glow.addColorStop(0, 'rgba(255, 190, 110, 0.20)');
    glow.addColorStop(0.55, 'rgba(255, 170, 90, 0.07)');
    glow.addColorStop(1, 'rgba(255, 160, 80, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
    const shade = ctx.createRadialGradient(
      FIELD.width / 2, FIELD.height / 2, FIELD.height * 0.42,
      FIELD.width / 2, FIELD.height / 2, FIELD.height * 0.95,
    );
    shade.addColorStop(0, 'rgba(3, 4, 12, 0)');
    shade.addColorStop(1, 'rgba(3, 4, 12, 0.36)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);

    // Particles ride on top of the light.
    for (const p of particles) {
      const [sx, sy] = toScreen(p.x, p.y);
      const alpha = Math.max(0, 1 - p.age / p.life);
      ctx.globalAlpha = alpha * 0.9;
      ctx.fillStyle = p.colour;
      ctx.beginPath();
      ctx.arc(sx, sy, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    return { toScreen, exit };
  }

  function drawWalls(world, toScreen, flicker) {
    const { maze } = world.level;
    const thickness = 13;
    ctx.lineCap = 'round';
    for (let y = 0; y < maze.rows; y += 1) {
      for (let x = 0; x < maze.cols; x += 1) {
        const index = y * maze.cols + x;
        const walls = maze.walls[index];
        const edges = [];
        if (walls & 1) edges.push([x, y, x + 1, y, index, y > 0 ? index - maze.cols : -1]);
        if (walls & 8) edges.push([x, y, x, y + 1, index, x > 0 ? index - 1 : -1]);
        if (y === maze.rows - 1 && walls & 4) edges.push([x, y + 1, x + 1, y + 1, index, -1]);
        if (x === maze.cols - 1 && walls & 2) edges.push([x + 1, y, x + 1, y + 1, index, -1]);
        for (const [x1, y1, x2, y2, here, there] of edges) {
          const lightHere = world.light[here] * flicker;
          const lightThere = there >= 0 ? world.light[there] * flicker : 0;
          const light = Math.min(1, Math.max(lightHere, lightThere));
          const seen = world.explored[here] || (there >= 0 && world.explored[there]);
          const [sx1, sy1] = toScreen(x1, y1);
          const [sx2, sy2] = toScreen(x2, y2);
          if (Math.max(sx1, sx2) < -CELL || Math.min(sx1, sx2) > FIELD.width + CELL) continue;
          if (Math.max(sy1, sy2) < -CELL || Math.min(sy1, sy2) > FIELD.height + CELL) continue;
          ctx.strokeStyle = light > 0.02
            ? mix(WALL_DIM, WALL, Math.min(1, light * 1.3))
            : seen ? mix(DARK, WALL_DIM, 1.0) : mix(DARK, WALL_DIM, 0.42);
          ctx.lineWidth = thickness;
          ctx.beginPath();
          ctx.moveTo(sx1, sy1);
          ctx.lineTo(sx2, sy2);
          ctx.stroke();
          if (light > 0.2) {
            ctx.strokeStyle = `rgba(190, 200, 255, ${0.35 * light})`;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(sx1, sy1 - thickness / 2 + 1.5);
            ctx.lineTo(sx2, sy2 - thickness / 2 + 1.5);
            ctx.stroke();
          }
        }
      }
    }
  }

  function drawExit(world, toScreen, now) {
    const { maze, exit } = world.level;
    const cx = cellX(maze, exit) + 0.5;
    const cy = cellY(maze, exit) + 0.5;
    const [sx, sy] = toScreen(cx, cy);
    const dist = Math.hypot(world.player.x - cx, world.player.y - cy);
    // The beacon: a teal shimmer through the dark so the way out is always worth hunting.
    if (dist > PLAYER.lightCells) {
      const alpha = Math.max(0, 0.34 - dist * 0.022) * (0.8 + 0.2 * Math.sin(now * 2.4));
      if (alpha > 0.01 && sx > -80 && sx < FIELD.width + 80 && sy > -80 && sy < FIELD.height + 80) {
        const beacon = ctx.createRadialGradient(sx, sy, 2, sx, sy, 74);
        beacon.addColorStop(0, `rgba(46, 230, 168, ${alpha})`);
        beacon.addColorStop(1, 'rgba(46, 230, 168, 0)');
        ctx.fillStyle = beacon;
        ctx.fillRect(sx - 74, sy - 74, 148, 148);
      }
      if (!world.explored[exit]) return;
    }
    // Portal ring, swirling motes, light column.
    const pulse = 1 + 0.06 * Math.sin(now * 3.2);
    const column = ctx.createLinearGradient(sx, sy - 120, sx, sy + 26);
    column.addColorStop(0, 'rgba(46, 230, 168, 0)');
    column.addColorStop(1, 'rgba(46, 230, 168, 0.30)');
    ctx.fillStyle = column;
    ctx.fillRect(sx - 24, sy - 120, 48, 146);
    ctx.strokeStyle = PALETTE.exit;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(sx, sy + 12, 25 * pulse, 10 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(190, 255, 230, 0.85)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(sx, sy + 12, 16 * pulse, 6.5 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 7; i += 1) {
      const phase = now * 1.7 + i * 0.9;
      const mx = sx + Math.cos(phase) * 19;
      const my = sy + 10 - ((now * 26 + i * 17) % 52);
      ctx.fillStyle = 'rgba(140, 255, 215, 0.8)';
      ctx.beginPath();
      ctx.arc(mx, my, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = PALETTE.exit;
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('EXIT', sx, sy - 34);
  }

  function drawPickup(world, pickup, toScreen, now) {
    const { maze } = world.level;
    if (!world.explored[pickup.cell] && world.light[pickup.cell] <= 0.02) return;
    const cx = cellX(maze, pickup.cell) + 0.5;
    const cy = cellY(maze, pickup.cell) + 0.5;
    const [sx, sy] = toScreen(cx, cy);
    const bob = Math.sin(now * 3 + pickup.cell) * 3;
    if (pickup.kind === 'ember') {
      const glow = ctx.createRadialGradient(sx, sy + bob, 1, sx, sy + bob, 26);
      glow.addColorStop(0, 'rgba(255, 179, 71, 0.55)');
      glow.addColorStop(1, 'rgba(255, 179, 71, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(sx - 26, sy + bob - 26, 52, 52);
      ctx.fillStyle = '#ffcf87';
      ctx.beginPath();
      ctx.arc(sx, sy + bob, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff8c42';
      ctx.beginPath();
      ctx.arc(sx, sy + bob + 1.5, 3.6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Oil flask: a little teal bottle that widens the lantern when drunk.
      ctx.fillStyle = 'rgba(127, 227, 195, 0.25)';
      ctx.beginPath();
      ctx.arc(sx, sy + bob, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.oil;
      ctx.beginPath();
      ctx.roundRect(sx - 6, sy + bob - 4, 12, 15, 4);
      ctx.fill();
      ctx.fillRect(sx - 2.5, sy + bob - 10, 5, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillRect(sx - 3.5, sy + bob - 1, 3, 8);
    }
  }

  function drawKey(world, key, toScreen, now) {
    const { maze } = world.level;
    if (!world.explored[key.cell] && world.light[key.cell] <= 0.02) return;
    const cx = cellX(maze, key.cell) + 0.5;
    const cy = cellY(maze, key.cell) + 0.5;
    const [sx, sy] = toScreen(cx, cy);
    const bob = Math.sin(now * 2.6 + key.cell * 1.7) * 3;
    const glow = ctx.createRadialGradient(sx, sy + bob, 1, sx, sy + bob, 30);
    glow.addColorStop(0, 'rgba(255, 224, 102, 0.5)');
    glow.addColorStop(1, 'rgba(255, 224, 102, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sx - 30, sy + bob - 30, 60, 60);
    ctx.strokeStyle = PALETTE.key;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(sx - 7, sy + bob, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(sx - 2, sy + bob);
    ctx.lineTo(sx + 13, sy + bob);
    ctx.moveTo(sx + 8, sy + bob);
    ctx.lineTo(sx + 8, sy + bob + 6);
    ctx.moveTo(sx + 13, sy + bob);
    ctx.lineTo(sx + 13, sy + bob + 7);
    ctx.stroke();
  }

  function drawGate(world, gate, toScreen) {
    const { maze } = world.level;
    const ax = cellX(maze, gate.a) + 0.5;
    const ay = cellY(maze, gate.a) + 0.5;
    const bx = cellX(maze, gate.b) + 0.5;
    const by = cellY(maze, gate.b) + 0.5;
    const midX = (ax + bx) / 2;
    const midY = (ay + by) / 2;
    const [sx, sy] = toScreen(midX, midY);
    const vertical = ax === bx; // passage runs north-south, door spans east-west
    const seen = world.explored[gate.a] || world.explored[gate.b];
    if (!seen && world.light[gate.a] <= 0.02 && world.light[gate.b] <= 0.02) return;
    ctx.save();
    ctx.translate(sx, sy);
    if (!vertical) ctx.rotate(Math.PI / 2);
    if (gate.open) {
      // Swung aside: a plank resting against the wall.
      ctx.fillStyle = 'rgba(140, 105, 70, 0.85)';
      ctx.fillRect(-CELL / 2, -4, 26, 8);
    } else {
      ctx.fillStyle = PALETTE.gate;
      ctx.beginPath();
      ctx.roundRect(-CELL / 2 + 3, -7, CELL - 6, 14, 3);
      ctx.fill();
      ctx.fillStyle = 'rgba(70, 48, 28, 0.9)';
      for (let i = -2; i <= 2; i += 1) ctx.fillRect(i * 13 - 1.5, -7, 3, 14);
      ctx.strokeStyle = PALETTE.key;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = PALETTE.key;
      ctx.beginPath();
      ctx.arc(0, 1.5, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPlayer(world, toScreen, now, flicker) {
    const player = world.player;
    const [sx, sy] = toScreen(player.x, player.y);
    const bob = player.moving ? Math.abs(Math.sin(player.walkPhase)) * 3.2 : Math.sin(now * 2) * 1.1;
    // Shadow.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.ellipse(sx, sy + 17, 15, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(sx, sy - bob);
    ctx.scale(player.facing, 1);
    // Cloak.
    ctx.fillStyle = PALETTE.cloak;
    ctx.beginPath();
    ctx.moveTo(-11, 16);
    ctx.quadraticCurveTo(-13, -4, -6, -13);
    ctx.quadraticCurveTo(0, -19, 7, -13);
    ctx.quadraticCurveTo(13, -3, 11, 16);
    ctx.quadraticCurveTo(0, 20, -11, 16);
    ctx.fill();
    ctx.fillStyle = 'rgba(120, 52, 16, 0.55)';
    ctx.beginPath();
    ctx.moveTo(-11, 16);
    ctx.quadraticCurveTo(0, 20, 11, 16);
    ctx.lineTo(9, 9);
    ctx.quadraticCurveTo(0, 12.5, -9, 9);
    ctx.closePath();
    ctx.fill();
    // Hood and face in shadow, two ember eyes.
    ctx.fillStyle = '#a34d1c';
    ctx.beginPath();
    ctx.arc(1, -13, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a1a12';
    ctx.beginPath();
    ctx.arc(3.5, -12, 5.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath();
    ctx.arc(5.4, -12.8, 1.15, 0, Math.PI * 2);
    ctx.arc(1.8, -12.8, 1.15, 0, Math.PI * 2);
    ctx.fill();
    // Arm out to the lantern, swinging as they walk.
    const swing = player.moving ? Math.sin(player.walkPhase) * 0.16 : Math.sin(now * 1.8) * 0.05;
    const handX = 13;
    const handY = -2 + swing * 10;
    ctx.strokeStyle = '#a34d1c';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(6, -4);
    ctx.lineTo(handX, handY);
    ctx.stroke();
    const lampX = handX + 3;
    const lampY = handY + 9 + swing * 7;
    const lampGlow = ctx.createRadialGradient(lampX, lampY, 1, lampX, lampY, 34 * flicker);
    lampGlow.addColorStop(0, 'rgba(255, 205, 120, 0.75)');
    lampGlow.addColorStop(1, 'rgba(255, 180, 90, 0)');
    ctx.fillStyle = lampGlow;
    ctx.fillRect(lampX - 36, lampY - 36, 72, 72);
    ctx.strokeStyle = '#3a2c1c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(lampX, lampY - 8);
    ctx.stroke();
    ctx.fillStyle = '#2e2418';
    ctx.beginPath();
    ctx.roundRect(lampX - 5.5, lampY - 8, 11, 15, 2.5);
    ctx.fill();
    ctx.fillStyle = '#ffe3a3';
    ctx.beginPath();
    ctx.roundRect(lampX - 3.4, lampY - 5.4, 6.8, 9.6, 2);
    ctx.fill();
    ctx.restore();
  }

  function panel(x, y, w, h, radius = 14) {
    ctx.fillStyle = PALETTE.panel;
    ctx.strokeStyle = PALETTE.panelEdge;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    ctx.stroke();
  }

  const formatTime = (seconds) => {
    const whole = Math.max(0, Math.ceil(seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  };

  function drawHud(world, view, now) {
    panel(18, 16, 560, 66);
    ctx.textAlign = 'left';
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `600 12px ${FONT}`;
    ctx.fillText('LEVEL', 38, 40);
    ctx.fillText('TIME', 128, 40);
    ctx.fillText('SCORE', 252, 40);
    ctx.fillText('EMBERS', 378, 40);
    ctx.fillText('KEYS', 468, 40);
    ctx.fillStyle = PALETTE.text;
    ctx.font = `700 27px ${FONT}`;
    ctx.fillText(String(world.levelNumber), 38, 70);
    const low = world.timeLeft <= 10 && world.screen === SCREEN_PLAY;
    ctx.fillStyle = low && Math.sin(now * 7) > -0.2 ? PALETTE.danger : PALETTE.text;
    ctx.fillText(formatTime(world.timeLeft), 128, 70);
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(world.score.toLocaleString('en-US'), 252, 70);
    ctx.fillStyle = PALETTE.ember;
    ctx.beginPath();
    ctx.arc(388, 61, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(String(world.embers), 402, 70);
    ctx.fillStyle = world.keysHeld > 0 ? PALETTE.key : PALETTE.muted;
    ctx.fillText(String(world.keysHeld), 468, 70);
    // Compass charges as little blue pips, with the key that fires them.
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `600 12px ${FONT}`;
    ctx.fillText('COMPASS [SPACE]', 38, 104);
    for (let i = 0; i < Math.max(world.compassCharges, 0); i += 1) {
      ctx.fillStyle = '#a8c8ff';
      ctx.beginPath();
      ctx.arc(150 + i * 18, 99, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (world.elapsed < world.oilUntil) {
      ctx.fillStyle = PALETTE.oil;
      ctx.font = `600 13px ${FONT}`;
      ctx.fillText(`lantern bright ${Math.ceil(world.oilUntil - world.elapsed)}s`, 220, 104);
    }
    if (view.muted) {
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `600 12px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText('MUTED [M]', FIELD.width - 24, FIELD.height - 20);
      ctx.textAlign = 'left';
    }
    drawMinimap(world, now);
  }

  /** The map that fills as you go: explored corridors, the bearer, the exit once found. */
  function drawMinimap(world, now) {
    const { maze, exit, gates } = world.level;
    const maxW = 236;
    const maxH = 196;
    const cell = Math.min(maxW / maze.cols, maxH / maze.rows);
    const w = cell * maze.cols;
    const h = cell * maze.rows;
    const x0 = FIELD.width - 18 - w - 20;
    const y0 = 16;
    panel(x0, y0, w + 20, h + 44);
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('MAP', x0 + 12, y0 + 20);
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(world.exploredShare() * 100)}% explored`, x0 + w + 8, y0 + 20);
    ctx.textAlign = 'left';
    const mx = x0 + 10;
    const my = y0 + 30;
    ctx.fillStyle = 'rgba(7, 10, 22, 0.9)';
    ctx.fillRect(mx, my, w, h);
    for (let y = 0; y < maze.rows; y += 1) {
      for (let x = 0; x < maze.cols; x += 1) {
        const index = y * maze.cols + x;
        if (!world.explored[index]) continue;
        const light = world.light[index];
        ctx.fillStyle = light > 0.05
          ? mix(rgb('#39447c'), rgb('#93a5e8'), Math.min(1, light * 1.3))
          : '#2e3866';
        ctx.fillRect(mx + x * cell, my + y * cell, cell + 0.5, cell + 0.5);
      }
    }
    // Explored walls, so the map reads as corridors rather than blobs.
    ctx.strokeStyle = 'rgba(10, 12, 26, 0.95)';
    ctx.lineWidth = Math.max(1, cell * 0.22);
    ctx.beginPath();
    for (let y = 0; y < maze.rows; y += 1) {
      for (let x = 0; x < maze.cols; x += 1) {
        const index = y * maze.cols + x;
        if (!world.explored[index]) continue;
        const walls = maze.walls[index];
        if (walls & 1) { ctx.moveTo(mx + x * cell, my + y * cell); ctx.lineTo(mx + (x + 1) * cell, my + y * cell); }
        if (walls & 8) { ctx.moveTo(mx + x * cell, my + y * cell); ctx.lineTo(mx + x * cell, my + (y + 1) * cell); }
        if (y === maze.rows - 1 && walls & 4) { ctx.moveTo(mx + x * cell, my + (y + 1) * cell); ctx.lineTo(mx + (x + 1) * cell, my + (y + 1) * cell); }
        if (x === maze.cols - 1 && walls & 2) { ctx.moveTo(mx + (x + 1) * cell, my + y * cell); ctx.lineTo(mx + (x + 1) * cell, my + (y + 1) * cell); }
      }
    }
    ctx.stroke();
    for (const gate of gates) {
      if (gate.open || !(world.explored[gate.a] || world.explored[gate.b])) continue;
      const gx = mx + ((cellX(maze, gate.a) + cellX(maze, gate.b)) / 2 + 0.5) * cell;
      const gy = my + ((cellY(maze, gate.a) + cellY(maze, gate.b)) / 2 + 0.5) * cell;
      ctx.fillStyle = PALETTE.gate;
      ctx.fillRect(gx - cell * 0.32, gy - cell * 0.32, cell * 0.64, cell * 0.64);
    }
    if (world.explored[exit]) {
      const ex = mx + (cellX(maze, exit) + 0.5) * cell;
      const ey = my + (cellY(maze, exit) + 0.5) * cell;
      ctx.fillStyle = PALETTE.exit;
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(3, cell * 0.42) * (1 + 0.15 * Math.sin(now * 4)), 0, Math.PI * 2);
      ctx.fill();
    }
    const px = mx + world.player.x * cell;
    const py = my + world.player.y * cell;
    ctx.fillStyle = 'rgba(255, 217, 138, 0.35)';
    ctx.beginPath();
    ctx.arc(px, py, Math.max(5, cell * 0.85), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.player;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(2.6, cell * 0.4), 0, Math.PI * 2);
    ctx.fill();
  }

  function centreText(text, y, font, colour) {
    ctx.font = font;
    ctx.fillStyle = colour;
    ctx.textAlign = 'center';
    ctx.fillText(text, FIELD.width / 2, y);
    ctx.textAlign = 'left';
  }

  function drawTitle(world, view, now) {
    ctx.fillStyle = 'rgba(5, 7, 16, 0.45)';
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);
    panel(FIELD.width / 2 - 360, 128, 720, 452, 22);
    // A little lantern mark above the name.
    const lx = FIELD.width / 2;
    const ly = 196 + Math.sin(now * 2) * 3;
    const glow = ctx.createRadialGradient(lx, ly, 2, lx, ly, 66);
    glow.addColorStop(0, 'rgba(255, 205, 120, 0.8)');
    glow.addColorStop(1, 'rgba(255, 180, 90, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(lx - 68, ly - 68, 136, 136);
    ctx.fillStyle = '#2e2418';
    ctx.beginPath();
    ctx.roundRect(lx - 13, ly - 19, 26, 36, 5);
    ctx.fill();
    ctx.fillStyle = '#ffe3a3';
    ctx.beginPath();
    ctx.roundRect(lx - 8, ly - 13, 16, 23, 4);
    ctx.fill();
    centreText('LANTERN DEEP', 292, `700 64px ${TITLE_FONT}`, PALETTE.text);
    centreText('Carry the light. Beat the clock. Find the way out.', 330, `italic 20px ${TITLE_FONT}`, PALETTE.muted);
    const lines = [
      ['Move', 'WASD / arrow keys, hold mouse, or drag'],
      ['Compass', 'Space — a brief trail to the exit (limited)'],
      ['Embers', 'worth points and +2 seconds each'],
      ['Oil', 'widens your lantern for a few seconds'],
      ['Keys', 'open the gates that bar the direct route'],
    ];
    lines.forEach(([label, text], i) => {
      const y = 382 + i * 32;
      ctx.font = `700 17px ${FONT}`;
      ctx.fillStyle = PALETTE.ember;
      ctx.textAlign = 'right';
      ctx.fillText(label, FIELD.width / 2 - 18, y);
      ctx.font = `400 17px ${FONT}`;
      ctx.fillStyle = PALETTE.text;
      ctx.textAlign = 'left';
      ctx.fillText(text, FIELD.width / 2 + 6, y);
    });
    ctx.textAlign = 'left';
    const blink = 0.65 + 0.35 * Math.sin(now * 3.4);
    centreText('Press Enter or tap to begin', 556, `700 21px ${FONT}`, `rgba(242, 240, 230, ${blink})`);
    if (view.best > 0) {
      centreText(`Best run: ${view.best.toLocaleString('en-US')}`, 604, `600 16px ${FONT}`, PALETTE.muted);
    }
  }

  function drawClear(world, now) {
    ctx.fillStyle = 'rgba(5, 7, 16, 0.42)';
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);
    panel(FIELD.width / 2 - 300, 196, 600, 330, 22);
    centreText(`Level ${world.lastClear.level} clear`, 272, `700 46px ${TITLE_FONT}`, PALETTE.exit);
    centreText(`Time to spare ${formatTime(world.lastClear.timeLeft)}  ·  bonus +${world.lastClear.timeBonus}`, 324, `400 20px ${FONT}`, PALETTE.text);
    centreText(`Map explored ${Math.round(world.lastClear.explored * 100)}%  ·  embers ${world.embers}`, 360, `400 20px ${FONT}`, PALETTE.text);
    centreText(`Score ${world.score.toLocaleString('en-US')}`, 404, `700 26px ${FONT}`, PALETTE.ember);
    const blink = 0.65 + 0.35 * Math.sin(now * 3.4);
    centreText(`Enter for level ${world.levelNumber + 1} — bigger, darker, less slack`, 472, `600 18px ${FONT}`, `rgba(242, 240, 230, ${blink})`);
  }

  function drawOver(world, view, now) {
    ctx.fillStyle = 'rgba(5, 7, 16, 0.55)';
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);
    panel(FIELD.width / 2 - 320, 176, 640, 372, 22);
    centreText('The lantern goes out', 258, `700 46px ${TITLE_FONT}`, PALETTE.text);
    centreText(`You reached level ${world.levelNumber} and cleared ${world.levelsCleared}`, 312, `400 20px ${FONT}`, PALETTE.muted);
    centreText(`Score ${world.score.toLocaleString('en-US')}  ·  embers ${world.embers}`, 362, `700 27px ${FONT}`, PALETTE.ember);
    if (view.best > 0) {
      centreText(world.score >= view.best ? 'A new best run' : `Best run ${view.best.toLocaleString('en-US')}`,
        404, `600 18px ${FONT}`, PALETTE.muted);
    }
    const blink = 0.65 + 0.35 * Math.sin(now * 3.4);
    centreText('Press Enter or tap to relight and run again', 482, `700 20px ${FONT}`, `rgba(242, 240, 230, ${blink})`);
  }

  function drawStick(input) {
    if (!input.stickActive) return;
    ctx.strokeStyle = 'rgba(220, 228, 255, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(input.stickX, input.stickY, 52, 0, Math.PI * 2);
    ctx.stroke();
    const dx = input.pointerX - input.stickX;
    const dy = input.pointerY - input.stickY;
    const dist = Math.hypot(dx, dy);
    const cap = Math.min(dist, 52);
    const kx = input.stickX + (dist > 0 ? (dx / dist) * cap : 0);
    const ky = input.stickY + (dist > 0 ? (dy / dist) * cap : 0);
    ctx.fillStyle = 'rgba(255, 217, 138, 0.85)';
    ctx.beginPath();
    ctx.arc(kx, ky, 22, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Draw one frame. `view` carries what the world does not: best score, pause and mute
   * flags, the input state for the touch stick, fresh events, and frame time for particles.
   */
  function draw(world, view) {
    const now = view.now;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PALETTE.night;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);
    handleEvents(view.events ?? []);
    updateParticles(view.dt ?? 0, world);
    const cam = camera(world, view.snapCamera);
    drawMaze(world, cam, now);
    if (world.screen === SCREEN_PLAY || world.screen === SCREEN_CLEAR) drawHud(world, view, now);
    if (world.screen === SCREEN_TITLE) drawTitle(world, view, now);
    if (world.screen === SCREEN_CLEAR) drawClear(world, now);
    if (world.screen === SCREEN_OVER) drawOver(world, view, now);
    if (view.paused && world.screen === SCREEN_PLAY) {
      ctx.fillStyle = 'rgba(5, 7, 16, 0.55)';
      ctx.fillRect(0, 0, FIELD.width, FIELD.height);
      centreText('Paused', FIELD.height / 2 - 8, `700 44px ${TITLE_FONT}`, PALETTE.text);
      centreText('P or Esc to resume', FIELD.height / 2 + 36, `400 18px ${FONT}`, PALETTE.muted);
    }
    if (view.input) drawStick(view.input);
  }

  return { draw, toLogical, resize };
}
