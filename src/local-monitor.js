// The district's local server checks in with this Worker every minute (a dead man's switch),
// and brings the public status page's summary with it.
//
// Protocol (POST /api/heartbeat):
//   X-Signal-Timestamp: <Unix seconds>
//   X-Signal-Signature: sha256=<hex HMAC-SHA-256 of "<timestamp>.<body>" under LOCAL_HEARTBEAT_KEY>
//   body: { v: 1, sentAt, version, uptimeSeconds, health: { status, problems, attention }, public? }
// The timestamp must be within five minutes of the Worker's clock and newer than the last one
// accepted, so a captured request can't be replayed. The signature is checked with WebCrypto's
// verify, which compares in constant time.
//
// The StatusHub Durable Object keeps one small record ("localMonitor") that every accepted
// heartbeat rewrites: one row a minute. The public summary is stored only when it changes. The
// 5-minute cron looks at the record: once nothing has arrived for LOCAL_SILENT_MINUTES (5), the
// dashboard says "The district's local monitor hasn't reported since 9:42 AM", one email goes
// out through the send_email binding, and one more when the server is back.
import { HttpError } from './security.js';
import { sanitizePublic, clock, KEEP_UPDATES_MS } from '../shared/public-status.js';

export const WINDOW_MS = 5 * 60000;
/** The public summary counts as current for this long after it was last confirmed. */
export const PUBLIC_FRESH_MS = 15 * 60000;
const encoder = new TextEncoder();

/** The key, when one long enough is set. */
export const heartbeatKey = env =>
  typeof env.LOCAL_HEARTBEAT_KEY === 'string' && env.LOCAL_HEARTBEAT_KEY.length >= 32
    ? env.LOCAL_HEARTBEAT_KEY
    : null;

/** Minutes of silence before the alert (LOCAL_SILENT_MINUTES, 2 to 1440, default 5). */
export function silentAfterMs(env) {
  const n = Number(env.LOCAL_SILENT_MINUTES);
  return (Number.isFinite(n) && n >= 2 && n <= 1440 ? Math.round(n) : 5) * 60000;
}

function hexBytes(hex) {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify'
  ]);
}

