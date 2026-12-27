# Zmanim Board, French Hill — project notes for Claude

Avi Weinreb's own board for **French Hill (הגבעה הצרפתית), Jerusalem**: the Zmanim Board plus the davening times and
announcements of his shul, **Ohel Shmuel (בית הכנסת המרכזי אהל שמואל)**. Avi is not a developer: never ask him to run
commands; explain in plain words.

Offline-first PWA that runs 24/7 as a wall board on an old ~2 GB RAM landscape tablet
(target viewports **800×480**, **1024×600**, and **1280×800**). Default location: French Hill, Jerusalem
(31.805, 35.240, candle lighting 40 min); any city worldwide can be chosen in Settings (27 offline presets, one-time
geolocation, city search). A saved location from an earlier visit wins over the default.

Seeded from `aviwein80/Zmanim1` `main` (`41b3e9a`). The shul card / overlay / updater patterns were borrowed from
`aviwein80/Zmanim-AishKodesh`; nothing of its Spotify / Music mode, 2-shul mode or tablet setup is here.

## Hard constraints (do not violate)
- **Ultra-low RAM.** Vite + vanilla TypeScript + plain CSS only. No frameworks, no web fonts,
  no animation libraries, no CSS animations/transitions on always-visible elements.
- **Zero leaks over 24/7 uptime.** All DOM nodes are created once at startup and only mutated
  afterwards (`textContent`, attributes, classes). Every timer is a single stored handle that is
  cleared before it is re-armed. Event listeners are attached once (delegation), never per render.
- **100% offline zmanim.** Zmanim, Hebrew date, parsha and candle lighting are computed on-device
  with `@hebcal/core`. The network is only used for weather (optional), the optional location
  lookup/search in Settings, the shul photo (only when tapped), and app updates. The shul JSON is part of the
  app and precached by the service worker.
- **No paid / keyed APIs on the board.** Gemini is called only by the GitHub Action, never by the board. Weather = Open-Meteo (free, no key), cached in `localStorage` scoped to
  the location's lat/lon. City search = Open-Meteo Geocoding; "my location" names the fix with
  BigDataCloud's free client reverse geocoder + Open-Meteo `timezone=auto`; all fall back offline.
- **Liveliness without cost.** Sky tint, arc glow/stars/fill, the UP NEXT progress bar and weather
  icons change only via attributes/classes/`transform`; no rAF loops, no transitions/animations
  (the verifier asserts zero computed animations/transitions).
- **Repo:** personal repo `aviwein80/Zmanim-FrenchHill` only, `main` = live. Never push to `Zmanim1` or
  `Zmanim-AishKodesh`. GitHub Pages base path is `/Zmanim-FrenchHill/` (`vite.config.ts` `BASE`, manifest `id`).
- **Same origin as the other boards** (`aviwein80.github.io`): localStorage keys (`frenchhill-board:*`) and the SW
  cache prefix (`frenchhill-board-`) must stay distinct, or the boards share settings and each app's service worker
  deletes the other's caches.
- **Old engines.** Supported floor is Chromium/WebView **73** (build target `chrome73`; `?.`/`??` are
  lowered). Keep CSS working there: no flex `gap` (use sibling margins), no `inset`, and give every
  `min()`/`clamp()` a plain fallback declaration first. `src/polyfills.ts` (first import) adds
  `String.prototype.replaceAll` for hebcal. BigInt (temporal-polyfill) makes Chrome 67 a hard floor.

