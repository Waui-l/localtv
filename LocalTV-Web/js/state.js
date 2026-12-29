// Zustand und alle Änderungen an der Mediathek (Gegenstück zu Store.swift).
import {
  Catalog, DEFAULT_PREFS, applyProgress, compareNames, emptyLibrary, findOrCreateCollection,
  findOrCreateSeason, findOrCreateSeries, makeItem, newID, sameName,
} from './catalog.js';
import { findSeries, parseEpisode, parseName, seasonOfFolder } from './naming.js';
import { dbDel, dbGet, dbKeys, dbSet } from './db.js';
import * as media from './media.js';

export const state = {
  lib: emptyLibrary(),
  prefs: { ...DEFAULT_PREFS },
  stored: new Map(), // Video-ID -> Datei im App-Speicher
  linked: new Map(), // Video-ID -> Datei auf einem Speichermedium (gilt bis zum Schließen der App)
  images: new Map(), // Schlüssel -> Objekt-URL (Cover und Vorschaubilder)
  onError: e => console.error(e),
};

const listeners = new Set();
export const subscribe = fn => listeners.add(fn);
const notify = () => listeners.forEach(fn => fn());

let cached = null;
export const catalog = () => (cached ??= new Catalog(state.lib));

function save() {
  cached = null;
  return dbSet('kv', 'library', state.lib).catch(state.onError);
}
export function commit() {
  save();
  notify();
}

export const storedName = item => `${item.id}.${media.extOf(item.fileName) || 'mp4'}`;

export async function load() {
  const [lib, prefs] = await Promise.all([dbGet('kv', 'library'), dbGet('kv', 'prefs')]);
  if (lib) state.lib = { ...emptyLibrary(), ...lib };
  else await dbSet('kv', 'library', state.lib);
  state.prefs = { ...DEFAULT_PREFS, ...(prefs ?? {}) };
  cached = null;
  for (const key of await dbKeys('blobs')) {
    const blob = await dbGet('blobs', key);
    if (blob) state.images.set(key, URL.createObjectURL(blob));
  }
  try {
    const known = new Map(state.lib.items.filter(i => i.storage === 'app').map(i => [storedName(i), i.id]));
    for (const [name, file] of await media.listStored()) {
      if (known.has(name)) state.stored.set(known.get(name), file);
      else if (lib) media.removeStored(name); // Rest eines abgebrochenen Imports
    }
  } catch (e) {
    state.onError(e);
  }
}

// ---- Verfügbarkeit ----

export const fileFor = item => (item.storage === 'app' ? state.stored : state.linked).get(item.id) ?? null;
export const isAvailable = item => !!fileFor(item);
export const offlineMedia = videos =>
  [...new Set(videos.filter(v => !isAvailable(v)).map(v => (v.storage === 'app' ? 'Datei fehlt' : v.medium)))];

// ---- Bilder ----

export const imageURL = key => (key ? state.images.get(key) ?? null : null);
export const thumbURL = item => (item ? imageURL(`thumb:${item.id}`) : null);

export async function putImage(key, blob) {
  await dbSet('blobs', key, blob);
  const old = state.images.get(key);
  if (old) URL.revokeObjectURL(old);
  state.images.set(key, URL.createObjectURL(blob));
}

export function dropImage(key) {
  if (!key) return;
  const url = state.images.get(key);
  if (url) URL.revokeObjectURL(url);
  state.images.delete(key);
  dbDel('blobs', key).catch(state.onError);
}

const coverOwners = type => ({
  item: state.lib.items, series: state.lib.series, season: state.lib.seasons, collection: state.lib.collections,
})[type];
export const coverOwner = target => coverOwners(target.type).find(x => x.id === target.id);

export async function setCover(target, file) {
  const blob = await media.scaleImage(file);
  const owner = coverOwner(target);
  if (!owner || !blob) throw new Error('Das Bild konnte nicht gelesen werden.');
  const key = `cover:${newID()}`;
  await putImage(key, blob);
  dropImage(owner.coverFile);
  owner.coverFile = key;
  commit();
}

