import { MODULE_ID, SETTINGS } from './constants.js';

/**
 * Remembers when each scene was last on someone's screen, in one small world setting.
 * Only the designated GM writes it, and at most once an hour for each scene.
 */

const HOUR = 60 * 60 * 1000;

let timer = null;

const isRecorder = () => game.users.activeGM === game.user;

/** The ids of the scenes that connected users have on screen now. */
export function viewedScenes() {
  const viewed = new Set();
  for (const user of game.users) if (user.active && user.viewedScene) viewed.add(user.viewedScene);
  if (canvas.ready && canvas.scene) viewed.add(canvas.scene.id);
  return viewed;
}

/** Does this scene still exist, in the world or in storage? */
function exists(id) {
  if (game.scenes.has(id)) return true;
  const packId = game.settings.get(MODULE_ID, SETTINGS.STORAGE_PACK);
  if (!packId) return false;
  const pack = game.packs.get(packId);
  // If the compendium has gone missing it may yet come back, so forget nothing.
  return pack ? pack.index.has(id) : true;
}

async function record() {
  timer = null;
  if (!isRecorder()) return;
  const before = game.settings.get(MODULE_ID, SETTINGS.LAST_VIEWED) ?? {};
  const after = Object.fromEntries(Object.entries(before).filter(([id]) => exists(id)));
  let changed = Object.keys(after).length !== Object.keys(before).length;
  const now = Date.now();
  for (const id of viewedScenes()) {
    if (!game.scenes.has(id) || ((now - (after[id] ?? 0)) < HOUR)) continue;
    after[id] = now;
    changed = true;
  }
  if (changed) await game.settings.set(MODULE_ID, SETTINGS.LAST_VIEWED, after);
}

/** Note what is on screen shortly from now. Many calls together make one write. */
export function noteViewed() {
  if (timer || !isRecorder()) return;
  timer = setTimeout(() => record().catch(err => console.error(`${MODULE_ID} |`, err)), 2000);
}

/** Start keeping the record. */
export function trackLastViewed() {
  // Core redraws the navigation bar whenever another user changes scene.
  for (const hook of ['canvasReady', 'renderSceneNavigation', 'userConnected', 'deleteScene']) Hooks.on(hook, () => noteViewed());
  noteViewed();
}
