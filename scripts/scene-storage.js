import { MODULE_ID, SETTINGS, STORAGE } from './constants.js';
import { compareScenes } from './scene-compare.js';
import { findSceneLinks, brokenLinks } from './scene-links.js';
import { storedPath } from './scene-tree.js';
import * as dialogs from './storage-dialogs.js';

/**
 * Moves scenes between the world and a storage compendium.
 *
 * Every move works in the same order, one scene at a time: write the copy, read both
 * copies back from the server, compare them, and only then delete the one being moved
 * from. Whatever goes wrong, and whenever, at least one complete copy is left.
 */

/** Fields that a stored copy is meant to have different. */
const STORING_CHANGES = ['folder', 'ownership', 'active', 'thumb'];

/** Fields that are put back from the flag, and checked against that instead. */
const RESTORING_CHANGES = [...STORING_CHANGES, 'sort', 'navigation', 'navOrder'];

/** @typedef {{id: string, name: string, reason?: string}} Outcome */

/**
 * @typedef {object} MoveSummary
 * @property {Outcome[]} moved
 * @property {Outcome[]} skipped
 * @property {Outcome[]} failed
 * @property {Outcome[]} warnings   About scenes that did move.
 * @property {boolean} cancelled
 */

const t = (key, data) => (data ? game.i18n.format(`CSV.${key}`, data) : game.i18n.localize(`CSV.${key}`));

const sceneClass = () => CONFIG.Scene.documentClass;

let busy = false;

/** Is a move under way on this client? */
export const isMoving = () => busy;

/**
 * Run one job at a time, for GMs only.
 * @internal
 * @returns {Promise<*>}  What the job returns, or null if it may not run.
 */
export async function exclusively(job) {
  if (!game.user.isGM) {
    ui.notifications.warn(t('Storage.GMOnly'));
    return null;
  }
  if (busy) {
    ui.notifications.warn(t('Storage.Busy'));
    return null;
  }
  busy = true;
  try {
    return await job();
  } catch (err) {
    console.error(`${MODULE_ID} |`, err);
    ui.notifications.error(t('Storage.Error', { error: err.message }));
    return null;
  } finally {
    busy = false;
    Hooks.callAll('csvStorageChanged');
  }
}

/* -------------------------------------------- */
/*  The storage compendium                      */
/* -------------------------------------------- */

/** The storage compendium, or null if there is none or it has gone missing. */
export function getStoragePack() {
  const id = game.settings.get(MODULE_ID, SETTINGS.STORAGE_PACK);
  const pack = id ? game.packs.get(id) : null;
  return pack?.documentName === 'Scene' ? pack : null;
}

/** Is this document one of the scenes in the storage compendium? */
export function isStored(scene) {
  const pack = getStoragePack();
  return !!pack && (scene?.pack === pack.collection);
}

/**
 * Get the storage compendium ready to be written to, asking about anything unusual.
 * @param {object} ask                The questions to ask.
 * @param {object} [options]
 * @param {boolean} [options.create]  Offer to create it if there is none?
 * @returns {Promise<CompendiumCollection|null>}  Null if the user would rather not.
 */
async function preparePack(ask, { create = true } = {}) {
  let pack = getStoragePack();
  if (!pack) {
    const lost = !!game.settings.get(MODULE_ID, SETTINGS.STORAGE_PACK);
    if (!create) {
      ui.notifications.warn(t(lost ? 'Storage.PackMissing' : 'Storage.Nothing'));
      return null;
    }
    // One that we have lost track of, for instance because the setting was reset.
    const found = game.packs.get(`world.${STORAGE.NAME}`);
    if (found && (found.documentName !== 'Scene')) throw new Error(t('Storage.NameTaken', { name: STORAGE.LABEL }));
    if (found) {
      if (!await ask.adoptPack({ pack: found })) return null;
      pack = found;
    } else {
      if (!await ask.createPack({ lost })) return null;
      pack = await foundry.documents.collections.CompendiumCollection.createCompendium({
        type: 'Scene', label: STORAGE.LABEL, name: STORAGE.NAME,
      });
    }
    await game.settings.set(MODULE_ID, SETTINGS.STORAGE_PACK, pack.collection);
  }
  if (!pack.testUserPermission(game.user, 'OWNER')) {
    ui.notifications.warn(t('Storage.NoAccess'));
    return null;
  }
  if (pack.locked) {
    if (!await ask.unlockPack({ pack })) return null;
    await pack.configure({ locked: false });
  }
  return pack;
}