export function clearCover(target) {
  const owner = coverOwner(target);
  if (!owner) return;
  dropImage(owner.coverFile);
  owner.coverFile = null;
  commit();
}

// ---- Wiedergabestand ----

const find = id => state.lib.items.find(i => i.id === id);
const pick = ids => {
  const set = new Set(ids);
  return state.lib.items.filter(i => set.has(i.id));
};

export function recordProgress(id, position, duration, ended = false) {
  const item = find(id);
  if (!item) return;
  applyProgress(item, { position, duration, ended }, state.prefs);
  save();
}

export function markWatched(ids) {
  const now = Date.now();
  pick(ids).forEach(i => Object.assign(i, { completed: true, position: 0, lastPlayedAt: now }));
  commit();
}

export function markUnwatched(ids) {
  pick(ids).forEach(i => Object.assign(i, { completed: false, position: 0, lastPlayedAt: null }));
  commit();
}

export const resetHistory = () => markUnwatched(state.lib.items.map(i => i.id));

// ---- Serien und Filmreihen ----

export function pruneEmpty() {
  const { lib } = state;
  const prune = (list, used) => list.filter(x => used.has(x.id) || (dropImage(x.coverFile), false));
  lib.seasons = prune(lib.seasons, new Set(lib.items.filter(i => i.kind === 'episode').map(i => i.seasonID)));
  lib.series = prune(lib.series, new Set(lib.seasons.map(s => s.seriesID)));
  lib.collections = prune(lib.collections, new Set(lib.items.filter(i => i.kind === 'movie').map(i => i.collectionID)));
  cached = null;
}

const nextOrder = cid =>
  state.lib.items.reduce((max, i) => (i.collectionID === cid ? Math.max(max, i.collectionOrder) : max), 0) + 1;

export function addToCollection(ids, collectionID) {
  let order = nextOrder(collectionID);
  pick(ids)
    .filter(i => i.kind === 'movie' && i.collectionID !== collectionID)
    .sort((a, b) => compareNames(a.title, b.title))
    .forEach(i => Object.assign(i, { collectionID, collectionOrder: order++ }));
  pruneEmpty();
  commit();
}

export function createCollection(ids, name) {
  const cid = findOrCreateCollection(state.lib, name);
  addToCollection(ids, cid);
  return cid;
}

export function removeFromCollection(id) {
  const item = find(id);
  if (item) Object.assign(item, { collectionID: null, collectionOrder: 0 });
  pruneEmpty();
  commit();
}

export function dissolveCollection(cid) {
  state.lib.items.filter(i => i.collectionID === cid)
    .forEach(i => Object.assign(i, { collectionID: null, collectionOrder: 0 }));
  pruneEmpty();
  commit();
}

export function moveInCollection(cid, id, delta) {
  const ids = (catalog().moviesOfCollection.get(cid) ?? []).map(m => m.id);
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  ids.forEach((mid, n) => { find(mid).collectionOrder = n + 1; });
  commit();
}

export function moveEpisodes(ids, number) {
  for (const item of pick(ids)) {
    if (item.kind !== 'episode') continue;
    const season = state.lib.seasons.find(s => s.id === item.seasonID);
    if (season) item.seasonID = findOrCreateSeason(state.lib, season.seriesID, Math.max(number, 0));
  }
  pruneEmpty();
  commit();
}

/** Umbenennen; existiert der Name schon, werden beide Serien zusammengeführt. */
export function renameSeries(id, name) {
  const series = state.lib.series.find(s => s.id === id);
  const clean = name.trim();
  if (!series || !clean) return id;
  const other = state.lib.series.find(s => s.id !== id && sameName(s.name, clean));
  if (!other) {
    series.name = clean;
    commit();
    return id;
  }
  for (const season of state.lib.seasons.filter(s => s.seriesID === id)) {
    const targetID = findOrCreateSeason(state.lib, other.id, season.number);
    const target = state.lib.seasons.find(s => s.id === targetID);
    if (!target.coverFile && season.coverFile) [target.coverFile, season.coverFile] = [season.coverFile, null];
    state.lib.items.filter(i => i.seasonID === season.id)
      .forEach(i => Object.assign(i, { seasonID: targetID, seriesID: other.id }));
  }
  if (!other.coverFile && series.coverFile) [other.coverFile, series.coverFile] = [series.coverFile, null];
  pruneEmpty();
  commit();
  return other.id;
}

