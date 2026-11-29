package com.meridian.streaming.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class TraceAndInterfaceMdcFilter extends OncePerRequestFilter {

  private static final Set<String> ALLOWED_INTERFACES = Set.of(
      "web-cinema", "mobile-ios", "smart-tv", "partner-api");

  @Override
  protected void doFilterInternal(
      HttpServletRequest request,
      HttpServletResponse response,
      FilterChain filterChain) throws ServletException, IOException {
    String correlationId = request.getHeader("X-Correlation-Id");
    if (correlationId == null || correlationId.isBlank()) {
      correlationId = UUID.randomUUID().toString();
    }
    String rawIface = request.getHeader("X-Client-Interface");
    String clientInterface = (rawIface != null && ALLOWED_INTERFACES.contains(rawIface.trim().toLowerCase()))
        ? rawIface.trim().toLowerCase()
        : "web-cinema";
    String userId = request.getHeader("X-Auth-User-Id");

    MDC.put("correlationId", correlationId);
    MDC.put("clientInterface", clientInterface);
    if (userId != null && !userId.isBlank()) {
      MDC.put("userId", userId);
    }
    response.setHeader("X-Correlation-Id", correlationId);
    response.setHeader("X-Client-Interface", clientInterface);

    try {
      filterChain.doFilter(request, response);
    } finally {
      MDC.remove("correlationId");
      MDC.remove("clientInterface");
      MDC.remove("userId");
    }
  }
}
