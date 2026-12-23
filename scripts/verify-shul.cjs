/*
 * Ohel Shmuel part of `npm run verify:browser` (called by verify-browser.cjs).
 *
 * Everything runs on fixture JSON built from tests/fixtures/ohel-shmuel/ (the picture of
 * 22 Dec 2026), so it keeps working after the published times move on.
 */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const BASE_PATH = '/Zmanim-FrenchHill/';
const NOON = '2026-12-22T12:00:00+02:00'; // the picture's own day (Tuesday)

async function fixtures(ROOT) {
  const dir = path.join(ROOT, 'tests', 'fixtures', 'ohel-shmuel');
  const lib = await import(require('node:url').pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'ohel-shmuel.mjs')).href);
  const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const normal = read('2026-12-22.expected.json');
  const changes = lib.buildFile(read('changes.extraction.json'), { source: normal.source, now: new Date('2026-12-22T12:00:00Z'), extractedBy: 'fixture' });
  // Written on Tuesday at 20:33 about Wednesday morning.
  const evening = lib.buildFile(read('evening.extraction.json'), { source: { ...normal.source, lastModified: '2026-12-22T18:33:28Z' }, now: new Date('2026-12-22T18:40:00Z'), extractedBy: 'fixture' });
  const quiet = { ...normal, announcements: [] };
  // The most the updater accepts: every slot of the expanded card in use, 20 long announcements.
  const w = normal.weekday;
  const pad = (n) => String(n).padStart(2, '0');
  const full = {
    ...normal,
    weekday: [
      ...Array.from({ length: 16 }, (_, i) => ({ ...w[i % 11], id: `s${i}`, days: 'daily', time: `${pad(6 + Math.floor(i / 5))}:${pad((i % 5) * 12)}` })),
      ...w.slice(11, 14),
      ...Array.from({ length: 12 }, (_, i) => ({ ...w[14], id: `m${i}`, time: `${pad(17 + Math.floor(i / 2))}:${(i % 2) * 3}5` })),
    ],
    announcements: Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, kind: i ? 'notice' : 'alert', effectiveDate: '2026-12-22', he: 'הודעה ארוכה במיוחד לציבור המתפללים '.repeat(6).trim(), ...(i % 5 ? { en: 'An especially long announcement for everybody who davens here. '.repeat(3).trim() } : {}) })),
  };
  const errors = lib.validateFile(changes).concat(lib.validateFile(evening), lib.validateFile(quiet), lib.validateFile(full));
  if (errors.length) throw new Error(`fixtures do not pass the updater's own checks: ${errors.join('; ')}`);
  return { normal, changes, evening, quiet, full, picture: fs.readFileSync(path.join(dir, '2026-12-22.jpg')) };
}

/** Card + strip readout. */
function readShul() {
  const t = (el, sel) => el.querySelector(sel).textContent;
  const vis = (el) => el.getBoundingClientRect().height > 0;
  const ann = document.querySelector('#ann');
  const line = document.querySelector('#shul-day-line');
  const annText = document.querySelector('#ann-text');
  return {
    state: document.querySelector('#shul').dataset.state,
    ctx: document.querySelector('#shul-ctx').textContent,
    next: document.querySelector('#shul-next').textContent,
    badge: vis(document.querySelector('#shul-alert')),
    stale: document.querySelector('#shul-stale').textContent,
    msg: document.querySelector('#shul-msg-title').textContent,
    // "Tomorrow | Wed, 23 Dec" when the divider shows
    divider: vis(line) ? [...line.children].map((el) => el.textContent).join(' | ') : '',
    rows: [...document.querySelectorAll('.mi:not([hidden])')].map((li) => {
      const time = li.querySelector('.mi-time');
      return {
        /** Below the divider */
        tomorrow: vis(line) && li.getBoundingClientRect().top >= line.getBoundingClientRect().bottom - 1,
        text: `${t(li, '.mi-label')} ${t(li, '.t-main')}${t(li, '.t-suf')}`,
        room: t(li, '.mi-room'),
        tag: t(li, '.mi-tag'),
        flag: t(li, '.mi-flag'),
        old: t(li, '.t-old'),
        next: li.classList.contains('is-next'),
        struck: getComputedStyle(time).textDecorationLine.includes('line-through') && Number(getComputedStyle(time).opacity) < 0.7,
      };
    }),
    strip: vis(ann) && {
      text: document.querySelector('#ann-text').textContent.replace(/\u00A0/g, ' '),
      pos: document.querySelector('#ann-pos').textContent,
      kind: ann.dataset.kind,
      lang: `${annText.lang} ${getComputedStyle(annText).direction}`,
      /** Free space left and right of the text and its marks */
      room: [annText, document.querySelector('#ann-mark'), document.querySelector('#ann-when')]
        .filter(vis)
        .map((el) => el.getBoundingClientRect())
        .reduce(([l, r], b) => [Math.min(l, b.left), Math.max(r, b.right)], [1e4, 0])
        .map((x, i) => Math.round(Math.abs(x - document.querySelector('#ann-body').getBoundingClientRect()[i ? 'right' : 'left']))),
      mark: vis(document.querySelector('#ann-mark')),
      when: document.querySelector('#ann-when').textContent,
      bg: getComputedStyle(ann).backgroundColor,
      btns: [...document.querySelectorAll('.ann-btn')].map((b) => b.getBoundingClientRect()).map((r) => [Math.round(r.width), Math.round(r.height)]),
    },
    overlays: ['#overlay', '#shul-overlay', '#photo'].filter((s) => !document.querySelector(s).hidden),
  };
}

