package com.meridian.billing.repo;

import com.meridian.billing.model.OutboxEventEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface OutboxEventRepository extends JpaRepository<OutboxEventEntity, UUID> {
  List<OutboxEventEntity> findTop50ByPublishedFalseOrderByCreatedAtAsc();
  List<OutboxEventEntity> findTop30ByOrderByCreatedAtDesc();
}
