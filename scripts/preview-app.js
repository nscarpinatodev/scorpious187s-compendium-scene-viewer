import { MODULE_ID, LIB_ID, SETTINGS, LAYERS, LAYER_KEYS, ZOOM } from './constants.js';
import { composeScene, sceneRectOf, applyTextureFit } from './scene-composer.js';
import { LightingOverlay } from './lighting.js';
import { bringBackScenes, isStored } from './scene-storage.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Wall colours, following the canvas wall layer's conventions. */
const WALL_COLORS = {
  normal: '#ffffff',
  terrain: '#80ff80',
  invisible: '#a0a0ff',
  door: '#6666ff',
  locked: '#ff6666',
  secret: '#c86eff',
};

/**
 * A list of scenes to step through from the preview.
 * @typedef {object} SceneBrowser
 * @property {(id: string) => {index: number, total: number, place: string}} locate
 *                                              Where a scene is in it; index -1 if it is not.
 * @property {(id: string, delta: number) => void} step   Preview the scene this many further on.
 */

/**
 * A pan/zoom preview of a Scene, composited from its document data.
 *
 * The window is deliberately dumb about where the Scene came from: it takes a
 * fully prepared Scene document, so it previews compendium entries and world
 * scenes alike without importing anything. It shows everything in the Scene, so it
 * only ever renders for GMs.
 */
