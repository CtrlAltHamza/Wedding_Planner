export const up = (pgm) => {
  pgm.sql(`
ALTER TABLE report_jobs ADD COLUMN lease_token uuid,ADD COLUMN filename varchar(120),ADD COLUMN content_type varchar(80);
CREATE INDEX report_jobs_retention ON report_jobs(expires_at) WHERE output IS NOT NULL;
`);
};
export const down = (pgm) => {
  pgm.sql(
    'DROP INDEX report_jobs_retention; ALTER TABLE report_jobs DROP COLUMN lease_token,DROP COLUMN filename,DROP COLUMN content_type;',
  );
};
