import assert from 'node:assert/strict';
import { startWorld, GM, PLAYER, MODULE_ID } from './harness/world.mjs';

export { GM, PLAYER, MODULE_ID };

/** A world with the module's settings registered and its storage code loaded. */
export async function setUp(options) {
  const world = await startWorld(options);
  const { registerSettings } = await import('../scripts/settings.js');
  registerSettings();
  const storage = await import('../scripts/scene-storage.js');
  return { world, storage };
}

/** Empty both places, on the server and here: a lost answer leaves this client out of step. */
export async function clearScenes(world) {
  world.net.intercept = null;
  const combats = await world.serverIds('Combat');
  if (combats.length) await world.actAs(GM, 'Combat', 'delete', { ids: combats });
  for (const id of [...game.combats.keys()]) game.combats.delete(id);
  for (const pack of [undefined, 'world.scene-storage']) {
    if (pack && !game.packs.has(pack)) continue;
    const ids = await world.serverIds('Scene', pack);
    if (ids.length) await world.actAs(GM, 'Scene', 'delete', { ids, pack });
    const collection = pack ? game.packs.get(pack) : game.scenes;
    for (const id of [...collection.keys()]) collection.delete(id);
    if (pack) collection.index.clear();
  }
}

/** Answers for every question, recording what was asked. Override any of them. */
export function answers(overrides = {}) {
  const asked = [];
  const ask = {
    createPack: () => true, adoptPack: () => true, unlockPack: () => true,
    confirmStore: () => [], replaceStored: () => true, replaceWorld: () => 'replace', chooseVersion: () => 'world',
    showProgress: () => ({ cancelled: false, update() {}, close() {} }),
    showSummary() {},
    ...overrides,
  };
  return new Proxy({ asked }, {
    get: (target, key) => (key === 'asked' ? asked : async data => {
      asked.push({ key, data });
      return ask[key](data);
    }),
    ownKeys: () => Object.keys(ask),
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  });
}

export const make = (type, data, options) => CONFIG[type].documentClass.create(data, options);

/** Make up a scene using every kind of thing a scene can hold. */
export async function fullScene(overrides = {}) {
  const actor = game.actors.getName('Bandit') ?? await make('Actor', {
    name: 'Bandit', type: 'character', items: [{ name: 'Sword', type: 'gear' }],
  });
  const journal = game.journal.getName('Notes') ?? await make('JournalEntry', { name: 'Notes', pages: [{ name: 'One', type: 'text' }] });
  const [one, two] = ['levelOne00000000', 'levelTwo00000000'];
  return make('Scene', {
    name: 'Everything', active: false, width: 3000, height: 2000, padding: 0.1, sort: 4200, navigation: true, navOrder: 300, navName: 'Shown name',
    initialLevel: one, initial: { x: 5, y: 6, scale: 0.5 },
    ownership: { default: 2, [PLAYER]: 3 },
    _stats: { compendiumSource: 'Compendium.test.maps.Scene.abcdefghijklmnop' },
    flags: { 'monks-active-tiles': { note: 'kept' }, [MODULE_ID]: { other: 'kept too' } },
    levels: [
      { _id: one, name: 'Ground', background: { src: 'maps/ground.webp' }, elevation: { bottom: 0, top: 10 } },
      { _id: two, name: 'Upper', background: { src: 'maps/upper.webp' }, elevation: { bottom: 10, top: 20 } },
    ],
    walls: Array.from({ length: 42 }, (_, i) => ({ c: [i, 0, i, 100], door: i % 3, ds: 0, levels: i % 2 ? [one] : [] })),
    lights: [{ x: 10, y: 10, config: { dim: 20, bright: 10, color: '#ff8800', animation: { type: 'torch' } } }],
    sounds: [{ x: 5, y: 5, radius: 30, path: 'sounds/rain.ogg' }],
    tiles: [{ x: 0, y: 0, width: 100, height: 100, texture: { src: 'tiles/a.webp' }, flags: { 'monks-active-tiles': { active: true, actions: [{ id: 'abc' }] } } }],
    drawings: [{ x: 1, y: 1, shape: { type: 'r', width: 50, height: 50 }, text: 'Here', strokeWidth: 3 }],
    notes: [{ x: 9, y: 9, entryId: journal.id, pageId: journal.pages.contents[0].id, text: 'Read me' }],
    regions: [{
      name: 'Stairs', shapes: [{ type: 'rectangle', x: 0, y: 0, width: 100, height: 100 }], levels: [one],
      behaviors: [{ name: 'Pause', type: 'pauseGame', system: { once: true } }],
    }],
    tokens: [
      { name: 'Linked bandit', actorId: actor.id, actorLink: true, x: 100, y: 100, level: one },
      { name: 'Loose bandit', actorId: actor.id, actorLink: false, x: 200, y: 100, level: two,
        delta: { name: 'Chief', ownership: { default: 1 }, items: [{ name: 'Crown', type: 'gear', _stats: { compendiumSource: 'Compendium.test.items.Item.abcdefghijklmnop' } }] } },
      { name: 'No actor', x: 300, y: 100 },
    ],
    ...overrides,
  });
}

/** Everything about a scene that has to survive a round trip. */
export function essence(source) {
  const strip = value => {
    if (Array.isArray(value)) {
      const list = value.map(strip);
      return list.every(v => v?._id) ? list.sort((a, b) => a._id.localeCompare(b._id)) : list;
    }
    if (!value || (typeof value !== 'object')) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => {
      if (key !== '_stats') return [key, strip(v)];
      const { compendiumSource, duplicateSource } = v;
      return [key, { compendiumSource, duplicateSource }];
    }));
  };
  const { ownership, thumb, ...rest } = source;
  return strip(rest);
}

export async function assertPlaces(world, { inWorld, inStorage }) {
  assert.deepEqual((await world.serverIds('Scene')).sort(), [...inWorld].sort(), 'scenes in the world');
  const stored = game.packs.has('world.scene-storage') ? await world.serverIds('Scene', 'world.scene-storage') : [];
  assert.deepEqual(stored.sort(), [...inStorage].sort(), 'scenes in storage');
}
