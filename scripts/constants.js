export const MODULE_ID = 'scorpious187s-compendium-scene-viewer';
export const LIB_ID = 'scorpious187s-lib';

export const SETTINGS = {
  CLOSE_PREVIOUS: 'closePrevious',
  DEFAULT_LAYERS: 'defaultLayers',
  SHOW_HIDDEN: 'showHidden',
  LOCK_PACKS: 'lockScenePacks',
  PACK_BACKUP: 'scenePackBackup',
  STORAGE_PACK: 'storagePack',
  LAST_VIEWED: 'lastViewed',
};

/** Scene storage. */
export const STORAGE = {
  LABEL: 'Scene Storage',
  NAME: 'scene-storage',
  /** The flag on a stored scene that says where it came from. */
  FLAG: 'stored',
};

/**
 * Every toggleable layer, in stage stacking order (first = furthest back).
 * `def` is the out-of-the-box on/off state, `icon` a Font Awesome class.
 */
export const LAYERS = [
  { key: 'background', icon: 'fa-solid fa-image',          def: true  },
  { key: 'tiles',      icon: 'fa-solid fa-cubes',          def: true  },
  { key: 'drawings',   icon: 'fa-solid fa-pencil',         def: true  },
  { key: 'regions',    icon: 'fa-solid fa-block-brick',    def: false },
  { key: 'tokens',     icon: 'fa-solid fa-users',          def: true  },
  { key: 'foreground', icon: 'fa-solid fa-layer-group',    def: true  },
  { key: 'lighting',   icon: 'fa-solid fa-moon',           def: false },
  { key: 'lights',     icon: 'fa-regular fa-lightbulb',    def: false },
  { key: 'sounds',     icon: 'fa-solid fa-volume-high',    def: false },
  { key: 'walls',      icon: 'fa-solid fa-block-brick',    def: false },
  { key: 'notes',      icon: 'fa-solid fa-bookmark',       def: true  },
  { key: 'grid',       icon: 'fa-solid fa-border-all',     def: false },
];

export const LAYER_KEYS = LAYERS.map(l => l.key);

/** Zoom limits for the preview viewport. */
export const ZOOM = { MIN: 0.05, MAX: 8, STEP: 1.15 };
