CREATE TABLE users (
  id UUID PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  plan_id VARCHAR(32) NOT NULL DEFAULT 'free',
  billing_cycle VARCHAR(16) NOT NULL DEFAULT 'monthly',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE household_profiles (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(40) NOT NULL,
  avatar_color VARCHAR(16) NOT NULL DEFAULT '#D97706',
  is_kids BOOLEAN NOT NULL DEFAULT FALSE,
  max_maturity VARCHAR(16) NOT NULL DEFAULT 'R',
  pin_hash VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_profiles_user_id ON household_profiles(user_id);

CREATE TABLE security_audit_logs (
  id UUID PRIMARY KEY,
  user_id UUID,
  event_type VARCHAR(64) NOT NULL,
  ip_address VARCHAR(64),
  correlation_id VARCHAR(64),
  outcome VARCHAR(32) NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_security_audit_user ON security_audit_logs(user_id, created_at DESC);
