package com.meridian.billing.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "payment_transactions")
public class PaymentTransactionEntity {

  @Id
  private UUID id = UUID.randomUUID();

  @Column(name = "user_id", nullable = false)
  private UUID userId;

  @Column(name = "idempotency_key", nullable = false, unique = true)
  private String idempotencyKey;

  @Column(name = "gateway_provider", nullable = false)
  private String gatewayProvider;

  @Column(name = "gateway_intent_id", nullable = false)
  private String gatewayIntentId;

  @Column(name = "tx_type", nullable = false)
  private String txType;

  @Column(name = "plan_id")
  private String planId;

  @Column(name = "title_id")
  private String titleId;

  @Column(name = "amount_usd", nullable = false)
  private BigDecimal amountUsd;

  @Column(name = "payment_method", nullable = false)
  private String paymentMethod;

  @Column(name = "card_last4")
  private String cardLast4;

  @Column(nullable = false)
  private String status;

  @Column(name = "reference_code", nullable = false, unique = true)
  private String referenceCode;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt = Instant.now();

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  public UUID getId() { return id; }
  public UUID getUserId() { return userId; }
  public void setUserId(UUID userId) { this.userId = userId; }
  public String getIdempotencyKey() { return idempotencyKey; }
  public void setIdempotencyKey(String idempotencyKey) { this.idempotencyKey = idempotencyKey; }
  public String getGatewayProvider() { return gatewayProvider; }
  public void setGatewayProvider(String gatewayProvider) { this.gatewayProvider = gatewayProvider; }
  public String getGatewayIntentId() { return gatewayIntentId; }
  public void setGatewayIntentId(String gatewayIntentId) { this.gatewayIntentId = gatewayIntentId; }
  public String getTxType() { return txType; }
  public void setTxType(String txType) { this.txType = txType; }
  public String getPlanId() { return planId; }
  public void setPlanId(String planId) { this.planId = planId; }
  public String getTitleId() { return titleId; }
  public void setTitleId(String titleId) { this.titleId = titleId; }
  public BigDecimal getAmountUsd() { return amountUsd; }
  public void setAmountUsd(BigDecimal amountUsd) { this.amountUsd = amountUsd; }
  public String getPaymentMethod() { return paymentMethod; }
  public void setPaymentMethod(String paymentMethod) { this.paymentMethod = paymentMethod; }
  public String getCardLast4() { return cardLast4; }
  public void setCardLast4(String cardLast4) { this.cardLast4 = cardLast4; }
  public String getStatus() { return status; }
  public void setStatus(String status) { this.status = status; }
  public String getReferenceCode() { return referenceCode; }
  public void setReferenceCode(String referenceCode) { this.referenceCode = referenceCode; }
  public Instant getCreatedAt() { return createdAt; }
  public Instant getUpdatedAt() { return updatedAt; }
  public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
