// @ts-check
/*
 * Has anything we read on the shul's screen changed? The server uploads a fresh screenshot every
 * two hours, and the running clock alone makes every file different. The picture is otherwise
 * pixel-exact from upload to upload (checked on 22 / 23 Dec 2026), so hashing the decoded pixels
 * without the parts that move by themselves tells a real change from a new screenshot.
 *
 * Everything outside IGNORED counts, also places we do not read: something new anywhere makes the
 * picture "changed".
 *
 * One line of the weekday list is red instead of blue, the next minyan, and by day that moves with
 * every upload. JPEG smears colour, so the same line in the other colour is not pixel-exact. The two
 * lists are therefore also kept as a colour-blind map: ink, paper, or in between, for every pixel.
 * It is made from the green channel, where blue, red and black ink are all dark. Two maps show the
 * same text when no pixel is ink in one and paper in the other. Measured on real pictures: the same
 * line in blue and in red differs in 0 such pixels, one digit that became another in at least 7.
 */
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import jpeg from 'jpeg-js';

const WIDTH = 1920;
const HEIGHT = 1080;

/**
 * [left, top, right, bottom], with some room around the moving part and always on multiples of 16: the
 * picture keeps its colour in blocks of 16 px, so what moves inside a block changes all of it. (27 Dec
 * 2026: "זמני היום" began at 776, and a line that scrolled past its top edge leaked out by 8 px.)
 */
export const IGNORED = {
  clock: [608, 32, 816, 112],
  date: [1088, 32, 1232, 112], // a new date is handled by the picture's own day
  members: [592, 704, 944, 944], // "חברי ביה״כ", a scrolling list of names
  avot: [976, 736, 1328, 944], // "אבות ובנים": donations and dedications; the reader is told to skip it too
  zmanim: [1488, 768, 1872, 944], // "זמני היום": the board computes its own
};
/** The "הודעות" panel. */
const ANNOUNCEMENTS = [592, 176, 1328, 624];

/** The weekday and the Shabbat list, on 16 px blocks: the colour of a line reaches no further. */
const LISTS = [
  [1504, 160, 1856, 688],
  [48, 128, 416, 896],
];
/** Green value: darker = ink, lighter = paper, in between (the edge of a letter) = either. */
const INK = 80;
const PAPER = 150;

/** @typedef {{ width: number, height: number, data: Uint8Array }} Pixels RGB, 3 bytes per pixel */

/** @param {Pixels} p @param {number[]} box @param {(from: number, to: number) => void} each */
function rows({ width }, [x0, y0, x1, y1], each) {
  for (let y = y0; y < y1; y++) each((y * width + x0) * 3, (y * width + x1) * 3);
}

/** Two bits per pixel of LISTS: 1 ink, 2 paper, 0 either. Packed, about 28 KB of text. @param {Pixels} p */
function listMap(p) {
  const codes = [];
  for (const box of LISTS) {
    rows(p, box, (a, b) => {
      for (let i = a + 1; i < b; i += 3) codes.push(p.data[i] < INK ? 1 : p.data[i] > PAPER ? 2 : 0);
    });
  }
  const map = new Uint8Array(Math.ceil(codes.length / 4));
  codes.forEach((c, i) => (map[i >> 2] |= c << ((i & 3) * 2)));
  return deflateRawSync(map, { level: 9 }).toString('base64');
}

/**
 * The same text in the two lists, whatever its colour?
 * @param {{ lists?: string } | null | undefined} a @param {{ lists?: string }} b
 */
export function sameLists(a, b) {
  if (!a?.lists || !b.lists) return false;
  if (a.lists === b.lists) return true;
  try {
    const x = inflateRawSync(Buffer.from(a.lists, 'base64'));
    const y = inflateRawSync(Buffer.from(b.lists, 'base64'));
    // 1 against 2 is the only pair of codes whose bits both differ.
    return x.length === y.length && x.every((v, i) => ((v ^ y[i]) & ((v ^ y[i]) >> 1) & 0x55) === 0);
  } catch {
    return false; // a damaged map: read the picture again
  }
}

/**
 * The same screen, except that lines of the lists changed colour?
 * @param {{ rest?: string, lists?: string } | null | undefined} a @param {{ rest?: string, lists?: string }} b
 */
export const onlyColourMoved = (a, b) => Boolean(a?.rest) && a?.rest === b.rest && sameLists(a, b);

/**
 * `screen`: everything that matters; `panel`: the announcements panel alone; `rest`: everything
 * that matters except the lists; `lists`: the lists without their colours (onlyColourMoved()).
 * @param {Pixels} p
 */
export function fingerprintPixels(p) {
  if (p.width !== WIDTH || p.height !== HEIGHT) {
    // Another layout: no idea what moves, so the whole picture counts.
    const all = createHash('sha256').update(p.data).digest('hex');
    return { screen: all, panel: all, rest: '', lists: '' };
  }
  const panel = createHash('sha256');
  rows(p, ANNOUNCEMENTS, (a, b) => panel.update(p.data.subarray(a, b)));
  const data = Uint8Array.from(p.data);
  for (const box of Object.values(IGNORED)) rows(p, box, (a, b) => data.fill(0, a, b));
  const screen = createHash('sha256').update(data).digest('hex');
  for (const box of LISTS) rows(p, box, (a, b) => data.fill(0, a, b));
  return { screen, panel: panel.digest('hex'), rest: createHash('sha256').update(data).digest('hex'), lists: listMap(p) };
}

/** @param {Uint8Array} file @returns {Pixels} */
export function decodeJpeg(file) {
  return jpeg.decode(file, { useTArray: true, formatAsRGBA: false, tolerantDecoding: false, maxResolutionInMP: 10 });
}

/** Empty fingerprints (= "changed") for a file this small decoder cannot read. @param {Uint8Array} file */
export function fingerprint(file) {
  try {
    return fingerprintPixels(decodeJpeg(file));
  } catch {
    return { screen: '', panel: '', rest: '', lists: '' };
  }
}
