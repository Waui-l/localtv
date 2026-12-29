// Aktionen, die Dialoge brauchen: Abspielen, Kontextmenü, Bearbeiten, Speichermedium.
import { isFinished } from './catalog.js';
import {
  addToCollection, adoptIntoApp, catalog, clearCover, connectFiles, coverOwner, createCollection,
  dissolveCollection, editItem, exportFiles, isAvailable, markUnwatched, markWatched, mediaList,
  releaseToMedium, removeFromCollection, removeItems, renameCollection, renameSeries, restoreIntoApp, setCover, setMedium,
  storageInfo,
} from './state.js';
import { exportList, importList, readList } from './backup.js';
import {
  actionMenu, alertDialog, confirmDialog, h, pickFiles, promptDialog, sheet, toast, VIDEO_TYPES,
} from './dom.js';
import { openPlayer } from './player.js';
import { nav, render } from './router.js';

export function playRef(ref) {
  const target = catalog().playTarget(ref);
  if (target) playVideo(target.itemID, target.start);
}

export function playVideo(id, start) {
  const item = catalog().items.get(id);
  if (!item) return;
  if (isAvailable(item)) return openPlayer(id, start);
  explainMissing(item, () => playVideo(id, start));
}

function explainMissing(item, then) {
  const label = item.kind === 'movie' ? item.title : item.fileName;
  const inApp = item.storage === 'app';
  alertDialog(inApp ? 'Video fehlt in der App' : 'Speichermedium nicht verbunden',
    inApp
      ? `„${item.fileName}“ liegt nicht im App-Speicher. Wähle die Datei oder ihren Ordner aus, dann wird sie wieder in die App kopiert.`
      : `„${label}“ liegt auf „${item.medium}“. Schließe das Speichermedium an und wähle die Datei oder ihren Ordner aus.`,
    [['Datei wählen', () => connect({}, then)], ['Ordner wählen', () => connect({ directory: true }, then)]]);
}

export async function connect({ directory = false } = {}, then) {
  const files = await pickFiles({ directory, accept: directory ? '' : VIDEO_TYPES });
  if (!files.length) return;
  const { linked, copies } = connectFiles(files);
  let copied = 0;
  if (copies.length && await enoughSpace(copies.reduce((sum, c) => sum + c.file.size, 0))) {
    copied = await runWithProgress('Videos in die App kopieren', (report, signal) => restoreIntoApp(copies, report, signal)) ?? 0;
  }
  const count = linked + copied;
  if (count || !copies.length) toast(count ? (count === 1 ? '1 Video verbunden' : `${count} Videos verbunden`) : 'Keine passende Datei gefunden');
  if (count) then?.();
}

export const formatBytes = n => (n >= 1e9
  ? `${(n / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`
  : `${Math.max(1, Math.round(n / 1e6))} MB`);

export async function enoughSpace(need) {
  const { usage, quota } = await storageInfo();
  if (!quota || need <= quota - usage) return true;
  alertDialog('Nicht genug Speicherplatz', `Benötigt: ${formatBytes(need)}, frei für die App: ${formatBytes(Math.max(0, quota - usage))}.`);
  return false;
}

// ---- Medienliste sichern und übernehmen ----

const isTouchApple = () => navigator.maxTouchPoints > 1 && /iPhone|iPad|Macintosh/.test(navigator.userAgent);

