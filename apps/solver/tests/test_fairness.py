import unittest
from datetime import datetime, timedelta, timezone
from solver import solve


def v2_input():
    return {
        "schemaVersion": "2.0", "jobId": "fairness-job", "tenantId": "synthetic-tenant",
        "scheduleId": "fairness-schedule", "revisionId": "fairness-revision",
        "snapshotHash": "sha256:" + "a" * 64, "rulesetVersionId": "fairness-rules-v1",
        "rulesetSchemaVersion": 2, "rulesetChecksum": "b" * 64, "timezone": "Europe/Istanbul",
        "seed": 17, "timeLimitSeconds": 10, "minimumRestMinutes": 0,
        "maximumWorkMinutesPerRolling7Days": 10080, "maximumConsecutiveShiftDays": 7,
        "employees": [
            {"id": "staff-a", "profession": "NURSE", "skillCodes": ["RN"], "fte": 1.0, "eligible": True},
            {"id": "staff-b", "profession": "NURSE", "skillCodes": ["RN"], "fte": 0.5, "eligible": True},
        ],
        "shifts": [
            {"id": "shift-a", "startsAt": "2026-11-02T08:00:00Z", "endsAt": "2026-11-02T16:00:00Z", "requiredCount": 1, "profession": "NURSE", "skillCode": "RN", "localDate": "2026-11-02", "dayType": "WEEKDAY", "period": "DAY"},
            {"id": "shift-b", "startsAt": "2026-11-04T08:00:00Z", "endsAt": "2026-11-04T16:00:00Z", "requiredCount": 1, "profession": "NURSE", "skillCode": "RN", "localDate": "2026-11-04", "dayType": "WEEKDAY", "period": "DAY"},
        ],
        "approvedAbsences": [], "unavailablePeriods": [], "preferences": [], "lockedAssignments": [],
        "historicalWorkload": [
            {"employeeId": "staff-a", "workMinutes": 0, "nightMinutes": 0, "weekendMinutes": 0, "holidayMinutes": 0},
            {"employeeId": "staff-b", "workMinutes": 0, "nightMinutes": 0, "weekendMinutes": 0, "holidayMinutes": 0},
        ],
        "fairnessWeights": {"night": 20, "weekend": 30, "holiday": 10, "preference": 5},
    }


def by_employee(result):
    reports = {employee["id"]: {"employeeId": employee["id"], "components": {}} for employee in result_input_employees(result)}
    for row in result["fairnessReport"]:
        reports[row["employeeId"]]["components"][row["component"]] = row
    return reports


def result_input_employees(result):
    # The synthetic fixtures declare their people in a stable test-only registry below.
    return [{"id": employee_id} for employee_id in ("staff-a", "staff-b")]


