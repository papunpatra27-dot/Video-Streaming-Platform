package com.meridian.billing.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

@Entity
@Table(name = "emi_installments")
public class EmiInstallmentEntity {

  @Id
  private UUID id = UUID.randomUUID();

  @Column(name = "contract_id", nullable = false)
  private UUID contractId;

  @Column(name = "installment_number", nullable = false)
  private int installmentNumber;

  @Column(name = "due_date", nullable = false)
  private LocalDate dueDate;

  @Column(name = "amount_usd", nullable = false)
  private BigDecimal amountUsd;

  @Column(name = "principal_portion", nullable = false)
  private BigDecimal principalPortion;

  @Column(name = "interest_portion", nullable = false)
  private BigDecimal interestPortion;

  @Column(nullable = false)
  private String status = "upcoming";

  public UUID getId() { return id; }
  public UUID getContractId() { return contractId; }
  public void setContractId(UUID contractId) { this.contractId = contractId; }
  public int getInstallmentNumber() { return installmentNumber; }
  public void setInstallmentNumber(int installmentNumber) { this.installmentNumber = installmentNumber; }
  public LocalDate getDueDate() { return dueDate; }
  public void setDueDate(LocalDate dueDate) { this.dueDate = dueDate; }
  public BigDecimal getAmountUsd() { return amountUsd; }
  public void setAmountUsd(BigDecimal amountUsd) { this.amountUsd = amountUsd; }
  public BigDecimal getPrincipalPortion() { return principalPortion; }
  public void setPrincipalPortion(BigDecimal principalPortion) { this.principalPortion = principalPortion; }
  public BigDecimal getInterestPortion() { return interestPortion; }
  public void setInterestPortion(BigDecimal interestPortion) { this.interestPortion = interestPortion; }
  public String getStatus() { return status; }
  public void setStatus(String status) { this.status = status; }
}
