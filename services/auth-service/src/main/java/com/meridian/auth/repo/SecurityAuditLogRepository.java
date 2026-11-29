package com.meridian.auth.repo;

import com.meridian.auth.model.SecurityAuditLogEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SecurityAuditLogRepository extends JpaRepository<SecurityAuditLogEntity, UUID> {
  List<SecurityAuditLogEntity> findTop30ByUserIdOrderByCreatedAtDesc(UUID userId);
}
