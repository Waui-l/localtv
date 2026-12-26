// Wiedergabe mit dem Standard-Videoplayer, Fortschritt und „Als Nächstes“.
import { T } from './catalog.js';
import { catalog, fileFor, imageURL, isAvailable, recordProgress, state, thumbURL } from './state.js';
import { typed } from './media.js';
import { h, icon } from './dom.js';
import { render } from './router.js';

let ui = null;
let session = null; // das laufende Video
let wakeLock = null;

export const playerOpen = () => session !== null;

function build() {
  const video = h('video', { controls: true });
  video.setAttribute('playsinline', '');
  video.setAttribute('x-webkit-airplay', 'allow');
  const headline = h('div', { class: 'headline' });
  const airplay = h('button', {
    class: 'round', hidden: true, 'aria-label': 'AirPlay', onclick: () => video.webkitShowPlaybackTargetPicker(),
  }, icon('airplay'));
  const tapPlay = h('button', { class: 'tap-play', hidden: true, 'aria-label': 'Abspielen', onclick: () => video.play() }, icon('play', 36));
  const card = h('div', { class: 'nextup', hidden: true });
  const root = document.getElementById('player');
  root.append(
    h('div', { class: 'player-bar' },
      h('button', { class: 'back', onclick: closePlayer }, icon('back', 22), 'Zurück'), headline, airplay),
    h('div', { class: 'stage' }, video, tapPlay, card));

  video.addEventListener('loadedmetadata', () => {
    if (session?.seek > 1) video.currentTime = session.seek;
    if (session) session.seek = 0;
  });
  video.addEventListener('timeupdate', tick);
  video.addEventListener('ended', ended);
  video.addEventListener('pause', saveCurrent);
  video.addEventListener('playing', () => { tapPlay.hidden = true; });
  video.addEventListener('error', failed);
  video.addEventListener('webkitplaybacktargetavailabilitychanged', e => { airplay.hidden = e.availability !== 'available'; });
  return { root, video, headline, tapPlay, card };
}

export function openPlayer(id, start) {
  ui ??= build();
  const item = catalog().items.get(id);
  const file = item && fileFor(item);
  if (!file) return;
  const previousURL = session?.url;
  let seek = start ?? item.position;
  if (seek > 0) seek = Math.max(0, seek - state.prefs.rewind);
  session = {
    id, seek, ended: false, cancelled: false, nextUp: null, nextComputed: false, leftFullscreen: false,
    lastSaved: -100, url: URL.createObjectURL(typed(file, item.fileName)),
  };
  const cat = catalog();
  ui.headline.textContent = item.kind === 'movie' ? item.title : `${cat.seriesName(item)} · ${cat.episodeLabel(item)}`;
  hideCard();
  document.querySelectorAll('.toast').forEach(t => t.remove()); // verdeckt sonst die Karte
  ui.tapPlay.hidden = true;
  ui.root.hidden = false;
  ui.video.src = session.url;
  if (previousURL) URL.revokeObjectURL(previousURL);
  ui.video.play().catch(e => { if (e.name === 'NotAllowedError') ui.tapPlay.hidden = false; });
  keepAwake();
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: ui.headline.textContent, artist: 'Local TV' });
  }
}

export function closePlayer() {
  if (!session) return;
  saveCurrent();
  const { url } = session;
  session = null;
  const video = ui.video;
  if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen();
  video.pause();
  video.removeAttribute('src');
  video.load();
  URL.revokeObjectURL(url);
  hideCard();
  ui.root.hidden = true;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  render();
}

async function keepAwake() {
  if (!state.prefs.keepAwake || (wakeLock && !wakeLock.released)) return;
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* nicht verfügbar */ }
}

const duration = () => ui.video.duration || catalog().items.get(session.id)?.duration || 0;

function saveCurrent() {
  if (!session || session.ended || session.seek > 1) return;
  const position = ui.video.currentTime;
  if (!(position > 0)) return;
  session.lastSaved = position;
  recordProgress(session.id, position, duration(), false);
}

