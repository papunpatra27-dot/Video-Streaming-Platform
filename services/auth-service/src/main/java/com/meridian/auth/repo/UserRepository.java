package com.meridian.auth.repo;

import com.meridian.auth.model.UserEntity;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserRepository extends JpaRepository<UserEntity, UUID> {
  Optional<UserEntity> findByEmailIgnoreCase(String email);
  Optional<UserEntity> findByOidcProviderAndOidcSubject(String oidcProvider, String oidcSubject);
  boolean existsByEmailIgnoreCase(String email);
}
