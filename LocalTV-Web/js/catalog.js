// Reine Logik, aus Models.swift / Catalog.swift / Search.swift der Mac-App übertragen.

export const DEFAULT_PREFS = Object.freeze({
  autoplay: true,
  countdown: 10,
  finishMovieMin: 10,
  finishEpisodeSec: 60,
  rewind: 0,
  keepAwake: true,
  coverStyle: 'poster',
  sortSeries: 'recentlyWatched',
  sortMovies: 'recentlyWatched',
  sortLibrary: 'recentlyWatched',
});

export const SORT_MODES = [
  ['recentlyWatched', 'Zuletzt angesehen'],
  ['recentlyAdded', 'Zuletzt hinzugefügt'],
  ['alphabetical', 'Alphabetisch'],
];

export const emptyLibrary = () => ({ items: [], series: [], seasons: [], collections: [] });

const natural = new Intl.Collator('de', { numeric: true });
const loose = new Intl.Collator('de', { sensitivity: 'base' });
export const compareNames = (a, b) => natural.compare(a, b);
export const sameName = (a, b) => loose.compare(a.trim(), b.trim()) === 0;
export const newID = () => crypto.randomUUID();

export function makeItem(fields) {
  return {
    id: newID(), kind: 'movie', title: '', fileName: '', size: 0, storage: 'app', medium: null,
    dateAdded: Date.now(), duration: 0, seriesID: null, seasonID: null, episodeNumber: null,
    collectionID: null, collectionOrder: 0, coverFile: null, position: 0, lastPlayedAt: null,
    completed: false, ...fields,
  };
}

export function findOrCreateSeries(lib, name, now = Date.now()) {
  const hit = lib.series.find(s => sameName(s.name, name));
  if (hit) return hit.id;
  const s = { id: newID(), name: name.trim(), coverFile: null, dateCreated: now };
  lib.series.push(s);
  return s.id;
}

export function findOrCreateSeason(lib, seriesID, number) {
  const hit = lib.seasons.find(s => s.seriesID === seriesID && s.number === number);
  if (hit) return hit.id;
  const s = { id: newID(), seriesID, number, coverFile: null };
  lib.seasons.push(s);
  return s.id;
}

export function findOrCreateCollection(lib, name, now = Date.now()) {
  const hit = lib.collections.find(c => sameName(c.name, name));
  if (hit) return hit.id;
  const c = { id: newID(), name: name.trim(), coverFile: null, dateCreated: now };
  lib.collections.push(c);
  return c.id;
}

// ---- Wiedergabestand ----

export const MIN_RESUME = 10;

export function finishThreshold(kind, duration, prefs) {
  const base = kind === 'movie'
    ? Math.max(1, prefs.finishMovieMin) * 60
    : Math.max(5, prefs.finishEpisodeSec);
  return duration > 0 ? Math.min(base, duration * 0.2) : base;
}

export function applyProgress(item, { position, duration, ended = false }, prefs, now = Date.now()) {
  if (duration > 0 && Number.isFinite(duration)) item.duration = duration;
  const dur = item.duration;
  if (ended || (dur > 0 && position > 0 && dur - position <= finishThreshold(item.kind, dur, prefs))) {
    item.completed = true;
    item.position = 0;
    item.lastPlayedAt = now;
  } else if (position >= MIN_RESUME) {
    item.position = position;
    item.lastPlayedAt = now;
  }
}

export const isFinished = i => i.completed && i.position <= 0;
export const isInProgress = i => i.position > 0;
export const isUnstarted = i => !i.completed && i.position <= 0 && i.lastPlayedAt == null;
export const progressFraction = i =>
  i.position > 0 && i.duration > 0 ? Math.min(i.position / i.duration, 1) : null;

export function formatDuration(seconds) {
  const m = Math.round(seconds / 60);
  if (m >= 60) return m % 60 === 0 ? `${m / 60} Std.` : `${Math.floor(m / 60)} Std. ${m % 60} Min.`;
  return `${Math.max(m, 1)} Min.`;
}

// ---- Katalog ----

