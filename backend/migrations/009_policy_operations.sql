INSERT INTO roles(name) VALUES ('asha') ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS consent_records_active_grant_idx
  ON consent_records(patient_id, grantee_user_id, purpose, expires_at)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS prescriptions_seller_issued_idx
  ON prescriptions(seller_id, issued_at DESC)
  WHERE seller_id IS NOT NULL;
