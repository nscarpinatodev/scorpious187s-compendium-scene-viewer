/** Scenes in a world where modules and the game system change what is saved. */
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import { answers, assertPlaces, clearScenes, essence, GM, make, setUp } from './helpers.mjs';

const { world, storage } = await setUp();
const { runStore, runBringBack } = storage;
const PACK = 'world.scene-storage';
after(() => world.stop());
beforeEach(() => clearScenes(world));

const hooks = [];
afterEach(() => {
  for (const [name, id] of hooks.splice(0)) Hooks.off(name, id);
  delete CONFIG.Item.dataModels.gear;
});
const on = (name, fn) => hooks.push([name, Hooks.on(name, fn)]);

test('a module that marks every new scene, as Scene Packer does, neither blocks a move nor marks the scene', async () => {
  const scene = await make('Scene', { name: 'Marked', active: false, flags: { 'scene-packer': { hash: 'first' } } });
  const before = await world.serverSource('Scene', scene.id);
  let told = 0;
  on('preCreateScene', doc => doc.updateSource({ flags: { 'scene-packer': { hash: foundry.utils.randomID() } } }));
  on('createScene', () => told++);

  const stored = await runStore([scene.id], answers());
  assert.deepEqual([stored.moved.length, stored.failed], [1, []]);
  const back = await runBringBack([scene.id], answers());
  assert.deepEqual([back.moved.length, back.failed], [1, []]);
  assert.deepEqual(essence(await world.serverSource('Scene', scene.id)), essence(before));
  assert.equal(told, 2, 'modules are still told of the new scene');
});

/** A scene whose token holds an item as an older version of the game system saved it. */
async function oldScene() {
  const actor = await make('Actor', { name: 'Smith', type: 'character' });
  const scene = await make('Scene', { name: 'Forge', active: false, tokens: [{ name: 'Smith', actorId: actor.id,
    delta: { items: [{ name: 'Axe', type: 'gear', system: { rarity: 'common', weight: 3, otherModule: 'kept' } }] } }] });
  const { StringField, NumberField, ArrayField } = foundry.data.fields;
  CONFIG.Item.dataModels.gear = class extends foundry.abstract.TypeDataModel {
    static defineSchema() {
      return { rarities: new ArrayField(new StringField()), weight: new NumberField(), quality: new StringField({ initial: 'plain' }) };
    }
    static migrateData(source, ...args) {
      if ('rarity' in source) {
        source.rarities ??= [source.rarity];
        delete source.rarity;
      }
      return super.migrateData(source, ...args);
    }
  };
  const source = await world.serverSource('Scene', scene.id);
  // As if the world had been opened again with the new version.
  game.scenes.set(scene.id, CONFIG.Scene.documentClass.fromSource(foundry.utils.deepClone(source)));
  return source;
}
const axe = source => source.tokens[0].delta.items[0].system;

test('data from an older game system is stored as it was, and brought up to date on the way back', async () => {
  const before = await oldScene();
  assert.deepEqual(axe(before), { rarity: 'common', weight: 3, otherModule: 'kept' });
  assert.equal(axe(game.scenes.get(before._id)._source).rarities[0], 'common', 'Foundry reads it as the new kind');

  const stored = await runStore([before._id], answers());
  assert.deepEqual([stored.moved.length, stored.failed], [1, []]);
  await assertPlaces(world, { inWorld: [], inStorage: [before._id] });
  assert.deepEqual(axe(await world.serverSource('Scene', before._id, PACK)), axe(before), 'nothing was dropped or rewritten');

  const back = await runBringBack([before._id], answers());
  assert.deepEqual([back.moved.length, back.failed], [1, []]);
  await assertPlaces(world, { inWorld: [before._id], inStorage: [] });
  assert.deepEqual(axe(await world.serverSource('Scene', before._id)), { rarities: ['common'], weight: 3, quality: 'plain' });
  assert.deepEqual(axe(game.scenes.get(before._id)._source), { rarities: ['common'], weight: 3, quality: 'plain' });
});

for (const way of ['stored', 'brought back']) {
  test(`a real loss in an older scene is still caught when it is ${way}`, async () => {
    const { _id: id } = await oldScene();
    if (way === 'brought back') assert.equal((await runStore([id], answers())).moved.length, 1);
    world.net.intercept = (event, request) => {
      if ((request?.type !== 'Scene') || (request.action !== 'create')) return;
      const data = JSON.parse(JSON.stringify(request.operation.data));
      axe(data[0]).weight = 4;
      request.operation.data = data;
    };
    const summary = await (way === 'stored' ? runStore : runBringBack)([id], answers());
    world.net.intercept = null;
    assert.deepEqual([summary.moved.length, summary.failed.length], [0, 1]);
    assert.match(summary.failed[0].reason, /weight/);
    await assertPlaces(world, way === 'stored' ? { inWorld: [id], inStorage: [] } : { inWorld: [], inStorage: [id] });
  });
}

