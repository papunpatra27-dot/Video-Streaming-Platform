package com.meridian.auth.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "security_audit_logs")
public class SecurityAuditLogEntity {

  @Id
  private UUID id = UUID.randomUUID();

  @Column(name = "user_id")
  private UUID userId;

  @Column(name = "event_type", nullable = false)
  private String eventType;

  @Column(name = "ip_address")
  private String ipAddress;

  @Column(name = "correlation_id")
  private String correlationId;

  @Column(nullable = false)
  private String outcome;

  @Column
  private String detail;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt = Instant.now();

  public SecurityAuditLogEntity() {}

  public SecurityAuditLogEntity(
      UUID userId, String eventType, String ipAddress, String correlationId, String outcome, String detail) {
    this.userId = userId;
    this.eventType = eventType;
    this.ipAddress = ipAddress;
    this.correlationId = correlationId;
    this.outcome = outcome;
    this.detail = detail;
  }

  public UUID getId() { return id; }
  public UUID getUserId() { return userId; }
  public String getEventType() { return eventType; }
  public String getCorrelationId() { return correlationId; }
  public String getOutcome() { return outcome; }
  public String getDetail() { return detail; }
  public Instant getCreatedAt() { return createdAt; }
}