/**
 * What the server has in storage, by scene id: names and our notes, not whole scenes.
 * Foundry's own index can be out of date if an answer from the server was ever lost.
 * @returns {Promise<Map<string, object>>}
 */
async function readIndex(pack) {
  const operation = {
    query: {}, index: true, pack: pack.collection, indexFields: ['_id', 'name', 'thumb', `flags.${MODULE_ID}.${STORAGE.FLAG}`],
  };
  const { result } = await foundry.helpers.SocketInterface.dispatch('modifyDocument', { type: 'Scene', action: 'get', operation });
  return new Map(result.map(entry => [entry._id, entry]));
}

/**
 * What the window lists: every stored scene, without loading any of them.
 * @returns {Promise<{id: string, name: string, thumb: string|null, date: number|null, size: number|null, path: object[]}[]>}
 */
export async function listStored() {
  const pack = getStoragePack();
  if (!game.user.isGM || !pack) return [];
  return Array.from(await readIndex(pack), ([, entry]) => {
    const note = noteOf(entry);
    return {
      id: entry._id, name: entry.name, thumb: entry.thumb || null, date: note.date ?? null, size: note.size ?? null,
      path: storedPath(note.path),
    };
  });
}

/** What was noted about a scene when it was stored. Empty if it got there another way. */
const noteOf = source => source?.flags?.[MODULE_ID]?.[STORAGE.FLAG] ?? {};

/* -------------------------------------------- */
/*  Reading and comparing                       */
/* -------------------------------------------- */

/**
 * Read a scene afresh from the server, past anything this client has cached.
 *
 * This is the server's own answer. Reading it as a document instead would have the client
 * quietly drop whatever it finds invalid, from both copies alike, and so hide a loss.
 * @param {string} id
 * @param {CompendiumCollection} [pack]   Leave out for the world's own.
 * @returns {Promise<object|null>}        Its source data.
 */
async function readScene(id, pack) {
  const operation = { query: { _id: id } };
  if (pack) operation.pack = pack.collection;
  const request = { type: 'Scene', action: 'get', operation };
  const { result } = await foundry.helpers.SocketInterface.dispatch('modifyDocument', request);
  return result?.find(source => source._id === id) ?? null;
}

/** A scene's data as this version of Foundry, the game system and the modules read it. */
const upToDate = source => sceneClass().fromSource(foundry.utils.deepClone(source)).toObject();

/** Every id in a scene's data, at any depth. */
function idsIn(value, ids = new Set()) {
  if (!value || (typeof value !== 'object')) return ids;
  if (value._id) ids.add(value._id);
  for (const inner of Object.values(value)) idsIn(inner, ids);
  return ids;
}

/** Take out the ids that are not among the given ones. */
function keepIds(value, ids) {
  if (!value || (typeof value !== 'object')) return value;
  if (value._id && !ids.has(value._id)) delete value._id;
  for (const inner of Object.values(value)) keepIds(inner, ids);
  return value;
}

/**
 * How a scene in the world differs from its stored copy. Data saved by an older version
 * of the game system is brought up to date when it is saved again, which is not a
 * difference: both would then read the same. Except for ids that old data did not have,
 * such as those of an effect's changes: these are made up at random on every reading. An
 * id that was stored has to be there.
 */
function worldDifferences(stored, world, ignore) {
  const options = { ignore, moduleId: MODULE_ID };
  const differences = compareScenes(stored, world, options);
  if (!differences.length) return differences;
  try {
    const ids = idsIn(stored);
    return compareScenes(keepIds(upToDate(stored), ids), keepIds(upToDate(world), ids), options);
  } catch (err) {
    console.error(`${MODULE_ID} |`, err);
    return differences;
  }
}