export const T = (type, id) => ({ type, id });
const PREFIX = { movie: 'm', collection: 'c', series: 's', season: 'n', episode: 'e' };
export const tileKey = t => PREFIX[t.type] + t.id;
const byKey = (a, b) => (tileKey(a.tile) < tileKey(b.tile) ? -1 : tileKey(a.tile) > tileKey(b.tile) ? 1 : 0);
const push = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);
const pad = (n, width) => String(n).padStart(width, '0');

export function episodeOrder(a, b) {
  const ea = a.episodeNumber ?? Number.MAX_SAFE_INTEGER;
  const eb = b.episodeNumber ?? Number.MAX_SAFE_INTEGER;
  return ea !== eb ? ea - eb : compareNames(a.fileName, b.fileName);
}

/** Folgennummer zum Anzeigen; Doppelfolgen („01a - Titel“, „01b - Titel“) behalten ihren Buchstaben. */
export function episodeNo(ep) {
  if (ep.episodeNumber == null) return null;
  const m = ep.fileName.match(/^(\d{1,3})([a-z])(?![\p{L}\p{N}])/iu);
  return m && Number(m[1]) === ep.episodeNumber ? `${ep.episodeNumber}${m[2].toLowerCase()}` : String(ep.episodeNumber);
}

export function resumeEntry(ordered) {
  let last = null;
  for (const i of ordered) {
    if (i.lastPlayedAt != null && i.lastPlayedAt > (last?.lastPlayedAt ?? -Infinity)) last = i;
  }
  if (!last) return null;
  if (isInProgress(last)) return { item: last, date: last.lastPlayedAt };
  const next = ordered.slice(ordered.indexOf(last) + 1).find(i => !isFinished(i));
  return next ? { item: next, date: last.lastPlayedAt } : null;
}

export class Catalog {
  constructor(lib) {
    this.data = lib;
    this.items = new Map(lib.items.map(i => [i.id, i]));
    this.seriesByID = new Map(lib.series.map(s => [s.id, s]));
    this.seasonsByID = new Map(lib.seasons.map(s => [s.id, s]));
    this.collectionsByID = new Map(lib.collections.map(c => [c.id, c]));

    this.seasonsOfSeries = new Map();
    for (const s of lib.seasons) if (this.seriesByID.has(s.seriesID)) push(this.seasonsOfSeries, s.seriesID, s);
    for (const list of this.seasonsOfSeries.values()) list.sort((a, b) => a.number - b.number);

    this.episodesOfSeason = new Map();
    const movies = [];
    for (const i of lib.items) {
      if (i.kind === 'episode') {
        if (this.seasonsByID.has(i.seasonID)) push(this.episodesOfSeason, i.seasonID, i);
      } else movies.push(i);
    }
    for (const list of this.episodesOfSeason.values()) list.sort(episodeOrder);

    this.episodesOfSeries = new Map();
    for (const [sid, seasons] of this.seasonsOfSeries) {
      this.episodesOfSeries.set(sid, seasons.flatMap(s => this.episodesOfSeason.get(s.id) ?? []));
    }

    this.moviesOfCollection = new Map();
    this.standaloneMovies = [];
    for (const m of movies) {
      if (this.collectionsByID.has(m.collectionID)) push(this.moviesOfCollection, m.collectionID, m);
      else this.standaloneMovies.push(m);
    }
    for (const list of this.moviesOfCollection.values()) {
      list.sort((a, b) => a.collectionOrder - b.collectionOrder || compareNames(a.title, b.title));
    }
    this.allMovies = movies;
  }

  /** Katalog, in dem das Video bereits als gesehen gilt (für die Vorschau „Als Nächstes“). */
  completing(id, now = Date.now()) {
    const items = this.data.items.map(i =>
      i.id === id ? { ...i, completed: true, position: 0, lastPlayedAt: now } : i);
    return new Catalog({ ...this.data, items });
  }