/** Expanded card readout + fit audit. */
function readOverlay() {
  const card = document.querySelector('.sov-card');
  const cr = card.getBoundingClientRect();
  const problems = [];
  if (cr.left < 0 || cr.top < 0 || cr.right > innerWidth || cr.bottom > innerHeight) problems.push('card outside the screen');
  if (card.scrollHeight > card.clientHeight + 1 || card.scrollWidth > card.clientWidth + 1) problems.push('card content cut off');
  const foot = document.querySelector('#sov-foot').getBoundingClientRect();
  for (const li of card.querySelectorAll('.sov-list > li:not([hidden])')) {
    const r = li.getBoundingClientRect();
    if (r.bottom > foot.top + 1) problems.push(`"${li.textContent}" runs into the footer`);
    const kids = [...li.children].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getBoundingClientRect());
    for (const k of kids) {
      if (k.right > r.right + 1 || k.left < r.left - 1) problems.push(`"${li.textContent}" spills sideways`);
      if (k.height > r.height + 1) problems.push(`"${li.textContent}" taller than its row`);
    }
  }
  const cols = document.querySelector('#sov-cols').getBoundingClientRect();
  for (const el of card.querySelectorAll('.sov-notes, .sov-dayview, .day-line, .day-line > *, .sov-h, .sov-h > *')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    if (r.bottom > foot.top + 1) problems.push(`${el.className} runs into the footer`);
    if (r.left < cols.left - 1 || r.right > el.closest('#sov-cols > *').getBoundingClientRect().right + 1) problems.push(`${el.className} "${el.textContent}" spills sideways`);
  }
  const next = document.querySelector('#sov-next').getBoundingClientRect();
  if (document.querySelector('#sov-next').scrollWidth > next.width + 1) problems.push('header text cut off');
  const list = document.querySelector('#sov-ann-list');
  const col = (ol) =>
    [...ol.querySelectorAll('li:not([hidden])')].map((li) => ({
      kind: li.className.split(' ')[0],
      en: li.querySelector('.ov-en').textContent,
      he: li.querySelector('.ov-he').textContent,
      cut: li.querySelector('.ov-he').scrollWidth > li.querySelector('.ov-he').clientWidth + 1,
      room: li.querySelector('.ov-room').textContent,
      flag: li.querySelector('.mi-flag').textContent,
      time: li.querySelector('.t-main').textContent + li.querySelector('.t-suf').textContent,
      old: li.querySelector('.t-old').textContent,
      next: li.classList.contains('is-next'),
      past: li.classList.contains('is-past'),
    }));
  const lang = document.querySelector('#sov-lang');
  // What a finger hits: the button's ::after counts as the button.
  const lr = lang.getBoundingClientRect();
  const hit = (dx, dy) => document.elementFromPoint(lr.left + lr.width / 2 + dx, lr.top + lr.height / 2 + dy)?.closest('#sov-lang') === lang;
  return {
    open: !document.querySelector('#shul-overlay').hidden,
    next: document.querySelector('#sov-next').textContent,
    days: [...document.querySelectorAll('.sov-dayview')].map((d) => ({
      title: [...d.querySelectorAll('.day-line > *')].map((el) => el.textContent).filter(Boolean).join(' | '),
      left: col(d.querySelectorAll('.sov-list')[0]),
      right: col(d.querySelectorAll('.sov-list')[1]),
      notes: d.querySelector('.sov-notes').textContent,
    })),
    ann: [...document.querySelectorAll('#sov-ann-list li:not([hidden])')].map((li) => `${li.dataset.kind} ${li.lang} ${getComputedStyle(li).direction}: ${li.textContent.replace(/\u00A0/g, ' ')}`),
    annScrolls: list.scrollHeight > list.clientHeight + 1,
    lang: lr.width > 0 ? { on: lang.dataset.lang, text: lang.textContent, touch: hit(-21, 0) && hit(21, 0) && hit(0, -21) && hit(0, 21) } : null,
    foot: document.querySelector('#sov-foot').textContent,
    photoBtn: document.querySelector('#sov-photo').getBoundingClientRect().height,
    problems: [...new Set(problems)],
  };
}

