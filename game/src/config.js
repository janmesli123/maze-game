// Every tuning number and colour for Lantern Deep in one place. The playfield is a fixed
// 1280x720 logical area; the renderer scales it to the window, so no rule below depends on
// the screen size. World units are maze cells: one cell is CELL logical pixels square.

export const FIELD = { width: 1280, height: 720 };
export const CELL = 72;

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

export const PLAYER = {
  radius: 0.3, // in cells
  speed: 3.4, // cells per second at full tilt
  accel: 26, // cells per second^2 toward the wanted velocity
  lightCells: 3.4, // lantern reach, in corridor steps, before it fades out
  oilLightCells: 5.6, // reach while an oil flask burns
  oilSeconds: 9,
};

/**
 * How a level is sized and timed. Mazes grow two cells a level in each direction; the clock
 * is set from the true solution length, so a bigger maze earns its seconds and a wrong turn
 * is what spends them.
 */
export const LEVEL = {
  startCols: 13,
  startRows: 9,
  growCols: 2,
  growRows: 2,
  maxCols: 37,
  maxRows: 27,
  braid: 0.09, // share of dead ends knocked through into loops
  secondsPerSolutionCell: 0.52,
  slack: 1.3, // clock = route time * slack, plus a flat grace
  graceSeconds: 8,
  gatesFromLevel: 3, // locked gates (and their keys) join here
  secondGateFromLevel: 6,
  compassPerLevel: 1,
};

export const PICKUP = {
  emberScore: 25,
  emberSeconds: 2,
  oilScore: 10,
  clearScorePerSecond: 5,
  clearBase: 100,
};

export const PALETTE = {
  night: '#0b0e1a', // page backdrop and unexplored dark
  floor: '#2e3763', // corridor floor in full light
  floorDim: '#1e2547', // explored corridor, out of the light
  wall: '#525e9e', // wall block in full light
  wallTop: '#6b77b8', // wall top edge highlight
  wallDim: '#2c3560', // explored wall, out of the light
  player: '#ffd98a',
  cloak: '#e8833a',
  ember: '#ffb347',
  oil: '#7fe3c3',
  key: '#ffe066',
  gate: '#b08968',
  exit: '#2ee6a8',
  exitDeep: '#0e7c5c',
  panel: 'rgba(13, 16, 32, 0.82)',
  panelEdge: 'rgba(140, 155, 220, 0.35)',
  text: '#f2f0e6',
  muted: '#9aa3c7',
  danger: '#ff6b6b',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
export const TITLE_FONT = 'Georgia, "Times New Roman", serif';

/** Where the best run is kept between visits (this browser only). */
export const BEST_KEY = 'lantern-deep.best';
