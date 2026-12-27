// Replaces the network for tests/ohel-shmuel-updater.test.ts (node --import): the shul's picture
// server (MOCK_PICTURE, default 22 Dec 2026; MOCK_DOWN: no connection) and the Gemini endpoint (the
// first MOCK_SLOW calls time out, the next MOCK_BUSY get a 503; MOCK_MISSING: a model that does not
// exist). Prints what was requested.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const { MOCK_HEAD, MOCK_GEMINI, MOCK_BUSY = '0', MOCK_SLOW = '0', MOCK_DOWN, MOCK_MISSING, MOCK_PICTURE = '2026-12-22.jpg', MOCK_ANSWER = '2026-12-22.extraction.json' } = process.env;
const headers = {
  '2026-12-22.jpg': { etag: '"29d1a9e1ff91dd1:0"', 'last-modified': 'Tue, 22 Dec 2026 10:33:27 GMT' },
  '2026-12-23.jpg': { etag: '"e8f4f8bc992dd1:0"', 'last-modified': 'Wed, 23 Dec 2026 10:33:27 GMT' },
  '2026-12-23-1433.jpg': { etag: '"bc844cfd992dd1:0"', 'last-modified': 'Wed, 23 Dec 2026 12:33:26 GMT' },
}[MOCK_PICTURE];
let busy = Number(MOCK_BUSY);
let slow = Number(MOCK_SLOW);
const log = [];

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const method = init.method ?? 'GET';
  if (u.hostname === 'smart-bell.net') {
    const conditional = init.headers?.['if-none-match'];
    log.push(`${method} picture${conditional === headers.etag ? ' (conditional)' : ''}`);
    if (MOCK_DOWN) throw Object.assign(new TypeError('fetch failed'), { cause: new Error('Connect Timeout Error (attempted address: smart-bell.net:443, timeout: 10000ms)') });
    if (method === 'HEAD') return new Response(null, { status: Number(MOCK_HEAD ?? 200), headers: MOCK_HEAD ? {} : headers });
    if (conditional === headers.etag) return new Response(null, { status: 304 });
    return new Response(readFileSync(join(DIR, MOCK_PICTURE)), { headers });
  }
  if (u.hostname === 'generativelanguage.googleapis.com') {
    const key = init.headers['x-goog-api-key'];
    log.push(`POST ${u.pathname}`);
    if (!key || u.href.includes(key)) throw new Error('the key belongs in the header, not in the URL');
    if (MOCK_MISSING && u.pathname.includes(`/${MOCK_MISSING}:`)) return Response.json({ error: { message: 'not found' } }, { status: 404 });
    if (slow-- > 0) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    if (busy-- > 0) return new Response('busy', { status: 503 });
    const prompt = JSON.parse(init.body).contents[0].parts[0].text;
    console.log(`prompt: ${/published on \w+ [\d-]+/.exec(prompt)} … ${/"מחר" means [\d-]+/.exec(prompt)}`);
    if (MOCK_GEMINI) return Response.json({ error: { message: `refused for key ${key}` } }, { status: Number(MOCK_GEMINI) });
    const text = readFileSync(join(DIR, MOCK_ANSWER), 'utf8');
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  }
  throw new Error(`unexpected request: ${url}`);
};
process.on('exit', () => console.log(`requests: ${log.join(', ') || 'none'}`));
