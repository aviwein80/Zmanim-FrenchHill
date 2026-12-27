// @ts-check
/*
 * Ohel Shmuel (French Hill, Jerusalem): pure helpers behind scripts/update-ohel-shmuel.mjs.
 *
 * The shul publishes its times only as a picture of its lobby screen. Gemini Vision transcribes
 * it into a small "extraction" (EXTRACTION_SCHEMA, no ids); buildFile() turns that into the board's
 * JSON (normalised text, stable ids, override targets resolved to ids) and validateFile() decides
 * whether it may replace the published file. No network, no file system: everything here is
 * unit-tested (tests/ohel-shmuel-updater.test.ts).
 *
 * Every announcement keeps the shul's Hebrew (`he`) and gets an English translation (`en`). A
 * translation that does not name the same times as the Hebrew is dropped, never published.
 */

export const SCHEMA_VERSION = 1;
export const SOURCE_URL = 'https://smart-bell.net/BZS_2020/1732/GeneralData/Remote_Screens/0.jpg';
export const DEFAULT_MODEL = 'gemini-3.8-flash';
/**
 * Asked in this order when DEFAULT_MODEL is overloaded. Google's overload wanders from model to model,
 * so there are two. Compared on two pictures with known content on 27 Dec 2026: both had every time
 * right (10-40 s). Not gemini-3.5-flash-lite: it left out a line, which no check here notices.
 */
export const FALLBACK_MODELS = ['gemini-3.6-flash', 'gemini-3-flash-preview'];
export const TZ = 'Asia/Jerusalem';

export const SHUL = {
  id: 'ohel-shmuel',
  name: 'Ohel Shmuel',
  hebrewName: 'אהל שמואל',
  city: 'French Hill, Jerusalem',
  sourceUrl: SOURCE_URL,
  location: { lat: 31.805, lon: 35.24, tzid: TZ, il: true },
};

export const ROLES = ['shacharit', 'mincha', 'minchaGedola', 'maariv', 'erevMincha', 'other'];
export const DAYS = ['daily', 'sun-thu', 'fri'];
export const KINDS = ['alert', 'shiur', 'notice', 'mazalTov'];
export const STATUSES = ['canceled', 'changed'];

/** At least / at most: a misread picture must never replace a good list. */
const MIN_WEEKDAY_SHACHARIT = 8;
const MIN_WEEKDAY_MAARIV = 5;
const MIN_SHABBAT_SHACHARIT = 3;
/** Row slots of the expanded card (src/shul-ui.ts OV_LINES, minus section headings). */
const MAX_SHACHARIT = 16;
const MAX_OTHER_ROLES = 15;
const MAX_ANNOUNCEMENTS = 20;
/** A list may not shrink below two thirds of the published one in a single update. */
const COLLAPSE_RATIO = 2 / 3;
/** "Roughly in order": a time may sit at most this many minutes before the one above it. */
const ORDER_SLACK_MIN = 10;

/** Plausible clock range per role (minutes of the day): catches a dropped or added digit. */
const RANGES = {
  shacharit: ['04:00', '12:00'],
  minchaGedola: ['11:30', '15:30'],
  mincha: ['12:00', '20:45'],
  erevMincha: ['12:00', '20:45'],
  maariv: ['16:00', '23:59'],
  other: ['00:00', '23:59'],
};

/** A notice may name a day this far back / ahead of the picture; anything else is a misreading. */
const DATE_WINDOW_DAYS = [-31, 400];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const HEBREW = /[\u05D0-\u05EA]/;

/** Longest English text of an announcement / a place / an override's note. */
const MAX_EN = 300;
const MAX_ROOM_EN = 30;
const MAX_NOTE_EN = 200;

/** @param {unknown} t */
export const isTime = (t) => typeof t === 'string' && HHMM.test(t);
/** @param {string} t */
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

// ---------------------------------------------------------------------------- dates (Israel, "YYYY-MM-DD")

const DAY_MS = 86_400_000;

/** The Israel calendar date of an instant. @param {string | number | Date} when */
export const israelDate = (when) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(when));

/** @param {string} date @param {number} days */
export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** @param {unknown} v */
export const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && addDays(v, 0) === v;

const weekdayName = (/** @type {string} */ date, /** @type {string} */ locale) =>
  new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' }).format(new Date(`${date}T00:00:00Z`));

// ---------------------------------------------------------------------------- change detection

