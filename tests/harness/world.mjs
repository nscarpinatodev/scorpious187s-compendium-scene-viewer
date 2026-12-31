/**
 * A throwaway Foundry world for tests: the real client documents, collections and
 * database backend, talking to the real server database in a worker thread.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker as Thread } from 'node:worker_threads';
import './stubs.mjs';
import { appUrl, MODULE_ROOT } from './paths.mjs';

export const MODULE_ID = 'scorpious187s-compendium-scene-viewer';
export const GM = 'gmUser0000000000';
export const PLAYER = 'playerUser000000';
const USERS = [
  { _id: GM, name: 'Test GM', role: 4 },
  { _id: PLAYER, name: 'Test Player', role: 1 },
];

export async function startWorld({ as = GM } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'csv-test-')).replaceAll('\\', '/');
  const thread = new Thread(new URL('./server.mjs', import.meta.url), { workerData: { root, users: USERS }, execArgv: [] });
  const waiting = new Map();
  const listeners = {};
  let serial = 0;
  await new Promise((resolve, reject) => {
    thread.once('error', reject);
    thread.on('message', message => {
      if (message.ready) return resolve();
      if (message.broadcast) {
        // A real server does not echo a change to the client that asked for it.
        if (message.from !== as) listeners[message.broadcast]?.(message.payload);
        return;
      }
      waiting.get(message.id)?.(message.result);
      waiting.delete(message.id);
    });
  });
  const send = (userId, event, ...args) => new Promise(resolve => {
    waiting.set(++serial, resolve);
    thread.postMessage({ id: serial, userId, event, args: JSON.parse(JSON.stringify(args)) });
  });

  /** Set to make requests fail, as a dropped connection would. */
  const net = { intercept: null, log: [] };
  const socket = {
    connected: true,
    on: (event, fn) => { listeners[event] = fn; },
    emit(event, ...args) {
      const ack = typeof args.at(-1) === 'function' ? args.pop() : () => {};
      (async () => {
        const request = args[0];
        net.log.push({ event, type: request?.type, action: request?.action, pack: request?.operation?.pack });
        const verdict = await net.intercept?.(event, request);
        if (verdict?.drop) return ack({ error: { message: 'Connection lost' } });
        const response = await send(as, event, ...args);
        if (verdict?.after) return ack({ error: { message: 'Connection lost' } });
        ack(verdict?.change ? verdict.change(response) : response);
      })();
    },
  };

  await import(appUrl('common/primitives/_module.mjs'));
  const client = await import(appUrl('client/_module.mjs'));
  const config = { ...await import(appUrl('client/config.mjs')) };
  globalThis.foundry = { ...client, CONFIG: config };
  globalThis.CONFIG = config;
  globalThis.CONST = client.CONST;
  globalThis.Hooks = client.helpers.Hooks;
  globalThis.getDocumentClass = client.utils.getDocumentClass;
  globalThis.fromUuid = client.utils.fromUuid;
  globalThis.fromUuidSync = client.utils.fromUuidSync;
  globalThis.logger = { ...console, debug() {}, info() {}, log() {} };
  globalThis.canvas = { ready: false, scene: null, app: { ticker: { addOnce() {}, add() {}, remove() {} } } };

  const lang = JSON.parse(fs.readFileSync(path.join(MODULE_ROOT, 'lang/en.json'), 'utf8'));
  const localize = (key, data) => String(lang[key] ?? key ?? '').replace(/\{(\w+)\}/g, (m, k) => (data && k in data ? data[k] : m));
  globalThis._loc = localize;

  const notices = [];
  const note = type => (message, options) => { notices.push({ type, message: String(message?.message ?? message) }); return { update() {}, remove() {} }; };
  globalThis.ui = {
    notifications: { info: note('info'), warn: note('warn'), error: note('error') },
    compendium: { render() { Hooks.callAll('renderCompendiumDirectory'); }, initialize() {} },
    nav: { render() {} }, scenes: { render() {} }, combat: { render() {}, initialize() {} }, players: { render() {}, refreshLatency() {} },
    controls: { render() {} }, sidebar: { render() {} },
  };

  const registered = new Map();
  const values = new Map([['core.compendiumConfiguration', {}], ['core.noCanvas', true], ['core.prototypeTokenOverrides', { base: {}, character: {} }], ['core.collectionSortingModes', {}], ['core.collectionSearchModes', {}]]);
  config.ActiveEffect.phases ??= {};
  const settings = {
    writes: [],
    register: (ns, key, data) => registered.set(`${ns}.${key}`, data),
    get(ns, key) {
      const id = `${ns}.${key}`;
      return foundry.utils.deepClone(values.has(id) ? values.get(id) : registered.get(id)?.default);
    },
    async set(ns, key, value) {
      const id = `${ns}.${key}`;
      values.set(id, foundry.utils.deepClone(value));
      settings.writes.push(id);
      if (key === 'compendiumConfiguration') {
        await send(as, 'test.config', value);
        client.documents.collections.CompendiumCollection._onConfigure(value);
      }
      registered.get(id)?.onChange?.(value);
      return value;
    },
    storage: new Map([['world', new Map()]]), settings: registered,
  };

  const system = {
    id: 'test-system', version: '1.0.0', grid: { distance: 5, units: 'ft', diagonals: 0, type: 1 },
    documentTypes: { Actor: { character: {} }, Item: { gear: {} } }, flags: {}, template: {},
  };
  const modules = new Map([MODULE_ID, 'monks-active-tiles'].map(id => [id, { id, active: true }]));
  modules.set('scorpious187s-lib', { id: 'scorpious187s-lib', active: true,
    api: { theming: { register() {}, ThemeManager: { applyToElement() {} } } } });
  const game = {
    data: { packs: [], users: USERS }, userId: as, settings, system, modules, socket, collections: new foundry.utils.Collection(),
    packs: new client.documents.collections.CompendiumPacks(),
    world: { id: 'test-world' }, release: { generation: 14, build: 371, version: '14.371' }, ready: true, permissions: {}, time: { worldTime: 0 },
    i18n: { localize, format: localize, lang: 'en', has: key => key in lang }, issues: { _countDocumentSubType() {}, _onDeleteInvalid() {} },
    model: { Actor: { character: {} }, Item: { gear: {} } }, compendiumArt: Object.assign(new Map(), { applyArt: (actor, source) => source ?? actor }), audio: {},
    tooltip: { deactivate() {}, dismissLockedTooltip() {} }, webrtc: { render() {} }, version: '14.371',
    documentIndex: { addDocument() {}, removeDocument() {}, replaceDocument() {} }, compendiumUUIDRedirects: new foundry.utils.StringTree(),
    get user() { return this.users?.get(as) ?? null; }, _documentsReady: false,
  };
  // Every document type a bare world knows, as Foundry's server works them out.
  for (const name of client.CONST.ALL_DOCUMENT_TYPES) {
    const core = config[name]?.documentClass?.metadata.coreTypes ?? [];
    game.model[name] = { ...Object.fromEntries(core.map(type => [type, {}])), ...game.model[name] };
  }
  game.documentTypes = Object.fromEntries(Object.entries(game.model).map(([name, types]) => [name, Object.keys(types)]));
  globalThis.game = game;
  for (const name of ['User', 'Folder', 'Actor', 'Item', 'Scene', 'Combat', 'JournalEntry', 'Macro', 'Playlist', 'RollTable', 'Cards', 'ChatMessage']) {
    const cls = config[name].documentClass;
    const { collection } = cls.metadata;
    game[collection] = new config[name].collection(name === 'User' ? USERS : []);
    game.collections.set(name, game[collection]);
  }
  game._documentsReady = true;
  game.users.get(GM).active = true;
  config.DatabaseBackend._activateSocketListeners(socket);

  return {
    root, net, notices, settings, lang,
    /** Act as another connected user. Their change is broadcast to this client. */
    async actAs(userId, type, action, operation) {
      return send(userId, 'modifyDocument', { type, action, operation });
    },
    serverIds: (type, pack) => send(as, 'test.count', type, pack),
    serverSource: (type, id, pack) => send(as, 'test.source', type, id, pack),
    serverDeletePack: name => send(as, 'manageCompendium', { action: 'delete', data: name }),
    serverErrors: () => send(as, 'test.errors'),
    async stop() {
      await send(as, 'test.close');
      await thread.terminate();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
