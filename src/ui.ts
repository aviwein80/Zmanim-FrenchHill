import { arcPoint } from './arc';
import { hebrewDayMonth, type HeaderInfo } from './calendar';
import { WEATHER_STALE_MS } from './config';
import { PRESETS, type BoardLocation } from './location';
import type { SearchResult } from './lookup';
import { settingValue, type ArcPlacement, type Settings } from './settings';
import type { SkyPhase } from './sky';
import { countdownKey, formatCountdown, formatGregorian, formatShortDay, formatTime, type TimeFormat, type YMD } from './time';
import { describeWeather, type WeatherData } from './weather';
import { LIST_LINES, roundToMinute, type BoardState, type RollingList, type SolarWindow, type Zman } from './zmanim';

/** Arc geometry in SVG user units (viewBox 0 0 200 116). */
export const ARC_CX = 100;
export const ARC_CY = 100;
export const ARC_R = 84;

/** UP NEXT progress bar resolution: 200 steps (0.5 %), transform strings built once, lazily. */
export const BAR_STEPS = 200;
const barTransforms: string[] = [];
function barTransform(step: number): string {
  let t = barTransforms[step];
  if (t === undefined) {
    t = `scaleX(${(step / BAR_STEPS).toFixed(3)})`;
    barTransforms[step] = t;
  }
  return t;
}

/** The header shows the city in a small second line; keep it from crowding 800×480. */
export function shortCity(name: string, max = 18): string {
  return name.length <= max ? name : `${name.slice(0, max - 1).trimEnd()}…`;
}

