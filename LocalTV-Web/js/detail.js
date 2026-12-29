// Detailseiten für Film, Serie und Filmreihe.
import { compareNames, episodeNo, formatDuration, isFinished, isInProgress, progressFraction, T } from './catalog.js';
import {
  addToCollection, catalog, imageURL, moveEpisodes, moveInCollection, offlineMedia, thumbURL,
} from './state.js';
import { h, icon, pressable, promptDialog, sheet, toast } from './dom.js';
import { back, nav, open, render } from './router.js';
import { chooseCover, playRef, playVideo, refMenu } from './actions.js';
import { art, mediumBadge, progressBar, wideCovers } from './views.js';

const backBar = () => h('header', { class: 'page-head' },
  h('button', { class: 'back', onclick: back }, icon('back', 22), 'Zurück'));

const playButton = (label, run) => h('button', { class: 'btn primary', onclick: run }, icon('play', 16), label);
const moreButton = ref => h('button', { class: 'round', 'aria-label': 'Weitere Aktionen', onclick: () => refMenu(ref) }, icon('more'));

function hero(cover, ...body) {
  return h('div', { class: `detail${wideCovers() ? ' wide-cover' : ''}` },
    h('div', { class: 'detail-art' }, cover),
    h('div', { class: 'detail-info' }, body));
}

const watchState = video => {
  if (isInProgress(video) && video.duration > 0) return `noch ${formatDuration(Math.max(video.duration - video.position, 60))}`;
  const parts = [video.duration > 0 && formatDuration(video.duration), isFinished(video) && 'Gesehen'];
  return parts.filter(Boolean).join(' · ');
};

export function moviePage(id) {
  const cat = catalog();
  const movie = cat.items.get(id);
  if (!movie || movie.kind !== 'movie') return null;
  const ref = T('movie', id);
  const info = cat.baseInfo(ref);
  const missing = offlineMedia([movie]);
  const collection = cat.collectionsByID.get(movie.collectionID);
  const where = movie.storage === 'external' ? `auf „${movie.medium}“` : null;
  return [
    backBar(),
    hero(art(info.coverFile, movie, movie.title, [
      info.progress != null && progressBar(info.progress),
      missing.length > 0 && mediumBadge(missing),
    ]),
    h('h1', null, movie.title),
    h('p', { class: 'dim' }, [watchState(movie), where].filter(Boolean).join(' · ')),
    h('div', { class: 'buttons left' },
      playButton(isInProgress(movie) ? 'Fortsetzen' : 'Abspielen', () => playVideo(id, movie.position)),
      isInProgress(movie) && h('button', { class: 'btn', onclick: () => playVideo(id, 0) }, icon('restart', 16), 'Von vorn beginnen'),
      moreButton(ref)),
    collection && h('button', { class: 'link', onclick: () => open(T('collection', collection.id)) }, `Teil der Filmreihe „${collection.name}“`),
    h('p', { class: 'dim small breakable' }, movie.fileName)),
  ];
}

function videoRow(video, ref, { title, trailing, selecting }) {
  const cat = catalog();
  const url = imageURL(video.coverFile) ?? thumbURL(video) ?? imageURL(cat.coverFile(ref));
  const missing = offlineMedia([video]);
  const selected = selecting && nav.selection.has(video.id);
  const fraction = progressFraction(video);
  const el = h('div', { class: `vrow${missing.length ? ' offline' : ''}${selected ? ' selected' : ''}`, role: 'button', tabIndex: 0 },
    selecting && h('span', { class: 'mark' }, icon(selected ? 'check' : 'circle', 22)),
    h('div', { class: 'vthumb' },
      url ? h('img', { src: url, alt: '', draggable: false }) : h('div', { class: 'ph' }, icon('play', 18)),
      fraction != null && progressBar(fraction),
      isFinished(video) && h('span', { class: 'done' }, icon('check', 18))),
    h('div', { class: 'vtext' },
      h('div', { class: 'name' }, title),
      h('div', { class: 'sub' }, watchState(video)),
      missing.length > 0 && mediumBadge(missing)),
    !selecting && h('div', { class: 'trailing', onclick: e => e.stopPropagation(), onpointerdown: e => e.stopPropagation() },
      trailing,
      h('button', { class: 'plain', 'aria-label': 'Weitere Aktionen', onclick: () => refMenu(ref) }, icon('more'))));
  const tap = () => {
    if (!selecting) return playVideo(video.id, video.position);
    selected ? nav.selection.delete(video.id) : nav.selection.add(video.id);
    render();
  };
  el.addEventListener('keydown', e => { if (e.key === 'Enter') tap(); });
  return pressable(el, tap, selecting ? null : () => refMenu(ref));
}

const seasonName = number => (number === 0 ? 'Specials' : `Staffel ${number}`);
const fileTitle = video => video.title || video.fileName.replace(/\.[^.]+$/, '');

async function moveDialog() {
  const value = await promptDialog({ title: 'In Staffel verschieben', message: 'Staffelnummer (0 = Specials)', value: '1', ok: 'Verschieben' });
  const number = Number.parseInt(value ?? '', 10);
  if (!(number >= 0)) return;
  const ids = [...nav.selection];
  nav.selection = null;
  moveEpisodes(ids, number);
}

