// Erkennt aus Datei- und Ordnernamen, ob es ein Film oder eine Serienfolge ist.

const TAGS = /(?<![\p{L}\p{N}])(2160p|1080p|720p|480p|x264|x265|h\.?264|h\.?265|hevc|blu-?ray|brrip|webrip|web-dl|dvdrip|hdtv)(?![\p{L}\p{N}])/iu;
const SEASON_DIR = /^(?:staffel|season|s)[\s._-]*(\d{1,2})$/i;
const SPECIALS_DIR = /^(specials?|extras)$/i;

export function cleanName(s) {
  return (s ?? '')
    .replace(/[._]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—]+/, '')
    .replace(/[\s\-–—\[(]+$/, '')
    .trim();
}

export function parseName(fileName, folders = []) {
  const base = fileName.replace(/\.[A-Za-z0-9]{2,4}$/, '');
  const parent = folders.at(-1) ?? '';
  let folderSeason = null;
  let folderSeries = null;
  const dir = parent.match(SEASON_DIR);
  if (dir || SPECIALS_DIR.test(parent)) {
    folderSeason = dir ? Number(dir[1]) : 0;
    folderSeries = folders.at(-2) ?? null;
  }

  const episode = (prefix, season, number) => ({
    kind: 'episode',
    title: '',
    series: cleanName(prefix.replace(TAGS, '')) || cleanName(folderSeries)
      || (folderSeason == null ? cleanName(parent) : '') || 'Unbekannte Serie',
    season: Number(season),
    episode: Number(number),
  });

  let m;
  if ((m = base.match(/^(.*?)(?<![\p{L}\p{N}])s(\d{1,2})[\s._-]*e(\d{1,3})(?!\d)/iu))) return episode(m[1], m[2], m[3]);
  if ((m = base.match(/^(.*?)(?<![\p{L}\p{N}])(\d{1,2})x(\d{2,3})(?!\d)/iu))) return episode(m[1], m[2], m[3]);
  if ((m = base.match(/^(.*?)(?<![\p{L}\p{N}])(?:staffel|season)[\s._-]*(\d{1,2})[\s._-]*(?:folge|episode|ep|e)[\s._-]*(\d{1,3})(?!\d)/iu))) {
    return episode(m[1], m[2], m[3]);
  }
  if (folderSeason != null
      && (m = base.match(/^(.*?)(?<![\p{L}\p{N}])(?:folge|episode|ep|e)[\s._-]*(\d{1,3})(?!\d)/iu))) {
    return episode(m[1], folderSeason, m[2]);
  }

  const tag = base.match(TAGS);
  const title = cleanName(tag ? base.slice(0, tag.index) : base) || cleanName(base) || base;
  return { kind: 'movie', title };
}
