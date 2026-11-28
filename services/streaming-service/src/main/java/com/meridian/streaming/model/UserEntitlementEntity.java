package com.meridian.streaming.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "user_entitlements")
public class UserEntitlementEntity {

  @Id
  @Column(name = "user_id")
  private UUID userId;

  @Column(name = "plan_id", nullable = false)
  private String planId = "free";

  @Column(name = "ppv_title_ids", nullable = false)
  private String ppvTitleIds = "";

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  public UUID getUserId() { return userId; }
  public void setUserId(UUID userId) { this.userId = userId; }
  public String getPlanId() { return planId; }
  public void setPlanId(String planId) { this.planId = planId; }
  public String getPpvTitleIds() { return ppvTitleIds; }
  public void setPpvTitleIds(String ppvTitleIds) { this.ppvTitleIds = ppvTitleIds; }
  public Instant getUpdatedAt() { return updatedAt; }
  public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
