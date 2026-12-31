import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { answers, assertPlaces, clearScenes, essence, fullScene, GM, make, MODULE_ID, setUp } from './helpers.mjs';

const { world, storage } = await setUp();
const { runStore, runBringBack } = storage;
after(() => world.stop());
beforeEach(() => clearScenes(world));

test('1. a scene with everything in it comes back the same', async () => {
  const parent = await make('Folder', { name: 'Act 2', type: 'Scene' });
  const folder = await make('Folder', { name: 'Ashfall', type: 'Scene', folder: parent.id });
  const scene = await fullScene({ folder: folder.id });
  const before = await world.serverSource('Scene', scene.id);
  assert.equal(before.walls.length, 42);
  assert.equal(before.tokens.find(t => t.name === 'Loose bandit').delta.items.length, 1);

  const stored = await runStore([scene.id], answers());
  assert.deepEqual(stored.failed.concat(stored.skipped), []);
  assert.equal(stored.moved.length, 1);
  await assertPlaces(world, { inWorld: [], inStorage: [scene.id] });

  const back = await runBringBack([scene.id], answers());
  assert.deepEqual(back.failed.concat(back.skipped, back.warnings), []);
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [] });
  const now = await world.serverSource('Scene', scene.id);
  assert.deepEqual(essence(now), essence(before));
  assert.equal(now.folder, folder.id);
  assert.equal(now.active, false);
  assert.deepEqual(now.ownership, { default: 0, [GM]: 3 });
  assert.deepEqual(now.flags[MODULE_ID], { other: 'kept too' });
  assert.deepEqual(await world.serverErrors(), []);
});

test('2. teleporters between two stored scenes still work', async () => {
  const a = await make('Scene', { name: 'A', active: false, regions: [{ _id: 'regionA000000000', name: 'Door A' }] }, { keepEmbeddedIds: true });
  const b = await make('Scene', { name: 'B', active: false, regions: [{ _id: 'regionB000000000', name: 'Door B' }] }, { keepEmbeddedIds: true });
  const doorA = a.regions.contents[0];
  const doorB = b.regions.contents[0];
  await doorA.createEmbeddedDocuments('RegionBehavior', [{ name: 'To B', type: 'teleportToken', system: { destinations: [doorB.uuid] } }]);
  await doorB.createEmbeddedDocuments('RegionBehavior', [{ name: 'To A', type: 'teleportToken', system: { destinations: [doorA.uuid] } }]);
  const before = [await world.serverSource('Scene', a.id), await world.serverSource('Scene', b.id)];
  assert.equal(before[0].regions[0].behaviors[0].system.destinations.length, 1);

  assert.equal((await runStore([a.id, b.id], answers())).moved.length, 2);
  assert.equal((await runBringBack([a.id, b.id], answers())).moved.length, 2);
  for (const source of before) assert.deepEqual(essence(await world.serverSource('Scene', source._id)), essence(source));
  const [destination] = game.scenes.get(a.id).regions.contents[0].behaviors.contents[0]._source.system.destinations;
  const found = foundry.utils.parseUuid(destination, { relative: game.scenes.get(a.id).regions.contents[0].behaviors.contents[0] });
  assert.equal(found.id, game.scenes.get(b.id).regions.contents[0].id);
});

test('3. two scenes with the same name both survive', async () => {
  const [a, b] = [await make('Scene', { name: 'Old Mill', active: false, width: 1000 }), await make('Scene', { name: 'Old Mill', active: false, width: 2000 })];
  await runStore([a.id, b.id], answers());
  await assertPlaces(world, { inWorld: [], inStorage: [a.id, b.id] });
  await runBringBack([a.id, b.id], answers());
  await assertPlaces(world, { inWorld: [a.id, b.id], inStorage: [] });
  assert.deepEqual([game.scenes.get(a.id).width, game.scenes.get(b.id).width], [1000, 2000]);
});

