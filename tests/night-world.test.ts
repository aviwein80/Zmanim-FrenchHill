import { afterEach, describe, expect, it } from 'vitest';
import { Zmanim } from '@hebcal/core';
import { getHeaderInfo } from '../src/calendar';
import { PRESETS } from '../src/location';
import { parseSettings, settingValue, withSetting, DEFAULT_SETTINGS } from '../src/settings';
import { SKY_PHASES, phaseTheme, skyPhase } from '../src/sky';
import { civilDate, formatGregorian, formatTimeString, getBoardTimeZone, setBoardTimeZone, ymdToHebcalDate, type YMD } from '../src/time';
import {
  DayCache,
  computeDay,
  getBoardState,
  getSolarWindow,
  makePlace,
  zmanProgress,
  type DaySchedule,
  type ZmanId,
} from '../src/zmanim';

const MIN = 60_000;
const at = (iso: string): number => Date.parse(iso);
const NIGHT = { rabbeinuTam: true, chatzotLayla: true };
const place = (name: string) => makePlace(PRESETS.find((p) => p.name === name)!);
/** The expected values below are MyZmanim's for Beit Shemesh, so they stay pinned to it. */
const BET_SHEMESH = place('Bet Shemesh');
const byId = (day: DaySchedule, id: ZmanId) => {
  const z = day.zmanim.find((x) => x.id === id);
  if (!z) throw new Error(`${id} missing on ${day.key}`);
  return z;
};
const hhmm = (ms: number, tz = 'Asia/Jerusalem'): string => {
  const saved = getBoardTimeZone();
  setBoardTimeZone(tz);
  try {
    return formatTimeString(ms, '24h');
  } finally {
    setBoardTimeZone(saved);
  }
};

afterEach(() => setBoardTimeZone('Asia/Jerusalem'));

const SUNDAY: YMD = { y: 2026, m: 12, d: 13 };
const FRIDAY: YMD = { y: 2026, m: 12, d: 18 };
const SUMMER: YMD = { y: 2027, m: 6, d: 21 };

describe('night zmanim', () => {
  const day = computeDay(SUNDAY, 40, BET_SHEMESH, NIGHT);

  it('are off unless asked for, and each toggles independently', () => {
    expect(computeDay(SUNDAY, 40).zmanim.map((z) => z.id)).not.toContain('tzeitRT');
    const rtOnly = computeDay(SUNDAY, 40, BET_SHEMESH, { rabbeinuTam: true, chatzotLayla: false }).zmanim.map((z) => z.id);
    const clOnly = computeDay(SUNDAY, 40, BET_SHEMESH, { rabbeinuTam: false, chatzotLayla: true }).zmanim.map((z) => z.id);
    expect(rtOnly.slice(-2)).toEqual(['tzeit', 'tzeitRT']);
    expect(clOnly.slice(-2)).toEqual(['tzeit', 'chatzotLayla']);
    expect(day.zmanim.slice(-3).map((z) => z.id)).toEqual(['tzeit', 'tzeitRT', 'chatzotLayla']);
    expect(day.zmanim).toHaveLength(15);
  });

  it('Rabbeinu Tam = Shkiah + 72 min, rounded UP like Tzeit', () => {
    const rt = byId(day, 'tzeitRT');
    expect(rt.exact).toBe(day.shkiah + 72 * MIN);
    expect(rt.time).toBe(Math.ceil(rt.exact / MIN) * MIN);
    expect(rt.time).toBeGreaterThanOrEqual(rt.exact);
    expect(hhmm(rt.time)).toBe('17:50'); // Shkiah 16:37:xx + 72 min
    expect(rt.en).toBe('Rabbeinu Tam');
    expect(rt.he).toBe('צאת הכוכבים ר״ת');
  });

  it('Chatzot HaLayla = hebcal chatzotNight() of the coming night, rounded DOWN', () => {
    const cl = byId(day, 'chatzotLayla');
    const next = new Zmanim(BET_SHEMESH.hebcal, ymdToHebcalDate({ y: 2026, m: 12, d: 14 }), false);
    expect(cl.exact).toBe(next.chatzotNight().getTime());
    expect(cl.time).toBe(Math.floor(cl.exact / MIN) * MIN);
    expect(hhmm(cl.time)).toBe('23:34');
    // Same instant the night arc puts at its apex (midpoint of Shkiah → next Netz).
    const win = getSolarWindow(at('2026-12-13T20:00:00+02:00'), new DayCache(40, BET_SHEMESH, NIGHT));
    expect(Math.abs(win.mid - cl.exact)).toBeLessThan(1000);
  });

  it('Erev Shabbat with both on has 16 rows, chronological', () => {
    const fri = computeDay(FRIDAY, 40, BET_SHEMESH, NIGHT);
    expect(fri.zmanim).toHaveLength(16);
    for (let i = 1; i < fri.zmanim.length; i++) expect(fri.zmanim[i].time).toBeGreaterThanOrEqual(fri.zmanim[i - 1].time);
  });

  it('"from Tzeit" candle lighting still sits right after Tzeit, before Rabbeinu Tam', () => {
    const rh1 = computeDay({ y: 2026, m: 9, d: 12 }, 40, BET_SHEMESH, NIGHT);
    const ids = rh1.zmanim.map((z) => z.id);
    expect(ids.slice(-4)).toEqual(['tzeit', 'candles', 'tzeitRT', 'chatzotLayla']);
  });
});

