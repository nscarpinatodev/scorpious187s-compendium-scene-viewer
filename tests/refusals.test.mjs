import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { answers, assertPlaces, clearScenes, GM, make, PLAYER, setUp } from './helpers.mjs';

const { world, storage } = await setUp();
const { runStore, runBringBack, runFinish, findUnfinished } = storage;
const PACK = 'world.scene-storage';
const player = game.users.get(PLAYER);
after(() => world.stop());
beforeEach(async () => {
  Object.assign(player, { active: false, viewedScene: null });
  await clearScenes(world);
});

/** Foundry updates a new combat's turns a moment later, and minds if it is gone by then. */
const settle = () => new Promise(resolve => setTimeout(resolve, 300));

const simple = (name = 'A', data = {}) => make('Scene', { name, active: false, walls: [{ c: [0, 0, 5, 5] }, { c: [5, 5, 9, 9] }], ...data });
const isCreate = pack => (event, request) => (request?.action === 'create') && (request.type === 'Scene') && (request.operation.pack === pack);
const isDelete = pack => (event, request) => (request?.action === 'delete') && (request.type === 'Scene') && (request.operation.pack === pack);

test('5. a copy that does not match is thrown away and the original kept', async () => {
  const scene = await simple();
  const before = await world.serverSource('Scene', scene.id);
  // Break the copy on the server, between writing it and reading it back.
  const mine = isCreate(PACK);
  let broken = false;
  world.net.intercept = async (event, request) => {
    if (broken || !request?.operation?.pack || (request.action !== 'get') || !game.packs.get(PACK).index.has(scene.id)) return mine(event, request) && null;
    broken = true;
    const [wall] = game.packs.get(PACK).get(scene.id).walls.keys();
    await world.actAs(GM, 'Wall', 'delete', { ids: [wall], pack: PACK, parentUuid: `Compendium.${PACK}.Scene.${scene.id}` });
  };
  const result = await runStore([scene.id], answers());
  assert.ok(broken);
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0].reason, /1 walls instead of 2/);
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [] });
  assert.deepEqual(await world.serverSource('Scene', scene.id), before);
});

test('an edit made by someone else while storing keeps the original', async () => {
  const scene = await simple();
  let edited = false;
  world.net.intercept = async (event, request) => {
    if (edited || !game.packs.get(PACK)?.index.has(scene.id)) return null;
    edited = true;
    await world.actAs(GM, 'Scene', 'update', { updates: [{ _id: scene.id, name: 'Renamed meanwhile' }] });
  };
  const result = await runStore([scene.id], answers());
  assert.match(result.failed[0].reason, /name/);
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [] });
  assert.equal((await world.serverSource('Scene', scene.id)).name, 'Renamed meanwhile');
});

test('6. the active scene and a scene being viewed are refused', async () => {
  const active = await simple('Active', { active: true });
  const viewed = await simple('Viewed');
  Object.assign(player, { active: true, viewedScene: viewed.id });
  const result = await runStore([active.id, viewed.id], answers());
  assert.equal(result.moved.length, 0);
  assert.match(result.skipped[0].reason, /active/);
  assert.match(result.skipped[1].reason, /Test Player/);
  await assertPlaces(world, { inWorld: [active.id, viewed.id], inStorage: [] });
});

test('6. a player arriving after the copy, just before the delete, is noticed', async () => {
  const scene = await simple();
  world.net.intercept = async () => {
    if (game.packs.get(PACK)?.index.has(scene.id)) Object.assign(player, { active: true, viewedScene: scene.id });
  };
  const result = await runStore([scene.id], answers());
  assert.match(result.skipped[0].reason, /Test Player/);
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [] });
});

