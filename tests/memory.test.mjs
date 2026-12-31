/** Moving many scenes must not fill the graphics card with their maps. */
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import { answers, assertPlaces, clearScenes, make, setUp } from './helpers.mjs';

const { world, storage } = await setUp();
const { runStore, runBringBack } = storage;
after(() => world.stop());

const cache = new Set();
const { createThumbnail } = CONFIG.Scene.documentClass.prototype;
let most;
let whileDrawing;

beforeEach(async () => {
  await clearScenes(world);
  cache.clear();
  most = 0;
  whileDrawing = null;
  globalThis.PIXI = { Assets: { cache, unload: async src => { cache.delete(src); } } };
});
afterEach(() => {
  Object.assign(canvas, { ready: false, scene: null, loading: false });
  CONFIG.Scene.documentClass.prototype.createThumbnail = createThumbnail;
});

/** Have Foundry make thumbnails as it does with a scene on screen, keeping what it loads. */
function openCanvas(scene = null) {
  Object.assign(canvas, { ready: true, scene });
  CONFIG.Scene.documentClass.prototype.createThumbnail = async function() {
    for (const level of this.levels) for (const src of [level.background.src, level.foreground.src]) if (src) cache.add(src);
    for (const tile of this.tiles) cache.add(tile.texture.src);
    most = Math.max(most, cache.size);
    whileDrawing?.();
    return { thumb: 'thumb.webp' };
  };
}

/** Scenes that are already in storage, each with three pictures of its own. */
async function storedScenes(count) {
  const ids = [];
  for (let i = 0; i < count; i++) {
    const scene = await make('Scene', { name: `Map ${i}`, active: false,
      levels: [{ _id: 'levelOne00000000', name: 'Ground', background: { src: `maps/${i}.webp` }, foreground: { src: `roofs/${i}.webp` } }],
      tiles: [{ width: 100, height: 100, texture: { src: `tiles/${i}.webp` } }] });
    ids.push(scene.id);
  }
  const { failed } = await runStore(ids, answers());
  assert.deepEqual(failed, []);
  return ids;
}

test('bringing many scenes back holds the pictures of one at a time', async () => {
  const ids = await storedScenes(8);
  const open = await make('Scene', { name: 'Open', active: false });
  openCanvas(open);
  const { moved, failed } = await runBringBack(ids, answers());
  assert.deepEqual([moved.length, failed], [8, []]);
  assert.equal(most, 3, 'pictures loaded at once');
  assert.equal(cache.size, 0, 'pictures left behind');
  await assertPlaces(world, { inWorld: [...ids, open.id], inStorage: [] });
});

test('a scene still moves if its pictures cannot be released', async () => {
  const ids = await storedScenes(2);
  openCanvas();
  PIXI.Assets.unload = () => { throw new Error('stuck'); };
  const { moved, failed } = await runBringBack(ids, answers());
  assert.deepEqual([moved.length, failed], [2, []]);
  await assertPlaces(world, { inWorld: ids, inStorage: [] });
});

test('pictures that were loaded before stay loaded', async () => {
  const ids = await storedScenes(1);
  openCanvas();
  cache.add('maps/0.webp');
  await runBringBack(ids, answers());
  assert.deepEqual([...cache], ['maps/0.webp']);
});

test('pictures of a scene that is opened meanwhile stay loaded', async () => {
  const ids = await storedScenes(2);
  const opened = await make('Scene', { name: 'Opened', active: false,
    levels: [{ _id: 'levelOne00000000', name: 'Ground', background: { src: 'maps/0.webp' } }],
    tokens: [{ name: 'Barrel', texture: { src: 'tiles/1.webp' } }] });
  openCanvas();
  whileDrawing = () => { canvas.scene = opened; };
  await runBringBack(ids, answers());
  assert.deepEqual([...cache].sort(), ['maps/0.webp', 'tiles/1.webp']);
});

test('nothing is unloaded while a scene is being opened', async () => {
  const ids = await storedScenes(1);
  openCanvas();
  whileDrawing = () => { canvas.loading = true; };
  await runBringBack(ids, answers());
  assert.equal(cache.size, 3);
});
