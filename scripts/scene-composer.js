/**
 * Turns a Scene document into a plain, renderable view model.
 *
 * Everything here reads the document only — no canvas, no import, no writes —
 * so it works identically on a Scene sitting in a locked compendium and on one
 * already in the world.
 *
 * Coordinate space: the model is expressed in *canvas space*, the same space
 * placeable `x`/`y` live in. That space is `dimensions.width` x
 * `dimensions.height` and includes the scene's padding; the map itself occupies
 * `dimensions.sceneRect`. Rendering the full canvas rect means every placeable
 * can be positioned at its raw coordinates with no translation.
 */

const VIDEO_RE = /\.(mp4|webm|m4v|ogv)(\?.*)?$/i;

/** Wildcard token art resolves through the FilePicker; cache what we resolve. */
const wildcardCache = new Map();

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

export function isVideo(src) {
  if (!src) return false;
  const helper = foundry.helpers?.media?.VideoHelper;
  if (helper?.hasVideoExtension) return helper.hasVideoExtension(src);
  return VIDEO_RE.test(src);
}

/**
 * Normalise a colour to a CSS string.
 *
 * ColorField#initialize hands back a Color instance (which extends Number), not
 * a string, so anything reading these straight out of a document gets an object.
 * An invalid Color stringifies to "", which falls back here.
 *
 * @param {Color|string|number|null|undefined} value
 * @param {string|null} [fallback]
 * @returns {string|null}
 */
function readColor(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return foundry.utils.Color.from(value).css || fallback;
  return value.css || String(value) || fallback;
}

/**
 * A texture placement config, normalised across the several shapes Foundry uses
 * for it (Level#textures, TextureData on tiles/tokens/notes).
 */
function readTextureConfig(tex = {}) {
  return {
    anchorX: tex.anchorX ?? 0.5,
    anchorY: tex.anchorY ?? 0.5,
    offsetX: tex.offsetX ?? 0,
    offsetY: tex.offsetY ?? 0,
    fit: tex.fit ?? 'fill',
    scaleX: tex.scaleX ?? 1,
    scaleY: tex.scaleY ?? 1,
    rotation: tex.rotation ?? 0,
    tint: readColor(tex.tint, '#ffffff'),
  };
}

/**
 * Resolve a wildcard art path (tokens/goblin*.webp) to a concrete file.
 * Returns the original path if browsing is unavailable or matches nothing,
 * which simply renders as a broken image rather than throwing.
 */
export async function resolveWildcard(src) {
  if (!src || !src.includes('*')) return src;
  if (wildcardCache.has(src)) return wildcardCache.get(src);
  let resolved = src;
  try {
    const FP = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    const result = await FP.browse('data', src, { wildcard: true });
    if (result?.files?.length) resolved = result.files[0];
  } catch (err) {
    // A missing directory or a restricted player just gets the raw path back.
  }
  wildcardCache.set(src, resolved);
  return resolved;
}

/** The set of Level ids a placeable belongs to. An empty array means "all levels". */
function readLevels(doc) {
  const levels = doc.levels;
  if (!levels || !levels.size) return [];
  return [...levels];
}

/* -------------------------------------------- */
/*  Levels                                      */
/* -------------------------------------------- */

/**
 * Normalise the scene's Levels (v14) or synthesise a single implicit level from
 * the legacy background/foreground fields (v13).
 */
function composeLevels(scene) {
  const levels = scene.levels;

  if (levels?.size) {
    return [...levels]
      .sort((a, b) => (a.sort - b.sort) || ((a.elevation?.bottom ?? 0) - (b.elevation?.bottom ?? 0)))
      .map(level => ({
        id: level.id,
        name: level.name,
        sort: level.sort ?? 0,
        elevation: {
          bottom: level.elevation?.bottom ?? 0,
          top: level.elevation?.top ?? null,
        },
        color: readColor(level.background?.color, '#999999'),
        background: {
          src: level.background?.src ?? null,
          tint: readColor(level.background?.tint, '#ffffff'),
        },
        foreground: {
          src: level.foreground?.src ?? null,
          tint: readColor(level.foreground?.tint, '#ffffff'),
        },
        textures: readTextureConfig(level.textures),
      }));
  }

  // v13 and earlier: read _source so the v14 deprecation shims stay quiet.
  const src = scene._source ?? scene;
  const bg = src.background ?? {};
  const fg = src.foreground;
  return [{
    id: '__legacy__',
    name: scene.name,
    sort: 0,
    elevation: { bottom: 0, top: src.foregroundElevation ?? null },
    color: readColor(src.backgroundColor, '#999999'),
    background: { src: bg.src ?? null, tint: readColor(bg.tint, '#ffffff') },
    foreground: { src: typeof fg === 'string' ? fg : (fg?.src ?? null), tint: '#ffffff' },
    textures: readTextureConfig(bg),
  }];
}

