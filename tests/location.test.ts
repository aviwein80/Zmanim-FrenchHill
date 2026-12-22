import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCATION,
  LOCATION_KEY,
  PRESETS,
  candleOffsetFor,
  isValidTimeZone,
  loadLocation,
  nearestPreset,
  parseLocation,
  saveLocation,
  toLocation,
} from '../src/location';
import { deviceTimeZone, locationFromFix, parseGeocoding, parseReverseName, parseTimezone } from '../src/lookup';
import { WEATHER_KEY, loadCachedWeather, parseOpenMeteo, saveWeather, weatherUrl } from '../src/weather';

/** Minimal in-memory localStorage for the node test environment. */
class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, String(v));
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  clear(): void {
    this.m.clear();
  }
}

const g = globalThis as unknown as { localStorage?: MemoryStorage };
beforeEach(() => {
  g.localStorage = new MemoryStorage();
});
afterEach(() => {
  delete g.localStorage;
});

const preset = (name: string) => {
  const p = PRESETS.find((x) => x.name === name);
  if (!p) throw new Error(`${name} missing`);
  return p;
};

describe('built-in cities', () => {
  it('has French Hill first (the default) and the 26 communities of the base board', () => {
    expect(PRESETS).toHaveLength(27);
    expect(PRESETS[0].name).toBe('French Hill');
    expect(toLocation(PRESETS[0])).toEqual(DEFAULT_LOCATION);
    expect(DEFAULT_LOCATION).toEqual({
      name: 'French Hill',
      lat: 31.805,
      lon: 35.24,
      tzid: 'Asia/Jerusalem',
      il: true,
      defaultCandleOffset: 40,
    });
    for (const n of ['Jerusalem', 'Bet Shemesh', "Modi'in", 'Efrat', 'Tel Aviv', "Ra'anana", 'Haifa', 'Tzfat', "Be'er Sheva", 'New York',
      'Lakewood', 'Monsey', 'Teaneck', 'Five Towns', 'Los Angeles', 'Chicago', 'Miami', 'Baltimore', 'Cleveland', 'Boston',
      'Toronto', 'Montreal', 'London', 'Manchester', 'Melbourne', 'Johannesburg']) {
      expect(preset(n)).toBeTruthy();
    }
  });

  it('Israel vs diaspora flag follows the timezone', () => {
    for (const p of PRESETS) {
      expect(isValidTimeZone(p.tzid)).toBe(true);
      expect(p.il).toBe(p.tzid === 'Asia/Jerusalem');
      expect(Math.abs(p.lat)).toBeLessThan(64);
    }
    expect(PRESETS.filter((p) => p.il)).toHaveLength(10);
  });

  it('candle offsets: 40 French Hill, Jerusalem & Bet Shemesh, 20 elsewhere in Israel, 18 in the diaspora', () => {
    expect(preset('French Hill').defaultCandleOffset).toBe(40);
    expect(candleOffsetFor('French Hill', true)).toBe(40);
    expect(candleOffsetFor('הגבעה הצרפתית', true)).toBe(40);
    expect(preset('Jerusalem').defaultCandleOffset).toBe(40);
    expect(preset('Bet Shemesh').defaultCandleOffset).toBe(40);
    for (const n of ["Modi'in", 'Efrat', 'Tel Aviv', "Ra'anana", 'Haifa', 'Tzfat', "Be'er Sheva"]) {
      expect(preset(n).defaultCandleOffset).toBe(20);
    }
    for (const p of PRESETS.filter((x) => !x.il)) expect(p.defaultCandleOffset).toBe(18);
    expect(candleOffsetFor('Beit Shemesh', true)).toBe(40);
    expect(candleOffsetFor('Jerusalem', false)).toBe(18);
  });

  it('coordinates are in the right place (spot checks)', () => {
    expect(preset('New York').tzid).toBe('America/New_York');
    expect(preset('Los Angeles').tzid).toBe('America/Los_Angeles');
    expect(preset('London').lon).toBeCloseTo(-0.13, 1);
    expect(preset('Melbourne').lat).toBeLessThan(0);
    expect(nearestPreset(31.77, 35.21)?.name).toBe('Jerusalem');
    expect(nearestPreset(40.08, -74.21)?.name).toBe('Lakewood');
    expect(nearestPreset(0, 0)).toBeNull();
  });
});

