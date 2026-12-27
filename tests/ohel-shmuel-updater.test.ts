import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ALERT_AFTER_MS,
  DEFAULT_MODEL,
  EXTRACTION_SCHEMA,
  FALLBACK_MODELS,
  buildFile,
  buildGeminiRequest,
  buildPrompt,
  addDays,
  cleanEnglish,
  cleanText,
  cleanTime,
  entryId,
  formatFile,
  hashUnchanged,
  headersUnchanged,
  hiccup,
  isDate,
  israelDate,
  keepAnnouncements,
  keepLists,
  keepTranslations,
  nothingNew,
  parseGeminiResponse,
  sameContent,
  sameTimes,
  screenUnchanged,
  validateFile,
} from '../scripts/lib/ohel-shmuel.mjs';
import { IGNORED, decodeJpeg, fingerprint, fingerprintPixels, onlyColourMoved } from '../scripts/lib/screen-fingerprint.mjs';

const DIR = 'tests/fixtures/ohel-shmuel';
const read = (name: string) => JSON.parse(readFileSync(`${DIR}/${name}`, 'utf8'));
const expected = () => read('2026-12-22.expected.json');
const extraction = () => read('2026-12-22.extraction.json');
const source = { etag: '"29d1a9e1ff91dd1:0"', lastModified: '2026-12-22T10:33:27Z', sha256: 'b90b0538fbd892f827b4bd67fa528c95c2fb95e6ec3690a58a0500031dbd831e' };
const build = (x: unknown, more: Partial<typeof source> & { panelSince?: string } = {}) =>
  buildFile(x, { source: { ...source, ...more }, now: new Date('2026-12-22T12:00:00Z'), extractedBy: 'test' });

describe('has the picture changed?', () => {
  it('same ETag and Last-Modified: nothing to do', () => {
    expect(headersUnchanged(source, { etag: '"29d1a9e1ff91dd1:0"', lastModified: 'Tue, 22 Dec 2026 10:33:27 GMT' })).toBe(true);
    expect(headersUnchanged(source, { etag: 'W/"29d1a9e1ff91dd1:0"', lastModified: null })).toBe(true);
    expect(headersUnchanged(source, { etag: '', lastModified: 'Tue, 22 Dec 2026 10:33:27 GMT' })).toBe(true);
  });

  it('either one differs, or nothing to compare: look at the picture itself', () => {
    expect(headersUnchanged(source, { etag: '"new"', lastModified: 'Tue, 22 Dec 2026 10:33:27 GMT' })).toBe(false);
    expect(headersUnchanged(source, { etag: '"29d1a9e1ff91dd1:0"', lastModified: 'Tue, 22 Dec 2026 18:00:00 GMT' })).toBe(false);
    expect(headersUnchanged(source, { etag: null, lastModified: null })).toBe(false);
    expect(headersUnchanged(null, { etag: '"x"' })).toBe(false);
  });

  it('the hash settles it', () => {
    const sha = createHash('sha256').update(readFileSync(`${DIR}/2026-12-22.jpg`)).digest('hex');
    expect(hashUnchanged(source, sha)).toBe(true);
    expect(hashUnchanged(source, 'f'.repeat(64))).toBe(false);
    expect(hashUnchanged({}, '')).toBe(false);
  });
});

describe('has the screen changed, apart from its clock?', () => {
  // Two real uploads, exactly a day apart: other clock, date, names and zmanim box, and 6:09 → 6:10.
  const tue = decodeJpeg(readFileSync(`${DIR}/2026-12-22.jpg`));
  const wed = decodeJpeg(readFileSync(`${DIR}/2026-12-23.jpg`));
  /** `to` with one box (x0, y0, x1, y1) taken from `from`. */
  const patch = (to: typeof tue, from: typeof tue, [x0, y0, x1, y1]: number[]) => {
    const data = Uint8Array.from(to.data);
    for (let y = y0; y < y1; y++) data.set(from.data.subarray((y * 1920 + x0) * 3, (y * 1920 + x1) * 3), (y * 1920 + x0) * 3);
    return { ...to, data };
  };
  const FIRST_MINYAN = [1504, 160, 1568, 216];

  it('one minute on one minyan is a change; the announcements panel is recognised as the same', () => {
    expect(fingerprintPixels(wed).screen).not.toBe(fingerprintPixels(tue).screen);
    expect(fingerprintPixels(wed).panel).toBe(fingerprintPixels(tue).panel);
  });

  it('clock, date, names and zmanim box alone are not', () => {
    expect(fingerprintPixels(patch(wed, tue, FIRST_MINYAN)).screen).toBe(fingerprintPixels(tue).screen);
  });

  it('anything new in the announcements, or anywhere we do not read, counts', () => {
    const blank = { ...tue, data: new Uint8Array(tue.data.length) };
    const notice = fingerprintPixels(patch(tue, blank, [900, 380, 910, 384]));
    expect(notice.panel).not.toBe(fingerprintPixels(tue).panel);
    expect(notice.screen).not.toBe(fingerprintPixels(tue).screen);
    expect(fingerprintPixels(patch(tue, blank, [700, 1000, 704, 1004])).screen).not.toBe(fingerprintPixels(tue).screen);
  });

  it('the same screen on a new day is read again; an unreadable picture never counts as the same', () => {
    const { screen } = fingerprintPixels(tue);
    const src = { ...source, screen };
    expect(screenUnchanged(src, { screen, lastModified: '2026-12-22T20:33:28Z' })).toBe(true);
    expect(screenUnchanged(src, { screen, lastModified: '2026-12-22T22:33:28Z' })).toBe(false); // 00:33 in Israel
    expect(fingerprint(Buffer.from('not a picture'))).toEqual({ screen: '', panel: '', rest: '', lists: '' });
    expect(screenUnchanged({ ...src, screen: '' }, { screen: '', lastModified: source.lastModified })).toBe(false);
  });
});

