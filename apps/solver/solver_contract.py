"""Runtime validators for the shared JSON Schema solver V1 contract."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

CONTRACT_DIR = Path(__file__).resolve().parents[2] / "packages" / "contracts"
with (CONTRACT_DIR / "solver-input-v1.schema.json").open(encoding="utf-8") as stream:
    INPUT_SCHEMA = json.load(stream)
with (CONTRACT_DIR / "solver-output-v1.schema.json").open(encoding="utf-8") as stream:
    OUTPUT_SCHEMA = json.load(stream)

INPUT_VALIDATOR = Draft202012Validator(INPUT_SCHEMA, format_checker=FormatChecker())
OUTPUT_VALIDATOR = Draft202012Validator(OUTPUT_SCHEMA, format_checker=FormatChecker())
IDENTITY_FIELDS = ("jobId", "tenantId", "scheduleId", "revisionId", "snapshotHash", "rulesetVersionId")


def validate_input_v1(value: Any) -> dict:
    payload = _require_object(value, "SOLVER_INPUT_INVALID")
    _validate_version(payload, "SOLVER_INPUT")
    _validate_identity(payload, "SOLVER_INPUT")
    if next(INPUT_VALIDATOR.iter_errors(payload), None) is not None:
        raise ValueError("SOLVER_INPUT_SCHEMA_INVALID")
    return payload


def validate_output_v1(value: Any, expected_input: Any | None = None) -> dict:
    payload = _require_object(value, "SOLVER_OUTPUT_INVALID")
    _validate_version(payload, "SOLVER_OUTPUT")
    _validate_identity(payload, "SOLVER_OUTPUT")
    if not isinstance(payload.get("diagnostics"), list):
        raise ValueError("SOLVER_OUTPUT_MISSING_DIAGNOSTICS")
    if next(OUTPUT_VALIDATOR.iter_errors(payload), None) is not None:
        raise ValueError("SOLVER_OUTPUT_SCHEMA_INVALID")
    if expected_input is not None:
        expected = validate_input_v1(expected_input)
        if payload["snapshotHash"] != expected["snapshotHash"]:
            raise ValueError("SOLVER_OUTPUT_SNAPSHOT_HASH_MISMATCH")
        if payload["rulesetVersionId"] != expected["rulesetVersionId"]:
            raise ValueError("SOLVER_OUTPUT_RULESET_VERSION_MISMATCH")
        if any(payload[field] != expected[field] for field in IDENTITY_FIELDS if field not in {"snapshotHash", "rulesetVersionId"}):
            raise ValueError("SOLVER_OUTPUT_IDENTITY_MISMATCH")
    return payload


def _require_object(value: Any, code: str) -> dict:
    if not isinstance(value, dict):
        raise ValueError(code)
    return value


def _validate_version(value: dict, prefix: str) -> None:
    if "schemaVersion" not in value:
        raise ValueError(f"{prefix}_MISSING_SCHEMA_VERSION")
    if value["schemaVersion"] != "1.0":
        raise ValueError("UNSUPPORTED_SOLVER_SCHEMA_VERSION")


def _validate_identity(value: dict, prefix: str) -> None:
    for field in IDENTITY_FIELDS:
        if not isinstance(value.get(field), str) or not value[field].strip():
            field_name = "".join(("_" + char if char.isupper() else char) for char in field).upper()
            raise ValueError(f"{prefix}_MISSING_{field_name}")
