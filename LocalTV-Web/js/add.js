// Bereich „Hinzufügen“: auswählen, prüfen, einordnen, übernehmen.
import { compareNames } from './catalog.js';
import { cleanName, guessSeason, seasonOfFolder } from './naming.js';
import { analyze, catalog, commitImport, mediaList, state } from './state.js';
import { alertDialog, h, icon, pickFiles, promptDialog, toast, VIDEO_TYPES } from './dom.js';
import { go, nav, render } from './router.js';
import { enoughSpace, formatBytes, runWithProgress } from './actions.js';
import { header, installHint } from './views.js';

let pending = []; // noch nicht übernommene Videos
let busy = null; // Text während der Prüfung
let report = null; // Ergebnis der letzten Aktion
let keepOn = null; // Name des Speichermediums, null = in der App speichern
const opened = new Set(); // Serienordner, deren einzelne Folgen aufgeklappt sind

export const pendingCount = () => pending.length;

const plural = n => (n === 1 ? '1 Video' : `${n} Videos`);

export async function startAnalysis(files, options) {
  if (nav.section !== 'add' || nav.stack.length) go('add');
  if (busy) return;
  report = null;
  busy = 'Prüfe Dateien …';
  render();
  try {
    const result = await analyze(files, (n, total, name) => {
      busy = `Prüfe ${n} von ${total}: ${name}`;
      const line = document.querySelector('.busy');
      if (line) line.textContent = busy;
    }, options);
    const waiting = new Set(pending.map(e => `${e.file.name}|${e.file.size}`));
    const fresh = result.entries.filter(e => !waiting.has(`${e.file.name}|${e.file.size}`));
    // Ordner, die nicht „Staffel x“ heißen: Zahl aus dem Namen vorschlagen, sonst bleibt das Feld leer.
    for (const e of fresh) if (e.folder?.sub != null) e.season ??= guessSeason(e.folder.sub);
    pending.push(...fresh);
    pending.sort((a, b) => compareNames(a.file.name, b.file.name));
    const notes = [];
    if (result.reconnected) notes.push(`${plural(result.reconnected)} wieder verbunden.`);
    if (result.duplicates.length) notes.push(`Schon vorhanden: ${result.duplicates.join(', ')}`);
    if (result.unplayable.length) notes.push(`Nicht abspielbar und übersprungen: ${result.unplayable.join(', ')}`);
    if (!fresh.length && !notes.length) notes.push('Keine Videodateien gefunden.');
    report = notes.join('\n') || null;
  } catch (e) {
    alertDialog('Das hat nicht geklappt', e.message);
  } finally {
    busy = null;
    render();
  }
}

function pick(directory, options) {
  pickFiles({ directory, accept: directory ? '' : VIDEO_TYPES }).then(files => { if (files.length) startAnalysis(files, options); });
}

const loose = () => pending.filter(e => !e.folder);

async function allAsSeries() {
  const entries = loose();
  const first = entries[0];
  const name = await promptDialog({
    title: 'Alle als Serie', placeholder: 'Name der Serie', value: first.series || first.title || '',
    suggestions: catalog().data.series.map(s => s.name),
  });
  if (!name) return;
  entries.forEach((e, i) => Object.assign(e, {
    kind: 'episode', series: name, season: e.season ?? 1, episode: e.episode ?? i + 1, title: '',
  }));
  render();
}

function allAsMovies() {
  loose().forEach(e => Object.assign(e, {
    kind: 'movie', title: e.title || cleanName(e.file.name.replace(/\.[^.]+$/, '')),
  }));
  render();
}

function card(entry) {
  const field = (label, key, type = 'text', list) => h('label', { class: 'field' }, h('span', null, label),
    h('input', {
      type, list, value: entry[key] ?? '', autocomplete: 'off', inputMode: type === 'number' ? 'numeric' : 'text',
      oninput: e => { entry[key] = type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value; },
    }));
  const kind = (value, label) => h('button', {
    class: entry.kind === value ? 'on' : '',
    onclick: () => {
      entry.kind = value;
      const name = cleanName(entry.file.name.replace(/\.[^.]+$/, ''));
      if (value === 'movie') entry.title ||= name;
      else {
        entry.series ||= entry.title || name;
        entry.season ??= 1;
        entry.title = '';
      }
      render();
    },
  }, label);
  return h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('div', { class: 'file' }, h('strong', null, entry.file.name), h('span', { class: 'dim small' }, entry.known ? 'Schon in der Mediathek, wird nur einsortiert' : formatBytes(entry.file.size))),
      h('button', { class: 'plain', 'aria-label': 'Nicht hinzufügen', onclick: () => { pending = pending.filter(e => e !== entry); render(); } }, '✕')),
    h('div', { class: 'segmented' }, kind('movie', 'Film'), kind('episode', 'Folge')),
    entry.kind === 'movie'
      ? h('div', { class: 'two' }, field('Titel', 'title'), field('Filmreihe (optional)', 'collection', 'text', 'collection-names'))
      : [field('Serie', 'series', 'text', 'series-names'), h('div', { class: 'two' }, field('Staffel', 'season', 'number'), field('Folge', 'episode', 'number')),
        field('Titel (optional)', 'title')]);
}

