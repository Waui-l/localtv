// Kleine Oberflächen-Bausteine: Elemente, Symbole, Dialoge, Menüs.

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style') el.style.cssText = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key.startsWith('data-') || key.startsWith('aria-') || key === 'role' || key === 'list') el.setAttribute(key, value);
    else el[key] = value;
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

const PATHS = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  tv: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 3l4 4 4-4"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16M16 4v16M3 9h5M3 15h5M16 9h5M16 15h5"/>',
  grid: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/>',
  restart: '<path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5"/>',
  check: '<circle cx="12" cy="12" r="10" fill="currentColor" stroke="none"/><path d="M7.5 12.5l3 3 6-6.5" stroke="#000"/>',
  circle: '<circle cx="12" cy="12" r="9.5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  drive: '<path d="M3 14l2.5-9h13L21 14v5H3zM3 14h18M7 16.8h.1"/>',
  airplay: '<path d="M6 17H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2"/><path d="M12 14l5 6H7z" fill="currentColor"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
};

export function icon(name, size = 20) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return span;
}

// ---- Dialoge ----

const stack = [];
export const closeTopSheet = () => {
  const top = stack.at(-1);
  if (top && !top.locked) top();
};
export const sheetOpen = () => stack.length > 0;

export function sheet(content, { top = false, dismissable = true, onClose } = {}) {
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, content);
  const backdrop = h('div', { class: `backdrop${top ? ' top' : ''}` }, panel);
  let downOnBackdrop = false;
  const close = () => {
    const i = stack.indexOf(close);
    if (i < 0) return;
    stack.splice(i, 1);
    backdrop.remove();
    onClose?.();
  };
  backdrop.addEventListener('pointerdown', e => { downOnBackdrop = e.target === backdrop; });
  backdrop.addEventListener('click', e => { if (dismissable && downOnBackdrop && e.target === backdrop) close(); });
  if (!dismissable) close.locked = true;
  stack.push(close);
  document.getElementById('overlays').append(backdrop);
  return close;
}

export function confirmDialog({ title, message, ok = 'OK', danger = false }) {
  return new Promise(resolve => {
    let answer = false;
    const close = sheet([
      h('h2', null, title),
      message && h('p', { class: 'dim' }, message),
      h('div', { class: 'buttons' },
        h('button', { class: 'btn', onclick: () => close() }, 'Abbrechen'),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => { answer = true; close(); } }, ok)),
    ], { onClose: () => resolve(answer) });
  });
}

export function alertDialog(title, message, extra = [], cancel = extra.length ? 'Abbrechen' : 'OK') {
  const close = sheet([
    h('h2', null, title),
    message && h('p', { class: 'dim' }, message),
    h('div', { class: 'buttons' }, extra.map(([label, run]) =>
      h('button', { class: 'btn primary', onclick: () => { close(); run(); } }, label)),
      h('button', { class: 'btn', onclick: () => close() }, cancel)),
  ]);
  return close;
}

export function promptDialog({ title, message, value = '', placeholder = '', ok = 'OK', suggestions = [] }) {
  return new Promise(resolve => {
    let answer = null;
    const input = h('input', { type: 'text', value, placeholder, autocomplete: 'off', list: 'suggestions' });
    const form = h('form', {
      onsubmit: e => {
        e.preventDefault();
        if (!input.value.trim()) return;
        answer = input.value.trim();
        close();
      },
    },
    h('h2', null, title),
    message && h('p', { class: 'dim' }, message),
    input,
    h('datalist', { id: 'suggestions' }, suggestions.map(s => h('option', { value: s }))),
    suggestions.length > 0 && h('div', { class: 'chips' }, suggestions.map(s =>
      h('button', { type: 'button', class: 'chip', onclick: () => { answer = s; close(); } }, s))),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Abbrechen'),
      h('button', { type: 'submit', class: 'btn primary' }, ok)));
    const close = sheet(form, { top: true, onClose: () => resolve(answer) });
    input.focus();
  });
}

/** Aktionsmenü. items: [label, run, {danger}] oder null als Trenner; run darf eine weitere Liste zurückgeben. */
export function actionMenu(title, items) {
  const close = sheet([
    h('h3', null, title),
    h('div', { class: 'menu' }, items.filter(x => x !== false).map(item => item === null
      ? h('hr')
      : h('button', {
        class: `menu-item${item[2]?.danger ? ' danger' : ''}`,
        onclick: () => { close(); item[1](); },
      }, item[0]))),
    h('button', { class: 'btn wide', onclick: () => close() }, 'Abbrechen'),
  ]);
}

export function toast(message) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const el = h('div', { class: 'toast' }, message);
  document.getElementById('overlays').append(el);
  setTimeout(() => el.remove(), 3500);
}

/** Tippen öffnet, langes Drücken bzw. Rechtsklick zeigt das Menü. */
export function pressable(el, tap, menu) {
  let timer = null;
  let long = false;
  let x = 0;
  let y = 0;
  const cancel = () => clearTimeout(timer);
  el.addEventListener('pointerdown', e => {
    long = false;
    [x, y] = [e.clientX, e.clientY];
    if (menu && e.button === 0) timer = setTimeout(() => { long = true; menu(); }, 500);
  });
  el.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, cancel);
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    cancel();
    if (menu && !long) { long = true; menu(); }
  });
  el.addEventListener('click', e => {
    if (long) { long = false; e.preventDefault(); return; }
    tap?.(e);
  });
  return el;
}

/** Öffnet die Dateiauswahl. Muss direkt aus einem Tipp heraus aufgerufen werden. */
export function pickFiles({ accept, multiple = true, directory = false } = {}) {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', class: 'file-input', multiple });
    if (accept) input.accept = accept;
    if (directory) input.webkitdirectory = true;
    const done = files => { input.remove(); resolve(files); };
    input.addEventListener('change', () => done([...input.files]));
    input.addEventListener('cancel', () => done([]));
    document.body.append(input);
    input.click();
  });
}

export const VIDEO_TYPES = 'video/*,.mp4,.m4v,.mov,.mkv,.avi,.webm';
