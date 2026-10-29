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
with (CONTRACT_DIR / "solver-input-v2.schema.json").open(encoding="utf-8") as stream:
    INPUT_V2_SCHEMA = json.load(stream)
with (CONTRACT_DIR / "solver-output-v2.schema.json").open(encoding="utf-8") as stream:
    OUTPUT_V2_SCHEMA = json.load(stream)
with (CONTRACT_DIR / "solver-worker-request-v1.schema.json").open(encoding="utf-8") as stream:
    WORKER_REQUEST_SCHEMA = json.load(stream)
with (CONTRACT_DIR / "solver-worker-response-v1.schema.json").open(encoding="utf-8") as stream:
    WORKER_RESPONSE_SCHEMA = json.load(stream)

INPUT_VALIDATOR = Draft202012Validator(INPUT_SCHEMA, format_checker=FormatChecker())
OUTPUT_VALIDATOR = Draft202012Validator(OUTPUT_SCHEMA, format_checker=FormatChecker())
INPUT_V2_VALIDATOR = Draft202012Validator(INPUT_V2_SCHEMA, format_checker=FormatChecker())
OUTPUT_V2_VALIDATOR = Draft202012Validator(OUTPUT_V2_SCHEMA, format_checker=FormatChecker())
WORKER_REQUEST_VALIDATOR = Draft202012Validator(WORKER_REQUEST_SCHEMA, format_checker=FormatChecker())
WORKER_RESPONSE_VALIDATOR = Draft202012Validator(WORKER_RESPONSE_SCHEMA, format_checker=FormatChecker())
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


def validate_input_v2(value: Any) -> dict:
    payload = _require_object(value, "SOLVER_INPUT_INVALID")
    _validate_version(payload, "SOLVER_INPUT", expected="2.0")
    _validate_identity(payload, "SOLVER_INPUT")
    if next(INPUT_V2_VALIDATOR.iter_errors(payload), None) is not None:
        raise ValueError("SOLVER_INPUT_V2_SCHEMA_INVALID")
    employee_ids = [employee["id"] for employee in payload["employees"]]
    if len(set(employee_ids)) != len(employee_ids):
        raise ValueError("SOLVER_INPUT_V2_DUPLICATE_EMPLOYEE")
    shift_ids = [shift["id"] for shift in payload["shifts"]]
    if len(set(shift_ids)) != len(shift_ids):
        raise ValueError("SOLVER_INPUT_V2_DUPLICATE_SHIFT")
    employee_set, shift_set = set(employee_ids), set(shift_ids)
    for field in ("approvedAbsences", "unavailablePeriods"):
        if any(period["employeeId"] not in employee_set for period in payload[field]):
            raise ValueError("SOLVER_INPUT_V2_FOREIGN_PERIOD_EMPLOYEE")
    if any(item["employeeId"] not in employee_set for item in payload["preferences"] + payload["historicalWorkload"]):
        raise ValueError("SOLVER_INPUT_V2_FOREIGN_WORKFORCE_EMPLOYEE")
    if any(item["employeeId"] not in employee_set or item["shiftId"] not in shift_set for item in payload["lockedAssignments"]):
        raise ValueError("SOLVER_INPUT_V2_FOREIGN_LOCKED_ASSIGNMENT")
    return payload


def validate_output_v2(value: Any, expected_input: Any | None = None) -> dict:
    payload = _require_object(value, "SOLVER_OUTPUT_INVALID")
    _validate_version(payload, "SOLVER_OUTPUT", expected="2.0")
    _validate_identity(payload, "SOLVER_OUTPUT")
    if not isinstance(payload.get("diagnostics"), list):
        raise ValueError("SOLVER_OUTPUT_MISSING_DIAGNOSTICS")
    if next(OUTPUT_V2_VALIDATOR.iter_errors(payload), None) is not None:
        raise ValueError("SOLVER_OUTPUT_V2_SCHEMA_INVALID")
    if expected_input is not None:
        expected = validate_input_v2(expected_input)
        if payload["snapshotHash"] != expected["snapshotHash"]:
            raise ValueError("SOLVER_OUTPUT_SNAPSHOT_HASH_MISMATCH")
        if payload["rulesetVersionId"] != expected["rulesetVersionId"]:
            raise ValueError("SOLVER_OUTPUT_RULESET_VERSION_MISMATCH")
        if any(payload[field] != expected[field] for field in IDENTITY_FIELDS if field not in {"snapshotHash", "rulesetVersionId"}):
            raise ValueError("SOLVER_OUTPUT_IDENTITY_MISMATCH")
        if payload["status"] in {"OPTIMAL", "FEASIBLE"}:
            _validate_fairness_report(payload.get("fairnessReport"), [employee["id"] for employee in expected["employees"]], expected["fairnessWeights"])
    return payload


