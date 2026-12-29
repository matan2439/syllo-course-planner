# Future tier: actual meter boundary rehearsal (not launch-ready)

Stacked review on #344 d58deb70fa1992335f19aa789f1a3ced0c12a221.
No mounted runtime imports, migration registration, provider/checkout calls,
new price, legal acceptance or change to existing v2 rights. The synthetic
adapter has no successful meter or provider authorization output. Its default
is refusal, including if the legacy meter might allow a developer exemption.
An explicit synthetic accounting-only option tests the actual #344 private
reservation and release. This is not a runtime launch flag.

## Exact existing contract incompatibilities

* #265 `95395e09c37d89a8168af43ec8af8051f8ec1c17`:
  `api/ai/metering.ts#withMeteredProviderClient` derives a private capability
  from its own legacy `reserveCredits`. Neither the current main's one-credit
  meter nor this staged capability can be fabricated from a future quote.
  `provider_budget_store.ts#createProviderBudgetStore.authorize` invokes
  `reserve_provider_reply_attempt(user,operation,run,attempt,tokens,output)`
  and validates fixed SOL_LIMITS. `durable_responses_transport.ts` checks
  the same fixed cap and identities. The SQL assumes the one-credit paid
  operation; it does not check a future quote/mode/lot/operation binding.
  Do not call either independently after future accounting reservation.
* #270 `ed06ae8d1450844bf96dc3846d8d53a94d2ceff0`:
  `earned_backing_rehearsal.ts#rehearseEarnedBacking` requires reserved
  operation credits === 1 and an allocation amount === 1. Current durable
  evidence is bounded payout-earnings observation, not actual settled cash.
* #284 `04a107feb65ed39e610475047af2665623432e0e`:
  `provider_binding_rehearsal.ts#rehearseBoundRun` locks the global provider
  policy and caps it at 300,000,000 nanoUSD; `rehearseBoundAttempt` requires
  the allocation amount === 1, then invokes the staged provider attempt SQL.
  It returns only accounting state recorded/refused; no exact bytes claim.
  #285 independent sessions proved direct standalone provider run bypass.
* #297 `d66a8dba419f24d41b592894ea11110aeb1b814a` inventories both SDK
  routes and rehearses claims synthetically. It installs no provider dispatch
  control. Neither recorded nor reserved_accounting_only grants any send.
* #342 provisional modes (one through four credits, 250,000,000
  nanoUSD per credit) are not the fixed one-credit protocol. Even the basic
  one-credit case differs in rights/version, cap and verified cash semantics.
  No coercion to one credit, no silent fallback to legacy reserve or reduction
  of AI quality. No final package/weights/price approved by this contract.

## Actual seam covered

`createConversationHandler({openMeter})` and actual
`course-planner.ts#openMeter` (mocked import of openMeteredOperation) run
their production request schema and meter-refusal paths. The rehearsal accepts
only an injected server-owned selection with verified owner, digest, quote and
route/mode; no raw client field can establish it. Existing conversation schema
rejects unknown mode/quote; course schema strips them (see #342). The adapter
compares the immutable quote's actual lot/payment before calling the #344 SQL
that locks and checks owner, payment, quote, action and available whole lot.
It always refuses controller dispatch. Confirmed unstarted reservations are
released using the exact binding. Unknown reserve/settlement acknowledgment is
reported to a synthetic reconciliation callback; no retry/send, no assumption
of successful release or automatic charge. Production requires a durable
reconciliation journal (including crashes before callback); this callback is
not that journal. The adapter is **not** a substitute for a proper production
meter, rights resolver, or locked provider claim.

Mock actual controller invocation never reaches the planner run or course
advisor callsite, including the streaming request flag and raw forged request.
Consequently it cannot reach SDK initial, retry, tool continuation or tracing
through these callsites. This is not proof that a positive provider dispatch
path intercepts every byte. No model API or actual customer session was used.
The PGlite ledger is a single connection; #344 separately passed independent
PG concurrency for the reservation domain, not the integrated provider/cash
domain. The existing v2 tests remain applicable; no legacy handler changed.

## Required positive contract, absent today

1. Real authenticated mode-specific server selection, deterministic request
   digest including effective board/context revision, runner tool and output
   authorization per mode, and explicit immutable grant fulfillment.
2. Reconcile actual settled merchant cash, complete fees/adjustments/refunds,
   reversals and payout/risk policy; unknown, stale or contradictory evidence
   denies all future-tier dispatch. Never derive cash from nominal price.
3. Reviewed atomic bridge under consistent global policy then
   payment/account/operation/lot locks: bind the exact #344 quote ID, policy,
   owner, operation, selected payment/lot, credits, mode, route, context digest,
   provider/model/tier and cap to immutable #270 earned/cash hold and #265
   provider run. Parameterize both from the locked binding, not a passed-in
   price or caller's number; preserve old v2 terms and remaining balance.
4. Replace independently usable provider-run/attempt authorization for new-tier
   grants with one privileged transactional exact-wire claim, using #265
   count/send separation, no implicit fallback/tracing/retry, fresh distinct
   attempt ID, verified full input (including tool/context/system material),
   digest of actual outgoing bytes + destination, current rates, output cap,
   whole-run budget and current cash/risk revalidation. Persist single-use
   claim before each physical send. #297's synthetic integer counts aren't
   evidence of real input. Unknown usage retains full worst-case exposure;
   retries or tool continuations must reauthorize, never reuse a claim.
5. Bind actual delivery and settlement, retain uncertainty on any post-commit
   or post-send ambiguity, keep provider/cash exposure after released credits
   when a send may have occurred; independent PostgreSQL concurrency and
   durable replay/refund/revocation tests for the combined bridge. Role
   privileges must remove alternate authorization/bypass paths. Separate
   authorized real provider-cost calibration and legal/payment approval
   remain needed before any activation.

There is intentionally no successful send test or claim of production
readiness. No duplicate replacement of the existing provider/cash drafts.
