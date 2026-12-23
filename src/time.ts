/** A civil calendar date (month is 1–12). */
export interface YMD {
  y: number;
  m: number;
  d: number;
}

export interface ZonedParts extends YMD {
  hour: number;
  minute: number;
}

export type TimeFormat = '12h' | '24h';

export interface FormattedTime {
  main: string;
  suffix: string;
}

interface Formatters {
  parts: Intl.DateTimeFormat;
  h24: Intl.DateTimeFormat;
  h12: Intl.DateTimeFormat;
  weekday: Intl.DateTimeFormat;
  date: Intl.DateTimeFormat;
}

function buildFormatters(timeZone: string): Formatters {
  return {
    parts: new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    }),
    h24: new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    h12: new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }),
    weekday: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }),
    date: new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' }),
  };
}

// Intl formatters are created once per timezone and reused (bounded: a board uses one or two).
const formatterCache = new Map<string, Formatters>();
function formatters(timeZone: string): Formatters {
  let f = formatterCache.get(timeZone);
  if (!f) {
    if (formatterCache.size >= 4) formatterCache.clear();
    f = buildFormatters(timeZone);
    formatterCache.set(timeZone, f);
  }
  return f;
}

/** The board's display timezone (the selected location's), default Asia/Jerusalem. */
let boardTz = 'Asia/Jerusalem';
let active = formatters(boardTz);

/** Switch every displayed time / date to another IANA timezone (called on location change). */
export function setBoardTimeZone(timeZone: string): void {
  if (timeZone === boardTz) return;
  active = formatters(timeZone);
  boardTz = timeZone;
}

export function getBoardTimeZone(): string {
  return boardTz;
}

/** Wall-clock parts of an instant in `timeZone` (default: the board's), independent of the device. */
export function zonedParts(instant: number, timeZone: string = boardTz): ZonedParts {
  const fmt = timeZone === boardTz ? active.parts : formatters(timeZone).parts;
  const out: ZonedParts = { y: 0, m: 0, d: 0, hour: 0, minute: 0 };
  for (const p of fmt.formatToParts(instant)) {
    switch (p.type) {
      case 'year':
        out.y = Number(p.value);
        break;
      case 'month':
        out.m = Number(p.value);
        break;
      case 'day':
        out.d = Number(p.value);
        break;
      case 'hour':
        out.hour = Number(p.value) % 24;
        break;
      case 'minute':
        out.minute = Number(p.value);
        break;
    }
  }
  return out;
}

/** The civil date (in `timeZone`, default the board's) that contains `instant`. */
export function civilDate(instant: number, timeZone: string = boardTz): YMD {
  const p = zonedParts(instant, timeZone);
  return { y: p.y, m: p.m, d: p.d };
}

export function addDays(ymd: YMD, days: number): YMD {
  const t = new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function ymdKey(ymd: YMD): string {
  return `${ymd.y}-${pad2(ymd.m)}-${pad2(ymd.d)}`;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(ymd: YMD): number {
  return new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d)).getUTCDay();
}

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Shabbat'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "24 Dec" */
export const formatDayMonth = (ymd: YMD): string => `${ymd.d} ${MONTH_SHORT[ymd.m - 1]}`;
/** "Thu, 24 Dec" / "Shabbat, 26 Dec": the date next to every "Tomorrow" label. */
export const formatShortDay = (ymd: YMD): string => `${DAY_SHORT[weekday(ymd)]}, ${formatDayMonth(ymd)}`;

/**
 * hebcal reads the *device-local* Y/M/D of a JS Date, so build a local-noon Date whose
 * local calendar date equals the board's civil date (noon avoids any DST edge).
 */
export function ymdToHebcalDate(ymd: YMD): Date {
  return new Date(ymd.y, ymd.m - 1, ymd.d, 12, 0, 0, 0);
}

export function formatTime(instant: number, format: TimeFormat): FormattedTime {
  if (format === '24h') return { main: active.h24.format(instant), suffix: '' };
  let hour = '';
  let minute = '';
  let period = '';
  for (const p of active.h12.formatToParts(instant)) {
    if (p.type === 'hour') hour = p.value;
    else if (p.type === 'minute') minute = p.value;
    else if (p.type === 'dayPeriod') period = p.value.toUpperCase();
  }
  return { main: `${hour}:${minute}`, suffix: period };
}

export function formatTimeString(instant: number, format: TimeFormat): string {
  const t = formatTime(instant, format);
  return t.suffix ? `${t.main} ${t.suffix}` : t.main;
}

/**
 * Like formatTime, but in an explicit timezone (a shul's own, which can differ from the board's
 * when another city is selected). Uses the same cached formatters.
 */
export function formatTimeIn(instant: number, format: TimeFormat, timeZone: string): FormattedTime {
  if (timeZone === boardTz) return formatTime(instant, format);
  const f = formatters(timeZone);
  if (format === '24h') return { main: f.h24.format(instant), suffix: '' };
  let hour = '';
  let minute = '';
  let period = '';
  for (const p of f.h12.formatToParts(instant)) {
    if (p.type === 'hour') hour = p.value;
    else if (p.type === 'minute') minute = p.value;
    else if (p.type === 'dayPeriod') period = p.value.toUpperCase();
  }
  return { main: `${hour}:${minute}`, suffix: period };
}