/* -------------------------------------------- */
/*  Placeables                                  */
/* -------------------------------------------- */

function composeTiles(scene) {
  return [...scene.tiles]
    .sort((a, b) => (a.elevation - b.elevation) || (a.sort - b.sort))
    .map(tile => ({
      id: tile.id,
      src: tile.texture?.src ?? null,
      video: isVideo(tile.texture?.src),
      // A v14 tile's x/y is where its texture anchor sits, not its top-left
      // corner. applyTextureFit puts the anchor at the centre of the target rect,
      // so centre the rect on that point.
      rect: {
        x: tile.x - (tile.width / 2),
        y: tile.y - (tile.height / 2),
        width: tile.width,
        height: tile.height,
      },
      rotation: tile.rotation ?? 0,
      alpha: tile.alpha ?? 1,
      hidden: !!tile.hidden,
      elevation: tile.elevation ?? 0,
      texture: readTextureConfig(tile.texture),
      levels: readLevels(tile),
    }));
}

function composeTokens(scene) {
  const dispositions = CONST.TOKEN_DISPOSITIONS;
  const dispositionClass = {
    [dispositions.SECRET]: 'secret',
    [dispositions.HOSTILE]: 'hostile',
    [dispositions.NEUTRAL]: 'neutral',
    [dispositions.FRIENDLY]: 'friendly',
  };

  return [...scene.tokens]
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .map(token => {
      // getSize() applies the hex-grid width adjustment for us and needs no canvas.
      const size = token.getSize?.() ?? {
        width: (token.width ?? 1) * scene.grid.size,
        height: (token.height ?? 1) * scene.grid.size,
      };
      const ring = token.ring ?? {};
      const useSubject = !!(ring.enabled && ring.subject?.texture);
      const src = useSubject ? ring.subject.texture : (token.texture?.src ?? null);
      return {
        id: token.id,
        name: token.name,
        src,
        video: isVideo(src),
        rect: { x: token.x, y: token.y, width: size.width, height: size.height },
        rotation: token.lockRotation ? 0 : (token.rotation ?? 0),
        alpha: token.alpha ?? 1,
        hidden: !!token.hidden,
        elevation: token.elevation ?? 0,
        disposition: dispositionClass[token.disposition] ?? 'neutral',
        ring: ring.enabled ? {
          color: readColor(ring.colors?.ring),
          background: readColor(ring.colors?.background),
          subjectScale: ring.subject?.scale ?? 1,
        } : null,
        texture: readTextureConfig(token.texture),
        // Unlike other placeables, a token is on exactly one level.
        levels: token.level ? [token.level] : [],
      };
    });
}

function composeNotes(scene) {
  const anchors = CONST.TEXT_ANCHOR_POINTS;
  const anchorClass = {
    [anchors.CENTER]: 'center',
    [anchors.BOTTOM]: 'bottom',
    [anchors.TOP]: 'top',
    [anchors.LEFT]: 'left',
    [anchors.RIGHT]: 'right',
  };

  return [...scene.notes].map(note => ({
    id: note.id,
    src: note.texture?.src ?? null,
    // The linked JournalEntry lives in the same un-imported compendium, so fall
    // back to the note's own label rather than trying to dereference it.
    text: note.text || '',
    size: note.iconSize ?? 40,
    x: note.x,
    y: note.y,
    fontSize: note.fontSize ?? 32,
    fontFamily: note.fontFamily || null,
    textColor: readColor(note.textColor, '#ffffff'),
    textAnchor: anchorClass[note.textAnchor] ?? 'bottom',
    tint: readColor(note.texture?.tint, '#ffffff'),
    levels: readLevels(note),
  }));
}