## Architecture (`src/`)
| File | Role |
|---|---|
| `config.ts` | Timing constants (overlay 7 s, shul overlay 18 s, photo 30 s, settings idle, weather, lookup + shul + photo timeouts, app-update check 30 min, strip return-to-alert 2 min, daily reload) |
| `location.ts` | **Pure.** `BoardLocation` `{ name, lat, lon, tzid, il, defaultCandleOffset }`, 27 `PRESETS` (French Hill first = default; Jerusalem and Bet Shemesh follow), validation (`parseLocation`, IANA check, \|lat\| ≤ 64), `localStorage` persistence. Candle default: 40 French Hill/Jerusalem/Bet Shemesh, 20 rest of Israel, 18 diaspora |
| `lookup.ts` | One-time `getCurrentPosition` (never `watchPosition`) + reverse name/timezone; Open-Meteo city search (6 results). One AbortController/timer; calm `LookupError` messages; pure parsers are unit-tested |
| `time.ts` | Timezone-safe helpers; display timezone = the selected city (`setBoardTimeZone`), `civilDate(instant, tz)`; `zonedInstant()` and `formatTimeIn()` (shul times in the shul's zone); `formatCountdown()` → `1h 22m` / `22m 59s` / `45s` (never `22:59`); `formatCountdownMinutes()` → `1h 12m` / `12m` (minyanim); `Intl` formatters cached per zone; `formatShortDay()` → `Thu, 24 Dec` / `Shabbat, 26 Dec` (every "Tomorrow" label), `formatClock()` for printed times |
| `zmanim.ts` | **Pure.** `makePlace()`; `computeDay(ymd, candle, place, night)` → 13–16 zmanim (MGA rows carry a 72-min `alt`; optional Rabbeinu Tam + Chatzot HaLayla; zmanim that never occur at high latitude are dropped); `getBoardState()` → next zman, `prevTime` (progress bar) and rollover; `getRollingList()` → what the list shows (below); `getSolarWindow()` for the arc; small bounded day cache keyed by place + options |
| `sky.ts` | **Pure.** Five auto-theme sky phases from the day's displayed zmanim: dawn (Alot→Netz), morning (→Chatzot), afternoon (→Plag), golden (→Tzeit), night (Tzeit→Alot) |
| `arc.ts` | **Pure.** Piecewise-linear arc progress (Netz 0 → Chatzot 0.5 → Shkiah 1; Shkiah 0 → Chatzot HaLayla 0.5 → Netz 1) and SVG point math |
| `calendar.ts` | Hebrew date (switches at Shkiah, "ליל" prefix), parsha + holidays on the Israel or diaspora schedule (`il`), today's holiday (ranked; BeHaB / Yom Kippur Katan / minor customs hidden; two significant events joined with " · "); `hebrewDayMonth()` for the list's divider |
| `settings.ts` | `localStorage` settings: theme, 12h/24h, candle offset 40/20/18 (first run = the location's default; choosing a city resets it to that city's default), arc placement, `rabbeinuTam` / `chatzotLayla` (both ON by default) |
| `weather.ts` | Open-Meteo fetch every 30 min when online, `AbortController` timeout, cache scoped to lat/lon (another city's reading is never shown), `setLocation()` refetches; WMO code → colour SVG icon |
| `wakelock.ts` | Screen Wake Lock with re-acquire on visibility; graceful no-op when unsupported |
| `ui.ts` | Builds the DOM once, then pure "set if changed" renderers. Layout: header (Hebrew date, Gregorian date, parsha, colour weather icon + temp with the active city under it, gear); announcements strip `#ann` (own row, no height when hidden); left column = live clock (`#clock`, largest text on screen, plain ink), the compact warm-tinted UP NEXT card (`#hero`: badge + Hebrew name on one line, name, accent-coloured time, MGA 72 line, progress bar, countdown, arc with sun glow / moon + stars / filled trail), then the shul card `#shul` (fills the rest); right column = list (16 lines max, no scrolling; the rows are slots, `data-id` / `data-day` say what each shows now). Settings sheet = Location column + Display column |
| `shul.ts` | **Pure.** Shul JSON check (`parseShulFile`), `ShulDayCache.day()` (every minyan of a civil date with overrides applied), `activeList()` (weekday / Shabbat list), `getShulCard()` + `shulRows()`, `getShulOverlay()` (today + tomorrow), `lineName()`, `visibleAnnouncements()`, `announcementLine()` (English / Hebrew), swipe / step math |
| `shul-service.ts` | Loads `shuls/ohel-shmuel.json` once per page load; retries every 15 min and on `online` after a failure |
| `shul-ui.ts` | Shul card (5 row slots + "Tomorrow" divider) + expanded card (2 days × 2 columns × 18 line slots, 20 announcement slots, EN / עב), created once; steps the announcement type down until it fits |
| `announcements-ui.ts` | The strip: ‹ › buttons, swipe (Pointer Events, touch fallback), instant content change |
| `photo-view.ts` | Full-screen shul photo: downloaded on tap, released on close |
| `dom.ts` | `setText` / `setAttr` / `setHidden` "only if changed" helpers for the shul modules |
| `sw-register.ts` | SW registration, half-hourly look for a new deploy, reload when a new worker takes over (waits while a card, the photo or Settings is open) |
| `main.ts` | Bootstrap + one self-aligning 1 s `setTimeout` loop; full refresh only on minute/zman boundaries or when the clock jumps backwards |
| `polyfills.ts` | Must stay the first import of `main.ts` |
| `sw/sw-template.js` | Service worker template; `vite.config.ts` injects the precache list (every `dist/` file, incl. `shuls/*.json`) + content hash at build, so a new shul JSON = a new SW = a new cache |
| `scripts/lib/ohel-shmuel.mjs` | **Pure** updater logic (types in `.d.mts`): change detection, Gemini prompt / schema / answer, normalising, ids, English check (`sameTimes`), validator, stable formatting |
| `scripts/lib/screen-fingerprint.mjs` | **Pure.** "Did the screen change, apart from its clock and the red of the next minyan?" |
| `scripts/update-ohel-shmuel.mjs` | The updater itself (see "Automatic update") |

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

**The list rolls into tomorrow** (`getRollingList`): today's *upcoming* zmanim (passed ones are not shown), a divider line
"TOMORROW · Thu, 24 Dec … י״ד טבת", then tomorrow's first zmanim from tomorrow's own `computeDay` (so its candle lighting on
Thursday, none for Shabbat). Always 16 lines or fewer, the divider counts as one; no divider when nothing of tomorrow fits (before
dawn). The first line is always the UP NEXT zman. A Chatzot HaLayla after midnight stays with its own day, above, without a
"Tomorrow". The hero's "Tomorrow" pill and the enlarged card's badge + date come from the same day.

## Shul times (Ohel Shmuel)
The shul publishes only a **picture** of its lobby screen (`sourceUrl`, 1920×1080 JPEG). `public/shuls/ohel-shmuel.json`
is generated from it by the updater (never hand-edit; `extractedBy` = the model). The server uploads a new screenshot
every two hours at about :33 past the even hour (Israel winter time); its running clock makes every file different.

**JSON** (`schemaVersion` 1): `source` `{ etag, lastModified, sha256, screen, panel, panelSince,
clockOnScreen }`, `updatedAt`, `location`;
`weekday[]` `{ id, role, time "HH:MM", he, room?, note?, days }`; `shabbat` `{ parsha, header, candleLighting, tzeit,
entries[], notes[] }`; `announcements[]` `{ id, kind, he, en?, time?, room?, roomEn?, effectiveDate? }`; `overrides[]` `{ target, status,
newTime?, note, en?, effectiveDate }`.
- `he` = the shul's words, `en` = Gemini's English. `en` / `roomEn` are missing when there is no translation that can be trusted.
- `role`: `shacharit | mincha | minchaGedola | maariv | erevMincha | other`; `room` = place as printed (בסוכה),
  `note` = nusach / label (אשכנז, חב״ד). Times are wall clock in `Asia/Jerusalem`.
- `id` = list + role + time (`wd-shacharit-0645`, `sh-erev-mincha-1630`; `-2` for a second minyan at the same minute),
  computed by the script, never by the model, so overrides survive a new reading.

**Day rules** (`ShulDayCache.day`): Sun–Thu = weekday list without `fri` lines. Friday = without `sun-thu` lines and only
up to the shul's `candleLighting`, then Erev Shabbat Mincha (the weekday Mincha / Maariv after candle lighting do not
take place). Shabbat = the Shabbat list only: on Motzei Shabbat the shul holds only the Maariv minyanim printed there, never
the weekday list's late ones (confirmed by Avi), so after its last line the card goes straight to Sunday morning.
**Which list** (`activeList`): Shabbat from Friday candle lighting until the last Shabbat line has passed (a minyan
"passes" at its start time, like a zman), else weekday. The card itself always shows the *next* 4 minyanim (5 without the
strip); when fewer are left today, tomorrow's first ones (by tomorrow's own rules) follow under a "TOMORROW · Fri, 25 Dec" divider. Context label: Weekday / Friday /
Erev Shabbat / Shabbat · parsha / Motzei Shabbat.
The switch uses the shul's printed candle lighting, which can differ by a few minutes from the board's own
(sunset − 40) in the zmanim list. Both are shown as they are.

