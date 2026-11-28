CREATE TABLE subscription_plans (
  id VARCHAR(32) PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  monthly_price_usd NUMERIC(10, 2) NOT NULL,
  annual_price_usd NUMERIC(10, 2) NOT NULL,
  max_concurrent_streams INT NOT NULL,
  emi_eligible BOOLEAN NOT NULL
);

INSERT INTO subscription_plans (id, name, monthly_price_usd, annual_price_usd, max_concurrent_streams, emi_eligible)
VALUES
  ('free', 'Free Ad-Supported', 0.00, 0.00, 1, FALSE),
  ('plus', 'Plus Standard', 12.00, 115.00, 2, TRUE),
  ('premier', 'Premier 4K + Wealth', 24.00, 228.00, 4, TRUE);

CREATE TABLE payment_transactions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  gateway_provider VARCHAR(32) NOT NULL,
  gateway_intent_id VARCHAR(128) NOT NULL,
  tx_type VARCHAR(32) NOT NULL,
  plan_id VARCHAR(32),
  title_id VARCHAR(64),
  amount_usd NUMERIC(10, 2) NOT NULL,
  payment_method VARCHAR(32) NOT NULL,
  card_last4 VARCHAR(4),
  status VARCHAR(32) NOT NULL,
  reference_code VARCHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_payment_tx_user ON payment_transactions(user_id, created_at DESC);

CREATE TABLE financing_contracts (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  plan_id VARCHAR(32) NOT NULL,
  principal_usd NUMERIC(10, 2) NOT NULL,
  down_payment_usd NUMERIC(10, 2) NOT NULL,
  financed_amount_usd NUMERIC(10, 2) NOT NULL,
  term_months INT NOT NULL,
  apr_percent NUMERIC(5, 2) NOT NULL,
  monthly_installment_usd NUMERIC(10, 2) NOT NULL,
  remaining_balance_usd NUMERIC(10, 2) NOT NULL,
  paid_installments INT NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE emi_installments (
  id UUID PRIMARY KEY,
  contract_id UUID NOT NULL REFERENCES financing_contracts(id) ON DELETE CASCADE,
  installment_number INT NOT NULL,
  due_date DATE NOT NULL,
  amount_usd NUMERIC(10, 2) NOT NULL,
  principal_portion NUMERIC(10, 2) NOT NULL,
  interest_portion NUMERIC(10, 2) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'upcoming'
);

CREATE TABLE kafka_outbox_events (
  id UUID PRIMARY KEY,
  topic VARCHAR(128) NOT NULL,
  aggregate_key VARCHAR(128) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  payload TEXT NOT NULL,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_outbox_unpublished ON kafka_outbox_events(published, created_at ASC);
