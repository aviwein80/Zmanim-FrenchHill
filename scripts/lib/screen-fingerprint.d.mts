export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array;
}
export interface Fingerprint {
  /** Everything on the screen that does not move by itself */
  screen: string;
  /** The announcements panel alone */
  panel: string;
}
export function fingerprintPixels(p: Pixels): Fingerprint;
export function decodeJpeg(file: Uint8Array): Pixels;
export function fingerprint(file: Uint8Array): Fingerprint;
