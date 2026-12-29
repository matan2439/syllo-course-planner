# Complete adjustment history collection — offline draft

Paddle's [pagination](https://developer.paddle.com/api-reference/about/pagination/)
and [list adjustments](https://developer.paddle.com/api-reference/adjustments/list-adjustments/)
reference specify a GET cursor link under `meta.pagination.next`, boolean
`has_more`, max page size 50 and an optional estimated total. The next link
can exist even on a terminal page; short pages can precede another page.
`estimated_total=-1` means unavailable and 100001 means over 100,000 rather
than a precise count. No total is used as proof of termination.

The dedicated `collectAdjustmentHistory` requires an explicitly injected
fetch transport and a server configuration matching the canonical production
or sandbox HTTPS origin. It requests a single transaction, all actions/statuses
and ascending ID order. It validates the entire next link before following:
same environment, exact endpoint, unchanged filter/order/page size, exactly
one cursor equal to the last returned adjustment. Duplicate/out-of-order IDs,
foreign transaction rows, malformed metadata, cursor cycles, transport errors,
redirects, count contradictions, bounded-page exhaustion or timeout return
incomplete with **no partial rows**. The default ceiling is 20 pages/1,000
adjustments and 30 seconds total; each fetch has a 15-second timeout. A count,
when available and within bounds, is only an additional contradiction check.
The last page's next link is not followed.

The unmounted `evaluateRevenueFromAdjustmentHistory` wrapper accepts only a
genuine in-process complete result that matches the payment's transaction and
environment. Synthetic/copied/serialized proof is rejected. The immutable
projection keeps only adjustment fields needed by the evaluator and source
timestamps; no customer ID, reason or unrelated payload. Unknown financial
field values are not converted to zero. This slice touches no live routes,
webhook/reconciliation code, database or payment settings.

This is proof of traversal of the observed API pages, **not an atomic financial
snapshot**, not proof a transaction is profitable, and not permission to spend.
Adjustments can arrive/change mid-scan; before activation add durable audited
source provenance, freshness and stable transaction/adjustment reconciliation,
payout movement checks and enforceable atomic paid backing for provider spend.
Do not wire the existing one-page reconciliation call into the revenue
evaluator or use `adjustmentsComplete:true` based on local records. All tests
use injected synthetic transports and no Paddle network request.
