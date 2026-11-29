package com.meridian.streaming.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "stream_session_audits")
public class StreamAuditEntity {

  @Id
  @Column(name = "session_id")
  private UUID sessionId;

  @Column(name = "user_id", nullable = false)
  private UUID userId;

  @Column(name = "profile_id")
  private String profileId;

  @Column(name = "title_id", nullable = false)
  private String titleId;

  @Column(nullable = false)
  private String quality;

  @Column(name = "device_label", nullable = false)
  private String deviceLabel;

  @Column(name = "client_interface", nullable = false)
  private String clientInterface = "web-cinema";

  @Column(name = "started_at", nullable = false)
  private Instant startedAt = Instant.now();

  @Column(name = "ended_at")
  private Instant endedAt;

  public UUID getSessionId() { return sessionId; }
  public void setSessionId(UUID sessionId) { this.sessionId = sessionId; }
  public UUID getUserId() { return userId; }
  public void setUserId(UUID userId) { this.userId = userId; }
  public String getProfileId() { return profileId; }
  public void setProfileId(String profileId) { this.profileId = profileId; }
  public String getTitleId() { return titleId; }
  public void setTitleId(String titleId) { this.titleId = titleId; }
  public String getQuality() { return quality; }
  public void setQuality(String quality) { this.quality = quality; }
  public String getDeviceLabel() { return deviceLabel; }
  public void setDeviceLabel(String deviceLabel) { this.deviceLabel = deviceLabel; }
  public String getClientInterface() { return clientInterface; }
  public void setClientInterface(String clientInterface) { this.clientInterface = clientInterface; }
  public Instant getStartedAt() { return startedAt; }
  public Instant getEndedAt() { return endedAt; }
  public void setEndedAt(Instant endedAt) { this.endedAt = endedAt; }
}
