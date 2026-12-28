"""degree.py CLI contract: check modes, spec-generated builder inputs."""
import sys

import pytest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import degree  # noqa: E402
from app.degrees.registry import get_program  # noqa: E402
from app.degrees.spec import load_spec, spec_path  # noqa: E402

ME = get_program("mechanical_engineering_2027")


def test_check_refuses_without_live_or_offline(capsys):
    assert degree.main(["check", "--program", ME.id]) != 0
    assert "--live" in capsys.readouterr().err


def test_check_offline_skips_freshness_and_never_passes(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(degree, "collect", lambda entry, live, offline: [])
    monkeypatch.setattr(degree, "REPORT_DIR", tmp_path)
    assert degree.main(["check", "--program", ME.id, "--offline"]) == 1
    report = (tmp_path / f"degree_check_{ME.id}.md").read_text(encoding="utf-8")
    assert "## freshness: SKIPPED" in report
    assert "## freshness: PASS" not in report and "## freshness: FAIL" not in report
    assert report.rstrip().endswith("Result: FAIL")
    assert "## courses_known" in report and "## plannable" in report


def test_live_and_offline_are_exclusive():
    try:
        degree.main(["build", "--program", ME.id, "--live", "--offline"])
    except SystemExit as exc:
        assert exc.code != 0
    else:
        raise AssertionError("argparse should reject --live with --offline")


def test_mandatory_input_is_generated_from_the_spec():
    spec = load_spec(spec_path(ME))
    facts = {"0542-3620": {"ims": {"name_he": "מעבר חום"}, "program": {"weekly_hours": 4}}}
    rows = {r["course_id"]: r for r in degree.mandatory_courses_file(spec, 3, facts)["courses"]}
    late = [m for m in spec.mandatory_courses if m.year >= 3]
    assert list(rows) == [m.course_id for m in late]  # spec order, Years 3-4 only
    assert rows["0542-3620"]["allowed_semesters"] == ["year_3_semester_a", "year_3_semester_b"]
    assert rows["0542-3620"]["name_he"] == "מעבר חום" and rows["0542-3620"]["weekly_hours"] == 4
    assert rows["0512-1204"]["allowed_semesters"] == ["year_3_semester_a"]
    # 0542-2500 is a recorded source conflict; the spec keeps it in Y3/A, so the main board places it.
    assert rows["0542-2500"]["allowed_semesters"] == ["year_3_semester_a"]


def test_evidence_names_fill_only_names_the_facts_lack(monkeypatch, tmp_path):
    """A degree whose IMS pages were not fetched (CS: 25/162 facts named) still
    builds named boards from committed data: evidence course listings fill a
    missing name, never override an IMS name, and cancelled listings are
    excluded."""
    import json as _json

    evidence = tmp_path / "evidence.json"
    evidence.write_text(_json.dumps([
        {"kind": "course_listing", "course_id": "0368-3133",
         "raw_text": "קומפילציה", "cancelled": False},
        {"kind": "course_listing", "course_id": "0366-1101",
         "raw_text": "שם מהתוכנית", "cancelled": False},
        {"kind": "course_listing", "course_id": "0368-3236",
         "raw_text": "רישום מבוטל", "cancelled": True},
        {"kind": "rule_text", "course_id": "0368-9999",
         "raw_text": "לא שם קורס", "cancelled": False},
    ], ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(degree, "evidence_path", lambda entry: evidence)
    names = degree.evidence_course_names(ME)
    assert names == {"0368-3133": "קומפילציה", "0366-1101": "שם מהתוכנית"}

    facts = {"0366-1101": {"ims": {"name_he": "שם IMS"}, "program": {}}}
    assert degree._course_name(facts["0366-1101"], "0366-1101", names) == "שם IMS"
    assert degree._course_name({}, "0368-3133", names) == "קומפילציה"
    assert degree._course_name({}, "0368-3236", names) is None
    monkeypatch.setattr(degree, "evidence_path", lambda entry: tmp_path / "absent.json")
    assert degree.evidence_course_names(ME) == {}


# ---------------------------------------------------------------- single board write path


def test_refresh_apply_refreshes_facts_then_builds_into_data(monkeypatch):
    calls = []
    rcd = degree._refresh_module()
    monkeypatch.setattr(rcd, "refresh", lambda entry, year, offline, live, **kw:
                        calls.append(("refresh", offline, live, kw)) or {"facts": 0})
    monkeypatch.setattr(degree, "build", lambda entry, out_dir, offline, live, refresh:
                        calls.append(("build", out_dir, offline, live, refresh)) or {})
    assert degree.main(["refresh", "--program", ME.id, "--offline", "--apply"]) == 0
    assert calls == [("refresh", True, False, {"update_catalog": True}),
                     ("build", degree.DATA, True, False, False)]


def test_refresh_without_apply_never_builds(monkeypatch):
    rcd = degree._refresh_module()
    monkeypatch.setattr(rcd, "refresh", lambda *a, **kw: {"facts": 0})
    monkeypatch.setattr(degree, "build", lambda *a, **kw: (_ for _ in ()).throw(AssertionError("built")))
    assert degree.main(["refresh", "--program", ME.id, "--offline"]) == 0


def test_refresh_course_data_apply_delegates_to_degree(monkeypatch):
    rcd = degree._refresh_module()
    seen = {}
    monkeypatch.setattr(degree, "main", lambda argv: seen.setdefault("argv", argv) and 0)
    monkeypatch.setattr(rcd, "refresh", lambda *a, **kw: (_ for _ in ()).throw(AssertionError("own write path")))
    monkeypatch.setattr(sys, "argv", ["refresh_course_data.py", "--apply", "--syllabi", "--offline"])
    rcd.main()
    assert seen["argv"] == ["refresh", "--program", ME.id, "--apply", "--offline"]


# ---------------------------------------------------------------- build --live --out-dir


class _Stop(Exception):
    pass


def test_live_build_into_out_dir_writes_facts_there(monkeypatch, tmp_path):
    rcd = degree._refresh_module()
    seen = {}

    def fake_refresh(entry, year, offline, live, facts_file=None, **kw):
        seen["facts_file"] = facts_file
        raise _Stop

    monkeypatch.setattr(rcd, "refresh", fake_refresh)
    with pytest.raises(_Stop):
        degree.build(ME, tmp_path, live=True)
    assert seen["facts_file"] == tmp_path / "official" / f"tau_course_facts_{ME.source_year}.json"
    assert degree.build_facts_path(ME, degree.DATA) == rcd.facts_path(ME.source_year)


@pytest.mark.parametrize("command", ["evidence", "build", "check", "refresh"])
def test_prefixed_program_ids_are_refused_until_paths_have_a_slug(command, capsys):
    assert degree.main([command, "--program", "tau:mechanical_engineering_2027", "--offline"]) == 2
    assert "namespaced pipelines are offline-only" in capsys.readouterr().err
