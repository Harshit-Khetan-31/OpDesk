// Live queue fan-out: ONE dedicated PostgreSQL connection per process LISTENs on `queue_<clinic_id>` for every
// clinic that has at least one open SSE stream, and relays each NOTIFY (sent by the queue_notify trigger on
// appointments, migration 004) to that clinic's browsers.
//
// Why one connection and not one per browser: LISTEN holds a connection for its whole life, so a connection per
// stream would exhaust the pool (10) after ten open tabs. A single listener scales with clinics, not tabs.
// pg_notify is transactional: listeners hear a change only after the writing transaction COMMITs, so the stream
// never announces something that was rolled back.
// DBMS concepts: LISTEN / NOTIFY, publish-subscribe through the database.
import pg from 'pg';
import { appDatabaseUrl } from '../config/env.js';
import { logger } from '../lib/logger.js';

type Send = (payload: string) => void;
interface Subscriber {
  send: Send;
  resync: () => void;
}

const CLINIC_ID = /^[1-9][0-9]{0,17}$/;
const CHANNEL = /^queue_([1-9][0-9]{0,17})$/;

export class QueueHub {
  private client: pg.Client | null = null;
  private connecting: Promise<pg.Client> | null = null;
  private readonly subs = new Map<string, Set<Subscriber>>();
  private retryTimer: NodeJS.Timeout | null = null;
  private retryMs = 1000;
  /** LISTEN / UNLISTEN go through one chain: a pg client must not run two queries at once. */
  private chain: Promise<unknown> = Promise.resolve();
  private closed = false;
  /** Seconds between `: ping` comments; the route reads this (tests lower it). */
  heartbeatMs = 25_000;

  /** Number of clinics currently listened to (for tests and the health of the hub). */
  get listeningClinics(): number {
    return this.subs.size;
  }

  /** Start relaying `clinicId`'s events to `send`. Returns the function that stops it. */
  async subscribe(clinicId: string, send: Send, resync: () => void = () => undefined): Promise<() => void> {
    // The channel name is spliced into LISTEN (identifiers cannot be bind parameters), so only digits pass.
    if (!CLINIC_ID.test(clinicId)) throw new Error('QueueHub.subscribe: clinicId must be a positive integer string');
    const sub: Subscriber = { send, resync };
    let set = this.subs.get(clinicId);
    const first = !set;
    if (!set) this.subs.set(clinicId, (set = new Set()));
    set.add(sub);
    try {
      const client = await this.connect();
      if (first) await this.exec(client, `LISTEN ${client.escapeIdentifier(`queue_${clinicId}`)}`);
    } catch (err) {
      this.drop(clinicId, sub);
      throw err;
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.drop(clinicId, sub);
    };
  }

  private drop(clinicId: string, sub: Subscriber): void {
    const set = this.subs.get(clinicId);
    if (!set) return;
    set.delete(sub);
    if (set.size > 0) return;
    this.subs.delete(clinicId);
    // Last browser of this clinic left: stop listening (best effort; a dead connection forgets it anyway).
    if (this.client) this.exec(this.client, `UNLISTEN ${this.client.escapeIdentifier(`queue_${clinicId}`)}`).catch(() => undefined);
  }

  private exec(client: pg.Client, text: string): Promise<unknown> {
    const run = this.chain.then(() => client.query(text));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private connect(): Promise<pg.Client> {
    if (this.client) return Promise.resolve(this.client);
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const c = new pg.Client({ connectionString: appDatabaseUrl, application_name: 'opdesk-queue-listener' });
      c.on('notification', (m) => this.onNotification(m));
      // A dropped connection loses its LISTENs: reconnect with backoff, re-LISTEN, and tell browsers to reload.
      const lost = (err?: Error) => {
        if (this.client !== c) return;
        this.client = null;
        logger.warn({ err: err ? { message: err.message } : undefined }, 'queue listener connection lost');
        this.scheduleReconnect();
      };
      c.on('error', lost);
      c.on('end', () => lost());
      await c.connect();
      this.client = c;
      this.retryMs = 1000;
      return c;
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private scheduleReconnect(): void {
    if (this.closed || this.retryTimer || this.subs.size === 0) return;
    this.retryTimer = setTimeout(async () => {
      this.retryTimer = null;
      try {
        const client = await this.connect();
        for (const clinicId of this.subs.keys()) {
          await this.exec(client, `LISTEN ${client.escapeIdentifier(`queue_${clinicId}`)}`);
        }
        for (const set of this.subs.values()) for (const s of set) s.resync();
      } catch {
        this.retryMs = Math.min(this.retryMs * 2, 15_000);
        this.scheduleReconnect();
      }
    }, this.retryMs);
    this.retryTimer.unref();
  }

  private onNotification(m: pg.Notification): void {
    const match = CHANNEL.exec(m.channel);
    if (!match || !m.payload) return;
    const set = this.subs.get(match[1]!);
    if (!set) return;
    const payload = m.payload.replace(/\r?\n/g, ''); // SSE data lines cannot contain a newline
    for (const s of set) {
      try {
        s.send(payload);
      } catch {
        /* a broken response is cleaned up by its own 'close' handler */
      }
    }
  }

  /** Ends the listener connection (process shutdown, end of tests). */
  async close(): Promise<void> {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.subs.clear();
    const c = this.client;
    this.client = null;
    await c?.end().catch(() => undefined);
  }
}

export const queueHub = new QueueHub();
