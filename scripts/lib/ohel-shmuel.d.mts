export const SCHEMA_VERSION: number;
export const SOURCE_URL: string;
export const DEFAULT_MODEL: string;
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
  clockOnScreen?: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- untrusted JSON, checked by validateFile() */
export function isTime(t: unknown): boolean;
export function headersUnchanged(
  source: Partial<PictureSource> | null | undefined,
  headers: { etag?: string | null; lastModified?: string | null },
): boolean;
export function hashUnchanged(source: Partial<PictureSource> | null | undefined, sha256: string): boolean;
export function buildPrompt(pictureDay: string): string;
export function buildGeminiRequest(imageBase64: string, pictureDay: string, ultra?: boolean): any;
export function parseGeminiResponse(res: unknown): any;
export function cleanText(v: unknown): string;
export function cleanTime(v: unknown): string;
export function entryId(list: 'weekday' | 'shabbat', role: string, time: string): string;
export function buildFile(raw: unknown, meta: { source: PictureSource; now: Date; extractedBy: string }): any;
export function validateFile(file: unknown, prev?: unknown): string[];
export function sameContent(a: unknown, b: unknown): boolean;
export function sameFile(a: unknown, b: unknown): boolean;
export function formatFile(file: unknown): string;
export function israelDay(when: string | number | Date): string;