/** @param {string | null | undefined} v */
const cleanTag = (v) => (v ?? '').trim().replace(/^W\//, '');

/**
 * True when the server's headers say the picture is the one we already read. Missing headers
 * (nothing to compare) count as changed, so the picture's hash decides.
 * @param {{ etag?: string, lastModified?: string } | null | undefined} source
 * @param {{ etag?: string | null, lastModified?: string | null }} headers
 */
export function headersUnchanged(source, headers) {
  if (!source) return false;
  const a = cleanTag(source.etag);
  const b = cleanTag(headers.etag);
  const la = Date.parse(source.lastModified ?? '');
  const lb = Date.parse(headers.lastModified ?? '');
  const bothTags = a !== '' && b !== '';
  const bothDates = Number.isFinite(la) && Number.isFinite(lb);
  if (!bothTags && !bothDates) return false;
  return (!bothTags || a === b) && (!bothDates || la === lb);
}

/** Same bytes as the picture we already read (headers can change without a new picture).
 * @param {{ sha256?: string } | null | undefined} source
 * @param {string} sha256 */
export function hashUnchanged(source, sha256) {
  return Boolean(source && source.sha256) && source?.sha256 === sha256;
}

// ---------------------------------------------------------------------------- hiccup or outage?

const HOUR_MS = 3_600_000;
/** Without a successful check for this long, a server that does not answer is worth an email: one, and one more for every further day. */
export const ALERT_AFTER_MS = 24 * HOUR_MS;

/**
 * The shul's server or Gemini did not answer: pass over it quietly, or fail so that GitHub emails?
 * @param {number} now
 * @param {{ lastOk?: string, alertedAt?: string } | null | undefined} state what earlier runs handed on
 * @param {string | undefined} publishedAt `updatedAt` of the published file: a success as well
 * @returns {{ quiet: boolean, hours: number, alerted: boolean }} hours since the last successful
 *   check; whether this outage was reported before
 */
export function hiccup(now, state, publishedAt) {
  const time = (/** @type {string | undefined} */ v) => Date.parse(v ?? '') || 0;
  const lastOk = Math.max(time(state?.lastOk), time(publishedAt));
  const alerted = time(state?.alertedAt) > lastOk;
  const due = Math.max(lastOk, time(state?.alertedAt)) + ALERT_AFTER_MS;
  return { quiet: now < due, hours: (now - lastOk) / HOUR_MS, alerted };
}

// ---------------------------------------------------------------------------- Gemini request

const S = (/** @type {string} */ description, extra = {}) => ({ type: 'STRING', description, ...extra });
const entryProps = {
  role: S('Which prayer', { enum: ROLES, format: 'enum' }),
  time: S('HH:MM, 24-hour, two-digit hour'),
  he: S('The Hebrew name printed on the line, without the time, the brackets and the day rule'),
  room: S('The place in brackets exactly as printed, without the brackets; empty if none'),
  note: S('A nusach / label that is not a place (אשכנז, חב״ד, חסידי); empty if none'),
};

/** What Gemini must return (its OpenAPI-style schema). Ids and metadata are added by buildFile(). */
export const EXTRACTION_SCHEMA = {
  type: 'OBJECT',
  required: ['clockOnScreen', 'weekday', 'shabbat', 'announcements', 'overrides'],
  propertyOrdering: ['clockOnScreen', 'weekday', 'shabbat', 'announcements', 'overrides'],
  properties: {
    clockOnScreen: S('The clock at the top of the screen, HH:MM:SS'),
    weekday: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['role', 'time', 'he', 'days'],
        properties: { ...entryProps, days: S('Day rule of the line', { enum: DAYS, format: 'enum' }) },
      },
    },
    shabbat: {
      type: 'OBJECT',
      required: ['parsha', 'header', 'candleLighting', 'tzeit', 'entries', 'notes'],
      properties: {
        parsha: S('The parsha name only, in Hebrew'),
        header: S('The whole header line of the Shabbat column'),
        candleLighting: S('HH:MM'),
        tzeit: S('צאת השבת, HH:MM'),
        entries: { type: 'ARRAY', items: { type: 'OBJECT', required: ['role', 'time', 'he'], properties: entryProps } },
        notes: { type: 'ARRAY', items: S('A line of the Shabbat column that is not a prayer time') },
      },
    },
    announcements: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['kind', 'he', 'en'],
        propertyOrdering: ['kind', 'he', 'en', 'time', 'room', 'roomEn', 'effectiveDate'],
        properties: {
          kind: S('Kind of announcement', { enum: KINDS, format: 'enum' }),
          he: S('The full Hebrew text, understandable on its own, without the time and the bracketed place given separately'),
          en: S('Natural, concise English translation of he, by the rules under "English"'),
          time: S('HH:MM of a shiur / event; empty if none'),
          room: S('The bracketed place of a shiur / event, without the brackets; empty if none'),
          roomEn: S('room in English, without "in"; empty if none'),
          effectiveDate: S('YYYY-MM-DD, the (last) day this is about. Always for an alert; for other kinds only if the text names one particular day, else empty'),
        },
      },
    },
    overrides: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['list', 'role', 'time', 'status', 'effectiveDate', 'note', 'en'],
        propertyOrdering: ['list', 'role', 'time', 'status', 'newTime', 'effectiveDate', 'note', 'en'],
        properties: {
          list: S('The list that holds the affected line', { enum: ['weekday', 'shabbat'], format: 'enum' }),
          role: S('role of the affected line', { enum: ROLES, format: 'enum' }),
          time: S('time of the affected line as it stands in that list, HH:MM'),
          status: S('canceled or changed', { enum: STATUSES, format: 'enum' }),
          newTime: S('Only for "changed": the new time, HH:MM; else empty'),
          effectiveDate: S('YYYY-MM-DD, the day on which this line is canceled or moved'),
          note: S('The announcement words behind this change, in Hebrew, short'),
          en: S('note in English, by the rules under "English"'),
        },
      },
    },
  },
};

/**
 * @typedef {{ pictureDate: string, panelSince: string }} Days
 *   pictureDate: Israel date of the picture ("today" on the screen);
 *   panelSince: the date the announcements panel first looked exactly as it does now. A notice
 *   written on Tuesday evening still says "מחר" in the picture of Wednesday 00:33, and still means
 *   Wednesday: day words count from the day they were written.
 */

