# Independent-session exact synthetic wire claim rehearsal

Test-only donor stacked on #351 35aa617e915af2479a3563871e04c4fabf4ba23d.
Original #265 wire factory and #270 reader/SQL pinned and blob-verified.
Actual #344, #348 and #351 schema and implementation unchanged. Shared test
fixture extracted from #351 PGlite runner, not a replacement wire or ledger.
No provider, bank evidence or hosted database. Fully synthetic fake count,
fake generation and usage; the production controller still refuses.

The opt-in PR CI runs strict standalone TypeScript, 8 existing PGlite scenarios
and nine real independent PostgreSQL races on a disposable private Unix
socket cluster (no listening TCP, no DSN, no persistent data). Four distinct
backend PIDs required, each scenario requires observed actual
pg_blocking_pids wait before releasing the first transaction.

1. Same quote/run competing physical attempts after a settled call. One
   candidate records, waiter cannot overdraw whole-operation quote cap.
2. Same attempt/body competing replay; later same-body/new-ID replay denies.
3. Independent quote/payment/account claims compete for shared global cap.
4. Cash invalidation first commits under payment lock, waiting claim denies.
5. Claim first commits, late refund/invalidation waits; existing provider
   hold/settlement remains counted after credit release, later claims deny.
6. Run lease expires under shared policy lock, waiting attempt denies.
7. Exact bound first-text finalization wins account lock; waiting continuation
   refuses. Not evidence of a correct active-run experience.
8. Claim/run/attempt rollback; waiting exact identity records once and only one
   fake generation occurs.
9. Lost commit acknowledgement, waiting same attempt and later new-ID replay
   refuse; full native held cost retained, zero fake generation.

Actual provider counting/pricing, bank payout attribution/cash proof writer,
retention/reconciliation, role and durable recovery, and active-run
settlement/SDK interception remain blockers. The controller must continue to
deny future-tier dispatch. No actual paid call or migration is authorized.
