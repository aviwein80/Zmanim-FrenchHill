# Performance Baseline — Zmanim Board

- **Generated**: 2026-12-16T22:50:28.381Z
- **Target URL**: `http://localhost:4173/Zmanim1/`
- **Viewport**: `1280×800` (DPR 1)
- **CPU Throttle**: `6×` via CDP `Emulation.setCPUThrottlingRate`
- **Runtime**: Node `v22.23.5`, Chromium `159.0.8154.6`
- **Network mocks**: Open-Meteo weather mocked deterministically (`17.6 °C`, WMO `2`).
- **Measurement hygiene**: The 60s real-time run uses CDP `Tracing` + `Performance.getMetrics` **without** V8 sampling profiler active (sampling interrupts under 6× CPU throttle inflate `TaskDuration` by ~20–30×). Function-level V8 CPU profiles are captured in a separate isolated pass (Section 4.4).

## 1. Production Bundle Size (`dist/`)

| File | Raw | Gzip (`zlib.gzipSync`) |
|---|---:|---:|
| `assets/index-D5EdH4xL.js` | 198,760 B (194.10 KiB) | 68,820 B (67.21 KiB) |
| `assets/index-BRD-IoGk.css` | 13,760 B (13.44 KiB) | 3,801 B (3.71 KiB) |
| **JS subtotal** | **198,760 B (194.10 KiB)** | **68,820 B (67.21 KiB)** |
| **CSS subtotal** | **13,760 B (13.44 KiB)** | **3,801 B (3.71 KiB)** |
| **JS + CSS total** | **212,520 B (207.54 KiB)** | **72,621 B (70.92 KiB)** |

Supplementary precached shell files:

| File | Raw | Gzip |
|---|---:|---:|
| `index.html` | 16,099 B (15.72 KiB) | 4,059 B (3.96 KiB) |
| `sw.js` | 1,970 B (1.92 KiB) | 960 B (0.94 KiB) |
| `manifest.webmanifest` | 803 B (0.78 KiB) | 363 B (0.35 KiB) |

## 2. 60-Second Real-Time CDP Trace (1280×800, 6× CPU Throttle)

### Summary

| Run | Task (ms) | Busy % | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Paints | TimerFires | Post-GC Heap | DOM Nodes | Listeners |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Run A: Board mode (60s) | 268.77 | 0.448% | 62.28 | 7.89 | 2.00 | 2 | 4 | 4 | 61 | 2.00 MB | 942 | 28 |

### Run A: Board mode (60s)

- **Simulated start**: `2026-12-13T10:29:30+02:00` (wall window: `60.03 s`, 6× CPU throttle)
- **Board state**: `10:29AM` → `10:30AM` | UP NEXT: **Chatzot** (11:34AM), countdown `1h 4m` → `1h 3m` | Weather: `18°`
- **Weather mock**: 1 total request(s) (0 during the 60s trace)
- **Active workers**: `service_worker`: `http://localhost:4173/Zmanim1/sw.js`
- **Console errors**: 0

#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)

| Metric | Value | % of 60s / Per-Tick |
|---|---:|---:|
| TaskDuration (busy time) | 268.77 ms | 0.448% (4.41 ms/tick) |
| ScriptDuration | 62.28 ms | 0.104% (1.02 ms/tick) |
| LayoutDuration | 7.89 ms | 0.013% |
| RecalcStyleDuration | 2.00 ms | 0.003% |
| LayoutCount | 2 | 0.033 / tick |
| RecalcStyleCount | 4 | 0.066 / tick |
| Paint (trace count) | 4 | 0.066 / tick |
| TimerFire (trace count) | 61 | — |
| JSHeapUsedSize (before → pre-GC → post-GC) | 2.01 MB → 2.01 MB → **2.00 MB** | Δ post-GC: -14.3 KiB |
| DOM Nodes (before → post-GC) | 942 → **942** | Δ 0 |
| JSEventListeners / Documents / Frames | 28 / 1 / 1 | — |

