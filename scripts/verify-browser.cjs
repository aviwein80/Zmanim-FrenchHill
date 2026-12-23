#!/usr/bin/env node
/*
 * Headless-browser verification for the Zmanim Board.
 *
 *   npm run build && npm run verify:browser
 *
 * Starts `vite preview` if nothing is listening, then for 800x480, 1024x600 and 1280x800:
 *   1. layout: zero horizontal/vertical overflow, nothing clipped or overlapping, at several
 *      simulated moments (day, night/rollover, Erev Shabbat, Rosh Hashana, Chanukah) and in
 *      every arc placement
 *   2. the live clock is the largest element, clearly bigger than the UP NEXT time; the
 *      countdown uses the human format ("1h 22m" / "22m 59s" / "45s", never "22:59")
 *   Layout is audited in auto-12h, light-12h and dark-24h.
 *   3. tapping a zman opens the enlarged card, which auto-dismisses after ~7 s; tap dismisses early
 *   4. offline restart: browser closed, relaunched with the network disabled (including the
 *      service worker's own fetches) → zmanim, dates and the sun/moon arc all render from the
 *      SW cache with zero console errors; then an in-place reload while offline (the 03:00 path)
 *   5. the list: today's upcoming zmanim, a dated "Tomorrow" divider, tomorrow's first ones (with
 *      its candle lighting on Thursday night, none for Shabbat); rolls on live, also at midnight;
 *      hero and enlarged card say "Tomorrow" exactly when the zman is tomorrow's
 *      night zmanim: a whole Friday with Rabbeinu Tam + Chatzot HaLayla = 16 rows, no overflow;
 *      after Tzeit the hero counts down to Rabbeinu Tam, then Chatzot HaLayla (live, no reload),
 *      then tomorrow's Alot; Chatzot HaLayla after civil midnight in summer
 *   6. the five auto-theme sky phases (dawn / morning / afternoon / golden / night) + manual
 *      Light / Dark overrides; colour weather icon; UP NEXT progress bar; no CSS animations
 *   7. Settings: Location chooser + privacy note + night toggles fit; switching to New York
 *      re-renders in America/New_York with diaspora candle lighting and New York weather, and
 *      survives an offline reload; city search (and its offline note); one-time geolocation
 *      (granted → named city; denied → calm message)
 *   8. Ohel Shmuel (scripts/verify-shul.cjs, fixture JSON of 22 Dec 2026): the shul card on a
 *      weekday / Friday / Shabbat with its "Tomorrow" divider, canceled + changed minyanim, the
 *      announcements strip (English, Hebrew fallback, buttons, touch swipe, hidden when empty), the
 *      expanded card (today + tomorrow, EN / עב, fits, ~18 s), the shul photo (live,
 *      cached copy, offline), missing / broken JSON, and a new deploy reaching a running board
 *
 * Weather / geocoding APIs are answered by local mocks (deterministic; Open-Meteo rate-limits
 * shared CI IPs).
 * Requires Playwright (resolved globally or from node_modules). Screenshots → verify-output/.
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { verifyShul, verifyUpdate } = require('./verify-shul.cjs');

const ROOT = path.resolve(__dirname, '..');
const URL_BASE = process.env.VERIFY_URL || 'http://localhost:4173/Zmanim-FrenchHill/';
const OUT = path.join(ROOT, 'verify-output');
const VIEWPORTS = [
  { width: 800, height: 480 },
  { width: 1024, height: 600 },
  { width: 1280, height: 800 },
];
/**
 * The run is split into independent parts, each its own process and browser, run side by side.
 * One part alone: VERIFY_ONLY=800x480:shul npm run verify:browser
 */
const PARTS = VIEWPORTS.flatMap((v) => [`${v.width}x${v.height}:board`, `${v.width}x${v.height}:shul`]).concat('update');
const MOMENTS = [
  ['weekday-morning', '2026-12-13T08:00:00+02:00'],
  ['night-rollover', '2026-12-13T21:10:00+02:00'],
  ['after-midnight', '2026-12-14T02:10:00+02:00'],
  ['erev-shabbat', '2026-12-18T15:50:00+02:00'],
  ['rosh-hashana-from-tzeit', '2026-09-12T19:10:00+03:00'],
  ['chanukah-rosh-chodesh', '2026-12-10T10:00:00+02:00'],
  ['summer-dst', '2027-06-21T05:00:00+03:00'],
  ['rh-5788-from-tzeit-edge', '2027-10-02T18:59:30+03:00'],
  ['erev-pesach-two-holidays', '2027-04-21T10:00:00+03:00'],
  ['under-a-minute', '2026-12-13T08:21:30+02:00'],
  ['midday-12h-two-digit-hour', '2026-12-13T12:44:00+02:00'],
  ['dawn-first-of-tomorrow', '2026-12-13T05:30:00+02:00'],
  ['late-night-all-tomorrow', '2026-12-17T23:50:00+02:00'],
];
// Settings variants audited at every moment (theme does not move layout, but cheap to cover).
const VARIANTS = [
  ['auto-12h', null],
  ['light-12h', { theme: 'light', timeFormat: '12h', candleMins: 40, arc: 'corner' }],
  ['dark-24h', { theme: 'dark', timeFormat: '24h', candleMins: 40, arc: 'corner' }],
];
const SETTINGS_KEY = 'frenchhill-board:settings:v1';
const LOCATION_KEY = 'frenchhill-board:location:v1';
const NEW_YORK = { name: 'New York', lat: 40.7128, lon: -74.006, tzid: 'America/New_York', il: false, defaultCandleOffset: 18 };
const PRIVACY_NOTE = 'Checks your location once to set your city, saves it on this device, and never tracks you again.';
const COUNTDOWN_RE = /^(\d+h \d+m|\d+m \d+s|\d+s)$/;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

async function isUp(url) {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await isUp(URL_BASE)) return null;
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist/ missing — run `npm run build` first');
  }
  const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'preview', '--port', '4173', '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    if (await isUp(URL_BASE)) return child;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`preview server did not start at ${URL_BASE}`);
}

