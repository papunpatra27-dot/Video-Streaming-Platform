package com.meridian.streaming.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;

@Entity
@Table(name = "catalog_titles")
public class CatalogTitleEntity {

  @Id
  private String id;

  @Column(nullable = false)
  private String title;

  @Column(nullable = false)
  private String subtitle;

  @Column(nullable = false)
  private String category;

  @Column(name = "access_tier", nullable = false)
  private String accessTier;

  @Column(name = "maturity_rating", nullable = false)
  private String maturityRating;

  @Column(name = "duration_min", nullable = false)
  private int durationMin;

  @Column(name = "release_year", nullable = false)
  private int releaseYear;

  @Column(name = "max_resolution", nullable = false)
  private String maxResolution;

  @Column(name = "audio_format", nullable = false)
  private String audioFormat;

  @Column(nullable = false)
  private String synopsis;

  @Column(nullable = false)
  private String director;

  @Column(name = "ppv_price_usd")
  private BigDecimal ppvPriceUsd;

  @Column(name = "is_live", nullable = false)
  private boolean live;

  public String getId() { return id; }
  public String getTitle() { return title; }
  public String getSubtitle() { return subtitle; }
  public String getCategory() { return category; }
  public String getAccessTier() { return accessTier; }
  public String getMaturityRating() { return maturityRating; }
  public int getDurationMin() { return durationMin; }
  public int getReleaseYear() { return releaseYear; }
  public String getMaxResolution() { return maxResolution; }
  public String getAudioFormat() { return audioFormat; }
  public String getSynopsis() { return synopsis; }
  public String getDirector() { return director; }
  public BigDecimal getPpvPriceUsd() { return ppvPriceUsd; }
  public boolean isLive() { return live; }
}
