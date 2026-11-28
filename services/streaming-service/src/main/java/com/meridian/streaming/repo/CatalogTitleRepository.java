package com.meridian.streaming.repo;

import com.meridian.streaming.model.CatalogTitleEntity;
import com.meridian.streaming.model.StreamAuditEntity;
import com.meridian.streaming.model.UserEntitlementEntity;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CatalogTitleRepository extends JpaRepository<CatalogTitleEntity, String> {}
