import './polyfills'; // must stay first: patches built-ins before @hebcal/core runs
import './style.css';
import { AnnouncementStrip } from './announcements-ui';
import { arcProgress } from './arc';
import { EMPTY_HEADER, getHeaderInfo, type HeaderInfo } from './calendar';
import { DAILY_RELOAD_HOUR, DAILY_RELOAD_MIN_UPTIME_MS, OVERLAY_MS, SETTINGS_IDLE_MS, SHUL_OVERLAY_MS } from './config';
import { PRESETS, loadLocation, saveLocation, toLocation, type BoardLocation } from './location';
import { LocationLookup, LookupError, type SearchResult } from './lookup';
import { PhotoView } from './photo-view';
import { loadSettings, parseSettings, saveSettings, withSetting, type Settings } from './settings';
import { getShulCard, getShulOverlay, visibleAnnouncements } from './shul';
import { ShulService } from './shul-service';
import { CARD_ROWS, ShulUI } from './shul-ui';
import { phaseTheme, skyPhase } from './sky';
import { registerServiceWorker } from './sw-register';
import { nextTickDelay, setBoardTimeZone, zonedParts, type YMD } from './time';
import { BAR_STEPS, BoardUI } from './ui';
import { WakeLockKeeper } from './wakelock';
import { WeatherService } from './weather';
import { DayCache, getBoardState, getRollingList, getSolarWindow, makePlace, zmanProgress, type BoardState, type Zman } from './zmanim';

// Tells the inline "browser too old" watchdog in index.html that the module ran.
(window as { __zbBoot?: boolean }).__zbBoot = true;
document.querySelector('.too-old')?.remove(); // in case the watchdog fired on a very slow start

// ---------------------------------------------------------------------------
// Clock. `?at=<ISO date>` simulates another moment (testing only); time keeps running from it.
// ---------------------------------------------------------------------------
const atParam = new URLSearchParams(location.search).get('at');
const parsedAt = atParam ? Date.parse(atParam) : NaN;
const clockOffset = Number.isFinite(parsedAt) ? parsedAt - Date.now() : 0;
const clock = (): number => Date.now() + clockOffset;
const startedAt = Date.now();

// ---------------------------------------------------------------------------
// State (all singletons; nothing here grows over time)
// ---------------------------------------------------------------------------
let place: BoardLocation = loadLocation();
let settings: Settings = loadSettings(place.defaultCandleOffset);
setBoardTimeZone(place.tzid); // every displayed time follows the chosen city, not the device
const nightOpts = (s: Settings) => ({ rabbeinuTam: s.rabbeinuTam, chatzotLayla: s.chatzotLayla });
const cache = new DayCache(settings.candleMins, makePlace(place), nightOpts(settings));
const ui = new BoardUI();
const wakeLock = new WakeLockKeeper();
// Weather age is measured in real time (not the simulated `?at=` clock).
const weather = new WeatherService(place, (w) => ui.renderWeather(w, Date.now()));
const lookup = new LocationLookup();
const shulUi = new ShulUI();
const strip = new AnnouncementStrip();
const photo = new PhotoView();
// Ohel Shmuel times (public/shuls/, precached by the SW): re-render once they arrive.
const shul = new ShulService(import.meta.env.BASE_URL, () => forceRefresh());
/** Latest search results (at most 6), replaced on each search. */
let searchResults: SearchResult[] = [];

