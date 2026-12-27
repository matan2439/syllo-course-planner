# Durable provider reply budget — offline draft / no activation

The launch guard staged in PR #265 uses an in-process `ReplyBudget` so an
unknown or oversize Responses request cannot spend past its pessimistic input
and output estimate. A serverless process restart, parallel worker, or released
credit could otherwise lose that state. This draft supplies the missing durable
transaction and a server-side adapter, independently of checkout and terms work.

**Do not apply `scripts/migrations/billing/006_provider_budget_draft.sql` to a
hosted database. No production schema, policy row, configuration or dispatch path
is changed. The rates match the reviewed Dec 27 short-context GPT-6 Sol Standard
guard, not a promise of future pricing. No live token counting or model call is
made by the prototype or tests.**

## Authorization and invariants

- A new SQL table holds a singleton global policy; no row is inserted by the
  draft migration. Missing row, disabled policy, or active circuit-breaker
  marker means NO new provider requests.
- An operation must exist in the actual credit ledger, belong to the verified
  owner, be reserved, use exactly one purchased credit, and have approved
  provider/model and same-environment completed Paddle payment provenance.
  Partial refunds do not inherently disqualify remaining legitimately
  reserved credits, but pending revocation, full refund, dispute/chargeback,
  missing backing or an ineligible funding source refuse dispatch. No
  promotional/free/internal/exempt bypass is implemented for this paid mode;
  design a separate approved development risk allowance before any such use.
- Each request uses a fresh random UUID attempt ID from the server. The DB
  acquires and updates the singleton policy row, locks the metered operation,
  computes available cap and reserves the full pessimistic integer nano-USD
  input plus maximum output before returning status `held`. There is only
  one open attempt per operation. Duplicate attempt IDs never return another
  dispatch authorization, not even if a prior SQL COMMIT response was lost.
- Every reserve and settlement/uncertainty change updates the same policy row.
  With PostgreSQL READ COMMITTED, blocked workers see committed previous holds;
  repeatable-read/serializable collisions cause serialization failure
  (do not dispatch after an ambiguous error). Budget rows/costs are durable;
  they cannot be reset by opening a new worker/run or returning a credit.
