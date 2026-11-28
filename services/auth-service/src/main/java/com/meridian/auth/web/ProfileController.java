package com.meridian.auth.web;

import com.meridian.auth.model.ProfileEntity;
import com.meridian.auth.model.UserEntity;
import com.meridian.auth.repo.ProfileRepository;
import com.meridian.auth.repo.UserRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/profiles")
public class ProfileController {

  private final UserRepository userRepository;
  private final ProfileRepository profileRepository;
  private final PasswordEncoder passwordEncoder;
  private final KafkaTemplate<String, String> kafkaTemplate;

  public ProfileController(
      UserRepository userRepository,
      ProfileRepository profileRepository,
      PasswordEncoder passwordEncoder,
      KafkaTemplate<String, String> kafkaTemplate) {
    this.userRepository = userRepository;
    this.profileRepository = profileRepository;
    this.passwordEncoder = passwordEncoder;
    this.kafkaTemplate = kafkaTemplate;
  }

  public record CreateProfileRequest(
      @NotBlank @Size(min = 1, max = 24) String name,
      boolean isKids,
      String maxMaturity,
      @Pattern(regexp = "^#[0-9a-fA-F]{6}$") String avatarColor,
      @Pattern(regexp = "^\\d{4}$") String pin) {}

  public record VerifyPinRequest(@NotBlank @Pattern(regexp = "^\\d{4}$") String pin) {}

  @PostMapping
  @Transactional
  public ResponseEntity<?> create(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @Valid @RequestBody CreateProfileRequest req) {
    UUID userId = UUID.fromString(userIdHeader);
    UserEntity user = userRepository.findById(userId).orElseThrow();
    int maxAllowed = switch (user.getPlanId()) {
      case "premier" -> 5;
      case "plus" -> 4;
      default -> 2;
    };
    if (profileRepository.countByUserId(userId) >= maxAllowed) {
      return ResponseEntity.status(HttpStatus.FORBIDDEN)
          .body(Map.of("error", "Profile limit reached for plan " + user.getPlanId()));
    }

    ProfileEntity profile = new ProfileEntity();
    profile.setId(UUID.randomUUID());
    profile.setUserId(userId);
    profile.setName(req.name().trim());
    profile.setKids(req.isKids());
    profile.setMaxMaturity(req.isKids() ? "U" : (req.maxMaturity() != null ? req.maxMaturity() : "R"));
    profile.setAvatarColor(req.avatarColor() != null ? req.avatarColor() : "#0284C7");
    if (req.pin() != null && !req.pin().isBlank()) {
      profile.setPinHash(passwordEncoder.encode(req.pin()));
    }
    profileRepository.save(profile);

    kafkaTemplate.send("meridian.auth.events", userId.toString(),
        String.format("{\"eventType\":\"auth.profile.created\",\"profileId\":\"%s\"}", profile.getId()));

    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("profile", sanitizeProfile(profile)));
  }

  @PostMapping("/{id}/verify-pin")
  public ResponseEntity<?> verifyPin(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @PathVariable UUID id,
      @Valid @RequestBody VerifyPinRequest req) {
    UUID userId = UUID.fromString(userIdHeader);
    ProfileEntity profile = profileRepository.findByIdAndUserId(id, userId).orElse(null);
    if (profile == null) {
      return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Profile not found"));
    }
    if (profile.getPinHash() != null && !passwordEncoder.matches(req.pin(), profile.getPinHash())) {
      return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Incorrect PIN"));
    }
    return ResponseEntity.ok(Map.of("verified", true));
  }

  @DeleteMapping("/{id}")
  @Transactional
  public ResponseEntity<?> delete(
      @RequestHeader("X-Auth-User-Id") String userIdHeader,
      @PathVariable UUID id) {
    UUID userId = UUID.fromString(userIdHeader);
    if (profileRepository.countByUserId(userId) <= 1) {
      return ResponseEntity.badRequest().body(Map.of("error", "At least one profile must remain"));
    }
    ProfileEntity profile = profileRepository.findByIdAndUserId(id, userId).orElse(null);
    if (profile == null) {
      return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Profile not found"));
    }
    profileRepository.delete(profile);
    return ResponseEntity.ok(Map.of("ok", true));
  }

  public static Map<String, Object> sanitizeProfile(ProfileEntity p) {
    return Map.of(
        "id", p.getId().toString(),
        "userId", p.getUserId().toString(),
        "name", p.getName(),
        "avatarColor", p.getAvatarColor(),
        "isKids", p.isKids(),
        "maxMaturity", p.getMaxMaturity(),
        "hasPin", p.getPinHash() != null);
  }
}
