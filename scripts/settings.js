import { MODULE_ID, SETTINGS, LAYERS } from './constants.js';

export function registerSettings() {
  game.settings.register(MODULE_ID, SETTINGS.CLOSE_PREVIOUS, {
    name: 'CSV.Settings.ClosePrevious',
    hint: 'CSV.Settings.ClosePreviousHint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.SHOW_HIDDEN, {
    name: 'CSV.Settings.ShowHidden',
    hint: 'CSV.Settings.ShowHiddenHint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.SHARE_LAYERS, {
    name: 'CSV.Settings.ShareLayers',
    hint: 'CSV.Settings.ShareLayersHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
  });

  // Remembered layer toggles, written whenever the user flips one.
  game.settings.register(MODULE_ID, SETTINGS.DEFAULT_LAYERS, {
    scope: 'client',
    config: false,
    type: Object,
    default: Object.fromEntries(LAYERS.map(layer => [layer.key, layer.def])),
  });
}
