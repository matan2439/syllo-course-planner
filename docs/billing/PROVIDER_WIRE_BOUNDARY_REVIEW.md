# Review-only: earned-backed provider wire boundary

Audit base: main 81faec84ada478290be2b714ffdbe2f7fd176a89.
Accounting evidence: #265 at 95395e0; #270; #284; #285 at 03da6b9.
No runtime module is changed or imported by this draft; no production policy,
sales, legal terms, provider key, payment, deployment or database change. The
simulation is not a replacement for the cross-ledger PostgreSQL rehearsal.

## Dispatch inventory

| Surface | Actual network boundary / classification | Required integration |
| --- | --- | --- |
| POST /api/ai/conversation (Vercel) | conversation.ts: openMeter -> runAgent -> agent/planner_agent.ts: createAgentRunner -> Runner.run(stream:true) -> OpenAIProvider client constructed with usageCompatFetch. SDK model turns (initial and after tools), stream transport and internal retries all share this client; maxTurns is not a spending guarantee. Streaming delivery and usage reconciliation happen later. | Authenticated server operation context through Runner; one durable exact attempt reservation at the lowest wire boundary, before every send. No retry or follow-up reuses an earlier grant. |
| POST /api/ai/course-planner (Vercel) | course-planner.ts: production handler -> openMeter -> streamCourseAdvisor -> createAgentRunner().run(stream:true,maxTurns:10). Same transport, including tools and retry. Advisor without board still calls model with no tools. Dev fast path uses mock stream only. | Same binding gate on this second entry point; no bypass for missing board, stream failures, dev/no-budget, or exempt funding. |
| Shared agent/SDK plumbing | planner_agent.ts createAgentRunner creates new OpenAI with fetch:usageCompatFetch(); default provider fallback if no explicit apiKey. openai_usage_compat.ts passes through the actual baseFetch before sanitizing JSON/SSE. Optional AI_AGENT_TRACING=true enables separate SDK tracing, not covered by model transport. | No implicit/default provider; SDK tracing forced off for this paid path, no separate global fetch. Put gate *inside* response compatibility wrapper, reject all unsupported method/host/path/destination; prohibit automatic redirects and alternate endpoints. Disable SDK auto-retries; otherwise each actual retry needs independently counted and persisted attempt. |
| POST /api/ai/generate-plan (local dev server, not in Vercel build list) | resolveModel constructs AI SDK provider but PlannerAgent search and LlmExplainer.explain() are deterministic; fallback greedy; no actual model request even with AI_USE_AGENTIC_PLANNER=true. planner-run.ts similarly deterministic worker (legacy 'llm' accepted, greedy), not built by Vercel. apply-plan/edit-board imports buildModel but no paid call. | Keep deterministic. Any future model invocation requires the same gate, not reuse generic resolveModel. |
| api/ai/llm_semantic_provider.ts | generateObject invokes real AI SDK driver by default, resolving OpenAI / Anthropic / Google through course-planner.ts resolveModel. maxRetries passed explicitly. Only real non-test caller scripts/enrich_syllabi.ts (CLI), not Vercel route. | No end-user or production credential path. Explicit separate operator funding/allowance needed before use; cannot inherit paid-student grants. |
| scripts/agent_ping.ts | Agents SDK run with live model, tracing disabled, explicit operator CLI. | Not a production route. Do not execute without separate user authorization and enforceable spend bound. |
| scripts/agent_cost_benchmark.ts + scripts/lib/bounded_openai_cost.ts | Dedicated CLI new OpenAI/OpenAIResponsesModel, bounded wrapper and Responses/input_tokens check. | Existing separate experimental hard-cap policy; no production account usage; no live execution authorized. |
| scripts/stage2_semantic_enrichment.py | anthropic.Anthropic().messages.create with retry path, operator CLI. | Separate paid operator workload, never customer fallback. |
| Remaining deployed API handlers and frontend | No provider constructor/SDK paid invocation located in board, billing, course-insights, planning-context, student-workspace, apply/edit, schedule-groups. Nonprovider external fetches (e.g. official exams/Bid-It, syllabus ingestion) are not model dispatch. | Keep provider imports/transports closed on those routes; repeat source inventory against integration candidate. |

Searches included provider constructor / SDK imports, direct domains, Python
clients, generation methods, Runner/Agent invocations and Vercel build/rewrite
manifest; inspected caller/driver bodies to separate deterministic paths from
actual wire sends. This is inventory of the pinned repository, not proof of
every possible future SDK/plugin implementation.

## Exact contract required at wire time

A credit reservation or provider run/attempt row alone is insufficient. The
#285 cross-ledger proof explicitly demonstrated a standalone #265 run can exist
without the earned binding. A plain {state:'recorded'} response from
rehearseBoundAttempt is accounting-only and must not be repurposed as a
dispatch token. The eventual wire authorizer must be one privileged, atomic
server operation that validates the same link/policy/current payment evidence
as #284, allocates the exact #265 attempt under that bound run, and durably
claims a *single* send for that attempt before returning. It must return exact
server-verified immutable user/account/operation/run/payment/lot, version,
whole-operation cap, provider/model/service tier, attempt id, wire method,
canonical destination, digest of the actual outgoing bytes, verified full
input tokens and enforced output bound. Store a durable unique claim, not an
in-memory replay cache; compare and reserve exact bytes before transport,
including system and tool-return content. Unknown body/request/host, counting,
rate, payment or DB evidence means no send. Count/token proof is an unresolved
integration dependency; the test's integer inputs are synthetic, never proof
about real tokenizer or provider price.

No raw transport is exposed outside the dedicated guarded client. No fallback
to global fetch, unguarded provider SDK, trace exporter or client on exception.
Unknown outcome remains exposed at conservative reservation, blocks further
attempts until safe reconciliation; failed delivery must not mean zero cost.
A new physical attempt requires its own fresh atomic check; never replay a
claim after a crash. Validations must be repeated after any wait on locks and
before claim. The inevitable interval between committed claim and network I/O
needs defined refund/uncertainty accounting; do not claim external send and
database commit are atomic. Earned USD evidence is not payout/cash guarantee.

## Rehearsal

Run `node --test scripts/rehearsals/provider-wire-contract.test.mjs`.
No real network transport is present; the only simulated "send" appends to an
array. The mock journal models one-use claim semantics in a single process; it
does not establish SQL proof, SDK interception, exact tokens or a runtime
security boundary. Existing #285 independently exercises SQL linkage. The
mock explicitly denies direct accounting-only records, wrong identities/lot,
missing/stale/uncertain/revoked evidence, unsupported wire shape, replay and
concurrent duplicate claims; both live entry labels, initial/follow-up/retry
and streaming flags traverse the same closure.

## Release blockers

1. Combine reviewed draft schema and runtime guard with latest main without
   disturbing legal/payment UI; restrict direct #265 functions so they cannot
   authorize send, and specify durable exact-body claim + uncertainty.
2. Prove deployed SDK transport interception for both routes, all tool loops,
   stream modes, no-board path, abort/provider failures/retries; enforce no
   default-provider/fallback/trace transport. Pin/verify SDK methods and routes.
3. Independently verify full input token counting and provider/model/service
   tier/output cap, per-attempt accounting/settlement and no owner-funded
   path (including exemptions/discounts/refunds and all other paid CLI work).
4. Legal approval and actual earned/payout/cash/risk policy remain independent
   launch gates. Do not enable Paddle sales or initiate paid inference from this
   draft.

