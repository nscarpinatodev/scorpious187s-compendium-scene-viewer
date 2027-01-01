import { MODULE_ID, LIB_ID, STORAGE } from './constants.js';

/**
 * Everything scene storage asks or tells the user. The storage logic is handed these as
 * one object, and knows nothing about windows.
 */

const { ApplicationV2, DialogV2 } = foundry.applications.api;

const t = (key, data) => (data ? game.i18n.format(`CSV.${key}`, data) : game.i18n.localize(`CSV.${key}`));

/** Escaped, because scene, page and user names are whatever someone typed. */
const e = text => foundry.utils.escapeHTML(String(text));

const applyTheme = element => game.modules.get(LIB_ID)?.api?.theming?.ThemeManager?.applyToElement(element, MODULE_ID);

/* -------------------------------------------- */
/*  Formatting                                  */
/* -------------------------------------------- */

/** "Today", or a date. */
export function formatDate(time) {
  if (!time) return t('Storage.UnknownDate');
  const date = new Date(time);
  if (date.toDateString() === new Date().toDateString()) return t('Storage.Today');
  return date.toLocaleDateString(game.i18n.lang, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatSize(bytes) {
  if (bytes === null || bytes === undefined) return '';
  const [value, unit] = bytes >= 1e6 ? [bytes / 1e6, 'megabyte'] : [Math.max(1, Math.round(bytes / 1e3)), 'kilobyte'];
  return value.toLocaleString(game.i18n.lang, { style: 'unit', unit, maximumFractionDigits: 1 });
}

export const countScenes = count => t(count === 1 ? 'Storage.OneScene' : 'Storage.Scenes', { count });

/** Up to three names, then how many more. */
export function someNames(names) {
  const shown = names.slice(0, 3);
  if (names.length > shown.length) shown.push(t('Storage.More', { count: names.length - shown.length }));
  return new Intl.ListFormat(game.i18n.lang, { type: 'conjunction' }).format(shown);
}

/* -------------------------------------------- */
/*  Dialogs                                     */
/* -------------------------------------------- */

/**
 * Show a themed dialog.
 * @param {string} title
 * @param {string} content      HTML, with anything from the world already escaped.
 * @param {object[]} buttons    As for DialogV2. Mark the safe way forward with `primary`.
 * @param {(event: Event, dialog: DialogV2) => void} [render]
 * @returns {Promise<*>}        Null if it was closed without a choice.
 */
function show(title, content, buttons, render) {
  // As an element, since Foundry strips form controls from a string.
  const element = document.createElement('div');
  element.innerHTML = `<div class="csv-dialog-body">${content}</div>`;
  return DialogV2.wait({
    classes: ['scorpious187s', 'csv-dialog'],
    window: { title, icon: 'fa-solid fa-box-archive' },
    position: { width: 540 },
    content: element,
    buttons: buttons.map(({ primary, ...button }) => ({
      ...button, default: !!primary, class: primary ? 'csv-primary' : '',
    })),
    render: (event, dialog) => {
      applyTheme(dialog.element);
      render?.(event, dialog);
    },
  });
}

const cancel = (label = t('Storage.Cancel')) => ({ action: 'cancel', label, callback: () => false });
const choice = (action, label, options = {}) => ({ action, label, callback: () => action, ...options });

const paragraphs = (...lines) => lines.filter(Boolean).map(line => `<p>${line}</p>`).join('');

export async function createPack({ lost }) {
  const name = `<strong>${e(STORAGE.LABEL)}</strong>`;
  const content = lost
    ? paragraphs(t('Storage.LostText'), t('Storage.LostAsk', { name }))
    : paragraphs(t('Storage.CreateText', { name }), t('Storage.CreatePrivate'));
  return !!await show(t(lost ? 'Storage.LostTitle' : 'Storage.CreateTitle'), content,
    [cancel(), choice('create', t('Storage.Create'), { primary: !lost })]);
}

export async function adoptPack({ pack }) {
  return !!await show(t('Storage.CreateTitle'),
    paragraphs(t('Storage.AdoptText', { name: `<strong>${e(pack.title)}</strong>`, count: pack.index.size }), t('Storage.CreatePrivate')),
    [cancel(), choice('adopt', t('Storage.Adopt'), { primary: true })]);
}

export async function unlockPack({ pack }) {
  return !!await show(t('Storage.LockedTitle'),
    paragraphs(t('Storage.LockedText', { name: `<strong>${e(pack.title)}</strong>` })),
    [cancel(), choice('unlock', t('Storage.Unlock'))]);
}

/* -------------------------------------------- */

const sceneName = id => game.scenes.get(id)?.name ?? id;

/** One line of the link report. */
function describeLink(link) {
  const data = { name: e(link.name), detail: e(link.detail ?? ''), target: `<strong>${e(sceneName(link.target))}</strong>` };
  const paged = (link.kind === 'Journal') && link.detail;
  return `<li><span class="csv-link-kind">${t(`Links.${link.kind}`)}</span>
    <span>${t(paged ? 'Links.JournalPageText' : `Links.${link.kind}Text`, data)}</span></li>`;
}

/** Scenes that were asked for but cannot be stored, by reason. */
function skippedNote(skipped) {
  if (!skipped.length) return '';
  return `<div class="csv-notes">${groupByReason(skipped, 'Storage.WillSkip')}</div>`;
}

/**
 * Say what will stop working, and offer to store the scenes at the other end of any
 * teleporters. The report keeps up with what is ticked.
 * @returns {Promise<string[]|null>}   Ids of any extra scenes to store.
 */
export async function confirmStore({ scenes, skipped, review }) {
  const extra = new Map();

  const build = () => {
    const { count, links, offers } = review([...extra.keys()]);
    for (const scene of offers) if (!extra.has(scene.id)) offered.set(scene.id, scene);
    const boxes = [...offered.values()]
      .filter(scene => extra.has(scene.id) || offers.includes(scene))
      .map(scene => `<label class="csv-offer"><input type="checkbox" value="${scene.id}" ${extra.has(scene.id) ? 'checked' : ''}>
        <span>${t('Storage.AlsoStore', { name: `<strong>${e(scene.name)}</strong>` })}</span></label>`)
      .join('');
    const report = links.length
      ? `<p><strong>${t(count === 1 ? 'Storage.BreaksOne' : 'Storage.Breaks')}</strong></p>
         <ul class="csv-links">${links.map(describeLink).join('')}</ul>
         <p>${t('Storage.WorkAgain')}</p>`
      : `<p>${t(count === 1 ? 'Storage.NoLinksOne' : 'Storage.NoLinks')}</p>`;
    const which = (scenes.length === 1) && !extra.size ? `<p>${t('Storage.Storing', { name: `<strong>${e(scenes[0].name)}</strong>` })}</p>` : '';
    return { count, html: which + report + boxes + skippedNote(skipped) };
  };
  const offered = new Map();
  const title = count => t('Storage.StoreTitle', { scenes: countScenes(count) });
  const action = count => t('Storage.StoreCount', { scenes: countScenes(count) });

  const first = build();
  const answer = await show(title(first.count), first.html,
    [cancel(), choice('store', action(first.count), { primary: true })],
    (event, dialog) => {
      const body = dialog.element.querySelector('.csv-dialog-body');
      body.addEventListener('change', change => {
        const { value, checked } = change.target;
        if (checked) extra.set(value, offered.get(value));
        else extra.delete(value);
        const { count, html } = build();
        body.innerHTML = html;
        body.querySelector(`input[value="${CSS.escape(value)}"]`)?.focus();
        dialog.element.querySelector('.window-title').textContent = title(count);
        dialog.element.querySelector('button[data-action="store"] span').textContent = action(count);
      });
    });
  return answer ? [...extra.keys()] : null;
}

/* -------------------------------------------- */

/** What to tell two versions of a scene apart by. */
function describeVersion(heading, source, dateText) {
  const counts = ['walls', 'tokens', 'lights', 'tiles']
    .filter(key => source[key]?.length)
    .map(key => `${t(`Layers.${key}`)}: ${source[key].length}`);
  return `<div class="csv-version"><strong>${heading}</strong><span>${dateText}</span><span>${e(counts.join(', '))}</span></div>`;
}

const versions = (world, stored, date) => `<div class="csv-versions">
  ${describeVersion(t('Storage.InYourWorld'), world, t('Storage.Changed', { date: formatDate(world._stats?.modifiedTime) }))}
  ${describeVersion(t('Storage.InStorage'), stored, t('Storage.StoredOn', { date: formatDate(date) }))}
</div>`;

export async function replaceStored({ world, stored, storedDate }) {
  return !!await show(t('Storage.InStorageTitle'),
    `<p>${t('Storage.InStorageText', { name: `<strong>${e(world.name)}</strong>` })}</p>${versions(world, stored, storedDate)}
     <p>${t('Storage.ReplaceStoredHint')}</p>`,
    [cancel(t('Storage.Skip')), choice('replace', t('Storage.ReplaceStored'))]);
}

export async function replaceWorld({ world, stored, storedDate, refusal, several }) {
  const buttons = [cancel(several ? t('Storage.Skip') : undefined), choice('copy', t('Storage.BringCopy'))];
  if (!refusal) buttons.push(choice('replace', t('Storage.ReplaceWorld')));
  return await show(t('Storage.InWorldTitle'),
    `<p>${t('Storage.InWorldText', { name: `<strong>${e(stored.name)}</strong>` })}</p>${versions(world, stored, storedDate)}
     <p>${refusal ? t('Storage.CannotReplace', { reason: e(refusal) }) : t('Storage.ReplaceWorldHint')} ${t('Storage.CopyHint')}</p>`,
    buttons) || null;
}

export async function chooseVersion({ world, stored, storedDate, refusal }) {
  const buttons = [cancel(t('Storage.Later')), choice('world', t('Storage.KeepWorld'))];
  if (!refusal) buttons.push(choice('stored', t('Storage.KeepStored')));
  return await show(t('Storage.ChooseTitle'),
    `<p>${t('Storage.ChooseText', { name: `<strong>${e(world.name)}</strong>` })}</p>${versions(world, stored, storedDate)}
     <p>${t('Storage.ChooseHint')}</p>${refusal ? `<p>${t('Storage.CannotReplace', { reason: e(refusal) })}</p>` : ''}`,
    buttons) || null;
}

/* -------------------------------------------- */
/*  Progress                                    */
/* -------------------------------------------- */

/** Shows how far a job has got. Core's progress notifications have no Cancel button. */
class StorageProgress extends ApplicationV2 {
  constructor({ title, hint, total, ...options }) {
    super({ ...options, window: { title } });
    this.#hint = hint;
    this.#total = total;
  }

  #hint;

  #total;

  #finished = false;

  /** Has the user asked to stop? */
  cancelled = false;

  /** @override */
  static DEFAULT_OPTIONS = {
    id: 'csv-storage-progress',
    classes: ['scorpious187s', 'csv-dialog'],
    window: { icon: 'fa-solid fa-box-archive', minimizable: false },
    position: { width: 540 },
    actions: { cancel: StorageProgress.#onCancel },
  };

  /** @override */
  async _renderHTML() {
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="csv-dialog-body">
        <div class="csv-progress-line"><strong></strong><span></span></div>
        <progress max="${this.#total}" value="0" aria-label="${t('Storage.Progress')}"></progress>
        <p aria-live="polite">${this.#hint}</p>
      </div>
      <footer class="form-footer"><button type="button" data-action="cancel"><span>${t('Storage.Cancel')}</span></button></footer>`;
    return body;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.replaceChildren(...result.childNodes);
  }

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    applyTheme(this.element);
  }

  /**
   * @param {number} index   How many are done.
   * @param {string} name    The scene being worked on now.
   */
  update(index, name) {
    const line = this.element?.querySelector('.csv-progress-line');
    if (!line) return;
    line.firstElementChild.textContent = name;
    line.lastElementChild.textContent = t('Storage.Of', { index: index + 1, total: this.#total });
    this.element.querySelector('progress').value = index;
  }

  static #onCancel() {
    this.#requestCancel();
  }

  #requestCancel() {
    this.cancelled = true;
    const button = this.element?.querySelector('button[data-action="cancel"]');
    if (button) button.disabled = true;
    const hint = this.element?.querySelector('.csv-dialog-body p');
    if (hint) hint.textContent = t('Storage.Stopping');
  }

  finish() {
    this.#finished = true;
    return this.close();
  }

  /** Closing the window early means the same as Cancel, which has to wait for a scene to finish. @override */
  async close(options) {
    if (this.#finished) return super.close(options);
    this.#requestCancel();
    return this;
  }
}

/**
 * Show how far a job has got, with a Cancel button.
 * @param {object} job
 * @param {number} job.total
 * @param {boolean} [job.storing]   Are scenes being stored, or brought back?
 * @param {string} [job.title]      For another kind of job.
 * @param {string} [job.hint]
 */
export async function showProgress({
  storing, total,
  title = t(storing ? 'Storage.StoringTitle' : 'Storage.BringingTitle'),
  hint = t(storing ? 'Storage.StoringHint' : 'Storage.BringingHint'),
}) {
  const app = new StorageProgress({ title, hint, total });
  await app.render({ force: true });
  return {
    get cancelled() { return app.cancelled; },
    update: (index, name) => app.update(index, name),
    close: () => app.finish(),
  };
}

/* -------------------------------------------- */
/*  Summary                                     */
/* -------------------------------------------- */

/** Outcomes with the same reason make one entry, since a job can skip hundreds. */
function groupByReason(outcomes, heading) {
  const groups = new Map();
  for (const { name, reason } of outcomes) groups.set(reason, [...(groups.get(reason) ?? []), name]);
  return [...groups].map(([reason, names]) => `<div class="csv-note"><i class="fa-solid fa-triangle-exclamation" inert></i>
    <div><strong>${t(heading, { names: e(someNames(names)) })}</strong><span>${e(reason)}</span></div></div>`).join('');
}

export async function showSummary({ storing, summary }) {
  const { moved, skipped, failed, warnings } = summary;
  const totals = [[moved, 'Moved'], [skipped, 'Skipped'], [failed, 'Failed']]
    .map(([list, label]) => `<div><span class="csv-total">${list.length}</span><span>${t(`Storage.${label}`)}</span></div>`);
  const notes = groupByReason(failed, 'Storage.DidFail') + groupByReason(skipped, 'Storage.DidSkip')
    + groupByReason(warnings, 'Storage.Note');
  await show(t(storing ? 'Storage.StoredTitle' : 'Storage.BroughtTitle'),
    `<div class="csv-totals">${totals.join('')}</div>${notes ? `<div class="csv-notes">${notes}</div>` : ''}`,
    [choice('done', t('Storage.Done'), { primary: true })]);
}
