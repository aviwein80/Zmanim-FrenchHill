import { byId, part, setAttr, setHidden, setText } from './dom';
import {
  announcementLine,
  formatStamp,
  itemLabel,
  lineName,
  nextMinyanText,
  shulRows,
  type Lang,
  type OvLine,
  type ShulCardView,
  type ShulDayView,
  type ShulFile,
  type ShulItem,
  type ShulOverlayView,
  type VisibleAnnouncement,
} from './shul';
import { formatCountdownMinutes, formatTimeIn, getBoardTimeZone, type TimeFormat } from './time';

/** Most minyanim the card ever shows. */
export const CARD_ROWS = 5;
/** Lines per column of the expanded card (the updater's limits keep every real day within it). */
export const OV_LINES = 18;
/** Announcement slots of the expanded card (the updater accepts at most this many). */
const OV_ANNOUNCEMENTS = 20;

interface CardRow {
  li: HTMLElement;
  label: HTMLElement;
  room: HTMLElement;
  tag: HTMLElement;
  flag: HTMLElement;
  old: HTMLElement;
  main: HTMLElement;
  suf: HTMLElement;
}

interface OvRow {
  li: HTMLElement;
  he: HTMLElement;
  room: HTMLElement;
  en: HTMLElement;
  flag: HTMLElement;
  old: HTMLElement;
  main: HTMLElement;
  suf: HTMLElement;
}

interface OvDay {
  name: HTMLElement;
  date: HTMLElement;
  extra: HTMLElement;
  notes: HTMLElement;
  /** Shacharit | Mincha, Maariv and the rest */
  cols: OvRow[][];
}

export type ShulCardState = { kind: 'view'; file: ShulFile; view: ShulCardView } | { kind: 'msg'; title: string; sub: string };

function buildRows<T>(host: HTMLElement, n: number, html: string, refs: (li: HTMLElement) => T): T[] {
  const out: T[] = [];
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) {
    const li = document.createElement('li');
    li.hidden = true;
    li.innerHTML = html;
    out.push(refs(li));
    frag.appendChild(li);
  }
  host.appendChild(frag);
  return out;
}

const TIME_HTML = '<s class="t-old"></s><span class="t-main"></span><span class="t-suf"></span>';

/**
 * The Ohel Shmuel card and its expanded version. Every node is created once (constructor);
 * renderers only change text, attributes and classes.
 */
export class ShulUI {
  readonly card = byId('shul');
  readonly overlay = byId('shul-overlay');
  readonly photoBtn = byId('sov-photo');

  private readonly alert = byId('shul-alert');
  private readonly ctx = byId('shul-ctx');
  private readonly next = byId('shul-next');
  private readonly stale = byId('shul-stale');
  private readonly msgTitle = byId('shul-msg-title');
  private readonly msgSub = byId('shul-msg-sub');
  private readonly rows: CardRow[];

  private readonly divider = byId('shul-day-line');
  private readonly dividerDate = byId('shul-day-date');

  private readonly ovNext = byId('sov-next');
  private readonly ovFoot = byId('sov-foot');
  private readonly ovCols = byId('sov-cols');
  private readonly ovDays: OvDay[];
  private readonly ovAnn = byId('sov-ann');
  private readonly ovAnnList = byId('sov-ann-list');
  private readonly ovLang = byId('sov-lang');
  private readonly ovAnnRows: { li: HTMLElement; when: HTMLElement; text: HTMLElement }[];
  /** Announcements in the expanded card: English, or the shul's own Hebrew (EN / עב). */
  private annLang: Lang = 'en';

