import { MODULE_ID } from './constants.js';
import { exclusively, releasingPictures } from './scene-storage.js';
import * as dialogs from './storage-dialogs.js';

/**
 * Scene thumbnails: finding out which are missing, and making those again.
 *
 * Only scenes in the world get new ones. A stored scene is kept exactly as it was, and
 * Foundry makes it a new thumbnail when it comes back.
 */

const t = (key, data) => (data ? game.i18n.format(`CSV.${key}`, data) : game.i18n.localize(`CSV.${key}`));

/** How many to ask the server for at once, so that the rest of Foundry is not kept waiting. */
const AT_ONCE = 6;

/** Looks for thumbnails whose file is gone, a few at a time and each only once. */
export class PictureCheck {
  /** @param {(src: string) => void} onMissing   Called for each that turns out to be missing. */
  constructor(onMissing) {
    this.#onMissing = onMissing;
  }

  #onMissing;

  /** What is known of each: is it there? Null while that is being found out. */
  #known = new Map();

  #queue = [];

  #running = 0;

  /** Is this one known to be missing? */
  isMissing(src) {
    return !src || (this.#known.get(src) === false);
  }

  /** Look for these, unless that was done before. */
  look(pictures) {
    for (const src of pictures) {
      if (!src || this.#known.has(src)) continue;
      this.#known.set(src, null);
      this.#queue.push(src);
    }
    while (this.#running < AT_ONCE && this.#queue.length) this.#next();
  }

  #next() {
    const src = this.#queue.shift();
    const image = new Image();
    const done = found => {
      this.#running--;
      if (this.#known.has(src)) {
        if (found) this.#known.set(src, true);
        else this.report(src);
      }
      if (this.#queue.length) this.#next();
    };
    this.#running++;
    image.onload = () => done(true);
    image.onerror = () => done(false);
    image.src = src;
  }

  /** Note that one could not be shown. */
  report(src) {
    if (this.#known.get(src) === false) return;
    this.#known.set(src, false);
    this.#onMissing(src);
  }

  /** Forget what is known of one, because it may have been made again. */
  forget(src) {
    this.#known.delete(src);
  }

  /** Look no further. */
  stop() {
    for (const src of this.#queue.splice(0)) this.#known.delete(src);
  }
}

/** The images that a thumbnail of this scene would show: its map, or else its tiles. */
function shownIn(scene) {
  const level = scene.initialLevel;
  const maps = [level?.background?.src, level?.foreground?.src].filter(Boolean);
  return maps.length ? maps : scene.tiles.map(tile => tile.texture?.src).filter(Boolean);
}

/** Is there anything in this scene to make a picture of? */
export const canPicture = scene => shownIn(scene).length > 0;

/**
 * Make new thumbnails for scenes in the world. GMs only.
 * @param {string[]} ids
 * @returns {Promise<{made: string[], failed: string[]}|null>}   Names; null if nothing was started.
 */
export const makePictures = ids => exclusively(() => runMakePictures(ids, dialogs));

/** @internal */
export async function runMakePictures(ids, ask) {
  if (game.settings.get('core', 'noCanvas')) {
    ui.notifications.warn(t('Storage.NoCanvas'));
    return null;
  }
  const scenes = ids.map(id => game.scenes.get(id)).filter(Boolean);
  if (!scenes.length) return null;
  const made = [];
  const failed = [];
  const progress = await ask.showProgress({ title: t('Storage.PicturesTitle'), hint: t('Storage.PicturesHint'), total: scenes.length });
  try {
    for (const [index, scene] of scenes.entries()) {
      if (progress.cancelled) break;
      progress.update(index, scene.name);
      try {
        await makePicture(scene);
        made.push(scene.name);
      } catch (err) {
        console.error(`${MODULE_ID} | No picture of ${scene.name}:`, err);
        failed.push(scene.name);
      }
    }
  } finally {
    await progress.close();
  }
  if (made.length) ui.notifications.info(t('Storage.PicturesMade', { count: made.length }));
  if (failed.length) ui.notifications.warn(t('Storage.PicturesFailed', { names: dialogs.someNames(failed) }));
  return { made, failed };
}

const makePicture = scene => releasingPictures(scene._source, async () => {
  const { thumb } = await scene.createThumbnail();
  // Foundry draws an empty picture, without complaint, if the map itself is missing.
  if (!shownIn(scene).some(src => foundry.canvas.getTexture(src))) throw new Error('Its images could not be loaded.');
  if (!await scene.update({ thumb })) throw new Error('The new picture was not saved.');
});