describe('the red line of the next minyan', () => {
  // Two real uploads of 23 Dec 2026, 12:33 and 14:33: only the red moved, from 13:00 to 16:25.
  const noon = decodeJpeg(readFileSync(`${DIR}/2026-12-23.jpg`));
  const later = decodeJpeg(readFileSync(`${DIR}/2026-12-23-1433.jpg`));
  const tue = decodeJpeg(readFileSync(`${DIR}/2026-12-22.jpg`)); // 6:09 where Wednesday has 6:10
  const at = (x: number, y: number) => (y * 1920 + x) * 3;
  /** `to` with one box taken from `from`, put down `dx`, `dy` further. */
  const patch = (to: typeof noon, from: typeof noon, [x0, y0, x1, y1]: number[], dx = 0, dy = 0) => {
    const data = Uint8Array.from(to.data);
    for (let y = y0; y < y1; y++) data.set(from.data.subarray(at(x0, y), at(x1, y)), at(x0 + dx, y + dy));
    return { ...to, data };
  };
  const same = (a: typeof noon, b: typeof noon) => onlyColourMoved(fingerprintPixels(a), fingerprintPixels(b));

  it('moves by day, and nothing else does: the pictures differ, what they say does not', () => {
    expect(fingerprintPixels(later).screen).not.toBe(fingerprintPixels(noon).screen);
    expect(same(noon, later)).toBe(true);
    expect(same(later, noon)).toBe(true);
  });

  it('…also when the "זמני היום" scroll touches the top edge of its box (27 Dec 2026, 9:02 and 11:02)', () => {
    const [nine, eleven] = ['0902', '1102'].map((t) => fingerprint(readFileSync(`${DIR}/2026-12-27-${t}.jpg`)));
    expect(eleven.screen).not.toBe(nine.screen);
    expect(onlyColourMoved(nine, eleven)).toBe(true);
    // JPEG colour lives in blocks of 16 px: a box that cuts through one lets the movement inside leak out.
    for (const [name, box] of Object.entries(IGNORED)) expect([name, box.filter((v) => v % 16)]).toEqual([name, []]);
  });

  it('one minute on one line is a change, whether or not the red moved as well', () => {
    const FIRST_MINYAN = [1504, 160, 1568, 216];
    expect(same(noon, tue)).toBe(false);
    expect(same(noon, patch(later, tue, FIRST_MINYAN))).toBe(false);
  });

  it('so is another digit on the line that turned red, or a line that is gone', () => {
    expect(same(noon, patch(later, later, [1508, 472, 1517, 489], 9))).toBe(false); // the red 16:25 now says 11:25
    expect(same(noon, patch(later, noon, [1504, 396, 1856, 414], 0, 76))).toBe(false); // blank paper over it
  });

  it('anything outside the two lists still has to be pixel-exact', () => {
    const blank = { ...noon, data: new Uint8Array(noon.data.length) };
    for (const box of [[900, 380, 902, 382], [700, 1000, 702, 1002]]) expect(same(noon, patch(later, blank, box))).toBe(false);
  });

  it('the "אבות ובנים" box (donations, dedications) is ignored, as the reader is told to', () => {
    const blank = { ...noon, data: new Uint8Array(noon.data.length) };
    expect(fingerprintPixels(patch(noon, blank, [1008, 784, 1280, 912])).screen).toBe(fingerprintPixels(noon).screen);
  });

  it('no map, a damaged one, or a picture of another size: read it', () => {
    const f = fingerprintPixels(noon);
    expect(onlyColourMoved(null, f)).toBe(false);
    expect(onlyColourMoved({ ...f, rest: '' }, { ...f, rest: '' })).toBe(false);
    expect(onlyColourMoved({ ...f, lists: 'AAAA' }, f)).toBe(false);
    const small = { width: 2, height: 1, data: new Uint8Array(6) };
    expect(onlyColourMoved(fingerprintPixels(small), fingerprintPixels(small))).toBe(false);
  });
});

describe('a server that does not answer: when does GitHub send an email?', () => {
  const NOW = Date.parse('2026-12-27T12:00:00Z');
  const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
  const quiet = (state: { lastOk?: string; alertedAt?: string } | null, published = ago(60)) => hiccup(NOW, state, published).quiet;

  it('not before 24 hours without a successful check', () => {
    expect(ALERT_AFTER_MS).toBe(24 * 3_600_000);
    expect(quiet({ lastOk: ago(0.5) })).toBe(true);
    expect(quiet({ lastOk: ago(23.9) })).toBe(true);
    expect(quiet({ lastOk: ago(24) })).toBe(false);
    expect(hiccup(NOW, { lastOk: ago(30) }, ago(60))).toEqual({ quiet: false, hours: 30, alerted: false });
  });

  it('then once, and once more after every further 24 hours', () => {
    expect(quiet({ lastOk: ago(25), alertedAt: ago(0.5) })).toBe(true);
    expect(quiet({ lastOk: ago(47), alertedAt: ago(23) })).toBe(true);
    expect(quiet({ lastOk: ago(48), alertedAt: ago(24) })).toBe(false);
    expect(hiccup(NOW, { lastOk: ago(30), alertedAt: ago(6) }, ago(60)).alerted).toBe(true);
  });

  it('the daytime failures of 25-26 Dec 2026 would have sent none', () => {
    // [no answer at, last successful check before it]
    const runs = [['25T07:44', '24T20:38'], ['25T15:18', '24T20:38'], ['26T07:26', '25T20:52'], ['26T14:32', '25T20:52'], ['26T19:14', '25T20:52']];
    for (const [at, ok] of runs) expect(hiccup(Date.parse(`2026-12-${at}:00Z`), { lastOk: `2026-12-${ok}:00Z` }, undefined).quiet).toBe(true);
  });

  it('a publication is a success too; an alert of an earlier outage no longer counts', () => {
    expect(quiet({ lastOk: ago(50) }, ago(2))).toBe(true);
    expect(quiet({ lastOk: ago(25), alertedAt: ago(26) })).toBe(false);
  });

  it('without the state of earlier runs an outage still comes out', () => {
    expect(quiet(null, ago(20))).toBe(true);
    expect(quiet(null, ago(25))).toBe(false);
    expect(quiet(null, 'nonsense')).toBe(false);
  });
});

describe('extraction → board JSON', () => {
  it('the seeded picture gives exactly the expected file', () => {
    const want = expected();
    expect(sameContent(want, build(extraction()))).toBe(true);
    expect(build(extraction()).weekday).toEqual(want.weekday);
    expect(formatFile(want)).toBe(readFileSync(`${DIR}/2026-12-22.expected.json`, 'utf8'));
    expect(JSON.parse(formatFile(want))).toEqual(want);
  });

  it('ids come from list + role + time, so they survive a new reading', () => {
    expect(entryId('weekday', 'shacharit', '06:45')).toBe('wd-shacharit-0645');
    expect(entryId('weekday', 'mincha', '16:25')).toBe('wd-mincha-1625');
    expect(entryId('shabbat', 'erevMincha', '16:30')).toBe('sh-erev-mincha-1630');
    const x = extraction();
    x.weekday.splice(4, 0, { ...x.weekday[3], room: 'במקלט' }); // two at 07:10
    expect(build(x).weekday.slice(3, 5).map((e: { id: string }) => e.id)).toEqual(['wd-shacharit-0710', 'wd-shacharit-0710-2']);
  });

  it('resolves canceled / changed lines to ids', () => {
    const f = build(read('changes.extraction.json'));
    expect(validateFile(f)).toEqual([]);
    expect(f.overrides.map((o: { target: string; status: string; newTime?: string }) => [o.target, o.status, o.newTime])).toEqual([
      ['wd-shacharit-0645', 'canceled', undefined],
      ['wd-mincha-1625', 'changed', '16:40'],
      ['wd-maariv-2045', 'canceled', undefined],
    ]);
  });

  it('normalises text and times: quotes, emoji, phone numbers, one-digit hours', () => {
    expect(cleanText('נא שימו ❤️❤️ לב  ק"ש גר"א')).toBe('נא שימו לב ק״ש גר״א');
    expect(cleanText("בקומה ב'")).toBe('בקומה ב׳');
    expect(cleanText('הרב שלנגר , מסכת פסחים . בהיכל')).toBe('הרב שלנגר, מסכת פסחים. בהיכל');
    expect(cleanText('לפרטים 058-1234567 נחום')).toBe('לפרטים נחום');
    expect(cleanText('ערבית 1 בשעה 17:21')).toBe('ערבית 1 בשעה 17:21');
    expect(cleanTime('6:09')).toBe('06:09');
    expect(cleanTime('6:9')).toBe('6:9');
  });
});

