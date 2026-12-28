import json
from pathlib import Path
from app.degrees.registry import get_program, load_registry
from app.degrees.spec import load_spec, spec_to_program
from app.analysis.program_requirements import validate_program_plan
from app.degrees.facts import program_view

ROOT=Path(__file__).resolve().parents[1]
ID='electrical_engineering_entrepreneurship_2027'
D=ROOT/'data/degrees/tau/electrical_engineering_entrepreneurship/2027'
def load(f):return json.loads((D/f).read_text())

def test_8128_is_hidden_variant_same_award_and_distinct_scope():
    entry=get_program(ID); parent=get_program('electrical_engineering_2027')
    assert entry.status=='draft' and entry.public_planner is False and not entry.is_family_default
    assert entry.family_id==parent.family_id and parent.status=='live' and parent.is_family_default
    assert entry.source_ids['tcid']=='8128' and parent.source_ids['tcid']=='7622'
    assert not entry.capabilities
    assert not (ROOT/'data/boards'/f'{ID}.json').exists()
    spec=load_spec(D/'spec.json'); p=load_spec(ROOT/'data/degrees/tau/electrical_engineering/2027/spec.json')
    base={m.course_id:(m.year,m.semester) for m in p.mandatory_courses}
    variant={m.course_id:(m.year,m.semester) for m in spec.mandatory_courses}
    assert len(variant)==34 and all(variant[c]==v for c,v in base.items())
    assert {c:variant[c] for c in variant.keys()-base.keys()}=={'0509-5211':(2,'A'),'0509-5212':(2,'B'),'1884-0101':(3,'A'),'1884-0102':(3,'B'),'0509-5010':(4,'A')}
    assert spec.group_minimums=={'track':11,'lab':2} and p.group_minimums['track']==12
    assert spec.general_requirement['min_courses']==1 and spec.general_requirement['credits_required']==2
    assert not spec.general_requirement['course_ids']
    assert p.general_requirement['min_courses']==3
    assert len([e for e in load_registry() if e.family_id==parent.family_id and e.is_family_default])==1

def test_8128_current_visible_membership_facts_and_amounts_fail_closed():
    s=load_spec(D/'spec.json'); inv=load('source-inventory.json')['scope']
    facts=program_view(load('draft_facts.json'),'8128')
    evidence=load('evidence.json')
    ids={m.course_id for m in s.mandatory_courses}|{c for cat in s.categories for c in cat.course_ids}
    visible={i['course_id'] for i in evidence if i['kind']=='course_listing' and not i['cancelled'] and str(i['data']['hidekurs'])!='1'}
    assert ids==visible==set(inv['counts_and_observed_sources']['visible_non_cancelled_course_ids'])==set(facts)
    assert len(ids)==136 and '0509-5010' in ids and '0512-3582' in ids
    assert sum(f['offering']['status']=='offered' for f in facts.values())==130
    assert sum(f['offering']['status']=='unknown' for f in facts.values())==6
    mandatory={m.course_id for m in s.mandatory_courses}
    assert sum(facts[c]['program']['weekly_hours'] for c in mandatory)==133
    assert sum(facts[c]['program']['credits'] for c in mandatory)==129
    r=s.degree_amount_review
    assert r.reported_degree_semester_hours==185 and r.degree_weighted_credit_quota is None
    assert r.status=='needs_review' and s.known_gaps
    assert not validate_program_plan({'semesters':[]},spec_to_program(s),[])['valid']

