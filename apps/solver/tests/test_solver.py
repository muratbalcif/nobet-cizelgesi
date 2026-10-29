import unittest
from datetime import datetime, timezone, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo
from ortools.sat.python import cp_model
from solver import solve, overlaps


def base():
    return {
        "schemaVersion": "1.0",
        "jobId": "job-test", "tenantId": "workspace-test",
        "scheduleId": "schedule-test", "revisionId": "rev-test",
        "snapshotHash": "sha256:test", "rulesetVersionId": "rules-v1",
        "timezone": "Europe/Istanbul",
        "seed": 42, "timeLimitSeconds": 10, "minimumRestMinutes": 600,
        "maximumWorkMinutesPerRolling7Days": 60 * 60,
        "employees": [
            {"id": "nurse-1", "skillCodes": ["RN"], "eligible": True},
            {"id": "nurse-2", "skillCodes": ["RN"], "eligible": True},
        ],
        "shifts": [
            {"id": "shift-1", "startsAt": "2026-11-01T08:00:00Z", "endsAt": "2026-11-01T20:00:00Z", "requiredCount": 1, "skillCode": "RN"},
            {"id": "shift-2", "startsAt": "2026-11-01T20:00:00Z", "endsAt": "2026-11-02T08:00:00Z", "requiredCount": 1, "skillCode": "RN"},
        ],
        "approvedAbsences": [], "unavailablePeriods": [], "lockedAssignments": [],
    }


