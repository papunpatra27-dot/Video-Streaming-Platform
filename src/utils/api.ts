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

export class ApiError extends Error {
  status: number;
  code?: string;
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
  const resp = await fetch(url, { ...options, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new ApiError(
      data.error || `Request failed (${resp.status})`,
      resp.status,
      {
        code: data.code,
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
  getPlans: () => requestJson<{ plans: SubscriptionPlan[] }>('/api/plans'),
  getCatalog: () => requestJson<{ titles: CatalogTitle[] }>('/api/catalog'),
  getEvents: () => requestJson<{ events: KafkaDomainEvent[] }>('/api/events'),
  getSecurityLogs: () =>
    requestJson<{
      logs: Array<{
        id: string;
        correlationId: string;
        eventType: string;
        userId: string | null;
        outcome: 'SUCCESS' | 'DENIED';
        detail: string;
        timestamp: string;
      }>;
    }>('/api/security-logs'),

  register: (payload: { email: string; name: string; password: string }) =>
    requestJson<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  demoSession: (tier: PlanTier) =>
    requestJson<AuthResponse>('/api/auth/demo-session', {
      method: 'POST',
      body: JSON.stringify({ tier }),
    }),

  getMe: (token: string) => requestJson<MeResponse>('/api/auth/me', {}, token),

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
