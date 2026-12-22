import { WEATHER_REFRESH_MS, WEATHER_TIMEOUT_MS } from './config';
import { samePlace, type BoardLocation } from './location';

export interface WeatherData {
  /** °C */
  temp: number;
  /** WMO weather code */
  code: number;
  isDay: boolean;
  /** When it was fetched (ms) */
  at: number;
  /** Where it was fetched for: the cache is only ever shown for this place */
  lat: number;
  lon: number;
}

export type WeatherPlace = Pick<BoardLocation, 'lat' | 'lon' | 'tzid'>;

export const WEATHER_KEY = 'frenchhill-board:weather:v1';

export function weatherUrl(p: WeatherPlace): string {
  return (
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${p.lat.toFixed(4)}&longitude=${p.lon.toFixed(4)}` +
    '&current=temperature_2m,weather_code,is_day' +
    `&timezone=${encodeURIComponent(p.tzid)}`
  );
}

/** Cached weather for `place` only: a reading from another city (or an unscoped old one) is ignored. */
export function loadCachedWeather(place: WeatherPlace): WeatherData | null {
  try {
    const raw = localStorage.getItem(WEATHER_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<WeatherData>;
    if (typeof o.temp !== 'number' || typeof o.code !== 'number' || typeof o.at !== 'number') return null;
    if (typeof o.lat !== 'number' || typeof o.lon !== 'number') return null;
    if (!samePlace({ lat: o.lat, lon: o.lon }, place)) return null;
    return { temp: o.temp, code: o.code, isDay: Boolean(o.isDay), at: o.at, lat: o.lat, lon: o.lon };
  } catch {
    return null;
  }
}

export function saveWeather(w: WeatherData): void {
  try {
    localStorage.setItem(WEATHER_KEY, JSON.stringify(w));
  } catch {
    /* ignore */
  }
}

/** Parse an Open-Meteo `current` response for `place`. */
export function parseOpenMeteo(json: unknown, at: number, place: { lat: number; lon: number }): WeatherData | null {
  const cur = (json as { current?: Record<string, unknown> } | null)?.current;
  if (!cur) return null;
  const temp = Number(cur.temperature_2m);
  const code = Number(cur.weather_code);
  if (!Number.isFinite(temp) || !Number.isFinite(code)) return null;
  return { temp, code, isDay: Number(cur.is_day) === 1, at, lat: place.lat, lon: place.lon };
}

/**
 * Free Open-Meteo weather for the active location, refreshed every 30 min while online. One
 * timer, one in-flight request (aborted on timeout or location change), one `online` listener —
 * nothing accumulates.
 */
export class WeatherService {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: AbortController | null = null;
  private data: WeatherData | null;
  private place: WeatherPlace;
  private url: string;
  private readonly onUpdate: (w: WeatherData | null) => void;

  constructor(place: WeatherPlace, onUpdate: (w: WeatherData | null) => void) {
    this.onUpdate = onUpdate;
    this.place = place;
    this.url = weatherUrl(place);
    this.data = loadCachedWeather(place);
  }

  get current(): WeatherData | null {
    return this.data;
  }

  start(): void {
    this.onUpdate(this.data);
    window.addEventListener('online', this.handleOnline);
    document.addEventListener('visibilitychange', this.handleVisibility);
    if (!document.hidden) this.scheduleNext();
  }

  /** New location: drop the old city's weather at once, then fetch (or use its own cache). */
  setLocation(place: WeatherPlace): void {
    if (samePlace(place, this.place) && place.tzid === this.place.tzid) return;
    this.place = place;
    this.url = weatherUrl(place);
    if (this.inFlight) {
      const ctrl = this.inFlight;
      this.inFlight = null; // detach first: its `finally` must not reschedule over ours
      ctrl.abort();
    }
    this.data = loadCachedWeather(place);
    this.onUpdate(this.data);
    if (!document.hidden) this.scheduleNext();
  }

  private scheduleNext(): void {
    if (document.hidden) return;
    this.schedule(this.isDue() ? 0 : WEATHER_REFRESH_MS - (Date.now() - this.data!.at));
  }

  /** Due when missing, old, or stamped in the future (saved while the clock was fast). */
  private isDue(): boolean {
    if (!this.data) return true;
    const age = Date.now() - this.data.at;
    return age < 0 || age >= WEATHER_REFRESH_MS;
  }

  private readonly handleOnline = (): void => {
    if (!document.hidden && this.isDue() && !this.inFlight) this.schedule(0);
  };

  private readonly handleVisibility = (): void => {
    if (document.hidden) {
      clearTimeout(this.timer);
      this.timer = undefined;
    } else if (!this.inFlight) {
      this.scheduleNext();
    }
  };

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    if (document.hidden) {
      this.timer = undefined;
      return;
    }
    this.timer = setTimeout(() => void this.refresh(), Math.max(0, delay));
  }

  private async refresh(): Promise<void> {
    this.timer = undefined;
    if (document.hidden) return;
    // Skipping while offline also keeps the console free of network errors.
    if (!navigator.onLine || this.inFlight) {
      this.schedule(WEATHER_REFRESH_MS);
      return;
    }
    const ctrl = new AbortController();
    const place = this.place;
    this.inFlight = ctrl;
    const timeout = setTimeout(() => ctrl.abort(), WEATHER_TIMEOUT_MS);
    try {
      const res = await fetch(this.url, { signal: ctrl.signal, cache: 'no-store' });
      if (res.ok) {
        const w = parseOpenMeteo(await res.json(), Date.now(), place);
        // Ignore a reply that arrives after the location changed.
        if (w && this.inFlight === ctrl) {
          this.data = w;
          saveWeather(w);
          this.onUpdate(w);
        }
      }
    } catch {
      /* offline / aborted / bad JSON: keep showing the cached value */
    } finally {
      clearTimeout(timeout);
      if (this.inFlight === ctrl) {
        this.inFlight = null;
        this.schedule(WEATHER_REFRESH_MS);
      }
    }
  }
}

export type WeatherIcon = 'sun' | 'moon' | 'partly' | 'partly-night' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm';

export interface WeatherLook {
  icon: WeatherIcon;
  label: string;
}

/** WMO code → colour icon + short label. */
export function describeWeather(code: number, isDay: boolean): WeatherLook {
  if (code === 0) return { icon: isDay ? 'sun' : 'moon', label: 'Clear' };
  if (code === 1 || code === 2) return { icon: isDay ? 'partly' : 'partly-night', label: code === 1 ? 'Mostly clear' : 'Partly cloudy' };
  if (code === 3) return { icon: 'cloud', label: 'Cloudy' };
  if (code === 45 || code === 48) return { icon: 'fog', label: 'Fog' };
  if (code >= 51 && code <= 57) return { icon: 'rain', label: 'Drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { icon: 'rain', label: 'Rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: 'snow', label: 'Snow' };
  if (code >= 95) return { icon: 'storm', label: 'Thunderstorm' };
  return { icon: 'cloud', label: 'Cloudy' };
}
