# Zmanim Board — project notes for Claude

Offline-first PWA that runs 24/7 as a wall board on an old ~2 GB RAM landscape tablet
(target viewports **800×480**, **1024×600**, and **1280×800**). Default location: Bet Shemesh, Israel; any city
worldwide can be chosen in Settings (26 offline presets, one-time geolocation, city search).

## Hard constraints (do not violate)
- **Ultra-low RAM.** Vite + vanilla TypeScript + plain CSS only. No frameworks, no web fonts,
  no animation libraries, no CSS animations/transitions on always-visible elements.
- **Zero leaks over 24/7 uptime.** All DOM nodes are created once at startup and only mutated
  afterwards (`textContent`, attributes, classes). Every timer is a single stored handle that is
  cleared before it is re-armed. Event listeners are attached once (delegation), never per render.
- **100% offline zmanim.** Zmanim, Hebrew date, parsha and candle lighting are computed on-device
  with `@hebcal/core`. The network is only used for weather (optional), the optional location
  lookup/search in Settings, and app updates.
- **No paid / keyed APIs.** Weather = Open-Meteo (free, no key), cached in `localStorage` scoped to
  the location's lat/lon. City search = Open-Meteo Geocoding; "my location" names the fix with
  BigDataCloud's free client reverse geocoder + Open-Meteo `timezone=auto`; all fall back offline.
- **Liveliness without cost.** Sky tint, arc glow/stars/fill, the UP NEXT progress bar and weather
  icons change only via attributes/classes/`transform`; no rAF loops, no transitions/animations
  (the verifier asserts zero computed animations/transitions).
- **Repo:** personal repo `aviwein80/Zmanim1` only. GitHub Pages base path is `/Zmanim1/`.
- **Old engines.** Supported floor is Chromium/WebView **73** (build target `chrome73`; `?.`/`??` are
  lowered). Keep CSS working there: no flex `gap` (use sibling margins), no `inset`, and give every
  `min()`/`clamp()` a plain fallback declaration first. `src/polyfills.ts` (first import) adds
  `String.prototype.replaceAll` for hebcal. BigInt (temporal-polyfill) makes Chrome 67 a hard floor.

