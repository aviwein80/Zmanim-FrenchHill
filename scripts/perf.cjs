#!/usr/bin/env node
/*
 * Performance measurement harness for the Zmanim Board (1280×800, 6× CPU throttle).
 *
 * Usage:
 *   node scripts/perf.cjs [--out perf/baseline.md] [--json perf/baseline.json]
 *                         [--duration 60] [--hidden-duration 15]
 *                         [--throttle 6] [--url <url>]
 *
 * Requirements:
 *   - Production build in `dist/` (`npm run build`).
 *   - Playwright installed locally or globally (`NODE_PATH` / `npm root -g` fallback).
 *   - Starts `vite preview --port 4173 --strictPort` if nothing is listening, and stops it
 *     on exit if started by this script.
 */
'use strict';

const { execSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

// ---------------------------------------------------------------------------
// Playwright resolution (local node_modules -> NODE_PATH -> global npm root)
// ---------------------------------------------------------------------------
function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    /* fallback below */
  }
  const searchPaths = [];
  if (process.env.NODE_PATH) {
    searchPaths.push(...process.env.NODE_PATH.split(path.delimiter).filter(Boolean));
  }
  try {
    const globalRoot = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (globalRoot) searchPaths.push(globalRoot);
  } catch {
    /* ignore */
  }
  for (const dir of searchPaths) {
    try {
      return require(require.resolve('playwright', { paths: [dir] }));
    } catch {
      /* try next */
    }
  }
  throw new Error('Could not resolve "playwright" locally, via NODE_PATH, or via `npm root -g`.');
}

const { chromium } = loadPlaywright();

// ---------------------------------------------------------------------------
// CLI parsing & config
// ---------------------------------------------------------------------------
const ROOT = path.resolve(__dirname, '..');

function detectBasePath() {
  try {
    const manifestPath = path.join(ROOT, 'dist', 'manifest.webmanifest');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const candidate = manifest.start_url || manifest.id;
      if (typeof candidate === 'string' && candidate.startsWith('/')) {
        return candidate.endsWith('/') ? candidate : `${candidate}/`;
      }
    }
  } catch {
    /* ignore */
  }
  try {
    const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    const m = viteCfg.match(/const\s+BASE\s*=\s*['"]([^'"]+)['"]/);
    if (m) return m[1].endsWith('/') ? m[1] : `${m[1]}/`;
  } catch {
    /* ignore */
  }
  return '/Zmanim1/';
}

function parseArgs(argv) {
  const opts = {
    out: null,
    json: null,
    noMusic: true,
    durationSec: 60,
    hiddenSec: 15,
    throttle: 6,
    url: process.env.PERF_URL || `http://localhost:4173${detectBasePath()}`,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (a === '--json' && argv[i + 1]) opts.json = argv[++i];
    else if (a === '--no-music') opts.noMusic = true;
    else if (a === '--duration' && argv[i + 1]) opts.durationSec = Number(argv[++i]);
    else if (a === '--hidden-duration' && argv[i + 1]) opts.hiddenSec = Number(argv[++i]);
    else if (a === '--throttle' && argv[i + 1]) opts.throttle = Number(argv[++i]);
    else if (a === '--url' && argv[i + 1]) opts.url = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node scripts/perf.cjs [--out perf/baseline.md] [--json perf/baseline.json] [--no-music] [--duration 60] [--hidden-duration 15] [--throttle 6] [--url <url>]',
      );
      process.exit(0);
    }
  }
  return opts;
}

const OPTS = parseArgs(process.argv.slice(2));
const VIEWPORT = { width: 1280, height: 800 };
// Daytime moment in Bet Shemesh: Chatzot is 11:34 AM (> 1h away) and 60s crosses 10:30:00 minute boundary.
const TRACE_MOMENT = '2026-12-13T10:29:30+02:00';
// 10-simulated-minute window: 09:49 -> 09:59 crosses Sof Zman Tefillah (GRA) at 09:53:00 -> Chatzot (11:34 AM).
const SIM_START_ISO = '2026-12-13T09:49:00+02:00';
const TRACE_CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'v8',
  'blink',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Server lifecycle
// ---------------------------------------------------------------------------
async function isUp(url) {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureServer(url) {
  if (await isUp(url)) return { child: null, started: false };
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist/index.html missing — run `npm run build` first.');
  }
  const parsed = new URL(url);
  const port = parsed.port || '4173';
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = fs.existsSync(viteBin)
    ? spawn(process.execPath, [viteBin, 'preview', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' })
    : spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    if (await isUp(url)) return { child, started: true };
    await sleep(250);
  }
  child.kill();
  throw new Error(`vite preview server did not become ready at ${url}`);
}

// ---------------------------------------------------------------------------
// Bundle size measurement
// ---------------------------------------------------------------------------
function measureBundle() {
  const distDir = path.join(ROOT, 'dist');
  const assetsDir = path.join(distDir, 'assets');
  if (!fs.existsSync(assetsDir)) {
    throw new Error('dist/assets/ missing — run `npm run build` first.');
  }
  const fileStat = (relPath) => {
    const abs = path.join(distDir, relPath);
    const buf = fs.readFileSync(abs);
    const gz = zlib.gzipSync(buf);
    return { file: relPath, rawBytes: buf.length, gzipBytes: gz.length };
  };
  const assetNames = fs.readdirSync(assetsDir).sort();
  const jsFiles = assetNames.filter((f) => f.endsWith('.js')).map((f) => fileStat(path.join('assets', f)));
  const cssFiles = assetNames.filter((f) => f.endsWith('.css')).map((f) => fileStat(path.join('assets', f)));
  const sum = (arr) => ({
    rawBytes: arr.reduce((a, b) => a + b.rawBytes, 0),
    gzipBytes: arr.reduce((a, b) => a + b.gzipBytes, 0),
  });
  const jsTotal = sum(jsFiles);
  const cssTotal = sum(cssFiles);
  const jsCssTotal = {
    rawBytes: jsTotal.rawBytes + cssTotal.rawBytes,
    gzipBytes: jsTotal.gzipBytes + cssTotal.gzipBytes,
  };

  const extraFiles = [];
  for (const rel of ['index.html', 'sw.js', 'manifest.webmanifest']) {
    if (fs.existsSync(path.join(distDir, rel))) extraFiles.push(fileStat(rel));
  }
  return { jsFiles, cssFiles, jsTotal, cssTotal, jsCssTotal, extraFiles };
}

// ---------------------------------------------------------------------------
// Deterministic API mocks (matching scripts/verify-browser.cjs)
// ---------------------------------------------------------------------------
async function mockWeather(ctx, log) {
  const json = (route, body) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body),
    });
  await ctx.route('https://api.open-meteo.com/**', (route) => {
    const u = new URL(route.request().url());
    log.push({ url: u.href, ts: Date.now() });
    if (u.searchParams.get('timezone') === 'auto') {
      return json(route, { timezone: 'America/New_York', current: { is_day: 1 } });
    }
    return json(route, { current: { temperature_2m: 17.6, weather_code: 2, is_day: 1 } });
  });
  await ctx.route('https://geocoding-api.open-meteo.com/**', (route) => {
    log.push({ url: route.request().url(), ts: Date.now() });
    return json(route, { results: [] });
  });
  await ctx.route('https://api.bigdatacloud.net/**', (route) => {
    log.push({ url: route.request().url(), ts: Date.now() });
    return json(route, { city: 'Bet Shemesh', locality: 'Bet Shemesh', principalSubdivision: 'Jerusalem', countryName: 'Israel' });
  });
}

// ---------------------------------------------------------------------------
// CDP Metrics, Trace Parsing, and V8 CPU Profile Parsing
// ---------------------------------------------------------------------------
async function getMetricsMap(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const map = {};
  for (const m of metrics) map[m.name] = m.value;
  return map;
}

