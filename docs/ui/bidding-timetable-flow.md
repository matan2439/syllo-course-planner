# Bidding planning and weekly timetable

This UI prepares an unofficial draft only. The university's [bidding guide](https://www.tau.ac.il/bidding) describes distribution of a personal points budget, priority, transfers, fallback options and predefined packets, and asks students to check the instructions and registration time for their program. No faculty-specific budget, packet ID or minimum has been inferred from that guide.

1. Choose a board semester and meeting groups in the existing weekly timetable (including existing auto-singleton groups). The bidding panel shows a read-only, local preview of those selected groups. It does not re-fetch group data, automatically register, or alter timetable selections.
2. Explicitly append only missing course/group choices from the matching academic year. The existing draft, bid points, results, priority and transfer edges are preserved. Unknown/stale years remain visible for review but are excluded. For empty drafts the import can explicitly adopt the displayed term, requiring renewed rule confirmation; nonempty drafts never mix terms through import.
3. If the program uses published packets, students may prepare a draft packet from matching, non-clashing groups. This is not evidence of an official packet: the identifier remains blank and validation blocks export until the student enters it and verifies the membership. All official registration remains manual.
4. Budget, priority, point assignment, heuristic allocation and export are the primary steps. Editing details, historical summaries, simulation, and consented sharing are disclosures. Saved results and round tools remain accessible.

The timetable is backed by bid-it (unofficial), not a verified university registrar. Import checks returned source-year against the selected term; it cannot certify availability, registration or current official group IDs. No new billing or data schema change.
