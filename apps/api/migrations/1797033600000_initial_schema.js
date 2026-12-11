export const up = (pgm) => {
  pgm.sql(`
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(254) NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name varchar(120) NOT NULL CHECK (length(trim(display_name)) > 0),
  password_hash text NOT NULL,
  verified_at timestamptz,
  failed_login_count integer NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE weddings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name varchar(160) NOT NULL CHECK (length(trim(name)) > 0),
  wedding_date date NOT NULL,
  timezone varchar(100) NOT NULL DEFAULT 'Asia/Karachi',
  currency varchar(3) NOT NULL DEFAULT 'PKR' CHECK (currency ~ '^[A-Z]{3}$'),
  total_budget_minor integer NOT NULL DEFAULT 0 CHECK (total_budget_minor >= 0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wedding_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('owner','editor','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wedding_id, user_id)
);
CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  name varchar(160) NOT NULL CHECK (length(trim(name)) > 0),
  type text NOT NULL DEFAULT 'other' CHECK (type IN ('mehndi','barat','walima','reception','other')),
  starts_at timestamptz NOT NULL, ends_at timestamptz CHECK (ends_at >= starts_at),
  timezone varchar(100) NOT NULL DEFAULT 'Asia/Karachi',
  venue varchar(200) NOT NULL DEFAULT '', address varchar(500) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wedding_id, id)
);
CREATE TABLE guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  name varchar(120) NOT NULL CHECK (length(trim(name)) > 0),
  phone_ciphertext text NOT NULL CHECK (length(phone_ciphertext) BETWEEN 40 AND 512),
  phone_hash varchar(64) NOT NULL CHECK (phone_hash ~ '^[a-f0-9]{64}$'),
  party_size integer NOT NULL DEFAULT 1 CHECK (party_size BETWEEN 1 AND 20),
  rsvp_status text NOT NULL DEFAULT 'pending' CHECK (rsvp_status IN ('pending','accepted','declined','tentative')),
  consent_given_at timestamptz, consent_source varchar(200),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wedding_id, id), UNIQUE (wedding_id, phone_hash),
  CHECK (consent_given_at IS NULL OR (consent_source IS NOT NULL AND length(trim(consent_source)) > 0))
);
CREATE TABLE event_guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  event_id uuid NOT NULL, guest_id uuid NOT NULL,
  rsvp_status text NOT NULL DEFAULT 'pending' CHECK (rsvp_status IN ('pending','accepted','declined','tentative')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id, event_id) REFERENCES events(wedding_id,id) ON DELETE CASCADE,
  FOREIGN KEY (wedding_id, guest_id) REFERENCES guests(wedding_id,id) ON DELETE CASCADE,
  UNIQUE (event_id, guest_id)
);
CREATE TABLE vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  name varchar(160) NOT NULL CHECK (length(trim(name)) > 0),
  category text NOT NULL CHECK (category IN ('food','hall','decor','photography','transport','attire','other')),
  phone_ciphertext text, email varchar(254), notes varchar(2000) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wedding_id, id)
);
CREATE TABLE expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  event_id uuid NOT NULL, vendor_id uuid,
  description varchar(240) NOT NULL CHECK (length(trim(description)) > 0),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency varchar(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  category text NOT NULL CHECK (category IN ('food','hall','decor','photography','transport','attire','other')),
  incurred_on date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id,event_id) REFERENCES events(wedding_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (wedding_id,vendor_id) REFERENCES vendors(wedding_id,id) ON DELETE SET NULL (vendor_id),
  UNIQUE (wedding_id,id)
);
CREATE TABLE expense_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  expense_id uuid NOT NULL,
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  paid_at timestamptz NOT NULL DEFAULT now(), reference varchar(120) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id,expense_id) REFERENCES expenses(wedding_id,id) ON DELETE CASCADE
);
CREATE TABLE expense_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  expense_id uuid NOT NULL,
  uploaded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  filename varchar(120) NOT NULL,
  media_type text NOT NULL CHECK (media_type IN ('image/jpeg','image/png','application/pdf')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 5242880),
  sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id,expense_id) REFERENCES expenses(wedding_id,id) ON DELETE CASCADE
);
CREATE TABLE budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('food','hall','decor','photography','transport','attire','other')),
  amount_minor integer NOT NULL CHECK (amount_minor >= 0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wedding_id,category)
);
CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  event_id uuid, assigned_to uuid,
  title varchar(200) NOT NULL CHECK (length(trim(title)) > 0),
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','done','blocked')),
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id,event_id) REFERENCES events(wedding_id,id) ON DELETE SET NULL (event_id),
  FOREIGN KEY (wedding_id,assigned_to) REFERENCES wedding_members(wedding_id,user_id) ON DELETE SET NULL (assigned_to)
);
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  sender_id uuid REFERENCES users(id) ON DELETE SET NULL,
  client_message_id uuid NOT NULL,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id,event_id) REFERENCES events(wedding_id,id) ON DELETE CASCADE,
  UNIQUE (event_id,sender_id,client_message_id)
);
CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  email varchar(254) NOT NULL CHECK (email = lower(email)),
  role text NOT NULL CHECK (role IN ('editor','viewer')),
  token_hash varchar(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked')),
  expires_at timestamptz NOT NULL, accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX invitations_pending_email ON invitations(wedding_id,email) WHERE status='pending';
CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL, parent_id uuid REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  token_hash varchar(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  csrf_hash varchar(64) NOT NULL CHECK (csrf_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE TABLE email_verification_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash varchar(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL, used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE TABLE reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  scheduled_at timestamptz NOT NULL,
  provider text NOT NULL DEFAULT 'mock' CHECK (provider IN ('mock','meta','twilio')),
  template_name varchar(120) NOT NULL DEFAULT 'event_reminder',
  template_version varchar(40) NOT NULL DEFAULT '1',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','complete','cancelled','dead_letter')),
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id,event_id) REFERENCES events(wedding_id,id) ON DELETE CASCADE,
  UNIQUE (wedding_id,id), UNIQUE (event_id,scheduled_at,template_version)
);
CREATE TABLE notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  reminder_id uuid NOT NULL, guest_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('mock','meta','twilio')),
  template_version varchar(40) NOT NULL,
  provider_message_id varchar(240) UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','delivered','read','failed','skipped','dead_letter')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  next_attempt_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz,
  error_code varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id,reminder_id) REFERENCES reminders(wedding_id,id) ON DELETE CASCADE,
  FOREIGN KEY (wedding_id,guest_id) REFERENCES guests(wedding_id,id) ON DELETE CASCADE,
  UNIQUE (reminder_id,guest_id)
);
CREATE TABLE report_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_id uuid,
  kind text NOT NULL CHECK (kind IN ('budget','guests','event')),
  format text NOT NULL CHECK (format IN ('pdf','csv')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','ready','failed')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  lease_until timestamptz, expires_at timestamptz,
  output bytea CHECK (octet_length(output) <= 10485760), error_code varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (wedding_id,event_id) REFERENCES events(wedding_id,id) ON DELETE SET NULL (event_id)
);
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid REFERENCES weddings(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(80) NOT NULL, entity_type varchar(80) NOT NULL, entity_id uuid,
  request_id uuid, metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata)='object'),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE feature_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id uuid REFERENCES weddings(id) ON DELETE CASCADE,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  name varchar(120) NOT NULL,
  value jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(value)='object'),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wedding_id,name)
);
CREATE UNIQUE INDEX feature_flags_global_name ON feature_flags(name) WHERE wedding_id IS NULL;

CREATE INDEX events_upcoming ON events(wedding_id,starts_at);
CREATE INDEX guests_rsvp ON guests(wedding_id,rsvp_status);
CREATE INDEX expenses_category_date ON expenses(wedding_id,category,incurred_on);
CREATE INDEX tasks_due ON tasks(wedding_id,status,due_at);
CREATE INDEX messages_history ON messages(event_id,created_at,id);
CREATE INDEX refresh_tokens_family ON refresh_tokens(family_id);
CREATE INDEX refresh_tokens_expiry ON refresh_tokens(expires_at);
CREATE INDEX email_verification_expiry ON email_verification_tokens(expires_at);
CREATE INDEX invitation_expiry ON invitations(expires_at) WHERE status='pending';
CREATE INDEX reminders_due ON reminders(scheduled_at) WHERE status='pending';
CREATE INDEX notification_logs_due ON notification_logs(next_attempt_at) WHERE status IN ('pending','failed','processing');
CREATE INDEX report_jobs_pending ON report_jobs(created_at) WHERE status IN ('pending','processing');
CREATE INDEX audit_logs_history ON audit_logs(wedding_id,created_at);
CREATE INDEX audit_logs_entity ON audit_logs(entity_type,entity_id,created_at);

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN NEW.updated_at = clock_timestamp(); RETURN NEW; END;
$$;
DO $$ DECLARE tab record; BEGIN
  FOR tab IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'schema_migrations' LOOP
    EXECUTE format('CREATE TRIGGER touch_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()',tab.tablename);
  END LOOP;
END $$;

-- Index every foreign key, including the complete tenant-scoped composite keys.
DO $$ DECLARE fk record; BEGIN
  FOR fk IN
    SELECT c.conrelid::regclass AS table_name, c.conname,
      string_agg(quote_ident(a.attname),',' ORDER BY u.ordinality) AS columns
    FROM pg_constraint c
    JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY u(attnum,ordinality)
    JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=u.attnum
    WHERE c.contype='f' AND n.nspname='public'
    GROUP BY c.conrelid,c.conname
  LOOP
    EXECUTE format('CREATE INDEX %I ON %s (%s)','fk_' || substr(md5(fk.table_name::text || fk.columns),1,24),fk.table_name,fk.columns);
  END LOOP;
END $$;

CREATE FUNCTION validate_payment() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_catalog AS $$
DECLARE total integer; paid bigint; BEGIN
  SELECT amount_minor INTO total FROM expenses WHERE id=NEW.expense_id AND wedding_id=NEW.wedding_id FOR UPDATE;
  SELECT COALESCE(sum(amount_minor),0) INTO paid FROM expense_payments
    WHERE expense_id=NEW.expense_id AND id <> NEW.id;
  IF paid + NEW.amount_minor > total THEN RAISE EXCEPTION 'Payment exceeds expense amount' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_total BEFORE INSERT OR UPDATE ON expense_payments FOR EACH ROW EXECUTE FUNCTION validate_payment();
CREATE FUNCTION validate_expense_amount() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_catalog AS $$
BEGIN
  IF NEW.amount_minor < (SELECT COALESCE(sum(amount_minor),0) FROM expense_payments WHERE expense_id=NEW.id) THEN
    RAISE EXCEPTION 'Expense amount is below recorded payments' USING ERRCODE='23514';
  END IF;
  IF NEW.currency <> (SELECT currency FROM weddings WHERE id=NEW.wedding_id) THEN
    RAISE EXCEPTION 'Expense currency differs from wedding currency' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expense_integrity BEFORE INSERT OR UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION validate_expense_amount();

REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM wedding_app;
`);
};

export const down = (pgm) => {
  pgm.sql(`
DROP TABLE feature_flags,audit_logs,report_jobs,notification_logs,reminders,
  email_verification_tokens,refresh_tokens,invitations,messages,tasks,budgets,
  expense_receipts,expense_payments,expenses,vendors,event_guests,guests,events,wedding_members,weddings,users CASCADE;
DROP FUNCTION validate_payment(),validate_expense_amount(),touch_updated_at();
`);
};
