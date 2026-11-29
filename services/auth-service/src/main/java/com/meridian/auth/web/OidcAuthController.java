package com.meridian.auth.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.meridian.auth.model.ProfileEntity;
import com.meridian.auth.model.SecurityAuditLogEntity;
import com.meridian.auth.model.UserEntity;
import com.meridian.auth.repo.ProfileRepository;
import com.meridian.auth.repo.SecurityAuditLogRepository;
import com.meridian.auth.repo.UserRepository;
import com.meridian.auth.security.JwtTokenProvider;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.proc.ConfigurableJWTProcessor;
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class OidcAuthController {

  private static final Logger log = LoggerFactory.getLogger(OidcAuthController.class);
  private static final String REDIS_OIDC_STATE_PREFIX = "meridian:oidc:state:";
  private static final Duration OIDC_STATE_TTL = Duration.ofMinutes(10);

  private record PendingOidcState(String codeVerifier, String nonce, String redirectUri, long expiresAtMs) {}

  private final SecureRandom random = new SecureRandom();
  private final HttpClient httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

  private final UserRepository userRepository;
  private final ProfileRepository profileRepository;
  private final SecurityAuditLogRepository auditRepository;
  private final JwtTokenProvider jwtTokenProvider;
  private final KafkaTemplate<String, String> kafkaTemplate;
  private final StringRedisTemplate redisTemplate;
  private final MeterRegistry meterRegistry;
  private final ObjectMapper objectMapper;

  private final String issuerUri;
  private final String clientId;
  private final String clientSecret;
  private final String appUrl;
  private final String scopes;

  public OidcAuthController(
      UserRepository userRepository,
      ProfileRepository profileRepository,
      SecurityAuditLogRepository auditRepository,
      JwtTokenProvider jwtTokenProvider,
      KafkaTemplate<String, String> kafkaTemplate,
      StringRedisTemplate redisTemplate,
      MeterRegistry meterRegistry,
      ObjectMapper objectMapper,
      @Value("${meridian.oidc.issuer-uri:}") String issuerUri,
      @Value("${meridian.oidc.client-id:}") String clientId,
      @Value("${meridian.oidc.client-secret:}") String clientSecret,
      @Value("${meridian.app-url:http://localhost:3000}") String appUrl,
      @Value("${meridian.oidc.scopes:openid profile email}") String scopes) {
    this.userRepository = userRepository;
    this.profileRepository = profileRepository;
    this.auditRepository = auditRepository;
    this.jwtTokenProvider = jwtTokenProvider;
    this.kafkaTemplate = kafkaTemplate;
    this.redisTemplate = redisTemplate;
    this.meterRegistry = meterRegistry;
    this.objectMapper = objectMapper;
    this.issuerUri = issuerUri != null ? issuerUri.trim().replaceAll("/+$", "") : "";
    this.clientId = clientId != null ? clientId.trim() : "";
    this.clientSecret = clientSecret != null ? clientSecret.trim() : "";
    this.appUrl = appUrl != null ? appUrl.trim().replaceAll("/+$", "") : "http://localhost:3000";
    this.scopes = scopes != null && !scopes.isBlank() ? scopes.trim() : "openid profile email";
  }

  private boolean isConfigured() {
    return !issuerUri.isBlank() && !clientId.isBlank() && !clientSecret.isBlank();
  }

  private String getRedirectUri() {
    return appUrl + "/auth/oidc/callback";
  }

  private JsonNode discoverMetadata() throws Exception {
    URI uri = URI.create(issuerUri + "/.well-known/openid-configuration");
    HttpRequest req = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).GET().build();
    HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
    if (res.statusCode() != 200) {
      throw new IllegalStateException("OIDC discovery failed with status " + res.statusCode());
    }
    return objectMapper.readTree(res.body());
  }

  @GetMapping("/api/auth/oidc/config")
  public Map<String, Object> config() {
    return Map.of(
        "configured", isConfigured(),
        "issuerUri", issuerUri,
        "callbackUrl", getRedirectUri());
  }

  @GetMapping("/api/auth/oidc/url")
  public ResponseEntity<?> authorizeUrl() {
    if (!isConfigured()) {
      return ResponseEntity.badRequest().body(Map.of(
          "error", "OIDC provider is not configured. Set OIDC_ISSUER_URL, OIDC_CLIENT_ID, and OIDC_CLIENT_SECRET.",
          "callbackUrl", getRedirectUri()));
    }
    try {
      JsonNode meta = discoverMetadata();
      String authEndpoint = meta.path("authorization_endpoint").asText("");
      if (authEndpoint.isBlank()) {
        return ResponseEntity.internalServerError().body(Map.of("error", "OIDC metadata missing authorization_endpoint."));
      }

      byte[] verifierBytes = new byte[32];
      random.nextBytes(verifierBytes);
      String codeVerifier = Base64.getUrlEncoder().withoutPadding().encodeToString(verifierBytes);
      byte[] challengeBytes = MessageDigest.getInstance("SHA-256")
          .digest(codeVerifier.getBytes(StandardCharsets.US_ASCII));
      String codeChallenge = Base64.getUrlEncoder().withoutPadding().encodeToString(challengeBytes);

      String state = UUID.randomUUID().toString();
      String nonce = UUID.randomUUID().toString();
      String redirectUri = getRedirectUri();
      PendingOidcState pendingState = new PendingOidcState(
          codeVerifier, nonce, redirectUri, System.currentTimeMillis() + OIDC_STATE_TTL.toMillis());
      redisTemplate.opsForValue().set(
          REDIS_OIDC_STATE_PREFIX + state,
          objectMapper.writeValueAsString(pendingState),
          OIDC_STATE_TTL);

      meterRegistry.counter("meridian.auth.oidc", "stage", "authorize_initiated").increment();

      String url = authEndpoint
          + "?response_type=code"
          + "&client_id=" + enc(clientId)
          + "&redirect_uri=" + enc(redirectUri)
          + "&scope=" + enc(scopes)
          + "&state=" + enc(state)
          + "&nonce=" + enc(nonce)
          + "&code_challenge=" + enc(codeChallenge)
          + "&code_challenge_method=S256";

      return ResponseEntity.ok(Map.of("url", url, "callbackUrl", redirectUri));
    } catch (Exception ex) {
      log.error("security.oidc.discovery_error reason={}", ex.getMessage());
      return ResponseEntity.internalServerError().body(Map.of("error", "Failed to build OIDC authorization URL."));
    }
  }

  @GetMapping(value = {"/auth/oidc/callback", "/auth/oidc/callback/"}, produces = MediaType.TEXT_HTML_VALUE)
  @Transactional
  public ResponseEntity<String> callback(
      @RequestParam(required = false) String code,
      @RequestParam(required = false) String state,
      @RequestParam(required = false) String error,
      HttpServletRequest httpReq) {
    if (error != null && !error.isBlank()) {
      return ResponseEntity.badRequest().body(popupErrorHtml("OIDC sign-in cancelled: " + error));
    }

    PendingOidcState pending = null;
    if (state != null && !state.isBlank()) {
      String rawJson = redisTemplate.opsForValue().getAndDelete(REDIS_OIDC_STATE_PREFIX + state);
      if (rawJson != null) {
        try {
          pending = objectMapper.readValue(rawJson, PendingOidcState.class);
        } catch (Exception ignored) {
          pending = null;
        }
      }
    }

    if (pending == null || System.currentTimeMillis() > pending.expiresAtMs() || code == null || code.isBlank()) {
      meterRegistry.counter("meridian.auth.oidc", "stage", "invalid_state").increment();
      return ResponseEntity.badRequest().body(popupErrorHtml("Invalid or expired OIDC login state."));
    }

    try {
      JsonNode meta = discoverMetadata();
      String tokenEndpoint = meta.path("token_endpoint").asText("");
      String jwksUri = meta.path("jwks_uri").asText("");

      String form = "grant_type=authorization_code"
          + "&code=" + enc(code)
          + "&redirect_uri=" + enc(pending.redirectUri())
          + "&client_id=" + enc(clientId)
          + "&client_secret=" + enc(clientSecret)
          + "&code_verifier=" + enc(pending.codeVerifier());

      HttpRequest tokenReq = HttpRequest.newBuilder(URI.create(tokenEndpoint))
          .timeout(Duration.ofSeconds(15))
          .header("Content-Type", "application/x-www-form-urlencoded")
          .POST(HttpRequest.BodyPublishers.ofString(form))
          .build();
      HttpResponse<String> tokenRes = httpClient.send(tokenReq, HttpResponse.BodyHandlers.ofString());
      if (tokenRes.statusCode() != 200) {
        log.warn("security.oidc.token_exchange_failed status={}", tokenRes.statusCode());
        meterRegistry.counter("meridian.auth.oidc", "stage", "token_exchange_failed").increment();
        return ResponseEntity.status(401).body(popupErrorHtml("OIDC token exchange failed."));
      }

      JsonNode tokenJson = objectMapper.readTree(tokenRes.body());
      String idToken = tokenJson.path("id_token").asText("");
      if (idToken.isBlank()) {
        return ResponseEntity.status(401).body(popupErrorHtml("OIDC provider did not return an ID token."));
      }

      JWKSource<SecurityContext> jwkSource = JWKSourceBuilder.create(URI.create(jwksUri).toURL()).build();
      ConfigurableJWTProcessor<SecurityContext> jwtProcessor = new DefaultJWTProcessor<>();
      jwtProcessor.setJWSKeySelector(new JWSVerificationKeySelector<>(
          Set.of(JWSAlgorithm.RS256, JWSAlgorithm.ES256), jwkSource));
      jwtProcessor.setJWTClaimsSetVerifier(new DefaultJWTClaimsVerifier<>(
          new JWTClaimsSet.Builder()
              .issuer(issuerUri)
              .audience(clientId)
              .claim("nonce", pending.nonce())
              .build(),
          Set.of("sub", "iss", "aud", "exp", "nonce")));

      JWTClaimsSet claims = jwtProcessor.process(idToken, null);
      String subject = claims.getSubject();
      String email = claims.getStringClaim("email");
      if (email == null || email.isBlank()) {
        email = subject + "@oidc.meridian.local";
      }
      String cleanEmail = email.trim().toLowerCase();
      String displayName = claims.getStringClaim("name");
      if (displayName == null || displayName.isBlank()) {
        displayName = cleanEmail.split("@")[0];
      }

      final String resolvedName = displayName;
      UserEntity user = userRepository.findByOidcProviderAndOidcSubject(issuerUri, subject)
          .or(() -> userRepository.findByEmailIgnoreCase(cleanEmail))
          .orElseGet(() -> {
            UserEntity created = new UserEntity();
            created.setId(UUID.randomUUID());
            created.setEmail(cleanEmail);
            created.setFullName(resolvedName);
            created.setPlanId("free");
            created.setBillingCycle("monthly");
            return created;
          });

      user.setOidcProvider(issuerUri);
      user.setOidcSubject(subject);
      user.setUpdatedAt(Instant.now());
      userRepository.save(user);

      List<ProfileEntity> profiles = profileRepository.findByUserIdOrderByCreatedAtAsc(user.getId());
      if (profiles.isEmpty()) {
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
        profiles = profileRepository.saveAll(List.of(primary, kids));
      }

      String corrId = UUID.randomUUID().toString();
      auditRepository.save(new SecurityAuditLogEntity(
          user.getId(), "auth.oidc.signed_in", httpReq.getRemoteAddr(),
          corrId, "SUCCESS", "Verified OIDC PKCE + JWKS session"));
      kafkaTemplate.send("meridian.auth.events", user.getId().toString(),
          String.format("{\"eventType\":\"auth.oidc.signed_in\",\"userId\":\"%s\",\"provider\":\"%s\"}", user.getId(), issuerUri));
      kafkaTemplate.send("meridian.security.audit", user.getId().toString(),
          String.format("{\"eventType\":\"auth.oidc.signed_in\",\"userId\":\"%s\",\"outcome\":\"SUCCESS\"}", user.getId()));
      meterRegistry.counter("meridian.auth.oidc", "stage", "verified").increment();

      String sessionJwt = jwtTokenProvider.issueToken(user.getId(), user.getEmail(), user.getPlanId());
      Map<String, Object> authPayload = Map.of(
          "token", sessionJwt,
          "user", Map.of(
              "id", user.getId().toString(),
              "email", user.getEmail(),
              "name", user.getFullName(),
              "planId", user.getPlanId(),
              "billingCycle", user.getBillingCycle(),
              "createdAt", user.getCreatedAt().toString()),
          "profiles", profiles.stream().map(ProfileController::sanitizeProfile).toList());

      String jsonPayload = objectMapper.writeValueAsString(Map.of(
          "type", "OIDC_AUTH_SUCCESS",
          "auth", authPayload));

      String html = """
          <!doctype html><html><body style="background:#0B0D11;color:#E2E8F0;font-family:sans-serif;padding:24px;">
          <p>OIDC authentication verified. Completing sign-in...</p>
          <script>
            if (window.opener) {
              window.opener.postMessage(%s, '*');
              window.close();
            } else {
              window.location.href = '/';
            }
          </script>
          </body></html>
          """.formatted(jsonPayload);
      return ResponseEntity.ok(html);
    } catch (Exception ex) {
      log.error("security.oidc.callback_failed reason={}", ex.getMessage());
      meterRegistry.counter("meridian.auth.oidc", "stage", "verification_failed").increment();
      return ResponseEntity.status(401).body(popupErrorHtml("OIDC token verification failed."));
    }
  }

  private static String enc(String val) {
    return URLEncoder.encode(val, StandardCharsets.UTF_8);
  }

  private static String popupErrorHtml(String message) {
    String safe = message.replace("<", "&lt;").replace(">", "&gt;");
    return "<!doctype html><html><body style=\"background:#0B0D11;color:#FCA5A5;font-family:sans-serif;padding:24px;\"><p>"
        + safe + "</p></body></html>";
  }
}
