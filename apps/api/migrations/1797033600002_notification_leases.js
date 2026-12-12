export const up = (pgm) => {
  pgm.sql(`
ALTER TABLE reminders ADD COLUMN template_language varchar(20) NOT NULL DEFAULT 'en_US', ADD COLUMN lease_token uuid, ADD COLUMN attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5);
ALTER TABLE notification_logs ADD COLUMN lease_token uuid, ADD COLUMN status_at timestamptz;
CREATE TABLE webhook_receipts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_hash varchar(64) NOT NULL UNIQUE CHECK(event_hash ~ '^[a-f0-9]{64}$'),
 notification_id uuid REFERENCES notification_logs(id) ON DELETE SET NULL,
 provider text NOT NULL CHECK(provider='meta'),
 status text NOT NULL CHECK(status IN ('sent','delivered','read','failed')),
 event_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_receipts_notification ON webhook_receipts(notification_id);
CREATE INDEX webhook_receipts_age ON webhook_receipts(created_at);
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON webhook_receipts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
`);
};
export const down = (pgm) => {
  pgm.sql(
    'DROP TABLE webhook_receipts; ALTER TABLE notification_logs DROP COLUMN lease_token,DROP COLUMN status_at; ALTER TABLE reminders DROP COLUMN template_language,DROP COLUMN lease_token,DROP COLUMN attempt_count;',
  );
};