#### CDP Trace Event Breakdown

| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| `RunTask` | 562 | 294.04 | 0.523 | 22.79 |
| `TimerFire` | 61 | 106.42 | 1.745 | 12.22 |
| `FunctionCall` | 61 | 63.37 | 1.039 | 9.81 |
| `EvaluateScript` | 0 | 0.00 | 0.000 | 0.00 |
| `UpdateLayoutTree` | 4 | 2.00 | 0.501 | 1.59 |
| `Layout` | 2 | 6.37 | 3.185 | 3.36 |
| `PrePaint` | 6 | 6.36 | 1.060 | 1.96 |
| `Paint` | 4 | 3.70 | 0.926 | 1.74 |
| `CompositeLayers` | 8 | 8.65 | 1.082 | 2.94 |
| `MinorGC` | 0 | 0.00 | 0.000 | 0.00 |
| `MajorGC` | 4 | 68.69 | 17.174 | 20.98 |
| `ResourceSendRequest` | 0 | 0.00 | 0.000 | 0.00 |

Top trace `FunctionCall` entries:
- `ly` [board-app] (`index-D5EdH4xL.js:1`): 60×, 62.17 ms total (max 9.81 ms)
- `(anonymous)` [board-app] (`?at=2026-12-13T10%3A29%3A30%2B02%3A00:214`): 1×, 1.20 ms total (max 1.20 ms)

## 3. Hidden-Page Check (15s Real-Time, `document.hidden === true`)

_Emulated via configurable `document.hidden` / `document.visibilityState` getters + dispatched `visibilitychange` (headless Chromium does not occlude background tabs). Verified `hidden=true` (`hidden`) during measurement and clean restore to `visible` afterwards._

| Metric | Value over 15s while hidden |
|---|---:|
| `TimerFire` count | **16** (1.07 / s) |
| `FunctionCall` count | 16 |
| `TaskDuration` | 53.82 ms |
| `ScriptDuration` | 15.29 ms |
| `LayoutCount` / `RecalcStyleCount` / `Paint` | 0 / 1 / 0 |

## 4. 10 Simulated Minutes Run (Board Mode, `page.clock`, 6× CPU Throttle)

- **Simulated window**: `2026-12-13T09:49:00+02:00` → +10 min (Bet Shemesh, 2026-12-13). Starts at **Sof Zman Tefillah** (9:53AM, `4m 0s` — `< 1h` regime), crosses the real zman boundary at **09:53 AM** into **Chatzot** (11:34 AM — `>= 1h` regime).
- **Note on minute batching**: `page.clock.runFor(60_000)` runs all 60 JS timer ticks per minute before yielding to the compositor, so `TaskDuration`/`ScriptDuration` capture all 60 ticks + 1 full `refresh()`, while per-tick rendering (`Layout`/`RecalcStyle`/`Paint`) is isolated with real compositor flushes in Section 4.2 below.

### 4.1 Minute-by-Minute Metrics (`page.clock.runFor(60_000)` × 10)

