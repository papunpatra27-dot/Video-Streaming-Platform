import Database from 'better-sqlite3';
import crypto from 'crypto';
import Redis from 'ioredis';
import os from 'os';
import path from 'path';
import { Pool } from 'pg';

export type PlanTier = 'free' | 'plus' | 'premier';
export type BillingCycle = 'monthly' | 'annual';
export type MaturityRating = 'U' | 'PG-13' | 'R';
export type ClientInterface = 'web-cinema' | 'mobile-ios' | 'smart-tv' | 'partner-api';

export const ALLOWED_CLIENT_INTERFACES: ReadonlySet<ClientInterface> = new Set([
  'web-cinema',
  'mobile-ios',
  'smart-tv',
  'partner-api',
]);

export function normalizeClientInterface(raw?: string | string[] | null): ClientInterface {
  const val = (Array.isArray(raw) ? raw[0] : raw || '').trim().toLowerCase() as ClientInterface;
  return ALLOWED_CLIENT_INTERFACES.has(val) ? val : 'web-cinema';
}

export interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  oidcProvider?: string;
  oidcSubject?: string;
  planId: PlanTier;
  billingCycle: BillingCycle;
  ppvUnlockedIds: string[];
  createdAt: string;
}

export interface StoredProfile {
  id: string;
  userId: string;
  name: string;
  avatarColor: string;
  isKids: boolean;
  maxMaturity: MaturityRating;
  pinHash?: string;
}

export interface ActiveStreamSession {
  sessionId: string;
  userId: string;
  profileId: string;
  profileName: string;
  titleId: string;
  titleName: string;
  deviceLabel: string;
  clientInterface: ClientInterface;
  quality: string;
  bitrateMbps: number;
  startedAt: string;
  lastHeartbeatAt: string;
}

export interface InvoiceRecord {
  id: string;
  userId: string;
  type: 'subscription' | 'emi_downpayment' | 'emi_installment' | 'ppv';
  description: string;
  planId?: PlanTier;
  amountUsd: number;
  paymentMethod: 'card' | 'upi' | 'emi_financing';
  cardLast4?: string;
  status: 'settled';
  referenceCode: string;
  createdAt: string;
}

export interface EmiInstallment {
  installmentNumber: number;
  dueDate: string;
  amountUsd: number;
  principalPortion: number;
  interestPortion: number;
  status: 'paid' | 'upcoming';
}

export interface FinancingContract {
  id: string;
  userId: string;
  planId: PlanTier;
  planName: string;
  principalUsd: number;
  downPaymentUsd: number;
  financedAmountUsd: number;
  termMonths: 3 | 6 | 12;
  aprPercent: number;
  monthlyInstallmentUsd: number;
  totalPayableUsd: number;
  paidInstallments: number;
  remainingBalanceUsd: number;
  status: 'active' | 'settled';
  schedule: EmiInstallment[];
  createdAt: string;
}

export interface KafkaDomainEvent {
  id: string;
  topic: string;
  key: string;
  eventType: string;
  service: string;
  summary: string;
  traceId?: string;
  clientInterface?: string;
  timestamp: string;
}

export interface SecurityAuditEntry {
  id: string;
  correlationId: string;
  traceId: string;
  clientInterface: string;
  eventType: string;
  userId: string | null;
  outcome: 'SUCCESS' | 'DENIED';
  detail: string;
  timestamp: string;
}

export interface DistributedTraceRecord {
  id: string;
  traceId: string;
  correlationId: string;
  clientInterface: string;
  endpoint: string;
  totalMs: number;
  upstreamCalls: Array<{ service: string; endpoint: string; durationMs: number; status: string }>;
  timestamp: string;
}

export interface PendingOidcState {
  codeVerifier: string;
  nonce: string;
  redirectUri: string;
  expiresAtMs: number;
}