function composeLights(scene, distancePixels) {
  return [...scene.lights].map(light => {
    const cfg = light.config ?? {};
    return {
      id: light.id,
      x: light.x,
      y: light.y,
      dim: (cfg.dim ?? 0) * distancePixels,
      bright: (cfg.bright ?? 0) * distancePixels,
      color: readColor(cfg.color, '#ffffff'),
      alpha: cfg.alpha ?? 0.5,
      angle: cfg.angle ?? 360,
      rotation: light.rotation ?? 0,
      hidden: !!light.hidden,
      levels: readLevels(light),
    };
  });
}

function composeSounds(scene, distancePixels) {
  return [...scene.sounds].map(sound => ({
    id: sound.id,
    x: sound.x,
    y: sound.y,
    radius: (sound.radius ?? 0) * distancePixels,
    hidden: !!sound.hidden,
    levels: readLevels(sound),
  }));
}

function composeWalls(scene) {
  const doors = CONST.WALL_DOOR_TYPES;
  const states = CONST.WALL_DOOR_STATES;
  // v14 renamed WALL_SENSE_TYPES to EDGE_SENSE_TYPES; both name the same values.
  const senses = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? {};

  return [...scene.walls].map(wall => {
    let kind = 'normal';
    if (wall.door === doors.SECRET) kind = 'secret';
    else if (wall.door === doors.DOOR) kind = wall.ds === states.LOCKED ? 'locked' : 'door';
    else if (wall.sight === senses.NONE) kind = 'invisible';
    else if (wall.sight === senses.LIMITED || wall.sight === senses.PROXIMITY) kind = 'terrain';
    return { id: wall.id, c: wall.c, kind, levels: readLevels(wall) };
  });
}

function composeDrawings(scene) {
  const T = foundry.data.ShapeData?.TYPES ?? { RECTANGLE: 'r', CIRCLE: 'c', ELLIPSE: 'e', POLYGON: 'p' };
  const fillTypes = CONST.DRAWING_FILL_TYPES;

  return [...scene.drawings]
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .map(drawing => {
      const shape = drawing.shape ?? {};
      let type = 'rect';
      if (shape.type === T.ELLIPSE) type = 'ellipse';
      else if (shape.type === T.CIRCLE) type = 'circle';
      else if (shape.type === T.POLYGON) type = 'polygon';
      return {
        id: drawing.id,
        type,
        x: drawing.x,
        y: drawing.y,
        width: shape.width ?? 0,
        height: shape.height ?? 0,
        radius: shape.radius ?? 0,
        points: shape.points ?? [],
        rotation: drawing.rotation ?? 0,
        fill: drawing.fillType === fillTypes.NONE ? null : readColor(drawing.fillColor, '#ffffff'),
        fillAlpha: drawing.fillAlpha ?? 0.5,
        stroke: drawing.strokeWidth > 0 ? readColor(drawing.strokeColor, '#ffffff') : null,
        strokeWidth: drawing.strokeWidth ?? 0,
        strokeAlpha: drawing.strokeAlpha ?? 1,
        text: drawing.text || '',
        fontSize: drawing.fontSize ?? 48,
        fontFamily: drawing.fontFamily || null,
        textColor: readColor(drawing.textColor, '#ffffff'),
        textAlpha: drawing.textAlpha ?? 1,
        hidden: !!drawing.hidden,
        levels: readLevels(drawing),
      };
    });
}

function composeRegions(scene) {
  return [...(scene.regions ?? [])].map(region => ({
    id: region.id,
    name: region.name,
    color: readColor(region.color, '#ffffff'),
    shapes: [...(region.shapes ?? [])].map(shape => ({
      type: shape.type,
      hole: !!shape.hole,
      x: shape.x ?? 0,
      y: shape.y ?? 0,
      width: shape.width ?? 0,
      height: shape.height ?? 0,
      radius: shape.radius ?? 0,
      radiusX: shape.radiusX ?? 0,
      radiusY: shape.radiusY ?? 0,
      rotation: shape.rotation ?? 0,
      anchorX: shape.anchorX ?? 0,
      anchorY: shape.anchorY ?? 0,
      points: shape.points ?? [],
    })),
    levels: readLevels(region),
  }));
}

