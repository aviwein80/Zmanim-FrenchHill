import { CandleLightingEvent, Location, Zmanim, calendar, flags } from '@hebcal/core';
import { DEFAULT_LOCATION, type BoardLocation } from './location';
import { addDays, civilDate, ymdKey, ymdToHebcalDate, type YMD } from './time';

export type ZmanId =
  | 'alot'
  | 'misheyakir'
  | 'netz'
  | 'shmaMGA'
  | 'shmaGRA'
  | 'tfillaMGA'
  | 'tfillaGRA'
  | 'chatzot'
  | 'minchaGedola'
  | 'minchaKetana'
  | 'plag'
  | 'candles'
  | 'shkiah'
  | 'tzeit'
  | 'tzeitRT'
  | 'chatzotLayla';

/** "up" = earliest-permitted zman (round seconds up); "down" = deadline (round down). */
export type Rounding = 'up' | 'down';

export interface ZmanDef {
  id: ZmanId;
  /** English name */
  en: string;
  /** Short qualifier shown after the name (MGA / GRA / Sunrise …) */
  q: string;
  /** Hebrew name */
  he: string;
  round: Rounding;
}

/** A second opinion shown alongside the main time (display only; never drives next/past/sort). */
export interface ZmanAlt {
  /** Short label for the list row, e.g. "72 min" */
  q: string;
  /** Full label for the hero / overlay, e.g. "MGA 72 min" */
  label: string;
  exact: number;
  time: number;
}

export interface Zman {
  id: ZmanId;
  en: string;
  q: string;
  he: string;
  /** Exact astronomical instant (ms, whole seconds) */
  exact: number;
  /** Displayed / effective instant: `exact` rounded to the minute per `round` */
  time: number;
  /** Secondary opinion (MGA 72 min on the MGA rows), else null */
  alt: ZmanAlt | null;
}

/** Displayed (rounded) times that bound the five sky phases of the auto theme. */
export interface SkyAnchors {
  alot: number;
  netz: number;
  chatzot: number;
  plag: number;
  tzeit: number;
}

export interface DaySchedule {
  key: string;
  ymd: YMD;
  /**
   * Chronological: 13 entries (14 on Erev Shabbat / Erev Yom Tov), plus Rabbeinu Tam and
   * Chatzot HaLayla when enabled (16 at most). Zmanim that do not occur (e.g. 16.1° dawn in a
   * London June) are left out.
   */
  zmanim: Zman[];
  /** Exact solar anchors used by the arc */
  netz: number;
  chatzot: number;
  shkiah: number;
  sky: SkyAnchors;
}

/** Display order / definitions. Chronological sort is still applied per day. */
export const ZMAN_DEFS: readonly ZmanDef[] = [
  { id: 'alot', en: 'Alot HaShachar', q: '', he: 'עלות השחר', round: 'down' },
  { id: 'misheyakir', en: 'Misheyakir', q: 'Tallit & Tefillin', he: 'משיכיר', round: 'up' },
  { id: 'netz', en: 'Netz HaChama', q: 'Sunrise', he: 'הנץ החמה', round: 'up' },
  { id: 'shmaMGA', en: 'Sof Zman Kriat Shema', q: 'MGA 16.1°', he: 'סוף זמן ק״ש מג״א', round: 'down' },
  { id: 'shmaGRA', en: 'Sof Zman Kriat Shema', q: 'GRA', he: 'סוף זמן ק״ש גר״א', round: 'down' },
  { id: 'tfillaMGA', en: 'Sof Zman Tefillah', q: 'MGA 16.1°', he: 'סוף זמן תפילה מג״א', round: 'down' },
  { id: 'tfillaGRA', en: 'Sof Zman Tefillah', q: 'GRA', he: 'סוף זמן תפילה גר״א', round: 'down' },
  { id: 'chatzot', en: 'Chatzot', q: 'Midday', he: 'חצות היום', round: 'down' },
  { id: 'minchaGedola', en: 'Mincha Gedola', q: '', he: 'מנחה גדולה', round: 'up' },
  { id: 'minchaKetana', en: 'Mincha Ketana', q: '', he: 'מנחה קטנה', round: 'up' },
  { id: 'plag', en: 'Plag HaMincha', q: '', he: 'פלג המנחה', round: 'up' },
  { id: 'candles', en: 'Candle Lighting', q: '', he: 'הדלקת נרות', round: 'down' },
  { id: 'shkiah', en: 'Shkiah', q: 'Sunset', he: 'שקיעת החמה', round: 'down' },
  { id: 'tzeit', en: 'Tzeit HaKochavim', q: 'Nightfall', he: 'צאת הכוכבים', round: 'up' },
  { id: 'tzeitRT', en: 'Rabbeinu Tam', q: '72 min', he: 'צאת הכוכבים ר״ת', round: 'up' },
  { id: 'chatzotLayla', en: 'Chatzot HaLayla', q: 'Midnight', he: 'חצות הלילה', round: 'down' },
];

