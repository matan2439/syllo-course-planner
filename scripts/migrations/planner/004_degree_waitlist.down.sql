-- Rollback for 004_degree_waitlist.sql. WARNING: drops every waitlist entry.
-- Export first if any signup must be kept (see docs/waitlist.md).
BEGIN;
DROP TABLE IF EXISTS public.degree_waitlist;
COMMIT;