**Overrides**: `canceled` = struck through, dimmed, "Canceled" (expanded card: בוטל), never "next"; `changed` = new time,
old one struck, "Changed" (שונה), sorted and counted down by `newTime`. Any override today → red "!" in the card header.

**Which day.** Every override and alert has an `effectiveDate` (`YYYY-MM-DD`, Israel): the day the notice names ("מחר" =
the day after it was written), else the picture's own day (Israel date of `source.lastModified`, trusted over the clock on the
screen). Several days = one override per day; the announcement carries the last one.
- An override of a weekday line counts on its date only; of a Shabbat line, for the whole Shabbat of that week.
- An announcement with a date (alerts always; others only when they name one day) shows from publication until the end of
  that date, with a label "Today, 23 Dec" / "Tomorrow, 24 Dec" / "Fri, 25 Dec" (`when`). The label matters: a "מחר" written in the
  evening is still on the board, and on the shul's screen, after midnight. Regular shiurim, notices and mazal tov have no date.
- **After midnight** the shul's screen still shows last evening's "מחר". `source.panel` is a fingerprint of the announcements
  panel and `panelSince` the date it first looked exactly like that; day words are counted from `panelSince`, not from the
  picture. A notice that names no day counts for each new day it stays up.
- When the picture is older than today the regular lists stay and the card says "Shul times from <date>".