export class ScenePreview extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * @param {Scene} scene              The Scene document to preview.
   * @param {object} [options]
   * @param {SceneBrowser} [options.browse]   The list that this scene was picked from.
   */
  constructor(scene, { browse = null, ...options } = {}) {
    super({
      ...options,
      uniqueId: ScenePreview.uniqueIdFor(scene),
      window: { ...(options.window ?? {}), title: scene.name },
    });
    this.#scene = scene;
    this.#browse = browse;
  }

  /**
   * ApplicationV2 numbers every instance, replacing any uniqueId passed in. Put
   * ours back so that a Scene always maps to the same window id.
   * @override
   */
  _initializeApplicationOptions(options) {
    const initialized = super._initializeApplicationOptions(options);
    initialized.uniqueId = options.uniqueId;
    return initialized;
  }

  /** The uniqueId this Scene's preview window uses. */
  static uniqueIdFor(scene) {
    return String(scene.uuid).replace(/[^A-Za-z0-9]+/g, '-');
  }

  /** The application id this Scene's preview window is registered under. */
  static idFor(scene) {
    return ScenePreview.DEFAULT_OPTIONS.id.replace('{id}', ScenePreview.uniqueIdFor(scene));
  }

  /** @type {Scene} */
  #scene;

  /** @type {SceneBrowser|null} */
  #browse;

  /** @type {object|null} The composed view model. */
  #model = null;

  /** @type {Record<string, boolean>} */
  #layers = {};

  /** @type {string} Level id currently displayed, or "all". */
  #level = 'all';

  /** @type {number|null} Darkness chosen for the lighting preview; null for the scene's own. */
  #darkness = null;

  /** @type {LightingOverlay|null} */
  #lighting = null;

  /** @type {Set<string>} Art in the current stage that failed to load. */
  #missing = new Set();

  #scale = 1;

  #tx = 0;

  #ty = 0;

  /** Bound listeners, kept so they can be detached on close. */
  #onWheel = this.#handleWheel.bind(this);

  #onPointerDown = this.#handlePointerDown.bind(this);

  #onPointerMove = this.#handlePointerMove.bind(this);

  #onPointerUp = this.#handlePointerUp.bind(this);

  #drag = null;

  /** Ids of the hooks that keep the View and Activate buttons current, by hook name. */
  #hooks = {};

  /* -------------------------------------------- */

  /** @override */
  static DEFAULT_OPTIONS = {
    id: 'csv-preview-{id}',
    classes: ['scorpious187s', 'csv-preview'],
    window: {
      icon: 'fa-solid fa-map-location-dot',
      resizable: true,
    },
    position: { width: 900, height: 700 },
    actions: {
      toggleLayer: ScenePreview.#onToggleLayer,
      zoomIn: ScenePreview.#onZoomIn,
      zoomOut: ScenePreview.#onZoomOut,
      zoomFit: ScenePreview.#onZoomFit,
      importScene: ScenePreview.#onImportScene,
      bringBack: ScenePreview.#onBringBack,
      viewScene: ScenePreview.#onViewScene,
      activateScene: ScenePreview.#onActivateScene,
      previousScene: ScenePreview.#onPreviousScene,
      nextScene: ScenePreview.#onNextScene,
    },
  };

  /** @override */
  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/scene-preview.hbs` },
  };

  /* -------------------------------------------- */
  /*  Properties                                  */
  /* -------------------------------------------- */

  get scene() {
    return this.#scene;
  }

  /** The layer toggles currently applied. */
  get layerState() {
    return { ...this.#layers };
  }

  get level() {
    return this.#level;
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  _canRender(options) {
    if (!game.user.isGM) return false;
    return super._canRender(options);
  }

  /**
   * Compose the scene and settle the initial layer/level state.
   *
   * This runs from _prepareContext rather than _preFirstRender because
   * ApplicationV2 prepares context *before* the first-render hook, so the model
   * has to exist by then.
   */
  async #initializeModel() {
    this.#model = await composeScene(this.#scene);

    // Start from the user's remembered toggles, falling back to the defaults.
    const stored = game.settings.get(MODULE_ID, SETTINGS.DEFAULT_LAYERS) ?? {};
    for (const layer of LAYERS) {
      this.#layers[layer.key] = typeof stored[layer.key] === 'boolean' ? stored[layer.key] : layer.def;
    }
    this.#applyView(this.options);
  }

  /** Take on a requested layer/level state, ignoring anything this scene lacks. */
  #applyView({ layers, level }) {
    for (const key of LAYER_KEYS) {
      if (typeof layers?.[key] === 'boolean') this.#layers[key] = layers[key];
    }
    if (level) this.#level = level;
    if (!this.#model.levels.some(l => l.id === this.#level)) this.#level = 'all';
  }

  /**
   * Bring an already open preview up to date and to the front, keeping its pan and
   * zoom.
   * @param {Scene} scene
   * @param {object} [options]
   * @param {Record<string, boolean>|null} [options.layers]  Layer state to switch to.
   * @param {string|null} [options.level]                    Level to switch to.
   * @param {SceneBrowser|null} [options.browse]             The list it was picked from.
   * @returns {Promise<ScenePreview>}
   */
  async refresh(scene, { layers = null, level = null, browse = null } = {}) {
    this.#scene = scene;
    if (browse) this.#browse = browse;
    this.#model = await composeScene(scene);
    this.#applyView({ layers, level });
    // A forced render also maximises and raises the window.
    return this.render({ force: true, window: { title: scene.name } });
  }

  /** @override */
  async _prepareContext(options) {
    if (!this.#model) await this.#initializeModel();
    const model = this.#model;
    const d = model.dimensions;
    const counts = {
      tiles: model.tiles.length,
      tokens: model.tokens.length,
      notes: model.notes.length,
      lights: model.lights.length,
      sounds: model.sounds.length,
      walls: model.walls.length,
      drawings: model.drawings.length,
      regions: model.regions.length,
    };

    return {
      model,
      canImport: this.#canImport,
      isStored: isStored(this.#scene),
      browsing: !!this.#browse,
      isWorldScene: this.#isWorldScene,
      darkness: this.#darknessLevel,
      layers: LAYERS.map(layer => ({
        ...layer,
        label: game.i18n.localize(`CSV.Layers.${layer.key}`),
        active: this.#layers[layer.key],
        // Do not offer a toggle for something the scene does not contain.
        available: this.#isLayerAvailable(layer.key),
      })),
      levels: model.levels.map(level => ({ ...level, selected: level.id === this.#level })),
      showLevels: model.levels.length > 1,
      currentLevel: this.#level,
      stats: {
        dimensions: `${d.sceneWidth} × ${d.sceneHeight}`,
        grid: d.gridType === CONST.GRID_TYPES.GRIDLESS
          ? game.i18n.localize('CSV.Gridless')
          : `${d.gridSize}px · ${d.gridDistance} ${d.gridUnits}`,
        counts: Object.entries(counts)
          .filter(([, n]) => n > 0)
          .map(([key, n]) => `${n} ${game.i18n.localize(`CSV.Layers.${key}`)}`)
          .join(' · '),
      },
    };
  }

  /** Can this user copy the previewed scene out of its compendium into the world? */
  get #canImport() {
    return !!this.#scene.inCompendium && this.#scene.constructor.canUserCreate(game.user);
  }

  /** Is this one of the world's own scenes, which can be viewed and activated? */
  get #isWorldScene() {
    return !this.#scene.inCompendium && game.scenes.has(this.#scene.id);
  }

  get #darknessLevel() {
    return this.#darkness ?? this.#model.lighting.darkness;
  }

  #isLayerAvailable(key) {
    const model = this.#model;
    switch (key) {
      case 'background': return model.levels.some(l => l.background.src);
      case 'foreground': return model.levels.some(l => l.foreground.src);
      case 'grid': return !!model.grid;
      case 'lighting': return true;
      default: return (model[key]?.length ?? 0) > 0;
    }
  }

  /** @inheritDoc */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    // Whichever way the viewed or active scene changes, here or elsewhere.
    for (const name of ['canvasReady', 'updateScene', 'deleteScene']) {
      this.#hooks[name] = Hooks.on(name, () => this.#updateSceneActions());
    }
  }

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);

    // Family theming: paint the window with the lib's active theme.
    game.modules.get(LIB_ID)?.api?.theming?.ThemeManager?.applyToElement(this.element, MODULE_ID);

    const viewport = this.element.querySelector('.csv-viewport');
    const stage = this.element.querySelector('.csv-stage');
    if (!viewport || !stage) return;

    this.#buildStage(stage);
    this.#applyLayerVisibility();
    this.#applyLevelVisibility();
    this.#updateLighting();
    this.#updateSceneActions();
    this.updateBrowsing();

    viewport.addEventListener('wheel', this.#onWheel, { passive: false });
    viewport.addEventListener('pointerdown', this.#onPointerDown);

    // Fit once the element has a measurable size. A re-render replaces the stage,
    // so put the current pan and zoom back on the new one.
    if (options.isFirstRender) requestAnimationFrame(() => this.#fit());
    else this.#applyTransform();
  }

  /** @inheritDoc */
  _onClose(options) {
    for (const [name, id] of Object.entries(this.#hooks)) Hooks.off(name, id);
    this.#hooks = {};
    const viewport = this.element?.querySelector('.csv-viewport');
    viewport?.removeEventListener('wheel', this.#onWheel);
    viewport?.removeEventListener('pointerdown', this.#onPointerDown);
    window.removeEventListener('pointermove', this.#onPointerMove);
    window.removeEventListener('pointerup', this.#onPointerUp);
    super._onClose(options);
  }

  /* -------------------------------------------- */
  /*  Stage construction                          */
  /* -------------------------------------------- */

  #buildStage(stage) {
    const model = this.#model;
    const d = model.dimensions;

    this.#missing = new Set();
    this.#showMissing();

    stage.replaceChildren();
    stage.style.width = `${d.width}px`;
    stage.style.height = `${d.height}px`;
    stage.style.backgroundColor = model.levels[0]?.color ?? '#999999';

    const layerEls = {};
    for (const { key } of LAYERS) {
      const el = document.createElement('div');
      el.className = 'csv-layer';
      el.dataset.layer = key;
      stage.append(el);
      layerEls[key] = el;
    }

    const target = sceneRectOf(d);
    const showHidden = game.settings.get(MODULE_ID, SETTINGS.SHOW_HIDDEN);

    for (const level of model.levels) {
      if (level.background.src) {
        this.#appendTexture(layerEls.background, level.background.src, target, level.textures,
          { levels: [level.id], tint: level.background.tint });
      }
      if (level.foreground.src) {
        this.#appendTexture(layerEls.foreground, level.foreground.src, target, level.textures,
          { levels: [level.id], tint: level.foreground.tint });
      }
    }

    for (const tile of model.tiles) {
      if (!tile.src || (tile.hidden && !showHidden)) continue;
      this.#appendTexture(layerEls.tiles, tile.src, tile.rect, {
        ...tile.texture,
        rotation: tile.rotation,
      }, {
        levels: tile.levels,
        tint: tile.texture.tint,
        alpha: tile.alpha,
        hidden: tile.hidden,
        video: tile.video,
      });
    }

    for (const token of model.tokens) {
      if (token.hidden && !showHidden) continue;
      this.#appendToken(layerEls.tokens, token);
    }

    for (const note of model.notes) this.#appendNote(layerEls.notes, note);

    this.#buildSvgLayer(layerEls.drawings, d, svg => this.#drawDrawings(svg, model.drawings, showHidden));
    this.#buildSvgLayer(layerEls.regions, d, svg => this.#drawRegions(svg, model.regions));
    this.#buildSvgLayer(layerEls.lights, d, svg => this.#drawLights(svg, model.lights, showHidden));
    this.#buildSvgLayer(layerEls.sounds, d, svg => this.#drawSounds(svg, model.sounds, showHidden));
    this.#buildSvgLayer(layerEls.walls, d, svg => this.#drawWalls(svg, model.walls));

    const canvas = document.createElement('canvas');
    canvas.className = 'csv-lighting';
    layerEls.lighting.append(canvas);
    this.#lighting = new LightingOverlay(canvas, model);

    if (model.grid) this.#buildSvgLayer(layerEls.grid, d, svg => this.#drawGrid(svg, model.grid));
  }

  /**
   * Append an image or video fitted into a target rect exactly the way the
   * canvas would fit it.
   */
  #appendTexture(layer, src, target, cfg, { levels = [], tint = '#ffffff', alpha = 1, hidden = false, video = false } = {}) {
    const isVideoSrc = video || /\.(mp4|webm|m4v|ogv)(\?.*)?$/i.test(src);
    const el = document.createElement(isVideoSrc ? 'video' : 'img');
    el.className = 'csv-texture';
    el.dataset.levels = levels.join(' ');
    if (alpha !== 1) el.style.opacity = String(alpha);
    if (hidden) el.classList.add('csv-hidden-placeable');

    if (isVideoSrc) {
      el.muted = true;
      el.loop = true;
      el.autoplay = true;
      el.playsInline = true;
      el.addEventListener('loadedmetadata', () => {
        applyTextureFit(el, el.videoWidth, el.videoHeight, target, cfg);
        this.#applyTint(layer, el, src, tint);
      }, { once: true });
    } else {
      el.decoding = 'async';
      el.addEventListener('load', () => {
        applyTextureFit(el, el.naturalWidth, el.naturalHeight, target, cfg);
        this.#applyTint(layer, el, src, tint);
      }, { once: true });
    }

    this.#watchForMissing(el, src, target, cfg);
    el.src = src;
    layer.append(el);
    return el;
  }

  /**
   * If this image or video cannot be loaded, list it as missing and stand an outline
   * in for it where it would have been.
   */
  #watchForMissing(el, src, target, cfg) {
    // Bound to this stage's set: a late error must not count against a newer stage.
    const missing = this.#missing;
    el.addEventListener('error', () => {
      const box = document.createElement('div');
      box.className = 'csv-missing';
      applyTextureFit(box, target.width, target.height, target, cfg);
      if (el.dataset.levels !== undefined) box.dataset.levels = el.dataset.levels;
      box.style.display = el.style.display;
      el.replaceWith(box);
      missing.add(src);
      if (missing === this.#missing) this.#showMissing();
    }, { once: true });
  }

  /** Reflect the missing art in the footer. */
  #showMissing() {
    const warning = this.element?.querySelector('.csv-info-missing');
    if (!warning) return;
    const paths = [...this.#missing];
    warning.hidden = !paths.length;
    warning.querySelector('span').textContent = game.i18n.format('CSV.MissingImages', { count: paths.length });
    warning.dataset.tooltipHtml = `<ul>${paths.map(p => `<li>${foundry.utils.escapeHTML(p)}</li>`).join('')}</ul>`;
  }

  /**
   * PIXI tints multiply the texture by a colour. Reproduce that with a masked
   * overlay in multiply blend mode, matched to the image's fitted geometry.
   */
  #applyTint(layer, el, src, tint) {
    if (!tint || tint.toLowerCase() === '#ffffff') return;
    const overlay = document.createElement('div');
    overlay.className = 'csv-tint';
    for (const prop of ['left', 'top', 'width', 'height', 'transform', 'transformOrigin']) {
      overlay.style[prop] = el.style[prop];
    }
    overlay.style.backgroundColor = tint;
    overlay.style.maskImage = `url("${src}")`;
    overlay.style.webkitMaskImage = `url("${src}")`;
    overlay.dataset.levels = el.dataset.levels;
    // The overlay is created on image load, long after the level filter ran, so
    // inherit whatever visibility the image it tints currently has.
    overlay.style.display = el.style.display;
    layer.append(overlay);
  }

  #appendToken(layer, token) {
    const wrapper = document.createElement('div');
    wrapper.className = `csv-token csv-disposition-${token.disposition}`;
    wrapper.dataset.levels = token.levels.join(' ');
    wrapper.style.left = `${token.rect.x}px`;
    wrapper.style.top = `${token.rect.y}px`;
    wrapper.style.width = `${token.rect.width}px`;
    wrapper.style.height = `${token.rect.height}px`;
    if (token.alpha !== 1) wrapper.style.opacity = String(token.alpha);
    if (token.hidden) wrapper.classList.add('csv-hidden-placeable');
    if (token.name) wrapper.dataset.tooltip = token.name;

    if (token.ring) {
      const ring = document.createElement('div');
      ring.className = 'csv-token-ring';
      if (token.ring.background) ring.style.backgroundColor = token.ring.background;
      if (token.ring.color) ring.style.borderColor = token.ring.color;
      wrapper.append(ring);
    }

    if (token.src) {
      const isVideoSrc = token.video;
      const art = document.createElement(isVideoSrc ? 'video' : 'img');
      art.className = 'csv-token-art';
      if (isVideoSrc) {
        art.muted = true;
        art.loop = true;
        art.autoplay = true;
        art.playsInline = true;
      }
      // The token's own rect is the fit target; the texture config positions art
      // inside it exactly as TokenMesh would.
      const target = { x: 0, y: 0, width: token.rect.width, height: token.rect.height };
      const cfg = { ...token.texture, rotation: 0 };
      if (token.ring) {
        cfg.scaleX *= token.ring.subjectScale;
        cfg.scaleY *= token.ring.subjectScale;
      }
      const fit = () => applyTextureFit(art, art.naturalWidth || art.videoWidth,
        art.naturalHeight || art.videoHeight, target, cfg);
      art.addEventListener(isVideoSrc ? 'loadedmetadata' : 'load', fit, { once: true });
      this.#watchForMissing(art, token.src, target, cfg);
      art.src = token.src;
      wrapper.append(art);
    }

    if (token.rotation) wrapper.style.transform = `rotate(${token.rotation}deg)`;
    layer.append(wrapper);
  }

  #appendNote(layer, note) {
    const wrapper = document.createElement('div');
    wrapper.className = `csv-note csv-note-${note.textAnchor}`;
    wrapper.dataset.levels = note.levels.join(' ');
    wrapper.style.left = `${note.x}px`;
    wrapper.style.top = `${note.y}px`;
    wrapper.style.setProperty('--csv-note-size', `${note.size}px`);

    const icon = document.createElement('div');
    icon.className = 'csv-note-icon';
    icon.style.width = `${note.size}px`;
    icon.style.height = `${note.size}px`;
    if (note.src) {
      // A CSS background reports no errors, so load the same file to find out.
      const missing = this.#missing;
      const probe = new Image();
      probe.addEventListener('error', () => {
        icon.style.backgroundImage = '';
        icon.classList.add('csv-note-default');
        missing.add(note.src);
        if (missing === this.#missing) this.#showMissing();
      }, { once: true });
      probe.src = note.src;
      icon.style.backgroundImage = `url("${note.src}")`;
      if (note.tint && note.tint.toLowerCase() !== '#ffffff') icon.style.backgroundColor = note.tint;
    } else {
      icon.classList.add('csv-note-default');
    }
    wrapper.append(icon);

    if (note.text) {
      const label = document.createElement('span');
      label.className = 'csv-note-label';
      label.textContent = note.text;
      label.style.fontSize = `${note.fontSize}px`;
      label.style.color = note.textColor;
      if (note.fontFamily) label.style.fontFamily = note.fontFamily;
      wrapper.append(label);
    }

    layer.append(wrapper);
  }

  /* -------------------------------------------- */
  /*  SVG layers                                  */
  /* -------------------------------------------- */

  #buildSvgLayer(layer, d, draw) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${d.width} ${d.height}`);
    svg.setAttribute('width', String(d.width));
    svg.setAttribute('height', String(d.height));
    svg.classList.add('csv-svg');
    draw(svg);
    layer.append(svg);
  }

  #drawWalls(svg, walls) {
    for (const wall of walls) {
      const [x0, y0, x1, y1] = wall.c;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', x0);
      line.setAttribute('y1', y0);
      line.setAttribute('x2', x1);
      line.setAttribute('y2', y1);
      line.setAttribute('stroke', WALL_COLORS[wall.kind] ?? WALL_COLORS.normal);
      line.setAttribute('stroke-width', '3');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      if (wall.kind === 'secret' || wall.kind === 'invisible') line.setAttribute('stroke-dasharray', '8 6');
      if (wall.levels.length) line.dataset.levels = wall.levels.join(' ');
      svg.append(line);
    }
  }

  #drawLights(svg, lights, showHidden) {
    for (const light of lights) {
      if (light.hidden && !showHidden) continue;
      const radius = Math.max(light.dim, light.bright);
      if (!radius) continue;
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', light.x);
      circle.setAttribute('cy', light.y);
      circle.setAttribute('r', radius);
      circle.setAttribute('fill', light.color);
      circle.setAttribute('fill-opacity', String(Math.min(0.35, light.alpha)));
      circle.setAttribute('stroke', light.color);
      circle.setAttribute('stroke-opacity', '0.8');
      circle.setAttribute('stroke-width', '2');
      circle.setAttribute('vector-effect', 'non-scaling-stroke');
      if (light.hidden) circle.setAttribute('stroke-dasharray', '6 6');
      if (light.levels.length) circle.dataset.levels = light.levels.join(' ');
      svg.append(circle);
    }
  }

  #drawSounds(svg, sounds, showHidden) {
    for (const sound of sounds) {
      if ((sound.hidden && !showHidden) || !sound.radius) continue;
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', sound.x);
      circle.setAttribute('cy', sound.y);
      circle.setAttribute('r', sound.radius);
      circle.setAttribute('fill', 'none');
      circle.setAttribute('stroke', '#66ccff');
      circle.setAttribute('stroke-width', '2');
      circle.setAttribute('stroke-dasharray', '10 8');
      circle.setAttribute('vector-effect', 'non-scaling-stroke');
      if (sound.levels.length) circle.dataset.levels = sound.levels.join(' ');
      svg.append(circle);
    }
  }

  #drawDrawings(svg, drawings, showHidden) {
    for (const drawing of drawings) {
      if (drawing.hidden && !showHidden) continue;
      const group = document.createElementNS(SVG_NS, 'g');
      if (drawing.levels.length) group.dataset.levels = drawing.levels.join(' ');
      if (drawing.rotation) {
        const cx = drawing.x + (drawing.width / 2);
        const cy = drawing.y + (drawing.height / 2);
        group.setAttribute('transform', `rotate(${drawing.rotation} ${cx} ${cy})`);
      }

      let shape = null;
      switch (drawing.type) {
        case 'ellipse':
          shape = document.createElementNS(SVG_NS, 'ellipse');
          shape.setAttribute('cx', drawing.x + (drawing.width / 2));
          shape.setAttribute('cy', drawing.y + (drawing.height / 2));
          shape.setAttribute('rx', Math.abs(drawing.width / 2));
          shape.setAttribute('ry', Math.abs(drawing.height / 2));
          break;
        case 'circle':
          shape = document.createElementNS(SVG_NS, 'circle');
          shape.setAttribute('cx', drawing.x + drawing.radius);
          shape.setAttribute('cy', drawing.y + drawing.radius);
          shape.setAttribute('r', drawing.radius);
          break;
        case 'polygon': {
          if (drawing.points.length < 4) break;
          shape = document.createElementNS(SVG_NS, 'polyline');
          const pts = [];
          for (let i = 0; i < drawing.points.length; i += 2) {
            pts.push(`${drawing.x + drawing.points[i]},${drawing.y + drawing.points[i + 1]}`);
          }
          shape.setAttribute('points', pts.join(' '));
          break;
        }
        default:
          shape = document.createElementNS(SVG_NS, 'rect');
          shape.setAttribute('x', drawing.x);
          shape.setAttribute('y', drawing.y);
          shape.setAttribute('width', Math.abs(drawing.width));
          shape.setAttribute('height', Math.abs(drawing.height));
          break;
      }

      if (shape) {
        shape.setAttribute('fill', drawing.fill ?? 'none');
        if (drawing.fill) shape.setAttribute('fill-opacity', String(drawing.fillAlpha));
        shape.setAttribute('stroke', drawing.stroke ?? 'none');
        if (drawing.stroke) {
          shape.setAttribute('stroke-width', String(drawing.strokeWidth));
          shape.setAttribute('stroke-opacity', String(drawing.strokeAlpha));
          shape.setAttribute('stroke-linejoin', 'round');
        }
        group.append(shape);
      }

      if (drawing.text) {
        const text = document.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', drawing.x + (drawing.width / 2));
        text.setAttribute('y', drawing.y + (drawing.height / 2));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dominant-baseline', 'middle');
        text.setAttribute('fill', drawing.textColor);
        text.setAttribute('fill-opacity', String(drawing.textAlpha));
        text.setAttribute('font-size', String(drawing.fontSize));
        if (drawing.fontFamily) text.setAttribute('font-family', drawing.fontFamily);
        text.textContent = drawing.text;
        group.append(text);
      }

      svg.append(group);
    }
  }

  #drawRegions(svg, regions) {
    for (const region of regions) {
      const group = document.createElementNS(SVG_NS, 'g');
      if (region.levels.length) group.dataset.levels = region.levels.join(' ');
      if (region.name) {
        const title = document.createElementNS(SVG_NS, 'title');
        title.textContent = region.name;
        group.append(title);
      }

      for (const shape of region.shapes) {
        let el = null;
        switch (shape.type) {
          case 'circle':
            el = document.createElementNS(SVG_NS, 'circle');
            el.setAttribute('cx', shape.x);
            el.setAttribute('cy', shape.y);
            el.setAttribute('r', shape.radius);
            break;
          case 'ellipse':
            el = document.createElementNS(SVG_NS, 'ellipse');
            el.setAttribute('cx', shape.x);
            el.setAttribute('cy', shape.y);
            el.setAttribute('rx', shape.radiusX);
            el.setAttribute('ry', shape.radiusY);
            if (shape.rotation) el.setAttribute('transform', `rotate(${shape.rotation} ${shape.x} ${shape.y})`);
            break;
          case 'polygon': {
            if (shape.points.length < 6) break;
            el = document.createElementNS(SVG_NS, 'polygon');
            const pts = [];
            for (let i = 0; i < shape.points.length; i += 2) {
              pts.push(`${shape.points[i]},${shape.points[i + 1]}`);
            }
            el.setAttribute('points', pts.join(' '));
            break;
          }
          case 'rectangle': {
            el = document.createElementNS(SVG_NS, 'rect');
            el.setAttribute('x', shape.x);
            el.setAttribute('y', shape.y);
            el.setAttribute('width', shape.width);
            el.setAttribute('height', shape.height);
            if (shape.rotation) {
              const px = shape.x + (shape.anchorX * shape.width);
              const py = shape.y + (shape.anchorY * shape.height);
              el.setAttribute('transform', `rotate(${shape.rotation} ${px} ${py})`);
            }
            break;
          }
          default:
            // v14 also defines emanation, cone, ring, line and token shapes.
            // Those are derived from other placeables or need geometry we do not
            // reproduce here; skip them rather than drawing something wrong.
            break;
        }
        if (!el) continue;
        // Holes read as cut-outs; approximate with a darker, hatched fill.
        el.setAttribute('fill', shape.hole ? '#000000' : region.color);
        el.setAttribute('fill-opacity', shape.hole ? '0.45' : '0.25');
        el.setAttribute('stroke', region.color);
        el.setAttribute('stroke-width', '2');
        el.setAttribute('vector-effect', 'non-scaling-stroke');
        group.append(el);
      }
      svg.append(group);
    }
  }

  #drawGrid(svg, grid) {
    // One path for the whole grid — thousands of separate polygons would be far
    // heavier than a single geometry string.
    const commands = [];
    for (const polygon of grid.polygons) {
      commands.push(`M${polygon.map(([x, y]) => `${x},${y}`).join('L')}Z`);
    }
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', commands.join(''));
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', grid.color);
    path.setAttribute('stroke-opacity', String(grid.alpha));
    path.setAttribute('stroke-width', String(grid.thickness));
    svg.append(path);
  }

  /* -------------------------------------------- */
  /*  Layer and level visibility                  */
  /* -------------------------------------------- */

  #applyLayerVisibility() {
    for (const key of LAYER_KEYS) {
      const el = this.element.querySelector(`.csv-layer[data-layer="${key}"]`);
      if (el) el.style.display = this.#layers[key] ? '' : 'none';
      const button = this.element.querySelector(`[data-action="toggleLayer"][data-layer="${key}"]`);
      button?.classList.toggle('active', !!this.#layers[key]);
      button?.setAttribute('aria-pressed', String(!!this.#layers[key]));
    }
  }

  #applyLevelVisibility() {
    const current = this.#level;
    for (const el of this.element.querySelectorAll('[data-levels]')) {
      const levels = el.dataset.levels;
      // An empty list means the placeable exists on every level.
      const visible = (current === 'all') || !levels || levels.split(' ').includes(current);
      el.style.display = visible ? '' : 'none';
    }
  }

  /** Repaint the lighting preview, if it is on, and show its slider only then. */
  #updateLighting() {
    const active = !!this.#layers.lighting;
    const control = this.element.querySelector('.csv-darkness');
    if (control) {
      control.hidden = !active;
      control.querySelector('output').textContent = `${Math.round(this.#darknessLevel * 100)}%`;
    }
    if (active) this.#lighting?.update({ level: this.#level, darkness: this.#darknessLevel });
  }

  /* -------------------------------------------- */
  /*  Pan and zoom                                */
  /* -------------------------------------------- */

  #applyTransform() {
    const stage = this.element?.querySelector('.csv-stage');
    if (!stage) return;
    stage.style.transform = `translate(${this.#tx}px, ${this.#ty}px) scale(${this.#scale})`;
    const readout = this.element.querySelector('.csv-zoom-value');
    if (readout) readout.textContent = `${Math.round(this.#scale * 100)}%`;
  }

  #setZoom(scale, pivot) {
    const next = Math.clamp(scale, ZOOM.MIN, ZOOM.MAX);
    if (pivot) {
      // Keep the pivot point stationary in viewport coordinates.
      const ratio = next / this.#scale;
      this.#tx = pivot.x - ((pivot.x - this.#tx) * ratio);
      this.#ty = pivot.y - ((pivot.y - this.#ty) * ratio);
    }
    this.#scale = next;
    this.#applyTransform();
  }

  #fit() {
    const viewport = this.element?.querySelector('.csv-viewport');
    if (!viewport) return;
    const { width, height } = viewport.getBoundingClientRect();
    if (!width || !height) return;

    // Fit the map itself, not the padded canvas — padding is dead space.
    const rect = sceneRectOf(this.#model.dimensions);
    const scale = Math.clamp(Math.min(width / rect.width, height / rect.height) * 0.98, ZOOM.MIN, ZOOM.MAX);
    this.#scale = scale;
    this.#tx = (width / 2) - ((rect.x + (rect.width / 2)) * scale);
    this.#ty = (height / 2) - ((rect.y + (rect.height / 2)) * scale);
    this.#applyTransform();
  }

  #handleWheel(event) {
    event.preventDefault();
    const viewport = event.currentTarget.getBoundingClientRect();
    const pivot = { x: event.clientX - viewport.left, y: event.clientY - viewport.top };
    const factor = event.deltaY < 0 ? ZOOM.STEP : 1 / ZOOM.STEP;
    this.#setZoom(this.#scale * factor, pivot);
  }

  #handlePointerDown(event) {
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    this.#drag = { x: event.clientX, y: event.clientY, tx: this.#tx, ty: this.#ty };
    this.element.querySelector('.csv-viewport')?.classList.add('csv-panning');
    window.addEventListener('pointermove', this.#onPointerMove);
    window.addEventListener('pointerup', this.#onPointerUp);
  }

  #handlePointerMove(event) {
    if (!this.#drag) return;
    this.#tx = this.#drag.tx + (event.clientX - this.#drag.x);
    this.#ty = this.#drag.ty + (event.clientY - this.#drag.y);
    this.#applyTransform();
  }

  #handlePointerUp() {
    this.#drag = null;
    this.element?.querySelector('.csv-viewport')?.classList.remove('csv-panning');
    window.removeEventListener('pointermove', this.#onPointerMove);
    window.removeEventListener('pointerup', this.#onPointerUp);
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onToggleLayer(event, target) {
    const key = target.dataset.layer;
    if (!key) return;
    this.#layers[key] = !this.#layers[key];
    this.#applyLayerVisibility();
    this.#applyLevelVisibility();
    this.#updateLighting();
    game.settings.set(MODULE_ID, SETTINGS.DEFAULT_LAYERS, { ...this.#layers });
  }

  static #onZoomIn() {
    this.#setZoom(this.#scale * ZOOM.STEP, this.#viewportCenter());
  }

  static #onZoomOut() {
    this.#setZoom(this.#scale / ZOOM.STEP, this.#viewportCenter());
  }

  static #onZoomFit() {
    this.#fit();
  }

  #viewportCenter() {
    const viewport = this.element?.querySelector('.csv-viewport');
    if (!viewport) return null;
    const { width, height } = viewport.getBoundingClientRect();
    return { x: width / 2, y: height / 2 };
  }

  /** Offer View and Activate only while they would do something. */
  #updateSceneActions() {
    const view = this.element?.querySelector('[data-action="viewScene"]');
    const activate = this.element?.querySelector('[data-action="activateScene"]');
    if (!view || !activate) return;
    view.disabled = !this.#isWorldScene || this.#scene.isView;
    activate.disabled = !this.#isWorldScene || this.#scene.active;
  }

  /**
   * Say where this scene is in the list it was picked from. Call it when that list changes.
   * @param {object} [options]
   * @param {boolean} [options.stop]   The list has gone.
   */
  updateBrowsing({ stop = false } = {}) {
    if (stop) this.#browse = null;
    const nav = this.element?.querySelector('.csv-browse');
    if (!nav) return;
    if (!this.#browse) return nav.remove();
    const { index, total, place } = this.#browse.locate(this.#scene.id);
    const count = index < 0 ? null : game.i18n.format('CSV.Storage.Of', { index: index + 1, total });
    nav.querySelector('.csv-place').textContent = [place, count].filter(Boolean).join(' · ');
    for (const button of nav.querySelectorAll('button')) button.disabled = total < (index < 0 ? 1 : 2);
  }

  static #onPreviousScene() {
    this.#browse?.step(this.#scene.id, -1);
  }

  static #onNextScene() {
    this.#browse?.step(this.#scene.id, 1);
  }

  static async #onViewScene() {
    await this.#scene.view();
    this.#updateSceneActions();
  }

  static async #onActivateScene() {
    await this.#scene.activate();
    this.#updateSceneActions();
  }

  /** Move a stored scene back into the world, after which there is nothing here to show. */
  static async #onBringBack() {
    const { id } = this.#scene;
    const summary = await bringBackScenes([id]);
    if (summary?.moved.some(scene => scene.id === id)) await this.close();
  }

  /** Import through core, with the options its own compendium menu uses. */
  static async #onImportScene() {
    const { pack, id } = this.#scene;
    try {
      await game.scenes.importFromCompendium(game.packs.get(pack), id, {},
        { clearOwnership: false, dialog: true, renderSheet: true });
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      ui.notifications.error(game.i18n.localize('CSV.ImportFailed'));
    }
  }

  /* -------------------------------------------- */
  /*  Listeners                                   */
  /* -------------------------------------------- */

  /** @inheritDoc */
  _attachPartListeners(partId, element, options) {
    super._attachPartListeners(partId, element, options);
    element.querySelector('.csv-level-select')?.addEventListener('change', event => {
      this.#level = event.currentTarget.value;
      this.#applyLevelVisibility();
      this.#updateLighting();
    });
    element.querySelector('.csv-darkness input')?.addEventListener('input', event => {
      this.#darkness = Number(event.currentTarget.value);
      this.#updateLighting();
    });
  }
}
