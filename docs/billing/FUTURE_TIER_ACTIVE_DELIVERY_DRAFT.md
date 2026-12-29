# Future-tier active run: buffered terminal delivery candidate

Review-only stacked on #352 b13b6f5f07b201216f2bb67b45d14cf040414c60.
Current v2 behavior unchanged. No mounted route, production schema, actual
bank proof, paid inference, legal/price or product activation.

## Actual source mismatch and choice

Exact #265 95395e09 source: conversation onTextDelta invokes meter.deliver
before first streamed answer text; course-planner stream peeks first chunk and
does meter.deliver before writing it. The original SDK transport withDurableResponsesClient
opens a fixed lease, checks exact counted full input, uses store.authorize
before raw wire, then terminal-settles each JSON/SSE response. It supports
post-first-text tools for old one-unit credit by its exact delivered backing
predicate. Its tests/api/paid_ai_routes_budget.test.ts exercises that actual
controller behavior. #351 future claim deliberately refuses after operation
finalization, and #265 authorize does not know the final exact outgoing wire
digest. Merely wrapping its one-credit store, returning fabricated dispatch
authorization or declaring first-text full multi-unit consumption would be
unsafe and impose an unapproved partial-delivery policy.

Option A: preserve first-visible streaming with new exact multi-unit delivered
backing, immutable active lease, verified one delivery receipt/lot allocation
and tool continuation. This offers the most responsive UX but may charge the
entire bundled action for partial output, a product/legal decision not made.
The #265 one-unit delivered backing and old controller/SDK authorization are
not a compatible new-tier positive path.

Option B (this candidate, not approved customer policy): buffer answer text
and tool result through the entire future operation; show only non-answer
progress until all provider attempts have completed and the durable run is
closed. Then deliver the complete answer and one exact-unit debit after
verified complete terminal delivery. Tradeoff: students lose early visible
answer text during processing; progress events can still show work. Existing
v2 first-text streaming and one-unit debit remain unchanged.

## Isolated exact lifecycle

Private state binds exact #344 quote, owner, operation, payment/lot, version,
mode, route, context digest, units and cap and #348 whole exposure. Fixed
lease no longer than quote expiry or four minutes. New gate on #351
future_wire_runs and future_wire_claims requires exact open lifecycle run;
no restart/reopen and no send after ready, closed, released or reconciliation.
Use existing #265 global policy then payment/account/operation/lot locks.
Original native run closed before ready, requiring all real synthetic native
attempts completed/settled, no pending. The result digest refers only to
complete buffered answer. Actual #344 settlement is invoked once, with a
private lifecycle marker; direct premature deliver or release blocked.
Verified undelivered open-buffered outcome with no pending attempt may return
credits; #348 monetary exposure and all provider holds/settlements retained.
Ready state means potentially visible result; failure/disconnect/uncertain
ack now retains credits and costs for reconciliation, neither silently
charges nor releases. Lost terminal debit acknowledgement may have committed;
exact replay returns already-delivered, never debits twice.

## What actually runs

Pinned #265 original route/transport/test files are verified by blob hash for
the source comparison (the old positive SDK/HTTP tests are NOT rerun as a
future mounted route). The original #265 count/send fake wire fixture and
actual #351 private SQL claim, #348 cash/earned and #344 quote/settlement
execute twice with synthetic first text + tool call then second answer after
synthetic tool result. First response text is buffered; only fake non-answer
progress visible. Terminal mock application stream reads complete answer before
passing a synthetic verified receipt digest; no real consumer receipt, real
runtime SDK or provider. Scenarios test exact two-unit debit once, unstarted
release, known failed second response/no visible answer, unknown native usage
retention, disconnect after possible partial terminal output, lost ready or
debit ack, replay/restart and v2 unchanged. PGlite is one physical connection:
independent PostgreSQL active-run/settlement concurrency is still required,
including competing terminal preparation/receipt/close/disconnect/refund,
role restrictions and lost acknowledgement recovery. #352 independently
proved the underlying wire transaction, not this new lifecycle.

## Required before actual use

Actual terminal-delivery semantics, trusted server-side receipt and durable
complete response retrieval (including crash after debit or after bytes but
before debit), retention/privacy/legal policy, incomplete/partial user rights
and durable reconciliation must be specified. A digest alone cannot deliver
or prove the result was received. Unknown delivery may be retained here only
for conservative review; no indefinite production restriction authorized.
Do not trust client acknowledgements. Must connect actual future-mode
tool/runner authorization, every SDK wire and stream path, no unguarded
fallback, no per-action purchase, no silent change to v2 rights. Actual
provider exact count/pricing and cash payout allocation, risk and privileges
remain independent prerequisites. No positive future HTTP path is mounted;
#346 still denies. No live inference or actual bank proof.
