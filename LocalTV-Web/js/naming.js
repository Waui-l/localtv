// Erkennt aus Datei- und Ordnernamen, ob es ein Film oder eine Serienfolge ist.

const TAGS = /(?<![\p{L}\p{N}])(2160p|1080p|720p|480p|x264|x265|h\.?264|h\.?265|hevc|blu-?ray|brrip|webrip|web-dl|dvdrip|hdtv)(?![\p{L}\p{N}])/iu;
const SEASON_DIR = /^(?:staffel|season|s)[\s._-]*(\d{1,2})$/i;
const SPECIALS_DIR = /^(specials?|extras)$/i;
const SHOWS_DIR = /^(serien|series|tv[\s-]?shows?)$/i;

export function cleanName(s) {
  return (s ?? '')
    .replace(/[._]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—]+/, '')
    .replace(/[\s\-–—\[(]+$/, '')
    .trim();
}

// Punkte und Unterstriche sind nur dann Trennzeichen, wenn der Name keine Leerzeichen hat („Bo, Flo & Co.“ bleibt).
// iPhone, iPad und Mac liefern Umlaute teils zerlegt (NFD), hier gilt überall die übliche Form.
const tidy = s => {
  const name = (s ?? '').normalize('NFC').trim();
  return /\s/.test(name) ? name.replace(/\s{2,}/g, ' ') : cleanName(name) || name;
};
const baseName = fileName => fileName.normalize('NFC').replace(/\.[A-Za-z0-9]{2,4}$/, '');

// ---- Ordner ----

/** „Staffel 3“ → 3, „Specials“ → 0, sonst null. */
export function seasonOfFolder(name) {
  const clean = (name ?? '').normalize('NFC').trim();
  const m = clean.match(SEASON_DIR);
  if (m) return Number(m[1]);
  return SPECIALS_DIR.test(clean) ? 0 : null;
}

/** Vorschlag für Ordner, die anders heißen: „Nektons Staffel 3“, „2. Staffel“ oder eine einzelne kleine Zahl. */
export function guessSeason(name) {
  const m = name.match(/(?:staffel|season)[\s._-]*(\d{1,2})(?!\d)/i) ?? name.match(/(?<!\d)(\d{1,2})\.?[\s._-]*(?:staffel|season)/i);
  if (m) return Number(m[1]);
  const numbers = name.match(/\d+/g) ?? [];
  return numbers.length === 1 && numbers[0].length <= 2 ? Number(numbers[0]) : null;
}

/**
 * Findet heraus, welche Ordner Serien sind. `paths`: Ordnerfolge jeder Datei, `picked`: als Serienordner ausgewählt.
 * Liefert zu einer Ordnerfolge { dir, series, sub } (sub = Staffelordner oder null) oder null, wenn keine Serie.
 */
export function findSeries(paths, picked = false) {
  const dirs = new Set();
  const add = (path, length) => dirs.add(path.slice(0, length).join('/'));
  for (const path of paths) {
    const season = path.findIndex((name, i) => i > 0 && seasonOfFolder(name) != null);
    if (season > 0 && !SHOWS_DIR.test(path[season - 1])) add(path, season);
    const shows = path.findIndex(name => SHOWS_DIR.test(name));
    if (shows >= 0 && path.length > shows + 1 && seasonOfFolder(path[shows + 1]) == null) add(path, shows + 2);
  }
  if (picked) {
    const root = paths.find(p => p.length)?.[0];
    const isSeries = dirs.has(root) || paths.some(p => seasonOfFolder(p[1]) != null);
    // Ein Ordner voller Serienordner: jede Serie einzeln, auch die ohne Staffelordner.
    const holdsSeries = !isSeries && (SHOWS_DIR.test(root ?? '') || [...dirs].some(d => d.split('/').length === 2));
    if (holdsSeries) paths.filter(p => p.length > 1).forEach(p => add(p, 2));
    else if (root) dirs.add(root);
  }
  return path => {
    for (let n = 1; n <= path.length; n++) {
      const dir = path.slice(0, n).join('/');
      if (dirs.has(dir)) return { dir, series: tidy(path[n - 1]), sub: path[n]?.normalize('NFC') ?? null };
    }
    return null;
  };
}

// ---- Dateien ----

const NOT_IN_WORD = '(?<![\\p{L}\\p{N}])';
const WITH_SEASON = [
  `^(.*?)${NOT_IN_WORD}s(\\d{1,2})[\\s._-]*e(\\d{1,3})(?!\\d)`,
  `^(.*?)${NOT_IN_WORD}(\\d{1,2})x(\\d{2,3})(?!\\d)`,
  `^(.*?)${NOT_IN_WORD}(?:staffel|season)[\\s._-]*(\\d{1,2})[\\s._-]*(?:folge|episode|ep|e)[\\s._-]*(\\d{1,3})(?!\\d)`,
].map(source => new RegExp(source, 'iu'));
const EPISODE_ONLY = new RegExp(`^(.*?)${NOT_IN_WORD}(?:folge|episode|ep|e)[\\s._-]*(\\d{1,3})(?!\\d)`, 'iu');
// „01 - Titel“, „01a - Titel“, „12. Titel“, „03_Titel“, „04 Titel“ oder nur „05“; nicht „100% Wolf“ oder „8-Bit“.
const LEADING = /^(\d{1,3})[a-z]?(?:\s+[-–—:]\s*|[-–—:)]\s+|\.\s+|_+|$)(.*)$/i;
const LEADING_ZERO = /^(0\d{1,2})[a-z]?[\s.-]+(.*)$/i;

/** Folge innerhalb eines Serienordners. `season` ist nur gesetzt, wenn sie im Dateinamen steht. */
export function parseEpisode(fileName) {
  const base = baseName(fileName);
  for (const pattern of WITH_SEASON) {
    const m = base.match(pattern);
    if (m) return { season: Number(m[2]), episode: Number(m[3]), title: '' };
  }
  let m = base.match(LEADING) ?? base.match(LEADING_ZERO);
  if (m) return { season: null, episode: Number(m[1]) || null, title: tidy(m[2]) };
  m = base.match(EPISODE_ONLY);
  if (m) return { season: null, episode: Number(m[2]), title: '' };
  return { season: null, episode: null, title: tidy(base) };
}

/** Datei ohne erkannten Serienordner. */
export function parseName(fileName, folders = []) {
  const base = baseName(fileName);
  for (const pattern of WITH_SEASON) {
    const m = base.match(pattern);
    if (!m) continue;
    return {
      kind: 'episode',
      title: '',
      series: cleanName(m[1].replace(TAGS, '')) || tidy(folders.at(-1)) || 'Unbekannte Serie',
      season: Number(m[2]),
      episode: Number(m[3]),
    };
  }
  const tag = base.match(TAGS);
  const title = cleanName(tag ? base.slice(0, tag.index) : base) || cleanName(base) || base;
  return { kind: 'movie', title };
}