function trackConsole(page, sink) {
  page.on('console', (m) => {
    // Append the source URL: "Failed to load resource" texts do not name it, and the online
    // check below ignores only weather-API network failures (Open-Meteo rate-limits shared IPs).
    if (m.type() === 'error') sink.push(`${m.text()}${m.location().url ? ` [${m.location().url}]` : ''}`);
  });
  page.on('pageerror', (e) => sink.push(`pageerror: ${e.message}`));
}

/** In-page layout audit. Returns a list of human-readable problems (empty = OK). */
function auditLayout() {
  const problems = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const de = document.documentElement;
  if (de.scrollWidth > vw) problems.push(`horizontal overflow ${de.scrollWidth} > ${vw}`);
  if (de.scrollHeight > vh) problems.push(`vertical overflow ${de.scrollHeight} > ${vh}`);

  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const label = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').join('.') : ''}`;
  const within = (inner, outer, tol = 0.75) =>
    inner.left >= outer.left - tol && inner.right <= outer.right + tol && inner.top >= outer.top - tol && inner.bottom <= outer.bottom + tol;
  const viewport = { left: 0, top: 0, right: vw, bottom: vh };

  // Every visible element of the board stays inside the viewport.
  for (const el of document.querySelectorAll('#app *')) {
    if (!visible(el) || el.closest('svg.sprite')) continue;
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    if (!within(el.getBoundingClientRect(), viewport)) problems.push(`${label(el)} outside viewport`);
  }

  // No truncated text (ellipsis / hidden overflow) anywhere.
  for (const el of document.querySelectorAll('#app *')) {
    if (!visible(el) || el.closest('svg')) continue;
    const cs = getComputedStyle(el);
    // The strip is one line by design: a long announcement ends in "…" (full text in the expanded card).
    if (el.id === 'ann-text') continue;
    if ((cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis') && el.scrollWidth > el.clientWidth + 1) {
      problems.push(`${label(el)} text clipped (${el.scrollWidth} > ${el.clientWidth}): "${el.textContent.trim()}"`);
    }
  }

  // Text blocks stay inside their containers.
  const containers = [
    ['.hdr', '.hdr > *'],
    ['.left', '.left > *'],
    ['#hero', '#hero .hero-eyebrow, #hero .hero-name, #hero .hero-he, #hero .hero-time, #hero .hero-countdown'],
    ['#list', '#list .row, #list .day-line, #list .day-line > *'],
    ['#ann', '#ann > *, #ann-body > *'],
    ['#shul', '#shul > *, .shul-head > *, .mi, #shul-day-line, #shul-day-line > *'],
  ];
  for (const [outerSel, innerSel] of containers) {
    const outer = document.querySelector(outerSel).getBoundingClientRect();
    for (const el of document.querySelectorAll(innerSel)) {
      if (visible(el) && !within(el.getBoundingClientRect(), outer)) problems.push(`${label(el)} spills out of ${outerSel}`);
    }
  }
  // Inline text runs inside the hero must not overflow the hero horizontally.
  const hero = document.querySelector('#hero').getBoundingClientRect();
  for (const el of document.querySelectorAll('#hero span')) {
    if (visible(el) && el.getBoundingClientRect().right > hero.right + 0.75) problems.push(`${label(el)} wider than hero`);
  }

  // Rows: inside the list, not overlapping, name never collides with time.
  const rows = [...document.querySelectorAll('#list .row')].filter(visible).map((r) => ({ el: r, rect: r.getBoundingClientRect() }));
  rows.sort((a, b) => a.rect.top - b.rect.top);
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].rect.top < rows[i - 1].rect.bottom - 0.75) problems.push(`rows overlap: ${rows[i - 1].el.dataset.id} / ${rows[i].el.dataset.id}`);
  }
  // The divider: between today's last and tomorrow's first row, there exactly when tomorrow is.
  const divider = document.querySelector('#list .day-line');
  const days = rows.map((r) => r.el.dataset.day);
  if (days.join() !== days.slice().sort().join()) problems.push(`rows of today and tomorrow mixed: ${days.join()}`);
  if (visible(divider) !== days.includes('tomorrow')) problems.push('list divider does not match its rows');
  if (visible(divider)) {
    const d = divider.getBoundingClientRect();
    const at = days.indexOf('tomorrow');
    if ((at > 0 && rows[at - 1].rect.bottom > d.top + 0.75) || rows[at].rect.top < d.bottom - 0.75) problems.push('list divider overlaps a row');
    const kids = [...divider.children].map((el) => el.getBoundingClientRect());
    for (let i = 1; i < kids.length; i++) if (kids[i].left < kids[i - 1].right - 0.75) problems.push('list divider: text overlaps');
  }
  if (!rows.length || !rows[0].el.classList.contains('is-next')) problems.push('the first row is not the next zman');
  for (const { el, rect } of rows) {
    const name = el.querySelector('.row-name').getBoundingClientRect();
    const time = el.querySelector('.row-time').getBoundingClientRect();
    if (name.right > time.left - 2) problems.push(`row ${el.dataset.id}: name overlaps time`);
    for (const part of el.querySelectorAll('.row-en, .row-q, .row-time')) {
      const pr = part.getBoundingClientRect();
      if (pr.height > rect.height + 0.75) problems.push(`row ${el.dataset.id}: ${part.className} taller than row`);
    }
  }

  // Left column: clock, UP NEXT, shul card stacked in order, nothing cut off in the shul card.
  const stack = ['.now', '#hero', '#shul'].map((sel) => document.querySelector(sel).getBoundingClientRect());
  for (let i = 1; i < stack.length; i++) if (stack[i].top < stack[i - 1].bottom - 0.75) problems.push('left column: cards overlap');
  const shul = document.querySelector('#shul');
  if (shul.scrollHeight > shul.clientHeight + 1 || shul.scrollWidth > shul.clientWidth + 1) problems.push('shul card content cut off');
  const stackRows = [...document.querySelectorAll('.mi, #shul-day-line')].filter(visible).map((el) => el.getBoundingClientRect()).sort((a, b) => a.top - b.top);
  for (let i = 1; i < stackRows.length; i++) if (stackRows[i].top < stackRows[i - 1].bottom - 0.75) problems.push('shul card: rows overlap');
  for (const mi of document.querySelectorAll('.mi')) {
    if (!visible(mi)) continue;
    const mr = mi.getBoundingClientRect();
    const parts = [...mi.children].filter(visible).map((el) => ({ el, r: el.getBoundingClientRect() }));
    for (const { el, r } of parts) if (!within(r, mr)) problems.push(`shul row "${mi.textContent}": ${el.className} spills out`);
    for (let i = 1; i < parts.length; i++) if (parts[i].r.left < parts[i - 1].r.right - 0.75) problems.push(`shul row "${mi.textContent}": text overlaps`);
  }
  // Announcements strip: directly under the header, above the board, and no height at all when hidden.
  const ann = document.querySelector('#ann');
  const mainTop = document.querySelector('.main').getBoundingClientRect().top;
  const hdrBottom = document.querySelector('.hdr').getBoundingClientRect().bottom;
  if (visible(ann)) {
    const ar = ann.getBoundingClientRect();
    if (Math.abs(ar.top - hdrBottom) > 1 || Math.abs(ar.bottom - mainTop) > 1) problems.push('strip not between header and board');
  } else if (Math.abs(mainTop - hdrBottom) > 1) problems.push('hidden strip still takes height');

  // Corner arc must not cover the countdown.
  const arc = document.querySelector('#arc');
  if (document.documentElement.dataset.arc === 'corner' && visible(arc)) {
    const a = arc.getBoundingClientRect();
    const c = document.querySelector('.hero-countdown').getBoundingClientRect();
    if (a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top) problems.push('corner arc overlaps countdown');
  }
  return problems;
}

