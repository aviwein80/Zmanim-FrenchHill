import { PHOTO_MS, PHOTO_TIMEOUT_MS } from './config';
import { byId, setHidden, setText } from './dom';

/**
 * Full-screen view of the shul's own lobby picture. Downloaded only when opened (never precached)
 * and released on close: the decoded picture is ~8 MB.
 *  1. online: ask the server for the current picture (a cheap "not modified" when unchanged);
 *  2. offline or failed: the copy in the browser's own cache, if there is one;
 *  3. online without cross-origin permission: a plain <img> still works;
 *  4. otherwise "Photo needs internet".
 */
export class PhotoView {
  readonly el = byId('photo');
  private readonly img = byId('photo-img') as HTMLImageElement;
  private readonly msg = byId('photo-msg');
  private readonly note = byId('photo-note');
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  private ctrl: AbortController | null = null;
  /** Bumped on every open / close, so a late download cannot show up in a closed view. */
  private session = 0;
  private objectUrl = '';

  constructor() {
    this.el.addEventListener('click', (e) => {
      if (e.target instanceof Element && (e.target === this.el || e.target.closest('#photo-close'))) this.close();
    });
    this.img.addEventListener('load', () => {
      setText(this.msg, '');
      setHidden(this.img, false);
    });
    this.img.addEventListener('error', () => {
      if (this.isOpen && this.img.hasAttribute('src')) this.unavailable();
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(url: string): void {
    this.release();
    setText(this.msg, 'Loading the shul photo…');
    setText(this.note, '');
    setHidden(this.el, false);
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => this.close(), PHOTO_MS);
    void this.load(url);
  }

  close(): void {
    clearTimeout(this.closeTimer);
    this.closeTimer = undefined;
    this.release();
    setHidden(this.el, true);
  }

  private async load(url: string): Promise<void> {
    if (!url) {
      this.unavailable();
      return;
    }
    const session = this.session;
    const live = navigator.onLine ? await this.fetchBlob(url, 'no-cache') : null;
    if (session !== this.session) return;
    const blob = live ?? (await this.fetchBlob(url, 'force-cache'));
    if (session !== this.session) return;
    if (blob) {
      this.objectUrl = URL.createObjectURL(blob);
      this.img.src = this.objectUrl;
      if (!live) setText(this.note, 'Saved copy. The latest photo needs internet.');
    } else if (navigator.onLine) {
      this.img.src = url;
    } else {
      this.unavailable();
    }
  }

  private async fetchBlob(url: string, cache: RequestCache): Promise<Blob | null> {
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    const timeout = setTimeout(() => ctrl.abort(), PHOTO_TIMEOUT_MS);
    try {
      const res = await fetch(url, { cache, credentials: 'omit', signal: ctrl.signal });
      return res.ok ? await res.blob() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  private unavailable(): void {
    setHidden(this.img, true);
    setText(this.msg, 'Photo needs internet');
  }

  private release(): void {
    this.session++;
    this.ctrl?.abort();
    this.ctrl = null;
    setHidden(this.img, true);
    this.img.removeAttribute('src');
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = '';
  }
}
