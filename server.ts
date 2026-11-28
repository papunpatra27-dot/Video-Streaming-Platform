try {
  await import('dotenv/config');
} catch {
  // Optional in container environments
}

import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Ephemeral fallback JWT secret if JWT_SECRET env var is unset (never hardcoded)
const JWT_SIGNING_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

type PlanTier = 'free' | 'plus' | 'premier';
type BillingCycle = 'monthly' | 'annual';
type MaturityRating = 'U' | 'PG-13' | 'R';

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

interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  planId: PlanTier;
  billingCycle: BillingCycle;
  ppvUnlockedIds: string[];
  createdAt: string;
}

interface StoredProfile {
  id: string;
  userId: string;
  name: string;
  avatarColor: string;
  isKids: boolean;
  maxMaturity: MaturityRating;
  pinHash?: string;
}

interface ActiveStreamSession {
  sessionId: string;
  userId: string;
  profileId: string;
  profileName: string;
  titleId: string;
  titleName: string;
  deviceLabel: string;
  quality: string;
  bitrateMbps: number;
  startedAt: string;
  lastHeartbeatAt: string;
}

interface InvoiceRecord {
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

interface EmiInstallment {
  installmentNumber: number;
  dueDate: string;
  amountUsd: number;
  principalPortion: number;
  interestPortion: number;
  status: 'paid' | 'upcoming';
}

interface FinancingContract {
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

interface KafkaDomainEvent {
  id: string;
  topic: string;
  key: string;
  eventType: string;
  service: string;
  summary: string;
  timestamp: string;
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
    visualTheme: {
      primary: '#0F172A',
      secondary: '#1E293B',
      accent: '#F59E0B',
      code: 'FIN-01',
    },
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
    visualTheme: {
      primary: '#111827',
      secondary: '#1F2937',
      accent: '#38BDF8',
      code: 'DOC-02',
    },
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
    visualTheme: {
      primary: '#1C1917',
      secondary: '#292524',
      accent: '#FB923C',
      code: 'CIN-03',
    },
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
    visualTheme: {
      primary: '#0F172A',
      secondary: '#1E293B',
      accent: '#E11D48',
      code: 'THR-04',
    },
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
    visualTheme: {
      primary: '#052E16',
      secondary: '#064E3B',
      accent: '#22C55E',
      code: 'LIVE-05',
    },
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
    visualTheme: {
      primary: '#090D16',
      secondary: '#172554',
      accent: '#60A5FA',
      code: 'SCI-06',
    },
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
    visualTheme: {
      primary: '#111827',
      secondary: '#1E293B',
      accent: '#10B981',
      code: 'MKT-07',
    },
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
    visualTheme: {
      primary: '#1E1B4B',
      secondary: '#312E81',
      accent: '#FBBF24',
      code: 'FAM-08',
    },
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
    visualTheme: {
      primary: '#18181B',
      secondary: '#27272A',
      accent: '#F59E0B',
      code: 'FIN-09',
    },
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
    visualTheme: {
      primary: '#1C1917',
      secondary: '#292524',
      accent: '#EF4444',
      code: 'SPT-10',
    },
    isLive: true,
    chapters: [
      { timeSec: 0, label: 'Formation Lap' },
      { timeSec: 45, label: 'Undercut Window' },
      { timeSec: 90, label: 'Final Stint' },
    ],
  },
];

// Persistence path in temp directory (avoids workspace clutter)
const STORE_PATH = path.join(os.tmpdir(), 'meridian-platform-store.json');

interface StoreData {
  users: StoredUser[];
  profiles: StoredProfile[];
  invoices: InvoiceRecord[];
  financingContracts: FinancingContract[];
  kafkaEvents: KafkaDomainEvent[];
}

function loadStore(): StoreData {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      return {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
        invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
        financingContracts: Array.isArray(parsed.financingContracts) ? parsed.financingContracts : [],
        kafkaEvents: Array.isArray(parsed.kafkaEvents) ? parsed.kafkaEvents : [],
      };
    }
  } catch {
    // Fall back to fresh store
  }
  return {
    users: [],
    profiles: [],
    invoices: [],
    financingContracts: [],
    kafkaEvents: [
      {
        id: crypto.randomUUID(),
        topic: 'meridian.k8s.gitops',
        key: 'eks-us-east-1',
        eventType: 'argocd.sync.healthy',
        service: 'argocd-controller',
        summary: 'Synced meridian-prod namespace (api-gateway, auth, streaming, billing) on AWS EKS',
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

const store: StoreData = loadStore();
const activeStreams = new Map<string, ActiveStreamSession>();
const STREAM_TTL_MS = 45_000;

function persistStore(): void {
  try {
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_PATH);
  } catch (err) {
    console.warn('Persist warning:', err);
  }
}

function emitKafkaEvent(
  topic: string,
  key: string,
  eventType: string,
  service: string,
  summary: string
): KafkaDomainEvent {
  const evt: KafkaDomainEvent = {
    id: crypto.randomUUID(),
    topic,
    key,
    eventType,
    service,
    summary,
    timestamp: new Date().toISOString(),
  };
  store.kafkaEvents.unshift(evt);
  if (store.kafkaEvents.length > 80) {
    store.kafkaEvents.length = 80;
  }
  persistStore();
  return evt;
}

interface SecurityAuditEntry {
  id: string;
  correlationId: string;
  eventType: string;
  userId: string | null;
  outcome: 'SUCCESS' | 'DENIED';
  detail: string;
  timestamp: string;
}

const securityAuditLogs: SecurityAuditEntry[] = [];
const idempotencyCache = new Map<string, { status: number; body: unknown }>();

function logSecurityAudit(
  correlationId: string,
  eventType: string,
  userId: string | null,
  outcome: 'SUCCESS' | 'DENIED',
  detail: string
) {
  const entry: SecurityAuditEntry = {
    id: crypto.randomUUID(),
    correlationId,
    eventType,
    userId,
    outcome,
    detail,
    timestamp: new Date().toISOString(),
  };
  securityAuditLogs.unshift(entry);
  if (securityAuditLogs.length > 80) {
    securityAuditLogs.length = 80;
  }
  console.log(
    JSON.stringify({
      level: outcome === 'DENIED' ? 'WARN' : 'INFO',
      service: 'meridian-api-gateway',
      correlationId,
      eventType,
      userId,
      outcome,
      detail,
      ts: entry.timestamp,
    })
  );
}

function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecret(secret: string, storedHash: string): boolean {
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

function pruneExpiredStreams(): void {
  const now = Date.now();
  for (const [id, session] of activeStreams.entries()) {
    if (now - new Date(session.lastHeartbeatAt).getTime() > STREAM_TTL_MS) {
      activeStreams.delete(id);
    }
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
  const existing = store.profiles.filter((p) => p.userId === user.id);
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
  store.profiles.push(primary, kids);
  persistStore();
  return [primary, kids];
}

interface AuthedRequest extends Request {
  authUser?: StoredUser;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  const token = authHeader.slice(7).trim();
  const claims = verifyJwt(token);
  if (!claims) {
    return res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
  }
  const user = store.users.find((u) => u.id === claims.sub);
  if (!user) {
    return res.status(401).json({ error: 'Account not found.' });
  }
  req.authUser = user;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Same-origin / explicit origin CORS guard (no wildcard '*' on authenticated APIs)
  app.use('/api', (req, res, next) => {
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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key, X-Correlation-Id');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  // Forward /api/* to Spring Cloud Gateway when running in full Spring Boot / EKS / Docker Compose mode
  const springGatewayUrl = (process.env.SPRING_GATEWAY_URL || '').trim().replace(/\/+$/, '');
  if (springGatewayUrl) {
    app.use('/api', async (req, res, next) => {
      try {
        const target = `${springGatewayUrl}${req.originalUrl}`;
        const forwardHeaders = new Headers();
        if (req.headers.authorization) forwardHeaders.set('Authorization', String(req.headers.authorization));
        if (req.headers['content-type']) forwardHeaders.set('Content-Type', String(req.headers['content-type']));
        if (req.headers['idempotency-key']) forwardHeaders.set('Idempotency-Key', String(req.headers['idempotency-key']));
        forwardHeaders.set('X-Correlation-Id', String(req.headers['x-correlation-id'] || crypto.randomUUID()));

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

  // Public health & plans & catalog
  app.get('/api/health', (_req, res) => {
    pruneExpiredStreams();
    res.json({
      ok: true,
      gateway: springGatewayUrl ? 'spring-cloud-gateway-proxied' : 'meridian-api-gateway',
      activeStreamsGlobal: activeStreams.size,
      services: ['auth-service', 'streaming-service', 'billing-financing-service'],
    });
  });

  app.get('/api/plans', (_req, res) => {
    res.json({ plans: PLANS });
  });

  app.get('/api/catalog', (_req, res) => {
    res.json({ titles: CATALOG });
  });

  app.get('/api/events', (_req, res) => {
    res.json({ events: store.kafkaEvents.slice(0, 30) });
  });

  app.get('/api/security-logs', (_req, res) => {
    res.json({ logs: securityAuditLogs.slice(0, 30) });
  });

  // Auth: Register
  app.post('/api/auth/register', (req, res) => {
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
    if (store.users.some((u) => u.email === cleanEmail)) {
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
    store.users.push(user);
    const profiles = ensureDefaultProfilesForUser(user);
    persistStore();

    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.user.registered',
      'auth-service',
      `New account registered on Free tier (${cleanEmail})`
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
    const { email, password } = req.body as { email?: string; password?: string };
    const cleanEmail = (email || '').trim().toLowerCase();
    const rawPassword = password || '';

    const user = store.users.find((u) => u.email === cleanEmail);
    const corrId = String(req.headers['x-correlation-id'] || crypto.randomUUID());
    if (!user || !verifySecret(rawPassword, user.passwordHash)) {
      logSecurityAudit(corrId, 'auth.login.failed', user?.id ?? null, 'DENIED', 'Invalid credentials');
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    logSecurityAudit(corrId, 'auth.user.signed_in', user.id, 'SUCCESS', `JWT issued for ${user.planId} tier`);

    const profiles = ensureDefaultProfilesForUser(user);
    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.user.signed_in',
      'auth-service',
      `JWT issued for ${user.email} (${user.planId.toUpperCase()} tier)`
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

  // Auth: Instant Preview Workspace Sign-In (creates/resumes evaluation session without static hardcoded passwords)
  app.post('/api/auth/demo-session', (req, res) => {
    const { tier = 'free' } = (req.body || {}) as { tier?: PlanTier };
    const validTier: PlanTier = ['free', 'plus', 'premier'].includes(tier) ? tier : 'free';
    const demoEmail = `preview.${validTier}@meridian.local`;
    let user = store.users.find((u) => u.email === demoEmail);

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
        // Unusable random hash since demo-session mints via preview endpoint only
        passwordHash: hashSecret(crypto.randomBytes(24).toString('hex')),
        planId: validTier,
        billingCycle: validTier === 'premier' ? 'annual' : 'monthly',
        ppvUnlockedIds: [],
        createdAt: new Date().toISOString(),
      };
      store.users.push(user);
      ensureDefaultProfilesForUser(user);

      if (validTier !== 'free') {
        const planObj = PLANS.find((p) => p.id === validTier)!;
        const amount = validTier === 'premier' ? planObj.annualPriceUsd : planObj.monthlyPriceUsd;
        store.invoices.unshift({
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
      persistStore();
    }

    const profiles = ensureDefaultProfilesForUser(user);
    const corrId = String(req.headers['x-correlation-id'] || crypto.randomUUID());
    logSecurityAudit(
      corrId,
      'auth.demo_session.started',
      user.id,
      'SUCCESS',
      `Preview session issued for ${user.planId.toUpperCase()} tier`
    );
    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.demo_session.started',
      'auth-service',
      `Preview workspace authenticated as ${user.name} (${user.planId.toUpperCase()})`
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

  // Current authenticated user snapshot
  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    pruneExpiredStreams();
    const user = req.authUser!;
    const profiles = ensureDefaultProfilesForUser(user).map(sanitizeProfile);
    const userStreams = Array.from(activeStreams.values()).filter(
      (s) => s.userId === user.id
    );
    const invoices = store.invoices.filter((i) => i.userId === user.id);
    const financingContracts = store.financingContracts.filter(
      (f) => f.userId === user.id
    );

    res.json({
      user: sanitizeUser(user),
      profiles,
      activeStreams: userStreams,
      invoices,
      financingContracts,
    });
  });

  // Profiles CRUD (Multi-User Household Profiles)
  app.post('/api/profiles', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { name, isKids = false, maxMaturity = 'R', avatarColor = '#0284C7', pin } =
      req.body as {
        name?: string;
        isKids?: boolean;
        maxMaturity?: MaturityRating;
        avatarColor?: string;
        pin?: string;
      };

    const existing = store.profiles.filter((p) => p.userId === user.id);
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
    store.profiles.push(profile);
    persistStore();

    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.profile.created',
      'auth-service',
      `Created ${profile.isKids ? 'Kids' : 'Standard'} profile "${profile.name}"`
    );

    res.status(201).json({ profile: sanitizeProfile(profile) });
  });

  app.post('/api/profiles/:id/verify-pin', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const profile = store.profiles.find(
      (p) => p.id === req.params.id && p.userId === user.id
    );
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

  app.delete('/api/profiles/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const userProfiles = store.profiles.filter((p) => p.userId === user.id);
    if (userProfiles.length <= 1) {
      return res.status(400).json({ error: 'At least one profile must remain on the account.' });
    }
    const idx = store.profiles.findIndex(
      (p) => p.id === req.params.id && p.userId === user.id
    );
    if (idx === -1) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    const [removed] = store.profiles.splice(idx, 1);
    persistStore();

    emitKafkaEvent(
      'meridian.auth.events',
      user.id,
      'auth.profile.removed',
      'auth-service',
      `Removed household profile "${removed.name}"`
    );
    res.json({ ok: true });
  });

  // Streaming Authorization & Concurrent Stream Limiter (Redis ZSET pattern)
  app.post('/api/stream/authorize', requireAuth, (req: AuthedRequest, res) => {
    pruneExpiredStreams();
    const user = req.authUser!;
    const {
      titleId,
      profileId,
      deviceLabel = 'Web Cinema Player',
      quality = 'Auto',
    } = req.body as {
      titleId?: string;
      profileId?: string;
      deviceLabel?: string;
      quality?: string;
    };

    const title = CATALOG.find((t) => t.id === titleId);
    if (!title) {
      return res.status(404).json({ error: 'Title not found in catalog.' });
    }

    const profiles = ensureDefaultProfilesForUser(user);
    const profile = profiles.find((p) => p.id === profileId) || profiles[0];

    // Maturity check for Kids / restricted profiles
    if (MATURITY_RANK[title.maturityRating] > MATURITY_RANK[profile.maxMaturity]) {
      return res.status(403).json({
        code: 'MATURITY_RESTRICTED',
        error: `"${title.title}" (${title.maturityRating}) is blocked on profile "${profile.name}" (max ${profile.maxMaturity}).`,
      });
    }

    // Tier or Pay-Per-View entitlement check
    const hasTierAccess = PLAN_RANK[user.planId] >= PLAN_RANK[title.accessTier];
    const hasPpvAccess = user.ppvUnlockedIds.includes(title.id);
    if (!hasTierAccess && !hasPpvAccess) {
      emitKafkaEvent(
        'meridian.stream.events',
        user.id,
        'stream.entitlement.denied',
        'streaming-service',
        `Denied "${title.title}" (${title.accessTier.toUpperCase()}) for ${user.planId.toUpperCase()} account`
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

    // Concurrent stream slot enforcement (Redis atomic slot check pattern)
    const userPlan = PLANS.find((p) => p.id === user.planId)!;
    const userStreams = Array.from(activeStreams.values()).filter(
      (s) => s.userId === user.id
    );

    if (userStreams.length >= userPlan.maxConcurrentStreams) {
      emitKafkaEvent(
        'meridian.stream.events',
        user.id,
        'stream.concurrency.limit_reached',
        'streaming-service',
        `Blocked new stream on ${userPlan.name} (${userStreams.length}/${userPlan.maxConcurrentStreams} active slots)`
      );
      return res.status(409).json({
        code: 'CONCURRENCY_LIMIT_REACHED',
        maxStreams: userPlan.maxConcurrentStreams,
        activeStreams: userStreams,
        error: `Concurrent stream limit reached (${userStreams.length}/${userPlan.maxConcurrentStreams} active on ${userPlan.name}). End a stream or upgrade.`,
      });
    }

    // Cap quality to user plan ceiling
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
      deviceLabel: String(deviceLabel).slice(0, 48),
      quality: effectiveQuality,
      bitrateMbps: maxBitrate,
      startedAt: nowIso,
      lastHeartbeatAt: nowIso,
    };
    activeStreams.set(sessionId, session);

    emitKafkaEvent(
      'meridian.stream.events',
      user.id,
      'stream.session.authorized',
      'streaming-service',
      `Authorized "${title.title}" (${effectiveQuality}) on ${session.deviceLabel} [${userStreams.length + 1}/${userPlan.maxConcurrentStreams} slots]`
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

  app.post('/api/stream/heartbeat', requireAuth, (req: AuthedRequest, res) => {
    pruneExpiredStreams();
    const user = req.authUser!;
    const { sessionId, quality } = req.body as { sessionId?: string; quality?: string };
    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId required' });
    }
    const session = activeStreams.get(sessionId);
    if (!session || session.userId !== user.id) {
      return res.status(404).json({ error: 'Stream session expired or terminated.' });
    }
    session.lastHeartbeatAt = new Date().toISOString();
    if (quality) session.quality = quality;
    res.json({ ok: true, session });
  });

  app.delete('/api/stream/sessions/:sessionId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const session = activeStreams.get(req.params.sessionId);
    if (!session || session.userId !== user.id) {
      return res.status(404).json({ error: 'Stream session not found.' });
    }
    activeStreams.delete(req.params.sessionId);
    emitKafkaEvent(
      'meridian.stream.events',
      user.id,
      'stream.session.released',
      'streaming-service',
      `Released stream slot for "${session.titleName}" (${session.deviceLabel})`
    );
    res.json({ ok: true });
  });

  // Signed HLS adaptive bitrate manifest (.m3u8) endpoint
  app.get('/api/stream/manifest/:titleId.m3u8', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { titleId } = req.params;
    const { sessionId = '', token = '' } = req.query as { sessionId?: string; token?: string };
    const expected = crypto
      .createHmac('sha256', JWT_SIGNING_SECRET)
      .update(`${sessionId}:${user.id}:${titleId}`)
      .digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      logSecurityAudit(crypto.randomUUID(), 'stream.manifest.denied', user.id, 'DENIED', `Invalid HMAC signature for ${titleId}`);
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

  // Billing: Direct Payment Gateway Checkout (Plan or PPV) with Idempotency-Key support
  app.post('/api/billing/checkout', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const corrId = String(req.headers['x-correlation-id'] || crypto.randomUUID());
    const idempKey = req.headers['idempotency-key']
      ? `${user.id}:${String(req.headers['idempotency-key'])}`
      : null;
    if (idempKey && idempotencyCache.has(idempKey)) {
      const cached = idempotencyCache.get(idempKey)!;
      logSecurityAudit(corrId, 'billing.checkout.idempotent_replay', user.id, 'SUCCESS', 'Replayed idempotent checkout response');
      return res.status(cached.status).json(cached.body);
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
      store.invoices.unshift(invoice);
      persistStore();

      emitKafkaEvent(
        'meridian.billing.events',
        user.id,
        'billing.ppv.settled',
        'billing-financing-service',
        `Settled $${title.ppvPriceUsd.toFixed(2)} PPV unlock for "${title.title}" via ${paymentMethod.toUpperCase()}`
      );
      logSecurityAudit(
        corrId,
        'billing.ppv.settled',
        user.id,
        'SUCCESS',
        `PPV unlock "${title.title}" ($${title.ppvPriceUsd.toFixed(2)})`
      );

      const ppvBody = {
        user: sanitizeUser(user),
        invoice,
      };
      if (idempKey) {
        idempotencyCache.set(idempKey, { status: 200, body: ppvBody });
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
      store.invoices.unshift(invoice);
    }
    persistStore();

    emitKafkaEvent(
      'meridian.billing.events',
      user.id,
      'billing.subscription.activated',
      'billing-financing-service',
      `Activated ${plan.name} ($${amountUsd.toFixed(2)} via ${paymentMethod.toUpperCase()})`
    );
    logSecurityAudit(corrId, 'billing.subscription.settled', user.id, 'SUCCESS', `${plan.id} ($${amountUsd.toFixed(2)})`);

    const responseBody = {
      user: sanitizeUser(user),
      invoice: amountUsd > 0 ? invoice : null,
    };
    if (idempKey) {
      idempotencyCache.set(idempKey, { status: 200, body: responseBody });
    }
    res.json(responseBody);
  });

  // Billing: Originate EMI / Split-Pay Financing Plan
  app.post('/api/billing/finance', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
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
    store.financingContracts.unshift(contract);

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
      store.invoices.unshift(downInvoice);
    }
    persistStore();

    emitKafkaEvent(
      'meridian.billing.events',
      user.id,
      'billing.emi.originated',
      'billing-financing-service',
      `Originated ${validTerm}-mo EMI ($${calc.monthlyInstallmentUsd.toFixed(2)}/mo @ ${calc.aprPercent}% APR) for ${plan.name}`
    );

    res.status(201).json({
      user: sanitizeUser(user),
      contract,
      invoice: downInvoice,
    });
  });

  // Billing: Pay Next EMI Installment
  app.post(
    '/api/billing/finance/:contractId/pay-installment',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const contract = store.financingContracts.find(
        (c) => c.id === req.params.contractId && c.userId === user.id
      );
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
      store.invoices.unshift(invoice);
      persistStore();

      emitKafkaEvent(
        'meridian.billing.events',
        user.id,
        'billing.emi.installment_settled',
        'billing-financing-service',
        `Settled EMI #${nextRow.installmentNumber}/${contract.termMonths} ($${nextRow.amountUsd.toFixed(2)}) · Remaining $${contract.remainingBalanceUsd.toFixed(2)}`
      );

      res.json({ contract, invoice });
    }
  );

  if (!isProduction) {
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

  const server = http.createServer(app);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian gateway listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Meridian server:', err);
  process.exit(1);
});
