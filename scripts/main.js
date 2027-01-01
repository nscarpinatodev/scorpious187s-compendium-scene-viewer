import { MODULE_ID, LIB_ID, SETTINGS } from './constants.js';
import { registerSettings } from './settings.js';
import { ScenePreview } from './preview-app.js';
import { syncPackAccess, closeForbiddenPacks } from './pack-access.js';
import { bringBackScenes, isStored, storeScenes, getStoragePack } from './scene-storage.js';
import { SceneStorage } from './storage-app.js';
import { trackLastViewed } from './last-viewed.js';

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
  if (libMissing) return;
  syncPackAccess();
  if (game.user.isGM) trackLastViewed();
});

// Core redraws this sidebar whenever a compendium is added or its ownership changes.
Hooks.on('renderCompendiumDirectory', () => {
  if (libMissing || !game.ready) return;
  if (game.user.isGM) syncPackAccess();
  else closeForbiddenPacks();
});

/* -------------------------------------------- */
/*  Context menus                               */
/* -------------------------------------------- */

/**
 * v14 fires get{DocumentName}ContextOptions from DocumentDirectory#_createContextMenus,
 * so both Scene compendiums and the world's Scenes sidebar give us a proper extension
 * point — no prototype patching. The two get different entries.
 */
Hooks.on('getSceneContextOptions', (app, entries) => {
  if (libMissing || !game.user.isGM) return;
  const { apps, tabs } = foundry.applications.sidebar;
  if (app instanceof apps.Compendium) addCompendiumEntries(app, entries);
  else if (app instanceof tabs.SceneDirectory) addWorldEntries(entries);
});

Hooks.on('getFolderContextOptions', (app, entries) => {
  if (libMissing || !game.user.isGM || !(app instanceof foundry.applications.sidebar.tabs.SceneDirectory)) return;
  entries.push({
    label: 'CSV.StoreAllScenes',
    icon: 'fa-solid fa-box-archive',
    onClick: async (event, header) => {
      const folder = await fromUuid(header.closest('.directory-item').dataset.uuid);
      if (!folder) return;
      const folders = [folder, ...folder.getSubfolders(true)].map(({ id }) => id);
      const ids = game.scenes.filter(scene => folders.includes(scene._source.folder)).map(({ id }) => id);
      if (ids.length) await storeScenes(ids);
      else ui.notifications.info(game.i18n.localize('CSV.Storage.EmptyFolder'));
    },
  });
});

function addWorldEntries(entries) {
  entries.push({
    label: 'CSV.StoreScene',
    icon: 'fa-solid fa-box-archive',
    onClick: (event, li) => storeScenes([li.dataset.entryId]),
  });
}

function addCompendiumEntries(app, entries) {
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
  }, {
    label: 'CSV.BringBack',
    icon: 'fa-solid fa-box-open',
    group: 'view',
    // Looked up each time, as this may become the storage compendium while it is open.
    visible: () => app.collection === getStoragePack(),
    onClick: (event, li) => bringBackScenes([li.dataset.entryId]),
  });
}

/* -------------------------------------------- */
/*  Scenes sidebar                              */
/* -------------------------------------------- */

Hooks.on('renderSceneDirectory', (app, element) => {
  if (libMissing || !game.user.isGM || element.querySelector('.csv-open-storage')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'csv-open-storage';
  button.innerHTML = '<i class="fa-solid fa-box-archive" inert></i><span></span>';
  button.querySelector('span').textContent = game.i18n.localize('CSV.Storage.Title');
  button.addEventListener('click', () => SceneStorage.open());
  element.querySelector('.directory-header .header-actions')?.after(button);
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
 * @param {object} [options.position]         Where to open a new window.
 * @param {ScenePreview|null} [options.replace]   A preview whose place this one takes.
 * @param {import('./preview-app.js').SceneBrowser|null} [options.browse]   The list it was picked from.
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

async function showPreview(scene, { layers = null, level = null, position = null, replace = null, browse = null } = {}) {
  const existing = foundry.applications.instances.get(ScenePreview.idFor(scene));
  const replaced = replace?.rendered && (replace !== existing) ? replace : null;
  if (existing) {
    await replaced?.close({ animate: false });
    return existing.refresh(scene, { layers, level, browse });
  }
  if (replaced) {
    const { left, top, width, height } = replaced.position;
    position = { left, top, width, height };
  }

  if (game.settings.get(MODULE_ID, SETTINGS.CLOSE_PREVIOUS)) {
    // Snapshot first — closing mutates the instances map.
    for (const app of [...foundry.applications.instances.values()]) {
      if ((app instanceof ScenePreview) && (app !== replaced)) await app.close();
    }
  }

  const options = { browse };
  if (position) options.position = position;
  if (layers) options.layers = layers;
  if (level) options.level = level;
  const preview = await new ScenePreview(scene, options).render({ force: true });
  // Only now, so that there is no gap between the two.
  await replaced?.close({ animate: false });
  return preview;
}

/* -------------------------------------------- */
/*  Public API                                  */
/* -------------------------------------------- */

Hooks.once('init', () => {
  const module = game.modules.get(MODULE_ID);
  if (module) module.api = Object.freeze({
    openPreview, ScenePreview, storeScenes, bringBackScenes, isStored, openStorage: () => SceneStorage.open(),
  });
});
