package com.meridian.billing.repo;

import com.meridian.billing.model.PaymentTransactionEntity;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PaymentTransactionRepository extends JpaRepository<PaymentTransactionEntity, UUID> {
  Optional<PaymentTransactionEntity> findByIdempotencyKey(String idempotencyKey);
  Optional<PaymentTransactionEntity> findByGatewayIntentId(String gatewayIntentId);
  List<PaymentTransactionEntity> findByUserIdOrderByCreatedAtDesc(UUID userId);
}