class SolverContractTests(unittest.TestCase):
    def test_adjacent_intervals_do_not_overlap(self):
        a = datetime(2026, 11, 1, 8, tzinfo=timezone.utc)
        b = a + timedelta(hours=12)
        c = b + timedelta(hours=12)
        self.assertFalse(overlaps(a, b, b, c))

    def test_schema_rejects_unknown_version(self):
        value = base()
        value["schemaVersion"] = "2.0"
        result = solve(value)
        self.assertEqual(result["status"], "INVALID_INPUT")
        self.assertEqual(result["assignments"], [])

    def test_missing_hard_rule_configuration_is_not_silently_relaxed(self):
        value = base()
        del value["maximumWorkMinutesPerRolling7Days"]
        result = solve(value)
        self.assertEqual(result["status"], "INVALID_INPUT")
        self.assertEqual(result["diagnostics"][0]["code"], "SOLVER_INPUT_SCHEMA_INVALID")

    def test_bad_dates_rejected(self):
        value = base()
        value["shifts"][0]["startsAt"] = "2026-11-01T08:00:00+03:00"
        self.assertEqual(solve(value)["status"], "INVALID_INPUT")

    def test_staffing_coverage_and_minimum_rest(self):
        result = solve(base())
        self.assertIn(result["status"], {"OPTIMAL", "FEASIBLE"})
        for key in ("jobId", "tenantId", "scheduleId", "revisionId", "snapshotHash", "rulesetVersionId"):
            self.assertEqual(result[key], base()[key])
        self.assertEqual(len(result["assignments"]), 2)
        self.assertEqual(set(a["employeeId"] for a in result["assignments"]), {"nurse-1", "nurse-2"})

    def test_approved_leave_blocks_assignment(self):
        value = base()
        value["approvedAbsences"] = [{
            "employeeId": "nurse-1",
            "startsAt": "2026-11-01T06:00:00Z",
            "endsAt": "2026-11-02T10:00:00Z"
        }]
        self.assertEqual(solve(value)["status"], "INFEASIBLE")

    def test_unavailable_period_blocks_assignment(self):
        value = base()
        value["employees"] = value["employees"][:1]
        value["shifts"] = value["shifts"][:1]
        value["unavailablePeriods"] = [{
            "employeeId": "nurse-1",
            "startsAt": "2026-11-01T07:00:00Z",
            "endsAt": "2026-11-01T09:00:00Z"
        }]
        self.assertEqual(solve(value)["status"], "INFEASIBLE")

    def test_rolling_seven_day_work_limit_is_a_hard_constraint(self):
        value = base()
        value["minimumRestMinutes"] = 0
        value["maximumWorkMinutesPerRolling7Days"] = 11 * 60
        value["employees"] = value["employees"][:1]
        value["shifts"] = [
            {"id": "six-hours-a", "startsAt": "2026-11-01T08:00:00Z", "endsAt": "2026-11-01T14:00:00Z", "requiredCount": 1, "skillCode": "RN"},
            {"id": "six-hours-b", "startsAt": "2026-11-04T08:00:00Z", "endsAt": "2026-11-04T14:00:00Z", "requiredCount": 1, "skillCode": "RN"},
        ]
        self.assertEqual(solve(value)["status"], "INFEASIBLE")

    def test_work_limit_allows_exactly_the_configured_rolling_cap(self):
        value = base()
        value["minimumRestMinutes"] = 0
        value["maximumWorkMinutesPerRolling7Days"] = 12 * 60
        value["employees"] = value["employees"][:1]
        value["shifts"] = [
            {"id": "six-hours-a", "startsAt": "2026-11-01T08:00:00Z", "endsAt": "2026-11-01T14:00:00Z", "requiredCount": 1, "skillCode": "RN"},
            {"id": "six-hours-b", "startsAt": "2026-11-08T08:00:00Z", "endsAt": "2026-11-08T14:00:00Z", "requiredCount": 1, "skillCode": "RN"},
        ]
        self.assertIn(solve(value)["status"], {"OPTIMAL", "FEASIBLE"})

    def test_insufficient_staff_capacity_is_infeasible_not_invalid_input(self):
        value = base()
        value["employees"] = value["employees"][:1]
        value["shifts"][0]["requiredCount"] = 2
        result = solve(value)
        self.assertEqual(result["status"], "INFEASIBLE")
        self.assertEqual(result["assignments"], [])

    def test_overnight_shift_uses_absolute_instants_across_daylight_saving_zone(self):
        for timezone_name, expected_hours in (("America/New_York", 7), ("Europe/Istanbul", 8)):
            with self.subTest(timezone=timezone_name):
                zone = ZoneInfo(timezone_name)
                local_start = datetime(2026, 3, 7, 23, 0, tzinfo=zone)
                local_end = datetime(2026, 3, 8, 7, 0, tzinfo=zone)
                utc_start = local_start.astimezone(timezone.utc)
                utc_end = local_end.astimezone(timezone.utc)
                self.assertEqual((utc_end - utc_start).total_seconds(), expected_hours * 3600)
                value = base()
                value["timezone"] = timezone_name
                value["minimumRestMinutes"] = 0
                value["employees"] = value["employees"][:1]
                value["shifts"] = [{
                    "id": "dst-overnight",
                    "startsAt": utc_start.isoformat().replace("+00:00", "Z"),
                    "endsAt": utc_end.isoformat().replace("+00:00", "Z"),
                    "requiredCount": 1,
                    "skillCode": "RN",
                }]
                result = solve(value)
                self.assertIn(result["status"], {"OPTIMAL", "FEASIBLE"})
                self.assertEqual(result["assignments"], [{"employeeId": "nurse-1", "shiftId": "dst-overnight"}])

    def test_locked_assignment_is_always_present_in_a_feasible_solution(self):
        value = base()
        value["lockedAssignments"] = [{"employeeId": "nurse-2", "shiftId": "shift-1"}]
        result = solve(value)
        self.assertIn(result["status"], {"OPTIMAL", "FEASIBLE"})
        self.assertIn({"employeeId": "nurse-2", "shiftId": "shift-1"}, result["assignments"])

    def test_solver_timeout_without_a_proven_solution_is_unknown(self):
        with patch.object(cp_model.CpSolver, "Solve", return_value=cp_model.UNKNOWN):
            result = solve(base())
        self.assertEqual(result["status"], "UNKNOWN")
        self.assertEqual(result["assignments"], [])

    def test_synthetic_10_20_and_50_person_inputs_return_valid_capacity(self):
        for person_count in (10, 20, 50):
            with self.subTest(person_count=person_count):
                value = base()
                value["minimumRestMinutes"] = 600
                value["maximumWorkMinutesPerRolling7Days"] = 36 * 60
                value["employees"] = [
                    {"id": f"synthetic-{person_count}-{index:03d}", "skillCodes": ["RN"], "eligible": True}
                    for index in range(person_count)
                ]
                value["shifts"] = []
                for day in range(7):
                    date = datetime(2026, 11, 1, tzinfo=timezone.utc) + timedelta(days=day)
                    for period, start_hour in (("day", 8), ("night", 20)):
                        start = date.replace(hour=start_hour)
                        end = start + timedelta(hours=12)
                        value["shifts"].append({
                            "id": f"{period}-{day}",
                            "startsAt": start.isoformat().replace("+00:00", "Z"),
                            "endsAt": end.isoformat().replace("+00:00", "Z"),
                            "requiredCount": 1,
                            "skillCode": "RN",
                        })

                result = solve(value)
                self.assertIn(result["status"], {"OPTIMAL", "FEASIBLE"})
                self.assertEqual(len(result["assignments"]), len(value["shifts"]))
                by_shift = {}
                by_employee = {}
                shift_windows = {shift["id"]: (datetime.fromisoformat(shift["startsAt"].replace("Z", "+00:00")), datetime.fromisoformat(shift["endsAt"].replace("Z", "+00:00"))) for shift in value["shifts"]}
                for assignment in result["assignments"]:
                    by_shift[assignment["shiftId"]] = by_shift.get(assignment["shiftId"], 0) + 1
                    by_employee.setdefault(assignment["employeeId"], []).append(shift_windows[assignment["shiftId"]])
                self.assertTrue(all(by_shift.get(shift["id"]) == shift["requiredCount"] for shift in value["shifts"]))
                for duties in by_employee.values():
                    duties.sort()
                    self.assertLessEqual(sum((end - start).total_seconds() for start, end in duties), 36 * 3600)
                    for (_, previous_end), (next_start, _) in zip(duties, duties[1:]):
                        self.assertGreaterEqual((next_start - previous_end).total_seconds(), 600 * 60)

    def test_skill_required(self):
        value = base()
        value["employees"][1]["skillCodes"] = []
        self.assertEqual(solve(value)["status"], "INFEASIBLE")

    def test_locked_ineligible_assignment_rejected(self):
        value = base()
        value["employees"][0]["eligible"] = False
        value["lockedAssignments"] = [{"employeeId": "nurse-1", "shiftId": "shift-1"}]
        result = solve(value)
        self.assertEqual(result["status"], "INFEASIBLE")
        self.assertEqual(result["diagnostics"][0]["code"], "LOCKED_ASSIGNMENT_INELIGIBLE")

    def test_proven_capacity_shortfall_is_infeasible(self):
        value = base()
        value["employees"][1]["eligible"] = False
        self.assertEqual(solve(value)["status"], "INFEASIBLE")

    def test_no_duplicate_employee_or_shift_identifiers(self):
        value = base()
        value["employees"].append(dict(value["employees"][0]))
        self.assertEqual(solve(value)["status"], "INVALID_INPUT")

    def test_minimum_rest_is_enforced_at_boundary(self):
        value = base()
        value["minimumRestMinutes"] = 0
        result = solve(value)
        self.assertIn(result["status"], {"OPTIMAL", "FEASIBLE"})


if __name__ == "__main__":
    unittest.main()
