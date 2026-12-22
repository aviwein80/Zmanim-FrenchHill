import { describe, expect, it } from 'vitest';
import { Zmanim } from '@hebcal/core';
import { PRESETS } from '../src/location';
import { formatTimeString, ymdToHebcalDate, type YMD } from '../src/time';
import { DEFAULT_PLACE, DayCache, computeDay, getBoardState, makePlace, type DaySchedule, type ZmanId } from '../src/zmanim';

const MIN = 60_000;
const at = (iso: string): number => Date.parse(iso);
const hhmm = (ms: number): string => formatTimeString(ms, '24h');
const byId = (day: DaySchedule, id: ZmanId) => {
  const z = day.zmanim.find((x) => x.id === id);
  if (!z) throw new Error(`${id} missing on ${day.key}`);
  return z;
};

/** Expected values are MyZmanim's for Beit Shemesh, so these tests stay pinned to it. */
const BET_SHEMESH = makePlace(PRESETS.find((p) => p.name === 'Bet Shemesh')!);

const SUNDAY: YMD = { y: 2026, m: 12, d: 13 };
const FRIDAY: YMD = { y: 2026, m: 12, d: 18 };

describe('Bet Shemesh zmanim', () => {
  const day = computeDay(SUNDAY, 40, BET_SHEMESH);

  it('lists all 13 weekday zmanim in chronological order, including GRA and MGA', () => {
    expect(day.zmanim.map((z) => z.id)).toEqual([
      'alot',
      'misheyakir',
      'netz',
      'shmaMGA',
      'shmaGRA',
      'tfillaMGA',
      'tfillaGRA',
      'chatzot',
      'minchaGedola',
      'minchaKetana',
      'plag',
      'shkiah',
      'tzeit',
    ]);
    for (let i = 1; i < day.zmanim.length; i++) {
      expect(day.zmanim[i].time).toBeGreaterThanOrEqual(day.zmanim[i - 1].time);
    }
  });

  it('MGA is earlier than GRA for both Kriat Shema and Tefillah', () => {
    expect(byId(day, 'shmaMGA').time).toBeLessThan(byId(day, 'shmaGRA').time);
    expect(byId(day, 'tfillaMGA').time).toBeLessThan(byId(day, 'tfillaGRA').time);
    // GRA = sunrise + 3 / 4 seasonal hours; MGA = Alot (16.1°) + 3 / 4 hours of the 16.1° day
    expect(byId(day, 'shmaGRA').exact).toBeLessThan(byId(day, 'tfillaGRA').exact);
    expect(byId(day, 'shmaMGA').exact).toBeLessThan(byId(day, 'tfillaMGA').exact);
  });

  it('produces plausible December times for Bet Shemesh (Asia/Jerusalem)', () => {
    expect(hhmm(byId(day, 'netz').time) >= '06:25' && hhmm(byId(day, 'netz').time) <= '06:35').toBe(true);
    expect(hhmm(byId(day, 'shkiah').time) >= '16:32' && hhmm(byId(day, 'shkiah').time) <= '16:42').toBe(true);
    expect(hhmm(byId(day, 'chatzot').time) >= '11:28' && hhmm(byId(day, 'chatzot').time) <= '11:38').toBe(true);
    expect(hhmm(byId(day, 'alot').time) < hhmm(byId(day, 'misheyakir').time)).toBe(true);
  });

  it('rounds "earliest" zmanim up and deadlines down, to whole minutes', () => {
    for (const z of day.zmanim) expect(z.time % MIN).toBe(0);
    for (const id of ['misheyakir', 'netz', 'minchaGedola', 'minchaKetana', 'plag', 'tzeit'] as const) {
      const z = byId(day, id);
      expect(z.time).toBeGreaterThanOrEqual(z.exact);
      expect(z.time - z.exact).toBeLessThan(MIN);
    }
    for (const id of ['alot', 'shmaMGA', 'shmaGRA', 'tfillaMGA', 'tfillaGRA', 'chatzot', 'shkiah'] as const) {
      const z = byId(day, id);
      expect(z.time).toBeLessThanOrEqual(z.exact);
      expect(z.exact - z.time).toBeLessThan(MIN);
    }
    // The secondary MGA 72-min opinion is a deadline too.
    for (const id of ['shmaMGA', 'tfillaMGA'] as const) {
      const alt = byId(day, id).alt!;
      expect(alt.time % MIN).toBe(0);
      expect(alt.time).toBeLessThanOrEqual(alt.exact);
      expect(alt.exact - alt.time).toBeLessThan(MIN);
    }
  });

  it('matches MyZmanim Beit Shemesh on Dec 13, 2026', () => {
    expect(hhmm(byId(day, 'alot').time)).toBe('05:13');
    const shma = byId(day, 'shmaMGA');
    const tfilla = byId(day, 'tfillaMGA');
    expect(shma.q).toBe('MGA 16.1°');
    expect(hhmm(shma.time)).toBe('08:23');
    expect(shma.alt?.q).toBe('72 min');
    expect(shma.alt?.label).toBe('MGA 72 min');
    expect(hhmm(shma.alt!.time)).toBe('08:26');
    expect(hhmm(tfilla.time)).toBe('09:27');
    expect(hhmm(tfilla.alt!.time)).toBe('09:29');
    expect(hhmm(byId(day, 'minchaGedola').time)).toBe('12:05');
    // Only the MGA rows carry a secondary opinion.
    expect(day.zmanim.filter((z) => z.alt).map((z) => z.id)).toEqual(['shmaMGA', 'tfillaMGA']);
  });

  it('rounds Alot down on Asara B\'Tevet (Dec 20, 2026: ~05:17:24 → 05:17)', () => {
    const fast = computeDay({ y: 2026, m: 12, d: 20 }, 40, BET_SHEMESH);
    const alot = byId(fast, 'alot');
    expect(hhmm(alot.exact)).toBe('05:17');
    expect(alot.exact % MIN).toBeGreaterThanOrEqual(20_000);
    expect(hhmm(alot.time)).toBe('05:17');
  });

  it('Mincha Gedola is exactly Chatzot + 30 min in December', () => {
    for (let d = 1; d <= 31; d++) {
      const dec = computeDay({ y: 2026, m: 12, d }, 40, BET_SHEMESH);
      expect(byId(dec, 'minchaGedola').exact).toBe(dec.chatzot + 30 * MIN);
    }
  });

  it('Mincha Gedola is the later of Chatzot + 30 min and half a seasonal hour (summer: 2026-06-21)', () => {
    const ymd: YMD = { y: 2026, m: 6, d: 21 };
    const summer = computeDay(ymd, 40, BET_SHEMESH);
    const z = new Zmanim(BET_SHEMESH.hebcal, ymdToHebcalDate(ymd), false);
    const halfShaah = z.minchaGedola().getTime();
    const fixed = summer.chatzot + 30 * MIN;
    expect(halfShaah).toBeGreaterThan(fixed); // long summer hours: the seasonal half hour wins
    const mg = byId(summer, 'minchaGedola');
    expect(mg.exact).toBe(Math.max(halfShaah, fixed));
    expect(mg.time).toBe(Math.ceil(mg.exact / MIN) * MIN);
  });

  it('next zman, countdown and past state follow the main MGA 16.1° time, not 72 min', () => {
    const cache = new DayCache(40, BET_SHEMESH);
    const shma = byId(day, 'shmaMGA');
    // Between the 16.1° deadline and the later 72-min one, Shema MGA is already past.
    const s = getBoardState(shma.time, cache);
    expect(s.next.id).not.toBe('shmaMGA');
    const before = getBoardState(shma.time - MIN, cache);
    expect(before.next.id).toBe('shmaMGA');
    expect(before.next.time).toBe(shma.time);
  });

  it('is independent of the device timezone', () => {
    const saved = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      const ny = computeDay(SUNDAY, 40, BET_SHEMESH);
      process.env.TZ = 'Pacific/Kiritimati';
      const kiri = computeDay(SUNDAY, 40, BET_SHEMESH);
      expect(ny.zmanim.map((z) => z.time)).toEqual(day.zmanim.map((z) => z.time));
      expect(kiri.zmanim.map((z) => z.time)).toEqual(day.zmanim.map((z) => z.time));
    } finally {
      process.env.TZ = saved;
    }
  });
});

