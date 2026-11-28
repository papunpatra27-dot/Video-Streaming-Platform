package com.meridian.streaming.repo;

import com.meridian.streaming.model.UserEntitlementEntity;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserEntitlementRepository extends JpaRepository<UserEntitlementEntity, UUID> {}
