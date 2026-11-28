package com.meridian.gateway;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import javax.crypto.SecretKey;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

@Component
public class JwtAuthenticationGatewayFilter implements GlobalFilter, Ordered {

  private static final Logger log = LoggerFactory.getLogger(JwtAuthenticationGatewayFilter.class);

  private static final List<String> PUBLIC_PREFIXES = List.of(
      "/api/auth/login",
      "/api/auth/register",
      "/api/auth/demo-session",
      "/api/plans",
      "/api/catalog",
      "/api/billing/emi-preview",
      "/api/billing/webhooks/",
      "/actuator/health"
  );

  private final SecretKey signingKey;

  public JwtAuthenticationGatewayFilter(@Value("${meridian.jwt.secret}") String jwtSecret) {
    if (jwtSecret == null || jwtSecret.length() < 32) {
      throw new IllegalStateException("meridian.jwt.secret must be at least 32 characters");
    }
    this.signingKey = Keys.hmacShaKeyFor(jwtSecret.getBytes(StandardCharsets.UTF_8));
  }

  @Override
  public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
    String path = exchange.getRequest().getURI().getPath();
    String correlationId = exchange.getRequest().getHeaders().getFirst("X-Correlation-Id");
    if (correlationId == null || correlationId.isBlank()) {
      correlationId = UUID.randomUUID().toString();
    }

    boolean isPublic = PUBLIC_PREFIXES.stream().anyMatch(path::startsWith);
    String authHeader = exchange.getRequest().getHeaders().getFirst(HttpHeaders.AUTHORIZATION);

    if (isPublic) {
      ServerHttpRequest mutated = exchange.getRequest().mutate()
          .header("X-Correlation-Id", correlationId)
          .build();
      return chain.filter(exchange.mutate().request(mutated).build());
    }

    if (authHeader == null || !authHeader.startsWith("Bearer ")) {
      log.warn("security.gateway.missing_bearer correlationId={} path={}", correlationId, path);
      exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
      return exchange.getResponse().setComplete();
    }

    String token = authHeader.substring(7).trim();
    try {
      Claims claims = Jwts.parser()
          .verifyWith(signingKey)
          .build()
          .parseSignedClaims(token)
          .getPayload();

      String userId = claims.getSubject();
      String email = claims.get("email", String.class);
      ServerHttpRequest mutated = exchange.getRequest().mutate()
          .header("X-Correlation-Id", correlationId)
          .header("X-Auth-User-Id", userId != null ? userId : "")
          .header("X-Auth-Email", email != null ? email : "")
          .build();

      return chain.filter(exchange.mutate().request(mutated).build());
    } catch (JwtException ex) {
      log.warn("security.gateway.invalid_jwt correlationId={} path={} reason={}",
          correlationId, path, ex.getClass().getSimpleName());
      exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
      return exchange.getResponse().setComplete();
    }
  }

  @Override
  public int getOrder() {
    return -100;
  }
}
