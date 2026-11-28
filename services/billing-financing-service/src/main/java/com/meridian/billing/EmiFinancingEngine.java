package com.meridian.billing;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

@Service
public class EmiFinancingEngine {

  private static final MathContext MC = new MathContext(12, RoundingMode.HALF_UP);
  private final KafkaTemplate<String, String> kafkaTemplate;

  public EmiFinancingEngine(KafkaTemplate<String, String> kafkaTemplate) {
    this.kafkaTemplate = kafkaTemplate;
  }

  public FinancingSchedule computeSchedule(
      String userId, BigDecimal annualPrincipal, BigDecimal downPayment, int termMonths) {
    BigDecimal apr = switch (termMonths) {
      case 3 -> BigDecimal.ZERO;
      case 6 -> new BigDecimal("4.9");
      case 12 -> new BigDecimal("7.9");
      default -> throw new IllegalArgumentException("Supported EMI terms: 3, 6, or 12 months");
    };

    BigDecimal financed = annualPrincipal.subtract(downPayment).max(BigDecimal.ZERO)
        .setScale(2, RoundingMode.HALF_UP);
    BigDecimal monthlyRate = apr.divide(new BigDecimal("1200"), MC);

    BigDecimal installment;
    if (monthlyRate.compareTo(BigDecimal.ZERO) == 0) {
      installment = financed.divide(BigDecimal.valueOf(termMonths), 2, RoundingMode.HALF_UP);
    } else {
      BigDecimal onePlusR = BigDecimal.ONE.add(monthlyRate, MC);
      BigDecimal factor = onePlusR.pow(termMonths, MC);
      BigDecimal numerator = financed.multiply(monthlyRate, MC).multiply(factor, MC);
      BigDecimal denominator = factor.subtract(BigDecimal.ONE, MC);
      installment = numerator.divide(denominator, 2, RoundingMode.HALF_UP);
    }

    List<InstallmentRow> rows = new ArrayList<>();
    BigDecimal balance = financed;
    LocalDate today = LocalDate.now();

    for (int i = 1; i <= termMonths; i++) {
      BigDecimal interest = balance.multiply(monthlyRate).setScale(2, RoundingMode.HALF_UP);
      BigDecimal principalPortion = installment.subtract(interest).setScale(2, RoundingMode.HALF_UP);
      BigDecimal payment = installment;
      if (i == termMonths) {
        principalPortion = balance;
        payment = principalPortion.add(interest).setScale(2, RoundingMode.HALF_UP);
      }
      balance = balance.subtract(principalPortion).max(BigDecimal.ZERO);
      rows.add(new InstallmentRow(i, today.plusMonths(i), payment, principalPortion, interest));
    }

    kafkaTemplate.send(
        "meridian.billing.events",
        userId,
        String.format("{\"event\":\"billing.emi.calculated\",\"userId\":\"%s\",\"termMonths\":%d,\"apr\":%s}",
            userId, termMonths, apr.toPlainString()));

    return new FinancingSchedule(apr, financed, installment, rows);
  }

  public record InstallmentRow(
      int installmentNumber,
      LocalDate dueDate,
      BigDecimal amount,
      BigDecimal principalPortion,
      BigDecimal interestPortion) {}

  public record FinancingSchedule(
      BigDecimal aprPercent,
      BigDecimal financedAmount,
      BigDecimal monthlyInstallment,
      List<InstallmentRow> schedule) {}
}
