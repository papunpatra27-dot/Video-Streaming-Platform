package com.meridian.auth.kafka;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.meridian.auth.repo.UserRepository;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class BillingTierSyncConsumer {

  private static final Logger log = LoggerFactory.getLogger(BillingTierSyncConsumer.class);
  private final UserRepository userRepository;
  private final ObjectMapper objectMapper;

  public BillingTierSyncConsumer(UserRepository userRepository, ObjectMapper objectMapper) {
    this.userRepository = userRepository;
    this.objectMapper = objectMapper;
  }

  @KafkaListener(topics = "meridian.billing.events", groupId = "auth-service-tier-sync")
  @Transactional
  public void handleBillingEvent(String payload) {
    try {
      JsonNode node = objectMapper.readTree(payload);
      String eventType = node.path("eventType").asText("");
      if (!"billing.subscription.activated".equals(eventType)
          && !"billing.emi.originated".equals(eventType)) {
        return;
      }
      UUID userId = UUID.fromString(node.path("userId").asText());
      String planId = node.path("planId").asText("free");
      String billingCycle = node.path("billingCycle").asText("monthly");

      userRepository.findById(userId).ifPresent(user -> {
        user.setPlanId(planId);
        user.setBillingCycle(billingCycle);
        user.setUpdatedAt(Instant.now());
        userRepository.save(user);
        log.info("kafka.auth.tier_synced userId={} planId={} cycle={}", userId, planId, billingCycle);
      });
    } catch (Exception ex) {
      log.error("kafka.auth.tier_sync_failed reason={}", ex.getMessage());
    }
  }
}