test('a scene with a combat is refused, and the combat is kept', async () => {
  const scene = await simple('Fight', { tokens: [{ name: 'T' }] });
  const linked = await make('Combat', { scene: scene.id });
  const result = await runStore([scene.id], answers());
  assert.match(result.skipped[0].reason, /combat/);
  assert.deepEqual(await world.serverIds('Combat'), [linked.id]);
  await settle();
  await linked.delete();
  const loose = await make('Combat', { scene: null, combatants: [{ tokenId: scene.tokens.contents[0].id, sceneId: scene.id }] });
  assert.match((await runStore([scene.id], answers())).skipped[0].reason, /combat/);
  assert.deepEqual(await world.serverIds('Combat'), [loose.id]);
  await settle();
});

test('a scene whose own map would be deleted with it is refused', async () => {
  const scene = await simple('Old');
  await scene.levels.contents[0].update({ 'background.src': `worlds/test-world/assets/scenes/${scene.id}-background.webp` });
  assert.match((await runStore([scene.id], answers())).skipped[0].reason, /image/);
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [] });
});

for (const [name, when, verdict] of [
  ['the copy is never written', isCreate(PACK), { drop: true }],
  ['the copy is written but the answer is lost', isCreate(PACK), { after: true }],
  ['the delete never arrives', isDelete(undefined), { drop: true }],
]) {
  test(`a connection lost when ${name} leaves a complete original`, async () => {
    await runStore([(await simple('Warm up')).id], answers());
    await CONFIG.Scene.documentClass.deleteDocuments([...game.packs.get(PACK).index.keys()], { pack: PACK });
    const scene = await simple();
    const before = await world.serverSource('Scene', scene.id);
    world.net.intercept = (event, request) => (when(event, request) ? verdict : null);
    const result = await runStore([scene.id], answers());
    world.net.intercept = null;
    assert.equal(result.failed.length, 1);
    assert.deepEqual(await world.serverSource('Scene', scene.id), before);

    // Whatever state that left, storing it again finishes the job, without a question.
    const ask = answers();
    const again = await runStore([scene.id], ask);
    assert.deepEqual(again.moved.map(({ name: n }) => n), ["A"], JSON.stringify(again));
    assert.ok(!ask.asked.some(({ key }) => key === 'replaceStored'));
    await assertPlaces(world, { inWorld: [], inStorage: [scene.id] });
  });
}

test('a delete that went through with its answer lost counts as moved', async () => {
  const scene = await simple();
  world.net.intercept = (event, request) => (isDelete(undefined)(event, request) ? { after: true } : null);
  assert.equal((await runStore([scene.id], answers())).moved.length, 1);
  world.net.intercept = null;
  await assertPlaces(world, { inWorld: [], inStorage: [scene.id] });
  game.scenes.delete(scene.id);
});

test('a module that prevents the delete leaves the original, and the move can be finished', async () => {
  const scene = await simple();
  const hook = Hooks.on('preDeleteScene', () => false);
  const result = await runStore([scene.id], answers());
  Hooks.off('preDeleteScene', hook);
  assert.match(result.failed[0].reason, /couldn’t be removed/);
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [scene.id] });
  const [move] = await findUnfinished();
  assert.deepEqual(move, { id: scene.id, name: 'A', same: true, storing: true });
  await runFinish(move, answers());
  await assertPlaces(world, { inWorld: [], inStorage: [scene.id] });
});

test('bringing back that is cut short keeps the stored copy, and can be finished', async () => {
  const scene = await simple();
  await runStore([scene.id], answers());
  world.net.intercept = (event, request) => (isDelete(PACK)(event, request) ? { drop: true } : null);
  const result = await runBringBack([scene.id], answers());
  world.net.intercept = null;
  assert.match(result.failed[0].reason, /stored copy couldn’t be removed/);
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [scene.id] });
  const [move] = await findUnfinished();
  assert.deepEqual([move.same, move.storing], [true, false]);
  await runFinish(move, answers());
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [] });
});

