export const up = (pgm) => {
  pgm.sql(`
ALTER TABLE email_verification_tokens ADD CONSTRAINT verification_user UNIQUE(id,user_id);
CREATE TABLE email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verification_id uuid NOT NULL,
  provider text NOT NULL CHECK(provider IN ('mock','smtp')),
  template_version integer NOT NULL DEFAULT 1 CHECK(template_version=1),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','sent','failed','cancelled','dead_letter')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz, lease_token uuid, error_code varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(verification_id,user_id) REFERENCES email_verification_tokens(id,user_id) ON DELETE CASCADE,
  UNIQUE(verification_id,user_id)
);
CREATE INDEX email_outbox_user ON email_outbox(user_id);
CREATE INDEX email_outbox_due ON email_outbox(next_attempt_at) WHERE status IN ('pending','failed','processing');
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON email_outbox FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
`);
};
export const down = (pgm) => {
  pgm.sql(
    'DROP TABLE email_outbox; ALTER TABLE email_verification_tokens DROP CONSTRAINT verification_user;',
  );
};
