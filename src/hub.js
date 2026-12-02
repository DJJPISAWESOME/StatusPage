import { History } from './history.js';
import { SERVICES } from './catalog.js';
import { collectServices } from './collection.js';
import { json, secretMap } from './security.js';
import {
  acceptPublic,
  fingerprint,
  heartbeatFacts,
  isSilent,
  silentAfterMs,
  monitorState,
  publicView,
  sendMonitorEmail
} from './local-monitor.js';
// A failed check keeps the last confirmed status for up to 15 minutes from the first
// failure, clearly marked as held, instead of flipping the service to unknown.
// Providers' status pages fail briefly far more often than their services do.
export const HOLD_MS = 15 * 60000;
const STALE_MS = { webhook: 75 * 60000, scheduled: 12 * 60000 };
export function mergeResult(previous, next, mode, now = Date.now()) {
  const merged = {
    ...next,
    mode,
    consecutiveFailures: next.error ? (previous?.consecutiveFailures || 0) + 1 : 0,
    lastSuccessAt: next.lastSuccessAt || previous?.lastSuccessAt || null,
    previousStatus: next.error
      ? previous?.status === 'unknown'
        ? previous?.previousStatus
        : previous?.status
      : null,
    failingSince: next.error ? previous?.failingSince || next.checkedAt : null
  };
  // The hold starts at the first failure, so hourly webhook-mode services get it too,
  // but only when the confirmed status was itself fresh when checks began failing.
  const holdStart = Date.parse(merged.failingSince);
  const confirmed =
    previous &&
    previous.status !== 'unknown' &&
    previous.lastSuccessAt &&
    now - holdStart < HOLD_MS &&
    holdStart - Date.parse(previous.lastSuccessAt) <= (STALE_MS[mode] || STALE_MS.scheduled);
  if (!next.error || !confirmed) return merged;
  const {
    incidents = [],
    notices = [],
    upcoming = [],
    affected = [],
    affectedCount = 0,
    components,
    scope
  } = previous;
  return {
    ...merged,
    status: previous.status,
    incidents,
    notices,
    upcoming,
    affected,
    affectedCount,
    ...(components ? { components } : {}),
    ...(scope ? { scope } : {}),
    held: true,
    holdUntil: new Date(holdStart + HOLD_MS).toISOString()
  };
}
export class StatusHub {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.state = { services: {}, updatedAt: null, history: [], lastPollAt: 0, receipts: {} };
    this.queue = Promise.resolve();
    this.history = ctx.storage.sql ? new History(ctx.storage.sql) : null;
    // The district's local server (src/local-monitor.js): its last check-in, and the public
    // summary it sent. Kept apart from the snapshot so a check-in rewrites one small record.
    this.local = {};
    this.published = null;
    this.deps = {};
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get('snapshot')) || this.state;
      this.local = (await ctx.storage.get('localMonitor')) || {};
      this.published = (await ctx.storage.get('public')) || null;
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  /** The clock (tests set `deps.now`). */
  now() {
    return this.deps.now ? this.deps.now() : Date.now();
  }
  webhookServices() {
    const secrets = { ...secretMap(this.env.WEBHOOK_SECRETS), ...secretMap(this.env.STATUSPAGE_TOKENS) };
    return new Set(
      (this.env.WEBHOOK_SERVICES || '')
        .split(',')
        .map(x => x.trim())
        .filter(id => typeof secrets[id] === 'string' && secrets[id].length >= 32)
    );
  }
  snapshot() {
    const hooks = this.webhookServices();
    return {
      type: 'snapshot',
      updatedAt: this.state.updatedAt,
      history: this.state.history,
      retentionDays: 30,
      localMonitor: monitorState(this.local, this.env, this.now()),
      webhookActivity: this.state.webhookActivity || {},
      services: SERVICES.map(
        ({ url, parser, limit, timeout, linkBase, pointsOfPresence, onlyComponents, ...s }) => ({
          ...s,
          status: 'unknown',
          incidents: [],
          ...this.state.services[s.id],
          sourceType: parser,
          componentSupport: parser === 'statuspage',
          nextCheckAt: this.state.services[s.id]?.checkedAt
            ? new Date(
                Date.parse(this.state.services[s.id].checkedAt) + (hooks.has(s.id) ? 3600000 : 300000)
              ).toISOString()
            : null,
          mode: hooks.has(s.id) ? 'webhook' : 'scheduled',
          staleAfterMs: hooks.has(s.id) ? 75 * 60000 : 12 * 60000
        })
      )
    };
  }
  enqueue(ids, force = false) {
    const run = this.queue.then(() => this.refresh(ids, force));
    this.queue = run.catch(() => {});
    return run;
  }
  async refresh(ids, force) {
    const now = Date.now();
    if (!ids && !force && now - this.state.lastPollAt < 240000) return;
    const hooks = this.webhookServices();
    const selected = SERVICES.filter(s =>
      ids
        ? ids.includes(s.id)
        : !hooks.has(s.id) ||
          !this.state.services[s.id]?.lastSuccessAt ||
          now - Date.parse(this.state.services[s.id].lastSuccessAt) >= 3600000 ||
          this.state.services[s.id]?.error
    );
    const results = await collectServices(selected, fetch, this.env);
    for (const result of results) {
      // One provider's bad data must never stop the others from being saved and broadcast.
      try {
        const before = this.state.services[result.id];
        const merged = mergeResult(before, result, hooks.has(result.id) ? 'webhook' : 'scheduled');
        // A held status continues the confirmed interval; it is not a new observation of trouble.
        this.history?.record(
          merged.held ? { ...merged, error: undefined } : result,
          hooks.has(result.id) ? 75 * 60000 : 12 * 60000
        );
        this.state.services[result.id] = merged;
        if (before && before.status !== merged.status)
          this.state.history.unshift({
            id: crypto.randomUUID(),
            serviceId: result.id,
            from: before.status,
            to: merged.status,
            at: result.checkedAt
          });
      } catch (error) {
        console.error('Could not record a service result', result?.id, error?.message);
      }
    }
    if (!this.state.prunedAt || now - this.state.prunedAt > 86400000) {
      this.history?.prune(now);
      this.state.prunedAt = now;
    }
    this.state.history = this.state.history.slice(0, 60);
    // Persist a strict ordering even when forced checks share a millisecond or
    // the wall clock moves back. Clients use this value to reject older snapshots.
    const previousUpdate = Date.parse(this.state.updatedAt);
    this.state.updatedAt = new Date(
      Math.max(Date.now(), Number.isFinite(previousUpdate) ? previousUpdate + 1 : 0)
    ).toISOString();
    if (!ids) this.state.lastPollAt = now;
    this.state.receipts = Object.fromEntries(
      Object.entries(this.state.receipts).filter(([, time]) => now - time < 600000)
    );
    await this.ctx.storage.put('snapshot', this.state);
    this.broadcast();
  }
  broadcast() {
    const payload = JSON.stringify(this.snapshot());
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(payload);
      } catch {
        try {
          socket.close(1011, 'Reconnect');
        } catch {}
      }
    }
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return json({ error: 'WebSocket required' }, 426);
      if (this.ctx.getWebSockets().length >= 200) return json({ error: 'Connection capacity reached' }, 503);
      // A few boards per address is plenty; this stops one client taking every slot.
      const client = `ip:${request.headers.get('CF-Connecting-IP') || 'local'}`;
      if (this.ctx.getWebSockets(client).length >= 10)
        return json({ error: 'Too many live connections from this address' }, 429);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [client]);
      pair[1].send(JSON.stringify(this.snapshot()));
      if (!this.state.updatedAt) this.ctx.waitUntil(this.enqueue());
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname === '/history')
      return json(
        this.history?.query({
          service: url.searchParams.get('service') || '',
          days: Number(url.searchParams.get('days') || 7),
          status: url.searchParams.get('status') || '',
          before: Number(url.searchParams.get('before') || 0)
        }) || { rows: [], totals: [] }
      );
    if (url.pathname === '/heartbeat' && request.method === 'POST')
      return this.heartbeat(await request.json());
    if (url.pathname === '/public') return json(publicView(this.published, this.local, this.env, this.now()));
    if (url.pathname === '/refresh') {
      await this.watchLocal();
      if (
        Object.keys((await this.ctx.storage.get('pending')) || {}).length &&
        !(await this.ctx.storage.getAlarm())
      )
        await this.ctx.storage.setAlarm(Date.now() + 1000);
      await this.enqueue();
      return json({ ok: true });
    }
    if (url.pathname === '/invalidate') {
      const { service, receipt } = await request.json();
      const key = `${service}:${receipt}`;
      let duplicate = false;
      await this.ctx.blockConcurrencyWhile(async () => {
        const now = Date.now();
        this.state.receipts = Object.fromEntries(
          Object.entries(this.state.receipts).filter(([, t]) => now - t < 600000)
        );
        if (this.state.receipts[key]) {
          duplicate = true;
          return;
        }
        if (Object.keys(this.state.receipts).length >= 2000) throw new Error('Webhook capacity reached');
        const pending = (await this.ctx.storage.get('pending')) || {};
        pending[service] = crypto.randomUUID();
        this.state.receipts[key] = now;
        this.state.webhookActivity ||= {};
        const activity = this.state.webhookActivity[service];
        this.state.webhookActivity[service] = {
          lastAcceptedAt: new Date(now).toISOString(),
          count: (activity?.count || 0) + 1
        };
        // Schedule before committing the receipt, so an acknowledged hint cannot lose its alarm.
        if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(now + 1000);
        await this.ctx.storage.put({ snapshot: this.state, pending });
      });
      return json({ accepted: true, duplicate }, 202);
    }
    if (!this.state.updatedAt) this.ctx.waitUntil(this.enqueue());
    return json(this.snapshot());
  }
  /**
   * One accepted check-in from the local server (signature and window already checked by the
   * Worker). Rejects a timestamp that isn't newer than the last (a replay), rewrites the one
   * record, stores the public summary only when it changed, and sends the recovery email when
   * the server had been silent.
   */
  async heartbeat({ timestamp, payload }) {
    let answer,
      recovered = false;
    await this.ctx.blockConcurrencyWhile(async () => {
      const now = this.now();
      if (!Number.isSafeInteger(timestamp) || timestamp <= (this.local.lastTimestamp || 0)) {
        answer = json({ error: 'Replayed or out-of-order heartbeat' }, 409);
        return;
      }
      let facts;
      try {
        facts = heartbeatFacts(payload);
      } catch (error) {
        answer = json({ error: error.message }, 400);
        return;
      }
      const wasSilent = !!this.local.silent;
      recovered = wasSilent;
      const record = {
        ...this.local,
        ...facts,
        lastTimestamp: timestamp,
        lastSeenAt: new Date(now).toISOString(),
        firstSeenAt: this.local.firstSeenAt || new Date(now).toISOString()
      };
      const offered = acceptPublic(payload.public);
      let publicResult = 'none';
      const writes = {};
      if (offered.doc) {
        const hash = await fingerprint(offered.doc);
        record.publicSeenAt = record.lastSeenAt;
        record.publicRejected = null;
        publicResult = 'unchanged';
        if (hash !== this.published?.hash) {
          this.published = { hash, receivedAt: record.lastSeenAt, doc: offered.doc };
          writes.public = this.published;
          publicResult = 'stored';
        }
      } else if (offered.rejected) {
        record.publicRejected = offered.rejected;
        publicResult = 'rejected';
      }
      if (wasSilent) {
        record.silent = false;
        record.recovery = { pending: true };
      }
      writes.localMonitor = record;
      await this.ctx.storage.put(writes);
      this.local = record;
      answer = json({
        ok: true,
        receivedAt: record.lastSeenAt,
        public: publicResult,
        ...(offered.rejected ? { publicReason: offered.rejected } : {})
      });
    });
    await this.armLocal();
    if (recovered) {
      this.broadcast();
      // Outside the critical section: a slow mail server never holds up check-ins.
      const sending = this.sendRecovery();
      this.ctx.waitUntil(sending);
      if (this.deps.awaitEmail) await sending;
    }
    return answer;
  }
  async sendRecovery() {
    const result = await sendMonitorEmail('recovery', this.local, this.env, this.deps, this.now());
    // Only the email's own fields change; a newer check-in's record is kept.
    this.local = { ...this.local, recovery: result, emailError: result.error || null };
    await this.ctx.storage.put('localMonitor', this.local);
  }
  /**
   * Run by the cron: once the local server has been silent past LOCAL_SILENT_MINUTES, mark it
   * (the snapshot says so) and send one email. The recovery email goes from `heartbeat`.
   */
  async watchLocal(now = this.now()) {
    if (!this.local.lastSeenAt || this.local.silent || !isSilent(this.local, now, this.env)) return;
    const record = { ...this.local, silent: true, silentSince: this.local.lastSeenAt };
    record.alert = await sendMonitorEmail('alert', record, this.env, this.deps, now);
    record.recovery = null;
    record.emailError = record.alert.error || null;
    this.local = record;
    await this.ctx.storage.put('localMonitor', record);
    this.broadcast();
  }
  /**
   * Keeps an alarm due when the local server would count as silent (its last check-in plus
   * LOCAL_SILENT_MINUTES, plus a second), so the email goes out on time rather than at the next
   * cron. Each check-in only reads the alarm; it is written again when it fires (about once per
   * LOCAL_SILENT_MINUTES while check-ins arrive) or when none is set.
   */
  async armLocal() {
    if (!this.local.lastSeenAt || this.local.silent) return;
    const due = Date.parse(this.local.lastSeenAt) + silentAfterMs(this.env) + 1000;
    const current = await this.ctx.storage.getAlarm();
    // An alarm in the past is the one firing now (or a stale one): replace it.
    if (!current || current <= this.now() || current > due) await this.ctx.storage.setAlarm(due);
  }
  async alarm() {
    const pending = (await this.ctx.storage.get('pending')) || {};
    if (Object.keys(pending).length)
      try {
        await this.enqueue(Object.keys(pending), true);
        await this.ctx.blockConcurrencyWhile(async () => {
          const latest = (await this.ctx.storage.get('pending')) || {};
          for (const [id, version] of Object.entries(pending)) if (latest[id] === version) delete latest[id];
          await this.ctx.storage.put('pending', latest);
          if (Object.keys(latest).length) await this.ctx.storage.setAlarm(Date.now() + 1000);
        });
      } catch (error) {
        await this.ctx.storage.setAlarm(Date.now() + 30000);
        throw error;
      }
    // The local server's silence: alert now if it is due, else wait for the new deadline.
    await this.watchLocal();
    await this.armLocal();
  }
  webSocketMessage(socket, message) {
    if (message !== 'ping') socket.close(1008, 'Read-only connection');
  }
  webSocketClose(socket, code) {
    socket.close(code === 1005 ? 1000 : code);
  }
  webSocketError(socket) {
    socket.close(1011, 'Reconnect');
  }
}