test('4. a nested folder of 24, cancelled halfway and then finished', async () => {
  const top = await make('Folder', { name: 'Imported', type: 'Scene' });
  const inner = await make('Folder', { name: 'Pack', type: 'Scene', folder: top.id });
  const ids = [];
  for (let i = 0; i < 24; i++) ids.push((await make('Scene', { name: `Map ${i}`, active: false, folder: (i % 2 ? inner : top).id, walls: [{ c: [0, 0, i, i] }] })).id);
  let done = 0;
  const progress = { get cancelled() { return done >= 12; }, update() { done++; }, close() {} };
  const half = await runStore(ids, answers({ showProgress: () => progress }));
  assert.deepEqual([half.moved.length, half.skipped.length, half.failed.length, half.cancelled], [12, 12, 0, true]);
  await assertPlaces(world, { inWorld: ids.slice(12), inStorage: ids.slice(0, 12) });

  const rest = await runStore([...game.scenes.keys()], answers());
  assert.equal(rest.moved.length, 12);
  await assertPlaces(world, { inWorld: [], inStorage: ids });
  await runBringBack(ids, answers());
  await assertPlaces(world, { inWorld: ids, inStorage: [] });
  assert.equal(game.scenes.filter(s => s.folder?.id === inner.id).length, 12);
});

test('7. a deleted folder path is built again, once', async () => {
  const outer = await make('Folder', { name: 'Act 9', type: 'Scene' });
  const inner = await make('Folder', { name: 'Coast', type: 'Scene', folder: outer.id });
  const ids = [];
  for (const name of ['X', 'Y']) ids.push((await make('Scene', { name, active: false, folder: inner.id })).id);
  await runStore(ids, answers());
  await CONFIG.Folder.documentClass.deleteDocuments([inner.id, outer.id]);
  assert.equal(game.folders.getName('Coast'), undefined);
  await runBringBack(ids, answers());
  for (const id of ids) {
    const { folder } = game.scenes.get(id);
    assert.deepEqual([folder.name, folder.folder.name, folder.folder.folder], ['Coast', 'Act 9', null]);
  }
  assert.equal(game.folders.filter(f => f.name === 'Coast').length, 1);
});

test('a renamed folder is still found, and a same-named one is used if the original is gone', async () => {
  const folder = await make('Folder', { name: 'Before', type: 'Scene' });
  const a = await make('Scene', { name: 'A', active: false, folder: folder.id });
  await runStore([a.id], answers());
  await folder.update({ name: 'After' });
  await runBringBack([a.id], answers());
  assert.equal(game.scenes.get(a.id).folder.id, folder.id);
  await runStore([a.id], answers());
  await folder.delete();
  const twin = await make('Folder', { name: 'After', type: 'Scene' });
  await runBringBack([a.id], answers());
  assert.equal(game.scenes.get(a.id).folder.id, twin.id);
});

test('tokens whose actor has gone are warned about, and still come back', async () => {
  const actor = await make('Actor', { name: 'Gone', type: 'character' });
  const scene = await make('Scene', { name: 'A', active: false, tokens: [
    { name: 'Old Tomas', actorId: actor.id, delta: { name: 'Tom', items: [{ name: 'Hat', type: 'gear' }] } }] });
  const before = await world.serverSource('Scene', scene.id);
  await runStore([scene.id], answers());
  await actor.delete();
  const back = await runBringBack([scene.id], answers());
  assert.equal(back.moved.length, 1);
  assert.match(back.warnings[0].reason, /Old Tomas/);
  assert.deepEqual(essence(await world.serverSource('Scene', scene.id)), essence(before));
});

test('a stored scene is never made active, even when the world has no active scene', async () => {
  const scene = await make('Scene', { name: 'Only', active: false });
  await runStore([scene.id], answers());
  assert.equal(game.scenes.active ?? null, null);
  await runBringBack([scene.id], answers());
  assert.equal(game.scenes.get(scene.id).active, false);
});