/* -------------------------------------------- */
/*  Lighting                                    */
/* -------------------------------------------- */

/**
 * Everything the lighting preview needs: the scene's darkness, each source that
 * would really emit (hidden ones do not), and the walls that stop light.
 */
function composeLighting(scene, distancePixels) {
  const env = scene.environment ?? {};
  const global = env.globalLight ?? {};

  // externalRadius: a token's light is measured from its edge, not its centre.
  const readSource = (cfg, { externalRadius = 0, ...placement }) => {
    const reach = units => (units ? (units * distancePixels) + externalRadius : 0);
    return {
      ...placement,
      externalRadius,
      dim: reach(cfg.dim),
      bright: reach(cfg.bright),
      angle: cfg.angle ?? 360,
      color: readColor(cfg.color),
      alpha: cfg.alpha ?? 0.5,
      attenuation: cfg.attenuation ?? 0.5,
      negative: !!cfg.negative,
      darkness: { min: cfg.darkness?.min ?? 0, max: cfg.darkness?.max ?? 1 },
    };
  };

  const sources = [];
  for (const light of scene.lights) {
    if (light.hidden) continue;
    sources.push(readSource(light.config ?? {}, {
      x: light.x, y: light.y, rotation: light.rotation ?? 0, walls: light.walls ?? true, levels: readLevels(light),
    }));
  }
  for (const token of scene.tokens) {
    if (token.hidden || !(token.light?.dim || token.light?.bright)) continue;
    const { width, height } = token.getSize();
    const { x, y } = token.getCenterPoint();
    sources.push(readSource(token.light, {
      x, y, rotation: token.rotation ?? 0, walls: true, levels: token.level ? [token.level] : [],
      externalRadius: Math.min(width, height) / 2,
    }));
  }

  const walls = [];
  for (const wall of scene.walls) {
    const isOpen = (wall.door !== CONST.WALL_DOOR_TYPES.NONE) && (wall.ds === CONST.WALL_DOOR_STATES.OPEN);
    if (isOpen || (wall.light === CONST.EDGE_SENSE_TYPES.NONE)) continue;
    walls.push({
      c: wall.c,
      type: wall.light,
      dir: wall.dir,
      threshold: (wall.threshold?.light ?? 0) * distancePixels,
      levels: readLevels(wall),
    });
  }

  return {
    darkness: env.darknessLevel ?? 0,
    globalLight: {
      enabled: !!global.enabled,
      bright: !!global.bright,
      min: global.darkness?.min ?? 0,
      max: global.darkness?.max ?? 1,
    },
    sources: sources.filter(s => (s.dim || s.bright) && s.angle),
    walls,
  };
}

/* -------------------------------------------- */
/*  Grid                                        */
/* -------------------------------------------- */

/**
 * Grid outlines as polygon point arrays, derived from the scene's own grid
 * object. Going through getOffsetRange/getVertices means square, hex-row and
 * hex-column grids all come out correct without special-casing.
 */
function composeGrid(scene, dimensions) {
  const grid = scene.grid;
  if (!grid || grid.type === CONST.GRID_TYPES.GRIDLESS) return null;

  const rect = dimensions.sceneRect;
  const polygons = [];
  try {
    const [i0, j0, i1, j1] = grid.getOffsetRange(rect);
    // Guard against pathological grids (a tiny grid size on a huge scene)
    // producing hundreds of thousands of DOM-bound polygons.
    if ((i1 - i0) * (j1 - j0) > 20000) return null;
    for (let i = i0; i < i1; i++) {
      for (let j = j0; j < j1; j++) {
        const vertices = grid.getVertices({ i, j });
        if (vertices?.length) polygons.push(vertices.map(v => [v.x, v.y]));
      }
    }
  } catch (err) {
    return null;
  }

  return {
    polygons,
    color: readColor(scene.grid.color, '#000000'),
    alpha: scene.grid.alpha ?? 0.2,
    thickness: scene.grid.thickness ?? 1,
  };
}