let state: BoardState | null = null;
let nextRefreshAt = 0;
let lastTickAt = 0;
let lastReloadCheckMin = -1;
let headerKey = '';
let tickTimer: ReturnType<typeof setTimeout> | undefined;
let overlayTimer: ReturnType<typeof setTimeout> | undefined;
let settingsTimer: ReturnType<typeof setTimeout> | undefined;
let shulOverlayTimer: ReturnType<typeof setTimeout> | undefined;
/** Something is open on top of the board: no reload now. */
const isBusy = (): boolean => ui.overlayZman !== null || shulUi.overlayOpen || photo.isOpen || !ui.settingsPanel.hidden;

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Full refresh: runs at minute boundaries, when a zman passes, and on setting changes. */
function refresh(now: number): void {
  const fmt = settings.timeFormat;
  const s = getBoardState(now, cache);
  state = s;

  const win = settings.arc !== 'off' ? getSolarWindow(now, cache) : null;

  // Header (recomputed only when the civil day or the Shkiah side changes)
  const afterShkiah = now >= s.today.shkiah;
  const key = `${s.today.key}|${afterShkiah}`;
  if (key !== headerKey) {
    headerKey = key;
    // Fail soft: a hebcal render error must not blank the clock, list and hero below.
    let info: HeaderInfo;
    try {
      info = getHeaderInfo(s.today.ymd, afterShkiah, cache.place.il);
    } catch (err) {
      console.error(err);
      info = EMPTY_HEADER;
    }
    ui.renderHeader(info, now);
  }
  ui.renderClock(now, fmt);
  ui.renderList(getRollingList(now, cache), fmt);
  ui.renderHero(s, fmt);
  if (win) ui.renderArc(win, arcProgress(now, win.start, win.mid, win.end), fmt);
  if (settings.theme === 'auto') {
    // Five-phase sky tint from today's own zmanim; changes only at those zmanim.
    const phase = skyPhase(now, s.today.sky);
    ui.applyTheme(phaseTheme(phase), phase);
  } else {
    ui.applyTheme(settings.theme, null);
  }
  ui.renderWeather(weather.current, Date.now());
  wakeLock.ensure();

  // Next full refresh: the next minute boundary, the next zman, or the next Netz/Shkiah —
  // whichever comes first. (Minyan times are whole minutes, so minute boundaries cover them.)
  const nextMinute = now - (now % 60_000) + 60_000;
  nextRefreshAt = win ? Math.min(nextMinute, s.next.time, win.end) : Math.min(nextMinute, s.next.time);

  // Last, and fail-soft: a problem with the shul times must never stop the zmanim above.
  try {
    renderShul(now);
  } catch (err) {
    console.error(err);
  }
}

/** Announcements strip, shul card and (when open) the expanded shul card. */
function renderShul(now: number): void {
  const fmt = settings.timeFormat;
  const st = shul.state;
  if (st.status !== 'ready') {
    strip.render([], fmt);
    const loading = st.status === 'loading';
    const sub = navigator.onLine ? 'Trying again shortly.' : 'Offline. They load when the connection is back.';
    shulUi.renderCard({ kind: 'msg', title: loading ? 'Loading shul times…' : 'Shul times unavailable', sub: loading ? '' : sub }, now, fmt);
    return;
  }
  const { cache: days } = st;
  const announcements = visibleAnnouncements(days, now);
  strip.render(announcements, fmt);
  // The strip takes one row's height from the card.
  const view = getShulCard(days, now, strip.visible ? CARD_ROWS - 1 : CARD_ROWS);
  shulUi.renderCard({ kind: 'view', file: days.file, view }, now, fmt);
  if (shulUi.overlayOpen) shulUi.renderOverlay(days.file, getShulOverlay(days, now), announcements, now, fmt);
}

/**
 * Memory-hygiene safety net for 24/7 uptime: reload once a day in the small hours, but only
 * when a service worker controls the page (so the reload is served from cache, even offline) and
 * nothing is open on top of the board.
 */
function maybeDailyReload(now: number): void {
  if (clockOffset !== 0 || isBusy()) return;
  if (Date.now() - startedAt < DAILY_RELOAD_MIN_UPTIME_MS) return;
  const min = Math.floor(now / 60_000);
  if (min === lastReloadCheckMin) return;
  lastReloadCheckMin = min;
  if (zonedParts(now).hour !== DAILY_RELOAD_HOUR) return;
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
  location.reload();
}

/** Single self-aligning timer: wakes only when a visible countdown, progress-bar step, or minute/zman boundary changes. */
function tick(): void {
  tickTimer = undefined;
  if (document.hidden) return;
  const now = clock();
  try {
    // `now < lastTickAt`: the device clock was set back (NTP/NITZ correction). nextRefreshAt
    // was computed from the old clock, so refresh now instead of freezing until it is reached.
    if (!state || now >= nextRefreshAt || now < lastTickAt) refresh(now);
    if (state) ui.renderCountdown(state, now, zmanProgress(state, now));
  } catch (err) {
    console.error(err);
    nextRefreshAt = 0; // force a clean full refresh next second
  } finally {
    lastTickAt = now;
    // Outside refresh() so that a render error repeating every second cannot block the
    // daily reload that would pick up a fixed deploy.
    try {
      maybeDailyReload(now);
    } catch {
      /* ignore */
    }
    scheduleTick();
  }
}

