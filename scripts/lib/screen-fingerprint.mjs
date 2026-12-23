// @ts-check
/*
 * Has anything we read on the shul's screen changed? The server uploads a fresh screenshot every
 * two hours, and the running clock alone makes every file different. The picture is otherwise
 * pixel-exact from upload to upload (checked on 22 / 23 Dec 2026), so hashing the decoded pixels
 * without the parts that move by themselves tells a real change from a new screenshot.
 *
 * Everything outside IGNORED counts, also places we do not read: something new anywhere makes the
 * picture "changed". One moving thing is deliberately not ignored: the next minyan is printed in red
 * in the weekday list, so by day most uploads still count as changed. That costs a reading, never a
 * missed change.
 */
import { createHash } from 'node:crypto';
import jpeg from 'jpeg-js';

const WIDTH = 1920;
const HEIGHT = 1080;

/** [left, top, right, bottom], on 8 px JPEG blocks with some room around the moving part. */
const IGNORED = {
  clock: [616, 40, 816, 104],
  date: [1096, 40, 1224, 112], // a new date is handled by the picture's own day
  members: [592, 704, 944, 944], // "חברי ביה״כ", a scrolling list of names
  zmanim: [1496, 776, 1872, 944], // "זמני היום": the board computes its own
};
/** The "הודעות" panel. */
const ANNOUNCEMENTS = [592, 176, 1328, 624];

/** @typedef {{ width: number, height: number, data: Uint8Array }} Pixels RGB, 3 bytes per pixel */

/** @param {Pixels} p @param {number[]} box @param {(from: number, to: number) => void} each */
function rows({ width }, [x0, y0, x1, y1], each) {
  for (let y = y0; y < y1; y++) each((y * width + x0) * 3, (y * width + x1) * 3);
}

/**
 * `screen`: everything that matters; `panel`: the announcements panel alone.
 * @param {Pixels} p
 */
export function fingerprintPixels(p) {
  if (p.width !== WIDTH || p.height !== HEIGHT) {
    // Another layout: no idea what moves, so the whole picture counts.
    const all = createHash('sha256').update(p.data).digest('hex');
    return { screen: all, panel: all };
  }
  const panel = createHash('sha256');
  rows(p, ANNOUNCEMENTS, (a, b) => panel.update(p.data.subarray(a, b)));
  const data = Uint8Array.from(p.data);
  for (const box of Object.values(IGNORED)) rows(p, box, (a, b) => data.fill(0, a, b));
  return { screen: createHash('sha256').update(data).digest('hex'), panel: panel.digest('hex') };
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
    return { screen: '', panel: '' };
  }
}