/** Arc fill: the area under the arc from the left horizon up to the body. */
function arcFillPath(x: number, y: number, progress: number): string {
  if (progress <= 0) return `M${ARC_CX - ARC_R} ${ARC_CY}Z`;
  return `M${ARC_CX - ARC_R} ${ARC_CY}A${ARC_R} ${ARC_R} 0 0 1 ${x} ${y}L${x} ${ARC_CY}Z`;
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

/** Only touch the DOM when the value actually changes. */
function setText(el: Element, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

interface TimeEl {
  main: HTMLElement;
  suf: HTMLElement;
}

function timeEl(host: HTMLElement): TimeEl {
  return { main: host.querySelector('.t-main')!, suf: host.querySelector('.t-suf')! };
}

function setTime(t: TimeEl, instant: number, fmt: TimeFormat): void {
  const f = formatTime(instant, fmt);
  setText(t.main, f.main);
  setText(t.suf, f.suffix);
}

interface RowRefs {
  li: HTMLLIElement;
  en: HTMLElement;
  q: HTMLElement;
  time: TimeEl;
  /** Secondary opinion ("72 min 8:26"), hidden on rows without one */
  alt: HTMLElement;
  altQ: HTMLElement;
  altTime: HTMLElement;
}

interface AltRefs {
  box: HTMLElement;
  label: HTMLElement;
  time: TimeEl;
}

function altRefs(id: string): AltRefs {
  const box = $(id);
  return { box, label: box.querySelector('.alt-l')!, time: timeEl(box) };
}

/** Show (or hide) the secondary opinion line of the hero / overlay. */
function setAlt(a: AltRefs, z: Zman, fmt: TimeFormat): void {
  const alt = z.alt;
  a.box.hidden = alt === null;
  if (!alt) return;
  setText(a.label, alt.label);
  setTime(a.time, alt.time, fmt);
}

/**
 * Owns every DOM node of the board. Nodes are created exactly once (in the constructor);
 * afterwards renderers only mutate text, attributes and classes.
 */
export class BoardUI {
  readonly root = document.documentElement;
  readonly list = $('list') as HTMLOListElement;
  readonly hero = $('hero');
  readonly overlay = $('overlay');
  readonly settingsPanel = $('settings');
  readonly settingsBtn = $('settings-btn');

  private readonly clock = timeEl($('clock'));
  private readonly hebHe = $('heb-he');
  private readonly hebEn = $('heb-en');
  private readonly gregDay = $('greg-day');
  private readonly gregDate = $('greg-date');
  private readonly parshaEn = $('parsha-en');
  private readonly parshaSub = $('parsha-sub');

  private readonly wx = $('wx');
  private readonly wxIcon = this.wx.querySelector('.wx-icon')!;
  private readonly wxUse = $('wx-use');
  private readonly wxTemp = $('wx-temp');
  private readonly wxAge = $('wx-age');
  private readonly city = $('city');

  private readonly heroTomorrow = $('hero-tomorrow');
  private readonly heroName = $('hero-name');
  private readonly heroQ = $('hero-q');
  private readonly heroHe = $('hero-he');
  private readonly heroTime = timeEl($('hero-time'));
  private readonly heroCd = $('hero-cd');
  private heroCdKey = 0;
  private readonly heroBar = $('hero-bar');
  private heroBarStep = -1;
  private ovRelKey = 0;
  private readonly heroAlt = altRefs('hero-alt');

  private readonly arcSvg = $('arc');
  private readonly arcBody = $('arc-body');
  private readonly arcTrail = $('arc-trail');
  private readonly arcFill = $('arc-fill');
  private readonly arcLeft = $('arc-left');
  private readonly arcRight = $('arc-right');

  private readonly ovName = $('ov-name');
  private readonly ovQ = $('ov-q');
  private readonly ovHe = $('ov-he');
  private readonly ovTime = timeEl($('ov-time'));
  private readonly ovRelLabel = $('ov-rel-label');
  private readonly ovRel = $('ov-rel');
  private readonly ovDay = $('ov-day');
  private readonly ovDate = $('ov-date');
  private readonly ovAlt = altRefs('ov-alt');

  private readonly settingsStatus = $('settings-status');
  readonly locSelect = $('loc-preset') as HTMLSelectElement;
  readonly locGeo = $('loc-geo') as HTMLButtonElement;
  readonly locForm = $('loc-search') as HTMLFormElement;
  readonly locInput = $('loc-q') as HTMLInputElement;
  readonly locResults = $('loc-results');
  private readonly locName = $('loc-name');
  private readonly locMeta = $('loc-meta');
  private readonly locMsg = $('loc-msg');
  private readonly resultBtns: { btn: HTMLButtonElement; name: HTMLElement; sub: HTMLElement }[] = [];

  /** One slot per line; which zman a slot shows changes as the list rolls on. */
  private readonly rows: RowRefs[] = [];
  private readonly dayLine: HTMLLIElement;
  private readonly dayLineDate: HTMLElement;
  private readonly dayLineHeb: HTMLElement;
  /** What the list shows now (row i = the i-th of today + tomorrow). */
  private shown: RollingList | null = null;
  /** The zman currently enlarged in the overlay (null when closed). */
  overlayZman: Zman | null = null;

  constructor() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < LIST_LINES; i++) {
      const li = document.createElement('li');
      li.className = 'row';
      li.dataset.i = String(i);
      li.style.order = String(2 * i + 1); // the even numbers in between are for the divider
      li.hidden = true;
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.innerHTML =
        '<span class="row-name"><span class="row-en"></span><span class="row-q"></span></span>' +
        '<span class="row-time"><span class="row-alt" hidden><span class="alt-q"></span> <span class="alt-t"></span></span>' +
        '<span class="t-main"></span><span class="t-suf"></span></span>';
      this.rows.push({
        li,
        en: li.querySelector<HTMLElement>('.row-en')!,
        q: li.querySelector<HTMLElement>('.row-q')!,
        time: timeEl(li.querySelector<HTMLElement>('.row-time')!),
        alt: li.querySelector<HTMLElement>('.row-alt')!,
        altQ: li.querySelector<HTMLElement>('.alt-q')!,
        altTime: li.querySelector<HTMLElement>('.alt-t')!,
      });
      frag.appendChild(li);
    }
    this.dayLine = document.createElement('li');
    this.dayLine.className = 'day-line';
    this.dayLine.hidden = true;
    this.dayLine.innerHTML = '<span class="day-name">Tomorrow</span><span class="day-date"></span><span class="day-heb" dir="rtl" lang="he"></span>';
    this.dayLineDate = this.dayLine.querySelector<HTMLElement>('.day-date')!;
    this.dayLineHeb = this.dayLine.querySelector<HTMLElement>('.day-heb')!;
    frag.appendChild(this.dayLine);
    this.list.appendChild(frag);

    // Location picker: the preset <select> and the six search-result buttons, built once.
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = 'Choose a built-in city…';
    this.locSelect.appendChild(ph);
    let group: HTMLOptGroupElement | null = null;
    PRESETS.forEach((p, i) => {
      const label = p.il ? 'Israel' : 'Around the world';
      if (!group || group.label !== label) {
        group = document.createElement('optgroup');
        group.label = label;
        this.locSelect.appendChild(group);
      }
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = p.region === 'Israel' ? p.name : `${p.name} — ${p.region}`;
      group.appendChild(opt);
    });
    for (let i = 0; i < 6; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'loc-result';
      btn.dataset.i = String(i);
      btn.hidden = true;
      btn.innerHTML = '<span class="r-name"></span><span class="r-sub"></span>';
      this.resultBtns.push({ btn, name: btn.querySelector<HTMLElement>('.r-name')!, sub: btn.querySelector<HTMLElement>('.r-sub')! });
      this.locResults.appendChild(btn);
    }
  }

  /** The zman of the list row under an event target, and whose day it is. */
  rowFromEvent(target: EventTarget | null): { zman: Zman; tomorrow: YMD | null } | null {
    const li = target instanceof Element ? target.closest<HTMLElement>('.row') : null;
    if (!li || !this.shown) return null;
    const { today, tomorrow, tomorrowYmd } = this.shown;
    const i = Number(li.dataset.i);
    if (i < today.length) return { zman: today[i], tomorrow: null };
    const zman = tomorrow[i - today.length];
    return zman ? { zman, tomorrow: tomorrowYmd } : null;
  }

  renderClock(now: number, fmt: TimeFormat): void {
    setTime(this.clock, now, fmt);
  }

  renderHeader(info: HeaderInfo, now: number): void {
    setText(this.hebHe, info.hebrewHe);
    setText(this.hebEn, info.hebrewEn);
    const g = formatGregorian(now);
    setText(this.gregDay, g.weekday);
    setText(this.gregDate, g.date);
    setText(this.parshaEn, info.parshaEn);
    setText(this.parshaSub, info.holiday || info.parshaHe);
    this.parshaSub.classList.toggle('is-holiday', info.holiday !== '');
    setAttr(this.parshaSub, 'dir', info.holiday ? 'ltr' : 'rtl');
  }

  /** Today's upcoming zmanim, the "Tomorrow" divider, tomorrow's first ones. The next zman is always on top. */
  renderList(list: RollingList, fmt: TimeFormat): void {
    this.shown = list;
    const n = list.today.length;
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i];
      const z = i < n ? list.today[i] : list.tomorrow[i - n];
      row.li.hidden = !z;
      if (!z) continue;
      setAttr(row.li, 'data-id', z.id);
      setAttr(row.li, 'data-day', i < n ? 'today' : 'tomorrow');
      setText(row.en, z.en);
      setText(row.q, z.q);
      setTime(row.time, z.time, fmt);
      row.alt.hidden = z.alt === null;
      if (z.alt) {
        // Compact: no AM/PM here (always the same half of the day as the main time).
        setText(row.altQ, z.alt.q);
        setText(row.altTime, formatTime(z.alt.time, fmt).main);
      }
      row.li.classList.toggle('is-next', i === 0);
    }
    const divider = list.tomorrow.length > 0;
    this.dayLine.hidden = !divider;
    if (divider) {
      const order = String(2 * n);
      if (this.dayLine.style.order !== order) this.dayLine.style.order = order;
      setText(this.dayLineDate, formatShortDay(list.tomorrowYmd));
      setText(this.dayLineHeb, hebrewDayMonth(list.tomorrowYmd));
    }
    setAttr(this.list, 'data-count', String(n + list.tomorrow.length + (divider ? 1 : 0)));
  }

  renderHero(state: BoardState, fmt: TimeFormat): void {
    const z = state.next;
    this.heroTomorrow.hidden = !state.isTomorrow;
    setText(this.heroName, z.en);
    setText(this.heroQ, z.q);
    setText(this.heroHe, z.he);
    setTime(this.heroTime, z.time, fmt);
    setAlt(this.heroAlt, z, fmt);
  }

  /** Countdown text + UP NEXT progress bar (transform only, no transition). */
  renderCountdown(state: BoardState, now: number, progress: number): void {
    const rem = state.next.time - now;
    const key = countdownKey(rem);
    if (key !== this.heroCdKey) {
      this.heroCdKey = key;
      setText(this.heroCd, formatCountdown(rem));
    }
    const step = Math.round(progress * BAR_STEPS);
    if (step !== this.heroBarStep) {
      this.heroBarStep = step;
      this.heroBar.style.transform = barTransform(step);
    }
    if (this.overlayZman) this.renderOverlayRel(this.overlayZman, now);
  }

  setArcPlacement(p: ArcPlacement): void {
    if (this.root.dataset.arc !== p) this.root.dataset.arc = p;
  }

  renderArc(win: SolarWindow, progress: number, fmt: TimeFormat): void {
    const pt = arcPoint(progress, ARC_CX, ARC_CY, ARC_R);
    setAttr(this.arcBody, 'transform', `translate(${pt.x} ${pt.y})`);
    setAttr(this.arcTrail, 'stroke-dasharray', `${(progress * 100).toFixed(2)} 100`);
    setAttr(this.arcFill, 'd', arcFillPath(pt.x, pt.y, progress));
    this.arcSvg.classList.toggle('is-night', win.mode === 'night');
    // Label with the same stringent rounding as the list: Netz rounds up, Shkiah rounds down.
    const day = win.mode === 'day';
    const left = formatTime(roundToMinute(win.start, day ? 'up' : 'down'), fmt);
    const right = formatTime(roundToMinute(win.end, day ? 'down' : 'up'), fmt);
    setText(this.arcLeft, `${left.main}${left.suffix ? ' ' + left.suffix : ''}`);
    setText(this.arcRight, `${right.main}${right.suffix ? ' ' + right.suffix : ''}`);
    setAttr(this.arcSvg, 'data-progress', progress.toFixed(4));
  }

  /** Base theme + (auto mode only) the sky phase tint. Touches the DOM only on a change. */
  applyTheme(theme: 'light' | 'dark', sky: SkyPhase | null): void {
    if (this.root.dataset.theme !== theme) this.root.dataset.theme = theme;
    if (sky) {
      if (this.root.dataset.sky !== sky) this.root.dataset.sky = sky;
    } else if (this.root.hasAttribute('data-sky')) {
      this.root.removeAttribute('data-sky');
    }
  }

  renderCity(name: string): void {
    setText(this.city, shortCity(name));
    setAttr(this.city, 'title', name);
  }

  renderWeather(w: WeatherData | null, now: number): void {
    if (!w) {
      setText(this.wxTemp, '—');
      setText(this.wxAge, navigator.onLine ? '' : 'Offline');
      setAttr(this.wxUse, 'href', '#wx-cloud');
      setAttr(this.wxIcon, 'aria-label', 'Weather unavailable');
      this.wx.classList.add('is-stale');
      return;
    }
    const look = describeWeather(w.code, w.isDay);
    setAttr(this.wxUse, 'href', `#wx-${look.icon}`);
    setAttr(this.wxIcon, 'aria-label', look.label);
    setText(this.wxTemp, `${Math.round(w.temp)}°`);
    // A future timestamp means the clock was corrected after saving: treat as stale, not fresh.
    const age = now - w.at;
    const stale = age < 0 || age > WEATHER_STALE_MS;
    setText(this.wxAge, stale ? (age < 0 ? 'cached' : `${Math.max(1, Math.round(age / 3_600_000))}h ago`) : '');
    this.wx.classList.toggle('is-stale', stale);
  }

  /** `tomorrow`: the date when the zman is tomorrow's, else null. */
  openOverlay(z: Zman, tomorrow: YMD | null, now: number, fmt: TimeFormat): void {
    this.overlayZman = z;
    this.ovRelKey = 0;
    setText(this.ovName, z.en);
    setText(this.ovQ, z.q);
    setText(this.ovHe, z.he);
    setTime(this.ovTime, z.time, fmt);
    setAlt(this.ovAlt, z, fmt);
    setText(this.ovDay, tomorrow ? 'Tomorrow' : 'Today');
    setText(this.ovDate, tomorrow ? formatShortDay(tomorrow) : '');
    this.ovDay.classList.toggle('is-tomorrow', tomorrow !== null);
    this.renderOverlayRel(z, now);
    this.overlay.hidden = false;
  }

  closeOverlay(): void {
    this.overlayZman = null;
    this.ovRelKey = 0;
    this.overlay.hidden = true;
  }

  private renderOverlayRel(z: Zman, now: number): void {
    const ms = z.time - now;
    const future = ms > 0;
    const key = (future ? 1 : -1) * Math.abs(countdownKey(ms));
    if (key === this.ovRelKey) return;
    this.ovRelKey = key;
    setText(this.ovRelLabel, future ? 'In' : 'Passed');
    setText(this.ovRel, future ? formatCountdown(ms) : `${formatCountdown(ms)} ago`);
    this.overlay.classList.toggle('is-past', !future);
  }

  renderSettings(s: Settings, status: string): void {
    for (const seg of this.settingsPanel.querySelectorAll<HTMLElement>('.seg')) {
      const current = settingValue(s, seg.dataset.setting as keyof Settings);
      for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) {
        setAttr(b, 'aria-pressed', String(b.dataset.value === current));
      }
    }
    setText(this.settingsStatus, status);
  }

  /** Current location line + the matching preset (if any) in the picker. */
  renderLocation(loc: BoardLocation): void {
    setText(this.locName, loc.name);
    setText(this.locMeta, `${loc.il ? 'Israel' : 'Diaspora'} calendar · ${loc.tzid.replace(/_/g, ' ')}`);
    const i = PRESETS.findIndex((p) => p.name === loc.name && p.lat === loc.lat && p.lon === loc.lon);
    const value = i >= 0 ? String(i) : '';
    if (this.locSelect.value !== value) this.locSelect.value = value;
    this.renderCity(loc.name);
  }

  /** One calm line under the search box ('' clears it). */
  setLocationMessage(text: string, isError = false): void {
    setText(this.locMsg, text);
    this.locMsg.classList.toggle('is-error', isError);
  }

  setGeoBusy(busy: boolean): void {
    this.locGeo.disabled = busy;
    setText(this.locGeo, busy ? 'Finding your location…' : 'Use my current location');
  }

  renderSearchResults(results: readonly SearchResult[]): void {
    for (let i = 0; i < this.resultBtns.length; i++) {
      const r = results[i];
      const refs = this.resultBtns[i];
      refs.btn.hidden = !r;
      if (!r) continue;
      setText(refs.name, r.name);
      setText(refs.sub, r.sub);
    }
  }

  resultIndexFromEvent(target: EventTarget | null): number | null {
    const btn = target instanceof Element ? target.closest<HTMLElement>('.loc-result') : null;
    return btn ? Number(btn.dataset.i) : null;
  }
}