function scheduleTick(): void {
  clearTimeout(tickTimer);
  if (document.hidden) {
    tickTimer = undefined;
    return;
  }
  const now = clock();
  const delay = state
    ? nextTickDelay({
        now,
        nextRefreshAt,
        countdownTargets: [state.next.time, ui.overlayZman ? ui.overlayZman.time : NaN],
        bar: { prevTime: state.prevTime, nextTime: state.next.time, steps: BAR_STEPS },
      })
    : 1000 - (now % 1000) + 20;
  tickTimer = setTimeout(tick, delay);
}

function forceRefresh(): void {
  nextRefreshAt = 0;
  clearTimeout(tickTimer);
  tickTimer = undefined;
  if (document.hidden) return;
  tick();
}

// ---------------------------------------------------------------------------
// Overlay (tap-to-enlarge)
// ---------------------------------------------------------------------------
function openOverlayFor(row: { zman: Zman; tomorrow: YMD | null } | null): void {
  if (!row) return;
  closeShulOverlay();
  ui.openOverlay(row.zman, row.tomorrow, clock(), settings.timeFormat);
  scheduleTick(); // switch to 1 s ticks immediately if the tapped zman is < 1 h away
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(closeOverlay, OVERLAY_MS);
}

/** The UP NEXT card enlarges the zman it shows. */
function openNextZman(): void {
  if (state) openOverlayFor({ zman: state.next, tomorrow: state.isTomorrow ? state.shown.ymd : null });
}

function closeOverlay(): void {
  clearTimeout(overlayTimer);
  overlayTimer = undefined;
  ui.closeOverlay();
}

/** Tap the shul card: today's and tomorrow's full schedule and every announcement; closes itself after ~18 s. */
function openShulOverlay(): void {
  const st = shul.state;
  if (st.status !== 'ready') return;
  closeOverlay();
  const now = clock();
  shulUi.openOverlay(st.cache.file, getShulOverlay(st.cache, now), visibleAnnouncements(st.cache, now), now, settings.timeFormat);
  armShulOverlayTimer();
}

function armShulOverlayTimer(): void {
  clearTimeout(shulOverlayTimer);
  shulOverlayTimer = setTimeout(closeShulOverlay, SHUL_OVERLAY_MS);
}

/** EN / עב in the expanded card: the announcements in the other language, with the full time to read them. */
function switchAnnouncementLanguage(): void {
  shulUi.toggleLanguage();
  renderShul(clock());
  armShulOverlayTimer();
}

function closeShulOverlay(): void {
  clearTimeout(shulOverlayTimer);
  shulOverlayTimer = undefined;
  shulUi.closeOverlay();
}