/* -------------------------------------------- */
/*  Entry point                                 */
/* -------------------------------------------- */

/**
 * Build the full view model for a Scene.
 * @param {Scene} scene
 * @returns {Promise<object>}
 */
export async function composeScene(scene) {
  const d = scene.dimensions;
  const distancePixels = d.distancePixels ?? (scene.grid.size / scene.grid.distance);

  const model = {
    uuid: scene.uuid,
    name: scene.name,
    thumb: scene.thumb ?? null,
    dimensions: {
      width: d.width,
      height: d.height,
      sceneX: d.sceneX,
      sceneY: d.sceneY,
      sceneWidth: d.sceneWidth,
      sceneHeight: d.sceneHeight,
      gridSize: scene.grid.size,
      gridDistance: scene.grid.distance,
      gridUnits: scene.grid.units,
      gridType: scene.grid.type,
      distancePixels,
    },
    levels: composeLevels(scene),
    tiles: composeTiles(scene),
    tokens: composeTokens(scene),
    notes: composeNotes(scene),
    lights: composeLights(scene, distancePixels),
    sounds: composeSounds(scene, distancePixels),
    walls: composeWalls(scene),
    drawings: composeDrawings(scene),
    regions: composeRegions(scene),
    lighting: composeLighting(scene, distancePixels),
    grid: composeGrid(scene, d),
  };

  // Resolve wildcard token art up front so the render pass stays synchronous.
  await Promise.all(model.tokens.map(async token => {
    if (token.src?.includes('*')) token.src = await resolveWildcard(token.src);
  }));

  model.hasAnyImage = model.levels.some(l => l.background.src || l.foreground.src)
    || model.tiles.some(t => t.src);

  return model;
}

/**
 * The rect the background occupies in canvas space — the target every level
 * texture is fitted into.
 */
export function sceneRectOf(dimensions) {
  return {
    x: dimensions.sceneX,
    y: dimensions.sceneY,
    width: dimensions.sceneWidth,
    height: dimensions.sceneHeight,
  };
}

/**
 * Replicate PrimarySpriteMesh#resize plus the anchor/offset/rotation placement
 * PrimaryCanvasGroup applies to a level texture, and write the result onto a DOM
 * element as absolute positioning.
 *
 * @param {HTMLElement} el          An img or video whose natural size is known.
 * @param {number} naturalWidth
 * @param {number} naturalHeight
 * @param {{x: number, y: number, width: number, height: number}} target
 * @param {object} cfg              A normalised texture config.
 */
export function applyTextureFit(el, naturalWidth, naturalHeight, target, cfg) {
  if (!naturalWidth || !naturalHeight) return;

  let sx;
  let sy;
  switch (cfg.fit) {
    case 'cover':
      sx = sy = Math.max(target.width / naturalWidth, target.height / naturalHeight);
      break;
    case 'contain':
      sx = sy = Math.min(target.width / naturalWidth, target.height / naturalHeight);
      break;
    case 'width':
      sx = sy = target.width / naturalWidth;
      break;
    case 'height':
      sx = sy = target.height / naturalHeight;
      break;
    case 'fill':
    default:
      sx = target.width / naturalWidth;
      sy = target.height / naturalHeight;
      break;
  }
  sx *= cfg.scaleX;
  sy *= cfg.scaleY;

  const width = Math.abs(sx * naturalWidth);
  const height = Math.abs(sy * naturalHeight);
  const centerX = target.x + (target.width / 2) + cfg.offsetX;
  const centerY = target.y + (target.height / 2) + cfg.offsetY;

  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  el.style.left = `${centerX - (cfg.anchorX * width)}px`;
  el.style.top = `${centerY - (cfg.anchorY * height)}px`;
  el.style.transformOrigin = `${cfg.anchorX * 100}% ${cfg.anchorY * 100}%`;

  const transforms = [];
  if (cfg.rotation) transforms.push(`rotate(${cfg.rotation}deg)`);
  if (sx < 0 || sy < 0) transforms.push(`scale(${sx < 0 ? -1 : 1}, ${sy < 0 ? -1 : 1})`);
  el.style.transform = transforms.join(' ');
}
