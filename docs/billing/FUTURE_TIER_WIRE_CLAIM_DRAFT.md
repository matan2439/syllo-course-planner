# Future-tier atomic exact-wire claim (synthetic only)

Stacked on #350 e416524f47e37a4682a27203e7e2bb93cdcf050e. Uses the
actual #344 reservation, #348 earned-and-cash exposure ledger, and original
#265 95395e09c37d89a8168af43ec8af8051f8ec1c17 provider policy, budget,
attempt and terminal settlement SQL. Exact pinned #270 revenue read/fixture
and #265 SQL, response budget and OpenAI wire dependency factory verified by
Git blob identity. #297 d66a8db audit identified the exact lowest wire claim
requirement; this rehearsal applies it to those actual ledgers, not a second
parallel cost journal. No live provider credentials, real token counting,
bank information, prices, legal approval, production role, migration runner,
or mounted route. #346 controllers still refuse every future-tier operation.

## Actual boundary and durable accounting proof

The original #265 createOpenAIResponsesWireDeps count ticket validates the
exact count projection and allows one matching physical send. Here its
explicitly synthetic raw fetch captures the actual serialized count bytes,
returns a synthetic input count, and intercepts actual outgoing serialized
generation bytes at the original factory's fixed POST URL and no-redirect
boundary. Before the fake generation callback (and only that callback), the
claim transaction verifies the count projection digest, raw outgoing digest,
model/tier, exact counted input, output cap, rate version and worst-case cost.
Both digests are persisted, never raw course data. Count/token values and
usage are test inputs, not real provider evidence or proof of actual billed
cost. The original transport remains unchanged.

The shared #265 global policy row serializes before payment/account/op/lot
locks, revalidating exact #344 owner/quote/version/mode/route/context digest,
single lot/payment units/cap, active grant and matching #348 earned hold,
fresh known actual *synthetic* #270 observation and separately seeded cash
receipt, current fees/refund/invalidation/state and explicit payment policy
remainder. The new claim and existing original provider attempt hold commit
atomically. Identity, attempt ID and (operation, exact outgoing digest) are
single-use; no send after lost acknowledgement. Unknown attempt outcome
preserves original pessimistic hold and blocks more attempts. The original
#265 settlement computes exact rates and marks uncertain/conflicting usage;
the test path does not invent a zero cost on missing usage. Prior settled
cost or full held/uncertain cost counts toward the exact quote cap, existing
#348 payment/lot hold and shared global/account limits. For new admission
treat all provider cost as exposure conservatively, including old delivered
spend. No separate global counter that could double authorize expenditure.

#265 per physical send ceiling stays at 300,000,000 nanoUSD or lower current
provider policy limit. The immutable future run marker stores the distinct
whole-operation quote cap from #348 (e.g. a provisional two-credit 500m
nanoUSD cap). The old provider table remains constrained to physical ≤300m;
all actual calls accumulate against the full quote cap. No lowering the
requested output to covertly fit over-budget requests; refuse. Original
#265 paid backing predicate retained under a private legacy name; wrapper
fails closed for future grants so old accounting cannot dismiss their
exposure. Triggers block independent run or attempt inserts for future
grants without exact immutable binding/claim. Existing v2 one-unit provider
accounting path tested unchanged. These private roles/guards are only an
isolated rehearsal, not approved production deployment.

## Verification

Run the pinned dependency checkout script under isolated PGlite:

    node --import tsx scripts/rehearsals/future_tier_wire_contract.ts /path/to/exact-270 /path/to/exact-265

Eight scenarios: exact original count/send bytes and replay, two ≤300m
physical sends with 485,056,000 nanoUSD synthetic total within 500m whole
quote and denied third, mismatched body/model/rate/count/mode or physical
cap, late refund/invalidation, missing usage and lost commit acknowledgement,
old v2 vs future Basic bypass, concurrent pending attempt/expired lease/
first-text finalized continuation denial, shared global limit. Original
#348/#350 combined ledger was independently tested; this *new wire claim*
test is PGlite (one physical connection), not independent SQL concurrency.
Pinned CI runs exact dependencies and standalone strict TypeScript. The
successful claim is only claimed_synthetic_only, and the callback never
contains an actual provider transport.

## Positive live dispatch still blocked

- Real bank cash/reconciliation per-payment attribution (bulk receipts remain
  unsupported), verified settlement writer, revocation and evidence renewal
  lifecycle, role setup and durable crash recovery; actual provider rates,
  exact verified whole-wire tokenizer/count and real usage validation under
  separately authorized controlled calibration. No nominal purchase price
  constitutes cash or spend approval.
- Original #265 withDurableResponsesClient authorize receives token count and
  requested output but not the complete outgoing bytes; its one-credit
  meter/whole-reply limit and first-visible-text finalization may occur before
  tool continuations. This draft intentionally refuses all future sends once
  the operation is finalized/delivered. Do NOT mount or simply replace that
  store or call the original independent reserve. Integrate a real active-run
  lifecycle with terminal delivery or exact delivered backing and explicit
  mode-specific tool/output authorization; prove both actual controllers,
  all SDK sends, tools, retries, streaming, disconnect and tracing are
  intercepted. Existing #346 actual controller refusal is unchanged.
- Independently test this new global-policy + payment/lot + claim transaction
  across separate PostgreSQL sessions (count/claim races, settlement,
  cash/refund/invalidation and policy updates, uncertain ack, role/bypass
  tests). PGlite tests do not establish cross-connection safety. Review
  privilege separation and schema migration sequencing; legacy renamed
  predicate and cached prepared plans must not bypass replaced wrapper.
- A database commit and subsequent external send cannot be atomic: crash or
  refund in that interval is a conserved outstanding commitment, not proof
  of zero cost or a reason to replay. Final production guard needs durable
  claim reconciliation and strict no fallback/default SDK/tracing controls.
- Preserve agreed cumulative one-time prepaid product direction; the quoted
  weights/rates/prices here remain provisional. Actual counsel and commercial
  launch approval independent. No provider send, payment or activation.
