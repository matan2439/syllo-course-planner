# Cumulative one-time packages — review-only quote contract

This draft is **not mounted**. No sales, prices, catalog IDs, customer rights,
legal or database changes. No actual payment, provider request, customer data or
provider invoice was accessed by the tests. Numbers below are **illustrative
design inputs**, not approved action prices, actual costs, or a profit promise.

## Proposed one-time service (not a replenishing subscription)

| Package | Included actions, cumulative | Credits, one-time | Nominal USD |
| --- | --- | ---: | ---: |
| Basic | Course advisor | 10 | 6.99 |
| Semester | Basic plus personalized semester planning and alternatives | 15 | 9.99 |
| Degree | Semester plus supported multi-semester planning, scenario/pathway advice | 20 | 12.99 |

Provisional action quote table: course advisor 1 credit, semester plan 2,
degree plan 3, degree scenario 4. Each mode is explicitly selected with a known credit allowance **before** model work. One checkout buys the package; the server quotes and holds internally on that action, without a new payment or monetary confirmation popup for every step within the allowance. Show remaining allowance and a near-limit warning; no automatic charge, top-up, or silent budget increase. One credit is not a fixed number
of tokens or a promised chat/plan. Existing manual catalog, degree rules,
board editing, requirements, schedule and deterministic essentials stay free.
Do not infer or impose new restrictions on existing purchased v1/v2 rights.
Existing old one-credit replies are not repriced or migrated by this draft.

The quote is bounded to a versioned immutable future entitlement grant and an
eligible single purchased lot, not account-highest-ever tier. A higher-tier
lot with insufficient balance cannot confer its tier on a Basic top-up.
Future upgrade/top-up policy must be explicit: buy a new package with its own
balance/rights; no automatic forfeiture, expiry or conversion of previously paid
credits. Existing rights remain intact. A whole-lot requirement is an initial
safety constraint from #270, not a consumer-favorable final policy: a later
reviewed cross-payment design might allow eligible pooling. No fragmented
balance is confiscated.

## Server boundary and current blocking evidence

Live catalog v2 is a quantity-only Paddle-to-credit mapping; sandbox v1 is
different. Neither contains feature rights. Existing `openMeteredOperation`
uses precisely one credit and its `reserve_ai_credits` SQL accepts no quote
ID, feature mode, rights version, exact lot or payment identity. It can take
credits across lots and replay an existing operation ID merely checking its
owner. A verified available balance and paid package are not sufficient
entitlement evidence. Both paid routes currently invoke that one-credit code. The actual mocked handler boundary test shows conversation rejects new mode/quote fields under its strict schema and passes only endpoint/model for the old request; course-planner accepts unknown raw fields but its legacy meter also receives only endpoint/model, not a trusted mode or quote. Both tests refuse before the provider.

The detached contract in `api/billing/tier_quote_draft.ts` distinguishes
server-validated physical entrypoint from an explicit requested mode:
course-planner only course_advice; conversation only semester_plan,
degree_plan or degree_scenario. The existing conversation agent's capabilities
are wider than any single mode: **actual server tool/candidate/output scope
enforcement is still a release prerequisite.** A mode string or prompt is not
an authorization boundary. Future restricted runners must reject incompatible
tools and paths independently of the browser, including direct API calls and
older clients. Manual actions should never be reclassified as paid AI.

A quote is issued to the authenticated owner, a canonical parsed request and
board/context fingerprint, mode, endpoint, policy, exact lot/payment identity,
integer credit amount and provisional whole-operation ceiling. Five-minute
quote expiry is illustrative. Acceptance loads the immutable server-side quote
by ID; no amount, digest, tier, lot or cost from the user is trusted. Under an
atomic transaction lock actual grant, payment, ledger, quote and operation;
recheck actual current rights, owner, payment/lot links in both directions,
refund/reversal and earned/cash evidence, context, available balance and
expiry. Mark quote consumed and reserve exactly its chosen lot, credits,
policy version and new operation ID **in the same transaction**. Unique
quote use and operation identity prevent duplicate charge or dispatch. Failed
reservation rolls back quote use. Unknown commit outcome refuses provider
dispatch and requires reconciliation; no blind retry.

`tier_quote_ledger_boundary.test.ts` runs the actual existing billing migrations
only in isolated PGlite. It demonstrates the old reserve API taking a synthetic
two-credit quote across two different existing purchased lots, replaying the
operation for a different requested amount/route, and idempotently releasing
rather than charging an undelivered response. That is why this contract is not
wired to the existing SQL by simply changing CREDITS_PER_REPLY. Old rights
continue through their existing unchanged metering.

## Cost envelope, not tokens sold

Provisional maximum provider authorization: **USD 0.25 per credit** across
all requests/retries/tool follow-ups in an action, not per model request.
The prototype arithmetic reuses the prior #265 conservative short-context Sol
Standard envelope (native price and service tier must be independently
revalidated): $2.75/M input pessimistic; $11/M output; $0.22/M cached input
recognized only from valid terminal usage. Unknown cache is counted at full
input before each authorization. Confirm exact model, rate and cache write
rules, count endpoint cost and all wire bytes before any real authorization.
Sources used by prior guard: https://developers.openai.com/api/docs/models/gpt-6-sol
and https://developers.openai.com/api/docs/guides/token-counting .
At the provisional one-credit ceiling, pure input-only or output-only ratios
would be ~90,909 input tokens or ~22,727 output tokens at these envelope
rates, **not allowances**: mixed input/output, per-wire 272k input and 4096
output caps, tool schemas, history, counting and retries consume the same
cumulative budget. Every new physical send must pass the existing #265/#297
exact whole-body count and durable wire claim with the remaining authorization
and issued output bound. No quality downgrade or silent model substitution.
If the user declines a larger quote, do not silently increase credit cost.

