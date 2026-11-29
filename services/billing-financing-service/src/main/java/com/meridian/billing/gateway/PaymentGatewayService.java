package com.meridian.billing.gateway;

import com.meridian.billing.model.OutboxEventEntity;
import com.meridian.billing.model.PaymentTransactionEntity;
import com.meridian.billing.repo.OutboxEventRepository;
import com.meridian.billing.repo.PaymentTransactionRepository;
import com.stripe.Stripe;
import com.stripe.model.Event;
import com.stripe.model.PaymentIntent;
import com.stripe.net.Webhook;
import com.stripe.param.PaymentIntentCreateParams;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PaymentGatewayService {

  private static final Logger log = LoggerFactory.getLogger(PaymentGatewayService.class);

  private final PaymentTransactionRepository txRepository;
  private final OutboxEventRepository outboxRepository;
  private final io.micrometer.core.instrument.MeterRegistry meterRegistry;
  private final String stripeSecretKey;
  private final String stripeWebhookSecret;
  private final String razorpayKeySecret;

  public PaymentGatewayService(
      PaymentTransactionRepository txRepository,
      OutboxEventRepository outboxRepository,
      io.micrometer.core.instrument.MeterRegistry meterRegistry,
      @Value("${meridian.gateway.stripe-secret-key:}") String stripeSecretKey,
      @Value("${meridian.gateway.stripe-webhook-secret:}") String stripeWebhookSecret,
      @Value("${meridian.gateway.razorpay-key-secret:}") String razorpayKeySecret) {
    this.txRepository = txRepository;
    this.outboxRepository = outboxRepository;
    this.meterRegistry = meterRegistry;
    this.stripeSecretKey = stripeSecretKey;
    this.stripeWebhookSecret = stripeWebhookSecret;
    this.razorpayKeySecret = razorpayKeySecret;
  }

  @Transactional
  public PaymentTransactionEntity processPayment(
      UUID userId,
      String idempotencyKey,
      String txType,
      String planId,
      String titleId,
      BigDecimal amountUsd,
      String paymentMethod,
      String cardLast4) {

    Optional<PaymentTransactionEntity> existing = txRepository.findByIdempotencyKey(idempotencyKey);
    if (existing.isPresent()) {
      meterRegistry.counter("meridian.billing.payments", "txType", txType, "outcome", "idempotent_replay").increment();
      log.info("billing.gateway.idempotent_replay key={} txId={}", idempotencyKey, existing.get().getId());
      return existing.get();
    }

    String provider = "upi".equalsIgnoreCase(paymentMethod) ? "razorpay" : "stripe";
    String intentId = "pi_" + UUID.randomUUID().toString().replace("-", "").substring(0, 18);
    String status = "settled";

    // Execute live Stripe PaymentIntent when STRIPE_SECRET_KEY is configured in EKS/K8s Secrets
    if ("stripe".equals(provider) && stripeSecretKey != null && !stripeSecretKey.isBlank()) {
      try {
        Stripe.apiKey = stripeSecretKey;
        long cents = amountUsd.multiply(BigDecimal.valueOf(100)).longValueExact();
        PaymentIntentCreateParams params = PaymentIntentCreateParams.builder()
            .setAmount(cents)
            .setCurrency("usd")
            .setDescription("Meridian " + txType + (planId != null ? " " + planId : ""))
            .putMetadata("userId", userId.toString())
            .build();
        PaymentIntent intent = PaymentIntent.create(params);
        intentId = intent.getId();
        status = "requires_confirmation".equals(intent.getStatus()) ? "authorized" : "settled";
      } catch (Exception ex) {
        meterRegistry.counter("meridian.billing.payments", "txType", txType, "outcome", "gateway_error").increment();
        log.error("billing.gateway.stripe_error userId={} reason={}", userId, ex.getMessage());
        throw new IllegalStateException("Payment gateway authorization failed: " + ex.getMessage());
      }
    }

    PaymentTransactionEntity tx = new PaymentTransactionEntity();
    tx.setUserId(userId);
    tx.setIdempotencyKey(idempotencyKey);
    tx.setGatewayProvider(provider);
    tx.setGatewayIntentId(intentId);
    tx.setTxType(txType);
    tx.setPlanId(planId);
    tx.setTitleId(titleId);
    tx.setAmountUsd(amountUsd);
    tx.setPaymentMethod(paymentMethod);
    tx.setCardLast4(cardLast4);
    tx.setStatus(status);
    tx.setReferenceCode("GW-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase());
    txRepository.save(tx);

    String eventType = "ppv".equals(txType)
        ? "billing.ppv.settled"
        : "billing.subscription.activated";

    String payload = String.format(
        "{\"eventType\":\"%s\",\"userId\":\"%s\",\"planId\":\"%s\",\"titleId\":\"%s\",\"amountUsd\":%s,\"reference\":\"%s\"}",
        eventType,
        userId,
        planId != null ? planId : "",
        titleId != null ? titleId : "",
        amountUsd.toPlainString(),
        tx.getReferenceCode());

    outboxRepository.save(new OutboxEventEntity(
        "meridian.billing.events", userId.toString(), eventType, payload));

    meterRegistry.counter("meridian.billing.payments", "txType", txType, "outcome", "settled").increment();
    log.info("billing.gateway.settled userId={} provider={} txId={} amount={}",
        userId, provider, tx.getId(), amountUsd);
    return tx;
  }

  @Transactional
  public void handleStripeWebhook(String rawBody, String signatureHeader) {
    if (stripeWebhookSecret == null || stripeWebhookSecret.isBlank()) {
      throw new IllegalStateException("STRIPE_WEBHOOK_SECRET is not configured");
    }
    try {
      Event event = Webhook.constructEvent(rawBody, signatureHeader, stripeWebhookSecret);
      if ("payment_intent.succeeded".equals(event.getType())) {
        event.getDataObjectDeserializer().getObject().ifPresent(obj -> {
          if (obj instanceof PaymentIntent pi) {
            txRepository.findByGatewayIntentId(pi.getId()).ifPresent(tx -> {
              tx.setStatus("settled");
              tx.setUpdatedAt(Instant.now());
              txRepository.save(tx);
            });
          }
        });
      }
    } catch (Exception ex) {
      log.warn("security.webhook.stripe_invalid_sig reason={}", ex.getMessage());
      throw new SecurityException("Invalid Stripe webhook signature");
    }
  }

  public boolean verifyRazorpayWebhook(String rawBody, String signatureHeader) {
    if (razorpayKeySecret == null || razorpayKeySecret.isBlank() || signatureHeader == null) {
      return false;
    }
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(razorpayKeySecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      String expected = HexFormat.of().formatHex(mac.doFinal(rawBody.getBytes(StandardCharsets.UTF_8)));
      return MessageDigest.isEqual(
          expected.getBytes(StandardCharsets.UTF_8),
          signatureHeader.getBytes(StandardCharsets.UTF_8));
    } catch (Exception ex) {
      return false;
    }
  }
}