function download(file) {
  const url = URL.createObjectURL(file);
  const link = h('a', { href: url, download: file.name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Erst erstellen, dann sichern: Das Teilen-Menü öffnet iOS nur unmittelbar nach einem Tipp. */
export async function saveList() {
  const line = h('p', { class: 'dim' }, 'Wird erstellt …');
  const button = h('button', { class: 'btn primary', disabled: true }, 'Sichern …');
  const close = sheet([
    h('h2', null, 'Medienliste exportieren'), line,
    h('div', { class: 'buttons' }, h('button', { class: 'btn', onclick: () => close() }, 'Schließen'), button),
  ]);
  try {
    const file = await exportList();
    const share = isTouchApple() && navigator.canShare?.({ files: [file] });
    line.textContent = `${file.name} (${formatBytes(file.size)})${share ? '\nWähle im nächsten Schritt „In Dateien sichern“.' : ''}`;
    button.disabled = false;
    button.addEventListener('click', async () => {
      if (!share) { download(file); close(); return; }
      try {
        await navigator.share({ files: [file] });
        close();
        toast('Medienliste gesichert');
      } catch (e) {
        if (e.name !== 'AbortError') download(file);
      }
    });
  } catch (e) {
    close();
    alertDialog('Export nicht möglich', e.message);
  }
}

export async function loadList() {
  const [file] = await pickFiles({ accept: '.json,application/json', multiple: false });
  if (!file) return;
  let data;
  try { data = await readList(file); } catch (e) { alertDialog('Import nicht möglich', e.message); return; }
  const count = data.items.length === 1 ? '1 Video' : `${data.items.length} Videos`;
  if (catalog().data.items.length && !await confirmDialog({
    title: 'Medienliste importieren?',
    message: `Die Datei enthält ${count}. Videos, die schon in der Mediathek sind, bekommen Titel, Serie und Cover aus der Datei, neue kommen dazu. Beim Fortschritt zählt der jüngere Stand. Gelöscht wird nichts.`,
    ok: 'Importieren',
  })) return;
  const close = sheet([h('h2', null, 'Medienliste importieren'), h('p', { class: 'dim' }, `${count} werden übernommen …`)], { dismissable: false });
  let result;
  try { result = await importList(data); } catch (e) {
    alertDialog('Import nicht vollständig', e.message);
    return;
  } finally { close(); }
  if (result.missing.length) askForFiles(result.missing);
  else toast(`${count} übernommen`);
}

/** Nach dem Import: Die Liste ist da, die Videodateien muss man einmal zeigen. */
function askForFiles(ids) {
  const items = ids.map(id => catalog().items.get(id)).filter(Boolean);
  const copies = items.filter(i => i.storage === 'app');
  const media = [...new Set(items.filter(i => i.storage === 'external').map(i => i.medium))];
  const size = copies.reduce((sum, i) => sum + i.size, 0);
  alertDialog('Medienliste übernommen', [
    `Jetzt fehlen noch die Videodateien (${items.length}). Wähle den Ordner, in dem sie liegen, Unterordner zählen mit.`,
    media.length > 0 && `Auf „${media.join('“, „')}“: werden nur verbunden.`,
    copies.length > 0 && `Vorher in der App gespeichert: werden wieder hineinkopiert (${formatBytes(size)}).`,
  ].filter(Boolean).join('\n'), [['Ordner wählen', () => connect({ directory: true })], ['Dateien wählen', () => connect()]], 'Später');
}

export function chooseCover(target) {
  pickFiles({ accept: 'image/*', multiple: false }).then(files => {
    if (files[0]) setCover(target, files[0]).catch(e => alertDialog('Cover nicht übernommen', e.message));
  });
}

export function collectionPicker(ids) {
  const collections = catalog().data.collections;
  actionMenu('Zur Filmreihe hinzufügen', [
    ...collections.map(c => [c.name, () => addToCollection(ids, c.id)]),
    collections.length > 0 && null,
    ['Neue Filmreihe …', () => newCollection(ids)],
  ]);
}

export async function newCollection(ids) {
  const name = await promptDialog({
    title: 'Filmreihe erstellen', placeholder: 'Name der Filmreihe', ok: 'Erstellen',
    suggestions: catalog().data.collections.map(c => c.name),
  });
  if (!name) return false;
  nav.selection = null;
  createCollection(ids, name);
  return true;
}

async function rename(kind, id) {
  const list = kind === 'series' ? catalog().data.series : catalog().data.collections;
  const current = list.find(x => x.id === id);
  const name = await promptDialog({ title: 'Umbenennen', value: current?.name ?? '' });
  if (!name) return;
  const newID = (kind === 'series' ? renameSeries : renameCollection)(id, name);
  const top = nav.stack.at(-1);
  if (top && top.id === id && newID !== id) top.id = newID; // zusammengeführt
  render();
}

export function editDialog(id) {
  const cat = catalog();
  const item = cat.items.get(id);
  if (!item) return;
  let kind = item.kind;
  const field = (label, input) => h('label', { class: 'field' }, h('span', null, label), input);
  const text = (value, list) => h('input', { type: 'text', value, list, autocomplete: 'off' });
  const number = (value, min) => h('input', { type: 'number', inputMode: 'numeric', min, value });
  const title = text(item.title);
  const series = text(item.kind === 'episode' ? cat.seriesName(item) : '', 'series-names');
  const season = number(item.kind === 'episode' ? cat.seasonNumber(item) : 1, 0);
  const episode = number(item.episodeNumber ?? '', 1);
  const collection = text(cat.collectionsByID.get(item.collectionID)?.name ?? '', 'collection-names');
  const movieFields = h('div', null, field('Filmreihe (optional)', collection));
  const episodeFields = h('div', null, field('Serie', series),
    h('div', { class: 'two' }, field('Staffel (0 = Specials)', season), field('Folge', episode)));
  const tabs = ['movie', 'episode'].map(k => h('button', {
    type: 'button', onclick: () => { kind = k; sync(); },
  }, k === 'movie' ? 'Film' : 'Folge'));
  const sync = () => {
    tabs.forEach((t, i) => t.classList.toggle('on', (i === 0) === (kind === 'movie')));
    movieFields.hidden = kind !== 'movie';
    episodeFields.hidden = kind !== 'episode';
  };
  const close = sheet(h('form', {
    onsubmit: e => {
      e.preventDefault();
      close();
      editItem(id, { kind, title: title.value, series: series.value, season: season.value, episode: episode.value, collection: collection.value });
    },
  },
  h('h2', null, 'Details bearbeiten'),
  h('p', { class: 'dim small' }, item.fileName),
  h('div', { class: 'segmented' }, tabs),
  field('Titel', title),
  movieFields,
  episodeFields,
  h('datalist', { id: 'series-names' }, cat.data.series.map(s => h('option', { value: s.name }))),
  h('datalist', { id: 'collection-names' }, cat.data.collections.map(c => h('option', { value: c.name }))),
  h('div', { class: 'buttons' },
    h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Abbrechen'),
    h('button', { type: 'submit', class: 'btn primary' }, 'Sichern'))), { top: true });
  sync();
}

export async function confirmRemove(ids, what) {
  const inApp = ids.some(id => catalog().items.get(id)?.storage === 'app');
  const ok = await confirmDialog({
    title: `„${what}“ entfernen?`,
    message: inApp
      ? 'Die Kopie in der App wird gelöscht und der Fortschritt geht verloren. Originaldateien bleiben unverändert.'
      : 'Die Dateien bleiben auf dem Speichermedium. Der Fortschritt geht verloren.',
    ok: 'Entfernen', danger: true,
  });
  if (ok) await removeItems(ids);
}

export async function runWithProgress(title, work) {
  const abort = new AbortController();
  const label = h('p', { class: 'dim' }, 'Wird vorbereitet …');
  const fill = h('i');
  const close = sheet([
    h('h2', null, title), label, h('div', { class: 'bar' }, fill),
    h('p', { class: 'dim small' }, 'Lass die App dabei geöffnet.'),
    h('button', { class: 'btn wide', onclick: () => abort.abort() }, 'Abbrechen'),
  ], { dismissable: false });
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  try {
    return await work(p => {
      label.textContent = `${p.index + 1} von ${p.count}: ${p.name}`;
      fill.style.width = `${Math.round(p.fraction * 100)}%`;
    }, abort.signal);
  } catch (e) {
    if (e.name !== 'AbortError') alertDialog('Das hat nicht geklappt', e.message);
    return null;
  } finally {
    lock?.release().catch(() => {});
    close();
  }
}

// ---- Speichermedium ändern ----

function adopt(items) {
  if (items.some(i => !isAvailable(i))) {
    const media = [...new Set(items.filter(i => !isAvailable(i)).map(i => i.medium))].join('“, „');
    alertDialog('Speichermedium nicht verbunden', `Wähle zuerst die Dateien auf „${media}“ aus.`,
      [['Dateien wählen', () => connect({}, () => adopt(items))], ['Ordner wählen', () => connect({ directory: true }, () => adopt(items))]]);
    return;
  }
  runWithProgress('In die App übernehmen', (report, signal) => adoptIntoApp(items.map(i => i.id), report, signal))
    .then(n => { if (n != null) toast(n === 1 ? '1 Video übernommen' : `${n} Videos übernommen`); });
}

/** Auslagern in zwei Schritten: sichern, dann auf dem Medium auswählen – erst danach wird die App-Kopie gelöscht. */
function release(items) {
  const ids = items.map(i => i.id);
  const names = mediaList().filter(m => m.name).map(m => m.name);
  const name = h('input', { type: 'text', value: names[0] ?? 'USB-Stick', list: 'media-names', autocomplete: 'off' });
  const note = h('p', { class: 'dim small' });
  const save = () => {
    const files = exportFiles(items);
    if (!navigator.canShare?.({ files })) {
      note.textContent = 'Dieses Gerät kann die Dateien nicht über das Teilen-Menü sichern. Kopiere die Originale auf das Medium und wähle sie dort in Schritt 2 aus.';
      return;
    }
    navigator.share({ files }).catch(e => { if (e.name !== 'AbortError') note.textContent = e.message; });
  };
  const verify = async (directory) => {
    const files = await pickFiles({ directory, accept: directory ? '' : VIDEO_TYPES });
    if (!files.length || !name.value.trim()) return;
    const count = await releaseToMedium(ids, name.value, files);
    close();
    if (count === ids.length) toast(`Ausgelagert auf „${name.value.trim()}“`);
    else alertDialog('Nicht alles ausgelagert', `${count} von ${ids.length} Videos wurden auf dem Medium gefunden. Die übrigen bleiben sicher in der App.`);
  };
  const close = sheet([
    h('h2', null, 'Auf Speichermedium auslagern'),
    h('label', { class: 'field' }, h('span', null, 'Name des Speichermediums'), name),
    h('datalist', { id: 'media-names' }, names.map(n => h('option', { value: n }))),
    h('p', { class: 'dim' }, `1. ${items.length === 1 ? 'Datei' : `${items.length} Dateien`} über „In Dateien sichern“ auf das Medium kopieren (entfällt, wenn sie dort schon liegen).`),
    h('button', { class: 'btn wide', onclick: save }, 'Sichern …'),
    h('p', { class: 'dim' }, '2. Dieselben Dateien auf dem Medium auswählen. Erst dann wird die Kopie in der App gelöscht.'),
    h('div', { class: 'buttons' },
      h('button', { class: 'btn', onclick: () => verify(true) }, 'Ordner wählen'),
      h('button', { class: 'btn primary', onclick: () => verify(false) }, 'Dateien wählen')),
    note,
    h('button', { class: 'btn wide', onclick: () => close() }, 'Abbrechen'),
  ], { top: true });
}

export function changeMedium(ids, what) {
  const items = ids.map(id => catalog().items.get(id)).filter(Boolean);
  const inApp = items.filter(i => i.storage === 'app');
  const external = items.filter(i => i.storage === 'external');
  const names = mediaList().filter(m => m.name).map(m => m.name);
  actionMenu(`Speichermedium – ${what}`, [
    inApp.length > 0 && ['Auf ein Speichermedium auslagern …', () => release(inApp)],
    external.length > 0 && ['In die App übernehmen', () => adopt(external)],
    external.length > 0 && ['Liegt jetzt auf einem anderen Medium …', async () => {
      const name = await promptDialog({ title: 'Speichermedium', placeholder: 'Name', suggestions: names });
      if (name) setMedium(external.map(i => i.id), name);
    }],
  ]);
}

// ---- Kontextmenü ----

export function refMenu(ref) {
  const cat = catalog();
  const videos = cat.videos(ref);
  if (!videos.length) return;
  const ids = videos.map(v => v.id);
  const info = cat.baseInfo(ref);
  const owner = { movie: 'item', series: 'series', season: 'season', collection: 'collection' }[ref.type];
  const hasCover = owner && coverOwner({ type: owner, id: ref.id })?.coverFile;
  const removeCover = hasCover && ['Cover entfernen', () => clearCover({ type: owner, id: ref.id })];
  const cover = (label, target) => [label, () => chooseCover(target)];
  const item = cat.items.get(ref.id);
  const specific = {
    movie: () => [
      ['Details bearbeiten …', () => editDialog(ref.id)],
      ['Zur Filmreihe hinzufügen …', () => collectionPicker([ref.id])],
      item?.collectionID && ['Aus Filmreihe entfernen', () => removeFromCollection(ref.id)],
      cover('Cover festlegen …', { type: 'item', id: ref.id }),
      removeCover,
    ],
    episode: () => [
      ['Details bearbeiten …', () => editDialog(ref.id)],
      item && cover('Staffel-Cover festlegen …', { type: 'season', id: item.seasonID }),
    ],
    season: () => [cover('Staffel-Cover festlegen …', { type: 'season', id: ref.id }), removeCover],
    series: () => [['Umbenennen …', () => rename('series', ref.id)], cover('Serien-Cover festlegen …', { type: 'series', id: ref.id }), removeCover],
    collection: () => [
      ['Umbenennen …', () => rename('collection', ref.id)],
      cover('Filmreihen-Cover festlegen …', { type: 'collection', id: ref.id }),
      removeCover,
      ['Filmreihe auflösen', () => dissolveCollection(ref.id)],
    ],
  }[ref.type]();

  actionMenu(ref.type === 'episode' ? `${info.title} – ${info.subtitle}` : info.title, [
    ['Abspielen', () => playRef(ref)],
    null,
    videos.every(isFinished)
      ? ['Als ungesehen markieren', () => markUnwatched(ids)]
      : ['Als gesehen markieren', () => markWatched(ids)],
    ...specific,
    null,
    ['Speichermedium ändern …', () => changeMedium(ids, info.title)],
    ['Aus Mediathek entfernen …', () => confirmRemove(ids, info.title), { danger: true }],
  ]);
}