/** "View shul photo": the live lobby picture over the whole screen (closes itself after ~30 s). */
function openPhoto(): void {
  const st = shul.state;
  closeShulOverlay();
  photo.open(st.status === 'ready' ? st.cache.file.sourceUrl : '');
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function settingsStatus(): string {
  const parts: string[] = [];
  parts.push(
    wakeLock.supported
      ? wakeLock.active
        ? 'Screen kept awake'
        : 'Wake lock pending'
      : 'Wake lock unsupported — set display sleep to “Never”',
  );
  parts.push(
    'serviceWorker' in navigator && navigator.serviceWorker.controller ? 'Offline ready' : 'Offline cache not active yet',
  );
  return parts.join(' · ');
}

function applySettings(next: Settings): void {
  settings = next;
  saveSettings(next);
  cache.setCandleMins(next.candleMins);
  cache.setNight(nightOpts(next));
  ui.setArcPlacement(next.arc);
  ui.renderSettings(next, settingsStatus());
  forceRefresh();
}

/**
 * Switch the whole board to another city: zmanim, Hebrew date, parsha and Yom Tov (Israel or
 * diaspora), the clock's timezone, candle-lighting default and the location-scoped weather.
 */
function applyLocation(next: BoardLocation): void {
  place = toLocation(next);
  saveLocation(place);
  setBoardTimeZone(place.tzid);
  cache.setPlace(makePlace(place));
  headerKey = ''; // force the header (dates, parsha, holiday) to recompute
  weather.setLocation(place);
  ui.renderLocation(place);
  // The city's own candle-lighting custom becomes the setting; the user can still override it.
  applySettings(parseSettings({ ...settings, candleMins: place.defaultCandleOffset }));
}

function showLookupError(err: unknown): void {
  ui.setLocationMessage(err instanceof LookupError ? err.message : 'Something went wrong — pick a built-in city.', true);
}

async function useMyLocation(): Promise<void> {
  ui.setGeoBusy(true);
  ui.setLocationMessage('');
  try {
    const loc = await lookup.locate();
    if (!loc) return; // superseded by another request
    applyLocation(loc);
    ui.setLocationMessage(`Location set to ${loc.name}.`);
  } catch (err) {
    showLookupError(err);
  } finally {
    ui.setGeoBusy(false);
  }
}

async function searchCities(query: string): Promise<void> {
  searchResults = [];
  ui.renderSearchResults(searchResults);
  if (!navigator.onLine) {
    ui.setLocationMessage('Search needs internet — pick from the built-in list.');
    return;
  }
  ui.setLocationMessage('Searching…');
  try {
    const results = await lookup.search(query);
    if (!results) return;
    searchResults = results;
    ui.renderSearchResults(results);
    ui.setLocationMessage(results.length ? 'Tap a city to use it (saved for offline use).' : 'No cities found — try another spelling.');
  } catch (err) {
    showLookupError(err);
  }
}

/** The sheet covers the hero, so on an unattended board it closes itself when left idle. */
function armSettingsTimer(): void {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(closeSettings, SETTINGS_IDLE_MS);
}

function openSettings(): void {
  closeOverlay();
  closeShulOverlay();
  ui.renderLocation(place);
  ui.setLocationMessage('');
  ui.renderSettings(settings, settingsStatus());
  ui.settingsPanel.hidden = false;
  armSettingsTimer();
}

function closeSettings(): void {
  clearTimeout(settingsTimer);
  settingsTimer = undefined;
  lookup.cancel();
  ui.setGeoBusy(false);
  if (document.activeElement === ui.locInput) ui.locInput.blur(); // drop the on-screen keyboard
  ui.settingsPanel.hidden = true;
}

// ---------------------------------------------------------------------------
// Wiring — every listener is attached exactly once, here.
// ---------------------------------------------------------------------------
ui.list.addEventListener('click', (e) => openOverlayFor(ui.rowFromEvent(e.target)));
ui.hero.addEventListener('click', openNextZman);
ui.overlay.addEventListener('click', closeOverlay);
shulUi.card.addEventListener('click', openShulOverlay);
// The expanded shul card stays open while it is read: only ✕ or a tap outside it closes it.
shulUi.overlay.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest('#sov-photo')) openPhoto();
  else if (e.target.closest('#sov-lang')) switchAnnouncementLanguage();
  else if (e.target === shulUi.overlay || e.target.closest('#sov-close')) closeShulOverlay();
});
ui.settingsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openSettings();
});
ui.settingsPanel.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target === ui.settingsPanel || target.closest('#settings-done')) {
    closeSettings();
    return;
  }
  armSettingsTimer();
  if (target.closest('#loc-geo')) {
    void useMyLocation();
    return;
  }
  const ri = ui.resultIndexFromEvent(target);
  if (ri !== null) {
    const r = searchResults[ri];
    if (r) {
      applyLocation(r.loc);
      ui.setLocationMessage(`Location set to ${r.loc.name}.`);
    }
    return;
  }
  const btn = target.closest<HTMLButtonElement>('.seg button');
  const seg = btn?.closest<HTMLElement>('.seg');
  if (!btn || !seg?.dataset.setting || !btn.dataset.value) return;
  const next = withSetting(settings, seg.dataset.setting, btn.dataset.value);
  if (next) applySettings(next);
});
ui.locSelect.addEventListener('change', () => {
  armSettingsTimer();
  const p = PRESETS[Number(ui.locSelect.value)];
  if (ui.locSelect.value !== '' && p) {
    applyLocation(p);
    ui.setLocationMessage(`Location set to ${p.name}.`);
  }
});
ui.locForm.addEventListener('submit', (e) => {
  e.preventDefault();
  armSettingsTimer();
  void searchCities(ui.locInput.value);
});
// Typing counts as activity: keep the sheet open while the user types.
ui.locInput.addEventListener('input', armSettingsTimer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    photo.close();
    closeShulOverlay();
    closeOverlay();
    closeSettings();
  } else if (e.key === 'Enter' || e.key === ' ') {
    const el = document.activeElement;
    if (el === ui.hero) openNextZman();
    else if (el === shulUi.card) openShulOverlay();
    else openOverlayFor(ui.rowFromEvent(el));
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(tickTimer);
    tickTimer = undefined;
  } else {
    forceRefresh();
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
ui.setArcPlacement(settings.arc);
ui.renderLocation(place);
forceRefresh();
shul.start();
weather.start();
wakeLock.start();
registerServiceWorker(isBusy);
