// Medienliste als eine Datei sichern und wieder einlesen: alles außer den Videos selbst.
import {
  DEFAULT_PREFS, findOrCreateCollection, findOrCreateSeason, findOrCreateSeries, makeItem, newID,
} from './catalog.js';
import { dbGet, dbSet } from './db.js';
import { commit, dropImage, isAvailable, pruneEmpty, putImage, sameFile, state } from './state.js';

const FORMAT = 1;

const toDataURL = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

function toBlob(dataURL) {
  const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(dataURL ?? '');
  if (!m) return null;
  const binary = atob(m[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

export async function exportList() {
  const { lib, prefs } = state;
  const head = JSON.stringify({ app: 'localtv', format: FORMAT, created: new Date().toISOString(), prefs, library: lib });
  // Bilder einzeln anhängen, damit nicht alles auf einmal im Arbeitsspeicher liegt.
  const parts = [head.slice(0, -1), ',"images":{'];
  const keys = [...state.images.keys()];
  let first = true;
  for (const key of keys) {
    const blob = await dbGet('blobs', key);
    if (!blob) continue;
    parts.push(new Blob([first ? '' : ',', JSON.stringify(key), ':"', await toDataURL(blob), '"']));
    first = false;
  }
  parts.push('}}');
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  return new File(parts, `LocalTV-Medienliste-${day}.json`, { type: 'application/json' });
}

const text = v => (typeof v === 'string' ? v : '');
const number = v => (Number.isFinite(v) ? v : 0);
const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && typeof x.id === 'string') : []);

export async function readList(file) {
  let data = null;
  try { data = JSON.parse(await file.text()); } catch { /* unten gemeldet */ }
  if (data?.app !== 'localtv' || !Array.isArray(data.library?.items)) {
    throw new Error('Das ist keine Medienliste aus Local TV.');
  }
  if (data.format > FORMAT) throw new Error('Die Medienliste stammt aus einer neueren Version. Aktualisiere zuerst die App.');
  return {
    items: list(data.library.items).filter(i => text(i.fileName)),
    series: list(data.library.series),
    seasons: list(data.library.seasons),
    collections: list(data.library.collections),
    images: data.images && typeof data.images === 'object' ? data.images : {},
    prefs: data.prefs && typeof data.prefs === 'object' ? data.prefs : {},
  };
}

/**
 * Übernimmt eine Medienliste. Gleiche Videos (Name und Größe) werden aktualisiert, neue ergänzt, alles Übrige bleibt.
 * Beim Fortschritt zählt der jüngere Stand.
 */
export async function importList(data) {
  // Auf einer Kopie arbeiten: Geht unterwegs etwas schief, bleibt die Mediathek, wie sie war.
  const lib = structuredClone(state.lib);
  const oldCovers = [];
  const wasEmpty = lib.items.length === 0;
  const result = { added: 0, updated: 0, missing: [] };

  const image = async (from, to = from) => {
    const blob = toBlob(data.images[from]);
    if (!blob) return null;
    await putImage(to, blob);
    return to;
  };
  const adoptCover = async (owner, source) => {
    if (!text(source.coverFile) || owner.coverFile === source.coverFile) return;
    const key = await image(source.coverFile, `cover:${newID()}`);
    if (!key) return;
    oldCovers.push(owner.coverFile);
    owner.coverFile = key;
  };

  // Serien, Staffeln und Filmreihen: Kennung aus der Datei -> Eintrag hier.
  const series = new Map();
  for (const s of data.series) {
    const name = text(s.name).trim() || 'Unbekannte Serie';
    const id = findOrCreateSeries(lib, name, number(s.dateCreated) || Date.now());
    series.set(s.id, id);
    await adoptCover(lib.series.find(x => x.id === id), s);
  }
  const seasons = new Map();
  for (const s of data.seasons) {
    if (!series.has(s.seriesID)) continue;
    const id = findOrCreateSeason(lib, series.get(s.seriesID), Math.max(0, Math.trunc(number(s.number))));
    seasons.set(s.id, id);
    await adoptCover(lib.seasons.find(x => x.id === id), s);
  }
  const collections = new Map();
  for (const c of data.collections) {
    const id = findOrCreateCollection(lib, text(c.name).trim() || 'Filmreihe', number(c.dateCreated) || Date.now());
    collections.set(c.id, id);
    await adoptCover(lib.collections.find(x => x.id === id), c);
  }

  const ids = new Set(lib.items.map(i => i.id));
  for (const source of data.items) {
    const seasonID = source.kind === 'episode' ? seasons.get(source.seasonID) : null;
    const isEpisode = seasonID != null;
    const details = {
      kind: isEpisode ? 'episode' : 'movie',
      title: text(source.title) || (isEpisode ? '' : source.fileName),
      seasonID: seasonID ?? null,
      seriesID: isEpisode ? lib.seasons.find(s => s.id === seasonID).seriesID : null,
      episodeNumber: isEpisode && number(source.episodeNumber) > 0 ? source.episodeNumber : null,
      collectionID: isEpisode ? null : collections.get(source.collectionID) ?? null,
      collectionOrder: isEpisode ? 0 : number(source.collectionOrder),
      dateAdded: number(source.dateAdded) || Date.now(),
      duration: number(source.duration),
    };
    const progress = {
      position: Math.max(0, number(source.position)),
      completed: source.completed === true,
      lastPlayedAt: number(source.lastPlayedAt) || null,
    };
    let item = lib.items.find(i => sameFile(i, { name: source.fileName, size: source.size }));
    if (item) {
      Object.assign(item, details, (progress.lastPlayedAt ?? 0) > (item.lastPlayedAt ?? 0) ? progress : null);
      result.updated++;
    } else {
      const external = source.storage === 'external';
      item = makeItem({
        ...details, ...progress, id: ids.has(source.id) ? newID() : source.id,
        fileName: source.fileName, size: number(source.size),
        storage: external ? 'external' : 'app', medium: external ? text(source.medium).trim() || 'USB-Stick' : null,
      });
      ids.add(item.id);
      lib.items.push(item);
      result.added++;
    }
    await adoptCover(item, source);
    if (!state.images.has(`thumb:${item.id}`)) await image(`thumb:${source.id}`, `thumb:${item.id}`);
    if (!isAvailable(item)) result.missing.push(item.id);
  }

  if (wasEmpty) {
    for (const [key, standard] of Object.entries(DEFAULT_PREFS)) {
      if (typeof data.prefs[key] === typeof standard) state.prefs[key] = data.prefs[key];
    }
    await dbSet('kv', 'prefs', state.prefs);
  }
  state.lib = lib;
  oldCovers.forEach(dropImage);
  pruneEmpty();
  commit();
  return result;
}
