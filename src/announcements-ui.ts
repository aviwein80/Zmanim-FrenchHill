import { STRIP_ALERT_RETURN_MS } from './config';
import { byId, setAttr, setHidden, setText } from './dom';
import { announcementLine, stepIndex, swipeStep, type VisibleAnnouncement } from './shul';
import type { TimeFormat } from './time';

/**
 * The one-line announcements strip under the header. One announcement at a time; ‹ › or a swipe
 * moves one step (content changes instantly, no animation, no auto-rotation). Hidden when there
 * is nothing to show, which gives its height back to the board. Listeners are attached once.
 * English, left to right; the shul's Hebrew (right to left) only for one without a translation.
 */
export class AnnouncementStrip {
  readonly el = byId('ann');
  private readonly body = byId('ann-body');
  private readonly mark = byId('ann-mark');
  private readonly text = byId('ann-text');
  private readonly when = byId('ann-when');
  private readonly pos = byId('ann-pos');
  private readonly prev = byId('ann-prev');
  private readonly next = byId('ann-next');

  private items: readonly VisibleAnnouncement[] = [];
  private index = 0;
  private fmt: TimeFormat = '12h';
  private touchedAt = 0;
  private startX = 0;
  private startY = 0;
  private pointer = -1;

  constructor() {
    // The strip is never a way into the shul or zman cards.
    this.el.addEventListener('click', (e) => e.stopPropagation());
    this.prev.addEventListener('click', () => this.step(-1));
    this.next.addEventListener('click', () => this.step(1));
    const body = this.body;
    if ('PointerEvent' in window) {
      body.addEventListener('pointerdown', (e) => {
        this.pointer = e.pointerId;
        this.begin(e.clientX, e.clientY);
        // Keep receiving the drag when the finger leaves the strip.
        body.setPointerCapture(e.pointerId);
      });
      body.addEventListener('pointerup', (e) => {
        if (e.pointerId !== this.pointer) return;
        this.pointer = -1;
        this.end(e.clientX, e.clientY);
      });
      body.addEventListener('pointercancel', () => {
        this.pointer = -1;
      });
    } else {
      body.addEventListener('touchstart', (e) => this.begin(e.changedTouches[0].clientX, e.changedTouches[0].clientY), { passive: true });
      body.addEventListener('touchend', (e) => this.end(e.changedTouches[0].clientX, e.changedTouches[0].clientY), { passive: true });
    }
  }

  get visible(): boolean {
    return this.items.length > 0;
  }

  /** Show `items` (already in display order). Keeps the current one while it is still there. */
  render(items: readonly VisibleAnnouncement[], fmt: TimeFormat): void {
    this.fmt = fmt;
    const current = this.items[this.index]?.id;
    this.items = items;
    const kept = items.findIndex((a) => a.id === current);
    this.index = kept >= 0 ? kept : 0;
    // Someone browsed on and walked away: an active alert comes back by itself.
    if (items[0]?.kind === 'alert' && items[this.index].kind !== 'alert' && Date.now() - this.touchedAt > STRIP_ALERT_RETURN_MS) {
      this.index = 0;
    }
    this.show();
  }

  private begin(x: number, y: number): void {
    this.startX = x;
    this.startY = y;
  }

  private end(x: number, y: number): void {
    const step = swipeStep(x - this.startX, y - this.startY);
    if (step) this.step(step);
  }

  private step(delta: number): void {
    this.touchedAt = Date.now();
    this.index = stepIndex(this.index, delta, this.items.length);
    this.show();
  }

  private show(): void {
    const n = this.items.length;
    setHidden(this.el, n === 0);
    const a = this.items[this.index];
    if (!a) return;
    const alert = a.kind === 'alert';
    this.el.classList.toggle('is-alert', alert);
    this.el.classList.toggle('is-single', n === 1);
    setAttr(this.el, 'data-kind', a.kind);
    setHidden(this.mark, !alert);
    const line = announcementLine(a, 'en', this.fmt);
    setText(this.text, line.text);
    setAttr(this.text, 'lang', line.lang);
    setAttr(this.text, 'dir', line.lang === 'en' ? 'ltr' : 'rtl');
    setAttr(this.el, 'data-lang', line.lang);
    setText(this.when, a.when);
    setText(this.pos, `${this.index + 1}/${n}`);
  }
}
