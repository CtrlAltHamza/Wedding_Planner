export const up = (pgm) => {
  pgm.sql(`
ALTER TABLE expenses ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0);
CREATE FUNCTION bump_expense_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN NEW.revision=OLD.revision+1; RETURN NEW; END;
$$;
CREATE TRIGGER expense_revision BEFORE UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION bump_expense_revision();
`);
};
export const down = (pgm) => {
  pgm.sql(
    'DROP TRIGGER expense_revision ON expenses; DROP FUNCTION bump_expense_revision(); ALTER TABLE expenses DROP COLUMN revision;',
  );
};