describe('candle lighting', () => {
  it('appears on Erev Shabbat, 40 minutes before Shkiah by default', () => {
    const fri = computeDay(FRIDAY, 40, BET_SHEMESH);
    expect(fri.zmanim).toHaveLength(14);
    const candles = byId(fri, 'candles');
    const shkiah = byId(fri, 'shkiah');
    expect(Math.floor(shkiah.exact / MIN) * MIN - candles.time).toBe(40 * MIN);
    expect(candles.time).toBeGreaterThan(byId(fri, 'plag').time);
    expect(candles.time).toBeLessThan(shkiah.time);
    expect(candles.q).toBe('40 min');
  });

  it('honours the 20-minute setting', () => {
    const fri = computeDay(FRIDAY, 20, BET_SHEMESH);
    const candles = byId(fri, 'candles');
    expect(Math.floor(byId(fri, 'shkiah').exact / MIN) * MIN - candles.time).toBe(20 * MIN);
  });

  it('is absent on an ordinary weekday and on Shabbat', () => {
    expect(computeDay(SUNDAY, 40, BET_SHEMESH).zmanim.some((z) => z.id === 'candles')).toBe(false);
    expect(computeDay({ y: 2026, m: 12, d: 19 }, 40, BET_SHEMESH).zmanim.some((z) => z.id === 'candles')).toBe(false);
  });

  it('appears on a weekday Erev Yom Tov (Erev Pesach 5787)', () => {
    const erevPesach = computeDay({ y: 2027, m: 4, d: 21 }, 40, BET_SHEMESH);
    expect(erevPesach.zmanim.some((z) => z.id === 'candles')).toBe(true);
  });

  it('is labelled "from Tzeit" when lighting is after nightfall (Rosh Hashana night 2 on Shabbat)', () => {
    const rh1 = computeDay({ y: 2026, m: 9, d: 12 }, 40, BET_SHEMESH);
    const candles = byId(rh1, 'candles');
    expect(candles.q).toBe('from Tzeit');
    expect(candles.time).toBeGreaterThanOrEqual(byId(rh1, 'tzeit').time);
    expect(rh1.zmanim[rh1.zmanim.length - 1].id).toBe('candles');
  });

  // hebcal rounds "from Tzeit" lighting to the nearest minute; when Tzeit falls at :00–:29 s
  // that would show it a minute *before* Tzeit. These are every such day found 2026–2036.
  it.each(['2027-10-02', '2029-05-19', '2030-09-28', '2032-05-15', '2033-09-24', '2036-09-22'])(
    'never shows "from Tzeit" lighting before Tzeit (%s)',
    (iso) => {
      const [y, m, d] = iso.split('-').map(Number);
      const day = computeDay({ y, m, d }, 40, BET_SHEMESH);
      const candles = byId(day, 'candles');
      const tz = byId(day, 'tzeit');
      expect(candles.q).toBe('from Tzeit');
      expect(candles.exact).toBeGreaterThanOrEqual(tz.exact);
      expect(candles.time).toBe(tz.time);
      expect(day.zmanim[day.zmanim.length - 1].id).toBe('candles');
    },
  );
});

