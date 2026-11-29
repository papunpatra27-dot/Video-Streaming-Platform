ALTER TABLE stream_session_audits
  ADD COLUMN IF NOT EXISTS client_interface VARCHAR(32) NOT NULL DEFAULT 'web-cinema';