describe('after-Tzeit countdown and rollover (Chatzot HaLayla before midnight, winter)', () => {
  const cache = new DayCache(40, BET_SHEMESH, NIGHT);
  const today = computeDay(SUNDAY, 40, BET_SHEMESH, NIGHT);
  const tomorrow = computeDay({ y: 2026, m: 12, d: 14 }, 40, BET_SHEMESH, NIGHT);
  const tzeit = byId(today, 'tzeit').time;
  const rt = byId(today, 'tzeitRT').time;
  const cl = byId(today, 'chatzotLayla').time;

  it('Tzeit → Rabbeinu Tam → Chatzot HaLayla → tomorrow’s Alot', () => {
    expect(getBoardState(tzeit - MIN, cache).next.id).toBe('tzeit');
    const s1 = getBoardState(tzeit, cache);
    expect(s1.isTomorrow).toBe(false);
    expect(s1.next.id).toBe('tzeitRT');
    expect(s1.prevTime).toBe(tzeit);
    const s2 = getBoardState(rt, cache);
    expect(s2.next.id).toBe('chatzotLayla');
    expect(s2.isTomorrow).toBe(false);
    const s3 = getBoardState(cl, cache);
    expect(s3.isTomorrow).toBe(true);
    expect(s3.next.id).toBe('alot');
    expect(s3.next.time).toBe(byId(tomorrow, 'alot').time);
    expect(s3.prevTime).toBe(cl); // progress bar runs from Chatzot HaLayla to Alot
  });

  it('crosses civil midnight on the same Alot', () => {
    const s = getBoardState(at('2026-12-14T00:00:30+02:00'), cache);
    expect(s.next.id).toBe('alot');
    expect(s.next.time).toBe(byId(tomorrow, 'alot').time);
    expect(s.prevTime).toBe(cl);
  });

  it('progress bar fraction runs 0 → 1 between the two zmanim', () => {
    const s = getBoardState(tzeit, cache);
    expect(zmanProgress(s, tzeit)).toBe(0);
    expect(zmanProgress(s, (tzeit + rt) / 2)).toBeCloseTo(0.5, 5);
    expect(zmanProgress(s, rt - 1)).toBeLessThan(1);
  });
});

describe('Chatzot HaLayla after civil midnight (Israel summer, DST)', () => {
  const cache = new DayCache(40, BET_SHEMESH, NIGHT);
  const jun21 = computeDay(SUMMER, 40, BET_SHEMESH, NIGHT);
  const jun22 = computeDay({ y: 2027, m: 6, d: 22 }, 40, BET_SHEMESH, NIGHT);
  const cl = byId(jun21, 'chatzotLayla');

  it('falls on the next civil day', () => {
    expect(hhmm(cl.time)).toBe('00:41');
    expect(civilDate(cl.time)).toEqual({ y: 2027, m: 6, d: 22 });
  });

  it('keeps counting down to it after midnight, then rolls to Alot', () => {
    const before = getBoardState(at('2027-06-21T23:30:00+03:00'), cache);
    expect(before.next.id).toBe('chatzotLayla');
    const afterMidnight = getBoardState(at('2027-06-22T00:10:00+03:00'), cache);
    expect(afterMidnight.shown.key).toBe('2027-06-21');
    expect(afterMidnight.next.id).toBe('chatzotLayla');
    expect(afterMidnight.next.time).toBe(cl.time);
    const after = getBoardState(cl.time, cache);
    expect(after.shown.key).toBe('2027-06-22');
    expect(after.isTomorrow).toBe(false);
    expect(after.next.id).toBe('alot');
    expect(after.next.time).toBe(byId(jun22, 'alot').time);
    expect(after.prevTime).toBe(cl.time);
  });

  it('never shows a past zman, minute by minute through two summer nights', () => {
    let prev = -Infinity;
    for (let now = at('2027-06-21T18:00:00+03:00'); now < at('2027-06-23T06:00:00+03:00'); now += MIN) {
      const s = getBoardState(now, cache);
      expect(s.next.time).toBeGreaterThan(now);
      expect(s.next.time).toBeGreaterThanOrEqual(prev);
      expect(s.prevTime).toBeLessThanOrEqual(now);
      prev = s.next.time;
    }
  });
});