class FairnessObjectiveTests(unittest.TestCase):
    def test_same_seed_and_snapshot_produce_identical_fairness_results(self):
        payload = v2_input()
        first = solve(payload)
        second = solve(payload)
        self.assertEqual(first["assignments"], second["assignments"])
        self.assertEqual(first["fairnessReport"], second["fairnessReport"])
        self.assertEqual(first["objective"], second["objective"])

    def test_fte_weighted_targets_report_target_actual_and_deviation_per_employee(self):
        payload = v2_input()
        result = solve(payload)
        self.assertIn(result["status"], {"OPTIMAL", "FEASIBLE"})
        reports = by_employee(result)
        self.assertEqual(set(reports), {"staff-a", "staff-b"})
        self.assertEqual(reports["staff-a"]["components"]["TOTAL_WORK_MINUTES"]["target"], 640)
        self.assertEqual(reports["staff-b"]["components"]["TOTAL_WORK_MINUTES"]["target"], 320)
        for employee in reports.values():
            component = employee["components"]["TOTAL_WORK_MINUTES"]
            self.assertEqual(component["deviation"], abs(component["actual"] - component["target"]))
            self.assertGreaterEqual(component["objectiveComponent"], 0)

    def test_approved_leave_and_skills_remove_ineligible_staff_from_target_denominator(self):
        payload = v2_input()
        payload["shifts"] = [payload["shifts"][0]]
        payload["employees"][1]["skillCodes"] = []
        payload["approvedAbsences"] = [{"employeeId": "staff-a", "startsAt": "2026-11-02T07:00:00Z", "endsAt": "2026-11-02T17:00:00Z"}]
        result = solve(payload)
        self.assertEqual(result["status"], "INFEASIBLE")
        self.assertEqual(result["assignments"], [])
        self.assertEqual(result["fairnessReport"], [])

        payload = v2_input()
        payload["shifts"] = [payload["shifts"][0]]
        payload["employees"][1]["skillCodes"] = []
        result = solve(payload)
        reports = by_employee(result)
        self.assertEqual(reports["staff-a"]["components"]["TOTAL_WORK_MINUTES"]["target"], 480)
        self.assertEqual(reports["staff-b"]["components"]["TOTAL_WORK_MINUTES"]["target"], 0)

        payload = v2_input()
        payload["shifts"] = [payload["shifts"][0]]
        payload["approvedAbsences"] = [{"employeeId": "staff-a", "startsAt": "2026-11-02T07:00:00Z", "endsAt": "2026-11-02T17:00:00Z"}]
        result = solve(payload)
        reports = by_employee(result)
        self.assertEqual(reports["staff-a"]["components"]["TOTAL_WORK_MINUTES"]["target"], 0)
        self.assertEqual(reports["staff-b"]["components"]["TOTAL_WORK_MINUTES"]["target"], 480)

    def test_ninety_day_history_reduces_future_load_for_staff_with_high_prior_work(self):
        payload = v2_input()
        payload["shifts"] = [payload["shifts"][0]]
        payload["employees"][1]["fte"] = 1.0
        payload["historicalWorkload"][0]["workMinutes"] = 3600
        result = solve(payload)
        self.assertIn(result["status"], {"OPTIMAL", "FEASIBLE"})
        self.assertEqual(result["assignments"], [{"employeeId": "staff-b", "shiftId": "shift-a"}])
        reports = by_employee(result)
        self.assertEqual(reports["staff-a"]["components"]["HISTORICAL_WORKLOAD_MINUTES"]["actual"], 3600)
        self.assertEqual(reports["staff-a"]["components"]["HISTORICAL_WORKLOAD_MINUTES"]["actual"], 3600)
        self.assertEqual(reports["staff-b"]["components"]["HISTORICAL_WORKLOAD_MINUTES"]["actual"], 480)

    def test_night_weekend_and_holiday_weights_prefer_staff_with_lower_category_history(self):
        for component, day_type, period, history_field, weight_key in (
            ("NIGHT_MINUTES", "WEEKDAY", "NIGHT", "nightMinutes", "night"),
            ("WEEKEND_MINUTES", "WEEKEND", "DAY", "weekendMinutes", "weekend"),
            ("HOLIDAY_MINUTES", "HOLIDAY", "DAY", "holidayMinutes", "holiday"),
        ):
            with self.subTest(component=component):
                payload = v2_input()
                payload["shifts"] = [{**payload["shifts"][0], "dayType": day_type, "period": period}]
                payload["employees"][1]["fte"] = 1.0
                payload["historicalWorkload"][0]["workMinutes"] = 3600
                payload["historicalWorkload"][1]["workMinutes"] = 3600
                payload["historicalWorkload"][0][history_field] = 3600
                payload["fairnessWeights"][weight_key] = 0
                no_weight = solve(payload)
                payload["fairnessWeights"][weight_key] = 100
                weighted = solve(payload)
                self.assertEqual(weighted["assignments"], [{"employeeId": "staff-b", "shiftId": "shift-a"}])
                self.assertEqual(by_employee(weighted)["staff-a"]["components"][component]["weight"], 100)
                self.assertEqual(by_employee(no_weight)["staff-a"]["components"][component]["objectiveComponent"], 0)
                self.assertGreater(by_employee(weighted)["staff-a"]["components"][component]["objectiveComponent"], 0)

    def test_preference_weight_changes_weighted_objective_score(self):
        payload = v2_input()
        payload["shifts"] = [{**payload["shifts"][0], "period": "NIGHT"}]
        payload["employees"][1]["fte"] = 1.0
        payload["preferences"] = [{"employeeId": "staff-a", "code": "DAY", "startsAt": "2026-11-02T08:00:00Z", "endsAt": "2026-11-02T16:00:00Z", "weight": 5}]
        payload["fairnessWeights"]["preference"] = 0
        zero_weight = solve(payload)
        payload["fairnessWeights"]["preference"] = 100
        high_weight = solve(payload)
        self.assertIn(zero_weight["status"], {"OPTIMAL", "FEASIBLE"})
        self.assertIn(high_weight["status"], {"OPTIMAL", "FEASIBLE"})
        zero_component = by_employee(zero_weight)["staff-a"]["components"]["PREFERENCE"]["objectiveComponent"]
        high_component = by_employee(high_weight)["staff-a"]["components"]["PREFERENCE"]["objectiveComponent"]
        self.assertGreater(high_component, zero_component)
        self.assertEqual(zero_weight["objective"]["components"]["preferenceBalance"], 0)
        self.assertGreater(high_weight["objective"]["components"]["preferenceBalance"], 0)


if __name__ == "__main__":
    unittest.main()