The pure bound returns accounting information, not permission to send. The
existing #265 provider budget hardcodes one purchased credit and $0.30; #270
earned-backing rehearsal requires a whole purchased lot; #297 documented
cross-ledger wire authorization bypass. Integrate and re-review the durable
transaction together rather than copying an in-memory mechanism. An unknown
terminal observation retains its full held exposure; releasing undelivered
customer credits does not cancel provider costs, and no quote replay grants
another send. Global/per-account risk, actual cash backing, and payout evidence
remain independently required, even for a model that appears inexpensive.

Using the previously reviewed public Paddle **example** fee 5% + $0.50
(https://www.paddle.com/pricing), and only the illustrative provider ceiling:

| Package | Example remaining after fee | Max provider envelope | Illustrative remainder |
| --- | ---: | ---: | ---: |
| Basic | $6.1405 | $2.50 | $3.6405 |
| Semester | $8.9905 | $3.75 | $5.2405 |
| Degree | $11.8405 | $5.00 | $6.8405 |

Remainder is **not profit**: excludes tax/FX/discounts, actual negotiated fees,
refunds/chargebacks, failed calls/counting, infrastructure, support and working
capital. Actual adjusted earnings and remitted cash must back future exposure;
the assumed cap is not proof of billed provider cost or settlement. No positive
margin guarantee or zero owner subsidy can be deduced from these numbers.

## Illustrative semester journey (synthetic, not measured usage)

Two intake questions (1+1), an initial plan (2), two alternative comparisons
(2+2), two refinements (2+2) and two final questions (1+1) consume **14**
provisional units. Semester15 leaves one; two more refinements bring the
journey to 18 and would exceed15. Basic10 lacks the planning feature;
Degree20 leaves two after the longer semester journey, insufficient for
an additional degree scenario (4). These are intentionally illustrative,
not promises about number of plans or tokens, and no actual student
messages/provider calls were sampled for this test.

The example exposes a product tradeoff: the proposed 15/20 balances may
feel tight for a stressed student. Consider modelling a more generous
**candidate** Basic10 / Semester20 / Degree30 allowance at the same
illustrative prices: provider envelopes $2.50/$5.00/$7.50 respectively;
illustrative remainders after the example fee $3.6405/$3.9905/$4.3405,
before all other costs and risk. This is an option for owner review, not
a price/quantity change, approval, or guarantee of sufficiency/profit.
At the same nominal prices, contribution as a share of example **net receipts**
after only that example fee and provider ceiling is about 59% /44% /37%.
Illustrative gross price floors for a target share of net receipts (rounded
up to a cent; before every other cost) are:

| Candidate units | 55% contribution | 60% contribution |
| ---: | ---: | ---: |
| 10 | $6.38 | $7.11 |
| 20 | $12.23 | $13.69 |
| 30 | $18.08 | $20.27 |

Formula: example net = .95 × gross − $0.50; require net × (1 − target) ≥
$0.25 × units. These are floors under this limited example, not proposed
final retail prices. A more generous pass needs a lower validated cost
envelope or higher price to maintain the same contribution. One illustrative
balanced comparison (recommendation for discussion, not a final price or
approved rights):

| Candidate one-time package | Nominal USD | Provider ceiling | Example net after fee | Illustrative remainder |
| --- | ---: | ---: | ---: | ---: |
| Basic 10 | $6.99 | $2.50 | $6.1405 | $3.6405 (~59%) |
| Semester 20 | $12.99 | $5.00 | $11.8405 | $6.8405 (~58%) |
| Degree 30 | $18.99 | $7.50 | $17.5405 | $10.0405 (~57%) |

Nominal unit price declines with package size, and the example net
contribution stays near 55–60%. The larger one-time allowance reduces the
need to re-purchase during a planning journey. All prices/quantities,
rights and action charges still require explicit owner review, provider cost
and actual cash evidence. No public display, package or Paddle edit.
Use supplier pricing, actual earned/cash backing and customer expectations
to decide. Retain one-time prepaid rights, transparent remaining allowance,
warn when nearing exhaustion, allow an optional top-up/upgrade only if
the user chooses it. Never charge for undelivered output or silently
exceed credit or provider budget.

## Before enabling any tier

Approve actual action quote table and entitlement/upgrade/credit policy with
the owner; review merchant/legal language; implement transactional grant,
quote and exact lot allocation without altering old rights; bind the actual
both-route runtime and lowest SDK wire boundary (#265/#270/#297) to the same
immutable operation with tested no fallback/retry bypass, and prove provider
pricing and earned/cash-backed global risk policy. Apply no production
migration and make no live request or Paddle change from this draft.
The closed public packages endpoint stays closed; the current public pricing
page must not claim these proposed differentiated features before they are
actually enforced.
