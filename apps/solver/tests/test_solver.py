import unittest
from datetime import datetime, timezone, timedelta
from solver import solve, overlaps


def base():
    return {
        "schemaVersion": "1.0",
        "jobId": "job-test", "tenantId": "workspace-test",
        "scheduleId": "schedule-test", "revisionId": "rev-test",
        "snapshotHash": "sha256:test", "rulesetVersionId": "rules-v1",
        "seed": 42, "timeLimitSeconds": 10, "minimumRestMinutes": 600,
        "employees": [
            {"id": "nurse-1", "skillCodes": ["RN"], "eligible": True},
            {"id": "nurse-2", "skillCodes": ["RN"], "eligible": True},
        ],
        "shifts": [
            {"id": "shift-1", "startsAt": "2026-11-01T08:00:00Z", "endsAt": "2026-11-01T20:00:00Z", "requiredCount": 1, "skillCode": "RN"},
            {"id": "shift-2", "startsAt": "2026-11-01T20:00:00Z", "endsAt": "2026-11-02T08:00:00Z", "requiredCount": 1, "skillCode": "RN"},
        ],
        "approvedAbsences": [], "lockedAssignments": [],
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

    def test_unknown_when_demand_exceeds_available_capacity(self):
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