function tick() {
  if (!session || session.ended || session.seek > 1) return;
  const position = ui.video.currentTime;
  const total = duration();
  if (Math.abs(position - session.lastSaved) >= 5) {
    session.lastSaved = position;
    recordProgress(session.id, position, total, false);
  }
  if (!total) return;
  const remaining = Math.max(0, total - position);
  const { autoplay, countdown } = state.prefs;
  if (autoplay && !session.cancelled && remaining <= countdown && remaining > 0.05) {
    if (!session.nextComputed) computeNext();
    if (session.nextUp) showCard(remaining);
  } else hideCard();
}

function computeNext() {
  session.nextComputed = true;
  const cat = catalog().completing(session.id);
  const next = cat.nextPlay(session.id);
  const item = next && cat.items.get(next.itemID);
  if (!item || !isAvailable(item)) return;
  session.nextUp = next;
  buildCard(item, cat.baseInfo(T(item.kind, item.id)));
}

function buildCard(item, info) {
  const url = imageURL(info.coverFile) ?? thumbURL(item);
  const cover = h('div', { class: `art${state.prefs.coverStyle === 'wide' ? ' wide' : ''}` },
    url ? h('img', { src: url, alt: '' }) : h('div', { class: 'ph' }, h('span', null, info.title)));
  const ring = h('span', { class: 'ring' });
  ui.card.replaceChildren(cover, h('div', { class: 'nextup-text' },
    h('small', null, 'ALS NÄCHSTES'),
    h('strong', null, info.title),
    h('span', { class: 'dim' }, info.subtitle),
    h('div', { class: 'nextup-row' }, ring,
      h('button', { class: 'btn small', onclick: e => { e.stopPropagation(); cancelAutoplay(); } }, 'Abbrechen'))));
  ui.card.onclick = skipToNext;
}

function showCard(remaining) {
  // Im Vollbild wäre die Karte unsichtbar, deshalb einmal zurück zur App.
  if (!session.leftFullscreen && ui.video.webkitDisplayingFullscreen) {
    session.leftFullscreen = true;
    // iOS hält beim Verlassen des Vollbilds gern an – dann weiterspielen.
    if (!ui.video.paused) {
      ui.video.addEventListener('webkitendfullscreen', () => setTimeout(() => ui.video.play().catch(() => {}), 150), { once: true });
    }
    ui.video.webkitExitFullscreen();
  }
  const ring = ui.card.querySelector('.ring');
  ring.textContent = Math.ceil(remaining);
  ring.style.setProperty('--left', Math.min(1, remaining / state.prefs.countdown));
  ui.card.hidden = false;
}

function hideCard() {
  if (ui) ui.card.hidden = true;
}

function cancelAutoplay() {
  session.cancelled = true;
  hideCard();
}

function skipToNext() {
  if (!session?.nextUp) return;
  const { itemID, start } = session.nextUp;
  session.ended = true;
  const total = duration();
  recordProgress(session.id, total, total, true);
  openPlayer(itemID, start);
}

function ended() {
  if (!session || session.ended) return;
  session.ended = true;
  hideCard();
  const { id } = session;
  const total = duration();
  recordProgress(id, total, total, true);
  if (state.prefs.autoplay && !session.cancelled) {
    const cat = catalog();
    const next = cat.nextPlay(id);
    const item = next && cat.items.get(next.itemID);
    if (item && isAvailable(item)) return openPlayer(next.itemID, next.start);
  }
  closePlayer();
}

function failed() {
  if (!session || !ui.video.getAttribute('src')) return;
  const name = catalog().items.get(session.id)?.fileName ?? 'Video';
  session.ended = true; // Fortschritt unangetastet lassen
  closePlayer();
  import('./dom.js').then(({ alertDialog }) => alertDialog('Wiedergabe nicht möglich', `„${name}“ konnte nicht abgespielt werden.`));
}

document.addEventListener('visibilitychange', () => {
  if (!session) return;
  if (document.visibilityState === 'hidden') saveCurrent();
  else keepAwake();
});
addEventListener('pagehide', saveCurrent);