export function seriesPage(id) {
  const cat = catalog();
  const series = cat.seriesByID.get(id);
  const seasons = (cat.seasonsOfSeries.get(id) ?? []).filter(s => cat.episodesOfSeason.get(s.id)?.length);
  if (!series || !seasons.length) return null;
  const ref = T('series', id);
  const target = cat.playTarget(ref);
  const next = cat.items.get(target.itemID);
  const season = seasons.find(s => s.id === nav.seasonChoice.get(id))
    ?? seasons.find(s => s.id === next.seasonID) ?? seasons[0];
  nav.seasonChoice.set(id, season.id);
  const episodes = cat.episodesOfSeason.get(season.id);
  const info = cat.baseInfo(ref);
  const selecting = nav.selection != null;
  const label = `S${cat.seasonNumber(next)}${next.episodeNumber != null ? ` · F${episodeNo(next)}` : ''} ${target.start > 0 ? 'fortsetzen' : 'abspielen'}`;
  return [
    backBar(),
    hero(art(info.coverFile, cat.episodesOfSeries.get(id)[0], series.name),
      h('h1', null, series.name),
      h('p', { class: 'dim' }, info.subtitle),
      h('div', { class: 'buttons left' }, playButton(label, () => playRef(ref)), moreButton(ref))),
    h('div', { class: 'season-bar', 'data-scroll': 'seasons' }, seasons.map(s => h('button', {
      class: s.id === season.id ? 'on' : '',
      onclick: () => { nav.seasonChoice.set(id, s.id); nav.selection = null; render(); },
    }, seasonName(s.number)))),
    h('div', { class: 'toolbar' },
      h('button', { class: 'btn small', onclick: () => chooseCover({ type: 'season', id: season.id }) }, 'Staffel-Cover …'),
      h('button', { class: 'btn small', onclick: () => refMenu(T('season', season.id)) }, 'Staffel …'),
      h('button', { class: 'btn small', onclick: () => { nav.selection = selecting ? null : new Set(); render(); } }, selecting ? 'Fertig' : 'Auswählen')),
    selecting && h('div', { class: 'selection-bar' },
      h('span', null, nav.selection.size ? `${nav.selection.size} ausgewählt` : 'Folgen antippen'),
      h('button', { class: 'btn primary small', disabled: nav.selection.size === 0, onclick: moveDialog }, 'In Staffel verschieben …')),
    h('div', { class: 'vlist' }, episodes.map(e => videoRow(e, T('episode', e.id), {
      title: `${e.episodeNumber != null ? `${episodeNo(e)}. ` : ''}${fileTitle(e)}`, selecting,
    }))),
  ];
}

function addMovies(collectionID) {
  const candidates = catalog().allMovies.filter(m => m.collectionID !== collectionID)
    .sort((a, b) => compareNames(a.title, b.title));
  if (!candidates.length) return toast('Keine weiteren Filme vorhanden');
  const picked = new Set();
  const close = sheet([
    h('h2', null, 'Filme hinzufügen'),
    h('div', { class: 'checklist' }, candidates.map(m => h('label', null,
      h('input', { type: 'checkbox', onchange: e => (e.target.checked ? picked.add(m.id) : picked.delete(m.id)) }),
      h('span', null, m.title)))),
    h('div', { class: 'buttons' },
      h('button', { class: 'btn', onclick: () => close() }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: () => { close(); if (picked.size) addToCollection([...picked], collectionID); } }, 'Hinzufügen')),
  ]);
}

export function collectionPage(id) {
  const cat = catalog();
  const collection = cat.collectionsByID.get(id);
  const movies = cat.moviesOfCollection.get(id);
  if (!collection || !movies?.length) return null;
  const ref = T('collection', id);
  const info = cat.baseInfo(ref);
  const resume = cat.playTarget(ref);
  const move = (movie, delta, name, label, disabled) => h('button', {
    class: 'plain', disabled, 'aria-label': label, onclick: () => moveInCollection(id, movie.id, delta),
  }, icon(name, 18));
  return [
    backBar(),
    hero(art(info.coverFile, movies[0], collection.name),
      h('h1', null, collection.name),
      h('p', { class: 'dim' }, info.subtitle),
      h('div', { class: 'buttons left' },
        playButton(resume.start > 0 ? 'Fortsetzen' : 'Abspielen', () => playRef(ref)),
        moreButton(ref))),
    h('div', { class: 'toolbar' },
      h('button', { class: 'btn small', onclick: () => addMovies(id) }, 'Filme hinzufügen …')),
    h('div', { class: 'vlist' }, movies.map((m, n) => videoRow(m, T('movie', m.id), {
      title: `${n + 1}. ${m.title}`,
      trailing: [
        move(m, -1, 'up', 'Nach oben', n === 0),
        move(m, 1, 'down', 'Nach unten', n === movies.length - 1),
      ],
    }))),
  ];
}