  constructor() {
    this.rows = buildRows(
      byId('shul-items'),
      CARD_ROWS,
      '<span class="mi-label"></span><span class="mi-room" dir="rtl" lang="he"></span><span class="mi-tag"></span>' +
        `<span class="mi-flag"></span><span class="mi-time">${TIME_HTML}</span>`,
      (li) => {
        li.className = 'mi';
        return {
          li,
          label: part(li, '.mi-label'),
          room: part(li, '.mi-room'),
          tag: part(li, '.mi-tag'),
          flag: part(li, '.mi-flag'),
          old: part(li, '.t-old'),
          main: part(li, '.t-main'),
          suf: part(li, '.t-suf'),
        };
      },
    );
    this.rows.forEach((r, i) => (r.li.style.order = String(2 * i + 1))); // even numbers: the divider
    this.ovDays = Array.from(this.ovCols.querySelectorAll<HTMLElement>('.sov-dayview')).map((box) => ({
      name: part(box, '.day-name'),
      date: part(box, '.day-date'),
      extra: part(box, '.day-extra'),
      notes: part(box, '.sov-notes'),
      cols: Array.from(box.querySelectorAll<HTMLElement>('.sov-list')).map((list) =>
        buildRows(
          list,
          OV_LINES,
          '<span class="ov-en"></span><span class="ov-he" dir="rtl" lang="he"></span><span class="ov-room" dir="rtl" lang="he"></span>' +
            `<span class="mi-flag"></span><span class="ov-t">${TIME_HTML}</span>`,
          (li) => ({
            li,
            en: part(li, '.ov-en'),
            he: part(li, '.ov-he'),
            room: part(li, '.ov-room'),
            flag: part(li, '.mi-flag'),
            old: part(li, '.t-old'),
            main: part(li, '.t-main'),
            suf: part(li, '.t-suf'),
          }),
        ),
      ),
    }));
    this.ovAnnRows = buildRows(this.ovAnnList, OV_ANNOUNCEMENTS, '<span class="ann-when" dir="ltr" lang="en"></span><span class="sov-ann-text"></span>', (li) => ({
      li,
      when: part(li, '.ann-when'),
      text: part(li, '.sov-ann-text'),
    }));
  }

  get overlayOpen(): boolean {
    return !this.overlay.hidden;
  }

  renderCard(state: ShulCardState, now: number, fmt: TimeFormat): void {
    if (state.kind === 'msg') {
      setAttr(this.card, 'data-state', 'msg');
      setText(this.ctx, '');
      setText(this.next, '');
      setHidden(this.alert, true);
      setHidden(this.stale, true);
      setText(this.msgTitle, state.title);
      setText(this.msgSub, state.sub);
      return;
    }
    const { file, view } = state;
    setAttr(this.card, 'data-state', 'ok');
    setText(this.ctx, file.tzid === getBoardTimeZone() ? view.context : `${view.context} · Israel time`);
    setText(this.next, nextMinyanText(view, now));
    setHidden(this.alert, !view.alert);
    setHidden(this.stale, view.staleFrom === '');
    setText(this.stale, view.staleFrom ? `Shul times from ${view.staleFrom}` : '');
    const rows = shulRows(view, fmt, file.tzid);
    this.rows.forEach((r, i) => {
      const row = rows[i];
      setHidden(r.li, !row);
      if (!row) return;
      setText(r.label, row.label);
      setText(r.room, row.room);
      setText(r.tag, row.tag);
      setText(r.flag, row.status === 'canceled' ? 'Canceled' : row.status === 'changed' ? 'Changed' : '');
      setText(r.old, row.old);
      setText(r.main, row.main);
      setText(r.suf, row.suffix);
      r.li.classList.toggle('is-next', row.isNext);
      r.li.classList.toggle('is-canceled', row.status === 'canceled');
      r.li.classList.toggle('is-changed', row.status === 'changed');
    });
    // The divider sits above tomorrow's first line (flex `order`: rows are odd, it is even).
    setHidden(this.divider, view.tomorrowAt < 0);
    if (view.tomorrowAt >= 0) {
      const order = String(2 * view.tomorrowAt);
      if (this.divider.style.order !== order) this.divider.style.order = order;
      setText(this.dividerDate, view.tomorrowText);
    }
  }

  /** English again each time the card is opened. */
  openOverlay(file: ShulFile, view: ShulOverlayView, announcements: readonly VisibleAnnouncement[], now: number, fmt: TimeFormat): void {
    this.annLang = 'en';
    setHidden(this.overlay, false);
    this.renderOverlay(file, view, announcements, now, fmt);
  }

  closeOverlay(): void {
    setHidden(this.overlay, true);
  }

  /** EN ↔ עב; the caller renders. */
  toggleLanguage(): void {
    this.annLang = this.annLang === 'en' ? 'he' : 'en';
  }