| Min | End Clock | Regime | UP NEXT (End) | Task (ms) | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Post-GC Heap | DOM Nodes |
|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 9:50AM | < 1h | Sof Zman Tefillah (`3m 0s`) | 87.15 | 2.76 | 14.08 | 4.01 | 5 | 5 | 2.12 MB | 942 |
| 2 | 9:51AM | < 1h | Sof Zman Tefillah (`2m 0s`) | 75.85 | 1.78 | 12.48 | 2.54 | 4 | 4 | 2.12 MB | 942 |
| 3 | 9:52AM | < 1h | Sof Zman Tefillah (`1m 0s`) | 61.88 | 0.07 | 9.77 | 0.83 | 4 | 4 | 2.12 MB | 942 |
| 4 | 9:53AM | rollover (<1h -> >=1h) | Chatzot (`1h 41m`) | 144.76 | 1.07 | 27.02 | 5.79 | 8 | 8 | 2.13 MB | 942 |
| 5 | 9:54AM | >= 1h | Chatzot (`1h 40m`) | 50.09 | 0.07 | 4.24 | 0.27 | 2 | 3 | 2.13 MB | 942 |
| 6 | 9:55AM | >= 1h | Chatzot (`1h 39m`) | 57.29 | 0.59 | 3.60 | 1.60 | 2 | 4 | 2.14 MB | 942 |
| 7 | 9:56AM | >= 1h | Chatzot (`1h 38m`) | 54.02 | 0.33 | 5.31 | 3.29 | 2 | 4 | 2.14 MB | 942 |
| 8 | 9:57AM | >= 1h | Chatzot (`1h 37m`) | 62.43 | 0.12 | 4.63 | 0.97 | 2 | 4 | 2.16 MB | 942 |
| 9 | 9:58AM | >= 1h | Chatzot (`1h 36m`) | 94.31 | 1.90 | 3.89 | 2.82 | 2 | 4 | 2.19 MB | 942 |
| 10 | 9:59AM | >= 1h | Chatzot (`1h 35m`) | 54.91 | 0.10 | 4.65 | 3.43 | 2 | 3 | 2.19 MB | 942 |
| **Total** | — | 10 min | — | **742.69** | **8.79** | **89.66** | **25.55** | **33** | **43** | Δ **79.8 KiB** | Δ **0** |

Per-regime minute averages:
- **`< 1h` minutes (3)**: Task 74.96 ms/min, Script 1.54 ms/min, Layout 12.11 ms/min, Style 2.46 ms/min
- **Zman rollover minute (1)**: Task 144.76 ms/min, Script 1.07 ms/min, Layout 27.02 ms/min, Style 5.79 ms/min
- **`>= 1h` minutes (6)**: Task 62.18 ms/min, Script 0.52 ms/min, Layout 4.39 ms/min, Style 2.06 ms/min

### 4.2 Isolated Per-Tick Micro-Benchmarks (Frame-Flushed Between Ticks)

| Scenario | Ticks | Transition | Task / tick | Script / tick | Layout / tick | Style / tick | Layouts / tick | Styles / tick | Paints / tick |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 10 ticks in < 1h (no minute boundary) | 10 | `9:49AM (Sof Zman Tefillah 3m 50s)` → `9:49AM (Sof Zman Tefillah 3m 40s)` | 17.05 ms | 0.30 ms | 2.93 ms | 0.60 ms | **1.00** | **1.00** | **2.00** |
| 10 ticks in >= 1h (no minute boundary) | 10 | `9:54AM (Chatzot 1h 39m)` → `9:54AM (Chatzot 1h 39m)` | 6.04 ms | 0.01 ms | 0.00 ms | 0.15 ms | **0.00** | **0.10** | **0.00** |
| Minute-boundary tick (>= 1h) | 2 | `9:54AM (Chatzot 1h 39m)` → `9:55AM (Chatzot 1h 39m)` | 18.77 ms | 0.01 ms | 2.11 ms | 0.83 ms | **0.50** | **0.50** | **1.00** |
| Zman-rollover tick (Sof Zman Tefillah -> Chatzot) | 2 | `9:52AM (Sof Zman Tefillah 2s)` → `9:53AM (Chatzot 1h 41m)` | 27.37 ms | 0.02 ms | 6.63 ms | 3.03 ms | **1.00** | **1.00** | **2.00** |

### 4.3 30-Minute Weather Refresh Check

- **Requests**: 1 at boot → 1 after 10 min → **2** after crossing +30 min (**CONFIRMED triggered**).
- **30-min boundary window cost (25s sim span incl. fetch + `renderWeather`)**: Task 47.54 ms, Script 0.04 ms, LayoutCount 2, RecalcStyleCount 2.