describe('location persistence', () => {
  it('defaults to French Hill when nothing (or garbage) is stored', () => {
    expect(loadLocation()).toEqual(DEFAULT_LOCATION);
    localStorage.setItem(LOCATION_KEY, '{not json');
    expect(loadLocation()).toEqual(DEFAULT_LOCATION);
    localStorage.setItem(LOCATION_KEY, JSON.stringify({ name: 'X', lat: 'a', lon: 1, tzid: 'Asia/Jerusalem' }));
    expect(loadLocation()).toEqual(DEFAULT_LOCATION);
  });

  it('round-trips exactly { name, lat, lon, tzid, il, defaultCandleOffset }', () => {
    saveLocation(preset('New York'));
    const raw = JSON.parse(localStorage.getItem(LOCATION_KEY)!);
    expect(Object.keys(raw).sort()).toEqual(['defaultCandleOffset', 'il', 'lat', 'lon', 'name', 'tzid']);
    expect(loadLocation()).toEqual(toLocation(preset('New York')));
  });

  it('rejects unknown timezones and polar latitudes', () => {
    expect(parseLocation({ name: 'A', lat: 10, lon: 10, tzid: 'Mars/Olympus' })).toBeNull();
    expect(parseLocation({ name: 'Tromsø', lat: 69.6, lon: 18.9, tzid: 'Europe/Oslo' })).toBeNull();
    const ok = parseLocation({ lat: 32.1, lon: 34.8, tzid: 'Asia/Tel_Aviv' });
    expect(ok?.tzid).toBe('Asia/Jerusalem');
    expect(ok?.il).toBe(true);
    expect(ok?.defaultCandleOffset).toBe(20);
    expect(ok?.name).toMatch(/32\.10°N, 34\.80°E/);
  });
});

describe('weather cache is scoped to the location', () => {
  const bs = DEFAULT_LOCATION;
  const ny = toLocation(preset('New York'));
  const reading = parseOpenMeteo({ current: { temperature_2m: 18.4, weather_code: 2, is_day: 1 } }, 1_000, bs)!;

  it('stores the coordinates with the reading', () => {
    expect(reading).toMatchObject({ temp: 18.4, code: 2, isDay: true, at: 1_000, lat: bs.lat, lon: bs.lon });
  });

  it('never shows one city’s weather for another', () => {
    saveWeather(reading);
    expect(loadCachedWeather(bs)).toEqual(reading);
    expect(loadCachedWeather(ny)).toBeNull();
    expect(loadCachedWeather(preset('Jerusalem'))).toBeNull(); // 25 km away is another city
  });

  it('ignores an old unscoped (pre-location) cache entry', () => {
    localStorage.setItem(WEATHER_KEY, JSON.stringify({ temp: 20, code: 0, isDay: true, at: 5 }));
    expect(loadCachedWeather(bs)).toBeNull();
  });

  it('requests the selected city in its own timezone', () => {
    const url = weatherUrl(ny);
    expect(url).toContain('latitude=40.7128');
    expect(url).toContain('longitude=-74.0060');
    expect(url).toContain('timezone=America%2FNew_York');
  });
});

