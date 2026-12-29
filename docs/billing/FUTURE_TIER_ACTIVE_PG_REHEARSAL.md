# Independent-session future-tier active-run and terminal delivery review

Independent-session donor stacked on exact #353 a9eb1c145f1b8d9be2feaaf9f84c77f79e98ad83.
Original #265 and #270 dependency commits pinned and blob-verified. Actual
#344, #348, #351, #353 private SQL and synthetic original wire fixture.
No real bank/provider/customer receipt or actual server/SDK integration.

Private disposable PostgreSQL cluster and distinct session PIDs. Eleven
cases require observed pg_blocking_pids waits plus legacy v2 regression.
Duplicate terminal receipts, direct premature settlement, ready with
in-flight physical attempt, verified unstarted release versus claim,
unknown claim acknowledgement versus abort, possible output disconnect
versus receipt, refund/invalidation before terminal ready/receipt,
receipt first then late refund, terminal rollback and lost debit ack.
Assert exact units/debit count and retained provider expense.

Refund/invalidation ordering expectations are conservative future-tier
candidate behavior, not a commercial policy: before ready (no answer
visible), deny preparation and allow verified buffered release/revocation;
after ready possibly visible, retain in reconciliation rather than allow
automatic debit/release if financial evidence invalidated. Receipt committed
first remains a single already recorded debit, never replay/erase it.
Initial test-only donor a778908b / CI 52497475012 confirmed an actual lock wait with refund/invalidation first, but returned ready_no_debit instead of denied. Narrow isolated correction on this branch rechecks the locked payment, lot, current matching earned/cash observation and invalidation before ready or matching terminal receipt. After ready, invalidated/unknown backing transitions to reconciliation, retaining rights and expense. No old v2 modification.

Still no inference of application-level completion from one completed
provider round (tool continuation can remain). Actual runner terminal
proof, trusted server-side receipt and durable retrieval, incomplete/partial
delivery policy, customer remedy and retention, provider count/rates,
actual cash/fees and server wiring/roles/reconciliation remain required.
No runtime mount, registered migration, production DB, real provider call,
Paddle setting, prices or legal activation.
