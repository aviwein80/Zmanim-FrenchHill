# Performance After-Fix — Zmanim Board

- **Generated**: 2026-12-16T22:56:33.841Z
- **Target URL**: `http://localhost:4173/Zmanim1/`
- **Viewport**: `1280×800` (DPR 1)
- **CPU Throttle**: `6×` via CDP `Emulation.setCPUThrottlingRate`
- **Runtime**: Node `v22.23.5`, Chromium `159.0.8154.6`
- **Network mocks**: Open-Meteo weather mocked deterministically (`17.6 °C`, WMO `2`).
- **Measurement hygiene**: The 60s real-time run uses CDP `Tracing` + `Performance.getMetrics` **without** V8 sampling profiler active (sampling interrupts under 6× CPU throttle inflate `TaskDuration` by ~20–30×). Function-level V8 CPU profiles are captured in a separate isolated pass (Section 4.4).

## 1. Production Bundle Size (`dist/`)

| File | Raw | Gzip (`zlib.gzipSync`) |
|---|---:|---:|
| `assets/index-BnvxZdp4.js` | 200,524 B (195.82 KiB) | 69,354 B (67.73 KiB) |
| `assets/index-BRD-IoGk.css` | 13,760 B (13.44 KiB) | 3,801 B (3.71 KiB) |
| **JS subtotal** | **200,524 B (195.82 KiB)** | **69,354 B (67.73 KiB)** |
| **CSS subtotal** | **13,760 B (13.44 KiB)** | **3,801 B (3.71 KiB)** |
| **JS + CSS total** | **214,284 B (209.26 KiB)** | **73,155 B (71.44 KiB)** |

Supplementary precached shell files:

| File | Raw | Gzip |
|---|---:|---:|
| `index.html` | 16,099 B (15.72 KiB) | 4,058 B (3.96 KiB) |
| `sw.js` | 1,970 B (1.92 KiB) | 958 B (0.94 KiB) |
| `manifest.webmanifest` | 803 B (0.78 KiB) | 363 B (0.35 KiB) |

## 2. 60-Second Real-Time CDP Trace (1280×800, 6× CPU Throttle)

### Summary

| Run | Task (ms) | Busy % | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Paints | TimerFires | Post-GC Heap | DOM Nodes | Listeners |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Run A: Board mode (60s) | 120.44 | 0.201% | 12.16 | 6.96 | 3.62 | 2 | 4 | 4 | 5 | 2.00 MB | 942 | 29 |

### Run A: Board mode (60s)

- **Simulated start**: `2026-12-13T10:29:30+02:00` (wall window: `60.00 s`, 6× CPU throttle)
- **Board state**: `10:29AM` → `10:30AM` | UP NEXT: **Chatzot** (11:34AM), countdown `1h 4m` → `1h 3m` | Weather: `18°`
- **Weather mock**: 1 total request(s) (0 during the 60s trace)
- **Active workers**: `service_worker`: `http://localhost:4173/Zmanim1/sw.js`
- **Console errors**: 0

#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)

| Metric | Value | % of 60s / Per-Tick |
|---|---:|---:|
| TaskDuration (busy time) | 120.44 ms | 0.201% (24.09 ms/tick) |
| ScriptDuration | 12.16 ms | 0.020% (2.43 ms/tick) |
| LayoutDuration | 6.96 ms | 0.012% |
| RecalcStyleDuration | 3.62 ms | 0.006% |
| LayoutCount | 2 | 0.400 / tick |
| RecalcStyleCount | 4 | 0.800 / tick |
| Paint (trace count) | 4 | 0.800 / tick |
| TimerFire (trace count) | 5 | — |
| JSHeapUsedSize (before → pre-GC → post-GC) | 2.01 MB → 2.01 MB → **2.00 MB** | Δ post-GC: -15.2 KiB |
| DOM Nodes (before → post-GC) | 942 → **942** | Δ 0 |
| JSEventListeners / Documents / Frames | 29 / 1 / 1 | — |

#### CDP Trace Event Breakdown

| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| `RunTask` | 485 | 139.99 | 0.289 | 16.49 |
| `TimerFire` | 5 | 18.44 | 3.688 | 9.71 |
| `FunctionCall` | 5 | 13.17 | 2.634 | 7.56 |
| `EvaluateScript` | 0 | 0.00 | 0.000 | 0.00 |
| `UpdateLayoutTree` | 4 | 3.63 | 0.907 | 1.83 |
| `Layout` | 2 | 5.41 | 2.705 | 3.71 |
| `PrePaint` | 6 | 5.89 | 0.981 | 1.86 |
| `Paint` | 4 | 4.31 | 1.078 | 1.75 |
| `CompositeLayers` | 8 | 7.15 | 0.894 | 1.77 |
| `MinorGC` | 0 | 0.00 | 0.000 | 0.00 |
| `MajorGC` | 4 | 50.45 | 12.614 | 16.17 |
| `ResourceSendRequest` | 0 | 0.00 | 0.000 | 0.00 |

