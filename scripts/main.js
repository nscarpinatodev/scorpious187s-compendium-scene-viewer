import { MODULE_ID, LIB_ID, SETTINGS } from './constants.js';
import { registerSettings } from './settings.js';
import { ScenePreview } from './preview-app.js';
import { syncPackAccess, closeForbiddenPacks } from './pack-access.js';

let libMissing = false;

/* -------------------------------------------- */
/*  Lifecycle                                   */
/* -------------------------------------------- */

Hooks.once('init', () => {
  const lib = game.modules.get(LIB_ID)?.api;
  if (!lib) {
    // Foundry will not normally activate us without the required library, but
    // guard against a mid-session disable or an odd load order anyway.
    libMissing = true;
    Hooks.once('ready', () => ui.notifications.error(
      `${MODULE_ID} requires the "Scorpious187's Module Library" (${LIB_ID}) module. `
      + 'Please install and enable it.'));
    return;
  }

  lib.theming.register({
    moduleId: MODULE_ID,
    windowClass: 'csv-preview',
    inlineTargets: [
      ['.csv-toolbar', 'var(--s187-bg-secondary)', 'var(--s187-text-primary)'],
      ['.csv-info', 'var(--s187-bg-secondary)', 'var(--s187-text-secondary)'],
    ],
  });

  console.log(`${MODULE_ID} | Initialized`);
});

// The first hook at which game.user exists.
Hooks.once('setup', () => {
  if (!libMissing) registerSettings();
});

Hooks.once('ready', () => {
  if (!libMissing) syncPackAccess();
});

// Core redraws this sidebar whenever a compendium is added or its ownership changes.
Hooks.on('renderCompendiumDirectory', () => {
  if (libMissing || !game.ready) return;
  if (game.user.isGM) syncPackAccess();
  else closeForbiddenPacks();
});

/* -------------------------------------------- */
/*  Compendium context menu                     */
/* -------------------------------------------- */

/**
 * v14 fires get{DocumentName}ContextOptions from DocumentDirectory#_createContextMenus,
 * so a Scene compendium gives us a proper extension point — no prototype patching.
 * The same hook covers the world Scene sidebar, which is not our business, so
 * only act on Compendium applications.
 */
Hooks.on('getSceneContextOptions', (app, entries) => {
  if (libMissing || !game.user.isGM) return;
  const Compendium = foundry.applications.sidebar.apps.Compendium;
  if (!(app instanceof Compendium)) return;

  entries.push({
    label: 'CSV.PreviewScene',
    icon: 'fa-solid fa-map-location-dot',
    group: 'view',
    onClick: async (event, li) => {
      const entryId = li.dataset.entryId;
      if (!entryId) return;
      try {
        const scene = await app.collection.getDocument(entryId);
        if (scene) await openPreview(scene);
      } catch (err) {
        console.error(`${MODULE_ID} |`, err);
        ui.notifications.error(game.i18n.localize('CSV.LoadFailed'));
      }
    },
  });
});

/* -------------------------------------------- */
/*  Opening previews                            */
/* -------------------------------------------- */

/** Opens in progress, by window id, so that two at once cannot make two windows. */
const opening = new Map();

/**
 * Open (or focus) a preview window for a Scene. GMs only; does nothing for players.
 * @param {Scene} scene
 * @param {object} [options]
 * @param {Record<string, boolean>|null} [options.layers]  Force a layer state.
 * @param {string|null} [options.level]       Force a displayed level.
 * @returns {Promise<ScenePreview|null>}
 */
export async function openPreview(scene, options = {}) {
  if (!game.user.isGM) return null;
  const id = ScenePreview.idFor(scene);
  const prior = opening.get(id) ?? Promise.resolve();
  const task = prior.catch(() => {}).then(() => showPreview(scene, options));
  opening.set(id, task);
  try {
    return await task;
  } finally {
    if (opening.get(id) === task) opening.delete(id);
  }
}

async function showPreview(scene, { layers = null, level = null } = {}) {
  const existing = foundry.applications.instances.get(ScenePreview.idFor(scene));
  if (existing) return existing.refresh(scene, { layers, level });

  if (game.settings.get(MODULE_ID, SETTINGS.CLOSE_PREVIOUS)) {
    // Snapshot first — closing mutates the instances map.
    for (const app of [...foundry.applications.instances.values()]) {
      if (app instanceof ScenePreview) await app.close();
    }
  }

  const options = {};
  if (layers) options.layers = layers;
  if (level) options.level = level;
  return new ScenePreview(scene, options).render({ force: true });
}

/* -------------------------------------------- */
/*  Public API                                  */
/* -------------------------------------------- */

Hooks.once('init', () => {
  const module = game.modules.get(MODULE_ID);
  if (module) module.api = Object.freeze({ openPreview, ScenePreview });
});
