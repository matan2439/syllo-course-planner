# Future-tier earned AND settled-cash coverage rehearsal

Stacked on #346 b5741d54b161b1ce26d30660208bc6e251764b00. No mounted
runtime imports, registered schema changes, payment/provider calls, package
changes, legal approval, or production launch. The positive result is literally
recorded_accounting_only. Existing #346 actual HTTP controllers continue to
refuse future-tier dispatch. No provider-side claim exists.

## Existing contracts used, not replicated

The offline runner reads exact #270 ed06ae8d1450844bf96dc3846d8d53a94d2ceff0
SQL migrations 001/002, loads its original DurableRevenueEvidenceStore,
collectAdjustmentHistory, readCurrentRevenue and rehearseEarnedBacking,
and verifies each dependency blob hash. The new SQL extends the actual
revenue_evidence_private schema; it does not create a competing payout/exposure
counter. Use #344's original reserve_bound_quote in the same transaction as
the exact payment-scoped #270 exposure ledger counter and immutable hold.
If anything refuses after reservation, throw and roll back the reservation,
allocation, binding and any exposure mutation. Commit acknowledgement loss
returns uncertainty, never retry for permission. Real production persistence
and recovery still require a durable reconciliation path.

#270 old function requires one credit and one allocation unit. #284 adapter
also requires one unit and a fixed policy ceiling. Do not run it for new
grants, including a future Basic mode with one unit. The new private guard
prevents that original function from writing a payout-only hold for a future
lot. Existing legacy v2 operation and exact #270 accounting-only path are
unchanged and tested; this does not allow legacy provider dispatch.

## Cash evidence: deliberately missing in the live system

Paddle's current earned amount is not bank cash. Require a separate immutable
settled-USD evidence projection from a trusted reconciliation writer. The
prototype only admits a **whole, exclusively attributable** settled cash
receipt, one payment per transfer, with unique digests of actual bank transfer,
Paddle payout and source evidence, exact current #270 local/source fingerprints,
net settled amount, settled/reconciled timestamps and no invalidation. No actual
writer or ingestion is implemented. Test fixtures only insert synthetic rows.
They model the storage contract; they do not verify a real bank payout.
Partial/shared bulk remittances, untraceable attribution and unsupported
currencies fail closed. To support bulk disbursements, design verified
allocation records under the actual transfer total lock and enforce globally
unique payment/portion identity, never assume a nominal sale-price allocation.

Immutable cash and invalidation records take the same payment lock as #270
observation writer and #344 quote reservation. Require current exact earned
observation plus fresh reconciled cash, conservatively cap at the lesser of
settled net cash and adjusted earned proceeds minus explicit policy remainder,
and the existing total/whole-operation caps. The whole operation cap is from
the exact quote/operation binding, not user-provided rate or gross purchase
price. Existing #270 historical released/delivered and unexplained consumption
checks retained. No pooling, no double hold, no exposure release on delivery
failure (conservative until provider evidence proves no spend). Credits may be
released per #344, not the held possible expense. Freshness and invalidation
are checked again at exposure insert; late refund/invalidation preserves holds
and blocks new ones. The adapter has no route, real cash verifier, or provider
grant. Private roles and proof writer are not provisioned.

## Reproduce

Run in a disposable checkout with the exact #270 dependency checkout available:

    node --import tsx scripts/rehearsals/future_tier_earned_contract.ts /path/to/pinned-270

Eight scenarios exercise actual existing billing SQL, #344, genuine #270
synthetic ingestion, original one-unit adapter and #270 ledger: earned but no
cash rollback, multi-unit binding and replay, insufficient coverage and release,
duplicate transfer/wrong lot/invalidation, stale cash/refund, legacy v2 vs
future Basic direct bypass, competing transactions, and forced rollback/lost commit acknowledgment. PGlite is one connection;
the independent-PG #344 result does not prove this combined ledger. New opt-in
PR-only CI pins the dependency commit and runs this offline script.

## Remaining blockers before any commercial use

1. Actual trustworthy bank settlement/reconciliation and verified per-payment
   remittance allocation, with fees, chargebacks and reversals, freshness and
   durable proof retention rules. Actual current provider/risk/financial policy
   and one-time rights/allowances not approved by this draft.
2. Private roles and precise privilege gates, safe verified grant issuance,
   independent PostgreSQL race/rollback/refund/invalidation/late receipt and
   uncertainty crash/recovery tests. Add real independent-session cross-ledger
   testing before mounting. Current synthetic receipt table only supports one
   immutable receipt; safe evidence revisions/invalidation/renewed attribution
   require reviewed lifecycle, no arbitrary edits.
3. Atomic provider run/attempt + exact outgoing bytes claim under original
   #265/#284/#297 safety controls: bind this one payment/lot/quote/cap to
   actual provider rate, complete input count, output cap, all attempts and
   all wire sends. Prevent direct independent provider authorization and
   legacy bypass paths, verify each attempt's current earnings, cash/risk
   coverage and exact one-use dispatch claim, hold uncertainty. Existing #346
   meter still refuses. This review is accounting proof, not dispatch authority.
4. Legal approvals, commercial/exposure policy, verified checkout and
   controlled separately authorized provider calibration remain independent
   release gates. No sales or paid AI calls from this draft.
