/**
 * Ohel Shmuel davening times — pure logic (no DOM, no network).
 *
 * `public/shuls/ohel-shmuel.json` is written by scripts/update-ohel-shmuel.mjs from the picture of
 * the shul's lobby screen. It holds one weekday list (with day rules), one Shabbat list, the
 * announcements, and overrides (a minyan canceled or moved). All times are wall clock in the
 * shul's timezone.
 *
 * Which day: every override and alert carries an `effectiveDate` (Israel), so tonight's notice about
 * tomorrow morning survives midnight. Without one it is for the picture's own day
 * (`source.lastModified`).
 *  - An override of a weekday line counts on that date only.
 *  - An override of a Shabbat line counts for the whole Shabbat of that week.
 *  - A dated announcement is shown from the moment it is published until the end of its date.
 *
 * Announcements carry the shul's Hebrew (`he`) and an English translation (`en`). The board shows
 * the English, and the Hebrew where a translation is missing or when asked for (EN / עב).
 */
import {
  addDays,
  civilDate,
  formatClock,
  formatCountdownMinutes,
  formatDayMonth,
  formatShortDay,
  formatTimeIn,
  weekday,
  ymdKey,
  zonedInstant,
  type TimeFormat,
  type YMD,
} from './time';

export type ShulRole = 'shacharit' | 'mincha' | 'minchaGedola' | 'maariv' | 'erevMincha' | 'other';
export type ShulDays = 'daily' | 'sun-thu' | 'fri';
export type AnnouncementKind = 'alert' | 'shiur' | 'notice' | 'mazalTov';
export type ShulList = 'weekday' | 'shabbat';
export type Lang = 'en' | 'he';

const ROLES: readonly ShulRole[] = ['shacharit', 'mincha', 'minchaGedola', 'maariv', 'erevMincha', 'other'];
const DAYS: readonly ShulDays[] = ['daily', 'sun-thu', 'fri'];
/** Also the display order of the announcements strip. */
export const KIND_ORDER: readonly AnnouncementKind[] = ['alert', 'shiur', 'notice', 'mazalTov'];

export interface ShulEntry {
  id: string;
  role: ShulRole;
  /** "HH:MM", shul-local */
  time: string;
  he: string;
  /** Bracketed place as printed, e.g. "בסוכה" */
  room: string;
  /** Nusach / label, e.g. "אשכנז" */
  note: string;
  days: ShulDays;
}

export interface ShulOverride {
  target: string;
  status: 'canceled' | 'changed';
  newTime: string;
  /** The words of the notice behind it: Hebrew, and in English ('' = not translated) */
  note: string;
  en: string;
  /** "YYYY-MM-DD"; '' = the picture's own day */
  effectiveDate: string;
}

export interface Announcement {
  id: string;
  kind: AnnouncementKind;
  he: string;
  /** English translation, '' = none (the Hebrew is shown) */
  en: string;
  time: string;
  room: string;
  /** The place in English, e.g. "Heichal", '' = none */
  roomEn: string;
  /** "YYYY-MM-DD"; '' = no particular day (an alert: the picture's own day) */
  effectiveDate: string;
}

export interface ShulFile {
  name: string;
  hebrewName: string;
  city: string;
  sourceUrl: string;
  /** When the shul last changed its screen (ms) */
  lastModified: number;
  tzid: string;
  weekday: ShulEntry[];
  shabbat: {
    parsha: string;
    header: string;
    candleLighting: string;
    tzeit: string;
    entries: ShulEntry[];
    notes: string[];
  };
  announcements: Announcement[];
  overrides: ShulOverride[];
}

// ---------------------------------------------------------------------------- validation

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const date = (v: unknown): string => (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v) ? v : '');
const time = (v: unknown): string => (typeof v === 'string' && HHMM.test(v) ? v : '');
const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object') : [];

