import json, subprocess, sys, shutil
from pathlib import Path
from app.degrees.spec import load_spec
from app.degrees.facts import load_program_facts
ROOT=Path(__file__).resolve().parents[1]
D=ROOT/'data/degrees/tau/materials_engineering/2027'
def test_scope_amounts_and_actual_two_window_fixture(tmp_path):
    spec=load_spec(D/'spec.json');r=spec.degree_amount_review
    facts=load_program_facts(2026,'7843',D/'draft_facts.json')
    ids={m.course_id for m in spec.mandatory_courses}
    assert r.reported_degree_semester_hours is None and r.reported_degree_semester_hours_range==(178,179)
    assert r.reported_mandatory_semester_hours==161 and r.reported_mandatory_weighted_credits==156.5
    assert sum(facts[c]['program']['weekly_hours'] for c in ids)==r.listed_mandatory_semester_hours==155
    assert sum(facts[c]['program']['credits'] for c in ids)==r.listed_mandatory_weighted_credits==151.5
    assert r.degree_weighted_credit_quota is None
    ev={e['id']:e for e in json.loads((D/'evidence.json').read_text())}
    assert all(source in ev for source in r.degree_source_ids+r.mandatory_source_ids)
    raw=ev[r.degree_source_ids[0]]["raw_text"]
    assert "179-178" in raw and "161" in raw and "156.5" in raw
    for source in r.mandatory_source_ids:
        row=ev[source]
        if row["kind"] == "course_listing":
            fact=facts[row["course_id"]]["program"]
            assert float(row["data"]["shaotuni"])==fact["weekly_hours"]
            assert float(row["data"]["mishkal"])==fact["credits"]
    assert {ev[source]['course_id'] for source in r.mandatory_source_ids if ev[source]['kind']=='course_listing'}==ids
    official=tmp_path/'official';official.mkdir()
    shutil.copyfile(D/'draft_facts.json',official/'tau_course_facts_2026.json')
    subprocess.run([sys.executable,'scripts/degree.py','build','--program','materials_engineering_2027','--offline','--out-dir',str(tmp_path)],cwd=ROOT,check=True,capture_output=True)
    fixture=json.loads((ROOT/'tests/fixtures/materials_local_preview.json').read_text())
    actual_ids=set()
    for window,name in [('early','materials_engineering_years_1_2_2027'),('late','materials_engineering_2027')]:
        actual=json.loads((tmp_path/'boards'/f'{name}.json').read_text())
        expected=fixture[window]
        for key,value in expected['metadata'].items():
            if key=='program_repository_courses':
                assert len(value)==len(actual['metadata'][key])
                assert all({k:a[k] for k in e}==e for a,e in zip(actual['metadata'][key],value))
            elif key=='board_data_version':
                # The catalog includes additional enrichment fields; verify its ID below.
                assert value and actual['metadata'][key]
            else: assert actual['metadata'][key]==value
        for a,e in zip(actual['semesters'],expected['semesters']):
            assert a['semester_id']==e['semester_id']
            assert len(a['courses'])==len(e['courses'])
            for ac,ec in zip(a['courses'],e['courses']):
                assert {k:ac[k] for k in ec}==ec
                if ac['is_mandatory']:actual_ids.add(ac['course_id'])
        assert actual['metadata']['program_requirements_validation']['valid'] is False
        assert not (ROOT/'data/boards'/f'{name}.json').exists()
    assert actual_ids==ids
