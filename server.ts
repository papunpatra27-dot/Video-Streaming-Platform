try {
  await import('dotenv/config');
} catch {
  // Optional in container environments
}

import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { type Consumer, Kafka, type Producer, logLevel } from 'kafkajs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  type ActiveStreamSession,
  type BillingCycle,
  type ClientInterface,
  type DistributedTraceRecord,
  type EmiInstallment,
  type FinancingContract,
  type InvoiceRecord,
  type KafkaDomainEvent,
  type MaturityRating,
  type PlanTier,
  type StoredProfile,
  type StoredUser,
  dbStore,
  getPersistenceStatus,
  normalizeClientInterface,
} from './server/db.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Ephemeral fallback JWT secret if JWT_SECRET env var is unset (never hardcoded)
const JWT_SIGNING_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const OIDC_ISSUER_URL = (process.env.OIDC_ISSUER_URL || '').trim().replace(/\/+$/, '');
const OIDC_CLIENT_ID = (process.env.OIDC_CLIENT_ID || '').trim();
const OIDC_CLIENT_SECRET = (process.env.OIDC_CLIENT_SECRET || '').trim();
const OIDC_SCOPES = (process.env.OIDC_SCOPES || 'openid profile email').trim();
const APP_BASE_URL = (process.env.APP_URL || `http://localhost:${PORT}`).trim().replace(/\/+$/, '');
const KAFKA_BROKERS = (process.env.KAFKA_BOOTSTRAP_SERVERS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((b) => Boolean(b) && !b.includes('.svc.cluster.local'));

interface SubscriptionPlan {
  id: PlanTier;
  name: string;
  audienceLabel: string;
  tagline: string;
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  maxConcurrentStreams: number;
  maxResolution: string;
  adsLabel: string;
  financeAccess: string;
  offlineDownloads: string;
  emiEligible: boolean;
  highlights: string[];
}

const PLANS: SubscriptionPlan[] = [
  {
    id: 'free',
    name: 'Free Ad-Supported',
    audienceLabel: 'For casual viewers',
    tagline: 'Instant access to market briefings, selected documentaries, and free cinema.',
    monthlyPriceUsd: 0,
    annualPriceUsd: 0,
    maxConcurrentStreams: 1,
    maxResolution: '720p HD',
    adsLabel: 'Light pre-roll ads',
    financeAccess: 'Daily market briefs',
    offlineDownloads: 'Not included',
    emiEligible: false,
    highlights: [
      '1 concurrent stream',
      '720p adaptive playback',
      'Free cinema & daily market opens',
      'Up to 2 household profiles',
    ],
  },
  {
    id: 'plus',
    name: 'Plus Standard',
    audienceLabel: 'For everyday households',
    tagline: 'Ad-free cinema, full 1080p catalog, and dual-screen concurrent streaming.',
    monthlyPriceUsd: 12,
    annualPriceUsd: 115,
    maxConcurrentStreams: 2,
    maxResolution: '1080p Full HD',
    adsLabel: 'Ad-free cinema',
    financeAccess: 'Full documentaries & earnings',
    offlineDownloads: '15 titles',
    emiEligible: true,
    highlights: [
      '2 simultaneous streams',
      '1080p Full HD + Dolby Audio',
      '3-month 0% APR annual financing',
      'Up to 4 household profiles',
    ],
  },
  {
    id: 'premier',
    name: 'Premier 4K + Wealth',
    audienceLabel: 'For families & finance teams',
    tagline: '4K HDR Dolby Vision, 4 simultaneous streams, live sports, and institutional briefings.',
    monthlyPriceUsd: 24,
    annualPriceUsd: 228,
    maxConcurrentStreams: 4,
    maxResolution: '4K HDR Dolby Vision',
    adsLabel: 'Zero ads everywhere',
    financeAccess: 'All live macro & sports feeds',
    offlineDownloads: 'Unlimited devices',
    emiEligible: true,
    highlights: [
      '4 simultaneous 4K HDR streams',
      'Multi-stream broadcast workspace',
      '0% APR 3-mo or 6/12-mo EMI financing',
      'Up to 5 profiles with Kids PIN lock',
    ],
  },
];

const PLAN_RANK: Record<PlanTier, number> = {
  free: 0,
  plus: 1,
  premier: 2,
};

const MATURITY_RANK: Record<MaturityRating, number> = {
  U: 0,
  'PG-13': 1,
  R: 2,
};

const INTERFACE_DEFAULT_DEVICE: Record<ClientInterface, string> = {
  'web-cinema': 'Meridian Web Cinema',
  'mobile-ios': 'iPhone 16 Pro (iOS SDK)',
  'smart-tv': 'Living Room 4K Smart TV',
  'partner-api': 'Partner REST Client',
};

const INTERFACE_RATE_LIMIT: Record<ClientInterface, number> = {
  'web-cinema': 180,
  'mobile-ios': 140,
  'smart-tv': 100,
  'partner-api': 300,
};

const CATALOG = [
  {
    id: 'sovereign-capital',
    title: 'Sovereign Capital',
    subtitle: 'Season 2 · The Liquidity War',
    category: 'Finance & Markets',
    accessTier: 'free' as PlanTier,
    maturityRating: 'PG-13' as MaturityRating,
    durationMin: 58,
    releaseYear: 2026,
    maxResolution: '4K HDR' as const,
    audioFormat: 'Dolby Atmos',
    synopsis:
      'Inside a forty-eight-hour bond auction in Zurich and Manhattan where an unexpected sovereign downgrade threatens to freeze global overnight repo markets.',
    director: 'Nadia Vance',
    cast: ['Julian Mercer', 'Ananya Rao', 'Henrik Lindqvist'],
    imageUrl: '/src/assets/images/hero_sovereign_capital_1795866420033.jpg',
    visualTheme: { primary: '#0F172A', secondary: '#1E293B', accent: '#F59E0B', code: 'FIN-01' },
    chapters: [
      { timeSec: 0, label: 'Opening Bell · Zurich Desk' },
      { timeSec: 45, label: 'Treasury Auction Freeze' },
      { timeSec: 95, label: 'Emergency Swap Line' },
      { timeSec: 150, label: 'Closing Settlement' },
    ],
  },
  {
    id: 'silicon-empire',
    title: 'Silicon Empire',
    subtitle: 'Limited Docuseries · Fab 14',
    category: 'Tech & Sci-Fi',
    accessTier: 'free' as PlanTier,
    maturityRating: 'U' as MaturityRating,
    durationMin: 46,
    releaseYear: 2026,
    maxResolution: '4K HDR' as const,
    audioFormat: '5.1 Surround',
    synopsis:
      'Rare cleanroom access inside sub-2nm EUV lithography fabs powering AI clusters, exploring the thirty-billion-dollar supply chain behind every wafer.',
    director: 'Kenji Takahashi',
    cast: ['Dr. Maya Lin', 'Tomasz Kowalski'],
    imageUrl: '/src/assets/images/poster_silicon_empire_1795866419410.jpg',
    visualTheme: { primary: '#111827', secondary: '#1F2937', accent: '#38BDF8', code: 'DOC-02' },
    chapters: [
      { timeSec: 0, label: 'Cleanroom Protocol' },
      { timeSec: 40, label: 'EUV Mirror Alignment' },
      { timeSec: 90, label: 'Yield Curve Economics' },
    ],
  },
  {
    id: 'monsoon-ledger',
    title: 'The Monsoon Ledger',
    subtitle: 'Original Feature Film',
    category: 'Cinema',
    accessTier: 'plus' as PlanTier,
    maturityRating: 'PG-13' as MaturityRating,
    durationMin: 124,
    releaseYear: 2026,
    maxResolution: '4K HDR' as const,
    audioFormat: 'Dolby Atmos',
    synopsis:
      'An independent forensic auditor in Mumbai uncovers a shadow clearinghouse hidden inside maritime freight invoices hours before an IPO listing.',
    director: 'Vikramaditya Sen',
    cast: ['Kabir Malhotra', 'Meera Deshmukh', 'Rohan Kulkarni'],
    imageUrl: '/src/assets/images/poster_monsoon_ledger_1795866420684.jpg',
    visualTheme: { primary: '#1C1917', secondary: '#292524', accent: '#FB923C', code: 'CIN-03' },
    ppvPriceUsd: 4.99,
    chapters: [
      { timeSec: 0, label: 'Marine Drive Audit' },
      { timeSec: 50, label: 'Port Manifest 409' },
      { timeSec: 110, label: 'Exchange Floor Halt' },
    ],
  },
  {
    id: 'alpine-arbitrage',
    title: 'Alpine Arbitrage',
    subtitle: 'Original Thriller · 8 Episodes',
    category: 'Cinema',
    accessTier: 'premier' as PlanTier,
    maturityRating: 'R' as MaturityRating,
    durationMin: 64,
    releaseYear: 2026,
    maxResolution: '4K HDR' as const,
    audioFormat: 'Dolby Atmos',
    synopsis:
      'At a winter summit in Graubünden, three quantitative analysts discover their shared risk model is being gamed from inside their own private fund.',
    director: 'Lukas Meyer',
    cast: ['Clara Moreau', 'Matteo Conti', 'Soren Beck'],
    imageUrl: '/src/assets/images/poster_alpine_arbitrage_1795866421314.jpg',
    visualTheme: { primary: '#0F172A', secondary: '#1E293B', accent: '#E11D48', code: 'THR-04' },
    ppvPriceUsd: 5.99,
    chapters: [
      { timeSec: 0, label: 'Chalet Arrival' },
      { timeSec: 45, label: 'Latency Anomaly' },
      { timeSec: 100, label: 'Margin Call' },
    ],
  },
  {
    id: 'midnight-champions-live',
    title: 'Champions Floodlight Live',
    subtitle: 'Live Multi-Cam Broadcast',
    category: 'Live Sports',
    accessTier: 'premier' as PlanTier,
    maturityRating: 'U' as MaturityRating,
    durationMin: 110,
    releaseYear: 2026,
    maxResolution: '4K HDR' as const,
    audioFormat: 'Spatial Broadcast',
    synopsis:
      'Low-latency live stadium broadcast with tactical pitch telemetry, dual commentary feeds, and instant replay angles for multi-screen viewers.',
    director: 'Meridian Live Ops',
    cast: ['Main Broadcast Feed', 'Tactical Overhead Cam'],
    imageUrl: '/src/assets/images/poster_midnight_match_1795866421819.jpg',
    visualTheme: { primary: '#052E16', secondary: '#064E3B', accent: '#22C55E', code: 'LIVE-05' },
    isLive: true,
    ppvPriceUsd: 3.99,
    chapters: [
      { timeSec: 0, label: 'Pre-Match Lineups' },
      { timeSec: 35, label: 'First Half Tactical' },
      { timeSec: 80, label: 'Second Half Push' },
    ],
  },
  {
    id: 'orbital-freight',
    title: 'Orbital Freight 2042',
    subtitle: 'Hard Sci-Fi Series',
    category: 'Tech & Sci-Fi',
    accessTier: 'plus' as PlanTier,
    maturityRating: 'PG-13' as MaturityRating,
    durationMin: 52,
    releaseYear: 2026,
    maxResolution: '4K HDR' as const,
    audioFormat: 'Dolby Atmos',
    synopsis:
      'Commercial cargo pilots hauling rare-earth isotopes between cis-lunar transfer rings face an insurer buyout that cuts oxygen reserves to razor margins.',
    director: 'Elena Rostova',
    cast: ['Marcus Chen', 'Freya Lind', 'Devon Brooks'],
    imageUrl: '/src/assets/images/poster_orbital_freight_1795866421692.jpg',
    visualTheme: { primary: '#090D16', secondary: '#172554', accent: '#60A5FA', code: 'SCI-06' },
    chapters: [
      { timeSec: 0, label: 'Transfer Ring Approach' },
      { timeSec: 45, label: 'Docking Telemetry' },
      { timeSec: 90, label: 'Orbital Burn' },
    ],
  },
  {
    id: 'central-bank-briefing',
    title: 'Global Macro Opening Bell',
    subtitle: 'Free Daily Market Stream',
    category: 'Finance & Markets',
    accessTier: 'free' as PlanTier,
    maturityRating: 'U' as MaturityRating,
    durationMin: 35,
    releaseYear: 2026,
    maxResolution: '1080p' as const,
    audioFormat: 'Stereo PCM',
    synopsis:
      'Live morning briefing breaking down G10 central bank liquidity, Treasury yield curves, currency volatility, and earnings guidance.',
    director: 'Meridian Markets Desk',
    cast: ['Arjun Patel', 'Claire Bennett'],
    visualTheme: { primary: '#111827', secondary: '#1E293B', accent: '#10B981', code: 'MKT-07' },
    isLive: true,
    chapters: [
      { timeSec: 0, label: 'Asia & Europe Close' },
      { timeSec: 30, label: 'US Treasury Yields' },
      { timeSec: 65, label: 'FX & Commodities' },
    ],
  },
  {
    id: 'compound-interest-kids',
    title: 'The Mint & The Compass',
    subtitle: 'Youth Financial Story',
    category: 'Finance & Markets',
    accessTier: 'free' as PlanTier,
    maturityRating: 'U' as MaturityRating,
    durationMin: 28,
    releaseYear: 2026,
    maxResolution: '1080p' as const,
    audioFormat: 'Stereo PCM',
    synopsis:
      'An animated family adventure introducing young viewers to saving, trade routes, compounding, and building community workshops.',
    director: 'Sana Kapoor',
    cast: ['Voice Ensemble'],
    visualTheme: { primary: '#1E1B4B', secondary: '#312E81', accent: '#FBBF24', code: 'FAM-08' },
    chapters: [
      { timeSec: 0, label: 'The Harbor Market' },
      { timeSec: 35, label: 'First Ledger Book' },
      { timeSec: 70, label: 'Winter Fleet' },
    ],
  },
  {
    id: 'derivatives-anatomy',
    title: 'Anatomy of a Clearinghouse',
    subtitle: 'Premier Masterclass',
    category: 'Finance & Markets',
    accessTier: 'premier' as PlanTier,
    maturityRating: 'U' as MaturityRating,
    durationMin: 74,
    releaseYear: 2026,
    maxResolution: '4K HDR' as const,
    audioFormat: '5.1 Surround',
    synopsis:
      'Deep-dive documentary examining margin waterfalls, settlement finality, Kafka event ledgers, and real-time risk engines in modern exchanges.',
    director: 'David Okafor',
    cast: ['Prof. Hannah Cho', 'Martin Lindholm'],
    visualTheme: { primary: '#18181B', secondary: '#27272A', accent: '#F59E0B', code: 'FIN-09' },
    chapters: [
      { timeSec: 0, label: 'Order Matching' },
      { timeSec: 40, label: 'Intraday Margin' },
      { timeSec: 85, label: 'Default Waterfall' },
    ],
  },
  {
    id: 'grand-prix-telemetry',
    title: 'Apex Pit Wall Live',
    subtitle: 'Multi-Stream Telemetry Feed',
    category: 'Live Sports',
    accessTier: 'plus' as PlanTier,
    maturityRating: 'U' as MaturityRating,
    durationMin: 95,
    releaseYear: 2026,
    maxResolution: '4K HDR' as const,
    audioFormat: 'Spatial Broadcast',
    synopsis:
      'Real-time pit strategy channel with tire degradation curves, sector split timings, and live garage audio.',
    director: 'Meridian Motorsport',
    cast: ['Pit Wall Analysis', 'Onboard Telemetry'],
    visualTheme: { primary: '#1C1917', secondary: '#292524', accent: '#EF4444', code: 'SPT-10' },
    isLive: true,
    chapters: [
      { timeSec: 0, label: 'Formation Lap' },
      { timeSec: 45, label: 'Undercut Window' },
      { timeSec: 90, label: 'Final Stint' },
    ],
  },
];

const STREAM_TTL_MS = 45_000;

// Prometheus-compatible in-process metrics registry (plus Spring Actuator /actuator/prometheus in cluster)
const metrics = {
  startedAt: Date.now(),
  httpRequestsTotal: new Map<string, number>(),
  httpDurationSumMs: 0,
  httpDurationCount: 0,
  authAttempts: new Map<string, number>(),
  streamAuthorizations: new Map<string, number>(),
  billingTransactions: new Map<string, number>(),
  emiOriginations: new Map<string, number>(),
  workspaceFanouts: new Map<string, number>(),
};

function incMetric(map: Map<string, number>, key: string, by = 1) {
  map.set(key, (map.get(key) || 0) + by);
}

let kafkaProducer: Producer | null = null;
let kafkaConsumer: Consumer | null = null;
let kafkaConnected = false;

async function initKafkaBridge() {
  if (KAFKA_BROKERS.length === 0) return;
  try {
    const kafka = new Kafka({
      clientId: 'meridian-web-bff',
      brokers: KAFKA_BROKERS,
      connectionTimeout: 2500,
      requestTimeout: 4000,
      retry: { retries: 1 },
      logLevel: logLevel.NOTHING,
    });
    const producer = kafka.producer({ allowAutoTopicCreation: true });
    await producer.connect();
    kafkaProducer = producer;

    const consumer = kafka.consumer({ groupId: 'meridian-bff-stream-viewer' });
    await consumer.connect();
    await consumer.subscribe({
      topics: [
        'meridian.auth.events',
        'meridian.stream.events',
        'meridian.billing.events',
        'meridian.security.audit',
      ],
      fromBeginning: false,
    });
    await consumer.run({
      eachMessage: async ({ topic, partition, message }) => {
        const key = message.key?.toString() || 'system';
        const val = message.value?.toString() || '{}';
        try {
          const parsed = JSON.parse(val) as {
            eventType?: string;
            service?: string;
            summary?: string;
            traceId?: string;
            clientInterface?: string;
          };
          dbStore.insertKafkaEvent({
            id: `${topic}-${partition}-${message.offset}`,
            topic,
            key,
            eventType: parsed.eventType || `${topic}.event`,
            service: `${parsed.service || 'kafka-broker'} [p${partition}:${message.offset}]`,
            summary: parsed.summary || val,
            traceId: parsed.traceId || '',
            clientInterface: parsed.clientInterface || 'web-cinema',
            timestamp: new Date().toISOString(),
          });
        } catch {
          // Ignore malformed message
        }
      },
    });
    kafkaConsumer = consumer;
    kafkaConnected = true;
    console.log(JSON.stringify({ level: 'INFO', service: 'meridian-api-gateway', event: 'kafka.connected', brokers: KAFKA_BROKERS }));
  } catch {
    kafkaProducer = null;
    kafkaConsumer = null;
    kafkaConnected = false;
  }
}

void initKafkaBridge();

function emitKafkaEvent(
  topic: string,
  key: string,
  eventType: string,
  service: string,
  summary: string,
  traceId = '',
  clientInterface: string = 'web-cinema'
): KafkaDomainEvent {
  const evt: KafkaDomainEvent = {
    id: crypto.randomUUID(),
    topic,
    key,
    eventType,
    service: kafkaConnected ? `${service} (kafka-broker)` : service,
    summary,
    traceId,
    clientInterface,
    timestamp: new Date().toISOString(),
  };
  dbStore.insertKafkaEvent(evt);

  if (kafkaProducer && kafkaConnected) {
    void kafkaProducer
      .send({
        topic,
        messages: [
          {
            key,
            headers: {
              ...(traceId ? { traceId } : {}),
              clientInterface,
            },
            value: JSON.stringify({ eventType, service, summary, traceId, clientInterface, timestamp: evt.timestamp }),
          },
        ],
      })
      .catch(() => {});
  }
  return evt;
}

function logSecurityAudit(
  correlationId: string,
  traceId: string,
  clientInterface: string,
  eventType: string,
  userId: string | null,
  outcome: 'SUCCESS' | 'DENIED',
  detail: string
) {
  const entry = {
    id: crypto.randomUUID(),
    correlationId,
    traceId,
    clientInterface,
    eventType,
    userId,
    outcome,
    detail,
    timestamp: new Date().toISOString(),
  };
  dbStore.insertSecurityLog(entry);
  if (kafkaProducer && kafkaConnected) {
    void kafkaProducer
      .send({
        topic: 'meridian.security.audit',
        messages: [{ key: userId || correlationId, value: JSON.stringify(entry) }],
      })
      .catch(() => {});
  }
  console.log(
    JSON.stringify({
      level: outcome === 'DENIED' ? 'WARN' : 'INFO',
      service: 'meridian-api-gateway',
      traceId,
      correlationId,
      clientInterface,
      eventType,
      userId,
      outcome,
      detail,
      ts: entry.timestamp,
    })
  );
}

function assertSafeOidcUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('OIDC endpoint must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('OIDC endpoint host is not allowed.');
  }
  if (net.isIP(host)) {
    const parts = host.split('.').map(Number);
    if (
      parts[0] === 10 ||
      parts[0] === 127 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    ) {
      throw new Error('Private network IP addresses are blocked for OIDC discovery.');
    }
  }
  return parsed;
}

