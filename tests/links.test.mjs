import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { answers, make, PLAYER, setUp } from './helpers.mjs';

const { world, storage } = await setUp();
const { findSceneLinks, brokenLinks } = await import('../scripts/scene-links.js');
after(() => world.stop());

test('finds every kind of link, and leaves out links between scenes stored together', async () => {
  const target = await make('Scene', { name: 'Crypt', active: false, regions: [{ name: 'Entry' }] });
  const door = target.regions.contents[0];
  const tunnel = await make('Scene', {
    name: 'Tunnel', active: false,
    regions: [{ name: 'Hole', behaviors: [
      { type: 'teleportToken', system: { destinations: [door.uuid] } },
      { type: 'executeScript', system: { events: ['tokenEnter'], source: `game.scenes.get("${target.id}").view()` } },
    ] }],
    tiles: [{ x: 0, y: 0, width: 5, height: 5, flags: { 'monks-active-tiles': { actions: [{ data: { sceneid: target.id } }] } } }],
  });
  await make('Scene', { name: 'Copy of Crypt', active: false, _stats: { duplicateSource: target.uuid } });
  await make('JournalEntry', { name: 'Notes', pages: [{ name: 'Door', type: 'text', text: { content: `<p>@UUID[Scene.${target.id}]{Crypt}</p>` } }, { name: 'Other', type: 'text' }] });
  await make('Macro', { name: 'Jump', type: 'script', command: `game.scenes.get('${target.id}').view()` });
  await make('Actor', { name: 'Guide', type: 'character', items: [{ name: 'Map', type: 'gear', flags: { world: { to: target.id } } }] });
  // The D&D 5e system notes the last token each actor moved, on the actor and on unlinked tokens.
  const lastMoved = { dnd5e: { lastMovedToken: `Scene.${target.id}.Token.abcdefghijklmnop` } };
  const walker = await make('Actor', { name: 'Walker', type: 'character', flags: lastMoved });
  await make('Scene', { name: 'Yard', active: false, tokens: [{ name: 'Walker', actorId: walker.id, actorLink: false, delta: { flags: lastMoved } }] });
  await make('Item', { name: 'Chart', type: 'gear', flags: { world: { to: `Scene.${target.id}` } } });
  await make('RollTable', { name: 'Places', results: [{ type: 'document', name: 'Crypt', documentUuid: target.uuid, range: [1, 1] }] });

  const links = await findSceneLinks();
  const kinds = ids => brokenLinks(links, new Set(ids)).map(link => link.kind);
  assert.deepEqual(kinds([target.id]), ['Teleporter', 'Behavior', 'ActiveTile', 'Journal', 'Macro', 'Actor', 'Item', 'Table']);
  assert.deepEqual(kinds([target.id, tunnel.id]), ['Journal', 'Macro', 'Actor', 'Item', 'Table']);
  assert.deepEqual(kinds([tunnel.id]), []);
  assert.equal(brokenLinks(links, new Set([target.id])).find(link => link.kind === 'Journal').detail, 'Door');
});

test('offers to store the scene at the other end of a teleporter, and stores it if chosen', async () => {
  const target = game.scenes.getName('Crypt');
  const tunnel = game.scenes.getName('Tunnel');
  let review;
  const cancelled = await storage.runStore([target.id], answers({ confirmStore: data => { review = data.review; return null; } }));
  assert.equal(cancelled, null);
  assert.equal(game.scenes.has(target.id), true);
  assert.deepEqual(review([]).offers.map(scene => scene.name), ['Tunnel']);
  assert.deepEqual(review([tunnel.id]).offers, []);
  assert.equal(review([tunnel.id]).count, 2);

  // Not offered if it could not be stored anyway.
  Object.assign(game.users.get(PLAYER), { active: true, viewedScene: tunnel.id });
  assert.deepEqual(review([]).offers, []);
  game.users.get(PLAYER).active = false;

  const result = await storage.runStore([target.id], answers({ confirmStore: () => [tunnel.id] }));
  assert.deepEqual(result.moved.map(scene => scene.name).sort(), ['Crypt', 'Tunnel']);
});
