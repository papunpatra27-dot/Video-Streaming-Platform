package com.meridian.gateway;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.proc.ConfigurableJWTProcessor;
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.tracing.Span;
import io.micrometer.tracing.Tracer;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import javax.crypto.SecretKey;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

@Component
public class JwtAuthenticationGatewayFilter implements GlobalFilter, Ordered {

  private static final Logger log = LoggerFactory.getLogger(JwtAuthenticationGatewayFilter.class);

  private static final Set<String> ALLOWED_INTERFACES = Set.of(
      "web-cinema", "mobile-ios", "smart-tv", "partner-api");

  private static final List<String> PUBLIC_PREFIXES = List.of(
      "/api/auth/login",
      "/api/auth/register",
      "/api/auth/demo-session",
      "/api/auth/oidc/",
      "/auth/oidc/callback",
      "/api/plans",
      "/api/catalog",
      "/api/events",
      "/api/metrics",
      "/api/billing/emi-preview",
      "/api/billing/webhooks/",
      "/actuator/health",
      "/actuator/prometheus"
  );

  private final SecretKey localSigningKey;
  private final ConfigurableJWTProcessor<SecurityContext> oidcProcessor;
  private final ReactiveStringRedisTemplate redisTemplate;
  private final MeterRegistry meterRegistry;
  private final Tracer tracer;

  public JwtAuthenticationGatewayFilter(
      @Value("${meridian.jwt.secret}") String jwtSecret,
      @Value("${meridian.oidc.jwk-set-uri:}") String jwkSetUri,
      @Value("${meridian.oidc.issuer-uri:}") String issuerUri,
      ReactiveStringRedisTemplate redisTemplate,
      MeterRegistry meterRegistry,
      ObjectProvider<Tracer> tracerProvider) {
    if (jwtSecret == null || jwtSecret.length() < 32) {
      throw new IllegalStateException("meridian.jwt.secret must be at least 32 characters");
    }
    this.localSigningKey = Keys.hmacShaKeyFor(jwtSecret.getBytes(StandardCharsets.UTF_8));
    this.oidcProcessor = buildOidcProcessor(jwkSetUri, issuerUri);
    this.redisTemplate = redisTemplate;
    this.meterRegistry = meterRegistry;
    this.tracer = tracerProvider.getIfAvailable();
  }

  private ConfigurableJWTProcessor<SecurityContext> buildOidcProcessor(
      String jwkSetUri, String issuerUri) {
    if (jwkSetUri == null || jwkSetUri.isBlank()) {
      return null;
    }
    try {
      JWKSource<SecurityContext> jwkSource = JWKSourceBuilder
          .create(URI.create(jwkSetUri.trim()).toURL())
          .build();
      ConfigurableJWTProcessor<SecurityContext> processor = new DefaultJWTProcessor<>();
      processor.setJWSKeySelector(new JWSVerificationKeySelector<>(
          Set.of(JWSAlgorithm.RS256, JWSAlgorithm.ES256), jwkSource));
      if (issuerUri != null && !issuerUri.isBlank()) {
        processor.setJWTClaimsSetVerifier(new DefaultJWTClaimsVerifier<>(
            new JWTClaimsSet.Builder().issuer(issuerUri.trim()).build(),
            Set.of("sub", "exp", "iss")));
      }
      log.info("security.gateway.oidc_jwks_enabled jwkSetUri={}", jwkSetUri);
      return processor;
    } catch (Exception ex) {
      throw new IllegalStateException("Invalid OIDC JWKS configuration: " + ex.getMessage(), ex);
    }
  }

  public static String normalizeClientInterface(String raw) {
    if (raw == null) return "web-cinema";
    String lower = raw.trim().toLowerCase();
    return ALLOWED_INTERFACES.contains(lower) ? lower : "web-cinema";
  }

  private String resolveTraceId() {
    if (tracer != null) {
      Span span = tracer.currentSpan();
      if (span != null && span.context() != null) {
        return span.context().traceId();
      }
    }
    return UUID.randomUUID().toString().replace("-", "");
  }