/** The shul card has left its "Loading…" state. */
const shulSettled = () => !/Loading/.test(document.querySelector('#shul-msg-title').textContent) || document.querySelector('#shul').dataset.state === 'ok';

/** Largest computed font size among visible text, and which element has it. */
function fontRanking() {
  const out = [];
  for (const el of document.querySelectorAll('#app *')) {
    if (el.closest('svg')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    out.push({ id: el.id || el.closest('[id]')?.id || el.className, cls: el.className, size: parseFloat(cs.fontSize), h: r.height });
  }
  out.sort((a, b) => b.size - a.size);
  return out.slice(0, 4);
}

async function launch(userDataDir, viewport, extra = {}) {
  return chromium.launchPersistentContext(userDataDir, {
    viewport,
    deviceScaleFactor: 1,
    serviceWorkers: 'allow',
    ...extra,
  });
}

/** Local stand-ins for the free APIs; every request is logged so tests can assert on it. */
async function mockNetwork(ctx, log) {
  const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  await ctx.route('https://api.open-meteo.com/**', (route) => {
    const u = new URL(route.request().url());
    log.push(u.href);
    if (u.searchParams.get('timezone') === 'auto') return json(route, { timezone: 'America/New_York', current: { is_day: 1 } });
    return json(route, { current: { temperature_2m: 17.6, weather_code: 2, is_day: 1 } });
  });
  await ctx.route('https://geocoding-api.open-meteo.com/**', (route) => {
    log.push(route.request().url());
    json(route, {
      results: [
        { name: 'Lakewood', latitude: 40.0821, longitude: -74.2097, timezone: 'America/New_York', admin1: 'New Jersey', country: 'United States' },
        { name: 'Lakewood', latitude: 39.7047, longitude: -105.0814, timezone: 'America/Denver', admin1: 'Colorado', country: 'United States' },
        { name: 'Lakewood', latitude: 41.4819, longitude: -81.7982, timezone: 'America/New_York', admin1: 'Ohio', country: 'United States' },
      ],
    });
  });
  await ctx.route('https://api.bigdatacloud.net/**', (route) => {
    log.push(route.request().url());
    json(route, { city: 'Monsey', locality: 'Monsey', principalSubdivision: 'New York', countryName: 'United States' });
  });
}

/** Board readout used by several checks. */
function readBoard() {
  const rows = [...document.querySelectorAll('#list .row:not([hidden])')];
  const line = document.querySelector('#list .day-line');
  return {
    today: rows.filter((r) => r.dataset.day === 'today').map((r) => r.dataset.id),
    then: rows.filter((r) => r.dataset.day === 'tomorrow').map((r) => r.dataset.id),
    divider: line.hidden ? '' : [...line.children].map((el) => el.textContent).join(' | '),
    rows: rows.length,
    ids: rows.map((r) => r.dataset.id),
    hero: document.querySelector('#hero-name').textContent,
    heroTime: document.querySelector('#hero-time .t-main').textContent + document.querySelector('#hero-time .t-suf').textContent,
    tomorrow: !document.querySelector('#hero-tomorrow').hidden,
    clock: document.querySelector('#clock .t-main').textContent + document.querySelector('#clock .t-suf').textContent,
    city: document.querySelector('#city').textContent,
    theme: document.documentElement.dataset.theme,
    sky: document.documentElement.dataset.sky || null,
    wxIcon: document.querySelector('#wx-use').getAttribute('href'),
    wxTemp: document.querySelector('#wx-temp').textContent,
    bar: document.querySelector('#hero-bar').style.transform,
    candles: (document.querySelector('.row[data-id="candles"]:not([hidden]) .row-q') || {}).textContent || '',
  };
}

/** No element may run a CSS animation or transition (24/7 board, 2 GB RAM). */
function animatedElements() {
  const bad = [];
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    const anim = cs.animationName && cs.animationName !== 'none';
    const trans = cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0);
    if (anim || trans) bad.push(el.id || el.className || el.tagName);
  }
  return bad;
}