**English and Hebrew**: the strip and the expanded card show `en`, left to right, with the time in the board's 12h / 24h format and
`roomEn`; an announcement without `en` shows its Hebrew, right to left. `EN | עב` in the expanded card switches its announcements to
the shul's Hebrew; it goes back to English when the card is opened again. Minyan lines, rooms and Shabbat notes stay Hebrew.

**Announcements strip** (`#ann`): under the header, full width. It costs one 45 px row there; the same row at the bottom of
the left column would cost the same height but only half the width for a line of Hebrew. Order: `alert` (red, "!"), `shiur`,
`notice`, `mazalTov`, picture order within a kind. ‹ › ≥ 44 px, swipe left = next, wraps. No timer: the only thing that
moves by itself is the return to an active alert, on a minute refresh, 2 min after someone browsed away from it.
One line with "…"; full text in the expanded card. `hidden` when empty, and the card gets a fifth row.

**Expanded card**: the whole of Today and the whole of Tomorrow side by side, always both (Friday + Shabbat, Shabbat + Sunday, …),
each Shacharit | Mincha + Maariv; what passed today is dimmed. Candle lighting on Friday's title, tzeit on Shabbat's. A line = room,
time, and only what its name adds (`lineName`: "נץ הנראה", "גדולה", nusach; not "מניין שלישי"); no AM / PM under a prayer's heading.
Canceled: struck + בוטל; moved: old time struck, new one on red. "Next: Mincha 4:25 PM · in 2h 5m" on top, all announcements on
the right, "Updated <lastModified>" below. Closes after 18 s (EN / עב starts them again), ✕, Escape, tap outside.
It never scrolls; only an extreme announcement list (far beyond a real day) scrolls inside its own column.
**View shul photo**: live `0.jpg`, revalidated with the server, over the whole screen, ✕ or 30 s. Offline: the browser's
cached copy ("Saved copy"), else "Photo needs internet". Never precached (~290 KB, changes often).

**How new times reach the wall**: commit → Pages deploy → the board looks for a new `sw.js` every 30 min → reloads itself.
So about half an hour after the Action at most, untouched, at any time of day (not only at the 03:00 reload).