/** @param {Days} days */
export function buildPrompt({ pictureDate, panelSince }) {
  const calendar = Array.from({ length: 9 }, (_, i) => addDays(panelSince, i))
    .map((d) => `${d} = ${weekdayName(d, 'en-US')} (${weekdayName(d, 'he-IL')})`)
    .join('\n   ');
  return `You are transcribing the lobby screen of the synagogue "אהל שמואל" in French Hill, Jerusalem.
The picture was published on ${weekdayName(pictureDate, 'en-US')} ${pictureDate} (Israel). People rely on these times, so copy exactly what is printed. Never guess, never fill a gap, never correct a time. Return only JSON.

The screen has three parts to read:

1. RIGHT column, "זמני תפילות חול" (weekday list). One entry per line, top to bottom.
   - role: lines under שחרית = "shacharit"; "מנחה גדולה" = "minchaGedola"; other מנחה lines = "mincha"; lines under ערבית = "maariv".
   - he: the name of the line, e.g. "מניין ראשון ״נץ הנראה״". room: the bracketed place, e.g. "בסוכה".
   - days: "sun-thu" when the line says בימים א-ה, "fri" when it says בימי ו', otherwise "daily".

2. LEFT column, "זמני תפילות שבת" (Shabbat list).
   - header: the full header line. parsha: only the parsha name. candleLighting: כניסת השבת. tzeit: צאת השבת.
   - entries, top to bottom: the "תפילת מנחה" printed under candle lighting = "erevMincha"; שחרית lines = "shacharit"; "מנחה גדולה" = "minchaGedola"; other מנחה lines = "mincha"; ערבית lines = "maariv"; any other timed activity (e.g. אבות ובנים) = "other". "מנחה וס. שלישית" is short for סעודה שלישית: with ס.
   - Labels such as אשכנז, חב״ד, חסידי go in note, places such as בסוכה, במקלט, בהיכל go in room. If a line has both, fill both. he is only the Hebrew name without them; the English next to it ("Mincha #2") is not read, nor its number.
   - notes: the remaining lines (e.g. the סוף זמן ק״ש line, "שעה לאחר צאת השבת"), without emoji and exclamation marks. Two hearts after "נא שימו" stand for the word "לב", in that place: "נא שימו לב סוף זמן ק״ש גר״א: …".

3. MIDDLE panel, "הודעות" (announcements). Read every line; this part matters most.
   - One announcement per item, in the printed order. Each he must make sense on its own: if a line continues the one above (e.g. "ובימי ראשון"), repeat the name and subject; under a heading such as "מזל טוב וברכות" start each item with "מזל טוב". Otherwise he is word for word what is printed, with the honorifics after a name (הי״ו, ני״ו, תחי׳); the rules for the English below never change he.
   - kind: "alert" for anything that cancels, moves or changes a prayer time, or announces Rosh Chodesh, a fast day or a chag; "shiur" for classes; "mazalTov" for congratulations; "notice" for the rest.
   - effectiveDate (YYYY-MM-DD): the day the announcement is about; if it covers several days, the last one. Always give it for an alert. For the other kinds give it only when the text names one particular day (a date, היום, מחר, a coming event). Leave it empty for regular shiurim (also "בימי ראשון" and everything under the heading "לשעורי - היום"), for mazal tov and for general notices.
   - Empty panel = empty array.

Which day: these announcements were written on ${panelSince}. "היום", "הערב", "הלילה" mean ${panelSince}; "מחר" means ${addDays(panelSince, 1)}. A named weekday is the next one from that day on. If a cancellation or change names no day at all, it is for ${pictureDate}.
   ${calendar}

overrides: for every announcement that cancels or moves a minyan, add one item per affected line of the weekday or Shabbat list (list + role + time exactly as you transcribed it there), with status "canceled" or "changed" (then newTime) and its effectiveDate by the rules above. Several days: one item per day, at most the next 7 days. A line of the Shabbat list: the date of that Shabbat (its Friday for "erevMincha"). If nothing is canceled or moved, return an empty array.

English: the board shows the announcements in English to people who may not read Hebrew, so en must say exactly what he says: nothing added, nothing left out, no time or name changed.
   - Natural and concise, as an English-speaking shul would write it, on one line, if possible under 80 characters. No Hebrew letters.
   - Keep the usual shul words: Shacharit, Mincha, Mincha Gedola, Maariv, Shabbat, Motzei Shabbat, Rosh Chodesh, Yom Tov, minyan, Mazal Tov, Kiddush, Shiur, Daf Yomi, Masechet (then the tractate, e.g. Masechet Pesachim), Beit Midrash, Heichal, Sukkah, Gabbai. הרב before a name = "Rav". המרא דאתרא הרב, מורינו הרב = "the Rav" when no name follows, else "Rav" and the name.
   - Names in their usual English spelling, the same person always the same way. ר׳ = "R'". Leave the honorifics after a name (הי״ו, ני״ו, תחי׳, שליט״א) out of en only.
   - Times inside the text as "6:45 AM", "4:40 PM". The time and place given in their own fields are not repeated in en, just as in he.
   - The board prints the date of effectiveDate next to the text. So with an effectiveDate leave out "today", "tomorrow" and that day's name. Never write "today" or "tomorrow" in en: the text is still up after midnight. If several days are meant, name them (e.g. "Wednesday and Thursday").
   - roomEn: בהיכל = "Heichal", בסוכה = "Sukkah", במקלט = "Miklat", במבואה = "Lobby", בקומה ב׳ = "2nd floor", בבית המדרש = "Beit Midrash".
   Examples: "מחר אין מניין שחרית בשעה 06:45" = "No 6:45 AM Shacharit"; "מזל טוב למשפחת ר׳ משה כהן, להולדת הבת הי״ו" = "Mazal Tov to R' Moshe Cohen and family on the birth of their daughter".

clockOnScreen: the clock at the top of the screen.

Ignore completely: the "זמני היום" box, the "אבות ובנים" and "חברי ביה״כ" boxes at the bottom, phone numbers, QR codes, donations and advertising.
Use ״ and ׳ for Hebrew abbreviations. All times are HH:MM, 24-hour.`;
}

