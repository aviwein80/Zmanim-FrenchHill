import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ShulDayCache,
  activeList,
  announcementText,
  getShulCard,
  getShulOverlay,
  nextMinyanText,
  parseShulFile,
  shulRows,
  stepIndex,
  swipeStep,
  visibleAnnouncements,
  type OvLine,
  type ShulFile,
} from '../src/shul';
import { setBoardTimeZone, formatTimeIn } from '../src/time';

const TZ = 'Asia/Jerusalem';
const at = (iso: string): number => Date.parse(iso);
const read = (name: string): unknown => JSON.parse(readFileSync(`tests/fixtures/ohel-shmuel/${name}`, 'utf8'));
/** The picture of Tuesday, 22 Dec 2026 (frozen: these tests do not depend on the live JSON). */
const raw = () => read('2026-12-22.expected.json') as Record<string, unknown> & { overrides: unknown[]; announcements: unknown[]; source: { lastModified: string } };
const load = (patch: (r: ReturnType<typeof raw>) => void = () => undefined): ShulDayCache => {
  const r = raw();
  patch(r);
  const file = parseShulFile(r);
  if (!file) throw new Error('fixture does not parse');
  return new ShulDayCache(file);
};
const hhmm = (ms: number): string => formatTimeIn(ms, '24h', TZ).main;
const card = (c: ShulDayCache, iso: string, n = 5) => getShulCard(c, at(iso), n);
const times = (c: ShulDayCache, iso: string, n = 5): string[] => card(c, iso, n).items.map((it) => hhmm(it.time));
const lines = (ls: OvLine[]): string[] => ls.map((l) => (l.kind === 'item' ? hhmm(l.item.time) : l.kind === 'head' ? `# ${l.en}` : 'note'));

afterEach(() => setBoardTimeZone(TZ));

describe('weekday list: day rules', () => {
  const c = load();
  const day = (d: number) => c.day({ y: 2026, m: 12, d }).map((it) => hhmm(it.time));

  it('Sunday–Thursday: Sun–Thu and daily lines, no Friday-only lines', () => {
    for (const d of [20, 21, 22, 23, 24]) {
      expect(day(d)).toEqual(['06:09', '06:20', '06:45', '07:10', '07:30', '07:45', '08:00', '08:30', '09:10', '13:00', '13:15', '16:25',
        '17:05', '18:05', '19:30', '20:45', '21:30', '22:00', '22:30', '23:00']);
    }
  });

  it('Friday: Friday and daily lines, no Sun–Thu lines; after candle lighting only Erev Shabbat Mincha', () => {
    expect(day(25)).toEqual(['06:09', '06:20', '07:10', '07:30', '07:45', '08:00', '08:30', '08:50', '09:10', '09:30', '16:30']);
    expect(c.day({ y: 2026, m: 12, d: 25 }).at(-1)).toMatchObject({ role: 'erevMincha', list: 'shabbat' });
  });

  it('Shabbat: the Shabbat list only, no weekday late Maariv on Motzei Shabbat', () => {
    expect(day(26)).toEqual(['06:15', '08:15', '09:00', '09:45', '10:00', '12:45', '15:56', '16:06', '17:21', '17:31', '17:41', '17:51',
      '18:01', '18:11', '18:21']);
    expect(c.day({ y: 2026, m: 12, d: 26 }).every((it) => it.list === 'shabbat')).toBe(true);
  });

  it('is DST-safe: 06:20 is 06:20 on the wall in summer too', () => {
    const it0620 = c.day({ y: 2027, m: 7, d: 1 }).find((x) => x.id === 'wd-shacharit-0620')!;
    expect(it0620.time).toBe(at('2027-07-01T06:20:00+03:00'));
  });
});