async function verifyShul({ viewport, tag, URL_BASE, OUT, ROOT, check, mockNetwork, trackConsole, auditLayout, animatedElements }) {
  const fx = await fixtures(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: 'block' });
  await mockNetwork(ctx, []);
  let body = JSON.stringify(fx.normal);
  let status = 200;
  await ctx.route('**/shuls/ohel-shmuel.json', (r) => r.fulfill({ status, contentType: 'application/json', body }));
  let photoRequests = 0;
  await ctx.route('https://smart-bell.net/**', (r) => {
    photoRequests++;
    return r.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: fx.picture });
  });
  const errors = [];
  const page = await ctx.newPage();
  trackConsole(page, errors);
  const cdp = await ctx.newCDPSession(page);

  const go = async (at, file) => {
    if (file) body = JSON.stringify(file);
    await page.goto(`${URL_BASE}?at=${encodeURIComponent(at)}`, { waitUntil: 'load' });
    await page.waitForFunction(() => !/Loading/.test(document.querySelector('#shul-msg-title').textContent) || document.querySelector('#shul').dataset.state === 'ok');
    return page.evaluate(readShul);
  };
  const audit = async (name) => {
    const problems = await page.evaluate(auditLayout);
    check(`${tag} shul: ${name}: zero overflow / clipping`, problems.length === 0, problems.slice(0, 4).join('; '));
    await page.screenshot({ path: path.join(OUT, `${tag}-shul-${name.replace(/[^a-z0-9]+/gi, '-')}.png`) });
  };
  const swipe = async (sel, dx, dy = 0) => {
    const b = await page.locator(sel).boundingBox();
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    const send = (type, px, py) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
    await send('touchStart', x, y);
    for (let i = 1; i <= 4; i++) await send('touchMove', x + (dx * i) / 4, y + (dy * i) / 4);
    await send('touchEnd');
    await page.waitForTimeout(60);
  };
  const texts = (s) => s.rows.map((r) => r.text).join();
  /** Which of the rows stand under the "Tomorrow" divider, e.g. "0011" */
  const under = (s) => s.rows.map((r) => Number(r.tomorrow)).join('');

  // ---- which schedule
  let s = await go('2026-12-22T14:20:00+02:00', fx.normal);
  check(
    `${tag} shul card: weekday, next 4 from now, countdown, rooms`,
    s.state === 'ok' && s.ctx === 'Weekday' && s.next === 'in 2h 5m' && texts(s) === 'Mincha 4:25PM,Maariv 5:05PM,Maariv 6:05PM,Maariv 7:30PM' && s.rows[0].next && s.rows[0].room === 'בהיכל' && !s.badge && !s.stale && s.divider === '',
    JSON.stringify(s.rows),
  );
  check(`${tag} strip: first announcement in English, left to right from the left edge, no alert look`, s.strip && s.strip.pos === '1/6' && s.strip.kind === 'shiur' && !s.strip.mark && s.strip.when === '' && s.strip.text === 'Daf Yomi with the Rav · 9:30 AM (Miklat)' && s.strip.lang === 'en ltr' && s.strip.room[0] <= 1, JSON.stringify(s.strip));
  await audit('weekday');
  s = await go('2026-12-22T21:29:57+02:00');
  const full4 = `${texts(s)} ${s.divider}`;
  await page.waitForFunction(() => !document.querySelector('#shul-day-line').hidden, null, { timeout: 6000 }).catch(() => {});
  s = await page.evaluate(readShul);
  check(
    `${tag} shul card: fewer than 4 left today → tomorrow's first Shacharit under a dated "Tomorrow" divider (live, 21:30)`,
    full4 === 'Maariv 9:30PM,Maariv 10:00PM,Maariv 10:30PM,Maariv 11:00PM ' && texts(s) === 'Maariv 10:00PM,Maariv 10:30PM,Maariv 11:00PM,Shacharit 6:09AM' && under(s) === '0001' && s.divider === 'Tomorrow | Wed, 23 Dec' && s.rows[0].next,
    `${full4} → ${JSON.stringify(s)}`,
  );
  await audit('evening rollover');
  s = await go('2026-12-22T23:20:00+02:00');
  check(`${tag} shul card: after the last Maariv, tomorrow's Shacharit`, texts(s) === 'Shacharit 6:09AM,Shacharit 6:20AM,Shacharit 6:45AM,Shacharit 7:10AM' && under(s) === '1111' && s.divider === 'Tomorrow | Wed, 23 Dec', JSON.stringify(s));
  await audit('late night');
  s = await go('2026-12-25T08:40:00+02:00');
  check(`${tag} shul card: Friday list, then Erev Shabbat Mincha; note that the picture is from 22 Dec`, s.ctx === 'Friday' && s.stale === 'Shul times from 22 Dec' && texts(s) === 'Shacharit 8:50AM,Shacharit 9:10AM,Shacharit 9:30AM,Erev Shabbat Mincha 4:30PM', JSON.stringify(s));
  await audit('friday');
  s = await go('2026-12-25T16:05:57+02:00');
  const before = s.ctx;
  await page.waitForFunction(() => document.querySelector('#shul-ctx').textContent === 'Erev Shabbat', null, { timeout: 6000 }).catch(() => {});
  s = await page.evaluate(readShul);
  check(`${tag} shul card: switches to the Shabbat list at candle lighting (live, 16:06)`, before === 'Friday' && s.ctx === 'Erev Shabbat' && under(s) === '0111' && s.divider === 'Tomorrow | Shabbat, 26 Dec' && s.rows[1].text === 'Shacharit 6:15AM', `${before} → ${s.ctx} ${s.divider}`);
  await audit('erev shabbat');
  s = await go('2026-12-26T15:00:00+02:00');
  check(`${tag} shul card: Shabbat afternoon`, s.ctx === 'Shabbat · ויחי' && texts(s) === 'Mincha 3:56PM,Mincha 4:06PM,Maariv 5:21PM,Maariv 5:31PM', JSON.stringify(s));
  await audit('shabbat');
  s = await go('2026-12-26T18:20:57+02:00');
  const lastCtx = s.ctx;
  await page.waitForFunction(() => document.querySelector('#shul-ctx').textContent === 'Motzei Shabbat', null, { timeout: 6000 }).catch(() => {});
  s = await page.evaluate(readShul);
  check(`${tag} shul card: after the last Shabbat line, Sunday morning and no weekday Maariv (live, 18:21)`, lastCtx === 'Shabbat · ויחי' && s.ctx === 'Motzei Shabbat' && texts(s) === 'Shacharit 6:09AM,Shacharit 6:20AM,Shacharit 6:45AM,Shacharit 7:10AM' && under(s) === '1111' && s.divider === 'Tomorrow | Sun, 27 Dec', `${lastCtx} → ${s.ctx} ${texts(s)} ${s.divider}`);
  await audit('motzei shabbat');

  // ---- canceled / changed minyanim, alerts
  s = await go('2026-12-22T06:30:00+02:00', fx.changes);
  check(
    `${tag} canceled minyan: struck through, dimmed, tagged, and never "next"`,
    s.rows[0].text === 'Shacharit 6:45AM' && s.rows[0].flag === 'Canceled' && s.rows[0].struck && !s.rows[0].next && s.rows[1].next && s.next === 'in 40m',
    JSON.stringify(s.rows),
  );
  check(`${tag} alert badge in the shul card header`, s.badge);
  const calmBg = 'rgb(255, 250, 241)';
  check(`${tag} strip: the alert comes first, highlighted with "!"`, s.strip.kind === 'alert' && s.strip.mark && s.strip.bg !== calmBg && s.strip.pos === '1/6' && s.strip.text === 'Please note: no 6:45 AM Shacharit' && s.strip.lang === 'en ltr' && s.strip.room[0] <= 1 && s.strip.when === 'Today, 22 Dec', JSON.stringify(s.strip));
  await audit('canceled');
  s = await go('2026-12-22T14:20:00+02:00');
  check(`${tag} changed minyan: new time, old time struck, tagged, countdown to the new time`, s.rows[0].text === 'Mincha 4:40PM' && s.rows[0].old === '4:25' && s.rows[0].flag === 'Changed' && s.rows[0].next && s.next === 'in 2h 20m', JSON.stringify(s.rows[0]));
  await audit('changed');
  await page.evaluate(() => localStorage.setItem('frenchhill-board:settings:v1', JSON.stringify({ theme: 'dark', timeFormat: '24h' })));
  s = await go('2026-12-22T14:20:00+02:00');
  check(`${tag} 24h setting reaches the shul card`, s.rows[0].text === 'Mincha 16:40' && s.rows[0].old === '16:25', JSON.stringify(s.rows[0]));
  await audit('changed dark 24h');
  await page.evaluate(() => localStorage.removeItem('frenchhill-board:settings:v1'));
  s = await go('2026-12-23T06:30:00+02:00');
  check(`${tag} the next day: change, badge and alerts are gone, the date note appears`, s.rows[0].flag === '' && s.rows[0].next && !s.badge && s.strip.kind === 'shiur' && s.strip.pos === '1/4' && s.stale === 'Shul times from 22 Dec', JSON.stringify(s));

  // ---- an evening notice about tomorrow morning
  s = await go('2026-12-22T23:20:00+02:00', fx.evening);
  check(
    `${tag} evening notice: labelled "Tomorrow", tomorrow's 6:45 already struck through`,
    s.strip.kind === 'alert' && s.strip.when === 'Tomorrow, 23 Dec' && s.rows[2].text === 'Shacharit 6:45AM' && s.rows[2].tomorrow && s.rows[2].flag === 'Canceled' && s.rows[2].struck && s.badge,
    JSON.stringify(s),
  );
  await audit('evening notice');
  await go('2026-12-22T23:59:57+02:00');
  await page.waitForFunction(() => document.querySelector('#ann-when').textContent.startsWith('Today'), null, { timeout: 6000 }).catch(() => {});
  s = await page.evaluate(readShul);
  check(`${tag} evening notice: still there after midnight, now "Today" (live)`, s.strip.kind === 'alert' && s.strip.when === 'Today, 23 Dec' && s.rows[2].flag === 'Canceled' && !s.rows[2].tomorrow && s.divider === '' && s.badge, JSON.stringify(s));
  s = await go('2026-12-23T06:30:00+02:00');
  check(`${tag} evening notice: in the morning 6:45 is canceled and 7:10 is next`, s.rows[0].flag === 'Canceled' && s.rows[1].next && s.next === 'in 40m', JSON.stringify(s.rows));
  await audit('evening notice next morning');
  s = await go('2026-12-24T06:30:00+02:00');
  check(`${tag} evening notice: gone the day after`, s.strip.kind === 'shiur' && !s.badge && s.rows[0].next, JSON.stringify(s));

  // ---- strip: buttons and touch
  s = await go(NOON, fx.changes);
  const kinds = [];
  const wide = s.strip.btns.every(([w, h]) => w >= 44 && h >= 44);
  for (let i = 0; i < 6; i++) {
    kinds.push((await page.evaluate(readShul)).strip.kind);
    await page.tap('#ann-next');
  }
  s = await page.evaluate(readShul);
  check(`${tag} strip: ‹ › are at least 44 px, › walks alert → shiur → notice → mazal tov and wraps`, wide && kinds.join() === 'alert,alert,shiur,shiur,notice,mazalTov' && s.strip.pos === '1/6', `${JSON.stringify(s.strip.btns)} ${kinds.join()}`);
  await page.tap('#ann-prev');
  const back = (await page.evaluate(readShul)).strip.pos;
  await page.tap('#ann-next');
  await swipe('#ann-body', -120);
  const left = (await page.evaluate(readShul)).strip.pos;
  await swipe('#ann-body', -120);
  await swipe('#ann-body', 120);
  await swipe('#ann-body', 120);
  const right = (await page.evaluate(readShul)).strip.pos;
  await swipe('#ann-body', 12);
  s = await page.evaluate(readShul);
  check(`${tag} strip: a touch swipe moves exactly one item (left = next, right = back), a tap none`, back === '6/6' && left === '2/6' && right === '1/6' && s.strip.pos === '1/6', `${back} ${left} ${right} ${s.strip.pos}`);
  await page.tap('#ann-text');
  s = await page.evaluate(readShul);
  check(`${tag} strip: using it opens no card`, s.overlays.length === 0, s.overlays.join());
  await page.tap('#ann-next');
  await page.waitForTimeout(50);
  await audit('long alert');
  for (let i = 0; i < 3; i++) await page.tap('#ann-next');
  s = await page.evaluate(readShul);
  check(`${tag} strip: one without a translation shows the shul's Hebrew, right to left from the right edge`, s.strip.kind === 'notice' && s.strip.lang === 'he rtl' && s.strip.text === 'הציבור מתבקש להחזיר ספרים למקומם' && s.strip.room[1] <= 1, JSON.stringify(s.strip));
  await audit('hebrew fallback');
  check(`${tag} shul: zero CSS animations / transitions`, (await page.evaluate(animatedElements)).length === 0);

  s = await go(NOON, fx.quiet);
  check(`${tag} no announcements: strip hidden, one more minyan on the card`, s.strip === false && s.rows.length === 5, `${s.rows.length} rows`);
  await audit('no announcements');

  // ---- expanded card
  await go('2026-12-22T14:20:00+02:00', fx.changes);
  const t0 = Date.now();
  await page.tap('#shul');
  await page.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 });
  let o = await page.evaluate(readOverlay);
  const items = (c) => c.filter((l) => l.kind === 'ov-item');
  const count = (d) => `${items(d.left).length}+${items(d.right).length}`;
  const cut = () => o.days.flatMap((d) => [...d.left, ...d.right]).filter((l) => l.cut).map((l) => l.he).join();
  let [d0, d1] = o.days;
  check(
    `${tag} expanded card, afternoon with 9 minyanim left: today's and tomorrow's whole lists at once, side by side; fits`,
    d0.title === 'Today | Tue, 22 Dec' && d1.title === 'Tomorrow | Wed, 23 Dec' && count(d0) === '9+11' && count(d1) === '9+11' && d1.left[0].en === 'Shacharit' && d1.left[1].time === '6:09' && d1.left[1].he === 'נץ הנראה' &&
      items(d0.left).every((l) => l.past) && !items(d1.left).some((l) => l.past) && o.next === 'Next: Mincha 4:40 PM · in 2h 20m' && o.problems.length === 0 && cut() === '',
    `${d0.title} ${count(d0)}, ${d1.title} ${count(d1)}; ${o.next}; ${o.problems.join('; ')} ${cut()}`,
  );
  const [m0, m1] = [items(d0.right)[2], items(d1.right)[2]];
  check(
    `${tag} expanded card: rooms and marks, today's changes on today only`,
    items(d0.left)[0].room === 'בסוכה' && items(d0.left)[2].flag === 'בוטל' && m0.time === '4:40' && m0.old === '4:25' && m0.next && items(d1.left)[2].flag === '' && m1.time === '4:25' && m1.old === '' && !m1.next,
    JSON.stringify([m0, m1]),
  );
  const english = o.ann;
  check(
    `${tag} expanded card: all announcements in English, left to right; the untranslated one in Hebrew`,
    english.length === 6 && !o.annScrolls && english[0] === 'alert en ltr: Today, 22 DecPlease note: no 6:45 AM Shacharit' && english[2] === 'shiur en ltr: Daf Yomi with the Rav · 9:30 AM (Miklat)' && english[4].startsWith('notice he rtl: ') && english.filter((a) => a.includes(' en ltr: ')).length === 5,
    english.join(' / '),
  );
  check(`${tag} expanded card: "Updated <date time>" footer, photo button ≥ 44 px`, o.foot.startsWith('Updated 22 Dec 2026, 12:33 PM') && o.photoBtn >= 44, `${o.foot} / ${o.photoBtn}`);
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-overlay.png`) });
  await page.waitForTimeout(Math.max(0, 16_800 - (Date.now() - t0)));
  const still = await page.isVisible('#shul-overlay');
  await page.waitForSelector('#shul-overlay', { state: 'hidden', timeout: 3000 }).catch(() => {});
  const secs = (Date.now() - t0) / 1000;
  check(`${tag} expanded card closes itself after ~18 s`, still && secs >= 17.9 && secs <= 19.5, `${secs.toFixed(1)} s`);
  const open = () => page.tap('#shul').then(() => page.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 }));
  const closed = () => page.evaluate(() => document.querySelector('#shul-overlay').hidden);
  await open();
  const en = (await page.evaluate(readOverlay)).lang;
  await page.tap('#sov-lang');
  o = await page.evaluate(readOverlay);
  check(
    `${tag} EN / עב: Hebrew originals on a tap (right to left, times as printed), card stays open and fits; the button is 44 px to the finger`,
    en.on === 'en' && en.text === 'ENעב' && en.touch && o.open && o.lang.on === 'he' && o.ann.every((a) => a.includes(' he rtl: ')) && o.ann[2] === 'shiur he rtl: המרא דאתרא הרב, הדף היומי · 09:30 (במקלט)' && !o.annScrolls && o.problems.length === 0,
    `${JSON.stringify([en, o.lang])} ${o.ann.join(' / ')} ${o.problems.join('; ')}`,
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-overlay-hebrew.png`) });
  await page.tap('#sov-lang');
  const again = await page.evaluate(readOverlay);
  await page.tap('#sov-lang');
  await page.tap('#sov-close');
  s = await page.evaluate(readShul);
  await open();
  o = await page.evaluate(readOverlay);
  check(`${tag} EN / עב: a second tap brings the English back, and so does opening the card again; the strip stays English`, again.ann.join() === english.join() && o.lang.on === 'en' && o.ann.join() === english.join() && s.strip.lang === 'en ltr', `${again.lang.on} ${o.lang.on} ${s.strip.lang}`);
  await page.tap('#sov-next');
  const inside = !(await closed());
  await page.tap('#sov-close');
  const x = await closed();
  await open();
  await page.touchscreen.tap(3, 3);
  const outside = await closed();
  await open();
  await page.keyboard.press('Escape');
  check(`${tag} expanded card: a tap inside keeps it; ✕, a tap outside and Escape close it`, inside && x && outside && (await closed()), `${inside} ${x} ${outside}`);
  // Every pair of days: weekday → Friday → Shabbat → Sunday
  const pairs = [
    ['thursday', '2026-12-24T14:20:00+02:00', 'Today | Thu, 24 Dec', '9+11', 'Tomorrow | Fri, 25 Dec | Candles 4:06 PM', '10+1', 'Next: Mincha 4:25 PM · in 2h 5m'],
    ['friday', '2026-12-25T15:00:00+02:00', 'Today | Fri, 25 Dec | Candles 4:06 PM', '10+1', 'Tomorrow | Shabbat, 26 Dec | Tzeit 5:21 PM', '5+10', 'Next: Erev Shabbat Mincha 4:30 PM · in 1h 30m'],
    ['shabbat', '2026-12-26T11:00:00+02:00', 'Today | Shabbat, 26 Dec | Tzeit 5:21 PM', '5+10', 'Tomorrow | Sun, 27 Dec', '9+11', 'Next: Mincha Gedola 12:45 PM · in 1h 45m'],
    ['motzei-shabbat', '2026-12-26T20:00:00+02:00', 'Today | Shabbat, 26 Dec | Tzeit 5:21 PM', '5+10', 'Tomorrow | Sun, 27 Dec', '9+11', 'Next: Shacharit 6:09 AM tomorrow · in 10h 9m'],
  ];
  for (const [name, iso, t0, c0, t1, c1, nextText] of pairs) {
    await go(iso, fx.normal);
    await open();
    o = await page.evaluate(readOverlay);
    [d0, d1] = o.days;
    const notes = o.days.map((d) => (d.notes ? 1 : 0)).join('');
    check(
      `${tag} expanded card, ${name}: ${t0.split(' | ')[1]} and ${t1.split(' | ')[1]} by their own rules; fits`,
      d0.title === t0 && count(d0) === c0 && d1.title === t1 && count(d1) === c1 && o.next === nextText && notes === o.days.map((d) => (d.title.includes('Shabbat') ? 1 : 0)).join('') && o.problems.length === 0 && cut() === '',
      `${d0.title} ${count(d0)}, ${d1.title} ${count(d1)}; ${o.next}; ${notes}; ${o.problems.join('; ')} ${cut()}`,
    );
    await page.screenshot({ path: path.join(OUT, `${tag}-shul-overlay-${name}.png`) });
  }
  await go(NOON, fx.quiet);
  await open();
  o = await page.evaluate(readOverlay);
  check(`${tag} expanded card without announcements: two days over the whole width, no EN / עב`, o.ann.length === 0 && o.lang === null && o.days.every((d) => count(d) === '9+11') && o.problems.length === 0, o.problems.join('; '));
  await go(NOON, fx.full);
  await audit('full lists');
  await open();
  o = await page.evaluate(readOverlay);
  check(`${tag} expanded card with the longest lists the updater accepts: still fits`, o.days.every((d) => count(d) === '16+15') && o.ann.length === 20 && o.problems.length === 0, `${o.days.map(count)} ${o.problems.join('; ')}`);
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-overlay-full.png`) });

  // ---- shul photo
  await go(NOON, fx.normal);
  await open();
  const idle = photoRequests;
  await page.tap('#sov-photo');
  await page.waitForFunction(() => document.querySelector('#photo-img').naturalWidth > 0 && !document.querySelector('#photo-img').hidden, null, { timeout: 5000 }).catch(() => {});
  const ph = await page.evaluate(() => {
    const r = document.querySelector('#photo-img').getBoundingClientRect();
    return { open: !document.querySelector('#photo').hidden, card: document.querySelector('#shul-overlay').hidden, w: document.querySelector('#photo-img').naturalWidth, fits: r.width > innerWidth * 0.8 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, msg: document.querySelector('#photo-msg').textContent };
  });
  check(`${tag} shul photo: downloaded only on tap, full screen, fitted`, idle === 0 && photoRequests === 1 && ph.open && ph.card && ph.w === 1920 && ph.fits && ph.msg === '', JSON.stringify({ idle, photoRequests, ...ph }));
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-photo.png`) });
  if (viewport.width === 800) {
    const p0 = Date.now();
    await page.waitForSelector('#photo', { state: 'hidden', timeout: 33_000 }).catch(() => {});
    const ps = (Date.now() - p0) / 1000;
    check(`${tag} shul photo closes itself after ~30 s`, ps > 26 && ps < 31.5, `${ps.toFixed(1)} s after the check above`);
    await open();
    await page.tap('#sov-photo');
  }
  await page.tap('#photo-close');
  check(`${tag} shul photo: ✕ closes it and frees the picture`, await page.evaluate(() => document.querySelector('#photo').hidden && !document.querySelector('#photo-img').hasAttribute('src')));

  // ---- broken data must not touch the rest of the board
  check(`${tag} shul: zero console errors so far`, errors.length === 0, errors.join(' | '));
  for (const [name, st, b] of [['missing', 404, 'nope'], ['invalid', 200, '{"schemaVersion":1,"weekday":[]}']]) {
    status = st;
    body = b;
    s = await go(NOON);
    const rows = await page.evaluate(() => document.querySelectorAll('#list .row:not([hidden])').length);
    check(`${tag} ${name} JSON: calm message, no strip, zmanim unaffected`, s.state === 'msg' && s.msg === 'Shul times unavailable' && s.strip === false && rows >= 13, `${s.msg}, ${rows} zmanim`);
    await audit(`${name} json`);
    await page.tap('#shul');
    check(`${tag} ${name} JSON: the card opens nothing`, (await page.evaluate(readShul)).overlays.length === 0);
  }
  await browser.close();

  if (viewport.width === 800) await verifyPhotoOffline({ tag, URL_BASE, fx, check, mockNetwork });
}

