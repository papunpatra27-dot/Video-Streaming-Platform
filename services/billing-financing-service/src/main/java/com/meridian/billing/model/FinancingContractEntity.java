package com.meridian.billing.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "financing_contracts")
public class FinancingContractEntity {

  @Id
  private UUID id = UUID.randomUUID();

  @Column(name = "user_id", nullable = false)
  private UUID userId;

  @Column(name = "plan_id", nullable = false)
  private String planId;

  @Column(name = "principal_usd", nullable = false)
  private BigDecimal principalUsd;

  @Column(name = "down_payment_usd", nullable = false)
  private BigDecimal downPaymentUsd;

  @Column(name = "financed_amount_usd", nullable = false)
  private BigDecimal financedAmountUsd;

  @Column(name = "term_months", nullable = false)
  private int termMonths;

  @Column(name = "apr_percent", nullable = false)
  private BigDecimal aprPercent;

  @Column(name = "monthly_installment_usd", nullable = false)
  private BigDecimal monthlyInstallmentUsd;

  @Column(name = "remaining_balance_usd", nullable = false)
  private BigDecimal remainingBalanceUsd;

  @Column(name = "paid_installments", nullable = false)
  private int paidInstallments = 0;

  @Column(nullable = false)
  private String status = "active";

  @Column(name = "created_at", nullable = false)
  private Instant createdAt = Instant.now();

  public UUID getId() { return id; }
  public UUID getUserId() { return userId; }
  public void setUserId(UUID userId) { this.userId = userId; }
  public String getPlanId() { return planId; }
  public void setPlanId(String planId) { this.planId = planId; }
  public BigDecimal getPrincipalUsd() { return principalUsd; }
  public void setPrincipalUsd(BigDecimal principalUsd) { this.principalUsd = principalUsd; }
  public BigDecimal getDownPaymentUsd() { return downPaymentUsd; }
  public void setDownPaymentUsd(BigDecimal downPaymentUsd) { this.downPaymentUsd = downPaymentUsd; }
  public BigDecimal getFinancedAmountUsd() { return financedAmountUsd; }
  public void setFinancedAmountUsd(BigDecimal financedAmountUsd) { this.financedAmountUsd = financedAmountUsd; }
  public int getTermMonths() { return termMonths; }
  public void setTermMonths(int termMonths) { this.termMonths = termMonths; }
  public BigDecimal getAprPercent() { return aprPercent; }
  public void setAprPercent(BigDecimal aprPercent) { this.aprPercent = aprPercent; }
  public BigDecimal getMonthlyInstallmentUsd() { return monthlyInstallmentUsd; }
  public void setMonthlyInstallmentUsd(BigDecimal monthlyInstallmentUsd) { this.monthlyInstallmentUsd = monthlyInstallmentUsd; }
  public BigDecimal getRemainingBalanceUsd() { return remainingBalanceUsd; }
  public void setRemainingBalanceUsd(BigDecimal remainingBalanceUsd) { this.remainingBalanceUsd = remainingBalanceUsd; }
  public int getPaidInstallments() { return paidInstallments; }
  public void setPaidInstallments(int paidInstallments) { this.paidInstallments = paidInstallments; }
  public String getStatus() { return status; }
  public void setStatus(String status) { this.status = status; }
  public Instant getCreatedAt() { return createdAt; }
}