describe('card: next minyanim and which schedule', () => {
  const c = load();

  it('shows the next ones from now, first highlighted, with a countdown', () => {
    const v = card(c, '2026-12-22T14:20:00+02:00', 4);
    expect(v).toMatchObject({ list: 'weekday', context: 'Weekday', nextIndex: 0, alert: false, staleFrom: '' });
    expect(v.items.map((it) => hhmm(it.time))).toEqual(['16:25', '17:05', '18:05', '19:30']);
    expect(v.tags).toEqual(['', '', '', '']);
    expect(nextMinyanText(v, at('2026-12-22T14:20:00+02:00'))).toBe('in 2h 5m');
    expect(shulRows(v, '12h', TZ)[0]).toMatchObject({ label: 'Mincha', room: 'בהיכל', main: '4:25', suffix: 'PM', isNext: true, status: 'ok' });
  });

  it('a minyan leaves the card at its start time, not before', () => {
    expect(times(c, '2026-12-22T16:24:59+02:00', 1)).toEqual(['16:25']);
    expect(times(c, '2026-12-22T16:25:00+02:00', 1)).toEqual(['17:05']);
  });

  it('after the last Maariv: tomorrow’s Shacharit, tagged; Thursday night leads into Friday’s list', () => {
    const v = card(c, '2026-12-22T23:20:00+02:00', 3);
    expect(v.items.map((it) => hhmm(it.time))).toEqual(['06:09', '06:20', '06:45']);
    expect(v.tags).toEqual(['Tomorrow', 'Tomorrow', 'Tomorrow']);
    expect(times(c, '2026-12-24T23:20:00+02:00', 3)).toEqual(['06:09', '06:20', '07:10']);
  });

  it('civil midnight: the same list, now without the tag', () => {
    expect(card(c, '2026-12-23T00:00:00+02:00', 2).tags).toEqual(['', '']);
  });

  it('Friday: weekday list until the shul’s candle lighting, then the Shabbat list', () => {
    expect(activeList(c, at('2026-12-25T16:05:59+02:00'))).toBe('weekday');
    expect(activeList(c, at('2026-12-25T16:06:00+02:00'))).toBe('shabbat');
    const before = card(c, '2026-12-25T08:40:00+02:00', 4);
    expect(before.context).toBe('Friday');
    expect(before.items.map((it) => hhmm(it.time))).toEqual(['08:50', '09:10', '09:30', '16:30']);
    const erev = card(c, '2026-12-25T16:06:00+02:00', 3);
    expect(erev.context).toBe('Erev Shabbat');
    expect(erev.items.map((it) => it.role)).toEqual(['erevMincha', 'shacharit', 'shacharit']);
    expect(erev.tags).toEqual(['', 'Shabbat', 'Shabbat']);
    expect(card(c, '2026-12-25T18:00:00+02:00').context).toBe('Shabbat · ויחי');
  });

  it('never offers the weekday Mincha / Maariv after candle lighting on Friday', () => {
    expect(times(c, '2026-12-25T10:00:00+02:00', 3)).toEqual(['16:30', '06:15', '08:15']);
  });

  it('Shabbat until its last line has passed, then the weekday list for Sunday', () => {
    const sh = card(c, '2026-12-26T18:20:59+02:00', 2);
    expect(sh).toMatchObject({ list: 'shabbat', context: 'Shabbat · ויחי' });
    expect(shulRows(sh, '12h', TZ)[0].label).toBe('אבות ובנים');
    // The last Maariv (18:11) is followed by the last line, then straight by Sunday morning.
    expect(times(c, '2026-12-26T18:05:00+02:00', 4)).toEqual(['18:11', '18:21', '06:09', '06:20']);
    for (const iso of ['2026-12-26T18:21:00+02:00', '2026-12-26T22:40:00+02:00']) {
      const motzei = card(c, iso, 5);
      expect(motzei).toMatchObject({ list: 'weekday', context: 'Motzei Shabbat', nextIndex: 0 });
      expect(motzei.items.map((it) => hhmm(it.time))).toEqual(['06:09', '06:20', '06:45', '07:10', '07:30']);
      expect(motzei.tags.every((t) => t === 'Tomorrow')).toBe(true);
    }
  });

  it('follows the shul’s clock even when the board shows another city', () => {
    setBoardTimeZone('America/New_York');
    expect(times(c, '2026-12-22T14:20:00+02:00', 1)).toEqual(['16:25']);
  });

  it('says how old the picture is once its day is over', () => {
    expect(card(c, '2026-12-22T23:59:00+02:00').staleFrom).toBe('');
    expect(card(c, '2026-12-23T00:00:00+02:00').staleFrom).toBe('22 Dec');
  });
});