def create_worker_request(correlation_id: str, snapshot: Any) -> dict:
    request = {"protocolVersion": "1.0", "correlationId": correlation_id, "input": snapshot}
    return validate_worker_request(request)


def validate_worker_request(value: Any) -> dict:
    payload = _require_object(value, "SOLVER_WORKER_REQUEST_INVALID")
    if "protocolVersion" not in payload:
        raise ValueError("SOLVER_WORKER_REQUEST_INVALID")
    if payload.get("protocolVersion") != "1.0":
        raise ValueError("UNSUPPORTED_SOLVER_WORKER_PROTOCOL")
    if next(WORKER_REQUEST_VALIDATOR.iter_errors(payload), None) is not None:
        raise ValueError("SOLVER_WORKER_REQUEST_INVALID")
    validate_input_v2(payload["input"])
    return payload


def create_worker_response(correlation_id: str, output: Any) -> dict:
    response = {"protocolVersion": "1.0", "correlationId": correlation_id, "output": output}
    if next(WORKER_RESPONSE_VALIDATOR.iter_errors(response), None) is not None:
        raise ValueError("SOLVER_WORKER_RESPONSE_INVALID")
    return response


def validate_worker_response(value: Any, expected_correlation_id: str, expected_input: Any) -> dict:
    payload = _require_object(value, "SOLVER_WORKER_RESPONSE_INVALID")
    if "protocolVersion" not in payload:
        raise ValueError("SOLVER_WORKER_RESPONSE_INVALID")
    if payload.get("protocolVersion") != "1.0":
        raise ValueError("UNSUPPORTED_SOLVER_WORKER_PROTOCOL")
    if next(WORKER_RESPONSE_VALIDATOR.iter_errors(payload), None) is not None:
        raise ValueError("SOLVER_WORKER_RESPONSE_INVALID")
    if payload["correlationId"] != expected_correlation_id:
        raise ValueError("SOLVER_WORKER_CORRELATION_MISMATCH")
    validate_output_v2(payload["output"], expected_input)
    return payload


def _require_object(value: Any, code: str) -> dict:
    if not isinstance(value, dict):
        raise ValueError(code)
    return value


def _validate_version(value: dict, prefix: str, expected: str = "1.0") -> None:
    if "schemaVersion" not in value:
        raise ValueError(f"{prefix}_MISSING_SCHEMA_VERSION")
    if value["schemaVersion"] != expected:
        raise ValueError("UNSUPPORTED_SOLVER_SCHEMA_VERSION")


def _validate_identity(value: dict, prefix: str) -> None:
    for field in IDENTITY_FIELDS:
        if not isinstance(value.get(field), str) or not value[field].strip():
            field_name = "".join(("_" + char if char.isupper() else char) for char in field).upper()
            raise ValueError(f"{prefix}_MISSING_{field_name}")


FAIRNESS_COMPONENTS = ("TOTAL_WORK_MINUTES", "HISTORICAL_WORKLOAD_MINUTES", "NIGHT_MINUTES", "WEEKEND_MINUTES", "HOLIDAY_MINUTES", "PREFERENCE")

def _validate_fairness_report(report: Any, employee_ids: list[str], weights: dict) -> None:
    if not isinstance(report, list):
        raise ValueError("SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID")
    expected_weights = {"TOTAL_WORK_MINUTES": 100, "HISTORICAL_WORKLOAD_MINUTES": 100, "NIGHT_MINUTES": weights["night"],
                        "WEEKEND_MINUTES": weights["weekend"], "HOLIDAY_MINUTES": weights["holiday"], "PREFERENCE": weights["preference"]}
    seen = set()
    for row in report:
        if not isinstance(row, dict) or row.get("component") not in FAIRNESS_COMPONENTS:
            raise ValueError("SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID")
        employee_id = row.get("employeeId")
        target, actual, deviation = row.get("target"), row.get("actual"), row.get("deviation")
        weight, component = row.get("weight"), row.get("objectiveComponent")
        if employee_id not in employee_ids or any(type(value) not in (int, float) for value in (target, actual, deviation, component)) or type(weight) is not int:
            raise ValueError("SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID")
        if weight < 0 or abs(deviation - abs(actual - target)) > 0.0011 or abs(component - deviation * weight) > 0.11:
            raise ValueError("SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID")
        if weight != expected_weights[row["component"]]:
            raise ValueError("SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID")
        key = (employee_id, row["component"])
        if key in seen:
            raise ValueError("SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID")
        seen.add(key)
    if len(seen) != len(employee_ids) * len(FAIRNESS_COMPONENTS) or any((employee_id, component) not in seen for employee_id in employee_ids for component in FAIRNESS_COMPONENTS):
        raise ValueError("SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID")
