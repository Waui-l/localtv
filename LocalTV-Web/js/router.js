// Navigation: Bereich, Unterseiten und Auswahl. app.js meldet sich zum Zeichnen an.
import { sheetOpen, closeTopSheet } from './dom.js';
import { catalog } from './state.js';

export const nav = {
  section: 'home',
  stack: [],
  previous: 'home',
  fresh: false, // nächste Seite oben beginnen
  query: '',
  filter: 'all',
  seasonChoice: new Map(), // Serie -> gewählte Staffel
  selection: null, // Set während der Mehrfachauswahl
};

let renderer = () => {};
export const onRender = fn => { renderer = fn; };
export const render = () => renderer();
export const pageKey = () => {
  const top = nav.stack.at(-1);
  return top ? `${top.type}:${top.id}` : nav.section;
};

export function go(section) {
  if (section === 'search' && nav.section !== 'search') {
    nav.previous = nav.section; // Escape bzw. Leeren führt dorthin zurück
    nav.filter = nav.section === 'series' || nav.section === 'movies' ? nav.section : 'all';
  }
  nav.fresh = true;
  nav.section = section;
  nav.stack = [];
  nav.selection = null;
  render();
}

export function push(page) {
  nav.fresh = true;
  nav.stack.push(page);
  nav.selection = null;
  history.pushState({ depth: nav.stack.length }, '');
  render();
}

export const back = () => history.back();

addEventListener('popstate', () => {
  if (sheetOpen()) closeTopSheet();
  if (!nav.stack.length) return;
  nav.stack.pop();
  nav.selection = null;
  render();
});

export function open(ref) {
  const cat = catalog();
  if (ref.type === 'movie' || ref.type === 'collection' || ref.type === 'series') return push({ type: ref.type, id: ref.id });
  const seasonID = ref.type === 'season' ? ref.id : cat.items.get(ref.id)?.seasonID;
  const season = cat.seasonsByID.get(seasonID);
  if (!season) return;
  nav.seasonChoice.set(season.seriesID, season.id);
  push({ type: 'series', id: season.seriesID });
}