/** Have the game system make up an id for parts that were saved without one, as D&D 5e's effects do. */
function partsGetIds() {
  const { ArrayField, SchemaField, StringField } = foundry.data.fields;
  CONFIG.Item.dataModels.gear = class extends foundry.abstract.TypeDataModel {
    static defineSchema() {
      return { parts: new ArrayField(new SchemaField({ _id: new StringField(), name: new StringField() })) };
    }
    static migrateData(source, ...args) {
      for (const part of source.parts ?? []) part._id ||= foundry.utils.randomID();
      return super.migrateData(source, ...args);
    }
  };
}
const partsOf = source => source.tokens[0].delta.items[0].system.parts;

async function sceneWithParts() {
  const actor = await make('Actor', { name: 'Smith', type: 'character' });
  const scene = await make('Scene', { name: 'Parts', active: false, tokens: [{ name: 'Smith', actorId: actor.id,
    delta: { items: [{ name: 'Axe', type: 'gear', system: { parts: [{ name: 'Blade' }, { name: 'Shaft' }] } }] } }] });
  partsGetIds();
  return scene.id;
}

test('an id that is made up anew each time old data is read does not keep a scene in storage', async () => {
  const id = await sceneWithParts();
  assert.deepEqual((await runStore([id], answers())).failed, []);
  const back = await runBringBack([id], answers());
  assert.deepEqual([back.moved.length, back.failed], [1, []]);
  const parts = partsOf(await world.serverSource('Scene', id));
  assert.deepEqual(parts.map(part => part.name), ['Blade', 'Shaft']);
});

test('a part that really changed on the way back is still caught, made-up id or not', async () => {
  const id = await sceneWithParts();
  assert.deepEqual((await runStore([id], answers())).failed, []);
  const { migrateData } = CONFIG.Item.dataModels.gear;
  let damage = true;
  CONFIG.Item.dataModels.gear.migrateData = function(source, ...args) {
    if (damage && source.parts?.length === 2) source.parts[1].name = 'Lost';
    return migrateData.call(this, source, ...args);
  };
  const { create } = CONFIG.Scene.documentClass;
  CONFIG.Scene.documentClass.create = async function(...args) {
    try {
      return await create.apply(this, args);
    } finally {
      damage = false;
    }
  };
  try {
    const back = await runBringBack([id], answers());
    assert.deepEqual([back.moved.length, back.failed.length], [0, 1]);
  } finally {
    CONFIG.Scene.documentClass.create = create;
  }
  await assertPlaces(world, { inWorld: [], inStorage: [id] });
});

test('text counts as the same however its tags are closed, but not if a word differs', async () => {
  const { compareScenes } = await import('../scripts/scene-compare.js');
  const scene = text => ({ tokens: [{ _id: 'token00000000000', delta: { text } }] });
  assert.deepEqual(compareScenes(scene('One<br />two<br/><hr class="x" />'), scene('One<br>two<br><hr class="x">')), []);
  assert.equal(compareScenes(scene('One<br />two'), scene('One<br>too')).length, 1);
  assert.equal(compareScenes(scene('One<br />two'), scene('One two')).length, 1);
});

test('an older scene whose way back was cut short counts as already back', async () => {
  const { _id: id } = await oldScene();
  await runStore([id], answers());
  world.net.intercept = (event, request) => (((request?.type === 'Scene') && (request.action === 'delete')) ? { drop: true } : null);
  await runBringBack([id], answers());
  world.net.intercept = null;
  await assertPlaces(world, { inWorld: [id], inStorage: [id] });
  const [unfinished] = await storage.findUnfinished();
  assert.equal(unfinished.same, true);
  const ask = answers();
  await runBringBack([id], ask);
  assert.ok(!ask.asked.some(({ key }) => key === 'replaceWorld'));
  await assertPlaces(world, { inWorld: [id], inStorage: [] });
});

test('an older scene can replace an earlier stored copy of itself', async () => {
  const { _id: id } = await oldScene();
  const pack = game.packs.get(PACK) ?? (await runStore([], answers()), game.packs.get(PACK));
  await world.actAs(GM, 'Scene', 'create', { data: [{ _id: id, name: 'Earlier' }], keepId: true, pack: pack.collection });
  const summary = await runStore([id], answers());
  assert.deepEqual([summary.moved.length, summary.failed], [1, []]);
  const stored = await world.serverSource('Scene', id, PACK);
  assert.deepEqual([stored.name, axe(stored).rarity], ['Forge', 'common']);
});
