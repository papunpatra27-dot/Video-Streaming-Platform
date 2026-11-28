export type PlanTier = 'free' | 'plus' | 'premier';
export type BillingCycle = 'monthly' | 'annual';
export type MaturityRating = 'U' | 'PG-13' | 'R';
export type StreamCategory =
  | 'Finance & Markets'
  | 'Cinema'
  | 'Live Sports'
  | 'Tech & Sci-Fi';

export interface SubscriptionPlan {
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

export interface UserAccount {
  id: string;
  email: string;
  name: string;
  planId: PlanTier;
  billingCycle: BillingCycle;
  ppvUnlockedIds: string[];
  createdAt: string;
}

export interface UserProfile {
  id: string;
  userId: string;
  name: string;
  avatarColor: string;
  isKids: boolean;
  maxMaturity: MaturityRating;
  hasPin: boolean;
}

export interface TitleChapter {
  timeSec: number;
  label: string;
}

export interface CatalogTitle {
  id: string;
  title: string;
  subtitle: string;
  category: StreamCategory;
  accessTier: PlanTier;
  maturityRating: MaturityRating;
  durationMin: number;
  releaseYear: number;
  maxResolution: '1080p' | '4K HDR';
  audioFormat: string;
  synopsis: string;
  director: string;
  cast: string[];
  imageUrl?: string;
  visualTheme: {
    primary: string;
    secondary: string;
    accent: string;
    code: string;
  };
  ppvPriceUsd?: number;
  isLive?: boolean;
  chapters: TitleChapter[];
}

export interface ActiveStreamSession {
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
  timestamp: string;
}