## Automatic update
`.github/workflows/update-ohel-shmuel.yml`: `cron: '10,40 * * * *'` (UTC, so the same all year; :40 is just after the shul's upload at
about :33) + manual dispatch with a **force** box (`--force`: read, translate and publish the picture even if it did not change).
GitHub starts scheduled runs late and **drops most of them** (23-24 Dec 2026: 4 of about 55 ran, 4-10 h apart), so its schedule is only
the backup of the outside timer.

**The outside timer**: a job in Avi's account at cron-job.org, at :10 and :40, sends what the "Run workflow" button does:
`POST https://api.github.com/repos/aviwein80/Zmanim-FrenchHill/actions/workflows/update-ohel-shmuel.yml/dispatches`, body
`{"ref":"main"}`, headers `Authorization: Bearer <key>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2026-03-10`,
`Content-Type: application/json`. Success = 200 with the run's link. Its runs show as `workflow_dispatch` by aviwein80.
- The key is a fine-grained GitHub token for this repository only, permission **Actions: read and write** (it can start and stop
  workflows; no code, no secrets). It lives only in the cron-job.org job: never in the repo, never in a chat. It expires after at most a
  year; an expired one gives 401 there. New key: github.com/settings/personal-access-tokens → same settings → replace the
  `Authorization` value in the job (Advanced tab).
- cron-job.org emails Avi after 12 failures in a row (6 h) and switches a job off after about 25. GitHub's schedule goes on meanwhile.

What a run does:
1. `HEAD` the picture; same `ETag` + `Last-Modified` as the last upload looked at → stop. (No usable HEAD → conditional GET.) That is
   the published `source`, or a later upload that had nothing new (`seen` in the state file, see "Hiccup or outage"), else every run
   until the next upload would ask Gemini about it again. It counts only next to the publication it was compared with. A *failed*
   reading is not remembered: the next run tries it again.
2. Download; same `sha256`, or same **screen** on the same Israel day → stop. `scripts/lib/screen-fingerprint.mjs` decodes the JPEG
   (`jpeg-js`, pure JS, dev dependency) and hashes the pixels without the parts that move by themselves: clock, date, the
   scrolling names, the "זמני היום" and "אבות ובנים" boxes. Everything else counts, also what we do not read.
   These boxes must sit on multiples of 16 px (JPEG's colour blocks), or what moves inside leaks out (27 Dec 2026: "זמני היום").
   **The red line.** The next minyan is red instead of blue, and by day it moves with every upload; JPEG smears colour, so the line is
   not pixel-exact in the other colour. So the two lists are compared colour-blind (`onlyColourMoved`): the green channel, where blue,
   red and black ink are all dark, as ink / paper / in between per pixel; any pixel that is ink in one and paper in the other = changed.
   Measured: the same line in blue and red 0 such pixels, two different digits at least 7. The map of the lists **as last read** is `look`
   in the state file (28 KB, never in the published JSON) and counts only for the upload it belongs to; without it → a reading.
   A new day is always read again, because "today" then means another day. So: one Gemini call a day, plus one per real change.
3. Gemini Vision reads **and translates** (`generateContent`, `responseMimeType` JSON + `responseSchema`, plain `fetch`), key in a header.
   Google marks `responseSchema` as deprecated in favour of `generationConfig.responseFormat.text`; it still works, and
   `buildGeminiRequest()` is the one place to change if it stops.
   **Three models**, 2 tries of 60 s each: `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3-flash-preview`. The first is overloaded for
   hours in the Israeli daytime (503 at once, or no answer), and the overload wanders: on 27 Dec 2026 3.6-flash answered 4 of 4, five
   minutes later 0 of 5 while the preview answered 2 of 2. The log says "Gemini called: yes, fallback", `extractedBy` names the reader.
   Only "no answer" (408 / 429 / 5xx / timeout) leads to the next model, never a real error. Both fallbacks read two pictures with
   known content with every time right, in 10-40 s (3.8-flash took 75-105 s that week, when it answered at all). `gemini-3.5-flash-lite` left out a line in
   2 of 3, misread names and rooms, and still passed validation: do not use it.
   A fallback can still misread a letter (27 Dec 2026: a name in a mazal tov). So while the announcements panel is pixel-identical
   (`source.panel`), the published words stay unless a better model reads them (`keepAnnouncements`, `source.panelBy`).
   The same for the two lists while they show the same text and the new reading has the same times (`keepLists`, `source.listsBy`).
   The rules for the English (shul words, names, rooms, no "today" / "tomorrow" because the board prints the date) are in
   `buildPrompt()`. `cleanEnglish()` drops a translation that is missing, has Hebrew letters in it, or names **other times than the
   Hebrew** (`sameTimes`): that never fails a run, the board shows the Hebrew. If it was published in English before (same Hebrew,
   same day) that English stays (`keepTranslations`).
4. Strict validation (`validateFile`): shape, allowed values, plausible time per role, sections in order, ≥ 8 weekday
   Shacharit, ≥ 5 weekday Maariv, ≥ 3 Shabbat Shacharit, candle lighting + tzeit, unique ids, overrides point at real
   lines, `changed` has `newTime`, dates are real and near the picture's day, text lengths, no list below two thirds of the published one, and no more lines than the
   expanded card has room for.
5. Valid → write, `npm test && npm run build`, commit `public/shuls/` as github-actions[bot], dispatch `deploy.yml` (a push
   with `GITHUB_TOKEN` starts no workflow). Same content (punctuation and the wording of the English aside) for the same day → not published: every
   publication reloads the board. The first reading of each day is published for its date.
   Anything else → **nothing written**, last good times stay live, and:
- **Hiccup or outage** (`hiccup()`, `NoAnswer`). The shul's server or Gemini does not answer after all tries (no connection, timeout,
  HTTP 408 / 429 / 5xx; for Gemini: every model) → exit 0 with a "Skipped this time" warning on the run, no email. When no check has
  worked for **24 h**, one run exits 1 (GitHub emails the owner); while the outage lasts, one more every 24 h (`alertedAt`).