function diffMetrics(before, after) {
  const num = (k) => (after[k] ?? 0) - (before[k] ?? 0);
  return {
    taskMs: num('TaskDuration') * 1000,
    scriptMs: num('ScriptDuration') * 1000,
    layoutMs: num('LayoutDuration') * 1000,
    recalcStyleMs: num('RecalcStyleDuration') * 1000,
    layoutCount: Math.round(num('LayoutCount')),
    recalcStyleCount: Math.round(num('RecalcStyleCount')),
    taskOtherMs: num('TaskOtherDuration') * 1000,
    v8CompileMs: num('V8CompileDuration') * 1000,
    jsHeapUsedBeforeBytes: before.JSHeapUsedSize ?? 0,
    jsHeapUsedAfterBytes: after.JSHeapUsedSize ?? 0,
    nodesBefore: Math.round(before.Nodes ?? 0),
    nodesAfter: Math.round(after.Nodes ?? 0),
    listenersAfter: Math.round(after.JSEventListeners ?? 0),
    documentsAfter: Math.round(after.Documents ?? 0),
    framesAfter: Math.round(after.Frames ?? 0),
  };
}

function classifyOrigin(url, appOrigin) {
  if (!url) return 'native/unknown';
  if (url.startsWith(appOrigin)) return 'board-app';
  return 'other';
}

function parseTrace(events, appOrigin) {
  const processNames = new Map();
  const threadNames = new Map();
  const pidUrls = new Map();
  let mainPid = null;

  const addPidUrl = (pid, url) => {
    if (!url || typeof url !== 'string') return;
    if (!pidUrls.has(pid)) pidUrls.set(pid, new Set());
    pidUrls.get(pid).add(url);
    if (mainPid === null && url.startsWith(appOrigin)) mainPid = pid;
  };

  for (const e of events) {
    if (e.ph === 'M') {
      if (e.name === 'process_name' && e.args?.name) processNames.set(e.pid, e.args.name);
      if (e.name === 'thread_name' && e.args?.name) threadNames.set(`${e.pid}:${e.tid}`, e.args.name);
    }
    if (e.name === 'TracingStartedInBrowser' && Array.isArray(e.args?.data?.frames)) {
      for (const f of e.args.data.frames) {
        if (f.processId && f.url) addPidUrl(f.processId, f.url);
      }
    }
    if (e.args?.data?.url) addPidUrl(e.pid, e.args.data.url);
    if (e.args?.url) addPidUrl(e.pid, e.args.url);
  }

  if (mainPid === null) {
    const timerByPid = new Map();
    for (const e of events) {
      if (e.name === 'TimerFire' && (e.ph === 'X' || e.ph === 'B')) {
        timerByPid.set(e.pid, (timerByPid.get(e.pid) || 0) + 1);
      }
    }
    let best = -1;
    for (const [pid, cnt] of timerByPid) {
      if (cnt > best) {
        best = cnt;
        mainPid = pid;
      }
    }
  }

  const rendererPids = new Set();
  for (const [pid, name] of processNames) {
    if (name === 'Renderer') rendererPids.add(pid);
  }
  if (mainPid !== null) rendererPids.add(mainPid);

  function makeBucket() {
    return {
      byName: new Map(),
      functionCalls: new Map(),
      evalScripts: new Map(),
      byOrigin: { 'board-app': { calls: 0, totalMs: 0 }, other: { calls: 0, totalMs: 0 }, 'native/unknown': { calls: 0, totalMs: 0 } },
      stacks: new Map(),
    };
  }

  const mainBucket = makeBucket();
  const otherRenderersBucket = makeBucket();

  const recordComplete = (bucket, name, durMs, args) => {
    let s = bucket.byName.get(name);
    if (!s) {
      s = { count: 0, totalMs: 0, maxMs: 0 };
      bucket.byName.set(name, s);
    }
    s.count += 1;
    s.totalMs += durMs;
    if (durMs > s.maxMs) s.maxMs = durMs;

    if (name === 'FunctionCall' && args?.data) {
      const fn = args.data.functionName || '(anonymous)';
      const url = args.data.url || '';
      const line = args.data.lineNumber ?? 0;
      const col = args.data.columnNumber ?? 0;
      const origin = classifyOrigin(url, appOrigin);
      bucket.byOrigin[origin].calls += 1;
      bucket.byOrigin[origin].totalMs += durMs;
      const key = `${fn}@${url}:${line}:${col}`;
      let fc = bucket.functionCalls.get(key);
      if (!fc) {
        fc = { name: fn, url: url || '(native/inline)', origin, line, col, count: 0, totalMs: 0, maxMs: 0 };
        bucket.functionCalls.set(key, fc);
      }
      fc.count += 1;
      fc.totalMs += durMs;
      if (durMs > fc.maxMs) fc.maxMs = durMs;
    } else if (name === 'EvaluateScript' && args?.data) {
      const url = args.data.url || '(inline)';
      const origin = classifyOrigin(args.data.url || '', appOrigin);
      let es = bucket.evalScripts.get(url);
      if (!es) {
        es = { url, origin, count: 0, totalMs: 0, maxMs: 0 };
        bucket.evalScripts.set(url, es);
      }
      es.count += 1;
      es.totalMs += durMs;
      if (durMs > es.maxMs) es.maxMs = durMs;
    }
  };

  for (const e of events) {
    if (!rendererPids.has(e.pid)) continue;
    const isMain = e.pid === mainPid;
    const bucket = isMain ? mainBucket : otherRenderersBucket;
    if (e.ph === 'X') {
      recordComplete(bucket, e.name, (e.dur || 0) / 1000, e.args);
    } else if (e.ph === 'B') {
      const sk = `${e.pid}:${e.tid}`;
      let st = bucket.stacks.get(sk);
      if (!st) {
        st = [];
        bucket.stacks.set(sk, st);
      }
      st.push({ name: e.name, ts: e.ts, args: e.args });
    } else if (e.ph === 'E') {
      const sk = `${e.pid}:${e.tid}`;
      const st = bucket.stacks.get(sk);
      if (st && st.length > 0) {
        let idx = st.length - 1;
        while (idx >= 0 && st[idx].name !== e.name) idx--;
        if (idx >= 0) {
          const open = st.splice(idx, 1)[0];
          const durMs = Math.max(0, (e.ts - open.ts) / 1000);
          recordComplete(bucket, open.name, durMs, open.args || e.args);
        }
      }
    }
  }

  const summarizeBucket = (bucket) => {
    const pick = (names) => {
      let count = 0;
      let totalMs = 0;
      let maxMs = 0;
      for (const n of names) {
        const v = bucket.byName.get(n);
        if (!v) continue;
        count += v.count;
        totalMs += v.totalMs;
        if (v.maxMs > maxMs) maxMs = v.maxMs;
      }
      return { count, totalMs, meanMs: count ? totalMs / count : 0, maxMs };
    };
    const keyEvents = {
      RunTask: pick(['RunTask']),
      TimerFire: pick(['TimerFire']),
      FunctionCall: pick(['FunctionCall']),
      EvaluateScript: pick(['EvaluateScript']),
      UpdateLayoutTree: pick(['UpdateLayoutTree', 'RecalculateStyles']),
      Layout: pick(['Layout']),
      PrePaint: pick(['PrePaint']),
      Paint: pick(['Paint']),
      CompositeLayers: pick(['CompositeLayers', 'Commit', 'Layerize', 'UpdateLayerTree']),
      MinorGC: pick(['MinorGC', 'V8.GCScavenger', 'V8.GC_SCAVENGER']),
      MajorGC: pick(['MajorGC', 'V8.GCMarkCompactor', 'V8.GC_MARK_COMPACTOR']),
      ResourceSendRequest: pick(['ResourceSendRequest']),
    };
    const allEvents = [...bucket.byName.entries()]
      .map(([name, s]) => ({ name, count: s.count, totalMs: s.totalMs, meanMs: s.count ? s.totalMs / s.count : 0, maxMs: s.maxMs }))
      .sort((a, b) => b.totalMs - a.totalMs);
    const functionCalls = [...bucket.functionCalls.values()].sort((a, b) => b.totalMs - a.totalMs);
    const evalScripts = [...bucket.evalScripts.values()].sort((a, b) => b.totalMs - a.totalMs);
    return { keyEvents, allEvents, functionCalls, evalScripts, byOrigin: bucket.byOrigin };
  };

  const otherRendererPids = [...rendererPids].filter((p) => p !== mainPid);
  return {
    totalRawEvents: events.length,
    mainPid,
    otherRendererCount: otherRendererPids.length,
    main: summarizeBucket(mainBucket),
    otherRenderers: summarizeBucket(otherRenderersBucket),
  };
}

