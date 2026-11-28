package com.meridian.auth.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "household_profiles")
public class ProfileEntity {

  @Id
  private UUID id;

  @Column(name = "user_id", nullable = false)
  private UUID userId;

  @Column(nullable = false)
  private String name;

  @Column(name = "avatar_color", nullable = false)
  private String avatarColor = "#D97706";

  @Column(name = "is_kids", nullable = false)
  private boolean kids = false;

  @Column(name = "max_maturity", nullable = false)
  private String maxMaturity = "R";

  @Column(name = "pin_hash")
  private String pinHash;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt = Instant.now();

  public UUID getId() { return id; }
  public void setId(UUID id) { this.id = id; }
  public UUID getUserId() { return userId; }
  public void setUserId(UUID userId) { this.userId = userId; }
  public String getName() { return name; }
  public void setName(String name) { this.name = name; }
  public String getAvatarColor() { return avatarColor; }
  public void setAvatarColor(String avatarColor) { this.avatarColor = avatarColor; }
  public boolean isKids() { return kids; }
  public void setKids(boolean kids) { this.kids = kids; }
  public String getMaxMaturity() { return maxMaturity; }
  public void setMaxMaturity(String maxMaturity) { this.maxMaturity = maxMaturity; }
  public String getPinHash() { return pinHash; }
  public void setPinHash(String pinHash) { this.pinHash = pinHash; }
  public Instant getCreatedAt() { return createdAt; }
}
