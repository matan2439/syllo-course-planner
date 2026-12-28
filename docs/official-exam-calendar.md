# Official exam dates next to the weekly timetable

This is a TAU-only data adapter, separate from bid-it's unofficial weekly
teaching group data, and from the student's manually entered personal exams.
The selected board semester maps to an academic start year and actual semester
via the existing term mapping. No dates are copied from another term.

For each requested course, the read-only endpoint resolves the official
`https://ims.tau.ac.il/tal/kr/search_l.aspx?course_num=<8 digits>&year=<year>`
page and only follows its matching `Bhina_L.aspx` course/group/semester
links. It verifies detail-page course ID, group and academic year plus the
exact exam table headings. No group is guessed. Duplicate identical sittings
are collapsed across published groups; alternative dates remain distinct.
The official page has start time, but no end time. Therefore official dates
are displayed separately and are **not** inserted into personal calendar
exports with fabricated durations. Unknown/missing dates are explicitly
labelled. The displayed warnings are comparisons between possible sittings,
not a statement of which exam the student will take.

Source link + time of check are shown, and cache on successful results is
15 minutes; failed/partial results are not cached. Request limits are 12
courses, max 6 group links per course, concurrency three and shared 14
second deadline. An incomplete scan cannot claim it has dates for all groups.
The public route only accepts a servable registered TAU program and exact
numeric course identifiers; fixed official origin and no redirect. No
student login or personal data is sent. Before broad production rollout,
inspect rate-limit/WAF and upstream load with existing schedule endpoint.

Read-only source smoke, 28 Dec 2026: 0542-4220 group 01, 2026/27 A
8 Feb 2027 09:00 and B 5 Mar 2027 09:00
([source](https://ims.tau.ac.il/tal/kr/Bhina_L.aspx?kurs=05424220&kv=01&sem=20261)).
0542-4123 group 01, semester 2, A 21 July 2027 09:00 and B 16 Aug 2027 09:00
([source](https://ims.tau.ac.il/tal/kr/Bhina_L.aspx?kurs=05424123&kv=01&sem=20262)).
Both were fetched by the new adapter, not hardcoded into application data.
Dates may change; the official university system is authoritative.

Warm-instance guard: identical in-flight batches share one request, up to
four distinct batches may run at once; another receives 429/Retry-After.
Complete results are cached in a bounded 128-entry map until the original
15-minute freshness deadline (CDN gets only the remaining lifetime).
These are local protections, not a guarantee of global rate limits across
Vercel instances.

Deployment: the existing schedule-groups function routes
`/api/ai/schedule-groups?mode=official-exams&program=...&year=...&semester=...&courses=...`
to the official date adapter. Bid-it group/search modes are unchanged.
This avoids adding another Serverless Function: the Vercel Hobby project
already reaches its 12-function deployment limit. No plan upgrade needed.
