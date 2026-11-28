CREATE TABLE catalog_titles (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  subtitle VARCHAR(180) NOT NULL,
  category VARCHAR(64) NOT NULL,
  access_tier VARCHAR(16) NOT NULL,
  maturity_rating VARCHAR(16) NOT NULL,
  duration_min INT NOT NULL,
  release_year INT NOT NULL,
  max_resolution VARCHAR(32) NOT NULL,
  audio_format VARCHAR(64) NOT NULL,
  synopsis TEXT NOT NULL,
  director VARCHAR(120) NOT NULL,
  ppv_price_usd NUMERIC(10, 2),
  is_live BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE user_entitlements (
  user_id UUID PRIMARY KEY,
  plan_id VARCHAR(32) NOT NULL DEFAULT 'free',
  ppv_title_ids TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE stream_session_audits (
  session_id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  profile_id VARCHAR(64),
  title_id VARCHAR(64) NOT NULL,
  quality VARCHAR(32) NOT NULL,
  device_label VARCHAR(120) NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

INSERT INTO catalog_titles (id, title, subtitle, category, access_tier, maturity_rating, duration_min, release_year, max_resolution, audio_format, synopsis, director, ppv_price_usd, is_live)
VALUES
  ('sovereign-capital', 'Sovereign Capital', 'Season 2 · The Liquidity War', 'Finance & Markets', 'free', 'PG-13', 58, 2026, '4K HDR', 'Dolby Atmos', 'Inside a forty-eight-hour bond auction in Zurich and Manhattan where an unexpected sovereign downgrade threatens to freeze global overnight repo markets.', 'Nadia Vance', NULL, FALSE),
  ('silicon-empire', 'Silicon Empire', 'Limited Docuseries · Fab 14', 'Tech & Sci-Fi', 'free', 'U', 46, 2026, '4K HDR', '5.1 Surround', 'Rare cleanroom access inside sub-2nm EUV lithography fabs powering AI clusters.', 'Kenji Takahashi', NULL, FALSE),
  ('monsoon-ledger', 'The Monsoon Ledger', 'Original Feature Film', 'Cinema', 'plus', 'PG-13', 124, 2026, '4K HDR', 'Dolby Atmos', 'An independent forensic auditor in Mumbai uncovers a shadow clearinghouse hidden inside maritime freight invoices.', 'Vikramaditya Sen', 4.99, FALSE),
  ('alpine-arbitrage', 'Alpine Arbitrage', 'Original Thriller · 8 Episodes', 'Cinema', 'premier', 'R', 64, 2026, '4K HDR', 'Dolby Atmos', 'At a winter summit in Graubünden, three quantitative analysts discover their shared risk model is being gamed.', 'Lukas Meyer', 5.99, FALSE),
  ('midnight-champions-live', 'Champions Floodlight Live', 'Live Multi-Cam Broadcast', 'Live Sports', 'premier', 'U', 110, 2026, '4K HDR', 'Spatial Broadcast', 'Low-latency live stadium broadcast with tactical pitch telemetry and dual commentary feeds.', 'Meridian Live Ops', 3.99, TRUE),
  ('orbital-freight', 'Orbital Freight 2042', 'Hard Sci-Fi Series', 'Tech & Sci-Fi', 'plus', 'PG-13', 52, 2026, '4K HDR', 'Dolby Atmos', 'Commercial cargo pilots hauling rare-earth isotopes between cis-lunar transfer rings face razor oxygen margins.', 'Elena Rostova', NULL, FALSE),
  ('central-bank-briefing', 'Global Macro Opening Bell', 'Free Daily Market Stream', 'Finance & Markets', 'free', 'U', 35, 2026, '1080p', 'Stereo PCM', 'Live morning briefing breaking down G10 central bank liquidity, Treasury yield curves, and currency volatility.', 'Meridian Markets Desk', NULL, TRUE);