async function verifyOidcIdToken(
  idToken: string,
  jwksUri: string,
  expectedIssuer: string,
  expectedAudience: string,
  expectedNonce: string
): Promise<{ sub: string; email?: string; name?: string }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed OIDC ID token.');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    kid?: string;
    alg?: string;
  };
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    sub?: string;
    iss?: string;
    aud?: string | string[];
    exp?: number;
    nonce?: string;
    email?: string;
    name?: string;
  };

  if (!payload.sub) throw new Error('OIDC token missing sub.');
  if (payload.iss?.replace(/\/+$/, '') !== expectedIssuer.replace(/\/+$/, '')) {
    throw new Error('OIDC issuer mismatch.');
  }
  const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audList.includes(expectedAudience)) {
    throw new Error('OIDC audience mismatch.');
  }
  if (!payload.exp || Date.now() >= payload.exp * 1000) {
    throw new Error('OIDC token expired.');
  }
  if (payload.nonce !== expectedNonce) {
    throw new Error('OIDC nonce mismatch.');
  }

  const safeJwks = assertSafeOidcUrl(jwksUri);
  const jwksResp = await fetch(safeJwks.toString());
  if (!jwksResp.ok) throw new Error('Failed to fetch OIDC JWKS.');
  const { keys } = (await jwksResp.json()) as {
    keys?: Array<Record<string, unknown> & { kid?: string; alg?: string; kty?: string }>;
  };
  const jwk = keys?.find((k) => !header.kid || k.kid === header.kid);
  if (!jwk) throw new Error('Matching JWKS signing key not found.');

  const keyObj = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
  const alg = header.alg === 'ES256' ? 'SHA256' : header.alg === 'RS256' ? 'RSA-SHA256' : null;
  if (!alg) throw new Error(`Unsupported OIDC JWS algorithm: ${header.alg}`);

  const verified = crypto.verify(
    alg,
    Buffer.from(`${headerB64}.${payloadB64}`),
    keyObj,
    Buffer.from(sigB64, 'base64url')
  );
  if (!verified) throw new Error('OIDC ID token signature verification failed.');

  return { sub: payload.sub, email: payload.email, name: payload.name };
}

