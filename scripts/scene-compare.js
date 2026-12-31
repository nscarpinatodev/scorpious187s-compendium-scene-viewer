/**
 * Compares two copies of a Scene's data, to prove that one is as good as the other.
 */

/** Bookkeeping the server rewrites on every document it saves. */
const SERVER_STATS = ['coreVersion', 'systemId', 'systemVersion', 'createdTime', 'modifiedTime', 'lastModifiedBy'];

const isObject = value => (typeof value === 'object') && (value !== null) && !Array.isArray(value);

/** The server writes `<br />` as `<br>` in any text it saves. */
const sameText = (a, b) => (typeof a === 'string') && (typeof b === 'string')
  && (a.replace(/\s*\/>/g, '>') === b.replace(/\s*\/>/g, '>'));

/** Is this the source of an embedded collection? */
const isCollection = value => Array.isArray(value) && (value.length > 0) && value.every(v => isObject(v) && v._id);

/**
 * List every way in which a copy differs from its original.
 * @param {object} original             Scene source data.
 * @param {object} copy                 Scene source data.
 * @param {object} [options]
 * @param {string[]} [options.ignore]   Top-level fields that are meant to change.
 * @param {string} [options.moduleId]   This module's id, whose own flags are ignored.
 * @returns {{path: string, type?: string, expected?: number, found?: number}[]}
 *   Empty if they match. Entries with a `type` are embedded collections whose number
 *   of documents differs.
 */
export function compareScenes(original, copy, { ignore = [], moduleId } = {}) {
  const differences = [];
  const skip = new Set(ignore);

  const compare = (a, b, path, depth) => {
    if (isCollection(a) || isCollection(b)) return compareCollections(a ?? [], b ?? [], path, depth);
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return void differences.push({ path });
      return a.forEach((value, i) => compare(value, b[i], `${path}.${i}`, depth + 1));
    }
    if (isObject(a) && isObject(b)) return compareObjects(a, b, path, depth);
    // Absent and undefined are the same thing once saved.
    if (Object.is(a, b) || ((a ?? null) === null && (b ?? null) === null) || sameText(a, b)) return;
    differences.push({ path });
  };

  const compareObjects = (a, b, path, depth) => {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if ((depth === 0) && skip.has(key)) continue;
      if ((depth === 1) && (path === 'flags') && (key === moduleId)) continue;
      if (path.endsWith('_stats') && SERVER_STATS.includes(key)) continue;
      // The server empties this for tokens that share their actor's data.
      if ((key === 'delta') && a.actorLink && b.actorLink) continue;
      compare(a[key], b[key], path ? `${path}.${key}` : key, depth + 1);
    }
  };

  const compareCollections = (a, b, path, depth) => {
    if (a.length !== b.length) {
      differences.push({ path, type: path.split('.').pop(), expected: a.length, found: b.length });
      return;
    }
    const byId = new Map(b.map(doc => [doc._id, doc]));
    for (const doc of a) {
      const other = byId.get(doc._id);
      if (!other) differences.push({ path: `${path}.${doc._id}` });
      else compareObjects(doc, other, `${path}.${doc._id}`, depth + 1);
    }
  };

  compareObjects(original, copy, '', 0);
  return differences;
}