/** Ein Serienordner: Name der Serie und zu jedem Unterordner die Staffel. */
function seriesPanel(dir, entries) {
  const count = entries.length === 1 ? '1 Folge' : `${entries.length} Folgen`;
  const folders = new Map();
  for (const e of entries) (folders.get(e.folder.sub) ?? folders.set(e.folder.sub, []).get(e.folder.sub)).push(e);
  const names = [...folders.keys()].sort((a, b) => (a == null) - (b == null) || compareNames(a ?? '', b ?? ''));
  const mixed = new Set(entries.map(e => e.series)).size > 1;

  const row = sub => {
    const list = folders.get(sub);
    const seasons = new Set(list.map(e => e.season));
    const season = seasons.size === 1 ? list[0].season : null;
    const known = sub != null && seasonOfFolder(sub) != null;
    const note = h('span', { class: 'dim small' });
    const input = h('input', {
      type: 'number', inputMode: 'numeric', min: 0, max: 99, value: season ?? '', placeholder: seasons.size > 1 ? 'je Datei' : '?',
      'aria-label': `Staffel für ${sub ?? 'Dateien ohne Unterordner'}`,
      oninput: e => {
        const value = e.target.value === '' ? null : Math.max(0, Math.trunc(Number(e.target.value)));
        list.forEach(x => { x.season = value; });
        describe();
      },
    });
    const describe = () => {
      const open = list.some(e => e.kind === 'episode' && e.season == null);
      const amount = list.length === 1 ? '1 Folge' : `${list.length} Folgen`;
      note.textContent = open ? `${amount} · Welche Staffel ist das?` : !known && sub != null ? `${amount} · Bitte Staffel prüfen` : amount;
      line.classList.toggle('open', open);
    };
    const line = h('label', { class: 'folder' },
      h('span', { class: 'file' }, h('strong', null, sub ?? (names.length > 1 ? 'Direkt im Ordner' : 'Ohne Unterordner')), note),
      h('span', { class: 'folder-season' }, 'Staffel', input));
    describe();
    return line;
  };

  const details = h('details', { open: opened.has(dir) }, h('summary', null, 'Einzelne Folgen ansehen'));
  const fill = () => {
    if (details.children.length > 1) return;
    const sorted = [...entries].sort((a, b) => compareNames(a.folder.sub ?? '', b.folder.sub ?? '') || compareNames(a.file.name, b.file.name));
    details.append(h('div', { class: 'cards' }, sorted.map(card)));
  };
  if (opened.has(dir)) fill();
  details.addEventListener('toggle', () => {
    if (details.open) { opened.add(dir); fill(); } else opened.delete(dir);
  });

  return h('div', { class: 'panel series-folder' },
    h('div', { class: 'card-head' },
      h('label', { class: 'field' }, h('span', null, `Serie · ${count}`),
        h('input', {
          type: 'text', list: 'series-names', autocomplete: 'off', value: mixed ? '' : entries[0].series, placeholder: mixed ? 'Verschiedene' : 'Name der Serie',
          oninput: e => { entries.forEach(x => { x.series = e.target.value; }); },
        })),
      h('button', {
        class: 'plain', 'aria-label': 'Serie nicht hinzufügen',
        onclick: () => { pending = pending.filter(e => !entries.includes(e)); render(); },
      }, '✕')),
    names.map(row),
    h('p', { class: 'dim small' }, 'Staffel 0 = Specials'),
    details);
}

function seriesPanels() {
  const dirs = new Map();
  for (const e of pending) if (e.folder) (dirs.get(e.folder.dir) ?? dirs.set(e.folder.dir, []).get(e.folder.dir)).push(e);
  return [...dirs].sort(([a], [b]) => compareNames(a, b)).map(([dir, entries]) => seriesPanel(dir, entries));
}

