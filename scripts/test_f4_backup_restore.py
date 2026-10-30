"""Non-destructive F4-08 checks; no Docker or person data required."""
import importlib.util
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from argparse import Namespace

SCRIPT = Path(__file__).resolve().with_name("f4-backup-restore.py")
spec = importlib.util.spec_from_file_location("f4_backup_restore", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class BackupRestoreGuardTests(unittest.TestCase):
    def test_manifest_checksum_is_deterministic(self):
        with tempfile.TemporaryDirectory() as root:
            source = Path(root) / "fixture.dump.age"
            source.write_bytes(b"synthetic encrypted blob")
            self.assertEqual(module.digest(source), hashlib.sha256(source.read_bytes()).hexdigest())

    def test_backup_directory_rejects_world_readable(self):
        with tempfile.TemporaryDirectory() as root:
            candidate = Path(root) / "backups"
            candidate.mkdir(mode=0o755)
            candidate.chmod(0o755)
            with self.assertRaisesRegex(RuntimeError, "0700"):
                module.ensure_private_dir(candidate)

    def test_restore_refuses_corrupted_backup_before_container_start(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            encrypted = folder / "fixture.dump.age"
            encrypted.write_bytes(b"synthetic bytes")
            manifest = folder / "fixture.manifest.json"
            manifest.write_text(json.dumps({"format": "pg_dump-custom+age-v1",
                "file": encrypted.name, "sha256": "0" * 64}))
            identity = folder / "private-key.txt"
            identity.write_text("synthetic-only")
            with patch.object(module, "require", return_value=None), patch.object(module, "run") as runner:
                with self.assertRaisesRegex(RuntimeError, "checksum mismatch"):
                    module.restore_drill(Namespace(manifest=manifest, identity=identity, timeout=5))
                runner.assert_not_called()

    def test_restore_refuses_path_traversal_in_manifest(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            manifest = folder / "fixture.manifest.json"
            manifest.write_text(json.dumps({"format": "pg_dump-custom+age-v1",
                "file": "../other.dump.age", "sha256": "0" * 64}))
            identity = folder / "private-key.txt"
            identity.write_text("synthetic-only")
            with patch.object(module, "require", return_value=None), patch.object(module, "run") as runner:
                with self.assertRaisesRegex(RuntimeError, "Unsafe backup filename"):
                    module.restore_drill(Namespace(manifest=manifest, identity=identity, timeout=5))
                runner.assert_not_called()


if __name__ == "__main__":
    unittest.main()
