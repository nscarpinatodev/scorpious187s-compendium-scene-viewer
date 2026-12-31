/**
 * Foundry's own server database, in a worker thread, on a throwaway world.
 * Nothing here opens a real world: every path is under the folder it is given.
 */
import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { APP, appUrl } from './paths.mjs';

const { root, users } = workerData;
const worldPath = `${root}/Data/worlds/test-world`;
fs.mkdirSync(`${worldPath}/data`, { recursive: true });
fs.mkdirSync(`${worldPath}/packs`, { recursive: true });

const errors = [];
const noop = () => {};
global.logger = { info: noop, debug: noop, warn: noop, error: e => errors.push(String(e?.message ?? e)) };
global.vtt = 'FoundryVTT';
global.config = { options: {} };
global.options = {};
global.release = { generation: 14, build: 371, version: '14.371' };
global.paths = { root: APP, data: `${root}/Data`, user: root, logs: root, public: `${APP}/public` };

await import(appUrl('common/primitives/_module.mjs'));
global.foundry = { ...await import(appUrl('common/server.mjs')) };
global.CONST = foundry.CONST;

const system = {
  _getTemplateFields: () => [],
  id: 'test-system', version: '1.0.0', relationships: { requires: new Set() },
  grid: { distance: 5, units: 'ft', diagonals: 0, type: 1 },
  documentTypes: { Actor: { character: {} }, Item: { gear: {} } },
};
const world = {
  _getTemplateFields: () => [],
  id: 'test-world', path: worldPath, system, modules: new Map([['monks-active-tiles', { id: 'monks-active-tiles' }]]),
  relationships: { requires: new Set() },
};
const DocumentCache = (await import(appUrl('dist/components/document-cache.mjs'))).default;
global.game = {
  release: global.release,
  world, system, modules: world.modules, users: [], permissions: null, compendiumConfiguration: {},
  documentCache: new DocumentCache(), activity: { users: {}, worldTime: 0 }, active: true, ready: true,
  get packs() { return db.packs; },
  model: { Actor: { character: {} }, Item: { gear: {} } },
};
global.packages = { World: { get: () => world, getPackages: () => [] }, Module: { getPackages: () => [] }, System: { getPackages: () => [] }, warnings: null };
global.db = await import(appUrl('dist/database/database.mjs'));
global.getDocumentClass = db.getDocumentClass;
({ fromUuid: global.fromUuid } = await import(appUrl('dist/core/utils.mjs')));
for (const name of CONST.ALL_DOCUMENT_TYPES) {
  const core = CONFIG[name]?.documentClass?.metadata.coreTypes ?? [];
  game.model[name] = { ...Object.fromEntries(core.map(type => [type, {}])), ...game.model[name] };
}
for (const cls of db.documents) await cls.connect();
for (const cls of [db.User, db.Setting, ...db.documents]) if (!cls.ready) await cls.migrateDocuments();
for (const data of users) await db.User.create(data, { keepId: true });
game.users = await db.User.find();

const compendium = {
  async create(data) {
    data.name ||= data.label.slugify({ strict: true });
    const id = `world.${data.name}`;
    if (db.packs.has(id)) throw new Error(`The Compendium pack ${data.name} already exists in the World and cannot be created`);
    const cls = db.defineCompendium({ ...data, id, path: `packs/${data.name}`, packageType: 'world', packageName: world.id, absPath: `${worldPath}/packs/${data.name}` });
    await cls.connect();
    await cls.migrateDocuments();
    return { ownership: { PLAYER: 'OBSERVER', ASSISTANT: 'OWNER' }, ...data, id, packageType: 'world', packageName: world.id, system: system.id,
      index: await cls.getIndex(cls.metadata.compendiumIndexFields), folders: await cls.getFolders() };
  },
  async delete(name) {
    await db.packs.get(`world.${name}`).deleteCompendium();
    return name;
  },
};

function socketFor(user) {
  const handlers = {};
  const socket = {
    user, handlers,
    on: (event, fn) => { handlers[event] = fn; },
    to: () => ({ emit: (event, payload) => parentPort.postMessage({ broadcast: event, from: user.id, payload: plain(payload) }) }),
  };
  db.DatabaseBackend.socketListeners(socket);
  return socket;
}
/** What the wire would do to a payload, including to operators and errors. */
const plain = value => JSON.parse(JSON.stringify(value, (k, v) => (v instanceof Error ? { message: v.message, stack: v.stack } : v)));

const sockets = new Map(game.users.map(user => [user.id, socketFor(user)]));

parentPort.on('message', async ({ id, userId, event, args }) => {
  try {
    let result;
    if (event === 'manageCompendium') {
      const [{ action, data }] = args;
      result = { action, result: await compendium[action](data) };
    } else if (event === 'test.config') [game.compendiumConfiguration] = args;
    else if (event === 'test.errors') result = errors.splice(0);
    else if (event === 'test.count') {
      const [type, pack] = args;
      result = (await (pack ? db.packs.get(pack) : db[type]).find()).map(d => d.id);
    } else if (event === 'test.source') {
      const [type, docId, pack] = args;
      result = (await (pack ? db.packs.get(pack) : db[type]).get(docId))?.toObject() ?? null;
    } else if (event === 'test.close') {
      await db.disconnect();
      result = true;
    } else result = await new Promise(resolve => sockets.get(userId).handlers[event](...args, resolve));
    parentPort.postMessage({ id, result: result === undefined ? null : plain(result) });
  } catch (err) {
    parentPort.postMessage({ id, result: { error: { message: err.message, stack: err.stack } } });
  }
});
parentPort.postMessage({ ready: true });
