// Replaces the network for tests/ohel-shmuel-updater.test.ts (node --import): the shul's picture
// server (always the 22 Dec 2026 picture) and the Gemini endpoint. Prints what was requested.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const { MOCK_HEAD, MOCK_GEMINI, MOCK_ANSWER = '2026-12-22.extraction.json' } = process.env;
const headers = { etag: '"29d1a9e1ff91dd1:0"', 'last-modified': 'Tue, 22 Dec 2026 10:33:27 GMT' };
const log = [];

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const method = init.method ?? 'GET';
  if (u.hostname === 'smart-bell.net') {
    const conditional = init.headers?.['if-none-match'];
    log.push(`${method} picture${conditional === headers.etag ? ' (conditional)' : ''}`);
    if (method === 'HEAD') return new Response(null, { status: Number(MOCK_HEAD ?? 200), headers: MOCK_HEAD ? {} : headers });
    if (conditional === headers.etag) return new Response(null, { status: 304 });
    return new Response(readFileSync(join(DIR, '2026-12-22.jpg')), { headers });
  }
  if (u.hostname === 'generativelanguage.googleapis.com') {
    const key = init.headers['x-goog-api-key'];
    log.push(`POST ${u.pathname}`);
    if (!key || u.href.includes(key)) throw new Error('the key belongs in the header, not in the URL');
    if (MOCK_GEMINI) return Response.json({ error: { message: `refused for key ${key}` } }, { status: Number(MOCK_GEMINI) });
    const text = readFileSync(join(DIR, MOCK_ANSWER), 'utf8');
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  }
  throw new Error(`unexpected request: ${url}`);
};
process.on('exit', () => console.log(`requests: ${log.join(', ') || 'none'}`));
