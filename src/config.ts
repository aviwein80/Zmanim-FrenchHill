/*
 * The board location (default French Hill, Jerusalem) lives in location.ts and is chosen in Settings.
 */

/** How long the tap-to-enlarge card stays up. */
export const OVERLAY_MS = 7_000;
/** How long the expanded shul card (today's full schedule + announcements) stays up. */
export const SHUL_OVERLAY_MS = 18_000;
/** How long the full-screen shul photo stays up. */
export const PHOTO_MS = 30_000;
/** The photo download gives up after this long. */
export const PHOTO_TIMEOUT_MS = 20_000;
/** Shul JSON download gives up after this long (it is normally served by the SW cache). */
export const SHUL_TIMEOUT_MS = 15_000;
/** While the shul JSON could not be loaded, try again this often (and on `online`). */
export const SHUL_RETRY_MS = 15 * 60_000;
/** Look for a new deploy (new shul times or announcements) this often while online. */
export const APP_UPDATE_MS = 30 * 60_000;
/** Left on another announcement, the strip goes back to an active alert after this long. */
export const STRIP_ALERT_RETURN_MS = 2 * 60_000;
/** The settings sheet closes itself after this long without a tap (it covers the hero). */
export const SETTINGS_IDLE_MS = 60_000;
/** Weather refresh cadence while online. */
export const WEATHER_REFRESH_MS = 30 * 60_000;
/** Cached weather older than this is shown dimmed as "stale". */
export const WEATHER_STALE_MS = 2 * 60 * 60_000;
/** Abort a weather request that hangs longer than this. */
export const WEATHER_TIMEOUT_MS = 15_000;
/** Safety-net page reload (memory hygiene) happens once a day at this Jerusalem hour. */
export const DAILY_RELOAD_HOUR = 3;
/** Never auto-reload before the page has been up this long. */
export const DAILY_RELOAD_MIN_UPTIME_MS = 6 * 60 * 60_000;
/** Geolocation / reverse lookup / city search give up after this long. */
export const LOOKUP_TIMEOUT_MS = 12_000;
