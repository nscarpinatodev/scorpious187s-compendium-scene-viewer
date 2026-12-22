/**
 * An approximation of how the canvas would light a scene, painted onto a 2D canvas
 * that the stylesheet multiplies over the artwork.
 *
 * It follows core for what lights a scene: ambient colours, dim and bright radii,
 * cones, darkness activation ranges, global light, and walls that block light. It
 * does not attempt animation, colouration techniques or vision.
 */

/** Longest side of the backing canvas. Light is soft, so upscaling is invisible. */
const MAX_SIZE = 2048;

/** How long to compute before letting the browser breathe, in milliseconds. */
const TIME_SLICE = 24;

const TAU = Math.PI * 2;

/* -------------------------------------------- */
/*  Colour                                      */
/* -------------------------------------------- */

function toRGB(value) {
  const n = typeof value === 'string' ? parseInt(value.replace('#', ''), 16) : Number(value);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const mix = (a, b, weight) => a.map((v, i) => v + ((b[i] - v) * weight));

const css = rgb => `rgb(${rgb.map(v => Math.round(v)).join(' ')})`;

/** The ambient palette at a darkness level, as EnvironmentCanvasGroup derives it. */
function ambientColors(darkness) {
  const cfg = CONFIG.Canvas;
  const dark = toRGB(cfg.darknessColor ?? 0x303030);
  const daylight = toRGB(cfg.daylightColor ?? 0xEEEEEE);
  const brightest = toRGB(cfg.brightestColor ?? 0xFFFFFF);
  const background = mix(dark, daylight, 1 - darkness);
  const bright = mix(background, brightest, cfg.lightLevels?.bright ?? 1);
  return { dark, background, bright, dim: mix(background, bright, cfg.lightLevels?.dim ?? 0.25) };
}

/* -------------------------------------------- */
/*  Walls                                       */
/* -------------------------------------------- */

function distanceToSegment(x, y, [ax, ay, bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = (dx * dx) + (dy * dy);
  const t = lengthSquared ? Math.clamp((((x - ax) * dx) + ((y - ay) * dy)) / lengthSquared, 0, 1) : 0;
  return Math.hypot(ax + (t * dx) - x, ay + (t * dy) - y);
}

/** Does this wall stop light from this source, by the rules of ClockwiseSweepPolygon? */
function blocksSource(wall, source, radius) {
  const { x, y } = source;
  const distance = distanceToSegment(x, y, wall.c);
  if (distance >= radius) return false;

  // One-way walls ignore light arriving from the side they are open to.
  if (wall.dir) {
    const [ax, ay, bx, by] = wall.c;
    const orientation = ((ay - y) * (bx - x)) - ((ax - x) * (by - y));
    if (orientation) {
      const D = CONST.EDGE_DIRECTIONS;
      if ((orientation < 0 ? D.LEFT : D.RIGHT) === wall.dir) return false;
    }
  }

  // Threshold walls let light through when near (proximity) or far (distance).
  const T = CONST.EDGE_SENSE_TYPES;
  if (wall.threshold && (wall.type >= T.PROXIMITY)) {
    if (wall.type === T.PROXIMITY) return Math.max(distance - source.externalRadius, 0) >= wall.threshold;
    return (distance + source.externalRadius) <= wall.threshold;
  }
  return true;
}

/**
 * The area a source reaches, as [x, y] points: rays cast at every wall end and at
 * regular steps between, each stopped by the first wall that blocks it.
 * @param {object} source
 * @param {object[]} walls  Candidate walls, already filtered by level.
 * @returns {number[][]}
 */
export function lightPolygon(source, walls) {
  const { x, y } = source;
  const radius = Math.max(source.dim, source.bright);
  const segments = source.walls ? walls.filter(wall => blocksSource(wall, source, radius)) : [];

  // Angles are kept relative to the direction the source faces; 0 rotation is down.
  const facing = ((source.rotation + 90) * Math.PI) / 180;
  const isCone = source.angle < 360;
  const half = isCone ? (source.angle * Math.PI) / 360 : Math.PI;
  const angles = [-half, half];
  for (let i = 0; i < 72; i++) angles.push(((i / 72) * TAU) - Math.PI);
  for (const { c } of segments) {
    for (let i = 0; i < 4; i += 2) {
      const delta = Math.atan2(c[i + 1] - y, c[i] - x) - facing;
      const wrapped = delta - (TAU * Math.round(delta / TAU));
      angles.push(wrapped - 1e-4, wrapped, wrapped + 1e-4);
    }
  }

  const points = [];
  for (const angle of angles.filter(a => Math.abs(a) <= half).sort((a, b) => a - b)) {
    const dx = Math.cos(angle + facing);
    const dy = Math.sin(angle + facing);
    let nearest = radius;
    // A ray passes the first limited wall it meets and stops at the second.
    let firstLimited = Infinity;
    let secondLimited = Infinity;
    for (const { c: [ax, ay, bx, by], type } of segments) {
      const ex = bx - ax;
      const ey = by - ay;
      const cross = (dx * ey) - (dy * ex);
      if (!cross) continue;
      const t = (((ax - x) * ey) - ((ay - y) * ex)) / cross;
      const u = (((ax - x) * dy) - ((ay - y) * dx)) / cross;
      if ((t < 0) || (t >= nearest) || (u < 0) || (u > 1)) continue;
      if (type !== CONST.EDGE_SENSE_TYPES.LIMITED) nearest = t;
      else if (t < firstLimited) [firstLimited, secondLimited] = [t, firstLimited];
      else if (t < secondLimited) secondLimited = t;
    }
    const reach = Math.min(nearest, secondLimited);
    points.push([x + (dx * reach), y + (dy * reach)]);
  }
  if (isCone) points.push([x, y]);
  return points;
}

/* -------------------------------------------- */
/*  Overlay                                     */
/* -------------------------------------------- */

const sharesLevel = (a, b) => !a.length || !b.length || a.some(id => b.includes(id));

export class LightingOverlay {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} model  A composed scene.
   */
  constructor(canvas, model) {
    const { width, height } = model.dimensions;
    this.#lighting = model.lighting;
    this.#scale = Math.min(1, MAX_SIZE / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * this.#scale));
    canvas.height = Math.max(1, Math.round(height * this.#scale));
    this.#ctx = canvas.getContext('2d');
  }

  #ctx;

  #lighting;

  #scale;

  /** Computed polygons, by level and then source. Darkness does not affect them. */
  #polygons = new Map();

  /** Identifies the latest update, so that a superseded one can give up. */
  #latest = null;

  /**
   * Repaint for a level and darkness.
   * @param {object} state
   * @param {string} state.level     A level id, or "all".
   * @param {number} state.darkness  From 0 to 1.
   */
  async update({ level, darkness }) {
    const run = this.#latest = Symbol('lighting');
    const levels = level === 'all' ? [] : [level];
    const active = this.#lighting.sources.filter(source => sharesLevel(source.levels, levels)
      && (darkness >= source.darkness.min) && (darkness <= source.darkness.max));

    if (!this.#polygons.has(level)) this.#polygons.set(level, new Map());
    const polygons = this.#polygons.get(level);
    let sliceStart = performance.now();
    for (const source of active) {
      if (polygons.has(source)) continue;
      const reach = levels.length ? levels : source.levels;
      polygons.set(source, lightPolygon(source, this.#lighting.walls.filter(w => sharesLevel(w.levels, reach))));
      if ((performance.now() - sliceStart) < TIME_SLICE) continue;
      await new Promise(resolve => { setTimeout(resolve); });
      if (run !== this.#latest) return;
      sliceStart = performance.now();
    }
    this.#paint(active, polygons, darkness);
  }

  #paint(active, polygons, darkness) {
    const ctx = this.#ctx;
    const colors = ambientColors(darkness);
    const { globalLight } = this.#lighting;
    const isGlobal = globalLight.enabled && (darkness >= globalLight.min) && (darkness <= globalLight.max);
    let base = colors.background;
    if (isGlobal) base = globalLight.bright ? colors.bright : colors.dim;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = css(base);
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(this.#scale, 0, 0, this.#scale, 0, 0);

    // Overlapping lights take the brighter of the two, as on the canvas, and
    // sources of darkness then win over any light.
    ctx.globalCompositeOperation = 'lighten';
    for (const source of active) if (!source.negative) this.#fill(source, polygons.get(source), colors, base);
    ctx.globalCompositeOperation = 'darken';
    for (const source of active) if (source.negative) this.#fill(source, polygons.get(source), colors, base);
  }

  #fill(source, polygon, colors, base) {
    if (polygon.length < 3) return;
    const { x, y, dim, bright, attenuation, negative } = source;
    const radius = Math.max(dim, bright);
    const tint = color => (source.color && !negative
      ? mix(color, color.map((v, i) => (v * toRGB(source.color)[i]) / 255), source.alpha)
      : color);
    const inner = tint(negative ? mix(colors.dark, [0, 0, 0], 0.5) : colors.bright);
    const outer = tint(negative ? colors.dark : colors.dim);

    // Attenuation 0 gives hard edges at each radius; 1 blends across half of it.
    const ctx = this.#ctx;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    const soft = attenuation / 2;
    const ratio = Math.min(bright / radius, 1);
    const rim = 1 - soft;
    if (ratio >= 1) {
      gradient.addColorStop(0, css(inner));
      gradient.addColorStop(rim, css(inner));
    } else {
      const from = ratio * (1 - soft);
      const to = Math.min(ratio * (1 + soft), rim);
      gradient.addColorStop(0, css(ratio ? inner : outer));
      gradient.addColorStop(Math.min(from, to), css(ratio ? inner : outer));
      gradient.addColorStop(to, css(outer));
      gradient.addColorStop(rim, css(outer));
    }
    gradient.addColorStop(1, css(soft ? base : (ratio >= 1 ? inner : outer)));

    ctx.beginPath();
    polygon.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
  }
}
