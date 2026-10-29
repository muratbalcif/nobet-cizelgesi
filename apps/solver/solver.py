"""Pure solver boundary. No database or network access.

Input/output schemaVersion 1.0; UTC ISO timestamps; half-open intervals.
Never imply external unit coverage was independently verified.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from solver_contract import (validate_input_v1, validate_input_v2, validate_output_v1, validate_output_v2,
                             validate_worker_request, create_worker_response)
from solver_resource_limits import apply_resource_limits, parse_resource_limits

VERSION = "ortools-cpsat-v1"
STATUSES = {"OPTIMAL", "FEASIBLE", "INFEASIBLE", "UNKNOWN", "CANCELLED", "INVALID_INPUT", "ENGINE_ERROR"}


def parse_instant(value: str) -> datetime:
    if not isinstance(value, str) or not value.endswith("Z"):
        raise ValueError("DATETIME_MUST_BE_UTC")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None or result.utcoffset() != timezone.utc.utcoffset(result):
        raise ValueError("DATETIME_MUST_BE_UTC")
    return result


def overlaps(start_a: datetime, end_a: datetime, start_b: datetime, end_b: datetime) -> bool:
    return start_a < end_b and start_b < end_a


def response(data: dict, status: str, assignments: list | None = None, diagnostics: list | None = None,
             objective: dict | None = None, runtime_ms: int = 0, fairness_report: list | None = None) -> dict:
    schema_version = data.get("schemaVersion") if data.get("schemaVersion") in {"1.0", "2.0"} else "1.0"
    result = {
        "schemaVersion": schema_version, "jobId": data.get("jobId", ""),
        "tenantId": data.get("tenantId", ""), "scheduleId": data.get("scheduleId", ""),
        "revisionId": data.get("revisionId", ""), "snapshotHash": data.get("snapshotHash", ""),
        "rulesetVersionId": data.get("rulesetVersionId", ""),
        "solverVersion": VERSION, "status": status,
        "assignments": assignments or [],
        "objective": objective or {"value": 0, "components": {}},
        "diagnostics": diagnostics or [], "runtimeMs": runtime_ms, "seed": data.get("seed", 0),
    }
    if schema_version == "2.0" and fairness_report is not None:
        result["fairnessReport"] = fairness_report
    return validate_output_v2(result, data if status in {"OPTIMAL", "FEASIBLE"} else None) if result["schemaVersion"] == "2.0" else validate_output_v1(result)


def _validate(data: dict) -> tuple[list, list, dict, dict, int, int, dict, dict, int]:
    data = validate_input_v2(data) if isinstance(data, dict) and data.get("schemaVersion") == "2.0" else validate_input_v1(data)
    timezone_name = data.get("timezone")
    if timezone_name is not None:
        if not isinstance(timezone_name, str) or not timezone_name:
            raise ValueError("INVALID_TIMEZONE")
        try:
            ZoneInfo(timezone_name)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("INVALID_TIMEZONE") from None
    if not isinstance(data.get("employees"), list) or not isinstance(data.get("shifts"), list):
        raise ValueError("EMPLOYEES_AND_SHIFTS_REQUIRED")
    if not isinstance(data.get("approvedAbsences", []), list):
        raise ValueError("ABSENCES_REQUIRED")
    if not isinstance(data.get("unavailablePeriods", []), list):
        raise ValueError("UNAVAILABLE_PERIODS_REQUIRED")
    if not isinstance(data.get("lockedAssignments", []), list):
        raise ValueError("LOCKED_ASSIGNMENTS_REQUIRED")
    seed = data["seed"]
    limit = data["timeLimitSeconds"]
    if type(seed) is not int or seed < 0 or seed > 2147483647:
        raise ValueError("INVALID_SEED")
    if type(limit) is not int or limit < 1 or limit > 300:
        raise ValueError("INVALID_TIME_LIMIT")
    employees = data["employees"]
    shifts = data["shifts"]
    if len(employees) > 1000 or len(shifts) > 5000:
        raise ValueError("INPUT_TOO_LARGE")
    people = {}
    for p in employees:
        if not isinstance(p, dict) or not isinstance(p.get("id"), str) or not p["id"]:
            raise ValueError("INVALID_EMPLOYEE")
        if p["id"] in people:
            raise ValueError("DUPLICATE_EMPLOYEE")
        if not isinstance(p.get("skillCodes", []), list) or not all(isinstance(s, str) for s in p.get("skillCodes", [])):
            raise ValueError("INVALID_SKILLS")
        people[p["id"]] = p
    windows = {}
    for s in shifts:
        if not isinstance(s, dict) or not isinstance(s.get("id"), str) or not s["id"]:
            raise ValueError("INVALID_SHIFT")
        if s["id"] in windows:
            raise ValueError("DUPLICATE_SHIFT")
        begin, end = parse_instant(s.get("startsAt")), parse_instant(s.get("endsAt"))
        if end <= begin:
            raise ValueError("INVALID_SHIFT_INTERVAL")
        count = s.get("requiredCount")
        if type(count) is not int or count < 0:
            raise ValueError("INVALID_REQUIRED_COUNT")
        skill = s.get("skillCode")
        if skill is not None and not isinstance(skill, str):
            raise ValueError("INVALID_SKILL_CODE")
        windows[s["id"]] = (begin, end)
    absences = _validate_period_records(data.get("approvedAbsences", []), people, "UNKNOWN_ABSENCE_EMPLOYEE", "INVALID_ABSENCE_INTERVAL")
    unavailable = _validate_period_records(data.get("unavailablePeriods", []), people, "UNKNOWN_UNAVAILABLE_EMPLOYEE", "INVALID_UNAVAILABLE_INTERVAL")
    maximum_work = data["maximumWorkMinutesPerRolling7Days"]
    if type(maximum_work) is not int or maximum_work < 60 or maximum_work > 7 * 24 * 60:
        raise ValueError("INVALID_MAXIMUM_WORK")
    seen_locked = set()
    for locked in data.get("lockedAssignments", []):
        if not isinstance(locked, dict) or locked.get("employeeId") not in people or locked.get("shiftId") not in windows:
            raise ValueError("INVALID_LOCKED_ASSIGNMENT")
        pair = (locked["employeeId"], locked["shiftId"])
        if pair in seen_locked:
            raise ValueError("DUPLICATE_LOCKED_ASSIGNMENT")
        seen_locked.add(pair)
    return employees, shifts, people, windows, seed, limit, absences, unavailable, maximum_work


def _validate_period_records(periods: list, people: dict, employee_error: str, interval_error: str) -> dict:
    result = {}
    for period in periods:
        if not isinstance(period, dict) or period.get("employeeId") not in people:
            raise ValueError(employee_error)
        begin, end = parse_instant(period.get("startsAt")), parse_instant(period.get("endsAt"))
        if end <= begin:
            raise ValueError(interval_error)
        result.setdefault(period["employeeId"], []).append((begin, end))
    return result


def solve(data: dict) -> dict:
    started = time.monotonic()
    try:
        employees, shifts, people, windows, seed, limit, absences, unavailable, maximum_work = _validate(data)
        from ortools.sat.python import cp_model

        model = cp_model.CpModel()
        locked = {(a["employeeId"], a["shiftId"]) for a in data.get("lockedAssignments", [])}
        variables = {}
        for p in employees:
            for shift in shifts:
                key = (p["id"], shift["id"])
                begin, end = windows[shift["id"]]
                eligible = p.get("eligible", True) is True
                eligible = eligible and (not shift.get("skillCode") or shift["skillCode"] in p.get("skillCodes", []))
                if data["schemaVersion"] == "2.0":
                    eligible = eligible and p["profession"] == shift["profession"]
                eligible = eligible and not any(overlaps(begin, end, a, b) for a, b in absences.get(p["id"], []))
                eligible = eligible and not any(overlaps(begin, end, a, b) for a, b in unavailable.get(p["id"], []))
                if key in locked and not eligible:
                    return response(data, "INFEASIBLE", diagnostics=[{"code": "LOCKED_ASSIGNMENT_INELIGIBLE", "employeeId": p["id"], "shiftId": shift["id"]}])
                v = model.NewBoolVar("d_" + str(len(variables)))
                variables[key] = v
                if not eligible:
                    model.Add(v == 0)
                if key in locked:
                    model.Add(v == 1)

        for shift in shifts:
            model.Add(sum(variables[p["id"], shift["id"]] for p in employees) == shift["requiredCount"])

        min_rest = data["minimumRestMinutes"]
        if type(min_rest) is not int or min_rest < 0 or min_rest > 7 * 24 * 60:
            raise ValueError("INVALID_MINIMUM_REST")
        for p in employees:
            for i, left in enumerate(shifts):
                la, lb = windows[left["id"]]
                for right in shifts[i + 1:]:
                    ra, rb = windows[right["id"]]
                    gap_seconds = (ra - lb).total_seconds() if lb <= ra else (la - rb).total_seconds() if rb <= la else -1
                    if gap_seconds < min_rest * 60:
                        model.Add(variables[p["id"], left["id"]] + variables[p["id"], right["id"]] <= 1)

        _add_rolling_work_limits(model, employees, shifts, windows, variables, maximum_work)

        fairness_metrics = []
        preference_terms = []
        if data["schemaVersion"] == "2.0":
            fairness_metrics = _build_fairness_metrics(data, employees, shifts, windows, absences, unavailable)
            objective_terms = _add_weighted_fairness_objective(model, data, employees, shifts, variables, fairness_metrics)
            preference_terms = _add_preference_objective(model, data, shifts, windows, variables)
            objective_terms.extend(preference_terms)
            model.Minimize(sum(objective_terms) if objective_terms else 0)
        elif employees and shifts:
            # Preserve the legacy V1 objective; V2 uses FTE and burden based fairness below.
            load = [sum(variables[p["id"], s["id"]] for s in shifts) for p in employees]
            highest = model.NewIntVar(0, len(shifts), "max_load")
            lowest = model.NewIntVar(0, len(shifts), "min_load")
            model.AddMaxEquality(highest, load)
            model.AddMinEquality(lowest, load)
            model.Minimize(highest - lowest)

        worker = cp_model.CpSolver()
        worker.parameters.max_time_in_seconds = float(limit)
        _, memory_limit_mb = parse_resource_limits()
        worker.parameters.max_memory_in_mb = memory_limit_mb
        worker.parameters.random_seed = seed
        worker.parameters.num_search_workers = 1
        status = worker.Solve(model)
        elapsed = int((time.monotonic() - started) * 1000)
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            assignments = [{"employeeId": pid, "shiftId": sid} for (pid, sid), v in variables.items() if worker.Value(v)]
            if data["schemaVersion"] == "2.0":
                fairness_report, objective_components = _build_fairness_report(data, employees, shifts, windows, assignments, fairness_metrics)
                preference_report, preference_component = _build_preference_report(data, shifts, windows, assignments)
                fairness_report.extend(preference_report)
                objective_components["preferenceBalance"] = preference_component
                objective_value = sum(objective_components.values())
                return response(data, "OPTIMAL" if status == cp_model.OPTIMAL else "FEASIBLE", assignments=assignments,
                                objective={"value": objective_value, "components": objective_components},
                                runtime_ms=elapsed, fairness_report=fairness_report)
            return response(data, "OPTIMAL" if status == cp_model.OPTIMAL else "FEASIBLE",
                            assignments=assignments, objective={"value": worker.ObjectiveValue(), "components": {"loadSpread": worker.ObjectiveValue()}},
                            runtime_ms=elapsed)
        if status == cp_model.INFEASIBLE:
            return response(data, "INFEASIBLE", diagnostics=[{"code": "NO_FEASIBLE_ASSIGNMENT"}], runtime_ms=elapsed,
                            fairness_report=[] if data["schemaVersion"] == "2.0" else None)
        return response(data, "UNKNOWN", diagnostics=[{"code": "SOLVER_NO_FEASIBLE_RESULT_WITHIN_LIMIT"}], runtime_ms=elapsed,
                        fairness_report=[] if data["schemaVersion"] == "2.0" else None)
    except (KeyError, ValueError, TypeError) as exc:
        return response(data if isinstance(data, dict) else {}, "INVALID_INPUT", diagnostics=[{"code": str(exc)}], runtime_ms=int((time.monotonic() - started) * 1000))
    except Exception:
        # No employee names, secrets or raw snapshots in public diagnostics.
        return response(data if isinstance(data, dict) else {}, "ENGINE_ERROR", diagnostics=[{"code": "ENGINE_ERROR"}], runtime_ms=int((time.monotonic() - started) * 1000))



FAIRNESS_SCALE = 1000
BASE_TOTAL_WORK_WEIGHT = 100
BASE_HISTORICAL_WEIGHT = 100


def _build_fairness_metrics(data: dict, employees: list, shifts: list, windows: dict, absences: dict, unavailable: dict) -> list[dict]:
    employee_ids = [employee["id"] for employee in employees]
    history = {entry["employeeId"]: entry for entry in data["historicalWorkload"]}
    metrics = []
    definitions = [
        ("TOTAL_WORK_MINUTES", None, "workMinutes", BASE_TOTAL_WORK_WEIGHT, False),
        ("HISTORICAL_WORKLOAD_MINUTES", None, "workMinutes", BASE_HISTORICAL_WEIGHT, True),
        ("NIGHT_MINUTES", "NIGHT", "nightMinutes", data["fairnessWeights"]["night"], True),
        ("WEEKEND_MINUTES", "WEEKEND", "weekendMinutes", data["fairnessWeights"]["weekend"], True),
        ("HOLIDAY_MINUTES", "HOLIDAY", "holidayMinutes", data["fairnessWeights"]["holiday"], True),
    ]
    for code, category, historical_field, weight, include_history in definitions:
        planned_targets = {employee_id: 0.0 for employee_id in employee_ids}
        exposure = {employee_id: 0.0 for employee_id in employee_ids}
        for shift in shifts:
            if category is not None and not _shift_in_category(shift, category):
                continue
            eligible = [employee for employee in employees if _employee_available_for_shift(employee, shift, windows[shift["id"]], absences, unavailable, data["schemaVersion"])]
            total_fte = sum(float(employee["fte"]) for employee in eligible)
            if total_fte <= 0:
                continue
            minutes = _shift_minutes(windows[shift["id"]]) * shift["requiredCount"]
            for employee in eligible:
                employee_id = employee["id"]
                share = float(employee["fte"]) / total_fte
                planned_targets[employee_id] += minutes * share
                exposure[employee_id] += minutes * float(employee["fte"])
        if not any(exposure.values()):
            exposure = {employee["id"]: max(0.0, float(employee.get("fte", 0))) for employee in employees}
        exposure_total = sum(exposure.values())
        history_total = sum(history.get(employee_id, {}).get(historical_field, 0) for employee_id in employee_ids) if include_history else 0
        targets = {}
        historical = {}
        for employee_id in employee_ids:
            past = history.get(employee_id, {}).get(historical_field, 0) if include_history else 0
            historical[employee_id] = past
            share = exposure[employee_id] / exposure_total if exposure_total else 0
            targets[employee_id] = planned_targets[employee_id] + history_total * share
        metrics.append({"code": code, "category": category, "historicalField": historical_field, "weight": int(weight),
                        "includeHistory": include_history, "targets": targets, "historical": historical})
    return metrics


def _employee_available_for_shift(employee: dict, shift: dict, interval: tuple[datetime, datetime], absences: dict, unavailable: dict, schema_version: str) -> bool:
    if employee.get("eligible", True) is not True:
        return False
    if schema_version == "2.0" and employee["profession"] != shift["profession"]:
        return False
    if shift.get("skillCode") and shift["skillCode"] not in employee.get("skillCodes", []):
        return False
    begin, end = interval
    employee_id = employee["id"]
    if any(overlaps(begin, end, a, b) for a, b in absences.get(employee_id, [])):
        return False
    if any(overlaps(begin, end, a, b) for a, b in unavailable.get(employee_id, [])):
        return False
    return True


def _shift_minutes(interval: tuple[datetime, datetime]) -> int:
    return max(0, int(round((interval[1] - interval[0]).total_seconds() / 60)))


def _shift_in_category(shift: dict, category: str) -> bool:
    return shift["period"] == "NIGHT" if category == "NIGHT" else shift["dayType"] == category


def _add_weighted_fairness_objective(model: Any, data: dict, employees: list, shifts: list, variables: dict, metrics: list[dict]) -> list:
    terms = []
    history = {entry["employeeId"]: entry for entry in data["historicalWorkload"]}
    maximum_possible_minutes = sum(_shift_minutes((parse_instant(shift["startsAt"]), parse_instant(shift["endsAt"]))) * shift["requiredCount"] for shift in shifts)
    maximum_possible_minutes += sum(entry["workMinutes"] for entry in data["historicalWorkload"])
    max_difference = max(1, (maximum_possible_minutes + 1) * FAIRNESS_SCALE)
    shifts_by_id = {shift["id"]: shift for shift in shifts}
    for metric in metrics:
        for employee in employees:
            employee_id = employee["id"]
            assigned_terms = []
            for shift_id, shift in shifts_by_id.items():
                if metric["category"] is None or _shift_in_category(shift, metric["category"]):
                    minutes = _shift_minutes((parse_instant(shift["startsAt"]), parse_instant(shift["endsAt"])))
                    assigned_terms.append(variables[employee_id, shift_id] * minutes * FAIRNESS_SCALE)
            past = metric["historical"][employee_id] * FAIRNESS_SCALE
            actual = sum(assigned_terms) + past
            target = int(round(metric["targets"][employee_id] * FAIRNESS_SCALE))
            delta = model.NewIntVar(-max_difference, max_difference, f"fair_delta_{metric['code']}_{employee_id}")
            deviation = model.NewIntVar(0, max_difference, f"fair_abs_{metric['code']}_{employee_id}")
            model.Add(delta == actual - target)
            model.AddAbsEquality(deviation, delta)
            if metric["weight"]:
                terms.append(deviation * metric["weight"])
    return terms


def _preference_matches(preference: dict, shift: dict, interval: tuple[datetime, datetime]) -> bool:
    begin, end = parse_instant(preference["startsAt"]), parse_instant(preference["endsAt"])
    return overlaps(begin, end, interval[0], interval[1]) and (
        shift["dayType"] == "WEEKEND" if preference["code"] == "WEEKEND" else shift["period"] == preference["code"]
    )


def _add_preference_objective(model: Any, data: dict, shifts: list, windows: dict, variables: dict) -> list:
    weight = data["fairnessWeights"]["preference"]
    if not weight:
        return []
    employees_by_id = {employee["id"]: employee for employee in data["employees"]}
    terms = []
    for index, preference in enumerate(data["preferences"]):
        employee = employees_by_id[preference["employeeId"]]
        matching = [variables[employee["id"], shift["id"]] for shift in shifts
                    if _employee_available_for_shift(employee, shift, windows[shift["id"]], {}, {}, data["schemaVersion"])
                    and _preference_matches(preference, shift, windows[shift["id"]])]
        satisfied = model.NewBoolVar(f"preference_satisfied_{index}")
        if matching:
            model.AddMaxEquality(satisfied, matching)
        else:
            model.Add(satisfied == 0)
        terms.append((preference["weight"] * FAIRNESS_SCALE - preference["weight"] * FAIRNESS_SCALE * satisfied) * weight)
    return terms


def _round_minutes(value: float) -> float:
    return round(value, 3)


def _build_fairness_report(data: dict, employees: list, shifts: list, windows: dict, assignments: list, metrics: list[dict]) -> tuple[list[dict], dict[str, float]]:
    assignment_set = {(assignment["employeeId"], assignment["shiftId"]) for assignment in assignments}
    shifts_by_id = {shift["id"]: shift for shift in shifts}
    rows = []
    components = {}
    names = {
        "TOTAL_WORK_MINUTES": "totalWorkBalance",
        "HISTORICAL_WORKLOAD_MINUTES": "historicalWorkloadBalance",
        "NIGHT_MINUTES": "nightBalance",
        "WEEKEND_MINUTES": "weekendBalance",
        "HOLIDAY_MINUTES": "holidayBalance",
    }
    for metric in metrics:
        component_total = 0.0
        for employee in employees:
            employee_id = employee["id"]
            planned = 0
            for shift_id, shift in shifts_by_id.items():
                if (employee_id, shift_id) in assignment_set and (metric["category"] is None or _shift_in_category(shift, metric["category"])):
                    planned += _shift_minutes(windows[shift_id])
            actual = planned + metric["historical"][employee_id]
            deviation = abs(actual - metric["targets"][employee_id])
            contribution = deviation * metric["weight"]
            component_total += contribution
            rows.append({"employeeId": employee_id, "component": metric["code"], "target": _round_minutes(metric["targets"][employee_id]),
                         "actual": actual, "deviation": _round_minutes(deviation), "weight": metric["weight"],
                         "objectiveComponent": _round_minutes(contribution)})
        components[names[metric["code"]]] = _round_minutes(component_total)
    return rows, components


def _build_preference_report(data: dict, shifts: list, windows: dict, assignments: list) -> tuple[list[dict], float]:
    weight = data["fairnessWeights"]["preference"]
    assignments_by_employee: dict[str, list[dict]] = {}
    shifts_by_id = {shift["id"]: shift for shift in shifts}
    for assignment in assignments:
        shift = shifts_by_id[assignment["shiftId"]]
        assignments_by_employee.setdefault(assignment["employeeId"], []).append(shift)
    totals: dict[str, dict[str, float]] = {employee["id"]: {"target": 0, "actual": 0} for employee in data["employees"]}
    for preference in data["preferences"]:
        staff = totals[preference["employeeId"]]
        staff["target"] += preference["weight"]
        if any(_preference_matches(preference, shift, windows[shift["id"]]) for shift in assignments_by_employee.get(preference["employeeId"], [])):
            staff["actual"] += preference["weight"]
    rows = []
    total_component = 0.0
    for employee_id, values in totals.items():
        deviation = values["target"] - values["actual"]
        contribution = deviation * weight
        total_component += contribution
        rows.append({"employeeId": employee_id, "component": "PREFERENCE", "target": values["target"], "actual": values["actual"],
                     "deviation": deviation, "weight": weight, "objectiveComponent": contribution})
    return rows, total_component

def _add_rolling_work_limits(model: Any, employees: list, shifts: list, windows: dict, variables: dict, maximum_minutes: int) -> None:
    week = timedelta(days=7)
    candidate_starts = {instant for interval in windows.values() for instant in (interval[0], interval[1] - week)}
    maximum_microseconds = maximum_minutes * 60 * 1_000_000
    for employee in employees:
        for window_start in candidate_starts:
            window_end = window_start + week
            weighted_assignments = []
            for shift in shifts:
                shift_start, shift_end = windows[shift["id"]]
                overlap_start, overlap_end = max(shift_start, window_start), min(shift_end, window_end)
                if overlap_start < overlap_end:
                    duration = overlap_end - overlap_start
                    microseconds = (duration.days * 86_400 + duration.seconds) * 1_000_000 + duration.microseconds
                    weighted_assignments.append(variables[employee["id"], shift["id"]] * microseconds)
            if weighted_assignments:
                model.Add(sum(weighted_assignments) <= maximum_microseconds)


def main() -> int:
    try:
        apply_resource_limits()
        payload = json.load(sys.stdin)
    except ValueError as exc:
        sys.stdout.write(json.dumps({"protocolVersion": "1.0", "error": {"code": str(exc)}}) + "\n")
        return 2
    except (TypeError, json.JSONDecodeError):
        sys.stdout.write(json.dumps({"protocolVersion": "1.0", "error": {"code": "SOLVER_INPUT_INVALID_JSON"}}) + "\n")
        return 2
    if isinstance(payload, dict) and "protocolVersion" in payload:
        try:
            request = validate_worker_request(payload)
        except ValueError as exc:
            sys.stdout.write(json.dumps({"protocolVersion": "1.0", "error": {"code": str(exc)}}) + "\n")
            return 2
        result = create_worker_response(request["correlationId"], solve(request["input"]))
        status = result["output"]["status"]
    else:
        # Keep the direct V1/V2 protocol available to existing local callers.
        result = solve(payload)
        status = result["status"]
    sys.stdout.write(json.dumps(result, separators=(",", ":")) + "\n")
    return 0 if status not in ("INVALID_INPUT", "ENGINE_ERROR") else 2


if __name__ == "__main__":
    sys.exit(main())