describe('worldwide locations', () => {
  it('New York: times in America/New_York, diaspora candle lighting at Shkiah − 18', () => {
    const ny = place('New York');
    const fri = computeDay(FRIDAY, 18, ny, NIGHT);
    const shkiah = byId(fri, 'shkiah');
    const candles = byId(fri, 'candles');
    expect(Math.floor(shkiah.exact / MIN) * MIN - candles.time).toBe(18 * MIN);
    expect(candles.q).toBe('18 min');
    expect(hhmm(shkiah.time, 'America/New_York')).toBe('16:30');
    expect(hhmm(candles.time, 'America/New_York')).toBe('16:12');
    expect(hhmm(byId(fri, 'netz').time, 'America/New_York')).toBe('07:15');
    expect(fri.zmanim).toHaveLength(16);
  });

  it('formats the clock and date in the selected city’s timezone', () => {
    const instant = at('2026-12-18T23:30:00Z');
    setBoardTimeZone('America/New_York');
    expect(formatTimeString(instant, '24h')).toBe('18:30');
    expect(formatTimeString(instant, '12h')).toBe('6:30 PM');
    expect(formatGregorian(instant)).toEqual({ weekday: 'Friday', date: 'Dec 18, 2026' });
    setBoardTimeZone('Europe/London');
    expect(formatTimeString(instant, '24h')).toBe('23:30');
    setBoardTimeZone('Asia/Jerusalem');
    expect(formatTimeString(instant, '24h')).toBe('01:30');
    expect(formatGregorian(instant)).toEqual({ weekday: 'Saturday', date: 'Dec 19, 2026' });
  });

  it('London: the board day follows London’s civil date, not Jerusalem’s', () => {
    const cache = new DayCache(18, place('London'), NIGHT);
    // 23:30 London = 01:30 Jerusalem the next day
    const s = getBoardState(at('2026-12-18T23:30:00Z'), cache);
    expect(s.today.key).toBe('2026-12-18');
    expect(s.next.id).toBe('chatzotLayla');
    expect(hhmm(s.next.time, 'Europe/London')).toBe('23:57');
  });

  it('London in June: no 16.1° dawn, so Alot is left out and MGA uses 72 min — nothing breaks', () => {
    const lon = computeDay(SUMMER, 18, place('London'), NIGHT);
    expect(lon.zmanim.some((z) => z.id === 'alot')).toBe(false);
    expect(byId(lon, 'shmaMGA').q).toBe('MGA 72 min');
    for (const z of lon.zmanim) expect(Number.isFinite(z.time)).toBe(true);
    expect(Number.isFinite(lon.sky.alot)).toBe(true);
    const cache = new DayCache(18, place('London'), NIGHT);
    for (let now = at('2027-06-21T00:00:00+01:00'); now < at('2027-06-22T12:00:00+01:00'); now += 5 * MIN) {
      expect(getBoardState(now, cache).next.time).toBeGreaterThan(now);
    }
  });

  it('an 18-minute choice is honoured in Israel too (hebcal would silently swap it)', () => {
    const ta = computeDay(FRIDAY, 18, place('Tel Aviv'));
    const c = byId(ta, 'candles');
    expect(Math.floor(byId(ta, 'shkiah').exact / MIN) * MIN - c.time).toBe(18 * MIN);
  });

  it('Israel vs diaspora: Yom Tov (Pesach VIII) and parsha follow the location', () => {
    const d = { y: 2027, m: 4, d: 29 };
    expect(getHeaderInfo(d, false, true).holiday).toBe('');
    expect(getHeaderInfo(d, false, false).holiday).toBe('Pesach VIII');
    const shabbat = { y: 2027, m: 6, d: 19 };
    expect(getHeaderInfo(shabbat, false, true).parshaEn).toBe('Parashat Beha’alotcha');
    expect(getHeaderInfo(shabbat, false, false).parshaEn).toBe('Parashat Nasso');
  });

  it('Israel vs diaspora: Erev Yom Tov candle lighting only where Yom Tov starts', () => {
    // Pesach VII ends in Israel; the diaspora lights again for Pesach VIII.
    const d = { y: 2027, m: 4, d: 28 };
    expect(computeDay(d, 40, BET_SHEMESH).zmanim.some((z) => z.id === 'candles')).toBe(false);
    expect(computeDay(d, 18, place('New York')).zmanim.some((z) => z.id === 'candles')).toBe(true);
  });

  it('every preset city produces a full, sorted day all year round', () => {
    for (const p of PRESETS) {
      const pl = makePlace(p);
      for (const ymd of [SUNDAY, SUMMER, { y: 2027, m: 3, d: 20 }]) {
        const day = computeDay(ymd, p.defaultCandleOffset, pl, NIGHT);
        expect(day.zmanim.length).toBeGreaterThanOrEqual(14);
        for (let i = 1; i < day.zmanim.length; i++) expect(day.zmanim[i].time).toBeGreaterThanOrEqual(day.zmanim[i - 1].time);
      }
    }
  });
});