Top trace `FunctionCall` entries:
- `fy` [board-app] (`index-BnvxZdp4.js:1`): 4×, 13.09 ms total (max 7.56 ms)
- `(anonymous)` [board-app] (`?at=2026-12-13T10%3A29%3A30%2B02%3A00:214`): 1×, 0.08 ms total (max 0.08 ms)

## 3. Hidden-Page Check (15s Real-Time, `document.hidden === true`)

_Emulated via configurable `document.hidden` / `document.visibilityState` getters + dispatched `visibilitychange` (headless Chromium does not occlude background tabs). Verified `hidden=true` (`hidden`) during measurement and clean restore to `visible` afterwards._

| Metric | Value over 15s while hidden |
|---|---:|
| `TimerFire` count | **1** (0.07 / s) |
| `FunctionCall` count | 1 |
| `TaskDuration` | 6.46 ms |
| `ScriptDuration` | 0.57 ms |
| `LayoutCount` / `RecalcStyleCount` / `Paint` | 0 / 0 / 0 |

## 4. 10 Simulated Minutes Run (Board Mode, `page.clock`, 6× CPU Throttle)

- **Simulated window**: `2026-12-13T09:49:00+02:00` → +10 min (Bet Shemesh, 2026-12-13). Starts at **Sof Zman Tefillah** (9:53AM, `4m 0s` — `< 1h` regime), crosses the real zman boundary at **09:53 AM** into **Chatzot** (11:34 AM — `>= 1h` regime).
- **Note on minute batching**: `page.clock.runFor(60_000)` runs all 60 JS timer ticks per minute before yielding to the compositor, so `TaskDuration`/`ScriptDuration` capture all 60 ticks + 1 full `refresh()`, while per-tick rendering (`Layout`/`RecalcStyle`/`Paint`) is isolated with real compositor flushes in Section 4.2 below.

### 4.1 Minute-by-Minute Metrics (`page.clock.runFor(60_000)` × 10)

| Min | End Clock | Regime | UP NEXT (End) | Task (ms) | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Post-GC Heap | DOM Nodes |
|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 9:50AM | < 1h | Sof Zman Tefillah (`3m 0s`) | 87.17 | 0.13 | 10.43 | 3.91 | 5 | 5 | 2.12 MB | 942 |
| 2 | 9:51AM | < 1h | Sof Zman Tefillah (`2m 0s`) | 56.96 | 0.06 | 7.52 | 2.37 | 4 | 4 | 2.13 MB | 942 |
| 3 | 9:52AM | < 1h | Sof Zman Tefillah (`1m 0s`) | 65.60 | 0.14 | 9.14 | 2.00 | 4 | 4 | 2.13 MB | 942 |
| 4 | 9:53AM | rollover (<1h -> >=1h) | Chatzot (`1h 41m`) | 66.54 | 0.07 | 10.00 | 3.17 | 4 | 4 | 2.13 MB | 942 |
| 5 | 9:54AM | >= 1h | Chatzot (`1h 40m`) | 31.25 | 0.01 | 3.71 | 1.24 | 2 | 2 | 2.14 MB | 942 |
| 6 | 9:55AM | >= 1h | Chatzot (`1h 39m`) | 30.53 | 0.01 | 4.13 | 1.83 | 2 | 2 | 2.14 MB | 942 |
| 7 | 9:56AM | >= 1h | Chatzot (`1h 38m`) | 32.31 | 0.01 | 2.67 | 1.94 | 2 | 2 | 2.14 MB | 942 |
| 8 | 9:57AM | >= 1h | Chatzot (`1h 37m`) | 34.31 | 1.68 | 3.86 | 2.20 | 2 | 2 | 2.16 MB | 942 |
| 9 | 9:58AM | >= 1h | Chatzot (`1h 36m`) | 27.35 | 1.94 | 3.64 | 1.18 | 2 | 2 | 2.17 MB | 942 |
| 10 | 9:59AM | >= 1h | Chatzot (`1h 35m`) | 32.32 | 0.01 | 3.77 | 0.98 | 2 | 3 | 2.17 MB | 942 |
| **Total** | — | 10 min | — | **464.33** | **4.07** | **58.87** | **20.83** | **29** | **30** | Δ **48.0 KiB** | Δ **0** |

Per-regime minute averages:
- **`< 1h` minutes (3)**: Task 69.91 ms/min, Script 0.11 ms/min, Layout 9.03 ms/min, Style 2.76 ms/min
- **Zman rollover minute (1)**: Task 66.54 ms/min, Script 0.07 ms/min, Layout 10.00 ms/min, Style 3.17 ms/min
- **`>= 1h` minutes (6)**: Task 31.34 ms/min, Script 0.61 ms/min, Layout 3.63 ms/min, Style 1.56 ms/min

### 4.2 Isolated Per-Tick Micro-Benchmarks (Frame-Flushed Between Ticks)

