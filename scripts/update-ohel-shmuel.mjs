#!/usr/bin/env node
/*
 * Ohel Shmuel times updater (run by .github/workflows/update-ohel-shmuel.yml).
 *
 *   node scripts/update-ohel-shmuel.mjs            check the picture; if it changed, read it with
 *                                                  Gemini Vision, validate, write the JSON
 *     --check             do everything but never write
 *     --force             skip the "headers / picture / screen unchanged" shortcuts, and publish
 *     --state <file>      what the runs hand on to each other: when a check last worked, and an
 *                         upload that had nothing new, so that it is not read again. With it, a
 *                         server that does not answer is passed over quietly for up to 6 hours
 *     --image <file>      use a local picture instead of the live one
 *     --from-json <file>  validate a Gemini-style extraction (no download, no API, never writes)
 *     --out <file>        read / write another JSON file instead of the published one (tests)
 *
 * Environment: GEMINI_API_KEY (missing = skip quietly, exit 0), GEMINI_MODEL (optional).
 *
 * public/shuls/ohel-shmuel.json is replaced only by an extraction that passed every check in
 * scripts/lib/ohel-shmuel.mjs. Anything else writes nothing, so the last good times stay on the board:
 *  - the shul's server or Gemini unreachable, overloaded or too slow (after several tries): exit 0
 *    with a warning in the run, and exit 1 only when no check has worked for 6 hours (hiccup());
 *  - a bad reading, a refused key, a retired model …: exit 1 at once.
 * Exit 1 fails the run and GitHub emails the owner.
 * In GitHub Actions it sets the step outputs `changed=true|false` and `state=true|false` (--state
 * file written).
 */
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MODEL,
  SOURCE_URL,
  TZ,
  buildFile,
  buildGeminiRequest,
  formatFile,
  hashUnchanged,
  headersUnchanged,
  hiccup,
  israelDate,
  keepTranslations,
  nothingNew,
  parseGeminiResponse,
  sameContent,
  screenUnchanged,
  validateFile,
} from './lib/ohel-shmuel.mjs';
import { fingerprint } from './lib/screen-fingerprint.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'shuls', 'ohel-shmuel.json');
const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const PICTURE_TIMEOUT_MS = 30_000;
/** A good answer takes 20-60 s. An overloaded Gemini hangs: better to ask again than to wait. */
const GEMINI_TIMEOUT_MS = 120_000;
/** Waits between tries, in seconds (so one try more than waits). SHUL_TEST_NO_WAIT=1: tests do not wait. */
const PICTURE_WAITS = [2, 6];
const GEMINI_WAITS = [5, 20, 60];

const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) throw new Error(`${name} needs a file`);
  return v;
};

const now = new Date();
/** What the one-line run log reports. */
const run = { etag: '-', lastModified: '-', picture: 'unchanged', gemini: 'no', changed: false, result: '' };
/** --state: handed on from run to run. `failedSince` = the first failure after `lastOk`. */
const state = { file: '', lastOk: '', failedSince: '', seen: null };

/** A check that worked, or one that did not. */
function saveState(ok) {
  if (!state.file || has('--check')) return false;
  const at = now.toISOString();
  const next = ok ? { lastOk: at } : { lastOk: state.lastOk, failedSince: state.failedSince || at };
  mkdirSync(dirname(resolve(state.file)), { recursive: true });
  writeFileSync(state.file, `${JSON.stringify({ ...next, seen: state.seen })}\n`);
  return true;
}

