// Start, Seitenaufbau (Seitenleiste oder Tab-Leiste) und Tastatur.
import { load, state, subscribe } from './state.js';
import { back, go, nav, onRender, pageKey, render } from './router.js';
import { closeTopSheet, h, icon, sheetOpen } from './dom.js';
import { gridPage, homePage, searchPage, searchResults } from './views.js';
import { collectionPage, moviePage, seriesPage } from './detail.js';
import { addPage, pendingCount, startAnalysis } from './add.js';
import { settingsPage } from './settings.js';
import { closePlayer, playerOpen } from './player.js';

const NAV = [
  ['home', 'Startseite', 'home'], ['series', 'Serien', 'tv'], ['movies', 'Filme', 'film'],
  ['library', 'Mediathek', 'grid'], ['add', 'Hinzufügen', 'plus'], ['settings', 'Einstellungen', 'settings'],
];
const wideQuery = matchMedia('(min-width: 700px) and (min-height: 500px)');
const scrolls = new Map();
let shell = null;

function typing(value) {
  nav.query = value;
  if (!value) {
    if (nav.section === 'search') go(nav.previous);
  } else if (nav.section !== 'search' || nav.stack.length) go('search');
  else shell.content.querySelector('.results')?.replaceWith(searchResults());
}

function buildShell(wide) {
  const content = h('main', { class: 'content' });
  const buttons = new Map(NAV.filter(([key]) => wide || key !== 'settings').map(([key, label, symbol]) => [key,
    h('button', { class: 'nav-item', onclick: () => go(key) },
      icon(symbol, wide ? 20 : 24), h('span', null, label),
      key === 'add' && h('b', { class: 'count', hidden: true }))]));
  const search = wide && h('input', {
    type: 'search', placeholder: 'Suchen', autocomplete: 'off', value: nav.query, oninput: e => typing(e.target.value),
  });
  const root = wide
    ? h('div', { class: 'shell wide' },
      h('aside', { class: 'sidebar' }, h('div', { class: 'search-box' }, icon('search', 16), search),
        h('nav', null, [...buttons.values()])), content)
    : h('div', { class: 'shell narrow' }, content, h('nav', { class: 'tabbar' }, [...buttons.values()]));
  document.getElementById('app').replaceChildren(root);
  shell = { wide, content, buttons, search, key: null };
}

function page() {
  const top = nav.stack.at(-1);
  if (top) return { movie: moviePage, series: seriesPage, collection: collectionPage }[top.type](top.id);
  switch (nav.section) {
    case 'home': return homePage();
    case 'add': return addPage();
    case 'settings': return settingsPage();
    case 'search': return searchPage(!shell.wide);
    default: return gridPage(nav.section);
  }
}

function draw() {
  if (!shell || shell.wide !== wideQuery.matches) buildShell(wideQuery.matches);
  const { content, buttons, search } = shell;
  document.documentElement.classList.toggle('wide-covers', state.prefs.coverStyle === 'wide');
  if (shell.key) {
    scrolls.set(shell.key, {
      top: content.scrollTop,
      rows: [...content.querySelectorAll('[data-scroll]')].map(el => [el.dataset.scroll, el.scrollLeft]),
    });
  }
  const key = pageKey();
  if (nav.fresh) scrolls.delete(key);
  nav.fresh = false;
  const nodes = page();
  if (!nodes) { // Eintrag wurde gelöscht oder zusammengeführt
    nav.stack.pop();
    return draw();
  }
  const sameSearch = key === 'search' && shell.key === 'search';
  content.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
  shell.key = key;
  const saved = scrolls.get(key);
  content.scrollTop = saved?.top ?? 0;
  for (const [name, left] of saved?.rows ?? []) {
    const row = content.querySelector(`[data-scroll="${CSS.escape(name)}"]`);
    if (row) row.scrollLeft = left;
  }
  for (const [name, button] of buttons) button.classList.toggle('on', name === nav.section);
  const count = buttons.get('add').querySelector('.count');
  count.textContent = pendingCount();
  count.hidden = !pendingCount();
  if (search && search.value !== nav.query) search.value = nav.query;
  if (search && nav.section !== 'search') { search.value = ''; nav.query = ''; }
  if (!shell.wide && key === 'search' && !sameSearch && !nav.query) content.querySelector('.search-input')?.focus();
}

/** iPadOS legt im Fenstermodus die Fensterknöpfe oben links über den Inhalt. */
function detectWindowed() {
  const iPad = navigator.maxTouchPoints > 1 && /iPad|Macintosh/.test(navigator.userAgent);
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const [short, long] = [screen.width, screen.height].sort((a, b) => a - b);
  const full = (innerWidth >= short - 1 && innerHeight >= long - 40) || (innerWidth >= long - 1 && innerHeight >= short - 40);
  document.documentElement.classList.toggle('ipad-windowed', iPad && standalone && !full);
}

addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
    e.preventDefault();
    if (shell.search) shell.search.focus();
    else go('search');
    return;
  }
  if (e.key !== 'Escape') return;
  if (sheetOpen()) closeTopSheet();
  else if (playerOpen()) closePlayer();
  else if (nav.section === 'search' && !nav.stack.length) {
    nav.query = '';
    go(nav.previous);
  } else if (nav.stack.length) back();
});

addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', e => {
  const files = [...(e.dataTransfer?.files ?? [])];
  if (!files.length) return;
  e.preventDefault();
  startAnalysis(files);
});

async function start() {
  detectWindowed();
  addEventListener('resize', detectWindowed);
  try {
    await load();
  } catch (e) {
    document.getElementById('app').textContent = `Die Mediathek konnte nicht geladen werden: ${e.message}`;
    return;
  }
  onRender(draw);
  subscribe(() => { if (!playerOpen()) render(); });
  wideQuery.addEventListener('change', () => render());
  render();
  navigator.storage?.persist?.();
  navigator.serviceWorker?.register('./sw.js').catch(e => console.warn(e));
}

start();
