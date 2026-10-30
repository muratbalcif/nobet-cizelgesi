"""Synthetic GP-05 generic solver tests, independent of real hospital data."""
import copy
import json
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from generic_solver_v3 import validate_input, solve

HASH="sha256:"+"a"*64
def sample():
    return {
      "schemaVersion":"3.0","jobId":"job-synthetic","tenantId":"tenant-security",
      "scheduleId":"schedule-synthetic","revisionId":"revision-synthetic",
      "snapshotHash":HASH,"ruleProfileVersionId":"profile-v1",
      "ruleProfileSchemaVersion":3,"ruleProfileChecksum":"b"*64,"ruleProfileHash":"b"*64,
      "timezone":"Europe/Istanbul","seed":7,"timeLimitSeconds":5,
      "minimumRestMinutes":660,"maximumWorkMinutesPerRolling7Days":2880,
      "maximumConsecutiveShiftDays":6,
      "fairnessWeights":{"night":35,"weekend":35,"holiday":20,"preference":10},
      "employees":[
        {"id":"person-1","jobCategoryCode":"GUARD","skillCodes":["CCTV","PATROL"],"fte":1.0,"eligible":True},
        {"id":"person-2","jobCategoryCode":"GUARD","skillCodes":["PATROL"],"fte":1.0,"eligible":True},
        {"id":"person-3","jobCategoryCode":"OPERATOR","skillCodes":["CNC"],"fte":1.0,"eligible":True},
      ],
      "shifts":[
        {"id":"shift-1","startsAt":"2026-11-02T06:00:00Z","endsAt":"2026-11-02T14:00:00Z",
         "requiredCount":1,"jobCategoryCode":"GUARD","requiredSkillCodes":["CCTV","PATROL"],
         "localDate":"2026-11-02","dayType":"WEEKDAY","period":"DAY"},
      ],
      "approvedAbsences":[],"unavailablePeriods":[],"preferences":[],
      "lockedAssignments":[],"historicalWorkload":[],
    }

class GenericContractTests(unittest.TestCase):
    def test_validate_generic_roles(self):
        self.assertEqual(validate_input(sample())["schemaVersion"],"3.0")

    def test_worker_v2_envelope_round_trips_generic_v3_input(self):
        request={"protocolVersion":"2.0","correlationId":"corr-synthetic","input":sample()}
        completed=subprocess.run([sys.executable,str(Path(__file__).resolve().parents[1]/"generic_solver_v3.py")],
            input=json.dumps(request),text=True,capture_output=True,check=False)
        self.assertEqual(completed.returncode,0,completed.stdout)
        response=json.loads(completed.stdout)
        self.assertEqual(response["protocolVersion"],"2.0")
        self.assertEqual(response["correlationId"],"corr-synthetic")
        self.assertEqual(response["output"]["schemaVersion"],"3.0")
        self.assertIn(response["output"]["status"],("OPTIMAL","FEASIBLE"))

    def test_reject_mismatched_hash(self):
        payload=sample()
        payload["ruleProfileHash"]="c"*64
        with self.assertRaisesRegex(ValueError,"HASH_MISMATCH"):
            validate_input(payload)

    def test_reject_unknown_locked_employee(self):
        payload=sample()
        payload["lockedAssignments"]=[{"employeeId":"foreign","shiftId":"shift-1"}]
        with self.assertRaisesRegex(ValueError,"LOCK_INVALID"):
            validate_input(payload)

class GenericSolverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            import ortools  # noqa
        except ImportError:
            raise unittest.SkipTest("OR-Tools unavailable; solver execution not verified")

    def test_multi_skill_match_prevents_wrong_person(self):
        result=solve(sample())
        self.assertIn(result["status"],("OPTIMAL","FEASIBLE"))
        self.assertEqual(result["assignments"],[{"employeeId":"person-1","shiftId":"shift-1"}])

    def test_approved_absence_blocks_required_skill_worker(self):
        payload=sample()
        payload["approvedAbsences"]=[{"employeeId":"person-1",
            "startsAt":"2026-11-02T00:00:00Z","endsAt":"2026-11-03T00:00:00Z"}]
        self.assertEqual(solve(payload)["status"],"INFEASIBLE")

    def test_locked_ineligible_assignment_has_diagnostic(self):
        payload=sample()
        payload["lockedAssignments"]=[{"employeeId":"person-2","shiftId":"shift-1"}]
        result=solve(payload)
        self.assertEqual(result["status"],"INFEASIBLE")
        self.assertEqual(result["diagnostics"][0]["code"],"LOCKED_ASSIGNMENT_INELIGIBLE")

    def test_rest_violation_is_infeasible_with_single_eligible_worker(self):
        payload=sample()
        payload["shifts"].append({
          "id":"shift-2","startsAt":"2026-11-02T18:00:00Z","endsAt":"2026-11-03T02:00:00Z",
          "requiredCount":1,"jobCategoryCode":"GUARD","requiredSkillCodes":["CCTV"],
          "localDate":"2026-11-02","dayType":"WEEKDAY","period":"NIGHT"})
        self.assertEqual(solve(payload)["status"],"INFEASIBLE")

    def test_security_employee_cannot_fill_manufacturing_role(self):
        payload=sample()
        payload["shifts"][0]["jobCategoryCode"]="OPERATOR"
        payload["shifts"][0]["requiredSkillCodes"]=["CNC"]
        result=solve(payload)
        self.assertEqual(result["assignments"],[{"employeeId":"person-3","shiftId":"shift-1"}])

if __name__=="__main__":
    unittest.main()