const DEF_BY_ID = new Map<ZmanId, ZmanDef>(ZMAN_DEFS.map((d) => [d.id, d]));
const ORDER = new Map<ZmanId, number>(ZMAN_DEFS.map((d, i) => [d.id, i]));

export const CANDLE_OPTIONS = [40, 20, 18] as const;
export type CandleMins = (typeof CANDLE_OPTIONS)[number];

const MINUTE = 60_000;
const RABBEINU_TAM_MS = 72 * MINUTE;

/** A board location plus its hebcal Location (sea-level calculations, like most luachot). */
export interface Place {
  readonly name: string;
  readonly tzid: string;
  readonly il: boolean;
  readonly lat: number;
  readonly lon: number;
  readonly hebcal: Location;
}

export function makePlace(loc: Pick<BoardLocation, 'name' | 'lat' | 'lon' | 'tzid' | 'il'>): Place {
  return {
    name: loc.name,
    tzid: loc.tzid,
    il: loc.il,
    lat: loc.lat,
    lon: loc.lon,
    hebcal: new Location(loc.lat, loc.lon, loc.il, loc.tzid, loc.name, loc.il ? 'IL' : 'XX', undefined, 0),
  };
}

/** French Hill, Jerusalem */
export const DEFAULT_PLACE: Place = makePlace(DEFAULT_LOCATION);
/** hebcal Location of the default place (kept for tests and tools). */
export const BOARD_LOCATION = DEFAULT_PLACE.hebcal;

/** Optional night zmanim (both default ON in Settings; off here so the pure API stays minimal). */
export interface NightOptions {
  rabbeinuTam: boolean;
  chatzotLayla: boolean;
}
export const NO_NIGHT: Readonly<NightOptions> = { rabbeinuTam: false, chatzotLayla: false };

export function roundToMinute(ms: number, round: Rounding): number {
  return round === 'up' ? Math.ceil(ms / MINUTE) * MINUTE : Math.floor(ms / MINUTE) * MINUTE;
}

function makeZman(id: ZmanId, exact: number, overrides?: Partial<Pick<Zman, 'q'>> & { round?: Rounding }): Zman {
  const def = DEF_BY_ID.get(id)!;
  const round = overrides?.round ?? def.round;
  return {
    id,
    en: def.en,
    q: overrides?.q ?? def.q,
    he: def.he,
    exact,
    time: roundToMinute(exact, round),
    alt: null,
  };
}

/** MGA row: main = 16.1° (as MyZmanim), secondary = fixed 72 minutes. Both are deadlines (round down). */
function makeMGA(id: 'shmaMGA' | 'tfillaMGA', exact161: number, exact72: number): Zman {
  const zm = makeZman(id, exact161);
  zm.alt = { q: '72 min', label: 'MGA 72 min', exact: exact72, time: roundToMinute(exact72, 'down') };
  return zm;
}

/** MGA row; where the sun never reaches 16.1° (high-latitude summer) the 72-min opinion is the main time. */
function makeMGARow(id: 'shmaMGA' | 'tfillaMGA', exact161: number, exact72: number): Zman {
  return Number.isFinite(exact161) ? makeMGA(id, exact161, exact72) : makeZman(id, exact72, { q: 'MGA 72 min' });
}

const HALF_HOUR = 30 * MINUTE;

interface CandleInfo {
  exact: number;
  afterTzeit: boolean;
}

