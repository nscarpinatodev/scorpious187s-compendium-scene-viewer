import { MODULE_ID, LIB_ID, SETTINGS } from './constants.js';
import { viewedScenes } from './last-viewed.js';
import {
  bringBackScenes, findUnfinished, finishMove, getStoragePack, isMoving, listStored, sizeOf, storeScenes, whyNotStore,
} from './scene-storage.js';
import { countScenes, formatDate, formatSize } from './storage-dialogs.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Whatever changes what the window shows. */
const HOOKS = ['createScene', 'updateScene', 'deleteScene', 'createCombat', 'updateCombat', 'deleteCombat',
  'createFolder', 'updateFolder', 'deleteFolder', 'renderSceneNavigation', 'renderCompendiumDirectory', 'csvStorageChanged'];

/** Lists the scenes in the world and in storage, to move them between the two. GMs only. */
export class SceneStorage extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @override */
  static DEFAULT_OPTIONS = {
    id: 'csv-storage',
    classes: ['scorpious187s', 'csv-storage'],
    window: { title: 'CSV.Storage.Title', icon: 'fa-solid fa-box-archive', resizable: true },
    position: { width: 800, height: 660 },
    actions: {
      showTab: SceneStorage.#onShowTab,
      sortBy: SceneStorage.#onSortBy,
      store: SceneStorage.#onStore,
      bringBack: SceneStorage.#onBringBack,
      preview: SceneStorage.#onPreview,
      finish: SceneStorage.#onFinish,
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

  /** How each tab is sorted. */
  #sort = { world: { by: 'size', down: true }, stored: { by: 'date', down: true } };

  /** Ticked scenes, by tab. */
  #selected = { world: new Set(), stored: new Set() };

  /** The rows last drawn. */
  #rows = [];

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
      const folders = scene.folder ? [scene.folder, ...scene.folder.getParentFolders()].reverse() : [];
      const date = viewed.has(scene.id) ? Date.now() : (times[scene.id] ?? null);
      return {
        id: scene.id, name: scene.name, folder: folders.map(folder => folder.name).join(' / '), size: this.#sizeOf(scene), date,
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
    const rows = stored ? storedRows : this.#worldRows();
    const { by, down } = this.#sort[this.#tab];
    rows.sort((a, b) => (((a[by] ?? 0) - (b[by] ?? 0)) * (down ? -1 : 1)) || a.name.localeCompare(b.name, game.i18n.lang));

    // Forget ticks on scenes that have gone or can no longer be moved.
    const selected = this.#selected[this.#tab];
    const available = new Set(rows.filter(row => !row.badge).map(row => row.id));
    for (const id of selected) if (!available.has(id)) selected.delete(id);
    this.#rows = rows.map(row => ({ ...row, sizeText: formatSize(row.size), selected: selected.has(row.id) }));

    const arrow = key => (by === key ? (down ? 'fa-caret-down' : 'fa-caret-up') : null);
    const sorted = key => (by === key ? (down ? 'descending' : 'ascending') : 'none');
    const counts = { world: game.scenes.size, stored: storedRows.length };
    return {
      stored, rows: this.#rows, filter: this.#filter,
      tabs: ['world', 'stored'].map(id => ({
        id, active: id === this.#tab, label: game.i18n.format(`CSV.Storage.Tab.${id}`, { count: counts[id] }),
      })),
      sizeArrow: arrow('size'), dateArrow: arrow('date'), sizeSort: sorted('size'), dateSort: sorted('date'),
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
  }

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    game.modules.get(LIB_ID)?.api?.theming?.ThemeManager?.applyToElement(this.element, MODULE_ID);
    this.#applyFilter();
    this.#showSelection();
  }

  /** @inheritDoc */
  _attachPartListeners(partId, element, options) {
    super._attachPartListeners(partId, element, options);
    element.querySelector('.csv-filter').addEventListener('input', event => {
      this.#filter = event.currentTarget.value;
      this.#applyFilter();
      this.#showSelection();
    });
    element.querySelector('table').addEventListener('change', event => this.#onTick(event.target));
  }

  /** @inheritDoc */
  _onClose(options) {
    for (const [name, id] of Object.entries(this.#hooks)) Hooks.off(name, id);
    this.#hooks = {};
    clearTimeout(this.#timer);
    super._onClose(options);
  }

  /** The rows that the filter lets through. */
  get #shown() {
    const words = this.#filter.trim().toLocaleLowerCase(game.i18n.lang);
    if (!words) return this.#rows;
    return this.#rows.filter(row => `${row.name} ${row.folder}`.toLocaleLowerCase(game.i18n.lang).includes(words));
  }

  /** Hide rows in place, so that typing in the filter never redraws the box typed in. */
  #applyFilter() {
    const shown = new Set(this.#shown.map(row => row.id));
    for (const tr of this.element.querySelectorAll('tbody tr')) tr.hidden = !shown.has(tr.dataset.sceneId);
    this.element.querySelector('.csv-empty').hidden = shown.size > 0;
    const total = countScenes(this.#rows.length);
    this.element.querySelector('.csv-count').textContent = this.#filter.trim()
      ? game.i18n.format('CSV.Storage.Filtered', { shown: shown.size, scenes: total })
      : game.i18n.format('CSV.Storage.Total', { scenes: total, size: formatSize(this.#sum(this.#rows)) });
  }

  #sum(rows) {
    return rows.reduce((total, row) => total + (row.size ?? 0), 0);
  }

  #showSelection() {
    const selected = this.#selected[this.#tab];
    const rows = this.#rows.filter(row => selected.has(row.id));
    this.element.querySelector('.csv-selection').textContent = rows.length
      ? game.i18n.format('CSV.Storage.Selected', { scenes: countScenes(rows.length), size: formatSize(this.#sum(rows)) })
      : game.i18n.localize('CSV.Storage.NoneSelected');
    for (const button of this.element.querySelectorAll('.csv-storage-footer button')) {
      button.disabled = button.dataset.action === 'preview' ? rows.length !== 1 : !rows.length;
    }
    const free = this.#shown.filter(row => !row.badge);
    const all = this.element.querySelector('.csv-all');
    const ticked = free.filter(row => selected.has(row.id)).length;
    all.checked = (free.length > 0) && (ticked === free.length);
    all.indeterminate = (ticked > 0) && (ticked < free.length);
    all.disabled = !free.length;
  }

  #onTick(input) {
    const selected = this.#selected[this.#tab];
    const set = (id, on) => (on ? selected.add(id) : selected.delete(id));
    if (input.classList.contains('csv-all')) {
      for (const row of this.#shown) if (!row.badge) set(row.id, input.checked);
      for (const box of this.element.querySelectorAll('tbody input')) box.checked = selected.has(box.value);
    } else set(input.value, input.checked);
    for (const tr of this.element.querySelectorAll('tbody tr')) tr.classList.toggle('csv-selected', selected.has(tr.dataset.sceneId));
    this.#showSelection();
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #onShowTab(event, target) {
    this.#tab = target.dataset.tab;
    this.#filter = '';
    this.render();
  }

  static #onSortBy(event, target) {
    const sort = this.#sort[this.#tab];
    const { by } = target.dataset;
    if (sort.by === by) sort.down = !sort.down;
    else Object.assign(sort, { by, down: true });
    this.render();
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

  static async #onPreview() {
    const [id] = this.#selected.stored;
    try {
      const scene = await getStoragePack()?.getDocument(id);
      if (scene) await game.modules.get(MODULE_ID).api.openPreview(scene);
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      ui.notifications.error(game.i18n.localize('CSV.LoadFailed'));
    }
  }

  static #onFinish(event, target) {
    const move = this.#unfinished.find(({ id }) => id === target.dataset.sceneId);
    if (move) return this.#move(() => finishMove(move));
  }
}