describe('the day a notice is for', () => {
  const alert = (he: string, effectiveDate?: string) => ({ ...extraction(), announcements: [{ kind: 'alert', he, effectiveDate }] });
  const dateOf = (x: unknown, more = {}) => build(x, more).announcements[0].effectiveDate;

  it('is what the reader says; without that tomorrow for "מחר", else the picture’s own day', () => {
    expect(dateOf(alert('אין מניין ביום חמישי', '2026-12-24'))).toBe('2026-12-24');
    expect(dateOf(alert('אין מניין 06:45'))).toBe('2026-12-22');
    expect(dateOf(alert('מחר אין מניין 06:45', ''))).toBe('2026-12-23');
    expect(dateOf(alert('היום ומחר אין מניין'))).toBe('2026-12-23');
    expect(dateOf(alert('מחרתיים אין מניין'))).toBe('2026-12-22'); // not "tomorrow": the reader must say
  });

  it('counts "tomorrow" from the day the notice was written, also in a picture taken after midnight', () => {
    const night = { lastModified: '2026-12-22T22:33:28Z' }; // Wednesday 00:33 in Israel
    expect(dateOf(alert('מחר אין מניין 06:45'), { ...night, panelSince: '2026-12-22' })).toBe('2026-12-23');
    expect(dateOf(alert('אין מניין 06:45'), { ...night, panelSince: '2026-12-22' })).toBe('2026-12-23');
    const prompt = buildPrompt({ pictureDate: '2026-12-23', panelSince: '2026-12-22' });
    expect(prompt).toContain('published on Wednesday 2026-12-23');
    expect(prompt).toContain('"מחר" means 2026-12-23');
    expect(prompt).toContain('names no day at all, it is for 2026-12-23');
    expect(prompt).toContain('2026-12-24 = Thursday (יום חמישי)');
  });

  it('every override has one; regular shiurim and mazal tov have none', () => {
    const f = build(read('changes.extraction.json'));
    expect(f.overrides.map((o: { effectiveDate: string }) => o.effectiveDate)).toEqual(['2026-12-22', '2026-12-22', '2026-12-22']);
    expect(f.announcements.map((a: { kind: string; effectiveDate?: string }) => `${a.kind} ${a.effectiveDate ?? '-'}`)).toEqual([
      'shiur -', 'mazalTov -', 'alert 2026-12-22', 'notice -', 'shiur -', 'alert 2026-12-22',
    ]);
    const e = build(read('evening.extraction.json'));
    expect(validateFile(e)).toEqual([]);
    expect(e.overrides).toEqual([{ target: 'wd-shacharit-0645', status: 'canceled', note: 'מחר אין מניין שחרית בשעה 06:45', en: 'No 6:45 AM Shacharit', effectiveDate: '2026-12-23' }]);
  });

  it('date helpers', () => {
    expect(israelDate('2026-12-22T22:30:00Z')).toBe('2026-12-23');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect([isDate('2026-12-23'), isDate('2026-02-30'), isDate('23.12.2026'), isDate('')]).toEqual([true, false, false, false]);
  });
});