describe('canceled and changed minyanim', () => {
  const overrides = [
    { target: 'wd-mincha-1625', status: 'canceled', note: 'אין מנחה' },
    { target: 'wd-maariv-1705', status: 'changed', newTime: '17:20', note: 'ערבית 17:20' },
  ];
  const c = load((r) => (r.overrides = overrides));

  it('Next Minyan skips the canceled one and uses the new time of the changed one', () => {
    const v = card(c, '2026-12-22T14:20:00+02:00', 4);
    expect(v.alert).toBe(true);
    expect(v.nextIndex).toBe(1);
    expect(nextMinyanText(v, at('2026-12-22T14:20:00+02:00'))).toBe('in 3h 0m');
    const rows = shulRows(v, '24h', TZ);
    expect(rows[0]).toMatchObject({ main: '16:25', status: 'canceled', isNext: false, old: '' });
    expect(rows[1]).toMatchObject({ main: '17:20', old: '17:05', status: 'changed', isNext: true });
    expect(rows[2]).toMatchObject({ main: '18:05', status: 'ok', isNext: false });
  });

  it('a changed minyan stays until its new time, also past the printed one', () => {
    expect(card(c, '2026-12-22T17:10:00+02:00', 1).items[0]).toMatchObject({ id: 'wd-maariv-1705', status: 'changed' });
    expect(card(c, '2026-12-22T17:20:00+02:00', 1).items[0].id).toBe('wd-maariv-1805');
  });

  it('a minyan moved earlier is sorted by its new time', () => {
    const e = load((r) => (r.overrides = [{ target: 'wd-maariv-1805', status: 'changed', newTime: '16:50' }]));
    expect(times(e, '2026-12-22T16:30:00+02:00', 3)).toEqual(['16:50', '17:05', '19:30']);
  });

  it('when everything in view is canceled, the last row still shows the next one that takes place', () => {
    const e = load((r) => (r.overrides = ['wd-mincha-1625', 'wd-maariv-1705', 'wd-maariv-1805'].map((target) => ({ target, status: 'canceled' }))));
    const v = card(e, '2026-12-22T14:20:00+02:00', 3);
    expect(v.items.map((it) => hhmm(it.time))).toEqual(['16:25', '17:05', '19:30']);
    expect(v.nextIndex).toBe(2);
  });

  it('the badge stays for the whole day, and everything is dropped on a later date', () => {
    expect(card(c, '2026-12-22T21:00:00+02:00').alert).toBe(true);
    const next = card(c, '2026-12-23T14:20:00+02:00', 2);
    expect(next.alert).toBe(false);
    expect(next.items.map((it) => [hhmm(it.time), it.status])).toEqual([['16:25', 'ok'], ['17:05', 'ok']]);
    // Late tonight the card already lists tomorrow: today's change is not applied to it.
    const e = load((r) => (r.overrides = [{ target: 'wd-shacharit-0620', status: 'canceled' }]));
    expect(card(e, '2026-12-22T23:20:00+02:00', 2).items.map((it) => it.status)).toEqual(['ok', 'ok']);
  });

  it('an evening notice about tomorrow survives midnight and ends with its day', () => {
    const e = load((r) => {
      r.source.lastModified = '2026-12-22T18:33:28Z';
      r.overrides = [{ target: 'wd-shacharit-0645', status: 'canceled', effectiveDate: '2026-12-23' }];
    });
    const status = (d: number) => e.day({ y: 2026, m: 12, d }).find((it) => it.id === 'wd-shacharit-0645')?.status;
    expect([22, 23, 24].map(status)).toEqual(['ok', 'canceled', 'ok']);
    // Tuesday evening: today's own 06:45 is not touched, tomorrow's is already struck through.
    expect(card(e, '2026-12-22T21:00:00+02:00', 3).alert).toBe(false);
    const night = card(e, '2026-12-22T23:20:00+02:00', 4);
    expect(night.items.map((it) => it.status)).toEqual(['ok', 'ok', 'canceled', 'ok']);
    expect(night.alert).toBe(true);
    const morning = card(e, '2026-12-23T06:30:00+02:00', 3);
    expect(morning.items.map((it) => [hhmm(it.time), it.status])).toEqual([['06:45', 'canceled'], ['07:10', 'ok'], ['07:30', 'ok']]);
    expect(morning.nextIndex).toBe(1);
    expect(card(e, '2026-12-24T06:30:00+02:00', 3)).toMatchObject({ alert: false, nextIndex: 0 });
  });

  it('the same line can be changed differently on two days', () => {
    const e = load((r) => (r.overrides = [
      { target: 'wd-mincha-1625', status: 'canceled', effectiveDate: '2026-12-22' },
      { target: 'wd-mincha-1625', status: 'changed', newTime: '16:40', effectiveDate: '2026-12-23' },
    ]));
    const status = (d: number) => e.day({ y: 2026, m: 12, d }).find((it) => it.id === 'wd-mincha-1625')?.status;
    expect([22, 23, 24].map(status)).toEqual(['canceled', 'changed', 'ok']);
  });

  it('a change of a Shabbat line holds through that Shabbat, not the one after', () => {
    const e = load((r) => (r.overrides = [{ target: 'sh-shacharit-0900', status: 'canceled' }]));
    const dated = load((r) => (r.overrides = [{ target: 'sh-shacharit-0900', status: 'canceled', effectiveDate: '2026-12-26' }]));
    expect(card(dated, '2026-12-26T08:30:00+02:00').alert).toBe(true);
    const status = (d: number, m = 12) => e.day({ y: m === 12 ? 2026 : 2027, m, d }).find((it) => it.id === 'sh-shacharit-0900')?.status;
    expect(status(26)).toBe('canceled');
    expect(status(2, 1)).toBe('ok');
    expect(card(e, '2026-12-26T08:30:00+02:00').alert).toBe(true);
  });
});

