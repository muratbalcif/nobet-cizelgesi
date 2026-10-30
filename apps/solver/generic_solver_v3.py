"""GP-05 generic-sector CP-SAT solver, isolated from legacy V1/V2 protocol.

Not used by production BullMQ until V3 snapshot attestation and worker dispatch pass gates.
Input is a V3 JSON document; output is V3 JSON. No database or network access.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker
from solver_resource_limits import apply_resource_limits

CONTRACTS = Path(__file__).resolve().parents[2] / "packages" / "contracts"
with (CONTRACTS / "solver-input-v3.schema.json").open(encoding="utf8") as handle:
    INPUT_SCHEMA = json.load(handle)
with (CONTRACTS / "solver-output-v3.schema.json").open(encoding="utf8") as handle:
    OUTPUT_SCHEMA = json.load(handle)
with (CONTRACTS / "solver-worker-request-v2.schema.json").open(encoding="utf8") as handle:
    REQUEST_SCHEMA = json.load(handle)
with (CONTRACTS / "solver-worker-response-v2.schema.json").open(encoding="utf8") as handle:
    RESPONSE_SCHEMA = json.load(handle)
INPUT_VALIDATOR = Draft202012Validator(INPUT_SCHEMA, format_checker=FormatChecker())
OUTPUT_VALIDATOR = Draft202012Validator(OUTPUT_SCHEMA, format_checker=FormatChecker())
REQUEST_VALIDATOR = Draft202012Validator(REQUEST_SCHEMA)
RESPONSE_VALIDATOR = Draft202012Validator(RESPONSE_SCHEMA)
IDENTITY = ("jobId", "tenantId", "scheduleId", "revisionId", "snapshotHash", "ruleProfileVersionId")


def instant(value: str) -> datetime:
    if not isinstance(value, str) or not value.endswith("Z"):
        raise ValueError("SOLVER_V3_TIME_NOT_UTC")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("SOLVER_V3_TIME_INVALID") from None
    if parsed.utcoffset() != timedelta(0):
        raise ValueError("SOLVER_V3_TIME_NOT_UTC")
    return parsed


def overlap(a: datetime, b: datetime, c: datetime, d: datetime) -> bool:
    return a < d and c < b


def validate_input(payload: object) -> dict:
    if not isinstance(payload, dict) or next(INPUT_VALIDATOR.iter_errors(payload), None):
        raise ValueError("SOLVER_INPUT_V3_SCHEMA_INVALID")
    if payload["ruleProfileHash"] != payload["ruleProfileChecksum"]:
        raise ValueError("SOLVER_INPUT_V3_PROFILE_HASH_MISMATCH")
    staff = {row["id"]: row for row in payload["employees"]}
    shifts = {row["id"]: row for row in payload["shifts"]}
    if len(staff) != len(payload["employees"]) or len(shifts) != len(payload["shifts"]):
        raise ValueError("SOLVER_INPUT_V3_DUPLICATE_ID")
    for shift in payload["shifts"]:
        if instant(shift["startsAt"]) >= instant(shift["endsAt"]):
            raise ValueError("SOLVER_INPUT_V3_INTERVAL_INVALID")
    for field in ("approvedAbsences", "unavailablePeriods", "preferences"):
        for item in payload[field]:
            if item["employeeId"] not in staff or instant(item["startsAt"]) >= instant(item["endsAt"]):
                raise ValueError("SOLVER_INPUT_V3_PERIOD_INVALID")
    if any(row["employeeId"] not in staff for row in payload["historicalWorkload"]):
        raise ValueError("SOLVER_INPUT_V3_HISTORY_INVALID")
    pairs = [(row["employeeId"], row["shiftId"]) for row in payload["lockedAssignments"]]
    if len(set(pairs)) != len(pairs) or any(employee not in staff or shift not in shifts for employee, shift in pairs):
        raise ValueError("SOLVER_INPUT_V3_LOCK_INVALID")
    return payload


def answer(data: dict, status: str, assignments: list | None = None,
           diagnostics: list | None = None, runtime_ms: int = 0,
           objective: dict | None = None, fairness_report: list | None = None) -> dict:
    result = {
        "schemaVersion": "3.0", **{field: data[field] for field in IDENTITY},
        "solverVersion": "ortools-generic-v3", "status": status,
        "assignments": assignments or [],
        "objective": objective or {"value": 0, "components": {}},
        "diagnostics": diagnostics or [],
        "runtimeMs": runtime_ms, "seed": data["seed"],
    }
    if status in ("OPTIMAL", "FEASIBLE"):
        result["fairnessReport"] = fairness_report or []
    if next(OUTPUT_VALIDATOR.iter_errors(result), None):
        raise ValueError("SOLVER_OUTPUT_V3_SCHEMA_INVALID")
    return result


def solve(payload: dict) -> dict:
    start_clock = time.monotonic()
    data = validate_input(payload)
    from ortools.sat.python import cp_model

    people = data["employees"]
    shifts = data["shifts"]
    windows = {s["id"]: (instant(s["startsAt"]), instant(s["endsAt"])) for s in shifts}
    absences = {
        employee["id"]: [
            (instant(item["startsAt"]), instant(item["endsAt"]))
            for field in ("approvedAbsences", "unavailablePeriods") for item in data[field]
            if item["employeeId"] == employee["id"]
        ] for employee in people
    }
    locked = {(row["employeeId"], row["shiftId"]) for row in data["lockedAssignments"]}

    model = cp_model.CpModel()
    variables = {}
    for person in people:
        for shift in shifts:
            key = (person["id"], shift["id"])
            begin, end = windows[shift["id"]]
            qualifies = (person["eligible"] and
                         person["jobCategoryCode"] == shift["jobCategoryCode"] and
                         set(shift["requiredSkillCodes"]).issubset(set(person["skillCodes"])) and
                         not any(overlap(begin, end, a, b) for a, b in absences[person["id"]]))
            if key in locked and not qualifies:
                return answer(data, "INFEASIBLE", diagnostics=[
                    {"code": "LOCKED_ASSIGNMENT_INELIGIBLE", "employeeId": person["id"], "shiftId": shift["id"]}
                ])
            var = model.NewBoolVar("assign_" + str(len(variables)))
            variables[key] = var
            if not qualifies:
                model.Add(var == 0)
            if key in locked:
                model.Add(var == 1)

    for shift in shifts:
        model.Add(sum(variables[p["id"], shift["id"]] for p in people) == shift["requiredCount"])

    rest = data["minimumRestMinutes"] * 60
    for person in people:
        for i, left in enumerate(shifts):
            a, b = windows[left["id"]]
            for right in shifts[i + 1:]:
                c, d = windows[right["id"]]
                gap = (c - b).total_seconds() if b <= c else (a - d).total_seconds() if d <= a else -1
                if gap < rest:
                    model.Add(variables[person["id"], left["id"]] + variables[person["id"], right["id"]] <= 1)

    week = timedelta(days=7)
    candidate_starts = {instant for a, b in windows.values() for instant in (a, b - week)}
    for person in people:
        for window_start in candidate_starts:
            window_end = window_start + week
            terms = []
            for shift in shifts:
                a, b = windows[shift["id"]]
                seconds = int(max(0, (min(b, window_end) - max(a, window_start)).total_seconds()))
                if seconds:
                    terms.append(variables[person["id"], shift["id"]] * seconds)
            if terms:
                model.Add(sum(terms) <= data["maximumWorkMinutesPerRolling7Days"] * 60)

    # For consecutive-work-day limits, count unique localDate values, not shifts.
    days = sorted({s["localDate"] for s in shifts})
    day_vars = {}
    for person in people:
        for day in days:
            assignments = [variables[person["id"], s["id"]] for s in shifts if s["localDate"] == day]
            active = model.NewBoolVar("day_" + person["id"] + "_" + day)
            model.AddMaxEquality(active, assignments)
            day_vars[(person["id"], day)] = active
        maximum = data["maximumConsecutiveShiftDays"]
        for start_idx, start_day in enumerate(days):
            start_date = datetime.strptime(start_day, "%Y-%m-%d").date()
            sequence = [d for d in days if 0 <= (datetime.strptime(d, "%Y-%m-%d").date()-start_date).days <= maximum]
            if len(sequence) > maximum:
                model.Add(sum(day_vars[(person["id"], d)] for d in sequence) <= maximum)

    # Soft fairness uses FTE weighted total work and category-specific night/weekend/holiday.
    # All terms stay integer. These objectives do not relax any hard constraint.
    objective_terms = []
    components = {}
    for category in ("total", "night", "weekend", "holiday"):
        weight = {"total": 100, **data["fairnessWeights"]}.get(category, 0)
        if not weight or len(people) < 2:
            continue
        member_totals = []
        for person in people:
            shifts_in_category = [
                s for s in shifts if category == "total" or
                (category == "night" and s["period"] == "NIGHT") or
                (category == "weekend" and s["dayType"] == "WEEKEND") or
                (category == "holiday" and s["dayType"] == "HOLIDAY")
            ]
            historic = next((h for h in data["historicalWorkload"] if h["employeeId"] == person["id"]), None)
            hkey = {"total": "workMinutes", "night": "nightMinutes",
                    "weekend": "weekendMinutes", "holiday": "holidayMinutes"}[category]
            historic_minutes = historic[hkey] if historic else 0
            terms = [variables[(person["id"], shift["id"])] *
                     int((windows[shift["id"]][1] - windows[shift["id"]][0]).total_seconds() // 60)
                     for shift in shifts_in_category]
            member_totals.append((person, sum(terms) + historic_minutes))
        max_minutes = sum(int((b-a).total_seconds()//60)*s["requiredCount"]
                          for s in shifts for a,b in [windows[s["id"]]]) + sum(
                              h[{"total":"workMinutes","night":"nightMinutes","weekend":"weekendMinutes","holiday":"holidayMinutes"}[category]]
                              for h in data["historicalWorkload"])
        max_scaled = max(1, max_minutes * 1000)
        for i in range(len(member_totals)):
            p, left = member_totals[i]
            for q, right in member_totals[i+1:]:
                # FTE is represented in thousandths to avoid floats in CP-SAT.
                fte_p = round(p["fte"]*1000)
                fte_q = round(q["fte"]*1000)
                diff = model.NewIntVar(0, max_scaled * 2, "fair_" + category + "_" + str(i))
                model.AddAbsEquality(diff, left * fte_q - right * fte_p)
                objective_terms.append(diff * weight)
    preference_weight = data["fairnessWeights"]["preference"]
    if preference_weight:
        for index, preference in enumerate(data["preferences"]):
            start_pref, end_pref = instant(preference["startsAt"]), instant(preference["endsAt"])
            matching = [
                variables[(preference["employeeId"], shift["id"])]
                for shift in shifts
                if overlap(*windows[shift["id"]], start_pref, end_pref)
                and (preference["code"] == shift["period"]
                     or (preference["code"] == "WEEKEND" and shift["dayType"] == "WEEKEND"))
            ]
            satisfied = model.NewBoolVar("preference_" + str(index))
            if matching:
                model.AddMaxEquality(satisfied, matching)
            else:
                model.Add(satisfied == 0)
            objective_terms.append((1 - satisfied) * preference_weight * preference["weight"])
    if objective_terms:
        model.Minimize(sum(objective_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = data["timeLimitSeconds"]
    solver.parameters.random_seed = data["seed"]
    solver.parameters.num_search_workers = 1
    solution_status = solver.Solve(model)
    runtime_ms = int((time.monotonic() - start_clock) * 1000)
    statuses = {cp_model.OPTIMAL: "OPTIMAL", cp_model.FEASIBLE: "FEASIBLE",
                cp_model.INFEASIBLE: "INFEASIBLE", cp_model.UNKNOWN: "UNKNOWN"}
    status = statuses.get(solution_status, "ENGINE_ERROR")
    if status not in ("OPTIMAL", "FEASIBLE"):
        return answer(data, status, runtime_ms=runtime_ms)
    assignments = [{"employeeId": person["id"], "shiftId": shift["id"]}
                   for person in people for shift in shifts
                   if solver.Value(variables[(person["id"],shift["id"])]) == 1]
    # Report observed category-specific workload using FTE weighted targets.
    # Reporting is separate from feasibility checks; no hard rule is relaxed.
    selected = {(a["employeeId"], a["shiftId"]) for a in assignments}
    history = {h["employeeId"]: h for h in data["historicalWorkload"]}
    metric_config = [
        ("TOTAL_WORK_MINUTES","workMinutes",100,lambda s:True),
        ("HISTORICAL_WORKLOAD_MINUTES","workMinutes",100,lambda s:False),
        ("NIGHT_MINUTES","nightMinutes",data["fairnessWeights"]["night"],lambda s:s["period"]=="NIGHT"),
        ("WEEKEND_MINUTES","weekendMinutes",data["fairnessWeights"]["weekend"],lambda s:s["dayType"]=="WEEKEND"),
        ("HOLIDAY_MINUTES","holidayMinutes",data["fairnessWeights"]["holiday"],lambda s:s["dayType"]=="HOLIDAY"),
    ]
    report = []
    fte_total = sum(p["fte"] for p in people)
    for component,history_key,weight,shift_filter in metric_config:
        actual = {}
        for person in people:
            historic = history.get(person["id"],{}).get(history_key,0)
            planned = sum(int((windows[s["id"]][1]-windows[s["id"]][0]).total_seconds()//60)
                          for s in shifts if shift_filter(s) and (person["id"],s["id"]) in selected)
            actual[person["id"]] = historic + planned
        total = sum(actual.values())
        for person in people:
            target = total*person["fte"]/fte_total if fte_total else 0.0
            deviation = abs(actual[person["id"]]-target)
            report.append({"employeeId":person["id"],"component":component,
                           "target":round(target,3),"actual":actual[person["id"]],
                           "deviation":round(deviation,3),"weight":weight,
                           "objectiveComponent":round(deviation*weight,3)})
    for person in people:
        matching_assignments=[s for s in shifts if (person["id"],s["id"]) in selected]
        desired=0
        fulfilled=0
        for preference in data["preferences"]:
            if preference["employeeId"]!=person["id"]: continue
            desired+=preference["weight"]
            pstart,pend=instant(preference["startsAt"]),instant(preference["endsAt"])
            eligible=[s for s in matching_assignments if overlap(*windows[s["id"]],pstart,pend)]
            matching=any(preference["code"]==s["period"] or
                         (preference["code"]=="WEEKEND" and s["dayType"]=="WEEKEND") for s in eligible)
            if matching: fulfilled+=preference["weight"]
        deviation=desired-fulfilled
        weight=data["fairnessWeights"]["preference"]
        report.append({"employeeId":person["id"],"component":"PREFERENCE",
                       "target":desired,"actual":fulfilled,"deviation":deviation,
                       "weight":weight,"objectiveComponent":deviation*weight})
    return answer(data,status,assignments=assignments,runtime_ms=runtime_ms,
                  objective={"value":float(solver.ObjectiveValue()),"components":{}},
                  fairness_report=report)


def main() -> int:
    try:
        apply_resource_limits()
        payload = json.load(sys.stdin)
        if isinstance(payload, dict) and "protocolVersion" in payload:
            if next(REQUEST_VALIDATOR.iter_errors(payload), None):
                raise ValueError("SOLVER_WORKER_V2_REQUEST_INVALID")
            output = solve(payload["input"])
            result = {
                "protocolVersion": "2.0",
                "correlationId": payload["correlationId"],
                "output": output,
            }
            if next(RESPONSE_VALIDATOR.iter_errors(result), None):
                raise ValueError("SOLVER_WORKER_V2_RESPONSE_INVALID")
            status = output["status"]
        else:
            # Keep direct V3 calls available for local tooling and contract tests.
            result = solve(payload)
            status = result["status"]
        sys.stdout.write(json.dumps(result,separators=(",",":"))+"\n")
        return 0 if status not in ("ENGINE_ERROR","INVALID_INPUT") else 2
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        code = str(exc) if isinstance(exc,ValueError) and str(exc).startswith("SOLVER_") else "SOLVER_INPUT_V3_INVALID"
        sys.stdout.write(json.dumps({"error":{"code":code}})+"\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
