import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { assertPlaces, make, MODULE_ID, setUp } from './helpers.mjs';

const { world } = await setUp();
after(() => world.stop());

// Stand in for the windows, which need a browser: answer each dialog by its last button.
const { ApplicationV2, DialogV2 } = foundry.applications.api;
const shown = [];
DialogV2.wait = async ({ window, buttons }) => {
  shown.push(window.title);
  return buttons.at(-1).callback();
};
ApplicationV2.prototype.render = async function () { return this; };
ApplicationV2.prototype.close = async function () { return this; };

await import('../scripts/main.js');
Hooks.callAll('init');
const { apps, tabs } = foundry.applications.sidebar;
const { api } = game.modules.get(MODULE_ID);

const entriesFor = (hook, cls, properties = {}) => {
  const entries = [];
  const app = Object.create(cls.prototype, Object.fromEntries(Object.entries(properties).map(([k, value]) => [k, { value }])));
  Hooks.callAll(hook, app, entries);
  return entries.filter(({ visible }) => visible?.() ?? true);
};
const labels = entries => entries.map(({ label }) => label);

test('Store Scene and Bring Back to World, from their menus', async () => {
  const scene = await make('Scene', { name: 'A', active: false });
  const store = entriesFor('getSceneContextOptions', tabs.SceneDirectory);
  assert.deepEqual(labels(store), ['CSV.StoreScene']);
  await store[0].onClick({}, { dataset: { entryId: scene.id } });
  await assertPlaces(world, { inWorld: [], inStorage: [scene.id] });
  assert.deepEqual(shown, ['Set Up Scene Storage', 'Store 1 scene?', 'Scenes Stored']);

  const other = entriesFor('getSceneContextOptions', apps.Compendium, { collection: { collection: 'world.maps' } });
  assert.deepEqual(labels(other), ['CSV.PreviewScene']);
  const stored = entriesFor('getSceneContextOptions', apps.Compendium, { collection: game.packs.get('world.scene-storage') });
  assert.deepEqual(labels(stored), ['CSV.PreviewScene', 'CSV.BringBack']);
  await stored[1].onClick({}, { dataset: { entryId: scene.id } });
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [] });
  await scene.delete().catch(() => {});
});

test('Store All Scenes takes subfolders, and nothing outside them', async () => {
  const top = await make('Folder', { name: 'Top', type: 'Scene' });
  const inner = await make('Folder', { name: 'Inner', type: 'Scene', folder: top.id });
  const deepest = await make('Folder', { name: 'Deepest', type: 'Scene', folder: inner.id });
  const inside = [];
  for (const folder of [top, inner, deepest]) inside.push((await make('Scene', { name: folder.name, active: false, folder: folder.id })).id);
  const outside = await make('Scene', { name: 'Outside', active: false });
  const [entry, ...rest] = entriesFor('getFolderContextOptions', tabs.SceneDirectory);
  assert.deepEqual([entry.label, rest.length], ['CSV.StoreAllScenes', 0]);
  assert.deepEqual(entriesFor('getFolderContextOptions', tabs.ActorDirectory), []);
  await entry.onClick({}, { closest: () => ({ dataset: { uuid: top.uuid } }) });
  await assertPlaces(world, { inWorld: [...game.scenes.keys()], inStorage: inside });
  assert.ok(game.scenes.has(outside.id));
});

test('two jobs cannot run at once, and the functions are there for macros', async () => {
  const [a, b] = [await make('Scene', { name: 'One', active: false }), await make('Scene', { name: 'Two', active: false })];
  const [first, second] = await Promise.all([api.storeScenes([a.id]), api.storeScenes([b.id])]);
  assert.equal(first.moved.length, 1);
  assert.equal(second, null);
  assert.equal(game.scenes.has(b.id), true);
  assert.equal((await api.bringBackScenes([a.id])).moved.length, 1);
});
