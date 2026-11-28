import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { KafkaDomainEvent } from '../types';
import { api } from '../utils/api';

interface SecurityLogEntry {
  id: string;
  correlationId: string;
  eventType: string;
  userId: string | null;
  outcome: 'SUCCESS' | 'DENIED';
  detail: string;
  timestamp: string;
}

const INFRA_MANIFESTS = [
  {
    id: 'spring-gateway',
    label: 'Spring Cloud Gateway + JWT Filter',
    path: 'services/api-gateway/src/main/java/com/meridian/gateway/JwtAuthenticationGatewayFilter.java',
    snippet: `// Edge JWT validation, correlation ID propagation, and Redis rate limiting
Claims claims = Jwts.parser().verifyWith(signingKey).build().parseSignedClaims(token).getPayload();
ServerHttpRequest mutated = exchange.getRequest().mutate()
    .header("X-Correlation-Id", correlationId)
    .header("X-Auth-User-Id", claims.getSubject())
    .header("X-Auth-Email", claims.get("email", String.class))
    .build();
return chain.filter(exchange.mutate().request(mutated).build());`,
  },
  {
    id: 'auth-postgres',
    label: 'Auth Service + Flyway Postgres',
    path: 'services/auth-service/src/main/resources/db/migration/V1__init_auth.sql',
    snippet: `CREATE TABLE users (
  id UUID PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  plan_id VARCHAR(32) NOT NULL DEFAULT 'free',
  billing_cycle VARCHAR(16) NOT NULL DEFAULT 'monthly'
);
CREATE TABLE security_audit_logs (
  id UUID PRIMARY KEY,
  user_id UUID,
  event_type VARCHAR(64) NOT NULL,
  correlation_id VARCHAR(64),
  outcome VARCHAR(32) NOT NULL
);`,
  },
  {
    id: 'billing-gateway',
    label: 'Payment Gateway + Transactional Outbox',
    path: 'services/billing-financing-service/src/main/java/com/meridian/billing/gateway/PaymentGatewayService.java',
    snippet: `// Idempotent PaymentIntent + Stripe/Razorpay webhook verification + Kafka Outbox
Optional<PaymentTransactionEntity> existing = txRepository.findByIdempotencyKey(idempotencyKey);
if (existing.isPresent()) return existing.get();

PaymentIntent intent = PaymentIntent.create(PaymentIntentCreateParams.builder()
    .setAmount(cents).setCurrency("usd").putMetadata("userId", userId.toString()).build());
txRepository.save(tx);
outboxRepository.save(new OutboxEventEntity("meridian.billing.events", userId.toString(), eventType, payload));`,
  },
  {
    id: 'redis-hls',
    label: 'Redis Stream Limiter + Signed HLS',
    path: 'services/streaming-service/src/main/java/com/meridian/streaming/web/StreamController.java',
    snippet: `var slot = redisService.authorizeSlot(userId.toString(), sessionId.toString(), title.getId(), maxConcurrent);
String streamToken = signHmac(sessionId + ":" + userId + ":" + title.getId());
return ResponseEntity.ok(Map.of(
    "sessionId", sessionId.toString(),
    "manifestUrl", "/api/stream/manifest/" + title.getId() + ".m3u8?sessionId=" + sessionId + "&token=" + streamToken));`,
  },
  {
    id: 'docker-compose',
    label: 'Full-Stack Docker Compose',
    path: 'docker-compose.yml',
    snippet: `services:
  postgres:  # meridian_auth, meridian_streaming, meridian_billing
  redis:     # Rate limiting + concurrent stream ZSET slots
  kafka:     # KRaft event bus (meridian.auth/stream/billing.events)
  auth-service:               # Spring Boot 3.4 + Flyway + BCrypt-12
  streaming-service:          # Spring Boot 3.4 + Redis + HLS Manifests
  billing-financing-service:  # Stripe/Razorpay + EMI + Kafka Outbox
  api-gateway:                # Spring Cloud Gateway + JWT Edge Filter
  web-frontend:               # React + Express BFF -> SPRING_GATEWAY_URL`,
  },
  {
    id: 'eks-terraform',
    label: 'AWS EKS + RDS + MSK + ArgoCD (TF)',
    path: 'infra/terraform/meridian-eks.tf',
    snippet: `module "eks" { cluster_name = "meridian-prod-eks"  cluster_version = "1.31" }
resource "aws_db_instance" "postgres" { engine = "postgres"  multi_az = true  storage_encrypted = true }
resource "aws_elasticache_replication_group" "redis" { engine = "redis"  transit_encryption_enabled = true }
resource "aws_msk_cluster" "kafka" { kafka_version = "3.7.x"  number_of_broker_nodes = 3 }
resource "helm_release" "argocd" { chart = "argo-cd"  namespace = "argocd" }`,
  },
  {
    id: 'argocd-gitops',
    label: 'Argo CD GitOps + K8s NetworkPolicy',
    path: 'infra/argocd/applicationset-meridian.yaml',
    snippet: `apiVersion: argoproj.io/v1alpha1
kind: ApplicationSet
metadata:
  name: meridian-microservices
spec:
  generators:
    - list:
        elements:
          - service: api-gateway
          - service: auth-service
          - service: streaming-service
          - service: billing-financing-service
          - service: web-frontend
  template:
    spec:
      syncPolicy:
        automated: { prune: true, selfHeal: true }`,
  },
];

