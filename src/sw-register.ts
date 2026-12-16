/**
 * Registers the build-generated service worker (production only).
 * - When an updated worker takes over a page that was already controlled, reload once so the
 *   new assets are used.
 * - If the first install failed (e.g. flaky Wi-Fi dropped one precache request — `addAll` is
 *   all-or-nothing), retry when the device comes back online and hourly until a worker controls
 *   the page. One listener and one interval, both created once.
 */
const RETRY_MS = 60 * 60_000;

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  const base = import.meta.env.BASE_URL;
  let hadController = sw.controller !== null;
  let reloading = false;
  let retryTimer: ReturnType<typeof setInterval> | undefined;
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
    location.reload();
  });
  const register = (): void => {
    sw.register(`${base}sw.js`, { scope: base }).catch(() => {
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
