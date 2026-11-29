import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { KafkaDomainEvent } from '../types';
import { api, ClientInterface, MetricsSummaryResponse } from '../utils/api';

interface SecurityLogEntry {
  id: string;
  correlationId: string;
  traceId?: string;
  clientInterface?: string;
  eventType: string;
  userId: string | null;
  outcome: 'SUCCESS' | 'DENIED';
  detail: string;
  timestamp: string;
}

interface PlatformArchitectureViewProps {
  token: string | null;
  clientInterface: ClientInterface;
  onChangeClientInterface: (iface: ClientInterface) => void;
  onRequireAuth: () => void;
}

const CLIENT_INTERFACES: Array<{ id: ClientInterface; label: string }> = [
  { id: 'web-cinema', label: 'Web Cinema' },
  { id: 'mobile-ios', label: 'iOS Mobile' },
  { id: 'smart-tv', label: 'Smart TV 4K' },
  { id: 'partner-api', label: 'Partner API' },
];

const INFRA_MANIFESTS = [
  {
    id: 'gateway-fanout',
    label: 'Gateway Multi-REST + Trace',
    path: 'services/api-gateway/src/main/java/com/meridian/gateway/WorkspaceAggregatorController.java',
    snippet: `// 3 parallel authenticated internal REST calls with W3C traceparent + X-Client-Interface
Mono<Map> authCall = timedGet(authClient, "/api/auth/me", userId, correlationId, clientInterface);
Mono<Map> streamsCall = timedGet(streamingClient, "/api/stream/sessions", userId, correlationId, clientInterface);
Mono<Map> ledgerCall = timedGet(billingClient, "/api/billing/ledger", userId, correlationId, clientInterface);
return Mono.zip(authCall, streamsCall, ledgerCall).map(...);`,
  },
  {
    id: 'oidc-gateway',
    label: 'Gateway Redis Revoke + JWKS',
    path: 'services/api-gateway/src/main/java/com/meridian/gateway/JwtAuthenticationGatewayFilter.java',
    snippet: `// Redis token revocation check + Dual HS256 / OIDC JWKS RS256-ES256 verification
String revocationKey = "meridian:revoked:jwt:" + sha256Hex(token);
return redisTemplate.hasKey(revocationKey).flatMap(revoked -> {
  if (Boolean.TRUE.equals(revoked)) return unauthorized();
  JWTClaimsSet oidcClaims = oidcProcessor.process(token, null);
});`,
  },
  {
    id: 'oidc-pkce',
    label: 'Auth Redis PKCE + Logout',
    path: 'services/auth-service/src/main/java/com/meridian/auth/web/OidcAuthController.java',
    snippet: `// Distributed Redis OIDC PKCE S256 state + JWT blocklist revocation
redisTemplate.opsForValue().set("meridian:oidc:state:" + state, pendingJson, Duration.ofMinutes(10));
meterRegistry.counter("meridian.auth.oidc", "stage", "verified").increment();
kafkaTemplate.send("meridian.auth.events", user.getId().toString(), eventPayload);`,
  },
  {
    id: 'kafka-dlq',
    label: 'Kafka Topics + DLQ + Error Advice',
    path: 'services/auth-service/src/main/java/com/meridian/auth/web/GlobalExceptionHandler.java',
    snippet: `@RestControllerAdvice
public class GlobalExceptionHandler {
  @ExceptionHandler(Exception.class)
  public ResponseEntity<Map<String, Object>> handleGeneric(Exception ex, HttpServletRequest req) {
    return build(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", sanitizedMessage, req);
  }
}`,
  },
  {
    id: 'billing-gateway',
    label: 'Payment + Metrics + Outbox',
    path: 'services/billing-financing-service/src/main/java/com/meridian/billing/gateway/PaymentGatewayService.java',
    snippet: `Optional<PaymentTransactionEntity> existing = txRepository.findByIdempotencyKey(idempotencyKey);
if (existing.isPresent()) {
  meterRegistry.counter("meridian.billing.payments", "txType", txType, "outcome", "idempotent_replay").increment();
  return existing.get();
}
outboxRepository.save(new OutboxEventEntity("meridian.billing.events", userId.toString(), eventType, payload));`,
  },
  {
    id: 'redis-hls',
    label: 'Redis Cache + ZSET Slots',
    path: 'services/streaming-service/src/main/java/com/meridian/streaming/web/StreamController.java',
    snippet: `String cached = stringRedisTemplate.opsForValue().get("meridian:catalog:titles");
var slot = redisService.authorizeSlot(userId.toString(), sessionId.toString(), title.getId(), maxConcurrent);
audit.setClientInterface(clientInterface);
meterRegistry.counter("meridian.stream.authorizations", "outcome", "authorized", "interface", clientInterface).increment();`,
  },
  {
    id: 'eks-terraform',
    label: 'AWS EKS + MSK + IRSA OIDC',
    path: 'infra/terraform/main.tf',
    snippet: `module "eks" { cluster_name = "meridian-prod-eks"  cluster_version = "1.31"  enable_irsa = true }
resource "aws_db_instance" "postgres" { engine = "postgres"  multi_az = true  storage_encrypted = true }
resource "aws_elasticache_replication_group" "redis" { engine = "redis"  transit_encryption_enabled = true }
resource "aws_msk_cluster" "kafka" { kafka_version = "3.7.x"  number_of_broker_nodes = 3 }`,
  },
];

