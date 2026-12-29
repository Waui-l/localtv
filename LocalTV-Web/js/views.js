// Startseite, Übersichten, Suche und die gemeinsamen Kacheln.
import { Catalog, SORT_MODES, search, tileKey } from './catalog.js';
import { catalog, imageURL, isAvailable, offlineMedia, setPref, state, thumbURL } from './state.js';
import { h, icon, pressable } from './dom.js';
import { back, go, nav, open, render } from './router.js';
import { loadList, newCollection, playRef, refMenu } from './actions.js';
import { pendingCount } from './add.js';

export const wideCovers = () => state.prefs.coverStyle === 'wide';

export function art(coverKey, thumbItem, title, extra = []) {
  const url = imageURL(coverKey) ?? (wideCovers() ? thumbURL(thumbItem) : null);
  return h('div', { class: 'art' },
    url ? h('img', { src: url, alt: '', draggable: false }) : h('div', { class: 'ph' }, h('span', null, title)),
    extra);
}

export const progressBar = fraction => h('div', { class: 'progress' }, h('i', { style: `width:${Math.round(fraction * 100)}%` }));
export const mediumBadge = names => h('span', { class: 'badge' }, icon('drive', 12), names.join(', '));

export function tile(ref, { playButton = false, selecting = false } = {}) {
  const cat = catalog();
  const info = cat.baseInfo(ref);
  const videos = cat.videos(ref);
  const missing = offlineMedia(videos);
  const selectable = ref.type === 'movie';
  const selected = selecting && nav.selection.has(ref.id);
  const el = h('div', {
    class: `tile${videos.length && videos.every(v => !isAvailable(v)) ? ' offline' : ''}${selected ? ' selected' : ''}${selecting && !selectable ? ' disabled' : ''}`,
    role: 'button', tabIndex: 0, 'data-tile': tileKey(ref),
  },
  art(info.coverFile, videos[0], info.title, [
    info.progress != null && progressBar(info.progress),
    info.finished && info.progress == null && h('span', { class: 'done' }, icon('check', 20)),
    missing.length > 0 && mediumBadge(missing),
    selecting && selectable && h('span', { class: 'select-mark' }, icon(selected ? 'check' : 'circle', 24)),
    !selecting && h('button', {
      class: `tile-play${playButton ? ' always' : ''}`, 'aria-label': 'Abspielen',
      onclick: e => { e.stopPropagation(); playRef(ref); },
      onpointerdown: e => e.stopPropagation(),
    }, icon('play', 16)),
  ]),
  h('div', { class: 'name' }, info.title),
  h('div', { class: 'sub' }, info.subtitle));
  const tap = () => {
    if (!selecting) return open(ref);
    if (!selectable) return;
    selected ? nav.selection.delete(ref.id) : nav.selection.add(ref.id);
    render();
  };
  el.addEventListener('keydown', e => { if (e.key === 'Enter') tap(); });
  return pressable(el, tap, selecting ? null : () => refMenu(ref));
}

export function header(title, { actions = [], canGoBack = false, top = true } = {}) {
  return h('header', { class: 'page-head' },
    canGoBack && h('button', { class: 'back', onclick: back }, icon('back', 22), 'Zurück'),
    h('div', { class: 'head-row' },
      h('h1', null, title),
      h('div', { class: 'head-actions' },
        actions,
        top && h('button', { class: 'round only-narrow', 'aria-label': 'Suchen', onclick: () => go('search') }, icon('search')),
        top && h('button', { class: 'round only-narrow', 'aria-label': 'Einstellungen', onclick: () => go('settings') }, icon('settings')))));
}

function row(title, entries, options) {
  if (!entries.length) return null;
  return h('section', { class: 'row' },
    h('h2', null, title),
    h('div', { class: 'row-scroll', 'data-scroll': title }, entries.map(e => tile(e.tile, options))));
}

function emptyLibrary() {
  return h('div', { class: 'empty' },
    icon('tv', 56),
    h('h2', null, 'Noch keine Videos'),
    h('p', { class: 'dim' }, pendingCount() ? 'Unter „Hinzufügen“ warten Videos auf dich.' : 'Füge Filme und Serien aus der Dateien-App oder von einem USB-Stick hinzu.'),
    h('button', { class: 'btn primary', onclick: () => go('add') }, 'Videos hinzufügen'),
    h('button', { class: 'btn', onclick: loadList }, 'Medienliste importieren …'));
}

