import { Zmanim } from '@hebcal/core';
import { describe, expect, it } from 'vitest';
import { arcAngleDeg, arcPoint, arcProgress } from '../src/arc';
import { addDays, ymdToHebcalDate, type YMD } from '../src/time';
import { BOARD_LOCATION, DayCache, computeDay, getSolarWindow } from '../src/zmanim';

const CX = 100;
const CY = 100;
const R = 84;

function progressAt(now: number, cache: DayCache) {
  const w = getSolarWindow(now, cache);
  return { mode: w.mode, p: arcProgress(now, w.start, w.mid, w.end), w };
}

describe('arc geometry', () => {
  it('places progress 0.5 exactly at top centre (90°)', () => {
    expect(arcPoint(0.5, CX, CY, R)).toEqual({ x: CX, y: CY - R });
    expect(arcAngleDeg(0.5)).toBe(90);
  });

  it('places progress 0 on the left horizon and 1 on the right horizon', () => {
    expect(arcPoint(0, CX, CY, R)).toEqual({ x: CX - R, y: CY });
    expect(arcPoint(1, CX, CY, R)).toEqual({ x: CX + R, y: CY });
  });

  it('is symmetric and clamps out-of-range progress', () => {
    const a = arcPoint(0.25, CX, CY, R);
    const b = arcPoint(0.75, CX, CY, R);
    expect(a.y).toBeCloseTo(b.y, 4);
    expect(a.x - CX).toBeCloseTo(CX - b.x, 4);
    expect(arcPoint(-1, CX, CY, R)).toEqual(arcPoint(0, CX, CY, R));
    expect(arcPoint(2, CX, CY, R)).toEqual(arcPoint(1, CX, CY, R));
  });
});

describe('sun arc synced to French Hill zmanim (day)', () => {
  for (const ymd of [
    { y: 2026, m: 12, d: 13 },
    { y: 2027, m: 6, d: 21 },
    { y: 2027, m: 3, d: 26 }, // the day DST starts in Israel
  ] satisfies YMD[]) {
    it(`Netz → 0, Chatzot → 0.5, Shkiah → 1 on ${ymd.y}-${ymd.m}-${ymd.d}`, () => {
      const cache = new DayCache(40);
      const day = computeDay(ymd, 40);
      const atNetz = progressAt(day.netz, cache);
      expect(atNetz.mode).toBe('day');
      expect(atNetz.p).toBe(0);

      const atChatzot = progressAt(day.chatzot, cache);
      expect(atChatzot.mode).toBe('day');
      expect(atChatzot.p).toBe(0.5);
      expect(arcPoint(atChatzot.p, CX, CY, R)).toEqual({ x: CX, y: CY - R });

      expect(progressAt(day.shkiah - 1, cache).p).toBeCloseTo(1, 6);
      expect(arcProgress(day.shkiah, day.netz, day.chatzot, day.shkiah)).toBe(1);

      const quarter = Math.round((day.netz + day.chatzot) / 2);
      expect(progressAt(quarter, cache).p).toBeCloseTo(0.25, 6);
    });
  }
});

describe('moon arc synced to French Hill zmanim (night)', () => {
  it('Shkiah → 0, Chatzot HaLayla → 0.5 (before midnight in winter), next Netz → 1', () => {
    const cache = new DayCache(40);
    const ymd: YMD = { y: 2026, m: 12, d: 13 };
    const day = computeDay(ymd, 40);
    const next = computeDay(addDays(ymd, 1), 40);

    const atShkiah = progressAt(day.shkiah, cache);
    expect(atShkiah.mode).toBe('night');
    expect(atShkiah.p).toBe(0);

    const chatzotLayla = atShkiah.w.mid;
    // Same instant as hebcal's own chatzotNight() for the following morning (±1 s).
    const hebcal = new Zmanim(BOARD_LOCATION, ymdToHebcalDate(addDays(ymd, 1)), false).chatzotNight().getTime();
    expect(Math.abs(chatzotLayla - hebcal)).toBeLessThanOrEqual(1000);

    const atMid = progressAt(chatzotLayla, cache);
    expect(atMid.mode).toBe('night');
    expect(atMid.p).toBe(0.5);
    expect(arcPoint(atMid.p, CX, CY, R)).toEqual({ x: CX, y: CY - R });

    expect(progressAt(next.netz - 1, cache).p).toBeCloseTo(1, 6);
    expect(progressAt(next.netz, cache).mode).toBe('day');
  });

  it('keeps the same night window across midnight (Chatzot HaLayla after midnight in summer)', () => {
    const cache = new DayCache(40);
    const ymd: YMD = { y: 2027, m: 6, d: 21 };
    const day = computeDay(ymd, 40);
    const beforeMidnight = progressAt(day.shkiah + 60_000, cache).w;
    const chatzotLayla = beforeMidnight.mid;
    expect(chatzotLayla).toBeGreaterThan(Date.parse('2027-06-22T00:00:00+03:00'));

    const atMid = progressAt(chatzotLayla, cache);
    expect(atMid.w).toEqual(beforeMidnight);
    expect(atMid.p).toBe(0.5);
    expect(arcPoint(atMid.p, CX, CY, R)).toEqual({ x: CX, y: CY - R });
  });
});