- What does not pass by itself (bad reading, not a picture, refused key, retired model, other 4xx) → exit 1 at once.
- The runs hand on `.cache/ohel-shmuel-state.json` (`--state`) in the **Actions cache**, saved by every run, failed ones too:
  `{ lastOk, alertedAt?, seen, look }`. A publication (`updatedAt`) counts as a successful check as well. Without `--state` (by hand)
  every failure is exit 1.
- **Secret** `GEMINI_API_KEY` (Settings → Secrets and variables → Actions). Missing → "GEMINI_API_KEY not set — skipped",
  the run succeeds. **Models**: `DEFAULT_MODEL` / `FALLBACK_MODELS` in `scripts/lib/ohel-shmuel.mjs`, or the repository *variables*
  `GEMINI_MODEL` / `GEMINI_FALLBACK_MODELS` (with commas); a 404 names the one to change. A preview model can be retired at short notice.
- Every run logs one line: UTC + Israel time, ETag, Last-Modified, picture changed, Gemini called, JSON changed, result.
- If the shul really shortens a list by more than a third, or prints a Yom Tov screen in another layout, runs fail until
  someone looks: update the JSON (from the picture) or the limits by hand.
- GitHub **disables scheduled workflows after 60 days** without repo activity in a public repo: re-enable under Actions.
- Options: `--check`, `--force`, `--state <file>`, `--image <file>`, `--from-json <file>`, `--out <file>` (see the script's header).

## Runtime behaviour worth knowing
- `?at=<ISO with offset>` simulates another moment (clock keeps running), e.g. `?at=2026-12-18T15:50:00%2B02:00`.
  Used by tests and the browser verifier; never needed in production.
- Service worker is cache-first for the app shell; a new deploy is picked up on the next navigation or by the
  half-hourly check (`APP_UPDATE_MS`), and the page then reloads itself.
  `main.ts` reloads once a day at 03:00 Jerusalem time (only when SW-controlled, uptime > 6 h, nothing open) as a
  memory-hygiene safety net, which also applies pending updates. It runs from `tick()`, outside
  `refresh()`, so a render bug cannot block it. If the first SW install failed, registration is
  retried on `online` and hourly. SW cache lookups use `ignoreVary` (Vary: Origin hosts).
- The settings sheet closes itself after 60 s idle; the tap-to-enlarge card after 7 s.
- An inline watchdog in `index.html` shows a "browser too old" notice if the module never starts.
- Kiosk/bookmark URL must end with a slash (`…/Zmanim-FrenchHill/`); without it the page is outside the SW scope.
- Settings live in `localStorage` key `frenchhill-board:settings:v1`; location in `frenchhill-board:location:v1`;
  weather cache in `frenchhill-board:weather:v1` (with lat/lon; ignored for any other place).
- The auto theme sets `data-theme` (light/dark) plus `data-sky` (5 phases) on `<html>`; manual Light/Dark
  remove `data-sky`. Phases flip only at zman times, which are already refresh boundaries.
- Playwright for `verify:browser` is not a dependency (use a global install / `npx playwright install chromium`).

- `perf/*.md` were measured on the base board (Zmanim1); `scripts/perf.cjs` runs here too.

## Verification (run before every commit)
```bash
npm ci
npm run typecheck
npm test                 # Vitest: zmanim (pinned to Bet Shemesh = MyZmanim values) + French Hill, night zmanim, worldwide
                         # presets, location / storage keys / weather scoping, lookup, sky, settings, header calendar, arc;
                         # rolling-list.test.ts: today → tomorrow at every time of day, Friday, Shabbat, Yom Tov, midnight;
                         # shul.test.ts: day rules, weekday ↔ Shabbat switch, tomorrow on both cards, overrides, stale
                         # picture, announcement order, English / Hebrew;
                         # ohel-shmuel-updater.test.ts: headers / hash, validator, Gemini answer, English, hiccup / outage, and the whole script
                         # end to end with a mocked network (key never logged, nothing written on failure)
npm run build            # tsc --noEmit + vite build — must be zero errors
npm run verify:browser   # Playwright (global install), ~1 min, parts side by side (one: VERIFY_ONLY=800x480:shul).
                         # Starts `vite preview` itself. 800x480, 1024x600, 1280x800:
                         #  :board = everything from the base board: overflow in auto-12h / light-12h / dark-24h, clock ≥ 1.4×
                         #    UP NEXT, countdown format, 7 s overlay, network drop + offline restart (incl. shul times),
                         #    16 rows, list → tomorrow (afternoon, Thu, Fri, Motzei Shabbat, live midnight), night zmanim, 5 sky phases, New York, search, geolocation, zero animations
                         #  :shul = fixture JSON: weekday / Friday / Shabbat / Motzei Shabbat (live switches), canceled + changed,
                         #    an evening notice about tomorrow crossing midnight (live),
                         #    "Tomorrow" dividers, strip in English / Hebrew fallback + buttons + touch swipe + hidden when empty,
                         #    expanded card (every pair of days, EN / עב, fits, 18 s), longest allowed lists,
                         #    photo live / cached / offline / 30 s, missing + broken JSON
                         #  update = a second deploy reaches a running board; other boards' caches untouched
```
Fixtures: `tests/fixtures/ohel-shmuel/` (two real pictures a day apart and a third two hours later, where only the red line moved; a pair of 27 Dec, where a scrolling box touched its edge as well; the first one's extraction and expected JSON, a day with
changes, an evening notice about tomorrow, a bad extraction). Tests never depend on the content of the live JSON, because the updater runs them before it publishes.

## Deploy
`.github/workflows/deploy.yml` builds, tests and deploys `dist/` to GitHub Pages on push to `main`.
One-time repo settings, in this order: **Settings → General → Default branch: `main`** (the
`github-pages` environment only allows the default branch to deploy), then
**Settings → Pages → Source: GitHub Actions**. Set the manifest `id` (`/Zmanim-FrenchHill/`) before the first
install on the tablet — changing it later orphans the installed app. The updater starts the same workflow
(`workflow_dispatch`) after it publishes new times.