describe('announcements', () => {
  const kinds = [
    { id: 'm1', kind: 'mazalTov', he: 'מזל טוב א' },
    { id: 's1', kind: 'shiur', he: 'שיעור א' },
    { id: 'x1', kind: 'alert', he: 'אין מניין' },
    { id: 'n1', kind: 'notice', he: 'הודעה' },
    { id: 's2', kind: 'shiur', he: 'שיעור ב' },
    { id: 'x2', kind: 'alert', he: 'ראש חודש' },
  ];
  const c = load((r) => (r.announcements = kinds));
  const ids = (iso: string) => visibleAnnouncements(c, at(iso)).map((a) => a.id);

  it('alerts first, then shiurim, notices, mazal tov; picture order within a kind', () => {
    expect(ids('2026-12-22T10:00:00+02:00')).toEqual(['x1', 'x2', 's1', 's2', 'n1', 'm1']);
  });

  it('a dated notice shows from now until its day is over, and says which day', () => {
    const e = load((r) => {
      r.announcements = [
        { id: 'x', kind: 'alert', he: 'מחר אין מניין 06:45', effectiveDate: '2026-12-23' },
        { id: 'n', kind: 'notice', he: 'שיחה ביום שישי', effectiveDate: '2026-12-25' },
        { id: 's', kind: 'shiur', he: 'שיעור קבוע' },
      ];
    });
    const seen = (iso: string) => visibleAnnouncements(e, at(iso)).map((a) => [a.id, a.when]);
    expect(seen('2026-12-22T21:00:00+02:00')).toEqual([['x', 'Tomorrow, 23 Dec'], ['s', ''], ['n', 'Fri, 25 Dec']]);
    expect(seen('2026-12-23T00:00:00+02:00')).toEqual([['x', 'Today, 23 Dec'], ['s', ''], ['n', 'Fri, 25 Dec']]);
    expect(seen('2026-12-24T00:00:00+02:00')).toEqual([['s', ''], ['n', 'Tomorrow, 25 Dec']]);
    expect(seen('2026-12-26T00:00:00+02:00')).toEqual([['s', '']]);
  });

  it('an alert without a date is for the picture’s own day; the rest stays', () => {
    expect(ids('2026-12-22T23:59:59+02:00')).toHaveLength(6);
    expect(ids('2026-12-23T00:00:00+02:00')).toEqual(['s1', 's2', 'n1', 'm1']);
  });

  it('no announcements: an empty list (the strip hides itself)', () => {
    expect(visibleAnnouncements(load((r) => (r.announcements = [])), at('2026-12-22T10:00:00+02:00'))).toEqual([]);
    const onlyAlert = load((r) => (r.announcements = [kinds[2]]));
    expect(visibleAnnouncements(onlyAlert, at('2026-12-23T10:00:00+02:00'))).toEqual([]);
  });

  it('adds time and place once', () => {
    const t = (a: object) => announcementText({ he: 'שיעור', time: '', room: '', ...a }).replace(/\u00A0/g, ' ');
    expect(t({ time: '09:30', room: 'במקלט' })).toBe('שיעור · 09:30 (במקלט)');
    expect(t({ he: 'שיעור ב-09:30 במקלט', time: '09:30', room: 'במקלט' })).toBe('שיעור ב-09:30 במקלט');
    expect(t({})).toBe('שיעור');
  });

  it('steps one item at a time, wrapping; only a clear sideways drag counts', () => {
    expect(stepIndex(0, 1, 4)).toBe(1);
    expect(stepIndex(3, 1, 4)).toBe(0);
    expect(stepIndex(0, -1, 4)).toBe(3);
    expect(stepIndex(0, 1, 0)).toBe(0);
    expect(swipeStep(-60, 5)).toBe(1);
    expect(swipeStep(60, 5)).toBe(-1);
    expect(swipeStep(12, 0)).toBe(0);
    expect(swipeStep(40, 90)).toBe(0);
  });
});

