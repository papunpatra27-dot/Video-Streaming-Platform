package com.meridian.streaming.kafka;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.meridian.streaming.model.UserEntitlementEntity;
import com.meridian.streaming.repo.UserEntitlementRepository;
import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class EntitlementSyncConsumer {

  private static final Logger log = LoggerFactory.getLogger(EntitlementSyncConsumer.class);
  private final UserEntitlementRepository entitlementRepository;
  private final ObjectMapper objectMapper;

  public EntitlementSyncConsumer(
      UserEntitlementRepository entitlementRepository,
      ObjectMapper objectMapper) {
    this.entitlementRepository = entitlementRepository;
    this.objectMapper = objectMapper;
  }

  @KafkaListener(topics = "meridian.billing.events", groupId = "streaming-entitlement-sync")
  @Transactional
  public void onBillingEvent(String payload) {
    try {
      JsonNode node = objectMapper.readTree(payload);
      String eventType = node.path("eventType").asText("");
      UUID userId = UUID.fromString(node.path("userId").asText());

      UserEntitlementEntity ent = entitlementRepository.findById(userId)
          .orElseGet(() -> {
            UserEntitlementEntity e = new UserEntitlementEntity();
            e.setUserId(userId);
            return e;
          });

      if ("billing.subscription.activated".equals(eventType)
          || "billing.emi.originated".equals(eventType)) {
        ent.setPlanId(node.path("planId").asText("free"));
        ent.setUpdatedAt(Instant.now());
        entitlementRepository.save(ent);
        log.info("kafka.streaming.entitlement_updated userId={} planId={}", userId, ent.getPlanId());
      } else if ("billing.ppv.settled".equals(eventType)) {
        String titleId = node.path("titleId").asText("");
        if (!titleId.isBlank()) {
          Set<String> ids = new LinkedHashSet<>(
              Arrays.stream(ent.getPpvTitleIds().split(","))
                  .filter(s -> !s.isBlank()).toList());
          ids.add(titleId);
          ent.setPpvTitleIds(String.join(",", ids));
          ent.setUpdatedAt(Instant.now());
          entitlementRepository.save(ent);
          log.info("kafka.streaming.ppv_unlocked userId={} titleId={}", userId, titleId);
        }
      }
    } catch (Exception ex) {
      log.error("kafka.streaming.entitlement_sync_failed reason={}", ex.getMessage());
    }
  }
}