  seriesIDOf(ep) { return this.seasonsByID.get(ep.seasonID)?.seriesID ?? null; }
  seriesName(ep) { return this.seriesByID.get(this.seriesIDOf(ep))?.name ?? 'Serie'; }
  seasonNumber(ep) { return this.seasonsByID.get(ep.seasonID)?.number ?? 0; }
  episodeLabel(ep) {
    const s = `Staffel ${this.seasonNumber(ep)}`;
    return ep.episodeNumber != null ? `${s} · Folge ${episodeNo(ep)}` : s;
  }

  // ---- Startseite ----

  continueWatching() {
    const out = [];
    for (const m of this.standaloneMovies) {
      if (isInProgress(m)) out.push({ tile: T('movie', m.id), date: m.lastPlayedAt ?? m.dateAdded });
    }
    for (const members of this.moviesOfCollection.values()) {
      const e = resumeEntry(members);
      if (e) out.push({ tile: T('movie', e.item.id), date: e.date });
    }
    for (const eps of this.episodesOfSeries.values()) {
      const e = resumeEntry(eps);
      if (e) out.push({ tile: T('episode', e.item.id), date: e.date });
    }
    return out.sort((a, b) => b.date - a.date || byKey(a, b));
  }

  rewatch() {
    const out = [];
    for (const m of this.allMovies) {
      if (isFinished(m)) out.push({ tile: T('movie', m.id), date: m.lastPlayedAt ?? m.dateAdded });
    }
    for (const [sid, eps] of this.episodesOfSeason) {
      if (!eps.length) continue;
      if (eps.every(isFinished)) {
        const dates = eps.map(e => e.lastPlayedAt).filter(d => d != null);
        out.push({ tile: T('season', sid), date: dates.length ? Math.max(...dates) : eps[0].dateAdded });
      } else {
        for (const e of eps.filter(isFinished)) {
          out.push({ tile: T('episode', e.id), date: e.lastPlayedAt ?? e.dateAdded });
        }
      }
    }
    return out.sort((a, b) => a.date - b.date || byKey(a, b));
  }

  orderKey(i) {
    if (i.kind === 'episode') {
      return `${this.seriesName(i).toLowerCase()}|${pad(this.seasonNumber(i), 3)}|${pad(i.episodeNumber ?? 99999, 5)}|${i.fileName}`;
    }
    return `${pad(i.collectionOrder, 5)}|${i.title}`;
  }