describe('expanded card', () => {
  const c = load();
  const ov = (iso: string) => getShulOverlay(c, at(iso));

  it('weekday: all of today, past ones included', () => {
    const v = ov('2026-12-22T14:20:00+02:00');
    expect(v.title).toBe('Today · Tuesday');
    expect(lines(v.cols[0])).toEqual(['# Shacharit', '06:09', '06:20', '06:45', '07:10', '07:30', '07:45', '08:00', '08:30', '09:10']);
    expect(lines(v.cols[1])).toEqual(['# Mincha', '13:00', '13:15', '16:25', '# Maariv', '17:05', '18:05', '19:30', '20:45', '21:30', '22:00', '22:30', '23:00']);
    expect(hhmm(v.next!.time)).toBe('16:25');
  });

  it('after the last Maariv: tomorrow', () => {
    expect(ov('2026-12-22T23:10:00+02:00').title).toBe('Tomorrow · Wednesday');
  });

  it('Friday evening and Shabbat: the whole Shabbat list with candle lighting and tzeit', () => {
    for (const iso of ['2026-12-25T16:10:00+02:00', '2026-12-26T11:00:00+02:00']) {
      const v = ov(iso);
      expect(v.title).toBe('Shabbat · ויחי');
      expect([hhmm(v.candles), hhmm(v.tzeit)]).toEqual(['16:06', '17:21']);
      expect(lines(v.cols[0])).toEqual(['# Erev Shabbat', '16:30', '# Shacharit', '06:15', '08:15', '09:00', '09:45', '10:00', 'note', 'note']);
      expect(lines(v.cols[1])).toEqual(['# Mincha', '12:45', '15:56', '16:06', '# Maariv', '17:21', '17:31', '17:41', '17:51', '18:01', '18:11', '# Also', '18:21']);
    }
  });

  it('Motzei Shabbat: Sunday’s list', () => {
    const v = ov('2026-12-26T20:00:00+02:00');
    expect(v.title).toBe('Tomorrow · Sunday');
    expect(lines(v.cols[0]).slice(0, 3)).toEqual(['# Shacharit', '06:09', '06:20']);
    expect(hhmm(v.next!.time)).toBe('06:09');
  });
});

describe('the board’s own check of the JSON', () => {
  it('reads the published file', () => {
    const file = parseShulFile(JSON.parse(readFileSync('public/shuls/ohel-shmuel.json', 'utf8'))) as ShulFile;
    expect(file).toMatchObject({ name: 'Ohel Shmuel', hebrewName: 'אהל שמואל', tzid: TZ });
    expect(file.weekday.length).toBeGreaterThanOrEqual(13);
    expect(file.sourceUrl).toMatch(/^https:\/\//);
  });

  it('refuses what it cannot use, and skips single broken lines', () => {
    expect(parseShulFile(null)).toBeNull();
    expect(parseShulFile([])).toBeNull();
    expect(parseShulFile({ ...raw(), schemaVersion: 2 })).toBeNull();
    expect(parseShulFile({ ...raw(), weekday: [] })).toBeNull();
    expect(parseShulFile({ ...raw(), location: { tzid: 'Mars/Olympus' } })).toBeNull();
    const r = raw();
    (r.weekday as unknown[])[0] = { id: 'x', role: 'shacharit', time: '25:00' };
    r.overrides = [{ target: 'wd-mincha-1625', status: 'changed' }];
    const file = parseShulFile(r)!;
    expect(file.weekday).toHaveLength(21);
    expect(file.overrides).toEqual([]);
  });
});
