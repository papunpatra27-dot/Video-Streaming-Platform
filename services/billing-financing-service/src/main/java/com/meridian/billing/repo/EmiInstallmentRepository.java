package com.meridian.billing.repo;

import com.meridian.billing.model.EmiInstallmentEntity;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface EmiInstallmentRepository extends JpaRepository<EmiInstallmentEntity, UUID> {
  List<EmiInstallmentEntity> findByContractIdOrderByInstallmentNumberAsc(UUID contractId);
  Optional<EmiInstallmentEntity> findFirstByContractIdAndStatusOrderByInstallmentNumberAsc(UUID contractId, String status);
}