describe('search + "use my location" parsing', () => {
  it('turns Open-Meteo geocoding results into saved-ready locations', () => {
    const results = parseGeocoding({
      results: [
        { name: 'Lakewood', latitude: 40.09, longitude: -74.21, timezone: 'America/New_York', admin1: 'New Jersey', country: 'United States' },
        { name: 'Jerusalem', latitude: 31.77, longitude: 35.21, timezone: 'Asia/Jerusalem', admin1: 'Jerusalem', country: 'Israel' },
        { name: 'Nowhere', latitude: 1, longitude: 1, timezone: 'Bad/Zone' },
        { name: 'Longyearbyen', latitude: 78.2, longitude: 15.6, timezone: 'Arctic/Longyearbyen' },
      ],
    });
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ name: 'Lakewood', sub: 'New Jersey, United States' });
    expect(results[0].loc).toMatchObject({ il: false, defaultCandleOffset: 18, tzid: 'America/New_York' });
    expect(results[1].sub).toBe('Israel');
    expect(results[1].loc).toMatchObject({ il: true, defaultCandleOffset: 40 });
    expect(parseGeocoding({})).toEqual([]);
    expect(parseGeocoding(null)).toEqual([]);
  });

  it('names a fix from the reverse lookup, else the nearest built-in city, else coordinates', () => {
    expect(parseReverseName({ city: '', locality: 'Ramat Beit Shemesh' })).toBe('Ramat Beit Shemesh');
    expect(parseTimezone({ timezone: 'Asia/Jerusalem' })).toBe('Asia/Jerusalem');
    expect(parseTimezone({ timezone: 'GMT' })).toBeNull();

    const online = locationFromFix(31.72, 34.99, 'Ramat Beit Shemesh', 'Asia/Jerusalem', 'Europe/London');
    expect(online).toMatchObject({ name: 'Ramat Beit Shemesh', tzid: 'Asia/Jerusalem', il: true, defaultCandleOffset: 40 });

    const offlineNearPreset = locationFromFix(40.71, -74.0, null, null, 'America/New_York');
    expect(offlineNearPreset).toMatchObject({ name: 'New York', tzid: 'America/New_York', il: false, defaultCandleOffset: 18 });

    const offlineNowhere = locationFromFix(48.2, 16.37, null, null, 'Europe/Vienna');
    expect(offlineNowhere.name).toBe('48.20°N, 16.37°E');
    expect(offlineNowhere.tzid).toBe('Europe/Vienna');
    expect(offlineNowhere.il).toBe(false);

    expect(() => locationFromFix(80, 0, null, null, 'UTC')).toThrow(/poles/);
    expect(deviceTimeZone() === null || isValidTimeZone(deviceTimeZone())).toBe(true);
  });
});

describe('storage keys', () => {
  it('are this board’s own (it shares aviwein80.github.io with the other boards)', async () => {
    const { SETTINGS_KEY, saveSettings, DEFAULT_SETTINGS } = await import('../src/settings');
    expect(SETTINGS_KEY).toBe('frenchhill-board:settings:v1');
    expect(LOCATION_KEY).toBe('frenchhill-board:location:v1');
    expect(WEATHER_KEY).toBe('frenchhill-board:weather:v1');
    saveSettings({ ...DEFAULT_SETTINGS });
    expect(localStorage.getItem('frenchhill-board:settings:v1')).toContain('"candleMins":40');
  });

  it('a location saved on an earlier visit still wins over the French Hill default', () => {
    saveLocation(toLocation(preset('Bet Shemesh')));
    expect(loadLocation().name).toBe('Bet Shemesh');
  });
});

describe('first-run candle lighting', () => {
  it("uses the location's default until the user saves settings", async () => {
    const { loadSettings, saveSettings, parseSettings } = await import('../src/settings');
    expect(loadSettings(18).candleMins).toBe(18);
    expect(loadSettings(20).candleMins).toBe(20);
    expect(loadSettings().candleMins).toBe(40);
    expect(loadSettings(DEFAULT_LOCATION.defaultCandleOffset).candleMins).toBe(40);
    saveSettings(parseSettings({ candleMins: 40 }));
    expect(loadSettings(18).candleMins).toBe(40); // an explicit choice wins
  });
});
