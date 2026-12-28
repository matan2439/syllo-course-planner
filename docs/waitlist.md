# Degree waitlist (הרשמה מוקדמת)

Students whose university/degree is not in Syllo yet register interest at
`/waitlist` (Hebrew/English, follows the site locale): email + requested
university + requested degree + explicit consent to one launch update.
Linked from `/programs` ("your degree is not here?") and the site footer.
Prefill is supported: `/waitlist?university=…&degree=…`.

## What ships without a database change

- `web/app/waitlist/` — the form (ProductShell, site theme/dark mode,
  animated background and logo untouched), client validation identical to
  the server's via `shared/waitlist.ts`, honeypot field, consent checkbox
  (never pre-ticked, never inferred).
- `api/waitlist.ts` — `POST /api/waitlist`. Validates, de-duplicates and
  stores. **Fail-closed until the table exists**: no `DATABASE_URL`, or the
  table missing (Postgres `42P01`), returns `503 waitlist_unavailable` and
  stores nothing. The form then says so plainly and offers a pre-filled
  email to support instead — it never shows a fake success.
- There is deliberately no GET/list endpoint. Entries are personal data;
  only the operator reads them, in the database.

## The one blocked step: production migration (owner approval required)

Storage needs one new table. Merging this code does **not** apply it.

1. Apply `scripts/migrations/planner/004_degree_waitlist.sql` to the
   staging/preview Supabase project first; submit the form on a preview
   deployment and confirm a row lands, a duplicate returns
   `already_registered: true`, and `anon`/`authenticated` cannot read the
   table through the Data API (RLS on, no policies, grants revoked).
2. With the owner's explicit approval, apply the same file to production.
   It is additive only (`CREATE TABLE IF NOT EXISTS` + one index); no
   existing table, billing or auth object is touched. Rollback:
   `004_degree_waitlist.down.sql` (drops all entries — export first).
3. Verify on production: submit a test entry, see the success state,
   delete the test row, check runtime errors.

No paid external service is needed: the table lives in the existing
Supabase project and the endpoint on the existing Vercel deployment.
Until step 2, signups arrive only via the email fallback and are added
manually once the table exists (only with the consent text they sent).

## Privacy rules baked in

- Minimal data: email, university, degree, locale, source, consent
  version + timestamp. No name, IP address, user agent or account link.
- Consent wording is versioned (`WAITLIST_CONSENT_VERSION` in
  `shared/waitlist.ts`); bump it when the form text changes materially.
- Use: demand signal (which degree to add next) + one update when that
  degree opens, or a material availability update. No spam, no marketing
  list, no sale/sharing. The privacy policy says exactly this.
- Deletion on request via the contact page, from the registered email:
  `DELETE FROM public.degree_waitlist WHERE email = lower('<email>');`
- Retention: after a degree opens and its update is sent, delete that
  degree's rows. Review the table at least yearly and delete stale rows
  for degrees that will not be added.
- Before sending any launch update, use a sender setup with a working
  opt-out; the consent covers the launch update, not a newsletter.

## Operator queries

Demand by requested degree (no emails needed):

```sql
SELECT university_norm, degree_norm, count(*) AS signups, min(created_at) AS first_signup
FROM public.degree_waitlist
GROUP BY university_norm, degree_norm
ORDER BY signups DESC, first_signup;
```

Export one degree's list when it opens (then delete those rows):

```sql
SELECT email, locale, consent_at
FROM public.degree_waitlist
WHERE university_norm = '<university_norm>' AND degree_norm = '<degree_norm>'
ORDER BY created_at;
```

## Anti-abuse

Honeypot field (silent drop), strict length/format validation shared by
client and server, no links in university/degree, 8 KB body cap, unique
`(email, university_norm, degree_norm)` so repeats refresh consent instead
of piling up. If bot volume ever becomes real, add a CAPTCHA/rate limit
at that point — it is not needed to open, and no third-party tracker is
loaded on the form today.
