import json
import unittest
from pathlib import Path

from solver_contract import validate_input_v2, validate_output_v2
from solver import solve


FIXTURE = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "fixtures" / "solver-v2-vectors.json"


class SolverContractV2Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.vectors = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def test_shared_synthetic_input_and_output_are_accepted(self):
        valid = self.vectors["valid"]
        self.assertEqual(validate_input_v2(valid["input"])["historicalWorkload"][0]["workMinutes"], 1200)
        self.assertEqual(validate_output_v2(valid["output"], valid["input"])["status"], "FEASIBLE")

    def test_invalid_fixtures_are_rejected_with_the_same_codes(self):
        for name, invalid in self.vectors["invalid"].items():
            with self.subTest(name=name):
                payload = json.loads(json.dumps(self.vectors["valid"]["input"]))
                if "remove" in invalid:
                    del payload[invalid["remove"]]
                if "add" in invalid:
                    payload.update(invalid["add"])
                with self.assertRaisesRegex(ValueError, invalid["errorCode"]):
                    validate_input_v2(payload)

    def test_feasible_output_requires_per_staff_fairness_report(self):
        output = dict(self.vectors["valid"]["output"])
        output.pop("fairnessReport")
        with self.assertRaisesRegex(ValueError, "SOLVER_OUTPUT_V2_SCHEMA_INVALID"):
            validate_output_v2(output, self.vectors["valid"]["input"])

    def test_feasible_output_rejects_incomplete_per_employee_report(self):
        output = dict(self.vectors["valid"]["output"])
        output["fairnessReport"] = output["fairnessReport"][:-1]
        with self.assertRaisesRegex(ValueError, "SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID"):
            validate_output_v2(output, self.vectors["valid"]["input"])

    def test_output_identity_and_hash_must_match_input(self):
        output = dict(self.vectors["valid"]["output"], snapshotHash="sha256:stale")
        with self.assertRaisesRegex(ValueError, "SOLVER_OUTPUT_SNAPSHOT_HASH_MISMATCH"):
            validate_output_v2(output, self.vectors["valid"]["input"])

    def test_worker_accepts_v2_and_returns_the_same_snapshot_identity(self):
        payload = self.vectors["valid"]["input"]
        result = solve(payload)
        self.assertEqual(result["schemaVersion"], "2.0")
        self.assertEqual(result["snapshotHash"], payload["snapshotHash"])
        self.assertEqual(result["rulesetVersionId"], payload["rulesetVersionId"])


if __name__ == "__main__":
    unittest.main()