/**
 * Candle lighting for this civil day, if any (Erev Shabbat / Erev Yom Tov).
 * hebcal also returns the "from nightfall" cases (Shabbat → Yom Tov, Rosh Hashana night 2).
 */
function findCandleLighting(date: Date, candleMins: number, place: Place): CandleInfo | null {
  const events = calendar({
    start: date,
    end: date,
    location: place.hebcal,
    il: place.il,
    candlelighting: true,
    candleLightingMins: candleMins,
  });
  for (const ev of events) {
    if (ev instanceof CandleLightingEvent) {
      return {
        exact: ev.eventTime.getTime(),
        afterTzeit: (ev.getFlags() & flags.LIGHT_CANDLES_TZEIS) !== 0,
      };
    }
  }
  return null;
}

const valid = (ms: number): boolean => Number.isFinite(ms);

/**
 * Compute the full chronological zmanim list for one civil day at `place` (default French Hill).
 * Rabbeinu Tam (Shkiah + 72 min, rounded up) and Chatzot HaLayla (midpoint of the coming night,
 * hebcal `chatzotNight()` of the next day, rounded down) are appended when enabled.
 */
export function computeDay(
  ymd: YMD,
  candleMins: number,
  place: Place = DEFAULT_PLACE,
  night: Readonly<NightOptions> = NO_NIGHT,
): DaySchedule {
  const date = ymdToHebcalDate(ymd);
  const z = new Zmanim(place.hebcal, date, false);
  const netz = z.sunrise().getTime();
  const shkiah = z.sunset().getTime();
  const chatzot = z.chatzot().getTime();
  const tzeit = z.tzeit().getTime();

  const list: Zman[] = [
    makeZman('alot', z.alotHaShachar().getTime()),
    makeZman('misheyakir', z.misheyakir().getTime()),
    makeZman('netz', netz),
    makeMGARow('shmaMGA', z.sofZmanShmaMGA16Point1().getTime(), z.sofZmanShmaMGA().getTime()),
    makeZman('shmaGRA', z.sofZmanShma().getTime()),
    makeMGARow('tfillaMGA', z.sofZmanTfillaMGA16Point1().getTime(), z.sofZmanTfillaMGA().getTime()),
    makeZman('tfillaGRA', z.sofZmanTfilla().getTime()),
    makeZman('chatzot', chatzot),
    // MyZmanim "Lechumra": the later of Chatzot + 30 min and half a seasonal hour after Chatzot.
    makeZman('minchaGedola', Math.max(chatzot + HALF_HOUR, z.minchaGedola().getTime())),
    makeZman('minchaKetana', z.minchaKetana().getTime()),
    makeZman('plag', z.plagHaMincha().getTime()),
    makeZman('shkiah', shkiah),
    makeZman('tzeit', tzeit),
  ];
  if (night.rabbeinuTam) list.push(makeZman('tzeitRT', shkiah + RABBEINU_TAM_MS));
  if (night.chatzotLayla) {
    // hebcal's chatzotNight() is the midpoint of the night *before* that date's sunrise.
    const next = new Zmanim(place.hebcal, ymdToHebcalDate(addDays(ymd, 1)), false);
    list.push(makeZman('chatzotLayla', next.chatzotNight().getTime()));
  }

  // Tie-break order for equal minutes; "from Tzeit" candle lighting sorts right after Tzeit.
  let candleRank = ORDER.get('candles')!;
  const candles = valid(shkiah) ? findCandleLighting(date, candleMins, place) : null;
  if (candles) {
    if (candles.afterTzeit) {
      candleRank = ORDER.get('tzeit')! + 0.5;
      // hebcal rounds this event to the *nearest* minute, which can land up to 30 s before
      // nightfall. It is computed as tzeit(8.5°) — the same Tzeit as ours — so use our exact
      // value and round it up: never earlier than the Tzeit row.
      const exact = valid(tzeit) ? Math.max(candles.exact, tzeit) : candles.exact;
      list.push(makeZman('candles', exact, { q: 'from Tzeit', round: 'up' }));
    } else {
      // Computed here rather than taken from hebcal, which silently replaces 18 with its own
      // Israeli city default: floor(Shkiah) − offset, exactly as hebcal's sunsetOffset().
      list.push(makeZman('candles', roundToMinute(shkiah, 'down') - candleMins * MINUTE, { q: `${candleMins} min` }));
    }
  }
  const rank = (zm: Zman): number => (zm.id === 'candles' ? candleRank : ORDER.get(zm.id)!);
  const zmanim = list.filter((zm) => valid(zm.time));
  zmanim.sort((a, b) => a.time - b.time || rank(a) - rank(b));

  const timeOf = (id: ZmanId): number => {
    const zm = zmanim.find((x) => x.id === id);
    return zm ? zm.time : NaN;
  };
  const netzT = timeOf('netz');
  const alotT = timeOf('alot');
  const tzeitT = timeOf('tzeit');
  const sky: SkyAnchors = {
    // Where 16.1° / 8.5° never happen (high-latitude summer) fall back to 72 min either side.
    alot: valid(alotT) ? alotT : netzT - RABBEINU_TAM_MS,
    netz: netzT,
    chatzot: timeOf('chatzot'),
    plag: timeOf('plag'),
    tzeit: valid(tzeitT) ? tzeitT : roundToMinute(shkiah + RABBEINU_TAM_MS, 'up'),
  };

  return { key: ymdKey(ymd), ymd, zmanim, netz, chatzot, shkiah, sky };
}