## Architecture (`src/`)
| File | Role |
|---|---|
| `config.ts` | Timing constants (overlay, settings idle, weather, lookup timeout, daily reload) |
| `location.ts` | **Pure.** `BoardLocation` `{ name, lat, lon, tzid, il, defaultCandleOffset }`, 26 `PRESETS` (Bet Shemesh first = default), validation (`parseLocation`, IANA check, \|lat\| ≤ 64), `localStorage` persistence. Candle default: 40 Jerusalem/Bet Shemesh, 20 rest of Israel, 18 diaspora |
| `lookup.ts` | One-time `getCurrentPosition` (never `watchPosition`) + reverse name/timezone; Open-Meteo city search (6 results). One AbortController/timer; calm `LookupError` messages; pure parsers are unit-tested |
| `time.ts` | Timezone-safe helpers; display timezone = the selected city (`setBoardTimeZone`), `civilDate(instant, tz)`; `formatCountdown()` → `1h 22m` / `22m 59s` / `45s` (never `22:59`); `Intl` formatters cached per zone |
| `zmanim.ts` | **Pure.** `makePlace()`; `computeDay(ymd, candle, place, night)` → 13–16 zmanim (MGA rows carry a 72-min `alt`; optional Rabbeinu Tam + Chatzot HaLayla; zmanim that never occur at high latitude are dropped); `getBoardState()` → next zman, `prevTime` (progress bar) and rollover; `getSolarWindow()` for the arc; small bounded day cache keyed by place + options |
| `sky.ts` | **Pure.** Five auto-theme sky phases from the day's displayed zmanim: dawn (Alot→Netz), morning (→Chatzot), afternoon (→Plag), golden (→Tzeit), night (Tzeit→Alot) |
| `arc.ts` | **Pure.** Piecewise-linear arc progress (Netz 0 → Chatzot 0.5 → Shkiah 1; Shkiah 0 → Chatzot HaLayla 0.5 → Netz 1) and SVG point math |
| `calendar.ts` | Hebrew date (switches at Shkiah, "ליל" prefix), parsha + holidays on the Israel or diaspora schedule (`il`), today's holiday (ranked; BeHaB / Yom Kippur Katan / minor customs hidden; two significant events joined with " · ") |
| `settings.ts` | `localStorage` settings: theme, 12h/24h, candle offset 40/20/18 (first run = the location's default; choosing a city resets it to that city's default), arc placement, `rabbeinuTam` / `chatzotLayla` (both ON by default) |
| `weather.ts` | Open-Meteo fetch every 30 min when online, `AbortController` timeout, cache scoped to lat/lon (another city's reading is never shown), `setLocation()` refetches; WMO code → colour SVG icon |
| `wakelock.ts` | Screen Wake Lock with re-acquire on visibility; graceful no-op when unsupported |
| `ui.ts` | Builds the DOM once, then pure "set if changed" renderers. Layout: header (Hebrew date, Gregorian date, parsha, colour weather icon + temp with the active city under it, gear); left column = live clock (`#clock`, largest text on screen, plain ink) above the warm-tinted UP NEXT card (`#hero`: badge, name, accent-coloured time, MGA 72 line, progress bar, countdown, arc with sun glow / moon + stars / filled trail); right column = list (16 rows max, no scrolling). Settings sheet = Location column + Display column |
| `main.ts` | Bootstrap + one self-aligning 1 s `setTimeout` loop; full refresh only on minute/zman boundaries or when the clock jumps backwards |
| `polyfills.ts` | Must stay the first import of `main.ts` |
| `sw/sw-template.js` | Service worker template; `vite.config.ts` injects the precache list + content hash at build |

Zmanim definitions (hebcal) follow **MyZmanim (Beit Shemesh)**: Alot 16.1° (`alotHaShachar`), Misheyakir 11.5°,
Netz/Shkiah sea-level, GRA = sunrise→sunset, Tzeit 8.5°. MGA Shema/Tefillah show two opinions in one row:
main = **MGA 16.1°** (`sofZmanShmaMGA16Point1` / `sofZmanTfillaMGA16Point1`), secondary = **72 min** fixed
(`sofZmanShmaMGA` / `sofZmanTfillaMGA`), carried as `Zman.alt`. The secondary is display-only (row tag, hero and
overlay line); next zman, countdown, past dimming and sort use the main time only. Mincha Gedola = the **later** of
Chatzot + 30 min and hebcal `minchaGedola()` (half a seasonal hour) — MyZmanim "Lechumra"; in winter it is always
Chatzot + 30. Display rounding, as MyZmanim: Misheyakir, Netz, Mincha Gedola, Mincha Ketana, Plag and Tzeit round
**up**; everything else (Alot, both MGA opinions, GRA, Chatzot, Shkiah, candles) rounds **down**. Countdowns/past-state
use the same rounded instant. Alot rounds down every day, including minor fasts.
Candle lighting: hebcal's calendar decides *whether* (Friday + Erev Yom Tov, Israel/diaspora), we compute
floor(Shkiah) − offset ourselves (hebcal silently swaps 18 for its Israeli city default). "From Tzeit"
cases use our exact Tzeit rounded up (hebcal's own event is rounded to the *nearest* minute) and sort right after Tzeit.
Night zmanim (optional): **Rabbeinu Tam** = Shkiah + 72 min, rounded **up**; **Chatzot HaLayla** = hebcal
`chatzotNight()` of the *next* date (midpoint of Shkiah → next Netz), rounded **down**. After Tzeit the board counts
down to Rabbeinu Tam, then Chatzot HaLayla, then rolls to tomorrow's Alot. Chatzot HaLayla can fall after civil
midnight (Israel summer ≈ 00:41): until it passes, `getBoardState()` keeps showing the previous day's list.
All times are computed and displayed in the selected location's timezone regardless of the device timezone.

## Runtime behaviour worth knowing
- `?at=<ISO with offset>` simulates another moment (clock keeps running), e.g. `?at=2026-12-18T15:50:00%2B02:00`.
  Used by tests and the browser verifier; never needed in production.
- Service worker is cache-first for the app shell; a new deploy is picked up on the next navigation.
  `main.ts` reloads once a day at 03:00 Jerusalem time (only when SW-controlled, uptime > 6 h) as a
  memory-hygiene safety net, which also applies pending updates. It runs from `tick()`, outside
  `refresh()`, so a render bug cannot block it. If the first SW install failed, registration is
  retried on `online` and hourly. SW cache lookups use `ignoreVary` (Vary: Origin hosts).
- The settings sheet closes itself after 60 s idle; the tap-to-enlarge card after 7 s.
- An inline watchdog in `index.html` shows a "browser too old" notice if the module never starts.
- Kiosk/bookmark URL must end with a slash (`…/Zmanim1/`); without it the page is outside the SW scope.
- Settings live in `localStorage` key `zmanim-board:settings:v1`; location in `zmanim-board:location:v1`;
  weather cache in `zmanim-board:weather:v1` (with lat/lon; ignored for any other place).
- The auto theme sets `data-theme` (light/dark) plus `data-sky` (5 phases) on `<html>`; manual Light/Dark
  remove `data-sky`. Phases flip only at zman times, which are already refresh boundaries.
- Playwright for `verify:browser` is not a dependency (use a global install / `npx playwright install chromium`).

## Verification (run before every commit)
```bash
npm ci
npm run build            # tsc --noEmit + vite build — must be zero errors
npm test                 # Vitest: zmanim (GRA+MGA, rollover, from-Tzeit edge), night zmanim + midnight rollover,
                         # worldwide presets (Israel vs diaspora, NY/London timezones, London June), location +
                         # weather-cache scoping, lookup parsers, sky phases, settings, header calendar, arc math
npm run preview &        # http://localhost:4173/Zmanim1/
npm run verify:browser   # Playwright (global install): 800x480 + 1024x600 overflow in auto-12h / light-12h /
                         # dark-24h, live clock ≥ 1.4× the UP NEXT time, human countdown format,
                         # overlay open + 7 s auto-dismiss, network drop + in-place reload,
                         # offline restart (SW fetches blocked too), Erev Shabbat 16 rows, Tzeit → Rabbeinu Tam →
                         # Chatzot HaLayla (live), 5 sky phases, New York + offline reload, search, geolocation,
                         # zero CSS animations, zero console errors (weather/geocoding APIs are mocked)
```

## Deploy
`.github/workflows/deploy.yml` builds, tests and deploys `dist/` to GitHub Pages on push to `main`.
One-time repo settings, in this order: **Settings → General → Default branch: `main`** (the
`github-pages` environment only allows the default branch to deploy), then
**Settings → Pages → Source: GitHub Actions**. Set the manifest `id` (`/Zmanim1/`) before the first
install on the tablet — changing it later orphans the installed app.
