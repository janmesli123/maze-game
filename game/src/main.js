// Boot and the frame loop: fixed-step simulation with an accumulator, pointer steering
// blended with keys, pause and mute, best-score keeping, and the ?shot= screenshot scenes
// staged once and held still for the camera.
import { BEST_KEY, CELL, FIELD, STEP } from './config.js';
import { createInput } from './input.js';
import { seedFromLocation } from './random.js';
import { createRenderer } from './render.js';
import { stageShot } from './shots.js';
import { createAudio } from './audio.js';
import { SCREEN_OVER, SCREEN_PLAY, createWorld } from './world.js';

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const renderer = createRenderer(canvas);
const input = createInput(canvas, renderer.toLogical);
const audio = createAudio();
const params = new URLSearchParams(window.location.search);
const world = createWorld(seedFromLocation(window.location.search));

let best = 0;
try {
  best = Number.parseInt(window.localStorage.getItem(BEST_KEY) ?? '0', 10) || 0;
} catch {
  best = 0; // storage may be unavailable; the game plays the same without it
}

const shot = params.get('shot');
if (shot) {
  stageShot(shot, world);
  // One still frame for the camera: fixed clock, snapped camera, no particles mid-flight.
  renderer.draw(world, { best, paused: false, muted: false, input: null, events: [], dt: 0, now: 12.35, snapCamera: true });
} else {
  world.toTitle();
  let paused = false;
  let accumulator = 0;
  let last = performance.now();
  let announced = '';

  const announce = (text) => {
    if (text !== announced) {
      announced = text;
      status.textContent = text;
    }
  };

  function frame(nowMs) {
    requestAnimationFrame(frame);
    const frameDt = Math.min(0.1, (nowMs - last) / 1000);
    last = nowMs;
    const pressed = input.consume();
    if (pressed.mute) audio.toggleMute();
    if (pressed.pause && world.screen === SCREEN_PLAY) paused = !paused;
    if (pressed.confirm || pressed.compass) audio.unlock();

    const events = [];
    if (!paused) {
      accumulator += frameDt;
      let first = true;
      while (accumulator >= STEP) {
        accumulator -= STEP;
        // Pointer steering: hold to walk toward the pointer; keys win when both are used.
        let { moveX, moveY } = input;
        if (moveX === 0 && moveY === 0 && input.pointerDown && world.screen === SCREEN_PLAY) {
          // The camera centres the player closely enough that screen direction from the
          // centre is walking direction; a small dead zone stops jitter at the middle.
          const dx = input.pointerX - FIELD.width / 2;
          const dy = input.pointerY - FIELD.height / 2;
          const dist = Math.hypot(dx, dy);
          if (dist > CELL * 0.35) {
            moveX = dx / dist;
            moveY = dy / dist;
          }
        }
        events.push(...world.step(STEP, {
          moveX,
          moveY,
          compass: first && pressed.compass,
          confirm: first && pressed.confirm,
        }));
        first = false;
      }
    }
    for (const event of events) audio.play(event);
    if (world.screen === SCREEN_OVER && world.score > best) {
      best = world.score;
      try {
        window.localStorage.setItem(BEST_KEY, String(best));
      } catch {
        // Best score is a nicety, never a requirement.
      }
    }
    announce(world.screen === SCREEN_PLAY
      ? `Level ${world.levelNumber}, ${Math.ceil(world.timeLeft)} seconds left, score ${world.score}`
      : world.screen === SCREEN_OVER
        ? `Run over. Score ${world.score}. Press Enter to play again.`
        : 'Lantern Deep. Press Enter to begin.');
    renderer.draw(world, {
      best,
      paused,
      muted: audio.muted,
      input,
      events,
      dt: paused ? 0 : frameDt,
      now: nowMs / 1000,
      snapCamera: false,
    });
  }
  requestAnimationFrame(frame);
}
