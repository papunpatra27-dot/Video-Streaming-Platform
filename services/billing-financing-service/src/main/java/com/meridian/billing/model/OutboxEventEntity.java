package com.meridian.billing.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "kafka_outbox_events")
public class OutboxEventEntity {

  @Id
  private UUID id = UUID.randomUUID();

  @Column(nullable = false)
  private String topic;

  @Column(name = "aggregate_key", nullable = false)
  private String aggregateKey;

  @Column(name = "event_type", nullable = false)
  private String eventType;

  @Column(nullable = false)
  private String payload;

  @Column(nullable = false)
  private boolean published = false;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt = Instant.now();

  public OutboxEventEntity() {}

  public OutboxEventEntity(String topic, String aggregateKey, String eventType, String payload) {
    this.topic = topic;
    this.aggregateKey = aggregateKey;
    this.eventType = eventType;
    this.payload = payload;
  }

  public UUID getId() { return id; }
  public String getTopic() { return topic; }
  public String getAggregateKey() { return aggregateKey; }
  public String getEventType() { return eventType; }
  public String getPayload() { return payload; }
  public boolean isPublished() { return published; }
  public void setPublished(boolean published) { this.published = published; }
  public Instant getCreatedAt() { return createdAt; }
}