export function renameCollection(id, name) {
  const collection = state.lib.collections.find(c => c.id === id);
  const clean = name.trim();
  if (!collection || !clean) return id;
  const other = state.lib.collections.find(c => c.id !== id && sameName(c.name, clean));
  if (!other) {
    collection.name = clean;
    commit();
    return id;
  }
  if (!other.coverFile && collection.coverFile) [other.coverFile, collection.coverFile] = [collection.coverFile, null];
  addToCollection((catalog().moviesOfCollection.get(id) ?? []).map(m => m.id), other.id);
  return other.id;
}

export function editItem(id, fields) {
  const item = find(id);
  if (!item) return;
  applyEdit(item, fields);
  pruneEmpty();
  commit();
}

function applyEdit(item, { kind, title, series, season, episode, collection }) {
  if (kind === 'episode') {
    const seriesID = findOrCreateSeries(state.lib, series?.trim() || 'Unbekannte Serie');
    Object.assign(item, {
      kind, title: title.trim(), seriesID,
      seasonID: findOrCreateSeason(state.lib, seriesID, Math.max(0, Number(season) || 0)),
      episodeNumber: Number(episode) > 0 ? Number(episode) : null,
      collectionID: null, collectionOrder: 0,
    });
  } else {
    Object.assign(item, { kind: 'movie', title: title.trim() || item.fileName, seriesID: null, seasonID: null, episodeNumber: null });
    const cid = collection?.trim() ? findOrCreateCollection(state.lib, collection) : null;
    if (cid !== item.collectionID) {
      const order = cid ? nextOrder(cid) : 0;
      Object.assign(item, { collectionID: cid, collectionOrder: order });
    }
  }
}

export async function removeItems(ids) {
  const set = new Set(ids);
  const gone = pick(ids);
  state.lib.items = state.lib.items.filter(i => !set.has(i.id));
  pruneEmpty();
  for (const i of gone) {
    dropImage(i.coverFile);
    dropImage(`thumb:${i.id}`);
    state.stored.delete(i.id);
    state.linked.delete(i.id);
  }
  commit();
  for (const i of gone) if (i.storage === 'app') await media.removeStored(storedName(i));
}

// ---- Speichermedien ----

export function mediaList() {
  const app = { name: null, items: [], bytes: 0, connected: 0 };
  const external = new Map();
  for (const item of state.lib.items) {
    let entry = app;
    if (item.storage === 'external') {
      entry = external.get(item.medium);
      if (!entry) external.set(item.medium, (entry = { name: item.medium, items: [], bytes: 0, connected: 0 }));
    }
    entry.items.push(item);
    entry.bytes += item.size;
    if (isAvailable(item)) entry.connected++;
  }
  return [app, ...[...external.values()].sort((a, b) => compareNames(a.name, b.name))];
}

export function setMedium(ids, medium) {
  pick(ids).filter(i => i.storage === 'external').forEach(i => { i.medium = medium.trim(); });
  commit();
}

// Umlaute kommen je nach Gerät unterschiedlich kodiert an.
const plain = name => name.normalize('NFC');
export const sameFile = (item, file) => item.size === file.size && plain(item.fileName) === plain(file.name);

/**
 * Ordnet ausgewählte Dateien über Name und Größe den Einträgen zu. Einträge auf Speichermedien sind sofort
 * verbunden; für Einträge, deren App-Kopie fehlt (nach dem Import einer Medienliste), kommt `copies` zurück.
 */
