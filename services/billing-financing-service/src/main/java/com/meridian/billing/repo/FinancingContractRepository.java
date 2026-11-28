package com.meridian.billing.repo;

import com.meridian.billing.model.EmiInstallmentEntity;
import com.meridian.billing.model.FinancingContractEntity;
import com.meridian.billing.model.OutboxEventEntity;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface FinancingContractRepository extends JpaRepository<FinancingContractEntity, UUID> {
  Optional<FinancingContractEntity> findByIdAndUserId(UUID id, UUID userId);
  List<FinancingContractEntity> findByUserIdOrderByCreatedAtDesc(UUID userId);
}
