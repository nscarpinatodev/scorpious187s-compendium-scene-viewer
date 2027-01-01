/** The list in the Scene Storage window: folders, pictures, and nothing lost along the way. */
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import { answers, clearScenes, make, setUp } from './helpers.mjs';

const { world, storage } = await setUp();
after(() => world.stop());
const { arrange, pathOf, storedPath } = await import('../scripts/scene-tree.js');
const { PictureCheck, canPicture, runMakePictures } = await import('../scripts/scene-pictures.js');

const folder = (name, parent, data = {}) => make('Folder', { name, type: 'Scene', folder: parent?.id ?? null, ...data });
const outline = entries => entries.map(({ folder: f, row, depth }) => `${'-'.repeat(depth)}${f ? `[${f.name}]` : row.id}`);
const step = (name, order = 0) => ({ id: name, name, color: null, order });

beforeEach(() => clearScenes(world));

test('folders come before scenes, in order, and each scene is listed once', () => {
  const rows = [
    { id: 'loose', path: [] },
    { id: 'z', path: [step('B'), step('Inner')] },
    { id: 'a', path: [step('B')] },
    { id: 'b', path: [step('A')] },
    { id: 'y', path: [step('B'), step('Inner')] },
  ];
  const entries = arrange(rows, 'en');
  assert.deepEqual(outline(entries), ['[A]', '-b', '[B]', '-[Inner]', '--z', '--y', '-a', 'loose']);
  assert.deepEqual(entries.find(({ row }) => row?.id === 'y').parents, ['B', 'Inner']);
  assert.deepEqual(arrange([], 'en'), []);
});

test('folders with the same name stay apart', () => {
  const twin = id => ({ ...step('Maps'), id });
  const entries = arrange([{ id: 'a', path: [twin('one')] }, { id: 'b', path: [twin('two')] }], 'en');
  assert.deepEqual(outline(entries), ['[Maps]', '-a', '[Maps]', '-b']);
});

test('folders sorted by hand keep that order', async () => {
  const top = await folder('Top', null, { sorting: 'm' });
  const first = await folder('Zebra', top, { sort: 100, color: '#ff0000' });
  const second = await folder('Apple', top, { sort: 200 });
  const rows = [second, first].map(f => ({ id: f.name, path: pathOf(f) }));
  assert.deepEqual(outline(arrange(rows, 'en')), ['[Top]', '-[Zebra]', '--Zebra', '-[Apple]', '--Apple']);
  assert.equal(pathOf(first)[1].color, '#ff0000');
  assert.deepEqual(pathOf(null), []);
});

test('stored scenes are listed where they will go back to', async () => {
  const top = await folder('Act 1');
  const inner = await folder('Town', top);
  const scene = await make('Scene', { name: 'Inn', active: false, folder: inner.id });
  await storage.runStore([scene.id], answers());
  const listed = async () => (await storage.listStored())[0].path.map(({ name }) => name);
  assert.deepEqual(await listed(), ['Act 1', 'Town']);

  await inner.update({ name: 'Village' });
  assert.deepEqual(await listed(), ['Act 1', 'Village'], 'renamed since');
  await inner.update({ folder: null });
  assert.deepEqual(await listed(), ['Village'], 'moved since');
  await inner.delete();
  assert.deepEqual(await listed(), ['Act 1', 'Town'], 'deleted since');
  await storage.runBringBack([scene.id], answers());
  assert.deepEqual(pathOf(game.scenes.get(scene.id).folder).map(({ name }) => name), ['Act 1', 'Town'], 'and it does');
  assert.deepEqual(storedPath(undefined), []);
});

/* -------------------------------------------- */

const { createThumbnail } = CONFIG.Scene.documentClass.prototype;
const cache = new Set();
const loads = new Set();

beforeEach(() => {
  cache.clear();
  loads.clear();
  world.notices.length = 0;
  world.settings.set('core', 'noCanvas', false);
  globalThis.PIXI = { Assets: { cache, unload: async src => { cache.delete(src); } }, Rectangle: class {} };
  Object.defineProperty(foundry, 'canvas', { configurable: true, value: { getTexture: src => (cache.has(src) ? {} : null) } });
  CONFIG.Scene.documentClass.prototype.createThumbnail = async function() {
    for (const level of this.levels) if (loads.has(level.background.src)) cache.add(level.background.src);
    return { thumb: `thumbs/${this.id}.webp` };
  };
});
afterEach(() => {
  CONFIG.Scene.documentClass.prototype.createThumbnail = createThumbnail;
  world.settings.set('core', 'noCanvas', true);
});

const mapped = (name, src) => make('Scene', { name, active: false, walls: [{ c: [0, 0, 1, 1] }],
  levels: [{ _id: 'levelOne00000000', name: 'Ground', background: { src } }] });

test('pictures are made and saved, and the maps loaded for them let go', async () => {
  const [a, b] = [await mapped('A', 'maps/a.webp'), await mapped('B', 'maps/b.webp')];
  loads.add('maps/a.webp').add('maps/b.webp');
  const before = await world.serverSource('Scene', a.id);
  const { made, failed } = await runMakePictures([a.id, b.id], answers());
  assert.deepEqual([made, failed], [['A', 'B'], []]);
  assert.equal(cache.size, 0);
  const now = await world.serverSource('Scene', a.id);
  assert.match(now.thumb, /thumbs/);
  for (const source of [before, now]) for (const key of ['thumb', '_stats']) delete source[key];
  assert.deepEqual(now, before, 'nothing else about the scene changed');
});