function parseEntries(raw: unknown): ShulEntry[] {
  const out: ShulEntry[] = [];
  for (const o of list(raw)) {
    const role = o.role as ShulRole;
    const id = str(o.id, 60);
    const t = time(o.time);
    if (!id || !t || !ROLES.includes(role)) continue;
    const days = DAYS.includes(o.days as ShulDays) ? (o.days as ShulDays) : 'daily';
    out.push({ id, role, time: t, he: str(o.he, 80), room: str(o.room, 30), note: str(o.note, 30), days });
  }
  return out;
}

/** Validate the (untrusted) shul JSON; null when it cannot be used. */
export function parseShulFile(raw: unknown): ShulFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.schemaVersion !== 1) return null;
  const loc = (o.location ?? {}) as Record<string, unknown>;
  const tzid = str(loc.tzid, 64);
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tzid || 'invalid' });
  } catch {
    return null;
  }
  const source = (o.source ?? {}) as Record<string, unknown>;
  const lastModified = Date.parse(str(source.lastModified, 40) || str(o.updatedAt, 40));
  if (!Number.isFinite(lastModified)) return null;
  const sh = (o.shabbat ?? {}) as Record<string, unknown>;
  const weekdayEntries = parseEntries(o.weekday);
  const shabbatEntries = parseEntries(sh.entries);
  const candleLighting = time(sh.candleLighting);
  if (!weekdayEntries.length || !shabbatEntries.length || !candleLighting) return null;

  const announcements: Announcement[] = [];
  for (const a of list(o.announcements)) {
    const kind = a.kind as AnnouncementKind;
    const he = str(a.he, 240).trim();
    if (!he || !KIND_ORDER.includes(kind)) continue;
    announcements.push({ id: str(a.id, 40) || `a${announcements.length + 1}`, kind, he, en: str(a.en, 300).trim(), time: time(a.time), room: str(a.room, 30), roomEn: str(a.roomEn, 30), effectiveDate: date(a.effectiveDate) });
  }
  const overrides: ShulOverride[] = [];
  for (const v of list(o.overrides)) {
    const target = str(v.target, 60);
    const newTime = time(v.newTime);
    if (!target || (v.status !== 'canceled' && !(v.status === 'changed' && newTime))) continue;
    overrides.push({ target, status: v.status as ShulOverride['status'], newTime, note: str(v.note, 160), en: str(v.en, 200), effectiveDate: date(v.effectiveDate) });
  }
  const url = str(o.sourceUrl, 300);
  return {
    name: str(o.name, 40) || 'Shul',
    hebrewName: str(o.hebrewName, 40),
    city: str(o.city, 60),
    sourceUrl: /^https?:\/\//.test(url) ? url : '',
    lastModified,
    tzid,
    weekday: weekdayEntries,
    shabbat: {
      parsha: str(sh.parsha, 30),
      header: str(sh.header, 80),
      candleLighting,
      tzeit: time(sh.tzeit),
      entries: shabbatEntries,
      notes: Array.isArray(sh.notes) ? sh.notes.map((n) => str(n, 120)).filter(Boolean).slice(0, 6) : [],
    },
    announcements,
    overrides,
  };
}

// ---------------------------------------------------------------------------- days

export type ShulItemStatus = 'ok' | 'canceled' | 'changed';

/** One minyan on one civil date, with any override already applied. */
export interface ShulItem {
  id: string;
  list: ShulList;
  role: ShulRole;
  he: string;
  room: string;
  note: string;
  days: ShulDays;
  ymd: YMD;
  /** Effective start (ms): the new time of a changed minyan */
  time: number;
  /** Start as printed in the list (ms) */
  printed: number;
  status: ShulItemStatus;
  /** Why it was canceled / changed (English when there is one) */
  why: string;
}

const FRIDAY = 5;
const SHABBAT = 6;
const shabbatOf = (ymd: YMD): string => ymdKey(addDays(ymd, SHABBAT - weekday(ymd)));
const parseYmd = (key: string): YMD => ({ y: Number(key.slice(0, 4)), m: Number(key.slice(5, 7)), d: Number(key.slice(8, 10)) });

/** The schedule resolved to instants, day by day (small bounded cache). */
export class ShulDayCache {
  readonly file: ShulFile;
  /** The Israel civil date the picture is for */
  readonly pictureDay: YMD;
  /** The same date as text, e.g. "22 Dec" */
  readonly pictureDayText: string;
  private readonly map = new Map<string, ShulItem[]>();

