// Bereich „Hinzufügen“: auswählen, prüfen, einordnen, übernehmen.
import { compareNames } from './catalog.js';
import { cleanName } from './naming.js';
import { analyze, catalog, commitImport, mediaList, state, storageInfo } from './state.js';
import { alertDialog, h, icon, pickFiles, promptDialog, toast, VIDEO_TYPES } from './dom.js';
import { go, nav, render } from './router.js';
import { runWithProgress } from './actions.js';
import { header, installHint } from './views.js';

let pending = []; // noch nicht übernommene Videos
let busy = null; // Text während der Prüfung
let report = null; // Ergebnis der letzten Aktion
let keepOn = null; // Name des Speichermediums, null = in der App speichern

export const pendingCount = () => pending.length;
export const formatBytes = n => (n >= 1e9
  ? `${(n / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`
  : `${Math.max(1, Math.round(n / 1e6))} MB`);

const plural = n => (n === 1 ? '1 Video' : `${n} Videos`);

export async function startAnalysis(files) {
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
    });
    const waiting = new Set(pending.map(e => `${e.file.name}|${e.file.size}`));
    const fresh = result.entries.filter(e => !waiting.has(`${e.file.name}|${e.file.size}`));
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

function pick(directory) {
  pickFiles({ directory, accept: directory ? '' : VIDEO_TYPES }).then(files => { if (files.length) startAnalysis(files); });
}

async function allAsSeries() {
  const first = pending[0];
  const name = await promptDialog({
    title: 'Alle als Serie', placeholder: 'Name der Serie', value: first.series || first.title || '',
    suggestions: catalog().data.series.map(s => s.name),
  });
  if (!name) return;
  pending.forEach((e, i) => Object.assign(e, {
    kind: 'episode', series: name, season: e.season ?? 1, episode: e.episode ?? i + 1, title: '',
  }));
  render();
}

function allAsMovies() {
  pending.forEach(e => Object.assign(e, {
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
      h('div', { class: 'file' }, h('strong', null, entry.file.name), h('span', { class: 'dim small' }, formatBytes(entry.file.size))),
      h('button', { class: 'plain', 'aria-label': 'Nicht hinzufügen', onclick: () => { pending = pending.filter(e => e !== entry); render(); } }, '✕')),
    h('div', { class: 'segmented' }, kind('movie', 'Film'), kind('episode', 'Folge')),
    entry.kind === 'movie'
      ? h('div', { class: 'two' }, field('Titel', 'title'), field('Filmreihe (optional)', 'collection', 'text', 'collection-names'))
      : [field('Serie', 'series', 'text', 'series-names'), h('div', { class: 'two' }, field('Staffel', 'season', 'number'), field('Folge', 'episode', 'number'))]);
}

async function doImport() {
  const medium = keepOn === null ? null : keepOn.trim() || 'USB-Stick';
  const entries = [...pending];
  if (!medium) {
    const { usage, quota } = await storageInfo();
    const need = entries.reduce((sum, e) => sum + e.file.size, 0);
    if (quota && need > quota - usage) {
      alertDialog('Nicht genug Speicherplatz', `Benötigt: ${formatBytes(need)}, frei für die App: ${formatBytes(quota - usage)}.`);
      return;
    }
  }
  const before = state.lib.items.length;
  const count = await runWithProgress(medium ? 'Videos hinzufügen' : 'Videos in die App kopieren',
    (progress, signal) => commitImport(entries, medium, progress, signal));
  const added = state.lib.items.slice(before);
  pending = pending.filter(e => !added.some(i => i.fileName === e.file.name && i.size === e.file.size));
  if (added.length) {
    report = `${plural(added.length)} hinzugefügt.`;
    toast(report);
  }
  if (count != null && !pending.length) keepOn = null;
  render();
}

function reviewList() {
  const names = mediaList().filter(m => m.name).map(m => m.name);
  const radio = (label, checked, choose) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: 'target', checked, onchange: () => { choose(); render(); } }), h('span', null, label));
  return [
    h('div', { class: 'toolbar' },
      h('button', { class: 'btn small', onclick: allAsSeries }, 'Alle als Serie …'),
      h('button', { class: 'btn small', onclick: allAsMovies }, 'Alle als Filme'),
      h('button', { class: 'btn small', onclick: () => { pending = []; render(); } }, 'Liste leeren')),
    h('datalist', { id: 'series-names' }, catalog().data.series.map(s => h('option', { value: s.name }))),
    h('datalist', { id: 'collection-names' }, catalog().data.collections.map(c => h('option', { value: c.name }))),
    h('div', { class: 'cards' }, pending.map(card)),
    h('div', { class: 'panel' },
      h('h2', null, 'Speicherort'),
      radio('In die App kopieren (immer verfügbar)', keepOn === null, () => { keepOn = null; }),
      radio('Auf dem Speichermedium lassen (kein Platz belegt, vor dem Abspielen verbinden)', keepOn !== null, () => { keepOn = names[0] ?? 'USB-Stick'; }),
      keepOn !== null && h('label', { class: 'field' }, h('span', null, 'Name des Speichermediums'),
        h('input', { type: 'text', value: keepOn, autocomplete: 'off', oninput: e => { keepOn = e.target.value; } }))),
    h('button', { class: 'btn primary wide big', onclick: doImport }, `${plural(pending.length)} hinzufügen`),
  ];
}

export function addPage() {
  return [
    header('Hinzufügen'),
    installHint(),
    h('div', { class: 'pick' },
      h('button', { class: 'btn primary big', onclick: () => pick(false) }, icon('plus'), 'Dateien wählen'),
      h('button', { class: 'btn big', onclick: () => pick(true) }, icon('drive'), 'Ordner wählen')),
    h('p', { class: 'dim small pad' }, 'MP4, M4V und MOV (H.264 oder HEVC). MKV und AVI kann iOS nicht abspielen. Wähle aus der Dateien-App statt aus der Fotomediathek, damit das Original unverändert bleibt.'),
    busy && h('p', { class: 'busy pad' }, busy),
    report && h('div', { class: 'hint' }, h('p', null, report)),
    pending.length > 0 && reviewList(),
  ];
}
