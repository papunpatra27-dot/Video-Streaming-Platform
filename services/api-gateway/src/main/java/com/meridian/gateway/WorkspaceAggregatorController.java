package com.meridian.gateway;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.tracing.Span;
import io.micrometer.tracing.Tracer;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;

@RestController
@RequestMapping("/api/workspace")
public class WorkspaceAggregatorController {

  private final WebClient authClient;
  private final WebClient streamingClient;
  private final WebClient billingClient;
  private final MeterRegistry meterRegistry;
  private final Tracer tracer;

  public WorkspaceAggregatorController(
      WebClient.Builder webClientBuilder,
      @Value("${meridian.services.auth-url}") String authUrl,
      @Value("${meridian.services.streaming-url}") String streamingUrl,
      @Value("${meridian.services.billing-url}") String billingUrl,
      MeterRegistry meterRegistry,
      ObjectProvider<Tracer> tracerProvider) {
    this.authClient = webClientBuilder.baseUrl(authUrl).build();
    this.streamingClient = webClientBuilder.baseUrl(streamingUrl).build();
    this.billingClient = webClientBuilder.baseUrl(billingUrl).build();
    this.meterRegistry = meterRegistry;
    this.tracer = tracerProvider.getIfAvailable();
  }

  @GetMapping("/bootstrap")
  public Mono<ResponseEntity<Map<String, Object>>> bootstrap(
      @RequestHeader("X-Auth-User-Id") String userId,
      @RequestHeader(value = "X-Correlation-Id", defaultValue = "") String correlationId,
      @RequestHeader(value = "X-Client-Interface", defaultValue = "web-cinema") String rawInterface) {

    if (userId == null || userId.isBlank()) {
      return Mono.just(ResponseEntity.status(HttpStatus.UNAUTHORIZED)
          .body(Map.of("error", "Missing authenticated subject")));
    }

    String clientInterface = JwtAuthenticationGatewayFilter.normalizeClientInterface(rawInterface);
    String traceId = (tracer != null && tracer.currentSpan() != null)
        ? tracer.currentSpan().context().traceId()
        : correlationId;
    long startNs = System.nanoTime();

    Mono<Map> authCall = timedGet(authClient, "/api/auth/me", userId, correlationId, clientInterface);
    Mono<Map> streamsCall = timedGet(streamingClient, "/api/stream/sessions", userId, correlationId, clientInterface);
    Mono<Map> ledgerCall = timedGet(billingClient, "/api/billing/ledger", userId, correlationId, clientInterface);

    return Mono.zip(authCall, streamsCall, ledgerCall)
        .map(tuple -> {
          long totalMs = Math.round((System.nanoTime() - startNs) / 1_000_000.0);
          meterRegistry.timer("meridian.gateway.bootstrap.duration", "interface", clientInterface)
              .record(Duration.ofNanos(System.nanoTime() - startNs));

          Map<?, ?> authBody = tuple.getT1();
          Map<?, ?> streamBody = tuple.getT2();
          Map<?, ?> billingBody = tuple.getT3();

          return ResponseEntity.ok(Map.<String, Object>of(
              "traceId", traceId,
              "correlationId", correlationId,
              "clientInterface", clientInterface,
              "fanoutDurationMs", totalMs,
              "upstreamCalls", List.of(
                  Map.of("service", "auth-service", "endpoint", "/api/auth/me", "durationMs", authBody.get("_durationMs")),
                  Map.of("service", "streaming-service", "endpoint", "/api/stream/sessions", "durationMs", streamBody.get("_durationMs")),
                  Map.of("service", "billing-financing-service", "endpoint", "/api/billing/ledger", "durationMs", billingBody.get("_durationMs"))),
              "user", authBody.getOrDefault("user", Map.of()),
              "profiles", authBody.getOrDefault("profiles", List.of()),
              "activeStreams", streamBody.getOrDefault("activeStreams", List.of()),
              "invoices", billingBody.getOrDefault("invoices", List.of()),
              "financingContracts", billingBody.getOrDefault("financingContracts", List.of())));
        });
  }

  @SuppressWarnings("rawtypes")
  private Mono<Map> timedGet(
      WebClient client,
      String path,
      String userId,
      String correlationId,
      String clientInterface) {
    long t0 = System.nanoTime();
    return client.get()
        .uri(path)
        .header("X-Auth-User-Id", userId)
        .header("X-Correlation-Id", correlationId)
        .header("X-Client-Interface", clientInterface)
        .retrieve()
        .bodyToMono(Map.class)
        .timeout(Duration.ofSeconds(4))
        .map(body -> {
          long ms = Math.round((System.nanoTime() - t0) / 1_000_000.0);
          @SuppressWarnings("unchecked")
          Map<String, Object> copy = new java.util.HashMap<>(body);
          copy.put("_durationMs", ms);
          return (Map) copy;
        })
        .onErrorResume(ex -> Mono.just(Map.of("_durationMs", -1L, "error", ex.getClass().getSimpleName())));
  }
}