def test_review_mapping_preserves_unresolved_rules_and_exact_overlaps():
    from app.degrees.evidence import EvidenceItem
    from app.degrees.checks.coverage import coverage_gaps
    spec=load_spec(D/'spec.json')
    audit=load('source-coverage-review.json')
    evidence={i['id']:i for i in load('evidence.json')}
    gaps,stale=coverage_gaps([EvidenceItem.model_validate(i) for i in evidence.values()],spec)
    assert not stale
    assert {i.id for i,why in gaps}=={row['source_id'] for row in audit['unmapped']}
    assert len(spec.coverage)==288 and len(gaps)==185
    assert all(why=='unaccounted' for _,why in gaps)
    membership={}
    for cat in spec.categories:
        for cid in cat.course_ids:
            membership.setdefault(cid,[]).append(cat.category_id)
    assert {r['course_id']:r['categories'] for r in audit['overlapping_memberships']}=={c:v for c,v in membership.items() if len(v)>1}
    assert len(audit['overlapping_memberships'])==27
    assert all(r['allocation'] is None for r in audit['overlapping_memberships'])
    for row in audit['core_claims']:
        i=evidence[row['source_id']]
        assert i['raw_text']==row['raw_text'] and i['course_id']==row['course_id']
        assert row['allocation'] is None
        assert row['visible_named_categories']==[c for c in row['named_categories'] if c in membership.get(row['course_id'],[])]
    assert len(audit['core_claims'])==46
    assert len({r['course_id'] for r in audit['core_claims']})==29
    assert {r['course_id'] for r in audit['core_claims'] if not r['visible_named_categories']}=={'0555-4551'}
    assert all(r['named_categories']==['track_44'] for r in audit['core_claims'] if r['course_id']=='0512-4264')
    assert all(r['named_categories']==['track_23','track_26'] for r in audit['core_claims'] if r['course_id']=='0512-4601')
    facts=program_view(load('draft_facts.json'),'8128')
    assert len(audit['positive_timetable'])==130
    for r in audit['positive_timetable']:
        assert evidence[r['source_id']]['data']['offered_semesters']==r['terms']==facts[r['course_id']]['timetable']
        assert r['source_id'] not in spec.coverage
    assert spec.double_counting=='forbidden' and not spec.allowed_double_counted
    assert spec.degree_amount_review.status=='needs_review'

def test_variant_actual_emitter_membership_snapshot_from_isolated_build(tmp_path):
    import subprocess, sys, shutil
    official=tmp_path/'official'; official.mkdir()
    shutil.copyfile(D/'draft_facts.json',official/'tau_course_facts_2026.json')
    subprocess.run([sys.executable,'scripts/degree.py','build','--program',ID,'--offline','--out-dir',str(tmp_path)],cwd=ROOT,check=True,capture_output=True)
    board=json.loads((tmp_path/'boards'/f'{ID}.json').read_text())
    fixture=json.loads((ROOT/'tests/fixtures/ee_entrepreneurship_membership_review.json').read_text())
    m=board['metadata']; f=fixture['metadata']
    for key in ('program_requirements_categories','program_requirements_validation','degree_rules'):
        assert m[key]==f[key]
    assert len(m['program_repository_courses'])==len({r['course_id'] for r in m['program_repository_courses']})==102
    assert all({k:row[k] for k in expected}==expected for row,expected in zip(m['program_repository_courses'],f['program_repository_courses']))
    assert len([c for c in m['program_requirements_categories']['categories'] if c.get('membership_view_only')])==25
    assert all(not c['satisfied'] and c['needs_review'] for c in m['program_requirements_validation']['category_results'] if c.get('membership_view_only'))
    assert m['program_requirements_validation']['valid'] is False
    assert not (ROOT/'data/boards'/f'{ID}.json').exists()


def test_four_core_review_literal_source_links_not_enclosing_rows():
    from collections import defaultdict
    spec=load_spec(D/'spec.json')
    audit=load('source-coverage-review.json')
    facts=program_view(load('draft_facts.json'),'8128')
    rule=next(r for r in spec.course_rules if r.rule_id=='four-distinct-core-tracks-review')
    expected=defaultdict(set)
    for row in audit['core_claims']:
        for track in row['visible_named_categories']:
            expected[track].add(row['course_id'])
        assert row['source_id'] in rule.source_ids
    assert {k:set(v) for k,v in rule.params['category_members'].items()}==dict(expected)
    assert len(rule.course_ids)==28 and '0555-4551' not in rule.course_ids
    assert rule.params['review_excluded_course_ids']==[c for c in sorted(rule.course_ids) if facts[c]['offering']['status']!='offered']==['0512-4262']
    assert '0512-4264' in expected['track_44'] and '0512-4264' not in expected['track_18']
    assert '0512-4601' in expected['track_23'] and '0512-4601' in expected['track_26']
    assert (rule.params['min_courses'],rule.params['min_distinct_categories'])==(4,4)
    assert rule.enforced_by=='none' and rule.params['review_only_reason']
