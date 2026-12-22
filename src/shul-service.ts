import { SHUL_RETRY_MS, SHUL_TIMEOUT_MS } from './config';
import { ShulDayCache, parseShulFile } from './shul';

export type ShulState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; cache: ShulDayCache };

/**
 * Loads `shuls/ohel-shmuel.json` once per page load. The file is precached by the service worker,
 * so this works offline; new times arrive as a new deploy (sw-register.ts looks for one every
 * half hour and reloads the page). One AbortController, one retry timer, listeners attached once.
 */
export class ShulService {
  private readonly url: string;
  private readonly onChange: () => void;
  private current: ShulState = { status: 'loading' };
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private inFlight = false;

  constructor(base: string, onChange: () => void) {
    this.url = `${base}shuls/ohel-shmuel.json`;
    this.onChange = onChange;
  }

  get state(): ShulState {
    return this.current;
  }

  start(): void {
    window.addEventListener('online', this.retryNow);
    document.addEventListener('visibilitychange', this.handleVisibility);
    void this.load();
  }

  private readonly retryNow = (): void => {
    if (!document.hidden && this.current.status === 'error' && !this.inFlight) void this.load();
  };

  private readonly handleVisibility = (): void => {
    if (document.hidden) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    } else {
      this.retryNow();
    }
  };

  private async load(): Promise<void> {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    // Offline without a service worker: a fetch could only fail (and log a console error).
    const controlled = 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null;
    if (!navigator.onLine && !controlled) {
      this.settle({ status: 'error' });
      return;
    }
    this.inFlight = true;
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), SHUL_TIMEOUT_MS);
    let next: ShulState = { status: 'error' };
    try {
      const res = await fetch(this.url, { signal: ctrl.signal });
      const file = res.ok ? parseShulFile(await res.json()) : null;
      if (file) next = { status: 'ready', cache: new ShulDayCache(file) };
    } catch {
      /* offline, timeout or not JSON: a calm message and a retry */
    } finally {
      clearTimeout(timeout);
      this.inFlight = false;
    }
    this.settle(next);
  }

  private settle(next: ShulState): void {
    this.current = next;
    if (next.status === 'error' && !document.hidden) {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => void this.load(), SHUL_RETRY_MS);
    }
    this.onChange();
  }
}
