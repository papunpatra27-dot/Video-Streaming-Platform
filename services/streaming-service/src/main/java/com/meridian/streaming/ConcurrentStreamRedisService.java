package com.meridian.streaming;

import java.time.Duration;
import java.time.Instant;
import java.util.Set;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

@Service
public class ConcurrentStreamRedisService {

  private static final Duration HEARTBEAT_TTL = Duration.ofSeconds(45);
  private final StringRedisTemplate redisTemplate;
  private final KafkaTemplate<String, String> kafkaTemplate;

  public ConcurrentStreamRedisService(
      StringRedisTemplate redisTemplate,
      KafkaTemplate<String, String> kafkaTemplate) {
    this.redisTemplate = redisTemplate;
    this.kafkaTemplate = kafkaTemplate;
  }

  public StreamSessionResult authorizeSlot(
      String userId, String sessionId, String titleId, int maxConcurrentStreams) {
    String key = "meridian:streams:" + userId;
    long nowMillis = Instant.now().toEpochMilli();
    long expiredBefore = nowMillis - HEARTBEAT_TTL.toMillis();

    // Evict stale sessions past 45s heartbeat window
    redisTemplate.opsForZSet().removeRangeByScore(key, 0, expiredBefore);

    Long activeCount = redisTemplate.opsForZSet().zCard(key);
    if (activeCount != null && activeCount >= maxConcurrentStreams) {
      kafkaTemplate.send(
          "meridian.stream.events",
          userId,
          String.format("{\"event\":\"stream.concurrency.limit_reached\",\"userId\":\"%s\",\"limit\":%d}",
              userId, maxConcurrentStreams));
      Set<String> activeSessions = redisTemplate.opsForZSet().range(key, 0, -1);
      throw new ConcurrencyLimitExceededException(maxConcurrentStreams, activeSessions);
    }

    redisTemplate.opsForZSet().add(key, sessionId + ":" + titleId, nowMillis);
    redisTemplate.expire(key, HEARTBEAT_TTL);

    kafkaTemplate.send(
        "meridian.stream.events",
        userId,
        String.format("{\"event\":\"stream.session.authorized\",\"userId\":\"%s\",\"titleId\":\"%s\"}",
            userId, titleId));

    return new StreamSessionResult(sessionId, (activeCount == null ? 0 : activeCount) + 1, maxConcurrentStreams);
  }

  public void heartbeat(String userId, String sessionMember) {
    String key = "meridian:streams:" + userId;
    redisTemplate.opsForZSet().add(key, sessionMember, Instant.now().toEpochMilli());
    redisTemplate.expire(key, HEARTBEAT_TTL);
  }

  public void releaseSlot(String userId, String sessionMember) {
    String key = "meridian:streams:" + userId;
    redisTemplate.opsForZSet().remove(key, sessionMember);
  }

  public record StreamSessionResult(String sessionId, long activeCount, int maxAllowed) {}

  public static class ConcurrencyLimitExceededException extends RuntimeException {
    private final int limit;
    private final Set<String> activeSessions;

    public ConcurrencyLimitExceededException(int limit, Set<String> activeSessions) {
      super("Concurrent stream limit reached (" + limit + ")");
      this.limit = limit;
      this.activeSessions = activeSessions;
    }

    public int getLimit() { return limit; }
    public Set<String> getActiveSessions() { return activeSessions; }
  }
}