describe('next-zman rollover', () => {
  const cache = new DayCache(40, BET_SHEMESH);
  const today = computeDay(SUNDAY, 40, BET_SHEMESH);
  const tomorrow = computeDay({ y: 2026, m: 12, d: 14 }, 40, BET_SHEMESH);
  const tzeit = byId(today, 'tzeit').time;

  it('shows Tzeit as the next zman just before it', () => {
    const s = getBoardState(tzeit - MIN, cache);
    expect(s.isTomorrow).toBe(false);
    expect(s.next.id).toBe('tzeit');
    expect(s.next.time).toBe(tzeit);
  });

  it("rolls over to tomorrow's Alot HaShachar the moment Tzeit passes", () => {
    for (const now of [tzeit, tzeit + 1000, tzeit + 5 * MIN, at('2026-12-13T23:59:59+02:00')]) {
      const s = getBoardState(now, cache);
      expect(s.isTomorrow).toBe(true);
      expect(s.shown.key).toBe('2026-12-14');
      expect(s.nextIndex).toBe(0);
      expect(s.next.id).toBe('alot');
      expect(s.next.time).toBe(byId(tomorrow, 'alot').time);
    }
  });

  it('stays on the same Alot across midnight, then advances after it', () => {
    const afterMidnight = getBoardState(at('2026-12-14T00:00:01+02:00'), cache);
    expect(afterMidnight.isTomorrow).toBe(false);
    expect(afterMidnight.next.id).toBe('alot');
    expect(afterMidnight.next.time).toBe(byId(tomorrow, 'alot').time);
    const afterAlot = getBoardState(byId(tomorrow, 'alot').time, cache);
    expect(afterAlot.next.id).toBe('misheyakir');
  });

  it('always shows a future zman and never moves backwards, minute by minute for two days', () => {
    let prev = -Infinity;
    for (let now = at('2026-12-13T00:00:00+02:00'); now < at('2026-12-15T00:00:00+02:00'); now += MIN) {
      const s = getBoardState(now, cache);
      expect(s.next.time).toBeGreaterThan(now);
      expect(s.next.time).toBeGreaterThanOrEqual(prev);
      expect(s.shown.zmanim[s.nextIndex]).toBe(s.next);
      for (let i = 0; i < s.nextIndex; i++) expect(s.shown.zmanim[i].time).toBeLessThanOrEqual(now);
      prev = s.next.time;
    }
  });

  it('keeps the day cache bounded', () => {
    const c = new DayCache(40, BET_SHEMESH);
    for (let d = 1; d <= 20; d++) c.get({ y: 2027, m: 1, d });
    expect(c.size).toBeLessThanOrEqual(4);
  });
});

describe('French Hill (the default place)', () => {
  it('is the default, with candle lighting 40 minutes before sunset', () => {
    expect(DEFAULT_PLACE).toMatchObject({ name: 'French Hill', lat: 31.805, lon: 35.24, tzid: 'Asia/Jerusalem', il: true });
    const fri = computeDay({ y: 2026, m: 12, d: 25 }, 40);
    expect(byId(fri, 'candles').time).toBe(byId(fri, 'shkiah').time - 40 * MIN);
    expect(byId(fri, 'candles').q).toBe('40 min');
  });

  it("agrees with the shul's own zmanim box for 22 Dec 2026 (sof zman shema / tefillah GRA) to within 2 minutes", () => {
    const day = computeDay({ y: 2026, m: 12, d: 22 }, 40);
    const near = (id: ZmanId, iso: string) => Math.abs(byId(day, id).time - at(iso)) <= 2 * MIN;
    expect(near('shmaGRA', '2026-12-22T09:06:00+02:00')).toBe(true);
    expect(near('tfillaGRA', '2026-12-22T09:56:00+02:00')).toBe(true);
  });
});