describe('sky phases (auto theme)', () => {
  const day = computeDay(SUNDAY, 40, BET_SHEMESH, NIGHT);
  const a = day.sky;

  it('anchors are the displayed zman times', () => {
    expect(a).toEqual({
      alot: byId(day, 'alot').time,
      netz: byId(day, 'netz').time,
      chatzot: byId(day, 'chatzot').time,
      plag: byId(day, 'plag').time,
      tzeit: byId(day, 'tzeit').time,
    });
  });

  it('switches exactly at Alot, Netz, Chatzot, Plag and Tzeit', () => {
    const seen = [
      skyPhase(a.alot - 1, a),
      skyPhase(a.alot, a),
      skyPhase(a.netz - 1, a),
      skyPhase(a.netz, a),
      skyPhase(a.chatzot - 1, a),
      skyPhase(a.chatzot, a),
      skyPhase(a.plag - 1, a),
      skyPhase(a.plag, a),
      skyPhase(a.tzeit - 1, a),
      skyPhase(a.tzeit, a),
    ];
    expect(seen).toEqual(['night', 'dawn', 'dawn', 'morning', 'morning', 'afternoon', 'afternoon', 'golden', 'golden', 'night']);
    expect(new Set(seen)).toEqual(new Set(SKY_PHASES));
  });

  it('only night uses the dark base palette', () => {
    expect(SKY_PHASES.map(phaseTheme)).toEqual(['light', 'light', 'light', 'light', 'dark']);
  });

  it('golden hour covers Shkiah (sunset amber until Tzeit)', () => {
    expect(skyPhase(byId(day, 'shkiah').time, a)).toBe('golden');
  });
});

describe('settings', () => {
  it('night zmanim default ON and toggle independently', () => {
    expect(DEFAULT_SETTINGS.rabbeinuTam).toBe(true);
    expect(DEFAULT_SETTINGS.chatzotLayla).toBe(true);
    const old = parseSettings({ theme: 'dark', timeFormat: '24h', candleMins: 20, arc: 'off' }); // pre-upgrade save
    expect(old.rabbeinuTam && old.chatzotLayla).toBe(true);
    const rtOff = withSetting(old, 'rabbeinuTam', 'off')!;
    expect(rtOff.rabbeinuTam).toBe(false);
    expect(rtOff.chatzotLayla).toBe(true);
    expect(settingValue(rtOff, 'rabbeinuTam')).toBe('off');
    expect(withSetting(rtOff, 'rabbeinuTam', 'off')).toBeNull();
    expect(withSetting(rtOff, 'bogus', 'x')).toBeNull();
  });

  it('candle lighting accepts 40 / 20 / 18 only', () => {
    expect(parseSettings({ candleMins: 18 }).candleMins).toBe(18);
    expect(parseSettings({ candleMins: '18' }).candleMins).toBe(18);
    expect(parseSettings({ candleMins: 30 }).candleMins).toBe(40);
  });
});
