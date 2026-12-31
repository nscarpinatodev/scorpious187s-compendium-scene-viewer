import { MODULE_ID, SETTINGS, LAYERS } from './constants.js';
import { syncPackAccess } from './pack-access.js';

/**
 * Every client registers these, because world settings are sent to all of them, but
 * only GMs are shown any. Needs game.user, so not before the setup hook.
 */
export function registerSettings() {
  const config = game.user.isGM;

  game.settings.register(MODULE_ID, SETTINGS.CLOSE_PREVIOUS, {
    name: 'CSV.Settings.ClosePrevious',
    hint: 'CSV.Settings.ClosePreviousHint',
    scope: 'client',
    config,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.SHOW_HIDDEN, {
    name: 'CSV.Settings.ShowHidden',
    hint: 'CSV.Settings.ShowHiddenHint',
    scope: 'client',
    config,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.LOCK_PACKS, {
    name: 'CSV.Settings.LockPacks',
    hint: 'CSV.Settings.LockPacksHint',
    scope: 'world',
    config,
    type: Boolean,
    default: true,
    onChange: () => syncPackAccess(),
  });

  // The ownership each closed compendium had before, so it can be put back.
  game.settings.register(MODULE_ID, SETTINGS.PACK_BACKUP, {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
  });

  // The id of the compendium that stored scenes go to. Never any scene data.
  game.settings.register(MODULE_ID, SETTINGS.STORAGE_PACK, {
    scope: 'world',
    config: false,
    type: String,
    default: '',
    onChange: () => syncPackAccess(),
  });

  // When each scene was last on someone's screen, by scene id.
  game.settings.register(MODULE_ID, SETTINGS.LAST_VIEWED, {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
  });

  // Remembered layer toggles, written whenever the user flips one.
  game.settings.register(MODULE_ID, SETTINGS.DEFAULT_LAYERS, {
    scope: 'client',
    config: false,
    type: Object,
    default: Object.fromEntries(LAYERS.map(layer => [layer.key, layer.def])),
  });
}
