import json
import subprocess
import sys
import unittest
from pathlib import Path

from solver_contract import validate_input_v1, validate_output_v1


FIXTURES = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "fixtures" / "solver-v1-vectors.json"


class SharedSolverContractFixtureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.vectors = json.loads(FIXTURES.read_text(encoding="utf-8"))

    def test_shared_valid_fixtures_are_accepted(self):
        data = self.vectors["valid"]
        self.assertEqual(validate_input_v1(data["input"])["jobId"], data["input"]["jobId"])
        self.assertEqual(validate_output_v1(data["output"], data["input"])["status"], "FEASIBLE")

    def test_shared_invalid_fixtures_use_stable_error_codes(self):
        for item in self.vectors["invalid"].values():
            if "input" in item:
                with self.assertRaisesRegex(ValueError, item["errorCode"]):
                    validate_input_v1(item["input"])
            if "output" in item:
                with self.assertRaisesRegex(ValueError, item["errorCode"]):
                    validate_output_v1(item["output"])

    def test_hash_and_ruleset_mismatches_are_rejected(self):
        for item in self.vectors["mismatches"].values():
            output = {**self.vectors["valid"]["output"], item["field"]: item["value"]}
            with self.assertRaisesRegex(ValueError, item["errorCode"]):
                validate_output_v1(output, self.vectors["valid"]["input"])

    def test_solver_cli_echoes_and_validates_the_complete_identity_envelope(self):
        solver = Path(__file__).resolve().parents[1] / "solver.py"
        request = self.vectors["valid"]["input"]
        result = subprocess.run(
            [sys.executable, str(solver)], input=json.dumps(request), text=True,
            capture_output=True, check=False, timeout=15,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        response = json.loads(result.stdout)
        self.assertIn(response["status"], {"OPTIMAL", "FEASIBLE"})
        self.assertEqual(validate_output_v1(response, request)["tenantId"], request["tenantId"])


if __name__ == "__main__":
    unittest.main()
