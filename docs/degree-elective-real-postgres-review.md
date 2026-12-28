# Independent-backend PostgreSQL rehearsal (review only)

The stacked #305 PGlite proof provided real SQL constraints/rollback but
used one connection. This follow-up reuses the exact same synthetic
`reviewAdmit` and real repository CAS transition under separate PostgreSQL
sessions. It is not a runtime adapter or registered database migration.

Local scratch PostgreSQL 16.16 binary and initdb were verified, but the
cloud sandbox did not permit creation of a private Unix-domain socket:
`Operation not permitted`. The server shut down. No local alternate bind
or permission bypass was attempted.

The narrowly triggered workflow uses an official disposable `postgres:16`
GitHub Actions service, fixed synthetic database/user, no secrets,
customer database URL or production migrations. The test is disabled by
default and additionally refuses a non-local/non-synthetic target; each
run creates its own random isolated schema. Exactly three separate
backend sessions are used: two writers and one observer. The test-only
barrier after the first claim insertion holds the canonical scope lock
and allows the observer to verify `pg_blocking_pids(waiter)` contains the
first backend's PID before releasing the transaction.

The independent-session tests demand:
- A commit winning one canonical claim and one version, while the actual
  waiting contender receives `already_claimed`; exact replay unchanged.
- A synthetic failure after claim insertion while the other backend is
  actually waiting. The waiting backend then wins, with one claim and
  no orphan board/version from the rolled-back transaction.
- No mutation on stale board version/status revision, unknown/unverified
  status or unverified placement; existing historical duplicate saved
  boards remain byte/JSON-equal and no claim is invented.
- Another owner and institution can commit while the first canonical
  scope is locked, proving the scope is not a global admission lock.

The existing ME compulsory alternative and annual-span cases remain
outside the voluntary single-elective scope. The existing #305 tests
continue to cover their preservation, not to change them.

Local focused verification: **43 tests passed, 5 real-PostgreSQL tests
skipped** because the cloud local socket was unavailable. This is not an
actual independent-session pass; workflow result must be verified before
claiming that. No production data, status, runtime mounting or deployment.

Initial official service run 52365401835 instantiated three distinct real
PostgreSQL backends (101, 102, 100), but all five real tests stopped before
semantic admission with `placement_unverified`. The existing repository
`jsonb_params.test.ts` documents that postgres.js serializes a pre-stringified
JSON input bound directly to `::jsonb` as a JSON **string**: PGlite misses
this. All review JSON bindings now use explicit `::text::jsonb`, with a
real-server JSON array shape assertion on the status seed. This corrects only
the review database binding, not the placement guard or release conditions.
The second official service run must be checked before claiming success.

## Verified independent-session outcome (second official service run)

[GitHub Actions run 52365981702](https://github.com/matan2439/syllo-course-planner/actions/runs/52365981702),
job 161969639277, tested commit `f534bab351d342a1107ca2ed04ed3a01f7a7fe6e`,
completed successfully on PostgreSQL 16.16. **48 tests, 4 suites passed**
including all five real-session tests and every previous focused proof.
The actual job log includes:

```text
INDEPENDENT_BACKENDS {"pidA":93,"pidB":94,"pidObserver":92}
OBSERVED_SCOPE_LOCK_WAIT {"waiter":94,"blockers":[93]}
COMMIT_RACE {"winner":"biomedical_engineering_years_1_2_2027","claims":1,"boards":1}
OBSERVED_SCOPE_LOCK_WAIT {"waiter":94,"blockers":[93]}
ROLLBACK_RACE {"winner":"biomedical_engineering_2027","claims":1,"boards":1}
ISOLATION_WHILE_LOCKED {"heldBy":93,"independentBackend":94}
Test Suites: 4 passed, 4 total
Tests:       48 passed, 48 total
```

These observations prove the intended canonical lock awaited by independent
PostgreSQL sessions, exactly-one projected elective claim after both the
commit and rollback races, and isolation while a different owner or
institution scope remains locked. Stale CAS/status, absent or unverified
status, historical duplicate preservation, and unsupported annual/ME
compulsory alternative policies all pass in this bounded synthetic proof.
The first failed run's decoded JSON issue was resolved by explicit text
binding; no eligibility guard was relaxed. No independent-session production
schema/adapter was tested or mounted. Actual production integration and
BME admission remain blocked.
