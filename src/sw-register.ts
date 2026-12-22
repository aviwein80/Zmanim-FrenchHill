import { APP_UPDATE_MS } from './config';

/**
 * Registers the build-generated service worker (production only).
 * - Every half hour (while visible and online) it asks whether a new version was deployed. New shul
 *   times and announcements are part of the app, so this is how today's alert reaches a board
 *   that is never touched: a ~2 KB request, and a download only when something changed.
 * - When an updated worker takes over a page that was already controlled, reload once so the
 *   new assets are used; not while someone is reading a card or using Settings (`isBusy`).
 * - If the first install failed (e.g. flaky Wi-Fi dropped one precache request — `addAll` is
 *   all-or-nothing), retry when the device comes back online and hourly until a worker controls
 *   the page. One listener and one interval, both created once.
 */
const RETRY_MS = 60 * 60_000;
const BUSY_RETRY_MS = 5_000;

export function registerServiceWorker(isBusy: () => boolean): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  const base = import.meta.env.BASE_URL;
  let hadController = sw.controller !== null;
  let reloading = false;
  let retryTimer: ReturnType<typeof setInterval> | undefined;
  let updateTimer: ReturnType<typeof setInterval> | undefined;
  const stopRetry = (): void => {
    if (retryTimer !== undefined) {
      clearInterval(retryTimer);
      retryTimer = undefined;
    }
  };
  sw.addEventListener('controllerchange', () => {
    stopRetry();
    // The first claim of an uncontrolled page needs no reload; any later takeover does.
    if (!hadController) {
      hadController = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    const reloadWhenIdle = (): void => {
      if (isBusy()) setTimeout(reloadWhenIdle, BUSY_RETRY_MS);
      else location.reload();
    };
    reloadWhenIdle();
  });
  const register = (): void => {
    sw.register(`${base}sw.js`, { scope: base })
      .then((reg) => {
        if (updateTimer !== undefined) return;
        updateTimer = setInterval(() => {
          if (!document.hidden && navigator.onLine) reg.update().catch(() => undefined);
        }, APP_UPDATE_MS);
      })
      .catch(() => {
        /* e.g. private mode or offline — the board still works, just not offline */
      });
  };
  const retryIfUncontrolled = (): void => {
    if (sw.controller) {
      stopRetry();
      return;
    }
    if (!document.hidden) register();
  };
  window.addEventListener('online', retryIfUncontrolled);
  if (!hadController) retryTimer = setInterval(retryIfUncontrolled, RETRY_MS);
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