/** A printed wall-clock time ("09:30") in the board's format: "9:30 AM" / "09:30". */
export function formatClock(hhmm: string, format: TimeFormat): string {
  if (format === '24h') return hhmm;
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}${hhmm.slice(2)}\u00A0${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * The instant at which the wall clock in `timeZone` reads `hour:minute` on `ymd` (DST-safe:
 * two correction passes cover any offset change).
 */
export function zonedInstant(ymd: YMD, hour: number, minute: number, timeZone: string): number {
  const target = Date.UTC(ymd.y, ymd.m - 1, ymd.d, hour, minute);
  let t = target;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(t, timeZone);
    t += target - Date.UTC(p.y, p.m - 1, p.d, p.hour, p.minute);
  }
  return t;
}

/**
 * Minute-resolution countdown for minyanim: "1h 12m" / "12m" (rounded up, so it never says
 * "0m" before the time). Changes only on minute boundaries, which are refresh boundaries.
 */
export function formatCountdownMinutes(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 60_000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function formatGregorian(instant: number): { weekday: string; date: string } {
  return { weekday: active.weekday.format(instant), date: active.date.format(instant) };
}

/**
 * Human-readable countdown / elapsed text (never colon "22:59" form):
 *   >= 1 h  → "1h 22m"   (no seconds)
 *   >= 1 m  → "22m 59s"
 *   <  1 m  → "45s"
 * Future spans (ms >= 0) round seconds *up* so a countdown reaches "0s" exactly at the zman;
 * elapsed spans (ms < 0) round down. The caller adds the "in" / "ago" wording.
 */
export function formatCountdown(ms: number): string {
  const total = ms >= 0 ? Math.ceil(ms / 1000) : Math.floor(-ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/**
 * Integer key that changes if and only if `formatCountdown(ms)` produces a different string
 * (or flips future/past): minute-level at >= 1 h, second-level under 1 h.
 */
export function countdownKey(ms: number): number {
  const future = ms >= 0;
  const total = future ? Math.ceil(ms / 1000) : Math.floor(-ms / 1000);
  const bucket = total >= 3600 ? 3600 + Math.floor(total / 60) : total;
  return future ? bucket + 1 : -(bucket + 1);
}

export interface TickScheduleInput {
  now: number;
  nextRefreshAt: number;
  /** Target instants (ms) of visible second-by-second countdowns (hero, open overlay). NaN ignored. */
  countdownTargets: readonly number[];
  /** Optional hero progress-bar window when the bar is visible. */
  bar?: { prevTime: number; nextTime: number; steps: number };
}

const HOUR_MS = 3_600_000;

/**
 * Delay (ms) until the next moment anything visible on the board can change:
 * - Every wall-clock second (+20 ms) while any visible countdown is <= 1 h away.
 * - Otherwise the earliest of `nextRefreshAt`, the next >= 1 h countdown minute change,
 *   and (when the progress bar is visible) the next discrete progress-bar step.
 */
export function nextTickDelay({ now, nextRefreshAt, countdownTargets, bar }: TickScheduleInput): number {
  const nextSecond = now - (now % 1000) + 1000;
  if (nextRefreshAt <= now) return nextSecond - now + 20;

  let wakeAt = nextRefreshAt;

  for (let i = 0; i < countdownTargets.length; i++) {
    const target = countdownTargets[i];
    if (!Number.isFinite(target)) continue;
    const rem = target - now;
    if (rem >= 0) {
      if (rem <= HOUR_MS) return nextSecond - now + 20;
      const total = Math.ceil(rem / 1000);
      const curMin = Math.floor(total / 60);
      // formatCountdown drops to (curMin - 1) as soon as ceil(rem / 1000) <= curMin * 60 - 1.
      const changeAt = target - (curMin * 60 - 1) * 1000;
      if (changeAt > now && changeAt < wakeAt) wakeAt = changeAt;
      else if (changeAt <= now) return nextSecond - now + 20;
    } else {
      const elapsed = -rem;
      if (elapsed < HOUR_MS) return nextSecond - now + 20;
      const curMin = Math.floor(Math.floor(elapsed / 1000) / 60);
      const changeAt = target + (curMin + 1) * 60_000;
      if (changeAt > now && changeAt < wakeAt) wakeAt = changeAt;
      else if (changeAt <= now) return nextSecond - now + 20;
    }
  }

  if (bar) {
    const span = bar.nextTime - bar.prevTime;
    if (span > 0) {
      const progress = Math.max(0, Math.min(1, (now - bar.prevTime) / span));
      const step = Math.round(progress * bar.steps);
      if (step < bar.steps) {
        const barAt = bar.prevTime + Math.ceil(((step + 0.5) / bar.steps) * span);
        if (barAt > now && barAt < wakeAt) wakeAt = barAt;
        else if (barAt <= now && nextSecond < wakeAt) wakeAt = nextSecond;
      }
    }
  }

  return Math.max(20, wakeAt - now + 20);
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
