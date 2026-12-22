import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL,
  EXTRACTION_SCHEMA,
  buildFile,
  buildGeminiRequest,
  buildPrompt,
  cleanText,
  cleanTime,
  entryId,
  formatFile,
  hashUnchanged,
  headersUnchanged,
  israelDay,
  parseGeminiResponse,
  sameContent,
  sameFile,
  validateFile,
} from '../scripts/lib/ohel-shmuel.mjs';

const DIR = 'tests/fixtures/ohel-shmuel';
const read = (name: string) => JSON.parse(readFileSync(`${DIR}/${name}`, 'utf8'));
const expected = () => read('2026-12-22.expected.json');
const extraction = () => read('2026-12-22.extraction.json');
const source = { etag: '"29d1a9e1ff91dd1:0"', lastModified: '2026-12-22T10:33:27Z', sha256: 'b90b0538fbd892f827b4bd67fa528c95c2fb95e6ec3690a58a0500031dbd831e' };
const build = (x: unknown) => buildFile(x, { source, now: new Date('2026-12-22T12:00:00Z'), extractedBy: 'test' });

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

describe('extraction → board JSON', () => {
  it('the seeded picture gives exactly the expected file', () => {
    const want = expected();
    expect(sameFile(want, build(extraction()))).toBe(true);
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
    expect(cleanText('לפרטים 058-1234567 נחום')).toBe('לפרטים נחום');
    expect(cleanText('ערבית 1 בשעה 17:21')).toBe('ערבית 1 בשעה 17:21');
    expect(cleanTime('6:09')).toBe('06:09');
    expect(cleanTime('6:9')).toBe('6:9');
  });
});

describe('strict validation', () => {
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
    expect(errs((f) => (f.overrides = [{ target: 'wd-mincha-1625', status: 'maybe' }])).join()).toMatch(/unknown status/);
  });

  it('overrides must point at an existing line and say the new time', () => {
    expect(errs((f) => (f.overrides = [{ target: 'wd-shacharit-0500', status: 'canceled' }])).join()).toMatch(/points at no line/);
    expect(errs((f) => (f.overrides = [{ target: 'wd-mincha-1625', status: 'changed' }])).join()).toMatch(/without a valid newTime/);
    expect(errs((f) => (f.overrides = [{ target: 'wd-mincha-1625', status: 'changed', newTime: '16:40' }]))).toEqual([]);
    const twice = { target: 'wd-mincha-1625', status: 'canceled' };
    expect(errs((f) => (f.overrides = [twice, twice])).join()).toMatch(/second override/);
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

describe('comparing', () => {
  it('a newer picture with the same times is new, but has the same content', () => {
    const a = expected();
    const b = expected();
    b.updatedAt = '2027-01-01T00:00:00Z';
    b.extractedBy = 'someone else';
    expect(sameFile(a, b)).toBe(true);
    b.source.lastModified = '2026-12-23T04:00:00Z';
    expect(sameFile(a, b)).toBe(false);
    expect(sameContent(a, b)).toBe(true);
    b.weekday[0].room = 'בהיכל';
    expect(sameContent(a, b)).toBe(false);
  });
});

describe('Gemini request and answer', () => {
  it('asks for JSON in our schema, names the picture’s day, and sends the picture inline', () => {
    const r = buildGeminiRequest('QUJD', 'Tuesday 2026-12-22');
    expect(r.generationConfig).toEqual({ responseMimeType: 'application/json', responseSchema: EXTRACTION_SCHEMA });
    expect(r.contents[0].parts[1].inlineData).toEqual({ mimeType: 'image/jpeg', data: 'QUJD' });
    expect(buildPrompt('Tuesday 2026-12-22')).toContain('published on Tuesday 2026-12-22');
    expect(israelDay('2026-12-22T22:30:00Z')).toBe('Wednesday 2026-12-23');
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
      const base = { PATH: process.env.PATH ?? '', GITHUB_OUTPUT: ghOut };
      execFile(process.execPath, ['--import', `./${DIR}/mock-fetch.mjs`, 'scripts/update-ohel-shmuel.mjs', '--out', out, ...args], { env: { ...base, ...env } }, (err, so, se) => {
        done({ code: err ? Number(err.code) : 0, log: so + se, output: readFileSync(ghOut, 'utf8').trim() });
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
    expect(f).toMatchObject({ extractedBy: 'gemini-3.8-flash', source });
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