| Scenario | Ticks | Transition | Task / tick | Script / tick | Layout / tick | Style / tick | Layouts / tick | Styles / tick | Paints / tick |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 10 ticks in < 1h (no minute boundary) | 10 | `9:49AM (Sof Zman Tefillah 3m 50s)` → `9:49AM (Sof Zman Tefillah 3m 40s)` | 14.61 ms | 0.01 ms | 2.95 ms | 0.95 ms | **1.00** | **1.00** | **2.00** |
| 10 ticks in >= 1h (no minute boundary) | 10 | `9:54AM (Chatzot 1h 39m)` → `9:54AM (Chatzot 1h 39m)` | 3.66 ms | 0.00 ms | 0.00 ms | 0.24 ms | **0.00** | **0.10** | **0.00** |
| Minute-boundary tick (>= 1h) | 2 | `9:54AM (Chatzot 1h 39m)` → `9:55AM (Chatzot 1h 39m)` | 12.22 ms | 0.01 ms | 1.93 ms | 0.77 ms | **0.50** | **0.50** | **1.00** |
| Zman-rollover tick (Sof Zman Tefillah -> Chatzot) | 2 | `9:52AM (Sof Zman Tefillah 2s)` → `9:53AM (Chatzot 1h 41m)` | 24.84 ms | 0.01 ms | 5.66 ms | 2.13 ms | **1.00** | **1.00** | **2.00** |

### 4.3 30-Minute Weather Refresh Check

- **Requests**: 1 at boot → 1 after 10 min → **2** after crossing +30 min (**CONFIRMED triggered**).
- **30-min boundary window cost (25s sim span incl. fetch + `renderWeather`)**: Task 38.17 ms, Script 0.29 ms, LayoutCount 2, RecalcStyleCount 3.

### 4.4 Isolated V8 CPU Function Hotspots (10 Simulated Minutes, 200 µs Sampling)

_Captured in a dedicated pass outside the 60s trace so profiler sampling does not perturb `TaskDuration`._

#### Board mode (10 simulated minutes)

| Function | Location | Self (ms) | Total (ms) | Samples | Named Callees |
|---|---|---:|---:|---:|---|
| `_runTo` | (native) | 0.65 | 184.49 | 2 | `_callFirstTimer` |
| `_callFirstTimer` | (native) | 2.83 | 183.84 | 3 | `_takeFirstTimer`, `timerFound` |
| `fy` | `index-BnvxZdp4.js:1:191719` | 6.99 | 148.12 | 10 | `renderCountdown` |
| `uy` | `index-BnvxZdp4.js:1:190943` | 2.80 | 62.05 | 3 | `renderClock`, `renderList`, `renderArc`, `applyTheme`, `renderHero`, `renderWeather` |
| `py` | `index-BnvxZdp4.js:1:191914` | 6.64 | 45.84 | 7 | `globalObject.<computed>` |
| `globalObject.<computed>` | (native) | 0.06 | 39.20 | 1 | `setTimeout` |
| `setTimeout` | (native) | 2.97 | 39.14 | 2 | `addTimer` |
| `addTimer` | (native) | 36.17 | 36.17 | 34 | — |
| `renderCountdown` | `index-BnvxZdp4.js:1:186674` | 6.98 | 29.63 | 7 | — |
| `Q` | `index-BnvxZdp4.js:1:181677` | 24.95 | 24.95 | 22 | — |
| `timerFound` | (native) | 0.00 | 21.79 | 0 | `postTask` |
| `postTask` | (native) | 1.10 | 21.79 | 2 | `postMessage` |
| `postMessage` | (native) | 20.69 | 20.69 | 24 | — |
| `renderList` | `index-BnvxZdp4.js:1:185861` | 6.88 | 16.21 | 7 | — |
| `Lv` | `index-BnvxZdp4.js:1:181878` | 5.37 | 15.25 | 3 | — |

## 5. Key After-Fix Findings

1. **Board mode steady-state (60s, `>= 1h` regime crossing 10:30 minute boundary, 6× CPU throttle)**: **120.44 ms** total main-thread task time (**0.201%** CPU), Script 12.16 ms, Layout 6.96 ms, Style 3.62 ms, **5** `TimerFire` wakeups, **2** layouts, **4** style recalcs, **4** paints, post-GC heap **2.00 MB**, **942** DOM nodes.
2. **Per-second tick cost (`< 1h` vs `>= 1h`)**: In `< 1h` (countdown seconds ticking), each 1s tick causes **1.00 layouts, 1.00 style recalcs, 2.00 paints** (14.61 ms/tick). In `>= 1h` (between minute boundaries), `setText` no-op skipping avoids DOM writes → **0.00 layouts, 0.10 style recalcs, 0.00 paints** (3.66 ms/tick).
3. **Minute-boundary & zman-rollover `refresh()`**: Minute boundary costs **24.44 ms** over 2 ticks (1 layouts, 1 style recalcs, 2 paints); zman rollover (`Sof Zman Tefillah` → `Chatzot`) costs **49.68 ms** (2 layouts, 2 style recalcs, 4 paints).
4. **Hidden-page behavior**: While `document.hidden === true`, the app `tick()` loop is **paused** (1 total `TimerFire` in 15s — at most the one-shot inline boot watchdog; 0.57 ms script time, 6.46 ms task time, 0/0/0 layout/style/paint).
5. **10-minute stability**: Across 10 simulated minutes (10 minute refreshes + 1 zman rollover), post-GC heap delta is **48.0 KiB** and DOM node delta is **0** (zero DOM growth).
