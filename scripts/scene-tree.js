/**
 * Arranges scenes under their folders, for the Scene Storage window to list.
 */

/** @typedef {{id: string, name: string, color: string|null, order: number}} PathFolder   One step of a path. */

/**
 * The folders that a world scene is in, outermost first, in the order the sidebar has them.
 * @param {Folder|null} folder
 * @returns {PathFolder[]}
 */
export function pathOf(folder) {
  if (!folder) return [];
  const folders = [folder, ...folder.getParentFolders()].reverse();
  return folders.map((f, depth) => {
    const sorting = depth ? folders[depth - 1].sorting : game.scenes.sortingMode;
    return { id: f.id, name: f.name, color: f.color?.css ?? null, order: sorting === 'm' ? f.sort : 0 };
  });
}

/**
 * The folders that a stored scene will go back to. Those still in the world are shown as
 * they are now; the rest as they were when it was stored.
 * @param {{id: string, name: string}[]} noted
 * @returns {PathFolder[]}
 */
export function storedPath(noted = []) {
  let path = [];
  for (const { id, name } of noted) {
    const folder = game.folders.get(id);
    if (folder?.type === 'Scene') path = pathOf(folder);
    else path.push({ id, name, color: null, order: 0 });
  }
  return path;
}

/**
 * List folders and scenes in the order to show them: in each folder its subfolders first,
 * then its scenes. Folders without any scenes are left out.
 * @template {{id: string, path: PathFolder[]}} Row
 * @param {Row[]} rows          Scenes, already sorted.
 * @param {string} [lang]
 * @returns {{folder?: object, row?: Row, depth: number, parents: string[]}[]}
 */
export function arrange(rows, lang) {
  const root = { folders: new Map(), rows: [] };
  for (const row of rows) {
    let node = root;
    for (const step of row.path) {
      if (!node.folders.has(step.id)) node.folders.set(step.id, { ...step, folders: new Map(), rows: [] });
      node = node.folders.get(step.id);
    }
    node.rows.push(row);
  }

  const entries = [];
  const add = (node, depth, parents) => {
    const folders = [...node.folders.values()].sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name, lang));
    for (const folder of folders) {
      entries.push({ folder: { id: folder.id, name: folder.name, color: folder.color }, depth, parents });
      add(folder, depth + 1, [...parents, folder.id]);
    }
    for (const row of node.rows) entries.push({ row, depth, parents });
  };
  add(root, 0, []);
  return entries;
}