describe('English next to the Hebrew', () => {
  it('every announcement and override note carries both; the prompt and the schema ask for both', () => {
    const f = build(read('evening.extraction.json'));
    for (const x of [...f.announcements, ...f.overrides]) expect(x.en).toMatch(/^[A-Z][ -~]+$/);
    expect(f.announcements[1]).toMatchObject({ en: 'Daf Yomi with the Rav', room: 'במקלט', roomEn: 'Miklat' });
    const { announcements, overrides } = (EXTRACTION_SCHEMA as any).properties;
    expect(announcements.items.required).toEqual(['kind', 'he', 'en']);
    expect(overrides.items.required).toEqual(expect.arrayContaining(['note', 'en']));
    // The Hebrew is written before its translation.
    const order: string[] = announcements.items.propertyOrdering;
    expect(order.indexOf('he')).toBeLessThan(order.indexOf('en'));
    expect(Object.keys(announcements.items.properties).sort()).toEqual([...order].sort());
    const prompt = buildPrompt({ pictureDate: '2026-12-23', panelSince: '2026-12-23' });
    for (const word of ['Shacharit', 'Mincha', 'Maariv', 'Mazal Tov', 'Kiddush', 'Shiur', 'Beit Midrash', 'Heichal', 'Sukkah']) expect(prompt).toContain(word);
    expect(prompt).toContain('word for word what is printed');
  });

  it('a translation must name the same times as the Hebrew', () => {
    expect(sameTimes('מנחה היום 16:40 במקום 16:25', 'Mincha at 4:40 PM instead of 4:25 PM')).toBe(true);
    expect(sameTimes('מנחה 16:40', 'Mincha at 16:40')).toBe(true);
    expect(sameTimes('ערבית 8:30', 'Maariv at 8:30 PM')).toBe(true);
    expect(sameTimes('קידוש בשעה 8', 'Kiddush at 8 PM')).toBe(true);
    expect(sameTimes('שיעור', 'Shiur, 9:30 AM', '09:30')).toBe(true);
    expect(sameTimes('מנחה 16:40', 'Mincha at 4:40 AM')).toBe(false);
    expect(sameTimes('מנחה 16:40 במקום 16:25', 'Mincha at 4:40 PM')).toBe(false);
    expect(sameTimes('אין מניין 06:45', 'No 6:15 AM minyan')).toBe(false);
    expect(sameTimes('קידוש לאחר התפילה', 'Kiddush at 11:00 AM')).toBe(false);
  });

  it('one that cannot be trusted is left out: the board then shows the Hebrew', () => {
    const he = 'אין מניין 06:45';
    expect(cleanEnglish(' No  6:45 AM minyan 😀 ', he, 300)).toBe('No 6:45 AM minyan');
    for (const bad of [undefined, 7, '', 'x', 'No 6:45 AM מניין', 'No minyan', `No 6:45 AM minyan ${'x'.repeat(300)}`]) expect(cleanEnglish(bad, he, 300)).toBe('');
    const x = extraction();
    delete x.announcements[0].en;
    x.announcements[1].roomEn = 'בסוכה';
    const f = build(x);
    expect(validateFile(f)).toEqual([]);
    expect(f.announcements[0]).not.toHaveProperty('en');
    expect(f.announcements[1]).not.toHaveProperty('roomEn');
  });

  it('but keeps the English it was published with, for the same Hebrew and the same day', () => {
    const without = () => {
      const x = extraction();
      for (const a of x.announcements) delete a.en;
      return build(x);
    };
    expect(sameContent(expected(), without())).toBe(false);
    expect(keepTranslations(without(), expected()).announcements).toEqual(expected().announcements);
    expect(keepTranslations(without(), null).announcements[0]).not.toHaveProperty('en');
    const alert = (effectiveDate: string, en?: string) => ({ announcements: [{ id: 'a1', kind: 'alert', he: 'מחר אין מניין', effectiveDate, ...(en ? { en } : {}) }] });
    expect(keepTranslations(alert('2026-12-24'), alert('2026-12-23', 'No minyan on Wednesday')).announcements[0]).not.toHaveProperty('en');
  });

  it('the same panel, pixel for pixel: a weaker model does not overwrite what a better one read', () => {
    const [best, second, third] = [DEFAULT_MODEL, ...FALLBACK_MODELS];
    const read = (extractedBy: string, he: string, source = {}) => {
      const f = expected();
      Object.assign(f, { extractedBy, source: { ...f.source, panel: 'a'.repeat(64), ...source } });
      f.announcements[5].he = he;
      return f;
    };
    const RIGHT = 'מזל טוב למשפחת ר׳ צבי קראם';
    const WRONG = 'מזל טוב למשפחת ר׳ צבי קראס';
    const name = (f: any) => f.announcements[5].he;
    const kept = keepAnnouncements(read(third, WRONG), read(best, RIGHT));
    expect([name(kept), kept.source.panelBy, kept.extractedBy]).toEqual([RIGHT, best, third]);
    expect(validateFile(kept)).toEqual([]);
    // The day after, read by the second model: still the first one's words.
    expect(name(keepAnnouncements(read(second, WRONG), kept))).toBe(RIGHT);
    // A better model corrects a weaker one; the same model does not change its mind, except with --force.
    expect(name(keepAnnouncements(read(best, RIGHT), read(third, WRONG)))).toBe(RIGHT);
    expect(name(keepAnnouncements(read(best, WRONG), read(best, RIGHT)))).toBe(RIGHT);
    expect(name(keepAnnouncements(read(best, 'חדש'), read(best, RIGHT), true))).toBe('חדש');
    expect(name(keepAnnouncements(read(third, WRONG), read(best, RIGHT), true))).toBe(RIGHT);
    // Another panel, or one that was taken apart differently: the new reading.
    expect(name(keepAnnouncements(read(third, 'חדש', { panel: 'b'.repeat(64) }), read(best, RIGHT)))).toBe('חדש');
    const split = read(third, 'חדש');
    split.announcements.pop();
    expect(keepAnnouncements(split, read(best, RIGHT)).announcements).toHaveLength(5);
  });

  it('…but the day comes from the new reading: a notice that names none is for each day it stays up', () => {
    const alert = (day: string) => ({ extractedBy: DEFAULT_MODEL, source: { panel: 'a' }, announcements: [{ id: 'a1', kind: 'alert', he: 'אין מניין', en: 'No minyan', effectiveDate: day }] });
    expect(keepAnnouncements(alert('2026-12-24'), alert('2026-12-23')).announcements[0]).toEqual({ id: 'a1', kind: 'alert', he: 'אין מניין', en: 'No minyan', effectiveDate: '2026-12-24' });
  });

  it('the same lists: another wording of a line does not replace the published one, another time does', () => {
    const [best, second, third] = [DEFAULT_MODEL, ...FALLBACK_MODELS];
    const read = (extractedBy: string, patch: (f: any) => void = () => undefined) => {
      const f = Object.assign(expected(), { extractedBy });
      patch(f);
      return f;
    };
    const sloppy = (f: any) => {
      f.shabbat.entries[5].he += ' 2';
      f.weekday[0].room = 'בהיכל';
      f.shabbat.notes.pop();
    };
    const lists = (f: any) => [f.weekday, f.shabbat];
    const kept = keepLists(read(third, sloppy), read(second), true);
    expect(lists(kept)).toEqual(lists(expected()));
    expect([kept.source.listsBy, kept.extractedBy]).toEqual([second, third]);
    expect(validateFile(kept)).toEqual([]);
    expect(lists(keepLists(read(third, sloppy), read(third), true))).toEqual(lists(expected()));
    // A better model, --force, other pixels, or nothing to compare with: the new reading.
    expect(lists(keepLists(read(best), read(third, sloppy), true))).toEqual(lists(expected()));
    for (const [prev, same, again] of [[read(third), true, true], [read(best), false, false], [null, true, false]] as const) {
      expect(lists(keepLists(read(third, sloppy), prev, same, again))).toEqual(lists(read(third, sloppy)));
    }
    const moved = read(third, (f) => (f.shabbat.tzeit = '17:59'));
    expect(keepLists(moved, read(best), true).shabbat.tzeit).toBe('17:59');
  });

  it('a label the model left in the name as well is not printed twice', () => {
    const x = extraction();
    const e = x.shabbat.entries.find((e: any) => e.note === 'חב״ד');
    const he = e.he;
    e.he = `${he} חב״ד`;
    expect(build(x).shabbat.entries.find((e: any) => e.note === 'חב״ד').he).toBe(he);
  });

  it('another wording of the same Hebrew is no news; the first translation is', () => {
    const f = expected();
    f.announcements[0].en = 'The Rav’s Daf Yomi';
    expect(sameContent(expected(), f)).toBe(true);
    delete f.announcements[0].en;
    expect(sameContent(f, expected())).toBe(false);
  });
});