/** Tiny bounded cache so a day is computed once, not every second. */
export class DayCache {
  private readonly map = new Map<string, DaySchedule>();
  private candleMins: number;
  private placeRef: Place;
  private night: NightOptions;
  private readonly max: number;

  constructor(candleMins: number, place: Place = DEFAULT_PLACE, night: Readonly<NightOptions> = NO_NIGHT, max = 4) {
    this.candleMins = candleMins;
    this.placeRef = place;
    this.night = { ...night };
    this.max = max;
  }

  get place(): Place {
    return this.placeRef;
  }

  setCandleMins(mins: number): void {
    if (mins !== this.candleMins) {
      this.candleMins = mins;
      this.map.clear();
    }
  }

  setPlace(place: Place): void {
    if (place !== this.placeRef) {
      this.placeRef = place;
      this.map.clear();
    }
  }

  setNight(night: Readonly<NightOptions>): void {
    if (night.rabbeinuTam !== this.night.rabbeinuTam || night.chatzotLayla !== this.night.chatzotLayla) {
      this.night = { rabbeinuTam: night.rabbeinuTam, chatzotLayla: night.chatzotLayla };
      this.map.clear();
    }
  }

  get(ymd: YMD): DaySchedule {
    const key = ymdKey(ymd);
    const hit = this.map.get(key);
    if (hit) return hit;
    const day = computeDay(ymd, this.candleMins, this.placeRef, this.night);
    if (this.map.size >= this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, day);
    return day;
  }

  get size(): number {
    return this.map.size;
  }
}

export interface BoardState {
  /** The civil day containing `now` (at the board location) */
  today: DaySchedule;
  /**
   * The day whose zmanim the board shows: usually today; tomorrow once today's last zman has
   * passed; yesterday after civil midnight while its Chatzot HaLayla is still ahead.
   */
  shown: DaySchedule;
  isTomorrow: boolean;
  /** Index into `shown.zmanim` of the next upcoming zman */
  nextIndex: number;
  next: Zman;
  /** Displayed time of the zman before `next` (start of the UP NEXT progress bar) */
  prevTime: number;
}

function lastTime(day: DaySchedule): number {
  return day.zmanim.length ? day.zmanim[day.zmanim.length - 1].time : -Infinity;
}

/**
 * Next upcoming zman. Once the last zman of the civil day has passed (Tzeit, or Rabbeinu Tam /
 * Chatzot HaLayla when enabled) the board rolls over to tomorrow's list, so the hero becomes
 * tomorrow's Alot HaShachar. Chatzot HaLayla can fall after civil midnight; until it passes the
 * board keeps counting down to it on the previous day's list.
 */
