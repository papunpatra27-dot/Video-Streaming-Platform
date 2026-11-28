package com.meridian.billing.kafka;

import com.meridian.billing.model.OutboxEventEntity;
import com.meridian.billing.repo.OutboxEventRepository;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class OutboxRelayScheduler {

  private static final Logger log = LoggerFactory.getLogger(OutboxRelayScheduler.class);
  private final OutboxEventRepository outboxRepository;
  private final KafkaTemplate<String, String> kafkaTemplate;

  public OutboxRelayScheduler(
      OutboxEventRepository outboxRepository,
      KafkaTemplate<String, String> kafkaTemplate) {
    this.outboxRepository = outboxRepository;
    this.kafkaTemplate = kafkaTemplate;
  }

  @Scheduled(fixedDelay = 1500)
  @Transactional
  public void relayPendingEvents() {
    List<OutboxEventEntity> pending = outboxRepository.findTop50ByPublishedFalseOrderByCreatedAtAsc();
    for (OutboxEventEntity event : pending) {
      try {
        kafkaTemplate.send(event.getTopic(), event.getAggregateKey(), event.getPayload()).get();
        event.setPublished(true);
        outboxRepository.save(event);
      } catch (Exception ex) {
        log.error("kafka.outbox.publish_failed eventId={} reason={}", event.getId(), ex.getMessage());
        break;
      }
    }
  }
}