  recentlyAdded(limit = 40) {
    const sorted = this.data.items
      .map(item => ({ item, key: this.orderKey(item) }))
      .sort((a, b) => b.item.dateAdded - a.item.dateAdded || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const seen = new Set();
    const out = [];
    for (const { item } of sorted) {
      if (item.kind === 'episode') {
        const eps = this.episodesOfSeason.get(item.seasonID);
        if (!eps) continue;
        if (eps.every(isFinished)) {
          if (seen.has(item.seasonID)) continue;
          seen.add(item.seasonID);
          out.push({ tile: T('season', item.seasonID), date: item.dateAdded });
        } else out.push({ tile: T('episode', item.id), date: item.dateAdded });
      } else out.push({ tile: T('movie', item.id), date: item.dateAdded });
      if (out.length >= limit) break;
    }
    return out;
  }

  // ---- Sortierung ----

  seriesSortables() {
    return this.data.series.flatMap(s => {
      const eps = this.episodesOfSeries.get(s.id) ?? [];
      if (!eps.length) return [];
      const watched = eps.map(e => e.lastPlayedAt).filter(d => d != null);
      return [{
        tile: T('series', s.id), name: s.name,
        added: Math.max(...eps.map(e => e.dateAdded)),
        watched: watched.length ? Math.max(...watched) : null,
      }];
    });
  }

  movieSortables() {
    const out = this.standaloneMovies.map(m => ({
      tile: T('movie', m.id), name: m.title, added: m.dateAdded, watched: m.lastPlayedAt,
    }));
    for (const c of this.data.collections) {
      const ms = this.moviesOfCollection.get(c.id) ?? [];
      if (!ms.length) continue;
      const watched = ms.map(m => m.lastPlayedAt).filter(d => d != null);
      out.push({
        tile: T('collection', c.id), name: c.name,
        added: Math.max(...ms.map(m => m.dateAdded)),
        watched: watched.length ? Math.max(...watched) : null,
      });
    }
    return out;
  }

  static sorted(entries, mode) {
    const byName = (a, b) => compareNames(a.name, b.name);
    const byAdded = (a, b) => b.added - a.added || byName(a, b);
    let list;
    if (mode === 'alphabetical') list = [...entries].sort(byName);
    else if (mode === 'recentlyAdded') list = [...entries].sort(byAdded);
    else {
      const watched = entries.filter(e => e.watched != null).sort((a, b) => b.watched - a.watched || byName(a, b));
      list = [...watched, ...entries.filter(e => e.watched == null).sort(byAdded)];
    }
    return list.map(e => e.tile);
  }

  // ---- Wiedergabe-Reihenfolge ----

  nextPlay(id) {
    const cur = this.items.get(id);
    if (!cur) return null;
    return cur.kind === 'episode' ? this.nextAfterEpisode(cur) : this.nextAfterMovie(cur);
  }

  nextAfterEpisode(cur) {
    const sid = this.seriesIDOf(cur);
    if (!sid) return null;
    const eps = this.episodesOfSeries.get(sid) ?? [];
    const idx = eps.findIndex(e => e.id === cur.id);
    if (idx >= 0 && idx + 1 < eps.length) return { itemID: eps[idx + 1].id, start: eps[idx + 1].position };
    for (const e of this.continueWatching()) {
      if (e.tile.type !== 'episode') continue;
      const ep = this.items.get(e.tile.id);
      if (ep && this.seriesIDOf(ep) !== sid) return { itemID: ep.id, start: ep.position };
    }
    let best = null;
    for (const s of this.data.series) {
      if (s.id === sid) continue;
      const list = this.episodesOfSeries.get(s.id) ?? [];
      if (!list.length || !list.every(isUnstarted)) continue;
      const added = Math.max(...list.map(e => e.dateAdded));
      if (!best || added > best.added) best = { added, first: list[0] };
    }
    return best ? { itemID: best.first.id, start: 0 } : null;
  }

  nextAfterMovie(cur) {
    const members = this.moviesOfCollection.get(cur.collectionID);
    if (members) {
      const idx = members.findIndex(m => m.id === cur.id);
      if (idx >= 0 && idx + 1 < members.length) return { itemID: members[idx + 1].id, start: members[idx + 1].position };
    }
    for (const e of this.continueWatching()) {
      if (e.tile.type !== 'movie' || e.tile.id === cur.id) continue;
      const m = this.items.get(e.tile.id);
      if (m) return { itemID: m.id, start: m.position };
    }
    const next = this.allMovies
      .filter(m => m.id !== cur.id && isUnstarted(m))
      .sort((a, b) => b.dateAdded - a.dateAdded || a.collectionOrder - b.collectionOrder || compareNames(a.title, b.title))[0];
    return next ? { itemID: next.id, start: 0 } : null;
  }

  // ---- Kacheln ----

  videos(ref) {
    switch (ref.type) {
      case 'collection': return this.moviesOfCollection.get(ref.id) ?? [];
      case 'series': return this.episodesOfSeries.get(ref.id) ?? [];
      case 'season': return this.episodesOfSeason.get(ref.id) ?? [];
      default: { const i = this.items.get(ref.id); return i ? [i] : []; }
    }
  }

  playTarget(ref) {
    if (ref.type === 'movie' || ref.type === 'episode') {
      const i = this.items.get(ref.id);
      return i ? { itemID: i.id, start: i.position } : null;
    }
    const list = this.videos(ref);
    if (ref.type !== 'season') {
      const e = resumeEntry(list);
      if (e) return { itemID: e.item.id, start: e.item.position };
    }
    return list.length ? { itemID: list[0].id, start: 0 } : null;
  }

  coverFile(ref) {
    const firstCover = list => list?.find(x => x.coverFile)?.coverFile ?? null;
    switch (ref.type) {
      case 'movie': return this.items.get(ref.id)?.coverFile ?? null;
      case 'collection':
        return this.collectionsByID.get(ref.id)?.coverFile ?? firstCover(this.moviesOfCollection.get(ref.id));
      case 'series':
        return this.seriesByID.get(ref.id)?.coverFile ?? firstCover(this.seasonsOfSeries.get(ref.id));
      case 'season': {
        const s = this.seasonsByID.get(ref.id);
        if (!s) return null;
        return s.coverFile ?? this.seriesByID.get(s.seriesID)?.coverFile ?? firstCover(this.seasonsOfSeries.get(s.seriesID));
      }
      default: {
        const e = this.items.get(ref.id);
        return e?.seasonID ? this.coverFile(T('season', e.seasonID)) : null;
      }
    }
  }

  baseInfo(ref) {
    const coverFile = this.coverFile(ref);
    const info = (title, subtitle, progress = null, finished = false) =>
      ({ title, subtitle, coverFile, progress, finished });
    switch (ref.type) {
      case 'movie': {
        const m = this.items.get(ref.id);
        if (!m) return info('?', '');
        let sub = m.duration > 0 ? formatDuration(m.duration) : 'Film';
        if (isInProgress(m) && m.duration > 0) sub = `noch ${formatDuration(Math.max(m.duration - m.position, 60))}`;
        return info(m.title, sub, progressFraction(m), isFinished(m));
      }
      case 'episode': {
        const e = this.items.get(ref.id);
        if (!e) return info('?', '');
        return info(this.seriesName(e), this.episodeLabel(e), progressFraction(e), isFinished(e));
      }
      case 'season': {
        const s = this.seasonsByID.get(ref.id);
        return info(this.seriesByID.get(s?.seriesID)?.name ?? 'Serie', `Staffel ${s?.number ?? 0}`, null, true);
      }
      case 'series': {
        const seasons = (this.seasonsOfSeries.get(ref.id) ?? []).filter(s => this.episodesOfSeason.get(s.id)?.length).length;
        const n = (this.episodesOfSeries.get(ref.id) ?? []).length;
        const count = n === 1 ? '1 Folge' : `${n} Folgen`;
        return info(this.seriesByID.get(ref.id)?.name ?? 'Serie', seasons <= 1 ? count : `${seasons} Staffeln · ${count}`);
      }
      default: {
        const n = (this.moviesOfCollection.get(ref.id) ?? []).length;
        return info(this.collectionsByID.get(ref.id)?.name ?? 'Filmreihe', n === 1 ? '1 Film' : `${n} Filme`);
      }
    }
  }
}

// ---- Suche ----

const fold = s => (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function search(cat, query) {
  const q = fold(query.trim());
  if (!q) return { series: [], movies: [] };
  const rank = name => {
    const n = fold(name);
    return n.startsWith(q) ? 0 : n.includes(q) ? 1 : null;
  };
  const inFile = i => fold(i.fileName).includes(q) || fold(i.title).includes(q);

  const series = [];
  for (const s of cat.data.series) {
    const eps = cat.episodesOfSeries.get(s.id) ?? [];
    if (!eps.length) continue;
    const r = rank(s.name) ?? (eps.some(inFile) ? 2 : null);
    if (r != null) series.push({ tile: T('series', s.id), name: s.name, rank: r });
  }
  const movies = [];
  const shown = new Set();
  for (const c of cat.data.collections) {
    const r = cat.moviesOfCollection.get(c.id)?.length ? rank(c.name) : null;
    if (r != null) {
      movies.push({ tile: T('collection', c.id), name: c.name, rank: r });
      shown.add(c.id);
    }
  }
  for (const m of cat.allMovies) {
    if (shown.has(m.collectionID)) continue;
    const r = rank(m.title) ?? (fold(m.fileName).includes(q) ? 1 : null);
    if (r != null) movies.push({ tile: T('movie', m.id), name: m.title, rank: r });
  }
  const order = (a, b) => a.rank - b.rank || compareNames(a.name, b.name);
  return { series: series.sort(order).map(x => x.tile), movies: movies.sort(order).map(x => x.tile) };
}
