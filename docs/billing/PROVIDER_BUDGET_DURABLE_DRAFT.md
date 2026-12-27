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
  owner, be reserved when opening its one active run, use exactly one purchased credit, and have approved
  provider/model and same-environment completed Paddle payment provenance.
  Partial refunds do not inherently disqualify remaining legitimately
  reserved credits, but pending revocation, full refund, dispute/chargeback,
  missing backing or an ineligible funding source refuse dispatch. No
  promotional/free/internal/exempt bypass is implemented for this paid mode;
  design a separate approved development risk allowance before any such use.
- Before a first provider authorization, the server creates an opaque fresh
  run UUID once for the verified reserved operation and must receive a fresh
  `opened` acknowledgement. The durable run has a fixed five-minute lease with
  no renewal or reopening (even if no attempt was made). A duplicate open,
  wrong UUID, missing run, expired lease, or explicitly closed run grants no
  new dispatch. Run UUIDs remain process-local server capabilities, never
  accepted from request JSON, persisted to client state, or looked up/recovered
  by a restarted handler; a lost open acknowledgement ends the run for that
  caller. Open grants no provider send by itself; use a newly held attempt.
- A still-active run can continue after first visible text triggers existing
  credit finalization only if a prior provider attempt is completed and settled,
  created before finalization, and the actual usage transaction is an
  `ai_usage` row matching owner, operation, debit, and exact allocated credit
  lot. Paid backing is rechecked at every authorization. Missing/incorrect
  charge proof, pending revocation, refund invalidating backing, or dispute
  stops subsequent generation. Payment and lot rows are share-locked with
  NOWAIT during admission; contention must refuse dispatch, not retry a wire
  send. Existing credit policy is untouched. A reversal after a committed
  hold cannot retract an external charge, and the hold remains counted.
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

## Integration and activation checklist (draft wiring complete, launch checks pending)

1. Review exact real Paddle net revenue, provider rates, payment currency,
   refund and chargeback reserves, cash-flow delay and risk allowance with
   operator/attorney. **A positive failure allowance is not a zero-subsidy
   guarantee.** Decide explicit per-account risk, global risk, global total
   spend and operation limits before inserting a policy. Never try to force a
   credit charge for a failed/unserved reply to solve this.
2. The staged `openMeteredOperation` now provides a server-only verified
   owner and metered operation ID after a successful credit hold, never
   from browser JSON. The draft wires `createProviderBudgetStore` into both paid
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
   **Existing streaming boundary:** the draft now supports a same-run
   continuation after first visible text finalizes the credit, with exact
   credit transaction/allocation proof. The route must explicitly open a new
   run before first generation, retain that opaque ID privately in the live
   handler, require a new held attempt for every follow-up, and close in
   terminal success/error/disconnect cleanup. Do not discover or resume old
   runs after worker restart or retry a lost open acknowledgment. Never
   schedule sends after lease expiry; use a shorter handler deadline to account
   for SQL/network latency. The lease bounds DB admission, not an external
   provider already authorized/sent before expiry. Do not equate lease expiry
   or close with provider cancellation or permission to release a hold.
   Both paid routes are now wired in the isolated draft; no production deployment. Test original stream wire boundaries,
   timeout, partial delivery, refund and explicit Apply before activation.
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

## Offline staged transport integration

`api/ai/agent/durable_responses_transport.ts` supplies an operation-scoped
`withDurableResponsesClient` callback. It opens a fresh private run, constructs
an OpenAI SDK client with retries disabled, validates and counts the final
self-contained Responses payload (using the existing count contract), and
obtains a unique durable hold before each raw wire send. It pins the standard
tier and exact DB-issued output limit and refuses redirect following. SSE
terminal frames are inspected and durably settled before forwarding them to
the SDK, with raw usage validation before the compatibility sanitizer.
The next generation waits until terminal settlement and stream EOF.
Unknown costs remain held; the scope closes on error, cancellation or callback
completion, and a four-minute admission/abort deadline stays below the DB lease.

The installed Agents SDK mock replay uses split SSE chunks, waits until the
first visible text triggers actual synthetic credit finalization, then
settles the first provider response and authorizes the tool-follow-up within
the same run. The existing paid-route draft integration uses this module. All counts and sends in tests
are injected local, deterministic mocks; no credentials or paid calls.

Future route integration must provide the trusted *single-attempt* raw
transport (not a retry wrapper) and exact provider count implementation,
and must only use the scoped SDK for the run, consume or cancel streams,
and not return an unfinished stream or SDK object to external consumers.
The prototype refuses post-scope dispatch even if a caller retains the client.
Tracing must remain disabled for offline and approved production integration.
The timeout is admission/disconnect protection, not proof that provider side
work was cancelled or never billed. Missing/ambiguous DB acknowledgment retains
commitments and blocks the operation; no auto-reopen or early release.
Real cross-worker/load tests and all other endpoint paths remain unverified.

