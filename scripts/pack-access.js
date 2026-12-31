import { MODULE_ID, SETTINGS } from './constants.js';

/**
 * Keeps players out of Scene compendiums, using core's own per-pack ownership.
 *
 * Core then leaves those packs out of players' sidebars and refuses to open them.
 * Note that this is all core offers: its server does not check pack ownership when
 * a client asks for a document, so it does not stop someone scripting requests from
 * the browser console.
 */

const CLOSED = ['NONE', 'INHERIT'];

const scenePacks = () => game.packs.filter(pack => pack.documentName === 'Scene');

const isClosed = pack => ['PLAYER', 'TRUSTED'].every(role => CLOSED.includes(pack.ownership[role] ?? 'NONE'));

function closedOwnership(pack) {
  const { PLAYER = 'NONE', TRUSTED = 'NONE', ASSISTANT = 'NONE' } = pack.ownership;
  // Assistants inherit from the roles we are about to close, so spell out the
  // access they have now.
  const levels = CONST.DOCUMENT_OWNERSHIP_LEVELS;
  const assistant = [PLAYER, TRUSTED, ASSISTANT].reduce((a, b) => (levels[b] > levels[a] ? b : a));
  return { GAMEMASTER: 'OWNER', ASSISTANT: assistant, TRUSTED: 'NONE', PLAYER: 'NONE' };
}

let syncing = false;

/** Asked for while a sync was running, so it must run once more. */
let again = false;

/**
 * Bring every Scene compendium in line with the module setting: closed to players
 * while it is on, back to how it was when it is turned off. The Scene Storage
 * compendium stays closed either way. Only the designated GM writes. All packs go in
 * one update, since worlds can have hundreds.
 */
export async function syncPackAccess() {
  if (game.users.activeGM !== game.user) return;
  if (syncing) {
    again = true;
    return;
  }
  const enabled = game.settings.get(MODULE_ID, SETTINGS.LOCK_PACKS);
  const storage = game.settings.get(MODULE_ID, SETTINGS.STORAGE_PACK);
  const saved = { ...game.settings.get(MODULE_ID, SETTINGS.PACK_BACKUP) };
  const key = foundry.documents.collections.CompendiumCollection.CONFIG_SETTING;
  const config = foundry.utils.deepClone(game.settings.get('core', key));

  let closed = 0;
  let restored = 0;
  const backup = { ...saved };
  for (const pack of scenePacks()) {
    const id = pack.collection;
    if (enabled || (id === storage)) {
      if (isClosed(pack)) continue;
      saved[id] = backup[id] = config[id]?.ownership ?? null;
      config[id] = { ...config[id], ownership: closedOwnership(pack) };
      closed++;
    } else if (id in saved) {
      // If a GM has since opened the pack themselves, theirs is the newer choice.
      if (isClosed(pack)) {
        config[id] = { ...config[id] };
        if (saved[id]) config[id].ownership = saved[id];
        else delete config[id].ownership;
        restored++;
      }
      delete saved[id];
    }
  }
  if (!closed && !restored) return;

  syncing = true;
  try {
    // Save what to restore first, so that a failure in between loses nothing.
    if (closed) await game.settings.set(MODULE_ID, SETTINGS.PACK_BACKUP, backup);
    await game.settings.set('core', key, config);
    if (restored) await game.settings.set(MODULE_ID, SETTINGS.PACK_BACKUP, saved);
    if (closed) ui.notifications.info(game.i18n.format('CSV.PacksClosed', { count: closed }));
    if (restored) ui.notifications.info(game.i18n.format('CSV.PacksRestored', { count: restored }));
  } catch (err) {
    console.error(`${MODULE_ID} |`, err);
    ui.notifications.error(game.i18n.localize('CSV.PacksFailed'));
  } finally {
    syncing = false;
  }
  if (again) {
    again = false;
    await syncPackAccess();
  }
}

/** Close any Scene compendium window this user has open but may no longer see. */
export function closeForbiddenPacks() {
  for (const pack of scenePacks()) {
    if (!pack.visible) for (const app of pack.apps) if (app.rendered) app.close();
  }
}
