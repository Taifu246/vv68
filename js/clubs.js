// Clubnamen: '2', 'VV' en leestekens doen er niet toe bij het vergelijken. Puur (ook voor tools/).

const PREFIXES = new Set(['vv', 'fc', 'sc', 'sv', 'st', 'csv', 'cvv', 'hsc', 'lac']);
const ALIASES = { bequickd: 'bequick', bequickdokkum: 'bequick', marrumwardy: 'marrum' };

/** 'GAVC 2' -> 'GAVC', 'Blauwwit JO19-1' -> 'Blauwwit'. */
export const clubOf = (team) => String(team ?? '').trim().replace(/\s+(\d+|[A-Z]{2}\d+(-\d+)?)$/, '');

/** Eén sleutel per vereniging, los van teamnummer en schrijfwijze. */
export function clubKey(team) {
  const text = clubOf(team).normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/\./g, '');
  const words = text.split(/[^a-z0-9]+/).filter((w) => w && !PREFIXES.has(w) && !/^\d+$/.test(w));
  const joined = words.join('') || text.replace(/[^a-z0-9]/g, '') || 'club';
  return ALIASES[joined] ?? joined;
}

/** Letters voor een club zonder logo. */
export function initials(team) {
  const words = clubOf(team).replace(/['’]\d+/g, '').split(/[\s/]+/).filter((w) => w && !['en', 'st', 'vv', 'sc'].includes(w.toLowerCase()));
  return (words.length === 1 ? words[0].slice(0, 3) : words.slice(0, 3).map((w) => w[0]).join('')).toUpperCase();
}