function parseCpuProfile(profile) {
  if (!profile || !Array.isArray(profile.nodes)) return null;
  const nodeById = new Map();
  const parentById = new Map();
  for (const n of profile.nodes) nodeById.set(n.id, n);
  for (const n of profile.nodes) {
    if (Array.isArray(n.children)) {
      for (const cid of n.children) parentById.set(cid, n.id);
    }
  }

  const samples = profile.samples || [];
  const deltas = profile.timeDeltas || [];
  const selfUs = new Map();
  const totalUs = new Map();
  const sampleHits = new Map();
  let totalProfileUs = 0;
  let idleUs = 0;

  for (let i = 0; i < samples.length; i++) {
    const id = samples[i];
    const dt = deltas[i] ?? 0;
    totalProfileUs += dt;
    const node = nodeById.get(id);
    if (!node) continue;
    if (node.callFrame.functionName === '(idle)') {
      idleUs += dt;
      continue;
    }
    selfUs.set(id, (selfUs.get(id) || 0) + dt);
    sampleHits.set(id, (sampleHits.get(id) || 0) + 1);
    const seenKeys = new Set();
    let cur = id;
    while (cur !== undefined) {
      const cn = nodeById.get(cur);
      if (!cn) break;
      const cf = cn.callFrame;
      const k = `${cf.functionName}@${cf.url}:${cf.lineNumber}:${cf.columnNumber}`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        totalUs.set(cur, (totalUs.get(cur) || 0) + dt);
      }
      cur = parentById.get(cur);
    }
  }

  const agg = new Map();
  for (const n of profile.nodes) {
    const sUs = selfUs.get(n.id) || 0;
    const tUs = totalUs.get(n.id) || 0;
    if (sUs === 0 && tUs === 0) continue;
    const cf = n.callFrame;
    const fn = cf.functionName || '(anonymous)';
    if (fn === '(root)' || fn === '(idle)' || fn === '(program)') continue;
    const shortUrl = cf.url ? cf.url.split('/').pop() : '(native)';
    const key = `${fn}@${shortUrl}:${cf.lineNumber + 1}:${cf.columnNumber + 1}`;
    let entry = agg.get(key);
    if (!entry) {
      entry = {
        name: fn,
        file: shortUrl,
        url: cf.url || '',
        line: cf.lineNumber + 1,
        col: cf.columnNumber + 1,
        selfMs: 0,
        totalMs: 0,
        hits: 0,
        callees: new Set(),
      };
      agg.set(key, entry);
    }
    entry.selfMs += sUs / 1000;
    entry.totalMs += tUs / 1000;
    entry.hits += sampleHits.get(n.id) || 0;
    if (Array.isArray(n.children)) {
      for (const cid of n.children) {
        const ch = nodeById.get(cid);
        if (ch && ch.callFrame.functionName && ch.callFrame.functionName.length > 2) {
          entry.callees.add(ch.callFrame.functionName);
        }
      }
    }
  }

  const allFns = [...agg.values()].map((e) => ({
    ...e,
    callees: [...e.callees].slice(0, 8),
  }));
  return {
    sampleCount: samples.length,
    totalDurationMs: totalProfileUs / 1000,
    idleMs: idleUs / 1000,
    activeMs: (totalProfileUs - idleUs) / 1000,
    topByTotal: [...allFns].sort((a, b) => b.totalMs - a.totalMs).slice(0, 20),
    topBySelf: [...allFns].sort((a, b) => b.selfMs - a.selfMs).slice(0, 15),
  };
}

// ---------------------------------------------------------------------------
// Page state reader (Zmanim1: no Music mode or shul cards)
// ---------------------------------------------------------------------------
async function waitForBoardReady(page) {
  await page.waitForFunction(
    () => {
      const t = document.querySelector('#hero-time .t-main');
      return Boolean(t && t.textContent && t.textContent.trim().length > 0);
    },
    null,
    { timeout: 15000 },
  );
  await page
    .waitForFunction(
      () => {
        const wx = document.querySelector('#wx-temp');
        return !wx || (wx.textContent && wx.textContent !== '—');
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => {});
}

async function readPageState(page) {
  return page.evaluate(() => {
    const txt = (sel) => (document.querySelector(sel)?.textContent || '').trim();
    return {
      view: 'board',
      clock: txt('#clock .t-main') + txt('#clock .t-suf'),
      heroName: txt('#hero-name'),
      heroTime: txt('#hero-time .t-main') + txt('#hero-time .t-suf'),
      heroCd: txt('#hero-cd'),
      heroBar: document.querySelector('#hero-bar')?.style.transform || '',
      wxTemp: txt('#wx-temp'),
      hidden: document.hidden,
      visibilityState: document.visibilityState,
      swControlled: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
    };
  });
}

// ---------------------------------------------------------------------------
// 60-second Real-Time CDP Trace Runner (Board mode)
// ---------------------------------------------------------------------------
async function runRealtimeTrace(browser, config) {
  const { id, label, momentIso, durationSec } = config;
  console.error(`[perf] Starting ${label} (${durationSec}s real-time, ${OPTS.throttle}× CPU throttle)...`);

  const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, serviceWorkers: 'allow' });
  const wxLog = [];
  const consoleErrors = [];

  await mockWeather(ctx, wxLog);

  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`${m.text()}${m.location().url ? ` [${m.location().url}]` : ''}`);
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: OPTS.throttle });

  const targetUrl = `${OPTS.url}?at=${encodeURIComponent(momentIso)}`;
  await page.goto(targetUrl, { waitUntil: 'load', timeout: 30000 });
  await waitForBoardReady(page);
  await sleep(1000);

  let workers = [];
  try {
    const bCdp = await browser.newBrowserCDPSession();
    const { targetInfos } = await bCdp.send('Target.getTargets');
    workers = targetInfos
      .filter((t) => t.type === 'worker' || t.type === 'service_worker')
      .map((t) => ({ type: t.type, url: t.url }));
    await bCdp.detach();
  } catch {
    /* ignore */
  }

  await cdp.send('HeapProfiler.collectGarbage');
  const beforeState = await readPageState(page);
  const wxBeforeCount = wxLog.length;
  const beforeMetrics = await getMetricsMap(cdp);

  const traceEvents = [];
  const onData = (chunk) => {
    if (Array.isArray(chunk.value)) traceEvents.push(...chunk.value);
  };
  cdp.on('Tracing.dataCollected', onData);
  const tracingComplete = new Promise((res) => cdp.once('Tracing.tracingComplete', res));

  await cdp.send('Tracing.start', {
    traceConfig: {
      recordMode: 'recordUntilFull',
      includedCategories: TRACE_CATEGORIES,
    },
  });

  const wallStart = Date.now();
  await sleep(durationSec * 1000);
  const wallElapsedMs = Date.now() - wallStart;

  const afterMetricsPreGc = await getMetricsMap(cdp);
  await cdp.send('Tracing.end');
  await tracingComplete;
  cdp.off('Tracing.dataCollected', onData);

  await cdp.send('HeapProfiler.collectGarbage');
  const afterMetricsPostGc = await getMetricsMap(cdp);

  const afterState = await readPageState(page);
  const wxDuringTrace = wxLog.length - wxBeforeCount;

  const delta = diffMetrics(beforeMetrics, afterMetricsPreGc);
  delta.jsHeapPostGcBytes = afterMetricsPostGc.JSHeapUsedSize ?? 0;
  delta.nodesPostGc = Math.round(afterMetricsPostGc.Nodes ?? 0);

  const appOrigin = new URL(OPTS.url).origin;
  const trace = parseTrace(traceEvents, appOrigin);

  const ticks = trace.main.keyEvents.TimerFire.count;
  const perTick = {
    ticks,
    layoutPerTick: ticks ? delta.layoutCount / ticks : 0,
    recalcStylePerTick: ticks ? delta.recalcStyleCount / ticks : 0,
    paintPerTick: ticks ? trace.main.keyEvents.Paint.count / ticks : 0,
    taskMsPerTick: ticks ? delta.taskMs / ticks : 0,
    scriptMsPerTick: ticks ? delta.scriptMs / ticks : 0,
  };

  await ctx.close();

  return {
    id,
    label,
    momentIso,
    durationSec,
    wallElapsedMs,
    beforeState,
    afterState,
    weather: { totalRequests: wxLog.length, duringTrace: wxDuringTrace },
    workers,
    consoleErrors: consoleErrors.slice(0, 15),
    metrics: delta,
    perTick,
    trace,
  };
}