/**
 * generateContent request body.
 * @param {string} imageBase64
 * @param {Days} days
 * @param {boolean} [ultra] ask for the finest image tokenisation (small print)
 */
export function buildGeminiRequest(imageBase64, days, ultra = true) {
  return {
    contents: [
      {
        role: 'user',
        parts: [
          { text: buildPrompt(days) },
          {
            inlineData: { mimeType: 'image/jpeg', data: imageBase64 },
            ...(ultra ? { mediaResolution: { level: 'MEDIA_RESOLUTION_ULTRA_HIGH' } } : {}),
          },
        ],
      },
    ],
    generationConfig: { responseMimeType: 'application/json', responseSchema: EXTRACTION_SCHEMA },
  };
}

/** The extraction inside a generateContent response; throws a plain-words Error when there is none.
 * @param {any} res */
export function parseGeminiResponse(res) {
  const blocked = res?.promptFeedback?.blockReason;
  if (blocked) throw new Error(`Gemini refused the picture (${blocked})`);
  const cand = res?.candidates?.[0];
  if (!cand) throw new Error('Gemini returned no answer');
  if (cand.finishReason && cand.finishReason !== 'STOP') throw new Error(`Gemini stopped early (${cand.finishReason})`);
  const text = (cand.content?.parts ?? [])
    .filter((/** @type {any} */ p) => typeof p?.text === 'string' && !p.thought)
    .map((/** @type {any} */ p) => p.text)
    .join('')
    .trim();
  if (!text) throw new Error('Gemini returned an empty answer');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Gemini did not return valid JSON');
  }
}

// ---------------------------------------------------------------------------- extraction → file

const EMOJI = /[\u2600-\u27BF\uFE0F\u200D]|[\u{1F000}-\u{1FAFF}]/gu;
const PHONE = /(?:\+972[-\s]?|0)\d{1,2}[-\s]?\d{3}[-\s]?\d{4}/g;

/** One clean line: no emoji, phone numbers or bidi marks; Hebrew ״ and ׳.
 * @param {unknown} v */