async function verifyViewport(viewport) {
  const tag = `${viewport.width}x${viewport.height}`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `zmanim-${tag}-`));
  const onlineErrors = [];

  // ---------------------------------------------------------------- online session
  let ctx = await launch(userDataDir, viewport);
  const netLog = [];
  await mockNetwork(ctx, netLog);
  let page = ctx.pages()[0] || (await ctx.newPage());
  trackConsole(page, onlineErrors);
  await page.goto(URL_BASE, { waitUntil: 'load' });
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13);
  // Make sure the precache has finished and the page is controlled before going offline later.
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
    await page.reload({ waitUntil: 'load' });
  }
  const first = await page.evaluate(() => ({ city: document.querySelector('#city').textContent, loc: document.querySelector('#loc-preset').value, title: document.title }));
  check(`${tag} first run: French Hill is the default city`, first.city === 'French Hill' && first.loc === '0' && first.title.includes('French Hill'), JSON.stringify(first));
  check(`${tag} service worker controls the page`, await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  await page.screenshot({ path: path.join(OUT, `${tag}-live.png`) });

  // Layout at simulated moments, in each settings variant and arc placement.
  for (const [variant, stored] of VARIANTS) {
    await page.evaluate(([k, v]) => (v ? localStorage.setItem(k, v) : localStorage.removeItem(k)), [SETTINGS_KEY, stored && JSON.stringify(stored)]);
    for (const [name, at] of MOMENTS) {
      await page.goto(`${URL_BASE}?at=${encodeURIComponent(at)}`, { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('#hero-time .t-main').textContent.length > 0);
      await page.waitForFunction(shulSettled);
      const placements = variant === 'auto-12h' ? ['corner', 'background', 'off'] : ['corner'];
      for (const placement of placements) {
        await page.evaluate((p) => (document.documentElement.dataset.arc = p), placement);
        const problems = await page.evaluate(auditLayout);
        check(`${tag} ${variant} ${name} [arc=${placement}] no overflow/clipping`, problems.length === 0, problems.slice(0, 4).join('; '));
      }
      await page.evaluate(() => (document.documentElement.dataset.arc = 'corner'));
      await page.screenshot({ path: path.join(OUT, `${tag}-${variant}-${name}.png`) });

      const ranking = await page.evaluate(fontRanking);
      const [top, second] = ranking;
      check(
        `${tag} ${variant} ${name} live clock is the largest element, UP NEXT time next`,
        top && top.id === 'clock' && second && second.id === 'hero-time' && top.size >= 1.4 * second.size,
        ranking.map((r) => `${r.id}:${r.size.toFixed(0)}px`).join(', '),
      );
      const cd = await page.textContent('#hero-cd');
      check(`${tag} ${variant} ${name} countdown is human-readable`, COUNTDOWN_RE.test(cd), `"IN ${cd}"`);
    }
  }
  await page.evaluate((k) => localStorage.removeItem(k), SETTINGS_KEY);

  const goAt = async (at) => {
    await page.goto(`${URL_BASE}?at=${encodeURIComponent(at)}`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#hero-time .t-main').textContent.length > 0);
    await page.waitForFunction(shulSettled);
    return page.evaluate(readBoard);
  };

  // ---------------------------------------------------------------- night zmanim (defaults ON)
  let b = await goAt('2026-12-18T04:00:00+02:00');
  let problems = await page.evaluate(auditLayout);
  check(
    `${tag} a whole Friday with Rabbeinu Tam + Chatzot HaLayla: 16 rows, zero overflow/clipping`,
    b.rows === 16 && b.divider === '' && b.ids.slice(-2).join() === 'tzeitRT,chatzotLayla' && problems.length === 0,
    `${b.rows} rows; ${problems.slice(0, 3).join('; ')}`,
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-erev-shabbat-16-rows.png`) });

  b = await goAt('2026-12-13T17:30:00+02:00');
  check(`${tag} after Tzeit the hero counts down to Rabbeinu Tam`, b.hero === 'Rabbeinu Tam' && !b.tomorrow, `${b.hero} ${b.heroTime}`);
  b = await goAt('2026-12-13T18:00:00+02:00');
  check(`${tag} after Rabbeinu Tam the hero counts down to Chatzot HaLayla`, b.hero === 'Chatzot HaLayla' && !b.tomorrow, `${b.hero} ${b.heroTime}`);
  await page.screenshot({ path: path.join(OUT, `${tag}-night-chatzot-halayla.png`) });
  b = await goAt('2026-12-13T23:40:00+02:00');
  check(`${tag} after Chatzot HaLayla the board rolls to tomorrow's Alot`, b.hero === 'Alot HaShachar' && b.tomorrow, `${b.hero} ${b.heroTime} tomorrow=${b.tomorrow}`);
  b = await goAt('2027-06-22T00:20:00+03:00');
  check(`${tag} summer: still counting down to Chatzot HaLayla after civil midnight`, b.hero === 'Chatzot HaLayla' && /^12:4\d/.test(b.heroTime), `${b.hero} ${b.heroTime}`);
  // Live, without a reload: Rabbeinu Tam passes (17:49) and the hero moves on by itself.
  b = await goAt('2026-12-13T17:48:55+02:00');
  const liveBefore = b.hero;
  await page.waitForFunction(() => document.querySelector('#hero-name').textContent === 'Chatzot HaLayla', null, { timeout: 9000 }).catch(() => {});
  b = await page.evaluate(readBoard);
  check(`${tag} live tick: Rabbeinu Tam → Chatzot HaLayla with no reload, and the list moves up`, liveBefore === 'Rabbeinu Tam' && b.hero === 'Chatzot HaLayla' && b.today.join() === 'chatzotLayla' && b.then.length === 14, `${liveBefore} → ${b.hero}; ${b.today.join()} + ${b.then.length}`);

  // ---------------------------------------------------------------- the list rolls into tomorrow
  const modal = () => page.evaluate(() => ({ day: document.querySelector('#ov-day').textContent, date: document.querySelector('#ov-date').textContent, name: document.querySelector('#ov-name').textContent, badge: getComputedStyle(document.querySelector('#ov-day')).backgroundColor !== 'rgba(0, 0, 0, 0)' }));
  const tapRow = async (day) => {
    const row = page.locator(`#list .row[data-day="${day}"]:not([hidden])`).first();
    const name = await row.locator('.row-en').textContent();
    await row.click();
    const m = await modal();
    await page.mouse.click(5, 5);
    return { ...m, right: m.name === name };
  };
  b = await goAt('2026-12-23T14:20:00+02:00');
  check(
    `${tag} afternoon list: today's upcoming zmanim, "Tomorrow" with both dates, tomorrow's first ones; nothing passed`,
    b.today.join() === 'minchaKetana,plag,shkiah,tzeit,tzeitRT,chatzotLayla' && b.then.join() === 'alot,misheyakir,netz,shmaMGA,shmaGRA,tfillaMGA,tfillaGRA,chatzot,minchaGedola' && b.divider === 'Tomorrow | Thu, 24 Dec | י״ד טבת' && !b.tomorrow,
    JSON.stringify([b.today, b.divider, b.then]),
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-list-afternoon.png`) });
  const [mToday, mTomorrow] = [await tapRow('today'), await tapRow('tomorrow')];
  check(
    `${tag} enlarged card: "Today" for today's zman, a "Tomorrow" badge with the date for tomorrow's`,
    mToday.right && mToday.day === 'Today' && mToday.date === '' && !mToday.badge && mTomorrow.right && mTomorrow.day === 'Tomorrow' && mTomorrow.date === 'Thu, 24 Dec' && mTomorrow.badge,
    JSON.stringify([mToday, mTomorrow]),
  );
  b = await goAt('2026-12-24T19:00:00+02:00');
  check(`${tag} Thursday evening: tomorrow is Friday, with candle lighting`, b.divider.startsWith('Tomorrow | Fri, 25 Dec') && b.then.includes('candles') && b.candles === '40 min', JSON.stringify([b.divider, b.then]));
  b = await goAt('2026-12-25T15:00:00+02:00');
  check(`${tag} Friday afternoon: today's candle lighting, then Shabbat without one`, b.today.includes('candles') && b.divider.startsWith('Tomorrow | Shabbat, 26 Dec') && !b.then.includes('candles'), JSON.stringify([b.today, b.divider, b.then]));
  b = await goAt('2026-12-26T19:00:00+02:00');
  check(`${tag} Motzei Shabbat: tomorrow is Sunday`, b.today.join() === 'chatzotLayla' && b.divider.startsWith('Tomorrow | Sun, 27 Dec') && b.then.length === 14, JSON.stringify([b.today, b.divider]));
  // Live over midnight: "Tomorrow" becomes today on the list, the hero and the enlarged card.
  b = await goAt('2026-12-23T23:59:56+02:00');
  await page.click('#hero');
  const mNight = await modal();
  await page.mouse.click(5, 5);
  const midnight = await page.waitForFunction(() => document.querySelector('#list .day-line').hidden, null, { timeout: 8000 }).then(() => page.evaluate(readBoard)).catch(() => b);
  check(
    `${tag} at midnight tomorrow's list becomes today's (live); before it the hero and its card say "Tomorrow"`,
    b.today.length === 0 && b.then.length === 15 && b.tomorrow && mNight.day === 'Tomorrow' && mNight.date === 'Thu, 24 Dec' && midnight.today.length === 15 && midnight.then.length === 0 && !midnight.tomorrow && midnight.hero === b.hero,
    JSON.stringify([b.divider, mNight, midnight.today.length, midnight.tomorrow]),
  );

  // UP NEXT progress bar: transform-only, between 0 and 1, and it moves.
  b = await goAt('2026-12-13T10:00:00+02:00');
  const scale = (t) => Number((t.match(/scaleX\(([\d.]+)\)/) || [])[1]);
  const s0 = scale(b.bar);
  check(`${tag} UP NEXT progress bar shows prev → next zman progress`, s0 > 0.05 && s0 < 0.95, `${b.bar} (${b.hero})`);

  // ---------------------------------------------------------------- sky phases + weather icon
  const phases = [
    ['dawn', '2026-12-13T05:40:00+02:00', 'light'],
    ['morning', '2026-12-13T08:00:00+02:00', 'light'],
    ['afternoon', '2026-12-13T13:00:00+02:00', 'light'],
    ['golden', '2026-12-13T16:00:00+02:00', 'light'],
    ['night', '2026-12-13T20:00:00+02:00', 'dark'],
  ];
  for (const [phase, at, theme] of phases) {
    b = await goAt(at);
    problems = await page.evaluate(auditLayout);
    check(`${tag} sky phase ${phase} at ${at.slice(11, 16)}`, b.sky === phase && b.theme === theme && problems.length === 0, `sky=${b.sky} theme=${b.theme} ${problems.slice(0, 2).join('; ')}`);
    await page.screenshot({ path: path.join(OUT, `${tag}-sky-${phase}.png`) });
  }
  for (const theme of ['light', 'dark']) {
    await page.evaluate(([k, t]) => localStorage.setItem(k, JSON.stringify({ theme: t })), [SETTINGS_KEY, theme]);
    b = await goAt('2026-12-13T16:00:00+02:00');
    check(`${tag} manual ${theme} theme overrides the sky tint`, b.theme === theme && b.sky === null, `theme=${b.theme} sky=${b.sky}`);
  }
  await page.evaluate((k) => localStorage.removeItem(k), SETTINGS_KEY);
  b = await goAt('2026-12-13T13:00:00+02:00');
  await page.waitForFunction(() => document.querySelector('#wx-temp').textContent !== '—', null, { timeout: 5000 }).catch(() => {});
  b = await page.evaluate(readBoard);
  check(`${tag} colour weather icon from the WMO code`, b.wxIcon === '#wx-partly' && b.wxTemp === '18°', `${b.wxIcon} ${b.wxTemp}`);
  const animated = await page.evaluate(animatedElements);
  check(`${tag} zero CSS animations / transitions`, animated.length === 0, animated.slice(0, 5).join(', '));
  await page.screenshot({ path: path.join(OUT, `${tag}-daytime.png`) });

  // Settings sheet fits; 24h toggle updates times.
  await page.goto(`${URL_BASE}?at=${encodeURIComponent('2026-12-13T13:00:00+02:00')}`, { waitUntil: 'load' });
  await page.click('#settings-btn');
  const sheet = await page.evaluate(() => {
    const el = document.querySelector('.sheet');
    const r = el.getBoundingClientRect();
    return { fits: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, scrolls: el.scrollHeight > el.clientHeight + 1 };
  });
  check(`${tag} settings sheet fits on screen without scrolling`, sheet.fits && !sheet.scrolls, JSON.stringify(sheet));
  const sheetParts = await page.evaluate((note) => {
    const vis = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom <= innerHeight;
    };
    const geo = document.querySelector('#loc-geo').getBoundingClientRect();
    const priv = document.querySelector('#loc-privacy');
    const pr = priv.getBoundingClientRect();
    return {
      location: vis('#loc-preset') && vis('#loc-geo') && vis('#loc-q') && document.querySelector('#loc-name').textContent === 'French Hill',
      privacy: priv.textContent === note && pr.top >= geo.bottom - 1 && pr.top - geo.bottom < 20,
      toggles: vis('[data-setting="rabbeinuTam"] [data-value="on"][aria-pressed="true"]') && vis('[data-setting="chatzotLayla"] [data-value="on"][aria-pressed="true"]'),
      presets: document.querySelectorAll('#loc-preset option[value]:not([value=""])').length,
    };
  }, PRIVACY_NOTE);
  check(`${tag} settings: location chooser with ${sheetParts.presets} built-in cities`, sheetParts.location && sheetParts.presets === 27);
  check(`${tag} settings: privacy note right below "Use my current location"`, sheetParts.privacy);
  check(`${tag} settings: Rabbeinu Tam + Chatzot HaLayla toggles (ON by default)`, sheetParts.toggles);
  await page.screenshot({ path: path.join(OUT, `${tag}-settings.png`) });
  await page.click('[data-setting="rabbeinuTam"] [data-value="off"]');
  let rowsNow = await page.evaluate(() => [...document.querySelectorAll('#list .row:not([hidden])')].map((r) => r.dataset.id));
  const rtOff = !rowsNow.includes('tzeitRT') && rowsNow.includes('chatzotLayla');
  await page.click('[data-setting="chatzotLayla"] [data-value="off"]');
  rowsNow = await page.evaluate(() => [...document.querySelectorAll('#list .row:not([hidden])')].map((r) => r.dataset.id));
  const bothOff = !rowsNow.includes('tzeitRT') && !rowsNow.includes('chatzotLayla');
  await page.click('[data-setting="rabbeinuTam"] [data-value="on"]');
  await page.click('[data-setting="chatzotLayla"] [data-value="on"]');
  check(`${tag} night zmanim toggle independently`, rtOff && bothOff);
  await page.click('[data-setting="timeFormat"] [data-value="24h"]');
  const t24 = await page.textContent('.row[data-id="tzeit"] .t-main');
  await page.click('[data-setting="timeFormat"] [data-value="12h"]');
  const t12 = await page.textContent('.row[data-id="tzeit"] .t-main');
  check(`${tag} 12h/24h setting re-renders times`, /^1\d:\d\d$/.test(t24) && /^\d:\d\d$/.test(t12), `${t24} / ${t12}`);
  await page.click('#settings-done');

  // ---------------------------------------------------------------- location: New York
  await page.click('#settings-btn');
  const nyIndex = await page.evaluate(() => [...document.querySelectorAll('#loc-preset option')].find((o) => o.textContent.startsWith('New York')).value);
  netLog.length = 0;
  await page.selectOption('#loc-preset', nyIndex);
  await page.click('#settings-done');
  await page.waitForFunction(() => document.querySelector('#city').textContent === 'New York');
  await page.waitForFunction(() => document.querySelector('#wx-temp').textContent !== '—', null, { timeout: 5000 }).catch(() => {});
  b = await page.evaluate(readBoard);
  const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), LOCATION_KEY);
  // The simulated clock is 13:0x Jerusalem → 06:0x New York (same instant).
  const nyClock = await page.textContent('#clock .t-main');
  check(`${tag} New York: clock in America/New_York (06:0x AM for 13:0x Jerusalem)`, /^6:0\d$/.test(nyClock) && b.clock.endsWith('AM'), b.clock);
  check(`${tag} New York: diaspora candle offset (18 min) + saved location`, stored && stored.name === 'New York' && stored.tzid === 'America/New_York' && stored.il === false && stored.defaultCandleOffset === 18 && (await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).candleMins, SETTINGS_KEY)) === 18, JSON.stringify(stored));
  check(`${tag} New York: weather fetched for New York, not French Hill`, netLog.some((u) => u.includes('latitude=40.7128')) && !netLog.some((u) => u.includes('latitude=31.8050')), netLog.join(' | '));
  b = await goAt('2026-12-18T04:00:00-05:00');
  check(`${tag} New York Erev Shabbat: 16 rows, candles 18 min`, b.rows === 16 && b.candles === '18 min', `${b.rows} rows, candles "${b.candles}"`);
  problems = await page.evaluate(auditLayout);
  check(`${tag} New York layout: no overflow/clipping`, problems.length === 0, problems.slice(0, 3).join('; '));
  await page.screenshot({ path: path.join(OUT, `${tag}-new-york.png`) });
  // Offline reload keeps New York (location + zmanim fully offline).
  await ctx.setOffline(true);
  const nyOfflineErrors = [];
  trackConsole(page, nyOfflineErrors);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13, null, { timeout: 5000 }).catch(() => {});
  b = await page.evaluate(readBoard);
  check(`${tag} New York survives an offline reload`, b.city === 'New York' && b.rows === 16 && b.candles === '18 min' && nyOfflineErrors.length === 0, `${b.city} ${b.rows} rows ${nyOfflineErrors.join(' | ')}`);
  // Offline search → calm note, no request.
  await page.click('#settings-btn');
  await page.fill('#loc-q', 'Lakewood');
  await page.press('#loc-q', 'Enter');
  const offMsg = await page.textContent('#loc-msg');
  check(`${tag} offline search shows the calm note`, offMsg === 'Search needs internet — pick from the built-in list.', offMsg);
  await ctx.setOffline(false);
  // Online search → results → tap saves the city.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.press('#loc-q', 'Enter');
  await page.waitForSelector('.loc-result:not([hidden])', { timeout: 3000 }).catch(() => {});
  const results = await page.evaluate(() => [...document.querySelectorAll('.loc-result:not([hidden])')].map((r) => r.textContent));
  await page.screenshot({ path: path.join(OUT, `${tag}-settings-search.png`) });
  const sheetAfter = await page.evaluate(() => {
    const el = document.querySelector('.sheet');
    const r = el.getBoundingClientRect();
    return r.bottom <= innerHeight && el.scrollHeight <= el.clientHeight + 1;
  });
  check(`${tag} city search lists results (City, Region/Country) and still fits`, results.length === 3 && results[0].includes('New Jersey, United States') && sheetAfter, results.join(' / '));
  if (results.length) await page.click('.loc-result[data-i="0"]');
  b = await page.evaluate(readBoard);
  const storedLw = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), LOCATION_KEY);
  check(`${tag} tapping a result saves it for offline use`, b.city === 'Lakewood' && storedLw && storedLw.name === 'Lakewood' && storedLw.il === false, JSON.stringify(storedLw));
  await page.click('#settings-done');
  // One-time geolocation: granted → named via reverse lookup.
  await ctx.grantPermissions(['geolocation'], { origin: new URL(URL_BASE).origin });
  await ctx.setGeolocation({ latitude: 41.1112, longitude: -74.0685 });
  await page.evaluate(() => {
    window.__geoCalls = { get: 0, watch: 0 };
    const g = navigator.geolocation;
    const get = g.getCurrentPosition.bind(g);
    const watch = g.watchPosition.bind(g);
    g.getCurrentPosition = (...a) => { window.__geoCalls.get++; return get(...a); };
    g.watchPosition = (...a) => { window.__geoCalls.watch++; return watch(...a); };
  });
  await page.click('#settings-btn');
  await page.click('#loc-geo');
  await page.waitForFunction(() => document.querySelector('#loc-name').textContent === 'Monsey', null, { timeout: 8000 }).catch(() => {});
  const geo = await page.evaluate((k) => ({ calls: window.__geoCalls, loc: JSON.parse(localStorage.getItem(k) || 'null'), msg: document.querySelector('#loc-msg').textContent }), LOCATION_KEY);
  check(`${tag} "Use my current location": one getCurrentPosition, no watch, named city saved`, geo.calls.get === 1 && geo.calls.watch === 0 && geo.loc && geo.loc.name === 'Monsey' && geo.loc.tzid === 'America/New_York', JSON.stringify(geo));
  await ctx.clearPermissions();
  await page.click('#settings-done');
  // Back to the default for the rest of the run.
  await page.evaluate((k) => localStorage.removeItem(k), LOCATION_KEY);
  await page.evaluate((k) => localStorage.removeItem(k), SETTINGS_KEY);

  // ---------------------------------------------------------------- tap-to-enlarge overlay
  await page.goto(URL_BASE, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13);
  const target = ':nth-match(#list .row:not([hidden]), 3)';
  const rowName = (await page.textContent(`${target} .row-en`)).trim();
  const rowTime = (await page.textContent(`${target} .t-main`)).trim();
  const t0 = Date.now();
  await page.click(target);
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 1000 });
  const ov = await page.evaluate(() => ({
    name: document.querySelector('#ov-name').textContent,
    time: document.querySelector('#ov-time .t-main').textContent,
    rel: document.querySelector('#ov-rel').textContent,
    card: document.querySelector('.card').getBoundingClientRect().toJSON(),
    timeSize: parseFloat(getComputedStyle(document.querySelector('#ov-time')).fontSize),
    vw: innerWidth,
    vh: innerHeight,
  }));
  check(`${tag} tapping a zman opens the enlarged card`, ov.name === rowName && ov.time === rowTime && ov.rel.length > 0, `${ov.name} ${ov.time} (${ov.rel})`);
  check(`${tag} enlarged card countdown is human-readable`, COUNTDOWN_RE.test(ov.rel.replace(/ ago$/, '')), ov.rel);
  check(
    `${tag} enlarged card fits on screen`,
    ov.card.left >= 0 && ov.card.top >= 0 && ov.card.right <= ov.vw && ov.card.bottom <= ov.vh,
    JSON.stringify(ov.card),
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-overlay.png`) });
  await page.waitForTimeout(Math.max(0, 6000 - (Date.now() - t0)));
  check(`${tag} card still open at 6 s`, await page.isVisible('#overlay'));
  await page.waitForSelector('#overlay', { state: 'hidden', timeout: 2500 });
  const elapsed = (Date.now() - t0) / 1000;
  check(`${tag} card auto-dismisses after ~7 s`, elapsed >= 6.9 && elapsed <= 8.5, `${elapsed.toFixed(2)} s`);

  await page.click('#hero');
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 1000 });
  const heroOk = (await page.textContent('#ov-name')) === (await page.textContent('#hero-name'));
  await page.mouse.click(10, 10);
  await page.waitForSelector('#overlay', { state: 'hidden', timeout: 1000 });
  check(`${tag} hero tap opens the next zman; tapping anywhere dismisses early`, heroOk);

  // Geolocation denied → calm one-line message (separate context, permission not granted).
  {
    const denyCtx = await chromium.launch().then((br) => br.newContext({ viewport, permissions: [] }).then((c) => ({ br, c })));
    await mockNetwork(denyCtx.c, []);
    const dp = await denyCtx.c.newPage();
    await dp.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (ok, fail) => setTimeout(() => fail({ code: 1, message: 'denied' }), 50);
    });
    await dp.goto(URL_BASE, { waitUntil: 'load' });
    await dp.click('#settings-btn');
    await dp.click('#loc-geo');
    await dp.waitForFunction(() => document.querySelector('#loc-msg').textContent.length > 0, null, { timeout: 4000 }).catch(() => {});
    const denied = await dp.evaluate(() => ({ msg: document.querySelector('#loc-msg').textContent, city: document.querySelector('#loc-name').textContent, btn: document.querySelector('#loc-geo').disabled }));
    check(`${tag} geolocation denied → calm one-line message, location unchanged`, denied.msg === 'Location permission was declined — pick a city instead.' && denied.city === 'French Hill' && !denied.btn, JSON.stringify(denied));
    await denyCtx.br.close();
  }

  check(
    `${tag} online session console clean`,
    onlineErrors.filter((e) => !/open-meteo/i.test(e)).length === 0,
    onlineErrors.join(' | '),
  );

  // Network drops while the board is running, then it reloads in place (the 03:00 safety net).
  // This path — not a cold restart — is where a cache miss (e.g. `Vary: Origin`) blanks the page.
  const dropErrors = [];
  trackConsole(page, dropErrors);
  await ctx.setOffline(true);
  await page.evaluate(() => location.reload());
  let dropOk = true;
  try {
    await page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13, null, { timeout: 5000 });
  } catch {
    dropOk = false;
  }
  const drop = await page.evaluate(() => ({
    rows: document.querySelectorAll('#list .row:not([hidden])').length,
    clock: document.querySelector('#clock .t-main')?.textContent || '',
  }));
  check(
    `${tag} network drop + in-place reload keeps the board`,
    dropOk && drop.rows >= 13 && drop.clock && dropErrors.length === 0,
    `${drop.rows} rows, clock "${drop.clock}"${dropErrors.length ? ' | ' + dropErrors.join(' | ') : ''}`,
  );
  await ctx.setOffline(false);
  await ctx.close();

  // ---------------------------------------------------------------- offline restart
  const offlineErrors = [];
  ctx = await launch(userDataDir, viewport, { offline: true });
  // Launch-time `offline` does not cover fetches made *by the service worker*; this does, so a
  // cache miss can no longer be silently served from the live server.
  await ctx.setOffline(true);
  page = ctx.pages()[0] || (await ctx.newPage());
  trackConsole(page, offlineErrors);
  const leaked = [];
  page.on('response', (r) => {
    if (r.url().startsWith(URL_BASE) && !r.fromServiceWorker()) leaked.push(r.url().slice(URL_BASE.length) || '/');
  });
  const readOffline = () => page.evaluate(() => {
    const rows = [...document.querySelectorAll('#list .row:not([hidden])')];
    const arc = document.querySelector('#arc');
    const body = document.querySelector('#arc-body').getAttribute('transform') || '';
    const m = body.match(/translate\(([-\d.]+) ([-\d.]+)\)/);
    const progress = Number(arc.dataset.progress);
    const night = arc.classList.contains('is-night');
    const shown = getComputedStyle(document.querySelector(night ? '.moon-g' : '.sun-g')).display !== 'none';
    return {
      online: navigator.onLine,
      rows: rows.length,
      filled: rows.filter((r) => /\d:\d\d/.test(r.querySelector('.t-main').textContent)).length,
      heb: document.querySelector('#heb-he').textContent,
      hebEn: document.querySelector('#heb-en').textContent,
      greg: document.querySelector('#greg-date').textContent,
      parsha: document.querySelector('#parsha-en').textContent,
      shul: document.querySelector('#shul').dataset.state === 'ok' && document.querySelectorAll('.mi:not([hidden])').length,
      hero: document.querySelector('#hero-time .t-main').textContent,
      arcOk: Boolean(m) && progress >= 0 && progress <= 1 && shown,
      arc: `${body} p=${progress} ${night ? 'moon' : 'sun'}`,
    };
  });
  const waitRows = () =>
    page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13, null, { timeout: 5000 });
  await page.goto(URL_BASE, { waitUntil: 'load' });
  await waitRows();
  await page.waitForTimeout(1500); // let timers / weather / wake-lock code run while offline
  const off = await readOffline();
  check(`${tag} offline restart: network really disabled`, off.online === false);
  check(`${tag} offline restart: every app file served by the SW cache`, leaked.length === 0, leaked.join(', '));
  check(`${tag} offline restart: all zmanim render`, off.rows >= 13 && off.filled === off.rows, `${off.filled}/${off.rows}`);
  check(`${tag} offline restart: dates + parsha render`, off.heb && off.hebEn && off.greg && off.parsha && off.hero, `${off.heb} | ${off.hebEn} | ${off.greg} | ${off.parsha}`);
  check(`${tag} offline restart: shul times come from the SW cache`, off.shul >= 3, `${off.shul} minyanim on the card`);
  check(`${tag} offline restart: sun/moon arc renders`, off.arcOk, off.arc);
  const offProblems = await page.evaluate(auditLayout);
  check(`${tag} offline restart: no overflow/clipping`, offProblems.length === 0, offProblems.join('; '));
  await page.screenshot({ path: path.join(OUT, `${tag}-offline.png`) });
  check(`${tag} offline restart: zero console errors`, offlineErrors.length === 0, offlineErrors.join(' | '));

  // In-place reload while still offline — what the 03:00 memory-hygiene reload does.
  await page.reload({ waitUntil: 'load' });
  let reloadOk = true;
  try {
    await waitRows();
  } catch {
    reloadOk = false;
  }
  const off2 = await readOffline();
  check(
    `${tag} offline in-place reload renders the full board`,
    reloadOk && off2.filled === off2.rows && off2.rows >= 13 && off2.heb && off2.greg && off2.arcOk && off2.shul >= 3,
    `${off2.filled}/${off2.rows} | ${off2.heb} | ${off2.greg}`,
  );
  check(`${tag} offline reload: still zero console errors, nothing from the network`, offlineErrors.length === 0 && leaked.length === 0, [...offlineErrors, ...leaked].join(' | '));
  await ctx.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

async function runPart(part) {
  if (part === 'update') return verifyUpdate({ ROOT, check, mockNetwork });
  const [size, what] = part.split(':');
  const viewport = VIEWPORTS.find((v) => `${v.width}x${v.height}` === size);
  if (!viewport) throw new Error(`unknown part "${part}" (one of: ${PARTS.join(', ')})`);
  if (what === 'shul') {
    return verifyShul({ viewport, tag: size, URL_BASE, OUT, ROOT, check, mockNetwork, trackConsole, auditLayout, animatedElements });
  }
  return verifyViewport(viewport);
}

/** Runs one part in a child process; its output is printed in one piece when it is done. */
function spawnPart(part) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(process.execPath, [__filename], { env: { ...process.env, VERIFY_ONLY: part } });
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => {
      process.stdout.write(`\n=== ${part}\n${out}`);
      const m = /(\d+)\/(\d+) checks passed/.exec(out);
      resolve({ part, ok: code === 0, passed: m ? Number(m[1]) : 0, total: m ? Number(m[2]) : 0 });
    });
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await ensureServer();
  let ok = true;
  try {
    if (process.env.VERIFY_ONLY) {
      await runPart(process.env.VERIFY_ONLY);
      const failed = results.filter((r) => !r.ok);
      ok = failed.length === 0;
      console.log(`${results.length - failed.length}/${results.length} checks passed.`);
    } else {
      // At most as many at once as there are processor cores: the timing checks need the room.
      const queue = PARTS.slice();
      const done = [];
      const worker = async () => {
        for (let part = queue.shift(); part; part = queue.shift()) done.push(await spawnPart(part));
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(os.cpus().length, PARTS.length)) }, worker));
      const sum = (k) => done.reduce((n, d) => n + d[k], 0);
      ok = done.every((d) => d.ok);
      console.log(`\n${sum('passed')}/${sum('total')} checks passed. Screenshots: ${path.relative(ROOT, OUT)}/`);
      for (const d of done.filter((x) => !x.ok)) console.log(`FAILED PART: ${d.part}`);
    }
  } finally {
    if (server) server.kill();
  }
  process.exit(ok ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
