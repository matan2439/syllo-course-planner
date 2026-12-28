"""Python and TS share exact test vectors for board ID and portable filename."""
import json
from pathlib import Path

import pytest
from app.degrees.identity import board_identity, board_artifact_path, early_board_id
from app.degrees.registry import ProgramEntry, get_program
from scripts.degree import board_paths, build, DegreeCliError

FIXTURE = json.loads((Path(__file__).parent / "fixtures/program_identity_contract.json").read_text())


@pytest.mark.parametrize("row", FIXTURE["valid"])
def test_portable_identity_contract(row, tmp_path):
    identity = board_identity(row["id"])
    assert identity.program_id == row["programId"]
    assert identity.institution_id == row["institutionId"]
    assert identity.database_program_key == row["databaseProgramKey"]
    assert identity.academic_year == row["academicYear"]
    assert list(identity.segments) == row["segments"]
    assert board_artifact_path(tmp_path, row["id"]) == tmp_path.joinpath(*row["segments"])


@pytest.mark.parametrize("value", FIXTURE["invalid"])
def test_invalid_identity(value):
    with pytest.raises(ValueError):
        board_identity(value)


def test_distinct_institution_paths_for_all_build_artifacts_and_refuses_tau_pipeline_for_foreign(tmp_path):
    original = get_program("mechanical_engineering_2027").model_dump(by_alias=True)
    def entry(namespace):
        return ProgramEntry.model_validate({**original, "institution": namespace, "id": f"{namespace}:mechanical_engineering_2027"})
    a, b = entry("alpha"), entry("beta")
    paths_a, paths_b = board_paths(a, tmp_path), board_paths(b, tmp_path)
    assert not set(paths_a.values()) & set(paths_b.values())
    assert paths_a["early_years"] == board_artifact_path(tmp_path / "boards", early_board_id(a.id))
    assert all(":" not in part for path in paths_a.values() for part in path.relative_to(tmp_path).parts)
    with pytest.raises(DegreeCliError, match="adapter"):
        build(a, tmp_path, offline=True)
    assert not list(tmp_path.rglob("*.json"))
