package com.meridian.auth.kafka;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.meridian.auth.model.SecurityAuditLogEntity;
import com.meridian.auth.repo.SecurityAuditLogRepository;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class SecurityAuditKafkaConsumer {

  private static final Logger log = LoggerFactory.getLogger(SecurityAuditKafkaConsumer.class);
  private final SecurityAuditLogRepository auditRepository;
  private final ObjectMapper objectMapper;

  public SecurityAuditKafkaConsumer(
      SecurityAuditLogRepository auditRepository,
      ObjectMapper objectMapper) {
    this.auditRepository = auditRepository;
    this.objectMapper = objectMapper;
  }

  @KafkaListener(topics = "meridian.security.audit", groupId = "auth-service-security-audit")
  @Transactional
  public void onSecurityAuditEvent(String payload) {
    try {
      JsonNode node = objectMapper.readTree(payload);
      String rawUserId = node.path("userId").asText("");
      UUID userId = rawUserId.isBlank() ? null : UUID.fromString(rawUserId);
      String eventType = node.path("eventType").asText("security.event");
      String outcome = node.path("outcome").asText("SUCCESS");
      String correlationId = node.path("correlationId").asText("");
      String detail = node.path("detail").asText("Kafka cross-service security audit event");

      auditRepository.save(new SecurityAuditLogEntity(
          userId, eventType, null, correlationId, outcome, detail));
    } catch (Exception ex) {
      log.error("kafka.security_audit.consume_failed reason={}", ex.getMessage());
      throw new IllegalStateException("Failed to persist Kafka security audit record", ex);
    }
  }
}
