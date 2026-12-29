// Einstellungen.
import {
  catalog, mediaList, resetHistory, setMedium, setPref, state, storageInfo,
} from './state.js';
import { confirmDialog, h, promptDialog } from './dom.js';
import { changeMedium, connect, formatBytes, loadList, saveList } from './actions.js';
import { header } from './views.js';

export const VERSION = '1.1';

export const deviceName = () => {
  if (/iPhone/.test(navigator.userAgent)) return 'iPhone';
  if (/iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) return 'iPad';
  return 'Gerät';
};

const row = (label, control) => h('label', { class: 'setting' }, h('span', null, label), control);

const toggle = (label, key) => row(label, h('input', {
  type: 'checkbox', class: 'switch', checked: state.prefs[key], onchange: e => setPref(key, e.target.checked),
}));

const choice = (label, key, values, format) => row(label, h('select', {
  onchange: e => setPref(key, Number(e.target.value)),
}, values.map(v => h('option', { value: v, selected: state.prefs[key] === v }, format(v)))));

const section = (title, ...children) => h('section', { class: 'panel' }, h('h2', null, title), children);

function mediumRow(medium) {
  const count = medium.items.length === 1 ? '1 Video' : `${medium.items.length} Videos`;
  const ids = medium.items.map(i => i.id);
  const status = medium.name === null
    ? [count, formatBytes(medium.bytes), medium.connected < medium.items.length && `${medium.items.length - medium.connected} fehlen`].filter(Boolean).join(' · ')
    : `${count} · ${medium.connected ? `${medium.connected} verbunden` : 'nicht verbunden'}`;
  return h('div', { class: 'medium' },
    h('div', null, h('strong', null, medium.name ?? `In der App auf diesem ${deviceName()}`), h('span', { class: 'dim small' }, status)),
    h('div', { class: 'medium-actions' },
      medium.name !== null && h('button', {
        class: 'btn small',
        onclick: async () => {
          const name = await promptDialog({ title: 'Speichermedium umbenennen', value: medium.name });
          if (name) setMedium(ids, name);
        },
      }, 'Umbenennen'),
      ids.length > 0 && h('button', {
        class: 'btn small', onclick: () => changeMedium(ids, medium.name ?? 'App'),
      }, 'Speichermedium ändern …')));
}

function storagePanel() {
  const line = h('p', { class: 'dim' }, 'Wird ermittelt …');
  const note = h('p', { class: 'dim small' });
  storageInfo().then(({ usage, quota, persisted }) => {
    line.textContent = quota ? `${formatBytes(usage)} belegt, bis zu ${formatBytes(quota)} für die App möglich.` : 'Keine Angabe vom System.';
    note.textContent = persisted
      ? 'Der Speicher ist als dauerhaft markiert.'
      : 'Das System hat den Speicher noch nicht als dauerhaft markiert. In der installierten App passiert das in der Regel automatisch.';
  });
  return section('Speicher', line, note);
}

export function settingsPage() {
  const media = mediaList();
  return [
    header('Einstellungen', { top: false }),
    section('Wiedergabe',
      toggle('Nächstes Video automatisch abspielen', 'autoplay'),
      choice('Countdown vor dem nächsten Video', 'countdown', [5, 10, 15, 20, 30], v => `${v} s`),
      choice('Film gilt als gesehen in den letzten', 'finishMovieMin', [1, 2, 5, 10, 15, 20], v => `${v} Min.`),
      choice('Folge gilt als gesehen in den letzten', 'finishEpisodeSec', [10, 30, 60, 90, 120], v => `${v} s`),
      choice('Beim Fortsetzen zurückspringen', 'rewind', [0, 5, 10, 15, 30], v => (v ? `${v} s` : 'Aus')),
      toggle('Bildschirm während der Wiedergabe wach halten', 'keepAwake')),
    // kein <label>: ein Tipp auf den Text würde sonst den ersten Knopf auslösen
    section('Darstellung', h('div', { class: 'setting' }, h('span', null, 'Cover-Format'),
      h('div', { class: 'segmented' }, [['poster', 'Poster'], ['wide', '16:9']].map(([v, label]) =>
        h('button', { class: state.prefs.coverStyle === v ? 'on' : '', onclick: () => setPref('coverStyle', v) }, label))))),
    section('Speichermedien',
      media.filter(m => m.name !== null || m.items.length).map(mediumRow),
      media.length === 1 && media[0].items.length === 0 && h('p', { class: 'dim' }, 'Noch keine Videos.'),
      (media.length > 1 || media[0].connected < media[0].items.length) && h('div', { class: 'buttons left' },
        h('button', { class: 'btn', onclick: () => connect() }, 'Dateien verbinden'),
        h('button', { class: 'btn', onclick: () => connect({ directory: true }) }, 'Ordner verbinden')),
      h('p', { class: 'dim small' }, 'iOS erlaubt Web-Apps keinen dauerhaften Zugriff auf USB-Sticks. Videos auf einem Speichermedium verbindest du nach jedem Neustart der App einmal; Cover und Fortschritt bleiben erhalten.')),
    storagePanel(),
    section('Medienliste',
      h('p', { class: 'dim small' }, 'Eine Datei mit allen Titeln, Serien, Staffeln, Filmreihen, Covern und deinem Fortschritt, aber ohne die Videos. Damit richtest du die App auf einem anderen Gerät oder nach dem Löschen wieder ein. Bei Updates bleibt die Mediathek von selbst erhalten.'),
      h('div', { class: 'buttons left' },
        h('button', { class: 'btn', disabled: catalog().data.items.length === 0, onclick: saveList }, 'Exportieren …'),
        h('button', { class: 'btn', onclick: loadList }, 'Importieren …'))),
    section('Mediathek',
      h('p', { class: 'dim' }, `${catalog().data.items.length} Videos · ${catalog().data.series.length} Serien · ${catalog().data.collections.length} Filmreihen`),
      h('button', {
        class: 'btn danger', onclick: async () => {
          if (await confirmDialog({ title: 'Wiedergabeverlauf zurücksetzen?', message: 'Alle Fortschritte und „gesehen“-Markierungen werden gelöscht.', ok: 'Zurücksetzen', danger: true })) resetHistory();
        },
      }, 'Wiedergabeverlauf zurücksetzen …')),
    section('Info',
      h('p', null, `Local TV ${VERSION} (Web-App)`),
      h('p', { class: 'dim small' }, 'Videos und Fortschritt liegen nur auf diesem Gerät. Wenn du das Symbol vom Home-Bildschirm löschst, werden sie mitgelöscht.')),
  ];
}
