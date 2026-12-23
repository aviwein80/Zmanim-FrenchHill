import { byId, part, setAttr, setHidden, setText } from './dom';
import {
  announcementText,
  formatStamp,
  nextMinyanText,
  shulRows,
  type OvLine,
  type ShulCardView,
  type ShulFile,
  type ShulItem,
  type ShulOverlayView,
  type VisibleAnnouncement,
} from './shul';
import { formatCountdownMinutes, formatTimeIn, getBoardTimeZone, type TimeFormat } from './time';

/** Most minyanim the card ever shows. */
export const CARD_ROWS = 5;
/** Lines per column of the expanded card (the updater's limits keep every real day within it). */
export const OV_LINES = 20;
/** Announcement slots of the expanded card (the updater accepts at most this many). */
const OV_ANNOUNCEMENTS = 20;
/** More lines than this in a column: tighter type. */
const DENSE_LINES = 14;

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
  day: HTMLElement;
  flag: HTMLElement;
  cd: HTMLElement;
  old: HTMLElement;
  main: HTMLElement;
  suf: HTMLElement;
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

  private readonly ovDay = byId('sov-day');
  private readonly ovFoot = byId('sov-foot');
  private readonly ovCols = byId('sov-cols');
  private readonly ovAnn = byId('sov-ann');
  private readonly ovAnnList = byId('sov-ann-list');
  private readonly ovLists: HTMLElement[];
  private readonly ovRows: OvRow[][];
  private readonly ovAnnRows: { li: HTMLElement; when: HTMLElement; text: HTMLElement }[];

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
    this.ovLists = Array.from(this.ovCols.querySelectorAll<HTMLElement>('.sov-list'));
    this.ovRows = this.ovLists.map((list) =>
      buildRows(
        list,
        OV_LINES,
        '<span class="ov-he" dir="rtl" lang="he"></span><span class="ov-room" dir="rtl" lang="he"></span><span class="ov-days"></span>' +
          `<span class="mi-flag"></span><span class="ov-cd"></span><span class="ov-t">${TIME_HTML}</span>`,
        (li) => ({
          li,
          he: part(li, '.ov-he'),
          room: part(li, '.ov-room'),
          day: part(li, '.ov-days'),
          flag: part(li, '.mi-flag'),
          cd: part(li, '.ov-cd'),
          old: part(li, '.t-old'),
          main: part(li, '.t-main'),
          suf: part(li, '.t-suf'),
        }),
      ),
    );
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
  }

  openOverlay(file: ShulFile, view: ShulOverlayView, announcements: readonly VisibleAnnouncement[], now: number, fmt: TimeFormat): void {
    setHidden(this.overlay, false);
    this.renderOverlay(file, view, announcements, now, fmt);
  }

  closeOverlay(): void {
    setHidden(this.overlay, true);
  }

  /** Fill the open overlay (also each minute while it is open: countdown, next highlight). */
  renderOverlay(file: ShulFile, view: ShulOverlayView, announcements: readonly VisibleAnnouncement[], now: number, fmt: TimeFormat): void {
    const clock = (t: number): string => {
      const f = formatTimeIn(t, fmt, file.tzid);
      return f.suffix ? `${f.main} ${f.suffix}` : f.main;
    };
    const extra = [
      Number.isFinite(view.candles) ? `Candles ${clock(view.candles)}` : '',
      Number.isFinite(view.tzeit) ? `Tzeit ${clock(view.tzeit)}` : '',
    ];
    setText(this.ovDay, [view.title, ...extra].filter(Boolean).join(' · '));
    view.cols.forEach((lines, c) => {
      setAttr(this.ovLists[c], 'data-dense', String(lines.length > DENSE_LINES));
      this.ovRows[c].forEach((r, i) => this.renderLine(r, lines[i], view.next, now, fmt, file.tzid));
    });
    setText(
      this.ovFoot,
      [`Updated ${formatStamp(file.lastModified, fmt, file.tzid)}`, 'from the shul’s lobby screen', 'Tap outside to close'].join(' · '),
    );
    setHidden(this.ovAnn, announcements.length === 0);
    setAttr(this.ovCols, 'data-ann', String(announcements.length > 0));
    this.ovAnnRows.forEach((r, i) => {
      const a = announcements[i];
      setHidden(r.li, !a);
      if (!a) return;
      setText(r.when, a.when);
      setText(r.text, announcementText(a));
      setAttr(r.li, 'data-kind', a.kind);
    });
    this.fitAnnouncements();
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
    if (line.kind !== 'item') {
      setText(r.he, line.he);
      setText(r.room, '');
      setText(r.day, line.kind === 'head' ? line.en : '');
      for (const el of [r.flag, r.cd, r.old, r.main, r.suf]) setText(el, '');
      return;
    }
    const it = line.item;
    const isNext = next !== null && it.id === next.id && it.time === next.time;
    const t = formatTimeIn(it.time, fmt, tzid);
    setText(r.he, [it.he, it.note].filter(Boolean).join(' · '));
    setText(r.room, it.room);
    // A canceled / moved line needs the width for its tag (Hebrew here, like the line itself).
    setText(r.day, it.status !== 'ok' ? '' : it.days === 'sun-thu' ? 'Sun–Thu' : it.days === 'fri' ? 'Fri' : '');
    setText(r.flag, it.status === 'canceled' ? 'בוטל' : it.status === 'changed' ? 'שונה' : '');
    setText(r.cd, isNext && it.status === 'ok' ? formatCountdownMinutes(it.time - now) : '');
    setText(r.old, it.status === 'changed' ? formatTimeIn(it.printed, fmt, tzid).main : '');
    setText(r.main, t.main);
    setText(r.suf, t.suffix);
    r.li.classList.toggle('is-next', isNext);
    r.li.classList.toggle('is-past', it.time <= now);
    r.li.classList.toggle('is-canceled', it.status === 'canceled');
    r.li.classList.toggle('is-changed', it.status === 'changed');
  }
}
