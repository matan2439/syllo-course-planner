"""Offline board identity / portable storage contract; mirrors shared/planner/program-identity.ts.

Namespaced artifacts are separate from the legacy TAU filenames, including early
windows. This module does not authorize foreign institution builds or publication.
"""
from dataclasses import dataclass
from pathlib import Path
import re


@dataclass(frozen=True)
class BoardIdentity:
    board_id: str
    program_id: str
    institution_id: str | None
    database_program_key: str
    academic_year: int
    segments: tuple[str, ...]


def board_identity(value: str) -> BoardIdentity:
    if not isinstance(value, str) or len(value) > 128:
        raise ValueError("Invalid board identity")
    match = re.fullmatch(r"(?:(?P<namespace>[a-z0-9_]+):)?(?P<base>[A-Za-z0-9_-]+)_(?P<year>[0-9]{4})", value)
    if not match:
        raise ValueError("Invalid board identity")
    namespace, base, year = match.group("namespace", "base", "year")
    if namespace and not re.fullmatch(r"[a-z0-9_]+", base):
        raise ValueError("Invalid namespaced board slug")
    filename = f"{base}_{year}.json"
    segments = ("by-institution", f"i-{namespace}", filename) if namespace else (filename,)
    program_id = re.sub(r"_years_[0-9]+_[0-9]+(_[0-9]{4})$", r"\1", value)
    return BoardIdentity(value, program_id, namespace, f"{namespace}:{base}" if namespace else base, int(year), segments)


def board_artifact_path(root: Path, board_id: str) -> Path:
    return Path(root).joinpath(*board_identity(board_id).segments)


def early_board_id(program_id: str, start_year: int = 1) -> str:
    identity = board_identity(program_id)
    return f"{identity.database_program_key}_years_{start_year}_{start_year + 1}_{identity.academic_year:04d}"
