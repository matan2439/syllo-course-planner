import json
from pathlib import Path

from app.analysis.semester_board import _build_shaar_ruach_repository_courses


def test_program_rule_sets_every_shaar_ruach_course_to_two_weekly_hours(tmp_path):
    source = tmp_path / 'courses.json'
    source.write_text(json.dumps({'courses': [
        {'course_id': '0609-1005', 'credits': 2, 'offered_semesters': ['A']},
    ]}), encoding='utf-8')
    course = _build_shaar_ruach_repository_courses('shaar_ruach', 'שער רוח', source)[0]
    assert course['credits'] == 2
    assert course['weekly_hours'] == 2


def test_syllabus_verified_hours_are_preserved(tmp_path):
    source = tmp_path / 'courses.json'
    source.write_text(json.dumps({'courses': [
        {'course_id': '0609-1005', 'credits': 2, 'weekly_hours': 2,
         'weekly_hours_verified_from_syllabus': True,
         'syllabus_url': 'https://example.org/syllabus', 'offered_semesters': ['A']},
    ]}), encoding='utf-8')
    course = _build_shaar_ruach_repository_courses('shaar_ruach', 'שער רוח', source)[0]
    assert course['weekly_hours'] == 2


def test_bidit_verified_hours_are_preserved_without_a_syllabus_link(tmp_path):
    source = tmp_path / 'courses.json'
    source.write_text(json.dumps({'courses': [
        {'course_id': '0609-1002', 'credits': 2, 'weekly_hours': 2,
         'weekly_hours_verified_from_bidit': True,
         'offered_semesters': ['A']},
    ]}), encoding='utf-8')
    course = _build_shaar_ruach_repository_courses('shaar_ruach', 'שער רוח', source)[0]
    assert course['weekly_hours'] == 2


def test_shaar_ruach_catalog_is_shipped_to_the_planner_repository_with_two_hours():
    root = Path(__file__).resolve().parents[1]
    source_courses = json.loads(
        (root / 'data' / 'general_courses_shaar_ruach.json').read_text(encoding='utf-8')
    )['courses']
    board_courses = json.loads(
        (root / 'data' / 'boards' / 'mechanical_engineering_2027.json').read_text(encoding='utf-8')
    )['metadata']['program_repository_courses']

    shaar_ruach = [course for course in board_courses if course['category_id'] == 'shaar_ruach']
    assert len(shaar_ruach) == len(source_courses) == 88
    assert {course['program_category_name_he'] for course in shaar_ruach} == {'קורסי שער רוח'}
    assert all(course['weekly_hours'] == 2 for course in source_courses)
    assert all(course['weekly_hours'] == 2 for course in shaar_ruach)


# --- Per-program general-requirement pool -------------------------------------
# A program must never inherit another faculty's catalog: CS שאר רוח (exact
# sciences) is not the engineering שער רוח pool ME/EE use; since 2026-12-28
# CS loads its own verified catalog_file (52 courses) instead.

from app.analysis.program_requirements import get_program_categories_for_frontend
from app.analysis.semester_board import _build_program_repository_courses
from app.degrees.spec import load_spec, spec_to_program

_ROOT = Path(__file__).resolve().parents[1]


def _spec_program(base):
    spec = load_spec(_ROOT / 'data' / 'degrees' / 'tau' / base / '2027' / 'spec.json')
    return spec, spec_to_program(spec)


def _general_pool(program):
    return [c for c in _build_program_repository_courses(program)
            if c['category_id'] == 'shaar_ruach']


