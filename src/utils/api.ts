import {
  ActiveStreamSession,
  BillingCycle,
  CatalogTitle,
  FinancingContract,
  InvoiceRecord,
  KafkaDomainEvent,
  MaturityRating,
  PlanTier,
  SubscriptionPlan,
  UserAccount,
  UserProfile,
} from '../types';

export type ClientInterface = 'web-cinema' | 'mobile-ios' | 'smart-tv' | 'partner-api';

let activeClientInterface: ClientInterface = 'web-cinema';

export function setClientInterface(iface: ClientInterface) {
  activeClientInterface = iface;
}

export function getClientInterface(): ClientInterface {
  return activeClientInterface;
}

function randomHex(bytesLen: number): string {
  const arr = new Uint8Array(bytesLen);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class ApiError extends Error {
  status: number;
  code?: string;
  traceId?: string;
  requiredTier?: PlanTier;
  ppvPriceUsd?: number | null;
  maxStreams?: number;
  activeStreams?: ActiveStreamSession[];

  constructor(
    message: string,
    status: number,
    extra: Partial<ApiError> = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = extra.code;
    this.traceId = extra.traceId;
    this.requiredTier = extra.requiredTier;
    this.ppvPriceUsd = extra.ppvPriceUsd;
    this.maxStreams = extra.maxStreams;
    this.activeStreams = extra.activeStreams;
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  headers.set('X-Client-Interface', activeClientInterface);
  if (!headers.has('X-Correlation-Id')) {
    headers.set('X-Correlation-Id', crypto.randomUUID());
  }
  if (!headers.has('traceparent')) {
    headers.set('traceparent', `00-${randomHex(16)}-${randomHex(8)}-01`);
  }

  const resp = await fetch(url, { ...options, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new ApiError(
      data.error || `Request failed (${resp.status})`,
      resp.status,
      {
        code: data.code,
        traceId: data.traceId || resp.headers.get('X-Trace-Id') || undefined,
        requiredTier: data.requiredTier,
        ppvPriceUsd: data.ppvPriceUsd,
        maxStreams: data.maxStreams,
        activeStreams: data.activeStreams,
      }
    );
  }
  return data as T;
}

export interface AuthResponse {
  token: string;
  user: UserAccount;
  profiles: UserProfile[];
}

export interface MeResponse {
  user: UserAccount;
  profiles: UserProfile[];
  activeStreams: ActiveStreamSession[];
  invoices: InvoiceRecord[];
  financingContracts: FinancingContract[];
}

export interface WorkspaceBootstrapResponse extends MeResponse {
  traceId: string;
  correlationId: string;
  clientInterface: ClientInterface;
  fanoutDurationMs: number;
  upstreamCalls: Array<{
    service: string;
    endpoint: string;
    durationMs: number;
    status: string;
  }>;
}

export interface MetricsSummaryResponse {
  uptimeSec: number;
  totalHttpRequests: number;
  avgLatencyMs: number;
  persistence: {
    databaseEngine: string;
    postgresConnected: boolean;
    redisMode: string;
  };
  kafkaMode: string;
  tableCounts: Record<string, number>;
  streamAuthorizations: Record<string, number>;
  billingTransactions: Record<string, number>;
  authAttempts: Record<string, number>;
  recentTraces: Array<{
    id: string;
    traceId: string;
    correlationId: string;
    clientInterface: string;
    endpoint: string;
    totalMs: number;
    upstreamCalls: Array<{
      service: string;
      endpoint: string;
      durationMs: number;
      status: string;
    }>;
    timestamp: string;
  }>;
}

export interface EmiPreviewResponse {
  planId: PlanTier;
  planName: string;
  principalUsd: number;
  downPaymentUsd: number;
  financedAmountUsd: number;
  termMonths: 3 | 6 | 12;
  aprPercent: number;
  monthlyInstallmentUsd: number;
  totalPayableUsd: number;
  schedule: FinancingContract['schedule'];
}

export const api = {
  getPlans: async () => {
    const res = await requestJson<{ plans?: SubscriptionPlan[] }>('/api/plans');
    return { plans: Array.isArray(res?.plans) ? res.plans : [] };
  },
  getCatalog: async () => {
    const res = await requestJson<{ titles?: CatalogTitle[] }>('/api/catalog');
    return { titles: Array.isArray(res?.titles) ? res.titles : [] };
  },
  getEvents: async () => {
    const res = await requestJson<{
      events?: KafkaDomainEvent[];
      kafkaMode?: string;
      topics?: Array<{ name: string; partitions: number }>;
    }>('/api/events');
    return {
      events: Array.isArray(res?.events) ? res.events : [],
      kafkaMode: res?.kafkaMode,
      topics: Array.isArray(res?.topics) ? res.topics : [],
    };
  },
  getSecurityLogs: async () => {
    const res = await requestJson<{
      logs?: Array<{
        id: string;
        correlationId: string;
        traceId?: string;
        clientInterface?: string;
        eventType: string;
        userId: string | null;
        outcome: 'SUCCESS' | 'DENIED';
        detail: string;
        timestamp: string;
      }>;
    }>('/api/security-logs');
    return { logs: Array.isArray(res?.logs) ? res.logs : [] };
  },

  getMetricsSummary: () => requestJson<MetricsSummaryResponse>('/api/metrics/json'),

  getOidcConfig: () =>
    requestJson<{ configured: boolean; issuerUri: string; callbackUrl: string }>(
      '/api/auth/oidc/config'
    ),

  getOidcUrl: () =>
    requestJson<{ url: string; callbackUrl: string }>('/api/auth/oidc/url'),

  register: async (payload: { email: string; name: string; password: string }) => {
    const res = await requestJson<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return { ...res, profiles: Array.isArray(res?.profiles) ? res.profiles : [] };
  },

  login: async (payload: { email: string; password: string }) => {
    const res = await requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return { ...res, profiles: Array.isArray(res?.profiles) ? res.profiles : [] };
  },

  demoSession: async (tier: PlanTier) => {
    const res = await requestJson<AuthResponse>('/api/auth/demo-session', {
      method: 'POST',
      body: JSON.stringify({ tier }),
    });
    return { ...res, profiles: Array.isArray(res?.profiles) ? res.profiles : [] };
  },

  logout: (token: string) =>
    requestJson<{ revoked: boolean; traceId?: string }>(
      '/api/auth/logout',
      { method: 'POST' },
      token
    ),

  getMe: async (token: string) => {
    const res = await requestJson<MeResponse>('/api/auth/me', {}, token);
    return {
      ...res,
      profiles: Array.isArray(res?.profiles) ? res.profiles : [],
      activeStreams: Array.isArray(res?.activeStreams) ? res.activeStreams : [],
      invoices: Array.isArray(res?.invoices) ? res.invoices : [],
      financingContracts: Array.isArray(res?.financingContracts) ? res.financingContracts : [],
    };
  },

  bootstrapWorkspace: async (token: string) => {
    const res = await requestJson<WorkspaceBootstrapResponse>('/api/workspace/bootstrap', {}, token);
    return {
      ...res,
      upstreamCalls: Array.isArray(res?.upstreamCalls) ? res.upstreamCalls : [],
      profiles: Array.isArray(res?.profiles) ? res.profiles : [],
      activeStreams: Array.isArray(res?.activeStreams) ? res.activeStreams : [],
      invoices: Array.isArray(res?.invoices) ? res.invoices : [],
      financingContracts: Array.isArray(res?.financingContracts) ? res.financingContracts : [],
    };
  },

  createProfile: (
    token: string,
    payload: {
      name: string;
      isKids: boolean;
      maxMaturity: MaturityRating;
      avatarColor: string;
      pin?: string;
    }
  ) =>
    requestJson<{ profile: UserProfile }>(
      '/api/profiles',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  verifyProfilePin: (token: string, profileId: string, pin: string) =>
    requestJson<{ verified: boolean }>(
      `/api/profiles/${encodeURIComponent(profileId)}/verify-pin`,
      { method: 'POST', body: JSON.stringify({ pin }) },
      token
    ),

  deleteProfile: (token: string, profileId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/profiles/${encodeURIComponent(profileId)}`,
      { method: 'DELETE' },
      token
    ),

  authorizeStream: (
    token: string,
    payload: {
      titleId: string;
      profileId?: string;
      deviceLabel?: string;
      quality?: string;
    }
  ) =>
    requestJson<{
      session: ActiveStreamSession;
      streamToken: string;
      activeCount: number;
      maxStreams: number;
    }>(
      '/api/stream/authorize',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  heartbeatStream: (token: string, sessionId: string, quality?: string) =>
    requestJson<{ ok: boolean; session: ActiveStreamSession }>(
      '/api/stream/heartbeat',
      { method: 'POST', body: JSON.stringify({ sessionId, quality }) },
      token
    ),

  releaseStream: (token: string, sessionId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/stream/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' },
      token
    ),

  previewEmi: (payload: {
    planId: PlanTier;
    downPaymentUsd: number;
    termMonths: 3 | 6 | 12;
  }) =>
    requestJson<EmiPreviewResponse>('/api/billing/emi-preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  checkout: (
    token: string,
    payload: {
      checkoutType: 'subscription' | 'ppv';
      planId?: PlanTier;
      billingCycle?: BillingCycle;
      ppvTitleId?: string;
      paymentMethod: 'card' | 'upi';
      cardNumber?: string;
      cardExpiry?: string;
      cardCvc?: string;
      upiId?: string;
    }
  ) =>
    requestJson<{ user: UserAccount; invoice: InvoiceRecord | null }>(
      '/api/billing/checkout',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      token
    ),

  originateEmi: (
    token: string,
    payload: {
      planId: PlanTier;
      downPaymentUsd: number;
      termMonths: 3 | 6 | 12;
      paymentMethod: 'card' | 'upi';
      cardNumber?: string;
      cardExpiry?: string;
      cardCvc?: string;
      upiId?: string;
    }
  ) =>
    requestJson<{
      user: UserAccount;
      contract: FinancingContract;
      invoice: InvoiceRecord | null;
    }>(
      '/api/billing/finance',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      token
    ),

  payEmiInstallment: (token: string, contractId: string) =>
    requestJson<{ contract: FinancingContract; invoice: InvoiceRecord }>(
      `/api/billing/finance/${encodeURIComponent(contractId)}/pay-installment`,
      { method: 'POST' },
      token
    ),
};
