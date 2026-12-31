import { MODULE_ID } from './constants.js';

/**
 * Finds what in the world points at a scene, and so stops working while that scene is
 * in storage.
 *
 * Scenes are looked for by bare id rather than by UUID, because Foundry stores
 * teleporter destinations relative to the teleporter and modules store them in ways of
 * their own.
 */

const ID = /\b[A-Za-z0-9]{16}\b/g;

/**
 * Where a document came from is not a link to it, and neither are our own notes, nor
 * the D&D 5e system's note of which token an actor moved last.
 */
const IGNORED = new Set(['_stats', '_id', MODULE_ID, 'lastMovedToken']);

/** The kinds of link, in the order they are reported. */
const KINDS = ['Teleporter', 'Behavior', 'ActiveTile', 'Tile', 'Region', 'Scene', 'Journal', 'Macro', 'Actor', 'Item', 'Table'];

/** The ids out of `ids` that appear anywhere in some document data. */
function idsWithin(value, ids, found = new Set()) {
  if (typeof value === 'string') {
    if (value.length >= 16) for (const [id] of value.matchAll(ID)) if (ids.has(id)) found.add(id);
  } else if (Array.isArray(value)) {
    for (const entry of value) idsWithin(entry, ids, found);
  } else if (value && (typeof value === 'object')) {
    for (const [key, entry] of Object.entries(value)) {
      if (IGNORED.has(key)) continue;
      if (ids.has(key)) found.add(key);
      idsWithin(entry, ids, found);
    }
  }
  return found;
}

/** Cheap first pass, since nearly every document in a world links to no scene. */
function mentionsAny(source, ids) {
  for (const [id] of JSON.stringify(source).matchAll(ID)) if (ids.has(id)) return true;
  return false;
}

/**
 * @typedef {object} SceneLink
 * @property {string} target      The id of the scene pointed at.
 * @property {string} kind        One of KINDS.
 * @property {string} name        What holds the link.
 * @property {string} [detail]    The part of it that does, such as a journal page.
 * @property {string} [scene]     The id of the scene the link is in, if it is in one.
 */

function* sceneLinks(source, ids) {
  const base = { name: source.name, scene: source._id };
  const { regions = [], tiles = [], ...rest } = source;
  for (const { behaviors = [], ...region } of regions) {
    for (const behavior of behaviors) {
      const kind = behavior.type === 'teleportToken' ? 'Teleporter' : 'Behavior';
      for (const target of idsWithin(behavior, ids)) yield { ...base, kind, target, detail: region.name };
    }
    for (const target of idsWithin(region, ids)) yield { ...base, kind: 'Region', target, detail: region.name };
  }
  for (const tile of tiles) {
    const active = tile.flags?.['monks-active-tiles'];
    for (const target of idsWithin(tile, ids)) {
      yield { ...base, kind: active && idsWithin(active, ids).has(target) ? 'ActiveTile' : 'Tile', target };
    }
  }
  for (const target of idsWithin(rest, ids)) yield { ...base, kind: 'Scene', target };
}

function* journalLinks(source, ids) {
  const { pages = [], ...rest } = source;
  for (const page of pages) {
    for (const target of idsWithin(page, ids)) yield { kind: 'Journal', name: source.name, detail: page.name, target };
  }
  for (const target of idsWithin(rest, ids)) yield { kind: 'Journal', name: source.name, target };
}

const plainLinks = kind => function* (source, ids) {
  for (const target of idsWithin(source, ids)) yield { kind, name: source.name, target };
};

/** Let the browser draw between slices of a long search. */
const breathe = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * Find every link from anything in the world to any scene in it.
 * @returns {Promise<SceneLink[]>}
 */
export async function findSceneLinks() {
  const ids = new Set(game.scenes.keys());
  const links = [];
  const sources = [
    [game.scenes, sceneLinks],
    [game.journal, journalLinks],
    [game.macros, plainLinks('Macro')],
    [game.actors, plainLinks('Actor')],
    [game.items, plainLinks('Item')],
    [game.tables, plainLinks('Table')],
  ];

  let started = performance.now();
  for (const [collection, read] of sources) {
    for (const document of collection) {
      const source = document._source;
      if (mentionsAny(source, ids)) {
        for (const link of read(source, ids)) if (link.scene !== link.target) links.push(link);
      }
      if ((performance.now() - started) > 30) {
        await breathe();
        started = performance.now();
      }
    }
  }
  return links.sort((a, b) => (KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)) || a.name.localeCompare(b.name, game.i18n.lang));
}

/**
 * The links that break if these scenes, and only these, go into storage.
 * @param {SceneLink[]} links
 * @param {Set<string>} ids
 */
export function brokenLinks(links, ids) {
  const seen = new Set();
  return links.filter(link => {
    if (!ids.has(link.target) || ids.has(link.scene)) return false;
    // Several teleporters in one region, or several mentions on one page, read as one.
    const key = [link.kind, link.scene, link.name, link.detail, link.target].join('|');
    return !seen.has(key) && seen.add(key);
  });
}
