package com.meridian.billing.web;

import io.micrometer.tracing.Tracer;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
import java.util.NoSuchElementException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class GlobalExceptionHandler {

  private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);
  private final Tracer tracer;

  public GlobalExceptionHandler(ObjectProvider<Tracer> tracerProvider) {
    this.tracer = tracerProvider.getIfAvailable();
  }

  @ExceptionHandler(MethodArgumentNotValidException.class)
  public ResponseEntity<Map<String, Object>> handleValidation(
      MethodArgumentNotValidException ex, HttpServletRequest req) {
    return build(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Invalid payment or financing parameters.", req);
  }

  @ExceptionHandler(IllegalArgumentException.class)
  public ResponseEntity<Map<String, Object>> handleBadRequest(
      IllegalArgumentException ex, HttpServletRequest req) {
    return build(HttpStatus.BAD_REQUEST, "BAD_REQUEST", ex.getMessage(), req);
  }

  @ExceptionHandler(SecurityException.class)
  public ResponseEntity<Map<String, Object>> handleForbidden(
      SecurityException ex, HttpServletRequest req) {
    return build(HttpStatus.FORBIDDEN, "FORBIDDEN", ex.getMessage(), req);
  }

  @ExceptionHandler(IllegalStateException.class)
  public ResponseEntity<Map<String, Object>> handleGatewayError(
      IllegalStateException ex, HttpServletRequest req) {
    return build(HttpStatus.BAD_GATEWAY, "GATEWAY_ERROR", ex.getMessage(), req);
  }

  @ExceptionHandler(NoSuchElementException.class)
  public ResponseEntity<Map<String, Object>> handleNotFound(
      NoSuchElementException ex, HttpServletRequest req) {
    return build(HttpStatus.NOT_FOUND, "NOT_FOUND", "Billing record not found.", req);
  }

  @ExceptionHandler(Exception.class)
  public ResponseEntity<Map<String, Object>> handleGeneric(
      Exception ex, HttpServletRequest req) {
    log.error("billing.unhandled_exception path={} reason={}", req.getRequestURI(), ex.getMessage(), ex);
    return build(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An unexpected billing error occurred.", req);
  }

  private ResponseEntity<Map<String, Object>> build(
      HttpStatus status, String code, String message, HttpServletRequest req) {
    String traceId = (tracer != null && tracer.currentSpan() != null)
        ? tracer.currentSpan().context().traceId()
        : "";
    String correlationId = MDC.get("correlationId");
    return ResponseEntity.status(status).body(Map.of(
        "error", message != null ? message : status.getReasonPhrase(),
        "code", code,
        "traceId", traceId != null ? traceId : "",
        "correlationId", correlationId != null ? correlationId : "",
        "timestamp", Instant.now().toString(),
        "path", req.getRequestURI()));
  }
}
