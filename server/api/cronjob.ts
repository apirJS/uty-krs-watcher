import { AvailableSubject, KRS, Subject } from '../lib/krs';
import { createHmac, createHash, timingSafeEqual } from 'crypto';

const BOT_TOKEN = requireEnv('BOT_TOKEN');
const CHAT_ID = requireEnv('CHAT_ID');
const NPM = requireEnv('NPM');
const PASSWORD = requireEnv('PASSWORD');
const SUBJECT_CODES = requireEnv('SUBJECT_CODES');
const CRON_SHARED_SECRET = requireEnv('CRON_SHARED_SECRET');
const TAKE_SUBJECTS = requireEnv('TAKE_SUBJECTS');
const subjectCodes = parseSubjectCodes(SUBJECT_CODES);

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env: ${name}`);
  return v;
}
function parseSubjectCodes(subjectCodes: string): string[] {
  return subjectCodes.split(';');
}
function unauthorized(hide = true): Response {
  if (hide) return new Response('Not Found', { status: 404 });
  return new Response('Forbidden', { status: 403 });
}

// HMAC verification
const HDR_TS = 'x-cfw-ts';
const HDR_NONCE = 'x-cfw-nonce';
const HDR_SIG = 'x-cfw-sign';
const MAX_SKEW_MS = 5 * 60 * 1000; // 5 minutes

function bodySha256Hex(body: string): string {
  return createHash('sha256').update(body).digest('hex');
}

function canonicalString(
  method: string,
  url: URL,
  ts: string,
  nonce: string,
  bodyHash: string
) {
  return [
    method.toUpperCase(),
    url.pathname + url.search,
    ts,
    nonce,
    bodyHash,
  ].join('\n');
}

function sign(secret: string, data: string): Buffer {
  return createHmac('sha256', secret).update(data).digest(); // raw bytes
}

async function verifyRequest(req: Request): Promise<boolean> {
  const ts = req.headers.get(HDR_TS);
  const nonce = req.headers.get(HDR_NONCE);
  const sigHex = req.headers.get(HDR_SIG);
  if (!ts || !nonce || !sigHex) return false;

  // timestamp freshness
  const skew = Math.abs(Date.now() - Date.parse(ts));
  if (!Number.isFinite(skew) || skew > MAX_SKEW_MS) return false;

  // build canonical string
  const url = new URL(req.url);
  let bodyHash = '';
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const bodyText = await req.text();
    bodyHash = bodySha256Hex(bodyText);
  }
  const canonical = canonicalString(req.method, url, ts, nonce, bodyHash);

  const expected = sign(CRON_SHARED_SECRET, canonical);
  const provided = Buffer.from(sigHex, 'hex');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

const sendMessage = async (text: string) => {
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
  await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: CHAT_ID,
      text,
      parse_mode: 'Markdown',
    }),
  });
};

const formatAvailable = (list: AvailableSubject[]) =>
  list
    .map(
      (s) =>
        `🎓 *Mata Kuliah:* ${s.name}\n` +
        `📝 *Kode:* ${s.code}\n` +
        `📚 *SKS:* ${s.sks}\n` +
        `👥 *Kelas:* ${s.class}\n` +
        `🕒 *Jadwal:* ${s.schedule}\n` +
        `📊 *Status:*\n` +
        `- Kelas Penuh: ${s.isFull ? '✅ Ya' : '❌ Tidak'}\n` +
        `- Sudah Diambil: ${s.isSubjectAdded ? '✅ Ya' : '❌ Tidak'}`
    )
    .join('\n\n─────────────────\n\n');

export async function GET(request: Request) {
  const ok = await verifyRequest(request);
  if (!ok) return unauthorized(true);

  const subjectList: Subject[] = subjectCodes.map((code) => ({ code }));
  const krs = new KRS(NPM, PASSWORD, {
    subjects: subjectList,
    autoAdd: TAKE_SUBJECTS === "true" ? true : false,
    debug: true,
  });

  const available = await krs.getSubjectList();
  await sendMessage(formatAvailable(available));

  return new Response('OK');
}

export async function POST() {
  return unauthorized(true);
}