  constructor(file: ShulFile) {
    this.file = file;
    this.pictureDay = civilDate(file.lastModified, file.tzid);
    this.pictureDayText = formatDayMonth(this.pictureDay);
  }

  at(ymd: YMD, hhmm: string): number {
    return zonedInstant(ymd, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)), this.file.tzid);
  }

  /**
   * Every minyan of a civil date, chronological.
   *  - Sunday–Thursday: the weekday list without its Friday-only lines.
   *  - Friday: the weekday list without its Sunday–Thursday lines, up to candle lighting (the
   *    weekday Mincha / Maariv after it do not take place), then Erev Shabbat Mincha.
   *  - Shabbat: the Shabbat list only. Its Maariv lines are the only ones on Motzei Shabbat: the
   *    weekday list's late Maariv minyanim do not take place then.
   */
  day(ymd: YMD): ShulItem[] {
    const key = ymdKey(ymd);
    const hit = this.map.get(key);
    if (hit) return hit;
    const { weekday: wk, shabbat } = this.file;
    const wd = weekday(ymd);
    const items: ShulItem[] = [];
    const add = (from: ShulList, entries: readonly ShulEntry[]): void => {
      for (const e of entries) items.push(this.resolve(e, from, ymd));
    };
    if (wd === SHABBAT) {
      add('shabbat', shabbat.entries.filter((e) => e.role !== 'erevMincha'));
    } else if (wd === FRIDAY) {
      add('weekday', wk.filter((e) => e.days !== 'sun-thu' && e.time < shabbat.candleLighting));
      add('shabbat', shabbat.entries.filter((e) => e.role === 'erevMincha'));
    } else {
      add('weekday', wk.filter((e) => e.days !== 'fri'));
    }
    items.sort((a, b) => a.time - b.time || a.printed - b.printed);
    if (this.map.size >= 6) this.map.delete(this.map.keys().next().value as string);
    this.map.set(key, items);
    return items;
  }

  private overrideFor(id: string, from: ShulList, ymd: YMD): ShulOverride | undefined {
    return this.file.overrides.find((o) => {
      if (o.target !== id) return false;
      const day = o.effectiveDate ? parseYmd(o.effectiveDate) : this.pictureDay;
      return from === 'weekday' ? ymdKey(ymd) === ymdKey(day) : shabbatOf(ymd) === shabbatOf(day);
    });
  }

  private resolve(e: ShulEntry, from: ShulList, ymd: YMD): ShulItem {
    const o = this.overrideFor(e.id, from, ymd);
    const printed = this.at(ymd, e.time);
    return {
      id: e.id,
      list: from,
      role: e.role,
      he: e.he,
      room: e.room,
      note: e.note,
      days: e.days,
      ymd,
      printed,
      time: o && o.status === 'changed' ? this.at(ymd, o.newTime) : printed,
      status: o ? o.status : 'ok',
      why: o ? o.en || o.note : '',
    };
  }
}

// ---------------------------------------------------------------------------- which schedule

const upcoming = (now: number) => (it: ShulItem): boolean => it.time > now;
const takesPlace = (it: ShulItem): boolean => it.status !== 'canceled';

/**
 * Weekday list, or Shabbat list: Friday from the shul's candle lighting until the last line of the
 * Shabbat list has passed.
 */