export const PlatformArchitectureView: React.FC = () => {
  const [events, setEvents] = useState<KafkaDomainEvent[]>([]);
  const [securityLogs, setSecurityLogs] = useState<SecurityLogEntry[]>([]);
  const [ledgerTab, setLedgerTab] = useState<'kafka' | 'security'>('kafka');
  const [loading, setLoading] = useState(false);
  const [activeFileId, setActiveFileId] = useState(INFRA_MANIFESTS[0].id);

  const loadData = async () => {
    setLoading(true);
    try {
      const [evRes, secRes] = await Promise.all([
        api.getEvents(),
        api.getSecurityLogs(),
      ]);
      setEvents(evRes.events);
      setSecurityLogs(secRes.logs);
    } catch {
      // Ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const selectedManifest =
    INFRA_MANIFESTS.find((m) => m.id === activeFileId) || INFRA_MANIFESTS[0];

  return (
    <div className="space-y-10">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-white md:text-3xl">
            Spring Boot Microservices, Security Logs & GitOps
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
            End-to-end Java 21 Spring Boot services (`api-gateway`, `auth-service`, `streaming-service`, `billing-financing-service`), PostgreSQL Flyway schemas, Redis, Kafka, AWS EKS Terraform, and Argo CD manifests.
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-2 self-start rounded-lg border border-slate-700 bg-[#12161F] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Ledgers</span>
        </button>
      </div>

      {/* Topology Overview */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="text-xs text-slate-500">Edge & Rate Limit</div>
          <div className="mt-1 font-display text-base font-semibold text-white">
            Spring Cloud Gateway
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            JWT signature validation, X-Correlation-Id injection, and Redis reactive rate limiter.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="text-xs text-slate-500">Databases & Migrations</div>
          <div className="mt-1 font-display text-base font-semibold text-white">
            PostgreSQL 16 + Flyway
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            Isolated DBs for auth, streaming catalog/audits, and idempotent payment/EMI ledgers.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="text-xs text-slate-500">Payments & Event Bus</div>
          <div className="mt-1 font-display text-base font-semibold text-white">
            Stripe/Razorpay + Kafka
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            Idempotency-Key guard, HMAC webhook verification, and Transactional Outbox publisher.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="text-xs text-slate-500">Infra & GitOps</div>
          <div className="mt-1 font-display text-base font-semibold text-white">
            AWS EKS + Argo CD
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            Terraform RDS/MSK/ElastiCache, K8s NetworkPolicies, HPA, and Docker Compose stack.
          </p>
        </div>
      </div>

      {/* Split: Live Kafka + Security Audit Logs | Codebase & Infra Inspector */}
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#10131A] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex rounded-lg border border-slate-800 bg-[#0B0D11] p-1">
              <button
                type="button"
                onClick={() => setLedgerTab('kafka')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  ledgerTab === 'kafka'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Kafka Events ({events.length})
              </button>
              <button
                type="button"
                onClick={() => setLedgerTab('security')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  ledgerTab === 'security'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Security Audit Logs ({securityLogs.length})
              </button>
            </div>
          </div>

          <div className="mt-4 max-h-96 overflow-y-auto divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0B0D11]">
            {ledgerTab === 'kafka' ? (
              events.map((ev) => (
                <div key={ev.id} className="px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular font-semibold text-amber-400">
                      {ev.eventType}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-500">
                      {ev.timestamp.replace('T', ' ').slice(0, 19)}Z
                    </span>
                  </div>
                  <div className="mt-1 text-slate-200">{ev.summary}</div>
                  <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
                    topic: {ev.topic} · service: {ev.service}
                  </div>
                </div>
              ))
            ) : securityLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Sign in, attempt an invalid login, or complete a checkout to see live JSON security audit records.
              </div>
            ) : (
              securityLogs.map((log) => (
                <div key={log.id} className="px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`font-mono-tabular font-semibold ${
                        log.outcome === 'DENIED' ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {log.eventType} · {log.outcome}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-500">
                      {log.timestamp.replace('T', ' ').slice(0, 19)}Z
                    </span>
                  </div>
                  <div className="mt-1 text-slate-200">{log.detail}</div>
                  <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
                    corrId: {log.correlationId}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#10131A] p-6">
          <h3 className="font-display text-lg font-semibold text-white">
            Spring Boot, DB & GitOps Source
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Browse the complete Spring Boot 3.4 microservices, Flyway SQL schemas, Docker Compose, Terraform, and Argo CD files in this repo.
          </p>

          <div className="mt-4 flex flex-wrap gap-1.5">
            {INFRA_MANIFESTS.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setActiveFileId(m.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeFileId === m.id
                    ? 'bg-slate-100 text-slate-950'
                    : 'border border-slate-800 bg-[#0B0D11] text-slate-300 hover:border-slate-600'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="mt-3 overflow-hidden rounded-lg border border-slate-800 bg-[#0B0D11]">
            <div className="border-b border-slate-800 px-3.5 py-2 font-mono-tabular text-[11px] text-slate-400 truncate">
              {selectedManifest.path}
            </div>
            <pre className="max-h-80 overflow-auto p-4 font-mono-tabular text-xs leading-relaxed text-slate-200">
              <code>{selectedManifest.snippet}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