const DB_PATH = process.env.SQLITE_DB_PATH || path.join(os.tmpdir(), 'meridian-platform.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL DEFAULT '',
    oidc_provider TEXT,
    oidc_subject TEXT,
    plan_id TEXT NOT NULL DEFAULT 'free',
    billing_cycle TEXT NOT NULL DEFAULT 'monthly',
    ppv_unlocked_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS household_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    avatar_color TEXT NOT NULL DEFAULT '#D97706',
    is_kids INTEGER NOT NULL DEFAULT 0,
    max_maturity TEXT NOT NULL DEFAULT 'R',
    pin_hash TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS active_stream_sessions (
    session_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    profile_name TEXT NOT NULL,
    title_id TEXT NOT NULL,
    title_name TEXT NOT NULL,
    device_label TEXT NOT NULL,
    client_interface TEXT NOT NULL DEFAULT 'web-cinema',
    quality TEXT NOT NULL,
    bitrate_mbps REAL NOT NULL,
    started_at TEXT NOT NULL,
    last_heartbeat_ms INTEGER NOT NULL,
    last_heartbeat_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    description TEXT NOT NULL,
    plan_id TEXT,
    amount_usd REAL NOT NULL,
    payment_method TEXT NOT NULL,
    card_last4 TEXT,
    status TEXT NOT NULL DEFAULT 'settled',
    reference_code TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS financing_contracts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    plan_name TEXT NOT NULL,
    principal_usd REAL NOT NULL,
    down_payment_usd REAL NOT NULL,
    financed_amount_usd REAL NOT NULL,
    term_months INTEGER NOT NULL,
    apr_percent REAL NOT NULL,
    monthly_installment_usd REAL NOT NULL,
    total_payable_usd REAL NOT NULL,
    paid_installments INTEGER NOT NULL DEFAULT 0,
    remaining_balance_usd REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    schedule_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kafka_events (
    id TEXT PRIMARY KEY,
    topic TEXT NOT NULL,
    agg_key TEXT NOT NULL,
    event_type TEXT NOT NULL,
    service TEXT NOT NULL,
    summary TEXT NOT NULL,
    trace_id TEXT NOT NULL DEFAULT '',
    client_interface TEXT NOT NULL DEFAULT 'web-cinema',
    timestamp TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS security_audit_logs (
    id TEXT PRIMARY KEY,
    correlation_id TEXT NOT NULL,
    trace_id TEXT NOT NULL DEFAULT '',
    client_interface TEXT NOT NULL DEFAULT 'web-cinema',
    event_type TEXT NOT NULL,
    user_id TEXT,
    outcome TEXT NOT NULL,
    detail TEXT NOT NULL,
    timestamp TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS idempotency_keys (
    idemp_key TEXT PRIMARY KEY,
    status INTEGER NOT NULL,
    body_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS oidc_pending_states (
    state TEXT PRIMARY KEY,
    code_verifier TEXT NOT NULL,
    nonce TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at_ms INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS revoked_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at_ms INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS distributed_traces (
    id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL,
    correlation_id TEXT NOT NULL,
    client_interface TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    total_ms REAL NOT NULL,
    upstream_calls_json TEXT NOT NULL,
    timestamp TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_profiles_user ON household_profiles(user_id);
  CREATE INDEX IF NOT EXISTS idx_invoices_user ON invoices(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_contracts_user ON financing_contracts(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_streams_user ON active_stream_sessions(user_id, last_heartbeat_ms);
  CREATE INDEX IF NOT EXISTS idx_audit_ts ON security_audit_logs(timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_kafka_ts ON kafka_events(timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_traces_ts ON distributed_traces(timestamp DESC);
`);

// Seed initial GitOps event once if kafka_events table is empty
const kafkaCountRow = db.prepare('SELECT COUNT(*) as cnt FROM kafka_events').get() as { cnt: number };
if (kafkaCountRow.cnt === 0) {
  db.prepare(
    `INSERT INTO kafka_events (id, topic, agg_key, event_type, service, summary, trace_id, client_interface, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    'meridian.k8s.gitops',
    'eks-us-east-1',
    'argocd.sync.healthy',
    'argocd-controller',
    'Synced meridian-prod namespace (api-gateway, auth, streaming, billing) on AWS EKS',
    crypto.randomBytes(16).toString('hex'),
    'platform-gitops',
    new Date().toISOString()
  );
}

// Optional external PostgreSQL connection when DATABASE_URL is explicitly configured
let pgPool: Pool | null = null;
let pgConnected = false;

async function initOptionalPostgres() {
  const dbUrl = (process.env.DATABASE_URL || '').trim();
  if (!dbUrl || dbUrl.includes('meridian-rds.internal')) return;
  try {
    const pool = new Pool({ connectionString: dbUrl, connectionTimeoutMillis: 2500 });
    await pool.query('SELECT 1');
    pgPool = pool;
    pgConnected = true;
  } catch {
    pgPool = null;
    pgConnected = false;
  }
}
void initOptionalPostgres();

// Optional external Redis client (ElastiCache / local Docker Redis) when REDIS_URL is configured
let redisClient: Redis | null = null;
let redisConnected = false;

async function initOptionalRedis() {
  const redisUrl = (process.env.REDIS_URL || '').trim();
  if (!redisUrl || redisUrl.includes('meridian-redis.meridian.svc')) return;
  try {
    const client = new Redis(redisUrl, {
      lazyConnect: true,
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    client.on('error', () => {
      redisConnected = false;
    });
    await client.connect();
    await client.ping();
    redisClient = client;
    redisConnected = true;
  } catch {
    redisClient = null;
    redisConnected = false;
  }
}
void initOptionalRedis();

export function getPersistenceStatus() {
  return {
    databaseEngine: pgConnected ? 'postgresql+sqlite-wal' : 'sqlite-wal',
    databasePath: DB_PATH,
    postgresConnected: pgConnected,
    redisMode: redisConnected ? 'redis-connected' : 'sqlite-backed-slot-store',
  };
}

function mapUser(row: Record<string, unknown> | undefined): StoredUser | undefined {
  if (!row) return undefined;
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    passwordHash: String(row.password_hash || ''),
    oidcProvider: row.oidc_provider ? String(row.oidc_provider) : undefined,
    oidcSubject: row.oidc_subject ? String(row.oidc_subject) : undefined,
    planId: String(row.plan_id) as PlanTier,
    billingCycle: String(row.billing_cycle) as BillingCycle,
    ppvUnlockedIds: JSON.parse(String(row.ppv_unlocked_json || '[]')) as string[],
    createdAt: String(row.created_at),
  };
}

function mapProfile(row: Record<string, unknown>): StoredProfile {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    avatarColor: String(row.avatar_color),
    isKids: Boolean(row.is_kids),
    maxMaturity: String(row.max_maturity) as MaturityRating,
    pinHash: row.pin_hash ? String(row.pin_hash) : undefined,
  };
}

function mapContract(row: Record<string, unknown>): FinancingContract {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    planId: String(row.plan_id) as PlanTier,
    planName: String(row.plan_name),
    principalUsd: Number(row.principal_usd),
    downPaymentUsd: Number(row.down_payment_usd),
    financedAmountUsd: Number(row.financed_amount_usd),
    termMonths: Number(row.term_months) as 3 | 6 | 12,
    aprPercent: Number(row.apr_percent),
    monthlyInstallmentUsd: Number(row.monthly_installment_usd),
    totalPayableUsd: Number(row.total_payable_usd),
    paidInstallments: Number(row.paid_installments),
    remainingBalanceUsd: Number(row.remaining_balance_usd),
    status: String(row.status) as 'active' | 'settled',
    schedule: JSON.parse(String(row.schedule_json)) as EmiInstallment[],
    createdAt: String(row.created_at),
  };
}

export const dbStore = {
  findUserById(id: string): StoredUser | undefined {
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return mapUser(row);
  },

  findUserByEmail(email: string): StoredUser | undefined {
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase()) as
      | Record<string, unknown>
      | undefined;
    return mapUser(row);
  },

  findUserByOidc(provider: string, subject: string): StoredUser | undefined {
    const row = db
      .prepare('SELECT * FROM users WHERE oidc_provider = ? AND oidc_subject = ?')
      .get(provider, subject) as Record<string, unknown> | undefined;
    return mapUser(row);
  },

  insertUser(user: StoredUser): void {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, oidc_provider, oidc_subject, plan_id, billing_cycle, ppv_unlocked_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      user.id,
      user.email,
      user.name,
      user.passwordHash,
      user.oidcProvider || null,
      user.oidcSubject || null,
      user.planId,
      user.billingCycle,
      JSON.stringify(user.ppvUnlockedIds),
      user.createdAt,
      now
    );
  },

  updateUserSubscription(
    userId: string,
    planId: PlanTier,
    billingCycle: BillingCycle,
    ppvUnlockedIds: string[]
  ): void {
    db.prepare(
      `UPDATE users SET plan_id = ?, billing_cycle = ?, ppv_unlocked_json = ?, updated_at = ? WHERE id = ?`
    ).run(planId, billingCycle, JSON.stringify(ppvUnlockedIds), new Date().toISOString(), userId);
  },

  linkUserOidc(userId: string, provider: string, subject: string): void {
    db.prepare(
      `UPDATE users SET oidc_provider = ?, oidc_subject = ?, updated_at = ? WHERE id = ?`
    ).run(provider, subject, new Date().toISOString(), userId);
  },

  getProfilesForUser(userId: string): StoredProfile[] {
    const rows = db
      .prepare('SELECT * FROM household_profiles WHERE user_id = ? ORDER BY created_at ASC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map(mapProfile);
  },

  findProfileByIdAndUser(profileId: string, userId: string): StoredProfile | undefined {
    const row = db
      .prepare('SELECT * FROM household_profiles WHERE id = ? AND user_id = ?')
      .get(profileId, userId) as Record<string, unknown> | undefined;
    return row ? mapProfile(row) : undefined;
  },

  insertProfile(profile: StoredProfile): void {
    db.prepare(
      `INSERT INTO household_profiles (id, user_id, name, avatar_color, is_kids, max_maturity, pin_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      profile.id,
      profile.userId,
      profile.name,
      profile.avatarColor,
      profile.isKids ? 1 : 0,
      profile.maxMaturity,
      profile.pinHash || null,
      new Date().toISOString()
    );
  },

  deleteProfile(profileId: string, userId: string): void {
    db.prepare('DELETE FROM household_profiles WHERE id = ? AND user_id = ?').run(profileId, userId);
  },

  pruneExpiredStreams(ttlMs: number): void {
    const cutoff = Date.now() - ttlMs;
    db.prepare('DELETE FROM active_stream_sessions WHERE last_heartbeat_ms < ?').run(cutoff);
  },

  getActiveStreamsForUser(userId: string, ttlMs: number): ActiveStreamSession[] {
    this.pruneExpiredStreams(ttlMs);
    const rows = db
      .prepare('SELECT * FROM active_stream_sessions WHERE user_id = ? ORDER BY started_at DESC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      sessionId: String(r.session_id),
      userId: String(r.user_id),
      profileId: String(r.profile_id),
      profileName: String(r.profile_name),
      titleId: String(r.title_id),
      titleName: String(r.title_name),
      deviceLabel: String(r.device_label),
      clientInterface: normalizeClientInterface(String(r.client_interface)),
      quality: String(r.quality),
      bitrateMbps: Number(r.bitrate_mbps),
      startedAt: String(r.started_at),
      lastHeartbeatAt: String(r.last_heartbeat_at),
    }));
  },

  countActiveStreamsGlobal(ttlMs: number): number {
    this.pruneExpiredStreams(ttlMs);
    const row = db.prepare('SELECT COUNT(*) as cnt FROM active_stream_sessions').get() as {
      cnt: number;
    };
    return row.cnt;
  },

  async insertStreamSession(session: ActiveStreamSession, ttlMs: number): Promise<void> {
    const nowMs = Date.now();
    db.prepare(
      `INSERT INTO active_stream_sessions (
         session_id, user_id, profile_id, profile_name, title_id, title_name,
         device_label, client_interface, quality, bitrate_mbps, started_at, last_heartbeat_ms, last_heartbeat_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      session.sessionId,
      session.userId,
      session.profileId,
      session.profileName,
      session.titleId,
      session.titleName,
      session.deviceLabel,
      session.clientInterface,
      session.quality,
      session.bitrateMbps,
      session.startedAt,
      nowMs,
      session.lastHeartbeatAt
    );

    if (redisClient && redisConnected) {
      const key = `meridian:streams:${session.userId}`;
      await redisClient.zremrangebyscore(key, 0, nowMs - ttlMs).catch(() => {});
      await redisClient.zadd(key, nowMs, `${session.sessionId}:${session.titleId}`).catch(() => {});
      await redisClient.expire(key, Math.ceil(ttlMs / 1000)).catch(() => {});
    }
  },

  async heartbeatStreamSession(
    sessionId: string,
    userId: string,
    ttlMs: number,
    quality?: string
  ): Promise<ActiveStreamSession | null> {
    this.pruneExpiredStreams(ttlMs);
    const row = db
      .prepare('SELECT * FROM active_stream_sessions WHERE session_id = ? AND user_id = ?')
      .get(sessionId, userId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextQuality = quality || String(row.quality);
    db.prepare(
      `UPDATE active_stream_sessions SET last_heartbeat_ms = ?, last_heartbeat_at = ?, quality = ? WHERE session_id = ?`
    ).run(nowMs, nowIso, nextQuality, sessionId);

    if (redisClient && redisConnected) {
      const key = `meridian:streams:${userId}`;
      await redisClient.zadd(key, nowMs, `${sessionId}:${String(row.title_id)}`).catch(() => {});
      await redisClient.expire(key, Math.ceil(ttlMs / 1000)).catch(() => {});
    }

    return {
      sessionId,
      userId,
      profileId: String(row.profile_id),
      profileName: String(row.profile_name),
      titleId: String(row.title_id),
      titleName: String(row.title_name),
      deviceLabel: String(row.device_label),
      clientInterface: normalizeClientInterface(String(row.client_interface)),
      quality: nextQuality,
      bitrateMbps: Number(row.bitrate_mbps),
      startedAt: String(row.started_at),
      lastHeartbeatAt: nowIso,
    };
  },

  async deleteStreamSession(sessionId: string, userId: string): Promise<ActiveStreamSession | null> {
    const row = db
      .prepare('SELECT * FROM active_stream_sessions WHERE session_id = ? AND user_id = ?')
      .get(sessionId, userId) as Record<string, unknown> | undefined;
    if (!row) return null;

    db.prepare('DELETE FROM active_stream_sessions WHERE session_id = ?').run(sessionId);

    if (redisClient && redisConnected) {
      await redisClient
        .zrem(`meridian:streams:${userId}`, `${sessionId}:${String(row.title_id)}`)
        .catch(() => {});
    }

    return {
      sessionId,
      userId,
      profileId: String(row.profile_id),
      profileName: String(row.profile_name),
      titleId: String(row.title_id),
      titleName: String(row.title_name),
      deviceLabel: String(row.device_label),
      clientInterface: normalizeClientInterface(String(row.client_interface)),
      quality: String(row.quality),
      bitrateMbps: Number(row.bitrate_mbps),
      startedAt: String(row.started_at),
      lastHeartbeatAt: String(row.last_heartbeat_at),
    };
  },

  insertInvoice(invoice: InvoiceRecord): void {
    db.prepare(
      `INSERT INTO invoices (id, user_id, type, description, plan_id, amount_usd, payment_method, card_last4, status, reference_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      invoice.id,
      invoice.userId,
      invoice.type,
      invoice.description,
      invoice.planId || null,
      invoice.amountUsd,
      invoice.paymentMethod,
      invoice.cardLast4 || null,
      invoice.status,
      invoice.referenceCode,
      invoice.createdAt
    );
  },

  getInvoicesForUser(userId: string): InvoiceRecord[] {
    const rows = db
      .prepare('SELECT * FROM invoices WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      type: String(r.type) as InvoiceRecord['type'],
      description: String(r.description),
      planId: r.plan_id ? (String(r.plan_id) as PlanTier) : undefined,
      amountUsd: Number(r.amount_usd),
      paymentMethod: String(r.payment_method) as InvoiceRecord['paymentMethod'],
      cardLast4: r.card_last4 ? String(r.card_last4) : undefined,
      status: 'settled',
      referenceCode: String(r.reference_code),
      createdAt: String(r.created_at),
    }));
  },

  insertFinancingContract(contract: FinancingContract): void {
    db.prepare(
      `INSERT INTO financing_contracts (
         id, user_id, plan_id, plan_name, principal_usd, down_payment_usd, financed_amount_usd,
         term_months, apr_percent, monthly_installment_usd, total_payable_usd,
         paid_installments, remaining_balance_usd, status, schedule_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      contract.id,
      contract.userId,
      contract.planId,
      contract.planName,
      contract.principalUsd,
      contract.downPaymentUsd,
      contract.financedAmountUsd,
      contract.termMonths,
      contract.aprPercent,
      contract.monthlyInstallmentUsd,
      contract.totalPayableUsd,
      contract.paidInstallments,
      contract.remainingBalanceUsd,
      contract.status,
      JSON.stringify(contract.schedule),
      contract.createdAt
    );
  },

  getContractsForUser(userId: string): FinancingContract[] {
    const rows = db
      .prepare('SELECT * FROM financing_contracts WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map(mapContract);
  },

  findContractByIdAndUser(id: string, userId: string): FinancingContract | undefined {
    const row = db
      .prepare('SELECT * FROM financing_contracts WHERE id = ? AND user_id = ?')
      .get(id, userId) as Record<string, unknown> | undefined;
    return row ? mapContract(row) : undefined;
  },

  updateContractPayment(contract: FinancingContract): void {
    db.prepare(
      `UPDATE financing_contracts
       SET paid_installments = ?, remaining_balance_usd = ?, status = ?, schedule_json = ?
       WHERE id = ?`
    ).run(
      contract.paidInstallments,
      contract.remainingBalanceUsd,
      contract.status,
      JSON.stringify(contract.schedule),
      contract.id
    );
  },

  insertKafkaEvent(evt: KafkaDomainEvent): void {
    db.prepare(
      `INSERT OR IGNORE INTO kafka_events (id, topic, agg_key, event_type, service, summary, trace_id, client_interface, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      evt.id,
      evt.topic,
      evt.key,
      evt.eventType,
      evt.service,
      evt.summary,
      evt.traceId || '',
      evt.clientInterface || 'web-cinema',
      evt.timestamp
    );
  },

  getRecentKafkaEvents(limit = 30): KafkaDomainEvent[] {
    const rows = db
      .prepare('SELECT * FROM kafka_events ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      topic: String(r.topic),
      key: String(r.agg_key),
      eventType: String(r.event_type),
      service: String(r.service),
      summary: String(r.summary),
      traceId: String(r.trace_id || ''),
      clientInterface: String(r.client_interface || 'web-cinema'),
      timestamp: String(r.timestamp),
    }));
  },

  insertSecurityLog(entry: SecurityAuditEntry): void {
    db.prepare(
      `INSERT INTO security_audit_logs (id, correlation_id, trace_id, client_interface, event_type, user_id, outcome, detail, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      entry.id,
      entry.correlationId,
      entry.traceId,
      entry.clientInterface,
      entry.eventType,
      entry.userId,
      entry.outcome,
      entry.detail,
      entry.timestamp
    );
  },

  getRecentSecurityLogs(limit = 30): SecurityAuditEntry[] {
    const rows = db
      .prepare('SELECT * FROM security_audit_logs ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      correlationId: String(r.correlation_id),
      traceId: String(r.trace_id || ''),
      clientInterface: String(r.client_interface || 'web-cinema'),
      eventType: String(r.event_type),
      userId: r.user_id ? String(r.user_id) : null,
      outcome: String(r.outcome) as 'SUCCESS' | 'DENIED',
      detail: String(r.detail),
      timestamp: String(r.timestamp),
    }));
  },

  getIdempotency(key: string): { status: number; body: unknown } | null {
    const row = db
      .prepare('SELECT status, body_json FROM idempotency_keys WHERE idemp_key = ?')
      .get(key) as { status: number; body_json: string } | undefined;
    if (!row) return null;
    return { status: row.status, body: JSON.parse(row.body_json) };
  },

  setIdempotency(key: string, status: number, body: unknown): void {
    db.prepare(
      `INSERT OR REPLACE INTO idempotency_keys (idemp_key, status, body_json, created_at)
       VALUES (?, ?, ?, ?)`
    ).run(key, status, JSON.stringify(body), new Date().toISOString());
  },

  async saveOidcState(state: string, data: PendingOidcState): Promise<void> {
    if (redisClient && redisConnected) {
      await redisClient
        .setex(`meridian:oidc:state:${state}`, 600, JSON.stringify(data))
        .catch(() => {});
    }
    db.prepare(
      `INSERT OR REPLACE INTO oidc_pending_states (state, code_verifier, nonce, redirect_uri, expires_at_ms)
       VALUES (?, ?, ?, ?, ?)`
    ).run(state, data.codeVerifier, data.nonce, data.redirectUri, data.expiresAtMs);
  },

  async consumeOidcState(state: string): Promise<PendingOidcState | null> {
    if (redisClient && redisConnected) {
      const val = await redisClient.getdel(`meridian:oidc:state:${state}`).catch(() => null);
      if (val) {
        db.prepare('DELETE FROM oidc_pending_states WHERE state = ?').run(state);
        return JSON.parse(val) as PendingOidcState;
      }
    }
    const row = db
      .prepare('SELECT * FROM oidc_pending_states WHERE state = ?')
      .get(state) as Record<string, unknown> | undefined;
    db.prepare('DELETE FROM oidc_pending_states WHERE state = ?').run(state);
    if (!row) return null;
    return {
      codeVerifier: String(row.code_verifier),
      nonce: String(row.nonce),
      redirectUri: String(row.redirect_uri),
      expiresAtMs: Number(row.expires_at_ms),
    };
  },

  async revokeToken(token: string, userId: string, expiresAtMs: number): Promise<void> {
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const ttlSec = Math.max(60, Math.ceil((expiresAtMs - Date.now()) / 1000));
    if (redisClient && redisConnected) {
      await redisClient.setex(`meridian:revoked:jwt:${hash}`, ttlSec, userId).catch(() => {});
    }
    db.prepare(
      `INSERT OR REPLACE INTO revoked_tokens (token_hash, user_id, expires_at_ms) VALUES (?, ?, ?)`
    ).run(hash, userId, expiresAtMs);
  },

  async isTokenRevoked(token: string): Promise<boolean> {
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    if (redisClient && redisConnected) {
      const exists = await redisClient.exists(`meridian:revoked:jwt:${hash}`).catch(() => 0);
      if (exists === 1) return true;
    }
    db.prepare('DELETE FROM revoked_tokens WHERE expires_at_ms < ?').run(Date.now());
    const row = db
      .prepare('SELECT 1 FROM revoked_tokens WHERE token_hash = ?')
      .get(hash);
    return Boolean(row);
  },

  insertDistributedTrace(trace: DistributedTraceRecord): void {
    db.prepare(
      `INSERT INTO distributed_traces (id, trace_id, correlation_id, client_interface, endpoint, total_ms, upstream_calls_json, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      trace.id,
      trace.traceId,
      trace.correlationId,
      trace.clientInterface,
      trace.endpoint,
      trace.totalMs,
      JSON.stringify(trace.upstreamCalls),
      trace.timestamp
    );
  },

  getRecentTraces(limit = 20): DistributedTraceRecord[] {
    const rows = db
      .prepare('SELECT * FROM distributed_traces ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      traceId: String(r.trace_id),
      correlationId: String(r.correlation_id),
      clientInterface: String(r.client_interface),
      endpoint: String(r.endpoint),
      totalMs: Number(r.total_ms),
      upstreamCalls: JSON.parse(String(r.upstream_calls_json || '[]')),
      timestamp: String(r.timestamp),
    }));
  },

  getTableCounts(): Record<string, number> {
    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) as cnt FROM ${table}`).get() as { cnt: number }).cnt;
    return {
      users: count('users'),
      profiles: count('household_profiles'),
      activeStreams: count('active_stream_sessions'),
      invoices: count('invoices'),
      financingContracts: count('financing_contracts'),
      kafkaEvents: count('kafka_events'),
      securityAuditLogs: count('security_audit_logs'),
      distributedTraces: count('distributed_traces'),
    };
  },

  async checkRateLimit(
    key: string,
    maxRequests: number,
    windowSec: number
  ): Promise<{ allowed: boolean; remaining: number }> {
    if (redisClient && redisConnected) {
      try {
        const redisKey = `meridian:ratelimit:${key}`;
        const count = await redisClient.incr(redisKey);
        if (count === 1) {
          await redisClient.expire(redisKey, windowSec);
        }
        return { allowed: count <= maxRequests, remaining: Math.max(0, maxRequests - count) };
      } catch {
        // Fallback below
      }
    }
    return { allowed: true, remaining: maxRequests };
  },
};