/** Folgen ohne Staffelangabe: erst nachfragen, statt sie irgendwo einzusortieren. */
function seasonMissing() {
  const open = pending.filter(e => e.kind === 'episode' && e.season == null);
  if (!open.length) return false;
  const names = [...new Set(open.map(e => (e.folder?.sub != null ? `„${e.folder.sub}“` : `„${e.file.name}“`)))];
  const more = names.length > 4 ? ` und ${names.length - 4} weitere` : '';
  alertDialog('Welche Staffel?', `Trage noch die Staffel ein für: ${names.slice(0, 4).join(', ')}${more}.`);
  document.querySelector('.folder.open')?.scrollIntoView({ block: 'center' });
  return true;
}

async function doImport() {
  if (seasonMissing()) return;
  const medium = keepOn === null ? null : keepOn.trim() || 'USB-Stick';
  const entries = [...pending];
  const sorted = entries.filter(e => e.known);
  if (!medium && !await enoughSpace(entries.reduce((sum, e) => sum + (e.known ? 0 : e.file.size), 0))) return;
  const before = state.lib.items.length;
  const count = await runWithProgress(medium ? 'Videos hinzufügen' : 'Videos in die App kopieren',
    (progress, signal) => commitImport(entries, medium, progress, signal));
  const added = state.lib.items.slice(before);
  pending = pending.filter(e => !sorted.includes(e) && !added.some(i => i.fileName === e.file.name && i.size === e.file.size));
  if (added.length || sorted.length) {
    report = [added.length && `${plural(added.length)} hinzugefügt.`, sorted.length && `${plural(sorted.length)} neu einsortiert.`].filter(Boolean).join(' ');
    toast(report);
  }
  if (count != null && !pending.length) keepOn = null;
  render();
}

function reviewList() {
  const names = mediaList().filter(m => m.name).map(m => m.name);
  const radio = (label, checked, choose) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: 'target', checked, onchange: () => { choose(); render(); } }), h('span', null, label));
  const single = loose();
  const all = single.length < pending.length ? 'Übrige' : 'Alle';
  const onlySorting = pending.every(e => e.known);
  return [
    h('div', { class: 'toolbar' },
      h('button', { class: 'btn small', onclick: () => { pending = []; render(); } }, 'Liste leeren')),
    h('datalist', { id: 'series-names' }, catalog().data.series.map(s => h('option', { value: s.name }))),
    h('datalist', { id: 'collection-names' }, catalog().data.collections.map(c => h('option', { value: c.name }))),
    seriesPanels(),
    single.length > 0 && h('div', { class: 'toolbar' },
      h('button', { class: 'btn small', onclick: allAsSeries }, `${all} als Serie …`),
      h('button', { class: 'btn small', onclick: allAsMovies }, `${all} als Filme`)),
    single.length > 0 && h('div', { class: 'cards' }, single.map(card)),
    !onlySorting && h('div', { class: 'panel' },
      h('h2', null, 'Speicherort'),
      radio('In die App kopieren (immer verfügbar)', keepOn === null, () => { keepOn = null; }),
      radio('Auf dem Speichermedium lassen (kein Platz belegt, vor dem Abspielen verbinden)', keepOn !== null, () => { keepOn = names[0] ?? 'USB-Stick'; }),
      keepOn !== null && h('label', { class: 'field' }, h('span', null, 'Name des Speichermediums'),
        h('input', { type: 'text', value: keepOn, autocomplete: 'off', oninput: e => { keepOn = e.target.value; } }))),
    h('button', { class: 'btn primary wide big', onclick: doImport }, `${plural(pending.length)} ${onlySorting ? 'einsortieren' : 'hinzufügen'}`),
  ];
}

export function addPage() {
  return [
    header('Hinzufügen'),
    installHint(),
    h('div', { class: 'pick' },
      h('button', { class: 'btn primary big', onclick: () => pick(false) }, icon('plus'), 'Dateien wählen'),
      h('button', { class: 'btn big', onclick: () => pick(true, { seriesFolder: true }) }, icon('tv'), 'Serienordner wählen'),
      h('button', { class: 'btn big', onclick: () => pick(true) }, icon('drive'), 'Ordner wählen')),
    h('p', { class: 'dim small pad' }, 'Beim Serienordner ist der Ordnername die Serie, jeder Unterordner eine Staffel („Staffel 1“, „Staffel 2“ …). Heißt einer anders, fragt die App nach. Auch ein Ordner mit mehreren Serienordnern geht.'),
    h('p', { class: 'dim small pad' }, 'MP4, M4V und MOV (H.264 oder HEVC). MKV und AVI kann iOS nicht abspielen. Wähle aus der Dateien-App statt aus der Fotomediathek, damit das Original unverändert bleibt.'),
    busy && h('p', { class: 'busy pad' }, busy),
    report && h('div', { class: 'hint' }, h('p', null, report)),
    pending.length > 0 && reviewList(),
  ];
}
