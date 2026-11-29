package com.meridian.streaming.repo;

import com.meridian.streaming.model.StreamAuditEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StreamAuditRepository extends JpaRepository<StreamAuditEntity, UUID> {
  List<StreamAuditEntity> findByUserIdAndEndedAtIsNullOrderByStartedAtDesc(UUID userId);
}