test('a map that will not load leaves the old picture, and the rest go on', async () => {
  const [gone, fine] = [await mapped('Gone', 'maps/gone.webp'), await mapped('Fine', 'maps/fine.webp')];
  loads.add('maps/fine.webp');
  const { error } = console;
  console.error = () => {};
  const { made, failed } = await runMakePictures([gone.id, fine.id], answers()).finally(() => { console.error = error; });
  assert.deepEqual([made, failed], [['Fine'], ['Gone']]);
  assert.equal((await world.serverSource('Scene', gone.id)).thumb ?? null, null);
  assert.ok(world.notices.some(({ type, message }) => type === 'warn' && message.includes('Gone')));
});

test('Cancel stops before the next one', async () => {
  const scenes = [await mapped('A', 'maps/a.webp'), await mapped('B', 'maps/b.webp')];
  loads.add('maps/a.webp').add('maps/b.webp');
  const progress = { cancelled: false, update(index) { if (index === 0) this.cancelled = true; }, close() {} };
  const { made } = await runMakePictures(scenes.map(({ id }) => id), answers({ showProgress: () => progress }));
  assert.deepEqual(made, ['A']);
});

test('without a canvas nothing is started', async () => {
  const scene = await mapped('A', 'maps/a.webp');
  await world.settings.set('core', 'noCanvas', true);
  const ask = answers();
  assert.equal(await runMakePictures([scene.id], ask), null);
  assert.deepEqual(ask.asked, []);
});

test('a scene with no map is not counted as missing a picture', async () => {
  assert.equal(canPicture(await make('Scene', { name: 'Blank', active: false })), false);
  assert.equal(canPicture(await mapped('Map', 'maps/a.webp')), true);
  assert.equal(canPicture(await make('Scene', { name: 'Tiles', active: false, tiles: [{ width: 9, height: 9, texture: { src: 'a.webp' } }] })), true);
});

test('each thumbnail is looked for once, a few at a time', async () => {
  const asked = [];
  let most = 0;
  let running = 0;
  const { Image: original } = globalThis;
  globalThis.Image = class {
    set src(src) {
      asked.push(src);
      most = Math.max(most, ++running);
      setImmediate(() => { running--; (src.startsWith('gone') ? this.onerror : this.onload)(); });
    }
  };
  const missing = [];
  const check = new PictureCheck(src => missing.push(src));
  const pictures = Array.from({ length: 40 }, (_, i) => `${i % 10 ? 'there' : 'gone'}/${i}.webp`);
  check.look([...pictures, null, pictures[1]]);
  check.look(pictures);
  while (running) await new Promise(setImmediate);
  globalThis.Image = original;
  assert.equal(asked.length, 40);
  assert.ok(most <= 6, `${most} at once`);
  assert.deepEqual(missing, pictures.filter(src => src.startsWith('gone')));
  assert.deepEqual([check.isMissing('gone/0.webp'), check.isMissing('there/1.webp'), check.isMissing(null)], [true, false, true]);
  check.report('gone/0.webp');
  assert.equal(missing.length, 4, 'reported once');
  check.forget('gone/0.webp');
  assert.equal(check.isMissing('gone/0.webp'), false);
});

/* -------------------------------------------- */

/** Answer requests for these files only, as Foundry's server would. */
function serve(t, files) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const asked = [];
  globalThis.fetch = async (src, { method = 'GET' } = {}) => {
    asked.push(`${method} ${src}`);
    const file = files[src];
    return new Response(file && method === 'GET' ? file : null, { status: file ? 200 : 404, headers: { 'content-type': 'image/webp' } });
  };
  return asked;
}

const PICTURE = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
const SAVED = /^worlds\/test-world\/assets\/scenes\/thumb-/;

test('a thumbnail named after its scene is kept, though its file is deleted', async t => {
  const scene = await mapped('Old', 'maps/a.webp');
  const thumb = `worlds/test-world/assets/scenes/${scene.id}-thumb.webp`;
  await scene.update({ thumb });
  serve(t, { [thumb]: PICTURE });
  assert.equal((await storage.runStore([scene.id], answers())).moved.length, 1);
  const [stored] = await storage.listStored();
  assert.match(stored.thumb, SAVED);

  const asked = serve(t, { [stored.thumb]: PICTURE });
  assert.equal((await storage.runBringBack([scene.id], answers())).moved.length, 1);
  assert.equal((await world.serverSource('Scene', scene.id)).thumb, stored.thumb);
  assert.deepEqual(asked, [`HEAD ${stored.thumb}`]);
});

test('other thumbnails are kept as they are, if they are still there', async t => {
  const [fine, gone] = [await mapped('Fine', 'maps/a.webp'), await mapped('Gone', 'maps/b.webp')];
  await fine.update({ thumb: 'modules/maps/fine.webp' });
  await gone.update({ thumb: 'modules/maps/gone.webp' });
  const asked = serve(t, { 'modules/maps/fine.webp': PICTURE });
  await storage.runStore([fine.id, gone.id], answers());
  assert.deepEqual(asked, []);
  const { moved, failed } = await storage.runBringBack([fine.id, gone.id], answers());
  assert.deepEqual([moved.length, failed], [2, []]);
  assert.equal((await world.serverSource('Scene', fine.id)).thumb, 'modules/maps/fine.webp');
  assert.equal((await world.serverSource('Scene', gone.id)).thumb ?? null, null);
});

test('a scene whose thumbnail cannot be read is stored all the same', async t => {
  const scene = await mapped('Old', 'maps/a.webp');
  await scene.update({ thumb: `worlds/test-world/assets/scenes/${scene.id}-thumb.webp` });
  serve(t, {});
  assert.equal((await storage.runStore([scene.id], answers())).moved.length, 1);
});
