// Keyboard, mouse and touch, unified into one polled state. Keys steer directly; holding
// the pointer (mouse or finger) steers toward it, with a virtual joystick drawn where the
// finger landed. One-shot presses (confirm, compass, pause, mute) latch until consumed.

const MOVE_KEYS = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
};

export function createInput(canvas, toLogical) {
  const held = new Set();
  const input = {
    moveX: 0,
    moveY: 0,
    pointerDown: false,
    pointerX: 0,
    pointerY: 0,
    stickX: 0, // where the touch joystick anchored, logical coords
    stickY: 0,
    stickActive: false,
    confirm: false,
    compass: false,
    pause: false,
    mute: false,
  };

  const refreshMove = () => {
    let x = 0;
    let y = 0;
    for (const code of held) {
      x += MOVE_KEYS[code][0];
      y += MOVE_KEYS[code][1];
    }
    input.moveX = x;
    input.moveY = y;
  };

  window.addEventListener('keydown', (event) => {
    if (MOVE_KEYS[event.code] || event.code === 'Space') event.preventDefault();
    if (event.repeat) return;
    if (MOVE_KEYS[event.code]) {
      held.add(event.code);
      refreshMove();
    } else if (event.code === 'Space' || event.code === 'KeyC') {
      input.compass = true;
      input.confirm = true;
    } else if (event.code === 'Enter') {
      input.confirm = true;
    } else if (event.code === 'KeyP' || event.code === 'Escape') {
      input.pause = true;
    } else if (event.code === 'KeyM') {
      input.mute = true;
    }
  });
  window.addEventListener('keyup', (event) => {
    if (held.delete(event.code)) refreshMove();
  });
  window.addEventListener('blur', () => {
    held.clear();
    refreshMove();
    input.pointerDown = false;
    input.stickActive = false;
  });

  const setPointer = (event) => {
    const point = toLogical(event.clientX, event.clientY);
    input.pointerX = point.x;
    input.pointerY = point.y;
  };
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    setPointer(event);
    input.pointerDown = true;
    input.confirm = true;
    if (event.pointerType === 'touch') {
      input.stickActive = true;
      input.stickX = input.pointerX;
      input.stickY = input.pointerY;
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    if (input.pointerDown) setPointer(event);
  });
  const release = () => {
    input.pointerDown = false;
    input.stickActive = false;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  /** Read and clear the one-shot presses; call once per simulation step. */
  input.consume = () => {
    const pressed = {
      confirm: input.confirm,
      compass: input.compass,
      pause: input.pause,
      mute: input.mute,
    };
    input.confirm = false;
    input.compass = false;
    input.pause = false;
    input.mute = false;
    return pressed;
  };

  return input;
}
