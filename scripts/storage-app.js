import { MODULE_ID, LIB_ID, SETTINGS } from './constants.js';
import { viewedScenes } from './last-viewed.js';
import { PictureCheck, canPicture, makePictures } from './scene-pictures.js';
import {
  bringBackScenes, findUnfinished, finishMove, getStoragePack, isMoving, listStored, sizeOf, storeScenes, whyNotStore,
} from './scene-storage.js';
import { arrange, pathOf } from './scene-tree.js';
import { countScenes, formatDate, formatSize } from './storage-dialogs.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Whatever changes what the window shows. */
const HOOKS = ['createScene', 'updateScene', 'createCombat', 'updateCombat', 'deleteCombat',
  'createToken', 'deleteToken', 'createNote', 'deleteNote',
  'createFolder', 'updateFolder', 'deleteFolder', 'renderSceneNavigation', 'renderCompendiumDirectory', 'csvStorageChanged'];

/** With more scenes than this, folders start closed. */
const MANY = 50;

/** The least width that a preview beside the window is any use at. */
const BESIDE = 480;

/**
 * Which folders are open, by tab: all or none, except for some. Kept until Foundry is
 * reloaded; null until first shown.
 */
const folding = { world: null, stored: null };

const t = (key, data) => (data ? game.i18n.format(`CSV.Storage.${key}`, data) : game.i18n.localize(`CSV.Storage.${key}`));

