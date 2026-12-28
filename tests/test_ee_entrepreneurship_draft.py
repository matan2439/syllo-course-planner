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