export function cleanText(v) {
  if (typeof v !== 'string') return '';
  return v
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(EMOJI, '')
    .replace(PHONE, '')
    .replace(/([\u05D0-\u05EA])(?:"|''|׳׳)(?=[\u05D0-\u05EA])/g, '$1״')
    .replace(/([\u05D0-\u05EA])['’`]/g, '$1׳')
    .replace(/["“”„]/g, '״')
    .replace(/\s+/g, ' ')
    .replace(/ ([,.:;!?])(?=\s|$)/g, '$1')
    .trim();
}

/** Every clock time in a text, as minutes of the day. `half` = the text says AM / PM.
 * @param {string} text @returns {{ min: number, half: boolean }[]} */
function timesIn(text) {
  return [...text.matchAll(/(?<![\d:])(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?m\b|(?<![\d:])(\d{1,2}):([0-5]\d)(?![\d:])/gi)].map((m) =>
    m[3]
      ? { min: ((Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0)) * 60 + Number(m[2] ?? 0), half: true }
      : { min: Number(m[4]) * 60 + Number(m[5]), half: false },
  );
}

/**
 * People act on these texts, so a translation counts only if it names the same times as the
 * Hebrew: every time of `he`, and none that is neither in `he` nor the item's own `time`.
 * A Hebrew "8:30" may be the evening's; "16:40" may not become 4:40 AM.
 * @param {string} he @param {string} en @param {string} [time]
 */
export function sameTimes(he, en, time = '') {
  const same = (/** @type {number} */ h, /** @type {{ min: number, half: boolean }} */ e) =>
    e.min === h || (e.half ? h < 780 && e.min === h + 720 : h >= 780 && e.min === h - 720);
  const inHe = timesIn(he).map((t) => t.min);
  const inEn = timesIn(en);
  // "בשעה 8" has no colon: a whole hour in the English may come from a bare number.
  const bare = [...he.matchAll(/(?<![\d:.])(\d{1,2})(?![\d:.])/g)].map((m) => Number(m[1]) * 60);
  const known = [...inHe, ...bare, ...(isTime(time) ? [minutes(time)] : [])];
  return inHe.every((h) => inEn.some((e) => same(h, e))) && inEn.every((e) => known.some((h) => same(h, e)));
}

/**
 * The English of a Hebrew text, or '' when it cannot be trusted (missing, Hebrew left in it, far
 * too long, or other times than the Hebrew): the board then shows the Hebrew.
 * @param {unknown} v @param {string} he @param {number} max @param {string} [time]
 */
export function cleanEnglish(v, he, max, time) {
  if (typeof v !== 'string') return '';
  const en = v
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(EMOJI, '')
    .replace(PHONE, '')
    .replace(/\s+/g, ' ')
    .replace(/ ([,.:;!?])(?=\s|$)/g, '$1')
    .trim();
  return en.length < 2 || en.length > max || HEBREW.test(en) || !sameTimes(he, en, time) ? '' : en;
}

/** "6:09" → "06:09"; anything else is left for the validator to reject.
 * @param {unknown} v */
export function cleanTime(v) {
  const t = typeof v === 'string' ? v.trim() : '';
  return /^\d:[0-5]\d$/.test(t) ? `0${t}` : t;
}

/**
 * The date Gemini gave. When it gave none: the day after the panel was written if the text says
 * "מחר", else `fallback`.
 * @param {unknown} v @param {string} text @param {string} fallback @param {string} panelSince
 */
function cleanDate(v, text, fallback, panelSince) {
  const given = typeof v === 'string' ? v.trim() : '';
  if (given) return given;
  return fallback && /(^|[^\u05D0-\u05EA])[ולמ]?מחר(?![\u05D0-\u05EA])/.test(text) ? addDays(panelSince, 1) : fallback;
}

/** @param {unknown} v */
const cleanRoom = (v) => cleanText(v).replace(/^\(+|\)+$/g, '').trim();

const SLUG = /** @type {Record<string, string>} */ ({ minchaGedola: 'mincha-gedola', erevMincha: 'erev-mincha' });

/** Stable id: list + role + time, e.g. "wd-shacharit-0645", "sh-erev-mincha-1630".
 * @param {'weekday' | 'shabbat'} list @param {string} role @param {string} time */
export function entryId(list, role, time) {
  return `${list === 'weekday' ? 'wd' : 'sh'}-${SLUG[role] ?? role}-${time.replace(':', '')}`;
}

/** @param {'weekday' | 'shabbat'} list @param {any} raw @returns {any[]} */
function buildEntries(list, raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Map();
  return raw.map((e) => {
    const role = typeof e?.role === 'string' ? e.role : '';
    const time = cleanTime(e?.time);
    let id = entryId(list, role, time);
    // Two minyanim of the same prayer at the same minute (two rooms): …-2, …-3.
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    if (n > 1) id += `-${n}`;
    /** @type {any} */
    const out = { id, role, time, he: cleanText(e?.he) };
    const room = cleanRoom(e?.room);
    const note = cleanRoom(e?.note);
    // "מניין רביעי חב״ד" with the note "חב״ד": the board would print it twice.
    if (note && out.he.endsWith(` ${note}`)) out.he = out.he.slice(0, -note.length).trim();
    if (room) out.room = room;
    if (note) out.note = note;
    if (list === 'weekday') out.days = e?.days ?? 'daily';
    return out;
  });
}

/**
 * The board's JSON from an extraction. Text is normalised, ids are computed here (never by the
 * model) and overrides are resolved to ids; a target that is not in its list keeps the id it would
 * have had, so the validator reports it as dangling.
 * Alerts and overrides always get an effectiveDate (default: the picture's own day).
 * @param {any} raw
 * @param {{ source: { etag: string, lastModified: string, sha256: string, screen?: string, panel?: string, panelSince?: string }, now: Date, extractedBy: string }} meta
 */
export function buildFile(raw, { source, now, extractedBy }) {
  const pictureDate = israelDate(source.lastModified);
  const panelSince = source.panelSince ?? pictureDate;
  const x = raw && typeof raw === 'object' ? raw : {};
  const sh = x.shabbat && typeof x.shabbat === 'object' ? x.shabbat : {};
  return {
    schemaVersion: SCHEMA_VERSION,
    id: SHUL.id,
    name: SHUL.name,
    hebrewName: SHUL.hebrewName,
    city: SHUL.city,
    sourceUrl: SHUL.sourceUrl,
    source: { ...source, clockOnScreen: typeof x.clockOnScreen === 'string' ? x.clockOnScreen.trim().slice(0, 8) : '' },
    updatedAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    extractedBy,
    location: SHUL.location,
    weekday: buildEntries('weekday', x.weekday),
    shabbat: {
      parsha: cleanText(sh.parsha),
      header: cleanText(sh.header),
      candleLighting: cleanTime(sh.candleLighting),
      tzeit: cleanTime(sh.tzeit),
      entries: buildEntries('shabbat', sh.entries),
      notes: Array.isArray(sh.notes) ? sh.notes.map(cleanText).filter(Boolean) : [],
    },
    announcements: Array.isArray(x.announcements)
      ? x.announcements.map((/** @type {any} */ a, /** @type {number} */ i) => {
          /** @type {any} */
          const out = { id: `a${i + 1}`, kind: a?.kind ?? '', he: cleanText(a?.he) };
          const time = cleanTime(a?.time);
          const room = cleanRoom(a?.room);
          const en = cleanEnglish(a?.en, out.he, MAX_EN, time);
          const roomEn = room ? cleanEnglish(a?.roomEn, room, MAX_ROOM_EN) : '';
          if (en) out.en = en;
          if (time) out.time = time;
          if (room) out.room = room;
          if (roomEn) out.roomEn = roomEn;
          const date = cleanDate(a?.effectiveDate, out.he, a?.kind === 'alert' ? pictureDate : '', panelSince);
          if (date && a?.kind !== 'mazalTov') out.effectiveDate = date;
          return out;
        })
      : null,
    overrides: Array.isArray(x.overrides)
      ? x.overrides.map((/** @type {any} */ o) => {
          /** @type {any} */
          const out = {
            target: entryId(o?.list === 'shabbat' ? 'shabbat' : 'weekday', String(o?.role ?? ''), cleanTime(o?.time)),
            status: o?.status ?? '',
          };
          const newTime = cleanTime(o?.newTime);
          if (newTime) out.newTime = newTime;
          out.note = cleanText(o?.note);
          const en = cleanEnglish(o?.en, out.note, MAX_NOTE_EN, newTime);
          if (en) out.en = en;
          out.effectiveDate = cleanDate(o?.effectiveDate, out.note, pictureDate, panelSince);
          return out;
        })
      : null,
  };
}

/** Position in the list of models: the first reads small print best. @param {string | undefined} model */
const readerRank = (model) => {
  const i = [DEFAULT_MODEL, ...FALLBACK_MODELS].indexOf(model ?? '');
  return i < 0 ? 1 + FALLBACK_MODELS.length : i;
};

/**
 * Do the words that `by` read stay, when `now` has read the same pixels again?
 * @param {string | undefined} by @param {string | undefined} now
 * @param {boolean} again --force asks for a new reading: only a better model's words stay
 */
const wordsStay = (by, now, again) => (again ? readerRank(by) < readerRank(now) : readerRank(by) <= readerRank(now));

/**
 * The announcements panel is pixel for pixel the published one (`source.panel`): what it says cannot
 * have changed, so the published words stay, unless a better model has read them now. (27 Dec 2026: a
 * fallback model read a name wrong that the first model had had right the evening before.) Only the
 * day is taken from the new reading: a notice that names no day is for each new day it stays up.
 * `source.panelBy` keeps the name of the model whose words they are.
 * @param {any} file @param {any} prev @param {boolean} [again] --force
 */
export function keepAnnouncements(file, prev, again = false) {
  const [was, is] = [prev?.announcements, file.announcements];
  const by = prev?.source?.panelBy ?? prev?.extractedBy;
  if (!file.source.panel || file.source.panel !== prev?.source?.panel || !wordsStay(by, file.extractedBy, again)) return file;
  if (!Array.isArray(is) || is.length !== was?.length || !is.every((a, i) => a.kind === was[i].kind && a.time === was[i].time)) return file;
  file.announcements = is.map((a, i) => {
    const { effectiveDate: _, ...words } = was[i];
    return { ...words, id: a.id, ...(a.effectiveDate ? { effectiveDate: a.effectiveDate } : {}) };
  });
  file.source.panelBy = by;
  return file;
}

/**
 * The same for the two lists. `same` = they show the published text (sameLists() on the pictures).
 * (27 Dec 2026: the same Shabbat list came back as "מנחה 2" and "חב״ד · חב״ד".) A reading with another
 * line or time in it is not a matter of words and is published. `source.listsBy` = whose words they are.
 * @param {any} file @param {any} prev @param {boolean} same @param {boolean} [again] --force
 */
export function keepLists(file, prev, same, again = false) {
  const by = prev?.source?.listsBy ?? prev?.extractedBy;
  const times = (/** @type {any} */ f) =>
    JSON.stringify([f?.weekday, f?.shabbat?.entries].map((l) => l?.map((/** @type {any} */ e) => [e.id, e.days])).concat(f?.shabbat?.candleLighting, f?.shabbat?.tzeit));
  if (!same || !wordsStay(by, file.extractedBy, again) || times(file) !== times(prev)) return file;
  file.weekday = prev.weekday;
  file.shabbat = prev.shabbat;
  file.source.listsBy = by;
  return file;
}

/** The Hebrew of one announcement and the day it is for: what its translation depends on. */
const sameNotice = (/** @type {any} */ a, /** @type {any} */ b) =>
  ['he', 'time', 'room', 'effectiveDate'].every((k) => letters(k, a?.[k]) === letters(k, b?.[k]));

/**
 * An announcement that came back without usable English keeps the English it was published with,
 * as long as its Hebrew and its day are the same.
 * @param {any} file @param {any} prev
 */
export function keepTranslations(file, prev) {
  for (const a of file.announcements ?? []) {
    if (a.en) continue;
    const old = prev?.announcements?.find((/** @type {any} */ p) => p.en && sameNotice(p, a));
    if (old) a.en = old.en;
  }
  return file;
}

// ---------------------------------------------------------------------------- validation

/** @param {any[]} entries */
const count = (entries, /** @type {string} */ role) => entries.filter((e) => e?.role === role).length;

/**
 * Every reason why `file` must not be published ([] = good). `prev` is the published file, used
 * only for the "sudden collapse" check.
 * @param {any} file @param {any} [prev] @returns {string[]}
 */
export function validateFile(file, prev = null) {
  /** @type {string[]} */
  const errors = [];
  if (!file || typeof file !== 'object' || Array.isArray(file)) return ['not a JSON object'];
  if (file.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion must be ${SCHEMA_VERSION}`);
  if (file.id !== SHUL.id) errors.push(`id must be "${SHUL.id}"`);
  if (file.sourceUrl !== SOURCE_URL) errors.push('sourceUrl is not the shul picture');
  if (!Number.isFinite(Date.parse(file.updatedAt))) errors.push('updatedAt is not a date');
  if (!Number.isFinite(Date.parse(file.source?.lastModified))) errors.push('source.lastModified is not a date');
  if (!/^[0-9a-f]{64}$/.test(file.source?.sha256 ?? '')) errors.push('source.sha256 is not a SHA-256');
  if (file.location?.tzid !== TZ) errors.push(`location.tzid must be ${TZ}`);

  for (const k of ['screen', 'panel']) {
    if (file.source?.[k] && !/^[0-9a-f]{64}$/.test(file.source[k])) errors.push(`source.${k} is not a SHA-256`);
  }
  if (file.source?.panelSince !== undefined && !isDate(file.source.panelSince)) errors.push('source.panelSince is not a date');
  const pictureDate = Number.isFinite(Date.parse(file.source?.lastModified)) ? israelDate(file.source.lastModified) : '';
  const checkDate = (/** @type {string} */ where, /** @type {any} */ v) => {
    if (!isDate(v)) errors.push(`${where}: effectiveDate "${v}" is not a date (YYYY-MM-DD)`);
    else if (pictureDate && (v < addDays(pictureDate, DATE_WINDOW_DAYS[0]) || v > addDays(pictureDate, DATE_WINDOW_DAYS[1]))) {
      errors.push(`${where}: effectiveDate ${v} is too far from the picture's day (${pictureDate})`);
    }
  };

  const weekday = Array.isArray(file.weekday) ? file.weekday : [];
  const shabbat = file.shabbat && typeof file.shabbat === 'object' ? file.shabbat : {};
  const entries = Array.isArray(shabbat.entries) ? shabbat.entries : [];
  if (!weekday.length) errors.push('weekday list is missing');
  if (!entries.length) errors.push('Shabbat list is missing');

  const ids = new Set();
  const checkText = (/** @type {string} */ where, /** @type {unknown} */ v, /** @type {number} */ max) => {
    if (typeof v !== 'string' || v.length > max) errors.push(`${where}: not a text of at most ${max} characters`);
  };
  /** English is optional (the board falls back to the Hebrew), but never empty or half Hebrew. */
  const checkEnglish = (/** @type {string} */ where, /** @type {unknown} */ v, /** @type {number} */ max) => {
    if (v !== undefined && (typeof v !== 'string' || v.trim().length < 2 || v.length > max || HEBREW.test(v))) errors.push(`${where}: English must be 2-${max} characters without Hebrew letters`);
  };
  for (const [list, all] of /** @type {[string, any[]][]} */ ([['weekday', weekday], ['shabbat', entries]])) {
    for (const [i, e] of all.entries()) {
      const where = `${list} line ${i + 1} (${e?.id ?? 'no id'})`;
      if (typeof e?.id !== 'string' || !e.id) errors.push(`${where}: no id`);
      else if (ids.has(e.id)) errors.push(`${where}: duplicate id`);
      else ids.add(e.id);
      if (!ROLES.includes(e?.role)) errors.push(`${where}: unknown role "${e?.role}"`);
      if (!isTime(e?.time)) errors.push(`${where}: bad time "${e?.time}"`);
      else if (ROLES.includes(e.role)) {
        const [lo, hi] = RANGES[/** @type {keyof typeof RANGES} */ (e.role)];
        if (e.time < lo || e.time > hi) errors.push(`${where}: ${e.time} is not a plausible ${e.role} time`);
      }
      if (typeof e?.he !== 'string' || !HEBREW.test(e.he) || e.he.length > 80) errors.push(`${where}: missing or overlong Hebrew name`);
      if (e?.room !== undefined) checkText(`${where} room`, e.room, 30);
      if (e?.note !== undefined) checkText(`${where} note`, e.note, 30);
      if (list === 'weekday' && !DAYS.includes(e?.days)) errors.push(`${where}: unknown day rule "${e?.days}"`);
      if (list === 'weekday' && e?.role === 'erevMincha') errors.push(`${where}: erevMincha belongs in the Shabbat list`);
    }
    // Sections as printed: each prayer runs down the page in time order.
    const sections = [['shacharit'], ['minchaGedola', 'mincha'], ['maariv']];
    for (const roles of sections) {
      const times = all.filter((e) => roles.includes(e?.role) && isTime(e?.time)).map((e) => e.time);
      for (let i = 1; i < times.length; i++) {
        if (minutes(times[i]) < minutes(times[i - 1]) - ORDER_SLACK_MIN) {
          errors.push(`${list} ${roles[roles.length - 1]}: ${times[i]} comes after ${times[i - 1]} (out of order)`);
        }
      }
    }
    if (count(all, 'shacharit') > MAX_SHACHARIT) errors.push(`${list}: more than ${MAX_SHACHARIT} Shacharit lines`);
    if (all.length - count(all, 'shacharit') > MAX_OTHER_ROLES) errors.push(`${list}: more than ${MAX_OTHER_ROLES} Mincha / Maariv / other lines`);
    const before = list === 'weekday' ? prev?.weekday : prev?.shabbat?.entries;
    if (Array.isArray(before) && all.length < before.length * COLLAPSE_RATIO) {
      errors.push(`${list}: only ${all.length} lines, the published list has ${before.length} (sudden collapse)`);
    }
  }

  if (count(weekday, 'shacharit') < MIN_WEEKDAY_SHACHARIT) errors.push(`weekday: fewer than ${MIN_WEEKDAY_SHACHARIT} Shacharit minyanim`);
  if (count(weekday, 'maariv') < MIN_WEEKDAY_MAARIV) errors.push(`weekday: fewer than ${MIN_WEEKDAY_MAARIV} Maariv minyanim`);
  if (count(entries, 'shacharit') < MIN_SHABBAT_SHACHARIT) errors.push(`shabbat: fewer than ${MIN_SHABBAT_SHACHARIT} Shacharit minyanim`);
  if (!isTime(shabbat.candleLighting) || shabbat.candleLighting < '15:30' || shabbat.candleLighting > '20:00') errors.push(`shabbat: bad candle lighting "${shabbat.candleLighting}"`);
  if (!isTime(shabbat.tzeit) || shabbat.tzeit < '16:45' || shabbat.tzeit > '21:00') errors.push(`shabbat: bad tzeit "${shabbat.tzeit}"`);
  if (typeof shabbat.parsha !== 'string' || !HEBREW.test(shabbat.parsha) || shabbat.parsha.length > 30) errors.push('shabbat: no parsha');
  if (typeof shabbat.header !== 'string' || !HEBREW.test(shabbat.header) || shabbat.header.length > 80) errors.push('shabbat: no header line');
  if (!Array.isArray(shabbat.notes) || shabbat.notes.length > 6) errors.push('shabbat: notes must be a list of at most 6');
  else shabbat.notes.forEach((/** @type {unknown} */ n, /** @type {number} */ i) => checkText(`shabbat note ${i + 1}`, n, 120));

  if (!Array.isArray(file.announcements)) errors.push('announcements list is missing');
  else {
    if (file.announcements.length > MAX_ANNOUNCEMENTS) errors.push(`more than ${MAX_ANNOUNCEMENTS} announcements`);
    const seen = new Set();
    for (const [i, a] of file.announcements.entries()) {
      const where = `announcement ${i + 1}`;
      if (typeof a?.id !== 'string' || !a.id || seen.has(a.id)) errors.push(`${where}: missing or duplicate id`);
      seen.add(a?.id);
      if (!KINDS.includes(a?.kind)) errors.push(`${where}: unknown kind "${a?.kind}"`);
      if (typeof a?.he !== 'string' || a.he.trim().length < 2 || a.he.length > 240) errors.push(`${where}: text must be 2-240 characters`);
      if (a?.time !== undefined && !isTime(a.time)) errors.push(`${where}: bad time "${a.time}"`);
      if (a?.room !== undefined) checkText(`${where} room`, a.room, 30);
      checkEnglish(where, a?.en, MAX_EN);
      checkEnglish(`${where} room`, a?.roomEn, MAX_ROOM_EN);
      if (a?.kind === 'alert' || a?.effectiveDate !== undefined) checkDate(where, a?.effectiveDate);
    }
  }

  if (!Array.isArray(file.overrides)) errors.push('overrides list is missing');
  else {
    const seen = new Set();
    for (const [i, o] of file.overrides.entries()) {
      const where = `override ${i + 1} (${o?.target})`;
      if (!ids.has(o?.target)) errors.push(`${where}: points at no line of the lists`);
      const key = `${o?.target} ${o?.effectiveDate}`;
      if (seen.has(key)) errors.push(`${where}: second override for the same line and day`);
      seen.add(key);
      checkDate(where, o?.effectiveDate);
      if (!STATUSES.includes(o?.status)) errors.push(`${where}: unknown status "${o?.status}"`);
      if (o?.status === 'changed' && !isTime(o?.newTime)) errors.push(`${where}: "changed" without a valid newTime`);
      if (o?.note !== undefined) checkText(`${where} note`, o.note, 160);
      checkEnglish(`${where} note`, o?.en, MAX_NOTE_EN);
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------- comparing + writing

/**
 * Hebrew text without spaces and punctuation: two readings of one picture may differ in a comma.
 * English counts only as present or missing: the same Hebrew is worded a little differently on
 * every reading, and that is no reason to reload the board.
 */
const letters = (/** @type {string} */ k, /** @type {unknown} */ v) => {
  if (k === 'en' || k === 'roomEn') return Boolean(v);
  return typeof v === 'string' && ['he', 'header', 'note', 'room', 'parsha'].includes(k) ? v.replace(/[^\p{L}\p{N}]/gu, '') : v;
};
/** @param {any} f */
const content = (f) =>
  JSON.stringify({ w: f?.weekday, s: { ...f?.shabbat, notes: f?.shabbat?.notes?.map((/** @type {string} */ he) => ({ he })) }, a: f?.announcements, o: f?.overrides }, letters);

/** Same times and announcements (whatever picture they came from). @param {any} a @param {any} b */
export const sameContent = (a, b) => Boolean(a && b) && content(a) === content(b);

/** Same Israel date. @param {any} a @param {any} b two `source` objects */
export const sameDay = (a, b) =>
  Number.isFinite(Date.parse(a?.lastModified)) && Number.isFinite(Date.parse(b?.lastModified)) && israelDate(a.lastModified) === israelDate(b.lastModified);

/**
 * Nothing on the screen changed except what moves by itself (clock, names, …), and it is still the
 * day we read it on. On a new day the picture is read again: "today" now means another day.
 * @param {any} source @param {{ lastModified: string, screen: string }} seen
 */
export const screenUnchanged = (source, seen) => Boolean(seen.screen) && source?.screen === seen.screen && sameDay(source, seen);

/**
 * Not worth publishing: the same content for the same day. (Every publication redeploys the site
 * and reloads the board, and the shul uploads twelve pictures a day.)
 * @param {any} prev @param {any} file
 */
export const nothingNew = (prev, file) => sameContent(prev, file) && sameDay(prev.source, file.source) && Boolean(prev.source.screen);

/** Stable, diff-friendly JSON: one line per entry / announcement / override. @param {any} file */
export function formatFile(file) {
  const line = (/** @type {any} */ v) =>
    Array.isArray(v) ? `[${v.map(line).join(', ')}]`
      : v && typeof v === 'object' ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${line(x)}`).join(', ')} }`
        : JSON.stringify(v);
  const block = (/** @type {any[]} */ list, /** @type {string} */ pad) =>
    list.length ? `[\n${list.map((v) => `${pad}  ${line(v)}`).join(',\n')}\n${pad}]` : '[]';
  const out = Object.entries(file).map(([k, v]) => {
    if (k === 'shabbat') {
      const inner = Object.entries(v).map(([sk, sv]) => `    ${JSON.stringify(sk)}: ${Array.isArray(sv) ? block(sv, '    ') : line(sv)}`);
      return `  "shabbat": {\n${inner.join(',\n')}\n  }`;
    }
    return `  ${JSON.stringify(k)}: ${Array.isArray(v) ? block(v, '  ') : line(v)}`;
  });
  return `{\n${out.join(',\n')}\n}\n`;
}