/** Lists the scenes in the world and in storage, to move them between the two. GMs only. */
export class SceneStorage extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @override */
  static DEFAULT_OPTIONS = {
    id: 'csv-storage',
    classes: ['scorpious187s', 'csv-storage'],
    window: { title: 'CSV.Storage.Title', icon: 'fa-solid fa-box-archive', resizable: true },
    position: { width: 850, height: 760 },
    actions: {
      showTab: SceneStorage.#onShowTab,
      sortBy: SceneStorage.#onSortBy,
      store: SceneStorage.#onStore,
      bringBack: SceneStorage.#onBringBack,
      finish: SceneStorage.#onFinish,
      fold: SceneStorage.#onFold,
      foldAll: SceneStorage.#onFoldAll,
      previewScene: SceneStorage.#onPreviewScene,
      makePictures: SceneStorage.#onMakePictures,
    },
  };

  /** @override */
  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/scene-storage.hbs`, scrollable: ['.csv-table-wrap'] },
  };

  /** Open the window, or bring it to the front. */
  static open() {
    if (!game.user.isGM) return null;
    const existing = foundry.applications.instances.get(SceneStorage.DEFAULT_OPTIONS.id);
    return (existing ?? new SceneStorage()).render({ force: true });
  }

  #tab = 'world';

  #filter = '';

  /** Are scenes listed under their folders? */
  #grouped = true;

  /** How each tab is sorted: within each folder, or all together. */
  #sort = {
    world: { grouped: { by: 'name', down: false }, flat: { by: 'size', down: true } },
    stored: { grouped: { by: 'name', down: false }, flat: { by: 'date', down: true } },
  };

  /** Ticked scenes, by tab. */
  #selected = { world: new Set(), stored: new Set() };

  /** The rows last drawn. */
  #rows = [];

  /** The folders and rows last drawn, in order. */
  #entries = [];

  /** The same while there is a filter, which opens every folder that it finds something in. */
  #filterFolding = { open: true, except: new Set() };

  /** Which thumbnails are missing. */
  #pictures = new PictureCheck(src => this.#onMissingPicture(src));

  /** The preview opened from here, whose place the next one takes. */
  #preview = null;

  /** The scene last asked for, so that quick clicks do not open every one on the way. */
  #wanted = null;

  /** Previews are opened one after another. */
  #opening = Promise.resolve();

  /** Sizes by scene, kept until the scene changes: measuring them all takes a moment. */
  #sizes = new WeakMap();

  /** Moves that were cut short. */
  #unfinished = [];

  #hooks = {};

  #timer = null;

  /** Redraw shortly from now, once for any number of changes. */
  #refresh() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      if (this.rendered && !isMoving()) this.render();
    }, 200);
  }

  /** @override */
  _canRender(options) {
    if (!game.user.isGM) return false;
    return super._canRender(options);
  }

  /* -------------------------------------------- */
  /*  Data                                        */
  /* -------------------------------------------- */

  #sizeOf(scene) {
    const time = scene._stats.modifiedTime;
    const known = this.#sizes.get(scene);
    if (known?.time === time) return known.size;
    const size = sizeOf(scene._source);
    this.#sizes.set(scene, { time, size });
    return size;
  }

  #worldRows() {
    const times = game.settings.get(MODULE_ID, SETTINGS.LAST_VIEWED) ?? {};
    const viewed = viewedScenes();
    return game.scenes.map(scene => {
      const refusal = whyNotStore(scene);
      const date = viewed.has(scene.id) ? Date.now() : (times[scene.id] ?? null);
      return {
        id: scene.id, name: scene.name, thumb: scene.thumb, path: pathOf(scene.folder), size: this.#sizeOf(scene), date,
        contents: describeContents(scene), canPicture: canPicture(scene),
        dateText: date ? formatDate(date) : game.i18n.localize('CSV.Storage.NotRecorded'),
        badge: refusal ? game.i18n.localize(`CSV.Storage.Badge.${refusal.code}`) : null, reason: refusal?.reason,
      };
    });
  }

  async #storedRows() {
    return (await listStored()).map(row => ({ ...row, dateText: formatDate(row.date) }));
  }

  /** @override */
  async _prepareContext(options) {
    // Only when opened or after a move: it reads any scene that is in both places.
    if (options.isFirstRender || options.checkUnfinished) this.#unfinished = await findUnfinished();
    const storedRows = await this.#storedRows();
    const storedIds = new Set(storedRows.map(row => row.id));
    this.#unfinished = this.#unfinished.filter(({ id }) => game.scenes.has(id) && storedIds.has(id));

    const stored = this.#tab === 'stored';
    const grouped = this.#grouped;
    const { lang } = game.i18n;
    const rows = stored ? storedRows : this.#worldRows();
    const { by, down } = this.#order;
    const byName = (a, b) => a.name.localeCompare(b.name, lang);
    const compare = by === 'name' ? byName : (a, b) => (a[by] ?? 0) - (b[by] ?? 0);
    rows.sort((a, b) => (compare(a, b) * (down ? -1 : 1)) || byName(a, b));

    // Forget ticks on scenes that have gone or can no longer be moved.
    const selected = this.#selected[this.#tab];
    const available = new Set(rows.filter(row => !row.badge).map(row => row.id));
    for (const id of selected) if (!available.has(id)) selected.delete(id);
    this.#rows = rows.map(row => {
      const place = row.path.map(folder => folder.name).join(' / ');
      return {
        ...row, place, sizeText: formatSize(row.size), lost: this.#pictures.isMissing(row.thumb),
        about: [grouped ? null : (place || t('NoFolder')), row.contents].filter(Boolean).join(' · '),
      };
    });
    this.#entries = grouped ? arrange(this.#rows, lang) : this.#rows.map(row => ({ row, depth: 0, parents: [] }));
    folding[this.#tab] ??= { open: rows.length <= MANY, except: new Set() };

    const columns = [['name', 'Name'], ['size', 'Size'], ['date', stored ? 'DateStored' : 'LastViewed']].map(([key, label]) => ({
      by: key, label: t(label),
      arrow: by === key ? (down ? 'fa-caret-down' : 'fa-caret-up') : null,
      sorted: by === key ? (down ? 'descending' : 'ascending') : 'none',
    }));
    const counts = { world: game.scenes.size, stored: storedRows.length };
    return {
      stored, grouped, columns, entries: this.#entries, filter: this.#filter,
      tabs: ['world', 'stored'].map(id => ({
        id, active: id === this.#tab, label: game.i18n.format(`CSV.Storage.Tab.${id}`, { count: counts[id] }),
      })),
      unfinished: this.#unfinished.map(({ id, name, same, storing }) => ({
        id,
        title: game.i18n.format('CSV.Storage.Unfinished', { name }),
        text: game.i18n.localize(same ? 'CSV.Storage.UnfinishedSame' : 'CSV.Storage.UnfinishedDiffers'),
        action: game.i18n.localize(same ? (storing ? 'CSV.Storage.FinishStoring' : 'CSV.Storage.FinishBringing') : 'CSV.Storage.Choose'),
      })),
    };
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    for (const name of HOOKS) this.#hooks[name] = Hooks.on(name, () => this.#refresh());
    this.#hooks.closeScenePreview = Hooks.on('closeScenePreview', app => {
      if (app !== this.#preview) return;
      this.#preview = null;
      this.#markPreviewed();
    });
    // There is nothing left to preview where a scene has moved from.
    this.#hooks.deleteScene = Hooks.on('deleteScene', scene => {
      if (scene.uuid === this.#preview?.scene.uuid) this.#preview.close();
      this.#refresh();
    });
  }

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    game.modules.get(LIB_ID)?.api?.theming?.ThemeManager?.applyToElement(this.element, MODULE_ID);
    this.#showRows();
    if (this.#tab === 'world') this.#pictures.look(this.#rows.filter(row => row.canPicture).map(row => row.thumb));
  }

  /** @inheritDoc */
  _attachPartListeners(partId, element, options) {
    super._attachPartListeners(partId, element, options);
    element.querySelector('.csv-filter').addEventListener('input', event => {
      this.#filter = event.currentTarget.value;
      this.#filterFolding = { open: true, except: new Set() };
      this.#showRows();
    });
    element.querySelector('input[name="grouped"]').addEventListener('change', event => {
      this.#grouped = event.currentTarget.checked;
      this.render();
    });
    const table = element.querySelector('table');
    table.addEventListener('change', event => this.#onTick(event.target));
    // Image errors do not bubble.
    table.addEventListener('error', event => {
      if (event.target.matches?.('.csv-thumb img')) this.#pictures.report(event.target.getAttribute('src'));
    }, true);
  }

  /** @inheritDoc */
  _onClose(options) {
    for (const [name, id] of Object.entries(this.#hooks)) Hooks.off(name, id);
    this.#hooks = {};
    clearTimeout(this.#timer);
    this.#pictures.stop();
    this.#wanted = null;
    this.#preview?.updateBrowsing({ stop: true });
    this.#preview = null;
    super._onClose(options);
  }

  /** The rows that the filter lets through. */
  get #shown() {
    const words = this.#filter.trim().toLocaleLowerCase(game.i18n.lang);
    if (!words) return this.#rows;
    return this.#rows.filter(row => `${row.name} ${row.place}`.toLocaleLowerCase(game.i18n.lang).includes(words));
  }

  /** How the list is sorted now. */
  get #order() {
    return this.#sort[this.#tab][this.#grouped ? 'grouped' : 'flat'];
  }

  get #folding() {
    return this.#filter.trim() ? this.#filterFolding : folding[this.#tab];
  }

  #isOpen(id) {
    const { open, except } = this.#folding;
    return except.has(id) ? !open : open;
  }

  /** The scenes that can be seen: let through by the filter, with every folder around them open. */
  get #visible() {
    const shown = new Set(this.#shown);
    return this.#entries.filter(({ row, parents }) => row && shown.has(row) && parents.every(id => this.#isOpen(id))).map(({ row }) => row);
  }

  /** The scenes in each folder and its subfolders that the filter lets through, by folder id. */
  #inFolders() {
    const shown = new Set(this.#shown);
    const found = new Map();
    for (const { row, parents } of this.#entries) {
      if (!row || !shown.has(row)) continue;
      for (const id of parents) {
        if (!found.has(id)) found.set(id, []);
        found.get(id).push(row);
      }
    }
    return found;
  }

  /** Hide rows in place, so that typing in the filter never redraws the box typed in. */
  #showRows() {
    const shown = this.#shown;
    const visible = new Set(this.#visible.map(row => row.id));
    const inFolders = this.#inFolders();
    const parents = new Map(this.#entries.flatMap(entry => (entry.folder ? [[entry.folder.id, entry.parents]] : [])));
    for (const tr of this.element.querySelectorAll('tbody tr')) {
      const { sceneId, folderId } = tr.dataset;
      if (sceneId) {
        tr.hidden = !visible.has(sceneId);
        continue;
      }
      const open = this.#isOpen(folderId);
      const rows = inFolders.get(folderId);
      tr.hidden = !rows || !parents.get(folderId).every(id => this.#isOpen(id));
      tr.classList.toggle('csv-closed', !open);
      tr.querySelector('[data-action="fold"]').ariaExpanded = String(open);
      tr.querySelector('.csv-col-size').textContent = formatSize(this.#sum(rows ?? []));
    }
    this.element.querySelector('.csv-empty').hidden = shown.length > 0;
    const total = countScenes(this.#rows.length);
    this.element.querySelector('.csv-count').textContent = this.#filter.trim()
      ? t('Filtered', { shown: shown.length, scenes: total })
      : t('Total', { scenes: total, size: formatSize(this.#sum(this.#rows)) });
    const foldAll = this.element.querySelector('[data-action="foldAll"]');
    if (foldAll) {
      foldAll.textContent = t(this.#anyClosed ? 'ExpandAll' : 'CollapseAll');
      foldAll.disabled = !inFolders.size;
    }
    this.#showSelection();
    this.#showLost();
    this.#markPreviewed();
  }

  get #anyClosed() {
    return [...this.#inFolders().keys()].some(id => !this.#isOpen(id));
  }

  #sum(rows) {
    return rows.reduce((total, row) => total + (row.size ?? 0), 0);
  }

  /** Show what is ticked, on every row, folder and button. */
  #showSelection() {
    const selected = this.#selected[this.#tab];
    const rows = this.#rows.filter(row => selected.has(row.id));
    this.element.querySelector('.csv-selection').textContent = rows.length
      ? t('Selected', { scenes: countScenes(rows.length), size: formatSize(this.#sum(rows)) })
      : t('NoneSelected');
    for (const button of this.element.querySelectorAll('.csv-storage-footer button')) button.disabled = !rows.length;

    // Have one box stand for several scenes.
    const sumUp = (box, scenes) => {
      const free = scenes.filter(row => !row.badge);
      const ticked = free.filter(row => selected.has(row.id)).length;
      box.checked = (free.length > 0) && (ticked === free.length);
      box.indeterminate = (ticked > 0) && (ticked < free.length);
      box.disabled = !free.length;
      return ticked;
    };
    sumUp(this.element.querySelector('.csv-all'), this.#shown);
    const inFolders = this.#inFolders();
    for (const tr of this.element.querySelectorAll('tbody tr')) {
      const { sceneId, folderId } = tr.dataset;
      const box = tr.querySelector('input');
      if (sceneId) {
        box.checked = selected.has(sceneId);
        tr.classList.toggle('csv-selected', box.checked);
      } else {
        const scenes = inFolders.get(folderId) ?? [];
        const ticked = sumUp(box, scenes);
        tr.querySelector('.csv-folder-count').textContent = t(ticked ? 'FolderSelected' : 'FolderCount', { count: scenes.length, selected: ticked });
      }
    }
  }

  #onTick(input) {
    const selected = this.#selected[this.#tab];
    const { sceneId, folderId } = input.closest('tr').dataset;
    const rows = sceneId ? this.#rows.filter(row => row.id === sceneId)
      : folderId ? (this.#inFolders().get(folderId) ?? []) : this.#shown;
    for (const row of rows) {
      if (row.badge) continue;
      if (input.checked) selected.add(row.id);
      else selected.delete(row.id);
    }
    this.#showSelection();
  }

  /* -------------------------------------------- */
  /*  Pictures                                    */
  /* -------------------------------------------- */

  /** Scenes in the world whose picture is missing but could be made. */
  get #lost() {
    if (this.#tab !== 'world') return [];
    return this.#rows.filter(row => row.canPicture && this.#pictures.isMissing(row.thumb));
  }

  #showLost() {
    const count = this.#lost.length;
    const strip = this.element.querySelector('.csv-lost-pictures');
    strip.hidden = !count;
    strip.firstElementChild.textContent = t(count === 1 ? 'OneLost' : 'Lost', { count });
  }

  #onMissingPicture(src) {
    if (!this.rendered) return;
    for (const img of this.element.querySelectorAll('.csv-thumb img')) {
      if (img.getAttribute('src') === src) img.parentElement.classList.add('csv-lost');
    }
    this.#showLost();
  }

  static async #onMakePictures() {
    const lost = this.#lost;
    await makePictures(lost.map(row => row.id));
    for (const row of lost) this.#pictures.forget(row.thumb);
    if (this.rendered) await this.render();
  }

  /* -------------------------------------------- */
  /*  Previews                                    */
  /* -------------------------------------------- */

  /** What a preview needs to step through the list. */
  #browse = {
    locate: id => {
      const visible = this.#visible;
      const row = this.#rows.find(r => r.id === id);
      return { index: visible.indexOf(row), total: visible.length, place: row ? (row.place || t('NoFolder')) : '' };
    },
    step: (id, delta) => {
      const ids = this.#visible.map(row => row.id);
      if (!ids.length) return;
      // Count on from the one already asked for, if that has yet to open.
      const index = ids.indexOf(this.#wanted ?? id);
      const next = index < 0 ? (delta > 0 ? 0 : ids.length - 1) : (index + delta + ids.length) % ids.length;
      this.#openPreview(ids[next]);
    },
  };

  /** Preview a scene, in the place of the one previewed from here before. */
  #openPreview(id) {
    this.#wanted = id;
    const stored = this.#tab === 'stored';
    this.#opening = this.#opening.then(async () => {
      if (this.#wanted !== id) return;
      try {
        const scene = stored ? await getStoragePack()?.getDocument(id) : game.scenes.get(id);
        if (!scene) throw new Error(`There is no scene ${id}.`);
        if (this.#wanted !== id) return;
        const preview = await game.modules.get(MODULE_ID).api.openPreview(scene, {
          replace: this.#preview, browse: this.#browse, position: this.#besideMe(),
        });
        // This window may have been closed in the meantime.
        if (!this.rendered) preview?.updateBrowsing({ stop: true });
        else this.#preview = preview;
      } catch (err) {
        console.error(`${MODULE_ID} |`, err);
        ui.notifications.error(game.i18n.localize('CSV.LoadFailed'));
      }
      if (this.#wanted === id) this.#wanted = null;
      if (this.rendered) this.#markPreviewed({ scroll: true });
    });
    return this.#opening;
  }

  /** Room for a preview next to this window, moving this window over if that is what it takes. */
  #besideMe() {
    const gap = 10;
    let { left, right, top, width: own } = this.element.getBoundingClientRect();
    // An open preview keeps its place, so there is nothing to make room for.
    const fits = window.innerWidth - own - (3 * gap) >= BESIDE;
    const cramped = Math.max(left, window.innerWidth - right) - (2 * gap) < BESIDE;
    if (fits && cramped && !this.#preview?.rendered) {
      this.setPosition({ left: gap });
      left = gap;
      right = gap + own;
    }
    const room = { left: left - (2 * gap), right: window.innerWidth - right - (2 * gap) };
    const side = room.right >= room.left ? 'right' : 'left';
    if (room[side] < BESIDE) return null;
    const width = Math.min(room[side], 900);
    return { width, height: Math.min(700, window.innerHeight - top - gap), top, left: side === 'right' ? right + gap : left - gap - width };
  }

  /** Point out the scene being previewed, and tell the preview where that is in the list. */
  #markPreviewed({ scroll = false } = {}) {
    const previewed = this.#preview?.scene;
    const id = previewed && (!!previewed.pack === (this.#tab === 'stored')) ? previewed.id : null;
    for (const tr of this.element.querySelectorAll('tr.csv-scene')) {
      const current = tr.dataset.sceneId === id;
      tr.classList.toggle('csv-previewed', current);
      tr.querySelector('.csv-eye').ariaPressed = String(current);
      if (current && scroll) tr.scrollIntoView({ block: 'nearest' });
    }
    this.#preview?.updateBrowsing();
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onShowTab(event, target) {
    this.#tab = target.dataset.tab;
    this.#filter = '';
    this.#filterFolding = { open: true, except: new Set() };
    this.render();
  }

  static #onSortBy(event, target) {
    const order = this.#order;
    const { by } = target.dataset;
    if (order.by === by) order.down = !order.down;
    else Object.assign(order, { by, down: by !== 'name' });
    this.render();
  }

  /** Open or close one folder. */
  static #onFold(event, target) {
    const { folderId } = target.closest('tr').dataset;
    const { except } = this.#folding;
    if (!except.delete(folderId)) except.add(folderId);
    this.#showRows();
  }

  static #onFoldAll() {
    const open = this.#anyClosed;
    this.#folding.except.clear();
    this.#folding.open = open;
    this.#showRows();
  }

  static #onPreviewScene(event, target) {
    return this.#openPreview(target.closest('tr').dataset.sceneId);
  }

  /** Do something that moves scenes, then show how things stand. */
  async #move(job) {
    await job();
    if (this.rendered) await this.render({ checkUnfinished: true });
  }

  static #onStore() {
    return this.#move(() => storeScenes([...this.#selected.world]));
  }

  static #onBringBack() {
    return this.#move(() => bringBackScenes([...this.#selected.stored]));
  }

  static #onFinish(event, target) {
    const move = this.#unfinished.find(({ id }) => id === target.dataset.sceneId);
    if (move) return this.#move(() => finishMove(move));
  }
}

/** What is on a map, in a few words. */
function describeContents(scene) {
  const { tokens, notes } = scene._source;
  const parts = [];
  if (tokens.length) parts.push(t(tokens.length === 1 ? 'OneToken' : 'Tokens', { count: tokens.length }));
  if (notes.length) parts.push(t(notes.length === 1 ? 'OneNote' : 'Notes', { count: notes.length }));
  return parts.join(', ') || t('NoneOnMap');
}