/** One line per run in the Action log: when the shul really changes its screen can be read off it. */
function finish(result, code = 0, ok = code === 0) {
  run.result = result;
  const israel = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }).format(now);
  console.log(
    `[ohel-shmuel] ${now.toISOString().slice(0, 19)}Z (Israel ${israel}) | ETag ${run.etag} | Last-Modified ${run.lastModified}` +
      ` | picture ${run.picture} | Gemini called: ${run.gemini} | changed: ${run.changed ? 'yes' : 'no'} | ${run.result}`,
  );
  const saved = saveState(ok);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${run.changed}\nstate=${saved}\n`);
  process.exitCode = code;
}

function fail(reasons) {
  console.error('✗ Ohel Shmuel times NOT updated (the last good times stay on the board):');
  for (const r of reasons) console.error(`  - ${r}`);
  finish('FAILED', 1);
}

/** The shul's server or Gemini did not answer: quiet while it can be a hiccup, else an alert. */
function unanswered(reason) {
  const { quiet, hours } = hiccup(now.getTime(), state, readJson(opt('--out') ?? OUT)?.updatedAt);
  const last = `last successful check ${hours < 1000 ? `${hours.toFixed(1)} h ago` : 'unknown'}`;
  // Without --state (someone runs it by hand) a failure is a failure.
  if (!state.file || !quiet) return fail([reason, last]);
  const text = `${reason}. The last good times stay on the board; ${last}; the next run tries again.`;
  console.log(process.env.GITHUB_ACTIONS ? `::warning title=Skipped this time::${text.replace(/\s+/g, ' ')}` : `! ${text}`);
  return finish('SKIPPED, no answer', 0, false);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** No answer after every try: may be over in half an hour. All other errors need somebody to look. */
class NoAnswer extends Error {}

/** fetch with a timeout and a few tries for network errors, 408, 429 and 5xx. The body is read inside the timeout. */
async function request(name, url, init, timeoutMs, waits, read) {
  const problems = [];
  for (let i = 0; i <= waits.length; i++) {
    if (i) await sleep(waits[i - 1] * (process.env.SHUL_TEST_NO_WAIT ? 0 : 1000));
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status !== 408 && res.status !== 429 && res.status < 500) return { res, body: read ? await read(res) : null };
      problems.push(`HTTP ${res.status}`);
    } catch (err) {
      problems.push(err?.name === 'TimeoutError' ? `no answer in ${timeoutMs / 1000} s` : err?.cause?.message || err?.message || 'request failed');
    }
    console.warn(`! ${name}, try ${i + 1} of ${waits.length + 1}: ${problems[i]}`);
  }
  throw new NoAnswer(`${name} did not work after ${problems.length} tries (${problems.join('; ')})`);
}

const headersOf = (res) => ({ etag: res.headers.get('etag') ?? '', lastModified: res.headers.get('last-modified') ?? '' });
const bytes = async (res) => Buffer.from(await res.arrayBuffer());

function noteHeaders(h) {
  run.etag = h.etag || '(none)';
  run.lastModified = h.lastModified || '(none)';
}

/**
 * The live picture, or null when the server says it is the one already read: a HEAD first, and a
 * conditional GET when HEAD is not usable.
 */
async function livePicture(source, force) {
  if (!force) {
    let head = null;
    try {
      const { res } = await request('picture check', SOURCE_URL, { method: 'HEAD' }, PICTURE_TIMEOUT_MS, []);
      if (res.ok) head = headersOf(res);
    } catch {
      /* fall through to the conditional GET */
    }
    if (head && (head.etag || head.lastModified)) {
      noteHeaders(head);
      if (headersUnchanged(source, head)) return null;
    }
  }
  const conditional = {};
  if (!force && source?.etag) conditional['if-none-match'] = source.etag;
  if (!force && source?.lastModified && Number.isFinite(Date.parse(source.lastModified))) {
    conditional['if-modified-since'] = new Date(source.lastModified).toUTCString();
  }
  const { res, body } = await request('picture download', SOURCE_URL, { headers: conditional }, PICTURE_TIMEOUT_MS, PICTURE_WAITS, bytes);
  if (res.status === 304) return null;
  if (!res.ok) throw new Error(`the picture server answered HTTP ${res.status}`);
  const h = headersOf(res);
  noteHeaders(h);
  return { image: body, ...h };
}

/** Never let the key reach a log, whatever an error message contains. */
const redact = (text, key) => String(text).split(key).join('***');

async function askGemini(image, days, key) {
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const data = image.toString('base64');
  const call = (ultra) =>
    request(
      `Gemini (${model})`,
      `${API}/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(buildGeminiRequest(data, days, ultra)),
      },
      GEMINI_TIMEOUT_MS,
      GEMINI_WAITS,
      (res) => res.text(),
    );
  let { res, body } = await call(true);
  // A model without ultra-high image resolution rejects the request: ask again with its default.
  if (res.status === 400 && /media_?resolution/i.test(body)) ({ res, body } = await call(false));
  if (res.status === 404) {
    throw new Error(`Gemini model "${model}" does not exist (HTTP 404). Set the GEMINI_MODEL variable to a current vision model.`);
  }
  if (!res.ok) {
    let message = '';
    try {
      message = JSON.parse(body)?.error?.message ?? '';
    } catch {
      /* not JSON */
    }
    throw new Error(`Gemini answered HTTP ${res.status}${message ? `: ${redact(message, key).slice(0, 300)}` : ''}`);
  }
  return { raw: parseGeminiResponse(JSON.parse(body)), model };
}

const summary = (f) =>
  `${f.weekday.length} weekday lines, ${f.shabbat.entries.length} Shabbat lines (${f.shabbat.parsha}), ` +
  `${f.announcements.length} announcements (${f.announcements.filter((a) => a.kind === 'alert').length} alerts), ${f.overrides.length} canceled/changed`;