  /** Fill the open overlay (also each minute while it is open: countdown, next highlight). */
  renderOverlay(file: ShulFile, view: ShulOverlayView, announcements: readonly VisibleAnnouncement[], now: number, fmt: TimeFormat): void {
    const clock = (t: number): string => {
      const f = formatTimeIn(t, fmt, file.tzid);
      return f.suffix ? `${f.main} ${f.suffix}` : f.main;
    };
    const { next } = view;
    setText(
      this.ovNext,
      next ? `Next: ${itemLabel(next)} ${clock(next.time)}${view.nextIsTomorrow ? ' tomorrow' : ''} · in ${formatCountdownMinutes(next.time - now)}` : '',
    );
    view.days.forEach((day, d) => this.renderDay(this.ovDays[d], day, next, now, fmt, file.tzid, clock));
    setText(
      this.ovFoot,
      [`Updated ${formatStamp(file.lastModified, fmt, file.tzid)}`, 'from the shul’s lobby screen', 'Tap outside to close'].join(' · '),
    );
    setHidden(this.ovAnn, announcements.length === 0);
    setAttr(this.ovCols, 'data-ann', String(announcements.length > 0));
    // Nothing translated: nothing to switch.
    setHidden(this.ovLang, !announcements.some((a) => a.en));
    setAttr(this.ovLang, 'data-lang', this.annLang);
    this.ovAnnRows.forEach((r, i) => {
      const a = announcements[i];
      setHidden(r.li, !a);
      if (!a) return;
      const line = announcementLine(a, this.annLang, fmt);
      setText(r.when, a.when);
      setText(r.text, line.text);
      setAttr(r.li, 'data-kind', a.kind);
      setAttr(r.li, 'lang', line.lang);
      setAttr(r.li, 'dir', line.lang === 'en' ? 'ltr' : 'rtl');
    });
    this.fitAnnouncements();
  }

  private renderDay(refs: OvDay, day: ShulDayView, next: ShulItem | null, now: number, fmt: TimeFormat, tzid: string, clock: (t: number) => string): void {
    setText(refs.name, day.name);
    setText(refs.date, day.date);
    setText(refs.extra, Number.isFinite(day.candles) ? `Candles ${clock(day.candles)}` : Number.isFinite(day.tzeit) ? `Tzeit ${clock(day.tzeit)}` : '');
    setText(refs.notes, day.notes.join(' · '));
    day.cols.forEach((lines, c) => refs.cols[c].forEach((r, i) => this.renderLine(r, lines[i], next, now, fmt, tzid)));
  }

  /**
   * Long announcements: step the type down until the list fits. Runs only while the overlay is
   * open (at most three layout reads). Past the smallest size the list itself scrolls, so the
   * text of an announcement is never lost.
   */
  private fitAnnouncements(): void {
    const list = this.ovAnnList;
    for (let size = 0; size <= 3; size++) {
      setAttr(list, 'data-size', String(size));
      if (list.scrollHeight <= list.clientHeight + 1) return;
    }
  }

  private renderLine(r: OvRow, line: OvLine | undefined, next: ShulItem | null, now: number, fmt: TimeFormat, tzid: string): void {
    setHidden(r.li, !line);
    if (!line) return;
    setAttr(r.li, 'class', `ov-${line.kind}`);
    if (line.kind === 'head') {
      setText(r.en, line.en);
      setText(r.he, line.he);
      for (const el of [r.room, r.flag, r.old, r.main, r.suf]) setText(el, '');
      return;
    }
    const it = line.item;
    const t = formatTimeIn(it.time, fmt, tzid);
    setText(r.en, '');
    setText(r.he, lineName(it));
    setText(r.room, it.room);
    // A moved line needs the width for both times: the old one struck, the new one on red.
    setText(r.flag, it.status === 'canceled' ? 'בוטל' : '');
    setText(r.old, it.status === 'changed' ? formatTimeIn(it.printed, fmt, tzid).main : '');
    setText(r.main, t.main);
    // Under "Shacharit" / "Mincha" / "Maariv" the hour says it all; anything else gets its AM / PM.
    setText(r.suf, it.role === 'other' ? t.suffix : '');
    r.li.classList.toggle('is-next', next !== null && it.id === next.id && it.time === next.time);
    r.li.classList.toggle('is-past', it.time <= now);
    r.li.classList.toggle('is-canceled', it.status === 'canceled');
    r.li.classList.toggle('is-changed', it.status === 'changed');
  }
}