export function connectFiles(files) {
  const candidates = new Map();
  for (const item of state.lib.items) {
    if (item.storage === 'app' && state.stored.has(item.id)) continue;
    const name = plain(item.fileName);
    (candidates.get(name) ?? candidates.set(name, []).get(name)).push(item);
  }
  const matched = new Set();
  const copies = new Map();
  for (const file of files) {
    const byName = candidates.get(plain(file.name)) ?? [];
    let hits = byName.filter(i => i.size === file.size);
    if (!hits.length && byName.length === 1) hits = byName;
    for (const item of hits) {
      if (item.storage === 'app') copies.set(item.id, { item, file });
      else {
        state.linked.set(item.id, file);
        item.size = file.size;
        matched.add(item.id);
      }
    }
  }
  if (matched.size) commit();
  return { linked: matched.size, copies: [...copies.values()] };
}

/** Kopiert fehlende Videos wieder in die App; Titel, Cover und Fortschritt sind schon da. */
export async function restoreIntoApp(copies, onProgress, signal) {
  const total = copies.reduce((sum, c) => sum + c.file.size, 0);
  let done = 0;
  for (const [index, { item, file }] of copies.entries()) {
    const report = bytes => onProgress?.({ index, count: copies.length, name: item.fileName, fraction: total ? (done + bytes) / total : 0 });
    report(0);
    state.stored.set(item.id, await media.copyIn(file, storedName(item), report, signal));
    item.size = file.size;
    done += file.size;
    commit();
  }
  return copies.length;
}

export async function adoptIntoApp(ids, onProgress, signal) {
  const items = pick(ids).filter(i => i.storage === 'external' && state.linked.has(i.id));
  const total = items.reduce((sum, i) => sum + i.size, 0);
  let done = 0;
  for (const [index, item] of items.entries()) {
    const report = bytes => onProgress?.({ index, count: items.length, name: item.fileName, fraction: total ? (done + bytes) / total : 0 });
    report(0);
    state.stored.set(item.id, await media.copyIn(state.linked.get(item.id), storedName(item), report, signal));
    state.linked.delete(item.id);
    Object.assign(item, { storage: 'app', medium: null });
    done += item.size;
    commit();
  }
  return items.length;
}

/** Dateien mit ursprünglichem Namen zum Sichern über das Teilen-Menü. */
export const exportFiles = items => items.filter(i => state.stored.has(i.id))
  .map(i => new File([media.typed(state.stored.get(i.id), i.fileName)], i.fileName, { type: media.typed(state.stored.get(i.id), i.fileName).type }));

/** App-Kopien löschen, sobald die Dateien auf dem Speichermedium nachgewiesen sind (Name und Größe). */
export async function releaseToMedium(ids, medium, files) {
  const released = [];
  for (const item of pick(ids)) {
    if (item.storage !== 'app') continue;
    const file = files.find(f => sameFile(item, f));
    if (!file) continue;
    Object.assign(item, { storage: 'external', medium: medium.trim() });
    state.linked.set(item.id, file);
    state.stored.delete(item.id);
    released.push(item);
  }
  commit();
  for (const item of released) await media.removeStored(storedName(item));
  return released.length;
}

// ---- Hinzufügen ----

const foldersOf = file => (file.webkitRelativePath || file.name).split('/').slice(0, -1);

/** Einordnung einer Datei; `folder` ist bei Folgen aus einem Serienordner gesetzt: { dir, sub }. */
function classify(file, seriesOf) {
  const folders = foldersOf(file);
  const found = seriesOf(folders);
  if (!found) return parseName(file.name, folders);
  const { dir, series, sub } = found;
  const { season, episode, title } = parseEpisode(file.name);
  return { kind: 'episode', series, season: (sub == null ? null : seasonOfFolder(sub)) ?? season, episode, title, folder: { dir, sub } };
}

