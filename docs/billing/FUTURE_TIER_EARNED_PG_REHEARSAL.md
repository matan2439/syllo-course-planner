# Independent-session combined earned/cash ledger rehearsal

Test-only donor stacked on exact #348 350c3bebf297ad3dd39dbc7d6ed7ecf23ba72a69.
The #348 implementation, #344 reservation SQL, existing #270 schemas and
reader/ingestion are unchanged. Shared fixture extracted from its PGlite runner
and used by both suites; exact #270 dependency blobs still checked. All cash
receipts are synthetic test rows. No real settlement, provider send, migration
runner, environment DSN, production role, price or launch change.

The opt-in PR CI checks out exact #270 ed06ae8d, runs strict standalone TS,
the 8 existing PGlite scenarios, then fresh private Unix-socket PostgreSQL
(initdb, listen_addresses empty, private socket permissions, disposable data).
It asserts distinct database PIDs and polls pg_blocking_pids to establish a
genuine wait for **each** of seven scenarios:

1. Distinct quotes on the same payment/lot: enough credits but insufficient
   remaining cash for two full operation caps; second rollback after first commit.
2. Distinct payment/lot allocations concurrently try the same synthetic
   transfer digest; unique constraint blocks second attribution, only one
   payment has cash backing.
3. Complete rollback of held credits, operation, binding and exposure counter
   leaves exact quote reusable; waiting backend reserves once.
4. Lock-only cash invalidation first denies waiting quote after fresh read.
5. Refund first prevents credit and exposure allocation.
6. Admission first; late invalidation/refund waits, then prevents new
   holds; already held exposure persists even after released credits.
7. Lost postcommit acknowledgement returns refusal/uncertainty, retains exact
   reserved credits and exposure, denies waiting replay.

The positive result remains accounting-only. Exact bank remittance attribution,
real proof issuance/reconciliation lifecycle, role and durable recovery work
and the atomic every-wire provider claim/rate/usage/cash gate remain unresolved.
The actual controllers in #346 still refuse future-tier dispatch.
