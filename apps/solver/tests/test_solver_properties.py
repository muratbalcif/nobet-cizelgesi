import random
import unittest
from datetime import datetime, timedelta, timezone

from solver import solve


class SolverGeneratedInvariantTests(unittest.TestCase):
    def test_seeded_feasible_instances_preserve_hard_constraints(self):
        seed = 20261029
        generator = random.Random(seed)
        for case_number in range(12):
            with self.subTest(seed=seed, case=case_number):
                employee_count = generator.randint(4, 8)
                day_count = generator.randint(7, 12)
                employees = [
                    {"id": f"synthetic-{case_number}-{index}", "skillCodes": ["RN"], "eligible": True}
                    for index in range(employee_count)
                ]
                shifts = []
                start_date = datetime(2026, 11, 2, 8, tzinfo=timezone.utc)
                for day in range(day_count):
                    starts_at = start_date + timedelta(days=day)
                    duration = generator.choice((8, 12))
                    shifts.append({
                        "id": f"synthetic-shift-{case_number}-{day}",
                        "startsAt": starts_at.isoformat().replace("+00:00", "Z"),
                        "endsAt": (starts_at + timedelta(hours=duration)).isoformat().replace("+00:00", "Z"),
                        "requiredCount": 1,
                        "skillCode": "RN",
                    })

                payload = {
                    "schemaVersion": "1.0",
                    "jobId": f"synthetic-job-{case_number}",
                    "tenantId": f"synthetic-tenant-{case_number}",
                    "scheduleId": f"synthetic-schedule-{case_number}",
                    "revisionId": f"synthetic-revision-{case_number}",
                    "snapshotHash": f"sha256:synthetic-{case_number}",
                    "rulesetVersionId": "synthetic-rules-v1",
                    "timezone": "Europe/Istanbul",
                    "seed": case_number,
                    "timeLimitSeconds": 5,
                    "minimumRestMinutes": 600,
                    "maximumWorkMinutesPerRolling7Days": 36 * 60,
                    "employees": employees,
                    "shifts": shifts,
                    "approvedAbsences": [],
                    "unavailablePeriods": [],
                    "lockedAssignments": [],
                }
                result = solve(payload)
                self.assertIn(result["status"], {"OPTIMAL", "FEASIBLE"}, result["diagnostics"])
                employee_by_id = {employee["id"]: employee for employee in employees}
                shift_by_id = {shift["id"]: shift for shift in shifts}
                by_shift = {}
                by_employee = {}
                seen = set()
                for assignment in result["assignments"]:
                    pair = (assignment["employeeId"], assignment["shiftId"])
                    self.assertNotIn(pair, seen)
                    seen.add(pair)
                    employee = employee_by_id[assignment["employeeId"]]
                    shift = shift_by_id[assignment["shiftId"]]
                    self.assertTrue(employee["eligible"])
                    self.assertIn(shift["skillCode"], employee["skillCodes"])
                    starts = datetime.fromisoformat(shift["startsAt"].replace("Z", "+00:00"))
                    ends = datetime.fromisoformat(shift["endsAt"].replace("Z", "+00:00"))
                    by_shift.setdefault(shift["id"], 0)
                    by_shift[shift["id"]] += 1
                    by_employee.setdefault(employee["id"], []).append((starts, ends))

                self.assertEqual(len(result["assignments"]), len(shifts))
                for shift in shifts:
                    self.assertEqual(by_shift.get(shift["id"], 0), shift["requiredCount"])
                for intervals in by_employee.values():
                    intervals.sort()
                    rolling = []
                    for index, (starts, ends) in enumerate(intervals):
                        self.assertGreater(ends, starts)
                        rolling.append((starts, ends))
                        if index:
                            self.assertGreaterEqual(
                                (starts - intervals[index - 1][1]).total_seconds(),
                                payload["minimumRestMinutes"] * 60,
                            )
                        window_start = starts - timedelta(days=7)
                        work_seconds = sum(
                            (duty_end - duty_start).total_seconds()
                            for duty_start, duty_end in rolling
                            if duty_start >= window_start and duty_end <= starts + timedelta(days=7)
                        )
                        self.assertLessEqual(work_seconds, payload["maximumWorkMinutesPerRolling7Days"] * 60)


if __name__ == "__main__":
    unittest.main()
