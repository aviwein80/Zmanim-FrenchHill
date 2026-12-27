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
  /** Like `screen`, without the two lists; '' when the picture has another size */
  rest: string;
  /** The two lists without their colours, packed; compare with onlyColourMoved() */
  lists: string;
}
/** The same screen, except that lines of the lists changed colour (the red "next minyan")? */
export function onlyColourMoved(a: Partial<Fingerprint> | null | undefined, b: Partial<Fingerprint>): boolean;
export function fingerprintPixels(p: Pixels): Fingerprint;
export function decodeJpeg(file: Uint8Array): Pixels;
export function fingerprint(file: Uint8Array): Fingerprint;