/** `seriesFolder`: Der ausgewählte Ordner ist eine Serie, seine Unterordner sind Staffeln. */
export async function analyze(files, onStep, { seriesFolder = false } = {}) {
  const result = { entries: [], duplicates: [], unplayable: [], reconnected: 0 };
  const videos = files.filter(media.looksLikeVideo);
  const paths = videos.map(foldersOf);
  const seriesOf = findSeries(paths, seriesFolder);
  for (const [n, file] of videos.entries()) {
    onStep?.(n + 1, videos.length, file.name);
    const known = state.lib.items.find(i => sameFile(i, file));
    if (known) {
      const wasAvailable = isAvailable(known);
      if (!wasAvailable) {
        if (known.storage === 'external') state.linked.set(known.id, file);
        else state.stored.set(known.id, await media.copyIn(file, storedName(known)));
        result.reconnected++;
      }
      // Liegt als Film in der Mediathek, steckt aber in einem Serienordner: zum Einsortieren vorlegen.
      const place = known.kind === 'movie' && !known.collectionID ? classify(file, seriesOf) : null;
      if (place?.folder) result.entries.push({ file, duration: known.duration, collection: '', known: known.id, ...place });
      else if (wasAvailable) result.duplicates.push(file.name);
      continue;
    }
    if (result.entries.some(e => e.file.name === file.name && e.file.size === file.size)) continue;
    const info = await media.probe(file);
    if (!info.ok) {
      result.unplayable.push(file.name);
      continue;
    }
    result.entries.push({
      file, duration: info.duration, title: '', series: '', season: 1, episode: null, collection: '', folder: null,
      ...classify(file, seriesOf),
    });
  }
  // Serien ganz ohne Staffelordner und ohne Staffel im Dateinamen: alles ist Staffel 1.
  const withSeasons = new Set(videos.map((_, n) => seriesOf(paths[n])).filter(f => f?.sub != null).map(f => f.dir));
  for (const e of result.entries) if (e.folder && !withSeasons.has(e.folder.dir)) e.season ??= 1;
  if (result.reconnected) commit();
  return result;
}

export async function commitImport(entries, medium, onProgress, signal) {
  const now = Date.now();
  const known = entries.filter(e => e.known && find(e.known));
  known.forEach(e => applyEdit(find(e.known), e));
  if (known.length) { pruneEmpty(); commit(); }
  const fresh = entries.filter(e => !e.known);
  const total = fresh.reduce((sum, e) => sum + e.file.size, 0);
  let done = 0;
  let count = 0;
  const ordered = [...fresh].sort((a, b) => compareNames(a.title || a.file.name, b.title || b.file.name));
  for (const [index, e] of ordered.entries()) {
    if (signal?.aborted) throw new DOMException('Abgebrochen', 'AbortError');
    const item = makeItem({
      kind: e.kind, title: e.kind === 'movie' ? e.title.trim() || e.file.name : e.title.trim(),
      fileName: e.file.name, size: e.file.size, duration: e.duration, dateAdded: now,
      storage: medium ? 'external' : 'app', medium: medium || null,
    });
    const report = bytes => onProgress?.({ index, count: ordered.length, name: e.file.name, fraction: total ? (done + bytes) / total : 0 });
    report(0);
    if (medium) state.linked.set(item.id, e.file);
    else state.stored.set(item.id, await media.copyIn(e.file, storedName(item), report, signal));
    const thumb = await media.makeThumb(e.file, e.file.name, e.duration);
    if (thumb) await putImage(`thumb:${item.id}`, thumb);
    // Erst jetzt eintragen: ein abgebrochener Import hinterlässt keine halben Einträge.
    if (e.kind === 'episode') {
      item.seriesID = findOrCreateSeries(state.lib, e.series.trim() || 'Unbekannte Serie', now);
      item.seasonID = findOrCreateSeason(state.lib, item.seriesID, Math.max(0, Number(e.season) || 0));
      item.episodeNumber = Number(e.episode) > 0 ? Number(e.episode) : null;
    } else if (e.collection.trim()) {
      item.collectionID = findOrCreateCollection(state.lib, e.collection, now);
      item.collectionOrder = nextOrder(item.collectionID);
    }
    state.lib.items.push(item);
    done += e.file.size;
    count++;
    commit();
  }
  return count;
}

// ---- Einstellungen ----

export function setPref(key, value) {
  state.prefs[key] = value;
  dbSet('kv', 'prefs', state.prefs).catch(state.onError);
  notify();
}

export async function storageInfo() {
  const estimate = (await navigator.storage?.estimate?.()) ?? {};
  const persisted = (await navigator.storage?.persisted?.()) ?? false;
  return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0, persisted };
}
