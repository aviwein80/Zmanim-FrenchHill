import { HDate, Locale, ParshaEvent, flags, getHolidaysOnDate, getSedra, type Event } from '@hebcal/core';
import { ymdToHebcalDate, type YMD } from './time';

/** Hebrew day and month of a civil date (its daytime), e.g. "ט״ו טבת". */
export const hebrewDayMonth = (ymd: YMD): string => new HDate(ymdToHebcalDate(ymd)).renderGematriya(true, true);

export interface HeaderInfo {
  /** e.g. "ג׳ טבת תשפ״ז" (prefixed "ליל" after sunset) */
  hebrewHe: string;
  /** e.g. "3 Tevet 5787" */
  hebrewEn: string;
  parshaEn: string;
  parshaHe: string;
  /** Today's holiday / Rosh Chodesh / Chanukah, '' if none (two joined with " · " at most) */
  holiday: string;
}

/** Shown when hebcal fails to render (keeps the rest of the board alive). */
export const EMPTY_HEADER: HeaderInfo = { hebrewHe: '', hebrewEn: '', parshaEn: '', parshaHe: '', holiday: '' };

/** Israeli national days that matter on a luach; other modern days (Herzl Day, …) rank last. */
const MAJOR_MODERN = /^(Yom HaShoah|Yom HaZikaron|Yom HaAtzma|Yom Yerushalayim)/;
/** Optional customs that getHolidaysOnDate returns but a public luach would not headline. */
const HIDDEN_FLAGS = flags.BEHAB | flags.YOM_KIPPUR_KATAN;
const HIDDEN_DESC = new Set(['Chag HaBanot']);
/** Events ranked at or above this are significant enough to be joined as a second item. */
const JOIN_RANK = 5;

/** Lower = more important. */
function holidayRank(ev: Event): number {
  const f = ev.getFlags();
  if (f & (flags.CHAG | flags.MAJOR_FAST)) return 0;
  if (f & flags.CHOL_HAMOED) return 1;
  if (f & flags.MODERN_HOLIDAY) return MAJOR_MODERN.test(ev.getDesc()) ? 2 : 9;
  if (f & flags.CHANUKAH_CANDLES) return 3;
  if (f & flags.EREV) return 2;
  if (f & flags.MINOR_FAST) return 4;
  if (f & flags.ROSH_CHODESH) return 5;
  if (f & flags.MINOR_HOLIDAY) return 6;
  if (f & flags.SPECIAL_SHABBAT) return 7;
  return 8;
}

/** Most important civil-day event, plus a second one when both are significant. */
export function pickHoliday(events: readonly Event[]): string {
  const ranked = events
    .filter((ev) => !(ev.getFlags() & HIDDEN_FLAGS) && !HIDDEN_DESC.has(ev.getDesc()))
    .map((ev) => ({ ev, rank: holidayRank(ev) }))
    .sort((a, b) => a.rank - b.rank);
  if (!ranked.length) return '';
  const first = ranked[0].ev.render('en');
  const second = ranked[1];
  return second && second.rank <= JOIN_RANK ? `${first} · ${second.ev.render('en')}` : first;
}

/**
 * Header calendar info (`il`: Israel or diaspora schedule). The Hebrew date (and the parsha
 * it implies) switches at Shkiah, as on a printed luach; holidays follow hebcal's civil-day semantics (e.g. "Chanukah: 3 Candles"
 * is shown on the day those candles are lit that evening).
 */
export function getHeaderInfo(today: YMD, afterShkiah: boolean, il = true): HeaderInfo {
  const civilHd = new HDate(ymdToHebcalDate(today));
  const hd = afterShkiah ? civilHd.next() : civilHd;

  const hebrewHe = (afterShkiah ? 'ליל ' : '') + hd.renderGematriya(true);
  const hebrewEn = `${hd.getDate()} ${hd.getMonthName()} ${hd.getFullYear()}`;

  const sedra = getSedra(hd.getFullYear(), il).lookup(hd);
  let parshaEn: string;
  let parshaHe: string;
  if (sedra.chag) {
    const name = Locale.gettext(sedra.parsha[0], 'en');
    parshaEn = name.includes('Shabbat') ? name : `Shabbat: ${name}`;
    parshaHe = Locale.gettext(sedra.parsha[0], 'he-x-NoNikud');
  } else {
    const ev = new ParshaEvent(sedra);
    parshaEn = ev.render('en');
    parshaHe = ev.render('he-x-NoNikud');
  }

  const holiday = pickHoliday(getHolidaysOnDate(civilHd, il) ?? []);

  return { hebrewHe, hebrewEn, parshaEn, parshaHe, holiday };
}