describe('strict validation', () => {
  const DAY = '2026-12-22';
  /** Errors after changing a good file. */
  const errs = (patch: (f: ReturnType<typeof expected>) => void, prev: unknown = null): string[] => {
    const f = expected();
    patch(f);
    return validateFile(f, prev);
  };

  it('passes the good file, also against itself', () => {
    expect(validateFile(expected())).toEqual([]);
    expect(validateFile(expected(), expected())).toEqual([]);
    expect(errs((f) => (f.announcements = []))).toEqual([]);
  });

  it('bad or implausible times', () => {
    expect(errs((f) => (f.weekday[2].time = '06:75')).join()).toMatch(/bad time "06:75"/);
    expect(errs((f) => (f.weekday[2].time = '16:45')).join()).toMatch(/not a plausible shacharit time/);
    expect(errs((f) => (f.weekday[7].time = '06:30')).join()).toMatch(/out of order/);
    expect(errs((f) => (f.shabbat.candleLighting = '')).join()).toMatch(/candle lighting/);
    expect(errs((f) => (f.shabbat.tzeit = '07:21')).join()).toMatch(/tzeit/);
  });

  it('unknown role, day rule, kind, status', () => {
    expect(errs((f) => (f.weekday[0].role = 'breakfast')).join()).toMatch(/unknown role "breakfast"/);
    expect(errs((f) => (f.weekday[0].days = 'mon')).join()).toMatch(/unknown day rule/);
    expect(errs((f) => (f.announcements[0].kind = 'ad')).join()).toMatch(/unknown kind/);
    expect(errs((f) => (f.overrides = [{ target: 'wd-mincha-1625', status: 'maybe', effectiveDate: DAY }])).join()).toMatch(/unknown status/);
  });

  it('overrides must point at an existing line and say the new time', () => {
    expect(errs((f) => (f.overrides = [{ target: 'wd-shacharit-0500', status: 'canceled', effectiveDate: DAY }])).join()).toMatch(/points at no line/);
    expect(errs((f) => (f.overrides = [{ target: 'wd-mincha-1625', status: 'changed', effectiveDate: DAY }])).join()).toMatch(/without a valid newTime/);
    expect(errs((f) => (f.overrides = [{ target: 'wd-mincha-1625', status: 'changed', newTime: '16:40', effectiveDate: DAY }]))).toEqual([]);
    const twice = { target: 'wd-mincha-1625', status: 'canceled', effectiveDate: DAY };
    expect(errs((f) => (f.overrides = [twice, twice])).join()).toMatch(/second override/);
    expect(errs((f) => (f.overrides = [twice, { ...twice, effectiveDate: '2026-12-23' }]))).toEqual([]);
  });

  it('dates: real ones, near the picture’s day', () => {
    const alert = (effectiveDate?: string) => errs((f) => (f.announcements = [{ id: 'a1', kind: 'alert', he: 'אין מניין', effectiveDate }])).join();
    expect(alert('2026-12-23')).toBe('');
    expect(alert()).toMatch(/is not a date/);
    expect(alert('2026-02-30')).toMatch(/is not a date/);
    expect(alert('2036-12-23')).toMatch(/too far/);
    expect(errs((f) => (f.overrides = [{ target: 'wd-mincha-1625', status: 'canceled', effectiveDate: 'tomorrow' }])).join()).toMatch(/is not a date/);
  });

  it('too few lines, or a list that suddenly collapses', () => {
    expect(errs((f) => (f.weekday = f.weekday.slice(6))).join()).toMatch(/fewer than 8 Shacharit/);
    expect(errs((f) => (f.weekday = f.weekday.filter((e: { role: string }) => e.role !== 'maariv'))).join()).toMatch(/fewer than 5 Maariv/);
    expect(errs((f) => (f.shabbat.entries = f.shabbat.entries.slice(4))).join()).toMatch(/fewer than 3 Shacharit/);
    // Still 8 Shacharit + 5 Maariv, but 13 of 22 lines: more than a third gone.
    const thin = (f: ReturnType<typeof expected>) => {
      const own = (role: string) => f.weekday.filter((e: { role: string }) => e.role === role);
      f.weekday = [...own('shacharit').slice(0, 8), ...own('maariv').slice(0, 5)];
    };
    expect(errs(thin)).toEqual([]);
    expect(errs(thin, expected()).join()).toMatch(/sudden collapse/);
  });

  it('announcements: missing list, empty or overlong text', () => {
    expect(errs((f) => delete f.announcements).join()).toMatch(/announcements list is missing/);
    expect(errs((f) => (f.announcements[0].he = '')).join()).toMatch(/2-240 characters/);
    expect(errs((f) => (f.announcements[0].he = 'א'.repeat(241))).join()).toMatch(/2-240 characters/);
  });

  it('English: optional, but never empty, overlong or half Hebrew', () => {
    expect(errs((f) => delete f.announcements[0].en)).toEqual([]);
    for (const en of ['', 'A', 7, 'Daf Yomi עם הרב', 'x'.repeat(301)]) expect(errs((f) => (f.announcements[0].en = en)).join()).toMatch(/announcement 1: English must be 2-300/);
    expect(errs((f) => (f.announcements[0].roomEn = 'במקלט')).join()).toMatch(/announcement 1 room: English/);
    expect(errs((f) => (f.overrides = [{ target: 'wd-mincha-1625', status: 'canceled', effectiveDate: DAY, en: 'אין' }])).join()).toMatch(/note: English/);
  });

  it('empty or missing lists, duplicate ids, wrong shape', () => {
    const empty = validateFile(build({ announcements: [], overrides: [] }));
    expect(empty.join()).toMatch(/weekday list is missing/);
    expect(empty.join()).toMatch(/Shabbat list is missing/);
    expect(validateFile(build({})).join()).toMatch(/announcements list is missing.*overrides list is missing/);
    expect(errs((f) => (f.weekday[1].id = f.weekday[0].id)).join()).toMatch(/duplicate id/);
    expect(validateFile([])).toEqual(['not a JSON object']);
    expect(errs((f) => (f.schemaVersion = 2)).join()).toMatch(/schemaVersion/);
  });

  it('the published file itself is valid', () => {
    expect(validateFile(JSON.parse(readFileSync('public/shuls/ohel-shmuel.json', 'utf8')))).toEqual([]);
  });
});

describe('worth publishing?', () => {
  const pair = () => {
    const a = expected();
    const b = expected();
    a.source.screen = b.source.screen = 'c'.repeat(64);
    return { a, b };
  };

  it('not the same content for the same day, however the punctuation was read', () => {
    const { a, b } = pair();
    b.source.lastModified = '2026-12-22T18:33:28Z';
    b.source.etag = '"next upload"';
    b.shabbat.header = 'שבת קודש, פרשת ויחי , תשפ״ז';
    b.announcements[0].he = 'המרא דאתרא הרב . הדף היומי';
    expect(sameContent(a, b)).toBe(true);
    expect(nothingNew(a, b)).toBe(true);
  });

  it('a new day, a new time, room, word or date is', () => {
    const changes: ((f: ReturnType<typeof expected>) => void)[] = [
      (f) => (f.source.lastModified = '2026-12-22T22:33:28Z'), // 00:33 in Israel
      (f) => (f.weekday[0].time = '06:10'),
      (f) => (f.weekday[0].room = 'בהיכל'),
      (f) => (f.announcements[4].he += ' מחר'),
      (f) => (f.announcements[0].effectiveDate = '2026-12-23'),
      (f) => (f.shabbat.notes[0] = 'נא שימו לב סוף זמן ק״ש גר״א: 09:09'),
    ];
    for (const change of changes) {
      const { a, b } = pair();
      change(b);
      expect(nothingNew(a, b)).toBe(false);
    }
  });
});

describe('Gemini request and answer', () => {
  it('asks for JSON in our schema, names the picture’s day, and sends the picture inline', () => {
    const r = buildGeminiRequest('QUJD', { pictureDate: '2026-12-22', panelSince: '2026-12-22' });
    expect(r.generationConfig).toEqual({ responseMimeType: 'application/json', responseSchema: EXTRACTION_SCHEMA });
    expect(r.contents[0].parts[1].inlineData).toEqual({ mimeType: 'image/jpeg', data: 'QUJD' });
    expect(r.contents[0].parts[0].text).toContain('published on Tuesday 2026-12-22');
    expect(DEFAULT_MODEL).toBe('gemini-3.8-flash');
  });

  it('reads the answer, and explains every kind of missing answer', () => {
    const answer = (text: string, extra = {}) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'hmm', thought: true }, { text }] }, ...extra }] });
    expect(parseGeminiResponse(answer('{"weekday":[]}'))).toEqual({ weekday: [] });
    expect(() => parseGeminiResponse(answer('oops'))).toThrow(/not return valid JSON/);
    expect(() => parseGeminiResponse(answer('{}', { finishReason: 'MAX_TOKENS' }))).toThrow(/MAX_TOKENS/);
    expect(() => parseGeminiResponse({ promptFeedback: { blockReason: 'SAFETY' } })).toThrow(/refused.*SAFETY/);
    expect(() => parseGeminiResponse({})).toThrow(/no answer/);
  });
});

/**
 * The whole script, with only the network replaced (tests/fixtures/ohel-shmuel/mock-fetch.mjs).
 */
