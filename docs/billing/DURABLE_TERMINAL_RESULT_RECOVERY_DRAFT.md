# Durable future-tier terminal answer recovery (review only)

Base exact current main 92b87576d7f19255a10ffa384cec5576c658d933. Separate
from review-only #354 stack (exact 86959e5541634da6f3c26614c8f1ad3effc43a40).
No production role/retention policy, DB migration registration, provider
send, Paddle setting, pricing, legal or new Vercel function.

## Actual current path

Conversation POST generates a new metered operation and first streamed text
can debit before full terminal response. GET only restores the planner
session view (not an immutable result, session may overwrite/expire).
Course planner POST peeks first text and debits, streams plain text; no GET
or result key. Existing React transcript/last answer is local component state;
no durable per-request receipt. Legacy v2 current first-text semantics remain
unchanged. Do not infer a recoverable paid answer from a session/proposal
receipt or a closed provider round.

## Narrow production-shaped seam: disabled unless explicitly injected

The actual existing two Vercel handlers recognize only an explicit future
result request key: GET query result_request_id + program_id, or POST retry
header x-syllo-result-request-id after actual existing route request-schema
validation. No new function or legacy client change. Default handlers do
not supply ResultAccess, so explicit marker fails closed with 503 before any
model/meter. A normal old request without marker follows original paths.
No env switch, no default SQL pool, no mounted future admission or inference.
Test dependency uses verified account identity interface, not anonymous
session, exact account/endpoint/program/key; POST same validated-body digest
or 409. GET returns historical exact UTF-8 answer bytes only for recorded
delivered lifecycle + matching actual debit state and checked result hash.
No bytes for pending/ready, released, conflicting, corrupt or reconcile state.
Set private no-store, explicit content type and historical marker; retrieval
never calls a meter, starts a provider run or changes the board. Actual
proposal application retains its independent version validation. The client
will need to preserve key across reload and use retrieval without fresh
purchase/dispatch, with explicit historical display; no frontend rollout yet.

## Exact future result storage/admission

The unregistered SQL extension expects exact #354 schema. A single immutable
account-wide request key binds quote, owner, operation, route, program,
request-body digest and separate immutable quote/context digest, exact units,
cap and single payment/lot. Register within same transaction as original #348
reservation, before #353 active-run open. Any duplicate key or failed
registration rolls back both reservations (uncertain commit is not dispatch
permission). Require exact registry for all future active opens. Before
original #354 ready/close, store exact strictly validated JSON conversation
response or plain UTF-8 course response, bounded 256KiB, SHA-256 in DB and
reader, same transaction with original ready/close; any failure rolls back
terminal preparation. New triggers prevent old direct future debit and
ready/deliver without recoverable matching bytes; no extra v2 requirement.
No debit merely for storage/read. Existing #354 trusted terminal delivery
receipt remains required for the one exact future debit. The synthetic
fixture invokes it only as a verified mock completion; no real client receipt
or actual server delivery policy is claimed. If result definitely never
available/visible, original #354 verified buffered abort can return credits;
if ready/potential visibility or uncertain provider/ack, preserve reservation
and expense for reconciliation, return status only. Already delivered
answer later unrecoverable is a remedy/reconciliation issue, never rerun
or automatically charge a second time.

Current main actual controller entrypoints are tested with the dependency
injected, genuine existing billing schema and original #354/#270/#265
fixtures from exact pinned checkout, original #351 fake physical wire for
known synthetic terminal output, and no paid send. Tests cover exact recovery
after new controller instance, owner/program/route isolation, digest conflict,
atomic duplicate admission rollback, no default fallback, absent/corrupt or
ambiguous results, terminal bytes immutability and legacy GET/POST paths.
Actual provider counts/results and cash proof are synthetic. PGlite is one
connection, independent cross-ledger concurrency still required for this new
result registry and terminal-store transaction.

## Before charging

Agree future partial/delivery/refund remedies and whether the legal service
is deemed delivered on durable availability or trusted verified receipt;
do not treat client-provided hash/ack as proof. Design tested durable result
storage/retrieval TTL, per-user access, deletion/account erasure, retention
and paid-result expiry/compensating remedy (immutable prototype intentionally
has no deletion worker). Verify exact reply semantic/result shape, terminal
mode-aware runner completion after all tools, actual SDK and transport
interception, crash/receipt recovery, strict access/roles, actual cash/fees
and provider count/rates. Existing #346 route refuses future dispatch;
no new positive path in this draft. Working prices and allowance are
separate recommendations, no launch or charge approval.