Reproduce the mock integration:
`node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --runTestsByPath tests/api/durable_responses_transport.test.ts`.


## Trusted count / raw wire dependencies (offline staged)

`createOpenAIResponsesWireDeps` creates a fresh per-reply factory with a
server-provided project API credential. Only use it within
`withDurableResponsesClient` using that reply's durable store. It uses
fixed HTTPS endpoints and no application retry, redirects, inherited caller
credentials or organization/project headers. The count path is strictly
`POST /v1/responses/input_tokens`, separate from the sole generation path
`POST /v1/responses`. Its timeout is 20 seconds and it also respects caller
cancellation. Missing/malformed/wrong-type/oversize count replies fail closed.
Counting never authorizes generation by itself. One transient SHA-256
fingerprint binds the full countable JSON to a single matching generation
attempt, then is consumed before raw dispatch; it is not persisted or logged.
The upstream durable ledger **must** authorize the precise attempt and
maximum output before the raw generation sender is called. The local
fingerprint is not an external provider receipt.

Official documentation checked 2026-12-27:
- [Count endpoint reference](https://developers.openai.com/api/reference/resources/responses/subresources/input_tokens/methods/count)
  specifies the count route and response shape (`object: response.input_tokens`
  and `input_tokens`).
- [Token counting guide](https://developers.openai.com/api/docs/guides/token-counting)
  specifies matching model, full inputs, instructions and tools, with
  `max_output_tokens` only on generation. Auto-truncation is refused here
  because output caps may change the model context. No local estimates or
  fallback generation calls.
- [OpenAI Help Center](https://help.openai.com/en/articles/4936856-understanding-and-counting-tokens)
  explicitly documents the count endpoint as free and separate from billed
  generation. Reconfirm terms and billing before live activation; no usage
  report or actual provider request was made as part of this patch.

The API documents a precise count for the same input, not a signed admission
token binding subsequent provider execution or a provider-side spending
reservation. Actual usage is checked on terminal response by the durable
store; contradictions retain holds and stop future sends. A deployment
must confirm the provider's actual supported model/fields/price and reconcile
real billing separately, including infrastructure costs. This factory's
network seam is a trusted single-attempt fetch (production default is native
fetch, tests use only a fake). It makes one invocation per wire request;
network/provider internal delivery behavior is not asserted to be exactly
once. No production configuration or deployment is changed.

The split SSE Agents SDK/PGlite integration test now uses this factory with an
offline two-path fake fetch, asserting count→hold→wire→settle on each of two
generations, real first-text credit finalization between them, one paid credit
and a terminal close. Focused factory tests cover wrong route/controls/headers,
count schema/status/size, cancellation and no repeated send after uncertainty.

## Draft wiring of both paid HTTP routes

The staged handlers now consume the same scoped provider transport:
`api/ai/conversation.ts` and `api/ai/course-planner.ts`. Only a metered
operation created by the real server can enter the scope. Metering retains a
private WeakMap capability with the verified owner, generated operation ID,
SQL connection and original model, not fields supplied by the browser. A
fabricated/copied meter or a second use cannot enter, and paid model mismatch,
missing API config, absent migration or policy, denied hold and uncertain
authorization refuse rather than fall back to an unguarded SDK. The existing
authenticated developer exemption and genuine local no-DB development
mode remain separate; paid customer traffic has no unguarded fallback.
A configured-but-unavailable database cannot silently turn into local dev.

Paid Agents SDK runners disable tracing regardless of environment flags, use
the one-use exact-count/raw transport, no app retries, and close the scope
before finishing delivered streams. The production handler never accepts a
client-selected SDK model, runner, or wire dependency. Socket close aborts
the runner; scope cleanup is also registered with the existing function
waitUntil. Known empty provider completions settle provider expense but
stop the SDK's otherwise repeated empty-output loop; a reply with no
meaningful user text still returns the user credit under existing policy.

Synthetic tests exercise both real HTTP handlers with verified synthetic
owner, synthetic PGlite credit/payment/expense backing, real installed Agents
SDK and a fake two-path raw fetch. They split a first message before its
terminal event, confirm actual credit finalization before the tool
continuation, and check two durable settlements, one user credit and run
closure. Disabled/missing policy, denied hold, ambiguous reserve ack,
missing usage, empty output and forged capabilities do not bypass the
guard. Simulated HTTP socket-close events while generation is pending abort
wire fetching, retain the unknown hold, release the undelivered credit and
close the scope in both routes. No provider/API calls, production DB migration, policy activation,
production settings or deployment took place. Before launch, independently
verify actual live model/count compatibility, multi-connection PostgreSQL
races, price/net payout/risk caps, authenticated production permissions,
end-to-end browser disconnect, reconciliation, and counsel/operator approval.
