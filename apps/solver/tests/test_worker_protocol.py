import json
import subprocess
import sys
import unittest
from pathlib import Path

from solver_contract import create_worker_request, validate_worker_request, validate_worker_response
from solver_resource_limits import parse_resource_limits

FIXTURE = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "fixtures" / "solver-v2-vectors.json"


class WorkerProtocolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.vectors = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def test_shared_v2_snapshot_is_wrapped_without_mutation(self):
        snapshot = self.vectors["valid"]["input"]
        request = create_worker_request("correlation-123", snapshot)
        self.assertEqual(request, {"protocolVersion": "1.0", "correlationId": "correlation-123", "input": snapshot})
        self.assertEqual(validate_worker_request(request)["input"], snapshot)

    def test_response_must_match_request_correlation_and_snapshot(self):
        output = self.vectors["valid"]["output"]
        response = {"protocolVersion": "1.0", "correlationId": "correlation-123", "output": output}
        self.assertEqual(validate_worker_response(response, "correlation-123", self.vectors["valid"]["input"])["output"], output)
        response["correlationId"] = "another-request"
        with self.assertRaisesRegex(ValueError, "SOLVER_WORKER_CORRELATION_MISMATCH"):
            validate_worker_response(response, "correlation-123", self.vectors["valid"]["input"])
        stale_output = dict(output, snapshotHash="sha256:" + "b" * 64)
        with self.assertRaisesRegex(ValueError, "SOLVER_OUTPUT_SNAPSHOT_HASH_MISMATCH"):
            validate_worker_response({"protocolVersion": "1.0", "correlationId": "correlation-123", "output": stale_output},
                                     "correlation-123", self.vectors["valid"]["input"])

    def test_unknown_protocol_and_resource_limits_are_rejected_deterministically(self):
        request = create_worker_request("correlation-123", self.vectors["valid"]["input"])
        request["protocolVersion"] = "9.0"
        with self.assertRaisesRegex(ValueError, "UNSUPPORTED_SOLVER_WORKER_PROTOCOL"):
            validate_worker_request(request)
        self.assertEqual(parse_resource_limits("40", "1024"), (40, 1024))
        with self.assertRaisesRegex(ValueError, "SOLVER_RESOURCE_LIMIT_CONFIG_INVALID"):
            parse_resource_limits("0", "1024")

    def test_cli_reads_and_writes_the_correlated_json_envelope(self):
        request = create_worker_request("correlation-123", self.vectors["valid"]["input"])
        solver = Path(__file__).resolve().parents[1] / "solver.py"
        completed = subprocess.run([sys.executable, str(solver)], input=json.dumps(request), text=True,
                                   capture_output=True, check=False,
                                   env={"PATH": "/usr/bin:/bin", "SOLVER_MAX_CPU_SECONDS": "30", "SOLVER_MAX_MEMORY_MB": "2048"})
        self.assertIn(completed.returncode, (0, 2), completed.stderr)
        response = json.loads(completed.stdout)
        self.assertEqual(validate_worker_response(response, "correlation-123", self.vectors["valid"]["input"])["correlationId"], "correlation-123")

    def test_cli_rejects_malformed_envelope_with_a_stable_json_error(self):
        solver = Path(__file__).resolve().parents[1] / "solver.py"
        completed = subprocess.run([sys.executable, str(solver)], input='{"protocolVersion":"9.0"}', text=True,
                                   capture_output=True, check=False,
                                   env={"PATH": "/usr/bin:/bin", "SOLVER_MAX_CPU_SECONDS": "30", "SOLVER_MAX_MEMORY_MB": "2048"})
        self.assertEqual(completed.returncode, 2)
        self.assertEqual(json.loads(completed.stdout)["error"]["code"], "UNSUPPORTED_SOLVER_WORKER_PROTOCOL")


if __name__ == "__main__":
    unittest.main()