describe('update script, end to end', () => {
  let tmp = '';
  let out = '';
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'ohel-'));
    out = join(tmp, 'ohel-shmuel.json');
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const KEY = 'SECRET-test-key-123';
  const start = (args: string[], env: Record<string, string>): Promise<{ code: number; log: string; output: string }> =>
    new Promise((done) => {
      const ghOut = join(tmp, 'gh-output');
      writeFileSync(ghOut, '');
      const base = { PATH: process.env.PATH ?? '', GITHUB_OUTPUT: ghOut, SHUL_TEST_NO_WAIT: '1' };
      execFile(process.execPath, ['--import', `./${DIR}/mock-fetch.mjs`, 'scripts/update-ohel-shmuel.mjs', '--out', out, ...args], { env: { ...base, ...env } }, (err, so, se) => {
        done({ code: err ? Number(err.code) : 0, log: so + se, output: readFileSync(ghOut, 'utf8').split('\n')[0] });
      });
    });
  const publish = (patch: (f: ReturnType<typeof expected>) => void = () => undefined) => {
    const f = expected();
    patch(f);
    writeFileSync(out, formatFile(f));
  };

  it('unchanged headers: one HEAD, no download, no Gemini', async () => {
    publish();
    const r = await start([], { GEMINI_API_KEY: KEY });
    expect(r).toMatchObject({ code: 0, output: 'changed=false' });
    expect(r.log).toMatch(/requests: HEAD picture$/m);
    expect(r.log).toMatch(/Israel .*ETag "29d1a9e1ff91dd1:0".*Last-Modified Tue, 22 Dec 2026.*Gemini called: no.*changed: no/);
  });

  it('new headers but the same bytes: no Gemini', async () => {
    publish((f) => (f.source.etag = '"older"'));
    const r = await start([], { GEMINI_API_KEY: KEY });
    expect(r).toMatchObject({ code: 0, output: 'changed=false' });
    expect(r.log).toMatch(/SHA-256/);
    expect(r.log).toMatch(/requests: HEAD picture, GET picture$/m);
  });

  it('no HEAD support: a conditional GET answers "not modified"', async () => {
    publish();
    const r = await start([], { GEMINI_API_KEY: KEY, MOCK_HEAD: '405' });
    expect(r).toMatchObject({ code: 0, output: 'changed=false' });
    expect(r.log).toMatch(/requests: HEAD picture, GET picture \(conditional\)$/m);
  });

  const older = (f: ReturnType<typeof expected>) => {
    f.source = { ...f.source, etag: '"older"', sha256: '0'.repeat(64) };
  };

  const { screen, panel } = fingerprint(readFileSync(`${DIR}/2026-12-22.jpg`));
  const REAL = { screen, panel };

  it('a new upload where only the clock moved: no Gemini, nothing published', async () => {
    publish((f) => {
      older(f);
      f.source = { ...f.source, ...REAL, panelSince: '2026-12-22', lastModified: '2026-12-22T08:33:27Z' };
    });
    const r = await start([], { GEMINI_API_KEY: KEY });
    expect(r).toMatchObject({ code: 0, output: 'changed=false' });
    expect(r.log).toMatch(/only the clock and other moving parts changed/);
    expect(r.log).toMatch(/requests: HEAD picture, GET picture$/m);
  });

  it('something else moved but the reading is the same: not published again that day', async () => {
    publish((f) => {
      older(f);
      f.source = { ...f.source, screen: 'd'.repeat(64), panel: REAL.panel, panelSince: '2026-12-22', lastModified: '2026-12-22T08:33:27Z' };
    });
    const before = readFileSync(out, 'utf8');
    const r = await start([], { GEMINI_API_KEY: KEY });
    expect(r).toMatchObject({ code: 0, output: 'changed=false' });
    expect(r.log).toMatch(/Gemini called: yes \| changed: no \| same times and announcements, same day/);
    expect(readFileSync(out, 'utf8')).toBe(before);
  });

  it('…and with --state not read again either, until the next upload or a new publication', async () => {
    const state = join(tmp, 'cache', 'state.json');
    const other = (f: ReturnType<typeof expected>) => {
      older(f);
      f.source = { ...f.source, screen: 'd'.repeat(64), panel: REAL.panel, panelSince: '2026-12-22', lastModified: '2026-12-22T08:33:27Z' };
    };
    publish(other);
    const first = await start(['--state', state], { GEMINI_API_KEY: KEY });
    expect(first.log).toMatch(/Gemini called: yes \| changed: no/);
    const upload = { etag: source.etag, lastModified: source.lastModified, ...REAL, publishedSha256: '0'.repeat(64) };
    expect(JSON.parse(readFileSync(state, 'utf8')).seen).toMatchObject(upload);
    // Half an hour later: the same upload costs one HEAD.
    const second = await start(['--state', state], { GEMINI_API_KEY: KEY });
    expect(second.log).toMatch(/requests: HEAD picture$/m);
    // …and it is still remembered after that run, and after one without an answer.
    await start(['--state', state], { GEMINI_API_KEY: KEY, MOCK_DOWN: '1' });
    expect(JSON.parse(readFileSync(state, 'utf8')).seen).toMatchObject(upload);
    // Another file was published since: what was compared with the old one no longer counts.
    publish((f) => {
      other(f);
      f.source.sha256 = '1'.repeat(64);
    });
    expect((await start(['--state', state], { GEMINI_API_KEY: KEY })).log).toMatch(/Gemini called: yes/);
    // --force reads and publishes whatever was seen.
    const forced = await start(['--state', state, '--force'], { GEMINI_API_KEY: KEY });
    expect(forced).toMatchObject({ code: 0, output: 'changed=true' });
    rmSync(state);
  });

  it('a published file from before the translations gets them with the next reading', async () => {
    publish((f) => {
      older(f);
      f.source = { ...f.source, screen: 'd'.repeat(64) };
      for (const a of f.announcements) delete a.en;
    });
    const r = await start([], { GEMINI_API_KEY: KEY });
    expect(r).toMatchObject({ code: 0, output: 'changed=true' });
    expect(r.log).toContain('= Daf Yomi with the Rav');
    expect(JSON.parse(readFileSync(out, 'utf8')).announcements).toEqual(expected().announcements);
  });

  it('an evening notice, read again after midnight, keeps the day it was written on', async () => {
    // Published on Tuesday with this very announcements panel; the next picture is Wednesday's.
    publish((f) => {
      older(f);
      f.source = { ...f.source, ...REAL, panelSince: '2026-12-22' };
    });
    const r = await start([], { GEMINI_API_KEY: KEY, MOCK_PICTURE: '2026-12-23.jpg', MOCK_ANSWER: 'evening.extraction.json' });
    expect(r).toMatchObject({ code: 0, output: 'changed=true' });
    expect(r.log).toMatch(/prompt: published on Wednesday 2026-12-23 .* "מחר" means 2026-12-23/);
    const f = JSON.parse(readFileSync(out, 'utf8'));
    expect(f.source).toMatchObject({ panel: REAL.panel, panelSince: '2026-12-22', lastModified: '2026-12-23T10:33:27Z' });
    expect(f.overrides[0]).toMatchObject({ target: 'wd-shacharit-0645', effectiveDate: '2026-12-23' });
  });

  const [first, second, third] = [DEFAULT_MODEL, ...FALLBACK_MODELS].map((m) => `POST /v1beta/models/${m}:generateContent`);
  const MODEL = { first, second, third };
  const asked = (log: string) => /requests: (.*)$/m.exec(log)![1].split(', ').filter((r) => r.startsWith('POST'));

  it('one 503: the same model is asked once more', async () => {
    publish(older);
    const r = await start([], { GEMINI_API_KEY: KEY, MOCK_BUSY: '1' });
    expect(r).toMatchObject({ code: 0, output: 'changed=true' });
    expect(asked(r.log)).toEqual([MODEL.first, MODEL.first]);
    expect(r.log).toMatch(/Gemini called: yes \|/);
    expect(JSON.parse(readFileSync(out, 'utf8')).extractedBy).toBe(DEFAULT_MODEL);
  });

  it('two times 503 or no answer within a minute: the second model reads the picture', async () => {
    expect([DEFAULT_MODEL, ...FALLBACK_MODELS]).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview']);
    for (const busy of [{ MOCK_BUSY: '2' }, { MOCK_SLOW: '2' }, { MOCK_SLOW: '1', MOCK_BUSY: '1' }] as Record<string, string>[]) {
      publish(older);
      const r = await start([], { GEMINI_API_KEY: KEY, ...busy });
      expect(r).toMatchObject({ code: 0, output: 'changed=true' });
      expect(asked(r.log)).toEqual([MODEL.first, MODEL.first, MODEL.second]);
      expect(r.log).toMatch(/! overloaded, asking gemini-3\.6-flash instead/);
      expect(r.log).toMatch(/✓ read by gemini-3\.6-flash/);
      expect(r.log).toMatch(/Gemini called: yes, fallback \| changed: yes/);
      expect(JSON.parse(readFileSync(out, 'utf8')).extractedBy).toBe(FALLBACK_MODELS[0]);
    }
    expect((await start(['--force'], { GEMINI_API_KEY: KEY, MOCK_SLOW: '2' })).log).toMatch(/try 2 of 2: no answer in 60 s/);
  });

  it('the second model overloaded as well: the third reads it', async () => {
    publish(older);
    const r = await start([], { GEMINI_API_KEY: KEY, MOCK_BUSY: '4' });
    expect(r).toMatchObject({ code: 0, output: 'changed=true' });
    expect(asked(r.log)).toEqual([MODEL.first, MODEL.first, MODEL.second, MODEL.second, MODEL.third]);
    expect(r.log).toMatch(/✓ read by gemini-3-flash-preview/);
  });

  it('all overloaded: two tries each, the last good file stays', async () => {
    publish(older);
    const before = readFileSync(out, 'utf8');
    const r = await start([], { GEMINI_API_KEY: KEY, MOCK_BUSY: '9' });
    expect(r).toMatchObject({ code: 1, output: 'changed=false' }); // no --state: somebody runs it by hand
    expect(asked(r.log)).toEqual([MODEL.first, MODEL.first, MODEL.second, MODEL.second, MODEL.third, MODEL.third]);
    expect(r.log).toMatch(/gemini-3\.8-flash\) did not work after 2 tries \(HTTP 503; HTTP 503\); Gemini \(gemini-3\.6-flash\) did not work after 2 tries/);
    expect(readFileSync(out, 'utf8')).toBe(before);
  });

  it('the repository variables name other models', async () => {
    publish(older);
    const r = await start([], { GEMINI_API_KEY: KEY, MOCK_BUSY: '4', GEMINI_MODEL: 'one', GEMINI_FALLBACK_MODELS: 'two, one, three' });
    expect(asked(r.log).map((x) => /models\/(.*):/.exec(x)![1])).toEqual(['one', 'one', 'two', 'two', 'three']);
  });

  it('a real error is no reason to ask another model; a retired fallback is named', async () => {
    publish(older);
    const refused = await start([], { GEMINI_API_KEY: KEY, MOCK_GEMINI: '403' });
    expect(refused.code).toBe(1);
    expect(asked(refused.log)).toEqual([MODEL.first]);
    const retired = await start([], { GEMINI_API_KEY: KEY, MOCK_BUSY: '2', MOCK_MISSING: FALLBACK_MODELS[0] });
    expect(retired.code).toBe(1);
    expect(retired.log).toMatch(/"gemini-3\.6-flash" does not exist \(HTTP 404\)\. Set the GEMINI_FALLBACK_MODELS variable/);
  });

  describe('by day only the red line moves', () => {
    const file = () => join(tmp, 'red.json');
    const NOON = { GEMINI_API_KEY: KEY, MOCK_PICTURE: '2026-12-23.jpg' };
    const LATER = { GEMINI_API_KEY: KEY, MOCK_PICTURE: '2026-12-23-1433.jpg' };
    /** The 12:33 picture is read and published, as on any new day. */
    const morning = async () => {
      rmSync(file(), { force: true });
      publish(older);
      expect(await start(['--state', file()], NOON)).toMatchObject({ code: 0, output: 'changed=true' });
    };

    it('the 14:33 picture is not read: no Gemini, nothing published', async () => {
      await morning();
      const before = readFileSync(out, 'utf8');
      const r = await start(['--state', file()], LATER);
      expect(r).toMatchObject({ code: 0, output: 'changed=false' });
      expect(r.log).toMatch(/requests: HEAD picture, GET picture$/m);
      expect(r.log).toMatch(/new upload, same screen \| Gemini called: no \| changed: no \| only the red “next minyan” line/);
      expect(readFileSync(out, 'utf8')).toBe(before);
      // Remembered: the next run asks only for the headers. And back to 12:33: compared with what was read, still the same.
      expect((await start(['--state', file()], LATER)).log).toMatch(/requests: HEAD picture$/m);
      expect((await start(['--state', file()], NOON)).log).toMatch(/requests: HEAD picture, GET picture$/m);
    });

    it('read on a new day by a fallback in other words: the published lines stay', async () => {
      await morning();
      const f = JSON.parse(readFileSync(out, 'utf8'));
      f.source.lastModified = '2026-12-22T21:33:27Z';
      f.shabbat.entries[1].he = 'מניין ראשון, כפי שנקרא קודם';
      writeFileSync(out, formatFile(f));
      expect(await start(['--state', file()], { ...LATER, MOCK_BUSY: '2' })).toMatchObject({ code: 0, output: 'changed=true' });
      const now = JSON.parse(readFileSync(out, 'utf8'));
      expect(now.shabbat).toEqual(f.shabbat);
      expect([now.extractedBy, now.source.listsBy, now.source.lastModified]).toEqual([FALLBACK_MODELS[0], DEFAULT_MODEL, '2026-12-23T12:33:26Z']);
    });

    it('but it is read on a new day, without the state file, and with --force', async () => {
      await morning();
      const f = JSON.parse(readFileSync(out, 'utf8'));
      f.source.lastModified = '2026-12-22T21:33:27Z'; // the same lists, read the evening before
      writeFileSync(out, formatFile(f));
      expect(asked((await start(['--state', file()], LATER)).log)).toEqual([MODEL.first]);
      await morning();
      rmSync(file());
      expect(asked((await start(['--state', file()], LATER)).log)).toEqual([MODEL.first]);
      await morning();
      expect(asked((await start(['--state', file(), '--force'], LATER)).log)).toEqual([MODEL.first]);
    });
  });

  describe('no answer from the shul’s server or from Gemini', () => {
    const file = () => join(tmp, 'state.json');
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const handOver = (s: object) => writeFileSync(file(), JSON.stringify(s));
    const state = () => JSON.parse(readFileSync(file(), 'utf8'));
    const DOWN = { MOCK_DOWN: '1' };
    const BUSY = { GEMINI_API_KEY: KEY, MOCK_SLOW: '2', MOCK_BUSY: '9' };
    const run = async (env: Record<string, string>) => {
      publish((f) => {
        older(f);
        f.updatedAt = ago(60);
      });
      const before = readFileSync(out, 'utf8');
      const r = await start(['--state', file()], { GITHUB_ACTIONS: 'true', ...env });
      expect(readFileSync(out, 'utf8')).toBe(before);
      expect(r.output).toBe('changed=false');
      expect(r.log).not.toContain(KEY);
      return r;
    };

    it('less than a day of it: a warning on a green run', async () => {
      for (const [env, why] of [
        [DOWN, /::warning title=Skipped this time::picture download did not work after 3 tries \(Connect Timeout Error.*last successful check 23\.0 h ago; the next run/],
        [BUSY, /::warning title=Skipped this time::Gemini \(gemini-3\.8-flash\) did not work after 2 tries \(no answer in 60 s; no answer in 60 s\); Gemini \(gemini-3\.6-flash\) did not work after 2 tries \(HTTP 503; HTTP 503\); Gemini \(gemini-3-flash-preview\)/],
      ] as [Record<string, string>, RegExp][]) {
        const before = { lastOk: ago(23) };
        handOver(before);
        const r = await run(env);
        expect(r.code).toBe(0);
        expect(r.log).toMatch(why);
        expect(r.log).toMatch(/changed: no \| SKIPPED, no answer$/m);
        expect(state()).toMatchObject(before);
        expect(state().alertedAt).toBeUndefined();
      }
    });

    it('24 hours of it: one run fails, the next ones do not, and a day later one more', async () => {
      for (const env of [DOWN, BUSY]) {
        handOver({ lastOk: ago(24.1) });
        const alert = await run(env);
        expect(alert.code).toBe(1);
        expect(alert.log).toMatch(/✗ Ohel Shmuel times NOT updated[\s\S]*did not work after[\s\S]*last successful check 24\.1 h ago/);
        expect(Date.now() - Date.parse(state().alertedAt)).toBeLessThan(60_000);
        for (let i = 0; i < 2; i++) {
          const next = await run(env);
          expect(next.code).toBe(0);
          expect(next.log).toMatch(/last successful check 24\.1 h ago, already reported; the next run tries again/);
        }
        handOver({ ...state(), lastOk: ago(48.2), alertedAt: ago(24.1) });
        expect((await run(env)).code).toBe(1);
        expect((await run(env)).code).toBe(0);
      }
    });

    it('a check that works ends the outage, also when there was nothing new', async () => {
      handOver({ lastOk: ago(30), alertedAt: ago(5) });
      publish();
      const r = await start(['--state', file()], { GEMINI_API_KEY: KEY });
      expect(r).toMatchObject({ code: 0 });
      expect(Date.now() - Date.parse(state().lastOk)).toBeLessThan(60_000);
      expect(state().alertedAt).toBeUndefined();
      expect((await run(DOWN)).code).toBe(0);
    });

    it('what does not pass by itself still fails at once: bad reading, refused key, retired model', async () => {
      const cases: Record<string, string>[] = [{ MOCK_ANSWER: 'bad.extraction.json' }, { MOCK_GEMINI: '403' }, { MOCK_GEMINI: '404' }];
      for (const env of cases) {
        handOver({ lastOk: ago(1) });
        const r = await run({ GEMINI_API_KEY: KEY, ...env });
        expect(r.code).toBe(1);
        expect(r.log).not.toContain('Skipped');
      }
    });

    it('a lost state file: the last publication counts instead', async () => {
      rmSync(file(), { force: true });
      expect((await run(DOWN)).code).toBe(1); // published 60 h ago
      expect((await run(DOWN)).code).toBe(0); // reported
    });
  });

  it('changed picture without a key: skipped, still a success', async () => {
    publish(older);
    const r = await start([], {});
    expect(r).toMatchObject({ code: 0, output: 'changed=false' });
    expect(r.log).toMatch(/GEMINI_API_KEY not set — skipped/);
  });

  it('changed picture: read, validated, written; the key is never printed', async () => {
    publish(older);
    const r = await start([], { GEMINI_API_KEY: KEY, MOCK_ANSWER: 'changes.extraction.json' });
    expect(r).toMatchObject({ code: 0, output: 'changed=true' });
    expect(r.log).toMatch(/Gemini called: yes \| changed: yes/);
    expect(r.log).not.toContain(KEY);
    const f = JSON.parse(readFileSync(out, 'utf8'));
    expect(f).toMatchObject({ extractedBy: 'gemini-3.8-flash', source: { ...source, ...REAL, panelSince: '2026-12-22' } });
    expect(Object.keys(f.source)).not.toContain('lists'); // 28 KB the board does not need: only in the state file
    expect(f.overrides).toHaveLength(3);
    // …and the next run has nothing left to do.
    expect((await start([], { GEMINI_API_KEY: KEY })).output).toBe('changed=false');
  });

  it('--check reads but never writes', async () => {
    publish(older);
    const before = readFileSync(out, 'utf8');
    const r = await start(['--check'], { GEMINI_API_KEY: KEY, MOCK_ANSWER: 'changes.extraction.json' });
    expect(r).toMatchObject({ code: 0, output: 'changed=false' });
    expect(readFileSync(out, 'utf8')).toBe(before);
  });

  it('a bad reading, an API error or a retired model: exit 1, the last good file stays', async () => {
    publish(older);
    const before = readFileSync(out, 'utf8');
    const cases: [Record<string, string>, RegExp][] = [
      [{ MOCK_ANSWER: 'bad.extraction.json' }, /bad time "6:75"[\s\S]*unknown role[\s\S]*points at no line/],
      [{ MOCK_GEMINI: '404' }, /does not exist \(HTTP 404\)\. Set the GEMINI_MODEL variable/],
      [{ MOCK_GEMINI: '403' }, /Gemini answered HTTP 403/],
    ];
    for (const [env, message] of cases) {
      const r = await start([], { GEMINI_API_KEY: KEY, ...env });
      expect(r).toMatchObject({ code: 1, output: 'changed=false' });
      expect(r.log).toMatch(message);
      expect(r.log).not.toContain(KEY);
      expect(readFileSync(out, 'utf8')).toBe(before);
    }
  });

  it('--from-json: the good extraction passes, the bad one fails, nothing is written', async () => {
    rmSync(out, { force: true });
    expect((await start(['--from-json', `${DIR}/2026-12-22.extraction.json`], {})).code).toBe(0);
    expect((await start(['--from-json', `${DIR}/bad.extraction.json`], {})).code).toBe(1);
    expect(existsSync(out)).toBe(false);
  });
});
