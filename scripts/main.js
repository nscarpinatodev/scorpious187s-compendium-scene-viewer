import { MODULE_ID, LIB_ID, SOCKET, SOCKET_TYPES, SETTINGS } from './constants.js';
import { registerSettings } from './settings.js';
import { ScenePreview } from './preview-app.js';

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

  registerSettings();
  console.log(`${MODULE_ID} | Initialized`);
});

Hooks.once('ready', () => {
  if (libMissing) return;
  game.socket.on(SOCKET, onSocketMessage);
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
  if (libMissing) return;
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

/**
 * Open (or focus) a preview window for a Scene.
 * @param {Scene} scene
 * @param {object} [options]
 * @param {boolean} [options.readOnly]        Suppress the share control.
 * @param {Record<string, boolean>|null} [options.layers]  Force a layer state.
 * @param {string|null} [options.level]       Force a displayed level.
 * @returns {Promise<ScenePreview>}
 */
export async function openPreview(scene, { readOnly = false, layers = null, level = null } = {}) {
  // A forced render already maximises and raises the window.
  const existing = foundry.applications.instances.get(ScenePreview.idFor(scene));
  if (existing) return existing.render({ force: true });

  if (game.settings.get(MODULE_ID, SETTINGS.CLOSE_PREVIOUS)) {
    // Snapshot first — closing mutates the instances map.
    for (const app of [...foundry.applications.instances.values()]) {
      if (app instanceof ScenePreview) await app.close();
    }
  }

  const options = { readOnly };
  if (layers) options.layers = layers;
  if (level) options.level = level;
  return new ScenePreview(scene, options).render({ force: true });
}

/* -------------------------------------------- */
/*  Socket                                      */
/* -------------------------------------------- */

async function onSocketMessage(data) {
  if (data?.type !== SOCKET_TYPES.SHARE || !data.uuid) return;
  let scene = null;
  try {
    scene = await foundry.utils.fromUuid(data.uuid);
  } catch (err) {
    scene = null;
  }
  if (!scene) {
    // Most often the compendium itself is not visible to this player.
    ui.notifications.warn(game.i18n.localize('CSV.ShareUnavailable'));
    return;
  }
  await openPreview(scene, { readOnly: true, layers: data.layers, level: data.level });
}

/* -------------------------------------------- */
/*  Public API                                  */
/* -------------------------------------------- */

Hooks.once('init', () => {
  const module = game.modules.get(MODULE_ID);
  if (module) module.api = Object.freeze({ openPreview, ScenePreview });
});