### 4.4 Isolated V8 CPU Function Hotspots (10 Simulated Minutes, 200 µs Sampling)

_Captured in a dedicated pass outside the 60s trace so profiler sampling does not perturb `TaskDuration`._

#### Board mode (10 simulated minutes)

| Function | Location | Self (ms) | Total (ms) | Samples | Named Callees |
|---|---|---:|---:|---:|---|
| `_runTo` | (native) | 9.45 | 268.85 | 7 | `_callFirstTimer` |
| `_callFirstTimer` | (native) | 8.52 | 260.71 | 9 | `_takeFirstTimer`, `timerFound` |
| `ly` | `index-D5EdH4xL.js:1:190221` | 7.35 | 200.02 | 8 | `renderCountdown` |
| `uy` | `index-D5EdH4xL.js:1:190390` | 0.00 | 86.73 | 0 | `globalObject.<computed>` |
| `globalObject.<computed>` | (native) | 3.83 | 86.73 | 3 | `setTimeout` |
| `setTimeout` | (native) | 6.60 | 82.90 | 7 | `addTimer` |
| `addTimer` | (native) | 76.30 | 76.30 | 80 | — |
| `sy` | `index-D5EdH4xL.js:1:189542` | 2.63 | 57.68 | 3 | `renderList`, `renderArc`, `renderClock`, `applyTheme`, `renderHero`, `renderWeather` |
| `renderCountdown` | `index-D5EdH4xL.js:1:185423` | 16.94 | 43.94 | 20 | — |
| `timerFound` | (native) | 0.30 | 41.81 | 2 | `postTask` |
| `postTask` | (native) | 2.71 | 41.51 | 5 | `postMessage` |
| `postMessage` | (native) | 38.80 | 38.80 | 40 | — |
| `Q` | `index-D5EdH4xL.js:1:180469` | 30.26 | 30.26 | 40 | — |
| `renderList` | `index-D5EdH4xL.js:1:184610` | 8.76 | 17.65 | 9 | `toggle` |
| `(anonymous)` | (native) | 0.00 | 17.30 | 0 | `evaluate` |

## 5. Key Baseline Findings & Hot Spots

1. **Board mode steady-state (60s, `>= 1h` regime crossing 10:30 minute boundary, 6× CPU throttle)**: **268.77 ms** total main-thread task time (**0.448%** CPU), Script 62.28 ms, Layout 7.89 ms, Style 2.00 ms, **61** `TimerFire` wakeups, **2** layouts, **4** style recalcs, **4** paints, post-GC heap **2.00 MB**, **942** DOM nodes.
2. **Per-second tick cost (`< 1h` vs `>= 1h`)**: In `< 1h` (countdown seconds ticking), each 1s tick causes **1.00 layouts, 1.00 style recalcs, 2.00 paints** (17.05 ms/tick). In `>= 1h` (between minute boundaries), `setText` no-op skipping avoids DOM writes → **0.00 layouts, 0.10 style recalcs, 0.00 paints** (6.04 ms/tick).
3. **Minute-boundary & zman-rollover `refresh()`**: Minute boundary costs **37.53 ms** over 2 ticks (1 layouts, 1 style recalcs, 2 paints); zman rollover (`Sof Zman Tefillah` → `Chatzot`) costs **54.74 ms** (2 layouts, 2 style recalcs, 4 paints).
4. **Hidden-page behavior**: While `document.hidden === true`, the 1s `tick()` loop **keeps firing** (**16** `TimerFire` wakeups in 15s, 53.82 ms task time, 15.29 ms script time) because `visibilitychange` only refreshes on returning to `visible` and does not pause timers while hidden.
5. **10-minute stability**: Across 10 simulated minutes (10 minute refreshes + 1 zman rollover), post-GC heap delta is **79.8 KiB** and DOM node delta is **0** (zero DOM growth).