/** The signature header for a body (the local server's side, for tests and tools). */
export async function signHeartbeat(secret, timestamp, body) {
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(`${timestamp}.${body}`));
  return `sha256=${[...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Checks a heartbeat's signature and time window. Returns the timestamp (seconds). The
 * monotonic check (newer than the last accepted) happens in the Durable Object, which sees
 * every heartbeat in order.
 */
export async function verifyHeartbeat(headers, body, secret, now = Date.now()) {
  if (!secret) throw new HttpError(503, 'Heartbeats are not set up');
  const stamp = headers.get('X-Signal-Timestamp') || '';
  const signature = (headers.get('X-Signal-Signature') || '').trim();
  if (!/^\d{9,11}$/.test(stamp)) throw new HttpError(401, 'Missing or invalid timestamp');
  const timestamp = Number(stamp);
  if (Math.abs(now - timestamp * 1000) > WINDOW_MS) throw new HttpError(401, 'Timestamp outside the window');
  const bytes = signature.startsWith('sha256=') ? hexBytes(signature.slice(7)) : null;
  if (!bytes) throw new HttpError(401, 'Missing or invalid signature');
  const ok = await crypto.subtle.verify(
    'HMAC',
    await hmacKey(secret),
    bytes,
    encoder.encode(`${timestamp}.${body}`)
  );
  if (!ok) throw new HttpError(401, 'Invalid signature');
  return timestamp;
}

const short = (value, max) => (typeof value === 'string' ? value.slice(0, max) : null);

/** The parts of a heartbeat that are kept: never anything but these few values. */
export function heartbeatFacts(payload) {
  if (!payload || typeof payload !== 'object' || payload.v !== 1)
    throw new HttpError(400, 'Unknown heartbeat');
  const health = payload.health && typeof payload.health === 'object' ? payload.health : {};
  const count = n => (Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 9999) : 0);
  return {
    version: short(payload.version, 64),
    uptimeSeconds: Number.isSafeInteger(payload.uptimeSeconds) ? Math.max(0, payload.uptimeSeconds) : null,
    health: {
      status: ['ok', 'degraded'].includes(health.status) ? health.status : 'unknown',
      problems: count(health.problems),
      attention: count(health.attention)
    }
  };
}

/** A stable fingerprint of the public summary, so an unchanged one isn't written again. */
export async function fingerprint(doc) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(doc)));
  return [...new Uint8Array(digest).slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Validates the public part; `{ doc }` or `{ rejected: reason }` (fails closed). */
export function acceptPublic(raw) {
  if (raw === undefined || raw === null) return {};
  try {
    return { doc: sanitizePublic(raw) };
  } catch (error) {
    return { rejected: String(error?.message || 'invalid').slice(0, 160) };
  }
}

/** Is the local server silent now? */
export function isSilent(record, now, env) {
  const last = Date.parse(record?.lastSeenAt);
  return Number.isFinite(last) && now - last > silentAfterMs(env);
}

/** What the dashboard shows about the local server (in `/api/status` as `localMonitor`). */
export function monitorState(record, env, now = Date.now()) {
  const configured = !!heartbeatKey(env);
  if (!configured && !record?.lastSeenAt) return { configured: false, state: 'off' };
  const email = emailSetup(env);
  const base = {
    configured,
    silentAfterMinutes: silentAfterMs(env) / 60000,
    lastSeenAt: record?.lastSeenAt || null,
    version: record?.version || null,
    health: record?.health || null,
    email: {
      configured: email.ok,
      ...(email.ok ? {} : { reason: email.reason }),
      alertSentAt: record?.alert?.sentAt || null,
      recoverySentAt: record?.recovery?.sentAt || null,
      lastError: record?.emailError || null
    }
  };
  if (!record?.lastSeenAt) return { ...base, state: 'waiting' };
  if (isSilent(record, now, env)) return { ...base, state: 'silent', since: record.lastSeenAt };
  return { ...base, state: 'ok' };
}

/** `/api/public`: the latest summary, with the states blanked once it's no longer current. */
export function publicView(stored, record, env, now = Date.now()) {
  if (!stored?.doc)
    return { configured: false, delayed: false, components: [], buildings: [], planned: [], updates: [] };
  const { doc } = stored;
  const confirmed = Date.parse(record?.publicSeenAt || stored.receivedAt);
  const delayed =
    isSilent(record, now, env) || !Number.isFinite(confirmed) || now - confirmed > PUBLIC_FRESH_MS;
  // Stale green is worse than no answer: while delayed, nothing claims to be working.
  const blank = rows => rows.map(({ name }) => ({ name, state: 'unknown', since: null, until: null }));
  return {
    configured: true,
    delayed,
    updatedAt: Number.isFinite(confirmed) ? new Date(confirmed).toISOString() : null,
    lastUpdatedAt: record?.lastSeenAt || stored.receivedAt || null,
    timeZone: doc.timeZone,
    title: doc.title || null,
    components: delayed ? blank(doc.components) : doc.components,
    buildings: delayed ? blank(doc.buildings) : doc.buildings,
    planned: doc.planned.filter(p => Date.parse(p.end) > now),
    updates: doc.updates.filter(u => now - Date.parse(u.updatedAt) <= KEEP_UPDATES_MS)
  };
}

// ------------------------------------------------------------------ email

/**
 * Whether email can go out: the send_email binding (LOCAL_MONITOR_EMAIL) and the sender and
 * recipient (LOCAL_MONITOR_EMAIL_FROM, LOCAL_MONITOR_EMAIL_TO, an address verified in Email
 * Routing).
 */
export function emailSetup(env) {
  const address = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;
  if (!env.LOCAL_MONITOR_EMAIL?.send)
    return { ok: false, reason: 'No send_email binding (LOCAL_MONITOR_EMAIL)' };
  if (!address.test(env.LOCAL_MONITOR_EMAIL_FROM || '') || !address.test(env.LOCAL_MONITOR_EMAIL_TO || ''))
    return { ok: false, reason: 'LOCAL_MONITOR_EMAIL_FROM or LOCAL_MONITOR_EMAIL_TO is not set' };
  return { ok: true, from: env.LOCAL_MONITOR_EMAIL_FROM, to: env.LOCAL_MONITOR_EMAIL_TO };
}

const header = value => String(value).replace(/[\r\n]+/g, ' ');
function encodeHeader(value) {
  const clean = header(value);
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const bytes = encoder.encode(clean);
  return `=?UTF-8?B?${btoa(String.fromCharCode(...bytes))}?=`;
}

/** A plain-text message in RFC 5322 form, as the send_email binding takes it. */
export function mimeMessage({ from, to, subject, text, date = new Date(), id = crypto.randomUUID() }) {
  const domain = from.split('@')[1];
  return [
    `From: Signal <${header(from)}>`,
    `To: ${header(to)}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id}@${header(domain)}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    'Auto-Submitted: auto-generated',
    '',
    text.replace(/\r?\n/g, '\r\n'),
    ''
  ].join('\r\n');
}

/** The alert or recovery message's subject and text. */
export function monitorEmail(kind, record, env, now = Date.now()) {
  const tz = env.LOCAL_TIMEZONE || 'America/New_York';
  const since = clock(record.lastSeenAt, tz, now);
  const site = env.PUBLIC_ORIGIN ? `\n\nDashboard: ${env.PUBLIC_ORIGIN}` : '';
  if (kind === 'alert')
    return {
      subject: `The district's local monitor hasn't reported since ${since}`,
      text: `Signal on Cloudflare stopped hearing from the district's local server at ${since} (it checks in every minute).\n\nEither the server is down or the district's internet connection is. Until it's back, its checks inside the network are not watched from outside, and the public status page says "Status updates are delayed".\n\nYou'll get one more email when it reports again.${site}`
    };
  const down = record.silentSince ? clock(record.silentSince, tz, now) : since;
  return {
    subject: `The district's local monitor is reporting again`,
    text: `Signal on Cloudflare heard from the district's local server again at ${clock(now, tz, now)}, after nothing since ${down}.${site}`
  };
}

/**
 * Sends one email through the send_email binding. Returns `{ sentAt }`, `{ skipped }` (no
 * binding or addresses) or `{ error }`. `deps.EmailMessage` replaces cloudflare:email in tests.
 */
export async function sendMonitorEmail(kind, record, env, deps = {}, now = Date.now()) {
  const setup = emailSetup(env);
  if (!setup.ok) return { skipped: setup.reason };
  try {
    const EmailMessage = deps.EmailMessage || (await import('cloudflare:email')).EmailMessage;
    const { subject, text } = monitorEmail(kind, record, env, now);
    const raw = mimeMessage({ from: setup.from, to: setup.to, subject, text, date: new Date(now) });
    await env.LOCAL_MONITOR_EMAIL.send(new EmailMessage(setup.from, setup.to, raw));
    return { sentAt: new Date(now).toISOString() };
  } catch (error) {
    return { error: String(error?.message || 'send failed').slice(0, 200) };
  }
}