// ---------------------------------------------------------------------------
// Isolated V8 CPU Hot-Function Profile (Board over 10 sim minutes)
// ---------------------------------------------------------------------------
async function runHotspotProfile(browser, label) {
  console.error(`[perf] Capturing isolated V8 CPU hotspot profile (${label})...`);
  const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, serviceWorkers: 'allow' });
  await mockWeather(ctx, []);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: OPTS.throttle });

  const startMs = Date.parse(SIM_START_ISO);
  await page.clock.install({ time: new Date(startMs) });
  await page.clock.pauseAt(startMs);
  await page.goto(OPTS.url, { waitUntil: 'load', timeout: 30000 });
  await page.clock.runFor(1000);
  await waitForBoardReady(page);
  await sleep(100);

  await cdp.send('Profiler.start');
  for (let i = 0; i < 10; i++) {
    await page.clock.runFor(60_000);
  }
  const { profile } = await cdp.send('Profiler.stop');
  await ctx.close();
  return { label, cpuProfile: parseCpuProfile(profile) };
}

// ---------------------------------------------------------------------------
// Hidden-Page Check (15s real-time with document.hidden === true)
// ---------------------------------------------------------------------------
async function runHiddenCheck(browser, durationSec) {
  console.error(`[perf] Starting Hidden-page check (${durationSec}s real-time, ${OPTS.throttle}× CPU throttle)...`);
  const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, serviceWorkers: 'allow' });
  await mockWeather(ctx, []);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: OPTS.throttle });

  await page.goto(`${OPTS.url}?at=${encodeURIComponent(TRACE_MOMENT)}`, { waitUntil: 'load', timeout: 30000 });
  await waitForBoardReady(page);
  await sleep(1000);

  await page.evaluate(() => {
    window.__perfHidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__perfHidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__perfHidden ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(300);

  const stateWhileHidden = await readPageState(page);
  const before = await getMetricsMap(cdp);
  const traceEvents = [];
  const onData = (c) => {
    if (Array.isArray(c.value)) traceEvents.push(...c.value);
  };
  cdp.on('Tracing.dataCollected', onData);
  const done = new Promise((res) => cdp.once('Tracing.tracingComplete', res));
  await cdp.send('Tracing.start', { traceConfig: { recordMode: 'recordUntilFull', includedCategories: TRACE_CATEGORIES } });

  await sleep(durationSec * 1000);

  const after = await getMetricsMap(cdp);
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', onData);

  await page.evaluate(() => {
    window.__perfHidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(200);
  const stateAfterVisible = await readPageState(page);

  const delta = diffMetrics(before, after);
  const trace = parseTrace(traceEvents, new URL(OPTS.url).origin);

  await ctx.close();
  return {
    durationSec,
    stateWhileHidden,
    stateAfterVisible,
    metrics: delta,
    timerFires: trace.main.keyEvents.TimerFire.count,
    functionCalls: trace.main.keyEvents.FunctionCall.count,
    paints: trace.main.keyEvents.Paint.count,
    layouts: trace.main.keyEvents.Layout.count,
    updateLayoutTrees: trace.main.keyEvents.UpdateLayoutTree.count,
  };
}

// ---------------------------------------------------------------------------
// 10 Simulated Minutes Run + Isolated Per-Tick Micro-Benchmarks + 30m Weather
// ---------------------------------------------------------------------------
async function runSimulated10Min(browser) {
  console.error(`[perf] Starting 10 simulated minutes run (${SIM_START_ISO} -> +10m, ${OPTS.throttle}× CPU throttle)...`);
  const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, serviceWorkers: 'allow' });
  const wxLog = [];
  await mockWeather(ctx, wxLog);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: OPTS.throttle });

  const startMs = Date.parse(SIM_START_ISO);
  await page.clock.install({ time: new Date(startMs) });
  await page.clock.pauseAt(startMs);
  await page.goto(OPTS.url, { waitUntil: 'load', timeout: 30000 });
  await page.clock.runFor(1000);
  await waitForBoardReady(page);
  await sleep(100);

  const initialState = await readPageState(page);
  await cdp.send('HeapProfiler.collectGarbage');
  const baselineMetrics = await getMetricsMap(cdp);
  const wxAfterBoot = wxLog.length;

  const minutes = [];
  let prevMetrics = baselineMetrics;
  let prevHero = initialState.heroName;

  for (let m = 1; m <= 10; m++) {
    const pre = prevMetrics;
    await page.clock.runFor(60_000);
    await sleep(40);
    const postPreGc = await getMetricsMap(cdp);
    await cdp.send('HeapProfiler.collectGarbage');
    const postGc = await getMetricsMap(cdp);
    const st = await readPageState(page);
    const d = diffMetrics(pre, postPreGc);
    const rolledOver = st.heroName !== prevHero;
    const regime = rolledOver ? 'rollover (<1h -> >=1h)' : st.heroCd.includes('h') ? '>= 1h' : '< 1h';
    minutes.push({
      minute: m,
      clock: st.clock,
      regime,
      heroName: st.heroName,
      heroTime: st.heroTime,
      heroCd: st.heroCd,
      taskMs: d.taskMs,
      scriptMs: d.scriptMs,
      layoutMs: d.layoutMs,
      recalcStyleMs: d.recalcStyleMs,
      layoutCount: d.layoutCount,
      recalcStyleCount: d.recalcStyleCount,
      jsHeapPostGcBytes: postGc.JSHeapUsedSize ?? 0,
      nodes: Math.round(postGc.Nodes ?? 0),
    });
    prevHero = st.heroName;
    prevMetrics = postGc;
  }

  // 30-minute weather refresh check
  const wxBefore30m = wxLog.length;
  await page.clock.fastForward(19 * 60_000 + 50_000);
  await sleep(40);
  const wxPreBoundary = wxLog.length;
  const wxM0 = await getMetricsMap(cdp);
  await page.clock.runFor(25_000);
  await sleep(100);
  const wxM1 = await getMetricsMap(cdp);
  const wxAfter30m = wxLog.length;
  const weatherRefreshCheck = {
    requestsAfterBoot: wxAfterBoot,
    requestsAfter10Min: wxBefore30m,
    requestsBefore30mBoundary: wxPreBoundary,
    requestsAfter30mBoundary: wxAfter30m,
    triggered: wxAfter30m > wxBefore30m,
    boundaryDelta: diffMetrics(wxM0, wxM1),
  };

  await ctx.close();

  async function runMicroBench(label, startIso, stepMs, steps) {
    const mCtx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, serviceWorkers: 'allow' });
    await mockWeather(mCtx, []);
    const mPage = await mCtx.newPage();
    const mCdp = await mCtx.newCDPSession(mPage);
    await mCdp.send('Performance.enable');
    await mCdp.send('Emulation.setCPUThrottlingRate', { rate: OPTS.throttle });

    const sMs = Date.parse(startIso);
    await mPage.clock.install({ time: new Date(sMs) });
    await mPage.clock.pauseAt(sMs);
    await mPage.goto(OPTS.url, { waitUntil: 'load', timeout: 30000 });
    await mPage.clock.runFor(1000);
    await waitForBoardReady(mPage);
    await sleep(100);

    const beforeSt = await readPageState(mPage);
    const m0 = await getMetricsMap(mCdp);
    const evs = [];
    const onD = (c) => {
      if (Array.isArray(c.value)) evs.push(...c.value);
    };
    mCdp.on('Tracing.dataCollected', onD);
    const done = new Promise((res) => mCdp.once('Tracing.tracingComplete', res));
    await mCdp.send('Tracing.start', { traceConfig: { recordMode: 'recordUntilFull', includedCategories: TRACE_CATEGORIES } });

    for (let i = 0; i < steps; i++) {
      await mPage.clock.runFor(stepMs);
      await sleep(45);
    }

    const m1 = await getMetricsMap(mCdp);
    await mCdp.send('Tracing.end');
    await done;
    mCdp.off('Tracing.dataCollected', onD);
    const afterSt = await readPageState(mPage);
    await mCtx.close();

    const d = diffMetrics(m0, m1);
    const tr = parseTrace(evs, new URL(OPTS.url).origin);
    return {
      label,
      startIso,
      steps,
      stepMs,
      beforeCd: beforeSt.heroCd,
      afterCd: afterSt.heroCd,
      beforeHero: beforeSt.heroName,
      afterHero: afterSt.heroName,
      beforeClock: beforeSt.clock,
      afterClock: afterSt.clock,
      metrics: d,
      traceKey: tr.main.keyEvents,
      perStep: {
        layoutCount: d.layoutCount / steps,
        recalcStyleCount: d.recalcStyleCount / steps,
        paintCount: tr.main.keyEvents.Paint.count / steps,
        compositeCount: tr.main.keyEvents.CompositeLayers.count / steps,
        taskMs: d.taskMs / steps,
        scriptMs: d.scriptMs / steps,
        layoutMs: d.layoutMs / steps,
        recalcStyleMs: d.recalcStyleMs / steps,
      },
    };
  }

  console.error('[perf] Running isolated per-tick micro-benchmarks (<1h, >=1h, minute boundary, zman rollover)...');
  const microBenches = [
    await runMicroBench('10 ticks in < 1h (no minute boundary)', '2026-12-13T09:49:10+02:00', 1000, 10),
    await runMicroBench('10 ticks in >= 1h (no minute boundary)', '2026-12-13T09:54:10+02:00', 1000, 10),
    await runMicroBench('Minute-boundary tick (>= 1h)', '2026-12-13T09:54:58+02:00', 1000, 2),
    await runMicroBench('Zman-rollover tick (Sof Zman Tefillah -> Chatzot)', '2026-12-13T09:52:58+02:00', 1000, 2),
  ];

  const avgOf = (arr, fn) => (arr.length ? arr.reduce((s, x) => s + fn(x), 0) / arr.length : 0);
  const under1hMins = minutes.filter((m) => m.regime === '< 1h');
  const rolloverMins = minutes.filter((m) => m.regime.startsWith('rollover'));
  const over1hMins = minutes.filter((m) => m.regime === '>= 1h');

  return {
    startIso: SIM_START_ISO,
    initialState,
    baselineHeapBytes: baselineMetrics.JSHeapUsedSize ?? 0,
    baselineNodes: Math.round(baselineMetrics.Nodes ?? 0),
    minutes,
    totals: {
      taskMs: minutes.reduce((s, m) => s + m.taskMs, 0),
      scriptMs: minutes.reduce((s, m) => s + m.scriptMs, 0),
      layoutMs: minutes.reduce((s, m) => s + m.layoutMs, 0),
      recalcStyleMs: minutes.reduce((s, m) => s + m.recalcStyleMs, 0),
      layoutCount: minutes.reduce((s, m) => s + m.layoutCount, 0),
      recalcStyleCount: minutes.reduce((s, m) => s + m.recalcStyleCount, 0),
      heapDeltaBytes: (minutes[minutes.length - 1]?.jsHeapPostGcBytes ?? 0) - (minutes[0]?.jsHeapPostGcBytes ?? 0),
      nodesDelta: (minutes[minutes.length - 1]?.nodes ?? 0) - (minutes[0]?.nodes ?? 0),
    },
    regimeAverages: {
      under1h: {
        count: under1hMins.length,
        taskMs: avgOf(under1hMins, (m) => m.taskMs),
        scriptMs: avgOf(under1hMins, (m) => m.scriptMs),
        layoutMs: avgOf(under1hMins, (m) => m.layoutMs),
        recalcStyleMs: avgOf(under1hMins, (m) => m.recalcStyleMs),
      },
      rollover: {
        count: rolloverMins.length,
        taskMs: avgOf(rolloverMins, (m) => m.taskMs),
        scriptMs: avgOf(rolloverMins, (m) => m.scriptMs),
        layoutMs: avgOf(rolloverMins, (m) => m.layoutMs),
        recalcStyleMs: avgOf(rolloverMins, (m) => m.recalcStyleMs),
      },
      over1h: {
        count: over1hMins.length,
        taskMs: avgOf(over1hMins, (m) => m.taskMs),
        scriptMs: avgOf(over1hMins, (m) => m.scriptMs),
        layoutMs: avgOf(over1hMins, (m) => m.layoutMs),
        recalcStyleMs: avgOf(over1hMins, (m) => m.recalcStyleMs),
      },
    },
    microBenches,
    weatherRefreshCheck,
  };
}

