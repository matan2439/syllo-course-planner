"""A build without the gitignored enrichment caches must not strip enrichment.

Syllabus summaries/assessment, course-detail links and grade signals are derived
from local caches (raw syllabus pages, course DB, grade snapshots), not from spec
+ committed facts. On a checkout without those caches the builder produces
empty/default values; ``preserve_enrichment`` keeps the previous committed
board's fetched values instead of overwriting them with blanks. A real built
value (a live fetch) always wins.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import degree  # noqa: E402


def _board(course):
    return {"semesters": [{"semester_id": "year_3_semester_a", "courses": [course]}],
            "metadata": {"program_repository_courses": []}}


PREVIOUS = _board({
    "course_id": "0512-3514",
    "syllabus_assessment_he": "בחינה סופית",
    "syllabus_summary_he": "תקציר",
    "syllabus_topics_he": ["נושא"],
    "syllabus_ai_analysis_status": "done",
    "syllabus_text_available": True,
    "exam_url": "https://example.test/exam",
    "tau_factor_status": "matched",
    "tau_factor_avg_grade": 80.0,
})


def test_empty_built_enrichment_keeps_previous_values():
    board = _board({
        "course_id": "0512-3514",
        "syllabus_assessment_he": None,
        "syllabus_topics_he": [],
        "syllabus_ai_analysis_status": "pending",
        "syllabus_text_available": False,
        "tau_factor_status": "not_started",
    })
    kept = degree.preserve_enrichment(board, PREVIOUS)
    course = board["semesters"][0]["courses"][0]
    assert course["syllabus_assessment_he"] == "בחינה סופית"
    assert course["syllabus_summary_he"] == "תקציר"
    assert course["syllabus_topics_he"] == ["נושא"]
    assert course["syllabus_ai_analysis_status"] == "done"
    assert course["syllabus_text_available"] is True
    assert course["exam_url"] == "https://example.test/exam"
    assert course["tau_factor_status"] == "matched"
    assert course["tau_factor_avg_grade"] == 80.0
    assert kept == 8


def test_real_built_value_wins_over_previous():
    board = _board({
        "course_id": "0512-3514",
        "syllabus_assessment_he": "מטלה בלבד",
        "syllabus_ai_analysis_status": "done",
    })
    degree.preserve_enrichment(board, PREVIOUS)
    course = board["semesters"][0]["courses"][0]
    assert course["syllabus_assessment_he"] == "מטלה בלבד"


def test_no_previous_board_is_a_no_op():
    board = _board({"course_id": "0512-3514", "syllabus_assessment_he": None})
    assert degree.preserve_enrichment(board, None) == 0
    assert board["semesters"][0]["courses"][0]["syllabus_assessment_he"] is None


def test_unknown_course_gets_nothing():
    board = _board({"course_id": "9999-9999", "syllabus_assessment_he": None})
    assert degree.preserve_enrichment(board, PREVIOUS) == 0
