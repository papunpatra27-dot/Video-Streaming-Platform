package com.meridian.auth.web;

import com.meridian.auth.model.ProfileEntity;
import com.meridian.auth.model.SecurityAuditLogEntity;
import com.meridian.auth.model.UserEntity;
import com.meridian.auth.repo.ProfileRepository;
import com.meridian.auth.repo.SecurityAuditLogRepository;
import com.meridian.auth.repo.UserRepository;
import com.meridian.auth.security.JwtTokenProvider;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

  private static final Logger log = LoggerFactory.getLogger(AuthController.class);
  private static final String REVOKED_PREFIX = "meridian:revoked:jwt:";

  private final UserRepository userRepository;
  private final ProfileRepository profileRepository;
  private final SecurityAuditLogRepository auditRepository;
  private final PasswordEncoder passwordEncoder;
  private final JwtTokenProvider jwtTokenProvider;
  private final KafkaTemplate<String, String> kafkaTemplate;
  private final StringRedisTemplate redisTemplate;
  private final MeterRegistry meterRegistry;

  public AuthController(
      UserRepository userRepository,
      ProfileRepository profileRepository,
      SecurityAuditLogRepository auditRepository,
      PasswordEncoder passwordEncoder,
      JwtTokenProvider jwtTokenProvider,
      KafkaTemplate<String, String> kafkaTemplate,
      StringRedisTemplate redisTemplate,
      MeterRegistry meterRegistry) {
    this.userRepository = userRepository;
    this.profileRepository = profileRepository;
    this.auditRepository = auditRepository;
    this.passwordEncoder = passwordEncoder;
    this.jwtTokenProvider = jwtTokenProvider;
    this.kafkaTemplate = kafkaTemplate;
    this.redisTemplate = redisTemplate;
    this.meterRegistry = meterRegistry;
  }

  public record RegisterRequest(
      @NotBlank @Email String email,
      @NotBlank @Size(min = 2, max = 60) String name,
      @NotBlank @Size(min = 8, max = 128) String password) {}

  public record LoginRequest(
      @NotBlank @Email String email,
      @NotBlank String password) {}

  @PostMapping("/register")
  @Transactional
  public ResponseEntity<?> register(
      @Valid @RequestBody RegisterRequest req,
      @RequestHeader(value = "X-Correlation-Id", required = false) String correlationId,
      @RequestHeader(value = "X-Client-Interface", defaultValue = "web-cinema") String clientInterface,
      HttpServletRequest httpReq) {
    String cleanEmail = req.email().trim().toLowerCase();
    if (userRepository.existsByEmailIgnoreCase(cleanEmail)) {
      meterRegistry.counter("meridian.auth.attempts", "flow", "register", "outcome", "conflict", "interface", clientInterface)
          .increment();
      return ResponseEntity.status(HttpStatus.CONFLICT)
          .body(Map.of("error", "An account with this email already exists."));
    }

    UserEntity user = new UserEntity();
    user.setId(UUID.randomUUID());
    user.setEmail(cleanEmail);
    user.setFullName(req.name().trim());
    user.setPasswordHash(passwordEncoder.encode(req.password()));
    user.setPlanId("free");
    user.setBillingCycle("monthly");
    userRepository.save(user);

    ProfileEntity primary = new ProfileEntity();
    primary.setId(UUID.randomUUID());
    primary.setUserId(user.getId());
    primary.setName(user.getFullName().split("\\s+")[0]);
    primary.setAvatarColor("#D97706");
    primary.setKids(false);
    primary.setMaxMaturity("R");

    ProfileEntity kids = new ProfileEntity();
    kids.setId(UUID.randomUUID());
    kids.setUserId(user.getId());
    kids.setName("Kids");
    kids.setAvatarColor("#0284C7");
    kids.setKids(true);
    kids.setMaxMaturity("U");

    List<ProfileEntity> profiles = profileRepository.saveAll(List.of(primary, kids));

    auditRepository.save(new SecurityAuditLogEntity(
        user.getId(), "auth.user.registered", httpReq.getRemoteAddr(),
        correlationId, "SUCCESS", "Registered Free tier account via " + clientInterface));

    kafkaTemplate.send("meridian.auth.events", user.getId().toString(),
        String.format("{\"eventType\":\"auth.user.registered\",\"userId\":\"%s\",\"clientInterface\":\"%s\"}",
            user.getId(), clientInterface));

    meterRegistry.counter("meridian.auth.attempts", "flow", "register", "outcome", "success", "interface", clientInterface)
        .increment();
    log.info("security.auth.registered userId={} correlationId={} interface={}", user.getId(), correlationId, clientInterface);

    String token = jwtTokenProvider.issueToken(user.getId(), user.getEmail(), user.getPlanId());
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
        "token", token,
        "user", sanitizeUser(user),
        "profiles", profiles.stream().map(ProfileController::sanitizeProfile).toList()));
  }

  @PostMapping("/login")
  @Transactional
  public ResponseEntity<?> login(
      @Valid @RequestBody LoginRequest req,
      @RequestHeader(value = "X-Correlation-Id", required = false) String correlationId,
      @RequestHeader(value = "X-Client-Interface", defaultValue = "web-cinema") String clientInterface,
      HttpServletRequest httpReq) {
    String cleanEmail = req.email().trim().toLowerCase();
    UserEntity user = userRepository.findByEmailIgnoreCase(cleanEmail).orElse(null);

    if (user == null || user.getPasswordHash() == null
        || !passwordEncoder.matches(req.password(), user.getPasswordHash())) {
      auditRepository.save(new SecurityAuditLogEntity(
          user != null ? user.getId() : null, "auth.login.failed", httpReq.getRemoteAddr(),
          correlationId, "DENIED", "Invalid credentials via " + clientInterface));
      kafkaTemplate.send("meridian.security.audit", cleanEmail,
          String.format("{\"eventType\":\"auth.login.failed\",\"outcome\":\"DENIED\",\"correlationId\":\"%s\",\"detail\":\"Invalid credentials\"}",
              correlationId != null ? correlationId : ""));
      meterRegistry.counter("meridian.auth.attempts", "flow", "login", "outcome", "denied", "interface", clientInterface)
          .increment();
      log.warn("security.auth.login_denied correlationId={} interface={}", correlationId, clientInterface);
      return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
          .body(Map.of("error", "Invalid email or password."));
    }

    List<ProfileEntity> profiles = profileRepository.findByUserIdOrderByCreatedAtAsc(user.getId());
    auditRepository.save(new SecurityAuditLogEntity(
        user.getId(), "auth.user.signed_in", httpReq.getRemoteAddr(),
        correlationId, "SUCCESS", "JWT issued via " + clientInterface));

    kafkaTemplate.send("meridian.auth.events", user.getId().toString(),
        String.format("{\"eventType\":\"auth.user.signed_in\",\"userId\":\"%s\",\"clientInterface\":\"%s\"}",
            user.getId(), clientInterface));
    kafkaTemplate.send("meridian.security.audit", user.getId().toString(),
        String.format("{\"eventType\":\"auth.user.signed_in\",\"userId\":\"%s\",\"outcome\":\"SUCCESS\",\"correlationId\":\"%s\",\"detail\":\"JWT issued\"}",
            user.getId(), correlationId != null ? correlationId : ""));
    meterRegistry.counter("meridian.auth.attempts", "flow", "login", "outcome", "success", "interface", clientInterface)
        .increment();

    String token = jwtTokenProvider.issueToken(user.getId(), user.getEmail(), user.getPlanId());
    return ResponseEntity.ok(Map.of(
        "token", token,
        "user", sanitizeUser(user),
        "profiles", profiles.stream().map(ProfileController::sanitizeProfile).toList()));
  }

  @PostMapping("/logout")
  @Transactional
  public ResponseEntity<?> logout(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader,
      @RequestHeader(value = "X-Correlation-Id", required = false) String correlationId,
      @RequestHeader(value = "X-Client-Interface", defaultValue = "web-cinema") String clientInterface,
      HttpServletRequest httpReq) {
    UUID userId = UUID.fromString(userIdHeader);
    if (authHeader != null && authHeader.startsWith("Bearer ")) {
      String token = authHeader.substring(7).trim();
      redisTemplate.opsForValue().set(REVOKED_PREFIX + sha256Hex(token), userId.toString(), Duration.ofHours(24));
    }
    auditRepository.save(new SecurityAuditLogEntity(
        userId, "auth.user.logged_out", httpReq.getRemoteAddr(),
        correlationId, "SUCCESS", "JWT revoked in Redis blocklist (" + clientInterface + ")"));
    kafkaTemplate.send("meridian.auth.events", userId.toString(),
        String.format("{\"eventType\":\"auth.user.logged_out\",\"userId\":\"%s\",\"clientInterface\":\"%s\"}",
            userId, clientInterface));
    meterRegistry.counter("meridian.auth.attempts", "flow", "logout", "outcome", "success", "interface", clientInterface)
        .increment();
    return ResponseEntity.ok(Map.of("revoked", true));
  }

  @GetMapping("/me")
  public ResponseEntity<?> me(@RequestHeader("X-Auth-User-Id") String userIdHeader) {
    UUID userId = UUID.fromString(userIdHeader);
    UserEntity user = userRepository.findById(userId)
        .orElseThrow(() -> new IllegalArgumentException("User not found"));
    List<ProfileEntity> profiles = profileRepository.findByUserIdOrderByCreatedAtAsc(userId);
    return ResponseEntity.ok(Map.of(
        "user", sanitizeUser(user),
        "profiles", profiles.stream().map(ProfileController::sanitizeProfile).toList()));
  }

  @GetMapping("/security-logs")
  public ResponseEntity<?> securityLogs(@RequestHeader("X-Auth-User-Id") String userIdHeader) {
    UUID userId = UUID.fromString(userIdHeader);
    List<Map<String, Object>> logs = auditRepository.findTop30ByUserIdOrderByCreatedAtDesc(userId).stream()
        .map(entry -> Map.<String, Object>of(
            "id", entry.getId().toString(),
            "correlationId", entry.getCorrelationId() != null ? entry.getCorrelationId() : "",
            "eventType", entry.getEventType(),
            "userId", entry.getUserId() != null ? entry.getUserId().toString() : "",
            "outcome", entry.getOutcome(),
            "detail", entry.getDetail() != null ? entry.getDetail() : "",
            "timestamp", entry.getCreatedAt().toString()))
        .toList();
    return ResponseEntity.ok(Map.of("logs", logs));
  }

  private static String sha256Hex(String value) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256")
          .digest(value.getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(digest);
    } catch (Exception ex) {
      throw new IllegalStateException(ex);
    }
  }

  private Map<String, Object> sanitizeUser(UserEntity u) {
    return Map.of(
        "id", u.getId().toString(),
        "email", u.getEmail(),
        "name", u.getFullName(),
        "planId", u.getPlanId(),
        "billingCycle", u.getBillingCycle(),
        "createdAt", u.getCreatedAt().toString());
  }
}