/** Say in words how two copies differ. */
function describeDifference([first, ...rest]) {
  const what = first.type
    ? t('Storage.DifferentCount', {
      found: first.found, expected: first.expected,
      type: (game.i18n.has?.(`CSV.Layers.${first.type}`) ? t(`Layers.${first.type}`) : first.type).toLocaleLowerCase(game.i18n.lang),
    })
    : t('Storage.DifferentField', { field: first.path });
  return rest.length ? t('Storage.DifferentMore', { what, count: rest.length }) : what;
}

/** Approximate size of a scene's data, in characters, which is close enough to bytes. */
export const sizeOf = source => JSON.stringify(source).length;

/* -------------------------------------------- */
/*  What may be stored                          */
/* -------------------------------------------- */

/**
 * Why a scene cannot be stored just now, if it cannot.
 * @param {Scene} scene
 * @returns {{code: 'active'|'viewed'|'combat'|'files', reason: string}|null}
 */
export function whyNotStore(scene) {
  if (scene.active) return { code: 'active', reason: t('Storage.IsActive') };
  const viewers = game.users.filter(user => user.active && (user.viewedScene === scene.id));
  if (viewers.length || (canvas.ready && (canvas.scene?.id === scene.id))) {
    const names = (viewers.length ? viewers : [game.user]).map(user => user.name);
    return { code: 'viewed', reason: t('Storage.IsViewed', { names: listOf(names) }) };
  }
  // Deleting a scene deletes its combats with it.
  const linked = game.combats.some(combat => (combat._source.scene === scene.id)
    || combat._source.combatants.some(combatant => combatant.sceneId === scene.id));
  if (linked) return { code: 'combat', reason: t('Storage.InCombat') };
  return null;
}

/**
 * Deleting a scene also deletes the files Foundry once extracted from it, which are
 * named after it. Only thumbnails ought to be among them, and those can be made again.
 */
function wouldLoseFiles(source) {
  const { thumb, ...rest } = source;
  return isNamedAfter(source, JSON.stringify(rest));
}

const isNamedAfter = (source, text) => !!text?.includes(`assets/scenes/${source._id}`);

/** Is there a file at this address, as far as can be told without waiting for long? */
const canLoad = src => foundry.utils.fetchWithTimeout(src, { method: 'HEAD' }, { timeoutMs: 5000 }).then(() => true, () => false);

/**
 * A scene's thumbnail, as it can be kept once this copy of the scene is deleted: if its
 * file would be deleted too, the picture itself, for Foundry to make another file of.
 */
async function lastingPicture(source) {
  const { thumb } = source;
  if (!isNamedAfter(source, thumb)) return thumb;
  try {
    const response = await foundry.utils.fetchWithTimeout(thumb);
    const type = response.headers.get('content-type') ?? '';
    if (!type.startsWith('image/')) return thumb;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return `data:${type};base64,${btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))}`;
  } catch (err) {
    console.warn(`${MODULE_ID} | The thumbnail of ${source.name} is not kept:`, err);
    return thumb;
  }
}

const listOf = names => new Intl.ListFormat(game.i18n.lang, { type: 'conjunction' }).format(names);

/* -------------------------------------------- */
/*  Storing                                     */
/* -------------------------------------------- */

/** A scene's data as it will be stored, with a note of where it goes back to. */
function toStored(scene, original) {
  const data = foundry.utils.deepClone(original);
  const folders = scene.folder ? [scene.folder, ...scene.folder.getParentFolders()].reverse() : [];
  const note = {
    date: Date.now(),
    size: sizeOf(original),
    folder: scene.folder?.id ?? null,
    path: folders.map(folder => ({ id: folder.id, name: folder.name })),
    sort: data.sort,
    navigation: data.navigation,
    navOrder: data.navOrder,
  };
  data.folder = null;
  data.active = false;
  data.ownership = ownedByMe();
  data.flags = { ...data.flags, [MODULE_ID]: { ...data.flags?.[MODULE_ID], [STORAGE.FLAG]: note } };
  return data;
}