async function main() {
  const outFile = opt('--out') ?? OUT;
  const prev = readJson(outFile);
  /*
   * The last upload that was looked at: the published one, or a later one that was compared with
   * it and had nothing new. Without the second, every run until the next upload would read it again.
   */
  state.file = opt('--state') ?? '';
  const { lastOk = '', failedSince = '', seen = null } = (state.file && readJson(state.file)) || {};
  Object.assign(state, { lastOk, failedSince, seen });
  const known = seen?.publishedSha256 && seen.publishedSha256 === prev?.source?.sha256 ? seen : prev?.source;
  const remember = (source) => {
    if (prev?.source?.sha256) state.seen = { ...source, publishedSha256: prev.source.sha256 };
  };

  const jsonFile = opt('--from-json');
  if (jsonFile) {
    const raw = readJson(jsonFile);
    if (!raw) return fail([`${jsonFile} is not valid JSON`]);
    const source = prev?.source ?? { etag: '', lastModified: now.toISOString(), sha256: '0'.repeat(64) };
    const file = buildFile(raw, { source, now, extractedBy: 'from-json' });
    const errors = validateFile(file, prev);
    if (errors.length) return fail(errors);
    console.log(`✓ valid: ${summary(file)}`);
    return finish(`--from-json: good extraction${sameContent(prev, file) ? ', same content as published' : ', differs from published'} (not written)`);
  }

  const force = has('--force');
  const imageFile = opt('--image');
  let picture;
  if (imageFile) {
    picture = { image: readFileSync(imageFile), etag: '', lastModified: statSync(imageFile).mtime.toUTCString() };
    run.lastModified = `${picture.lastModified} (local file)`;
  } else {
    picture = await livePicture(known, force);
    if (!picture) return finish('same picture as last time (headers), nothing to do');
  }
  const { image } = picture;
  if (image.length < 20_000 || image[0] !== 0xff || image[1] !== 0xd8) return fail(['the downloaded file is not a JPEG picture']);
  const sha256 = createHash('sha256').update(image).digest('hex');
  const same = hashUnchanged(known, sha256);
  if (same && !force) {
    remember({ ...known, etag: picture.etag, ...(picture.lastModified ? { lastModified: picture.lastModified } : {}) });
    return finish('same picture as last time (SHA-256), nothing to do');
  }

  // The picture's own day. A server without Last-Modified: the day we saw it.
  const modified = Number.isFinite(Date.parse(picture.lastModified)) ? new Date(picture.lastModified) : now;
  const lastModified = modified.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const { screen, panel } = fingerprint(image);
  // "Today" and "tomorrow" in the announcements count from the day the panel first looked like this.
  const pictureDate = israelDate(modified);
  const panelSince = panel && known?.panel === panel && known.panelSince ? known.panelSince : pictureDate;
  const source = { etag: picture.etag, lastModified, sha256, ...(screen ? { screen, panel, panelSince } : {}) };
  if (!force && screenUnchanged(known, { lastModified, screen })) {
    run.picture = 'new upload, same screen';
    remember(source);
    return finish('only the clock and other moving parts changed, nothing to do');
  }
  run.picture = same ? 'unchanged (--force)' : 'CHANGED';

  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!key) {
    if (process.env.GITHUB_ACTIONS) console.log('::notice title=Ohel Shmuel times::GEMINI_API_KEY not set — skipped');
    return finish('GEMINI_API_KEY not set — skipped');
  }

  run.gemini = 'yes';
  const { raw, model } = await askGemini(image, { pictureDate, panelSince }, key);
  const file = keepTranslations(buildFile(raw, { source, now, extractedBy: model }), prev);
  const errors = validateFile(file, prev);
  if (errors.length) {
    console.error('Extraction as returned by Gemini:', JSON.stringify(raw));
    return fail(errors);
  }
  console.log(`✓ read by ${model}: ${summary(file)}`);
  for (const o of file.overrides) console.log(`  ! ${o.target} ${o.status}${o.newTime ? ` → ${o.newTime}` : ''} on ${o.effectiveDate} (${o.note})`);
  for (const a of file.announcements) {
    console.log(`  · ${a.kind}${a.effectiveDate ? ` for ${a.effectiveDate}` : ''}: ${a.he} = ${a.en ?? '(no usable English: shown in Hebrew)'}`);
  }

  if (!force && prev && nothingNew(prev, file)) {
    remember(source);
    return finish('same times and announcements, same day: nothing to publish');
  }
  const what = prev && sameContent(prev, file) ? 'same times, new day' : 'new times or announcements';
  if (has('--check')) {
    console.log(formatFile(file));
    return finish(`--check: ${what} (not written)`);
  }
  writeFileSync(outFile, formatFile(file));
  run.changed = true;
  return finish(`wrote ${relative(ROOT, outFile)}: ${what}`);
}

main().catch((err) => {
  const reason = redact(err?.message || err, process.env.GEMINI_API_KEY || '\u0000');
  return err instanceof NoAnswer ? unanswered(reason) : fail([reason]);
});