export function activeList(cache: ShulDayCache, now: number): ShulList {
  const today = civilDate(now, cache.file.tzid);
  const wd = weekday(today);
  if (wd === FRIDAY) return now >= cache.at(today, cache.file.shabbat.candleLighting) ? 'shabbat' : 'weekday';
  if (wd === SHABBAT) return cache.day(today).some(upcoming(now)) ? 'shabbat' : 'weekday';
  return 'weekday';
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Shabbat'];

const ROLE_EN: Record<ShulRole, string> = {
  shacharit: 'Shacharit',
  mincha: 'Mincha',
  minchaGedola: 'Mincha Gedola',
  maariv: 'Maariv',
  erevMincha: 'Erev Shabbat Mincha',
  other: '',
};

/** Card label: the prayer in English; anything else (e.g. אבות ובנים) by its Hebrew name. */
export const itemLabel = (it: Pick<ShulItem, 'role' | 'he'>): string => ROLE_EN[it.role] || it.he;

function dayTag(today: YMD, ymd: YMD): string {
  if (ymdKey(ymd) === ymdKey(today)) return '';
  if (ymdKey(ymd) === ymdKey(addDays(today, 1))) return 'Tomorrow';
  return DAY_NAMES[weekday(ymd)];
}

// ---------------------------------------------------------------------------- card

export interface ShulCardView {
  list: ShulList;
  /** "Weekday", "Friday", "Erev Shabbat", "Shabbat · ויחי", "Motzei Shabbat" */
  context: string;
  /** Upcoming minyanim (canceled ones included, struck through by the renderer) */
  items: ShulItem[];
  /** Day tag per item: '' = today, "Tomorrow", else the day's name */
  tags: string[];
  /** Index of the first of tomorrow's items (the "Tomorrow" divider goes above it), -1 = none */
  tomorrowAt: number;
  /** "Thu, 24 Dec", the date on that divider */
  tomorrowText: string;
  /** The next minyan that takes place, -1 when none */
  nextIndex: number;
  /** An override applies today (or to a line shown here) */
  alert: boolean;
  /** "20 Dec" when the picture is older than today, else '' */
  staleFrom: string;
}

/** The next `maxItems` minyanim from `now`, rolling into the following days. */
export function getShulCard(cache: ShulDayCache, now: number, maxItems: number): ShulCardView {
  const { file } = cache;
  const today = civilDate(now, file.tzid);
  const wd = weekday(today);
  const all: ShulItem[] = [];
  for (let d = 0; d < 4 && all.filter(takesPlace).length < maxItems; d++) {
    all.push(...cache.day(addDays(today, d)).filter(upcoming(now)));
  }
  const items = all.slice(0, maxItems);
  const next = all.find(takesPlace);
  // Everything in view is canceled: the last row still shows the next minyan that takes place.
  if (next && !items.includes(next)) items[items.length - 1] = next;

  const active = activeList(cache, now);
  let context = 'Weekday';
  if (active === 'shabbat') {
    const erev = wd === FRIDAY && cache.day(today).some((it) => it.role === 'erevMincha' && it.time > now);
    context = erev ? 'Erev Shabbat' : `Shabbat · ${file.shabbat.parsha}`;
  } else if (wd === FRIDAY) context = 'Friday';
  else if (wd === SHABBAT) context = 'Motzei Shabbat';

  const tags = items.map((it) => dayTag(today, it.ymd));
  return {
    list: active,
    context,
    items,
    tags,
    tomorrowAt: tags.indexOf('Tomorrow'),
    tomorrowText: formatShortDay(addDays(today, 1)),
    nextIndex: next ? items.indexOf(next) : -1,
    alert: cache.day(today).concat(items).some((it) => it.status !== 'ok'),
    staleFrom: ymdKey(cache.pictureDay) < ymdKey(today) ? cache.pictureDayText : '',
  };
}

/** One rendered card row: everything the DOM needs, as text. */
export interface ShulRow {
  label: string;
  /** Room and / or nusach, Hebrew */
  room: string;
  /** Only for a day after tomorrow (tomorrow has the divider) */
  tag: string;
  main: string;
  suffix: string;
  /** Printed time of a changed minyan (struck through), else '' */
  old: string;
  status: ShulItemStatus;
  isNext: boolean;
}

export function shulRows(view: ShulCardView, fmt: TimeFormat, tzid: string): ShulRow[] {
  return view.items.map((it, i) => {
    const t = formatTimeIn(it.time, fmt, tzid);
    return {
      label: itemLabel(it),
      room: [it.note, it.room].filter(Boolean).join(' · '),
      tag: view.tags[i] === 'Tomorrow' ? '' : view.tags[i],
      main: t.main,
      suffix: t.suffix,
      old: it.status === 'changed' ? formatTimeIn(it.printed, fmt, tzid).main : '',
      status: it.status,
      isNext: i === view.nextIndex,
    };
  });
}

/** "in 1h 12m" to the next minyan that takes place, '' when there is none. */
export function nextMinyanText(view: ShulCardView, now: number): string {
  const next = view.items[view.nextIndex];
  return next ? `in ${formatCountdownMinutes(next.time - now)}` : '';
}

// ---------------------------------------------------------------------------- announcements

export interface VisibleAnnouncement extends Announcement {
  /**
   * The day a dated announcement is for: "Today, 23 Dec", "Tomorrow, 24 Dec", "Fri, 25 Dec"; else ''.
   * Needed next to the text: "מחר" was written the evening before and may be read after midnight.
   */
  when: string;
}

function whenText(day: YMD, today: YMD): string {
  const key = ymdKey(day);
  if (key === ymdKey(today)) return `Today, ${formatDayMonth(day)}`;
  return key === ymdKey(addDays(today, 1)) ? `Tomorrow, ${formatDayMonth(day)}` : formatShortDay(day);
}

/**
 * What the strip and the expanded card show: alerts first, then shiurim, notices and mazal tov,
 * in the picture's order within each kind. Anything with a date goes once that date is over.
 */
export function visibleAnnouncements(cache: ShulDayCache, now: number): VisibleAnnouncement[] {
  const today = civilDate(now, cache.file.tzid);
  const shown: VisibleAnnouncement[] = [];
  for (const a of cache.file.announcements) {
    const day = a.effectiveDate ? parseYmd(a.effectiveDate) : a.kind === 'alert' ? cache.pictureDay : null;
    if (day && ymdKey(day) < ymdKey(today)) continue;
    shown.push({ ...a, when: day ? whenText(day, today) : '' });
  }
  const out: VisibleAnnouncement[] = [];
  for (const kind of KIND_ORDER) out.push(...shown.filter((a) => a.kind === kind));
  return out;
}

/**
 * One line of text plus its time and place, unless the text already says them: in English when
 * that is asked for and there is a translation, else as the shul wrote it.
 */
export function announcementLine(a: Pick<Announcement, 'he' | 'en' | 'time' | 'room' | 'roomEn'>, want: Lang, fmt: TimeFormat): { text: string; lang: Lang } {
  const lang: Lang = want === 'en' && a.en ? 'en' : 'he';
  let text = a[lang];
  const has = (part: string): boolean => text.toLowerCase().includes(part.toLowerCase());
  // English times follow the board's 12h / 24h setting; the Hebrew is as printed.
  const time = a.time && lang === 'en' ? formatClock(a.time, fmt) : a.time;
  const room = lang === 'en' ? a.roomEn || a.room : a.room;
  // No-break spaces: in the wrapped list the time stays with its place.
  if (time && !has(time.replace(/\u00A0/g, ' ')) && !has(a.time)) text += `\u00A0· ${time}`;
  if (room && !has(room)) text += `\u00A0(${room})`;
  return { text, lang };
}

/** Next position in a list of `n` after a step of ±1 (wraps around). */
export const stepIndex = (i: number, delta: number, n: number): number => (n > 0 ? (((i + delta) % n) + n) % n : 0);

const SWIPE_MIN_PX = 30;
/** A horizontal drag → one step: left = next (+1), right = previous (−1); anything else 0. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) <= Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

// ---------------------------------------------------------------------------- expanded card

export type OvLine = { kind: 'head'; en: string; he: string } | { kind: 'item'; item: ShulItem };

/** One day of the expanded card. */
export interface ShulDayView {
  name: 'Today' | 'Tomorrow';
  /** "Wed, 23 Dec", "Shabbat, 26 Dec" */
  date: string;
  /** Friday: candle lighting (ms), else NaN */
  candles: number;
  /** Shabbat: tzeit (ms), else NaN */
  tzeit: number;
  /** Shabbat: the other lines of the shul's Shabbat list (Hebrew) */
  notes: readonly string[];
  /** Shacharit | Mincha, Maariv and the rest */
  cols: [OvLine[], OvLine[]];
}

export interface ShulOverlayView {
  days: [ShulDayView, ShulDayView];
  next: ShulItem | null;
  /** The next minyan is tomorrow's */
  nextIsTomorrow: boolean;
}

function section(en: string, he: string, items: readonly ShulItem[], roles: readonly ShulRole[]): OvLine[] {
  const own = items.filter((it) => roles.includes(it.role));
  return own.length ? [{ kind: 'head', en, he }, ...own.map((item): OvLine => ({ kind: 'item', item }))] : [];
}

function dayView(cache: ShulDayCache, name: ShulDayView['name'], ymd: YMD): ShulDayView {
  const { shabbat } = cache.file;
  const wd = weekday(ymd);
  const items = cache.day(ymd);
  return {
    name,
    date: formatShortDay(ymd),
    candles: wd === FRIDAY ? cache.at(ymd, shabbat.candleLighting) : NaN,
    tzeit: wd === SHABBAT && shabbat.tzeit ? cache.at(ymd, shabbat.tzeit) : NaN,
    notes: wd === SHABBAT ? shabbat.notes : [],
    cols: [
      section('Shacharit', 'שחרית', items, ['shacharit']),
      [
        ...section('Mincha', 'מנחה', items, ['minchaGedola', 'mincha', 'erevMincha']),
        ...section('Maariv', 'ערבית', items, ['maariv']),
        ...section('Also', 'עוד', items, ['other']),
      ],
    ],
  };
}

/**
 * Today's and tomorrow's full schedules side by side, each by its own day's rules (weekday,
 * Friday, Shabbat). What has passed today stays in place, dimmed by the renderer.
 */
export function getShulOverlay(cache: ShulDayCache, now: number): ShulOverlayView {
  const today = civilDate(now, cache.file.tzid);
  const next = getShulCard(cache, now, 1).items.find(takesPlace) ?? null;
  return {
    days: [dayView(cache, 'Today', today), dayView(cache, 'Tomorrow', addDays(today, 1))],
    next,
    nextIsTomorrow: next !== null && dayTag(today, next.ymd) === 'Tomorrow',
  };
}

const ORDINALS = 'ראשון|שני|שלישי|רביעי|חמישי|שישי|שביעי|שמיני|תשיעי|עשירי|אחד[- ]עשר|שנ(?:ים|י)[- ]עשר|שלושה[- ]עשר|ארבעה[- ]עשר|חמישה[- ]עשר|שישה[- ]עשר';
const PRAYER_WORD = /^(?:תפילת )?(?:שחרית|מנחה|ערבית)(?=\s|$)/;
const NTH_MINYAN = new RegExp(`^(?:ה?מניין (?:${ORDINALS})|\\d+)(?=\\s|$)`);

/**
 * What a line's printed name adds to its place under "Shacharit" / "Mincha" / "Maariv", plus its
 * nusach: "מניין שלישי" and "ערבית 2" add nothing, "מנחה גדולה" → "גדולה", "מניין ראשון ״נץ״" → "נץ".
 * A line that would be left with only a time keeps its name.
 */
export function lineName(it: Pick<ShulItem, 'he' | 'note' | 'room'>): string {
  const own = it.he.replace(PRAYER_WORD, '').trim().replace(NTH_MINYAN, '').trim();
  const name = own.replace(/(^|\s)״|״(?=\s|$)/g, '$1'); // quotes around a word, not the ״ of an abbreviation
  return [name, it.note].filter(Boolean).join(' · ') || (it.room ? '' : it.he);
}

// ---------------------------------------------------------------------------- dates

/** "22 Dec 2026, 12:33 PM" in the shul's timezone. */
export function formatStamp(instant: number, fmt: TimeFormat, tzid: string): string {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: tzid, day: 'numeric', month: 'short', year: 'numeric' }).format(instant);
  const t = formatTimeIn(instant, fmt, tzid);
  return `${day}, ${t.main}${t.suffix ? ` ${t.suffix}` : ''}`;
}