/** The photo's own cache fallback needs a real server and the browser's real HTTP cache (request mocking turns it off). */
async function verifyPhotoOffline({ tag, URL_BASE, fx, check, mockNetwork }) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    const headers = { 'access-control-allow-origin': '*', etag: '"p1"', 'last-modified': 'Tue, 22 Dec 2026 10:33:27 GMT' };
    if (req.url === '/shul.json') return res.writeHead(200, { ...headers, 'content-type': 'application/json' }).end();
    hits++;
    if (req.headers['if-none-match'] === '"p1"') return res.writeHead(304, headers).end();
    return res.writeHead(200, { ...headers, 'content-type': 'image/jpeg' }).end(fx.picture);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const sourceUrl = `http://localhost:${server.address().port}/0.jpg`;
  const browser = await chromium.launch();
  try {
    const run = async (steps) => {
      const ctx = await browser.newContext({ viewport: { width: 800, height: 480 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      // Page-level stand-in for the JSON and the weather (no Playwright routes: they would disable the HTTP cache).
      await page.addInitScript((file) => {
        const real = window.fetch;
        window.fetch = (u, init) => {
          const url = String(u);
          if (url.includes('ohel-shmuel.json')) return Promise.resolve(new Response(file, { headers: { 'content-type': 'application/json' } }));
          if (url.includes('open-meteo')) return Promise.reject(new Error('no weather here'));
          return real(u, init);
        };
      }, JSON.stringify({ ...fx.normal, sourceUrl }));
      await page.goto(`${URL_BASE}?at=${encodeURIComponent(NOON)}`, { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('#shul').dataset.state === 'ok');
      const show = async () => {
        await page.click('#shul');
        await page.click('#sov-photo');
        await page.waitForFunction(() => !document.querySelector('#photo-img').hidden || /needs internet/.test(document.querySelector('#photo-msg').textContent), null, { timeout: 5000 }).catch(() => {});
        const r = await page.evaluate(() => ({ img: !document.querySelector('#photo-img').hidden, msg: document.querySelector('#photo-msg').textContent, note: document.querySelector('#photo-note').textContent }));
        await page.click('#photo-close');
        return r;
      };
      const out = await steps(ctx, show);
      await ctx.close();
      return out;
    };
    const never = await run(async (ctx, show) => {
      await ctx.setOffline(true);
      return show();
    });
    check(`${tag} shul photo offline, never opened before: "Photo needs internet"`, !never.img && never.msg === 'Photo needs internet', JSON.stringify(never));
    const cached = await run(async (ctx, show) => {
      const live = await show();
      await ctx.setOffline(true);
      return { live, off: await show() };
    });
    check(`${tag} shul photo offline after an earlier look: the browser's saved copy, labelled`, cached.live.img && cached.live.note === '' && cached.off.img && /Saved copy/.test(cached.off.note) && hits === 1, JSON.stringify({ hits, ...cached }));
  } finally {
    await browser.close();
    server.close();
  }
}

/**
 * New times reach a running, untouched board: a second deploy (new JSON → new service worker) is
 * found by the half-hourly check and the page reloads itself — but not while a card is open.
 */
async function verifyUpdate({ ROOT, check, mockNetwork }) {
  const fx = await fixtures(ROOT);
  const dist = path.join(ROOT, 'dist');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  let deploy = 1;
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(BASE_PATH, '') || 'index.html';
    const file = path.join(dist, rel);
    if (!file.startsWith(dist) || !fs.existsSync(file)) return res.writeHead(404).end();
    let data = fs.readFileSync(file);
    if (rel === 'shuls/ohel-shmuel.json') data = JSON.stringify(deploy === 1 ? fx.normal : fx.changes);
    if (rel === 'sw.js') data = data.toString().replace(/const VERSION = "\w+"/, `const VERSION = "deploy${deploy}"`);
    return res.writeHead(200, { 'content-type': types[path.extname(rel)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://localhost:${server.address().port}${BASE_PATH}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zmanim-update-'));
  const ctx = await chromium.launchPersistentContext(dir, { viewport: { width: 1024, height: 600 }, serviceWorkers: 'allow' });
  try {
    await mockNetwork(ctx, []);
    const page = ctx.pages()[0] || (await ctx.newPage());
    // Speed up only the half-hourly timer; everything else keeps real time.
    await page.addInitScript(() => {
      const real = window.setInterval;
      window.setInterval = (fn, ms, ...a) => real(fn, ms === 30 * 60_000 ? 1500 : ms, ...a);
    });
    await page.goto(`${url}?at=${encodeURIComponent(NOON)}`, { waitUntil: 'load' });
    await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => Boolean(navigator.serviceWorker.controller)));
    await page.waitForFunction(() => document.querySelector('#shul').dataset.state === 'ok');
    const cacheNames = await page.evaluate(() => caches.keys());
    check('update: the cache name is this board’s own', cacheNames.join() === 'frenchhill-board-deploy1', cacheNames.join());
    // A neighbour board's cache on the same origin must survive our clean-up.
    await page.evaluate(() => caches.open('zmanim-board-neighbour').then((c) => c.put('x', new Response('x'))));
    const first = (await page.evaluate(readShul)).strip.kind;
    await page.click('#shul');
    deploy = 2;
    await page.waitForTimeout(5000);
    const whileOpen = await page.evaluate(() => !document.querySelector('#shul-overlay').hidden);
    await page.click('#sov-close');
    await page.waitForFunction(() => document.querySelector('#ann').dataset.kind === 'alert', null, { timeout: 15_000 }).catch(() => {});
    const s = await page.evaluate(readShul);
    const names = await page.evaluate(() => caches.keys());
    check('update: a new deploy reaches a running board by itself, after the open card is closed', first === 'shiur' && whileOpen && s.strip.kind === 'alert' && s.badge, `${first} → ${s.strip.kind}, card stayed open: ${whileOpen}`);
    check('update: old cache removed, the neighbour board’s cache untouched', names.sort().join() === 'frenchhill-board-deploy2,zmanim-board-neighbour', names.join());
  } finally {
    await ctx.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { verifyShul, verifyUpdate };