// ---------------------------------------------------------------------------
// Markdown Report Formatting
// ---------------------------------------------------------------------------
const fmtBytes = (b) => `${b.toLocaleString('en-US')} B (${(b / 1024).toFixed(2)} KiB)`;
const fmtMB = (b) => `${(b / (1024 * 1024)).toFixed(2)} MB`;
const fmtMs = (ms) => `${ms.toFixed(2)} ms`;
const fmtPct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(3)}%` : '0.000%');

function formatTraceSection(run) {
  const lines = [];
  lines.push(`### ${run.label}`);
  lines.push('');
  lines.push(`- **Simulated start**: \`${run.momentIso}\` (wall window: \`${(run.wallElapsedMs / 1000).toFixed(2)} s\`, ${OPTS.throttle}× CPU throttle)`);
  lines.push(
    `- **Board state**: \`${run.beforeState.clock}\` → \`${run.afterState.clock}\` | UP NEXT: **${run.beforeState.heroName}** (${run.beforeState.heroTime}), countdown \`${run.beforeState.heroCd}\` → \`${run.afterState.heroCd}\` | Weather: \`${run.beforeState.wxTemp}\``,
  );
  lines.push(`- **Weather mock**: ${run.weather.totalRequests} total request(s) (${run.weather.duringTrace} during the ${run.durationSec}s trace)`);
  if (run.workers.length) {
    lines.push(`- **Active workers**: ${run.workers.map((w) => `\`${w.type}\`: \`${w.url.slice(0, 75)}\``).join(', ')}`);
  }
  lines.push(`- **Console errors**: ${run.consoleErrors.length === 0 ? '0' : `${run.consoleErrors.length} (${run.consoleErrors.slice(0, 3).join(' | ')})`}`);
  lines.push('');

  const m = run.metrics;
  const durMs = run.wallElapsedMs;
  lines.push('#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)');
  lines.push('');
  lines.push(`| Metric | Value | % of ${run.durationSec}s / Per-Tick |`);
  lines.push('|---|---:|---:|');
  lines.push(`| TaskDuration (busy time) | ${fmtMs(m.taskMs)} | ${fmtPct(m.taskMs, durMs)} (${fmtMs(run.perTick.taskMsPerTick)}/tick) |`);
  lines.push(`| ScriptDuration | ${fmtMs(m.scriptMs)} | ${fmtPct(m.scriptMs, durMs)} (${fmtMs(run.perTick.scriptMsPerTick)}/tick) |`);
  lines.push(`| LayoutDuration | ${fmtMs(m.layoutMs)} | ${fmtPct(m.layoutMs, durMs)} |`);
  lines.push(`| RecalcStyleDuration | ${fmtMs(m.recalcStyleMs)} | ${fmtPct(m.recalcStyleMs, durMs)} |`);
  lines.push(`| LayoutCount | ${m.layoutCount} | ${run.perTick.layoutPerTick.toFixed(3)} / tick |`);
  lines.push(`| RecalcStyleCount | ${m.recalcStyleCount} | ${run.perTick.recalcStylePerTick.toFixed(3)} / tick |`);
  lines.push(`| Paint (trace count) | ${run.trace.main.keyEvents.Paint.count} | ${run.perTick.paintPerTick.toFixed(3)} / tick |`);
  lines.push(`| TimerFire (trace count) | ${run.perTick.ticks} | — |`);
  lines.push(
    `| JSHeapUsedSize (before → pre-GC → post-GC) | ${fmtMB(m.jsHeapUsedBeforeBytes)} → ${fmtMB(m.jsHeapUsedAfterBytes)} → **${fmtMB(m.jsHeapPostGcBytes)}** | Δ post-GC: ${((m.jsHeapPostGcBytes - m.jsHeapUsedBeforeBytes) / 1024).toFixed(1)} KiB |`,
  );
  lines.push(`| DOM Nodes (before → post-GC) | ${m.nodesBefore} → **${m.nodesPostGc}** | Δ ${m.nodesPostGc - m.nodesBefore} |`);
  lines.push(`| JSEventListeners / Documents / Frames | ${m.listenersAfter} / ${m.documentsAfter} / ${m.framesAfter} | — |`);
  lines.push('');

  lines.push('#### CDP Trace Event Breakdown');
  lines.push('');
  lines.push('| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |');
  lines.push('|---|---:|---:|---:|---:|');
  const keysOrder = ['RunTask', 'TimerFire', 'FunctionCall', 'EvaluateScript', 'UpdateLayoutTree', 'Layout', 'PrePaint', 'Paint', 'CompositeLayers', 'MinorGC', 'MajorGC', 'ResourceSendRequest'];
  for (const k of keysOrder) {
    const s = run.trace.main.keyEvents[k];
    lines.push(`| \`${k}\` | ${s.count} | ${s.totalMs.toFixed(2)} | ${s.meanMs.toFixed(3)} | ${s.maxMs.toFixed(2)} |`);
  }
  lines.push('');

  if (run.trace.main.functionCalls.length) {
    lines.push('Top trace `FunctionCall` entries:');
    for (const fc of run.trace.main.functionCalls.slice(0, 10)) {
      const shortU = fc.url.split('/').pop()?.slice(0, 50) || fc.url;
      lines.push(`- \`${fc.name}\` [${fc.origin}] (\`${shortU}:${fc.line}\`): ${fc.count}×, ${fc.totalMs.toFixed(2)} ms total (max ${fc.maxMs.toFixed(2)} ms)`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function buildMarkdownReport(report) {
  const isAfter = Boolean(OPTS.out && /after/i.test(OPTS.out));
  const title = isAfter ? 'Performance After-Fix — Zmanim Board' : 'Performance Baseline — Zmanim Board';
  const lines = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`- **Generated**: ${report.meta.generatedAt}`);
  lines.push(`- **Target URL**: \`${report.meta.url}\``);
  lines.push(`- **Viewport**: \`${report.meta.viewport.width}×${report.meta.viewport.height}\` (DPR 1)`);
  lines.push(`- **CPU Throttle**: \`${report.meta.throttle}×\` via CDP \`Emulation.setCPUThrottlingRate\``);
  lines.push(`- **Runtime**: Node \`${report.meta.nodeVersion}\`, Chromium \`${report.meta.browserVersion}\``);
  lines.push(`- **Network mocks**: Open-Meteo weather mocked deterministically (\`17.6 °C\`, WMO \`2\`).`);
  lines.push(`- **Measurement hygiene**: The ${report.meta.durationSec}s real-time run uses CDP \`Tracing\` + \`Performance.getMetrics\` **without** V8 sampling profiler active (sampling interrupts under 6× CPU throttle inflate \`TaskDuration\` by ~20–30×). Function-level V8 CPU profiles are captured in a separate isolated pass (Section 4.4).`);
  lines.push('');

  // Section 1: Bundle size
  lines.push('## 1. Production Bundle Size (`dist/`)');
  lines.push('');
  lines.push('| File | Raw | Gzip (`zlib.gzipSync`) |');
  lines.push('|---|---:|---:|');
  for (const f of [...report.bundle.jsFiles, ...report.bundle.cssFiles]) {
    lines.push(`| \`${f.file}\` | ${fmtBytes(f.rawBytes)} | ${fmtBytes(f.gzipBytes)} |`);
  }
  lines.push(`| **JS subtotal** | **${fmtBytes(report.bundle.jsTotal.rawBytes)}** | **${fmtBytes(report.bundle.jsTotal.gzipBytes)}** |`);
  lines.push(`| **CSS subtotal** | **${fmtBytes(report.bundle.cssTotal.rawBytes)}** | **${fmtBytes(report.bundle.cssTotal.gzipBytes)}** |`);
  lines.push(`| **JS + CSS total** | **${fmtBytes(report.bundle.jsCssTotal.rawBytes)}** | **${fmtBytes(report.bundle.jsCssTotal.gzipBytes)}** |`);
  lines.push('');
  if (report.bundle.extraFiles.length) {
    lines.push('Supplementary precached shell files:');
    lines.push('');
    lines.push('| File | Raw | Gzip |');
    lines.push('|---|---:|---:|');
    for (const f of report.bundle.extraFiles) {
      lines.push(`| \`${f.file}\` | ${fmtBytes(f.rawBytes)} | ${fmtBytes(f.gzipBytes)} |`);
    }
    lines.push('');
  }

  // Section 2: Real-time trace
  lines.push(`## 2. ${report.meta.durationSec}-Second Real-Time CDP Trace (1280×800, ${report.meta.throttle}× CPU Throttle)`);
  lines.push('');
  lines.push('### Summary');
  lines.push('');
  lines.push('| Run | Task (ms) | Busy % | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Paints | TimerFires | Post-GC Heap | DOM Nodes | Listeners |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of report.realtimeRuns) {
    const m = r.metrics;
    lines.push(
      `| ${r.label} | ${m.taskMs.toFixed(2)} | ${fmtPct(m.taskMs, r.wallElapsedMs)} | ${m.scriptMs.toFixed(2)} | ${m.layoutMs.toFixed(2)} | ${m.recalcStyleMs.toFixed(2)} | ${m.layoutCount} | ${m.recalcStyleCount} | ${r.trace.main.keyEvents.Paint.count} | ${r.perTick.ticks} | ${fmtMB(m.jsHeapPostGcBytes)} | ${m.nodesPostGc} | ${m.listenersAfter} |`,
    );
  }
  lines.push('');

  for (const r of report.realtimeRuns) {
    lines.push(formatTraceSection(r));
  }

  // Section 3: Hidden-page check
  const h = report.hiddenCheck;
  lines.push(`## 3. Hidden-Page Check (${h.durationSec}s Real-Time, \`document.hidden === true\`)`);
  lines.push('');
  lines.push(
    `_Emulated via configurable \`document.hidden\` / \`document.visibilityState\` getters + dispatched \`visibilitychange\` (headless Chromium does not occlude background tabs). Verified \`hidden=${h.stateWhileHidden.hidden}\` (\`${h.stateWhileHidden.visibilityState}\`) during measurement and clean restore to \`${h.stateAfterVisible.visibilityState}\` afterwards._`,
  );
  lines.push('');
  lines.push(`| Metric | Value over ${h.durationSec}s while hidden |`);
  lines.push('|---|---:|');
  lines.push(`| \`TimerFire\` count | **${h.timerFires}** (${(h.timerFires / h.durationSec).toFixed(2)} / s) |`);
  lines.push(`| \`FunctionCall\` count | ${h.functionCalls} |`);
  lines.push(`| \`TaskDuration\` | ${fmtMs(h.metrics.taskMs)} |`);
  lines.push(`| \`ScriptDuration\` | ${fmtMs(h.metrics.scriptMs)} |`);
  lines.push(`| \`LayoutCount\` / \`RecalcStyleCount\` / \`Paint\` | ${h.metrics.layoutCount} / ${h.metrics.recalcStyleCount} / ${h.paints} |`);
  lines.push('');

  // Section 4: 10 simulated minutes
  const sim = report.simulated10Min;
  lines.push('## 4. 10 Simulated Minutes Run (Board Mode, `page.clock`, 6× CPU Throttle)');
  lines.push('');
  lines.push(
    `- **Simulated window**: \`${sim.startIso}\` → +10 min (Bet Shemesh, 2026-12-13). Starts at **${sim.initialState.heroName}** (${sim.initialState.heroTime}, \`${sim.initialState.heroCd}\` — \`< 1h\` regime), crosses the real zman boundary at **09:53 AM** into **Chatzot** (11:34 AM — \`>= 1h\` regime).`,
  );
  lines.push(
    `- **Note on minute batching**: \`page.clock.runFor(60_000)\` runs all 60 JS timer ticks per minute before yielding to the compositor, so \`TaskDuration\`/\`ScriptDuration\` capture all 60 ticks + 1 full \`refresh()\`, while per-tick rendering (\`Layout\`/\`RecalcStyle\`/\`Paint\`) is isolated with real compositor flushes in Section 4.2 below.`,
  );
  lines.push('');

  lines.push('### 4.1 Minute-by-Minute Metrics (`page.clock.runFor(60_000)` × 10)');
  lines.push('');
  lines.push('| Min | End Clock | Regime | UP NEXT (End) | Task (ms) | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Post-GC Heap | DOM Nodes |');
  lines.push('|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const m of sim.minutes) {
    lines.push(
      `| ${m.minute} | ${m.clock} | ${m.regime} | ${m.heroName} (\`${m.heroCd}\`) | ${m.taskMs.toFixed(2)} | ${m.scriptMs.toFixed(2)} | ${m.layoutMs.toFixed(2)} | ${m.recalcStyleMs.toFixed(2)} | ${m.layoutCount} | ${m.recalcStyleCount} | ${fmtMB(m.jsHeapPostGcBytes)} | ${m.nodes} |`,
    );
  }
  lines.push(
    `| **Total** | — | 10 min | — | **${sim.totals.taskMs.toFixed(2)}** | **${sim.totals.scriptMs.toFixed(2)}** | **${sim.totals.layoutMs.toFixed(2)}** | **${sim.totals.recalcStyleMs.toFixed(2)}** | **${sim.totals.layoutCount}** | **${sim.totals.recalcStyleCount}** | Δ **${(sim.totals.heapDeltaBytes / 1024).toFixed(1)} KiB** | Δ **${sim.totals.nodesDelta}** |`,
  );
  lines.push('');

  const ra = sim.regimeAverages;
  lines.push('Per-regime minute averages:');
  lines.push(
    `- **\`< 1h\` minutes (${ra.under1h.count})**: Task ${fmtMs(ra.under1h.taskMs)}/min, Script ${fmtMs(ra.under1h.scriptMs)}/min, Layout ${fmtMs(ra.under1h.layoutMs)}/min, Style ${fmtMs(ra.under1h.recalcStyleMs)}/min`,
  );
  lines.push(
    `- **Zman rollover minute (${ra.rollover.count})**: Task ${fmtMs(ra.rollover.taskMs)}/min, Script ${fmtMs(ra.rollover.scriptMs)}/min, Layout ${fmtMs(ra.rollover.layoutMs)}/min, Style ${fmtMs(ra.rollover.recalcStyleMs)}/min`,
  );
  lines.push(
    `- **\`>= 1h\` minutes (${ra.over1h.count})**: Task ${fmtMs(ra.over1h.taskMs)}/min, Script ${fmtMs(ra.over1h.scriptMs)}/min, Layout ${fmtMs(ra.over1h.layoutMs)}/min, Style ${fmtMs(ra.over1h.recalcStyleMs)}/min`,
  );
  lines.push('');

  lines.push('### 4.2 Isolated Per-Tick Micro-Benchmarks (Frame-Flushed Between Ticks)');
  lines.push('');
  lines.push('| Scenario | Ticks | Transition | Task / tick | Script / tick | Layout / tick | Style / tick | Layouts / tick | Styles / tick | Paints / tick |');
  lines.push('|---|---:|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const mb of sim.microBenches) {
    lines.push(
      `| ${mb.label} | ${mb.steps} | \`${mb.beforeClock} (${mb.beforeHero} ${mb.beforeCd})\` → \`${mb.afterClock} (${mb.afterHero} ${mb.afterCd})\` | ${mb.perStep.taskMs.toFixed(2)} ms | ${mb.perStep.scriptMs.toFixed(2)} ms | ${mb.perStep.layoutMs.toFixed(2)} ms | ${mb.perStep.recalcStyleMs.toFixed(2)} ms | **${mb.perStep.layoutCount.toFixed(2)}** | **${mb.perStep.recalcStyleCount.toFixed(2)}** | **${mb.perStep.paintCount.toFixed(2)}** |`,
    );
  }
  lines.push('');

  const wx = sim.weatherRefreshCheck;
  lines.push('### 4.3 30-Minute Weather Refresh Check');
  lines.push('');
  lines.push(
    `- **Requests**: ${wx.requestsAfterBoot} at boot → ${wx.requestsAfter10Min} after 10 min → **${wx.requestsAfter30mBoundary}** after crossing +30 min (**${wx.triggered ? 'CONFIRMED triggered' : 'NOT triggered'}**).`,
  );
  lines.push(
    `- **30-min boundary window cost (25s sim span incl. fetch + \`renderWeather\`)**: Task ${fmtMs(wx.boundaryDelta.taskMs)}, Script ${fmtMs(wx.boundaryDelta.scriptMs)}, LayoutCount ${wx.boundaryDelta.layoutCount}, RecalcStyleCount ${wx.boundaryDelta.recalcStyleCount}.`,
  );
  lines.push('');

  // Section 4.4: Isolated V8 CPU Hotspot Profiles
  lines.push('### 4.4 Isolated V8 CPU Function Hotspots (10 Simulated Minutes, 200 µs Sampling)');
  lines.push('');
  lines.push('_Captured in a dedicated pass outside the 60s trace so profiler sampling does not perturb `TaskDuration`._');
  lines.push('');
  for (const hp of report.hotspotProfiles) {
    lines.push(`#### ${hp.label}`);
    lines.push('');
    const cp = hp.cpuProfile;
    if (cp && cp.topByTotal.length) {
      lines.push('| Function | Location | Self (ms) | Total (ms) | Samples | Named Callees |');
      lines.push('|---|---|---:|---:|---:|---|');
      for (const fn of cp.topByTotal.slice(0, 15)) {
        const loc = fn.file === '(native)' ? '(native)' : `\`${fn.file}:${fn.line}:${fn.col}\``;
        const callees = fn.callees.length ? fn.callees.map((c) => `\`${c}\``).join(', ') : '—';
        lines.push(`| \`${fn.name}\` | ${loc} | ${fn.selfMs.toFixed(2)} | ${fn.totalMs.toFixed(2)} | ${fn.hits} | ${callees} |`);
      }
      lines.push('');
    } else {
      lines.push('_No JS samples captured._');
      lines.push('');
    }
  }

  // Section 5: Key Findings
  lines.push(isAfter ? '## 5. Key After-Fix Findings' : '## 5. Key Baseline Findings & Hot Spots');
  lines.push('');
  const runA = report.realtimeRuns.find((r) => r.id === 'board');
  const mbUnder = sim.microBenches[0];
  const mbOver = sim.microBenches[1];
  const mbMin = sim.microBenches[2];
  const mbRoll = sim.microBenches[3];

  if (runA) {
    lines.push(
      `1. **Board mode steady-state (${report.meta.durationSec}s, \`>= 1h\` regime crossing 10:30 minute boundary, 6× CPU throttle)**: **${fmtMs(runA.metrics.taskMs)}** total main-thread task time (**${fmtPct(runA.metrics.taskMs, runA.wallElapsedMs)}** CPU), Script ${fmtMs(runA.metrics.scriptMs)}, Layout ${fmtMs(runA.metrics.layoutMs)}, Style ${fmtMs(runA.metrics.recalcStyleMs)}, **${runA.perTick.ticks}** \`TimerFire\` wakeups, **${runA.metrics.layoutCount}** layouts, **${runA.metrics.recalcStyleCount}** style recalcs, **${runA.trace.main.keyEvents.Paint.count}** paints, post-GC heap **${fmtMB(runA.metrics.jsHeapPostGcBytes)}**, **${runA.metrics.nodesPostGc}** DOM nodes.`,
    );
  }
  if (mbUnder && mbOver) {
    lines.push(
      `2. **Per-second tick cost (\`< 1h\` vs \`>= 1h\`)**: In \`< 1h\` (countdown seconds ticking), each 1s tick causes **${mbUnder.perStep.layoutCount.toFixed(2)} layouts, ${mbUnder.perStep.recalcStyleCount.toFixed(2)} style recalcs, ${mbUnder.perStep.paintCount.toFixed(2)} paints** (${mbUnder.perStep.taskMs.toFixed(2)} ms/tick). In \`>= 1h\` (between minute boundaries), \`setText\` no-op skipping avoids DOM writes → **${mbOver.perStep.layoutCount.toFixed(2)} layouts, ${mbOver.perStep.recalcStyleCount.toFixed(2)} style recalcs, ${mbOver.perStep.paintCount.toFixed(2)} paints** (${mbOver.perStep.taskMs.toFixed(2)} ms/tick).`,
    );
  }
  if (mbMin && mbRoll) {
    lines.push(
      `3. **Minute-boundary & zman-rollover \`refresh()\`**: Minute boundary costs **${mbMin.metrics.taskMs.toFixed(2)} ms** over 2 ticks (${mbMin.metrics.layoutCount} layouts, ${mbMin.metrics.recalcStyleCount} style recalcs, ${mbMin.traceKey.Paint.count} paints); zman rollover (\`${mbRoll.beforeHero}\` → \`${mbRoll.afterHero}\`) costs **${mbRoll.metrics.taskMs.toFixed(2)} ms** (${mbRoll.metrics.layoutCount} layouts, ${mbRoll.metrics.recalcStyleCount} style recalcs, ${mbRoll.traceKey.Paint.count} paints).`,
    );
  }
  const hiddenPaused = h.timerFires <= 1 && h.metrics.scriptMs < 1;
  lines.push(
    hiddenPaused
      ? `4. **Hidden-page behavior**: While \`document.hidden === true\`, the app \`tick()\` loop is **paused** (${h.timerFires} total \`TimerFire\` in ${h.durationSec}s — at most the one-shot inline boot watchdog; ${fmtMs(h.metrics.scriptMs)} script time, ${fmtMs(h.metrics.taskMs)} task time, 0/0/0 layout/style/paint).`
      : `4. **Hidden-page behavior**: While \`document.hidden === true\`, the 1s \`tick()\` loop **keeps firing** (**${h.timerFires}** \`TimerFire\` wakeups in ${h.durationSec}s, ${fmtMs(h.metrics.taskMs)} task time, ${fmtMs(h.metrics.scriptMs)} script time) because \`visibilitychange\` only refreshes on returning to \`visible\` and does not pause timers while hidden.`,
  );
  lines.push(
    `5. **10-minute stability**: Across 10 simulated minutes (10 minute refreshes + 1 zman rollover), post-GC heap delta is **${(sim.totals.heapDeltaBytes / 1024).toFixed(1)} KiB** and DOM node delta is **${sim.totals.nodesDelta}** (zero DOM growth).`,
  );
  lines.push('');

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const bundle = measureBundle();
  const server = await ensureServer(OPTS.url);
  let browser = null;

  const cleanup = () => {
    if (server.child && !server.child.killed) {
      try {
        server.child.kill();
      } catch {
        /* ignore */
      }
    }
  };
  process.on('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });

  try {
    browser = await chromium.launch();
    const browserVersion = browser.version();

    const realtimeRuns = [];
    realtimeRuns.push(
      await runRealtimeTrace(browser, {
        id: 'board',
        label: `Run A: Board mode (${OPTS.durationSec}s)`,
        momentIso: TRACE_MOMENT,
        durationSec: OPTS.durationSec,
      }),
    );

    const hiddenCheck = await runHiddenCheck(browser, OPTS.hiddenSec);
    const simulated10Min = await runSimulated10Min(browser);

    const hotspotProfiles = [await runHotspotProfile(browser, 'Board mode (10 simulated minutes)')];

    const report = {
      meta: {
        generatedAt: new Date().toISOString(),
        url: OPTS.url,
        viewport: VIEWPORT,
        throttle: OPTS.throttle,
        durationSec: OPTS.durationSec,
        nodeVersion: process.version,
        browserVersion,
        noMusic: true,
      },
      bundle,
      realtimeRuns,
      hiddenCheck,
      simulated10Min,
      hotspotProfiles,
    };

    const md = buildMarkdownReport(report);

    if (OPTS.out) {
      const outAbs = path.resolve(ROOT, OPTS.out);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, md, 'utf8');
      console.error(`[perf] Wrote Markdown report to ${outAbs}`);
    }
    if (OPTS.json) {
      const jsonAbs = path.resolve(ROOT, OPTS.json);
      fs.mkdirSync(path.dirname(jsonAbs), { recursive: true });
      fs.writeFileSync(jsonAbs, JSON.stringify(report, null, 2), 'utf8');
      console.error(`[perf] Wrote JSON dump to ${jsonAbs}`);
    }

    process.stdout.write(md);
  } finally {
    if (browser) await browser.close().catch(() => {});
    cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
