import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MODULE_ID, PLAYER, setUp } from './helpers.mjs';

const { world, storage } = await setUp({ as: PLAYER });
after(() => world.stop());

test('8. a player gets no menus or window, and cannot call the functions', async () => {
  await import('../scripts/main.js');
  Hooks.callAll('init');
  const { api } = game.modules.get(MODULE_ID);
  const { apps, tabs } = foundry.applications.sidebar;
  for (const cls of [apps.Compendium, tabs.SceneDirectory]) {
    for (const hook of ['getSceneContextOptions', 'getFolderContextOptions']) {
      const entries = [];
      Hooks.callAll(hook, Object.create(cls.prototype), entries);
      assert.deepEqual(entries, []);
    }
  }
  assert.equal(await api.storeScenes(['x']), null);
  assert.equal(await api.bringBackScenes(['x']), null);
  assert.equal(api.openStorage(), null);
  assert.deepEqual(await storage.listStored(), []);
  assert.deepEqual(await storage.findUnfinished(), []);
  assert.equal(world.net.log.length, 0);
});