- Limits: up to 300,000,000 nano-USD per purchased reply ($0.30 cap in PR #265);
  at most 272k counted input, 4,096 output, at least 512 output. Pessimistic
  input 2,750 nano-USD/token and output 11,000; settlement charges all noncached
  input at pessimistic rate, cached at 220. The DB returns the exact allowed
  output cap; do not send the original oversized requested output cap.
- Settlement consumes only trusted terminal provider usage (same model/tier,
  counted input/output within held limits, sane cache count, exact known
  terminal status). It calculates bounded cost itself. Exact retries are
  idempotent and cannot rewrite a settled cost. Missing/invalid usage or
  timeout keeps the entire hold and blocks that operation; a subsequently
  verified terminal response may reconcile it but does not unblock it.
  Incomplete/failed terminal responses with valid usage settle known cost
  and block further generations. An observed model/tier/usage contradiction
  or conflicting duplicate freezes global admission until reviewed; no
  automatic reset. Nothing estimates a timeout as free.
- The lifetime global spend cap counts all settled costs plus open holds.
  Per-account and global exposure caps count the same spend EXCEPT known
  settled spend on an actually delivered, still-paid operation. Reserved,
  released, uncertain, abandoned, refunded/chargeback and missing operations
  retain exposure. This means repeated failures cannot recycle a released
  credit into unbounded spend, nor evade the global cap by changing account.
  Limits are intentionally cumulative with no rolling-window reset: define
  a reconciled, operator-reviewed period/revenue policy before commercial
  activation. Financial reversal/deletion may increase exposure beyond a
  lowered cap after admission; subsequent dispatch is blocked by cap checks,
  and the global lifetime spend cap still accounts for commitments.
- No prompts or response text, card data, emails, provider credentials or raw
  user UUID added. The ledger records operation/attempt IDs, token counts,
  quote, settled cost and pseudonymous owner key. The UUID-derived key is
  pseudonymous, not anonymous; retention of provider spend when underlying
  account/operation is deleted requires counsel's decision. We intentionally
  do not cascade delete provider commitments, as that would reopen the cap.
  New tables/functions revoke anon/authenticated/PUBLIC access and do not
  expose client-side writes. There is no user-credit or refund rule change.

## Integration checklist (not done)

1. Review exact real Paddle net revenue, provider rates, payment currency,
   refund and chargeback reserves, cash-flow delay and risk allowance with
   operator/attorney. **A positive failure allowance is not a zero-subsidy
   guarantee.** Decide explicit per-account risk, global risk, global total
   spend and operation limits before inserting a policy. Never try to force a
   credit charge for a failed/unserved reply to solve this.
2. Refactor production `openMeteredOperation` to provide a server-only verified
   owner and metered operation ID after a successful credit hold. Do not take
   either from browser JSON. Wire `createProviderBudgetStore` into all paid
   OpenAI Responses generation attempts after exact full input counting (as in
   PR #265). **Only dispatchAllowed: true** from a newly committed hold grants
   one network send using its outputLimit and model/tier. Never dispatch on
   replay, denial, database absence, timeout or malformed acknowledgment.
   Disable provider retry bypass: each actual generation attempt needs its
   own authorization/unique ID; aborted/unknown requests retain the hold.
   Recheck pricing, known model/tier and exact-count validity before every
   dispatch. Hosted paid tools, unpriced/unknown models and any other
   provider route remain blocked until independently guarded and verified.
3. For both JSON and SSE, parse response usage at the original wire boundary
   BEFORE sanitizer or user-visible output. `settle` computes conservative
   cost, preserves idempotency, and blocks on contradictory responses.
   Await durable settlement or keep hold; terminal usage may arrive after
   credit release/settlement, and must still be recorded. Record appropriate
   uncertainty on aborts/disconnect/missing terminal. Do not conflate provider
   settlement with existing user credit finalization; partial delivered
   output, refunds and consumer entitlements retain their separate policies.
   **Existing streaming boundary:** conversation charges/finalizes the credit
   at the first visible text delta, but the agent may still need later model
   calls after tool outputs. This draft admits only operations in the reserved
   state; mechanically wiring it into that path would block a later call
   after early delivery. Before integration, decide and test a server-owned
   active-run lifecycle (not a generic permission for any delivered credit)
   or a terminal-only generation boundary compatible with existing delivery
   guarantees. Preserve partial-reply settlement, no-charge failures, and
   explicit Apply. Test text → tool → text, disconnect, terminal close and
   restart/replay; do not simply allow any delivered operation to spend.
4. Existing credit reserve/finalize/release row locks are respected; the cost
   gate adds its own serialized singleton row intentionally. Rehearse
   independent PostgreSQL connections, simultaneous reserves/settles,
   refund/revocation races, release while streaming, account deletion,
   process kill/restart and SQL-ack loss, permissions, rate/economic audit,
   and query plans before production. A refund arriving after authorization
   or provider billing outside documented rate/usage assumptions cannot be
   made impossible by local code; circuit-breaker and reconciliation protect
   future spending rather than undo external charges.
5. Local PGlite is a genuine PostgreSQL engine but single connection; tests
   exercise interleaving and repeated independent service objects, not a
   multi-host real settlement or cross-connection stress test. Explicitly
   approve durable migration and rate-cards, check existing billing state
   and locked-down production DB permissions, integrate all paths,
   load-test aggregate scans under singleton contention, add aggregate admin
   visibility and reconciliation alerts, and then activate only under the
   reviewed policy (not as part of a general web deploy). No automatic
   budget-reset endpoint, no manual deleting attempts to clear blocked state.

A hard cap is a worst-case authorization on the documented price schedule,
not a guarantee a provider will never bill more. Compare actual provider billing
and Paddle net payouts and halt if pricing or usage evidence changes.

## Reproduce locally

```bash
node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --runTestsByPath tests/api/provider_budget_store.test.ts
npm run typecheck
```

The test uses `createBillingDb` with all existing billing migrations and the
draft migration applied twice to an isolated, synthetic PGlite database. No
credentials, real users, hosted data, tool-side network or inference.
