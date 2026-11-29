package com.meridian.streaming.web;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.meridian.streaming.ConcurrentStreamRedisService;
import com.meridian.streaming.ConcurrentStreamRedisService.ConcurrencyLimitExceededException;
import com.meridian.streaming.model.CatalogTitleEntity;
import com.meridian.streaming.model.StreamAuditEntity;
import com.meridian.streaming.model.UserEntitlementEntity;
import com.meridian.streaming.repo.CatalogTitleRepository;
import com.meridian.streaming.repo.StreamAuditRepository;
import com.meridian.streaming.repo.UserEntitlementRepository;
import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class StreamController {

  private static final Logger log = LoggerFactory.getLogger(StreamController.class);
  private static final Map<String, Integer> TIER_RANK = Map.of("free", 0, "plus", 1, "premier", 2);
  private static final String REDIS_CATALOG_KEY = "meridian:catalog:titles";

  private final CatalogTitleRepository catalogRepository;
  private final UserEntitlementRepository entitlementRepository;
  private final StreamAuditRepository auditRepository;
  private final ConcurrentStreamRedisService redisService;
  private final StringRedisTemplate stringRedisTemplate;
  private final KafkaTemplate<String, String> kafkaTemplate;
  private final MeterRegistry meterRegistry;
  private final ObjectMapper objectMapper;
  private final byte[] streamHmacSecret;

  public StreamController(
      CatalogTitleRepository catalogRepository,
      UserEntitlementRepository entitlementRepository,
      StreamAuditRepository auditRepository,
      ConcurrentStreamRedisService redisService,
      StringRedisTemplate stringRedisTemplate,
      KafkaTemplate<String, String> kafkaTemplate,
      MeterRegistry meterRegistry,
      ObjectMapper objectMapper,
      @Value("${meridian.stream.hmac-secret}") String hmacSecret) {
    this.catalogRepository = catalogRepository;
    this.entitlementRepository = entitlementRepository;
    this.auditRepository = auditRepository;
    this.redisService = redisService;
    this.stringRedisTemplate = stringRedisTemplate;
    this.kafkaTemplate = kafkaTemplate;
    this.meterRegistry = meterRegistry;
    this.objectMapper = objectMapper;
    this.streamHmacSecret = hmacSecret.getBytes(StandardCharsets.UTF_8);
  }

  public record AuthorizeRequest(String titleId, String profileId, String deviceLabel, String quality) {}
  public record HeartbeatRequest(String sessionId, String titleId) {}

  @GetMapping("/catalog")
  public Map<String, Object> catalog() {
    try {
      String cached = stringRedisTemplate.opsForValue().get(REDIS_CATALOG_KEY);
      if (cached != null && !cached.isBlank()) {
        List<CatalogTitleEntity> list = objectMapper.readValue(cached, new TypeReference<>() {});
        meterRegistry.counter("meridian.catalog.cache", "result", "hit").increment();
        return Map.of("titles", list, "cache", "redis-hit");
      }
    } catch (Exception ignored) {
      // Fallback to PostgreSQL on cache miss/error
    }
    List<CatalogTitleEntity> titles = catalogRepository.findAll();
    try {
      stringRedisTemplate.opsForValue().set(
          REDIS_CATALOG_KEY, objectMapper.writeValueAsString(titles), Duration.ofSeconds(60));
    } catch (Exception ignored) {
      // Non-fatal if cache write fails
    }
    meterRegistry.counter("meridian.catalog.cache", "result", "miss").increment();
    return Map.of("titles", titles, "cache", "postgres-origin");
  }

  @GetMapping("/stream/sessions")
  public Map<String, Object> activeSessions(@RequestHeader("X-Auth-User-Id") String userIdHeader) {
    UUID userId = UUID.fromString(userIdHeader);
    List<StreamAuditEntity> active = auditRepository.findByUserIdAndEndedAtIsNullOrderByStartedAtDesc(userId);
    return Map.of("activeStreams", active);
  }

  @PostMapping("/stream/authorize")
  @Transactional
  public ResponseEntity<?> authorize(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @RequestHeader(value = "X-Client-Interface", defaultValue = "web-cinema") String clientInterface,
      @RequestBody AuthorizeRequest req) {
    UUID userId = UUID.fromString(userIdHeader);
    CatalogTitleEntity title = catalogRepository.findById(req.titleId()).orElse(null);
    if (title == null) {
      return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Title not found"));
    }

    UserEntitlementEntity ent = entitlementRepository.findById(userId).orElseGet(() -> {
      UserEntitlementEntity fallback = new UserEntitlementEntity();
      fallback.setUserId(userId);
      fallback.setPlanId("free");
      return fallback;
    });

    boolean hasTier = TIER_RANK.getOrDefault(ent.getPlanId(), 0)
        >= TIER_RANK.getOrDefault(title.getAccessTier(), 0);
    boolean hasPpv = Arrays.asList(ent.getPpvTitleIds().split(",")).contains(title.getId());

    if (!hasTier && !hasPpv) {
      meterRegistry.counter("meridian.stream.authorizations", "outcome", "tier_denied", "interface", clientInterface)
          .increment();
      kafkaTemplate.send("meridian.stream.events", userId.toString(),
          String.format("{\"eventType\":\"stream.entitlement.denied\",\"userId\":\"%s\",\"titleId\":\"%s\",\"clientInterface\":\"%s\"}",
              userId, title.getId(), clientInterface));
      return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
          "code", "TIER_REQUIRED",
          "requiredTier", title.getAccessTier(),
          "error", "Upgrade plan or purchase single-title pass to stream " + title.getTitle()));
    }

    int maxConcurrent = switch (ent.getPlanId()) {
      case "premier" -> 4;
      case "plus" -> 2;
      default -> 1;
    };

    UUID sessionId = UUID.randomUUID();
    try {
      var slot = redisService.authorizeSlot(userId.toString(), sessionId.toString(), title.getId(), maxConcurrent);
      StreamAuditEntity audit = new StreamAuditEntity();
      audit.setSessionId(sessionId);
      audit.setUserId(userId);
      audit.setProfileId(req.profileId());
      audit.setTitleId(title.getId());
      audit.setQuality(req.quality() != null ? req.quality() : "Auto");
      audit.setDeviceLabel(req.deviceLabel() != null ? req.deviceLabel() : "Web Player");
      audit.setClientInterface(clientInterface);
      auditRepository.save(audit);

      String streamToken = signHmac(sessionId + ":" + userId + ":" + title.getId());
      meterRegistry.counter("meridian.stream.authorizations", "outcome", "authorized", "interface", clientInterface)
          .increment();
      kafkaTemplate.send("meridian.stream.events", userId.toString(),
          String.format("{\"eventType\":\"stream.session.authorized\",\"userId\":\"%s\",\"titleId\":\"%s\",\"sessionId\":\"%s\",\"clientInterface\":\"%s\"}",
              userId, title.getId(), sessionId, clientInterface));
      log.info("stream.authorized userId={} titleId={} sessionId={} interface={}",
          userId, title.getId(), sessionId, clientInterface);
      return ResponseEntity.ok(Map.of(
          "sessionId", sessionId.toString(),
          "streamToken", streamToken,
          "clientInterface", clientInterface,
          "manifestUrl", "/api/stream/manifest/" + title.getId() + ".m3u8?sessionId=" + sessionId + "&token=" + streamToken,
          "activeCount", slot.activeCount(),
          "maxStreams", slot.maxAllowed()));
    } catch (ConcurrencyLimitExceededException ex) {
      meterRegistry.counter("meridian.stream.authorizations", "outcome", "concurrency_denied", "interface", clientInterface)
          .increment();
      kafkaTemplate.send("meridian.stream.events", userId.toString(),
          String.format("{\"eventType\":\"stream.concurrency.limit_reached\",\"userId\":\"%s\",\"limit\":%d}",
              userId, ex.getLimit()));
      return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
          "code", "CONCURRENCY_LIMIT_REACHED",
          "maxStreams", ex.getLimit(),
          "activeSessions", ex.getActiveSessions(),
          "error", ex.getMessage()));
    }
  }

  @PostMapping("/stream/heartbeat")
  public ResponseEntity<?> heartbeat(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @RequestBody HeartbeatRequest req) {
    redisService.heartbeat(userIdHeader, req.sessionId() + ":" + req.titleId());
    return ResponseEntity.ok(Map.of("ok", true));
  }

  @DeleteMapping("/stream/sessions/{sessionId}")
  @Transactional
  public ResponseEntity<?> release(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @PathVariable UUID sessionId,
      @RequestParam(defaultValue = "") String titleId) {
    redisService.releaseSlot(userIdHeader, sessionId + ":" + titleId);
    auditRepository.findById(sessionId).ifPresent(a -> {
      if (a.getUserId().toString().equals(userIdHeader)) {
        a.setEndedAt(Instant.now());
        auditRepository.save(a);
      }
    });
    kafkaTemplate.send("meridian.stream.events", userIdHeader,
        String.format("{\"eventType\":\"stream.session.released\",\"userId\":\"%s\",\"sessionId\":\"%s\"}",
            userIdHeader, sessionId));
    return ResponseEntity.ok(Map.of("ok", true));
  }

  @GetMapping(value = "/stream/manifest/{titleId}.m3u8", produces = "application/vnd.apple.mpegurl")
  public ResponseEntity<String> manifest(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @PathVariable String titleId,
      @RequestParam String sessionId,
      @RequestParam String token) {
    String expected = signHmac(sessionId + ":" + userIdHeader + ":" + titleId);
    if (!MessageDigest.isEqual(
        expected.getBytes(StandardCharsets.UTF_8),
        token.getBytes(StandardCharsets.UTF_8))) {
      kafkaTemplate.send("meridian.security.audit", userIdHeader,
          String.format("{\"eventType\":\"stream.manifest.denied\",\"userId\":\"%s\",\"outcome\":\"DENIED\",\"detail\":\"Invalid HMAC signature\"}",
              userIdHeader));
      return ResponseEntity.status(HttpStatus.FORBIDDEN).contentType(MediaType.TEXT_PLAIN).body("Invalid stream signature");
    }
    String hls = """
        #EXTM3U
        #EXT-X-VERSION:6
        #EXT-X-STREAM-INF:BANDWIDTH=18400000,RESOLUTION=3840x2160,CODECS="avc1.640033,mp4a.40.2"
        /cdn/hls/%s/2160p/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=8200000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
        /cdn/hls/%s/1080p/index.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=3800000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
        /cdn/hls/%s/720p/index.m3u8
        """.formatted(titleId, titleId, titleId);
    return ResponseEntity.ok(hls);
  }

  private String signHmac(String payload) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(streamHmacSecret, "HmacSHA256"));
      return HexFormat.of().formatHex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) {
      throw new IllegalStateException("HMAC signing failure", e);
    }
  }
}
