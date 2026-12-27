export const SCHEMA_VERSION: number;
export const SOURCE_URL: string;
export const DEFAULT_MODEL: string;
export const FALLBACK_MODELS: readonly string[];
export const TZ: string;
export const ROLES: readonly string[];
export const DAYS: readonly string[];
export const KINDS: readonly string[];
export const STATUSES: readonly string[];
export const EXTRACTION_SCHEMA: Record<string, unknown>;

export interface PictureSource {
  etag: string;
  lastModified: string;
  sha256: string;
  /** Fingerprint of everything that does not move by itself (screen-fingerprint.mjs) */
  screen?: string;
  /** Fingerprint of the announcements panel, and the Israel date it was first seen */
  panel?: string;
  panelSince?: string;
  /** The model whose reading of the panel is published, when it is not `extractedBy` */
  panelBy?: string;
  /** The same for the two lists */
  listsBy?: string;
  clockOnScreen?: string;
}

export interface Days {
  pictureDate: string;
  panelSince: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- untrusted JSON, checked by validateFile() */
export function isTime(t: unknown): boolean;
export function isDate(v: unknown): boolean;
export function israelDate(when: string | number | Date): string;
export function addDays(date: string, days: number): string;
export function headersUnchanged(
  source: Partial<PictureSource> | null | undefined,
  headers: { etag?: string | null; lastModified?: string | null },
): boolean;
export function hashUnchanged(source: Partial<PictureSource> | null | undefined, sha256: string): boolean;
export const ALERT_AFTER_MS: number;
export function hiccup(
  now: number,
  state: { lastOk?: string; alertedAt?: string } | null | undefined,
  publishedAt: string | undefined,
): { quiet: boolean; hours: number; alerted: boolean };
export function buildPrompt(days: Days): string;
export function buildGeminiRequest(imageBase64: string, days: Days, ultra?: boolean): any;
export function parseGeminiResponse(res: unknown): any;
export function cleanText(v: unknown): string;
export function cleanTime(v: unknown): string;
export function sameTimes(he: string, en: string, time?: string): boolean;
export function cleanEnglish(v: unknown, he: string, max: number, time?: string): string;
export function keepAnnouncements(file: any, prev: any, again?: boolean): any;
export function keepLists(file: any, prev: any, same: boolean, again?: boolean): any;
export function keepTranslations(file: any, prev: any): any;
export function entryId(list: 'weekday' | 'shabbat', role: string, time: string): string;
export function buildFile(raw: unknown, meta: { source: PictureSource; now: Date; extractedBy: string }): any;
export function validateFile(file: unknown, prev?: unknown): string[];
export function sameContent(a: unknown, b: unknown): boolean;
export function sameDay(a: unknown, b: unknown): boolean;
export function screenUnchanged(source: unknown, seen: { lastModified: string; screen: string }): boolean;
export function nothingNew(prev: unknown, file: unknown): boolean;
export function formatFile(file: unknown): string;