const ownedByMe = () => ({
  default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE, [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER,
});

/** The pictures that Foundry loads to make a thumbnail of a scene, or to show it. */
const picturesOf = source => new Set([
  ...(source?.levels ?? []).flatMap(level => [level.background?.src, level.foreground?.src, level.fog?.src]),
  ...[...(source?.tiles ?? []), ...(source?.tokens ?? [])].map(placed => placed.texture?.src),
].filter(Boolean));

/**
 * Do something that has Foundry make a scene's thumbnail, then let go of the pictures that
 * were loaded for it. Foundry holds on to them until another scene is viewed, at full size,
 * so moving a few hundred scenes filled the graphics card and crashed the page.
 * @internal
 */
export async function releasingPictures(source, job) {
  const loaded = [...picturesOf(source)].filter(src => !PIXI.Assets.cache.has(src));
  try {
    return await job();
  } finally {
    await release(loaded);
  }
}

/** Unload pictures, except those on screen. Never throws: the move itself went well. */
async function release(pictures) {
  try {
    // Someone may have gone to a scene that shows the same pictures in the meantime.
    if (canvas.loading) return;
    const shown = picturesOf(canvas.scene?._source);
    for (const src of pictures) {
      if (PIXI.Assets.cache.has(src) && !shown.has(src)) await PIXI.Assets.unload(src);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | Some pictures stay loaded:`, err);
  }
}

/**
 * Save a scene in storage exactly as given. Foundry would first bring the data up to
 * date and drop what no active module or system lays claim to, and modules would add
 * notes of their own. Then the copy could not be told from a damaged one, and data of a
 * module that happens to be off would be lost.
 */
async function createExactly(source, pack) {
  const Exact = class extends sceneClass() {
    /** What is sent to the server. @override */
    toJSON() {
      return source;
    }
  };
  await releasingPictures(source, () => Exact.database.create(Exact, {
    data: [foundry.utils.deepClone(source)], pack: pack.collection, keepId: true, noHook: true,
  }));
}

/** A move that did not happen, for a reason worth telling the user. */
class NotMoved extends Error {
  constructor(message, { skipped = false } = {}) {
    super(message);
    this.skipped = skipped;
  }
}

/**
 * Delete a scene, going by what the server then has rather than by what it answered: a
 * module may have prevented the deletion, or the answer may have been lost.
 * @returns {Promise<boolean>}   Is it certain to be gone?
 */
async function remove(id, pack) {
  try {
    await sceneClass().deleteDocuments([id], pack ? { pack: pack.collection } : {});
    return !await readScene(id, pack);
  } catch (err) {
    console.error(`${MODULE_ID} |`, err);
    return readScene(id, pack).then(source => !source, () => false);
  }
}

async function removeStored(pack, id) {
  if (!await remove(id, pack)) throw new NotMoved(t('Storage.StoredNotRemoved'));
}

/**
 * Move one scene from the world into storage.
 * @param {string} id
 * @param {CompendiumCollection} pack
 * @param {boolean} replace   Has it been agreed that a stored copy may be replaced?
 */
async function storeScene(id, pack, replace) {
  const scene = game.scenes.get(id);
  if (!scene) throw new NotMoved(t('Storage.NotInWorld'), { skipped: true });
  const refuse = () => {
    const refusal = whyNotStore(scene);
    if (refusal) throw new NotMoved(refusal.reason, { skipped: true });
  };
  refuse();
  if (wouldLoseFiles(scene._source)) throw new NotMoved(t('Storage.HasFiles'), { skipped: true });

  const source = await readScene(id);
  if (!source) throw new NotMoved(t('Storage.OriginalGone'));
  const data = toStored(scene, source);
  data.thumb = await lastingPicture(source);
  if (await readScene(id, pack)) {
    if (!replace) throw new NotMoved(t('Storage.AlreadyStored'), { skipped: true });
    await removeStored(pack, id);
  }
  await createExactly(data, pack);

  const [original, copy] = await Promise.all([readScene(id), readScene(id, pack)]);
  if (!original) throw new NotMoved(t('Storage.OriginalGone'));
  // Without this very note it is not our copy, but an older one that was not replaced.
  if (noteOf(copy).date !== noteOf(data).date) throw new NotMoved(t('Storage.NoCopy'));
  const differences = compareScenes(original, copy, { ignore: STORING_CHANGES, moduleId: MODULE_ID });
  if (differences.length) {
    console.error(`${MODULE_ID} | The stored copy of ${scene.name} differs from the original:`, differences);
    await removeStored(pack, id).catch(err => console.error(`${MODULE_ID} |`, err));
    throw new NotMoved(t('Storage.StoredDiffers', { what: describeDifference(differences) }));
  }

  // Someone may have gone there in the meantime.
  try {
    refuse();
  } catch (err) {
    await removeStored(pack, id).catch(error => console.error(`${MODULE_ID} |`, error));
    throw err;
  }
  if (!await remove(id)) throw new NotMoved(t('Storage.OriginalNotRemoved'));
}

/**
 * Move scenes from the world into the storage compendium, after checking what links to
 * them and asking about anything in doubt. GMs only.
 * @param {string[]} ids
 * @returns {Promise<MoveSummary|null>}   Null if nothing was started.
 */
export const storeScenes = ids => exclusively(() => runStore(ids, dialogs));

/** @internal */
export async function runStore(ids, ask) {
  const pack = await preparePack(ask);
  if (!pack) return null;
  const index = await readIndex(pack);

  const summary = newSummary();
  const scenes = [];
  for (const id of new Set(ids)) {
    const scene = game.scenes.get(id);
    const refusal = scene ? whyNotStore(scene) : { reason: t('Storage.NotInWorld') };
    if (refusal) summary.skipped.push({ id, name: scene?.name ?? id, reason: refusal.reason });
    else scenes.push(scene);
  }

  if (scenes.length) {
    const links = await findSceneLinks();
    const chosen = await ask.confirmStore({
      scenes, skipped: summary.skipped,
      review: extra => {
        const all = new Set([...scenes.map(scene => scene.id), ...extra]);
        const broken = brokenLinks(links, all);
        const linked = new Set(broken.filter(link => link.kind === 'Teleporter').map(link => link.scene));
        const offers = [...linked].map(id => game.scenes.get(id)).filter(scene => scene && !whyNotStore(scene));
        return { count: all.size, links: broken, offers };
      },
    });
    if (!chosen) return null;
    for (const id of chosen) if (!scenes.some(scene => scene.id === id)) scenes.push(game.scenes.get(id));
  }

  // Settle every question before the first scene moves, so that a long job can be left.
  const replace = new Set();
  const jobs = [];
  for (const scene of scenes) {
    const stored = index.has(scene.id) ? await readScene(scene.id, pack) : null;
    if (stored) {
      const world = await readScene(scene.id);
      const same = !worldDifferences(stored, world, STORING_CHANGES).length;
      if (!same && !await ask.replaceStored({ world, stored, storedDate: storedDate(stored) })) {
        summary.skipped.push({ id: scene.id, name: scene.name, reason: t('Storage.AlreadyStored') });
        continue;
      }
      replace.add(scene.id);
    }
    jobs.push({ id: scene.id, name: scene.name });
  }

  await runJobs(jobs, summary, ask, { storing: true, move: job => storeScene(job.id, pack, replace.has(job.id)) });
  return summary;
}

const storedDate = stored => noteOf(stored).date ?? stored._stats?.modifiedTime ?? null;

/* -------------------------------------------- */
/*  Bringing back                               */
/* -------------------------------------------- */

/**
 * Find the folder a scene came from, or build its path again.
 * @param {object} note   What was noted when it was stored.
 * @returns {Promise<string|null>}
 */
async function restoreFolder(note) {
  let parent = null;
  for (const { id, name } of note.path ?? []) {
    const byId = game.folders.get(id);
    const match = (byId?.type === 'Scene') ? byId
      : game.folders.find(f => (f.type === 'Scene') && (f.name === name) && ((f.folder?.id ?? null) === parent));
    if (match) {
      parent = match.id;
      continue;
    }
    // The same id again, so that whatever else came from this folder finds it too.
    const data = { _id: id, name, type: 'Scene', folder: parent };
    const made = await CONFIG.Folder.documentClass.create(data, { keepId: !byId, renderSheet: false });
    parent = made?.id ?? parent;
  }
  return parent;
}

/** The names of tokens whose actor is no longer in the world. */
function orphanedTokens(source) {
  const names = source.tokens.filter(token => token.actorId && !game.actors.has(token.actorId)).map(token => token.name);
  return [...new Set(names)];
}

/**
 * Move one scene from storage back into the world.
 * @param {string} id
 * @param {CompendiumCollection} pack
 * @param {'replace'|'copy'|'same'|null} how   What to do about a world scene with this id.
 * @returns {Promise<string|null>}             Something to warn about, if anything.
 */
async function bringBackScene(id, pack, how) {
  const stored = await readScene(id, pack);
  if (!stored) throw new NotMoved(t('Storage.NotStored'), { skipped: true });
  const cls = sceneClass();
  const existing = game.scenes.get(id);

  // Already back, and as it should be: all that is left is to clear the stored copy.
  if (how === 'same') {
    const world = await readScene(id);
    if (world && !worldDifferences(stored, world, RESTORING_CHANGES).length) {
      await removeStored(pack, id);
      return null;
    }
    throw new NotMoved(t('Storage.WorldChanged'), { skipped: true });
  }
  if (existing && !how) throw new NotMoved(t('Storage.AlreadyInWorld'), { skipped: true });
  if (existing && (how === 'replace')) {
    const refusal = whyNotStore(existing);
    if (refusal) throw new NotMoved(refusal.reason, { skipped: true });
  }

  const note = noteOf(stored);
  const { thumb, ...data } = foundry.utils.deepClone(stored);
  const placement = {
    folder: await restoreFolder(note),
    sort: note.sort ?? stored.sort,
    navigation: note.navigation ?? stored.navigation,
    navOrder: note.navOrder ?? stored.navOrder,
    active: false,
  };
  Object.assign(data, placement, { ownership: ownedByMe() });
  if (data.flags?.[MODULE_ID]) {
    delete data.flags[MODULE_ID][STORAGE.FLAG];
    if (foundry.utils.isEmpty(data.flags[MODULE_ID])) delete data.flags[MODULE_ID];
  }

  // Without a thumbnail, Foundry makes a new one if it can. Modules are told of the scene
  // once it is there, but may not change it on its way in.
  const picture = await lastingPicture({ ...stored, thumb });
  if (picture && (picture.startsWith('data:') || await canLoad(picture))) data.thumb = picture;
  let scene;
  const replacing = existing && (how === 'replace');
  if (replacing) {
    const { replaced } = await cls.createOrReplaceDocuments([{ ...data, thumb: existing._source.thumb }], { noHook: true });
    [scene] = replaced;
  } else {
    const asCopy = existing && (how === 'copy');
    if (asCopy) delete data._id;
    scene = await releasingPictures(data, () => cls.create(data, { keepId: !asCopy, renderSheet: false, noHook: true }));
  }
  if (!scene) throw new NotMoved(t('Storage.NoWorldCopy'));

  const world = await readScene(scene.id);
  const differences = world
    ? worldDifferences(stored, world, [...RESTORING_CHANGES, '_id'])
    : [{ path: '_id' }];
  for (const [key, value] of Object.entries(placement)) if (world && ((world[key] ?? null) !== (value ?? null))) differences.push({ path: key });
  if (differences.length) {
    console.error(`${MODULE_ID} | ${stored.name} in the world differs from the stored copy:`, differences);
    if (!replacing && world) await scene.delete().catch(err => console.error(`${MODULE_ID} |`, err));
    throw new NotMoved(t('Storage.WorldDiffers', { what: describeDifference(differences) }));
  }

  await removeStored(pack, id);
  const orphans = orphanedTokens(stored);
  return orphans.length ? t('Storage.MissingActors', { names: listOf(orphans) }) : null;
}

/**
 * Move scenes from the storage compendium back into the world, as they were. GMs only.
 * @param {string[]} ids
 * @returns {Promise<MoveSummary|null>}   Null if nothing was started.
 */
export const bringBackScenes = ids => exclusively(() => runBringBack(ids, dialogs));

/** @internal */
export async function runBringBack(ids, ask) {
  const pack = await preparePack(ask, { create: false });
  if (!pack) return null;

  const index = await readIndex(pack);
  const summary = newSummary();
  const jobs = [];
  const wanted = new Set(ids);
  for (const id of wanted) {
    const name = index.get(id)?.name ?? id;
    const existing = game.scenes.get(id);
    let how = null;
    if (existing && index.has(id)) {
      const [world, stored] = await Promise.all([readScene(id), readScene(id, pack)]);
      if (world && stored) {
        const same = !worldDifferences(stored, world, RESTORING_CHANGES).length;
        const refusal = whyNotStore(existing);
        how = same ? 'same' : await ask.replaceWorld({
          world, stored, storedDate: storedDate(stored), refusal: refusal?.reason ?? null, several: wanted.size > 1,
        });
        if (!how) {
          if (wanted.size === 1) return null;
          summary.skipped.push({ id, name, reason: t('Storage.AlreadyInWorld') });
          continue;
        }
      }
    }
    jobs.push({ id, name, how });
  }

  await runJobs(jobs, summary, ask, { storing: false, move: job => bringBackScene(job.id, pack, job.how) });
  return summary;
}

/* -------------------------------------------- */
/*  Running a job                               */
/* -------------------------------------------- */

const newSummary = () => ({ moved: [], skipped: [], failed: [], warnings: [], cancelled: false });

/** Move scenes one after another, stopping between two of them if asked to. */
async function runJobs(jobs, summary, ask, { storing, move }) {
  const progress = jobs.length ? await ask.showProgress({ storing, total: jobs.length }) : null;
  try {
    for (const [i, job] of jobs.entries()) {
      if (progress.cancelled || !game.socket.connected) {
        summary.cancelled = progress.cancelled;
        const reason = t(progress.cancelled ? 'Storage.Cancelled' : 'Storage.Disconnected');
        summary.skipped.push(...jobs.slice(i).map(({ id, name }) => ({ id, name, reason })));
        break;
      }
      progress.update(i, job.name);
      const { id, name } = job;
      try {
        const warning = await move(job);
        summary.moved.push({ id, name });
        if (warning) summary.warnings.push({ id, name, reason: warning });
      } catch (err) {
        if (!(err instanceof NotMoved)) console.error(`${MODULE_ID} | Moving ${name} failed:`, err);
        summary[err.skipped ? 'skipped' : 'failed'].push({ id, name, reason: err.message });
      }
    }
  } finally {
    await progress?.close();
  }
  await ask.showSummary({ storing, summary });
}

/* -------------------------------------------- */
/*  Unfinished moves                            */
/* -------------------------------------------- */

/**
 * Find scenes that are both in the world and in storage, because a move was cut short.
 * Loads only those scenes.
 * @returns {Promise<{id: string, name: string, same: boolean, storing: boolean}[]>}
 */
export async function findUnfinished() {
  const pack = getStoragePack();
  if (!game.user.isGM || !pack || busy) return [];
  const index = await readIndex(pack);
  const unfinished = [];
  for (const id of index.keys()) {
    if (!game.scenes.has(id)) continue;
    const [world, stored] = await Promise.all([readScene(id), readScene(id, pack)]);
    if (!world || !stored) continue;
    unfinished.push({
      id, name: world.name,
      same: !worldDifferences(stored, world, RESTORING_CHANGES).length,
      // Whichever copy was written last is where the scene was going.
      storing: (stored._stats.modifiedTime ?? 0) >= (world._stats.modifiedTime ?? 0),
    });
  }
  return unfinished;
}

/**
 * Finish a move that was cut short, asking which version to keep if they differ.
 * @param {{id: string, same: boolean, storing: boolean}} move   From findUnfinished.
 */
export const finishMove = move => exclusively(() => runFinish(move, dialogs));

/** @internal */
export async function runFinish({ id, same, storing }, ask) {
  if (same) return storing ? runStore([id], { ...ask, confirmStore: ({ scenes }) => scenes.map(s => s.id) }) : runBringBack([id], ask);

  const pack = await preparePack(ask, { create: false });
  if (!pack) return null;
  const [world, stored] = await Promise.all([readScene(id), readScene(id, pack)]);
  if (!world || !stored) return null;
  const refusal = whyNotStore(game.scenes.get(id));
  const keep = await ask.chooseVersion({ world, stored, storedDate: storedDate(stored), refusal: refusal?.reason ?? null });
  if (!keep) return null;
  const summary = newSummary();
  const move = keep === 'stored' ? () => bringBackScene(id, pack, 'replace') : () => removeStored(pack, id);
  await runJobs([{ id, name: world.name }], summary, ask, { storing: false, move });
  return summary;
}