function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecret(secret: string, storedHash: string): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(secret, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function signJwt(payload: { sub: string; email: string; exp: number }): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', JWT_SIGNING_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyJwt(token: string): { sub: string; email: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', JWT_SIGNING_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      sub: string;
      email: string;
      exp: number;
    };
    if (!decoded.sub || !decoded.exp || Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

function sanitizeUser(u: StoredUser) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    planId: u.planId,
    billingCycle: u.billingCycle,
    ppvUnlockedIds: u.ppvUnlockedIds,
    createdAt: u.createdAt,
  };
}

function sanitizeProfile(p: StoredProfile) {
  return {
    id: p.id,
    userId: p.userId,
    name: p.name,
    avatarColor: p.avatarColor,
    isKids: p.isKids,
    maxMaturity: p.maxMaturity,
    hasPin: Boolean(p.pinHash),
  };
}

function luhnCheck(cardDigits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = cardDigits.length - 1; i >= 0; i--) {
    let digit = parseInt(cardDigits[i], 10);
    if (Number.isNaN(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return cardDigits.length >= 13 && cardDigits.length <= 19 && sum % 10 === 0;
}

function roundCents(val: number): number {
  return Math.round(val * 100) / 100;
}

function calculateEmiSchedule(
  principalUsd: number,
  downPaymentUsd: number,
  termMonths: 3 | 6 | 12
) {
  const aprPercent = termMonths === 3 ? 0 : termMonths === 6 ? 4.9 : 7.9;
  const financedAmountUsd = roundCents(Math.max(0, principalUsd - downPaymentUsd));
  const monthlyRate = aprPercent / 100 / 12;

  let monthlyInstallmentUsd = 0;
  if (monthlyRate === 0) {
    monthlyInstallmentUsd = roundCents(financedAmountUsd / termMonths);
  } else {
    const factor = Math.pow(1 + monthlyRate, termMonths);
    monthlyInstallmentUsd = roundCents(
      (financedAmountUsd * monthlyRate * factor) / (factor - 1)
    );
  }

  const schedule: EmiInstallment[] = [];
  let balance = financedAmountUsd;
  const now = new Date();

  for (let i = 1; i <= termMonths; i++) {
    const due = new Date(now.getFullYear(), now.getMonth() + i, now.getDate());
    const interest = roundCents(balance * monthlyRate);
    let principalPart = roundCents(monthlyInstallmentUsd - interest);
    let payment = monthlyInstallmentUsd;
    if (i === termMonths) {
      principalPart = roundCents(balance);
      payment = roundCents(principalPart + interest);
    }
    balance = roundCents(Math.max(0, balance - principalPart));
    schedule.push({
      installmentNumber: i,
      dueDate: due.toISOString().slice(0, 10),
      amountUsd: payment,
      principalPortion: principalPart,
      interestPortion: interest,
      status: 'upcoming',
    });
  }

  const totalPayableUsd = roundCents(
    downPaymentUsd + schedule.reduce((acc, row) => acc + row.amountUsd, 0)
  );

  return {
    aprPercent,
    financedAmountUsd,
    monthlyInstallmentUsd,
    totalPayableUsd,
    schedule,
  };
}

function ensureDefaultProfilesForUser(user: StoredUser): StoredProfile[] {
  const existing = dbStore.getProfilesForUser(user.id);
  if (existing.length > 0) return existing;

  const primary: StoredProfile = {
    id: crypto.randomUUID(),
    userId: user.id,
    name: user.name.split(' ')[0] || 'Primary',
    avatarColor: '#D97706',
    isKids: false,
    maxMaturity: 'R',
  };
  const kids: StoredProfile = {
    id: crypto.randomUUID(),
    userId: user.id,
    name: 'Kids',
    avatarColor: '#0284C7',
    isKids: true,
    maxMaturity: 'U',
  };
  dbStore.insertProfile(primary);
  dbStore.insertProfile(kids);
  return [primary, kids];
}

interface TracedRequest extends Request {
  traceId: string;
  spanId: string;
  correlationId: string;
  clientInterface: ClientInterface;
  authUser?: StoredUser;
  authToken?: string;
  authExp?: number;
}

function parseTraceContext(req: Request): { traceId: string; spanId: string } {
  const tp = String(req.headers.traceparent || '').trim();
  const m = tp.match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i);
  if (m) {
    return { traceId: m[1].toLowerCase(), spanId: crypto.randomBytes(8).toString('hex') };
  }
  const hdrTrace = String(req.headers['x-trace-id'] || '').trim();
  if (/^[0-9a-f]{16,32}$/i.test(hdrTrace)) {
    return { traceId: hdrTrace.toLowerCase(), spanId: crypto.randomBytes(8).toString('hex') };
  }
  return {
    traceId: crypto.randomBytes(16).toString('hex'),
    spanId: crypto.randomBytes(8).toString('hex'),
  };
}

async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const tReq = req as TracedRequest;
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    incMetric(metrics.authAttempts, `missing_${tReq.clientInterface}`);
    return res.status(401).json({
      error: 'Authentication required. Please sign in.',
      traceId: tReq.traceId,
      correlationId: tReq.correlationId,
    });
  }
  const token = authHeader.slice(7).trim();
  const claims = verifyJwt(token);
  if (!claims) {
    incMetric(metrics.authAttempts, `invalid_${tReq.clientInterface}`);
    return res.status(401).json({
      error: 'Session expired or invalid token. Please sign in again.',
      traceId: tReq.traceId,
      correlationId: tReq.correlationId,
    });
  }
  if (await dbStore.isTokenRevoked(token)) {
    incMetric(metrics.authAttempts, `revoked_${tReq.clientInterface}`);
    return res.status(401).json({
      error: 'Session token has been revoked. Please sign in again.',
      traceId: tReq.traceId,
      correlationId: tReq.correlationId,
    });
  }
  const user = dbStore.findUserById(claims.sub);
  if (!user) {
    return res.status(401).json({
      error: 'Account not found.',
      traceId: tReq.traceId,
      correlationId: tReq.correlationId,
    });
  }
  tReq.authUser = user;
  tReq.authToken = token;
  tReq.authExp = claims.exp;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // CORS + W3C Distributed Tracing + Multi-Interface + Metrics + Rate Limiting
  app.use('/api', async (req, res, next) => {
    const tReq = req as TracedRequest;
    const { traceId, spanId } = parseTraceContext(req);
    const correlationId = String(req.headers['x-correlation-id'] || crypto.randomUUID());
    const clientInterface = normalizeClientInterface(req.headers['x-client-interface']);

    tReq.traceId = traceId;
    tReq.spanId = spanId;
    tReq.correlationId = correlationId;
    tReq.clientInterface = clientInterface;

    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (origin && host) {
      try {
        const originUrl = new URL(origin);
        const hostName = String(host).split(',')[0].trim();
        if (originUrl.host === hostName) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
        }
      } catch {
        // Ignore malformed Origin
      }
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Idempotency-Key, X-Correlation-Id, X-Client-Interface, traceparent, X-Trace-Id'
    );
    res.setHeader('X-Trace-Id', traceId);
    res.setHeader('X-Span-Id', spanId);
    res.setHeader('X-Correlation-Id', correlationId);
    res.setHeader('X-Client-Interface', clientInterface);
    res.setHeader('traceparent', `00-${traceId}-${spanId}-01`);

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }

    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      metrics.httpDurationSumMs += ms;
      metrics.httpDurationCount += 1;
      const routeKey = `${req.method}|${req.path.replace(/\/[0-9a-f-]{16,}/gi, '/:id')}|${res.statusCode}|${clientInterface}`;
      incMetric(metrics.httpRequestsTotal, routeKey);
    });

    const ip = req.ip || 'unknown';
    const rl = await dbStore.checkRateLimit(
      `${clientInterface}:${ip}`,
      INTERFACE_RATE_LIMIT[clientInterface],
      60
    );
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    if (!rl.allowed) {
      return res.status(429).json({
        error: `Rate limit exceeded for interface ${clientInterface}.`,
        traceId,
        correlationId,
      });
    }

    next();
  });

  // Forward /api/* and /auth/oidc/* to Spring Cloud Gateway only if explicitly reachable
  const rawGatewayUrl = (process.env.SPRING_GATEWAY_URL || '').trim().replace(/\/+$/, '');
  let activeSpringGateway: string | null = null;
  if (rawGatewayUrl && !rawGatewayUrl.includes('.svc.cluster.local')) {
    activeSpringGateway = rawGatewayUrl;
  }

  if (activeSpringGateway) {
    app.use(['/api', '/auth/oidc'], async (req, res, next) => {
      const tReq = req as TracedRequest;
      try {
        const target = `${activeSpringGateway}${req.originalUrl}`;
        const forwardHeaders = new Headers();
        if (req.headers.authorization) forwardHeaders.set('Authorization', String(req.headers.authorization));
        if (req.headers['content-type']) forwardHeaders.set('Content-Type', String(req.headers['content-type']));
        if (req.headers['idempotency-key']) forwardHeaders.set('Idempotency-Key', String(req.headers['idempotency-key']));
        forwardHeaders.set('X-Correlation-Id', tReq.correlationId || crypto.randomUUID());
        forwardHeaders.set('X-Trace-Id', tReq.traceId || '');
        forwardHeaders.set('X-Client-Interface', tReq.clientInterface || 'web-cinema');

        const upstream = await fetch(target, {
          method: req.method,
          headers: forwardHeaders,
          body: ['GET', 'HEAD'].includes(req.method) ? undefined : JSON.stringify(req.body),
        });
        const text = await upstream.text();
        res.status(upstream.status);
        const ct = upstream.headers.get('content-type');
        if (ct) res.setHeader('Content-Type', ct);
        return res.send(text);
      } catch {
        next();
      }
    });
  }

  // Health & Infrastructure Status
  app.get('/api/health', (_req, res) => {
    const tReq = _req as TracedRequest;
    const persistence = getPersistenceStatus();
    const activeStreamsGlobal = dbStore.countActiveStreamsGlobal(STREAM_TTL_MS);
    res.json({
      ok: true,
      gateway: activeSpringGateway ? 'spring-cloud-gateway-proxied' : 'meridian-api-gateway',
      kafkaMode: kafkaConnected ? 'kafka-broker-connected' : 'sqlite-outbox-event-bus',
      databaseEngine: persistence.databaseEngine,
      redisMode: persistence.redisMode,
      oidcConfigured: Boolean(OIDC_ISSUER_URL && OIDC_CLIENT_ID && OIDC_CLIENT_SECRET),
      activeStreamsGlobal,
      clientInterface: tReq.clientInterface,
      traceId: tReq.traceId,
      services: ['auth-service', 'streaming-service', 'billing-financing-service'],
    });
  });

  // Prometheus text format endpoint + JSON telemetry snapshot for UI
  app.get('/api/metrics', (_req, res) => {
    const persistence = getPersistenceStatus();
    const counts = dbStore.getTableCounts();
    const avgMs =
      metrics.httpDurationCount > 0
        ? (metrics.httpDurationSumMs / metrics.httpDurationCount).toFixed(2)
        : '0.00';

    const lines: string[] = [
      '# HELP meridian_http_requests_total Total HTTP API requests by method, path, status, and client interface',
      '# TYPE meridian_http_requests_total counter',
    ];
    for (const [k, v] of metrics.httpRequestsTotal.entries()) {
      const [method, p, status, iface] = k.split('|');
      lines.push(
        `meridian_http_requests_total{method="${method}",path="${p}",status="${status}",interface="${iface}"} ${v}`
      );
    }
    lines.push(
      '# HELP meridian_http_request_duration_ms_avg Average HTTP API latency in milliseconds',
      '# TYPE meridian_http_request_duration_ms_avg gauge',
      `meridian_http_request_duration_ms_avg ${avgMs}`,
      '# HELP meridian_persistence_records Persisted SQL table record counts',
      '# TYPE meridian_persistence_records gauge',
      ...Object.entries(counts).map(([table, cnt]) => `meridian_persistence_records{table="${table}"} ${cnt}`),
      '# HELP meridian_stream_authorizations_total Total stream authorization decisions',
      '# TYPE meridian_stream_authorizations_total counter',
      ...Array.from(metrics.streamAuthorizations.entries()).map(([k, v]) => {
        const [outcome, iface] = k.split('|');
        return `meridian_stream_authorizations_total{outcome="${outcome}",interface="${iface}"} ${v}`;
      }),
      '# HELP meridian_billing_transactions_total Settled billing gateway transactions',
      '# TYPE meridian_billing_transactions_total counter',
      ...Array.from(metrics.billingTransactions.entries()).map(
        ([k, v]) => `meridian_billing_transactions_total{type="${k}"} ${v}`
      ),
      `meridian_info{database="${persistence.databaseEngine}",redis="${persistence.redisMode}",kafka="${kafkaConnected ? 'broker' : 'outbox'}"} 1`
    );
    res.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
  });

  app.get('/api/metrics/json', (_req, res) => {
    const persistence = getPersistenceStatus();
    const counts = dbStore.getTableCounts();
    const avgLatencyMs =
      metrics.httpDurationCount > 0
        ? Number((metrics.httpDurationSumMs / metrics.httpDurationCount).toFixed(2))
        : 0;
    const totalHttpRequests = Array.from(metrics.httpRequestsTotal.values()).reduce(
      (a, b) => a + b,
      0
    );
    res.json({
      uptimeSec: Math.round((Date.now() - metrics.startedAt) / 1000),
      totalHttpRequests,
      avgLatencyMs,
      persistence,
      kafkaMode: kafkaConnected ? 'kafka-broker-connected' : 'sqlite-outbox-event-bus',
      tableCounts: counts,
      streamAuthorizations: Object.fromEntries(metrics.streamAuthorizations.entries()),
      billingTransactions: Object.fromEntries(metrics.billingTransactions.entries()),
      authAttempts: Object.fromEntries(metrics.authAttempts.entries()),
      recentTraces: dbStore.getRecentTraces(15),
    });
  });

  app.get('/api/plans', (_req, res) => {
    res.json({ plans: PLANS });
  });

  app.get('/api/catalog', (_req, res) => {
    res.json({ titles: CATALOG, cache: 'sql-indexed' });
  });

  app.get('/api/events', (_req, res) => {
    res.json({
      events: dbStore.getRecentKafkaEvents(30),
      kafkaMode: kafkaConnected ? 'kafka-broker-connected' : 'sqlite-outbox-event-bus',
      topics: [
        { name: 'meridian.auth.events', partitions: 6 },
        { name: 'meridian.stream.events', partitions: 12 },
        { name: 'meridian.billing.events', partitions: 6 },
        { name: 'meridian.security.audit', partitions: 6 },
        { name: 'meridian.billing.events.dlq', partitions: 3 },
      ],
    });
  });

  app.get('/api/security-logs', (_req, res) => {
    res.json({ logs: dbStore.getRecentSecurityLogs(30) });
  });

  // OIDC SSO Configuration & Authorization Code + PKCE Flow
  app.get('/api/auth/oidc/config', (_req, res) => {
    res.json({
      configured: Boolean(OIDC_ISSUER_URL && OIDC_CLIENT_ID && OIDC_CLIENT_SECRET),
      issuerUri: OIDC_ISSUER_URL,
      callbackUrl: `${APP_BASE_URL}/auth/oidc/callback`,
    });
  });

  app.get('/api/auth/oidc/url', async (_req, res) => {
    if (!OIDC_ISSUER_URL || !OIDC_CLIENT_ID || !OIDC_CLIENT_SECRET) {
      return res.status(400).json({
        error:
          'External OIDC provider not configured yet. Set OIDC_ISSUER_URL, OIDC_CLIENT_ID, and OIDC_CLIENT_SECRET in environment secrets.',
        callbackUrl: `${APP_BASE_URL}/auth/oidc/callback`,
      });
    }
    try {
      const discoveryUrl = assertSafeOidcUrl(`${OIDC_ISSUER_URL}/.well-known/openid-configuration`);
      const metaRes = await fetch(discoveryUrl.toString());
      if (!metaRes.ok) {
        return res.status(502).json({ error: `OIDC discovery returned ${metaRes.status}` });
      }
      const meta = (await metaRes.json()) as { authorization_endpoint?: string };
      if (!meta.authorization_endpoint) {
        return res.status(502).json({ error: 'OIDC metadata missing authorization_endpoint.' });
      }
      assertSafeOidcUrl(meta.authorization_endpoint);

      const codeVerifier = crypto.randomBytes(32).toString('base64url');
      const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
      const state = crypto.randomUUID();
      const nonce = crypto.randomUUID();
      const redirectUri = `${APP_BASE_URL}/auth/oidc/callback`;

      await dbStore.saveOidcState(state, {
        codeVerifier,
        nonce,
        redirectUri,
        expiresAtMs: Date.now() + 10 * 60 * 1000,
      });

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: OIDC_CLIENT_ID,
        redirect_uri: redirectUri,
        scope: OIDC_SCOPES,
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });

      res.json({ url: `${meta.authorization_endpoint}?${params.toString()}`, callbackUrl: redirectUri });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'OIDC configuration error.' });
    }
  });

  app.get(['/auth/oidc/callback', '/auth/oidc/callback/'], async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthErr = typeof req.query.error === 'string' ? req.query.error : '';
    const traceId = crypto.randomBytes(16).toString('hex');

    const renderPopupError = (msg: string) =>
      `<!doctype html><html><body style="background:#0B0D11;color:#FCA5A5;font-family:sans-serif;padding:24px;"><p>${msg.replace(/[<>&]/g, '')}</p></body></html>`;

    if (oauthErr) {
      return res.status(400).send(renderPopupError(`OIDC sign-in cancelled: ${oauthErr}`));
    }
    const pending = state ? await dbStore.consumeOidcState(state) : null;
    if (!pending || Date.now() > pending.expiresAtMs || !code) {
      return res.status(400).send(renderPopupError('Invalid or expired OIDC login state.'));
    }

    try {
      const discoveryUrl = assertSafeOidcUrl(`${OIDC_ISSUER_URL}/.well-known/openid-configuration`);
      const meta = (await (await fetch(discoveryUrl.toString())).json()) as {
        token_endpoint?: string;
        jwks_uri?: string;
      };
      if (!meta.token_endpoint || !meta.jwks_uri) {
        return res.status(502).send(renderPopupError('Incomplete OIDC discovery metadata.'));
      }
      assertSafeOidcUrl(meta.token_endpoint);

      const tokenRes = await fetch(meta.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: pending.redirectUri,
          client_id: OIDC_CLIENT_ID,
          client_secret: OIDC_CLIENT_SECRET,
          code_verifier: pending.codeVerifier,
        }),
      });
      if (!tokenRes.ok) {
        logSecurityAudit(
          crypto.randomUUID(),
          traceId,
          'web-cinema',
          'auth.oidc.token_exchange_failed',
          null,
          'DENIED',
          `HTTP ${tokenRes.status}`
        );
        return res.status(401).send(renderPopupError('OIDC token exchange failed.'));
      }
      const tokenJson = (await tokenRes.json()) as { id_token?: string };
      if (!tokenJson.id_token) {
        return res.status(401).send(renderPopupError('OIDC response missing id_token.'));
      }

      const claims = await verifyOidcIdToken(
        tokenJson.id_token,
        meta.jwks_uri,
        OIDC_ISSUER_URL,
        OIDC_CLIENT_ID,
        pending.nonce
      );

      const cleanEmail = (claims.email || `${claims.sub}@oidc.meridian.local`).trim().toLowerCase();
      let user =
        dbStore.findUserByOidc(OIDC_ISSUER_URL, claims.sub) ||
        dbStore.findUserByEmail(cleanEmail);

      if (!user) {
        user = {
          id: crypto.randomUUID(),
          email: cleanEmail,
          name: (claims.name || cleanEmail.split('@')[0]).slice(0, 60),
          passwordHash: '',
          oidcProvider: OIDC_ISSUER_URL,
          oidcSubject: claims.sub,
          planId: 'free',
          billingCycle: 'monthly',
          ppvUnlockedIds: [],
          createdAt: new Date().toISOString(),
        };
        dbStore.insertUser(user);
      } else {
        dbStore.linkUserOidc(user.id, OIDC_ISSUER_URL, claims.sub);
      }
      const profiles = ensureDefaultProfilesForUser(user);

      const corrId = crypto.randomUUID();
      logSecurityAudit(
        corrId,
        traceId,
        'web-cinema',
        'auth.oidc.signed_in',
        user.id,
        'SUCCESS',
        `OIDC PKCE + JWKS verified (${OIDC_ISSUER_URL})`
      );
      emitKafkaEvent(
        'meridian.auth.events',
        user.id,
        'auth.oidc.signed_in',
        'auth-service',
        `OIDC SSO authenticated ${user.email}`,
        traceId,
        'web-cinema'
      );

      const token = signJwt({
        sub: user.id,
        email: user.email,
        exp: Date.now() + 24 * 60 * 60 * 1000,
      });

      const payloadJson = JSON.stringify({
        type: 'OIDC_AUTH_SUCCESS',
        auth: {
          token,
          user: sanitizeUser(user),
          profiles: profiles.map(sanitizeProfile),
        },
      }).replace(/</g, '\\u003c');

      res.send(`<!doctype html><html><body style="background:#0B0D11;color:#E2E8F0;font-family:sans-serif;padding:24px;">
        <p>OIDC authentication verified. Returning to Meridian...</p>
        <script>
          if (window.opener) {
            window.opener.postMessage(${payloadJson}, '*');
            window.close();
          } else {
            window.location.href = '/';
          }
        </script>
      </body></html>`);
    } catch (err) {
      logSecurityAudit(
        crypto.randomUUID(),
        traceId,
        'web-cinema',
        'auth.oidc.verification_failed',
        null,
        'DENIED',
        err instanceof Error ? err.message : 'OIDC failure'
      );
      res.status(401).send(renderPopupError('OIDC ID token verification failed.'));
    }
  });

  // Auth: Register
  app.post('/api/auth/register', (req, res) => {
    const tReq = req as TracedRequest;
    const { email, name, password } = req.body as {
      email?: string;
      name?: string;
      password?: string;
    };
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName = (name || '').trim();
    const rawPassword = password || '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (cleanName.length < 2 || cleanName.length > 60) {
      return res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    }
    if (rawPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    if (dbStore.findUserByEmail(cleanEmail)) {
      incMetric(metrics.authAttempts, `register_conflict_${tReq.clientInterface}`);
      logSecurityAudit(
        tReq.correlationId,
        tReq.traceId,
        tReq.clientInterface,
        'auth.register.conflict',
        null,
        'DENIED',
        `Duplicate email ${cleanEmail}`
      );
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const user: StoredUser = {
      id: crypto.randomUUID(),
      email: cleanEmail,
      name: cleanName,
      passwordHash: hashSecret(rawPassword),
      planId: 'free',
      billingCycle: 'monthly',
      ppvUnlockedIds: [],
      createdAt: new Date().toISOString(),
    };
    dbStore.insertUser(user);
    const profiles = ensureDefaultProfilesForUser(user);

    incMetric(metrics.authAttempts, `register_success_${tReq.clientInterface}`);
    logSecurityAudit(
      tReq.correlationId,
      tReq.traceId,
      tReq.clientInterface,
      'auth.user.registered',
      user.id,
      'SUCCESS',
      `Registered Free tier account (${cleanEmail}) via ${tReq.clientInterface}`
    );
    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.user.registered',
      'auth-service',
      `New account registered on Free tier (${cleanEmail})`,
      tReq.traceId,
      tReq.clientInterface
    );

    const token = signJwt({
      sub: user.id,
      email: user.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    });

    res.status(201).json({
      token,
      user: sanitizeUser(user),
      profiles: profiles.map(sanitizeProfile),
    });
  });

  // Auth: Sign In
  app.post('/api/auth/login', (req, res) => {
    const tReq = req as TracedRequest;
    const { email, password } = req.body as { email?: string; password?: string };
    const cleanEmail = (email || '').trim().toLowerCase();
    const rawPassword = password || '';

    const user = dbStore.findUserByEmail(cleanEmail);
    if (!user || !verifySecret(rawPassword, user.passwordHash)) {
      incMetric(metrics.authAttempts, `login_denied_${tReq.clientInterface}`);
      logSecurityAudit(
        tReq.correlationId,
        tReq.traceId,
        tReq.clientInterface,
        'auth.login.failed',
        user?.id ?? null,
        'DENIED',
        `Invalid credentials via ${tReq.clientInterface}`
      );
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    incMetric(metrics.authAttempts, `login_success_${tReq.clientInterface}`);
    logSecurityAudit(
      tReq.correlationId,
      tReq.traceId,
      tReq.clientInterface,
      'auth.user.signed_in',
      user.id,
      'SUCCESS',
      `JWT issued for ${user.planId} tier via ${tReq.clientInterface}`
    );

    const profiles = ensureDefaultProfilesForUser(user);
    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.user.signed_in',
      'auth-service',
      `JWT issued for ${user.email} (${user.planId.toUpperCase()} tier)`,
      tReq.traceId,
      tReq.clientInterface
    );

    const token = signJwt({
      sub: user.id,
      email: user.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    });

    res.json({
      token,
      user: sanitizeUser(user),
      profiles: profiles.map(sanitizeProfile),
    });
  });

  // Auth: Instant Preview Workspace Sign-In
  app.post('/api/auth/demo-session', (req, res) => {
    const tReq = req as TracedRequest;
    const { tier = 'free' } = (req.body || {}) as { tier?: PlanTier };
    const validTier: PlanTier = ['free', 'plus', 'premier'].includes(tier) ? tier : 'free';
    const demoEmail = `preview.${validTier}@meridian.local`;
    let user = dbStore.findUserByEmail(demoEmail);

    if (!user) {
      const displayName =
        validTier === 'premier'
          ? 'Aarav Mehta'
          : validTier === 'plus'
            ? 'Elena Vance'
            : 'Jordan Cole';
      user = {
        id: crypto.randomUUID(),
        email: demoEmail,
        name: displayName,
        passwordHash: hashSecret(crypto.randomBytes(24).toString('hex')),
        planId: validTier,
        billingCycle: validTier === 'premier' ? 'annual' : 'monthly',
        ppvUnlockedIds: [],
        createdAt: new Date().toISOString(),
      };
      dbStore.insertUser(user);
      ensureDefaultProfilesForUser(user);

      if (validTier !== 'free') {
        const planObj = PLANS.find((p) => p.id === validTier)!;
        const amount = validTier === 'premier' ? planObj.annualPriceUsd : planObj.monthlyPriceUsd;
        dbStore.insertInvoice({
          id: crypto.randomUUID(),
          userId: user.id,
          type: 'subscription',
          description: `${planObj.name} (${user.billingCycle})`,
          planId: validTier,
          amountUsd: amount,
          paymentMethod: 'card',
          cardLast4: '4242',
          status: 'settled',
          referenceCode: `MRD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          createdAt: new Date().toISOString(),
        });
      }
    }

    const profiles = ensureDefaultProfilesForUser(user);
    incMetric(metrics.authAttempts, `demo_${tReq.clientInterface}`);
    logSecurityAudit(
      tReq.correlationId,
      tReq.traceId,
      tReq.clientInterface,
      'auth.demo_session.started',
      user.id,
      'SUCCESS',
      `Preview session issued for ${user.planId.toUpperCase()} via ${tReq.clientInterface}`
    );
    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.demo_session.started',
      'auth-service',
      `Preview workspace authenticated as ${user.name} (${user.planId.toUpperCase()})`,
      tReq.traceId,
      tReq.clientInterface
    );

    const token = signJwt({
      sub: user.id,
      email: user.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    });

    res.json({
      token,
      user: sanitizeUser(user),
      profiles: profiles.map(sanitizeProfile),
    });
  });

  // Auth: Revoke JWT in Redis / SQLite Blocklist on Sign Out
  app.post('/api/auth/logout', requireAuth, async (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    if (tReq.authToken && tReq.authExp) {
      await dbStore.revokeToken(tReq.authToken, user.id, tReq.authExp);
    }
    incMetric(metrics.authAttempts, `logout_${tReq.clientInterface}`);
    logSecurityAudit(
      tReq.correlationId,
      tReq.traceId,
      tReq.clientInterface,
      'auth.user.logged_out',
      user.id,
      'SUCCESS',
      `JWT revoked in blocklist (${tReq.clientInterface})`
    );
    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.user.logged_out',
      'auth-service',
      `Revoked active session token for ${user.email}`,
      tReq.traceId,
      tReq.clientInterface
    );
    res.json({ revoked: true, traceId: tReq.traceId });
  });

  // Auth Service Snapshot
  app.get('/api/auth/me', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const profiles = ensureDefaultProfilesForUser(user).map(sanitizeProfile);
    const activeStreams = dbStore.getActiveStreamsForUser(user.id, STREAM_TTL_MS);
    const invoices = dbStore.getInvoicesForUser(user.id);
    const financingContracts = dbStore.getContractsForUser(user.id);

    res.json({
      user: sanitizeUser(user),
      profiles,
      activeStreams,
      invoices,
      financingContracts,
    });
  });

  // Streaming Service Snapshot (for Gateway Fan-Out BFF)
  app.get('/api/stream/sessions', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const activeStreams = dbStore.getActiveStreamsForUser(user.id, STREAM_TTL_MS);
    res.json({ activeStreams, clientInterface: tReq.clientInterface });
  });

  // Billing Service Ledger (for Gateway Fan-Out BFF)
  app.get('/api/billing/ledger', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    res.json({
      invoices: dbStore.getInvoicesForUser(user.id),
      financingContracts: dbStore.getContractsForUser(user.id),
    });
  });

  // Multi-Service Authenticated REST Fan-Out Aggregator (BFF Orchestrator)
  // Executes 3 parallel authenticated REST calls across Auth, Streaming, and Billing microservices
  app.get('/api/workspace/bootstrap', requireAuth, async (req, res) => {
    const tReq = req as TracedRequest;
    const token = tReq.authToken!;
    const baseUrl = `http://127.0.0.1:${PORT}`;
    const headers = {
      Authorization: `Bearer ${token}`,
      'X-Correlation-Id': tReq.correlationId,
      'X-Client-Interface': tReq.clientInterface,
      'X-Trace-Id': tReq.traceId,
      traceparent: `00-${tReq.traceId}-${tReq.spanId}-01`,
    };

    const timedFetch = async <T>(
      service: string,
      endpoint: string
    ): Promise<{ data: T; durationMs: number; status: string }> => {
      const startNs = process.hrtime.bigint();
      const resp = await fetch(`${baseUrl}${endpoint}`, { headers });
      const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1_000_000).toFixed(2));
      if (!resp.ok) {
        throw new Error(`${service} ${endpoint} returned ${resp.status}`);
      }
      const data = (await resp.json()) as T;
      return { data, durationMs, status: '200 OK' };
    };

    const totalStartNs = process.hrtime.bigint();
    const [authRes, streamRes, billingRes] = await Promise.all([
      timedFetch<{ user: ReturnType<typeof sanitizeUser>; profiles: ReturnType<typeof sanitizeProfile>[] }>(
        'auth-service',
        '/api/auth/me'
      ),
      timedFetch<{ activeStreams: ActiveStreamSession[] }>(
        'streaming-service',
        '/api/stream/sessions'
      ),
      timedFetch<{ invoices: InvoiceRecord[]; financingContracts: FinancingContract[] }>(
        'billing-financing-service',
        '/api/billing/ledger'
      ),
    ]);
    const totalMs = Number((Number(process.hrtime.bigint() - totalStartNs) / 1_000_000).toFixed(2));

    const upstreamCalls = [
      { service: 'auth-service', endpoint: '/api/auth/me', durationMs: authRes.durationMs, status: authRes.status },
      { service: 'streaming-service', endpoint: '/api/stream/sessions', durationMs: streamRes.durationMs, status: streamRes.status },
      { service: 'billing-financing-service', endpoint: '/api/billing/ledger', durationMs: billingRes.durationMs, status: billingRes.status },
    ];

    const traceRecord: DistributedTraceRecord = {
      id: crypto.randomUUID(),
      traceId: tReq.traceId,
      correlationId: tReq.correlationId,
      clientInterface: tReq.clientInterface,
      endpoint: '/api/workspace/bootstrap',
      totalMs,
      upstreamCalls,
      timestamp: new Date().toISOString(),
    };
    dbStore.insertDistributedTrace(traceRecord);
    incMetric(metrics.workspaceFanouts, tReq.clientInterface);

    res.json({
      traceId: tReq.traceId,
      correlationId: tReq.correlationId,
      clientInterface: tReq.clientInterface,
      fanoutDurationMs: totalMs,
      upstreamCalls,
      user: authRes.data.user,
      profiles: authRes.data.profiles,
      activeStreams: streamRes.data.activeStreams,
      invoices: billingRes.data.invoices,
      financingContracts: billingRes.data.financingContracts,
    });
  });

  // Profiles CRUD (Multi-User Household Profiles)
  app.post('/api/profiles', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const { name, isKids = false, maxMaturity = 'R', avatarColor = '#0284C7', pin } =
      req.body as {
        name?: string;
        isKids?: boolean;
        maxMaturity?: MaturityRating;
        avatarColor?: string;
        pin?: string;
      };

    const existing = dbStore.getProfilesForUser(user.id);
    const maxProfiles = user.planId === 'premier' ? 5 : user.planId === 'plus' ? 4 : 2;
    if (existing.length >= maxProfiles) {
      return res.status(403).json({
        error: `Your ${user.planId.toUpperCase()} plan allows up to ${maxProfiles} household profiles. Upgrade for more.`,
      });
    }

    const cleanName = (name || '').trim();
    if (cleanName.length < 1 || cleanName.length > 24) {
      return res.status(400).json({ error: 'Profile name must be 1–24 characters.' });
    }
    if (pin && !/^\d{4}$/.test(pin)) {
      return res.status(400).json({ error: 'Profile PIN must be exactly 4 digits.' });
    }

    const safeMaturity: MaturityRating = isKids
      ? 'U'
      : ['U', 'PG-13', 'R'].includes(maxMaturity)
        ? maxMaturity
        : 'R';

    const profile: StoredProfile = {
      id: crypto.randomUUID(),
      userId: user.id,
      name: cleanName,
      avatarColor: /^#[0-9a-fA-F]{6}$/.test(avatarColor) ? avatarColor : '#0284C7',
      isKids: Boolean(isKids),
      maxMaturity: safeMaturity,
      ...(pin ? { pinHash: hashSecret(pin) } : {}),
    };
    dbStore.insertProfile(profile);

    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.profile.created',
      'auth-service',
      `Created ${profile.isKids ? 'Kids' : 'Standard'} profile "${profile.name}"`,
      tReq.traceId,
      tReq.clientInterface
    );

    res.status(201).json({ profile: sanitizeProfile(profile) });
  });

  app.post('/api/profiles/:id/verify-pin', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const profile = dbStore.findProfileByIdAndUser(req.params.id, user.id);
    if (!profile) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    if (!profile.pinHash) {
      return res.json({ verified: true });
    }
    const { pin } = req.body as { pin?: string };
    if (!pin || !verifySecret(pin, profile.pinHash)) {
      return res.status(403).json({ error: 'Incorrect 4-digit profile PIN.' });
    }
    res.json({ verified: true });
  });

  app.delete('/api/profiles/:id', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const userProfiles = dbStore.getProfilesForUser(user.id);
    if (userProfiles.length <= 1) {
      return res.status(400).json({ error: 'At least one profile must remain on the account.' });
    }
    const target = userProfiles.find((p) => p.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    dbStore.deleteProfile(target.id, user.id);

    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.profile.removed',
      'auth-service',
      `Removed household profile "${target.name}"`,
      tReq.traceId,
      tReq.clientInterface
    );
    res.json({ ok: true });
  });

  // Streaming Authorization & Concurrent Stream Limiter (Redis ZSET + SQLite ACID)
  app.post('/api/stream/authorize', requireAuth, async (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const {
      titleId,
      profileId,
      deviceLabel,
      quality = 'Auto',
    } = req.body as {
      titleId?: string;
      profileId?: string;
      deviceLabel?: string;
      quality?: string;
    };

    const resolvedDevice =
      (deviceLabel && deviceLabel.trim()) || INTERFACE_DEFAULT_DEVICE[tReq.clientInterface];

    const title = CATALOG.find((t) => t.id === titleId);
    if (!title) {
      return res.status(404).json({ error: 'Title not found in catalog.' });
    }

    const profiles = ensureDefaultProfilesForUser(user);
    const profile = profiles.find((p) => p.id === profileId) || profiles[0];

    if (MATURITY_RANK[title.maturityRating] > MATURITY_RANK[profile.maxMaturity]) {
      incMetric(metrics.streamAuthorizations, `maturity_denied|${tReq.clientInterface}`);
      logSecurityAudit(
        tReq.correlationId,
        tReq.traceId,
        tReq.clientInterface,
        'stream.maturity.denied',
        user.id,
        'DENIED',
        `Blocked "${title.title}" (${title.maturityRating}) on profile "${profile.name}"`
      );
      return res.status(403).json({
        code: 'MATURITY_RESTRICTED',
        error: `"${title.title}" (${title.maturityRating}) is blocked on profile "${profile.name}" (max ${profile.maxMaturity}).`,
      });
    }

    const hasTierAccess = PLAN_RANK[user.planId] >= PLAN_RANK[title.accessTier];
    const hasPpvAccess = user.ppvUnlockedIds.includes(title.id);
    if (!hasTierAccess && !hasPpvAccess) {
      incMetric(metrics.streamAuthorizations, `tier_denied|${tReq.clientInterface}`);
      logSecurityAudit(
        tReq.correlationId,
        tReq.traceId,
        tReq.clientInterface,
        'stream.entitlement.denied',
        user.id,
        'DENIED',
        `Denied "${title.title}" (${title.accessTier}) for ${user.planId} tier`
      );
      emitKafkaEvent(
        'meridian.stream.events',
        user.id,
        'stream.entitlement.denied',
        'streaming-service',
        `Denied "${title.title}" (${title.accessTier.toUpperCase()}) for ${user.planId.toUpperCase()} account`,
        tReq.traceId,
        tReq.clientInterface
      );
      return res.status(403).json({
        code: 'TIER_REQUIRED',
        requiredTier: title.accessTier,
        ppvPriceUsd: title.ppvPriceUsd ?? null,
        error: `"${title.title}" requires the ${title.accessTier.toUpperCase()} plan${
          title.ppvPriceUsd ? ` or a $${title.ppvPriceUsd.toFixed(2)} single-title pass` : ''
        }.`,
      });
    }

    const userPlan = PLANS.find((p) => p.id === user.planId)!;
    const userStreams = dbStore.getActiveStreamsForUser(user.id, STREAM_TTL_MS);

    if (userStreams.length >= userPlan.maxConcurrentStreams) {
      incMetric(metrics.streamAuthorizations, `concurrency_denied|${tReq.clientInterface}`);
      logSecurityAudit(
        tReq.correlationId,
        tReq.traceId,
        tReq.clientInterface,
        'stream.concurrency.denied',
        user.id,
        'DENIED',
        `Slot limit reached (${userStreams.length}/${userPlan.maxConcurrentStreams}) on ${userPlan.name}`
      );
      emitKafkaEvent(
        'meridian.stream.events',
        user.id,
        'stream.concurrency.limit_reached',
        'streaming-service',
        `Blocked new stream on ${userPlan.name} (${userStreams.length}/${userPlan.maxConcurrentStreams} active slots)`,
        tReq.traceId,
        tReq.clientInterface
      );
      return res.status(409).json({
        code: 'CONCURRENCY_LIMIT_REACHED',
        maxStreams: userPlan.maxConcurrentStreams,
        activeStreams: userStreams,
        error: `Concurrent stream limit reached (${userStreams.length}/${userPlan.maxConcurrentStreams} active on ${userPlan.name}). End a stream or upgrade.`,
      });
    }

    const maxBitrate = user.planId === 'premier' ? 18.4 : user.planId === 'plus' ? 8.2 : 3.8;
    const effectiveQuality =
      user.planId === 'free' && (quality === '4K 2160p' || quality === '1080p')
        ? '720p'
        : user.planId === 'plus' && quality === '4K 2160p'
          ? '1080p'
          : quality;

    const sessionId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const session: ActiveStreamSession = {
      sessionId,
      userId: user.id,
      profileId: profile.id,
      profileName: profile.name,
      titleId: title.id,
      titleName: title.title,
      deviceLabel: resolvedDevice.slice(0, 48),
      clientInterface: tReq.clientInterface,
      quality: effectiveQuality,
      bitrateMbps: maxBitrate,
      startedAt: nowIso,
      lastHeartbeatAt: nowIso,
    };
    await dbStore.insertStreamSession(session, STREAM_TTL_MS);

    incMetric(metrics.streamAuthorizations, `authorized|${tReq.clientInterface}`);
    logSecurityAudit(
      tReq.correlationId,
      tReq.traceId,
      tReq.clientInterface,
      'stream.session.authorized',
      user.id,
      'SUCCESS',
      `Authorized "${title.title}" (${effectiveQuality}) [${userStreams.length + 1}/${userPlan.maxConcurrentStreams}]`
    );
    emitKafkaEvent(
      'meridian.stream.events',
      user.id,
      'stream.session.authorized',
      'streaming-service',
      `Authorized "${title.title}" (${effectiveQuality}) on ${session.deviceLabel} [${userStreams.length + 1}/${userPlan.maxConcurrentStreams} slots]`,
      tReq.traceId,
      tReq.clientInterface
    );

    const streamToken = crypto
      .createHmac('sha256', JWT_SIGNING_SECRET)
      .update(`${sessionId}:${user.id}:${title.id}`)
      .digest('hex');

    res.json({
      session,
      streamToken,
      activeCount: userStreams.length + 1,
      maxStreams: userPlan.maxConcurrentStreams,
    });
  });

  app.post('/api/stream/heartbeat', requireAuth, async (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const { sessionId, quality } = req.body as { sessionId?: string; quality?: string };
    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId required' });
    }
    const session = await dbStore.heartbeatStreamSession(sessionId, user.id, STREAM_TTL_MS, quality);
    if (!session) {
      return res.status(404).json({ error: 'Stream session expired or terminated.' });
    }
    res.json({ ok: true, session });
  });

  app.delete('/api/stream/sessions/:sessionId', requireAuth, async (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const removed = await dbStore.deleteStreamSession(req.params.sessionId, user.id);
    if (!removed) {
      return res.status(404).json({ error: 'Stream session not found.' });
    }
    emitKafkaEvent(
      'meridian.stream.events',
      user.id,
      'stream.session.released',
      'streaming-service',
      `Released stream slot for "${removed.titleName}" (${removed.deviceLabel})`,
      tReq.traceId,
      tReq.clientInterface
    );
    res.json({ ok: true });
  });

  // Signed HLS adaptive bitrate manifest (.m3u8) endpoint
  app.get('/api/stream/manifest/:titleId.m3u8', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const { titleId } = req.params;
    const { sessionId = '', token = '' } = req.query as { sessionId?: string; token?: string };
    const expected = crypto
      .createHmac('sha256', JWT_SIGNING_SECRET)
      .update(`${sessionId}:${user.id}:${titleId}`)
      .digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      logSecurityAudit(
        tReq.correlationId,
        tReq.traceId,
        tReq.clientInterface,
        'stream.manifest.denied',
        user.id,
        'DENIED',
        `Invalid HMAC signature for ${titleId}`
      );
      return res.status(403).type('text/plain').send('Invalid stream token signature');
    }
    const manifest = [
      '#EXTM3U',
      '#EXT-X-VERSION:6',
      user.planId === 'premier'
        ? `#EXT-X-STREAM-INF:BANDWIDTH=18400000,RESOLUTION=3840x2160\n/cdn/hls/${titleId}/2160p/index.m3u8`
        : null,
      user.planId !== 'free'
        ? `#EXT-X-STREAM-INF:BANDWIDTH=8200000,RESOLUTION=1920x1080\n/cdn/hls/${titleId}/1080p/index.m3u8`
        : null,
      `#EXT-X-STREAM-INF:BANDWIDTH=3800000,RESOLUTION=1280x720\n/cdn/hls/${titleId}/720p/index.m3u8`,
    ]
      .filter(Boolean)
      .join('\n');
    res.type('application/vnd.apple.mpegurl').send(manifest);
  });

  // Billing: EMI Financing Preview Calculator
  app.post('/api/billing/emi-preview', (req, res) => {
    const {
      planId = 'premier',
      downPaymentUsd = 28,
      termMonths = 6,
    } = req.body as {
      planId?: PlanTier;
      downPaymentUsd?: number;
      termMonths?: 3 | 6 | 12;
    };
    const plan = PLANS.find((p) => p.id === planId);
    if (!plan || !plan.emiEligible) {
      return res.status(400).json({ error: 'Selected plan is not eligible for EMI financing.' });
    }
    const validTerm: 3 | 6 | 12 = [3, 6, 12].includes(Number(termMonths))
      ? (Number(termMonths) as 3 | 6 | 12)
      : 6;
    const principalUsd = plan.annualPriceUsd;
    const safeDown = Math.min(
      Math.max(0, Number(downPaymentUsd) || 0),
      roundCents(principalUsd * 0.5)
    );
    const calc = calculateEmiSchedule(principalUsd, safeDown, validTerm);
    res.json({
      planId: plan.id,
      planName: plan.name,
      principalUsd,
      downPaymentUsd: safeDown,
      termMonths: validTerm,
      ...calc,
    });
  });

  // Billing: Direct Payment Gateway Checkout (Plan or PPV) with DB-backed Idempotency-Key
  app.post('/api/billing/checkout', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const idempKey = req.headers['idempotency-key']
      ? `checkout:${user.id}:${String(req.headers['idempotency-key'])}`
      : null;
    if (idempKey) {
      const cached = dbStore.getIdempotency(idempKey);
      if (cached) {
        logSecurityAudit(
          tReq.correlationId,
          tReq.traceId,
          tReq.clientInterface,
          'billing.checkout.idempotent_replay',
          user.id,
          'SUCCESS',
          'Replayed idempotent checkout response from SQL store'
        );
        return res.status(cached.status).json(cached.body);
      }
    }

    const {
      checkoutType = 'subscription',
      planId = 'premier',
      billingCycle = 'monthly',
      ppvTitleId,
      paymentMethod = 'card',
      cardNumber,
      cardExpiry,
      cardCvc,
      upiId,
    } = req.body as {
      checkoutType?: 'subscription' | 'ppv';
      planId?: PlanTier;
      billingCycle?: BillingCycle;
      ppvTitleId?: string;
      paymentMethod?: 'card' | 'upi';
      cardNumber?: string;
      cardExpiry?: string;
      cardCvc?: string;
      upiId?: string;
    };

    let cardLast4: string | undefined;
    if (paymentMethod === 'card') {
      const digits = (cardNumber || '').replace(/\D/g, '');
      if (!luhnCheck(digits)) {
        return res.status(400).json({ error: 'Invalid card number (failed Luhn verification).' });
      }
      if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test((cardExpiry || '').trim())) {
        return res.status(400).json({ error: 'Invalid card expiry (expected MM/YY).' });
      }
      if (!/^\d{3,4}$/.test((cardCvc || '').trim())) {
        return res.status(400).json({ error: 'Invalid security code (3–4 digits).' });
      }
      cardLast4 = digits.slice(-4);
    } else if (paymentMethod === 'upi') {
      if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test((upiId || '').trim())) {
        return res.status(400).json({ error: 'Invalid UPI / Instant Bank ID (e.g. name@okbank).' });
      }
    } else {
      return res.status(400).json({ error: 'Unsupported payment method.' });
    }

    if (checkoutType === 'ppv') {
      const title = CATALOG.find((t) => t.id === ppvTitleId);
      if (!title || !title.ppvPriceUsd) {
        return res.status(400).json({ error: 'Title is not available for single-title PPV purchase.' });
      }
      if (!user.ppvUnlockedIds.includes(title.id)) {
        user.ppvUnlockedIds.push(title.id);
      }
      dbStore.updateUserSubscription(user.id, user.planId, user.billingCycle, user.ppvUnlockedIds);

      const invoice: InvoiceRecord = {
        id: crypto.randomUUID(),
        userId: user.id,
        type: 'ppv',
        description: `Single-Title Cinema Pass · ${title.title}`,
        amountUsd: title.ppvPriceUsd,
        paymentMethod,
        cardLast4,
        status: 'settled',
        referenceCode: `GW-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        createdAt: new Date().toISOString(),
      };
      dbStore.insertInvoice(invoice);

      incMetric(metrics.billingTransactions, 'ppv');
      emitKafkaEvent(
        'meridian.billing.events',
        user.id,
        'billing.ppv.settled',
        'billing-financing-service',
        `Settled $${title.ppvPriceUsd.toFixed(2)} PPV unlock for "${title.title}" via ${paymentMethod.toUpperCase()}`,
        tReq.traceId,
        tReq.clientInterface
      );
      logSecurityAudit(
        tReq.correlationId,
        tReq.traceId,
        tReq.clientInterface,
        'billing.ppv.settled',
        user.id,
        'SUCCESS',
        `PPV unlock "${title.title}" ($${title.ppvPriceUsd.toFixed(2)})`
      );

      const ppvBody = { user: sanitizeUser(user), invoice };
      if (idempKey) {
        dbStore.setIdempotency(idempKey, 200, ppvBody);
      }
      return res.json(ppvBody);
    }

    const plan = PLANS.find((p) => p.id === planId);
    if (!plan) {
      return res.status(400).json({ error: 'Invalid subscription plan.' });
    }
    const safeCycle: BillingCycle = billingCycle === 'annual' ? 'annual' : 'monthly';
    const amountUsd = safeCycle === 'annual' ? plan.annualPriceUsd : plan.monthlyPriceUsd;

    user.planId = plan.id;
    user.billingCycle = safeCycle;
    dbStore.updateUserSubscription(user.id, user.planId, user.billingCycle, user.ppvUnlockedIds);

    const invoice: InvoiceRecord = {
      id: crypto.randomUUID(),
      userId: user.id,
      type: 'subscription',
      description: `${plan.name} (${safeCycle === 'annual' ? 'Annual' : 'Monthly'})`,
      planId: plan.id,
      amountUsd,
      paymentMethod,
      cardLast4,
      status: 'settled',
      referenceCode: `GW-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      createdAt: new Date().toISOString(),
    };
    if (amountUsd > 0) {
      dbStore.insertInvoice(invoice);
    }

    incMetric(metrics.billingTransactions, 'subscription');
    emitKafkaEvent(
      'meridian.billing.events',
      user.id,
      'billing.subscription.activated',
      'billing-financing-service',
      `Activated ${plan.name} ($${amountUsd.toFixed(2)} via ${paymentMethod.toUpperCase()})`,
      tReq.traceId,
      tReq.clientInterface
    );
    logSecurityAudit(
      tReq.correlationId,
      tReq.traceId,
      tReq.clientInterface,
      'billing.subscription.settled',
      user.id,
      'SUCCESS',
      `${plan.id} ($${amountUsd.toFixed(2)})`
    );

    const responseBody = {
      user: sanitizeUser(user),
      invoice: amountUsd > 0 ? invoice : null,
    };
    if (idempKey) {
      dbStore.setIdempotency(idempKey, 200, responseBody);
    }
    res.json(responseBody);
  });

  // Billing: Originate EMI / Split-Pay Financing Plan
  app.post('/api/billing/finance', requireAuth, (req, res) => {
    const tReq = req as TracedRequest;
    const user = tReq.authUser!;
    const idempKey = req.headers['idempotency-key']
      ? `emi:${user.id}:${String(req.headers['idempotency-key'])}`
      : null;
    if (idempKey) {
      const cached = dbStore.getIdempotency(idempKey);
      if (cached) {
        logSecurityAudit(
          tReq.correlationId,
          tReq.traceId,
          tReq.clientInterface,
          'billing.emi.idempotent_replay',
          user.id,
          'SUCCESS',
          'Replayed idempotent EMI contract'
        );
        return res.status(cached.status).json(cached.body);
      }
    }

    const {
      planId = 'premier',
      downPaymentUsd = 28,
      termMonths = 6,
      paymentMethod = 'card',
      cardNumber,
      cardExpiry,
      cardCvc,
      upiId,
    } = req.body as {
      planId?: PlanTier;
      downPaymentUsd?: number;
      termMonths?: 3 | 6 | 12;
      paymentMethod?: 'card' | 'upi';
      cardNumber?: string;
      cardExpiry?: string;
      cardCvc?: string;
      upiId?: string;
    };

    const plan = PLANS.find((p) => p.id === planId);
    if (!plan || !plan.emiEligible) {
      return res.status(400).json({ error: 'Selected plan does not support EMI financing.' });
    }

    let cardLast4: string | undefined;
    if (paymentMethod === 'card') {
      const digits = (cardNumber || '').replace(/\D/g, '');
      if (!luhnCheck(digits)) {
        return res.status(400).json({ error: 'Invalid card number for down payment authorization.' });
      }
      if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test((cardExpiry || '').trim())) {
        return res.status(400).json({ error: 'Invalid card expiry (MM/YY).' });
      }
      if (!/^\d{3,4}$/.test((cardCvc || '').trim())) {
        return res.status(400).json({ error: 'Invalid CVC (3–4 digits).' });
      }
      cardLast4 = digits.slice(-4);
    } else if (paymentMethod === 'upi') {
      if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test((upiId || '').trim())) {
        return res.status(400).json({ error: 'Invalid UPI ID for down payment.' });
      }
    } else {
      return res.status(400).json({ error: 'Invalid payment method.' });
    }

    const validTerm: 3 | 6 | 12 = [3, 6, 12].includes(Number(termMonths))
      ? (Number(termMonths) as 3 | 6 | 12)
      : 6;
    const principalUsd = plan.annualPriceUsd;
    const safeDown = roundCents(
      Math.min(Math.max(0, Number(downPaymentUsd) || 0), principalUsd * 0.5)
    );
    const calc = calculateEmiSchedule(principalUsd, safeDown, validTerm);

    const contract: FinancingContract = {
      id: crypto.randomUUID(),
      userId: user.id,
      planId: plan.id,
      planName: `${plan.name} (Annual)`,
      principalUsd,
      downPaymentUsd: safeDown,
      financedAmountUsd: calc.financedAmountUsd,
      termMonths: validTerm,
      aprPercent: calc.aprPercent,
      monthlyInstallmentUsd: calc.monthlyInstallmentUsd,
      totalPayableUsd: calc.totalPayableUsd,
      paidInstallments: 0,
      remainingBalanceUsd: calc.financedAmountUsd,
      status: 'active',
      schedule: calc.schedule,
      createdAt: new Date().toISOString(),
    };

    user.planId = plan.id;
    user.billingCycle = 'annual';
    dbStore.updateUserSubscription(user.id, user.planId, user.billingCycle, user.ppvUnlockedIds);
    dbStore.insertFinancingContract(contract);

    let downInvoice: InvoiceRecord | null = null;
    if (safeDown > 0) {
      downInvoice = {
        id: crypto.randomUUID(),
        userId: user.id,
        type: 'emi_downpayment',
        description: `EMI Down Payment · ${plan.name} (${validTerm}-mo @ ${calc.aprPercent}% APR)`,
        planId: plan.id,
        amountUsd: safeDown,
        paymentMethod,
        cardLast4,
        status: 'settled',
        referenceCode: `EMI-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        createdAt: new Date().toISOString(),
      };
      dbStore.insertInvoice(downInvoice);
    }

    incMetric(metrics.billingTransactions, 'emi_originated');
    incMetric(metrics.emiOriginations, plan.id);
    logSecurityAudit(
      tReq.correlationId,
      tReq.traceId,
      tReq.clientInterface,
      'billing.emi.originated',
      user.id,
      'SUCCESS',
      `Originated ${validTerm}-mo EMI ($${calc.monthlyInstallmentUsd.toFixed(2)}/mo @ ${calc.aprPercent}% APR)`
    );
    emitKafkaEvent(
      'meridian.billing.events',
      user.id,
      'billing.emi.originated',
      'billing-financing-service',
      `Originated ${validTerm}-mo EMI ($${calc.monthlyInstallmentUsd.toFixed(2)}/mo @ ${calc.aprPercent}% APR) for ${plan.name}`,
      tReq.traceId,
      tReq.clientInterface
    );

    const emiBody = {
      user: sanitizeUser(user),
      contract,
      invoice: downInvoice,
    };
    if (idempKey) {
      dbStore.setIdempotency(idempKey, 201, emiBody);
    }
    res.status(201).json(emiBody);
  });

  // Billing: Payment Gateway Webhook Verification (HMAC-SHA256)
  app.post('/api/billing/webhooks/gateway', (req, res) => {
    const tReq = req as TracedRequest;
    const webhookSecret = (
      process.env.STRIPE_WEBHOOK_SECRET ||
      process.env.RAZORPAY_KEY_SECRET ||
      ''
    ).trim();
    if (!webhookSecret) {
      return res.status(503).json({ error: 'Gateway webhook secret is not configured.' });
    }
    const sig = String(req.headers['x-gateway-signature'] || '').trim();
    const rawPayload = JSON.stringify(req.body || {});
    const expected = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawPayload)
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sig, 'utf8');
    if (!sig || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      logSecurityAudit(
        tReq.correlationId,
        tReq.traceId,
        tReq.clientInterface,
        'billing.webhook.invalid_sig',
        null,
        'DENIED',
        'Invalid X-Gateway-Signature'
      );
      return res.status(403).json({ error: 'Invalid webhook signature.' });
    }
    const { eventType = 'payment_intent.succeeded', referenceCode = '' } = req.body as {
      eventType?: string;
      referenceCode?: string;
    };
    logSecurityAudit(
      tReq.correlationId,
      tReq.traceId,
      tReq.clientInterface,
      'billing.webhook.verified',
      null,
      'SUCCESS',
      `${eventType} ${referenceCode}`.trim()
    );
    emitKafkaEvent(
      'meridian.billing.events',
      referenceCode || tReq.correlationId,
      'billing.webhook.verified',
      'billing-financing-service',
      `Verified gateway webhook ${eventType} ${referenceCode}`.trim(),
      tReq.traceId,
      tReq.clientInterface
    );
    res.json({ received: true });
  });

  // Billing: Pay Next EMI Installment
  app.post(
    '/api/billing/finance/:contractId/pay-installment',
    requireAuth,
    (req, res) => {
      const tReq = req as TracedRequest;
      const user = tReq.authUser!;
      const contract = dbStore.findContractByIdAndUser(req.params.contractId, user.id);
      if (!contract) {
        return res.status(404).json({ error: 'Financing contract not found.' });
      }
      const nextRow = contract.schedule.find((r) => r.status === 'upcoming');
      if (!nextRow) {
        return res.status(400).json({ error: 'All installments on this contract are already paid.' });
      }

      nextRow.status = 'paid';
      contract.paidInstallments += 1;
      contract.remainingBalanceUsd = roundCents(
        Math.max(0, contract.remainingBalanceUsd - nextRow.principalPortion)
      );
      if (contract.paidInstallments >= contract.termMonths) {
        contract.remainingBalanceUsd = 0;
        contract.status = 'settled';
      }
      dbStore.updateContractPayment(contract);

      const invoice: InvoiceRecord = {
        id: crypto.randomUUID(),
        userId: user.id,
        type: 'emi_installment',
        description: `EMI Installment ${nextRow.installmentNumber}/${contract.termMonths} · ${contract.planName}`,
        planId: contract.planId,
        amountUsd: nextRow.amountUsd,
        paymentMethod: 'emi_financing',
        status: 'settled',
        referenceCode: `EMI-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        createdAt: new Date().toISOString(),
      };
      dbStore.insertInvoice(invoice);

      incMetric(metrics.billingTransactions, 'emi_installment');
      emitKafkaEvent(
        'meridian.billing.events',
        user.id,
        'billing.emi.installment_settled',
        'billing-financing-service',
        `Settled EMI #${nextRow.installmentNumber}/${contract.termMonths} ($${nextRow.amountUsd.toFixed(2)}) · Remaining $${contract.remainingBalanceUsd.toFixed(2)}`,
        tReq.traceId,
        tReq.clientInterface
      );

      res.json({ contract, invoice });
    }
  );

  // Global Centralized Express Error Middleware (never exposes stack traces)
  app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const tReq = req as Partial<TracedRequest>;
    const msg = err instanceof Error ? err.message : 'Unexpected server error.';
    console.error(
      JSON.stringify({
        level: 'ERROR',
        service: 'meridian-api-gateway',
        traceId: tReq.traceId || '',
        correlationId: tReq.correlationId || '',
        clientInterface: tReq.clientInterface || 'web-cinema',
        path: req.originalUrl,
        error: msg,
      })
    );
    res.status(500).json({
      error: 'Internal gateway processing error.',
      code: 'INTERNAL_ERROR',
      traceId: tReq.traceId || '',
      correlationId: tReq.correlationId || '',
    });
  });

  if (!isProduction) {
    // HMR & WebSockets are explicitly disabled in this environment; serve a clean ESM
    // client stub before vite.middlewares so Vite 8 never opens a failing ws://:24678 socket.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian gateway listening on http://localhost:${PORT}`);
  });
  return server;
}

startServer().catch((err) => {
  console.error('Failed to start Meridian server:', err);
  process.exit(1);
});
