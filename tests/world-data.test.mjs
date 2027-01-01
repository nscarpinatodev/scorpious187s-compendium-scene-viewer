import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { answers, make, MODULE_ID, PLAYER, setUp } from './helpers.mjs';

const { world, storage } = await setUp();
const { syncPackAccess } = await import('../scripts/pack-access.js');
const { trackLastViewed } = await import('../scripts/last-viewed.js');
const PACK = 'world.scene-storage';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
after(() => world.stop());
Hooks.on('renderCompendiumDirectory', () => syncPackAccess());

test('8. the storage compendium is closed to players, whatever the setting', async () => {
  const { settings } = world;
  const player = game.users.get(PLAYER);
  const other = await foundry.documents.collections.CompendiumCollection.createCompendium({ type: 'Scene', label: 'Maps' });
  await other.configure({ ownership: { GAMEMASTER: 'OWNER', ASSISTANT: 'OWNER', TRUSTED: 'OBSERVER', PLAYER: 'OBSERVER' } });
  await storage.runStore([(await make('Scene', { name: 'A', active: false })).id], answers());
  await wait(50);
  const pack = game.packs.get(PACK);
  const visible = p => p.testUserPermission(player, 'OBSERVER');
  assert.deepEqual([visible(pack), visible(other)], [false, false]);

  await settings.set(MODULE_ID, 'lockScenePacks', false);
  await wait(50);
  assert.deepEqual([visible(pack), visible(other)], [false, true]);

  // Opened by hand while the setting is off: closed again.
  await pack.configure({ ownership: { GAMEMASTER: 'OWNER', ASSISTANT: 'OWNER', TRUSTED: 'OBSERVER', PLAYER: 'OBSERVER' } });
  await wait(50);
  assert.equal(visible(pack), false);
  const writes = settings.writes.length;
  await syncPackAccess();
  assert.equal(settings.writes.length, writes, 'settles without writing again');
});

test('the list of stored scenes loads none of them', async () => {
  const folder = await make('Folder', { name: 'Act 1', type: 'Scene' });
  const scene = await make('Scene', { name: 'B', active: false, folder: folder.id, walls: [{ c: [0, 0, 1, 1] }] });
  await storage.runStore([scene.id], answers());
  world.net.log.length = 0;
  const row = (await storage.listStored()).find(({ id }) => id === scene.id);
  assert.deepEqual(row.path.map(({ name }) => name), ['Act 1']);
  assert.equal(row.thumb, null);
  assert.ok(row.date > Date.now() - 60000 && row.size > 100);
  assert.ok(world.net.log.every(({ event }) => event === 'modifyDocument'));
  assert.ok(world.net.log.length <= 1);
});

test('last viewed is written once, not again on a redraw, and kept for stored scenes', async () => {
  const { settings } = world;
  const key = `${MODULE_ID}.lastViewed`;
  const count = () => settings.writes.filter(id => id === key).length;
  const scene = await make('Scene', { name: 'Seen', active: false });
  const gone = await make('Scene', { name: 'Gone', active: false });
  const player = game.users.get(PLAYER);
  trackLastViewed();
  Object.assign(player, { active: true, viewedScene: scene.id });
  for (let i = 0; i < 5; i++) Hooks.callAll('canvasReady', {});
  await wait(2200);
  assert.equal(count(), 1);
  player.viewedScene = gone.id;
  Hooks.callAll('renderSceneNavigation');
  await wait(2200);
  assert.equal(count(), 2);
  Hooks.callAll('canvasReady', {});
  player.active = false;
  await gone.delete();
  await storage.runStore([scene.id], answers());
  await wait(2200);
  const record = settings.get(MODULE_ID, 'lastViewed');
  assert.ok(record[scene.id]);
  assert.equal(record[gone.id], undefined);
});
