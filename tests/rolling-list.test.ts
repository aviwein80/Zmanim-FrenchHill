import { describe, expect, it } from 'vitest';
import { hebrewDayMonth } from '../src/calendar';
import { PRESETS } from '../src/location';
import { formatClock, formatShortDay, ymdKey } from '../src/time';
import { DEFAULT_PLACE, DayCache, LIST_LINES, computeDay, getBoardState, getRollingList, makePlace } from '../src/zmanim';

/** The zmanim list: today's upcoming zmanim, the "Tomorrow" divider, tomorrow's first ones. */
const MIN = 60_000;
const at = (iso: string): number => Date.parse(iso);
const NIGHT = { rabbeinuTam: true, chatzotLayla: true };
const board = () => new DayCache(40, DEFAULT_PLACE, NIGHT);
const roll = (iso: string, cache = board()) => {
  const r = getRollingList(at(iso), cache);
  return { ...r, a: r.today.map((z) => z.id), b: r.tomorrow.map((z) => z.id), divider: `${formatShortDay(r.tomorrowYmd)} · ${hebrewDayMonth(r.tomorrowYmd)}` };
};

describe('zmanim list rolls into tomorrow', () => {
  it('afternoon: what is left of today, then tomorrow from its own schedule, 16 lines in all', () => {
    const r = roll('2026-12-23T14:20:00+02:00');
    expect(r.a).toEqual(['minchaKetana', 'plag', 'shkiah', 'tzeit', 'tzeitRT', 'chatzotLayla']);
    expect(r.b).toEqual(['alot', 'misheyakir', 'netz', 'shmaMGA', 'shmaGRA', 'tfillaMGA', 'tfillaGRA', 'chatzot', 'minchaGedola']);
    expect(r.a.length + 1 + r.b.length).toBe(LIST_LINES);
    expect(r.divider).toBe('Thu, 24 Dec · י״ד טבת');
    // Thursday's own times, not Wednesday's again.
    const thursday = computeDay({ y: 2026, m: 12, d: 24 }, 40, DEFAULT_PLACE, NIGHT);
    expect(r.tomorrow.map((z) => z.time)).toEqual(thursday.zmanim.slice(0, 9).map((z) => z.time));
  });

  it('each zman that passes makes room for one more of tomorrow’s', () => {
    const before = roll('2026-12-23T14:20:00+02:00');
    const after = roll('2026-12-23T14:40:00+02:00');
    expect(after.a).toEqual(before.a.slice(1));
    expect(after.b).toEqual([...before.b, 'minchaKetana']);
  });

  it('early morning: today fills the list; tomorrow starts to show once there is room', () => {
    const night = roll('2026-12-23T04:00:00+02:00');
    expect([night.a.length, night.b.length]).toEqual([15, 0]); // a divider with nothing under it is not shown
    const dawn = roll('2026-12-23T05:20:00+02:00');
    expect([dawn.a.length, dawn.b]).toEqual([14, ['alot']]);
    // Friday has 16 zmanim: all of them, and nothing else.
    const friday = roll('2026-12-25T04:00:00+02:00');
    expect([friday.a.length, friday.a.includes('candles'), friday.b.length]).toEqual([16, true, 0]);
  });

  it('after today’s last zman: tomorrow only, under its divider', () => {
    const r = roll('2026-12-23T23:45:00+02:00');
    expect(r.a).toEqual([]);
    expect(r.b).toHaveLength(15);
    expect(r.divider).toBe('Thu, 24 Dec · י״ד טבת');
    // At midnight the same list is today's, without a divider.
    const next = roll('2026-12-24T00:00:00+02:00');
    expect(next.a).toEqual(r.b);
    expect(next.b).toEqual([]);
  });

  it('Thursday evening → Friday with candle lighting; Friday → Shabbat without', () => {
    const thu = roll('2026-12-24T18:00:00+02:00');
    expect(thu.a).toEqual(['chatzotLayla']);
    expect(thu.divider).toBe('Fri, 25 Dec · ט״ו טבת');
    const candles = thu.tomorrow.find((z) => z.id === 'candles')!;
    const shkiah = computeDay({ y: 2026, m: 12, d: 25 }, 40).zmanim.find((z) => z.id === 'shkiah')!;
    expect(candles.time).toBe(shkiah.time - 40 * MIN);
    const fri = roll('2026-12-25T15:00:00+02:00');
    expect(fri.a).toEqual(['plag', 'candles', 'shkiah', 'tzeit', 'tzeitRT', 'chatzotLayla']);
    expect(fri.divider).toBe('Shabbat, 26 Dec · ט״ז טבת');
    const erev = roll('2026-12-25T18:30:00+02:00');
    expect(erev.b).toHaveLength(14);
    expect(erev.b).not.toContain('candles');
  });

  it('Shabbat → Sunday', () => {
    const r = roll('2026-12-26T18:30:00+02:00');
    expect(r.a).toEqual(['chatzotLayla']);
    expect(r.divider).toBe('Sun, 27 Dec · י״ז טבת');
    expect(r.b).not.toContain('candles');
  });

  it('Yom Tov: the eve’s candle lighting, and the second-night one from Tzeit', () => {
    // Erev Pesach is Wednesday 21 Apr 2027; seen from Tuesday evening.
    const eve = roll('2027-04-20T20:30:00+03:00');
    expect(eve.tomorrow.find((z) => z.id === 'candles')).toMatchObject({ q: '40 min' });
    // Rosh Hashana 5787 is Shabbat + Sunday, 12-13 Sep 2026: the second night is lit from Tzeit.
    const rh = roll('2026-09-11T20:30:00+03:00');
    expect(rh.tomorrow.find((z) => z.id === 'candles')).toMatchObject({ q: 'from Tzeit' });
  });

  it('a Chatzot HaLayla after midnight is still last night’s: it stays first, without a "tomorrow"', () => {
    const cache = board();
    const evening = roll('2027-06-21T23:30:00+03:00', cache);
    expect(evening.a).toEqual(['chatzotLayla']);
    expect(ymdKey(evening.tomorrowYmd)).toBe('2027-06-22');
    const past = roll('2027-06-22T00:10:00+03:00', cache);
    expect(past.today[0]).toBe(evening.today[0]);
    expect(past.a.slice(0, 2)).toEqual(['chatzotLayla', 'alot']);
    expect([past.a.length, past.b.length]).toEqual([16, 0]);
  });

  it('the first line is always the UP NEXT zman, every quarter of an hour for a year; never over 16 lines', () => {
    for (const cache of [board(), new DayCache(18, makePlace(PRESETS.find((p) => p.name === 'London')!), NIGHT), new DayCache(40)]) {
      for (let now = at('2026-12-20T00:00:00Z'), i = 0; i < 365 * 24 * 4; i += 7, now += 7 * 15 * MIN) {
        const r = getRollingList(now, cache);
        const s = getBoardState(now, cache);
        const all = [...r.today, ...r.tomorrow];
        if (all[0] !== s.next || (r.today.length === 0) !== s.isTomorrow) throw new Error(`${new Date(now).toISOString()}: ${all[0]?.id} / ${s.next.id}`);
        if (all.length + (r.tomorrow.length ? 1 : 0) > LIST_LINES || all.some((z) => z.time <= now)) throw new Error(`${new Date(now).toISOString()}: ${all.length} zmanim`);
      }
    }
  });

  it('dates and clock times as printed on the dividers and announcements', () => {
    expect(formatShortDay({ y: 2027, m: 1, d: 2 })).toBe('Shabbat, 2 Jan');
    expect(['00:05', '09:30', '12:00', '21:15'].map((t) => formatClock(t, '12h').replace('\u00A0', ' '))).toEqual(['12:05 AM', '9:30 AM', '12:00 PM', '9:15 PM']);
    expect(formatClock('09:30', '24h')).toBe('09:30');
  });
});
