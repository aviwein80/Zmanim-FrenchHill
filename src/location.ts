/**
 * Board location: offline presets, validation and persistence. Pure (no DOM), except for the
 * `localStorage` helpers which fail soft.
 */

export interface BoardLocation {
  name: string;
  lat: number;
  lon: number;
  /** IANA timezone, e.g. "Asia/Jerusalem" */
  tzid: string;
  /** Israel holiday + parsha schedule */
  il: boolean;
  /** Candle lighting minutes before Shkiah suggested for this city (40 / 20 / 18) */
  defaultCandleOffset: number;
}

export interface PresetCity extends BoardLocation {
  /** Short region shown in the picker ("Israel", "Jerusalem", "NJ, USA" …); not persisted */
  region: string;
}

export const LOCATION_KEY = 'frenchhill-board:location:v1';

/** Zmanim need a real sunrise and sunset every day: stay well clear of the polar circles. */
export const MAX_ABS_LATITUDE = 64;

const IL = 'Asia/Jerusalem';
const NY = 'America/New_York';

function city(name: string, region: string, lat: number, lon: number, tzid: string): PresetCity {
  const il = isIsraelTz(tzid);
  return { name, region, lat, lon, tzid, il, defaultCandleOffset: candleOffsetFor(name, il) };
}

/** Built-in cities (no internet needed). The first entry is the default. */
export const PRESETS: readonly PresetCity[] = [
  city('French Hill', 'Jerusalem', 31.805, 35.24, IL),
  city('Jerusalem', 'Israel', 31.7683, 35.2137, IL),
  city('Bet Shemesh', 'Israel', 31.747, 34.9881, IL),
  city("Modi'in", 'Israel', 31.8969, 35.0095, IL),
  city('Efrat', 'Israel', 31.6531, 35.1497, IL),
  city('Tel Aviv', 'Israel', 32.0853, 34.7818, IL),
  city("Ra'anana", 'Israel', 32.1848, 34.8713, IL),
  city('Haifa', 'Israel', 32.794, 34.9896, IL),
  city('Tzfat', 'Israel', 32.9646, 35.496, IL),
  city("Be'er Sheva", 'Israel', 31.2518, 34.7913, IL),
  city('New York', 'NY, USA', 40.7128, -74.006, NY),
  city('Lakewood', 'NJ, USA', 40.0821, -74.2097, NY),
  city('Monsey', 'NY, USA', 41.1112, -74.0685, NY),
  city('Teaneck', 'NJ, USA', 40.8976, -74.016, NY),
  city('Five Towns', 'NY, USA', 40.6215, -73.7268, NY),
  city('Los Angeles', 'CA, USA', 34.0522, -118.2437, 'America/Los_Angeles'),
  city('Chicago', 'IL, USA', 41.8781, -87.6298, 'America/Chicago'),
  city('Miami', 'FL, USA', 25.7617, -80.1918, NY),
  city('Baltimore', 'MD, USA', 39.2904, -76.6122, NY),
  city('Cleveland', 'OH, USA', 41.4993, -81.6944, NY),
  city('Boston', 'MA, USA', 42.3601, -71.0589, NY),
  city('Toronto', 'Canada', 43.6532, -79.3832, 'America/Toronto'),
  city('Montreal', 'Canada', 45.5019, -73.5674, 'America/Toronto'),
  city('London', 'UK', 51.5074, -0.1278, 'Europe/London'),
  city('Manchester', 'UK', 53.4808, -2.2426, 'Europe/London'),
  city('Melbourne', 'Australia', -37.8136, 144.9631, 'Australia/Melbourne'),
  city('Johannesburg', 'South Africa', -26.2041, 28.0473, 'Africa/Johannesburg'),
];

export const DEFAULT_LOCATION: Readonly<BoardLocation> = toLocation(PRESETS[0]);

export function isIsraelTz(tzid: string): boolean {
  return tzid === IL || tzid === 'Asia/Tel_Aviv';
}

/** 40 for Jerusalem (incl. French Hill) & Bet Shemesh (their custom), 20 elsewhere in Israel, 18 in the diaspora. */
export function candleOffsetFor(name: string, il: boolean): number {
  if (!il) return 18;
  return /jerusalem|yerushalayim|french hill|הגבעה הצרפתית|bet shemesh|beit shemesh/i.test(name) ? 40 : 20;
}

/** Strip a preset (or anything wider) down to exactly the persisted fields. */
export function toLocation(l: BoardLocation): BoardLocation {
  return { name: l.name, lat: l.lat, lon: l.lon, tzid: l.tzid, il: l.il, defaultCandleOffset: l.defaultCandleOffset };
}

const tzOk = new Map<string, boolean>();
/** True when this engine's Intl knows the IANA zone (memoised; a bad zone would throw later). */
export function isValidTimeZone(tzid: unknown): tzid is string {
  if (typeof tzid !== 'string' || !tzid || tzid.length > 64) return false;
  let ok = tzOk.get(tzid);
  if (ok === undefined) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tzid });
      ok = true;
    } catch {
      ok = false;
    }
    if (tzOk.size > 32) tzOk.clear();
    tzOk.set(tzid, ok);
  }
  return ok;
}

const CANDLE_VALUES = [40, 20, 18];

/** Validate untrusted stored / fetched data. Returns null when unusable. */
export function parseLocation(raw: unknown): BoardLocation | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const lat = Number(o.lat);
  const lon = Number(o.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > MAX_ABS_LATITUDE || Math.abs(lon) > 180) return null;
  if (!isValidTimeZone(o.tzid)) return null;
  const tzid = isIsraelTz(o.tzid) ? IL : o.tzid;
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 60) : formatCoords(lat, lon);
  const il = typeof o.il === 'boolean' ? o.il : isIsraelTz(tzid);
  const dco = Number(o.defaultCandleOffset);
  return {
    name,
    lat,
    lon,
    tzid,
    il,
    defaultCandleOffset: CANDLE_VALUES.includes(dco) ? dco : candleOffsetFor(name, il),
  };
}

export function formatCoords(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${ns}, ${Math.abs(lon).toFixed(2)}°${ew}`;
}

/** Same place (to ~1 km)? Used to scope cached weather to the active location. */
export function samePlace(a: { lat: number; lon: number }, b: { lat: number; lon: number }): boolean {
  return Math.abs(a.lat - b.lat) < 0.01 && Math.abs(a.lon - b.lon) < 0.01;
}

/** Nearest built-in city within `maxKm`, else null (offline naming fallback for "my location"). */
export function nearestPreset(lat: number, lon: number, maxKm = 15): PresetCity | null {
  let best: PresetCity | null = null;
  let bestKm = maxKm;
  for (const p of PRESETS) {
    const km = distanceKm(lat, lon, p.lat, p.lon);
    if (km <= bestKm) {
      best = p;
      bestKm = km;
    }
  }
  return best;
}

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function loadLocation(): BoardLocation {
  try {
    const s = localStorage.getItem(LOCATION_KEY);
    return (s && parseLocation(JSON.parse(s))) || { ...DEFAULT_LOCATION };
  } catch {
    return { ...DEFAULT_LOCATION };
  }
}

export function saveLocation(l: BoardLocation): void {
  try {
    localStorage.setItem(LOCATION_KEY, JSON.stringify(toLocation(l)));
  } catch {
    /* storage full / disabled: the location stays in memory for this session */
  }
}