export const PlatformArchitectureView: React.FC<PlatformArchitectureViewProps> = ({
  token,
  clientInterface,
  onChangeClientInterface,
  onRequireAuth,
}) => {
  const [events, setEvents] = useState<KafkaDomainEvent[]>([]);
  const [kafkaMode, setKafkaMode] = useState<string>('sqlite-outbox-event-bus');
  const [kafkaTopics, setKafkaTopics] = useState<Array<{ name: string; partitions: number }>>([]);
  const [securityLogs, setSecurityLogs] = useState<SecurityLogEntry[]>([]);
  const [metricsData, setMetricsData] = useState<MetricsSummaryResponse | null>(null);
  const [ledgerTab, setLedgerTab] = useState<'kafka' | 'security' | 'metrics'>('kafka');
  const [loading, setLoading] = useState(false);
  const [fanoutBusy, setFanoutBusy] = useState(false);
  const [lastFanoutTrace, setLastFanoutTrace] = useState<{
    traceId: string;
    clientInterface: string;
    fanoutDurationMs: number;
    upstreamCalls: Array<{ service: string; endpoint: string; durationMs: number; status: string }>;
  } | null>(null);
  const [activeFileId, setActiveFileId] = useState(INFRA_MANIFESTS[0].id);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [evRes, secRes, metRes] = await Promise.all([
        api.getEvents(),
        api.getSecurityLogs(),
        api.getMetricsSummary(),
      ]);
      setEvents(Array.isArray(evRes?.events) ? evRes.events : []);
      if (evRes?.kafkaMode) setKafkaMode(evRes.kafkaMode);
      if (Array.isArray(evRes?.topics)) setKafkaTopics(evRes.topics);
      setSecurityLogs(Array.isArray(secRes?.logs) ? secRes.logs : []);
      setMetricsData(metRes || null);
    } catch {
      // Ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRunMultiRestFanout = async () => {
    if (!token) {
      onRequireAuth();
      return;
    }
    setFanoutBusy(true);
    try {
      const res = await api.bootstrapWorkspace(token);
      setLastFanoutTrace({
        traceId: res.traceId,
        clientInterface: res.clientInterface,
        fanoutDurationMs: res.fanoutDurationMs,
        upstreamCalls: res.upstreamCalls,
      });
      await loadData();
      setLedgerTab('metrics');
    } finally {
      setFanoutBusy(false);
    }
  };

  const selectedManifest =
    INFRA_MANIFESTS.find((m) => m.id === activeFileId) || INFRA_MANIFESTS[0];

  return (
    <div className="space-y-10">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-white md:text-3xl">
            Production Observability, Kafka & Multi-Interface Stack
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
            SQL ACID persistence, Redis state & JWT revocation, W3C distributed tracing, Prometheus metrics, parallel multi-service REST fan-out, and AWS EKS GitOps.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRunMultiRestFanout}
            disabled={fanoutBusy}
            className="rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
          >
            {fanoutBusy ? 'Executing 3 REST Calls...' : 'Test Multi-Service REST Fan-Out'}
          </button>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#12161F] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Telemetry</span>
          </button>
        </div>
      </div>

      {/* Multi-Interface Client Selector */}
      <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-xs font-semibold text-white">
            Active Client Interface (`X-Client-Interface`)
          </div>
          <p className="text-xs text-slate-400">
            Switches client channel headers, interface rate-limit tier, stream device profile, and trace tags across all API calls.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CLIENT_INTERFACES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeClientInterface(item.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                clientInterface === item.id
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'border border-slate-800 bg-[#0B0D11] text-slate-300 hover:border-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Topology Overview */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="text-xs text-slate-500">SQL Database & Persistence</div>
          <div className="mt-1 font-display text-base font-semibold text-white">
            {metricsData?.persistence.databaseEngine || 'sqlite-wal'}
          </div>
          <p className="mt-1.5 font-mono-tabular text-xs text-slate-400">
            {metricsData
              ? `${metricsData.tableCounts.users ?? 0} users · ${metricsData.tableCounts.invoices ?? 0} invoices · ${metricsData.tableCounts.financingContracts ?? 0} EMIs`
              : 'PostgreSQL 16 Flyway + SQLite WAL'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="text-xs text-slate-500">Redis & Kafka Event Mesh</div>
          <div className="mt-1 font-display text-base font-semibold text-white">
            {metricsData?.persistence.redisMode || 'redis-slot-store'}
          </div>
          <p className="mt-1.5 font-mono-tabular text-xs text-slate-400">
            kafka: {kafkaMode}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="text-xs text-slate-500">Prometheus HTTP & Latency</div>
          <div className="mt-1 font-mono-tabular text-base font-semibold text-white">
            {metricsData ? `${metricsData.totalHttpRequests} req · ${metricsData.avgLatencyMs}ms avg` : 'Metrics active'}
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            `/api/metrics` & Spring `/actuator/prometheus` OTLP traces.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="text-xs text-slate-500">OIDC Security & GitOps</div>
          <div className="mt-1 font-display text-base font-semibold text-white">
            PKCE + JWKS + Argo CD
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            JWT logout blocklist, IRSA OIDC, NetworkPolicies & EKS Kustomize.
          </p>
        </div>
      </div>

      {/* Latest Parallel Multi-REST Trace Result */}
      {lastFanoutTrace && (
        <div className="rounded-xl border border-amber-500/40 bg-[#10131A] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-amber-400">
              Parallel Multi-Service Trace Captured (`{lastFanoutTrace.clientInterface}`)
            </span>
            <span className="font-mono-tabular text-slate-300">
              traceId: {lastFanoutTrace.traceId} · total: {lastFanoutTrace.fanoutDurationMs}ms
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {lastFanoutTrace.upstreamCalls.map((call) => (
              <div
                key={call.service}
                className="rounded-lg border border-slate-800 bg-[#0B0D11] px-3 py-2 text-xs"
              >
                <div className="font-semibold text-white">{call.service}</div>
                <div className="font-mono-tabular text-[11px] text-slate-400">
                  GET {call.endpoint}
                </div>
                <div className="mt-1 font-mono-tabular text-[11px] text-emerald-400">
                  {call.status} · {call.durationMs}ms
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Kafka Topic Mesh */}
      {kafkaTopics.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#10131A] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
            <span className="text-xs font-medium text-slate-300">
              Kafka Event Mesh Topics
            </span>
            <span className="font-mono-tabular text-[11px] text-amber-400">
              mode: {kafkaMode}
            </span>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {kafkaTopics.map((t) => (
              <div
                key={t.name}
                className="rounded-lg border border-slate-800 bg-[#0B0D11] px-3 py-2"
              >
                <div className="font-mono-tabular text-xs font-medium text-slate-100 truncate">
                  {t.name}
                </div>
                <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                  {t.partitions} partitions
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Split: Live Kafka + Security + Traces/Metrics | Codebase & Infra Inspector */}
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#10131A] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap rounded-lg border border-slate-800 bg-[#0B0D11] p-1">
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
                Security Audit ({securityLogs.length})
              </button>
              <button
                type="button"
                onClick={() => setLedgerTab('metrics')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  ledgerTab === 'metrics'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Traces & Metrics ({metricsData?.recentTraces?.length ?? 0})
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
            ) : ledgerTab === 'security' ? (
              securityLogs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Sign in, attempt an invalid login, or complete a checkout to inspect security audit records.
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
                      iface: {log.clientInterface || 'web-cinema'} · corrId: {log.correlationId}
                    </div>
                  </div>
                ))
              )
            ) : !metricsData || !Array.isArray(metricsData.recentTraces) || metricsData.recentTraces.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Sign in or click "Test Multi-Service REST Fan-Out" to record distributed traces across Auth, Streaming, and Billing.
              </div>
            ) : (
              metricsData.recentTraces.map((tr) => (
                <div key={tr.id} className="px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular font-semibold text-sky-400">
                      {tr.endpoint} ({tr.clientInterface})
                    </span>
                    <span className="font-mono-tabular text-[11px] text-emerald-400">
                      {tr.totalMs}ms
                    </span>
                  </div>
                  <div className="mt-1 font-mono-tabular text-[11px] text-slate-400">
                    traceId: {tr.traceId}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-2 font-mono-tabular text-[11px] text-slate-300">
                    {tr.upstreamCalls.map((u) => (
                      <span key={u.service}>
                        {u.service}: {u.durationMs}ms
                      </span>
                    ))}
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
            Browse Spring Boot 3.4 WebFlux BFF fan-out, Redis revocation, OTel tracing, Flyway SQL, Terraform, and Argo CD files.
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