  private static String sha256Hex(String value) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256")
          .digest(value.getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(digest);
    } catch (Exception ex) {
      throw new IllegalStateException(ex);
    }
  }

  @Override
  public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
    String path = exchange.getRequest().getURI().getPath();
    String correlationId = exchange.getRequest().getHeaders().getFirst("X-Correlation-Id");
    if (correlationId == null || correlationId.isBlank()) {
      correlationId = UUID.randomUUID().toString();
    }
    String traceId = resolveTraceId();
    String clientInterface = normalizeClientInterface(
        exchange.getRequest().getHeaders().getFirst("X-Client-Interface"));

    exchange.getResponse().getHeaders().set("X-Correlation-Id", correlationId);
    exchange.getResponse().getHeaders().set("X-Trace-Id", traceId);
    exchange.getResponse().getHeaders().set("X-Client-Interface", clientInterface);

    boolean isPublic = PUBLIC_PREFIXES.stream().anyMatch(path::startsWith);
    String authHeader = exchange.getRequest().getHeaders().getFirst(HttpHeaders.AUTHORIZATION);

    if (isPublic) {
      meterRegistry.counter("meridian.gateway.requests", "interface", clientInterface, "auth", "public")
          .increment();
      ServerHttpRequest mutated = exchange.getRequest().mutate()
          .header("X-Correlation-Id", correlationId)
          .header("X-Trace-Id", traceId)
          .header("X-Client-Interface", clientInterface)
          .build();
      return chain.filter(exchange.mutate().request(mutated).build());
    }

    if (authHeader == null || !authHeader.startsWith("Bearer ")) {
      meterRegistry.counter("meridian.gateway.auth", "outcome", "missing", "interface", clientInterface)
          .increment();
      log.warn("security.gateway.missing_bearer correlationId={} traceId={} interface={} path={}",
          correlationId, traceId, clientInterface, path);
      exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
      return exchange.getResponse().setComplete();
    }

    String token = authHeader.substring(7).trim();
    String revocationKey = "meridian:revoked:jwt:" + sha256Hex(token);

    final String corrFinal = correlationId;
    return redisTemplate.hasKey(revocationKey)
        .onErrorReturn(Boolean.FALSE)
        .flatMap(revoked -> {
          if (Boolean.TRUE.equals(revoked)) {
            meterRegistry.counter("meridian.gateway.auth", "outcome", "revoked", "interface", clientInterface)
                .increment();
            log.warn("security.gateway.revoked_jwt correlationId={} traceId={} interface={} path={}",
                corrFinal, traceId, clientInterface, path);
            exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
            return exchange.getResponse().setComplete();
          }

          // 1. Validate local Meridian HS256 JWT issued by auth-service
          try {
            Claims claims = Jwts.parser()
                .verifyWith(localSigningKey)
                .build()
                .parseSignedClaims(token)
                .getPayload();

            meterRegistry.counter("meridian.gateway.auth", "outcome", "local_jwt", "interface", clientInterface)
                .increment();
            ServerHttpRequest mutated = exchange.getRequest().mutate()
                .header("X-Correlation-Id", corrFinal)
                .header("X-Trace-Id", traceId)
                .header("X-Client-Interface", clientInterface)
                .header("X-Auth-User-Id", claims.getSubject() != null ? claims.getSubject() : "")
                .header("X-Auth-Email", claims.get("email", String.class) != null ? claims.get("email", String.class) : "")
                .header("X-Auth-Provider", "local-jwt")
                .build();
            return chain.filter(exchange.mutate().request(mutated).build());
          } catch (JwtException localEx) {
            // 2. Fallback to external OIDC provider JWKS (RS256/ES256) when configured
            if (oidcProcessor != null) {
              try {
                JWTClaimsSet oidcClaims = oidcProcessor.process(token, null);
                String email = oidcClaims.getStringClaim("email");
                meterRegistry.counter("meridian.gateway.auth", "outcome", "oidc_jwks", "interface", clientInterface)
                    .increment();
                ServerHttpRequest mutated = exchange.getRequest().mutate()
                    .header("X-Correlation-Id", corrFinal)
                    .header("X-Trace-Id", traceId)
                    .header("X-Client-Interface", clientInterface)
                    .header("X-Auth-User-Id", oidcClaims.getSubject() != null ? oidcClaims.getSubject() : "")
                    .header("X-Auth-Email", email != null ? email : "")
                    .header("X-Auth-Provider", "oidc-jwks")
                    .build();
                return chain.filter(exchange.mutate().request(mutated).build());
              } catch (Exception oidcEx) {
                log.warn("security.gateway.invalid_oidc_jwt correlationId={} traceId={} path={} reason={}",
                    corrFinal, traceId, path, oidcEx.getClass().getSimpleName());
              }
            } else {
              log.warn("security.gateway.invalid_jwt correlationId={} traceId={} path={} reason={}",
                  corrFinal, traceId, path, localEx.getClass().getSimpleName());
            }
            meterRegistry.counter("meridian.gateway.auth", "outcome", "invalid", "interface", clientInterface)
                .increment();
            exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
            return exchange.getResponse().setComplete();
          }
        });
  }

  @Override
  public int getOrder() {
    return -100;
  }
}