def test_cs_gets_its_own_verified_shaar_ruach_catalog():
    spec, program = _spec_program('computer_science')
    assert spec.general_requirement['needs_review'] is False
    assert spec.general_requirement['credits_required'] == 6
    assert spec.general_requirement['catalog_file'] == \
        'data/degrees/tau/computer_science/2027/shaar_ruach_catalog.json'
    # Exactly the program's own 52 verified courses (50 rama-17 + the two
    # entrepreneurship courses), never the 88-course engineering catalog:
    # 28 of these ids do not exist in that file at all.
    pool = _general_pool(program)
    assert {c['course_id'] for c in pool} == set(spec.general_requirement['course_ids'])
    assert len(pool) == 52
    assert all(c['name_he'] and c['credits'] == 2 and c['weekly_hours'] == 2
               and c['offered_semesters'] for c in pool)
    assert {c['program_category_name_he'] for c in pool} == {'קורסי שאר רוח'}
    cats = {c['category_id']: c
            for c in get_program_categories_for_frontend(program)['categories']}
    general = cats['shaar_ruach']
    assert general['name_he'] == 'קורסי שאר רוח'
    assert general['min_courses'] == 3
    assert general['needs_review'] is False


def test_me_and_ee_general_pool_unchanged():
    catalog_ids = {c['course_id'] for c in json.loads(
        (_ROOT / 'data' / 'general_courses_shaar_ruach.json').read_text(encoding='utf-8')
    )['courses']}
    assert len(catalog_ids) == 88
    for base in ('mechanical_engineering', 'electrical_engineering'):
        spec, program = _spec_program(base)
        assert spec.general_requirement['needs_review'] is False
        pool = _general_pool(program)
        assert {c['course_id'] for c in pool} == catalog_ids
        assert {c['program_category_name_he'] for c in pool} == {'קורסי שער רוח'}
        assert all(c['weekly_hours'] == 2 and c['credits'] == 2 for c in pool)


def _program_with_general(general):
    return {'requirements': {'general_requirements': general}}


def test_verified_subset_filters_catalog_to_own_courses_only():
    program = _program_with_general({
        'category_id': 'shaar_ruach', 'name_he': 'קורסי שאר רוח',
        'min_courses': 3, 'needs_review': False,
        'course_ids': ['0609-1005', '0609-1013-01', '1884-0101'],
    })
    pool = _general_pool(program)
    # Only own listed courses that exist in the catalog file; 1884-0101 has
    # no catalog record and is never invented.
    assert {c['course_id'] for c in pool} == {'0609-1005', '0609-1013'}
    assert {c['program_category_name_he'] for c in pool} == {'קורסי שאר רוח'}


def test_unverified_or_absent_list_gets_empty_pool_not_inherited_catalog():
    for general in (
        {'category_id': 'shaar_ruach', 'name_he': 'קורסי שאר רוח', 'min_courses': 3,
         'needs_review': True, 'course_ids': ['0609-1005']},
        {'category_id': 'shaar_ruach', 'name_he': 'קורסי שאר רוח', 'min_courses': 3},
        {'category_id': 'shaar_ruach', 'name_he': 'קורסי שאר רוח', 'min_courses': 3,
         'needs_review': False, 'course_ids': []},
    ):
        assert _general_pool(_program_with_general(general)) == []


def test_catalog_file_is_generic_per_program_data(tmp_path):
    """Any program may declare its own verified general catalog as data;
    the builder loads that file (still filtered to course_ids) instead of
    the engineering default. A missing file ships an empty pool, never
    another faculty's catalog."""
    catalog = tmp_path / 'own_catalog.json'
    catalog.write_text(json.dumps({'_source': 'official', 'courses': [
        {'course_id': '9999-0001', 'name_he': 'קורס כללי', 'credits': 2,
         'offered_semesters': ['B']},
        {'course_id': '9999-0002', 'name_he': 'לא ברשימה', 'credits': 2,
         'offered_semesters': ['A']},
    ]}), encoding='utf-8')
    program = _program_with_general({
        'category_id': 'shaar_ruach', 'name_he': 'קורסי שאר רוח',
        'min_courses': 1, 'needs_review': False,
        'course_ids': ['9999-0001'], 'catalog_file': str(catalog),
    })
    pool = _general_pool(program)
    assert [c['course_id'] for c in pool] == ['9999-0001']
    assert pool[0]['offering_source_url'] == 'official'

    program['requirements']['general_requirements']['catalog_file'] = \
        str(tmp_path / 'missing.json')
    assert _general_pool(program) == []