test('a different version in storage is only replaced if agreed to', async () => {
  const scene = await simple();
  await runStore([scene.id], answers());
  await make('Scene', { _id: scene.id, name: 'A', active: false, width: 1234 }, { keepId: true });
  const no = answers({ replaceStored: () => false });
  const refused = await runStore([scene.id], no);
  const { data } = no.asked.find(({ key }) => key === 'replaceStored');
  assert.ok(data.storedDate && data.world._stats.modifiedTime);
  assert.equal(refused.skipped.length, 1);
  assert.equal((await world.serverSource('Scene', scene.id, PACK)).walls.length, 2);
  await assertPlaces(world, { inWorld: [scene.id], inStorage: [scene.id] });

  assert.equal((await runStore([scene.id], answers())).moved.length, 1);
  const stored = await world.serverSource('Scene', scene.id, PACK);
  assert.deepEqual([stored.width, stored.walls.length], [1234, 0]);
  await assertPlaces(world, { inWorld: [], inStorage: [scene.id] });
});

test('a different version in the world: replace, copy, or cancel', async () => {
  const prepare = async () => {
    const scene = await simple();
    await runStore([scene.id], answers());
    await make('Scene', { _id: scene.id, name: 'A', active: false, width: 1234, lights: [{ x: 1, y: 1 }] }, { keepId: true });
    return scene.id;
  };
  let id = await prepare();
  assert.equal(await runBringBack([id], answers({ replaceWorld: () => null })), null);
  await assertPlaces(world, { inWorld: [id], inStorage: [id] });

  assert.equal((await runBringBack([id], answers())).moved.length, 1);
  let now = await world.serverSource('Scene', id);
  assert.deepEqual([now.walls.length, now.lights.length], [2, 0]);
  await assertPlaces(world, { inWorld: [id], inStorage: [] });

  await game.scenes.get(id).delete();
  id = await prepare();
  assert.equal((await runBringBack([id], answers({ replaceWorld: () => 'copy' }))).moved.length, 1);
  assert.equal(game.scenes.size, 2);
  const copy = game.scenes.find(scene => scene.id !== id);
  assert.equal(copy.walls.size, 2);
  assert.equal(game.scenes.get(id).width, 1234);
  await assertPlaces(world, { inWorld: [id, copy.id], inStorage: [] });
});

test('two different versions after an interruption: either can be kept', async () => {
  for (const keep of ['world', 'stored']) {
    const scene = await simple();
    await runStore([scene.id], answers());
    await make('Scene', { _id: scene.id, name: 'A', active: false, width: 1234 }, { keepId: true });
    const [move] = await findUnfinished();
    assert.equal(move.same, false);
    await runFinish(move, answers({ chooseVersion: () => keep }));
    await assertPlaces(world, { inWorld: [scene.id], inStorage: [] });
    assert.equal(game.scenes.get(scene.id).width === 1234, keep === 'world');
    await game.scenes.get(scene.id).delete();
  }
});

test('the storage compendium: declined, locked, missing and lost track of', async () => {
  const scene = await simple();
  const { settings } = world;
  const module = 'scorpious187s-compendium-scene-viewer';
  const pack = game.packs.get(PACK);

  await pack.configure({ locked: true });
  assert.equal(await runStore([scene.id], answers({ unlockPack: () => false })), null);
  assert.equal(pack.locked, true);
  assert.equal((await runStore([scene.id], answers())).moved.length, 1);
  assert.equal(pack.locked, false);

  // The setting was reset: say so and use the one that is there.
  await settings.set(module, 'storagePack', '');
  const adopt = answers();
  await runStore([(await simple('B')).id], adopt);
  assert.deepEqual(adopt.asked.map(({ key }) => key).slice(0, 1), ['adoptPack']);
  assert.equal(game.packs.size, 1);

  // Deleted: ask, and make nothing if the answer is no.
  game.packs.delete(PACK);
  await world.serverDeletePack('scene-storage');
  const lost = answers({ createPack: () => false });
  const c = await simple('C');
  assert.equal(await runStore([c.id], lost), null);
  assert.equal(lost.asked[0].data.lost, true);
  assert.equal(game.packs.size, 0);
  assert.equal(game.scenes.has(c.id), true);
  assert.equal((await runStore([c.id], answers())).moved.length, 1);
});