export function getBoardState(now: number, cache: DayCache): BoardState {
  const todayYmd = civilDate(now, cache.place.tzid);
  const today = cache.get(todayYmd);
  const prev = cache.get(addDays(todayYmd, -1));
  let shown = today;
  let isTomorrow = false;
  if (now < lastTime(prev)) {
    shown = prev;
  } else if (now >= lastTime(today)) {
    shown = cache.get(addDays(todayYmd, 1));
    isTomorrow = true;
  }
  let nextIndex = shown.zmanim.findIndex((zm) => zm.time > now);
  if (nextIndex < 0) nextIndex = shown.zmanim.length - 1; // unreachable guard
  let prevTime: number;
  if (nextIndex > 0) prevTime = shown.zmanim[nextIndex - 1].time;
  else if (isTomorrow) prevTime = lastTime(today);
  else if (shown === today) prevTime = lastTime(prev);
  else prevTime = now;
  if (!(prevTime <= now)) prevTime = now; // e.g. -Infinity on an empty day: never a bogus bar
  return { today, shown, isTomorrow, nextIndex, next: shown.zmanim[nextIndex], prevTime };
}

/** Lines of the zmanim list: 16 zmanim (a whole Friday), or 15 and the "Tomorrow" divider. */
export const LIST_LINES = 16;

export interface RollingList {
  /** Still to come today, in order; the first one is the board's `next` (unless today is over) */
  today: readonly Zman[];
  /** Tomorrow's first zmanim, as many as there is room for (all of them once today is over) */
  tomorrow: readonly Zman[];
  tomorrowYmd: YMD;
}

/**
 * What the zmanim list shows: today's upcoming zmanim, then tomorrow's from its own schedule
 * (its candle lighting, Shabbat, …). Passed zmanim give their lines to tomorrow's. Night zmanim
 * belong to the day before them, so a Chatzot HaLayla after civil midnight is still today's; until
 * it passes, yesterday's stays first in the list.
 */
export function getRollingList(now: number, cache: DayCache, lines = LIST_LINES): RollingList {
  const todayYmd = civilDate(now, cache.place.tzid);
  const tomorrowYmd = addDays(todayYmd, 1);
  const ahead = (ymd: YMD): Zman[] => cache.get(ymd).zmanim.filter((zm) => zm.time > now);
  const today = ahead(addDays(todayYmd, -1)).concat(ahead(todayYmd)).slice(0, lines);
  const room = lines - today.length - 1; // the divider takes a line
  return { today, tomorrow: room > 0 ? cache.get(tomorrowYmd).zmanim.slice(0, room) : [], tomorrowYmd };
}

/** 0…1: how far `now` is from the previous zman to the next one (UP NEXT progress bar). */
export function zmanProgress(state: BoardState, now: number): number {
  const span = state.next.time - state.prevTime;
  if (!(span > 0)) return 0;
  const f = (now - state.prevTime) / span;
  return f <= 0 ? 0 : f >= 1 ? 1 : f;
}

export interface SolarWindow {
  mode: 'day' | 'night';
  /** Netz (day) or Shkiah (night) */
  start: number;
  /** Chatzot (day) or Chatzot HaLayla (night) */
  mid: number;
  /** Shkiah (day) or next Netz (night) */
  end: number;
}

/**
 * Day: Netz → Chatzot → Shkiah. Night: Shkiah → Chatzot HaLayla → next Netz, where
 * Chatzot HaLayla is the midpoint of the night (same as hebcal's `chatzotNight()`).
 */
export function getSolarWindow(now: number, cache: DayCache): SolarWindow {
  const todayYmd = civilDate(now, cache.place.tzid);
  const today = cache.get(todayYmd);
  if (now < today.netz) {
    const prev = cache.get(addDays(todayYmd, -1));
    return nightWindow(prev.shkiah, today.netz);
  }
  if (now < today.shkiah) {
    return { mode: 'day', start: today.netz, mid: today.chatzot, end: today.shkiah };
  }
  const next = cache.get(addDays(todayYmd, 1));
  return nightWindow(today.shkiah, next.netz);
}

function nightWindow(shkiah: number, netz: number): SolarWindow {
  return { mode: 'night', start: shkiah, mid: shkiah + Math.round((netz - shkiah) / 2), end: netz };
}
