package com.meridian.billing.web;

import com.meridian.billing.EmiFinancingEngine;
import com.meridian.billing.gateway.PaymentGatewayService;
import com.meridian.billing.model.EmiInstallmentEntity;
import com.meridian.billing.model.FinancingContractEntity;
import com.meridian.billing.model.OutboxEventEntity;
import com.meridian.billing.model.PaymentTransactionEntity;
import com.meridian.billing.repo.EmiInstallmentRepository;
import com.meridian.billing.repo.FinancingContractRepository;
import com.meridian.billing.repo.OutboxEventRepository;
import com.meridian.billing.repo.PaymentTransactionRepository;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class BillingController {

  private final PaymentGatewayService gatewayService;
  private final EmiFinancingEngine emiEngine;
  private final PaymentTransactionRepository txRepository;
  private final FinancingContractRepository contractRepository;
  private final EmiInstallmentRepository installmentRepository;
  private final OutboxEventRepository outboxRepository;
  private final io.micrometer.core.instrument.MeterRegistry meterRegistry;

  public BillingController(
      PaymentGatewayService gatewayService,
      EmiFinancingEngine emiEngine,
      PaymentTransactionRepository txRepository,
      FinancingContractRepository contractRepository,
      EmiInstallmentRepository installmentRepository,
      OutboxEventRepository outboxRepository,
      io.micrometer.core.instrument.MeterRegistry meterRegistry) {
    this.gatewayService = gatewayService;
    this.emiEngine = emiEngine;
    this.txRepository = txRepository;
    this.contractRepository = contractRepository;
    this.installmentRepository = installmentRepository;
    this.outboxRepository = outboxRepository;
    this.meterRegistry = meterRegistry;
  }

  public record CheckoutRequest(
      String checkoutType,
      String planId,
      String billingCycle,
      String ppvTitleId,
      BigDecimal amountUsd,
      String paymentMethod,
      String cardLast4) {}

  public record FinanceRequest(
      String planId,
      BigDecimal downPaymentUsd,
      int termMonths,
      String paymentMethod,
      String cardLast4) {}

  public record EmiPreviewRequest(
      String planId,
      BigDecimal downPaymentUsd,
      int termMonths) {}

  @GetMapping("/plans")
  public Map<String, Object> plans() {
    List<Map<String, Object>> plans = List.of(
        Map.of(
            "id", "free",
            "name", "Free Ad-Supported",
            "monthlyPriceUsd", 0,
            "annualPriceUsd", 0,
            "maxConcurrentStreams", 1,
            "maxResolution", "720p HD",
            "emiEligible", false),
        Map.of(
            "id", "plus",
            "name", "Plus Standard",
            "monthlyPriceUsd", 12,
            "annualPriceUsd", 115,
            "maxConcurrentStreams", 2,
            "maxResolution", "1080p Full HD",
            "emiEligible", true),
        Map.of(
            "id", "premier",
            "name", "Premier 4K + Wealth",
            "monthlyPriceUsd", 24,
            "annualPriceUsd", 228,
            "maxConcurrentStreams", 4,
            "maxResolution", "4K HDR Dolby Vision",
            "emiEligible", true));
    return Map.of("plans", plans);
  }

  @PostMapping("/billing/emi-preview")
  public ResponseEntity<?> emiPreview(@RequestBody EmiPreviewRequest req) {
    String planId = req.planId() != null ? req.planId() : "premier";
    if (!"premier".equals(planId) && !"plus".equals(planId)) {
      return ResponseEntity.badRequest().body(Map.of("error", "Selected plan is not eligible for EMI financing."));
    }
    BigDecimal principal = "premier".equals(planId) ? new BigDecimal("228.00") : new BigDecimal("115.00");
    BigDecimal downPayment = req.downPaymentUsd() != null ? req.downPaymentUsd().max(BigDecimal.ZERO) : BigDecimal.ZERO;
    int term = (req.termMonths() == 3 || req.termMonths() == 6 || req.termMonths() == 12) ? req.termMonths() : 6;
    var schedule = emiEngine.computeSchedule("preview", principal, downPayment, term);
    return ResponseEntity.ok(Map.of(
        "planId", planId,
        "principalUsd", principal,
        "downPaymentUsd", downPayment,
        "termMonths", term,
        "aprPercent", schedule.aprPercent(),
        "financedAmountUsd", schedule.financedAmount(),
        "monthlyInstallmentUsd", schedule.monthlyInstallment(),
        "schedule", schedule.schedule()));
  }

  @PostMapping("/billing/checkout")
  public ResponseEntity<?> checkout(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
      @RequestBody CheckoutRequest req) {
    UUID userId = UUID.fromString(userIdHeader);
    String safeKey = (idempotencyKey != null && !idempotencyKey.isBlank())
        ? idempotencyKey
        : UUID.randomUUID().toString();

    PaymentTransactionEntity tx = gatewayService.processPayment(
        userId,
        safeKey,
        "ppv".equals(req.checkoutType()) ? "ppv" : "subscription",
        req.planId(),
        req.ppvTitleId(),
        req.amountUsd(),
        req.paymentMethod() != null ? req.paymentMethod() : "card",
        req.cardLast4());

    return ResponseEntity.ok(Map.of("transaction", tx));
  }

  @PostMapping("/billing/finance")
  @Transactional
  public ResponseEntity<?> originateEmi(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
      @RequestBody FinanceRequest req) {
    UUID userId = UUID.fromString(userIdHeader);
    BigDecimal principal = "premier".equals(req.planId())
        ? new BigDecimal("228.00")
        : new BigDecimal("115.00");

    var schedule = emiEngine.computeSchedule(
        userId.toString(), principal, req.downPaymentUsd(), req.termMonths());

    FinancingContractEntity contract = new FinancingContractEntity();
    contract.setUserId(userId);
    contract.setPlanId(req.planId());
    contract.setPrincipalUsd(principal);
    contract.setDownPaymentUsd(req.downPaymentUsd());
    contract.setFinancedAmountUsd(schedule.financedAmount());
    contract.setTermMonths(req.termMonths());
    contract.setAprPercent(schedule.aprPercent());
    contract.setMonthlyInstallmentUsd(schedule.monthlyInstallment());
    contract.setRemainingBalanceUsd(schedule.financedAmount());
    contractRepository.save(contract);

    for (var row : schedule.schedule()) {
      EmiInstallmentEntity inst = new EmiInstallmentEntity();
      inst.setContractId(contract.getId());
      inst.setInstallmentNumber(row.installmentNumber());
      inst.setDueDate(row.dueDate());
      inst.setAmountUsd(row.amount());
      inst.setPrincipalPortion(row.principalPortion());
      inst.setInterestPortion(row.interestPortion());
      installmentRepository.save(inst);
    }

    if (req.downPaymentUsd().compareTo(BigDecimal.ZERO) > 0) {
      String safeKey = (idempotencyKey != null && !idempotencyKey.isBlank())
          ? idempotencyKey
          : "emi-down-" + contract.getId();
      gatewayService.processPayment(
          userId, safeKey, "emi_downpayment", req.planId(), null,
          req.downPaymentUsd(), req.paymentMethod(), req.cardLast4());
    }

    outboxRepository.save(new OutboxEventEntity(
        "meridian.billing.events",
        userId.toString(),
        "billing.emi.originated",
        String.format("{\"eventType\":\"billing.emi.originated\",\"userId\":\"%s\",\"planId\":\"%s\",\"billingCycle\":\"annual\"}",
            userId, req.planId())));

    meterRegistry.counter("meridian.billing.emi.originated", "planId", req.planId() != null ? req.planId() : "premier")
        .increment();
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("contract", contract));
  }

  @PostMapping("/billing/finance/{contractId}/pay-installment")
  @Transactional
  public ResponseEntity<?> payNextInstallment(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @PathVariable UUID contractId) {
    UUID userId = UUID.fromString(userIdHeader);
    FinancingContractEntity contract = contractRepository.findByIdAndUserId(contractId, userId)
        .orElse(null);
    if (contract == null) {
      return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Contract not found"));
    }
    EmiInstallmentEntity next = installmentRepository
        .findFirstByContractIdAndStatusOrderByInstallmentNumberAsc(contractId, "upcoming")
        .orElse(null);
    if (next == null) {
      return ResponseEntity.badRequest().body(Map.of("error", "All installments settled"));
    }

    next.setStatus("paid");
    installmentRepository.save(next);
    contract.setPaidInstallments(contract.getPaidInstallments() + 1);
    contract.setRemainingBalanceUsd(
        contract.getRemainingBalanceUsd().subtract(next.getPrincipalPortion()).max(BigDecimal.ZERO));
    if (contract.getPaidInstallments() >= contract.getTermMonths()) {
      contract.setRemainingBalanceUsd(BigDecimal.ZERO);
      contract.setStatus("settled");
    }
    contractRepository.save(contract);

    return ResponseEntity.ok(Map.of("contract", contract, "paidInstallment", next));
  }

  @GetMapping("/billing/ledger")
  public Map<String, Object> ledger(@RequestHeader("X-Auth-User-Id") String userIdHeader) {
    UUID userId = UUID.fromString(userIdHeader);
    List<PaymentTransactionEntity> txs = txRepository.findByUserIdOrderByCreatedAtDesc(userId);
    List<FinancingContractEntity> contracts = contractRepository.findByUserIdOrderByCreatedAtDesc(userId);
    return Map.of("invoices", txs, "financingContracts", contracts);
  }

  @GetMapping("/events")
  public Map<String, Object> events() {
    List<Map<String, Object>> events = outboxRepository.findTop30ByOrderByCreatedAtDesc().stream()
        .map(ev -> Map.<String, Object>of(
            "id", ev.getId().toString(),
            "topic", ev.getTopic(),
            "key", ev.getAggregateKey(),
            "eventType", ev.getEventType(),
            "service", "billing-financing-service",
            "summary", ev.getPayload(),
            "published", ev.isPublished(),
            "timestamp", ev.getCreatedAt().toString()))
        .toList();
    return Map.of("events", events, "kafkaMode", "spring-kafka-outbox");
  }

  @PostMapping("/billing/webhooks/stripe")
  public ResponseEntity<?> stripeWebhook(
      @RequestHeader("Stripe-Signature") String sig,
      @RequestBody String rawBody) {
    gatewayService.handleStripeWebhook(rawBody, sig);
    return ResponseEntity.ok(Map.of("received", true));
  }

  @PostMapping("/billing/webhooks/razorpay")
  public ResponseEntity<?> razorpayWebhook(
      @RequestHeader("X-Razorpay-Signature") String sig,
      @RequestBody String rawBody) {
    if (!gatewayService.verifyRazorpayWebhook(rawBody, sig)) {
      return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Invalid signature"));
    }
    return ResponseEntity.ok(Map.of("received", true));
  }
}