export function installHint() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const appleTouch = navigator.maxTouchPoints > 1 && /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  if (standalone || !appleTouch) return null;
  return h('div', { class: 'hint' },
    h('strong', null, 'Erst installieren'),
    h('p', null, 'Tippe auf Teilen und dann auf „Zum Home-Bildschirm“. Füge Videos erst in der installierten App hinzu: Safari und die App haben getrennte Speicher.'));
}

export function homePage() {
  const cat = catalog();
  return [
    header('Startseite'),
    installHint(),
    cat.data.items.length === 0 && emptyLibrary(),
    row('Weiterschauen', cat.continueWatching(), { playButton: true }),
    row('Erneut ansehen', cat.rewatch()),
    row('Neu hinzugefügt', cat.recentlyAdded(40)),
  ];
}

const SECTIONS = {
  series: { title: 'Serien', sort: 'sortSeries', entries: cat => cat.seriesSortables(), empty: 'Noch keine Serien' },
  movies: { title: 'Filme', sort: 'sortMovies', entries: cat => cat.movieSortables(), empty: 'Noch keine Filme' },
  library: { title: 'Mediathek', sort: 'sortLibrary', entries: cat => [...cat.seriesSortables(), ...cat.movieSortables()], empty: 'Noch keine Videos' },
};

export function gridPage(section) {
  const config = SECTIONS[section];
  const cat = catalog();
  const refs = Catalog.sorted(config.entries(cat), state.prefs[config.sort]);
  const selecting = nav.selection != null;
  const sort = h('select', { class: 'sort', 'aria-label': 'Sortierung', onchange: e => setPref(config.sort, e.target.value) },
    SORT_MODES.map(([value, label]) => h('option', { value, selected: state.prefs[config.sort] === value }, label)));
  const toggle = section !== 'series' && cat.allMovies.length > 1 && h('button', {
    class: 'btn small', onclick: () => { nav.selection = selecting ? null : new Set(); render(); },
  }, selecting ? 'Fertig' : 'Auswählen');
  return [
    header(config.title),
    refs.length > 0 && h('div', { class: 'toolbar' }, sort, toggle),
    selecting && h('div', { class: 'selection-bar' },
      h('span', null, nav.selection.size ? `${nav.selection.size} ausgewählt` : 'Filme antippen'),
      h('button', {
        class: 'btn primary small', disabled: nav.selection.size === 0,
        onclick: async () => { if (await newCollection([...nav.selection])) render(); },
      }, 'Filmreihe erstellen …')),
    refs.length ? h('div', { class: 'grid' }, refs.map(ref => tile(ref, { selecting })))
      : h('div', { class: 'empty' }, h('p', { class: 'dim' }, config.empty)),
  ];
}

// ---- Suche ----

const FILTERS = [['all', 'Alle'], ['series', 'Serien'], ['movies', 'Filme']];

export function searchResults() {
  const found = search(catalog(), nav.query);
  const counts = { all: found.series.length + found.movies.length, series: found.series.length, movies: found.movies.length };
  const group = (title, refs) => refs.length > 0 && h('section', null, h('h2', null, title), h('div', { class: 'grid' }, refs.map(ref => tile(ref))));
  return h('div', { class: 'results' },
    h('div', { class: 'segmented filter' }, FILTERS.map(([key, label]) => h('button', {
      class: nav.filter === key ? 'on' : '',
      onclick: e => { nav.filter = key; e.currentTarget.closest('.results').replaceWith(searchResults()); },
    }, `${label} (${counts[key]})`))),
    !nav.query.trim() && h('div', { class: 'empty' }, h('p', { class: 'dim' }, 'Suche nach Titel, Serie, Filmreihe oder Dateiname.')),
    nav.query.trim() && counts[nav.filter] === 0 && h('div', { class: 'empty' }, h('p', { class: 'dim' }, `Keine Treffer für „${nav.query.trim()}“.`)),
    nav.filter !== 'movies' && group('Serien', found.series),
    nav.filter !== 'series' && group('Filme', found.movies));
}

export function searchPage(isNarrow) {
  const input = isNarrow && h('input', {
    type: 'search', class: 'search-input', placeholder: 'Suchen', value: nav.query, autocomplete: 'off', enterKeyHint: 'search',
    oninput: e => {
      nav.query = e.target.value;
      e.target.closest('.content').querySelector('.results').replaceWith(searchResults());
    },
  });
  return [header('Suche', { top: false }), input, searchResults()];
}
